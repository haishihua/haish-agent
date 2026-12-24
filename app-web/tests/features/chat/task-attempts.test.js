import test from 'node:test';
import assert from 'node:assert/strict';
import { collapseFullTaskAttempts } from '../../../src/core/task-attempts.js';
import { buildChatRows } from '../../../src/features/app/model/chat-rows.js';

globalThis.window = { addEventListener() {}, removeEventListener() {} };
const { createAttemptHarness } = await import('../../fixtures/task-attempt-runtime.js');
const { createConversationHandlers } = await import('../../../src/features/conversations/hooks/createConversationHandlers.js');
const { taskOrderTimestamp } = await import('../../../src/features/conversations/model/workspace-state.js');

const sourceTurn = () => ({ taskId: 'source', conversationId: 'conversation', userMessageId: 'original-user',
  requestedProvider: 'fixture', requestedModelId: 'fixture-model', requestedReasoningEffort: null,
  title: 'Old message', displayText: 'Old message', requestText: 'Old message', status: 'cancelled', originViewMode: 'chat' });

test('edited text replaces every display projection while preserving the source turn', async () => {
  const source = sourceTurn();
  const harness = createAttemptHarness(source);
  await harness.executeQuest(source, source.conversationId, { attempt: 'edit', message: 'Revised message', requestId: 'edit-request' });
  assert.equal(harness.requests[0].body.message, 'Revised message');
  assert.equal(harness.requests[0].operation, 'edit');
  assert.equal(harness.snapshots[0].displayText, 'Revised message');
  assert.equal(harness.snapshots[0].requestText, 'Revised message');
  const state = harness.runtime.taskRuntimeState;
  const visible = collapseFullTaskAttempts(state.taskOrder.map((id) => state.tasksById[id]));
  assert.equal(visible.length, 1);
  assert.equal(visible[0].displayText ?? visible[0].title, 'Revised message');
  assert.equal(visible[0].status, 'done');
  assert.equal(source.displayText, 'Old message');
});

test('an ordinary retry preserves the original display text', async () => {
  const source = { ...sourceTurn(), status: 'failed' };
  const harness = createAttemptHarness(source);
  await harness.executeQuest(source, source.conversationId, { attempt: 'rerun', requestId: 'retry-request' });
  assert.equal(harness.requests[0].body.message, undefined);
  assert.equal(harness.requests[0].body.provider, undefined);
  assert.equal(harness.requests[0].body.model_id, undefined);
  assert.equal(harness.runtime.taskRuntimeState.tasksById['confirmed-attempt'].displayText, source.displayText);
});

test('editing uses the current run configuration without changing the original task', async () => {
  const source = { ...sourceTurn(), requestedProvider: 'old-provider', requestedModelId: 'old-model', requestedReasoningEffort: 'high' };
  const harness = createAttemptHarness(source);
  const handlers = createConversationHandlers({
    executeQuest: harness.executeQuest,
    canStartDeployForConversation: () => true,
    getRuntime: () => harness.runtime,
  });
  const runConfig = { provider: 'current-provider', modelId: 'current-model', reasoningEffort: 'low', agentId: 'custom.current' };
  await handlers.handleRetryTask(source, 'Revised message', runConfig);
  const body = harness.requests[0].body;
  assert.equal(body.llm_config_id, runConfig.provider);
  assert.equal(body.provider, undefined);
  assert.equal(body.model_id, runConfig.modelId);
  assert.equal(body.reasoning_effort, runConfig.reasoningEffort);
  assert.equal(harness.snapshots[0].requestedProvider, runConfig.provider);
  assert.equal(harness.snapshots[0].requestedModelId, runConfig.modelId);
  assert.equal(harness.snapshots[0].requestedReasoningEffort, runConfig.reasoningEffort);
  assert.equal(source.requestedProvider, 'old-provider');
  assert.equal(source.requestedModelId, 'old-model');
  assert.equal(source.requestedReasoningEffort, 'high');
});

test('a new attempt orders by its own start rather than the original task time', async () => {
  const OLD_TASK_TIME = Date.UTC(2026, 0, 1);
  for (const attempt of ['edit', 'rerun']) {
    const source = { ...sourceTurn(), createdAt: OLD_TASK_TIME, updatedAt: OLD_TASK_TIME };
    const startedAfter = Date.now();
    const harness = createAttemptHarness(source);
    await harness.executeQuest(source, source.conversationId, { attempt, message: 'New attempt', requestId: attempt });
    assert.ok(taskOrderTimestamp(harness.snapshots[0]) >= startedAfter, 'running attempts must rank at the new send time');
    assert.equal(source.createdAt, OLD_TASK_TIME);
  }
});

test('rerunning a summary-only turn builds a complete live runtime', async () => {
  const source = { ...sourceTurn(), runtimeHydrated: false };
  const harness = createAttemptHarness(source);
  await harness.executeQuest(source, source.conversationId, { attempt: 'rerun', requestId: 'summary-retry' });
  const completed = harness.runtime.taskRuntimeState.tasksById['confirmed-attempt'];
  assert.equal(completed.status, 'done');
  assert.notEqual(completed.runtimeHydrated, false, 'the completed live trace must not be marked as waiting for history');
  assert.equal(source.runtimeHydrated, false);
});

test('a rejected edit waits for the previous task to release, then fails in plain language', async () => {
  const source = sourceTurn();
  const harness = createAttemptHarness(source, { reject: true });
  await assert.rejects(
    harness.executeQuest(source, source.conversationId, { attempt: 'edit', message: 'Keep my draft', requestId: 'rejected-edit' }),
    /not been sent/,
  );
  // 409 “active task” 不再立刻报错：先用同一个 request_id 重发（后端幂等），
  // 窗口用尽才算失败。
  assert.deepEqual(harness.requests.map((request) => request.body.request_id), ['rejected-edit', 'rejected-edit', 'rejected-edit']);
  assert.deepEqual(harness.runtime.taskRuntimeState.taskOrder, [source.taskId]);
  assert.equal(harness.runtime.taskRuntimeState.pendingTask, null);
  assert.equal(harness.runtime.taskRuntimeState.tasksById.source, source);
  assert.equal(harness.runtime.busy, false);
  assert.equal(harness.runtime.fetchController, null);
});

test('an edit blocked by a stopping task is sent as soon as the previous turn releases', async () => {
  const source = sourceTurn();
  const harness = createAttemptHarness(source, { reject: 1 });
  await harness.executeQuest(source, source.conversationId, { attempt: 'edit', message: 'Revised message', requestId: 'waited-edit' });

  assert.equal(harness.requests.length, 2);
  assert.equal(harness.requests[1].body.message, 'Revised message');
  assert.equal(harness.requests[1].body.request_id, 'waited-edit');
  const state = harness.runtime.taskRuntimeState;
  const visible = collapseFullTaskAttempts(state.taskOrder.map((id) => state.tasksById[id]));
  assert.equal(visible[0].displayText ?? visible[0].title, 'Revised message');
  assert.equal(visible[0].status, 'done');
});

test('an edit against an unready conversation cannot be acknowledged as successful', async () => {
  const handlers = createConversationHandlers({
    executeQuest: () => assert.fail('must not send'), canStartDeployForConversation: () => false,
  });
  await assert.rejects(handlers.handleRetryTask(sourceTurn(), 'Keep my draft', { provider: 'p', modelId: 'm', agentId: 'a' }), /not been sent/);
});

test('a local running task blocks a second attempt without replacing its runtime', async () => {
  const source = sourceTurn();
  const harness = createAttemptHarness(source);
  harness.runtime.busy = true;
  harness.runtime.activeRunId = 'current-run';
  await assert.rejects(harness.executeQuest(source, source.conversationId, { attempt: 'edit', message: 'Keep my draft', requestId: 'duplicate-edit' }), /finish or stop/);
  assert.equal(harness.requests.length, 0);
  assert.equal(harness.runtime.activeRunId, 'current-run');
});

test('retries and edits replace the source turn without removing independent workflow runs', () => {
  const tasks = [
    { taskId: 'failed' },
    { taskId: 'cancelled', sourceTaskId: 'failed' },
    { taskId: 'edited', sourceTaskId: 'cancelled' },
    { taskId: 'node', sourceTaskId: 'edited', rerunFromNodeId: 'node-1' },
  ];
  assert.deepEqual(collapseFullTaskAttempts(tasks).map((task) => task.taskId), ['edited', 'node']);
  assert.equal(tasks.length, 4);
});

test('an edit is acknowledged on server confirmation without waiting for completion', async () => {
  const source = sourceTurn();
  const harness = createAttemptHarness(source, { hold: true });
  const handlers = createConversationHandlers({
    executeQuest: harness.executeQuest,
    canStartDeployForConversation: () => true,
    getRuntime: () => harness.runtime,
  });
  let acknowledged = false;
  const edit = handlers.handleRetryTask(source, 'Revised message', { provider: 'p', modelId: 'm', agentId: 'a' }).then((accepted) => {
    acknowledged = true;
    return accepted;
  });
  for (let turn = 0; turn < 16; turn += 1) await Promise.resolve();
  // 请求已发出去、这一轮已以运行态渲染出来，但整段流还挂在那里没跑完。
  assert.equal(harness.requests.length, 1);
  assert.equal(acknowledged, true, '编辑框必须在服务端接下这一笔时就收工，不能等整段流跑完');
  assert.equal(await edit, true);
  const state = harness.runtime.taskRuntimeState;
  assert.equal(state.pendingTask, null);
  assert.equal(state.tasksById['confirmed-attempt'].status, 'running');
  assert.equal(state.tasksById['confirmed-attempt'].displayText, 'Revised message');
  assert.equal(state.tasksById['confirmed-attempt'].sourceTaskId, source.taskId);
  // 旧的取消态（行里那支编辑框）让位给新的运行态：同一个位置不留两轮。
  const projected = collapseFullTaskAttempts(state.taskOrder.map((id) => state.tasksById[id]), state.pendingTask);
  assert.deepEqual(projected.map((task) => task.taskId), ['confirmed-attempt']);
  harness.release();
  for (let turn = 0; turn < 60; turn += 1) await Promise.resolve();
  const settled = harness.runtime.taskRuntimeState;
  assert.equal(settled.pendingTask, null);
  assert.deepEqual(
    collapseFullTaskAttempts(settled.taskOrder.map((id) => settled.tasksById[id]), settled.pendingTask)
      .map((task) => task.taskId),
    ['confirmed-attempt'],
  );
});

test('a run that dies after it was taken still closes the editor and reports the reason', async () => {
  const source = sourceTurn();
  const harness = createAttemptHarness(source, { transport: async (_command, onEvent) => {
    onEvent({ type: 'run_started', task_id: 'accepted-attempt', conversation_id: source.conversationId,
      source_task_id: source.taskId, user_message_id: source.userMessageId });
    throw new Error('Synthetic failure after acceptance');
  } });
  const toasts = [];
  const handlers = createConversationHandlers({
    executeQuest: harness.executeQuest,
    canStartDeployForConversation: () => true,
    getRuntime: () => harness.runtime,
    showToast: (kind, message) => toasts.push([kind, message]),
  });
  assert.equal(await handlers.handleRetryTask(source, 'Keep my draft', { provider: 'p', modelId: 'm', agentId: 'a' }), true);
  for (let turn = 0; turn < 40 && toasts.length === 0; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(toasts.length, 1, '接下之后的失败由提示条说出来，不再阻塞编辑框');
  assert.match(toasts[0][1], /failure after acceptance/);
  const state = harness.runtime.taskRuntimeState;
  assert.equal(state.tasksById['accepted-attempt'].status, 'failed');
  assert.equal(state.pendingTask, null);
});

test('an edit blocked before the server takes it keeps the editor and its draft', async () => {
  const source = sourceTurn();
  const harness = createAttemptHarness(source);
  harness.runtime.busy = true;
  harness.runtime.activeRunId = 'current-run';
  const handlers = createConversationHandlers({
    executeQuest: harness.executeQuest,
    canStartDeployForConversation: () => true,
    getRuntime: () => harness.runtime,
    showToast: () => {},
  });
  await assert.rejects(handlers.handleRetryTask(source, 'Keep my draft', { provider: 'p', modelId: 'm', agentId: 'a' }), /finish or stop/);
  assert.equal(harness.requests.length, 0, '被拦下的发送一个字都没发出去');
});

test('a retry interrupted after run_started becomes retryable instead of a stranded running turn', async () => {
  const source = { ...sourceTurn(), status: 'failed' };
  const harness = createAttemptHarness(source, { transport: async (_command, onEvent) => {
    onEvent({ type: 'run_started', task_id: 'interrupted-attempt', conversation_id: source.conversationId,
      source_task_id: source.taskId, user_message_id: source.userMessageId });
    throw new Error('Synthetic model stream interrupted');
  } });
  await assert.rejects(harness.executeQuest(source, source.conversationId, {
    attempt: 'rerun', requestId: 'interrupted-retry',
    runConfig: { provider: 'current-provider', modelId: 'current-model', reasoningEffort: 'xhigh' },
  }), /Synthetic model stream interrupted/);
  const state = harness.runtime.taskRuntimeState;
  const failed = state.tasksById['interrupted-attempt'];
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'Synthetic model stream interrupted');
  assert.equal(failed.requestedProvider, 'current-provider');
  assert.equal(failed.requestedModelId, 'current-model');
  assert.equal(failed.requestedReasoningEffort, 'xhigh');
  assert.equal(state.activeTaskId, null);
  assert.equal(state.pendingTask, null);
  assert.equal(harness.runtime.busy, false);
  assert.equal(harness.runtime.activeRunId, null);
  assert.equal(harness.runtime.activeTaskId, null);
  assert.equal(harness.runtime.fetchController, null);
  assert.equal(source.status, 'failed');
});

test('a terminal task is not overwritten by a later transport error', async () => {
  for (const status of ['done', 'failed', 'cancelled']) {
    const source = { ...sourceTurn(), status: 'failed' };
    const harness = createAttemptHarness(source, { transport: async (_command, onEvent) => {
      const event = { task_id: 'terminal-attempt', conversation_id: source.conversationId,
        source_task_id: source.taskId, user_message_id: source.userMessageId };
      onEvent({ ...event, type: 'run_started' });
      onEvent({ ...event, type: 'run_finished', status, error: 'Original terminal error',
        task: { ...event, status, error: 'Original terminal error', answer_text: 'Original answer' } });
      throw new Error('Later transport error');
    } });
    await assert.rejects(harness.executeQuest(source, source.conversationId, { attempt: 'rerun' }), /Later transport error/);
    const task = harness.runtime.taskRuntimeState.tasksById['terminal-attempt'];
    assert.equal(task.status, status);
    assert.equal(task.error, 'Original terminal error');
    assert.equal(harness.runtime.busy, false);
    assert.equal(harness.runtime.activeRunId, null);
    assert.equal(harness.runtime.activeTaskId, null);
  }
});

test('interrupted Bot retry preserves canonical node routes and can retry again', async () => {
  const source = { ...sourceTurn(), executionMode: 'bot', requestedProvider: '', requestedModelId: '',
    workflowSnapshot: { nodes: [{ id: 'worker', type: 'agent' }] },
    nodeRuntimeConfigs: { worker: { llm_config_id: 'fixture', model_id: 'node-model', reasoning_effort: 'xhigh' } } };
  let count = 0;
  const harness = createAttemptHarness(source, { transport: async (_command, onEvent) => {
    count += 1;
    const event = { task_id: `bot-${count}`, conversation_id: source.conversationId, user_message_id: source.userMessageId };
    onEvent({ ...event, type: 'run_started' });
    if (count === 1) throw new Error('Interrupted Bot model');
    onEvent({ ...event, type: 'run_finished', status: 'done', task: { ...event, status: 'done' } });
  } });
  await assert.rejects(harness.executeQuest(source, source.conversationId, { attempt: 'rerun' }), /Interrupted Bot model/);
  const failed = harness.runtime.taskRuntimeState.tasksById['bot-1'];
  assert.equal(failed.status, 'failed');
  assert.deepEqual(failed.nodeRuntimeConfigs, source.nodeRuntimeConfigs);
  await harness.executeQuest(failed, source.conversationId, { attempt: 'rerun' });
  assert.equal(harness.requests.length, 2);
  assert.equal(harness.runtime.taskRuntimeState.tasksById['bot-2'].status, 'done');
  assert.deepEqual(harness.snapshots[1].nodeRuntimeConfigs, source.nodeRuntimeConfigs);
});

test('missing and removed model routes reject before pending state or acknowledgement', async () => {
  for (const provider of ['', 'removed']) {
    const source = sourceTurn();
    const harness = createAttemptHarness(source);
    let accepted = false;
    await assert.rejects(harness.executeQuest(source, source.conversationId, {
      attempt: 'edit', message: 'Keep my draft', runConfig: { provider, modelId: 'model', reasoningEffort: null },
      onAccepted: () => { accepted = true; },
    }), /configuration.*not been sent/);
    assert.equal(accepted, false);
    assert.equal(harness.requests.length, 0);
    assert.equal(harness.runtime.taskRuntimeState.pendingTask, null);
    assert.equal(harness.runtime.busy, false);
  }
});

test('a pending turn only replaces the attempt it actually succeeds', () => {
  const tasks = [
    { taskId: 'cancelled' },
    { taskId: 'node', sourceTaskId: 'cancelled', rerunFromNodeId: 'node-1' },
  ];
  const pending = { id: 'pending-attempt', taskId: 'pending-attempt', status: 'running', sourceTaskId: 'cancelled' };
  assert.deepEqual(collapseFullTaskAttempts(tasks, pending).map((task) => task.taskId), ['node']);
  // 普通发送的 pending 没有 source：不顶掉任何一轮。
  assert.deepEqual(collapseFullTaskAttempts(tasks, { id: 'local-draft', status: 'queued' }).map((task) => task.taskId), ['cancelled', 'node']);
  // workflow 节点重跑不是全量重发：不参与顶替。
  assert.deepEqual(
    collapseFullTaskAttempts(tasks, { id: 'node-run', sourceTaskId: 'cancelled', rerunFromNodeId: 'node-1' })
      .map((task) => task.taskId),
    ['cancelled', 'node'],
  );
  assert.deepEqual(collapseFullTaskAttempts(tasks).map((task) => task.taskId), ['cancelled', 'node']);
});

function chatRowsFor(tasks) {
  const tasksById = Object.fromEntries(tasks.map((task) => [task.taskId, task]));
  return buildChatRows({ agentOptions: [], chatMessageRowsCache: new WeakMap(), conversationId: 'conversation',
    currentConversation: {}, settledRuntimeTaskIds: new Set(),
    taskRuntimeState: { taskOrder: tasks.map((task) => task.taskId), latestTaskId: tasks.at(-1).taskId, tasksById, pendingTask: null } });
}

test('a retry keeps the executed trace and changed files of the failed source attempt', () => {
  const source = { ...sourceTurn(), status: 'failed', error: 'Old model failure', runtimeHydrated: true,
    eventLog: [
      { event_id: 'start', type: 'tool_call_started', callId: 'call-1', toolName: 'write_file', toolInput: { path: 'draft.md' } },
      { event_id: 'end', type: 'tool_call_completed', callId: 'call-1', toolName: 'write_file',
        toolResponse: { result_state: 'resolved', subject: { path: 'draft.md' }, data: { added_lines: 3, removed_lines: 1 } } },
    ] };
  const retry = { ...sourceTurn(), taskId: 'retry', sourceTaskId: 'source', status: 'failed',
    error: 'Request failed', runtimeHydrated: true, eventLog: [] };
  const rows = chatRowsFor([source, retry]);
  assert.equal(rows.length, 2, 'only the retry turn is displayed, with its original user message');
  assert.equal(rows[0].role, 'user');
  assert.equal(rows[0].text, 'Old message');
  const agent = rows[1];
  assert.equal(agent.taskId, 'retry');
  assert.equal(agent.text, 'Request failed');
  assert.ok(agent.traceTimeline.some((item) => item.kind === 'tool'));
  assert.equal(agent.traceHydrated, true);
  assert.equal(agent.hasStoredSteps, false);
  assert.deepEqual(agent.changedFiles.files.map((file) => file.path), ['draft.md']);
});

test('summary-only retry attempts load every missing attempt trace together', () => {
  const source = { ...sourceTurn(), status: 'failed', runtimeHydrated: false, hasSteps: true, eventLog: [] };
  const retry = { ...sourceTurn(), taskId: 'retry', sourceTaskId: 'source', status: 'failed',
    runtimeHydrated: false, hasSteps: true, eventLog: [] };
  const rows = chatRowsFor([source, retry]);
  const agent = rows.find((row) => row.role === 'agent');
  assert.equal(agent.traceHydrated, false);
  assert.equal(agent.hasStoredSteps, true);
  assert.deepEqual(agent.traceTaskIds, ['source', 'retry']);
});

test('a running retry exposes its missing failed source trace for automatic loading', () => {
  const source = { ...sourceTurn(), status: 'failed', runtimeHydrated: false, hasSteps: true, eventLog: [] };
  const retry = { ...sourceTurn(), taskId: 'retry', sourceTaskId: 'source', status: 'running',
    runtimeHydrated: true, eventLog: [
      { event_id: 'retry-tool', type: 'tool_call_started', callId: 'call-2', toolName: 'read_file' },
    ] };
  const rows = chatRowsFor([source, retry]);
  const agent = rows.find((row) => row.role === 'agent');
  assert.equal(agent.streaming, true);
  assert.equal(agent.traceHydrated, false);
  assert.equal(agent.hasStoredSteps, true);
  assert.deepEqual(agent.traceTaskIds, ['source']);
  assert.ok(agent.traceTimeline.some((item) => item.kind === 'tool'));
});

test('an edit gets a fresh turn instead of inheriting the source trace', () => {
  const source = { ...sourceTurn(), status: 'failed', runtimeHydrated: true,
    eventLog: [{ event_id: 'start', type: 'tool_call_started', callId: 'call-1', toolName: 'read_file', toolInput: { path: 'a.txt' } }] };
  const edit = { ...sourceTurn(), taskId: 'edit', sourceTaskId: 'source', userMessageId: 'edited-user',
    displayText: 'Revised message', title: 'Revised message', status: 'done', runtimeHydrated: true, eventLog: [] };
  const rows = chatRowsFor([source, edit]);
  assert.equal(rows[0].text, 'Revised message');
  const agent = rows[1];
  assert.deepEqual(agent.traceTimeline, []);
  assert.equal(agent.traceTaskIds, undefined);
});

test('summary-only continuation loads both the cancelled source and continuation traces', () => {
  const source = { ...sourceTurn(), status: 'cancelled', runtimeHydrated: false, hasSteps: true, eventLog: [] };
  const continuation = { ...sourceTurn(), taskId: 'next', continuationOfTaskId: 'source', userMessageId: 'hidden-user',
    status: 'done', runtimeHydrated: false, hasSteps: true, eventLog: [] };
  const rows = chatRowsFor([source, continuation]);
  const agent = rows.find((row) => row.role === 'agent');
  assert.equal(agent.id, 'source-agent');
  assert.equal(agent.taskId, 'next');
  assert.equal(agent.traceHydrated, false);
  assert.equal(agent.hasStoredSteps, true);
  assert.deepEqual(agent.traceTaskIds, ['source', 'next']);
});

test('a retry after a failed continuation still merges into the original turn once', () => {
  const source = { ...sourceTurn(), status: 'cancelled', runtimeHydrated: true,
    eventLog: [{ event_id: 's1', type: 'tool_call_started', callId: 's', toolName: 'read_file', toolInput: { path: 'a.txt' } }] };
  const continuation = { ...sourceTurn(), taskId: 'next', continuationOfTaskId: 'source', userMessageId: 'hidden-user',
    status: 'failed', error: 'Continuation failed', runtimeHydrated: true,
    eventLog: [{ event_id: 'c1', type: 'tool_call_started', callId: 'c', toolName: 'read_file', toolInput: { path: 'b.txt' } }] };
  const retry = { ...sourceTurn(), taskId: 'retry', sourceTaskId: 'next', continuationOfTaskId: 'source',
    userMessageId: 'hidden-user', status: 'failed', error: 'Retry failed', runtimeHydrated: true, eventLog: [] };
  const rows = chatRowsFor([source, continuation, retry]);
  assert.equal(rows.filter((row) => row.role === 'user').length, 1);
  assert.equal(rows[0].taskId, 'source');
  assert.equal(rows.filter((row) => row.role === 'agent').length, 1);
  const agent = rows.find((row) => row.role === 'agent');
  assert.equal(agent.id, 'source-agent');
  assert.equal(agent.taskId, 'retry');
  assert.equal(agent.status, 'failed');
  assert.equal(agent.text, 'Retry failed');
  assert.equal(agent.traceTimeline.filter((item) => item.kind === 'tool').length, 2);
});
