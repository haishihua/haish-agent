import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import electron from 'electron';

// A local macOS dev launcher may ignore CLI script arguments; use stock Electron.
const stock = path.resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
const executable = process.platform === 'darwin' && existsSync(stock) ? stock : electron;
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(executable, ['scripts/linux-updater-network-fixture.cjs'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
let output = '';
child.stdout.on('data', (data) => { output += data; process.stdout.write(data); });
const status = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => { child.kill(); reject(new Error('Electron network test timed out')); }, 30000);
  child.once('error', (error) => { clearTimeout(timer); reject(error); });
  child.once('close', (code) => { clearTimeout(timer); resolve(code); });
});
if (status !== 0 || !output.includes('PASS: Electron updater session uses proxy')) process.exitCode = 1;
