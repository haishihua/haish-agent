const priority = ['error', 'timeout', 'dropped', 'denied', 'approval', 'running', 'unknown', 'skipped', 'completed'];

export function hookStatus(runs) {
  return priority.find(status => runs.some(run => run.status === status)) || 'unknown';
}

export function hookRunsByTask(runs) {
  const grouped = new Map();
  for (const run of runs) {
    if (!grouped.has(run.task_id)) grouped.set(run.task_id, []);
    grouped.get(run.task_id).push(run);
  }
  return grouped;
}

const noRuns = [];
export function hookRunsByRow(rows, grouped) {
  // A follow-up splits one task into several replies. Only the final one
  // should get either the indicator or the empty state in its steps.
  const last = new Map();
  for (const row of rows) {
    if (row.role === 'agent' && row.taskId) last.set(row.taskId, row.id);
  }
  const result = new Map();
  for (const [taskId, id] of last) result.set(id, grouped.get(taskId) ?? noRuns);
  return result;
}

export function hookRefreshDelay({ live, active, conversationId, completedAt, checks }, now = Date.now()) {
  if (live || active) return 2000;
  if (!conversationId) return 15000;
  // Back off while the final event may still be queued. Reopening an old
  // conversation only needs one read unless a hook is still in progress.
  if (completedAt && now - completedAt > 60000) return 0;
  return [1500, 3000, 6000, 12000, 18000, 20000][checks] ?? 0;
}

// Keep the server's newest-first order, even if conversations alternate.
export function groupHookHistory(runs) {
  const groups = [];
  for (const run of runs) {
    const day = new Date(run.started_at).toDateString();
    const previous = groups.at(-1);
    if (run.conversation_id && previous?.conversationId === run.conversation_id && previous.day === day) {
      previous.runs.push(run);
    } else {
      groups.push({ conversationId: run.conversation_id, day, runs: [run] });
    }
  }
  return groups;
}

export function relativeRunTime(timestamp, locale, now = Date.now()) {
  const seconds = Math.max(0, Math.floor((now - Date.parse(timestamp)) / 1000));
  const [unit, factor] = seconds >= 86400 ? ['day', 86400] : seconds >= 3600 ? ['hour', 3600]
    : seconds >= 60 ? ['minute', 60] : ['second', 1];
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' })
    .format(unit === 'second' ? 0 : -Math.floor(seconds / factor), unit);
}

export function runDuration(ms, locale) {
  const seconds = ms >= 1000;
  return new Intl.NumberFormat(locale, {
    style: 'unit', unit: seconds ? 'second' : 'millisecond', unitDisplay: 'short', maximumFractionDigits: 1,
  }).format(seconds ? ms / 1000 : ms);
}
