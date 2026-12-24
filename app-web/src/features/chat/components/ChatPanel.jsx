import { translate as uiText, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import React from 'react';
import welcomeSlogan from '../../../../assets/ui/empty-state/welcome-slogan.png';
import { ConversationSearch } from './ConversationSearch.jsx';
import { ConversationMap } from './ConversationMap.jsx';
import { HistoryLoadIndicator } from './HistoryLoadIndicator.jsx';
import { conversationMapEntries } from '../model/conversation-map.js';
import { chatImagePreviewUrl } from '../../../shared/api/chat-image.js';
import { MessageAnnotations } from './MessageAnnotations.jsx';
import { QuoteBlock } from '../../../shared/ui/agent-elements/Quote.jsx';
import { useAnnotationDraft } from '../hooks/useAnnotationDraft.js';
import { annotationError, annotationSourceKey, createAnnotationMessageSelector, isSubmittedAnnotationMessage, numberAnnotations, visibleAnnotationDrafts, writeAnnotationDraft } from '../model/message-annotations.js';
import { ApprovalInline } from '../../approvals/components/ApprovalOverlay.jsx';
import { ChatMessageRow } from './ChatMessageRow.jsx';
import { useChatHookRuns } from '../../hooks/useHookRuns.js';
import { ImagePreviewOverlay } from '../../../shared/ui/ImagePreviewOverlay.jsx';
import { ChatDaySeparator } from './DaySeparator.jsx';
import { withDaySeparators } from '../model/day-separators.js';
import { CHAT_ROW_WINDOW_INITIAL, CHAT_ROW_WINDOW_TRIGGER_PX, messageWindow, recallRowWindow, rememberRowWindow, shiftMessageWindow, windowAround } from '../model/chat-row-window.js';
import { ScrollToBottomButton } from '../../../shared/ui/ScrollToBottomButton.jsx';
import { LoadingState } from '../../../shared/ui/agent-elements/LoadingState.jsx';
import { MessageQueue } from '../../../shared/ui/agent-elements/MessageQueue.jsx';
import { useFollowUpQueue } from '../hooks/useFollowUpQueue.js';
import { ChildPanelHost } from './ChildPanel.jsx';
import { ChatComposer } from './ChatComposer.jsx';
import { petActivityFromMessages } from '../../../core/pet-state.js';

// 一个会话的行组。rows 是某一刻的“活”快照（连批注编号、禁用态、回调一起），整组渲染成
// 一个 flex 列。离开的会话那一组会带着 hidden 留在原地——同一个组件、同一个 key，
// React 按 key 复用 fiber 与 DOM，切回来不再重新解析一遍窗口里的正文（见 keptGroup）。
// 隐藏时用 aria-hidden 把自己从“在会话里查找”的正文扫描里排除。
const ChatRowGroup = React.memo(function ChatRowGroup({ group, hidden = false }) {
  const runsForRow = useChatHookRuns(group.conversationId, group.rows, hidden);
  return (
    <div className="chat-row-group" hidden={hidden} aria-hidden={hidden ? 'true' : undefined}
      data-row-group={group.conversationId}
      style={{ paddingTop: group.above, paddingBottom: group.below, flexShrink: 0 }}>
      {group.rows.map((row) => (row.kind === 'day' ? (
        <ChatDaySeparator key={row.id} label={row.label} />
      ) : (
        <ChatMessageRow
          key={row.id}
          message={row}
          onLoadTaskSteps={hidden ? undefined : group.onLoadTaskSteps}
          hookRuns={runsForRow(row)}
          annotationNumbers={group.annotationNumbers}
          editingAnnotations={row.id === group.editAnnotationTarget?.rowId ? group.editAnnotationTarget.items : null}
          onBeginEditAnnotations={group.onBeginEditAnnotations}
          onEditAnnotation={group.onEditAnnotation}
          onRemoveEditAnnotation={group.onRemoveEditAnnotation}
          onEndEditAnnotations={group.onEndEditAnnotations}
          onPreviewImage={group.onPreviewImage}
          onAnnotationJump={group.onAnnotationJump}
          onToast={group.onToast}
          actionsDisabled={group.actionsDisabled}
          retryPending={Boolean(row.taskId && row.taskId === group.retryPendingTaskId)}
          onFork={row.role === 'agent' && row.status === 'done' && row.messageId ? group.onForkMessage : null}
          onEdit={row.role === 'user' && !row.supersededInput && ['done', 'failed', 'cancelled'].includes(row.status) && (row.editTaskId || row.taskId) === group.lastTaskId ? group.onEditMessage : null}
          skills={group.skills}
          onRetry={row.role === 'agent' && row.status === 'failed' && row.taskId && row.taskId === group.lastTaskId ? group.onRetryTask : null}
        />
      )))}
    </div>
  );
});

export function ChatPanel({
  conversationId,
  ownerId = '',
  approvalDraft = false,
  composerScopeId = conversationId,
  draftProjectSelector = null,
  messages = [],
  // 会话正文还在路上（判据见 AppShell 的 conversationLoading）：整段会话在正中间用一颗
  // Loader 占位，行等正文到了再一次性铺开。
  loading = false,
  petRunState = 'idle',
  petTask = null,
  running = false,
  disabled = false,
  disabledPlaceholder,
  latestTaskId = null,
  taskActionsPending = false,
  retryPendingTaskId = null,
  submitPending = false,
  stopError = '',
  onSend,
  onSteerInput,
  onGoalCommand,
  onStop,
  onSelectFile,
  onClearFile,
  imageDrafts,
  attachment,
  uploading,
  contextUsage,
  activeTaskText,
  providerOptions = [],
  showAddProvider = false,
  onAddProvider,
  agentOptions,
  defaultAgentId,
  agentLoading = false,
  agentError = '',
  onAgentRetry,
  agentLocked = false,
  agentLockedReason = '',
  lockedAgentId = '',
  hasSentMessage = false,
  onAgentChange,
  onToast,
  selectionStorageKey = '',
  draft: draftProp,
  onDraftChange: onDraftChangeProp,
  onRetryTask,
  onForkMessage,
  onEditMessage,
  onLoadTaskSteps,
}) {
  useUiLocale();
  const queueEditorRef = React.useRef(null);
  const followUpTaskId = running ? (petTask?.taskId || petTask?.task_id || petTask?.id || latestTaskId) : null;
  const followUps = useFollowUpQueue(followUpTaskId, onToast, petTask?.eventLog,
    (taskId, input) => onSteerInput(taskId, input, conversationId));
  const latestAgentRow = latestTaskId
    ? messages.findLast((row) => row.role === 'agent' && row.taskId === latestTaskId)
    : null;
  const continuationTaskId = !running && !taskActionsPending && latestAgentRow?.status === 'cancelled'
    ? latestTaskId
    : null;
  const [searchActive, setSearchActive] = React.useState(false);
  const [sendScrollKey, setSendScrollKey] = React.useState(0);
  const [editAnnotationTarget, setEditAnnotationTarget] = React.useState(null);
  const activeEditAnnotationTarget = editAnnotationTarget?.conversationId === conversationId ? editAnnotationTarget : null;
  const editAnnotationTargetRef = React.useRef(activeEditAnnotationTarget);
  editAnnotationTargetRef.current = activeEditAnnotationTarget;
  const selectAnnotationMessages = React.useMemo(() => createAnnotationMessageSelector(), []);
  const annotationMessages = selectAnnotationMessages(messages, conversationId);
  const { items: annotationSnapshots, update: updateAnnotations, storageError } = useAnnotationDraft(conversationId, annotationMessages);
  const annotationDrafts = React.useMemo(() => visibleAnnotationDrafts(annotationSnapshots, annotationMessages), [annotationSnapshots, annotationMessages]);
  // Conversation-scoped: a marker, its composer draft and the sent quote share one number.
  const baseAnnotationNumbers = React.useMemo(() => numberAnnotations(annotationMessages, annotationDrafts), [annotationMessages, annotationDrafts]);
  const annotationNumbers = React.useMemo(() => {
    const target = activeEditAnnotationTarget;
    if (!target) return baseAnnotationNumbers;
    const hasSource = annotationMessages.some((message) => message.id === target.rowId);
    const projected = hasSource
      ? annotationMessages.map((message) => message.id === target.rowId ? { ...message, annotations: target.items } : message)
      : [...annotationMessages, { id: target.rowId, messageId: target.messageId, status: target.status, role: 'user', annotations: target.items }];
    const targetEntry = projected.find((message) => message.id === target.rowId);
    const drafts = annotationDrafts.filter((draft) => !target.originalIds.includes(draft.id));
    if (!targetEntry || !isSubmittedAnnotationMessage(targetEntry)) drafts.push(...target.items);
    return numberAnnotations(projected, drafts);
  }, [activeEditAnnotationTarget, annotationDrafts, annotationMessages, baseAnnotationNumbers]);
  // 会话详情里的日期头：只在消息自身的 created_at 跨天处出现（见 model/day-separators.js）。
  // 只给渲染用——批注、↑ 历史回填、「最后一轮才能重试/编辑」这些判据继续拿原样的 messages。
  const listRows = React.useMemo(() => withDaySeparators(messages), [messages]);
  // 从最新一页打开，向上或向下移动窗口时回收另一端的行。
  // 全量 listRows 继续喂给批注、「最后一轮才能重试/编辑」这些判据，只有渲染被窗口化。
  const [rowWindow, setRowWindow] = React.useState({ firstId: null, count: CHAT_ROW_WINDOW_INITIAL });
  const [keptGroup, setKeptGroup] = React.useState(null);
  const rowWindowMemoryRef = React.useRef(new Map());
  const liveGroupRef = React.useRef(null);
  const rowAnchorRef = React.useRef(null);
  // 已经排队、还没提交的窗口移动方向，0 表示空闲。
  const pendingGrowthRef = React.useRef(0);
  // 切会话：把上一个会话当时渲染的那组行留在原地（hidden）。那一组带着窗口里的 DOM 和
  // 已经解析好的正文，切回来直接复用；否则每次切回都要把整个窗口重新解析一遍。
  // 这是“渲染期调整 state”的标准写法：先读上一轮的组、置空引用，再 setState。
  const leavingGroup = liveGroupRef.current;
  if (leavingGroup && leavingGroup.conversationId !== conversationId) {
    // Queued growth/reading anchors belong to the conversation being left,
    // even when the recalled window equals the last committed rowWindow.
    pendingGrowthRef.current = 0;
    rowAnchorRef.current = null;
    liveGroupRef.current = null;
    rememberRowWindow(rowWindowMemoryRef.current, leavingGroup.conversationId, leavingGroup.count);
    setKeptGroup(leavingGroup);
    setRowWindow({ firstId: null, count: recallRowWindow(rowWindowMemoryRef.current, conversationId) });
  }
  const range = React.useMemo(() => messageWindow(listRows, rowWindow.firstId, rowWindow.count), [listRows, rowWindow]);
  const windowedRows = React.useMemo(() => listRows.slice(range.start, range.end), [listRows, range]);
  const hasEarlierRows = range.start > 0;
  const hasLaterRows = range.end < listRows.length;
  const annotationUiRef = React.useRef(null);
  const scrollNavigationRef = React.useRef(null);
  // 初次布局、锚点校正和流式重排也会产生 scroll 事件，只在用户滚动时预取相邻行。
  const scrollIntentAtRef = React.useRef(-Infinity);
  const navigationIntentAtRef = React.useRef(-Infinity);
  const markScrollIntent = React.useCallback(() => {
    scrollIntentAtRef.current = performance.now();
    navigationIntentAtRef.current = -Infinity;
  }, []);
  const stopFollowingLatest = React.useCallback(() => {
    navigationIntentAtRef.current = performance.now();
    scrollNavigationRef.current?.stopFollowing();
  }, []);
  // 手势意图属于当前会话：切走后不能把上一个会话的时间戳带进新会话的首次布局。
  React.useLayoutEffect(() => {
    scrollIntentAtRef.current = -Infinity;
    navigationIntentAtRef.current = -Infinity;
  }, [conversationId]);
  const mapEntries = React.useMemo(() => conversationMapEntries(messages, chatImagePreviewUrl), [messages]);
  const pendingRevealRef = React.useRef(null);
  // Navigation can target any message. Mount only its neighbours, then locate
  // the exact selection in the committed DOM. Streaming keeps callbacks stable.
  const viewRef = React.useRef(null);
  React.useLayoutEffect(() => { viewRef.current = { listRows, range, conversationId }; });
  const revealMapTurn = React.useCallback((id, action) => {
    const view = viewRef.current;
    const index = view.listRows.findIndex((row) => row.id === id || row.messageId === id || row.annotationSource === id);
    if (index < 0) return;
    stopFollowingLatest();
    rowAnchorRef.current = null;
    pendingGrowthRef.current = 0;
    if (index >= view.range.start && index < view.range.end) {
      action?.();
      return;
    }
    pendingRevealRef.current = { action, conversationId: view.conversationId };
    setRowWindow(windowAround(view.listRows, index));
  }, [stopFollowingLatest]);
  const runAnnotationAction = React.useCallback((item, action) => {
    revealMapTurn(annotationSourceKey(item), () => action(item));
  }, [revealMapTurn]);
  const jumpToAnnotation = React.useCallback((item) => runAnnotationAction(item, (target) => annotationUiRef.current?.jump(target)), [runAnnotationAction]);
  const editAnnotation = React.useCallback((item) => runAnnotationAction(item, (target) => annotationUiRef.current?.edit(target)), [runAnnotationAction]);
  React.useLayoutEffect(() => {
    const pending = pendingRevealRef.current;
    pendingRevealRef.current = null;
    if (pending?.conversationId === conversationId) pending?.action?.();
  }, [rowWindow, conversationId]);
  const saveAnnotation = (item) => {
    const editTarget = activeEditAnnotationTarget;
    const editItem = Boolean(editTarget) && (
      editTarget.items.some((draft) => draft.id === item.id)
        || editTarget.originalIds.includes(item.id)
        || !annotationSnapshots.some((draft) => draft.id === item.id)
    );
    if (editItem) {
      const exists = editTarget.items.some((draft) => draft.id === item.id);
      const next = exists
        ? editTarget.items.map((draft) => draft.id === item.id ? item : draft)
        : [...editTarget.items, item];
      const error = annotationError(next);
      if (error) { onToast?.('warn', error); return false; }
      setEditAnnotationTarget((current) => current && current.conversationId === editTarget.conversationId
        && current.rowId === editTarget.rowId ? { ...current, items: next } : current);
      return true;
    }
    const exists = annotationSnapshots.some((draft) => draft.id === item.id);
    const next = exists ? annotationSnapshots.map((draft) => draft.id === item.id ? item : draft) : [...annotationSnapshots, item];
    const error = annotationError(next);
    // 拒绝就是一次动作失败：走全局 toast（warn），输入框上方不再挂常驻 banner。
    if (error) { onToast?.('warn', error); return false; }
    updateAnnotations((previous) => previous.some((draft) => draft.id === item.id)
      ? previous.map((draft) => draft.id === item.id ? item : draft)
      : [...previous, item]);
    return true;
  };
  const beginEditAnnotations = React.useCallback((message) => {
    const items = Array.isArray(message?.annotations) ? message.annotations.map((item) => ({ ...item })) : [];
    setEditAnnotationTarget({
      conversationId,
      rowId: message.id,
      messageId: message.messageId || null,
      status: message.status || null,
      originalIds: items.map((item) => item.id),
      items,
    });
  }, [conversationId]);
  const removeEditAnnotation = React.useCallback((item) => {
    setEditAnnotationTarget((current) => current && current.conversationId === conversationId
      ? { ...current, items: current.items.filter((draft) => draft.id !== item.id) }
      : current);
  }, [conversationId]);
  const endEditAnnotations = React.useCallback((rowId) => {
    setEditAnnotationTarget((current) => (!rowId || current?.rowId === rowId ? null : current));
  }, []);
  const highlightedAnnotations = React.useMemo(() => {
    const target = activeEditAnnotationTarget;
    if (!target) {
      return [
        ...annotationMessages.filter(isSubmittedAnnotationMessage).flatMap((m) => (m.annotations || [])
          .map((item) => ({ item, index: annotationNumbers.get(item.id), key: `${m.messageId || m.id}:${item.id}` }))),
        ...annotationDrafts.map((item) => ({ item, index: annotationNumbers.get(item.id), key: `draft:${item.id}` })),
      ];
    }
    const hidden = new Set([...target.originalIds, ...target.items.map((item) => item.id)]);
    const entries = [];
    for (const m of annotationMessages.filter(isSubmittedAnnotationMessage)) {
      if (m.id === target.rowId) continue;
      for (const item of m.annotations || []) {
        if (!hidden.has(item.id)) entries.push({ item, index: annotationNumbers.get(item.id), key: `${m.messageId || m.id}:${item.id}` });
      }
    }
    for (const item of annotationDrafts) {
      if (!hidden.has(item.id)) entries.push({ item, index: annotationNumbers.get(item.id), key: `draft:${item.id}` });
    }
    for (const item of target.items) {
      entries.push({ item, index: annotationNumbers.get(item.id), key: `edit:${target.rowId}:${item.id}` });
    }
    return entries;
  }, [activeEditAnnotationTarget, annotationDrafts, annotationMessages, annotationNumbers]);

  // Collect user messages for ArrowUp history navigation (most recent first).
  const userMessageHistory = React.useMemo(() => {
    return messages
      .filter((m) => m.role === 'user' && typeof m.text === 'string' && m.text.trim().length > 0)
      .map((m) => m.text)
      .reverse();
  }, [messages]);

  // run config（provider/model/reasoning）现在由 ChatComposer 持有——它选哪个模型，
  // 重跑和编辑就用哪个，所以这里只记它通报回来的那一份。
  const [composerAgentId, setComposerAgentId] = React.useState('');
  const composerRunConfigRef = React.useRef(null);
  const handleComposerRunConfig = React.useCallback((config) => {
    composerRunConfigRef.current = config;
    const nextAgentId = String(config?.agentId || '');
    setComposerAgentId((previous) => previous === nextAgentId ? previous : nextAgentId);
  }, []);
  // 编辑重发和重试一样按当前输入框的 Agent 发送，所以斜杠面板也取同一份 skill 目录。
  const editSkills = React.useMemo(() => {
    const options = Array.isArray(agentOptions) ? agentOptions : [];
    const selectedAgentId = composerAgentId || lockedAgentId || defaultAgentId || options[0]?.id || '';
    const selectedAgent = options.find((item) => item.id === selectedAgentId);
    return Array.isArray(selectedAgent?.skills) ? selectedAgent.skills : [];
  }, [agentOptions, composerAgentId, lockedAgentId, defaultAgentId]);

  // AppShell's handler factories return fresh functions on each stream batch.
  // Stable row callbacks dispatch to the latest *committed* handlers/config.
  const rowActionRef = React.useRef(null);
  React.useLayoutEffect(() => {
    rowActionRef.current = { onForkMessage, onRetryTask, onEditMessage, onLoadTaskSteps };
  });
  const loadTaskSteps = React.useCallback((id, taskId, signal, traceTaskIds) => (
    rowActionRef.current.onLoadTaskSteps?.(id, taskId, signal, traceTaskIds)
  ), []);
  const stepsHandler = onLoadTaskSteps ? loadTaskSteps : undefined;
  // Fork failures are server rejections (stale history, missing resource), not
  // part of this row's content: surface them as a toast instead of an inline
  // error card under the branch button.
  const forkMessage = React.useCallback(async (message) => {
    try {
      return await rowActionRef.current.onForkMessage?.(message);
    } catch (error) {
      onToast?.('error', String(error?.message || error));
      return true; // Handled: keep perform() from writing an inline error card.
    }
  }, [onToast]);
  // Attempts wait for the current configuration commit, never the source Task's selection.
  const retryMessage = React.useCallback(async (message) => {
    const current = composerRunConfigRef.current;
    if (!current) throw new Error(uiText('Wait for the current provider/model configuration before retrying.'));
    // Capture the originating handler before awaiting. The visible panel can
    // switch conversations while this operation remains owned by the old one.
    const onRetry = rowActionRef.current.onRetryTask;
    return onRetry?.(message.taskId, { ensureSaved: current.ensureSaved, inputId: message.inputId });
  }, []);
  const editMessage = React.useCallback(async (text, message, editPayload) => {
    const current = composerRunConfigRef.current;
    if (!current?.provider || !current.modelId) {
      throw new Error(uiText('Select an available provider and model before resending. Your changes have not been sent.'));
    }
    // Claim the edit in its source runtime before waiting for configuration,
    // just like Retry, so Stop can cancel it and navigation cannot retarget it.
    const onEdit = rowActionRef.current.onEditMessage;
    return onEdit?.(message.editTaskId || message.taskId, text, { ensureSaved: current.ensureSaved, inputId: message.inputId }, editPayload);
  }, []);

  // 批注校验要赶在送出发文之前跑，并把批注快照一起交给 onSend。
  const prepareSubmit = (submittedText) => {
    const commentsError = annotationDrafts.length ? annotationError(annotationDrafts, submittedText) : '';
    if (commentsError) onToast?.('warn', commentsError);
    return { error: commentsError, annotations: annotationDrafts,
      onAccepted: () => {
        const withoutSubmitted = (items) => items.filter((item) => !annotationDrafts.some((sent) => sent.id === item.id));
        const remaining = withoutSubmitted(annotationSnapshots);
        // Goal navigates away immediately; persist before the panel unmounts.
        writeAnnotationDraft(window.localStorage, conversationId, remaining);
        updateAnnotations(withoutSubmitted);
      },
    };
  };

  const [previewImage, setPreviewImage] = React.useState(null);
  const closeImagePreview = React.useCallback(() => setPreviewImage(null), []);
  const openImagePreview = React.useCallback((image) => {
    const src = image?.src || image?.previewUrl || image?.path || '';
    if (!src) return;
    setPreviewImage({
      src,
      title: image?.title || image?.name || image?.path || 'image',
    });
  }, []);

  const listRef = React.useRef(null);
  // 补页是把行插在现有内容上面：先记住最上面那行相对视口的位置，补完把它放回原处，
  // 正在读的字不会往下跳。贴着底部时不记——自动跟随负责钉住最新一条。
  const captureRowAnchor = React.useCallback(() => {
    const element = listRef.current;
    if (!element || element.scrollHeight - element.scrollTop - element.clientHeight <= 4) return;
    const viewportTop = element.getBoundingClientRect().top;
    // 锚点要取「正在读的那一行」，不是整个行组：组顶远在视口上方，钉住它等于钉住滚动
    // 偏移，补页后读到的字会换一批。留在原地的上一会话行组没有布局盒子，自然被跳过。
    const node = [...element.querySelectorAll('.chat-message-row')]
      .find((row) => row.getClientRects().length && row.getBoundingClientRect().bottom > viewportTop + 1);
    if (node) rowAnchorRef.current = { node, offset: node.getBoundingClientRect().top - viewportTop };
  }, []);
  const moveWindow = React.useCallback((direction) => {
    if (pendingGrowthRef.current || (direction < 0 ? !hasEarlierRows : !hasLaterRows)) return;
    pendingGrowthRef.current = direction;
    captureRowAnchor();
    setRowWindow(shiftMessageWindow(listRows, range, direction));
  }, [captureRowAnchor, hasEarlierRows, hasLaterRows, listRows, range]);
  const growEarlierRows = React.useCallback(() => moveWindow(-1), [moveWindow]);
  const showLatest = React.useCallback(() => {
    pendingRevealRef.current = null;
    rowAnchorRef.current = null;
    setRowWindow({ firstId: null, count: CHAT_ROW_WINDOW_INITIAL });
    setSendScrollKey((key) => key + 1);
  }, []);
  React.useLayoutEffect(() => {
    pendingGrowthRef.current = 0;
  }, [rowWindow]);
  React.useLayoutEffect(() => {
    const anchor = rowAnchorRef.current;
    rowAnchorRef.current = null;
    const element = listRef.current;
    if (!anchor || !element || !anchor.node.isConnected || !anchor.node.getClientRects().length) return;
    // A prepend changes which content-visibility:auto rows Chrome lays out.
    // Resolve only the prefix that determines the reading anchor's position;
    // estimates replaced after this correction must not shift it a second time.
    // Keep these boxes through a paint so `auto` remembers their measured sizes.
    const previousVisibility = [];
    for (const row of element.querySelectorAll('.chat-row-group:not([hidden]) .chat-message-row')) {
      previousVisibility.push([row, row.style.contentVisibility]);
      row.style.contentVisibility = 'visible';
      if (row === anchor.node) break;
    }
    const viewportTop = element.getBoundingClientRect().top;
    const delta = (anchor.node.getBoundingClientRect().top - viewportTop) - anchor.offset;
    element.scrollTop += delta;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        for (const [row, visibility] of previousVisibility) row.style.contentVisibility = visibility;
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      for (const [row, visibility] of previousVisibility) row.style.contentVisibility = visibility;
    };
  }, [rowWindow, conversationId]);
  React.useLayoutEffect(() => {
    // Loading 占位不是正文：等真实消息挂载后再测高度，避免等待详情时把窗口补到全量。
    if (loading) return;
    const element = listRef.current;
    // 窗口比视口还矮时继续补：内容撑不满就没有滚动条，“滚到顶补一页”永远触发不了。
    if (element && hasEarlierRows && !hasLaterRows && element.scrollHeight - range.above <= element.clientHeight + CHAT_ROW_WINDOW_TRIGGER_PX) growEarlierRows();
  }, [loading, hasEarlierRows, hasLaterRows, range.above, windowedRows.length, growEarlierRows]);
  const handleListScroll = React.useCallback(() => {
    const element = listRef.current;
    if (!element) return;
    // 会话还在加载：列表里没有一行可读的内容，补页 / 分页都等正文到了再说。
    if (loading) return;
    const now = performance.now();
    const userScrolling = now - scrollIntentAtRef.current < 700;
    const navigating = now - navigationIntentAtRef.current < 2500;
    const top = element.scrollTop - range.above;
    const bottom = element.scrollHeight - element.scrollTop - element.clientHeight - range.below;
    // A rapid fling or rail drag can skip the buffer completely. Seek directly
    // into the estimated space instead of mounting each intervening page.
    if (pendingGrowthRef.current) return;
    // Dragging the scrollbar to the end means the end of the last answer,
    // which may itself span several viewports. Re-enable follow at the tail.
    if (range.below && bottom + range.below <= 2) return showLatest();
    if (top < -element.clientHeight || bottom < -element.clientHeight) {
      const index = top < 0
        ? Math.floor(range.start * element.scrollTop / range.above)
        : range.end + Math.floor((listRows.length - range.end) * -bottom / range.below);
      const target = Math.min(listRows.length - 1, Math.max(0, index));
      const row = listRows[target];
      if (row) revealMapTurn(row.id, () => {
        const group = element.querySelector('.chat-row-group:not([hidden])');
        const offset = target - viewRef.current.range.start;
        if (target === 0) element.scrollTop = 0;
        else group?.children[offset]?.scrollIntoView({ block: 'center', behavior: 'instant' });
      });
      return;
    }
    if (userScrolling && !navigating) {
      if (hasEarlierRows && top <= CHAT_ROW_WINDOW_TRIGGER_PX) return moveWindow(-1);
      if (hasLaterRows && bottom <= CHAT_ROW_WINDOW_TRIGGER_PX) return moveWindow(1);
    }
  }, [hasEarlierRows, hasLaterRows, range, listRows, revealMapTurn, moveWindow, showLatest, loading]);
  React.useEffect(() => {
    const frame = requestAnimationFrame(handleListScroll);
    return () => cancelAnimationFrame(frame);
  }, [handleListScroll, messages, conversationId]);
  const liveGroup = React.useMemo(() => ({
    conversationId,
    onLoadTaskSteps: stepsHandler,
    rows: windowedRows,
    count: rowWindow.count,
    above: range.above,
    below: range.below,
    annotationNumbers,
    actionsDisabled: running || submitPending || taskActionsPending || Boolean(stopError),
    editAnnotationTarget: activeEditAnnotationTarget,
    onBeginEditAnnotations: beginEditAnnotations,
    onEditAnnotation: editAnnotation,
    onRemoveEditAnnotation: removeEditAnnotation,
    onEndEditAnnotations: endEditAnnotations,
    lastTaskId: messages.findLast((row) => row.taskId)?.taskId || latestTaskId || null,
    retryPendingTaskId,
    onForkMessage: forkMessage,
    onRetryTask: retryMessage,
    onEditMessage: editMessage,
    skills: editSkills,
    onPreviewImage: openImagePreview,
    onAnnotationJump: jumpToAnnotation,
    onToast,
  }), [stepsHandler, conversationId, windowedRows, rowWindow, range, annotationNumbers, activeEditAnnotationTarget, beginEditAnnotations, editAnnotation, removeEditAnnotation, endEditAnnotations, running, submitPending, latestTaskId, taskActionsPending, retryPendingTaskId, stopError, messages, forkMessage, retryMessage, editMessage, editSkills, openImagePreview, jumpToAnnotation, onToast]);
  // 下一次会话切换时，这一份就是被留在原地的那个分组。
  liveGroupRef.current = liveGroup;
  const composerInputRef = React.useRef(null);
  // 保存批注后把光标交回输入框：FloatingFocusManager 的 returnFocus 只在“焦点没被
  // 移走”时才还原，所以先同步聚焦一次，下一帧再兜一次，避免被它抢回去。
  const focusComposerInput = React.useCallback(() => {
    if (editAnnotationTargetRef.current) {
      const editor = document.querySelector('.chat-row-group:not([hidden]) .aui-edit-message textarea');
      if (editor) { editor.focus(); return; }
    }
    composerInputRef.current?.focusAtEnd?.();
    requestAnimationFrame(() => composerInputRef.current?.focusAtEnd?.());
  }, []);

  return (
    <section className={`chat-workspace${!loading && messages.length === 0 ? ' is-empty' : ''}`} aria-label={uiText("Chat")}>
      <ChildPanelHost conversationId={conversationId} messages={messages}>
      <div className="chat-message-region">
        <HistoryLoadIndicator key={`history:${conversationId || 'draft'}`} scrollRef={listRef}
          resetKey={conversationId} enabled={!loading && messages.length > 0}
          onRefresh={async () => {
            const element = listRef.current;
            // A wheel gesture may already have moved the window before release.
            if (!element || element.scrollTop > 1) return;
            if (hasEarlierRows) return growEarlierRows();
          }} />
        {/* key 在本层兄弟之间必须唯一：搜索面板和导轨都按会话重置，但同一个
            会话 id 会撞成同一个 key，React 的 key 映射会漏删旧节点——切换会话后
            搜索面板会留下一个没有事件处理器的僵尸 DOM（看着开着，却点不动、打不了字）。 */}
        <ConversationSearch key={`search:${conversationId || 'draft'}`} scrollRef={listRef} onSearchChange={setSearchActive}
          messages={messages} onReveal={revealMapTurn} loading={loading} />
        {/* 导轨的跳转/拖拽是显式导航：先让「跟随最新」松手，否则它会和轨道抢 scrollTop。 */}
        {!loading && <ConversationMap key={`map:${conversationId || 'draft'}`} scrollRef={listRef} entries={mapEntries}
          onNavigate={stopFollowingLatest} onReveal={revealMapTurn} />}
        <div ref={listRef} className="chat-message-list" onScroll={handleListScroll}
          onPointerDown={(event) => { if (event.target === event.currentTarget) markScrollIntent(); }}
          onWheel={markScrollIntent} onTouchMove={markScrollIntent} onKeyDown={markScrollIntent}>
          {!loading && hasEarlierRows ? (
            <div className="chat-earlier-rows" role="status">
              <span>{uiText("Earlier messages load as you scroll up.")}</span>
              <button type="button" onClick={growEarlierRows}>{uiText("Load earlier messages")}</button>
            </div>
          ) : null}
          {keptGroup ? <ChatRowGroup key={keptGroup.conversationId} group={keptGroup} hidden /> : null}
          {loading ? (
            <div className="chat-conversation-loading" role="status">
              <LoadingState label={uiText("Loading conversation…")} />
            </div>
          ) : messages.length === 0 ? (
            <div className="chat-empty">
              <h1 className="chat-empty-heading"><img src={welcomeSlogan} alt="Your ideas. My execution." /></h1>
            </div>
          ) : <ChatRowGroup key={liveGroup.conversationId} group={liveGroup} />}
          <ApprovalInline conversationId={conversationId} />
        </div>
        {!loading && messages.length > 0 ? (
          <ScrollToBottomButton ref={scrollNavigationRef} scrollRef={listRef} autoFollow={!searchActive && !hasLaterRows}
            onLatest={showLatest} hasLaterRows={hasLaterRows} resetKey={`${conversationId || ''}:${sendScrollKey}`} />
        ) : null}
      </div>
      {draftProjectSelector}
      {running && followUps.queued.length > 0 && <MessageQueue
        queued={followUps.queued} onCancel={followUps.remove} onSteer={followUps.steer}
        onEdit={(id) => {
          const restore = queueEditorRef.current;
          if (!restore) return;
          followUps.edit(id, ({ text, images, annotations }) => {
            restore({ text, images: images.map(image => ({
              ...image, id: crypto.randomUUID(), imageId: image.image_id || image.imageId,
              previewUrl: image.file ? URL.createObjectURL(image.file) : chatImagePreviewUrl({ ...image, previewUrl: null }, conversationId),
              uploading: false,
            })) });
            if (annotations.length) updateAnnotations(previous => [...previous,
              ...annotations.filter(item => !previous.some(existing => existing.id === item.id))]);
          });
        }} />}
      <ChatComposer
        queuedMessageCount={running ? followUps.queued.length : 0}
        conversationId={conversationId}
        ownerId={ownerId}
        approvalDraft={approvalDraft}
        scopeId={composerScopeId}
        inputRef={composerInputRef}
        draft={draftProp}
        onDraftChange={onDraftChangeProp}
        onSend={onSend}
        queueEditorRef={queueEditorRef}
        onFollowUp={followUps.begin}
        onGoalCommand={onGoalCommand}
        onToast={onToast}
        onStop={onStop}
        onSent={showLatest}
        continuationTaskId={continuationTaskId}
        activeTaskText={activeTaskText}
        petRunState={petRunState}
        petActivityState={petActivityFromMessages(messages, petTask?.taskId || petTask?.task_id || petTask?.id, petRunState)}
        petTask={petTask}
        petProjectObstacle={Boolean(draftProjectSelector)}
        running={running}
        disabled={disabled}
        disabledPlaceholder={disabledPlaceholder}
        submitPending={submitPending}
        stopError={stopError}
        prepareSubmit={prepareSubmit}
        pendingCommentCount={annotationDrafts.length}
        beforeInput={<>
          {annotationDrafts.length > 0 && <div className="haish-annotation-drafts" aria-label={uiText("Comment drafts")}>
            {annotationDrafts.map((item) => <QuoteBlock key={item.id} item={item} index={annotationNumbers.get(item.id)} preview
              onJump={jumpToAnnotation} onEdit={editAnnotation}
              onRemove={() => updateAnnotations((previous) => previous.filter((draft) => draft.id !== item.id))} />)}
          </div>}
          {storageError && <p className="haish-annotation-notice" role="status">{storageError}</p>}
        </>}
        attachment={attachment}
        uploading={uploading}
        onSelectFile={onSelectFile}
        onClearFile={onClearFile}
        imageStore={imageDrafts}
        onPreviewImage={openImagePreview}
        history={userMessageHistory}
        providerOptions={providerOptions}
        onAddProvider={!loading && messages.length === 0 && showAddProvider ? onAddProvider : undefined}
        agentOptions={agentOptions}
        defaultAgentId={defaultAgentId}
        agentLoading={agentLoading}
        agentError={agentError}
        onAgentRetry={onAgentRetry}
        agentLocked={agentLocked}
        agentLockedReason={agentLockedReason}
        lockedAgentId={lockedAgentId}
        hasSentMessage={hasSentMessage}
        onAgentChange={onAgentChange}
        selectionStorageKey={selectionStorageKey}
        onRunConfigChange={handleComposerRunConfig}
        contextUsage={contextUsage}
      />
      </ChildPanelHost>
      <MessageAnnotations key={conversationId || 'draft'} ref={annotationUiRef} onNavigate={stopFollowingLatest} listRef={listRef}
        items={highlightedAnnotations} drafts={activeEditAnnotationTarget ? activeEditAnnotationTarget.items : annotationDrafts} onSave={saveAnnotation} onSaved={focusComposerInput} onError={(message) => { if (message) onToast?.('warn', message); }} />
      <ImagePreviewOverlay image={previewImage} onClose={closeImagePreview} />
    </section>
  );
}
