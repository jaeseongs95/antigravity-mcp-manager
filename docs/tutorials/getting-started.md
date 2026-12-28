# Getting Started with Antigravity MCP Manager

**English** | [한국어](getting-started.ko.md) · [Documentation Index](../guide.md)

In this tutorial, you install Antigravity MCP Manager on Antigravity Desktop, approve its trust pin in Extenra, add your first MCP server using Smart Paste, and verify that the configuration is saved.

## Prerequisites

- Antigravity Desktop installed on Windows, macOS, or Linux
- [Extenra](https://github.com/jaeseongs95/extenra) `v6.1.0+` (requires Node.js `>= 24.0.0`; enables `AddonManifest.v4` modular bundles, `AnalyzerPolicyV1` static verification, closed Shadow DOM overlay isolation, `ctx.files.exportText`, isolated plugin updates, trusted updates, per-server refresh, mobile-first Remote Web, backup restore, OAuth, and immediate host refresh)
- Git installed to clone the repository

## Step 1: Clone and place the addon

Close Antigravity Desktop, then clone the repository into your Extenra plugins directory:

```bash
git clone https://github.com/jaeseongs95/antigravity-mcp-manager.git ~/.gemini/config/plugins/antigravity-mcp-manager
```

## Step 2: Validate, register, and approve trust

Run the Extenra CLI commands in order:

```bash
extenra --validate ~/.gemini/config/plugins/antigravity-mcp-manager/addon-manifest.json
extenra --register ~/.gemini/config/plugins/antigravity-mcp-manager/addon-manifest.json
extenra trust approve antigravity-mcp-manager
```

## Step 3: Verify host health

Run the Extenra diagnostic check:

```bash
extenra --doctor
```

Expected result:
- `antigravity-mcp-manager` appears in active addons.
- `approvedCount` includes `antigravity-mcp-manager` and `unapprovedTrustedAddons` is empty.
- `healthy` is `true`.

## Step 4: Open MCP Manager in Antigravity Desktop

1. Start Antigravity Desktop.
2. Open **Customizations → MCP Servers** and click **MCP Manager** in the section header (or open **Settings → MCP Manager**).
3. If needed, switch between English and Korean using the `[ 한국어 | EN ]` toggle in the host header.

## Step 5: Add your first Streamable HTTP MCP server

1. Click **Smart Paste**.
2. Paste an HTTPS MCP server endpoint URL (for example, `https://mcp.example.invalid/mcp`) and click **Parse**.
3. Review the generated server name and URL in the form, then click **Save**.

## Step 6: Verify the saved configuration

1. Confirm the new server card appears under **Global Servers** with an active badge.
2. Confirm the sync banner reports that the host MCP server list refreshed automatically.
3. Click the server toggle once to disable it, then toggle it back on to verify live updates.

## Next steps

- Configure Remote Web access in the [Installation & Upgrade Guide](../guides/installation.md).
- Connect OAuth-protected servers in the [OAuth & Live Host Sync Guide](../guides/oauth-and-sync.md).
- Inspect all manifest scopes, transport rules, and build options in the [Configuration Reference](../reference/configuration.md).
