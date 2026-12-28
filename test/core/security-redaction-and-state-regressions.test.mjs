import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ERROR_CODES, TRANSPORT_KINDS, createImmutableStringSet } from '../../src/core/model.mjs';
import {
  REDACTED_MASK,
  redactArgsList,
  redactCliArgValue,
  redactServerSpec,
  redactUrl,
} from '../../src/core/secret-redactor.mjs';
import { McpManagerService } from '../../src/core/manager-service.mjs';
import { isUnsafeLocalPath } from '../../src/adapters/antigravity/paths.mjs';
import { createFsConfigStore } from '../../src/adapters/fs-config-store.mjs';
import { startDesktopMcpServer } from '../../src/adapters/antigravity/desktop-server.mjs';
import { assertSafeOutputTarget } from '../../scripts/fs-safety.mjs';
import { buildUserscriptArtifacts, verifyUserscriptSafety } from '../../scripts/build-userscript.mjs';
import { runUserscriptInChildProcess } from '../helpers/isolated-runner.mjs';
import { buildQuickPanelSchema, createMcpV3Shell } from '../../src/adapters/antigravity/renderer/mcp-v3-shell.mjs';
import { createNativeMcpPanel } from '../../src/adapters/antigravity/renderer/native-mcp-panel.mjs';
import { buildNativePanelCss } from '../../src/adapters/antigravity/renderer/addon-styles.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

function createMockElement(tagName) {
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    tagName: String(tagName || 'div').toUpperCase(),
    className: '',
    textContent: '',
    value: '',
    checked: false,
    disabled: false,
    hidden: false,
    style: {},
    parentNode: null,
    childNodes: [],
    get firstChild() { return el.childNodes[0] || null; },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    appendChild(child) {
      if (!child) return child;
      child.parentNode = el;
      el.childNodes.push(child);
      return child;
    },
    removeChild(child) {
      const idx = el.childNodes.indexOf(child);
      if (idx !== -1) {
        el.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    replaceChild(next, prev) {
      const idx = el.childNodes.indexOf(prev);
      if (idx !== -1) {
        el.childNodes[idx] = next;
        next.parentNode = el;
        prev.parentNode = null;
      }
      return prev;
    },
    insertBefore(next, ref) {
      const idx = el.childNodes.indexOf(ref);
      if (idx === -1) return el.appendChild(next);
      el.childNodes.splice(idx, 0, next);
      next.parentNode = el;
      return next;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(listeners.get(type) || [])]) {
        fn({
          preventDefault() {},
          stopPropagation() {},
          target: el,
          ...ev,
        });
      }
    },
    click() {
      if (!el.disabled) el.dispatch('click', {});
    },
    focus() {},
  };
  return el;
}

function createMockDoc() {
  return {
    createElement: (tag) => createMockElement(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), parentNode: null }),
  };
}

function findByTestId(node, targetId) {
  if (!node) return null;
  if (typeof node.getAttribute === 'function' && node.getAttribute('data-testid') === targetId) return node;
  for (const child of node.childNodes || []) {
    const found = findByTestId(child, targetId);
    if (found) return found;
  }
  return null;
}

function collectText(node) {
  if (!node) return '';
  if (node.nodeType === 3) return node.textContent || '';
  if (node.childNodes && node.childNodes.length > 0) {
    return node.childNodes.map(collectText).join('');
  }
  return node.textContent || '';
}

async function flushTicks(n = 8) {
  for (let i = 0; i < n; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('NMCP-TC-094: Multi-layer URL/CLI/deep-extension redaction, 413 Connection:close keep-alive, userscript lexer, FS boundaries, Linux path case, and hardened runner', async (t) => {
  // 1. Deep %25 chains, backslash in userinfo, leading punctuation separators, JSON \uXXXX escapes, idempotency
  const urlCases = [
    ['//u%2525253ASECRET11%25252540host.example/x', 'SECRET11'],
    ['custom://u%2525253ASECRETY%25252540host.example/x', 'SECRETY'],
    ['https://host.example/?u=u%2525253ASECRETZ%25252540host.example', 'SECRETZ'],
    ['https://u:SECRET26\\foo@host.example/p', 'SECRET26'],
    ['mailto:a@b.com+//u:SECRET42@host.example/x', 'SECRET42'],
    ['prefix!//u:SECRET44@host.example/x', 'SECRET44'],
    ['prefix~//u:SECRET45@host.example/x', 'SECRET45'],
    ['prefix$//u:SECRET46@host.example/x', 'SECRET46'],
    ['prefix*//u:SECRET47@host.example/x', 'SECRET47'],
    ['prefix@//u:SECRET48@host.example/x', 'SECRET48'],
    ['prefix^//u:SECRET49@host.example/x', 'SECRET49'],
    ['https:\\u002f\\u002fu:SECRET50@host.example/x', 'SECRET50'],
    ['https://u\\u003aSECRET51\\u0040host.example/x', 'SECRET51'],
    ['\\u002f\\u002fu:SECRET52@host.example/x', 'SECRET52'],
    ['https://proxy.example/?next=https%2525253A%2525252F%2525252Fu%2525253ASECRET10%25252540dst.example', 'SECRET10'],
  ];
  for (const [sample, secret] of urlCases) {
    const once = redactUrl(sample);
    const twice = redactUrl(once);
    assert.equal(once.includes(secret), false, `URL secret leaked for ${sample} => ${once}`);
    assert.equal(twice, once, `redactUrl must be idempotent for ${sample}: ${once} !== ${twice}`);
  }

  // Linear-time bound on 256 KB pathological nested %25 string
  const bigPct = `//u${'%25'.repeat(40000)}3ASECRET@host.example/x`;
  const t0 = performance.now();
  const bigOut = redactUrl(bigPct);
  const elapsedMs = performance.now() - t0;
  assert.equal(bigOut.includes('SECRET'), false);
  assert.ok(elapsedMs < 500, `Pathological URL redaction exceeded 500ms: ${elapsedMs.toFixed(1)}ms`);

  // 2. Short & attached CLI flags
  const cliCases = [
    ['-bCLISEC2=val', 'CLISEC2'],
    ['-b session=CLISEC3', 'CLISEC3'],
    ['-uuser:CLISEC4', 'CLISEC4'],
    ['-u alice:CLISEC5', 'CLISEC5'],
    ['-H"Authorization: Bearer CLISEC7"', 'CLISEC7'],
    ['-PCLISEC15', 'CLISEC15'],
    ['curl -H "Authorization: Bearer CURLSEC" https://api.example', 'CURLSEC'],
  ];
  for (const [arg, secret] of cliCases) {
    const out = redactCliArgValue(arg);
    assert.equal(out.includes(secret), false, `CLI arg leaked ${secret}: ${out}`);
    assert.equal(redactCliArgValue(out), out, `redactCliArgValue must be idempotent for ${arg}`);
  }
  const argsOut = redactArgsList([
    '-b', 'sid=ARGSEC1',
    '-u', 'alice:ARGSEC2',
    '-bSID=ARGSEC6',
    '-ualice:ARGSEC7',
    '-pA5',
    '-H"X-Api-Key: A6"',
  ]).join(' ');
  for (const s of ['ARGSEC1', 'ARGSEC2', 'ARGSEC6', 'ARGSEC7', 'A5', 'A6']) {
    assert.equal(argsOut.includes(s), false, `redactArgsList leaked ${s}: ${argsOut}`);
  }

  // 3. Fail-closed deep extension redaction (depth > 6) and lossless secret restoration
  const deepSpec = {
    command: 'node',
    extra: { a: { b: { c: { d: { e: { f: { g: { token: 'SPEC_DEEP_7', nested: 'https://u:SPEC_DEEP_URL@h.example' } } } } } } } },
  };
  const redactedSpec = redactServerSpec(deepSpec);
  const redactedJson = JSON.stringify(redactedSpec);
  assert.equal(redactedJson.includes('SPEC_DEEP_7'), false);
  assert.equal(redactedJson.includes('SPEC_DEEP_URL'), false);
  assert.equal(redactedSpec.extra.a.b.c.d.e.f.g, REDACTED_MASK);

  // Restore masked deep extension value losslessly on edit
  let savedRaw = JSON.stringify({ mcpServers: { deepSrv: deepSpec } });
  const deepSvc = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({ exists: true, rawText: savedRaw, sha256: 'sha1', displayPath: 'p' }),
      writeGlobalConfig: async ({ rawText }) => {
        savedRaw = rawText;
        return { ok: true, sha256: 'sha2' };
      },
      readPluginConfigs: async () => [],
      readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
    },
  });
  const saveRes = await deepSvc.upsertServer({
    name: 'deepSrv',
    originalName: 'deepSrv',
    spec: redactedSpec,
    expectedSha256: 'sha1',
    confirmStdio: true,
  });
  assert.equal(saveRes.ok, true);
  assert.equal(JSON.parse(savedRaw).mcpServers.deepSrv.extra.a.b.c.d.e.f.g.token, 'SPEC_DEEP_7');

  // 4. Null-prototype immutable string set facade
  const imm = createImmutableStringSet(['alpha']);
  assert.equal(Object.getPrototypeOf(imm), null);
  assert.equal('toString' in imm, false);
  assert.equal(imm.has('alpha'), true);

  // 5. Superscript Windows reserved device names
  for (const dev of ['C:\\COM¹', 'C:\\LPT²', 'C:\\COM³', 'C:\\LPT¹.txt']) {
    assert.equal(isUnsafeLocalPath(dev), true, `Expected superscript DOS device blocked: ${dev}`);
  }

  // 6. Case-sensitive Linux plugin path matching
  const caseSvc = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({ exists: true, rawText: '{"mcpServers":{}}', sha256: 's', displayPath: 'p' }),
      writeGlobalConfig: async () => ({ ok: true, sha256: 's' }),
      readPluginConfigs: async () => [
        { pluginId: 'ws:demo', pluginScope: 'workspace', pluginName: 'demo', pluginDir: 'demo', rawText: '{"mcpServers":{"s1":{"url":"https://a.example/mcp"}}}', displayPath: '/home/u/plugins/demo/mcp_config.json' },
      ],
      readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
    },
    runtimeInspector: {
      inspectRuntime: async () => ({
        available: true,
        servers: {},
        plugins: [
          { pluginId: 'other:Demo', scope: 'workspace', dir: 'Demo', path: '/home/u/plugins/Demo', disabled: true },
          { pluginId: 'ws:demo', scope: 'workspace', dir: 'demo', path: '/home/u/plugins/demo', disabled: false },
        ],
      }),
    },
  });
  const caseSnap = await caseSvc.getSnapshot();
  assert.equal(caseSnap.pluginServers[0].pluginDisabled, false);

  // 7. Standalone desktop server: HEAD / returns 200 with empty body AND 413 sends Connection: close enabling follow-up keep-alive POST 200
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-r11-srv-'));
  const cfgDir = path.join(tmpHome, 'plugins', 'home', '.gemini', 'config');
  fs.mkdirSync(cfgDir, { recursive: true });
  const cfgFile = path.join(cfgDir, 'mcp_config.json');
  fs.writeFileSync(cfgFile, '{"mcpServers":{}}\n', 'utf8');
  const pluginsHomeStore = createFsConfigStore({
    globalConfigPath: cfgFile,
    backupDir: path.join(cfgDir, '.mcp-manager-backups'),
  });
  assert.equal((await pluginsHomeStore.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: (await pluginsHomeStore.readGlobalConfig()).sha256 })).ok, true);
  assert.throws(() => createFsConfigStore({ globalConfigPath: path.join(cfgDir, 'plugins', 'evil', 'mcp_config.json') }), (err) => err?.code === ERROR_CODES.WRITE_JAIL_VIOLATION);

  const serverInfo = await startDesktopMcpServer({
    homeDir: path.join(tmpHome, 'plugins', 'home'),
    lsAddress: '127.0.0.1:1',
    csrfToken: 'tok',
    token: 'r11-secret-token',
  });
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  try {
    const headRes = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: serverInfo.port, method: 'HEAD', path: '/', headers: { Host: `127.0.0.1:${serverInfo.port}` } }, (res) => {
        let len = 0;
        res.on('data', (c) => { len += c.length; });
        res.on('end', () => resolve({ status: res.statusCode, len, csp: res.headers['content-security-policy'], xfo: res.headers['x-frame-options'] }));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.len, 0);
    assert.match(String(headRes.csp || ''), /frame-ancestors 'none'/);
    assert.equal(headRes.xfo, 'DENY');

    const over413 = await new Promise((resolve, reject) => {
      const body = JSON.stringify({ pad: 'A'.repeat(2 * 1024 * 1024) });
      const req = http.request({
        host: '127.0.0.1',
        port: serverInfo.port,
        method: 'POST',
        path: '/api/snapshot',
        agent,
        headers: {
          Host: `127.0.0.1:${serverInfo.port}`,
          'x-sidecar-token': 'r11-secret-token',
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      }, (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode, conn: res.headers.connection }));
      });
      req.on('error', (err) => {
        if (err?.code === 'ECONNRESET') return;
        reject(err);
      });
      req.write(body);
      req.end();
    });
    assert.equal(over413.status, 413);
    assert.equal(String(over413.conn || '').toLowerCase(), 'close');

    const followUp = await new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port: serverInfo.port,
        method: 'POST',
        path: '/api/snapshot',
        agent,
        headers: {
          Host: `127.0.0.1:${serverInfo.port}`,
          'x-sidecar-token': 'r11-secret-token',
          'Content-Type': 'application/json',
          'Content-Length': 2,
        },
      }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end('{}');
    });
    assert.equal(followUp, 200);
  } finally {
    agent.destroy();
    await serverInfo.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }

  // 8. Output hardlink rejection in scripts/fs-safety.mjs
  await t.test('assertSafeOutputTarget blocks hardlinks', (st) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-r11-hl-'));
    try {
      const a = path.join(tmpDir, 'a.js');
      const b = path.join(tmpDir, 'b.js');
      fs.writeFileSync(a, 'export const x = 1;\n', 'utf8');
      try {
        fs.linkSync(a, b);
      } catch (err) {
        if (err && (err.code === 'EPERM' || err.code === 'ENOTSUP' || err.code === 'EACCES')) {
          st.skip(`Hardlink unavailable (${err.code})`);
          return;
        }
        throw err;
      }
      assert.throws(() => assertSafeOutputTarget(fs.realpathSync(tmpDir), 'b.js'), /ERR_HARDLINK_NOT_ALLOWED/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 9. Generated userscript passes hardened verifyUserscriptSafety with 0 false positives
  const tmpUs = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-r11-us-'));
  try {
    const built = buildUserscriptArtifacts({ outDir: tmpUs });
    const src = fs.readFileSync(built.userscriptPath, 'utf8');
    assert.equal(verifyUserscriptSafety(src).ok, true);
  } finally {
    fs.rmSync(tmpUs, { recursive: true, force: true });
  }

  // 10. isolated-runner strips dangerous env keys case-insensitively
  const prevNodeOpts = process.env.node_options;
  process.env.node_options = '--require=nonexistent-should-be-stripped';
  try {
    const res = runUserscriptInChildProcess('globalThis.__addonHostRemoteRuntime.registerAddon({ pluginMeta: { id: "x" }, rendererBundleSha256: "a", entryKey: "index.js", registerModules() {} });');
    assert.equal(res.registered.length, 1);
  } finally {
    if (prevNodeOpts === undefined) delete process.env.node_options;
    else process.env.node_options = prevNodeOpts;
  }
});

test('NMCP-TC-095: Renderer state machine regressions (corrupt->disconnect, corrupt->recover, live en<->ko banners, rawDraftDirty preservation, copy disconnect fencing, transport/QuickPanel labels, mutating button busy states)', async () => {
  const prevDoc = globalThis.document;
  const doc = createMockDoc();
  globalThis.document = doc;
  try {
    // 1. Shell corrupt -> disconnect & corrupt -> onSnapshotChange clear configCorruptDesktopRecovery
    let lang = 'en';
    let mode = 'host-bridge';
    let failCorrupt = true;
    let openPanelTree = null;
    let openPanelState = null;
    let modalBody = null;
    let onRemoteChangeCb = null;
    const shellRuntime = {
      getSurface: () => 'remote-web',
      getLayoutMode: () => 'desktop',
      hasConfigBridge: () => true,
      hasRemoteHostBridge: () => mode === 'host-bridge',
      getRemoteBridgeState: () => ({ available: true, connected: mode === 'host-bridge', baseUrl: null }),
      getConfigStoreMode: () => mode,
      resolveEffectiveLang: () => lang,
      readSavedLang: () => lang,
      loadSavedLang: async () => lang,
      writeSavedLang: (v) => { lang = v; return true; },
      getThemeMode: () => 'dark',
      onThemeChange: () => () => {},
      onLocaleChange: () => () => {},
      onStorageChange: () => () => {},
      onRemoteBridgeChange: (cb) => { onRemoteChangeCb = cb; return () => {}; },
      onVisibilityChange: () => () => {},
      onUpdateStatusChange: () => () => {},
      onDispose: () => {},
      showToast: () => ({ id: 't', dismiss() {} }),
      confirm: async () => true,
      registerCommand: () => ({ dispose() {}, update() {} }),
      registerStatusItem: () => ({ dispose() {}, update() {} }),
      registerSectionAction: () => ({ dispose() {}, update() {} }),
      registerSettingsPage: () => ({ dispose() {}, update() {} }),
      openPanel: (spec) => {
        openPanelTree = spec.tree;
        openPanelState = spec.state;
        return {
          update(nextTree, nextState) { openPanelTree = nextTree; openPanelState = nextState; },
          close() {},
          setTitle() {},
          pushEscapeHandler: () => () => {},
        };
      },
      openModal: () => {
        modalBody = createMockElement('div');
        return { bodyEl: modalBody, close() {}, setTitle() {}, pushEscapeHandler: () => () => {} };
      },
      createStyleElementSafe: () => createMockElement('style'),
      createConfigService: () => ({
        getSnapshot: async () => {
          if (failCorrupt) {
            return { ok: false, code: ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED, errors: [ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED] };
          }
          return {
            ok: true,
            globalConfig: {
              exists: true,
              displayPath: 'p',
              sha256: 's1',
              malformed: false,
              rawText: '{"mcpServers":{}}',
              servers: [
                { name: 'sseSrv', transport: TRANSPORT_KINDS.LEGACY_SSE, disabled: false, spec: { url: 'https://sse.example/sse' }, runtime: { status: 'MCP_SERVER_STATUS_READY', toolCount: 37, hasAuthToken: true } },
                { name: 'offSrv', transport: TRANSPORT_KINDS.STDIO, disabled: true, spec: { command: 'node' }, runtime: null },
              ],
            },
            pluginServers: [],
            legacyImport: { exists: false, servers: [] },
            collisions: { pluginCollisions: [] },
          };
        },
        upsertServer: async () => ({ ok: true, sha256: 's2' }),
        toggleServerDisabled: async () => ({ ok: true, sha256: 's2' }),
        deleteServer: async () => ({ ok: true, sha256: 's2' }),
        saveRawJson: async () => ({ ok: true, sha256: 's2' }),
        previewSmartPaste: () => ({ ok: false, entries: [], errors: [], warnings: [] }),
      }),
      redactText: (x) => String(x || ''),
      signal: null,
    };

    const shell = createMcpV3Shell({ runtime: shellRuntime, doc, win: null });
    shell.start();
    await flushTicks();
    shell.openQuickPanel();
    await flushTicks();
    assert.equal(openPanelState.configCorruptDesktopRecovery, true);

    // Corrupt -> disconnect clears corrupt flag
    mode = 'remote-bridge-disconnected';
    onRemoteChangeCb();
    await flushTicks();
    assert.equal(openPanelState.configCorruptDesktopRecovery, false);
    assert.equal(openPanelState.showRemoteBridgeNotice, true);

    // Corrupt -> recover via full modal onSnapshotChange clears corrupt flag and localizes QuickPanel
    mode = 'host-bridge';
    failCorrupt = true;
    await shell.refreshSnapshot();
    assert.equal(openPanelState.configCorruptDesktopRecovery, true);
    failCorrupt = false;
    lang = 'ko';
    shell.openFullModal();
    await flushTicks();
    assert.equal(openPanelState.configCorruptDesktopRecovery, false);
    const qpJson = JSON.stringify(openPanelTree);
    assert.equal(qpJson.includes('37 tools'), false);
    assert.match(qpJson, /도구 37개/);
    assert.match(qpJson, /레거시 SSE/);
    assert.match(qpJson, /비활성화됨/);
    assert.equal(qpJson.includes('legacy_sse'), false);
    shell.dispose();

    // 2. NativeMcpPanel: corrupt clears editor & avoids duplicate banner, non-corrupt banners retranslate, rawDraftDirty preserved, copy disconnect fenced, busy button disabled
    let panelLang = 'en';
    let panelFailCorrupt = false;
    let resolveCopy = null;
    let resolveMutate = null;
    let snapRaw = '{"mcpServers":{"a":{"url":"https://a.example/mcp"}}}';
    const panelRuntime = {
      getSurface: () => 'remote-web',
      getConfigStoreMode: () => 'remote-draft',
      hasRemoteHostBridge: () => false,
      resolveEffectiveLang: () => panelLang,
      readSavedLang: () => panelLang,
      getThemeMode: () => 'dark',
      hasClipboardWrite: () => true,
      writeClipboardText: () => new Promise((resolve) => { resolveCopy = resolve; }),
      showToast: () => ({ dismiss() {} }),
      confirm: async () => true,
      redactText: (x) => String(x || ''),
    };
    const panelSvc = {
      getSnapshot: async () => {
        if (panelFailCorrupt) {
          return { ok: false, code: ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED, errors: [ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED] };
        }
        return {
          ok: true,
          globalConfig: {
            exists: true,
            displayPath: 'draft',
            sha256: 'shaA',
            malformed: false,
            rawText: snapRaw,
            servers: [{ name: 'sseSrv', transport: TRANSPORT_KINDS.LEGACY_SSE, disabled: false, spec: { url: 'https://sse.example/sse' } }],
          },
          pluginServers: [],
          legacyImport: { exists: false, servers: [] },
          collisions: { pluginCollisions: [] },
        };
      },
      toggleServerDisabled: () => new Promise((resolve) => { resolveMutate = resolve; }),
      upsertServer: async () => ({ ok: true, sha256: 'shaB' }),
      saveRawJson: async () => ({ ok: true, sha256: 'shaB' }),
    };

    const panel = createNativeMcpPanel({ runtime: panelRuntime, service: panelSvc, doc, win: null, showLangSwitch: false });
    await flushTicks();

    // Both tab panels exist in DOM at all times (valid aria-controls)
    assert.ok(findByTestId(panel.element, 'tab-servers'));
    assert.ok(findByTestId(panel.element, 'tab-raw'));
    assert.equal(collectText(panel.element).includes('legacy_sse'), false);
    assert.match(collectText(panel.element), /Legacy SSE/);

    // Copy JSON succeeds -> en -> ko live retranslation
    findByTestId(panel.element, 'btn-copy-json').click();
    await flushTicks(2);
    resolveCopy({ ok: true });
    await flushTicks();
    assert.match(collectText(findByTestId(panel.element, 'status-banner')), /Copied mcp_config\.json/);
    panelLang = 'ko';
    panel.syncLang();
    assert.match(collectText(findByTestId(panel.element, 'status-banner')), /클립보드에 복사했습니다/);

    // Copy JSON resolving AFTER disconnect must NOT show stale banner
    findByTestId(panel.element, 'btn-copy-json').click();
    await flushTicks(2);
    panel.notifyRemoteBridgeDisconnected();
    resolveCopy({ ok: true });
    await flushTicks();
    assert.equal(findByTestId(panel.element, 'status-banner'), null);

    // Reconnect & verify rawDraftDirty survives Editor Cancel + loadSnapshot(true)
    panelLang = 'en';
    await panel.refresh();
    await flushTicks();
    findByTestId(panel.element, 'tab-raw').click();
    await flushTicks();
    const ta = findByTestId(panel.element, 'raw-json-textarea');
    ta.value = '{"mcpServers":{"myDirtyEdit":true}}';
    ta.dispatch('input', {});
    findByTestId(panel.element, 'btn-add-server').click();
    await flushTicks();
    findByTestId(panel.element, 'btn-cancel-editor').click();
    await flushTicks();
    snapRaw = '{"mcpServers":{"fromDisk":3}}';
    await panel.refresh();
    await flushTicks();
    findByTestId(panel.element, 'tab-raw').click();
    await flushTicks();
    assert.equal(findByTestId(panel.element, 'raw-json-textarea').value, '{"mcpServers":{"myDirtyEdit":true}}');

    // Mutating button shows disabled & aria-busy while pending
    findByTestId(panel.element, 'tab-servers').click();
    await flushTicks();
    findByTestId(panel.element, 'btn-toggle-sseSrv').click();
    await flushTicks(2);
    const busyToggle = findByTestId(panel.element, 'btn-toggle-sseSrv');
    assert.equal(busyToggle.disabled, true);
    assert.equal(busyToggle.getAttribute('aria-busy'), 'true');
    resolveMutate({ ok: true, sha256: 'shaB' });
    await flushTicks();

    // Corrupt recovery clears open editor and renders recovery message exactly once (no banner duplication)
    findByTestId(panel.element, 'btn-add-server').click();
    await flushTicks();
    assert.ok(findByTestId(panel.element, 'server-editor-card'));
    panelFailCorrupt = true;
    await panel.refresh();
    await flushTicks();
    assert.equal(findByTestId(panel.element, 'status-banner'), null);
    assert.ok(findByTestId(panel.element, 'config-corrupt-desktop-recovery-notice'));
    panelFailCorrupt = false;
    await panel.refresh();
    await flushTicks();
    assert.equal(findByTestId(panel.element, 'server-editor-card'), null);
    panel.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('NMCP-TC-096: Static WCAG/APG/CSS hygiene regressions (dual tab panels, no nested live region, spellcheck=false, contrast borders, banner-info, origin guard)', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'ui', 'index.html'), 'utf8');
  assert.match(indexHtml, /id="panel-servers"/);
  assert.match(indexHtml, /id="panel-raw"/);
  assert.equal(/id="banner-region"[^>]*aria-live=/.test(indexHtml), false);

  const stylesCss = fs.readFileSync(path.join(ROOT_DIR, 'src', 'ui', 'styles.css'), 'utf8');
  assert.match(stylesCss, /\.banner-info\s*\{/);
  assert.match(stylesCss, /--border-control:\s*#71839c/);
  assert.match(stylesCss, /--border-control:\s*#64748b/);
  assert.equal(stylesCss.includes('var(--card,'), false);

  const nativeCss = buildNativePanelCss();
  assert.match(nativeCss, /\.mcp-row-disabled \.mcp-badge-muted[\s\S]*?#cbd5e1/);
  assert.match(nativeCss, /border:\s*1px solid #71839c/);
  assert.match(nativeCss, /border-color:\s*#64748b/);

  const nativeViewsJs = fs.readFileSync(path.join(ROOT_DIR, 'src', 'adapters', 'antigravity', 'renderer', 'native-panel-views.mjs'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT_DIR, 'src', 'ui', 'app.js'), 'utf8');
  assert.match(nativeViewsJs, /id:\s*'mcp-server-name-input'[\s\S]{0,160}spellcheck:\s*'false'/);
  assert.match(nativeViewsJs, /id:\s*'mcp-oauth-code-input'[\s\S]{0,160}spellcheck:\s*'false'/);
  assert.match(appJs, /id:\s*'input-server-name'[\s\S]{0,160}spellcheck:\s*'false'/);
  assert.match(appJs, /parsed\.hostname === 'vscode-app'/);
  assert.match(appJs, /banner-info/);
});
