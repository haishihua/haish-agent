import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  net,
  powerSaveBlocker,
  protocol,
  shell,
} from 'electron';
import type { WebContents } from 'electron';
import { existsSync, statSync } from 'node:fs';
import { proxyResponse } from './proxy-response.js';
import { trackSubscriberOwner } from './subscriber-owner.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type {
  DirectoryPickResult,
  FileEntry,
  LocalProject,
  OpenPathResult,
  ReadFileResult,
  RemoteAdapterState,
  RemoteDevice,
  RemotePairingState,
  RemoteSettings,
  SkillDirectoryPickResult,
} from '../shared/haish-api.js';
import {
  applyLatestAppUpdate,
  checkForAppUpdates,
  downloadAppUpdate,
  getAppUpdateState,
  installAppUpdate,
  setupAppUpdater,
} from './app-updater.js';
import { resolveDevDataRoot, resolveDevUserDataPath } from './dev-data.js';
import { ensureLocalRuntime, getLocalRuntimeState, runtimeWorkdir, stopLocalRuntime } from './local-runtime.js';
import {
  ensureRemoteAdapter,
  readRemoteSettings,
  refreshRemoteAdapterState,
  remoteAdapterOrigin,
  restartRemoteAdapter,
  stopRemoteAdapter,
  writeRemoteSettings,
} from './local-remote.js';
import { createAppSleepGuard } from './app-sleep-guard.js';
import {
  addApprovalSubscriber,
  addConversationSubscriber,
  addScheduleSubscriber,
  addSettingsSubscriber,
  configureRealtimeClient,
  ensureRealtimeSocket,
  forgetTaskStreamOwner,
  hasScheduleSubscriber,
  hasSettingsSubscriber,
  refreshApprovalSnapshot,
  registerTaskStreamOwner,
  removeApprovalSubscriber,
  removeConversationSubscriber,
  removeScheduleSubscriber,
  removeSettingsSubscriber,
  scheduleRealtimeReconnect,
  sendRealtimeCommand,
  sendToWebContents,
  stopRealtimeClient,
  type RealtimeMessage,
} from './realtime-client.js';
import { readToolScreenshot } from './tool-screenshot.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = () => path.resolve(__dirname, '../..');

const projectsFile = () => path.join(app.getPath('userData'), 'projects.json');
const CLIPBOARD_IMAGE_MAX_DATA_URL_LENGTH = 14 * 1024 * 1024;
const CLIPBOARD_IMAGE_MAX_PIXELS = 16 * 1024 * 1024;
// Vite builds the product UI into app-web/dist. Prefer dist so the renderer always
// loads the production bundle (no Babel-in-browser, production React).
const webRoot = () => {
  const distCandidates = [path.join(projectRoot(), 'app-web', 'dist'), path.join(app.getAppPath(), 'app-web', 'dist')];
  for (const distRoot of distCandidates) {
    if (existsSync(path.join(distRoot, 'index.html'))) {
      return distRoot;
    }
  }
  throw new Error('app-web/dist/index.html is missing; run npm run build:web');
};
// Share the original PNG with the renderer; nativeImage does not decode WebP.
const appIconPngPath = () => path.join(
  app.getAppPath(), 'app-web', app.isPackaged ? 'dist' : '.', 'assets', 'ui', 'penguin_logo_user.png',
);
// 改名成「Haish Dev.app」后 Electron 会把这个包当成已安装应用（isPackaged=true），
// 但它的二进制仍躺在 node_modules/electron 下 —— 与 app-updater 里的判据一致，
// 这类包一律按 dev 处理：否则 userData 会落回已安装应用的 Haish 目录，
// 单实例锁跟 /Applications/Haish.app 撞车，进程会静默退出。
const isDevBinary = process.execPath.split(path.sep).join('/').includes('/node_modules/electron/');
const devMode = process.env.HAISH_DEV_MODE === '1' || !app.isPackaged || isDevBinary;
const runtimePaths = () => ({
  userDataPath: app.getPath('userData'),
  resourcesPath: process.resourcesPath,
  isPackaged: app.isPackaged && !devMode,
});

// 实时通道（socket、重连、命令等待、直播流登记）在 realtime-client.ts；这里只把 app 生命周期
// 持有的两件事交给它：runtime 地址解析、退出标志。
configureRealtimeClient({
  runtimeBaseUrl: async () => (await ensureLocalRuntime(runtimePaths())).baseUrl,
  isRuntimeStopping: () => runtimeStopInFlight,
});

// 应用启动后持续防止自动系统休眠，空闲/关窗时也保持本地定时任务可执行。
// 屏幕仍可熄灭、锁屏，不阻止手动睡眠或合盖；真正退出应用时释放。
const appSleepGuard = createAppSleepGuard({
  start: () => powerSaveBlocker.start('prevent-app-suspension'),
  stop: (blockerId) => powerSaveBlocker.stop(blockerId),
});

// Electron 默认会调 macOS Keychain 给 SafeStorage 派密钥，启动时会弹"允许访问钥匙串"
// 的系统对话框。我们没有用 safeStorage 存任何敏感数据，所以把 password-store 切到
// basic（明文文件）并启用 mock-keychain 来绕过这个弹窗。必须在 app.whenReady 之前调用。
app.commandLine.appendSwitch('password-store', 'basic');
app.commandLine.appendSwitch('use-mock-keychain');

// Keep the established macOS/Linux dev profile; Windows uses a checkout-local profile.
if (devMode) {
  if (process.platform === 'win32') {
    app.setName('Haish Dev');
    app.setPath('userData', resolveDevUserDataPath(projectRoot()));
    app.setAppUserModelId('com.haish.agent.dev');
    console.log(`[dev] isolated data root: ${resolveDevDataRoot(projectRoot())}`);
    console.log(`[dev] userData: ${app.getPath('userData')}`);
    console.log(`[dev] runtime workdir: ${runtimeWorkdir(app.getPath('userData'), false)}`);
  } else {
    app.setPath('userData', path.join(app.getPath('appData'), 'Haish (Dev)'));
  }
}

// 单实例锁：第二次启动直接退出。两个实例会各自拉起一个后端，
// 共享同一个 runtime 数据目录会造成状态竞争和请求路由不稳定。
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}
app.on('second-instance', () => {
  const [window] = BrowserWindow.getAllWindows();
  if (window) {
    if (window.isMinimized()) window.restore();
    window.focus();
  }
});

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'haish',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

async function proxyApiRequest(request: Request, url: URL): Promise<Response> {
  const perfStarted = performance.now();
  const perfMatch = /^\/api\/conversations\/([a-f0-9]+)(\/tasks\/runtime)?$/.exec(url.pathname);
  let runtime;
  try {
    runtime = await ensureLocalRuntime(runtimePaths());
  } catch (error) {
    return Response.json(
      {
        detail: `Local runtime is unavailable: ${String((error as Error)?.message || error)}`,
      },
      { status: 503 },
    );
  }
  const perfRuntimeReady = performance.now();
  const targetUrl = `${runtime.baseUrl}${url.pathname}${url.search}`;
  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('origin');
  headers.delete('referer');
  const body =
    request.method === 'GET' || request.method === 'HEAD' ? undefined : Buffer.from(await request.arrayBuffer());
  const response = await proxyResponse((signal) => net.fetch(targetUrl, {
    method: request.method,
    headers,
    body,
    // proxyResponse also forwards response-body cancellation from Chromium.
    signal,
  }), request.signal);
  if (devMode && perfMatch) console.log('[conversation-load-perf] ' + JSON.stringify({
    phase: 'desktop_proxy_headers', conversation_id: perfMatch[1],
    kind: perfMatch[2] ? 'runtime' : 'detail', timestamp_ms: Date.now(),
    runtime_ready_ms: perfRuntimeReady - perfStarted,
    upstream_ms: performance.now() - perfRuntimeReady,
    total_ms: performance.now() - perfStarted, status: response.status,
  }));
  return response;
}

function registerWebProtocol(): void {
  protocol.handle('haish', async (request) => {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return proxyApiRequest(request, url);
    }
    const normalizedPath = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const relativePath = normalizedPath.replace(/^\/+/, '');
    const filePath = path.join(webRoot(), relativePath);
    return net.fetch(pathToFileURL(filePath).toString());
  });
}

// Keep the Linux window class aligned with the installed .desktop launcher.
if (process.platform === 'linux') app.commandLine.appendSwitch('class', 'haish-agent');

const remoteControlUnavailable = process.platform === 'win32'
  ? 'Remote Control is not available in the Windows preview.'
  : process.platform === 'linux' ? 'Remote Control is not available on Linux.' : null;

async function remoteAdapterJson<T>(pathname: string, init?: RequestInit): Promise<T> {
  if (remoteControlUnavailable) throw new Error(remoteControlUnavailable);
  await ensureRemoteAdapter(runtimePaths());
  let response: Response;
  try {
    response = await net.fetch(`${remoteAdapterOrigin()}${pathname}`, init);
  } catch {
    throw new Error('Remote Control adapter is not reachable.');
  }
  if (!response.ok) {
    let message = `Remote Control request failed (${response.status}).`;
    try {
      const payload = (await response.json()) as { detail?: string };
      if (payload.detail) message = payload.detail;
    } catch {
      // Keep the status fallback for non-JSON errors.
    }
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

function getWindowVisualState(window: BrowserWindow) {
  return {
    fullScreen: window.isFullScreen(),
    maximized: window.isMaximized(),
  };
}

function publishWindowVisualState(window: BrowserWindow): void {
  window.webContents.send('window:state', getWindowVisualState(window));
}

function applyDockIcon(): void {
  if (process.platform !== 'darwin' || !app.dock) return;
  // Packaged apps use the bundle's asset catalog / ICNS fallback. Setting a
  // static PNG here would replace macOS's automatic icon appearance selection.
  // Unpackaged Electron still needs our PNG instead of the Electron logo.
  if (app.isPackaged) return;
  app.dock.setIcon(appIconPngPath());
}

let dockAttentionRequestId: number | null = null;

function stopDockAttention(): void {
  if (process.platform !== 'darwin' || !app.dock || dockAttentionRequestId === null) return;
  app.dock.cancelBounce(dockAttentionRequestId);
  dockAttentionRequestId = null;
}

function requestDockAttention(window: BrowserWindow | null): boolean {
  if (process.platform !== 'darwin' || !app.dock) return false;
  // A critical request keeps using macOS's native Dock bounce until the app is
  // activated. Never start it while the user is already looking at Haish.
  if (app.isActive() || window?.isFocused()) {
    stopDockAttention();
    return false;
  }
  // macOS may heavily reduce an old critical request after about a minute.
  // A newly completed task must therefore replace the old request instead of
  // being ignored merely because we still hold its request id.
  stopDockAttention();
  dockAttentionRequestId = app.dock.bounce('critical');
  return true;
}

function setDockTaskBadge(count: number): number {
  const normalizedCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (process.platform === 'darwin' && app.dock) {
    app.dock.setBadge(normalizedCount > 0 ? String(normalizedCount) : '');
  }
  return normalizedCount;
}

// `npm run dev:web` 每次重建都会重写 app-web/dist/index.html。盯住它的 mtime 自动刷新，
// 免得改完前端还要手动 Cmd/Ctrl+R；设 HAISH_DEV_AUTO_RELOAD=0 可以关掉。
function watchDevWebBundle(): void {
  if (process.platform !== 'win32' || !devMode || process.env.HAISH_DEV_AUTO_RELOAD === '0') return;
  const indexPath = path.join(webRoot(), 'index.html');
  const readMtime = () => {
    try {
      return statSync(indexPath).mtimeMs;
    } catch {
      return null;
    }
  };
  let lastMtime = readMtime();
  if (lastMtime === null) return;
  const timer = setInterval(() => {
    const mtime = readMtime();
    if (mtime === null || mtime === lastMtime) return;
    lastMtime = mtime;
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.reloadIgnoringCache();
    }
    console.log('[dev] app-web rebuilt; window reloaded');
  }, 1000);
  app.once('will-quit', () => clearInterval(timer));
}

// Haish 始终播放动效。Windows 的「动画效果」开关（以及"调整为最佳性能"预设）会让
// Chromium 报告 prefers-reduced-motion: reduce，打包版因此把 orb、dots、spinner 全部
// 停掉，看起来像卡死；macOS 默认不开「减少动态效果」，同一份代码在那边就是正常的。
// 主进程把这个 media feature 固定成 no-preference，让三端观感一致。
// 想恢复跟随系统时设 HAISH_FORCE_MOTION=0。
function pinMotionPreference(contents: WebContents): void {
  if (process.env.HAISH_FORCE_MOTION === '0' || contents.isDevToolsOpened()) return;
  try {
    if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
    void contents.debugger
      .sendCommand('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
      })
      .catch(() => undefined);
    if (process.env.HAISH_MOTION_DEBUG === '1') {
      void contents
        .executeJavaScript("matchMedia('(prefers-reduced-motion: reduce)').matches")
        .then((value) => console.log('[motion] prefers-reduced-motion =', value))
        .catch(() => undefined);
    }
  } catch {
    // DevTools 或外部 CDP 已经占用这个 target，保持系统值。
  }
}

function createWindow(): void {
  const linux = process.platform === 'linux';
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1280,
    minHeight: 760,
    title: 'Haish',
    // 每次打开都在屏幕中央创建窗口，避免落在屏幕角落/被其他窗口遮挡。
    center: true,
    // 不透明窗口：web 内容（html/body/#root/.app-shell）全是实心深色，系统
    // vibrancy 材质一个像素也露不出来，只留下「窗口不透明优化失效」的合成开销。
    // 保留同一个深色底，paint 前也保持暗色，避免空白闪屏。
    backgroundColor: '#05060b',
    transparent: false,
    hasShadow: true,
    roundedCorners: true,
    ...(process.platform === 'darwin' ? {
      titleBarStyle: 'hiddenInset' as const,
      trafficLightPosition: { x: 22, y: 22 },
    } : process.platform === 'win32' || linux ? {
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: { color: '#0b0f18', symbolColor: '#aeb7cb', height: 56 },
      ...(linux ? { icon: path.join(webRoot(), 'assets', 'ui', 'penguin_logo_user.png') } : {}),
      ...(process.platform === 'win32' && devMode ? { icon: path.join(projectRoot(), 'build', 'icon-win.ico') } : {}),
    } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (process.platform === 'win32' || linux) window.removeMenu();

  window.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url).catch(() => undefined);
    return { action: 'deny' };
  });
  window.on('enter-full-screen', () => publishWindowVisualState(window));
  window.on('leave-full-screen', () => publishWindowVisualState(window));
  window.on('maximize', () => publishWindowVisualState(window));
  window.on('unmaximize', () => publishWindowVisualState(window));
  window.on('restore', () => publishWindowVisualState(window));
  window.on('focus', stopDockAttention);
  // TEMPORARY conversation-load timing bridge; never forward arbitrary console data.
  if (devMode) window.webContents.on('console-message', (details) => {
    const message = details.message;
    if (message.startsWith('[conversation-load-perf] ') && message.length < 4096) {
      console.log(message);
    }
  });
  window.webContents.once('did-finish-load', () => publishWindowVisualState(window));

  // 每次加载后重新钉一次：renderer 进程重建会丢掉 emulation。
  pinMotionPreference(window.webContents);
  window.webContents.on('did-finish-load', () => pinMotionPreference(window.webContents));
  window.webContents.on('devtools-opened', () => {
    try {
      window.webContents.debugger.detach();
    } catch {
      // 本来就没挂上。
    }
  });
  window.webContents.on('devtools-closed', () => pinMotionPreference(window.webContents));

  window.loadURL('haish://app/index.html').catch((error) => console.error('Failed to load Haish UI:', error));
  if (process.platform === 'win32' && devMode && process.env.HAISH_DEVTOOLS === '1') {
    window.webContents.openDevTools({ mode: 'detach' });
  }
}

async function readProjects(): Promise<LocalProject[]> {
  try {
    const raw = await fs.readFile(projectsFile(), 'utf8');
    const parsed = JSON.parse(raw) as LocalProject[];
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

async function writeProjects(projects: LocalProject[]): Promise<void> {
  await fs.mkdir(path.dirname(projectsFile()), { recursive: true });
  await fs.writeFile(projectsFile(), JSON.stringify(projects, null, 2), 'utf8');
}

function projectNameFromPath(rootPath: string): string {
  return path.basename(rootPath.replace(/\/+$/, '')) || rootPath;
}

async function resolveProjectRoot(projectId: string): Promise<string> {
  const project = (await readProjects()).find((item) => item.id === projectId);
  if (!project) {
    throw new Error('Project is not authorized.');
  }
  return project.rootPath;
}

async function resolveInsideProject(projectId: string, relativePath = ''): Promise<string> {
  const root = await resolveProjectRoot(projectId);
  const candidate = path.resolve(root, relativePath || '.');
  const resolvedRoot = path.resolve(root);
  if (candidate !== resolvedRoot && !candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error('Path escapes the authorized project directory.');
  }
  return candidate;
}

import { detectWorkspaceEnvironment } from '../shared/execution-environment.js';
import { subsystemPreview } from './environment-files.js';

ipcMain.handle('project:pick-directory', async (event): Promise<DirectoryPickResult> => {
  // 绑父窗口：macOS 上无父窗口的 NSOpenPanel 走 beginWithCompletionHandler 开独立面板，
  // 应用不在前台时面板起不来，Electron 就用 v8::Undefined 把这个 promise 拒掉
  // （gin_helper::PromiseBase::Reject()），而 ipc 层的 replyWithError 会对 undefined
  // 调 toString() 自己崩掉，渲染进程最终只看到「reply was never sent」。
  const parent = BrowserWindow.fromWebContents(event.sender) ?? BrowserWindow.getAllWindows()[0];
  const options = {
    title: 'Add Project to Haish',
    properties: ['openDirectory', 'createDirectory'] as const,
  };
  let result: Awaited<ReturnType<typeof dialog.showOpenDialog>>;
  try {
    result = parent
      ? await dialog.showOpenDialog(parent, { ...options, properties: [...options.properties] })
      : await dialog.showOpenDialog({ ...options, properties: [...options.properties] });
  } catch (error) {
    // 同一缺陷的第二道闸：非 Error 值一旦穿过 IPC，replyWithError 就崩，
    // 用户拿不到任何原因。这里换成带消息的 Error，至少能看见失败理由。
    throw error instanceof Error ? error : new Error(`directory picker failed: ${String(error)}`);
  }
  if (result.canceled || !result.filePaths[0]) {
    return { canceled: true };
  }

  const rootPath = result.filePaths[0];
  const projects = await readProjects();
  const existing = projects.find((item) => item.rootPath === rootPath);
  if (existing) {
    return { canceled: false, project: existing };
  }

  const project: LocalProject = {
    id: crypto.randomUUID(),
    name: projectNameFromPath(rootPath),
    rootPath,
    environment: detectWorkspaceEnvironment(rootPath),
    createdAt: new Date().toISOString(),
  };
  await writeProjects([...projects, project]);
  return { canceled: false, project };
});

ipcMain.handle('project:list', async (): Promise<LocalProject[]> => readProjects());

ipcMain.handle('skill:pick-directory', async (): Promise<SkillDirectoryPickResult> => {
  const result = await dialog.showOpenDialog({
    title: 'Install Skill Directory',
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) {
    return { canceled: true };
  }
  const selectedPath = result.filePaths[0];
  return {
    canceled: false,
    path: selectedPath,
    name: path.basename(selectedPath.replace(/\/+$/, '')) || selectedPath,
  };
});

ipcMain.handle('runtime:status', async () => getLocalRuntimeState());
ipcMain.handle('runtime:command', async (event, command: RealtimeMessage) => {
  const sender = new URL(event.senderFrame?.url || 'about:blank');
  if (sender.protocol !== 'haish:' || sender.hostname !== 'app') throw new Error('Untrusted runtime command');
  const requestId = String(command?.request_id || '');
  if (command?.type === 'task.start') {
    registerTaskStreamOwner(requestId, event.sender.id);
  }
  try {
    return await sendRealtimeCommand(command);
  } catch (error) {
    if (command?.type === 'task.start') {
      forgetTaskStreamOwner(requestId);
    }
    throw error;
  }
});
ipcMain.on('runtime:conversation-subscribe', (event) => {
  const sender = new URL(event.senderFrame?.url || 'about:blank');
  if (sender.protocol !== 'haish:' || sender.hostname !== 'app') return;
  const senderId = event.sender.id;
  addConversationSubscriber(senderId);
  trackSubscriberOwner(event.sender, removeConversationSubscriber);
  ensureRealtimeSocket().catch(() => scheduleRealtimeReconnect());
});
ipcMain.on('runtime:conversation-unsubscribe', (event) => {
  removeConversationSubscriber(event.sender.id);
});
ipcMain.on('runtime:settings-subscribe', (event) => {
  const sender = new URL(event.senderFrame?.url || 'about:blank');
  if (sender.protocol !== 'haish:' || sender.hostname !== 'app') return;
  const senderId = event.sender.id;
  trackSubscriberOwner(event.sender, removeSettingsSubscriber);
  addSettingsSubscriber(senderId);
  ensureRealtimeSocket().then(() => {
    if (hasSettingsSubscriber(senderId)) sendToWebContents(senderId, 'runtime:settings-event', { type: 'settings.resync' });
  }).catch(() => scheduleRealtimeReconnect());
});
ipcMain.on('runtime:settings-unsubscribe', (event) => {
  removeSettingsSubscriber(event.sender.id);
});
ipcMain.on('runtime:approval-subscribe', (event) => {
  const sender = new URL(event.senderFrame?.url || 'about:blank');
  if (sender.protocol !== 'haish:' || sender.hostname !== 'app') return;
  const senderId = event.sender.id;
  addApprovalSubscriber(senderId);
  trackSubscriberOwner(event.sender, removeApprovalSubscriber);
  refreshApprovalSnapshot(senderId).catch((error) => {
    console.warn('[realtime] failed to refresh approval snapshot', error);
    scheduleRealtimeReconnect();
  });
});
ipcMain.on('runtime:approval-unsubscribe', (event) => {
  removeApprovalSubscriber(event.sender.id);
});
ipcMain.on('runtime:schedule-subscribe', (event) => {
  const sender = new URL(event.senderFrame?.url || 'about:blank');
  if (sender.protocol !== 'haish:' || sender.hostname !== 'app') return;
  const senderId = event.sender.id;
  addScheduleSubscriber(senderId);
  trackSubscriberOwner(event.sender, removeScheduleSubscriber);
  ensureRealtimeSocket().then(() => {
    if (hasScheduleSubscriber(senderId)) sendToWebContents(senderId, 'runtime:schedule-event', { type: 'schedule.resync' });
  }).catch(() => scheduleRealtimeReconnect());
});
ipcMain.on('runtime:schedule-unsubscribe', (event) => {
  removeScheduleSubscriber(event.sender.id);
});
ipcMain.handle('tool:read-screenshot', async (event, imagePath: string, taskId: string): Promise<string> => {
  const sender = new URL(event.senderFrame?.url || 'about:blank');
  if (sender.protocol !== 'haish:' || sender.hostname !== 'app') throw new Error('Untrusted screenshot request');
  return readToolScreenshot(runtimeWorkdir(app.getPath('userData'), !devMode), imagePath, taskId);
});
ipcMain.handle('remote-control:start-pairing', async (): Promise<RemotePairingState> => {
  if (!readRemoteSettings(app.getPath('userData'))) {
    throw new Error('Set the remote server address and token in Remote Control first.');
  }
  return remoteAdapterJson('/remote/pairing/start', { method: 'POST' });
});
ipcMain.handle('remote-control:list-devices', async (): Promise<RemoteDevice[]> => {
  const payload = await remoteAdapterJson<{ devices: RemoteDevice[] }>('/remote/devices');
  return payload.devices;
});
ipcMain.handle('remote-control:revoke-device', async (_event, deviceId: string): Promise<boolean> => {
  if (!/^[a-f0-9]{32}$/.test(deviceId)) throw new Error('Invalid remote device ID.');
  await remoteAdapterJson(`/remote/devices/${deviceId}`, { method: 'DELETE' });
  return true;
});
ipcMain.handle('remote-control:status', async (): Promise<RemoteAdapterState> => {
  if (process.platform === 'linux' && remoteControlUnavailable) {
    return { status: 'stopped', origin: remoteAdapterOrigin(), message: remoteControlUnavailable };
  }
  return refreshRemoteAdapterState();
});
ipcMain.handle('remote-control:get-settings', (): RemoteSettings | null => {
  return readRemoteSettings(app.getPath('userData'));
});
ipcMain.handle('remote-control:save-settings', async (_event, settings: RemoteSettings): Promise<RemoteAdapterState> => {
  if (remoteControlUnavailable) throw new Error(remoteControlUnavailable);
  const saved = writeRemoteSettings(app.getPath('userData'), settings);
  return restartRemoteAdapter(runtimePaths(), saved);
});
ipcMain.handle('conversation-reads:get', async (): Promise<Record<string, number>> => {
  const payload = await remoteAdapterJson<{ seen_at?: Record<string, number> }>('/remote/conversation-reads');
  return payload.seen_at || {};
});
ipcMain.handle('conversation-reads:mark', async (_event, conversationId: string, seenAtMs: number): Promise<number> => {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(conversationId)) throw new Error('Invalid conversation ID.');
  const timestamp = Math.round(Number(seenAtMs));
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) throw new Error('Invalid conversation read timestamp.');
  const payload = await remoteAdapterJson<{ seen_at_ms: number }>(
    `/remote/conversation-reads/${encodeURIComponent(conversationId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seen_at_ms: timestamp }),
    },
  );
  return payload.seen_at_ms;
});
ipcMain.handle('dock:notify-task-complete', (event): boolean => {
  return requestDockAttention(BrowserWindow.fromWebContents(event.sender));
});
ipcMain.handle('dock:set-task-badge', (_event, count: number): number => setDockTaskBadge(count));
ipcMain.handle('window:state', (event) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  return window ? getWindowVisualState(window) : { fullScreen: false, maximized: false };
});
ipcMain.handle('app-update:state', () => getAppUpdateState());
ipcMain.handle('app-update:check', () => checkForAppUpdates());
ipcMain.handle('app-update:download', () => downloadAppUpdate());
ipcMain.handle('app-update:install', () => installAppUpdate());
ipcMain.handle('app-update:apply', () => applyLatestAppUpdate());
ipcMain.handle('clipboard:write-image', (_event, dataUrl: string): boolean => {
  if (
    typeof dataUrl !== 'string' ||
    dataUrl.length > CLIPBOARD_IMAGE_MAX_DATA_URL_LENGTH ||
    !dataUrl.startsWith('data:image/')
  )
    return false;
  const image = nativeImage.createFromDataURL(dataUrl);
  if (image.isEmpty()) return false;
  const { width, height } = image.getSize();
  if (!width || !height || width * height > CLIPBOARD_IMAGE_MAX_PIXELS) return false;
  clipboard.writeImage(image);
  return true;
});

ipcMain.handle('fs:list-directory', async (_event, projectId: string, relativePath = ''): Promise<FileEntry[]> => {
  const preview = await subsystemPreview(await resolveProjectRoot(projectId), relativePath, 'list');
  if (preview !== null) return preview;
  const target = await resolveInsideProject(projectId, relativePath);
  const entries = await fs.readdir(target, { withFileTypes: true });
  const rows = await Promise.all(
    entries.map(async (entry) => {
      const entryRelativePath = path.posix.join(relativePath.split(path.sep).join('/'), entry.name);
      const absolutePath = path.join(target, entry.name);
      const stats = await fs.stat(absolutePath);
      return {
        name: entry.name,
        relativePath: entryRelativePath,
        kind: entry.isDirectory() ? 'directory' : 'file',
        size: entry.isFile() ? stats.size : undefined,
        modifiedAt: stats.mtime.toISOString(),
      } satisfies FileEntry;
    }),
  );
  return rows.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
});

ipcMain.handle('fs:read-file', async (_event, projectId: string, relativePath: string): Promise<ReadFileResult> => {
  const preview = await subsystemPreview(await resolveProjectRoot(projectId), relativePath, 'read');
  if (preview !== null) return preview;
  const target = await resolveInsideProject(projectId, relativePath);
  const stats = await fs.stat(target);
  if (!stats.isFile()) {
    throw new Error('Path is not a file.');
  }
  if (stats.size > 1024 * 1024) {
    throw new Error('File is larger than the 1MB preview limit.');
  }
  return {
    relativePath,
    content: await fs.readFile(target, 'utf8'),
    encoding: 'utf8',
  };
});

// Electron shows the item in the platform's file manager and selects it when supported.
ipcMain.handle('fs:open-path', async (_event, target: string): Promise<OpenPathResult> => {
  const value = typeof target === 'string' ? target : '';
  if (!value || value.includes('\0') || /[\r\n]/.test(value) || !path.isAbsolute(value)) {
    return { ok: false, error: 'Only absolute local paths can be shown in the file manager.' };
  }
  // The Windows shell requires native path separators.
  const localPath = path.normalize(value);
  try {
    await fs.lstat(localPath);
    shell.showItemInFolder(localPath);
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error && 'code' in error && error.code === 'ENOENT'
      ? 'The target does not exist.'
      : error instanceof Error ? error.message : String(error);
    return { ok: false, error: `Could not show ${localPath} in the file manager. ${message}` };
  }
});

app
  .whenReady()
  .then(() => {
    if (!gotTheLock || runtimeStopInFlight) return;
    appSleepGuard.start();
    if (!(process.platform === 'win32' && devMode)) app.setName('Haish');
    applyDockIcon();
    setupAppUpdater(async () => {
      stopRealtimeClient();
      await Promise.all([stopLocalRuntime(), stopRemoteAdapter()]);
    });
    ensureRealtimeSocket().catch((error) => {
      console.error('Failed to connect to local Haish runtime:', error);
      scheduleRealtimeReconnect();
    });
    if (!remoteControlUnavailable) {
      ensureRemoteAdapter(runtimePaths()).catch((error) => {
        console.error('Failed to start the remote adapter:', error);
      });
    }
    registerWebProtocol();
    createWindow();
    watchDevWebBundle();
    app.on('activate', () => {
      stopDockAttention();
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  })
  .catch((error) => console.error('Failed to start Haish:', error));

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

let runtimeStopInFlight = false;
app.on('before-quit', (event) => {
  if (runtimeStopInFlight) {
    return;
  }
  runtimeStopInFlight = true;
  event.preventDefault();
  // 实时通道整体收尾（重连定时器、15 秒快照、直播流登记、socket），细节在 realtime-client。
  stopRealtimeClient();
  appSleepGuard.stop();
  for (const window of BrowserWindow.getAllWindows()) {
    window.destroy();
  }
  Promise.allSettled([stopLocalRuntime(), stopRemoteAdapter()])
    .then((results) => {
      for (const result of results) {
        if (result.status === 'rejected') {
          console.error('Failed to stop a local service cleanly:', result.reason);
        }
      }
    })
    .finally(() => app.quit());
});
