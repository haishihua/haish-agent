import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftConversationHandlers } from '../../../src/features/conversations/hooks/createDraftConversationHandlers.js';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function createRuntimeRestoreHarness(responsePromise) {
  const updates = [];
  const conversationIdRef = { current: 'workflow-conversation' };
  const handlers = createDraftConversationHandlers({
    API_BASE: 'http://runtime',
    apiFetch: () => responsePromise,
    conversationIdRef,
    normalizeRuntimeEvents: (events) => events || [],
    taskDetailToRuntimeTask: (task) => task,
    taskRuntimeEventCacheRef: { current: new Map() },
    taskRuntimeFetchesRef: { current: new Map() },
    // 表盘读数的两个入口（本文件只关心恢复/落库行为，喂进来的实测值直接丢掉）。
    applyContextUsage: () => {},
    latestContextUsageFromTasks: () => ({}),
    updateTaskRuntimeState: (updater, targetConversationId) => {
      updates.push({ updater, targetConversationId });
    },
  });
  return { conversationIdRef, handlers, updates };
}

test('stale task restore cannot update the newly active conversation', async () => {
  const response = deferred();
  const harness = createRuntimeRestoreHarness(response.promise);
  const restore = harness.handlers.restoreLatestTaskRuntime('workflow-task', {
    targetConversationId: 'workflow-conversation',
    isCurrentActivation: () => harness.conversationIdRef.current === 'workflow-conversation',
  });

  harness.conversationIdRef.current = 'agent-conversation';
  response.resolve({
    ok: true,
    json: async () => ({
      task_id: 'workflow-task',
      conversation_id: 'workflow-conversation',
      events: [],
    }),
  });
  await restore;

  assert.deepEqual(harness.updates, []);
});

test('task restore writes only to the declared owning conversation', async () => {
  const harness = createRuntimeRestoreHarness(Promise.resolve({
    ok: true,
    json: async () => ({
      task_id: 'workflow-task',
      conversation_id: 'workflow-conversation',
      events: [],
    }),
  }));

  await harness.handlers.restoreLatestTaskRuntime('workflow-task', {
    targetConversationId: 'workflow-conversation',
    isCurrentActivation: () => true,
  });

  assert.equal(harness.updates.length, 1);
  assert.equal(harness.updates[0].targetConversationId, 'workflow-conversation');
});

test('task restore rejects a task owned by another conversation', async () => {
  const harness = createRuntimeRestoreHarness(Promise.resolve({
    ok: true,
    json: async () => ({
      task_id: 'workflow-task',
      conversation_id: 'agent-conversation',
      events: [],
    }),
  }));

  await assert.rejects(
    harness.handlers.restoreLatestTaskRuntime('workflow-task', {
      targetConversationId: 'workflow-conversation',
      isCurrentActivation: () => true,
    }),
    /does not belong to conversation workflow-conversation/,
  );
  assert.deepEqual(harness.updates, []);
});

test('conversation restore fetches all task runtimes in one request', async () => {
  let request = null;
  let runtimeState = {
    activeTaskId: null,
    pendingTask: null,
    taskOrder: ['task-1', 'task-2'],
    tasksById: {},
  };
  const handlers = createDraftConversationHandlers({
    API_BASE: 'http://runtime',
    apiFetch: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        json: async () => [
          { task_id: 'task-2', conversation_id: 'conversation-1', status: 'done', events: [] },
          { task_id: 'task-1', conversation_id: 'conversation-1', status: 'done', events: [] },
        ],
      };
    },
    buildApiHeaders: () => ({ 'content-type': 'application/json' }),
    isTaskActuallyActive: () => false,
    normalizeRuntimeEvents: (events) => events || [],
    taskDetailToRuntimeTask: (task) => ({ taskId: task.task_id, status: task.status }),
    taskRuntimeEventCacheRef: { current: new Map() },
    taskRuntimeFetchesRef: { current: new Map() },
    // 表盘读数的两个入口（本文件只关心恢复/落库行为，喂进来的实测值直接丢掉）。
    applyContextUsage: () => {},
    latestContextUsageFromTasks: () => ({}),
    updateTaskRuntimeState: (updater) => { runtimeState = updater(runtimeState); },
  });

  await handlers.restoreTaskRuntimes(['task-2', 'task-1'], {
    targetConversationId: 'conversation-1',
    isCurrentActivation: () => true,
  });

  assert.equal(request.url, 'http://runtime/api/conversations/conversation-1/tasks/runtime');
  assert.deepEqual(JSON.parse(request.options.body), {
    display: true,
    tasks: [
      { task_id: 'task-2', after_event_id: null },
      { task_id: 'task-1', after_event_id: null },
    ],
  });
  assert.deepEqual(Object.keys(runtimeState.tasksById).sort(), ['task-1', 'task-2']);
});

test('draft materialization rejects a server conversation from another project', async () => {
  const handlers = createDraftConversationHandlers({
    conversationId: 'draft-1',
    conversationActivationSeqRef: { current: 0 },
    draftConversationIdsRef: { current: new Map() },
    conversationIdRef: { current: 'draft-1' },
    draftConversationRef: {
      current: {
        id: 'draft-1',
        projectId: 'project-zhanruitao',
        name: 'New Conversation',
      },
    },
    draftFirstSendRef: { current: null },
    draftServerCreateRef: { current: null },
    pendingCreatedDetailRef: {
      current: {
        conversation_id: 'server-conversation',
        project_id: 'default-project-chat',
        title: 'Existing title',
      },
    },
    isDefaultConversationName: () => false,
    titleFromTaskText: () => 'New task',
  });

  await assert.rejects(
    handlers.materializeDraftConversationForSend({ text: 'New task' }),
    /draft conversation project mismatch/,
  );
});

test('concurrent task polls share one request and restore a missing task into task order', async () => {
  const response = deferred();
  let requestCount = 0;
  let runtimeState = {
    activeTaskId: null,
    pendingTask: null,
    taskOrder: [],
    tasksById: {},
  };
  const handlers = createDraftConversationHandlers({
    API_BASE: 'http://runtime',
    apiFetch: () => {
      requestCount += 1;
      return response.promise;
    },
    conversationIdRef: { current: 'conversation-1' },
    isTaskActuallyActive: (task) => task.status === 'running',
    normalizeRuntimeEvents: (events) => events || [],
    taskDetailToRuntimeTask: (task) => ({ taskId: task.task_id, status: task.status }),
    taskRuntimeEventCacheRef: { current: new Map() },
    taskRuntimeFetchesRef: { current: new Map() },
    // 表盘读数的两个入口（本文件只关心恢复/落库行为，喂进来的实测值直接丢掉）。
    applyContextUsage: () => {},
    latestContextUsageFromTasks: () => ({}),
    updateTaskRuntimeState: (updater) => { runtimeState = updater(runtimeState); },
  });

  const first = handlers.restoreLatestTaskRuntime('task-1', {
    targetConversationId: 'conversation-1',
    isCurrentActivation: () => true,
  });
  const second = handlers.restoreLatestTaskRuntime('task-1', {
    targetConversationId: 'conversation-1',
    isCurrentActivation: () => true,
  });
  response.resolve({
    ok: true,
    json: async () => ({
      task_id: 'task-1',
      conversation_id: 'conversation-1',
      status: 'running',
      events: [],
    }),
  });
  await Promise.all([first, second]);

  assert.equal(requestCount, 1);
  assert.deepEqual(runtimeState.taskOrder, ['task-1']);
  assert.equal(runtimeState.activeTaskId, 'task-1');
});

test('terminal task polling releases the active task', async () => {
  let runtimeState = {
    activeTaskId: 'task-1',
    pendingTask: null,
    taskOrder: ['task-1'],
    tasksById: { 'task-1': { taskId: 'task-1', status: 'running' } },
  };
  const handlers = createDraftConversationHandlers({
    API_BASE: 'http://runtime',
    apiFetch: () => Promise.resolve({
      ok: true,
      json: async () => ({
        task_id: 'task-1',
        conversation_id: 'conversation-1',
        status: 'done',
        events: [],
      }),
    }),
    conversationIdRef: { current: 'conversation-1' },
    isTaskActuallyActive: (task) => task.status === 'running',
    normalizeRuntimeEvents: (events) => events || [],
    taskDetailToRuntimeTask: (task) => ({ taskId: task.task_id, status: task.status }),
    taskRuntimeEventCacheRef: { current: new Map() },
    taskRuntimeFetchesRef: { current: new Map() },
    // 表盘读数的两个入口（本文件只关心恢复/落库行为，喂进来的实测值直接丢掉）。
    applyContextUsage: () => {},
    latestContextUsageFromTasks: () => ({}),
    updateTaskRuntimeState: (updater) => { runtimeState = updater(runtimeState); },
  });

  await handlers.restoreLatestTaskRuntime('task-1', {
    targetConversationId: 'conversation-1',
    isCurrentActivation: () => true,
  });

  assert.equal(runtimeState.activeTaskId, null);
  assert.equal(runtimeState.tasksById['task-1'].status, 'done');
});
