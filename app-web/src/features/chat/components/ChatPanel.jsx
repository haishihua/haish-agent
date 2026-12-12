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
import { annotationError, createAnnotationMessageSelector, isSubmittedAnnotationMessage, numberAnnotations, visibleAnnotationDrafts, writeAnnotationDraft } from '../model/message-annotations.js';
import { ApprovalInline } from '../../approvals/components/ApprovalOverlay.jsx';
import { ChatMessageRow } from './ChatMessageRow.jsx';
import { useChatHookRuns } from '../../hooks/useHookRuns.js';
import { ImagePreviewOverlay } from '../../../shared/ui/ImagePreviewOverlay.jsx';
import { ChatDaySeparator } from './DaySeparator.jsx';
import { withDaySeparators } from '../model/day-separators.js';
import { CHAT_ROW_WINDOW_INITIAL, CHAT_ROW_WINDOW_TRIGGER_PX, growRowWindow, recallRowWindow, rememberRowWindow, rowWindowCovering, shouldGrowRowWindow, visiblePendingTaskIdsIn, windowRows } from '../model/chat-row-window.js';
import { ScrollToBottomButton } from '../../../shared/ui/ScrollToBottomButton.jsx';
import { LoadingState } from '../../../shared/ui/agent-elements/LoadingState.jsx';
import { MessageQueue } from '../../../shared/ui/agent-elements/MessageQueue.jsx';
import { useFollowUpQueue } from '../hooks/useFollowUpQueue.js';
import { ChatComposer } from './ChatComposer.jsx';
import { petActivityFromMessages } from '../../../core/pet-state.js';
// 回拉执行记录的对象是「视口里那些还没补水的行」，不再按 scrollTop 阈值预取：
// 用距离触发的分页会把最新一页当成下一批，见 model/chat-row-window.js。
// 跳转落点要能居中：窗口若刚好只盖住目标行，它永远贴在顶部，scrollTop 只能是 0。
// 一次多带几行上文，目标才有可滚动的上方空间；目标很靠上时窗口仍会盖到会话开头，
// 但这只发生在一次显式跳转，不会随滚动反复扩窗。
const MAP_JUMP_CONTEXT_ROWS = 8;

// 一个会话的行组。rows 是某一刻的“活”快照（连批注编号、禁用态、回调一起），整组渲染成
// 一个 flex 列。离开的会话那一组会带着 hidden 留在原地——同一个组件、同一个 key，
// React 按 key 复用 fiber 与 DOM，切回来不再重新解析一遍窗口里的正文（见 keptGroup）。
// 隐藏时用 aria-hidden 把自己从“在会话里查找”的正文扫描里排除。
const ChatRowGroup = React.memo(function ChatRowGroup({ group, hidden = false }) {
  const runsForRow = useChatHookRuns(group.conversationId, group.rows, hidden);
  return (
    <div className="chat-row-group" hidden={hidden} aria-hidden={hidden ? 'true' : undefined}
      data-row-group={group.conversationId}>
      {group.rows.map((row) => (row.kind === 'day' ? (
        <ChatDaySeparator key={row.id} label={row.label} />
      ) : (
        <ChatMessageRow
          key={row.id}
          message={row}
          onLoadEarlierSteps={group.onLoadEarlierTasks}
          hookRuns={runsForRow(row)}
          annotationNumbers={group.annotationNumbers}
          onPreviewImage={group.onPreviewImage}
          onAnnotationJump={group.onAnnotationJump}
          actionsDisabled={group.actionsDisabled}
          retryPending={Boolean(row.taskId && row.taskId === group.retryPendingTaskId)}
          onFork={row.role === 'agent' && row.status === 'done' && row.messageId ? group.onForkMessage : null}
          onEdit={row.role === 'user' && !row.supersededInput && ['done', 'failed', 'cancelled'].includes(row.status) && row.taskId === group.lastTaskId ? group.onEditMessage : null}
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
  onLoadEarlierTasks,
  earlierTaskRuntimesPending = false,
  earlierTaskRuntimeIds,
}) {
  useUiLocale();
  const followUpTaskId = running ? (petTask?.taskId || petTask?.task_id || petTask?.id || latestTaskId) : null;
  const followUps = useFollowUpQueue(followUpTaskId, onToast, petTask?.eventLog);
  const [searchActive, setSearchActive] = React.useState(false);
  const [searchExpandedConversation, setSearchExpandedConversation] = React.useState(null);
  const searchExpanded = searchExpandedConversation === conversationId;
  const searchContextRef = React.useRef(null);
  const handleSearchChange = React.useCallback((active) => {
    const context = searchContextRef.current;
    if (context && (active || context.expanded)) {
      // Keep the searched history mounted after clearing/closing. Shrinking
      // back to the tail would remove the message the reader just found.
      setRowWindow((count) => Math.max(count, context.rowCount));
      if (active) setSearchExpandedConversation(context.conversationId);
    }
    setSearchActive(active);
  }, []);
  const [sendScrollKey, setSendScrollKey] = React.useState(0);
  const selectAnnotationMessages = React.useMemo(() => createAnnotationMessageSelector(), []);
  const annotationMessages = selectAnnotationMessages(messages, conversationId);
  const { items: annotationSnapshots, update: updateAnnotations, storageError } = useAnnotationDraft(conversationId, annotationMessages);
  const annotationDrafts = React.useMemo(() => visibleAnnotationDrafts(annotationSnapshots, annotationMessages), [annotationSnapshots, annotationMessages]);
  // Conversation-scoped: a marker, its composer draft and the sent quote share one number.
  const annotationNumbers = React.useMemo(() => numberAnnotations(annotationMessages, annotationDrafts), [annotationMessages, annotationDrafts]);
  // 会话详情里的日期头：只在消息自身的 created_at 跨天处出现（见 model/day-separators.js）。
  // 只给渲染用——批注、↑ 历史回填、「最后一轮才能重试/编辑」这些判据继续拿原样的 messages。
  const listRows = React.useMemo(() => withDaySeparators(messages), [messages]);
  // 首屏只渲染最近 N 行，向上滚到接近顶部再按页补（见 model/chat-row-window.js）。
  // 全量 listRows 继续喂给批注、「最后一轮才能重试/编辑」这些判据，只有渲染被窗口化。
  const [rowWindow, setRowWindow] = React.useState(CHAT_ROW_WINDOW_INITIAL);
  const [keptGroup, setKeptGroup] = React.useState(null);
  const rowWindowMemoryRef = React.useRef(new Map());
  const liveGroupRef = React.useRef(null);
  const rowAnchorRef = React.useRef(null);
  // 已经排队、还没提交的那一页的目标行数（见 growEarlierRows）。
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
    setRowWindow(recallRowWindow(rowWindowMemoryRef.current, conversationId));
  }
  // 搜索要看到全部正文，窗口在这一刻让位（和窗口化之前一致：搜索不丢历史）。
  const windowedRows = React.useMemo(
    () => (searchActive ? listRows : windowRows(listRows, rowWindow)),
    [listRows, rowWindow, searchActive],
  );
  React.useLayoutEffect(() => {
    searchContextRef.current = { conversationId, rowCount: listRows.length, expanded: searchExpanded };
  }, [conversationId, listRows.length, searchExpanded]);
  // Keep measured history visible after search; restoring content-visibility
  // estimates here would shift the reader even though all rows are retained.
  const retainSearchLayout = searchActive || searchExpanded;
  const hasEarlierRows = !searchActive && windowedRows.length < listRows.length;
  const annotationUiRef = React.useRef(null);
  const scrollNavigationRef = React.useRef(null);
  // 分页只跟着「人真的在往上翻」走：初次布局、补页后的锚点校正、流式重排都会
  // 产生 scroll 事件，不能把它们当成用户已经翻到历史顶部。
  const scrollIntentAtRef = React.useRef(-Infinity);
  const navigationIntentAtRef = React.useRef(-Infinity);
  const markScrollIntent = React.useCallback(() => { scrollIntentAtRef.current = performance.now(); }, []);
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
  const revealMapTurn = React.useCallback((id) => {
    stopFollowingLatest();
    const index = listRows.findIndex((row) => String(row.id) === id);
    if (index < 0) return;
    rowAnchorRef.current = null;
    pendingGrowthRef.current = 0;
    const cover = Math.max(0, index - MAP_JUMP_CONTEXT_ROWS);
    setRowWindow((count) => Math.max(count, rowWindowCovering(cover, listRows.length)));
  }, [listRows, stopFollowingLatest]);
  // 批注列表拿的是全量批注，但被引用正文所在的行可能落在窗口外（窗口只盖尾部）。
  // 跳转/编辑都要在 DOM 里找到那段原文，所以先把窗口一次补到盖住目标行，提交后再跳；
  // 窗口化之前所有行都在，不存在这一步。
  const pendingAnnotationRef = React.useRef(null);
  const runAnnotationAction = React.useCallback((item, action) => {
    // Release follow before expanding the row window, not after its resize.
    stopFollowingLatest();
    const sourceId = item?.source_message_id;
    const index = listRows.findIndex((row) => row.messageId === sourceId || row.id === sourceId);
    const needed = index >= 0 ? rowWindowCovering(index, listRows.length) : 0;
    if (needed > rowWindow) {
      pendingAnnotationRef.current = () => action(item);
      setRowWindow(needed);
      return;
    }
    action(item);
  }, [listRows, rowWindow, stopFollowingLatest]);
  const jumpToAnnotation = React.useCallback((item) => runAnnotationAction(item, (target) => annotationUiRef.current?.jump(target)), [runAnnotationAction]);
  const editAnnotation = React.useCallback((item) => runAnnotationAction(item, (target) => annotationUiRef.current?.edit(target)), [runAnnotationAction]);
  React.useLayoutEffect(() => {
    const pending = pendingAnnotationRef.current;
    if (!pending) return;
    pendingAnnotationRef.current = null;
    pending();
  }, [rowWindow]);
  const saveAnnotation = (item) => {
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
  const highlightedAnnotations = React.useMemo(() => [
    ...annotationMessages.filter(isSubmittedAnnotationMessage).flatMap((m) => (m.annotations || [])
      .map((item) => ({ item, index: annotationNumbers.get(item.id), key: `${m.messageId || m.id}:${item.id}` }))),
    ...annotationDrafts.map((item) => ({ item, index: annotationNumbers.get(item.id), key: `draft:${item.id}` })),
  ], [annotationMessages, annotationDrafts, annotationNumbers]);

  // Collect user messages for ArrowUp history navigation (most recent first).
  const userMessageHistory = React.useMemo(() => {
    return messages
      .filter((m) => m.role === 'user' && typeof m.text === 'string' && m.text.trim().length > 0)
      .map((m) => m.text)
      .reverse();
  }, [messages]);

  // run config（provider/model/reasoning）现在由 ChatComposer 持有——它选哪个模型，
  // 重跑和编辑就用哪个，所以这里只记它通报回来的那一份。
  const composerRunConfigRef = React.useRef(null);
  const handleComposerRunConfig = React.useCallback((config) => {
    composerRunConfigRef.current = config;
  }, []);

  // AppShell's handler factories return fresh functions on each stream batch.
  // Stable row callbacks dispatch to the latest *committed* handlers/config.
  const rowActionRef = React.useRef(null);
  React.useLayoutEffect(() => {
    rowActionRef.current = { onForkMessage, onRetryTask, onEditMessage };
  });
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
    return onRetry?.(message.taskId, { ensureSaved: current.ensureSaved });
  }, []);
  const editMessage = React.useCallback(async (text, message) => {
    const current = composerRunConfigRef.current;
    if (!current?.provider || !current.modelId) {
      throw new Error(uiText('Select an available provider and model before resending. Your changes have not been sent.'));
    }
    // Claim the edit in its source runtime before waiting for configuration,
    // just like Retry, so Stop can cancel it and navigation cannot retarget it.
    const onEdit = rowActionRef.current.onEditMessage;
    return onEdit?.(message.taskId, text, { ensureSaved: current.ensureSaved });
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
  const growEarlierRows = React.useCallback(() => {
    // 一次滚动可能连发好几个事件（上一页还没提交）：只放一页在路上，其余等提交后再说。
    if (pendingGrowthRef.current) return;
    const target = growRowWindow(rowWindow, listRows.length);
    if (target <= rowWindow) return;
    pendingGrowthRef.current = target;
    captureRowAnchor();
    setRowWindow(target);
  }, [captureRowAnchor, listRows.length, rowWindow]);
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
    if (element && hasEarlierRows && element.scrollHeight <= element.clientHeight + CHAT_ROW_WINDOW_TRIGGER_PX) growEarlierRows();
  }, [loading, hasEarlierRows, windowedRows.length, growEarlierRows]);
  // Completion is not progress: a restore can legitimately return no records
  // (e.g. its activation/ownership guard changed). Only a different pending
  // page may auto-load again, never the loading flag toggling back to false.
  // The shell supplies authoritative ids, including turns outside the DOM.
  const earlierTasksPageKey = React.useMemo(
    () => JSON.stringify(earlierTaskRuntimeIds
      ?? messages.filter((message) => message.traceHydrated === false).map((message) => message.taskId || message.id)),
    [earlierTaskRuntimeIds, messages],
  );
  const [earlierTasksState, setEarlierTasksState] = React.useState(null);
  const earlierTasksLoadRef = React.useRef(null);
  const earlierTasksContextRef = React.useRef(null);
  // 失败重试要重试同一批行：点按钮时视口可能已经不在原处了。
  const earlierTasksRequestedRef = React.useRef([]);
  // 行 id → taskId：视口里的待补水行靠它换成要回拉的任务。
  const taskIdByRowIdRef = React.useRef(new Map());
  React.useLayoutEffect(() => {
    taskIdByRowIdRef.current = new Map(messages.map((message) => [String(message.id), message.taskId || '']));
  }, [messages]);
  React.useLayoutEffect(() => {
    if (earlierTasksContextRef.current?.conversationId !== conversationId) {
      earlierTasksLoadRef.current = null;
      earlierTasksRequestedRef.current = [];
      setEarlierTasksState(null);
    }
    earlierTasksContextRef.current = { conversationId, onLoadEarlierTasks, pageKey: earlierTasksPageKey, pending: earlierTaskRuntimesPending };
  }, [conversationId, onLoadEarlierTasks, earlierTasksPageKey, earlierTaskRuntimesPending]);
  const earlierTaskRuntimesLoading = earlierTasksState?.conversationId === conversationId && earlierTasksState?.loading;
  const earlierTasksError = earlierTasksState?.conversationId === conversationId ? earlierTasksState?.error : '';
  const earlierTasksPageSettled = earlierTasksState?.conversationId === conversationId
    && earlierTasksState?.pageKey === earlierTasksPageKey && !earlierTaskRuntimesLoading && !earlierTasksError;
  const earlierTasksPending = earlierTaskRuntimesPending && !earlierTasksPageSettled;
  // 补页是自己触发的（视口里有待补水行就补），读者不需要做任何动作，所以顶部不再挂
  // “Scroll up to load earlier steps / Loading earlier steps…” 这类文案：它会在一个
  // 初始化后一直挂着（尤其搜索时），并且每补一批就插入/移走一条 28px 的 pill，反而把
  // 内容顶得来回跳。只有真的失败时才给一条带重试按钮的状态。
  // 加载中的状态改由列表的 aria-busy 暴露（读屏和回归夹具都用它）。
  const showEarlierTasksError = Boolean(earlierTasksError) && !loading && messages.length > 0;
  const loadEarlierTasks = React.useCallback(async (requestedTaskIds = []) => {
    const context = earlierTasksContextRef.current;
    const previous = earlierTasksLoadRef.current;
    if (!context?.onLoadEarlierTasks || !context.pending) return;
    // 请求的对象是「视口里那几行还没补水的任务」，不是「最新的待补水页」。
    // 在会话顶部时最新的一页全在视口下方：以前按队列从头往后翻，看得见的行一直
    // 不会被补水，于是一个手势之后整条历史被一页页翻完（“一直转圈、页面抽搐”）。
    const taskIds = requestedTaskIds.filter(Boolean);
    if (taskIds.length) earlierTasksRequestedRef.current = taskIds;
    const pageKey = context.pageKey;
    const sliceKey = taskIds.length ? `ids:${taskIds.join('|')}` : `page:${pageKey}`;
    if (previous?.conversationId === context.conversationId
      && (previous.loading || (previous.sliceKey === sliceKey && !previous.error))) return;
    const request = { conversationId: context.conversationId, pageKey, sliceKey, taskIds, loading: true, error: '' };
    earlierTasksLoadRef.current = request;
    setEarlierTasksState(request);
    let error = '';
    try {
      await context.onLoadEarlierTasks(context.conversationId, taskIds);
    } catch {
      error = uiText('Could not load earlier steps.');
    } finally {
      // A slow request from a previous conversation must not clear a newer one.
      if (earlierTasksLoadRef.current === request) {
        const settled = { ...request, loading: false, error };
        earlierTasksLoadRef.current = settled;
        setEarlierTasksState(settled);
      }
    }
  }, []);
  const handleListScroll = React.useCallback(() => {
    const element = listRef.current;
    if (!element) return;
    // 会话还在加载：列表里没有一行可读的内容，补页 / 分页都等正文到了再说。
    if (loading) return;
    const now = performance.now();
    const userScrolling = now - scrollIntentAtRef.current < 700;
    const navigating = now - navigationIntentAtRef.current < 2500;
    // 行窗口：滚到接近列表顶先补一页行，再谈执行记录分页。地图跳转自己已经把
    // 窗口补到目标行了，跳转落点校正期间再补页只会把落点推走。
    if (hasEarlierRows && !navigating && shouldGrowRowWindow(element.scrollTop, CHAT_ROW_WINDOW_TRIGGER_PX)) {
      if (userScrolling || searchActive) growEarlierRows();
    }
    if (!earlierTasksPending || earlierTaskRuntimesLoading || earlierTasksError) return;
    const viewport = element.getBoundingClientRect();
    // 留在原地的上一会话行组是 display:none：它的 [data-trace-pending] 不算可见，
    // 否则会把别的会话的执行记录拉进来。
    const visiblePendingTaskIds = visiblePendingTaskIdsIn(element, viewport, taskIdByRowIdRef.current);
    // 只有「视口里有还没补水的行」才回拉：补的就是读者正在看的那几行。
    // （搜索也不再拿最新一页去扫队列，见 model/chat-row-window.js 的说明。）
    if (!visiblePendingTaskIds.length) return;
    loadEarlierTasks(visiblePendingTaskIds);
  }, [hasEarlierRows, growEarlierRows, earlierTasksPending, earlierTaskRuntimesLoading, earlierTasksError, searchActive, loadEarlierTasks, loading]);
  React.useEffect(() => {
    // Re-check after each render, even if row count/scrollTop did not change: the
    // loader below only fires for rows that are actually in the viewport, so the
    // first layout pass at scrollTop 0 cannot page anything that is not on screen.
    const frame = requestAnimationFrame(handleListScroll);
    return () => cancelAnimationFrame(frame);
  }, [handleListScroll, messages, conversationId]);
  const liveGroup = React.useMemo(() => ({
    conversationId,
    rows: windowedRows,
    count: rowWindow,
    annotationNumbers,
    actionsDisabled: running || submitPending || taskActionsPending || Boolean(stopError),
    lastTaskId: latestTaskId || messages.at(-1)?.taskId,
    retryPendingTaskId,
    onForkMessage: forkMessage,
    onRetryTask: retryMessage,
    onEditMessage: editMessage,
    onPreviewImage: openImagePreview,
    onAnnotationJump: jumpToAnnotation,
  }), [conversationId, windowedRows, rowWindow, annotationNumbers, running, submitPending, latestTaskId, taskActionsPending, retryPendingTaskId, stopError, messages, forkMessage, retryMessage, editMessage, openImagePreview, jumpToAnnotation]);
  // 下一次会话切换时，这一份就是被留在原地的那个分组。
  liveGroupRef.current = liveGroup;
  const composerInputRef = React.useRef(null);
  // 保存批注后把光标交回输入框：FloatingFocusManager 的 returnFocus 只在“焦点没被
  // 移走”时才还原，所以先同步聚焦一次，下一帧再兜一次，避免被它抢回去。
  const focusComposerInput = React.useCallback(() => {
    composerInputRef.current?.focusAtEnd?.();
    requestAnimationFrame(() => composerInputRef.current?.focusAtEnd?.());
  }, []);

  return (
    <section className={`chat-workspace${!loading && messages.length === 0 ? ' is-empty' : ''}`} aria-label={uiText("Chat")}>
      <div className="chat-message-region">
        <HistoryLoadIndicator key={`history:${conversationId || 'draft'}`} scrollRef={listRef}
          resetKey={conversationId} enabled={!loading && messages.length > 0}
          onRefresh={async () => {
            if (hasEarlierRows) growEarlierRows();
            const element = listRef.current;
            if (!element) return;
            const ids = visiblePendingTaskIdsIn(element, element.getBoundingClientRect(), taskIdByRowIdRef.current);
            if (ids.length) await loadEarlierTasks(ids);
          }} />
        {/* key 在本层兄弟之间必须唯一：搜索面板和导轨都按会话重置，但同一个
            会话 id 会撞成同一个 key，React 的 key 映射会漏删旧节点——切换会话后
            搜索面板会留下一个没有事件处理器的僵尸 DOM（看着开着，却点不动、打不了字）。 */}
        <ConversationSearch key={`search:${conversationId || 'draft'}`} scrollRef={listRef} onSearchChange={handleSearchChange}
          loading={Boolean(earlierTaskRuntimesLoading)} />
        {/* 导轨的跳转/拖拽是显式导航：先让「跟随最新」松手，否则它会和轨道抢 scrollTop。 */}
        {!loading && <ConversationMap key={`map:${conversationId || 'draft'}`} scrollRef={listRef} entries={mapEntries}
          onNavigate={stopFollowingLatest} onReveal={revealMapTurn} />}
        <div ref={listRef} className={`chat-message-list${retainSearchLayout ? ' is-searching' : ''}`} onScroll={handleListScroll}
          aria-busy={earlierTaskRuntimesLoading ? 'true' : undefined}
          onWheel={markScrollIntent} onTouchMove={markScrollIntent} onKeyDown={markScrollIntent}>
          {showEarlierTasksError ? (
            <div className="chat-earlier-tasks" role="status">
              {earlierTasksError} <button type="button" onClick={() => loadEarlierTasks(earlierTasksRequestedRef.current)}>{uiText("Retry loading steps")}</button>
            </div>
          ) : null}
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
          <ScrollToBottomButton ref={scrollNavigationRef} scrollRef={listRef} autoFollow={!searchActive} resetKey={`${conversationId || ''}:${sendScrollKey}`} />
        ) : null}
      </div>
      {draftProjectSelector}
      {running && followUps.queued.length > 0 && <MessageQueue
        queued={followUps.queued} onCancel={followUps.remove} onSteer={followUps.steer} />}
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
        onFollowUp={followUps.begin}
        onGoalCommand={onGoalCommand}
        onToast={onToast}
        onStop={onStop}
        onSent={() => setSendScrollKey((value) => value + 1)}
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
      <MessageAnnotations key={conversationId || 'draft'} ref={annotationUiRef} onNavigate={stopFollowingLatest} listRef={listRef}
        items={highlightedAnnotations} drafts={annotationDrafts} onSave={saveAnnotation} onSaved={focusComposerInput} onError={(message) => { if (message) onToast?.('warn', message); }} />
      <ImagePreviewOverlay image={previewImage} onClose={closeImagePreview} />
    </section>
  );
}
