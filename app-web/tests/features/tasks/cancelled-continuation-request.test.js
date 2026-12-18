import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {
  addEventListener() {}, removeEventListener() {},
  localStorage: { getItem: () => null, setItem: () => {} },
};

const { createAttemptHarness } = await import('../../fixtures/task-attempt-runtime.js');
const { buildChatRows } = await import('../../../src/features/app/model/chat-rows.js');

test('续跑普通发送携带 continuation_of_task_id，且不生成新的用户气泡', async () => {
  const source = {
    taskId: 'source', conversationId: 'conversation', title: '原问题', displayText: '原问题',
    userMessageId: 'source-user', status: 'cancelled', originViewMode: 'chat',
    requestedProvider: 'fixture', requestedModelId: 'model', requestText: '原问题',
    runtimeHydrated: true,
  };
  const harness = createAttemptHarness(source, {
    transport: async (command, onEvent) => {
      const task = {
        task_id: 'continuation-task', conversation_id: 'conversation',
        continuation_of_task_id: source.taskId, user_message_id: 'hidden-user',
        title: source.title, status: 'done', answer_text: '接续回答',
      };
      onEvent({ ...task, type: 'run_started', message: command.payload.message });
      onEvent({ type: 'run_finished', status: 'done', task: { ...task, answer_text: '接续回答' } });
    },
  });

  await harness.executeQuest({
    id: 'local-continuation', title: '继续执行任务', displayText: '继续执行任务',
    originViewMode: 'chat', requestedProvider: 'fixture', requestedModelId: 'model',
    continuationOfTaskId: source.taskId,
  }, 'conversation');

  assert.equal(harness.requests.length, 1);
  assert.equal(harness.requests[0].body.message, '继续执行任务');
  assert.equal(harness.requests[0].body.continuation_of_task_id, source.taskId);
  assert.equal(harness.requests[0].body.history_source_task_id, null);

  const state = harness.runtime.taskRuntimeState;
  const rows = buildChatRows({
    agentOptions: [], chatMessageRowsCache: new WeakMap(), conversationId: 'conversation',
    currentConversation: null, settledRuntimeTaskIds: new Set(), taskRuntimeState: state,
  });
  assert.equal(rows.filter((row) => row.role === 'user').length, 1);
  assert.equal(rows.find((row) => row.role === 'user').text, '原问题');
  assert.equal(rows.find((row) => row.role === 'agent').taskId, state.taskOrder.at(-1));
});
