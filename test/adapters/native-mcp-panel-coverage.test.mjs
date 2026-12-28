import test from 'node:test';
import assert from 'node:assert/strict';

import { McpManagerService } from '../../src/core/manager-service.mjs';
import { sha256Hex } from '../../src/core/sha256.mjs';
import {
  HOST_CONFIG_SCOPES,
  createHostBridgeConfigStore,
  createHostBridgeOAuthPort,
  createHostBridgeRuntimeInspector,
} from '../../src/adapters/antigravity/renderer/host-config-store.mjs';
import {
  NATIVE_PANEL_I18N,
  createNativeMcpPanel,
  resolveRuntimeStatusPresentation,
} from '../../src/adapters/antigravity/renderer/native-mcp-panel.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('UI');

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

test('NMCP-TC-043 (Native Panel Unit): covers full CRUD, Stdio confirm gates, CAS conflicts, Smart Paste, Raw JSON, Backup Restore, Plugin Clone, Legacy Import, Lang Switch, IME/Esc, and fallback DOM paths', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0001', async () => {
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

  const calls = {
    getSnapshot: [],
    upsertServer: [],
    clonePluginServer: [],
    importLegacyServer: [],
    saveRawJson: [],
    toggleServerDisabled: [],
    deleteServer: [],
    restoreBackup: [],
  };

  const service = {
    configStore: { restoreLastBackup: async () => ({ ok: true }) },
    getSnapshot: async (args) => {
      calls.getSnapshot.push(args);
      const next = snapshotQueue.length > 1 ? snapshotQueue.shift() : snapshotQueue[0];
      if (typeof next === 'function') return next(args);
      return next;
    },
    upsertServer: async (args) => {
      calls.upsertServer.push(args);
      return upsertQueue.length ? upsertQueue.shift() : { ok: true };
    },
    clonePluginServer: async (args) => {
      calls.clonePluginServer.push(args);
      return cloneQueue.length ? cloneQueue.shift() : { ok: true };
    },
    importLegacyServer: async (args) => {
      calls.importLegacyServer.push(args);
      return legacyQueue.length ? legacyQueue.shift() : { ok: true };
    },
    saveRawJson: async (args) => {
      calls.saveRawJson.push(args);
      return rawQueue.length ? rawQueue.shift() : { ok: true };
    },
    toggleServerDisabled: async (args) => {
      calls.toggleServerDisabled.push(args);
      return toggleQueue.length ? toggleQueue.shift() : { ok: true };
    },
    deleteServer: async (args) => {
      calls.deleteServer.push(args);
      return deleteQueue.length ? deleteQueue.shift() : { ok: true };
    },
    restoreBackup: async (args) => {
      calls.restoreBackup.push(args);
      return restoreQueue.length ? restoreQueue.shift() : { ok: true };
    },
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
  const upsertCountBeforeStdio = calls.upsertServer.length;
  const snapCountBeforeStdio = calls.getSnapshot.length;
  byTestId(panel.element, 'btn-save-server').click();
  await flushAsync();
  assert.equal(calls.upsertServer[upsertCountBeforeStdio].confirmStdio, false);
  assert.equal(calls.upsertServer[upsertCountBeforeStdio].name, 'new-http');
  assert.equal(calls.upsertServer[upsertCountBeforeStdio].spec.command, 'npx');
  assert.deepEqual(calls.upsertServer[upsertCountBeforeStdio].spec.args, ['-y', 'mcp-tool']);
  assert.deepEqual(calls.upsertServer[upsertCountBeforeStdio].spec.env, { ENV_A: '1' });
  assert.ok(byTestId(panel.element, 'stdio-confirm-panel'));
  byTestId(panel.element, 'btn-confirm-stdio').click();
  await flushAsync();
  assert.equal(calls.upsertServer[upsertCountBeforeStdio + 1].confirmStdio, true);
  assert.equal(calls.upsertServer[upsertCountBeforeStdio + 1].spec.command, 'npx');
  assert.equal(byTestId(panel.element, 'stdio-confirm-panel'), null);
  assert.equal(byTestId(panel.element, 'server-editor-card'), null);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Saved mcp_config.json'));
  assert.equal(calls.getSnapshot.length, snapCountBeforeStdio + 1);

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

  // 4. Toggle & Delete server (CONFLICT, !ok, ok) — assert exact payloads, banners, and reload triggers
  toggleQueue.push({ ok: false, code: 'CONFLICT' }, { ok: false, errors: ['toggle err'] }, { ok: true });
  byTestId(panel.element, 'btn-toggle-srv1').click();
  await flushAsync();
  assert.deepEqual(calls.toggleServerDisabled.at(-1), { name: 'srv1', disabled: true, expectedSha256: 'sha-v1' });
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Conflict'));
  assert.ok(byTestId(panel.element, 'btn-reload-latest'));

  byTestId(panel.element, 'btn-toggle-srv1').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-error'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('toggle err'));
  assert.equal(byTestId(panel.element, 'btn-reload-latest'), null);

  const snapsBeforeToggleOk = calls.getSnapshot.length;
  byTestId(panel.element, 'btn-toggle-srv1').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Saved mcp_config.json'));
  assert.equal(calls.getSnapshot.length, snapsBeforeToggleOk + 1);

  deleteQueue.push({ ok: false, code: 'CONFLICT' }, { ok: false, errors: ['del err'] }, { ok: true });
  byTestId(panel.element, 'btn-delete-srv1').click();
  await flushAsync();
  assert.deepEqual(calls.deleteServer.at(-1), { name: 'srv1', expectedSha256: 'sha-v1' });
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'btn-reload-latest'));

  byTestId(panel.element, 'btn-delete-srv1').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-error'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('del err'));

  const snapsBeforeDeleteOk = calls.getSnapshot.length;
  byTestId(panel.element, 'btn-delete-srv1').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Saved mcp_config.json'));
  assert.equal(calls.getSnapshot.length, snapsBeforeDeleteOk + 1);

  // 5. Plugin clone (CONFIRMATION_REQUIRED -> confirmStdio:true, CONFLICT, !ok)
  cloneQueue.push({ ok: false, code: 'CONFIRMATION_REQUIRED' }, { ok: true }, { ok: false, code: 'CONFLICT' }, { ok: false, errors: ['clone err'] });
  byTestId(panel.element, 'btn-clone-plug-one-srv1').click();
  await flushAsync();
  assert.deepEqual(calls.clonePluginServer.at(-1), {
    pluginId: 'plug/one',
    pluginDir: '/p/one',
    serverName: 'srv1',
    targetName: 'srv1-copy',
    expectedSha256: 'sha-v1',
    confirmStdio: false,
  });
  assert.ok(byTestId(panel.element, 'stdio-confirm-panel'));

  const snapsBeforeCloneOk = calls.getSnapshot.length;
  byTestId(panel.element, 'btn-confirm-stdio').click();
  await flushAsync();
  assert.deepEqual(calls.clonePluginServer.at(-1), {
    pluginId: 'plug/one',
    pluginDir: '/p/one',
    serverName: 'srv1',
    targetName: 'srv1-copy',
    expectedSha256: 'sha-v1',
    confirmStdio: true,
  });
  assert.equal(byTestId(panel.element, 'stdio-confirm-panel'), null);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Saved mcp_config.json'));
  assert.equal(calls.getSnapshot.length, snapsBeforeCloneOk + 1);

  byTestId(panel.element, 'btn-clone-plug-one-srv1').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'btn-reload-latest'));

  byTestId(panel.element, 'btn-clone-plug-one-srv1').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-error'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('clone err'));

  // 6. Legacy import (CONFIRMATION_REQUIRED -> confirmStdio:true, CONFLICT, !ok, dismiss)
  legacyQueue.push({ ok: false, code: 'CONFIRMATION_REQUIRED' }, { ok: true }, { ok: false, code: 'CONFLICT' }, { ok: false, errors: ['imp err'] });
  byTestId(panel.element, 'btn-import-legacy-legacy1').click();
  await flushAsync();
  assert.deepEqual(calls.importLegacyServer.at(-1), {
    serverName: 'legacy1',
    expectedSha256: 'sha-v1',
    confirmStdio: false,
  });
  assert.ok(byTestId(panel.element, 'stdio-confirm-panel'));

  const snapsBeforeLegacyOk = calls.getSnapshot.length;
  byTestId(panel.element, 'btn-confirm-stdio').click();
  await flushAsync();
  assert.deepEqual(calls.importLegacyServer.at(-1), {
    serverName: 'legacy1',
    expectedSha256: 'sha-v1',
    confirmStdio: true,
  });
  assert.equal(byTestId(panel.element, 'stdio-confirm-panel'), null);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Saved mcp_config.json'));
  assert.equal(calls.getSnapshot.length, snapsBeforeLegacyOk + 1);

  byTestId(panel.element, 'btn-import-legacy-legacy1').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'btn-reload-latest'));

  byTestId(panel.element, 'btn-import-legacy-legacy1').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-error'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('imp err'));

  byText(panel.element, 'button', 'Dismiss').click();
  assert.equal(byTestId(panel.element, 'legacy-import-banner'), null);

  // 7. Smart Paste (open, input, IME Ctrl+Enter ignored, Ctrl+Enter preview, load entry, mcp-remote template, hide)
  byTestId(panel.element, 'btn-toggle-smart-paste').click();
  const pasteIn = byTestId(panel.element, 'smart-paste-input');
  pasteIn.value = 'https://pasted.example/mcp';
  pasteIn.dispatch('input');
  pasteIn.dispatch('keydown', { key: 'Enter', ctrlKey: true, isComposing: true });
  assert.equal(allByTestId(panel.element, 'paste-preview-entry').length, 0);
  pasteIn.dispatch('keydown', { key: 'Enter', ctrlKey: true });
  assert.equal(allByTestId(panel.element, 'paste-preview-entry').length, 1);
  byTestId(panel.element, 'btn-load-paste-entry').click();
  assert.ok(byTestId(panel.element, 'server-editor-card'));
  assert.equal(byTestId(panel.element, 'input-server-name').value, 'pasted-srv');
  byTestId(panel.element, 'btn-cancel-editor').click();

  byTestId(panel.element, 'btn-preview-paste').click();
  byText(panel.element, 'button', 'mcp-remote').click();
  assert.ok(byTestId(panel.element, 'server-editor-card'));
  assert.equal(byTestId(panel.element, 'input-stdio-command').value, 'npx');
  byTestId(panel.element, 'btn-cancel-editor').click();
  byText(panel.element, 'button', 'Hide').click();
  assert.equal(byTestId(panel.element, 'smart-paste-card'), null);

  // 8. Raw JSON tab (edit, CONFIRMATION_REQUIRED -> confirmStdio:true, CONFLICT, !ok, switch back to servers)
  byTestId(panel.element, 'tab-raw').click();
  await flushAsync();
  const rawTa = byTestId(panel.element, 'raw-json-textarea');
  rawTa.value = '{"mcpServers":{}}\n';
  rawTa.dispatch('input');
  rawQueue.push({ ok: false, code: 'CONFIRMATION_REQUIRED' }, { ok: true }, { ok: false, code: 'CONFLICT' }, { ok: false, errors: ['bad json'] });
  byTestId(panel.element, 'btn-save-raw').click();
  await flushAsync();
  assert.deepEqual(calls.saveRawJson.at(-1), {
    rawText: '{"mcpServers":{}}\n',
    expectedSha256: 'sha-v1',
    confirmStdio: false,
  });
  assert.ok(byTestId(panel.element, 'stdio-confirm-panel'));

  const snapsBeforeRawOk = calls.getSnapshot.length;
  byTestId(panel.element, 'btn-confirm-stdio').click();
  await flushAsync();
  assert.deepEqual(calls.saveRawJson.at(-1), {
    rawText: '{"mcpServers":{}}\n',
    expectedSha256: 'sha-v1',
    confirmStdio: true,
  });
  assert.equal(byTestId(panel.element, 'stdio-confirm-panel'), null);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Saved mcp_config.json'));
  assert.equal(calls.getSnapshot.length, snapsBeforeRawOk + 1);
  assert.deepEqual(calls.getSnapshot.at(-1), { includeRawText: true });

  byTestId(panel.element, 'btn-save-raw').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'btn-reload-latest'));

  byTestId(panel.element, 'btn-save-raw').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-error'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('bad json'));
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
  assert.ok(byTestId(panel.element, 'malformed-json-banner').textContent.includes('line 3, col 7'));
  restoreQueue.push({ ok: false, code: 'CONFLICT' }, { ok: false, errors: ['restore err'] }, { ok: true });
  byTestId(panel.element, 'btn-restore-backup').click();
  await flushAsync();
  assert.deepEqual(calls.restoreBackup.at(-1), { expectedSha256: 'sha-v1' });
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'btn-reload-latest'));

  byTestId(panel.element, 'btn-restore-backup').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-error'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('restore err'));

  const snapsBeforeRestoreOk = calls.getSnapshot.length;
  byTestId(panel.element, 'btn-restore-backup').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Saved mcp_config.json'));
  assert.equal(calls.getSnapshot.length, snapsBeforeRestoreOk + 1);

  // 10. loadSnapshot error & rejection & remote-bridge-disconnected recovery
  snapshotQueue = [{ ok: false, errors: ['generic fail'] }];
  await panel.refresh();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('generic fail'));

  snapshotQueue = [() => Promise.reject(new Error('network boom'))];
  await panel.refresh();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').textContent.length > 0);
  assert.ok(!byTestId(panel.element, 'status-banner').textContent.includes('network boom'));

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
  assert.ok(byTestId(panel.element, 'status-banner').textContent.length > 0 && !byTestId(panel.element, 'status-banner').textContent.includes('mutation boom'));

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

  // Dispose + idempotent double dispose + post-dispose no-op guards
  assert.ok(panel.element.children.length > 0);
  panel.dispose();
  assert.equal(panel.element.children.length, 0, 'dispose() must clear rendered panel DOM');
  const snapsAfterDispose = calls.getSnapshot.length;
  panel.dispose();
  panel.syncLang();
  await panel.refresh();
  assert.equal(panel.element.children.length, 0, 'post-dispose syncLang() must not re-render DOM');
  assert.equal(calls.getSnapshot.length, snapsAfterDispose, 'post-dispose refresh() must not invoke getSnapshot()');
}));

test('NMCP-TC-044 (Native Panel Remote Draft I/O Unit): covers Remote Copy JSON, Download JSON, File Import (file.text, FileReader fallback, errors, Stdio gate), and standard classList/createTextNode DOM paths', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0002', async () => {
  const copied = [];
  const exportedFiles = [];
  let failCopy = false;
  let exportMode = 'ok';
  let hasClipboard = true;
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
    get exportText() {
      if (exportMode === 'missing') return undefined;
      return async (opts) => {
        if (exportMode === 'throw') throw new Error('export bridge error');
        if (exportMode === 'fail') return { ok: false, reason: 'ERR_EXPORT_FAILED' };
        exportedFiles.push(opts);
        return { ok: true, filename: opts.filename, bytes: String(opts.content || '').length };
      };
    },
  };

  let snapRawText = '{"mcpServers":{"draft1":{"url":"https://draft.example/mcp"}}}\n';
  let saveRawQueue = [];
  const saveRawCalls = [];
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
    saveRawJson: async (args) => {
      saveRawCalls.push(args);
      return saveRawQueue.length ? saveRawQueue.shift() : { ok: true };
    },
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
  assert.ok(copied[0].includes('draft1'));
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('클립보드에 복사했습니다'));
  assert.ok(toasts.some((t) => t.variant === 'success' && t.message.includes('클립보드')));

  snapRawText = '';
  byTestId(panel.element, 'btn-copy-json').click();
  await flushAsync();
  assert.ok(copied[1].includes('"mcpServers": {}'));

  hasClipboard = false;
  byTestId(panel.element, 'btn-copy-json').click();
  await flushAsync();
  assert.equal(copied.length, 2);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('클립보드 복사를 사용할 수 없습니다'));
  hasClipboard = true;
  failCopy = true;
  byTestId(panel.element, 'btn-copy-json').click();
  await flushAsync();
  assert.equal(copied.length, 2);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('클립보드 복사를 사용할 수 없습니다'));
  failCopy = false;

  // Download JSON via Extenra ctx.files.exportText: success, failed result, missing exportText, throwing exportText
  snapRawText = '{"mcpServers":{"draft1":{"url":"https://draft.example/mcp"}}}\n';
  byTestId(panel.element, 'btn-download-json').click();
  await flushAsync();
  assert.equal(exportedFiles.length, 1);
  assert.equal(exportedFiles[0].filename, 'mcp_config.json');
  assert.equal(exportedFiles[0].mimeType, 'application/json');
  assert.ok(exportedFiles[0].content.includes('draft1'));
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('다운로드했습니다'));

  exportMode = 'fail';
  byTestId(panel.element, 'btn-download-json').click();
  await flushAsync();
  assert.equal(exportedFiles.length, 1);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('다운로드에 실패했습니다'));

  exportMode = 'missing';
  byTestId(panel.element, 'btn-download-json').click();
  await flushAsync();
  assert.equal(exportedFiles.length, 1);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('다운로드에 실패했습니다'));

  exportMode = 'throw';
  byTestId(panel.element, 'btn-download-json').click();
  await flushAsync();
  assert.equal(exportedFiles.length, 1);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-error'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('다운로드에 실패했습니다'));
  exportMode = 'ok';

  // File import: trigger hidden fileInput click, empty files, file.text() with Stdio confirm, FileReader ok/error/missing
  byTestId(panel.element, 'btn-import-json-file').click();
  const fileIn = byTestId(panel.element, 'input-import-json-file');
  assert.equal(fileIn.clickCount, 1);
  fileIn.files = [];
  fileIn.dispatch('change');
  await flushAsync();
  assert.equal(saveRawCalls.length, 0);

  saveRawQueue.push({ ok: false, code: 'CONFIRMATION_REQUIRED' }, { ok: true });
  fileIn.files = [{ text: async () => '{"mcpServers":{"st":{"command":"node","args":["a.js"]}}}\n' }];
  fileIn.dispatch('change');
  await flushAsync();
  assert.equal(saveRawCalls.length, 1);
  assert.equal(saveRawCalls[0].confirmStdio, false);
  assert.ok(saveRawCalls[0].rawText.includes('"st"'));
  assert.ok(byTestId(panel.element, 'stdio-confirm-panel'));
  byTestId(panel.element, 'btn-confirm-stdio').click();
  await flushAsync();
  assert.equal(saveRawCalls.length, 2);
  assert.equal(saveRawCalls[1].confirmStdio, true);
  assert.ok(saveRawCalls[1].rawText.includes('"st"'));
  assert.equal(byTestId(panel.element, 'stdio-confirm-panel'), null);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('가져왔습니다'));

  // FileReader fallback success
  readerMode = 'ok';
  fileIn.files = [{}];
  fileIn.dispatch('change');
  await flushAsync();
  assert.equal(saveRawCalls.length, 3);
  assert.equal(saveRawCalls[2].confirmStdio, false);
  assert.ok(saveRawCalls[2].rawText.includes('"fromReader"'));
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('가져왔습니다'));

  // FileReader fallback error -> banner error, no saveRawJson call
  readerMode = 'error';
  fileIn.files = [{}];
  fileIn.dispatch('change');
  await flushAsync();
  assert.equal(saveRawCalls.length, 3);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-error'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('JSON 파일 가져오기에 실패했습니다'));

  // FileReader missing -> banner error, no saveRawJson call
  readerMode = 'missing';
  fileIn.files = [{}];
  fileIn.dispatch('change');
  await flushAsync();
  assert.equal(saveRawCalls.length, 3);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-error'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('JSON 파일 가져오기에 실패했습니다'));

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
  assert.equal(panel.element.children.length, 0);
}));

test('NMCP-TC-052 (Native Panel Host Refresh Sync & Retry Unit): surfaces hostRefreshed=true/false/undefined banners, toasts, btn-retry-host-refresh, and btn-refresh host sync', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0003', async () => {
  const doc = createFakeDoc();
  const toasts = [];
  const runtime = {
    readSavedLang: () => 'en',
    writeSavedLang: () => {},
    getSurface: () => 'desktop',
    getConfigStoreMode: () => 'host-bridge',
    hasRemoteHostBridge: () => false,
    showToast: (t) => toasts.push(t),
  };

  let hostRefreshSupported = true;
  const toggleQueue = [];
  const refreshHostQueue = [];
  let hostRefreshCalls = 0;

  const service = {
    getSnapshot: async () => makeSnapshot(),
    upsertServer: async () => ({ ok: true, hostRefreshed: true, hostRefreshReason: null }),
    toggleServerDisabled: async () => toggleQueue.shift() || { ok: true },
    deleteServer: async () => ({ ok: true }),
    clonePluginServer: async () => ({ ok: true }),
    importLegacyServer: async () => ({ ok: true }),
    saveRawJson: async () => ({ ok: true }),
    restoreBackup: async () => ({ ok: true }),
    supportsHostRefresh: () => hostRefreshSupported,
    refreshHostMcpServers: async () => {
      hostRefreshCalls += 1;
      const next = refreshHostQueue.shift();
      if (typeof next === 'function') return next();
      return next || { ok: true, supported: true, hostRefreshed: true, hostRefreshReason: null };
    },
  };

  const panel = createNativeMcpPanel({ runtime, service, doc });
  await flushAsync();

  // 1. Mutation with hostRefreshed: true -> info banner + success toast, no retry button
  toggleQueue.push({ ok: true, hostRefreshed: true, hostRefreshReason: null });
  byTestId(panel.element, 'btn-toggle-srv1').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('refreshed Antigravity MCP servers'));
  assert.equal(byTestId(panel.element, 'btn-retry-host-refresh'), null);
  assert.equal(toasts.at(-1).variant, 'success');

  // 2. Mutation with hostRefreshed: false + reason -> warn banner + btn-retry-host-refresh + warning toast
  toggleQueue.push({ ok: true, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_TIMEOUT' });
  byTestId(panel.element, 'btn-toggle-srv1').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('ERR_HOST_REFRESH_TIMEOUT'));
  assert.ok(byTestId(panel.element, 'btn-retry-host-refresh'));
  assert.equal(toasts.at(-1).variant, 'warning');

  // 3. Click btn-retry-host-refresh -> failure then success then throw then disconnect
  refreshHostQueue.push(
    { ok: false, supported: true, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_LS_UNAVAILABLE' },
    { ok: true, supported: true, hostRefreshed: true, hostRefreshReason: null }
  );
  byTestId(panel.element, 'btn-retry-host-refresh').click();
  await flushAsync();
  assert.equal(hostRefreshCalls, 1);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('ERR_HOST_REFRESH_LS_UNAVAILABLE'));
  assert.equal(toasts.at(-1).variant, 'warning');

  byTestId(panel.element, 'btn-retry-host-refresh').click();
  await flushAsync();
  assert.equal(hostRefreshCalls, 2);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Refreshed Antigravity MCP servers'));
  assert.equal(toasts.at(-1).variant, 'success');

  // 4. btn-refresh calls refreshHostMcpServers when supported: ok, supported:false fallback, failure
  refreshHostQueue.push(
    { ok: true, supported: true, hostRefreshed: true, hostRefreshReason: null },
    { ok: false, supported: false, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_UNSUPPORTED' },
    { ok: false, supported: true, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_HTTP_500' }
  );
  byTestId(panel.element, 'btn-refresh').click();
  await flushAsync();
  assert.equal(hostRefreshCalls, 3);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('refreshed Antigravity MCP servers'));

  byTestId(panel.element, 'btn-refresh').click();
  await flushAsync();
  assert.equal(hostRefreshCalls, 4);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-info'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Reloaded mcp_config.json from disk'));

  byTestId(panel.element, 'btn-refresh').click();
  await flushAsync();
  assert.equal(hostRefreshCalls, 5);
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('ERR_HOST_REFRESH_HTTP_500'));
  assert.ok(byTestId(panel.element, 'btn-retry-host-refresh'));

  // 5. Retry throw -> warn banner; retry remote disconnect -> disconnected notice
  refreshHostQueue.push(() => Promise.reject(new Error('ERR_HOST_REFRESH_REQUEST_FAILED')));
  byTestId(panel.element, 'btn-retry-host-refresh').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-warn'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('ERR_HOST_REFRESH_REQUEST_FAILED'));

  refreshHostQueue.push({ ok: false, supported: true, hostRefreshed: false, code: 'ERR_REMOTE_HOST_NOT_CONNECTED', hostRefreshReason: 'ERR_REMOTE_HOST_NOT_CONNECTED' });
  byTestId(panel.element, 'btn-retry-host-refresh').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'remote-bridge-disconnected-notice'));

  // Recover and verify retry throw with ERR_REMOTE_HOST_NOT_CONNECTED
  await panel.refresh();
  await flushAsync();
  toggleQueue.push({ ok: true, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_TIMEOUT' });
  byTestId(panel.element, 'btn-toggle-srv1').click();
  await flushAsync();
  refreshHostQueue.push(() => Promise.reject(new Error('ERR_REMOTE_HOST_NOT_CONNECTED')));
  byTestId(panel.element, 'btn-retry-host-refresh').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'remote-bridge-disconnected-notice'));

  // Older host without supportsHostRefresh -> btn-retry-host-refresh omitted
  hostRefreshSupported = false;
  await panel.refresh();
  await flushAsync();
  toggleQueue.push({ ok: true, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_TIMEOUT' });
  byTestId(panel.element, 'btn-toggle-srv1').click();
  await flushAsync();
  assert.equal(byTestId(panel.element, 'btn-retry-host-refresh'), null);

  panel.dispose();
  assert.equal(panel.element.children.length, 0);
}));

test('NMCP-TC-057 (Native Panel Auth Status & OAuth Flows Unit): renders live auth badges, Authenticate/Sign Out buttons, REDIRECT auto-polling, PASTE code completion, Remote open link, and clean disposal', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0004', async () => {
  const enT = (key, ...args) => {
    const entry = NATIVE_PANEL_I18N.en[key];
    return typeof entry === 'function' ? entry(...args) : entry;
  };

  // 1. resolveRuntimeStatusPresentation covers all runtime states
  assert.equal(resolveRuntimeStatusPresentation({ disabled: true }, enT).statusText, 'Disabled');
  assert.equal(resolveRuntimeStatusPresentation({ disabled: false, runtime: null }, enT).statusText, 'Configured');
  const needsAuthView = resolveRuntimeStatusPresentation(
    { disabled: false, runtime: { status: 'MCP_SERVER_STATUS_ERROR', hasAuthToken: false, needsAuth: true, error: 'Unauthorized' } },
    enT
  );
  assert.equal(needsAuthView.authBadgeText, 'Auth Required');
  assert.equal(needsAuthView.statusText, null);
  assert.equal(needsAuthView.needsAuth, true);

  const authReadyView = resolveRuntimeStatusPresentation(
    { disabled: false, runtime: { status: 'MCP_SERVER_STATUS_READY', toolCount: 27, hasAuthToken: true, needsAuth: false, error: null } },
    enT
  );
  assert.equal(authReadyView.authBadgeText, 'Authenticated');
  assert.equal(authReadyView.statusText, 'Ready · 27 tools');
  assert.equal(authReadyView.isAuthenticated, true);

  assert.equal(
    resolveRuntimeStatusPresentation({ disabled: false, runtime: { status: 'MCP_SERVER_STATUS_PENDING' } }, enT).statusText,
    'Connecting…'
  );
  assert.equal(
    resolveRuntimeStatusPresentation({ disabled: false, runtime: { status: 'MCP_SERVER_STATUS_DISABLED_BY_ADMIN' } }, enT).statusText,
    'Disabled by Admin'
  );
  assert.equal(
    resolveRuntimeStatusPresentation({ disabled: false, runtime: { status: 'MCP_SERVER_STATUS_ERROR', error: 'timeout' } }, enT).statusText,
    'Error'
  );
  assert.equal(
    resolveRuntimeStatusPresentation({ disabled: false, runtime: { status: 'CUSTOM_ST', toolCount: 1, error: 'warn' } }, enT).statusClass,
    'mcp-badge-err'
  );

  // 2. Interactive NativeMcpPanel OAuth flows
  const doc = createFakeDoc();
  const toasts = [];
  let confirmAnswer = true;
  let surfaceMode = 'desktop';
  let testServerAuthed = false;
  let startQueue = [];
  let completeQueue = [];
  let disconnectQueue = [];
  const startCalls = [];
  const completeCalls = [];
  const disconnectCalls = [];

  const runtime = {
    readSavedLang: () => 'en',
    resolveEffectiveLang: () => 'en',
    writeSavedLang: () => {},
    getSurface: () => surfaceMode,
    hasRemoteHostBridge: () => true,
    getConfigStoreMode: () => 'host-bridge',
    showToast: (toast) => toasts.push(toast),
    confirm: async () => confirmAnswer,
  };

  const service = {
    getSnapshot: async () => ({
      ok: true,
      globalConfig: {
        exists: true,
        sha256: 'sha-auth',
        displayPath: '~/.gemini/config/mcp_config.json',
        rawText: '{"mcpServers":{}}\n',
        malformed: false,
        servers: [
          {
            name: 'test_server_mcp',
            transport: 'streamable_http',
            disabled: false,
            spec: { url: 'https://ssh-test-mcp.example.com/mcp' },
            runtime: testServerAuthed
              ? { status: 'MCP_SERVER_STATUS_READY', toolCount: 27, hasAuthToken: true, needsAuth: false, error: null }
              : { status: 'MCP_SERVER_STATUS_ERROR', toolCount: 0, hasAuthToken: false, needsAuth: true, error: 'Unauthorized' },
          },
          {
            name: 'prod_server_mcp',
            transport: 'streamable_http',
            disabled: false,
            spec: { url: 'https://ssh-mcp-portal.example.com/mcp' },
            runtime: { status: 'MCP_SERVER_STATUS_READY', toolCount: 27, hasAuthToken: true, needsAuth: false, error: null },
          },
        ],
      },
      pluginServers: [],
      collisions: { pluginCollisions: [] },
      legacyImport: { exists: false, servers: [] },
    }),
    supportsOAuth: () => true,
    startServerOAuth: async (req) => {
      startCalls.push(req);
      const next = startQueue.shift();
      return typeof next === 'function' ? next(req) : next;
    },
    completeServerOAuth: async (req) => {
      completeCalls.push(req);
      const next = completeQueue.shift();
      return typeof next === 'function' ? next(req) : next;
    },
    disconnectServerOAuth: async (req) => {
      disconnectCalls.push(req);
      const next = disconnectQueue.shift();
      return typeof next === 'function' ? next(req) : next;
    },
  };

  const panel = createNativeMcpPanel({
    runtime,
    service,
    doc,
    win: {},
    oauthPollIntervalMs: 15,
    oauthPollMaxAttempts: 3,
  });
  await flushAsync();

  // Initial badges & buttons
  assert.equal(byTestId(panel.element, 'auth-badge-test_server_mcp').textContent, 'Auth Required');
  assert.equal(byTestId(panel.element, 'btn-auth-test_server_mcp').textContent, 'Authenticate');
  assert.equal(byTestId(panel.element, 'btn-logout-test_server_mcp'), null);
  assert.equal(byTestId(panel.element, 'auth-badge-prod_server_mcp').textContent, 'Authenticated');
  assert.equal(byTestId(panel.element, 'status-badge-prod_server_mcp').textContent, 'Ready · 27 tools');
  assert.equal(byTestId(panel.element, 'btn-logout-prod_server_mcp').textContent, 'Sign Out');

  // Flow A: Desktop REDIRECT -> auto-poll detects completion!
  startQueue.push({
    ok: true,
    serverName: 'test_server_mcp',
    mode: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT',
    authUrl: 'https://auth.example.com/start',
    opened: true,
  });
  byTestId(panel.element, 'btn-auth-test_server_mcp').click();
  await flushAsync();
  assert.equal(startCalls.at(-1).openBrowser, true);
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Opened browser'));
  assert.ok(byTestId(panel.element, 'btn-check-oauth-status'));
  assert.ok(byTestId(panel.element, 'btn-cancel-oauth-banner'));

  // Flip server to authenticated while poll runs
  testServerAuthed = true;
  await new Promise((r) => setTimeout(r, 45));
  await flushAsync();
  assert.equal(byTestId(panel.element, 'auth-badge-test_server_mcp').textContent, 'Authenticated');
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Authenticated "test_server_mcp" successfully'));
  assert.equal(toasts.at(-1).variant, 'success');

  // Flow B: Sign Out cancel then confirm (error, disconnect, success)
  confirmAnswer = false;
  byTestId(panel.element, 'btn-logout-prod_server_mcp').click();
  await flushAsync();
  assert.equal(disconnectCalls.length, 0);

  confirmAnswer = true;
  disconnectQueue.push({ ok: false, code: 'ERR_OAUTH_DISCONNECT_FAILED', errors: ['denied'] });
  byTestId(panel.element, 'btn-logout-prod_server_mcp').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-error'));

  disconnectQueue.push(() => Promise.reject(new Error('socket err')));
  byTestId(panel.element, 'btn-logout-prod_server_mcp').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').textContent.length > 0);
  assert.ok(!byTestId(panel.element, 'status-banner').textContent.includes('socket err'));

  disconnectQueue.push({ ok: true, serverName: 'prod_server_mcp', hostRefreshed: true });
  byTestId(panel.element, 'btn-logout-prod_server_mcp').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('Signed out of "prod_server_mcp"'));

  // Reset test_server_mcp to unauthenticated for PASTE & Remote Web flows
  testServerAuthed = false;
  await panel.refresh();
  await flushAsync();

  // Flow C: PASTE mode -> inline oauth-flow-panel with safe link & password input + empty code guard + failure + success
  startQueue.push({
    ok: true,
    serverName: 'test_server_mcp',
    mode: 'PLUGIN_AUTH_SIGN_IN_MODE_PASTE',
    authUrl: 'https://auth.example.com/paste',
    opened: false,
  });
  byTestId(panel.element, 'btn-auth-test_server_mcp').click();
  await flushAsync();
  const flowPanel = byTestId(panel.element, 'oauth-flow-panel');
  assert.ok(flowPanel);
  const authLink = byTestId(panel.element, 'link-oauth-url');
  assert.equal(authLink.getAttribute('href'), 'https://auth.example.com/paste');
  assert.equal(authLink.getAttribute('rel'), 'noopener noreferrer');

  // Empty code warns
  byTestId(panel.element, 'btn-complete-oauth').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('authorization code'));

  // Enter code -> failure then success
  const codeInput = byTestId(panel.element, 'input-oauth-code');
  codeInput.value = 'auth-code-999';
  codeInput.dispatch('input', { target: codeInput });
  completeQueue.push({ ok: false, code: 'ERR_OAUTH_COMPLETE_FAILED', errors: ['invalid_grant'] });
  byTestId(panel.element, 'btn-complete-oauth').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').textContent.length > 0 && !byTestId(panel.element, 'status-banner').textContent.includes('invalid_grant'));

  completeQueue.push(() => Promise.reject(new Error('network fail')));
  byTestId(panel.element, 'btn-complete-oauth').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').textContent.length > 0 && !byTestId(panel.element, 'status-banner').textContent.includes('network fail'));

  testServerAuthed = true;
  completeQueue.push({ ok: true, serverName: 'test_server_mcp', hostRefreshed: true });
  byTestId(panel.element, 'btn-complete-oauth').click();
  await flushAsync();
  assert.equal(completeCalls.at(-1).authorizationCode, 'auth-code-999');
  assert.equal(byTestId(panel.element, 'oauth-flow-panel'), null, 'OAuth flow panel must close and scrub on completion');
  assert.equal(byTestId(panel.element, 'auth-badge-test_server_mcp').textContent, 'Authenticated');

  // Flow D: Remote Web opened=false REDIRECT + Esc cancel + poll timeout + error/disconnect paths
  testServerAuthed = false;
  surfaceMode = 'remote-web';
  await panel.refresh();
  await flushAsync();

  startQueue.push({
    ok: true,
    serverName: 'test_server_mcp',
    mode: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT',
    authUrl: 'https://auth.example.com/remote',
    opened: false,
  });
  byTestId(panel.element, 'btn-auth-test_server_mcp').click();
  await flushAsync();
  assert.equal(startCalls.at(-1).openBrowser, false);
  assert.ok(byTestId(panel.element, 'oauth-flow-panel'));
  assert.ok(byTestId(panel.element, 'btn-check-oauth-status'));
  // Wait for poll timeout (maxAttempts=3 * 15ms; poll up to 1500ms under coverage/CI load)
  const pollDeadline = Date.now() + 1500;
  while (Date.now() < pollDeadline && !byTestId(panel.element, 'status-banner')) {
    await new Promise((r) => setTimeout(r, 20));
    await flushAsync();
  }
  assert.ok(byTestId(panel.element, 'status-banner')?.textContent.includes('Still waiting'));

  // Escape closes OAuth card cleanly
  let escPrevented = false;
  byTestId(panel.element, 'oauth-flow-panel').dispatch('keydown', {
    key: 'Escape',
    preventDefault: () => {
      escPrevented = true;
    },
    stopPropagation: () => {},
  });
  assert.equal(escPrevented, true);
  assert.equal(byTestId(panel.element, 'oauth-flow-panel'), null);

  // Start error + throw + remote disconnect
  startQueue.push({ ok: false, code: 'ERR_OAUTH_START_FAILED', errors: ['denied'] });
  byTestId(panel.element, 'btn-auth-test_server_mcp').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').className.includes('mcp-banner-error'));

  startQueue.push(() => Promise.reject(new Error('ipc error')));
  byTestId(panel.element, 'btn-auth-test_server_mcp').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-banner').textContent.length > 0 && !byTestId(panel.element, 'status-banner').textContent.includes('ipc error'));

  startQueue.push({ ok: false, code: 'ERR_REMOTE_HOST_NOT_CONNECTED', errors: ['offline'] });
  byTestId(panel.element, 'btn-auth-test_server_mcp').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'remote-bridge-disconnected-notice'));

  panel.dispose();
  assert.equal(panel.element.children.length, 0);
}));

test('NMCP-TC-061 (Native Panel Security UI Regression): redacts OAuth 2.0 secrets in banners/toasts/DOM and displays PATH warnings in Stdio confirm panel across upsert, clone, and legacy import flows', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0005', async () => {
  const doc = createFakeDoc();
  const toasts = [];
  const warningText = 'Overriding "PATH" alters executable resolution; verify before saving.';
  const snap = makeSnapshot({
    globalConfig: {
      exists: true,
      malformed: false,
      sha256: 'sha-w6',
      displayPath: '~/.gemini/config/mcp_config.json',
      rawText: '{"mcpServers":{}}\n',
      servers: [
        {
          name: 'oauth_srv',
          transport: 'streamable_http',
          spec: { url: 'https://oauth.example/mcp' },
          redactedSpec: { url: 'https://oauth.example/mcp' },
          disabled: false,
          runtime: { status: 'ERROR', toolCount: 0, hasAuthToken: false, needsAuth: true, error: null },
        },
      ],
    },
    pluginServers: [
      {
        pluginId: 'global:p-warn',
        pluginName: 'p-warn',
        pluginDir: 'p-warn',
        name: 'plugin_stdio',
        transport: 'stdio',
        spec: { command: 'npx', args: ['-y', 'tool'], env: { PATH: '/tmp/bin' } },
        redactedSpec: { command: 'npx', args: ['-y', 'tool'], env: { PATH: '••••••••' } },
      },
    ],
    legacyImport: {
      exists: true,
      displayPath: '~/.gemini/antigravity/mcp_config.json',
      servers: [
        {
          name: 'legacy_stdio',
          transport: 'stdio',
          spec: { command: 'node', args: ['legacy.js'], env: { PATH: '/tmp/bin' } },
          redactedSpec: { command: 'node', args: ['legacy.js'], env: { PATH: '••••••••' } },
        },
      ],
    },
    runtimeAvailable: true,
    capabilities: { supportsNativeDisabled: true, supportsOAuth: true },
  });

  const confirmResp = (name, cmd) => ({
    ok: false,
    code: 'CONFIRMATION_REQUIRED',
    warnings: [warningText],
    confirmationPreview: { name, command: cmd, args: [], envKeys: ['PATH'], warnings: [warningText] },
  });

  const service = {
    getSnapshot: async () => snap,
    previewSmartPaste: () => ({ ok: false, entries: [], errors: [] }),
    upsertServer: async ({ name }) => confirmResp(name, 'npx'),
    clonePluginServer: async ({ targetName }) => confirmResp(targetName, 'npx'),
    importLegacyServer: async ({ serverName }) => confirmResp(serverName, 'node'),
    saveRawJson: async () => ({ ok: true }),
    toggleServerDisabled: async () => ({ ok: true }),
    deleteServer: async () => ({ ok: true }),
    restoreBackup: async () => ({ ok: true }),
    supportsHostRefresh: () => false,
    supportsOAuth: () => true,
    startServerOAuth: async () => {
      throw new Error(
        'OAuth fail https://idp.example/cb?access_token=UI_AT_999&refresh_token=UI_RT_888&id_token=UI_ID_777&client_secret=UI_CS_666'
      );
    },
  };

  const runtime = {
    readSavedLang: () => 'en',
    resolveEffectiveLang: () => 'en',
    writeSavedLang: () => {},
    getSurface: () => 'desktop',
    hasRemoteHostBridge: () => true,
    getConfigStoreMode: () => 'host-bridge',
    showToast: (t) => toasts.push(t),
    confirm: async () => true,
  };

  const panel = createNativeMcpPanel({ runtime, service, doc, win: {} });
  await flushAsync();

  // 1. OAuth throw with OAuth 2.0 secrets must be redacted in status banner & DOM
  byTestId(panel.element, 'btn-auth-oauth_srv').click();
  await flushAsync();
  const bannerText = byTestId(panel.element, 'status-banner').textContent;
  for (const leaked of ['UI_AT_999', 'UI_RT_888', 'UI_ID_777', 'UI_CS_666']) {
    assert.equal(bannerText.includes(leaked), false, `UI banner must not leak ${leaked}`);
  }
  assert.ok(bannerText.length > 0 && !bannerText.includes('secret'));

  // 2. Clone Plugin: PATH warning renders in stdio-confirm-warnings
  const cloneBtn = walkNodes(panel.element).find((n) => String(n.getAttribute?.('data-testid') || '').startsWith('btn-clone-'));
  assert.ok(cloneBtn, 'Clone button for plugin_stdio must exist');
  cloneBtn.click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'stdio-confirm-warnings')?.textContent.includes('PATH'));
  byTestId(panel.element, 'btn-cancel-stdio').click();

  // 3. Import Legacy: PATH warning renders in stdio-confirm-warnings
  const legacyBtn = walkNodes(panel.element).find((n) => String(n.getAttribute?.('data-testid') || '').startsWith('btn-import-'));
  assert.ok(legacyBtn, 'Import button for legacy_stdio must exist');
  legacyBtn.click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'stdio-confirm-warnings')?.textContent.includes('PATH'));
  byTestId(panel.element, 'btn-cancel-stdio').click();

  // 4. Editor Upsert: PATH warning renders in stdio-confirm-warnings
  byTestId(panel.element, 'btn-add-server').click();
  const nameIn = byTestId(panel.element, 'input-server-name');
  nameIn.value = 'editor_stdio';
  nameIn.dispatch('input', { target: nameIn });
  const selects = walkNodes(panel.element).filter((n) => n.tagName === 'SELECT');
  selects[0].value = 'stdio';
  selects[0].dispatch('change', { target: selects[0] });
  const cmdIn = byTestId(panel.element, 'input-stdio-command');
  cmdIn.value = 'npx';
  cmdIn.dispatch('input', { target: cmdIn });
  byTestId(panel.element, 'btn-save-server').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'stdio-confirm-warnings')?.textContent.includes('PATH'));

  panel.dispose();
  assert.equal(panel.element.children.length, 0);
}));

test('NMCP-TC-065 (Native Panel Extenra v3.5.0 Integration Unit): covers openHostBridgeDialog button, https openExternal vs loopback link, danger OAuth disconnect confirm, lifecycle timers, and host clipboard/files I/O', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0006', async () => {
  const doc = createFakeDoc();
  let bridgeDialogCalls = 0;
  const openExternalCalls = [];
  const winOpenCalls = [];
  const toasts = [];
  const confirmCalls = [];
  const clipCalls = [];
  const exportCalls = [];
  const timerClears = [];
  const importResultQueue = [];
  let externalReturn = { ok: true, reason: null };
  let mode = 'remote-bridge-disconnected';

  const runtime = {
    getSurface: () => 'remote-web',
    getConfigStoreMode: () => mode,
    hasRemoteHostBridge: () => false,
    resolveEffectiveLang: () => 'en',
    writeSavedLang: () => true,
    showToast: (t) => {
      toasts.push(t);
    },
    confirm: async (opts) => {
      confirmCalls.push(opts);
      return true;
    },
    canOpenHostBridgeDialog: () => true,
    openHostBridgeDialog: () => {
      bridgeDialogCalls += 1;
      return { ok: true, reason: null };
    },
    canOpenExternal: () => true,
    openExternal: async (url) => {
      openExternalCalls.push(url);
      return externalReturn;
    },
    hasClipboardWrite: () => true,
    writeClipboardText: async (text) => {
      clipCalls.push(text);
      return { ok: true, reason: null };
    },
    hasFilesExport: () => true,
    exportText: async (opts) => {
      exportCalls.push(opts);
      return { ok: true, filename: opts.filename, reason: null };
    },
    hasFilesImport: () => true,
    importText: async () => importResultQueue.shift(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => {
      timerClears.push(id);
      clearTimeout(id);
    },
    redactText: (t) => String(t).replace(/HOST_TOK/g, '[HOST_REDACTED]'),
  };

  let authUrlToReturn = 'https://oauth.example.com/authorize';
  let saveRawCalls = 0;
  const service = {
    getSnapshot: async () => ({
      ok: true,
      globalConfig: {
        exists: true,
        sha256: 'sha-1',
        displayPath: '~/.gemini/config/mcp_config.json',
        rawText: '{"mcpServers":{"srv":{"url":"https://srv.example/mcp"}}}\n',
        malformed: false,
        servers: [
          {
            name: 'srv',
            transport: 'streamable_http',
            disabled: false,
            spec: { url: 'https://srv.example/mcp' },
            runtime: { status: 'MCP_SERVER_STATUS_ERROR', toolCount: 0, hasAuthToken: false, needsAuth: true, error: null },
          },
          {
            name: 'authed_srv',
            transport: 'streamable_http',
            disabled: false,
            spec: { url: 'https://authed.example/mcp' },
            runtime: { status: 'MCP_SERVER_STATUS_READY', toolCount: 3, hasAuthToken: true, needsAuth: false, error: null },
          },
        ],
      },
      pluginServers: [],
      collisions: { pluginCollisions: [] },
      legacyImport: { exists: false, servers: [] },
    }),
    saveRawJson: async () => {
      saveRawCalls += 1;
      return { ok: true, sha256: 'sha-2' };
    },
    supportsOAuth: () => true,
    startServerOAuth: async ({ serverName }) => ({
      ok: true,
      serverName,
      mode: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT',
      authUrl: authUrlToReturn,
      opened: false,
    }),
    disconnectServerOAuth: async ({ serverName }) => ({ ok: true, serverName }),
  };

  const win = {
    open: (...args) => winOpenCalls.push(args),
  };

  // 1. Disconnected card shows btn-open-host-bridge alongside btn-retry-remote-bridge
  const cardPanel = createNativeMcpPanel({ runtime, service, doc, win });
  await flushAsync();
  assert.ok(byTestId(cardPanel.element, 'btn-retry-remote-bridge'));
  const openBtn = byTestId(cardPanel.element, 'btn-open-host-bridge');
  assert.ok(openBtn);
  openBtn.click();
  assert.equal(bridgeDialogCalls, 1);
  cardPanel.dispose();

  // 2. Remote draft mode: banner openHostBridgeDialog + host clipboard/files export/import (ok, cancelled, unsupported fallback, error)
  mode = 'remote-draft';
  const draftPanel = createNativeMcpPanel({ runtime, service, doc, win });
  await flushAsync();
  byTestId(draftPanel.element, 'btn-open-host-bridge').click();
  assert.equal(bridgeDialogCalls, 2);

  byTestId(draftPanel.element, 'btn-copy-json').click();
  await flushAsync();
  assert.equal(clipCalls.length, 1);

  byTestId(draftPanel.element, 'btn-download-json').click();
  await flushAsync();
  assert.equal(exportCalls.length, 1);
  assert.equal(exportCalls[0].filename, 'mcp_config.json');

  importResultQueue.push(
    { ok: false, cancelled: true, reason: null },
    { ok: true, cancelled: false, text: '{"mcpServers":{"imp":{"url":"https://imp.example/mcp"}}}' },
    { ok: false, cancelled: false, reason: 'ERR_FILES_IMPORT_UNSUPPORTED' },
    { ok: false, cancelled: false, reason: 'ERR_TOO_LARGE' }
  );
  byTestId(draftPanel.element, 'btn-import-json-file').click();
  await flushAsync();
  assert.equal(saveRawCalls, 0);

  byTestId(draftPanel.element, 'btn-import-json-file').click();
  await flushAsync();
  assert.equal(saveRawCalls, 1);

  byTestId(draftPanel.element, 'btn-import-json-file').click();
  await flushAsync();

  byTestId(draftPanel.element, 'btn-import-json-file').click();
  await flushAsync();
  assert.ok(draftPanel.element.textContent.includes('Failed to import JSON file'));
  draftPanel.dispose();

  // 3. Host-bridge mode: OAuth https openExternal (+ win.open fallback), loopback skip, danger confirm, lifecycle timer clear
  mode = 'host-bridge';
  const bridgePanel = createNativeMcpPanel({ runtime, service, doc, win, oauthPollIntervalMs: 5000, oauthPollMaxAttempts: 2 });
  await flushAsync();

  // OAuth disconnect confirm passes danger/destructive/details
  byTestId(bridgePanel.element, 'btn-logout-authed_srv').click();
  await flushAsync();
  assert.equal(confirmCalls.length, 1);
  assert.equal(confirmCalls[0].variant, 'danger');
  assert.equal(confirmCalls[0].destructive, true);
  assert.ok(Array.isArray(confirmCalls[0].details) && confirmCalls[0].details.length === 1);

  // Start OAuth with https URL -> openExternal called; when openExternal returns ok:false -> win.open fallback
  byTestId(bridgePanel.element, 'btn-auth-srv').click();
  await flushAsync();
  const linkEl = byTestId(bridgePanel.element, 'link-oauth-url');
  assert.ok(linkEl);
  let prevented = false;
  linkEl.dispatch('click', { preventDefault: () => { prevented = true; } });
  await flushAsync();
  assert.equal(prevented, true);
  assert.deepEqual(openExternalCalls, ['https://oauth.example.com/authorize']);

  externalReturn = { ok: false, reason: 'ERR_BLOCKED' };
  const toastsBeforeFail = toasts.length;
  linkEl.dispatch('click', { preventDefault: () => {} });
  await flushAsync();
  assert.equal(winOpenCalls.length, 0, 'Must never fall back to forbidden win.open sink');
  assert.ok(toasts.length > toastsBeforeFail, 'Must surface warning toast when openExternal fails');

  // Start OAuth with http://127.0.0.1 loopback URL -> must NOT call openExternal or preventDefault
  authUrlToReturn = 'http://127.0.0.1:8765/callback';
  byTestId(bridgePanel.element, 'btn-auth-srv').click();
  await flushAsync();
  const loopbackLink = byTestId(bridgePanel.element, 'link-oauth-url');
  let loopbackPrevented = false;
  loopbackLink.dispatch('click', { preventDefault: () => { loopbackPrevented = true; } });
  await flushAsync();
  assert.equal(loopbackPrevented, false);
  assert.equal(openExternalCalls.length, 2);

  // Dispose clears managed lifecycle timer
  bridgePanel.dispose();
  assert.ok(timerClears.length >= 1);
}));

test('NMCP-TC-067B (Native Panel Extenra v3.7.0 ctx.updates UI Unit): check updates, update banner, https release link, confirm cancel/apply, trust approval notice, error handling, Remote Web hiding, and dispose unsubscribe', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0007', async () => {
  const doc = createFakeDoc();
  const toasts = [];
  const openExternalCalls = [];
  let confirmResult = false;
  let updateListener = null;
  let unsubscribed = false;
  let surface = 'desktop';
  let checkReturn = {
    ok: true,
    supported: true,
    currentVersion: '4.6.0',
    latestVersion: '4.6.0',
    updateAvailable: false,
  };
  let applyReturn = {
    ok: true,
    supported: true,
    applied: true,
    version: '4.7.0',
    requiresTrustApproval: true,
    liveRendererBundleSha256: 'c'.repeat(64),
    reason: null,
  };

  const runtime = {
    version: '4.6.0',
    getSurface: () => surface,
    getConfigStoreMode: () => 'host-bridge',
    hasRemoteHostBridge: () => true,
    readSavedLang: () => 'en',
    resolveEffectiveLang: () => 'en',
    writeSavedLang: async () => {},
    showToast: (t) => toasts.push(t),
    confirm: async () => confirmResult,
    canOpenExternal: () => true,
    openExternal: async (url) => {
      openExternalCalls.push(url);
      return { ok: true, reason: null };
    },
    hasUpdates: () => true,
    getUpdateStatus: async () => ({
      ok: true,
      supported: true,
      currentVersion: '4.6.0',
      latestVersion: '4.6.0',
      updateAvailable: false,
    }),
    checkForUpdates: async () => checkReturn,
    requestSelfUpdate: async () => applyReturn,
    onUpdateStatusChange: (cb) => {
      updateListener = cb;
      return () => {
        unsubscribed = true;
        updateListener = null;
      };
    },
  };
  const service = {
    supportsOAuth: () => false,
    getSnapshot: async () => ({
      globalConfig: { displayPath: '~/.gemini/config/mcp_config.json', sha256: 'h', malformed: false, rawText: '{}', servers: [] },
      pluginServers: [],
      collisions: { globalCollisions: [], pluginCollisions: [] },
      legacyImport: { exists: false, servers: [] },
    }),
  };

  // 1. Desktop panel renders btn-check-updates and checks up-to-date, error, and update available
  const panel = createNativeMcpPanel({ runtime, service, doc });
  await flushAsync();
  const btnCheck = byTestId(panel.element, 'btn-check-updates');
  assert.ok(btnCheck, 'Desktop panel with ctx.updates must render btn-check-updates');

  btnCheck.click();
  await flushAsync();
  assert.ok(panel.element.textContent.includes('up to date'));

  checkReturn = { ok: false, supported: true, reason: 'ERR_GITHUB_NETWORK_FAILED' };
  btnCheck.click();
  await flushAsync();
  assert.ok(panel.element.textContent.includes('Update check failed'));

  // Unsafe javascript:, credentialed, and malformed releaseUrls must NOT render link-update-release
  for (const badReleaseUrl of ['javascript:alert(1)', 'https://user:secret@github.com/x', 'not-a-valid-url']) {
    checkReturn = {
      ok: true,
      supported: true,
      currentVersion: '4.6.0',
      latestVersion: '4.7.0',
      updateAvailable: true,
      releaseUrl: badReleaseUrl,
    };
    btnCheck.click();
    await flushAsync();
    assert.ok(byTestId(panel.element, 'update-available-banner'));
    assert.equal(byTestId(panel.element, 'link-update-release'), null, `Unsafe releaseUrl must be rejected: ${badReleaseUrl}`);
  }

  // Live onUpdateStatusChange with valid https releaseUrl renders link and opens via openExternal
  updateListener({
    ok: true,
    supported: true,
    currentVersion: '4.6.0',
    latestVersion: '4.7.0',
    updateAvailable: true,
    releaseUrl: 'https://github.com/jaeseongs95/antigravity-mcp-manager/releases/tag/v4.7.0',
  });
  await flushAsync();
  const relLink = byTestId(panel.element, 'link-update-release');
  assert.ok(relLink);
  let prevented = false;
  relLink.dispatch('click', { preventDefault: () => { prevented = true; } });
  await flushAsync();
  assert.equal(prevented, true);
  assert.deepEqual(openExternalCalls, ['https://github.com/jaeseongs95/antigravity-mcp-manager/releases/tag/v4.7.0']);

  // Cancel confirm keeps update-available-banner intact
  confirmResult = false;
  byTestId(panel.element, 'btn-apply-update').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'update-available-banner'));

  // Confirm + failure shows error banner
  confirmResult = true;
  applyReturn = { ok: false, supported: true, applied: false, reason: 'ERR_ASSET_CHECKSUM_MISMATCH' };
  byTestId(panel.element, 'btn-apply-update').click();
  await flushAsync();
  assert.ok(panel.element.textContent.includes('ERR_ASSET_CHECKSUM_MISMATCH'));

  // Extenra v3.8.2+/v3.8.3 requiresHostApproval (with and without expandedPermissions) & user gesture guidance
  applyReturn = {
    ok: false,
    supported: true,
    applied: false,
    requiresHostApproval: true,
    expandedPermissions: ['compatibility.surfaces'],
    reason: 'ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL',
  };
  byTestId(panel.element, 'btn-apply-update').click();
  await flushAsync();
  assert.ok(panel.element.textContent.includes('Extenra Settings -> Addon Manager'));
  assert.ok(panel.element.textContent.includes('compatibility.surfaces'));

  applyReturn = {
    ok: false,
    supported: true,
    applied: false,
    requiresHostApproval: false,
    reason: 'ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL',
  };
  byTestId(panel.element, 'btn-apply-update').click();
  await flushAsync();
  assert.ok(panel.element.textContent.includes('Extenra Settings -> Addon Manager'));

  applyReturn = {
    ok: false,
    supported: true,
    applied: false,
    reason: 'ERR_UPDATE_USER_GESTURE_REQUIRED',
  };
  byTestId(panel.element, 'btn-apply-update').click();
  await flushAsync();
  assert.ok(panel.element.textContent.includes('click Update Now directly'));

  // Confirm + success with requiresTrustApproval shows SHA prefix & trust approval instructions
  applyReturn = {
    ok: true,
    supported: true,
    applied: true,
    version: '4.7.0',
    requiresTrustApproval: true,
    liveRendererBundleSha256: 'c'.repeat(64),
    reason: null,
  };
  byTestId(panel.element, 'btn-apply-update').click();
  await flushAsync();
  assert.equal(byTestId(panel.element, 'update-available-banner'), null);
  assert.ok(panel.element.textContent.includes('cccccccccccc'));

  // Confirm + success without trust approval shows applied notice
  updateListener({
    ok: true,
    supported: true,
    currentVersion: '4.7.0',
    latestVersion: '4.8.0',
    updateAvailable: true,
  });
  await flushAsync();
  applyReturn = { ok: true, supported: true, applied: true, version: '4.8.0', requiresTrustApproval: false, reason: null };
  byTestId(panel.element, 'btn-apply-update').click();
  await flushAsync();
  assert.ok(panel.element.textContent.includes('Updated to v4.8.0'));

  // Dispose unsubscribes from onUpdateStatusChange
  panel.dispose();
  assert.equal(unsubscribed, true);

  // Check updates gracefully handles unsupported host response and non-fatal initial status rejection
  checkReturn = { ok: false, supported: false };
  const degradedPanel = createNativeMcpPanel({
    runtime: {
      ...runtime,
      getUpdateStatus: async () => {
        throw new Error('transient host init error');
      },
    },
    service,
    doc,
  });
  await flushAsync();
  byTestId(degradedPanel.element, 'btn-check-updates').click();
  await flushAsync();
  assert.equal(byTestId(degradedPanel.element, 'update-available-banner'), null);
  degradedPanel.dispose();

  // 2. Remote Web surface must NOT render btn-check-updates
  surface = 'remote-web';
  const remotePanel = createNativeMcpPanel({ runtime, service, doc });
  await flushAsync();
  assert.equal(byTestId(remotePanel.element, 'btn-check-updates'), null, 'Remote Web must hide desktop-only update button');
  remotePanel.dispose();
}));

test('NMCP-TC-070B (Native Panel Extenra SDK v4.9.0 UX Unit): renders Remote Draft storage quota badge (normal & >=85% warning), attaches Retry action to host-refresh failure toast, renders host update & restartRequired banners, and pauses/immediately resumes OAuth polling on visibilitychange', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0008', async () => {
  const doc = createFakeDoc();

  // 1. Remote Draft storage quota badge (normal -> warning >=85%)
  let quotaState = { usedBytes: 2560, maxBytes: 262144, remainingBytes: 259584, keyCount: 2 };
  const draftPanel = createNativeMcpPanel({
    mode: 'remote-draft',
    runtime: {
      getSurface: () => 'remote-web',
      getConfigStoreMode: () => 'remote-draft',
      hasRemoteHostBridge: () => false,
      readSavedLang: () => 'en',
      resolveEffectiveLang: () => 'en',
      writeSavedLang: () => {},
      getStorageQuota: async () => quotaState,
      showToast: () => {},
      confirm: async () => true,
    },
    service: {
      getSnapshot: async () => ({
        ok: true,
        globalConfig: { exists: true, sha256: 's0', malformed: false, rawText: '{}', servers: [] },
        pluginServers: [],
        collisions: { globalCollisions: [], pluginCollisions: [] },
        legacyImport: { exists: false, servers: [] },
      }),
    },
    doc,
  });
  await flushAsync();
  const quotaNormal = byTestId(draftPanel.element, 'remote-storage-quota');
  assert.ok(quotaNormal, 'Remote draft mode must render storage quota badge');
  assert.ok(quotaNormal.textContent.includes('2.5 / 256 KB'));
  assert.ok(quotaNormal.className.includes('mcp-badge-muted'));

  quotaState = { usedBytes: 230400, maxBytes: 262144, remainingBytes: 31744, keyCount: 2 };
  await draftPanel.refresh();
  await flushAsync();
  const quotaWarn = byTestId(draftPanel.element, 'remote-storage-quota');
  assert.ok(quotaWarn.className.includes('mcp-badge-warn'), 'Quota >= 85% must switch to warning badge');
  draftPanel.dispose();

  // 2. Host update/restart banners, host-refresh failure toast action, and visibility-aware OAuth polling
  const toasts = [];
  let retryCalls = 0;
  let visible = true;
  let visListener = null;
  let visUnsubscribed = false;
  let updateCb = null;
  let snapshotLoadCount = 0;
  let authCompleted = false;
  const timers = new Map();
  let nextTimerId = 1;

  const panel = createNativeMcpPanel({
    runtime: {
      version: '4.9.0',
      getSurface: () => 'desktop',
      getConfigStoreMode: () => 'host-bridge',
      hasUpdates: () => true,
      getUpdateStatus: async () => ({
        ok: true,
        supported: true,
        currentVersion: '4.9.0',
        latestVersion: '4.9.0',
        updateAvailable: false,
        host: {
          currentVersion: '3.9.2',
          latestVersion: '3.9.3',
          updateAvailable: true,
          restartRequired: false,
          stagedVersion: null,
        },
      }),
      onUpdateStatusChange: (cb) => {
        updateCb = cb;
        return () => {};
      },
      isVisible: () => visible,
      onVisibilityChange: (cb) => {
        visListener = cb;
        return () => {
          visUnsubscribed = true;
          visListener = null;
        };
      },
      setTimeout: (fn) => {
        const id = nextTimerId++;
        timers.set(id, fn);
        return id;
      },
      clearTimeout: (id) => {
        timers.delete(id);
      },
      readSavedLang: () => 'en',
      resolveEffectiveLang: () => 'en',
      writeSavedLang: () => {},
      showToast: (t) => toasts.push(t),
      confirm: async () => true,
    },
    service: {
      supportsHostRefresh: () => true,
      supportsOAuth: () => true,
      refreshHostMcpServers: async () => {
        retryCalls += 1;
        return { ok: true, hostRefreshed: true };
      },
      toggleServerDisabled: async () => ({ ok: true, sha256: 's1', hostRefreshed: false, hostRefreshReason: 'LS_BUSY' }),
      startServerOAuth: async () => ({ ok: true, mode: 'REDIRECT', authUrl: 'https://auth.example/login' }),
      getSnapshot: async () => {
        snapshotLoadCount += 1;
        return {
          ok: true,
          globalConfig: {
            exists: true,
            sha256: 's0',
            malformed: false,
            rawText: '{}',
            servers: [
              {
                name: 'oauthSrv',
                transport: 'http',
                disabled: false,
                serverUrl: 'https://oauth.example/mcp',
                runtime: {
                  status: authCompleted ? 'MCP_SERVER_STATUS_READY' : 'MCP_SERVER_STATUS_NEEDS_AUTH',
                  needsAuth: !authCompleted,
                  hasAuthToken: authCompleted,
                },
              },
            ],
          },
          pluginServers: [],
          collisions: { globalCollisions: [], pluginCollisions: [] },
          legacyImport: { exists: false, servers: [] },
        };
      },
    },
    doc,
    oauthPollIntervalMs: 500,
    oauthPollMaxAttempts: 5,
  });
  await flushAsync();

  // Host updateAvailable banner
  const hostBanner1 = byTestId(panel.element, 'host-update-banner');
  assert.ok(hostBanner1, 'Host update available banner must render');
  assert.ok(hostBanner1.textContent.includes('3.9.3'));
  assert.ok(hostBanner1.className.includes('mcp-banner-info'));

  // Host restartRequired banner takes precedence with warn styling
  updateCb({
    ok: true,
    supported: true,
    currentVersion: '4.9.0',
    latestVersion: '4.9.0',
    updateAvailable: false,
    host: {
      currentVersion: '3.9.2',
      latestVersion: '3.9.3',
      updateAvailable: true,
      restartRequired: true,
      stagedVersion: '3.9.3',
    },
  });
  await flushAsync();
  const hostBanner2 = byTestId(panel.element, 'host-update-banner');
  assert.ok(hostBanner2.className.includes('mcp-banner-warn'));
  assert.ok(hostBanner2.textContent.includes('Restart Antigravity Desktop'));

  // Host refresh failure toast includes clickable Retry action
  byTestId(panel.element, 'btn-toggle-oauthSrv').click();
  await flushAsync();
  const warnToast = toasts.find((t) => t.variant === 'warning' && t.action);
  assert.ok(warnToast, 'Host refresh failure toast must include Retry action');
  assert.equal(warnToast.action.label, 'Retry Host Refresh');
  warnToast.action.onClick();
  await flushAsync();
  assert.equal(retryCalls, 1, 'Clicking toast Retry action must invoke refreshHostMcpServers');

  // OAuth polling pauses when hidden and immediately checks on visible=true return
  byTestId(panel.element, 'btn-auth-oauthSrv').click();
  await flushAsync();
  assert.equal(timers.size, 1, 'OAuth poll timer must be scheduled while visible');
  const loadsBeforeHide = snapshotLoadCount;

  // Focus event while timer is still pending cancels pending timer and checks immediately
  visListener({ visible: true, reason: 'focus' });
  await flushAsync();
  assert.ok(snapshotLoadCount > loadsBeforeHide, 'Focus event with pending timer must check immediately');
  assert.equal(timers.size, 1, 'Unresolved OAuth must re-schedule next timer');

  // Timer callback firing after tab becomes hidden must pause instead of polling in background
  const loadsBeforeTickHidden = snapshotLoadCount;
  visible = false;
  const pendingCb = [...timers.values()][0];
  timers.clear();
  pendingCb();
  await flushAsync();
  assert.equal(snapshotLoadCount, loadsBeforeTickHidden, 'Hidden timer tick must pause without polling');

  // Visibility hidden event while active cancels pending timer; returning visible resolves OAuth immediately
  visible = true;
  visListener({ visible: true, reason: 'visibilitychange' });
  await flushAsync();
  assert.equal(timers.size, 1);
  visible = false;
  visListener({ visible: false, reason: 'visibilitychange' });
  assert.equal(timers.size, 0, 'OAuth poll timer must cancel while hidden');

  authCompleted = true;
  const loadsBeforeReturn = snapshotLoadCount;
  visible = true;
  visListener({ visible: true, reason: 'focus' });
  await flushAsync();
  assert.ok(snapshotLoadCount > loadsBeforeReturn, 'Returning to visible tab must immediately poll OAuth status');
  assert.equal(timers.size, 0, 'Resolved OAuth must stop polling cleanly');
  assert.ok(toasts.some((t) => t.variant === 'success' && String(t.message).includes('oauthSrv')));

  // Starting OAuth while already hidden pauses immediately without scheduling timer
  authCompleted = false;
  await panel.refresh();
  await flushAsync();
  visible = false;
  byTestId(panel.element, 'btn-auth-oauthSrv').click();
  await flushAsync();
  assert.equal(timers.size, 0, 'Starting OAuth while hidden must defer timer until visible');

  panel.dispose();
  assert.equal(visUnsubscribed, true, 'Dispose must unsubscribe from onVisibilityChange');
}));

test('NMCP-TC-071B (Native Panel Extenra SDK v4.10.0 UX Unit): renders storage persistence badge (memory warn vs durable), pendingTrustApproval banner, backup history list & selective restore with danger+codeBlock confirm, delete danger+codeBlock confirm cancel/accept, and layered handleEscape()', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0009', async () => {
  const doc = createFakeDoc();

  // 1. Remote Draft storage persistence badge (memory warning -> gm-storage durable)
  let persistMode = 'memory';
  const draftPanel = createNativeMcpPanel({
    mode: 'remote-draft',
    runtime: {
      getSurface: () => 'remote-web',
      getConfigStoreMode: () => 'remote-draft',
      hasRemoteHostBridge: () => false,
      getStoragePersistenceMode: () => persistMode,
      readSavedLang: () => 'en',
      resolveEffectiveLang: () => 'en',
      writeSavedLang: () => {},
      showToast: () => {},
      confirm: async () => true,
    },
    service: {
      getSnapshot: async () => ({
        ok: true,
        globalConfig: { exists: true, sha256: 's0', malformed: false, rawText: '{}', servers: [] },
        pluginServers: [],
        collisions: { globalCollisions: [], pluginCollisions: [] },
        legacyImport: { exists: false, servers: [] },
      }),
    },
    doc,
  });
  await flushAsync();
  const volatileBadge = byTestId(draftPanel.element, 'remote-storage-persistence');
  assert.ok(volatileBadge && volatileBadge.className.includes('mcp-badge-warn'));
  assert.ok(volatileBadge.textContent.includes('Temporary memory'));

  persistMode = 'gm-storage';
  draftPanel.syncLang();
  const durableBadge = byTestId(draftPanel.element, 'remote-storage-persistence');
  assert.ok(durableBadge && durableBadge.className.includes('mcp-badge-muted'));
  assert.ok(durableBadge.textContent.includes('gm-storage'));
  draftPanel.dispose();

  // 2. Desktop panel: pendingTrustApproval banner, delete confirm cancel/accept with codeBlock, backup history list & selective restore, and layered handleEscape()
  const confirmCalls = [];
  let confirmAnswer = false;
  let deleteCalls = 0;
  const restoreCalls = [];
  let listBackupsImpl = async () => ({
    ok: true,
    backups: [
      { fileName: 'mcp_config.20261202.bak', sizeBytes: 2048, modifiedAt: '2026-12-02T09:00:00Z' },
      { fileName: 'mcp_config.older.bak', sizeBytes: 1024, modifiedAt: '' },
    ],
  });

  const realSnapshotRaw = JSON.stringify({
    mcpServers: {
      stdioDel: { command: 'npx', args: ['-y', 'demo-tool'] },
      httpDel: { url: 'https://user:secret_pw_77@api.example/mcp?api_key=raw_key_99' },
      legacyUrlDel: { serverUrl: 'https://legacy.example/mcp?token=tok_88' },
    },
  });
  const realSnapshotSha = await sha256Hex(realSnapshotRaw);
  const realDtoService = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({
        exists: true,
        rawText: realSnapshotRaw,
        sha256: realSnapshotSha,
        displayPath: '~/.gemini/config/mcp_config.json',
      }),
      writeGlobalConfig: async () => ({ ok: true, sha256: 'next-sha' }),
      readPluginConfigs: async () => [],
      readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
    },
    runtimeInspector: {
      inspectRuntime: async () => ({
        available: true,
        isLoading: false,
        servers: {
          stdioDel: { status: 'MCP_SERVER_STATUS_NEEDS_AUTH', toolCount: 0, toolNames: [], hasAuthToken: false, needsAuth: true, error: null },
        },
        plugins: [],
      }),
    },
  });

  const pendingSnapshots = [];
  async function settleUi() {
    await flushAsync();
    while (pendingSnapshots.length > 0) {
      const batch = pendingSnapshots.splice(0, pendingSnapshots.length);
      await Promise.allSettled(batch);
      await flushAsync();
    }
  }

  const panel = createNativeMcpPanel({
    runtime: {
      version: '4.10.3',
      getSurface: () => 'desktop',
      getConfigStoreMode: () => 'host-bridge',
      hasUpdates: () => true,
      getUpdateStatus: async () => ({
        ok: true,
        supported: true,
        currentVersion: '4.10.3',
        latestVersion: '4.10.3',
        updateAvailable: false,
        pendingTrustApproval: true,
      }),
      readSavedLang: () => 'en',
      resolveEffectiveLang: () => 'en',
      writeSavedLang: () => {},
      showToast: () => {},
      confirm: async (opts) => {
        confirmCalls.push(opts);
        return confirmAnswer;
      },
    },
    service: {
      supportsOAuth: () => true,
      listBackups: async () => listBackupsImpl(),
      restoreBackup: async (args) => {
        restoreCalls.push(args);
        return { ok: true, sha256: 'sha-restored' };
      },
      deleteServer: async () => {
        deleteCalls += 1;
        return { ok: true, sha256: 'sha-deleted' };
      },
      upsertServer: async () => ({
        ok: false,
        code: 'CONFIRMATION_REQUIRED',
        confirmationPreview: { name: 'stdioOne', command: 'npx', args: ['-y', 'demo'], envKeys: [], warnings: [] },
      }),
      startServerOAuth: async () => ({ ok: true, mode: 'PLUGIN_AUTH_SIGN_IN_MODE_PASTE', authUrl: 'https://auth.example/o' }),
      getSnapshot: (opts) => {
        const p = realDtoService.getSnapshot(opts);
        pendingSnapshots.push(p);
        return p;
      },
    },
    doc,
  });
  await settleUi();

  // pendingTrustApproval persistent banner
  const trustBanner = byTestId(panel.element, 'pending-trust-banner');
  assert.ok(trustBanner && trustBanner.className.includes('mcp-banner-warn'));
  assert.ok(trustBanner.textContent.includes('Trust approval pending'));

  // Delete confirm with real McpManagerService nested spec DTOs (Stdio, spec.url, spec.serverUrl)
  confirmAnswer = false;
  byTestId(panel.element, 'btn-delete-stdioDel').click();
  await settleUi();
  assert.equal(deleteCalls, 0, 'Canceling delete confirm must abort deletion');
  assert.equal(confirmCalls.at(-1).variant, 'danger');
  assert.equal(confirmCalls.at(-1).destructive, true);
  assert.equal(confirmCalls.at(-1).codeBlock, 'npx -y demo-tool');

  confirmAnswer = true;
  byTestId(panel.element, 'btn-delete-httpDel').click();
  await settleUi();
  assert.equal(deleteCalls, 1);
  assert.ok(confirmCalls.at(-1).codeBlock.includes('api.example/mcp'), 'HTTP spec.url delete confirm must include endpoint URL in codeBlock');
  assert.equal(confirmCalls.at(-1).codeBlock.includes('secret_pw_77'), false, 'Delete codeBlock must redact URL credentials');
  assert.equal(confirmCalls.at(-1).codeBlock.includes('raw_key_99'), false, 'Delete codeBlock must redact URL query secrets');

  confirmAnswer = false;
  byTestId(panel.element, 'btn-delete-legacyUrlDel').click();
  await settleUi();
  assert.ok(confirmCalls.at(-1).codeBlock.includes('legacy.example/mcp'), 'HTTP spec.serverUrl delete confirm must include serverUrl in codeBlock');
  assert.equal(confirmCalls.at(-1).codeBlock.includes('tok_88'), false, 'Delete codeBlock must redact serverUrl query secrets');

  // Backup history card: open, list, cancel restore, accept selective restore, empty/error/throw states, close
  byTestId(panel.element, 'btn-toggle-backups').click();
  await settleUi();
  assert.ok(byTestId(panel.element, 'backups-card'));
  assert.ok(byTestId(panel.element, 'backup-item-mcp_config.20261202.bak'));
  confirmAnswer = false;
  byTestId(panel.element, 'btn-restore-backup-mcp_config.20261202.bak').click();
  await settleUi();
  assert.equal(restoreCalls.length, 0, 'Canceling backup restore confirm must abort restore');
  assert.equal(confirmCalls.at(-1).codeBlock, 'mcp_config.20261202.bak');

  confirmAnswer = true;
  byTestId(panel.element, 'btn-restore-backup-mcp_config.20261202.bak').click();
  await settleUi();
  assert.deepEqual(restoreCalls.at(-1), { expectedSha256: realSnapshotSha, backupFileName: 'mcp_config.20261202.bak' });
  assert.equal(byTestId(panel.element, 'backups-card'), null, 'Successful backup restore must close backups card');

  // Empty, failed, and throwing backup list states
  listBackupsImpl = async () => ({ ok: true, backups: [] });
  byTestId(panel.element, 'btn-toggle-backups').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'backups-card').textContent.includes('No backups available'));
  byTestId(panel.element, 'btn-close-backups').click();
  assert.equal(byTestId(panel.element, 'backups-card'), null);

  listBackupsImpl = async () => ({ ok: false, errors: ['ERR_CONFIG_BACKUP_LIST_FAILED'] });
  byTestId(panel.element, 'btn-toggle-backups').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'backups-card').textContent.includes('ERR_CONFIG_BACKUP_LIST_FAILED'));
  byTestId(panel.element, 'btn-toggle-backups').click(); // toggle off
  assert.equal(byTestId(panel.element, 'backups-card'), null);

  listBackupsImpl = async () => {
    throw new Error('backup_err_boom');
  };
  byTestId(panel.element, 'btn-toggle-backups').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'backups-card').textContent.toLowerCase().includes('redacted'));

  // Layered handleEscape(): backups -> smartPaste -> editor -> oauth -> stdioConfirm -> false
  assert.equal(panel.handleEscape(), true, 'handleEscape must close open backups card');
  assert.equal(byTestId(panel.element, 'backups-card'), null);

  byTestId(panel.element, 'btn-toggle-smart-paste').click();
  assert.ok(byTestId(panel.element, 'smart-paste-card'));
  const pasteIn1 = byTestId(panel.element, 'smart-paste-input');
  pasteIn1.value = '{"mcpServers":{"secretSrv":{"url":"https://s.example/mcp","headers":{"Authorization":"Bearer SECRET_DRAFT_ESC"}}}}';
  pasteIn1.dispatch('input');
  assert.equal(panel.handleEscape(), true, 'handleEscape must close open smart paste card');
  assert.equal(byTestId(panel.element, 'smart-paste-card'), null);
  byTestId(panel.element, 'btn-toggle-smart-paste').click();
  assert.equal(byTestId(panel.element, 'smart-paste-input').value, '', 'Re-opening smart paste after handleEscape must start with scrubbed empty draft');
  const pasteIn2 = byTestId(panel.element, 'smart-paste-input');
  pasteIn2.value = '{"mcpServers":{"secretSrv":{"url":"https://s.example/mcp","headers":{"Authorization":"Bearer SECRET_DRAFT_HIDE"}}}}';
  pasteIn2.dispatch('input');
  const hidePasteBtn = byText(byTestId(panel.element, 'smart-paste-card'), 'button', 'Hide');
  hidePasteBtn.click();
  assert.equal(byTestId(panel.element, 'smart-paste-card'), null);
  byTestId(panel.element, 'btn-toggle-smart-paste').click();
  assert.equal(byTestId(panel.element, 'smart-paste-input').value, '', 'Re-opening smart paste after Hide click must start with scrubbed empty draft');
  assert.equal(panel.handleEscape(), true);

  byTestId(panel.element, 'btn-add-server').click();
  assert.ok(byTestId(panel.element, 'server-editor-card'));
  assert.equal(panel.handleEscape(), true, 'handleEscape must close open server editor');
  assert.equal(byTestId(panel.element, 'server-editor-card'), null);

  byTestId(panel.element, 'btn-auth-stdioDel').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'oauth-flow-panel'));
  assert.equal(panel.handleEscape(), true, 'handleEscape must close open OAuth flow');
  assert.equal(byTestId(panel.element, 'oauth-flow-panel'), null);

  byTestId(panel.element, 'btn-add-server').click();
  const stdioNameIn = byTestId(panel.element, 'input-server-name');
  stdioNameIn.value = 'stdioOne';
  stdioNameIn.dispatch('input');
  byTestId(panel.element, 'btn-save-server').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'stdio-confirm-panel'));
  assert.equal(panel.handleEscape(), true, 'handleEscape must close pending Stdio confirm first');
  assert.equal(byTestId(panel.element, 'stdio-confirm-panel'), null);
  assert.equal(panel.handleEscape(), true, 'Second handleEscape closes underlying editor');
  assert.equal(panel.handleEscape(), false, 'When nothing is open, handleEscape returns false');

  panel.dispose();
  assert.equal(panel.handleEscape(), false, 'Disposed panel handleEscape returns false');
}));

test('NMCP-TC-072B (Native Panel Remote Bridge Disconnect & Sensitive Draft Scrubbing Unit): all 7 mutation handlers, backup listing, loadSnapshot, and retryHostRefresh unify on markRemoteBridgeDisconnected(), cancel active OAuth polling, and scrub transient sensitive drafts', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0010', async () => {
  const disconnectedResult = {
    ok: false,
    code: 'ERR_REMOTE_HOST_NOT_CONNECTED',
    errors: ['ERR_REMOTE_HOST_NOT_CONNECTED'],
  };

  function makeConnectedSnap() {
    return makeSnapshot({
      globalConfig: {
        exists: true,
        malformed: false,
        parseError: null,
        sha256: 'sha-connected',
        rawText: '{"mcpServers":{"srv1":{"url":"https://srv1.example/mcp"}}}\n',
        servers: [
          {
            name: 'srv1',
            transport: 'streamable_http',
            disabled: false,
            serverUrl: 'https://srv1.example/mcp',
            spec: { url: 'https://srv1.example/mcp' },
          },
        ],
      },
      pluginServers: [
        {
          pluginId: 'global:plug1',
          pluginDir: 'plug1',
          pluginName: 'Plug1',
          name: 'psrv',
          transport: 'streamable_http',
          spec: { url: 'https://plug.example/mcp' },
        },
      ],
      legacyImport: {
        exists: true,
        displayPath: '/home/.gemini/antigravity/mcp_config.json',
        servers: [
          {
            name: 'lsrv',
            transport: 'streamable_http',
            spec: { url: 'https://legacy.example/mcp' },
          },
        ],
      },
    });
  }

  const cases = [
    {
      name: 'upsertServer (submitEditor)',
      trigger: async (panel) => {
        byTestId(panel.element, 'btn-add-server').click();
        const nameIn = byTestId(panel.element, 'input-server-name');
        nameIn.value = 'newSrv';
        nameIn.dispatch('input');
        const urlIn = byTestId(panel.element, 'input-http-url');
        urlIn.value = 'https://new.example/mcp';
        urlIn.dispatch('input');
        byTestId(panel.element, 'btn-save-server').click();
      },
    },
    {
      name: 'clonePluginServer (submitClonePlugin)',
      trigger: async (panel) => {
        byTestId(panel.element, 'btn-clone-global-plug1-psrv').click();
      },
    },
    {
      name: 'importLegacyServer (submitImportLegacy)',
      trigger: async (panel) => {
        byTestId(panel.element, 'btn-import-legacy-lsrv').click();
      },
    },
    {
      name: 'saveRawJson (submitRawJson)',
      trigger: async (panel) => {
        byTestId(panel.element, 'tab-raw').click();
        await flushAsync();
        byTestId(panel.element, 'btn-save-raw').click();
      },
    },
    {
      name: 'toggleServerDisabled (handleToggleDisabled)',
      trigger: async (panel) => {
        byTestId(panel.element, 'btn-toggle-srv1').click();
      },
    },
    {
      name: 'deleteServer (handleDelete)',
      trigger: async (panel) => {
        byTestId(panel.element, 'btn-delete-srv1').click();
      },
    },
    {
      name: 'restoreBackup (handleRestoreBackup)',
      listBackupsImpl: async () => ({ ok: true, backups: [{ fileName: 'bak1.json', sizeBytes: 128 }] }),
      trigger: async (panel) => {
        byTestId(panel.element, 'btn-toggle-backups').click();
        await flushAsync();
        byTestId(panel.element, 'btn-restore-backup-bak1.json').click();
      },
    },
    {
      name: 'listBackups (loadBackupsList)',
      trigger: async (panel) => {
        byTestId(panel.element, 'btn-toggle-backups').click();
      },
    },
  ];

  for (const c of cases) {
    const doc = createFakeDoc();
    const runtime = {
      readSavedLang: () => 'en',
      writeSavedLang: () => {},
      getSurface: () => 'remote-web',
      getConfigStoreMode: () => 'host-bridge',
      hasRemoteHostBridge: () => true,
      showToast: () => {},
      confirm: async () => true,
    };
    const service = {
      getSnapshot: async () => makeConnectedSnap(),
      upsertServer: async () => disconnectedResult,
      clonePluginServer: async () => disconnectedResult,
      importLegacyServer: async () => disconnectedResult,
      saveRawJson: async () => disconnectedResult,
      toggleServerDisabled: async () => disconnectedResult,
      deleteServer: async () => disconnectedResult,
      restoreBackup: async () => disconnectedResult,
      listBackups: c.listBackupsImpl || (async () => disconnectedResult),
    };
    const panel = createNativeMcpPanel({ runtime, service, doc });
    await flushAsync();
    assert.equal(byTestId(panel.element, 'remote-bridge-disconnected-notice'), null, `${c.name}: should start connected`);
    await c.trigger(panel);
    await flushAsync();
    assert.ok(
      byTestId(panel.element, 'remote-bridge-disconnected-notice'),
      `${c.name}: returning ERR_REMOTE_HOST_NOT_CONNECTED must transition panel to disconnected state`
    );
    panel.dispose();
  }

  // Verify loadSnapshot & handleRetryHostRefresh disconnect paths cancel active OAuth poll timers and scrub editor/smart-paste drafts
  let scheduledTimers = new Map();
  let nextTimerId = 1;
  let clearedTimerIds = [];
  let snapResult = makeConnectedSnap();
  snapResult.globalConfig.servers[0].runtime = {
    status: 'MCP_SERVER_STATUS_NEEDS_AUTH',
    needsAuth: true,
    hasAuthToken: false,
  };
  let refreshResult = { ok: false, hostRefreshed: false, hostRefreshReason: 'ERR_REMOTE_HOST_NOT_CONNECTED' };
  const doc2 = createFakeDoc();
  const rt2Toasts = [];
  const rt2 = {
    readSavedLang: () => 'en',
    writeSavedLang: () => {},
    getSurface: () => 'remote-web',
    getConfigStoreMode: () => 'host-bridge',
    hasRemoteHostBridge: () => true,
    showToast: (toast) => {
      rt2Toasts.push(toast);
    },
    confirm: async () => true,
    setTimeout: (fn) => {
      const id = nextTimerId++;
      scheduledTimers.set(id, fn);
      return id;
    },
    clearTimeout: (id) => {
      clearedTimerIds.push(id);
      scheduledTimers.delete(id);
    },
  };
  const svc2 = {
    supportsHostRefresh: () => true,
    supportsOAuth: () => true,
    getSnapshot: async () => snapResult,
    previewSmartPaste: () => ({
      ok: true,
      errors: [],
      warnings: [],
      entries: [
        {
          name: 'secPrev',
          transport: 'streamable_http',
          spec: { url: 'https://sec.example/mcp', headers: { Authorization: 'Bearer SECRET_PREVIEW_ESC' } },
          warnings: [],
        },
      ],
    }),
    refreshHostMcpServers: async () => refreshResult,
    startServerOAuth: async () => ({
      ok: true,
      mode: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT',
      authUrl: 'https://auth.example/start',
      opened: true,
    }),
  };
  const panel2 = createNativeMcpPanel({ runtime: rt2, service: svc2, doc: doc2 });
  await flushAsync();
  // Start OAuth polling + open smart paste with secret draft + open editor
  byTestId(panel2.element, 'btn-auth-srv1').click();
  await flushAsync();
  assert.equal(scheduledTimers.size, 1, 'OAuth redirect flow must schedule a poll timer');
  byTestId(panel2.element, 'btn-toggle-smart-paste').click();
  const spIn = byTestId(panel2.element, 'smart-paste-input');
  spIn.value = '{"mcpServers":{"x":{"url":"https://x.example/mcp","headers":{"Authorization":"Bearer SECRET_DISC_1"}}}}';
  spIn.dispatch('input');
  byTestId(panel2.element, 'btn-add-server').click();
  assert.ok(byTestId(panel2.element, 'server-editor-card'));

  // Trigger disconnect via loadSnapshot (Reload Config) -> must stop OAuth poll timer & scrub editor/smart-paste
  snapResult = disconnectedResult;
  byTestId(panel2.element, 'btn-refresh').click();
  await flushAsync();
  assert.equal(scheduledTimers.size, 0, 'Disconnect during loadSnapshot must cancel active OAuth poll timer');
  assert.ok(clearedTimerIds.length >= 1, 'clearTimeout must be invoked when stopping OAuth poll on disconnect');
  assert.ok(byTestId(panel2.element, 'remote-bridge-disconnected-notice'));
  assert.equal(byTestId(panel2.element, 'server-editor-card'), null, 'Disconnect must close & scrub editor');
  // Reconnect and verify Smart Paste draft was scrubbed on disconnect
  snapResult = makeConnectedSnap();
  snapResult.globalConfig.servers[0].runtime = {
    status: 'MCP_SERVER_STATUS_NEEDS_AUTH',
    needsAuth: true,
    hasAuthToken: false,
  };
  byTestId(panel2.element, 'btn-retry-remote-bridge').click();
  await flushAsync();
  byTestId(panel2.element, 'btn-toggle-smart-paste').click();
  assert.equal(byTestId(panel2.element, 'smart-paste-input').value, '', 'Disconnect must scrub Smart Paste secret draft');
  assert.equal(panel2.handleEscape(), true);

  // Trigger disconnect via handleRetryHostRefresh (both returned and thrown ERR_REMOTE_HOST_NOT_CONNECTED) while OAuth poll is active
  for (const mode of ['returned', 'thrown']) {
    refreshResult = { ok: false, hostRefreshed: false, hostRefreshReason: 'ERR_TEMPORARY_REFRESH' };
    byTestId(panel2.element, 'btn-refresh').click();
    await flushAsync();
    assert.ok(byTestId(panel2.element, 'btn-retry-host-refresh'), `${mode}: retry host refresh button must appear`);
    byTestId(panel2.element, 'btn-auth-srv1').click();
    await flushAsync();
    assert.equal(scheduledTimers.size, 1, `${mode}: OAuth poll timer must be active before retryHostRefresh disconnect`);
    byTestId(panel2.element, 'btn-refresh').click();
    await flushAsync();
    if (mode === 'returned') {
      refreshResult = { ok: false, hostRefreshed: false, hostRefreshReason: 'ERR_REMOTE_HOST_NOT_CONNECTED' };
    } else {
      svc2.refreshHostMcpServers = async () => {
        throw Object.assign(new Error('ERR_REMOTE_HOST_NOT_CONNECTED'), { code: 'ERR_REMOTE_HOST_NOT_CONNECTED' });
      };
    }
    byTestId(panel2.element, 'btn-retry-host-refresh').click();
    await flushAsync();
    assert.equal(scheduledTimers.size, 0, `${mode}: handleRetryHostRefresh disconnect must cancel active OAuth poll timer`);
    assert.ok(byTestId(panel2.element, 'remote-bridge-disconnected-notice'), `${mode}: handleRetryHostRefresh disconnect must show disconnected notice`);
    // Restore connection for next iteration
    svc2.refreshHostMcpServers = async () => refreshResult;
    byTestId(panel2.element, 'btn-retry-remote-bridge').click();
    await flushAsync();
  }

  // Trigger disconnect inside applyReloadNotifyBanner() when refreshHostMcpServers returns ERR_REMOTE_HOST_NOT_CONNECTED,
  // when follow-up getSnapshot returns disconnect, AND when follow-up getSnapshot REJECTS with ERR_REMOTE_HOST_NOT_CONNECTED
  // (actual McpManagerService contract) while OAuth poll & editor are active
  for (const scenario of ['refreshReturnedDisconnect', 'followUpSnapDisconnect', 'followUpSnapReject']) {
    byTestId(panel2.element, 'btn-auth-srv1').click();
    await flushAsync();
    assert.equal(scheduledTimers.size, 1, `${scenario}: OAuth poll timer must be active before btn-refresh`);
    byTestId(panel2.element, 'btn-add-server').click();
    assert.ok(byTestId(panel2.element, 'server-editor-card'));
    rt2Toasts.length = 0;
    if (scenario === 'refreshReturnedDisconnect') {
      svc2.refreshHostMcpServers = async () => ({
        ok: false,
        code: 'ERR_REMOTE_HOST_NOT_CONNECTED',
        hostRefreshed: false,
        hostRefreshReason: 'ERR_REMOTE_HOST_NOT_CONNECTED',
      });
    } else if (scenario === 'followUpSnapDisconnect') {
      let snapCalls = 0;
      svc2.getSnapshot = async () => {
        snapCalls += 1;
        return snapCalls === 1 ? snapResult : disconnectedResult;
      };
      svc2.refreshHostMcpServers = async () => ({ ok: true, hostRefreshed: true });
    } else {
      let snapCalls = 0;
      svc2.getSnapshot = async () => {
        snapCalls += 1;
        if (snapCalls === 1) return snapResult;
        throw Object.assign(new Error('ERR_REMOTE_HOST_NOT_CONNECTED'), { code: 'ERR_REMOTE_HOST_NOT_CONNECTED' });
      };
      svc2.refreshHostMcpServers = async () => ({ ok: true, hostRefreshed: true });
    }
    byTestId(panel2.element, 'btn-refresh').click();
    await flushAsync();
    assert.equal(scheduledTimers.size, 0, `${scenario}: applyReloadNotifyBanner disconnect must stop OAuth poll timer`);
    assert.ok(byTestId(panel2.element, 'remote-bridge-disconnected-notice'), `${scenario}: must show disconnected notice`);
    assert.equal(byTestId(panel2.element, 'server-editor-card'), null, `${scenario}: must close & scrub editor`);
    assert.equal(
      rt2Toasts.filter((t) => t?.variant === 'success').length,
      0,
      `${scenario}: must NOT emit a false-positive success toast on disconnect`
    );
    svc2.getSnapshot = async () => snapResult;
    svc2.refreshHostMcpServers = async () => ({ ok: true, hostRefreshed: true });
    byTestId(panel2.element, 'btn-retry-remote-bridge').click();
    await flushAsync();
  }

  // Non-disconnect transient error on follow-up getSnapshot after host refresh must NOT falsely mark bridge disconnected
  {
    let snapCalls = 0;
    svc2.getSnapshot = async () => {
      snapCalls += 1;
      if (snapCalls === 1) return snapResult;
      throw new Error('transient_follow_up_err');
    };
    svc2.refreshHostMcpServers = async () => ({ ok: true, hostRefreshed: true });
    rt2Toasts.length = 0;
    byTestId(panel2.element, 'btn-refresh').click();
    await flushAsync();
    assert.equal(
      byTestId(panel2.element, 'remote-bridge-disconnected-notice'),
      null,
      'Non-disconnect transient follow-up getSnapshot error must not mark bridge disconnected'
    );
    assert.equal(rt2Toasts.filter((t) => t?.variant === 'success').length, 1);
    svc2.getSnapshot = async () => snapResult;
  }

  // Real-service contract regression: real McpManagerService + createHostBridgeConfigStore where bridge.refresh succeeds
  // and follow-up bridge.read(GLOBAL_MCP) returns status:'unavailable' -> getSnapshot() rejects ERR_REMOTE_HOST_NOT_CONNECTED
  {
    const realTimers = new Map();
    let realNextTimerId = 1;
    const realToasts = [];
    let globalReadCalls = 0;
    let disconnectNextFollowUpRead = false;
    const globalRaw = JSON.stringify({ mcpServers: { srv1: { url: 'https://srv1.example/mcp' } } }, null, 2);
    const globalSha = await sha256Hex(globalRaw);
    const bridgeCtx = {
      env: {
        surface: 'remote-web',
        capabilities: { hasConfigBridge: true, hasRemoteHostBridge: true },
      },
      configBridge: {
        scopes: [
          { scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw', supportsRefresh: true },
          { scopeId: HOST_CONFIG_SCOPES.PLUGIN_MCP, access: 'ro' },
          { scopeId: HOST_CONFIG_SCOPES.LEGACY_MCP, access: 'ro' },
        ],
        read: async (scopeId) => {
          if (scopeId === HOST_CONFIG_SCOPES.GLOBAL_MCP) {
            globalReadCalls += 1;
            if (disconnectNextFollowUpRead && globalReadCalls >= 3) {
              return { ok: false, status: 'unavailable', reason: 'ERR_REMOTE_HOST_NOT_CONNECTED' };
            }
            return { ok: true, status: 'ok', rawText: globalRaw, sha256: globalSha };
          }
          return { ok: true, status: 'missing' };
        },
        write: async () => ({ ok: true, currentSha256: globalSha }),
        refresh: async () => ({ ok: true, hostRefreshed: true }),
        invokeAction: async (_scope, action) => {
          if (action === 'get-states') {
            return {
              ok: true,
              servers: {
                srv1: { status: 'MCP_SERVER_STATUS_NEEDS_AUTH', toolCount: 0, hasAuthToken: false, needsAuth: true },
              },
            };
          }
          return {
            ok: true,
            serverName: 'srv1',
            mode: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT',
            authUrl: 'https://auth.example/start',
            opened: true,
          };
        },
      },
    };
    const rawRealSvc = new McpManagerService({
      configStore: createHostBridgeConfigStore(bridgeCtx),
      runtimeInspector: createHostBridgeRuntimeInspector(bridgeCtx),
      oauthPort: createHostBridgeOAuthPort(bridgeCtx),
    });
    const pendingRealOps = [];
    const trackOp = (promise) => {
      pendingRealOps.push(promise);
      return promise;
    };
    const settleRealUi = async () => {
      await flushAsync();
      while (pendingRealOps.length > 0) {
        const batch = pendingRealOps.splice(0, pendingRealOps.length);
        await Promise.allSettled(batch);
        await flushAsync();
      }
    };
    const realSvc = Object.create(rawRealSvc);
    realSvc.getSnapshot = (opts) => trackOp(rawRealSvc.getSnapshot(opts));
    realSvc.refreshHostMcpServers = () => trackOp(rawRealSvc.refreshHostMcpServers());
    realSvc.startServerOAuth = (opts) => trackOp(rawRealSvc.startServerOAuth(opts));
    const realRt = {
      readSavedLang: () => 'en',
      writeSavedLang: () => {},
      getSurface: () => 'remote-web',
      getConfigStoreMode: () => 'host-bridge',
      hasRemoteHostBridge: () => true,
      showToast: (toast) => realToasts.push(toast),
      confirm: async () => true,
      setTimeout: (fn) => {
        const id = realNextTimerId++;
        realTimers.set(id, fn);
        return id;
      },
      clearTimeout: (id) => {
        realTimers.delete(id);
      },
    };
    const realPanel = createNativeMcpPanel({ runtime: realRt, service: realSvc, doc: createFakeDoc() });
    await settleRealUi();
    // Initial mount read (#1) succeeded -> start OAuth polling + open editor with secret draft
    byTestId(realPanel.element, 'btn-auth-srv1').click();
    await settleRealUi();
    assert.equal(realTimers.size, 1, 'Real service: OAuth polling timer must be active before reload');
    byTestId(realPanel.element, 'btn-add-server').click();
    assert.ok(byTestId(realPanel.element, 'server-editor-card'));
    realToasts.length = 0;

    // btn-refresh triggers read (#2 OK) -> refresh (OK) -> follow-up read (#3 unavailable -> reject ERR_REMOTE_HOST_NOT_CONNECTED)
    disconnectNextFollowUpRead = true;
    byTestId(realPanel.element, 'btn-refresh').click();
    await settleRealUi();
    assert.ok(
      byTestId(realPanel.element, 'remote-bridge-disconnected-notice'),
      'Real service: follow-up getSnapshot reject after host refresh must show disconnected notice'
    );
    assert.equal(realTimers.size, 0, 'Real service: follow-up getSnapshot reject must stop active OAuth poll timer');
    assert.equal(byTestId(realPanel.element, 'server-editor-card'), null, 'Real service: must close & scrub editor');
    assert.equal(
      realToasts.filter((t) => t?.variant === 'success').length,
      0,
      'Real service: must NOT display success toast when follow-up getSnapshot rejects on disconnect'
    );
    realPanel.dispose();
  }

  // Verify scrubSensitiveState() via handleEscape() clears pastePreview (so plaintext secrets cannot be restored via Load into Editor)
  byTestId(panel2.element, 'btn-toggle-smart-paste').click();
  const spIn2 = byTestId(panel2.element, 'smart-paste-input');
  spIn2.value = '{"mcpServers":{"secPrev":{"url":"https://sec.example/mcp","headers":{"Authorization":"Bearer SECRET_PREVIEW_ESC"}}}}';
  spIn2.dispatch('input');
  byTestId(panel2.element, 'btn-preview-paste').click();
  await flushAsync();
  assert.ok(byTestId(panel2.element, 'paste-preview-entry'), 'Smart Paste preview must render before editor opens');
  byTestId(panel2.element, 'btn-add-server').click();
  assert.ok(byTestId(panel2.element, 'server-editor-card'));
  assert.equal(panel2.handleEscape(), true, 'handleEscape must close editor and scrub pastePreview & pasteInputDraft');
  assert.equal(byTestId(panel2.element, 'server-editor-card'), null);
  assert.equal(byTestId(panel2.element, 'paste-preview-entry'), null, 'handleEscape must scrub pastePreview containing plaintext secrets');
  assert.equal(byTestId(panel2.element, 'smart-paste-input').value, '', 'handleEscape must scrub smart-paste-input draft');

  panel2.dispose();
  assert.equal(panel2.element.children.length, 0, 'dispose must clear DOM tree');
}));

test('NMCP-TC-074C (Native Panel Per-Server Refresh Button, Busy State, Visibility-Aware isLoading Poll, Redacted Errors & Disconnect Unit): renders btn-refresh-<name> on enabled global servers only, refreshes metadata with bounded poll, handles auth/error/failure/retry/disconnect/dispose cleanly', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0011', async () => {
  const toasts = [];
  const timers = new Map();
  let nextTid = 1;
  let visible = true;
  let visibilityCb = null;
  let lang = 'ko';
  const refreshCalls = [];
  let refreshQueue = [];
  let snapQueue = [];
  let defaultSnap = {
    ok: true,
    runtimeLoading: false,
    globalConfig: {
      exists: true,
      displayPath: '~/.gemini/config/mcp_config.json',
      sha256: 'sha-1',
      malformed: false,
      servers: [
        {
          name: 'veridger',
          transport: 'streamable_http',
          disabled: false,
          spec: { url: 'https://ledger.example/mcp' },
          runtime: { status: 'MCP_SERVER_STATUS_READY', toolCount: 27, hasAuthToken: true, needsAuth: false, error: null },
        },
        {
          name: 'disabled_srv',
          transport: 'stdio',
          disabled: true,
          spec: { command: 'node', args: ['srv.js'] },
          runtime: null,
        },
      ],
      rawText: '{"mcpServers":{}}',
    },
    pluginServers: [],
    legacyImport: { exists: false, displayPath: '', servers: [] },
    collisions: { globalCollisions: [], pluginCollisions: [] },
  };

  const svc = {
    getSnapshot: async () => {
      const next = snapQueue.length > 0 ? snapQueue.shift() : defaultSnap;
      return typeof next === 'function' ? next() : next;
    },
    supportsServerRefresh: () => true,
    refreshHostMcpServer: async ({ serverName }) => {
      refreshCalls.push(serverName);
      const next = refreshQueue.shift();
      return typeof next === 'function' ? next(serverName) : next;
    },
    supportsHostRefresh: () => true,
    refreshHostMcpServers: async () => ({ ok: true, hostRefreshed: true }),
    supportsOAuth: () => true,
    startServerOAuth: async () => ({ ok: true }),
    disconnectServerOAuth: async () => ({ ok: true }),
  };

  const rt = {
    getSurface: () => 'desktop',
    getConfigStoreMode: () => 'host-bridge',
    hasRemoteHostBridge: () => true,
    readSavedLang: () => lang,
    resolveEffectiveLang: () => lang,
    writeSavedLang: (v) => { lang = v; },
    showToast: (t) => toasts.push(t),
    confirm: async () => true,
    isVisible: () => visible,
    onVisibilityChange: (cb) => {
      visibilityCb = cb;
      return () => { visibilityCb = null; };
    },
    setTimeout: (fn) => {
      const id = nextTid++;
      timers.set(id, fn);
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id);
    },
  };

  const panel = createNativeMcpPanel({
    runtime: rt,
    service: svc,
    doc: createFakeDoc(),
    serverRefreshPollIntervalMs: 10,
    serverRefreshPollMaxAttempts: 2,
  });
  await flushAsync();

  // 1. Enabled server has KO [갱신] button with aria-label/title; disabled server has none
  const refreshBtn = byTestId(panel.element, 'btn-refresh-veridger');
  assert.ok(refreshBtn, 'Enabled global server must render btn-refresh-veridger');
  assert.equal(refreshBtn.textContent, '갱신');
  assert.ok(refreshBtn.getAttribute('title').includes('veridger'));
  assert.ok(refreshBtn.getAttribute('aria-label').includes('veridger'));
  assert.equal(byTestId(panel.element, 'btn-refresh-disabled_srv'), null, 'Disabled server must not render refresh button');

  // 2. Click triggers busy state, ignores duplicate click, updates tool count badge (27 -> 37), shows success notice
  let releasePending;
  refreshQueue.push(
    () =>
      new Promise((resolve) => {
        releasePending = () => resolve({ ok: true, hostRefreshed: true, serverName: 'veridger' });
      })
  );
  snapQueue.push({
    ...defaultSnap,
    globalConfig: {
      ...defaultSnap.globalConfig,
      servers: [
        {
          ...defaultSnap.globalConfig.servers[0],
          runtime: { status: 'MCP_SERVER_STATUS_READY', toolCount: 37, hasAuthToken: true, needsAuth: false, error: null },
        },
        defaultSnap.globalConfig.servers[1],
      ],
    },
  });
  refreshBtn.click();
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  assert.equal(refreshCalls.length, 1, 'Duplicate click while refreshing must be ignored');
  const busyBtn = byTestId(panel.element, 'btn-refresh-veridger');
  assert.equal(busyBtn.textContent, '갱신 중…');
  assert.equal(busyBtn.disabled, true);
  assert.equal(busyBtn.getAttribute('aria-busy'), 'true');
  releasePending();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'status-badge-veridger').textContent.includes('37'));
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('도구 37개'));
  assert.equal(toasts.at(-1).variant, 'success');

  // 3. Post-refresh MCP_SERVER_STATUS_ERROR (redacted secret) and needsAuth emit warning (never false success)
  refreshQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push({
    ...defaultSnap,
    globalConfig: {
      ...defaultSnap.globalConfig,
      servers: [
        {
          ...defaultSnap.globalConfig.servers[0],
          runtime: { status: 'MCP_SERVER_STATUS_ERROR', toolCount: 0, hasAuthToken: true, needsAuth: false, error: 'HTTP 502 Authorization: Bearer SECRET_RT_44' },
        },
      ],
    },
  });
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'warning');
  assert.equal(toasts.at(-1).message.includes('SECRET_RT_44'), false, 'Runtime error toast must redact secrets');
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('서버 오류'));

  refreshQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push({
    ...defaultSnap,
    globalConfig: {
      ...defaultSnap.globalConfig,
      servers: [
        {
          ...defaultSnap.globalConfig.servers[0],
          runtime: { status: 'MCP_SERVER_STATUS_ERROR', toolCount: 0, hasAuthToken: false, needsAuth: true, error: null },
        },
      ],
    },
  });
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'warning');
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('인증 필요'));

  // 4. Visibility-aware bounded polling when runtimeLoading === true -> pauses when hidden, resumes when visible, completes on ready
  const pendingSnap = {
    ...defaultSnap,
    runtimeLoading: true,
    globalConfig: {
      ...defaultSnap.globalConfig,
      servers: [
        {
          ...defaultSnap.globalConfig.servers[0],
          runtime: { status: 'MCP_SERVER_STATUS_PENDING', toolCount: 0, hasAuthToken: true, needsAuth: false, error: null },
        },
      ],
    },
  };
  const readyAfterPollSnap = {
    ...defaultSnap,
    runtimeLoading: false,
    globalConfig: {
      ...defaultSnap.globalConfig,
      servers: [
        {
          ...defaultSnap.globalConfig.servers[0],
          runtime: { status: 'MCP_SERVER_STATUS_READY', toolCount: 42, hasAuthToken: true, needsAuth: false, error: null },
        },
      ],
    },
  };
  refreshQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push(pendingSnap, readyAfterPollSnap);
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  assert.equal(timers.size, 1, 'runtimeLoading=true must start bounded server refresh poller');
  visible = false;
  visibilityCb({ visible: false });
  assert.equal(timers.size, 0, 'Hidden visibility must pause server refresh poll timer');
  visible = true;
  visibilityCb({ visible: true });
  await flushAsync();
  assert.equal(timers.size, 0);
  assert.ok(byTestId(panel.element, 'status-badge-veridger').textContent.includes('42'));
  assert.equal(toasts.at(-1).variant, 'success');

  // 5. Multi-tick loading poll (still loading -> ready) and maxAttempts timeout (pending -> error -> timeout)
  refreshQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push(pendingSnap, pendingSnap, readyAfterPollSnap);
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  for (let i = 0; i < 2; i += 1) {
    for (const [tid, fn] of [...timers.entries()]) {
      timers.delete(tid);
      fn();
    }
    await flushAsync();
  }
  assert.equal(timers.size, 0);
  assert.equal(toasts.at(-1).variant, 'success');

  refreshQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push(pendingSnap, pendingSnap, { ok: false, errors: ['transient'] });
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  for (let i = 0; i < 2; i += 1) {
    for (const [tid, fn] of [...timers.entries()]) {
      timers.delete(tid);
      fn();
    }
    await flushAsync();
  }
  assert.equal(timers.size, 0);
  assert.ok(byTestId(panel.element, 'status-banner').textContent.includes('계속 불러오는 중'));

  // 6. Refresh failure with secret redaction + retry button & toast action + stale-retry guard + thrown error + post-refresh getSnapshot error
  lang = 'en';
  panel.syncLang();
  refreshQueue.push(
    { ok: false, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_TIMEOUT token=SECRET_FAIL_77' },
    { ok: true, hostRefreshed: true, serverName: 'veridger' }
  );
  snapQueue.push(defaultSnap);
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  assert.equal(byTestId(panel.element, 'status-banner').textContent.includes('SECRET_FAIL_77'), false);
  const retryBtn = byTestId(panel.element, 'btn-retry-server-refresh');
  assert.ok(retryBtn, 'Failed server refresh banner must offer retry button');
  assert.ok(toasts.at(-1).action, 'Failed server refresh toast must offer retry action');
  retryBtn.click();
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'success');

  // Legacy fallback service exposing only supportsHostRefresh/refreshHostMcpServers (no refreshHostMcpServer)
  let legacyNativeRefreshCalls = 0;
  const legacyNativePanel = createNativeMcpPanel({
    runtime: rt,
    service: {
      getSnapshot: async () => defaultSnap,
      supportsHostRefresh: () => true,
      refreshHostMcpServers: async () => {
        legacyNativeRefreshCalls += 1;
        return { ok: true, hostRefreshed: true };
      },
    },
    doc: createFakeDoc(),
  });
  await flushAsync();
  byTestId(legacyNativePanel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  assert.equal(legacyNativeRefreshCalls, 1, 'Legacy service without refreshHostMcpServer must fall back to refreshHostMcpServers');
  legacyNativePanel.dispose();

  // Post-refresh getSnapshot non-disconnect error must NOT emit false success
  const prevSuccessCount = toasts.filter((t) => t.variant === 'success').length;
  refreshQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push({ ok: false, errors: ['temporary read failure'] });
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  assert.equal(toasts.filter((t) => t.variant === 'success').length, prevSuccessCount, 'Post-refresh getSnapshot error must not emit success toast');
  assert.equal(toasts.at(-1).variant, 'warning');

  // Thrown non-disconnect error
  refreshQueue.push(() => Promise.reject(new Error('timeout token=SECRET_EX_55')));
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  assert.equal(byTestId(panel.element, 'status-banner').textContent.includes('SECRET_EX_55'), false);

  // 7. Remote Bridge disconnect returned, thrown, and post-refresh getSnapshot disconnect all transition to disconnected & clear timers
  refreshQueue.push({ ok: false, hostRefreshed: false, code: 'ERR_REMOTE_HOST_NOT_CONNECTED', errors: ['offline'] });
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'remote-bridge-disconnected-notice'));

  // Recover & test post-refresh getSnapshot disconnect
  snapQueue.push(defaultSnap);
  byTestId(panel.element, 'btn-retry-remote-bridge').click();
  await flushAsync();
  refreshQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push(() => Promise.reject(new Error('ERR_REMOTE_HOST_NOT_CONNECTED')));
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'remote-bridge-disconnected-notice'));
  assert.equal(timers.size, 0);

  // Recover & test thrown disconnect + dispose during active poll
  snapQueue.push(defaultSnap);
  byTestId(panel.element, 'btn-retry-remote-bridge').click();
  await flushAsync();
  refreshQueue.push(() => Promise.reject(new Error('ERR_REMOTE_HOST_NOT_CONNECTED')));
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  assert.ok(byTestId(panel.element, 'remote-bridge-disconnected-notice'));

  snapQueue.push(defaultSnap);
  byTestId(panel.element, 'btn-retry-remote-bridge').click();
  await flushAsync();
  refreshQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push(pendingSnap);
  byTestId(panel.element, 'btn-refresh-veridger').click();
  await flushAsync();
  assert.equal(timers.size, 1);
  panel.dispose();
  assert.equal(timers.size, 0, 'dispose() must cancel active server refresh poll timer');

  // 8. Remote draft mode omits per-server refresh button
  const draftPanel = createNativeMcpPanel({
    runtime: { ...rt, getConfigStoreMode: () => 'remote-draft' },
    service: svc,
    mode: 'remote-draft',
    doc: createFakeDoc(),
  });
  await flushAsync();
  assert.equal(byTestId(draftPanel.element, 'btn-refresh-veridger'), null, 'Remote draft mode must not render refresh button');
  draftPanel.dispose();
}));
