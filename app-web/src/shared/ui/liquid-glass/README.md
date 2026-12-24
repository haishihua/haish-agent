# Liquid Glass UI (vendored)

Source: https://liquidglass.onemorethink.dev/r/button-group.json
Upstream: https://github.com/bilalgursen/liquid-glass
Retrieved: 2026-12-08
License: MIT (see LICENSE).

The TypeScript source files are copied verbatim from the official Button,
Button Group, Tabs, Switch and Checkbox registries (including their shared engine files).
Customisation lives in SettingsGlass.jsx, SettingsPage.jsx and their stylesheets. Tailwind scans this
folder via the Settings stylesheet. UI SDK dependencies are pinned to the
versions declared by the registry (0.1.0-beta.13).

The approval picker uses the v4.0.2 Tab Bar registry at https://liquidglass.onemorethink.dev/r/tab-bar.json (MIT). Its engine is isolated under `tab-bar/` because the earlier layer and lens lack the required exports. The local Tab Bar is icon-only, with a compact inset, accessible labels, manual keyboard activation and same-tab press/release for permission changes.

Settings uses a single dark GlassButtonGroup whose icon reveals the localized
Back label on hover or keyboard focus, using the upstream reveal prop.
The upstream WebGL2 engine owns lighting, lens animation and CSS fallback.
