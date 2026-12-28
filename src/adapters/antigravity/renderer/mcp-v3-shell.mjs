/**
 * AddonContextV3 3-Tier API-First UI Shell (`src/adapters/antigravity/renderer/mcp-v3-shell.mjs`).
 *
 * SOLID Boundaries:
 * - SRP: Connects Antigravity MCP Manager exclusively through `AddonContextV3` 3-Tier host APIs:
 *   - Tier 1 (Zero-DOM): `registerStatusItem`, `registerSettingsPage`, `registerCommand`, `showToast`, `confirm`
 *   - Tier 2 (Declarative Host Panel): `openPanel` with 17 closed schema primitives (incl. `segmented`) + `handle.update(nextTree, nextState)`
 *     ID-based in-place patching and host-managed mobile bottom-sheet auto-switching (`<=640px`)
 *   - Tier 3 (Host Shadow Canvas): `openModal` + Settings Page `render(canvasRoot)` mounting `NativeMcpPanel`
 *     styled with `ctx.ui.createStyleElementSafe(buildNativePanelCss())`
 * - Zero manual DOM queries, zero coordinate math, zero `hostProfileId` checks, clean `AbortSignal` / `onDispose`.
 */

import { redactErrorMessage } from '../../../core/secret-redactor.mjs';
import { buildNativePanelCss } from './addon-styles.mjs';
import { ADDON_SURFACES, CONFIG_STORE_MODES, ERROR_CODES, MCP_SERVER_STATUS, OAUTH_SIGN_IN_MODES, QUICK_PANEL_ACTIONS, TRANSPORT_KINDS } from '../../../core/model.mjs';
import {
  CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED_CODE,
  isRemoteBridgeDisconnectedReason,
} from './host-config-store.mjs';
import { createNativeMcpPanel } from './native-mcp-panel.mjs';
import { STORAGE_DRAFT_KEY } from './storage-draft-config-store.mjs';
import { LANG_STORAGE_KEY, createVisibilityAwarePoller } from './host-runtime.mjs';

export const V3_IDS = Object.freeze({
  STATUS_ITEM: 'mcp-manager',
  SECTION_ACTION: 'mcp-manager',
  SECTION_TARGET: 'customizations.mcp-servers.header',
  SETTINGS_PAGE: 'mcp-manager',
  CMD_OPEN_MANAGER: 'open-mcp-manager',
  CMD_OPEN_PANEL: 'open-mcp-panel',
  CMD_OPEN_SETTINGS: 'open-mcp-settings',
});

export const SHELL_I18N = Object.freeze({
  en: Object.freeze({
    title: 'MCP Manager',
    panelTitle: 'MCP Manager · Quick Overview',
    statusLabel: 'MCP',
    statusTooltip: (mode, count) =>
      mode === CONFIG_STORE_MODES.HOST_BRIDGE
        ? `MCP Manager (Host Bridge · ${count} servers)`
        : mode === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED
          ? 'MCP Manager (Host Bridge Disconnected)'
          : `MCP Manager (Remote Draft · ${count} servers)`,
    cmdOpenManager: 'Open MCP Manager',
    cmdOpenPanel: 'Open MCP Quick Panel',
    cmdOpenSettings: 'Open MCP Manager Settings',
    modeHostBridge: 'Host Bridge Connected',
    modeRemoteBridgeDisconnected: 'Host Bridge Disconnected',
    modeRemoteDraft: 'Remote Draft (ctx.storage)',
    remoteBridgeDisconnectedNotice:
      'Connect your Desktop host in the bottom-right Addons → Host Bridge tab on Remote Web.',
    summaryHeading: 'Configured MCP Servers',
    summaryLine: (globalCount, enabledCount, pluginCount) =>
      `Global: ${globalCount} (${enabledCount} active) · Plugins: ${pluginCount}`,
    malformedAlert: 'Broken mcp_config.json detected. Open Full Editor -> Raw JSON to repair safely.',
    configCorruptDesktopRecoveryNotice:
      'The Desktop host mcp_config.json is corrupt and cannot be overwritten from Remote Web. Open Antigravity Desktop to repair or restore from backup.',
    loadErrorAlert: 'Failed to load MCP configuration.',
    quickListTitle: 'Global Servers',
    noServersItem: 'No global MCP servers configured yet.',
    enableAction: 'Enable',
    disableAction: 'Disable',
    disabledStatus: 'Disabled',
    transportLegacySse: 'Legacy SSE',
    transportUnknown: 'Unknown',
    toolCountSuffix: (count) => `${count} tool${count === 1 ? '' : 's'}`,
    authRequiredLabel: 'Auth Required',
    authenticatedLabel: 'Authenticated',
    authenticateAction: 'Authenticate',
    refreshServerAction: 'Refresh',
    refreshingServerAction: 'Refreshing…',
    serverRefreshedToast: (name, toolCount) =>
      Number(toolCount) > 0
        ? `Refreshed "${name}" (${Number(toolCount)} tool${Number(toolCount) === 1 ? '' : 's'}).`
        : `Refreshed "${name}" metadata.`,
    serverRefreshedAuthRequiredToast: (name) => `Refreshed "${name}" status (authentication required).`,
    serverRefreshedErrorToast: (name) => `Refreshed "${name}", but the server reported an error.`,
    serverRefreshingLoadingToast: (name) => `Refreshing "${name}" metadata…`,
    serverRefreshStillLoadingToast: (name) => `"${name}" is still loading metadata. Click Refresh again shortly.`,
    serverRefreshFailedToast: (name) => `Failed to refresh "${name}" metadata.`,
    oauthBrowserOpenedToast: (name) => `Opened browser for "${name}" OAuth sign-in.`,
    oauthNeedsManualToast: (name) => `Complete "${name}" OAuth sign-in in the Full Editor.`,
    oauthStartFailedToast: (name) => `Failed to start OAuth sign-in for "${name}".`,
    languageLabel: 'Language',
    openEditorBtn: 'Open Full Editor',
    openEditorTooltip: 'Open the full MCP Manager editor to add, edit, import, or repair servers',
    openSettingsBtn: 'Settings Page',
    refreshBtn: 'Reload Config',
    refreshTooltip: 'Reload mcp_config.json and sync Antigravity MCP servers',
    reloadedToast: (count) => `Reloaded MCP config (${count} global server${count === 1 ? '' : 's'}).`,
    reloadedAndHostRefreshedToast: (count) =>
      `Reloaded MCP config (${count} global server${count === 1 ? '' : 's'}) and refreshed Antigravity MCP servers.`,
    reloadedHostRefreshFailedToast: (count) =>
      `Reloaded MCP config (${count} global server${count === 1 ? '' : 's'}), but host MCP refresh did not complete.`,
    toggledToast: (name, disabled) =>
      disabled ? `Disabled "${name}".` : `Enabled "${name}".`,
    toggledPendingHostRefreshToast: (name, disabled) =>
      disabled
        ? `Disabled "${name}" in mcp_config.json (native list syncs on next turn/restart without Extenra v6.1.0+).`
        : `Enabled "${name}" in mcp_config.json (native list syncs on next turn/restart without Extenra v6.1.0+).`,
    toggledHostRefreshFailedToast: (name, disabled) =>
      disabled
        ? `Disabled "${name}" in mcp_config.json, but host MCP refresh did not complete.`
        : `Enabled "${name}" in mcp_config.json, but host MCP refresh did not complete.`,
    conflictToast: 'Config changed externally (CAS conflict). Reloaded latest snapshot.',
    toggleFailedToast: 'Failed to toggle MCP server.',
    updateAvailableToast: (latest) => `Antigravity MCP Manager v${latest} update is available.`,
    updateToastAction: 'Open',
  }),
  ko: Object.freeze({
    title: 'MCP 매니저',
    panelTitle: 'MCP 매니저 · 빠른 요약',
    statusLabel: 'MCP',
    statusTooltip: (mode, count) =>
      mode === CONFIG_STORE_MODES.HOST_BRIDGE
        ? `MCP 매니저 (호스트 브리지 · 서버 ${count}개)`
        : mode === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED
          ? 'MCP 매니저 (호스트 브리지 미연결)'
          : `MCP 매니저 (원격 초안 · 서버 ${count}개)`,
    cmdOpenManager: 'MCP 매니저 열기',
    cmdOpenPanel: 'MCP 빠른 패널 열기',
    cmdOpenSettings: 'MCP 매니저 설정 열기',
    modeHostBridge: '호스트 브리지 연결됨',
    modeRemoteBridgeDisconnected: '호스트 브리지 미연결',
    modeRemoteDraft: '원격 초안 (ctx.storage)',
    remoteBridgeDisconnectedNotice:
      '원격 웹 우측 하단 Addons → Host Bridge 탭에서 데스크톱 호스트를 연결하세요.',
    summaryHeading: '등록된 MCP 서버',
    summaryLine: (globalCount, enabledCount, pluginCount) =>
      `전역: ${globalCount}개 (활성 ${enabledCount}개) · 플러그인: ${pluginCount}개`,
    malformedAlert: '손상된 mcp_config.json이 감지되었습니다. 전체 편집기의 원본 JSON 탭에서 안전하게 복구하세요.',
    configCorruptDesktopRecoveryNotice:
      'Desktop 호스트의 mcp_config.json이 손상되어 Remote Web에서 덮어쓸 수 없습니다. Antigravity Desktop에서 직접 복구하거나 백업을 복원하세요.',
    loadErrorAlert: 'MCP 설정을 불러오지 못했습니다.',
    quickListTitle: '전역 서버 목록',
    noServersItem: '등록된 전역 MCP 서버가 없습니다.',
    enableAction: '활성화',
    disableAction: '비활성화',
    disabledStatus: '비활성화됨',
    transportLegacySse: '레거시 SSE',
    transportUnknown: '알 수 없음',
    toolCountSuffix: (count) => `도구 ${count}개`,
    authRequiredLabel: '인증 필요',
    authenticatedLabel: '인증됨',
    authenticateAction: '인증하기',
    refreshServerAction: '갱신',
    refreshingServerAction: '갱신 중…',
    serverRefreshedToast: (name, toolCount) =>
      Number(toolCount) > 0
        ? `"${name}" 메타데이터를 갱신했습니다 (도구 ${Number(toolCount)}개).`
        : `"${name}" 메타데이터를 갱신했습니다.`,
    serverRefreshedAuthRequiredToast: (name) => `"${name}" 상태를 갱신했습니다 (인증 필요).`,
    serverRefreshedErrorToast: (name) => `"${name}" 갱신을 완료했으나 서버 오류가 보고되었습니다.`,
    serverRefreshingLoadingToast: (name) => `"${name}" 메타데이터를 새로 불러오는 중입니다…`,
    serverRefreshStillLoadingToast: (name) => `"${name}" 메타데이터를 계속 불러오는 중입니다. 잠시 후 다시 갱신해 주세요.`,
    serverRefreshFailedToast: (name) => `"${name}" 메타데이터 갱신에 실패했습니다.`,
    oauthBrowserOpenedToast: (name) => `"${name}" OAuth 인증 페이지를 브라우저에서 열었습니다.`,
    oauthNeedsManualToast: (name) => `전체 편집기에서 "${name}" OAuth 인증을 완료해 주세요.`,
    oauthStartFailedToast: (name) => `"${name}" OAuth 인증을 시작하지 못했습니다.`,
    languageLabel: '언어',
    openEditorBtn: '전체 편집기 열기',
    openEditorTooltip: '전체 MCP 매니저 편집기를 열어 서버 추가·편집·가져오기·복구를 수행합니다',
    openSettingsBtn: '설정 페이지',
    refreshBtn: '설정 다시 읽기',
    refreshTooltip: 'mcp_config.json을 다시 읽고 Antigravity MCP 서버 목록을 갱신합니다',
    reloadedToast: (count) => `설정을 다시 불러왔습니다 (전역 서버 ${count}개).`,
    reloadedAndHostRefreshedToast: (count) =>
      `설정을 다시 불러오고 Antigravity MCP 서버 목록을 갱신했습니다 (전역 서버 ${count}개).`,
    reloadedHostRefreshFailedToast: (count) =>
      `설정은 다시 불러왔으나(전역 서버 ${count}개) 호스트 MCP 목록 갱신이 완료되지 않았습니다.`,
    toggledToast: (name, disabled) =>
      disabled ? `"${name}" 서버를 비활성화했습니다.` : `"${name}" 서버를 활성화했습니다.`,
    toggledPendingHostRefreshToast: (name, disabled) =>
      disabled
        ? `"${name}" 서버를 비활성화했습니다 (Extenra v6.1.0+ 미적용 시 다음 대화/재시작 후 기본 목록 반영).`
        : `"${name}" 서버를 활성화했습니다 (Extenra v6.1.0+ 미적용 시 다음 대화/재시작 후 기본 목록 반영).`,
    toggledHostRefreshFailedToast: (name, disabled) =>
      disabled
        ? `"${name}" 서버를 비활성화했으나 호스트 MCP 자동 갱신이 완료되지 않았습니다.`
        : `"${name}" 서버를 활성화했으나 호스트 MCP 자동 갱신이 완료되지 않았습니다.`,
    conflictToast: '외부에서 설정이 변경되었습니다(CAS 충돌). 최신 상태를 다시 불러왔습니다.',
    toggleFailedToast: 'MCP 서버 상태 변경에 실패했습니다.',
    updateAvailableToast: (latest) => `Antigravity MCP 매니저 v${latest} 업데이트가 있습니다.`,
    updateToastAction: '열기',
  }),
});

/**
 * Builds the declarative Tier-2 Quick Panel UI tree and state for `ctx.ui.openPanel` / `handle.update`.
 *
 * @param {Record<string, unknown>} options
 * @returns {{ tree: Record<string, unknown>[], state: Record<string, unknown> }}
 */
export function buildQuickPanelSchema({
  snapshot,
  mode,
  surface,
  lang,
  errorMessage = '',
  remoteBridgeConnected = false,
  configCorruptDesktopRecovery = false,
  supportsOAuth = false,
  supportsServerRefresh = false,
  refreshBusyServer = null,
  toggleBusy = false,
}) {
  const dict = SHELL_I18N[lang === 'ko' ? 'ko' : 'en'];
  const globalServers = snapshot?.globalConfig?.servers || [];
  const enabledCount = globalServers.filter((s) => !s.disabled).length;
  const pluginCount = (snapshot?.pluginServers || []).length;
  const malformed = Boolean(snapshot?.globalConfig?.malformed);
  const showRemoteBridgeNotice =
    surface === ADDON_SURFACES.REMOTE_WEB &&
    (!remoteBridgeConnected || mode === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED);
  const modeBadgeText =
    mode === CONFIG_STORE_MODES.HOST_BRIDGE
      ? dict.modeHostBridge
      : mode === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED
        ? dict.modeRemoteBridgeDisconnected
        : dict.modeRemoteDraft;
  const modeBadgeVariant =
    mode === CONFIG_STORE_MODES.HOST_BRIDGE
      ? 'success'
      : mode === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED
        ? 'warning'
        : 'default';

  const serverItems =
    globalServers.length > 0
      ? globalServers.map((s) => {
          const needsAuth = !s.disabled && !s.runtime?.hasAuthToken && Boolean(s.runtime?.needsAuth);
          const isAuthenticated = !s.disabled && Boolean(s.runtime?.hasAuthToken);
          const statusSuffix = s.disabled
            ? dict.disabledStatus
            : needsAuth
              ? dict.authRequiredLabel
              : isAuthenticated
                ? dict.authenticatedLabel
                : s.transport === TRANSPORT_KINDS.STDIO
                  ? 'Stdio'
                  : s.transport === TRANSPORT_KINDS.STREAMABLE_HTTP
                    ? 'HTTP'
                    : s.transport === TRANSPORT_KINDS.LEGACY_SSE
                      ? dict.transportLegacySse
                      : dict.transportUnknown;
          const transportLabel =
            s.transport === TRANSPORT_KINDS.STDIO
              ? 'Stdio'
              : s.transport === TRANSPORT_KINDS.STREAMABLE_HTTP
                ? 'Streamable HTTP'
                : s.transport === TRANSPORT_KINDS.LEGACY_SSE
                  ? dict.transportLegacySse
                  : dict.transportUnknown;
          const toolCount = Number(s.runtime?.toolCount || 0);
          const subtitle = toolCount > 0 ? `${transportLabel} · ${dict.toolCountSuffix(toolCount)}` : transportLabel;
          const statusBadgeVariant = s.disabled
            ? 'default'
            : needsAuth
              ? 'warning'
              : isAuthenticated
                ? 'success'
                : 'default';
          const badges = [{ label: statusSuffix, variant: statusBadgeVariant }];
          const toggleAction = {
            actionId: QUICK_PANEL_ACTIONS.TOGGLE_SERVER,
            label: s.disabled ? dict.enableAction : dict.disableAction,
            variant: s.disabled ? 'primary' : 'default',
            disabled: Boolean(toggleBusy),
            payload: { name: s.name, disabled: !s.disabled },
          };
          const refreshAction =
            !s.disabled && supportsServerRefresh
              ? {
                  actionId: QUICK_PANEL_ACTIONS.REFRESH_SERVER,
                  label: refreshBusyServer === s.name ? dict.refreshingServerAction : dict.refreshServerAction,
                  variant: 'default',
                  disabled: Boolean(refreshBusyServer),
                  payload: { name: s.name },
                }
              : null;
          if (needsAuth && supportsOAuth) {
            return {
              id: `srv-${s.name}`,
              label: s.name,
              subtitle,
              badges,
              actions: [
                {
                  actionId: QUICK_PANEL_ACTIONS.START_OAUTH,
                  label: dict.authenticateAction,
                  variant: 'primary',
                  payload: { name: s.name },
                },
                ...(refreshAction ? [refreshAction] : []),
                toggleAction,
              ],
              actionId: QUICK_PANEL_ACTIONS.START_OAUTH,
              actionLabel: dict.authenticateAction,
              payload: { name: s.name },
            };
          }
          return {
            id: `srv-${s.name}`,
            label: s.name,
            subtitle,
            badges,
            actions: [...(refreshAction ? [refreshAction] : []), toggleAction],
            actionId: QUICK_PANEL_ACTIONS.TOGGLE_SERVER,
            actionLabel: toggleAction.label,
            payload: toggleAction.payload,
          };
        })
      : [{ id: 'empty-global', label: dict.noServersItem }];

  const tree = {
    type: 'stack',
    id: 'mcp-quick-root',
    children: [
      {
        type: 'row',
        id: 'mcp-quick-badges',
        children: [
          {
            type: 'badge',
            id: 'mcp-mode-badge',
            text: modeBadgeText,
            variant: modeBadgeVariant,
          },
          {
            type: 'badge',
            id: 'mcp-surface-badge',
            text: surface,
          },
        ],
      },
      {
        type: 'alert',
        id: 'mcp-remote-bridge-notice',
        variant: 'info',
        text: dict.remoteBridgeDisconnectedNotice,
        visibleWhen: { field: 'showRemoteBridgeNotice', eq: true },
      },
      {
        type: 'alert',
        id: 'mcp-config-corrupt-desktop-alert',
        variant: 'danger',
        text: dict.configCorruptDesktopRecoveryNotice,
        visibleWhen: { field: 'configCorruptDesktopRecovery', eq: true },
      },
      {
        type: 'alert',
        id: 'mcp-malformed-alert',
        variant: 'danger',
        text: dict.malformedAlert,
        visibleWhen: { field: 'malformed', eq: true },
      },
      {
        type: 'alert',
        id: 'mcp-error-alert',
        variant: 'warning',
        text: errorMessage || dict.loadErrorAlert,
        visibleWhen: { field: 'hasError', eq: true },
      },
      {
        type: 'section',
        id: 'mcp-summary-section',
        title: dict.summaryHeading,
        children: [
          {
            type: 'text',
            id: 'mcp-summary-text',
            text: dict.summaryLine(globalServers.length, enabledCount, pluginCount),
          },
          {
            type: 'list',
            id: 'mcp-server-list',
            items: serverItems,
          },
        ],
      },
      {
        type: 'divider',
        id: 'mcp-quick-divider',
      },
      {
        type: 'row',
        id: 'mcp-quick-actions',
        children: [
          {
            type: 'button',
            id: 'mcp-btn-open-editor',
            label: dict.openEditorBtn,
            tooltip: dict.openEditorTooltip,
            variant: 'primary',
            actionId: QUICK_PANEL_ACTIONS.OPEN_FULL_EDITOR,
          },
          {
            type: 'button',
            id: 'mcp-btn-refresh',
            label: dict.refreshBtn,
            tooltip: dict.refreshTooltip,
            actionId: QUICK_PANEL_ACTIONS.REFRESH,
          },
        ],
      },
    ],
  };

  const state = {
    lang: lang === 'ko' ? 'ko' : 'en',
    mode,
    surface,
    remoteBridgeConnected: Boolean(remoteBridgeConnected),
    showRemoteBridgeNotice,
    serverCount: globalServers.length,
    enabledCount,
    pluginCount,
    configCorruptDesktopRecovery: Boolean(configCorruptDesktopRecovery),
    malformed,
    hasError: Boolean(errorMessage) && !configCorruptDesktopRecovery,
  };

  return { tree, state };
}

/**
 * Creates the 3-Tier API-First `AddonContextV3` shell coordinating Section Action, Settings Page,
 * Remote Web Status Item, Quick Panel, and Full Editor Modal lifecycles.
 *
 * @param {{ runtime: Record<string, unknown>, doc?: Document | null, win?: Window | null }} options
 * @returns {Readonly<{ start: () => void, dispose: () => void, openQuickPanel: () => void, openFullModal: () => void }>}
 */
export function createMcpV3Shell({
  runtime,
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  refreshPollIntervalMs = 1500,
  refreshPollMaxAttempts = 6,
}) {
  const surface = runtime.getSurface();
  const service = runtime.createConfigService();

  let disposed = false;
  let latestSnapshot = null;
  let latestError = '';
  let latestErrorKey = null;
  let configCorruptDesktopRecovery = false;
  let remoteBridgeDisconnected = false;
  let snapshotRequestSeq = 0;
  let disconnectEpoch = 0;
  let refreshBusyServer = null;
  let toggleBusy = false;

  function warnShell(context, err, fallbackCode) {
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn(`[antigravity-mcp-manager] ${context}:`, err?.code || err?.name || fallbackCode);
    }
  }

  function resolveLatestErrorText() {
    if (latestError) return latestError;
    if (latestErrorKey === 'loadErrorAlert') return dict().loadErrorAlert;
    if (latestErrorKey === 'configCorruptDesktopRecoveryNotice') return dict().configCorruptDesktopRecoveryNotice;
    return '';
  }
  let statusItemHandle = null;
  let sectionActionHandle = null;
  let settingsPageHandle = null;
  let quickPanelHandle = null;
  let fullModalHandle = null;
  let settingsOverlayHandle = null;
  let fullModalPanel = null;
  let settingsCanvasPanel = null;
  let commandHandles = [];
  const disposableStore =
    typeof runtime.createDisposableStore === 'function' ? runtime.createDisposableStore() : null;
  const fallbackDisposables = new Map();

  function trackDisposable(entry) {
    if (!entry) return entry;
    if (disposableStore) return disposableStore.add(entry);
    fallbackDisposables.set(Symbol('disposable'), entry);
    return entry;
  }

  function isRemoteBridgeConnected() {
    return typeof runtime.hasRemoteHostBridge === 'function' ? runtime.hasRemoteHostBridge() : false;
  }

  function getMode() {
    if (remoteBridgeDisconnected && surface === ADDON_SURFACES.REMOTE_WEB) {
      return CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED;
    }
    return runtime.getConfigStoreMode();
  }

  function getLang() {
    return runtime.resolveEffectiveLang() === 'ko' ? 'ko' : 'en';
  }

  function dict() {
    return getLang() === 'ko' ? SHELL_I18N.ko : SHELL_I18N.en;
  }

  function syncSectionAction() {
    if (!sectionActionHandle || disposed) return;
    const mode = getMode();
    const count = latestSnapshot?.globalConfig?.servers?.length ?? 0;
    const d = dict();
    try {
      sectionActionHandle.update({
        label: d.title,
        tooltip: d.statusTooltip(mode, count),
        badge: mode === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED ? '!' : null,
      });
    } catch (err) {
      if (!disposed) warnShell('section action update failed', err, 'ERR_SECTION_ACTION_UPDATE_FAILED');
    }
  }

  function syncStatusItem() {
    syncSectionAction();
    if (!statusItemHandle || disposed) return;
    const mode = getMode();
    const count = latestSnapshot?.globalConfig?.servers?.length ?? 0;
    const d = dict();
    try {
      statusItemHandle.update({
        label: d.statusLabel,
        tooltip: d.statusTooltip(mode, count),
        badge: mode === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED ? '!' : latestSnapshot ? String(count) : null,
      });
    } catch (err) {
      if (!disposed) warnShell('status item update failed', err, 'ERR_STATUS_ITEM_UPDATE_FAILED');
    }
  }

  function supportsOAuth() {
    return (
      getMode() === CONFIG_STORE_MODES.HOST_BRIDGE &&
      typeof service.supportsOAuth === 'function' &&
      service.supportsOAuth() &&
      typeof service.startServerOAuth === 'function'
    );
  }

  function supportsServerRefresh() {
    if (getMode() !== CONFIG_STORE_MODES.HOST_BRIDGE) return false;
    if (typeof service.supportsServerRefresh === 'function') {
      return Boolean(service.supportsServerRefresh()) && typeof service.refreshHostMcpServer === 'function';
    }
    return (
      typeof service.supportsHostRefresh === 'function' &&
      service.supportsHostRefresh() &&
      typeof service.refreshHostMcpServers === 'function'
    );
  }

  const quickRefreshPoller = createVisibilityAwarePoller({
    runtime,
    intervalMs: refreshPollIntervalMs,
    maxAttempts: refreshPollMaxAttempts,
    isActive: () => !disposed && Boolean(quickPanelHandle) && !remoteBridgeDisconnected,
    onTick: async ({ target: serverName, isLastAttempt, isCurrent }) => {
      const epoch = disconnectEpoch;
      await refreshSnapshot();
      if (!isCurrent() || epoch !== disconnectEpoch || remoteBridgeDisconnected) return true;
      if (!latestError && !latestErrorKey && !configCorruptDesktopRecovery && latestSnapshot?.ok && !isQuickServerLoading(latestSnapshot, serverName)) {
        quickRefreshPoller.stop();
        emitQuickServerRefreshToast(serverName, latestSnapshot);
        return true;
      }
      if (isLastAttempt) {
        quickRefreshPoller.stop();
        runtime.showToast({ message: dict().serverRefreshStillLoadingToast(serverName), variant: 'info' });
        return true;
      }
      return false;
    },
  });

  function stopQuickRefreshPoll() {
    quickRefreshPoller.stop();
  }

  function isQuickServerLoading(snap, serverName) {
    if (snap?.runtimeLoading === true) return true;
    const entry = (snap?.globalConfig?.servers || []).find((srv) => srv.name === serverName);
    return entry?.runtime?.status === MCP_SERVER_STATUS.PENDING;
  }

  function emitQuickServerRefreshToast(name, snap) {
    const entry = (snap?.globalConfig?.servers || []).find((srv) => srv.name === name);
    const rt = entry?.runtime;
    if (rt && !rt.hasAuthToken && rt.needsAuth) {
      runtime.showToast({ message: dict().serverRefreshedAuthRequiredToast(name), variant: 'warning' });
      return;
    }
    if (rt?.status === MCP_SERVER_STATUS.ERROR) {
      runtime.showToast({ message: dict().serverRefreshedErrorToast(name), variant: 'warning' });
      return;
    }
    runtime.showToast({ message: dict().serverRefreshedToast(name, rt?.toolCount || 0), variant: 'success' });
  }

  function startQuickRefreshPoll(serverName) {
    quickRefreshPoller.start(serverName);
  }

  function syncQuickPanel() {
    if (!quickPanelHandle || disposed) return;
    const { tree, state } = buildQuickPanelSchema({
      snapshot: latestSnapshot,
      mode: getMode(),
      surface,
      lang: getLang(),
      errorMessage: resolveLatestErrorText(),
      remoteBridgeConnected: isRemoteBridgeConnected(),
      configCorruptDesktopRecovery,
      supportsOAuth: supportsOAuth(),
      supportsServerRefresh: supportsServerRefresh(),
      refreshBusyServer,
      toggleBusy,
    });
    try {
      quickPanelHandle.update(tree, state);
    } catch (err) {
      warnShell('quick panel update failed', err, 'ERR_QUICK_PANEL_UPDATE_FAILED');
    }
  }

  function redactText(text) {
    return typeof runtime.redactText === 'function' ? runtime.redactText(text) : redactErrorMessage(text);
  }

  function resolveCommandLabel(d, labelKey) {
    switch (labelKey) {
      case 'cmdOpenManager':
        return d.cmdOpenManager;
      case 'cmdOpenPanel':
        return d.cmdOpenPanel;
      case 'cmdOpenSettings':
        return d.cmdOpenSettings;
      default:
        return '';
    }
  }

  function syncAllUi() {
    if (disposed) return;
    const d = dict();
    syncStatusItem();
    syncQuickPanel();
    for (const entry of commandHandles) {
      if (entry?.handle && typeof entry.handle.update === 'function') {
        try {
          entry.handle.update({ label: resolveCommandLabel(d, entry.labelKey) });
        } catch (err) {
          warnShell('command label update failed', err, 'ERR_COMMAND_UPDATE_FAILED');
        }
      }
    }
    if (quickPanelHandle && typeof quickPanelHandle.setTitle === 'function') {
      try {
        quickPanelHandle.setTitle(d.panelTitle);
      } catch (err) {
        warnShell('quick panel title update failed', err, 'ERR_TITLE_UPDATE_FAILED');
      }
    }
    if (fullModalHandle && typeof fullModalHandle.setTitle === 'function') {
      try {
        fullModalHandle.setTitle(d.title);
      } catch (err) {
        warnShell('full modal title update failed', err, 'ERR_TITLE_UPDATE_FAILED');
      }
    }
    if (settingsOverlayHandle && typeof settingsOverlayHandle.setTitle === 'function') {
      try {
        settingsOverlayHandle.setTitle(d.title);
      } catch (err) {
        warnShell('settings overlay title update failed', err, 'ERR_TITLE_UPDATE_FAILED');
      }
    }
    if (fullModalPanel) fullModalPanel.syncLang();
    if (settingsCanvasPanel) settingsCanvasPanel.syncLang();
  }

  function propagateRemoteDisconnectedToPanels() {
    if (fullModalPanel && typeof fullModalPanel.notifyRemoteBridgeDisconnected === 'function') {
      fullModalPanel.notifyRemoteBridgeDisconnected();
    }
    if (settingsCanvasPanel && typeof settingsCanvasPanel.notifyRemoteBridgeDisconnected === 'function') {
      settingsCanvasPanel.notifyRemoteBridgeDisconnected();
    }
  }

  function applyShellRemoteDisconnected({ showToast = false, syncAll = false } = {}) {
    if (disposed) return;
    disconnectEpoch += 1;
    snapshotRequestSeq += 1;
    stopQuickRefreshPoll();
    refreshBusyServer = null;
    toggleBusy = false;
    remoteBridgeDisconnected = true;
    configCorruptDesktopRecovery = false;
    latestSnapshot = null;
    latestError = '';
    latestErrorKey = null;
    propagateRemoteDisconnectedToPanels();
    if (showToast) {
      runtime.showToast({ message: dict().remoteBridgeDisconnectedNotice, variant: 'warning' });
    }
    if (syncAll) {
      syncAllUi();
    } else {
      syncStatusItem();
      syncQuickPanel();
    }
  }

  async function refreshSnapshot() {
    if (disposed) return null;
    if (runtime.getConfigStoreMode() === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED) {
      applyShellRemoteDisconnected();
      return null;
    }
    const seq = ++snapshotRequestSeq;
    const epoch = disconnectEpoch;
    try {
      const snap = await service.getSnapshot({ includeRawText: false });
      if (disposed || seq !== snapshotRequestSeq || epoch !== disconnectEpoch) return null;
      if (snap && snap.ok) {
        remoteBridgeDisconnected = false;
        configCorruptDesktopRecovery = false;
        latestSnapshot = snap;
        latestError = '';
        latestErrorKey = null;
      } else {
        const joinedErr = Array.isArray(snap?.errors) && snap.errors.length ? snap.errors.join(' ') : '';
        if (
          snap?.code === CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED_CODE ||
          (Array.isArray(snap?.errors) && snap.errors.includes(ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED))
        ) {
          configCorruptDesktopRecovery = true;
          latestSnapshot = null;
          latestError = '';
          latestErrorKey = 'configCorruptDesktopRecoveryNotice';
        } else if (isRemoteBridgeDisconnectedReason(snap?.code || joinedErr)) {
          applyShellRemoteDisconnected();
          return null;
        } else {
          configCorruptDesktopRecovery = false;
          latestError = joinedErr;
          latestErrorKey = joinedErr ? null : 'loadErrorAlert';
        }
      }
    } catch (err) {
      if (disposed || seq !== snapshotRequestSeq || epoch !== disconnectEpoch) return null;
      const errCode = String(err?.code || '');
      const errMsg = String(err?.message || '');
      if (
        errCode === CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED_CODE ||
        errMsg === ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED
      ) {
        configCorruptDesktopRecovery = true;
        latestSnapshot = null;
        latestError = '';
        latestErrorKey = 'configCorruptDesktopRecoveryNotice';
      } else if (isRemoteBridgeDisconnectedReason(err)) {
        applyShellRemoteDisconnected();
        return null;
      } else {
        configCorruptDesktopRecovery = false;
        const redacted = redactText(err?.message || '');
        latestError = redacted;
        latestErrorKey = redacted ? null : 'loadErrorAlert';
      }
    }
    syncStatusItem();
    syncQuickPanel();
    return latestSnapshot;
  }

  function emitQuickToggleToast(name, disabled, res) {
    if (getMode() !== CONFIG_STORE_MODES.HOST_BRIDGE || res?.hostRefreshed === true) {
      runtime.showToast({ message: dict().toggledToast(name, disabled), variant: 'success' });
      return;
    }
    if (res?.hostRefreshed === false) {
      runtime.showToast({ message: dict().toggledHostRefreshFailedToast(name, disabled), variant: 'warning' });
      return;
    }
    runtime.showToast({ message: dict().toggledPendingHostRefreshToast(name, disabled), variant: 'info' });
  }

  async function handleQuickRefresh() {
    const epoch = disconnectEpoch;
    await refreshSnapshot();
    if (
      disposed ||
      epoch !== disconnectEpoch ||
      latestError ||
      latestErrorKey ||
      configCorruptDesktopRecovery ||
      remoteBridgeDisconnected ||
      !latestSnapshot?.ok
    ) {
      return;
    }
    const count = Array.isArray(latestSnapshot.globalConfig?.servers) ? latestSnapshot.globalConfig.servers.length : 0;
    const canRefreshHost =
      getMode() === CONFIG_STORE_MODES.HOST_BRIDGE &&
      typeof service.supportsHostRefresh === 'function' &&
      service.supportsHostRefresh() &&
      typeof service.refreshHostMcpServers === 'function';
    if (!canRefreshHost) {
      runtime.showToast({ message: dict().reloadedToast(count), variant: 'success' });
      return;
    }
    try {
      const hr = await service.refreshHostMcpServers();
      if (disposed || epoch !== disconnectEpoch) return;
      if (
        isRemoteBridgeDisconnectedReason(
          hr?.code || hr?.hostRefreshReason || (hr?.errors || []).join(' ')
        )
      ) {
        markQuickRemoteDisconnected();
        return;
      }
      if (hr?.ok && hr?.hostRefreshed === true) {
        await refreshSnapshot();
        if (
          disposed ||
          epoch !== disconnectEpoch ||
          latestError ||
          latestErrorKey ||
          configCorruptDesktopRecovery ||
          remoteBridgeDisconnected ||
          !latestSnapshot?.ok
        ) {
          return;
        }
        const freshCount = Array.isArray(latestSnapshot.globalConfig?.servers)
          ? latestSnapshot.globalConfig.servers.length
          : count;
        runtime.showToast({ message: dict().reloadedAndHostRefreshedToast(freshCount), variant: 'success' });
        return;
      }
      if (hr?.supported === false) {
        runtime.showToast({ message: dict().reloadedToast(count), variant: 'success' });
        return;
      }
      runtime.showToast({ message: dict().reloadedHostRefreshFailedToast(count), variant: 'warning' });
    } catch (err) {
      if (disposed || epoch !== disconnectEpoch) return;
      if (isRemoteBridgeDisconnectedReason(err)) {
        markQuickRemoteDisconnected();
        return;
      }
      runtime.showToast({ message: dict().reloadedHostRefreshFailedToast(count), variant: 'warning' });
    }
  }

  function markQuickRemoteDisconnected({ showToast = true } = {}) {
    applyShellRemoteDisconnected({ showToast, syncAll: true });
  }

  async function handleQuickRefreshServer(payload) {
    if (!payload || !payload.name || disposed || refreshBusyServer || !supportsServerRefresh()) return;
    const name = String(payload.name);
    const epoch = disconnectEpoch;
    stopQuickRefreshPoll();
    refreshBusyServer = name;
    syncQuickPanel();
    try {
      const hr =
        typeof service.refreshHostMcpServer === 'function'
          ? await service.refreshHostMcpServer({ serverName: name })
          : await service.refreshHostMcpServers();
      if (disposed || epoch !== disconnectEpoch) return;
      if (
        isRemoteBridgeDisconnectedReason(
          hr?.code || hr?.hostRefreshReason || (hr?.errors || []).join(' ')
        )
      ) {
        markQuickRemoteDisconnected();
        return;
      }
      if (!hr?.ok || hr?.hostRefreshed !== true) {
        runtime.showToast({ message: dict().serverRefreshFailedToast(name), variant: 'warning' });
        return;
      }
      await refreshSnapshot();
      if (
        disposed ||
        epoch !== disconnectEpoch ||
        latestError ||
        latestErrorKey ||
        configCorruptDesktopRecovery ||
        remoteBridgeDisconnected ||
        !latestSnapshot?.ok
      ) {
        return;
      }
      if (fullModalPanel) void fullModalPanel.refresh();
      if (settingsCanvasPanel) void settingsCanvasPanel.refresh();
      if (isQuickServerLoading(latestSnapshot, name) && refreshPollMaxAttempts > 0) {
        runtime.showToast({ message: dict().serverRefreshingLoadingToast(name), variant: 'info' });
        startQuickRefreshPoll(name);
        return;
      }
      emitQuickServerRefreshToast(name, latestSnapshot);
    } catch (err) {
      if (disposed || epoch !== disconnectEpoch) return;
      if (isRemoteBridgeDisconnectedReason(err)) {
        markQuickRemoteDisconnected();
      } else {
        runtime.showToast({ message: dict().serverRefreshFailedToast(name), variant: 'warning' });
      }
    } finally {
      if (epoch === disconnectEpoch) {
        refreshBusyServer = null;
        if (!disposed) syncQuickPanel();
      }
    }
  }

  let oauthBusyServer = null;

  async function handleQuickStartOAuth(payload) {
    if (!payload || !payload.name || disposed || oauthBusyServer || !supportsOAuth()) return;
    const name = String(payload.name);
    const epoch = disconnectEpoch;
    oauthBusyServer = name;
    try {
      const res = await service.startServerOAuth({
        serverName: name,
        openBrowser: surface !== ADDON_SURFACES.REMOTE_WEB,
      });
      if (disposed || epoch !== disconnectEpoch) return;
      if (isRemoteBridgeDisconnectedReason(res?.code || (res?.errors || []).join(' '))) {
        markQuickRemoteDisconnected();
        return;
      }
      if (!res?.ok) {
        runtime.showToast({ message: dict().oauthStartFailedToast(name), variant: 'error' });
        return;
      }
      if (res.opened && res.mode !== OAUTH_SIGN_IN_MODES.PASTE) {
        runtime.showToast({ message: dict().oauthBrowserOpenedToast(name), variant: 'info' });
        return;
      }
      runtime.showToast({ message: dict().oauthNeedsManualToast(name), variant: 'info' });
      if (quickPanelHandle) {
        try {
          quickPanelHandle.close();
        } catch (err) {
          warnShell('quick panel close failed', err, 'ERR_PANEL_CLOSE_FAILED');
        }
      }
      openFullModal();
    } catch (err) {
      if (disposed || epoch !== disconnectEpoch) return;
      if (isRemoteBridgeDisconnectedReason(err)) {
        markQuickRemoteDisconnected();
      } else {
        runtime.showToast({ message: dict().oauthStartFailedToast(name), variant: 'error' });
      }
    } finally {
      if (oauthBusyServer === name) {
        oauthBusyServer = null;
      }
    }
  }

  async function handleQuickToggle(payload) {
    if (!payload || !payload.name || disposed || toggleBusy) return;
    const epoch = disconnectEpoch;
    toggleBusy = true;
    syncQuickPanel();
    try {
      if (!latestSnapshot) {
        await refreshSnapshot();
        if (!latestSnapshot || disposed || epoch !== disconnectEpoch) return;
      }
      const res = await service.toggleServerDisabled({
        name: payload.name,
        disabled: Boolean(payload.disabled),
        expectedSha256: latestSnapshot.globalConfig.sha256,
      });
      if (disposed || epoch !== disconnectEpoch) return;
      if (res.code === ERROR_CODES.CONFLICT) {
        runtime.showToast({ message: dict().conflictToast, variant: 'warning' });
        await refreshSnapshot();
        return;
      }
      if (isRemoteBridgeDisconnectedReason(res.code || (res.errors || []).join(' '))) {
        markQuickRemoteDisconnected();
        return;
      }
      if (!res.ok) {
        runtime.showToast({ message: (res.errors || [dict().toggleFailedToast]).join(' '), variant: 'error' });
        return;
      }
      emitQuickToggleToast(payload.name, Boolean(payload.disabled), res);
      await refreshSnapshot();
      if (disposed || epoch !== disconnectEpoch) return;
      if (fullModalPanel) void fullModalPanel.refresh();
      if (settingsCanvasPanel) void settingsCanvasPanel.refresh();
    } catch (err) {
      if (!disposed && epoch === disconnectEpoch) {
        if (isRemoteBridgeDisconnectedReason(err)) {
          markQuickRemoteDisconnected();
        } else {
          runtime.showToast({ message: redactText(err?.message || '') || dict().toggleFailedToast, variant: 'error' });
        }
      }
    } finally {
      if (epoch === disconnectEpoch) {
        toggleBusy = false;
        if (!disposed) syncQuickPanel();
      }
    }
  }

  function mountNativePanelInCanvas(canvasRoot, overlayHandle, panelSurface) {
    if (!canvasRoot || disposed) return null;
    const styleEl = runtime.createStyleElementSafe(buildNativePanelCss());
    if (styleEl && typeof canvasRoot.appendChild === 'function') {
      canvasRoot.appendChild(styleEl);
    }
    const panel = createNativeMcpPanel({
      runtime,
      service,
      mode: null,
      surface: panelSurface,
      inline: (overlayHandle?.surfaceMode || overlayHandle?.kind) === 'inline-settings',
      showLangSwitch: false,
      doc,
      win,
      onLangChange: () => syncAllUi(),
      onSnapshotChange: (snap) => {
        remoteBridgeDisconnected = false;
        configCorruptDesktopRecovery = false;
        latestSnapshot = snap;
        latestError = '';
        latestErrorKey = null;
        syncStatusItem();
        syncQuickPanel();
      },
      onRemoteBridgeDisconnect: () => markQuickRemoteDisconnected({ showToast: false }),
    });
    canvasRoot.appendChild(panel.element);
    let removeEscape = null;
    if (typeof overlayHandle?.pushEscapeHandler === 'function' && typeof panel.handleEscape === 'function') {
      removeEscape = overlayHandle.pushEscapeHandler(() => panel.handleEscape());
    }
    return Object.freeze({
      element: panel.element,
      syncLang: panel.syncLang,
      refresh: panel.refresh,
      handleEscape: panel.handleEscape,
      notifyRemoteBridgeDisconnected: panel.notifyRemoteBridgeDisconnected,
      dispose: () => {
        if (typeof removeEscape === 'function') {
          try {
            removeEscape();
          } catch (err) {
            warnShell('escape handler cleanup failed', err, 'ERR_DISPOSE_FAILED');
          }
          removeEscape = null;
        }
        panel.dispose();
      },
    });
  }

  function openFullModal() {
    if (disposed) return null;
    if (fullModalHandle) {
      try {
        fullModalHandle.close();
      } catch (err) {
        warnShell('previous full modal close failed', err, 'ERR_MODAL_CLOSE_FAILED');
      }
      fullModalHandle = null;
    }
    if (fullModalPanel) {
      fullModalPanel.dispose();
      fullModalPanel = null;
    }

    const handle = runtime.openModal({
      title: dict().title,
      getTitle: () => dict().title,
      showLocaleSwitch: true,
      placement: {
        zone: 'surface-center',
        surface: 'auto',
        width: 820,
        maxHeight: 720,
      },
      onClose: () => {
        if (fullModalPanel) {
          fullModalPanel.dispose();
          fullModalPanel = null;
        }
        fullModalHandle = null;
      },
    });
    fullModalHandle = handle;
    if (handle && handle.bodyEl) {
      fullModalPanel = mountNativePanelInCanvas(handle.bodyEl, handle, 'customizations');
    }
    return handle;
  }

  function openQuickPanel(anchorEl = null) {
    if (disposed) return null;
    if (quickPanelHandle) {
      try {
        quickPanelHandle.close();
      } catch (err) {
        warnShell('previous quick panel close failed', err, 'ERR_PANEL_CLOSE_FAILED');
      }
      quickPanelHandle = null;
    }

    const { tree, state } = buildQuickPanelSchema({
      snapshot: latestSnapshot,
      mode: getMode(),
      surface,
      lang: getLang(),
      errorMessage: resolveLatestErrorText(),
      remoteBridgeConnected: isRemoteBridgeConnected(),
      configCorruptDesktopRecovery,
      supportsOAuth: supportsOAuth(),
      supportsServerRefresh: supportsServerRefresh(),
      refreshBusyServer,
      toggleBusy,
    });

    const placement = {
      zone: 'drawer',
      side: 'right',
      width: 420,
      ...(anchorEl ? { anchorEl } : {}),
    };

    const handle = runtime.openPanel({
      title: dict().panelTitle,
      getTitle: () => dict().panelTitle,
      showLocaleSwitch: true,
      placement,
      tree,
      state,
      onChange: (ev) => {
        if (ev && ev.field === 'lang' && (ev.value === 'en' || ev.value === 'ko')) {
          runtime.writeSavedLang(ev.value);
          syncAllUi();
        }
      },
      onAction: (ev) => {
        if (!ev) return;
        if (ev.actionId === QUICK_PANEL_ACTIONS.OPEN_FULL_EDITOR) {
          if (quickPanelHandle) {
            try {
              quickPanelHandle.close();
            } catch (err) {
              warnShell('quick panel close on editor open failed', err, 'ERR_PANEL_CLOSE_FAILED');
            }
          }
          openFullModal();
        } else if (ev.actionId === QUICK_PANEL_ACTIONS.REFRESH) {
          void handleQuickRefresh().catch((err) => {
            warnShell('quick refresh failed', err, 'ERR_QUICK_REFRESH_FAILED');
          });
        } else if (ev.actionId === QUICK_PANEL_ACTIONS.TOGGLE_SERVER) {
          void handleQuickToggle(ev.payload);
        } else if (ev.actionId === QUICK_PANEL_ACTIONS.START_OAUTH) {
          void handleQuickStartOAuth(ev.payload);
        } else if (ev.actionId === QUICK_PANEL_ACTIONS.REFRESH_SERVER) {
          void handleQuickRefreshServer(ev.payload);
        }
      },
      onClose: () => {
        stopQuickRefreshPoll();
        quickPanelHandle = null;
      },
    });
    quickPanelHandle = handle;
    void refreshSnapshot();
    return handle;
  }

  function openSettingsPage() {
    if (disposed || !settingsPageHandle) return null;
    return settingsPageHandle.open();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stopQuickRefreshPoll();
    refreshBusyServer = null;
    toggleBusy = false;
    if (disposableStore) {
      try {
        disposableStore.dispose();
      } catch (err) {
        warnShell('disposableStore teardown failed', err, 'ERR_DISPOSE_FAILED');
      }
    }
    const fallbackSnapshot = Array.from(fallbackDisposables.values()).reverse();
    fallbackDisposables.clear();
    for (const entry of fallbackSnapshot) {
      try {
        if (typeof entry === 'function') entry();
        else if (typeof entry?.dispose === 'function') entry.dispose();
        else if (typeof entry?.unregister === 'function') entry.unregister();
      } catch (err) {
        warnShell('fallback disposable teardown failed', err, 'ERR_DISPOSE_FAILED');
      }
    }
    commandHandles = [];
    if (quickPanelHandle) {
      try {
        quickPanelHandle.close();
      } catch (err) {
        warnShell('quick panel close on dispose failed', err, 'ERR_DISPOSE_FAILED');
      }
      quickPanelHandle = null;
    }
    if (fullModalHandle) {
      try {
        fullModalHandle.close();
      } catch (err) {
        warnShell('full modal close on dispose failed', err, 'ERR_DISPOSE_FAILED');
      }
      fullModalHandle = null;
    }
    if (fullModalPanel) {
      fullModalPanel.dispose();
      fullModalPanel = null;
    }
    if (settingsCanvasPanel) {
      settingsCanvasPanel.dispose();
      settingsCanvasPanel = null;
    }
    settingsOverlayHandle = null;
    statusItemHandle = null;
    sectionActionHandle = null;
    settingsPageHandle = null;
  }

  function start() {
    if (disposed) return;
    const d = dict();

    // Host v3.0.3 contract:
    // - Desktop renders inline inside Settings via registerSettingsPage() only (no status item).
    // - Remote Web registers registerStatusItem() for the bottom-right entry point.
    if (surface === ADDON_SURFACES.REMOTE_WEB) {
      statusItemHandle = trackDisposable(
        runtime.registerStatusItem({
          id: V3_IDS.STATUS_ITEM,
          label: d.statusLabel,
          getLabel: () => dict().statusLabel,
          surfaces: [ADDON_SURFACES.REMOTE_WEB],
          tooltip: d.statusTooltip(getMode(), 0),
          align: 'right',
          priority: 60,
          onClick: (ev) => {
            openQuickPanel(ev?.anchorEl || null);
          },
        })
      );
    }

    // Extenra v6.1.0+ Tier-1 Declarative Section Action:
    // Mounts a host-styled action button on the Customizations -> MCP Servers section header
    // (Desktop & Remote Web) with zero plugin-side DOM scraping.
    const canMountSectionAction =
      typeof runtime.registerSectionAction === 'function' &&
      (typeof runtime.hasSectionTarget === 'function' ? runtime.hasSectionTarget(V3_IDS.SECTION_TARGET) : true);
    if (canMountSectionAction) {
      sectionActionHandle = trackDisposable(
        runtime.registerSectionAction({
          id: V3_IDS.SECTION_ACTION,
          target: V3_IDS.SECTION_TARGET,
          label: d.title,
          getLabel: () => dict().title,
          surfaces: [ADDON_SURFACES.DESKTOP, ADDON_SURFACES.REMOTE_WEB],
          tooltip: d.statusTooltip(getMode(), 0),
          order: 60,
          onClick: () => {
            openFullModal();
          },
        })
      );
    }

    settingsPageHandle = trackDisposable(
      runtime.registerSettingsPage({
        id: V3_IDS.SETTINGS_PAGE,
        title: d.title,
        getTitle: () => dict().title,
        showLocaleSwitch: true,
        order: 60,
        width: 820,
        render: (canvasRoot, handle) => {
          if (settingsCanvasPanel) {
            settingsCanvasPanel.dispose();
            settingsCanvasPanel = null;
          }
          settingsOverlayHandle = handle || null;
          settingsCanvasPanel = mountNativePanelInCanvas(canvasRoot, handle, 'settings');
        },
        onClose: () => {
          settingsOverlayHandle = null;
          if (settingsCanvasPanel) {
            settingsCanvasPanel.dispose();
            settingsCanvasPanel = null;
          }
        },
      })
    );

    commandHandles = [
      {
        labelKey: 'cmdOpenManager',
        handle: trackDisposable(
          runtime.registerCommand(V3_IDS.CMD_OPEN_MANAGER, {
            label: d.cmdOpenManager,
            getLabel: () => dict().cmdOpenManager,
            shortcut: 'Alt+Shift+M',
            run: () => openFullModal(),
          })
        ),
      },
      {
        labelKey: 'cmdOpenPanel',
        handle: trackDisposable(
          runtime.registerCommand(V3_IDS.CMD_OPEN_PANEL, {
            label: d.cmdOpenPanel,
            getLabel: () => dict().cmdOpenPanel,
            run: () => openQuickPanel(),
          })
        ),
      },
      {
        labelKey: 'cmdOpenSettings',
        handle: trackDisposable(
          runtime.registerCommand(V3_IDS.CMD_OPEN_SETTINGS, {
            label: d.cmdOpenSettings,
            getLabel: () => dict().cmdOpenSettings,
            run: () => openSettingsPage(),
          })
        ),
      },
    ];

    trackDisposable(
      runtime.onStorageChange((ev) => {
        if (!ev || disposed) return;
        if (ev.key === LANG_STORAGE_KEY) {
          syncAllUi();
        } else if (ev.key === STORAGE_DRAFT_KEY) {
          void refreshSnapshot();
        }
      })
    );
    trackDisposable(
      runtime.onThemeChange(() => {
        syncQuickPanel();
      })
    );
    if (typeof runtime.onLocaleChange === 'function') {
      trackDisposable(
        runtime.onLocaleChange(() => {
          if (!disposed) syncAllUi();
        })
      );
    }
    if (typeof runtime.onRemoteBridgeChange === 'function') {
      trackDisposable(
        runtime.onRemoteBridgeChange(() => {
          if (disposed) return;
          if (runtime.getConfigStoreMode() === CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED) {
            applyShellRemoteDisconnected({ showToast: false, syncAll: true });
            return;
          }
          remoteBridgeDisconnected = false;
          latestError = '';
          latestErrorKey = null;
          configCorruptDesktopRecovery = false;
          void refreshSnapshot();
          if (fullModalPanel) void fullModalPanel.refresh();
          if (settingsCanvasPanel) void settingsCanvasPanel.refresh();
          syncAllUi();
        })
      );
    }
    if (typeof runtime.onVisibilityChange === 'function') {
      trackDisposable(
        runtime.onVisibilityChange((ev) => {
          if (disposed) return;
          quickRefreshPoller.onVisibility(ev?.visible);
        })
      );
    }
    if (typeof runtime.onUpdateStatusChange === 'function') {
      let notifiedVersion = null;
      trackDisposable(
        runtime.onUpdateStatusChange((status) => {
          if (disposed || !status?.supported || !status?.updateAvailable || !status?.latestVersion) return;
          if (notifiedVersion === status.latestVersion) return;
          notifiedVersion = status.latestVersion;
          const currentDict = dict();
          runtime.showToast({
            message: currentDict.updateAvailableToast(status.latestVersion),
            variant: 'info',
            action: {
              label: currentDict.updateToastAction,
              onClick: () => openFullModal(),
            },
          });
        })
      );
    }

    if (runtime.signal && typeof runtime.signal.addEventListener === 'function') {
      const onAbort = () => dispose();
      if (typeof runtime.addManagedListener === 'function') {
        trackDisposable(runtime.addManagedListener(runtime.signal, 'abort', onAbort, { once: true }));
      } else {
        runtime.signal.addEventListener('abort', onAbort, { once: true });
        trackDisposable(() => {
          try {
            runtime.signal.removeEventListener('abort', onAbort);
          } catch (err) {
            warnShell('abort listener cleanup failed', err, 'ERR_DISPOSE_FAILED');
          }
        });
      }
    }
    runtime.onDispose(() => dispose());

    void runtime.loadSavedLang().then(() => {
      if (!disposed) syncAllUi();
    });
    void refreshSnapshot();
  }

  return Object.freeze({
    start,
    openQuickPanel,
    openFullModal,
    openSettingsPage,
    refreshSnapshot,
    getQuickPanelHandle: () => quickPanelHandle,
    getFullModalHandle: () => fullModalHandle,
    dispose,
  });
}
