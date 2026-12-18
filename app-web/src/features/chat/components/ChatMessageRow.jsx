import React from 'react';
import { translate as uiText, uiFormat, useLocale } from '../../../shared/lib/locale.js';
import { UserRound, Split, Pencil, LoaderCircle } from 'lucide-react';
import { ProviderIcon } from '../../../shared/ui/ProviderIcon.jsx';
import { ChatHookButton, HookRunList } from '../../hooks/HookActivity.jsx';
import { AppIcon } from '../../../shared/ui/AppIcon.jsx';
import { ErrorState } from '../../../shared/ui/agent-elements/ErrorState.jsx';
import { EditMessage } from '../../../shared/ui/agent-elements/EditMessage.jsx';
import { FileTree } from '../../../shared/ui/agent-elements/FileTree.jsx';
import { QuoteBlock } from '../../../shared/ui/agent-elements/Quote.jsx';
import { Markdown } from '../../../shared/ui/Markdown.jsx';
import { injectedSkillName, stripInjectedSkillInstruction } from '../../../core/message-text.js';
import { PortalTooltip } from '../../../shared/ui/PortalTooltip.jsx';
import { CopyMessageButton } from '../../../shared/ui/CopyMessageButton.jsx';
import { AttachmentFileChip } from '../../../shared/ui/AttachmentFileChip.jsx';
import { localPathReference, splitPathReferenceDraft, splitPathReferences, transferredLocalPaths } from '../model/path-references.js';
import { composeEditedMessage } from '../model/edit-message-content.js';
import { CHAT_IMAGE_ACCEPTED_MIME, CHAT_IMAGE_MAX_BYTES, PATH_LIMIT_NOTICE, pastedImageFiles } from './composer/shared.js';
import {
  formatElapsedDuration,
  formatMessageClock,
} from '../../../shared/lib/message-format.js';
import { copyTextToClipboard } from '../../../shared/lib/clipboard.js';
import { chatImagePreviewUrl } from '../../../shared/api/chat-image.js';
import {
  ChatAgentTimeline,
  ChatTimelineCollapsed,
  ChatTimelineElapsedPill,
} from './ChatTimelineNodes.jsx';
import { ChatImageThumb } from './ChatImageThumb.jsx';
import { AgentAvatar } from '../../../shared/ui/AgentAvatar.jsx';

function FinalAnswerMarkdown({ source, streaming, sourceMessageId }) {
  const text = String(source || '');

  if (!text || streaming) return null;
  return (
    <div className="chat-bubble-text" data-annotation-source={sourceMessageId}>
      <Markdown source={text} pathImages={false} />
    </div>
  );
}

function ChatMessageRowComponent({ message, onLoadTaskSteps, hookRuns, annotationNumbers, editingAnnotations, onBeginEditAnnotations, onEditAnnotation, onRemoveEditAnnotation, onEndEditAnnotations, onPreviewImage, onRetry, onFork, onEdit, onAnnotationJump, onToast, skills = [], actionsDisabled = false, forceTraceOpen = false, retryPending = false, mcpUserInput = true }) {
  useLocale();
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const [draftReferences, setDraftReferences] = React.useState([]);
  const [draftSkillName, setDraftSkillName] = React.useState('');
  const [draftImages, setDraftImages] = React.useState([]);
  const [actionBusy, setActionBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState('');
  React.useEffect(() => setActionError(''), [message.id, message.text, message.status]);
  const actionLock = React.useRef(false);
  async function perform(action, onAccepted) {
    if (actionLock.current) return;
    actionLock.current = true;
    setActionBusy(true);
    setActionError('');
    try {
      const accepted = await action();
      if (accepted === false) { setActionError(uiText('Your changes were not sent. Please try again.')); return; }
      onAccepted?.();
      setEditing(false);
    }
    catch (error) { setActionError(String(error?.message || error)); }
    finally { actionLock.current = false; setActionBusy(false); }
  }
  const timeline = Array.isArray(message.traceTimeline) ? message.traceTimeline : [];
  const hasTimeline = timeline.length > 0 || Boolean(message.traceLatestTodos?.length);
  const isAgent = message.role === 'agent';
  const [hooksExpanded, setHooksExpanded] = React.useState(false);
  const [traceExpansionOverride, setTraceExpanded] = React.useState(null);
  React.useEffect(() => setTraceExpanded(null), [message.conversationId, message.id]);
  React.useEffect(() => {
    // A caller can pin a trace open (fixture/screenshot pages do). Keep it open
    // after that flag clears so the reader does not lose what they landed on; the
    // normal collapse control comes back. Production opens traces through
    // `message.traceOpen` / a live stream — search does not force steps open,
    // because step/tool text is not part of conversation search.
    if (forceTraceOpen) setTraceExpanded(true);
  }, [forceTraceOpen, message.conversationId, message.id]);
  const tracePending = isAgent && !message.streaming && message.traceHydrated === false
    && message.hasStoredSteps !== false;
  const traceExpanded = !tracePending && (traceExpansionOverride ?? message.status === 'cancelled');
  const hasTraceDisclosure = isAgent && (hasTimeline || message.streaming || (tracePending && onLoadTaskSteps));
  const traceRequest = React.useRef(null);
  const tracePromise = React.useRef(null);
  const [traceLoad, setTraceLoad] = React.useState('idle');
  React.useEffect(() => {
    setTraceLoad('idle');
    return () => {
      traceRequest.current?.abort();
      traceRequest.current = null;
      tracePromise.current = null;
    };
  }, [message.conversationId, message.id, onLoadTaskSteps]);
  function loadStoredSteps({ silent = false } = {}) {
    if (!onLoadTaskSteps) return Promise.resolve(false);
    if (tracePromise.current) return tracePromise.current;
    const request = new AbortController();
    traceRequest.current = request;
    if (!silent) setTraceLoad('loading');
    const promise = (async () => {
      try {
        const loaded = await onLoadTaskSteps(message.conversationId, message.taskId, request.signal, message.traceTaskIds);
        if (request.signal.aborted) return false;
        if (!silent) setTraceLoad('idle');
        return Boolean(loaded);
      } catch {
        if (!request.signal.aborted && !silent) setTraceLoad('failed');
        return false;
      } finally {
        if (traceRequest.current === request) traceRequest.current = null;
        if (tracePromise.current === promise) tracePromise.current = null;
      }
    })();
    tracePromise.current = promise;
    return promise;
  }
  async function toggleTrace() {
    if (!tracePending) {
      setTraceExpanded(!traceExpanded);
      return;
    }
    if (!onLoadTaskSteps) return;
    const loaded = await loadStoredSteps();
    if (loaded) setTraceExpanded(true);
  }
  // 摘要行没有事件里的 diff：悬停/展开文件树时再静默拉一次执行步骤。
  const requestPreviewDiff = tracePending && onLoadTaskSteps
    ? () => { void loadStoredSteps({ silent: true }); }
    : undefined;
  // The live trace is the task's progress view, so keep it visible by default.
  // Individual tool cards inside ChatAgentTimeline manage their own collapsed state.
  const traceForcedOpen = message.streaming || message.traceOpen || forceTraceOpen;
  const showTimelineExpanded = hasTraceDisclosure && (traceForcedOpen || traceExpanded);
  const showTimelineToggle = hasTraceDisclosure && !traceForcedOpen;
  // 本轮改动的工作区文件：数据来自工具结果（chat-rows.js 折叠），没有就不渲染，
  // 所以没动手的对话和在跑的过程里都不会多出这张卡片。流式期间最终回答还没落到气泡里，
  // 树跟着最终回答一起出现（失败的轮次也照旧显示：文件确实改过）。
  const changedFiles = isAgent ? message.changedFiles : null;
  const showChangedFiles = Boolean(
    isAgent
    && !message.streaming
    && changedFiles
    && changedFiles.count > 0
    && Array.isArray(changedFiles.nodes)
    && changedFiles.nodes.length > 0,
  );
  const isUser = message.role === 'user';
  // 名字来自每轮任务的实际 Agent，而非会话当前默认选择。
  // AppShell 从任务/会话记录里解析；拿不到历史 agent 记录的旧任务才退回 Assistant。
  const agentName = String(message.agentName || '').trim();
  const answerText = message.text;
  const visibleText = isUser ? stripInjectedSkillInstruction(message.text) : answerText;
  const userContent = React.useMemo(() => isUser ? splitPathReferenceDraft(visibleText) : null, [isUser, visibleText]);
  const bodyText = userContent ? userContent.text : visibleText;
  const [copied, setCopied] = React.useState(false);
  const copyTimerRef = React.useRef(null);
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!message.streaming) return undefined;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [message.streaming]);
  // 计时从"模型返回首字"那一刻起算：firstTokenAt 存在（SSE 已建连且模型开始输出）
  // 才显示 elapsed pill；任务结束后仍按发送时间算总时长。
  const firstTokenMs = Number(message.firstTokenAt) || 0;
  const elapsed = isAgent
    ? formatElapsedDuration(
        message.completedAt ? message.createdAt : (firstTokenMs || message.createdAt),
        message.completedAt || (message.streaming ? nowMs : null),
      )
    : '';
  const messageClock = formatMessageClock(isAgent ? (message.completedAt || message.createdAt) : message.createdAt);
  const timelineText = isAgent
    ? timeline.filter((item) => item.kind === 'text').map((item) => item.text || '').join('\n').trim()
    : '';
  const copyText = String(visibleText || timelineText || '').trim();

  React.useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  async function handleCopy() {
    if (!copyText) return;
    const ok = await copyTextToClipboard(copyText);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 1200);
  }

  const messageImages = Array.isArray(message.images)
    ? message.images.filter((img) => img && (img.previewUrl || img.path)).map((img) => ({
        ...img,
        previewUrl: img.previewUrl || chatImagePreviewUrl(img, message.conversationId),
      }))
    : [];
  const draftAnnotations = editing && Array.isArray(editingAnnotations)
    ? editingAnnotations
    : (message.annotations || []);

  function addDraftImages(files) {
    const additions = [];
    for (const file of Array.from(files || [])) {
      const mime = String(file?.type || '').toLowerCase();
      if (!CHAT_IMAGE_ACCEPTED_MIME.has(mime)) {
        onToast?.('warn', 'Unsupported image type. Use PNG, JPEG, WebP, or GIF.');
        continue;
      }
      if (Number(file.size) > CHAT_IMAGE_MAX_BYTES) {
        onToast?.('warn', uiFormat('File too large (>{size} MiB). Choose a smaller image.', {
          size: Math.round(CHAT_IMAGE_MAX_BYTES / 1024 / 1024),
        }));
        continue;
      }
      additions.push({
        id: `edit-img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        mime: mime || null,
      });
    }
    if (additions.length) setDraftImages((previous) => [...previous, ...additions]);
  }

  function removeDraftImage(id) {
    const target = draftImages.find((image) => image.id === id);
    if (target?.file && target.previewUrl) URL.revokeObjectURL(target.previewUrl);
    setDraftImages((previous) => previous.filter((image) => image.id !== id));
  }

  function startEditing() {
    const initial = splitPathReferenceDraft(visibleText);
    setActionError('');
    setDraft(initial.text);
    setDraftReferences(initial.references);
    setDraftSkillName(injectedSkillName(message.text));
    setDraftImages(messageImages.map((image, index) => ({
      id: `existing-image-${image.image_id || image.path || index}`,
      image_id: image.image_id,
      path: image.path,
      mime: image.mime || null,
      previewUrl: image.previewUrl,
    })));
    onBeginEditAnnotations?.(message);
    setEditing(true);
  }

  function cancelEditing() {
    for (const image of draftImages) {
      if (image.file && image.previewUrl) URL.revokeObjectURL(image.previewUrl);
    }
    setDraftImages([]);
    setDraftReferences([]);
    setDraftSkillName('');
    onEndEditAnnotations?.(message.id);
    setEditing(false);
    setActionError('');
  }

  function saveEdit() {
    const composed = composeEditedMessage({ draft, references: draftReferences, selectedSkillName: draftSkillName, skills });
    const imageAttachments = draftImages.map((image) => ({
      ...(image.image_id ? { image_id: image.image_id } : {}),
      ...(image.file ? { file: image.file } : {}),
      path: image.path || '',
      mime: image.mime || null,
      previewUrl: image.previewUrl || null,
    }));
    const annotations = draftAnnotations.map((item) => ({ ...item }));
    return perform(
      () => onEdit(composed, message, { message: composed, imageAttachments, annotations }),
      () => onEndEditAnnotations?.(message.id),
    );
  }

  // 只展示本任务成功生图的结构化绑定，既不依赖正文路径，也不猜历史图片。
  const answerImages = React.useMemo(() => {
    if (!isAgent || !Array.isArray(message.answerImages)) return [];
    return message.answerImages
      .filter((img) => img && (img.previewUrl || img.path))
      .map((img) => ({
        ...img,
        previewUrl: img.previewUrl || chatImagePreviewUrl(img, message.conversationId),
      }));
  }, [isAgent, message.answerImages, message.conversationId]);

  const imageAttachments = messageImages.length > 0 ? (
        <div className="chat-message-images" aria-label={uiText('Attached images')}>
          {messageImages.map((img, idx) => (
            <div key={img.image_id || `${idx}`} className="chat-message-image">
              <ChatImageThumb image={img} onPreview={onPreviewImage} />
            </div>
          ))}
        </div>
      ) : null;

  return (
    <div data-message-id={message.id} className={`chat-message-row ${message.role}${message.streaming ? ' is-streaming' : ''}`}>
        <div
          className={`chat-bubble message-shell ${isAgent ? 'agent-response' : ''} ${message.status || ''}`}>
          {!isUser ? (
            <div className="chat-bubble-meta">
              <span className="chat-bubble-meta-main">
                <span className="chat-speaker-avatar agent-speaker-avatar" aria-hidden="true">
                  {message.modelId ? <ProviderIcon provider={message.modelProvider} modelId={message.modelId} /> : <AgentAvatar agentId={message.agentId || ''} size="meta" />}
                </span>
                <span>{agentName || 'Assistant'}</span>
              </span>
          {showTimelineToggle ? (
            <ChatTimelineCollapsed
              onExpand={toggleTrace}
              loading={traceLoad === 'loading'}
              label={elapsed}
              expanded={traceExpanded}
            />
          ) : null}
          {/* 首字未到（排队/建连/模型首字等待期）不显示计时器 */}
          {traceForcedOpen && firstTokenMs ? <ChatTimelineElapsedPill label={elapsed} /> : null}
          {!traceForcedOpen && !showTimelineToggle && elapsed ? <ChatTimelineElapsedPill label={elapsed} /> : null}
          {hookRuns?.length > 0 && <ChatHookButton runs={hookRuns} expanded={hooksExpanded}
            onToggle={() => setHooksExpanded(value => !value)} />}
            </div>
          ) : <div className="chat-bubble-meta user-speaker-meta">
            {!editing && userContent.references.length > 0 && <div className="chat-message-files" aria-label={uiText('Referenced files and folders')}>
              {userContent.references.map((text, index) => <AttachmentFileChip key={`${index}:${text}`}
                attachment={localPathReference(text)} pathReference />)}
            </div>}
            {!editing && imageAttachments}
            <span className="chat-bubble-meta-main">
              <span>{uiText('You')}</span>
              <span className="chat-speaker-avatar" aria-hidden="true"><UserRound size={18} strokeWidth={1.75} /></span>
            </span>
          </div>}
          <div className={`message-speech-body${editing ? ' is-editing' : ''}`} hidden={isUser && !bodyText && !draftAnnotations.length && !editing}>
          {isUser && draftAnnotations.length > 0 && <div className="haish-sent-annotations" aria-label={uiText('Quoted comments')}>
            {draftAnnotations.map((item, index) => <QuoteBlock key={item.id} item={item} index={annotationNumbers?.get(item.id) ?? index + 1} onJump={onAnnotationJump}
              onEdit={editing ? onEditAnnotation : undefined}
              onRemove={editing ? onRemoveEditAnnotation : undefined} />)}
          </div>}
          {!isUser ? imageAttachments : null}
          {hooksExpanded && hookRuns?.length > 0 && <HookRunList runs={hookRuns} />}
          {tracePending && traceLoad === 'failed' && (
            <ErrorState variant="inline" title={uiText('Could not load steps. Click the timer to retry.')} />
          )}
          {showTimelineExpanded ? (
            <ChatAgentTimeline
              items={timeline}
              streaming={message.streaming}
              latestTodos={message.traceLatestTodos || null}
              conversationId={message.conversationId || ''}
              taskId={message.taskId || ''}
              mcpUserInput={mcpUserInput}
              onPreviewImage={onPreviewImage}
            />
          ) : null}
          {editing ? (
            <EditMessage value={draft} onValueChange={setDraft} busy={actionBusy} disabled={actionsDisabled}
              images={draftImages} onRemoveImage={removeDraftImage} onPreviewImage={onPreviewImage}
              skills={skills} selectedSkillName={draftSkillName} onSelectedSkillChange={setDraftSkillName}
              pathReferences={draftReferences.map((text) => ({ text, attachment: localPathReference(text) }))}
              onRemoveReference={(index) => setDraftReferences((previous) => previous.filter((_, itemIndex) => itemIndex !== index))}
              onAddReferences={(references) => setDraftReferences((previous) => [...previous, ...references])}
              onAddImageFiles={addDraftImages}
              annotationCount={draftAnnotations.length}
              maxLength={5000}
              pathLimitNotice={PATH_LIMIT_NOTICE}
              getTransferredLocalPaths={transferredLocalPaths}
              splitPathReferences={splitPathReferences}
              splitPathReferenceDraft={splitPathReferenceDraft}
              pastedImageFiles={pastedImageFiles}
              onToast={onToast}
              onCancel={cancelEditing} onSave={saveEdit} />
          ) : isAgent && message.status === 'failed' ? (
            <ErrorState title={uiText('Task failed')} detail={[message.text, actionError].filter(Boolean).join('\n')} retrying={actionBusy || retryPending}
              disabled={actionsDisabled} onRetry={onRetry ? () => perform(() => onRetry(message)) : undefined} />
          ) : isAgent ? (
            <FinalAnswerMarkdown source={answerText} streaming={message.streaming} sourceMessageId={message.status === 'done' ? message.messageId : undefined} />
          ) : bodyText ? (
            <div className="chat-bubble-text">
              {(isUser || message.markdown) && Markdown
                ? <Markdown source={String(bodyText)} hardBreaks={isUser} />
                : <span className="chat-stream-text">{bodyText}</span>}
            </div>
          ) : null}
          {isAgent && message.status === 'done' && !message.streaming && answerImages.length > 0 ? (
            <div className="chat-message-images chat-answer-images" aria-label={uiText('Generated images')}>
              {answerImages.map((img, idx) => (
                <div key={img.image_id || img.path || idx} className="chat-message-image">
                  <ChatImageThumb image={img} onPreview={onPreviewImage} />
                </div>
              ))}
            </div>
          ) : null}
          {showChangedFiles ? (
            <FileTree
              nodes={changedFiles.nodes}
              visibleCount={changedFiles.nodes.length}
              totalAdditions={changedFiles.totalAdditions}
              totalDeletions={changedFiles.totalDeletions}
              onPreviewRequest={requestPreviewDiff}
            />
          ) : null}
          </div>
          {actionError && !(isAgent && message.status === 'failed') ? <ErrorState variant="inline" detail={actionError} /> : null}
        </div>
      {(messageClock || copyText || onRetry || onFork || onEdit) && !editing ? (
        <div className="chat-message-actions">
          {isUser && messageClock ? <span className="chat-bubble-clock">{messageClock}</span> : null}
          {copyText ? <CopyMessageButton copied={copied} onCopy={handleCopy} /> : null}
          {onFork ? <PortalTooltip text={uiText('Branch into new chat')} position="above"><button type="button" className="chat-bubble-copy message-turn-action" aria-label={uiText('Branch into new chat')} disabled={actionBusy} onClick={() => perform(() => onFork(message))}>{actionBusy ? <LoaderCircle size={14} /> : <Split size={16} strokeWidth={1.75} style={{ transform: 'rotate(90deg)' }} />}</button></PortalTooltip> : null}
          {onEdit ? <PortalTooltip text={uiText('Edit message')} position="above"><button type="button" className="chat-bubble-copy message-turn-action" aria-label={uiText('Edit message')} disabled={actionsDisabled || actionBusy} onClick={startEditing}><Pencil size={15} /></button></PortalTooltip> : null}
          {onRetry && message.status !== 'failed' ? (
            <PortalTooltip text={uiText('ReRun')} position="above">
              <button
                type="button"
                className="chat-bubble-copy"
                onClick={onRetry}
                aria-label={uiText('ReRun this node')}
              >
                <AppIcon name="retry" size={15} />
              </button>
            </PortalTooltip>
          ) : null}
          {!isUser && messageClock ? <span className="chat-bubble-clock">{messageClock}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

export const ChatMessageRow = React.memo(
  ChatMessageRowComponent,
  (previous, next) => (
    previous.message === next.message
    && previous.hookRuns === next.hookRuns
    && previous.onLoadTaskSteps === next.onLoadTaskSteps
    && previous.annotationNumbers === next.annotationNumbers
    && previous.editingAnnotations === next.editingAnnotations
    && previous.onBeginEditAnnotations === next.onBeginEditAnnotations
    && previous.onEditAnnotation === next.onEditAnnotation
    && previous.onRemoveEditAnnotation === next.onRemoveEditAnnotation
    && previous.onEndEditAnnotations === next.onEndEditAnnotations
    && previous.onPreviewImage === next.onPreviewImage
    && previous.onRetry === next.onRetry
    && previous.onFork === next.onFork
    && previous.onEdit === next.onEdit
    && previous.skills === next.skills
    && previous.onAnnotationJump === next.onAnnotationJump
    && previous.onToast === next.onToast
    && previous.actionsDisabled === next.actionsDisabled
    && previous.retryPending === next.retryPending
    && previous.forceTraceOpen === next.forceTraceOpen
    && previous.mcpUserInput === next.mcpUserInput
  ),
);
