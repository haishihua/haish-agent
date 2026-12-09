import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { environmentKey, needsEnvironmentAction } from '../../../src/shared/lib/environment-key.js';

const provider = new URL('../../../src/shared/ui/EnvironmentProvider.jsx', import.meta.url);
const shell = new URL('../../../src/features/app/AppShellView.jsx', import.meta.url);

test('WSL distribution keys are shared across aliases and projects', () => {
  assert.equal(environmentKey({ workspacePath: '\\\\wsl$\\Ubuntu\\home\\one' }), 'ubuntu');
  assert.equal(environmentKey({ workspace_path: '\\\\wsl.localhost\\UBUNTU\\home\\two' }), 'ubuntu');
  assert.equal(environmentKey({ workspacePath: 'C:\\project' }), '');
});

test('environment action appears only after an actionable result', () => {
  for (const status of [undefined, 'checking', 'ready', 'installing']) {
    assert.equal(needsEnvironmentAction(status), false, status);
  }
  for (const status of ['unavailable', 'error']) {
    assert.equal(needsEnvironmentAction(status), true, status);
  }
});

test('only the active project triggers a check, installation polling continues in background', async () => {
  const source = await readFile(provider, 'utf8');
  const view = await readFile(shell, 'utf8');
  assert.match(view, /<EnvironmentProvider activeProject=\{activeProject\}/);
  assert.match(source, /if \(!activeKey \|\| !activeProjectId\) return;/);
  assert.match(source, /check\(project, true, true\)/);
  assert.match(source, /status\.status === 'installing'.*polling\.current/s);
  assert.match(source, /if \(!key \|\| !needsEnvironmentAction\(status\.status\)\) return null;/);
  assert.doesNotMatch(source, /for \(const project of projects\)/);
});
