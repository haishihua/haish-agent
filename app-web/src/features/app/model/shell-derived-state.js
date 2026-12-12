import { normalizeWorkflowSettings } from '../../../core/workflow-catalog.js';
import { runtimeTaskToQuest } from '../../../core/task-runtime.js';
import { isTaskLive } from '../../../core/run-status.js';
import { pendingTaskToQuest } from '../../../core/pending-task.js';
import { pendingTaskRuntimeIds } from '../../../core/task-runtime-paging.js';

/**
 * 工作流选择器里的选项：只留启用、可执行、不是草稿的目录项。
 * 默认工作流的兜底在 AppShell（还要看 workflowSettingsDraft.default_workflow_id）。
 */
export function workflowOptionsFromDraft(workflowSettingsDraft) {
  const normalized = normalizeWorkflowSettings(workflowSettingsDraft);
  return [...normalized.presets, ...normalized.custom]
    .filter((item) => item.enabled !== false && item.executable && !item.draft)
    .map((item) => ({
      id: item.workflow_id,
      label: item.display_name || item.workflow_id,
      description: item.description || '',
      canUploadDocuments: item.can_upload_documents === true, nodes: item.nodes,
    }));
}

/** 当前运行态代表的「步骤」列表：已确认的任务 + 还没被服务端接下的那一轮。 */
export function questsFromRuntimeState(taskRuntimeState) {
  const confirmedTasks = taskRuntimeState.taskOrder
    .map((taskId) => taskRuntimeState.tasksById[taskId])
    .filter(Boolean)
    .map(runtimeTaskToQuest);
  const localTurn = taskRuntimeState.submission?.payload || taskRuntimeState.pendingTask;
  return localTurn
    ? [...confirmedTasks, pendingTaskToQuest(localTurn)]
    : confirmedTasks;
}

// Only the directory consumes this projection. Streamed text and token timestamps
// go straight to the chat rows. Always publish the full task when it settles.
function samePanelTask(a, b) {
  if (a === b) return true;
  return isTaskLive(a) && isTaskLive(b)
    && a.conversationId === b.conversationId && a.taskId === b.taskId
    && a.pendingTaskId === b.pendingTaskId && a.executionMode === b.executionMode
    && a.title === b.title && a.description === b.description && a.createdAt === b.createdAt
    && a.status === b.status && a.stage === b.stage && a.loopIndex === b.loopIndex
    && a.workflowRun === b.workflowRun && a.error === b.error
    && a.provider === b.provider && a.requestedProvider === b.requestedProvider
    && a.userMessageId === b.userMessageId && a.assistantMessageId === b.assistantMessageId;
}

export function createPanelQuestSelector() {
  let previous;
  let quests;
  return (state) => {
    if (!previous || previous.taskOrder.length !== state.taskOrder.length
      || previous.pendingTask !== state.pendingTask || previous.submission?.payload !== state.submission?.payload
      || state.taskOrder.some((id, index) => id !== previous.taskOrder[index]
        || !samePanelTask(previous.tasksById[id], state.tasksById[id]))) {
      quests = questsFromRuntimeState(state);
    }
    previous = state;
    return quests;
  };
}

/** 页面上正在跑的那一条任务：优先 active，其次 pending（还没接下时没有运行态），最后是最新一条。 */
export function runtimeCurrentTaskFor(taskRuntimeState) {
  if (taskRuntimeState.activeTaskId && taskRuntimeState.tasksById[taskRuntimeState.activeTaskId]) {
    return taskRuntimeState.tasksById[taskRuntimeState.activeTaskId];
  }
  if (taskRuntimeState.pendingTask) {
    return null;
  }
  const latestTaskId = taskRuntimeState.taskOrder[taskRuntimeState.taskOrder.length - 1];
  return latestTaskId ? taskRuntimeState.tasksById[latestTaskId] || null : null;
}

/** 输入框占位里显示的那句「正在跑什么」。 */
export function activeTaskTextFor(taskRuntimeState) {
  const activeTaskId = taskRuntimeState.activeTaskId;
  if (activeTaskId && taskRuntimeState.tasksById[activeTaskId]?.title) {
    return taskRuntimeState.tasksById[activeTaskId].title;
  }
  if (taskRuntimeState.pendingTask?.title) {
    return taskRuntimeState.pendingTask.title;
  }
  return '';
}

// Older turns keep their summary until the user scrolls up to them, so the
// conversation no longer replays every task event log on open.
export function pendingEarlierTaskRuntimeIdsFor(taskRuntimeState) {
  return pendingTaskRuntimeIds(taskRuntimeState.taskOrder, taskRuntimeState.tasksById);
}
