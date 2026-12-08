import { translate as remainingUiText, useLocale as useRemainingUiLocale } from '../../../shared/lib/locale.js';
import { isRuntimeDetailLive, runtimeDetailTarget } from '../model/runtime-detail-target.js';
import './runtime/workflow-detail-pull.css';
import { saveWorkflowLayout } from '../../../core/workflow-layout-store.js';
import { workflowDisplayConfig } from '../model/workflow-display-config.js';
import { traceWorkflow } from '../../../core/workflow-diagnostics.js';
import React from 'react';
import { workflowVisibleEdges } from '../../../core/workflow-visible-edges.js';
import { WorkflowRuntimeConfig } from './WorkflowRuntimeConfig.jsx';
import { approvalStore } from '../../../core/approval-store.js';
import { workflowAttentionRequest } from '../model/workflow-attention.js';
import { workflowControlEvents } from '../model/workflow-control-events.js';
import { reconcileRuntimeFlowNodes } from '../model/runtime-flow-nodes.js';
import {
  Background,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
} from '@xyflow/react';
import { workflowAgentName } from '../../../core/assistant-name.js';
import { isTerminalTaskStatus } from '../../../core/run-status.js';
import { workflowRuntimeDisplayStatus, workflowRuntimeNodeStatus } from '../model/runtime-status.js';
import {
  layoutRuntimeWorkflow,
  workflowArrangementPositions,
  workflowNodeOutcomesFromEvents,
  workflowTraversedLoopNodeIds,
} from '../../../core/runtime-workflow-layout.js';
import { useWorkflowCanvasWidth } from '../hooks/useWorkflowCanvasWidth.js';
import { ScrollToBottomButton } from '../../../shared/ui/ScrollToBottomButton.jsx';
import { workflowRouteHandles, workflowUsedSideHandles } from '../model/workflow-canvas-editing.js';
import { useWorkflowCanvasPreferences } from '../hooks/useWorkflowCanvasPreferences.js';
import { workflowFitOptions, saveWorkflowCanvasPreferences } from '../model/workflow-canvas-preferences.js';
import { WorkflowCanvasControls } from './WorkflowCanvasControls.jsx';
import { AppIcon } from '../../../shared/ui/AppIcon.jsx';
import {
  WorkflowCanvasEdge,
  WorkflowFlowNode,
  WORKFLOW_FIT_OPTIONS,
  workflowEdgeAppearance,
} from './WorkflowFlowNode.jsx';
import {
  workflowFeedbackTargetIds,
  workflowNodePorts,
} from '../model/workflow-node-ports.js';
import { workflowNodeAccent } from '../model/workflow-node-presentation.js';
import { eventNodeId, nodeAttempts, visibleNodeAttempts } from '../../../core/node-attempts.js';
import { isWorkflowExecutableNode } from '../../../core/workflow-defaults.js';
import { WorkflowNodeDetailHead } from './runtime/WorkflowNodeDetailHead.jsx';
import { WorkflowNodeAttempts } from './runtime/WorkflowNodeAttempts.jsx';
import { WorkflowDetailResizer } from './runtime/WorkflowDetailResizer.jsx';
import { MessageAnnotations } from '../../chat/components/MessageAnnotations.jsx';
import { FitWorkflow, RuntimeSelectionLink } from './runtime/WorkflowCanvasOverlays.jsx';

const EMPTY_OPTIONS = [];

const STATUS_COPY = {
  pending: 'Waiting',
  queued: 'Waiting',
  running: 'Running',
  waiting_input: 'Waiting for input',
  waiting_approval: 'Awaiting approval',
  approval: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
  done: 'Completed',
  succeeded: 'Succeeded',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

function workflowIdentity(workflow) {
  return String(workflow?.workflow_id || workflow?.id || '').trim();
}

const NODE_TYPES = { workflowNode: WorkflowFlowNode };
const EDGE_TYPES = { workflowEdge: WorkflowCanvasEdge };

function activeNodeIdsFromEvents(eventLog) {
  const active = new Set();
  for (const event of Array.isArray(eventLog) ? eventLog : []) {
    if (event.type === 'workflow_edge_selected') {
      active.delete(String(event.fromNodeId || event.from_node_id || ''));
    }
    const nodeId = eventNodeId(event);
    if (!nodeId) continue;
    if (event.type === 'workflow_node_started') active.add(nodeId);
    if (event.type === 'workflow_node_finished') active.delete(nodeId);
  }
  return active;
}

// 面板 = 头部（WorkflowNodeDetailHead）+ 执行列表（WorkflowNodeAttempts）+ 拖拽条
// （WorkflowDetailResizer）。这里只留页签/折叠/滚动这些必须跨子组件存活的状态。
function NodeDetail({ node, task, run, status, attention = null, onClose, onResize, onResizeBy, onRetry, agentName = '', agentOptions = [], providerOptions = [], runtimeConfig = {}, inheritedConfig = false, onRuntimeConfigChange, configReadOnly = false, annotationDrafts = [], onSaveAnnotation, onAnnotationError }) {
  const detailBodyRef = React.useRef(null);
  const live = isRuntimeDetailLive(status);
  const [detailTab, setDetailTab] = React.useState(() => live || run?.nodes?.[node.id] || nodeAttempts(task, node.id).length ? 'result' : 'config');
  const wasLiveRef = React.useRef(live);
  React.useEffect(() => {
    // Follow the transition into execution once, without overriding a user's
    // explicit tab choice on every streamed update.
    if (live && !wasLiveRef.current) setDetailTab('result');
    wasLiveRef.current = live;
  }, [live]);
  const attentionKey = attention?.key || '';
  React.useEffect(() => {
    if (attentionKey) setDetailTab('result');
  }, [attentionKey]);
  React.useEffect(() => {
    if (!attentionKey || !detailBodyRef.current) return undefined;
    const body = detailBodyRef.current;
    const reveal = () => {
      const latest = body.querySelector('.workflow-detail-attempt.is-latest') || body;
      const card = latest.querySelector('.haish-user-input-card, .haish-approval-card');
      if (!card) return;
      card.scrollIntoView({ block: 'nearest' });
      observer.disconnect();
    };
    const observer = new MutationObserver(reveal);
    observer.observe(body, { childList: true, subtree: true });
    reveal();
    return () => observer.disconnect();
  }, [attentionKey]);
  const isAgent = node.type === 'agent';
  const hasRuntimeConfig = isAgent || node.type === 'llm';
  const showResult = !hasRuntimeConfig || detailTab === 'result';
  const tabId = React.useId();
  const selectTab = (tab) => {
    setDetailTab(tab);
    if (detailBodyRef.current) detailBodyRef.current.scrollTop = 0;
  };
  const attempts = React.useMemo(() => nodeAttempts(task, node.id), [node.id, task]);
  const latestResult = run?.nodes?.[node.id] || null;
  const visibleAttempts = visibleNodeAttempts(attempts, latestResult, node.id);
  const latestAttempt = visibleAttempts.at(-1) || null;
  const canRetry = onRetry
    && isTerminalTaskStatus(task?.status)
    && visibleAttempts.length > 0
    && isWorkflowExecutableNode(node.type);
  const retryLatest = React.useCallback(() => onRetry?.(node.id), [node.id, onRetry]);

  return (
    <aside className={`workflow-detail-panel is-${status}${hasRuntimeConfig ? ' has-runtime-tabs' : ''}`} data-node-id={node.id} aria-label={`${agentName || node.label || node.id} execution details`}>
      <WorkflowDetailResizer onResize={onResize} onResizeBy={onResizeBy} />
      <WorkflowNodeDetailHead
        node={node}
        status={status}
        statusCopy={STATUS_COPY[status] || status}
        isAgent={isAgent}
        hasRuntimeConfig={hasRuntimeConfig}
        agentOptions={agentOptions}
        agentName={agentName}
        detailTab={detailTab}
        tabId={tabId}
        selectTab={selectTab}
        onClose={onClose}
      />
      <div className="workflow-detail-scroll-region">
        <div ref={detailBodyRef} className={`workflow-detail-body chat-message-list${showResult ? '' : ' is-config'}`} aria-live="polite" role={hasRuntimeConfig ? 'tabpanel' : undefined} id={hasRuntimeConfig ? `${tabId}-panel` : undefined} aria-labelledby={hasRuntimeConfig ? `${tabId}-${detailTab}-tab` : undefined}>
          {hasRuntimeConfig && !showResult ? <WorkflowRuntimeConfig nodeType={node.type} inherited={inheritedConfig} value={runtimeConfig} providerOptions={providerOptions} agentOptions={agentOptions} readOnly={configReadOnly} onChange={onRuntimeConfigChange} /> : null}
          {showResult ? (
            <WorkflowNodeAttempts
              node={node}
              task={task}
              attempts={attempts}
              latestResult={latestResult}
              status={status}
              attention={attention}
              agentName={agentName}
              agentOptions={agentOptions}
              runtimeConfig={runtimeConfig}
              canRetry={canRetry}
              retryLatest={retryLatest}
            />
          ) : null}
        </div>
        {showResult && onSaveAnnotation ? <MessageAnnotations listRef={detailBodyRef}
          drafts={annotationDrafts} items={annotationDrafts.map((item, index) => ({ item, index: index + 1, key: item.id }))}
          onSave={onSaveAnnotation} onError={onAnnotationError || (() => {})} /> : null}
        {showResult ? <ScrollToBottomButton
          scrollRef={detailBodyRef}
          autoFollow
          resetKey={`${node.id}:${latestAttempt?.id || ''}`}
        /> : null}
      </div>

    </aside>
  );
}

function WorkflowCanvas({ workflow, task, composer, annotationControllerRef, onRetry, agentOptions = EMPTY_OPTIONS, onOpenConfig = null, providerOptions = [], nodeRuntimeConfigs = {}, onNodeRuntimeConfigChange, configReadOnly = false, annotationDrafts = [], onSaveAnnotation, onAnnotationError }) {
  useRemainingUiLocale();
  const controlEvents = workflowControlEvents(task?.eventLog);
  const [pendingInputs, setPendingInputs] = React.useState([]);
  const [pendingApprovals, setPendingApprovals] = React.useState([]);
  React.useEffect(() => approvalStore.subscribeInputs(setPendingInputs), []);
  React.useEffect(() => approvalStore.subscribe(setPendingApprovals), []);
  const attention = workflowAttentionRequest(workflow, task, pendingInputs, pendingApprovals);
  const attentionNodeId = attention?.nodeId || '';
  const attentionStatus = attention?.status || '';
  const attentionKey = attention?.key || '';
  const previousAttentionRef = React.useRef('');
  const [selectedNodeId, setSelectedNodeId] = React.useState('');
  const manualDetailRef = React.useRef(false);
  const chooseDetail = (id) => { manualDetailRef.current = true; setSelectedNodeId(id); };
  const previousSelectionRef = React.useRef({ nodeId: '', status: 'pending' });
  const followApprovalBranchRef = React.useRef('');
  const [detailWidth, setDetailWidth] = React.useState(520);
  const layoutRef = React.useRef(null);
  const canvasRef = React.useRef(null);
  const canvasWidth = useWorkflowCanvasWidth(canvasRef);
  const displayWorkflowId = workflowIdentity(workflow);
  const taskWorkflowId = workflowIdentity(task?.workflowSnapshot);
  const run = taskWorkflowId && displayWorkflowId && taskWorkflowId === displayWorkflowId
    ? task?.workflowRun
    : null;
  const activeEventNodeIds = React.useMemo(
    () => activeNodeIdsFromEvents(controlEvents),
    [controlEvents],
  );
  const eventNodeOutcomes = React.useMemo(
    () => workflowNodeOutcomesFromEvents(controlEvents),
    [controlEvents],
  );
  const traversedLoopNodeIds = React.useMemo(
    () => workflowTraversedLoopNodeIds(workflow, run),
    [run, workflow],
  );
  const workflowKey = `${displayWorkflowId}:${workflow?.version || ''}`;
  // 排布与画布宽度无关（列数是常数）：同一张图在配置页和运行页永远排出同一个形状。
  const visibleEdges = React.useMemo(() => workflowVisibleEdges(workflow), [workflow]);
  const layout = React.useMemo(
    () => layoutRuntimeWorkflow(workflow?.nodes, visibleEdges),
    [visibleEdges, workflow?.nodes],
  );
  // 排布只从配置页保存的位置来（见 workflowArrangementPositions）；这里是只读视图，
  // 节点不可拖：改图一律在配置页做，运行页只负责显示。
  const canvasPreferences = useWorkflowCanvasPreferences(workflow?.workflow_id || workflow?.id);
  const routes = React.useMemo(() => canvasPreferences.routes || {}, [canvasPreferences.routes]);
  const [arrangementRevision, setArrangementRevision] = React.useState(0);
  const arrangement = React.useMemo(() => {
    // Dragging changes local storage without changing the workflow definition.
    void arrangementRevision;
    return workflowArrangementPositions(workflow);
  }, [workflow, arrangementRevision]);
  const layoutKey = `${layout.columns}:${layout.rowCount}:${canvasWidth}`;
  const executedNodeIds = React.useMemo(() => new Set([
    ...Object.keys(run?.nodes || {}),
    ...(run?.current_node_id ? [String(run.current_node_id)] : []),
    ...controlEvents
      .filter((event) => event.type === 'workflow_node_started')
      .map((event) => eventNodeId(event))
      .filter(Boolean),
  ]), [run?.nodes, run?.current_node_id, controlEvents]);
  const canOpenNodeDetail = React.useCallback((node) => (
    Boolean(node)
    && (node.type === 'output' || isWorkflowExecutableNode(node.type))
    && (node.type === 'output' || node.type === 'agent' || node.type === 'llm' || executedNodeIds.has(String(node.id)) || String(node.id) === attentionNodeId)
  ), [attentionNodeId, executedNodeIds]);
  // 回环端口（次级→主链那条边的落点）只有一份判断，和配置页调同一个函数。
  const feedbackTargetIds = React.useMemo(
    () => workflowFeedbackTargetIds(workflow?.edges, layout.meta),
    [layout, workflow?.edges],
  );

  const previousDetailScope = React.useRef(null);
  React.useLayoutEffect(() => {
    const previous = previousDetailScope.current;
    const taskId = task?.taskId;
    previousDetailScope.current = { workflowKey, taskId };
    const retryHandoff = previous?.workflowKey === workflowKey && previous.taskId
      && task?.sourceTaskId === previous.taskId && task?.rerunFromNodeId;
    if (retryHandoff) {
      manualDetailRef.current = true;
      setSelectedNodeId(String(task.rerunFromNodeId));
      return;
    }
    manualDetailRef.current = false;
    setSelectedNodeId('');
    followApprovalBranchRef.current = '';
    previousSelectionRef.current = { nodeId: '', status: 'pending' };
    previousAttentionRef.current = '';
  }, [workflowKey, task?.taskId, task?.sourceTaskId, task?.rerunFromNodeId]);
  React.useEffect(() => {
    if (attentionKey && attentionKey !== previousAttentionRef.current) {
      followApprovalBranchRef.current = '';
      setSelectedNodeId(attentionNodeId);
    }
    previousAttentionRef.current = attentionKey;
  }, [attentionKey, attentionNodeId, workflowKey, task?.taskId]);

  // Token updates replace the task object, but do not change canvas state.
  const { status, completedAt, completed_at, serverFinished, rerunFromNodeId, sourceRunId,
    workflowRun, requestedProvider, requestedModelId, requestedReasoningEffort,
    profileId, profileDisplayName } = task || {};
  const providerModel = task?.providerState?.model;
  const canvasTask = React.useMemo(() => ({ status, completedAt, completed_at, serverFinished,
    rerunFromNodeId, sourceRunId, workflowRun, requestedProvider, requestedModelId,
    requestedReasoningEffort, providerState: { model: providerModel }, profileId, profileDisplayName,
  }), [status, completedAt, completed_at, serverFinished, rerunFromNodeId, sourceRunId,
    workflowRun, requestedProvider, requestedModelId, requestedReasoningEffort, providerModel, profileId, profileDisplayName]);
  const nodeConfigKey = JSON.stringify(nodeRuntimeConfigs);
  const providerCatalogKey = JSON.stringify(providerOptions.map((item) => ({ id: item.id, provider: item.provider, legacySelectors: item.legacySelectors })));
  const layoutNodes = React.useMemo(() => {
    const configs = JSON.parse(nodeConfigKey);
    const providers = JSON.parse(providerCatalogKey);
    return (workflow?.nodes || []).map((node) => {
    const status = String(node.id) === attentionNodeId ? attentionStatus : workflowRuntimeNodeStatus(node, run, canvasTask, activeEventNodeIds, eventNodeOutcomes, traversedLoopNodeIds);
    const id = String(node.id);
    const layoutMeta = layout.meta.get(id);
    const runtimeDetailAvailable = canOpenNodeDetail(node);
    const config = workflowDisplayConfig(node, { nodes: workflow?.nodes || [] }, canvasTask, configs, configReadOnly, providers);
    const provider = providers.find((item) => item.id === config.llm_config_id)?.provider;
    const runtimeNode = node.type === 'agent' ? { ...node, agent_id: config.agent_id } : node;
    const agentName = workflowAgentName(config.agent_id, canvasTask, agentOptions);
    return {
      // ponytail: reuse the editor node renderer; runtime only supplies status/config data.
      id,
      type: 'workflowNode',
      position: arrangement.get(id) || layout.positions.get(id) || { x: 0, y: 0 },
      data: {
        workflowNode: runtimeNode,
        agentOptions,
        ...(node.type === 'agent' ? { runtimeAgentName: agentName } : {}),
        runtimeStatus: status,
        runtimeStatusLabel: STATUS_COPY[status],
        runtimeDetailAvailable,
        ...(['agent', 'llm'].includes(node.type) ? { runtimeModelId: config.model_id, runtimeProvider: provider || config.llm_config_id || config.provider } : {}),
        feedbackTarget: feedbackTargetIds.has(id),
        usedSideHandles: workflowUsedSideHandles(id, workflow?.edges, routes),
        // 端口（含 loop 的 retry 出口）只有一份来源：两页都从 workflowNodePorts 取。
        ...workflowNodePorts(node, layoutMeta),
      },
      connectable: false,
    };
    });
  }, [attentionNodeId, attentionStatus, activeEventNodeIds, agentOptions, arrangement, canOpenNodeDetail, eventNodeOutcomes, feedbackTargetIds, layout, run, canvasTask, configReadOnly, traversedLoopNodeIds, workflow?.nodes, workflow?.edges, routes, nodeConfigKey, providerCatalogKey]);
  const [nodes, setNodes, onNodesChange] = useNodesState(layoutNodes);
  React.useEffect(() => { setNodes((current) => reconcileRuntimeFlowNodes(current, layoutNodes)); }, [layoutNodes, setNodes]);
  const nodeById = React.useMemo(() => new Map((workflow?.nodes || []).map((node) => [String(node.id), node])), [workflow?.nodes]);
  const statusById = React.useMemo(
    () => new Map((workflow?.nodes || []).map((node) => [String(node.id), workflowRuntimeNodeStatus(node, run, canvasTask, activeEventNodeIds, eventNodeOutcomes, traversedLoopNodeIds)])),
    [activeEventNodeIds, eventNodeOutcomes, run, canvasTask, traversedLoopNodeIds, workflow?.nodes],
  );
  const autoDetailTarget = runtimeDetailTarget({
    status: workflowRuntimeDisplayStatus(task),
    // A terminal summary already identifies End; do not wait for run hydration.
    nodes: taskWorkflowId === displayWorkflowId ? workflow?.nodes : [],
    statuses: statusById, currentNodeId: run?.current_node_id, canOpen: canOpenNodeDetail,
  });
  React.useLayoutEffect(() => {
    if (autoDetailTarget && !attentionKey && !manualDetailRef.current) {
      setSelectedNodeId(autoDetailTarget);
    }
  }, [autoDetailTarget, attentionKey, workflowKey, task?.taskId]);
  const selectedTransitions = React.useMemo(() => controlEvents
    .filter((event) => event.type === 'workflow_edge_selected')
    .map((event) => ({
      from: String(event.fromNodeId || event.from_node_id || ''),
      to: String(event.toNodeId || event.to_node_id || ''),
    }))
    .filter((event) => event.from && event.to), [controlEvents]);
  const traversedEdgeKeys = React.useMemo(
    () => new Set(selectedTransitions.map((edge) => `${edge.from}->${edge.to}`)),
    [selectedTransitions],
  );
  const latestTransition = selectedTransitions.at(-1) || null;
  const edges = React.useMemo(() => visibleEdges.map((edge, index) => {
    const source = String(edge.from || edge.source || '');
    const target = String(edge.to || edge.target || '');
    const targetStatus = statusById.get(target);
    const latestSelected = latestTransition?.from === source && latestTransition?.to === target;
    // A running target can have several inbound branches (for example Retry).
    // Animate only the transition the runtime actually selected.
    const active = latestSelected
      && targetStatus !== 'done'
      && targetStatus !== 'approved'
      && targetStatus !== 'rejected'
      && targetStatus !== 'failed'
      && targetStatus !== 'cancelled';
    const traversed = traversedEdgeKeys.has(`${source}->${target}`);
    const appearance = workflowEdgeAppearance(edge, {
      active,
      traversed,
      sourceLayout: layout.meta.get(source),
      targetLayout: layout.meta.get(target),
      // 两端的类型都要传：角色（进 output 那条走「收尾」）看目标类型，
      // 颜色渐变看源类型色 → 目标类型色。
      sourceType: nodeById.get(source)?.type || '',
      sourceNode: nodeById.get(source),
      targetType: nodeById.get(target)?.type || '',
    });
    return {
      id: `${source}-${target}-${edge.branch || index}`,
      source,
      target,
      ...appearance,
      ...workflowRouteHandles(edge, routes),
    };
  }), [routes, latestTransition, layout, nodeById, statusById, traversedEdgeKeys, visibleEdges]);
  // React Flow's transient selection must not diverge from the detail panel on stream updates/close.
  const displayNodes = React.useMemo(() => nodes.map((node) => ({
    ...node,
    selected: node.id === selectedNodeId && node.data.runtimeDetailAvailable,
  })), [nodes, selectedNodeId]);
  const selectedNodeCandidate = selectedNodeId ? nodeById.get(selectedNodeId) || null : null;
  const sourceNode = selectedNodeCandidate?.type === 'llm' && selectedNodeCandidate.runtime_config_from
    ? nodeById.get(selectedNodeCandidate.runtime_config_from) : null;
  const selectedConfigReadOnly = statusById.get(selectedNodeId) === 'running';
  const ownConfig = nodeRuntimeConfigs[selectedNodeId] || {};
  const inheritsRoute = Boolean(sourceNode && !ownConfig.llm_config_id && !ownConfig.provider);
  const selectedRuntimeConfig = selectedNodeCandidate
    ? workflowDisplayConfig(selectedNodeCandidate, workflow, task, nodeRuntimeConfigs, selectedConfigReadOnly, providerOptions) : {};
  const selectedNode = canOpenNodeDetail(selectedNodeCandidate)
    ? selectedNodeCandidate.type === 'agent' ? { ...selectedNodeCandidate, agent_id: selectedRuntimeConfig.agent_id } : selectedNodeCandidate
    : null;
  // 节点详情的回复按节点配置的 agent 署名（catalog 与节点图标同一份）。
  const selectedNodeAgentName = selectedNode?.type === 'agent'
    ? workflowAgentName(selectedRuntimeConfig.agent_id, task, agentOptions)
    : '';
  const selectedStatus = selectedNodeId === attentionNodeId && attentionStatus ? attentionStatus : selectedNode
    ? workflowRuntimeNodeStatus(selectedNode, run, task, activeEventNodeIds, eventNodeOutcomes, traversedLoopNodeIds)
    : 'pending';
  const lastControl = controlEvents.at(-1);
  React.useEffect(() => {
    traceWorkflow('canvas-committed', lastControl, {
      taskId: task?.taskId || null,
      currentNodeId: run?.current_node_id || null,
      selectedNodeId,
      selectedStatus,
    });
  }, [lastControl, task?.taskId, run?.current_node_id, selectedNodeId, selectedStatus]);
  React.useEffect(() => {
    const previous = previousSelectionRef.current;
    if (
      selectedNode?.type === 'human_approval'
      && previous.nodeId === selectedNodeId
      && previous.status === 'approval'
      && ['approved', 'rejected'].includes(selectedStatus)
    ) {
      followApprovalBranchRef.current = selectedNodeId;
    }
    previousSelectionRef.current = { nodeId: selectedNodeId, status: selectedStatus };
  }, [selectedNode?.type, selectedNodeId, selectedStatus]);
  React.useEffect(() => {
    const approvalNodeId = followApprovalBranchRef.current;
    if (!approvalNodeId) return;
    const events = task?.eventLog || [];
    const finishedIndex = events.findLastIndex((event) => (
      event.type === 'workflow_node_finished' && eventNodeId(event) === approvalNodeId
    ));
    const branchIndex = events.findLastIndex((event) => (
      event.type === 'workflow_edge_selected'
      && String(event.fromNodeId || event.from_node_id || '') === approvalNodeId
    ));
    const approvalFinishedIndex = finishedIndex >= 0 ? finishedIndex : branchIndex;
    if (approvalFinishedIndex < 0) return;
    const nextEvent = events.slice(approvalFinishedIndex + 1).find((event) => {
      if (event.type !== 'workflow_node_started') return false;
      const nodeId = eventNodeId(event);
      return nodeId !== approvalNodeId && canOpenNodeDetail(nodeById.get(nodeId));
    });
    const nextNodeId = eventNodeId(nextEvent);
    if (!nextNodeId) return;
    followApprovalBranchRef.current = '';
    setSelectedNodeId(nextNodeId);
  }, [canOpenNodeDetail, nodeById, selectedNodeId, task?.eventLog]);
  const displayRunStatus = run ? workflowRuntimeDisplayStatus(task) : '';
  const clampDetailWidth = React.useCallback((width) => {
    const availableWidth = layoutRef.current?.getBoundingClientRect().width || window.innerWidth;
    return Math.round(Math.max(360, Math.min(width, availableWidth - 360)));
  }, []);
  const resizeDetail = React.useCallback((clientX) => {
    const bounds = layoutRef.current?.getBoundingClientRect();
    if (bounds) setDetailWidth(clampDetailWidth(bounds.right - clientX));
  }, [clampDetailWidth]);
  const resizeDetailBy = React.useCallback((delta) => {
    setDetailWidth((width) => clampDetailWidth(width + delta));
  }, [clampDetailWidth]);

  if (!workflow?.nodes?.length) {
    return (
      <div className="workflow-run-empty">
        <AppIcon name="git-branch" size={28} />
        <strong>{remainingUiText("Select a Workflow")}</strong>
        <span>{remainingUiText("Pick a Workflow below to preview and run it.")}</span>
        <div className="workflow-composer-dock">{composer}</div>
      </div>
    );
  }

  // 标题区（工作流名 + 运行状态）。运行页是只读的——想改图就回配置页——所以整块是一个按钮：
  // 点了把这个工作流的 id 交给上层（AppShell 打开设置页里同一个编辑器）。没有 handler 时是纯文本。
  const titleLabel = workflow.display_name || displayWorkflowId || 'Workflow';
  const runStatusCopy = run
    ? (STATUS_COPY[displayRunStatus] || run.status || displayRunStatus)
    : 'Ready to run';
  const titleBody = (
    <>
      <strong className={displayRunStatus === 'running' ? 'is-running' : ''}>{titleLabel}</strong>
      <span className={`workflow-run-status is-${displayRunStatus || 'idle'}`}>{remainingUiText(runStatusCopy)}</span>
    </>
  );

  return (
    <div
      ref={layoutRef}
      className={`workflow-run-layout ${selectedNode ? 'has-detail' : ''}`}
      style={selectedNode ? {
        '--workflow-detail-width': `${detailWidth}px`,
        '--workflow-detail-accent': workflowNodeAccent(selectedNode.type),
      } : undefined}
    >
      <main ref={canvasRef} className="workflow-run-canvas workflow-canvas" data-platform={window.haish?.platform} aria-label={remainingUiText("Workflow execution graph")}>
        {onOpenConfig ? (
          <button
            type="button"
            className="workflow-run-title is-interactive"
            onClick={() => onOpenConfig(displayWorkflowId)}
            title={remainingUiText("Open workflow settings")}
            aria-label={`${titleLabel} · ${runStatusCopy} · Open workflow settings`}
          >
            {titleBody}
          </button>
        ) : (
          <div className="workflow-run-title">{titleBody}</div>
        )}
        <ReactFlow
          nodes={displayNodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange}
          minZoom={0.3}
          maxZoom={1.4}
          nodesDraggable
          onNodeDragStop={(_, node, draggedNodes) => {
            const moved = new Map([node, ...(draggedNodes || [])].map(item => [String(item.id), item.position]));
            const positions = nodes.map(item => ({ id: item.id, position: moved.get(String(item.id)) || item.position }));
            saveWorkflowLayout(workflow?.workflow_id || workflow?.id, Object.fromEntries(positions.map(item => [item.id, item.position])));
            setArrangementRevision(value => value + 1);
            setNodes(current => current.map(item => ({ ...item, position: moved.get(String(item.id)) || item.position })));
          }}
          nodesConnectable={false}
          deleteKeyCode={null}
          fitView
          fitViewOptions={workflowFitOptions(workflow?.workflow_id || workflow?.id, WORKFLOW_FIT_OPTIONS)}
          onMoveEnd={(event, viewport) => {
            if (event) saveWorkflowCanvasPreferences(workflow?.workflow_id || workflow?.id, { zoom: viewport.zoom });
          }}
          onNodeClick={(_, flowNode) => {
            const node = nodeById.get(flowNode.id);
            chooseDetail(canOpenNodeDetail(node) ? flowNode.id : '');
          }}
          onPaneClick={() => chooseDetail('')}
          proOptions={{ hideAttribution: true }}
        >
          {selectedNode ? <RuntimeSelectionLink key={selectedNodeId} nodeId={selectedNodeId} /> : null}
          <Background gap={30} size={1.2} color="rgba(150, 184, 240, 0.07)" />
          <WorkflowCanvasControls workflowId={workflow?.workflow_id || workflow?.id} />
          <FitWorkflow workflowKey={workflowKey} detailOpen={Boolean(selectedNode)} layoutKey={layoutKey} />
        </ReactFlow>
        <div className="workflow-composer-dock">{composer}</div>
      </main>
      {onSaveAnnotation ? <MessageAnnotations ref={annotationControllerRef} listRef={layoutRef}
        drafts={annotationDrafts} items={annotationDrafts.map((item, index) => ({ item, index: index + 1, key: item.id }))}
        onSave={onSaveAnnotation} onError={onAnnotationError || (() => {})} /> : null}
      {selectedNode ? (
        <NodeDetail
          key={`${workflowKey}:${selectedNode.id}`}
          node={selectedNode}
          task={task}
          run={run}
          status={selectedStatus}
          attention={selectedNodeId === attentionNodeId ? attention : null}
          onClose={() => chooseDetail('')}
          onResize={resizeDetail}
          onResizeBy={resizeDetailBy}
          onRetry={task ? onRetry : null}
          agentName={selectedNodeAgentName}
          agentOptions={agentOptions}
          providerOptions={providerOptions}
          runtimeConfig={selectedRuntimeConfig}
          inheritedConfig={inheritsRoute}
          onRuntimeConfigChange={(config) => onNodeRuntimeConfigChange?.(selectedNode.id, config)}
          annotationDrafts={annotationDrafts}
          onSaveAnnotation={undefined}
          onAnnotationError={onAnnotationError}
          configReadOnly={selectedStatus === 'running' || !onNodeRuntimeConfigChange}
        />
      ) : null}
    </div>
  );
}

export function WorkflowRuntimePage(props) {
  return (
    <ReactFlowProvider>
      <WorkflowCanvas {...props} />
    </ReactFlowProvider>
  );
}
