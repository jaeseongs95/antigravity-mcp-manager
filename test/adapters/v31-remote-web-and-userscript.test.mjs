import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runUserscriptInChildProcess } from '../helpers/isolated-runner.mjs';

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
import { createHostRuntime } from '../../src/adapters/antigravity/renderer/host-runtime.mjs';
import {
  STORAGE_DRAFT_DISPLAY_PATH,
  STORAGE_DRAFT_KEY,
  STORAGE_DRAFT_MAX_BYTES,
  createStorageDraftConfigStore,
} from '../../src/adapters/antigravity/renderer/storage-draft-config-store.mjs';
import { V3_IDS } from '../../src/adapters/antigravity/renderer/mcp-v3-shell.mjs';
import { McpManagerService } from '../../src/core/manager-service.mjs';
import { ERROR_CODES } from '../../src/core/model.mjs';
import {
  buildExtenraKernelBootScript,
  buildModularRendererBrowserScript,
  launchCdpSession,
  requireChromiumOrSkip,
  requireExtenraKernelOrSkip,
  requireExtenraTestHarnessOrSkip,
  waitUntil,
} from '../helpers/cdp-browser.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('E2E');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'addon-manifest.json');

test('NMCP-TC-034 (Unit): StorageDraftConfigStore & host-runtime route Remote Web (hasConfigBridge: false) cleanly to ctx.storage with UTF-8 SHA-256 CAS, conflict guards, and byte budget checks', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-E2E-0005', async () => {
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

test('NMCP-TC-035 (Unit): build-userscript.mjs produces deterministic AddonManifest.v4 @require Userscript with sanitized Remote Web permissions (configBridge stripped, trustLevel restricted, registerModules + rendererBundleSha256, zero unsafe sinks)', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-E2E-0006', () => {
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

test('NMCP-TC-036 (Real Chromium + Real Extenra v6.1.0 Kernel TestHarnessV1 CDP E2E): Remote Web AddonContextV3 opens unified Settings Page in remote-draft mode, persists CRUD via ctx.storage, supports Copy/Download JSON & Stdio-gated File Import, and cleans up on dispose()', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-E2E-0007', async (t) => {
  const kernelBundlePath = requireExtenraKernelOrSkip(t, ROOT_DIR);
  if (!kernelBundlePath) return;
  const testHarnessPath = requireExtenraTestHarnessOrSkip(t, ROOT_DIR);
  if (!testHarnessPath) return;
  const browserBin = requireChromiumOrSkip(t);
  if (!browserBin) return;

  const kernelBundleSrc = fs.readFileSync(kernelBundlePath, 'utf8');
  const testHarnessSrc = fs.readFileSync(testHarnessPath, 'utf8');
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const rendererBootScript = buildModularRendererBrowserScript(ROOT_DIR, { mode: 'kernel' });
  const kernelBootScript = buildExtenraKernelBootScript(manifest, {
    surface: 'remote-web',
    locale: 'en-US',
    hasConfigBridge: false,
    hasRemoteHostBridge: false,
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-remote-v3-cdp-'));
  const profileDir = path.join(tmpDir, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });

  const parentServer = http.createServer((req, res) => {
    if (req.url === '/kernel-bundle.cjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(kernelBundleSrc);
      return;
    }
    if (req.url === '/test-harness-browser.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(testHarnessSrc);
      return;
    }
    if (req.url === '/addon-renderer.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(rendererBootScript);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;height:100vh;background:#0f131a;color:#e6edf3;font-family:sans-serif;">
      <script>
        (function() {
          let copiedText = null;
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
              writeText: (txt) => {
                copiedText = String(txt);
                return Promise.resolve();
              },
            },
          });
          window.__REMOTE_IO_DIAG__ = {
            getCopiedText: () => copiedText,
          };
        })();
      </script>
      <script src="/kernel-bundle.cjs"></script>
      <script src="/test-harness-browser.js"></script>
      <script>${kernelBootScript}</script>
      <script src="/addon-renderer.js"></script>
    </body></html>`);
  });
  await new Promise((r) => parentServer.listen(0, '127.0.0.1', r));
  const parentPort = parentServer.address().port;

  const session = await launchCdpSession({ browserBin, profileDir });
  try {
    const { cdp, evalMain, exceptions } = session;
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await cdp('Page.navigate', { url: `http://127.0.0.1:${parentPort}/` });
    assert.equal(
      await waitUntil(
        () =>
          evalMain(`Boolean(window.__EXTENRA_TEST__?.harness?.getTargetViewportBox({ kind: 'fallback-status-item', pluginId: window.__EXTENRA_TEST__.pluginId, itemId: ${JSON.stringify(V3_IDS.STATUS_ITEM)} }))`),
        8000,
        30
      ),
      true
    );

    // 1. Verify Remote Web AddonContextV3 omits configBridge/net/dom and mounts Status Item
    const ctxCheck = await evalMain(`({
      surface: window.__EXTENRA_TEST__.ctx.env.surface,
      hasConfigBridge: window.__EXTENRA_TEST__.ctx.env.capabilities.hasConfigBridge,
      configBridgeUndef: window.__EXTENRA_TEST__.ctx.configBridge === undefined,
      netUndef: window.__EXTENRA_TEST__.ctx.net === undefined,
      domUndef: window.__EXTENRA_TEST__.ctx.dom === undefined,
      hasStatusItemBox: Boolean(window.__EXTENRA_TEST__.harness.getTargetViewportBox({ kind: 'fallback-status-item', pluginId: window.__EXTENRA_TEST__.pluginId, itemId: ${JSON.stringify(V3_IDS.STATUS_ITEM)} })),
    })`);
    assert.deepEqual(ctxCheck, {
      surface: 'remote-web',
      hasConfigBridge: false,
      configBridgeUndef: true,
      netUndef: true,
      domUndef: true,
      hasStatusItemBox: true,
    });

    // 1b. Clicking Remote Web Status Item via real CDP mouse click opens Tier-2 declarative Quick Panel
    const statusBtnPos = await evalMain(`(() => {
      const box = window.__EXTENRA_TEST__.harness.getTargetViewportBox({
        kind: 'fallback-status-item',
        pluginId: window.__EXTENRA_TEST__.pluginId,
        itemId: ${JSON.stringify(V3_IDS.STATUS_ITEM)},
      });
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: statusBtnPos.x, y: statusBtnPos.y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: statusBtnPos.x, y: statusBtnPos.y, button: 'left', clickCount: 1 });
    assert.equal(
      await waitUntil(() =>
        evalMain(`window.__EXTENRA_TEST__.harness.getOverlays({ pluginId: window.__EXTENRA_TEST__.pluginId, kind: 'panel' }).length > 0`)
      ),
      true,
      'Remote Web status item click must open Tier-2 Quick Panel'
    );
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    assert.equal(
      await waitUntil(() =>
        evalMain(`window.__EXTENRA_TEST__.harness.getOverlays({ pluginId: window.__EXTENRA_TEST__.pluginId, kind: 'panel' }).length === 0`)
      ),
      true
    );

    // 2. Open unified Settings Page via public TestHarnessV1 -> mounts NativeMcpPanel in remote-draft mode with remote-io-bar
    await evalMain(`(() => {
      const h = window.__EXTENRA_TEST__.harness;
      const page = h.getSettingsPages({ pluginId: window.__EXTENRA_TEST__.pluginId }).find((p) => p.id === ${JSON.stringify(V3_IDS.SETTINGS_PAGE)});
      if (!page) throw new Error('Settings page not registered');
      h.openSettingsPage(window.__EXTENRA_TEST__.pluginId, page.id);
    })()`);
    assert.equal(
      await waitUntil(() =>
        evalMain(`(() => {
          const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
          const panel = canvas?.querySelector('[data-agy-mcp-native-panel="true"]');
          return Boolean(panel && panel.getAttribute('data-agy-mcp-mode') === 'remote-draft' && canvas.querySelector('[data-testid="remote-io-bar"]'));
        })()`)
      ),
      true
    );

    // 3. Add HTTP server -> persists in ctx.storage
    await evalMain(`(() => {
      const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
      canvas.querySelector('[data-testid="btn-add-server"]').click();
      const nameInput = canvas.querySelector('[data-testid="input-server-name"]');
      const urlInput = canvas.querySelector('[data-testid="input-http-url"]');
      nameInput.value = 'web-draft-srv';
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      urlInput.value = 'https://draft.example/mcp';
      urlInput.dispatchEvent(new Event('input', { bubbles: true }));
      canvas.querySelector('[data-testid="btn-save-server"]').click();
    })()`);
    assert.equal(
      await waitUntil(() =>
        evalMain(`Boolean(window.__EXTENRA_TEST__.lastCanvasEl?.querySelector('[data-testid="global-server-web-draft-srv"]'))`)
      ),
      true
    );
    const draftStored = await evalMain(`window.__EXTENRA_TEST__.ctx.storage.get(${JSON.stringify(STORAGE_DRAFT_KEY)})`);
    assert.ok(draftStored?.rawText?.includes('web-draft-srv'));

    // 4. Copy JSON & Download JSON (via Extenra ctx.files.exportText, also emitting Tier-1 Toasts)
    await evalMain(`(() => {
      const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
      canvas.querySelector('[data-testid="btn-copy-json"]').click();
      canvas.querySelector('[data-testid="btn-download-json"]').click();
    })()`);
    assert.equal(
      await waitUntil(() =>
        evalMain(`Boolean((window.__EXTENRA_TEST__.copiedTexts.length > 0 || window.__REMOTE_IO_DIAG__.getCopiedText()) && window.__EXTENRA_TEST__.exportedFiles.length === 1)`)
      ),
      true
    );
    const exportedFile = await evalMain(`window.__EXTENRA_TEST__.exportedFiles[0]`);
    assert.equal(exportedFile.filename, 'mcp_config.json');
    assert.equal(exportedFile.mimeType, 'application/json');
    assert.ok(exportedFile.content.includes('web-draft-srv'));

    // 5. Import JSON file containing Stdio server -> triggers Stdio confirmation gate -> confirm
    await evalMain(`(() => {
      const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
      const input = canvas.querySelector('[data-testid="input-import-json-file"]');
      const dt = new DataTransfer();
      const json = JSON.stringify({ mcpServers: { importedStdio: { command: 'npx', args: ['-y', '@demo/mcp'] } } }, null, 2);
      dt.items.add(new File([json], 'mcp_config.json', { type: 'application/json' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    assert.equal(
      await waitUntil(() =>
        evalMain(`Boolean(window.__EXTENRA_TEST__.lastCanvasEl?.querySelector('[data-testid="stdio-confirm-panel"]'))`)
      ),
      true
    );
    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-confirm-stdio"]').click()`);
    assert.equal(
      await waitUntil(() =>
        evalMain(`Boolean(window.__EXTENRA_TEST__.lastCanvasEl?.querySelector('[data-testid="global-server-importedStdio"]'))`)
      ),
      true
    );

    // 6. Clean disposal via public TestHarnessV1
    await evalMain(`window.__EXTENRA_TEST__.harness.disposePlugin(window.__EXTENRA_TEST__.pluginId)`);
    assert.equal(
      await evalMain(`window.__EXTENRA_TEST__.harness.getOverlays({ pluginId: window.__EXTENRA_TEST__.pluginId }).length`),
      0
    );
    assert.equal(exceptions.length, 0);
  } finally {
    await session.close();
    await new Promise((r) => parentServer.close(r));
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch (cleanupErr) {
      if (cleanupErr?.code !== 'EPERM' && cleanupErr?.code !== 'EBUSY' && cleanupErr?.code !== 'ENOTEMPTY') {
        throw cleanupErr;
      }
    }
  }
}));
