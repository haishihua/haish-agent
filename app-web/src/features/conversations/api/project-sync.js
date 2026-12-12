import { API_BASE } from '../../../shared/api/base.js';
import { apiFetch } from '../../../shared/api/client.js';

// Each request merges against the exact snapshot it sent, even if a second
// view refreshed the same mode while the first request was in flight.
const latest = new Map();

export function mergeProjectSync(payload, previous) {
  if (!payload.projects) {
    if (!previous || previous.version !== payload.version || previous.owner_id !== payload.owner_id) {
      throw new Error('Missing project directory snapshot');
    }
    return previous;
  }
  const rows = new Map();
  const projects = payload.projects.map((project) => {
    const conversations = project.conversations.map((entry) => {
      const row = typeof entry === 'string' ? previous?.rows.get(entry) : entry;
      if (!row || row.project_id !== project.project_id) throw new Error('Invalid project directory reference');
      rows.set(row.conversation_id, row);
      return row;
    });
    return { ...project, conversations, tasks: project.execution_mode === 'bot'
      ? conversations.flatMap((row) => row.tasks) : [] };
  });
  return { ...payload, projects, rows };
}

export async function syncProjects(mode, ownerId, signal) {
  const previous = !ownerId || latest.get(mode)?.owner_id === ownerId ? latest.get(mode) : null;
  const query = previous ? `&since=${previous.version}` : '';
  const options = { method: 'GET', signal };
  const response = await apiFetch(`${API_BASE}/api/projects/sync?execution_mode=${mode}${query}`, options, { json: false });
  if (response.status === 404 || response.status === 405) {
    const legacy = await apiFetch(`${API_BASE}/api/projects?execution_mode=${mode}&summary_only=true`, options, { json: false });
    if (!legacy.ok) throw new Error(`project list failed: ${legacy.status}`);
    return legacy.json();
  }
  if (!response.ok) throw new Error(`project list failed: ${response.status}`);
  const snapshot = mergeProjectSync(await response.json(), previous);
  if (!signal?.aborted && (!ownerId || snapshot.owner_id === ownerId)) latest.set(mode, snapshot);
  return snapshot;
}
