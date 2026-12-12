import { isTerminalTaskStatus } from '../../../core/run-status.js';
import { taskUpdatedTimestamp } from '../../../core/task-record.js';
import { saveLastLocation } from '../model/last-location.js';
import { clearTaskCompletionNotice } from '../../../core/task-completion-notices.js';
import { conversationRuntimeHasLiveTurn } from '../model/runtime-restore-guard.js';

export function createWorkflowTaskSelectionHandler(ctx) {
  return async (projectId, targetConversationId, task) => {
    const taskId = task?.taskId || task?.task_id || task?.id;
    if (!targetConversationId || !taskId) return;
    const pending = ctx.getRuntime(targetConversationId)?.taskRuntimeState?.pendingTask;
    if (pending && (pending.taskId || pending.id) === taskId) {
      // A local placeholder has no REST task resource until confirmed.
      ctx.setViewedWorkflowTask(null);
      await ctx.handleSelectConversation(projectId, targetConversationId);
      return;
    }
    ctx.setTaskCompletionNotices((current) => clearTaskCompletionNotice(current, targetConversationId, taskId));
    const selection = { projectId, taskId, loading: true };
    ctx.setViewedWorkflowTask(selection);
    try {
    saveLastLocation(window.localStorage, ctx.ownerIdRef.current, 'workflow', { projectId, taskId });
    await ctx.handleSelectConversation(projectId, targetConversationId);
    if (ctx.conversationIdRef.current !== targetConversationId) return;
    const runtime = ctx.getRuntime(targetConversationId);
    if (conversationRuntimeHasLiveTurn(runtime)
      && (runtime.activeTaskId === taskId || runtime.taskRuntimeState?.activeTaskId === taskId)) return;
    const loaded = runtime?.taskRuntimeState?.tasksById?.[taskId];
    // Activation has already fetched this terminal run, possibly with extra
    // history pages the user opened. Replacing it would discard those pages.
    if (loaded?.runtimeHydrated && loaded.workflowRun && isTerminalTaskStatus(loaded.status)
      && taskUpdatedTimestamp(loaded) >= taskUpdatedTimestamp(task)) return;
    try {
      await ctx.restoreLatestTaskRuntime(taskId, {
        view: 'history',
        targetConversationId,
        isCurrentActivation: () => ctx.conversationIdRef.current === targetConversationId,
      });
    } catch (error) {
      if (error?.status !== 404) throw error;
      ctx.removeMissingTask(targetConversationId, taskId);
      ctx.showToast('error', 'Task no longer exists. Removed the stale entry.');
    }
    } finally {
      // An older selection must never clear a newer selection's loader.
      ctx.setViewedWorkflowTask(current => current === selection
        ? { projectId, taskId, loading: false } : current);
    }
  };
}
