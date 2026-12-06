import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { V3_IDS } from '../../src/adapters/antigravity/renderer/mcp-v3-shell.mjs';
import { RENDERER_OUTPUT_PATH } from '../../scripts/build-renderer.mjs';
import {
  buildExtenraKernelBootScript,
  launchCdpSession,
  requireChromiumOrSkip,
  requireExtenraKernelOrSkip,
  waitUntil,
} from '../helpers/cdp-browser.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const RENDERER_PATH = RENDERER_OUTPUT_PATH;
const MANIFEST_PATH = path.join(ROOT_DIR, 'addon-manifest.json');

test('NMCP-TC-027 & NMCP-TC-033 (Real Chromium + Real Extenra Kernel CDP E2E): Tier-2 declarative openPanel (real Status Item click -> drawer placement -> handle.update in-place language switch & server toggle -> mobile <=640px bottom sheet auto-switch) and Tier-3 openModal (surface-center placement -> real Escape close -> clean dispose())', async (t) => {
  const kernelBundlePath = requireExtenraKernelOrSkip(t, ROOT_DIR);
  if (!kernelBundlePath) return;
  const browserBin = requireChromiumOrSkip(t);
  if (!browserBin) return;

  const kernelBundleSrc = fs.readFileSync(kernelBundlePath, 'utf8');
  const rendererSrc = fs.readFileSync(RENDERER_PATH, 'utf8');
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
    if (req.url === '/addon-renderer.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(`(function(addonHost){ ${rendererSrc} })(window.__EXTENRA_TEST__.ctx);`);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;height:100vh;background:#0d0e11;color:#e5e7eb;font-family:sans-serif;">
      <script src="/kernel-bundle.cjs"></script>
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

    // 1. Wait for real Extenra fallback Status Item button to mount, then click it via real CDP trusted mouse click
    assert.equal(
      await waitUntil(
        () =>
          evalMain(`Boolean(document.querySelector('[data-addon-host-fallback-statusbar="1"]')?.shadowRoot?.querySelector('[data-status-item-id=${JSON.stringify(V3_IDS.STATUS_ITEM)}]'))`),
        8000,
        30
      ),
      true,
      'Remote Web surface must mount real Extenra Status Item button'
    );
    const statusBtnPos = await evalMain(`(() => {
      const btn = document.querySelector('[data-addon-host-fallback-statusbar="1"]').shadowRoot.querySelector('[data-status-item-id=${JSON.stringify(V3_IDS.STATUS_ITEM)}]');
      const rect = btn.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: statusBtnPos.x, y: statusBtnPos.y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: statusBtnPos.x, y: statusBtnPos.y, button: 'left', clickCount: 1 });

    assert.equal(
      await waitUntil(() =>
        evalMain(`(() => {
          const panel = document.querySelector('[data-addon-host-v3-overlay="panel"]');
          const list = panel?.shadowRoot?.querySelector('[data-ag-node-id="mcp-server-list"]');
          return Boolean(panel && panel.getAttribute('data-addon-host-placement-zone') === 'drawer' && list && list.querySelector('button'));
        })()`)
      ),
      true,
      'Clicking mounted Status Item must open Tier-2 declarative drawer panel with loaded server list'
    );

    // 2. Real in-place EN -> KO language switch on Tier-2 Quick Panel (same panel DOM element survives handle.update + persists to ctx.storage)
    await evalMain(`window.__PANEL_BEFORE_LANG__ = document.querySelector('[data-addon-host-v3-overlay="panel"]');`);
    const panelKoPos = await evalMain(`(() => {
      const btn = document.querySelector('[data-addon-host-v3-overlay="panel"]').shadowRoot.querySelector('[data-addon-host-lang="ko"]');
      const rect = btn.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: panelKoPos.x, y: panelKoPos.y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: panelKoPos.x, y: panelKoPos.y, button: 'left', clickCount: 1 });
    assert.equal(
      await waitUntil(() =>
        evalMain(`document.querySelector('[data-addon-host-v3-overlay="panel"]')?.shadowRoot?.querySelector('.ag-ui-title')?.textContent?.trim() === 'MCP 매니저 · 빠른 요약'`)
      ),
      true,
      'Trusted host header click must update Quick Panel title to Korean in place'
    );
    const inPlaceCheck = await evalMain(`(async () => {
      const panel = document.querySelector('[data-addon-host-v3-overlay="panel"]');
      return {
        samePanelNode: panel === window.__PANEL_BEFORE_LANG__,
        summaryText: panel.shadowRoot.querySelector('[data-ag-node-id="mcp-summary-text"]')?.textContent?.trim() || '',
        storedLang: await window.__EXTENRA_TEST__.ctx.storage.get('lang'),
      };
    })()`);
    assert.equal(inPlaceCheck.samePanelNode, true, 'handle.update() must patch Tier-2 panel in place without recreating the overlay');
    assert.ok(inPlaceCheck.summaryText.includes('전역: 1개'), `Expected Korean summary text, got: ${inPlaceCheck.summaryText}`);
    assert.equal(inPlaceCheck.storedLang, 'ko');

    // 3. Toggle server directly from Tier-2 declarative list action -> persists + emits real Extenra Tier-1 Toast
    const toggleBtnPos = await evalMain(`(() => {
      const btns = Array.from(
        document.querySelector('[data-addon-host-v3-overlay="panel"]').shadowRoot.querySelectorAll('[data-ag-node-id="mcp-server-list"] button')
      );
      const btn = btns.find((el) => el.textContent && el.textContent.trim() === '비활성화');
      const rect = btn.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: toggleBtnPos.x, y: toggleBtnPos.y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: toggleBtnPos.x, y: toggleBtnPos.y, button: 'left', clickCount: 1 });
    assert.equal(await waitUntil(() => evalMain(`window.__TEST_STATE__().mcpServers.custSrv.disabled === true`)), true);
    assert.equal(
      await waitUntil(() =>
        evalMain(`Boolean(document.querySelector('[data-addon-host-toast-root="1"]')?.shadowRoot?.textContent?.includes('custSrv'))`)
      ),
      true,
      'Quick toggle must emit real Extenra Tier-1 Toast'
    );

    // 4. Resize viewport to mobile (<=640px) -> real Extenra PlacementEngine auto-switches Tier-2 panel to bottom sheet
    await cdp('Emulation.setDeviceMetricsOverride', { width: 480, height: 800, deviceScaleFactor: 1, mobile: false });
    await evalMain(`window.dispatchEvent(new Event('resize'))`);
    assert.equal(
      await waitUntil(() => evalMain(`document.querySelector('[data-addon-host-v3-overlay="panel"]')?.getAttribute('data-addon-host-placement-zone') === 'sheet'`)),
      true,
      'Narrow viewport <=640px must auto-switch Tier-2 panel to mobile bottom sheet in real Extenra PlacementEngine'
    );

    // 5. Click "Open Full Editor" inside Tier-2 panel -> closes panel and opens Tier-3 surface-center modal
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await evalMain(`window.dispatchEvent(new Event('resize'))`);
    assert.equal(
      await waitUntil(() => evalMain(`document.querySelector('[data-addon-host-v3-overlay="panel"]')?.getAttribute('data-addon-host-placement-zone') === 'drawer'`)),
      true
    );
    const openEditorPos = await evalMain(`(() => {
      const btn = document.querySelector('[data-addon-host-v3-overlay="panel"]').shadowRoot.querySelector('[data-ag-node-id="mcp-btn-open-editor"]');
      const rect = btn.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: openEditorPos.x, y: openEditorPos.y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: openEditorPos.x, y: openEditorPos.y, button: 'left', clickCount: 1 });
    assert.equal(
      await waitUntil(() =>
        evalMain(`(() => {
          const dlg = document.querySelector('dialog[data-addon-host-v3-overlay="modal"]');
          const sr = dlg?.firstElementChild?.shadowRoot;
          return Boolean(
            dlg?.open &&
            dlg.getAttribute('data-addon-host-placement-zone') === 'surface-center' &&
            !document.querySelector('[data-addon-host-v3-overlay="panel"]') &&
            sr?.querySelector('[data-testid="global-server-custSrv"]')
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
      await waitUntil(() => evalMain(`document.querySelectorAll('dialog[data-addon-host-v3-overlay="modal"]').length === 0`)),
      true,
      'Real Escape key must close Tier-3 modal cleanly'
    );

    // 7. Clean disposePlugin() via real Extenra kernel
    const disposeCheck = await evalMain(`(() => {
      const { kernel, pluginId, hostToken } = window.__EXTENRA_TEST__;
      const kernelErrors = kernel.getErrors().length;
      const disposed = kernel.disposePlugin(pluginId, hostToken);
      return {
        kernelErrors,
        disposed,
        remainingOwners: document.querySelectorAll('[data-addon-host-owner="antigravity-mcp-manager"]').length,
        remainingStatusItems: kernel.listStatusItems().length,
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
});
