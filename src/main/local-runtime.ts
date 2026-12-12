import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import net from 'node:net';
import { processAlive } from './process-liveness.js';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type LocalRuntimeStatus = 'idle' | 'starting' | 'ready' | 'failed' | 'stopped';

export type LocalRuntimeState = {
  status: LocalRuntimeStatus;
  baseUrl: string;
  pid?: number;
  message?: string;
};

type RuntimePaths = {
  userDataPath: string;
  resourcesPath: string;
  isPackaged: boolean;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// dist-electron/main/local-runtime.js -> repo root
const PROJECT_ROOT = path.resolve(__dirname, '../..');

const DEFAULT_RUNTIME_REPO = '/Users/zhanruitao/py-project/haish-agent-core';
const BUNDLED_RUNTIME_DIR = 'haish-agent-core';
const WINDOWS = process.platform === 'win32';
const BUNDLED_RUNTIME_EXECUTABLE = path.join('bin', 'haish-runtime', WINDOWS ? 'haish-runtime.exe' : 'haish-runtime');
// Local runtime startup measured 30-40s on a clean machine (heavy Python
// import graph + session/state deserialization from the workdir). Doubled
// from 60s to give headroom under load / large saved state, so we don't
// kill a backend that's just slow to reach ready.
const START_TIMEOUT_MS = 120_000;
// Desktop quit has one five-second budget: graceful cleanup, then termination.
const SHUTDOWN_TOTAL_MS = 5_000;
const SHUTDOWN_GRACE_MS = 2_000;
const SHUTDOWN_FORCE_REAP_MS = 250;
const RUNTIME_SHUTDOWN_GRACE_MS = 3_000;

// Dev-mode lookup order for the Python backend repo (haish-agent-core):
//   1. HAISH_LOCAL_RUNTIME_CWD env var (explicit override)
//   2. ../haish-agent-core sibling of this repo
//   3. ./haish-agent-core inside this repo
const DEV_RUNTIME_REPO_CANDIDATES = [
  path.resolve(PROJECT_ROOT, '..', 'haish-agent-core'),
  path.resolve(PROJECT_ROOT, 'haish-agent-core'),
  path.join(os.homedir(), 'Desktop', BUNDLED_RUNTIME_DIR),
  path.join(os.homedir(), 'Desktop', '打工人', BUNDLED_RUNTIME_DIR),
  DEFAULT_RUNTIME_REPO,
];

let child: ChildProcessWithoutNullStreams | null = null;
let state: LocalRuntimeState = { status: 'idle', baseUrl: '' };
let startPromise: Promise<LocalRuntimeState> | null = null;
// 当前 App 接管的后端 workdir，用于退出时终止进程并清理 pid 文件。
let currentWorkdir: string | null = null;

const RUNTIME_PID_FILE = 'runtime.pid';

function choosePython(runtimeRepo: string): string {
  if (process.env.HAISH_LOCAL_RUNTIME_PYTHON) {
    return process.env.HAISH_LOCAL_RUNTIME_PYTHON;
  }
  if (WINDOWS) {
    const venvPython = path.join(runtimeRepo, '.venv', 'Scripts', 'python.exe');
    return fs.existsSync(venvPython) ? venvPython : 'python';
  }
  const candidates = [
    path.join(runtimeRepo, '.venv/bin/python3'),
    path.join(runtimeRepo, '.venv/bin/python'),
    '/opt/homebrew/bin/python3',
    '/usr/local/bin/python3',
    '/usr/bin/python3',
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'python3';
}

function chooseRuntimeCommand(runtimeRepo: string, isPackaged: boolean): { command: string; argsPrefix: string[] } {
  const bundledRuntimeExecutable = path.join(runtimeRepo, BUNDLED_RUNTIME_EXECUTABLE);
  if (fs.existsSync(bundledRuntimeExecutable)) {
    return { command: bundledRuntimeExecutable, argsPrefix: [] };
  }
  if (isPackaged) throw new Error(`Bundled runtime executable missing: ${bundledRuntimeExecutable}`);
  return { command: choosePython(runtimeRepo), argsPrefix: ['-m', 'haish_agent_core.app.web'] };
}

function runtimeRepoPath(paths: RuntimePaths): string {
  // Packaged builds are self-contained and must never depend on a developer checkout.
  if (!paths.isPackaged && process.env.HAISH_LOCAL_RUNTIME_CWD) {
    return process.env.HAISH_LOCAL_RUNTIME_CWD;
  }
  const bundledRuntime = path.join(paths.resourcesPath, BUNDLED_RUNTIME_DIR);
  if (paths.isPackaged) return bundledRuntime;
  for (const candidate of DEV_RUNTIME_REPO_CANDIDATES) {
    if (
      fs.existsSync(path.join(candidate, 'pyproject.toml'))
      && fs.existsSync(path.join(candidate, 'src', 'haish_agent_core'))
    ) {
      return candidate;
    }
  }
  throw new Error(
    'Could not locate the Haish Python backend (haish-agent-core). '
    + `Looked for: ${DEV_RUNTIME_REPO_CANDIDATES.join(', ')}. `
    + 'Clone the haish-agent-core repo next to this project, or set '
    + 'HAISH_LOCAL_RUNTIME_CWD to its absolute path.',
  );
}

export function runtimeWorkdir(userDataPath: string, isPackaged = true): string {
  return (isPackaged && process.env.HAISH_LOCAL_RUNTIME_WORKDIR) || path.join(userDataPath, 'runtime');
}

function parseEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) {
    return {};
  }
  const result: Record<string, string> = {};
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[match[1]] = value;
  }
  return result;
}

function ensureRuntimeMcpConfig(runtimeRepo: string, workdir: string, isPackaged: boolean): string {
  const runtimeMcpConfig = path.join(workdir, 'mcp.json');
  if (fs.existsSync(runtimeMcpConfig)) {
    return runtimeMcpConfig;
  }

  const bundledMcpConfig = path.join(runtimeRepo, 'mcp.json');
  if ((!WINDOWS || isPackaged) && fs.existsSync(bundledMcpConfig)) {
    fs.copyFileSync(bundledMcpConfig, runtimeMcpConfig);
  } else {
    fs.writeFileSync(runtimeMcpConfig, `${JSON.stringify({ servers: {} }, null, 2)}\n`, 'utf8');
  }
  return runtimeMcpConfig;
}

function runtimeEnv(paths: RuntimePaths, runtimeRepo: string, workdir: string): NodeJS.ProcessEnv {
  const isolatedWindowsDev = WINDOWS && !paths.isPackaged;
  const envFile = (!isolatedWindowsDev && process.env.HAISH_LOCAL_RUNTIME_ENV_FILE)
    || path.join(paths.userDataPath, 'runtime.env');
  const pythonPath = path.join(runtimeRepo, 'src');
  const userEnv = parseEnvFile(envFile);
  const inheritedEnv = { ...process.env };
  if (isolatedWindowsDev) {
    for (const key of Object.keys(inheritedEnv)) {
      if (/^(HAISH_|.*(?:API_KEY|TOKEN|SECRET|PASSWORD)$)/i.test(key)) delete inheritedEnv[key];
    }
  }
  const explicitMcpConfig = !isolatedWindowsDev
    ? (process.env.HAISH_MCP_CONFIG || userEnv.HAISH_MCP_CONFIG)
    : userEnv.HAISH_MCP_CONFIG;
  const devHome = path.join(paths.userDataPath, 'home');
  const browserTools = path.join(paths.userDataPath, 'browser-use');
  const browserInstance = createHash('sha256').update(path.resolve(paths.userDataPath)).digest('hex').slice(0, 16);
  if (isolatedWindowsDev) fs.mkdirSync(devHome, { recursive: true });
  if (!paths.isPackaged) fs.mkdirSync(path.join(browserTools, 'bin'), { recursive: true });
  return {
    ...inheritedEnv,
    ...(!explicitMcpConfig ? { HAISH_MCP_CONFIG: ensureRuntimeMcpConfig(runtimeRepo, workdir, paths.isPackaged) } : {}),
    ...userEnv,
    ...(isolatedWindowsDev ? { HOME: devHome, USERPROFILE: devHome } : {}),
    ...(!paths.isPackaged ? {
      HAISH_ENVIRONMENT_BUNDLE: path.join(PROJECT_ROOT, 'build', 'runtime', 'haish-agent-core', 'wsl-worker'),
      // Development must not share production's tools or mutable browser resources.
      HAISH_BROWSER_CHANNEL: 'dev',
      HAISH_BROWSER_INSTANCE: browserInstance,
      HAISH_ISOLATED_BROWSER_RUNTIME: '1',
      UV_TOOL_DIR: path.join(browserTools, 'tools'),
      UV_TOOL_BIN_DIR: path.join(browserTools, 'bin'),
    } : {}),
    HAISH_APP_HOME: workdir,
    HAISH_APP_WORKDIR: workdir,
    PYTHONPATH: !isolatedWindowsDev && process.env.PYTHONPATH ? `${pythonPath}${path.delimiter}${process.env.PYTHONPATH}` : pythonPath,
    PYTHONUNBUFFERED: '1',
  };
}

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === 'object') {
          resolve(address.port);
        } else {
          reject(new Error('Could not allocate local runtime port.'));
        }
      });
    });
  });
}

async function waitForRuntime(baseUrl: string, timeoutMs: number): Promise<void> {
  const startedAt = Date.now();
  let lastError: unknown = null;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        return;
      }
      lastError = new Error(`healthcheck returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw lastError instanceof Error ? lastError : new Error('Local runtime did not become ready.');
}

function runtimePidFile(workdir: string): string {
  return path.join(workdir, RUNTIME_PID_FILE);
}

function readPidRecord(workdir: string): { pid: number; port: number } | null {
  try {
    const raw = JSON.parse(fs.readFileSync(runtimePidFile(workdir), 'utf8'));
    if (typeof raw.pid === 'number' && typeof raw.port === 'number') {
      return { pid: raw.pid, port: raw.port };
    }
  } catch {
    // 文件缺失或损坏：视为没有可复用的实例。
  }
  return null;
}

function writePidRecord(workdir: string, pid: number, port: number): void {
  try {
    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(runtimePidFile(workdir), JSON.stringify({ pid, port }), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch (error) {
    console.error('[local-runtime] Failed to write runtime pid file:', error);
  }
}

function removePidRecord(workdir: string): void {
  try {
    fs.rmSync(runtimePidFile(workdir), { force: true });
  } catch {
    // 清理失败忽略。
  }
}

function runtimeProcessTree(rootPid: number): number[] {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return [rootPid];
  let output: string;
  try {
    output = execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' });
  } catch {
    return [rootPid];
  }
  const childrenByParent = new Map<number, number[]>();
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s*$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const parentPid = Number(match[2]);
    childrenByParent.set(parentPid, [...(childrenByParent.get(parentPid) || []), pid]);
  }
  const visited = new Set<number>();
  const childFirst: number[] = [];
  const visit = (pid: number) => {
    if (visited.has(pid)) return;
    visited.add(pid);
    for (const childPid of childrenByParent.get(pid) || []) visit(childPid);
    childFirst.push(pid);
  };
  visit(rootPid);
  return childFirst;
}

function signalProcesses(pids: number[], signal: NodeJS.Signals): void {
  for (const pid of pids) {
    if (!processAlive(pid)) continue;
    try {
      process.kill(pid, signal);
    } catch {
      // The process exited between the liveness check and the signal.
    }
  }
}

async function waitForProcessTreeExit(pids: number[], timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (pids.some(processAlive) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return pids.every((pid) => !processAlive(pid));
}

function isHaishBackendCommand(command: string): boolean {
  return command.includes('haish_agent_core.app.web') || command.includes('haish-runtime');
}

// 兜底清理：pid 文件丢失、损坏或升级前启动的旧后端仍可能残留。
// 这里按 workdir 精确匹配查杀，只在本进程即将启动新后端时调用。
function reapStaleBackends(workdir: string): void {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return;
  let output: string;
  try {
    output = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' });
  } catch {
    return;
  }
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(.+)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const command = match[2];
    if (!isHaishBackendCommand(command)) continue;
    if (!command.includes('--workdir') || !command.includes(workdir)) continue;
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // 已退出或无权限，忽略。
    }
  }
}

// 复用健康的旧后端：pid 文件指向的进程还活着且 /api/health 正常，
// 就接管它的运行和退出生命周期（密钥不变、会话不丢、不会出现双后端）。
async function tryReuseExistingRuntime(paths: RuntimePaths): Promise<LocalRuntimeState | null> {
  const workdir = runtimeWorkdir(paths.userDataPath, paths.isPackaged);
  const record = readPidRecord(workdir);
  // The marker is bound to the process that actually received the isolated env.
  try {
    const marker = JSON.parse(fs.readFileSync(path.join(workdir, 'browser-runtime-isolated-v2'), 'utf8'));
    if (!record || marker.pid !== record.pid || marker.port !== record.port) return null;
  } catch {
    return null;
  }
  if (!record) {
    return null;
  }
  const baseUrl = `http://127.0.0.1:${record.port}`;
  if (!processAlive(record.pid)) {
    removePidRecord(workdir);
    return null;
  }
  try {
    await waitForRuntime(baseUrl, 5_000);
  } catch {
    // 进程活着但健康检查不通（启动中卡死/半死）：关掉它，让下面重新拉起。
    try {
      process.kill(record.pid, 'SIGTERM');
    } catch {
      // 忽略。
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    if (processAlive(record.pid)) {
      try {
        process.kill(record.pid, 'SIGKILL');
      } catch {
        // 忽略。
      }
    }
    removePidRecord(workdir);
    return null;
  }
  currentWorkdir = workdir;
  state = { status: 'ready', baseUrl, pid: record.pid };
  return state;
}

export async function startLocalRuntime(paths: RuntimePaths): Promise<LocalRuntimeState> {
  if (state.status === 'ready') {
    return state;
  }
  if (startPromise) {
    return startPromise;
  }

  startPromise = (async () => {
    const runtimeRepo = runtimeRepoPath(paths);
    const runtimeCommand = chooseRuntimeCommand(runtimeRepo, paths.isPackaged);
    const port = Number(((!WINDOWS || paths.isPackaged) && process.env.HAISH_LOCAL_RUNTIME_PORT) || await findFreePort());
    const workdir = runtimeWorkdir(paths.userDataPath, paths.isPackaged);
    const baseUrl = `http://127.0.0.1:${port}`;

    fs.mkdirSync(workdir, { recursive: true });
    state = { status: 'starting', baseUrl };

    // 兜底清理同 workdir 的残留后端，避免并行 runtime 争用本地状态。
    reapStaleBackends(workdir);

    child = spawn(
      runtimeCommand.command,
      [
        ...runtimeCommand.argsPrefix,
        ...(!paths.isPackaged ? ['--training-trace'] : []),
        '--parent-stdin',
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--workdir',
        workdir,
        '--cors-origin',
        'haish://app',
      ],
      {
        cwd: workdir,
        env: runtimeEnv(paths, runtimeRepo, workdir),
        windowsHide: true,
      },
    );

    child.on('error', (error) => {
      const message = `Local runtime failed to launch: ${error.message}`;
      state = { status: 'failed', baseUrl, message };
      child = null;
      startPromise = null;
    });
    child.stdout.on('data', (chunk) => {
      console.log(`[haish-runtime] ${String(chunk).trimEnd()}`);
    });
    child.stderr.on('data', (chunk) => {
      console.error(`[haish-runtime] ${String(chunk).trimEnd()}`);
    });
    const launchFailure = new Promise<never>((_resolve, reject) => {
      child?.once('error', (error) => reject(error));
      child?.once('exit', (code, signal) => {
        reject(new Error(
          `Local runtime exited before becoming ready${code === null ? '' : ` with code ${code}`}${signal ? ` (${signal})` : ''}.`,
        ));
      });
    });
    child.on('exit', (code, signal) => {
      const message = `Local runtime exited${code === null ? '' : ` with code ${code}`}${signal ? ` (${signal})` : ''}.`;
      if (state.status !== 'stopped') {
        state = { status: 'failed', baseUrl, message };
      }
      child = null;
      startPromise = null;
    });

    currentWorkdir = workdir;
    const spawnedPid = child.pid;
    if (spawnedPid !== undefined) {
      writePidRecord(workdir, spawnedPid, port);
      if (!paths.isPackaged) {
        fs.writeFileSync(path.join(workdir, 'browser-runtime-isolated-v2'), JSON.stringify({ pid: spawnedPid, port }));
      }
    }

    try {
      await Promise.race([waitForRuntime(baseUrl, START_TIMEOUT_MS), launchFailure]);
      state = { status: 'ready', baseUrl, pid: child.pid };
      return state;
    } catch (error) {
      const message = String((error as Error)?.message || error);
      if (WINDOWS && child?.pid && child.exitCode === null) await stopWindowsRuntimeTree(child);
      else child?.kill();
      if (currentWorkdir) {
        removePidRecord(currentWorkdir);
      }
      currentWorkdir = null;
      state = { status: 'failed', baseUrl, message };
      throw new Error(`Local runtime failed to start: ${message}`);
    } finally {
      startPromise = null;
    }
  })();

  return startPromise;
}

export async function ensureLocalRuntime(paths: RuntimePaths): Promise<LocalRuntimeState> {
  if (state.status === 'ready') {
    return state;
  }
  if (state.status === 'starting' && startPromise) {
    return startPromise;
  }
  // Reuse only dev backends launched with the browser-runtime isolation marker.
  if (!paths.isPackaged && !WINDOWS) {
    const reused = await tryReuseExistingRuntime(paths);
    if (reused) return reused;
  }
  return startLocalRuntime(paths);
}

export function getLocalRuntimeState(): LocalRuntimeState {
  return state;
}

async function stopWindowsRuntimeTree(proc: ChildProcessWithoutNullStreams, timeoutMs = SHUTDOWN_TOTAL_MS): Promise<void> {
  const pid = proc.pid;
  if (!pid || proc.exitCode !== null || proc.signalCode !== null) return;
  try {
    const { execFile } = await import('node:child_process');
    await new Promise<void>((resolve, reject) => {
      execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: Math.max(1, timeoutMs) },
        (error) => error ? reject(error) : resolve());
    });
  } catch (error) {
    if (!processAlive(pid)) return;
    console.error('[local-runtime] Failed to stop Windows runtime process tree:', error);
    proc.kill();
  }
}

export async function stopLocalRuntime(): Promise<void> {
  const deadline = Date.now() + SHUTDOWN_TOTAL_MS;
  const remaining = () => Math.max(0, deadline - Date.now());
  const ownedChild = child;
  const runtimePid = ownedChild?.pid ?? state.pid;
  const workdir = currentWorkdir;
  state = { ...state, status: 'stopped' };
  child = null;
  startPromise = null;
  if (ownedChild?.pid && processAlive(ownedChild.pid)) {
    ownedChild.stdin.on('error', () => {});
    ownedChild.stdin.end('shutdown\n');
    await waitForProcessTreeExit([ownedChild.pid], Math.min(RUNTIME_SHUTDOWN_GRACE_MS, remaining()));
  }
  if (WINDOWS) {
    if (ownedChild?.pid && processAlive(ownedChild.pid)) await stopWindowsRuntimeTree(ownedChild, remaining());
  } else if (runtimePid && processAlive(runtimePid)) {
    const trackedPids = runtimeProcessTree(runtimePid);
    signalProcesses(trackedPids, 'SIGTERM');
    if (!await waitForProcessTreeExit(trackedPids, Math.min(SHUTDOWN_GRACE_MS, remaining()))) {
      const forceTargets = [...new Set([...trackedPids, ...runtimeProcessTree(runtimePid)])];
      signalProcesses(forceTargets, 'SIGKILL');
      console.warn('[local-runtime] Shutdown budget exhausted; force-stopping remaining owned processes.');
      await waitForProcessTreeExit(forceTargets, Math.min(SHUTDOWN_FORCE_REAP_MS, remaining()));
    }
  }

  if (workdir) {
    removePidRecord(workdir);
  }
  currentWorkdir = null;
}
