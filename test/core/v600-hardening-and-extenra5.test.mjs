/**
 * v6.0.0 Security Hardening, Concurrency, UI Accessibility & Extenra v5.0.0 Contract Regression Suite.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ADDON_SURFACES,
  CONFIG_STORE_MODES,
  ERROR_CODES,
  MCP_SERVER_STATUS,
  OAUTH_SIGN_IN_MODES,
  QUICK_PANEL_ACTIONS,
} from '../../src/core/model.mjs';
import {
  classifyDiagnostic,
  decodeKeyForSensitivity,
  redactArgsList,
  redactErrorMessage,
  redactServerSpec,
  redactUrl,
  sanitizeJsonParseErrorMessage,
} from '../../src/core/secret-redactor.mjs';
import { isStrictSemver, validateServerSpec } from '../../src/core/validator.mjs';
import { McpManagerService } from '../../src/core/manager-service.mjs';
import { createFsConfigStore } from '../../src/adapters/fs-config-store.mjs';
import { startDesktopMcpServer } from '../../src/adapters/antigravity/desktop-server.mjs';
import { createHostBridgeConfigStore, createHostBridgeRuntimeInspector } from '../../src/adapters/antigravity/renderer/host-config-store.mjs';
import { createVisibilityAwarePoller } from '../../src/adapters/antigravity/renderer/host-runtime.mjs';
import { buildQuickPanelSchema } from '../../src/adapters/antigravity/renderer/mcp-v3-shell.mjs';
import { resolveRuntimeStatusPresentation, setSafeElementAttr } from '../../src/adapters/antigravity/renderer/native-mcp-panel.mjs';
import { buildNativePanelCss } from '../../src/adapters/antigravity/renderer/addon-styles.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('SEC');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

test('NMCP-TC-077: Zero-Raw-Echo diagnostics, DOMException/throwing-getter immunity, O(N) redactUrl, and secret redactor boundary cases', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0016', () => {
  // Closed contract enums are frozen
  assert.equal(Object.isFrozen(MCP_SERVER_STATUS), true);
  assert.equal(Object.isFrozen(CONFIG_STORE_MODES), true);
  assert.equal(Object.isFrozen(OAUTH_SIGN_IN_MODES), true);
  assert.equal(Object.isFrozen(ADDON_SURFACES), true);
  assert.equal(Object.isFrozen(QUICK_PANEL_ACTIONS), true);
  assert.equal(ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED, 'ERR_CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED');
  assert.equal(isStrictSemver('6.0.0'), true);
  assert.equal(isStrictSemver('6.0.0;Bearer=secret'), false);

  // Zero-Raw-Echo: raw secrets in arbitrary prose are never echoed
  const leaked = redactErrorMessage('upstream failed with bearer_token=super_secret_val_999');
  assert.equal(leaked.includes('super_secret_val_999'), false);
  assert.equal(leaked.toLowerCase().includes('redacted'), true);

  // Embedded ERR_* code extraction without echoing raw tail
  const diag = classifyDiagnostic('ERR_HOST_REFRESH_TIMEOUT: Authorization: Bearer raw_secret_123');
  assert.equal(diag.code, 'ERR_HOST_REFRESH_TIMEOUT');
  assert.equal(diag.safeSummary, 'ERR_HOST_REFRESH_TIMEOUT');
  assert.equal(diag.safeSummary.includes('raw_secret_123'), false);

  // DOMException & throwing getter immunity
  const domErr = new DOMException('Authorization: Bearer dom_secret_456', 'AbortError');
  const domDiag = classifyDiagnostic(domErr);
  assert.equal(domDiag.code, 'ERR_ABORTED');
  assert.equal(domDiag.safeSummary.includes('dom_secret_456'), false);

  const hostileErr = {
    get message() {
      throw new Error('getter explosion');
    },
    get code() {
      throw new Error('code getter explosion');
    },
    get name() {
      throw new Error('name getter explosion');
    },
  };
  const hostileOut = redactErrorMessage(hostileErr);
  assert.equal(typeof hostileOut, 'string');
  assert.equal(hostileOut.includes('explosion'), false);

  // Single-quote userinfo credential redaction in fallback URL scan
  const singleQuoteUrl = "https://admin:pass'word@api.example.com/mcp?token=sec123";
  const redactedSingleQuote = redactUrl(singleQuoteUrl);
  assert.equal(redactedSingleQuote.includes("pass'word"), false);
  assert.equal(redactedSingleQuote.includes('sec123'), false);

  // Pathname @ / :// gate prevents secret leakage via embedded URLs in path segments
  const pathUrl = 'https://proxy.example.com/forward/https://user:pass999@internal.example.com/api';
  const redactedPathUrl = redactUrl(pathUrl);
  assert.equal(redactedPathUrl.includes('pass999'), false);

  // JSON \uXXXX escape decoding in key sensitivity check
  assert.equal(decodeKeyForSensitivity('"\\u0074oken"'), 'token');
  assert.equal(decodeKeyForSensitivity('[api_key]'), 'api_key');

  // O(N) redactUrl performance with 250 query parameters (ratio-guarded against CPU contention flake)
  const manyParams = Array.from({ length: 250 }, (_, i) => (i % 5 === 0 ? `token_${i}=sec_${i}` : `k${i}=v${i}`)).join('&');
  const smallParams = Array.from({ length: 25 }, (_, i) => (i % 5 === 0 ? `token_${i}=sec_${i}` : `k${i}=v${i}`)).join('&');
  redactUrl(`https://api.example.com/mcp?${smallParams}`);
  const tSmall0 = performance.now();
  redactUrl(`https://api.example.com/mcp?${smallParams}`);
  const smallMs = Math.max(performance.now() - tSmall0, 1);
  const t0 = performance.now();
  const bigRedacted = redactUrl(`https://api.example.com/mcp?${manyParams}`);
  const elapsedMs = performance.now() - t0;
  assert.equal(bigRedacted.includes('sec_0'), false);
  assert.equal(bigRedacted.includes('sec_245'), false);
  assert.ok(elapsedMs < Math.max(smallMs * 40, 2000), `Expected O(N) redactUrl scaling, got small=${smallMs.toFixed(1)}ms, 10x=${elapsedMs.toFixed(1)}ms`);

  // 3-engine closed allowlist for JSON parse error sanitization
  assert.match(sanitizeJsonParseErrorMessage(new SyntaxError('Unexpected token } in JSON at position 12')), /Unexpected token in JSON at position 12/);
  assert.equal(
    sanitizeJsonParseErrorMessage(new SyntaxError('Unexpected token "sk_live_secret_999" at line 2 column 4')).includes('sk_live_secret_999'),
    false
  );

  // redactArgsList & deep redactServerSpec mask CLI arg secrets & nested unknown fields
  const maskedArgs = redactArgsList(['--api-key=secret_cli_1', '--token', 'secret_cli_2', '--verbose']);
  assert.equal(maskedArgs.join(' ').includes('secret_cli_1'), false);
  assert.equal(maskedArgs.join(' ').includes('secret_cli_2'), false);
  assert.ok(maskedArgs.includes('--verbose'));

  const maskedSpec = redactServerSpec({
    command: 'npx',
    args: ['-y', 'demo-mcp', '--api-key=secret_arg_777'],
    customMeta: { clientSecret: 'oauth_cs_888', displayName: 'public-id' },
  });
  assert.equal(JSON.stringify(maskedSpec).includes('secret_arg_777'), false);
  assert.equal(JSON.stringify(maskedSpec).includes('oauth_cs_888'), false);
  assert.equal(maskedSpec.customMeta.displayName, 'public-id');
}));

test('NMCP-TC-078: Validator blocks expanded sensitive headers on non-loopback HTTP & manager-service restores nested URL/arg secrets losslessly', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0017', async () => {
  for (const hdr of ['X-Access-Token', 'X-Session-Token', 'X-Secret-Key', 'X-Authorization']) {
    const res = validateServerSpec({
      serverUrl: 'http://remote.example.com/mcp',
      headers: { [hdr]: 'plain_secret_value' },
    });
    assert.equal(res.ok, false, `${hdr} over non-loopback http:// must be rejected`);
  }

  // Lossless nested URL query secret + Stdio args secret restoration
  let storedRaw = JSON.stringify({
    mcpServers: {
      nested_http: {
        serverUrl: 'https://gateway.example.com/mcp?next=https%3A%2F%2Fauth.example.com%2Fcb%3Ftoken%3Ddeep_secret_42',
      },
      cli_srv: {
        command: 'npx',
        args: ['-y', 'demo-tool', '--api-key=cli_secret_99'],
      },
    },
  });
  let sha = 'sha-v1';
  const store = {
    async readGlobalConfig() {
      return { exists: true, rawText: storedRaw, sha256: sha, displayPath: 'mem://mcp_config.json' };
    },
    async writeGlobalConfig({ rawText }) {
      storedRaw = rawText;
      sha = 'sha-v2';
      return { ok: true, sha256: sha };
    },
    async readPluginConfigs() {
      return [];
    },
    async readLegacyConfig() {
      return { exists: false, rawText: '', displayPath: '' };
    },
  };
  const service = new McpManagerService({ configStore: store });
  const snap = await service.getSnapshot({ includeRawText: false });
  const httpSrv = snap.globalConfig.servers.find((s) => s.name === 'nested_http');
  assert.equal((httpSrv.url || httpSrv.endpoint || httpSrv.spec?.serverUrl).includes('deep_secret_42'), false);

  // Re-save with masked nested URL -> original secret must be restored verbatim
  const upHttp = await service.upsertServer({
    name: 'nested_http',
    originalName: 'nested_http',
    spec: { serverUrl: (httpSrv.url || httpSrv.endpoint || httpSrv.spec?.serverUrl) },
    expectedSha256: sha,
  });
  assert.equal(upHttp.ok, true);
  const savedEntry = JSON.parse(storedRaw).mcpServers.nested_http;
  assert.equal((savedEntry.serverUrl || savedEntry.url || '').includes('deep_secret_42'), true);

  // Stdio confirmationPreview masks args credentials
  const cliConfirm = await service.upsertServer({
    name: 'cli_new',
    spec: { command: 'npx', args: ['-y', 'tool', '--token=preview_secret_55'] },
    expectedSha256: sha,
    confirmStdio: false,
  });
  assert.equal(cliConfirm.ok, false);
  assert.equal(cliConfirm.code, ERROR_CODES.CONFIRMATION_REQUIRED);
  assert.equal(JSON.stringify(cliConfirm.confirmationPreview.args).includes('preview_secret_55'), false);
}));

test('NMCP-TC-079: setSafeElementAttr allowlist & createVisibilityAwarePoller resurrection/rejection guards', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0018', async () => {
  const attrs = new Map();
  const fakeNode = {
    setAttribute(k, v) {
      attrs.set(k, v);
    },
  };
  assert.equal(setSafeElementAttr(fakeNode, 'data-testid', 'ok'), true);
  assert.equal(setSafeElementAttr(fakeNode, 'aria-label', 'Close'), true);
  assert.equal(setSafeElementAttr(fakeNode, 'for', 'mcp-server-name-input'), true);
  assert.equal(setSafeElementAttr(fakeNode, 'id', 'mcp-server-name-input'), true);
  assert.equal(setSafeElementAttr(fakeNode, 'href', 'https://auth.example.com/oauth'), true);
  assert.equal(setSafeElementAttr(fakeNode, 'href', 'javascript:alert(1)'), false);
  assert.equal(setSafeElementAttr(fakeNode, 'href', 'data:text/html,evil'), false);
  assert.equal(setSafeElementAttr(fakeNode, 'onclick', 'alert(1)'), false);
  assert.equal(setSafeElementAttr(fakeNode, 'onerror', 'alert(1)'), false);
  assert.equal(setSafeElementAttr(fakeNode, 'style', 'color:red'), false);
  assert.equal(setSafeElementAttr(fakeNode, 'srcdoc', '<script>1</script>'), false);
  assert.equal(attrs.has('onclick'), false);
  assert.equal(attrs.has('style'), false);
  assert.equal(attrs.get('href'), 'https://auth.example.com/oauth');

  // VisibilityAwarePoller: post-maxAttempts visibility resume must NOT resurrect
  let tickCount = 0;
  const scheduled = new Map();
  let nextId = 1;
  let visible = true;
  const poller = createVisibilityAwarePoller({
    runtime: {
      setTimeout(fn) {
        const id = nextId++;
        scheduled.set(id, fn);
        return id;
      },
      clearTimeout(id) {
        scheduled.delete(id);
      },
      isVisible: () => visible,
    },
    intervalMs: 50,
    maxAttempts: 2,
    onTick: async () => {
      tickCount += 1;
      return false;
    },
  });
  poller.start('srv1');
  for (let i = 0; i < 2; i += 1) {
    const [id, fn] = [...scheduled.entries()][0];
    scheduled.delete(id);
    fn();
    await Promise.resolve();
    await Promise.resolve();
  }
  assert.equal(tickCount, 2);
  visible = false;
  poller.onVisibility(false);
  visible = true;
  poller.onVisibility(true);
  await Promise.resolve();
  assert.equal(tickCount, 2, 'Exhausted poller must not resurrect on visibility resume');

  // VisibilityAwarePoller: onTick rejection must be caught cleanly and stop poller
  let rejectTicks = 0;
  const rejectPoller = createVisibilityAwarePoller({
    runtime: {
      setTimeout(fn) {
        const id = nextId++;
        scheduled.set(id, fn);
        return id;
      },
      clearTimeout(id) {
        scheduled.delete(id);
      },
      isVisible: () => true,
    },
    intervalMs: 50,
    maxAttempts: 3,
    onTick: async () => {
      rejectTicks += 1;
      throw new Error('transient tick failure');
    },
  });
  rejectPoller.start('srv2');
  const [rid, rfn] = [...scheduled.entries()][0];
  scheduled.delete(rid);
  rfn();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rejectTicks, 1);
  assert.equal(scheduled.size, 0);
}));

test('NMCP-TC-080: Extenra v5.0.0 diagnostic consumption, ERR_CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED UI, and adapter hygiene', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0019', async () => {
  // Extenra v5.0.0 structured diagnostic preferred over raw error
  const fakeCtx = {
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: {
      scopes: [{ scopeId: 'antigravity:mcp-config', access: 'rw', actions: ['get-states'] }],
      async read() {
        return { ok: false, status: 'error', reason: 'ERR_CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED' };
      },
      async write() {
        return { ok: false, reason: 'Authorization: Bearer write_secret_321' };
      },
      async invokeAction() {
        return {
          ok: true,
          servers: {
            srv1: {
              status: 'MCP_SERVER_STATUS_ERROR',
              toolCount: 0,
              diagnostic: { code: 'ERR_MCP_AUTH_EXPIRED', safeSummary: 'Authentication expired', redacted: true },
              error: 'raw secret=should_not_appear',
            },
          },
        };
      },
    },
  };
  const hostStore = createHostBridgeConfigStore(fakeCtx);
  await assert.rejects(
    () => hostStore.readGlobalConfig(),
    (err) => err?.code === ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED
  );
  const writeRes = await hostStore.writeGlobalConfig({ rawText: '{}', expectedSha256: null });
  assert.equal(writeRes.ok, false);
  assert.equal(writeRes.error.includes('write_secret_321'), false);

  const inspector = createHostBridgeRuntimeInspector(fakeCtx);
  const rt = await inspector.inspectRuntime();
  assert.equal(rt.servers.srv1.diagnostic.code, 'ERR_MCP_AUTH_EXPIRED');
  assert.equal(rt.servers.srv1.error, 'Authentication expired');

  const pres = resolveRuntimeStatusPresentation({ disabled: false, runtime: rt.servers.srv1 }, (k) => k);
  assert.equal(pres.errorText, 'Authentication expired');

  // Quick Panel schema renders Desktop recovery alert in KO & EN
  const qpKo = buildQuickPanelSchema({
    snapshot: null,
    mode: CONFIG_STORE_MODES.HOST_BRIDGE,
    surface: ADDON_SURFACES.REMOTE_WEB,
    lang: 'ko',
    remoteBridgeConnected: true,
    configCorruptDesktopRecovery: true,
  });
  assert.equal(qpKo.state.configCorruptDesktopRecovery, true);
  assert.equal(qpKo.state.hasError, false);
  assert.ok(qpKo.tree.children.some((c) => c.id === 'mcp-config-corrupt-desktop-alert'));

  // Static hygiene checks across adapters & styles
  const fsStoreSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/adapters/fs-config-store.mjs'), 'utf8');
  assert.equal(fsStoreSrc.includes('existsSync'), false);
  assert.equal(fsStoreSrc.includes('Atomics.wait'), false);

  const httpAppSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/adapters/sidecar/http-app.mjs'), 'utf8');
  assert.equal(httpAppSrc.includes('readFileSync'), false);
  assert.equal(httpAppSrc.includes('req.connection'), false);

  const css = buildNativePanelCss();
  assert.ok(css.includes('.mcp-empty, .mcp-empty-row'));
  assert.ok(css.includes('@media (max-width: 420px)'));

  const bundleEntrySrc = fs.readFileSync(path.join(ROOT_DIR, 'bundle/renderer/index.js'), 'utf8');
  assert.ok(bundleEntrySrc.includes('runtime.whenDomReady()'));

  // Desktop server splits 400 invalid JSON vs 500 handler error
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agymcp-v600-'));
  const desktop = await startDesktopMcpServer({ homeDir: tmpHome, port: 0 });
  try {
    const badJsonRes = await fetch(`http://127.0.0.1:${desktop.port}/api/snapshot`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sidecar-token': desktop.token,
        Origin: `http://127.0.0.1:${desktop.port}`,
      },
      body: '{invalid-json',
    });
    assert.equal(badJsonRes.status, 400);

    // fs-config-store O_NOFOLLOW + zero existsSync round-trip
    const cfgPath = path.join(tmpHome, '.gemini', 'config', 'mcp_config.json');
    const fsStore = createFsConfigStore({ globalConfigPath: cfgPath, backupDir: path.join(tmpHome, 'bkp') });
    const r0 = await fsStore.readGlobalConfig();
    assert.equal(r0.exists, false);
    const w1 = await fsStore.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: null });
    assert.equal(w1.ok, true);
    const r1 = await fsStore.readGlobalConfig();
    assert.equal(r1.exists, true);
    assert.equal(r1.sha256, w1.sha256);
  } finally {
    await desktop.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
}));


test('NMCP-TC-081: Multi-@ authority redaction, percent-encoded path/hash userinfo, expanded HTTP query validation, saveRawJson preview masking, duplicate query restoration, and frozen OAuth/QuickPanel enums', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0020', async () => {
  // Non-HTTP opaque scheme followed by embedded URL with multi-@ credentials must redact userinfo
  const opaqueEmbedded = redactUrl('mailto:foo@bar.com and https://u:p@ss@host.example/x');
  assert.equal(opaqueEmbedded.includes('p@ss'), false);
  assert.equal(opaqueEmbedded.includes('u:'), false);
  assert.equal(opaqueEmbedded.includes('host.example/x'), true);

  // Multi-@ password in embedded URL authority must redact through the last @ before host
  const multiAt = redactUrl('https://proxy.example.com/fetch/https://alice:sec@ret123@internal.local/api');
  assert.equal(multiAt.includes('ret123'), false);
  assert.equal(multiAt.includes('alice'), false);
  assert.equal(multiAt.includes('internal.local/api'), true);

  // Percent-encoded embedded URL userinfo in pathname and hash
  const encPath = redactUrl('https://proxy.example.com/fetch/https%3A%2F%2Fadmin%3ASuperSecret123%40internal.local/v1');
  assert.equal(encPath.includes('SuperSecret123'), false);
  assert.equal(encPath.includes('admin'), false);
  const encHash = redactUrl('https://proxy.example.com/app#https%3A%2F%2Fadmin%3AHashSecret999%40internal.local/cb');
  assert.equal(encHash.includes('HashSecret999'), false);

  // Expanded non-loopback cleartext http:// credential query param blocking
  for (const param of ['api-key=abc', 'jwt=eyJhbGciOiJIUzI1NiJ9', 'cookie=sid', 'session_id=xyz', 'bearer=tok']) {
    const v = validateServerSpec({ serverUrl: `http://remote.example.com/mcp?${param}` });
    assert.equal(v.ok, false, `Expected non-loopback http://?${param} to be blocked`);
  }

  // Prefixed CLI flags and non-sensitive extension strings with embedded URLs/headers/KVs
  const redactedSpec = redactServerSpec({
    command: 'npx',
    args: ['--github-token', 'ghp_secret_arg_123', '--custom-api-key', 'key_secret_456', '--verbose'],
    customNote: 'https://user:ext_secret_789@internal.local/api?token=ext_tok_000',
    customHeader: 'Authorization: Bearer ext_bearer_111',
  });
  assert.equal(JSON.stringify(redactedSpec).includes('ghp_secret_arg_123'), false);
  assert.equal(JSON.stringify(redactedSpec).includes('key_secret_456'), false);
  assert.equal(JSON.stringify(redactedSpec).includes('ext_secret_789'), false);
  assert.equal(JSON.stringify(redactedSpec).includes('ext_tok_000'), false);
  assert.equal(JSON.stringify(redactedSpec).includes('ext_bearer_111'), false);
  assert.equal(redactedSpec.args.includes('--verbose'), true);

  // saveRawJson confirmationPreview redacts command and args credentials, and duplicate query keys restore per-occurrence
  let storedRaw = JSON.stringify({
    mcpServers: {
      dup_http: {
        serverUrl: 'https://gateway.example.com/mcp?token=FIRST_SECRET&token=SECOND_SECRET',
      },
    },
  });
  let sha = 'sha-dup-1';
  const store = {
    async readGlobalConfig() {
      return { exists: true, rawText: storedRaw, sha256: sha, displayPath: 'mem://mcp_config.json' };
    },
    async writeGlobalConfig({ rawText }) {
      storedRaw = rawText;
      sha = 'sha-dup-2';
      return { ok: true, sha256: sha };
    },
    async readPluginConfigs() {
      return [];
    },
    async readLegacyConfig() {
      return { exists: false, rawText: '', displayPath: '' };
    },
  };
  const service = new McpManagerService({ configStore: store });
  const snap = await service.getSnapshot({ includeRawText: false });
  const dupSrv = snap.globalConfig.servers.find((s) => s.name === 'dup_http');
  const maskedUrl = dupSrv.url || dupSrv.endpoint || dupSrv.spec?.serverUrl;
  assert.equal(maskedUrl.includes('FIRST_SECRET'), false);
  assert.equal(maskedUrl.includes('SECOND_SECRET'), false);

  const upDup = await service.upsertServer({
    name: 'dup_http',
    originalName: 'dup_http',
    spec: { serverUrl: maskedUrl },
    expectedSha256: sha,
  });
  assert.equal(upDup.ok, true);
  const savedDup = JSON.parse(storedRaw).mcpServers.dup_http;
  const restoredUrl = savedDup.serverUrl || savedDup.url || '';
  assert.equal(restoredUrl.includes('FIRST_SECRET'), true);
  assert.equal(restoredUrl.includes('SECOND_SECRET'), true);

  const rawConfirm = await service.saveRawJson({
    rawText: JSON.stringify({
      mcpServers: {
        cli_raw: {
          command: 'npx',
          args: ['--github-token', 'RAW_CLI_SECRET_999', '--token=RAW_EQ_SECRET_888'],
        },
      },
    }),
    expectedSha256: sha,
    confirmStdio: false,
  });
  assert.equal(rawConfirm.ok, false);
  assert.equal(rawConfirm.code, ERROR_CODES.CONFIRMATION_REQUIRED);
  const previewJson = JSON.stringify(rawConfirm.confirmationPreview);
  assert.equal(previewJson.includes('RAW_CLI_SECRET_999'), false);
  assert.equal(previewJson.includes('RAW_EQ_SECRET_888'), false);

  // Frozen OAuth redirect/paste mode constants
  assert.equal(OAUTH_SIGN_IN_MODES.REDIRECT, 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT');
  assert.equal(OAUTH_SIGN_IN_MODES.PASTE, 'PLUGIN_AUTH_SIGN_IN_MODE_PASTE');
  assert.equal(QUICK_PANEL_ACTIONS.REFRESH_SERVER, 'refresh-server');
}));

test('NMCP-TC-082: redactUrl redacts percent-encoded and double-encoded userinfo across opaque schemes and nested HTTP paths', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0021', () => {
  const redTeamCases = [
    {
      input: 'mailto:a@b.com https://user%3Apass%40host.example/x',
      forbidden: ['user', 'pass', '%3A', '%40'],
      mustKeep: ['mailto:a@b.com', 'host.example/x'],
    },
    {
      input: 'data:text/plain,https://user%3Apass%40host/x',
      forbidden: ['user', 'pass', '%3A', '%40'],
      mustKeep: ['data:text/plain,', 'host/x'],
    },
    {
      input: 'urn:isbn:1234 http://admin%3Asecret123%40db.internal/x',
      forbidden: ['admin', 'secret123', '%3A', '%40'],
      mustKeep: ['urn:isbn:1234', 'db.internal/x'],
    },
    {
      input: 'tel:+1234 wss://tok%40ws.example/stream',
      forbidden: ['tok', '%40'],
      mustKeep: ['tel:+1234', 'ws.example/stream'],
    },
    {
      input: 'mailto:a@b.com https://user%253Apass%2540host.example/x',
      forbidden: ['user', 'pass', '%253A', '%2540'],
      mustKeep: ['mailto:a@b.com', 'host.example/x'],
    },
    {
      input: 'https://proxy.example.com/fetch/https://user%3Apass%40internal.local/api',
      forbidden: ['user', 'pass', '%3A', '%40'],
      mustKeep: ['https://proxy.example.com/fetch/', 'internal.local/api'],
    },
    {
      input: 'https://proxy.example.com/fetch/https%3A%2F%2Fuser%3Apass%40internal.local%2Fapi',
      forbidden: ['user', 'pass', '%40'],
      mustKeep: ['https://proxy.example.com/fetch/', 'internal.local'],
    },
    {
      input: 'https://proxy.example.com/fetch/https%3A//user%3Apass%40internal.local/api',
      forbidden: ['user', 'pass', '%40'],
      mustKeep: ['https://proxy.example.com/fetch/', 'internal.local/api'],
    },
    {
      input: 'https://proxy.example.com/fetch/https:%2F%2Fuser%3Apass%40internal.local/api',
      forbidden: ['user', 'pass', '%40'],
      mustKeep: ['https://proxy.example.com/fetch/', 'internal.local/api'],
    },
    {
      input: 'https://user%253Apass%2540host.example/x?bad=%ZZ&token=secret123',
      forbidden: ['user', 'pass', 'secret123', '%2540'],
      mustKeep: ['host.example/x'],
    },
    {
      input: 'data:text/plain,https%253A%252F%252Falice%253Abob99%2540vault.internal%252Fsecret',
      forbidden: ['alice', 'bob99', '%2540'],
      mustKeep: ['data:text/plain,', 'vault.internal'],
    },
    {
      input: "https://user:pa'ss%40host.example/x",
      forbidden: ['user', "pa'ss", '%40'],
      mustKeep: ['host.example/x'],
    },
  ];

  for (const tc of redTeamCases) {
    const out = redactUrl(tc.input);
    for (const secret of tc.forbidden) {
      assert.equal(out.includes(secret), false, `redactUrl leaked ${secret} in ${out} (input: ${tc.input})`);
    }
    for (const kept of tc.mustKeep) {
      assert.equal(out.includes(kept), true, `redactUrl over-redacted ${kept} in ${out} (input: ${tc.input})`);
    }
    assert.equal(out.includes('REDACTED'), true, `redactUrl must emit REDACTED marker for ${tc.input}: ${out}`);
  }
}));
