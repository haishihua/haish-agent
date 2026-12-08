export function environmentKey(project) {
  const path = project?.workspacePath || project?.workspace_path || '';
  const normalized = path.replace(/^\\\\\?\\UNC\\/i, '\\\\');
  return normalized.match(/^[\\/]{2}(?:wsl\$|wsl\.localhost)[\\/]([^\\/]+)/i)?.[1]?.toLowerCase() || '';
}
