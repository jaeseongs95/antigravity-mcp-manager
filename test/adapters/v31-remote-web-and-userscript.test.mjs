import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { STORAGE_DRAFT_KEY } from '../../src/adapters/antigravity/renderer/storage-draft-config-store.mjs';
import { V3_IDS } from '../../src/adapters/antigravity/renderer/mcp-v3-shell.mjs';
import {
  buildExtenraKernelBootScript,
  buildModularRendererBrowserScript,
  launchCdpSession,
  requireChromiumOrSkip,
  requireExtenraKernelOrSkip,
  requireExtenraTestHarnessOrSkip,
  waitUntil,
} from '../helpers/cdp-browser.mjs';
import { veridgerCase, veridgerKind } from '../helpers/veridger-adapter.mjs';

veridgerKind('E2E');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'addon-manifest.json');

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
