// Integration check of the actual Electron updater network adapter against a
// local proxy. No external network or package installation.
const { app, session } = require('electron');
const http = require('node:http');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');

const listen = (server) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = (server) => new Promise((resolve) => server.close(resolve));

app.whenReady().then(async () => {
  const { linuxUpdaterFetch } = await import(pathToFileURL(path.resolve('dist-electron/main/linux-updater-network.js')).href);
  const { NET_SESSION_NAME } = require('electron-updater/out/electronHttpExecutor.js');
  let recordedPartition;
  const originalFromPartition = session.fromPartition;
  try {
    session.fromPartition = (...args) => {
      recordedPartition = args[0];
      return originalFromPartition.apply(session, args);
    };
    await assert.rejects(linuxUpdaterFetch('http://127.0.0.1:1', { signal: AbortSignal.timeout(1000) }));
    assert.equal(recordedPartition, NET_SESSION_NAME, 'Linux must use the electron-updater partition');
  } finally {
    session.fromPartition = originalFromPartition;
  }
  let count = 0;
  const packageBytes = Buffer.from('verified through proxy');
  const digest = crypto.createHash('sha256').update(packageBytes).digest('hex');
  const proxy = http.createServer((req, res) => {
    count += 1;
    if (req.url.endsWith('/redirect')) {
      res.writeHead(302, { Location: 'http://updates.test/package' });
      res.end();
    } else if (req.url.endsWith('/package')) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(packageBytes);
    } else if (req.url.endsWith('/timeout')) {
      // Kept open until the AbortSignal cancels the request.
    } else {
      res.writeHead(404).end();
    }
  });
  const timeout = setTimeout(() => { console.error('Electron network fixture timed out'); app.exit(1); }, 20000);
  try {
    const port = await listen(proxy);
    const updaterSession = session.fromPartition(NET_SESSION_NAME, { cache: false });
    await updaterSession.setProxy({ mode: 'fixed_servers', proxyRules: `http=127.0.0.1:${port}`, proxyBypassRules: '<-loopback>' });
    let file;
    try {
      const { downloadLinuxUpdate } = await import(pathToFileURL(path.resolve('dist-electron/main/linux-deb-update.js')).href);
      const url = 'http://updates.test/redirect';
      const progress = [];
      file = await downloadLinuxUpdate({ version: '0.0.50', url, sha256: digest, size: packageBytes.length }, (value) => progress.push(value), linuxUpdaterFetch);
      assert.deepEqual(await fs.readFile(file), packageBytes);
      assert.equal(progress.at(-1), 100);
      assert.equal(count, 2, 'redirect and package must both pass through the updater session proxy');
      const broken = { version: '0.0.50', url, sha256: '0'.repeat(64), size: packageBytes.length };
      await assert.rejects(downloadLinuxUpdate(broken, () => {}, linuxUpdaterFetch), /checksum mismatch/);
      await assert.rejects(linuxUpdaterFetch('http://updates.test/timeout', { signal: AbortSignal.timeout(150) }));
    } finally {
      if (file) await fs.rm(path.dirname(file), { recursive: true, force: true });
    }
    console.log('PASS: Electron updater session uses proxy, follows redirects, verifies bytes and aborts');
    await close(proxy);
    clearTimeout(timeout);
    app.exit(0);
  } catch (error) {
    console.error('FAIL:', error.stack || error);
    await close(proxy);
    clearTimeout(timeout);
    app.exit(1);
  }
}).catch((error) => { console.error(error); app.exit(1); });
