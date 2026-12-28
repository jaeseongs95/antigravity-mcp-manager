# Changelog

All notable changes to **Antigravity MCP Manager** are documented in this file.
This changelog follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).
For the Korean edition, see [CHANGELOG.ko.md](./CHANGELOG.ko.md).

## [Unreleased]

## [7.1.0] - 2026-12-28

### Security
- Strengthened shared-world primitive hardening across core domain models, recursive JSON parsing/validation, and credential redaction with strict depth bounds and fail-closed handling for non-plain and deeply nested values.
- Expanded AST-based Userscript safety verification and metadata header checks to enforce allowlisted grants, pinned HTTPS `@require` integrity, and broader dynamic code-execution and DOM sink blocking.
- Tightened filesystem write-jail confinement, `O_CREAT | O_EXCL` atomic temporary file creation, and structured error-code preservation across bundle and release archive checks.
- Enforced strict canonical HTTPS validation on OAuth external links and consistent origin verification across embedded UI boundaries.

### Changed
- Upgraded host compatibility to **Extenra `v6.1.0`** (`compatibility.minHostVersion: "6.1.0"`, package/plugin/manifest version `7.1.0`), updating pinned CI checks (`ag-addon check --policy 1 --format json`) and Remote Web Userscript `@require` SRI to Extenra `v6.1.0`.
- Decomposed the native Tier-3 panel into modular SOLID renderer units (`native-panel-i18n.mjs`, `native-panel-dom.mjs`, `native-panel-views.mjs`, and `native-mcp-panel.mjs`, totaling 20 bundle files) and adopted `Map`/`Object.fromEntries` dataflows for clean Extenra `v6.1.0` `AnalyzerPolicyV1` compliance (`0` diagnostics).
- Replaced raw `Blob` object URL fallback for Remote Web JSON draft download with Extenra's host-mediated `ctx.files.exportText` API.
- Migrated all `@extenra/sdk` parity tests and Chromium CDP E2E tests onto Extenra `v6.1.0` `TestHarnessV1` (`@extenra/sdk/test-host` and `test-harness-browser.js`), supporting closed Shadow DOM overlay isolation without direct internal DOM or kernel access.
- Made the optional test-reporting adapter an `optionalDependencies` entry with a package `files` whitelist so clean public clones and fork PRs run `npm ci --ignore-scripts`, `npm run check:userscript`, and `npm test` cleanly without private registry access.
- Added Architecture Decision Record [ADR-0004](docs/architecture/decisions/0004-extenra-v610-interface-contracts.md) and synchronized bilingual documentation and security policy (`7.1.x`).

### Fixed
- Fixed Raw JSON draft compare-and-swap (CAS) base-hash tracking (`rawDraftBaseSha256`) and synchronized dirty-draft state across explicit reload, backup restore, and JSON import flows.
- Fixed async concurrency and disconnect-epoch guards across OAuth flows, Quick Panel server toggles/refreshes, and export/copy actions so failed snapshots never trigger false-positive success toasts or empty JSON exports.
- Fixed WCAG 2.2 AA high-contrast focus indicators, light/dark banner contrast, 360px/200% zoom layout responsiveness, keyboard focus restoration on KV row edits and `Escape`, and safe selector handling for quoted server names.
- Fixed case-sensitive POSIX plugin path matching while preserving Windows drive-letter normalization.

## [7.0.0] - 2026-12-16

### Breaking Changes
- Migrated `addon-manifest.json` from `AddonManifest.v3` (`schemaVersion: 3`, single-file `entry.rendererScript`) to **Extenra `v6.0.1` `AddonManifest.v4`** (`schemaVersion: 4`, `compatibility.minHostVersion: "6.0.1"`, multi-file CommonJS + JSON `entry.rendererBundle` under `bundle/renderer/` with domain-separated Merkle SHA-256 `integrity.rendererBundleSha256`).
- Upgraded modular Remote Web Userscript packaging (`scripts/build-userscript.mjs`) to emit Extenra `v6.0.1` `AddonManifest.v4` `registerModules(__defineJs, __defineJson)` descriptors with `rendererBundleSha256`, `entryKey`, full `GM_*` lexical shadowing, canonical wrapper verification, and pinned Extenra `v6.0.1` `@require` SHA-256 SRI.
- Updated deterministic release archive packaging (`scripts/build-release-archive.mjs`) to bundle `bundle/renderer/**` inside `antigravity-mcp-manager-v7.0.0.tar.gz` and omit the removed legacy standalone `addon-renderer.js` asset from `SHA256SUMS.txt`.

### Security
- Enforced a closed official diagnostic code allowlist across core redaction, host config bridge, and service boundaries so unallowlisted error identifiers are never echoed to UI or API responses.
- Strengthened linear-time `O(N)` URL, CLI argument, and server-spec credential redaction across additional authority, encoding, and argument formatting forms.
- Replaced dynamic DOM element creation, attribute assignment, and browser navigation fallbacks in the native panel with closed literal allowlists and host-managed external link handling to satisfy Extenra `v6.0.1` cross-module static sink verification with zero violations.

### Added
- Multi-file modular renderer bundle builder & verifier (`npm run build:renderer`, `npm run check:renderer`) producing deterministic CommonJS modules and a frozen JSON i18n module (`bundle/renderer/renderer/native-panel-i18n.json`) with exact Extenra `v6.0.1` Merkle SHA-256 parity.
- Extenra `v6.0.1` `liveRendererBundleSha256` self-update propagation and `createTestHost().mountPluginDir()` parity coverage (`NMCP-TC-083`, `NMCP-TC-084`).
- Architecture Decision Record [ADR-0003](docs/architecture/decisions/0003-extenra-v6-modular-renderer-bundle.md) documenting the migration to `AddonManifest.v4` modular bundles.

### Changed
- Bumped package, lockfile, plugin, and addon manifest versions to `7.0.0`, updated `compatibility.minHostVersion` to `6.0.1`, and pinned GitHub Actions CI and Remote Web Userscript `@require` to Extenra `v6.0.1`.
- Synchronized bilingual documentation, security policy (`7.0.x`), and test catalog with Extenra `v6.0.1` and `AddonManifest.v4`.

## [6.0.0] - 2026-12-10

### Security
- Enforced fail-closed Zero-Raw-Echo diagnostic sanitization across core, host, and sidecar boundaries so free-text error strings are never echoed to UI or API responses.
- Hardened URL, header, argument, and nested configuration redaction with bounded decoding and strict attribute allowlists on rendered links and form controls.
- Replaced path-based configuration reads with descriptor-based regular-file reads (`O_NOFOLLOW`) and removed blocking event-loop waits in the file store and static asset server.

### Added
- Extenra v5.0.0 host compatibility (`minHostVersion: "5.0.0"`), including structured host diagnostic consumption and dedicated corrupted-config desktop recovery guidance (`ERR_CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED`).
- Frozen core contract enums (`MCP_SERVER_STATUS`, `CONFIG_STORE_MODES`, `OAUTH_SIGN_IN_MODES`, `ADDON_SURFACES`, `QUICK_PANEL_ACTIONS`) and remote-host disconnection status handling (`ERR_REMOTE_HOST_NOT_CONNECTED`).

### Changed
- Bumped package, plugin, addon manifest, and pinned Extenra Userscript/CI references to `6.0.0` / Extenra `v5.0.0`.
- Added confirmation prompts before server deletion in the sidecar UI and accessible `<label for>` bindings plus narrow-viewport responsive layout in the native panel.

### Fixed
- Resolved visibility-aware poller lifecycle edge cases, host refresh retry state synchronization, and HTTP 400 vs. 500 error classification in the desktop bridge server.

### Documentation
- Updated historical `v4.10.4`–`v5.0.1` changelog entries and release guidance to recommend upgrading to `v6.0.0` for fail-closed Zero-Raw-Echo diagnostics and Extenra `v5.0.0` compatibility.

## [5.0.1] - 2026-12-07

### Security
- Strengthened single-pass linear-time error, JSON parse diagnostic, and URL redaction so credentials inside delimiter-followed quoted segments, URL authority sections prior to key-value segments, multi-challenge and mixed-parameter authorization headers, equality-delimited cookie pairs, percent-encoded URL parameters and path-segment key-value pairs, escaped syntax-error excerpts, unmatched-quote contexts, and long or nested bracketed keys are consistently masked in linear time. *(Known issue in v5.0.1: free-text error sanitization and certain nested credential or query-parameter formats are superseded by fail-closed Zero-Raw-Echo hardening in v6.0.0; upgrade to v6.0.0 or later.)*
- Enforced an explicit safe-attribute allowlist for renderer element attribute assignment so dynamic prop loops cannot assign event-handler or unsafe HTML attributes.

### Fixed
- Isolated in-flight polling state per generation in the shared visibility-aware polling scheduler so switching polling targets while a previous refresh poll request is still in flight no longer stalls polling for the new target or lets stale completions interfere with active polling.

### Documentation
- Updated historical `v4.10.4`, `v4.10.5`, `v4.11.2`, `v4.11.3`, and `v5.0.0` changelog entries and GitHub Release notes to accurately reflect version-specific redaction and polling scope and point known-issue upgrade guidance to `v5.0.1`.

## [5.0.0] - 2026-12-07

### Breaking Changes
- Raised the minimum supported Extenra host version in `addon-manifest.json` (`compatibility.minHostVersion`) to **`4.0.0`** to align with Extenra `v4.0.0`'s Node.js 24 runtime baseline, isolated in-place plugin update staging, per-server `refresh-server` scope action, and verified least-privilege runtime boundaries.
- Raised the minimum supported Node.js runtime for local CLI build/test scripts and the standalone loopback reference server to **Node.js `>= 24.0.0` (Active LTS)** (`engines.node: ">=24.0.0"`). Invoking build, test, or standalone server entry points on Node.js `< 24` now fails fast with `ERR_UNSUPPORTED_NODE_VERSION`.

### Added
- Added a zero-dependency Node.js runtime minimum-version guard (`src/adapters/node-version-guard.mjs`: `MIN_NODE_MAJOR`, `MIN_NODE_RANGE`, `parseNodeMajor`, `checkNodeVersion`, `assertSupportedNodeVersion`) enforced across renderer, userscript, release archive, test runner, and standalone loopback server entry points.
- Added structured JSDoc (`@typedef`, `@param`, `@returns`) type contracts across all core, adapter, renderer, standalone UI, and build/test script modules with zero added build or runtime dependencies.
- Added automated regression coverage (`NMCP-TC-076`) verifying fail-fast Node `< 24` guards, Node 24 native API equivalence (`URL.parse`, `crypto.hash`, `AbortSignal.timeout`/`AbortSignal.any`, `Object.hasOwn`, `Array.prototype.toSorted`), Extenra `v4.0.0` manifest/SRI/CI pinning, and 100% JSDoc contract coverage across `src/` and `scripts/`.

### Changed
- Updated the Remote Web modular userscript default `@require` host library pin to **Extenra `v4.0.0`** (`antigravity-remote-host.lib.js` verified by SHA-256 SRI) and updated 3-OS GitHub Actions CI to Node.js `24`, pinned `actions/checkout` and `actions/setup-node` `v7` commit SHAs, and pinned Extenra `v4.0.0` `@extenra/sdk` static checks and 0-skip parity tests.
- Modernized core, adapter, renderer, and build/test modules onto Node.js 24 and ES2023+ standard APIs: one-shot `crypto.hash('sha256', ..., 'hex')`, non-throwing `URL.parse(...)`, native `AbortSignal.timeout(...)` / `AbortSignal.any(...)` composition (with duck-typed external signal fallback), `Object.hasOwn(...)`, and non-mutating `Array.prototype.toSorted(...)`, while preserving 100% browser/runtime purity in `src/core/`. *(Known issues in v5.0.0: error and URL redaction may remain incomplete for certain complex quoted, authorization-header, cookie, percent-encoded URL, and bracketed-key formatting variations, and switching refresh polling targets while a previous poll request is in flight may stop polling for the new target; upgrade to v6.0.0 or later.)*

### Documentation
- Synchronized English and Korean `README`, `SECURITY` (`5.0.x` supported release line), installation, getting-started, OAuth/sync, configuration, errors/API, architecture overview, test case catalog, and release notes template to Extenra `v4.0.0+` and Node.js `>= 24.0.0`.

## [4.11.3] - 2026-12-07

### Security
- Replaced multi-pass pattern matching with a unified single-pass linear-time structural redactor for error messages and URLs to improve consistent masking across common nested string literals, multi-layer escaped payloads, authentication and API-key headers, percent-encoded URL credentials, nested encoded query parameters, and namespaced or bracketed sensitive keys without backtracking. *(Known issue in v4.11.3: redaction may remain incomplete for certain complex quoted, authorization-header, cookie, percent-encoded URL, escaped syntax-error, and bracketed-key formatting variations; upgrade to v6.0.0 or later.)*

### Fixed
- Added visibility-aware pause, immediate resume, and clean listener disposal to Quick Panel per-server refresh polling so background refresh timers pause while the host document is hidden and resume immediately on return to visibility. *(Known issue in v4.11.3: switching polling targets while a previous refresh poll request is still in flight may stop subsequent polling for the new target; upgrade to v6.0.0 or later.)*
- Added disconnect epoch fencing across addon shell snapshot refreshes, Quick Panel actions, and native panel OAuth, per-server refresh, and mutation handlers so stale in-flight responses resolving after a Remote Host Bridge disconnect cannot revert disconnected UI state or start stale polling timers.
- Replaced fixed-duration sleeps in Extenra SDK parity tests with deterministic condition-based waits so concurrent test runs pass reliably without timing flakes.

### Documentation
- Updated historical `v4.10.4`, `v4.10.5`, `v4.11.0`, and `v4.11.2` changelog entries and GitHub Release notes to accurately reflect version-specific behavior (redaction known-issue upgrade guidance updated to `v5.0.1`).

## [4.11.2] - 2026-12-06

### Security
- Hardened linear-time error and URL redaction to isolate string-literal boundaries across multi-field payloads, normalize indexed and delimited nested key segments, mask credentials containing internal delimiters while preserving authentication scheme names, and process alternative URL parameter delimiters in linear time. *(Known issue in v4.11.2: redaction may remain incomplete or over-consume across certain nested quoted strings, delimiter or escape-depth variations, complex authentication headers, and nested encoded URL parameters; upgrade to v6.0.0 or later.)*

### Fixed
- Synchronized Remote Host Bridge disconnect transitions bidirectionally between the addon shell and all open full modal or inline Settings panels so disconnects detected from any surface immediately switch open panels to the disconnected view, stop active polling timers, and clear transient drafts. *(Known issue in v4.11.2: an in-flight snapshot, OAuth, or server-refresh request resolving after a disconnect transition may revert disconnected UI state or restart polling timers; upgrade to v4.11.3 or later.)*

### Documentation
- Updated historical `v4.10.4` and `v4.10.5` changelog entries and GitHub Release notes to accurately reflect version-specific redaction and disconnect-propagation scope (redaction known-issue upgrade guidance updated to `v5.0.1`).

## [4.11.1] - 2026-12-06

### Fixed
- Included the plugin logo asset (`assets/logo.svg`) declared in `plugin.json` inside the deterministic `.tar.gz` release archive and enforced `plugin.json` logo asset validation during release archive verification and Extenra GitHub addon installs/updates.

## [4.11.0] - 2026-12-06

### Added
- Added per-server **Refresh** buttons (`Refresh` / `갱신`) to every enabled global MCP server row in the full editor and inline Settings page, plus per-server refresh actions in the Quick Panel, to reload an individual MCP server's tools, schemas, and runtime/auth state on demand without editing `mcp_config.json`.
- Integrated Extenra `v3.10.0` `antigravity:mcp-config` `refresh-server` scope action (`ctx.configBridge.invokeAction('antigravity:mcp-config', 'refresh-server', { serverName })`) for targeted non-shallow metadata reloads, with automatic graceful fallback to full-scope `ctx.configBridge.refresh` on Extenra `v3.9.3`–`v3.9.8` Desktop and paired Remote Web hosts (`minHostVersion: "3.9.3"` preserved).
- Added immediate post-refresh state re-querying (`get-states`) with visibility-aware bounded polling when runtime metadata is still loading (`isLoading` / `MCP_SERVER_STATUS_PENDING`), duplicate-click protection, honest error/auth-required status notifications, one-click retry on failure, and clean timer teardown on disconnect or panel close. *(Visibility-aware pause/resume for Quick Panel per-server refresh polling was added in v4.11.3, and per-generation target-switch isolation was completed in v5.0.1.)*

### Changed
- Updated the Remote Web modular userscript `@require` pin and 3-OS CI parity checkout to Extenra `v3.10.0` (`antigravity-remote-host.lib.js` pinned by SHA-256 SRI).
- Updated Quick Panel global **Reload Config** (`refresh`) to re-read runtime states after a successful host refresh so displayed tool counts reflect the latest server metadata.

### Documentation
- Updated README, Errors & API Reference (English and Korean), and Test Case Specification with the `refresh-server` scope action contract, fallback behavior, and Extenra `v3.10.0` parity coverage.

## [4.10.5] - 2026-12-06

### Security
- Extended error message redaction for escaped quoted authorization credentials, spaced multi-parameter authentication headers, custom authentication scheme key-value pairs, and basic bracketed sensitive keys across URL, bare key-value, and quoted key-value contexts. *(Known issue in v4.10.5: redaction and linear-time processing may remain incomplete for certain multi-field payloads, nested or delimited keys, delimiter-containing credentials, escaped payloads, and nested or alternative URL parameter formats; upgrade to v6.0.0 or later.)*

### Fixed
- Fixed full-panel host refresh disconnect handling so disconnect errors while re-reading configuration immediately transition the panel to the disconnected state, cancel active OAuth polling timers, scrub transient drafts, and suppress false-positive success notifications.
- Propagated Remote Host Bridge disconnect detection from the full modal and inline Settings canvas to the addon shell so the status bar badge updates immediately to `!` and the Quick Panel reflects the disconnected notice until connectivity recovers. *(Bidirectional reverse propagation and in-flight disconnect race fencing are completed in v4.11.3.)*

### Documentation
- Clarified historical `v4.10.3` and `v4.10.4` changelog entries and GitHub Release notes with known-issue guidance pointing to newer releases, and added test case documentation for shell-panel disconnect propagation.

## [4.10.4] - 2026-12-03

### Security
- Extended authorization header and query parameter redaction to mask standard quoted credentials, standard multi-parameter authentication headers, and bracketed nested query parameters (both literal and percent-encoded) in linear time. *(Known issue in v4.10.4: redaction may remain incomplete for certain authorization header, nested-key, escaped-payload, and encoded URL formatting variations in error messages; upgrade to v6.0.0 or later.)*
- Hardened sensitive draft scrubbing across the native panel and standalone UI so closing the editor, hiding Smart Paste, or tearing down the panel consistently clears preview caches, draft inputs, and cached snapshots from memory.

### Fixed
- Improved Remote Host Bridge disconnect detection during host refresh notifications in the Quick Panel and on direct host refresh failures in the full panel so affected paths transition to the disconnected state and stop active OAuth polling timers. *(Known issue in v4.10.4: if a disconnect error occurs while re-reading configuration immediately after a successful host refresh in the full panel, the panel may not transition immediately, active OAuth polling may continue, and a success notification may still appear; upgrade to v4.10.5 or later.)*
- Strengthened OS temporary-directory alias tests to verify symlinked and junctioned temporary directories across Windows, Linux, and macOS.

## [4.10.3] - 2026-12-03

### Security
- Extended URL and JSON error redaction to mask sensitive parameters with percent-encoded parameter names (single/multi-level and nested URLs) and deeply escaped JSON payloads in linear time.
- Improved transient sensitive draft cleanup and OAuth polling cancellation in the native panel when closing the server editor via `Esc`, closing Smart Paste, or entering the disconnected Remote Host Bridge state. *(Known issue in v4.10.3: disconnects during host refresh notifications in the full panel may not immediately transition to the disconnected state or stop active OAuth polling, and hiding Smart Paste in the standalone UI may retain the pasted draft in memory; upgrade to v4.10.5 or later.)*

### Fixed
- Fixed server deletion confirmation previews so Stdio commands/arguments and HTTP endpoint URLs are read from nested server specifications and displayed with secret redaction at runtime.
- Fixed OS temporary-directory alias normalization when a path equals the exact system temp directory root on symlinked platforms such as macOS.

### Documentation
- Updated Remote Host Bridge pairing documentation to reference `ctx.env.onRemoteBridgeChange`, added missing version comparison links at the bottom of the changelogs, and gave each test suite entry a distinct test case identifier.

## [4.10.2] - 2026-12-03

### Changed
- Synced plugin language updates directly with Extenra's central `ctx.i18n.setLocale(lang, { persist: true })` so host-wide overlays and plugins stay aligned when switching languages.
- Switched addon shell `AbortSignal` subscription to Extenra's managed `ctx.lifecycle.addManagedListener()` (with an `EventTarget` fallback for older hosts).
- Removed the redundant legacy `permissions.events` entry from `addon-manifest.json`, relying natively on `ctx.env.onRemoteBridgeChange()` and shrinking declared permissions strictly to `ui`, `storage`, and `configBridge`.
- Updated the default Remote Web Userscript `@require` pin and CI test matrix to **Extenra `v3.9.5`** (`antigravity-remote-host.lib.js` SRI verified) while preserving `minHostVersion: "3.9.3"` compatibility.

## [4.10.1] - 2026-12-02

### Security
- Hardened filesystem path and link-chain validation across local configuration storage, plugin discovery, and build scripts so ancestor directory symlinks/junctions at any depth, workspace plugin boundary escapes, drive-relative CLI paths, and trailing-space or reserved Windows device names are consistently rejected.
- Strengthened secret redaction across nested quoted error payloads, mixed literal/percent-encoded URL parameters and embedded credentials, and cross-engine JSON parse diagnostics (V8, Safari/JavaScriptCore, and SpiderMonkey).
- Added a coordinated vulnerability disclosure policy ([SECURITY.md](./SECURITY.md) / [SECURITY.ko.md](./SECURITY.ko.md)) and removed internal scanner host metadata from repository configuration.

### Fixed
- Fixed Remote Web Host Bridge disconnect handling so configuration mutations and backup listing transition immediately to the disconnected guidance state when the host bridge returns a disconnected status.

### Documentation
- Synchronized API and error reference contracts, NPM script tables, test case specifications, and security policy links across English and Korean documentation.

## [4.10.0] - 2026-12-02

### Added
- Wired `OverlayHandle.pushEscapeHandler()` on the full modal and settings overlays so pressing `Esc` closes nested sub-panels first (Stdio confirmation, OAuth flow, server editor, backup history, Smart Paste) before dismissing the outer modal.
- Added an interactive **Backups** panel (`ctx.configBridge.listBackups`) allowing users to browse backup snapshots (filename, timestamp, size) and selectively restore any snapshot (`restoreBackup({ backupFileName })`) even outside malformed-JSON recovery.
- Added danger confirmation dialogs (`ctx.ui.confirm({ variant: 'danger', destructive: true, codeBlock })`) for server deletion (with redacted command/URL preview) and configuration backup restoration.
- Added a Remote Web storage persistence indicator (`ctx.storage.getPersistenceMode()`) in the Remote Draft bar that warns when storage is volatile in-memory (`memory`) versus persistent (`gm-storage`, `host-file`, etc.).
- Added a persistent **Trust Approval Pending** banner (`ctx.updates` `pendingTrustApproval`) so Desktop users see pending SHA-256 trust confirmation status whenever they reopen the panel.
- Registered the `Alt+Shift+M` global shortcut (`ctx.ui.registerCommand(..., { shortcut })`) to open Antigravity MCP Manager directly.

## [4.9.0] - 2026-12-02

### Added
- Adopted native atomic `ctx.storage.compareAndSet` for Remote Web offline draft writes to prevent cross-tab TOCTOU overwrites with automatic conflict recovery, and added a live storage quota badge (`ctx.storage.getQuota`, with a warning indicator at >= 85% usage) in the Remote Draft I/O bar.
- Added clickable action buttons (`ctx.ui.showToast({ action })`) to background update notifications (**Open**) and host MCP refresh failure toasts (**Retry Host Refresh**).
- Added host update and staged-restart status banners (`ctx.updates` `host.updateAvailable` / `host.restartRequired`) in the Desktop panel so users can see when an Extenra host restart or upgrade is pending alongside addon updates.
- Added visibility-aware OAuth status polling (`ctx.lifecycle.onVisibilityChange` / `isVisible`) that pauses background polling while the window/tab is hidden and immediately checks OAuth completion when the user returns.

### Changed
- Unified addon shell resource and listener teardown onto Extenra's `ctx.lifecycle.createDisposableStore()` (with LIFO fallback for older hosts).
- Stabilized headless browser locale-switcher interaction tests against initial dialog paint timing on macOS.

## [4.8.2] - 2026-12-02

### Changed
- Upgraded host compatibility to **Extenra `v3.9.3`** (`compatibility.minHostVersion: "3.9.3"`), updating the pinned Remote Web host library URL and SHA-256 SRI hash (`v3.9.3`, which isolates host conversation views from Settings UI, section-action, and Remote Web chrome mutation observers) as well as 3-OS CI verification (`@extenra/sdk` `v3.9.3` static checks and manifest/runtime parity).
- Preserved strict least-privilege manifest boundaries (`permissions.net` omitted; `ctx.net` unavailable at runtime) while enforcing the `v3.9.3` minimum host version across Desktop and Remote Web.

### Documentation
- Updated `README`, installation guides, configuration references, tutorials, architecture docs, and the release notes template to Extenra `v3.9.3+`.

## [4.8.1] - 2026-12-02

### Changed
- Upgraded host compatibility to **Extenra `v3.9.2`** (`compatibility.minHostVersion: "3.9.2"`), updating the pinned Remote Web host library URL and SHA-256 SRI hash (`v3.9.2`, including `v3.9.1+` userscript auto-update CORS/preflight support and `v3.9.2` isolated-world and bridge hardening) as well as 3-OS CI verification (`@extenra/sdk` `v3.9.2` static checks and manifest/runtime parity).
- Synchronized package lock metadata with the release version and verified strict least-privilege manifest boundaries (`permissions.net` omitted; `ctx.net` unavailable at runtime) alongside minimum host version enforcement on Extenra `v3.9.2`.

### Documentation
- Updated `README`, installation guides, configuration references, tutorials, architecture docs, and the release notes template to Extenra `v3.9.2+`.

## [4.8.0] - 2026-12-02

### Changed
- Upgraded host compatibility to **Extenra `v3.9.0`** (`compatibility.minHostVersion: "3.9.0"`), updating the pinned Remote Web host library URL and SHA-256 SRI hash as well as 3-OS CI verification (`@extenra/sdk` `v3.9.0` static checks and manifest/runtime parity).
- Preserved strict least-privilege manifest boundaries (`permissions.net` omitted; `ctx.net` remains unavailable at runtime) while verifying full compatibility with Extenra `v3.9.0` Desktop and Remote Web hosts.

### Documentation
- Updated `README`, installation guides, configuration references, tutorials, architecture docs, and the release notes template to Extenra `v3.9.0+`.

## [4.7.0] - 2026-12-02

### Security
- Hardened diagnostic redaction across malformed JSON errors, structured key-value messages, and nested encoded URLs with guaranteed linear-time processing so sensitive fragments are consistently masked.
- Strengthened release archive and remote userscript build validation for input/output paths, package identifiers, and userscript header metadata to prevent out-of-scope file access and malformed metadata generation. Users on versions prior to `v4.7.0` are advised to upgrade.

### Added
- Aligned in-app update handling with Extenra `v3.8.2+`/`v3.8.3` trusted-addon update governance (`requiresHostApproval`, `expandedPermissions`, and user-gesture requirements), displaying clear bilingual guidance directing users to approve updates in **Extenra Settings → Addon Manager**.
- Added `https://antigravity.static.usercontent.goog/*` to the Remote Web Userscript `@match` profile to support Extenra `v3.8.0+` delegated workspace iframes alongside `https://antigravity.google.com/*`.

### Changed
- Raised `compatibility.minHostVersion` in `addon-manifest.json` to `3.8.3` and updated pinned Extenra remote host library URL/SRI hash and 3-OS CI verification (including `@extenra/sdk` static safety checks) to Extenra `v3.8.3`.

### Documentation
- Updated `README`, installation guides, configuration references, architecture docs, and the release notes template for Extenra `v3.8.3+` and `SHA256SUMS.txt`.
- Sanitized recent changelog and release notes entries to follow user-facing non-disclosure conventions.

## [4.6.4] - 2026-12-01

### Fixed
- Synchronized the runtime fallback version with the package manifest version and added automated manifest-parity verification to prevent version drift.
- Updated local test reporting so optional host-parity checks explicitly report skipped status when a local host checkout is not configured.

### Documentation
- Updated Extenra minimum host version (`v3.7.0+`) and `AddonManifest.v3.update` metadata references across bilingual installation, configuration, tutorial, architecture, and release template docs.

## [4.6.3] - 2026-12-01

### Security
- Hardened the release packaging workflow with stricter source and output path validation so unintended external or out-of-scope filesystem access is prevented. Users on versions prior to `v4.6.3` are advised to upgrade.

## [4.6.2] - 2026-12-01

### Fixed
- Simplified secret redaction pattern matching to guarantee predictable linear-time execution on long or repetitive error strings.
- Removed a redundant request size check in the standalone desktop HTTP server now that the upstream security middleware enforces the request size limit consistently.

## [4.6.1] - 2026-12-01

### Security
- Hardened local filesystem and workspace path validation across configuration, backup, and plugin discovery boundaries to restrict access strictly to safe local paths.
- Hardened configuration, Smart Paste, and backup JSON error diagnostics so raw document snippets and sensitive fragments are stripped and masked before reaching API responses or UI banners.
- Expanded sensitive-value masking across error messages, URLs, and structured payload diagnostics. Users on versions prior to `v4.6.1` are advised to upgrade.

### Documentation
- Completed missing version comparison links (`[4.6.1]` through `[4.4.3]`) in `CHANGELOG.md` and `CHANGELOG.ko.md`.

## [4.6.0] - 2026-12-01

### Added
- Added self-scoped update integration via Extenra `v3.7.0` `ctx.updates` (`getStatus`, `check`, `requestUpdate`, `onStatusChange`) on Antigravity Desktop: a **Check Updates** header action, live update-available banner with HTTPS release-notes link and confirmation-gated **Update Now** action, trust-approval guidance after updates, and one-time toast notifications (automatically hidden on Remote Web where desktop-only updates are unsupported).
- Added top-level `update` metadata (`github: "jaeseongs95/antigravity-mcp-manager"`, `checksumAsset: "SHA256SUMS.txt"`, `channel: "stable"`) to `addon-manifest.json` for trusted GitHub installation and automatic update resolution.
- Added a zero-dependency deterministic release archive builder (`npm run build:release` / `npm run check:release`) producing `antigravity-mcp-manager-v<version>.tar.gz` and `SHA256SUMS.txt` compatible with Extenra `v3.7.0` trusted-asset verification.

### Changed
- Raised `compatibility.minHostVersion` in `addon-manifest.json` to `3.7.0` to match the `AddonManifest.v3.update` schema and `ctx.updates` API.
- Updated pinned Extenra remote host library URL/SRI hash and CI parity checkout to Extenra `v3.7.0`.

## [4.5.0] - 2026-12-01

### Added
- Enabled host-bridge configuration backup listing and one-click last-good backup restore on Extenra `v3.5.0+` (Desktop and Remote Web), while preserving graceful degradation on earlier hosts.
- Added an **Open Host Bridge** shortcut button directly inside Remote Bridge disconnected notices and banners when supported by Extenra `v3.5.0+`.
- Adopted Extenra `v3.5.0` host capabilities with automatic fallbacks: plugin display-name/version metadata (`item.meta`), live remote bridge state subscriptions, HTTPS external OAuth launch (`openExternal`), native clipboard/file import-export helpers, rich Quick Panel server list items (`subtitle`, `badges`, `actions`, button tooltips), dynamic command labels, `hasSectionTarget` pre-check, managed lifecycle timers, `whenDomReady` startup deferral, and chained host secret redaction.

### Changed
- Updated pinned Extenra remote host library URL/SRI hash and CI parity checkout to Extenra `v3.5.0`.
- Upgraded OAuth sign-out confirmation dialogs to use danger-styled confirmation with clear detail text and switched inline settings detection to `surfaceMode`.

## [4.4.4] - 2026-12-01

### Changed
- Consolidated shared CAS configuration read/write handling, smart-paste preview assembly, standalone loopback read-route response handling, and paired English/Korean UI translation catalogs to reduce internal code duplication while preserving existing behavior.
- Rebuilt the deterministic renderer bundle and userscript artifacts with synchronized `v4.4.4` manifest metadata.

## [4.4.3] - 2026-12-01

### Security
- Expanded sensitive-value redaction across error messages, URLs, HTTP header snippets, JSON payloads, quoted bindings, raw bearer/JWT tokens, and nested or percent-encoded URLs.
- Normalized host bridge, OAuth, backup restore, and host refresh error codes so free-form failure details are always redacted before reaching the UI.
- Tightened server URL, OAuth URL, HTTP header, and local Stdio validation to reject invisible formatting and bidirectional (Bidi) Unicode control characters.
- Enforced strict streaming request-body size limits and disabled body buffering on read-only static routes in the standalone loopback reference server. Users on versions prior to `v4.4.3` are advised to upgrade.

### Documentation
- Rewrote `README.md` and `README.ko.md` and added a bilingual Diátaxis documentation suite under `docs/`.

## [4.4.2] - 2026-11-30

### Security
- Expanded sensitive-value masking across authentication error messages, status banners, toasts, and URL diagnostics so OAuth and credential parameters are consistently redacted.
- Hardened OAuth authorization URL handling to strictly validate and normalize URLs across host bridge, core service, and UI boundaries.
- Tightened server URL, HTTP header, and local Stdio configuration validation to reject non-printable control characters and unusual whitespace.
- Ensured environment-variable caution notices are consistently displayed in confirmation prompts across all Stdio server creation, plugin cloning, legacy import, and raw JSON save flows. Users on versions prior to `v4.4.2` are advised to upgrade.

## [4.4.1] - 2026-11-30

### Security
- Strengthened server URL and Stdio argument validation and normalized Smart Paste templates to enforce strict input safety.
- Hardened the remote userscript build pipeline with pinned release integrity verification (SRI) and strict build-time path and identifier checks.
- Hardened confirmation dialog error handling to default safely when host confirmation cannot be completed.
- Hardened standalone loopback server request parsing and session token handling in browser URLs.
- Expanded blocked hazardous environment variables, applied environment and header checks consistently across all transport types, and enriched Stdio confirmation previews during raw JSON and file imports.
- Hardened CI workflow permissions and dependency pinning. Users on versions prior to `v4.4.1` are advised to upgrade.

## [4.4.0] - 2026-11-30

### Added
- Added live MCP server authentication and runtime status badges (`Authenticated`, `Auth Required`, `Ready`, `Connecting…`, `Error`, `Disabled by Admin`, `Disabled`, with graceful `Configured` fallback on earlier hosts).
- Added interactive **Authenticate** and **Sign Out** OAuth workflows in both the full MCP Manager panel and Quick Panel for Extenra `v3.3.12+` (automatic browser redirect polling on Desktop and safe link + code entry on Remote Web / paste mode).

### Fixed
- Fixed standalone runtime inspection server name matching so live authentication states map accurately to configured MCP servers.

## [4.3.5] - 2026-11-30

### Added
- Integrated Extenra `v3.3.11+` immediate post-write host MCP server refresh so adding, editing, toggling, deleting, or restoring servers updates the host MCP Servers list without restarting Antigravity.
- Added transparent sync status banners, Quick Panel toasts, and an interactive **Retry Host Refresh** action when host synchronization fails.

### Changed
- Wired manual **Reload Config** actions to trigger host MCP server refresh when supported while maintaining backward compatibility on Extenra `v3.3.5`–`v3.3.10`.

## [4.3.4] - 2026-11-30

### Fixed
- Fixed a Quick Panel reload error and prevented false-positive success notifications when a reload fails after a prior successful load.
- Fixed mid-session Remote Host Bridge disconnect state transitions and initial language preference persistence.

### Changed
- Improved renderer bundling and test runner isolation so verification runs do not mutate tracked build outputs.
- Hardened static analysis checks and build hygiene across scripts and renderer modules.

## [4.3.3] - 2026-11-30

### Changed
- Updated minimum host compatibility to Extenra `v3.3.5` for stable Customizations header action rendering.
- Updated documentation and userscript build checks for repository and standalone loopback server clarity.

### Fixed
- Fixed workspace plugin identifier parsing for multi-segment workspace plugin entries so plugin names and display paths render accurately.

## [4.3.2] - 2026-11-27

### Changed
- Aligned with Extenra `v3.3.3+` unified host header language switching and dynamic title synchronization across Settings, Full Modal, and Quick Panel surfaces.
- Removed redundant in-plugin language toggles in favor of the single host-owned header language control.

## [4.3.1] - 2026-11-26

### Changed
- Updated minimum host compatibility to Extenra `v3.3.1` and adopted the declarative `segmented` control primitive in the Quick Panel.

### Fixed
- Fixed central host language synchronization so changing the global host language immediately updates all MCP Manager surfaces.

## [4.3.0] - 2026-11-26

### Added
- Added a host-managed **MCP Manager** header action in Customizations → MCP Servers via Extenra `v3.3.0+` section actions across Desktop and Remote Web.
- Added live global host language change synchronization.

## [4.2.0] - 2026-11-26

### Changed
- Aligned manifest schema, userscript packaging defaults, and Tier-3 UI design tokens and scrollbars with Extenra `v3.2.1`.

## [4.1.0] - 2026-11-26

### Added
- Integrated Extenra `v3.1.1+` unified Remote Host Bridge connectivity so Remote Web manages Desktop MCP servers live with automatic refresh on bridge connect/disconnect events and clear guidance when disconnected.

## [4.0.1] - 2026-11-26

### Changed
- Aligned inline Desktop Settings layout and default language detection with host locale on Extenra `v3.0.3+`.
- Scoped the bottom-right status item exclusively to Remote Web so Desktop uses the inline Settings page cleanly.

## [4.0.0] - 2026-11-26

### Changed
- **Breaking**: Migrated to `AddonManifest.v3` and `AddonContextV3` 3-Tier API-first architecture with minimal permissions (`ui`, `storage`, and scoped `configBridge`).
- Added capability-driven browser draft storage fallback for non-bridge environments.

### Removed
- Removed legacy v2 manual DOM mounting and host-specific placement code.

## [3.0.1] - 2026-11-24

### Fixed
- Fixed Customizations modal centering across wide and narrow viewports and hardened mutation serialization against concurrent double-click races.
- Fixed workspace plugin display path formatting.

## [3.0.0] - 2026-11-24

### Changed
- **Breaking**: Migrated to native Shadow DOM MCP Manager UI backed by the trusted Named-Scope Config Bridge with zero runtime npm dependencies.

### Removed
- Removed legacy `AUX_PANE` sidecar packaging and `app.asar` hooks.

## [2.1.0] - 2026-11-19

### Added
- Added standalone loopback HTTP server mode, native Settings sidebar integration, and built-in English / Korean (`EN | 한국어`) switching.

## [2.0.0] - 2026-11-19

### Added
- Clean-slate plugin architecture with vendor-independent configuration validation, secret masking, smart paste parsing, fail-closed CAS JSON editing, and write-jailed file storage.

### Removed
- Removed legacy v1.x binary patching and DOM scraping code.

[Unreleased]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v7.1.0...HEAD
[7.1.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v7.0.0...v7.1.0
[7.0.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v6.0.0...v7.0.0
[6.0.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v5.0.1...v6.0.0
[5.0.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v5.0.0...v5.0.1
[5.0.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.11.3...v5.0.0
[4.11.3]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.11.2...v4.11.3
[4.11.2]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.11.1...v4.11.2
[4.11.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.11.0...v4.11.1
[4.11.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.10.5...v4.11.0
[4.10.5]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.10.4...v4.10.5
[4.10.4]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.10.3...v4.10.4
[4.10.3]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.10.2...v4.10.3
[4.10.2]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.10.1...v4.10.2
[4.10.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.10.0...v4.10.1
[4.10.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.9.0...v4.10.0
[4.9.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.8.2...v4.9.0
[4.8.2]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.8.1...v4.8.2
[4.8.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.8.0...v4.8.1
[4.8.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.7.0...v4.8.0
[4.7.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.6.4...v4.7.0
[4.6.4]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.6.3...v4.6.4
[4.6.3]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.6.2...v4.6.3
[4.6.2]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.6.1...v4.6.2
[4.6.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.6.0...v4.6.1
[4.6.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.5.0...v4.6.0
[4.5.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.4.4...v4.5.0
[4.4.4]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.4.3...v4.4.4
[4.4.3]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.4.2...v4.4.3
[4.4.2]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.4.1...v4.4.2
[4.4.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.4.0...v4.4.1
[4.4.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.3.5...v4.4.0
[4.3.5]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.3.4...v4.3.5
[4.3.4]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.3.3...v4.3.4
[4.3.3]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.3.2...v4.3.3
[4.3.2]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.3.1...v4.3.2
[4.3.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.3.0...v4.3.1
[4.3.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.2.0...v4.3.0
[4.2.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.1.0...v4.2.0
[4.1.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.0.1...v4.1.0
[4.0.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.0.0...v4.0.1
[4.0.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v3.0.1...v4.0.0
[3.0.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v3.0.0...v3.0.1
[3.0.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v2.1.0...v3.0.0
[2.1.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/releases/tag/v2.0.0
