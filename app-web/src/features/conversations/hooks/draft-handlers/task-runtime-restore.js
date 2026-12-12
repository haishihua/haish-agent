import { earlierEvents } from '../../api/earlier-events.js';
import { isTerminalTaskStatus } from '../../../../core/run-status.js';
import { eventDeltaText } from '../../../../core/message-text.js';
import { compactStreamEvents } from '../../../../core/stream-events.js';
import { fetchCoalescedTaskRuntimeBatch } from '../../model/task-runtime-requests.js';
import { conversationRuntimeHasLiveTurn, createTaskRuntimeRestoreGuard } from '../../model/runtime-restore-guard.js';

// 任务执行记录的回拉：单任务、批量、以及「翻更早步骤」的恢复入口。
export function createTaskRuntimeRestoreHandlers(ctx) {
  const {
    API_BASE,
    apiFetch,
    applyContextUsage,
    buildApiHeaders,
    getRuntime,
    isTaskActuallyActive,
    latestContextUsageFromTasks,
    normalizeRuntimeEvents,
    taskDetailToRuntimeTask,
    taskRuntimeEventCacheRef,
    taskRuntimeFetchesRef,
    updateTaskRuntimeState,
  } = ctx;

  async function fetchTaskRuntimeDetail(taskId, targetConversationId = null, signal, view) {
    if (!taskId) return null;
    const fetchSingle = (requestKind) => fetchCoalescedTaskRuntimeBatch(
      taskRuntimeFetchesRef.current,
      targetConversationId,
      [taskId],
      async (_ids, sharedSignal) => [await requestTaskRuntimeDetail(taskId, targetConversationId, sharedSignal)],
      signal,
      { requestKind },
    );
    let details;
    try {
      details = await fetchSingle('single');
    } catch (error) {
      // Backend batches are all-or-nothing: ANY missing id (or conversation)
      // returns 404 for the group. It says nothing about this joined task.
      // Confirm with a GET, bypassing other batches but still sharing GET leases.
      if (error?.status !== 404 || error.runtimeRequestKind !== 'batch') throw error;
      details = await fetchSingle('single-confirmation');
    }
    const { normalizedTask } = details[0];
    if (targetConversationId && normalizedTask.conversation_id !== targetConversationId) {
      throw new Error(`task ${taskId} does not belong to conversation ${targetConversationId}`);
    }
    return forView(details[0], view, signal);
  }

  async function requestTaskRuntimeDetail(taskId, targetConversationId, signal) {
    const cached = taskRuntimeEventCacheRef.current.get(taskId) || null;
    const cursorQuery = cached?.lastEventId
      ? `&after_event_id=${encodeURIComponent(cached.lastEventId)}`
      : '';
    const response = await apiFetch(`${API_BASE}/api/tasks/${taskId}?event_view=runtime&display=true${cursorQuery}`, {
      method: 'GET',
      signal,
    }, { json: false });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const error = new Error(payload?.detail || `task restore failed: ${response.status}`);
      error.status = response.status;
      error.taskId = taskId;
      throw error;
    }
    let task = await response.json();
    if (task.truncated && !task.earlier_cursor) task = await requestFullTaskRuntime(taskId, signal);
    if (signal.aborted) throw new DOMException('Task runtime loading was cancelled', 'AbortError');
    if (task.truncated && !task.earlier_cursor) throw new Error('full task restore returned an incomplete task');
    if (task.task_id !== taskId) throw new Error('task runtime response returned a different task');
    if (targetConversationId && task.conversation_id !== targetConversationId) {
      throw new Error(`task ${taskId} does not belong to conversation ${targetConversationId}`);
    }
    return normalizeFetchedTaskRuntime(task);
  }

  // A reconnect can join an initial page or background poll. Only the caller
  // knows whether it needs to consume the entire history before publishing.
  async function forView(detail, view, signal) {
    const task = detail.normalizedTask;
    if (!task.earlier_cursor || view === 'sidebar' || (view === 'history' && isTerminalTaskStatus(task.status))) {
      return detail;
    }
    const page = await earlierEvents(apiFetch, API_BASE, task.conversation_id, task.task_id,
      task.earlier_cursor, { all: true, signal });
    return normalizeFetchedTaskRuntime({
      ...task, events: [...page.events, ...task.events], truncated: false, earlier_cursor: null,
    });
  }

  async function requestFullTaskRuntime(taskId, signal) {
    const response = await apiFetch(`${API_BASE}/api/tasks/${encodeURIComponent(taskId)}?event_view=full`, {
      method: 'GET', signal,
    }, { json: false });
    if (!response.ok) throw new Error(`full task restore failed: ${response.status}`);
    return response.json();
  }

  function normalizeFetchedTaskRuntime(task) {
    const taskId = task?.task_id;
    if (!taskId) throw new Error('task runtime response is missing task_id');
    const cached = taskRuntimeEventCacheRef.current.get(taskId) || null;
    const incomingEvents = normalizeRuntimeEvents(task.events);
    if (task.earlier_cursor) {
      // A partial history must never serve as the base of a reconnect delta.
      return { normalizedTask: { ...task, events: incomingEvents }, events: incomingEvents };
    }
    // 非增量响应替换缓存，避免未知游标回退后重复追加。
    if (task.events_delta === false && task.next_cursor) {
      // 不做 compact：这一页就是新的缓存本体（旧数组一律不参与），投影侧读取时
      // 会自己压平相邻增量。游标优先用服务端给的 next_cursor——它指向这一页之后，
      // 比「最后一条事件的 event_id」更权威（页里可能以被省略的事件结尾）。
      const lastEventId = task.next_cursor;
      taskRuntimeEventCacheRef.current.set(taskId, { lastEventId, events: incomingEvents });
      return { normalizedTask: { ...task, events: incomingEvents, events_delta: false }, events: incomingEvents };
    }
    const appendToCache = Boolean(task.events_delta && cached);
    const events = compactStreamEvents(
      appendToCache ? [...cached.events, ...incomingEvents] : incomingEvents,
      eventDeltaText,
    );
    const lastEventId = incomingEvents[incomingEvents.length - 1]?.event_id
      || cached?.lastEventId
      || null;
    taskRuntimeEventCacheRef.current.set(taskId, { lastEventId, events });
    return { normalizedTask: { ...task, events, events_delta: false }, events };
  }

  async function fetchTaskRuntimeBatch(targetConversationId, taskIds, signal, view) {
    if (!targetConversationId || !taskIds.length) return [];
    const details = await fetchCoalescedTaskRuntimeBatch(
      taskRuntimeFetchesRef.current,
      targetConversationId,
      taskIds,
      (ids, sharedSignal) => requestTaskRuntimeBatch(targetConversationId, ids, sharedSignal),
      signal,
    );
    // A joined unscoped GET still has to satisfy this batch caller's owner.
    if (details.some(({ normalizedTask }) => normalizedTask.conversation_id !== targetConversationId)) {
      throw new Error(`task batch does not belong to conversation ${targetConversationId}`);
    }
    return Promise.all(details.map((detail) => forView(detail, view, signal)));
  }

  async function requestTaskRuntimeBatch(targetConversationId, taskIds, signal) {
    const response = await apiFetch(
      `${API_BASE}/api/conversations/${encodeURIComponent(targetConversationId)}/tasks/runtime`,
      {
        method: 'POST',
        headers: buildApiHeaders(),
        signal,
        body: JSON.stringify({
          display: true,
          tasks: taskIds.map((taskId) => ({
            task_id: taskId,
            after_event_id: taskRuntimeEventCacheRef.current.get(taskId)?.lastEventId || null,
          })),
        }),
      },
      { json: false },
    );
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const error = new Error(payload?.detail || `task batch restore failed: ${response.status}`);
      error.status = response.status;
      error.runtimeRequestKind = 'batch';
      throw error;
    }
    const payload = await response.json();
    if (signal.aborted) throw new DOMException('Task runtime loading was cancelled', 'AbortError');
    if (!Array.isArray(payload) || payload.length !== taskIds.length) {
      throw new Error('task batch restore returned an incomplete response');
    }
    if (new Set(payload.map((task) => task.task_id)).size !== taskIds.length
      || payload.some((task) => !taskIds.includes(task.task_id) || task.conversation_id !== targetConversationId)) {
      throw new Error(`task batch does not belong to conversation ${targetConversationId}`);
    }
    const complete = await Promise.all(payload.map((task) => task.truncated && !task.earlier_cursor
      ? requestFullTaskRuntime(task.task_id, signal)
      : task));
    if (signal.aborted) throw new DOMException('Task runtime loading was cancelled', 'AbortError');
    if (complete.some((task, index) => task.task_id !== payload[index].task_id
      || task.conversation_id !== targetConversationId || (task.truncated && !task.earlier_cursor))) {
      throw new Error('full task restore returned an incomplete or unrelated task');
    }
    return complete.map(normalizeFetchedTaskRuntime);
  }

  async function restoreTaskRuntimes(taskIds, {
    view,
    targetConversationId,
    isCurrentActivation,
    signal,
  }) {
    if (!targetConversationId) throw new Error('task restore requires a target conversation');
    if (typeof isCurrentActivation !== 'function') throw new Error('task restore requires an activation guard');
    if (!Array.isArray(taskIds) || taskIds.length === 0 || !isCurrentActivation()) return [];
    const canRestore = createTaskRuntimeRestoreGuard(getRuntime, targetConversationId);
    const restorableIds = taskIds.filter(canRestore);
    if (!restorableIds.length) return [];
    const fetchedDetails = await fetchTaskRuntimeBatch(targetConversationId, restorableIds, signal, view);
    if (signal?.aborted || !isCurrentActivation()) return [];
    const details = fetchedDetails.filter(({ normalizedTask }) => canRestore(normalizedTask.task_id));
    if (!details.length) return [];
    updateTaskRuntimeState((state) => {
      const tasksById = { ...state.tasksById };
      let activeTaskId = state.activeTaskId;
      for (const { normalizedTask } of details) {
        const taskId = normalizedTask.task_id;
        const nextTask = taskDetailToRuntimeTask(normalizedTask, tasksById[taskId] || null);
        tasksById[taskId] = nextTask;
        if (!conversationRuntimeHasLiveTurn(getRuntime?.(targetConversationId))) {
          if (isTaskActuallyActive(nextTask)) activeTaskId = taskId;
          else if (activeTaskId === taskId) activeTaskId = null;
        }
      }
      return { ...state, activeTaskId, tasksById };
    }, targetConversationId, { taskHydration: true });
    // 表盘：恢复路径拿回来的任务快照就是服务端权威读数（值 + 采样时刻），直接喂给
    // 唯一写入入口——当前会话改表盘、后台会话只落盘，切回去时用的是同一份。
    applyContextUsage(
      latestContextUsageFromTasks(
        details.map((detail) => detail.normalizedTask),
        targetConversationId,
      ),
      { ownerConversationId: targetConversationId },
    );
    return details.map(({ normalizedTask }) => normalizedTask);
  }

  async function restoreLatestTaskRuntime(taskId, {
    view,
    markLatest = false,
    targetConversationId,
    isCurrentActivation,
    signal,
  }) {
    if (!targetConversationId) throw new Error('task restore requires a target conversation');
    if (typeof isCurrentActivation !== 'function') throw new Error('task restore requires an activation guard');
    if (!taskId || !isCurrentActivation()) return;
    const canRestore = createTaskRuntimeRestoreGuard(getRuntime, targetConversationId);
    if (!canRestore(taskId)) return;
    let detail;
    try {
      detail = await fetchTaskRuntimeDetail(taskId, targetConversationId, signal, view);
    } catch (error) {
      if (!isCurrentActivation() || !canRestore(taskId)) return;
      throw error;
    }
    if (signal?.aborted || !detail || !isCurrentActivation() || !canRestore(taskId)) return;
    const { normalizedTask } = detail;
    if (normalizedTask.conversation_id !== targetConversationId) {
      throw new Error(`task ${taskId} does not belong to conversation ${targetConversationId}`);
    }
    updateTaskRuntimeState((state) => {
      const nextTask = taskDetailToRuntimeTask(normalizedTask, state.tasksById[taskId] || null);
      const taskOrder = state.taskOrder.includes(taskId) ? state.taskOrder : [...state.taskOrder, taskId];
      const localTurn = conversationRuntimeHasLiveTurn(getRuntime?.(targetConversationId));
      return {
        ...state,
        ...(markLatest && !localTurn && nextTask.executionMode === 'chat' && taskOrder.at(-1) === taskId
          ? { latestTaskId: taskId } : {}),
        activeTaskId: localTurn
          ? state.activeTaskId
          : (isTaskActuallyActive(nextTask)
            ? taskId
            : (state.activeTaskId === taskId ? null : state.activeTaskId)),
        taskOrder,
        tasksById: {
          ...state.tasksById,
          [taskId]: nextTask,
        },
      };
    }, targetConversationId, { taskHydration: true });
    // 同上：任务轮询/单任务恢复也把实测快照喂给表盘（没有读数时不会覆盖现有值）。
    applyContextUsage(
      latestContextUsageFromTasks([normalizedTask], targetConversationId),
      { ownerConversationId: targetConversationId },
    );
    return normalizedTask;
  }

  return {
    fetchTaskRuntimeDetail,
    fetchTaskRuntimeBatch,
    restoreTaskRuntimes,
    restoreLatestTaskRuntime,
  };
}
