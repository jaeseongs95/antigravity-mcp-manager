/**
 * Native Shadow DOM MCP Manager CRUD Panel (`src/adapters/antigravity/renderer/native-mcp-panel.mjs`).
 *
 * SOLID Boundaries:
 * - SRP: Renders the full interactive MCP Manager UI (Global CRUD, Stdio confirmation gate,
 *   Declarative Smart Paste, Raw JSON with CAS conflict & backup restore, Read-Only Plugin
 *   list + Clone to Global, Legacy import, EN/KO switcher) inside Shadow DOM with ZERO
 *   unsafe HTML injection or dynamic script execution sinks (DOM APIs + textContent only).
 * - DIP: Consumes `McpManagerService` via `runtime.createConfigService()` (backed by
 *   `HostBridgeConfigStore`), remaining completely decoupled from Electron IPC or filesystem.
 */

import { redactArgsList, redactErrorMessage, redactUrl } from '../../../core/secret-redactor.mjs';
import { ADDON_SURFACES, CONFIG_STORE_MODES, ERROR_CODES, MCP_SERVER_STATUS, OAUTH_SIGN_IN_MODES, TRANSPORT_KINDS } from '../../../core/model.mjs';
import {
  CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED_CODE,
  isRemoteBridgeDisconnectedReason,
  normalizeSafeOAuthUrl,
} from './host-config-store.mjs';
import { createVisibilityAwarePoller } from './host-runtime.mjs';
import {
  NATIVE_PANEL_ATTR,
  createDomBuilder,
  isImeComposing,
  setSafeElementAttr,
} from './native-panel-dom.mjs';
import {
  NATIVE_PANEL_I18N,
  resolveRuntimeStatusPresentation,
  translatePanelKey,
  translatePanelKeyArgs,
} from './native-panel-i18n.mjs';
import {
  renderBackupsCardView,
  renderBannersView,
  renderConfigCorruptDesktopRecoveryView,
  renderEditorCardView,
  renderOAuthFlowCardView,
  renderRawEditorCardView,
  renderRemoteBridgeDisconnectedView,
  renderServerListsView,
  renderSmartPasteCardView,
  renderStdioConfirmPanelView,
  renderStoragePersistenceBadgeView,
  renderStorageQuotaBadgeView,
} from './native-panel-views.mjs';

export { NATIVE_PANEL_ATTR, NATIVE_PANEL_I18N, resolveRuntimeStatusPresentation, setSafeElementAttr };

function mapToKvRows(record) {
  const out = new Map();
  for (const [key, value] of Object.entries(record || {})) {
    out.set(Symbol('kv'), { key, value });
  }
  return out;
}

function formatServerCodePreview(server) {
  if (!server) return '';
  const spec = server.spec && typeof server.spec === 'object' ? server.spec : server;
  if (server.transport === TRANSPORT_KINDS.STDIO || spec.command) {
    const cmd = typeof spec.command === 'string' ? spec.command : '';
    const args = Array.isArray(spec.args) ? spec.args : [];
    return [cmd, ...redactArgsList(args)].filter(Boolean).join(' ').trim();
  }
  const endpoint =
    typeof spec.url === 'string' && spec.url
      ? spec.url
      : typeof spec.serverUrl === 'string'
        ? spec.serverUrl
        : '';
  return redactUrl(endpoint);
}

/**
 * Mounts the full Tier-3 Shadow DOM MCP Manager CRUD panel onto a host-managed canvas container.
 *
 * @param {{ runtime: Record<string, unknown>, service: Record<string, unknown>, mode?: string | null, surface?: string, inline?: boolean, showLangSwitch?: boolean, onLangChange?: (lang: string) => void, onSnapshotChange?: (snapshot: Record<string, unknown>) => void, onRemoteBridgeDisconnect?: () => void, doc?: Document, win?: Window | null, oauthPollIntervalMs?: number, oauthPollMaxAttempts?: number, serverRefreshPollIntervalMs?: number, serverRefreshPollMaxAttempts?: number }} options
 * @returns {Readonly<Record<string, unknown>>}
 */
export function createNativeMcpPanel({
  runtime,
  service,
  mode = null,
  surface = 'settings',
  inline = false,
  showLangSwitch = false,
  onLangChange = () => {},
  onSnapshotChange = () => {},
  onRemoteBridgeDisconnect = () => {},
  doc = document,
  win: winOverride = null,
  oauthPollIntervalMs = 2000,
  oauthPollMaxAttempts = 30,
  serverRefreshPollIntervalMs = 1500,
  serverRefreshPollMaxAttempts = 6,
}) {
  if (!service) {
    throw new Error('ERR_MISSING_MCP_MANAGER_SERVICE');
  }

  const fixedMode =
    mode === CONFIG_STORE_MODES.REMOTE_DRAFT ||
    mode === CONFIG_STORE_MODES.HOST_BRIDGE ||
    mode === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED
      ? mode
      : null;
  const win = winOverride || doc?.defaultView || (typeof window !== 'undefined' ? window : null);

  let disposed = false;
  let remoteBridgeDisconnected = false;
  let configCorruptDesktopRecovery = false;
  let activeTab = 'servers';

  function getPanelMode() {
    const baseMode =
      fixedMode ||
      (typeof runtime.getConfigStoreMode === 'function' ? runtime.getConfigStoreMode() : CONFIG_STORE_MODES.HOST_BRIDGE);
    if (remoteBridgeDisconnected && baseMode !== CONFIG_STORE_MODES.REMOTE_DRAFT) {
      return CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED;
    }
    return baseMode;
  }

  function isRemoteDraftMode() {
    return getPanelMode() === CONFIG_STORE_MODES.REMOTE_DRAFT;
  }

  function isRemoteBridgeDisconnectedMode() {
    return getPanelMode() === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED;
  }

  function shouldShowRemoteBridgeGuide() {
    if (isRemoteBridgeDisconnectedMode()) return true;
    const isRemoteSurface = typeof runtime.getSurface === 'function' && runtime.getSurface() === ADDON_SURFACES.REMOTE_WEB;
    const connected = typeof runtime.hasRemoteHostBridge === 'function' && runtime.hasRemoteHostBridge();
    return isRemoteSurface && !connected;
  }
  let snapshot = null;
  let bannerState = null;
  let legacyDismissed = false;
  let editorState = null;
  let pendingStdioConfirm = null;
  let pastePreview = null;
  let pasteInputDraft = '';
  let smartPasteOpen = false;
  let rawDraft = '';
  let rawDraftDirty = false;
  let rawDraftBaseSha256 = null;
  let snapshotRequestSeq = 0;
  let disconnectEpoch = 0;
  let mutationToken = 0;
  let busy = false;
  let mutating = false;
  let confirmDialogBusy = false;
  let authBusyServer = null;
  let refreshBusyServer = null;
  let oauthFlowState = null;
  let storageQuota = null;
  let storageQuotaSeq = 0;
  let activeRemoteIoBarEl = null;
  let activeStorageQuotaNode = null;
  let backupsPanelOpen = false;
  let backupsLoading = false;
  let backupsRequestSeq = 0;
  let backupsList = [];
  let backupsError = '';
  let backupsErrorKey = null;
  let lastEditorTriggerTestId = null;

  function warnPanel(context, err, fallbackCode) {
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn(`[antigravity-mcp-manager] ${context}:`, err?.code || err?.name || fallbackCode);
    }
  }

  function findDescendantByTestId(node, targetId) {
    if (!node || !targetId) return null;
    if (typeof node.querySelectorAll === 'function') {
      const nodes = node.querySelectorAll('[data-testid]');
      for (let i = 0; i < nodes.length; i += 1) {
        if (nodes[i]?.getAttribute?.('data-testid') === targetId) return nodes[i];
      }
      return null;
    }
    if (typeof node.getAttribute === 'function' && node.getAttribute('data-testid') === targetId) {
      return node;
    }
    const children = node.childNodes || [];
    for (let i = 0; i < children.length; i += 1) {
      const found = findDescendantByTestId(children[i], targetId);
      if (found) return found;
    }
    return null;
  }

  function restoreFocusByTestId(testid, fallbackEl = null) {
    if (disposed) return;
    let target = testid ? findDescendantByTestId(root, testid) : null;
    if (!target && fallbackEl) {
      target = fallbackEl;
    }
    if (target && typeof target.focus === 'function') {
      target.focus();
    }
  }

  function focusLastKvKeyInput(fallbackTestId = null) {
    if (disposed) return;
    let last = null;
    if (typeof root.querySelectorAll === 'function') {
      const inputs = root.querySelectorAll('[data-kv-key-input="true"]');
      last = inputs && inputs.length > 0 ? inputs[inputs.length - 1] : null;
    }
    if (last && typeof last.focus === 'function') {
      last.focus();
      return;
    }
    if (fallbackTestId) {
      restoreFocusByTestId(fallbackTestId, btnAdd);
    }
  }
  let updateStatus = null;
  let updateChecking = false;
  let updateApplying = false;
  let unsubscribeUpdates = null;
  let unsubscribeVisibility = null;
  let unsubscribeTheme = null;

  function resolvePanelTheme(rawMode = null) {
    const candidate = rawMode && typeof rawMode === 'object' ? rawMode.mode : rawMode;
    if (candidate === 'light' || candidate === 'dark') return candidate;
    if (typeof runtime.getThemeMode === 'function') {
      try {
        return runtime.getThemeMode() === 'light' ? 'light' : 'dark';
      } catch (err) {
        warnPanel('resolvePanelTheme failed', err, 'ERR_THEME_MODE_FAILED');
        return 'dark';
      }
    }
    return 'dark';
  }

  let themeMode = resolvePanelTheme();

  function canUseUpdates() {
    const isRemoteSurface = typeof runtime.getSurface === 'function' && runtime.getSurface() === ADDON_SURFACES.REMOTE_WEB;
    if (isRemoteSurface) return false;
    if (typeof runtime.hasUpdates !== 'function' || !runtime.hasUpdates()) return false;
    return updateStatus?.supported !== false;
  }

  function getLang() {
    const resolved =
      typeof runtime.resolveEffectiveLang === 'function'
        ? runtime.resolveEffectiveLang()
        : runtime.readSavedLang();
    return resolved === 'ko' ? 'ko' : 'en';
  }

  function t(key, a, b, c) {
    return translatePanelKey(getLang(), key, a, b, c);
  }

  function tArgs(key, args) {
    return translatePanelKeyArgs(getLang(), key, args);
  }

  const el = createDomBuilder(doc);

  const root = el('section', {
    'data-agy-mcp-native-panel': 'true',
    'data-agy-mcp-surface': surface,
    'data-agy-mcp-mode': getPanelMode(),
    'data-agy-mcp-theme': themeMode,
    'data-agy-mcp-inline': inline ? 'true' : undefined,
  });
  const shell = el('div', { className: 'mcp-shell' });
  const headerEl = el('header', { className: 'mcp-header' });
  const titleGroup = el('div', { className: 'mcp-title-group' });
  const titleEl = surface === 'settings' ? el('h1', { className: 'mcp-title' }) : null;
  const statusBadge = el('span', {
    className: isRemoteBridgeDisconnectedMode()
      ? 'mcp-badge mcp-badge-warn'
      : isRemoteDraftMode()
        ? 'mcp-badge mcp-badge-info'
        : 'mcp-badge mcp-badge-ok',
    dataset: { testid: 'bridge-status-badge' },
  });
  if (titleEl) titleGroup.appendChild(titleEl);
  titleGroup.appendChild(statusBadge);

  const actionsGroup = el('div', { className: 'mcp-header-actions' });
  const langSwitch = el('div', {
    className: 'mcp-lang-switch',
    role: 'group',
    dataset: { testid: 'lang-switch' },
  });
  const btnLangEn = el(
    'button',
    {
      type: 'button',
      className: 'mcp-lang-btn',
      'data-agy-mcp-lang-btn': 'en',
    },
    'EN'
  );
  btnLangEn.addEventListener('click', (ev) => {
    ev.preventDefault();
    runtime.writeSavedLang('en');
    syncLang();
    onLangChange('en');
  });
  const btnLangKo = el(
    'button',
    {
      type: 'button',
      className: 'mcp-lang-btn',
      'data-agy-mcp-lang-btn': 'ko',
    },
    '한국어'
  );
  btnLangKo.addEventListener('click', (ev) => {
    ev.preventDefault();
    runtime.writeSavedLang('ko');
    syncLang();
    onLangChange('ko');
  });
  langSwitch.appendChild(btnLangEn);
  langSwitch.appendChild(btnLangKo);

  const btnCheckUpdates = el('button', {
    type: 'button',
    className: 'mcp-btn',
    dataset: { testid: 'btn-check-updates' },
  });
  btnCheckUpdates.addEventListener('click', () => void handleCheckUpdates());
  const btnRefresh = el('button', {
    type: 'button',
    className: 'mcp-btn',
    dataset: { testid: 'btn-refresh' },
  });
  btnRefresh.addEventListener('click', async () => {
    try {
      if (rawDraftDirty && typeof runtime.confirm === 'function') {
        const epoch = disconnectEpoch;
        const ok = await runtime.confirm({
          title: t('refresh'),
          message: t('confirmDiscardRawDraft'),
          variant: 'warning',
          confirmLabel: t('refresh'),
          cancelLabel: t('cancel'),
        });
        if (!ok || disposed || epoch !== disconnectEpoch) return;
        rawDraft = '';
        rawDraftDirty = false;
        rawDraftBaseSha256 = null;
      }
      await loadSnapshot(activeTab === 'raw', { notifyUser: true });
    } catch (err) {
      warnPanel('refresh click handler failed', err, 'ERR_PANEL_REFRESH_FAILED');
      if (!disposed) setBannerKey('error', 'loadFailed');
    }
  });
  const btnAdd = el('button', {
    type: 'button',
    className: 'mcp-btn mcp-btn-primary',
    dataset: { testid: 'btn-add-server' },
  });
  btnAdd.addEventListener('click', () => openEditorForServer(null));
  if (showLangSwitch) {
    actionsGroup.appendChild(langSwitch);
  }
  if (canUseUpdates()) {
    actionsGroup.appendChild(btnCheckUpdates);
  }
  actionsGroup.appendChild(btnRefresh);
  actionsGroup.appendChild(btnAdd);
  headerEl.appendChild(titleGroup);
  headerEl.appendChild(actionsGroup);

  function switchToTab(nextTab, { focusTab = false } = {}) {
    if (nextTab === 'raw') {
      activeTab = 'raw';
      pastePreview = null;
      scrubSensitiveState({ keepRawIfMalformed: true, keepRawIfDirty: true });
      renderAll();
      if (focusTab && typeof tabRaw.focus === 'function') {
        tabRaw.focus();
      }
      if (!rawDraftDirty && !configCorruptDesktopRecovery && !isRemoteBridgeDisconnectedMode()) {
        void loadSnapshot(true);
      }
      return;
    }
    activeTab = 'servers';
    pastePreview = null;
    scrubSensitiveState({ keepRawIfMalformed: true, keepRawIfDirty: true });
    renderAll();
    if (focusTab && typeof tabServers.focus === 'function') {
      tabServers.focus();
    }
  }

  const tabsEl = el('div', {
    className: 'mcp-tabs',
    role: 'tablist',
    'aria-label': t('tabsAria'),
  });
  tabsEl.addEventListener('keydown', (e) => {
    if (isImeComposing(e)) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const goRaw = e.key === 'End' ? true : e.key === 'Home' ? false : activeTab === 'servers';
    switchToTab(goRaw ? 'raw' : 'servers', { focusTab: true });
  });
  const tabServers = el('button', {
    type: 'button',
    id: 'mcp-tab-servers',
    className: 'mcp-tab',
    role: 'tab',
    'aria-controls': 'mcp-panel-servers',
    tabindex: '0',
    dataset: { testid: 'tab-servers' },
  });
  tabServers.addEventListener('click', () => switchToTab('servers'));
  const tabRaw = el('button', {
    type: 'button',
    id: 'mcp-tab-raw',
    className: 'mcp-tab',
    role: 'tab',
    'aria-controls': 'mcp-panel-raw',
    tabindex: '-1',
    dataset: { testid: 'tab-raw' },
  });
  tabRaw.addEventListener('click', () => switchToTab('raw'));
  tabsEl.appendChild(tabServers);
  tabsEl.appendChild(tabRaw);

  const bannerRegion = el('div', { className: 'mcp-banner-region' });
  const panelServers = el('div', {
    id: 'mcp-panel-servers',
    className: 'mcp-main-region',
    role: 'tabpanel',
    'aria-labelledby': 'mcp-tab-servers',
  });
  const panelRaw = el('div', {
    id: 'mcp-panel-raw',
    className: 'mcp-main-region',
    role: 'tabpanel',
    'aria-labelledby': 'mcp-tab-raw',
  });

  panelRaw.hidden = true;
  if (typeof panelRaw.setAttribute === 'function') panelRaw.setAttribute('hidden', '');

  shell.appendChild(headerEl);
  shell.appendChild(tabsEl);
  shell.appendChild(bannerRegion);
  shell.appendChild(panelServers);
  shell.appendChild(panelRaw);
  root.appendChild(shell);

  function redactText(text) {
    return typeof runtime.redactText === 'function' ? runtime.redactText(text) : redactErrorMessage(text);
  }

  const oauthPoller = createVisibilityAwarePoller({
    runtime,
    intervalMs: oauthPollIntervalMs,
    maxAttempts: oauthPollMaxAttempts,
    isActive: () => !disposed && !remoteBridgeDisconnected,
    onTick: async ({ target: serverName, isLastAttempt, isCurrent }) => {
      const epoch = disconnectEpoch;
      if (!mutating) {
        await loadSnapshot(false);
      }
      if (!isCurrent() || epoch !== disconnectEpoch || remoteBridgeDisconnected) return true;
      if (isServerAuthResolved(snapshot, serverName)) {
        oauthPoller.stop();
        scrubOAuthFlowState();
        const msg = t('oauthCompletedNotice', serverName);
        setBannerKey('info', 'oauthCompletedNotice', [serverName]);
        runtime.showToast?.({ message: msg, variant: 'success' });
        renderAll();
        return true;
      }
      if (isLastAttempt) {
        oauthPoller.stop();
        setBannerKey('info', 'oauthPollTimeoutNotice', [serverName]);
        return true;
      }
      return false;
    },
  });

  const serverRefreshPoller = createVisibilityAwarePoller({
    runtime,
    intervalMs: serverRefreshPollIntervalMs,
    maxAttempts: serverRefreshPollMaxAttempts,
    isActive: () => !disposed && !remoteBridgeDisconnected,
    onTick: async ({ target: serverName, isLastAttempt, isCurrent }) => {
      const epoch = disconnectEpoch;
      let freshOk = false;
      if (!mutating) {
        const seq = ++snapshotRequestSeq;
        const freshRes = await fetchFreshSnapshotGuarded(seq, epoch);
        if (!isCurrent() || epoch !== disconnectEpoch || freshRes.status === 'disconnected') return true;
        freshOk = freshRes.status === 'ok';
      }
      if (freshOk && !isServerMetadataLoading(snapshot, serverName)) {
        serverRefreshPoller.stop();
        emitServerRefreshResultFeedback(serverName, snapshot);
        renderAll();
        return true;
      }
      if (isLastAttempt) {
        serverRefreshPoller.stop();
        setBannerKey('info', 'serverRefreshStillLoadingNotice', [serverName]);
        renderAll();
        return true;
      }
      return false;
    },
  });

  function stopOAuthPoll() {
    oauthPoller.stop();
  }

  function startOAuthPoll(serverName) {
    oauthPoller.start(serverName);
  }

  function stopServerRefreshPoll() {
    serverRefreshPoller.stop();
  }

  function startServerRefreshPoll(serverName) {
    serverRefreshPoller.start(serverName);
  }

  function scrubOAuthFlowState() {
    if (oauthFlowState) {
      oauthFlowState.codeDraft = '';
      oauthFlowState = null;
    }
  }

  function scrubSensitiveState({ keepRawIfMalformed = false, keepRawIfDirty = false, clearSnapshot = false } = {}) {
    if (editorState) {
      editorState.envRows.clear();
      editorState.headerRows.clear();
      editorState = null;
    }
    scrubOAuthFlowState();
    pendingStdioConfirm = null;
    pastePreview = null;
    pasteInputDraft = '';
    const preserveRaw =
      (keepRawIfMalformed && Boolean(snapshot?.globalConfig?.malformed)) ||
      (keepRawIfDirty && rawDraftDirty);
    if (!preserveRaw) {
      rawDraft = '';
      rawDraftDirty = false;
      rawDraftBaseSha256 = null;
    }
    if (clearSnapshot) {
      snapshot = null;
    }
  }

  function canUseOAuth() {
    return (
      !isRemoteDraftMode() &&
      typeof service.supportsOAuth === 'function' &&
      service.supportsOAuth() &&
      typeof service.startServerOAuth === 'function'
    );
  }

  function isServerAuthResolved(snap, serverName) {
    const entry = (snap?.globalConfig?.servers || []).find((srv) => srv.name === serverName);
    if (!entry?.runtime) return false;
    if (entry.runtime.hasAuthToken) return true;
    return entry.runtime.status === MCP_SERVER_STATUS.READY && !entry.runtime.needsAuth;
  }

  function isServerMetadataLoading(snap, serverName) {
    if (snap?.runtimeLoading === true) return true;
    const entry = (snap?.globalConfig?.servers || []).find((srv) => srv.name === serverName);
    return entry?.runtime?.status === MCP_SERVER_STATUS.PENDING;
  }

  function emitServerRefreshResultFeedback(serverName, snap) {
    const entry = (snap?.globalConfig?.servers || []).find((srv) => srv.name === serverName);
    const rt = entry?.runtime;
    if (rt && !rt.hasAuthToken && rt.needsAuth) {
      const msg = t('serverRefreshedAuthRequiredNotice', serverName);
      setBannerKey('warn', 'serverRefreshedAuthRequiredNotice', [serverName]);
      runtime.showToast?.({ message: msg, variant: 'warning' });
      return;
    }
    if (rt?.status === MCP_SERVER_STATUS.ERROR) {
      const reason = rt.error ? redactText(rt.error) : '';
      const msg = t('serverRefreshedErrorNotice', serverName, reason);
      setBannerKey('warn', 'serverRefreshedErrorNotice', [serverName, reason]);
      runtime.showToast?.({ message: msg, variant: 'warning' });
      return;
    }
    const toolCount = rt?.toolCount || 0;
    const msg = t('serverRefreshedNotice', serverName, toolCount);
    setBannerKey('info', 'serverRefreshedNotice', [serverName, toolCount]);
    runtime.showToast?.({ message: msg, variant: 'success' });
  }

  function markRemoteBridgeDisconnected({ notifyShell = true } = {}) {
    if (disposed) return;
    disconnectEpoch += 1;
    snapshotRequestSeq += 1;
    mutationToken += 1;
    const alreadyCleanDisconnected =
      remoteBridgeDisconnected &&
      !configCorruptDesktopRecovery &&
      !editorState &&
      !oauthFlowState &&
      !pendingStdioConfirm &&
      !smartPasteOpen &&
      !backupsPanelOpen &&
      !snapshot &&
      !bannerState;
    stopOAuthPoll();
    stopServerRefreshPoll();
    refreshBusyServer = null;
    authBusyServer = null;
    scrubSensitiveState({ keepRawIfMalformed: false, clearSnapshot: true });
    smartPasteOpen = false;
    backupsPanelOpen = false;
    backupsLoading = false;
    backupsList = [];
    backupsError = '';
    backupsErrorKey = null;
    busy = false;
    mutating = false;
    remoteBridgeDisconnected = true;
    configCorruptDesktopRecovery = false;
    activeRemoteIoBarEl = null;
    activeStorageQuotaNode = null;
    bannerState = null;
    if (!alreadyCleanDisconnected) {
      syncStaticLabels();
      renderAll();
    }
    if (notifyShell && typeof onRemoteBridgeDisconnect === 'function') {
      try {
        onRemoteBridgeDisconnect();
      } catch (err) {
        warnPanel('onRemoteBridgeDisconnect callback failed', err, 'ERR_DISCONNECT_CALLBACK_FAILED');
      }
    }
  }

  function formatOAuthFailureReason(res) {
    return redactText((res?.errors || []).join(' ').trim() || res?.code || '');
  }

  async function runOAuthRequest(serverName, failureKey, { toastOnFailure = false } = {}, task) {
    const epoch = disconnectEpoch;
    authBusyServer = serverName;
    renderAll();
    try {
      const res = await task();
      if (disposed || epoch !== disconnectEpoch) return null;
      if (isRemoteBridgeDisconnectedReason(res?.code || (res?.errors || []).join(' '))) {
        markRemoteBridgeDisconnected();
        return null;
      }
      if (!res?.ok) {
        const reason = formatOAuthFailureReason(res);
        const msg = t(failureKey, serverName, reason);
        setBannerKey('error', failureKey, [serverName, reason]);
        if (toastOnFailure) runtime.showToast?.({ message: msg, variant: 'warning' });
        return null;
      }
      return res;
    } catch (err) {
      if (disposed || epoch !== disconnectEpoch) return null;
      if (isRemoteBridgeDisconnectedReason(err)) {
        markRemoteBridgeDisconnected();
        return null;
      }
      const rawReason = err?.code || err?.message || '';
      setBannerKey('error', failureKey, [serverName, redactText(rawReason)]);
      return null;
    } finally {
      if (!disposed && epoch === disconnectEpoch) {
        authBusyServer = null;
        renderAll();
      }
    }
  }

  async function handleStartOAuth(server) {
    if (!server?.name || disposed || authBusyServer || !canUseOAuth()) return;
    const serverName = server.name;
    const epoch = disconnectEpoch;
    stopOAuthPoll();
    scrubOAuthFlowState();
    const isRemoteSurface = typeof runtime.getSurface === 'function' && runtime.getSurface() === ADDON_SURFACES.REMOTE_WEB;
    const res = await runOAuthRequest(serverName, 'oauthStartFailed', { toastOnFailure: true }, () =>
      service.startServerOAuth({ serverName, openBrowser: !isRemoteSurface })
    );
    if (!res || disposed || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;

    const safeUrl = normalizeSafeOAuthUrl(res.authUrl);
    const isPasteMode = res.mode === OAUTH_SIGN_IN_MODES.PASTE;
    if (res.opened && !isPasteMode) {
      const msg = t('oauthBrowserOpenedNotice', serverName);
      setBannerKey('info', 'oauthBrowserOpenedNotice', [serverName], [
        {
          label: t('oauthCheckStatusBtn'),
          labelKey: 'oauthCheckStatusBtn',
          testid: 'btn-check-oauth-status',
          onClick: () => void handleCheckOAuthStatus(serverName),
        },
        {
          label: t('cancel'),
          labelKey: 'cancel',
          testid: 'btn-cancel-oauth-banner',
          onClick: () => {
            stopOAuthPoll();
            clearBanner();
          },
        },
      ]);
      runtime.showToast?.({ message: msg, variant: 'info' });
      startOAuthPoll(serverName);
      return;
    }
    oauthFlowState = {
      serverName,
      mode: res.mode || OAUTH_SIGN_IN_MODES.REDIRECT,
      authUrl: safeUrl,
      opened: Boolean(res.opened),
      codeDraft: '',
    };
    clearBanner();
    if (!isPasteMode) {
      startOAuthPoll(serverName);
    }
    renderAll();
  }

  async function handleCheckOAuthStatus(serverName) {
    if (disposed) return;
    const epoch = disconnectEpoch;
    await loadSnapshot(false);
    if (disposed || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;
    if (isServerAuthResolved(snapshot, serverName)) {
      stopOAuthPoll();
      scrubOAuthFlowState();
      const msg = t('oauthCompletedNotice', serverName);
      setBannerKey('info', 'oauthCompletedNotice', [serverName]);
      runtime.showToast?.({ message: msg, variant: 'success' });
      renderAll();
    }
  }

  async function handleCompleteOAuth() {
    if (!oauthFlowState || disposed || authBusyServer || typeof service.completeServerOAuth !== 'function') return;
    const serverName = oauthFlowState.serverName;
    const epoch = disconnectEpoch;
    const code = String(oauthFlowState.codeDraft || '').trim();
    if (!code) {
      setBannerKey('warn', 'oauthCodeRequired');
      return;
    }
    const res = await runOAuthRequest(serverName, 'oauthCompleteFailed', {}, () =>
      service.completeServerOAuth({ serverName, authorizationCode: code })
    );
    if (!res || disposed || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;
    stopOAuthPoll();
    scrubOAuthFlowState();
    const msg = t('oauthCompletedNotice', serverName);
    setBannerKey('info', 'oauthCompletedNotice', [serverName]);
    runtime.showToast?.({ message: msg, variant: 'success' });
    await loadSnapshot(false);
  }

  async function handleDisconnectOAuth(server) {
    if (!server?.name || disposed || authBusyServer || confirmDialogBusy || typeof service.disconnectServerOAuth !== 'function') return;
    const serverName = server.name;
    const epoch = disconnectEpoch;
    confirmDialogBusy = true;
    let confirmed = false;
    try {
      confirmed = await runtime.confirm({
        title: t('oauthDisconnectConfirmTitle', serverName),
        message: t('oauthDisconnectConfirmMessage', serverName),
        details: [t('oauthDisconnectConfirmDetail')],
        variant: 'danger',
        destructive: true,
        confirmLabel: t('signOut'),
        cancelLabel: t('cancel'),
      });
    } catch (err) {
      warnPanel('OAuth disconnect confirmation failed', err, 'ERR_OAUTH_DISCONNECT_CONFIRM_FAILED');
      return;
    } finally {
      confirmDialogBusy = false;
    }
    if (!confirmed || disposed || authBusyServer || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;
    stopOAuthPoll();
    scrubOAuthFlowState();
    const res = await runOAuthRequest(serverName, 'oauthDisconnectFailed', {}, () =>
      service.disconnectServerOAuth({ serverName })
    );
    if (!res || disposed || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;
    const msg = t('oauthDisconnectedNotice', serverName);
    setBannerKey('info', 'oauthDisconnectedNotice', [serverName]);
    runtime.showToast?.({ message: msg, variant: 'success' });
    await loadSnapshot(false);
  }

  function renderOAuthFlowCard() {
    if (!oauthFlowState) return null;
    const canExternal =
      typeof runtime.canOpenExternal === 'function'
        ? runtime.canOpenExternal()
        : typeof runtime.openExternal === 'function';
    const activeOAuthServerName = String(oauthFlowState.serverName || '');
    return renderOAuthFlowCardView({
      el,
      lang: getLang(),
      serverName: activeOAuthServerName,
      mode: oauthFlowState.mode,
      authUrl: String(oauthFlowState.authUrl || ''),
      codeDraft: String(oauthFlowState.codeDraft || ''),
      isBusy: authBusyServer === oauthFlowState.serverName,
      canOpenExternal: canExternal,
      onOpenExternal: (authUrl) => {
        const epoch = disconnectEpoch;
        void Promise.resolve()
          .then(() => runtime.openExternal(authUrl))
          .then((res) => {
            if (!res?.ok && !disposed && epoch === disconnectEpoch) {
              setBannerKey('warn', 'oauthOpenExternalFailed');
              runtime.showToast?.({ message: t('oauthOpenExternalFailed'), variant: 'warning' });
            }
          })
          .catch((err) => {
            warnPanel('OAuth openExternal failed', err, 'ERR_OAUTH_OPEN_EXTERNAL_FAILED');
            if (!disposed && epoch === disconnectEpoch) {
              setBannerKey('warn', 'oauthOpenExternalFailed');
              runtime.showToast?.({ message: t('oauthOpenExternalFailed'), variant: 'warning' });
            }
          });
      },
      onCodeInput: (val) => {
        if (oauthFlowState) oauthFlowState.codeDraft = val;
      },
      onCompleteOAuth: () => void handleCompleteOAuth(),
      onCheckOAuthStatus: (srvName) => void handleCheckOAuthStatus(srvName),
      onCancelOAuth: () => {
        stopOAuthPoll();
        scrubOAuthFlowState();
        renderAll();
        restoreFocusByTestId(`btn-oauth-${activeOAuthServerName}`, btnAdd);
      },
    });
  }

  function setBanner(kind, message, actions = [], opts = {}) {
    const messageKey = typeof opts?.messageKey === 'string' ? opts.messageKey : null;
    const messageArgs = Array.isArray(opts?.messageArgs) ? opts.messageArgs : null;
    bannerState = { kind, message, actions, messageKey, messageArgs };
    renderBanners();
  }

  function setBannerKey(kind, messageKey, messageArgs = [], actions = []) {
    setBanner(kind, tArgs(messageKey, messageArgs), actions, { messageKey, messageArgs });
  }

  function clearBanner() {
    bannerState = null;
    renderBanners();
  }

  function canRetryHostRefresh() {
    return (
      !isRemoteDraftMode() &&
      typeof service.supportsHostRefresh === 'function' &&
      service.supportsHostRefresh() &&
      typeof service.refreshHostMcpServers === 'function'
    );
  }

  function canUseServerRefresh() {
    if (isRemoteDraftMode()) return false;
    if (typeof service.supportsServerRefresh === 'function') {
      return Boolean(service.supportsServerRefresh()) && typeof service.refreshHostMcpServer === 'function';
    }
    return canRetryHostRefresh();
  }

  async function fetchFreshSnapshotGuarded(seq, expectedEpoch = disconnectEpoch) {
    let fresh = null;
    try {
      fresh = await service.getSnapshot({ includeRawText: activeTab === 'raw' });
    } catch (err) {
      if (disposed || seq !== snapshotRequestSeq || expectedEpoch !== disconnectEpoch) return { status: 'stale' };
      if (isRemoteBridgeDisconnectedReason(err)) {
        markRemoteBridgeDisconnected();
        return { status: 'disconnected' };
      }
      return { status: 'error' };
    }
    if (disposed || seq !== snapshotRequestSeq || expectedEpoch !== disconnectEpoch) return { status: 'stale' };
    if (fresh && !fresh.ok && isRemoteBridgeDisconnectedReason(fresh.code || (fresh.errors || []).join(' '))) {
      markRemoteBridgeDisconnected();
      return { status: 'disconnected' };
    }
    if (fresh?.ok) {
      remoteBridgeDisconnected = false;
      snapshot = fresh;
      if (typeof onSnapshotChange === 'function') {
        try {
          onSnapshotChange(fresh);
        } catch (err) {
          warnPanel('onSnapshotChange callback failed', err, 'ERR_SNAPSHOT_CALLBACK_FAILED');
        }
      }
      return { status: 'ok', snapshot: fresh };
    }
    return { status: 'error' };
  }

  function setServerRefreshFailureNotice(server, reason, { withToastRetry = false } = {}) {
    const serverName = server.name;
    const msg = t('serverRefreshFailedNotice', serverName, reason);
    setBannerKey('warn', 'serverRefreshFailedNotice', [serverName, reason], [
      {
        label: t('refreshServer'),
        labelKey: 'refreshServer',
        testid: 'btn-retry-server-refresh',
        onClick: () => void handleRefreshServer(server),
      },
    ]);
    runtime.showToast?.({
      message: msg,
      variant: 'warning',
      ...(withToastRetry
        ? {
            action: {
              label: t('refreshServer'),
              onClick: () => void handleRefreshServer(server),
            },
          }
        : {}),
    });
  }

  async function handleRefreshServer(server) {
    if (!server?.name || disposed || refreshBusyServer || mutating || !canUseServerRefresh()) return;
    const serverName = server.name;
    const epoch = disconnectEpoch;
    if (Array.isArray(snapshot?.globalConfig?.servers)) {
      const liveEntry = snapshot.globalConfig.servers.find((srv) => srv.name === serverName);
      if (!liveEntry || liveEntry.disabled) return;
    }
    stopServerRefreshPoll();
    refreshBusyServer = serverName;
    renderAll();
    try {
      const res =
        typeof service.refreshHostMcpServer === 'function'
          ? await service.refreshHostMcpServer({ serverName })
          : await service.refreshHostMcpServers();
      if (disposed || epoch !== disconnectEpoch) return;
      if (
        isRemoteBridgeDisconnectedReason(
          res?.code || res?.hostRefreshReason || (res?.errors || []).join(' ')
        )
      ) {
        markRemoteBridgeDisconnected();
        return;
      }
      if (!res?.ok || res?.hostRefreshed !== true) {
        const reason = redactText(
          res?.hostRefreshReason || (res?.errors || []).join(' ').trim() || res?.code || ''
        );
        setServerRefreshFailureNotice(server, reason, { withToastRetry: true });
        return;
      }
      const seq = ++snapshotRequestSeq;
      const freshRes = await fetchFreshSnapshotGuarded(seq, epoch);
      if (freshRes.status === 'stale' || freshRes.status === 'disconnected' || epoch !== disconnectEpoch) return;
      if (freshRes.status === 'error') {
        setServerRefreshFailureNotice(server, '', { withToastRetry: true });
        return;
      }
      if (isServerMetadataLoading(snapshot, serverName) && serverRefreshPollMaxAttempts > 0) {
        const loadingMsg = t('serverRefreshingLoadingNotice', serverName);
        setBannerKey('info', 'serverRefreshingLoadingNotice', [serverName]);
        runtime.showToast?.({ message: loadingMsg, variant: 'info' });
        startServerRefreshPoll(serverName);
        return;
      }
      emitServerRefreshResultFeedback(serverName, snapshot);
    } catch (err) {
      if (disposed || epoch !== disconnectEpoch) return;
      if (isRemoteBridgeDisconnectedReason(err)) {
        markRemoteBridgeDisconnected();
        return;
      }
      setServerRefreshFailureNotice(server, redactText(err?.code || err?.message || ''));
    } finally {
      if (!disposed && epoch === disconnectEpoch) {
        refreshBusyServer = null;
        renderAll();
      }
    }
  }

  function buildRetryHostRefreshActions() {
    if (!canRetryHostRefresh()) return [];
    return [
      {
        label: t('retryHostRefresh'),
        labelKey: 'retryHostRefresh',
        testid: 'btn-retry-host-refresh',
        disableWhenMutating: true,
        onClick: () => void handleRetryHostRefresh(),
      },
    ];
  }

  function applyPostMutationSyncFeedback(data, { successNoticeKey = null } = {}) {
    if (successNoticeKey) {
      setBannerKey('info', successNoticeKey);
      return;
    }
    if (isRemoteDraftMode()) {
      clearBanner();
      return;
    }
    if (data?.hostRefreshed === true) {
      const msg = t('savedAndHostRefreshedNotice');
      setBannerKey('info', 'savedAndHostRefreshedNotice');
      if (typeof runtime.showToast === 'function') {
        runtime.showToast({ message: msg, variant: 'success' });
      }
      return;
    }
    if (data?.hostRefreshed === false) {
      const reason = data.hostRefreshReason || '';
      const msg = t('savedHostRefreshFailedNotice', reason);
      const retryActions = buildRetryHostRefreshActions();
      setBannerKey('warn', 'savedHostRefreshFailedNotice', [reason], retryActions);
      if (typeof runtime.showToast === 'function') {
        runtime.showToast({
          message: msg,
          variant: 'warning',
          ...(retryActions.length > 0
            ? { action: { label: t('retryHostRefresh'), onClick: () => void handleRetryHostRefresh() } }
            : {}),
        });
      }
      return;
    }
    setBannerKey('info', 'savedPendingHostRefreshNotice');
  }

  async function handleRetryHostRefresh() {
    if (mutating || disposed || !canRetryHostRefresh()) return;
    const epoch = disconnectEpoch;
    const token = ++mutationToken;
    mutating = true;
    renderAll();
    try {
      const res = await service.refreshHostMcpServers();
      if (disposed || epoch !== disconnectEpoch) return;
      if (isRemoteBridgeDisconnectedReason(res?.code || res?.hostRefreshReason || (res?.errors || []).join(' '))) {
        markRemoteBridgeDisconnected();
        return;
      }
      if (res?.ok && res?.hostRefreshed === true) {
        const msg = t('hostRefreshSucceededNotice');
        await loadSnapshot(activeTab === 'raw', { notifyUser: false });
        if (disposed || epoch !== disconnectEpoch) return;
        setBannerKey('info', 'hostRefreshSucceededNotice');
        if (typeof runtime.showToast === 'function') {
          runtime.showToast({ message: msg, variant: 'success' });
        }
        return;
      }
      const reason = res?.hostRefreshReason || '';
      const msg = t('hostRefreshFailedNotice', reason);
      setBannerKey('warn', 'hostRefreshFailedNotice', [reason], buildRetryHostRefreshActions());
      if (typeof runtime.showToast === 'function') {
        runtime.showToast({ message: msg, variant: 'warning' });
      }
    } catch (err) {
      if (disposed || epoch !== disconnectEpoch) return;
      if (isRemoteBridgeDisconnectedReason(err)) {
        markRemoteBridgeDisconnected();
      } else {
        const reason = redactText(err?.code || err?.message || '');
        setBannerKey('warn', 'hostRefreshFailedNotice', [reason], buildRetryHostRefreshActions());
      }
    } finally {
      if (token === mutationToken) {
        mutating = false;
        if (!disposed) renderAll();
      }
    }
  }

  function handleConflictBanner() {
    pendingStdioConfirm = null;
    bannerState = {
      kind: 'warn',
      message: t('conflictMessage'),
      messageKey: 'conflictMessage',
      messageArgs: [],
      actions: [
        {
          label: t('reloadLatest'),
          labelKey: 'reloadLatest',
          testid: 'btn-reload-latest',
          onClick: () => {
            rawDraft = '';
            rawDraftDirty = false;
            rawDraftBaseSha256 = null;
            clearBanner();
            void loadSnapshot(true);
          },
        },
      ],
    };
    renderAll();
  }

  function openEditorForServer(serverEntry = null) {
    if (disposed || configCorruptDesktopRecovery || isRemoteBridgeDisconnectedMode() || snapshot?.globalConfig?.malformed) {
      return;
    }
    pendingStdioConfirm = null;
    const spec = serverEntry?.spec || {};
    const isEdit = Boolean(serverEntry);
    lastEditorTriggerTestId = isEdit ? `btn-edit-${serverEntry.name}` : 'btn-add-server';
    const isStdio = isEdit && spec.command !== undefined;
    const safeArgs = Array.isArray(spec.args)
      ? spec.args.map((a) => String(a).replace(/[\r\n\0]+/g, '')).join('\n')
      : '';
    editorState = {
      mode: isEdit ? 'edit' : 'create',
      originalName: isEdit ? serverEntry.name : null,
      name: isEdit ? serverEntry.name : '',
      transport: isStdio ? TRANSPORT_KINDS.STDIO : TRANSPORT_KINDS.STREAMABLE_HTTP,
      url: isEdit ? spec.url || spec.serverUrl || '' : '',
      command: isEdit ? spec.command || '' : '',
      argsText: isEdit ? safeArgs : '',
      envRows: isEdit ? mapToKvRows(spec.env) : new Map(),
      headerRows: isEdit ? mapToKvRows(spec.headers) : new Map(),
      disabled: isEdit ? Boolean(serverEntry.disabled) : false,
    };
    activeTab = 'servers';
    renderAll();
  }

  function buildSpecFromEditor() {
    if (!editorState) return null;
    const spec = {};
    if (editorState.transport === TRANSPORT_KINDS.STDIO) {
      spec.command = editorState.command.trim();
      const args = editorState.argsText.split('\n').map((l) => l.trim()).filter(Boolean);
      if (args.length > 0) spec.args = args;
      const envPairs = [];
      for (const row of editorState.envRows.values()) {
        const trimmedKey = row.key.trim();
        if (trimmedKey) envPairs.push([trimmedKey, row.value]);
      }
      if (envPairs.length > 0) spec.env = Object.fromEntries(envPairs);
    } else {
      spec.url = editorState.url.trim();
      const headerPairs = [];
      for (const row of editorState.headerRows.values()) {
        const trimmedKey = row.key.trim();
        if (trimmedKey) headerPairs.push([trimmedKey, row.value]);
      }
      if (headerPairs.length > 0) spec.headers = Object.fromEntries(headerPairs);
    }
    if (editorState.disabled) spec.disabled = true;
    return spec;
  }

  async function applyReloadNotifyBanner(count, seq, expectedEpoch = disconnectEpoch) {
    if (isRemoteDraftMode()) {
      const msg = t('reloadedDraftNotice', count);
      bannerState = { kind: 'info', message: msg, messageKey: 'reloadedDraftNotice', messageArgs: [count], actions: [] };
      runtime.showToast?.({ message: msg, variant: 'success' });
      return true;
    }
    if (!canRetryHostRefresh()) {
      const msg = t('reloadedConfigNotice', count);
      bannerState = { kind: 'info', message: msg, messageKey: 'reloadedConfigNotice', messageArgs: [count], actions: [] };
      runtime.showToast?.({ message: msg, variant: 'success' });
      return true;
    }
    const hr = await service.refreshHostMcpServers();
    if (disposed || seq !== snapshotRequestSeq || expectedEpoch !== disconnectEpoch) return false;
    if (
      isRemoteBridgeDisconnectedReason(
        hr?.code || hr?.hostRefreshReason || (hr?.errors || []).join(' ')
      )
    ) {
      markRemoteBridgeDisconnected();
      return false;
    }
    if (hr?.ok && hr?.hostRefreshed === true) {
      const freshRes = await fetchFreshSnapshotGuarded(seq, expectedEpoch);
      if (freshRes.status === 'stale' || freshRes.status === 'disconnected') return false;
      const freshCount = Array.isArray(snapshot?.globalConfig?.servers) ? snapshot.globalConfig.servers.length : count;
      const msg = t('reloadedAndHostRefreshedNotice', freshCount);
      bannerState = {
        kind: 'info',
        message: msg,
        messageKey: 'reloadedAndHostRefreshedNotice',
        messageArgs: [freshCount],
        actions: [],
      };
      runtime.showToast?.({ message: msg, variant: 'success' });
      return true;
    }
    if (hr?.supported === false) {
      const msg = t('reloadedConfigNotice', count);
      bannerState = { kind: 'info', message: msg, messageKey: 'reloadedConfigNotice', messageArgs: [count], actions: [] };
      runtime.showToast?.({ message: msg, variant: 'success' });
      return true;
    }
    const reason = hr?.hostRefreshReason || '';
    const msg = t('reloadedHostRefreshFailedNotice', count, reason);
    bannerState = {
      kind: 'warn',
      message: msg,
      messageKey: 'reloadedHostRefreshFailedNotice',
      messageArgs: [count, reason],
      actions: buildRetryHostRefreshActions(),
    };
    runtime.showToast?.({ message: msg, variant: 'warning' });
    return true;
  }

  function enterCorruptDesktopRecoveryMode() {
    stopOAuthPoll();
    stopServerRefreshPoll();
    refreshBusyServer = null;
    authBusyServer = null;
    scrubSensitiveState({ keepRawIfMalformed: false, clearSnapshot: true });
    smartPasteOpen = false;
    backupsPanelOpen = false;
    backupsList = [];
    backupsError = '';
    configCorruptDesktopRecovery = true;
    // Render the recovery guidance in a single dedicated card without duplicating it in status-banner.
    clearBanner();
    syncStaticLabels();
    renderAll();
  }

  async function loadSnapshot(includeRawText = activeTab === 'raw', { notifyUser = false } = {}) {
    if (disposed) return;
    if (notifyUser) {
      stopServerRefreshPoll();
    }
    const seq = ++snapshotRequestSeq;
    const epoch = disconnectEpoch;
    const liveMode =
      fixedMode || (typeof runtime.getConfigStoreMode === 'function' ? runtime.getConfigStoreMode() : CONFIG_STORE_MODES.HOST_BRIDGE);
    if (liveMode === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED) {
      markRemoteBridgeDisconnected();
      return;
    }
    busy = true;
    syncStaticLabels();
    try {
      const data = await service.getSnapshot({ includeRawText });
      if (disposed || seq !== snapshotRequestSeq || epoch !== disconnectEpoch) return;
      busy = false;
      if (!data || !data.ok) {
        const joinedErr = Array.isArray(data?.errors) ? data.errors.join(' ').trim() : '';
        if (
          data?.code === CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED_CODE ||
          (Array.isArray(data?.errors) &&
            data.errors.some((e) => {
              const s = String(e || '').trim();
              return s === ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED || s === CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED_CODE;
            }))
        ) {
          enterCorruptDesktopRecoveryMode();
          return;
        }
        if (isRemoteBridgeDisconnectedReason(data?.code || joinedErr)) {
          markRemoteBridgeDisconnected();
          return;
        }
        if (joinedErr) setBanner('error', joinedErr);
        else setBannerKey('error', 'loadFailed');
        syncStaticLabels();
        renderAll();
        return;
      }
      remoteBridgeDisconnected = false;
      configCorruptDesktopRecovery = false;
      snapshot = data;
      if (typeof data.globalConfig?.rawText === 'string' && !rawDraftDirty && (includeRawText || !rawDraft)) {
        rawDraft = data.globalConfig.rawText;
        rawDraftBaseSha256 = data.globalConfig?.sha256 ?? null;
      } else if (!rawDraftDirty) {
        rawDraftBaseSha256 = data.globalConfig?.sha256 ?? null;
      }
      if (data.globalConfig?.malformed) {
        activeTab = 'raw';
      }
      if (typeof onSnapshotChange === 'function') {
        try {
          onSnapshotChange(data);
        } catch (err) {
          warnPanel('onSnapshotChange callback failed', err, 'ERR_SNAPSHOT_CALLBACK_FAILED');
        }
      }
      if (notifyUser) {
        const count = Array.isArray(data.globalConfig?.servers) ? data.globalConfig.servers.length : 0;
        const stillCurrent = await applyReloadNotifyBanner(count, seq, epoch);
        if (!stillCurrent) return;
      }
      if (isRemoteDraftMode()) {
        void refreshStorageQuota();
      }
      syncStaticLabels();
      renderAll();
    } catch (err) {
      if (disposed || seq !== snapshotRequestSeq || epoch !== disconnectEpoch) return;
      busy = false;
      const errCode = String(err?.code || '');
      const errMsg = String(err?.message || '');
      if (
        errCode === CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED_CODE ||
        errMsg.trim() === ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED ||
        errMsg.trim() === CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED_CODE
      ) {
        enterCorruptDesktopRecoveryMode();
        return;
      }
      if (isRemoteBridgeDisconnectedReason(err)) {
        markRemoteBridgeDisconnected();
        return;
      }
      const safeErr = redactText(err?.message || '');
      if (safeErr) setBanner('error', safeErr);
      else setBannerKey('error', 'loadFailed');
      syncStaticLabels();
      renderAll();
    }
  }

  function toConfirmPreview(data, fallback) {
    const base = data?.confirmationPreview || fallback;
    return { ...base, warnings: base.warnings || data?.warnings || [] };
  }

  function handleMutationFailure(data, fallbackErrorKey) {
    if (data?.code === ERROR_CODES.CONFLICT) {
      handleConflictBanner();
      return false;
    }
    const joinedErr = (data?.errors || [data?.error]).filter(Boolean).join(' ');
    if (isRemoteBridgeDisconnectedReason(data?.code || joinedErr)) {
      markRemoteBridgeDisconnected();
      return false;
    }
    if (joinedErr) setBanner('error', joinedErr);
    else setBannerKey('error', fallbackErrorKey);
    return false;
  }

  async function runMutation(fallbackErrorKey, task) {
    if (mutating || disposed) return;
    const epoch = disconnectEpoch;
    const token = ++mutationToken;
    const isStale = () => disposed || epoch !== disconnectEpoch;
    mutating = true;
    renderAll();
    try {
      const reloadMode = await task(isStale);
      if (isStale()) return;
      if (reloadMode) {
        await loadSnapshot(reloadMode === 'raw');
      }
    } catch (err) {
      if (isStale()) return;
      if (isRemoteBridgeDisconnectedReason(err)) {
        markRemoteBridgeDisconnected();
      } else {
        const safeErr = redactText(err?.message || '');
        if (safeErr) setBanner('error', safeErr);
        else setBannerKey('error', fallbackErrorKey);
      }
    } finally {
      if (token === mutationToken) {
        mutating = false;
        if (!disposed) renderAll();
      }
    }
  }

  async function submitEditor(confirmStdio = false, frozenPayload = null) {
    if ((!editorState && !frozenPayload) || !snapshot || disposed) return;
    await runMutation('saveFailed', async (isStale) => {
      const payload = frozenPayload
        ? {
            ...frozenPayload,
            expectedSha256: frozenPayload.expectedSha256 ?? snapshot.globalConfig.sha256,
            confirmStdio,
          }
        : (() => {
            const spec = buildSpecFromEditor();
            return {
              name: editorState.name.trim(),
              originalName: editorState.originalName,
              spec,
              expectedSha256: snapshot.globalConfig.sha256,
              confirmStdio,
            };
          })();
      const spec = payload.spec || {};
      const data = await service.upsertServer(payload);
      if (isStale()) return false;
      if (data.code === ERROR_CODES.CONFIRMATION_REQUIRED) {
        pendingStdioConfirm = {
          kind: 'upsert',
          payload: {
            name: payload.name,
            originalName: payload.originalName,
            spec: {
              ...spec,
              ...(Array.isArray(spec.args) ? { args: [...spec.args] } : {}),
              ...(spec.env && typeof spec.env === 'object' ? { env: { ...spec.env } } : {}),
              ...(spec.headers && typeof spec.headers === 'object' ? { headers: { ...spec.headers } } : {}),
            },
            expectedSha256: payload.expectedSha256,
          },
          preview: toConfirmPreview(data, {
            name: payload.name,
            command: spec.command,
            args: spec.args || [],
            envKeys: spec.env ? Object.keys(spec.env) : [],
          }),
        };
        renderAll();
        return false;
      }
      if (!data.ok) {
        return handleMutationFailure(data, 'saveFailed');
      }
      scrubSensitiveState({ keepRawIfMalformed: true, keepRawIfDirty: true });
      applyPostMutationSyncFeedback(data);
      return activeTab === 'raw' ? 'raw' : 'list';
    });
  }

  async function submitClonePlugin(ps, confirmStdio = false) {
    if (!snapshot || disposed) return;
    await runMutation('cloneFailed', async (isStale) => {
      const targetName = `${ps.name}-copy`;
      const payload = {
        pluginId: ps.pluginId || null,
        pluginDir: ps.pluginDir,
        serverName: ps.name,
        targetName,
        expectedSha256: snapshot.globalConfig.sha256,
        confirmStdio,
      };
      const data = await service.clonePluginServer(payload);
      if (isStale()) return false;
      if (data.code === ERROR_CODES.CONFIRMATION_REQUIRED) {
        pendingStdioConfirm = {
          kind: 'clone',
          payload,
          preview: toConfirmPreview(data, {
            name: targetName,
            command: ps.spec?.command || '',
            args: ps.spec?.args || [],
            envKeys: ps.spec?.env ? Object.keys(ps.spec.env) : [],
          }),
        };
        renderAll();
        return false;
      }
      if (!data.ok) {
        return handleMutationFailure(data, 'cloneFailed');
      }
      pendingStdioConfirm = null;
      applyPostMutationSyncFeedback(data);
      return 'list';
    });
  }

  async function submitImportLegacy(ls, confirmStdio = false) {
    if (!snapshot || disposed) return;
    await runMutation('importFailed', async (isStale) => {
      const payload = {
        serverName: ls.name,
        expectedSha256: snapshot.globalConfig.sha256,
        confirmStdio,
      };
      const data = await service.importLegacyServer(payload);
      if (isStale()) return false;
      if (data.code === ERROR_CODES.CONFIRMATION_REQUIRED) {
        pendingStdioConfirm = {
          kind: 'legacy',
          payload,
          preview: toConfirmPreview(data, {
            name: ls.name,
            command: ls.spec?.command || '',
            args: ls.spec?.args || [],
            envKeys: ls.spec?.env ? Object.keys(ls.spec.env) : [],
          }),
        };
        renderAll();
        return false;
      }
      if (!data.ok) {
        return handleMutationFailure(data, 'importFailed');
      }
      pendingStdioConfirm = null;
      applyPostMutationSyncFeedback(data);
      return 'list';
    });
  }

  async function submitRawJson(confirmStdio = false, rawTextOverride = null, successNoticeKey = null) {
    if (!snapshot || disposed) return;
    await runMutation('rawSaveFailed', async (isStale) => {
      const isOverride = typeof rawTextOverride === 'string';
      const nextRawText = isOverride ? rawTextOverride : rawDraft;
      const expectedSha256 =
        !isOverride && rawDraftDirty && rawDraftBaseSha256 !== null
          ? rawDraftBaseSha256
          : snapshot.globalConfig.sha256;
      const payload = {
        rawText: nextRawText,
        expectedSha256,
        confirmStdio,
      };
      const data = await service.saveRawJson(payload);
      if (isStale()) return false;
      if (data.code === ERROR_CODES.CONFIRMATION_REQUIRED) {
        pendingStdioConfirm = {
          kind: 'raw',
          payload,
          successNoticeKey,
          preview: toConfirmPreview(data, {
            name: t('rawStdioPreviewName'),
            command: t('rawStdioPreviewCmd'),
            args: [],
            envKeys: [],
          }),
        };
        renderAll();
        return false;
      }
      if (!data.ok) {
        return handleMutationFailure(data, 'rawSaveFailed');
      }
      pendingStdioConfirm = null;
      rawDraft = '';
      rawDraftDirty = false;
      rawDraftBaseSha256 = null;
      applyPostMutationSyncFeedback(data, { successNoticeKey });
      return activeTab === 'raw' ? 'raw' : 'list';
    });
  }

  async function resolveExportRawText() {
    if (activeTab === 'raw' && rawDraftDirty && typeof rawDraft === 'string' && rawDraft.trim()) {
      return rawDraft;
    }
    if (typeof snapshot?.globalConfig?.rawText === 'string' && snapshot.globalConfig.rawText.trim()) {
      return snapshot.globalConfig.rawText;
    }
    const epoch = disconnectEpoch;
    const fresh = await service.getSnapshot({ includeRawText: true });
    if (disposed || epoch !== disconnectEpoch) return null;
    if (!fresh?.ok) {
      const joinedErr = (fresh?.errors || [fresh?.error]).filter(Boolean).join(' ');
      if (isRemoteBridgeDisconnectedReason(fresh?.code || joinedErr)) {
        markRemoteBridgeDisconnected();
        return null;
      }
      const failErr = new Error('ERR_EXPORT_SNAPSHOT_FAILED');
      failErr.code = fresh?.code || ERROR_CODES.IO_ERROR;
      throw failErr;
    }
    if (typeof fresh.globalConfig?.rawText === 'string' && fresh.globalConfig.rawText.trim()) {
      return fresh.globalConfig.rawText;
    }
    if (fresh.globalConfig?.exists === false) {
      return '{\n  "mcpServers": {}\n}\n';
    }
    const emptyErr = new Error('ERR_EXPORT_SNAPSHOT_EMPTY');
    emptyErr.code = ERROR_CODES.IO_ERROR;
    throw emptyErr;
  }

  async function handleImportJsonText(rawText, capturedEpoch = disconnectEpoch) {
    if (disposed || capturedEpoch !== disconnectEpoch) return;
    if (!snapshot) {
      await loadSnapshot(true);
      if (!snapshot || disposed || capturedEpoch !== disconnectEpoch) return;
    }
    await submitRawJson(false, String(rawText ?? ''), 'importedJsonNotice');
  }

  async function handleCopyJson() {
    if (disposed) return;
    const epoch = disconnectEpoch;
    try {
      const text = await resolveExportRawText();
      if (disposed || epoch !== disconnectEpoch || text === null) return;
      const canHostClipboard =
        typeof runtime.hasClipboardWrite === 'function'
          ? runtime.hasClipboardWrite()
          : typeof runtime.writeClipboardText === 'function';
      if (canHostClipboard) {
        const hostRes = await runtime.writeClipboardText(text);
        if (disposed || epoch !== disconnectEpoch) return;
        if (hostRes?.ok) {
          setBannerKey('info', 'copiedJsonNotice');
          runtime.showToast?.({ message: t('copiedJsonNotice'), variant: 'success' });
          return;
        }
      }
      const clipboard = win?.navigator?.clipboard;
      if (!clipboard || typeof clipboard.writeText !== 'function') {
        setBannerKey('warn', 'copyJsonFailed');
        return;
      }
      await clipboard.writeText(text);
      if (disposed || epoch !== disconnectEpoch) return;
      setBannerKey('info', 'copiedJsonNotice');
      runtime.showToast?.({ message: t('copiedJsonNotice'), variant: 'success' });
    } catch (err) {
      warnPanel('copy JSON failed', err, 'ERR_COPY_JSON_FAILED');
      if (!disposed && epoch === disconnectEpoch) setBannerKey('warn', 'copyJsonFailed');
    }
  }

  async function handleDownloadJson() {
    if (disposed) return;
    const epoch = disconnectEpoch;
    try {
      const text = await resolveExportRawText();
      if (disposed || epoch !== disconnectEpoch || text === null) return;
      const canHostExport =
        typeof runtime.hasFilesExport === 'function'
          ? runtime.hasFilesExport()
          : typeof runtime.exportText === 'function';
      if (!canHostExport) {
        setBannerKey('warn', 'downloadJsonFailed');
        return;
      }
      const hostRes = await runtime.exportText({
        filename: 'mcp_config.json',
        content: text,
        mimeType: 'application/json',
      });
      if (disposed || epoch !== disconnectEpoch) return;
      if (hostRes?.ok) {
        setBannerKey('info', 'downloadedJsonNotice');
        runtime.showToast?.({ message: t('downloadedJsonNotice'), variant: 'success' });
        return;
      }
      setBannerKey('warn', 'downloadJsonFailed');
    } catch (err) {
      warnPanel('download JSON failed', err, 'ERR_DOWNLOAD_JSON_FAILED');
      if (!disposed && epoch === disconnectEpoch) setBannerKey('error', 'downloadJsonFailed');
    }
  }

  async function handleImportButtonClick(fileInput) {
    if (disposed) return;
    const epoch = disconnectEpoch;
    const canHostImport =
      typeof runtime.hasFilesImport === 'function'
        ? runtime.hasFilesImport()
        : typeof runtime.importText === 'function';
    if (!canHostImport) {
      fileInput.click();
      return;
    }
    try {
      const res = await runtime.importText({ accept: '.json,application/json', maxBytes: 262144 });
      if (disposed || epoch !== disconnectEpoch || res?.cancelled) return;
      if (res?.ok && typeof res.text === 'string') {
        await handleImportJsonText(res.text, epoch);
        return;
      }
      if (res?.reason === 'ERR_FILES_IMPORT_UNSUPPORTED') {
        fileInput.click();
        return;
      }
      setBannerKey('error', 'importJsonFailed');
    } catch (err) {
      warnPanel('import JSON button failed', err, 'ERR_IMPORT_JSON_FAILED');
      if (!disposed && epoch === disconnectEpoch) setBannerKey('error', 'importJsonFailed');
    }
  }

  async function refreshStorageQuota() {
    if (disposed || typeof runtime.getStorageQuota !== 'function') return;
    const seq = ++storageQuotaSeq;
    try {
      const next = await runtime.getStorageQuota();
      if (disposed || seq !== storageQuotaSeq) return;
      storageQuota = next;
      if (isRemoteDraftMode()) {
        updateStorageQuotaInPlace();
      }
    } catch (err) {
      warnPanel('storage quota refresh failed', err, 'ERR_STORAGE_QUOTA_FAILED');
    }
  }

  function updateStorageQuotaInPlace() {
    if (!activeRemoteIoBarEl || !activeRemoteIoBarEl.parentNode) return;
    const nextBadge = renderStorageQuotaBadge();
    if (activeStorageQuotaNode && activeStorageQuotaNode.parentNode === activeRemoteIoBarEl) {
      if (nextBadge) {
        if (typeof activeRemoteIoBarEl.replaceChild === 'function') {
          activeRemoteIoBarEl.replaceChild(nextBadge, activeStorageQuotaNode);
        } else if (typeof activeRemoteIoBarEl.insertBefore === 'function') {
          activeRemoteIoBarEl.insertBefore(nextBadge, activeStorageQuotaNode);
          activeRemoteIoBarEl.removeChild(activeStorageQuotaNode);
        } else {
          activeRemoteIoBarEl.removeChild(activeStorageQuotaNode);
          activeRemoteIoBarEl.appendChild(nextBadge);
        }
      } else {
        activeRemoteIoBarEl.removeChild(activeStorageQuotaNode);
      }
      activeStorageQuotaNode = nextBadge;
      return;
    }
    if (nextBadge) {
      const refNode = activeRemoteIoBarEl.childNodes?.[1] || null;
      if (typeof activeRemoteIoBarEl.insertBefore === 'function' && refNode) {
        activeRemoteIoBarEl.insertBefore(nextBadge, refNode);
      } else {
        activeRemoteIoBarEl.appendChild(nextBadge);
      }
      activeStorageQuotaNode = nextBadge;
    }
  }

  function renderStorageQuotaBadge() {
    return renderStorageQuotaBadgeView({ el, lang: getLang(), storageQuota });
  }

  function renderStoragePersistenceBadge() {
    const persistenceMode =
      typeof runtime.getStoragePersistenceMode === 'function' ? runtime.getStoragePersistenceMode() : null;
    return renderStoragePersistenceBadgeView({ el, lang: getLang(), persistenceMode });
  }

  function renderRemoteIoBar() {
    const fileInput = el('input', {
      type: 'file',
      accept: '.json,application/json',
      className: 'mcp-file-input-hidden',
      dataset: { testid: 'input-import-json-file' },
    });
    fileInput.addEventListener('change', (ev) => {
      const inputEl = ev.target;
      const file = inputEl?.files?.[0];
      if (!file) return;
      const epoch = disconnectEpoch;
      Promise.resolve()
        .then(() => {
          if (typeof file.text === 'function') return file.text();
          return new Promise((resolve, reject) => {
            const ReaderCtor = win?.FileReader || (typeof FileReader !== 'undefined' ? FileReader : null);
            if (!ReaderCtor) {
              reject(new Error('FileReader unavailable'));
              return;
            }
            const reader = new ReaderCtor();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(reader.error || new Error('File read failed'));
            reader.readAsText(file);
          });
        })
        .then((text) => {
          if (disposed || epoch !== disconnectEpoch) return;
          return handleImportJsonText(text, epoch);
        })
        .catch((err) => {
          warnPanel('file input import failed', err, 'ERR_IMPORT_FILE_FAILED');
          if (!disposed && epoch === disconnectEpoch) setBannerKey('error', 'importJsonFailed');
        })
        .finally(() => {
          if (inputEl) inputEl.value = '';
        });
    });

    const importBtn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-btn mcp-btn-sm',
        disabled: Boolean(mutating),
        'aria-busy': mutating ? 'true' : undefined,
        dataset: { testid: 'btn-import-json-file' },
      },
      t('importJsonFile')
    );
    importBtn.addEventListener('click', () => void handleImportButtonClick(fileInput));

    const copyBtn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-btn mcp-btn-sm',
        dataset: { testid: 'btn-copy-json' },
      },
      t('copyJson')
    );
    copyBtn.addEventListener('click', () => void handleCopyJson());

    const downloadBtn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-btn mcp-btn-sm',
        dataset: { testid: 'btn-download-json' },
      },
      t('downloadJson')
    );
    downloadBtn.addEventListener('click', () => void handleDownloadJson());

    const quotaBadge = renderStorageQuotaBadge();
    const barEl = el(
      'div',
      { className: 'mcp-remote-io-bar', dataset: { testid: 'remote-io-bar' } },
      el('span', { className: 'mcp-remote-io-hint' }, t('remoteDraftHint')),
      quotaBadge,
      renderStoragePersistenceBadge(),
      fileInput,
      el('div', { className: 'mcp-row-actions' }, importBtn, copyBtn, downloadBtn)
    );
    activeRemoteIoBarEl = barEl;
    activeStorageQuotaNode = quotaBadge;
    return barEl;
  }

  async function confirmPendingStdio() {
    if (!pendingStdioConfirm || disposed) return;
    const { kind, payload, successNoticeKey } = pendingStdioConfirm;
    switch (kind) {
      case 'upsert':
        await submitEditor(true, payload);
        break;
      case 'clone':
        await submitClonePlugin(
          {
            pluginId: payload.pluginId || null,
            pluginDir: payload.pluginDir,
            name: payload.serverName,
          },
          true
        );
        break;
      case 'legacy':
        await submitImportLegacy({ name: payload.serverName }, true);
        break;
      case 'raw':
        await submitRawJson(true, payload?.rawText ?? null, successNoticeKey || null);
        break;
      default:
        break;
    }
  }

  async function handleToggleDisabled(server) {
    if (!snapshot || disposed) return;
    await runMutation('toggleFailed', async (isStale) => {
      const data = await service.toggleServerDisabled({
        name: server.name,
        disabled: !server.disabled,
        expectedSha256: snapshot.globalConfig.sha256,
      });
      if (isStale()) return false;
      if (!data.ok) {
        return handleMutationFailure(data, 'toggleFailed');
      }
      applyPostMutationSyncFeedback(data);
      return 'list';
    });
  }

  function canListBackups() {
    if (isRemoteDraftMode()) return false;
    return typeof service.listBackups === 'function' || typeof service.configStore?.listBackups === 'function';
  }

  async function loadBackupsList() {
    if (disposed || !canListBackups()) return;
    const epoch = disconnectEpoch;
    const reqSeq = ++backupsRequestSeq;
    backupsLoading = true;
    backupsError = '';
    backupsErrorKey = null;
    renderAll();
    try {
      const res =
        typeof service.listBackups === 'function'
          ? await service.listBackups()
          : await service.configStore.listBackups();
      if (disposed || epoch !== disconnectEpoch || reqSeq !== backupsRequestSeq || !backupsPanelOpen) return;
      if (!res?.ok) {
        const joinedErr = (res?.errors || [res?.error]).filter(Boolean).join(' ');
        if (isRemoteBridgeDisconnectedReason(res?.code || joinedErr)) {
          backupsLoading = false;
          markRemoteBridgeDisconnected();
          return;
        }
        backupsList = [];
        if (joinedErr) {
          backupsError = redactText(joinedErr);
          backupsErrorKey = null;
        } else {
          backupsError = '';
          backupsErrorKey = 'backupsLoadFailed';
        }
      } else {
        backupsList = Array.isArray(res.backups) ? res.backups : [];
        backupsError = '';
        backupsErrorKey = null;
      }
    } catch (err) {
      if (!disposed && epoch === disconnectEpoch && reqSeq === backupsRequestSeq && backupsPanelOpen) {
        if (isRemoteBridgeDisconnectedReason(err)) {
          backupsLoading = false;
          markRemoteBridgeDisconnected();
          return;
        }
        backupsList = [];
        const redacted = redactText(err?.message || '');
        if (redacted) {
          backupsError = redacted;
          backupsErrorKey = null;
        } else {
          backupsError = '';
          backupsErrorKey = 'backupsLoadFailed';
        }
      }
    } finally {
      if (!disposed && epoch === disconnectEpoch && reqSeq === backupsRequestSeq) {
        backupsLoading = false;
        if (backupsPanelOpen) renderAll();
      }
    }
  }

  async function handleDelete(server) {
    if (!snapshot || disposed || mutating || confirmDialogBusy) return;
    const epoch = disconnectEpoch;
    if (typeof runtime.confirm === 'function') {
      confirmDialogBusy = true;
      let ok = false;
      try {
        const codeBlock = formatServerCodePreview(server);
        ok = await runtime.confirm({
          title: t('deleteConfirmTitle'),
          message: t('deleteConfirmMessage', server.name),
          details: [t('deleteConfirmDetail')],
          ...(codeBlock ? { codeBlock } : {}),
          variant: 'danger',
          destructive: true,
          confirmLabel: t('delete'),
          cancelLabel: t('cancel'),
        });
      } catch (err) {
        warnPanel('delete confirmation dialog failed', err, 'ERR_DELETE_CONFIRM_FAILED');
        return;
      } finally {
        confirmDialogBusy = false;
      }
      if (!ok || disposed || epoch !== disconnectEpoch || !snapshot) return;
    }
    await runMutation('deleteFailed', async (isStale) => {
      const data = await service.deleteServer({
        name: server.name,
        expectedSha256: snapshot.globalConfig.sha256,
      });
      if (isStale()) return false;
      if (!data.ok) {
        return handleMutationFailure(data, 'deleteFailed');
      }
      applyPostMutationSyncFeedback(data);
      return 'list';
    });
  }

  async function handleRestoreBackup(backupFileName = null) {
    if (!snapshot || disposed || mutating || confirmDialogBusy) return;
    const epoch = disconnectEpoch;
    if (typeof runtime.confirm === 'function') {
      confirmDialogBusy = true;
      let ok = false;
      try {
        ok = await runtime.confirm({
          title: t('restoreConfirmTitle'),
          message: t('restoreConfirmMessage'),
          details: [t('restoreConfirmDetail')],
          codeBlock: backupFileName || t('latestBackupLabel'),
          variant: 'danger',
          destructive: true,
          confirmLabel: t('restoreSelectedBackup'),
          cancelLabel: t('cancel'),
        });
      } catch (err) {
        warnPanel('restore backup confirmation failed', err, 'ERR_RESTORE_CONFIRM_FAILED');
        return;
      } finally {
        confirmDialogBusy = false;
      }
      if (!ok || disposed || epoch !== disconnectEpoch || !snapshot) return;
    }
    await runMutation('restoreFailed', async (isStale) => {
      const data = await service.restoreBackup({
        expectedSha256: snapshot.globalConfig.sha256,
        ...(backupFileName ? { backupFileName } : {}),
      });
      if (isStale()) return false;
      if (!data.ok) {
        return handleMutationFailure(data, 'restoreFailed');
      }
      backupsPanelOpen = false;
      rawDraft = '';
      rawDraftDirty = false;
      rawDraftBaseSha256 = null;
      applyPostMutationSyncFeedback(data);
      return backupFileName ? 'list' : 'raw';
    });
  }

  function renderBackupsCard() {
    return renderBackupsCardView({
      el,
      lang: getLang(),
      backupsLoading,
      backupsError: backupsError || (backupsErrorKey ? t(backupsErrorKey) : ''),
      backupsList,
      mutating,
      onRestoreBackup: (fileName) => void handleRestoreBackup(fileName),
      onCloseBackups: () => {
        backupsPanelOpen = false;
        renderAll();
        restoreFocusByTestId('btn-toggle-backups', btnAdd);
      },
    });
  }

  function renderStdioConfirmPanel() {
    return renderStdioConfirmPanelView({
      el,
      lang: getLang(),
      pendingStdioConfirm,
      mutating,
      onConfirmStdio: () => void confirmPendingStdio(),
      onCancelStdio: () => {
        pendingStdioConfirm = null;
        renderAll();
        restoreFocusByTestId('btn-save-server', btnAdd);
      },
    });
  }

  async function loadInitialUpdateStatus() {
    if (!canUseUpdates() || typeof runtime.getUpdateStatus !== 'function') return;
    try {
      const res = await runtime.getUpdateStatus();
      if (disposed) return;
      updateStatus = res;
      syncStaticLabels();
      renderBanners();
    } catch (err) {
      warnPanel('initial update status check failed', err, 'ERR_UPDATE_STATUS_FAILED');
    }
  }

  async function handleCheckUpdates() {
    if (disposed || updateChecking || updateApplying || !canUseUpdates()) return;
    if (typeof runtime.checkForUpdates !== 'function') return;
    updateChecking = true;
    syncStaticLabels();
    try {
      const res = await runtime.checkForUpdates();
      if (disposed) return;
      updateStatus = res;
      if (!res?.supported) {
        syncStaticLabels();
        renderBanners();
        return;
      }
      if (!res.ok) {
        const reason = res.reason || '';
        const msg = t('updateCheckFailedNotice', reason);
        setBannerKey('warn', 'updateCheckFailedNotice', [reason]);
        runtime.showToast?.({ message: msg, variant: 'warning' });
        return;
      }
      if (res.updateAvailable) {
        const msg = t('updateAvailableBanner', res.latestVersion, res.currentVersion || runtime.version);
        runtime.showToast?.({ message: msg, variant: 'info' });
      } else {
        const ver = res.currentVersion || runtime.version || '';
        const msg = t('updateUpToDateNotice', ver);
        setBannerKey('info', 'updateUpToDateNotice', [ver]);
        runtime.showToast?.({ message: msg, variant: 'success' });
      }
    } catch (err) {
      warnPanel('update check failed', err, 'ERR_UPDATE_CHECK_FAILED');
      if (!disposed) {
        const reason = redactText(err?.code || err?.message || '');
        const msg = t('updateCheckFailedNotice', reason);
        setBannerKey('warn', 'updateCheckFailedNotice', [reason]);
        runtime.showToast?.({ message: msg, variant: 'warning' });
      }
    } finally {
      if (!disposed) {
        updateChecking = false;
        syncStaticLabels();
        renderBanners();
      }
    }
  }

  async function handleApplyUpdate() {
    if (disposed || updateApplying || confirmDialogBusy || !canUseUpdates() || !updateStatus?.updateAvailable) return;
    if (typeof runtime.requestSelfUpdate !== 'function') return;
    const targetVer = updateStatus.latestVersion || '';
    confirmDialogBusy = true;
    let confirmed = false;
    try {
      confirmed = await runtime.confirm({
        title: t('updateConfirmTitle'),
        message: t('updateConfirmMessage', targetVer),
        details: [t('updateConfirmDetail')],
        confirmLabel: t('updateNow'),
        cancelLabel: t('cancel'),
      });
    } catch (err) {
      warnPanel('update confirmation dialog failed', err, 'ERR_UPDATE_CONFIRM_FAILED');
      if (!disposed) {
        const reason = redactText(err?.code || err?.message || '');
        const msg = t('updateApplyFailedNotice', reason);
        setBannerKey('error', 'updateApplyFailedNotice', [reason]);
        runtime.showToast?.({ message: msg, variant: 'error' });
      }
      return;
    } finally {
      confirmDialogBusy = false;
    }
    if (!confirmed || disposed || updateApplying) return;
    updateApplying = true;
    renderBanners();
    try {
      const res = await runtime.requestSelfUpdate();
      if (disposed) return;
      if (!res?.ok || !res?.applied) {
        const reason = res?.reason || '';
        const needsHostApproval =
          Boolean(res?.requiresHostApproval) ||
          reason === 'ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL' ||
          reason === 'ERR_AUTO_UPDATE_DISABLED_BY_POLICY' ||
          reason === 'ERR_SELF_UPDATE_POLICY_DISABLED';
        if (needsHostApproval) {
          const expandedText = Array.isArray(res?.expandedPermissions)
            ? res.expandedPermissions.filter(Boolean).join(', ')
            : '';
          const msg = t('updateHostApprovalNotice', targetVer, expandedText);
          setBannerKey('info', 'updateHostApprovalNotice', [targetVer, expandedText]);
          runtime.showToast?.({ message: msg, variant: 'info' });
          return;
        }
        if (reason === 'ERR_UPDATE_USER_GESTURE_REQUIRED') {
          const msg = t('updateUserGestureNotice');
          setBannerKey('warn', 'updateUserGestureNotice');
          runtime.showToast?.({ message: msg, variant: 'warning' });
          return;
        }
        const msg = t('updateApplyFailedNotice', reason);
        setBannerKey('error', 'updateApplyFailedNotice', [reason]);
        runtime.showToast?.({ message: msg, variant: 'error' });
        return;
      }
      const appliedVer = res.version || targetVer;
      updateStatus = {
        ...updateStatus,
        updateAvailable: false,
        latestVersion: appliedVer,
        pendingTrustApproval: Boolean(res.requiresTrustApproval),
      };
      const shaPrefix = res.liveRendererBundleSha256 ? res.liveRendererBundleSha256.slice(0, 12) : '';
      const msg = res.requiresTrustApproval
        ? t('updateTrustApprovalNotice', appliedVer, shaPrefix)
        : t('updateAppliedNotice', appliedVer);
      if (res.requiresTrustApproval) {
        setBannerKey('info', 'updateTrustApprovalNotice', [appliedVer, shaPrefix]);
      } else {
        setBannerKey('info', 'updateAppliedNotice', [appliedVer]);
      }
      runtime.showToast?.({ message: msg, variant: 'success' });
    } catch (err) {
      warnPanel('self-update apply failed', err, 'ERR_UPDATE_APPLY_FAILED');
      if (!disposed) {
        const reason = redactText(err?.code || err?.message || '');
        const msg = t('updateApplyFailedNotice', reason);
        setBannerKey('error', 'updateApplyFailedNotice', [reason]);
        runtime.showToast?.({ message: msg, variant: 'error' });
      }
    } finally {
      if (!disposed) {
        updateApplying = false;
        syncStaticLabels();
        renderBanners();
      }
    }
  }

  function renderBanners() {
    while (bannerRegion.firstChild) {
      bannerRegion.removeChild(bannerRegion.firstChild);
    }
    const nodes = renderBannersView({
      el,
      lang: getLang(),
      canUseUpdates: canUseUpdates(),
      updateStatus,
      updateApplying,
      runtimeVersion: runtime.version,
      canOpenExternal: typeof runtime.canOpenExternal === 'function' && runtime.canOpenExternal(),
      onOpenReleaseUrl: (safeReleaseUrl) => {
        const epoch = disconnectEpoch;
        void Promise.resolve()
          .then(() => runtime.openExternal(safeReleaseUrl))
          .then((res) => {
            if (!res?.ok && !disposed && epoch === disconnectEpoch) {
              setBannerKey('warn', 'openExternalFailed');
            }
          })
          .catch((err) => {
            warnPanel('release URL openExternal failed', err, 'ERR_OPEN_EXTERNAL_FAILED');
            if (!disposed && epoch === disconnectEpoch) {
              setBannerKey('warn', 'openExternalFailed');
            }
          });
      },
      onApplyUpdate: () => void handleApplyUpdate(),
      snapshot,
      canRestoreBackup: typeof service.configStore?.restoreLastBackup === 'function',
      mutating,
      onRestoreLastBackup: () => void handleRestoreBackup(),
      bannerState,
    });
    for (const node of nodes) {
      if (node) bannerRegion.appendChild(node);
    }
  }

  function renderSmartPasteCard() {
    return renderSmartPasteCardView({
      el,
      lang: getLang(),
      pasteInputDraft,
      pastePreview,
      onInputDraft: (val) => {
        pasteInputDraft = val;
      },
      onPreview: (raw) => {
        try {
          pastePreview = service.previewSmartPaste(raw);
        } catch (err) {
          pastePreview = null;
          const safeErr = redactText(err?.message || '');
          if (safeErr) setBanner('error', safeErr);
          else setBannerKey('error', 'loadFailed');
        }
        renderAll();
      },
      onHide: () => {
        smartPasteOpen = false;
        pastePreview = null;
        pasteInputDraft = '';
        renderAll();
        restoreFocusByTestId('btn-toggle-smart-paste', btnAdd);
      },
      onLoadEntry: (entry) => {
        openEditorForServer({ name: entry.name, spec: entry.spec, disabled: false });
        editorState.mode = 'create';
        editorState.originalName = null;
        pastePreview = null;
        renderAll();
      },
      onLoadMcpRemote: (entry) => {
        openEditorForServer({ name: entry.name, spec: entry.mcpRemotePreview, disabled: false });
        editorState.mode = 'create';
        editorState.originalName = null;
        pastePreview = null;
        renderAll();
      },
    });
  }

  function renderEditorCard() {
    if (!editorState) return null;
    const isStdio = editorState.transport === TRANSPORT_KINDS.STDIO;
    const activeRows = isStdio ? editorState.envRows : editorState.headerRows;
    const kvEntries = Array.from(activeRows.entries(), ([rowId, row]) => [rowId, row.key, row.value]);
    return renderEditorCardView({
      el,
      lang: getLang(),
      mode: editorState.mode,
      originalName: editorState.originalName,
      name: editorState.name,
      transport: editorState.transport,
      command: editorState.command,
      argsText: editorState.argsText,
      url: editorState.url,
      kvEntries,
      mutating,
      stdioConfirmNode: pendingStdioConfirm?.kind === 'upsert' ? renderStdioConfirmPanel() : null,
      onNameInput: (val) => {
        if (editorState) editorState.name = val;
        if (pendingStdioConfirm?.kind === 'upsert') {
          pendingStdioConfirm = null;
        }
      },
      onTransportChange: (nextTransport) => {
        if (!editorState) return;
        editorState.transport = nextTransport;
        pendingStdioConfirm = null;
        renderAll();
        const selectEl = typeof root.querySelector === 'function' ? root.querySelector('select') : null;
        if (selectEl && typeof selectEl.focus === 'function') selectEl.focus();
      },
      onCommandInput: (val) => {
        if (editorState) editorState.command = val;
        if (pendingStdioConfirm?.kind === 'upsert') {
          pendingStdioConfirm = null;
        }
      },
      onArgsInput: (val) => {
        if (editorState) editorState.argsText = val;
        if (pendingStdioConfirm?.kind === 'upsert') {
          pendingStdioConfirm = null;
        }
      },
      onUrlInput: (val) => {
        if (editorState) editorState.url = val;
        if (pendingStdioConfirm?.kind === 'upsert') {
          pendingStdioConfirm = null;
        }
      },
      onKvChangeKey: (rowId, val) => {
        const targetRows = editorState?.transport === TRANSPORT_KINDS.STDIO ? editorState.envRows : editorState?.headerRows;
        const row = targetRows?.get(rowId);
        if (row) row.key = val;
        if (pendingStdioConfirm?.kind === 'upsert') {
          pendingStdioConfirm = null;
        }
      },
      onKvChangeValue: (rowId, val) => {
        const targetRows = editorState?.transport === TRANSPORT_KINDS.STDIO ? editorState.envRows : editorState?.headerRows;
        const row = targetRows?.get(rowId);
        if (row) row.value = val;
        if (pendingStdioConfirm?.kind === 'upsert') {
          pendingStdioConfirm = null;
        }
      },
      onKvRemoveRow: (rowId) => {
        const targetRows = editorState?.transport === TRANSPORT_KINDS.STDIO ? editorState.envRows : editorState?.headerRows;
        if (!targetRows) return;
        targetRows.delete(rowId);
        if (pendingStdioConfirm?.kind === 'upsert') {
          pendingStdioConfirm = null;
        }
        renderAll();
        focusLastKvKeyInput('btn-add-kv-row');
      },
      onKvAddRow: () => {
        const targetRows = editorState?.transport === TRANSPORT_KINDS.STDIO ? editorState.envRows : editorState?.headerRows;
        if (!targetRows) return;
        targetRows.set(Symbol('kv'), { key: '', value: '' });
        if (pendingStdioConfirm?.kind === 'upsert') {
          pendingStdioConfirm = null;
        }
        renderAll();
        focusLastKvKeyInput('btn-add-kv-row');
      },
      onSave: () => void submitEditor(false),
      onCancel: () => {
        const triggerId = lastEditorTriggerTestId;
        scrubSensitiveState({ keepRawIfMalformed: true, keepRawIfDirty: true });
        renderAll();
        restoreFocusByTestId(triggerId, btnAdd);
      },
    });
  }

  function renderRemoteBridgeDisconnectedNotice({ card = false } = {}) {
    const canOpenBridgeDialog =
      typeof runtime.canOpenHostBridgeDialog === 'function'
        ? runtime.canOpenHostBridgeDialog()
        : typeof runtime.openHostBridgeDialog === 'function';
    return renderRemoteBridgeDisconnectedView({
      el,
      lang: getLang(),
      card,
      canOpenBridgeDialog,
      onOpenHostBridgeDialog: () => {
        runtime.openHostBridgeDialog?.();
      },
      onRetry: () => void loadSnapshot(activeTab === 'raw'),
    });
  }

  function renderConfigCorruptDesktopRecoveryNotice() {
    return renderConfigCorruptDesktopRecoveryView({
      el,
      lang: getLang(),
      onRetry: () => void loadSnapshot(activeTab === 'raw'),
    });
  }

  function renderServersTab() {
    if (isRemoteBridgeDisconnectedMode()) {
      return [renderRemoteBridgeDisconnectedNotice({ card: true })];
    }
    if (configCorruptDesktopRecovery) {
      return [renderConfigCorruptDesktopRecoveryNotice()];
    }
    const remoteGuideNode = shouldShowRemoteBridgeGuide() ? renderRemoteBridgeDisconnectedNotice({ card: false }) : null;
    const remoteIoNode = isRemoteDraftMode() ? renderRemoteIoBar() : null;
    const stdioConfirmNode =
      pendingStdioConfirm &&
      (pendingStdioConfirm.kind === 'clone' ||
        pendingStdioConfirm.kind === 'legacy' ||
        (isRemoteDraftMode() && pendingStdioConfirm.kind === 'raw'))
        ? renderStdioConfirmPanel()
        : null;
    let legacyBannerNode = null;
    if (snapshot?.legacyImport?.exists && !legacyDismissed) {
      const legacyButtons = snapshot.legacyImport.servers.map((ls) => {
        const legacyServerName = `${ls.name}`;
        const btn = el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
            disabled: mutating,
            'aria-busy': mutating ? 'true' : undefined,
            dataset: { testid: `btn-import-legacy-${legacyServerName}` },
          },
          t('importNamed', legacyServerName)
        );
        btn.addEventListener('click', () => void submitImportLegacy(ls, false));
        return btn;
      });
      const dismissBtn = el('button', { type: 'button', className: 'mcp-btn mcp-btn-sm' }, t('dismiss'));
      dismissBtn.addEventListener('click', () => {
        legacyDismissed = true;
        renderAll();
      });
      legacyBannerNode = el(
        'div',
        { className: 'mcp-banner mcp-banner-warn', dataset: { testid: 'legacy-import-banner' } },
        el('strong', null, t('legacyDetected', snapshot.legacyImport.servers.length)),
        el('div', { className: 'mcp-server-meta' }, snapshot.legacyImport.displayPath),
        el('div', { className: 'mcp-banner-actions' }, legacyButtons, dismissBtn)
      );
    }

    let topCardNode = null;
    if (!snapshot?.globalConfig?.malformed && editorState) {
      topCardNode = renderEditorCard();
    } else if (!snapshot?.globalConfig?.malformed) {
      if (smartPasteOpen) {
        topCardNode = renderSmartPasteCard();
      } else {
        let backupsBtn = null;
        if (canListBackups()) {
          backupsBtn = el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-sm',
              dataset: { testid: 'btn-toggle-backups' },
            },
            t('backupsBtn')
          );
          backupsBtn.addEventListener('click', () => {
            backupsPanelOpen = !backupsPanelOpen;
            if (backupsPanelOpen) {
              void loadBackupsList();
            } else {
              renderAll();
            }
          });
        }
        const quickPasteBtn = el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
            dataset: { testid: 'btn-toggle-smart-paste' },
          },
          t('quickPasteBtn')
        );
        quickPasteBtn.addEventListener('click', () => {
          smartPasteOpen = true;
          renderAll();
        });
        topCardNode = el(
          'div',
          { className: 'mcp-toolbar-row' },
          el('span', { className: 'mcp-subtitle' }, t('settingsSubtitle')),
          el('div', { className: 'mcp-row-actions' }, backupsBtn, quickPasteBtn)
        );
      }
    }

    const backupsCardNode = backupsPanelOpen && canListBackups() ? renderBackupsCard() : null;
    const oauthCardNode = oauthFlowState ? renderOAuthFlowCard() : null;
    const listNodes = renderServerListsView({
      el,
      lang: getLang(),
      snapshot,
      oauthSupported: canUseOAuth(),
      canDisconnectOAuth: typeof service.disconnectServerOAuth === 'function',
      serverRefreshSupported: canUseServerRefresh(),
      authBusyServer,
      refreshBusyServer,
      mutating,
      onStartOAuth: (s) => void handleStartOAuth(s),
      onRefreshServer: (s) => void handleRefreshServer(s),
      onDisconnectOAuth: (s) => void handleDisconnectOAuth(s),
      onToggleDisabled: (s) => void handleToggleDisabled(s),
      onEditServer: (s) => openEditorForServer(s),
      onDeleteServer: (s) => void handleDelete(s),
      onClonePlugin: (ps) => void submitClonePlugin(ps, false),
    });

    return [
      remoteGuideNode,
      remoteIoNode,
      stdioConfirmNode,
      legacyBannerNode,
      topCardNode,
      backupsCardNode,
      oauthCardNode,
      ...listNodes,
    ].filter(Boolean);
  }

  function renderRawTab() {
    if (isRemoteBridgeDisconnectedMode()) {
      return [renderRemoteBridgeDisconnectedNotice({ card: true })];
    }
    if (configCorruptDesktopRecovery) {
      return [renderConfigCorruptDesktopRecoveryNotice()];
    }
    if (!snapshot && !isRemoteDraftMode()) {
      return [];
    }
    return [
      shouldShowRemoteBridgeGuide() ? renderRemoteBridgeDisconnectedNotice({ card: false }) : null,
      isRemoteDraftMode() ? renderRemoteIoBar() : null,
      renderRawEditorCardView({
        el,
        lang: getLang(),
        displayPath: snapshot?.globalConfig?.displayPath || '~/.gemini/config/mcp_config.json',
        rawDraft,
        mutating,
        stdioConfirmNode: pendingStdioConfirm?.kind === 'raw' ? renderStdioConfirmPanel() : null,
        onInputRaw: (val) => {
          if (!rawDraftDirty) {
            rawDraftBaseSha256 = rawDraftBaseSha256 ?? (snapshot?.globalConfig?.sha256 ?? null);
          }
          rawDraft = val;
          rawDraftDirty = true;
        },
        onSaveRaw: () => void submitRawJson(false),
      }),
    ];
  }

  function syncStaticLabels() {
    const lang = getLang();
    const currentMode = getPanelMode();
    root.setAttribute('data-agy-mcp-lang', lang);
    root.setAttribute('data-agy-mcp-mode', currentMode);
    root.setAttribute('data-agy-mcp-theme', themeMode);
    if (titleEl) titleEl.textContent = t('appTitle');
    statusBadge.className =
      currentMode === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED
        ? 'mcp-badge mcp-badge-warn'
        : currentMode === CONFIG_STORE_MODES.REMOTE_DRAFT
          ? 'mcp-badge mcp-badge-info'
          : 'mcp-badge mcp-badge-ok';
    statusBadge.textContent =
      busy && !snapshot
        ? t('loading')
        : currentMode === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED
          ? t('remoteBridgeDisconnectedBadge')
          : currentMode === CONFIG_STORE_MODES.REMOTE_DRAFT
            ? t('remoteDraftBadge')
            : t('bridgeConnected');
    if (showLangSwitch) {
      langSwitch.setAttribute('aria-label', t('langAria'));
      btnLangEn.setAttribute('aria-pressed', lang === 'en' ? 'true' : 'false');
      btnLangKo.setAttribute('aria-pressed', lang === 'ko' ? 'true' : 'false');
    }
    if (canUseUpdates()) {
      if (btnCheckUpdates.parentNode !== actionsGroup) {
        actionsGroup.insertBefore(btnCheckUpdates, btnRefresh);
      }
      btnCheckUpdates.textContent = updateChecking ? t('checkingUpdates') : t('checkUpdates');
      btnCheckUpdates.disabled = updateChecking || updateApplying;
    } else if (btnCheckUpdates.parentNode === actionsGroup) {
      actionsGroup.removeChild(btnCheckUpdates);
    }
    btnRefresh.textContent = t('refresh');
    btnRefresh.setAttribute('title', t('refreshTitle'));
    btnRefresh.setAttribute('aria-label', t('refreshTitle'));
    btnAdd.textContent = t('addServer');
    btnAdd.disabled = Boolean(
      mutating || configCorruptDesktopRecovery || isRemoteBridgeDisconnectedMode() || snapshot?.globalConfig?.malformed
    );
    tabsEl.setAttribute('aria-label', t('tabsAria'));
    tabServers.textContent = t('tabServers');
    tabRaw.textContent = t('tabRaw');
  }

  function renderAll() {
    if (disposed) return;
    btnAdd.disabled = Boolean(
      mutating || configCorruptDesktopRecovery || isRemoteBridgeDisconnectedMode() || snapshot?.globalConfig?.malformed
    );
    const isRaw = activeTab === 'raw';
    if (tabServers.classList && typeof tabServers.classList.toggle === 'function') {
      tabServers.classList.toggle('active', !isRaw);
    } else {
      tabServers.className = !isRaw ? 'mcp-tab active' : 'mcp-tab';
    }
    tabServers.setAttribute('aria-selected', String(!isRaw));
    tabServers.setAttribute('tabindex', isRaw ? '-1' : '0');
    if (tabRaw.classList && typeof tabRaw.classList.toggle === 'function') {
      tabRaw.classList.toggle('active', isRaw);
    } else {
      tabRaw.className = isRaw ? 'mcp-tab active' : 'mcp-tab';
    }
    tabRaw.setAttribute('aria-selected', String(isRaw));
    tabRaw.setAttribute('tabindex', isRaw ? '0' : '-1');
    panelServers.hidden = isRaw;
    if (isRaw) {
      if (typeof panelServers.setAttribute === 'function') panelServers.setAttribute('hidden', '');
    } else if (typeof panelServers.removeAttribute === 'function') {
      panelServers.removeAttribute('hidden');
    }
    panelRaw.hidden = !isRaw;
    if (!isRaw) {
      if (typeof panelRaw.setAttribute === 'function') panelRaw.setAttribute('hidden', '');
    } else if (typeof panelRaw.removeAttribute === 'function') {
      panelRaw.removeAttribute('hidden');
    }
    renderBanners();
    activeRemoteIoBarEl = null;
    activeStorageQuotaNode = null;
    if (isRaw) {
      while (panelServers.firstChild) panelServers.removeChild(panelServers.firstChild);
      while (panelRaw.firstChild) panelRaw.removeChild(panelRaw.firstChild);
      const content = renderRawTab();
      for (const node of content) {
        if (node) panelRaw.appendChild(node);
      }
    } else {
      while (panelRaw.firstChild) panelRaw.removeChild(panelRaw.firstChild);
      while (panelServers.firstChild) panelServers.removeChild(panelServers.firstChild);
      const content = renderServersTab();
      for (const node of content) {
        if (node) panelServers.appendChild(node);
      }
    }
  }

  function syncLang() {
    if (disposed) return;
    syncStaticLabels();
    renderAll();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stopOAuthPoll();
    stopServerRefreshPoll();
    refreshBusyServer = null;
    if (typeof unsubscribeUpdates === 'function') {
      try {
        unsubscribeUpdates();
      } catch (err) {
        warnPanel('unsubscribeUpdates failed', err, 'ERR_DISPOSE_FAILED');
      }
      unsubscribeUpdates = null;
    }
    if (typeof unsubscribeVisibility === 'function') {
      try {
        unsubscribeVisibility();
      } catch (err) {
        warnPanel('unsubscribeVisibility failed', err, 'ERR_DISPOSE_FAILED');
      }
      unsubscribeVisibility = null;
    }
    if (typeof unsubscribeTheme === 'function') {
      try {
        unsubscribeTheme();
      } catch (err) {
        warnPanel('unsubscribeTheme failed', err, 'ERR_DISPOSE_FAILED');
      }
      unsubscribeTheme = null;
    }
    activeRemoteIoBarEl = null;
    activeStorageQuotaNode = null;
    scrubSensitiveState({ keepRawIfMalformed: false, clearSnapshot: true });
    smartPasteOpen = false;
    backupsPanelOpen = false;
    backupsList = [];
    backupsError = '';
    backupsErrorKey = null;
    bannerState = null;
    while (root.firstChild) root.removeChild(root.firstChild);
  }

  if (canUseUpdates() && typeof runtime.onUpdateStatusChange === 'function') {
    unsubscribeUpdates = runtime.onUpdateStatusChange((nextStatus) => {
      if (disposed) return;
      updateStatus = nextStatus;
      syncStaticLabels();
      renderBanners();
    });
  }

  if (typeof runtime.onVisibilityChange === 'function') {
    unsubscribeVisibility = runtime.onVisibilityChange((ev) => {
      if (disposed) return;
      oauthPoller.onVisibility(ev?.visible);
      serverRefreshPoller.onVisibility(ev?.visible);
    });
  }

  if (typeof runtime.onThemeChange === 'function') {
    unsubscribeTheme = runtime.onThemeChange((nextTheme) => {
      if (disposed) return;
      themeMode = resolvePanelTheme(nextTheme);
      root.setAttribute('data-agy-mcp-theme', themeMode);
    });
  }

  syncStaticLabels();
  renderAll();
  void loadSnapshot(false);
  void loadInitialUpdateStatus();

  function handleEscape() {
    if (disposed) return false;
    if (pendingStdioConfirm) {
      pendingStdioConfirm = null;
      renderAll();
      return true;
    }
    if (oauthFlowState) {
      stopOAuthPoll();
      scrubOAuthFlowState();
      renderAll();
      restoreFocusByTestId(null, btnAdd);
      return true;
    }
    if (editorState) {
      const triggerId = lastEditorTriggerTestId;
      scrubSensitiveState({ keepRawIfMalformed: true, keepRawIfDirty: true });
      renderAll();
      restoreFocusByTestId(triggerId, btnAdd);
      return true;
    }
    if (backupsPanelOpen) {
      backupsPanelOpen = false;
      renderAll();
      restoreFocusByTestId('btn-toggle-backups', btnAdd);
      return true;
    }
    if (smartPasteOpen) {
      smartPasteOpen = false;
      pastePreview = null;
      pasteInputDraft = '';
      renderAll();
      restoreFocusByTestId('btn-toggle-smart-paste', btnAdd);
      return true;
    }
    return false;
  }

  return Object.freeze({
    element: root,
    syncLang,
    refresh: () => loadSnapshot(activeTab === 'raw'),
    handleEscape,
    notifyRemoteBridgeDisconnected: () => markRemoteBridgeDisconnected({ notifyShell: false }),
    dispose,
  });
}
