import { useEffect, useMemo, useState } from 'react';
import { API_BASE } from '../../shared/api/base.js';
import { apiFetch } from '../../shared/api/client.js';
import { hookRefreshDelay, hookRunsByRow, hookRunsByTask } from './hook-runs.js';

const empty = [];

// A single request per visible conversation, independent of the task stream.
// Final hooks can start after that stream has already closed.
export function useHookRuns({ conversationId, hookId, enabled = true, live = false, completedAt, revision } = {}) {
  const query = conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}`
    : hookId ? `?hook_id=${encodeURIComponent(hookId)}` : '';
  const [snapshot, setSnapshot] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    let timer;
    let fetching = false;
    let checks = 0;
    async function read() {
      if (fetching || signal.aborted || document.hidden) return;
      clearTimeout(timer);
      fetching = true;
      let active = false;
      try {
        const response = await apiFetch(`${API_BASE}/api/hooks/runs${query}`, { signal });
        if (!response.ok) throw new Error();
        const { runs } = await response.json();
        if (signal.aborted) return;
        active = runs.some(run => run.status === 'approval' || run.status === 'running');
        setSnapshot({ query, runs, error: false });
      } catch {
        if (!signal.aborted) setSnapshot({ query, runs: empty, error: true });
      } finally {
        fetching = false;
      }
      if (signal.aborted) return;
      const delay = hookRefreshDelay({ live, active, conversationId, completedAt, checks });
      if (!active && !live) checks += 1;
      if (delay) timer = setTimeout(read, delay);
    }
    read();
    document.addEventListener('visibilitychange', read);
    window.addEventListener('focus', read);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', read);
      window.removeEventListener('focus', read);
    };
  }, [enabled, live, query, revision, conversationId, completedAt]);
  const current = snapshot?.query === query ? snapshot : null;
  return { runs: current?.runs ?? empty, loading: !current, error: Boolean(current?.error) };
}

export function useChatHookRuns(conversationId, rows, hidden) {
  const last = rows.findLast(row => row.role === 'agent' && row.taskId);
  const { runs, loading, error } = useHookRuns({
    conversationId,
    enabled: Boolean(!hidden && last && conversationId && !conversationId.startsWith('draft-')),
    live: Boolean(last?.streaming),
    completedAt: last?.completedAt,
    revision: `${last?.taskId}:${last?.status}`,
  });
  const grouped = useMemo(() => hookRunsByTask(runs), [runs]);
  const byRow = useMemo(() => hookRunsByRow(rows, grouped), [rows, grouped]);
  return row => loading || !byRow.has(row.id) ? undefined : error ? null : byRow.get(row.id);
}
