import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred, scheduleHookHarness } from '../schedules/hook-harness.js';
import { createConversationRuntime } from '../../../src/features/conversations/hooks/createConversationRuntime.js';
import { createConversationActivationHandlers } from '../../../src/features/conversations/hooks/createConversationActivationHandlers.js';
import { createTaskRuntimeRestoreHandlers } from '../../../src/features/conversations/hooks/draft-handlers/task-runtime-restore.js';
import { isTaskActuallyActive, normalizeWorkspaceOrdering } from '../../../src/features/conversations/model/workspace-state.js';
import { runtimeWorkspace } from '../../../src/features/app/model/workspace-runtime.js';
import { buildChatRows, latestChatTaskId } from '../../../src/features/app/model/chat-rows.js';
import { normalizeRuntimeEvents } from '../../../src/core/runtime-events.js';
import * as tasks from '../../../src/core/task-runtime.js';

const task = (n, status = 'done') => ({
  conversation_id: 'chat', task_id: `t${n}`, title: `Question ${n}`, execution_mode: 'chat', status,
  created_at: `2026-12-12T20:00:0${n}Z`, updated_at: `2026-12-12T20:01:0${n}Z`,
  answer_text: status === 'done' ? `Answer ${n}` : '', events: [],
});

function openedChat(t, records, { mode = 'chat', beforeResponse } = {}) {
  const calls = [];
  let displayed;
  let workspace = { projects: [], activeProjectId: 'p', activeConversationId: 'chat' };
  const detail = () => ({ conversation_id: 'chat', project_id: 'p', execution_mode: mode,
    last_task_id: records.at(-1).task_id, tasks: records });
  const ctx = {
    ...tasks, isTaskActuallyActive, normalizeRuntimeEvents, normalizeWorkspaceOrdering,
    conversationIdRef: { current: 'chat' }, conversationActivationSeqRef: { current: 1 },
    conversationDetailAbortRef: { current: null }, draftConversationRef: { current: null },
    runtimesRef: { current: new Map() }, taskImageAttachmentsRef: { current: new Map() },
    taskRuntimeFetchesRef: { current: new Map() }, taskRuntimeEventCacheRef: { current: new Map() },
    setTaskRuntimeState: state => { displayed = state; }, setWorkspaceState: fn => { workspace = fn(workspace); },
    setBusy() {}, setShellSeeded() {}, applyContextUsage() {}, latestContextUsageFromTasks() {},
    notifyTaskComplete() {}, buildApiHeaders: () => ({}), API_BASE: '',
    async apiFetch(url, options) {
      calls.push(url);
      await beforeResponse?.(url);
      if (url === '/api/conversations/chat') return Response.json(detail());
      if (url === '/api/conversations/chat/tasks/runtime') {
        return Response.json(JSON.parse(options.body).tasks.map(({ task_id }) => records.find(r => r.task_id === task_id)));
      }
      const record = records.find(r => url.startsWith(`/api/tasks/${r.task_id}?`));
      assert.ok(record, url);
      return Response.json(record);
    },
  };
  Object.assign(ctx, createConversationRuntime(ctx));
  Object.assign(ctx, createTaskRuntimeRestoreHandlers(ctx));
  Object.assign(ctx, createConversationActivationHandlers(ctx));
  ctx.updateTaskRuntimeState(state => ({ ...state, taskOrder: ['t1'], latestTaskId: 't1',
    tasksById: { t1: tasks.taskDetailToRuntimeTask(records[0]) } }), 'chat');

  function poller(name, props, globals = {}) {
    let poll;
    const hook = scheduleHookHarness(`../../../src/features/conversations/hooks/${name}.js`, name, props, {
      AbortController, console, ...globals, startPolling: fn => { poll = fn; return () => {}; },
    });
    t.after(() => hook.unmount());
    const run = () => poll();
    run.update = hook.update;
    return run;
  }
  const refresh = poller('useConversationListPolling', {
    ...ctx, activeConversationExecutionMode: mode, enabled: true, executionMode: mode,
    directorySelectionApiRef: { current: ctx }, replaceWorkspaceModeFromProjects: runtimeWorkspace.modeFromProjects,
  }, { syncProjects: async () => ({ version: 'same', projects: [{ project_id: 'p', execution_mode: mode,
    conversations: [{ ...detail(), tasks: records.map(({ task_id, status }) => ({ task_id, status })) }] }] }) });
  const livePoll = () => poller('useTaskRuntimePolling', { ...ctx, conversationId: 'chat',
    currentConversationActive: true, panelWorkspaceState: workspace });
  const rows = () => buildChatRows({ agentOptions: [], chatMessageRowsCache: new WeakMap(), conversationId: 'chat',
    currentConversation: { id: 'chat' }, settledRuntimeTaskIds: new Set(), taskRuntimeState: displayed });
  return { ctx, runtime: ctx.getRuntime('chat'), calls, refresh, livePoll, rows, latest: () => latestChatTaskId(displayed) };
}

test('an open chat catches up five completed remote turns once, including their answers', async t => {
  const h = openedChat(t, [1, 2, 3, 4, 5, 6].map(n => task(n)));
  await h.refresh();
  await h.refresh();
  assert.deepEqual(h.calls, ['/api/conversations/chat']);
  assert.equal(h.runtime.taskRuntimeState.tasksById.t6.runtimeHydrated, false);
  assert.deepEqual(h.rows().map(row => row.text), [1, 2, 3, 4, 5, 6].flatMap(n => [`Question ${n}`, `Answer ${n}`]));
  assert.equal(h.latest(), 't6');
});

test('the live poll advances latest for a remote turn and keeps a single row through completion', async t => {
  const records = [task(1), task(2, 'running')];
  const h = openedChat(t, records);
  await h.refresh();
  assert.equal(h.calls.length, 0);
  const poll = h.livePoll();
  await poll();
  assert.equal(h.latest(), 't2');
  records[1] = task(2);
  await poll();
  await h.refresh();
  assert.deepEqual(h.rows().map(row => row.text), ['Question 1', 'Answer 1', 'Question 2', 'Answer 2']);
  assert.equal(h.calls.length, 2);
});

test('a remote task already in the directory starts polling when the local stream releases ownership', async t => {
  const h = openedChat(t, [task(1), task(2, 'running')]);
  h.runtime.activeRunId = 'finishing';
  await h.refresh();
  const poll = h.livePoll();
  h.runtime.activeRunId = null;
  poll.update({});
  await poll();
  assert.equal(h.latest(), 't2');
  assert.deepEqual(h.runtime.taskRuntimeState.taskOrder, ['t1', 't2']);
});

test('a live task arriving first does not hide completed turns before it', async t => {
  const records = [task(1), task(2), task(3), task(4, 'running')];
  const h = openedChat(t, records);
  await h.ctx.restoreLatestTaskRuntime('t4', {
    targetConversationId: 'chat', isCurrentActivation: () => true, markLatest: true,
  });
  assert.equal(h.latest(), 't4');
  await h.refresh();
  assert.deepEqual(h.runtime.taskRuntimeState.taskOrder, ['t1', 't2', 't3', 't4']);
  assert.equal(h.runtime.taskRuntimeState.activeTaskId, 't4');
  assert.equal(h.rows().at(-1).streaming, true);
});

test('an unchanged directory retries after a local run and preserves an unsent failed turn', async t => {
  const h = openedChat(t, [task(1), task(2, 'failed'), task(3, 'cancelled')]);
  h.runtime.activeRunId = 'local';
  await h.refresh();
  assert.equal(h.calls.length, 0);
  h.runtime.activeRunId = null;
  const draft = { id: 'unsent', title: 'Keep me', status: 'failed' };
  h.ctx.updateTaskRuntimeState(state => ({ ...state, pendingTask: draft }), 'chat');
  await h.refresh();
  assert.deepEqual(h.runtime.taskRuntimeState.taskOrder, ['t1', 't2', 't3']);
  assert.equal(h.runtime.taskRuntimeState.pendingTask, draft);
});

for (const change of ['switch', 'new local run']) {
  test(`late remote history is discarded after a ${change}`, async t => {
    const started = deferred();
    const gate = deferred();
    const h = openedChat(t, [task(1), task(2)], { beforeResponse: url => {
      if (url === '/api/conversations/chat') { started.resolve(); return gate.promise; }
    } });
    const pending = h.refresh();
    await Promise.race([started.promise, pending.then(() => assert.fail('expected conversation summaries'))]);
    if (change === 'switch') h.ctx.conversationActivationSeqRef.current++;
    else h.runtime.runGeneration++;
    gate.resolve();
    await pending;
    assert.equal(h.latest(), 't1');
    assert.equal(h.runtime.taskRuntimeState.tasksById.t2, undefined);
    await h.refresh();
    assert.equal(h.latest(), 't2');
  });
}

test('workflow directory polling does not replace a selected task', async t => {
  const h = openedChat(t, [task(1), task(2)], { mode: 'bot' });
  await h.refresh();
  assert.equal(h.calls.length, 0);
  assert.equal(h.latest(), 't1');
});
