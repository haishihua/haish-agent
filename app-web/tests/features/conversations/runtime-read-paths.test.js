import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeProjectSync } from '../../../src/features/conversations/api/project-sync.js';
import { earlierEvents } from '../../../src/features/conversations/api/earlier-events.js';
import { createTaskRuntimeRestoreHandlers } from '../../../src/features/conversations/hooks/draft-handlers/task-runtime-restore.js';
import { runtimeWorkspace } from '../../../src/features/app/model/workspace-runtime.js';
import { normalizeRuntimeEvents } from '../../../src/core/runtime-events.js';
import { prependTaskEvents, taskDetailToRuntimeTask } from '../../../src/core/task-runtime.js';

const base = { task_id: 't', conversation_id: 'c', status: 'done', execution_mode: 'chat', title: 'hello' };
const event = (id) => ({ event_id: id, type: 'llm_answer_delta', created_at: '2026-01-01', payload: { delta: id } });
const last = { ...base, events: [event('c')], truncated: true, earlier_cursor: 'c', next_cursor: 'c', events_delta: false };
const first = { ...base, events: [event('a'), event('b')], earlier_cursor: null };

test('unchanged task projections survive directory reorder and deletion', () => {
  for (const mode of ['chat', 'bot']) {
    const row = { conversation_id: 'c', execution_mode: mode, project_id: 'p', tasks: [{ ...base, execution_mode: mode }] };
    const snapshot = (version, conversations) => ({ version, owner_id: 'u', projects: [
      { project_id: 'p', execution_mode: mode, conversations },
    ] });
    const a = mergeProjectSync(snapshot('a', [row, { ...row, conversation_id: 'gone', tasks: [] }]));
    const b = mergeProjectSync(snapshot('b', [{ ...row, conversation_id: 'new', tasks: [] }, 'c']), a);
    assert.deepEqual([...b.rows.keys()], ['new', 'c']);
    assert.equal(mergeProjectSync({ version: 'b', owner_id: 'u' }, b), b);
    const old = runtimeWorkspace.fromProjects(a.projects);
    const current = runtimeWorkspace.modeFromProjects(mode, b.projects, old);
    const find = (state) => state.projects[0].conversations.find(c => c.id === 'c').tasks;
    assert.equal(find(current)[0].taskId, 't');
    if (mode === 'chat') assert.equal(find(current), find(old));
    assert.throws(() => mergeProjectSync(snapshot('c', ['gone']), b));
  }
});

test('terminal open only reads the tail, paging and reconnect reconstruct the complete trace', async () => {
  const calls = [];
  const cache = new Map();
  const apiFetch = async (url) => {
    calls.push(url);
    if (url.endsWith('/tasks/runtime')) return Response.json([last]);
    if (url.endsWith('before_event_id=c')) return Response.json(first);
    return Response.json(last);
  };
  const handlers = createTaskRuntimeRestoreHandlers({
    API_BASE: '', apiFetch, normalizeRuntimeEvents, taskRuntimeFetchesRef: { current: new Map() },
    taskRuntimeEventCacheRef: { current: cache }, buildApiHeaders: () => ({}),
  });
  const [tail] = await handlers.fetchTaskRuntimeBatch('c', ['t'], undefined, 'history');
  assert.equal(calls.length, 1);
  assert.equal(cache.has('t'), false);
  const task = taskDetailToRuntimeTask(tail.normalizedTask);
  const page = await earlierEvents(apiFetch, '', 'c', 't', task.earlierCursor);
  const combined = prependTaskEvents(task, page);
  const full = taskDetailToRuntimeTask({ ...base, events: [...first.events, ...last.events] });
  assert.deepEqual(combined.eventLog, full.eventLog);
  assert.equal(combined.earlierCursor, null);
  const recovered = await handlers.fetchTaskRuntimeDetail('t', 'c');
  assert.deepEqual(taskDetailToRuntimeTask(recovered.normalizedTask).eventLog, full.eventLog);
  assert.equal(cache.get('t').lastEventId, 'c');
  assert.equal(calls.some(url => url.includes('event_view=full')), false);
});

test('loading all pages keeps chronological order and rejects unrelated pages', async () => {
  const pages = [{ ...base, events: [event('b')], earlier_cursor: 'b' }, { ...base, events: [event('a')] }];
  const page = await earlierEvents(async () => Response.json(pages.shift()), '', 'c', 't', 'c', { all: true });
  assert.deepEqual(page.events.map(row => row.event_id), ['a', 'b']);
  await assert.rejects(earlierEvents(async () => Response.json(first), '', 'other', 't', 'c'), /Invalid/);
});
