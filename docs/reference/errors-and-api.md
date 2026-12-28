# Errors & API Reference

**English** | [한국어](errors-and-api.ko.md) · [Documentation Index](../guide.md)

This reference lists core domain error codes, Host Bridge and OAuth action error codes, Extenra scope actions, and the retained standalone loopback HTTP API routes.

## Core Domain Error Codes (`ERROR_CODES`)

| Code | Standalone HTTP | Retryable | Meaning |
| --- | :---: | :---: | --- |
| `VALIDATION_ERROR` | `400` | No | Server specification, URL, header, environment key, or JSON structure failed validation |
| `MALFORMED_JSON` | `400` | No | On-disk `mcp_config.json` cannot be parsed as valid JSON; structured mutations are blocked until repaired |
| `WRITE_JAIL_VIOLATION` | `403` | No | Target path, parent directory, or backup path escaped the canonical write boundary (or is read-only) |
| `NOT_FOUND` | `404` | No | Requested server entry or backup file does not exist |
| `CONFLICT` | `409` | Yes (after reload) | Provided `expectedSha256` does not match the current on-disk SHA-256 digest |
| `COLLISION` | `400` | No | Server name collides with an existing entry (case-insensitive) |
| `LOCK_BUSY` | `423` | Yes | Another writer holds the advisory file lock |
| `CONFIRMATION_REQUIRED` | `428` | Yes (with confirm) | Local Stdio server mutation requires explicit user confirmation with preview acknowledgement |
| `IO_ERROR` | `500` | Yes | Filesystem or host bridge I/O operation failed |
| `ERR_CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED` | `409` | No | Corrupted `mcp_config.json` detected; manual desktop recovery or backup restoration is required before structured writes |
| `ERR_REMOTE_HOST_NOT_CONNECTED` | `503` | Yes | Remote Web Host Bridge is not paired, offline, read-only, or transport unavailable |

## Host Bridge, Refresh & OAuth Error Codes

| Code | Category | Meaning |
| --- | --- | --- |
| `ERR_REMOTE_HOST_NOT_CONNECTED` | Remote Bridge | Remote Web Host Bridge is not paired, offline, read-only, or transport unavailable |
| `ERR_HOST_REFRESH_UNSUPPORTED` | Host Refresh | Extenra host does not support `configBridge.refresh` (older than `v3.3.11`) |
| `ERR_HOST_REFRESH_REQUEST_FAILED` | Host Refresh | Host MCP server refresh request failed |
| `ERR_INVALID_SERVER_NAME` | Validation | Target `serverName` is empty, exceeds length limits, contains control characters, or uses a forbidden key (mapped to `VALIDATION_ERROR`) |
| `ERR_CONFIG_ACTION_NOT_SUPPORTED` | Host Bridge | Connected host does not expose the requested scope action (triggers automatic fallback to `configBridge.refresh` for `refresh-server`) |
| `ERR_OAUTH_UNSUPPORTED` | OAuth | Extenra host does not support scope actions (`invokeAction`, older than `v3.3.12`) or offline draft mode |
| `ERR_OAUTH_INVALID_URL` | OAuth | Returned authorization URL failed strict canonical HTTPS validation |
| `ERR_OAUTH_START_FAILED` | OAuth | Host failed to initiate OAuth sign-in for the requested server |
| `ERR_OAUTH_COMPLETE_FAILED` | OAuth | Host failed to complete OAuth authorization with the submitted code |
| `ERR_OAUTH_DISCONNECT_FAILED` | OAuth | Host failed to sign out / revoke cached OAuth credentials for the server |
| `ERR_MISSING_ADDON_CONTEXT_V3` | Runtime | Addon initialized without a valid `AddonContextV3` object |
| `ERR_UNSUPPORTED_ADDON_API_VERSION:<v>` | Runtime | Host provided an unsupported `apiVersion` (expected `3`) |
| `ERR_UNSUPPORTED_NODE_VERSION` | Runtime / CLI | Local Node.js CLI scripts or standalone server launched on Node.js `< 24.0.0` |

## Extenra `configBridge` Scope Actions (`antigravity:mcp-config`)

Available on Extenra `v6.1.0+` through `ctx.configBridge.invokeAction('antigravity:mcp-config', action, payload)`:

| Action | Payload | Purpose |
| --- | --- | --- |
| `get-states` | `{}` | Fetches redacted per-server runtime and authentication states (never exposes raw secrets) |
| `start-oauth` | `{ serverName }` | Starts OAuth flow and returns redirect/paste metadata with validated canonical HTTPS `authUrl` |
| `complete-oauth` | `{ serverName, authorizationCode }` | Submits pasted authorization code to complete OAuth sign-in |
| `disconnect-oauth` | `{ serverName }` | Signs out and clears OAuth session state for the target server |
| `refresh-server` | `{ serverName }` | Triggers a non-shallow full metadata and tool-schema reload for a single MCP server (Extenra `v3.10.0+`; falls back to `configBridge.refresh` on older hosts) |

## Standalone Loopback HTTP Reference Adapter (`src/adapters/sidecar/http-app.mjs`)

Separate from the primary Extenra `AddonManifest.v4` plugin, the repository retains a zero-dependency Node loopback reference server (`127.0.0.1:0`) for local verification.

- **Method & Auth Policy**: Every `/api/*` endpoint accepts `POST` only (`GET` returns `405`), requires a per-session random bearer token (`401` on missing/mismatched token via constant-time comparison), enforces loopback `Host`/`Origin`/`Sec-Fetch-Site` checks (`403`), and caps request payloads at 1 MiB (`413`).
- **Response Headers**: Sets `Content-Security-Policy` (including `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, and `Referrer-Policy: no-referrer`.

| Route | Method | Request Body Fields | Purpose |
| --- | :---: | --- | --- |
| `/api/snapshot` | `POST` | `{ workspaceUris?, includeRawText? }` | Returns redacted global servers, plugin inventory, legacy preview, runtime status, and `sha256` |
| `/api/preview-paste` | `POST` | `{ rawInput }` | Parses Smart Paste input into declarative preview without saving |
| `/api/upsert` | `POST` | `{ name, spec, expectedSha256, confirmStdio?, originalName? }` | Creates or updates a global MCP server with CAS and Stdio gate |
| `/api/toggle-disabled` | `POST` | `{ name, disabled, expectedSha256 }` | Enables or disables a global MCP server |
| `/api/delete` | `POST` | `{ name, expectedSha256 }` | Deletes a global MCP server |
| `/api/clone-plugin` | `POST` | `{ pluginId?, pluginDir?, serverName, targetName?, workspaceUris?, expectedSha256, confirmStdio? }` | Clones a read-only plugin server into global config while preserving secrets |
| `/api/import-legacy` | `POST` | `{ serverName, targetName?, expectedSha256, confirmStdio? }` | Imports an entry from read-only legacy config |
| `/api/save-raw` | `POST` | `{ rawText, expectedSha256, confirmStdio? }` | Validates and writes raw JSON with CAS and Stdio confirmation preview |
| `/api/restore-backup` | `POST` | `{ expectedSha256 }` | Restores the last known-good backup with CAS |
