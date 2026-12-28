/**
 * Host Named-Scope Config Bridge Store Adapter (`src/adapters/antigravity/renderer/host-config-store.mjs`).
 *
 * SOLID Boundaries:
 * - SRP: Translates Extenra (`extenra`, v6.0.0+) `AddonContextV3` Named-Scope Config Bridge
 *   (`ctx.env.capabilities.hasConfigBridge`, `ctx.configBridge.scopes`, `ctx.configBridge.read`,
 *   `ctx.configBridge.write`) into the vendor-independent `ConfigStorePort` contract consumed by
 *   `src/core/manager-service.mjs`.
 * - DIP: `McpManagerService` and `native-mcp-panel.mjs` depend solely on `ConfigStorePort`,
 *   never directly on Electron IPC or host-specific bridge methods.
 */

import { ERROR_CODES, FORBIDDEN_OBJECT_KEYS, MCP_SERVER_STATUS } from '../../../core/model.mjs';
import { classifyDiagnostic, isAllowlistedDiagnosticCode, redactErrorMessage } from '../../../core/secret-redactor.mjs';
import { isSafeOAuthUrl, normalizeSafeOAuthUrl } from '../../../core/validator.mjs';

export { isSafeOAuthUrl, normalizeSafeOAuthUrl };

export const HOST_CONFIG_SCOPES = Object.freeze({
  GLOBAL_MCP: 'antigravity:mcp-config',
  PLUGIN_MCP: 'antigravity:plugin-mcp-configs',
  LEGACY_MCP: 'antigravity:mcp-config-legacy',
});

export const HOST_MCP_ACTIONS = Object.freeze({
  GET_STATES: 'get-states',
  START_OAUTH: 'start-oauth',
  COMPLETE_OAUTH: 'complete-oauth',
  DISCONNECT_OAUTH: 'disconnect-oauth',
  REFRESH_SERVER: 'refresh-server',
});

export const REMOTE_HOST_NOT_CONNECTED_CODE = ERROR_CODES.REMOTE_HOST_NOT_CONNECTED;
export const CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED_CODE = ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED;

const REMOTE_BRIDGE_DISCONNECTED_REASONS = Object.freeze([
  ERROR_CODES.REMOTE_HOST_NOT_CONNECTED,
  'ERR_REMOTE_CONFIG_BRIDGE_OFFLINE',
  'ERR_REMOTE_CONFIG_BRIDGE_READ_ONLY',
  'ERR_REMOTE_TRANSPORT_UNAVAILABLE',
]);

/**
 * Returns `true` when an error or reason code indicates the Remote Web Host Bridge is disconnected.
 *
 * @param {unknown} reasonOrError
 * @returns {boolean}
 */
export function isRemoteBridgeDisconnectedReason(reasonOrError) {
  if (!reasonOrError) return false;
  const code = typeof reasonOrError === 'object' ? String(reasonOrError.code || '') : '';
  const msg = typeof reasonOrError === 'object' ? String(reasonOrError.message || reasonOrError.reason || '') : String(reasonOrError);
  const haystack = `${code} ${msg}`;
  return REMOTE_BRIDGE_DISCONNECTED_REASONS.some((token) => haystack.includes(token));
}

function createRemoteDisconnectedError(rawReason) {
  const isErrObj = rawReason instanceof Error;
  const msg = isErrObj
    ? String(rawReason.message || REMOTE_HOST_NOT_CONNECTED_CODE)
    : String(rawReason || REMOTE_HOST_NOT_CONNECTED_CODE);
  const err = isErrObj ? new Error(msg, { cause: rawReason }) : new Error(msg);
  err.code = REMOTE_HOST_NOT_CONNECTED_CODE;
  return err;
}

const DEFAULT_DISPLAY_PATHS = Object.freeze({
  [HOST_CONFIG_SCOPES.GLOBAL_MCP]: '~/.gemini/config/mcp_config.json',
  [HOST_CONFIG_SCOPES.LEGACY_MCP]: '~/.gemini/antigravity/mcp_config.json',
});

function resolveSnapshotRawText(res) {
  if (typeof res?.rawText === 'string') return res.rawText;
  if (res?.status === 'ok' && res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
    return `${JSON.stringify(res.data, null, 2)}\n`;
  }
  return null;
}

function findDeclaredScope(configBridge, scopeId) {
  if (!Array.isArray(configBridge?.scopes)) return null;
  return configBridge.scopes.find((s) => s && s.scopeId === scopeId) || null;
}

function hasDeclaredScope(configBridge, scopeId, requiredAccess = null) {
  if (!Array.isArray(configBridge?.scopes)) return true;
  const entry = findDeclaredScope(configBridge, scopeId);
  if (!entry) return false;
  if (requiredAccess === 'rw') return entry.access === 'rw';
  if (requiredAccess === 'ro') return entry.access === 'ro' || entry.access === 'rw';
  return true;
}

function resolveScopeDisplayPath(configBridge, scopeId, res = null) {
  if (typeof res?.displayPath === 'string' && res.displayPath.trim()) {
    return res.displayPath.trim();
  }
  const entry = findDeclaredScope(configBridge, scopeId);
  if (typeof entry?.displayPath === 'string' && entry.displayPath.trim()) {
    return entry.displayPath.trim();
  }
  return DEFAULT_DISPLAY_PATHS[scopeId] || '';
}

function scopeSupportsAction(configBridge, scopeId, actionId) {
  const entry = findDeclaredScope(configBridge, scopeId);
  if (Array.isArray(entry?.actions)) {
    return entry.actions.includes(actionId);
  }
  return true;
}

function mapHostBridgeReasonToErrorCode(reason, fallbackCode = ERROR_CODES.IO_ERROR) {
  const code = String(reason || '').trim();
  if (!code) return fallbackCode;
  if (isRemoteBridgeDisconnectedReason(code)) {
    return REMOTE_HOST_NOT_CONNECTED_CODE;
  }
  if (code === ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED) {
    return ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED;
  }
  if (code === 'ERR_CONFIG_CAS_CONFLICT' || code === ERROR_CODES.CONFLICT) {
    return ERROR_CODES.CONFLICT;
  }
  if (code === 'ERR_CONFIG_LOCK_BUSY' || code === ERROR_CODES.LOCK_BUSY) {
    return ERROR_CODES.LOCK_BUSY;
  }
  if (code === 'ERR_CONFIG_NO_BACKUPS_AVAILABLE' || code === 'ERR_CONFIG_BACKUP_NOT_FOUND') {
    return ERROR_CODES.NOT_FOUND;
  }
  if (
    code === 'ERR_CONFIG_INVALID_JSON' ||
    code === 'ERR_CONFIG_MUST_BE_OBJECT' ||
    code === 'ERR_CONFIG_UNSAFE_PROTO_KEY' ||
    code === 'ERR_CONFIG_FILE_TOO_LARGE' ||
    code === 'ERR_INVALID_EXPECTED_SHA256' ||
    code === 'ERR_INVALID_CONFIG_SCOPE_ID' ||
    code === 'ERR_INVALID_SERVER_NAME'
  ) {
    return ERROR_CODES.VALIDATION_ERROR;
  }
  if (
    code === 'ERR_CONFIG_SYMLINK_FORBIDDEN' ||
    code === 'ERR_CONFIG_ANCESTOR_SYMLINK_FORBIDDEN' ||
    code === 'ERR_CONFIG_BACKUP_SYMLINK_FORBIDDEN' ||
    code === 'ERR_CONFIG_RESERVED_PATH' ||
    code === 'ERR_CONFIG_SCOPE_READ_ONLY' ||
    code.startsWith('ERR_CONFIG_SCOPE_READ_ONLY:')
  ) {
    return ERROR_CODES.WRITE_JAIL_VIOLATION;
  }
  return isAllowlistedDiagnosticCode(code) ? code : fallbackCode;
}

/**
 * Resolves the writable `AddonContextV3` `configBridge` object when global MCP scope access is granted.
 *
 * @param {Record<string, unknown> | null | undefined} ctx
 * @returns {Record<string, unknown> | null}
 */
export function resolveHostConfigBridge(ctx) {
  if (!ctx || typeof ctx !== 'object') return null;
  if (ctx.env?.capabilities?.hasConfigBridge !== true) return null;
  const bridge = ctx.configBridge;
  if (!bridge || typeof bridge !== 'object') return null;
  if (typeof bridge.read !== 'function' || typeof bridge.write !== 'function') {
    return null;
  }
  if (!hasDeclaredScope(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP, 'rw')) {
    return null;
  }
  return bridge;
}

/**
 * Creates a `ConfigStorePort` backed by Extenra `AddonContextV3` Named-Scope Config Bridge.
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Readonly<import('../../../core/ports.mjs').ConfigStorePort>}
 */
export function createHostBridgeConfigStore(ctx) {
  const bridge = resolveHostConfigBridge(ctx);
  if (!bridge) {
    throw new TypeError(
      'Host Config Bridge requires ctx.env.capabilities.hasConfigBridge === true, ctx.configBridge.read/write(), and rw access to antigravity:mcp-config'
    );
  }

  async function readGlobalConfig() {
    const res = await bridge.read(HOST_CONFIG_SCOPES.GLOBAL_MCP);
    if (!res || typeof res !== 'object') {
      throw new Error('Host Config Bridge returned an invalid response for global MCP config.');
    }
    if (res.status === 'missing') {
      return {
        exists: false,
        rawText: '',
        sha256: null,
        displayPath: resolveScopeDisplayPath(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP, res),
      };
    }
    if (res.reason === ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED || res.code === ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED) {
      const err = new Error(ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED);
      err.code = ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED;
      throw err;
    }
    if (res.status === 'unavailable' || isRemoteBridgeDisconnectedReason(res.reason)) {
      throw createRemoteDisconnectedError(res.reason);
    }
    if (res.ok === false || res.status === 'error') {
      const reason = String(res.reason || 'ERR_CONFIG_READ_FAILED');
      const err = new Error(reason);
      err.code = mapHostBridgeReasonToErrorCode(reason, ERROR_CODES.IO_ERROR);
      throw err;
    }
    const displayPath = resolveScopeDisplayPath(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP, res);
    const rawText = resolveSnapshotRawText(res);
    if (rawText === null) {
      throw new Error(String(res.reason || 'ERR_CONFIG_EMPTY_PAYLOAD'));
    }
    return {
      exists: true,
      rawText,
      sha256: typeof res.sha256 === 'string' && res.sha256.trim() ? res.sha256.trim() : null,
      displayPath,
    };
  }

  async function writeGlobalConfig({ rawText, expectedSha256 }) {
    try {
      const res = await bridge.write(
        HOST_CONFIG_SCOPES.GLOBAL_MCP,
        String(rawText ?? ''),
        { expectedSha256: expectedSha256 ?? null }
      );
      if (!res || typeof res !== 'object') {
        return {
          ok: false,
          code: ERROR_CODES.IO_ERROR,
          error: 'Host Config Bridge returned an invalid write response.',
          actualSha256: null,
        };
      }
      if (!res.ok) {
        const rawReason = String(res.reason || 'Failed to write mcp_config.json via Host Config Bridge.').trim();
        return {
          ok: false,
          code: mapHostBridgeReasonToErrorCode(rawReason),
          error: redactErrorMessage(rawReason),
          actualSha256: typeof res.currentSha256 === 'string' ? res.currentSha256 : null,
        };
      }
      return {
        ok: true,
        sha256: typeof res.currentSha256 === 'string' ? res.currentSha256 : null,
        backupFileName: typeof res.backupFileName === 'string' ? res.backupFileName : null,
        ...normalizeHostRefreshFields(res),
      };
    } catch (err) {
      const rawReason = String(err?.code || err?.message || '').trim();
      return {
        ok: false,
        code: mapHostBridgeReasonToErrorCode(rawReason),
        error: rawReason ? redactErrorMessage(rawReason) : 'Host Config Bridge write failed.',
        actualSha256: null,
      };
    }
  }

  async function readPluginConfigs() {
    if (!hasDeclaredScope(bridge, HOST_CONFIG_SCOPES.PLUGIN_MCP, 'ro')) {
      return [];
    }
    const res = await bridge.read(HOST_CONFIG_SCOPES.PLUGIN_MCP);
    if (!res || typeof res !== 'object') {
      throw new Error('Host Config Bridge returned an invalid response for plugin MCP configs.');
    }
    if (res.status === 'missing') {
      return [];
    }
    if (res.status === 'unavailable' || isRemoteBridgeDisconnectedReason(res.reason)) {
      throw createRemoteDisconnectedError(res.reason);
    }
    if (res.ok === false || res.status === 'error') {
      throw new Error(String(res.reason || 'ERR_CONFIG_PLUGIN_READ_FAILED'));
    }
    const rawItems = Array.isArray(res.items) ? res.items : [];
    return rawItems
      .map((item) => {
        if (!item || typeof item !== 'object' || item.status !== 'ok') return null;
        const rawText = resolveSnapshotRawText(item);
        if (rawText === null) return null;
        const rawId = String(item.pluginId || '').trim();
        if (!rawId) return null;
        const colonIdx = rawId.indexOf(':');
        const lastColonIdx = rawId.lastIndexOf(':');
        const pluginScope = rawId.startsWith('workspace:') ? 'workspace' : 'global';
        const pluginDir = lastColonIdx >= 0 ? rawId.slice(lastColonIdx + 1).trim() : rawId;
        if (!pluginDir) return null;
        const pluginId = colonIdx >= 0 ? rawId : `${pluginScope}:${pluginDir}`;
        const metaObj =
          (item.meta && typeof item.meta === 'object' ? item.meta : null) ||
          (item.pluginMeta && typeof item.pluginMeta === 'object' ? item.pluginMeta : null);
        const pluginName =
          (typeof metaObj?.displayName === 'string' && metaObj.displayName.trim()) || pluginDir;
        const pluginVersion =
          typeof metaObj?.version === 'string' && metaObj.version.trim() ? metaObj.version.trim() : null;
        const itemDisplayPath =
          (typeof item.displayPath === 'string' && item.displayPath.trim()) ||
          (pluginScope === 'workspace'
            ? `<workspace>/.agents/plugins/${pluginDir}/mcp_config.json`
            : `~/.gemini/config/plugins/${pluginDir}/mcp_config.json`);
        return {
          pluginId,
          pluginScope,
          pluginName,
          ...(pluginVersion ? { pluginVersion } : {}),
          pluginDir,
          rawText,
          displayPath: itemDisplayPath,
        };
      })
      .filter(Boolean);
  }

  async function readLegacyConfig() {
    if (!hasDeclaredScope(bridge, HOST_CONFIG_SCOPES.LEGACY_MCP, 'ro')) {
      return { exists: false, rawText: '', displayPath: '' };
    }
    try {
      const res = await bridge.read(HOST_CONFIG_SCOPES.LEGACY_MCP);
      if (
        res &&
        typeof res === 'object' &&
        (res.status === 'unavailable' ||
          isRemoteBridgeDisconnectedReason(res.reason || res.error || res.diagnostic?.code || ''))
      ) {
        throw createRemoteDisconnectedError(res.reason || res.diagnostic?.code || 'ERR_REMOTE_HOST_NOT_CONNECTED');
      }
      if (!res || typeof res !== 'object' || res.ok === false || res.status === 'missing' || res.status === 'error') {
        return { exists: false, rawText: '', displayPath: '' };
      }
      const rawText = resolveSnapshotRawText(res);
      if (rawText === null) {
        return { exists: false, rawText: '', displayPath: '' };
      }
      return {
        exists: true,
        rawText,
        displayPath: resolveScopeDisplayPath(bridge, HOST_CONFIG_SCOPES.LEGACY_MCP, res),
      };
    } catch (err) {
      if (isRemoteBridgeDisconnectedReason(err)) {
        throw err?.code === ERROR_CODES.REMOTE_HOST_NOT_CONNECTED ? err : createRemoteDisconnectedError(err);
      }
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn('[antigravity-mcp-manager] legacy config read fallback:', err?.code || 'ERR_LEGACY_READ_FAILED');
      }
      return { exists: false, rawText: '', displayPath: '' };
    }
  }

  function supportsHostRefresh() {
    if (typeof bridge.refresh !== 'function') return false;
    const entry = findDeclaredScope(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP);
    return entry?.supportsRefresh !== false;
  }

  function canInvokeServerRefreshAction() {
    return (
      typeof bridge.invokeAction === 'function' &&
      scopeSupportsAction(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP, HOST_MCP_ACTIONS.REFRESH_SERVER)
    );
  }

  function supportsServerRefresh() {
    return canInvokeServerRefreshAction() || supportsHostRefresh();
  }

  function normalizeRefreshOutcome(res, fallbackMsg, extra = {}) {
    if (!res || typeof res !== 'object') {
      return {
        ok: false,
        supported: true,
        hostRefreshed: false,
        hostRefreshReason: 'ERR_HOST_REFRESH_REQUEST_FAILED',
        code: ERROR_CODES.IO_ERROR,
        error: 'Host Config Bridge returned an invalid refresh response.',
        ...extra,
      };
    }
    const hostRefreshDiagnostic = normalizeDiagnosticObject(res.hostRefreshDiagnostic);
    const rawReason =
      (hostRefreshDiagnostic && (hostRefreshDiagnostic.code || hostRefreshDiagnostic.safeSummary)) ||
      String(res.hostRefreshReason || res.reason || '').trim() ||
      null;
    const refreshed = Boolean(res.ok && res.hostRefreshed === true);
    if (!refreshed) {
      const redactedReason = rawReason ? redactErrorMessage(rawReason) : 'ERR_HOST_REFRESH_REQUEST_FAILED';
      return {
        ok: false,
        supported: rawReason !== 'ERR_HOST_REFRESH_UNSUPPORTED',
        hostRefreshed: false,
        hostRefreshReason: redactedReason,
        ...(hostRefreshDiagnostic ? { hostRefreshDiagnostic } : {}),
        code: mapHostBridgeReasonToErrorCode(
          rawReason || 'ERR_HOST_REFRESH_REQUEST_FAILED',
          'ERR_HOST_REFRESH_REQUEST_FAILED'
        ),
        error: hostRefreshDiagnostic?.safeSummary || (rawReason ? redactErrorMessage(rawReason) : fallbackMsg),
        ...extra,
      };
    }
    return {
      ok: true,
      supported: true,
      hostRefreshed: true,
      hostRefreshReason: null,
      ...extra,
    };
  }

  function buildRefreshExceptionOutcome(err, extra = {}) {
    const rawReason = String(err?.code || err?.message || '').trim() || 'ERR_HOST_REFRESH_REQUEST_FAILED';
    return {
      ok: false,
      supported: true,
      hostRefreshed: false,
      hostRefreshReason: redactErrorMessage(rawReason),
      code: mapHostBridgeReasonToErrorCode(rawReason, 'ERR_HOST_REFRESH_REQUEST_FAILED'),
      error: redactErrorMessage(rawReason),
      ...extra,
    };
  }

  async function refreshGlobalConfig() {
    if (typeof bridge.refresh !== 'function') {
      return {
        ok: false,
        supported: false,
        hostRefreshed: false,
        hostRefreshReason: 'ERR_HOST_REFRESH_UNSUPPORTED',
        code: 'ERR_HOST_REFRESH_UNSUPPORTED',
        error: 'Host Config Bridge refresh is not supported by this host version.',
      };
    }
    try {
      const res = await bridge.refresh(HOST_CONFIG_SCOPES.GLOBAL_MCP);
      return normalizeRefreshOutcome(res, 'Host MCP server refresh failed.');
    } catch (err) {
      return buildRefreshExceptionOutcome(err);
    }
  }

  async function fallbackRefreshGlobalForServer(cleanName) {
    if (!supportsHostRefresh()) {
      return {
        ok: false,
        supported: false,
        serverName: cleanName,
        hostRefreshed: false,
        hostRefreshReason: 'ERR_HOST_REFRESH_UNSUPPORTED',
        code: 'ERR_HOST_REFRESH_UNSUPPORTED',
        error: 'Host MCP server refresh is not supported by this host version.',
      };
    }
    const fallbackRes = await refreshGlobalConfig();
    return {
      ...fallbackRes,
      serverName: cleanName,
      fallbackUsed: true,
    };
  }

  async function refreshServer({ serverName } = {}) {
    const cleanName = typeof serverName === 'string' ? serverName.trim() : '';
    if (
      !cleanName ||
      cleanName.length > 128 ||
      /[\x00-\x1f\x7f]/.test(cleanName) ||
      FORBIDDEN_OBJECT_KEYS.has(cleanName)
    ) {
      return {
        ok: false,
        supported: supportsServerRefresh(),
        serverName: '',
        hostRefreshed: false,
        hostRefreshReason: 'ERR_INVALID_SERVER_NAME',
        code: ERROR_CODES.VALIDATION_ERROR,
        error: 'Server name is invalid.',
      };
    }
    if (!canInvokeServerRefreshAction()) {
      return fallbackRefreshGlobalForServer(cleanName);
    }
    try {
      const res = await bridge.invokeAction(
        HOST_CONFIG_SCOPES.GLOBAL_MCP,
        HOST_MCP_ACTIONS.REFRESH_SERVER,
        { serverName: cleanName }
      );
      if (res && typeof res === 'object' && !res.ok && String(res.reason || '').trim() === 'ERR_CONFIG_ACTION_NOT_SUPPORTED') {
        return fallbackRefreshGlobalForServer(cleanName);
      }
      const resolvedName =
        typeof res?.serverName === 'string' && res.serverName.trim() ? res.serverName.trim() : cleanName;
      return normalizeRefreshOutcome(res, 'Host MCP server refresh failed.', {
        serverName: resolvedName,
        fallbackUsed: false,
      });
    } catch (err) {
      const rawReason = String(err?.code || err?.message || '').trim();
      if (rawReason === 'ERR_CONFIG_ACTION_NOT_SUPPORTED') {
        return fallbackRefreshGlobalForServer(cleanName);
      }
      return buildRefreshExceptionOutcome(err, { serverName: cleanName, fallbackUsed: false });
    }
  }

  const globalScopeEntry = findDeclaredScope(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP);
  const backupsEnabled =
    ctx.env?.capabilities?.hasConfigBackups !== false && globalScopeEntry?.supportsBackups !== false;

  async function listBackups() {
    try {
      const res = await bridge.listBackups(HOST_CONFIG_SCOPES.GLOBAL_MCP);
      if (!res || typeof res !== 'object') {
        return { ok: false, code: ERROR_CODES.IO_ERROR, error: 'Host Config Bridge returned an invalid backup list response.', backups: [] };
      }
      if (!res.ok) {
        const rawReason = String(res.reason || 'ERR_CONFIG_LIST_BACKUPS_FAILED').trim();
        return {
          ok: false,
          code: mapHostBridgeReasonToErrorCode(rawReason),
          error: redactErrorMessage(rawReason),
          backups: [],
        };
      }
      const backups = Array.isArray(res.backups)
        ? res.backups
            .filter((b) => b && typeof b === 'object' && typeof b.fileName === 'string' && b.fileName.trim())
            .map((b) => ({
              fileName: b.fileName.trim(),
              sizeBytes: Number.isFinite(Number(b.sizeBytes)) ? Math.max(0, Number(b.sizeBytes)) : 0,
              modifiedAt: typeof b.modifiedAt === 'string' ? b.modifiedAt : '',
            }))
        : [];
      return { ok: true, backups };
    } catch (err) {
      const rawReason = String(err?.code || err?.message || 'ERR_CONFIG_LIST_BACKUPS_FAILED').trim();
      return {
        ok: false,
        code: mapHostBridgeReasonToErrorCode(rawReason),
        error: redactErrorMessage(rawReason),
        backups: [],
      };
    }
  }

  async function restoreLastBackup({ expectedSha256, backupFileName = null } = {}) {
    try {
      const opts = {
        expectedSha256: expectedSha256 ?? null,
        ...(typeof backupFileName === 'string' && backupFileName.trim() ? { backupFileName: backupFileName.trim() } : {}),
      };
      const res = await bridge.restoreBackup(HOST_CONFIG_SCOPES.GLOBAL_MCP, opts);
      if (!res || typeof res !== 'object') {
        return {
          ok: false,
          code: ERROR_CODES.IO_ERROR,
          error: 'Host Config Bridge returned an invalid backup restore response.',
          actualSha256: null,
        };
      }
      if (!res.ok) {
        const rawReason = String(res.reason || 'No backup available to restore.').trim();
        return {
          ok: false,
          code: mapHostBridgeReasonToErrorCode(rawReason),
          error: redactErrorMessage(rawReason),
          actualSha256: typeof res.currentSha256 === 'string' ? res.currentSha256 : null,
        };
      }
      return {
        ok: true,
        sha256: typeof res.currentSha256 === 'string' ? res.currentSha256 : null,
        ...(typeof res.restoredFrom === 'string' && res.restoredFrom.trim() ? { restoredFrom: res.restoredFrom.trim() } : {}),
        ...normalizeHostRefreshFields(res),
      };
    } catch (err) {
      const rawReason = String(err?.code || err?.message || 'Host Config Bridge backup restore failed.').trim();
      return {
        ok: false,
        code: mapHostBridgeReasonToErrorCode(rawReason),
        error: redactErrorMessage(rawReason),
        actualSha256: null,
      };
    }
  }

  const store = {
    readGlobalConfig,
    writeGlobalConfig,
    readPluginConfigs,
    readLegacyConfig,
    supportsHostRefresh,
    refreshGlobalConfig,
    supportsServerRefresh,
    refreshServer,
  };
  if (backupsEnabled && typeof bridge.listBackups === 'function') {
    store.listBackups = listBackups;
  }
  if (backupsEnabled && typeof bridge.restoreBackup === 'function') {
    store.restoreLastBackup = restoreLastBackup;
  }
  return Object.freeze(store);
}

function normalizeDiagnosticObject(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rawCode = typeof raw.code === 'string' && raw.code.trim() ? raw.code.trim() : null;
  if (!rawCode || !isAllowlistedDiagnosticCode(rawCode)) return null;
  const normalized = classifyDiagnostic(raw, rawCode);
  return {
    code: normalized.code,
    category: normalized.category,
    safeSummary: normalized.safeSummary,
    redacted: true,
  };
}

function normalizeHostRefreshFields(res) {
  if (typeof res?.hostRefreshed !== 'boolean') return {};
  const hostRefreshDiagnostic = normalizeDiagnosticObject(res.hostRefreshDiagnostic);
  const hostRefreshReason =
    (hostRefreshDiagnostic && (hostRefreshDiagnostic.code || hostRefreshDiagnostic.safeSummary)) ||
    (typeof res.hostRefreshReason === 'string' && res.hostRefreshReason.trim()
      ? redactErrorMessage(res.hostRefreshReason.trim())
      : null);
  return {
    hostRefreshed: res.hostRefreshed,
    hostRefreshReason,
    ...(hostRefreshDiagnostic ? { hostRefreshDiagnostic } : {}),
  };
}

/**
 * Creates a `RuntimeInspectorPort` delegating to the `antigravity:mcp-config` `get-states` scope action.
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Readonly<import('../../../core/ports.mjs').RuntimeInspectorPort> | null}
 */
export function createHostBridgeRuntimeInspector(ctx) {
  const bridge = resolveHostConfigBridge(ctx);
  if (
    !bridge ||
    typeof bridge.invokeAction !== 'function' ||
    !scopeSupportsAction(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP, HOST_MCP_ACTIONS.GET_STATES)
  ) {
    return null;
  }

  async function inspectRuntime() {
    try {
      const res = await bridge.invokeAction(HOST_CONFIG_SCOPES.GLOBAL_MCP, HOST_MCP_ACTIONS.GET_STATES, {});
      if (!res || typeof res !== 'object' || res.ok !== true) {
        return { available: false, isLoading: false, servers: {}, plugins: [] };
      }
      const rawServers = res.servers && typeof res.servers === 'object' ? res.servers : {};
      const serverEntries = [];
      for (const [name, entry] of Object.entries(rawServers)) {
        if (!name || !entry || typeof entry !== 'object') continue;
        const diagnostic = normalizeDiagnosticObject(entry.diagnostic);
        const safeErr =
          diagnostic?.safeSummary ||
          (typeof entry.error === 'string' && entry.error.trim() ? redactErrorMessage(entry.error.trim()) : null);
        serverEntries.push([
          name,
          {
            status: String(entry.status || MCP_SERVER_STATUS.UNKNOWN),
            toolCount: Number.isFinite(Number(entry.toolCount)) ? Math.max(0, Number(entry.toolCount)) : 0,
            toolNames: [],
            hasAuthToken: Boolean(entry.hasAuthToken),
            needsAuth: Boolean(entry.needsAuth),
            ...(diagnostic ? { diagnostic } : {}),
            error: safeErr,
          },
        ]);
      }
      return {
        available: true,
        isLoading: Boolean(res.isLoading),
        servers: Object.fromEntries(serverEntries),
        plugins: [],
      };
    } catch (err) {
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn(
          '[antigravity-mcp-manager] runtime state inspection failed:',
          err?.code || err?.name || 'ERR_RUNTIME_INSPECT_FAILED'
        );
      }
      return { available: false, isLoading: false, servers: {}, plugins: [] };
    }
  }

  return Object.freeze({ inspectRuntime });
}

/**
 * Creates an `McpOAuthPort` delegating to `start-oauth`, `complete-oauth`, and `disconnect-oauth` scope actions.
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Readonly<import('../../../core/ports.mjs').McpOAuthPort> | null}
 */
export function createHostBridgeOAuthPort(ctx) {
  const bridge = resolveHostConfigBridge(ctx);
  if (
    !bridge ||
    typeof bridge.invokeAction !== 'function' ||
    !scopeSupportsAction(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP, HOST_MCP_ACTIONS.START_OAUTH)
  ) {
    return null;
  }

  function supportsOAuth() {
    return true;
  }

  async function invokeOAuthAction(actionId, payload, fallbackReason) {
    try {
      const res = await bridge.invokeAction(HOST_CONFIG_SCOPES.GLOBAL_MCP, actionId, payload);
      if (!res || typeof res !== 'object') {
        return { ok: false, code: ERROR_CODES.IO_ERROR, error: 'Host Config Bridge returned an invalid OAuth response.' };
      }
      if (!res.ok) {
        const rawReason = String(res.reason || res.error || fallbackReason).trim();
        return {
          ok: false,
          code: mapHostBridgeReasonToErrorCode(rawReason, fallbackReason),
          error: redactErrorMessage(rawReason),
        };
      }
      return { ok: true, res };
    } catch (err) {
      const rawReason = String(err?.code || err?.message || fallbackReason).trim();
      return {
        ok: false,
        code: mapHostBridgeReasonToErrorCode(rawReason, fallbackReason),
        error: redactErrorMessage(rawReason),
      };
    }
  }

  async function startOAuthSignIn({ serverName, openBrowser, mode } = {}) {
    const payload = { serverName: String(serverName || '') };
    if (typeof openBrowser === 'boolean') payload.openBrowser = openBrowser;
    if (typeof mode === 'string' && mode.trim()) payload.mode = mode.trim();

    const outcome = await invokeOAuthAction(HOST_MCP_ACTIONS.START_OAUTH, payload, 'ERR_OAUTH_START_FAILED');
    if (!outcome.ok) return outcome;
    const { res } = outcome;
    let normalizedAuthUrl = null;
    if (res.authUrl !== undefined && res.authUrl !== null && res.authUrl !== '') {
      normalizedAuthUrl = normalizeSafeOAuthUrl(res.authUrl);
      if (!normalizedAuthUrl) {
        return { ok: false, code: 'ERR_OAUTH_INVALID_URL', error: 'ERR_OAUTH_INVALID_URL' };
      }
    }
    return {
      ok: true,
      serverName: typeof res.serverName === 'string' && res.serverName.trim() ? res.serverName.trim() : payload.serverName,
      mode: typeof res.mode === 'string' && res.mode.trim() ? res.mode.trim() : null,
      authUrl: normalizedAuthUrl,
      opened: Boolean(res.opened),
    };
  }

  async function completeOAuthSignIn({ serverName, authorizationCode } = {}) {
    const payload = {
      serverName: String(serverName || ''),
      authorizationCode: String(authorizationCode || ''),
    };
    const outcome = await invokeOAuthAction(HOST_MCP_ACTIONS.COMPLETE_OAUTH, payload, 'ERR_OAUTH_COMPLETE_FAILED');
    if (!outcome.ok) return outcome;
    const { res } = outcome;
    return {
      ok: true,
      serverName: typeof res.serverName === 'string' && res.serverName.trim() ? res.serverName.trim() : payload.serverName,
      ...normalizeHostRefreshFields(res),
    };
  }

  async function disconnectOAuth({ serverName, account } = {}) {
    const payload = { serverName: String(serverName || '') };
    if (typeof account === 'string' && account.trim()) payload.account = account.trim();
    const outcome = await invokeOAuthAction(HOST_MCP_ACTIONS.DISCONNECT_OAUTH, payload, 'ERR_OAUTH_DISCONNECT_FAILED');
    if (!outcome.ok) return outcome;
    const { res } = outcome;
    return {
      ok: true,
      serverName: typeof res.serverName === 'string' && res.serverName.trim() ? res.serverName.trim() : payload.serverName,
      ...normalizeHostRefreshFields(res),
    };
  }

  return Object.freeze({
    supportsOAuth,
    startOAuthSignIn,
    completeOAuthSignIn,
    disconnectOAuth,
  });
}
