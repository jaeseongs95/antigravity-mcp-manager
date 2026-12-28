import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('E2E');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'addon-manifest.json');

test('NMCP-TC-027 & NMCP-TC-033 (Real Chromium + Real Extenra Kernel CDP E2E): Tier-2 declarative openPanel (real Status Item click -> drawer placement -> handle.update in-place language switch & server toggle -> mobile <=640px bottom sheet auto-switch) and Tier-3 openModal (surface-center placement -> real Escape close -> clean dispose())', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-E2E-0004', async (t) => {
  const kernelBundlePath = requireExtenraKernelOrSkip(t, ROOT_DIR);
  if (!kernelBundlePath) return;
  const testHarnessPath = requireExtenraTestHarnessOrSkip(t, ROOT_DIR);
  if (!testHarnessPath) return;
  const browserBin = requireChromiumOrSkip(t);
  if (!browserBin) return;

  const kernelBundleSrc = fs.readFileSync(kernelBundlePath, 'utf8');
  const testHarnessSrc = fs.readFileSync(testHarnessPath, 'utf8');
  const rendererBootScript = buildModularRendererBrowserScript(ROOT_DIR, { mode: 'kernel' });
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const kernelBootScript = buildExtenraKernelBootScript(manifest, {
    surface: 'remote-web',
    locale: 'en-US',
    hasConfigBridge: true,
    hasRemoteHostBridge: true,
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v3-overlay-cdp-'));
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
    res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;height:100vh;background:#0d0e11;color:#e5e7eb;font-family:sans-serif;">
      <script src="/kernel-bundle.cjs"></script>
      <script src="/test-harness-browser.js"></script>
      <script>
        (function() {
          let state = { mcpServers: { custSrv: { url: 'https://cust-demo.example/mcp' } } };
          let rev = 1;
          window.__TEST_V3_CONFIG_BRIDGE__ = {
            async read(scopeId) {
              if (scopeId === 'antigravity:mcp-config') {
                return { ok: true, scopeId, status: 'ok', data: JSON.parse(JSON.stringify(state)), rawText: null, sha256: 'rev-' + rev };
              }
              return { ok: true, scopeId, status: 'missing', data: null, rawText: null, sha256: null };
            },
            async write(scopeId, nextDataOrRawJson, opts) {
              if ((opts?.expectedSha256 ?? null) !== 'rev-' + rev) {
                return { ok: false, reason: 'ERR_CONFIG_CAS_CONFLICT', currentSha256: 'rev-' + rev };
              }
              state = typeof nextDataOrRawJson === 'string' ? JSON.parse(nextDataOrRawJson) : nextDataOrRawJson;
              rev += 1;
              return { ok: true, currentSha256: 'rev-' + rev };
            }
          };
          window.__TEST_STATE__ = () => state;
        })();
      </script>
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

    // 1. Wait for real Extenra fallback Status Item button to mount, then click it via real CDP trusted mouse click using TestHarnessV1 viewport box
    assert.equal(
      await waitUntil(
        () =>
          evalMain(`Boolean(window.__EXTENRA_TEST__?.harness?.getTargetViewportBox({ kind: 'fallback-status-item', pluginId: window.__EXTENRA_TEST__.pluginId, itemId: ${JSON.stringify(V3_IDS.STATUS_ITEM)} }))`),
        8000,
        30
      ),
      true,
      'Remote Web surface must mount real Extenra Status Item button'
    );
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
        evalMain(`(() => {
          const h = window.__EXTENRA_TEST__.harness;
          const ov = h.getOverlays({ pluginId: window.__EXTENRA_TEST__.pluginId, kind: 'panel' })[0];
          const st = ov ? h.getOverlayState(ov.id) : null;
          const btnBox = ov ? h.getTargetViewportBox({ kind: 'overlay', overlayId: ov.id, target: { nodeId: 'mcp-server-list', itemId: 'srv-custSrv', actionId: 'toggle-server' } }) : null;
          return Boolean(ov && ov.placement?.zone === 'drawer' && st?.serverCount === 1 && btnBox && btnBox.width > 0);
        })()`)
      ),
      true,
      'Clicking mounted Status Item must open Tier-2 declarative drawer panel with loaded server list'
    );

    // 2. Real in-place EN -> KO language switch on Tier-2 Quick Panel (same overlay ID survives handle.update + persists to ctx.storage)
    const panelIdBeforeLang = await evalMain(`window.__EXTENRA_TEST__.harness.getOverlays({ pluginId: window.__EXTENRA_TEST__.pluginId, kind: 'panel' })[0].id`);
    const panelKoPos = await evalMain(`(() => {
      const box = window.__EXTENRA_TEST__.harness.getTargetViewportBox({
        kind: 'overlay',
        overlayId: ${JSON.stringify(panelIdBeforeLang)},
        target: { headerControl: 'locale-ko' },
      });
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: panelKoPos.x, y: panelKoPos.y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: panelKoPos.x, y: panelKoPos.y, button: 'left', clickCount: 1 });
    assert.equal(
      await waitUntil(() =>
        evalMain(`window.__EXTENRA_TEST__.harness.getOverlays({ pluginId: window.__EXTENRA_TEST__.pluginId, kind: 'panel' })[0]?.title === 'MCP 매니저 · 빠른 요약'`)
      ),
      true,
      'Trusted host header click must update Quick Panel title to Korean in place'
    );
    const inPlaceCheck = await evalMain(`(async () => {
      const h = window.__EXTENRA_TEST__.harness;
      const ov = h.getOverlays({ pluginId: window.__EXTENRA_TEST__.pluginId, kind: 'panel' })[0];
      const summaryNode = h.getOverlayNode(ov.id, 'mcp-summary-text');
      return {
        sameOverlayId: ov.id === ${JSON.stringify(panelIdBeforeLang)},
        summaryText: summaryNode?.textContent?.trim() || '',
        storedLang: await window.__EXTENRA_TEST__.ctx.storage.get('lang'),
      };
    })()`);
    assert.equal(inPlaceCheck.sameOverlayId, true, 'handle.update() must patch Tier-2 panel in place without recreating the overlay');
    assert.ok(inPlaceCheck.summaryText.includes('전역: 1개'), `Expected Korean summary text, got: ${inPlaceCheck.summaryText}`);
    assert.equal(inPlaceCheck.storedLang, 'ko');

    // 3. Toggle server directly from Tier-2 declarative list action -> persists + emits real Extenra Tier-1 Toast
    const toggleBtnPos = await evalMain(`(() => {
      const box = window.__EXTENRA_TEST__.harness.getTargetViewportBox({
        kind: 'overlay',
        overlayId: ${JSON.stringify(panelIdBeforeLang)},
        target: { nodeId: 'mcp-server-list', itemId: 'srv-custSrv', actionId: 'toggle-server' },
      });
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: toggleBtnPos.x, y: toggleBtnPos.y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: toggleBtnPos.x, y: toggleBtnPos.y, button: 'left', clickCount: 1 });
    assert.equal(await waitUntil(() => evalMain(`window.__TEST_STATE__().mcpServers.custSrv.disabled === true`)), true);
    assert.equal(
      await waitUntil(() =>
        evalMain(`window.__EXTENRA_TEST__.harness.getToasts().some((t) => String(t.message || '').includes('custSrv'))`)
      ),
      true,
      'Quick toggle must emit real Extenra Tier-1 Toast'
    );

    // 4. Resize viewport to mobile (<=640px) -> real Extenra PlacementEngine auto-switches Tier-2 panel to bottom sheet
    await cdp('Emulation.setDeviceMetricsOverride', { width: 480, height: 800, deviceScaleFactor: 1, mobile: false });
    await evalMain(`window.dispatchEvent(new Event('resize'))`);
    assert.equal(
      await waitUntil(() => evalMain(`window.__EXTENRA_TEST__.harness.getOverlayPlacement(${JSON.stringify(panelIdBeforeLang)})?.zone === 'sheet'`)),
      true,
      'Narrow viewport <=640px must auto-switch Tier-2 panel to mobile bottom sheet in real Extenra PlacementEngine'
    );

    // 5. Click "Open Full Editor" inside Tier-2 panel -> closes panel and opens Tier-3 surface-center modal
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await evalMain(`window.dispatchEvent(new Event('resize'))`);
    assert.equal(
      await waitUntil(() => evalMain(`window.__EXTENRA_TEST__.harness.getOverlayPlacement(${JSON.stringify(panelIdBeforeLang)})?.zone === 'drawer'`)),
      true
    );
    const openEditorPos = await evalMain(`(() => {
      const box = window.__EXTENRA_TEST__.harness.getTargetViewportBox({
        kind: 'overlay',
        overlayId: ${JSON.stringify(panelIdBeforeLang)},
        target: { nodeId: 'mcp-btn-open-editor' },
      });
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: openEditorPos.x, y: openEditorPos.y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: openEditorPos.x, y: openEditorPos.y, button: 'left', clickCount: 1 });
    assert.equal(
      await waitUntil(() =>
        evalMain(`(() => {
          const h = window.__EXTENRA_TEST__.harness;
          const modal = h.getOverlays({ pluginId: window.__EXTENRA_TEST__.pluginId, kind: 'modal' })[0];
          const panels = h.getOverlays({ pluginId: window.__EXTENRA_TEST__.pluginId, kind: 'panel' });
          const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
          return Boolean(
            modal?.open &&
            modal.placement?.zone === 'surface-center' &&
            panels.length === 0 &&
            canvas?.querySelector('[data-testid="global-server-custSrv"]')
          );
        })()`)
      ),
      true,
      'Open Full Editor button must transition cleanly from Tier-2 panel to Tier-3 centered modal'
    );

    // 6. Real CDP Escape keypress closes Tier-3 modal cleanly via real Extenra OverlayManager
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    assert.equal(
      await waitUntil(() => evalMain(`window.__EXTENRA_TEST__.harness.getOverlays({ pluginId: window.__EXTENRA_TEST__.pluginId, kind: 'modal' }).length === 0`)),
      true,
      'Real Escape key must close Tier-3 modal cleanly'
    );

    // 7. Clean disposePlugin() via TestHarnessV1
    const disposeCheck = await evalMain(`(() => {
      const { harness, pluginId } = window.__EXTENRA_TEST__;
      const kernelErrors = harness.getErrors().length;
      const disposed = harness.disposePlugin(pluginId);
      const summary = harness.getMountedArtifactSummary(pluginId);
      return {
        kernelErrors,
        disposed,
        remainingOwners: summary.ownerNodeCount,
        remainingStatusItems: harness.getStatusItems().length,
      };
    })()`);
    assert.deepEqual(disposeCheck, {
      kernelErrors: 0,
      disposed: true,
      remainingOwners: 0,
      remainingStatusItems: 0,
    });
    assert.equal(exceptions.length, 0);
  } finally {
    await session.close();
    await new Promise((r) => parentServer.close(r));
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {}
  }
}));
