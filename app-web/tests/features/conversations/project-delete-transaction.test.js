import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { translate } from '../../../src/shared/lib/locale.js';
import { markProjectDeleted } from '../../../src/features/conversations/model/deleted-conversations.js';
import { normalizeWorkspaceOrdering } from '../../../src/features/conversations/model/workspace-state.js';

const warning = 'Remove "{name}" and all conversations in it? Running tasks will stop and will not resume if deletion fails.';

test('project removal warning supports English and Chinese', () => {
  assert.equal(translate(warning, 'en'), warning);
  assert.match(translate(warning, 'zh'), /运行中的任务将停止/);
  assert.match(translate(warning, 'zh'), /删除失败也不会自动恢复/);
});

test('project removal sends one transaction instead of deleting conversations individually', () => {
  const source = readFileSync(new URL('../../../src/features/conversations/hooks/conversation-handlers/crud.js', import.meta.url), 'utf8');
  const handler = source.slice(source.indexOf('async function handleRemoveProject'), source.indexOf('\n  return {', source.indexOf('async function handleRemoveProject')));
  assert.equal((handler.match(/method: 'DELETE'/g) || []).length, 1);
  assert.doesNotMatch(handler, /stopConversationRuntimeBeforeDelete/);
  assert.match(handler, /setWorkspaceState\(\(state\)/);
  assert.match(handler, /markProjectDeleted\(projectId\)/);
});

test('stale project snapshots cannot restore deleted projects', () => {
  const project = { id: 'deleted-project-regression', executionMode: 'chat', conversations: [] };
  markProjectDeleted(project.id);
  const state = normalizeWorkspaceOrdering({ projects: [project] });
  assert.equal(state.projects.some(item => item.id === project.id), false);
});
