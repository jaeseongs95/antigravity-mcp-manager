import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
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
import { veridgerCase, veridgerKind } from '../helpers/veridger-adapter.mjs';

veridgerKind('E2E');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'addon-manifest.json');
const require = createRequire(import.meta.url);

function loadExtenraDesktopSectionTargets() {
  const sdkEnv = process.env.EXTENRA_SDK_PATH || process.env.ANTIGRAVITY_ADDONS_SDK_PATH;
  const candidates = [
    process.env.EXTENRA_ROOT,
    sdkEnv ? path.resolve(path.dirname(sdkEnv), '..', '..', '..') : null,
    path.resolve(ROOT_DIR, '..', 'extenra'),
    path.resolve(ROOT_DIR, '..', 'antigravity-addons'),
  ].filter(Boolean);
  for (const dir of candidates) {
    const p = path.join(dir, 'src', 'profiles', 'antigravity.js');
    if (fs.existsSync(p)) {
      return require(p).ANTIGRAVITY_HOST_PROFILE.uiSectionTargets;
    }
  }
  return {
    'customizations.mcp-servers.header': {
      excludeAncestorSelectors: ['[data-testid="conversation-view"]', '[data-testid="conversation-list-sidebar"]'],
      headingTexts: ['MCP Servers', 'MCP 서버'],
      requireSiblingActions: true,
    },
  };
}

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

test('NMCP-TC-026 (Real Chromium + Real Extenra Kernel CDP): AddonContextV3 switches EN/KO live via real Extenra host header, persists to ctx.storage without page reload, and renders Korean interactive UI panels cleanly', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-E2E-0008', async (t) => {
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
    surface: 'desktop',
    locale: 'en-US',
    hasConfigBridge: true,
  });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-v21-cdp-'));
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
    res.end(`<!doctype html><html><body style="margin:0;height:100vh;background:#111;color:#eee;font-family:sans-serif;">
      <script src="/kernel-bundle.cjs"></script>
      <script src="/test-harness-browser.js"></script>
      <script>
        window.__TEST_V3_CONFIG_BRIDGE__ = {
          async read(scopeId) {
            if (scopeId === 'antigravity:mcp-config') {
              return { ok: true, scopeId, status: 'ok', data: { mcpServers: { alphaSrv: { url: 'https://alpha.example/mcp' } } }, rawText: null, sha256: 'sha-alpha' };
            }
            return { ok: true, scopeId, status: 'missing', data: null, rawText: null, sha256: null };
          },
          async write() { return { ok: true, currentSha256: 'sha-alpha-2' }; }
        };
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
    await cdp('Page.navigate', { url: `http://127.0.0.1:${parentPort}/` });
    assert.equal(
      await waitUntil(() => evalMain(`Boolean(window.__EXTENRA_TEST__?.harness && window.__EXTENRA_TEST__.harness.getSettingsPages().length > 0)`), 8000, 30),
      true
    );

    const openRes = await evalMain(`window.__EXTENRA_TEST__.harness.openSettingsPage(window.__EXTENRA_TEST__.pluginId, ${JSON.stringify(V3_IDS.SETTINGS_PAGE)})`);
    assert.equal(openRes.ok, true);
    assert.equal(
      await waitUntil(() =>
        evalMain(`Boolean(window.__EXTENRA_TEST__.lastCanvasEl?.querySelector('[data-testid="global-server-alphaSrv"]'))`)
      ),
      true
    );

    // 1. Switch EN -> KO live via real Extenra host header locale switcher (TestHarnessV1) with zero reload & assert ctx.storage persistence
    await evalMain(`window.__NO_RELOAD_SENTINEL__ = 42`);
    assert.equal(
      await waitUntil(() =>
        evalMain(`(() => {
          const ov = window.__EXTENRA_TEST__.harness.getOverlays({ pluginId: window.__EXTENRA_TEST__.pluginId, kind: 'modal' })[0];
          if (!ov) return false;
          const box = window.__EXTENRA_TEST__.harness.getTargetViewportBox({
            kind: 'overlay',
            overlayId: ov.id,
            target: { headerControl: 'locale-ko' },
          });
          return Boolean(box && box.width > 0 && box.height > 0);
        })()`)
      ),
      true
    );
    const koBtnPos = await evalMain(`new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const ov = window.__EXTENRA_TEST__.harness.getOverlays({ pluginId: window.__EXTENRA_TEST__.pluginId, kind: 'modal' })[0];
        const box = window.__EXTENRA_TEST__.harness.getTargetViewportBox({
          kind: 'overlay',
          overlayId: ov.id,
          target: { headerControl: 'locale-ko' },
        });
        resolve({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      }));
    })`);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: koBtnPos.x, y: koBtnPos.y, button: 'none' });
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: koBtnPos.x, y: koBtnPos.y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: koBtnPos.x, y: koBtnPos.y, button: 'left', clickCount: 1 });
    assert.equal(
      await waitUntil(() => evalMain(`window.__EXTENRA_TEST__.harness.getHostLocale() === 'ko'`)),
      true
    );
    assert.equal(
      await waitUntil(() => evalMain(`window.__EXTENRA_TEST__.ctx.storage.get('lang').then((v) => v === 'ko')`)),
      true,
      'Live EN->KO switch must persist "ko" in ctx.storage'
    );
    assert.equal(await evalMain(`window.__NO_RELOAD_SENTINEL__`), 42);

    // 2. Korean interactive UI panels: Quick Paste toggle, Add Server editor, Raw JSON tab
    const quickPasteBefore = await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-toggle-smart-paste"]')?.textContent?.trim()`);
    assert.equal(quickPasteBefore, 'JSON / URL 빠른 붙여넣기');
    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-toggle-smart-paste"]').click()`);
    const quickPasteAfter = await evalMain(`(() => {
      const c = window.__EXTENRA_TEST__.lastCanvasEl;
      return {
        cardTitle: c.querySelector('[data-testid="smart-paste-card"] strong')?.textContent?.trim(),
        hasTextarea: Boolean(c.querySelector('[data-testid="smart-paste-input"]')),
      };
    })()`);
    assert.equal(quickPasteAfter.cardTitle, '스마트 붙여넣기 (JSON / URL)');
    assert.equal(quickPasteAfter.hasTextarea, true);

    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-add-server"]').click()`);
    const modalKo = await evalMain(`(() => {
      const c = window.__EXTENRA_TEST__.lastCanvasEl;
      return {
        heading: c.querySelector('[data-testid="server-editor-card"] strong')?.textContent?.trim(),
        saveText: c.querySelector('[data-testid="btn-save-server"]')?.textContent?.trim(),
        cancelText: c.querySelector('[data-testid="btn-cancel-editor"]')?.textContent?.trim(),
      };
    })()`);
    assert.equal(modalKo.heading, '전역 MCP 서버 추가');
    assert.equal(modalKo.saveText, '저장');
    assert.equal(modalKo.cancelText, '취소');
    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-cancel-editor"]').click()`);

    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="tab-raw"]').click()`);
    assert.equal(
      await waitUntil(() => evalMain(`Boolean(window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-save-raw"]'))`)),
      true
    );
    const rawKo = await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-save-raw"]')?.textContent?.trim()`);
    assert.equal(rawKo, '검증 후 원본 JSON 저장');
    assert.equal(await evalMain(`window.__EXTENRA_TEST__.harness.getErrors().length`), 0);
    assert.equal(exceptions.length, 0);
  } finally {
    await session.close();
    await new Promise((r) => parentServer.close(r));
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {}
  }
}));

test('NMCP-TC-042 (Real Chromium CDP E2E + Real Extenra kernel-bundle.cjs + Real Blink MutationObserver): mounted Customizations MCP header button survives 250ms idle MutationObserver window and 120ms real mouse hold with mid-click DOM mutation without node recreation, and real CDP mousePressed->mouseReleased click opens Full Editor modal cleanly', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-E2E-0009', async (t) => {
  const kernelBundlePath = requireExtenraKernelOrSkip(t, ROOT_DIR);
  if (!kernelBundlePath) return;
  const testHarnessPath = requireExtenraTestHarnessOrSkip(t, ROOT_DIR);
  if (!testHarnessPath) return;

  const browserBin = requireChromiumOrSkip(t);
  if (!browserBin) return;

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const kernelBundleSrc = fs.readFileSync(kernelBundlePath, 'utf8');
  const testHarnessSrc = fs.readFileSync(testHarnessPath, 'utf8');
  const rendererBootScript = buildModularRendererBrowserScript(ROOT_DIR, { mode: 'kernel' });
  const desktopTargets = loadExtenraDesktopSectionTargets();
  const hostToken = 'extenra-cdp-e2e-host-token-v610';

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-extenra-v610-cdp-'));
  const profileDir = path.join(tmpDir, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });

  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 24px; background: #111; color: #eee; font-family: sans-serif; }
    #mcp-header-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; border: 1px solid #333; border-radius: 8px; }
    #mcp-right-actions { display: flex; align-items: center; gap: 8px; }
    button { padding: 6px 12px; cursor: pointer; }
  </style>
</head>
<body>
  <div data-testid="conversation-view">
    <div>
      <span>MCP 서버</span>
      <div id="decoy-btns"><button type="button">Copy</button></div>
    </div>
  </div>
  <div id="customizations-page">
    <div id="mcp-header-row">
      <div>
        <button type="button" id="mcp-toggle-btn">
          <span>MCP 서버</span>
          <span>3</span>
          <svg width="12" height="12" viewBox="0 0 12 12"></svg>
        </button>
      </div>
      <div id="mcp-right-actions">
        <button type="button" id="mcp-cfg-btn">설정</button>
        <button type="button" id="mcp-add-btn">+</button>
      </div>
    </div>
  </div>
  <script src="/kernel-bundle.cjs"></script>
  <script src="/test-harness-browser.js"></script>
  <script>
    (function () {
      'use strict';
      const manifest = ${JSON.stringify(manifest)};
      const uiSectionTargets = ${JSON.stringify(desktopTargets)};
      const hostToken = ${JSON.stringify(hostToken)};
      const kernel = window.__addonHostKernel;
      const hostBridge = {
        docGenId: 1,
        profileId: 'antigravity',
        setPortalClaim() {},
        saveSettings() { return Promise.resolve({ ok: true, snapshot: null }); },
        reportError() {},
        ping() { return Promise.resolve({ ok: true }); },
        readConfigScope(_pid, scopeId) {
          if (scopeId === 'antigravity:mcp-config') {
            return Promise.resolve({
              ok: true,
              scopeId,
              status: 'ok',
              data: { mcpServers: { ledger: { url: 'https://ledger.example/mcp' } } },
              rawText: null,
              sha256: 'cdp-v335-sha-1',
            });
          }
          return Promise.resolve({ ok: true, scopeId, status: 'missing', data: null, rawText: null, sha256: null });
        },
        writeConfigScope() {
          return Promise.resolve({ ok: true, currentSha256: 'cdp-v335-sha-2' });
        },
      };
      const bootRes = kernel.boot({
        docGenId: 1,
        hostToken,
        hostProfileId: 'antigravity',
        surface: 'desktop',
        hostBridge,
        uiSectionTargets,
      });
      kernel.setHostLocale('ko-KR', hostToken);
      const cbScopes = (manifest.permissions && manifest.permissions.configBridge && manifest.permissions.configBridge.scopes) || [];
      const pluginMeta = {
        pluginId: manifest.pluginId,
        displayName: manifest.displayName,
        version: manifest.version,
        schemaVersion: 4,
        apiVersion: 3,
        sourceSchemaVersion: 4,
        trustLevel: 'trusted',
        hasSettingsBridge: false,
        hasConfigBridge: true,
        configScopes: cbScopes,
        permissions: manifest.permissions,
        uiSlots: [],
        isolation: {},
      };
      const staged = kernel.stagePluginHandle(pluginMeta, hostToken, null);
      const harness = window.ExtenraTestHarness.createKernelTestHarness(kernel, hostToken);
      window.__EXTENRA_TEST__ = { bootRes, kernel, harness, hostToken, runNonce: staged.runNonce, pluginId: manifest.pluginId };
      window.__EXTENRA_CDP_TEST__ = window.__EXTENRA_TEST__;
    })();
  </script>
  <script src="/addon-renderer.js"></script>
</body>
</html>`;

  const server = http.createServer((req, res) => {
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
    res.end(html);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const session = await launchCdpSession({ browserBin, profileDir });
  try {
    const { cdp, evalMain, exceptions } = session;
    const locateMountedBtnExpr = `(() => {
      const rightActions = document.getElementById('mcp-right-actions');
      const cfgBtn = document.getElementById('mcp-cfg-btn');
      const group = rightActions && rightActions.firstElementChild;
      if (!group || group === cfgBtn) return null;
      return group.querySelector('button');
    })()`;
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` });

    assert.equal(
      await waitUntil(
        () =>
          evalMain(`Boolean(
            window.__EXTENRA_CDP_TEST__?.harness?.getSectionActions({ pluginId: ${JSON.stringify(manifest.pluginId)} })[0]?.mounted &&
            ${locateMountedBtnExpr}
          )`),
        8000,
        30
      ),
      true,
      'Real Extenra kernel must mount section action button on Antigravity MCP header DOM in Chromium'
    );

    const mountCheck = await evalMain(`(() => {
      const btn = ${locateMountedBtnExpr};
      const rightActions = document.getElementById('mcp-right-actions');
      const cfgBtn = document.getElementById('mcp-cfg-btn');
      const decoyBtns = document.getElementById('decoy-btns');
      const secAction = window.__EXTENRA_CDP_TEST__.harness.getSectionActions({ pluginId: ${JSON.stringify(manifest.pluginId)} })[0];
      window.__btnBefore = btn;
      window.__btnRemovedCount = 0;
      window.__btnAddedCount = 0;
      const spy = new MutationObserver((records) => {
        for (const r of records) {
          for (const n of r.removedNodes) {
            if (n === window.__btnBefore || (n.nodeType === 1 && n.contains(window.__btnBefore))) {
              window.__btnRemovedCount += 1;
            }
          }
          for (const n of r.addedNodes) {
            if (n.nodeType === 1 && n !== cfgBtn && n.id !== 'mcp-add-btn' && (n.tagName === 'BUTTON' || n.querySelector('button'))) {
              window.__btnAddedCount += 1;
            }
          }
        }
      });
      spy.observe(rightActions, { childList: true, subtree: true });
      window.__btnSpy = spy;
      const rect = btn.getBoundingClientRect();
      return {
        bootOk: Boolean(window.__EXTENRA_CDP_TEST__.bootRes && window.__EXTENRA_CDP_TEST__.bootRes.ok),
        text: btn.textContent.trim(),
        mountedBeforeCfg: Boolean(rightActions.firstElementChild && rightActions.firstElementChild.nextElementSibling === cfgBtn),
        target: secAction?.target || null,
        decoyCount: decoyBtns.children.length,
        width: rect.width,
        height: rect.height,
      };
    })()`);
    assert.equal(mountCheck.bootOk, true);
    assert.equal(mountCheck.text, 'MCP 매니저');
    assert.equal(mountCheck.mountedBeforeCfg, true);
    assert.equal(mountCheck.target, V3_IDS.SECTION_TARGET);
    assert.equal(mountCheck.decoyCount, 1, 'Decoy inside conversation-view must NEVER receive a section action');
    assert.ok(mountCheck.width > 0 && mountCheck.height > 0, 'Mounted section action button must have non-zero layout bounds');

    // Wait 250ms idle under real Blink MutationObserver to prove 0 DOM destruction cycles
    await new Promise((r) => setTimeout(r, 250));
    const idleCheck = await evalMain(`(() => {
      const current = ${locateMountedBtnExpr};
      const rect = current ? current.getBoundingClientRect() : null;
      return {
        sameNode: current === window.__btnBefore,
        connected: Boolean(window.__btnBefore && window.__btnBefore.isConnected),
        removedCount: window.__btnRemovedCount,
        addedCount: window.__btnAddedCount,
        x: rect ? rect.left + rect.width / 2 : 0,
        y: rect ? rect.top + rect.height / 2 : 0,
      };
    })()`);
    assert.equal(idleCheck.sameNode, true, 'Button DOM node must not be replaced during 250ms Blink MutationObserver window');
    assert.equal(idleCheck.connected, true);
    assert.equal(idleCheck.removedCount, 0, 'Real Blink MutationObserver must cause 0 button removals');
    assert.equal(idleCheck.addedCount, 0, 'Real Blink MutationObserver must cause 0 button re-insertions');

    // Real user click sequence: mousePressed -> unrelated DOM mutation + 120ms hold -> mouseReleased
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: idleCheck.x, y: idleCheck.y, button: 'left', clickCount: 1 });
    await evalMain(`(() => {
      const noise = document.createElement('span');
      noise.id = 'unrelated-host-mutation';
      noise.textContent = 'tick';
      document.body.appendChild(noise);
    })()`);
    await new Promise((r) => setTimeout(r, 120));

    const midHoldCheck = await evalMain(`(() => {
      const current = ${locateMountedBtnExpr};
      return {
        sameNode: current === window.__btnBefore,
        connected: Boolean(window.__btnBefore && window.__btnBefore.isConnected),
        removedCount: window.__btnRemovedCount,
      };
    })()`);
    assert.equal(midHoldCheck.sameNode, true, 'Button DOM node must remain identical throughout 120ms mouse hold + external DOM mutation');
    assert.equal(midHoldCheck.connected, true);
    assert.equal(midHoldCheck.removedCount, 0);

    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: idleCheck.x, y: idleCheck.y, button: 'left', clickCount: 1 });

    // Real Chromium native click dispatch must open Extenra Tier-3 Full Editor modal and render MCP server card
    assert.equal(
      await waitUntil(
        () =>
          evalMain(`(() => {
            const { harness, pluginId, lastCanvasEl } = window.__EXTENRA_CDP_TEST__;
            const modal = harness.getOverlays({ pluginId, kind: 'modal' })[0];
            return Boolean(modal?.open && lastCanvasEl?.querySelector('[data-testid="global-server-ledger"]'));
          })()`),
        8000,
        30
      ),
      true,
      'Real CDP mousePressed->120ms hold->mouseReleased click on mounted Customizations MCP button must open Full Editor modal'
    );

    const teardownCheck = await evalMain(`(() => {
      window.__btnSpy.disconnect();
      const { harness, pluginId } = window.__EXTENRA_CDP_TEST__;
      const kernelErrors = harness.getErrors();
      const disposed = harness.disposePlugin(pluginId);
      const summary = harness.getMountedArtifactSummary(pluginId);
      return {
        kernelErrorCount: kernelErrors.length,
        disposed,
        remainingButtons: ${locateMountedBtnExpr} ? 1 : 0,
        remainingDialogs: summary.overlayCount,
      };
    })()`);
    assert.equal(teardownCheck.kernelErrorCount, 0, 'Real Extenra kernel must record 0 plugin errors');
    assert.equal(teardownCheck.disposed, true);
    assert.equal(teardownCheck.remainingButtons, 0);
    assert.equal(teardownCheck.remainingDialogs, 0);
    assert.equal(exceptions.length, 0, 'Chromium page must record 0 uncaught JS exceptions');
  } finally {
    await session.close();
    await new Promise((r) => server.close(r));
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {}
  }
}));
