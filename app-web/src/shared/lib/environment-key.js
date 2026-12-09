export function needsEnvironmentAction(status) {
  return status === 'unavailable' || status === 'error';
}

export function environmentKey(project) {
  if (project?.environment?.target?.kind === 'wsl') {
    return String(project.environment.target.instance || '').toLowerCase();
  }
  const path = project?.workspacePath || project?.workspace_path || '';
  const normalized = path.replace(/^\\\\\?\\UNC\\/i, '\\\\');
  return normalized.match(/^[\\/]{2}(?:wsl\$|wsl\.localhost)[\\/]([^\\/]+)/i)?.[1]?.toLowerCase() || '';
}
