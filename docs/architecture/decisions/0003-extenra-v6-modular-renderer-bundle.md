# ADR-0003: Extenra v6.0.1 AddonManifest.v4 Multi-File Modular Renderer Bundle

- **Status**: Accepted
- **Date**: 2026-12-16
- **Related**: [ADR-0001](0001-api-first-3tier-and-least-privilege.md), [ADR-0002](0002-lossless-cas-and-sri-userscript.md)

## Context

Extenra `v6.0.0` / `v6.0.1` introduces a clean-break manifest contract (`AddonManifest.v4`, `schemaVersion: 4`) that replaces single-file `entry.rendererScript` bundles with multi-file modular CommonJS + JSON renderer bundles (`entry.rendererBundle: { rootDir, entryFile, format: "cjs" }`) verified by:

1. A domain-separated Merkle SHA-256 digest (`integrity.rendererBundleSha256`) covering all sorted module keys and file bytes inside `bundle/renderer/`.
2. Cross-module static sink verification (`@extenra/sdk` `ag-addon check` and `verifyRemoteBundleAst({ requireCanonicalWrapper: true })`), requiring closed literal DOM element creation, strict attribute allowlists, zero dynamic navigation sinks, and deterministic fixed-point convergence across module graphs.
3. Unified modular Remote Web Userscript packaging (`registerModules(__defineJs, __defineJson)` with full `GM_*` lexical parameter shadowing and pinned Extenra `v6.0.1` `@require` SRI).
4. Updated self-update integrity metadata (`liveRendererBundleSha256`) and tarball-contained modular bundle distribution (`bundle/renderer/**` inside `antigravity-mcp-manager-v<version>.tar.gz`).

## Decision

1. **Migrate `addon-manifest.json` to `AddonManifest.v4` (`schemaVersion: 4`, `minHostVersion: "6.0.1"`)**:
   - Replace `entry.rendererScript` (`bundle/addon-renderer.js`) with `entry.rendererBundle = { rootDir: "bundle/renderer", entryFile: "index.js", format: "cjs" }` and `integrity.rendererBundleSha256`.
   - Preserve minimal least-privilege permissions (`ui`, `storage`, `configBridge` only).
2. **Compile pure ESM source modules into deterministic CommonJS + JSON modules (`scripts/build-renderer.mjs`)**:
   - Emit 17 deterministic files under `bundle/renderer/` (`index.js`, `core/*.js`, `renderer/*.js`, and frozen `renderer/native-panel-i18n.json`) with zero external build dependencies.
   - Validate every generated module with a single batched non-executing `node --check` syntax pass (with per-module isolation fallback to pinpoint syntax errors) and enforce exact Merkle SHA-256 parity with `addon-manifest.json` via `npm run check:renderer`.
3. **Adopt closed literal DOM/attribute/diagnostic contracts**:
   - Extract static EN/KO strings into a deeply frozen JSON module (`native-panel-i18n.json`) so static data carries zero JS AST overhead.
   - Enforce closed literal allowlists for element creation, safe attribute writes, and official diagnostic error codes, and remove browser `window.open` fallback in favor of host `ctx.ui.openExternal` with user-visible failure notification.
4. **Align Userscript, Release Archive, and CI pipelines to Extenra `v6.0.1`**:
   - Emit canonical `registerModules(__defineJs, __defineJson)` Remote Web Userscripts pinned to Extenra `v6.0.1` `antigravity-remote-host.lib.js` SRI.
   - Package `bundle/renderer/**` inside the deterministic `.tar.gz` release archive and drop the removed standalone `addon-renderer.js` release asset.

## Consequences

- **Positive**: Clean module boundaries at runtime, zero cross-module static sink violations under Extenra `v6.0.1` (`ag-addon check` and `verifyRemoteBundleAst`), exact Merkle SHA-256 trust pinning, and native `createTestHost().mountPluginDir()` parity across Desktop and Remote Web.
- **Trade-off**: Hosts running Extenra `< 6.0.1` are explicitly rejected fail-closed (`ERR_INCOMPATIBLE_HOST_VERSION`) and must upgrade to Extenra `v6.0.1+` before installing `v7.0.0`.
