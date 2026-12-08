import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const appRoot = path.resolve(__dirname, '..');
const coreCheckout = process.env.HAISH_RUNTIME_SOURCE
  ? path.resolve(process.env.HAISH_RUNTIME_SOURCE)
  : path.resolve(appRoot, '../../py-project/haish-agent-core');
const buildRoot = path.join(appRoot, 'build', 'runtime');
const windows = process.platform === 'win32';
const sourceRoot = windows ? path.join(buildRoot, 'windows-core-source') : coreCheckout;
const runtimeRoot = path.join(buildRoot, 'haish-agent-core');
const buildVenvPath = path.join(buildRoot, '.pyinstaller-venv');
const pyinstallerWorkPath = path.join(buildRoot, 'pyinstaller-work');
const pyinstallerSpecPath = path.join(buildRoot, 'pyinstaller-spec');
const runtimeLauncherPath = path.join(buildRoot, 'haish-runtime-launcher.py');
const runtimeRequirementsPath = path.join(__dirname, 'runtime-requirements.lock');
const runtimePipVersion = '26.2.1';

// Never ship a real developer `.env` in release artifacts.
// Packaged apps should use placeholders / user-provided runtime.env instead.
const runtimeFiles = [
  'pyproject.toml',
  'README.md',
  'mcp.json',
  'src',
];

const optionalRuntimeTemplates = [
  '.env.example',
  '.env.sample',
  '.env.template',
];

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, {
    cwd: options.cwd || appRoot,
    env: {
      ...process.env,
      PIP_DISABLE_PIP_VERSION_CHECK: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      ...(options.env || {}),
    },
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed with exit code ${result.status}`);
  }
}

function copyRuntimeFile(name) {
  const from = path.join(sourceRoot, name);
  const to = path.join(runtimeRoot, name);
  if (!fs.existsSync(from)) return;
  fs.cpSync(from, to, {
    recursive: true,
    force: true,
    filter: (src) => {
      const base = path.basename(src);
      if (base === '.git' || base === '.venv' || base === '__pycache__') return false;
      if (base === '.pytest_cache' || base === '.mypy_cache' || base === '.ruff_cache') return false;
      if (base.endsWith('.pyc') || base.endsWith('.pyo')) return false;
      return true;
    },
  });
}

function pruneRuntime() {
  const removableNames = new Set([
    '__pycache__',
    '.pytest_cache',
    '.mypy_cache',
    '.ruff_cache',
    'tests',
    'test',
  ]);
  const removablePaths = [
    path.join(runtimeRoot, 'src', 'haish_agent_core', 'app', 'frontend'),
  ];
  for (const removablePath of removablePaths) {
    fs.rmSync(removablePath, { recursive: true, force: true });
  }
  const removableSuffixes = ['.pyc', '.pyo', '.dist-info/RECORD'];
  const stack = [runtimeRoot];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || !fs.existsSync(current)) continue;
    const stat = fs.lstatSync(current);
    const base = path.basename(current);
    if (current !== runtimeRoot && removableNames.has(base)) {
      fs.rmSync(current, { recursive: true, force: true });
      continue;
    }
    if (stat.isFile() && removableSuffixes.some((suffix) => current.endsWith(suffix))) {
      fs.rmSync(current, { force: true });
      continue;
    }
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(current)) {
        stack.push(path.join(current, entry));
      }
    }
  }
}

function writeRuntimeLauncher() {
  fs.writeFileSync(
    runtimeLauncherPath,
    [
      'from haish_agent_core.app.web import main',
      '',
      'if __name__ == "__main__":',
      '    main()',
      '',
    ].join('\n'),
  );
}

function removeInstalledRuntimePackage(venvPython) {
  spawnSync(venvPython, ['-m', 'pip', 'uninstall', '-y', 'haish-agent-core'], {
    cwd: appRoot,
    env: {
      ...process.env,
      PIP_DISABLE_PIP_VERSION_CHECK: '1',
      PYTHONDONTWRITEBYTECODE: '1',
    },
    stdio: 'inherit',
  });

  const sitePackages = spawnSync(
    venvPython,
    ['-c', 'import site; print(site.getsitepackages()[0])'],
    {
      cwd: appRoot,
      encoding: 'utf8',
      env: {
        ...process.env,
        PIP_DISABLE_PIP_VERSION_CHECK: '1',
        PYTHONDONTWRITEBYTECODE: '1',
      },
    },
  ).stdout.trim();
  if (!sitePackages) return;
  fs.rmSync(path.join(sitePackages, 'haish_agent_core'), { recursive: true, force: true });
  for (const entry of fs.readdirSync(sitePackages)) {
    if (/^haish_agent_core-.*\.(dist-info|egg-info)$/.test(entry)) {
      fs.rmSync(path.join(sitePackages, entry), { recursive: true, force: true });
    }
  }
}

function removeSourceBuildArtifacts() {
  fs.rmSync(path.join(sourceRoot, 'build'), { recursive: true, force: true });
}

function main() {
  const python = process.env.HAISH_RUNTIME_BUILD_PYTHON || (windows ? 'python' : 'python3');
  if (windows) {
    fs.rmSync(sourceRoot, { recursive: true, force: true });
    run(python, [path.join(__dirname, 'patches', 'prepare-windows-core.py'), coreCheckout, sourceRoot]);
  }
  if (!fs.existsSync(path.join(sourceRoot, 'pyproject.toml'))) {
    throw new Error(`Runtime source is missing pyproject.toml: ${sourceRoot}`);
  }
  if (!fs.existsSync(runtimeRequirementsPath)) {
    throw new Error(`Runtime dependency lock is missing: ${runtimeRequirementsPath}`);
  }

  fs.rmSync(runtimeRoot, { recursive: true, force: true });
  fs.mkdirSync(runtimeRoot, { recursive: true });
  for (const file of runtimeFiles) {
    copyRuntimeFile(file);
  }
  for (const file of optionalRuntimeTemplates) {
    copyRuntimeFile(file);
  }
  // Hard guarantee: never leave a developer .env in the packaged runtime tree.
  for (const name of ['.env', '.env.local', '.env.production', '.env.development']) {
    fs.rmSync(path.join(runtimeRoot, name), { force: true });
  }
  // Presets are copied from the installed distribution below, so the source
  // package selected by --paths has the same reviewed data as the wheel.

  fs.rmSync(buildVenvPath, { recursive: true, force: true });
  fs.rmSync(pyinstallerWorkPath, { recursive: true, force: true });
  fs.rmSync(pyinstallerSpecPath, { recursive: true, force: true });
  run(python, ['-m', 'venv', '--copies', buildVenvPath]);
  const venvPython = windows
    ? path.join(buildVenvPath, 'Scripts', 'python.exe')
    : path.join(buildVenvPath, 'bin', 'python');
  run(venvPython, ['-m', 'pip', 'install', '--upgrade', `pip==${runtimePipVersion}`]);
  run(venvPython, [
    '-m',
    'pip',
    'install',
    '--no-cache-dir',
    '--requirement',
    runtimeRequirementsPath,
  ]);
  // pip check ignores app extras when the core is installed with --no-deps.
  run(venvPython, [path.join(__dirname, 'check-runtime-dependencies.py'), sourceRoot]);
  removeSourceBuildArtifacts();
  removeInstalledRuntimePackage(venvPython);
  run(venvPython, ['-m', 'pip', 'install', '--no-cache-dir', '--force-reinstall', '--no-deps', sourceRoot]);
  run(venvPython, ['-m', 'pip', 'check']);
  if (windows) {
    // Fail before freezing if the pinned core still imports Unix-only modules.
    run(venvPython, ['-I', '-c', 'from haish_agent_core.app.web import main']);
  }
  // --paths points PyInstaller at the copied source package, not site-packages.
  // Copy its preset data from the installed wheel (built by core's build_py).
  const installedSkillsPath = spawnSync(venvPython, ['-I', '-c',
    "import importlib.util; from pathlib import Path; print(Path(importlib.util.find_spec('haish_agent_core').origin).parent / 'skills')",
  ], { encoding: 'utf8' });
  if (installedSkillsPath.status !== 0) throw new Error('Could not locate installed preset skills.');
  const presetSource = installedSkillsPath.stdout.trim();
  if (!fs.existsSync(path.join(presetSource, 'settings-manager', 'scripts', 'settings_api.py'))) {
    throw new Error('Installed runtime is missing the Settings Manager preset.');
  }
  fs.cpSync(presetSource, path.join(runtimeRoot, 'src', 'haish_agent_core', 'skills'), { recursive: true });
  pruneRuntime();
  writeRuntimeLauncher();
  run(venvPython, [
    '-m',
    'PyInstaller',
    '--clean',
    '--noconfirm',
    '--onedir',
    '--name',
    'haish-runtime',
    '--distpath',
    path.join(runtimeRoot, 'bin'),
    '--workpath',
    pyinstallerWorkPath,
    '--specpath',
    pyinstallerSpecPath,
    '--paths',
    path.join(runtimeRoot, 'src'),
    '--collect-submodules',
    'haish_agent_core',
    '--collect-submodules',
    'tiktoken_ext',
    '--collect-submodules',
    'keyring.backends',
    '--collect-submodules',
    'websockets',
    '--collect-data',
    'haish_agent_core',
    // collect-data excludes .py files; the fixed Settings client is Skill data.
    '--add-data',
    `${path.join(runtimeRoot, 'src', 'haish_agent_core', 'skills')}:haish_agent_core/skills`,
    '--collect-data',
    'tiktoken',
    '--collect-data',
    'certifi',
    runtimeLauncherPath,
  ]);
  // Core ships settings-manager as the only bundled preset (core 2a18319); the
  // former goal presets are user-installed Skills and nothing here may require
  // them by name again.
  for (const name of ['settings-manager']) {
    const skillFile = path.join(runtimeRoot, 'bin', 'haish-runtime', '_internal', 'haish_agent_core', 'skills', name, 'SKILL.md');
    if (!fs.existsSync(skillFile)) throw new Error(`Frozen runtime is missing preset: ${name}`);
  }
  const clientFile = path.join(runtimeRoot, 'bin', 'haish-runtime', '_internal', 'haish_agent_core', 'skills', 'settings-manager', 'scripts', 'settings_api.py');
  if (!fs.existsSync(clientFile)) throw new Error('Frozen runtime is missing the Settings Manager client.');
  const certifiBundlePath = path.join(
    runtimeRoot,
    'bin',
    'haish-runtime',
    '_internal',
    'certifi',
    'cacert.pem',
  );
  if (!fs.existsSync(certifiBundlePath)) {
    throw new Error(`Bundled TLS CA certificate is missing: ${certifiBundlePath}`);
  }
  const websocketPackagePath = path.join(
    runtimeRoot,
    'bin',
    'haish-runtime',
    '_internal',
    'websockets',
  );
  if (!fs.existsSync(websocketPackagePath)) {
    throw new Error(`Bundled WebSocket runtime is missing: ${websocketPackagePath}`);
  }
  run(process.execPath, [
    path.join(__dirname, 'smoke-runtime.mjs'),
    path.join(runtimeRoot, 'bin', 'haish-runtime', windows ? 'haish-runtime.exe' : 'haish-runtime'),
    path.join(buildRoot, 'frozen-smoke.log'),
  ]);
  if (windows) {
    run(python, [path.join(__dirname, 'build-wsl-worker.py'), coreCheckout,
      path.join(runtimeRoot, 'wsl-worker'), path.join(__dirname, 'wsl-requirements.lock')]);
  }
  console.log(`Built and smoke-tested runtime at ${runtimeRoot}`);
}

main();
