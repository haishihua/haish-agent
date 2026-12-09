import test from 'node:test';
import assert from 'node:assert/strict';
import { markConversationDeleted } from '../../../src/features/conversations/model/deleted-conversations.js';
import { activityEntries } from '../../../src/features/conversations/model/activity.js';
import { buildWorkspaceStateFromProjects, workspaceStateWithConversationDetail } from '../../../src/features/conversations/model/workspace-state.js';

test('successful deletion excludes old activity, directory and detail snapshots in both modes', () => {
  for (const mode of ['chat', 'bot']) {
    const id = `deleted-snapshot-${mode}`;
    const conversation = { id, executionMode: mode, tasks: [] };
    const project = { id: 'p', executionMode: mode, conversations: [conversation] };
    markConversationDeleted(id);
    assert.deepEqual(activityEntries([project], {}, mode, [project]), []);
    const detail = { conversation_id: id, project_id: 'p', execution_mode: mode, tasks: [] };
    const state = buildWorkspaceStateFromProjects([{ project_id: 'p', execution_mode: mode, conversations: [detail], tasks: [] }]);
    assert.deepEqual(state.projects[0].conversations, []);
    assert.equal(workspaceStateWithConversationDetail(state, detail), state);
  }
});
