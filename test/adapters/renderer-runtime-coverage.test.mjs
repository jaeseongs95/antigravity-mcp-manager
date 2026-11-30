import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HOST_CONFIG_SCOPES,
  REMOTE_HOST_NOT_CONNECTED_CODE,
  createHostBridgeConfigStore,
  isRemoteBridgeDisconnectedReason,
  resolveHostConfigBridge,
} from '../../src/adapters/antigravity/renderer/host-config-store.mjs';
import {
  LANG_STORAGE_KEY,
  assertAddonContextV3,
  createHostRuntime,
  normalizeLangCode,
} from '../../src/adapters/antigravity/renderer/host-runtime.mjs';
import {
  STORAGE_DRAFT_KEY,
  createStorageDraftConfigStore,
} from '../../src/adapters/antigravity/renderer/storage-draft-config-store.mjs';
import {
  buildQuickPanelSchema,
  createMcpV3Shell,
} from '../../src/adapters/antigravity/renderer/mcp-v3-shell.mjs';
import { ERROR_CODES } from '../../src/core/model.mjs';

function flushAsync(ticks = 6) {
  let p = Promise.resolve();
  for (let i = 0; i < ticks; i += 1) {
    p = p.then(() => new Promise((r) => setImmediate(r)));
  }
  return p;
}

function makeFakeElement(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [],
    parentNode: null,
    attrs: new Map(),
    listeners: new Map(),
    style: {},
    className: '',
    textContent: '',
    get firstChild() {
      return this.children[0] || null;
    },
    appendChild(child) {
      if (!child) return child;
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      return child;
    },
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    },
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    },
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    },
  };
  return el;
}

function makeFakeDoc() {
  return {
    body: makeFakeElement('body'),
    createElement: (tag) => makeFakeElement(tag),
    createTextNode: (t) => ({ textContent: String(t) }),
  };
}

function makeBaseCtx(overrides = {}) {
  const storageListeners = [];
  const themeListeners = [];
  const localeListeners = [];
  const eventListeners = new Map();
  const disposeCallbacks = [];
  const kv = new Map();
  const ac = new AbortController();

  const ctx = {
    apiVersion: 3,
    meta: { pluginId: 'antigravity-mcp-manager', displayName: 'Antigravity MCP Manager', version: '4.3.4', trustLevel: 'trusted' },
    env: {
      surface: 'remote-web',
      layoutMode: 'desktop',
      capabilities: {
        hasConfigBridge: true,
        hasRemoteHostBridge: true,
      },
    },
    i18n: {
      getLocale: () => 'en-US',
      t: (k) => k,
      onDidChange: (cb) => {
        localeListeners.push(cb);
        return () => {};
      },
    },
    theme: {
      getMode: () => 'dark',
      onDidChange: (cb) => {
        themeListeners.push(cb);
        return () => {};
      },
    },
    events: {
      on: (ev, cb) => {
        if (!eventListeners.has(ev)) eventListeners.set(ev, []);
        eventListeners.get(ev).push(cb);
        return () => {};
      },
    },
    storage: {
      get: async (k) => kv.get(k),
      set: async (k, v) => {
        kv.set(k, v);
        return true;
      },
      onDidChange: (cb) => {
        storageListeners.push(cb);
        return () => {};
      },
    },
    ui: {
      openPanel: () => ({ update() {}, close() {}, setTitle() {} }),
      openModal: () => ({ bodyEl: makeFakeElement('div'), close() {}, setTitle() {} }),
      openPopup: () => ({ close() {} }),
      registerSettingsPage: () => ({ open() {}, update() {}, dispose() {} }),
      registerStatusItem: () => ({ update() {}, dispose() {} }),
      registerSectionAction: () => ({ update() {}, dispose() {} }),
      registerCommand: () => ({ unregister() {} }),
      showToast: () => ({ id: 't', dismiss() {} }),
      confirm: async () => true,
    },
    lifecycle: {
      signal: ac.signal,
      onDispose: (fn) => disposeCallbacks.push(fn),
      addManagedListener: () => () => {},
      runSafe: (fn) => fn(),
    },
    ...overrides,
  };
  return { ctx, storageListeners, themeListeners, localeListeners, eventListeners, disposeCallbacks, kv, ac };
}

test('NMCP-TC-045 (Host Config Store Unit): covers all scope checks, error code mappings, invalid payloads, plugin/legacy edge cases, and remote disconnected errors', async () => {
  assert.equal(isRemoteBridgeDisconnectedReason(null), false);
  assert.equal(isRemoteBridgeDisconnectedReason({ code: REMOTE_HOST_NOT_CONNECTED_CODE }), true);
  assert.equal(isRemoteBridgeDisconnectedReason('ERR_REMOTE_CONFIG_BRIDGE_OFFLINE'), true);

  // resolveHostConfigBridge negative guards
  assert.equal(resolveHostConfigBridge(null), null);
  assert.equal(resolveHostConfigBridge({ env: { capabilities: { hasConfigBridge: false } } }), null);
  assert.equal(resolveHostConfigBridge({ env: { capabilities: { hasConfigBridge: true } }, configBridge: null }), null);
  assert.equal(resolveHostConfigBridge({ env: { capabilities: { hasConfigBridge: true } }, configBridge: {} }), null);
  assert.equal(
    resolveHostConfigBridge({
      env: { capabilities: { hasConfigBridge: true } },
      configBridge: {
        scopes: [{ scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'ro' }],
        read: async () => ({}),
        write: async () => ({}),
      },
    }),
    null
  );
  assert.throws(() => createHostBridgeConfigStore({}), TypeError);

  let readImpl = async () => null;
  let writeImpl = async () => null;
  const store = createHostBridgeConfigStore({
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: {
      scopes: [
        { scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw' },
        { scopeId: HOST_CONFIG_SCOPES.PLUGIN_MCP, access: 'ro' },
        { scopeId: HOST_CONFIG_SCOPES.LEGACY_MCP, access: 'ro' },
      ],
      read: (s) => readImpl(s),
      write: (s, t, o) => writeImpl(s, t, o),
    },
  });

  // readGlobalConfig error branches
  await assert.rejects(() => store.readGlobalConfig(), /invalid response/);
  readImpl = async () => ({ status: 'unavailable', reason: REMOTE_HOST_NOT_CONNECTED_CODE });
  await assert.rejects(() => store.readGlobalConfig(), (e) => e.code === REMOTE_HOST_NOT_CONNECTED_CODE);
  readImpl = async () => ({ status: 'error', reason: 'BOOM_READ' });
  await assert.rejects(() => store.readGlobalConfig(), /BOOM_READ/);
  readImpl = async () => ({ status: 'ok', rawText: null, data: null });
  await assert.rejects(() => store.readGlobalConfig(), /ERR_CONFIG_EMPTY_PAYLOAD/);

  // writeGlobalConfig error mappings + invalid response + thrown error
  writeImpl = async () => null;
  assert.equal((await store.writeGlobalConfig({ rawText: '{}', expectedSha256: null })).code, ERROR_CODES.IO_ERROR);

  const mapCases = [
    ['', ERROR_CODES.IO_ERROR],
    ['ERR_REMOTE_TRANSPORT_UNAVAILABLE', REMOTE_HOST_NOT_CONNECTED_CODE],
    ['ERR_CONFIG_CAS_CONFLICT', ERROR_CODES.CONFLICT],
    ['ERR_CONFIG_LOCK_BUSY', ERROR_CODES.LOCK_BUSY],
    ['ERR_CONFIG_INVALID_JSON', ERROR_CODES.VALIDATION_ERROR],
    ['ERR_CONFIG_SYMLINK_FORBIDDEN', ERROR_CODES.WRITE_JAIL_VIOLATION],
    ['ERR_CONFIG_SCOPE_READ_ONLY:custom', ERROR_CODES.WRITE_JAIL_VIOLATION],
    ['CUSTOM_UNKNOWN_CODE', 'CUSTOM_UNKNOWN_CODE'],
  ];
  for (const [reason, expectedCode] of mapCases) {
    writeImpl = async () => ({ ok: false, reason, currentSha256: 'abc' });
    const out = await store.writeGlobalConfig({ rawText: '{}', expectedSha256: null });
    assert.equal(out.ok, false);
    assert.equal(out.code, expectedCode);
  }
  writeImpl = async () => {
    throw new Error('ERR_CONFIG_LOCK_BUSY');
  };
  assert.equal((await store.writeGlobalConfig({ rawText: '{}', expectedSha256: null })).code, ERROR_CODES.LOCK_BUSY);

  // readPluginConfigs edge cases (invalid, unavailable, error, bad items, workspace/global)
  readImpl = async () => null;
  await assert.rejects(() => store.readPluginConfigs(), /invalid response/);
  readImpl = async () => ({ status: 'unavailable', reason: 'ERR_REMOTE_HOST_NOT_CONNECTED' });
  await assert.rejects(() => store.readPluginConfigs(), (e) => e.code === REMOTE_HOST_NOT_CONNECTED_CODE);
  readImpl = async () => ({ status: 'error', reason: 'PLUGIN_ERR' });
  await assert.rejects(() => store.readPluginConfigs(), /PLUGIN_ERR/);
  readImpl = async () => ({
    status: 'ok',
    items: [
      null,
      { status: 'error', pluginId: 'global:skip' },
      { status: 'ok', pluginId: 'global:empty', rawText: null, data: null },
      { status: 'ok', pluginId: '   ', rawText: '{}' },
      { status: 'ok', pluginId: 'global:', rawText: '{}' },
      { status: 'ok', pluginId: 'bare-dir', data: { mcpServers: {} } },
      { status: 'ok', pluginId: 'workspace:ws-plug', rawText: '{"mcpServers":{}}' },
    ],
  });
  const plugs = await store.readPluginConfigs();
  assert.equal(plugs.length, 2);
  assert.equal(plugs[0].pluginId, 'global:bare-dir');
  assert.equal(plugs[1].pluginScope, 'workspace');

  // readLegacyConfig edge cases (null rawText, thrown error)
  readImpl = async () => ({ status: 'ok', rawText: null, data: null });
  assert.equal((await store.readLegacyConfig()).exists, false);
  readImpl = async () => {
    throw new Error('legacy fail');
  };
  assert.equal((await store.readLegacyConfig()).exists, false);

  // Store without plugin/legacy scopes declared returns empty cleanly
  const minimalStore = createHostBridgeConfigStore({
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: {
      scopes: [{ scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw' }],
      read: async () => ({ status: 'missing' }),
      write: async () => ({ ok: true }),
    },
  });
  assert.deepEqual(await minimalStore.readPluginConfigs(), []);
  assert.equal((await minimalStore.readLegacyConfig()).exists, false);
});

test('NMCP-TC-046 (Host Runtime & Storage Draft Unit): covers assertAddonContextV3 guards, runtime fallbacks, locale/storage sync, and storage draft errors', async () => {
  assert.equal(normalizeLangCode('ko_KR'), 'ko');
  assert.equal(normalizeLangCode('en-GB'), 'en');
  assert.equal(normalizeLangCode('fr-FR'), '');

  assert.throws(() => assertAddonContextV3(null), /ERR_MISSING_ADDON_CONTEXT_V3/);
  assert.throws(() => assertAddonContextV3({ apiVersion: 2 }), /ERR_UNSUPPORTED_ADDON_API_VERSION/);
  assert.throws(() => assertAddonContextV3({ apiVersion: 3 }), /ERR_INVALID_ADDON_CONTEXT_V3:meta/);
  const { ctx: badUi } = makeBaseCtx();
  delete badUi.ui.confirm;
  assert.throws(() => assertAddonContextV3(badUi), /ERR_INVALID_ADDON_CONTEXT_V3:ui\.confirm/);
  const { ctx: badSt } = makeBaseCtx();
  delete badSt.storage.set;
  assert.throws(() => assertAddonContextV3(badSt), /ERR_INVALID_ADDON_CONTEXT_V3:storage\.set/);
  const { ctx: badLc } = makeBaseCtx();
  delete badLc.lifecycle.onDispose;
  assert.throws(() => assertAddonContextV3(badLc), /ERR_INVALID_ADDON_CONTEXT_V3:lifecycle\.onDispose/);

  // Runtime error fallbacks
  const { ctx, storageListeners, localeListeners } = makeBaseCtx({
    i18n: {
      getLocale: () => {
        throw new Error('locale err');
      },
      onDidChange: (cb) => {
        localeListeners.push(cb);
        return () => {};
      },
    },
    storage: {
      get: async () => {
        throw new Error('read err');
      },
      set: () => {
        throw new Error('sync set err');
      },
      onDidChange: (cb) => {
        storageListeners.push(cb);
        return () => {};
      },
    },
    ui: {
      ...makeBaseCtx().ctx.ui,
      showToast: () => {
        throw new Error('toast err');
      },
      confirm: async () => {
        throw new Error('confirm err');
      },
    },
    lifecycle: {
      onDispose: () => {},
    },
  });
  const doc = makeFakeDoc();
  const rt = createHostRuntime({ ctx, doc });
  assert.equal(await rt.loadSavedLang(), 'en');
  assert.equal(rt.readSavedLang(), '');
  assert.equal(rt.writeSavedLang('invalid'), false);
  assert.equal(rt.writeSavedLang('ko'), false); // sync throw caught
  assert.equal(rt.readSavedLang(), 'ko');
  const styleEl = rt.createStyleElementSafe('.x{}');
  assert.equal(styleEl.tagName, 'STYLE');
  assert.equal(rt.showToast({ message: 'x' }).id, '');
  assert.equal(await rt.confirm({ title: 'x' }), true);
  assert.equal(typeof rt.addManagedListener(null, 'click', () => {}), 'function');
  assert.equal(rt.runSafe(() => 42), 42);

  const storageEvents = [];
  rt.onStorageChange((e) => storageEvents.push(e));
  storageListeners[0]({ key: LANG_STORAGE_KEY, newValue: 'en' });
  assert.equal(rt.readSavedLang(), 'en');
  assert.equal(storageEvents.length, 1);

  const localeEvents = [];
  rt.onLocaleChange((l) => localeEvents.push(l));
  localeListeners[0]('ko-KR');
  assert.equal(rt.readSavedLang(), 'ko');
  assert.deepEqual(localeEvents, ['ko']);

  // StorageDraftConfigStore error branches
  assert.throws(() => createStorageDraftConfigStore(null), TypeError);
  let storedVal = { mcpServers: { legacyShape: { url: 'https://x.example/mcp' } } };
  let setBehavior = () => false;
  const draftStore = createStorageDraftConfigStore({
    get: async () => storedVal,
    set: async (_k, v) => setBehavior(v),
  });
  const snap = await draftStore.readGlobalConfig();
  assert.equal(snap.exists, true);
  assert.ok(snap.rawText.includes('legacyShape'));

  // set returning false -> IO_ERROR
  const failFalse = await draftStore.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: snap.sha256 });
  assert.equal(failFalse.code, ERROR_CODES.IO_ERROR);

  // set throwing QUOTA -> VALIDATION_ERROR, generic -> IO_ERROR
  setBehavior = () => {
    throw new Error('QUOTA_EXCEEDED');
  };
  const failQuota = await draftStore.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: snap.sha256 });
  assert.equal(failQuota.code, ERROR_CODES.VALIDATION_ERROR);

  setBehavior = () => {
    throw new Error('DISK_FAIL');
  };
  const failDisk = await draftStore.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: snap.sha256 });
  assert.equal(failDisk.code, ERROR_CODES.IO_ERROR);

  assert.deepEqual(await draftStore.readPluginConfigs(), []);
  assert.equal((await draftStore.readLegacyConfig()).exists, false);
});

test('NMCP-TC-047 (MCP v3 Shell Unit): covers quick toggle errors/conflicts/disconnects, panel/modal/settings lifecycle, locale/storage/theme/bridge events, and disposal', async () => {
  const { ctx, storageListeners, themeListeners, localeListeners, eventListeners, ac } = makeBaseCtx();
  const toasts = [];
  let panelOpts = null;
  let modalOpts = null;
  let settingsSpec = null;
  const cmdSpecs = new Map();
  let statusSpec = null;
  let sectionSpec = null;
  let throwOnHandleUpdate = false;

  ctx.ui.showToast = (t) => {
    toasts.push(t);
    return { id: 't', dismiss() {} };
  };
  ctx.ui.openPanel = (opts) => {
    panelOpts = opts;
    return {
      update() {
        if (throwOnHandleUpdate) throw new Error('closed');
      },
      setTitle() {
        if (throwOnHandleUpdate) throw new Error('closed');
      },
      close() {
        if (throwOnHandleUpdate) throw new Error('closed');
        if (opts.onClose) opts.onClose();
      },
    };
  };
  ctx.ui.openModal = (opts) => {
    modalOpts = opts;
    return {
      bodyEl: makeFakeElement('div'),
      setTitle() {
        if (throwOnHandleUpdate) throw new Error('closed');
      },
      close() {
        if (throwOnHandleUpdate) throw new Error('closed');
        if (opts.onClose) opts.onClose();
      },
    };
  };
  ctx.ui.registerStatusItem = (spec) => {
    statusSpec = spec;
    return {
      update() {
        if (throwOnHandleUpdate) throw new Error('disposed');
      },
      dispose() {},
    };
  };
  ctx.ui.registerSectionAction = (spec) => {
    sectionSpec = spec;
    return {
      update() {
        if (throwOnHandleUpdate) throw new Error('disposed');
      },
      dispose() {},
    };
  };
  ctx.ui.registerSettingsPage = (spec) => {
    settingsSpec = spec;
    return { open: () => 'opened-settings', update() {}, dispose() {} };
  };
  ctx.ui.registerCommand = (id, spec) => {
    cmdSpecs.set(id, spec);
    return { unregister() {} };
  };

  let snapQueue = [
    {
      ok: true,
      globalConfig: {
        exists: true,
        sha256: 's1',
        servers: [{ name: 'a', transport: 'streamable_http', disabled: false, spec: { url: 'https://a.example/mcp' } }],
      },
      pluginServers: [],
    },
  ];
  let toggleQueue = [];

  const runtime = createHostRuntime({ ctx, doc: makeFakeDoc() });
  const fakeService = {
    getSnapshot: async () => {
      const next = snapQueue.length > 1 ? snapQueue.shift() : snapQueue[0];
      return typeof next === 'function' ? next() : next;
    },
    toggleServerDisabled: async () => {
      const next = toggleQueue.length ? toggleQueue.shift() : { ok: true };
      return typeof next === 'function' ? next() : next;
    },
  };
  const wrappedRuntime = {
    ...runtime,
    createConfigService: () => fakeService,
  };

  // Exercise buildQuickPanelSchema in remote-bridge-disconnected & error states
  const discSchema = buildQuickPanelSchema({
    snapshot: null,
    mode: 'remote-bridge-disconnected',
    surface: 'remote-web',
    lang: 'ko',
    errorMessage: '',
    remoteBridgeConnected: false,
  });
  assert.ok(discSchema.tree);

  const shell = createMcpV3Shell({ runtime: wrappedRuntime, doc: makeFakeDoc() });
  shell.start();
  await flushAsync();

  // Trigger status item click -> opens Quick Panel, then re-open to test replacing previous handle
  statusSpec.onClick({ anchorEl: makeFakeElement('button') });
  await flushAsync();
  statusSpec.onClick({});
  await flushAsync();

  // Trigger Quick Panel onChange (lang switch)
  panelOpts.onChange({ field: 'lang', value: 'ko' });
  panelOpts.onChange({ field: 'lang', value: 'en' });

  // Open Full Modal via sectionAction, re-open to test previous close, render Settings Page twice
  sectionSpec.onClick();
  await flushAsync();
  shell.openFullModal();
  await flushAsync();

  const settingsCanvas = makeFakeElement('div');
  const settingsOverlay = { kind: 'inline-settings', setTitle() {} };
  settingsSpec.render(settingsCanvas, settingsOverlay);
  await flushAsync();
  settingsSpec.render(settingsCanvas, settingsOverlay);
  await flushAsync();
  assert.equal(shell.openSettingsPage(), 'opened-settings');

  // Quick toggle: CONFLICT, remote-disconnected code, !ok, ok, thrown remote-disconnected, thrown generic
  toggleQueue.push(
    { ok: false, code: 'CONFLICT' },
    { ok: false, code: REMOTE_HOST_NOT_CONNECTED_CODE, errors: [REMOTE_HOST_NOT_CONNECTED_CODE] },
    { ok: false, errors: ['toggle failed'] },
    { ok: true },
    () => Promise.reject(new Error(REMOTE_HOST_NOT_CONNECTED_CODE)),
    () => Promise.reject(new Error('unexpected boom'))
  );
  for (let i = 0; i < 6; i += 1) {
    panelOpts.onAction({ actionId: 'toggle-server', payload: { name: 'a', disabled: true } });
    await flushAsync();
  }
  assert.ok(toasts.some((t) => t.variant === 'warning'));
  assert.ok(toasts.some((t) => t.variant === 'error'));
  assert.ok(toasts.some((t) => t.variant === 'success'));

  // Quick panel open-full-editor action
  panelOpts.onAction({ actionId: 'open-full-editor' });
  await flushAsync();

  // Snapshot errors: !ok normal, !ok disconnected, thrown disconnected, thrown generic
  snapQueue = [
    { ok: false, errors: ['bad snap'] },
    { ok: false, code: REMOTE_HOST_NOT_CONNECTED_CODE },
    () => Promise.reject(new Error(REMOTE_HOST_NOT_CONNECTED_CODE)),
    () => Promise.reject(new Error('snap crash')),
    { ok: true, globalConfig: { exists: true, sha256: 's2', servers: [{ name: 'srv1', disabled: false }] }, pluginServers: [] },
  ];
  for (let i = 0; i < 5; i += 1) {
    await shell.refreshSnapshot();
  }

  // Regression guard for F12: Quick Panel refresh action must NOT emit a false-positive success toast
  // when getSnapshot() returns { ok: false } or throws AFTER a prior successful snapshot
  statusSpec.onClick({});
  await flushAsync();
  toasts.length = 0;
  snapQueue = [
    { ok: false, errors: ['Disk read failed'] },
    { ok: false, errors: [] },
    () => Promise.reject(new Error('IO crash')),
    { ok: true, globalConfig: { exists: true, sha256: 's3', servers: [{ name: 'srv1', disabled: false }] }, pluginServers: [] },
  ];
  // 1) { ok: false, errors: ['Disk read failed'] } -> 0 success toasts
  panelOpts.onAction({ actionId: 'refresh' });
  await flushAsync();
  assert.equal(toasts.filter((t) => t.variant === 'success').length, 0, 'Failed reload ({ ok: false }) after prior ok snapshot must not emit success toast');
  // 2) { ok: false, errors: [] } -> 0 success toasts
  panelOpts.onAction({ actionId: 'refresh' });
  await flushAsync();
  assert.equal(toasts.filter((t) => t.variant === 'success').length, 0, 'Failed reload with empty errors array must not emit success toast');
  // 3) getSnapshot() throws -> 0 success toasts
  panelOpts.onAction({ actionId: 'refresh' });
  await flushAsync();
  assert.equal(toasts.filter((t) => t.variant === 'success').length, 0, 'Rejected reload after prior ok snapshot must not emit success toast');
  // 4) Subsequent successful reload -> 1 success toast
  panelOpts.onAction({ actionId: 'refresh' });
  await flushAsync();
  assert.equal(toasts.filter((t) => t.variant === 'success').length, 1, 'Recovered reload must emit success toast');

  // Trigger storage/theme/locale/remote-bridge events + handle errors during syncAllUi
  throwOnHandleUpdate = true;
  storageListeners.forEach((fn) => fn({ key: LANG_STORAGE_KEY, newValue: 'ko' }));
  storageListeners.forEach((fn) => fn({ key: STORAGE_DRAFT_KEY, newValue: {} }));
  themeListeners.forEach((fn) => fn('light'));
  localeListeners.forEach((fn) => fn('en-US'));
  (eventListeners.get('host:remote-bridge-changed') || []).forEach((fn) => fn({ connected: true }));
  await flushAsync();

  // Close settings & modal callbacks, then trigger abort -> dispose (also test open-full-modal & dispose while handles active)
  shell.openFullModal();
  await flushAsync();
  statusSpec.onClick({});
  await flushAsync();
  // Trigger update throw on quickPanelHandle during refresh
  throwOnHandleUpdate = true;
  await shell.refreshSnapshot();
  // Re-open full modal while fullModalPanel is active (tests lines 487-489)
  throwOnHandleUpdate = false;
  shell.openFullModal();
  await flushAsync();
  // Dispose while fullModalPanel, settingsCanvasPanel, quickPanelHandle are active (tests lines 603-621)
  ac.abort();
  await flushAsync();
  // Double dispose is no-op
  shell.dispose();
  assert.equal(shell.openSettingsPage(), null);
});
