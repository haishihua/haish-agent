import test from 'node:test';
import assert from 'node:assert/strict';

import { buildChatRows, latestChatTaskId } from '../../../src/features/app/model/chat-rows.js';
import { createConversationHandlers } from '../../../src/features/conversations/hooks/createConversationHandlers.js';
import { createConversationActivationHandlers } from '../../../src/features/conversations/hooks/createConversationActivationHandlers.js';

const previousTurn = () => ({ taskId: 'previous', conversationId: 'conversation', userMessageId: 'previous-user',
  title: 'Previous input', status: 'done', executionMode: 'chat', originViewMode: 'chat',
  requestedProvider: 'fixture', requestedModelId: 'model' });

test('a cancelled unaccepted draft keeps its latest user turn editable', async () => {
  const previous = previousTurn();
  const annotation = { id: 'note-1', source_message_id: 'answer', text: '以帮', comment: '你好',
    start: 8, end: 10, prefix: '你好！有什么我可', suffix: '你的吗？' };
  const pending = { ...previous, id: 'local-latest', taskId: undefined, userMessageId: null,
    status: 'cancelled', stopPending: true, displayText: '', requestText: '', annotations: [annotation] };
  const state = { latestTaskId: previous.taskId, activeTaskId: null, pendingTask: pending,
    taskOrder: [previous.taskId], tasksById: { previous } };
  const rows = buildChatRows({ agentOptions: [], chatMessageRowsCache: new WeakMap(),
    conversationId: previous.conversationId, currentConversation: null, settledRuntimeTaskIds: new Set(), taskRuntimeState: state });
  const latestUserRow = rows.findLast((row) => row.role === 'user');
  assert.equal(latestUserRow.status, 'cancelled');
  assert.equal(latestUserRow.taskId, pending.id);
  assert.equal(latestChatTaskId(state), latestUserRow.taskId);
  assert.equal(state.latestTaskId, previous.taskId, 'local cancellation never rewrites server latest identity');

  const runtime = { taskRuntimeState: state };
  const activation = createConversationActivationHandlers({
    getRuntime: () => runtime, activeRuntimeTargetConvId: id => id,
    updateTaskRuntimeState: update => { runtime.taskRuntimeState = update(runtime.taskRuntimeState); },
    mutateRuntime: (_id, update) => update(runtime),
  });
  assert.equal(activation.getTaskById(pending.id, previous.conversationId), pending,
    'editing a local cancelled turn can resolve the pending task record');

  const calls = [];
  const handlers = createConversationHandlers({ getRuntime: () => runtime,
    canStartDeployForConversation: () => true,
    buildDeployRequest: (...args) => { calls.push(args); return {}; },
    startDeploy: () => true,
  });
  assert.equal(await handlers.handleRetryTask(pending, '改过的内容',
    { provider: 'fixture', modelId: 'model', agentId: 'agent' }, { annotations: [annotation] }), true);
  assert.equal(calls[0][0], '改过的内容');
  assert.equal(calls[0][7], '改过的内容');
  assert.deepEqual(calls[0][8], [annotation]);
});
