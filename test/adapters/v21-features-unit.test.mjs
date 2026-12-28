import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPureCjsModule } from '../helpers/isolated-runner.mjs';

import { RENDERER_BUNDLE_DIR } from '../../scripts/build-renderer.mjs';
import { startDesktopMcpServer } from '../../src/adapters/antigravity/desktop-server.mjs';
import { NATIVE_PANEL_I18N } from '../../src/adapters/antigravity/renderer/native-mcp-panel.mjs';
import { SHELL_I18N, V3_IDS } from '../../src/adapters/antigravity/renderer/mcp-v3-shell.mjs';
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

veridgerKind('INT');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const APP_JS_PATH = path.join(ROOT_DIR, 'src', 'ui', 'app.js');
const MANIFEST_PATH = path.join(ROOT_DIR, 'addon-manifest.json');

function httpRequest({ port, method = 'GET', reqPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

test('NMCP-TC-023 (Unit): desktop-server.mjs enforces security guards, error codes, and full CRUD lifecycle', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0014', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-desktop-srv-unit-'));
  const cfgDir = path.join(tmpDir, '.gemini', 'config');
  fs.mkdirSync(cfgDir, { recursive: true });
  const srv = await startDesktopMcpServer({ homeDir: tmpDir });

  try {
    // 1. Loopback & 256-bit random hex token contract
    assert.ok(Number.isInteger(srv.port) && srv.port > 0);
    assert.match(srv.token, /^[0-9a-f]{64}$/);
    assert.equal(srv.url, `http://127.0.0.1:${srv.port}/#token=${srv.token}`);

    // Malformed request URL must return 400 Bad Request without crashing server
    const malformedRes = await httpRequest({ port: srv.port, method: 'GET', reqPath: 'http://[' });
    assert.equal(malformedRes.status, 400);

    // 2. Static assets & minimal preload.js
    const indexRes = await httpRequest({ port: srv.port, method: 'GET', reqPath: '/' });
    assert.equal(indexRes.status, 200);
    assert.match(indexRes.headers['content-type'], /text\/html/);
    assert.ok(indexRes.headers['content-security-policy']);

    const preloadRes = await httpRequest({ port: srv.port, method: 'GET', reqPath: '/preload.js' });
    assert.equal(preloadRes.status, 200);
    assert.match(preloadRes.headers['content-type'], /application\/javascript/);
    assert.equal(preloadRes.text.includes('getWorkspaceUris'), true);

    // 3. Error codes: 404, 405, 401 (missing/wrong token), 403 (cross-site/origin), 400 (bad JSON)
    const notFound = await httpRequest({ port: srv.port, method: 'GET', reqPath: '/does-not-exist' });
    assert.equal(notFound.status, 404);

    const methodNotAllowed = await httpRequest({ port: srv.port, method: 'GET', reqPath: '/api/snapshot' });
    assert.equal(methodNotAllowed.status, 405);

    const noToken = await httpRequest({ port: srv.port, method: 'POST', reqPath: '/api/snapshot', body: '{}' });
    assert.equal(noToken.status, 401);

    const wrongToken = await httpRequest({
      port: srv.port,
      method: 'POST',
      reqPath: '/api/snapshot',
      headers: { 'x-sidecar-token': '0'.repeat(64) },
      body: '{}',
    });
    assert.equal(wrongToken.status, 401);

    const crossSite = await httpRequest({
      port: srv.port,
      method: 'POST',
      reqPath: '/api/snapshot',
      headers: { 'x-sidecar-token': srv.token, 'sec-fetch-site': 'cross-site' },
      body: '{}',
    });
    assert.equal(crossSite.status, 403);

    const evilOrigin = await httpRequest({
      port: srv.port,
      method: 'POST',
      reqPath: '/api/snapshot',
      headers: { 'x-sidecar-token': srv.token, origin: 'https://evil.example' },
      body: '{}',
    });
    assert.equal(evilOrigin.status, 403);

    const badJson = await httpRequest({
      port: srv.port,
      method: 'POST',
      reqPath: '/api/snapshot',
      headers: { 'x-sidecar-token': srv.token, 'content-type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);

    // 4. Full CRUD round-trip via desktop-server.mjs
    const postApi = async (reqPath, payload) => {
      const res = await httpRequest({
        port: srv.port,
        method: 'POST',
        reqPath,
        headers: {
          'x-sidecar-token': srv.token,
          'content-type': 'application/json',
          origin: `http://127.0.0.1:${srv.port}`,
          'sec-fetch-site': 'same-origin',
        },
        body: JSON.stringify(payload),
      });
      return { status: res.status, json: JSON.parse(res.text) };
    };

    const snap0 = await postApi('/api/snapshot', { workspaceUris: [] });
    assert.equal(snap0.status, 200);
    assert.equal(snap0.json.ok, true);
    assert.equal(snap0.json.globalConfig.servers.length, 0);

    const created = await postApi('/api/upsert', {
      name: 'demoHttp',
      spec: { url: 'https://demo.example/mcp' },
      expectedSha256: snap0.json.globalConfig.sha256,
    });
    assert.equal(created.status, 200);
    assert.equal(created.json.ok, true);
    const snap1 = await postApi('/api/snapshot', { workspaceUris: [] });
    assert.equal(snap1.json.globalConfig.servers.length, 1);
    assert.equal(snap1.json.globalConfig.servers[0].name, 'demoHttp');
    assert.equal(snap1.json.globalConfig.servers[0].disabled, false);

    const disabled = await postApi('/api/toggle-disabled', {
      name: 'demoHttp',
      disabled: true,
      expectedSha256: snap1.json.globalConfig.sha256,
    });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.json.ok, true);
    const snap2 = await postApi('/api/snapshot', { workspaceUris: [] });
    assert.equal(snap2.json.globalConfig.servers[0].disabled, true);

    const updated = await postApi('/api/upsert', {
      name: 'demoHttp',
      originalName: 'demoHttp',
      spec: { url: 'https://updated.example/mcp', disabled: false },
      expectedSha256: snap2.json.globalConfig.sha256,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.ok, true);
    const snap3 = await postApi('/api/snapshot', { workspaceUris: [] });
    assert.equal(snap3.json.globalConfig.servers[0].spec.url, 'https://updated.example/mcp');
    assert.equal(snap3.json.globalConfig.servers[0].disabled, false);

    const deleted = await postApi('/api/delete', {
      name: 'demoHttp',
      expectedSha256: snap3.json.globalConfig.sha256,
    });
    assert.equal(deleted.status, 200);
    assert.equal(deleted.json.ok, true);
    const snap4 = await postApi('/api/snapshot', { workspaceUris: [] });
    assert.equal(snap4.json.globalConfig.servers.length, 0);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}));

function assertI18nDictionaryParity(dict, label, { minKeys, formatterArgMap = {} }) {
  const enKeys = Object.keys(dict.en).sort();
  const koKeys = Object.keys(dict.ko).sort();
  assert.deepEqual(koKeys, enKeys, `${label}: ko and en must have identical key sets`);
  assert.ok(enKeys.length >= minKeys, `${label}: expected >=${minKeys} keys, got ${enKeys.length}`);

  for (const key of enKeys) {
    const enVal = dict.en[key];
    const koVal = dict.ko[key];
    assert.equal(typeof koVal, typeof enVal, `${label}: type mismatch for key "${key}"`);
    if (typeof enVal === 'string') {
      assert.ok(enVal.trim().length > 0, `${label}: empty EN string for "${key}"`);
      assert.ok(koVal.trim().length > 0, `${label}: empty KO string for "${key}"`);
    } else if (typeof enVal === 'function') {
      const sampleInvocations = formatterArgMap[key] || [['sample', true]];
      for (const args of sampleInvocations) {
        const enOut = enVal(...args);
        const koOut = koVal(...args);
        assert.equal(typeof enOut, 'string', `${label}: EN formatter "${key}" must return string`);
        assert.equal(typeof koOut, 'string', `${label}: KO formatter "${key}" must return string`);
        assert.ok(enOut.trim().length > 0, `${label}: EN formatter "${key}" returned empty string`);
        assert.ok(koOut.trim().length > 0, `${label}: KO formatter "${key}" returned empty string`);
        assert.equal(/\b(?:undefined|NaN)\b/.test(enOut), false, `${label}: EN formatter "${key}" leaked undefined/NaN: ${enOut}`);
        assert.equal(/\b(?:undefined|NaN)\b/.test(koOut), false, `${label}: KO formatter "${key}" leaked undefined/NaN: ${koOut}`);
      }
    } else {
      assert.fail(`${label}: unexpected value type "${typeof enVal}" for key "${key}"`);
    }
  }
}

test('NMCP-TC-025 (Unit): Shipped v3 I18N dictionaries (NATIVE_PANEL_I18N + SHELL_I18N) and standalone app.js I18N have 100% EN/KO key parity, matching value types, and valid formatter outputs', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0015', () => {
  // 1. Shipped v3 NativeMcpPanel dictionary (80+ keys)
  assertI18nDictionaryParity(NATIVE_PANEL_I18N, 'NATIVE_PANEL_I18N', {
    minKeys: 80,
    formatterArgMap: {
      reloadedConfigNotice: [[0], [1], [3]],
      reloadedAndHostRefreshedNotice: [[0], [1], [3]],
      reloadedHostRefreshFailedNotice: [[1, 'ERR_HOST_REFRESH_TIMEOUT'], [2, '']],
      reloadedDraftNotice: [[0], [1], [2]],
      savedHostRefreshFailedNotice: [['ERR_HOST_REFRESH_LS_UNAVAILABLE'], ['']],
      hostRefreshFailedNotice: [['ERR_HOST_REFRESH_HTTP_500'], ['']],
      refreshServerTitle: [['veridger']],
      serverRefreshedNotice: [['veridger', 0], ['veridger', 1], ['veridger', 37]],
      serverRefreshedAuthRequiredNotice: [['veridger']],
      serverRefreshedErrorNotice: [['veridger', 'HTTP 502'], ['veridger', '']],
      serverRefreshingLoadingNotice: [['veridger']],
      serverRefreshStillLoadingNotice: [['veridger']],
      serverRefreshFailedNotice: [['veridger', 'ERR_HOST_REFRESH_TIMEOUT'], ['veridger', '']],
      confirmStdioTitle: [['local-tool'], ['']],
      brokenJsonTitle: [[' (line 3, col 7)'], ['']],
      addKvItem: [['HTTP Header'], ['Environment Variable']],
      editServerTitle: [['demoSrv']],
      legacyDetected: [[1], [4]],
      importNamed: [['oldSrv']],
      globalServersTitle: [[0], [5]],
      pluginServersTitle: [[0], [2]],
      toolsSuffix: [[0], [7]],
      pluginBadge: [['PlugOne', false], ['PlugTwo', true]],
      collidesWithGlobal: [['ledger']],
      oauthFlowTitle: [['test_server_mcp'], ['']],
      oauthBrowserOpenedNotice: [['test_server_mcp']],
      oauthCompletedNotice: [['test_server_mcp']],
      oauthPollTimeoutNotice: [['test_server_mcp']],
      oauthStartFailed: [['test_server_mcp', 'ERR_OAUTH_INVALID_URL'], ['test_server_mcp', '']],
      oauthCompleteFailed: [['test_server_mcp', 'ERR_OAUTH_COMPLETE_FAILED'], ['test_server_mcp', '']],
      oauthDisconnectConfirmTitle: [['prod_server_mcp'], ['']],
      oauthDisconnectConfirmMessage: [['prod_server_mcp']],
      oauthDisconnectedNotice: [['prod_server_mcp']],
      oauthDisconnectFailed: [['prod_server_mcp', 'ERR_OAUTH_DISCONNECT_FAILED'], ['prod_server_mcp', '']],
    },
  });
  assert.equal(NATIVE_PANEL_I18N.en.reloadedConfigNotice(1).includes('1 global server)'), true);
  assert.equal(NATIVE_PANEL_I18N.en.reloadedConfigNotice(2).includes('2 global servers)'), true);
  assert.equal(NATIVE_PANEL_I18N.ko.reloadedConfigNotice(2).includes('2개'), true);
  assert.equal(NATIVE_PANEL_I18N.ko.pluginBadge('PlugTwo', true).includes('비활성화됨'), true);

  // 2. Shipped v3 McpV3Shell dictionary (27 keys)
  assertI18nDictionaryParity(SHELL_I18N, 'SHELL_I18N', {
    minKeys: 25,
    formatterArgMap: {
      statusTooltip: [
        ['host-bridge', 2],
        ['remote-bridge-disconnected', 0],
        ['remote-draft', 1],
      ],
      summaryLine: [[3, 2, 1], [0, 0, 0]],
      reloadedToast: [[0], [1], [4]],
      reloadedAndHostRefreshedToast: [[0], [1], [4]],
      reloadedHostRefreshFailedToast: [[0], [1], [4]],
      toggledToast: [['ledger', true], ['ledger', false]],
      toggledPendingHostRefreshToast: [['ledger', true], ['ledger', false]],
      toggledHostRefreshFailedToast: [['ledger', true], ['ledger', false]],
      oauthBrowserOpenedToast: [['test_server_mcp']],
      oauthNeedsManualToast: [['test_server_mcp']],
      oauthStartFailedToast: [['test_server_mcp']],
      serverRefreshedToast: [['veridger', 0], ['veridger', 1], ['veridger', 37]],
      serverRefreshedAuthRequiredToast: [['veridger']],
      serverRefreshedErrorToast: [['veridger']],
      serverRefreshingLoadingToast: [['veridger']],
      serverRefreshStillLoadingToast: [['veridger']],
      serverRefreshFailedToast: [['veridger']],
    },
  });
  assert.equal(SHELL_I18N.en.statusTooltip('remote-bridge-disconnected', 0).includes('Disconnected'), true);
  assert.equal(SHELL_I18N.ko.statusTooltip('remote-bridge-disconnected', 0).includes('미연결'), true);
  assert.equal(SHELL_I18N.ko.toggledToast('ledger', true).includes('비활성화'), true);
  assert.equal(SHELL_I18N.ko.toggledToast('ledger', false).includes('활성화'), true);

  // 3. Verify modular bundle/renderer/** actually ships both v3 dictionaries
  const panelI18nBundleSrc = fs.readFileSync(path.join(RENDERER_BUNDLE_DIR, 'renderer', 'native-panel-i18n.js'), 'utf8');
  const shellBundleSrc = fs.readFileSync(path.join(RENDERER_BUNDLE_DIR, 'renderer', 'mcp-v3-shell.js'), 'utf8');
  assert.equal(panelI18nBundleSrc.includes('const NATIVE_PANEL_I18N = Object.freeze('), true);
  assert.equal(shellBundleSrc.includes('const SHELL_I18N = Object.freeze('), true);

  // 4. Standalone src/ui/app.js dictionary parity
  const src = fs.readFileSync(APP_JS_PATH, 'utf8');
  const startIdx = src.indexOf('const I18N = {');
  assert.ok(startIdx > 0, 'I18N dictionary must exist in app.js');
  const endMarker = '\n  function resolveInitialLang()';
  const endIdx = src.indexOf(endMarker, startIdx);
  assert.ok(endIdx > startIdx, 'resolveInitialLang must follow I18N in app.js');

  const dictCode = `${src.slice(startIdx, endIdx)}\nmodule.exports = I18N;`;
  const I18N = loadPureCjsModule(dictCode);
  assertI18nDictionaryParity(I18N, 'src/ui/app.js I18N', { minKeys: 60 });
}));

test('NMCP-TC-026 (Real Chromium + Real Extenra Kernel CDP): AddonContextV3 switches EN/KO live via real Extenra host header, persists to ctx.storage without page reload, and renders Korean interactive UI panels cleanly', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0016', async (t) => {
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
