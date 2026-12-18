import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { addEventListener() {}, removeEventListener() {}, HAISH_API_BASE: '', haish: {}, localStorage: { getItem: () => null, setItem: () => {} } };
const { createConversationRuntime } = await import('../../../src/features/conversations/hooks/createConversationRuntime.js');
const { createConversationActivationHandlers } = await import('../../../src/features/conversations/hooks/createConversationActivationHandlers.js');
const { createTaskStreamHandlers } = await import('../../../src/features/tasks/hooks/createTaskStreamHandlers.js');
const { buildChatTimeline } = await import('../../../src/core/chat-timeline.js');
const { appendAnswerDelta } = await import('../../../src/core/progress-text.js');
const { eventDeltaText } = await import('../../../src/core/message-text.js');
const tasks = await import('../../../src/core/task-runtime.js');
const taskRecord = await import('../../../src/core/task-record.js');
const runStatus = await import('../../../src/core/run-status.js');
const runtimeEvents = await import('../../../src/core/runtime-events.js');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const thinkingText = (state) => {
  const task = state?.tasksById?.task;
  if (!task) return null;
  const item = buildChatTimeline(task).items.find((entry) => entry.kind === 'thinking');
  return item ? item.text : null;
};

test('thinking delta-only batches stay off the root state sync path until completion', async () => {
  const rootStates = [];
  const noop = () => {};
  const ctx = {
    ...tasks, ...taskRecord, ...runStatus, ...runtimeEvents,
    providerOptions: [{ id: 'fixture', provider: 'custom' }],
    conversationIdRef: { current: 'conversation' },
    streamTargetConvIdRef: { current: null },
    runtimesRef: { current: new Map() },
    taskImageAttachmentsRef: { current: new Map() },
    userCancelledTaskIdsRef: { current: new Set() },
    chatFinalizedTaskIdsRef: { current: new Set() },
    setBusy: noop, setShellSeeded: noop, setWorkspaceState: noop,
    setTaskRuntimeState: (state) => rootStates.push(state),
    normalizeWorkspaceOrdering: (state) => state,
    notifyTaskComplete: noop,
    timestampValue: (value) => Date.parse(value) || 0,
    getChatProgressLine: () => '', applyContextUsage: noop, generateHexId: () => 'local-task',
    eventDeltaText, appendAnswerDelta,
    fetchTaskRuntimeDetail: async () => { throw new Error('unexpected detail fetch'); },
    restoreLatestTaskRuntime: async () => { throw new Error('unexpected restore'); },
  };
  Object.assign(ctx, createConversationRuntime(ctx));
  Object.assign(ctx, createConversationActivationHandlers(ctx));

  const base = { task_id: 'task', conversation_id: 'conversation' };
  ctx.runTaskStream = async (_command, emit) => {
    emit({ ...base, type: 'run_started', event_id: 'run' });
    emit({ ...base, type: 'llm_thinking_started', event_id: 'start', thinking_block_id: 'block' });
    emit({ ...base, type: 'llm_thinking_delta', event_id: 'd1', thinking_block_id: 'block', delta: 'hello' });
    await delay(60);
    emit({ ...base, type: 'llm_thinking_delta', event_id: 'd2', thinking_block_id: 'block', delta: ' world' });
    await delay(60);
    emit({ ...base, type: 'llm_thinking_delta', event_id: 'd3', thinking_block_id: 'block', delta: '!' });
    await delay(60);
    emit({ ...base, type: 'llm_thinking_completed', event_id: 'done', thinking_block_id: 'block', duration_ms: 1200 });
    emit({ ...base, type: 'run_finished', event_id: 'finish', status: 'done' });
  };

  await createTaskStreamHandlers(ctx).executeQuest({
    id: 'local', title: 'Offline question', originViewMode: 'chat',
    requestedProvider: 'fixture', requestedModelId: 'model',
  }, 'conversation');

  const snapshots = rootStates.map(thinkingText).filter((text) => text != null);
  assert.deepEqual(snapshots.slice(0, 2), ['hello', 'hello world!'], `deferred deltas must skip intermediate root syncs: ${JSON.stringify(snapshots)}`);
  assert.equal(snapshots.at(-1), 'hello world!');
  const runtime = ctx.getRuntime('conversation');
  assert.equal(thinkingText(runtime.taskRuntimeState), 'hello world!');
});
