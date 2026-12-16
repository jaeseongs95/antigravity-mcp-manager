# Configuration Reference

**English** | [한국어](configuration.ko.md) · [Documentation Index](../guide.md)

This reference defines the exact manifest contract, permission scopes, UI surfaces and commands, MCP server schema constraints, environment variable guardrails, and userscript build CLI flags.

## Addon Manifest Contract (`addon-manifest.json`)

| Field | Value / Constraint | Description |
| --- | --- | --- |
| `$schema` | `https://github.com/jaeseongs95/extenra/schemas/addon-manifest.v4.schema.json` | Extenra `AddonManifest.v4` schema |
| `schemaVersion` | `4` | Manifest schema version |
| `apiVersion` | `3` | Required `AddonContextV3` runtime API version |
| `pluginId` | `antigravity-mcp-manager` | Unique addon identifier |
| `trustLevel` | `trusted` | Requires Merkle SHA-256 trust pin approval on Desktop |
| `compatibility.surfaces` | `["desktop", "remote-web"]` | Supported host surfaces |
| `compatibility.hostProfiles` | `["antigravity-desktop", "antigravity-remote-web"]` | Supported Extenra host profiles |
| `compatibility.minHostVersion` | `"6.0.1"` | Minimum Extenra host version |
| `update` | `{ github: "jaeseongs95/antigravity-mcp-manager", checksumAsset: "SHA256SUMS.txt", channel: "stable" }` | Trusted GitHub release update metadata (`ctx.updates`) |
| `entry.rendererBundle` | `{ rootDir: "bundle/renderer", entryFile: "index.js", format: "cjs" }` | Multi-file modular CommonJS + JSON renderer bundle |
| `integrity.rendererBundleSha256` | `<64-hex>` | Domain-separated Merkle SHA-256 over `bundle/renderer/**` |
| `loadOrder` | `60` | Host load priority |

## Declared Permissions (`permissions`)

| Permission Group | Declared Value | Notes |
| --- | --- | --- |
| `permissions.ui` | `toasts`, `dialogs`, `overlays`, `commands`, `statusItems`, `sectionActions`, `settingsPages`, `canvas` | Host-managed 3-Tier UI surfaces only |
| `permissions.storage` | `namespace: "antigravity-mcp-manager"`, `maxBytes: 262144` | Persists language preference and Remote Web offline drafts (`remote-draft:v1`) |
| `permissions.configBridge.scopes` | See table below | Named configuration scopes |
| Omitted capabilities | `net`, `dom`, `events`, `secrets`, `services`, `uiSlots` | Strictly omitted (`undefined` at runtime; Remote Bridge changes use native `ctx.env.onRemoteBridgeChange`) |

### Config Bridge Scopes

| Scope ID | Access | Max Bytes | Canonical Target |
| --- | :---: | :---: | --- |
| `antigravity:mcp-config` | `rw` | `262144` | `~/.gemini/config/mcp_config.json` (sole writable target) |
| `antigravity:plugin-mcp-configs` | `ro` | `262144` | Global and workspace plugin `mcp_config.json` inventory |
| `antigravity:mcp-config-legacy` | `ro` | `262144` | `~/.gemini/antigravity/mcp_config.json` (1-time read-only import source) |

## Host UI Surfaces & Command IDs

| Kind | ID / Target | Surface Scope | Behavior |
| --- | --- | --- | --- |
| Section Action | `id: "mcp-manager"`, `target: "customizations.mcp-servers.header"` | Desktop & Remote Web | Opens Full Editor Modal from **Customizations → MCP Servers** |
| Settings Page | `id: "mcp-manager"` | Desktop & Remote Web | Inline Desktop Settings page / Remote Web Settings page |
| Status Item | `id: "mcp-manager"` | Remote Web only | Bottom-right entry point showing active count or `!` when disconnected |
| Command | `open-mcp-manager` (`Alt+Shift+M`) | Desktop & Remote Web | Opens Full Editor Modal |
| Command | `open-mcp-panel` | Desktop & Remote Web | Opens Tier-2 Quick Panel drawer (mobile sheet at `<= 640px`) |
| Command | `open-mcp-settings` | Desktop & Remote Web | Opens Settings Page |

## MCP Server Transport Schema & Validation Rules

Each server entry under `mcpServers` in `~/.gemini/config/mcp_config.json` must use either **Stdio** or **Streamable HTTP** (never both `command` and `url`/`serverUrl` simultaneously).

| Transport | Required Fields | Optional Fields | Constraints |
| --- | --- | --- | --- |
| `stdio` | `command` (non-empty string) | `args` (`string[]`), `env` (`Record<string, string>`), `disabled` (`boolean`), `disabledTools` (`string[]`) | Control characters blocked in `command` and `args`; triggers explicit Stdio confirmation gate before saving |
| `streamable_http` | `url` or `serverUrl` (valid `http:`/`https:` URL) | `headers` (`Record<string, string>`), `disabled` (`boolean`), `disabledTools` (`string[]`) | Control characters and non-standard whitespace blocked in URLs and header values; cleartext `http://` with credentials or sensitive query params blocked on non-loopback hosts |
| `legacy_sse` | Detected when URL path ends with `/sse` | — | Smart Paste flags a warning and offers an editable `mcp-remote` Stdio preview using the canonical normalized URL |

- **Prototype Pollution Guard**: Keys `__proto__`, `constructor`, and `prototype` are rejected in server names, root objects, `env`, and `headers`.
- **Unknown-Key Preservation**: Unrecognized top-level keys and per-server fields are preserved verbatim on structured edits.

## Blocked and Caution Environment Variables

### Blocked Environment Variables (`DANGEROUS_ENV_KEYS`)

Entries containing any of the following environment variable keys are rejected with `VALIDATION_ERROR`:

- **Dynamic linker / loader**: `LD_PRELOAD`, `LD_LIBRARY_PATH`, `LD_AUDIT`, `LD_DEBUG`, `LD_DEBUG_OUTPUT`, `GCONV_PATH`, `HOSTALIASES`, `DYLD_INSERT_LIBRARIES`, `DYLD_LIBRARY_PATH`
- **Node.js / Electron / Java**: `NODE_OPTIONS`, `NODE_PATH`, `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED`, `ELECTRON_RUN_AS_NODE`, `JAVA_TOOL_OPTIONS`, `_JAVA_OPTIONS`, `JDK_JAVA_OPTIONS`
- **TLS / CA bundles**: `SSL_CERT_FILE`, `SSL_CERT_DIR`, `REQUESTS_CA_BUNDLE`, `CURL_CA_BUNDLE`
- **Git / Editors**: `GIT_SSH_COMMAND`, `GIT_EXEC_PATH`, `GIT_EXTERNAL_DIFF`, `EDITOR`, `VISUAL`
- **Python / Ruby / Perl**: `PYTHONPATH`, `PYTHONSTARTUP`, `PYTHONHOME`, `PYTHONUSERBASE`, `RUBYOPT`, `RUBYLIB`, `PERL5OPT`, `PERL5LIB`
- **Shell / Windows execution**: `BASH_ENV`, `ZDOTDIR`, `CDPATH`, `ENV`, `IFS`, `COMSPEC`, `PATHEXT`, `PROMPT_COMMAND`

### Caution Environment Variables (`CAUTION_ENV_KEYS`)

- `PATH` is allowed when explicitly needed, but triggers a caution warning displayed in all Stdio confirmation dialogs.

## NPM Scripts & Userscript Build CLI Options

### NPM Scripts (`package.json`)

| Script | Command | Purpose |
| --- | --- | --- |
| `build:renderer` | `node scripts/build-renderer.mjs` | Compiles `src/core/*.mjs` and `src/adapters/antigravity/renderer/*.{mjs,json}` into modular `bundle/renderer/**` |
| `check:renderer` | `node scripts/build-renderer.mjs --check` | Verifies `bundle/renderer/**` parity and `addon-manifest.json` `integrity.rendererBundleSha256` |
| `build:userscript` | `node scripts/build-userscript.mjs` | Emits deterministic `AddonManifest.v4` `antigravity-mcp-manager.user.js`, `.meta.js`, and `build-manifest.json` |
| `check:userscript` | `node scripts/build-userscript.mjs --check` | Verifies modular bundle sync, syntax, forbidden sinks, and byte-exact build determinism |
| `build:release` | `node scripts/build-release-archive.mjs` | Emits deterministic release archive (`antigravity-mcp-manager-v<version>.tar.gz` containing `bundle/renderer/**`), userscript artifacts, and `SHA256SUMS.txt` |
| `check:release` | `node scripts/build-release-archive.mjs --check` | Verifies byte-exact release archive and `SHA256SUMS.txt` build determinism in isolated temporary directories |
| `test` | `node scripts/run-tests.mjs` | Runs the complete automated test suite on Node.js `>= 24.0.0` |

### Userscript Build CLI Options

Flags accepted by `scripts/build-userscript.mjs`:

| Flag | Default | Description |
| --- | --- | --- |
| `--check` | `false` | Runs double-temp determinism, syntax, and safety checks without writing to `dist/` |
| `--out-dir <dir>` | `dist/userscript` | Output directory for generated userscript artifacts |
| `--host-lib-url <https-url>` | Pinned Extenra release URL with `#sha256=` SRI | HTTPS URL for `@require` host runtime library (must include `#sha256=<64-hex>` or pair with `--host-lib-sha256` / `--host-lib-file`) |
| `--host-lib-sha256 <64-hex>` | Built-in pinned SHA-256 | Explicit lowercase/uppercase 64-character hex SHA-256 hash appended as `#sha256=` SRI |
| `--host-lib-file <path>` | — | Computes SHA-256 directly from a local copy of `antigravity-remote-host.lib.js` |
| `--update-base-url <https-url>` | `https://github.com/jaeseongs95/antigravity-mcp-manager/releases/latest/download` | HTTPS base URL for `@updateURL` and `@downloadURL` metadata |
