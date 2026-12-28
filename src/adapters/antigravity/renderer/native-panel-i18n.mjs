/**
 * Native Panel Bilingual I18N & Runtime Status Presentation (`src/adapters/antigravity/renderer/native-panel-i18n.mjs`).
 *
 * SOLID Boundaries:
 * - SRP: Owns the EN/KO translation table, fixed-arity `createPanelTranslator(getLang)` (no dynamic function
 *   dispatch or rest-param aliasing), and pure `resolveRuntimeStatusPresentation(server, t)`.
 */

import { MCP_SERVER_STATUS } from '../../../core/model.mjs';
import NATIVE_PANEL_STATIC_I18N from './native-panel-i18n.json' with { type: 'json' };

function buildBilingualI18n(entries) {
  const pairs = Object.entries(entries);
  const en = Object.fromEntries(pairs.map(([key, pair]) => [key, pair.at(0)]));
  const ko = Object.fromEntries(pairs.map(([key, pair]) => [key, pair.at(1)]));
  return {
    en: Object.freeze(en),
    ko: Object.freeze(ko),
  };
}

const STATIC_I18N = Object.freeze(buildBilingualI18n(NATIVE_PANEL_STATIC_I18N));
const STATIC_I18N_EN_MAP = new Map(Object.entries(STATIC_I18N.en));
const STATIC_I18N_KO_MAP = new Map(Object.entries(STATIC_I18N.ko));

function formatDynamicEn(key, a, b, c) {
  switch (key) {
    case 'reloadedConfigNotice':
      return `Reloaded mcp_config.json from disk (${a} global server${a === 1 ? '' : 's'}).`;
    case 'reloadedAndHostRefreshedNotice':
      return `Reloaded mcp_config.json (${a} global server${a === 1 ? '' : 's'}) and refreshed Antigravity MCP servers.`;
    case 'reloadedHostRefreshFailedNotice':
      return `Reloaded mcp_config.json (${a} global server${a === 1 ? '' : 's'}), but host MCP refresh failed${b ? ` (${b})` : ''}.`;
    case 'reloadedDraftNotice':
      return `Reloaded browser draft (${a} server${a === 1 ? '' : 's'}).`;
    case 'savedHostRefreshFailedNotice':
      return `Saved mcp_config.json, but host MCP refresh failed${a ? ` (${a})` : ''}. Retry host refresh or start a new turn to update the native MCP Servers list.`;
    case 'refreshServerTitle':
      return `Refresh "${a}" tools and metadata`;
    case 'serverRefreshedNotice':
      return Number(b) > 0
        ? `Refreshed "${a}" (${Number(b)} tool${Number(b) === 1 ? '' : 's'}).`
        : `Refreshed "${a}" metadata.`;
    case 'serverRefreshedAuthRequiredNotice':
      return `Refreshed "${a}" status (authentication required).`;
    case 'serverRefreshedErrorNotice':
      return `Refreshed "${a}", but the server reported an error${b ? ` (${b})` : ''}.`;
    case 'serverRefreshingLoadingNotice':
      return `Refreshing "${a}" metadata… waiting for updated tools.`;
    case 'serverRefreshStillLoadingNotice':
      return `"${a}" is still loading metadata. Click Refresh again shortly to check updated tools.`;
    case 'serverRefreshFailedNotice':
      return `Failed to refresh "${a}"${b ? ` (${b})` : ''}.`;
    case 'hostRefreshFailedNotice':
      return `Host MCP refresh failed${a ? ` (${a})` : ''}. Start a new turn or restart Antigravity to sync.`;
    case 'remoteStorageQuota':
      return `Storage: ${a ?? '0'} / ${b ?? '0'} KB (${c ?? 0}%)`;
    case 'storagePersistenceDurable':
      return `Persistent (${a ?? 'storage'})`;
    case 'confirmStdioTitle':
      return `Confirm Local Stdio Command: ${a || ''}`;
    case 'brokenJsonTitle':
      return `Broken mcp_config.json detected${a}`;
    case 'addKvItem':
      return `+ Add ${a}`;
    case 'editServerTitle':
      return `Edit Server: ${a}`;
    case 'legacyDetected':
      return `Legacy config detected (${a} server(s))`;
    case 'importNamed':
      return `Import "${a}"`;
    case 'globalServersTitle':
      return `Global MCP Servers (${a})`;
    case 'pluginServersTitle':
      return `Plugin MCP Servers (Read-Only · ${a})`;
    case 'oauthFlowTitle':
      return `OAuth Sign-In: ${a || ''}`;
    case 'oauthBrowserOpenedNotice':
      return `Opened browser for "${a}" OAuth sign-in. Complete login in your browser; status updates automatically.`;
    case 'oauthCompletedNotice':
      return `Authenticated "${a}" successfully.`;
    case 'oauthPollTimeoutNotice':
      return `Still waiting for "${a}" OAuth sign-in. After completing login in your browser, click Reload Config.`;
    case 'oauthStartFailed':
      return `Failed to start OAuth sign-in for "${a}"${b ? ` (${b})` : ''}.`;
    case 'oauthCompleteFailed':
      return `Failed to complete OAuth sign-in for "${a}"${b ? ` (${b})` : ''}.`;
    case 'oauthDisconnectConfirmTitle':
      return `Sign Out: ${a || ''}`;
    case 'oauthDisconnectConfirmMessage':
      return `Disconnect the saved OAuth session for "${a}"?`;
    case 'oauthDisconnectedNotice':
      return `Signed out of "${a}".`;
    case 'oauthDisconnectFailed':
      return `Failed to sign out of "${a}"${b ? ` (${b})` : ''}.`;
    case 'toolsSuffix':
      return ` · ${a} tools`;
    case 'pluginBadge':
      return `Plugin · ${a}${b ? ' (Disabled)' : ''}`;
    case 'collidesWithGlobal':
      return `Collides with global "${a}"`;
    case 'updateAvailableBanner':
      return `Update available: v${a} (current v${b || '?'})`;
    case 'updateConfirmMessage':
      return `Download and apply verified release v${a}?`;
    case 'updateUpToDateNotice':
      return `Antigravity MCP Manager is up to date (v${a}).`;
    case 'updateAppliedNotice':
      return `Updated to v${a}. Restart Antigravity if prompted to load the updated bundle.`;
    case 'updateTrustApprovalNotice':
      return `Updated to v${a}${b ? ` (SHA-256 ${b}…)` : ''}. Confirm trust approval in Extenra Settings -> Native Host Addons to activate.`;
    case 'updateHostApprovalNotice':
      return `v${a || 'latest'} requires explicit host approval${b ? ` (permission changes: ${b})` : ''}. Apply the update in Extenra Settings -> Addon Manager.`;
    case 'updateCheckFailedNotice':
      return `Update check failed${a ? ` (${a})` : ''}.`;
    case 'updateApplyFailedNotice':
      return `Update failed${a ? ` (${a})` : ''}.`;
    case 'hostRestartRequiredBanner':
      return `Extenra${a ? ` v${a}` : ''} host update is staged. Restart Antigravity Desktop to apply it.`;
    case 'hostUpdateAvailableBanner':
      return `Extenra host update available: v${a} (current v${b || '?'}). Upgrade via Extenra Settings.`;
    case 'pendingTrustApprovalBanner':
      return `Trust approval pending${a ? ` for v${a}` : ''}. Confirm SHA-256 trust in Extenra Settings -> Native Host Addons to activate.`;
    case 'deleteConfirmMessage':
      return `Delete global MCP server "${a ?? ''}" from mcp_config.json?`;
    default:
      return null;
  }
}

function formatDynamicKo(key, a, b, c) {
  switch (key) {
    case 'reloadedConfigNotice':
      return `설정 파일을 다시 불러왔습니다 (전역 서버 ${a}개).`;
    case 'reloadedAndHostRefreshedNotice':
      return `설정을 다시 불러오고 Antigravity MCP 서버 목록을 갱신했습니다 (전역 서버 ${a}개).`;
    case 'reloadedHostRefreshFailedNotice':
      return `설정은 다시 불러왔으나(전역 서버 ${a}개) 호스트 MCP 목록 갱신에 실패했습니다${b ? ` (${b})` : ''}.`;
    case 'reloadedDraftNotice':
      return `임시 초안을 다시 불러왔습니다 (서버 ${a}개).`;
    case 'savedHostRefreshFailedNotice':
      return `mcp_config.json에 저장했으나 호스트 MCP 목록 갱신에 실패했습니다${a ? ` (${a})` : ''}. 호스트 갱신 재시도 또는 새 대화 시작 후 확인해 주세요.`;
    case 'refreshServerTitle':
      return `"${a}" 갱신 (메타데이터와 도구 목록 새로 불러오기)`;
    case 'serverRefreshedNotice':
      return Number(b) > 0
        ? `"${a}" 메타데이터를 갱신했습니다 (도구 ${Number(b)}개).`
        : `"${a}" 메타데이터를 갱신했습니다.`;
    case 'serverRefreshedAuthRequiredNotice':
      return `"${a}" 상태를 갱신했습니다 (인증 필요).`;
    case 'serverRefreshedErrorNotice':
      return `"${a}" 갱신을 완료했으나 서버 오류가 보고되었습니다${b ? ` (${b})` : ''}.`;
    case 'serverRefreshingLoadingNotice':
      return `"${a}" 메타데이터를 새로 불러오는 중입니다…`;
    case 'serverRefreshStillLoadingNotice':
      return `"${a}" 메타데이터를 계속 불러오는 중입니다. 잠시 후 갱신을 다시 눌러 확인해 주세요.`;
    case 'serverRefreshFailedNotice':
      return `"${a}" 메타데이터 갱신에 실패했습니다${b ? ` (${b})` : ''}.`;
    case 'hostRefreshFailedNotice':
      return `호스트 MCP 목록 갱신에 실패했습니다${a ? ` (${a})` : ''}. 새 대화를 시작하거나 Antigravity를 재시작하세요.`;
    case 'remoteStorageQuota':
      return `저장소: ${a ?? '0'} / ${b ?? '0'} KB (${c ?? 0}%)`;
    case 'storagePersistenceDurable':
      return `영구 저장 (${a ?? 'storage'})`;
    case 'confirmStdioTitle':
      return `로컬 Stdio 명령 확인: ${a || ''}`;
    case 'brokenJsonTitle':
      return `손상된 mcp_config.json 감지${a}`;
    case 'addKvItem':
      return `+ ${a} 추가`;
    case 'editServerTitle':
      return `서버 편집: ${a}`;
    case 'legacyDetected':
      return `이전 설정 파일 감지됨 (서버 ${a}개)`;
    case 'importNamed':
      return `"${a}" 가져오기`;
    case 'globalServersTitle':
      return `전역 MCP 서버 (${a})`;
    case 'pluginServersTitle':
      return `플러그인 MCP 서버 (읽기 전용 · ${a})`;
    case 'oauthFlowTitle':
      return `OAuth 인증: ${a || ''}`;
    case 'oauthBrowserOpenedNotice':
      return `"${a}" MCP 인증 페이지를 브라우저에서 열었습니다. 브라우저에서 로그인을 완료하면 상태가 자동으로 갱신됩니다.`;
    case 'oauthCompletedNotice':
      return `"${a}" MCP 인증이 완료되었습니다.`;
    case 'oauthPollTimeoutNotice':
      return `"${a}" 인증 완료를 기다리고 있습니다. 브라우저에서 로그인을 마친 뒤 설정 다시 읽기를 눌러주세요.`;
    case 'oauthStartFailed':
      return `"${a}" OAuth 인증을 시작하지 못했습니다${b ? ` (${b})` : ''}.`;
    case 'oauthCompleteFailed':
      return `"${a}" OAuth 인증 완료 처리에 실패했습니다${b ? ` (${b})` : ''}.`;
    case 'oauthDisconnectConfirmTitle':
      return `로그아웃: ${a || ''}`;
    case 'oauthDisconnectConfirmMessage':
      return `"${a}" MCP 서버의 저장된 OAuth 인증을 해제할까요?`;
    case 'oauthDisconnectedNotice':
      return `"${a}" MCP 인증을 해제했습니다.`;
    case 'oauthDisconnectFailed':
      return `"${a}" 로그아웃에 실패했습니다${b ? ` (${b})` : ''}.`;
    case 'toolsSuffix':
      return ` · 도구 ${a}개`;
    case 'pluginBadge':
      return `플러그인 · ${a}${b ? ' (비활성화됨)' : ''}`;
    case 'collidesWithGlobal':
      return `전역 "${a}"과 이름 충돌`;
    case 'updateAvailableBanner':
      return `새 업데이트 있음: v${a} (현재 v${b || '?'})`;
    case 'updateConfirmMessage':
      return `검증된 릴리즈 v${a}을(를) 다운로드하여 적용할까요?`;
    case 'updateUpToDateNotice':
      return `Antigravity MCP 매니저가 최신 버전입니다 (v${a}).`;
    case 'updateAppliedNotice':
      return `v${a}(으)로 업데이트를 적용했습니다. 안내에 따라 Antigravity를 재시작하면 새 번들이 로드됩니다.`;
    case 'updateTrustApprovalNotice':
      return `v${a}(으)로 업데이트되었습니다${b ? ` (SHA-256 ${b}…)` : ''}. Extenra 설정 → 네이티브 호스트 애드온 목록에서 신뢰 승인을 확정해 활성화하세요.`;
    case 'updateHostApprovalNotice':
      return `v${a || '최신'} 업데이트는 보안 정책상 호스트의 명시적 승인이 필요합니다${b ? ` (권한 변경: ${b})` : ''}. Extenra 설정 → 애드온 관리에서 업데이트를 승인·적용하세요.`;
    case 'updateCheckFailedNotice':
      return `업데이트 확인에 실패했습니다${a ? ` (${a})` : ''}.`;
    case 'updateApplyFailedNotice':
      return `업데이트 적용에 실패했습니다${a ? ` (${a})` : ''}.`;
    case 'hostRestartRequiredBanner':
      return `Extenra${a ? ` v${a}` : ''} 호스트 업데이트가 준비되었습니다. Antigravity Desktop을 재시작해 적용하세요.`;
    case 'hostUpdateAvailableBanner':
      return `Extenra 호스트 업데이트 있음: v${a} (현재 v${b || '?'}). Extenra 설정에서 호스트를 업그레이드할 수 있습니다.`;
    case 'pendingTrustApprovalBanner':
      return `${a ? `v${a}의 ` : ''}SHA-256 신뢰 승인이 대기 중입니다. Extenra 설정 → 네이티브 호스트 애드온 목록에서 승인해 활성화하세요.`;
    case 'deleteConfirmMessage':
      return `전역 mcp_config.json에서 "${a ?? ''}" 서버를 삭제할까요?`;
    default:
      return null;
  }
}

const DYNAMIC_KEYS = Object.freeze([
  'reloadedConfigNotice',
  'reloadedAndHostRefreshedNotice',
  'reloadedHostRefreshFailedNotice',
  'reloadedDraftNotice',
  'savedHostRefreshFailedNotice',
  'refreshServerTitle',
  'serverRefreshedNotice',
  'serverRefreshedAuthRequiredNotice',
  'serverRefreshedErrorNotice',
  'serverRefreshingLoadingNotice',
  'serverRefreshStillLoadingNotice',
  'serverRefreshFailedNotice',
  'hostRefreshFailedNotice',
  'remoteStorageQuota',
  'storagePersistenceDurable',
  'confirmStdioTitle',
  'brokenJsonTitle',
  'addKvItem',
  'editServerTitle',
  'legacyDetected',
  'importNamed',
  'globalServersTitle',
  'pluginServersTitle',
  'oauthFlowTitle',
  'oauthBrowserOpenedNotice',
  'oauthCompletedNotice',
  'oauthPollTimeoutNotice',
  'oauthStartFailed',
  'oauthCompleteFailed',
  'oauthDisconnectConfirmTitle',
  'oauthDisconnectConfirmMessage',
  'oauthDisconnectedNotice',
  'oauthDisconnectFailed',
  'toolsSuffix',
  'pluginBadge',
  'collidesWithGlobal',
  'updateAvailableBanner',
  'updateConfirmMessage',
  'updateUpToDateNotice',
  'updateAppliedNotice',
  'updateTrustApprovalNotice',
  'updateHostApprovalNotice',
  'updateCheckFailedNotice',
  'updateApplyFailedNotice',
  'hostRestartRequiredBanner',
  'hostUpdateAvailableBanner',
  'pendingTrustApprovalBanner',
  'deleteConfirmMessage',
]);

export const NATIVE_PANEL_I18N = Object.freeze({
  en: Object.freeze(
    Object.fromEntries([
      ...Object.entries(STATIC_I18N.en),
      ...DYNAMIC_KEYS.map((k) => [k, (a, b, c) => formatDynamicEn(k, a, b, c)]),
    ])
  ),
  ko: Object.freeze(
    Object.fromEntries([
      ...Object.entries(STATIC_I18N.ko),
      ...DYNAMIC_KEYS.map((k) => [k, (a, b, c) => formatDynamicKo(k, a, b, c)]),
    ])
  ),
});

/**
 * Translates a native panel i18n key with up to three positional interpolation arguments.
 *
 * @param {'en' | 'ko'} lang
 * @param {string} key
 * @param {unknown} [a]
 * @param {unknown} [b]
 * @param {unknown} [c]
 * @returns {string}
 */
export function translatePanelKey(lang, key, a, b, c) {
  const isKo = lang === 'ko';
  const dyn = isKo ? formatDynamicKo(key, a, b, c) : formatDynamicEn(key, a, b, c);
  if (dyn !== null) return dyn;
  const map = isKo ? STATIC_I18N_KO_MAP : STATIC_I18N_EN_MAP;
  return map.has(key) ? map.get(key) : STATIC_I18N_EN_MAP.get(key);
}

/**
 * Translates a key using an optional array of positional arguments (up to 3).
 *
 * @param {'en' | 'ko'} lang
 * @param {string} key
 * @param {unknown[] | null | undefined} args
 * @returns {string}
 */
export function translatePanelKeyArgs(lang, key, args) {
  const list = Array.isArray(args) ? args : [];
  return translatePanelKey(lang, key, list[0], list[1], list[2]);
}

/**
 * Maps a server's live runtime and OAuth state into a localized badge label, tone, and action flags
 * directly from a language code (`'ko' | 'en'`) without passing a callback parameter.
 *
 * @param {Record<string, unknown>} server
 * @param {'ko' | 'en'} lang
 * @returns {Record<string, unknown>}
 */
export function resolveRuntimeStatusPresentationForLang(server, lang) {
  const safeLang = lang === 'ko' ? 'ko' : 'en';
  if (server?.disabled) {
    return {
      statusText: translatePanelKey(safeLang, 'statusDisabled'),
      statusClass: 'mcp-badge-muted',
      authBadgeText: null,
      authBadgeClass: '',
      needsAuth: false,
      isAuthenticated: false,
      errorText: null,
    };
  }
  const rt = server?.runtime;
  if (!rt || typeof rt !== 'object') {
    return {
      statusText: translatePanelKey(safeLang, 'statusConfigured'),
      statusClass: 'mcp-badge-muted',
      authBadgeText: null,
      authBadgeClass: '',
      needsAuth: false,
      isAuthenticated: false,
      errorText: null,
    };
  }
  const isAuthenticated = Boolean(rt.hasAuthToken);
  const needsAuth = !isAuthenticated && Boolean(rt.needsAuth);
  const diagSummary =
    typeof rt.diagnostic?.safeSummary === 'string' && rt.diagnostic.safeSummary.trim()
      ? rt.diagnostic.safeSummary.trim()
      : null;
  const errorText = diagSummary || (typeof rt.error === 'string' && rt.error.trim() ? rt.error.trim() : null);

  let statusText = null;
  let statusClass = 'mcp-badge-muted';
  if (rt.status === MCP_SERVER_STATUS.READY) {
    statusText = `${translatePanelKey(safeLang, 'statusReady')}${rt.toolCount ? translatePanelKey(safeLang, 'toolsSuffix', rt.toolCount) : ''}`;
    statusClass = 'mcp-badge-ok';
  } else if (rt.status === MCP_SERVER_STATUS.PENDING) {
    statusText = translatePanelKey(safeLang, 'statusPending');
  } else if (rt.status === MCP_SERVER_STATUS.DISABLED_BY_ADMIN) {
    statusText = translatePanelKey(safeLang, 'statusDisabledByAdmin');
    statusClass = 'mcp-badge-warn';
  } else if (rt.status === MCP_SERVER_STATUS.ERROR) {
    if (!needsAuth) {
      statusText = translatePanelKey(safeLang, 'statusError');
      statusClass = 'mcp-badge-err';
    }
  } else {
    statusText = `${translatePanelKey(safeLang, 'statusConfigured')}${rt.toolCount ? translatePanelKey(safeLang, 'toolsSuffix', rt.toolCount) : ''}`;
    statusClass = errorText ? 'mcp-badge-err' : 'mcp-badge-muted';
  }

  let authBadgeText = null;
  let authBadgeClass = '';
  if (needsAuth) {
    authBadgeText = translatePanelKey(safeLang, 'authRequired');
    authBadgeClass = 'mcp-badge-warn';
  } else if (isAuthenticated) {
    authBadgeText = translatePanelKey(safeLang, 'authAuthenticated');
    authBadgeClass = 'mcp-badge-ok';
  }

  return {
    statusText,
    statusClass,
    authBadgeText,
    authBadgeClass,
    needsAuth,
    isAuthenticated,
    errorText,
  };
}

/**
 * Maps a server's live runtime and OAuth state into a localized badge label, tone, and action flags.
 *
 * @param {Record<string, unknown>} server
 * @param {(key: string, a?: unknown, b?: unknown, c?: unknown) => string} t
 * @returns {Record<string, unknown>}
 */
export function resolveRuntimeStatusPresentation(server, t) {
  if (server?.disabled) {
    return {
      statusText: t('statusDisabled'),
      statusClass: 'mcp-badge-muted',
      authBadgeText: null,
      authBadgeClass: '',
      needsAuth: false,
      isAuthenticated: false,
      errorText: null,
    };
  }
  const rt = server?.runtime;
  if (!rt || typeof rt !== 'object') {
    return {
      statusText: t('statusConfigured'),
      statusClass: 'mcp-badge-muted',
      authBadgeText: null,
      authBadgeClass: '',
      needsAuth: false,
      isAuthenticated: false,
      errorText: null,
    };
  }
  const isAuthenticated = Boolean(rt.hasAuthToken);
  const needsAuth = !isAuthenticated && Boolean(rt.needsAuth);
  const diagSummary =
    typeof rt.diagnostic?.safeSummary === 'string' && rt.diagnostic.safeSummary.trim()
      ? rt.diagnostic.safeSummary.trim()
      : null;
  const errorText = diagSummary || (typeof rt.error === 'string' && rt.error.trim() ? rt.error.trim() : null);

  let statusText = null;
  let statusClass = 'mcp-badge-muted';
  if (rt.status === MCP_SERVER_STATUS.READY) {
    statusText = `${t('statusReady')}${rt.toolCount ? t('toolsSuffix', rt.toolCount) : ''}`;
    statusClass = 'mcp-badge-ok';
  } else if (rt.status === MCP_SERVER_STATUS.PENDING) {
    statusText = t('statusPending');
  } else if (rt.status === MCP_SERVER_STATUS.DISABLED_BY_ADMIN) {
    statusText = t('statusDisabledByAdmin');
    statusClass = 'mcp-badge-warn';
  } else if (rt.status === MCP_SERVER_STATUS.ERROR) {
    if (!needsAuth) {
      statusText = t('statusError');
      statusClass = 'mcp-badge-err';
    }
  } else {
    statusText = `${t('statusConfigured')}${rt.toolCount ? t('toolsSuffix', rt.toolCount) : ''}`;
    statusClass = errorText ? 'mcp-badge-err' : 'mcp-badge-muted';
  }

  let authBadgeText = null;
  let authBadgeClass = '';
  if (needsAuth) {
    authBadgeText = t('authRequired');
    authBadgeClass = 'mcp-badge-warn';
  } else if (isAuthenticated) {
    authBadgeText = t('authAuthenticated');
    authBadgeClass = 'mcp-badge-ok';
  }

  return {
    statusText,
    statusClass,
    authBadgeText,
    authBadgeClass,
    needsAuth,
    isAuthenticated,
    errorText,
  };
}
