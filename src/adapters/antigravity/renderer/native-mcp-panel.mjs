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

export const NATIVE_PANEL_ATTR = 'data-agy-mcp-native-panel';

function buildBilingualI18n(entries) {
  const en = {};
  const ko = {};
  for (const [key, pair] of Object.entries(entries)) {
    en[key] = pair[0];
    ko[key] = pair[1];
  }
  return {
    en: Object.freeze(en),
    ko: Object.freeze(ko),
  };
}

export const NATIVE_PANEL_I18N = Object.freeze(buildBilingualI18n({
  appTitle: ['MCP Manager', 'MCP 매니저'],
  langAria: ['Language', '언어 선택'],
  loading: ['Loading…', '불러오는 중…'],
  bridgeConnected: ['Host Bridge Connected', '호스트 브리지 연결됨'],
  remoteBridgeDisconnectedBadge: ['Host Bridge Disconnected', '호스트 브리지 미연결'],
  remoteBridgeDisconnectedTitle: ['Desktop Host Bridge Not Connected', '데스크톱 호스트 브리지 미연결'],
  remoteBridgeDisconnectedNotice: [
    'Connect your Desktop host in the bottom-right Addons → Host Bridge tab on Remote Web.',
    '원격 웹 우측 하단 Addons → Host Bridge 탭에서 데스크톱 호스트를 연결하세요.',
  ],
  openHostBridgeSettings: ['Open Host Bridge', '호스트 브리지 연결'],
  remoteDraftBadge: ['Remote Draft (Browser)', '원격 초안 (브라우저 저장)'],
  refresh: ['Reload Config', '설정 다시 읽기'],
  refreshTitle: [
    'Reload mcp_config.json and plugin MCP configs from disk, and refresh host MCP servers when supported',
    '디스크의 mcp_config.json·플러그인 MCP 설정을 다시 읽고, 호스트 지원 시 Antigravity MCP 서버 목록도 갱신합니다',
  ],
  reloadedConfigNotice: [
    (count) => `Reloaded mcp_config.json from disk (${count} global server${count === 1 ? '' : 's'}).`,
    (count) => `설정 파일을 다시 불러왔습니다 (전역 서버 ${count}개).`,
  ],
  reloadedAndHostRefreshedNotice: [
    (count) => `Reloaded mcp_config.json (${count} global server${count === 1 ? '' : 's'}) and refreshed Antigravity MCP servers.`,
    (count) => `설정을 다시 불러오고 Antigravity MCP 서버 목록을 갱신했습니다 (전역 서버 ${count}개).`,
  ],
  reloadedHostRefreshFailedNotice: [
    (count, reason) => `Reloaded mcp_config.json (${count} global server${count === 1 ? '' : 's'}), but host MCP refresh failed${reason ? ` (${reason})` : ''}.`,
    (count, reason) => `설정은 다시 불러왔으나(전역 서버 ${count}개) 호스트 MCP 목록 갱신에 실패했습니다${reason ? ` (${reason})` : ''}.`,
  ],
  reloadedDraftNotice: [
    (count) => `Reloaded browser draft (${count} server${count === 1 ? '' : 's'}).`,
    (count) => `임시 초안을 다시 불러왔습니다 (서버 ${count}개).`,
  ],
  savedAndHostRefreshedNotice: [
    'Saved mcp_config.json and refreshed Antigravity MCP servers.',
    'mcp_config.json을 저장하고 Antigravity MCP 서버 목록을 갱신했습니다.',
  ],
  savedPendingHostRefreshNotice: [
    'Saved mcp_config.json. Automatic host refresh requires Extenra v3.3.11+ (start a new turn or restart Antigravity if the native MCP Servers list does not update immediately).',
    'mcp_config.json에 저장했습니다. 즉시 자동 갱신은 Extenra v3.3.11+가 필요하며, 기본 MCP 서버 목록에 바로 보이지 않으면 새 대화를 시작하거나 Antigravity를 재시작하세요.',
  ],
  savedHostRefreshFailedNotice: [
    (reason) => `Saved mcp_config.json, but host MCP refresh failed${reason ? ` (${reason})` : ''}. Retry host refresh or start a new turn to update the native MCP Servers list.`,
    (reason) => `mcp_config.json에 저장했으나 호스트 MCP 목록 갱신에 실패했습니다${reason ? ` (${reason})` : ''}. 호스트 갱신 재시도 또는 새 대화 시작 후 확인해 주세요.`,
  ],
  retryHostRefresh: ['Retry Host Refresh', '호스트 갱신 재시도'],
  refreshServer: ['Refresh', '갱신'],
  refreshingServer: ['Refreshing…', '갱신 중…'],
  refreshServerTitle: [
    (name) => `Reload tools and metadata for "${name}"`,
    (name) => `"${name}" 서버의 메타데이터와 도구 목록을 새로 불러옵니다`,
  ],
  serverRefreshedNotice: [
    (name, toolCount) =>
      Number(toolCount) > 0
        ? `Refreshed "${name}" (${Number(toolCount)} tool${Number(toolCount) === 1 ? '' : 's'}).`
        : `Refreshed "${name}" metadata.`,
    (name, toolCount) =>
      Number(toolCount) > 0
        ? `"${name}" 메타데이터를 갱신했습니다 (도구 ${Number(toolCount)}개).`
        : `"${name}" 메타데이터를 갱신했습니다.`,
  ],
  serverRefreshedAuthRequiredNotice: [
    (name) => `Refreshed "${name}" status (authentication required).`,
    (name) => `"${name}" 상태를 갱신했습니다 (인증 필요).`,
  ],
  serverRefreshedErrorNotice: [
    (name, reason) => `Refreshed "${name}", but the server reported an error${reason ? ` (${reason})` : ''}.`,
    (name, reason) => `"${name}" 갱신을 완료했으나 서버 오류가 보고되었습니다${reason ? ` (${reason})` : ''}.`,
  ],
  serverRefreshingLoadingNotice: [
    (name) => `Refreshing "${name}" metadata… waiting for updated tools.`,
    (name) => `"${name}" 메타데이터를 새로 불러오는 중입니다…`,
  ],
  serverRefreshStillLoadingNotice: [
    (name) => `"${name}" is still loading metadata. Click Refresh again shortly to check updated tools.`,
    (name) => `"${name}" 메타데이터를 계속 불러오는 중입니다. 잠시 후 갱신을 다시 눌러 확인해 주세요.`,
  ],
  serverRefreshFailedNotice: [
    (name, reason) => `Failed to refresh "${name}"${reason ? ` (${reason})` : ''}.`,
    (name, reason) => `"${name}" 메타데이터 갱신에 실패했습니다${reason ? ` (${reason})` : ''}.`,
  ],
  hostRefreshSucceededNotice: ['Refreshed Antigravity MCP servers.', 'Antigravity MCP 서버 목록을 갱신했습니다.'],
  hostRefreshFailedNotice: [
    (reason) => `Host MCP refresh failed${reason ? ` (${reason})` : ''}. Start a new turn or restart Antigravity to sync.`,
    (reason) => `호스트 MCP 목록 갱신에 실패했습니다${reason ? ` (${reason})` : ''}. 새 대화를 시작하거나 Antigravity를 재시작하세요.`,
  ],
  addServer: ['+ Add Server', '+ 서버 추가'],
  tabServers: ['Servers', '서버 목록'],
  tabRaw: ['Raw JSON', '원본 JSON'],
  remoteDraftHint: [
    'Browser-local draft (ctx.storage). Import or export mcp_config.json to sync with Desktop.',
    '브라우저 저장소(ctx.storage) 기반 원격 초안입니다. PC와 동기화하려면 mcp_config.json을 가져오거나 내보내세요.',
  ],
  remoteStorageQuota: [
    (usedKb = '0', maxKb = '0', pct = 0) => `Storage: ${usedKb} / ${maxKb} KB (${pct}%)`,
    (usedKb = '0', maxKb = '0', pct = 0) => `저장소: ${usedKb} / ${maxKb} KB (${pct}%)`,
  ],
  storagePersistenceVolatile: [
    'Temporary memory (clears on reload — download JSON to keep)',
    '임시 메모리 저장(새로고침 시 초기화 — JSON 다운로드 권장)',
  ],
  storagePersistenceDurable: [
    (mode = 'storage') => `Persistent (${mode})`,
    (mode = 'storage') => `영구 저장 (${mode})`,
  ],
  importJsonFile: ['Import JSON', 'JSON 가져오기'],
  copyJson: ['Copy JSON', 'JSON 복사'],
  downloadJson: ['Download JSON', 'JSON 다운로드'],
  copiedJsonNotice: ['Copied mcp_config.json to clipboard.', 'mcp_config.json을 클립보드에 복사했습니다.'],
  downloadedJsonNotice: ['Downloaded mcp_config.json.', 'mcp_config.json 파일을 다운로드했습니다.'],
  importedJsonNotice: ['Imported mcp_config.json into browser draft.', 'JSON 파일을 브라우저 초안으로 가져왔습니다.'],
  importJsonFailed: ['Failed to import JSON file.', 'JSON 파일 가져오기에 실패했습니다.'],
  copyJsonFailed: [
    'Clipboard copy unavailable. Use Raw JSON or Download JSON.',
    '클립보드 복사를 사용할 수 없습니다. 원본 JSON 또는 다운로드를 이용해 주세요.',
  ],
  downloadJsonFailed: ['Failed to download mcp_config.json.', 'mcp_config.json 다운로드에 실패했습니다.'],
  loadFailed: ['Failed to load MCP configuration.', 'MCP 설정을 불러오지 못했습니다.'],
  saveFailed: ['Save failed.', '저장에 실패했습니다.'],
  cloneFailed: ['Clone failed.', '복제에 실패했습니다.'],
  importFailed: ['Import failed.', '가져오기에 실패했습니다.'],
  rawSaveFailed: ['Raw JSON save failed.', '원본 JSON 저장에 실패했습니다.'],
  toggleFailed: ['Toggle failed.', '상태 변경에 실패했습니다.'],
  deleteFailed: ['Delete failed.', '삭제에 실패했습니다.'],
  restoreFailed: ['Restore failed.', '백업 복원에 실패했습니다.'],
  conflictMessage: [
    'mcp_config.json changed on disk (Conflict). Reload latest before retrying.',
    '디스크의 mcp_config.json이 변경되었습니다 (충돌). 최신 상태를 불러온 뒤 다시 시도하세요.',
  ],
  reloadLatest: ['Reload Latest', '최신 상태 불러오기'],
  confirmStdioTitle: [
    (name) => `Confirm Local Stdio Command: ${name || ''}`,
    (name) => `로컬 Stdio 명령 확인: ${name || ''}`,
  ],
  rawStdioPreviewName: ['mcp_config.json (Raw JSON)', 'mcp_config.json (원본 JSON)'],
  rawStdioPreviewCmd: ['Contains Stdio command server(s)', 'Stdio 명령어 서버가 포함되어 있습니다'],
  confirmAndSave: ['Confirm & Save', '확인 후 저장'],
  cancel: ['Cancel', '취소'],
  brokenJsonTitle: [
    (loc) => `Broken mcp_config.json detected${loc}`,
    (loc) => `손상된 mcp_config.json 감지${loc}`,
  ],
  brokenJsonFallback: [
    'File cannot be parsed as JSON. Structured edits are blocked to prevent data loss.',
    'JSON 구문 오류가 있어 데이터 손실을 막기 위해 구조화 편집이 차단되었습니다.',
  ],
  configCorruptDesktopRecoveryTitle: [
    'Desktop Recovery Required for mcp_config.json',
    'mcp_config.json Desktop 복구 필요',
  ],
  configCorruptDesktopRecoveryBody: [
    'The Desktop host mcp_config.json is corrupt and cannot be overwritten from Remote Web. Open Antigravity Desktop to repair or restore from backup.',
    'Desktop 호스트의 mcp_config.json이 손상되어 Remote Web에서 덮어쓸 수 없습니다. Antigravity Desktop에서 직접 복구하거나 백업을 복원하세요.',
  ],
  restoreBackup: ['Restore Last Good Backup', '마지막 정상 백업 복원'],
  smartPasteTitle: ['Declarative Smart Paste', '스마트 붙여넣기 (JSON / URL)'],
  smartPastePlaceholder: [
    'Paste mcpServers JSON or https://... Streamable HTTP URL (raw shell commands are rejected)',
    'mcpServers JSON 또는 https://... Streamable HTTP URL을 붙여넣으세요 (일반 셸 명령은 거부됨)',
  ],
  previewPaste: ['Preview Paste', '미리보기'],
  loadIntoEditor: ['Load into Editor', '편집기로 불러오기'],
  useMcpRemoteTemplate: ['Use mcp-remote Stdio Template', 'mcp-remote Stdio 템플릿 사용'],
  hideQuickPaste: ['Hide', '닫기'],
  quickPasteBtn: ['Quick Paste JSON / URL', 'JSON / URL 빠른 붙여넣기'],
  settingsSubtitle: [
    'Manage global MCP servers in ~/.gemini/config/mcp_config.json and inspect plugin servers.',
    '~/.gemini/config/mcp_config.json의 전역 MCP 서버를 관리하고 플러그인 서버를 확인합니다.',
  ],
  kvKeyPlaceholder: ['KEY', '키 (KEY)'],
  kvValuePlaceholder: ['VALUE (masked)', '값 (마스킹됨)'],
  remove: ['Remove', '제거'],
  addKvItem: [(label) => `+ Add ${label}`, (label) => `+ ${label} 추가`],
  editServerTitle: [(name) => `Edit Server: ${name}`, (name) => `서버 편집: ${name}`],
  addGlobalServerTitle: ['Add Global MCP Server', '전역 MCP 서버 추가'],
  serverNameLabel: ['Server Name', '서버 이름'],
  transportLabel: ['Transport', '전송 방식'],
  transportHttpOption: ['Streamable HTTP (url)', 'Streamable HTTP (URL)'],
  transportStdioOption: ['Stdio (local command)', 'Stdio (로컬 명령어)'],
  commandLabel: ['Command', '명령어'],
  argsLabel: ['Arguments (one per line)', '인자 (한 줄에 하나씩)'],
  envVarLabel: ['Environment Variable', '환경 변수'],
  endpointUrlLabel: ['Endpoint URL', '엔드포인트 URL'],
  httpHeaderLabel: ['HTTP Header', 'HTTP 헤더'],
  save: ['Save', '저장'],
  legacyDetected: [
    (count) => `Legacy config detected (${count} server(s))`,
    (count) => `이전 설정 파일 감지됨 (서버 ${count}개)`,
  ],
  importNamed: [(name) => `Import "${name}"`, (name) => `"${name}" 가져오기`],
  dismiss: ['Dismiss', '닫기'],
  globalServersTitle: [(count) => `Global MCP Servers (${count})`, (count) => `전역 MCP 서버 (${count})`],
  pluginServersTitle: [
    (count) => `Plugin MCP Servers (Read-Only · ${count})`,
    (count) => `플러그인 MCP 서버 (읽기 전용 · ${count})`,
  ],
  noGlobalServers: ['No global MCP servers configured yet.', '등록된 전역 MCP 서버가 없습니다.'],
  statusDisabled: ['Disabled', '비활성화됨'],
  statusReady: ['Ready', '준비됨'],
  statusPending: ['Connecting…', '연결 중'],
  statusError: ['Error', '오류'],
  statusDisabledByAdmin: ['Disabled by Admin', '관리자 비활성화'],
  statusConfigured: ['Configured', '설정됨'],
  authAuthenticated: ['Authenticated', '인증됨'],
  authRequired: ['Auth Required', '인증 필요'],
  authenticate: ['Authenticate', '인증하기'],
  authenticating: ['Authenticating…', '인증 중…'],
  signOut: ['Sign Out', '로그아웃'],
  oauthFlowTitle: [(name) => `OAuth Sign-In: ${name || ''}`, (name) => `OAuth 인증: ${name || ''}`],
  oauthOpenPage: ['Open Sign-In Page', '인증 페이지 열기'],
  oauthPasteHint: [
    'Open the sign-in page, copy the authorization code, and paste it below to complete authentication.',
    '인증 페이지를 열어 로그인한 뒤 발급된 인증 코드를 아래에 붙여넣고 인증을 완료하세요.',
  ],
  oauthRemoteOpenHint: [
    'Open the sign-in page in a new tab to complete login, then click Check Status.',
    '새 탭에서 인증 페이지를 열어 로그인을 완료한 뒤 상태 확인을 누르세요.',
  ],
  oauthCodeLabel: ['Authorization Code', '인증 코드'],
  oauthCodePlaceholder: ['Paste authorization code', '인증 코드를 붙여넣으세요'],
  oauthCompleteBtn: ['Complete Sign-In', '인증 완료'],
  oauthCheckStatusBtn: ['Check Status', '상태 확인'],
  oauthBrowserOpenedNotice: [
    (name) => `Opened browser for "${name}" OAuth sign-in. Complete login in your browser; status updates automatically.`,
    (name) => `"${name}" MCP 인증 페이지를 브라우저에서 열었습니다. 브라우저에서 로그인을 완료하면 상태가 자동으로 갱신됩니다.`,
  ],
  oauthCompletedNotice: [
    (name) => `Authenticated "${name}" successfully.`,
    (name) => `"${name}" MCP 인증이 완료되었습니다.`,
  ],
  oauthPollTimeoutNotice: [
    (name) => `Still waiting for "${name}" OAuth sign-in. After completing login in your browser, click Reload Config.`,
    (name) => `"${name}" 인증 완료를 기다리고 있습니다. 브라우저에서 로그인을 마친 뒤 설정 다시 읽기를 눌러주세요.`,
  ],
  oauthStartFailed: [
    (name, reason) => `Failed to start OAuth sign-in for "${name}"${reason ? ` (${reason})` : ''}.`,
    (name, reason) => `"${name}" OAuth 인증을 시작하지 못했습니다${reason ? ` (${reason})` : ''}.`,
  ],
  oauthCompleteFailed: [
    (name, reason) => `Failed to complete OAuth sign-in for "${name}"${reason ? ` (${reason})` : ''}.`,
    (name, reason) => `"${name}" OAuth 인증 완료 처리에 실패했습니다${reason ? ` (${reason})` : ''}.`,
  ],
  oauthCodeRequired: ['Please enter the authorization code.', '인증 코드를 입력해 주세요.'],
  oauthDisconnectConfirmTitle: [(name) => `Sign Out: ${name || ''}`, (name) => `로그아웃: ${name || ''}`],
  oauthDisconnectConfirmMessage: [
    (name) => `Disconnect the saved OAuth session for "${name}"?`,
    (name) => `"${name}" MCP 서버의 저장된 OAuth 인증을 해제할까요?`,
  ],
  oauthDisconnectConfirmDetail: [
    'You will need to sign in again before this MCP server can access authenticated tools.',
    '인증이 필요한 도구를 다시 사용하려면 재인증해야 합니다.',
  ],
  oauthDisconnectedNotice: [(name) => `Signed out of "${name}".`, (name) => `"${name}" MCP 인증을 해제했습니다.`],
  oauthDisconnectFailed: [
    (name, reason) => `Failed to sign out of "${name}"${reason ? ` (${reason})` : ''}.`,
    (name, reason) => `"${name}" 로그아웃에 실패했습니다${reason ? ` (${reason})` : ''}.`,
  ],
  toolsSuffix: [(count) => ` · ${count} tools`, (count) => ` · 도구 ${count}개`],
  transportUnknown: ['unknown', '알 수 없음'],
  enable: ['Enable', '활성화'],
  disable: ['Disable', '비활성화'],
  edit: ['Edit', '편집'],
  delete: ['Delete', '삭제'],
  pluginBadge: [
    (name, disabled) => `Plugin · ${name}${disabled ? ' (Disabled)' : ''}`,
    (name, disabled) => `플러그인 · ${name}${disabled ? ' (비활성화됨)' : ''}`,
  ],
  collidesWithGlobal: [
    (name) => `Collides with global "${name}"`,
    (name) => `전역 "${name}"과 이름 충돌`,
  ],
  cloneToGlobal: ['Clone to Global', '전역으로 복제'],
  validateAndSaveRaw: ['Validate & Save Raw JSON', '검증 후 원본 JSON 저장'],
  checkUpdates: ['Check Updates', '업데이트 확인'],
  checkingUpdates: ['Checking…', '확인 중…'],
  updateAvailableBanner: [
    (latest, current) => `Update available: v${latest} (current v${current || '?'})`,
    (latest, current) => `새 업데이트 있음: v${latest} (현재 v${current || '?'})`,
  ],
  updateNow: ['Update Now', '지금 업데이트'],
  updatingNow: ['Updating…', '업데이트 중…'],
  updateViewRelease: ['Release Notes', '릴리즈 노트'],
  updateConfirmTitle: ['Update Antigravity MCP Manager', 'Antigravity MCP 매니저 업데이트'],
  updateConfirmMessage: [
    (latest) => `Download and apply verified release v${latest}?`,
    (latest) => `검증된 릴리즈 v${latest}을(를) 다운로드하여 적용할까요?`,
  ],
  updateConfirmDetail: [
    'Your saved mcp_config.json and plugin data directory are preserved. Trusted plugins require SHA-256 trust confirmation after update.',
    '기존 mcp_config.json과 플러그인 data 폴더는 보존됩니다. 신뢰(trusted) 플러그인은 업데이트 후 SHA-256 신뢰 승인이 필요합니다.',
  ],
  updateUpToDateNotice: [
    (ver) => `Antigravity MCP Manager is up to date (v${ver}).`,
    (ver) => `Antigravity MCP 매니저가 최신 버전입니다 (v${ver}).`,
  ],
  updateAppliedNotice: [
    (ver) => `Updated to v${ver}. Restart Antigravity if prompted to load the updated bundle.`,
    (ver) => `v${ver}(으)로 업데이트를 적용했습니다. 안내에 따라 Antigravity를 재시작하면 새 번들이 로드됩니다.`,
  ],
  updateTrustApprovalNotice: [
    (ver, shaPrefix) =>
      `Updated to v${ver}${shaPrefix ? ` (SHA-256 ${shaPrefix}…)` : ''}. Confirm trust approval in Extenra Settings -> Native Host Addons to activate.`,
    (ver, shaPrefix) =>
      `v${ver}(으)로 업데이트되었습니다${shaPrefix ? ` (SHA-256 ${shaPrefix}…)` : ''}. Extenra 설정 → 네이티브 호스트 애드온 목록에서 신뢰 승인을 확정해 활성화하세요.`,
  ],
  updateHostApprovalNotice: [
    (ver, expandedText) =>
      `v${ver || 'latest'} requires explicit host approval${expandedText ? ` (permission changes: ${expandedText})` : ''}. Apply the update in Extenra Settings -> Addon Manager.`,
    (ver, expandedText) =>
      `v${ver || '최신'} 업데이트는 보안 정책상 호스트의 명시적 승인이 필요합니다${expandedText ? ` (권한 변경: ${expandedText})` : ''}. Extenra 설정 → 애드온 관리에서 업데이트를 승인·적용하세요.`,
  ],
  updateUserGestureNotice: [
    'Please click Update Now directly to authorize the update request.',
    '업데이트를 요청하려면 지금 업데이트 버튼을 직접 다시 클릭해 주세요.',
  ],
  updateCheckFailedNotice: [
    (reason) => `Update check failed${reason ? ` (${reason})` : ''}.`,
    (reason) => `업데이트 확인에 실패했습니다${reason ? ` (${reason})` : ''}.`,
  ],
  updateApplyFailedNotice: [
    (reason) => `Update failed${reason ? ` (${reason})` : ''}.`,
    (reason) => `업데이트 적용에 실패했습니다${reason ? ` (${reason})` : ''}.`,
  ],
  hostRestartRequiredBanner: [
    (ver) =>
      `Extenra${ver ? ` v${ver}` : ''} host update is staged. Restart Antigravity Desktop to apply it.`,
    (ver) =>
      `Extenra${ver ? ` v${ver}` : ''} 호스트 업데이트가 준비되었습니다. Antigravity Desktop을 재시작해 적용하세요.`,
  ],
  hostUpdateAvailableBanner: [
    (latest, current) =>
      `Extenra host update available: v${latest} (current v${current || '?'}). Upgrade via Extenra Settings.`,
    (latest, current) =>
      `Extenra 호스트 업데이트 있음: v${latest} (현재 v${current || '?'}). Extenra 설정에서 호스트를 업그레이드할 수 있습니다.`,
  ],
  pendingTrustApprovalBanner: [
    (ver) =>
      `Trust approval pending${ver ? ` for v${ver}` : ''}. Confirm SHA-256 trust in Extenra Settings -> Native Host Addons to activate.`,
    (ver) =>
      `${ver ? `v${ver}의 ` : ''}SHA-256 신뢰 승인이 대기 중입니다. Extenra 설정 → 네이티브 호스트 애드온 목록에서 승인해 활성화하세요.`,
  ],
  deleteConfirmTitle: ['Delete MCP Server', 'MCP 서버 삭제'],
  deleteConfirmMessage: [
    (name = '') => `Delete global MCP server "${name}" from mcp_config.json?`,
    (name = '') => `전역 mcp_config.json에서 "${name}" 서버를 삭제할까요?`,
  ],
  deleteConfirmDetail: [
    'A backup snapshot is kept automatically before modifying mcp_config.json.',
    'mcp_config.json을 수정하기 전에 자동으로 백업 스냅샷이 보관됩니다.',
  ],
  restoreConfirmTitle: ['Restore Configuration Backup', '설정 백업 복원'],
  restoreConfirmMessage: [
    'Overwrite current mcp_config.json with the selected backup snapshot?',
    '선택한 백업 스냅샷으로 현재 mcp_config.json을 덮어쓸까요?',
  ],
  restoreConfirmDetail: [
    'Current unsaved changes will be replaced using CAS conflict protection.',
    '현재 설정은 CAS 충돌 보호를 거쳐 선택한 백업 내용으로 복원됩니다.',
  ],
  latestBackupLabel: ['Latest backup snapshot', '가장 최근 백업 스냅샷'],
  backupsBtn: ['Backups', '백업 목록'],
  backupsTitle: ['Configuration Backups', '설정 백업 이력'],
  backupsLoading: ['Loading backups…', '백업 목록 불러오는 중…'],
  backupsEmpty: ['No backups available yet.', '저장된 백업이 아직 없습니다.'],
  backupsLoadFailed: ['Failed to load backup list.', '백업 목록을 불러오지 못했습니다.'],
  restoreSelectedBackup: ['Restore', '복원'],
  closeBtn: ['Close', '닫기'],
}));

/**
 * Maps a server's live runtime and OAuth state into a localized badge label, tone, and action flags.
 *
 * @param {Record<string, unknown>} server
 * @param {(key: string, ...args: unknown[]) => string} t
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
    statusText = `${rt.status || t('statusConfigured')}${rt.toolCount ? t('toolsSuffix', rt.toolCount) : ''}`;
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

const SAFE_EL_ATTR_MAP = Object.freeze({
  accept: 'accept',
  autocomplete: 'autocomplete',
  for: 'for',
  href: 'href',
  id: 'id',
  placeholder: 'placeholder',
  rel: 'rel',
  role: 'role',
  rows: 'rows',
  selected: 'selected',
  target: 'target',
  title: 'title',
  type: 'type',
});

/**
 * Sets a DOM attribute strictly through the explicit allowlist, blocking unknown attributes,
 * event-handler attributes, and unsafe `href` schemes.
 *
 * @param {{ setAttribute: (name: string, value: string) => void }} node
 * @param {string} key
 * @param {string} attrVal
 * @returns {boolean}
 */
export function setSafeElementAttr(node, key, attrVal) {
  if (!node || typeof node.setAttribute !== 'function' || typeof key !== 'string' || !key) {
    return false;
  }
  if (key.startsWith('data-')) {
    node.setAttribute(`data-${key.slice(5)}`, attrVal);
    return true;
  }
  if (key.startsWith('aria-')) {
    node.setAttribute(`aria-${key.slice(5)}`, attrVal);
    return true;
  }
  if (!Object.hasOwn(SAFE_EL_ATTR_MAP, key)) {
    return false;
  }
  const attrName = SAFE_EL_ATTR_MAP[key];
  if (attrName === 'href') {
    const safeHref = normalizeSafeOAuthUrl(attrVal);
    if (!safeHref) return false;
    node.setAttribute('href', safeHref);
    return true;
  }
  node.setAttribute(attrName, attrVal);
  return true;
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
    if (fixedMode) return fixedMode;
    const liveMode =
      typeof runtime.getConfigStoreMode === 'function' ? runtime.getConfigStoreMode() : CONFIG_STORE_MODES.HOST_BRIDGE;
    if (remoteBridgeDisconnected && liveMode !== CONFIG_STORE_MODES.REMOTE_DRAFT) {
      return CONFIG_STORE_MODES.REMOTE_BRIDGE_DISCONNECTED;
    }
    return liveMode;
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
  let snapshotRequestSeq = 0;
  let disconnectEpoch = 0;
  let mutationToken = 0;
  let busy = false;
  let mutating = false;
  let authBusyServer = null;
  let refreshBusyServer = null;
  let oauthFlowState = null;
  let storageQuota = null;
  let storageQuotaSeq = 0;
  let backupsPanelOpen = false;
  let backupsLoading = false;
  let backupsList = [];
  let backupsError = '';
  let updateStatus = null;
  let updateChecking = false;
  let updateApplying = false;
  let unsubscribeUpdates = null;
  let unsubscribeVisibility = null;

  function canUseUpdates() {
    const isRemoteSurface = typeof runtime.getSurface === 'function' && runtime.getSurface() === ADDON_SURFACES.REMOTE_WEB;
    if (isRemoteSurface) return false;
    if (typeof runtime.hasUpdates !== 'function' || !runtime.hasUpdates()) return false;
    return updateStatus?.supported !== false;
  }

  function normalizeSafeHttpsUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
    const parsed = URL.parse(rawUrl.trim());
    if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return parsed.href;
  }

  function getLang() {
    const resolved =
      typeof runtime.resolveEffectiveLang === 'function'
        ? runtime.resolveEffectiveLang()
        : runtime.readSavedLang();
    return resolved === 'ko' ? 'ko' : 'en';
  }

  function t(key, ...args) {
    const lang = getLang();
    const dict = NATIVE_PANEL_I18N[lang] || NATIVE_PANEL_I18N.en;
    const entry = dict[key] !== undefined ? dict[key] : NATIVE_PANEL_I18N.en[key];
    return typeof entry === 'function' ? entry(...args) : entry;
  }

  function isImeComposing(event) {
    return Boolean(event && (event.isComposing === true || event.keyCode === 229));
  }

  function clearNode(node) {
    if (!node) return;
    let child = node.firstChild;
    while (child) {
      node.removeChild(child);
      child = node.firstChild;
    }
  }

  function createTextChild(text) {
    const str = String(text);
    if (typeof doc.createTextNode === 'function') {
      return doc.createTextNode(str);
    }
    const span = doc.createElement('span');
    span.textContent = str;
    return span;
  }

  function setClassFlag(node, token, enabled) {
    if (!node) return;
    if (node.classList && typeof node.classList.toggle === 'function') {
      node.classList.toggle(token, Boolean(enabled));
      return;
    }
    const parts = String(node.className || '')
      .split(/\s+/)
      .filter(Boolean);
    const has = parts.includes(token);
    if (enabled && !has) parts.push(token);
    else if (!enabled && has) parts.splice(parts.indexOf(token), 1);
    node.className = parts.join(' ');
  }



  function toDataAttrName(camelKey) {
    return `data-${String(camelKey).replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
  }

  function applyElementDataset(node, datasetObj) {
    for (const [dk, dv] of Object.entries(datasetObj)) {
      if (dv !== undefined && dv !== null) {
        node.setAttribute(toDataAttrName(dk), String(dv));
      }
    }
  }

  function applyElementProps(node, props) {
    let deferredValue;
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'className') node.className = String(v);
      else if (k === 'value') deferredValue = String(v);
      else if (k === 'checked') node.checked = Boolean(v);
      else if (k === 'disabled') node.disabled = Boolean(v);
      else if (k === 'dataset' && typeof v === 'object') applyElementDataset(node, v);
      else if (k.startsWith('on')) {
        if (typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      } else {
        setSafeElementAttr(node, k, v === true ? '' : String(v));
      }
    }
    return deferredValue;
  }

  function el(tag, props, ...children) {
    const node = doc.createElement(tag);
    const deferredValue = props ? applyElementProps(node, props) : undefined;
    const flatChildren = [];
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      if (Array.isArray(child)) {
        for (const c of child) {
          if (c !== null && c !== undefined && c !== false) flatChildren.push(c);
        }
      } else {
        flatChildren.push(child);
      }
    }
    if (flatChildren.length === 1 && typeof flatChildren[0] === 'string' && typeof doc.createTextNode !== 'function') {
      node.textContent = flatChildren[0];
    } else {
      for (const c of flatChildren) {
        node.appendChild(typeof c === 'string' ? createTextChild(c) : c);
      }
    }
    if (deferredValue !== undefined) {
      node.value = deferredValue;
    }
    return node;
  }

  const root = el('section', {
    [NATIVE_PANEL_ATTR]: 'true',
    'data-agy-mcp-surface': surface,
    'data-agy-mcp-mode': getPanelMode(),
    ...(inline ? { 'data-agy-mcp-inline': 'true' } : {}),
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
      onClick: (ev) => {
        ev.preventDefault();
        runtime.writeSavedLang('en');
        syncLang();
        onLangChange('en');
      },
    },
    'EN'
  );
  const btnLangKo = el(
    'button',
    {
      type: 'button',
      className: 'mcp-lang-btn',
      'data-agy-mcp-lang-btn': 'ko',
      onClick: (ev) => {
        ev.preventDefault();
        runtime.writeSavedLang('ko');
        syncLang();
        onLangChange('ko');
      },
    },
    '한국어'
  );
  langSwitch.appendChild(btnLangEn);
  langSwitch.appendChild(btnLangKo);

  const btnCheckUpdates = el('button', {
    type: 'button',
    className: 'mcp-btn',
    dataset: { testid: 'btn-check-updates' },
    onClick: () => void handleCheckUpdates(),
  });
  const btnRefresh = el('button', {
    type: 'button',
    className: 'mcp-btn',
    dataset: { testid: 'btn-refresh' },
    onClick: () => void loadSnapshot(activeTab === 'raw', { notifyUser: true }),
  });
  const btnAdd = el('button', {
    type: 'button',
    className: 'mcp-btn mcp-btn-primary',
    dataset: { testid: 'btn-add-server' },
    onClick: () => openEditorForServer(null),
  });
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

  const tabsEl = el('div', { className: 'mcp-tabs', role: 'tablist' });
  const tabServers = el('button', {
    type: 'button',
    className: 'mcp-tab',
    role: 'tab',
    dataset: { testid: 'tab-servers' },
    onClick: () => {
      activeTab = 'servers';
      pastePreview = null;
      scrubSensitiveState({ keepRawIfMalformed: true });
      renderAll();
    },
  });
  const tabRaw = el('button', {
    type: 'button',
    className: 'mcp-tab',
    role: 'tab',
    dataset: { testid: 'tab-raw' },
    onClick: () => {
      activeTab = 'raw';
      pastePreview = null;
      scrubSensitiveState({ keepRawIfMalformed: true });
      void loadSnapshot(true);
    },
  });
  tabsEl.appendChild(tabServers);
  tabsEl.appendChild(tabRaw);

  const bannerRegion = el('div', { className: 'mcp-banner-region' });
  const mainRegion = el('div', { className: 'mcp-main-region' });

  shell.appendChild(headerEl);
  shell.appendChild(tabsEl);
  shell.appendChild(bannerRegion);
  shell.appendChild(mainRegion);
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
        setBanner('info', msg);
        runtime.showToast?.({ message: msg, variant: 'success' });
        renderAll();
        return true;
      }
      if (isLastAttempt) {
        oauthPoller.stop();
        setBanner('info', t('oauthPollTimeoutNotice', serverName));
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
        setBanner('info', t('serverRefreshStillLoadingNotice', serverName));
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

  function scrubSensitiveState({ keepRawIfMalformed = false, clearSnapshot = false } = {}) {
    if (editorState) {
      editorState.envRows = [];
      editorState.headerRows = [];
      editorState = null;
    }
    scrubOAuthFlowState();
    pendingStdioConfirm = null;
    pastePreview = null;
    pasteInputDraft = '';
    if (!keepRawIfMalformed || !snapshot?.globalConfig?.malformed) {
      rawDraft = '';
      rawDraftDirty = false;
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
      setBanner('warn', msg);
      runtime.showToast?.({ message: msg, variant: 'warning' });
      return;
    }
    if (rt?.status === MCP_SERVER_STATUS.ERROR) {
      const reason = rt.error ? redactText(rt.error) : '';
      const msg = t('serverRefreshedErrorNotice', serverName, reason);
      setBanner('warn', msg);
      runtime.showToast?.({ message: msg, variant: 'warning' });
      return;
    }
    const msg = t('serverRefreshedNotice', serverName, rt?.toolCount || 0);
    setBanner('info', msg);
    runtime.showToast?.({ message: msg, variant: 'success' });
  }

  function markRemoteBridgeDisconnected({ notifyShell = true } = {}) {
    if (disposed) return;
    disconnectEpoch += 1;
    snapshotRequestSeq += 1;
    mutationToken += 1;
    const alreadyCleanDisconnected =
      remoteBridgeDisconnected &&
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
    busy = false;
    mutating = false;
    remoteBridgeDisconnected = true;
    bannerState = null;
    if (!alreadyCleanDisconnected) {
      syncStaticLabels();
      renderAll();
    }
    if (notifyShell && typeof onRemoteBridgeDisconnect === 'function') {
      try {
        onRemoteBridgeDisconnect();
      } catch {}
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
        const msg = t(failureKey, serverName, formatOAuthFailureReason(res));
        setBanner('error', msg);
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
      setBanner('error', t(failureKey, serverName, redactText(rawReason)));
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
      setBanner('info', msg, [
        {
          label: t('oauthCheckStatusBtn'),
          testid: 'btn-check-oauth-status',
          onClick: () => void handleCheckOAuthStatus(serverName),
        },
        {
          label: t('cancel'),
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
      setBanner('info', msg);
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
      setBanner('warn', t('oauthCodeRequired'));
      return;
    }
    const res = await runOAuthRequest(serverName, 'oauthCompleteFailed', {}, () =>
      service.completeServerOAuth({ serverName, authorizationCode: code })
    );
    if (!res || disposed || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;
    stopOAuthPoll();
    scrubOAuthFlowState();
    const msg = t('oauthCompletedNotice', serverName);
    setBanner('info', msg);
    runtime.showToast?.({ message: msg, variant: 'success' });
    await loadSnapshot(false);
  }

  async function handleDisconnectOAuth(server) {
    if (!server?.name || disposed || authBusyServer || typeof service.disconnectServerOAuth !== 'function') return;
    const serverName = server.name;
    const epoch = disconnectEpoch;
    const confirmed = await runtime.confirm({
      title: t('oauthDisconnectConfirmTitle', serverName),
      message: t('oauthDisconnectConfirmMessage', serverName),
      details: [t('oauthDisconnectConfirmDetail')],
      variant: 'danger',
      destructive: true,
      confirmLabel: t('signOut'),
      cancelLabel: t('cancel'),
    });
    if (!confirmed || disposed || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;
    stopOAuthPoll();
    scrubOAuthFlowState();
    const res = await runOAuthRequest(serverName, 'oauthDisconnectFailed', {}, () =>
      service.disconnectServerOAuth({ serverName })
    );
    if (!res || disposed || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;
    const msg = t('oauthDisconnectedNotice', serverName);
    setBanner('info', msg);
    runtime.showToast?.({ message: msg, variant: 'success' });
    await loadSnapshot(false);
  }

  function renderOAuthFlowCard() {
    if (!oauthFlowState) return null;
    const flow = oauthFlowState;
    const isPasteMode = flow.mode === OAUTH_SIGN_IN_MODES.PASTE;
    const isBusy = authBusyServer === flow.serverName;
    return el(
      'section',
      {
        className: 'mcp-card',
        dataset: { testid: 'oauth-flow-panel' },
        onKeydown: (e) => {
          if (isImeComposing(e)) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            stopOAuthPoll();
            scrubOAuthFlowState();
            renderAll();
          }
        },
      },
      el('strong', null, t('oauthFlowTitle', flow.serverName)),
      el('div', { className: 'mcp-subtitle' }, isPasteMode ? t('oauthPasteHint') : t('oauthRemoteOpenHint')),
      flow.authUrl
        ? el(
            'div',
            { className: 'mcp-row-actions' },
            el(
              'a',
              {
                href: normalizeSafeOAuthUrl(flow.authUrl) || undefined,
                target: '_blank',
                rel: 'noopener noreferrer',
                className: 'mcp-btn mcp-btn-primary mcp-btn-sm mcp-btn-link',
                dataset: { testid: 'link-oauth-url' },
                onClick: (ev) => {
                  const canExternal =
                    typeof runtime.canOpenExternal === 'function'
                      ? runtime.canOpenExternal()
                      : typeof runtime.openExternal === 'function';
                  if (!canExternal || !flow.authUrl.startsWith('https://')) return;
                  ev.preventDefault();
                  void Promise.resolve(runtime.openExternal(flow.authUrl)).then((res) => {
                    if (!res?.ok && win && typeof win.open === 'function') {
                      win.open(flow.authUrl, '_blank', 'noopener,noreferrer');
                    }
                  });
                },
              },
              t('oauthOpenPage')
            )
          )
        : null,
      isPasteMode
        ? el(
            'div',
            { className: 'mcp-field' },
            el('label', { for: 'mcp-oauth-code-input' }, t('oauthCodeLabel')),
            el('input', {
              id: 'mcp-oauth-code-input',
              type: 'password',
              className: 'mcp-input',
              autocomplete: 'off',
              placeholder: t('oauthCodePlaceholder'),
              value: flow.codeDraft,
              dataset: { testid: 'input-oauth-code', secretInput: 'true' },
              onInput: (e) => {
                flow.codeDraft = e.target.value;
              },
            })
          )
        : null,
      el(
        'div',
        { className: 'mcp-row-actions' },
        isPasteMode
          ? el(
              'button',
              {
                type: 'button',
                className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
                disabled: isBusy,
                dataset: { testid: 'btn-complete-oauth' },
                onClick: () => void handleCompleteOAuth(),
              },
              t('oauthCompleteBtn')
            )
          : el(
              'button',
              {
                type: 'button',
                className: 'mcp-btn mcp-btn-sm',
                disabled: isBusy,
                dataset: { testid: 'btn-check-oauth-status' },
                onClick: () => void handleCheckOAuthStatus(flow.serverName),
              },
              t('oauthCheckStatusBtn')
            ),
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
            dataset: { testid: 'btn-cancel-oauth' },
            onClick: () => {
              stopOAuthPoll();
              scrubOAuthFlowState();
              renderAll();
            },
          },
          t('cancel')
        )
      )
    );
  }

  function setBanner(kind, message, actions = []) {
    bannerState = { kind, message, actions };
    renderBanners();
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
        } catch {}
      }
      return { status: 'ok', snapshot: fresh };
    }
    return { status: 'error' };
  }

  function setServerRefreshFailureNotice(server, reason, { withToastRetry = false } = {}) {
    const serverName = server.name;
    const msg = t('serverRefreshFailedNotice', serverName, reason);
    setBanner('warn', msg, [
      {
        label: t('refreshServer'),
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
        setBanner('info', loadingMsg);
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
        testid: 'btn-retry-host-refresh',
        onClick: () => void handleRetryHostRefresh(),
      },
    ];
  }

  function applyPostMutationSyncFeedback(data, { successNoticeKey = null } = {}) {
    if (successNoticeKey) {
      setBanner('info', t(successNoticeKey));
      return;
    }
    if (isRemoteDraftMode()) {
      clearBanner();
      return;
    }
    if (data?.hostRefreshed === true) {
      const msg = t('savedAndHostRefreshedNotice');
      setBanner('info', msg);
      if (typeof runtime.showToast === 'function') {
        runtime.showToast({ message: msg, variant: 'success' });
      }
      return;
    }
    if (data?.hostRefreshed === false) {
      const msg = t('savedHostRefreshFailedNotice', data.hostRefreshReason || '');
      const retryActions = buildRetryHostRefreshActions();
      setBanner('warn', msg, retryActions);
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
    setBanner('info', t('savedPendingHostRefreshNotice'));
  }

  async function handleRetryHostRefresh() {
    if (mutating || disposed || !canRetryHostRefresh()) return;
    const epoch = disconnectEpoch;
    const token = ++mutationToken;
    mutating = true;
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
        setBanner('info', msg);
        if (typeof runtime.showToast === 'function') {
          runtime.showToast({ message: msg, variant: 'success' });
        }
        return;
      }
      const msg = t('hostRefreshFailedNotice', res?.hostRefreshReason || '');
      setBanner('warn', msg, buildRetryHostRefreshActions());
      if (typeof runtime.showToast === 'function') {
        runtime.showToast({ message: msg, variant: 'warning' });
      }
    } catch (err) {
      if (disposed || epoch !== disconnectEpoch) return;
      if (isRemoteBridgeDisconnectedReason(err)) {
        markRemoteBridgeDisconnected();
      } else {
        const msg = t('hostRefreshFailedNotice', redactText(err?.code || err?.message || ''));
        setBanner('warn', msg, buildRetryHostRefreshActions());
      }
    } finally {
      if (token === mutationToken) {
        mutating = false;
      }
    }
  }

  function handleConflictBanner() {
    pendingStdioConfirm = null;
    bannerState = {
      kind: 'warn',
      message: t('conflictMessage'),
      actions: [
        {
          label: t('reloadLatest'),
          testid: 'btn-reload-latest',
          onClick: () => {
            clearBanner();
            void loadSnapshot(true);
          },
        },
      ],
    };
    renderAll();
  }

  function mapToKvRows(record) {
    return Object.entries(record || {}).map(([key, value]) => ({ key, value }));
  }

  function kvRowsToMap(rows) {
    const out = {};
    for (const row of rows) {
      const k = row.key.trim();
      if (k) out[k] = row.value;
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  function openEditorForServer(serverEntry = null) {
    pendingStdioConfirm = null;
    const spec = serverEntry?.spec || {};
    const isEdit = Boolean(serverEntry);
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
      envRows: isEdit ? mapToKvRows(spec.env) : [],
      headerRows: isEdit ? mapToKvRows(spec.headers) : [],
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
      const env = kvRowsToMap(editorState.envRows);
      if (env) spec.env = env;
    } else {
      spec.url = editorState.url.trim();
      const headers = kvRowsToMap(editorState.headerRows);
      if (headers) spec.headers = headers;
    }
    if (editorState.disabled) spec.disabled = true;
    return spec;
  }

  async function applyReloadNotifyBanner(count, seq, expectedEpoch = disconnectEpoch) {
    if (isRemoteDraftMode()) {
      const msg = t('reloadedDraftNotice', count);
      bannerState = { kind: 'info', message: msg, actions: [] };
      runtime.showToast?.({ message: msg, variant: 'success' });
      return true;
    }
    if (!canRetryHostRefresh()) {
      const msg = t('reloadedConfigNotice', count);
      bannerState = { kind: 'info', message: msg, actions: [] };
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
      bannerState = { kind: 'info', message: msg, actions: [] };
      runtime.showToast?.({ message: msg, variant: 'success' });
      return true;
    }
    if (hr?.supported === false) {
      const msg = t('reloadedConfigNotice', count);
      bannerState = { kind: 'info', message: msg, actions: [] };
      runtime.showToast?.({ message: msg, variant: 'success' });
      return true;
    }
    const msg = t('reloadedHostRefreshFailedNotice', count, hr?.hostRefreshReason || '');
    bannerState = { kind: 'warn', message: msg, actions: buildRetryHostRefreshActions() };
    runtime.showToast?.({ message: msg, variant: 'warning' });
    return true;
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
        const joinedErr = (data?.errors || [t('loadFailed')]).join(' ');
        if (
          data?.code === CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED_CODE ||
          joinedErr.includes(ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED)
        ) {
          configCorruptDesktopRecovery = true;
          snapshot = null;
          setBanner('error', t('configCorruptDesktopRecoveryBody'));
          syncStaticLabels();
          renderAll();
          return;
        }
        if (isRemoteBridgeDisconnectedReason(data?.code || joinedErr)) {
          markRemoteBridgeDisconnected();
          return;
        }
        configCorruptDesktopRecovery = false;
        setBanner('error', joinedErr);
        syncStaticLabels();
        return;
      }
      remoteBridgeDisconnected = false;
      configCorruptDesktopRecovery = false;
      snapshot = data;
      if (typeof data.globalConfig?.rawText === 'string' && (includeRawText || (!rawDraftDirty && !rawDraft))) {
        rawDraft = data.globalConfig.rawText;
        if (includeRawText) rawDraftDirty = false;
      }
      if (data.globalConfig?.malformed) {
        activeTab = 'raw';
      }
      if (typeof onSnapshotChange === 'function') {
        try {
          onSnapshotChange(data);
        } catch {}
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
        errMsg.includes(ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED)
      ) {
        configCorruptDesktopRecovery = true;
        snapshot = null;
        setBanner('error', t('configCorruptDesktopRecoveryBody'));
        syncStaticLabels();
        renderAll();
        return;
      }
      if (isRemoteBridgeDisconnectedReason(err)) {
        markRemoteBridgeDisconnected();
        return;
      }
      configCorruptDesktopRecovery = false;
      setBanner('error', redactText(err?.message || '') || t('loadFailed'));
      syncStaticLabels();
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
    const joinedErr = (data?.errors || [data?.error || t(fallbackErrorKey)]).filter(Boolean).join(' ');
    if (isRemoteBridgeDisconnectedReason(data?.code || joinedErr)) {
      markRemoteBridgeDisconnected();
      return false;
    }
    setBanner('error', joinedErr || t(fallbackErrorKey));
    return false;
  }

  async function runMutation(fallbackErrorKey, task) {
    if (mutating || disposed) return;
    const epoch = disconnectEpoch;
    const token = ++mutationToken;
    const isStale = () => disposed || epoch !== disconnectEpoch;
    mutating = true;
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
        setBanner('error', redactText(err?.message || '') || t(fallbackErrorKey));
      }
    } finally {
      if (token === mutationToken) {
        mutating = false;
      }
    }
  }

  async function submitEditor(confirmStdio = false) {
    if (!editorState || !snapshot || disposed) return;
    await runMutation('saveFailed', async (isStale) => {
      const spec = buildSpecFromEditor();
      const payload = {
        name: editorState.name.trim(),
        originalName: editorState.originalName,
        spec,
        expectedSha256: snapshot.globalConfig.sha256,
        confirmStdio,
      };
      const data = await service.upsertServer(payload);
      if (isStale()) return false;
      if (data.code === ERROR_CODES.CONFIRMATION_REQUIRED) {
        pendingStdioConfirm = {
          kind: 'upsert',
          payload,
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
      scrubSensitiveState({ keepRawIfMalformed: true });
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
      const nextRawText = typeof rawTextOverride === 'string' ? rawTextOverride : rawDraft;
      const payload = {
        rawText: nextRawText,
        expectedSha256: snapshot.globalConfig.sha256,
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
    const fresh = await service.getSnapshot({ includeRawText: true });
    if (fresh?.ok && typeof fresh.globalConfig?.rawText === 'string' && fresh.globalConfig.rawText.trim()) {
      return fresh.globalConfig.rawText;
    }
    return '{\n  "mcpServers": {}\n}\n';
  }

  async function handleImportJsonText(rawText) {
    if (disposed) return;
    if (!snapshot) {
      await loadSnapshot(true);
      if (!snapshot || disposed) return;
    }
    rawDraft = String(rawText ?? '');
    rawDraftDirty = true;
    await submitRawJson(false, rawDraft, 'importedJsonNotice');
  }

  async function handleCopyJson() {
    if (disposed) return;
    try {
      const text = await resolveExportRawText();
      const canHostClipboard =
        typeof runtime.hasClipboardWrite === 'function'
          ? runtime.hasClipboardWrite()
          : typeof runtime.writeClipboardText === 'function';
      if (canHostClipboard) {
        const hostRes = await runtime.writeClipboardText(text);
        if (hostRes?.ok) {
          if (!disposed) {
            setBanner('info', t('copiedJsonNotice'));
            runtime.showToast?.({ message: t('copiedJsonNotice'), variant: 'success' });
          }
          return;
        }
      }
      const clipboard = win?.navigator?.clipboard;
      if (!clipboard || typeof clipboard.writeText !== 'function') {
        setBanner('warn', t('copyJsonFailed'));
        return;
      }
      await clipboard.writeText(text);
      if (!disposed) {
        setBanner('info', t('copiedJsonNotice'));
        runtime.showToast?.({ message: t('copiedJsonNotice'), variant: 'success' });
      }
    } catch {
      if (!disposed) setBanner('warn', t('copyJsonFailed'));
    }
  }

  async function handleDownloadJson() {
    if (disposed) return;
    try {
      const text = await resolveExportRawText();
      const canHostExport =
        typeof runtime.hasFilesExport === 'function'
          ? runtime.hasFilesExport()
          : typeof runtime.exportText === 'function';
      if (canHostExport) {
        const hostRes = await runtime.exportText({
          filename: 'mcp_config.json',
          content: text,
          mimeType: 'application/json;charset=utf-8',
        });
        if (hostRes?.ok) {
          if (!disposed) {
            setBanner('info', t('downloadedJsonNotice'));
            runtime.showToast?.({ message: t('downloadedJsonNotice'), variant: 'success' });
          }
          return;
        }
      }
      const BlobCtor = win?.Blob || (typeof Blob !== 'undefined' ? Blob : null);
      const UrlApi = win?.URL || (typeof URL !== 'undefined' ? URL : null);
      if (!BlobCtor || !UrlApi || typeof UrlApi.createObjectURL !== 'function') {
        setBanner('warn', t('downloadJsonFailed'));
        return;
      }
      const blob = new BlobCtor([text], { type: 'application/json;charset=utf-8' });
      const href = UrlApi.createObjectURL(blob);
      const link = doc.createElement('a');
      link.setAttribute('href', href);
      link.setAttribute('download', 'mcp_config.json');
      link.style.display = 'none';
      const parent = doc.body || root;
      parent.appendChild(link);
      try {
        link.click();
      } finally {
        if (link.parentNode) link.parentNode.removeChild(link);
        if (typeof UrlApi.revokeObjectURL === 'function') {
          UrlApi.revokeObjectURL(href);
        }
      }
      if (!disposed) {
        setBanner('info', t('downloadedJsonNotice'));
        runtime.showToast?.({ message: t('downloadedJsonNotice'), variant: 'success' });
      }
    } catch {
      if (!disposed) setBanner('error', t('downloadJsonFailed'));
    }
  }

  async function handleImportButtonClick(fileInput) {
    if (disposed) return;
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
      if (disposed || res?.cancelled) return;
      if (res?.ok && typeof res.text === 'string') {
        await handleImportJsonText(res.text);
        return;
      }
      if (res?.reason === 'ERR_FILES_IMPORT_UNSUPPORTED') {
        fileInput.click();
        return;
      }
      setBanner('error', t('importJsonFailed'));
    } catch {
      if (!disposed) setBanner('error', t('importJsonFailed'));
    }
  }

  async function refreshStorageQuota() {
    if (disposed || typeof runtime.getStorageQuota !== 'function') return;
    const seq = ++storageQuotaSeq;
    const next = await runtime.getStorageQuota();
    if (disposed || seq !== storageQuotaSeq) return;
    storageQuota = next;
    if (isRemoteDraftMode()) {
      renderAll();
    }
  }

  function renderStorageQuotaBadge() {
    if (!storageQuota || !storageQuota.maxBytes) return null;
    const usedKb = (storageQuota.usedBytes / 1024).toFixed(1);
    const maxKb = Math.round(storageQuota.maxBytes / 1024);
    const pct = Math.min(100, Math.round((storageQuota.usedBytes / storageQuota.maxBytes) * 100));
    return el(
      'span',
      {
        className: pct >= 85 ? 'mcp-badge mcp-badge-warn' : 'mcp-badge mcp-badge-muted',
        dataset: { testid: 'remote-storage-quota' },
      },
      t('remoteStorageQuota', usedKb, maxKb, pct)
    );
  }

  function renderStoragePersistenceBadge() {
    if (typeof runtime.getStoragePersistenceMode !== 'function') return null;
    const mode = runtime.getStoragePersistenceMode();
    if (!mode) return null;
    const isVolatile = mode === 'memory';
    return el(
      'span',
      {
        className: isVolatile ? 'mcp-badge mcp-badge-warn' : 'mcp-badge mcp-badge-muted',
        dataset: { testid: 'remote-storage-persistence' },
      },
      isVolatile ? t('storagePersistenceVolatile') : t('storagePersistenceDurable', mode)
    );
  }

  function renderRemoteIoBar() {
    const fileInput = el('input', {
      type: 'file',
      accept: '.json,application/json',
      className: 'mcp-file-input-hidden',
      dataset: { testid: 'input-import-json-file' },
      onChange: (ev) => {
        const inputEl = ev.target;
        const file = inputEl?.files?.[0];
        if (!file) return;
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
          .then((text) => handleImportJsonText(text))
          .catch(() => {
            if (!disposed) setBanner('error', t('importJsonFailed'));
          })
          .finally(() => {
            if (inputEl) inputEl.value = '';
          });
      },
    });

    return el(
      'div',
      { className: 'mcp-remote-io-bar', dataset: { testid: 'remote-io-bar' } },
      el('span', { className: 'mcp-remote-io-hint' }, t('remoteDraftHint')),
      renderStorageQuotaBadge(),
      renderStoragePersistenceBadge(),
      fileInput,
      el(
        'div',
        { className: 'mcp-row-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
            dataset: { testid: 'btn-import-json-file' },
            onClick: () => void handleImportButtonClick(fileInput),
          },
          t('importJsonFile')
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
            dataset: { testid: 'btn-copy-json' },
            onClick: () => void handleCopyJson(),
          },
          t('copyJson')
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
            dataset: { testid: 'btn-download-json' },
            onClick: () => void handleDownloadJson(),
          },
          t('downloadJson')
        )
      )
    );
  }

  async function confirmPendingStdio() {
    if (!pendingStdioConfirm || disposed) return;
    const { kind, payload, successNoticeKey } = pendingStdioConfirm;
    const dispatch = {
      upsert: () => submitEditor(true),
      clone: () =>
        submitClonePlugin(
          {
            pluginId: payload.pluginId || null,
            pluginDir: payload.pluginDir,
            name: payload.serverName,
          },
          true
        ),
      legacy: () => submitImportLegacy({ name: payload.serverName }, true),
      raw: () => submitRawJson(true, payload?.rawText ?? null, successNoticeKey || null),
    };
    const action = dispatch[kind];
    if (action) await action();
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
    backupsLoading = true;
    backupsError = '';
    renderAll();
    try {
      const res =
        typeof service.listBackups === 'function'
          ? await service.listBackups()
          : await service.configStore.listBackups();
      if (disposed || epoch !== disconnectEpoch) return;
      if (!res?.ok) {
        const joinedErr = (res?.errors || [res?.error]).filter(Boolean).join(' ');
        if (isRemoteBridgeDisconnectedReason(res?.code || joinedErr)) {
          backupsLoading = false;
          markRemoteBridgeDisconnected();
          return;
        }
        backupsList = [];
        backupsError = redactText(joinedErr || t('backupsLoadFailed'));
      } else {
        backupsList = Array.isArray(res.backups) ? res.backups : [];
        backupsError = '';
      }
    } catch (err) {
      if (!disposed && epoch === disconnectEpoch) {
        if (isRemoteBridgeDisconnectedReason(err)) {
          backupsLoading = false;
          markRemoteBridgeDisconnected();
          return;
        }
        backupsList = [];
        backupsError = redactText(err?.message || '') || t('backupsLoadFailed');
      }
    } finally {
      if (!disposed && epoch === disconnectEpoch) {
        backupsLoading = false;
        renderAll();
      }
    }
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

  async function handleDelete(server) {
    if (!snapshot || disposed) return;
    const epoch = disconnectEpoch;
    if (typeof runtime.confirm === 'function') {
      const codeBlock = formatServerCodePreview(server);
      const ok = await runtime.confirm({
        title: t('deleteConfirmTitle'),
        message: t('deleteConfirmMessage', server.name),
        details: [t('deleteConfirmDetail')],
        ...(codeBlock ? { codeBlock } : {}),
        variant: 'danger',
        destructive: true,
        confirmLabel: t('delete'),
        cancelLabel: t('cancel'),
      });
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
    if (!snapshot || disposed) return;
    const epoch = disconnectEpoch;
    if (typeof runtime.confirm === 'function') {
      const ok = await runtime.confirm({
        title: t('restoreConfirmTitle'),
        message: t('restoreConfirmMessage'),
        details: [t('restoreConfirmDetail')],
        codeBlock: backupFileName || t('latestBackupLabel'),
        variant: 'danger',
        destructive: true,
        confirmLabel: t('restoreSelectedBackup'),
        cancelLabel: t('cancel'),
      });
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
      applyPostMutationSyncFeedback(data);
      return backupFileName ? 'list' : 'raw';
    });
  }

  function renderBackupsCard() {
    const bodyNodes = [];
    if (backupsLoading) {
      bodyNodes.push(el('div', { className: 'mcp-empty' }, t('backupsLoading')));
    } else if (backupsError) {
      bodyNodes.push(el('div', { className: 'mcp-banner mcp-banner-error' }, backupsError));
    } else if (backupsList.length === 0) {
      bodyNodes.push(el('div', { className: 'mcp-empty' }, t('backupsEmpty')));
    } else {
      for (const b of backupsList) {
        const kb = (Math.max(0, Number(b.sizeBytes) || 0) / 1024).toFixed(1);
        const meta = b.modifiedAt ? `${b.modifiedAt} · ${kb} KB` : `${kb} KB`;
        bodyNodes.push(
          el(
            'div',
            { className: 'mcp-server-header', dataset: { testid: `backup-item-${b.fileName}` } },
            el(
              'div',
              null,
              el('span', { className: 'mcp-server-name' }, b.fileName),
              el('div', { className: 'mcp-subtitle' }, meta)
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'mcp-btn mcp-btn-sm',
                dataset: { testid: `btn-restore-backup-${b.fileName}` },
                onClick: () => void handleRestoreBackup(b.fileName),
              },
              t('restoreSelectedBackup')
            )
          )
        );
      }
    }
    return el(
      'div',
      { className: 'mcp-card', dataset: { testid: 'backups-card' } },
      el(
        'div',
        { className: 'mcp-server-header' },
        el('strong', null, t('backupsTitle')),
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
            dataset: { testid: 'btn-close-backups' },
            onClick: () => {
              backupsPanelOpen = false;
              renderAll();
            },
          },
          t('closeBtn')
        )
      ),
      ...bodyNodes
    );
  }

  function renderStdioConfirmPanel() {
    if (!pendingStdioConfirm) return null;
    const p = pendingStdioConfirm.preview || {};
    const envKeys = Array.isArray(p.envKeys) ? p.envKeys.filter(Boolean) : [];
    const warnings = Array.isArray(p.warnings) ? p.warnings.filter(Boolean) : [];
    return el(
      'div',
      { className: 'mcp-banner mcp-banner-warn', dataset: { testid: 'stdio-confirm-panel' } },
      el('strong', null, t('confirmStdioTitle', p.name)),
      el('div', { className: 'mcp-server-meta' }, `${p.command || ''} ${(p.args || []).join(' ')}`.trim()),
      envKeys.length > 0
        ? el('div', { className: 'mcp-server-meta', dataset: { testid: 'stdio-confirm-env-keys' } }, `env: ${envKeys.join(', ')}`)
        : null,
      warnings.length > 0
        ? el('div', { className: 'mcp-badge mcp-badge-warn', dataset: { testid: 'stdio-confirm-warnings' } }, warnings.join(' '))
        : null,
      el(
        'div',
        { className: 'mcp-banner-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
            dataset: { testid: 'btn-confirm-stdio' },
            onClick: () => void confirmPendingStdio(),
          },
          t('confirmAndSave')
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
            dataset: { testid: 'btn-cancel-stdio' },
            onClick: () => {
              pendingStdioConfirm = null;
              renderAll();
            },
          },
          t('cancel')
        )
      )
    );
  }

  async function loadInitialUpdateStatus() {
    if (!canUseUpdates() || typeof runtime.getUpdateStatus !== 'function') return;
    try {
      const res = await runtime.getUpdateStatus();
      if (disposed) return;
      updateStatus = res;
      syncStaticLabels();
      renderBanners();
    } catch {
      // Non-fatal: ignore initial update status check errors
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
        const msg = t('updateCheckFailedNotice', res.reason || '');
        setBanner('warn', msg);
        runtime.showToast?.({ message: msg, variant: 'warning' });
        return;
      }
      if (res.updateAvailable) {
        const msg = t('updateAvailableBanner', res.latestVersion, res.currentVersion || runtime.version);
        runtime.showToast?.({ message: msg, variant: 'info' });
      } else {
        const msg = t('updateUpToDateNotice', res.currentVersion || runtime.version || '');
        setBanner('info', msg);
        runtime.showToast?.({ message: msg, variant: 'success' });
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
    if (disposed || updateApplying || !canUseUpdates() || !updateStatus?.updateAvailable) return;
    if (typeof runtime.requestSelfUpdate !== 'function') return;
    const targetVer = updateStatus.latestVersion || '';
    const confirmed = await runtime.confirm({
      title: t('updateConfirmTitle'),
      message: t('updateConfirmMessage', targetVer),
      details: [t('updateConfirmDetail')],
      confirmLabel: t('updateNow'),
      cancelLabel: t('cancel'),
    });
    if (!confirmed || disposed) return;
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
          setBanner('info', msg);
          runtime.showToast?.({ message: msg, variant: 'info' });
          return;
        }
        if (reason === 'ERR_UPDATE_USER_GESTURE_REQUIRED') {
          const msg = t('updateUserGestureNotice');
          setBanner('warn', msg);
          runtime.showToast?.({ message: msg, variant: 'warning' });
          return;
        }
        const msg = t('updateApplyFailedNotice', reason);
        setBanner('error', msg);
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
      const shaPrefix = res.liveRendererSha256 ? res.liveRendererSha256.slice(0, 12) : '';
      const msg = res.requiresTrustApproval
        ? t('updateTrustApprovalNotice', appliedVer, shaPrefix)
        : t('updateAppliedNotice', appliedVer);
      setBanner('info', msg);
      runtime.showToast?.({ message: msg, variant: 'success' });
    } finally {
      if (!disposed) {
        updateApplying = false;
        syncStaticLabels();
        renderBanners();
      }
    }
  }

  function renderBanners() {
    clearNode(bannerRegion);
    if (canUseUpdates() && updateStatus?.supported && updateStatus?.updateAvailable) {
      const safeReleaseUrl = normalizeSafeHttpsUrl(updateStatus.releaseUrl);
      bannerRegion.appendChild(
        el(
          'div',
          { className: 'mcp-banner mcp-banner-info', role: 'status', dataset: { testid: 'update-available-banner' } },
          el('div', null, t('updateAvailableBanner', updateStatus.latestVersion, updateStatus.currentVersion || runtime.version)),
          el(
            'div',
            { className: 'mcp-banner-actions' },
            el(
              'button',
              {
                type: 'button',
                className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
                disabled: updateApplying,
                dataset: { testid: 'btn-apply-update' },
                onClick: () => void handleApplyUpdate(),
              },
              updateApplying ? t('updatingNow') : t('updateNow')
            ),
            safeReleaseUrl
              ? el(
                  'a',
                  {
                    href: safeReleaseUrl,
                    target: '_blank',
                    rel: 'noopener noreferrer',
                    className: 'mcp-btn mcp-btn-sm mcp-btn-link',
                    dataset: { testid: 'link-update-release' },
                    onClick: (e) => {
                      if (typeof runtime.canOpenExternal === 'function' && runtime.canOpenExternal()) {
                        e.preventDefault();
                        void runtime.openExternal(safeReleaseUrl);
                      }
                    },
                  },
                  t('updateViewRelease')
                )
              : null
          )
        )
      );
    }
    if (canUseUpdates() && updateStatus?.supported && updateStatus?.pendingTrustApproval && !updateStatus?.updateAvailable) {
      bannerRegion.appendChild(
        el(
          'div',
          {
            className: 'mcp-banner mcp-banner-warn',
            role: 'status',
            dataset: { testid: 'pending-trust-banner' },
          },
          el('div', null, t('pendingTrustApprovalBanner', updateStatus.latestVersion || ''))
        )
      );
    }
    const hostInfo = canUseUpdates() && updateStatus?.supported ? updateStatus.host : null;
    if (hostInfo && (hostInfo.restartRequired || hostInfo.updateAvailable)) {
      const hostMsg = hostInfo.restartRequired
        ? t('hostRestartRequiredBanner', hostInfo.stagedVersion || hostInfo.latestVersion || '')
        : t('hostUpdateAvailableBanner', hostInfo.latestVersion || '', hostInfo.currentVersion || '');
      bannerRegion.appendChild(
        el(
          'div',
          {
            className: hostInfo.restartRequired ? 'mcp-banner mcp-banner-warn' : 'mcp-banner mcp-banner-info',
            role: 'status',
            dataset: { testid: 'host-update-banner' },
          },
          el('div', null, hostMsg)
        )
      );
    }
    if (snapshot?.globalConfig?.malformed) {
      const err = snapshot.globalConfig.parseError;
      const loc = err?.line ? ` (line ${err.line}, col ${err.column || 1})` : '';
      const canRestore = typeof service.configStore?.restoreLastBackup === 'function';
      bannerRegion.appendChild(
        el(
          'div',
          { className: 'mcp-banner mcp-banner-error', role: 'alert', dataset: { testid: 'malformed-json-banner' } },
          el('strong', null, t('brokenJsonTitle', loc)),
          el('div', null, err?.message || t('brokenJsonFallback')),
          canRestore
            ? el(
                'div',
                { className: 'mcp-banner-actions' },
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'mcp-btn mcp-btn-sm',
                    dataset: { testid: 'btn-restore-backup' },
                    onClick: () => void handleRestoreBackup(),
                  },
                  t('restoreBackup')
                )
              )
            : null
        )
      );
    }

    if (bannerState) {
      bannerRegion.appendChild(
        el(
          'div',
          {
            className: `mcp-banner ${
              bannerState.kind === 'error'
                ? 'mcp-banner-error'
                : bannerState.kind === 'info'
                  ? 'mcp-banner-info'
                  : 'mcp-banner-warn'
            }`,
            role: 'alert',
            dataset: { testid: 'status-banner' },
          },
          el('div', null, bannerState.message),
          bannerState.actions?.length
            ? el(
                'div',
                { className: 'mcp-banner-actions' },
                bannerState.actions.map((a) =>
                  el(
                    'button',
                    {
                      type: 'button',
                      className: 'mcp-btn mcp-btn-sm',
                      dataset: a.testid ? { testid: a.testid } : undefined,
                      onClick: a.onClick,
                    },
                    a.label
                  )
                )
              )
            : null
        )
      );
    }
  }

  function renderSmartPasteCard() {
    const inputEl = el('textarea', {
      rows: '3',
      className: 'mcp-textarea',
      value: pasteInputDraft,
      placeholder: t('smartPastePlaceholder'),
      dataset: { testid: 'smart-paste-input' },
      onInput: (e) => {
        pasteInputDraft = e.target.value;
      },
      onKeydown: (e) => {
        if (isImeComposing(e)) return;
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          runPreview();
        }
      },
    });

    function runPreview() {
      pastePreview = service.previewSmartPaste(inputEl.value || pasteInputDraft);
      renderAll();
    }

    const previewNodes = [];
    if (pastePreview) {
      if (pastePreview.errors?.length) {
        previewNodes.push(el('div', { className: 'mcp-banner mcp-banner-error' }, pastePreview.errors.join(' ')));
      }
      for (const entry of pastePreview.entries || []) {
        previewNodes.push(
          el(
            'div',
            { className: 'mcp-card', dataset: { testid: 'paste-preview-entry' } },
            el(
              'div',
              { className: 'mcp-server-header' },
              el('span', { className: 'mcp-server-name' }, entry.name),
              el('span', { className: 'mcp-badge mcp-badge-muted' }, entry.transport || t('transportUnknown'))
            ),
            entry.warnings?.length ? el('div', { className: 'mcp-badge mcp-badge-warn' }, entry.warnings.join(' ')) : null,
            el(
              'div',
              { className: 'mcp-row-actions' },
              el(
                'button',
                {
                  type: 'button',
                  className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
                  dataset: { testid: 'btn-load-paste-entry' },
                  onClick: () => {
                    openEditorForServer({ name: entry.name, spec: entry.spec, disabled: false });
                    editorState.mode = 'create';
                    editorState.originalName = null;
                    pastePreview = null;
                    renderAll();
                  },
                },
                t('loadIntoEditor')
              ),
              entry.mcpRemotePreview
                ? el(
                    'button',
                    {
                      type: 'button',
                      className: 'mcp-btn mcp-btn-sm',
                      onClick: () => {
                        openEditorForServer({ name: entry.name, spec: entry.mcpRemotePreview, disabled: false });
                        editorState.mode = 'create';
                        editorState.originalName = null;
                        pastePreview = null;
                        renderAll();
                      },
                    },
                    t('useMcpRemoteTemplate')
                  )
                : null
            )
          )
        );
      }
    }

    return el(
      'section',
      { className: 'mcp-card', dataset: { testid: 'smart-paste-card' } },
      el(
        'div',
        { className: 'mcp-server-header' },
        el('strong', null, t('smartPasteTitle')),
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
            onClick: () => {
              smartPasteOpen = false;
              pastePreview = null;
              pasteInputDraft = '';
              renderAll();
            },
          },
          t('hideQuickPaste')
        )
      ),
      inputEl,
      el(
        'div',
        { className: 'mcp-row-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
            dataset: { testid: 'btn-preview-paste' },
            onClick: runPreview,
          },
          t('previewPaste')
        )
      ),
      previewNodes
    );
  }

  function renderKvEditor(label, rows) {
    const container = el(
      'fieldset',
      { className: 'mcp-field mcp-kv-group' },
      el('legend', { className: 'mcp-kv-legend' }, label)
    );
    rows.forEach((row, idx) => {
      container.appendChild(
        el(
          'div',
          { className: 'mcp-kv-row' },
          el('input', {
            type: 'text',
            className: 'mcp-input',
            placeholder: t('kvKeyPlaceholder'),
            'aria-label': `${label} ${t('kvKeyPlaceholder')} ${idx + 1}`,
            value: row.key,
            onInput: (e) => {
              row.key = e.target.value;
            },
          }),
          el('input', {
            type: 'password',
            className: 'mcp-input',
            autocomplete: 'off',
            placeholder: t('kvValuePlaceholder'),
            'aria-label': `${label} ${t('kvValuePlaceholder')} ${idx + 1}`,
            value: row.value,
            dataset: { secretInput: 'true' },
            onInput: (e) => {
              row.value = e.target.value;
            },
          }),
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-danger mcp-btn-sm',
              onClick: () => {
                rows.splice(idx, 1);
                renderAll();
              },
            },
            t('remove')
          )
        )
      );
    });
    container.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'mcp-btn mcp-btn-sm',
          onClick: () => {
            rows.push({ key: '', value: '' });
            renderAll();
          },
        },
        t('addKvItem', label)
      )
    );
    return container;
  }

  function renderEditorCard() {
    if (!editorState) return null;
    const isStdio = editorState.transport === TRANSPORT_KINDS.STDIO;
    return el(
      'section',
      {
        className: 'mcp-card',
        dataset: { testid: 'server-editor-card' },
        onKeydown: (e) => {
          if (isImeComposing(e)) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            scrubSensitiveState({ keepRawIfMalformed: true });
            renderAll();
          }
        },
      },
      el(
        'strong',
        null,
        editorState.mode === 'edit' ? t('editServerTitle', editorState.originalName) : t('addGlobalServerTitle')
      ),
      el(
        'div',
        { className: 'mcp-field' },
        el('label', { for: 'mcp-server-name-input' }, t('serverNameLabel')),
        el('input', {
          id: 'mcp-server-name-input',
          type: 'text',
          className: 'mcp-input',
          value: editorState.name,
          dataset: { testid: 'input-server-name' },
          onInput: (e) => {
            editorState.name = e.target.value;
          },
        })
      ),
      el(
        'div',
        { className: 'mcp-field' },
        el('label', { for: 'mcp-transport-select' }, t('transportLabel')),
        el(
          'select',
          {
            id: 'mcp-transport-select',
            className: 'mcp-select',
            value: editorState.transport,
            dataset: { testid: 'select-transport' },
            onChange: (e) => {
              editorState.transport = e.target.value;
              pendingStdioConfirm = null;
              renderAll();
            },
          },
          el('option', { value: TRANSPORT_KINDS.STREAMABLE_HTTP, selected: !isStdio }, t('transportHttpOption')),
          el('option', { value: TRANSPORT_KINDS.STDIO, selected: isStdio }, t('transportStdioOption'))
        )
      ),
      isStdio
        ? [
            el(
              'div',
              { className: 'mcp-field' },
              el('label', { for: 'mcp-stdio-command-input' }, t('commandLabel')),
              el('input', {
                id: 'mcp-stdio-command-input',
                type: 'text',
                className: 'mcp-input',
                value: editorState.command,
                placeholder: 'node / npx / uvx',
                dataset: { testid: 'input-stdio-command' },
                onInput: (e) => {
                  editorState.command = e.target.value;
                },
              })
            ),
            el(
              'div',
              { className: 'mcp-field' },
              el('label', { for: 'mcp-stdio-args-input' }, t('argsLabel')),
              el('textarea', {
                id: 'mcp-stdio-args-input',
                rows: '3',
                className: 'mcp-textarea',
                value: editorState.argsText,
                dataset: { testid: 'input-stdio-args' },
                onInput: (e) => {
                  editorState.argsText = e.target.value;
                },
              })
            ),
            renderKvEditor(t('envVarLabel'), editorState.envRows),
          ]
        : [
            el(
              'div',
              { className: 'mcp-field' },
              el('label', { for: 'mcp-http-url-input' }, t('endpointUrlLabel')),
              el('input', {
                id: 'mcp-http-url-input',
                type: 'text',
                className: 'mcp-input',
                value: editorState.url,
                placeholder: 'https://example.com/mcp',
                dataset: { testid: 'input-http-url' },
                onInput: (e) => {
                  editorState.url = e.target.value;
                },
              })
            ),
            renderKvEditor(t('httpHeaderLabel'), editorState.headerRows),
          ],
      pendingStdioConfirm?.kind === 'upsert' ? renderStdioConfirmPanel() : null,
      el(
        'div',
        { className: 'mcp-row-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-primary',
            dataset: { testid: 'btn-save-server' },
            onClick: () => void submitEditor(false),
          },
          t('save')
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn',
            dataset: { testid: 'btn-cancel-editor' },
            onClick: () => {
              scrubSensitiveState({ keepRawIfMalformed: true });
              renderAll();
            },
          },
          t('cancel')
        )
      )
    );
  }

  function renderRemoteBridgeDisconnectedNotice({ card = false } = {}) {
    const canOpenBridgeDialog =
      typeof runtime.canOpenHostBridgeDialog === 'function'
        ? runtime.canOpenHostBridgeDialog()
        : typeof runtime.openHostBridgeDialog === 'function';
    const openBridgeBtn = canOpenBridgeDialog
      ? el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
            dataset: { testid: 'btn-open-host-bridge' },
            onClick: () => {
              runtime.openHostBridgeDialog?.();
            },
          },
          t('openHostBridgeSettings')
        )
      : null;

    if (card) {
      return el(
        'section',
        { className: 'mcp-card', dataset: { testid: 'remote-bridge-disconnected-notice' } },
        el('strong', null, t('remoteBridgeDisconnectedTitle')),
        el('div', { className: 'mcp-subtitle' }, t('remoteBridgeDisconnectedNotice')),
        el(
          'div',
          { className: 'mcp-row-actions' },
          openBridgeBtn,
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-sm',
              dataset: { testid: 'btn-retry-remote-bridge' },
              onClick: () => void loadSnapshot(activeTab === 'raw'),
            },
            t('refresh')
          )
        )
      );
    }
    return el(
      'div',
      { className: 'mcp-banner mcp-banner-info', dataset: { testid: 'remote-bridge-disconnected-notice' } },
      el('span', null, t('remoteBridgeDisconnectedNotice')),
      openBridgeBtn
    );
  }

  function renderConfigCorruptDesktopRecoveryNotice() {
    return el(
      'section',
      { className: 'mcp-card', dataset: { testid: 'config-corrupt-desktop-recovery-notice' } },
      el('strong', null, t('configCorruptDesktopRecoveryTitle')),
      el('div', { className: 'mcp-subtitle' }, t('configCorruptDesktopRecoveryBody')),
      el(
        'div',
        { className: 'mcp-row-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
            dataset: { testid: 'btn-retry-corrupt-config' },
            onClick: () => void loadSnapshot(activeTab === 'raw'),
          },
          t('refresh')
        )
      )
    );
  }

  function renderServersTab() {
    if (configCorruptDesktopRecovery) {
      return [renderConfigCorruptDesktopRecoveryNotice()];
    }
    if (isRemoteBridgeDisconnectedMode()) {
      return [renderRemoteBridgeDisconnectedNotice({ card: true })];
    }
    const nodes = [];
    if (shouldShowRemoteBridgeGuide()) {
      nodes.push(renderRemoteBridgeDisconnectedNotice({ card: false }));
    }
    if (isRemoteDraftMode()) {
      nodes.push(renderRemoteIoBar());
    }
    if (pendingStdioConfirm && (pendingStdioConfirm.kind === 'clone' || pendingStdioConfirm.kind === 'legacy' || (isRemoteDraftMode() && pendingStdioConfirm.kind === 'raw'))) {
      nodes.push(renderStdioConfirmPanel());
    }

    if (snapshot?.legacyImport?.exists && !legacyDismissed) {
      nodes.push(
        el(
          'div',
          { className: 'mcp-banner mcp-banner-warn', dataset: { testid: 'legacy-import-banner' } },
          el('strong', null, t('legacyDetected', snapshot.legacyImport.servers.length)),
          el('div', { className: 'mcp-server-meta' }, snapshot.legacyImport.displayPath),
          el(
            'div',
            { className: 'mcp-banner-actions' },
            snapshot.legacyImport.servers.map((ls) =>
              el(
                'button',
                {
                  type: 'button',
                  className: 'mcp-btn mcp-btn-sm',
                  dataset: { testid: `btn-import-legacy-${ls.name}` },
                  onClick: () => void submitImportLegacy(ls, false),
                },
                t('importNamed', ls.name)
              )
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'mcp-btn mcp-btn-sm',
                onClick: () => {
                  legacyDismissed = true;
                  renderAll();
                },
              },
              t('dismiss')
            )
          )
        )
      );
    }

    if (editorState) {
      nodes.push(renderEditorCard());
    } else if (!snapshot?.globalConfig?.malformed) {
      if (!smartPasteOpen) {
        nodes.push(
          el(
            'div',
            { className: 'mcp-toolbar-row' },
            el('span', { className: 'mcp-subtitle' }, t('settingsSubtitle')),
            el(
              'div',
              { className: 'mcp-row-actions' },
              canListBackups()
                ? el(
                    'button',
                    {
                      type: 'button',
                      className: 'mcp-btn mcp-btn-sm',
                      dataset: { testid: 'btn-toggle-backups' },
                      onClick: () => {
                        backupsPanelOpen = !backupsPanelOpen;
                        if (backupsPanelOpen) {
                          void loadBackupsList();
                        } else {
                          renderAll();
                        }
                      },
                    },
                    t('backupsBtn')
                  )
                : null,
              el(
                'button',
                {
                  type: 'button',
                  className: 'mcp-btn mcp-btn-sm',
                  dataset: { testid: 'btn-toggle-smart-paste' },
                  onClick: () => {
                    smartPasteOpen = true;
                    renderAll();
                  },
                },
                t('quickPasteBtn')
              )
            )
          )
        );
      } else {
        nodes.push(renderSmartPasteCard());
      }
    }

    if (backupsPanelOpen && canListBackups()) {
      nodes.push(renderBackupsCard());
    }

    if (oauthFlowState) {
      nodes.push(renderOAuthFlowCard());
    }

    const formatTransport = (tr) =>
      tr === TRANSPORT_KINDS.STREAMABLE_HTTP ? 'HTTP' : tr === TRANSPORT_KINDS.STDIO ? 'Stdio' : tr || t('transportUnknown');
    const oauthSupported = canUseOAuth();
    const serverRefreshSupported = canUseServerRefresh();
    const globalServers = snapshot?.globalConfig?.servers || [];
    nodes.push(el('h2', { className: 'mcp-section-title' }, t('globalServersTitle', globalServers.length)));
    const globalList = el('div', { className: 'mcp-server-list' });
    for (const s of globalServers) {
      const stView = resolveRuntimeStatusPresentation(s, t);
      const isAuthBusy = authBusyServer === s.name;
      const isRefreshBusy = refreshBusyServer === s.name;
      globalList.appendChild(
        el(
          'div',
          {
            className: `mcp-server-row${s.disabled ? ' mcp-row-disabled' : ''}`,
            dataset: { testid: `global-server-${s.name}` },
          },
          el(
            'div',
            { className: 'mcp-server-info' },
            el(
              'div',
              { className: 'mcp-server-header' },
              el('span', { className: 'mcp-server-name' }, s.name),
              el(
                'div',
                { className: 'mcp-server-badges' },
                stView.authBadgeText
                  ? el(
                      'span',
                      {
                        className: `mcp-badge ${stView.authBadgeClass}`,
                        dataset: { testid: `auth-badge-${s.name}` },
                      },
                      stView.authBadgeText
                    )
                  : null,
                stView.statusText
                  ? el(
                      'span',
                      {
                        className: `mcp-badge ${stView.statusClass}`,
                        dataset: { testid: `status-badge-${s.name}` },
                      },
                      stView.statusText
                    )
                  : null,
                el('span', { className: 'mcp-badge mcp-badge-muted' }, formatTransport(s.transport))
              )
            ),
            el('div', { className: 'mcp-server-meta' }, s.spec?.url || s.spec?.serverUrl || s.spec?.command || ''),
            stView.errorText
              ? el(
                  'div',
                  { className: 'mcp-server-error', dataset: { testid: `server-error-${s.name}` } },
                  stView.errorText
                )
              : null
          ),
          el(
            'div',
            { className: 'mcp-row-actions mcp-server-row-actions' },
            oauthSupported && stView.needsAuth
              ? el(
                  'button',
                  {
                    type: 'button',
                    className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
                    disabled: Boolean(authBusyServer),
                    dataset: { testid: `btn-auth-${s.name}` },
                    onClick: () => void handleStartOAuth(s),
                  },
                  isAuthBusy ? t('authenticating') : t('authenticate')
                )
              : null,
            serverRefreshSupported && !s.disabled
              ? el(
                  'button',
                  {
                    type: 'button',
                    className: 'mcp-btn mcp-btn-sm',
                    disabled: Boolean(refreshBusyServer || mutating),
                    title: t('refreshServerTitle', s.name),
                    'aria-label': t('refreshServerTitle', s.name),
                    'aria-busy': isRefreshBusy ? 'true' : undefined,
                    dataset: { testid: `btn-refresh-${s.name}` },
                    onClick: () => void handleRefreshServer(s),
                  },
                  isRefreshBusy ? t('refreshingServer') : t('refreshServer')
                )
              : null,
            oauthSupported && stView.isAuthenticated && typeof service.disconnectServerOAuth === 'function'
              ? el(
                  'button',
                  {
                    type: 'button',
                    className: 'mcp-btn mcp-btn-sm',
                    disabled: Boolean(authBusyServer),
                    dataset: { testid: `btn-logout-${s.name}` },
                    onClick: () => void handleDisconnectOAuth(s),
                  },
                  t('signOut')
                )
              : null,
            el(
              'button',
              {
                type: 'button',
                className: 'mcp-btn mcp-btn-sm',
                dataset: { testid: `btn-toggle-${s.name}` },
                onClick: () => void handleToggleDisabled(s),
              },
              s.disabled ? t('enable') : t('disable')
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'mcp-btn mcp-btn-sm',
                dataset: { testid: `btn-edit-${s.name}` },
                onClick: () => openEditorForServer(s),
              },
              t('edit')
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'mcp-btn mcp-btn-danger mcp-btn-sm',
                dataset: { testid: `btn-delete-${s.name}` },
                onClick: () => void handleDelete(s),
              },
              t('delete')
            )
          )
        )
      );
    }
    if (globalServers.length === 0) {
      globalList.appendChild(el('div', { className: 'mcp-empty-row' }, t('noGlobalServers')));
    }
    nodes.push(globalList);

    const pluginServers = snapshot?.pluginServers || [];
    if (pluginServers.length > 0) {
      nodes.push(el('h2', { className: 'mcp-section-title' }, t('pluginServersTitle', pluginServers.length)));
      const pluginList = el('div', { className: 'mcp-server-list' });
      for (const ps of pluginServers) {
        const collision = (snapshot.collisions?.pluginCollisions || []).find(
          (c) => c.pluginDir === ps.pluginDir && c.serverName === ps.name
        );
        const safePluginKey = String(ps.pluginId || ps.pluginDir).replace(/[^a-zA-Z0-9_-]/g, '-');
        pluginList.appendChild(
          el(
            'div',
            { className: 'mcp-server-row', dataset: { testid: `plugin-server-${safePluginKey}-${ps.name}` } },
            el(
              'div',
              { className: 'mcp-server-info' },
              el(
                'div',
                { className: 'mcp-server-header' },
                el('span', { className: 'mcp-server-name' }, ps.name),
                el(
                  'div',
                  { className: 'mcp-server-badges' },
                  el('span', { className: 'mcp-badge mcp-badge-muted' }, t('pluginBadge', ps.pluginName, ps.pluginDisabled)),
                  collision ? el('span', { className: 'mcp-badge mcp-badge-warn' }, t('collidesWithGlobal', collision.globalName)) : null
                )
              ),
              el('div', { className: 'mcp-server-meta' }, ps.spec?.url || ps.spec?.serverUrl || ps.spec?.command || '')
            ),
            el(
              'div',
              { className: 'mcp-row-actions mcp-server-row-actions' },
              el(
                'button',
                {
                  type: 'button',
                  className: 'mcp-btn mcp-btn-sm',
                  dataset: { testid: `btn-clone-${safePluginKey}-${ps.name}` },
                  onClick: () => void submitClonePlugin(ps, false),
                },
                t('cloneToGlobal')
              )
            )
          )
        );
      }
      nodes.push(pluginList);
    }

    return nodes;
  }

  function renderRawTab() {
    if (isRemoteBridgeDisconnectedMode()) {
      return [renderRemoteBridgeDisconnectedNotice({ card: true })];
    }
    const ta = el('textarea', {
      className: 'mcp-textarea mcp-mono',
      value: rawDraft,
      dataset: { testid: 'raw-json-textarea' },
      onInput: (e) => {
        rawDraft = e.target.value;
        rawDraftDirty = true;
      },
    });
    return [
      shouldShowRemoteBridgeGuide() ? renderRemoteBridgeDisconnectedNotice({ card: false }) : null,
      isRemoteDraftMode() ? renderRemoteIoBar() : null,
      el(
        'section',
        { className: 'mcp-card' },
        el('strong', null, snapshot?.globalConfig?.displayPath || '~/.gemini/config/mcp_config.json'),
        ta,
        pendingStdioConfirm?.kind === 'raw' ? renderStdioConfirmPanel() : null,
        el(
          'div',
          { className: 'mcp-row-actions' },
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-primary',
              dataset: { testid: 'btn-save-raw' },
              onClick: () => void submitRawJson(false),
            },
            t('validateAndSaveRaw')
          )
        )
      ),
    ];
  }

  function syncStaticLabels() {
    const lang = getLang();
    const currentMode = getPanelMode();
    root.setAttribute('data-agy-mcp-lang', lang);
    root.setAttribute('data-agy-mcp-mode', currentMode);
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
    tabServers.textContent = t('tabServers');
    tabRaw.textContent = t('tabRaw');
  }

  function renderAll() {
    if (disposed) return;
    setClassFlag(tabServers, 'active', activeTab === 'servers');
    tabServers.setAttribute('aria-selected', String(activeTab === 'servers'));
    setClassFlag(tabRaw, 'active', activeTab === 'raw');
    tabRaw.setAttribute('aria-selected', String(activeTab === 'raw'));
    renderBanners();
    clearNode(mainRegion);
    const content = activeTab === 'raw' ? renderRawTab() : renderServersTab();
    for (const node of content) {
      if (node) mainRegion.appendChild(node);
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
      } catch {}
      unsubscribeUpdates = null;
    }
    if (typeof unsubscribeVisibility === 'function') {
      try {
        unsubscribeVisibility();
      } catch {}
      unsubscribeVisibility = null;
    }
    scrubSensitiveState({ keepRawIfMalformed: false, clearSnapshot: true });
    smartPasteOpen = false;
    backupsPanelOpen = false;
    backupsList = [];
    backupsError = '';
    bannerState = null;
    clearNode(root);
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
      return true;
    }
    if (editorState) {
      scrubSensitiveState({ keepRawIfMalformed: true });
      renderAll();
      return true;
    }
    if (backupsPanelOpen) {
      backupsPanelOpen = false;
      renderAll();
      return true;
    }
    if (smartPasteOpen) {
      smartPasteOpen = false;
      pastePreview = null;
      pasteInputDraft = '';
      renderAll();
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
