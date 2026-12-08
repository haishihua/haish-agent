import test from 'node:test';
import assert from 'node:assert/strict';
import { checkProjectEnvironment } from '../../../src/features/conversations/model/execution-environment.js';

for (const status of ['ready', 'unavailable']) {
  test(`existing subsystem project reports ${status}`, async () => {
    const toasts = [];
    let requested;
    const result = await checkProjectEnvironment({ id: 'existing', environment: { target: { kind: 'wsl', instance: 'Ubuntu' }, path: '/home/project' } }, {
      API_BASE: '', buildApiHeaders: () => ({}), showToast: (...args) => toasts.push(args),
      apiFetch: async (url) => { requested = url; return { ok: true, json: async () => ({ status, target: { kind: 'wsl', instance: 'Ubuntu' }, message: 'worker missing' }) }; },
    });
    assert.equal(requested, '/api/projects/existing/environment');
    assert.equal(result.status, status);
    assert.equal(toasts[0][0], status === 'ready' ? 'info' : 'error');
  });
}

test('local project does not probe a subsystem', async () => {
  const result = await checkProjectEnvironment({ id: 'local', workspacePath: 'C:\\project' }, {
    apiFetch: () => { throw new Error('unexpected probe'); },
  });
  assert.equal(result.status, 'ready');
});
