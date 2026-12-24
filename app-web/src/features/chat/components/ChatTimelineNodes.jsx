import { translate as remainingUiText, useLocale as useRemainingUiLocale } from '../../../shared/lib/locale.js';
import { contextCompactionText } from '../../../core/progress-text.js';
import React from 'react';
import { formatElapsedDuration } from '../../../shared/lib/message-format.js';
import { AgentAvatar, roleAvatars } from '../../../shared/ui/AgentAvatar.jsx';
import { Brain, LoaderCircle, Sparkles, Timer } from 'lucide-react';
import { TerminalDetail, DiffDetail } from '../../../shared/ui/agent-elements/ToolDetails.jsx';
import { ToolCall, ToolStatus, isActiveToolStatus } from '../../../shared/ui/agent-elements/ToolCall.jsx';
import { AgentRuns, AgentRunRow } from '../../../shared/ui/agent-elements/AgentRuns';
import { toAgentRun } from '../model/agent-runs.js';
import { ToolTimeline } from '../../../shared/ui/agent-elements/ToolTimeline.jsx';
import { WebSearch } from '../../../shared/ui/agent-elements/WebSearch.jsx';
import { CheckpointHistory } from '../../../shared/ui/agent-elements/CheckpointHistory.jsx';
import { BackgroundSessions } from './BackgroundSessions.jsx';
import { ActivityOrb } from './ActivityOrb.jsx';
import { AppIcon } from '../../../shared/ui/AppIcon.jsx';
import { Markdown } from '../../../shared/ui/Markdown.jsx';
import { chatImagePreviewUrl } from '../../../shared/api/chat-image.js';
import { IncrementalText } from '../../../shared/ui/IncrementalText.jsx';
import { AskUserInlineForm } from './AskUserInlineForm.jsx';
import { BrowserToolDetail } from './BrowserToolDetail.jsx';
import { VisionToolDetail } from './VisionToolDetail.jsx';
import { ImageGenerateToolDetail } from './ImageGenerateToolDetail.jsx';
import { toolCardHeading } from '../../../core/tool-presentation.js';
import { THINKING_PREVIEW_TAIL_CHARS, thinkingSummaryPreview } from '../../../core/thinking-preview.js';
import { liveThinkingPendingText, subscribeLiveThinking } from '../../../core/live-thinking.js';
import { selectActiveAskUserItemId } from '../model/pending-user-input.js';
import { CATEGORY_ICON_CLASS } from '../../../core/run-catalog.js';
import { normalizeToolName, TOOL_AWAITS_USER_NAMES } from '../../../core/tool-names.js';
import {
  RuntimeApprovalCard,
  ToolApprovalCard,
  useRuntimeRequests,
  useToolApprovalRequests,
} from '../../approvals/components/ApprovalOverlay.jsx';
// 选择逻辑住在 model 里，直接从原始位置取——不经组件文件转发，
// 否则「谁拥有这段规则」又变得要看两处。
import { selectRuntimeRequest } from '../../approvals/model/approval-presentation.js';
import { placeToolApprovals } from '../model/approval-placement.js';
import { approvalStore } from '../../../core/approval-store.js';
import { buildSubAgentTimelineItems, buildToolView } from '../model/tool-view.js';
import { isAgentDispatch, resolveAgentActivity } from '../../../core/tool-grouping.js';
import { useConversationWaitState } from '../../conversations/hooks/useConversationRunState.js';
import { OpenChildPanel, resolveToolIconClass, ToolApprovalsContext } from './nodes/shared.js';
import { ChatJsonBlock, ChatJsonPair } from './nodes/JsonTraceNode.jsx';
import { UserMessageBody } from './UserMessageBody.jsx';
import { ChatTodoPanel } from './nodes/TodoNode.jsx';
import { ChatTimelineUserInputNode } from './nodes/UserInputNode.jsx';

// 工具节点、工具正文、子代理会话与时间线本体必须同文件：它们互相递归（时间线 → 工具节点
// → 工具正文 → 子代理会话 → 时间线），拆开就是 import cycle，check:architecture 会拒绝。
export { ChatTodoPanel, ChatTimelineUserInputNode, resolveToolIconClass };

export function ChatTimelineChevron({ open }) {
  return (
    <svg
      className={`chat-timeline-chevron ${open ? 'is-open' : ''}`}
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {open ? <polyline points="6 9 12 16 18 9" /> /* down */ : <polyline points="9 6 16 12 9 18" /> /* next */}
    </svg>
  );
}

function useMcpPendingUserInputs(taskId, conversationId, askUserActive) {
  const [requests, setRequests] = React.useState([]);
  const signatureRef = React.useRef('');
  React.useEffect(() => {
    signatureRef.current = '';
    // 只接管本任务（或本会话）的请求，避免把别的会话的提问挂到这里。
    const owns = (request) => {
      if (!request) return false;
      if (taskId) return String(request.task_id || '') === String(taskId);
      if (conversationId) return String(request.conversation_id || '') === String(conversationId);
      return false;
    };
    // 本版后端会带 origin；旧后端没有这个字段时，只要当前时间轴没有 ask_user
    // 卡片在认领，这条提问就只可能来自 MCP 服务端。
    const fromMcp = (request) => {
      const origin = String(request?.origin || '');
      return origin ? origin === 'mcp' : !askUserActive;
    };
    return approvalStore.subscribeInputs((pending) => {
      const next = (Array.isArray(pending) ? pending : []).filter(
        (request) => fromMcp(request) && owns(request),
      );
      const signature = next.map((request) => String(request?.request_id || '')).join('|');
      if (signature === signatureRef.current) return;
      signatureRef.current = signature;
      setRequests(next);
    });
  }, [askUserActive, conversationId, taskId]);
  return requests;
}

// 正在等 MCP 回答时，把最后一个还在跑的工具节点标成“等你回答”，别继续显示运行中。

function lastActiveToolItemId(items) {
  let found = '';
  for (const item of Array.isArray(items) ? items : []) {
    if (item?.kind === 'tool' && isActiveToolStatus(item.status || 'pending')) found = item.id;
    if (Array.isArray(item?.tools)) found = lastActiveToolItemId(item.tools) || found;
    if (Array.isArray(item?.children)) found = lastActiveToolItemId(item.children) || found;
  }
  return found;
}

function ChatTimelineMetaNode({ item }) {
  const [open, setOpen] = React.useState(false);
  const rawSummary = String(item.summary || '').trim();
  const summaryKey = rawSummary.toLowerCase();
  const isContextCompaction = item.metaType === 'context_compaction'
    || ['auto-compacting context', 'context compacted', 'context compaction failed', 'context compaction cancelled'].includes(summaryKey);
  const isRetry = item.metaType === 'llm_retry';
  const summaryText = String(item.summaryText || '').trim();
  const details = Array.isArray(item.details) ? item.details : [];
  const expandable = isContextCompaction && Boolean(summaryText);
  if (isRetry) {
    return <div className={`chat-timeline-meta chat-tool-node is-retry status-${item.status || 'done'}`}
      role="status" aria-live="polite" aria-atomic="true">
      <ToolCall label={item.summary || remainingUiText('Retrying model response…')} status={item.status || 'done'} expandable={false}
        statusIcon={metaActivityIcon(item.status || 'done')}
        icon={<AppIcon name="retry" size={13} className="chat-timeline-retry-icon" />} />
    </div>;
  }
  return (
    <div
      className={`chat-timeline-meta chat-tool-node status-${item.status || 'done'} ${isContextCompaction ? 'is-compaction' : ''}`}
    >
      <ToolCall label={isContextCompaction
        ? contextCompactionText(item.status || 'done')
        : item.summary || 'Thinking…'} status={item.status || 'done'}
        statusIcon={isContextCompaction ? metaActivityIcon(item.status || 'done') : undefined}
        open={open} onOpenChange={setOpen} expandable={expandable}
        icon={isContextCompaction ? <span className="chat-timeline-compaction-icon" /> : null}>
        <div className="chat-timeline-meta-body">
          {details.length > 0 ? (
            <div className="chat-timeline-meta-stats">{details.join(' · ')}</div>
          ) : null}
          <div className="chat-timeline-meta-summary" tabIndex={0}><Markdown source={summaryText} /></div>
        </div>
      </ToolCall>
    </div>
  );
}

const metaActivityIcon = (status) => (isActiveToolStatus(status) ? LoaderCircle : undefined);

const TimelineText = React.memo(function TimelineText({ text, streaming }) {
  return (
    <div className={`chat-timeline-text ${streaming ? 'streaming' : ''}`}>
      <Markdown source={text} blockMode streaming={streaming} pathImages={false} />
      {streaming ? <span className="chat-timeline-text-cursor" aria-hidden="true" /> : null}
    </div>
  );
});

function thinkingElapsedSeconds(item, nowMs) {
  if (item.status === 'running') {
    const startedAt = Date.parse(String(item.startedAt || ''));
    return Number.isFinite(startedAt) ? Math.max(0, Math.floor((nowMs - startedAt) / 1000)) : null;
  }
  return Number.isFinite(item.durationMs) ? Math.max(1, Math.round(item.durationMs / 1000)) : null;
}

export const ChatTimelineThinkingNode = React.memo(function ChatTimelineThinkingNode({ item, conversationId = '', taskId = '' }) {
  // 默认折叠显示实时滚动/一行摘要预览；用户展开后保持选择，流式结束不重置。
  const [open, setOpen] = React.useState(false);
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [previewOverflow, setPreviewOverflow] = React.useState(false);
  const previewRef = React.useRef(null);
  const previewRollRef = React.useRef(null);
  const running = item.status === 'running';
  const liveDelta = React.useSyncExternalStore(
    subscribeLiveThinking,
    () => liveThinkingPendingText(conversationId, taskId, item.blockId),
    () => '',
  );
  const liveText = `${String(item.text || '')}${liveDelta}`;
  React.useEffect(() => {
    if (!running) return undefined;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, item.id]);
  React.useLayoutEffect(() => {
    if (!running || open) return undefined;
    const sync = () => {
      const node = previewRef.current;
      const roll = previewRollRef.current;
      if (!node || !roll) return;
      node.scrollTop = node.scrollHeight;
      const overflowing = roll.getBoundingClientRect().height > node.clientHeight + 1;
      setPreviewOverflow((current) => (current === overflowing ? current : overflowing));
    };
    // Text changes run every ~32ms. Let ResizeObserver report the content height
    // after layout instead of forcing a synchronous layout read per delta.
    if (typeof ResizeObserver === 'undefined') {
      const frame = window.requestAnimationFrame(sync);
      return () => window.cancelAnimationFrame(frame);
    }
    const observer = new ResizeObserver(sync);
    if (previewRef.current) observer.observe(previewRef.current);
    if (previewRollRef.current) observer.observe(previewRollRef.current);
    return () => observer.disconnect();
  }, [running, open, item.id]);

  const seconds = thinkingElapsedSeconds(item, nowMs);
  const interrupted = item.status === 'interrupted';
  const label = interrupted
    ? 'Thinking interrupted'
    : running
      ? (seconds == null ? 'Thinking' : `Thinking ${seconds}s`)
      : `Thought for ${seconds ?? 0}s`;
  const toolStatus = running ? 'running' : interrupted ? 'failed' : 'done';
  const hasThinkingContent = Boolean(String(liveText).trim());
  const previewText = running ? liveText : thinkingSummaryPreview(item.text);
  // A no-thinking turn still keeps its status row, but an empty row has nothing
  // to preview or expand.
  const showPreview = !open && hasThinkingContent && Boolean(previewText.trim());
  return (
    <div className={`chat-timeline-tool chat-tool-node chat-thinking-node status-${item.status}`}>
      <ToolCall
        label={label}
        status={toolStatus}
        icon={<Brain size={14} aria-hidden="true" />}
        open={open}
        onOpenChange={setOpen}
        expandable={hasThinkingContent}
      >
        <div className="chat-thinking-body">
          <div className="chat-thinking-rule" aria-hidden="true" />
          <div className="chat-thinking-content">
            {item.streaming ? <IncrementalText text={liveText} streaming /> : <Markdown source={item.text} />}
          </div>
        </div>
      </ToolCall>
      {showPreview ? (
        <div className={`chat-thinking-preview ${running ? 'is-running' : 'is-done'}${previewOverflow ? ' has-overflow' : ''}`}>
          <div className="chat-thinking-rule" aria-hidden="true" />
          <div className="chat-thinking-preview-window" ref={previewRef}>
            {running ? (
              <div className="chat-thinking-preview-roll" ref={previewRollRef}>
                <IncrementalText text={previewText} streaming tailLimit={THINKING_PREVIEW_TAIL_CHARS} />
                <span className="chat-thinking-preview-caret" aria-hidden="true" />
              </div>
            ) : (
              <div className="chat-thinking-preview-summary">{previewText}</div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
});

export function ChatAgentTimeline({
  items = [],
  inline = false,
  streaming = false,
  latestTodos = null,
  conversationId = '',
  taskId = '',
  onPreviewImage,
  // 子代理面板会嵌一层 ChatAgentTimeline（同一个 task），不能在里面再挂一张
  // 提问卡片，否则同一张卡会重复出现。
  mcpUserInput = true,
}) {
  const safeItems = React.useMemo(() => Array.isArray(items) ? items : [], [items]);
  const approvalRequests = useToolApprovalRequests(conversationId);
  const toolApprovals = React.useMemo(() => placeToolApprovals(safeItems, approvalRequests, taskId, conversationId), [safeItems, approvalRequests, taskId, conversationId]);
  const todos = Array.isArray(latestTodos) && latestTodos.length > 0 ? latestTodos : null;
  const activeAskUserItemId = selectActiveAskUserItemId(safeItems, streaming);
  // MCP 服务端提问与 ask_user 同卡片，但请求自己带 task_id / tool_call_id，
  // 所以每张卡片直接用请求自身的编号定位，不依赖时间轴节点能否对上。
  const mcpUserInputs = useMcpPendingUserInputs(
    mcpUserInput ? taskId : '',
    mcpUserInput ? conversationId : '',
    Boolean(activeAskUserItemId),
  );
  const awaitingItemId = mcpUserInputs.length ? lastActiveToolItemId(safeItems) : '';
  // Empty timeline + done + no todos = nothing to show.
  // Empty timeline + streaming = activity indicator carries the "alive" hint.
  // Has todos = always show the panel even if there are no other items.
  if (!safeItems.length && !streaming && !todos && !mcpUserInputs.length) return null;
  const Container = inline ? React.Fragment : 'div';
  return (
    <ToolApprovalsContext.Provider value={toolApprovals}>
    <Container {...(inline ? {} : { className: `chat-timeline ${streaming ? 'streaming' : 'done'}` })}>
      {safeItems.map((item) => {
        if (item.kind === 'text') {
          return <TimelineText key={item.id} text={item.text} streaming={item.streaming} />;
        }
        const first = item.kind === 'tool_group' ? item.tools[0] : item;
        if (isAgentDispatch(first)) {
          return <ChatAgentRuns key={first.id} tools={item.tools || [item]} conversationId={conversationId} taskId={taskId} />;
        }
        if (item.kind === 'tool') {
          return (
            <ChatTimelineToolNode
              key={item.id}
              item={item}
              conversationId={conversationId}
              taskId={taskId}
              askUserActive={item.id === activeAskUserItemId}
              awaitingInput={item.id === awaitingItemId}
              onPreviewImage={onPreviewImage}
            />
          );
        }
        if (item.kind === 'tool_group') {
          return (
            <ChatTimelineToolGroup
              key={item.id}
              item={item}
              conversationId={conversationId}
              taskId={taskId}
              askUserActive={false}
              awaitingItemId={awaitingItemId}
              onPreviewImage={onPreviewImage}
            />
          );
        }
        if (item.kind === 'thinking') {
          return <ChatTimelineThinkingNode key={item.id} item={item} conversationId={conversationId} taskId={taskId} />;
        }
        if (item.kind === 'thinking_group') {
          return <ChatTimelineThinkingGroup key={item.id} item={item} conversationId={conversationId} taskId={taskId} />;
        }
        if (item.kind === 'user_input') {
          return <ChatTimelineUserInputNode key={item.id} item={item} onPreviewImage={onPreviewImage} />;
        }
        if (item.kind === 'meta') {
          return <ChatTimelineMetaNode key={item.id} item={item} />;
        }
        return null;
      })}
      {mcpUserInputs.map((request) => (
        <AskUserInlineForm
          key={request.request_id}
          toolCallId={request.tool_call_id || ''}
          conversationId={conversationId}
          taskId={request.task_id || taskId}
          active
        />
      ))}
      {todos ? <ChatTodoPanel todos={todos} streaming={streaming} /> : null}
      {streaming && !inline && <ChatTimelineActivity items={safeItems} conversationId={conversationId}
        taskId={mcpUserInput ? taskId : ''} />}
    </Container>
    </ToolApprovalsContext.Provider>
  );
}

export function ChatTimelineActivity({ items, conversationId, taskId, answering = false }) {
  const waitState = useConversationWaitState(conversationId);
  const activity = resolveAgentActivity(items, !answering, waitState.state);
  const retrying = items.some(item => item.metaType === 'llm_retry' && item.status === 'running');
  return (
      <BackgroundSessions key={taskId} taskId={taskId}>
      {activity && !retrying ? (
        <div className={`chat-timeline-activity state-${activity.state}`} role="status" aria-live="polite">
          <ActivityOrb
            state={activity.state}
            size={64}
            theme="dark"
            style={{ width: 40, height: 40 }}
            aria-hidden="true"
          />
          <span className="chat-timeline-activity-label" aria-label={activity.label}>
            <span
              className="chat-timeline-activity-text"
              style={{ '--activity-spread': `${activity.label.replace(/…$/, '').length * 2}px` }}
              aria-hidden="true"
            >
              {activity.label.replace(/…$/, '')}
            </span>
            <span className="chat-timeline-activity-dots" aria-hidden="true">
              <span /><span /><span />
            </span>
          </span>
        </div>
      ) : null}
      </BackgroundSessions>
  );
}

function ChatAgentRuns({ tools, conversationId, taskId }) {
  const openPanel = React.useContext(OpenChildPanel);
  const [live, setLive] = React.useState({});
  React.useEffect(() => {
    function update({ detail }) {
      if (detail?.conversation_id !== conversationId || detail?.task_id !== taskId) return;
      setLive(Object.fromEntries(detail.agents.map(row => [row.agent_id, row.status])));
    }
    window.addEventListener('haish:child-agents', update);
    return () => window.removeEventListener('haish:child-agents', update);
  }, [conversationId, taskId]);
  const approvals = React.useContext(ToolApprovalsContext);
  const runs = tools.map(tool => toAgentRun(tool, live[tool.toolResponse?.data?.agent_id]));
  return <div className="chat-agent-runs dark" data-child-group={runs.map(run => run.agentId).filter(Boolean).join(' ')}>
    <AgentRuns runs={runs} renderRow={(run, now, index) => (
      <AgentRunRow key={run.id} run={run} now={now} index={index} as={openPanel ? 'button' : 'div'}
        buttonProps={{ 'data-child-id': run.agentId, 'data-tool-call-id': run.id,
          onClick: () => openPanel?.({ taskId, callId: run.id, agentId: run.agentId, name: run.name }) }} />
    )} />
    {tools.map(tool => approvals.has(tool.id) && <ToolApprovalCard key={tool.id} request={approvals.get(tool.id)} embedded />)}
  </div>;
}

export const AgentRunDetail = React.memo(function AgentRunDetail({ item, conversationId, taskId }) {
  const view = React.useMemo(() => buildToolView(item), [item]);
  return <ChatProcessConversation view={view} conversationId={conversationId} taskId={taskId} />;
});

function ChatTimelineToolGroup({
  item,
  conversationId = '',
  taskId = '',
  askUserActive = false,
  awaitingItemId = '',
  onPreviewImage,
}) {
  const [open, setOpen] = React.useState(false);
  const approvals = React.useContext(ToolApprovalsContext);
  React.useEffect(() => setOpen(false), [conversationId, taskId, item.id]);
  const status = item.status || 'done';
  const tools = Array.isArray(item.tools) ? item.tools : [];
  const runtimeRequests = useRuntimeRequests(conversationId, true);
  const needsApproval = tools.some((tool) => approvals.has(tool.id));
  const needsRuntimeApproval = tools.some((tool) => Boolean(selectRuntimeRequest(runtimeRequests, {
    toolName: tool.toolName,
    callId: tool.callId,
    status: tool.status || 'pending',
    conversationId,
    taskId,
  })));
  const expanded = open || needsApproval || needsRuntimeApproval;
  const summary = item.summary || `used ${tools.length} tools`;

  return (
    <ToolTimeline summary={summary} steps={tools} status={status} open={expanded} onOpenChange={setOpen}
      renderStep={(tool) => (
            <ChatTimelineToolNode
              key={tool.id}
              item={tool}
              conversationId={conversationId}
              taskId={taskId}
              askUserActive={askUserActive}
              awaitingInput={tool.id === awaitingItemId}
              onPreviewImage={onPreviewImage}
            />
      )} />
  );
}

function ChatTimelineThinkingGroup({ item, conversationId = '', taskId = '' }) {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => setOpen(false), [conversationId, taskId, item.id]);
  const status = item.status || 'done';
  const thoughts = Array.isArray(item.thoughts) ? item.thoughts : [];
  const summary = item.summary || `Thought ${thoughts.length} times`;
  return (
    <ToolTimeline
      summary={summary}
      steps={thoughts}
      status={status}
      open={open}
      onOpenChange={setOpen}
      icon={<Brain size={14} aria-hidden="true" />}
      renderStep={(thought) => (
        <ChatTimelineThinkingNode
          key={thought.id}
          item={thought}
          conversationId={conversationId}
          taskId={taskId}
        />
      )}
    />
  );
}

// Retry and compaction rows keep the in-flight ring only while the row is
// still active. Once it settles the ring gives way to the shared terminal
// icons (Check / CircleAlert / Minus), exactly like every other tool call.

function ChatTimelineToolBody({ item, view: summary, conversationId, taskId, onPreviewImage }) {
  useRemainingUiLocale();
  // This component only mounts inside the open disclosure (including its exit
  // animation); a collapsed sub-agent never builds its prompt/progress details.
  const view = React.useMemo(() => summary.detailsDeferred ? buildToolView(item) : summary, [item, summary]);
  if (view.mode === 'terminal') {
    return <TerminalDetail view={view} />;
  }
  if (view.mode === 'process') {
    if (view.isImageGen) return <ImageGenerateToolDetail view={view} conversationId={conversationId} onPreviewImage={onPreviewImage} />;
    return view.isVision ? <VisionToolDetail view={view} />
      : <ChatProcessConversation view={view} conversationId={conversationId} taskId={taskId} />;
  }
  if (view.mode === 'diff') return <DiffDetail view={view} />;
  if (view.mode === 'web-search') return <WebSearch {...view.search}
    running={view.running} failed={view.failed} cancelled={view.cancelled} />;
  if (view.mode === 'browser') return <BrowserToolDetail {...view.browser} taskId={taskId}
    running={view.running} failed={view.failed} cancelled={view.cancelled} />;
  if (view.mode === 'checkpoints') {
    if (view.failed) return <div className="chat-timeline-tool-line">{view.failureText}</div>;
    if (!view.checkpoints.length) {
      return <div className="chat-timeline-tool-line">{remainingUiText("No checkpoints yet.")}</div>;
    }
    // 行标题已经写了 “Listed checkpoints”，列表自己不再重复一层 caption。
    return <CheckpointHistory
      checkpoints={view.checkpoints}
      currentId={view.currentId}
      caption={null}
      data-truncated={view.truncated ? 'true' : 'false'}
    />;
  }
  if (view.mode === 'json') {
    return <ChatJsonPair requestJson={view.requestJson} responseJson={view.responseJson || view.body} />;
  }
  return null;
}

function ChatSubAgentCollapsible({ children, maxHeight = 360 }) {
  useRemainingUiLocale();
  const bodyId = React.useId();
  const bodyRef = React.useRef(null);
  const [expanded, setExpanded] = React.useState(false);
  const [overflows, setOverflows] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return undefined;
    const check = () => {
      const overflow = el.scrollHeight > el.clientHeight + 2;
      setOverflows((prev) => (prev === overflow ? prev : overflow));
    };
    check();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;
    if (ro) ro.observe(el);
    return () => {
      if (ro) ro.disconnect();
    };
  }, [children, expanded]);
  const showToggle = overflows || expanded;
  return (
    <div
      className={`chat-subagent-collapsible ${expanded ? 'is-expanded' : ''} ${overflows && !expanded ? 'is-collapsed' : ''}`}
    >
      <div
        ref={bodyRef}
        id={bodyId}
        className="chat-subagent-collapsible-body"
        style={expanded ? null : { maxHeight: `${maxHeight}px` }}
      >
        {children}
      </div>
      {showToggle ? (
        <button type="button" className="chat-subagent-show-toggle" aria-expanded={expanded}
          aria-controls={bodyId} onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Collapse' : 'View All'}
        </button>
      ) : null}
    </div>
  );
}

export const MainAgentIdContext = React.createContext('');

function ChatProcessConversation({ view, conversationId, taskId }) {
  const mainAgentId = React.useContext(MainAgentIdContext);
  useRemainingUiLocale();
  // 子代理的最终回答同样是模型写的：里面的生图路径必须变成图，而不是把一整行
  // `/Users/...` 摆给用户（主回答早就在走这条，子代理漏了）。
  // 必须放在任何提前 return 之前：这里是 hooks，不能有条件地执行。
  const resolveImagePath = React.useMemo(() => {
    const id = String(conversationId || '');
    return (path) => chatImagePreviewUrl({ path }, id) || null;
  }, [conversationId]);
  const hasPrompt = Boolean(view.task || view.role || view.systemPrompt);
  const hasFinal = Boolean(view.finalText);
  const events = view.progressEvents || [];
  const elapsed = formatElapsedDuration(Date.parse(events[0]?.timestamp), Date.parse(events.at(-1)?.timestamp));
  const [traceOverride, setTraceOverride] = React.useState(null);
  const traceExpanded = traceOverride ?? view.isRunning;
  let subTimelineItems = buildSubAgentTimelineItems(view);
  const last = subTimelineItems.at(-1);
  if (hasFinal && last?.kind === 'text' && last.text.trim() === view.finalText.trim()) {
    subTimelineItems = subTimelineItems.slice(0, -1);
  }
  const hasSubTimeline = subTimelineItems.length > 0;
  const liveAnswer = !hasFinal && last?.kind === 'text' ? last : null;
  const traceItems = liveAnswer ? subTimelineItems.slice(0, -1) : subTimelineItems;
  const hasTrace = traceItems.length > 0;
  // Rich timeline/final answer owns the display; only legacy activity needs
  // the flattened strings, which are lazily derived by the process view.
  const streamAnswerText = !hasFinal && !hasSubTimeline ? String(view.streamAnswerText || '') : '';
  const streamLines = !hasFinal && !hasSubTimeline ? view.streamLines : [];
  const hasStreamAnswer = Boolean(streamAnswerText.trim());
  const hasStream = Array.isArray(streamLines) && streamLines.length > 0;
  if (!hasPrompt && !hasSubTimeline && !hasStreamAnswer && !hasStream && !hasFinal && !view.requestJson) {
    return null;
  }
  const fields = [];
  if (view.role) fields.push({ label: 'Role', value: view.role });
  if (view.systemPrompt)
    fields.push({ label: 'System Prompt', value: view.systemPrompt, multiline: true, markdown: true });
  if (view.task) fields.push({ label: 'Task', value: view.task, multiline: true, markdown: true });
  const renderSubContent = () => {
    if (hasFinal || hasSubTimeline) return <>
      {traceExpanded && hasTrace && <ChatAgentTimeline items={traceItems} streaming={view.isRunning}
        conversationId={conversationId} taskId={taskId} mcpUserInput={false} />}
      {liveAnswer && <TimelineText text={liveAnswer.text} streaming={liveAnswer.streaming} />}
      {hasFinal && <Markdown source={view.finalText} imagePathResolver={resolveImagePath} />}
    </>;
    if (hasStreamAnswer || hasStream) {
      return (
        <ChatSubAgentCollapsible>
          {hasStreamAnswer ? (
            <div className="chat-timeline-text">
              {view.isRunning
                ? <IncrementalText text={streamAnswerText} streaming />
                : <Markdown source={streamAnswerText} imagePathResolver={resolveImagePath} />}
              {view.isRunning ? <span className="chat-timeline-text-cursor" aria-hidden="true" /> : null}
            </div>
          ) : null}
          {hasStream ? (
            <div className="chat-subagent-activity" aria-label={remainingUiText("Sub-agent activity")}>
              {streamLines.map((row) => (
                <div key={row.id} className={`chat-subagent-activity-line ${row.state || ''}`}>
                  {row.text}
                </div>
              ))}
            </div>
          ) : null}
          {!hasStreamAnswer && view.isRunning ? <span className="chat-timeline-text-cursor" aria-hidden="true" /> : null}
        </ChatSubAgentCollapsible>
      );
    }
    return <ChatAgentTimeline streaming={view.isRunning} conversationId={conversationId} taskId={taskId} mcpUserInput={false} />;
  };
  const showSub = hasSubTimeline || hasStreamAnswer || hasStream || hasFinal || view.isRunning;
  return (
    <div className="chat-subagent-conversation">
      {hasPrompt ? (
        <div className="chat-subagent-message chat-subagent-dispatch message-shell">
          <div className="chat-subagent-speaker">
            <span>Main agent</span>
            <span className="chat-speaker-avatar agent-speaker-avatar" aria-hidden="true">
              <AgentAvatar agentId={mainAgentId} size="meta" />
            </span>
          </div>
          <div className="message-speech-body">
            {fields.length > 0 ? (
              <UserMessageBody key={taskId}>
              <div className="chat-subagent-fields">
                {fields.map((field) => (
                  <div key={field.label} className="chat-subagent-field">
                    {field.label !== 'Task' || fields.length > 1 ? <div className="chat-subagent-field-label">{field.label}</div> : null}
                    <div className={`chat-subagent-field-value ${field.markdown ? 'is-md' : ''}`}>
                      {field.markdown ? <Markdown source={String(field.value || '')} /> : field.value}
                    </div>
                  </div>
                ))}
              </div>
              </UserMessageBody>
            ) : null}
          </div>
        </div>
      ) : null}

      {showSub ? (
        <div className="chat-subagent-message message-shell agent-response">
          <div className="chat-bubble-meta">
            <span className="chat-bubble-meta-main">
              <span className="chat-speaker-avatar agent-speaker-avatar" aria-hidden="true">
                <AgentAvatar avatarId={roleAvatars[view.role] || 'ghost'} size="meta" working={view.isRunning} />
              </span>
              <span className="chat-child-name">{view.agentName || view.role || 'Sub-agent'}</span>
            </span>
            {hasTrace ? <ChatTimelineCollapsed label={elapsed} expanded={traceExpanded}
              onExpand={() => setTraceOverride(!traceExpanded)} /> : <ChatTimelineElapsedPill label={elapsed} />}
          </div>
          <div className="chat-child-content">{renderSubContent()}</div>
        </div>
      ) : null}

      {!hasPrompt && !showSub && view.requestJson ? <ChatJsonBlock text={view.requestJson} compact /> : null}
    </div>
  );
}

// Keep the context subscription in a thin shell: changing another tool's
// approval placement must not defeat memoization of an unchanged sub-agent.
export function ChatTimelineToolNode({ item, ...props }) {
  const approvalRequest = React.useContext(ToolApprovalsContext).get(item.id);
  if (isAgentDispatch(item)) return <ChatAgentRuns tools={[item]} conversationId={props.conversationId} taskId={props.taskId} />;
  return <MemoizedTimelineToolNode item={item} {...props} approvalRequest={approvalRequest} />;
}

function ChatTimelineToolNodeComponent({
  item, conversationId = '', taskId = '', askUserActive = false, awaitingInput = false, onPreviewImage, approvalRequest,
}) {
  useRemainingUiLocale();
  // 「会等人回答的工具」由登记表给：以后再加提问类工具，内联回答表单自动跟上。
  const isAskUser = TOOL_AWAITS_USER_NAMES.has(normalizeToolName(item.toolName));
  const status = item.status || 'pending';
  const category = item.category || 'tool';
  const defaultIconClass = CATEGORY_ICON_CLASS[category] || CATEGORY_ICON_CLASS.tool;
  // 先按 toolName 匹配专属 icon；匹配不到再退回 skill/mcp/subagent 分类图标。
  const iconClass = resolveToolIconClass(item.toolName, defaultIconClass);
  const view = React.useMemo(() => buildToolView(item, { details: false }), [item]);
  const heading = toolCardHeading(item, view);
  const isSkill = view.mode === 'skill';
  const displayStatus = approvalRequest || awaitingInput ? 'approval' : view.failed ? 'failed' : status;
  const skillStatus = ['done', 'completed'].includes(displayStatus) ? 'Loaded'
    : displayStatus === 'failed' ? 'Load failed' : displayStatus === 'cancelled' ? 'Cancelled' : 'Loading';
  // 默认折叠：shell/terminal 卡片不自动展开，用户点击头部才展开查看输出。
  const [open, setOpen] = React.useState(Boolean(view.defaultOpen));
  React.useEffect(() => setOpen(false), [conversationId, taskId, item.id]);
  const fallbackLines = view.mode === 'read' ? [] : [item.inputSummary, item.outputSummary].filter(Boolean).slice(0, 2);
  const hasChildren = Array.isArray(item.children) && item.children.length > 0;
  const normalizedToolName = String(item.toolName || '').toLowerCase();
  const isRuntimeTool = normalizedToolName === 'browser_use' || normalizedToolName === 'computer_use';
  // Browser and Computer share the same inline Runtime approval placement.
  // Exact call ids win; remapped workflow ids fall back to one active request
  // of the matching Runtime kind in this conversation/task.
  const pendingRuntime = useRuntimeRequests(conversationId, isRuntimeTool);
  const runtimeRequest = selectRuntimeRequest(pendingRuntime, {
    toolName: item.toolName,
    callId: item.callId,
    status,
    conversationId,
    taskId,
  });
  const hasBody = !isSkill && !approvalRequest && (view.mode === 'terminal'
    ? Boolean(view.command || view.stdout || view.stderr || view.running || hasChildren)
    : (
      view.hasDetails ||
      Boolean(view.body) ||
      Boolean(view.requestJson) ||
      Boolean(view.responseJson) ||
      (Array.isArray(view.checkpoints) && view.checkpoints.length > 0) ||
      Boolean(view.search) || Boolean(view.browser) ||
      (Array.isArray(view.streamLines) && view.streamLines.length > 0) ||
      Boolean(view.finalText) ||
      fallbackLines.length > 0 ||
      hasChildren
    ));
  return (
    <div
      className={`chat-timeline-tool chat-tool-node category-${category} status-${displayStatus} mode-${view.mode}`}
      data-tool-call-id={item.callId || ''}
      data-tool-name={String(item.toolName || '').toLowerCase()}
    >
      {isSkill ? <div className="aui-tool-trigger is-static aui-skill-line">
        <Sparkles size={14} aria-hidden="true" />
        <span className={`aui-tool-label ${displayStatus === 'running' ? 'is-running' : ''}`}>{view.label}</span>
        <span className="aui-skill-state">{skillStatus}</span>
        <ToolStatus status={displayStatus} label={skillStatus} />
      </div> : <ToolCall label={approvalRequest ? `${item.toolName} · Awaiting approval` : heading.label}
        query={approvalRequest ? '' : heading.query} status={displayStatus} open={open} onOpenChange={setOpen} expandable={hasBody}
        statusLabel={awaitingInput && !approvalRequest ? remainingUiText("Waiting for your answer") : undefined}
        icon={<span className={`ico ${iconClass}`} />}>
          {view.mode !== 'read' ? <ChatTimelineToolBody item={item} view={view} conversationId={conversationId} taskId={taskId} onPreviewImage={onPreviewImage} /> : null}
          {view.mode === 'read' &&
            fallbackLines.map((line, index) => (
              <div key={index} className="chat-timeline-tool-line">
                {line}
              </div>
            ))}
          {hasChildren ? (
            <div className="chat-timeline-tool-children">
              {item.children.map((child) => (
                <ChatTimelineToolNode
                  key={child.id}
                  item={child}
                  conversationId={conversationId}
                  taskId={taskId}
                  askUserActive={askUserActive}
                  onPreviewImage={onPreviewImage}
                />
              ))}
            </div>
          ) : null}
      </ToolCall>}
      {isSkill && hasChildren ? <div className="chat-timeline-tool-children">
        {item.children.map((child) => <ChatTimelineToolNode key={child.id} item={child}
          conversationId={conversationId} taskId={taskId} askUserActive={askUserActive} onPreviewImage={onPreviewImage} />)}
      </div> : null}
      {isAskUser ? (
        <AskUserInlineForm
          toolCallId={item.callId || ''}
          toolInput={item.toolInput || null}
          conversationId={conversationId}
          taskId={taskId}
          active={askUserActive}
        />
      ) : null}
      {runtimeRequest ? <RuntimeApprovalCard request={runtimeRequest} embedded /> : null}
      {approvalRequest ? <ToolApprovalCard request={approvalRequest} embedded /> : null}
    </div>
  );
}

const MemoizedTimelineToolNode = React.memo(ChatTimelineToolNodeComponent);

// Keep the existing action-count summary and per-call interaction inside
// the assistant-ui timeline surface.

export function ChatTimelineCollapsed({ onExpand, label = 'Trace', expanded = false, loading = false }) {
  useRemainingUiLocale();
  return (
    <button
      type="button"
      className="chat-timeline-collapsed"
      aria-expanded={expanded}
      aria-busy={loading || undefined}
      disabled={loading}
      onClick={onExpand}
      // 数字位可以为空（算不出时长就不编一个数），但按钮得有个名字：箭头图标是
      // aria-hidden 的，没名字时读屏只能听到「按钮」。
      aria-label={label || (expanded ? remainingUiText("Hide steps") : remainingUiText("Show steps"))}
    >
      <Timer className="chat-timeline-time-icon" size={13} strokeWidth={2.2} aria-hidden="true" />
      <span className="chat-timeline-collapsed-text">{label}</span>
    </button>
  );
}

export function ChatTimelineElapsedPill({ label }) {
  if (!label) return null;
  return (
    <div className="chat-timeline-collapsed chat-timeline-elapsed-pill" aria-label={`Task elapsed ${label}`}>
      <Timer className="chat-timeline-time-icon" size={13} strokeWidth={2.2} aria-hidden="true" />
      <span className="chat-timeline-collapsed-text">{label}</span>
    </div>
  );
}
