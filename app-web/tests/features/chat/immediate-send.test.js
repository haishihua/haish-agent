import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatRows } from '../../../src/features/app/model/chat-rows.js';
import { resolveSendGate } from '../../../src/features/chat/model/send-gate.js';
import { createDeployHandlers } from '../../../src/features/tasks/hooks/createDeployHandlers.js';

test('ordinary sends do not wait for preference persistence or client route validation', () => {
  assert.equal(resolveSendGate({ canSubmitPayload: true, configReady: false, modelConfigError: 'Missing model', selectionDisabled: true }).canSend, true);
});

test('local acceptance immediately renders the user message and assistant thinking before server acknowledgement', () => {
  const state = { taskOrder: [], tasksById: {}, submission: { requestId: 'local', payload: {
    id: 'local', title: 'Hello', localSubmission: true, createdAt: 1,
  } } };
  const rows = buildChatRows({ agentOptions: [], chatMessageRowsCache: new WeakMap(), conversationId: 'chat',
    currentConversation: {}, settledRuntimeTaskIds: new Set(), taskRuntimeState: state });
  assert.equal(rows.length, 2);
  assert.equal(rows[1].role, 'agent');
  assert.equal(rows[1].streaming, true);
  assert.equal(rows[1].text, '');
  assert.equal(rows[0].role, 'user');
  assert.equal(rows[0].text, 'Hello');
});

test('server rejection retains the original input and attachments as a retryable local turn', () => {
  const payload = { id: 'local', title: 'Hello', requestText: 'Hello', localSubmission: true, imageAttachments: [{ path: 'image' }] };
  let state = { taskOrder: [], tasksById: {}, submission: { requestId: 'local', payload } };
  const handlers = createDeployHandlers({ updateTaskRuntimeState: fn => { state = fn(state); } });
  handlers.failPendingDeploy({ runtimeConversationId: 'chat', pendingTask: payload }, new Error('Invalid model'));
  assert.equal(state.submission, null);
  assert.equal(state.pendingTask.status, 'failed');
  assert.equal(state.pendingTask.localSubmission, false);
  assert.equal(state.pendingTask.requestText, 'Hello');
  assert.deepEqual(state.pendingTask.imageAttachments, payload.imageAttachments);
  assert.deepEqual(state.taskOrder, []);
});
