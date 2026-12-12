import assert from 'node:assert/strict';
import test from 'node:test';
import { groupHookHistory, hookRefreshDelay, hookRunsByRow, hookRunsByTask, hookStatus, relativeRunTime, runDuration } from '../../../src/features/hooks/hook-runs.js';
import { translate } from '../../../src/shared/lib/locale.js';

test('count an invocation once on the final assistant segment of its task', () => {
  const rows = [
    { role: 'agent', taskId: 'a', id: 'first' }, { role: 'user', taskId: 'a', id: 'input' },
    { role: 'agent', taskId: 'a', id: 'follow-up' }, { role: 'agent', taskId: 'b', id: 'last' },
  ];
  const runs = ['a', 'a', 'b', 'elsewhere'].map((task_id, event_id) => ({ task_id, event_id, hook_id: 'same' }));
  const grouped = hookRunsByRow(rows, hookRunsByTask(runs));
  assert.deepEqual([...grouped], [['follow-up', runs.slice(0, 2)], ['last', [runs[2]]]]);
  assert.equal(hookRunsByRow(rows, new Map()).size, 0);
  assert.deepEqual([...hookRunsByRow(rows, new Map([['a', []], ['b', [runs[2]]]]))], [['last', [runs[2]]]]);
});

test('refresh running hooks, allow late events, and stop polling quiet conversations', () => {
  const context = { conversationId: 'test', completedAt: 10000, checks: 2 };
  assert.equal(hookRefreshDelay(context, 15000), 6000);
  assert.equal(hookRefreshDelay(context, 80000), 0);
  assert.equal(hookRefreshDelay({ ...context, active: true }, 80000), 2000);
  assert.equal(hookRefreshDelay({ ...context, checks: 6 }, 15000), 0);
  assert.equal(hookRefreshDelay({}), 15000);
});

test('history groups only consecutive runs of one conversation on the same local date', () => {
  const runs = ['a', 'a', 'b', 'a', 'a'].map((conversation_id, index) => ({
    conversation_id, conversation_title: 'Same title', event_id: String(index),
    started_at: new Date(2026, 11, 12, 0, 3 - index).toISOString(),
  }));
  const groups = groupHookHistory(runs);
  assert.deepEqual(groups.map(group => group.runs.map(run => run.event_id)), [['0', '1'], ['2'], ['3'], ['4']]);
  assert.deepEqual(groups.flatMap(group => group.runs), runs);
  assert.deepEqual(groupHookHistory([]), []);
});

test('mixed statuses keep the most actionable result visible', () => {
  const statusOf = (...statuses) => hookStatus(statuses.map(status => ({ status })));
  for (const state of ['error', 'timeout', 'dropped', 'denied', 'approval', 'running', 'unknown', 'skipped']) {
    assert.equal(statusOf('completed', state), state);
  }
  assert.equal(statusOf('running', 'timeout', 'completed'), 'timeout');
  assert.equal(statusOf('completed'), 'completed');
  assert.equal(statusOf('missing'), 'unknown');
});

test('execution time and error messages use the selected UI language', () => {
  const start = '2026-01-01T10:00:00Z';
  const now = Date.parse(start) + 3 * 60000;
  assert.match(relativeRunTime(start, 'zh', now), /3.*分/);
  assert.match(relativeRunTime(start, 'en', now), /3.*min/);
  assert.match(runDuration(0, 'zh'), /0.*毫秒/);
  assert.match(runDuration(1500, 'en'), /1\.5.*sec/);
  assert.equal(translate('Exit code {code}', 'zh', { code: 2 }), '退出码 2');
  for (const text of ['Hooks', 'Run history', 'Hook history unavailable', 'No runs yet.',
    'Awaiting approval', 'Running', 'Completed', 'Failed', 'Timed out', 'Skipped', 'Dropped', 'Tool blocked',
    'Result unknown', 'Hook queue unavailable', 'Invalid hook decision', 'Could not run hook', 'Hook command not found',
    'Permission denied for hook command', 'Approval denied or unavailable']) {
    assert.notEqual(translate(text, 'zh'), text);
    assert.equal(translate(text, 'en'), text);
  }
});
