import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { transformSync } from 'esbuild';

const source = fs.readFileSync(new URL('../../src/main/local-runtime.ts', import.meta.url), 'utf8');
const body = source.slice(source.indexOf('function runtimeEnv('), source.indexOf('\nasync function findFreePort('));
const compiled = transformSync(body + '\nmodule.exports = runtimeEnv;', { loader: 'ts', format: 'cjs' }).code;
function factory(windows) {
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module, exports: module.exports, path, createHash, WINDOWS: windows,
    PROJECT_ROOT: '/checkout', process: { env: { UV_TOOL_DIR: '/global', HAISH_BROWSER_INSTANCE: 'inherited' } },
    fs: { mkdirSync() {} }, parseEnvFile: () => ({ UV_TOOL_DIR: '/override', HAISH_BROWSER_CHANNEL: 'wrong' }),
    ensureRuntimeMcpConfig: () => '/mcp.json',
  });
  return module.exports;
}
for (const windows of [true, false]) {
  test(`only development overrides browser tools (windows=${windows})`, () => {
    const env = factory(windows);
    const dev = env({ userDataPath: '/data/dev', isPackaged: false }, '/core', '/data/dev/runtime');
    const release = env({ userDataPath: '/data/release', isPackaged: true }, '/core', '/data/release/runtime');
    assert.equal(dev.UV_TOOL_DIR, path.join('/data/dev', 'browser-use', 'tools'));
    assert.equal(release.UV_TOOL_DIR, '/override');
    assert.notEqual(dev.HAISH_BROWSER_INSTANCE, release.HAISH_BROWSER_INSTANCE);
    assert.equal(dev.HAISH_BROWSER_CHANNEL, 'dev');
    assert.equal(release.HAISH_BROWSER_CHANNEL, 'wrong');
    assert.equal(dev.HAISH_ISOLATED_BROWSER_RUNTIME, '1');
    assert.equal(release.HAISH_ISOLATED_BROWSER_RUNTIME, undefined);
    assert.equal(dev.HAISH_BROWSER_INSTANCE, env({ userDataPath: '/data/dev', isPackaged: false }, '/core', '/data/dev/runtime').HAISH_BROWSER_INSTANCE);
  });
}
