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
  const requests = [];
  let file;
  try {
    const updateFetch = async (url, init) => {
      requests.push({ url, init });
      return url.includes('api.github.com')
        ? new Response(JSON.stringify(release), { status: 200 })
        : new Response(data, { status: 200 });
    };
    const update = await checkLinuxUpdate('0.0.47', updateFetch);
    const progress = [];
    file = await downloadLinuxUpdate(update, (percent) => progress.push(percent), updateFetch);
    assert.deepEqual(await fs.readFile(file), data);
    assert.equal(progress.at(-1), 100);
    assert.equal((await fs.stat(file)).mode & 0o777, 0o644);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].url, 'https://api.github.com/repos/haishihua/haish-agent/releases/latest');
    assert.equal(requests[1].url, asset.browser_download_url);
    assert.equal(requests[0].init.headers.Accept, 'application/vnd.github+json');
    assert.ok(requests.every(({ init }) => init.signal instanceof AbortSignal));
    await assert.rejects(downloadLinuxUpdate(update, () => {}, async () => new Response(Buffer.alloc(data.length), { status: 200 })), /checksum mismatch/);
    await assert.rejects(downloadLinuxUpdate(update, () => {}, async () => new Response(Buffer.alloc(data.length + 1), { status: 200 })), /size mismatch/);
    await assert.rejects(downloadLinuxUpdate(update, () => {}, async () => new Response(data.subarray(1), { status: 200 })), /checksum mismatch/);
    await assert.rejects(downloadLinuxUpdate(update, () => {}, async () => new Response('', { status: 503 })), /503/);
    await assert.rejects(checkLinuxUpdate('0.0.47', async () => new Response('', { status: 503 })), /503/);
  } finally {
    if (file) await fs.rm(path.dirname(file), { recursive: true, force: true });
  }
});

test('download progress is throttled, monotonic, and reaches 100 only on success', async () => {
  const bytes = Buffer.alloc(128, 9);
  const update = { version: '0.0.48', url: asset.browser_download_url, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length };
  const streamFetch = async () => new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  }));
  const progress = [];
  const file = await downloadLinuxUpdate(update, (value) => progress.push(value), streamFetch);
  try {
    assert.deepEqual(await fs.readFile(file), bytes);
    assert.equal(progress.at(-1), 100);
    assert.ok(progress.length < bytes.length);
    assert.ok(progress.every((value, index) => index === 0 || value > progress[index - 1]));
  } finally {
    await fs.rm(path.dirname(file), { recursive: true, force: true });
  }
  const badProgress = [];
  await assert.rejects(downloadLinuxUpdate({ ...update, sha256: '0'.repeat(64) }, (value) => badProgress.push(value), streamFetch), /checksum mismatch/);
  assert.ok(!badProgress.includes(100));
});
