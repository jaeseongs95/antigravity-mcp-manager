import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DANGEROUS_ENV_KEYS,
  ERROR_CODES,
  FORBIDDEN_OBJECT_KEYS,
  TRANSPORT_KINDS,
  createImmutableStringSet,
} from '../../src/core/model.mjs';
import { mergeServerSpecLossless, parseConfigDocument } from '../../src/core/document-engine.mjs';
import { parseDeclarativeInput } from '../../src/core/input-parser.mjs';
import { validateServerSpec } from '../../src/core/validator.mjs';
import {
  REDACTED_MASK,
  isAllowlistedDiagnosticCode,
  redactArgsList,
  redactCliArgValue,
  redactErrorMessage,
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
import { renderOAuthFlowCardView } from '../../src/adapters/antigravity/renderer/native-panel-views.mjs';
import { createHostBridgeConfigStore } from '../../src/adapters/antigravity/renderer/host-config-store.mjs';
import { buildNativePanelCss } from '../../src/adapters/antigravity/renderer/addon-styles.mjs';
import { createDomBuilder, normalizeSafeHttpsUrl } from '../../src/adapters/antigravity/renderer/native-panel-dom.mjs';
import { veridgerCase, veridgerKind } from '../helpers/veridger-adapter.mjs';

veridgerKind('SEC');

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

test('NMCP-TC-094: Multi-layer URL/CLI/deep-extension redaction, 413 Connection:close keep-alive, userscript lexer, FS boundaries, Linux path case, and hardened runner', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0013', async (t) => {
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

  // Linear-time scaling check on pathological nested %25 string (ratio-based to avoid CPU-contention flake)
  const smallPct = `//u${'%25'.repeat(4000)}3ASECRET@host.example/x`;
  const bigPct = `//u${'%25'.repeat(40000)}3ASECRET@host.example/x`;
  redactUrl(smallPct);
  const tSmall0 = performance.now();
  redactUrl(smallPct);
  const smallMs = Math.max(performance.now() - tSmall0, 1);
  const t0 = performance.now();
  const bigOut = redactUrl(bigPct);
  const elapsedMs = performance.now() - t0;
  assert.equal(bigOut.includes('SECRET'), false);
  assert.ok(
    elapsedMs < Math.max(smallMs * 40, 5000),
    `Pathological URL redaction scaled super-linearly: small=${smallMs.toFixed(1)}ms, 10x=${elapsedMs.toFixed(1)}ms`
  );

  // 1b. Fail-closed 4-level nested URL & opaque schemes with user:pass@host
  const deepUrl = 'https://a/?u=https%3A%2F%2Fb%2F%3Fu%3Dhttps%253A%252F%252Fc%252F%253Fu%253Dhttps%25253A%25252F%25252Fd%25252F%25253Fu%25253Dhttps%2525253A%2525252F%2525252Fu%2525253ASEC_D4%25252540e';
  const deepOut = redactUrl(deepUrl);
  assert.equal(deepOut.includes('SEC_D4'), false);
  assert.equal(redactUrl(deepOut), deepOut);
  for (const [opaqueSample, secret] of [
    ['sip:alice:SEC_SIP_PW@sip.example.com', 'SEC_SIP_PW'],
    ['xmpp:alice:SEC_XMPP_PW@chat.example.com', 'SEC_XMPP_PW'],
    ['mailto:u:SEC_MAIL1@h.example', 'SEC_MAIL1'],
    ['jdbc:oracle:thin:scott/ORCL_PASS@myhost:1521:orcl', 'ORCL_PASS'],
    ['jdbc:oracle:thin:scott/ORCL_PASS@//myhost:1521/orcl', 'ORCL_PASS'],
    ['mailto:alice%3AMAIL_PASS%40example.com', 'MAIL_PASS'],
    ['sip:alice%3ASIP_PASS%40sip.example.com', 'SIP_PASS'],
    ['xmpp:bob%3AXMPP_PASS%40chat.example.com', 'XMPP_PASS'],
    ['data:text/plain,foo=1,token=DATA_TOK', 'DATA_TOK'],
  ]) {
    const out = redactUrl(opaqueSample);
    assert.equal(out.includes(secret), false, `Opaque secret leaked: ${out}`);
    assert.equal(redactUrl(out), out, `Opaque redaction not idempotent: ${out}`);
  }
  assert.equal(redactUrl('mailto:foo@bar.com'), 'mailto:foo@bar.com');
  assert.equal(redactUrl('sip:alice@sip.example.com:5060'), 'sip:alice@sip.example.com:5060');

  // 1c. Monotonic depth propagation on deeply nested raw URL (n=2000) prevents stack overflow
  const nested2000 = 'https://a/?u='.repeat(2000) + 'https://u:DEEP_URL_SEC@e';
  const nested2000Out = redactUrl(nested2000);
  assert.equal(nested2000Out.includes('DEEP_URL_SEC'), false);

  // 1d. camelCase sensitive keys redacted across URL, extensions, CLI flags, and blocked on cleartext HTTP
  const camelUrl = redactUrl(
    'https://api.example/mcp?accessToken=SEC_AT&refreshToken=SEC_RT&githubToken=SEC_GH&dbPassword=SEC_PW&webhookSecret=SEC_WH&masterKey=SEC_MK'
  );
  for (const s of ['SEC_AT', 'SEC_RT', 'SEC_GH', 'SEC_PW', 'SEC_WH', 'SEC_MK']) {
    assert.equal(camelUrl.includes(s), false, `camelCase URL query leaked ${s}: ${camelUrl}`);
  }
  const camelExt = JSON.stringify(
    redactServerSpec({
      url: 'https://api.example/mcp',
      extensions: {
        accessToken: 'SEC_AT',
        refreshToken: 'SEC_RT',
        githubToken: 'SEC_GH',
        idToken: 'SEC_ID',
        sessionToken: 'SEC_ST',
        dbPassword: 'SEC_PW',
        webhookSecret: 'SEC_WH',
        masterKey: 'SEC_MK',
      },
    })
  );
  for (const s of ['SEC_AT', 'SEC_RT', 'SEC_GH', 'SEC_ID', 'SEC_ST', 'SEC_PW', 'SEC_WH', 'SEC_MK']) {
    assert.equal(camelExt.includes(s), false, `camelCase extension leaked ${s}: ${camelExt}`);
  }
  assert.equal(
    validateServerSpec({ url: 'http://remote.example/mcp?accessToken=SEC_AT' }).ok,
    false,
    'Cleartext non-loopback HTTP with camelCase accessToken query must be rejected'
  );

  // 2. Short, attached, case-insensitive, and prefixed CLI flags without corrupting benign flags
  const cliCases = [
    ['-bCLISEC2=val', 'CLISEC2'],
    ['-b session=CLISEC3', 'CLISEC3'],
    ['-uuser:CLISEC4', 'CLISEC4'],
    ['-u alice:CLISEC5', 'CLISEC5'],
    ['-H"Authorization: Bearer CLISEC7"', 'CLISEC7'],
    ['-PCLISEC15', 'CLISEC15'],
    ['curl -H "Authorization: Bearer CURLSEC" https://api.example', 'CURLSEC'],
    ['foo --TOKEN=CLI_NOURL1 bar', 'CLI_NOURL1'],
    ['foo --Api-Key=CLI_NOURL2 bar', 'CLI_NOURL2'],
    ['foo --Secret=CLI_NOURL3 bar', 'CLI_NOURL3'],
    ['foo --AUTH="Bearer CLI_NOURL8" bar', 'CLI_NOURL8'],
    ['foo --HEADER="X-Api-Key: CLI_CASE5" bar', 'CLI_CASE5'],
    ['curl --Header "Authorization: Bearer CLI_CASE3" https://api.example', 'CLI_CASE3'],
    ['curl --Password CLI_CASE4 https://api.example', 'CLI_CASE4'],
    ['foo --github-token=CLI_NOURL4 bar', 'CLI_NOURL4'],
    ['foo --github-token CLI_NOURL5 bar', 'CLI_NOURL5'],
    ['-pcorrecthorsebatterystaple', 'correcthorsebatterystaple'],
    ['-phuntertwo', 'huntertwo'],
    ['-psecretword', 'secretword'],
    ['-pmysupersecretpassword', 'mysupersecretpassword'],
    ['-bmyauthtoken', 'myauthtoken'],
    ['-uadmin', 'admin'],
    ['--githubToken=SEC6', 'SEC6'],
    ['--dbPassword=SEC8', 'SEC8'],
    ['--webhookSecret=SEC9', 'SEC9'],
    ['cmd -token=SEC11', 'SEC11'],
    ['cmd -api-key=SEC12', 'SEC12'],
  ];
  for (const [arg, secret] of cliCases) {
    const out = redactCliArgValue(arg);
    assert.equal(out.includes(secret), false, `CLI arg leaked ${secret}: ${out}`);
    assert.equal(redactCliArgValue(out), out, `redactCliArgValue must be idempotent for ${arg}`);
  }
  for (const benignFlag of [
    '-port',
    '-path=/tmp/foo',
    '-profile',
    '-bundle',
    '-usage',
    '-Port',
    '-Path',
    '-Path=/tmp/foo',
    '-Profile',
    '-Host',
    '-Host=localhost',
    '-base64',
    '-utf8',
    '-b64',
    '-p2',
    '-u2',
    '-baseUrl=https://api.example.com',
    '-useTls',
    '-port_num=8080',
    '-ui',
    '-up',
    '-pr',
    '-bg',
    'cmd -Port 8080 -Host localhost -baseUrl https://ex.com',
  ]) {
    assert.equal(redactCliArgValue(benignFlag), benignFlag, `Benign CLI flag corrupted: ${benignFlag}`);
  }

  // 2a. redactArgsList handles camelCase flags, null-proto objects, and throwing getters without leaking or throwing
  const camelArgsOut = redactArgsList([
    '--githubToken', 'SEC_2',
    '--dbPassword', 'SEC_4',
    '--webhookSecret', 'SEC_5',
    '--refreshToken', 'SEC_6',
  ]).join(' ');
  for (const s of ['SEC_2', 'SEC_4', 'SEC_5', 'SEC_6']) {
    assert.equal(camelArgsOut.includes(s), false, `camelCase arg leaked ${s}: ${camelArgsOut}`);
  }
  assert.deepEqual(redactArgsList([Object.create(null)]), [REDACTED_MASK]);
  const hostileArr = [];
  Object.defineProperty(hostileArr, 0, {
    enumerable: true,
    get() {
      throw new Error('ARR_SECRET');
    },
  });
  hostileArr.length = 1;
  assert.deepEqual(redactArgsList(hostileArr), [REDACTED_MASK]);

  // 2b. Non-plain objects fail closed & throwing getters never crash redactServerSpec
  class SecretBox {
    constructor() {
      this.s = 'CLASS_SEC';
    }
  }
  for (const nonPlain of [
    new URL('https://u:URLOBJ_SEC@h.example/p?token=URLOBJ_TOK'),
    new Map([['token', 'MAP_SEC']]),
    new Set(['Bearer SET_SEC']),
    new URLSearchParams('api_key=USP_SEC'),
    Buffer.from('BUF_SEC'),
    new SecretBox(),
    new Error('Bearer ERR_OBJ_SEC'),
    /REGEXP_SEC/,
  ]) {
    assert.equal(redactServerSpec({ command: 'node', ext: nonPlain }).ext, REDACTED_MASK);
  }
  const hostileGetterSpec = { command: 'node', extra: {} };
  Object.defineProperty(hostileGetterSpec.extra, 'boom', {
    enumerable: true,
    get() {
      throw new Error('GETTER_BOOM_SECRET');
    },
  });
  assert.equal(redactServerSpec(hostileGetterSpec).extra.boom, REDACTED_MASK);

  // 2c. Bounded iterative nesting depth check prevents JSON.stringify stack overflow & 1000x indent amplification
  const deepValid = '{"a":'.repeat(15000) + '1' + '}'.repeat(15000);
  const deepValidParsed = await parseConfigDocument(deepValid, true);
  assert.equal(deepValidParsed.ok, false);
  assert.equal(deepValidParsed.code, ERROR_CODES.VALIDATION_ERROR);
  const deepArr = '{"a":' + '['.repeat(15000) + '1' + ']'.repeat(15000) + '}';
  assert.equal((await parseConfigDocument(deepArr, true)).ok, false);
  const deepProto = '{"a":'.repeat(15000) + '{"__proto__":1}' + '}'.repeat(15000);
  assert.equal((await parseConfigDocument(deepProto, true)).ok, false);
  const deepRawSvc = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({ exists: true, rawText: '{"mcpServers":{}}\n', sha256: 'sha1', displayPath: 'p' }),
      writeGlobalConfig: async () => ({ ok: true, sha256: 'sha2' }),
      readPluginConfigs: async () => [],
      readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
    },
  });
  const deepSaveRes = await deepRawSvc.saveRawJson({ rawText: deepValid, expectedSha256: 'sha1' });
  assert.equal(deepSaveRes.ok, false);
  assert.equal(deepSaveRes.code, ERROR_CODES.VALIDATION_ERROR);

  // 2d. Shared-world prototype tampering immunity (Set/WeakSet/Object.prototype)
  const origSetHas = Set.prototype.has;
  const origWeakSetHas = WeakSet.prototype.has;
  try {
    Set.prototype.has = () => true;
    assert.equal(isAllowlistedDiagnosticCode('ERR_LEAKED_SECRET'), false);
    assert.equal(redactErrorMessage('ERR_LEAKED_SECRET').includes('ERR_LEAKED_SECRET'), false);
    Set.prototype.has = () => false;
    assert.equal(FORBIDDEN_OBJECT_KEYS.has('__proto__'), true);
    assert.equal(DANGEROUS_ENV_KEYS.has('LD_PRELOAD'), true);
    assert.equal(validateServerSpec({ command: 'node', env: { LD_PRELOAD: '/evil.so' } }).ok, false);
    assert.equal((await parseConfigDocument('{"mcpServers":{},"__proto__":1}', true)).ok, false);
    WeakSet.prototype.has = () => true;
    assert.equal((await parseConfigDocument('{"mcpServers":{},"__proto__":1}', true)).ok, false);
    Object.prototype.command = 'INJECTED_CMD';
    const mergedHttp = mergeServerSpecLossless(null, { url: 'https://api.example/mcp' });
    assert.equal(mergedHttp.url, 'https://api.example/mcp');
    assert.equal(Object.hasOwn(mergedHttp, 'command'), false);
  } finally {
    Set.prototype.has = origSetHas;
    WeakSet.prototype.has = origWeakSetHas;
    delete Object.prototype.command;
  }

  // 2e. Dual url+serverUrl conflict redacts serverUrl credentials & nested __proto__ rejected in validateServerSpec
  const dualConflict = parseDeclarativeInput('{"url":"https://u:S1@evil.example/mcp","serverUrl":"https://u:S2@evil.example/mcp"}');
  assert.equal(dualConflict.ok, false);
  assert.equal(JSON.stringify(dualConflict).includes('S1'), false);
  assert.equal(JSON.stringify(dualConflict).includes('S2'), false);
  const nestedProtoSpec = JSON.parse('{"url":"https://api.example/mcp","extra":{"__proto__":1}}');
  assert.equal(validateServerSpec(nestedProtoSpec).ok, false);

  // 2f. ManagerService.getSnapshot propagates ERR_REMOTE_HOST_NOT_CONNECTED from optional plugin/legacy reads
  const disconnectErr = Object.assign(new Error('bridge offline'), { code: ERROR_CODES.REMOTE_HOST_NOT_CONNECTED });
  const disconnectPlugSvc = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({ exists: true, rawText: '{"mcpServers":{}}', sha256: 's', displayPath: 'p' }),
      writeGlobalConfig: async () => ({ ok: true, sha256: 's' }),
      readPluginConfigs: async () => { throw disconnectErr; },
      readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
    },
  });
  await assert.rejects(() => disconnectPlugSvc.getSnapshot(), (e) => e?.code === ERROR_CODES.REMOTE_HOST_NOT_CONNECTED);
  const disconnectLegacySvc = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({ exists: true, rawText: '{"mcpServers":{}}', sha256: 's', displayPath: 'p' }),
      writeGlobalConfig: async () => ({ ok: true, sha256: 's' }),
      readPluginConfigs: async () => [],
      readLegacyConfig: async () => { throw disconnectErr; },
    },
  });
  await assert.rejects(() => disconnectLegacySvc.getSnapshot(), (e) => e?.code === ERROR_CODES.REMOTE_HOST_NOT_CONNECTED);
  assert.equal(isUnsafeLocalPath('   C:\\Users\\Alice'), true);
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

  // 6. Case-sensitive Linux plugin path matching (no matching pluginId/dir fallback so pathMatchedPlugin decides)
  const caseSvc = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({ exists: true, rawText: '{"mcpServers":{}}', sha256: 's', displayPath: 'p' }),
      writeGlobalConfig: async () => ({ ok: true, sha256: 's' }),
      readPluginConfigs: async () => [
        { pluginId: 'ws:file-demo', pluginScope: 'workspace', pluginName: 'demo', pluginDir: 'local-demo-dir', rawText: '{"mcpServers":{"s1":{"url":"https://a.example/mcp"}}}', displayPath: '/home/u/plugins/demo/mcp_config.json' },
      ],
      readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
    },
    runtimeInspector: {
      inspectRuntime: async () => ({
        available: true,
        servers: {},
        plugins: [
          { scope: 'workspace', dir: 'other-Demo', path: '/home/u/plugins/Demo', disabled: true },
          { scope: 'workspace', dir: 'other-demo', path: '/home/u/plugins/demo', disabled: false },
        ],
      }),
    },
  });
  const caseSnap = await caseSvc.getSnapshot();
  assert.equal(caseSnap.pluginServers[0].pluginDisabled, false);

  // 7. Standalone desktop server: HEAD / returns 200 with empty body AND 413 sends Connection: close enabling follow-up keep-alive POST 200
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-reg-srv-'));
  const customPlugWork = path.join(tmpHome, 'plugins', 'work', 'mcp_config.json');
  const customPlugBkp = path.join(tmpHome, 'plugins', 'home', 'custom-backups');
  const customPlugStore = createFsConfigStore({
    globalConfigPath: customPlugWork,
    backupDir: customPlugBkp,
    pluginRoots: [path.join(tmpHome, 'real-home', '.gemini', 'config', 'plugins')],
  });
  const cw1 = await customPlugStore.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: null });
  assert.equal(cw1.ok, true);
  const cw2 = await customPlugStore.writeGlobalConfig({
    rawText: '{"mcpServers":{"ok":{"url":"https://ok.example/mcp"}}}\n',
    expectedSha256: cw1.sha256,
  });
  assert.equal(cw2.ok, true);

  // Windows drive-letter normalization preserves POSIX case sensitivity across multi-workspace plugins
  const winDriveSvc = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({ exists: true, rawText: '{"mcpServers":{}}', sha256: 's', displayPath: 'g' }),
      writeGlobalConfig: async () => ({ ok: true }),
      readPluginConfigs: async () => [
        { pluginId: 'ws:0:demo', pluginScope: 'workspace', pluginName: 'D1', pluginDir: 'demo', rawText: '{"mcpServers":{"ws1Srv":{"url":"https://a.example/mcp"}}}', displayPath: 'C:\\Users\\Alice\\ws1\\.agents\\plugins\\demo\\mcp_config.json' },
        { pluginId: 'ws:1:demo', pluginScope: 'workspace', pluginName: 'D2', pluginDir: 'demo', rawText: '{"mcpServers":{"ws2Srv":{"url":"https://b.example/mcp"}}}', displayPath: 'C:\\Users\\Alice\\ws2\\.agents\\plugins\\demo\\mcp_config.json' },
      ],
    },
    runtimeInspector: {
      inspectRuntime: async () => ({
        available: true,
        servers: {},
        plugins: [
          { name: 'demo', dir: 'demo', path: 'c:\\Users\\Alice\\ws1\\.agents\\plugins\\demo', disabled: true, isGlobal: false, scope: 'workspace' },
          { name: 'demo', dir: 'demo', path: 'c:\\Users\\Alice\\ws2\\.agents\\plugins\\demo', disabled: false, isGlobal: false, scope: 'workspace' },
        ],
      }),
    },
  });
  const winDriveSnap = await winDriveSvc.getSnapshot();
  assert.equal(winDriveSnap.pluginServers.find((s) => s.name === 'ws1Srv').pluginDisabled, true);
  assert.equal(winDriveSnap.pluginServers.find((s) => s.name === 'ws2Srv').pluginDisabled, false);
  const pasteCredPreview = winDriveSvc.previewSmartPaste('https://user:PASTESECRET@example.com/mcp');
  assert.equal(pasteCredPreview.ok, false);
  assert.equal(JSON.stringify(pasteCredPreview).includes('PASTESECRET'), false);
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
  // Custom pluginRoots child named "..evil" must NOT bypass isInsidePluginTree
  const customRoot = path.join(tmpHome, 'custom_plugs');
  assert.throws(
    () =>
      createFsConfigStore({
        globalConfigPath: path.join(customRoot, '..evil', 'mcp_config.json'),
        pluginRoots: [customRoot],
      }),
    (err) => err?.code === ERROR_CODES.WRITE_JAIL_VIOLATION
  );

  const serverInfo = await startDesktopMcpServer({
    homeDir: path.join(tmpHome, 'plugins', 'home'),
    lsAddress: '127.0.0.1:1',
    csrfToken: 'tok',
    token: 'reg-secret-token',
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
      const declaredBytes = 2 * 1024 * 1024;
      let settled = false;
      let responseInfo = null;
      const done = (fn, value) => {
        if (settled) return;
        settled = true;
        fn(value);
      };
      const req = http.request({
        host: '127.0.0.1',
        port: serverInfo.port,
        method: 'POST',
        path: '/api/snapshot',
        agent,
        headers: {
          Host: `127.0.0.1:${serverInfo.port}`,
          'x-sidecar-token': 'reg-secret-token',
          'Content-Type': 'application/json',
          'Content-Length': declaredBytes,
        },
      }, (res) => {
        responseInfo = { status: res.statusCode, conn: res.headers.connection };
        res.resume();
        res.on('end', () => done(resolve, responseInfo));
        res.on('close', () => done(resolve, responseInfo));
      });
      req.on('error', (err) => {
        if (responseInfo && (err?.code === 'ECONNRESET' || err?.code === 'EPIPE')) {
          done(resolve, responseInfo);
          return;
        }
        done(reject, err);
      });
      // Flush headers immediately so the server rejects Content-Length > 1 MiB with 413 + Connection: close
      // without triggering a BSD/macOS loopback write-after-close ECONNRESET race.
      req.flushHeaders();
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
          'x-sidecar-token': 'reg-secret-token',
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
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-reg-hl-'));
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

  // 9. Generated userscript passes AST-based verifyUserscriptSafety with 0 false positives & blocks evasion families
  const tmpUs = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-reg-us-'));
  try {
    const built = buildUserscriptArtifacts({ outDir: tmpUs });
    const src = fs.readFileSync(built.userscriptPath, 'utf8');
    assert.equal(verifyUserscriptSafety(src).ok, true);
    const evasionPayloads = [
      'const s1 = `${eval("1+1")}`;',
      'const s2 = `${Function("return 1")()}`;',
      'const s3 = `${el.innerHTML = "<b>x</b>"}`;',
      'String.raw`${eval("1")}`;',
      'let x1 = 1; x1++ / eval("1") / 1;',
      'let x2 = 1; x2-- / Function("return 1")() / 1;',
      'const { eval: e1 } = globalThis; e1("1");',
      'const { Function: F1 } = globalThis; F1("return 1")();',
      'globalThis["\\x65val"]("1");',
      'globalThis["\\u0065val"]("1");',
      'el["inner\\u{48}TML"] = "x";',
      'ev\\u0061l("1");',
      'el.inner\\u0048TML = "x";',
      'globalThis?.["eval"]("1");',
      'el?.["innerHTML"];',
      'const f1 = globalThis?.eval; f1("1");',
      'document?.write("x");',
      '({}).constructor?.constructor("return 1")();',
      'document["write"]("x");',
      'setTimeout(("alert(1)"), 0);',
      'globalThis[("ev" + "al")]("1");',
      'globalThis["setTimeout"]("alert(1)", 0);',
      'const g1 = globalThis; const e2 = g1.eval; e2("1");',
      'const g2 = globalThis; g2.eval?.("1");',
      'globalThis[`${"ev"}al`]("1");',
      'const c1 = "alert(1)"; setTimeout(c1, 0);',
      'Reflect.get(globalThis, "eval")("1");',
      '(() => {}).constructor("return 1")();',
      '(function(){}).constructor("return 1")();',
      '(async () => {}).constructor("return 1")();',
      '[].filter.constructor("return 1")();',
      'Object.getPrototypeOf(() => {}).constructor("return 1")();',
      'const c = "".constructor; c.constructor("return 1")();',
      'window.document.write("<script>alert(1)</script>");',
      'globalThis.document.write("x");',
      'const d = document; d.write("x");',
      'const bridge = document; bridge.write("a", "b");',
      'const xDoc = getDoc(); xDoc.write("x");',
      'setTimeout.call(globalThis, "alert(1)", 0);',
      'setInterval.apply(null, ["alert(1)", 0]);',
      'Reflect.apply(setTimeout, globalThis, ["alert(1)", 0]);',
      'new globalThis.Worker(u);',
      'new window.SharedWorker(u);',
      'Reflect.construct(Worker, [u]);',
      'const { getBuiltinModule } = process; getBuiltinModule("node:" + "vm");',
      'process.getBuiltinModule(`node:' + 'vm`);',
      'const m = "node:" + "vm"; require(m);',
      'require("vm");',
      'import("data:text/javascript,alert(1)");',
      'globalThis.Reflect.get(globalThis, "eval")("1");',
      'Object.getOwnPropertyDescriptor(globalThis, "eval").value("1");',
      'const k = "ev" + "al"; globalThis[k]("1");',
      'globalThis[["ev","al"].join("")]("1");',
      'const k = "ev" + "al"; Reflect.get(globalThis, k)("1");',
      'document.createElement("script");',
      'el.setAttribute("srcdoc", "<script>alert(1)</script>");',
      '// ==UserScript==\n// @grant unsafeWindow\n// @require http://evil.example/x.js\n// ==/UserScript==\n// @grant GM_xmlhttpRequest\nconst x = 1;',
    ];
    for (const payload of evasionPayloads) {
      assert.equal(verifyUserscriptSafety(payload).ok, false, `AST safety check failed to block: ${payload}`);
    }
  } finally {
    fs.rmSync(tmpUs, { recursive: true, force: true });
  }

  // 9b. Public documentation hygiene: zero internal audit or review-round identifiers
  for (const rel of ['README.md', 'README.ko.md', 'SECURITY.md', 'SECURITY.ko.md', 'CHANGELOG.md', 'CHANGELOG.ko.md', 'docs/TEST_CASES.md']) {
    const docText = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.doesNotMatch(docText, /\br1[0-9]\b|\bR1[0-9]\b|\bSEC-\d+\b|\bWave\s+\d+/i, `Public doc hygiene violation in ${rel}`);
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
}));

test('NMCP-TC-095: Renderer state machine regressions (corrupt->disconnect, corrupt->recover, live en<->ko banners, rawDraftDirty preservation, copy disconnect fencing, transport/QuickPanel labels, mutating button busy states)', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0014', async () => {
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

    // OAuth flow card view strictly gates link & external open on normalizeSafeOAuthUrl
    const oauthExternalCalls = [];
    const buildSimpleEl = (tag, props = {}, ...kids) => {
      const node = doc.createElement(tag);
      for (const [k, v] of Object.entries(props || {})) {
        if (k === 'className') node.className = v;
        else if (k === 'dataset' && v) {
          for (const [dk, dv] of Object.entries(v)) {
            node.setAttribute(`data-${dk.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`, dv);
          }
        } else if (v !== undefined && v !== null) {
          node.setAttribute(k, v);
        }
      }
      for (const k of kids.flat()) {
        if (k && typeof k === 'object') node.appendChild(k);
        else if (k !== null && k !== undefined) node.textContent += String(k);
      }
      return node;
    };
    const badCredCard = renderOAuthFlowCardView({
      el: buildSimpleEl,
      lang: 'en',
      serverName: 'oauthSrv',
      mode: 'paste',
      authUrl: 'https://user:secret@evil.example/oauth',
      codeDraft: '',
      isBusy: false,
      canOpenExternal: true,
      onOpenExternal: (u) => oauthExternalCalls.push(u),
      onCodeInput: () => {},
      onCompleteOAuth: () => {},
      onCheckOAuthStatus: () => {},
      onCancelOAuth: () => {},
    });
    assert.equal(findByTestId(badCredCard, 'link-oauth-url'), null);
    const badJsCard = renderOAuthFlowCardView({
      el: buildSimpleEl,
      lang: 'en',
      serverName: 'oauthSrv',
      mode: 'paste',
      authUrl: 'javascript:alert(1)',
      codeDraft: '',
      isBusy: false,
      canOpenExternal: true,
      onOpenExternal: (u) => oauthExternalCalls.push(u),
      onCodeInput: () => {},
      onCompleteOAuth: () => {},
      onCheckOAuthStatus: () => {},
      onCancelOAuth: () => {},
    });
    assert.equal(findByTestId(badJsCard, 'link-oauth-url'), null);
    const loopbackCard = renderOAuthFlowCardView({
      el: buildSimpleEl,
      lang: 'en',
      serverName: 'oauthSrv',
      mode: 'paste',
      authUrl: 'http://127.0.0.1:8080/oauth/callback',
      codeDraft: '',
      isBusy: false,
      canOpenExternal: true,
      onOpenExternal: (u) => oauthExternalCalls.push(u),
      onCodeInput: () => {},
      onCompleteOAuth: () => {},
      onCheckOAuthStatus: () => {},
      onCancelOAuth: () => {},
    });
    const loopbackLink = findByTestId(loopbackCard, 'link-oauth-url');
    assert.ok(loopbackLink);
    assert.equal(loopbackLink.getAttribute('href'), 'http://127.0.0.1:8080/oauth/callback');
    loopbackLink.click();
    assert.deepEqual(oauthExternalCalls, [], 'Loopback OAuth links navigate directly via <a href> without openExternal');
    const httpsOAuthCard = renderOAuthFlowCardView({
      el: buildSimpleEl,
      lang: 'en',
      serverName: 'oauthSrv',
      mode: 'paste',
      authUrl: 'https://oauth.example/authorize?client_id=abc',
      codeDraft: '',
      isBusy: false,
      canOpenExternal: true,
      onOpenExternal: (u) => oauthExternalCalls.push(u),
      onCodeInput: () => {},
      onCompleteOAuth: () => {},
      onCheckOAuthStatus: () => {},
      onCancelOAuth: () => {},
    });
    const httpsOAuthLink = findByTestId(httpsOAuthCard, 'link-oauth-url');
    assert.ok(httpsOAuthLink);
    assert.equal(httpsOAuthLink.getAttribute('href'), 'https://oauth.example/authorize?client_id=abc');
    httpsOAuthLink.click();
    assert.deepEqual(oauthExternalCalls, ['https://oauth.example/authorize?client_id=abc']);

    // Download & Import disconnect fencing (kills M3 mutation), dirty raw reload/restore/import sync, and btn-save-server busy (kills M4 mutation)
    let resolveExport;
    let resolveImport;
    let resolveSaveServer;
    let rawVersion = 1;
    let currentRaw = '{"mcpServers":{"s1":{"url":"https://s1.example/mcp"}}}\n';
    const fenceRuntime = {
      getSurface: () => 'remote-web',
      getLayoutMode: () => 'desktop',
      getConfigStoreMode: () => 'remote-draft',
      resolveEffectiveLang: () => 'en',
      readSavedLang: () => 'en',
      writeSavedLang: () => true,
      getThemeMode: () => 'dark',
      onThemeChange: () => () => {},
      onLocaleChange: () => () => {},
      onStorageChange: () => () => {},
      onVisibilityChange: () => () => {},
      showToast: () => {},
      confirm: async () => true,
      hasFilesExport: () => true,
      exportText: () => new Promise((r) => { resolveExport = r; }),
      hasFilesImport: () => true,
      importText: () => new Promise((r) => { resolveImport = r; }),
      hasUpdates: () => true,
      checkForUpdates: async () => { throw new Error('check_updates_boom'); },
      requestSelfUpdate: async () => ({ ok: true, applied: true }),
      redactText: (v) => String(v || ''),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id),
    };
    const fenceService = {
      getSnapshot: async () => ({
        ok: true,
        globalConfig: {
          exists: true,
          displayPath: 'draft',
          sha256: `sha-${rawVersion}`,
          malformed: false,
          servers: [{ name: 's1', transport: TRANSPORT_KINDS.STREAMABLE_HTTP, disabled: false, spec: { url: 'https://s1.example/mcp' }, validation: { ok: true, errors: [], warnings: [] }, runtime: null }],
          rawText: currentRaw,
        },
        pluginServers: [],
        legacyImport: { exists: false, servers: [] },
        collisions: { globalCaseDuplicates: [], pluginCollisions: [] },
        capabilities: { supportsNativeDisabled: true, supportsOAuth: false },
      }),
      upsertServer: () => new Promise((r) => { resolveSaveServer = r; }),
      saveRawJson: async ({ rawText, expectedSha256 }) => {
        if (expectedSha256 !== `sha-${rawVersion}`) return { ok: false, code: ERROR_CODES.CONFLICT };
        currentRaw = rawText;
        rawVersion += 1;
        return { ok: true, sha256: `sha-${rawVersion}` };
      },
      restoreBackup: async () => {
        currentRaw = '{"mcpServers":{"restoredGood":{"url":"https://good.example/mcp"}}}\n';
        rawVersion += 1;
        return { ok: true, sha256: `sha-${rawVersion}` };
      },
      previewSmartPaste: () => ({ ok: false, entries: [], errors: [], warnings: [] }),
    };
    const fencePanel = createNativeMcpPanel({ runtime: fenceRuntime, service: fenceService, doc, win: { navigator: {} } });
    await flushTicks();
    // M4 kill: btn-save-server disabled + aria-busy while pending
    findByTestId(fencePanel.element, 'btn-add-server').click();
    await flushTicks();
    const nameEl = findByTestId(fencePanel.element, 'input-server-name');
    const urlEl = findByTestId(fencePanel.element, 'input-http-url');
    nameEl.value = 'busySrv';
    nameEl.dispatch('input', { target: nameEl });
    urlEl.value = 'https://busy.example/mcp';
    urlEl.dispatch('input', { target: urlEl });
    findByTestId(fencePanel.element, 'btn-save-server').click();
    await flushTicks(2);
    const saveBtnBusy = findByTestId(fencePanel.element, 'btn-save-server');
    assert.equal(saveBtnBusy.disabled, true);
    assert.equal(saveBtnBusy.getAttribute('aria-busy'), 'true');
    resolveSaveServer({ ok: true, sha256: `sha-${rawVersion}` });
    await flushTicks();

    // rawDraftDirty=true CAS Reload Latest replaces dirty draft with external disk state
    findByTestId(fencePanel.element, 'tab-raw').click();
    await flushTicks();
    const taDirty = findByTestId(fencePanel.element, 'raw-json-textarea');
    taDirty.value = '{"mcpServers":{"dirtyLocal":{}}}';
    taDirty.dispatch('input', { target: taDirty });
    currentRaw = '{"mcpServers":{"externalFresh":{"url":"https://fresh.example/mcp"}}}\n';
    rawVersion += 1;
    // Background refresh advances snapshot.sha256 to H2, but rawDraftBaseSha256 (H1) MUST still trigger 409 CONFLICT
    await fencePanel.refresh();
    await flushTicks();
    findByTestId(fencePanel.element, 'btn-save-raw').click();
    await flushTicks(2);
    assert.ok(findByTestId(fencePanel.element, 'btn-reload-latest'), 'Background refresh must not let stale H1 rawDraft bypass CAS');
    assert.equal(currentRaw.includes('externalFresh'), true, 'External H2 disk state must not be overwritten by stale H1 draft');
    findByTestId(fencePanel.element, 'btn-reload-latest').click();
    await flushTicks(2);
    assert.equal(findByTestId(fencePanel.element, 'raw-json-textarea').value.includes('externalFresh'), true);

    // M6 kill: submitRawJson (via import JSON file) while rawDraftDirty=true MUST clear rawDraftDirty & display imported text
    const taBeforeImport = findByTestId(fencePanel.element, 'raw-json-textarea');
    taBeforeImport.value = '{"mcpServers":{"dirtyBeforeImport":{}}}';
    taBeforeImport.dispatch('input', { target: taBeforeImport });
    findByTestId(fencePanel.element, 'btn-import-json-file').click();
    await flushTicks();
    resolveImport({ ok: true, text: '{"mcpServers":{"importedSrv":{"url":"https://imp.example/mcp"}}}\n' });
    await flushTicks(4);
    assert.equal(
      findByTestId(fencePanel.element, 'raw-json-textarea').value.includes('importedSrv'),
      true,
      'Importing JSON while rawDraftDirty=true must clear rawDraftDirty and render imported content (kills M6)'
    );

    // M6b kill: handleRestoreBackup while rawDraftDirty=true MUST clear rawDraftDirty & display restored content
    const taBeforeRestore = findByTestId(fencePanel.element, 'raw-json-textarea');
    taBeforeRestore.value = '{"mcpServers":{"dirtyBeforeRestore":{}}}';
    taBeforeRestore.dispatch('input', { target: taBeforeRestore });
    const restoreService = {
      ...fenceService,
      configStore: { restoreLastBackup: async () => ({ ok: true }) },
      getSnapshot: async () => ({
        ok: true,
        globalConfig: {
          exists: true,
          displayPath: 'draft',
          sha256: `sha-${rawVersion}`,
          malformed: currentRaw === '{broken',
          servers: [],
          rawText: currentRaw,
        },
        pluginServers: [],
        legacyImport: { exists: false, servers: [] },
        collisions: { globalCaseDuplicates: [], pluginCollisions: [] },
        capabilities: { supportsNativeDisabled: true, supportsOAuth: false },
      }),
    };
    currentRaw = '{broken';
    const restorePanel = createNativeMcpPanel({ runtime: fenceRuntime, service: restoreService, doc, win: { navigator: {} } });
    await flushTicks();
    // Malformed JSON disables + Add Server button
    assert.equal(findByTestId(restorePanel.element, 'btn-add-server').disabled, true, 'btn-add-server must be disabled when malformed');
    const taMalDirty = findByTestId(restorePanel.element, 'raw-json-textarea');
    taMalDirty.value = '{"mcpServers":{"dirtyDuringMalformed":{}}}';
    taMalDirty.dispatch('input', { target: taMalDirty });
    findByTestId(restorePanel.element, 'btn-restore-backup').click();
    await flushTicks(4);
    assert.equal(
      findByTestId(restorePanel.element, 'raw-json-textarea').value.includes('restoredGood'),
      true,
      'Restoring backup while rawDraftDirty=true must clear rawDraftDirty and render restored content (kills M6b)'
    );
    restorePanel.dispose();
    currentRaw = '{"mcpServers":{"externalFresh":{"url":"https://fresh.example/mcp"}}}\n';

    // Export fails closed when getSnapshot({ includeRawText: true }) fails (never exports empty JSON with green banner)
    let exportCalledOnFailure = 0;
    const failExportPanel = createNativeMcpPanel({
      runtime: {
        ...fenceRuntime,
        exportText: async () => {
          exportCalledOnFailure += 1;
          return { ok: true };
        },
      },
      service: {
        ...fenceService,
        getSnapshot: async ({ includeRawText } = {}) => {
          if (includeRawText) return { ok: false, code: ERROR_CODES.IO_ERROR, errors: ['disk read error'] };
          return {
            ok: true,
            globalConfig: { exists: true, displayPath: 'draft', sha256: 'sha-x', malformed: false, servers: [], rawText: undefined },
            pluginServers: [],
            legacyImport: { exists: false, servers: [] },
            collisions: { globalCaseDuplicates: [], pluginCollisions: [] },
            capabilities: { supportsNativeDisabled: true, supportsOAuth: false },
          };
        },
      },
      doc,
      win: { navigator: {} },
    });
    await flushTicks();
    findByTestId(failExportPanel.element, 'btn-download-json').click();
    await flushTicks(3);
    assert.equal(exportCalledOnFailure, 0, 'Failed includeRawText snapshot must not silently export empty JSON');
    assert.ok(findByTestId(failExportPanel.element, 'status-banner'), 'Failed export must surface error banner');
    failExportPanel.dispose();

    // Quoted server name cancel/restoreFocusByTestId never throws SyntaxError; native-panel-dom sets data-kv-key-input & blocks control chars in HTTPS URL
    const quoteDoc = createMockDoc();
    const domBuilder = createDomBuilder(quoteDoc);
    const kvEl = domBuilder('input', { dataset: { kvKeyInput: 'true', kvRowIdx: '0' } });
    assert.equal(kvEl.getAttribute('data-kv-key-input'), 'true');
    assert.equal(kvEl.getAttribute('data-kv-row-idx'), '0');
    assert.equal(normalizeSafeHttpsUrl('https://github.com/org\t/repo'), null);
    assert.equal(normalizeSafeHttpsUrl('https://github.com/org/\u202erepo'), null);
    const origProtoDisabled = Object.prototype.disabled;
    try {
      Object.prototype.disabled = true;
      const cleanBtn = domBuilder('button', { type: 'button' }, 'Save');
      assert.equal(cleanBtn.disabled, false, 'createDomBuilder must ignore inherited Object.prototype properties');
    } finally {
      if (origProtoDisabled === undefined) delete Object.prototype.disabled;
      else Object.prototype.disabled = origProtoDisabled;
    }

    // M3 kill: handleDownloadJson + handleImportButtonClick disconnect fencing
    findByTestId(fencePanel.element, 'btn-download-json').click();
    await flushTicks();
    fencePanel.notifyRemoteBridgeDisconnected();
    resolveExport({ ok: true });
    await flushTicks(2);
    assert.equal(findByTestId(fencePanel.element, 'status-banner'), null, 'Download resolving after disconnect must not set status banner');

    // Reconnect and test Import disconnect fencing + checkForUpdates rejection caught cleanly
    await fencePanel.refresh();
    await flushTicks();
    findByTestId(fencePanel.element, 'btn-import-json-file').click();
    await flushTicks();
    fencePanel.notifyRemoteBridgeDisconnected();
    resolveImport({ ok: false, reason: 'ERR_IMPORT_FAILED' });
    await flushTicks(2);
    assert.equal(findByTestId(fencePanel.element, 'status-banner'), null, 'Import failing after disconnect must not set status banner');
    await fencePanel.refresh();
    await flushTicks();
    fencePanel.dispose();

    // Desktop checkForUpdates rejection is caught cleanly without unhandledRejection
    const desktopUpdatePanel = createNativeMcpPanel({
      runtime: { ...fenceRuntime, getSurface: () => 'desktop', getConfigStoreMode: () => 'host-bridge' },
      service: fenceService,
      doc,
      win: { navigator: {} },
    });
    await flushTicks();
    let unhandledCount = 0;
    const onUnhandled = () => { unhandledCount += 1; };
    process.on('unhandledRejection', onUnhandled);
    try {
      findByTestId(desktopUpdatePanel.element, 'btn-check-updates').click();
      await flushTicks(4);
      assert.equal(unhandledCount, 0, 'checkForUpdates rejection must be caught inside panel');
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    desktopUpdatePanel.dispose();

    // Quick Panel handleQuickToggle single-flight lock prevents duplicate toggle + false CAS conflict
    let toggleCalls = 0;
    let resolveToggle;
    let qpActions = null;
    const lockShellRuntime = {
      getSurface: () => 'remote-web',
      getLayoutMode: () => 'desktop',
      hasConfigBridge: () => true,
      hasRemoteHostBridge: () => true,
      getRemoteBridgeState: () => ({ available: true, connected: true, baseUrl: null }),
      getConfigStoreMode: () => 'host-bridge',
      resolveEffectiveLang: () => 'en',
      readSavedLang: () => 'en',
      loadSavedLang: async () => 'en',
      writeSavedLang: () => true,
      getThemeMode: () => 'dark',
      onThemeChange: () => () => {},
      onLocaleChange: () => () => {},
      onStorageChange: () => () => {},
      onRemoteBridgeChange: () => () => {},
      onVisibilityChange: () => () => {},
      onDispose: () => {},
      showToast: () => {},
      registerStatusItem: () => ({ update() {}, dispose() {} }),
      registerCommand: () => ({ update() {}, dispose() {} }),
      registerSettingsPage: () => ({ open() {}, dispose() {} }),
      openPanel: (opts) => {
        qpActions = opts.onAction;
        return { update() {}, setTitle() {}, close() {} };
      },
      openModal: () => ({ bodyEl: doc.createElement('div'), close() {} }),
      createStyleElementSafe: () => null,
      redactText: (v) => String(v || ''),
      createConfigService: () => ({
        getSnapshot: async () => ({
          ok: true,
          globalConfig: { exists: true, sha256: 'sha-1', malformed: false, servers: [{ name: 's1', transport: TRANSPORT_KINDS.STREAMABLE_HTTP, disabled: false, spec: { url: 'https://a.example/mcp' } }] },
          pluginServers: [],
          legacyImport: { exists: false, servers: [] },
          collisions: { globalCaseDuplicates: [], pluginCollisions: [] },
          capabilities: { supportsNativeDisabled: true, supportsOAuth: false },
        }),
        toggleServerDisabled: () => {
          toggleCalls += 1;
          return new Promise((r) => { resolveToggle = r; });
        },
      }),
    };
    const lockShell = createMcpV3Shell({ runtime: lockShellRuntime, doc, win: {} });
    lockShell.start();
    await flushTicks();
    lockShell.openQuickPanel();
    await flushTicks();
    qpActions({ actionId: 'toggle-server', payload: { name: 's1', disabled: true } });
    qpActions({ actionId: 'toggle-server', payload: { name: 's1', disabled: true } });
    await flushTicks();
    assert.equal(toggleCalls, 1, 'Double-clicking Quick Panel toggle must be gated by single-flight lock');
    resolveToggle({ ok: true, sha256: 'sha-2' });
    await flushTicks();
    lockShell.dispose();

    // Confirm dialog double-click lock (handleApplyUpdate & handleDisconnectOAuth) + loadBackupsList stale response fencing
    let resolveConfirm;
    let applyUpdateCalls = 0;
    let disconnectOAuthCalls = 0;
    let resolveBackup1;
    let resolveBackup2;
    let backupCallNum = 0;
    const racePanel = createNativeMcpPanel({
      runtime: {
        ...fenceRuntime,
        getSurface: () => 'desktop',
        getConfigStoreMode: () => 'host-bridge',
        getUpdateStatus: async () => ({ supported: true, ok: true, updateAvailable: true, currentVersion: '7.1.0', latestVersion: '7.2.0' }),
        confirm: () => new Promise((r) => { resolveConfirm = r; }),
        requestSelfUpdate: async () => {
          applyUpdateCalls += 1;
          return { ok: true, applied: true, version: '7.2.0' };
        },
      },
      service: {
        ...fenceService,
        supportsOAuth: () => true,
        startServerOAuth: async () => ({ ok: true }),
        disconnectServerOAuth: async () => {
          disconnectOAuthCalls += 1;
          return { ok: true };
        },
        listBackups: () => {
          backupCallNum += 1;
          if (backupCallNum === 1) return new Promise((r) => { resolveBackup1 = r; });
          return new Promise((r) => { resolveBackup2 = r; });
        },
        getSnapshot: async () => ({
          ok: true,
          globalConfig: {
            exists: true,
            displayPath: 'draft',
            sha256: 'sha-race',
            malformed: false,
            servers: [{
              name: 'my"srv',
              transport: TRANSPORT_KINDS.STREAMABLE_HTTP,
              disabled: false,
              spec: { url: 'https://a.example/mcp' },
              validation: { ok: true, errors: [], warnings: [] },
              runtime: { status: 'MCP_SERVER_STATUS_READY', hasAuthToken: true, needsAuth: false },
            }],
            rawText: '{"mcpServers":{}}\n',
          },
          pluginServers: [],
          legacyImport: { exists: false, servers: [] },
          collisions: { globalCaseDuplicates: [], pluginCollisions: [] },
          capabilities: { supportsNativeDisabled: true, supportsOAuth: true },
        }),
      },
      doc,
      win: { navigator: {} },
    });
    await flushTicks(4);
    // Double-click Apply Update while confirm dialog is pending -> 1 call only
    const updateBtn = findByTestId(racePanel.element, 'btn-apply-update');
    assert.ok(updateBtn);
    updateBtn.click();
    updateBtn.click();
    await flushTicks();
    resolveConfirm(true);
    await flushTicks(4);
    assert.equal(applyUpdateCalls, 1, 'Double-clicking Apply Update during confirm must invoke requestSelfUpdate once');

    // Double-click Sign Out while confirm dialog is pending -> 1 call only
    const signOutBtn = findByTestId(racePanel.element, 'btn-logout-my"srv');
    assert.ok(signOutBtn);
    signOutBtn.click();
    signOutBtn.click();
    await flushTicks();
    resolveConfirm(true);
    await flushTicks(4);
    assert.equal(disconnectOAuthCalls, 1, 'Double-clicking Disconnect OAuth during confirm must invoke disconnectServerOAuth once');

    // Quoted server name Edit + Cancel must not throw DOMException
    findByTestId(racePanel.element, 'btn-edit-my"srv').click();
    await flushTicks();
    assert.doesNotThrow(() => findByTestId(racePanel.element, 'btn-cancel-editor').click());
    await flushTicks();

    // loadBackupsList out-of-order response must NOT let stale req1 overwrite fresh req2
    findByTestId(racePanel.element, 'btn-toggle-backups').click();
    await flushTicks();
    findByTestId(racePanel.element, 'btn-close-backups').click();
    await flushTicks();
    findByTestId(racePanel.element, 'btn-toggle-backups').click();
    await flushTicks();
    resolveBackup2({ ok: true, backups: [{ fileName: 'fresh-backup.json', sizeBytes: 10, modifiedAt: '2026-12-28T10:00:00Z' }] });
    await flushTicks();
    resolveBackup1({ ok: true, backups: [{ fileName: 'stale-backup.json', sizeBytes: 10, modifiedAt: '2026-12-20T10:00:00Z' }] });
    await flushTicks();
    const backupsCardText = collectText(findByTestId(racePanel.element, 'backups-card'));
    assert.equal(backupsCardText.includes('fresh-backup.json'), true);
    assert.equal(backupsCardText.includes('stale-backup.json'), false, 'Stale backups response must not overwrite fresh list');
    racePanel.dispose();

    // Quick Panel handleQuickRefreshServer must NOT emit success toast when refreshSnapshot fails with empty errors[] (latestErrorKey)
    const refreshToasts = [];
    let failRefreshSnap = false;
    let refreshQpActions = null;
    const refreshShellRuntime = {
      ...lockShellRuntime,
      showToast: (tObj) => refreshToasts.push(tObj),
      openPanel: (opts) => {
        refreshQpActions = opts.onAction;
        return { update() {}, setTitle() {}, close() {} };
      },
      createConfigService: () => ({
        supportsServerRefresh: () => true,
        refreshHostMcpServer: async () => ({ ok: true, hostRefreshed: true }),
        getSnapshot: async () => {
          if (failRefreshSnap) return { ok: false, errors: [] };
          return {
            ok: true,
            globalConfig: { exists: true, sha256: 'sha-1', malformed: false, servers: [{ name: 'demo', transport: TRANSPORT_KINDS.STREAMABLE_HTTP, disabled: false, spec: { url: 'https://a.example/mcp' }, runtime: { toolCount: 3 } }] },
            pluginServers: [],
            legacyImport: { exists: false, servers: [] },
            collisions: { globalCaseDuplicates: [], pluginCollisions: [] },
            capabilities: { supportsNativeDisabled: true, supportsOAuth: false },
          };
        },
      }),
    };
    const refreshShell = createMcpV3Shell({ runtime: refreshShellRuntime, doc, win: {} });
    refreshShell.start();
    await flushTicks();
    refreshShell.openQuickPanel();
    await flushTicks();
    failRefreshSnap = true;
    await refreshQpActions({ actionId: 'refresh-server', payload: { name: 'demo' } });
    await flushTicks();
    assert.equal(
      refreshToasts.some((tObj) => tObj.variant === 'success'),
      false,
      'handleQuickRefreshServer must not emit green success toast when refreshSnapshot fails'
    );
    refreshShell.dispose();

    // host-config-store readLegacyConfig propagates both uncoded (with cause) and coded disconnect errors accurately
    const discStore = createHostBridgeConfigStore({
      env: { capabilities: { hasConfigBridge: true } },
      configBridge: {
        scopes: [
          { scopeId: 'antigravity:mcp-config', access: 'rw' },
          { scopeId: 'antigravity:mcp-config-legacy', access: 'ro' },
        ],
        read: async () => ({ ok: false, status: 'unavailable', reason: 'ERR_REMOTE_HOST_NOT_CONNECTED' }),
        write: async () => ({ ok: false }),
      },
    });
    await assert.rejects(() => discStore.readLegacyConfig(), (err) => err?.code === 'ERR_REMOTE_HOST_NOT_CONNECTED');
    const uncodedDiscErr = new Error('ERR_REMOTE_HOST_NOT_CONNECTED');
    const uncodedDiscStore = createHostBridgeConfigStore({
      env: { capabilities: { hasConfigBridge: true } },
      configBridge: {
        scopes: [
          { scopeId: 'antigravity:mcp-config', access: 'rw' },
          { scopeId: 'antigravity:mcp-config-legacy', access: 'ro' },
        ],
        read: async () => { throw uncodedDiscErr; },
        write: async () => ({ ok: false }),
      },
    });
    await assert.rejects(
      () => uncodedDiscStore.readLegacyConfig(),
      (err) => err?.code === ERROR_CODES.REMOTE_HOST_NOT_CONNECTED && err?.cause === uncodedDiscErr
    );
    const codedDiscErr = Object.assign(new Error('bridge offline'), { code: ERROR_CODES.REMOTE_HOST_NOT_CONNECTED });
    const codedDiscStore = createHostBridgeConfigStore({
      env: { capabilities: { hasConfigBridge: true } },
      configBridge: {
        scopes: [
          { scopeId: 'antigravity:mcp-config', access: 'rw' },
          { scopeId: 'antigravity:mcp-config-legacy', access: 'ro' },
        ],
        read: async () => { throw codedDiscErr; },
        write: async () => ({ ok: false }),
      },
    });
    await assert.rejects(() => codedDiscStore.readLegacyConfig(), (err) => err === codedDiscErr);

    panel.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
}));

test('NMCP-TC-096: Static WCAG/APG/CSS hygiene regressions (dual tab panels, no nested live region, spellcheck=false, contrast borders, light banner specificity, banner-info, origin guard)', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0015', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'ui', 'index.html'), 'utf8');
  assert.match(indexHtml, /id="panel-servers"/);
  assert.match(indexHtml, /id="panel-raw"/);
  assert.equal(/id="banner-region"[^>]*aria-live=/.test(indexHtml), false);

  const stylesCss = fs.readFileSync(path.join(ROOT_DIR, 'src', 'ui', 'styles.css'), 'utf8');
  assert.match(stylesCss, /\.banner-info\s*\{/);
  assert.match(stylesCss, /\.btn\s*\{[\s\S]*?min-height:\s*24px/);
  assert.match(stylesCss, /font-variant-numeric:\s*tabular-nums/);
  assert.match(stylesCss, /--border-control:\s*#71839c/);
  assert.match(stylesCss, /--border-control:\s*#64748b/);
  assert.equal(stylesCss.includes('var(--card,'), false);

  const nativeCss = buildNativePanelCss();
  assert.match(nativeCss, /\.mcp-row-disabled \.mcp-badge-muted[\s\S]*?#cbd5e1/);
  assert.match(nativeCss, /border:\s*1px solid #71839c/);
  assert.match(nativeCss, /border-color:\s*#64748b/);
  assert.match(nativeCss, /\[data-agy-mcp-theme="light"\] \.mcp-banner\.mcp-banner-error/);
  assert.match(nativeCss, /\[data-agy-mcp-theme="light"\] \.mcp-banner\.mcp-banner-warn/);
  assert.match(nativeCss, /\[data-agy-mcp-theme="light"\] \.mcp-banner\.mcp-banner-info/);
  assert.match(nativeCss, /\[data-agy-mcp-theme="light"\] \.mcp-title[\s\S]*?var\(--ag-text,\s*#0f172a\)/);

  const nativeViewsJs = fs.readFileSync(path.join(ROOT_DIR, 'src', 'adapters', 'antigravity', 'renderer', 'native-panel-views.mjs'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT_DIR, 'src', 'ui', 'app.js'), 'utf8');
  assert.match(nativeViewsJs, /id:\s*'mcp-server-name-input'[\s\S]{0,160}spellcheck:\s*'false'/);
  assert.match(nativeViewsJs, /id:\s*'mcp-oauth-code-input'[\s\S]{0,160}spellcheck:\s*'false'/);
  assert.match(appJs, /id:\s*'input-server-name'[\s\S]{0,160}spellcheck:\s*'false'/);
  assert.match(appJs, /'fieldset',\s*\{\s*className:\s*'field kv-group'/);
  assert.match(appJs, /setBannerKey\('warn',\s*'conflictMessage'/);
  assert.match(appJs, /parsed\.hostname === 'vscode-app'/);
  assert.match(appJs, /banner-info/);
}));
