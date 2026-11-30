# ADR-0001: Extenra AddonManifest.v3 3-Tier API-First UI & Least-Privilege Boundaries

- **Status**: Accepted
- **Date**: 2026-11-24

## Context

Antigravity MCP Manager must operate on both Antigravity Desktop and Antigravity Remote Web without breaking across host UI updates or requiring broad host privileges (such as raw DOM mutation, arbitrary network access, or unrestricted filesystem writes). Earlier sidecar and direct-DOM approaches increased maintenance cost and expanded the privilege boundary.

## Considered Options

1. **Extenra `AddonManifest.v3` + `AddonContextV3` 3-Tier API-First UI (Minimal ISP Permissions)** — Register exclusively through host-managed Tier 1/2/3 surfaces, persist via named `configBridge` scopes (with `ctx.storage` draft fallback), and omit `net`, `dom`, `secrets`, `services`, and `uiSlots`.
2. **Direct DOM Injection + Dedicated Local Sidecar Daemon** — Inject custom buttons directly into host DOM trees and communicate with a background HTTP server.
3. **Host-Specific Separate Codebases** — Maintain independent Electron Desktop and Browser Remote Web implementations.

## Decision Outcome

Chosen option: **Option 1 (Extenra `AddonManifest.v3` 3-Tier API-First UI with Minimal Permissions)**, because it eliminates brittle host DOM scraping, enforces least privilege at the manifest boundary, and allows one vendor-independent ESM core plus renderer bundle to serve both Desktop and Remote Web with deterministic testing via `@extenra/sdk`.

## Consequences

- **Positive**:
  - Zero runtime dependencies and zero raw host DOM/network permissions (`ctx.net === undefined`, `ctx.dom === undefined`).
  - Unified host header `[ 한국어 | EN ]` locale switching, consistent `--ag-*` theming, and automatic mobile sheet adaptation.
  - Graceful feature detection across Extenra `v3.3.5+` (base CRUD), `v3.3.11+` (live host refresh), and `v3.3.12+` (live auth states & OAuth).
- **Negative / Trade-offs**:
  - Advanced host capabilities (immediate MCP list refresh and interactive OAuth) require users to upgrade Extenra to `v3.3.11+` / `v3.3.12+`.
  - Desktop updates require re-running `extenra trust approve antigravity-mcp-manager` whenever `bundle/addon-renderer.js` changes.
