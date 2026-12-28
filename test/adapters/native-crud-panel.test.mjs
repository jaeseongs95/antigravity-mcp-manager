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
import { veridgerCase, veridgerKind } from '../helpers/veridger-adapter.mjs';

veridgerKind('E2E');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'addon-manifest.json');

test('NMCP-TC-032 (Real Chromium + Real Extenra v6.1.0 Kernel TestHarnessV1 CDP E2E): Desktop AddonContextV3 Settings Page & Full Modal run full CRUD (CRLF CAS, masked secret preservation, Stdio confirm gate, toggle, delete, plugin clone, Raw JSON CAS conflict recovery, Smart Paste, Esc editor close) via ctx.configBridge', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-E2E-0002', async (t) => {
  const kernelBundlePath = requireExtenraKernelOrSkip(t, ROOT_DIR);
  if (!kernelBundlePath) return;
  const testHarnessPath = requireExtenraTestHarnessOrSkip(t, ROOT_DIR);
  if (!testHarnessPath) return;
  const browserBin = requireChromiumOrSkip(t);
  if (!browserBin) return;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-v3-crud-'));
  const profileDir = path.join(tmpDir, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });

  const kernelBundleSrc = fs.readFileSync(kernelBundlePath, 'utf8');
  const testHarnessSrc = fs.readFileSync(testHarnessPath, 'utf8');
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const kernelBootScript = buildExtenraKernelBootScript(manifest, {
    surface: 'desktop',
    locale: 'ko-KR',
    hasConfigBridge: true,
    hasRemoteHostBridge: false,
  });
  const rendererBootScript = buildModularRendererBrowserScript(ROOT_DIR, { mode: 'kernel' });

  const bridgeSetupScript = `(function(){
    const enc = new TextEncoder();
    async function sha256(text) {
      const buf = await crypto.subtle.digest('SHA-256', enc.encode(String(text || '')));
      return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    let globalRaw = '{\\r\\n    "mcpServers": {\\r\\n        "ledger": {\\r\\n            "url": "https://ledger.example/mcp",\\r\\n            "headers": {\\r\\n                "Authorization": "Bearer super-secret-token-123"\\r\\n            }\\r\\n        }\\r\\n    }\\r\\n}';
    const pluginRaw = JSON.stringify({ mcpServers: { sennard: { url: 'https://sennard.example/mcp' } } }, null, 2) + '\\n';

    window.__TEST_V3_CONFIG_BRIDGE__ = {
      async read(scopeId) {
        if (window.__TEST_THROW_NEXT__) {
          window.__TEST_THROW_NEXT__ = false;
          throw new Error('ERR_CONFIG_READ_FAILED');
        }
        if (scopeId === 'antigravity:mcp-config') {
          const hash = await sha256(globalRaw);
          try {
            const parsed = JSON.parse(globalRaw);
            return Object.freeze({ ok: true, scopeId, kind: 'file', status: 'ok', data: parsed, rawText: null, sha256: hash, reason: null });
          } catch {
            return Object.freeze({ ok: true, scopeId, kind: 'file', status: 'corrupt', data: null, rawText: globalRaw, sha256: hash, reason: 'ERR_CONFIG_INVALID_JSON' });
          }
        }
        if (scopeId === 'antigravity:plugin-mcp-configs') {
          return Object.freeze({
            ok: true,
            scopeId,
            kind: 'plugin-files',
            status: 'ok',
            items: Object.freeze([
              Object.freeze({ pluginId: 'sennard', status: 'ok', data: JSON.parse(pluginRaw), rawText: null, sha256: await sha256(pluginRaw), reason: null })
            ]),
          });
        }
        if (scopeId === 'antigravity:mcp-config-legacy') {
          return Object.freeze({ ok: true, scopeId, kind: 'file', status: 'missing', data: null, rawText: null, sha256: null, reason: null });
        }
        throw new Error('ERR_CONFIG_SCOPE_NOT_DECLARED:' + scopeId);
      },
      async write(scopeId, nextDataOrRawJson, opts) {
        const actualSha256 = await sha256(globalRaw);
        if ((opts?.expectedSha256 ?? null) !== actualSha256) {
          return Object.freeze({ ok: false, reason: 'ERR_CONFIG_CAS_CONFLICT', currentSha256: actualSha256 });
        }
        globalRaw = typeof nextDataOrRawJson === 'string' ? nextDataOrRawJson : JSON.stringify(nextDataOrRawJson, null, 2) + '\\n';
        return Object.freeze({ ok: true, reason: null, backupFileName: 'mcp_config.backup.json', currentSha256: await sha256(globalRaw) });
      }
    };
    window.__TEST_BRIDGE_CTRL__ = {
      getRaw: () => globalRaw,
      setRawExternally: (next) => { globalRaw = next; }
    };
  })();`;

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
    res.end(`<!doctype html><html><body style="margin:0;height:100vh;background:#0d0e11;color:#e5e7eb;font-family:sans-serif;">
      <script>${bridgeSetupScript}</script>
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
    await cdp('Page.navigate', { url: `http://127.0.0.1:${parentPort}/` });
    assert.equal(
      await waitUntil(
        () =>
          evalMain(
            `Boolean(window.__EXTENRA_TEST__?.harness?.getSettingsPages({ pluginId: window.__EXTENRA_TEST__.pluginId }).length > 0)`
          ),
        8000,
        30
      ),
      true
    );

    // 1. Open unified Settings Page via public TestHarnessV1 -> mounts NativeMcpPanel in Korean (host locale ko-KR)
    await evalMain(`window.__EXTENRA_TEST__.harness.openSettingsPage(window.__EXTENRA_TEST__.pluginId, ${JSON.stringify(V3_IDS.SETTINGS_PAGE)})`);
    assert.equal(
      await waitUntil(
        () =>
          evalMain(`(() => {
            const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
            return Boolean(
              canvas?.querySelector('[data-agy-mcp-native-panel="true"][data-agy-mcp-mode="host-bridge"]') &&
              canvas?.querySelector('[data-testid="global-server-ledger"]') &&
              canvas?.querySelector('[data-testid="plugin-server-global-sennard-sennard"]')
            );
          })()`),
        5000,
        30
      ),
      true,
      'Settings page must render NativeMcpPanel with Global + Plugin servers'
    );

    const initMeta = await evalMain(`(() => {
      const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
      return {
        lang: canvas.querySelector('[data-agy-mcp-native-panel="true"]').getAttribute('data-agy-mcp-lang'),
        title: canvas.querySelector('.mcp-title')?.textContent?.trim(),
        badge: canvas.querySelector('[data-testid="bridge-status-badge"]')?.textContent?.trim(),
      };
    })()`);
    assert.equal(initMeta.lang, 'ko');
    assert.equal(initMeta.title, 'MCP 매니저');
    assert.equal(initMeta.badge, '호스트 브리지 연결됨');

    // 2. Edit 'ledger' on CRLF file preserving masked Authorization header
    await evalMain(`(() => {
      const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
      canvas.querySelector('[data-testid="btn-edit-ledger"]').click();
      const urlInput = canvas.querySelector('[data-testid="input-http-url"]');
      urlInput.value = 'https://ledger-v4.example/mcp';
      urlInput.dispatchEvent(new Event('input', { bubbles: true }));
      canvas.querySelector('[data-testid="btn-save-server"]').click();
    })()`);
    assert.equal(
      await waitUntil(() =>
        evalMain(`(() => {
          const raw = JSON.parse(window.__TEST_BRIDGE_CTRL__.getRaw());
          return raw.mcpServers.ledger?.url === 'https://ledger-v4.example/mcp' &&
                 raw.mcpServers.ledger?.headers?.Authorization === 'Bearer super-secret-token-123';
        })()`)
      ),
      true
    );

    // 3. Add Stdio server -> confirmation gate -> confirm -> toggle -> delete
    await evalMain(`(() => {
      const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
      canvas.querySelector('[data-testid="btn-add-server"]').click();
      const nameInput = canvas.querySelector('[data-testid="input-server-name"]');
      nameInput.value = 'local-tools';
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      const sel = canvas.querySelector('[data-testid="select-transport"]');
      sel.value = 'stdio';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const cmdInput = canvas.querySelector('[data-testid="input-stdio-command"]');
      cmdInput.value = 'npx';
      cmdInput.dispatchEvent(new Event('input', { bubbles: true }));
      canvas.querySelector('[data-testid="btn-save-server"]').click();
    })()`);
    assert.equal(
      await waitUntil(() => evalMain(`Boolean(window.__EXTENRA_TEST__.lastCanvasEl?.querySelector('[data-testid="stdio-confirm-panel"]'))`)),
      true
    );
    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-confirm-stdio"]').click()`);
    assert.equal(
      await waitUntil(() => evalMain(`Boolean(window.__EXTENRA_TEST__.lastCanvasEl?.querySelector('[data-testid="global-server-local-tools"]'))`)),
      true
    );
    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-toggle-local-tools"]').click()`);
    assert.equal(await waitUntil(() => evalMain(`JSON.parse(window.__TEST_BRIDGE_CTRL__.getRaw()).mcpServers['local-tools']?.disabled === true`)), true);
    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-delete-local-tools"]').click()`);
    assert.equal(
      await waitUntil(() =>
        evalMain(`window.__EXTENRA_TEST__.harness.getDialogs({ pluginId: window.__EXTENRA_TEST__.pluginId }).length > 0`)
      ),
      true,
      'Delete action must open a real Extenra danger confirmation dialog'
    );
    // Danger dialog focuses Cancel first to prevent accidental deletion; Tab moves to Confirm, Enter activates it
    await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
    await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await cdp('Input.dispatchKeyEvent', { type: 'char', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    assert.equal(await waitUntil(() => evalMain(`!JSON.parse(window.__TEST_BRIDGE_CTRL__.getRaw()).mcpServers['local-tools']`)), true);

    // 4. Plugin Clone to Global
    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-clone-global-sennard-sennard"]').click()`);
    assert.equal(await waitUntil(() => evalMain(`Boolean(JSON.parse(window.__TEST_BRIDGE_CTRL__.getRaw()).mcpServers['sennard-copy'])`)), true);

    // 5. Raw JSON CAS conflict & Reload Latest
    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="tab-raw"]').click()`);
    assert.equal(await waitUntil(() => evalMain(`Boolean(window.__EXTENRA_TEST__.lastCanvasEl?.querySelector('[data-testid="raw-json-textarea"]'))`)), true);
    await evalMain(`(() => {
      const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
      const ta = canvas.querySelector('[data-testid="raw-json-textarea"]');
      // Mark rawDraftDirty=true via real user input before external disk change to verify Reload Latest actually replaces dirty drafts
      ta.value = JSON.stringify({ mcpServers: { staleLocalEdit: { url: 'https://stale.example/mcp' } } }, null, 2) + '\\n';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      const external = JSON.parse(window.__TEST_BRIDGE_CTRL__.getRaw());
      external.mcpServers.externalSrv = { url: 'https://external.example/mcp' };
      window.__TEST_BRIDGE_CTRL__.setRawExternally(JSON.stringify(external, null, 2) + '\\n');
      canvas.querySelector('[data-testid="btn-save-raw"]').click();
    })()`);
    assert.equal(await waitUntil(() => evalMain(`Boolean(window.__EXTENRA_TEST__.lastCanvasEl?.querySelector('[data-testid="btn-reload-latest"]'))`)), true);
    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-reload-latest"]').click()`);
    assert.equal(
      await waitUntil(() =>
        evalMain(`(() => {
          const val = window.__EXTENRA_TEST__.lastCanvasEl?.querySelector('[data-testid="raw-json-textarea"]')?.value || '';
          return val.includes('externalSrv') && !val.includes('staleLocalEdit');
        })()`)
      ),
      true
    );

    // 6. Smart Paste + Esc closes editor only without dismissing Settings Page overlay
    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="tab-servers"]').click()`);
    await evalMain(`(() => {
      const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
      canvas.querySelector('[data-testid="btn-toggle-smart-paste"]').click();
      const ta = canvas.querySelector('[data-testid="smart-paste-input"]');
      ta.value = 'https://paste-demo.example/mcp';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      canvas.querySelector('[data-testid="btn-preview-paste"]').click();
      canvas.querySelector('[data-testid="btn-load-paste-entry"]').click();
    })()`);
    await evalMain(`(() => {
      const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
      canvas.querySelector('[data-testid="server-editor-card"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    })()`);
    const afterEsc = await evalMain(`(() => {
      const { harness, pluginId, lastCanvasEl } = window.__EXTENRA_TEST__;
      const openOverlays = harness.getOverlays({ pluginId }).filter((o) => o.open);
      return {
        settingsOpen: openOverlays.length > 0 && Boolean(lastCanvasEl && lastCanvasEl.isConnected),
        editorClosed: !lastCanvasEl?.querySelector('[data-testid="server-editor-card"]'),
      };
    })()`);
    assert.equal(afterEsc.settingsOpen, true);
    assert.equal(afterEsc.editorClosed, true);

    // 6B. Explicit Reload Config button click shows clear tooltip, info banner, and toast feedback
    const refreshMeta = await evalMain(`(() => {
      const canvas = window.__EXTENRA_TEST__.lastCanvasEl;
      const btn = canvas.querySelector('[data-testid="btn-refresh"]');
      btn.click();
      return { text: btn.textContent.trim(), title: btn.getAttribute('title') || '' };
    })()`);
    assert.equal(refreshMeta.text, '설정 다시 읽기');
    assert.ok(refreshMeta.title.includes('mcp_config.json'));
    assert.equal(
      await waitUntil(() =>
        evalMain(`Boolean(window.__EXTENRA_TEST__.lastCanvasEl?.querySelector('.mcp-banner-info')?.textContent?.includes('설정을 다시 불러오고 Antigravity MCP 서버 목록을 갱신했습니다'))`)
      ),
      true,
      'Clicking Reload Config button must show visible reload & host refresh confirmation banner'
    );

    // 7. Mid-session throw renders error banner without uncaught rejection
    await evalMain(`window.__TEST_THROW_NEXT__ = true;`);
    await evalMain(`window.__EXTENRA_TEST__.lastCanvasEl.querySelector('[data-testid="btn-refresh"]').click()`);
    assert.equal(
      await waitUntil(() => evalMain(`Boolean(window.__EXTENRA_TEST__.lastCanvasEl?.querySelector('.mcp-banner-error')?.textContent?.includes('ERR_CONFIG_READ_FAILED'))`)),
      true
    );
    assert.equal(exceptions.length, 0, `Expected zero uncaught browser exceptions, got: ${exceptions.join('; ')}`);

    await evalMain(`window.__EXTENRA_TEST__.harness.disposePlugin(window.__EXTENRA_TEST__.pluginId)`);
    assert.equal(
      await evalMain(`window.__EXTENRA_TEST__.harness.getMountedArtifactSummary(window.__EXTENRA_TEST__.pluginId).overlayCount`),
      0
    );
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
