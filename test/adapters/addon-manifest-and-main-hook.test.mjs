import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MODULE_ORDER,
  RENDERER_BUNDLE_DIR,
  RENDERER_BUNDLE_ENTRY_FILE,
  RENDERER_BUNDLE_FORMAT,
  RENDERER_BUNDLE_ROOT_REL,
  checkRendererBundle,
} from '../../scripts/build-renderer.mjs';
import { HOST_CONFIG_SCOPES } from '../../src/adapters/antigravity/renderer/host-config-store.mjs';
import {
  LANG_STORAGE_KEY,
  assertAddonContextV3,
  createHostRuntime,
} from '../../src/adapters/antigravity/renderer/host-runtime.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('INT');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'addon-manifest.json');
const RENDERER_SRC_DIR = path.join(ROOT_DIR, 'src', 'adapters', 'antigravity', 'renderer');
const LEGACY_ELECTRON_HOOK_PATH = path.join(ROOT_DIR, 'scripts', 'electron-hook.cjs');

test('NMCP-TC-022 (Contract & SOLID Parity): addon-manifest.json satisfies AddonManifest.v4 (minimal permissions: ui, storage, configBridge only; net/dom/events/services/uiSlots omitted), obsolete v2 DOM mounts are removed, zero hostProfileId/app.asar/unsafe DOM sinks exist, and bundle/renderer/** matches modular SOLID sources', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0001', () => {
  // 1. AddonManifest.v4 schema & minimal-permission contract
  assert.equal(fs.existsSync(MANIFEST_PATH), true, 'addon-manifest.json must exist at repository root');
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const pluginJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'plugin.json'), 'utf8'));

  assert.equal(manifest.$schema, 'https://github.com/jaeseongs95/extenra/schemas/addon-manifest.v4.schema.json');
  assert.equal(manifest.schemaVersion, 4);
  assert.equal(manifest.apiVersion, 3);
  assert.equal(manifest.pluginId, 'antigravity-mcp-manager');
  assert.equal(manifest.version, '7.1.0');
  const fallbackRt = createHostRuntime({
    ctx: {
      apiVersion: 3,
      meta: {},
      env: { surface: 'desktop', layoutMode: 'desktop', capabilities: {} },
      i18n: { getLocale: () => 'en-US', t: (k) => k },
      theme: { getMode: () => 'dark' },
      ui: {
        showToast: () => ({ id: 't', dismiss() {} }),
        confirm: async () => true,
        registerCommand: () => ({ dispose() {} }),
        registerStatusItem: () => ({ dispose() {} }),
        registerSettingsPage: () => ({ dispose() {} }),
        openPanel: () => ({}),
        openModal: () => ({}),
      },
      storage: { get: async () => undefined, set: async () => true, onDidChange: () => () => {} },
      lifecycle: { onDispose: () => {} },
    },
    doc: null,
  });
  assert.equal(
    fallbackRt.version,
    manifest.version,
    `createHostRuntime fallback version must execute and match manifest.version (${manifest.version})`
  );
  assert.equal(fallbackRt.pluginId, manifest.pluginId);
  assert.equal(fallbackRt.displayName, manifest.displayName);
  assert.equal(fallbackRt.trustLevel, 'restricted');
  assert.equal(manifest.version, pkg.version);
  assert.equal(pluginJson.version, pkg.version);
  assert.equal(manifest.trustLevel, 'trusted');
  assert.deepEqual(manifest.compatibility, {
    surfaces: ['desktop', 'remote-web'],
    hostProfiles: ['antigravity-desktop', 'antigravity-remote-web'],
    minHostVersion: '6.1.0',
  });
  assert.deepEqual(manifest.update, {
    github: 'jaeseongs95/antigravity-mcp-manager',
    checksumAsset: 'SHA256SUMS.txt',
    channel: 'stable',
  });
  assert.deepEqual(manifest.capabilities, ['renderer']);
  assert.deepEqual(manifest.entry.rendererBundle, {
    rootDir: RENDERER_BUNDLE_ROOT_REL,
    entryFile: RENDERER_BUNDLE_ENTRY_FILE,
    format: RENDERER_BUNDLE_FORMAT,
  });
  assert.equal(manifest.entry.rendererScript, undefined);
  assert.equal(manifest.entry.mainHookScript, undefined);
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'bundle', 'addon-renderer.js')), false);
  assert.equal(fs.existsSync(path.join(RENDERER_BUNDLE_DIR, RENDERER_BUNDLE_ENTRY_FILE)), true);
  assert.match(String(manifest.integrity?.rendererBundleSha256 || ''), /^[a-f0-9]{64}$/);

  // Minimal permissions: ONLY ui, storage, configBridge (net, dom, events, secrets, services omitted)
  assert.deepEqual(Object.keys(manifest.permissions).sort(), ['configBridge', 'storage', 'ui']);
  assert.equal(manifest.permissions.ui.sectionActions, true, 'permissions.ui.sectionActions must be explicitly declared');
  assert.equal(manifest.permissions.events, undefined, 'permissions.events must be omitted (ctx.env.onRemoteBridgeChange is native)');
  assert.equal(manifest.permissions.net, undefined, 'permissions.net must be omitted');
  assert.equal(manifest.permissions.dom, undefined, 'permissions.dom must be omitted');
  assert.equal(manifest.permissions.secrets, undefined, 'permissions.secrets must be omitted');
  assert.equal(manifest.permissions.services, undefined, 'permissions.services must be omitted');
  assert.equal(manifest.uiSlots, undefined, 'Legacy v2 uiSlots must be omitted');
  assert.equal(manifest.settingsBridge, undefined, 'Legacy v2 top-level settingsBridge must be omitted');
  assert.equal(manifest.configBridge, undefined, 'Legacy v2 top-level configBridge must be omitted');

  assert.deepEqual(manifest.permissions.configBridge, {
    scopes: [
      { scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw', maxBytes: 262144 },
      { scopeId: HOST_CONFIG_SCOPES.PLUGIN_MCP, access: 'ro', maxBytes: 262144 },
      { scopeId: HOST_CONFIG_SCOPES.LEGACY_MCP, access: 'ro', maxBytes: 262144 },
    ],
  });
  assert.deepEqual(manifest.permissions.storage, {
    namespace: 'antigravity-mcp-manager',
    maxBytes: 262144,
  });
  assert.equal(manifest.loadOrder, 60);

  // 2. Removed legacy/v2 files must not exist
  const removedFiles = [
    LEGACY_ELECTRON_HOOK_PATH,
    path.join(ROOT_DIR, 'sidecars'),
    path.join(ROOT_DIR, 'scripts', 'install-settings-menu.mjs'),
    path.join(ROOT_DIR, 'src', 'adapters', 'antigravity', 'settings-menu-injector.js'),
    path.join(RENDERER_SRC_DIR, 'settings-sidebar-mount.mjs'),
    path.join(RENDERER_SRC_DIR, 'customizations-mount.mjs'),
    path.join(RENDERER_SRC_DIR, 'remote-drawer-mount.mjs'),
    path.join(RENDERER_SRC_DIR, 'mount-coordinator.mjs'),
    path.join(RENDERER_SRC_DIR, 'remote-draft-config-store.mjs'),
  ];
  for (const p of removedFiles) {
    assert.equal(fs.existsSync(p), false, `Obsolete v1/v2 artifact must be removed: ${p}`);
  }
  assert.equal(pkg.dependencies?.['@electron/asar'], undefined);

  // 3. Deterministic build parity & zero unsafe sinks / hostProfileId / app.asar in renderer sources & bundle
  const checkedBundle = checkRendererBundle({ rootDir: ROOT_DIR });
  assert.equal(checkedBundle.ok, true);
  assert.equal(checkedBundle.bundleSha256, manifest.integrity.rendererBundleSha256);

  const forbiddenPatterns = [
    /\.innerHTML\s*=/,
    /\.outerHTML\s*=/,
    /insertAdjacentHTML\s*\(/,
    /document\.write\s*\(/,
    /\beval\s*\(/,
    /new\s+Function\s*\(/,
    /@electron\/asar|app\.asar/,
    /\bhostProfileId\b/,
    /\bwindow\.localStorage\b/,
  ];
  const bundleFilesToScan = [
    path.join(RENDERER_BUNDLE_DIR, 'index.js'),
    ...MODULE_ORDER.map((n) => path.join(RENDERER_BUNDLE_DIR, 'renderer', n.replace(/\.mjs$/, '.js'))),
    ...MODULE_ORDER.map((n) => path.join(RENDERER_SRC_DIR, n)),
  ];
  for (const filePath of bundleFilesToScan) {
    const codeOnly = fs
      .readFileSync(filePath, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    for (const rx of forbiddenPatterns) {
      assert.equal(rx.test(codeOnly), false, `Forbidden pattern ${rx} in ${filePath}`);
    }
  }
}));

test('NMCP-TC-024 (Unit): host-runtime enforces AddonContextV3 contract, branches strictly on env.capabilities.hasConfigBridge, persists language via ctx.storage, and omits hostProfileId', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0002', async () => {
  // 1. Reject missing or v2 handles
  assert.throws(() => assertAddonContextV3(null), /ERR_MISSING_ADDON_CONTEXT_V3/);
  assert.throws(() => assertAddonContextV3({ apiVersion: 2 }), /ERR_UNSUPPORTED_ADDON_API_VERSION:2/);

  // 2. Construct minimal v3 context (desktop without configBridge -> falls back to remote-draft over ctx.storage)
  const kv = new Map([[LANG_STORAGE_KEY, 'ko']]);
  const listeners = new Set();
  const disposers = [];
  const abortController = new AbortController();

  const makeCtx = (overrides = {}) => ({
    apiVersion: 3,
    meta: {
      pluginId: 'antigravity-mcp-manager',
      displayName: 'Antigravity MCP Manager',
      version: '5.0.0',
      trustLevel: 'trusted',
      sourceSchemaVersion: 3,
    },
    env: {
      surface: 'desktop',
      layoutMode: 'desktop',
      capabilities: {
        hasLocalLoopback: false,
        hasNetHttps: false,
        hasConfigBridge: false,
        hasSettingsBridge: false,
        hasDocumentTransform: false,
      },
    },
    i18n: { getLocale: () => 'en-US', t: (k) => k },
    theme: { getMode: () => 'dark', getTokens: () => ({}), getTokenCss: () => '', onDidChange: () => () => {} },
    ui: {
      showToast: () => ({ id: 't1', dismiss() {} }),
      confirm: async () => true,
      prompt: async () => null,
      registerCommand: () => ({ unregister() {}, dispose() {} }),
      registerStatusItem: () => ({ id: 's1', update() {}, dispose() {} }),
      registerSettingsPage: () => ({ id: 'p1', open() {}, update() {}, dispose() {} }),
      openPanel: () => ({}),
      openModal: () => ({}),
      openPopup: () => ({}),
      createStyleElementSafe: (css) => ({ textContent: css }),
    },
    storage: {
      get: async (k) => kv.get(k),
      set: async (k, v) => {
        const oldValue = kv.get(k);
        kv.set(k, v);
        for (const fn of listeners) fn({ key: k, oldValue, newValue: v });
        return true;
      },
      onDidChange: (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    },
    lifecycle: {
      signal: abortController.signal,
      onDispose: (fn) => disposers.push(fn),
      addManagedListener: () => () => {},
      runSafe: (fn) => fn(),
    },
    ...overrides,
  });

  const rtNoBridge = createHostRuntime({ ctx: makeCtx(), doc: null });
  assert.equal(rtNoBridge.apiVersion, 3);
  assert.equal(rtNoBridge.getSurface(), 'desktop');
  assert.equal(rtNoBridge.getLayoutMode(), 'desktop');
  assert.equal(rtNoBridge.hasConfigBridge(), false);
  assert.equal(rtNoBridge.getConfigStoreMode(), 'remote-draft');
  assert.equal(rtNoBridge.resolveEffectiveLang(), 'en');
  assert.equal(await rtNoBridge.loadSavedLang(), 'ko');
  assert.equal(rtNoBridge.resolveEffectiveLang(), 'ko');
  assert.equal(rtNoBridge.writeSavedLang('en'), true);
  assert.equal(kv.get(LANG_STORAGE_KEY), 'en');
  assert.equal(rtNoBridge.writeSavedLang('fr'), false);

  // 2b. Korean locale defaults (ko / ko-KR / ko_KR) when storage is empty, overridden by saved preference
  kv.clear();
  const rtKoDefault = createHostRuntime({
    ctx: makeCtx({ i18n: { getLocale: () => 'ko_KR', t: (k) => k } }),
    doc: null,
  });
  assert.equal(rtKoDefault.resolveEffectiveLang(), 'ko', 'Korean locale must default to ko on first run');
  assert.equal(await rtKoDefault.loadSavedLang(), 'ko');
  kv.set(LANG_STORAGE_KEY, 'en');
  assert.equal(await rtKoDefault.loadSavedLang(), 'en', 'Saved user preference must override host locale');
  kv.delete(LANG_STORAGE_KEY);
  assert.equal(await rtKoDefault.loadSavedLang(), 'ko', 'Clearing saved preference must revert to host locale');

  // 2c. Central Extenra host locale switch (ctx.i18n.onDidChange) overrides stale savedLang immediately
  let hostLocale = 'ko-KR';
  const localeCbs = new Set();
  kv.set(LANG_STORAGE_KEY, 'en');
  const rtCentralSync = createHostRuntime({
    ctx: makeCtx({
      i18n: {
        getLocale: () => hostLocale,
        t: (k) => k,
        onDidChange: (fn) => {
          localeCbs.add(fn);
          return () => localeCbs.delete(fn);
        },
      },
    }),
    doc: null,
  });
  assert.equal(await rtCentralSync.loadSavedLang(), 'en');
  const observedLocales = [];
  const unsubLocale = rtCentralSync.onLocaleChange((loc) => observedLocales.push(loc));
  hostLocale = 'ko';
  for (const fn of localeCbs) fn('ko');
  assert.deepEqual(observedLocales, ['ko']);
  assert.equal(rtCentralSync.resolveEffectiveLang(), 'ko', 'Central host locale switch must immediately override stale savedLang');
  assert.equal(kv.get(LANG_STORAGE_KEY), 'ko', 'Central host locale switch must sync stored preference');
  unsubLocale();

  // 2d. Central Extenra host locale switch persists to ctx.storage EVEN when savedLang was initially empty ('')
  kv.clear();
  const emptyLocaleCbs = new Set();
  const rtEmptySync = createHostRuntime({
    ctx: makeCtx({
      i18n: {
        getLocale: () => 'en-US',
        t: (k) => k,
        onDidChange: (fn) => {
          emptyLocaleCbs.add(fn);
          return () => emptyLocaleCbs.delete(fn);
        },
      },
    }),
    doc: null,
  });
  assert.equal(await rtEmptySync.loadSavedLang(), 'en');
  assert.equal(rtEmptySync.readSavedLang(), '');
  const unsubEmptyLocale = rtEmptySync.onLocaleChange(() => {});
  for (const fn of emptyLocaleCbs) fn('ko-KR');
  assert.equal(rtEmptySync.readSavedLang(), 'ko', 'Central locale switch from empty savedLang must update savedLang');
  assert.equal(kv.get(LANG_STORAGE_KEY), 'ko', 'Central locale switch from empty savedLang must persist to ctx.storage');
  unsubEmptyLocale();

  // 2e. writeSavedLang syncs central Extenra ctx.i18n.setLocale(lang, { persist: true }) and tolerates host errors
  const setLocaleCalls = [];
  const rtSetLocale = createHostRuntime({
    ctx: makeCtx({
      i18n: {
        getLocale: () => 'en-US',
        setLocale: (loc, opts) => {
          setLocaleCalls.push({ loc, opts });
          return loc;
        },
        t: (k) => k,
      },
    }),
    doc: null,
  });
  assert.equal(rtSetLocale.writeSavedLang('ko'), true);
  assert.deepEqual(setLocaleCalls, [{ loc: 'ko', opts: { persist: true } }]);

  const rtSetLocaleThrows = createHostRuntime({
    ctx: makeCtx({
      i18n: {
        getLocale: () => 'en-US',
        setLocale: () => {
          throw new Error('setLocale boom');
        },
        t: (k) => k,
      },
    }),
    doc: null,
  });
  assert.equal(rtSetLocaleThrows.writeSavedLang('en'), true);
  assert.equal(kv.get(LANG_STORAGE_KEY), 'en');

  // 2f. addManagedListener delegates to ctx.lifecycle.addManagedListener and falls back to EventTarget when omitted
  const managedCalls = [];
  const rtManaged = createHostRuntime({
    ctx: makeCtx({
      lifecycle: {
        signal: abortController.signal,
        onDispose: () => {},
        addManagedListener: (target, type, fn, opts) => {
          managedCalls.push({ target, type, fn, opts });
          return () => managedCalls.push({ removed: true });
        },
        runSafe: (fn) => fn(),
      },
    }),
    doc: null,
  });
  const unsubManaged = rtManaged.addManagedListener(abortController.signal, 'abort', () => {}, { once: true });
  assert.equal(managedCalls.length, 1);
  assert.equal(managedCalls[0].type, 'abort');
  unsubManaged();
  assert.equal(managedCalls.at(-1).removed, true);

  const fallbackAc = new AbortController();
  const rtFallbackListener = createHostRuntime({
    ctx: makeCtx({
      lifecycle: {
        signal: fallbackAc.signal,
        onDispose: () => {},
      },
    }),
    doc: null,
  });
  let fallbackHits = 0;
  const unsubFallback = rtFallbackListener.addManagedListener(fallbackAc.signal, 'abort', () => {
    fallbackHits += 1;
  });
  unsubFallback();
  fallbackAc.abort();
  assert.equal(fallbackHits, 0, 'Detached fallback listener must not fire after unsubscribe');

  const fallbackAc2 = new AbortController();
  let fallbackHits2 = 0;
  rtFallbackListener.addManagedListener(fallbackAc2.signal, 'abort', () => {
    fallbackHits2 += 1;
  }, { once: true });
  fallbackAc2.abort();
  assert.equal(fallbackHits2, 1, 'Fallback listener must fire when target emits event');

  // 3. Desktop with hasConfigBridge: true + rw antigravity:mcp-config -> host-bridge mode
  const rtBridge = createHostRuntime({
    ctx: makeCtx({
      env: {
        surface: 'desktop',
        layoutMode: 'compact',
        capabilities: {
          hasLocalLoopback: false,
          hasNetHttps: false,
          hasConfigBridge: true,
          hasSettingsBridge: false,
          hasDocumentTransform: false,
        },
      },
      configBridge: {
        scopes: [{ scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw', maxBytes: 262144 }],
        read: async () => ({ ok: true, status: 'missing' }),
        write: async () => ({ ok: true }),
      },
    }),
    doc: null,
  });
  assert.equal(rtBridge.hasConfigBridge(), true);
  assert.equal(rtBridge.getConfigStoreMode(), 'host-bridge');
  assert.equal(rtBridge.getLayoutMode(), 'compact');
  assert.ok(rtBridge.createConfigService());

  // 4. Remote Web with dynamic hasRemoteHostBridge getter + host:remote-bridge-changed subscription
  let remoteConnected = false;
  const eventHandlers = new Map();
  const rtRemoteBridge = createHostRuntime({
    ctx: makeCtx({
      env: {
        surface: 'remote-web',
        layoutMode: 'desktop',
        capabilities: {
          hasLocalLoopback: false,
          hasNetHttps: false,
          hasConfigBridge: true,
          get hasRemoteHostBridge() {
            return remoteConnected;
          },
          hasSettingsBridge: false,
          hasDocumentTransform: false,
        },
      },
      events: {
        on(topic, fn) {
          eventHandlers.set(topic, fn);
          return () => eventHandlers.delete(topic);
        },
      },
      configBridge: {
        scopes: [{ scopeId: HOST_CONFIG_SCOPES.GLOBAL_MCP, access: 'rw', maxBytes: 262144 }],
        read: async () => ({ ok: false, status: 'unavailable', reason: 'ERR_REMOTE_HOST_NOT_CONNECTED' }),
        write: async () => ({ ok: false, reason: 'ERR_REMOTE_HOST_NOT_CONNECTED' }),
      },
    }),
    doc: null,
  });
  assert.equal(rtRemoteBridge.hasRemoteHostBridge(), false);
  assert.equal(rtRemoteBridge.getConfigStoreMode(), 'remote-bridge-disconnected');
  const seenBridgeEvents = [];
  const unsubBridge = rtRemoteBridge.onRemoteBridgeChange((ev) => seenBridgeEvents.push(ev));
  remoteConnected = true;
  eventHandlers.get('host:remote-bridge-changed')({ connected: true, baseUrl: 'http://127.0.0.1:19384' });
  assert.equal(rtRemoteBridge.hasRemoteHostBridge(), true);
  assert.equal(rtRemoteBridge.getConfigStoreMode(), 'host-bridge');
  assert.equal(seenBridgeEvents.length, 1);
  assert.equal(seenBridgeEvents[0].connected, true);
  unsubBridge();
}));
