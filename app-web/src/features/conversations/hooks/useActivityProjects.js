import React from 'react';
import { syncProjects } from '../api/project-sync.js';
import { startPolling } from '../../../shared/lib/polling.js';
import { taskSummaryToRuntimeTask } from '../../../core/task-runtime.js';
import { buildWorkspaceStateFromProjects } from '../model/workspace-state.js';

export function useActivityProjects(enabled, ownerId, mode) {
  const [state, setState] = React.useState({ projects: [], loading: false, error: false, ownerId: '', mode: '' });
  React.useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    let inFlight = false;
    let version;
    setState({ projects: [], loading: true, error: false, ownerId, mode });
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const payload = await syncProjects(mode, ownerId, controller.signal);
        if (version && payload.version === version) return;
        // Owner scoping is the only contract worth failing on: activityEntries already
        // filters by execution mode, so a stray project there is simply not listed.
        if (!payload.owner_id || (ownerId && payload.owner_id !== ownerId)) throw new Error('Activity owner mismatch');
        const projects = buildWorkspaceStateFromProjects(
          payload.projects, undefined, taskSummaryToRuntimeTask,
        ).projects;
        version = payload.version;
        if (!controller.signal.aborted) setState({ projects, loading: false, error: false, ownerId, mode });
      } catch (error) {
        version = undefined;
        if (!controller.signal.aborted) {
          // Keep the last good snapshot on screen, log the real cause, and rethrow so
          // startPolling backs off instead of hammering a failing endpoint.
          console.warn('activity refresh failed', error);
          setState((previous) => ({ ...previous, loading: false, error: true }));
          throw error;
        }
      } finally {
        inFlight = false;
      }
    };
    const stop = startPolling(refresh, { interval: 3000, immediate: true });
    return () => { controller.abort(); stop(); };
  }, [enabled, ownerId, mode]);
  return enabled && state.ownerId === ownerId && state.mode === mode
    ? state : { projects: [], loading: enabled, error: false };
}
