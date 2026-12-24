import { translate as remainingUiText, useLocale as useRemainingUiLocale } from '../../shared/lib/locale.js';
import { apiFetch } from '../../shared/api/client.js';
import { API_BASE } from '../../shared/api/base.js';
import React from 'react';
import { LoadingState } from '../../shared/ui/agent-elements/LoadingState.jsx';
import { MetalFxRuntimeKeeper } from '../../shared/ui/MotionEffects.jsx';
import { ResultDialog } from '../../shared/ui/ResultDialog.jsx';
import { SchedulesProvider } from '../schedules/components/SchedulesProvider.jsx';
import { createScheduleBinding } from '../../core/schedule.js';
import { ConversationsPanel } from '../conversations/components/ConversationsPanel.jsx';
import { ChatPanel } from '../chat/components/ChatPanel.jsx';
import { DraftProjectPicker } from '../chat/components/DraftProjectPicker.jsx';
import { ChatComposer } from '../chat/components/ChatComposer.jsx';
import { useAnnotationDraft } from '../chat/hooks/useAnnotationDraft.js';
import { annotationError } from '../chat/model/message-annotations.js';
import { QuoteBlock } from '../../shared/ui/agent-elements/Quote.jsx';
import { petActivityFromWorkflow } from '../../core/pet-state.js';
import { WorkflowRuntimeEntry as WorkflowRuntimePage } from '../workflow/components/WorkflowRuntimeEntry.jsx';
import { createNodeConfigActions } from '../workflow/model/node-config-actions.js';
import { conversationNoticesFromTasks, taskNoticesByTaskId } from '../../core/task-completion-notices.js';
import { EnvironmentProvider, useEnvironment } from '../../shared/ui/EnvironmentProvider.jsx';
import { TopBar } from './components/TopBar.jsx';
import { BottomNav, TabPlaceholder } from './components/Shell.jsx';
import { AppToastStack } from './components/AppToast.jsx';
import { GoalPreparingPage } from './components/GoalPreparingPage.jsx';
import { latestChatTaskId } from './model/chat-rows.js';
import { isDraftEntrySelected } from '../conversations/model/new-entry.js';
import { useLatestCallbacks } from '../../shared/lib/useLatestCallbacks.js';

const SettingsPage = React.lazy(() => import('../settings/components/SettingsPage.jsx').then((module) => ({ default: module.SettingsPage })));

/**
 * app shell 的骨架：纯展示组件，状态与回调全部由 AppShell 注入，这里不持有任何
 * state / effect / ref。入参按区域分了六组（schedules / chrome / settings / sidebar /
 * chat / workflow），组件内把每组摊平成局部变量，让下面子组件的 props 绑定与拆分前
 * 逐字一致——源码契约测试按原文断言这些绑定。
 */
export function AppShellView(props) {
  const workspace = props.sidebar.panelWorkspaceState;
  const draft = props.chat.draftConversationRef.current;
  const projectId = draft?.id === props.schedules.conversationId ? draft.projectId : workspace.activeProjectId;
  const activeProject = workspace.projects.find(project => project.id === projectId);
  return <EnvironmentProvider activeProject={activeProject} onToast={props.chrome.showToast}>
    <AppShellEnvironmentView {...props} />
  </EnvironmentProvider>;
}

function AppShellEnvironmentView({ schedules, chrome, settings, sidebar, chat, workflow }) {
  useRemainingUiLocale();
  const {
    configSync, conversationId, materializeDraftConversationForSend, conversationIdRef, scheduleRuntime,
  } = schedules;
  const {
    viewMode, settingsMode, goalPreparing, activeTab, conversationPanelCollapsed, handleToggleViewMode, handleToggleSettings,
    showToast, dismissToast, setActiveTab, windowFocused, toasts, hollow, setHollow, contextTask, setContextTask,
  } = chrome;
  const {
    settingsSection, setSettingsSection, settingsSelection, setSettingsSelection,
    llmSettingsDraft, setLlmSettingsDraft, settingsRecordsDraft, setSettingsRecordsDraft,
    toolsSettingsState, toolsRefreshRef, agentSettingsDraft, agentSettingsReady,
    setAutomationExpanded, setSkillsExpanded, setAgentSettingsDraft,
    workflowSettingsDraft, setWorkflowSettingsDraft,
    handleSaveSettingsDraft, handleSaveToolsSettingsDraft, handleDeleteLlmProvider, handleToggleLlmProvider,
    handleTogglePresetAgent, handleCreateCustomAgent, handleSaveCustomAgent, handleDeleteCustomAgent,
    handleTogglePresetWorkflow, handleCreateCustomWorkflow, handleSaveCustomWorkflow, handleDeleteCustomWorkflow,
    handleTestLlmConfig, handleTestWebProvider, handleTestSettingsConnection, handleSettingsConnectionDirty,
    settingsConnectionStatus, handleInstallSkillPackage, handleToggleSkill, handleUninstallSkill,
    skillActionBusy, pendingSettingsEditor, setPendingSettingsEditor,
  } = settings;
  const {
    panelActions, panelWorkspaceState, visiblePanelWorkspaceState, taskCompletionNotices, currentWorkflowTask, ownerId, activityOpen, setActivityOpen,
    markConversationTaskCompletionsViewed, handleDeleteWorkflowTask, handleRenameProject,
    handleOpenTaskReport, handleRetryTask,
  } = sidebar;
  const {
    draftConversationRef, switchDraftProject, onAddDraftProject, draftProjectSelectable,
    loadTaskSteps, chatMessages, taskRuntimeState, conversationStopState, conversationRetryPending,
    viewedWorkflowTask,
    getRuntime, conversationLoading, currentConversationRunning, currentConversationRunState, petTask, composerDisabled, submitPending,
    handleDeploy, steerTaskInput, handleGoalCommand, handleStop, handleAttachmentSelect, handleAttachmentClear,
    composerImageDraftsRef, composerAttachment, uploadState, contextUsage, localWorkspace, activeTaskText,
    llmProviderOptions, llmCatalogReady, openAddChatProvider, chatAgentSelection, defaultAgentId, agentLoading, agentState, setAgentRetry,
    runConfigStorageKey, handleForkMessage, getTaskById,
  } = chat;
  const {
    selectedWorkflow, agentOptions, openWorkflowConfig, botNodeConfigs, nodeConfigSelection,
    setViewedWorkflowTask, executeWorkflowNodeRerun, workflowLoading, workflowOptions, defaultWorkflowId,
    setSelectedWorkflowId, botRunConfigStorageKey,
  } = workflow;

  const stableActions = useLatestCallbacks({
    showToast, handleToggleViewMode, handleToggleSettings,
    handleDeleteWorkflowTask, handleRenameProject, handleOpenTaskReport, handleRetryTask,
    markConversationTaskCompletionsViewed,
  });
  const conversationNotices = React.useMemo(
    () => conversationNoticesFromTasks(taskCompletionNotices),
    [taskCompletionNotices],
  );
  const taskNotices = React.useMemo(
    () => taskNoticesByTaskId(taskCompletionNotices),
    [taskCompletionNotices],
  );

  const environmentProjectId = draftConversationRef.current?.id === conversationId
    ? draftConversationRef.current?.projectId : panelWorkspaceState.activeProjectId;
  const environmentProject = panelWorkspaceState.projects.find(project => project.id === environmentProjectId);
  const { key: environmentKey, status: environmentStatus } = useEnvironment(environmentProject);
  const environmentBlocked = Boolean(environmentKey && environmentStatus.status !== 'ready');
  const environmentPlaceholder = environmentStatus.status === 'installing' ? 'Preparing WSL environment. Please wait...'
    : environmentStatus.status === 'checking' ? 'Checking WSL environment...'
      : environmentStatus.status === 'error' ? 'WSL environment failed. Click the project icon to retry.'
        : 'Prepare the WSL environment before sending.';

  const workflowAnnotationScope = currentWorkflowTask?.taskId ? `workflow:${currentWorkflowTask.taskId}` : '';
  const acknowledgedWorkflowAnnotations = React.useMemo(() => Object.values(taskRuntimeState?.tasksById || {})
    .filter((task) => task?.runtimeHydrated && task?.annotations?.length)
    .map((task) => ({ role: 'user', messageId: task.taskId, annotations: task.annotations })), [taskRuntimeState]);
  const nodeConfigActions = createNodeConfigActions({ selection: nodeConfigSelection, task: currentWorkflowTask,
    workflow: selectedWorkflow, providers: llmProviderOptions, rerun: (task, nodeId, config) => executeWorkflowNodeRerun(task, nodeId, config, () => setViewedWorkflowTask(null)), deploy: handleDeploy,
    saveNode: async (nodeId, config) => {
      if (!currentWorkflowTask?.taskId) return;
      const response = await apiFetch(`${API_BASE}/api/tasks/${encodeURIComponent(currentWorkflowTask.taskId)}/node-configs/${encodeURIComponent(nodeId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) });
      if (!response.ok) throw new Error(await response.text());
    },
  });
  const workflowAnnotationController = React.useRef(null);
  const { items: workflowAnnotations, update: updateWorkflowAnnotations, storageError: workflowAnnotationStorageError } = useAnnotationDraft(workflowAnnotationScope, acknowledgedWorkflowAnnotations);
  const saveWorkflowAnnotation = (item) => {
    const error = annotationError([...workflowAnnotations.filter((draft) => draft.id !== item.id), item]);
    if (error) { showToast?.('warn', error); return false; }
    updateWorkflowAnnotations((drafts) => [...drafts.filter((draft) => draft.id !== item.id), item]);
    return true;
  };

  const draftProjectSelector = activityOpen && draftConversationRef.current?.id === conversationId
    && !draftConversationRef.current?.serverCreated ? <DraftProjectPicker
      projects={visiblePanelWorkspaceState.projects.filter((project) => project.executionMode === (viewMode === 'chat' ? 'chat' : 'bot'))}
      selectedId={draftConversationRef.current.projectId} onSelect={switchDraftProject}
      onAddProject={onAddDraftProject} disabled={!draftProjectSelectable || submitPending || uploadState.active} /> : null;

  return (
    <SchedulesProvider onToast={stableActions.showToast} configSync={configSync} currentConversationId={conversationId} ensureConversation={createScheduleBinding(materializeDraftConversationForSend, conversationIdRef)} onRuntimeEvent={scheduleRuntime.event} onRecover={scheduleRuntime.recover}>
    <div className="app-shell">
      <MetalFxRuntimeKeeper />
      <TopBar
        viewMode={viewMode}
        projects={panelWorkspaceState.projects}
        notices={taskCompletionNotices}
        onToggleViewMode={() => {
          try {
            handleToggleViewMode();
            setActivityOpen(true);
          } catch (error) {
            showToast('error', String(error?.message || error));
          }
        }}
        settingsActive={settingsMode}
        onToggleSettings={handleToggleSettings}
      />
      <div className={`app-body ${settingsMode ? 'settings-mode' : viewMode === 'chat' ? 'chat-mode' : 'workflow-mode'} ${!settingsMode && conversationPanelCollapsed ? 'conversations-collapsed' : ''}`}>
        {goalPreparing ? <GoalPreparingPage /> : null}
        {settingsMode ? (
          <React.Suspense fallback={<div className="app-body-loading"><LoadingState role="status" label={remainingUiText("Loading settings…")} /></div>}>
          <SettingsPage
            onBack={handleToggleSettings}
            conversationId={conversationId}
            activeSection={settingsSection}
            onSectionChange={setSettingsSection}
            selectionBySection={settingsSelection}
            onSelectionChange={setSettingsSelection}
            llmDraft={llmSettingsDraft}
            onLlmDraftChange={setLlmSettingsDraft}
            records={settingsRecordsDraft}
            toolsSettingsState={toolsSettingsState}
            onRefreshTools={() => toolsRefreshRef.current?.()}
            onRecordsChange={setSettingsRecordsDraft}
            agentSettings={agentSettingsDraft}
            agentSettingsLoading={!agentSettingsReady}
            onAutomationExpandedChange={setAutomationExpanded}
            onSkillsExpandedChange={setSkillsExpanded}
            onAgentSettingsChange={setAgentSettingsDraft}
            workflowSettings={workflowSettingsDraft}
            onWorkflowSettingsChange={setWorkflowSettingsDraft}
            onSave={handleSaveSettingsDraft}
            onSaveTools={handleSaveToolsSettingsDraft} onToast={stableActions.showToast}
            onDeleteLlmProvider={handleDeleteLlmProvider}
            onToggleLlmProvider={handleToggleLlmProvider}
            onTogglePresetAgent={handleTogglePresetAgent}
            onCreateCustomAgent={handleCreateCustomAgent}
            onSaveCustomAgent={handleSaveCustomAgent}
            onDeleteCustomAgent={handleDeleteCustomAgent}
            onTogglePresetWorkflow={handleTogglePresetWorkflow}
            onCreateCustomWorkflow={handleCreateCustomWorkflow}
            onSaveCustomWorkflow={handleSaveCustomWorkflow}
            onDeleteCustomWorkflow={handleDeleteCustomWorkflow}
            onTestLlmConfig={handleTestLlmConfig}
            onTestWebProvider={handleTestWebProvider}
            onTestSettingsConnection={handleTestSettingsConnection}
            onSettingsConnectionDirty={handleSettingsConnectionDirty}
            settingsConnectionStatus={settingsConnectionStatus}
            onInstallSkill={handleInstallSkillPackage}
            onToggleSkill={handleToggleSkill}
            onUninstallSkill={handleUninstallSkill}
            skillActionBusy={skillActionBusy}
            openEditorRequest={pendingSettingsEditor}
            onOpenEditorRequestConsumed={() => setPendingSettingsEditor(null)}
          />
          </React.Suspense>
        ) : activeTab === 'dashboard' ? (
          <>
            <ConversationsPanel
              {...panelActions}
              workspaceState={visiblePanelWorkspaceState}
              terminalNotices={conversationNotices}
              taskTerminalNotices={taskNotices}
              activityNotices={taskCompletionNotices}
              activityOwnerId={ownerId}
              activityOpen={activityOpen}
              onActivityOpenChange={setActivityOpen}
              isDraftSelected={isDraftEntrySelected(draftConversationRef.current, conversationId, viewMode === 'chat' ? 'chat' : 'bot')}
              onSelectActivity={panelActions.onSelectActivity}
              windowFocused={windowFocused}
              acknowledgeActiveConversation={viewMode === 'chat'}
              onViewConversationCompletions={stableActions.markConversationTaskCompletionsViewed}
              collapsed={conversationPanelCollapsed}
              onToast={stableActions.showToast}
              showTaskRecords={viewMode === 'chat'}
              workflowTaskMode={viewMode !== 'chat'}
              activeTaskId={currentWorkflowTask?.taskId || currentWorkflowTask?.id || null}
              onDeleteTask={stableActions.handleDeleteWorkflowTask}
              onRenameProject={stableActions.handleRenameProject}
              onOpenTaskReport={stableActions.handleOpenTaskReport}
              onRetryTask={stableActions.handleRetryTask}
            />
            {viewMode === 'chat' ? (
              <div className="app-chat-stage">
                <div className="app-chat-main">
	                  <ChatPanel
                        draftProjectSelector={draftProjectSelector}
	                    conversationId={conversationId}
                        ownerId={ownerId}
                        approvalDraft={Boolean(draftConversationRef.current && !draftConversationRef.current.serverCreated)}
                        onLoadTaskSteps={loadTaskSteps}
	                    composerScopeId={draftConversationRef.current?.id === conversationId ? draftConversationRef.current.composerScopeId : conversationId}
	                    messages={chatMessages} latestTaskId={latestChatTaskId(taskRuntimeState)}
                        taskActionsPending={Boolean(conversationStopState.pending || conversationStopState.error || conversationRetryPending)} stopError={conversationStopState.error}
                        retryPendingTaskId={conversationRetryPending ? getRuntime(conversationId)?.pendingRetry?.sourceTaskId : null}
	                    loading={conversationLoading}
	                    running={currentConversationRunning}
                        petRunState={currentConversationRunState.state}
                        petTask={petTask}
	                    disabled={composerDisabled || environmentBlocked}
                        disabledPlaceholder={environmentBlocked ? environmentPlaceholder : undefined}
	                    submitPending={submitPending}
	                    onSend={handleDeploy}
                        onSteerInput={steerTaskInput}
                    onGoalCommand={handleGoalCommand}
                    onToast={stableActions.showToast}
                    onStop={handleStop}
                    onSelectFile={(file, selectedAgentId) => { handleAttachmentSelect(file, selectedAgentId, 'chat').catch((error) => console.error('attachment upload failed', error)); }}
                    onClearFile={handleAttachmentClear}
                    imageDrafts={composerImageDraftsRef.current}
                    attachment={composerAttachment}
                    uploading={uploadState.active}
                    contextUsage={contextUsage}
                    workspacePath={localWorkspace.path}
                    homePath={window.haish?.homePath || ''}
                    activeTaskText={activeTaskText}
                    providerOptions={llmProviderOptions}
                    showAddProvider={llmCatalogReady && llmProviderOptions.length === 0}
                    onAddProvider={openAddChatProvider}
                    {...chatAgentSelection}
                    defaultAgentId={defaultAgentId}
                    agentLoading={agentLoading}
                    agentError={agentState.error}
                    onAgentRetry={() => setAgentRetry((attempt) => attempt + 1)}
                    selectionStorageKey={runConfigStorageKey}
                    onForkMessage={handleForkMessage}
                    onEditMessage={(taskId, text, runConfig, editPayload) => handleRetryTask(getTaskById(taskId, conversationId), text, runConfig, editPayload)}
                    onRetryTask={(taskId, runConfig) => {
                      const pendingTask = taskRuntimeState.pendingTask;
                      const pendingTaskId = pendingTask?.taskId || pendingTask?.id;
                      return handleRetryTask(
                        getTaskById(taskId, conversationId)
                        || (pendingTaskId === taskId ? pendingTask : null),
                        null,
                        runConfig,
                      );
                    }}
		                  />
	                </div>
	              </div>
	            ) : (
	              <div className="app-workflow-stage">
                  <WorkflowRuntimePage
                    loading={conversationLoading || Boolean(viewedWorkflowTask?.loading)}
                    workflow={selectedWorkflow}
                    task={currentWorkflowTask}
                    agentOptions={agentOptions}
                    onOpenConfig={openWorkflowConfig}
                    annotationControllerRef={workflowAnnotationController}
                    annotationDrafts={workflowAnnotations}
                    onSaveAnnotation={saveWorkflowAnnotation}
                    onAnnotationError={(error) => { if (error) showToast?.('warn', error); }}
                    {...{ providerOptions: llmProviderOptions, nodeRuntimeConfigs: botNodeConfigs, onNodeRuntimeConfigChange: async (nodeId, config) => {
                      try { await nodeConfigActions.change(nodeId, config); }
                      catch (error) { showToast('error', `Could not update node configuration. ${error.message}`); }
                    }, configReadOnly: currentConversationRunning || submitPending }}
                    onRetry={(nodeId) => {
                      if (!currentWorkflowTask) return;
                      nodeConfigActions.retry(nodeId).catch((error) => {
                        console.error('workflow node rerun failed', error);
                        showToast('error', String(error?.message || error));
                      });
                    }}
                    composer={<>{draftProjectSelector}<ChatComposer
                      conversationId={conversationId}
                      ownerId={ownerId}
                      draftScopeId={currentWorkflowTask?.taskId ? `workflow:${currentWorkflowTask.taskId}` : undefined}
                      approvalDraft={Boolean(draftConversationRef.current && !draftConversationRef.current.serverCreated)}
                      executionMode="bot"
                      onToast={stableActions.showToast}
                      scheduleNodeRuntimeConfigs={botNodeConfigs} onRestoreNodeConfigs={nodeConfigSelection.restore}
                      scopeId={draftConversationRef.current?.id === conversationId ? draftConversationRef.current.composerScopeId : conversationId}
                      onSend={async (text, attachment, modelId, effort, images, agentId, provider, displayText, annotations = []) => {
                        try {
                          return await nodeConfigActions.send(text, attachment, modelId, effort, images, agentId, provider, displayText, annotations);
                        } catch (error) { showToast('error', error.message); return false; }
                      }}
                      pendingCommentCount={workflowAnnotations.length}
                      prepareSubmit={(text) => {
                        const error = annotationError(workflowAnnotations, text);
                        if (error) showToast('warn', error);
                        return { error, annotations: workflowAnnotations, onAccepted: () => updateWorkflowAnnotations((drafts) => drafts.filter((item) => !workflowAnnotations.some((sent) => sent.id === item.id))) };
                      }}
                      beforeInput={<>
                        {workflowAnnotationStorageError && <p className="haish-annotation-notice" role="status">{workflowAnnotationStorageError}</p>}
                        {workflowAnnotations.length ? <div className="haish-annotation-drafts" aria-label={remainingUiText("Comment drafts")}>
                        {workflowAnnotations.map((item, index) => <QuoteBlock key={item.id} item={item} index={index + 1} preview
                          onEdit={(item) => workflowAnnotationController.current?.edit(item)}
                          onJump={(item) => workflowAnnotationController.current?.jump(item)}
                          onRemove={() => updateWorkflowAnnotations((drafts) => drafts.filter((draft) => draft.id !== item.id))} />)}
                      </div> : null}</>}
                      onStop={handleStop}
                      activeTaskText={activeTaskText}
                      petRunState={currentConversationRunState.state}
                      petProjectObstacle={Boolean(draftProjectSelector)}
                      petActivityState={petActivityFromWorkflow(petTask, currentConversationRunState.state)}
                      petTask={petTask}
                      running={currentConversationRunning}
                      disabled={composerDisabled || environmentBlocked}
                      submitPending={submitPending} stopError={conversationStopState.error}
                      idlePlaceholder={remainingUiText('Describe the task you want to delegate...')}
                      disabledPlaceholder={environmentBlocked ? remainingUiText(environmentPlaceholder) : remainingUiText('Agents are currently busy executing...')}
                      imageStore={composerImageDraftsRef.current}
                      allowRuntimeInput
                      attachment={composerAttachment}
                      contextTask={contextTask}
                      onClearContextTask={() => setContextTask(null)}
                      uploading={uploadState.active}
                      onSelectFile={(file, selectedWorkflowId) => { handleAttachmentSelect(file, selectedWorkflowId, 'bot').catch((error) => console.error('attachment upload failed', error)); }}
                      onClearFile={handleAttachmentClear}
                      providerOptions={llmProviderOptions}
                      agentOptions={workflowOptions}
                      defaultAgentId={defaultWorkflowId}
                      agentLoading={workflowLoading}
                      selectionStorageKey={botRunConfigStorageKey}
                      onAgentChange={setSelectedWorkflowId}
                      contextUsage={contextUsage}
                    /></>}
                  />
	              </div>
            )}
          </>
        ) : (
          <div className="app-tab-stage">
            <div className="app-tab-main">
              <TabPlaceholder name={activeTab} />
            </div>
            <BottomNav active={activeTab} onChange={setActiveTab} />
          </div>
        )}
      </div>

      <AppToastStack toasts={toasts} onDismiss={dismissToast} />

      <ResultDialog open={!!hollow} title={hollow?.title} result={hollow?.result} onClose={() => setHollow(null)}
        onUseAsContext={hollow?.contextSource
          ? () => { setContextTask(hollow.contextSource); setHollow(null); }
          : undefined} />
    </div></SchedulesProvider>
  );
}
