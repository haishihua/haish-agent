import path from 'node:path';

/** Development state is stored separately for each checkout. */
export function resolveDevDataRoot(repoRoot: string): string {
  return path.join(repoRoot, '.dev-data');
}

export function resolveDevUserDataPath(repoRoot: string): string {
  return path.join(resolveDevDataRoot(repoRoot), 'userData');
}
