import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HOST_CONFIG_SCOPES,
  HOST_MCP_ACTIONS,
  REMOTE_HOST_NOT_CONNECTED_CODE,
  createHostBridgeConfigStore,
  createHostBridgeOAuthPort,
  createHostBridgeRuntimeInspector,
  isRemoteBridgeDisconnectedReason,
  isSafeOAuthUrl,
  resolveHostConfigBridge,
} from '../../src/adapters/antigravity/renderer/host-config-store.mjs';
import {
  LANG_STORAGE_KEY,
  assertAddonContextV3,
  createHostRuntime,
  createVisibilityAwarePoller,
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
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('INT');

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
      addManagedListener: (target, type, fn, opts) => {
        if (target && typeof target.addEventListener === 'function') {
          target.addEventListener(type, fn, opts);
          return () => target.removeEventListener(type, fn, opts);
        }
        return () => {};
      },
      runSafe: (fn) => fn(),
    },
    ...overrides,
  };
  return { ctx, storageListeners, themeListeners, localeListeners, eventListeners, disposeCallbacks, kv, ac };
}

test('NMCP-TC-045 (Host Config Store Unit): covers all scope checks, error code mappings, invalid payloads, plugin/legacy edge cases, and remote disconnected errors', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0003', async () => {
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
    ['ERR_CONFIG_BACKUP_LIST_FAILED', 'ERR_CONFIG_BACKUP_LIST_FAILED'],
    ['CUSTOM_UNKNOWN_CODE', ERROR_CODES.IO_ERROR],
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
}));

test('NMCP-TC-046 (Host Runtime & Storage Draft Unit): covers assertAddonContextV3 guards, runtime fallbacks, locale/storage sync, and storage draft errors', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0004', async () => {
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
  assert.equal(await rt.confirm({ title: 'x' }), false);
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

  // set throwing structured ERR_STORAGE_QUOTA_EXCEEDED -> VALIDATION_ERROR; uncoded QUOTA message & generic -> IO_ERROR
  setBehavior = () => {
    const err = new Error('QUOTA_EXCEEDED');
    err.code = 'ERR_STORAGE_QUOTA_EXCEEDED';
    throw err;
  };
  const failQuota = await draftStore.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: snap.sha256 });
  assert.equal(failQuota.code, ERROR_CODES.VALIDATION_ERROR);

  setBehavior = () => {
    throw new Error('QUOTA_EXCEEDED');
  };
  const failUncodedQuota = await draftStore.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: snap.sha256 });
  assert.equal(failUncodedQuota.code, ERROR_CODES.IO_ERROR);

  setBehavior = () => {
    throw new Error('DISK_FAIL');
  };
  const failDisk = await draftStore.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: snap.sha256 });
  assert.equal(failDisk.code, ERROR_CODES.IO_ERROR);

  assert.deepEqual(await draftStore.readPluginConfigs(), []);
  assert.equal((await draftStore.readLegacyConfig()).exists, false);
}));

test('NMCP-TC-047 (MCP v3 Shell Unit): covers quick toggle errors/conflicts/disconnects, panel/modal/settings lifecycle, locale/storage/theme/bridge events, and disposal', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0005', async () => {
  const { ctx, storageListeners, themeListeners, localeListeners, eventListeners, ac } = makeBaseCtx();
  const toasts = [];
  let panelOpts = null;
  let modalOpts = null;
  let settingsSpec = null;
  const cmdSpecs = new Map();
  let statusSpec = null;
  let sectionSpec = null;
  let throwOnHandleUpdate = false;

  const panelHandles = [];
  const modalHandles = [];
  const cmdHandles = [];
  let statusHandle = null;
  let sectionHandle = null;
  let settingsHandle = null;
  const unsubCounts = { storage: 0, theme: 0, locale: 0, events: 0 };

  ctx.storage.onDidChange = (cb) => {
    storageListeners.push(cb);
    return () => {
      unsubCounts.storage += 1;
    };
  };
  ctx.theme.onDidChange = (cb) => {
    themeListeners.push(cb);
    return () => {
      unsubCounts.theme += 1;
    };
  };
  ctx.i18n.onDidChange = (cb) => {
    localeListeners.push(cb);
    return () => {
      unsubCounts.locale += 1;
    };
  };
  ctx.events.on = (ev, cb) => {
    if (!eventListeners.has(ev)) eventListeners.set(ev, []);
    eventListeners.get(ev).push(cb);
    return () => {
      unsubCounts.events += 1;
    };
  };

  ctx.ui.showToast = (t) => {
    toasts.push(t);
    return { id: 't', dismiss() {} };
  };
  ctx.ui.openPanel = (opts) => {
    panelOpts = opts;
    const h = {
      lastTree: opts.tree,
      lastState: opts.state,
      titles: [opts.title],
      closeCount: 0,
      updateCount: 0,
      update(tree, state) {
        if (throwOnHandleUpdate) throw new Error('closed');
        h.updateCount += 1;
        h.lastTree = tree;
        h.lastState = state;
      },
      setTitle(title) {
        if (throwOnHandleUpdate) throw new Error('closed');
        h.titles.push(title);
      },
      close() {
        h.closeCount += 1;
        if (throwOnHandleUpdate) throw new Error('closed');
        if (opts.onClose) opts.onClose();
      },
    };
    panelHandles.push(h);
    return h;
  };
  ctx.ui.openModal = (opts) => {
    modalOpts = opts;
    const h = {
      bodyEl: makeFakeElement('div'),
      titles: [opts.title],
      closeCount: 0,
      setTitle(title) {
        if (throwOnHandleUpdate) throw new Error('closed');
        h.titles.push(title);
      },
      close() {
        h.closeCount += 1;
        if (throwOnHandleUpdate) throw new Error('closed');
        if (opts.onClose) opts.onClose();
      },
    };
    modalHandles.push(h);
    return h;
  };
  ctx.ui.registerStatusItem = (spec) => {
    statusSpec = spec;
    statusHandle = {
      lastPatch: { ...spec },
      disposeCount: 0,
      update(patch) {
        if (throwOnHandleUpdate) throw new Error('disposed');
        statusHandle.lastPatch = { ...statusHandle.lastPatch, ...patch };
      },
      dispose() {
        statusHandle.disposeCount += 1;
      },
    };
    return statusHandle;
  };
  ctx.ui.registerSectionAction = (spec) => {
    sectionSpec = spec;
    sectionHandle = {
      lastPatch: { ...spec },
      disposeCount: 0,
      update(patch) {
        if (throwOnHandleUpdate) throw new Error('disposed');
        sectionHandle.lastPatch = { ...sectionHandle.lastPatch, ...patch };
      },
      dispose() {
        sectionHandle.disposeCount += 1;
      },
    };
    return sectionHandle;
  };
  ctx.ui.registerSettingsPage = (spec) => {
    settingsSpec = spec;
    settingsHandle = {
      disposeCount: 0,
      open: () => 'opened-settings',
      update() {},
      dispose() {
        settingsHandle.disposeCount += 1;
      },
    };
    return settingsHandle;
  };
  ctx.ui.registerCommand = (id, spec) => {
    cmdSpecs.set(id, spec);
    const h = {
      id,
      unregisterCount: 0,
      unregister() {
        h.unregisterCount += 1;
      },
    };
    cmdHandles.push(h);
    return h;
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
  const toggleCalls = [];
  let snapshotCallCount = 0;

  const runtime = createHostRuntime({ ctx, doc: makeFakeDoc() });
  const fakeService = {
    getSnapshot: async () => {
      snapshotCallCount += 1;
      const next = snapQueue.length > 1 ? snapQueue.shift() : snapQueue[0];
      return typeof next === 'function' ? next() : next;
    },
    toggleServerDisabled: async (args) => {
      toggleCalls.push(args);
      const next = toggleQueue.length ? toggleQueue.shift() : { ok: true };
      return typeof next === 'function' ? next() : next;
    },
  };
  const wrappedRuntime = {
    ...runtime,
    createConfigService: () => fakeService,
  };

  // Exercise buildQuickPanelSchema across disconnected, error, malformed, and populated server states
  const findNodeById = (node, id) => {
    if (!node || typeof node !== 'object') return null;
    if (node.id === id) return node;
    for (const child of node.children || []) {
      const hit = findNodeById(child, id);
      if (hit) return hit;
    }
    return null;
  };

  const discSchema = buildQuickPanelSchema({
    snapshot: null,
    mode: 'remote-bridge-disconnected',
    surface: 'remote-web',
    lang: 'ko',
    errorMessage: '',
    remoteBridgeConnected: false,
  });
  assert.equal(discSchema.state.lang, 'ko');
  assert.equal(discSchema.state.mode, 'remote-bridge-disconnected');
  assert.equal(discSchema.state.showRemoteBridgeNotice, true);
  assert.equal(discSchema.state.serverCount, 0);
  assert.equal(discSchema.state.hasError, false);
  assert.equal(findNodeById(discSchema.tree, 'mcp-mode-badge').variant, 'warning');
  assert.equal(findNodeById(discSchema.tree, 'mcp-mode-badge').text, '호스트 브리지 미연결');
  assert.deepEqual(findNodeById(discSchema.tree, 'mcp-remote-bridge-notice').visibleWhen, {
    field: 'showRemoteBridgeNotice',
    eq: true,
  });
  assert.equal(findNodeById(discSchema.tree, 'mcp-server-list').items[0].id, 'empty-global');

  const populatedSchema = buildQuickPanelSchema({
    snapshot: {
      globalConfig: {
        malformed: true,
        servers: [
          { name: 'httpA', transport: 'streamable_http', disabled: false },
          { name: 'stdioB', transport: 'stdio', disabled: true },
        ],
      },
      pluginServers: [{ name: 'p1' }],
    },
    mode: 'host-bridge',
    surface: 'desktop',
    lang: 'en',
    errorMessage: 'custom load error',
    remoteBridgeConnected: true,
  });
  assert.deepEqual(populatedSchema.state, {
    lang: 'en',
    mode: 'host-bridge',
    surface: 'desktop',
    remoteBridgeConnected: true,
    showRemoteBridgeNotice: false,
    serverCount: 2,
    enabledCount: 1,
    pluginCount: 1,
    configCorruptDesktopRecovery: false,
    malformed: true,
    hasError: true,
  });
  assert.equal(findNodeById(populatedSchema.tree, 'mcp-mode-badge').variant, 'success');
  assert.equal(findNodeById(populatedSchema.tree, 'mcp-error-alert').text, 'custom load error');
  assert.equal(findNodeById(populatedSchema.tree, 'mcp-summary-text').text, 'Global: 2 (1 active) · Plugins: 1');
  const listItems = findNodeById(populatedSchema.tree, 'mcp-server-list').items;
  assert.equal(listItems.length, 2);
  assert.deepEqual(listItems[0].payload, { name: 'httpA', disabled: true });
  assert.equal(listItems[0].actionLabel, 'Disable');
  assert.deepEqual(listItems[1].payload, { name: 'stdioB', disabled: false });
  assert.equal(listItems[1].actionLabel, 'Enable');

  const shell = createMcpV3Shell({ runtime: wrappedRuntime, doc: makeFakeDoc() });
  shell.start();
  await flushAsync();
  assert.equal(statusHandle.lastPatch.badge, '1');

  // Trigger status item click -> opens Quick Panel, then re-open closes previous handle
  statusSpec.onClick({ anchorEl: makeFakeElement('button') });
  await flushAsync();
  assert.equal(panelHandles.length, 1);
  assert.equal(panelHandles[0].closeCount, 0);
  statusSpec.onClick({});
  await flushAsync();
  assert.equal(panelHandles.length, 2);
  assert.equal(panelHandles[0].closeCount, 1, 'Re-opening Quick Panel must close the previous handle');

  // Trigger Quick Panel onChange (lang switch)
  panelOpts.onChange({ field: 'lang', value: 'ko' });
  assert.equal(panelHandles[1].lastState.lang, 'ko');
  assert.equal(panelHandles[1].titles.at(-1), 'MCP 매니저 · 빠른 요약');
  panelOpts.onChange({ field: 'lang', value: 'en' });
  assert.equal(panelHandles[1].lastState.lang, 'en');
  assert.equal(panelHandles[1].titles.at(-1), 'MCP Manager · Quick Overview');

  // Open Full Modal via sectionAction, re-open closes previous handle, render Settings Page twice
  sectionSpec.onClick();
  await flushAsync();
  assert.equal(modalHandles.length, 1);
  assert.equal(modalOpts.showLocaleSwitch, true);
  shell.openFullModal();
  await flushAsync();
  assert.equal(modalHandles.length, 2);
  assert.equal(modalHandles[0].closeCount, 1, 'Re-opening Full Modal must close the previous modal handle');

  const settingsCanvas = makeFakeElement('div');
  const settingsOverlay = { kind: 'inline-settings', setTitle() {} };
  settingsSpec.render(settingsCanvas, settingsOverlay);
  await flushAsync();
  assert.ok(settingsCanvas.children.length > 0);
  settingsSpec.render(settingsCanvas, settingsOverlay);
  await flushAsync();
  assert.equal(shell.openSettingsPage(), 'opened-settings');

  // Quick toggle: verify EACH of the 6 branches individually (payload, toast variant/message, reload, state)
  const validSnap = {
    ok: true,
    globalConfig: {
      exists: true,
      sha256: 's1',
      servers: [{ name: 'a', transport: 'streamable_http', disabled: false, spec: { url: 'https://a.example/mcp' } }],
    },
    pluginServers: [],
  };

  // 1) CONFLICT -> warning toast + reload
  toasts.length = 0;
  toggleQueue = [{ ok: false, code: 'CONFLICT' }];
  const snapsBeforeConflict = snapshotCallCount;
  panelOpts.onAction({ actionId: 'toggle-server', payload: { name: 'a', disabled: true } });
  await flushAsync();
  assert.deepEqual(toggleCalls.at(-1), { name: 'a', disabled: true, expectedSha256: 's1' });
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].variant, 'warning');
  assert.ok(toasts[0].message.includes('CAS conflict'));
  assert.equal(snapshotCallCount, snapsBeforeConflict + 1);

  // 2) REMOTE_HOST_NOT_CONNECTED_CODE result -> warning toast + disconnected state + badge '!'
  toasts.length = 0;
  toggleQueue = [{ ok: false, code: REMOTE_HOST_NOT_CONNECTED_CODE, errors: [REMOTE_HOST_NOT_CONNECTED_CODE] }];
  panelOpts.onAction({ actionId: 'toggle-server', payload: { name: 'a', disabled: true } });
  await flushAsync();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].variant, 'warning');
  assert.ok(toasts[0].message.includes('Host Bridge'));
  assert.equal(statusHandle.lastPatch.badge, '!');
  // Restore snapshot for subsequent toggle checks
  snapQueue = [validSnap];
  await shell.refreshSnapshot();

  // 3) Generic !ok -> error toast with server error message
  toasts.length = 0;
  toggleQueue = [{ ok: false, errors: ['toggle failed'] }];
  panelOpts.onAction({ actionId: 'toggle-server', payload: { name: 'a', disabled: true } });
  await flushAsync();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].variant, 'error');
  assert.equal(toasts[0].message, 'toggle failed');

  // 4) ok: true -> success toast + reload snapshot
  toasts.length = 0;
  toggleQueue = [{ ok: true }];
  const snapsBeforeToggleOk = snapshotCallCount;
  panelOpts.onAction({ actionId: 'toggle-server', payload: { name: 'a', disabled: true } });
  await flushAsync();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].variant, 'success');
  assert.ok(toasts[0].message.includes('Disabled "a"'));
  assert.ok(snapshotCallCount > snapsBeforeToggleOk);

  // 5) Rejected REMOTE_HOST_NOT_CONNECTED_CODE -> warning toast + badge '!'
  toasts.length = 0;
  toggleQueue = [() => Promise.reject(new Error(REMOTE_HOST_NOT_CONNECTED_CODE))];
  panelOpts.onAction({ actionId: 'toggle-server', payload: { name: 'a', disabled: true } });
  await flushAsync();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].variant, 'warning');
  assert.ok(toasts[0].message.includes('Host Bridge'));
  assert.equal(statusHandle.lastPatch.badge, '!');
  snapQueue = [validSnap];
  await shell.refreshSnapshot();

  // 6) Rejected generic error -> error toast with thrown message
  toasts.length = 0;
  toggleQueue = [() => Promise.reject(new Error('unexpected boom'))];
  panelOpts.onAction({ actionId: 'toggle-server', payload: { name: 'a', disabled: true } });
  await flushAsync();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].variant, 'error');
  assert.ok(toasts[0].message.toLowerCase().includes('redacted') && !toasts[0].message.includes('unexpected boom'));

  // Quick panel open-full-editor action closes panel & opens modal
  const activePanelBeforeOpenEditor = panelHandles.at(-1);
  const modalsBeforeOpenEditor = modalHandles.length;
  panelOpts.onAction({ actionId: 'open-full-editor' });
  await flushAsync();
  assert.equal(activePanelBeforeOpenEditor.closeCount, 1);
  assert.equal(modalHandles.length, modalsBeforeOpenEditor + 1);

  // Snapshot errors: !ok normal, !ok disconnected, thrown disconnected, thrown generic, recovery
  statusSpec.onClick({});
  await flushAsync();
  const errPanel = panelHandles.at(-1);
  snapQueue = [{ ok: false, errors: ['bad snap'] }];
  await shell.refreshSnapshot();
  assert.equal(errPanel.lastState.hasError, true);
  assert.equal(findNodeById(errPanel.lastTree, 'mcp-error-alert').text, 'bad snap');

  snapQueue = [{ ok: false, code: REMOTE_HOST_NOT_CONNECTED_CODE }];
  await shell.refreshSnapshot();
  assert.equal(statusHandle.lastPatch.badge, '!');
  assert.equal(errPanel.lastState.showRemoteBridgeNotice, true);

  snapQueue = [() => Promise.reject(new Error(REMOTE_HOST_NOT_CONNECTED_CODE))];
  await shell.refreshSnapshot();
  assert.equal(statusHandle.lastPatch.badge, '!');

  snapQueue = [() => Promise.reject(new Error('snap crash'))];
  await shell.refreshSnapshot();
  assert.equal(errPanel.lastState.hasError, true);
  assert.ok(findNodeById(errPanel.lastTree, 'mcp-error-alert').text.toLowerCase().includes('redacted'));

  snapQueue = [
    { ok: true, globalConfig: { exists: true, sha256: 's2', servers: [{ name: 'srv1', disabled: false }] }, pluginServers: [] },
  ];
  await shell.refreshSnapshot();
  assert.equal(errPanel.lastState.hasError, false);
  assert.equal(errPanel.lastState.serverCount, 1);
  assert.equal(statusHandle.lastPatch.badge, '1');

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

  // Trigger storage/theme/locale/remote-bridge events + handle errors during syncAllUi (must swallow handle throw safely)
  throwOnHandleUpdate = true;
  assert.doesNotThrow(() => {
    storageListeners.forEach((fn) => fn({ key: LANG_STORAGE_KEY, newValue: 'ko' }));
    storageListeners.forEach((fn) => fn({ key: STORAGE_DRAFT_KEY, newValue: {} }));
    themeListeners.forEach((fn) => fn('light'));
    localeListeners.forEach((fn) => fn('en-US'));
    (eventListeners.get('host:remote-bridge-changed') || []).forEach((fn) => fn({ connected: true }));
  });
  await flushAsync();

  // Open modal & panel cleanly, verify abort -> dispose cleans up EVERY active handle, listener, and command
  throwOnHandleUpdate = false;
  shell.openFullModal();
  await flushAsync();
  statusSpec.onClick({});
  await flushAsync();
  throwOnHandleUpdate = true;
  await shell.refreshSnapshot();
  throwOnHandleUpdate = false;
  shell.openFullModal();
  await flushAsync();

  const finalQuickPanel = panelHandles.at(-1);
  const finalFullModal = modalHandles.at(-1);
  assert.equal(finalQuickPanel.closeCount, 0);
  assert.equal(finalFullModal.closeCount, 0);

  ac.abort();
  await flushAsync();
  assert.equal(finalQuickPanel.closeCount, 1, 'dispose() must close active quickPanelHandle');
  assert.equal(finalFullModal.closeCount, 1, 'dispose() must close active fullModalHandle');
  assert.equal(statusHandle.disposeCount, 1, 'dispose() must dispose statusItemHandle');
  assert.equal(sectionHandle.disposeCount, 1, 'dispose() must dispose sectionActionHandle');
  assert.equal(settingsHandle.disposeCount, 1, 'dispose() must dispose settingsPageHandle');
  assert.equal(cmdHandles.length, 3);
  assert.ok(cmdHandles.every((c) => c.unregisterCount === 1), 'dispose() must unregister all 3 commands');
  assert.equal(unsubCounts.storage, 1);
  assert.equal(unsubCounts.theme, themeListeners.length);
  assert.ok(unsubCounts.theme >= 1);
  assert.equal(unsubCounts.locale, 1);
  assert.equal(unsubCounts.events, 1);
  assert.equal(shell.openSettingsPage(), null);
  assert.equal(shell.openFullModal(), null);
  assert.equal(shell.openQuickPanel(), null);

  // Double dispose is idempotent (must not double-close or double-dispose any handle)
  shell.dispose();
  assert.equal(finalQuickPanel.closeCount, 1);
  assert.equal(finalFullModal.closeCount, 1);
  assert.equal(statusHandle.disposeCount, 1);
  assert.equal(sectionHandle.disposeCount, 1);
  assert.equal(settingsHandle.disposeCount, 1);
}));

test('NMCP-TC-053 (Host Bridge & Quick Panel Host Refresh Unit): host-config-store forwards write hostRefreshed/hostRefreshReason and refreshGlobalConfig, and Quick Panel emits accurate refresh/toggle toast variants', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0006', async () => {
  // 1. HostBridgeConfigStore writeGlobalConfig + refreshGlobalConfig across all Extenra v3.3.11+ & legacy host shapes
  let writeResponse = { ok: true, currentSha256: 'sha-new', backupFileName: 'b1.bak', hostRefreshed: true, hostRefreshReason: null };
  let refreshResponse = { ok: true, scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, hostRefreshed: true, hostRefreshReason: null, reason: null };
  const refreshScopeCalls = [];
  const bridge = {
    scopes: [
      { scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw' },
      { scopeId: HOST_CONFIG_SCOPES.PLUGIN_MCP, access: 'ro' },
    ],
    read: async () => ({ ok: true, status: 'ok', rawText: '{"mcpServers":{}}\n', sha256: 'sha-1' }),
    write: async () => writeResponse,
    refresh: async (scopeId) => {
      refreshScopeCalls.push(scopeId);
      if (typeof refreshResponse === 'function') return refreshResponse();
      return refreshResponse;
    },
  };
  const store = createHostBridgeConfigStore({ env: { capabilities: { hasConfigBridge: true } }, configBridge: bridge });
  assert.equal(store.supportsHostRefresh(), true);

  const wOk = await store.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: 'sha-1' });
  assert.equal(wOk.ok, true);
  assert.equal(wOk.hostRefreshed, true);
  assert.equal(wOk.hostRefreshReason, null);

  writeResponse = { ok: true, currentSha256: 'sha-2', hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_TIMEOUT' };
  const wFailRefresh = await store.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: 'sha-new' });
  assert.equal(wFailRefresh.ok, true);
  assert.equal(wFailRefresh.hostRefreshed, false);
  assert.equal(wFailRefresh.hostRefreshReason, 'ERR_HOST_REFRESH_TIMEOUT');

  writeResponse = { ok: true, currentSha256: 'sha-3' };
  const wLegacy = await store.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: 'sha-2' });
  assert.equal(wLegacy.ok, true);
  assert.equal('hostRefreshed' in wLegacy, false);

  const rOk = await store.refreshGlobalConfig();
  assert.deepEqual(refreshScopeCalls, [HOST_CONFIG_SCOPES.GLOBAL_MCP]);
  assert.equal(rOk.ok, true);
  assert.equal(rOk.hostRefreshed, true);
  assert.equal(rOk.hostRefreshReason, null);

  refreshResponse = { ok: false, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_LS_UNAVAILABLE' };
  const rFail = await store.refreshGlobalConfig();
  assert.equal(rFail.ok, false);
  assert.equal(rFail.supported, true);
  assert.equal(rFail.hostRefreshed, false);
  assert.equal(rFail.hostRefreshReason, 'ERR_HOST_REFRESH_LS_UNAVAILABLE');

  refreshResponse = { ok: false, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_UNSUPPORTED' };
  const rUnsupScope = await store.refreshGlobalConfig();
  assert.equal(rUnsupScope.ok, false);
  assert.equal(rUnsupScope.supported, false);

  refreshResponse = null;
  const rInvalid = await store.refreshGlobalConfig();
  assert.equal(rInvalid.ok, false);
  assert.equal(rInvalid.hostRefreshReason, 'ERR_HOST_REFRESH_REQUEST_FAILED');

  refreshResponse = () => Promise.reject(new Error('ERR_REMOTE_HOST_NOT_CONNECTED'));
  const rThrow = await store.refreshGlobalConfig();
  assert.equal(rThrow.ok, false);
  assert.equal(rThrow.code, 'ERR_REMOTE_HOST_NOT_CONNECTED');

  // Legacy bridge without bridge.refresh
  const legacyStore = createHostBridgeConfigStore({
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: {
      scopes: [{ scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw' }],
      read: bridge.read,
      write: bridge.write,
    },
  });
  assert.equal(legacyStore.supportsHostRefresh(), false);
  const rNoApi = await legacyStore.refreshGlobalConfig();
  assert.equal(rNoApi.ok, false);
  assert.equal(rNoApi.supported, false);
  assert.equal(rNoApi.hostRefreshReason, 'ERR_HOST_REFRESH_UNSUPPORTED');

  // 2. Quick Panel host-bridge refresh & toggle toast variants (hostRefreshed true / false / undefined)
  const toasts = [];
  let panelOpts = null;
  let mode = 'host-bridge';
  let refreshHostCalls = 0;
  const toggleQueue = [
    { ok: true, hostRefreshed: true, hostRefreshReason: null },
    { ok: true, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_TIMEOUT' },
    { ok: true },
  ];
  const refreshHostQueue = [
    { ok: true, supported: true, hostRefreshed: true, hostRefreshReason: null },
    { ok: false, supported: false, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_UNSUPPORTED' },
    { ok: false, supported: true, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_HTTP_500' },
  ];

  const runtime = {
    getSurface: () => 'remote-web',
    readSavedLang: () => 'en',
    resolveEffectiveLang: () => 'en',
    writeSavedLang: () => {},
    getConfigStoreMode: () => mode,
    hasRemoteHostBridge: () => true,
    createConfigService: () => service,
    onStorageChange: () => () => {},
    onThemeChange: () => () => {},
    onLocaleChange: () => () => {},
    onEvent: () => () => {},
    onDispose: () => {},
    createStyleElementSafe: () => ({ tagName: 'STYLE' }),
    showToast: (t) => toasts.push(t),
    registerStatusItem: () => ({ update: () => {}, dispose: () => {} }),
    registerSectionAction: () => ({ update: () => {}, dispose: () => {} }),
    registerSettingsPage: () => ({ update: () => {}, open: () => {}, dispose: () => {} }),
    registerCommand: () => ({ dispose: () => {} }),
    openModal: () => ({ bodyEl: null, setTitle: () => {}, close: () => {} }),
    openPanel: (opts) => {
      panelOpts = opts;
      return { update: () => {}, setTitle: () => {}, close: () => {} };
    },
  };
  const service = {
    getSnapshot: async () => ({
      ok: true,
      globalConfig: { sha256: 's1', malformed: false, servers: [{ name: 'veridger', disabled: false }] },
      pluginServers: [],
    }),
    toggleServerDisabled: async () => toggleQueue.shift() || { ok: true },
    supportsHostRefresh: () => true,
    refreshHostMcpServers: async () => {
      refreshHostCalls += 1;
      return refreshHostQueue.shift();
    },
  };

  const shell = createMcpV3Shell({ runtime, service });
  await shell.refreshSnapshot();
  shell.openQuickPanel();
  await flushAsync();

  // Quick toggles: hostRefreshed=true (success), false (warning), undefined (info)
  panelOpts.onAction({ actionId: 'toggle-server', payload: { name: 'veridger', disabled: true } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'success');
  assert.equal(toasts.at(-1).message, 'Disabled "veridger".');

  panelOpts.onAction({ actionId: 'toggle-server', payload: { name: 'veridger', disabled: false } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'warning');
  assert.ok(toasts.at(-1).message.includes('host MCP refresh did not complete'));

  panelOpts.onAction({ actionId: 'toggle-server', payload: { name: 'veridger', disabled: true } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'info');
  assert.ok(toasts.at(-1).message.includes('Extenra v6.1.0+'));

  // Quick Panel refresh: hostRefreshed=true (success), supported=false (standard reload success), hostRefreshed=false (warning)
  panelOpts.onAction({ actionId: 'refresh' });
  await flushAsync();
  assert.equal(refreshHostCalls, 1);
  assert.equal(toasts.at(-1).variant, 'success');
  assert.ok(toasts.at(-1).message.includes('refreshed Antigravity MCP servers'));

  panelOpts.onAction({ actionId: 'refresh' });
  await flushAsync();
  assert.equal(refreshHostCalls, 2);
  assert.equal(toasts.at(-1).variant, 'success');
  assert.ok(toasts.at(-1).message.includes('Reloaded MCP config (1 global server).'));

  panelOpts.onAction({ actionId: 'refresh' });
  await flushAsync();
  assert.equal(refreshHostCalls, 3);
  assert.equal(toasts.at(-1).variant, 'warning');
  assert.ok(toasts.at(-1).message.includes('host MCP refresh did not complete'));

  shell.dispose();
}));

test('NMCP-TC-056 (Host Bridge Scope Actions & Quick Panel OAuth Unit): isSafeOAuthUrl, RuntimeInspector, OAuthPort, host-runtime wiring, and Quick Panel OAuth actions', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0007', async () => {
  // 1. isSafeOAuthUrl strict allowlist
  assert.equal(isSafeOAuthUrl('https://auth.example.com/authorize?state=1'), true);
  assert.equal(isSafeOAuthUrl('http://127.0.0.1:8765/callback'), true);
  assert.equal(isSafeOAuthUrl('http://localhost:3000/cb'), true);
  assert.equal(isSafeOAuthUrl('http://[::1]:8080/cb'), true);
  assert.equal(isSafeOAuthUrl('http://example.com/oauth'), false);
  assert.equal(isSafeOAuthUrl('javascript:alert(1)'), false);
  assert.equal(isSafeOAuthUrl('https://user:pass@auth.example.com/cb'), false);
  assert.equal(isSafeOAuthUrl('not-a-url'), false);
  assert.equal(isSafeOAuthUrl(''), false);

  // 2. Older Extenra (without invokeAction) returns null adapters
  const legacyCtx = {
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: {
      scopes: [{ scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw' }],
      read: async () => ({ ok: true, status: 'ok', rawText: '{"mcpServers":{}}\n', sha256: 's0' }),
      write: async () => ({ ok: true, currentSha256: 's1' }),
    },
  };
  assert.equal(createHostBridgeRuntimeInspector(legacyCtx), null);
  assert.equal(createHostBridgeOAuthPort(legacyCtx), null);

  // 3. Extenra v3.3.12+ invokeAction adapter paths
  const calls = [];
  let actionHandler = async () => ({ ok: true });
  const v3312Ctx = {
    apiVersion: 3,
    meta: { pluginId: 'antigravity-mcp-manager', displayName: 'MCP', version: '4.4.0' },
    env: { surface: 'desktop', layoutMode: 'desktop', capabilities: { hasConfigBridge: true } },
    i18n: { getLocale: () => 'ko' },
    theme: { getMode: () => 'dark', onDidChange: () => () => {} },
    storage: { get: async () => null, set: async () => {}, onDidChange: () => () => {} },
    lifecycle: { onDispose: () => {} },
    ui: {
      openPanel: () => {},
      openModal: () => {},
      registerSettingsPage: () => {},
      registerStatusItem: () => {},
      registerCommand: () => {},
      showToast: () => {},
      confirm: async () => true,
    },
    configBridge: {
      scopes: [{ scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw' }],
      read: async () => ({
        ok: true,
        status: 'ok',
        rawText: '{"mcpServers":{"test_server_mcp":{"url":"https://t.example/mcp"}}}\n',
        sha256: 's1',
      }),
      write: async () => ({ ok: true, currentSha256: 's2' }),
      invokeAction: async (scopeId, actionId, payload) => {
        calls.push({ scopeId, actionId, payload });
        return actionHandler(scopeId, actionId, payload);
      },
    },
  };

  // RuntimeInspector: ok, non-ok, throw
  const inspector = createHostBridgeRuntimeInspector(v3312Ctx);
  assert.ok(inspector);
  actionHandler = async () => ({
    ok: true,
    isLoading: false,
    servers: {
      test_server_mcp: { status: 'MCP_SERVER_STATUS_ERROR', toolCount: 0, hasAuthToken: false, needsAuth: true, error: 'Unauthorized' },
      ignored: null,
    },
  });
  const rtOk = await inspector.inspectRuntime();
  assert.equal(rtOk.available, true);
  assert.equal(rtOk.servers.test_server_mcp.needsAuth, true);
  assert.equal(calls.at(-1).actionId, HOST_MCP_ACTIONS.GET_STATES);

  actionHandler = async () => ({ ok: false, reason: 'ERR_LS_UNAVAILABLE' });
  assert.equal((await inspector.inspectRuntime()).available, false);
  actionHandler = async () => {
    throw new Error('ipc closed');
  };
  assert.equal((await inspector.inspectRuntime()).available, false);

  // OAuthPort: start (ok, unsafe url, invalid res, error reason, remote disconnect, throw), complete, disconnect
  const oauthPort = createHostBridgeOAuthPort(v3312Ctx);
  assert.equal(oauthPort.supportsOAuth(), true);

  actionHandler = async () => ({
    ok: true,
    serverName: 'test_server_mcp',
    mode: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT',
    authUrl: 'https://auth.example.com/oauth',
    opened: true,
  });
  const startRes = await oauthPort.startOAuthSignIn({
    serverName: 'test_server_mcp',
    openBrowser: true,
    mode: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT',
  });
  assert.equal(startRes.ok, true);
  assert.equal(startRes.opened, true);
  assert.equal(calls.at(-1).actionId, HOST_MCP_ACTIONS.START_OAUTH);

  actionHandler = async () => ({ ok: true, authUrl: 'javascript:alert(1)', opened: false });
  assert.equal((await oauthPort.startOAuthSignIn({ serverName: 'test_server_mcp' })).code, 'ERR_OAUTH_INVALID_URL');

  actionHandler = async () => null;
  assert.equal((await oauthPort.startOAuthSignIn({ serverName: 'test_server_mcp' })).code, ERROR_CODES.IO_ERROR);

  actionHandler = async () => ({ ok: false, reason: 'ERR_REMOTE_HOST_NOT_CONNECTED' });
  assert.equal((await oauthPort.startOAuthSignIn({ serverName: 'test_server_mcp' })).code, REMOTE_HOST_NOT_CONNECTED_CODE);

  actionHandler = async () => {
    throw Object.assign(new Error('bridge lost'), { code: 'ERR_REMOTE_HOST_NOT_CONNECTED' });
  };
  assert.equal((await oauthPort.startOAuthSignIn({ serverName: 'test_server_mcp' })).code, REMOTE_HOST_NOT_CONNECTED_CODE);

  actionHandler = async () => ({ ok: true, serverName: 'test_server_mcp', hostRefreshed: true, hostRefreshReason: null });
  const compRes = await oauthPort.completeOAuthSignIn({ serverName: 'test_server_mcp', authorizationCode: 'code-1' });
  assert.equal(compRes.ok, true);
  assert.equal(compRes.hostRefreshed, true);
  assert.equal(calls.at(-1).actionId, HOST_MCP_ACTIONS.COMPLETE_OAUTH);

  actionHandler = async () => ({ ok: false, reason: 'ERR_OAUTH_COMPLETE_FAILED' });
  assert.equal((await oauthPort.completeOAuthSignIn({ serverName: 'test_server_mcp', authorizationCode: 'x' })).ok, false);

  actionHandler = async () => ({ ok: true, serverName: 'prod_server_mcp', hostRefreshed: false, hostRefreshReason: 'ERR_TIMEOUT' });
  const discRes = await oauthPort.disconnectOAuth({ serverName: 'prod_server_mcp', account: 'acct-1' });
  assert.equal(discRes.ok, true);
  assert.equal(discRes.hostRefreshed, false);
  assert.equal(discRes.hostRefreshReason, 'ERR_TIMEOUT');
  assert.equal(calls.at(-1).payload.account, 'acct-1');

  actionHandler = async () => ({ ok: false, reason: 'ERR_OAUTH_DISCONNECT_FAILED' });
  assert.equal((await oauthPort.disconnectOAuth({ serverName: 'prod_server_mcp' })).ok, false);

  // 4. host-runtime.createConfigService wires runtimeInspector + oauthPort seamlessly
  actionHandler = async () => ({
    ok: true,
    isLoading: false,
    servers: {
      test_server_mcp: { status: 'MCP_SERVER_STATUS_ERROR', toolCount: 0, hasAuthToken: false, needsAuth: true, error: 'Unauthorized' },
    },
  });
  const hr = createHostRuntime({ ctx: v3312Ctx, doc: null });
  const wiredService = hr.createConfigService();
  assert.equal(wiredService.supportsOAuth(), true);
  const wiredSnap = await wiredService.getSnapshot();
  assert.equal(wiredSnap.globalConfig.servers[0].runtime.needsAuth, true);

  // 5. Quick Panel schema & start-oauth action handling
  const quickSchema = buildQuickPanelSchema({
    snapshot: {
      globalConfig: {
        malformed: false,
        servers: [
          { name: 'test_server_mcp', transport: 'streamable_http', disabled: false, runtime: { hasAuthToken: false, needsAuth: true, status: 'MCP_SERVER_STATUS_ERROR' } },
          { name: 'prod_server_mcp', transport: 'streamable_http', disabled: false, runtime: { hasAuthToken: true, needsAuth: false, status: 'MCP_SERVER_STATUS_READY' } },
        ],
      },
      pluginServers: [],
    },
    mode: 'host-bridge',
    surface: 'desktop',
    lang: 'ko',
    supportsOAuth: true,
  });
  const listNode = quickSchema.tree.children.find((n) => n.id === 'mcp-summary-section').children.find((n) => n.id === 'mcp-server-list');
  assert.equal(listNode.items[0].actionId, 'start-oauth');
  assert.equal(listNode.items[0].actionLabel, '인증하기');
  assert.equal(listNode.items[0].label, 'test_server_mcp');
  assert.ok(listNode.items[0].badges.some((b) => b.label === '인증 필요'));
  assert.equal(listNode.items[1].actionId, 'toggle-server');
  assert.equal(listNode.items[1].label, 'prod_server_mcp');
  assert.ok(listNode.items[1].badges.some((b) => b.label === '인증됨'));

  // Quick Panel start-oauth: opened=true, opened=false (opens modal), failure, disconnect code, disconnect throw, generic throw
  const toasts = [];
  let modalOpened = 0;
  let panelOpts = null;
  let latestPanelTree = null;
  let latestPanelState = null;
  let hostRefreshQueue = [];
  const oauthQueue = [
    { ok: true, opened: true, mode: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT' },
    { ok: true, opened: false, mode: 'PLUGIN_AUTH_SIGN_IN_MODE_PASTE' },
    { ok: false, code: 'ERR_OAUTH_START_FAILED', errors: ['fail'] },
    { ok: false, code: 'ERR_REMOTE_HOST_NOT_CONNECTED', errors: ['offline'] },
    () => Promise.reject(new Error('ERR_REMOTE_HOST_NOT_CONNECTED')),
    () => Promise.reject(new Error('unexpected')),
  ];
  const shellSvc = {
    getSnapshot: async () => ({
      ok: true,
      globalConfig: {
        sha256: 's1',
        malformed: false,
        servers: [{ name: 'test_server_mcp', transport: 'streamable_http', disabled: false, runtime: { hasAuthToken: false, needsAuth: true } }],
      },
      pluginServers: [],
    }),
    supportsHostRefresh: () => true,
    refreshHostMcpServers: async () => {
      const next = hostRefreshQueue.shift();
      return typeof next === 'function' ? next() : next;
    },
    supportsOAuth: () => true,
    startServerOAuth: async () => {
      const next = oauthQueue.shift();
      return typeof next === 'function' ? next() : next;
    },
  };
  const shellRuntime = {
    getSurface: () => 'remote-web',
    readSavedLang: () => 'en',
    resolveEffectiveLang: () => 'en',
    writeSavedLang: () => {},
    getConfigStoreMode: () => 'host-bridge',
    hasRemoteHostBridge: () => true,
    createConfigService: () => shellSvc,
    onStorageChange: () => () => {},
    onThemeChange: () => () => {},
    onLocaleChange: () => () => {},
    onDispose: () => {},
    createStyleElementSafe: () => ({ tagName: 'STYLE' }),
    showToast: (t) => toasts.push(t),
    registerStatusItem: () => ({ update: () => {}, dispose: () => {} }),
    registerSectionAction: () => ({ update: () => {}, dispose: () => {} }),
    registerSettingsPage: () => ({ update: () => {}, open: () => {}, dispose: () => {} }),
    registerCommand: () => ({ dispose: () => {} }),
    openModal: () => {
      modalOpened += 1;
      return { bodyEl: null, setTitle: () => {}, close: () => {} };
    },
    openPanel: (opts) => {
      panelOpts = opts;
      latestPanelTree = opts.tree;
      latestPanelState = opts.state;
      return {
        update: (nextTree, nextState) => {
          latestPanelTree = nextTree;
          latestPanelState = nextState;
        },
        setTitle: () => {},
        close: () => {},
      };
    },
  };
  const shell = createMcpV3Shell({ runtime: shellRuntime });
  await shell.refreshSnapshot();
  shell.openQuickPanel();
  await flushAsync();

  panelOpts.onAction({ actionId: 'start-oauth', payload: { name: 'test_server_mcp' } });
  await flushAsync();
  assert.ok(toasts.at(-1).message.includes('Opened browser'));

  panelOpts.onAction({ actionId: 'start-oauth', payload: { name: 'test_server_mcp' } });
  await flushAsync();
  assert.equal(modalOpened, 1);
  assert.ok(toasts.at(-1).message.includes('Full Editor'));

  panelOpts.onAction({ actionId: 'start-oauth', payload: { name: 'test_server_mcp' } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'error');

  panelOpts.onAction({ actionId: 'start-oauth', payload: { name: 'test_server_mcp' } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'warning');

  // Reopen after disconnect and test thrown disconnect & generic error
  shell.openQuickPanel();
  await flushAsync();
  panelOpts.onAction({ actionId: 'start-oauth', payload: { name: 'test_server_mcp' } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'warning');

  shell.openQuickPanel();
  await flushAsync();
  panelOpts.onAction({ actionId: 'start-oauth', payload: { name: 'test_server_mcp' } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'error');

  // Quick Panel refresh: returned disconnect, thrown disconnect, and generic thrown error
  hostRefreshQueue = [
    { ok: false, code: 'ERR_REMOTE_HOST_NOT_CONNECTED', hostRefreshReason: 'ERR_REMOTE_HOST_NOT_CONNECTED' },
    () => Promise.reject(Object.assign(new Error('ERR_REMOTE_HOST_NOT_CONNECTED'), { code: 'ERR_REMOTE_HOST_NOT_CONNECTED' })),
    () => Promise.reject(new Error('transient_refresh_boom')),
  ];
  shell.openQuickPanel();
  await flushAsync();
  panelOpts.onAction({ actionId: 'refresh' });
  await flushAsync();
  assert.equal(latestPanelState.showRemoteBridgeNotice, true, 'Returned disconnect from refreshHostMcpServers must transition QuickPanel to disconnected');
  assert.ok(JSON.stringify(latestPanelTree).includes('Host Bridge Disconnected'));
  assert.equal(toasts.at(-1).variant, 'warning');

  shell.openQuickPanel();
  await flushAsync();
  panelOpts.onAction({ actionId: 'refresh' });
  await flushAsync();
  assert.equal(latestPanelState.showRemoteBridgeNotice, true, 'Thrown disconnect from refreshHostMcpServers must transition QuickPanel to disconnected');

  shell.openQuickPanel();
  await flushAsync();
  panelOpts.onAction({ actionId: 'refresh' });
  await flushAsync();
  assert.equal(latestPanelState.showRemoteBridgeNotice, false, 'Generic throw from refreshHostMcpServers must not mark bridge disconnected');
  assert.equal(toasts.at(-1).variant, 'warning');

  shell.dispose();
}));

test('NMCP-TC-064 (Extenra v3.5.0 Store, Runtime & Shell Unit): covers scope metadata, item.meta, listBackups/restoreLastBackup errors, runtime v3.5.0 facades & fallbacks, and rich Quick Panel list schema', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0008', async () => {
  // 1. Scope displayPath priority (res.displayPath > scopes[].displayPath > DEFAULT), supportsRefresh, actions gating, item.meta & item.pluginMeta
  let listBackupHandler = async () => ({ ok: true, backups: [] });
  let restoreBackupHandler = async () => ({ ok: true, currentSha256: 'sha-restored', restoredFrom: 'b1.bak', hostRefreshed: true });
  const { ctx: v350Ctx } = makeBaseCtx({
    env: {
      surface: 'remote-web',
      hostVersion: '3.5.0',
      layoutMode: 'desktop',
      capabilities: {
        hasConfigBridge: true,
        hasRemoteHostBridge: true,
        hasConfigBackups: true,
      },
      getRemoteBridgeState: () => ({ available: true, connected: true, baseUrl: 'http://127.0.0.1:19384' }),
      onRemoteBridgeChange: (cb) => {
        cb({ available: true, connected: true, baseUrl: 'http://127.0.0.1:19384' });
        return () => {};
      },
      openExternal: async (url) => ({ ok: url.startsWith('https://'), reason: url.startsWith('https://') ? null : 'ERR_SCHEME' }),
    },
    i18n: {
      getLanguage: () => 'ko',
      getLocale: () => 'ko-KR',
      t: (k) => k,
      onDidChange: () => () => {},
    },
    clipboard: {
      writeText: async () => ({ ok: true, reason: null }),
    },
    files: {
      exportText: async ({ filename }) => ({ ok: true, filename, reason: null }),
      importText: async () => ({ ok: true, cancelled: false, name: 'mcp_config.json', size: 18, text: '{"mcpServers":{}}', reason: null }),
    },
    security: {
      redactText: (s) => String(s).replace(/CUSTOM_HOST_SECRET/g, '[HOST_REDACTED]'),
    },
    configBridge: {
      scopes: [
        {
          scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP,
          access: 'rw',
          displayPath: '/custom/scope/mcp_config.json',
          supportsRefresh: false,
          supportsBackups: true,
          actions: [HOST_MCP_ACTIONS.GET_STATES],
        },
        { scopeId: HOST_CONFIG_SCOPES.PLUGIN_MCP, access: 'ro' },
        { scopeId: HOST_CONFIG_SCOPES.LEGACY_MCP, access: 'ro', displayPath: '/custom/legacy/mcp_config.json' },
      ],
      read: async (scopeId) => {
        if (scopeId === HOST_CONFIG_SCOPES.GLOBAL_MCP) {
          return { ok: true, status: 'ok', rawText: '{"mcpServers":{}}\n', sha256: 's0', displayPath: '/from/res/mcp_config.json' };
        }
        if (scopeId === HOST_CONFIG_SCOPES.PLUGIN_MCP) {
          return {
            ok: true,
            status: 'ok',
            items: [
              {
                status: 'ok',
                pluginId: 'global:veridger-plug',
                rawText: '{"mcpServers":{"v":{"url":"https://v.example/mcp"}}}',
                meta: { displayName: 'Veridger Ledger', version: '2.0.1' },
                displayPath: '/plugins/veridger/mcp_config.json',
              },
              {
                status: 'ok',
                pluginId: 'workspace:legacy-meta-plug',
                rawText: '{"mcpServers":{"l":{"url":"https://l.example/mcp"}}}',
                pluginMeta: { displayName: 'Legacy Meta Plugin', version: '1.0.0' },
              },
            ],
          };
        }
        return { ok: true, status: 'ok', rawText: '{"mcpServers":{}}\n' };
      },
      write: async () => ({ ok: true, currentSha256: 's1' }),
      refresh: async () => ({ ok: true, hostRefreshed: true }),
      invokeAction: async () => ({ ok: true, isLoading: false, servers: {} }),
      listBackups: async () => listBackupHandler(),
      restoreBackup: async (scopeId, opts) => restoreBackupHandler(scopeId, opts),
    },
  });
  v350Ctx.ui.openHostBridgeDialog = () => ({ ok: true, reason: null });
  v350Ctx.ui.hasSectionTarget = (target) => target === 'customizations.mcp-servers.header';
  v350Ctx.lifecycle.whenDomReady = async () => true;
  v350Ctx.lifecycle.setTimeout = (fn, ms) => setTimeout(fn, ms);
  v350Ctx.lifecycle.clearTimeout = (id) => clearTimeout(id);
  v350Ctx.lifecycle.setInterval = (fn, ms) => setInterval(fn, ms);
  v350Ctx.lifecycle.clearInterval = (id) => clearInterval(id);

  const store = createHostBridgeConfigStore(v350Ctx);
  assert.equal(store.supportsHostRefresh(), false, 'supportsRefresh: false must disable host refresh');
  const gRead = await store.readGlobalConfig();
  assert.equal(gRead.displayPath, '/from/res/mcp_config.json');
  const lRead = await store.readLegacyConfig();
  assert.equal(lRead.displayPath, '/custom/legacy/mcp_config.json');

  const plugins = await store.readPluginConfigs();
  assert.equal(plugins.length, 2);
  assert.equal(plugins[0].pluginName, 'Veridger Ledger');
  assert.equal(plugins[0].pluginVersion, '2.0.1');
  assert.equal(plugins[0].displayPath, '/plugins/veridger/mcp_config.json');
  assert.equal(plugins[1].pluginName, 'Legacy Meta Plugin');

  // Actions gating: GET_STATES allowed, START_OAUTH omitted -> inspector exists, oauthPort is null
  assert.ok(createHostBridgeRuntimeInspector(v350Ctx));
  assert.equal(createHostBridgeOAuthPort(v350Ctx), null);

  // listBackups: ok, invalid res, error res, throw
  listBackupHandler = async () => ({
    ok: true,
    backups: [{ fileName: 'a.bak', sizeBytes: 42, modifiedAt: '2026-12-01T00:00:00Z' }, { fileName: '' }, null],
  });
  const lbOk = await store.listBackups();
  assert.equal(lbOk.ok, true);
  assert.equal(lbOk.backups.length, 1);
  assert.equal(lbOk.backups[0].fileName, 'a.bak');

  listBackupHandler = async () => null;
  assert.equal((await store.listBackups()).code, ERROR_CODES.IO_ERROR);
  listBackupHandler = async () => ({ ok: false, reason: 'ERR_CONFIG_NO_BACKUPS_AVAILABLE' });
  assert.equal((await store.listBackups()).code, ERROR_CODES.NOT_FOUND);
  listBackupHandler = async () => {
    throw new Error('Authorization: Bearer super-secret-token');
  };
  const lbErr = await store.listBackups();
  assert.equal(lbErr.ok, false);
  assert.equal(lbErr.error.includes('super-secret-token'), false);

  // restoreLastBackup: ok, invalid res, NOT_FOUND, CONFLICT, throw
  const rbOk = await store.restoreLastBackup({ expectedSha256: 's1', backupFileName: 'a.bak' });
  assert.equal(rbOk.ok, true);
  assert.equal(rbOk.restoredFrom, 'b1.bak');
  assert.equal(rbOk.hostRefreshed, true);

  restoreBackupHandler = async () => null;
  assert.equal((await store.restoreLastBackup({ expectedSha256: 's1' })).code, ERROR_CODES.IO_ERROR);
  restoreBackupHandler = async () => ({ ok: false, reason: 'ERR_CONFIG_BACKUP_NOT_FOUND', currentSha256: 's1' });
  assert.equal((await store.restoreLastBackup({ expectedSha256: 's1' })).code, ERROR_CODES.NOT_FOUND);
  restoreBackupHandler = async () => ({ ok: false, reason: 'ERR_CONFIG_CAS_CONFLICT', currentSha256: 's2' });
  const rbConflict = await store.restoreLastBackup({ expectedSha256: 's1' });
  assert.equal(rbConflict.code, ERROR_CODES.CONFLICT);
  assert.equal(rbConflict.actualSha256, 's2');
  restoreBackupHandler = async () => {
    throw new Error('Bearer raw-secret-999');
  };
  const rbThrow = await store.restoreLastBackup({ expectedSha256: 's1' });
  assert.equal(rbThrow.ok, false);
  assert.equal(rbThrow.error.includes('raw-secret-999'), false);

  // Backups disabled via capability flag -> listBackups/restoreLastBackup omitted
  const { ctx: noBackupCtx } = makeBaseCtx({
    env: { surface: 'desktop', layoutMode: 'desktop', capabilities: { hasConfigBridge: true, hasConfigBackups: false } },
    configBridge: {
      scopes: [{ scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw' }],
      read: async () => ({ ok: true, status: 'missing' }),
      write: async () => ({ ok: true }),
      listBackups: async () => ({ ok: true, backups: [] }),
      restoreBackup: async () => ({ ok: true }),
    },
  });
  const noBackupStore = createHostBridgeConfigStore(noBackupCtx);
  assert.equal(noBackupStore.listBackups, undefined);
  assert.equal(noBackupStore.restoreLastBackup, undefined);

  // 2. host-runtime v3.5.0 facades + secret redaction chaining + error/unsupported fallbacks
  const rt = createHostRuntime({ ctx: v350Ctx, doc: makeFakeDoc() });
  assert.equal(rt.hostVersion, '3.5.0');
  assert.equal(rt.resolveEffectiveLang(), 'ko');
  assert.deepEqual(rt.getRemoteBridgeState(), { available: true, connected: true, baseUrl: 'http://127.0.0.1:19384' });
  let bridgeCbCalled = 0;
  rt.onRemoteBridgeChange(() => {
    bridgeCbCalled += 1;
  });
  assert.equal(bridgeCbCalled, 1);

  const rawChainedInput = 'access_token=abc1234567890 CUSTOM_HOST_SECRET';
  const chained = rt.redactText(rawChainedInput);
  assert.equal(chained.includes('abc1234567890'), false);
  assert.equal(chained.includes('CUSTOM_HOST_SECRET'), false);
  assert.notEqual(chained, rawChainedInput);
  assert.ok(chained.length > 0);

  assert.equal(rt.openHostBridgeDialog().ok, true);
  assert.equal((await rt.openExternal('https://example.com')).ok, true);
  assert.equal((await rt.writeClipboardText('abc')).ok, true);
  assert.equal((await rt.exportText({ filename: 'x.json', content: '{}' })).ok, true);
  assert.equal((await rt.importText({ accept: '.json' })).text, '{"mcpServers":{}}');
  assert.equal(rt.hasSectionTarget('customizations.mcp-servers.header'), true);
  assert.equal(await rt.whenDomReady(), true);
  const tid = rt.setTimeout(() => {}, 5000);
  rt.clearTimeout(tid);
  const iid = rt.setInterval(() => {}, 5000);
  rt.clearInterval(iid);

  // Throwing & unsupported fallbacks in host-runtime
  const { ctx: throwingCtx } = makeBaseCtx({
    env: {
      surface: 'desktop',
      layoutMode: 'desktop',
      capabilities: { hasConfigBridge: false },
      getRemoteBridgeState: () => {
        throw new Error('state boom');
      },
      openExternal: async () => {
        throw new Error('open boom');
      },
    },
    clipboard: {
      writeText: async () => {
        throw new Error('clip boom');
      },
    },
    files: {
      exportText: async () => {
        throw new Error('exp boom');
      },
      importText: async () => {
        throw new Error('imp boom');
      },
    },
    security: {
      redactText: () => {
        throw new Error('redact boom');
      },
    },
  });
  throwingCtx.ui.openHostBridgeDialog = () => {
    throw new Error('dlg boom');
  };
  throwingCtx.ui.hasSectionTarget = () => {
    throw new Error('target boom');
  };
  const rtThrow = createHostRuntime({ ctx: throwingCtx, doc: null });
  assert.equal(rtThrow.getRemoteBridgeState().connected, false);
  assert.equal(rtThrow.openHostBridgeDialog().ok, false);
  assert.equal((await rtThrow.openExternal('https://a.example')).ok, false);
  assert.equal((await rtThrow.writeClipboardText('a')).ok, false);
  assert.equal((await rtThrow.exportText({ filename: 'a', content: '' })).ok, false);
  assert.equal((await rtThrow.importText()).ok, false);
  assert.equal(rtThrow.hasSectionTarget('x'), false);
  assert.ok(rtThrow.redactText('access_token=secret123456').toLowerCase().includes('redacted') && !rtThrow.redactText('access_token=secret123456').includes('secret123456'));

  const { ctx: legacyCtx } = makeBaseCtx();
  const legacyRt = createHostRuntime({ ctx: legacyCtx, doc: null });
  assert.equal(legacyRt.openHostBridgeDialog().reason, 'ERR_HOST_BRIDGE_DIALOG_UNSUPPORTED');
  assert.equal((await legacyRt.openExternal('https://a.example')).reason, 'ERR_OPEN_EXTERNAL_UNSUPPORTED');
  assert.equal((await legacyRt.writeClipboardText('a')).reason, 'ERR_CLIPBOARD_UNSUPPORTED');
  assert.equal((await legacyRt.exportText({ filename: 'a', content: '' })).reason, 'ERR_FILES_EXPORT_UNSUPPORTED');
  assert.equal((await legacyRt.importText()).reason, 'ERR_FILES_IMPORT_UNSUPPORTED');
  assert.equal(legacyRt.hasSectionTarget('anything'), true);
  assert.equal(await legacyRt.whenDomReady(), true);
  const gTid = legacyRt.setTimeout(() => {}, 5000);
  legacyRt.clearTimeout(gTid);
  const gIid = legacyRt.setInterval(() => {}, 5000);
  legacyRt.clearInterval(gIid);

  // 3. Rich Quick Panel Tier-2 schema items (subtitle, badges, actions[], button tooltips)
  const richSchema = buildQuickPanelSchema({
    snapshot: {
      globalConfig: {
        malformed: false,
        servers: [
          { name: 'auth_srv', transport: 'streamable_http', disabled: false, runtime: { hasAuthToken: false, needsAuth: true, toolCount: 0 } },
          { name: 'ok_srv', transport: 'stdio', disabled: false, runtime: { hasAuthToken: true, needsAuth: false, toolCount: 12 } },
        ],
      },
      pluginServers: [],
    },
    mode: 'host-bridge',
    surface: 'desktop',
    lang: 'en',
    supportsOAuth: true,
  });
  const listItems = richSchema.tree.children
    .find((n) => n.id === 'mcp-summary-section')
    .children.find((n) => n.id === 'mcp-server-list').items;
  assert.equal(listItems[0].subtitle, 'Streamable HTTP');
  assert.equal(listItems[0].badges[0].variant, 'warning');
  assert.equal(listItems[0].actions.length, 2);
  assert.equal(listItems[0].actions[0].actionId, 'start-oauth');
  assert.equal(listItems[1].subtitle, 'Stdio · 12 tools');
  assert.equal(listItems[1].badges[0].variant, 'success');
  assert.equal(listItems[1].actions.length, 1);

  const quickActions = richSchema.tree.children.find((n) => n.id === 'mcp-quick-actions').children;
  assert.ok(quickActions[0].tooltip);
  assert.ok(quickActions[1].tooltip);
}));

test('NMCP-TC-067A (Extenra v3.7.0 host-runtime updates facade coverage): supported, unsupported, error redaction, and status subscription', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0009', async () => {
  // 1. Unsupported pre-v3.7.0 host (ctx.updates absent)
  const { ctx: legacyCtx } = makeBaseCtx();
  const legacyRt = createHostRuntime({ ctx: legacyCtx, doc: null });
  assert.equal(legacyRt.hasUpdates(), false);
  assert.equal((await legacyRt.getUpdateStatus()).reason, 'ERR_UPDATES_UNSUPPORTED');
  assert.equal((await legacyRt.checkForUpdates()).reason, 'ERR_UPDATES_UNSUPPORTED');
  const legacyReq = await legacyRt.requestSelfUpdate();
  assert.equal(legacyReq.ok, false);
  assert.equal(legacyReq.supported, false);
  assert.equal(legacyReq.reason, 'ERR_UPDATES_UNSUPPORTED');
  const noopUnsub = legacyRt.onUpdateStatusChange(() => {});
  assert.equal(typeof noopUnsub, 'function');
  noopUnsub();

  // 2. Desktop v3.7.0 host with ctx.updates + live subscription
  let statusCb = null;
  const { ctx: v370Ctx } = makeBaseCtx({
    env: { surface: 'desktop', hostVersion: '3.7.0', layoutMode: 'desktop', capabilities: { hasConfigBridge: true } },
    updates: {
      getStatus: async () => ({
        ok: true,
        supported: true,
        pluginId: 'antigravity-mcp-manager',
        currentVersion: '4.6.0',
        latestVersion: '4.7.0',
        updateAvailable: true,
        releaseTag: 'v4.7.0',
        releaseUrl: 'https://github.com/jaeseongs95/antigravity-mcp-manager/releases/tag/v4.7.0',
        publishedAt: '2026-12-01T00:00:00Z',
        source: 'jaeseongs95/antigravity-mcp-manager',
        trustedSource: true,
        reason: null,
        checkedAt: '2026-12-01T01:00:00Z',
        host: { currentVersion: '3.7.0', latestVersion: '3.7.0', updateAvailable: false, restartRequired: false, stagedVersion: null },
      }),
      check: async () => ({
        ok: true,
        supported: true,
        currentVersion: '4.6.0',
        latestVersion: '4.6.0',
        updateAvailable: false,
      }),
      requestUpdate: async () => ({
        ok: true,
        supported: true,
        applied: true,
        pluginId: 'antigravity-mcp-manager',
        version: '4.7.0',
        requiresTrustApproval: true,
        liveRendererBundleSha256: 'b'.repeat(64),
        verifiedTier: 'release-checksum-verified',
        signatureVerified: false,
        reason: null,
      }),
      onStatusChange: (cb) => {
        statusCb = cb;
        return () => {
          statusCb = null;
        };
      },
    },
  });
  const rt = createHostRuntime({ ctx: v370Ctx, doc: null });
  assert.equal(rt.hasUpdates(), true);
  const st = await rt.getUpdateStatus();
  assert.equal(st.ok, true);
  assert.equal(st.updateAvailable, true);
  assert.equal(st.host.currentVersion, '3.7.0');
  const chk = await rt.checkForUpdates();
  assert.equal(chk.updateAvailable, false);
  const req = await rt.requestSelfUpdate();
  assert.equal(req.applied, true);
  assert.equal(req.requiresTrustApproval, true);
  assert.equal(req.requiresHostApproval, false);
  assert.deepEqual(req.expandedPermissions, []);
  assert.equal(req.liveRendererBundleSha256, 'b'.repeat(64));

  // Extenra v3.8.2+ requiresHostApproval & expandedPermissions preservation + redaction
  const { ctx: hostApproveCtx } = makeBaseCtx({
    env: { surface: 'desktop', hostVersion: '3.9.3', layoutMode: 'desktop', capabilities: { hasConfigBridge: true } },
    updates: {
      getStatus: async () => ({ ok: true, supported: true, updateAvailable: true }),
      check: async () => ({ ok: true, supported: true, updateAvailable: true }),
      requestUpdate: async () => ({
        ok: false,
        supported: true,
        applied: false,
        requiresHostApproval: true,
        expandedPermissions: ['net.httpsHosts', 'token=secret_perm_9988'],
        reason: 'ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL',
      }),
      onStatusChange: () => () => {},
    },
  });
  const hostApproveRt = createHostRuntime({ ctx: hostApproveCtx, doc: null });
  const hostApproveRes = await hostApproveRt.requestSelfUpdate();
  assert.equal(hostApproveRes.ok, false);
  assert.equal(hostApproveRes.applied, false);
  assert.equal(hostApproveRes.requiresHostApproval, true);
  assert.equal(hostApproveRes.reason, 'ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL');
  assert.equal(hostApproveRes.expandedPermissions[0], 'net.httpsHosts');
  assert.equal(hostApproveRes.expandedPermissions[1].includes('secret_perm_9988'), false);

  const seen = [];
  const unsub = rt.onUpdateStatusChange((s) => seen.push(s));
  statusCb({ ok: true, supported: true, updateAvailable: true, latestVersion: '4.9.0' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].latestVersion, '4.9.0');
  unsub();
  assert.equal(statusCb, null);

  // 3. Throwing updates methods redact secrets in error reasons
  const { ctx: throwCtx } = makeBaseCtx({
    env: { surface: 'desktop', hostVersion: '3.7.0', layoutMode: 'desktop', capabilities: { hasConfigBridge: true } },
    updates: {
      getStatus: async () => {
        throw new Error('fail Authorization: Bearer secret_token_123456');
      },
      check: async () => {
        throw new Error('check fail access_token=tok_abcdef123456');
      },
      requestUpdate: async () => {
        throw new Error('apply fail x-api-key: secret_api_key_987654');
      },
      onStatusChange: () => () => {},
    },
  });
  const throwRt = createHostRuntime({ ctx: throwCtx, doc: null });
  const badSt = await throwRt.getUpdateStatus();
  assert.equal(badSt.ok, false);
  assert.equal(badSt.reason.includes('secret_token_123456'), false);
  const badChk = await throwRt.checkForUpdates();
  assert.equal(badChk.ok, false);
  assert.equal(badChk.reason.includes('tok_abcdef123456'), false);
  const badReq = await throwRt.requestSelfUpdate();
  assert.equal(badReq.ok, false);
  assert.equal(badReq.applied, false);
  assert.equal(badReq.reason.includes('secret_api_key_987654'), false);

  // 4. Shell deduplicates update-available toasts per latestVersion and updates command labels on locale switch
  let shellUpdateCb = null;
  let shellLocaleCb = null;
  const shellToasts = [];
  const cmdUpdates = [];
  const { ctx: shellCtx } = makeBaseCtx({
    env: { surface: 'desktop', hostVersion: '3.7.0', layoutMode: 'desktop', capabilities: { hasConfigBridge: true } },
    i18n: {
      getLocale: () => 'en',
      onDidChange: (cb) => {
        shellLocaleCb = cb;
        return () => {};
      },
    },
    ui: {
      openPanel: () => ({ setTitle: () => {}, update: () => {}, close: () => {} }),
      openModal: () => ({ setTitle: () => {}, close: () => {} }),
      registerSettingsPage: () => ({ dispose: () => {} }),
      registerSectionAction: () => ({ dispose: () => {} }),
      registerStatusItem: () => ({ update: () => {}, dispose: () => {} }),
      registerCommand: () => ({
        update: (patch) => cmdUpdates.push(patch),
        dispose: () => {},
      }),
      showToast: (t) => shellToasts.push(t),
      confirm: async () => true,
    },
    updates: {
      getStatus: async () => ({ ok: true, supported: true, updateAvailable: false }),
      check: async () => ({ ok: true, supported: true, updateAvailable: false }),
      requestUpdate: async () => ({ ok: true, supported: true, applied: false }),
      onStatusChange: (cb) => {
        shellUpdateCb = cb;
        return () => {
          shellUpdateCb = null;
        };
      },
    },
  });
  const shellRt = createHostRuntime({ ctx: shellCtx, doc: null });
  const shell = createMcpV3Shell({
    runtime: shellRt,
    service: {
      getSnapshot: async () => ({
        globalConfig: { exists: true, sha256: 's0', malformed: false, rawText: '{}', servers: [] },
        pluginServers: [],
        collisions: { globalCollisions: [], pluginCollisions: [] },
        legacyImport: { exists: false, servers: [] },
      }),
    },
  });
  shell.start();
  await flushAsync();
  shellUpdateCb({ ok: true, supported: true, updateAvailable: false, latestVersion: '4.6.1' });
  assert.equal(shellToasts.length, 0);
  shellUpdateCb({ kind: 'plugin', pluginId: 'antigravity-mcp-manager', plugin: { ok: true, supported: true, updateAvailable: true, latestVersion: '4.9.0' } });
  shellUpdateCb({ kind: 'plugin', pluginId: 'antigravity-mcp-manager', plugin: { ok: true, supported: true, updateAvailable: true, latestVersion: '4.9.0' } });
  assert.equal(shellToasts.length, 1, 'Duplicate update-available status for same version must toast only once');
  shellUpdateCb({ kind: 'plugin', pluginId: 'antigravity-mcp-manager', plugin: { ok: true, supported: true, updateAvailable: true, latestVersion: '4.9.1' } });
  assert.equal(shellToasts.length, 2, 'Newer latestVersion must trigger a new toast');
  assert.equal(typeof shellToasts[0].action?.onClick, 'function', 'Update toast must expose clickable Open action');
  assert.equal(shellToasts[0].action.label, 'Open');
  shellToasts[0].action.onClick();
  if (shellLocaleCb) shellLocaleCb('ko');
  await flushAsync();
  assert.ok(cmdUpdates.length >= 1, 'Locale change must update registered command labels');
  shell.dispose();
  assert.equal(shellUpdateCb, null);
}));

test('NMCP-TC-070A (Extenra SDK v4.9.0 Runtime, Atomic CAS Storage, Visibility & DisposableStore Unit): storage-draft-config-store uses native ctx.storage.compareAndSet with conflict recovery, host-runtime exposes getStorageQuota/isVisible/onVisibilityChange/createDisposableStore and redacts host update summaries, and shell cleans up with and without host DisposableStore', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0010', async () => {
  // 1. storage-draft-config-store with native compareAndSet (success, ERR_STORAGE_CONFLICT throw, false return)
  let stored = undefined;
  let casCalls = 0;
  let forceConflictThrow = false;
  let forceConflictFalse = false;
  const casStorage = {
    async get() {
      return stored;
    },
    async set(_k, val) {
      stored = val;
      return true;
    },
    async compareAndSet(_k, expected, next) {
      casCalls += 1;
      if (forceConflictThrow) {
        stored = { schemaVersion: 1, rawText: '{"mcpServers":{"concurrent":{"url":"https://c.example/mcp"}}}\n' };
        const err = new Error('ERR_STORAGE_CONFLICT');
        err.code = 'ERR_STORAGE_CONFLICT';
        throw err;
      }
      if (forceConflictFalse) {
        stored = { schemaVersion: 1, rawText: '{"mcpServers":{"other":{"url":"https://o.example/mcp"}}}\n' };
        return false;
      }
      assert.deepEqual(expected, stored);
      stored = next;
      return true;
    },
  };
  const draftStore = createStorageDraftConfigStore(casStorage);
  const w1 = await draftStore.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: null });
  assert.equal(w1.ok, true);
  assert.equal(casCalls, 1);

  forceConflictThrow = true;
  const wThrow = await draftStore.writeGlobalConfig({ rawText: '{"mcpServers":{"a":{"url":"https://a.example/mcp"}}}\n', expectedSha256: w1.sha256 });
  assert.equal(wThrow.ok, false);
  assert.equal(wThrow.code, 'CONFLICT');
  assert.ok(wThrow.actualSha256 && wThrow.actualSha256 !== w1.sha256);

  forceConflictThrow = false;
  forceConflictFalse = true;
  const latestAfterThrow = await draftStore.readGlobalConfig();
  const wFalse = await draftStore.writeGlobalConfig({ rawText: '{"mcpServers":{"b":{"url":"https://b.example/mcp"}}}\n', expectedSha256: latestAfterThrow.sha256 });
  assert.equal(wFalse.ok, false);
  assert.equal(wFalse.code, 'CONFLICT');
  assert.ok(wFalse.actualSha256 && wFalse.actualSha256 !== latestAfterThrow.sha256);

  // 2. host-runtime getStorageQuota (normal, derived remainingBytes, invalid, error, unsupported)
  let quotaResult = { usedBytes: 2048, maxBytes: 262144, remainingBytes: 260096, keyCount: 2 };
  let quotaThrows = false;
  let visibleFlag = true;
  let visCb = null;
  const hostStoreCalls = [];
  const { ctx } = makeBaseCtx({
    storage: {
      get: async () => undefined,
      set: async () => true,
      onDidChange: () => () => {},
      getQuota: async () => {
        if (quotaThrows) throw new Error('quota err');
        return quotaResult;
      },
    },
    lifecycle: {
      onDispose: () => {},
      get isVisible() {
        return visibleFlag;
      },
      onVisibilityChange: (cb) => {
        visCb = cb;
        return () => {
          visCb = null;
        };
      },
      createDisposableStore: () => ({
        isDisposed: false,
        add(d) {
          hostStoreCalls.push(d);
          return d;
        },
        dispose() {
          hostStoreCalls.push('DISPOSED');
        },
      }),
    },
    updates: {
      getStatus: async () => ({
        ok: true,
        supported: true,
        updateAvailable: false,
        host: {
          currentVersion: '3.9.2',
          latestVersion: '3.9.3',
          updateAvailable: true,
          restartRequired: true,
          stagedVersion: '3.9.3 token=secret_host_99',
        },
      }),
      check: async () => ({ ok: true, supported: true, host: {} }),
      requestUpdate: async () => ({ ok: false, supported: true, applied: false }),
      onStatusChange: () => () => {},
    },
  });
  const rt = createHostRuntime({ ctx, doc: null });
  assert.deepEqual(await rt.getStorageQuota(), { usedBytes: 2048, maxBytes: 262144, remainingBytes: 260096, keyCount: 2 });
  quotaResult = { usedBytes: 1024, maxBytes: 4096 };
  assert.deepEqual(await rt.getStorageQuota(), { usedBytes: 1024, maxBytes: 4096, remainingBytes: 3072, keyCount: 0 });
  quotaResult = { usedBytes: 0, maxBytes: 0 };
  assert.equal(await rt.getStorageQuota(), null);
  quotaResult = null;
  assert.equal(await rt.getStorageQuota(), null);
  quotaThrows = true;
  assert.equal(await rt.getStorageQuota(), null);

  assert.equal(rt.isVisible(), true);
  visibleFlag = false;
  assert.equal(rt.isVisible(), false);
  const visEvents = [];
  const unsubVis = rt.onVisibilityChange((ev) => visEvents.push(ev));
  visCb({ visible: false, reason: 'blur' });
  visCb({});
  assert.deepEqual(visEvents, [
    { visible: false, reason: 'blur' },
    { visible: false, reason: 'visibilitychange' },
  ]);
  unsubVis();
  assert.equal(visCb, null);

  const st = await rt.getUpdateStatus();
  assert.equal(st.host.restartRequired, true);
  assert.equal(st.host.updateAvailable, true);
  assert.equal(st.host.currentVersion, '3.9.2');
  assert.equal(st.host.latestVersion, '3.9.3');
  assert.equal(st.host.stagedVersion.includes('secret_host_99'), false);
  const stEmptyHost = await rt.checkForUpdates();
  assert.deepEqual(stEmptyHost.host, {
    currentVersion: null,
    latestVersion: null,
    updateAvailable: false,
    restartRequired: false,
    stagedVersion: null,
  });

  const delegatedStore = rt.createDisposableStore();
  delegatedStore.add(() => {});
  delegatedStore.dispose();
  assert.equal(hostStoreCalls.at(-1), 'DISPOSED');

  // 3. Fallback createDisposableStore & fallback isVisible/onVisibilityChange/getStorageQuota when host omits them
  const { ctx: legacyCtx } = makeBaseCtx();
  const legacyRt = createHostRuntime({ ctx: legacyCtx, doc: null });
  assert.equal(await legacyRt.getStorageQuota(), null);
  assert.equal(legacyRt.isVisible(), true);
  assert.equal(typeof legacyRt.onVisibilityChange(() => {}), 'function');
  const order = [];
  const fbStore = legacyRt.createDisposableStore();
  assert.equal(fbStore.isDisposed, false);
  fbStore.add(null);
  fbStore.add(() => order.push('fn'));
  fbStore.add({ dispose: () => order.push('dispose') });
  fbStore.add({ unregister: () => order.push('unregister') });
  fbStore.add(() => {
    throw new Error('ignore teardown err');
  });
  fbStore.dispose();
  fbStore.dispose(); // idempotent
  assert.equal(fbStore.isDisposed, true);
  assert.deepEqual(order, ['unregister', 'dispose', 'fn']);
  let lateDisposed = false;
  fbStore.add(() => {
    lateDisposed = true;
  });
  assert.equal(lateDisposed, true, 'Adding to an already-disposed store must dispose immediately');

  // 4. Shell fallback disposal without runtime.createDisposableStore
  const disposedFlags = [];
  const fallbackShell = createMcpV3Shell({
    runtime: {
      ...legacyRt,
      createDisposableStore: undefined,
      registerCommand: () => ({ unregister: () => disposedFlags.push('cmd') }),
      registerSettingsPage: () => ({ dispose: () => disposedFlags.push('settings') }),
      registerSectionAction: () => ({ dispose: () => disposedFlags.push('section') }),
      onStorageChange: () => () => disposedFlags.push('storage'),
      onThemeChange: () => () => disposedFlags.push('theme'),
      onLocaleChange: () => () => disposedFlags.push('locale'),
      onRemoteBridgeChange: () => () => disposedFlags.push('bridge'),
    },
    service: {
      getSnapshot: async () => ({
        globalConfig: { exists: true, sha256: 's0', malformed: false, rawText: '{}', servers: [] },
        pluginServers: [],
        collisions: { globalCollisions: [], pluginCollisions: [] },
        legacyImport: { exists: false, servers: [] },
      }),
    },
  });
  fallbackShell.start();
  fallbackShell.dispose();
  assert.ok(disposedFlags.includes('cmd') && disposedFlags.includes('settings') && disposedFlags.includes('storage'));
}));

test('NMCP-TC-071A (Extenra SDK v4.10.0 PersistenceMode, Shortcut & Overlay pushEscapeHandler Unit): host-runtime exposes getStoragePersistenceMode safely, shell registers Alt+Shift+M shortcut, and modal/settings overlays wire and dispose pushEscapeHandler', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0011', async () => {
  // 1. host-runtime.getStoragePersistenceMode (normal, empty, throwing, unsupported)
  let persistMode = 'gm-storage';
  let persistThrows = false;
  const { ctx } = makeBaseCtx({
    storage: {
      get: async () => undefined,
      set: async () => true,
      onDidChange: () => () => {},
      getPersistenceMode: () => {
        if (persistThrows) throw new Error('mode err');
        return persistMode;
      },
    },
  });
  const rt = createHostRuntime({ ctx, doc: null });
  assert.equal(rt.getStoragePersistenceMode(), 'gm-storage');
  persistMode = '   ';
  assert.equal(rt.getStoragePersistenceMode(), null);
  persistThrows = true;
  assert.equal(rt.getStoragePersistenceMode(), null);
  const { ctx: legacyCtx } = makeBaseCtx();
  assert.equal(createHostRuntime({ ctx: legacyCtx, doc: null }).getStoragePersistenceMode(), null);

  // 2. Shell registers shortcut Alt+Shift+M and wires pushEscapeHandler on openModal with clean removal on close
  const registeredCmdSpecs = new Map();
  let pushedEscapeFn = null;
  let escapeRemoved = false;
  let modalOnClose = null;
  const bodyEl = { appendChild() {}, firstChild: null, removeChild() {} };
  const fakeDoc = {
    createElement: (tag) => {
      const node = {
        tagName: String(tag).toUpperCase(),
        children: [],
        attributes: {},
        style: {},
        textContent: '',
        className: '',
        firstChild: null,
        parentNode: null,
        setAttribute(k, v) {
          this.attributes[k] = String(v);
        },
        getAttribute(k) {
          return this.attributes[k] ?? null;
        },
        appendChild(c) {
          c.parentNode = this;
          this.children.push(c);
          this.firstChild = this.children[0] || null;
          return c;
        },
        removeChild(c) {
          const i = this.children.indexOf(c);
          if (i >= 0) this.children.splice(i, 1);
          c.parentNode = null;
          this.firstChild = this.children[0] || null;
          return c;
        },
        addEventListener() {},
      };
      return node;
    },
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t), parentNode: null }),
  };

  const managedAbortListeners = [];
  const shellAc = new AbortController();
  const { ctx: shellCtx } = makeBaseCtx({
    lifecycle: {
      signal: shellAc.signal,
      onDispose: () => {},
      addManagedListener: (target, type, fn, opts) => {
        managedAbortListeners.push({ target, type, opts });
        target.addEventListener(type, fn, opts);
        return () => target.removeEventListener(type, fn, opts);
      },
    },
    ui: {
      registerCommand: (id, spec) => {
        registeredCmdSpecs.set(id, spec);
        return { dispose() {} };
      },
      registerSettingsPage: () => ({ dispose() {} }),
      registerSectionAction: () => ({ dispose() {} }),
      registerStatusItem: () => ({ update() {}, dispose() {} }),
      openPanel: () => ({ update() {}, close() {} }),
      openModal: (opts) => {
        modalOnClose = opts.onClose;
        return {
          kind: 'modal',
          surfaceMode: 'modal',
          bodyEl,
          pushEscapeHandler: (fn) => {
            pushedEscapeFn = fn;
            return () => {
              escapeRemoved = true;
            };
          },
          setTitle() {},
          close() {
            if (modalOnClose) modalOnClose();
          },
        };
      },
      showToast: () => ({ id: 't', dismiss() {} }),
      confirm: async () => true,
    },
  });
  const shellRt = createHostRuntime({ ctx: shellCtx, doc: fakeDoc });
  const shell = createMcpV3Shell({
    runtime: shellRt,
    doc: fakeDoc,
    service: {
      getSnapshot: async () => ({
        ok: true,
        globalConfig: { exists: true, sha256: 's0', malformed: false, rawText: '{}', servers: [] },
        pluginServers: [],
        collisions: { globalCollisions: [], pluginCollisions: [] },
        legacyImport: { exists: false, servers: [] },
      }),
    },
  });
  shell.start();
  assert.equal(managedAbortListeners.length, 1, 'Shell must subscribe to runtime.signal abort via addManagedListener');
  assert.equal(managedAbortListeners[0].target, shellAc.signal);
  assert.equal(managedAbortListeners[0].type, 'abort');
  assert.equal(registeredCmdSpecs.get('open-mcp-manager')?.shortcut, 'Alt+Shift+M');
  const modal = shell.openFullModal();
  assert.ok(modal);
  assert.equal(typeof pushedEscapeFn, 'function', 'openFullModal must register panel handleEscape via pushEscapeHandler');
  assert.equal(pushedEscapeFn(), false, 'When no sub-panel is open, handleEscape must return false so host closes modal');
  modal.close();
  assert.equal(escapeRemoved, true, 'Closing modal must remove registered pushEscapeHandler');
  shellAc.abort();
  assert.equal(shell.openFullModal(), null, 'Aborting managed signal listener must dispose shell');

  // Also cover fallback path when mock runtime omits addManagedListener
  const fallbackAc = new AbortController();
  const fallbackShell = createMcpV3Shell({
    runtime: { ...shellRt, addManagedListener: undefined, signal: fallbackAc.signal },
    doc: fakeDoc,
  });
  fallbackShell.start();
  fallbackAc.abort();
  assert.equal(fallbackShell.openFullModal(), null, 'Fallback signal abort listener must also dispose shell');
}));

test('NMCP-TC-073 (Shell-Panel Remote Bridge Disconnect Propagation Regression): full modal and settings canvas disconnects converge to shell status badge "!" and Quick Panel disconnected notice', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0012', async () => {
  const findByTestId = (node, id) => {
    if (!node || typeof node !== 'object') return null;
    if (typeof node.getAttribute === 'function' && node.getAttribute('data-testid') === id) return node;
    for (const child of node.children || []) {
      const hit = findByTestId(child, id);
      if (hit) return hit;
    }
    return null;
  };
  const triggerClick = (node) => {
    assert.ok(node, 'Target element must exist before clicking');
    for (const fn of node.listeners?.get('click') || []) {
      fn({ preventDefault() {}, stopPropagation() {} });
    }
  };

  const fakeDoc = makeFakeDoc();
  const statusUpdates = [];
  const sectionUpdates = [];
  const quickPanelStates = [];
  const activeTimerIds = new Set();
  let nextTimerId = 1;
  let quickPanelOnAction = null;
  let modalBody = null;
  let settingsRender = null;
  let settingsOnClose = null;
  let globalReadMode = 'ok';
  let globalReadCalls = 0;
  let deferredGlobalRead = null;
  let deferredStartOAuth = null;
  let deferredRefreshServer = null;
  let writeDisconnected = false;
  let refreshDisconnected = false;
  let oauthStartDisconnected = false;

  const globalRaw = JSON.stringify({ mcpServers: { srv1: { url: 'https://srv1.example/mcp' } } }, null, 2);
  const { ctx } = makeBaseCtx({
    env: {
      surface: 'remote-web',
      layoutMode: 'desktop',
      capabilities: { hasConfigBridge: true, hasRemoteHostBridge: true },
    },
    configBridge: {
      scopes: [
        {
          scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP,
          access: 'rw',
          supportsRefresh: true,
          actions: ['get-states', 'start-oauth', 'complete-oauth', 'disconnect-oauth', 'refresh-server'],
        },
        { scopeId: HOST_CONFIG_SCOPES.PLUGIN_MCP, access: 'ro' },
        { scopeId: HOST_CONFIG_SCOPES.LEGACY_MCP, access: 'ro' },
      ],
      read: async (scopeId) => {
        if (scopeId !== HOST_CONFIG_SCOPES.GLOBAL_MCP) return { ok: true, status: 'missing' };
        globalReadCalls += 1;
        if (deferredGlobalRead) {
          const waiter = deferredGlobalRead;
          deferredGlobalRead = null;
          return waiter.promise;
        }
        if (globalReadMode === 'disconnected') {
          return { ok: false, status: 'unavailable', reason: REMOTE_HOST_NOT_CONNECTED_CODE };
        }
        if (globalReadMode === 'throw-disconnected') {
          const err = new Error(REMOTE_HOST_NOT_CONNECTED_CODE);
          err.code = REMOTE_HOST_NOT_CONNECTED_CODE;
          throw err;
        }
        return { ok: true, status: 'ok', rawText: globalRaw, sha256: 'sha-srv1' };
      },
      write: async () => {
        if (writeDisconnected) {
          return { ok: false, reason: REMOTE_HOST_NOT_CONNECTED_CODE };
        }
        return { ok: true, currentSha256: 'sha-srv1-next', hostRefreshed: true };
      },
      refresh: async () => {
        if (refreshDisconnected) {
          return { ok: false, hostRefreshed: false, reason: REMOTE_HOST_NOT_CONNECTED_CODE, hostRefreshReason: REMOTE_HOST_NOT_CONNECTED_CODE };
        }
        return { ok: true, hostRefreshed: true };
      },
      invokeAction: async (_scopeId, actionId) => {
        if (actionId === 'get-states') {
          return {
            ok: true,
            servers: {
              srv1: { status: 'MCP_SERVER_STATUS_NEEDS_AUTH', hasAuthToken: false, needsAuth: true, toolCount: 0 },
            },
          };
        }
        if (actionId === 'start-oauth') {
          if (deferredStartOAuth) {
            const waiter = deferredStartOAuth;
            deferredStartOAuth = null;
            return waiter.promise;
          }
          if (oauthStartDisconnected) {
            return { ok: false, reason: REMOTE_HOST_NOT_CONNECTED_CODE };
          }
          return {
            ok: true,
            mode: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT',
            authUrl: 'https://auth.example.com/authorize?client_id=c1',
            opened: false,
          };
        }
        if (actionId === 'refresh-server' && deferredRefreshServer) {
          const waiter = deferredRefreshServer;
          deferredRefreshServer = null;
          return waiter.promise;
        }
        return { ok: true, hostRefreshed: true };
      },
    },
    ui: {
      registerStatusItem: () => ({
        update: (patch) => statusUpdates.push(patch),
        dispose() {},
      }),
      registerSectionAction: () => ({
        update: (patch) => sectionUpdates.push(patch),
        dispose() {},
      }),
      registerSettingsPage: (spec) => {
        settingsRender = spec.render;
        settingsOnClose = spec.onClose;
        return { open() {}, dispose() {} };
      },
      registerCommand: () => ({ update() {}, dispose() {} }),
      openPanel: (opts) => {
        quickPanelOnAction = opts.onAction;
        quickPanelStates.push(opts.state);
        return {
          update: (_tree, nextState) => quickPanelStates.push(nextState),
          setTitle() {},
          close() {},
        };
      },
      openModal: (opts) => {
        modalBody = makeFakeElement('div');
        return {
          kind: 'modal',
          surfaceMode: 'modal',
          bodyEl: modalBody,
          setTitle() {},
          close: () => opts.onClose?.(),
        };
      },
      showToast: () => ({ id: 't', dismiss() {} }),
      confirm: async () => true,
    },
  });

  const rawRuntime = createHostRuntime({ ctx, doc: fakeDoc });
  const pendingShellOps = [];
  const trackShellOp = (p) => {
    pendingShellOps.push(p);
    return p;
  };
  const settleShellUi = async () => {
    await flushAsync();
    while (pendingShellOps.length > 0) {
      const batch = pendingShellOps.splice(0, pendingShellOps.length);
      await Promise.allSettled(batch);
      await flushAsync();
    }
  };
  let overrideStoreMode = null;
  const runtime = {
    ...rawRuntime,
    getConfigStoreMode: () => overrideStoreMode || rawRuntime.getConfigStoreMode(),
    setTimeout: (_fn, _ms) => {
      const id = nextTimerId++;
      activeTimerIds.add(id);
      return id;
    },
    clearTimeout: (id) => {
      activeTimerIds.delete(id);
    },
    createConfigService: () => {
      const svc = rawRuntime.createConfigService();
      const wrapped = Object.create(svc);
      wrapped.getSnapshot = (opts) => trackShellOp(svc.getSnapshot(opts));
      wrapped.toggleServerDisabled = (opts) => trackShellOp(svc.toggleServerDisabled(opts));
      wrapped.refreshHostMcpServers = () => trackShellOp(svc.refreshHostMcpServers());
      wrapped.refreshHostMcpServer = (opts) => trackShellOp(svc.refreshHostMcpServer(opts));
      wrapped.startServerOAuth = (opts) => trackShellOp(svc.startServerOAuth(opts));
      return wrapped;
    },
  };
  const shell = createMcpV3Shell({ runtime, doc: fakeDoc });
  shell.start();
  await settleShellUi();

  // Initial connected state: status bar shows server count '1' and Quick Panel has showRemoteBridgeNotice=false
  shell.openQuickPanel();
  await settleShellUi();
  assert.equal(statusUpdates.at(-1)?.badge, '1', 'Connected status item must show server count 1');
  assert.equal(quickPanelStates.at(-1)?.showRemoteBridgeNotice, false);

  // 1) Full Modal mutation returns ERR_REMOTE_HOST_NOT_CONNECTED -> must propagate to shell status badge '!' & Quick Panel
  const modalHandle = shell.openFullModal();
  await settleShellUi();
  writeDisconnected = true;
  triggerClick(findByTestId(modalBody, 'btn-toggle-srv1'));
  await settleShellUi();
  assert.ok(findByTestId(modalBody, 'remote-bridge-disconnected-notice'), 'Full modal must enter disconnected state');
  assert.equal(statusUpdates.at(-1)?.badge, '!', 'Full modal mutation disconnect must propagate badge "!" to status bar');
  assert.equal(sectionUpdates.at(-1)?.badge, '!', 'Full modal mutation disconnect must propagate badge "!" to section action');
  assert.equal(
    quickPanelStates.at(-1)?.showRemoteBridgeNotice,
    true,
    'Full modal mutation disconnect must propagate showRemoteBridgeNotice=true to Quick Panel'
  );
  assert.equal(quickPanelStates.at(-1)?.mode, 'remote-bridge-disconnected');

  // Recover via Retry inside full modal -> status bar returns to '1' and Quick Panel exits disconnected notice
  writeDisconnected = false;
  triggerClick(findByTestId(modalBody, 'btn-retry-remote-bridge'));
  await settleShellUi();
  assert.equal(statusUpdates.at(-1)?.badge, '1', 'Retry recovery in full modal must restore server count badge');
  assert.equal(quickPanelStates.at(-1)?.showRemoteBridgeNotice, false);

  // 2) Full Modal loadSnapshot rejects ERR_REMOTE_HOST_NOT_CONNECTED -> must propagate to shell status badge '!' & Quick Panel
  globalReadMode = 'disconnected';
  triggerClick(findByTestId(modalBody, 'btn-refresh'));
  await settleShellUi();
  assert.ok(findByTestId(modalBody, 'remote-bridge-disconnected-notice'), 'Full modal loadSnapshot reject must show notice');
  assert.equal(statusUpdates.at(-1)?.badge, '!', 'Full modal loadSnapshot reject must propagate badge "!" to status bar');
  assert.equal(quickPanelStates.at(-1)?.showRemoteBridgeNotice, true);
  assert.equal(quickPanelStates.at(-1)?.mode, 'remote-bridge-disconnected');
  modalHandle.close();

  // 3) Settings Canvas panel disconnect also propagates to shell status badge '!' & Quick Panel
  globalReadMode = 'ok';
  await shell.refreshSnapshot();
  await settleShellUi();
  assert.equal(statusUpdates.at(-1)?.badge, '1');
  assert.equal(quickPanelStates.at(-1)?.showRemoteBridgeNotice, false);

  const settingsRoot = makeFakeElement('div');
  settingsRender(settingsRoot, { kind: 'inline-settings', surfaceMode: 'inline-settings', setTitle() {} });
  await settleShellUi();
  globalReadMode = 'disconnected';
  triggerClick(findByTestId(settingsRoot, 'btn-refresh'));
  await settleShellUi();
  assert.equal(statusUpdates.at(-1)?.badge, '!', 'Settings canvas disconnect must propagate badge "!" to status bar');
  assert.equal(quickPanelStates.at(-1)?.showRemoteBridgeNotice, true);
  settingsOnClose();

  // 4) Reverse direction: Quick Panel action detects ERR_REMOTE_HOST_NOT_CONNECTED while Full Modal is open
  //    with active OAuth polling timer AND open server editor -> Full Modal immediately transitions, stops OAuth timer, and scrubs editor
  globalReadMode = 'ok';
  await shell.refreshSnapshot();
  await settleShellUi();
  const modalHandleRev = shell.openFullModal();
  await settleShellUi();
  const modalRootEl = modalBody.children.find((c) => c.getAttribute?.('data-agy-mcp-mode'));
  assert.equal(modalRootEl?.getAttribute('data-agy-mcp-mode'), 'host-bridge');
  triggerClick(findByTestId(modalBody, 'btn-auth-srv1'));
  await settleShellUi();
  assert.equal(activeTimerIds.size, 1, 'OAuth redirect poll timer must be active in Full Modal before disconnect');
  triggerClick(findByTestId(modalBody, 'btn-edit-srv1'));
  assert.ok(findByTestId(modalBody, 'server-editor-card'), 'Server editor must be open in Full Modal before disconnect');

  refreshDisconnected = true;
  quickPanelOnAction({ actionId: 'refresh' });
  await settleShellUi();
  refreshDisconnected = false;
  assert.equal(statusUpdates.at(-1)?.badge, '!');
  assert.equal(modalRootEl?.getAttribute('data-agy-mcp-mode'), 'remote-bridge-disconnected');
  assert.ok(findByTestId(modalBody, 'remote-bridge-disconnected-notice'), 'Quick Panel disconnect must switch open Full Modal to disconnected notice');
  assert.equal(findByTestId(modalBody, 'server-editor-card'), null, 'Open server editor draft must be scrubbed on reverse disconnect');
  assert.equal(findByTestId(modalBody, 'oauth-flow-panel'), null, 'Open OAuth flow card must be scrubbed on reverse disconnect');
  assert.equal(activeTimerIds.size, 0, 'Active OAuth poll timers must be cleared on reverse disconnect');
  modalHandleRev.close();

  // 5) Reverse direction via shell.refreshSnapshot() (both thrown & store-mode disconnect) -> open Settings Canvas transitions & clears timers/editor
  const settingsRootRev = makeFakeElement('div');
  settingsRender(settingsRootRev, { kind: 'inline-settings', surfaceMode: 'inline-settings', setTitle() {} });
  await settleShellUi();
  const settingsPanelEl = settingsRootRev.children.find((c) => c.getAttribute?.('data-agy-mcp-mode'));
  assert.equal(settingsPanelEl?.getAttribute('data-agy-mcp-mode'), 'host-bridge');
  triggerClick(findByTestId(settingsRootRev, 'btn-auth-srv1'));
  await settleShellUi();
  triggerClick(findByTestId(settingsRootRev, 'btn-edit-srv1'));
  assert.equal(activeTimerIds.size, 1);
  assert.ok(findByTestId(settingsRootRev, 'server-editor-card'));

  globalReadMode = 'throw-disconnected';
  await shell.refreshSnapshot();
  await settleShellUi();
  assert.equal(settingsPanelEl?.getAttribute('data-agy-mcp-mode'), 'remote-bridge-disconnected');
  assert.ok(findByTestId(settingsRootRev, 'remote-bridge-disconnected-notice'));
  assert.equal(findByTestId(settingsRootRev, 'server-editor-card'), null);
  assert.equal(activeTimerIds.size, 0);

  // Recover, then test getConfigStoreMode() === 'remote-bridge-disconnected' branch + simultaneous Full Modal & Settings Canvas mount
  globalReadMode = 'ok';
  triggerClick(findByTestId(settingsRootRev, 'btn-retry-remote-bridge'));
  await settleShellUi();
  assert.equal(settingsPanelEl?.getAttribute('data-agy-mcp-mode'), 'host-bridge');

  const simulModal = shell.openFullModal();
  await settleShellUi();
  const simulModalEl = modalBody.children.find((c) => c.getAttribute?.('data-agy-mcp-mode'));
  triggerClick(findByTestId(settingsRootRev, 'btn-auth-srv1'));
  await settleShellUi();
  triggerClick(findByTestId(settingsRootRev, 'btn-edit-srv1'));
  assert.equal(activeTimerIds.size, 1);
  assert.ok(findByTestId(settingsRootRev, 'server-editor-card'));

  // Disconnect detected in Full Modal propagates across shell to simultaneously mounted Settings Canvas too
  writeDisconnected = true;
  triggerClick(findByTestId(modalBody, 'btn-toggle-srv1'));
  await settleShellUi();
  writeDisconnected = false;
  assert.equal(simulModalEl?.getAttribute('data-agy-mcp-mode'), 'remote-bridge-disconnected');
  assert.equal(settingsPanelEl?.getAttribute('data-agy-mcp-mode'), 'remote-bridge-disconnected');
  assert.equal(findByTestId(settingsRootRev, 'server-editor-card'), null);
  assert.equal(activeTimerIds.size, 0);

  // Also verify store-mode disconnect branch in refreshSnapshot propagates cleanly
  triggerClick(findByTestId(modalBody, 'btn-retry-remote-bridge'));
  triggerClick(findByTestId(settingsRootRev, 'btn-retry-remote-bridge'));
  await settleShellUi();
  assert.equal(simulModalEl?.getAttribute('data-agy-mcp-mode'), 'host-bridge');
  overrideStoreMode = 'remote-bridge-disconnected';
  await shell.refreshSnapshot();
  await settleShellUi();
  assert.equal(simulModalEl?.getAttribute('data-agy-mcp-mode'), 'remote-bridge-disconnected');
  assert.equal(settingsPanelEl?.getAttribute('data-agy-mcp-mode'), 'remote-bridge-disconnected');
  overrideStoreMode = null;

  // 6) In-flight concurrency race fencing (disconnect epoch guards):
  //    (a) Stale in-flight shell.refreshSnapshot() resolving after disconnect must NOT revert badge '!' / disconnected notice
  const makeDeferred = () => {
    let resolve;
    const promise = new Promise((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };
  const waitForCond = async (fn, label, timeoutMs = 3000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.fail(`Timed out waiting for: ${label}`);
  };
  triggerClick(findByTestId(modalBody, 'btn-retry-remote-bridge'));
  triggerClick(findByTestId(settingsRootRev, 'btn-retry-remote-bridge'));
  await settleShellUi();
  assert.equal(statusUpdates.at(-1)?.badge, '1');
  assert.equal(simulModalEl?.getAttribute('data-agy-mcp-mode'), 'host-bridge');

  const staleSnapDef = makeDeferred();
  deferredGlobalRead = staleSnapDef;
  const inflightShellSnap = shell.refreshSnapshot();
  await waitForCond(() => deferredGlobalRead === null, 'in-flight shell.refreshSnapshot() entered read()');
  // Disconnect occurs while shell.refreshSnapshot() is still in flight
  refreshDisconnected = true;
  quickPanelOnAction({ actionId: 'refresh' });
  await waitForCond(
    () => statusUpdates.at(-1)?.badge === '!' && quickPanelStates.at(-1)?.mode === 'remote-bridge-disconnected',
    'disconnect propagated during in-flight shell.refreshSnapshot()'
  );
  refreshDisconnected = false;
  assert.equal(statusUpdates.at(-1)?.badge, '!', 'Disconnect during in-flight refreshSnapshot must set badge "!"');
  assert.equal(quickPanelStates.at(-1)?.mode, 'remote-bridge-disconnected');
  // Now stale snapshot resolves with connected data -> epoch guard MUST drop it cleanly
  staleSnapDef.resolve({ ok: true, status: 'ok', rawText: globalRaw, sha256: 'sha-srv1-stale' });
  await inflightShellSnap;
  await settleShellUi();
  assert.equal(statusUpdates.at(-1)?.badge, '!', 'Stale in-flight shell.refreshSnapshot() must NOT revert badge from "!"');
  assert.equal(quickPanelStates.at(-1)?.mode, 'remote-bridge-disconnected', 'Stale in-flight shell.refreshSnapshot() must NOT revert Quick Panel mode');
  assert.equal(quickPanelStates.at(-1)?.showRemoteBridgeNotice, true);

  //    (b) In-flight handleStartOAuth() resolving after reverse disconnect must NOT recreate oauth-flow-panel or restart OAuth poll timers
  triggerClick(findByTestId(modalBody, 'btn-retry-remote-bridge'));
  await settleShellUi();
  assert.equal(simulModalEl?.getAttribute('data-agy-mcp-mode'), 'host-bridge');
  const staleOAuthDef = makeDeferred();
  deferredStartOAuth = staleOAuthDef;
  triggerClick(findByTestId(modalBody, 'btn-auth-srv1'));
  await waitForCond(() => deferredStartOAuth === null, 'in-flight handleStartOAuth() entered start-oauth');
  refreshDisconnected = true;
  quickPanelOnAction({ actionId: 'refresh' });
  await waitForCond(
    () => simulModalEl?.getAttribute('data-agy-mcp-mode') === 'remote-bridge-disconnected',
    'reverse disconnect propagated during in-flight handleStartOAuth()'
  );
  refreshDisconnected = false;
  assert.equal(simulModalEl?.getAttribute('data-agy-mcp-mode'), 'remote-bridge-disconnected');
  staleOAuthDef.resolve({
    ok: true,
    mode: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT',
    authUrl: 'https://auth.example.com/authorize?client_id=stale',
    opened: false,
  });
  await settleShellUi();
  assert.equal(simulModalEl?.getAttribute('data-agy-mcp-mode'), 'remote-bridge-disconnected');
  assert.equal(findByTestId(modalBody, 'oauth-flow-panel'), null, 'Stale in-flight startServerOAuth must NOT resurrect OAuth flow card after disconnect');
  assert.equal(activeTimerIds.size, 0, 'Stale in-flight startServerOAuth must NOT start zombie OAuth poll timers after disconnect');
  // Reconnecting after the stale response must NOT surface a ghost OAuth card or zombie timer polluted during disconnect
  triggerClick(findByTestId(modalBody, 'btn-retry-remote-bridge'));
  await settleShellUi();
  assert.equal(simulModalEl?.getAttribute('data-agy-mcp-mode'), 'host-bridge');
  assert.equal(findByTestId(modalBody, 'oauth-flow-panel'), null, 'Ghost OAuth flow card from stale pre-disconnect request must NOT appear on reconnect');
  assert.equal(activeTimerIds.size, 0, 'No zombie OAuth poll timers may survive across reconnect');

  //    (c) In-flight handleRefreshServer() resolving after reverse disconnect (even after subsequent reconnect) must NOT start refresh poll timers or overwrite state
  const staleRefreshDef = makeDeferred();
  deferredRefreshServer = staleRefreshDef;
  triggerClick(findByTestId(modalBody, 'btn-refresh-srv1'));
  await waitForCond(() => deferredRefreshServer === null, 'in-flight handleRefreshServer() entered refresh-server');
  refreshDisconnected = true;
  quickPanelOnAction({ actionId: 'refresh' });
  await waitForCond(
    () => simulModalEl?.getAttribute('data-agy-mcp-mode') === 'remote-bridge-disconnected',
    'reverse disconnect propagated during in-flight handleRefreshServer()'
  );
  refreshDisconnected = false;
  assert.equal(simulModalEl?.getAttribute('data-agy-mcp-mode'), 'remote-bridge-disconnected');
  const readsBeforeStaleRefresh = globalReadCalls;
  staleRefreshDef.resolve({ ok: true, hostRefreshed: true });
  await settleShellUi();
  assert.equal(simulModalEl?.getAttribute('data-agy-mcp-mode'), 'remote-bridge-disconnected');
  assert.equal(globalReadCalls, readsBeforeStaleRefresh, 'Stale in-flight refreshServer must NOT issue post-disconnect getSnapshot() calls');
  assert.equal(activeTimerIds.size, 0, 'Stale in-flight refreshServer must NOT start zombie poll timers after disconnect');
  assert.equal(findByTestId(modalBody, 'status-banner'), null, 'Stale in-flight refreshServer must NOT resurrect status banner after disconnect');

  simulModal.close();
  settingsOnClose();
  shell.dispose();
}));

test('NMCP-TC-074B (Host Config Store refresh-server + Fallback + Quick Panel Per-Server Refresh Unit): covers Desktop v3.10.0 refresh-server action, <3.10.0 Desktop & Remote Web ERR_CONFIG_ACTION_NOT_SUPPORTED fallbacks, Quick Panel per-server schema/busy/polling/error/auth/disconnect handling', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0013', async () => {
  assert.equal(HOST_MCP_ACTIONS.REFRESH_SERVER, 'refresh-server');

  // 1. Desktop v3.10.0 HostBridgeConfigStore with refresh-server in scopes[].actions
  const invoked = [];
  let actionResp = {
    ok: true,
    scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP,
    actionId: 'refresh-server',
    serverName: 'veridger',
    hostRefreshed: true,
    hostRefreshReason: null,
    reason: null,
  };
  let globalRefreshCalls = 0;
  let globalRefreshResp = { ok: true, hostRefreshed: true, hostRefreshReason: null };
  const makeRefreshBridge = (scopes, { includeRefresh = true, includeInvokeAction = true } = {}) => ({
    scopes,
    read: async () => ({ status: 'ok', rawText: '{"mcpServers":{}}', sha256: 's1' }),
    write: async () => ({ ok: true, currentSha256: 's2' }),
    ...(includeRefresh
      ? {
          refresh: async () => {
            globalRefreshCalls += 1;
            return typeof globalRefreshResp === 'function' ? globalRefreshResp() : globalRefreshResp;
          },
        }
      : {}),
    ...(includeInvokeAction
      ? {
          invokeAction: async (scopeId, actionId, payload) => {
            invoked.push({ scopeId, actionId, payload });
            return typeof actionResp === 'function' ? actionResp(scopeId, actionId, payload) : actionResp;
          },
        }
      : {}),
  });

  const desktopV310Store = createHostBridgeConfigStore({
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: makeRefreshBridge([
      {
        scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP,
        access: 'rw',
        supportsRefresh: true,
        actions: ['get-states', 'start-oauth', 'complete-oauth', 'disconnect-oauth', 'refresh-server'],
      },
    ]),
  });
  assert.equal(desktopV310Store.supportsServerRefresh(), true);

  // Invalid serverName guards (empty, prototype key, control char, >128 chars)
  for (const bad of ['   ', '__proto__', 'bad\nname', 'a'.repeat(129)]) {
    const badNameRes = await desktopV310Store.refreshServer({ serverName: bad });
    assert.equal(badNameRes.ok, false);
    assert.equal(badNameRes.code, 'VALIDATION_ERROR');
    assert.equal(badNameRes.hostRefreshReason, 'ERR_INVALID_SERVER_NAME');
  }
  assert.equal(invoked.length, 0);

  // Success path
  const okSrv = await desktopV310Store.refreshServer({ serverName: ' veridger ' });
  assert.deepEqual(okSrv, {
    ok: true,
    supported: true,
    serverName: 'veridger',
    hostRefreshed: true,
    hostRefreshReason: null,
    fallbackUsed: false,
  });
  assert.deepEqual(invoked.at(-1), {
    scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP,
    actionId: 'refresh-server',
    payload: { serverName: 'veridger' },
  });

  // Error code mapping: ERR_INVALID_SERVER_NAME -> VALIDATION_ERROR, ERR_CONFIG_SCOPE_READ_ONLY -> WRITE_JAIL_VIOLATION, invalid response, throw with disconnect
  actionResp = { ok: false, hostRefreshed: false, reason: 'ERR_INVALID_SERVER_NAME' };
  assert.equal((await desktopV310Store.refreshServer({ serverName: 'veridger' })).code, 'VALIDATION_ERROR');
  actionResp = { ok: false, hostRefreshed: false, reason: 'ERR_CONFIG_SCOPE_READ_ONLY' };
  assert.equal((await desktopV310Store.refreshServer({ serverName: 'veridger' })).code, 'WRITE_JAIL_VIOLATION');
  actionResp = { ok: false, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_TIMEOUT', reason: 'ERR_HOST_REFRESH_TIMEOUT' };
  assert.equal((await desktopV310Store.refreshServer({ serverName: 'veridger' })).code, 'ERR_HOST_REFRESH_TIMEOUT');
  actionResp = null;
  assert.equal((await desktopV310Store.refreshServer({ serverName: 'veridger' })).code, 'IO_ERROR');
  actionResp = () => {
    const err = new Error('ERR_REMOTE_HOST_NOT_CONNECTED');
    err.code = 'ERR_REMOTE_HOST_NOT_CONNECTED';
    throw err;
  };
  assert.equal((await desktopV310Store.refreshServer({ serverName: 'veridger' })).code, 'ERR_REMOTE_HOST_NOT_CONNECTED');

  // 2. Desktop < 3.10.0 (actions omits refresh-server) -> skips invokeAction and falls back to bridge.refresh
  const beforeInvoked = invoked.length;
  const desktopV395Store = createHostBridgeConfigStore({
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: makeRefreshBridge([
      {
        scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP,
        access: 'rw',
        supportsRefresh: true,
        actions: ['get-states', 'start-oauth', 'complete-oauth', 'disconnect-oauth'],
      },
    ]),
  });
  assert.equal(desktopV395Store.supportsServerRefresh(), true);
  const desktopFb = await desktopV395Store.refreshServer({ serverName: 'veridger' });
  assert.equal(desktopFb.ok, true);
  assert.equal(desktopFb.fallbackUsed, true);
  assert.equal(invoked.length, beforeInvoked, 'Desktop <3.10.0 must skip invokeAction when actions omits refresh-server');
  assert.equal(globalRefreshCalls, 1);

  // 3. Remote Web (scopes[] has no actions array) paired with Desktop < 3.10.0 returning or throwing ERR_CONFIG_ACTION_NOT_SUPPORTED -> falls back to bridge.refresh
  const remoteWebStore = createHostBridgeConfigStore({
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: makeRefreshBridge([
      { scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw' },
    ]),
  });
  assert.equal(remoteWebStore.supportsServerRefresh(), true);
  actionResp = { ok: false, scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, actionId: 'refresh-server', reason: 'ERR_CONFIG_ACTION_NOT_SUPPORTED' };
  const remoteFbReturn = await remoteWebStore.refreshServer({ serverName: 'veridger' });
  assert.equal(remoteFbReturn.ok, true);
  assert.equal(remoteFbReturn.fallbackUsed, true);
  assert.equal(globalRefreshCalls, 2);

  actionResp = () => {
    const err = new Error('ERR_CONFIG_ACTION_NOT_SUPPORTED');
    err.code = 'ERR_CONFIG_ACTION_NOT_SUPPORTED';
    throw err;
  };
  const remoteFbThrow = await remoteWebStore.refreshServer({ serverName: 'veridger' });
  assert.equal(remoteFbThrow.ok, true);
  assert.equal(remoteFbThrow.fallbackUsed, true);
  assert.equal(globalRefreshCalls, 3);

  // 4. Unsupported host (no invokeAction & no refresh)
  const noRefreshStore = createHostBridgeConfigStore({
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: makeRefreshBridge(
      [{ scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw', supportsRefresh: false, actions: ['get-states'] }],
      { includeRefresh: false, includeInvokeAction: true }
    ),
  });
  assert.equal(noRefreshStore.supportsServerRefresh(), false);
  const unsupSrv = await noRefreshStore.refreshServer({ serverName: 'veridger' });
  assert.equal(unsupSrv.ok, false);
  assert.equal(unsupSrv.supported, false);
  assert.equal(unsupSrv.code, 'ERR_HOST_REFRESH_UNSUPPORTED');

  // 5. buildQuickPanelSchema with supportsServerRefresh & refreshBusyServer (EN & KO)
  const qSchema = buildQuickPanelSchema({
    snapshot: {
      globalConfig: {
        malformed: false,
        servers: [
          { name: 'authSrv', transport: 'streamable_http', disabled: false, runtime: { hasAuthToken: false, needsAuth: true, toolCount: 0 } },
          { name: 'veridger', transport: 'streamable_http', disabled: false, runtime: { hasAuthToken: true, needsAuth: false, toolCount: 37 } },
          { name: 'offSrv', transport: 'stdio', disabled: true, runtime: null },
        ],
      },
      pluginServers: [],
    },
    mode: 'host-bridge',
    surface: 'desktop',
    lang: 'ko',
    supportsOAuth: true,
    supportsServerRefresh: true,
    refreshBusyServer: 'veridger',
  });
  const qItems = qSchema.tree.children
    .find((n) => n.id === 'mcp-summary-section')
    .children.find((n) => n.id === 'mcp-server-list').items;
  assert.deepEqual(
    qItems[0].actions.map((a) => a.actionId),
    ['start-oauth', 'refresh-server', 'toggle-server']
  );
  assert.equal(qItems[0].actions[1].label, '갱신');
  assert.equal(qItems[0].actions[1].disabled, true, 'All refresh actions must disable while another server is refreshing');
  assert.deepEqual(
    qItems[1].actions.map((a) => a.actionId),
    ['refresh-server', 'toggle-server']
  );
  assert.equal(qItems[1].actions[0].label, '갱신 중…');
  assert.equal(qItems[1].actions[0].disabled, true);
  assert.deepEqual(
    qItems[2].actions.map((a) => a.actionId),
    ['toggle-server'],
    'Disabled server must not expose refresh-server action'
  );

  // 6. Quick Panel end-to-end handleQuickRefreshServer: success, duplicate click guard, auth/error warning, bounded loading poll + timeout + close cleanup, disconnect, failure/throw
  const toasts = [];
  let panelOpts = null;
  let latestPanelTree = null;
  let latestPanelState = null;
  const timers = new Map();
  let nextTimerId = 1;
  let snapQueue = [];
  let defaultSnap = {
    ok: true,
    runtimeLoading: false,
    globalConfig: {
      sha256: 's1',
      malformed: false,
      servers: [
        { name: 'veridger', transport: 'streamable_http', disabled: false, runtime: { status: 'MCP_SERVER_STATUS_READY', toolCount: 37, hasAuthToken: true, needsAuth: false } },
      ],
    },
    pluginServers: [],
  };
  let refreshServerQueue = [];
  let refreshServerCalls = 0;

  const shellSvc = {
    getSnapshot: async () => {
      const next = snapQueue.length > 0 ? snapQueue.shift() : defaultSnap;
      return typeof next === 'function' ? next() : next;
    },
    supportsServerRefresh: () => true,
    refreshHostMcpServer: async ({ serverName }) => {
      refreshServerCalls += 1;
      const next = refreshServerQueue.shift();
      return typeof next === 'function' ? next(serverName) : next;
    },
  };
  const shellRt = {
    getSurface: () => 'remote-web',
    readSavedLang: () => 'en',
    loadSavedLang: async () => 'en',
    resolveEffectiveLang: () => 'en',
    writeSavedLang: () => {},
    getConfigStoreMode: () => 'host-bridge',
    hasRemoteHostBridge: () => true,
    createConfigService: () => shellSvc,
    onStorageChange: () => () => {},
    onThemeChange: () => () => {},
    onLocaleChange: () => () => {},
    onDispose: () => {},
    createStyleElementSafe: () => ({ tagName: 'STYLE' }),
    showToast: (t) => toasts.push(t),
    confirm: async () => true,
    registerStatusItem: () => ({ update: () => {}, dispose: () => {} }),
    registerSectionAction: () => ({ update: () => {}, dispose: () => {} }),
    registerSettingsPage: () => ({ update: () => {}, open: () => {}, dispose: () => {} }),
    registerCommand: () => ({ dispose: () => {} }),
    openModal: () => ({
      bodyEl: makeFakeElement('div'),
      setTitle: () => {},
      close: () => {},
    }),
    openPanel: (opts) => {
      panelOpts = opts;
      latestPanelTree = opts.tree;
      latestPanelState = opts.state;
      return {
        update: (tree, state) => {
          latestPanelTree = tree;
          latestPanelState = state;
        },
        setTitle: () => {},
        close: () => {
          opts.onClose?.();
        },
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
  };

  const shell = createMcpV3Shell({
    runtime: shellRt,
    doc: makeFakeDoc(),
    refreshPollIntervalMs: 10,
    refreshPollMaxAttempts: 2,
  });
  shell.openQuickPanel();
  await flushAsync();

  // Duplicate click while first request is pending -> only 1 call
  let releasePending;
  refreshServerQueue.push(
    () =>
      new Promise((resolve) => {
        releasePending = () => resolve({ ok: true, hostRefreshed: true, serverName: 'veridger' });
      })
  );
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(refreshServerCalls, 1, 'Duplicate click during in-flight refresh-server must be ignored');
  assert.ok(JSON.stringify(latestPanelTree).includes('Refreshing…'));
  releasePending();
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'success');
  assert.ok(toasts.at(-1).message.includes('37 tools'));

  // Auth required & server error warnings (never false success)
  refreshServerQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push({
    ok: true,
    runtimeLoading: false,
    globalConfig: {
      sha256: 's1',
      malformed: false,
      servers: [{ name: 'veridger', transport: 'streamable_http', disabled: false, runtime: { status: 'MCP_SERVER_STATUS_ERROR', toolCount: 0, hasAuthToken: false, needsAuth: true } }],
    },
    pluginServers: [],
  });
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'warning');
  assert.ok(toasts.at(-1).message.includes('authentication required'));

  refreshServerQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push({
    ok: true,
    runtimeLoading: false,
    globalConfig: {
      sha256: 's1',
      malformed: false,
      servers: [{ name: 'veridger', transport: 'streamable_http', disabled: false, runtime: { status: 'MCP_SERVER_STATUS_ERROR', toolCount: 0, hasAuthToken: true, needsAuth: false, error: 'HTTP 502' } }],
    },
    pluginServers: [],
  });
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'warning');
  assert.ok(toasts.at(-1).message.includes('reported an error'));

  // Loading poll -> resolves on 1st tick with updated tool count
  refreshServerQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push(
    {
      ok: true,
      runtimeLoading: true,
      globalConfig: {
        sha256: 's1',
        malformed: false,
        servers: [{ name: 'veridger', transport: 'streamable_http', disabled: false, runtime: { status: 'MCP_SERVER_STATUS_PENDING', toolCount: 0, hasAuthToken: true, needsAuth: false } }],
      },
      pluginServers: [],
    },
    {
      ok: true,
      runtimeLoading: false,
      globalConfig: {
        sha256: 's1',
        malformed: false,
        servers: [{ name: 'veridger', transport: 'streamable_http', disabled: false, runtime: { status: 'MCP_SERVER_STATUS_READY', toolCount: 41, hasAuthToken: true, needsAuth: false } }],
      },
      pluginServers: [],
    }
  );
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'info');
  assert.equal(timers.size, 1, 'Loading state must schedule bounded poll');
  for (const [tid, fn] of [...timers.entries()]) {
    timers.delete(tid);
    fn();
  }
  await flushAsync();
  assert.equal(timers.size, 0);
  assert.equal(toasts.at(-1).variant, 'success');
  assert.ok(toasts.at(-1).message.includes('41 tools'));

  // Loading poll maxAttempts timeout -> still loading info toast
  const pendingSnap = {
    ok: true,
    runtimeLoading: true,
    globalConfig: {
      sha256: 's1',
      malformed: false,
      servers: [{ name: 'veridger', transport: 'streamable_http', disabled: false, runtime: { status: 'MCP_SERVER_STATUS_PENDING', toolCount: 0, hasAuthToken: true, needsAuth: false } }],
    },
    pluginServers: [],
  };
  refreshServerQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push(pendingSnap, pendingSnap, pendingSnap);
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  for (let i = 0; i < 2; i += 1) {
    for (const [tid, fn] of [...timers.entries()]) {
      timers.delete(tid);
      fn();
    }
    await flushAsync();
  }
  assert.equal(timers.size, 0);
  assert.equal(toasts.at(-1).variant, 'info');
  assert.ok(toasts.at(-1).message.includes('still loading'));

  // Failure, throw, and disconnect propagation (returned & thrown)
  refreshServerQueue.push({ ok: false, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_TIMEOUT' });
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'warning');
  assert.ok(toasts.at(-1).message.includes('Failed to refresh'));

  refreshServerQueue.push(() => Promise.reject(new Error('network glitch')));
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'warning');

  refreshServerQueue.push({ ok: false, hostRefreshed: false, code: 'ERR_REMOTE_HOST_NOT_CONNECTED', errors: ['offline'] });
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(latestPanelState.showRemoteBridgeNotice, true);

  // Reopen & test thrown disconnect + close cleanup during poll
  shell.openQuickPanel();
  await flushAsync();
  refreshServerQueue.push(() => Promise.reject(new Error('ERR_REMOTE_HOST_NOT_CONNECTED')));
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(latestPanelState.showRemoteBridgeNotice, true);

  // Close Quick Panel cancels pending poll timer
  const qh = shell.openQuickPanel();
  await flushAsync();
  refreshServerQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push(pendingSnap);
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(timers.size, 1);
  qh.close();
  assert.equal(timers.size, 0, 'Closing Quick Panel must cancel active refresh poll timer');

  // Post-refresh non-disconnect getSnapshot() failure must NOT emit false-positive success toast
  shell.openQuickPanel();
  await flushAsync();
  const successBeforeErr = toasts.filter((t) => t.variant === 'success').length;
  refreshServerQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push({ ok: false, errors: ['temporary read failure'] });
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(
    toasts.filter((t) => t.variant === 'success').length,
    successBeforeErr,
    'Post-refresh non-disconnect getSnapshot error must suppress false-positive success toast'
  );
  assert.equal(latestPanelState.hasError, true);

  // Quick Panel per-server refresh syncs open full modal panel + fallback when service only exposes refreshHostMcpServers
  const openModalHandle = shell.openFullModal();
  await flushAsync();
  refreshServerQueue.push({ ok: true, hostRefreshed: true, serverName: 'veridger' });
  snapQueue.push(defaultSnap, defaultSnap);
  panelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(toasts.at(-1).variant, 'success');
  openModalHandle.close();

  shell.dispose();

  // Fallback service exposing only refreshHostMcpServers (no refreshHostMcpServer) & default global timers
  let legacyRefreshCalls = 0;
  let legacyPanelOpts = null;
  const legacyToasts = [];
  const legacyShell = createMcpV3Shell({
    runtime: {
      ...shellRt,
      setTimeout: undefined,
      clearTimeout: undefined,
      showToast: (t) => legacyToasts.push(t),
      createConfigService: () => ({
        getSnapshot: async () => defaultSnap,
        supportsHostRefresh: () => true,
        refreshHostMcpServers: async () => {
          legacyRefreshCalls += 1;
          return { ok: true, hostRefreshed: true };
        },
      }),
      openPanel: (opts) => {
        legacyPanelOpts = opts;
        return { update: () => {}, setTitle: () => {}, close: () => opts.onClose?.() };
      },
    },
    doc: makeFakeDoc(),
    refreshPollIntervalMs: 10,
    refreshPollMaxAttempts: 1,
  });
  legacyShell.openQuickPanel();
  await flushAsync();
  legacyPanelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(legacyRefreshCalls, 1);
  assert.equal(legacyToasts.at(-1).variant, 'success');
  legacyShell.dispose();

  // 7. Quick Panel visibility-aware polling (runtime.isVisible / onVisibilityChange pause, resume, and dispose cleanup)
  let visVisible = false;
  const visListeners = new Set();
  const visTimers = new Map();
  let visTimerSeq = 1;
  const visToasts = [];
  let visPanelOpts = null;
  let visSnapCalls = 0;
  let visSnapQueue = [];
  const visPendingSnap = {
    ok: true,
    runtimeLoading: true,
    globalConfig: {
      sha256: 'sv1',
      malformed: false,
      servers: [{ name: 'veridger', transport: 'streamable_http', disabled: false, runtime: { status: 'MCP_SERVER_STATUS_PENDING', toolCount: 0, hasAuthToken: true, needsAuth: false } }],
    },
    pluginServers: [],
  };
  const visReadySnap = {
    ok: true,
    runtimeLoading: false,
    globalConfig: {
      sha256: 'sv1',
      malformed: false,
      servers: [{ name: 'veridger', transport: 'streamable_http', disabled: false, runtime: { status: 'MCP_SERVER_STATUS_READY', toolCount: 44, hasAuthToken: true, needsAuth: false } }],
    },
    pluginServers: [],
  };
  const visShell = createMcpV3Shell({
    runtime: {
      ...shellRt,
      isVisible: () => visVisible,
      onVisibilityChange: (fn) => {
        visListeners.add(fn);
        return () => visListeners.delete(fn);
      },
      showToast: (t) => visToasts.push(t),
      setTimeout: (fn) => {
        const id = visTimerSeq++;
        visTimers.set(id, fn);
        return id;
      },
      clearTimeout: (id) => visTimers.delete(id),
      createConfigService: () => ({
        getSnapshot: async () => {
          visSnapCalls += 1;
          return visSnapQueue.length > 0 ? visSnapQueue.shift() : visReadySnap;
        },
        supportsServerRefresh: () => true,
        refreshHostMcpServer: async () => ({ ok: true, hostRefreshed: true, serverName: 'veridger' }),
      }),
      openPanel: (opts) => {
        visPanelOpts = opts;
        return { update: () => {}, setTitle: () => {}, close: () => opts.onClose?.() };
      },
    },
    doc: makeFakeDoc(),
    refreshPollIntervalMs: 10,
    refreshPollMaxAttempts: 3,
  });
  visShell.start();
  await flushAsync();
  assert.equal(visListeners.size, 1, 'Shell start() must subscribe to runtime.onVisibilityChange');

  // (a) Trigger refresh-server while hidden (isVisible === false): poller must pause with 0 timers scheduled
  visShell.openQuickPanel();
  await flushAsync();
  visSnapQueue.push(visPendingSnap, visReadySnap);
  visPanelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(visTimers.size, 0, 'Quick Panel refresh poller must NOT schedule timers while page is hidden');
  const snapCallsWhileHidden = visSnapCalls;

  // Becoming visible resumes the paused poller immediately and resolves the ready snapshot
  visVisible = true;
  for (const fn of [...visListeners]) fn({ visible: true });
  await flushAsync();
  assert.equal(visSnapCalls, snapCallsWhileHidden + 1, 'Returning to visible must immediately resume paused Quick Panel poll');
  assert.equal(visTimers.size, 0);
  assert.equal(visToasts.at(-1)?.variant, 'success');
  assert.ok(visToasts.at(-1)?.message.includes('44 tools'));

  // (b) Trigger refresh-server while visible -> timer scheduled -> hiding cancels timer -> showing resumes immediately
  visSnapQueue.push(visPendingSnap, visReadySnap);
  visPanelOpts.onAction({ actionId: 'refresh-server', payload: { name: 'veridger' } });
  await flushAsync();
  assert.equal(visTimers.size, 1, 'Visible Quick Panel loading poll must schedule a timer');
  visVisible = false;
  for (const fn of [...visListeners]) fn({ visible: false });
  assert.equal(visTimers.size, 0, 'Hiding document must cancel scheduled Quick Panel refresh timer');
  visVisible = true;
  for (const fn of [...visListeners]) fn({ visible: true });
  await flushAsync();
  assert.equal(visTimers.size, 0);
  assert.equal(visToasts.at(-1)?.variant, 'success');

  visShell.dispose();
  assert.equal(visListeners.size, 0, 'Shell dispose() must unsubscribe runtime.onVisibilityChange listener');

  // 8. createVisibilityAwarePoller generation-isolated inFlight guard across target switches & visibility resumes
  let pollerTimerSeq = 1;
  const pollerTimers = new Map();
  let pollerVisible = true;
  const pollerPending = new Map();
  const pollerLog = [];
  const poller = createVisibilityAwarePoller({
    runtime: {
      setTimeout: (fn) => {
        const id = pollerTimerSeq++;
        pollerTimers.set(id, fn);
        return id;
      },
      clearTimeout: (id) => pollerTimers.delete(id),
      isVisible: () => pollerVisible,
    },
    intervalMs: 100,
    maxAttempts: 2,
    onTick: async ({ target, attempts, isCurrent }) => {
      pollerLog.push({ target, attempts, isCurrent: isCurrent() });
      await new Promise((resolve) => {
        pollerPending.set(`${target}#${attempts}`, resolve);
      });
      return false;
    },
  });
  const fireNextPollerTimer = () => {
    const nextEntry = [...pollerTimers.entries()][0];
    assert.ok(nextEntry, 'Expected scheduled poller timer');
    pollerTimers.delete(nextEntry[0]);
    nextEntry[1]();
  };

  // Start srvA -> tick enters in-flight -> switch to srvB while srvA is still in-flight -> srvB timer fires immediately
  poller.start('srvA');
  fireNextPollerTimer();
  await Promise.resolve();
  poller.start('srvB');
  fireNextPollerTimer();
  await Promise.resolve();
  assert.equal(
    pollerLog.filter((e) => e.target === 'srvB').length,
    1,
    'Switching target while previous generation tick is in-flight must not starve the new target'
  );

  // Duplicate visibility cycle during same-generation srvB#1 in-flight must not start concurrent srvB#2
  pollerVisible = false;
  poller.onVisibility(false);
  pollerVisible = true;
  poller.onVisibility(true);
  await Promise.resolve();
  assert.equal(
    pollerLog.filter((e) => e.target === 'srvB').length,
    1,
    'Same-generation inFlightGen guard must prevent duplicate concurrent ticks'
  );

  // Settling stale srvA#1 must neither clear srvB inFlightGen nor schedule stale timers
  pollerPending.get('srvA#1')();
  await flushAsync(2);
  assert.equal(pollerTimers.size, 0, 'Stale generation settlement must not schedule a timer while srvB is in-flight');
  pollerVisible = false;
  poller.onVisibility(false);
  pollerVisible = true;
  poller.onVisibility(true);
  await Promise.resolve();
  assert.equal(
    pollerLog.filter((e) => e.target === 'srvB').length,
    1,
    'Stale srvA#1 settlement must not clear srvB inFlightGen and allow concurrent srvB ticks'
  );

  // Settling srvB#1 schedules srvB#2; switching to srvC while srvB#2 is in-flight + onVisibility(true) ticks srvC immediately
  pollerPending.get('srvB#1')();
  await flushAsync(2);
  assert.equal(pollerTimers.size, 1);
  fireNextPollerTimer();
  await Promise.resolve();
  poller.start('srvC');
  poller.onVisibility(true);
  await Promise.resolve();
  assert.equal(
    pollerLog.filter((e) => e.target === 'srvC').length,
    1,
    'onVisibility(true) after switching to srvC while srvB is in-flight must execute srvC tick immediately'
  );

  pollerPending.get('srvB#2')();
  pollerPending.get('srvC#1')();
  await flushAsync(2);
  assert.equal(pollerTimers.size, 1);
  fireNextPollerTimer();
  await Promise.resolve();
  pollerPending.get('srvC#2')();
  await flushAsync(2);
  assert.equal(pollerTimers.size, 0, 'Poller must stop scheduling once attempts reach maxAttempts');
  poller.stop();
}));
