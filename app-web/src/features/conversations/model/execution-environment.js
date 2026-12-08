export async function checkProjectEnvironment(project, { apiFetch, API_BASE, buildApiHeaders, showToast }) {
  const path = (project.workspacePath || project.workspace_path || '').replace(/^\\\\\?\\UNC\\/i, '\\\\');
  const subsystem = project.environment?.target?.kind === 'wsl' || /^[\\/]{2}(?:wsl\$|wsl\.localhost)[\\/]/i.test(path);
  if (!subsystem) return { status: 'ready', target: { kind: 'local' } };
  try {
    const response = await apiFetch(`${API_BASE}/api/projects/${encodeURIComponent(project.project_id || project.id)}/environment`, { headers: buildApiHeaders() });
    if (!response.ok) throw new Error(`Execution environment check failed: ${response.status}`);
    const status = await response.json();
    showToast(status.status === 'ready' ? 'info' : 'error', status.status === 'ready'
      ? `Execution environment ready: ${status.target.instance || status.target.kind}`
      : status.message || 'Execution environment unavailable');
    return status;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    showToast('error', message);
    return { status: 'unavailable', message };
  }
}
