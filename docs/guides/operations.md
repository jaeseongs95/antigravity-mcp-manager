# Operations & Recovery Guide

**English** | [한국어](operations.ko.md) · [Documentation Index](../guide.md)

This guide covers day-to-day operational tasks: restoring backups, resolving optimistic concurrency (CAS) conflicts, repairing malformed JSON, cloning plugin servers, importing legacy configs, and troubleshooting common errors.

## Prerequisites

- Antigravity MCP Manager installed and active on Desktop or paired Remote Web

## Restore the Last Known-Good Backup

Every successful write maintains a private backup of the previous valid `mcp_config.json` outside the plugins directory.

1. Open **Settings → MCP Manager** or the Full Editor modal.
2. Click **Restore Backup**.
3. Confirm the restore prompt.
4. Confirm the server list reflects the restored state and the sync banner reports success.

## Resolve a `CONFLICT` (Stale SHA-256 CAS) Error

A `CONFLICT` error occurs when another tool or tab modified `~/.gemini/config/mcp_config.json` after MCP Manager loaded its snapshot. MCP Manager never overwrites newer on-disk changes.

1. Click **Reload Config** to fetch the latest on-disk content and SHA-256 digest.
2. Review any changes made externally.
3. Re-apply your edit and click **Save**.

## Repair `MALFORMED_JSON` on Disk

When `~/.gemini/config/mcp_config.json` contains a syntax error, MCP Manager enters fail-closed recovery mode and blocks structured edits so existing entries are never replaced with an empty object.

1. Read the reported parse error line/message in the recovery banner.
2. Open the **Raw JSON** view.
3. Fix the JSON syntax error (for example, trailing comma or unquoted key), or restore from backup via **Restore Backup**.
4. Click **Save Raw JSON**. If the repaired config introduces or modifies local Stdio servers, review and confirm the Stdio preview dialog.

## Clone a Read-Only Plugin MCP Server to Global Config

Plugin MCP configs (`antigravity:plugin-mcp-configs`) are strictly read-only. To customize a plugin-provided server safely:

1. Locate the server under **Plugin Servers (Read-Only)**.
2. Click **Clone to Global**.
3. Optionally enter a distinct global server name if a global entry with the same name already exists.
4. Review the Stdio confirmation preview (when cloning a local Stdio server) and confirm.
   - Masked secret values from the plugin config are preserved server-side during cloning without exposing them in the UI.

## Import a Legacy MCP Configuration

To migrate servers from `~/.gemini/antigravity/mcp_config.json` without modifying the legacy file:

1. Click **Import Legacy**.
2. Review the read-only preview of servers discovered in the legacy file (and any collision notices).
3. If the import contains local Stdio servers, inspect the command, arguments, environment variable keys, and caution notices in the confirmation prompt and confirm.

## Convert Legacy `/sse` Endpoints Safely

When pasting a legacy `/sse` URL in **Smart Paste**:

1. MCP Manager flags the URL as legacy SSE and offers an editable `mcp-remote` Stdio template preview using the canonical normalized URL.
2. Review the generated `command` and `args`, edit as needed, and confirm the Stdio execution prompt before saving.

## Verification

After any recovery, clone, or import operation:

1. Click **Reload Config** and confirm the server list parses cleanly with zero `MALFORMED_JSON` or `COLLISION` banners.
2. Verify all secret fields remain masked (`••••••••`) in the UI while server connections succeed.

## Troubleshooting

| Error Code | Cause | Resolution |
| --- | --- | --- |
| `MALFORMED_JSON` | Syntax error in `~/.gemini/config/mcp_config.json` | Repair in **Raw JSON** or use **Restore Backup**. |
| `CONFLICT` | File changed on disk since last load | Click **Reload Config** and re-apply changes. |
| `LOCK_BUSY` | Another write holds the advisory lock | Wait a few seconds and retry the save. |
| `VALIDATION_ERROR` | Blocked environment variable, control character, invalid URL, or prototype key | Inspect the validation message and adjust the field; see [Configuration Reference](../reference/configuration.md#blocked-and-caution-environment-variables). |
| `CONFIRMATION_REQUIRED` | Local Stdio server change requires explicit confirmation | Review command, arguments, env keys, and caution warnings, then confirm. |
| `WRITE_JAIL_VIOLATION` | Symlink/junction escape or write attempt outside `antigravity:mcp-config` | Ensure `~/.gemini/config/mcp_config.json` and its parent/backup directories are regular paths, not symlinks. |
| `COLLISION` | Server name already exists (including case-insensitive conflicts) | Choose a unique server name or edit the existing entry instead of creating a duplicate. |

For complete error and API specifications, see the [Errors & API Reference](../reference/errors-and-api.md).
