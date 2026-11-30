import test from 'node:test';
import assert from 'node:assert/strict';

import { createNativeMcpPanel } from '../../src/adapters/antigravity/renderer/native-mcp-panel.mjs';

function flushAsync(ticks = 6) {
  let p = Promise.resolve();
  for (let i = 0; i < ticks; i += 1) {
    p = p.then(() => new Promise((r) => setImmediate(r)));
  }
  return p;
}

class FakeElement {
  constructor(tag, { useClassList = true } = {}) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attrs = new Map();
    this.listeners = new Map();
    this.style = {};
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this._textContent = '';
    this.className = '';
    this.files = [];
    this.clickCount = 0;
    if (useClassList) {
      this.classList = {
        toggle: (token, force) => {
          const parts = String(this.className || '')
            .split(/\s+/)
            .filter(Boolean);
          const has = parts.includes(token);
          const enable = force === undefined ? !has : Boolean(force);
          if (enable && !has) parts.push(token);
          else if (!enable && has) parts.splice(parts.indexOf(token), 1);
          this.className = parts.join(' ');
          return enable;
        },
        contains: (token) => String(this.className || '').split(/\s+/).includes(token),
      };
    }
  }

  get firstChild() {
    return this.children[0] || null;
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this.children.map((c) => c.textContent || '').join('');
  }

  set textContent(val) {
    this.children = [];
    this._textContent = String(val ?? '');
  }

  appendChild(child) {
    if (!child) return child;
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  setAttribute(k, v) {
    this.attrs.set(k, String(v));
  }

  getAttribute(k) {
    return this.attrs.has(k) ? this.attrs.get(k) : null;
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }

  dispatch(type, event = {}) {
    const ev = {
      type,
      target: this,
      preventDefault() {},
      stopPropagation() {},
      ...event,
    };
    const list = this.listeners.get(type) || [];
    for (const fn of list.slice()) {
      fn(ev);
    }
    return ev;
  }

  click() {
    this.clickCount += 1;
    this.dispatch('click', {});
  }
}

function createFakeDoc({ useClassList = true, useCreateTextNode = true, win = null } = {}) {
  const doc = {
    defaultView: win,
    body: new FakeElement('body', { useClassList }),
    createElement(tag) {
      return new FakeElement(tag, { useClassList });
    },
  };
  if (useCreateTextNode) {
    doc.createTextNode = (text) => {
      const node = new FakeElement('#text', { useClassList });
      node._textContent = String(text);
      return node;
    };
  }
  return doc;
}

function walkNodes(root, out = []) {
  if (!root) return out;
  out.push(root);
  for (const child of root.children || []) {
    walkNodes(child, out);
  }
  return out;
}

function byTestId(root, id) {
  return walkNodes(root).find((n) => n.getAttribute && n.getAttribute('data-testid') === id) || null;
}

function allByTestId(root, id) {
  return walkNodes(root).filter((n) => n.getAttribute && n.getAttribute('data-testid') === id);
}

function byText(root, tag, needle) {
  return (
    walkNodes(root).find(
      (n) => n.tagName === tag.toUpperCase() && String(n.textContent || '').includes(needle)
    ) || null
  );
}

function makeSnapshot(overrides = {}) {
  return {
    ok: true,
    globalConfig: {
      exists: true,
      sha256: 'sha-v1',
      displayPath: '~/.gemini/config/mcp_config.json',
      rawText: '{"mcpServers":{"srv1":{"url":"https://a.example/mcp"}}}\n',
      malformed: false,
      servers: [
        {
          name: 'srv1',
          transport: 'streamable_http',
          disabled: false,
          spec: { url: 'https://a.example/mcp', headers: { Authorization: '••••••••' } },
          runtime: { status: 'MCP_SERVER_STATUS_READY', toolCount: 3, error: null },
        },
        {
          name: 'srv2',
          transport: 'stdio',
          disabled: true,
          spec: { command: 'node', args: ['s.js'], env: { API_KEY: '••••••••' } },
          runtime: { status: 'MCP_SERVER_STATUS_ERROR', toolCount: 0, error: 'boom' },
        },
        {
          name: 'srv3',
          transport: 'custom_tr',
          disabled: false,
          spec: { serverUrl: 'https://sse.example/sse' },
          runtime: { status: 'CUSTOM_STATE', toolCount: 0, error: null },
        },
      ],
      ...(overrides.globalConfig || {}),
    },
    pluginServers: overrides.pluginServers ?? [
      {
        pluginId: 'plug/one',
        pluginName: 'PlugOne',
        pluginDir: '/p/one',
        pluginDisabled: false,
        name: 'srv1',
        spec: { command: 'npx', args: ['-y', 'plug-mcp'] },
      },
    ],
    collisions: overrides.collisions ?? {
      pluginCollisions: [{ pluginDir: '/p/one', serverName: 'srv1', globalName: 'srv1' }],
    },
    legacyImport: overrides.legacyImport ?? {
      exists: true,
      displayPath: '~/.antigravity/mcp_config.json',
      servers: [{ name: 'legacy1', spec: { command: 'python', args: ['a.py'] } }],
    },
  };
}

test('NMCP-TC-043 (Native Panel Unit): covers full CRUD, Stdio confirm gates, CAS conflicts, Smart Paste, Raw JSON, Backup Restore, Plugin Clone, Legacy Import, Lang Switch, IME/Esc, and fallback DOM paths', async () => {
  assert.throws(() => createNativeMcpPanel({ runtime: {}, service: null, doc: null }), /ERR_MISSING_MCP_MANAGER_SERVICE/);

  let savedLang = 'en';
  const toasts = [];
  const langChanges = [];
  const snapshotCallbacks = [];
  let storeMode = 'host-bridge';

  const runtime = {
    readSavedLang: () => savedLang,
    writeSavedLang: (l) => {
      savedLang = l;
    },
    getConfigStoreMode: () => storeMode,
    getSurface: () => 'desktop',
    hasRemoteHostBridge: () => true,
    showToast: (t) => toasts.push(t),
  };

  let snapshotQueue = [makeSnapshot()];
  let upsertQueue = [];
  let cloneQueue = [];
  let legacyQueue = [];
  let rawQueue = [];
  let toggleQueue = [];
  let deleteQueue = [];
  let restoreQueue = [];
  let previewImpl = () => ({
    errors: ['bad snippet'],
    entries: [
      {
        name: 'pasted-srv',
        transport: 'streamable_http',
        spec: { url: 'https://pasted.example/mcp' },
        warnings: ['check headers'],
        mcpRemotePreview: { command: 'npx', args: ['-y', 'mcp-remote', 'https://pasted.example/mcp'] },
      },
    ],
  });

  const service = {
    configStore: { restoreLastBackup: async () => ({ ok: true }) },
    getSnapshot: async () => {
      const next = snapshotQueue.length > 1 ? snapshotQueue.shift() : snapshotQueue[0];
      if (typeof next === 'function') return next();
      return next;
    },
    upsertServer: async () => (upsertQueue.length ? upsertQueue.shift() : { ok: true }),
    clonePluginServer: async () => (cloneQueue.length ? cloneQueue.shift() : { ok: true }),
    importLegacyServer: async () => (legacyQueue.length ? legacyQueue.shift() : { ok: true }),
    saveRawJson: async () => (rawQueue.length ? rawQueue.shift() : { ok: true }),
    toggleServerDisabled: async () => (toggleQueue.length ? toggleQueue.shift() : { ok: true }),
    deleteServer: async () => (deleteQueue.length ? deleteQueue.shift() : { ok: true }),
    restoreBackup: async () => (restoreQueue.length ? restoreQueue.shift() : { ok: true }),
    previewSmartPaste: (txt) => previewImpl(txt),
  };

  // Use fallback FakeDOM (no classList, no createTextNode) to hit lines 289-310
  const doc = createFakeDoc({ useClassList: false, useCreateTextNode: false });
  const panel = createNativeMcpPanel({
    runtime,
    service,
    surface: 'settings',
    inline: true,
    showLangSwitch: true,
    onLangChange: (l) => langChanges.push(l),
    onSnapshotChange: (s) => {
      snapshotCallbacks.push(s);
      throw new Error('ignore callback error');
    },
    doc,
  });
  await flushAsync();
  assert.equal(snapshotCallbacks.length, 1);

  // 1. Language switch EN <-> KO + Refresh button toast
  const btnKo = walkNodes(panel.element).find((n) => n.getAttribute('data-agy-mcp-lang-btn') === 'ko');
  const btnEn = walkNodes(panel.element).find((n) => n.getAttribute('data-agy-mcp-lang-btn') === 'en');
  btnKo.click();
  btnEn.click();
  assert.deepEqual(langChanges, ['ko', 'en']);

  byTestId(panel.element, 'btn-refresh').click();
  await flushAsync();
  assert.ok(toasts.length >= 1);

  // 2. Create HTTP server with headers KV rows (add, input, remove, save -> conflict -> reload -> error -> throw -> ok)
  byTestId(panel.element, 'btn-add-server').click();
  const nameInput = byTestId(panel.element, 'input-server-name');
  nameInput.value = 'new-http';
  nameInput.dispatch('input');
  const urlInput = byTestId(panel.element, 'input-http-url');
  urlInput.value = 'https://new.example/mcp';
  urlInput.dispatch('input');

  // Add 2 KV header rows, edit first, remove second
  byText(panel.element, 'button', '+ Add HTTP Header').click();
  byText(panel.element, 'button', '+ Add HTTP Header').click();
  const kvInputs = walkNodes(panel.element).filter((n) => n.tagName === 'INPUT' && n.className === 'mcp-input');
  const keyIn = kvInputs.find((n) => n.getAttribute('placeholder') === 'KEY');
  const valIn = kvInputs.find((n) => n.getAttribute('data-secret-input') === 'true');
  keyIn.value = 'X-Token';
  keyIn.dispatch('input');
  valIn.value = 'secret-val';
  valIn.dispatch('input');
  byText(panel.element, 'button', 'Remove').click();

  // Conflict -> click reload latest
  upsertQueue.push({ ok: false, code: 'CONFLICT' });
  byTestId(panel.element, 'btn-save-server').click();
  await flushAsync();
  const reloadBtn = byTestId(panel.element, 'btn-reload-latest');
  assert.ok(reloadBtn);
  reloadBtn.click();
  await flushAsync();

  // Error & thrown error on upsert
  upsertQueue.push({ ok: false, errors: ['bad url'] });
  byTestId(panel.element, 'btn-save-server').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('bad url'));

  // Switch transport to stdio, fill command/args/env, test Stdio confirm cancel & confirm
  const trSelect = byTestId(panel.element, 'select-transport');
  trSelect.value = 'stdio';
  trSelect.dispatch('change');
  const cmdInput = byTestId(panel.element, 'input-stdio-command');
  cmdInput.value = 'npx';
  cmdInput.dispatch('input');
  const argsInput = byTestId(panel.element, 'input-stdio-args');
  argsInput.value = '-y\nmcp-tool';
  argsInput.dispatch('input');
  byText(panel.element, 'button', '+ Add Environment Variable').click();
  const envKey = walkNodes(panel.element).find((n) => n.getAttribute('placeholder') === 'KEY');
  const envVal = walkNodes(panel.element).find((n) => n.getAttribute('data-secret-input') === 'true');
  envKey.value = 'ENV_A';
  envKey.dispatch('input');
  envVal.value = '1';
  envVal.dispatch('input');

  upsertQueue.push({ ok: false, code: 'CONFIRMATION_REQUIRED' });
  byTestId(panel.element, 'btn-save-server').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'stdio-confirm-panel'));
  byTestId(panel.element, 'btn-cancel-stdio').click();
  assert.equal(byTestId(panel.element, 'stdio-confirm-panel'), null);

  upsertQueue.push({ ok: false, code: 'CONFIRMATION_REQUIRED' }, { ok: true });
  byTestId(panel.element, 'btn-save-server').click();
  await flushAsync();
  byTestId(panel.element, 'btn-confirm-stdio').click();
  await flushAsync();
  assert.equal(byTestId(panel.element, 'server-editor-card'), null);

  // 3. Edit existing servers (HTTP + Stdio), test IME Esc ignored, real Esc closes, Cancel button closes
  byTestId(panel.element, 'btn-edit-srv2').click();
  const editorCard = byTestId(panel.element, 'server-editor-card');
  assert.ok(editorCard);
  editorCard.dispatch('keydown', { key: 'Escape', isComposing: true });
  assert.ok(byTestId(panel.element, 'server-editor-card'));
  editorCard.dispatch('keydown', { key: 'Escape', keyCode: 229 });
  assert.ok(byTestId(panel.element, 'server-editor-card'));
  editorCard.dispatch('keydown', { key: 'Escape' });
  assert.equal(byTestId(panel.element, 'server-editor-card'), null);

  byTestId(panel.element, 'btn-edit-srv1').click();
  byTestId(panel.element, 'btn-cancel-editor').click();
  assert.equal(byTestId(panel.element, 'server-editor-card'), null);

  // 4. Toggle & Delete server (CONFLICT, !ok, ok)
  toggleQueue.push({ ok: false, code: 'CONFLICT' }, { ok: false, errors: ['toggle err'] }, { ok: true });
  byTestId(panel.element, 'btn-toggle-srv1').click();
  await flushAsync();
  byTestId(panel.element, 'btn-toggle-srv1').click();
  await flushAsync();
  byTestId(panel.element, 'btn-toggle-srv1').click();
  await flushAsync();

  deleteQueue.push({ ok: false, code: 'CONFLICT' }, { ok: false, errors: ['del err'] }, { ok: true });
  byTestId(panel.element, 'btn-delete-srv1').click();
  await flushAsync();
  byTestId(panel.element, 'btn-delete-srv1').click();
  await flushAsync();
  byTestId(panel.element, 'btn-delete-srv1').click();
  await flushAsync();

  // 5. Plugin clone (CONFIRMATION_REQUIRED -> confirm, CONFLICT, !ok)
  cloneQueue.push({ ok: false, code: 'CONFIRMATION_REQUIRED' }, { ok: true }, { ok: false, code: 'CONFLICT' }, { ok: false, errors: ['clone err'] });
  byTestId(panel.element, 'btn-clone-plug-one-srv1').click();
  await flushAsync();
  byTestId(panel.element, 'btn-confirm-stdio').click();
  await flushAsync();
  byTestId(panel.element, 'btn-clone-plug-one-srv1').click();
  await flushAsync();
  byTestId(panel.element, 'btn-clone-plug-one-srv1').click();
  await flushAsync();

  // 6. Legacy import (CONFIRMATION_REQUIRED -> confirm, CONFLICT, !ok, dismiss)
  legacyQueue.push({ ok: false, code: 'CONFIRMATION_REQUIRED' }, { ok: true }, { ok: false, code: 'CONFLICT' }, { ok: false, errors: ['imp err'] });
  byTestId(panel.element, 'btn-import-legacy-legacy1').click();
  await flushAsync();
  byTestId(panel.element, 'btn-confirm-stdio').click();
  await flushAsync();
  byTestId(panel.element, 'btn-import-legacy-legacy1').click();
  await flushAsync();
  byTestId(panel.element, 'btn-import-legacy-legacy1').click();
  await flushAsync();
  byText(panel.element, 'button', 'Dismiss').click();
  assert.equal(byTestId(panel.element, 'legacy-import-banner'), null);

  // 7. Smart Paste (open, input, IME Ctrl+Enter ignored, Ctrl+Enter preview, load entry, mcp-remote template, hide)
  byTestId(panel.element, 'btn-toggle-smart-paste').click();
  const pasteIn = byTestId(panel.element, 'smart-paste-input');
  pasteIn.value = 'https://pasted.example/mcp';
  pasteIn.dispatch('input');
  pasteIn.dispatch('keydown', { key: 'Enter', ctrlKey: true, isComposing: true });
  pasteIn.dispatch('keydown', { key: 'Enter', ctrlKey: true });
  assert.equal(allByTestId(panel.element, 'paste-preview-entry').length, 1);
  byTestId(panel.element, 'btn-load-paste-entry').click();
  assert.ok(byTestId(panel.element, 'server-editor-card'));
  byTestId(panel.element, 'btn-cancel-editor').click();

  byTestId(panel.element, 'btn-preview-paste').click();
  byText(panel.element, 'button', 'mcp-remote').click();
  assert.ok(byTestId(panel.element, 'server-editor-card'));
  byTestId(panel.element, 'btn-cancel-editor').click();
  byText(panel.element, 'button', 'Hide').click();

  // 8. Raw JSON tab (edit, CONFIRMATION_REQUIRED -> confirm, CONFLICT, !ok, switch back to servers)
  byTestId(panel.element, 'tab-raw').click();
  await flushAsync();
  const rawTa = byTestId(panel.element, 'raw-json-textarea');
  rawTa.value = '{"mcpServers":{}}\n';
  rawTa.dispatch('input');
  rawQueue.push({ ok: false, code: 'CONFIRMATION_REQUIRED' }, { ok: true }, { ok: false, code: 'CONFLICT' }, { ok: false, errors: ['bad json'] });
  byTestId(panel.element, 'btn-save-raw').click();
  await flushAsync();
  byTestId(panel.element, 'btn-confirm-stdio').click();
  await flushAsync();
  byTestId(panel.element, 'btn-save-raw').click();
  await flushAsync();
  byTestId(panel.element, 'btn-save-raw').click();
  await flushAsync();
  byTestId(panel.element, 'tab-servers').click();

  // 9. Malformed JSON banner & backup restore (CONFLICT, !ok, ok)
  snapshotQueue = [
    makeSnapshot({
      globalConfig: {
        malformed: true,
        parseError: { line: 3, column: 7, message: 'Unexpected token' },
        servers: [],
      },
      pluginServers: [],
      legacyImport: { exists: false, servers: [] },
    }),
  ];
  await panel.refresh();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'malformed-json-banner'));
  restoreQueue.push({ ok: false, code: 'CONFLICT' }, { ok: false, errors: ['restore err'] }, { ok: true });
  byTestId(panel.element, 'btn-restore-backup').click();
  await flushAsync();
  byTestId(panel.element, 'btn-restore-backup').click();
  await flushAsync();
  byTestId(panel.element, 'btn-restore-backup').click();
  await flushAsync();

  // 10. loadSnapshot error & rejection & remote-bridge-disconnected recovery
  snapshotQueue = [{ ok: false, errors: ['generic fail'] }];
  await panel.refresh();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('generic fail'));

  snapshotQueue = [() => Promise.reject(new Error('network boom'))];
  await panel.refresh();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('network boom'));

  snapshotQueue = [{ ok: false, code: 'ERR_REMOTE_HOST_NOT_CONNECTED', errors: ['ERR_REMOTE_HOST_NOT_CONNECTED'] }];
  await panel.refresh();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'remote-bridge-disconnected-notice'));
  byTestId(panel.element, 'btn-retry-remote-bridge').click();
  await flushAsync();

  snapshotQueue = [() => Promise.reject(new Error('ERR_REMOTE_HOST_NOT_CONNECTED'))];
  await panel.refresh();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'remote-bridge-disconnected-notice'));

  // Mutation throwing generic error & remote-bridge-disconnected error
  snapshotQueue = [makeSnapshot()];
  await panel.refresh();
  await flushAsync();
  byTestId(panel.element, 'tab-servers').click();
  service.toggleServerDisabled = async () => {
    throw new Error('mutation boom');
  };
  byTestId(panel.element, 'btn-toggle-srv1').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('mutation boom'));

  service.toggleServerDisabled = async () => {
    throw new Error('ERR_REMOTE_HOST_NOT_CONNECTED');
  };
  byTestId(panel.element, 'btn-toggle-srv1').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'remote-bridge-disconnected-notice'));

  // Live mode remote-bridge-disconnected on both servers & raw tabs
  storeMode = 'remote-bridge-disconnected';
  byTestId(panel.element, 'tab-raw').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'remote-bridge-disconnected-notice'));

  // Dispose + idempotent double dispose + post-dispose no-op
  panel.dispose();
  panel.dispose();
  panel.syncLang();
  await panel.refresh();
});

test('NMCP-TC-044 (Native Panel Remote Draft I/O Unit): covers Remote Copy JSON, Download JSON, File Import (file.text, FileReader fallback, errors, Stdio gate), and standard classList/createTextNode DOM paths', async () => {
  const copied = [];
  const createdUrls = [];
  const revokedUrls = [];
  let failCopy = false;
  let failObjectUrl = false;
  let hasClipboard = true;
  let hasObjectUrl = true;
  let readerMode = 'ok';

  class FakeFileReader {
    readAsText() {
      setImmediate(() => {
        if (readerMode === 'ok') {
          this.result = '{"mcpServers":{"fromReader":{"url":"https://r.example/mcp"}}}\n';
          if (this.onload) this.onload();
        } else {
          this.error = new Error('read failed');
          if (this.onerror) this.onerror();
        }
      });
    }
  }

  const fakeWin = {
    navigator: {
      get clipboard() {
        if (!hasClipboard) return null;
        return {
          writeText: async (text) => {
            if (failCopy) throw new Error('clipboard denied');
            copied.push(text);
          },
        };
      },
    },
    Blob: class FakeBlob {
      constructor(parts, opts) {
        this.parts = parts;
        this.opts = opts;
      }
    },
    URL: {
      get createObjectURL() {
        if (!hasObjectUrl) return undefined;
        return () => {
          if (failObjectUrl) throw new Error('blob error');
          const u = `blob:test-${createdUrls.length + 1}`;
          createdUrls.push(u);
          return u;
        };
      },
      revokeObjectURL(u) {
        revokedUrls.push(u);
      },
    },
    get FileReader() {
      return readerMode === 'missing' ? null : FakeFileReader;
    },
  };

  const doc = createFakeDoc({ useClassList: true, useCreateTextNode: true, win: fakeWin });
  const toasts = [];
  const runtime = {
    resolveEffectiveLang: () => 'ko',
    readSavedLang: () => 'ko',
    writeSavedLang: () => {},
    getConfigStoreMode: () => 'remote-draft',
    getSurface: () => 'remote-web',
    hasRemoteHostBridge: () => false,
    showToast: (t) => toasts.push(t),
  };

  let snapRawText = '{"mcpServers":{"draft1":{"url":"https://draft.example/mcp"}}}\n';
  let saveRawQueue = [];
  const service = {
    getSnapshot: async ({ includeRawText }) => ({
      ok: true,
      globalConfig: {
        exists: Boolean(snapRawText),
        sha256: 'draft-sha-1',
        displayPath: 'browser-draft',
        rawText: includeRawText ? snapRawText : null,
        malformed: false,
        servers: [],
      },
      pluginServers: [],
      collisions: { pluginCollisions: [] },
      legacyImport: { exists: false, servers: [] },
    }),
    saveRawJson: async () => (saveRawQueue.length ? saveRawQueue.shift() : { ok: true }),
  };

  const panel = createNativeMcpPanel({
    runtime,
    service,
    mode: 'remote-draft',
    surface: 'modal',
    doc,
    win: fakeWin,
  });
  await flushAsync();

  // Remote bridge guide banner + remote IO bar rendered
  assert.ok(byTestId(panel.element, 'remote-bridge-disconnected-notice'));
  assert.ok(byTestId(panel.element, 'remote-io-bar'));

  // Copy JSON: from fresh getSnapshot, then fallback empty JSON, then clipboard missing, then clipboard throws
  byTestId(panel.element, 'btn-copy-json').click();
  await flushAsync();
  assert.equal(copied.length, 1);

  snapRawText = '';
  byTestId(panel.element, 'btn-copy-json').click();
  await flushAsync();
  assert.ok(copied[1].includes('"mcpServers": {}'));

  hasClipboard = false;
  byTestId(panel.element, 'btn-copy-json').click();
  await flushAsync();
  hasClipboard = true;
  failCopy = true;
  byTestId(panel.element, 'btn-copy-json').click();
  await flushAsync();
  failCopy = false;

  // Download JSON: success, missing createObjectURL, throwing createObjectURL
  snapRawText = '{"mcpServers":{"draft1":{"url":"https://draft.example/mcp"}}}\n';
  byTestId(panel.element, 'btn-download-json').click();
  await flushAsync();
  assert.equal(createdUrls.length, 1);
  assert.equal(revokedUrls.length, 1);

  hasObjectUrl = false;
  byTestId(panel.element, 'btn-download-json').click();
  await flushAsync();
  hasObjectUrl = true;
  failObjectUrl = true;
  byTestId(panel.element, 'btn-download-json').click();
  await flushAsync();
  failObjectUrl = false;

  // File import: trigger hidden fileInput click, empty files, file.text() with Stdio confirm, FileReader ok/error/missing
  byTestId(panel.element, 'btn-import-json-file').click();
  const fileIn = byTestId(panel.element, 'input-import-json-file');
  assert.equal(fileIn.clickCount, 1);
  fileIn.files = [];
  fileIn.dispatch('change');

  saveRawQueue.push({ ok: false, code: 'CONFIRMATION_REQUIRED' }, { ok: true });
  fileIn.files = [{ text: async () => '{"mcpServers":{"st":{"command":"node","args":["a.js"]}}}\n' }];
  fileIn.dispatch('change');
  await flushAsync();
  assert.ok(byTestId(panel.element, 'stdio-confirm-panel'));
  byTestId(panel.element, 'btn-confirm-stdio').click();
  await flushAsync();

  // FileReader fallback success
  readerMode = 'ok';
  fileIn.files = [{}];
  fileIn.dispatch('change');
  await flushAsync();

  // FileReader fallback error
  readerMode = 'error';
  fileIn.files = [{}];
  fileIn.dispatch('change');
  await flushAsync();

  // FileReader missing
  readerMode = 'missing';
  fileIn.files = [{}];
  fileIn.dispatch('change');
  await flushAsync();

  // Raw tab dirty draft export path
  byTestId(panel.element, 'tab-raw').click();
  await flushAsync();
  const ta = byTestId(panel.element, 'raw-json-textarea');
  ta.value = '{"mcpServers":{"dirty":{"url":"https://dirty.example/mcp"}}}\n';
  ta.dispatch('input');
  byTestId(panel.element, 'btn-copy-json').click();
  await flushAsync();
  assert.ok(copied.some((c) => c.includes('dirty')));

  panel.dispose();
});
