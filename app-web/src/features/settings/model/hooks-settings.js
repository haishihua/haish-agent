export const HOOK_EVENTS = ['run.started', 'run.completed', 'run.failed', 'run.cancelled', 'tool.before', 'tool.after'];

export function hookMode(event) {
  return event === 'tool.before' ? 'Blocking' : 'Background';
}

export function hookFromDraft(draft) {
  const argv = JSON.parse(draft.argvText);
  if (!draft.id.trim()) throw new Error('Name is required.');
  if (!Array.isArray(argv) || !argv.length || argv.some(value => typeof value !== 'string' || !value)) throw new Error('Command must be a JSON array of non-empty strings.');
  const timeout = Number(draft.timeout_seconds);
  if (!Number.isFinite(timeout) || timeout <= 0) throw new Error('Timeout must be greater than zero.');
  if (!HOOK_EVENTS.includes(draft.event)) throw new Error('Select a supported event.');
  if (draft.agent_ids != null && (!Array.isArray(draft.agent_ids) || !draft.agent_ids.length)) throw new Error('Select at least one Agent.');
  return { id: draft.id.trim(), agent_ids: draft.agent_ids ?? null, workspace: draft.workspace || null, event: draft.event, argv, timeout_seconds: timeout, enabled: draft.enabled !== false, tool_pattern: draft.tool_pattern || '*' };
}
