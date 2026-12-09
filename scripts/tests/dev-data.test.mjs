import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const source = transformSync(fs.readFileSync(new URL('../../src/main/dev-data.ts', import.meta.url), 'utf8'), { loader: 'ts', format: 'cjs' }).code;
const module = { exports: {} };
vm.runInNewContext(source, { module, exports: module.exports, require });

test('dev data has a fixed per-checkout location', () => {
  const repo = path.resolve('/projects/haish-agent');
  assert.equal(module.exports.resolveDevDataRoot(repo), path.join(repo, '.dev-data'));
  assert.equal(module.exports.resolveDevUserDataPath(repo), path.join(repo, '.dev-data', 'userData'));
});

test('dev runtime does not inherit workdir, env-file or MCP overrides', () => {
  const code = fs.readFileSync(new URL('../../src/main/local-runtime.ts', import.meta.url), 'utf8');
  assert.match(code, /isPackaged && process\.env\.HAISH_LOCAL_RUNTIME_WORKDIR/);
  assert.match(code, /const isolatedWindowsDev = WINDOWS && !paths\.isPackaged/);
  assert.match(code, /!isolatedWindowsDev && process\.env\.HAISH_LOCAL_RUNTIME_ENV_FILE/);
  assert.match(code, /HOME: devHome, USERPROFILE: devHome/);
  assert.match(code, /HAISH_ISOLATED_BROWSER_RUNTIME: '1'/);
  assert.match(code, /UV_TOOL_DIR: path\.join\(browserTools, 'tools'\)/);
  assert.match(code, /UV_TOOL_BIN_DIR: path\.join\(browserTools, 'bin'\)/);
  assert.match(code, /path\.join\(paths.userDataPath, 'browser-use'\)/);
  assert.match(code, /HAISH_BROWSER_CHANNEL: 'dev'/);
  assert.match(code, /HAISH_BROWSER_INSTANCE: browserInstance/);
  assert.match(code, /ensureRuntimeMcpConfig\(runtimeRepo, workdir, paths\.isPackaged\)/);
});
