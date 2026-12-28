/**
 * Vendor-Independent MCP Manager Use-Case Service (`src/core/manager-service.mjs`).
 *
 * Coordinates `ConfigStorePort`, `ConfigDialectPort`, and optional `RuntimeInspectorPort`.
 * Enforces fail-closed JSON handling, SHA-256 CAS, lossless updates, secret masking/preservation,
 * Stdio confirmation gates, read-only plugin visibility, and 1-time legacy import preview.
 */

import { detectCollisions, findCaseInsensitiveConflict } from './collision-detector.mjs';
import {
  applyDeleteFromDocument,
  applyToggleDisabledToDocument,
  applyUpsertToDocument,
  parseConfigDocument,
  serializeConfigDocument,
} from './document-engine.mjs';
import { parseDeclarativeInput } from './input-parser.mjs';
import { ERROR_CODES, MCP_SERVER_STATUS, isPlainObject } from './model.mjs';
import { DEFAULT_GENERIC_DIALECT, assertConfigStorePort } from './ports.mjs';
import { REDACTED_MASK, classifyDiagnostic, isAllowlistedDiagnosticCode, redactArgsList, redactCliArgValue, redactErrorMessage, redactServerSpec, redactUrlParamValue } from './secret-redactor.mjs';
import { sha256Hex } from './sha256.mjs';
import { normalizeSafeOAuthUrl, validateServerName, validateServerSpec } from './validator.mjs';

function readOwnServerEntry(servers, key) {
  if (!isPlainObject(servers) || typeof key !== 'string' || !key) return undefined;
  return new Map(Object.entries(servers)).get(key);
}

function sanitizeErrorCode(rawCode, fallbackCode) {
  const clean = typeof rawCode === 'string' ? rawCode.trim() : '';
  return isAllowlistedDiagnosticCode(clean) ? clean : fallbackCode;
}

function restoreMaskedUrlQuery(existingUrl, incomingUrl) {
  if (typeof existingUrl !== 'string' || typeof incomingUrl !== 'string') return incomingUrl;
  const prev = URL.parse(existingUrl.trim());
  const next = URL.parse(incomingUrl.trim());
  if (prev && next && prev.origin === next.origin && prev.pathname === next.pathname) {
    const prevIterByKey = new Map();
    let changed = false;
    const restoredEntries = Array.from(next.searchParams.entries(), ([k, v]) => {
      if (prev.searchParams.has(k)) {
        let tracker = prevIterByKey.get(k);
        if (!tracker) {
          const allVals = prev.searchParams.getAll(k);
          tracker = { iter: allVals.values(), last: allVals.at(-1) };
          prevIterByKey.set(k, tracker);
        }
        const step = tracker.iter.next();
        const prevVal = step.done ? tracker.last : step.value;
        if (v === 'REDACTED' || (typeof prevVal === 'string' && prevVal !== v && redactUrlParamValue(prevVal) === v)) {
          changed = true;
          return [k, prevVal];
        }
      }
      return [k, v];
    });
    if (changed) {
      next.search = new URLSearchParams(restoredEntries).toString();
      return next.href;
    }
  }
  return incomingUrl;
}

function restoreMaskedMapEntries(existingMap, incomingMap) {
  if (!isPlainObject(existingMap) || !isPlainObject(incomingMap)) return incomingMap;
  const prevEntries = new Map(Object.entries(existingMap));
  return Object.fromEntries(
    Object.entries(incomingMap).map(([k, v]) => {
      if (v === REDACTED_MASK) {
        const prevVal = prevEntries.get(k);
        if (typeof prevVal === 'string') return [k, prevVal];
      }
      return [k, v];
    })
  );
}

function restoreMaskedExtensionValue(existingVal, incomingVal, depth = 0) {
  if (incomingVal === REDACTED_MASK && existingVal !== undefined) return existingVal;
  if (depth > 6) return incomingVal;
  if (typeof existingVal === 'string' && typeof incomingVal === 'string') {
    return restoreMaskedUrlQuery(existingVal, incomingVal);
  }
  if (Array.isArray(existingVal) && Array.isArray(incomingVal)) {
    return incomingVal.map((item, idx) =>
      idx < existingVal.length ? restoreMaskedExtensionValue(existingVal[idx], item, depth + 1) : item
    );
  }
  if (isPlainObject(existingVal) && isPlainObject(incomingVal)) {
    const existingMap = new Map(Object.entries(existingVal));
    return Object.fromEntries(
      Object.entries(incomingVal).map(([k, v]) => [
        k,
        existingMap.has(k) ? restoreMaskedExtensionValue(existingMap.get(k), v, depth + 1) : v,
      ])
    );
  }
  return incomingVal;
}

function restoreMaskedSecrets(existingSpec, incomingSpec) {
  if (!isPlainObject(existingSpec) || !isPlainObject(incomingSpec)) return incomingSpec;
  const existingMap = new Map(Object.entries(existingSpec));
  const prevUrl = typeof existingSpec.url === 'string' ? existingSpec.url : existingSpec.serverUrl;
  const maskedPrevArgs = Array.isArray(existingSpec.args) ? redactArgsList(existingSpec.args) : null;
  const entries = Object.entries(incomingSpec).map(([k, v]) => {
    if (k === 'url' && typeof v === 'string' && prevUrl) {
      return [k, restoreMaskedUrlQuery(prevUrl, v)];
    }
    if (k === 'serverUrl' && typeof v === 'string' && prevUrl) {
      return [k, restoreMaskedUrlQuery(prevUrl, v)];
    }
    if (k === 'args' && Array.isArray(v) && Array.isArray(existingSpec.args) && maskedPrevArgs) {
      return [
        k,
        v.map((arg, idx) =>
          idx < existingSpec.args.length && arg === maskedPrevArgs[idx] ? existingSpec.args[idx] : arg
        ),
      ];
    }
    if (k === 'env' && isPlainObject(v) && isPlainObject(existingSpec.env)) {
      return [k, restoreMaskedMapEntries(existingSpec.env, v)];
    }
    if (k === 'headers' && isPlainObject(v) && isPlainObject(existingSpec.headers)) {
      return [k, restoreMaskedMapEntries(existingSpec.headers, v)];
    }
    if (existingMap.has(k)) {
      return [k, restoreMaskedExtensionValue(existingMap.get(k), v, 0)];
    }
    return [k, v];
  });
  return Object.fromEntries(entries);
}

function resolveAuthoritativeSha256(readRes, fallbackSha256) {
  if (!readRes?.exists) return null;
  if (typeof readRes.sha256 === 'string' && readRes.sha256.trim()) {
    return readRes.sha256.trim();
  }
  return fallbackSha256 ?? null;
}

function extractHostRefreshMeta(res) {
  if (typeof res?.hostRefreshed !== 'boolean') return {};
  const diag = res.hostRefreshDiagnostic ? classifyDiagnostic(res.hostRefreshDiagnostic) : null;
  const reason =
    diag?.safeSummary ||
    (typeof res.hostRefreshReason === 'string' && res.hostRefreshReason.trim()
      ? redactErrorMessage(res.hostRefreshReason.trim())
      : null);
  return {
    hostRefreshed: res.hostRefreshed,
    hostRefreshReason: reason,
    ...(diag ? { hostRefreshDiagnostic: diag } : {}),
  };
}

function normalizeRuntimeServer(rt) {
  if (!rt || typeof rt !== 'object') return null;
  const diag = rt.diagnostic ? classifyDiagnostic(rt.diagnostic) : null;
  const rawErr =
    diag?.safeSummary ||
    (typeof rt.error === 'string' && rt.error.trim() ? redactErrorMessage(rt.error.trim()) : null);
  return {
    ...rt,
    status: String(rt.status || MCP_SERVER_STATUS.UNKNOWN),
    toolCount: Number.isFinite(Number(rt.toolCount)) ? Math.max(0, Number(rt.toolCount)) : 0,
    hasAuthToken: Boolean(rt.hasAuthToken),
    needsAuth: Boolean(rt.needsAuth),
    ...(diag ? { diagnostic: diag } : {}),
    error: rawErr,
  };
}

/**
 * Vendor-independent MCP server management service providing CAS-safe CRUD,
 * secret redaction, host refresh delegation, and OAuth orchestration.
 */
export class McpManagerService {
  /**
   * Creates a vendor-independent MCP Manager service bound to hexagonal port adapters.
   *
   * @param {{ configStore: import('./ports.mjs').ConfigStorePort, dialect?: Partial<import('./ports.mjs').ConfigDialectPort>, runtimeInspector?: import('./ports.mjs').RuntimeInspectorPort | null, oauthPort?: import('./ports.mjs').McpOAuthPort | null }} deps
   */
  constructor({ configStore, dialect = DEFAULT_GENERIC_DIALECT, runtimeInspector = null, oauthPort = null }) {
    assertConfigStorePort(configStore);
    this.configStore = configStore;
    this.dialect = { ...DEFAULT_GENERIC_DIALECT, ...dialect };
    this.runtimeInspector = runtimeInspector;
    this.oauthPort = oauthPort;
  }

  /**
   * Loads the redacted global, plugin, and legacy MCP configuration snapshot plus live runtime states.
   *
   * @param {{ workspaceUris?: string[], includeRawText?: boolean }} [options]
   * @returns {Promise<Record<string, unknown>>}
   */
  async getSnapshot({ workspaceUris = [], includeRawText = false } = {}) {
    const globalRead = await this.configStore.readGlobalConfig();
    const parsedGlobal = await parseConfigDocument(globalRead.rawText, globalRead.exists, this.dialect.serversRootKey);

    const runtime = this.runtimeInspector
      ? await this.runtimeInspector.inspectRuntime(workspaceUris).catch(() => ({
          available: false,
          servers: {},
          plugins: [],
        }))
      : { available: false, servers: {}, plugins: [] };

    const isFatalOptionalReadError = (err) => {
      if (!err) return false;
      if (err instanceof TypeError || err instanceof RangeError || err instanceof ReferenceError) {
        return true;
      }
      const code = typeof err.code === 'string' ? err.code : '';
      return (
        code === ERROR_CODES.REMOTE_HOST_NOT_CONNECTED ||
        code === ERROR_CODES.WRITE_JAIL_VIOLATION ||
        code === ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED
      );
    };

    const pluginReads = this.configStore.readPluginConfigs
      ? await this.configStore.readPluginConfigs({ workspaceUris }).catch((err) => {
          if (isFatalOptionalReadError(err)) throw err;
          return [];
        })
      : [];

    const normalizePathForMatch = (p) => {
      let out = String(p || '').replaceAll('\\', '/');
      while (out.endsWith('/')) {
        out = out.slice(0, -1);
      }
      if (/^[A-Za-z]:(?:\/|$)/.test(out)) {
        out = `${out[0].toLowerCase()}${out.slice(1)}`;
      }
      return out;
    };
    const runtimePluginsList = Array.isArray(runtime.plugins) ? runtime.plugins : [];
    const runtimePluginsById = new Map();
    const runtimeGlobalPluginsByDir = new Map();
    const runtimeWorkspacePluginsByDir = new Map();
    for (const rp of runtimePluginsList) {
      if (rp?.pluginId) runtimePluginsById.set(rp.pluginId, rp);
      if (rp?.dir) {
        const rpScope =
          rp.scope || (typeof rp.isGlobal === 'boolean' ? (rp.isGlobal ? 'global' : 'workspace') : 'global');
        if (rpScope === 'global') {
          runtimeGlobalPluginsByDir.set(rp.dir, rp);
        } else if (rpScope === 'workspace') {
          runtimeWorkspacePluginsByDir.set(rp.dir, rp);
        }
      }
    }

    const runtimeServersMap =
      runtime.servers && typeof runtime.servers === 'object' ? new Map(Object.entries(runtime.servers)) : new Map();

    const pluginServerGroups = await Promise.all(
      pluginReads.map(async (pFile) => {
        const pParsed = await parseConfigDocument(pFile.rawText, true, this.dialect.serversRootKey);
        if (!pParsed.ok) return [];
        const pluginScope = pFile.pluginScope || 'global';
        const pluginId = pFile.pluginId || `${pluginScope}:${pFile.pluginDir}`;
        const normDisplayPath = normalizePathForMatch(pFile.displayPath);
        const pathMatchedPlugin = normDisplayPath
          ? runtimePluginsList.find((rp) => {
              const normRpPath = normalizePathForMatch(rp?.path);
              return normRpPath && (normDisplayPath === normRpPath || normDisplayPath.startsWith(`${normRpPath}/`));
            }) || null
          : null;
        const livePlugin =
          runtimePluginsById.get(pluginId) ||
          pathMatchedPlugin ||
          (pluginScope === 'global'
            ? runtimeGlobalPluginsByDir.get(pFile.pluginDir)
            : runtimeWorkspacePluginsByDir.get(pFile.pluginDir)) ||
          null;
        return Object.entries(pParsed.servers).map(([sName, sSpec]) => {
          const val = validateServerSpec(sSpec);
          const rt = runtimeServersMap.has(sName)
            ? normalizeRuntimeServer(runtimeServersMap.get(sName))
            : null;
          return {
            name: sName,
            pluginId,
            pluginScope,
            pluginName: pFile.pluginName,
            pluginDir: pFile.pluginDir,
            pluginDisabled: livePlugin ? Boolean(livePlugin.disabled) : false,
            displayPath: pFile.displayPath,
            transport: val.transport,
            disabled: Boolean(sSpec?.disabled),
            spec: redactServerSpec(sSpec),
            runtime: rt,
            readOnly: true,
          };
        });
      })
    );
    const pluginServers = pluginServerGroups.flat();

    const legacyRead = this.configStore.readLegacyConfig
      ? await this.configStore.readLegacyConfig().catch((err) => {
          if (isFatalOptionalReadError(err)) throw err;
          return { exists: false, rawText: '', displayPath: '' };
        })
      : { exists: false, rawText: '', displayPath: '' };

    let legacyServers = [];
    if (legacyRead.exists) {
      const lParsed = await parseConfigDocument(legacyRead.rawText, true, this.dialect.serversRootKey);
      if (lParsed.ok) {
        legacyServers = Object.entries(lParsed.servers).map(([sName, sSpec]) => {
          const val = validateServerSpec(sSpec);
          return {
            name: sName,
            transport: val.transport,
            spec: redactServerSpec(sSpec),
            valid: val.ok,
            warnings: val.warnings,
          };
        });
      }
    }

    const globalServers = parsedGlobal.ok
      ? Object.entries(parsedGlobal.servers).map(([sName, sSpec]) => {
          const val = validateServerSpec(sSpec);
          const rt = runtimeServersMap.has(sName)
            ? normalizeRuntimeServer(runtimeServersMap.get(sName))
            : null;
          return {
            name: sName,
            transport: val.transport,
            disabled: Boolean(sSpec?.disabled),
            spec: redactServerSpec(sSpec),
            validation: {
              ok: val.ok,
              errors: val.errors,
              warnings: val.warnings,
            },
            runtime: rt,
          };
        })
      : [];

    const collisions = detectCollisions(
      globalServers.map((s) => s.name),
      pluginServers
    );

    return {
      ok: true,
      globalConfig: {
        exists: globalRead.exists,
        displayPath: globalRead.displayPath,
        sha256: resolveAuthoritativeSha256(globalRead, parsedGlobal.sha256),
        malformed: !parsedGlobal.ok,
        parseError: parsedGlobal.parseError,
        servers: globalServers,
        rawText: includeRawText || !parsedGlobal.ok ? globalRead.rawText : undefined,
      },
      pluginServers,
      legacyImport: {
        exists: legacyRead.exists && legacyServers.length > 0,
        displayPath: legacyRead.displayPath,
        servers: legacyServers,
      },
      collisions,
      runtimeAvailable: Boolean(runtime.available),
      runtimeLoading: Boolean(runtime.isLoading),
      runtimePlugins: Array.isArray(runtime.plugins) ? runtime.plugins : [],
      capabilities: {
        supportsNativeDisabled: Boolean(this.dialect.supportsNativeDisabled),
        supportsOAuth: this.supportsOAuth(),
      },
    };
  }

  /**
   * Parses Smart Paste input into a declarative preview without persisting changes.
   * Invalid URLs containing embedded credentials are redacted in the preview DTO;
   * valid declarative fields remain editable for form pre-fill.
   *
   * @param {unknown} rawInput
   * @returns {ReturnType<typeof parseDeclarativeInput>}
   */
  previewSmartPaste(rawInput) {
    return parseDeclarativeInput(rawInput);
  }

  async _loadCasConfigDocument(expectedSha256, { malformedFallback = 'Malformed JSON', conflictMessage = 'Config changed on disk. Reload first.' } = {}) {
    const readRes = await this.configStore.readGlobalConfig();
    const parsed = await parseConfigDocument(readRes.rawText, readRes.exists, this.dialect.serversRootKey);
    if (!parsed.ok) {
      return {
        ok: false,
        response: {
          ok: false,
          code: ERROR_CODES.MALFORMED_JSON,
          errors: [parsed.parseError?.message || malformedFallback],
        },
      };
    }
    const currentSha256 = resolveAuthoritativeSha256(readRes, parsed.sha256);
    if (currentSha256 !== expectedSha256) {
      return {
        ok: false,
        response: {
          ok: false,
          code: ERROR_CODES.CONFLICT,
          errors: [conflictMessage],
          actualSha256: currentSha256,
        },
      };
    }
    return { ok: true, parsed, currentSha256 };
  }

  async _writeCasGlobalConfig(rawText, expectedSha256, fallbackError, extraResult = {}) {
    const writeRes = await this.configStore.writeGlobalConfig({
      rawText,
      expectedSha256,
    });
    if (!writeRes.ok) {
      return {
        ok: false,
        code: sanitizeErrorCode(writeRes.code, ERROR_CODES.IO_ERROR),
        errors: [redactErrorMessage(writeRes.error || fallbackError)],
        actualSha256: writeRes.actualSha256 ?? null,
      };
    }
    return { ok: true, sha256: writeRes.sha256, ...extraResult, ...extractHostRefreshMeta(writeRes) };
  }

  /**
   * Creates or updates a global MCP server with mandatory SHA-256 CAS and Stdio confirmation gating.
   *
   * @param {{ name: string, originalName?: string | null, spec: Record<string, unknown>, expectedSha256: string | null, confirmStdio?: boolean }} req
   * @returns {Promise<Record<string, unknown>>}
   */
  async upsertServer({ name, originalName = null, spec, expectedSha256, confirmStdio = false }) {
    if (expectedSha256 === undefined) {
      return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: ['expectedSha256 is required for CAS-protected saves (pass null only when creating a new file).'] };
    }
    const nameCheck = validateServerName(name);
    if (!nameCheck.ok) {
      return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: nameCheck.errors };
    }

    const loaded = await this._loadCasConfigDocument(expectedSha256, {
      malformedFallback: 'Config file contains invalid JSON; repair in Raw JSON mode first.',
      conflictMessage: 'Config file changed on disk since last load. Reload and review before saving.',
    });
    if (!loaded.ok) return loaded.response;
    const { parsed, currentSha256 } = loaded;

    const existingNames = Object.keys(parsed.servers);
    // When originalName is null (create/clone/import), forbid overwriting ANY existing exact or case-insensitive server!
    const conflict = findCaseInsensitiveConflict(existingNames, name, originalName);
    if (conflict) {
      return {
        ok: false,
        code: ERROR_CODES.COLLISION,
        errors: [`Server name "${name}" conflicts with existing server "${conflict}".`],
      };
    }

    const existingSpec = originalName ? readOwnServerEntry(parsed.servers, originalName) || null : null;
    const unmaskedSpec = restoreMaskedSecrets(existingSpec, spec);
    const specCheck = validateServerSpec(unmaskedSpec);
    if (!specCheck.ok) {
      return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: specCheck.errors, warnings: specCheck.warnings };
    }

    if (specCheck.requiresStdioConfirmation && !confirmStdio) {
      return {
        ok: false,
        code: ERROR_CODES.CONFIRMATION_REQUIRED,
        errors: ['Explicit confirmation is required before saving a local Stdio command server.'],
        warnings: specCheck.warnings,
        confirmationPreview: {
          name,
          command: redactCliArgValue(unmaskedSpec.command),
          args: redactArgsList(unmaskedSpec.args || []),
          envKeys: isPlainObject(unmaskedSpec.env) ? Object.keys(unmaskedSpec.env) : [],
          warnings: specCheck.warnings,
        },
      };
    }

    const nextRaw = applyUpsertToDocument(parsed, { name, originalName, spec: unmaskedSpec }, this.dialect.serversRootKey);
    return this._writeCasGlobalConfig(nextRaw, currentSha256, 'Failed to write mcp_config.json', {
      warnings: specCheck.warnings,
    });
  }

  async toggleServerDisabled({ name, disabled, expectedSha256 }) {
    if (expectedSha256 === undefined) {
      return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: ['expectedSha256 is required for CAS-protected toggle.'] };
    }
    if (!this.dialect.supportsNativeDisabled) {
      return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: ['Native disabled toggle is not supported by this host dialect.'] };
    }
    const loaded = await this._loadCasConfigDocument(expectedSha256);
    if (!loaded.ok) return loaded.response;
    const { parsed, currentSha256 } = loaded;

    const nextRaw = applyToggleDisabledToDocument(parsed, name, Boolean(disabled), this.dialect.serversRootKey);
    if (nextRaw === null) {
      return { ok: false, code: ERROR_CODES.NOT_FOUND, errors: [`Server "${name}" not found.`] };
    }
    return this._writeCasGlobalConfig(nextRaw, currentSha256, 'Failed to toggle server');
  }

  async deleteServer({ name, expectedSha256 }) {
    if (expectedSha256 === undefined) {
      return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: ['expectedSha256 is required for CAS-protected delete.'] };
    }
    const loaded = await this._loadCasConfigDocument(expectedSha256);
    if (!loaded.ok) return loaded.response;
    const { parsed, currentSha256 } = loaded;

    const nextRaw = applyDeleteFromDocument(parsed, name, this.dialect.serversRootKey);
    if (nextRaw === null) {
      return { ok: false, code: ERROR_CODES.NOT_FOUND, errors: [`Server "${name}" not found.`] };
    }
    return this._writeCasGlobalConfig(nextRaw, currentSha256, 'Failed to delete server');
  }

  async clonePluginServer({ pluginId = null, pluginDir = null, serverName, targetName = null, workspaceUris = [], expectedSha256, confirmStdio = false }) {
    const pluginReads = this.configStore.readPluginConfigs
      ? await this.configStore.readPluginConfigs({ workspaceUris })
      : [];
    const targetPlugin = pluginId
      ? pluginReads.find((p) => (p.pluginId || `${p.pluginScope || 'global'}:${p.pluginDir}`) === pluginId)
      : pluginReads.find((p) => p.pluginDir === pluginDir);
    if (!targetPlugin) {
      return { ok: false, code: ERROR_CODES.NOT_FOUND, errors: [`Plugin "${pluginId || pluginDir}" not found.`] };
    }
    const pParsed = await parseConfigDocument(targetPlugin.rawText, true, this.dialect.serversRootKey);
    const pluginServerSpec = pParsed.ok ? readOwnServerEntry(pParsed.servers, serverName) : undefined;
    if (!pParsed.ok || pluginServerSpec === undefined) {
      return { ok: false, code: ERROR_CODES.NOT_FOUND, errors: [`Server "${serverName}" not found in plugin "${pluginId || pluginDir}".`] };
    }
    return this.upsertServer({
      name: targetName || serverName,
      spec: pluginServerSpec,
      expectedSha256,
      confirmStdio,
    });
  }

  async importLegacyServer({ serverName, targetName = null, expectedSha256, confirmStdio = false }) {
    const legacyRead = this.configStore.readLegacyConfig
      ? await this.configStore.readLegacyConfig()
      : { exists: false, rawText: '' };
    if (!legacyRead.exists) {
      return { ok: false, code: ERROR_CODES.NOT_FOUND, errors: ['Legacy config file does not exist.'] };
    }
    const lParsed = await parseConfigDocument(legacyRead.rawText, true, this.dialect.serversRootKey);
    const legacyServerSpec = lParsed.ok ? readOwnServerEntry(lParsed.servers, serverName) : undefined;
    if (!lParsed.ok || legacyServerSpec === undefined) {
      return { ok: false, code: ERROR_CODES.NOT_FOUND, errors: [`Server "${serverName}" not found in legacy config.`] };
    }
    return this.upsertServer({
      name: targetName || serverName,
      spec: legacyServerSpec,
      expectedSha256,
      confirmStdio,
    });
  }

  async saveRawJson({ rawText, expectedSha256, confirmStdio = false }) {
    if (expectedSha256 === undefined) {
      return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: ['expectedSha256 is required for CAS-protected raw save.'] };
    }
    const parsedNext = await parseConfigDocument(rawText, true, this.dialect.serversRootKey);
    if (!parsedNext.ok) {
      return {
        ok: false,
        code: parsedNext.code || ERROR_CODES.MALFORMED_JSON,
        errors: [parsedNext.parseError?.message || 'Raw JSON is invalid.'],
      };
    }

    const seenLower = new Map();
    const checked = Object.entries(parsedNext.servers).map(([sName, sSpec]) => {
      const nc = validateServerName(sName);
      const lower = sName.toLowerCase();
      const isDuplicate = seenLower.has(lower);
      seenLower.set(lower, true);
      const sc = validateServerSpec(sSpec);
      return {
        errors: [
          ...(!nc.ok ? nc.errors.map((e) => `[${sName}] ${e}`) : []),
          ...(isDuplicate ? [`Duplicate server name "${sName}" (case-insensitive).`] : []),
          ...(!sc.ok ? sc.errors.map((e) => `[${sName}] ${e}`) : []),
        ],
        warnings: sc.warnings.length > 0 ? sc.warnings.map((w) => `[${sName}] ${w}`) : [],
        stdioServer: sc.requiresStdioConfirmation
          ? {
              name: sName,
              command: redactCliArgValue(sSpec.command),
              args: Array.isArray(sSpec.args) ? redactArgsList(sSpec.args) : [],
              envKeys: isPlainObject(sSpec.env) ? Object.keys(sSpec.env) : [],
              warnings: sc.warnings,
            }
          : null,
      };
    });
    const errors = checked.flatMap((c) => c.errors);
    const allWarnings = checked.flatMap((c) => c.warnings);
    const stdioServers = checked.map((c) => c.stdioServer).filter(Boolean);
    if (errors.length > 0) {
      return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors };
    }

    const currentRead = await this.configStore.readGlobalConfig();
    const fallbackSha256 = currentRead.exists ? await sha256Hex(currentRead.rawText) : null;
    const currentSha256 = resolveAuthoritativeSha256(currentRead, fallbackSha256);
    if (currentSha256 !== expectedSha256) {
      return {
        ok: false,
        code: ERROR_CODES.CONFLICT,
        errors: ['Config changed on disk since last load. Reload before retrying.'],
        actualSha256: currentSha256,
      };
    }

    if (stdioServers.length > 0 && !confirmStdio) {
      const previewCommand = stdioServers
        .map((s) => `${s.name}: ${s.command} ${(s.args || []).join(' ')}`.trim())
        .join(' | ');
      const envKeys = [...new Set(stdioServers.flatMap((s) => s.envKeys))];
      return {
        ok: false,
        code: ERROR_CODES.CONFIRMATION_REQUIRED,
        errors: ['Raw JSON contains Stdio command server(s); explicit confirmation is required before saving.'],
        warnings: allWarnings,
        confirmationPreview: {
          name: stdioServers.map((s) => s.name).join(', '),
          command: previewCommand,
          args: [],
          envKeys,
          warnings: allWarnings,
          servers: stdioServers,
        },
      };
    }

    const normalizedRaw = serializeConfigDocument(parsedNext.doc, parsedNext.eol);
    return this._writeCasGlobalConfig(normalizedRaw, currentSha256, 'Failed to save raw JSON');
  }

  async listBackups() {
    if (typeof this.configStore?.listBackups !== 'function') {
      return {
        ok: false,
        supported: false,
        backups: [],
        code: 'ERR_BACKUPS_UNSUPPORTED',
        errors: ['Backup listing is not supported by this config store.'],
      };
    }
    try {
      const res = await this.configStore.listBackups();
      if (!res?.ok) {
        return {
          ok: false,
          supported: res?.supported !== false,
          backups: [],
          code: sanitizeErrorCode(res?.code, ERROR_CODES.IO_ERROR),
          errors: [redactErrorMessage(res?.error || 'Failed to list config backups.')],
        };
      }
      const backups = Array.isArray(res.backups)
        ? res.backups
            .filter((b) => b && typeof b.fileName === 'string' && b.fileName.trim())
            .map((b) => ({
              fileName: b.fileName.trim(),
              sizeBytes: Number.isFinite(Number(b.sizeBytes)) ? Math.max(0, Number(b.sizeBytes)) : 0,
              modifiedAt: typeof b.modifiedAt === 'string' ? b.modifiedAt : '',
            }))
        : [];
      return { ok: true, supported: true, backups };
    } catch (err) {
      return {
        ok: false,
        supported: true,
        backups: [],
        code: sanitizeErrorCode(err?.code, ERROR_CODES.IO_ERROR),
        errors: [redactErrorMessage(err?.message || 'Failed to list config backups.')],
      };
    }
  }

  async restoreBackup({ expectedSha256, backupFileName = null } = {}) {
    if (expectedSha256 === undefined) {
      return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: ['expectedSha256 is required for CAS-protected backup restore.'] };
    }
    if (typeof this.configStore.restoreLastBackup !== 'function') {
      return { ok: false, code: ERROR_CODES.IO_ERROR, errors: ['Backup restore is not supported by this config store.'] };
    }
    const res = await this.configStore.restoreLastBackup({
      expectedSha256,
      ...(backupFileName ? { backupFileName } : {}),
    });
    if (!res.ok) {
      return {
        ok: false,
        code: sanitizeErrorCode(res.code, ERROR_CODES.IO_ERROR),
        errors: [redactErrorMessage(res.error || 'No backup available to restore.')],
        actualSha256: res.actualSha256 ?? null,
      };
    }
    return {
      ok: true,
      sha256: res.sha256,
      ...(res.restoredFrom ? { restoredFrom: res.restoredFrom } : {}),
      ...extractHostRefreshMeta(res),
    };
  }

  supportsHostRefresh() {
    if (typeof this.configStore?.refreshGlobalConfig !== 'function') return false;
    if (typeof this.configStore.supportsHostRefresh === 'function') {
      return Boolean(this.configStore.supportsHostRefresh());
    }
    return true;
  }

  supportsServerRefresh() {
    if (typeof this.configStore?.refreshServer === 'function') {
      if (typeof this.configStore.supportsServerRefresh === 'function') {
        return Boolean(this.configStore.supportsServerRefresh());
      }
      return true;
    }
    return this.supportsHostRefresh();
  }

  async _runHostRefresh(task, extraBase = {}) {
    try {
      const res = await task();
      const reason =
        typeof res?.hostRefreshReason === 'string' && res.hostRefreshReason.trim()
          ? redactErrorMessage(res.hostRefreshReason.trim())
          : null;
      const fallbackMeta = res?.fallbackUsed === true || extraBase.fallbackUsed === true ? { fallbackUsed: true } : {};
      const resolvedServerName =
        typeof res?.serverName === 'string' && res.serverName.trim()
          ? res.serverName.trim()
          : extraBase.serverName;
      const serverMeta = resolvedServerName !== undefined ? { serverName: resolvedServerName } : {};
      if (res?.ok && res?.hostRefreshed === true) {
        return {
          ok: true,
          supported: true,
          ...serverMeta,
          hostRefreshed: true,
          hostRefreshReason: null,
          ...fallbackMeta,
        };
      }
      const errMsg = redactErrorMessage(res?.error || reason || 'Host MCP server refresh failed.');
      return {
        ok: false,
        supported: res?.supported !== false,
        ...serverMeta,
        hostRefreshed: false,
        hostRefreshReason: reason || 'ERR_HOST_REFRESH_REQUEST_FAILED',
        code: sanitizeErrorCode(res?.code || reason, ERROR_CODES.IO_ERROR),
        errors: [errMsg],
        ...fallbackMeta,
      };
    } catch (err) {
      const errMsg = redactErrorMessage(err?.message || 'Host MCP server refresh failed.');
      const safeErrCode = sanitizeErrorCode(err?.code, ERROR_CODES.IO_ERROR);
      const serverMeta = extraBase.serverName !== undefined ? { serverName: extraBase.serverName } : {};
      const fallbackMeta = extraBase.fallbackUsed === true ? { fallbackUsed: true } : {};
      return {
        ok: false,
        supported: true,
        ...serverMeta,
        hostRefreshed: false,
        hostRefreshReason: sanitizeErrorCode(err?.code, 'ERR_HOST_REFRESH_REQUEST_FAILED'),
        code: safeErrCode,
        errors: [errMsg],
        ...fallbackMeta,
      };
    }
  }

  async refreshHostMcpServers() {
    if (!this.supportsHostRefresh()) {
      return {
        ok: false,
        supported: false,
        hostRefreshed: false,
        hostRefreshReason: 'ERR_HOST_REFRESH_UNSUPPORTED',
        code: 'ERR_HOST_REFRESH_UNSUPPORTED',
        errors: ['Host MCP server refresh is not supported by this config store.'],
      };
    }
    return this._runHostRefresh(() => this.configStore.refreshGlobalConfig());
  }

  async refreshHostMcpServer({ serverName } = {}) {
    const nameCheck = validateServerName(serverName);
    if (!nameCheck.ok) {
      return {
        ok: false,
        supported: this.supportsServerRefresh(),
        serverName: '',
        hostRefreshed: false,
        hostRefreshReason: 'ERR_INVALID_SERVER_NAME',
        code: ERROR_CODES.VALIDATION_ERROR,
        errors: nameCheck.errors,
      };
    }
    if (!this.supportsServerRefresh()) {
      return {
        ok: false,
        supported: false,
        serverName,
        hostRefreshed: false,
        hostRefreshReason: 'ERR_HOST_REFRESH_UNSUPPORTED',
        code: 'ERR_HOST_REFRESH_UNSUPPORTED',
        errors: ['Host MCP server refresh is not supported by this config store.'],
      };
    }
    if (typeof this.configStore?.refreshServer === 'function') {
      return this._runHostRefresh(
        () => this.configStore.refreshServer({ serverName }),
        { serverName }
      );
    }
    return this._runHostRefresh(
      () => this.configStore.refreshGlobalConfig(),
      { serverName, fallbackUsed: true }
    );
  }

  supportsOAuth() {
    if (!this.oauthPort || typeof this.oauthPort.startOAuthSignIn !== 'function') return false;
    if (typeof this.oauthPort.supportsOAuth === 'function') {
      return Boolean(this.oauthPort.supportsOAuth());
    }
    return true;
  }

  async _runOAuthPortAction(methodName, serverName, payload, fallbackCode, fallbackMessage, mapSuccess) {
    if (!this.supportsOAuth()) {
      return {
        ok: false,
        supported: false,
        code: 'ERR_OAUTH_UNSUPPORTED',
        errors: ['MCP OAuth is not supported by this host version.'],
      };
    }
    let invokeRes;
    try {
      switch (methodName) {
        case 'startOAuthSignIn':
          if (typeof this.oauthPort.startOAuthSignIn !== 'function') {
            return { ok: false, supported: false, code: 'ERR_OAUTH_UNSUPPORTED', errors: ['MCP OAuth is not supported by this host version.'] };
          }
          invokeRes = await this.oauthPort.startOAuthSignIn(payload);
          break;
        case 'completeOAuthSignIn':
          if (typeof this.oauthPort.completeOAuthSignIn !== 'function') {
            return { ok: false, supported: false, code: 'ERR_OAUTH_UNSUPPORTED', errors: ['MCP OAuth is not supported by this host version.'] };
          }
          invokeRes = await this.oauthPort.completeOAuthSignIn(payload);
          break;
        case 'disconnectOAuth':
          if (typeof this.oauthPort.disconnectOAuth !== 'function') {
            return { ok: false, supported: false, code: 'ERR_OAUTH_UNSUPPORTED', errors: ['MCP OAuth is not supported by this host version.'] };
          }
          invokeRes = await this.oauthPort.disconnectOAuth(payload);
          break;
        default:
          return { ok: false, supported: false, code: 'ERR_OAUTH_UNSUPPORTED', errors: ['MCP OAuth is not supported by this host version.'] };
      }
      const res = invokeRes;
      if (!res?.ok) {
        const rawCode = String(res?.code || res?.reason || '').trim();
        const code = sanitizeErrorCode(rawCode, fallbackCode);
        const errMsg = redactErrorMessage(res?.error || res?.reason || rawCode || fallbackMessage);
        return { ok: false, supported: true, code, errors: [errMsg] };
      }
      return {
        ok: true,
        supported: true,
        serverName: res.serverName || serverName,
        ...mapSuccess(res),
      };
    } catch (err) {
      const code = sanitizeErrorCode(err?.code, fallbackCode);
      const errMsg = redactErrorMessage(err?.message || fallbackMessage);
      return { ok: false, supported: true, code, errors: [errMsg] };
    }
  }

  async startServerOAuth({ serverName, openBrowser, mode } = {}) {
    const nameCheck = validateServerName(serverName);
    if (!nameCheck.ok) {
      return { ok: false, supported: this.supportsOAuth(), code: ERROR_CODES.VALIDATION_ERROR, errors: nameCheck.errors };
    }
    const result = await this._runOAuthPortAction(
      'startOAuthSignIn',
      serverName,
      { serverName, openBrowser, mode },
      'ERR_OAUTH_START_FAILED',
      'Failed to start MCP OAuth sign-in.',
      (res) => ({
        mode: typeof res.mode === 'string' && res.mode.trim() ? res.mode.trim() : null,
        rawAuthUrl: res.authUrl,
        opened: Boolean(res.opened),
      })
    );
    if (!result.ok) return result;

    const { rawAuthUrl, ...rest } = result;
    if (rawAuthUrl === undefined || rawAuthUrl === null || rawAuthUrl === '') {
      return { ...rest, authUrl: null };
    }
    const normalizedAuthUrl = normalizeSafeOAuthUrl(rawAuthUrl);
    if (!normalizedAuthUrl) {
      return {
        ok: false,
        supported: true,
        code: 'ERR_OAUTH_INVALID_URL',
        errors: ['OAuth provider returned an invalid or unsafe authorization URL.'],
      };
    }
    return { ...rest, authUrl: normalizedAuthUrl };
  }

  async completeServerOAuth({ serverName, authorizationCode } = {}) {
    const nameCheck = validateServerName(serverName);
    if (!nameCheck.ok) {
      return { ok: false, supported: this.supportsOAuth(), code: ERROR_CODES.VALIDATION_ERROR, errors: nameCheck.errors };
    }
    const cleanCode = typeof authorizationCode === 'string' ? authorizationCode.trim() : '';
    if (!cleanCode) {
      return {
        ok: false,
        supported: this.supportsOAuth(),
        code: ERROR_CODES.VALIDATION_ERROR,
        errors: ['Authorization code is required.'],
      };
    }
    return this._runOAuthPortAction(
      'completeOAuthSignIn',
      serverName,
      { serverName, authorizationCode: cleanCode },
      'ERR_OAUTH_COMPLETE_FAILED',
      'Failed to complete MCP OAuth sign-in.',
      (res) => extractHostRefreshMeta(res)
    );
  }

  async disconnectServerOAuth({ serverName, account } = {}) {
    const nameCheck = validateServerName(serverName);
    if (!nameCheck.ok) {
      return { ok: false, supported: this.supportsOAuth(), code: ERROR_CODES.VALIDATION_ERROR, errors: nameCheck.errors };
    }
    return this._runOAuthPortAction(
      'disconnectOAuth',
      serverName,
      { serverName, account },
      'ERR_OAUTH_DISCONNECT_FAILED',
      'Failed to disconnect MCP OAuth session.',
      (res) => extractHostRefreshMeta(res)
    );
  }
}
