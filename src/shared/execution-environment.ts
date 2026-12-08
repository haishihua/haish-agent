export type ExecutionTarget =
  | { kind: 'local' }
  | { kind: 'wsl'; instance: string };

export type EnvironmentWorkspace = { target: ExecutionTarget; path: string };

/** Interpret host-visible paths without changing the stored display path. */
export function detectWorkspaceEnvironment(rootPath: string): EnvironmentWorkspace {
  let normalized = rootPath.replace(/\//g, '\\');
  if (/^\\\\\?\\UNC\\/i.test(normalized)) normalized = `\\\\${normalized.slice(8)}`;
  const match = /^\\\\(?:wsl\$|wsl\.localhost)\\([^\\]+)(?:\\(.*))?$/i.exec(normalized);
  if (!match) return { target: { kind: 'local' }, path: rootPath };
  const instance = match[1];
  const parts = (match[2] || '').split('\\').filter(Boolean);
  if (instance.startsWith('-') || /[\x00-\x1f]/.test(instance) || parts.includes('..')) {
    throw new Error('Invalid subsystem workspace path.');
  }
  return { target: { kind: 'wsl', instance }, path: `/${parts.join('/')}` };
}
