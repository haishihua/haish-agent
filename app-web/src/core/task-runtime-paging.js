import { isTaskLive, isTaskSettled } from './run-status.js';

// A chat summary already contains the answer. Only live turns and the current
// workflow graph need runtime data before the reader explicitly opens a trace.
export function needsTaskRuntime(task, latestTaskId) {
  return isTaskLive(task) || (task.execution_mode === 'bot' && task.task_id === latestTaskId);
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
