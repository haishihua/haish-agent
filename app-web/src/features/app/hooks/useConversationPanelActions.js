import { useMemo, useRef } from 'react';
import { clearConversationCompletionNotices } from '../../../core/task-completion-notices.js';

/**
 * 会话面板（侧边栏）那一整组动作的装配。
 * 面板只拿成型的回调：`handle*` 失败怎么打 toast、删项目后要清掉哪些完成通知、
 * 删会话后要不要把它的通知标成已读，这些细节都留在这里，JSX 里不再展开。
 *
 * 回调集合保持稳定身份，每次调用才从 latest 读取最新状态；这样流式运行更新
 * 任务状态时，memo 后的侧边栏不会因为一串新闭包而整棵重渲染。
 */
export function useConversationPanelActions(args) {
  const latest = useRef(args);
  latest.current = args;
  return useMemo(() => {
    const reportFailure = (label, error) => {
      console.error(label, error);
      latest.current.showToast?.('error', String(error?.message || error));
    };
    return {
      onToggleCollapsed: () => latest.current.setConversationPanelCollapsed?.((collapsed) => !collapsed),
      onAddProject: () => {
        // A project alone is not a conversation: open a blank draft under the new
        // project and let the first message create the real conversation.
        latest.current.handleAddProject?.({ openDraft: true })
          .catch((error) => reportFailure('project add failed', error));
      },
      onSelectProject: (projectId) => {
        latest.current.handleSelectProject?.(projectId)
          .catch((error) => reportFailure('project select failed', error));
      },
      onToggleProject: (...args) => latest.current.handleToggleProject?.(...args),
      onRemoveProject: (projectId) => {
        const { workspaceState, viewMode } = latest.current;
        const project = workspaceState?.projects?.find((item) => item.id === projectId);
        const executionMode = viewMode === 'chat' ? 'chat' : 'bot';
        const conversationIds = (project?.conversations || [])
          .filter((item) => item.executionMode === executionMode)
          .map((item) => item.id);
        return latest.current.handleRemoveProject?.(projectId)
          .then(() => {
            latest.current.setTaskCompletionNotices?.((current) => conversationIds.reduce(
              (next, targetConversationId) => clearConversationCompletionNotices(next, targetConversationId),
              current,
            ));
          });
      },
      onAddConversation: (projectId, options) => {
        latest.current.handleAddConversation?.(projectId, options)
          .catch((error) => reportFailure('conversation add failed', error));
      },
      onSelectConversation: (projectId, nextConversationId) => {
        latest.current.handleSelectConversation?.(projectId, nextConversationId)
          .catch((error) => reportFailure('conversation select failed', error));
      },
      onSelectTask: (projectId, targetConversationId, task) => {
        latest.current.handleSelectWorkflowTask?.(projectId, targetConversationId, task)
          .catch((error) => reportFailure('task select failed', error));
      },
      // Activity rows reuse the same selection paths as the project tree, so the
      // failure toast stays here instead of leaking into AppShell.
      onSelectActivity: ({ project, conversation, task } = {}) => {
        if (!project?.id || !conversation?.id) return;
        const pending = project.executionMode === 'bot'
          ? latest.current.handleSelectWorkflowTask?.(project.id, conversation.id, task)
          : latest.current.handleSelectConversation?.(project.id, conversation.id)
            .then(() => latest.current.markConversationTaskCompletionsViewed?.(conversation.id));
        Promise.resolve(pending).catch((error) => reportFailure('activity select failed', error));
      },
      onToggleConversationTasks: (...args) => latest.current.handleToggleConversationTasks?.(...args),
      onToggleProjectConversations: (...args) => latest.current.handleToggleProjectConversations?.(...args),
      onDeleteConversation: (projectId, nextConversationId) => (
        latest.current.handleDeleteConversation?.(projectId, nextConversationId)
          .then(() => latest.current.markConversationTaskCompletionsViewed?.(nextConversationId))
      ),
      onRenameConversation: (...args) => latest.current.handleRenameConversation?.(...args),
      onPinConversation: (...args) => latest.current.handlePinConversation?.(...args),
      onPinProject: (...args) => latest.current.handlePinProject?.(...args),
      onReorderConversations: (...args) => latest.current.handleReorderConversations?.(...args),
      onReorderProjects: (...args) => latest.current.handleReorderProjects?.(...args),
    };
  }, []);
}
