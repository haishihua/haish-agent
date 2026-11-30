import test from 'node:test';
import assert from 'node:assert/strict';
import { createConversationCrudHandlers } from '../../../src/features/conversations/hooks/conversation-handlers/crud.js';

test('Activity Add Project opens a draft under the new project without a server conversation', async () => {
  const requests = [];
  const opened = [];
  globalThis.window = { haish: { pickProjectDirectory: async () => ({ project: { name: 'Fresh', rootPath: '/fresh' } }) } };
  // The closure's workspaceState predates the project that handleAddProject
  // just created, so the draft must receive the project object directly.
  let workspace = { projects: [{ id: 'existing', executionMode: 'chat', conversations: [{ id: 'conversation-existing' }] }] };
  const handlers = createConversationCrudHandlers({
    API_BASE: '', viewModeRef: { current: 'chat' }, workspaceState: workspace,
    invalidateConversationActivation: () => 1,
    isConversationActivationCurrent: () => true, buildApiHeaders: () => ({}),
    apiFetch: async (url) => { requests.push(url); return { ok: true, json: async () => ({ project_id: 'new', execution_mode: 'chat', name: 'Fresh', workspace_path: '/fresh' }) }; },
    setWorkspaceState: (update) => { workspace = update(workspace); }, normalizeWorkspaceOrdering: (value) => value,
    openDraftConversation: (projectId, project) => opened.push({ projectId, project }),
    activateConversationDetail: (detail) => opened.push({ detail }), showToast: () => {},
  });
  await handlers.handleAddProject({ openDraft: true });
  // A project is not a conversation: nothing is created until the first send.
  assert.deepEqual(requests, ['/api/projects']);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].projectId, 'new');
  assert.equal(opened[0].project.id, 'new', 'the fresh project object is passed so the draft cannot land on another project');
  assert.equal(opened[0].project.workspacePath, '/fresh');
  assert.equal(workspace.projects[0].id, 'new');
});

test('adding a project for a draft selects it without creating a server conversation', async () => {
  const requests = [];
  const selected = [];
  let workspace = { projects: [] };
  globalThis.window = { haish: { pickProjectDirectory: async () => ({ project: { name: 'Fresh', rootPath: '/fresh' } }) } };
  const handlers = createConversationCrudHandlers({
    API_BASE: '', viewModeRef: { current: 'chat' }, invalidateConversationActivation: () => 1,
    isConversationActivationCurrent: (seq) => seq === 1, buildApiHeaders: () => ({}),
    apiFetch: async (url) => { requests.push(url); return { ok: true, json: async () => ({ project_id: 'p-new', execution_mode: 'chat', name: 'Fresh', workspace_path: '/fresh' }) }; },
    setWorkspaceState: (update) => { workspace = update(workspace); }, normalizeWorkspaceOrdering: (value) => value,
    showToast: () => {},
  });
  await handlers.handleAddProject({ draftOnly: true, isDraftCurrent: () => true, switchDraftProject: (project) => selected.push(project) });
  assert.deepEqual(requests, ['/api/projects']);
  assert.equal(workspace.projects[0].id, 'p-new');
  assert.equal(selected[0].id, 'p-new');
  assert.equal(selected[0].workspacePath, '/fresh');
});

test('adding a project after navigating away does not switch the new selection', async () => {
  let resolvePick;
  let selected = false;
  globalThis.window = { haish: { pickProjectDirectory: () => new Promise((resolve) => { resolvePick = resolve; }) } };
  const handlers = createConversationCrudHandlers({
    API_BASE: '', viewModeRef: { current: 'chat' }, invalidateConversationActivation: () => 1,
    isConversationActivationCurrent: () => false, buildApiHeaders: () => ({}),
    apiFetch: async () => ({ ok: true, json: async () => ({ project_id: 'p', execution_mode: 'chat', name: 'Fresh' }) }),
    setWorkspaceState: () => {}, normalizeWorkspaceOrdering: (value) => value, showToast: () => {},
  });
  const pending = handlers.handleAddProject({ draftOnly: true, isDraftCurrent: () => true, switchDraftProject: () => { selected = true; } });
  resolvePick({ project: { name: 'Fresh', rootPath: '/fresh' } });
  await pending;
  assert.equal(selected, false);
});
