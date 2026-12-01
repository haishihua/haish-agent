import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isNewerLinuxVersion, selectLinuxUpdate, downloadLinuxUpdate, checkLinuxUpdate } from '../../src/main/linux-deb-update.ts';

const data = Buffer.from('verified Debian package');
const digest = createHash('sha256').update(data).digest('hex');
const asset = {
  name: 'Haish-0.0.48-linux-x64.deb',
  browser_download_url: 'https://github.com/haishihua/haish-agent/releases/download/v0.0.48/Haish-0.0.48-linux-x64.deb',
  digest: `sha256:${digest}`,
  size: data.length,
};
const release = { tag_name: 'v0.0.48', assets: [asset] };

test('Linux update selects only newer stable releases with the exact verified package', () => {
  assert.equal(isNewerLinuxVersion('0.1.0', '0.0.99'), true);
  assert.equal(isNewerLinuxVersion('0.0.48', '0.0.48'), false);
  assert.equal(isNewerLinuxVersion('0.0.47', '0.0.48'), false);
  assert.equal(isNewerLinuxVersion('0.0.49-beta', '0.0.48'), false);
  assert.equal(selectLinuxUpdate(release, '0.0.48'), null);
  assert.deepEqual(selectLinuxUpdate(release, '0.0.47'), { version: '0.0.48', url: asset.browser_download_url, sha256: digest, size: data.length });
  assert.throws(() => selectLinuxUpdate({ ...release, prerelease: true }, '0.0.47'));
  for (const bad of [
    { ...asset, digest: undefined },
    { ...asset, browser_download_url: 'https://example.org/evil.deb' },
    { ...asset, size: 0 },
    { ...asset, name: 'different.deb' },
  ]) assert.throws(() => selectLinuxUpdate({ ...release, assets: [bad] }, '0.0.47'));
});

test('Linux updater checks release and verifies bytes before exposing the package', async () => {
  const originalFetch = globalThis.fetch;
  let file;
  try {
    globalThis.fetch = async (url) => url.includes('api.github.com')
      ? new Response(JSON.stringify(release), { status: 200 })
      : new Response(data, { status: 200 });
    const update = await checkLinuxUpdate('0.0.47');
    const progress = [];
    file = await downloadLinuxUpdate(update, (percent) => progress.push(percent));
    assert.deepEqual(await fs.readFile(file), data);
    assert.equal(progress.at(-1), 100);
    assert.equal((await fs.stat(file)).mode & 0o777, 0o644);
    globalThis.fetch = async () => new Response(Buffer.alloc(data.length), { status: 200 });
    await assert.rejects(downloadLinuxUpdate(update, () => {}), /checksum mismatch/);
    globalThis.fetch = async () => new Response(Buffer.alloc(data.length + 1), { status: 200 });
    await assert.rejects(downloadLinuxUpdate(update, () => {}), /size mismatch/);
    globalThis.fetch = async () => new Response('', { status: 503 });
    await assert.rejects(checkLinuxUpdate('0.0.47'), /503/);
  } finally {
    globalThis.fetch = originalFetch;
    if (file) await fs.rm(path.dirname(file), { recursive: true, force: true });
  }
});
