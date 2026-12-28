import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_HOST_LIB_BASE_URL,
  DEFAULT_HOST_LIB_SHA256,
  DEFAULT_HOST_LIB_URL,
  DEFAULT_NAMESPACE,
  DEFAULT_UPDATE_BASE_URL,
  REMOTE_WEB_PROFILE,
  buildUserscriptArtifacts,
  normalizeHostLibUrl,
  verifyUserscriptSafety,
} from '../../scripts/build-userscript.mjs';
import {
  HOST_CONFIG_SCOPES,
  createHostBridgeConfigStore,
  resolveHostConfigBridge,
} from '../../src/adapters/antigravity/renderer/host-config-store.mjs';
import { createHostRuntime } from '../../src/adapters/antigravity/renderer/host-runtime.mjs';
import {
  STORAGE_DRAFT_DISPLAY_PATH,
  STORAGE_DRAFT_KEY,
  STORAGE_DRAFT_MAX_BYTES,
  createStorageDraftConfigStore,
} from '../../src/adapters/antigravity/renderer/storage-draft-config-store.mjs';
import { McpManagerService } from '../../src/core/manager-service.mjs';
import { ERROR_CODES } from '../../src/core/model.mjs';
import { sha256Hex } from '../../src/core/sha256.mjs';
import { runUserscriptInChildProcess } from '../helpers/isolated-runner.mjs';
import { veridgerCase, veridgerKind } from '../helpers/veridger-adapter.mjs';

veridgerKind('UNIT');

test('NMCP-TC-031 (Unit): HostBridgeConfigStore + McpManagerService adapt AddonContextV3 ctx.configBridge (status:ok rawText:null + data + on-disk CRLF sha256 CAS, plugin-files global/workspace, legacy, corrupt recovery, lock/jail error mapping)', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0026', async () => {
  // 1. Scope ID constants match locked v3 contract
  assert.equal(HOST_CONFIG_SCOPES.GLOBAL_MCP, 'antigravity:mcp-config');
  assert.equal(HOST_CONFIG_SCOPES.PLUGIN_MCP, 'antigravity:plugin-mcp-configs');
  assert.equal(HOST_CONFIG_SCOPES.LEGACY_MCP, 'antigravity:mcp-config-legacy');

  // 2. Reject missing or ro-only global scope declaration
  assert.equal(resolveHostConfigBridge({ env: { capabilities: { hasConfigBridge: false } } }), null);
  assert.equal(
    resolveHostConfigBridge({
      env: { capabilities: { hasConfigBridge: true } },
      configBridge: {
        scopes: Object.freeze([{ scopeId: 'antigravity:mcp-config', access: 'ro', maxBytes: 262144 }]),
        read: async () => ({}),
        write: async () => ({}),
      },
    }),
    null
  );

  // 3. Real AddonContextV3 ctx.configBridge contract:
  //    status === 'ok' returns rawText: null, data: parsedObj, sha256: sha256(actualDiskBytes)
  //    status === 'corrupt' returns rawText: rawDiskText, data: null, sha256: sha256(actualDiskBytes)
  let globalMode = 'missing';
  let storedRaw = '';
  let storedSha = null;
  let forceWriteReason = null;
  const legacyRaw = '{\r\n    "mcpServers": {\r\n        "oldSrv": { "url": "https://legacy.example/mcp" }\r\n    }\r\n}';
  const bridgeCalls = [];

  const mockCtxV3 = Object.freeze({
    apiVersion: 3,
    env: Object.freeze({
      surface: 'desktop',
      layoutMode: 'desktop',
      capabilities: Object.freeze({
        hasLocalLoopback: false,
        hasNetHttps: false,
        hasConfigBridge: true,
        hasSettingsBridge: false,
        hasDocumentTransform: false,
      }),
    }),
    configBridge: Object.freeze({
      scopes: Object.freeze([
        Object.freeze({ scopeId: 'antigravity:mcp-config', access: 'rw', maxBytes: 262144 }),
        Object.freeze({ scopeId: 'antigravity:plugin-mcp-configs', access: 'ro', maxBytes: 262144 }),
        Object.freeze({ scopeId: 'antigravity:mcp-config-legacy', access: 'ro', maxBytes: 262144 }),
      ]),
      async read(scopeId) {
        bridgeCalls.push(['read', scopeId]);
        if (scopeId === HOST_CONFIG_SCOPES.GLOBAL_MCP) {
          if (globalMode === 'missing') {
            return Object.freeze({ ok: true, scopeId, kind: 'file', status: 'missing', data: null, rawText: null, sha256: null, reason: null });
          }
          if (globalMode === 'corrupt') {
            return Object.freeze({ ok: true, scopeId, kind: 'file', status: 'corrupt', data: null, rawText: storedRaw, sha256: storedSha, reason: 'ERR_CONFIG_INVALID_JSON' });
          }
          return Object.freeze({ ok: true, scopeId, kind: 'file', status: 'ok', data: JSON.parse(storedRaw), rawText: null, sha256: storedSha, reason: null });
        }
        if (scopeId === HOST_CONFIG_SCOPES.PLUGIN_MCP) {
          return Object.freeze({
            ok: true,
            scopeId,
            kind: 'plugin-files',
            status: 'ok',
            items: Object.freeze([
              Object.freeze({ pluginId: 'sennard', status: 'ok', data: { mcpServers: { sennard: { url: 'https://sennard.example/mcp' } } }, rawText: null, sha256: 'abc', reason: null }),
              Object.freeze({ pluginId: 'workspace:local-demo', status: 'ok', data: { mcpServers: { wsTool: { url: 'https://ws-tool.example/mcp' } } }, rawText: null, sha256: 'ws1', reason: null }),
              Object.freeze({ pluginId: 'workspace:0:indexed-demo', status: 'ok', data: { mcpServers: { wsIndexedTool: { url: 'https://ws-indexed.example/mcp' } } }, rawText: null, sha256: 'ws2', reason: null }),
              Object.freeze({ pluginId: 'broken-plugin', status: 'corrupt', data: null, rawText: '{bad', sha256: 'def', reason: 'ERR_CONFIG_INVALID_JSON' }),
            ]),
            truncated: false,
            reason: null,
          });
        }
        if (scopeId === HOST_CONFIG_SCOPES.LEGACY_MCP) {
          return Object.freeze({ ok: true, scopeId, kind: 'file', status: 'ok', data: JSON.parse(legacyRaw), rawText: null, sha256: await sha256Hex(legacyRaw), reason: null });
        }
        throw new Error(`ERR_CONFIG_SCOPE_NOT_DECLARED:${scopeId}`);
      },
      async write(scopeId, nextDataOrRawJson, opts = {}) {
        bridgeCalls.push(['write', scopeId, opts?.expectedSha256 ?? null]);
        if (forceWriteReason) {
          const reason = forceWriteReason;
          forceWriteReason = null;
          return Object.freeze({ ok: false, reason, currentSha256: storedSha, snapshot: null });
        }
        if ((opts?.expectedSha256 ?? null) !== storedSha) {
          return Object.freeze({ ok: false, reason: 'ERR_CONFIG_CAS_CONFLICT', currentSha256: storedSha, snapshot: null });
        }
        storedRaw = typeof nextDataOrRawJson === 'string' ? nextDataOrRawJson : `${JSON.stringify(nextDataOrRawJson, null, 2)}\n`;
        storedSha = await sha256Hex(storedRaw);
        globalMode = 'ok';
        return Object.freeze({ ok: true, reason: null, backupFileName: 'mcp_config.20261126.bak.json', currentSha256: storedSha, snapshot: null });
      },
    }),
  });

  const store = createHostBridgeConfigStore(mockCtxV3);
  const service = new McpManagerService({ configStore: store });

  // 3a. Initial missing file + plugin-files + legacy
  const initSnap = await service.getSnapshot({ includeRawText: true });
  assert.equal(initSnap.ok, true);
  assert.equal(initSnap.globalConfig.exists, false);
  assert.equal(initSnap.globalConfig.sha256, null);
  assert.equal(initSnap.pluginServers.length, 3);
  assert.equal(initSnap.pluginServers.find((p) => p.pluginId === 'global:sennard')?.displayPath, '~/.gemini/config/plugins/sennard/mcp_config.json');
  assert.equal(initSnap.pluginServers.find((p) => p.pluginId === 'workspace:local-demo')?.displayPath, '<workspace>/.agents/plugins/local-demo/mcp_config.json');
  const indexedWsPlugin = initSnap.pluginServers.find((p) => p.pluginId === 'workspace:0:indexed-demo');
  assert.equal(indexedWsPlugin?.pluginDir, 'indexed-demo');
  assert.equal(indexedWsPlugin?.pluginName, 'indexed-demo');
  assert.equal(indexedWsPlugin?.displayPath, '<workspace>/.agents/plugins/indexed-demo/mcp_config.json');
  assert.equal(initSnap.legacyImport.exists, true);
  assert.equal(initSnap.legacyImport.servers[0].name, 'oldSrv');

  // 3b. New file creation with expectedSha256: null
  const createRes = await service.upsertServer({ name: 'alpha', spec: { url: 'https://alpha.example/mcp' }, expectedSha256: null });
  assert.equal(createRes.ok, true);
  assert.equal(createRes.sha256, storedSha);

  // 3c. On-disk CRLF + 4-space indentation + no trailing newline CAS parity
  const crlfNonCanonical = '{\r\n    "mcpServers": {\r\n        "alpha": {\r\n            "url": "https://alpha.example/mcp"\r\n        }\r\n    }\r\n}';
  const crlfSha = await sha256Hex(crlfNonCanonical);
  storedRaw = crlfNonCanonical;
  storedSha = crlfSha;
  globalMode = 'ok';

  const crlfSnap = await service.getSnapshot({ includeRawText: true });
  assert.equal(crlfSnap.globalConfig.malformed, false);
  assert.equal(crlfSnap.globalConfig.sha256, crlfSha);

  assert.equal((await service.upsertServer({ name: 'beta', spec: { url: 'https://beta.example/mcp' }, expectedSha256: crlfSha })).ok, true);
  storedRaw = crlfNonCanonical;
  storedSha = crlfSha;
  assert.equal((await service.toggleServerDisabled({ name: 'alpha', disabled: true, expectedSha256: crlfSha })).ok, true);
  storedRaw = crlfNonCanonical;
  storedSha = crlfSha;
  assert.equal((await service.deleteServer({ name: 'alpha', expectedSha256: crlfSha })).ok, true);
  storedRaw = crlfNonCanonical;
  storedSha = crlfSha;
  assert.equal(
    (await service.saveRawJson({ rawText: `${JSON.stringify({ mcpServers: { gamma: { url: 'https://gamma.example/mcp' } } }, null, 2)}\n`, expectedSha256: crlfSha })).ok,
    true
  );

  // 3d. Conflict, lock busy, symlink jail error mappings
  const conflict = await store.writeGlobalConfig({ rawText: '{}', expectedSha256: 'stale-sha' });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, ERROR_CODES.CONFLICT);

  forceWriteReason = 'ERR_CONFIG_LOCK_BUSY';
  assert.equal((await store.writeGlobalConfig({ rawText: storedRaw, expectedSha256: storedSha })).code, ERROR_CODES.LOCK_BUSY);

  forceWriteReason = 'ERR_CONFIG_SYMLINK_FORBIDDEN';
  assert.equal((await store.writeGlobalConfig({ rawText: storedRaw, expectedSha256: storedSha })).code, ERROR_CODES.WRITE_JAIL_VIOLATION);

  forceWriteReason = 'ERR_REMOTE_HOST_NOT_CONNECTED';
  assert.equal((await store.writeGlobalConfig({ rawText: storedRaw, expectedSha256: storedSha })).code, 'ERR_REMOTE_HOST_NOT_CONNECTED');

  forceWriteReason = 'ERR_REMOTE_CONFIG_BRIDGE_OFFLINE';
  assert.equal((await store.writeGlobalConfig({ rawText: storedRaw, expectedSha256: storedSha })).code, 'ERR_REMOTE_HOST_NOT_CONNECTED');

  // 3e. Corrupt JSON fail-closed detection + Raw JSON CAS repair
  storedRaw = '{ "mcpServers": broken';
  storedSha = await sha256Hex(storedRaw);
  globalMode = 'corrupt';
  const corruptSnap = await service.getSnapshot({ includeRawText: true });
  assert.equal(corruptSnap.globalConfig.malformed, true);
  assert.equal(corruptSnap.globalConfig.rawText, storedRaw);

  const repairedJson = `${JSON.stringify({ mcpServers: { recovered: { url: 'https://recovered.example/mcp' } } }, null, 2)}\n`;
  assert.equal((await service.saveRawJson({ rawText: repairedJson, expectedSha256: storedSha })).ok, true);
  assert.equal((await service.getSnapshot()).globalConfig.servers[0].name, 'recovered');
  assert.equal(bridgeCalls.some((c) => c[0] === 'read' && c[1] === HOST_CONFIG_SCOPES.LEGACY_MCP), true);
  assert.equal(bridgeCalls.some((c) => c[0] === 'write' && c[1] === HOST_CONFIG_SCOPES.GLOBAL_MCP), true);
}));

test('NMCP-TC-034 (Unit): StorageDraftConfigStore & host-runtime route Remote Web (hasConfigBridge: false) cleanly to ctx.storage with UTF-8 SHA-256 CAS, conflict guards, and byte budget checks', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0027', async () => {
  const kv = new Map();
  const storage = {
    get: async (k) => (kv.has(k) ? structuredClone(kv.get(k)) : undefined),
    set: async (k, v) => {
      kv.set(k, structuredClone(v));
      return true;
    },
    onDidChange: () => () => {},
  };

  const mockRemoteCtx = Object.freeze({
    apiVersion: 3,
    meta: { pluginId: 'antigravity-mcp-manager', displayName: 'Antigravity MCP Manager', version: '4.0.0', trustLevel: 'restricted', sourceSchemaVersion: 3 },
    env: {
      surface: 'remote-web',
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
      showToast: () => ({ id: 't', dismiss() {} }),
      confirm: async () => true,
      prompt: async () => null,
      registerCommand: () => ({ unregister() {}, dispose() {} }),
      registerStatusItem: () => ({ id: 's', update() {}, dispose() {} }),
      registerSettingsPage: () => ({ id: 'p', open() {}, update() {}, dispose() {} }),
      openPanel: () => ({}),
      openModal: () => ({}),
      openPopup: () => ({}),
    },
    storage,
    lifecycle: { signal: new AbortController().signal, onDispose: () => {}, addManagedListener: () => () => {}, runSafe: (fn) => fn() },
  });

  const rt = createHostRuntime({ ctx: mockRemoteCtx, doc: null });
  assert.equal(rt.getSurface(), 'remote-web');
  assert.equal(rt.hasConfigBridge(), false);
  assert.equal(rt.getConfigStoreMode(), 'remote-draft');

  const service = rt.createConfigService();
  assert.ok(service instanceof McpManagerService);

  // 1. Initial empty draft
  const initSnap = await service.getSnapshot({ includeRawText: true });
  assert.equal(initSnap.ok, true);
  assert.equal(initSnap.globalConfig.exists, false);
  assert.equal(initSnap.globalConfig.sha256, null);
  assert.equal(initSnap.globalConfig.displayPath, STORAGE_DRAFT_DISPLAY_PATH);

  // 2. Create server -> persists into ctx.storage under STORAGE_DRAFT_KEY
  const addRes = await service.upsertServer({
    name: 'remote-http',
    spec: { url: 'https://remote.example/mcp' },
    expectedSha256: null,
  });
  assert.equal(addRes.ok, true);
  assert.ok(addRes.sha256);
  assert.ok(kv.has(STORAGE_DRAFT_KEY));

  const afterSnap = await service.getSnapshot({ includeRawText: true });
  assert.equal(afterSnap.globalConfig.exists, true);
  assert.equal(afterSnap.globalConfig.servers.length, 1);
  assert.equal(afterSnap.globalConfig.servers[0].name, 'remote-http');

  // 3. Stale CAS conflict rejection
  const store = createStorageDraftConfigStore(storage);
  const conflictRes = await store.writeGlobalConfig({
    rawText: '{"mcpServers":{}}\n',
    expectedSha256: 'stale-sha',
  });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.code, ERROR_CODES.CONFLICT);
  assert.equal(conflictRes.actualSha256, afterSnap.globalConfig.sha256);

  // 4. Oversized payload rejection
  const bigRes = await store.writeGlobalConfig({
    rawText: 'x'.repeat(STORAGE_DRAFT_MAX_BYTES + 10),
    expectedSha256: afterSnap.globalConfig.sha256,
  });
  assert.equal(bigRes.ok, false);
  assert.equal(bigRes.code, ERROR_CODES.VALIDATION_ERROR);
}));

test('NMCP-TC-035 (Unit): build-userscript.mjs produces deterministic AddonManifest.v4 @require Userscript with sanitized Remote Web permissions (configBridge stripped, trustLevel restricted, registerModules + rendererBundleSha256, zero unsafe sinks)', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0028', () => {
  const tmpA = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-us-v3-a-'));
  const tmpB = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-us-v3-b-'));
  try {
    const resA = buildUserscriptArtifacts({ outDir: tmpA });
    const resB = buildUserscriptArtifacts({ outDir: tmpB });
    assert.equal(resA.ok, true);
    assert.equal(resA.buildManifest.buildSha256, resB.buildManifest.buildSha256);
    assert.equal(resA.buildManifest.mode, 'modular-addon-userscript');
    assert.equal(resA.buildManifest.profileId, REMOTE_WEB_PROFILE.id);

    const userJs = fs.readFileSync(resA.userscriptPath, 'utf8');
    const metaJs = fs.readFileSync(resA.metaPath, 'utf8');

    assert.equal(verifyUserscriptSafety(userJs).ok, true);
    assert.equal(DEFAULT_NAMESPACE, 'https://github.com/jaeseongs95/extenra');
    assert.equal(
      DEFAULT_HOST_LIB_URL,
      `${DEFAULT_HOST_LIB_BASE_URL}#sha256=${DEFAULT_HOST_LIB_SHA256}`
    );
    assert.match(DEFAULT_HOST_LIB_URL, /\/releases\/download\/v\d+\.\d+\.\d+\/antigravity-remote-host\.lib\.js#sha256=[a-f0-9]{64}$/);
    assert.ok(metaJs.includes(`// @namespace    ${DEFAULT_NAMESPACE}`));
    assert.ok(metaJs.includes('// @match        https://antigravity.google.com/*'));
    assert.ok(metaJs.includes('// @match        https://antigravity.static.usercontent.goog/*'));
    assert.ok(metaJs.includes('// @inject-into  content'));
    assert.ok(metaJs.includes(`// @require      ${DEFAULT_HOST_LIB_URL}`));
    assert.ok(metaJs.includes('// @grant        GM_getValue'));
    assert.ok(metaJs.includes('// @grant        GM_setValue'));
    assert.ok(metaJs.includes('// @grant        GM_deleteValue'));
    assert.ok(metaJs.includes(`// @updateURL    ${DEFAULT_UPDATE_BASE_URL}/antigravity-mcp-manager.meta.js`));
    assert.ok(metaJs.includes(`// @downloadURL  ${DEFAULT_UPDATE_BASE_URL}/antigravity-mcp-manager.user.js`));

    // Fail-closed SRI pinning (#sha256=<64hex>), floating latest rejection & mismatch guard
    const sampleSha = 'a'.repeat(64);
    assert.equal(
      normalizeHostLibUrl(DEFAULT_HOST_LIB_BASE_URL, { hostLibSha256: sampleSha }),
      `${DEFAULT_HOST_LIB_BASE_URL}#sha256=${sampleSha}`
    );
    assert.throws(
      () => normalizeHostLibUrl(DEFAULT_HOST_LIB_BASE_URL),
      /ERR_HOST_LIB_SRI_REQUIRED/
    );
    assert.throws(
      () => normalizeHostLibUrl('https://github.com/jaeseongs95/extenra/releases/latest/download/antigravity-remote-host.lib.js'),
      /ERR_HOST_LIB_FLOATING_LATEST_FORBIDDEN/
    );
    assert.throws(
      () => normalizeHostLibUrl(`${DEFAULT_HOST_LIB_BASE_URL}#sha256=${'b'.repeat(64)}`, { hostLibSha256: sampleSha }),
      /ERR_HOST_LIB_SHA256_MISMATCH/
    );
    assert.throws(
      () => normalizeHostLibUrl(`${DEFAULT_HOST_LIB_BASE_URL}#not-sri`),
      /ERR_HOST_LIB_URL_UNSAFE/
    );

    const { registered, bootCount } = runUserscriptInChildProcess(userJs);

    assert.equal(registered.length, 1);
    assert.equal(bootCount, 1);
    assert.equal(registered[0].pluginMeta.schemaVersion, 4);
    assert.equal(registered[0].pluginMeta.sourceSchemaVersion, 4);
    assert.equal(registered[0].pluginMeta.apiVersion, 3);
    assert.equal(registered[0].pluginMeta.trustLevel, 'restricted');
    assert.equal(registered[0].pluginMeta.hasConfigBridge, false);
    assert.equal(registered[0].pluginMeta.hasSettingsBridge, false);
    assert.equal(registered[0].pluginMeta.permissions.configBridge, undefined, 'Desktop-only configBridge must be stripped from Remote Web Userscript');
    assert.equal(registered[0].pluginMeta.permissions.net, undefined);
    assert.equal(registered[0].pluginMeta.permissions.dom, undefined);
    assert.equal(registered[0].pluginMeta.permissions.storage.maxBytes, 262144);
    assert.match(String(registered[0].rendererBundleSha256 || ''), /^[a-f0-9]{64}$/);
    assert.equal(registered[0].entryKey, 'index.js');
    assert.equal(registered[0].registerModulesType, 'function');
    assert.equal(registered[0].runType, 'undefined');
  } finally {
    fs.rmSync(tmpA, { recursive: true, force: true });
    fs.rmSync(tmpB, { recursive: true, force: true });
  }
}));
