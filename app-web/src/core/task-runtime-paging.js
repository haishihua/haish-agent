import { isTaskLive, isTaskSettled, normalizeTaskStatus } from './run-status.js';

// Completed chat answers can stay summary-only. A cancelled turn is its trace,
// not a final answer: restore its text/tool chronology without a details click.
export function needsTaskRuntime(task, latestTaskId) {
  const cancelledTrace = normalizeTaskStatus(task.status) === 'cancelled'
    && !task.inherited && task.has_steps !== false;
  return isTaskLive(task) || cancelledTrace
    || (task.execution_mode === 'bot' && task.task_id === latestTaskId);
}

export const STALE_TASK_RUNTIME_REBUILD_LIMIT = 3;

// The directory may see completion before the open conversation does. Skip
// past attempts before taking the newest slice so an inconsistent status
// cannot starve older rows. A summary in a terminal state is already current.
export function staleTaskRuntimeIds(
  taskOrder,
  tasksById,
  settledIds,
  { attemptedIds = null, limit = STALE_TASK_RUNTIME_REBUILD_LIMIT } = {},
) {
  const settled = settledIds instanceof Set ? settledIds : new Set(settledIds || []);
  const attempted = attemptedIds instanceof Set ? attemptedIds : new Set(attemptedIds || []);
  const size = Math.max(1, Math.trunc(limit) || 1);
  const stale = (Array.isArray(taskOrder) ? taskOrder : []).filter((taskId) => {
    const task = tasksById?.[taskId];
    return Boolean(task) && settled.has(taskId) && !isTaskSettled(task) && !attempted.has(taskId);
  });
  return stale.slice(-size);
}
