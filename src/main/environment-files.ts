import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { detectWorkspaceEnvironment } from '../shared/execution-environment.js';

const run = promisify(execFile);

/** Desktop previews execute inside the selected filesystem, never through UNC. */
export async function subsystemPreview(rootPath: string, relativePath: string, operation: 'read' | 'list') {
  const environment = detectWorkspaceEnvironment(rootPath);
  if (environment.target.kind === 'local') return null;
  const script = `import json,pathlib,sys,datetime
root=pathlib.Path(sys.argv[1]).resolve(strict=True)
target=(root/sys.argv[2]).resolve(strict=True)
if not target.is_relative_to(root): raise ValueError('Path escapes project')
if sys.argv[3]=='read':
 if not target.is_file() or target.stat().st_size>1048576: raise ValueError('Preview requires a file smaller than 1MB')
 result={'relativePath':sys.argv[2],'content':target.read_text(encoding='utf-8'),'encoding':'utf8'}
else:
 result=[]
 for child in target.iterdir():
  if child.is_symlink(): continue
  stat=child.stat()
  result.append({'name':child.name,'relativePath':child.relative_to(root).as_posix(),'kind':'directory' if child.is_dir() else 'file','size':stat.st_size if child.is_file() else None,'modifiedAt':datetime.datetime.fromtimestamp(stat.st_mtime,datetime.timezone.utc).isoformat()})
 result.sort(key=lambda row:(row['kind'],row['name']))
print(json.dumps(result))`;
  try {
    const { stdout } = await run('wsl.exe', ['--distribution', environment.target.instance,
      '--exec', 'python3', '-c', script, environment.path, relativePath, operation],
    { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`Execution environment ${environment.target.instance} preview failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
