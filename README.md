# haish-agent

Haish is the macOS desktop app for the haish-agent project. It runs the full Haish web UI in
Electron and adds native local-folder authorization for desktop projects.

## Current Scope

- Electron desktop app named `Haish`
- Full Haish web UI from `app-web` (**Vite production bundle** → `app-web/dist`)
- Local agent runtime launched and proxied by the Electron main process
- Stable local owner identity stored by the Python runtime through the system credential store
- Native macOS folder picker through the Electron main process
- Authorized local project registry stored in Electron `userData`
- Sandboxed local file listing and small text-file preview IPC for future agent tools

## Frontend architecture

| Path | Role |
| --- | --- |
| `app-web/` | Product UI (React + ESM, built by Vite) |
| `app-web/src/main.jsx` | UI entry |
| `app-web/src/features/` | Domain-owned UI, state, models, hooks, and APIs |
| `app-web/src/shared/` | Feature-neutral API, library, and UI primitives |
| `app-web/tests/` | Contract, feature, and integration tests |
| `app-web/dist/` | Build output loaded by Electron (`haish://app/...`) |
| `src/main`, `src/preload`, `src/shared` | Electron main + preload + shared IPC types (TypeScript) |

Build config: `vite.app-web.config.ts`.

**Architecture & coding standards (required reading for UI work):**  
[`docs/frontend-architecture-and-conventions.md`](./docs/frontend-architecture-and-conventions.md)

Run the complete frontend gate with `npm run check:web`.

## Run Locally

The haish-agent workspace has two repos:

- `haish-agent` (this repo) — the Electron shell and web UI.
- `haish-agent-core` — the Python backend the Electron main process spawns
  on every launch. **It is required even in dev mode.**

Requirements: Node.js 22+ (CI builds with Node 24) with `npm` on `PATH`, plus
Python 3.11+ for the backend.

### 1. Set up the Python backend

Clone `haish-agent-core` and prepare its virtualenv.

macOS:

```bash
# Recommended layout (sibling of this repo — auto-detected):
#   <parent>/haish-agent
#   <parent>/haish-agent-core
git clone <haish-agent-core repo url> ../haish-agent-core
cd ../haish-agent-core
python3 -m venv .venv
.venv/bin/pip install -e ".[app]"   # desktop runtime dependencies
# create .env / mcp.json as required by haish-agent-core
```

Windows (PowerShell):

```powershell
git clone <haish-agent-core repo url> ..\haish-agent-core
cd ..\haish-agent-core
python -m venv .venv
.venv\Scripts\pip install -e ".[app]"
```

`rgapi==0.1.22` is a Rust extension and publishes no Windows wheel, so the
backend install compiles it from source: Windows needs a Rust toolchain plus a
C linker (`rustup` + MSVC Build Tools, or a MinGW-w64 toolchain with the
`x86_64-pc-windows-gnu` target). The GitHub `windows-latest` runners already
ship both, which is why CI needs no extra step. Without them the venv install
stops at `rgapi` and the runtime exits with `ModuleNotFoundError`.

Dev runs resolve the interpreter in this order: `HAISH_LOCAL_RUNTIME_PYTHON`,
then the repo's `.venv` (`bin/python3`, `bin/python` on macOS;
`Scripts\python.exe` on Windows), then `python3` / `python`. If you cannot put
the backend next to this repo, point `HAISH_LOCAL_RUNTIME_CWD` at it instead
(see env vars below).

### 2. Start the desktop app

```bash
cd haish-agent
npm install
npm run dev
```

`npm run dev` will:

1. Build the web UI into `app-web/dist` (production React, no browser Babel)
2. Compile the Electron main process
3. Watch `app-web` for rebuilds and launch Electron

The main process then `spawn`s the Python backend on a random `127.0.0.1` port and
proxies all `haish://app/api/*` requests to it.

Windows PowerShell note: with the default `Restricted` execution policy, `npm`
resolves to `npm.ps1` and PowerShell refuses to run it. Use `npm.cmd run dev`
(or a `cmd.exe` / Git Bash terminal) instead of loosening the policy. Some tests
assume LF line endings; configure new checkouts with `core.autocrlf=false`.
Do not force-checkout over a working tree with uncommitted changes.

### Windows dev data and isolation

On Windows, dev uses a separate Electron profile and backend runtime directory.
The dev state defaults to `<repo>/.dev-data` (gitignored):

| State | Installed app | `npm run dev` |
| --- | --- | --- |
| Electron `userData` (`projects.json`, Chromium profile, caches) | Windows `%APPDATA%\Haish` | `<repo>/.dev-data/userData` |
| Backend workdir (conversations, projects, `owner-id`, secrets) | `<installed userData>/runtime` | `<repo>/.dev-data/userData/runtime` |
| Backend env file | `<installed userData>/runtime.env` | `<repo>/.dev-data/userData/runtime.env` |
| Web bundle | `app-web/dist-release`, packaged as `app-web/dist` | `app-web/dist` (Vite watch output) |
| Backend process | frozen runtime bundled in the app | sibling `haish-agent-core` checkout and its `.venv` |
| Single-instance lock | installed profile | separate dev profile (side-by-side operation verified on Windows) |
| In-app auto-update | enabled | disabled (“packaged app only”) |

`app-web/dist` (dev) and `app-web/dist-release` (release) are separate build
directories, so a dev build never overwrites the bundle inside an installed app.

- `npm run dev:paths` prints the resolved dev paths without creating anything.
- On Windows, dev ignores inherited runtime workdir, env-file and port overrides; its backend
  receives a separate home directory and an empty MCP configuration by default.
  Put dev-only settings in `.dev-data/userData/runtime.env` or configure them in
  the dev UI. Don't point that file or MCP configuration at production data.
- This is **application-state isolation, not an OS sandbox**. Explicitly opening
  the same project, connecting external services, using browser profiles, or
  running tools against shared paths can still read or modify shared resources.
  Use separate test projects and accounts for acceptance testing. Background
  schedules and remote integrations should be configured only for dev.
- To reset, quit dev first and back up anything needed; deleting `.dev-data`
  permanently removes its local conversations, settings and credentials. Do not
  delete the old `Haish (Dev)` directory unless you have checked its contents.

On macOS, the existing dev userData remains `~/Library/Application Support/Haish (Dev)`;
the existing backend environment, remote adapter and manual reload behavior are unchanged.
The macOS remote adapter can be shared with the installed app and is not fully isolated.
This change has not been verified on macOS.

### Dev window identity

- **macOS:** `predev` clones `node_modules/electron/dist/Electron.app` into
  `Haish Dev.app` (bundle name, executable name, icon, ad-hoc re-sign) and points
  `node_modules/electron/path.txt` at it, so the Dock shows「Haish Dev」instead of
  Electron. That bundle is generated state: any `npm install` drops it and the
  next `npm run dev` rebuilds it. Its `Contents/Resources/app` is a symlink back
  to this checkout, so double-clicking the bundle (or its Dock pin) starts the
  app instead of Electron's welcome page.
- **Windows:** the dev process still runs
  `node_modules\electron\dist\electron.exe`, but its window uses the Haish
  penguin icon and the separate AppUserModelID `com.haish.agent.dev`. A desktop
  shortcut can target `scripts\launch-dev-windows.vbs` with `build\icon-win.ico`
  as its icon. It starts without a console, logs to `.dev-data/launcher.log`,
  and shows an error dialog for failures. When a complete build exists, it opens
  immediately and rebuilds the web UI in the background; the window reloads once
  the build is published. The first launch without a build must compile first.
  Electron main/preload changes are compiled in the background for the next
  launch; restart the dev app to use them.

### Useful scripts:

| Script | Purpose |
| --- | --- |
| `npm run build:web` | One-shot Vite production build for `app-web` |
| `npm run dev:web` | Vite watch rebuild into `app-web/dist` |
| `npm run dev:paths` | Print the isolated dev data paths (root, userData, runtime workdir, env file) |
| `npm run prepare:dev-bundle` | Rebuild the「Haish Dev」dev bundle (also runs from `predev`; macOS only) |
| `npm run install:dev-launcher` | Create `~/Applications/Haish Dev.app`, a click-to-run dev shortcut for this checkout (macOS only) |
| `npm run typecheck` | TypeScript check (Electron + shared) |
| `npm run lint` | ESLint for app-web + Electron sources |

On Windows, a web rebuild reloads the open dev window automatically: the main process
watches `app-web/dist/index.html` and refreshes when it changes. Set
`HAISH_DEV_AUTO_RELOAD=0` to reload manually (Cmd+R / Ctrl+R) instead, and
`HAISH_DEVTOOLS=1` to open detached DevTools at startup. Electron main/preload
TypeScript is compiled at startup only; restart `npm run dev` after changing it.
On macOS, reload the window manually after a web rebuild (Cmd+R). On Windows the
remote-control adapter is not available in the preview.

### UI dependency packaging

Keep renderer-only libraries in `devDependencies`: Vite bundles them (including
lazy Markdown plugins) into `app-web/dist`. Electron Builder copies production
`dependencies` into the desktop app, so putting UI libraries there ships another
copy of their dependency trees. Only unbundled main/preload runtime packages
(currently `electron-updater`) belong in `dependencies`. Build with a full
`npm install` / `npm ci`, not `--omit=dev`.

Prefer individual Radix packages for the primitives actually used. Keep upstream
licenses beside copied UI components; a license file is not an unused component.

### Backend lookup order

In dev mode the backend repo is resolved in this order:

1. `$HAISH_LOCAL_RUNTIME_CWD` if set.
2. `../haish-agent-core` next to this repo.
3. `./haish-agent-core` inside this repo.

If none exist the runtime fails fast with a clear error.

### Useful environment variables

| Variable | Purpose |
| --- | --- |
| `HAISH_LOCAL_RUNTIME_CWD` | Absolute path to the `haish-agent-core` repo. |
| `HAISH_LOCAL_RUNTIME_PYTHON` | Python interpreter to use (defaults to the repo's `.venv/bin/python`, then `python3`). |
| `HAISH_LOCAL_RUNTIME_PORT` | Pin the backend port; ignored in Windows dev. |
| `HAISH_LOCAL_RUNTIME_WORKDIR` | Override the backend workdir; ignored in Windows dev. |
| `HAISH_LOCAL_RUNTIME_ENV_FILE` | Override the backend env file; ignored in Windows dev. Release builds do **not** ship a real `.env`. |
| `HAISH_DEVTOOLS` | `1` opens detached DevTools in a Windows dev run. |
| `HAISH_DEV_AUTO_RELOAD` | `0` disables automatic reload in Windows dev. |
| `HAISH_DEV_MODE` | `1` forces dev behaviour (isolated data, no auto-update) even when the binary looks packaged. |

`Add Project` uses the macOS folder picker in the desktop app. The selected
folder is stored locally and shown as a project in the full web UI.

## Build a macOS App

**For releases, use the [GitHub Actions release flow](#release-flow-github-actions-default)
below. Building and uploading happen entirely on GitHub; local packaging is only
an explicit fallback or a development check.**

The hybrid icon compiler needs **full Xcode 26.0.1**. CI selects it only for
icon compilation via `HAISH_ICON_DEVELOPER_DIR=/Applications/Xcode_26.0.1.app/Contents/Developer`;
the rest of the build can use the host's current Xcode. Command Line Tools alone
cannot compile the Icon Composer app icon. Run
`npm run check:mac-icon` to check the source and toolchain before packaging.
Users installing Haish do not need Xcode.

```bash
npm run dist:mac
```

This fetches the pinned remote adapter and runs the release web build + Electron compile + runtime packaging. The generated `.dmg`, `.zip`, and `.app`
files are written to `release/`. Unsigned builds may require Finder → right click → Open the first time.

### App icon: two designs, one app bundle

Older macOS must retain the **original** `build/icon.icns` artwork, byte-for-byte.
`build/Haish.icon` is the separate modern design for macOS 26. electron-builder
copies the original ICNS; our pre-signing `afterPack` hook compiles only the modern
`Assets.car` and adds `CFBundleIconName=Haish`. It does not use the modern design's
generated ICNS as the legacy fallback. Both designs ship in the same app bundle.

The icon-only compilation pins Xcode 26.0.1 and disables icon-stack fallback
generation. This is a toolchain-specific workaround: newer actool versions can
embed new-design bitmaps in Assets.car that older macOS selects before the ICNS.
See [hybrid icon investigation](https://mjtsai.com/blog/2025/08/08/separate-icons-for-macos-tahoe-vs-earlier/).
Do not remove the compiler pin without checking both older macOS and Tahoe.
Packaged apps must not call `app.dock.setIcon` with a PNG; only unpackaged Electron
uses the shared UI logo. The renderer artwork remains unchanged.

A pre-signing `afterPack` check verifies both icon formats, byte-identical legacy
ICNS, plist keys, and that
icon compilation has not raised the application's minimum macOS version to 26.
Before releasing, test the built **same app bundle** in Finder, Dock (before and
after launch), and the app launcher on both an older supported macOS and macOS 26;
on 26 also check default, dark, clear, and tinted appearances.

`build/icon.icns` is the original release icon input for older systems;
`build/icon.png` remains the original reference artwork. `python3 scripts/prepare-macos-icon.py` (Pillow required)
recreates the traced foreground from the legacy artwork if necessary; routine
packaging uses the committed `.icon` directory and requires no Python image tools.
The 0.0.24 single-source build incorrectly supplied a static rendering of the
new design on older systems. The hybrid correction has local hook/contract tests,
but actual compilation and cross-version visual acceptance still require the CI
build and manual testing. Successful asset checks are not a visual acceptance test.

## In-app updates (GitHub Releases)

Packaged builds can update from the left sidebar user menu → **Check for updates**.
One click runs: check → download → install/restart. Users do **not** need to manually
overwrite the app when a **newer semver** is published.

### Release flow (GitHub Actions default)

**Use GitHub Actions for desktop releases. Each release includes macOS ARM64, Windows x64, and Linux x64.**
[Release desktop (macOS + Windows + Linux)](.github/workflows/release-macos.yml)
builds all three packages in parallel from the same exact core commit: macOS DMG/ZIP
on `macos-26`, Windows NSIS on `windows-2025`, and Linux `.deb` on `ubuntu-22.04`.
The publish job creates one release only after all three jobs pass and all expected
assets are present.

On Ubuntu 22.04 x64, download `Haish-<version>-linux-x64.deb` and install it with
`sudo apt install ./Haish-<version>-linux-x64.deb`, then open Haish from the app menu.
The package includes the local Python runtime and does not need FUSE. APT handles
any missing system dependencies. Other Debian-based distributions are not validated. Linux updates are manual; the Remote Control adapter and personal
Chrome login-state import are not supported on Linux. To build locally on Linux
x64, run `npm ci` then `HAISH_RUNTIME_SOURCE=/path/to/core npm run dist:linux`.

#### Credentials (one-time setup)

- Repository Actions secret **`HAISH_PAT`** is configured for reading
  `haishihua/haish-agent-core` and `haishihua/haish-agent-remote`. Check its presence
  with `gh secret list -R haishihua/haish-agent`; this does not prove it is still valid.
  If replacing it, prefer a fine-grained PAT limited to those two repositories
  with **Contents: read-only**. Never print a token or put it in source/docs.
- Publishing uses the workflow's own **`GITHUB_TOKEN`** with `contents: write`,
  not `HAISH_PAT`. The operator needs `gh auth status` to succeed and permission
  to push and dispatch workflows. Users installing from the public release need
  no token.

#### 1. Prepare and push the release inputs

- Review the app working tree and run relevant tests / `npm run build:release`.
  Commit only the intended changes (usual app commit: `fix: 前端优化`).
- **The runtime comes from the private core repository at the exact 40-character
  `runtime_ref` commit SHA, not the local core working tree or a floating branch.**
  Check whether frontend changes depend on uncommitted/unpushed core changes.
  Test and push required core changes before dispatching, with user approval for
  changes outside this repository, then select the resulting remote commit SHA.
- The adapter comes from `scripts/remote-adapter.lock.json`, not the locally
  staged binary. If updating it, first publish the corresponding private adapter
  release, then update the lock tag and verified SHA-256 values. Never silently
  substitute a different version. Keep new core dependencies pinned in
  `scripts/runtime-requirements.lock` (including Pillow and PyYAML).
- Read the current package version and existing releases; use a **new semver**
  for new changes. Replace `X.Y.Z` below with the chosen version:

```bash
npm version X.Y.Z --no-git-tag-version --allow-same-version=false
git add package.json package-lock.json
git commit -m "chore: bump version to X.Y.Z"
git push origin master
```

Confirm the intended app commit is on remote `master` before dispatching. No local
release tag or manual asset upload is needed. The combined workflow creates a new
release and does not overwrite an existing version.

#### 2. Dispatch and watch the GitHub build

```bash
gh workflow run release-macos.yml -R haishihua/haish-agent --ref master -f dry_run=false -f runtime_ref=CORE_COMMIT_SHA
gh run list -R haishihua/haish-agent --workflow release-macos.yml --branch master --event workflow_dispatch -L 5
# Select the run matching this dispatch time and intended app commit:
gh run view RUN_ID -R haishihua/haish-agent --json headSha,status,conclusion,url
gh run watch RUN_ID -R haishihua/haish-agent --exit-status
```

Alternatively: repository **Actions → Release desktop (macOS + Windows + Linux) → Run workflow → master**, with
`dry_run` disabled. A push alone does not trigger this manual workflow. Optional
`dry_run=true` builds without creating/uploading a release. Installers and smoke
logs are retained as downloadable Actions artifacts. Do not routinely run a dry
build and then rebuild again for publication.

The release fails closed if the complete core `[app]` dependency graph is missing
or incompatible, if the frozen runtime cannot start, or if health, chat/bot
project lists, schedules, or the tool self-check fail. Startup checks run both
before packaging and against the runtime inside each packaged app, using
temporary state and no developer credentials. The tool self-check
(`GET /api/diagnostics/tools`) builds the real `browser_use` and `image_generate`
Tools, because health alone cannot see a frozen-only binding regression
(core `docs/bugfix/frozen-runtime-binding.md`). These gates must pass before any
GitHub Release upload.

#### 3. Verify and report publication

```bash
gh release view vX.Y.Z -R haishihua/haish-agent --json url,tagName,isDraft,isPrerelease,assets
```

Require a successful matching Actions run, a public non-draft/non-prerelease
release, and these six assets in `uploaded` state:

- `Haish-X.Y.Z-arm64.dmg`
- `Haish-X.Y.Z-arm64.dmg.blockmap`
- `Haish-X.Y.Z-arm64.zip`
- `Haish-X.Y.Z-arm64.zip.blockmap`
- `latest-mac.yml`
- `Haish-X.Y.Z-win-x64-setup.exe`

Check the run's release summary for `latest-mac.yml` version, filenames, sizes,
and SHA-512 values. The build also checks the compiled icon assets and packaged
TLS CA certificate. **Once publication succeeds, immediately report the release
URL to the user.** Additional verification is a separate status: if performed,
recompute ZIP/DMG SHA-512 against `latest-mac.yml`, check bundle version / identifier
(`com.haish.agent`), update configuration, and the adapter version / three-file
adapter directory. Do not claim these extra checks passed unless actually run.
Slow local downloads must not delay reporting an already published release or
be described as a build/upload still in progress. Prefer runner-side verification
when extending the pipeline; the current workflow does not automate every extra check.

#### Legacy macOS-only tooling (not for normal desktop releases)

Requires full Xcode 26+, access to the correct core source, and authenticated `gh`.
Unlike the workflow, `release-mac.mjs` does not fetch the adapter itself:

```bash
npm run fetch:remote-adapter
npm run release:mac:unsigned
# Use npm run release:mac instead only when signing/notarization credentials exist.
```

Set `HAISH_RUNTIME_SOURCE` to the intended core checkout if needed. These local
commands build into `release/` and publish `v<package.json version>` themselves;
they are not required for the default GitHub-only flow.

### Important notes

- In-app update works in **packaged** apps only (`npm run dev` will show “packaged app only”).
- macOS auto-update uses the **zip** artifact; dmg remains the first-install path.
- Updates only apply when the GitHub release version is **greater** than the installed
  app version (e.g. `0.0.1` → `0.0.2`). Re-publishing the same version will show
  “Up to date” and will not re-download/replace the binary.
- Public repos can be checked by `electron-updater` without a client token. Private repos
  need `GH_TOKEN` / `GITHUB_TOKEN` on the client, or a public download host for update assets.
- Never package a real backend `.env` into dmg/zip. Runtime secrets belong in the user's
  local `runtime.env` (or `HAISH_LOCAL_RUNTIME_ENV_FILE`), not in release artifacts.
- Signing/notarization is still recommended for smooth install; unsigned builds may need
  right-click → Open the first time.

## Next Milestones

- Route all project file tools through the local runtime
- Add write-file and command execution with explicit confirmation prompts
- Cross-platform desktop packaging beyond macOS
