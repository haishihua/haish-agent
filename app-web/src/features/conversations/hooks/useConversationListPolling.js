import React from 'react';
import { API_BASE } from '../../../shared/api/base.js';
import { apiFetch } from '../../../shared/api/client.js';
import { syncProjects } from '../api/project-sync.js';
import { isTaskSettled } from '../../../core/run-status.js';
import { conversationRuntimeHasLiveTurn } from '../model/runtime-restore-guard.js';
import { startPolling } from '../../../shared/lib/polling.js';

const CONVERSATION_LIST_POLL_INTERVAL_MS = 3000;

function recoverMissingTurns(conversation, conversationIdRef, api, signal) {
  const id = conversation.conversation_id;
  const runtime = api.getRuntime(id);
  if (!runtime || runtime.shellSeeded || runtime.taskRecoveryRequest) return;
  const activation = api.conversationActivationSeqRef.current;
  const isCurrent = () => conversationIdRef.current === id
    && api.conversationActivationSeqRef.current === activation && !api.conversationDetailAbortRef.current
    && !conversationRuntimeHasLiveTurn(runtime) && !runtime.pendingRetry && !runtime.taskRuntimeState.submission
    && (!runtime.taskRuntimeState.pendingTask || isTaskSettled(runtime.taskRuntimeState.pendingTask));
  if (!isCurrent()) return;

  // Live turns have their own poller. A remote turn can start AND finish
  // between snapshots, so it may never have entered the local task order.
  const state = runtime.taskRuntimeState;
  const lastId = conversation.last_task_id;
  const staleLatest = lastId && lastId === state.taskOrder.at(-1) && lastId !== state.latestTaskId;
  const missing = conversation.tasks?.some((task) => task.task_id
    && (!state.tasksById[task.task_id] || (staleLatest && task.task_id === lastId)) && isTaskSettled(task));
  if (!missing) return;
  return api.recoverConversationTasks(id, { expectedRuntime: runtime, signal, directorySync: { isCurrent } });
}

export function useConversationListPolling({
  activeConversationExecutionMode,
  conversationIdRef,
  directorySelectionApiRef,
  draftConversationRef,
  enabled,
  executionMode,
  replaceWorkspaceModeFromProjects,
  setWorkspaceState,
}) {
  const initialRefreshDoneRef = React.useRef(false);
  React.useEffect(() => {
    if (!enabled) return undefined;

    let stopped = false;
    let inFlight = false;
    let controller = null;
    let previousPayload = '';

    // "当前会话不在列表里"可能只是这份快照拍在它建好之前（刚创建的会话、正在恢复
    // 的路由）：先向服务端确认，只有真 404 才把它判死。凭一次过期快照就换目标会把
    // 在途发送的 runtime 一并清掉，而它其实还在。
    const conversationIsMissingOnServer = async (conversationIdValue, signal) => {
      try {
        const response = await apiFetch(
          `${API_BASE}/api/conversations/${encodeURIComponent(conversationIdValue)}`,
          { method: 'GET', signal },
          { json: false },
        );
        return response.status === 404;
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        // 网络抖动不下结论：等下一轮，宁可晚一点收敛也不能误删在途会话。
        return false;
      }
    };

    const refresh = async () => {
      if (stopped || inFlight) return;
      inFlight = true;
      controller = new AbortController();
      try {
        const payload = await syncProjects(executionMode, undefined, controller.signal);
        if (stopped) return;
        const projects = Array.isArray(payload?.projects) ? payload.projects : [];
        const currentConversationId = conversationIdRef.current;
        let currentConversation;
        for (const project of projects) {
          currentConversation = project.conversations?.find((row) => row.conversation_id === currentConversationId);
          if (currentConversation) break;
        }
        const signature = payload.version || JSON.stringify(projects);
        const removalPending = Boolean(
          currentConversationId
          && activeConversationExecutionMode === executionMode
          && !currentConversation
        );
        const missingConfirmed = removalPending
          ? await conversationIsMissingOnServer(currentConversationId, controller.signal)
          : false;
        if (stopped) return;
        if (signature !== previousPayload && (!removalPending || missingConfirmed)) {
          setWorkspaceState((state) => replaceWorkspaceModeFromProjects(
            executionMode,
            projects,
            state,
            draftConversationRef.current,
          ));
          previousPayload = signature;
        }
        // The directory version can be unchanged after an interrupted recovery
        // or a local run. Compare with the displayed history on every successful poll.
        if (executionMode === 'chat' && currentConversation && !draftConversationRef.current) {
          await recoverMissingTurns(currentConversation, conversationIdRef, directorySelectionApiRef.current, controller.signal);
        }
        if (missingConfirmed) {
          const fallbackProject = projects.find((project) => (project.conversations || []).length > 0)
            || projects[0]
            || null;
          Promise.resolve(directorySelectionApiRef.current.handleActiveConversationRemoved?.({
            projectId: fallbackProject?.project_id || null,
            conversationId: fallbackProject?.conversations?.[0]?.conversation_id || null,
          })).catch((error) => {
            if (!stopped) console.warn('conversation replacement failed', error);
          });
        }
      } catch (error) {
        if (!stopped && error?.name !== 'AbortError') {
          console.warn('conversation list refresh failed', error);
          throw error;
        }
      } finally {
        inFlight = false;
        controller = null;
      }
    };

    const stopPolling = startPolling(refresh, {
      interval: CONVERSATION_LIST_POLL_INTERVAL_MS,
      immediate: !initialRefreshDoneRef.current,
    });
    initialRefreshDoneRef.current = true;
    return () => {
      stopped = true;
      controller?.abort();
      stopPolling();
    };
  }, [
    activeConversationExecutionMode,
    conversationIdRef,
    directorySelectionApiRef,
    draftConversationRef,
    enabled,
    executionMode,
    replaceWorkspaceModeFromProjects,
    setWorkspaceState,
  ]);
}
