# Antigravity MCP Manager

**English** | [한국어](README.ko.md)

> Safe, vendor-independent visual manager for global MCP servers on Antigravity Desktop and Remote Web, built on the Extenra `AddonManifest.v3` API-First framework.

[![CI](https://img.shields.io/github/actions/workflow/status/jaeseongs95/antigravity-mcp-manager/ci.yml?branch=main&style=flat-square)](https://github.com/jaeseongs95/antigravity-mcp-manager/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/jaeseongs95/antigravity-mcp-manager?style=flat-square)](https://github.com/jaeseongs95/antigravity-mcp-manager/releases)
[![License](https://img.shields.io/github/license/jaeseongs95/antigravity-mcp-manager?style=flat-square)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen?style=flat-square)](package.json)

```mermaid
flowchart LR
  Desktop["Antigravity Desktop"] --> Host["Extenra AddonContextV3<br/>(3-Tier UI & Config Bridge)"]
  Remote["Antigravity Remote Web"] --> Host
  Host --> Core["Vendor-Independent Core<br/>(CAS · Validation · Redaction)"]
  Core --> GlobalCfg["~/.gemini/config/mcp_config.json<br/>(Single R/W Scope)"]
  Core --> ReadOnly["Plugin & Legacy Configs<br/>(Read-Only Scopes)"]
  Core --> Draft["Remote Browser Draft<br/>(ctx.storage Fallback)"]
```

## Features

- **Lossless Global CRUD with Optimistic Concurrency**: Add, edit, toggle, delete, and repair servers in `~/.gemini/config/mcp_config.json` with SHA-256 compare-and-swap (CAS), unknown-key preservation, and automatic backup recovery.
- **Live Authentication Status & Interactive OAuth**: Inspect per-server runtime and authentication badges (`Authenticated`, `Auth Required`, `Ready`, `Connecting…`, `Error`, `Disabled`) and run **Authenticate** or **Sign Out** flows directly from the full editor or Quick Panel (requires Extenra `v3.3.12+`).
- **Immediate Host MCP Sync & Per-Server Metadata Refresh**: Trigger host MCP server list refresh automatically after saving changes—and reload any individual global MCP server's tools, schemas, and auth state on demand via per-server **Refresh** buttons in the full editor and Quick Panel (uses Extenra `v3.10.0+` `refresh-server` with automatic fallback on `v3.9.3+`).
- **Declarative Smart Paste & Plugin Clone**: Paste JSON snippets or Streamable HTTP URLs to prefill server specs, inspect read-only plugin MCP inventories, clone plugin entries into global config while preserving secrets, or import legacy configs without mutating the source file.
- **Desktop & Remote Web Parity**: Mounts natively in Desktop (**Customizations → MCP Servers** header button and inline **Settings** page) and Remote Web (header button, bottom-right status item, Unified Remote Host Bridge, and offline `ctx.storage` drafts with JSON import/copy/download).
- **Zero Runtime Dependencies**: Pure ESM core and modular Extenra renderer bundle with strict least-privilege permissions and built-in English/Korean UI synced to the host locale switcher.

## Prerequisites

- **OS**: Windows, macOS, or Linux
- **Antigravity Desktop Host**: [Extenra](https://github.com/jaeseongs95/extenra) `v3.9.3+`
  - `v3.3.5+` ~ `v3.5.0+`: Base 3-Tier UI, Config Bridge CRUD, immediate host refresh, live OAuth sign-in/sign-out, backup restore, native clipboard/file I/O, and rich Quick Panel items
  - `v3.7.0+` ~ `v3.9.3+`: `AddonManifest.v3.update` metadata, trusted release archive (`tar.gz` + `SHA256SUMS.txt`) installation, in-app **Check Updates** (`ctx.updates`) with host approval, pending trust & host restart guidance, clickable toast actions, visibility-aware OAuth polling, atomic `ctx.storage.compareAndSet` with live quota & persistence mode badges, interactive backup history & selective restore, danger/code-block delete & restore confirmations, layered `Esc` handling (`pushEscapeHandler`), `Alt+Shift+M` shortcut, `createDisposableStore` lifecycle teardown, mobile-first Remote Web & workspace iframe (`antigravity.static.usercontent.goog`) support, Host Bridge auto-updating userscript delivery, conversation-view DOM observer isolation, and verified least-privilege isolation under the Extenra `v3.9.3` runtime
  - `v3.10.0+`: Targeted per-server MCP metadata reload (`antigravity:mcp-config` `refresh-server` scope action; older `v3.9.3+` hosts automatically fall back to full-scope `configBridge.refresh`)
- **Antigravity Remote Web**: Violentmonkey / Tampermonkey (Desktop) or Userscripts (iOS/iPadOS Safari), or the Extenra Host Bridge Auto-Update URL
- **Building from Source / Development**: Node.js `>= 22.0.0`

## Installation

### Antigravity Desktop (via Extenra)

1. Upgrade Extenra to `v3.9.3+`:

```bash
extenra --upgrade
```

2. Install directly from GitHub via Extenra (verifies immutable release archive and `SHA256SUMS.txt`), or place this repository at `~/.gemini/config/plugins/antigravity-mcp-manager/` (excluding `.git` and `node_modules`):

```bash
extenra --install-github https://github.com/jaeseongs95/antigravity-mcp-manager
```

3. Approve its SHA-256 trust pin (in Extenra Settings → Native Host Addons or via CLI) and verify host health:

```bash
extenra trust approve antigravity-mcp-manager
extenra --doctor
```

### Antigravity Remote Web (Userscript)

1. Install a userscript manager (Violentmonkey, Tampermonkey, or Safari Userscripts).
2. Install `antigravity-mcp-manager.user.js` from the [latest GitHub Release](https://github.com/jaeseongs95/antigravity-mcp-manager/releases/latest), or build it locally with `npm run build:userscript`.
3. Open `https://antigravity.google.com/` and pair once in **Addons → Host Bridge** to manage your live Desktop `mcp_config.json` (or work offline with browser drafts and export JSON).

For full OS-specific mirror commands and upgrade steps, see the [Installation Guide](docs/guides/installation.md).

## Quickstart

1. Confirm the addon is registered, trusted, and healthy:

```bash
extenra --doctor
```

Expected status check: `antigravity-mcp-manager` appears in active and approved addons with `healthy: true` and no unapproved trusted addons.

2. Launch Antigravity Desktop and open MCP Manager from either entry point:
   - **Customizations → MCP Servers** header button (**MCP Manager**)
   - **Settings → MCP Manager** inline page
3. Select **Smart Paste** or **Add Server**, paste an MCP server URL or JSON object, review the preview, and save.
4. For OAuth-protected servers on Extenra `v3.3.12+`, click **Authenticate** on the server card to complete sign-in.

For a complete step-by-step walkthrough, see the [Getting Started Tutorial](docs/tutorials/getting-started.md).

## Configuration

The plugin reads its least-privilege contract from [`addon-manifest.json`](addon-manifest.json) and requires no manual configuration file of its own. Build-time userscript options (such as custom `--host-lib-url` and `--host-lib-sha256` SRI pinning), permission scopes, UI command IDs, and environment variable guardrails are documented in the [Configuration Reference](docs/reference/configuration.md).

## Security Model

- **Least-Privilege Manifest**: Declares only `ui`, scoped `storage`, and explicit `configBridge.scopes`. Host `net`, `dom`, `events`, `secrets`, `services`, and `uiSlots` capabilities are omitted.
- **Canonical Write Boundary**: Only `~/.gemini/config/mcp_config.json` (`antigravity:mcp-config`) is writable; plugin and legacy configuration scopes are strictly read-only.
- **Secret Protection**: Environment variables, HTTP headers, embedded URL credentials, and OAuth parameters are masked across UI previews, error banners, and diagnostic logs, and preserved losslessly when editing unrelated fields.
- **Explicit Local Execution Confirmation**: Creating or importing local Stdio servers requires an explicit confirmation prompt displaying the command, arguments, environment variable keys, and caution notices.
- **Safe Rendering & Verified Distribution**: All UI surfaces construct DOM nodes programmatically without unsafe HTML or code-evaluation sinks, and Remote Web userscript builds enforce pinned release integrity verification (SRI).

For full architectural trust boundaries, see [Architecture & Trust Boundaries](docs/architecture/overview.md). To report a security vulnerability privately, follow the [Security Policy](SECURITY.md).

## Documentation

| Document | Description |
| --- | --- |
| [Documentation Index](docs/guide.md) | Complete map of tutorials, guides, references, and architecture docs |
| [Getting Started](docs/tutorials/getting-started.md) | End-to-end tutorial from installation to your first managed server |
| [Installation Guide](docs/guides/installation.md) | Desktop, Remote Web, Host Bridge pairing, and upgrade procedures |
| [OAuth & Live Sync Guide](docs/guides/oauth-and-sync.md) | Interactive OAuth sign-in/sign-out and post-write host refresh |
| [Operations & Recovery Guide](docs/guides/operations.md) | Backups, CAS conflicts, malformed JSON repair, plugin clone, and troubleshooting |
| [Configuration Reference](docs/reference/configuration.md) | Manifest permissions, scopes, transport schema, commands, and build flags |
| [Errors & API Reference](docs/reference/errors-and-api.md) | Core and Host Bridge error codes, scope actions, and standalone HTTP API |
| [Architecture & Trust Boundaries](docs/architecture/overview.md) | Layered architecture, 3-Tier UI design, and security invariants |
| [Security Policy](SECURITY.md) | Supported versions and private vulnerability reporting (CVD) |
| [Changelog](CHANGELOG.md) · [Releases](https://github.com/jaeseongs95/antigravity-mcp-manager/releases) | Version history and release artifacts |

## Development

```bash
git clone https://github.com/jaeseongs95/antigravity-mcp-manager.git
cd antigravity-mcp-manager
npm run build:renderer
npm run check:userscript
npm test
```

## License

Licensed under the MIT License. See [LICENSE](LICENSE).
