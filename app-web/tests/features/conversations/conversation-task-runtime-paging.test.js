import test from 'node:test';
import assert from 'node:assert/strict';

// The activation handler chain reaches shared/api/base.js, which reads window.
globalThis.window = globalThis.window || { addEventListener() {}, haish: {} };

const { createDraftConversationHandlers } = await import(
  '../../../src/features/conversations/hooks/createDraftConversationHandlers.js'
);
const { taskDetailToRuntimeTask } = await import(
  '../../../src/core/task-runtime.js'
);
const { createConversationActivationHandlers } = await import(
  '../../../src/features/conversations/hooks/createConversationActivationHandlers.js'
);
const { sortTaskIdsForRestore, taskSummaryToRuntimeTask, isTerminalTaskStatus } = await import(
  '../../../src/core/task-runtime.js'
);
const { isTaskActuallyActive } = await import(
  '../../../src/features/conversations/model/workspace-state.js'
);
const { mergeChatImageRefs } = await import('../../../src/core/task-record.js');

const CONVERSATION_ID = 'conversation-1';

function taskSummary(taskId, index) {
  return {
    task_id: taskId,
    conversation_id: CONVERSATION_ID,
    title: `Turn ${index}`,
    description: '',
    status: 'done',
    stage: 'done',
    created_at: `2026-09-12T00:00:0${index}.000Z`,
    updated_at: `2026-09-12T00:00:0${index}.500Z`,
  };
}

const DETAIL = {
  conversation_id: CONVERSATION_ID,
  last_task_id: 'task-6',
  execution_mode: 'chat',
  workspace_path: '/tmp/haish-workspace',
  messages: [],
  tasks: [
    taskSummary('task-1', 1),
    taskSummary('task-2', 2),
    taskSummary('task-3', 3),
    taskSummary('task-4', 4),
    taskSummary('task-5', 5),
    taskSummary('task-6', 6),
  ],
};

const TASK_ORDER = ['task-1', 'task-2', 'task-3', 'task-4', 'task-5', 'task-6'];

function createActivationHarness({ restoreTaskRuntimes } = {}) {
  const conversationIdRef = { current: null };
  const runtimes = new Map();
  const restoreCalls = [];
  const handlers = createConversationActivationHandlers({
    API_BASE: 'http://runtime',
    activeRuntimeTargetConvId: (explicit) => explicit || conversationIdRef.current,
    apiFetch: async () => { throw new Error('activation must not fetch on its own'); },
    buildTaskRuntimeRecord: () => ({}),
    chatImageFallbacksByTaskIdFromMessages: () => new Map(),
    clearDraftConversationState: () => {},
    applyContextUsage: () => {},
    contextUsageFromConversationDetail: () => ({}),
    conversationIdRef,
    draftConversationRef: { current: null },
    estimateContextUsageFromConversationDetail: () => ({}),
    findConversationById: () => null,
    findProjectByConversationId: () => null,
    flushRuntimeTasksToWorkspace: () => {},
    getRuntime: (convId) => (convId ? runtimes.get(convId) || null : null),
    invalidateConversationActivation: () => 1,
    isConversationActivationCurrent: () => true,
    isTaskActuallyActive,
    isTerminalTaskStatus,
    latestContextUsageFromTasks: () => ({}),
    loadStoredContextUsage: () => ({}),
    mergeChatImageRefs,
    mutateRuntime: (convId, mutator) => {
      let runtime = runtimes.get(convId);
      if (!runtime) {
        runtime = { taskRuntimeState: { activeTaskId: null, pendingTask: null, taskOrder: [], tasksById: {} } };
        runtimes.set(convId, runtime);
      }
      mutator(runtime);
      return runtime;
    },
    pendingCreatedDetailRef: { current: null },
    restoreTaskRuntimes: async (taskIds, options) => {
      restoreCalls.push({ taskIds, options });
      return restoreTaskRuntimes ? restoreTaskRuntimes(taskIds, options) : [];
    },
    saveStoredContextUsage: () => {},
    setComposerAttachment: () => {},
    setConversationAttachments: () => {},
    setConversationId: () => {},
    setLocalWorkspace: () => {},
    setStoredConversationId: () => {},
    setUploadState: () => {},
    setViewMode: () => {},
    setWorkspaceState: (updater) => updater({ projects: [] }),
    sortTaskIdsForRestore,
    syncDisplayedRuntime: () => {},
    taskImageAttachmentsRef: { current: new Map() },
    taskSummaryToRuntimeTask,
    timestampValue: (value) => (value ? Date.parse(value) || 0 : 0),
    updateTaskRuntimeState: () => {},
    userCancelledTaskIdsRef: { current: new Set() },
    viewModeRef: { current: 'chat' },
    workspaceState: { projects: [] },
    workspaceStateWithConversationDetail: (state) => state,
  });
  return { conversationIdRef, handlers, restoreCalls, runtimes };
}

test('opening a settled conversation restores every answer without requesting task events', async () => {
  const harness = createActivationHarness();
  await harness.handlers.activateConversationDetail(DETAIL, { restoreLatest: true, activationSeq: 1 });

  assert.deepEqual(harness.restoreCalls, []);
  const { taskOrder, tasksById } = harness.runtimes.get(CONVERSATION_ID).taskRuntimeState;
  assert.deepEqual(taskOrder, TASK_ORDER);
  assert.deepEqual(Object.keys(tasksById).sort(), TASK_ORDER);
  for (const task of Object.values(tasksById)) {
    assert.equal(task.runtimeHydrated, false);
    assert.equal(task.status, 'done');
  }
});

test('an activation without restoreLatest never fetches task runtimes', async () => {
  const harness = createActivationHarness();
  await harness.handlers.activateConversationDetail(DETAIL, { restoreLatest: false, activationSeq: 1 });

  assert.deepEqual(harness.restoreCalls, []);
  assert.deepEqual(
    harness.runtimes.get(CONVERSATION_ID).taskRuntimeState.taskOrder,
    TASK_ORDER,
  );
});

test('a single settled turn needs no event request', async () => {
  const harness = createActivationHarness();
  await harness.handlers.activateConversationDetail(
    { ...DETAIL, last_task_id: 'task-1', tasks: [taskSummary('task-1', 1)] },
    { restoreLatest: true, activationSeq: 1 },
  );

  assert.deepEqual(harness.restoreCalls, []);
});

test('even an older active turn is hydrated without fetching its settled neighbours', async () => {
  const harness = createActivationHarness();
  const records = DETAIL.tasks.map(t => t.task_id === 'task-2' ? { ...t, status: 'running' } : t);
  await harness.handlers.activateConversationDetail({ ...DETAIL, tasks: records }, { activationSeq: 1 });
  assert.deepEqual(harness.restoreCalls.map(call => call.taskIds), [['task-2']]);
});

test('activation and polling share the live request without fetching settled history', async () => {
  let resolve;
  const response = new Promise((done) => { resolve = done; });
  const requests = [];
  let harness;
  const drafts = createDraftConversationHandlers({
    API_BASE: 'http://runtime',
    buildApiHeaders: () => ({}),
    apiFetch: async (_url, options) => {
      const ids = JSON.parse(options.body).tasks.map((task) => task.task_id);
      requests.push(ids);
      if (requests.length === 1) await response;
      return {
        ok: true,
        json: async () => ids.map((id) => ({ ...DETAIL.tasks.find((task) => task.task_id === id), events: [] })),
      };
    },
    taskRuntimeFetchesRef: { current: new Map() },
    taskRuntimeEventCacheRef: { current: new Map() },
    normalizeRuntimeEvents: (events) => events || [],
    taskDetailToRuntimeTask,
    isTaskActuallyActive,
    applyContextUsage: () => {},
    latestContextUsageFromTasks: () => ({}),
    updateTaskRuntimeState: (updater, id) => {
      const runtime = harness.runtimes.get(id);
      runtime.taskRuntimeState = updater(runtime.taskRuntimeState);
    },
  });
  harness = createActivationHarness({ restoreTaskRuntimes: drafts.restoreTaskRuntimes });
  const records = DETAIL.tasks.map(t => t.task_id === 'task-6' ? { ...t, status: 'running' } : t);
  const activation = harness.handlers.activateConversationDetail({ ...DETAIL, tasks: records }, { activationSeq: 1 });
  await new Promise((done) => setImmediate(done));
  const runtime = harness.runtimes.get(CONVERSATION_ID);
  assert.equal(runtime.shellSeeded, false, 'detail summary is already visible while runtime hydration waits');
  const poll = drafts.restoreLatestTaskRuntime('task-6', {
    targetConversationId: CONVERSATION_ID,
    isCurrentActivation: () => true,
  });
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(requests, [['task-6']]);
  resolve();
  await Promise.all([activation, poll]);
  assert.equal(requests.length, 1);
  assert.deepEqual(runtime.taskRuntimeState.taskOrder, TASK_ORDER);
  for (const task of Object.values(runtime.taskRuntimeState.tasksById)) {
    assert.equal(task.runtimeHydrated, task.taskId === 'task-6');
  }
});
