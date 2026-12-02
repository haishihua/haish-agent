import test from 'node:test';
import assert from 'node:assert/strict';
import { HOOK_EVENTS, hookMode, hookFromDraft } from '../../../src/features/settings/model/hooks-settings.js';
import { SETTINGS_SUBTABS } from '../../../src/features/settings/model/settings-navigation.js';

const draft = { id: 'audit', event: 'run.completed', argvText: '["python", "audit.py"]', timeout_seconds: '60', enabled: true };

test('Hooks is reachable under Tools', () => {
  assert.ok(SETTINGS_SUBTABS.tools.some(row => row.id === 'tools-hooks'));
});

test('only tool.before is blocking', () => {
  assert.equal(HOOK_EVENTS.length, 6);
  for (const event of HOOK_EVENTS) assert.equal(hookMode(event), event === 'tool.before' ? 'Blocking' : 'Background');
});

test('draft produces the runtime schema', () => {
  assert.deepEqual(hookFromDraft(draft), { id: 'audit', agent_ids: null, workspace: null, event: 'run.completed', argv: ['python', 'audit.py'], timeout_seconds: 60, enabled: true, tool_pattern: '*' });
});

test('selected Agent IDs are preserved', () => {
  assert.deepEqual(hookFromDraft({ ...draft, agent_ids: ['custom.reviewer'] }).agent_ids, ['custom.reviewer']);
});

for (const patch of [{ agent_ids: [] }, { id: '' }, { argvText: '"python"' }, { argvText: '[]' }, { argvText: '[1]' }, { timeout_seconds: 0 }, { event: 'unknown' }]) {
  test(`invalid hook rejected ${JSON.stringify(patch)}`, () => assert.throws(() => hookFromDraft({ ...draft, ...patch })));
}
