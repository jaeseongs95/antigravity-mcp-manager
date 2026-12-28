# Installation & Upgrade Guide

**English** | [한국어](installation.ko.md) · [Documentation Index](../guide.md)

This guide covers installing Antigravity MCP Manager on Antigravity Desktop and Remote Web, pairing the Unified Remote Host Bridge, and upgrading across versions.

## Prerequisites

- [Extenra](https://github.com/jaeseongs95/extenra) `v6.1.0+` (upgrade first via `extenra --upgrade`; required for Node.js 24 runtime parity, `AddonManifest.v4` multi-file modular renderer bundles, `AnalyzerPolicyV1` static verification, closed Shadow DOM overlay isolation, `ctx.files.exportText`, isolated in-place update staging, trusted GitHub installation/updates, mobile-first Remote Web & workspace iframe support, backup restore, per-server `refresh-server` & live refresh, and OAuth)
- For source builds: Node.js `>= 24.0.0`

## Install on Antigravity Desktop

1. Close Antigravity Desktop.
2. Mirror the repository files into `~/.gemini/config/plugins/antigravity-mcp-manager/` (excluding `.git`, `node_modules`, and `dist`):

   **macOS / Linux (`rsync`)**:
   ```bash
   rsync -a --delete --exclude .git --exclude node_modules --exclude dist ./ ~/.gemini/config/plugins/antigravity-mcp-manager/
   ```

   **Windows (PowerShell `robocopy`)**:
   ```powershell
   robocopy . "$HOME\.gemini\config\plugins\antigravity-mcp-manager" /MIR /XD .git node_modules dist
   ```

3. Validate, register, and approve the SHA-256 trust pin:
   ```bash
   extenra --validate ~/.gemini/config/plugins/antigravity-mcp-manager/addon-manifest.json
   extenra --register ~/.gemini/config/plugins/antigravity-mcp-manager/addon-manifest.json
   extenra trust approve antigravity-mcp-manager
   ```

### Verification (Desktop)

```bash
extenra --doctor
```

Confirm `antigravity-mcp-manager` is active and approved, `unapprovedTrustedAddons` is empty, and `healthy` is `true`.

## Install on Antigravity Remote Web

### Option A: Prebuilt GitHub Release Userscript

1. Install Violentmonkey or Tampermonkey (Desktop browser) or Userscripts (iOS/iPadOS Safari).
2. Download and install `antigravity-mcp-manager.user.js` from the [latest GitHub Release](https://github.com/jaeseongs95/antigravity-mcp-manager/releases/latest).
3. Verify the file checksum against `SHA256SUMS.txt` in the same release.
4. Open `https://antigravity.google.com/`.

### Option B: Build the Userscript locally

```bash
npm ci --ignore-scripts
npm run build:renderer
npm run build:userscript
npm run check:userscript
```

The deterministic outputs are written to `dist/userscript/antigravity-mcp-manager.user.js` and `dist/userscript/antigravity-mcp-manager.meta.js` with pinned SRI verification enabled by default. For custom `--host-lib-url` or `--host-lib-sha256` flags, see the [Configuration Reference](../reference/configuration.md#userscript-build-cli-options).

### Verification (Remote Web)

1. Open `https://antigravity.google.com/`.
2. Confirm the `MCP` statusbar button appears in the bottom-right corner and the **MCP Manager** button appears in **Customizations → MCP Servers**.
3. Open **Settings → MCP Manager** and confirm the panel loads without console errors.

## Pair Unified Remote Host Bridge

To edit your live Desktop `mcp_config.json` from Remote Web:

1. Ensure Antigravity Desktop is running with Extenra Host Bridge enabled.
2. On `https://antigravity.google.com/`, open **Addons → Host Bridge** and paste the pairing code (`ag-bridge-v1:...`).
3. Confirm MCP Manager automatically reloads via `ctx.env.onRemoteBridgeChange` and displays your live Desktop servers.

When the bridge is disconnected, MCP Manager switches cleanly to browser-local draft mode (`ctx.storage`) with **Import JSON**, **Copy JSON**, and **Download `mcp_config.json`** actions.

## Upgrade to a Newer Version

1. Upgrade Extenra first if the new release raises host capabilities:
   ```bash
   extenra --upgrade
   ```
2. Close Antigravity Desktop and update `~/.gemini/config/plugins/antigravity-mcp-manager/` with the new release files.
3. Re-approve the updated `bundle/renderer/` Merkle SHA-256 trust pin and verify health:
   ```bash
   extenra --validate ~/.gemini/config/plugins/antigravity-mcp-manager/addon-manifest.json
   extenra trust approve antigravity-mcp-manager
   extenra --doctor
   ```
4. On Remote Web, update the installed `antigravity-mcp-manager.user.js` in your userscript manager.

## Troubleshooting

| Symptom | Cause | Resolution |
| --- | --- | --- |
| Addon listed under `unapprovedTrustedAddons` | `bundle/renderer/` bundle digest changed after an update | Run `extenra trust approve antigravity-mcp-manager` and re-run `extenra --doctor`. |
| `ERR_REMOTE_HOST_NOT_CONNECTED` on Remote Web | Host Bridge is not paired or Desktop is offline | Pair in **Addons → Host Bridge** or edit offline drafts and export JSON. |
| Userscript build fails with SRI error | Custom `--host-lib-url` omitted `#sha256=` or mismatched hash | Provide `--host-lib-sha256 <64-hex>` or `--host-lib-file <path>`; see [Configuration Reference](../reference/configuration.md#userscript-build-cli-options). |
