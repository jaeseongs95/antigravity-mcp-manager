# ADR-0004: Extenra `v6.1.0` Interface Contracts, `AnalyzerPolicyV1`, and `TestHarnessV1`

[ADR Index](README.md) · [Architecture Overview](../overview.md) · [Documentation Index](../../guide.md)

- **Status**: Accepted
- **Date**: 2026-12-28
- **Related**: [ADR-0003](0003-extenra-v6-modular-renderer-bundle.md)

## Context

Extenra `v6.1.0` formalizes three public interface contracts between the host framework and addons:

1. **`AnalyzerPolicyV1` (`ag-addon check --policy 1 --format json`)**: Enforces strict static sink and cross-module dataflow guarantees across modular `AddonManifest.v4` bundles, including blocking raw `Blob`/`URL.createObjectURL` download sinks (`EXA-BLOB-001`), computed property lookups on non-null-prototype objects (`EXA-LIMIT-FOLD-001`), and analyzer precision overflows caused by monolithic closures or callback-aggregating DOM helpers (`EXA-LIMIT-CALL-001`).
2. **Closed Shadow DOM Overlay Isolation**: Non-canvas overlays (such as Tier-2 Quick Panels) and host chrome shells encapsulate their DOM inside closed Shadow Roots and reject unauthenticated direct kernel inspection calls.
3. **`TestHarnessV1` (`@extenra/sdk/test-host` & `packages/sdk/dist/test-harness-browser.js`)**: Replaces direct DOM/ShadowRoot/kernel probing in automated Node SDK and Chromium CDP E2E tests with a stable, read-only DTO snapshot and viewport-box interaction contract (`getOverlays`, `getOverlayNode`, `triggerOverlayNode`, `getOverlayCanvas`, `getToasts`, `getDialogs`, `respondDialog`, `getTargetViewportBox`, `getErrors`, `getMountedArtifactSummary`, `disposePlugin`).

## Decision

1. **Raise `compatibility.minHostVersion` to `"6.1.0"` and release line to `v7.1.0`**:
   - Align `package.json`, `package-lock.json`, `plugin.json`, `addon-manifest.json`, `host-runtime.mjs` fallback metadata, CI workflow Extenra pin, and Userscript `@require` SRI pin to Extenra `v6.1.0`.
2. **Decompose `native-mcp-panel.mjs` into cohesive SOLID modules and enforce `AnalyzerPolicyV1` clean compliance (`0` diagnostics)**:
   - Split the monolithic Tier-3 panel into `native-panel-i18n.mjs`, `native-panel-dom.mjs`, `native-panel-views.mjs`, and `native-mcp-panel.mjs` (20 modular bundle files total).
   - Replace the legacy `Blob`/`URL.createObjectURL` JSON download fallback with Extenra's host-mediated `ctx.files.exportText({ filename: 'mcp_config.json', content, mimeType: 'application/json' })`.
   - Use `Map` / `Object.fromEntries` for dynamic key lookups and updates in core and renderer adapters, attach event listeners directly via `.addEventListener(...)` rather than aggregating closures through a shared helper, and pass immutable view snapshots + explicit language codes into stateless view renderers.
3. **Migrate all SDK parity and Chromium CDP E2E tests to `TestHarnessV1`**:
   - Remove direct `[data-addon-host-*]` DOM queries, `.shadowRoot` traversal on host-owned chrome, and direct `kernel.*` calls from tests.
   - Use `createTestHost()` `TestHarnessV1` APIs in Node SDK tests and `window.ExtenraTestHarness.createKernelTestHarness(kernel, hostToken)` (`getTargetViewportBox` + real CDP input events) in Chromium E2E tests.

## Consequences

- **Positive**:
  - `ag-addon check --policy 1 --format json` passes with `ok: true`, `diagnostics: []`, and `errors: []` in CI and local builds.
  - Tests are decoupled from Extenra internal DOM markup and closed Shadow DOM implementation details, reducing flakiness across host updates.
  - Smaller, focused renderer modules improve readability, unit testability, and static analysis precision.
- **Trade-offs**:
  - Hosts older than Extenra `v6.1.0` are rejected at manifest validation (`minHostVersion: "6.1.0"`).
  - Remote Web draft export relies on `ctx.files.exportText` rather than raw browser `Blob` object URLs.
