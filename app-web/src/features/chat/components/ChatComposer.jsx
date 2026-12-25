import { GlassButton } from '../../../shared/ui/liquid-glass/glass-button';
import './chat-provider-glass.css';
import { translate as uiText, uiFormat, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import { useProviderModels } from '../../../shared/lib/useProviderModels.js';
import React from 'react';
import { useLocale } from '../../../shared/lib/locale.js';
import { ImagePreviewOverlay } from '../../../shared/ui/ImagePreviewOverlay.jsx';
import { PortalTooltip } from '../../../shared/ui/PortalTooltip.jsx';
import { ErrorState } from '../../../shared/ui/agent-elements/ErrorState.jsx';
import { firstPastedDocument } from '../model/document-paste.js';
import { composePathReferenceDraft, splitPathReferenceDraft, transferredLocalPaths } from '../model/path-references.js';
import { resolveSendGate } from '../model/send-gate.js';
import {
  extractAgentSkillInvocation,
  matchingAgentSkills,
  withSelectedSkillInstruction,
} from '../../../core/agent-settings.js';
import { formatContextUsageLabel } from '../../../shared/lib/message-format.js';
import { BoundedCache } from '../../../shared/lib/bounded-cache.js';
import { contextSectorPath } from '../../../shared/lib/context-usage-ring.js';
import {
  usePersistentRunConfig,
} from '../hooks/useRunConfig.js';
import { DEFAULT_AGENT_OPTIONS } from '../../../core/run-catalog.js';
import { executionConfigError } from '../../../core/execution-config.js';
import { nodeRuntimeConfigsForWorkflow } from '../../../core/node-runtime-config.js';
import { ApprovalModePicker, AgentPicker } from './ModelPickers.jsx';
import { AttachmentChips } from './composer/AttachmentChips.jsx';
import { ComposerToolbar } from './composer/ComposerToolbar.jsx';
import { SendControls } from './composer/SendControls.jsx';
import {
  CHAT_IMAGE_ACCEPTED_MIME,
  CHAT_IMAGE_MAX_BYTES,
  EMPTY_ANNOTATIONS,
  EMPTY_HISTORY,
  EMPTY_SKILLS,
  PATH_LIMIT_NOTICE,
  pastedImageFiles,
  promptAfterSkillToken,
} from './composer/shared.js';
import { useConversationRunConfig } from '../../conversations/hooks/useConversationRunConfig.js';
import { useSchedules } from '../../schedules/hooks/useSchedules.js';
import { scheduleInvocation, scheduleMenuItems } from '../../../core/schedule.js';
import { useComposerHistory } from '../hooks/useComposerHistory.js';
import { useComposerDraft } from '../hooks/useComposerDraft.js';
import { LexicalComposerInput } from './LexicalComposerInput.jsx';
import { GOAL_COMMAND, goalInvocation, goalMenuItems } from '../model/goal-command.js';
import { useChildAgents } from './ChildAgents.jsx';
import { ComposerSkillMenu } from './ComposerSkillMenu.jsx';
import { ComposerPet } from './ComposerPet.jsx';
import { ComposerBorderBeam } from '../../../shared/ui/MotionEffects.jsx';

/**
 * 输入框只有这一套：聊天详情和工作流运行时（Task Delegation）共用本组件。
 * 两个使用方传的是同一份草稿（AppShell 的 chatDraft），差别只在：
 * - agent 列表（聊天是 agent，工作流是 workflow）与选择回调；
 * - `skills` / `history` / `beforeInput` / `pendingCommentCount` 这些聊天独有的东西
 *   （工作流不传，就没有技能菜单、没有 ↑ 历史、没有批注）；
 * - `allowRuntimeInput`：聊天在跑的时候可以把新输入当纠偏指令发出去，工作流不发（只给 Stop）。
 */
const CONTINUATION_MESSAGE = '继续执行任务';

export function ChatComposer({
  scopeId,
  draftScopeId,
  draft: draftProp,
  onDraftChange: onDraftChangeProp,
  onSend,
  onFollowUp,
  queueEditorRef,
  onGoalCommand,
  onStop,
  onSent,
  activeTaskText,
  continuationTaskId = null,
  petRunState = 'idle',
  petActivityState = null,
  petTask = null,
  queuedMessageCount = 0,
  petProjectObstacle = false,
  running = false,
  disabled = false,
  submitPending = false,
  stopError = '',
  idlePlaceholder = 'Ask, draft, or delegate',
  disabledPlaceholder = '',
  allowRuntimeInput = true,
  executionMode = 'chat',
  prepareSubmit,
  pendingCommentCount = 0,
  beforeInput = null,
  attachment,
  contextTask,
  onClearContextTask,
  uploading = false,
  onSelectFile,
  onClearFile,
  imageStore,
  onPreviewImage,
  history = EMPTY_HISTORY,
  conversationId,
  ownerId = '',
  approvalDraft = false,
  providerOptions = [],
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
  selectionStorageKey = '',
  onRunConfigChange,
  onAgentChange,
  onToast,
  contextUsage,
  inputRef: inputRefProp,
  scheduleNodeRuntimeConfigs,
  onRestoreNodeConfigs,
}) {
  useUiLocale();
  const { t } = useLocale();
  const [editorHeight, setEditorHeight] = React.useState(null);
  const resizeDragRef = React.useRef(null);
  const clampEditorHeight = (height) => Math.round(Math.max(24, Math.min(height, Math.max(24, window.innerHeight * 0.6))));
  const schedules = useSchedules();
  const resolvedProviderOptions = Array.isArray(providerOptions) && providerOptions.length > 0
    ? providerOptions
    : [];
  const resolvedAgentOptions = Array.isArray(agentOptions) && agentOptions.length > 0 ? agentOptions : DEFAULT_AGENT_OPTIONS;
  const resolvedDefaultAgentId = defaultAgentId || resolvedAgentOptions[0]?.id || DEFAULT_AGENT_OPTIONS[0].id;
  // 未受控时（调用方不传 draft）直接订阅草稿 store：击键只重渲染 composer，
  // Chat 草稿跟会话走（materialize 时 rekey），Workflow 草稿优先跟任务走。
  const inputScopeId = draftScopeId || scopeId;
  const composerDraft = useComposerDraft({ conversationId, draftScopeId, scopeId, draftProp, onDraftChangeProp });
  const [runtimeInputPending, setRuntimeInputPending] = React.useState(false);
  const [goalPending, setGoalPending] = React.useState(false);
  const goalPendingRef = React.useRef(false);
  const [skillSelection, setSkillSelection] = React.useState({ scope: '', name: '' });
  // Skill 选择按「会话」缓存：切走再切回来要跟草稿文字一样原样回来。
  // 但也不能跟着 composer scope 走——draft 的 scope 按项目固定（为了留住未发文本），
  // 换到同一项目里的另一张新会话时，上一张的 skill token 不能跟过去。
  const skillScopeId = conversationId || scopeId;
  const skillScopeIdRef = React.useRef(skillScopeId);
  skillScopeIdRef.current = skillScopeId;
  const skillByConversationRef = React.useRef(null);
  if (!skillByConversationRef.current) skillByConversationRef.current = new BoundedCache(50);
  const selectedSkillName = skillSelection.scope === skillScopeId
    ? skillSelection.name
    : (skillByConversationRef.current.get(skillScopeId) || '');
  const setSelectedSkillName = React.useCallback((name) => {
    const scope = skillScopeIdRef.current;
    if (name) skillByConversationRef.current.set(scope, name);
    else skillByConversationRef.current.delete(scope);
    setSkillSelection({ scope, name });
  }, []);
  const [goalSelection, setGoalSelection] = React.useState(null);
  const goalByConversationRef = React.useRef(null);
  if (!goalByConversationRef.current) goalByConversationRef.current = new BoundedCache(50);
  const goalSelected = goalSelection?.scope === skillScopeId
    ? goalSelection.selected
    : goalByConversationRef.current.get(skillScopeId) === true;
  const setGoalSelected = React.useCallback((selected) => {
    if (selected) goalByConversationRef.current.set(skillScopeId, true);
    else goalByConversationRef.current.delete(skillScopeId);
    setGoalSelection({ scope: skillScopeId, selected });
  }, [skillScopeId]);
  const [skillMenuIndex, setSkillMenuIndex] = React.useState(0);
  const [skillMenuDismissed, setSkillMenuDismissed] = React.useState(false);
  const selectedSkillNameRef = React.useRef('');
  const skillSelectionPendingRef = React.useRef(false);
  const { draft, setDraft, navigate: navigateHistory, restore: restoreHistory } = useComposerHistory({
    scopeId: inputScopeId, draft: composerDraft.draft,
    onDraftChange: composerDraft.onDraftChange, history,
  });
  const currentDraftRef = React.useRef(draft);
  currentDraftRef.current = draft;
  const localInputRef = React.useRef(null);
  const inputRef = inputRefProp || localInputRef;
  const children = useChildAgents(conversationId, draft, inputRef, onToast, () => {
    setGoalSelected(false);
    setSelectedSkillName('');
    selectedSkillNameRef.current = '';
    skillSelectionPendingRef.current = false;
  }, queuedMessageCount);
  const suppressSubmitUntilRef = React.useRef(0);
  const submissionOwnerRef = React.useRef({ scopeId: inputScopeId });
  if (submissionOwnerRef.current.scopeId !== inputScopeId) submissionOwnerRef.current = { scopeId: inputScopeId };
  const submissionOwner = submissionOwnerRef.current;
  const submissionRef = React.useRef(null);
  const [waitingOwner, setWaitingOwner] = React.useState(null);
  const waitingForSend = waitingOwner === submissionOwner;
  const submissionContextRef = React.useRef(null);
  submissionContextRef.current = { owner: submissionOwner, running, disabled, submitPending, stopError };
  const submissionMountedRef = React.useRef(false);
  React.useEffect(() => {
    submissionMountedRef.current = true;
    return () => { submissionMountedRef.current = false; };
  }, []);
  const runConfig = usePersistentRunConfig({
    selectionStorageKey,
    providerOptions: resolvedProviderOptions,
    agentOptions: resolvedAgentOptions,
    defaultAgentId: resolvedDefaultAgentId,
  });
  const { providerId, legacyProvider, modelId: selectedModelId, agentId, reasoningEffort, restoreConfig } = runConfig;
  const effectiveAgentId = agentId;
  const currentSelection = resolvedAgentOptions.find((item) => item.id === effectiveAgentId);
  const resolvedSkills = currentSelection?.skills || EMPTY_SKILLS;
  const selectedSkill = resolvedSkills.find((skill) => skill.name === selectedSkillName) || null;
  const composerContent = React.useMemo(() => splitPathReferenceDraft(draft), [draft]);
  const matchingSkills = React.useMemo(
    () => goalMenuItems(composerContent.text, scheduleMenuItems(composerContent.text, matchingAgentSkills(composerContent.text, resolvedSkills), Boolean(schedules)), executionMode === 'chat' && Boolean(onGoalCommand)),
    [composerContent.text, resolvedSkills, schedules, executionMode, onGoalCommand],
  );
  const selectedCommand = goalSelected && executionMode === 'chat' && onGoalCommand ? GOAL_COMMAND : null;
  const skillMenuOpen = Boolean(!children.targeted && matchingSkills?.length && !selectedSkill && !selectedCommand && !skillMenuDismissed);
  const goal = executionMode === 'chat' && onGoalCommand && !selectedSkill
    ? (selectedCommand ? { prompt: composerContent.text.trim() } : goalInvocation(composerContent.text))
    : null;
  const skillMenuRef = React.useRef(null);
  React.useEffect(() => {
    skillMenuRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [skillMenuIndex, skillMenuOpen]);
  const canUploadDocuments = currentSelection?.canUploadDocuments === true;
  const currentProvider = resolvedProviderOptions.find((item) => item.id === providerId);
  const providerModels = useProviderModels(executionMode === 'bot' ? null : currentProvider);
  const modelId = selectedModelId || (!runConfig.serverSelection ? providerModels.defaultModelId : '') || '';
  const modelLoading = providerModels.loading;
  const providerRequest = currentProvider?.id || '';
  const providerConfigured = Boolean(currentProvider && providerRequest);
  const sendModelId = modelId;
  const modelConfigError = executionConfigError({ executionMode, provider: executionMode === 'bot' ? null : providerId, legacyProvider: executionMode === 'bot' ? null : legacyProvider, modelId: executionMode === 'bot' ? null : sendModelId,
    workflow: currentSelection, nodeRuntimeConfigs: scheduleNodeRuntimeConfigs || {}, providerOptions: resolvedProviderOptions });
  const normalizedNodeConfigs = nodeRuntimeConfigsForWorkflow(currentSelection, scheduleNodeRuntimeConfigs || {}, resolvedProviderOptions);

  const configSync = useConversationRunConfig({
    sync: schedules?.configSync, conversationId: schedules?.currentConversationId, scopeId,
    loading: modelLoading,
    saveBlockedReason: modelConfigError,
    validateConfig: (saved) => executionConfigError({ executionMode: saved.execution_mode,
      provider: saved.llm_config_id, legacyProvider: saved.provider, modelId: saved.model_id,
      workflow: currentSelection, nodeRuntimeConfigs: saved.node_runtime_configs || {}, providerOptions: resolvedProviderOptions }),
    readOnly: running || submitPending || waitingForSend || goalPending || agentLocked,
    initialAgentId: executionMode === 'chat' ? lockedAgentId : '',
    hasSentMessage,
    onAgentSaved: onAgentChange,
    onToast,
    // Preserve the restored identity even before Settings loads or if it was removed.
    // Availability gates sending/saving; it must never erase the server selection.
    config: { llm_config_id: executionMode === 'bot' ? null : providerId, ...(executionMode !== 'bot' && legacyProvider ? { provider: legacyProvider } : {}), model_id: executionMode === 'bot' ? null : modelId, reasoning_effort: executionMode === 'bot' ? null : reasoningEffort, execution_mode: executionMode, use_history: true,
      ...(executionMode === 'bot' ? { workflow_id: effectiveAgentId, node_runtime_configs: normalizedNodeConfigs } : { agent_id: effectiveAgentId }) },
    restore: (config) => { restoreConfig(config); onRestoreNodeConfigs?.(config.node_runtime_configs || {}, config.workflow_id); },
  });
  async function changeAgent(nextId) {
    if (nextId === effectiveAgentId) return;
    try {
      await configSync.changeAgent(nextId);
    } catch { /* The hook reports switch failures through the shared toast. */ }
  }
  React.useEffect(() => { if (executionMode === 'bot') onAgentChange?.(effectiveAgentId); }, [effectiveAgentId, onAgentChange, executionMode]);
  React.useEffect(() => {
    // Retry needs the same guarded save even for a missing/unavailable route.
    // Dropping the handle turns a concrete validation error into a permanent
    // "wait for configuration" failure; ensureSaved remains the authority.
    onRunConfigChange?.({ provider: providerRequest, modelId, reasoningEffort,
      agentId: effectiveAgentId, ensureSaved: configSync.ensureSaved });
  }, [onRunConfigChange, providerRequest, modelId, reasoningEffort, effectiveAgentId, configSync]);

  // Switching conversations restores that conversation's own skill choice;
  // only the transient menu/pending state is dropped.
  React.useEffect(() => {
    selectedSkillNameRef.current = selectedSkillName;
    skillSelectionPendingRef.current = false;
    setSkillMenuDismissed(false);
  }, [skillScopeId, selectedSkillName]);

  React.useEffect(() => {
    // 后台重读 agent 目录时 skills 会短暂为空，刷新失败也会为空；这两种情况都不能把用户
    // 已选的 skill token 静默清掉（清掉后这条消息就不带 skill 指令了）。只有拿到当前 agent
    // 的真实列表、且里面确实没有它时才清。
    if (selectedSkillName && resolvedSkills.length
      && !resolvedSkills.some((skill) => skill.name === selectedSkillName)) {
      setSelectedSkillName('');
      selectedSkillNameRef.current = '';
      skillSelectionPendingRef.current = false;
    }
  }, [resolvedSkills, selectedSkillName, setSelectedSkillName]);

  const [localPreviewImage, setLocalPreviewImage] = React.useState(null);
  const closeLocalPreview = React.useCallback(() => setLocalPreviewImage(null), []);
  const previewComposerImage = React.useCallback((image) => {
    if (onPreviewImage) { onPreviewImage(image); return; }
    const src = image?.src || image?.previewUrl || image?.path || '';
    if (src) setLocalPreviewImage({ src, title: image?.title || image?.name || image?.path || 'image' });
  }, [onPreviewImage]);
  const [, refreshImages] = React.useReducer((value) => value + 1, 0);
  const localImageDrafts = React.useRef(new Map());
  const imageStoreRef = imageStore || localImageDrafts.current;
  const currentComposerScopeRef = React.useRef(scopeId);
  currentComposerScopeRef.current = scopeId;
  const composerImages = imageStoreRef.get(scopeId) || [];
  const setComposerImages = (update) => {
    const previous = imageStoreRef.get(scopeId) || [];
    const next = typeof update === 'function' ? update(previous) : update;
    if (next.length) imageStoreRef.set(scopeId, next);
    else imageStoreRef.delete(scopeId);
    refreshImages();
  };

  React.useImperativeHandle(queueEditorRef, () => function restore({ text, images }) {
    // Capture the original scope before DELETE; don't focus a different conversation.
    const append = previous => [previous, text].filter(Boolean).join('\n');
    if (text) setDraft(draftProp === undefined ? append : append(currentDraftRef.current));
    if (images.length) setComposerImages(previous => [...previous, ...images]);
    if (queueEditorRef.current === restore) requestAnimationFrame(() => inputRef.current?.focusAtEnd?.());
  }, [conversationId, scopeId, inputScopeId, draftProp === undefined, imageStoreRef]);

  function attachImageFile(file) {
    if (!file) return;
    const id = `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (!CHAT_IMAGE_ACCEPTED_MIME.has((file.type || '').toLowerCase())) {
      setComposerImages((prev) => [...prev, {
        id,
        file,
        previewUrl: '',
        uploading: false,
        error: 'Unsupported image type. Use PNG, JPEG, WebP, or GIF.',
      }]);
      // The chip already carries the red state; the toast is the global half of
      // the same rejection so the drop does not look like it silently vanished.
      onToast?.('warn', 'Unsupported image type. Use PNG, JPEG, WebP, or GIF.');
      return;
    }
    if (file.size > CHAT_IMAGE_MAX_BYTES) {
      setComposerImages((prev) => [...prev, {
        id,
        file,
        previewUrl: '',
        uploading: false,
        error: uiFormat('File too large (>{size} MiB)', { size: Math.round(CHAT_IMAGE_MAX_BYTES / 1024 / 1024) }),
      }]);
      onToast?.('warn', uiFormat('File too large (>{size} MiB). Choose a smaller image.', { size: Math.round(CHAT_IMAGE_MAX_BYTES / 1024 / 1024) }));
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setComposerImages((prev) => [...prev, { id, file, previewUrl, uploading: false }]);
  }

  function removeComposerImage(id) {
    setComposerImages((prev) => {
      const target = prev.find((img) => img.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((img) => img.id !== id);
    });
  }

  function handleComposerPaste(event) {
    const imageFiles = pastedImageFiles(event.clipboardData);

    if (imageFiles.length === 0) {
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      const document = canUploadDocuments && firstPastedDocument(clipboard);
      if (document) {
        event.preventDefault();
        if (!disabled && !submitPending && !running && !uploading) onSelectFile?.(document, effectiveAgentId);
        return;
      }
      const pathText = transferredLocalPaths(clipboard);
      if (pathText) {
        event.preventDefault();
        insertLocalPaths(pathText);
      }
      return;
    }
    event.preventDefault();
    if (imageStore) imageFiles.forEach((file) => attachImageFile(file));
    const paths = transferredLocalPaths(event.clipboardData);
    if (paths) insertLocalPaths(paths);
  }

  function handleComposerDrop(event) {
    const files = Array.from(event.dataTransfer?.files || []);
    const paths = transferredLocalPaths(event.dataTransfer);
    if (!files.length && !paths) return;
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    if (imageStore) files.filter((file) => (file.type || '').toLowerCase().startsWith('image/')).forEach(attachImageFile);
    if (paths) insertLocalPaths(paths);
    else if (files.some((file) => !String(file.type || '').startsWith('image/'))) {
      onToast?.('warn', 'Local path unavailable. Copy the full path and paste it instead.');
    }
  }

  function insertLocalPaths(text) {
    if (disabled) return;
    if (!inputRef.current?.insertText(text)) {
      onToast?.('warn', PATH_LIMIT_NOTICE);
    }
  }

  function handleComposerDragOver(event) {
    if (Array.from(event.dataTransfer?.items || []).some((it) => it.kind === 'file')) {
      event.preventDefault();
    }
  }

  const imagesUploading = composerImages.some((img) => img.uploading);
  const readyImages = composerImages
    .filter((img) => (img.file || img.imageId) && !img.error)
    .map((img) => ({
      image_id: img.imageId,
      file: img.file,
      path: img.path,
      mime: img.mime,
      previewUrl: img.previewUrl || null,
    }));
  const continuationAvailable = Boolean(continuationTaskId && !goal && !selectedSkill
    && !draft.trim() && composerImages.length === 0 && !pendingCommentCount && !attachment && !uploading);
  const hasComposerPayload = Boolean(selectedCommand || draft.trim() || composerImages.length > 0 || pendingCommentCount || continuationAvailable);
  const canSubmitPayload = Boolean((selectedCommand || draft.trim() || readyImages.length > 0 || pendingCommentCount || continuationAvailable)
    && !imagesUploading);

  const usedTokens = Math.max(0, Math.round(Number(contextUsage?.usedTokens) || 0));
  const totalTokens = Math.max(0, Math.round(Number(contextUsage?.totalTokens) || 0));
  const contextRatio = Math.max(0, Math.min(1, Number(contextUsage?.ratio) || (totalTokens > 0 ? usedTokens / totalTokens : 0)));
  const visibleContextRatio = usedTokens > 0 ? Math.max(contextRatio, 0.01) : 0;
  const contextTooltip = `${formatContextUsageLabel(usedTokens, totalTokens, { estimated: Boolean(contextUsage?.estimated) })}${contextUsage?.overLimit ? ` · ${uiText('Over limit')}` : ''}`;
  const contextSector = contextSectorPath(visibleContextRatio);
  const runConfigReadOnly = running || submitPending || waitingForSend || goalPending || configSync.pending || !configSync.ready;
  const runConfigDisabled = !runConfigReadOnly && (disabled || submitPending);
  // 「能不能发 / 为什么不能发」只有一份判据（model/send-gate.js）：按钮禁用态和这里的
  // 提示文案必须同源，否则会出现「有提示却能点」或者「按钮灰着、回车能发」的分裂。
  const sendGate = resolveSendGate({
    disabled, waitingForSend, goalPending, canSubmitPayload, modelConfigError, goal,
    configReady: configSync.ready,
    selectionDisabled: Boolean(currentSelection?.disabled),
  });
  // The send/stop metal ring is a state signal, not decoration: it lights up as
  // soon as the composer holds something sendable (typed text, images, or
  // annotation drafts) and keeps running while work is in flight. Gating on
  // `running || submitPending` alone left the button visually dead for the
  // whole time the user was typing — the ring only appeared after the send.
  const sendBeamActive = running || submitPending || hasComposerPayload;
  const placeholder = submitPending ? 'Preparing conversation...'
      : uploading ? 'Document is processing. Please wait...'
        : disabled ? (disabledPlaceholder || idlePlaceholder)
          : running && allowRuntimeInput ? 'Add instructions while the assistant is working...'
            : idlePlaceholder;

  const restoreActiveTaskText = React.useCallback((value = activeTaskText) => {
    const text = String(value || '').trim();
    if (!text) return;
    skillSelectionPendingRef.current = false;
    setDraft(text);
    requestAnimationFrame(() => {
      inputRef.current?.focusAtEnd?.();
    });
  }, [activeTaskText, setDraft, inputRef]);

  const stopAndRestore = React.useCallback(() => {
    const restoreText = onStop?.();
    if (restoreText) restoreActiveTaskText(restoreText);
  }, [onStop, restoreActiveTaskText]);

  function handleStopPress(event) {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    suppressSubmitUntilRef.current = Date.now() + 700;
    stopAndRestore();
  }

  function handleStopKey(event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    handleStopPress(event);
  }

  React.useEffect(() => {
    if (children.targeted || (!running && !submitPending && !stopError)) return undefined;
    function handleEscape(event) {
      if (event.key !== 'Escape' || event.isComposing || event.target.closest?.('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      stopAndRestore();
    }
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [children.targeted, running, submitPending, stopError, stopAndRestore]);

  // 一次被接受的发送会消耗掉输入框里的整份载荷——纠偏指令也一样：它带着同一份图片草稿
  // 进了运行中的任务，图片如果留在这里，就是「同一张图还躺在输入框里等下一次误发」。
  // 只丢 store 里的条目、不 revoke blob URL：刚发出的那条消息的缩略图还要靠它。
  const clearComposerAfterSend = () => {
    setComposerImages((previous) => previous.filter((image) => !composerImages.some((sent) => sent.id === image.id)));
    if (currentComposerScopeRef.current !== scopeId) return;
    onSent?.();
    // The submitted payload is frozen at click; edits made while saving belong
    // to the next draft, not to this send and must not be cleared on acceptance.
    if (currentDraftRef.current !== draft) return;
    setSkillMenuDismissed(false);
    setGoalSelected(false);
    setDraft('');
    setSelectedSkillName('');
    selectedSkillNameRef.current = '';
    skillSelectionPendingRef.current = false;
  };

  async function submit(e) {
    e?.preventDefault();
    e?.stopPropagation?.();
    if (Date.now() < suppressSubmitUntilRef.current || submissionRef.current?.owner === submissionOwner) return;
    if (stopError || disabled || submitPending || runtimeInputPending || goalPendingRef.current) return;
    if (!canSubmitPayload) {
      // 只选了 skill、还没写内容：不要静默吞掉回车。
      if (selectedSkill) onToast?.('warn', 'Type a message after the skill, then press Enter.');
      return;
    }
    const operation = { owner: submissionOwner };
    submissionRef.current = operation;
    setWaitingOwner(submissionOwner);
    try { await submitPayload(submissionOwner); } finally {
      if (submissionRef.current === operation) {
        submissionRef.current = null;
        setWaitingOwner(null);
      }
    }
  }

  async function submitPayload(owner) {
    if (children.targeted) {
      if (!draft.trim() || selectedSkill || selectedCommand || composerImages.length || attachment || pendingCommentCount || composerContent.references.length) {
        onToast?.('warn', '子智能体仅接收文本指令'); return;
      }
      if (await children.send() && submissionContextRef.current.owner === owner && currentDraftRef.current === draft) {
        setDraft('');
      }
      return;
    }
    if (goal?.prompt && modelConfigError) return;
    // Ordinary sends carry the selection at click time. Saving UI preferences
    // is independent of submitting a message; the server validates this snapshot.
    let savedConfig = executionMode === 'bot'
      ? { workflow_id: effectiveAgentId, node_runtime_configs: structuredClone(normalizedNodeConfigs) }
      : { agent_id: effectiveAgentId, llm_config_id: providerRequest, model_id: sendModelId, reasoning_effort: reasoningEffort };
    if (goal?.prompt) {
      // 预检失败就不发：配置保存失败的那次操作自己已经 toast 过（persist 的 catch 与
      // changeAgent 的 catch 都会提示），这里再报一次是重复。所以这里保持静默。
      // 已知缺口：persist 失败后虽然会把选择回滚，但 error 状态没清，下一次
      // ensureSaved 会撞上它直接抛错——表现是「回滚之后按发送仍然没反应」。
      try { savedConfig = await configSync.ensureSaved(); } catch { return; }
      const current = submissionContextRef.current;
      if (!submissionMountedRef.current || current.owner !== owner || current.disabled || current.submitPending || current.stopError || (!running && current.running)) return;
      if (currentSelection?.disabled) return;
    }
    if (skillSelectionPendingRef.current) return;
    if (goalPendingRef.current) return;
    const text = draft.trim();
    if (goal) {
      if (disabled || submitPending || runtimeInputPending || goalPendingRef.current || uploading || imagesUploading) return;
      if (!goal.prompt && (attachment || readyImages.length || composerContent.references.length)) {
        onToast?.('warn', 'Add a task description after /goal before sending attachments or references.'); return;
      }
      const goalPrompt = composePathReferenceDraft(goal.prompt, composerContent.references);
      const prepared = prepareSubmit?.(goalPrompt, composerContent) || null;
      if (prepared?.error) return;
      goalPendingRef.current = true;
      setGoalPending(true);
      try {
        let consumed = false;
        const consume = () => {
          if (consumed) return;
          consumed = true;
          clearComposerAfterSend();
          prepared?.onAccepted?.();
          onClearFile?.();
        };
        const accepted = await onGoalCommand({
          onAccepted: consume,
          prompt: goalPrompt, attachment, images: readyImages, annotations: prepared?.annotations || EMPTY_ANNOTATIONS,
          runConfig: { ...(savedConfig || { llm_config_id: providerRequest, model_id: sendModelId, reasoning_effort: reasoningEffort }), agent_id: effectiveAgentId },
        });
        if (accepted !== false && submissionMountedRef.current && submissionOwnerRef.current === owner) {
          consume();
        }
      } finally { goalPendingRef.current = false; setGoalPending(false); }
      return;
    }
    if (schedules && scheduleInvocation(composerContent.text) && !selectedSkill) {
      openSchedule();
      return;
    }
    if ((!text && !continuationAvailable && readyImages.length === 0 && !pendingCommentCount) || imagesUploading || disabled || submitPending || runtimeInputPending) return;
    if (running && !allowRuntimeInput) return;
    const continuingTaskId = continuationAvailable ? continuationTaskId : null;
    const skillInvocation = selectedSkill || !text ? null : extractAgentSkillInvocation(composerContent.text, resolvedSkills);
    const submittedText = continuingTaskId
      ? CONTINUATION_MESSAGE
      : selectedSkill
        ? withSelectedSkillInstruction(text, selectedSkill)
        : skillInvocation
          ? withSelectedSkillInstruction(composePathReferenceDraft(skillInvocation.prompt, composerContent.references), skillInvocation.skill)
          : text;
    // 聊天用它校验批注并把批注快照带回 onSend；工作流不传这一步。
    const prepared = continuingTaskId ? null : (prepareSubmit?.(submittedText, composerContent) || null);
    if (prepared?.error) return;
    if (running) {
      setRuntimeInputPending(true);
      const submittedDraft = draft;
      const submittedImages = composerImages;
      const submittedSkillName = selectedSkillName;
      const submittedGoalSelected = goalSelected;
      const restoreRejectedRuntimeInput = () => {
        if (!submissionMountedRef.current || submissionOwnerRef.current !== owner
          || currentComposerScopeRef.current !== scopeId) return;
        // Only restore into an untouched or emptied composer. Text typed while the
        // receipt was in flight belongs to the next instruction, not this payload.
        if (currentDraftRef.current && currentDraftRef.current !== submittedDraft) return;
        setDraft(submittedDraft);
        setComposerImages((previous) => (previous.length ? previous : submittedImages));
        if (submittedSkillName) {
          setSelectedSkillName(submittedSkillName);
          selectedSkillNameRef.current = submittedSkillName;
        }
        if (submittedGoalSelected) setGoalSelected(true);
      };
      try {
        const sendResult = onSend?.(submittedText, null, sendModelId, reasoningEffort, readyImages,
          effectiveAgentId, providerRequest, text, prepared?.annotations || EMPTY_ANNOTATIONS, undefined, onFollowUp);
        if (sendResult === false) return;
        // A locally accepted runtime instruction must leave the composer in the
        // same frame it enters the queue. Image uploads and the POST receipt only
        // confirm it; clearing them before await made the input visibly linger.
        clearComposerAfterSend();
        let accepted = sendResult;
        if (sendResult && typeof sendResult.then === 'function') {
          try {
            accepted = await sendResult;
          } catch (error) {
            restoreRejectedRuntimeInput();
            throw error;
          }
        }
        if (accepted === false) {
          restoreRejectedRuntimeInput();
          return;
        }
        prepared?.onAccepted?.();
      } finally {
        setRuntimeInputPending(false);
      }
      return;
    }
    if (currentComposerScopeRef.current !== scopeId) return;
    const sendResult = onSend?.(submittedText, continuingTaskId ? null : attachment, executionMode === 'bot' ? null : (savedConfig?.model_id || sendModelId), executionMode === 'bot' ? null : (savedConfig ? savedConfig.reasoning_effort : reasoningEffort), continuingTaskId ? [] : readyImages, (savedConfig?.workflow_id || savedConfig?.agent_id) || effectiveAgentId, executionMode === 'bot' ? null : (savedConfig ? savedConfig.llm_config_id : providerRequest), continuingTaskId ? CONTINUATION_MESSAGE : text, continuingTaskId ? EMPTY_ANNOTATIONS : (prepared?.annotations || EMPTY_ANNOTATIONS), executionMode === 'bot' ? savedConfig?.node_runtime_configs : undefined, undefined, continuingTaskId);
    // A synchronous refusal never consumes the draft. Once locally accepted,
    // clear immediately: network acknowledgement must not gate input feedback.
    if (sendResult === false) return;
    // The captured setter belongs to the sending conversation. Its draft-store
    // alias follows New Task materialization even after the composer scope moves.
    // Do not erase text entered after this submission or another conversation.
    if (draftProp === undefined) composerDraft.onDraftChange((current) => current === draft ? '' : current);
    // These callbacks capture the submitted image scope and annotation owner;
    // consume that payload even when New Task has become a real conversation.
    clearComposerAfterSend();
    prepared?.onAccepted?.();
    if (!submissionMountedRef.current || submissionOwnerRef.current !== owner) return;
    onClearFile?.();
    if (sendResult && typeof sendResult.then === 'function') await sendResult;
  }

  function clearFile(e) {
    e.stopPropagation();
    onClearFile?.();
  }

  function openSchedule() {
    if (disabled || submitPending) return;
    const scheduleModelId = modelId;
    if (!providerConfigured || !scheduleModelId || scheduleModelId === 'auto' || modelLoading) {
      onToast?.('warn', 'Select a configured provider and a concrete model before scheduling.');
      return;
    }
    if (attachment || composerImages.length || pendingCommentCount || contextTask || composerContent.references.length) {
      onToast?.('warn', 'Scheduled tasks accept text only. Remove attachments, comments and path/context references first.');
      return;
    }
    schedules.openCreate({
      conversationId: schedules.currentConversationId,
      message: scheduleInvocation(composerContent.text)?.[1] || '',
      scopeId,
    });
    setDraft('');
    setSkillMenuDismissed(true);
  }

  function selectSkill(skill, event) {
    if (!skill) return;
    if (skill.command) {
      event?.preventDefault?.(); event?.stopPropagation?.();
      if (skill.name === 'goal') {
        if (disabled || submitPending || goalPendingRef.current) return;
        const prompt = promptAfterSkillToken(composerContent.text);
        setGoalSelected(true);
        setSelectedSkillName('');
        selectedSkillNameRef.current = '';
        skillSelectionPendingRef.current = false;
        setDraft(composePathReferenceDraft(prompt, composerContent.references));
        setSkillMenuDismissed(true);
        requestAnimationFrame(() => inputRef.current?.focusAtEnd?.());
        return;
      }
      openSchedule();
      return;
    }
    event?.preventDefault?.();
    event?.stopPropagation?.();
    const prompt = promptAfterSkillToken(composerContent.text);
    setGoalSelected(false);
    selectedSkillNameRef.current = skill.name;
    skillSelectionPendingRef.current = !prompt.trim() && !composerContent.references.length;
    setSelectedSkillName(skill.name);
    setDraft(composePathReferenceDraft(prompt, composerContent.references));
    setSkillMenuDismissed(false);
    requestAnimationFrame(() => inputRef.current?.focusAtEnd?.());
  }

  React.useEffect(() => {
    if (!canUploadDocuments && attachment) onClearFile?.();
  }, [canUploadDocuments, attachment, onClearFile]);

  return (
    <form
      className="chat-composer"
      onSubmit={submit}
      onDragOver={handleComposerDragOver}
      onDropCapture={handleComposerDrop}
    >
      <ComposerPet queuedMessageCount={queuedMessageCount} conversationId={conversationId} runState={petRunState} activityState={petActivityState} running={running} submitPending={submitPending} task={petTask} projectObstacle={petProjectObstacle} />
      {stopError && <ErrorState variant="inline" title={uiText("Stop not verified")} detail={stopError}
        onRetry={stopAndRestore} disabled={submitPending} retryLabel={uiText('Stop again')} retryHint={uiText('Retry stopping and reconcile this conversation')} />}
      {skillMenuOpen && (
        <ComposerSkillMenu
          menuRef={skillMenuRef}
          skills={matchingSkills}
          activeIndex={skillMenuIndex}
          onSelect={selectSkill}
          onHover={setSkillMenuIndex}
        />
      )}
      {children.buttons}
      <div className="chat-composer-surface" style={editorHeight === null ? undefined : { '--composer-editor-height': `${editorHeight}px` }}>
        <div
          className="chat-composer-resize-handle"
          role="separator"
          aria-label={uiText('Resize input')}
          title={uiText('Resize input (double-click to reset)')}
          aria-orientation="horizontal"
          aria-valuemin={24}
          aria-valuemax={Math.max(24, Math.round(window.innerHeight * 0.6))}
          aria-valuenow={editorHeight ?? 24}
          tabIndex={0}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            const editor = event.currentTarget.parentElement.querySelector('.chat-composer-editor');
            resizeDragRef.current = { y: event.clientY, height: editor.getBoundingClientRect().height, dragging: false };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const drag = resizeDragRef.current;
            if (!drag) return;
            const delta = drag.y - event.clientY;
            if (!drag.dragging && Math.abs(delta) < 4) return;
            drag.dragging = true;
            setEditorHeight(clampEditorHeight(drag.height + delta));
          }}
          onPointerUp={(event) => {
            resizeDragRef.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onLostPointerCapture={() => { resizeDragRef.current = null; }}
          onPointerCancel={() => { resizeDragRef.current = null; }}
          onDoubleClick={() => setEditorHeight(null)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            const editor = event.currentTarget.parentElement.querySelector('.chat-composer-editor');
            setEditorHeight(clampEditorHeight(editor.getBoundingClientRect().height + (event.key === 'ArrowUp' ? 20 : -20)));
          }}
        />
        <ComposerBorderBeam active={sendBeamActive} />
        {beforeInput ? <div className="chat-composer-before-input">{beforeInput}</div> : null}
        <div className="chat-composer-input-row">
        <LexicalComposerInput
          key={inputScopeId}
          ref={inputRef}
          value={draft}
          selectedSkill={selectedSkill}
          selectedCommand={selectedCommand}
          recipient={children.target}
          onRemoveRecipient={children.clearRecipient}
          onTokenChange={(token) => {
            setGoalSelected(token?.command === true && token.name === 'goal');
            const skillName = token && !token.command ? token.name : '';
            setSelectedSkillName(skillName);
            selectedSkillNameRef.current = skillName;
            skillSelectionPendingRef.current = false;
            setSkillMenuDismissed(Boolean(token));
          }}
          onRemoveCommand={() => { setGoalSelected(false); setSkillMenuDismissed(false); }}
          attachments={(composerImages.length > 0 || attachment || contextTask) && (
            <AttachmentChips
              contextTask={contextTask}
              onClearContextTask={onClearContextTask}
              disabled={disabled}
              attachment={attachment}
              uploading={uploading}
              onClearFile={clearFile}
              images={composerImages}
              onRemoveImage={removeComposerImage}
              onPreviewImage={previewComposerImage}
            />
          )}
          onRemoveSkill={() => {
            selectedSkillNameRef.current = '';
            skillSelectionPendingRef.current = false;
            setSelectedSkillName('');
          }}
          onChange={(nextDraft) => {
            if (skillSelectionPendingRef.current) {
              const selectedQuery = selectedSkillNameRef.current
                ? `/${selectedSkillNameRef.current}`.toLowerCase()
                : '';
              const nextContent = splitPathReferenceDraft(nextDraft);
              const normalizedDraft = nextContent.text.trim().toLowerCase();
              if (!normalizedDraft || normalizedDraft === selectedQuery) {
                skillSelectionPendingRef.current = !nextContent.references.length;
                setDraft(composePathReferenceDraft('', nextContent.references));
                return;
              }
              skillSelectionPendingRef.current = false;
            }
            setDraft(nextDraft);
            setSkillMenuDismissed(false);
            setSkillMenuIndex(0);
          }}
          onPaste={handleComposerPaste}
          onPathLimit={() => onToast?.('warn', PATH_LIMIT_NOTICE)}
          onKeyDown={(event) => {
            if (children.targeted && !event.nativeEvent.isComposing && event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            if (
              event.key === 'Backspace'
              && !event.nativeEvent.isComposing
              && (selectedSkill || selectedCommand || inputRef.current?.hasSkillToken?.())
              && inputRef.current?.isSelectionAtStart()
            ) {
              event.preventDefault();
              event.stopPropagation();
              setGoalSelected(false);
              setSkillMenuDismissed(false);
              selectedSkillNameRef.current = '';
              skillSelectionPendingRef.current = false;
              setSelectedSkillName('');
              return;
            }
            if (skillMenuOpen && !event.nativeEvent.isComposing) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                event.stopPropagation();
                if (matchingSkills.length) {
                  const delta = event.key === 'ArrowDown' ? 1 : -1;
                  setSkillMenuIndex((index) => (index + delta + matchingSkills.length) % matchingSkills.length);
                }
                return;
              }
              if ((event.key === 'Enter' || event.key === 'Tab') && matchingSkills.length) {
                selectSkill(matchingSkills[skillMenuIndex] || matchingSkills[0], event);
                return;
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setSkillMenuDismissed(true);
                return;
              }
            }
            if (event.key === 'Escape' && !event.nativeEvent.isComposing && restoreHistory()) {
              event.preventDefault();
              event.stopPropagation();
              requestAnimationFrame(() => inputRef.current?.focusAtEnd());
              return;
            }
            if (event.key === 'Escape' && running && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.stopPropagation();
              stopAndRestore();
              return;
            }
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit(event);
              return;
            }
            // History previews never overwrite the cached unsent draft.
            if (['ArrowUp', 'ArrowDown'].includes(event.key) && !event.shiftKey
              && !event.altKey && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing) {
              const older = event.key === 'ArrowUp';
              if (!(older ? inputRef.current?.isSelectionAtStart() : inputRef.current?.isSelectionAtEnd())) return;
              if (!navigateHistory(older ? 'older' : 'newer')) return;
              event.preventDefault();
              event.stopPropagation();
              requestAnimationFrame(() => inputRef.current?.focusAtEnd());
            }
          }}
          placeholder={t(placeholder).replace(/[.…]+\s*$/u, '')}
          disabled={disabled || goalPending}
          maxLength={5000}
        />
        </div>
      <div className="chat-composer-actions">
        <div className="chat-composer-tools">
          <ApprovalModePicker conversationId={conversationId}
            ownerId={ownerId}
            draft={approvalDraft}
            disabled={!conversationId || submitPending || goalPending} />
          {executionMode === 'chat' ? (
            <AgentPicker
              value={effectiveAgentId}
              options={resolvedAgentOptions}
              onChange={changeAgent}
              disabled={runConfigDisabled}
              readOnly={runConfigReadOnly}
              loading={agentLoading}
              error={agentError}
              onRetry={onAgentRetry}
              locked={agentLocked}
              lockedReason={agentLockedReason}
            />
          ) : null}
        </div>
        <div className="chat-composer-submit">
          {executionMode === 'chat' && totalTokens > 0 ? <PortalTooltip text={contextTooltip} position="above">
            <button
              type="button"
              className={`context-usage-btn icon-only ${contextUsage?.compressed ? 'compressed' : ''} ${contextUsage?.overLimit ? 'over-limit' : ''}`}
              aria-label={contextTooltip}
              aria-disabled="true"
            >
              <span className="context-usage-icon" aria-hidden="true">
                <svg className="context-usage-icon-ring" viewBox="0 0 24 24">
                  <path className="context-usage-icon-sector" d={contextSector} />
                  <circle cx="12" cy="12" r="10.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeDasharray="2.2 4.4" strokeLinecap="round" />
                </svg>
              </span>
            </button>
          </PortalTooltip> : null}
          <div className="chat-config-control">
            <ComposerToolbar
              executionMode={executionMode}
              runConfig={{ ...runConfig, modelId }}
              providerModels={providerModels}
              providerOptions={resolvedProviderOptions}
              agent={{
                value: effectiveAgentId, options: resolvedAgentOptions, onChange: changeAgent,
                loading: agentLoading, error: agentError, onRetry: onAgentRetry,
                locked: agentLocked, lockedReason: agentLockedReason,
              }}
              readOnly={runConfigReadOnly}
              configDisabled={runConfigDisabled}
            />
          </div>
          <SendControls
            sendState={{
              submitPending, stopError, running, allowRuntimeInput, hasComposerPayload, targeted: children.targeted, childText: Boolean(draft.trim()),
              pendingCommentCount, disabled, waitingForSend, runtimeInputPending, goalPending,
              canSubmitPayload, sendBeamActive: sendBeamActive || children.targeted, goal, sendGate, continuing: continuationAvailable,
            }}
            onStopChildren={children.targeted ? children.stop : undefined}
            onStopPress={handleStopPress}
            onStopKey={handleStopKey}
          />
        </div>
      </div>
      </div>
      <ImagePreviewOverlay image={localPreviewImage} onClose={closeLocalPreview} />
      {onAddProvider && <div className="chat-provider-glass"><GlassButton type="button" size="sm" material="tinted" pull={false} className="chat-add-provider" onClick={onAddProvider}>
        <span aria-hidden="true">＋</span> {uiText("Add a model provider")}
      </GlassButton></div>}
    </form>
  );
}
