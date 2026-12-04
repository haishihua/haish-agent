// Windows desktop shortcut: start the last complete build immediately, then
// rebuild the renderer in a staging directory while the window is open.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = path.join(root, '.dev-data');
const lockPath = path.join(data, 'launcher.lock');
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const compiled = path.join(root, 'dist-electron', 'main', 'main.js');
const preload = path.join(root, 'dist-electron', 'preload', 'preload.js');
const index = path.join(root, 'app-web', 'dist', 'index.html');
const electronStage = path.join(data, 'electron-build');
const electronReady = path.join(data, 'electron-build.ready');

fs.mkdirSync(data, { recursive: true });
function claimLock() {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(fd, String(process.pid));
      fs.closeSync(fd);
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const pid = Number(fs.readFileSync(lockPath, 'utf8').trim());
      if (!Number.isSafeInteger(pid) || pid <= 0) return false; // another launcher may be writing it
      try { process.kill(pid, 0); return false; } catch (err) {
        if (err.code !== 'ESRCH') return false;
      }
      try { fs.unlinkSync(lockPath); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
  }
  return false;
}
function releaseLock() {
  try {
    if (fs.readFileSync(lockPath, 'utf8').trim() === String(process.pid)) fs.unlinkSync(lockPath);
  } catch (err) { if (err.code !== 'ENOENT') console.error('[launcher] lock cleanup:', err.message); }
}
function run(file, args, env = process.env, windowsHide = true) {
  return spawn(file, args, { cwd: root, env, stdio: 'inherit', windowsHide });
}
function wait(child) {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
}
function stopTree(child) {
  if (child && child.exitCode === null && child.signalCode === null && child.pid) {
    spawnSync('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
  }
}
function hasWebBuild() {
  try {
    const html = fs.readFileSync(index, 'utf8');
    const entries = [...html.matchAll(/(?:src|href)="\.\/(assets\/[^"?#]+)(?:\?[^"#]*)?"/g)].map(m => m[1]);
    return entries.length > 0 && entries.every(entry => fs.existsSync(path.join(root, 'app-web', 'dist', entry)));
  } catch { return false; }
}
async function requireSuccess(child, label) {
  const result = await wait(child);
  if (result.code !== 0) throw new Error(`${label} failed (code ${result.code}, signal ${result.signal})`);
}

let watcher;
let compiler;
let app;
let watcherFailed = false;
let compilerFailed = false;
let exiting = false;
async function main() {
  if (process.platform !== 'win32') throw new Error('Windows launcher only');
  if (!claimLock()) { console.log('[launcher] Another launcher is already starting or running.'); return; }
  try {
    for (const file of [electron, vite, tsc]) if (!fs.existsSync(file)) throw new Error(`Missing dependency: ${file}. Run npm install.`);
    // Promote only a fully completed previous compile before starting Electron.
    if (fs.existsSync(electronReady)) {
      console.log('[launcher] Applying the completed Electron build.');
      fs.cpSync(electronStage, path.join(root, 'dist-electron'), { recursive: true, force: true });
      fs.unlinkSync(electronReady);
    }
    // Only the first launch or missing/incomplete outputs need a blocking build.
    if (!fs.existsSync(compiled) || !fs.existsSync(preload)) {
      console.log('[launcher] Compiling Electron (no existing build).');
      await requireSuccess(run(process.execPath, [tsc, '-p', 'tsconfig.electron.json', '--noEmitOnError']), 'Electron build');
    }
    if (!hasWebBuild()) {
      console.log('[launcher] Building the web UI (no complete existing build).');
      await requireSuccess(run(process.execPath, [vite, 'build', '--config', 'vite.app-web.config.ts']), 'Web build');
      if (!hasWebBuild()) throw new Error('Web build did not produce a complete index.');
    }
    const appEnv = { ...process.env };
    delete appEnv.ELECTRON_RUN_AS_NODE;
    console.log('[launcher] Opening Haish Dev from the last complete build.');
    app = run(electron, ['.'], appEnv, false);
    const appExit = wait(app);
    // Compile to an isolated directory. A success marker is written only after
    // tsc finishes, so closing the app mid-compile cannot corrupt live outputs.
    compiler = run(process.execPath, [tsc, '-p', 'tsconfig.electron.json', '--noEmitOnError', '--outDir', electronStage]);
    const compileExit = wait(compiler).then(result => {
      if (!exiting && result.code === 0) fs.writeFileSync(electronReady, 'ready\n');
      else if (!exiting) { compilerFailed = true; console.error('[launcher] Electron build failed; next launch may use an older build.'); }
    }).catch(error => { if (!exiting) { compilerFailed = true; console.error('[launcher] Electron build error:', error); } });
    const watchEnv = { ...process.env, HAISH_WINDOWS_STAGED_WEB: '1' };
    watcher = run(process.execPath, [vite, 'build', '--config', 'vite.app-web.config.ts', '--mode', 'desktop-watch', '--watch'], watchEnv);
    const watchExit = wait(watcher).then(result => {
      if (!exiting) { watcherFailed = true; console.error('[launcher] Web watcher stopped unexpectedly:', result); }
    }).catch(error => { if (!exiting) { watcherFailed = true; console.error('[launcher] Web watcher error:', error); } });
    const result = await appExit;
    exiting = true;
    stopTree(watcher);
    stopTree(compiler);
    await Promise.all([watchExit, compileExit]);
    if (result.code !== 0) throw new Error(`Haish Dev exited unexpectedly (code ${result.code}, signal ${result.signal})`);
    if (watcherFailed || compilerFailed) throw new Error('A development build failed. See the log for details.');
    console.log('[launcher] Haish Dev closed normally.');
  } finally {
    exiting = true;
    stopTree(watcher);
    stopTree(compiler);
    stopTree(app);
    releaseLock();
  }
}
main().catch(error => { console.error('[launcher]', error); process.exitCode = 1; });
