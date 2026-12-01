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
const DESKTOP_SERVER_PATH = path.join(ROOT_DIR, 'src', 'adapters', 'antigravity', 'desktop-server.mjs');

test('NMCP-TC-021 (Real Chromium + Real Extenra Kernel CDP E2E): Desktop AddonManifest.v3 registers Tier-1 Settings Page, Section Action, and Commands (omits Desktop Status Item) with zero host DOM scraping, persists EN/KO via ctx.storage, rejects untrusted clicks in real Extenra kernel, and cleans up on dispose()', async (t) => {
  const rendererSrc = fs.readFileSync(RENDERER_PATH, 'utf8');
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const serverSrc = fs
    .readFileSync(DESKTOP_SERVER_PATH, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  assert.equal(/child_process|spawnSync|execFile|execSync/.test(serverSrc), false, 'desktop-server.mjs must not import child_process');

  const kernelBundlePath = requireExtenraKernelOrSkip(t, ROOT_DIR);
  if (!kernelBundlePath) return;
  const browserBin = requireChromiumOrSkip(t);
  if (!browserBin) return;

  const kernelBundleSrc = fs.readFileSync(kernelBundlePath, 'utf8');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-settings-v3-cdp-'));
  const profileDir = path.join(tmpDir, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });

  const kernelBootScript = buildExtenraKernelBootScript(manifest, {
    surface: 'desktop',
    locale: 'en-US',
    hasConfigBridge: true,
  });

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
    res.end(`<!doctype html><html><body style="margin:0;height:100vh;background:#111;color:#eee;font-family:sans-serif;">
      <main id="host-shell">Host Shell (untouched)</main>
      <script src="/kernel-bundle.cjs"></script>
      <script>
        window.__TEST_V3_CONFIG_BRIDGE__ = {
          async read(scopeId) {
            if (scopeId === 'antigravity:mcp-config') {
              return { ok: true, scopeId, status: 'ok', data: { mcpServers: { settingsSrv: { url: 'https://settings-demo.example/mcp' } } }, rawText: null, sha256: 'sha-1' };
            }
            return { ok: true, scopeId, status: 'missing', data: null, rawText: null, sha256: null };
          },
          async write() { return { ok: true, currentSha256: 'sha-2' }; }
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
      await waitUntil(() => evalMain(`Boolean(window.__EXTENRA_TEST__ && window.__EXTENRA_TEST__.kernel.listSettingsPages().length > 0)`), 8000, 30),
      true
    );

    // 1. Tier-1 registrations exist immediately without mutating #host-shell (Desktop omits status item)
    const reg = await evalMain(`({
      bootOk: Boolean(window.__EXTENRA_TEST__.bootRes?.ok),
      statusItems: window.__EXTENRA_TEST__.kernel.listStatusItems(),
      sectionActions: window.__EXTENRA_TEST__.kernel.listSectionActions().map((a) => a.id),
      settingsPages: window.__EXTENRA_TEST__.kernel.listSettingsPages().map((p) => p.id),
      commands: window.__EXTENRA_TEST__.ctx.ui.listCommands().map((c) => c.actionId),
      hostShellChildren: document.getElementById('host-shell').children.length,
    })`);
    assert.equal(reg.bootOk, true);
    assert.equal(reg.statusItems.length, 0, 'Desktop surface must not register a status item under host v3.0.3 contract');
    assert.deepEqual(reg.sectionActions, [V3_IDS.SECTION_ACTION]);
    assert.deepEqual(reg.settingsPages, [V3_IDS.SETTINGS_PAGE]);
    assert.ok(reg.commands.includes(V3_IDS.CMD_OPEN_MANAGER));
    assert.ok(reg.commands.includes(V3_IDS.CMD_OPEN_PANEL));
    assert.ok(reg.commands.includes(V3_IDS.CMD_OPEN_SETTINGS));
    assert.equal(reg.hostShellChildren, 0, 'v3 API-First plugin must never scrape or mutate host shell DOM');

    // 2. Open Settings Page via real Extenra kernel -> renders NativeMcpPanel inside ShadowRoot with Safe Style element
    await evalMain(`window.__EXTENRA_TEST__.kernel.openSettingsPage(window.__EXTENRA_TEST__.pluginId, ${JSON.stringify(V3_IDS.SETTINGS_PAGE)}, window.__EXTENRA_TEST__.hostToken)`);
    assert.equal(
      await waitUntil(() =>
        evalMain(`(() => {
          const dlg = document.querySelector('dialog[data-addon-host-v3-overlay="modal"]');
          const sr = dlg?.firstElementChild?.shadowRoot;
          return Boolean(
            dlg?.open &&
            sr?.querySelector('style') &&
            sr?.querySelector('[data-testid="global-server-settingsSrv"]')
          );
        })()`)
      ),
      true
    );

    // 3. Real Extenra v3.3.5 host header [한국어|EN] switcher replaces duplicate inner switcher, rejects untrusted clicks, and persists EN/KO to ctx.storage
    const switchCheck = await evalMain(`(() => {
      const sr = document.querySelector('dialog[data-addon-host-v3-overlay="modal"]').firstElementChild.shadowRoot;
      const hostKoBtn = sr.querySelector('[data-addon-host-lang="ko"]');
      const rect = hostKoBtn ? hostKoBtn.getBoundingClientRect() : null;
      return {
        hasHostLangSwitch: Boolean(hostKoBtn),
        hasDuplicateInnerLangSwitch: Boolean(sr.querySelector('[data-testid="lang-switch"]')),
        initialHeaderTitle: sr.querySelector('.ag-ui-title')?.textContent?.trim(),
        x: rect ? rect.left + rect.width / 2 : 0,
        y: rect ? rect.top + rect.height / 2 : 0,
      };
    })()`);
    assert.equal(switchCheck.hasHostLangSwitch, true, 'Settings Page must expose real Extenra host header locale switch');
    assert.equal(switchCheck.hasDuplicateInnerLangSwitch, false, 'Inner duplicate language switcher must be omitted');
    assert.equal(switchCheck.initialHeaderTitle, 'MCP Manager');

    // Untrusted synthetic click must be rejected by real Extenra kernel
    await evalMain(`document.querySelector('dialog[data-addon-host-v3-overlay="modal"]').firstElementChild.shadowRoot.querySelector('[data-addon-host-lang="ko"]').click()`);
    assert.equal(await evalMain(`window.__EXTENRA_TEST__.kernel.getHostLocale()`), 'en');
    assert.equal(await evalMain(`window.__EXTENRA_TEST__.ctx.storage.get('lang')`), undefined);

    // Real trusted mouse click via CDP switches host locale -> persists to ctx.storage & updates header + panel live
    // Re-read fresh button coordinates after layout settles so vertically centered <dialog> reflow cannot shift hit target.
    const koClickPt = await evalMain(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const sr = document.querySelector('dialog[data-addon-host-v3-overlay="modal"]').firstElementChild.shadowRoot;
      const btn = sr.querySelector('[data-addon-host-lang="ko"]');
      btn?.scrollIntoView({ block: 'center', inline: 'center' });
      const rect = btn.getBoundingClientRect();
      resolve({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, w: rect.width, h: rect.height });
    })))`);
    assert.ok(koClickPt.w > 0 && koClickPt.h > 0, 'Host header locale button must have non-zero layout box');
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: koClickPt.x, y: koClickPt.y });
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: koClickPt.x, y: koClickPt.y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: koClickPt.x, y: koClickPt.y, button: 'left', clickCount: 1 });
    assert.equal(
      await waitUntil(() => evalMain(`window.__EXTENRA_TEST__.kernel.getHostLocale() === 'ko'`)),
      true,
      'Trusted click on real Extenra host header locale switch must update central host locale'
    );
    assert.equal(
      await waitUntil(() => evalMain(`window.__EXTENRA_TEST__.ctx.storage.get('lang').then((v) => v === 'ko')`)),
      true,
      'Central locale switch must persist "ko" into ctx.storage'
    );
    const koState = await evalMain(`(async () => {
      const sr = document.querySelector('dialog[data-addon-host-v3-overlay="modal"]').firstElementChild.shadowRoot;
      return {
        headerTitle: sr.querySelector('.ag-ui-title')?.textContent?.trim(),
        panelTitle: sr.querySelector('.mcp-title')?.textContent?.trim(),
        storedLang: await window.__EXTENRA_TEST__.ctx.storage.get('lang'),
      };
    })()`);
    assert.equal(koState.headerTitle, 'MCP 매니저');
    assert.equal(koState.panelTitle, 'MCP 매니저');
    assert.equal(koState.storedLang, 'ko');

    // Switch back to EN via real CDP trusted click and confirm ctx.storage updates to 'en'
    const enBtnPos = await evalMain(`(() => {
      const sr = document.querySelector('dialog[data-addon-host-v3-overlay="modal"]').firstElementChild.shadowRoot;
      const btn = sr.querySelector('[data-addon-host-lang="en"]');
      const rect = btn.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: enBtnPos.x, y: enBtnPos.y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: enBtnPos.x, y: enBtnPos.y, button: 'left', clickCount: 1 });
    assert.equal(
      await waitUntil(() => evalMain(`window.__EXTENRA_TEST__.ctx.storage.get('lang').then((v) => v === 'en')`)),
      true,
      'Switching back to EN must persist "en" into ctx.storage'
    );

    // 4. Clean disposal via real Extenra kernel tears down overlays, section actions, settings page, and commands
    const afterDispose = await evalMain(`(() => {
      const { kernel, pluginId, hostToken } = window.__EXTENRA_TEST__;
      const kernelErrors = kernel.getErrors().length;
      const disposed = kernel.disposePlugin(pluginId, hostToken);
      return {
        kernelErrors,
        disposed,
        overlays: document.querySelectorAll('[data-addon-host-owner="antigravity-mcp-manager"]').length,
        statusItems: kernel.listStatusItems().length,
        sectionActions: kernel.listSectionActions().length,
        settingsPages: kernel.listSettingsPages().length,
      };
    })()`);
    assert.deepEqual(afterDispose, {
      kernelErrors: 0,
      disposed: true,
      overlays: 0,
      statusItems: 0,
      sectionActions: 0,
      settingsPages: 0,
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
