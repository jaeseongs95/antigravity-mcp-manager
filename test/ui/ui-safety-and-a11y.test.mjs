import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { McpManagerService } from '../../src/core/manager-service.mjs';
import { createFsConfigStore } from '../../src/adapters/fs-config-store.mjs';
import { attachSidecarSecurityMiddleware, registerSidecarRoutes, SECURITY_HEADERS } from '../../src/adapters/sidecar/http-app.mjs';
import { buildNativePanelCss } from '../../src/adapters/antigravity/renderer/addon-styles.mjs';
import { getFreeTcpPort, requireChromiumOrSkip, waitUntil } from '../helpers/cdp-browser.mjs';
import { veridgerCase, veridgerKind } from '../helpers/veridger-adapter.mjs';

veridgerKind('UI');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(__dirname, '../../src/ui');

test('NMCP-TC-017: UI has ZERO unsafe DOM sinks and ZERO external CDN/font links', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0012', () => {
  const appJs = fs.readFileSync(path.join(UI_DIR, 'app.js'), 'utf8');
  const forbiddenSinks = [/\.innerHTML\s*=/, /\.outerHTML\s*=/, /insertAdjacentHTML\s*\(/, /document\.write\s*\(/, /\beval\s*\(/, /new\s+Function\s*\(/];
  for (const rx of forbiddenSinks) {
    assert.equal(rx.test(appJs), false, `Forbidden DOM sink matched: ${rx}`);
  }
  const html = fs.readFileSync(path.join(UI_DIR, 'index.html'), 'utf8');
  assert.equal(/https?:\/\//i.test(html), false, 'index.html must not reference external CDNs/fonts');
  assert.equal(html.includes('src="/preload.js"'), true);
  assert.equal(html.includes('href="/styles.css"'), true);
  assert.equal(html.includes('src="/app.js"'), true);
}));

test('NMCP-TC-018: styles.css binds Antigravity theme tokens in declarations, defines narrow 420px layout rules, and disables animations under prefers-reduced-motion', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0013', () => {
  const css = fs.readFileSync(path.join(UI_DIR, 'styles.css'), 'utf8');
  assert.equal(/@import\b|url\s*\(\s*['"]?https?:/i.test(css), false, 'styles.css must not load external stylesheets/URLs');
  assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length, 'styles.css braces must be balanced');

  // Verify standalone palette avoids raw host token collisions while supporting validated --agy-host-* overrides
  assert.match(css, /:[^{};]*var\(--agy-host-bg\b/);
  assert.match(css, /:[^{};]*var\(--agy-host-fg\b/);
  assert.match(css, /:[^{};]*var\(--agy-host-font\b/);
  assert.match(css, /--border-control:/);
  assert.match(css, /\.banner-info\s*\{/);

  // Verify @media (max-width: 420px) contains concrete responsive layout rules
  const narrowMatch = css.match(/@media\s*\(\s*max-width:\s*420px\s*\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(narrowMatch && narrowMatch[1].includes('{') && narrowMatch[1].includes(':'), '@media (max-width: 420px) must define responsive rules');

  // Verify @media (prefers-reduced-motion: reduce) actually disables/reduces animation or transition
  const motionMatch = css.match(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(motionMatch, '@media (prefers-reduced-motion: reduce) block must exist');
  assert.match(motionMatch[1], /(?:animation|transition)[^;]*(?:none|0\.01ms|0ms|0s)/i);
}));

test('NMCP-TC-019 & NMCP-TC-020 / NMCP-TC-020B (Real Headless Chromium/Edge CDP E2E): CSP, postMessage guard, password/scrub, Smart Paste & Editor Korean IME, serverUrl meta, Clone secret preservation, Raw Stdio 428, 409 Conflict & Malformed Recovery', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0014', async (t) => {
  const browserBin = requireChromiumOrSkip(t);
  if (!browserBin) return;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ui-cdp-'));
  const profileDir = path.join(tmpDir, 'browser-profile');
  fs.mkdirSync(profileDir, { recursive: true });
  const token = 'real-browser-cdp-token';

  const cfgDir = path.join(tmpDir, '.gemini', 'config');
  const pluginDir = path.join(cfgDir, 'plugins', 'demo');
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.writeFileSync(
    path.join(pluginDir, 'mcp_config.json'),
    JSON.stringify({
      mcpServers: {
        psrv: { url: 'https://p.example.com/mcp', headers: { Authorization: 'Bearer real-plugin-secret-xyz' }, disabledTools: ['x'] },
        cmdSrv: { command: 'node', args: ['global-cmd.js'], env: { SECRET: 'global-cmd-secret' } },
      },
    }),
    'utf8'
  );
  // Same-basename workspace plugin `demo` with distinct Stdio command/secret to test confirmPendingStdio pluginId preservation
  const wsDir = path.join(tmpDir, 'ws-project');
  const wsPluginDir = path.join(wsDir, '.agents', 'plugins', 'demo');
  fs.mkdirSync(wsPluginDir, { recursive: true });
  fs.writeFileSync(
    path.join(wsPluginDir, 'mcp_config.json'),
    JSON.stringify({
      mcpServers: {
        cmdSrv: { command: 'node', args: ['workspace-cmd.js'], env: { SECRET: 'workspace-cmd-secret' } },
      },
    }),
    'utf8'
  );
  const wsUri = pathToFileURL(wsDir).href;
  const configPath = path.join(cfgDir, 'mcp_config.json');
  fs.writeFileSync(
    configPath,
    JSON.stringify({ mcpServers: { legacyMeta: { serverUrl: 'https://legacy-meta.example/mcp' } } }, null, 2) + '\n',
    'utf8'
  );

  class Resp {
    constructor(body, opts = {}) {
      this.body = body;
      this.status = opts.status ?? 200;
      this.contentType = opts.contentType ?? 'application/json; charset=utf-8';
      this.headers = opts.headers ?? {};
    }
  }

  const routes = new Map();
  const fakeApp = {
    page(p, fn) { routes.set(`GET ${p}`, fn); },
    api(p, fn, m = 'POST') { routes.set(`${m.toUpperCase()} ${p}`, fn); },
  };
  const store = createFsConfigStore({
    globalConfigPath: configPath,
    pluginRoots: [path.join(cfgDir, 'plugins')],
    backupDir: path.join(cfgDir, '.mcp-manager-backups'),
  });
  const service = new McpManagerService({ configStore: store });
  registerSidecarRoutes({ app: fakeApp, ResponseClass: Resp, service, uiDir: UI_DIR });
  fakeApp.api(
    '/preload.js',
    () =>
      new Resp('window.sidecar = { getWorkspaceUris: async () => [] };', {
        status: 200,
        contentType: 'application/javascript; charset=utf-8',
        headers: { ...SECURITY_HEADERS },
      }),
    'GET'
  );

  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const key = `${req.method.toUpperCase()} ${pathname}`;
    const handler = routes.get(key);
    if (!handler) {
      res.writeHead(404, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
      res.end(JSON.stringify({ ok: false }));
      return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      if (res.headersSent) return;
      try {
        const body = Buffer.concat(chunks).toString('utf8');
        const data = body ? JSON.parse(body) : {};
        const out = await handler(data);
        if (res.headersSent) return;
        res.writeHead(out.status, { 'Content-Type': out.contentType, ...out.headers });
        res.end(out.body);
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
          res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
        }
      }
    });
  });
  attachSidecarSecurityMiddleware(server, { token });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const sidecarChild = null;

  const cdpPort = await getFreeTcpPort();
  const browser = spawn(
    browserBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore'] }
  );

  let ws = null;
  try {
    let wsUrl = null;
    await waitUntil(async () => {
      try {
        const listRes = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
        if (listRes.ok) {
          const targets = await listRes.json();
          const pageTarget = targets.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
          if (pageTarget) {
            wsUrl = pageTarget.webSocketDebuggerUrl;
            return true;
          }
        }
      } catch {
        // Retry until browser binds CDP port
      }
      return false;
    }, 20000, 100);
    assert.ok(wsUrl, 'Headless browser did not expose CDP WebSocket target');

    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    let seq = 0;
    const pending = new Map();
    const exceptions = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        exceptions.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
      }
    });

    const cdp = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });

    const evalJs = async (expression) => {
      const res = await cdp('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        throw new Error(`Browser eval exception: ${res.exceptionDetails.text}`);
      }
      return res.result?.value;
    };

    const waitForSelector = (selector, timeoutMs = 6000) =>
      waitUntil(() => evalJs(`Boolean(document.querySelector(${JSON.stringify(selector)}))`), timeoutMs, 40);

    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__cspViolations = [];
        window.__snapshotFetchCount = 0;
        window.__previewPasteFetchCount = 0;
        window.addEventListener('securitypolicyviolation', (e) => {
          window.__cspViolations.push({ directive: e.violatedDirective, blockedURI: e.blockedURI });
        });
        const origFetch = window.fetch.bind(window);
        window.fetch = (...args) => {
          const url = String(args[0]);
          if (url.includes('/api/snapshot')) window.__snapshotFetchCount += 1;
          if (url.includes('/api/preview-paste')) window.__previewPasteFetchCount += 1;
          return origFetch(...args);
        };
        // Provide workspace URI through window.sidecar.getWorkspaceUris so both real sidecar_sdk & CI test workspace plugins
        Object.defineProperty(window, 'sidecar', {
          configurable: true,
          get() { return this.__sidecarProxy; },
          set(val) {
            this.__sidecarProxy = {
              ...(val || {}),
              getWorkspaceUris: async () => [${JSON.stringify(wsUri)}],
            };
          },
        });
      `,
    });

    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/?token=${token}` });
    const cloneSelector = '[data-testid="btn-clone-global-demo-psrv"]';
    assert.equal(await waitForSelector(cloneSelector), true, 'Real Chromium should render Clone to Global button with scoped pluginId');

    // 1. Verify zero CSP violations, styles.css loaded, and serverUrl metadata rendered
    assert.equal(await evalJs('window.__cspViolations.length'), 0, 'Expected zero CSP violations in real Chromium');
    assert.ok((await evalJs('document.styleSheets.length')) >= 1, 'Expected styles.css stylesheet to load under strict CSP');
    const legacyMetaText = await evalJs(`document.querySelector('[data-testid="global-server-legacyMeta"] .server-meta')?.textContent || ''`);
    assert.equal(legacyMetaText, 'https://legacy-meta.example/mcp', 'serverUrl must be displayed in server card metadata');

    // 2. Verify postMessage ignores spoofed top-level window & file:// origin messages
    const countBeforeMsg = await evalJs('window.__snapshotFetchCount');
    await evalJs(`(() => {
      window.postMessage({ type: 'workspace-change', payload: { workspaceUris: ['file:///evil'] } }, '*');
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'file://',
        data: { type: 'workspace-change', payload: { workspaceUris: ['file:///evil2'] } },
      }));
      return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    })()`);
    assert.equal(await evalJs('window.__snapshotFetchCount'), countBeforeMsg, 'Spoofed top-level / file:// postMessage must be ignored');

    // 3. Smart Paste Korean IME (keyCode 229) Ctrl+Enter MUST NOT call /api/preview-paste; non-IME Ctrl+Enter MUST render paste-preview-entry
    await evalJs(`(() => {
      const ta = document.querySelector('[data-testid="smart-paste-input"]');
      ta.value = 'https://ime-test.example/mcp';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      const imeEvt = new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true });
      Object.defineProperty(imeEvt, 'keyCode', { value: 229 });
      ta.dispatchEvent(imeEvt);
      return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    })()`);
    assert.equal(await evalJs('window.__previewPasteFetchCount'), 0, 'Korean IME keyCode 229 Ctrl+Enter must not call /api/preview-paste');
    assert.equal(await evalJs(`Boolean(document.querySelector('[data-testid="paste-preview-entry"]'))`), false);

    // Positive non-IME Ctrl+Enter check: MUST call /api/preview-paste and render paste-preview-entry
    await evalJs(`(() => {
      const ta = document.querySelector('[data-testid="smart-paste-input"]');
      const realEvt = new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true });
      Object.defineProperty(realEvt, 'keyCode', { value: 13 });
      ta.dispatchEvent(realEvt);
    })()`);
    assert.equal(await waitForSelector('[data-testid="paste-preview-entry"]'), true, 'Non-IME Ctrl+Enter must render paste-preview-entry');
    assert.equal(await evalJs('window.__previewPasteFetchCount'), 1);

    // 4. Real click on Clone to Global preserves full plugin secret on disk (never '••••••••')
    await evalJs(`document.querySelector(${JSON.stringify(cloneSelector)}).click()`);
    assert.equal(
      await waitUntil(() => Boolean(JSON.parse(fs.readFileSync(configPath, 'utf8')).mcpServers?.['psrv-copy'])),
      true,
      'Clone to Global should persist psrv-copy on disk'
    );
    const afterClone = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    assert.equal(afterClone.mcpServers['psrv-copy'].headers.Authorization, 'Bearer real-plugin-secret-xyz');
    assert.deepEqual(afterClone.mcpServers['psrv-copy'].disabledTools, ['x']);
    assert.equal(await waitForSelector('[data-testid="global-server-psrv-copy"]'), true, 'UI must finish loadSnapshot after Clone before next mutation');

    // 4b. Same-basename global vs workspace Stdio clone 428 confirmation MUST preserve workspace pluginId
    const wsStdioCloneSelector = '[data-testid="btn-clone-workspace-0-demo-cmdSrv"]';
    assert.equal(await waitForSelector(wsStdioCloneSelector), true, 'Workspace plugin with same basename demo must render distinct clone button');
    await evalJs(`document.querySelector(${JSON.stringify(wsStdioCloneSelector)}).click()`);
    assert.equal(await waitForSelector('[data-testid="stdio-confirm-panel"]'), true, 'Workspace Stdio clone must pause for 428 confirmation');
    await evalJs(`document.querySelector('[data-testid="btn-confirm-stdio"]').click()`);
    assert.equal(
      await waitUntil(() => Boolean(JSON.parse(fs.readFileSync(configPath, 'utf8')).mcpServers?.['cmdSrv-copy'])),
      true,
      'Confirming workspace Stdio clone must write cmdSrv-copy to disk'
    );
    assert.equal(await waitForSelector('[data-testid="global-server-cmdSrv-copy"]'), true, 'UI must finish loadSnapshot after Stdio confirm');
    const afterWsStdioClone = JSON.parse(fs.readFileSync(configPath, 'utf8')).mcpServers['cmdSrv-copy'];
    assert.deepEqual(afterWsStdioClone.args, ['workspace-cmd.js'], 'Confirm & Save MUST clone workspace Stdio, NOT global Stdio');
    assert.equal(afterWsStdioClone.env.SECRET, 'workspace-cmd-secret');

    // 5. Editor secret input uses type="password", scrubs on Cancel, and Korean IME Escape bubbling is guarded
    await evalJs(`document.querySelector('#btn-add').click()`);
    assert.equal(await waitForSelector('[data-testid="server-editor-card"]'), true);
    const secretAndImeResult = await evalJs(`(() => {
      const addHeaderBtn = Array.from(document.querySelectorAll('[data-testid="server-editor-card"] button'))
        .find((b) => b.textContent.includes('Add HTTP Header'));
      addHeaderBtn.click();
      const secretInput = document.querySelector('[data-testid="server-editor-card"] input[data-secret-input="true"]');
      const isPassword = secretInput?.type === 'password';
      secretInput.value = 'temp-secret-draft';
      secretInput.dispatchEvent(new Event('input', { bubbles: true }));

      const inp = document.querySelector('[data-testid="server-editor-card"] input[type="text"]');
      inp.focus();
      const imeEvt = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      Object.defineProperty(imeEvt, 'keyCode', { value: 229 });
      inp.dispatchEvent(imeEvt);
      const stillOpenAfterIme = Boolean(document.querySelector('[data-testid="server-editor-card"]'));

      const realEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      Object.defineProperty(realEsc, 'keyCode', { value: 27 });
      inp.dispatchEvent(realEsc);
      const closedAfterEsc = !document.querySelector('[data-testid="server-editor-card"]');

      // Re-open editor to confirm previous secret draft was scrubbed
      document.querySelector('#btn-add').click();
      const remainingSecretInputs = document.querySelectorAll('[data-testid="server-editor-card"] input[data-secret-input="true"]').length;
      document.querySelector('[data-testid="server-editor-card"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
      return { isPassword, stillOpenAfterIme, closedAfterEsc, remainingSecretInputs };
    })()`);
    assert.equal(secretAndImeResult.isPassword, true, 'Secret input must default to type="password"');
    assert.equal(secretAndImeResult.stillOpenAfterIme, true, 'Korean IME keyCode 229 Escape bubbling from <input> must NOT close editor');
    assert.equal(secretAndImeResult.closedAfterEsc, true, 'Non-IME Escape bubbling from <input> MUST close editor');
    assert.equal(secretAndImeResult.remainingSecretInputs, 0, 'Closing editor must scrub draft secret rows');

    // 6. Real Raw JSON Stdio save triggers 428 confirmation gate, then confirm writes to disk
    await evalJs(`document.querySelector('#tab-raw').click()`);
    assert.equal(
      await waitUntil(() => evalJs(`Boolean(document.querySelector('[data-testid="raw-json-textarea"]')?.value.includes('cmdSrv-copy'))`)),
      true,
      'Raw JSON textarea should finish loading latest snapshot before editing'
    );
    await evalJs(`(() => {
      const ta = document.querySelector('[data-testid="raw-json-textarea"]');
      ta.value = JSON.stringify({ mcpServers: { browserCmd: { command: 'node', args: ['x.js'] } } }, null, 2);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-testid="btn-save-raw"]').click();
    })()`);
    assert.equal(await waitForSelector('[data-testid="stdio-confirm-panel"]'), true, 'Real Chromium Raw Stdio save must show confirmation panel');
    assert.equal(JSON.parse(fs.readFileSync(configPath, 'utf8')).mcpServers.browserCmd, undefined);

    await evalJs(`document.querySelector('[data-testid="btn-confirm-stdio"]').click()`);
    assert.equal(
      await waitUntil(() => JSON.parse(fs.readFileSync(configPath, 'utf8')).mcpServers?.browserCmd?.command === 'node'),
      true,
      'Confirming Raw JSON Stdio should write browserCmd to disk'
    );
    // Wait for post-save loadSnapshot(true) to finish rendering before mutating disk for 409 Conflict check
    assert.equal(
      await waitUntil(() => evalJs(`!document.querySelector('[data-testid="stdio-confirm-panel"]')`)),
      true,
      'UI must finish post-save loadSnapshot before external disk mutation'
    );

    // 7. External disk change triggers 409 Conflict banner in real Chromium AND preserves external disk state
    const externalDiskJson = JSON.stringify({ mcpServers: { ext: { url: 'https://ext.example/mcp' } } }) + '\n';
    fs.writeFileSync(configPath, externalDiskJson, 'utf8');
    await evalJs(`document.querySelector('[data-testid="btn-save-raw"]').click()`);
    assert.equal(await waitForSelector('[data-testid="status-banner"]'), true, 'Expected 409 Conflict status banner');
    const conflictBanner = await evalJs(`({
      text: document.querySelector('[data-testid="status-banner"]')?.textContent || '',
      hasReloadBtn: Array.from(document.querySelectorAll('[data-testid="status-banner"] button')).some((b) => /reload latest/i.test(b.textContent || '')),
    })`);
    assert.match(conflictBanner.text, /conflict|changed on disk/i, `409 Conflict banner must explain conflict, got: ${conflictBanner.text}`);
    assert.equal(conflictBanner.hasReloadBtn, true, '409 Conflict banner must render Reload Latest action');
    assert.equal(
      fs.readFileSync(configPath, 'utf8'),
      externalDiskJson,
      '409 Conflict must preserve external on-disk mcp_config.json without overwriting'
    );

    // 8. Malformed JSON on disk renders recovery banner + CAS backup restore restores prior valid backup content
    fs.writeFileSync(configPath, '{ broken-json', 'utf8');
    await evalJs(`document.querySelector('#btn-refresh').click()`);
    assert.equal(await waitForSelector('[data-testid="malformed-json-banner"]'), true);
    const malformedBannerText = await evalJs(`document.querySelector('[data-testid="malformed-json-banner"]')?.textContent || ''`);
    assert.match(malformedBannerText, /broken|malformed|cannot be parsed/i);
    await evalJs(`document.querySelector('[data-testid="btn-restore-backup"]').click()`);
    assert.equal(
      await waitUntil(() => evalJs(`!document.querySelector('[data-testid="malformed-json-banner"]')`)),
      true,
      'Restoring backup should clear malformed-json-banner'
    );
    const restoredOnDisk = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    assert.equal(
      restoredOnDisk.mcpServers?.['cmdSrv-copy']?.args?.[0],
      'workspace-cmd.js',
      'Backup restore must recover the last-good valid backup content on disk'
    );
    assert.equal(exceptions.length, 0, `Unexpected browser exceptions: ${exceptions.join('; ')}`);
    assert.equal(await evalJs('window.__cspViolations.length'), 0);

    // 7. Settings mode Smart Paste Hide and Editor Cancel scrub both pasteInputDraft and pastePreview
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/?token=${token}&hostMode=settings` });
    assert.equal(await waitForSelector('[data-testid="btn-toggle-smart-paste"]'), true, 'Settings mode should render Quick Paste toggle');
    await evalJs(`document.querySelector('[data-testid="btn-toggle-smart-paste"]').click()`);
    assert.equal(await waitForSelector('[data-testid="smart-paste-input"]'), true);
    await evalJs(`(() => {
      const ta = document.querySelector('[data-testid="smart-paste-input"]');
      ta.value = '{"mcpServers":{"hideSec":{"url":"https://hide.example/mcp","headers":{"Authorization":"Bearer SIDECAR_HIDE_SEC"}}}}';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-testid="btn-preview-paste"]').click();
    })()`);
    assert.equal(await waitForSelector('[data-testid="paste-preview-entry"]'), true);
    await evalJs(`(() => {
      const hideBtn = Array.from(document.querySelectorAll('section.card button')).find((b) => b.textContent === 'Hide');
      hideBtn.click();
    })()`);
    assert.equal(await waitForSelector('[data-testid="btn-toggle-smart-paste"]'), true);
    await evalJs(`document.querySelector('[data-testid="btn-toggle-smart-paste"]').click()`);
    assert.equal(await waitForSelector('[data-testid="smart-paste-input"]'), true);
    assert.equal(
      await evalJs(`document.querySelector('[data-testid="smart-paste-input"]').value`),
      '',
      'Sidecar UI Smart Paste Hide must scrub pasteInputDraft so secret draft is not restored on reopen'
    );
    assert.equal(
      await evalJs(`Boolean(document.querySelector('[data-testid="paste-preview-entry"]'))`),
      false,
      'Sidecar UI Smart Paste Hide must scrub pastePreview'
    );
    // Editor Cancel scrub must also clear pastePreview and pasteInputDraft
    await evalJs(`(() => {
      const ta = document.querySelector('[data-testid="smart-paste-input"]');
      ta.value = '{"mcpServers":{"cancelSec":{"url":"https://cancel.example/mcp","headers":{"Authorization":"Bearer SIDECAR_CANCEL_SEC"}}}}';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-testid="btn-preview-paste"]').click();
    })()`);
    assert.equal(await waitForSelector('[data-testid="paste-preview-entry"]'), true);
    await evalJs(`document.querySelector('#btn-add').click()`);
    assert.equal(await waitForSelector('[data-testid="server-editor-card"]'), true);
    await evalJs(`(() => {
      const cancelBtn = Array.from(document.querySelectorAll('[data-testid="server-editor-card"] button')).find((b) => b.textContent === 'Cancel');
      cancelBtn.click();
    })()`);
    assert.equal(await waitForSelector('[data-testid="smart-paste-input"]'), true);
    assert.equal(await evalJs(`document.querySelector('[data-testid="smart-paste-input"]').value`), '');
    assert.equal(await evalJs(`Boolean(document.querySelector('[data-testid="paste-preview-entry"]'))`), false);
    assert.equal(await evalJs('window.__cspViolations.length'), 0);
  } finally {
    if (ws) {
      try { ws.close(); } catch {}
    }
    const waitChildExit = (proc) =>
      new Promise((resolve) => {
        if (!proc || proc.exitCode !== null) return resolve();
        const t = setTimeout(resolve, 3000);
        proc.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
    try { browser.kill(); } catch {}
    if (sidecarChild) {
      try { sidecarChild.kill(); } catch {}
    }
    await Promise.all([waitChildExit(browser), waitChildExit(sidecarChild)]);
    if (server) {
      await new Promise((r) => server.close(r));
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // Ignore residual OS lock on temp browser profile during CI teardown
    }
  }
}));

test('NMCP-TC-020C (Real Clickjacking & Same-Origin Iframe CDP E2E): Cross-origin framing is blocked by CSP frame-ancestors while same-origin iframe loads without getWorkspaceUris hang and rejects untrusted postMessage', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UI-0015', async (t) => {
  const browserBin = requireChromiumOrSkip(t);
  if (!browserBin) return;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ui-iframe-cdp-'));
  const profileDir = path.join(tmpDir, 'browser-profile');
  fs.mkdirSync(profileDir, { recursive: true });
  const token = 'cross-origin-iframe-token';

  const cfgDir = path.join(tmpDir, '.gemini', 'config');
  fs.mkdirSync(cfgDir, { recursive: true });
  const configPath = path.join(cfgDir, 'mcp_config.json');
  fs.writeFileSync(
    configPath,
    JSON.stringify({ mcpServers: { iframeSrv: { url: 'https://iframe.example.com/mcp' } } }, null, 2) + '\n',
    'utf8'
  );

  class Resp {
    constructor(body, opts = {}) {
      this.body = body;
      this.status = opts.status ?? 200;
      this.contentType = opts.contentType ?? 'application/json; charset=utf-8';
      this.headers = opts.headers ?? {};
    }
  }
  const routes = new Map();
  const fakeApp = {
    page(p, fn) { routes.set(`GET ${p}`, fn); },
    api(p, fn, m = 'POST') { routes.set(`${m.toUpperCase()} ${p}`, fn); },
  };
  const store = createFsConfigStore({
    globalConfigPath: configPath,
    pluginRoots: [path.join(cfgDir, 'plugins')],
    backupDir: path.join(cfgDir, '.mcp-manager-backups'),
  });
  const service = new McpManagerService({ configStore: store });
  registerSidecarRoutes({ app: fakeApp, ResponseClass: Resp, service, uiDir: UI_DIR });
  // Simulate host preload.js behavior: getWorkspaceUris() never resolves until workspace-change arrives,
  // and onWorkspaceChange forwards unvalidated postMessage events!
  fakeApp.api(
    '/preload.js',
    () =>
      new Resp(
        `(() => {
          const cbs = [];
          let resolveInitial = null;
          const p = new Promise((r) => { resolveInitial = r; });
          window.addEventListener('message', (e) => {
            if (e.data && e.data.type === 'workspace-change' && Array.isArray(e.data.payload?.workspaceUris)) {
              if (resolveInitial) { resolveInitial(e.data.payload.workspaceUris); resolveInitial = null; }
              for (const cb of cbs) cb(e.data.payload.workspaceUris);
            }
          });
          window.sidecar = {
            getWorkspaceUris: () => p,
            onWorkspaceChange: (cb) => { cbs.push(cb); },
          };
        })();`,
        { status: 200, contentType: 'application/javascript; charset=utf-8', headers: { ...SECURITY_HEADERS } }
      ),
    'GET'
  );
  const sidecarServer = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (req.method === 'GET' && pathname === '/__test-same-origin-parent') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><html><body><iframe id="aux-pane" src="/?token=${token}"></iframe></body></html>`
      );
      return;
    }
    const handler = routes.get(`${req.method.toUpperCase()} ${pathname}`);
    if (!handler) {
      res.writeHead(404, { 'Content-Type': 'application/json', ...SECURITY_HEADERS });
      res.end(JSON.stringify({ ok: false }));
      return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      if (res.headersSent) return;
      const body = Buffer.concat(chunks).toString('utf8');
      const data = body ? JSON.parse(body) : {};
      const out = await handler(data);
      if (!res.headersSent) {
        res.writeHead(out.status, { 'Content-Type': out.contentType, ...out.headers });
        res.end(out.body);
      }
    });
  });
  attachSidecarSecurityMiddleware(sidecarServer, { token });
  await new Promise((r) => sidecarServer.listen(0, '127.0.0.1', r));
  const sidecarPort = sidecarServer.address().port;
  const sidecarChild = null;

  // Strictly cross-origin parent host (`http://localhost:<parentPort>`) embedding `http://127.0.0.1:<sidecarPort>`
  const parentServer = http.createServer((req, res) => {
    if (req.url === '/__test-native-contrast') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><html><head><style>${buildNativePanelCss()}</style></head><body style="background:#ffffff">` +
          `<div data-agy-mcp-native-panel="true" data-agy-mcp-theme="light">` +
          `<div class="mcp-banner mcp-banner-error">Error</div>` +
          `<div class="mcp-banner mcp-banner-warn">Warn</div>` +
          `<div class="mcp-banner mcp-banner-info">Info</div>` +
          `</div></body></html>`
      );
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html><body><iframe id="aux-pane" src="http://127.0.0.1:${sidecarPort}/?token=${token}"></iframe></body></html>`
    );
  });
  await new Promise((r) => parentServer.listen(0, '127.0.0.1', r));
  const parentPort = parentServer.address().port;

  const cdpPort = await getFreeTcpPort();
  const browser = spawn(
    browserBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore'] }
  );

  let ws = null;
  try {
    let wsUrl = null;
    await waitUntil(async () => {
      try {
        const listRes = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
        if (listRes.ok) {
          const targets = await listRes.json();
          const pageTarget = targets.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
          if (pageTarget) {
            wsUrl = pageTarget.webSocketDebuggerUrl;
            return true;
          }
        }
      } catch {
        // Retry until browser binds CDP port
      }
      return false;
    }, 20000, 100);
    assert.ok(wsUrl, 'Headless browser did not expose CDP WebSocket target');

    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    let seq = 0;
    const pending = new Map();
    const exceptions = [];
    const iframeOrigin = `http://127.0.0.1:${sidecarPort}`;
    let iframeContextId = null;

    const cdp = (method, params = {}, sessionId = undefined) =>
      new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
        ws.send(JSON.stringify(payload));
      });

    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Target.attachedToTarget') {
        const info = msg.params?.targetInfo;
        const sid = msg.params?.sessionId;
        if (sid && info && (info.type === 'iframe' || String(info.url || '').startsWith(iframeOrigin))) {
          void cdp('Runtime.enable', {}, sid).catch(() => {});
        }
      } else if (msg.method === 'Runtime.executionContextCreated') {
        const ctx = msg.params?.context;
        if (ctx && ctx.origin === iframeOrigin && ctx.auxData?.isDefault) {
          iframeContextId = ctx.id;
        }
      } else if (msg.method === 'Runtime.exceptionThrown') {
        exceptions.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
      }
    });

    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Log.enable');
    const logEntries = [];
    ws.addEventListener('message', (ev) => {
      try {
        const m = JSON.parse(String(ev.data));
        if (m.method === 'Log.entryAdded' && m.params?.entry?.text) {
          logEntries.push(String(m.params.entry.text));
        }
      } catch {}
    });
    await cdp('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
    });

    // 1. Cross-origin parent (`http://localhost:<parentPort>`) framing MUST be blocked by CSP frame-ancestors 'none'
    const crossHeaderRes = await fetch(`http://127.0.0.1:${sidecarPort}/?token=${token}`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(crossHeaderRes.status, 200);
    assert.match(String(crossHeaderRes.headers.get('content-security-policy') || ''), /frame-ancestors 'none'/);
    assert.equal(crossHeaderRes.headers.get('x-frame-options'), 'DENY');
    await cdp('Page.navigate', { url: `http://localhost:${parentPort}/` });
    assert.equal(
      await waitUntil(
        () => logEntries.some((text) => /frame-ancestors|refused to frame|content security policy/i.test(text)),
        5000,
        40
      ),
      true,
      `Cross-origin parent must be blocked from framing sidecar UI by CSP frame-ancestors 'none'; logs=${logEntries.join(' | ')}`
    );
    assert.equal(iframeContextId, null, 'Cross-origin iframe must not expose a sidecar execution context');
    // Under Chromium Site Isolation (OOPIF), Target.getTargets may retain the requested URL on a blocked
    // error-page target; query main-session Page.getFrameTree and verify zero child frames committed iframeOrigin.
    const { frameTree } = await cdp('Page.getFrameTree');
    const childFrames = Array.isArray(frameTree?.childFrames) ? frameTree.childFrames : [];
    const committedSidecarFrames = childFrames
      .map((cf) => cf?.frame)
      .filter((f) => f && f.securityOrigin === iframeOrigin && !f.unreachableUrl);
    assert.deepEqual(
      committedSidecarFrames,
      [],
      `Cross-origin iframe must not commit sidecar origin under CSP frame-ancestors none: ${JSON.stringify(committedSidecarFrames)}`
    );

    // 2. Same-origin parent (`http://127.0.0.1:<sidecarPort>`) framing MUST also be blocked by frame-ancestors 'none' + X-Frame-Options: DENY
    logEntries.length = 0;
    await cdp('Page.navigate', { url: `http://127.0.0.1:${sidecarPort}/__test-same-origin-parent` });
    assert.equal(
      await waitUntil(
        () => logEntries.some((text) => /frame-ancestors|refused to frame|content security policy/i.test(text)),
        5000,
        40
      ),
      true,
      `Same-origin parent must also be blocked from framing standalone UI; logs=${logEntries.join(' | ')}`
    );
    const sameOriginBlocked = await cdp('Runtime.evaluate', {
      expression: `(() => { try { const doc = document.getElementById('aux-pane')?.contentDocument; return !doc || !doc.querySelector('[data-testid="global-server-iframeSrv"]'); } catch { return true; } })()`,
      returnByValue: true,
    });
    assert.equal(sameOriginBlocked.result?.value, true, 'Same-origin iframe must not render standalone UI under frame-ancestors none');

    // 3. Top-level standalone load renders cleanly and ignores spoofed message events
    await cdp('Page.navigate', { url: `http://127.0.0.1:${sidecarPort}/?token=${token}` });
    const evalTop = async (expression) => {
      const res = await cdp('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        throw new Error(`Top-level eval exception: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
      }
      return res.result?.value;
    };
    assert.equal(
      await waitUntil(async () => {
        try {
          return await evalTop(`Boolean(document.querySelector('[data-testid="global-server-iframeSrv"]'))`);
        } catch {
          return false;
        }
      }, 8000, 40),
      true,
      'Top-level standalone UI must render iframeSrv cleanly'
    );
    assert.ok((await evalTop(`document.styleSheets.length`)) >= 1, 'styles.css must load under strict CSP');
    const countBefore = await evalTop(
      `window.performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/snapshot')).length`
    );
    assert.ok(countBefore >= 1, 'Expected initial /api/snapshot call');
    await evalTop(
      `(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'workspace-change', payload: { workspaceUris: ['file:///evil'] } }, origin: 'https://evil.example', source: window })); })()`
    );
    await evalTop(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30))))`);
    const countAfter = await evalTop(
      `window.performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/snapshot')).length`
    );
    assert.equal(countAfter, countBefore, 'Spoofed postMessage must NOT trigger loadSnapshot');

    // 4. Standalone UI real-browser regressions: external CSS token immunity, zero orphan <label>, KV add & Escape focus restoration, and 409 banner en->ko live translation + dirty Reload Latest
    const tokenImmunity = await evalTop(`(() => {
      const before = getComputedStyle(document.body).backgroundColor;
      document.documentElement.style.setProperty('--card', '#ff00ff');
      document.documentElement.style.setProperty('--vscode-editor-background', '#ff00ff');
      const after = getComputedStyle(document.body).backgroundColor;
      document.documentElement.style.removeProperty('--card');
      document.documentElement.style.removeProperty('--vscode-editor-background');
      return before === after;
    })()`);
    assert.equal(tokenImmunity, true, 'Standalone theme must stay immune to external host CSS token injection');

    const editorFocusCheck = await evalTop(`(() => {
      document.querySelector('[data-testid="btn-add"]').click();
      const focusedOnOpen = document.activeElement?.id === 'input-server-name';
      const orphanLabels = Array.from(document.querySelectorAll('label')).filter((l) => !l.htmlFor && !l.querySelector('input,select,textarea')).length;
      const addKvBtn = Array.from(document.querySelectorAll('button')).find((b) => /Add HTTP Header|HTTP 헤더 추가/.test(b.textContent || ''));
      addKvBtn.click();
      const focusedAfterAdd = document.activeElement?.getAttribute('data-kv-key-input') === 'true';
      document.querySelector('[data-testid="server-editor-card"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      const focusedAfterEsc = document.activeElement?.getAttribute('data-testid') === 'btn-add';
      // Server Edit button must carry data-testid and restore focus to itself on Escape
      const editBtn = document.querySelector('[data-testid="btn-edit-iframeSrv"]');
      editBtn.click();
      document.querySelector('[data-testid="server-editor-card"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      const focusedAfterEditEsc = document.activeElement?.getAttribute('data-testid') === 'btn-edit-iframeSrv';
      // Explicit dark & light --focus-ring tokens must satisfy WCAG 2.2 SC 1.4.11 (>= 3:1)
      const prevTheme = document.documentElement.getAttribute('data-theme');
      document.documentElement.setAttribute('data-theme', 'dark');
      const focusRingDark = getComputedStyle(document.documentElement).getPropertyValue('--focus-ring').trim();
      document.documentElement.setAttribute('data-theme', 'light');
      const focusRingLight = getComputedStyle(document.documentElement).getPropertyValue('--focus-ring').trim();
      if (prevTheme === null) document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', prevTheme);
      return { focusedOnOpen, orphanLabels, focusedAfterAdd, focusedAfterEsc, focusedAfterEditEsc, focusRingDark, focusRingLight };
    })()`);
    assert.deepEqual(editorFocusCheck, {
      focusedOnOpen: true,
      orphanLabels: 0,
      focusedAfterAdd: true,
      focusedAfterEsc: true,
      focusedAfterEditEsc: true,
      focusRingDark: '#60a5fa',
      focusRingLight: '#1d4ed8',
    });

    await evalTop(`(() => {
      document.querySelector('#tab-raw').click();
    })()`);
    assert.equal(
      await waitUntil(async () => evalTop(`Boolean(document.querySelector('[data-testid="raw-json-textarea"]'))`), 5000, 30),
      true
    );
    await evalTop(`(() => {
      const ta = document.querySelector('[data-testid="raw-json-textarea"]');
      ta.value = JSON.stringify({ mcpServers: { dirtyStandalone: { url: 'https://dirty.example/mcp' } } }, null, 2) + '\\n';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    fs.writeFileSync(
      configPath,
      JSON.stringify({ mcpServers: { externalStandalone: { url: 'https://ext.example/mcp' } } }, null, 2) + '\n',
      'utf8'
    );
    await evalTop(`document.querySelector('[data-testid="btn-save-raw"]').click()`);
    assert.equal(
      await waitUntil(async () => evalTop(`Boolean(document.querySelector('[data-testid="btn-reload-latest"]'))`), 5000, 30),
      true
    );
    await evalTop(`document.querySelector('[data-testid="btn-lang-ko"]').click()`);
    const koConflictText = await evalTop(`document.querySelector('[data-testid="status-banner"]')?.textContent || ''`);
    assert.match(koConflictText, /충돌|다시 불러오|최신/);
    await evalTop(`document.querySelector('[data-testid="btn-reload-latest"]').click()`);
    assert.equal(
      await waitUntil(
        async () =>
          evalTop(`(() => {
            const v = document.querySelector('[data-testid="raw-json-textarea"]')?.value || '';
            return v.includes('externalStandalone') && !v.includes('dirtyStandalone');
          })()`),
        5000,
        30
      ),
      true,
      'Standalone Reload Latest must clear rawDraftDirty and replace dirty textarea with disk contents'
    );

    // Real Chromium computed contrast check on NativeMcpPanel light-theme banners (kills M5 mutation)
    await cdp('Page.navigate', { url: `http://127.0.0.1:${parentPort}/__test-native-contrast` });
    assert.equal(
      await waitUntil(async () => evalTop(`document.querySelectorAll('.mcp-banner').length === 3`), 5000, 30),
      true
    );
    const lightBannerContrasts = await evalTop(`(() => {
      const parseRgb = (s) => {
        const m = /rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)(?:\\s*,\\s*([\\d.]+))?\\s*\\)/.exec(s || '');
        if (!m) return null;
        return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
      };
      const blend = (fg, bg) => ({
        r: Math.round(fg.r * fg.a + bg.r * (1 - fg.a)),
        g: Math.round(fg.g * fg.a + bg.g * (1 - fg.a)),
        b: Math.round(fg.b * fg.a + bg.b * (1 - fg.a)),
      });
      const lum = (c) => {
        const lin = (v) => { const n = v / 255; return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; };
        return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
      };
      const ratio = (c1, c2) => { const l1 = lum(c1), l2 = lum(c2); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
      const white = { r: 255, g: 255, b: 255, a: 1 };
      return Array.from(document.querySelectorAll('.mcp-banner')).map((b) => {
        const cs = getComputedStyle(b);
        const bg = blend(parseRgb(cs.backgroundColor) || white, white);
        const fg = blend(parseRgb(cs.color) || { r: 0, g: 0, b: 0, a: 1 }, bg);
        return { color: cs.color, ratio: ratio(fg, bg) };
      });
    })()`);
    assert.equal(Array.isArray(lightBannerContrasts) && lightBannerContrasts.length === 3, true);
    for (let i = 0; i < lightBannerContrasts.length; i += 1) {
      assert.notEqual(lightBannerContrasts[i].color, 'rgb(0, 0, 0)', 'Light banner CSS must actually apply');
      assert.ok(
        lightBannerContrasts[i].ratio >= 4.5,
        `Native light banner #${i} contrast ratio ${lightBannerContrasts[i].ratio.toFixed(2)}:1 is below WCAG 2.2 AA 4.5:1`
      );
    }

    // Also verify Standalone percentage RGB hostBg=rgb(100%,100%,100%) auto-selects light theme (no 1.24:1 collapse)
    await cdp('Page.navigate', {
      url: `http://127.0.0.1:${sidecarPort}/?hostBg=${encodeURIComponent('rgb(100%, 100%, 100%)')}#token=${encodeURIComponent(token)}`,
    });
    assert.equal(
      await waitUntil(async () => evalTop(`document.documentElement.getAttribute('data-theme') === 'light'`), 5000, 30),
      true,
      'Standalone hostBg=rgb(100%, 100%, 100%) must set data-theme="light"'
    );

    assert.equal(exceptions.length, 0, `Unexpected browser exceptions in 020C: ${exceptions.join('; ')}`);
  } finally {
    if (ws) {
      try { ws.close(); } catch {}
    }
    const waitChildExit = (proc) =>
      new Promise((resolve) => {
        if (!proc || proc.exitCode !== null) return resolve();
        const t = setTimeout(resolve, 3000);
        proc.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
    try { browser.kill(); } catch {}
    if (sidecarChild) {
      try { sidecarChild.kill(); } catch {}
    }
    await Promise.all([waitChildExit(browser), waitChildExit(sidecarChild)]);
    if (sidecarServer) await new Promise((r) => sidecarServer.close(r));
    await new Promise((r) => parentServer.close(r));
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // Ignore residual OS lock on temp browser profile during CI teardown
    }
  }
}));
