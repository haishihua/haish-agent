# Development browser isolation

Only unpackaged development launches set `HAISH_BROWSER_CHANNEL=dev` and a
stable `HAISH_BROWSER_INSTANCE`, and install tools under
`<devUserData>/browser-use/{tools,bin}`. Development never falls back to global
tools. Packaged production keeps its existing tool discovery, daemon identity,
native host name and verified upstream extension workflow. Shipped users do not
need a browser migration for this development-only change.

Development daemon names and native host registrations are instance-specific.
New development login adapters are derived from integrity-verified upstream files
under `extensions/cookiesync-v2`. They never overwrite the shared production host
`com.agentopsclub.cookiesync`. Existing development adapters need explicit
reconfiguration before login replacement; ordinary owned-profile browser calls
remain available. No profile, cookies or import records are moved or deleted.

Existing `browser-tools` environments stay untouched: uv launchers contain absolute
paths. Install the fixed CLI version into development's new directory and restart
development. Do not uninstall global tools or terminate production processes.
Browser dependency failures must not block application startup.

Tests cover development environment overrides, legacy production identities and
native registration coexistence. Concurrent real browser calls and cleanup
ownership require live validation; unit tests do not prove a Chrome login-import
migration succeeded.
