/**
 * Native Panel Stateless View Renderers (`src/adapters/antigravity/renderer/native-panel-views.mjs`).
 *
 * SOLID Boundaries:
 * - SRP: Renders each self-contained UI section (banners, OAuth flow, backups, Stdio confirmation,
 *   Smart Paste, KV editor, Server editor, Remote notices, Servers tab, Raw JSON tab) from
 *   read-only view snapshots and explicit callbacks without mutating host or service internals.
 */

import { OAUTH_SIGN_IN_MODES, TRANSPORT_KINDS } from '../../../core/model.mjs';
import { normalizeSafeOAuthUrl } from './host-config-store.mjs';
import { isImeComposing, normalizeSafeHttpsUrl } from './native-panel-dom.mjs';
import {
  resolveRuntimeStatusPresentationForLang,
  translatePanelKey,
  translatePanelKeyArgs,
} from './native-panel-i18n.mjs';

function toSafeHttpsHref(raw) {
  const parsed = URL.parse(raw);
  if (parsed && parsed.protocol === 'https:') {
    return parsed.href;
  }
  return '';
}

function toSafeOAuthHref(raw) {
  const parsed = URL.parse(raw);
  if (parsed && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
    return parsed.href;
  }
  return '';
}

/**
 * Renders the storage quota badge for Remote Draft mode.
 *
 * @param {{ el: Function, lang: 'ko' | 'en', storageQuota: { usedBytes: number, maxBytes: number } | null }} ctx
 * @returns {Element | null}
 */
export function renderStorageQuotaBadgeView({ el, lang, storageQuota }) {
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
    translatePanelKey(lang, 'remoteStorageQuota', usedKb, maxKb, pct)
  );
}

/**
 * Renders the storage persistence badge for Remote Draft mode.
 *
 * @param {{ el: Function, lang: 'ko' | 'en', persistenceMode: string | null }} ctx
 * @returns {Element | null}
 */
export function renderStoragePersistenceBadgeView({ el, lang, persistenceMode }) {
  if (!persistenceMode) return null;
  const isVolatile = persistenceMode === 'memory';
  return el(
    'span',
    {
      className: isVolatile ? 'mcp-badge mcp-badge-warn' : 'mcp-badge mcp-badge-muted',
      dataset: { testid: 'remote-storage-persistence' },
    },
    isVolatile
      ? translatePanelKey(lang, 'storagePersistenceVolatile')
      : translatePanelKey(lang, 'storagePersistenceDurable', persistenceMode)
  );
}

/**
 * Renders the OAuth sign-in card (redirect link or manual code paste flow).
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Element | null}
 */
export function renderOAuthFlowCardView({
  el,
  lang,
  serverName,
  mode,
  authUrl,
  codeDraft,
  isBusy,
  canOpenExternal,
  onOpenExternal,
  onCodeInput,
  onCompleteOAuth,
  onCheckOAuthStatus,
  onCancelOAuth,
}) {
  if (!serverName) return null;
  const safeServerName = String(serverName);
  const rawAuthUrl = typeof authUrl === 'string' ? `${authUrl}` : '';
  const isPasteMode = mode === OAUTH_SIGN_IN_MODES.PASTE;
  const safeAuthUrl = rawAuthUrl ? normalizeSafeOAuthUrl(`${rawAuthUrl}`) : null;

  let authLinkRow = null;
  if (safeAuthUrl) {
    const safeHref = toSafeOAuthHref(safeAuthUrl);
    const safeHttpsHref = normalizeSafeHttpsUrl(safeHref);
    const linkEl = el(
      'a',
      {
        target: '_blank',
        rel: 'noopener noreferrer',
        className: 'mcp-btn mcp-btn-primary mcp-btn-sm mcp-btn-link',
        dataset: { testid: 'link-oauth-url' },
      },
      translatePanelKey(lang, 'oauthOpenPage')
    );
    linkEl.setAttribute('href', safeHref);
    linkEl.addEventListener('click', (ev) => {
      if (!canOpenExternal || !safeHttpsHref) return;
      ev.preventDefault();
      onOpenExternal(safeHttpsHref);
    });
    authLinkRow = el('div', { className: 'mcp-row-actions' }, linkEl);
  }

  let pasteField = null;
  if (isPasteMode) {
    const codeInput = el('input', {
      id: 'mcp-oauth-code-input',
      type: 'password',
      className: 'mcp-input',
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: translatePanelKey(lang, 'oauthCodePlaceholder'),
      value: String(codeDraft || ''),
      dataset: { testid: 'input-oauth-code', secretInput: 'true' },
    });
    codeInput.addEventListener('input', (e) => {
      onCodeInput(e.target.value);
    });
    pasteField = el(
      'div',
      { className: 'mcp-field' },
      el('label', { for: 'mcp-oauth-code-input' }, translatePanelKey(lang, 'oauthCodeLabel')),
      codeInput
    );
  }

  let primaryBtn;
  if (isPasteMode) {
    primaryBtn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
        disabled: Boolean(isBusy),
        dataset: { testid: 'btn-complete-oauth' },
      },
      translatePanelKey(lang, 'oauthCompleteBtn')
    );
    primaryBtn.addEventListener('click', onCompleteOAuth);
  } else {
    primaryBtn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-btn mcp-btn-sm',
        disabled: Boolean(isBusy),
        dataset: { testid: 'btn-check-oauth-status' },
      },
      translatePanelKey(lang, 'oauthCheckStatusBtn')
    );
    primaryBtn.addEventListener('click', () => onCheckOAuthStatus(safeServerName));
  }

  const cancelBtn = el(
    'button',
    {
      type: 'button',
      className: 'mcp-btn mcp-btn-sm',
      dataset: { testid: 'btn-cancel-oauth' },
    },
    translatePanelKey(lang, 'cancel')
  );
  cancelBtn.addEventListener('click', onCancelOAuth);

  const card = el(
    'section',
    {
      className: 'mcp-card',
      dataset: { testid: 'oauth-flow-panel' },
    },
    el('strong', null, translatePanelKey(lang, 'oauthFlowTitle', safeServerName)),
    el('div', { className: 'mcp-subtitle' }, translatePanelKey(lang, isPasteMode ? 'oauthPasteHint' : 'oauthRemoteOpenHint')),
    authLinkRow,
    pasteField,
    el('div', { className: 'mcp-row-actions' }, primaryBtn, cancelBtn)
  );
  card.addEventListener('keydown', (e) => {
    if (isImeComposing(e)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancelOAuth();
    }
  });
  return card;
}

/**
 * Renders the rotated backups list card.
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Element}
 */
export function renderBackupsCardView({
  el,
  lang,
  backupsLoading,
  backupsError,
  backupsList,
  mutating,
  onRestoreBackup,
  onCloseBackups,
}) {
  const safeError = String(backupsError || '');
  const bodyNodes = backupsLoading
    ? [el('div', { className: 'mcp-empty' }, translatePanelKey(lang, 'backupsLoading'))]
    : safeError
      ? [el('div', { className: 'mcp-banner mcp-banner-error' }, safeError)]
      : backupsList.length === 0
        ? [el('div', { className: 'mcp-empty' }, translatePanelKey(lang, 'backupsEmpty'))]
        : backupsList.map((b) => {
            const kb = (Math.max(0, Number(b.sizeBytes) || 0) / 1024).toFixed(1);
            const meta = b.modifiedAt ? `${b.modifiedAt} · ${kb} KB` : `${kb} KB`;
            const restoreBtn = el(
              'button',
              {
                type: 'button',
                className: 'mcp-btn mcp-btn-sm',
                disabled: Boolean(mutating),
                'aria-busy': mutating ? 'true' : undefined,
                dataset: { testid: `btn-restore-backup-${b.fileName}` },
              },
              translatePanelKey(lang, 'restoreSelectedBackup')
            );
            restoreBtn.addEventListener('click', () => onRestoreBackup(b.fileName));
            return el(
              'div',
              { className: 'mcp-server-header', dataset: { testid: `backup-item-${b.fileName}` } },
              el(
                'div',
                null,
                el('span', { className: 'mcp-server-name' }, b.fileName),
                el('div', { className: 'mcp-subtitle' }, meta)
              ),
              restoreBtn
            );
          });

  const closeBtn = el(
    'button',
    {
      type: 'button',
      className: 'mcp-btn mcp-btn-sm',
      dataset: { testid: 'btn-close-backups' },
    },
    translatePanelKey(lang, 'closeBtn')
  );
  closeBtn.addEventListener('click', onCloseBackups);

  return el(
    'div',
    { className: 'mcp-card', dataset: { testid: 'backups-card' } },
    el('div', { className: 'mcp-server-header' }, el('strong', null, translatePanelKey(lang, 'backupsTitle')), closeBtn),
    bodyNodes
  );
}

/**
 * Renders the explicit Stdio execution confirmation gate banner.
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Element | null}
 */
export function renderStdioConfirmPanelView({
  el,
  lang,
  pendingStdioConfirm,
  mutating,
  onConfirmStdio,
  onCancelStdio,
}) {
  if (!pendingStdioConfirm) return null;
  const p = pendingStdioConfirm.preview || {};
  const envKeys = Array.isArray(p.envKeys) ? p.envKeys.filter(Boolean) : [];
  const warnings = Array.isArray(p.warnings) ? p.warnings.filter(Boolean) : [];

  const confirmBtn = el(
    'button',
    {
      type: 'button',
      className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
      disabled: Boolean(mutating),
      'aria-busy': mutating ? 'true' : undefined,
      dataset: { testid: 'btn-confirm-stdio' },
    },
    translatePanelKey(lang, 'confirmAndSave')
  );
  confirmBtn.addEventListener('click', onConfirmStdio);

  const cancelBtn = el(
    'button',
    {
      type: 'button',
      className: 'mcp-btn mcp-btn-sm',
      dataset: { testid: 'btn-cancel-stdio' },
    },
    translatePanelKey(lang, 'cancel')
  );
  cancelBtn.addEventListener('click', onCancelStdio);

  return el(
    'div',
    { className: 'mcp-banner mcp-banner-warn', dataset: { testid: 'stdio-confirm-panel' } },
    el('strong', null, translatePanelKey(lang, 'confirmStdioTitle', p.name)),
    el('div', { className: 'mcp-server-meta' }, `${p.command || ''} ${(p.args || []).join(' ')}`.trim()),
    envKeys.length > 0
      ? el('div', { className: 'mcp-server-meta', dataset: { testid: 'stdio-confirm-env-keys' } }, `env: ${envKeys.join(', ')}`)
      : null,
    warnings.length > 0
      ? el('div', { className: 'mcp-badge mcp-badge-warn', dataset: { testid: 'stdio-confirm-warnings' } }, warnings.join(' '))
      : null,
    el('div', { className: 'mcp-banner-actions' }, confirmBtn, cancelBtn)
  );
}

/**
 * Builds all top status, update, host update, malformed JSON, and action banner elements.
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Element[]}
 */
export function renderBannersView({
  el,
  lang,
  canUseUpdates,
  updateStatus,
  updateApplying,
  runtimeVersion,
  canOpenExternal,
  onOpenReleaseUrl,
  onApplyUpdate,
  snapshot,
  canRestoreBackup,
  mutating,
  onRestoreLastBackup,
  bannerState,
}) {
  const nodes = [];
  if (canUseUpdates && updateStatus?.supported && updateStatus?.updateAvailable) {
    const safeReleaseUrl =
      typeof updateStatus.releaseUrl === 'string' ? normalizeSafeHttpsUrl(`${updateStatus.releaseUrl}`) : null;
    const applyBtn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
        disabled: Boolean(updateApplying),
        dataset: { testid: 'btn-apply-update' },
      },
      translatePanelKey(lang, updateApplying ? 'updatingNow' : 'updateNow')
    );
    applyBtn.addEventListener('click', onApplyUpdate);

    let releaseLink = null;
    if (safeReleaseUrl) {
      releaseLink = el(
        'a',
        {
          target: '_blank',
          rel: 'noopener noreferrer',
          className: 'mcp-btn mcp-btn-sm mcp-btn-link',
          dataset: { testid: 'link-update-release' },
        },
        translatePanelKey(lang, 'updateViewRelease')
      );
      releaseLink.setAttribute('href', toSafeHttpsHref(safeReleaseUrl));
      releaseLink.addEventListener('click', (e) => {
        if (canOpenExternal) {
          e.preventDefault();
          onOpenReleaseUrl(safeReleaseUrl);
        }
      });
    }

    nodes.push(
      el(
        'div',
        { className: 'mcp-banner mcp-banner-info', role: 'status', dataset: { testid: 'update-available-banner' } },
        el(
          'div',
          null,
          translatePanelKey(lang, 'updateAvailableBanner', updateStatus.latestVersion, updateStatus.currentVersion || runtimeVersion)
        ),
        el('div', { className: 'mcp-banner-actions' }, applyBtn, releaseLink)
      )
    );
  }
  if (canUseUpdates && updateStatus?.supported && updateStatus?.pendingTrustApproval && !updateStatus?.updateAvailable) {
    nodes.push(
      el(
        'div',
        {
          className: 'mcp-banner mcp-banner-warn',
          role: 'status',
          dataset: { testid: 'pending-trust-banner' },
        },
        el('div', null, translatePanelKey(lang, 'pendingTrustApprovalBanner', updateStatus.latestVersion || ''))
      )
    );
  }
  const hostInfo = canUseUpdates && updateStatus?.supported ? updateStatus.host : null;
  if (hostInfo && (hostInfo.restartRequired || hostInfo.updateAvailable)) {
    const hostMsg = hostInfo.restartRequired
      ? translatePanelKey(lang, 'hostRestartRequiredBanner', hostInfo.stagedVersion || hostInfo.latestVersion || '')
      : translatePanelKey(lang, 'hostUpdateAvailableBanner', hostInfo.latestVersion || '', hostInfo.currentVersion || '');
    nodes.push(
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
    let restoreActions = null;
    if (canRestoreBackup) {
      const restoreBtn = el(
        'button',
        {
          type: 'button',
          className: 'mcp-btn mcp-btn-sm',
          disabled: Boolean(mutating),
          'aria-busy': mutating ? 'true' : undefined,
          dataset: { testid: 'btn-restore-backup' },
        },
        translatePanelKey(lang, 'restoreBackup')
      );
      restoreBtn.addEventListener('click', onRestoreLastBackup);
      restoreActions = el('div', { className: 'mcp-banner-actions' }, restoreBtn);
    }
    nodes.push(
      el(
        'div',
        { className: 'mcp-banner mcp-banner-error', role: 'alert', dataset: { testid: 'malformed-json-banner' } },
        el('strong', null, translatePanelKey(lang, 'brokenJsonTitle', loc)),
        el('div', null, err?.message || translatePanelKey(lang, 'brokenJsonFallback')),
        restoreActions
      )
    );
  }
  if (bannerState) {
    const actionBtns = bannerState.actions?.length
      ? bannerState.actions.map((a) => {
          const isBusyAction = Boolean(a.disableWhenMutating && mutating);
          const btn = el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-sm',
              disabled: isBusyAction,
              'aria-busy': isBusyAction ? 'true' : undefined,
              dataset: a.testid ? { testid: a.testid } : undefined,
            },
            a.labelKey ? translatePanelKeyArgs(lang, a.labelKey, a.labelArgs) : a.label
          );
          if (typeof a.onClick === 'function') {
            btn.addEventListener('click', a.onClick);
          }
          return btn;
        })
      : null;
    nodes.push(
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
          role: bannerState.kind === 'info' ? 'status' : 'alert',
          'aria-live': bannerState.kind === 'info' ? 'polite' : 'assertive',
          dataset: { testid: 'status-banner' },
        },
        el(
          'div',
          null,
          bannerState.messageKey
            ? translatePanelKeyArgs(lang, bannerState.messageKey, bannerState.messageArgs)
            : bannerState.message
        ),
        actionBtns ? el('div', { className: 'mcp-banner-actions' }, actionBtns) : null
      )
    );
  }
  return nodes;
}

/**
 * Renders the declarative Smart Paste card.
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Element}
 */
export function renderSmartPasteCardView({
  el,
  lang,
  pasteInputDraft,
  pastePreview,
  onInputDraft,
  onPreview,
  onHide,
  onLoadEntry,
  onLoadMcpRemote,
}) {
  const inputEl = el('textarea', {
    id: 'mcp-smart-paste-input',
    rows: '3',
    className: 'mcp-textarea',
    'aria-label': translatePanelKey(lang, 'smartPasteTitle'),
    spellcheck: 'false',
    value: pasteInputDraft,
    placeholder: translatePanelKey(lang, 'smartPastePlaceholder'),
    dataset: { testid: 'smart-paste-input' },
  });
  inputEl.addEventListener('input', (e) => onInputDraft(e.target.value));
  inputEl.addEventListener('keydown', (e) => {
    if (isImeComposing(e)) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      onPreview(inputEl.value || pasteInputDraft);
    }
  });

  const previewNodes = [];
  if (pastePreview) {
    if (pastePreview.errors?.length) {
      previewNodes.push(el('div', { className: 'mcp-banner mcp-banner-error' }, pastePreview.errors.join(' ')));
    }
    for (const entry of pastePreview.entries || []) {
      const loadBtn = el(
        'button',
        {
          type: 'button',
          className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
          dataset: { testid: 'btn-load-paste-entry' },
        },
        translatePanelKey(lang, 'loadIntoEditor')
      );
      loadBtn.addEventListener('click', () => onLoadEntry(entry));

      let remoteBtn = null;
      if (entry.mcpRemotePreview) {
        remoteBtn = el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
          },
          translatePanelKey(lang, 'useMcpRemoteTemplate')
        );
        remoteBtn.addEventListener('click', () => onLoadMcpRemote(entry));
      }

      previewNodes.push(
        el(
          'div',
          { className: 'mcp-card', dataset: { testid: 'paste-preview-entry' } },
          el(
            'div',
            { className: 'mcp-server-header' },
            el('span', { className: 'mcp-server-name' }, entry.name),
            el('span', { className: 'mcp-badge mcp-badge-muted' }, formatTransportBadge(entry.transport, lang))
          ),
          entry.warnings?.length ? el('div', { className: 'mcp-badge mcp-badge-warn' }, entry.warnings.join(' ')) : null,
          el('div', { className: 'mcp-row-actions' }, loadBtn, remoteBtn)
        )
      );
    }
  }

  const hideBtn = el(
    'button',
    { type: 'button', className: 'mcp-btn mcp-btn-sm' },
    translatePanelKey(lang, 'hideQuickPaste')
  );
  hideBtn.addEventListener('click', onHide);

  const previewBtn = el(
    'button',
    {
      type: 'button',
      className: 'mcp-btn mcp-btn-sm',
      dataset: { testid: 'btn-preview-paste' },
    },
    translatePanelKey(lang, 'previewPaste')
  );
  previewBtn.addEventListener('click', () => onPreview(inputEl.value || pasteInputDraft));

  return el(
    'section',
    { className: 'mcp-card', dataset: { testid: 'smart-paste-card' } },
    el(
      'div',
      { className: 'mcp-server-header' },
      el('label', { for: 'mcp-smart-paste-input' }, el('strong', null, translatePanelKey(lang, 'smartPasteTitle'))),
      hideBtn
    ),
    inputEl,
    el('div', { className: 'mcp-row-actions' }, previewBtn),
    previewNodes
  );
}

/**
 * Renders a reusable key-value secret/header editor fieldset from immutable entry snapshots.
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Element}
 */
export function renderKvEditorView({
  el,
  lang,
  label,
  entries,
  onChangeKey,
  onChangeValue,
  onRemoveRow,
  onAddRow,
}) {
  const container = el(
    'fieldset',
    { className: 'mcp-field mcp-kv-group' },
    el('legend', { className: 'mcp-kv-legend' }, label)
  );
  const keyPlaceholder = translatePanelKey(lang, 'kvKeyPlaceholder');
  const valPlaceholder = translatePanelKey(lang, 'kvValuePlaceholder');
  const removeLabel = translatePanelKey(lang, 'remove');

  entries.forEach(([rowId, rowKey, rowValue], idx) => {
    const keyInput = el('input', {
      type: 'text',
      className: 'mcp-input',
      placeholder: keyPlaceholder,
      'aria-label': `${label} ${keyPlaceholder} ${idx + 1}`,
      spellcheck: 'false',
      value: rowKey,
      dataset: { kvKeyInput: 'true', kvRowIdx: String(idx) },
    });
    keyInput.addEventListener('input', (e) => onChangeKey(rowId, e.target.value));

    const valInput = el('input', {
      type: 'password',
      className: 'mcp-input',
      autocomplete: 'off',
      placeholder: valPlaceholder,
      'aria-label': `${label} ${valPlaceholder} ${idx + 1}`,
      value: rowValue,
      dataset: { secretInput: 'true' },
    });
    valInput.addEventListener('input', (e) => onChangeValue(rowId, e.target.value));

    const removeBtn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-btn mcp-btn-danger mcp-btn-sm',
        'aria-label': `${removeLabel} ${label} ${idx + 1}`,
      },
      removeLabel
    );
    removeBtn.addEventListener('click', () => onRemoveRow(rowId));

    container.appendChild(el('div', { className: 'mcp-kv-row' }, keyInput, valInput, removeBtn));
  });

  const addBtn = el(
    'button',
    { type: 'button', className: 'mcp-btn mcp-btn-sm', dataset: { testid: 'btn-add-kv-row' } },
    translatePanelKey(lang, 'addKvItem', label)
  );
  addBtn.addEventListener('click', onAddRow);
  container.appendChild(addBtn);
  return container;
}

/**
 * Renders the Global Server add/edit card.
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Element | null}
 */
export function renderEditorCardView({
  el,
  lang,
  mode,
  originalName,
  name,
  transport,
  command,
  argsText,
  url,
  kvEntries,
  mutating,
  stdioConfirmNode,
  onNameInput,
  onTransportChange,
  onCommandInput,
  onArgsInput,
  onUrlInput,
  onKvChangeKey,
  onKvChangeValue,
  onKvRemoveRow,
  onKvAddRow,
  onSave,
  onCancel,
}) {
  if (!mode) return null;
  const isStdio = transport === TRANSPORT_KINDS.STDIO;

  const nameInput = el('input', {
    id: 'mcp-server-name-input',
    type: 'text',
    className: 'mcp-input',
    spellcheck: 'false',
    value: String(name || ''),
    dataset: { testid: 'input-server-name' },
  });
  nameInput.addEventListener('input', (e) => onNameInput(e.target.value));

  const transportSelect = el(
    'select',
    {
      id: 'mcp-transport-select',
      className: 'mcp-select',
      value: transport,
      dataset: { testid: 'select-transport' },
    },
    el('option', { value: TRANSPORT_KINDS.STREAMABLE_HTTP, selected: !isStdio }, translatePanelKey(lang, 'transportHttpOption')),
    el('option', { value: TRANSPORT_KINDS.STDIO, selected: isStdio }, translatePanelKey(lang, 'transportStdioOption'))
  );
  transportSelect.addEventListener('change', (e) => onTransportChange(e.target.value));

  let transportFields;
  if (isStdio) {
    const cmdInput = el('input', {
      id: 'mcp-stdio-command-input',
      type: 'text',
      className: 'mcp-input',
      spellcheck: 'false',
      value: String(command || ''),
      placeholder: 'node / npx / uvx',
      dataset: { testid: 'input-stdio-command' },
    });
    cmdInput.addEventListener('input', (e) => onCommandInput(e.target.value));

    const argsInput = el('textarea', {
      id: 'mcp-stdio-args-input',
      rows: '3',
      className: 'mcp-textarea',
      spellcheck: 'false',
      value: String(argsText || ''),
      dataset: { testid: 'input-stdio-args' },
    });
    argsInput.addEventListener('input', (e) => onArgsInput(e.target.value));

    transportFields = [
      el(
        'div',
        { className: 'mcp-field' },
        el('label', { for: 'mcp-stdio-command-input' }, translatePanelKey(lang, 'commandLabel')),
        cmdInput
      ),
      el(
        'div',
        { className: 'mcp-field' },
        el('label', { for: 'mcp-stdio-args-input' }, translatePanelKey(lang, 'argsLabel')),
        argsInput
      ),
      renderKvEditorView({
        el,
        lang,
        label: translatePanelKey(lang, 'envVarLabel'),
        entries: kvEntries,
        onChangeKey: onKvChangeKey,
        onChangeValue: onKvChangeValue,
        onRemoveRow: onKvRemoveRow,
        onAddRow: onKvAddRow,
      }),
    ];
  } else {
    const urlInput = el('input', {
      id: 'mcp-http-url-input',
      type: 'text',
      className: 'mcp-input',
      spellcheck: 'false',
      value: String(url || ''),
      placeholder: 'https://example.com/mcp',
      dataset: { testid: 'input-http-url' },
    });
    urlInput.addEventListener('input', (e) => onUrlInput(e.target.value));

    transportFields = [
      el(
        'div',
        { className: 'mcp-field' },
        el('label', { for: 'mcp-http-url-input' }, translatePanelKey(lang, 'endpointUrlLabel')),
        urlInput
      ),
      renderKvEditorView({
        el,
        lang,
        label: translatePanelKey(lang, 'httpHeaderLabel'),
        entries: kvEntries,
        onChangeKey: onKvChangeKey,
        onChangeValue: onKvChangeValue,
        onRemoveRow: onKvRemoveRow,
        onAddRow: onKvAddRow,
      }),
    ];
  }

  const saveBtn = el(
    'button',
    {
      type: 'button',
      className: 'mcp-btn mcp-btn-primary',
      disabled: Boolean(mutating),
      'aria-busy': mutating ? 'true' : undefined,
      dataset: { testid: 'btn-save-server' },
    },
    translatePanelKey(lang, 'save')
  );
  saveBtn.addEventListener('click', onSave);

  const cancelBtn = el(
    'button',
    {
      type: 'button',
      className: 'mcp-btn',
      dataset: { testid: 'btn-cancel-editor' },
    },
    translatePanelKey(lang, 'cancel')
  );
  cancelBtn.addEventListener('click', onCancel);

  const card = el(
    'section',
    {
      className: 'mcp-card',
      dataset: { testid: 'server-editor-card' },
    },
    el(
      'strong',
      null,
      mode === 'edit'
        ? translatePanelKey(lang, 'editServerTitle', originalName)
        : translatePanelKey(lang, 'addGlobalServerTitle')
    ),
    el(
      'div',
      { className: 'mcp-field' },
      el('label', { for: 'mcp-server-name-input' }, translatePanelKey(lang, 'serverNameLabel')),
      nameInput
    ),
    el(
      'div',
      { className: 'mcp-field' },
      el('label', { for: 'mcp-transport-select' }, translatePanelKey(lang, 'transportLabel')),
      transportSelect
    ),
    transportFields,
    stdioConfirmNode,
    el('div', { className: 'mcp-row-actions' }, saveBtn, cancelBtn)
  );
  card.addEventListener('keydown', (e) => {
    if (isImeComposing(e)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  });
  return card;
}

/**
 * Renders the Remote Host Bridge disconnected notice (either inline banner or full card).
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Element}
 */
export function renderRemoteBridgeDisconnectedView({
  el,
  lang,
  card = false,
  canOpenBridgeDialog,
  onOpenHostBridgeDialog,
  onRetry,
}) {
  let openBridgeBtn = null;
  if (canOpenBridgeDialog) {
    openBridgeBtn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
        dataset: { testid: 'btn-open-host-bridge' },
      },
      translatePanelKey(lang, 'openHostBridgeSettings')
    );
    openBridgeBtn.addEventListener('click', onOpenHostBridgeDialog);
  }

  if (card) {
    const retryBtn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-btn mcp-btn-sm',
        dataset: { testid: 'btn-retry-remote-bridge' },
      },
      translatePanelKey(lang, 'refresh')
    );
    retryBtn.addEventListener('click', onRetry);

    return el(
      'section',
      { className: 'mcp-card', dataset: { testid: 'remote-bridge-disconnected-notice' } },
      el('strong', null, translatePanelKey(lang, 'remoteBridgeDisconnectedTitle')),
      el('div', { className: 'mcp-subtitle' }, translatePanelKey(lang, 'remoteBridgeDisconnectedNotice')),
      el('div', { className: 'mcp-row-actions' }, openBridgeBtn, retryBtn)
    );
  }
  return el(
    'div',
    { className: 'mcp-banner mcp-banner-info', dataset: { testid: 'remote-bridge-disconnected-notice' } },
    el('span', null, translatePanelKey(lang, 'remoteBridgeDisconnectedNotice')),
    openBridgeBtn
  );
}

/**
 * Renders the Remote Web Desktop-recovery-required card for corrupt Desktop configs.
 *
 * @param {{ el: Function, lang: 'ko' | 'en', onRetry: () => void }} ctx
 * @returns {Element}
 */
export function renderConfigCorruptDesktopRecoveryView({ el, lang, onRetry }) {
  const retryBtn = el(
    'button',
    {
      type: 'button',
      className: 'mcp-btn mcp-btn-sm',
      dataset: { testid: 'btn-retry-corrupt-config' },
    },
    translatePanelKey(lang, 'refresh')
  );
  retryBtn.addEventListener('click', onRetry);

  return el(
    'section',
    { className: 'mcp-card', dataset: { testid: 'config-corrupt-desktop-recovery-notice' } },
    el('strong', null, translatePanelKey(lang, 'configCorruptDesktopRecoveryTitle')),
    el('div', { className: 'mcp-subtitle' }, translatePanelKey(lang, 'configCorruptDesktopRecoveryBody')),
    el('div', { className: 'mcp-row-actions' }, retryBtn)
  );
}

function formatTransportBadge(tr, lang) {
  if (tr === TRANSPORT_KINDS.STREAMABLE_HTTP) return 'HTTP';
  if (tr === TRANSPORT_KINDS.STDIO) return 'Stdio';
  if (tr === TRANSPORT_KINDS.LEGACY_SSE) return translatePanelKey(lang, 'transportLegacySse');
  return translatePanelKey(lang, 'transportUnknown');
}

/**
 * Renders the Global + Plugin MCP Servers list sections.
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Element[]}
 */
export function renderServerListsView({
  el,
  lang,
  snapshot,
  oauthSupported,
  canDisconnectOAuth,
  serverRefreshSupported,
  authBusyServer,
  refreshBusyServer,
  mutating,
  onStartOAuth,
  onRefreshServer,
  onDisconnectOAuth,
  onToggleDisabled,
  onEditServer,
  onDeleteServer,
  onClonePlugin,
}) {
  const globalServers = snapshot?.globalConfig?.servers || [];
  const globalTitleNode = el('h2', { className: 'mcp-section-title' }, translatePanelKey(lang, 'globalServersTitle', globalServers.length));
  const globalList = el('div', { className: 'mcp-server-list' });
  for (const s of globalServers) {
    const stView = resolveRuntimeStatusPresentationForLang(s, lang);
    const isAuthBusy = authBusyServer === s.name;
    const isRefreshBusy = refreshBusyServer === s.name;

    let authBtn = null;
    if (oauthSupported && stView.needsAuth) {
      authBtn = el(
        'button',
        {
          type: 'button',
          className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
          disabled: Boolean(authBusyServer),
          dataset: { testid: `btn-auth-${s.name}` },
        },
        translatePanelKey(lang, isAuthBusy ? 'authenticating' : 'authenticate')
      );
      authBtn.addEventListener('click', () => onStartOAuth(s));
    }

    let refreshBtn = null;
    if (serverRefreshSupported && !s.disabled) {
      const refreshServerName = `${s.name}`;
      const refreshLabel = translatePanelKey(lang, isRefreshBusy ? 'refreshingServer' : 'refreshServer');
      const refreshTitle = isRefreshBusy
        ? `${refreshLabel} (${refreshServerName})`
        : translatePanelKey(lang, 'refreshServerTitle', refreshServerName);
      refreshBtn = el(
        'button',
        {
          type: 'button',
          className: 'mcp-btn mcp-btn-sm',
          disabled: Boolean(refreshBusyServer || mutating),
          title: refreshTitle,
          'aria-label': refreshTitle,
          'aria-busy': isRefreshBusy ? 'true' : undefined,
          dataset: { testid: `btn-refresh-${refreshServerName}` },
        },
        refreshLabel
      );
      refreshBtn.addEventListener('click', () => onRefreshServer(s));
    }

    let logoutBtn = null;
    if (oauthSupported && stView.isAuthenticated && canDisconnectOAuth) {
      logoutBtn = el(
        'button',
        {
          type: 'button',
          className: 'mcp-btn mcp-btn-sm',
          disabled: Boolean(authBusyServer),
          dataset: { testid: `btn-logout-${s.name}` },
        },
        translatePanelKey(lang, 'signOut')
      );
      logoutBtn.addEventListener('click', () => onDisconnectOAuth(s));
    }

    const toggleBtn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-btn mcp-btn-sm',
        disabled: Boolean(mutating),
        'aria-busy': mutating ? 'true' : undefined,
        dataset: { testid: `btn-toggle-${s.name}` },
      },
      translatePanelKey(lang, s.disabled ? 'enable' : 'disable')
    );
    toggleBtn.addEventListener('click', () => onToggleDisabled(s));

    const editBtn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-btn mcp-btn-sm',
        dataset: { testid: `btn-edit-${s.name}` },
      },
      translatePanelKey(lang, 'edit')
    );
    editBtn.addEventListener('click', () => onEditServer(s));

    const deleteBtn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-btn mcp-btn-danger mcp-btn-sm',
        disabled: Boolean(mutating),
        'aria-busy': mutating ? 'true' : undefined,
        dataset: { testid: `btn-delete-${s.name}` },
      },
      translatePanelKey(lang, 'delete')
    );
    deleteBtn.addEventListener('click', () => onDeleteServer(s));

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
              el('span', { className: 'mcp-badge mcp-badge-muted' }, formatTransportBadge(s.transport, lang))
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
        el('div', { className: 'mcp-row-actions mcp-server-row-actions' }, authBtn, refreshBtn, logoutBtn, toggleBtn, editBtn, deleteBtn)
      )
    );
  }
  if (globalServers.length === 0) {
    globalList.appendChild(el('div', { className: 'mcp-empty-row' }, translatePanelKey(lang, 'noGlobalServers')));
  }

  const pluginServers = snapshot?.pluginServers || [];
  let pluginTitleNode = null;
  let pluginList = null;
  if (pluginServers.length > 0) {
    pluginTitleNode = el('h2', { className: 'mcp-section-title' }, translatePanelKey(lang, 'pluginServersTitle', pluginServers.length));
    pluginList = el('div', { className: 'mcp-server-list' });
    for (const ps of pluginServers) {
      const collision = (snapshot.collisions?.pluginCollisions || []).find(
        (c) => (c.pluginId && ps.pluginId ? c.pluginId === ps.pluginId : c.pluginDir === ps.pluginDir) && c.serverName === ps.name
      );
      const safePluginKey = String(ps.pluginId || ps.pluginDir).replace(/[^a-zA-Z0-9_-]/g, '-');
      const cloneBtn = el(
        'button',
        {
          type: 'button',
          className: 'mcp-btn mcp-btn-sm',
          disabled: Boolean(mutating),
          'aria-busy': mutating ? 'true' : undefined,
          dataset: { testid: `btn-clone-${safePluginKey}-${ps.name}` },
        },
        translatePanelKey(lang, 'cloneToGlobal')
      );
      cloneBtn.addEventListener('click', () => onClonePlugin(ps));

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
                el('span', { className: 'mcp-badge mcp-badge-muted' }, translatePanelKey(lang, 'pluginBadge', ps.pluginName, ps.pluginDisabled)),
                collision ? el('span', { className: 'mcp-badge mcp-badge-warn' }, translatePanelKey(lang, 'collidesWithGlobal', collision.globalName)) : null
              )
            ),
            el('div', { className: 'mcp-server-meta' }, ps.spec?.url || ps.spec?.serverUrl || ps.spec?.command || '')
          ),
          el('div', { className: 'mcp-row-actions mcp-server-row-actions' }, cloneBtn)
        )
      );
    }
  }

  return [globalTitleNode, globalList, pluginTitleNode, pluginList].filter(Boolean);
}

/**
 * Renders the Raw JSON editor card.
 *
 * @param {Record<string, unknown>} ctx
 * @returns {Element}
 */
export function renderRawEditorCardView({
  el,
  lang,
  displayPath,
  rawDraft,
  mutating,
  stdioConfirmNode,
  onInputRaw,
  onSaveRaw,
}) {
  const ta = el('textarea', {
    id: 'mcp-raw-json-textarea',
    className: 'mcp-textarea mcp-mono',
    'aria-label': translatePanelKey(lang, 'rawJsonLabel'),
    spellcheck: 'false',
    value: rawDraft,
    dataset: { testid: 'raw-json-textarea' },
  });
  ta.addEventListener('input', (e) => onInputRaw(e.target.value));

  const saveBtn = el(
    'button',
    {
      type: 'button',
      className: 'mcp-btn mcp-btn-primary',
      disabled: Boolean(mutating),
      'aria-busy': mutating ? 'true' : undefined,
      dataset: { testid: 'btn-save-raw' },
    },
    translatePanelKey(lang, 'validateAndSaveRaw')
  );
  saveBtn.addEventListener('click', onSaveRaw);

  return el(
    'section',
    { className: 'mcp-card' },
    el('strong', null, displayPath || '~/.gemini/config/mcp_config.json'),
    ta,
    stdioConfirmNode,
    el('div', { className: 'mcp-row-actions' }, saveBtn)
  );
}
