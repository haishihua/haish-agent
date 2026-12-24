import test from 'node:test';
import assert from 'node:assert/strict';
import { questsFromRuntimeState, runtimeCurrentTaskFor } from '../../../src/features/app/model/shell-derived-state.js';

for (const executionMode of ['chat', 'bot']) {
  test(`${executionMode}: submission does not replace the confirmed task or enter its list`, () => {
    const task = { id: 'confirmed', taskId: 'confirmed', title: 'Previous task', status: 'done', executionMode };
    const state = { activeTaskId: null, taskOrder: ['confirmed'], tasksById: { confirmed: task }, pendingTask: null, submission: { requestId: 'sending', payload: { title: 'Not accepted' } } };
    assert.equal(runtimeCurrentTaskFor(state), task);
    assert.equal(questsFromRuntimeState(state).length, 2);
    state.submission = null;
    assert.equal(runtimeCurrentTaskFor(state), task);
    assert.equal(questsFromRuntimeState(state).length, 1);
  });
}
test('first submission has no task before server acceptance', () => {
  const state = { activeTaskId: null, taskOrder: [], tasksById: {}, pendingTask: null, submission: { requestId: 'sending', payload: {} } };
  assert.equal(runtimeCurrentTaskFor(state), null);
  assert.equal(questsFromRuntimeState(state).length, 1);
});

test('a locally accepted submission lights the conversation lamp before run_started', async () => {
  const { panelWorkspaceStateFor } = await import('../../../src/features/app/model/panel-workspace-state.js');
  const { resolveConversationRunState } = await import('../../../src/features/conversations/model/conversation-run-state.js');
  const { RUN_STATE_RUNNING } = await import('../../../src/core/run-status.js');
  const payload = { id: 'local', title: 'Hello', localSubmission: true, status: 'queued' };
  const state = { activeTaskId: null, taskOrder: [], tasksById: {}, pendingTask: null,
    submission: { requestId: 'local', payload } };
  const workspaceState = { activeConversationId: 'conv', projects: [{
    id: 'project', executionMode: 'chat', updatedAt: 0,
    conversations: [{ id: 'conv', executionMode: 'chat', tasks: [], updatedAt: 0 }],
  }] };
  const panel = panelWorkspaceStateFor({
    workspaceState, conversationId: 'conv', quests: questsFromRuntimeState(state),
  });
  assert.deepEqual(
    resolveConversationRunState({ conversationId: 'conv', tasks: panel.projects[0].conversations[0].tasks }),
    { state: RUN_STATE_RUNNING, taskId: 'local' },
  );
});
