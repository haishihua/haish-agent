import { createQuestAck } from '../../../core/quest-ack.js';
import { taskSummaryToRuntimeTask } from '../../../core/task-runtime.js';
import { activeTaskKeys, latestActiveTaskRecord } from '../model/active-task.js';
import { createDeployRequest } from '../model/deploy-request.js';
import { createImageUploader } from '../model/image-upload.js';
import { resetRuntimeAfterStop, resolveStopRollback } from '../model/stop-rollback.js';

export function resolveDeployTargetConversationId({
  draftConversation,
  selectedConversationId,
  currentConversationId,
}) {
  return draftConversation?.id || selectedConversationId || currentConversationId || null;
}

export function createDeployHandlers(ctx) {
  const {
    APP_DEFAULT_AGENT_OPTIONS,
    applyTerminalTaskState,
    cancelActiveConversationTask,
    cancelActiveTask,
    recoverConversationTasks,
    queueTaskInput,
    chatFinalizedTaskIdsRef,
    conversationDetailToWorkspaceConversation,
    conversationError,
    conversationId,
    conversationIdRef,
    conversationReady,
    conversationSelectionPending,
    contextTask,
    clearContextTask,
    defaultAgentId,
    defaultWorkflowId,
    draftConversationRef,
    executeQuest,
    findConversationById,
    flushRuntimeTasksToWorkspace,
    getRuntime,
    isDefaultConversationName,
    isDraftFirstSendInFlight,
    isTaskActuallyActive,
    markDraftFirstSendInFlight,
    materializeDraftConversationForSend,
    mutateRuntime,
    normalizeWorkflowSettings,
    normalizeWorkspaceOrdering,
    pendingCreatedDetailRef,
    queuedDeploy,
    selectedConversationId,
    setComposerAttachment,
    setQueuedDeploy,
    setRuntimeActiveRunId,
    setRuntimeActiveTaskId,
    setRuntimeBusy,
    setRuntimeFetchController,
    setViewedWorkflowTask,
    setWorkspaceState,
    showToast,
    taskUpdatedTimestamp,
    titleFromTaskText,
    updateTaskById,
    updateTaskRuntimeState,
    uploadChatImage,
    userCancelledTaskIdsRef,
    viewMode,
    viewModeRef,
    viewedWorkflowTask,
    workflowSettingsDraft,
    workspaceState,
    workspaceStateWithConversationDetail,
    workspaceStateWithTouchedConversation,
  } = ctx;

  // 上传实现来自 composer，只能从 ctx 注入；是个工厂而不是普通函数，为的是让上传这一侧
  // 保持「只管顺序和尽力而为」，不把 composer 的上传细节带进部署流程。
  const uploadImagesBestEffort = createImageUploader(uploadChatImage);

  function removeConversationTaskFromWorkspace(convId, taskKey) {
    if (!convId || !taskKey) return;
    setWorkspaceState((state) => {
      let touched = false;
      const projects = state.projects.map((project) => {
        if (!project.conversations.some((conversation) => conversation.id === convId)) return project;
        touched = true;
        const now = Date.now();
        return {
          ...project,
          updatedAt: now,
          conversations: project.conversations.map((conversation) => {
            if (conversation.id !== convId) return conversation;
            const tasks = (Array.isArray(conversation.tasks) ? conversation.tasks : []).filter((task) => {
              const key = task?.taskId || task?.task_id || task?.id;
              return key !== taskKey;
            });
            return { ...conversation, tasks, updatedAt: now };
          }),
        };
      });
      if (!touched) return state;
      return normalizeWorkspaceOrdering({ ...state, projects });
    });
  }

  function handleStop() {
    const queuedRequest = queuedDeploy;
    const hadQueuedDeploy = Boolean(queuedRequest);
    if (hadQueuedDeploy) {
      queuedRequest.resolveSubmission?.(false);
      failPendingDeploy(queuedRequest);
      setQueuedDeploy(null);
    }
    // Stop targets the currently-shown conversation only — other backgrounded
    // conversations continue running. All ref/state reads scope to its runtime.
    const targetConvId = conversationIdRef.current;
    if (!targetConvId) {
      return hadQueuedDeploy ? String(queuedRequest?.text || '') : '';
    }
    const targetRuntime = getRuntime(targetConvId, { create: true });
    targetRuntime?.pendingRetry?.controller.abort();
    if (targetRuntime?.stopPromise) return '';
    const pendingRun = targetRuntime?.pendingRun || null;
    const currentTaskState = targetRuntime?.taskRuntimeState || null;
    let taskId = targetRuntime?.activeTaskId
      || currentTaskState?.activeTaskId
      || null;
    if (!taskId) {
      const fallback = latestActiveTaskRecord(currentTaskState, { isTaskActuallyActive, taskUpdatedTimestamp });
      if (fallback?.taskId) taskId = fallback.taskId;
    }
    const runId = targetRuntime?.activeRunId || null;
    const controllerToAbort = targetRuntime?.fetchController || null;
    const runtimeBusy = Boolean(targetRuntime?.busy);
    const pendingTask = currentTaskState?.pendingTask || null;
    const activeTask = taskId ? (currentTaskState?.tasksById?.[taskId] || null) : null;
    const { restoreText, hasLocalBookkeeping, turnStaysVisible } = resolveStopRollback({
      activeTask,
      pendingTask,
      pendingRun,
      queuedRequest,
      taskId,
      runtimeBusy,
      controllerToAbort,
      hadQueuedDeploy,
    });
    // Mark abort BEFORE any async cancel / abort side effects so in-flight
    // NDJSON flushes and late applyRuntimeEvent calls cannot recreate the turn.
    if (targetRuntime) {
      targetRuntime.abortRequested = true;
      if (runId) targetRuntime.cancelledRunIds.add(runId);
    }
    // Block any in-flight / late SSE from re-materializing this turn.
    if (taskId) {
      userCancelledTaskIdsRef.current.add(taskId);
      chatFinalizedTaskIdsRef.current.add(taskId);
    }
    if (pendingTask?.id) {
      userCancelledTaskIdsRef.current.add(pendingTask.id);
      chatFinalizedTaskIdsRef.current.add(pendingTask.id);
    }
    if (pendingTask?.taskId) {
      userCancelledTaskIdsRef.current.add(pendingTask.taskId);
      chatFinalizedTaskIdsRef.current.add(pendingTask.taskId);
    }
    // Also mark every currently-active task in this conversation, so a pending
    // local draft that later resolves to a server task_id cannot reappear.
    for (const key of activeTaskKeys(currentTaskState, isTaskActuallyActive)) {
      userCancelledTaskIdsRef.current.add(key);
      chatFinalizedTaskIdsRef.current.add(key);
    }
    // The server is the sole authority on what is running: always ask it to
    // cancel this conversation's active task and let the server resolve which
    // task that is. A missing local runtime entry must never suppress the
    // request — the server may still be running a task this window never
    // tracked. Draft conversations have no server-side record yet, so skip.
    const isDraftTarget = Boolean(
      draftConversationRef.current && draftConversationRef.current.id === targetConvId
    );
    if (!isDraftTarget) {
      const reconcileStop = async () => {
        const readCancel = async (response) => {
          if (!response?.ok) throw new Error(`conversation cancel failed: ${response?.status || 'no response'}`);
          const payload = response.json ? await response.json() : {};
          if (payload.conversation_id && payload.conversation_id !== targetConvId) {
            throw new Error('Conversation cancellation returned a different owner.');
          }
          return payload;
        };
        const payload = await readCancel(await cancelActiveConversationTask(targetConvId));
        // A conversation cancel response names what the server stopped, not
        // necessarily this request's attempt. Only run_started confirms lineage;
        // recovery below restores any task known solely through cancellation.
        const confirmedId = pendingRun ? await pendingRun.identitySettled : null;
        // Stop may beat task registration. Once the request confirms its own
        // identity, cancel that exact task, never a future conversation-wide run.
        if (confirmedId && (payload.task_id !== confirmedId || !payload.cancelled)) {
          await readCancel(await cancelActiveTask(confirmedId));
        }
        if (pendingRun) await pendingRun.streamSettled;
        if (targetRuntime && getRuntime(targetConvId) === targetRuntime) {
          await recoverConversationTasks(targetConvId, {
            expectedRuntime: targetRuntime,
            stoppedTaskId: confirmedId || (payload.cancelled ? payload.task_id : null) || taskId,
          });
          if (getRuntime(targetConvId) === targetRuntime) {
            mutateRuntime(targetConvId, (rt) => { rt.stopError = null; });
          }
        }
      };
      // Keep Stop synchronous for composer restoration; the next operation waits
      // on this promise. Fail closed if cancellation/recovery could not be verified.
      const stopPromise = reconcileStop().catch((error) => {
        console.error('conversation cancel failed', error);
        if (getRuntime(targetConvId) === targetRuntime && targetRuntime) {
          mutateRuntime(targetConvId, (rt) => {
            rt.stopError = 'Could not verify that the previous task stopped. Stop again before sending or retrying.';
            // The explicit stop error keeps reconciliation available in the UI.
            // Do not pretend a task is running or overwrite a newer run's busy flag.
          });
        }
      }).finally(() => {
        if (getRuntime(targetConvId) === targetRuntime && targetRuntime?.stopPromise === stopPromise) {
          mutateRuntime(targetConvId, (rt) => { rt.stopPromise = null; });
        }
      });
      if (targetRuntime) targetRuntime.stopPromise = stopPromise;
    }
    controllerToAbort?.abort?.();
    if (currentTaskState?.submission) {
      updateTaskRuntimeState((state) => state.submission ? { ...state, submission: null } : state, targetConvId);
    }
    if (taskId) {
        // Keep persisted turns even before the first token; edit the user
        // message to resend instead of rolling it back into the composer.
        updateTaskById(taskId, (task) => applyTerminalTaskState(task, 'cancelled', { aborted: true }), targetConvId);
        updateTaskRuntimeState((state) => ({
          ...state,
          activeTaskId: null,
          pendingTask: pendingRun && !pendingRun.taskId
            ? { ...applyTerminalTaskState(pendingTask, 'cancelled', { aborted: true }), stopPending: true } : null,
          taskOrder: activeTask && !state.taskOrder.includes(taskId) ? [...state.taskOrder, taskId] : state.taskOrder,
        }), targetConvId);
    } else if (pendingTask) {
      const pendingKey = pendingTask.id || pendingTask.taskId || null;
      // Pending-only turns never have agent-visible content yet.
      updateTaskRuntimeState((state) => ({
        ...state,
        activeTaskId: null,
        pendingTask: pendingRun && !pendingRun.taskId
          ? { ...applyTerminalTaskState(pendingTask, 'cancelled', { aborted: true }), stopPending: true } : null,
      }), targetConvId);
      if (pendingKey && !pendingRun) removeConversationTaskFromWorkspace(targetConvId, pendingKey);
    } else {
      // Queued deploy only — nothing rendered yet; just restore composer text.
    }
    if (targetRuntime) {
      mutateRuntime(targetConvId, (rt) => resetRuntimeAfterStop(rt, runId));
      // Only mirror the local snapshot when this window actually rolled back
      // its own bookkeeping; a plain server-side stop (empty local runtime)
      // must not overwrite the server-owned task list with an empty one.
      if (hasLocalBookkeeping) flushRuntimeTasksToWorkspace(targetConvId);
    }
    return turnStaysVisible ? '' : restoreText;
  }

  function buildDeployRequest(text, attachment, modelId, reasoningEffort, imageAttachments, selectionId, providerRequest, displayText = text, annotations = [], nodeRuntimeConfigs = {}, continuationOfTaskId = null) {
    const viewedSourceId = viewedWorkflowTask?.projectId === workspaceState?.activeProjectId
      ? viewedWorkflowTask?.taskId : null;
    const taskState = getRuntime?.(resolveDeployTargetConversationId({
      draftConversation: draftConversationRef.current, selectedConversationId,
      currentConversationId: conversationIdRef.current || conversationId,
    }))?.taskRuntimeState;
    const latestId = taskState?.taskOrder?.at(-1);
    const latestTask = taskState?.tasksById?.[latestId];
    const sourceId = viewedSourceId || (latestTask?.executionMode === 'bot' ? latestId : null);
    const sourceTask = sourceId ? taskState?.tasksById?.[sourceId] : null;
    const sourceWorkflow = sourceTask?.requestedWorkflowId || sourceTask?.workflowSnapshot?.workflow_id
      || sourceTask?.workflowSnapshot?.id;
    const canContinue = sourceId && sourceTask && !isTaskActuallyActive(sourceTask)
      && sourceWorkflow && sourceWorkflow === selectionId;
    return createDeployRequest({
      text,
      displayText,
      annotations,
      nodeRuntimeConfigs,
      historySourceTaskId: viewModeRef.current !== 'chat' && !draftConversationRef.current
        ? (canContinue ? sourceId : null) : null,
      continuationOfTaskId,
      // 「以任务产出为上下文」：只带引用（task_id / title / conversation_id），报告正文
      // 由服务端在起跑时取；没挂上下文就是空数组。投影留在工厂里，因为 contextTask 是
      // shell 的输入框状态，只有工厂知道它此刻指向哪一条任务。
      contextTasks: contextTask
        ? [{
          taskId: contextTask.taskId || contextTask.task_id || '',
          title: contextTask.title || '',
          conversationId: contextTask.conversationId || contextTask.conversation_id || null,
        }].filter((item) => item.taskId)
        : [],
      attachment,
      modelId,
      reasoningEffort,
      imageAttachments,
      selectionId,
      providerRequest,
      viewMode: viewModeRef.current,
      targetConversationId: resolveDeployTargetConversationId({
        draftConversation: draftConversationRef.current,
        selectedConversationId,
        currentConversationId: conversationIdRef.current || conversationId,
      }),
    });
  }

  function preparePendingTask(request) {
    if (request.pendingTask) return request.pendingTask;
    const pendingTask = {
      id: crypto.randomUUID(),
      localSubmission: true,
      // A locally accepted send is already live for the conversation lamp,
      // even before the server task id / run_started event arrives.
      status: 'queued',
      createdAt: Date.now(),
      title: request.displayText || request.text,
      attachment: request.attachment || null,
      imageAttachments: request.imageAttachments || [],
    };
    pendingTask.nodeRuntimeConfigs = request.nodeRuntimeConfigs || {};
    pendingTask.requestText = request.text;
    pendingTask.annotations = request.annotations;
    pendingTask.contextTasks = Array.isArray(request.contextTasks) ? request.contextTasks : [];
    pendingTask.historySourceTaskId = request.historySourceTaskId;
    pendingTask.continuationOfTaskId = request.continuationOfTaskId || null;
    pendingTask.displayText = request.displayText;
    pendingTask.requestedModelId = request.modelId || '';
    pendingTask.requestedAgentId = request.executionMode === 'chat'
      ? (request.agentId || defaultAgentId || APP_DEFAULT_AGENT_OPTIONS[0].id)
      : null;
    pendingTask.requestedWorkflowId = request.executionMode === 'bot'
      ? (request.workflowId || defaultWorkflowId)
      : null;
    pendingTask.executionMode = request.executionMode === 'bot' ? 'bot' : 'chat';
    if (pendingTask.executionMode === 'bot') {
      const workflows = normalizeWorkflowSettings(workflowSettingsDraft);
      pendingTask.workflowSnapshot = [...workflows.presets, ...workflows.custom]
        .find((item) => item.workflow_id === pendingTask.requestedWorkflowId) || null;
    }
    pendingTask.requestedReasoningEffort = request.reasoningEffort ?? null;
    pendingTask.requestedProvider = request.providerRequest || '';
    pendingTask.originViewMode = request.originViewMode || viewModeRef.current || viewMode;
    request.pendingTask = pendingTask;
    return pendingTask;
  }

  function stagePendingDeploy(request, targetConversationId) {
    if (!targetConversationId) return null;
    const pendingTask = preparePendingTask(request);
    pendingTask.conversationId = targetConversationId;
    request.runtimeConversationId = targetConversationId;
    updateTaskRuntimeState((state) => ({ ...state, submission: { requestId: pendingTask.id, payload: pendingTask } }), targetConversationId);
    return pendingTask;
  }

  function failPendingDeploy(request, error) {
    const targetConversationId = request?.runtimeConversationId || request?.targetConversationId;
    const pendingTask = request?.pendingTask;
    if (!targetConversationId || !pendingTask) return;
    const pendingKey = pendingTask.taskId || pendingTask.id;
    updateTaskRuntimeState((state) => {
      if (state.submission?.requestId !== pendingKey) return state;
      return { ...state, submission: null, ...(error ? { pendingTask: {
        ...pendingTask, localSubmission: false, conversationId: targetConversationId, status: 'failed', error: String(error?.message || error), completedAt: Date.now(),
      } } : {}) };
    }, targetConversationId);
  }

  function canStartDeployForConversation(targetConversationId = null) {
    const activeConversationId = conversationIdRef.current || conversationId;
    if (!conversationReady || conversationSelectionPending || conversationError) return false;
    // Draft chats are ready for the first send even though they have no list entry yet.
    if (draftConversationRef.current) {
      if (!targetConversationId) return true;
      return targetConversationId === draftConversationRef.current.id
        || targetConversationId === pendingCreatedDetailRef.current?.conversation_id
        || targetConversationId === activeConversationId;
    }
    if (!activeConversationId) return false;
    return !targetConversationId || activeConversationId === targetConversationId;
  }

  function startDeploy(request, deployConvId, seedDetail = null) {
    if (request.preflightSignal?.aborted) throw new Error('Retry was stopped. Your changes have not been sent.');
    if (!deployConvId) return;
    const stoppingRuntime = getRuntime(deployConvId);
    if (stoppingRuntime?.stopPromise) {
      return stoppingRuntime.stopPromise.then(() => startDeploy(request, deployConvId, seedDetail));
    }
    if (stoppingRuntime?.stopError) { showToast('error', stoppingRuntime.stopError); return false; }
    if (stoppingRuntime?.busy || stoppingRuntime?.activeRunId || stoppingRuntime?.fetchController) {
      showToast('error', 'Wait for the current task to finish or stop before sending.');
      return false;
    }
    const text = request.text;
    const pendingTask = preparePendingTask(request);
    if (request.historySourceTaskId) setViewedWorkflowTask?.(null);
    pendingTask.conversationId = deployConvId;
    const nextConversationTitle = titleFromTaskText(request.displayText || text);
    const currentConversation = findConversationById(workspaceState, deployConvId)
      || (seedDetail ? conversationDetailToWorkspaceConversation(seedDetail, null, taskSummaryToRuntimeTask) : null);
    // 本地簿记缺失不该让用户的消息变成一条 toast：真会话的 runtime 被回收时补一块
    // 空的继续发（服务端才是权威方），只留一条控制台线索。真正的启动失败仍走下面
    // launch().catch 的失败分支。
    let runtime = getRuntime(deployConvId);
    if (!runtime) {
      console.warn(`conversation runtime was missing for ${deployConvId}; recreating local runtime`);
      runtime = getRuntime(deployConvId, { create: true });
    }
    if (!runtime) throw new Error(`conversation runtime is unavailable: ${deployConvId}`);
    const deployTaskState = runtime.taskRuntimeState;
    const activeTaskIdBeforeDeploy = runtime.activeTaskId
      || deployTaskState.activeTaskId
      || null;
    const shouldShowTaskPlaceholder = Boolean(
      nextConversationTitle
      && currentConversation
      && isDefaultConversationName(currentConversation.name)
      && (currentConversation.tasks || []).length === 0
    );
    const isSelected = conversationIdRef.current === deployConvId;
    // Keep the original payload available until the server accepts the task.
    setWorkspaceState((state) => {
      let nextState = state;
      // First message on a just-materialized draft may race the previous
      // setWorkspaceState; seed the conversation row from the create payload.
      if (seedDetail?.conversation_id && !findConversationById(nextState, deployConvId)) {
        nextState = workspaceStateWithConversationDetail(nextState, seedDetail, isSelected);
      }
      const currentTasks = [
        ...deployTaskState.taskOrder
          .map((taskId) => deployTaskState.tasksById[taskId])
          .filter(Boolean),
      ];
      return workspaceStateWithTouchedConversation(nextState, deployConvId, {
        tasks: currentTasks,
        agentId: pendingTask.requestedAgentId || undefined,
        // No explicit `expanded`: the touched conversation becomes active and
        // withDefaultExpansion auto-expands the active conversation with tasks.
        name: shouldShowTaskPlaceholder ? nextConversationTitle : undefined,
        title: shouldShowTaskPlaceholder ? nextConversationTitle : undefined,
      }, isSelected);
    });
    // Optimistic title above is local display only. The backend persists the
    // first-task placeholder; PATCHing here would incorrectly mark a manual title.
    updateTaskRuntimeState((state) => ({
      ...state,
      submission: { requestId: pendingTask.id, payload: pendingTask },
    }), deployConvId);
    const acceptance = createQuestAck();
    let submissionGeneration = getRuntime(deployConvId)?.runGeneration;
    const launch = async () => {
      if (request.imageAttachments.some((image) => image.file)) {
        const controller = new AbortController();
        setRuntimeBusy(true, deployConvId);
        setRuntimeFetchController(controller, deployConvId);
        try {
          const uploadResult = await uploadImagesBestEffort(
            request.imageAttachments,
            deployConvId,
            controller.signal,
          );
          if (uploadResult.aborted) return;
          request.imageAttachments = uploadResult.uploaded;
          pendingTask.imageAttachments = uploadResult.uploaded;
          if (uploadResult.failures.length) {
            request.text = [request.text, ...uploadResult.failures].filter(Boolean).join('\n\n');
            pendingTask.requestText = request.text;
          }
          updateTaskRuntimeState((state) => ({ ...state, submission: { requestId: pendingTask.id, payload: { ...pendingTask } } }), deployConvId);
        } finally {
          const runtime = getRuntime(deployConvId);
          if (runtime?.fetchController === controller) {
            setRuntimeFetchController(null, deployConvId);
            setRuntimeBusy(false, deployConvId);
          }
        }
      }
      const stream = executeQuest(pendingTask, deployConvId, { onAccepted: acceptance.accept });
      submissionGeneration = getRuntime(deployConvId)?.runGeneration;
      return stream;
    };
    const execution = launch();
    execution.catch((error) => {
      // The failure belongs to the conversation that owns this pendingTask,
      // not whichever conversation is currently shown.
      const deployRuntime = getRuntime(deployConvId);
      if (!deployRuntime || (deployRuntime.runGeneration !== submissionGeneration && deployRuntime.activeRunId !== pendingTask.id) || (deployRuntime.activeRunId && deployRuntime.activeRunId !== pendingTask.id)) {
        return;
      }
      if (deployRuntime.abortRequested || error?.name === 'AbortError') {
        return;
      }
      console.error(error);
      const errorMessage = String(error?.message || error);
      const currentActiveTaskId = deployRuntime.activeTaskId;
      const ownedTaskId = currentActiveTaskId && currentActiveTaskId !== activeTaskIdBeforeDeploy
        ? currentActiveTaskId
        : null;
      if (ownedTaskId) {
        chatFinalizedTaskIdsRef.current.add(ownedTaskId);
        updateTaskById(ownedTaskId, (task) => ({
          ...applyTerminalTaskState(task, 'failed', {
            error: errorMessage,
            aborted: false,
          }),
        }), deployConvId);
        updateTaskRuntimeState((state) => ({ ...state, activeTaskId: null }), deployConvId);
      } else {
        failPendingDeploy({ ...request, runtimeConversationId: deployConvId, pendingTask }, error);
      }
      showToast('error', ownedTaskId ? errorMessage : `Failed to create task. ${errorMessage}`);
      setRuntimeBusy(false, deployConvId);
      setRuntimeActiveTaskId(null, deployConvId);
      setRuntimeActiveRunId(null, deployConvId);
      setRuntimeFetchController(null, deployConvId);
    });
    return acceptance.follow(execution).then(() => {
      if (conversationIdRef.current === deployConvId) {
        setComposerAttachment(null);
        if (request.contextTasks?.length) clearContextTask?.();
      }
      return true;
    }, () => false);
  }

  function handleDeploy(text, attachment, modelId, reasoningEffort, imageAttachments, agentId, providerRequest, displayText = text, annotations = [], nodeRuntimeConfigs = {}, onFollowUp, continuationOfTaskId = null) {
    const request = buildDeployRequest(text, attachment, modelId, reasoningEffort, imageAttachments, agentId, providerRequest, displayText, annotations, nodeRuntimeConfigs, continuationOfTaskId);
    const activeId = conversationIdRef.current || conversationId;
    const activeRuntime = activeId ? getRuntime(activeId) : null;
    if (!activeId || !activeRuntime) {
      showToast('error', 'Conversation runtime is unavailable.');
      return false;
    }
    if (activeRuntime.stopPromise) {
      return activeRuntime.stopPromise.then(() => {
        if (conversationIdRef.current !== activeId) return false;
        if (activeRuntime.busy) {
          showToast('error', 'The previous task is still stopping. Your message has not been sent.');
          return false;
        }
        return handleDeploy(text, attachment, modelId, reasoningEffort, imageAttachments, agentId, providerRequest, displayText, annotations, nodeRuntimeConfigs, onFollowUp, continuationOfTaskId);
      });
    }
    if (activeRuntime.stopError) { showToast('error', activeRuntime.stopError); return false; }
    // Do not acknowledge a send against a half-loaded or previously-selected
    // runtime. Returning false keeps the composer text and attachments intact.
    if (!draftConversationRef.current && (
      request.targetConversationId !== activeId
      || activeRuntime.shellSeeded
      || !canStartDeployForConversation(request.targetConversationId)
    )) {
      showToast('error', 'Conversation is still loading. Your message has not been sent; please try again shortly.');
      return false;
    }
    const activeState = activeRuntime.taskRuntimeState;
    let runningTaskId = activeRuntime.activeTaskId || activeState.activeTaskId || null;
    if (!runningTaskId) {
      const fallback = latestActiveTaskRecord(activeState, { isTaskActuallyActive, taskUpdatedTimestamp });
      runningTaskId = fallback?.taskId || fallback?.task_id || fallback?.id || null;
    }
    const runtimeRunning = Boolean(
      activeRuntime?.busy
      || activeRuntime?.fetchController
      || runningTaskId
    );
    if (runtimeRunning) {
      if (!runningTaskId) {
        showToast('error', 'The task is still starting. Try again in a moment.');
        return false;
      }
      if (attachment) {
        showToast('error', 'Runtime instructions do not support document attachments.');
        return false;
      }
      const finishFollowUp = onFollowUp?.(runningTaskId, request);
      return uploadImagesBestEffort(request.imageAttachments, activeId)
        .then((uploadResult) => {
          request.imageAttachments = uploadResult.uploaded;
          request.text = [request.text, ...uploadResult.failures].filter(Boolean).join('\n\n');
          return queueTaskInput(
            runningTaskId,
            request.text,
            request.imageAttachments,
            request.displayText,
            activeId,
            request.annotations,
          );
        })
        .then(({ input_id: inputId }) => {
          if (!inputId) throw new Error('Failed to send queued message.');
          finishFollowUp?.(inputId);
          return true;
        })
        .catch((error) => {
          finishFollowUp?.(null);
          showToast('error', String(error?.message || error));
          return false;
        });
    }
    // First send on a local draft: create the server conversation, insert the
    // sidebar record, then continue the normal deploy path.
    if (draftConversationRef.current) {
      const draftConversationId = draftConversationRef.current.id;
      // 第一条消息还在建会话 / 还没落地：这一笔既没有服务端 task 可以 steer，也不能
      // 另开一条会话、抢走 runtime。返回 false 让输入框留下文字，等这一笔落地。
      if (isDraftFirstSendInFlight(draftConversationId)) {
        showToast('info', 'The previous message is still being sent. Try again in a moment.');
        return false;
      }
      markDraftFirstSendInFlight(draftConversationId);
      stagePendingDeploy(request, draftConversationId);
      if (!canStartDeployForConversation(request.targetConversationId)) {
        return new Promise(resolve => {
          request.resolveSubmission = resolve;
          setQueuedDeploy(request);
        });
      }
      return materializeDraftConversationForSend(request)
        .then((materialized) => {
          const realConversationId = materialized?.id || null;
          if (!realConversationId) return;
          request.targetConversationId = realConversationId;
          request.runtimeConversationId = realConversationId;
          // This send was accepted on its draft before creation began. It now
          // owns a real runtime and may start in the background; navigation
          // must neither steal selection nor queue it behind the viewed chat.
          return startDeploy(request, realConversationId, materialized?.detail || null);
        })
        .catch((error) => {
          console.error('draft conversation create failed', error);
          failPendingDeploy(request, error);
          showToast('error', String(error?.message || error));
          return false;
        });
    }
    const deployConvId = activeId;
    return startDeploy(request, deployConvId);
  }

  return {
    removeConversationTaskFromWorkspace,
    handleStop,
    buildDeployRequest,
    canStartDeployForConversation,
    failPendingDeploy,
    startDeploy,
    handleDeploy,
  };
}
