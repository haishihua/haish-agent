import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window = { HAISH_API_BASE: '' };
const { createTaskStreamHandlers } = await import('../../../src/features/tasks/hooks/createTaskStreamHandlers.js');
const { createConversationActivationHandlers } = await import('../../../src/features/conversations/hooks/createConversationActivationHandlers.js');
const { buildTaskRuntimeRecord, applyTerminalTaskState } = await import('../../../src/core/task-runtime.js');
const { normalizeTaskStatus, isTerminalTaskStatus } = await import('../../../src/core/run-status.js');
const { normalizeRuntimeEvent, CHAT_FINAL_FOLLOWUP_EVENT_TYPES } = await import('../../../src/core/runtime-events.js');
const { workflowRuntimeNodeStatus } = await import('../../../src/features/workflow/model/runtime-status.js');
const { nodeAttempts } = await import('../../../src/core/node-attempts.js');

function makeHarness() {
  const runtimes = new Map();
  const getRuntime = (id) => {
    if (!runtimes.has(id)) runtimes.set(id, { answerBuffer: '', taskRuntimeState: { tasksById: {}, taskOrder: [] }, busy: false, cancelledRunIds: new Set() });
    return runtimes.get(id);
  };
  const ctx = {
    activeRuntimeTargetConvId: (explicit) => explicit || 'conv',
    getRuntime,
    mutateRuntime: (id, update) => update(getRuntime(id)),
    batchRuntimeMutations: (_id, work) => work(),
    updateTaskRuntimeState: (update, id) => { getRuntime(id).taskRuntimeState = update(getRuntime(id).taskRuntimeState); },
    setRuntimeBusy: (busy, id) => { getRuntime(id).busy = busy; },
    setRuntimeActiveTaskId: (value, id) => { getRuntime(id).activeTaskId = value; },
    setRuntimeFetchController: (value, id) => { getRuntime(id).fetchController = value; },
    readRuntimeAnswerBuffer: (id) => getRuntime(id).answerBuffer,
    setRuntimeAnswerBuffer: (value, id) => { getRuntime(id).answerBuffer = value; },
    buildTaskRuntimeRecord, normalizeRuntimeEvent, normalizeTaskStatus, isTerminalTaskStatus, applyTerminalTaskState,
    CHAT_FINAL_FOLLOWUP_EVENT_TYPES,
    userCancelledTaskIdsRef: { current: new Set() }, chatFinalizedTaskIdsRef: { current: new Set() },
    timestampValue: (value) => Date.parse(value) || 0,
    getChatProgressLine: () => '', appendChatProgressText: (text) => text,
    eventDeltaText: (event) => event.delta || '',
    appendAnswerDelta: (previous, next) => previous + next,
    normalizeChatImageRefs: (images) => images, toDisplayText: String,
    stripChatImageAugmentation: (text) => ({ text }),
  };
  const handlers = createTaskStreamHandlers({ ...ctx, ...createConversationActivationHandlers(ctx) });
  return { getRuntime, handlers };
}

function streamFor(handlers) {
  const send = (event) => handlers.applyScheduledEvent({
    type: 'task.event', schedule_id: 's', run_id: 'r', conversation_id: 'conv', event: {
      conversation_id: 'conv', task_id: 't', scheduled_execution_mode: 'chat', ...event,
    },
  });
  send({ type: 'run_started', message: 'Goal', user_message_id: 'u' });
  return send;
}

// Regression: a Goal task launched from Chat via /goal keeps originViewMode 'chat'
// (the user was in Chat when startDeploy ran) while executionMode is 'bot'.
// final_answer is per agent node there; sealing the stream at that point dropped
// workflow_node_finished / edge_selected / the next node and froze the canvas on
// "Running" until a refresh replayed the persisted run.
test('Goal from Chat: workflow events after final_answer still advance the run', () => {
  const { getRuntime, handlers } = makeHarness();
  const send = streamFor(handlers);
  const runtime = getRuntime('conv');
  runtime.taskRuntimeState.tasksById.t = { ...runtime.taskRuntimeState.tasksById.t, executionMode: 'bot', originViewMode: 'chat' };
  const task = () => runtime.taskRuntimeState.tasksById.t;
  const node = { id: 'agent', type: 'agent' };

  send({ type: 'workflow_started', workflow_id: 'workflow.goal-loop', workflow_run_id: 'run-1' });
  send({ type: 'workflow_node_started', workflow_node_id: 'agent', node_type: 'agent', input: { message: 'do it' } });
  send({ type: 'llm_answer_delta', delta: 'final answer' });
  send({ type: 'final_answer', content: 'final answer' });
  assert.equal(workflowRuntimeNodeStatus(node, task().workflowRun, task(), new Set(['agent'])), 'running');

  send({ type: 'workflow_node_finished', workflow_node_id: 'agent', status: 'done', success: true, summary: 'final answer', finished_at: '2026-01-01T00:00:01Z' });
  send({ type: 'workflow_edge_selected', from_node_id: 'agent', to_node_id: 'judge' });
  send({ type: 'workflow_node_started', workflow_node_id: 'judge', node_type: 'llm' });
  const after = task();
  assert.equal(after.workflowRun.nodes.agent.status, 'done', 'agent node must complete');
  assert.equal(after.workflowRun.current_node_id, 'judge', 'run must advance to judge');
  assert.equal(after.workflowRun.nodes.judge?.status, 'running');
  assert.ok(nodeAttempts(after, 'agent').at(-1)?.finishedAt, 'agent attempt must be closed');
  assert.equal(after.eventLog.at(-1).type, 'workflow_node_started');
});

// Guard: a plain Chat run still seals at final_answer, so late workflow-looking
// events cannot leak into a finished chat turn.
test('plain Chat run: final_answer still seals the stream', () => {
  const { getRuntime, handlers } = makeHarness();
  const send = streamFor(handlers);
  const runtime = getRuntime('conv');
  runtime.taskRuntimeState.tasksById.t = { ...runtime.taskRuntimeState.tasksById.t, executionMode: 'chat', originViewMode: 'chat' };
  const task = () => runtime.taskRuntimeState.tasksById.t;

  send({ type: 'llm_answer_delta', delta: 'hello' });
  send({ type: 'final_answer', content: 'hello' });
  send({ type: 'workflow_node_started', workflow_node_id: 'agent', node_type: 'agent' });
  send({ type: 'llm_answer_delta', delta: 'LEAK' });
  assert.equal(task().answerText, 'hello');
  // Sealed: the task object is untouched by the late workflow events.
  assert.equal(task().workflowRun, null, 'sealed chat run must not accept workflow events');
  assert.ok(!task().eventLog.some((e) => e.type === 'workflow_node_started'));
});
