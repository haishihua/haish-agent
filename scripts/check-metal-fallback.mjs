import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import electron from 'electron';

const server = await createServer({ configFile: 'vite.app-web.config.ts', server: { host: '127.0.0.1', port: 0, strictPort: false } });
let child;
try {
  await server.listen();
  const address = server.httpServer.address();
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const stock = resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
  const executable = process.platform === 'darwin' && existsSync(stock) ? stock : electron;
  child = spawn(executable, ['scripts/metal-fallback-fixture.cjs', `http://127.0.0.1:${address.port}/tests/fixtures/metal-fallback.html`], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  let output = '';
  child.stdout.on('data', (data) => { output += data; process.stdout.write(data); });
  const code = await new Promise((done, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('Metal fixture timed out')); }, 45000);
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (status) => { clearTimeout(timer); done(status); });
  });
  if (code !== 0 || ['normal', 'unavailable', 'offscreen', 'webgl2'].some(mode => !output.includes(`PASS: ${mode} `))) process.exitCode = 1;
} finally {
  if (child && child.exitCode === null && child.signalCode === null) child.kill();
  await server.close();
}
