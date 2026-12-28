/**
 * AddonContextV3 Runtime Adapter (`src/adapters/antigravity/renderer/host-runtime.mjs`).
 *
 * SOLID Boundaries:
 * - SRP: Validates `AddonContextV3` (`apiVersion === 3`), branches strictly on abstract
 *   `ctx.env.surface` / `ctx.env.layoutMode` / `ctx.env.capabilities.hasConfigBridge` (zero
 *   `hostProfileId`, zero raw DOM scraping, zero `window.localStorage`), manages `ctx.storage`
 *   language persistence, and exposes a narrow capability facade to UI adapters.
 * - DIP: `mcp-v3-shell.mjs` and `native-mcp-panel.mjs` depend on this capability port rather
 *   than host internals.
 */

import { McpManagerService } from '../../../core/manager-service.mjs';
import { ADDON_SURFACES, CONFIG_STORE_MODES } from '../../../core/model.mjs';
import { redactErrorMessage } from '../../../core/secret-redactor.mjs';
import { isStrictSemver } from '../../../core/validator.mjs';
import {
  createHostBridgeConfigStore,
  createHostBridgeOAuthPort,
  createHostBridgeRuntimeInspector,
  resolveHostConfigBridge,
} from './host-config-store.mjs';
import { STORAGE_DRAFT_KEY, createStorageDraftConfigStore } from './storage-draft-config-store.mjs';

export const LANG_STORAGE_KEY = 'lang';
export const REMOTE_BRIDGE_CHANGED_EVENT = 'host:remote-bridge-changed';

/**
 * Normalizes a BCP-47 locale string into a supported UI language code (`"ko"`, `"en"`, or `""`).
 *
 * @param {unknown} raw
 * @returns {'ko' | 'en' | ''}
 */
export function normalizeLangCode(raw) {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'ko' || val.startsWith('ko-') || val.startsWith('ko_')) return 'ko';
  if (val === 'en' || val.startsWith('en-') || val.startsWith('en_')) return 'en';
  return '';
}

/**
 * Creates a visibility-aware bounded polling scheduler that pauses while hidden and resumes immediately when visible.
 *
 * @param {{ runtime?: Record<string, unknown>, intervalMs?: number, maxAttempts?: number, isActive?: () => boolean, onTick: (ctx: { target: unknown, attempts: number, isLastAttempt: boolean, isCurrent: () => boolean }) => Promise<boolean> | boolean }} options
 * @returns {Readonly<{ start: (nextTarget: unknown) => void, stop: () => void, onVisibility: (visible: boolean) => void }>}
 */
export function createVisibilityAwarePoller({
  runtime,
  intervalMs = 1500,
  maxAttempts = 6,
  isActive = () => true,
  onTick,
}) {
  let timer = null;
  let target = null;
  let attempts = 0;
  let paused = false;
  let inFlightGen = null;
  let generation = 0;

  function scheduleTimeout(fn, delayMs) {
    if (typeof fn !== 'function') {
      throw new TypeError('ERR_INVALID_TIMER_CALLBACK');
    }
    return typeof runtime?.setTimeout === 'function'
      ? runtime.setTimeout(() => fn(), delayMs)
      : setTimeout(() => fn(), delayMs);
  }

  function cancelTimeout(id) {
    if (typeof runtime?.clearTimeout === 'function') {
      runtime.clearTimeout(id);
    } else {
      clearTimeout(id);
    }
  }

  function isHostVisible() {
    return typeof runtime?.isVisible === 'function' ? runtime.isVisible() !== false : true;
  }

  function stop() {
    generation += 1;
    if (timer !== null) {
      cancelTimeout(timer);
      timer = null;
    }
    target = null;
    attempts = 0;
    paused = false;
    inFlightGen = null;
  }

  function scheduleNext(expectedTarget, expectedGen) {
    if (!isActive() || generation !== expectedGen || target !== expectedTarget) return;
    if (!isHostVisible()) {
      paused = true;
      return;
    }
    paused = false;
    timer = scheduleTimeout(() => {
      timer = null;
      void tick(expectedTarget, expectedGen);
    }, Math.max(10, Number(intervalMs) || 1500));
  }

  async function tick(expectedTarget, expectedGen) {
    if (
      !isActive() ||
      generation !== expectedGen ||
      target !== expectedTarget ||
      inFlightGen === expectedGen ||
      attempts >= maxAttempts
    ) {
      return;
    }
    if (!isHostVisible()) {
      paused = true;
      return;
    }
    inFlightGen = expectedGen;
    try {
      attempts += 1;
      let done = false;
      try {
        done = Boolean(
          await onTick({
            target: expectedTarget,
            attempts,
            isLastAttempt: attempts >= maxAttempts,
            isCurrent: () => isActive() && generation === expectedGen && target === expectedTarget,
          })
        );
      } catch (tickErr) {
        if (typeof console !== 'undefined' && typeof console.warn === 'function') {
          console.warn(
            '[antigravity-mcp-manager] visibility poller stopped on tick error:',
            tickErr?.code || tickErr?.name || 'ERR_POLLER_TICK_FAILED'
          );
        }
        if (generation === expectedGen && target === expectedTarget) {
          stop();
        }
        return;
      }
      if (!isActive() || generation !== expectedGen || target !== expectedTarget) {
        return;
      }
      if (done || attempts >= maxAttempts) {
        stop();
        return;
      }
      scheduleNext(expectedTarget, expectedGen);
    } finally {
      if (inFlightGen === expectedGen) {
        inFlightGen = null;
      }
    }
  }

  function start(nextTarget) {
    stop();
    if (!isActive() || maxAttempts <= 0) return;
    target = nextTarget;
    attempts = 0;
    scheduleNext(nextTarget, generation);
  }

  function onVisibility(visible) {
    if (!isActive() || target === null) return;
    if (visible === false) {
      if (timer !== null) {
        cancelTimeout(timer);
        timer = null;
      }
      paused = true;
      return;
    }
    if (visible === true && (paused || timer !== null)) {
      if (timer !== null) {
        cancelTimeout(timer);
        timer = null;
      }
      paused = false;
      void tick(target, generation);
    }
  }

  return Object.freeze({ start, stop, onVisibility });
}

/**
 * Validates that `ctx` conforms to the required `AddonContextV3` (`apiVersion === 3`) capability shape.
 *
 * @param {unknown} ctx
 * @returns {Record<string, unknown>}
 */
export function assertAddonContextV3(ctx) {
  if (!ctx || typeof ctx !== 'object') {
    throw new Error('ERR_MISSING_ADDON_CONTEXT_V3');
  }
  if (ctx.apiVersion !== 3) {
    throw new Error(`ERR_UNSUPPORTED_ADDON_API_VERSION:${String(ctx.apiVersion)}`);
  }
  if (!ctx.meta || typeof ctx.meta !== 'object') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:meta');
  if (!ctx.env || typeof ctx.env !== 'object') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:env');
  if (!ctx.ui || typeof ctx.ui !== 'object') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:ui');
  if (!ctx.storage || typeof ctx.storage !== 'object') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:storage');
  if (!ctx.i18n || typeof ctx.i18n !== 'object') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:i18n');
  if (!ctx.theme || typeof ctx.theme !== 'object') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:theme');
  if (!ctx.lifecycle || typeof ctx.lifecycle !== 'object') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:lifecycle');
  if (typeof ctx.ui.openPanel !== 'function') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:ui.openPanel');
  if (typeof ctx.ui.openModal !== 'function') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:ui.openModal');
  if (typeof ctx.ui.registerSettingsPage !== 'function') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:ui.registerSettingsPage');
  if (typeof ctx.ui.registerStatusItem !== 'function') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:ui.registerStatusItem');
  if (typeof ctx.ui.registerCommand !== 'function') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:ui.registerCommand');
  if (typeof ctx.ui.showToast !== 'function') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:ui.showToast');
  if (typeof ctx.ui.confirm !== 'function') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:ui.confirm');
  if (typeof ctx.storage.get !== 'function') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:storage.get');
  if (typeof ctx.storage.set !== 'function') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:storage.set');
  if (typeof ctx.storage.onDidChange !== 'function') throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:storage.onDidChange');
  if (typeof ctx.lifecycle.onDispose !== 'function') {
    throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:lifecycle.onDispose');
  }
  return ctx;
}

/**
 * Creates the capability facade wrapping `AddonContextV3` for `mcp-v3-shell.mjs` and `native-mcp-panel.mjs`.
 *
 * @param {{ ctx: Record<string, unknown>, doc?: Document | null }} options
 * @returns {Readonly<Record<string, unknown>>}
 */
export function createHostRuntime({ ctx, doc = typeof document !== 'undefined' ? document : null }) {
  assertAddonContextV3(ctx);
  const v3 = ctx;
  const pluginId = String(v3.meta.pluginId || 'antigravity-mcp-manager');
  const displayName = String(v3.meta.displayName || 'Antigravity MCP Manager');
  const version = String(v3.meta.version || '7.1.0');
  const trustLevel = String(v3.meta.trustLevel || 'restricted');
  const surface = v3.env.surface === ADDON_SURFACES.REMOTE_WEB ? ADDON_SURFACES.REMOTE_WEB : ADDON_SURFACES.DESKTOP;
  const hostVersion =
    typeof v3.env.hostVersion === 'string' && v3.env.hostVersion.trim() ? v3.env.hostVersion.trim() : null;

  let savedLang = '';

  function warnRuntime(context, err, fallbackCode) {
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn(`[antigravity-mcp-manager] ${context}:`, err?.code || err?.name || fallbackCode);
    }
  }

  function detectDefaultLang() {
    try {
      const locale =
        typeof v3.i18n.getLanguage === 'function'
          ? v3.i18n.getLanguage()
          : typeof v3.i18n.getLocale === 'function'
            ? v3.i18n.getLocale()
            : 'en';
      return normalizeLangCode(locale) || 'en';
    } catch (err) {
      warnRuntime('failed to detect host locale', err, 'ERR_LOCALE_DETECT_FAILED');
      return 'en';
    }
  }

  function readSavedLang() {
    return savedLang;
  }

  function resolveEffectiveLang() {
    if (savedLang === 'ko' || savedLang === 'en') return savedLang;
    return detectDefaultLang();
  }

  async function loadSavedLang() {
    try {
      const stored = await v3.storage.get(LANG_STORAGE_KEY);
      savedLang = normalizeLangCode(stored);
    } catch (err) {
      // Fall back to host locale while preserving observability of storage read failures
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn('[antigravity-mcp-manager] failed to load saved locale:', err?.code || 'ERR_STORAGE_READ_FAILED');
      }
    }
    return resolveEffectiveLang();
  }

  function writeSavedLang(lang) {
    const norm = normalizeLangCode(lang);
    if (!norm) return false;
    savedLang = norm;
    if (typeof v3.i18n.setLocale === 'function') {
      try {
        v3.i18n.setLocale(norm, { persist: true });
      } catch (err) {
        if (typeof console !== 'undefined' && typeof console.warn === 'function') {
          console.warn('[antigravity-mcp-manager] failed to sync host locale:', err?.code || 'ERR_LOCALE_SYNC_FAILED');
        }
      }
    }
    try {
      Promise.resolve(v3.storage.set(LANG_STORAGE_KEY, norm)).catch((err) => {
        warnRuntime('failed to persist locale', err, 'ERR_STORAGE_WRITE_FAILED');
      });
      return true;
    } catch (err) {
      warnRuntime('failed to schedule locale persistence', err, 'ERR_STORAGE_WRITE_FAILED');
      return false;
    }
  }

  function getSurface() {
    return surface;
  }

  function getLayoutMode() {
    return String(v3.env.layoutMode || ADDON_SURFACES.DESKTOP);
  }

  function hasConfigBridge() {
    return Boolean(resolveHostConfigBridge(v3));
  }

  function getRemoteBridgeState() {
    if (typeof v3.env.getRemoteBridgeState === 'function') {
      try {
        const st = v3.env.getRemoteBridgeState();
        if (st && typeof st === 'object') {
          return {
            available: Boolean(st.available),
            connected: Boolean(st.connected),
            baseUrl: typeof st.baseUrl === 'string' && st.baseUrl.trim() ? st.baseUrl.trim() : null,
          };
        }
      } catch (err) {
        warnRuntime('getRemoteBridgeState failed', err, 'ERR_REMOTE_BRIDGE_STATE_FAILED');
      }
    }
    const connected = Boolean(v3.env?.capabilities?.hasRemoteHostBridge === true);
    return {
      available: surface === ADDON_SURFACES.REMOTE_WEB && hasConfigBridge(),
      connected,
      baseUrl: null,
    };
  }

  function hasRemoteHostBridge() {
    return getRemoteBridgeState().connected;
  }

  function getConfigStoreMode() {
    if (surface === ADDON_SURFACES.REMOTE_WEB) {
      if (hasConfigBridge()) {
        return hasRemoteHostBridge() ? CONFIG_STORE_MODES.HOST_BRIDGE : CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED;
      }
      return CONFIG_STORE_MODES.REMOTE_DRAFT;
    }
    return hasConfigBridge() ? CONFIG_STORE_MODES.HOST_BRIDGE : CONFIG_STORE_MODES.REMOTE_DRAFT;
  }

  function onRemoteBridgeChange(cb) {
    if (typeof cb !== 'function') return () => {};
    if (typeof v3.env.onRemoteBridgeChange === 'function') {
      return v3.env.onRemoteBridgeChange((state) => {
        cb(state && typeof state === 'object' ? state : {});
      });
    }
    if (!v3.events || typeof v3.events.on !== 'function') {
      return () => {};
    }
    return v3.events.on(REMOTE_BRIDGE_CHANGED_EVENT, (payload) => {
      cb(payload && typeof payload === 'object' ? payload : {});
    });
  }

  function redactText(text) {
    const coreRedacted = redactErrorMessage(text);
    if (typeof v3.security?.redactText === 'function') {
      try {
        const hostRedacted = v3.security.redactText(coreRedacted);
        if (typeof hostRedacted === 'string') return hostRedacted;
      } catch (err) {
        warnRuntime('host security.redactText failed', err, 'ERR_HOST_REDACT_FAILED');
      }
    }
    return coreRedacted;
  }

  function openHostBridgeDialog() {
    if (typeof v3.ui.openHostBridgeDialog !== 'function') {
      return { ok: false, reason: 'ERR_HOST_BRIDGE_DIALOG_UNSUPPORTED' };
    }
    try {
      const res = v3.ui.openHostBridgeDialog();
      return { ok: Boolean(res?.ok), reason: res?.reason || null };
    } catch (err) {
      return { ok: false, reason: redactText(err?.message || 'ERR_HOST_BRIDGE_DIALOG_FAILED') };
    }
  }

  async function openExternal(url) {
    if (typeof v3.env.openExternal !== 'function') {
      return { ok: false, reason: 'ERR_OPEN_EXTERNAL_UNSUPPORTED' };
    }
    try {
      const res = await v3.env.openExternal(String(url || ''));
      return { ok: Boolean(res?.ok), reason: res?.reason || null };
    } catch (err) {
      return { ok: false, reason: redactText(err?.message || 'ERR_OPEN_EXTERNAL_FAILED') };
    }
  }

  async function writeClipboardText(text) {
    if (typeof v3.clipboard?.writeText !== 'function') {
      return { ok: false, reason: 'ERR_CLIPBOARD_UNSUPPORTED' };
    }
    try {
      const res = await v3.clipboard.writeText(String(text ?? ''));
      return { ok: Boolean(res?.ok), reason: res?.reason || null };
    } catch (err) {
      return { ok: false, reason: redactText(err?.message || 'ERR_CLIPBOARD_WRITE_FAILED') };
    }
  }

  async function exportText(opts) {
    if (typeof v3.files?.exportText !== 'function') {
      return { ok: false, reason: 'ERR_FILES_EXPORT_UNSUPPORTED' };
    }
    try {
      const res = await v3.files.exportText(opts);
      return {
        ok: Boolean(res?.ok),
        ...(typeof res?.filename === 'string' ? { filename: res.filename } : {}),
        reason: res?.reason || null,
      };
    } catch (err) {
      return { ok: false, reason: redactText(err?.message || 'ERR_FILES_EXPORT_FAILED') };
    }
  }

  async function importText(opts) {
    if (typeof v3.files?.importText !== 'function') {
      return { ok: false, reason: 'ERR_FILES_IMPORT_UNSUPPORTED' };
    }
    try {
      const res = await v3.files.importText(opts);
      return {
        ok: Boolean(res?.ok),
        cancelled: Boolean(res?.cancelled),
        ...(typeof res?.name === 'string' ? { name: res.name } : {}),
        ...(typeof res?.size === 'number' ? { size: res.size } : {}),
        ...(typeof res?.text === 'string' ? { text: res.text } : {}),
        reason: res?.reason || null,
      };
    } catch (err) {
      return { ok: false, reason: redactText(err?.message || 'ERR_FILES_IMPORT_FAILED') };
    }
  }

  function hasSectionTarget(targetId) {
    if (typeof v3.ui.hasSectionTarget !== 'function') return true;
    try {
      return Boolean(v3.ui.hasSectionTarget(targetId));
    } catch (err) {
      warnRuntime('hasSectionTarget check failed', err, 'ERR_SECTION_TARGET_FAILED');
      return false;
    }
  }

  function hasUpdates() {
    return Boolean(v3.updates && typeof v3.updates.getStatus === 'function');
  }

  function sanitizeHostVersion(rawVer) {
    if (typeof rawVer !== 'string') return null;
    const trimmed = rawVer.trim();
    if (!trimmed) return null;
    if (isStrictSemver(trimmed)) return trimmed;
    return redactText(trimmed);
  }

  function normalizeHostUpdateSummary(rawHost) {
    if (!rawHost || typeof rawHost !== 'object') return null;
    return {
      currentVersion: sanitizeHostVersion(rawHost.currentVersion),
      latestVersion: sanitizeHostVersion(rawHost.latestVersion),
      updateAvailable: Boolean(rawHost.updateAvailable),
      restartRequired: Boolean(rawHost.restartRequired),
      stagedVersion: sanitizeHostVersion(rawHost.stagedVersion),
    };
  }

  function normalizeUpdateStatus(res, fallbackReason = null) {
    const outer = res && typeof res === 'object' ? res : {};
    const inner = outer.plugin && typeof outer.plugin === 'object' ? outer.plugin : null;
    const raw = inner ? { ...outer, ...inner } : outer;
    const hostSummary = normalizeHostUpdateSummary(
      (inner && inner.host && typeof inner.host === 'object' ? inner.host : null) ||
        (outer.host && typeof outer.host === 'object' ? outer.host : null)
    );
    const supported = raw.supported !== false && fallbackReason !== 'ERR_UPDATES_UNSUPPORTED';
    return {
      ok: raw.ok !== undefined ? Boolean(raw.ok) : Boolean(inner),
      supported,
      pluginId: typeof raw.pluginId === 'string' && raw.pluginId ? raw.pluginId : pluginId,
      currentVersion: typeof raw.currentVersion === 'string' ? raw.currentVersion : version,
      latestVersion: typeof raw.latestVersion === 'string' ? raw.latestVersion : version,
      updateAvailable: Boolean(supported && raw.updateAvailable),
      releaseTag: typeof raw.releaseTag === 'string' ? raw.releaseTag : null,
      releaseUrl: typeof raw.releaseUrl === 'string' ? raw.releaseUrl : null,
      publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt : null,
      source: typeof raw.source === 'string' ? raw.source : null,
      trustedSource: Boolean(raw.trustedSource),
      reason: raw.reason ? redactText(raw.reason) : fallbackReason,
      checkedAt: typeof raw.checkedAt === 'string' ? raw.checkedAt : null,
      pendingTrustApproval: Boolean(raw.pendingTrustApproval),
      ...(hostSummary ? { host: hostSummary } : {}),
    };
  }

  async function callUpdateStatusMethod(methodName, failReason) {
    const isCheck = methodName === 'check';
    const hasMethod = isCheck
      ? Boolean(v3.updates && typeof v3.updates.check === 'function')
      : Boolean(v3.updates && typeof v3.updates.getStatus === 'function');
    if (!hasMethod) {
      return normalizeUpdateStatus({ ok: false, supported: false }, 'ERR_UPDATES_UNSUPPORTED');
    }
    try {
      const res = isCheck ? await v3.updates.check() : await v3.updates.getStatus();
      return normalizeUpdateStatus(res);
    } catch (err) {
      return normalizeUpdateStatus(
        { ok: false, supported: getSurface() === ADDON_SURFACES.DESKTOP },
        redactText(err?.message || failReason)
      );
    }
  }

  function getUpdateStatus() {
    return callUpdateStatusMethod('getStatus', 'ERR_UPDATE_STATUS_FAILED');
  }

  function checkForUpdates() {
    return callUpdateStatusMethod('check', 'ERR_UPDATE_CHECK_FAILED');
  }

  async function requestSelfUpdate() {
    if (!v3.updates || typeof v3.updates.requestUpdate !== 'function') {
      return {
        ok: false,
        supported: false,
        applied: false,
        pluginId,
        version,
        requiresTrustApproval: false,
        requiresHostApproval: false,
        expandedPermissions: [],
        liveRendererBundleSha256: null,
        verifiedTier: null,
        signatureVerified: false,
        reason: 'ERR_UPDATES_UNSUPPORTED',
      };
    }
    try {
      const res = await v3.updates.requestUpdate();
      const raw = res && typeof res === 'object' ? res : {};
      return {
        ok: Boolean(raw.ok),
        supported: raw.supported !== false,
        applied: Boolean(raw.applied),
        pluginId: typeof raw.pluginId === 'string' && raw.pluginId ? raw.pluginId : pluginId,
        version: typeof raw.version === 'string' ? raw.version : null,
        requiresTrustApproval: Boolean(raw.requiresTrustApproval),
        requiresHostApproval: Boolean(raw.requiresHostApproval),
        expandedPermissions: Array.isArray(raw.expandedPermissions)
          ? raw.expandedPermissions.map((item) => {
              const s = String(item || '').trim();
              return /^[A-Za-z0-9_.:/-]{1,80}$/.test(s) ? s : redactText(s);
            })
          : [],
        liveRendererBundleSha256:
          typeof raw.liveRendererBundleSha256 === 'string' ? raw.liveRendererBundleSha256 : null,
        verifiedTier: typeof raw.verifiedTier === 'string' ? raw.verifiedTier : null,
        signatureVerified: Boolean(raw.signatureVerified),
        reason: raw.reason ? redactText(raw.reason) : null,
      };
    } catch (err) {
      return {
        ok: false,
        supported: getSurface() === ADDON_SURFACES.DESKTOP,
        applied: false,
        pluginId,
        version: null,
        requiresTrustApproval: false,
        requiresHostApproval: false,
        expandedPermissions: [],
        liveRendererBundleSha256: null,
        verifiedTier: null,
        signatureVerified: false,
        reason: redactText(err?.message || 'ERR_UPDATE_APPLY_FAILED'),
      };
    }
  }

  function onUpdateStatusChange(cb) {
    if (typeof cb !== 'function' || !v3.updates || typeof v3.updates.onStatusChange !== 'function') {
      return () => {};
    }
    return v3.updates.onStatusChange((status) => {
      cb(normalizeUpdateStatus(status));
    });
  }

  function createConfigService() {
    if (hasConfigBridge()) {
      const configStore = createHostBridgeConfigStore(v3);
      const runtimeInspector = createHostBridgeRuntimeInspector(v3);
      const oauthPort = createHostBridgeOAuthPort(v3);
      return new McpManagerService({ configStore, runtimeInspector, oauthPort });
    }
    const configStore = createStorageDraftConfigStore(v3.storage, { key: STORAGE_DRAFT_KEY });
    return new McpManagerService({ configStore });
  }

  function createStyleElementSafe(cssText) {
    if (typeof v3.ui.createStyleElementSafe === 'function') {
      return v3.ui.createStyleElementSafe(cssText);
    }
    if (!doc || typeof doc.createElement !== 'function') return null;
    const styleEl = doc.createElement('style');
    styleEl.textContent = String(cssText || '');
    return styleEl;
  }

  function showToast(opts) {
    try {
      return v3.ui.showToast(opts);
    } catch (err) {
      warnRuntime('showToast failed', err, 'ERR_SHOW_TOAST_FAILED');
      return { id: '', dismiss() {} };
    }
  }

  async function confirm(opts) {
    try {
      return Boolean(await v3.ui.confirm(opts));
    } catch (err) {
      warnRuntime('confirm dialog failed', err, 'ERR_CONFIRM_DIALOG_FAILED');
      return false;
    }
  }

  function onStorageChange(cb) {
    if (typeof cb !== 'function') return () => {};
    return v3.storage.onDidChange((ev) => {
      if (ev && ev.key === LANG_STORAGE_KEY) {
        savedLang = normalizeLangCode(ev.newValue);
      }
      cb(ev);
    });
  }

  function onThemeChange(cb) {
    if (typeof cb !== 'function' || typeof v3.theme.onDidChange !== 'function') return () => {};
    return v3.theme.onDidChange(cb);
  }

  function onLocaleChange(cb) {
    if (typeof cb !== 'function' || !v3.i18n || typeof v3.i18n.onDidChange !== 'function') return () => {};
    return v3.i18n.onDidChange((nextLocale) => {
      const norm = normalizeLangCode(nextLocale);
      if (norm && savedLang !== norm) {
        savedLang = norm;
        try {
          Promise.resolve(v3.storage.set(LANG_STORAGE_KEY, norm)).catch((err) => {
            warnRuntime('failed to sync locale change to storage', err, 'ERR_STORAGE_WRITE_FAILED');
          });
        } catch (err) {
          warnRuntime('failed to schedule locale change sync', err, 'ERR_STORAGE_WRITE_FAILED');
        }
      }
      cb(norm || nextLocale);
    });
  }

  async function getStorageQuota() {
    if (typeof v3.storage.getQuota !== 'function') return null;
    try {
      const q = await v3.storage.getQuota();
      if (!q || typeof q !== 'object') return null;
      const usedBytes = Number(q.usedBytes);
      const maxBytes = Number(q.maxBytes);
      if (!Number.isFinite(usedBytes) || !Number.isFinite(maxBytes) || maxBytes <= 0) return null;
      const remainingBytes = Number.isFinite(Number(q.remainingBytes))
        ? Math.max(0, Number(q.remainingBytes))
        : Math.max(0, maxBytes - usedBytes);
      const keyCount = Number.isFinite(Number(q.keyCount)) ? Math.max(0, Number(q.keyCount)) : 0;
      return { usedBytes: Math.max(0, usedBytes), maxBytes, remainingBytes, keyCount };
    } catch (err) {
      warnRuntime('failed to read storage quota', err, 'ERR_STORAGE_QUOTA_FAILED');
      return null;
    }
  }

  function getStoragePersistenceMode() {
    if (typeof v3.storage.getPersistenceMode !== 'function') return null;
    try {
      const mode = v3.storage.getPersistenceMode();
      return typeof mode === 'string' && mode.trim() ? mode.trim() : null;
    } catch (err) {
      warnRuntime('failed to read storage persistence mode', err, 'ERR_STORAGE_MODE_FAILED');
      return null;
    }
  }

  function isVisible() {
    return typeof v3.lifecycle.isVisible === 'boolean' ? v3.lifecycle.isVisible : true;
  }

  function onVisibilityChange(cb) {
    if (typeof cb !== 'function' || typeof v3.lifecycle.onVisibilityChange !== 'function') return () => {};
    return v3.lifecycle.onVisibilityChange((ev) => {
      cb({
        visible: typeof ev?.visible === 'boolean' ? ev.visible : isVisible(),
        reason: typeof ev?.reason === 'string' ? ev.reason : 'visibilitychange',
      });
    });
  }

  function createDisposableStore() {
    if (typeof v3.lifecycle.createDisposableStore === 'function') {
      return v3.lifecycle.createDisposableStore();
    }
    const entries = new Map();
    let storeDisposed = false;
    const disposeEntry = (d) => {
      try {
        if (typeof d === 'function') d();
        else if (typeof d?.dispose === 'function') d.dispose();
        else if (typeof d?.unregister === 'function') d.unregister();
      } catch (err) {
        warnRuntime('disposable teardown failed', err, 'ERR_DISPOSE_FAILED');
      }
    };
    return Object.freeze({
      get isDisposed() {
        return storeDisposed;
      },
      add(disposable) {
        if (!disposable) return disposable;
        if (storeDisposed) {
          disposeEntry(disposable);
          return disposable;
        }
        entries.set(Symbol('disposable'), disposable);
        return disposable;
      },
      dispose() {
        if (storeDisposed) return;
        storeDisposed = true;
        const snapshot = Array.from(entries.values()).reverse();
        entries.clear();
        for (const item of snapshot) {
          disposeEntry(item);
        }
      },
    });
  }

  function registerSectionAction(spec) {
    if (typeof v3.ui.registerSectionAction !== 'function') return null;
    return v3.ui.registerSectionAction(spec);
  }

  return Object.freeze({
    apiVersion: 3,
    pluginId,
    displayName,
    version,
    trustLevel,
    hostVersion,
    getSurface,
    getLayoutMode,
    hasConfigBridge,
    hasRemoteHostBridge,
    getRemoteBridgeState,
    getConfigStoreMode,
    createConfigService,
    getStorageQuota,
    getStoragePersistenceMode,
    readSavedLang,
    loadSavedLang,
    writeSavedLang,
    resolveEffectiveLang,
    showToast,
    confirm,
    openHostBridgeDialog,
    canOpenHostBridgeDialog: () => typeof v3.ui.openHostBridgeDialog === 'function',
    openExternal,
    canOpenExternal: () => typeof v3.env.openExternal === 'function',
    writeClipboardText,
    hasClipboardWrite: () => typeof v3.clipboard?.writeText === 'function',
    exportText,
    hasFilesExport: () => typeof v3.files?.exportText === 'function',
    importText,
    hasFilesImport: () => typeof v3.files?.importText === 'function',
    redactText,
    registerCommand: (commandId, spec) => v3.ui.registerCommand(commandId, spec),
    registerStatusItem: (spec) => v3.ui.registerStatusItem(spec),
    registerSectionAction,
    hasSectionTarget,
    hasUpdates,
    getUpdateStatus,
    checkForUpdates,
    requestSelfUpdate,
    onUpdateStatusChange,
    registerSettingsPage: (spec) => v3.ui.registerSettingsPage(spec),
    openPanel: (opts) => v3.ui.openPanel(opts),
    openModal: (opts) => v3.ui.openModal(opts),
    openPopup: (opts) => v3.ui.openPopup(opts),
    createStyleElementSafe,
    getThemeMode: () => (typeof v3.theme.getMode === 'function' ? v3.theme.getMode() : 'dark'),
    onThemeChange,
    onLocaleChange,
    onStorageChange,
    onRemoteBridgeChange,
    isVisible,
    onVisibilityChange,
    createDisposableStore,
    signal: v3.lifecycle.signal || null,
    onDispose: (fn) => v3.lifecycle.onDispose(fn),
    whenDomReady: () =>
      typeof v3.lifecycle.whenDomReady === 'function'
        ? Promise.resolve(v3.lifecycle.whenDomReady())
        : Promise.resolve(true),
    setTimeout: (fn, delayMs) => {
      if (typeof fn !== 'function') {
        throw new TypeError('ERR_INVALID_TIMER_CALLBACK');
      }
      return typeof v3.lifecycle.setTimeout === 'function'
        ? v3.lifecycle.setTimeout(() => fn(), delayMs)
        : globalThis.setTimeout(() => fn(), delayMs);
    },
    clearTimeout: (id) =>
      typeof v3.lifecycle.clearTimeout === 'function'
        ? v3.lifecycle.clearTimeout(id)
        : globalThis.clearTimeout(id),
    setInterval: (fn, intervalMs) => {
      if (typeof fn !== 'function') {
        throw new TypeError('ERR_INVALID_TIMER_CALLBACK');
      }
      return typeof v3.lifecycle.setInterval === 'function'
        ? v3.lifecycle.setInterval(() => fn(), intervalMs)
        : globalThis.setInterval(() => fn(), intervalMs);
    },
    clearInterval: (id) =>
      typeof v3.lifecycle.clearInterval === 'function'
        ? v3.lifecycle.clearInterval(id)
        : globalThis.clearInterval(id),
    addManagedListener: (target, type, listener, opts) => {
      if (typeof v3.lifecycle.addManagedListener === 'function') {
        return v3.lifecycle.addManagedListener(target, type, listener, opts);
      }
      if (target && typeof target.addEventListener === 'function') {
        target.addEventListener(type, listener, opts);
        return () => {
          try {
            target.removeEventListener(type, listener, opts);
          } catch (err) {
            warnRuntime('listener removal failed', err, 'ERR_LISTENER_REMOVE_FAILED');
          }
        };
      }
      return () => {};
    },
    runSafe: (fn) => (typeof v3.lifecycle.runSafe === 'function' ? v3.lifecycle.runSafe(fn) : fn()),
  });
}
