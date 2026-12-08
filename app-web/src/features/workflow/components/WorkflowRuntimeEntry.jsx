import { translate as remainingUiText, useLocale as useRemainingUiLocale } from '../../../shared/lib/locale.js';
import { isTerminalTaskStatus } from '../../../core/run-status.js';
import React from 'react';
import { LoadingState } from '../../../shared/ui/agent-elements/LoadingState.jsx';

const LazyWorkflowRuntimePage = React.lazy(() => import('./WorkflowRuntimePage.jsx').then((module) => ({ default: module.WorkflowRuntimePage })));

function WorkflowRuntimeLoading() {
  useRemainingUiLocale();
  return <div className="workflow-runtime-loading" role="status"><LoadingState label={remainingUiText("Loading workflow…")} /></div>;
}

// Both the first Bot-mode chunk load and conversation restoration use the same
// shared loader as Chat and Settings, rather than showing an incomplete graph.
export function WorkflowRuntimeEntry({ loading = false, ...props }) {
  const task = props.task;
  const awaitingRun = task && isTerminalTaskStatus(task.status)
    && !task.workflowRun && task.runtimeHydrated === false;
  if (loading || awaitingRun) return <WorkflowRuntimeLoading />;
  return <React.Suspense fallback={<WorkflowRuntimeLoading />}><LazyWorkflowRuntimePage {...props} /></React.Suspense>;
}
