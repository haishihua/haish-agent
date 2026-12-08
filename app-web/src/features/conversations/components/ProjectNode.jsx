import { translate as uiText, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import React from 'react';
import { useReorderDropPosition } from '../hooks/useReorderDropPosition.js';
import { PortalTooltip } from '../../../shared/ui/PortalTooltip.jsx';
import { ConversationAction } from './ConversationIcons.jsx';
import { ConversationNode } from './ConversationNode.jsx';
import { EnvironmentIcon } from '../../../shared/ui/EnvironmentProvider.jsx';
import { TaskRecordCompact } from './ConversationTaskCards.jsx';
import { useConversationOrderAnimation } from '../hooks/useConversationOrderAnimation.js';
import { projectCreatedTimestamp, projectWorkflowTasks } from '../model/workspace-state.js';
import { newEntryLabel } from '../model/new-entry.js';
import { DEFAULT_PREVIEW, PREVIEW_PAGE_SIZE, nextExtraVisible, previewWhenHidden } from '../model/list-preview.js';

function formatProjectCreated(ts) {
  if (!ts) return '';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function ConversationDropEnd({ projectId, onDropConversation }) {
  useUiLocale();
  const [dragOver, setDragOver] = React.useState(false);
  return (
    <div
      className={`conversation-drop-end${dragOver ? ' drag-over' : ''}`}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('text/plain')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setDragOver(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        setDragOver(false);
      }}
      onDrop={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('text/plain')) return;
        event.preventDefault();
        setDragOver(false);
        const sourceId = event.dataTransfer.getData('text/plain');
        if (sourceId) {
          onDropConversation?.(projectId, sourceId, null, 'after');
        }
      }}
    />
  );
}

export function ProjectNode({
  project,
  workspaceState,
  terminalNotices,
  taskTerminalNotices,
  onSelectProject,
  onToggleProject,
  onRemoveProject,
  onAddConversation,
  onSelectConversation,
  onSelectTask,
  showTaskRecords = true,
  workflowTaskMode = false,
  activeTaskId = null,
  onRequestDeleteConversation,
  onRequestDeleteTask,
  onRequestRenameConversation,
  onRequestRenameProject,
  onPinConversation,
  onPinProject,
  onDropConversation,
  onDropProject,
  onOpenTaskReport,
  onRetryTask,
  taskPreviewLimit = PREVIEW_PAGE_SIZE,
  conversationPreviewLimit = PREVIEW_PAGE_SIZE,
  panelCollapsed = false,
}) {
  useUiLocale();
  const isActiveProject = workspaceState.activeProjectId === project.id;
  const isPinned = Boolean(project.pinned);
  const projectCreated = projectCreatedTimestamp(project);
  const allConversations = Array.isArray(project.conversations) ? project.conversations : [];
  const allWorkflowTasks = React.useMemo(
    () => workflowTaskMode ? projectWorkflowTasks(project) : [],
    [project, workflowTaskMode],
  );
  const conversationLimit = Math.max(1, Number(conversationPreviewLimit) || PREVIEW_PAGE_SIZE);
  const [extraVisible, setExtraVisible] = React.useState(DEFAULT_PREVIEW);
  const listVisible = Boolean(project.expanded) && !panelCollapsed;
  const visibleConversations = allConversations.slice(0, conversationLimit + extraVisible.chat);
  const hiddenConversationCount = Math.max(0, allConversations.length - visibleConversations.length);
  const taskLimit = Math.max(1, Number(taskPreviewLimit) || PREVIEW_PAGE_SIZE);
  const visibleWorkflowTasks = allWorkflowTasks.slice(0, taskLimit + extraVisible.bot);
  const hiddenWorkflowTaskCount = Math.max(0, allWorkflowTasks.length - visibleWorkflowTasks.length);
  const hiddenCount = workflowTaskMode ? hiddenWorkflowTaskCount : hiddenConversationCount;
  const mode = workflowTaskMode ? 'bot' : 'chat';
  const registerConversationNode = useConversationOrderAnimation(visibleConversations);
  const { dropPosition, setDropPosition, handleDragOver, handleDragLeave } = useReorderDropPosition();

  // Folding the list away — the project icon, or the whole conversation panel —
  // drops the "Show more" expansion, so opening it again falls back to the
  // default preview instead of the previously expanded list.
  React.useEffect(() => {
    setExtraVisible((previous) => previewWhenHidden(previous, listVisible));
  }, [listVisible]);

  function handleDragStart(event) {
    event.dataTransfer.setData('application/x-project-id', project.id);
    event.dataTransfer.effectAllowed = 'move';
  }

  function handleDrop(event) {
    event.preventDefault();
    event.stopPropagation();
    const sourceId = event.dataTransfer.getData('application/x-project-id');
    const position = dropPosition;
    setDropPosition(null);
    if (sourceId && sourceId !== project.id) {
      onDropProject?.(sourceId, project.id, position);
    }
  }

  function handleDragEnd() {
    setDropPosition(null);
  }

  return (
    <div className={`project-node ${isActiveProject ? 'active' : ''} ${dropPosition ? `drag-over drag-over-${dropPosition}` : ''}`}>
      <div
        role="button"
        tabIndex={0}
        aria-current={isActiveProject ? 'location' : undefined}
        className="project-row"
        draggable={true}
        onClick={() => onSelectProject(project.id)}
        onDoubleClick={(event) => {
          // 双击行改名（跟会话行同一个手势）；点的是展开折叠图标或动作按钮时不算。
          if (event.target.closest?.('.project-icon-toggle, .conversation-actions, .conversation-icon-btn')) return;
          event.preventDefault();
          event.stopPropagation();
          onRequestRenameProject?.(project);
        }}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelectProject(project.id); }}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onDragEnd={handleDragEnd}
      >
        <button
          type="button"
          className="project-icon-toggle"
          aria-label={project.expanded ? uiText("Collapse project") : uiText("Expand project")}
          aria-expanded={project.expanded}
          onClick={(event) => { event.stopPropagation(); onToggleProject(project.id); }}
        >
          <span className={`ico ${project.expanded ? 'ico-folder-open' : 'ico-folder'}`} aria-hidden="true" />
        </button>
        <PortalTooltip
          position="below"
          multiline
          text={(
            <span className="project-tooltip-content">
              <span className="project-tooltip-name">{project.name}</span>
              {project.workspacePath ? <span className="project-tooltip-path">{project.workspacePath}</span> : null}
              {projectCreated ? <span className="project-tooltip-meta">创建于 {formatProjectCreated(projectCreated)}</span> : null}
            </span>
          )}
        >
          <span className="project-name">
            {project.name}
            {project.environment?.target?.kind === 'wsl' ? (
              <small className="project-wsl-badge" title={[project.environment.target.instance, project.environment.path].filter(Boolean).join(' · ')}>WSL</small>
            ) : null}
          </span>
        </PortalTooltip>
        <EnvironmentIcon project={project} />
        <span className="conversation-actions">
          <PortalTooltip text={isPinned ? uiText("Unpin project") : uiText("Pin project")} position="below">
            <button
              type="button"
              className={`conversation-icon-btn conversation-pin-toggle${isPinned ? ' pinned' : ''}`}
              aria-label={isPinned ? uiText("Unpin project") : uiText("Pin project")}
              onClick={(event) => { event.stopPropagation(); onPinProject?.(project.id); }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 17v5"/>
                <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>
              </svg>
            </button>
          </PortalTooltip>
          {/* 两种模式的项目行都有「新建」：会话模式开一条空白会话，任务模式开一条
              空白任务——任务面板少了它，新建就只能跑去会话模式里做。 */}
          <ConversationAction
            label={newEntryLabel(workflowTaskMode ? 'bot' : 'chat')}
            icon="multiple"
            tooltipPosition="below"
            onClick={() => {
              if (!project.expanded) onToggleProject(project.id);
              onAddConversation(project.id);
            }}
          />
          {project.removable && <ConversationAction label={uiText("Remove project")} icon="trash" tooltipPosition="below" onClick={() => onRemoveProject(project)} />}
        </span>
      </div>

      {project.expanded && (
        <div className="project-conversations">
          {workflowTaskMode ? visibleWorkflowTasks.map(({ task, conversation, conversationId }) => {
            const taskId = task.taskId || task.task_id || task.id;
            return (
              <TaskRecordCompact
                key={taskId}
                task={task}
                active={isActiveProject && taskId === activeTaskId}
                terminalNotice={taskTerminalNotices?.[taskId] || ''}
                onSelect={() => onSelectTask?.(project.id, conversationId, task)}
                onOpenReport={onOpenTaskReport}
                showStatusIcon={false}
                actions={(
                  <span className="conversation-actions">
                    <ConversationAction
                      label={uiText("Delete task")}
                      icon="trash"
                      onClick={() => onRequestDeleteTask?.(project, conversation, task)}
                    />
                  </span>
                )}
              />
            );
          }) : visibleConversations.map((conversation) => (
            <ConversationNode
              key={conversation.id}
              project={project}
              conversation={conversation}
              active={isActiveProject && workspaceState.activeConversationId === conversation.id}
              nodeRef={(node) => registerConversationNode(conversation.id, node)}
              terminalStatus={terminalNotices?.[conversation.id] || ''}
              taskPreviewLimit={taskPreviewLimit}
              onSelectConversation={onSelectConversation}
              showTaskRecords={showTaskRecords}
              onRequestDeleteConversation={onRequestDeleteConversation}
              onRequestRenameConversation={onRequestRenameConversation}
              onPinConversation={onPinConversation}
              onDropConversation={onDropConversation}
              onOpenTaskReport={onOpenTaskReport}
              onRetryTask={onRetryTask}
            />
          ))}
          {(hiddenCount > 0 || extraVisible[mode] > 0) && (
            <button
              type="button"
              className="conversation-show-more"
              onClick={() => setExtraVisible((previous) => ({
                ...previous,
                [mode]: nextExtraVisible(previous[mode], hiddenCount),
              }))}
            >
              {hiddenCount > 0 ? uiText("Show more") : uiText("Show less")}
            </button>
          )}
          {!workflowTaskMode ? <ConversationDropEnd projectId={project.id} onDropConversation={onDropConversation} /> : null}
        </div>
      )}
    </div>
  );
}

export function ProjectDropEnd({ onDropProject }) {
  useUiLocale();
  const [dragOver, setDragOver] = React.useState(false);
  return (
    <div
      className={`project-drop-end${dragOver ? ' drag-over' : ''}`}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('application/x-project-id')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setDragOver(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        setDragOver(false);
      }}
      onDrop={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('application/x-project-id')) return;
        event.preventDefault();
        setDragOver(false);
        const sourceId = event.dataTransfer.getData('application/x-project-id');
        if (sourceId) {
          onDropProject?.(sourceId, null, 'after');
        }
      }}
    />
  );
}
