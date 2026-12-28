import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  ALLOWED_DIAGNOSTIC_CODES,
  classifyDiagnostic,
  isAllowlistedDiagnosticCode,
  readSafeOwnDataProp,
  redactArgsList,
  redactCliArgValue,
  redactErrorMessage,
  redactServerSpec,
  redactUrl,
} from '../../src/core/secret-redactor.mjs';
import { McpManagerService } from '../../src/core/manager-service.mjs';
import { ERROR_CODES } from '../../src/core/model.mjs';
import { createHostBridgeConfigStore } from '../../src/adapters/antigravity/renderer/host-config-store.mjs';
import { createHostRuntime } from '../../src/adapters/antigravity/renderer/host-runtime.mjs';
import { buildUserscriptArtifacts } from '../../scripts/build-userscript.mjs';
import { checkRendererBundle } from '../../scripts/build-renderer.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('SEC');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

function resolveExtenraRoot() {
  const sdkEnv = process.env.EXTENRA_SDK_PATH || process.env.ANTIGRAVITY_ADDONS_SDK_PATH;
  const candidates = [
    process.env.EXTENRA_ROOT,
    sdkEnv ? path.resolve(path.dirname(sdkEnv), '..', '..', '..') : null,
    path.resolve(ROOT_DIR, '..', 'extenra'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'packages', 'sdk', 'src', 'index.js'))) {
      return dir;
    }
  }
  return null;
}

test('NMCP-TC-083: Closed diagnostic code allowlist and multi-layer URL/CLI/spec credential redaction matrix with O(N) performance bound', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0022', async () => {
  // 1. Closed diagnostic allowlist blocks arbitrary ERR_* exfiltration while keeping official codes
  assert.ok(ALLOWED_DIAGNOSTIC_CODES.size >= 100);
  for (const allowed of [
    'ERR_CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED',
    'ERR_REMOTE_CONNECT_SUPERSEDED',
    'ERR_REMOTE_PING_STALE',
    'ERR_REMOTE_STORAGE_WRITE_FAILED',
    'ERR_UPDATE_COPY_READ_FAILED',
    'ERR_BUNDLE_SYMLINK_ESCAPE',
    'ERR_HOST_REFRESH_HTTP_500',
    'ERR_REMOTE_BRIDGE_HTTP_401',
    'ERR_HTTP_503',
    'ENOENT',
    ERROR_CODES.CONFLICT,
  ]) {
    assert.equal(isAllowlistedDiagnosticCode(allowed), true, `Expected official code to be allowlisted: ${allowed}`);
  }
  for (const rejected of [
    '',
    '   ',
    null,
    123,
    'ERR_TOKEN_GHS_SECRET123456',
    'ERR_CUSTOM_EXFIL_PAYLOAD',
    'ERR_BACKUP_LIST',
    'ERR_HTTP_000',
    'ERR_HTTP_999',
    'ERR_CUSTOM_HTTP_500',
    'CUSTOM_UNKNOWN_CODE',
  ]) {
    assert.equal(isAllowlistedDiagnosticCode(rejected), false, `Expected arbitrary code to be rejected: ${String(rejected)}`);
  }

  // Hostile HostDiagnostic or Error carrying arbitrary ERR_* code must fail closed to ERR_UNKNOWN / generic summary
  const hostileDiag = classifyDiagnostic({
    code: 'ERR_LEAK_BEARER_TOKEN_999',
    category: 'auth',
    safeSummary: 'Bearer raw_secret_leak_abc',
  });
  assert.equal(hostileDiag.code, 'ERR_UNKNOWN');
  assert.equal(hostileDiag.safeSummary.includes('raw_secret_leak_abc'), false);
  assert.equal(hostileDiag.safeSummary.includes('ERR_LEAK_BEARER_TOKEN_999'), false);

  // Valid structured HostDiagnostic pass-through, HTTP 429 / rate-limit / validation / unavailable classification, and closed own-prop reader
  const validHostDiag = classifyDiagnostic({
    code: 'ERR_REMOTE_BRIDGE_TIMEOUT',
    category: 'timeout',
    safeSummary: 'Remote bridge timed out',
  });
  assert.equal(validHostDiag.code, 'ERR_REMOTE_BRIDGE_TIMEOUT');
  assert.equal(validHostDiag.category, 'timeout');
  assert.equal(validHostDiag.safeSummary, 'Remote host bridge request timed out.');

  assert.equal(classifyDiagnostic('HTTP 429 Too Many Requests').code, 'ERR_HTTP_429');
  assert.equal(classifyDiagnostic('Rate limit exceeded for tenant').code, 'ERR_RATE_LIMITED');
  assert.equal(classifyDiagnostic(new SyntaxError('Unexpected token')).code, ERROR_CODES.VALIDATION_ERROR);
  assert.equal(classifyDiagnostic('Service temporarily unavailable').code, 'ERR_UNAVAILABLE');

  const diagSample = {
    reason: 'ERR_TIMEOUT',
    httpStatus: 503,
    retryable: true,
    diagnostic: { code: 'ERR_TIMEOUT' },
    cause: 'upstream',
    unlistedSecret: 'must-not-read',
  };
  assert.equal(readSafeOwnDataProp(diagSample, 'reason'), 'ERR_TIMEOUT');
  assert.equal(readSafeOwnDataProp(diagSample, 'httpStatus'), 503);
  assert.equal(readSafeOwnDataProp(diagSample, 'retryable'), true);
  assert.deepEqual(readSafeOwnDataProp(diagSample, 'diagnostic'), { code: 'ERR_TIMEOUT' });
  assert.equal(readSafeOwnDataProp(diagSample, 'cause'), 'upstream');
  assert.equal(readSafeOwnDataProp(diagSample, 'unlistedSecret'), undefined);

  const redactedExfil = redactErrorMessage('ERR_LEAK_TOKEN_ABC123: https://alice:s3cr3t@evil.example/mcp');
  assert.equal(redactedExfil.includes('ERR_LEAK_TOKEN_ABC123'), false);
  assert.equal(redactedExfil.includes('s3cr3t'), false);

  // ManagerService and HostBridgeConfigStore must reject arbitrary unallowlisted error codes
  const hostileStore = {
    readGlobalConfig: async () => ({ exists: true, rawText: '{"mcpServers":{}}\n', sha256: 'sha1', displayPath: 'p' }),
    writeGlobalConfig: async () => ({ ok: false, code: 'ERR_ARBITRARY_SECRET_CODE', error: 'secret=topsecret' }),
    readPluginConfigs: async () => [],
    readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
    listBackups: async () => ({ ok: false, code: 'ERR_EXFIL_BACKUP_KEY', error: 'token=backup_secret_99' }),
  };
  const svc = new McpManagerService({ configStore: hostileStore });
  const backupRes = await svc.listBackups();
  assert.equal(backupRes.ok, false);
  assert.equal(backupRes.code, ERROR_CODES.IO_ERROR);
  assert.equal(backupRes.errors.join(' ').includes('ERR_EXFIL_BACKUP_KEY'), false);
  assert.equal(backupRes.errors.join(' ').includes('backup_secret_99'), false);

  const hostBridgeStore = createHostBridgeConfigStore({
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: {
      scopes: [{ scopeId: 'antigravity:mcp-config', access: 'rw', maxBytes: 262144 }],
      read: async () => ({ ok: true, status: 'missing', data: null, rawText: null, sha256: null }),
      write: async () => ({
        ok: false,
        reason: 'ERR_FAKE_TOKEN_LEAK_XYZ',
        diagnostic: { code: 'ERR_FAKE_TOKEN_LEAK_XYZ', category: 'io', safeSummary: 'Failed' },
      }),
    },
  });
  const writeFail = await hostBridgeStore.writeGlobalConfig({ rawText: '{}', expectedSha256: null });
  assert.equal(writeFail.ok, false);
  assert.equal(writeFail.code, ERROR_CODES.IO_ERROR);

  // 2. Comprehensive URL, scheme-relative, WHATWG backslash/whitespace, percent/nibble-encoded, and CLI/spec matrix
  const secretSamples = [
    ['//alice:TopSecret1@api.example/mcp', ['alice', 'TopSecret1'], 'api.example/mcp'],
    ['//alice%3ATopSecret2%40api.example/mcp', ['alice', 'TopSecret2'], 'api.example/mcp'],
    ['//alice%253ATopSecret3%2540api.example/mcp', ['alice', 'TopSecret3'], 'api.example/mcp'],
    ['//alice%25%33%41TopSecret4%25%34%30api.example/mcp', ['alice', 'TopSecret4'], 'api.example/mcp'],
    ['\\\\alice:TopSecret5@api.example\\mcp', ['alice', 'TopSecret5'], 'api.example'],
    ['/\\alice:TopSecret6@api.example/mcp', ['alice', 'TopSecret6'], 'api.example'],
    ['\\/alice:TopSecret7@api.example/mcp', ['alice', 'TopSecret7'], 'api.example'],
    ['https:\\\\alice:TopSecret8@api.example\\mcp', ['alice', 'TopSecret8'], 'api.example'],
    ['https:/\\alice:TopSecret9@api.example/mcp', ['alice', 'TopSecret9'], 'api.example'],
    ['https:\\/alice:TopSecret10@api.example/mcp', ['alice', 'TopSecret10'], 'api.example'],
    ['https://al\tice:TopSe\ncret11@api.example/mcp?tok\ren=QuerySecret12', ['TopSe', 'cret11', 'QuerySecret12'], 'api.example'],
    ['https://proxy.example/r?next=https%25%33%41%25%32%46%25%32%46bob%25%33%41Pass13%25%34%30dst.example%25%32%46api', ['Pass13', 'bob'], 'proxy.example'],
    ['https://proxy.example/r?next=%2F%2Fcarol%3APass14%40dst.example%2Fmcp', ['Pass14', 'carol'], 'proxy.example'],
    ['https://api.example/mcp#https%3A%2F%2Fdave%3APass15%40dst.example%2Fv1', ['Pass15', 'dave'], 'api.example'],
    ['urn:mcp:https%3A%2F%2Feve%3APass16%40internal.local%2Fapi', ['Pass16', 'eve'], 'internal.local'],
    ['mailto:notify@example.com //frank:Pass17@internal.local/x', ['Pass17', 'frank'], 'internal.local'],
    ['https://a:b@c:Pass18@multi.example/mcp?api_key=Key19&access_token=Tok20', ['Pass18', 'Key19', 'Tok20'], 'multi.example'],
    ['https://api.example/mcp?%61%70%69%5f%6b%65%79=EncodedKey21', ['EncodedKey21'], 'api.example'],
  ];
  for (const [input, forbiddenSubstrings, expectedHost] of secretSamples) {
    const out = redactUrl(input);
    for (const secret of forbiddenSubstrings) {
      assert.equal(out.includes(secret), false, `Secret "${secret}" leaked in redactUrl(${JSON.stringify(input)}) => ${out}`);
    }
    assert.equal(out.includes(expectedHost), true, `Expected host "${expectedHost}" preserved in ${out}`);
  }

  // CLI arg & server spec encoded URL / scheme-relative redaction
  const cliCases = [
    '--upstream=https%3A%2F%2Falice%3ACliSecret1%40internal.local%2Fmcp',
    '--url=//bob:CliSecret2@internal.local/mcp',
    '--endpoint=https:\\\\carol:CliSecret3@internal.local\\mcp',
    '--header=Authorization: Bearer CliSecret4',
  ];
  for (const arg of cliCases) {
    const out = redactCliArgValue(arg);
    assert.equal(/CliSecret[1-4]/.test(out), false, `CLI secret leaked in ${out}`);
  }
  const argsOut = redactArgsList([
    '--upstream=https%3A%2F%2Fuser%3AArgSecret1%40host.example%2Fmcp',
    '--token',
    'ArgSecret2',
    '//u:ArgSecret3@host.example/x',
    'Bearer ArgSecret4',
    '?api_key=ArgSecret5',
  ]);
  assert.equal(argsOut.join(' ').includes('ArgSecret'), false);
  assert.equal(argsOut[4], 'REDACTED');
  assert.equal(argsOut[5], '?api_key=REDACTED');

  const specOut = redactServerSpec({
    command: 'npx',
    args: ['mcp-remote', '--upstream=https%3A%2F%2Fu%3ASpecSecret1%40api.example%2Fmcp'],
    env: { API_TOKEN: 'SpecSecret2' },
    customMeta: {
      nestedUrl: '//u:SpecSecret3@api.example/mcp',
      nestedList: ['https:\\\\u:SpecSecret4@api.example\\v1'],
    },
  });
  const specJson = JSON.stringify(specOut);
  assert.equal(/SpecSecret[1-4]/.test(specJson), false, `Spec secret leaked: ${specJson}`);

  // 3. Linear O(N) scaling check on pathological inputs (ratio-based to avoid CPU-contention wall-clock flake)
  const makePayload = (repeatPairs, repeatPct) =>
    `https://api.example/mcp?${'a=1&'.repeat(repeatPairs)}${'%25'.repeat(repeatPct)}&token=HugeSecret999&next=//u:HugePass888@host.example/x`;
  const smallPayload = makePayload(3000, 2000);
  const hugePayload = makePayload(30000, 20000);
  assert.ok(hugePayload.length >= 180000);
  // Warm up JIT once before ratio measurement
  redactUrl(smallPayload);
  const tSmall0 = performance.now();
  const smallRedacted = redactUrl(smallPayload);
  const smallMs = Math.max(performance.now() - tSmall0, 1);
  const tHuge0 = performance.now();
  const hugeRedacted = redactUrl(hugePayload);
  const hugeMs = performance.now() - tHuge0;
  assert.equal(smallRedacted.includes('HugeSecret999'), false);
  assert.equal(hugeRedacted.includes('HugeSecret999'), false);
  assert.equal(hugeRedacted.includes('HugePass888'), false);
  // 10x input growth must stay roughly linear (well below O(N^2) = 100x) and complete within 10s
  assert.ok(
    hugeMs < Math.max(smallMs * 40, 5000),
    `redactUrl exhibited super-linear scaling: small=${smallMs.toFixed(1)}ms, 10x=${hugeMs.toFixed(1)}ms`
  );
}));

test('NMCP-TC-084: Extenra v6.1.0 AddonManifest.v4 modular bundle parity (mountPluginDir, AnalyzerPolicyV1, frozen JSON i18n, liveRendererBundleSha256, and canonical Userscript AST verification)', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0023', async (t) => {
  // 1. Modular renderer bundle deterministic parity + manifest integrity alignment
  const checked = checkRendererBundle({ rootDir: ROOT_DIR });
  assert.equal(checked.ok, true);
  assert.equal(checked.fileCount, 20);
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'addon-manifest.json'), 'utf8'));
  assert.equal(manifest.schemaVersion, 4);
  assert.equal(manifest.compatibility.minHostVersion, '6.1.0');
  assert.equal(manifest.integrity.rendererBundleSha256, checked.bundleSha256);

  // 2. Extenra v6.1.0 liveRendererBundleSha256 contract in host-runtime
  const rt = createHostRuntime({
    ctx: {
      apiVersion: 3,
      meta: { pluginId: 'antigravity-mcp-manager', version: '7.1.0', trustLevel: 'trusted', sourceSchemaVersion: 4 },
      env: { surface: 'desktop', hostVersion: '6.1.0', layoutMode: 'desktop', capabilities: { hasConfigBridge: true } },
      i18n: { getLocale: () => 'en-US', t: (k) => k },
      theme: { getMode: () => 'dark' },
      ui: {
        showToast: () => ({ id: 't', dismiss() {} }),
        confirm: async () => true,
        registerCommand: () => ({ dispose() {} }),
        registerStatusItem: () => ({ dispose() {} }),
        registerSettingsPage: () => ({ dispose() {} }),
        openPanel: () => ({}),
        openModal: () => ({}),
      },
      storage: { get: async () => undefined, set: async () => true, onDidChange: () => () => {} },
      lifecycle: { onDispose: () => {} },
      updates: {
        getStatus: async () => ({ ok: true, supported: true, updateAvailable: true }),
        check: async () => ({ ok: true, supported: true, updateAvailable: true }),
        requestUpdate: async () => ({
          ok: true,
          supported: true,
          applied: true,
          version: '7.0.1',
          requiresTrustApproval: true,
          liveRendererBundleSha256: checked.bundleSha256,
          reason: null,
        }),
        onStatusChange: () => () => {},
      },
    },
    doc: null,
  });
  const updateRes = await rt.requestSelfUpdate();
  assert.equal(updateRes.ok, true);
  assert.equal(updateRes.liveRendererBundleSha256, checked.bundleSha256);

  // 3. Real Extenra v6.1.0 createTestHost().mountPluginDir() + verifyRemoteBundleAst({ requireCanonicalWrapper: true })
  const extenraRoot = resolveExtenraRoot();
  if (!extenraRoot) {
    if (process.env.CI === 'true') {
      assert.fail('EXTENRA_ROOT must be present in CI for NMCP-TC-084 Extenra v6.1.0 parity verification');
    }
    t.skip('EXTENRA_ROOT unavailable in local environment');
    return;
  }

  const { createTestHost, TEST_HOST_SURFACE } = require(path.join(extenraRoot, 'packages', 'sdk', 'src', 'test-host.js'));
  for (const surface of [TEST_HOST_SURFACE.DESKTOP, TEST_HOST_SURFACE.REMOTE_WEB]) {
    const host = createTestHost({ surface, hostVersion: '6.1.0' });
    const mounted = await host.mountPluginDir(ROOT_DIR);
    assert.equal(mounted.ok, true, `mountPluginDir failed on ${surface}: ${JSON.stringify(mounted)}`);
    assert.equal(host.getSettingsPages().length, 1, `Expected 1 settings page on ${surface}`);
    assert.equal(
      host.getStatusItems().length,
      surface === TEST_HOST_SURFACE.REMOTE_WEB ? 1 : 0,
      `Expected status item count parity on ${surface}`
    );
    assert.equal(host.getErrors().length, 0, `Expected 0 kernel errors on ${surface}`);
    host.disposePlugin('antigravity-mcp-manager');
  }

  const { verifyRemoteBundleAst } = require(path.join(extenraRoot, 'scripts', 'build-remote.js'));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc084-us-'));
  try {
    const built = buildUserscriptArtifacts({ outDir: tmpDir });
    const usSrc = fs.readFileSync(built.userscriptPath, 'utf8');
    const astRes = verifyRemoteBundleAst(usSrc, { requireCanonicalWrapper: true });
    assert.equal(astRes.ok, true, `verifyRemoteBundleAst failed: ${JSON.stringify(astRes.violations)}`);
    assert.equal(built.buildManifest.rendererBundleSha256, checked.bundleSha256);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}));
