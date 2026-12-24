export function toAgentRun(tool, liveStatus) {
  const child = tool.toolResponse?.data || {};
  const events = tool.progressEvents || [];
  const last = events.at(-1);
  // A child can start (and even finish tools) before the dispatch receipt arrives.
  const latest = last?.type === 'tool_call_completed' ? events.at(-2) : last;
  const pending = !latest?.type?.startsWith('sub_agent_') &&
    (liveStatus || child.status || (!tool.toolResponse && 'queued')) === 'queued';
  const status = ({ cancelled: 'stopped', failed: 'failed', done: 'done', completed: 'done' })[tool.status]
    || (pending ? 'queued' : 'running');
  const step = ({ queued: 'Queued', done: '', failed: 'Failed', stopped: 'Stopped' })[status]
    ?? (liveStatus === 'cancelling' ? 'Stopping' : null)
    ?? ({ sub_agent_tool_call_started: latest?.toolName,
      sub_agent_tool_call_completed: latest?.toolName,
      sub_agent_answer_delta: 'Writing response' })[latest?.type] ?? '';
  const startedAt = Date.parse(events[0]?.timestamp) || undefined;
  const endedAt = ['done', 'failed', 'stopped'].includes(status) ? Date.parse(last?.timestamp) || startedAt : undefined;
  const task = tool.toolInput?.task?.trim() || '';
  // Without an explicit title the dispatch receipt repeats the first 48 characters.
  const title = tool.toolInput?.title?.trim() || (child.title === task.slice(0, 48) ? '' : child.title?.trim());
  return { id: tool.callId || tool.id, agentId: child.agent_id,
    name: title || task.slice(0, 160) || `#${child.agent_id || tool.callId}`,
    taskPreview: !title && Boolean(task),
    status, step, startedAt, endedAt };
}
