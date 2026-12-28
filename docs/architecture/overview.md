# Architecture & Trust Boundaries

**English** | [한국어](overview.ko.md) · [Documentation Index](../guide.md)

This document explains why Antigravity MCP Manager is structured around a vendor-independent core, Extenra's 3-Tier API-First UI model, and strict least-privilege trust boundaries.

## Context

Managing MCP server configurations touches sensitive credentials (API keys, OAuth tokens, HTTP headers) and local process execution (`stdio` commands). Directly scraping host DOM internals or writing arbitrary filesystem paths creates brittle UI breakage and broad attack surfaces. Antigravity MCP Manager enforces strict separation between pure domain rules, host-managed UI/storage adapters, and canonical persistence boundaries.

## Component Overview

```mermaid
flowchart TB
  subgraph Host["Extenra Host (Desktop & Remote Web)"]
    T1["Tier 1: Section Action · Settings Page · Status Item · Commands"]
    T2["Tier 2: Declarative Quick Panel (Drawer / Mobile Sheet)"]
    T3["Tier 3: Host Shadow DOM Canvas (NativeMcpPanel)"]
    CB["Named-Scope Config Bridge & Events"]
    ST["Scoped ctx.storage"]
  end

  subgraph Renderer["Renderer Adapters (bundle/renderer/**)"]
    Shell["mcp-v3-shell.mjs"]
    Runtime["host-runtime.mjs"]
    Panel["native-mcp-panel.mjs · native-panel-{i18n,dom,views}.mjs"]
    HStore["host-config-store.mjs"]
    DStore["storage-draft-config-store.mjs"]
  end

  subgraph Core["Vendor-Independent Pure ESM Core (src/core/**)"]
    Svc["McpManagerService"]
    Doc["document-engine.mjs (Lossless JSON + CAS)"]
    Val["validator.mjs (Schema · URL · Env · OAuth URL)"]
    Red["secret-redactor.mjs (Masking & Redaction)"]
    Parse["input-parser.mjs (Declarative Smart Paste)"]
    Col["collision-detector.mjs"]
  end

  T1 & T2 & T3 <--> Shell
  Shell --> Runtime
  Shell --> Panel
  Panel --> Svc
  Runtime --> HStore & DStore
  HStore <--> CB
  DStore <--> ST
  Svc --> Doc & Val & Red & Parse & Col
```

## Architectural Layers

1. **Pure Domain Core (`src/core/**`)**
   - Zero Node.js, DOM, Electron, browser storage, or host framework imports.
   - Owns all invariants: lossless JSON mutation, SHA-256 compare-and-swap (CAS), transport and environment validation, OAuth URL normalization, secret redaction, collision detection, and declarative Smart Paste parsing.
   - Interacts with persistence, runtime inspection, and OAuth only through abstract ports (`src/core/ports.mjs`).
2. **Extenra `AddonContextV3` Renderer Adapters (`src/adapters/antigravity/renderer/*.mjs`)**
   - Compiled deterministically into the multi-file CommonJS + JSON `AddonManifest.v4` bundle under `bundle/renderer/` (`index.js` entry, `core/*.js`, `renderer/*.js`, and frozen `renderer/native-panel-i18n.json`) with zero external runtime dependencies and exact domain-separated Merkle SHA-256 verification.
   - Branches cleanly on host capabilities (`ctx.env.capabilities.hasConfigBridge`, `ctx.env.surface`, `configBridge.refresh`, `configBridge.invokeAction`, `ctx.files.exportText`, `ctx.updates`) so one bundle runs across Antigravity Desktop (`v6.1.0+`) and Remote Web (paired or offline draft) while satisfying Extenra `AnalyzerPolicyV1` (`ag-addon check --policy 1`).
3. **3-Tier Host-Managed UI**
   - **Tier 1 (Zero-DOM Host Surfaces)**: Section action (`customizations.mcp-servers.header`), inline Settings Page, Remote-Web-only Status Item, Commands, and host-managed Toasts/Dialogs.
   - **Tier 2 (Declarative Panel)**: Host-rendered Quick Panel with in-place updates, host header `[ 한국어 | EN ]` switching, and automatic mobile bottom-sheet layout at `<= 640px`.
   - **Tier 3 (Host Shadow DOM Canvas)**: `NativeMcpPanel` mounted inside host-managed Shadow DOM using Extenra `--ag-*` semantic design tokens and programmatic DOM APIs only.
4. **Retained Standalone Reference Adapter (`src/adapters/antigravity/desktop-server.mjs`, `src/adapters/sidecar/http-app.mjs`, `src/adapters/fs-config-store.mjs`, `src/ui/*`)**
   - Separate from the shipped Extenra addon bundle; provides a zero-dependency Node loopback (`127.0.0.1:0`) reference implementation for write-jailed filesystem persistence and security regression verification.

## Trust Boundaries

- **Host Capability Boundary**: `addon-manifest.json` omits `net`, `dom`, `secrets`, `services`, and `uiSlots`. At runtime, the addon has no direct network stack or raw host DOM access and cannot modify files outside declared `configBridge` scopes.
- **Canonical Write Boundary**: Only `antigravity:mcp-config` (`~/.gemini/config/mcp_config.json`) grants `rw` access. Plugin configs and legacy configs are strictly `ro`; cloning or importing copies into the canonical global config only after validation and explicit confirmation.
- **Credential & Redaction Boundary**: Secret values (`env`, `headers`, URL credentials, OAuth tokens) are masked before entering UI trees, status banners, toasts, or error diagnostics. Structured edits restore untouched masked secrets server-side so secrets are neither leaked nor accidentally overwritten with placeholder bullets.
- **Local Process Execution Boundary**: The addon never spawns child processes (`child_process` is absent from runtime code). Persisting or importing local Stdio server definitions requires an explicit confirmation gate presenting command, arguments, environment keys, and caution notices.
- **Distribution Integrity Boundary**: Desktop relies on Extenra's SHA-256 trust pin (`extenra trust approve`); Remote Web userscript builds enforce pinned release integrity verification (SRI) on the `@require` host runtime.

## Design Trade-offs

- **No Direct DOM Injection**: Relying exclusively on Extenra `AddonContextV3` surfaces means some capabilities (such as live host refresh or OAuth actions) depend on minimum Extenra host versions, in exchange for graceful degradation and stability across Antigravity UI updates.
- **Fail-Closed Concurrency & Parsing**: Rejecting stale SHA-256 digests (`CONFLICT`) and blocking structured edits on `MALFORMED_JSON` requires an explicit reload or repair step, in exchange for guaranteeing zero silent config loss.
- **Related Decisions**:
  - [ADR-0001: Extenra AddonManifest.v3 3-Tier API-First UI & Least-Privilege Boundaries](decisions/0001-api-first-3tier-and-least-privilege.md)
  - [ADR-0002: Lossless CAS Persistence & SRI-Pinned Remote Userscript Distribution](decisions/0002-lossless-cas-and-sri-userscript.md)
  - [ADR-0003: Extenra v6.0.1 AddonManifest.v4 Multi-File Modular Renderer Bundle](decisions/0003-extenra-v6-modular-renderer-bundle.md)
  - [ADR-0004: Extenra v6.1.0 Interface Contracts, AnalyzerPolicyV1 & TestHarnessV1](decisions/0004-extenra-v610-interface-contracts.md)
