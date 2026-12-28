# OAuth & Live Host Sync Guide

**English** | [한국어](oauth-and-sync.ko.md) · [Documentation Index](../guide.md)

This guide shows how to authenticate or sign out of OAuth-protected MCP servers and how to verify or retry immediate host MCP server list refresh.

## Prerequisites

- **Desktop & Remote Host Bridge**: [Extenra](https://github.com/jaeseongs95/extenra) `v6.1.0+` (includes live host refresh, per-server `refresh-server` reload, live auth badges, and interactive OAuth)
- In offline Remote Web draft mode (or when a bridge omits scope actions), servers display the fallback `Configured` status while configuration writes still succeed.

## Check Live Server Status Badges

Open MCP Manager (Full Editor or Quick Panel) to inspect live runtime and authentication badges:

| Badge | Meaning |
| --- | --- |
| `Authenticated` / `Ready` | Server is authenticated and connected (shows available tool count when reported). |
| `Auth Required` | Server requires OAuth sign-in before tools become usable. |
| `Connecting…` | Host is establishing a connection to the MCP server. |
| `Error` | Runtime reported a connection or startup failure (sensitive tokens are redacted). |
| `Disabled` / `Disabled by Admin` | Server is disabled locally or by administrator policy. |
| `Configured` | Host does not report live runtime state (fallback when a host omits `get-states` or in offline draft mode). |

## Sign In with OAuth (Desktop & Remote Web)

1. Locate a server marked `Auth Required` in the Full Editor or Quick Panel.
2. Click **Authenticate**.
3. Complete sign-in according to the flow returned by the host:
   - **Redirect mode (Desktop default)**: The host opens the validated HTTPS authorization URL in your default browser and polls automatically until authentication completes.
   - **Paste / Remote Web mode**: MCP Manager displays a safe external link (`rel="noopener noreferrer"`) and a code entry field. Open the link, copy the authorization code, paste it into the input field, and click **Complete**.
4. Confirm the server badge updates to `Authenticated` or `Ready`.

## Sign Out of an OAuth Server

1. Locate an authenticated server and click **Sign Out**.
2. Confirm the prompt.
3. Confirm the server badge reverts to `Auth Required` (or `Configured` after refresh).

## Verify or Retry Immediate Host MCP Refresh

Whenever you add, edit, toggle, delete, import, or restore servers on Extenra `v6.1.0+`:

1. Check the status banner at the top of MCP Manager (or the Quick Panel toast):
   - **Synced**: `mcp_config.json` was saved and the host refreshed its MCP server list.
   - **Saved (host refresh failed)**: `mcp_config.json` was saved safely on disk, but the host refresh request failed.
2. If host refresh failed, click **Retry Host Refresh** in the banner (or click **Reload Config** to re-read and request a host refresh).

## Verification

1. After saving a server change or completing OAuth sign-in, click **Reload Config**.
2. Confirm the updated server list and authentication badge match the active Antigravity **Customizations → MCP Servers** view without restarting Antigravity.

## Troubleshooting

| Symptom / Error Code | Cause | Resolution |
| --- | --- | --- |
| `ERR_OAUTH_UNSUPPORTED` | Connected host omits OAuth scope actions or panel is in offline draft mode | Upgrade Extenra (`extenra --upgrade` to `v6.1.0+`) and pair Host Bridge on Remote Web. |
| `ERR_OAUTH_INVALID_URL` | Host returned a non-HTTPS or malformed authorization URL | Verify the MCP server's OAuth metadata configuration and retry. |
| `ERR_HOST_REFRESH_UNSUPPORTED` | Extenra host does not support immediate host refresh | Upgrade Extenra to `v6.1.0+` or restart Antigravity manually to reload `mcp_config.json`. |
| Redirect polling times out | Browser login was cancelled or did not finish within the polling window | Finish sign-in in the browser and click **Reload Config**, or click **Authenticate** again. |

For the full list of error codes and scope action names, see the [Errors & API Reference](../reference/errors-and-api.md).
