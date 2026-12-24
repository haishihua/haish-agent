import { translate } from '../../../shared/lib/locale.js';
import { collapseFullTaskAttempts } from '../../../core/task-attempts.js';
import { assistantAgentIdForTask, assistantNameForTask } from '../../../core/assistant-name.js';
import { changedFilesForTask, mergeChangedFiles } from '../../../core/changed-files.js';
import { stripInjectedSkillInstruction } from '../../../core/message-text.js';
import { buildChatTimeline } from '../../../core/chat-timeline.js';
import { isTaskLive, isTaskSettled, isLiveTaskStatus, normalizeTaskStatus } from '../../../core/run-status.js';
import { taskHasAssistantStreamContent, taskFirstStreamTimestamp } from '../../../core/task-runtime.js';

// A failed draft that was never accepted is the current local turn, not a
// historical server task. Keep the server's latestTaskId untouched: persisted
// Retry still goes through its authoritative preflight and latest-turn guard.
export function latestChatTaskId(taskRuntimeState) {
  const pending = taskRuntimeState.pendingTask;
  const pendingStatus = pending ? normalizeTaskStatus(pending.status) : '';
  const pendingEditable = pendingStatus === 'failed'
    || (pendingStatus === 'cancelled' && pending?.stopPending);
  if (pending && pendingEditable
    && !pending.awaitingRetryConfirmation && !taskRuntimeState.activeTaskId) {
    return pending.id || pending.taskId || taskRuntimeState.latestTaskId || null;
  }
  return taskRuntimeState.latestTaskId || null;
}

function attemptTurnText(task) {
  return String(task?.displayText ?? task?.title ?? task?.requestText ?? '').trim();
}

// A full retry keeps the same user turn and message; an edit creates a new
// user message, so its predecessor is a different turn and must not be merged.
function isSameAttemptTurn(source, current) {
  if (current?.userMessageId && source?.userMessageId) {
    return current.userMessageId === source.userMessageId;
  }
  const sourceText = attemptTurnText(source);
  const currentText = attemptTurnText(current);
  return !sourceText || !currentText || sourceText === currentText;
}

// Source attempt is kept as its own persisted task. The chat projection folds
// its already-executed trace into the retry that superseded it, so opening the
// retry's details still shows what the earlier attempt actually did.
function sameTurnAttemptLineage(task, tasksById) {
  if (!task || task.rerunFromNodeId) return task ? [task] : [];
  const lineage = [task];
  const seen = new Set([task.taskId || task.id || task.title]);
  let current = task;
  while (current?.sourceTaskId && !current.rerunFromNodeId) {
    const sourceId = current.sourceTaskId;
    if (seen.has(sourceId)) break;
    const source = tasksById.get(sourceId);
    if (!source || source.rerunFromNodeId || !isSameAttemptTurn(source, current)) break;
    lineage.unshift(source);
    seen.add(source.taskId || source.id || source.title || sourceId);
    current = source;
  }
  return lineage;
}

function pendingRetrySourceTasks(pendingTurn, tasksById) {
  if (!pendingTurn?.awaitingRetryConfirmation || !pendingTurn.sourceTaskId
    || pendingTurn.rerunFromNodeId) return [];
  const source = tasksById.get(pendingTurn.sourceTaskId);
  if (!source || source.rerunFromNodeId || !isSameAttemptTurn(source, pendingTurn)) return [];
  return sameTurnAttemptLineage(source, tasksById);
}

function mergeAttemptTrace(row, earlierAgentRows) {
  if (!earlierAgentRows.length) return row;
  const included = [...earlierAgentRows, row];
  const traceTaskIds = [];
  for (const agentRow of included) {
    if (agentRow?.traceHydrated !== false || agentRow.hasStoredSteps === false) continue;
    const taskId = agentRow.taskId;
    if (taskId && !traceTaskIds.includes(taskId)) traceTaskIds.push(taskId);
  }
  const traceTimeline = [
    ...earlierAgentRows.flatMap((agentRow) => Array.isArray(agentRow.traceTimeline) ? agentRow.traceTimeline : []),
    ...(Array.isArray(row.traceTimeline) ? row.traceTimeline : []),
  ];
  const changedFiles = mergeChangedFiles(...included.map((agentRow) => agentRow.changedFiles));
  const earlierImages = earlierAgentRows.flatMap((agentRow) => Array.isArray(agentRow.answerImages) ? agentRow.answerImages : []);
  const earlierTodos = earlierAgentRows.findLast((agentRow) => agentRow.traceLatestTodos)?.traceLatestTodos || null;
  const hasMissingTrace = traceTaskIds.length > 0;
  return {
    ...row,
    id: earlierAgentRows[0]?.id || row.id,
    traceTimeline,
    traceHydrated: !hasMissingTrace,
    hasStoredSteps: hasMissingTrace,
    ...(hasMissingTrace ? { traceTaskIds } : {}),
    ...(changedFiles.count > 0 ? { changedFiles } : {}),
    traceLatestTodos: row.traceLatestTodos || earlierTodos,
    ...(!row.answerImages?.length && earlierImages.length ? { answerImages: earlierImages } : {}),
  };
}

function mergeAttemptRows(latestRows, earlierAgentRows) {
  if (!earlierAgentRows.length) return latestRows;
  const primaryIndex = latestRows.findIndex((row) => row.role === 'agent');
  if (primaryIndex < 0) return latestRows;
  const primary = latestRows[primaryIndex];
  const mergedPrimary = mergeAttemptTrace(primary, earlierAgentRows);
  if (mergedPrimary === primary) return latestRows;
  return latestRows.map((row, index) => index === primaryIndex ? mergedPrimary : row);
}

function mergeContinuationAgentRow(base, next) {
  const traceTimeline = [...base.traceTimeline, ...next.traceTimeline];
  const changedFiles = mergeChangedFiles(base.changedFiles, next.changedFiles);
  const traceTaskIds = [];
  for (const row of [base, next]) {
    if (row?.traceHydrated !== false || row.hasStoredSteps === false) continue;
    const ids = Array.isArray(row.traceTaskIds) && row.traceTaskIds.length ? row.traceTaskIds : [row.taskId];
    for (const taskId of ids) {
      if (taskId && !traceTaskIds.includes(taskId)) traceTaskIds.push(taskId);
    }
  }
  const hasMissingTrace = traceTaskIds.length > 0;
  return {
    ...next,
    id: base.id,
    traceTimeline,
    traceHydrated: !hasMissingTrace,
    hasStoredSteps: hasMissingTrace,
    ...(hasMissingTrace ? { traceTaskIds } : {}),
    traceLatestTodos: next.traceLatestTodos || base.traceLatestTodos || null,
    changedFiles: changedFiles.count > 0 ? changedFiles : null,
    answerImages: next.answerImages?.length ? next.answerImages : base.answerImages,
  };
}

/**
 * 聊天时间线的行投影：把一轮轮任务投影成 user / agent 两种消息行。
 * 纯函数（不碰 React）：缓存由调用方以 WeakMap 传入——键是任务对象本身，值里带着
 * 决定这条投影是否还成立的那几个输入（live / agent 名字 / conversationId）。
 */
export function buildChatRows({
  locale,
  agentOptions,
  chatMessageRowsCache,
  conversationId,
  currentConversation,
  settledRuntimeTaskIds,
  taskRuntimeState,
}) {
  const rows = [];
  // 助手气泡上的名字跟着会话选定的 agent 走（见 chat/model/assistant-name.js）。
  const agentNameFor = (task) => assistantNameForTask(task, currentConversation, agentOptions);
  // 气泡头像跟着同一个 agent 走；名字与头像必须出自同一轮记录，不能一个取任务、一个取会话。
  const agentIdFor = (task) => assistantAgentIdForTask(task, currentConversation);
  // 本地还没被服务端接下的那一轮（pending，见 conversations/model/agent-binding.js）
  // 在时间线上照旧渲染；被它顶掉的那一轮必须在同一刻让位。编辑 / 重发刚被接下时旧行
  // 还留在上面（编辑框正悬在那一行上），新的运行态却在下面另起一轮——看起来就是输入框
  // 错位。空壳（本地取消、服务端一个字都没收到）不渲染，也不顶掉任何一轮。
  const pendingTurn = taskRuntimeState.submission?.payload || taskRuntimeState.pendingTask;
  const pendingStatus = pendingTurn ? normalizeTaskStatus(pendingTurn.status) : '';
  const pendingError = String(pendingTurn?.error || '').trim();
  const pendingTurnVisible = Boolean(pendingTurn
    && (!pendingTurn.awaitingRetryConfirmation || pendingTurn.stopPending)
    && !taskRuntimeState.activeTaskId
    && !(pendingStatus === 'cancelled' && !pendingTurn.stopPending && !pendingError && !taskHasAssistantStreamContent(pendingTurn)));
  const orderedTasks = collapseFullTaskAttempts(
    taskRuntimeState.taskOrder.map((taskId) => taskRuntimeState.tasksById[taskId]).filter(Boolean),
    pendingTurnVisible ? pendingTurn : null,
  );
  const settled = settledRuntimeTaskIds;
  const rowCache = chatMessageRowsCache;
  const tasksById = new Map();
  const lastAgentIndexByTaskId = new Map();
  const userIndexByTaskId = new Map();
  for (const [key, task] of Object.entries(taskRuntimeState.tasksById || {})) {
    if (!task) continue;
    tasksById.set(key, task);
    const taskId = task.taskId || task.id || task.title;
    if (taskId) tasksById.set(taskId, task);
  }
  let childNames;
  function childResultRow(row, task) {
    if (!row.text?.startsWith('[SubAgent #') || !task.description?.startsWith('Scheduled run child-')) return row;
    if (!childNames) {
      childNames = new Map();
      for (const parent of orderedTasks) {
        for (const entries of [parent.toolCalls, parent.eventLog]) {
          for (const entry of entries || []) {
            const response = entry.toolResponse;
            if (response?.operation === 'sub_agent_dispatch' && response.data?.title) {
              childNames.set(response.data.agent_id, response.data.title);
            }
          }
        }
      }
    }
    const headers = [...row.text.matchAll(/^\[SubAgent #([a-f0-9]{12}) (completed|failed|cancelled)\][ \t]*/gm)];
    if (!headers.length || headers[0].index !== 0) return row;
    const childResults = headers.map(([header, id, status], index) => {
      const output = row.text.slice(headers[index].index + header.length, headers[index + 1]?.index).trimEnd();
      const fallback = { cancelled: 'Cancelled', failed: 'Failed', completed: 'Completed' };
      return { id, name: childNames.get(id) || 'SubAgent', text: output || translate(fallback[status], locale) };
    });
    return { ...row, childResults, text: childResults.map(item => `${item.name} ${item.text}`).join('\n') };
  }
  const taskRowsFor = (task) => {
    const taskId = task.taskId || task.id || task.title;
    const live = isTaskLive(task) && !settled.has(String(task.taskId || task.id || ''));
    const agentName = agentNameFor(task);
    const agentId = agentIdFor(task);
    const cachedRows = rowCache.get(task);
    // catalog 是异步到的：名字也会变，所以名字一起比，不能只比 live。conversationId 同理：
    // 它决定最终回答里的图片能不能拼出预览地址，缓存的行带着空 id 就永远不出图。
    if (cachedRows && cachedRows.live === live && cachedRows.agentName === agentName
      && cachedRows.agentId === agentId && cachedRows.conversationId === conversationId) {
      return cachedRows.rows;
    }
    const taskRows = [];
    const status = normalizeTaskStatus(task.status);
    const answer = String(task.answerText || '').trim();
    const progress = String(task.chatStreamText || '').trim();
    const error = String(task.error || '').trim();
    const isContinuation = Boolean(task.continuationOfTaskId);
    // Keep cancelled turns, including those stopped before the first token,
    // so the original user message remains available for edit-and-resend.
    if (!isContinuation && (task.title || task.annotations?.length)) {
      taskRows.push({
        id: `${taskId}-user`,
        taskId,
        conversationId,
        messageId: task.userMessageId,
        role: 'user',
        text: stripInjectedSkillInstruction(task.displayText ?? task.title),
        annotations: task.annotations || [],
        status,
        createdAt: task.createdAt,
        completedAt: task.completedAt,
        images: Array.isArray(task.imageAttachments) ? task.imageAttachments : [],
      });
    }
    const storedTurn = isTaskSettled(task) && task.runtimeHydrated !== undefined;
    if (!task.localSubmission && !(task.inherited && status === 'cancelled') && (storedTurn || answer || progress || error || isLiveTaskStatus(status) || status === 'failed' || status === 'cancelled')) {
      const progressLines = progress
        ? progress.split('\n').map((line) => line.trim()).filter(Boolean)
        : [];
      const hasTraceSource = status === 'running'
        || status === 'queued'
        || progressLines.length > 0
        || (Array.isArray(task.eventLog) && task.eventLog.length > 0)
        || (Array.isArray(task.toolCalls) && task.toolCalls.length > 0);
      const timeline = hasTraceSource ? buildChatTimeline(task, status) : null;
      const streaming = live;
      const timelineItems = Array.isArray(timeline?.items) ? timeline.items : [];
      const traceHydrated = task.runtimeHydrated !== false;
      const restoringTrace = !traceHydrated && Boolean(task.restoringTrace);
      const traceRestoreFailed = !traceHydrated && task.traceRestoreFailed && status === 'cancelled';
      // Keep streamed answer segments in the trace so text and tool calls
      // stay in their original chronological order. The final answer moves
      // into the Markdown bubble only after the run completes.
      // Cancelled runs should not render a separate final-answer body or a
      // synthetic "Task was cancelled." message. Keep the chronological trace
      // intact, though: it is the running process (LLM stream + tool calls)
      // the user saw before pressing Stop.
      const bubbleText = streaming || restoringTrace || traceRestoreFailed
        ? ''
        : (status === 'cancelled' && traceHydrated ? '' : (error || answer));
      // Steering stays inline; consumed follow-ups split into ordinary chat rows.
      const agentRow = {
        id: `${taskId}-agent`,
        messageId: task.assistantMessageId,
        taskId,
        conversationId,
        role: 'agent',
        agentName,
        agentId,
        text: bubbleText,
        answerImages: Array.isArray(task.answerImages) ? task.answerImages : [],
        progressLines,
        traceTimeline: timelineItems,
        traceHydrated,
        restoringTrace,
        traceRestoreFailed,
        // Only unhydrated summaries can require a fetch. Legacy summaries omit the flag.
        hasStoredSteps: !traceHydrated && storedTurn && task.hasSteps !== false,
        traceLatestTodos: timeline?.latestTodos || null,
        // 本轮真正改过的工作区文件（只从工具结果折叠，不解析回答正文）。
        // 没改文件时 count 为 0，ChatMessageRow 据此不渲染 FileTree。
        changedFiles: changedFilesForTask(task),
        status,
        streaming,
        createdAt: task.createdAt,
        completedAt: task.completedAt,
        firstTokenAt: taskFirstStreamTimestamp(task),
      };
      // A follow-up is a new conversational turn, not part of an assistant bubble.
      let segment = [];
      let segmentId = agentRow.id;
      let answerIndex = 0;
      for (const item of timelineItems) {
        if (item.kind !== 'user_input' || item.mode !== 'follow_up') {
          segment.push(item);
          continue;
        }
        const previousAnswer = segment.filter((entry) => entry.kind === 'text' && ['answer', 'final'].includes(entry.source));
        // Earlier answers share the completed task's source, but are not fork targets.
        answerIndex += 1;
        taskRows.push({ ...agentRow, id: segmentId, messageId: null,
          annotationSource: status === 'done' && agentRow.messageId ? `${agentRow.messageId}:${answerIndex}` : undefined,
          text: previousAnswer.map((entry) => entry.text).join('\n\n'),
          traceTimeline: segment.filter((entry) => !previousAnswer.includes(entry)),
          streaming: false, status: 'done',
          changedFiles: null, answerImages: [] });
        for (const row of taskRows) if (row.role === 'user') row.supersededInput = true;
        taskRows.push({ id: `${taskId}-input-${item.id}`, taskId, conversationId,
          inputId: item.id, messageId: item.id,
          role: 'user', runtimeInput: true, text: item.text, images: item.images,
          annotations: item.annotations, createdAt: item.timestamp, status });
        segmentId = `${taskId}-agent-after-${item.id}`;
        segment = [];
      }
      const lastInput = taskRows.findLast((row) => row.role === 'user');
      taskRows.push({ ...agentRow, id: segmentId, traceTimeline: segment, inputId: lastInput?.inputId });
    }
    rowCache.set(task, { rows: taskRows, live, agentName, agentId, conversationId });
    return taskRows;
  };
  const mergeContinuationRow = (parentIndex, row, parentTaskId, taskId) => {
    rows[parentIndex] = mergeContinuationAgentRow(rows[parentIndex], row);
    lastAgentIndexByTaskId.set(taskId, parentIndex);
    const userIndex = userIndexByTaskId.get(parentTaskId);
    if (userIndex != null && rows[userIndex]?.role === 'user') {
      rows[userIndex] = { ...rows[userIndex], status: row.status, editTaskId: taskId };
      userIndexByTaskId.set(taskId, userIndex);
    }
  };
  for (const task of orderedTasks) {
    const taskId = task.taskId || task.id || task.title;
    const lineage = sameTurnAttemptLineage(task, tasksById);
    const continuationParentId = task.continuationOfTaskId
      || lineage.slice(0, -1).map((attempt) => attempt.continuationOfTaskId).find(Boolean)
      || null;
    const isContinuation = Boolean(continuationParentId);
    let taskRows = taskRowsFor(task);
    if (isContinuation && !task.continuationOfTaskId) {
      taskRows = taskRows.filter((row) => row.role !== 'user');
    }
    if (lineage.length > 1) {
      const earlierAgentRows = lineage.slice(0, -1)
        .flatMap((attempt) => taskRowsFor(attempt))
        .filter((row) => row.role === 'agent');
      taskRows = mergeAttemptRows(taskRows, earlierAgentRows);
    }
    let mergedFirstAgent = false;
    for (const row of taskRows) {
      if (row.role === 'agent') {
        if (isContinuation && !mergedFirstAgent) {
          const parentTaskId = continuationParentId;
          const parentIndex = lastAgentIndexByTaskId.get(parentTaskId);
          mergedFirstAgent = true;
          if (parentIndex != null && rows[parentIndex]?.role === 'agent') {
            mergeContinuationRow(parentIndex, row, parentTaskId, taskId);
            continue;
          }
        }
        const index = rows.length;
        rows.push(row);
        lastAgentIndexByTaskId.set(taskId, index);
        continue;
      }
      const index = rows.length;
      rows.push(childResultRow(row, task));
      if (row.role === 'user') userIndexByTaskId.set(row.taskId, index);
    }
  }
  if (pendingTurnVisible) {
    // 服务端还没接下这一笔（见 conversations/model/agent-binding.js）：标记出来，
    // agent 锁不把它当「发过消息」。它照旧留在时间线上等重发。
    const pendingSourceTasks = pendingRetrySourceTasks(pendingTurn, tasksById);
    const pendingContinuationParent = pendingTurn.continuationOfTaskId
      || pendingSourceTasks.map((task) => task.continuationOfTaskId).find(Boolean)
      || null;
    if (!pendingContinuationParent) rows.push({
      id: `${pendingTurn.id || 'pending'}-user`,
      taskId: pendingTurn.id || pendingTurn.taskId || '',
      role: 'user',
      unaccepted: true,
      text: stripInjectedSkillInstruction(pendingTurn.displayText ?? pendingTurn.title),
      annotations: pendingTurn.annotations || [],
      status: pendingStatus,
      createdAt: pendingTurn.createdAt,
      completedAt: pendingTurn.completedAt,
      images: Array.isArray(pendingTurn.imageAttachments) ? pendingTurn.imageAttachments : [],
    });
    if (pendingError || pendingStatus === 'failed' || pendingStatus === 'cancelled' || isLiveTaskStatus(pendingStatus)) {
      const pendingStreaming = (pendingTurn.localSubmission || isTaskLive(pendingTurn))
        && !settled.has(String(pendingTurn.taskId || pendingTurn.id || ''));
      let pendingAgent = {
        id: `${pendingTurn.id || 'pending'}-agent`,
        taskId: pendingTurn.id || pendingTurn.taskId || '',
        conversationId,
        role: 'agent',
        agentName: agentNameFor(pendingTurn),
        agentId: agentIdFor(pendingTurn),
        text: pendingStreaming ? '' : (pendingStatus === 'cancelled' ? '' : pendingError),
        progressLines: [],
        traceTimeline: [],
        status: pendingStatus,
        streaming: pendingStreaming,
        createdAt: pendingTurn.createdAt,
        completedAt: pendingTurn.completedAt,
        firstTokenAt: taskFirstStreamTimestamp(pendingTurn),
      };
      const earlierAgentRows = pendingSourceTasks
        .flatMap((sourceTask) => taskRowsFor(sourceTask))
        .filter((row) => row.role === 'agent');
      if (earlierAgentRows.length) pendingAgent = mergeAttemptTrace(pendingAgent, earlierAgentRows);
      if (pendingContinuationParent) {
        const parentTaskId = pendingContinuationParent;
        const parentIndex = lastAgentIndexByTaskId.get(parentTaskId);
        if (parentIndex != null && rows[parentIndex]?.role === 'agent') {
          mergeContinuationRow(parentIndex, pendingAgent, parentTaskId, pendingTurn.id || 'pending');
          return rows;
        }
      }
      rows.push(pendingAgent);
    }
  }
  return rows;
}
