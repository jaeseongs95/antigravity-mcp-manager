import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CAUTION_ENV_KEYS,
  DANGEROUS_ENV_KEYS,
  ERROR_CODES,
  FORBIDDEN_OBJECT_KEYS,
  createImmutableStringSet,
} from '../../src/core/model.mjs';
import {
  ALLOWED_DIAGNOSTIC_CODES,
  classifyDiagnostic,
  redactCliArgValue,
  redactServerSpec,
  redactUrl,
} from '../../src/core/secret-redactor.mjs';
import { validateServerSpec } from '../../src/core/validator.mjs';
import { McpManagerService } from '../../src/core/manager-service.mjs';
import { isUnsafeLocalPath, workspaceUriToLocalPath } from '../../src/adapters/antigravity/paths.mjs';
import { createAntigravityLsInspector } from '../../src/adapters/antigravity/ls-inspector.mjs';
import { createFsConfigStore } from '../../src/adapters/fs-config-store.mjs';
import { parseNodeMajor } from '../../src/adapters/node-version-guard.mjs';
import { SECURITY_HEADERS, STRICT_SIDECAR_CSP } from '../../src/adapters/sidecar/http-app.mjs';
import { readRegularFileNoFollow as readScriptRegularFile, assertSafeVersion } from '../../scripts/fs-safety.mjs';
import { verifyUserscriptSafety } from '../../scripts/build-userscript.mjs';
import {
  checkWrappedFunctionsSyntaxWithNode,
  transpileEsmModuleToCjs,
} from '../../scripts/build-renderer.mjs';
import { collectTestFiles } from '../../scripts/run-tests.mjs';
import { createHostBridgeConfigStore } from '../../src/adapters/antigravity/renderer/host-config-store.mjs';
import {
  NATIVE_PANEL_I18N,
  resolveRuntimeStatusPresentation,
  setSafeElementAttr,
} from '../../src/adapters/antigravity/renderer/native-mcp-panel.mjs';
import { createMcpV3Shell } from '../../src/adapters/antigravity/renderer/mcp-v3-shell.mjs';
import { veridgerCase, veridgerKind } from '../helpers/veridger-adapter.mjs';

veridgerKind('SEC');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

function collectSourceFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

test('NMCP-TC-085: Encoded delimiter URL/spec/CLI redaction, Zero-Raw-Echo structured diagnostics, and truly immutable string sets', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0008', () => {
  // 1. Percent-encoded delimiters inside userinfo, leading delimiters, and CLI Header: Scheme Secret values
  const encodedSamples = [
    '//u:secretPASS%2Ffoo@host.example/x',
    '//u:secretPASS%3Ffoo@host.example/x',
    '//u:secretPASS%23foo@host.example/x',
    '//u:secretPASS%5Cfoo@host.example/x',
    '//u:secretPASS%20foo@host.example/x',
    'mailto:a@b.com and https://u:secretPASS%2Ffoo@host.example/x',
    'mailto:a@b.com and https://u:secretPASS%3Ffoo@host.example/x',
    'mailto:a@b.com and https://u:secretPASS%23foo@host.example/x',
    'mailto:a@b.com and https://u:secretPASS%5Cfoo@host.example/x',
    'mailto:a@b.com and https://u:secretPASS%20foo@host.example/x',
    'data:text/plain,https://u:secretPASS%2Ffoo@host.example/x',
    'https://host.example/r?next=//u:secretPASS%2Ffoo@evil.example/x',
    'https://host.example/a%20b?x=1&url=https://u:secretPASS%2Ffoo@h2.example/z',
    'custom://u:secretPASS%2Ffoo@host.example/x',
    'javascript:void(0);//u:secretPASS@host.example/x',
    'javascript:void(0);,//u:secretPASS@host.example/x',
    'mailto:a@b.com,//u:secretPASS@host.example/x',
    'mailto:a@b.com;//u:secretPASS@host.example/x',
    'https://host.example/#//u:secretPASS@h2.example/y',
  ];
  for (const sample of encodedSamples) {
    const once = redactUrl(sample);
    const twice = redactUrl(once);
    assert.equal(once.includes('secretPASS'), false, `Leaked credential in redactUrl(${JSON.stringify(sample)}) => ${once}`);
    assert.equal(twice, once, `redactUrl must be idempotent for ${JSON.stringify(sample)}`);
  }

  const specOut = redactServerSpec({
    command: 'node',
    args: [
      '--upstream=//u:secretPASS%2Ffoo@host.example/x',
      '--hdr=Authorization: Bearer MYSECRET123',
      '--custom-flag=X-Api-Key: CustomSecret456',
      'mailto:a@b.com,//u:secretPASS@host.example/x',
    ],
    ext: { url: 'mailto:a@b.com https://u:secretPASS%2Ffoo@host.example/x' },
  });
  const specJson = JSON.stringify(specOut);
  assert.equal(/secretPASS|MYSECRET123|CustomSecret456/.test(specJson), false, `Spec leaked secret: ${specJson}`);
  assert.equal(redactCliArgValue('--hdr=Authorization: Bearer MYSECRET123').includes('MYSECRET123'), false);

  // 2. Structured host diagnostic Zero-Raw-Echo: untrusted safeSummary and category are never echoed
  const hostileSummary = classifyDiagnostic({ code: 'ERR_NETWORK', safeSummary: 'ghp_RAWSECRET999999999' });
  assert.equal(hostileSummary.code, 'ERR_NETWORK');
  assert.equal(hostileSummary.category, 'network');
  assert.equal(hostileSummary.safeSummary.includes('ghp_RAWSECRET999999999'), false);

  const hostileCat = classifyDiagnostic({ code: 'ERR_NETWORK', safeSummary: 'ok', category: 'LEAK_CAT_SECRET' });
  assert.equal(hostileCat.code, 'ERR_NETWORK');
  assert.equal(hostileCat.category, 'network');
  assert.notEqual(hostileCat.safeSummary, 'ok');

  // 3. Truly immutable string set facades resist runtime mutation
  const sampleSet = createImmutableStringSet(['alpha', 'beta', 'alpha']);
  assert.equal(sampleSet.size, 2);
  assert.equal(sampleSet.has('alpha'), true);
  assert.deepEqual(Array.from(sampleSet), ['alpha', 'beta']);
  assert.deepEqual(Array.from(sampleSet.values()), ['alpha', 'beta']);
  const seen = [];
  sampleSet.forEach((v) => seen.push(v));
  assert.deepEqual(seen, ['alpha', 'beta']);
  assert.throws(() => Set.prototype.add.call(sampleSet, 'gamma'), TypeError);
  for (const guarded of [FORBIDDEN_OBJECT_KEYS, DANGEROUS_ENV_KEYS, CAUTION_ENV_KEYS, ALLOWED_DIAGNOSTIC_CODES]) {
    assert.equal(Object.isFrozen(guarded), true);
    assert.equal('add' in guarded, false);
    assert.equal('delete' in guarded, false);
    assert.equal('clear' in guarded, false);
    assert.throws(() => Set.prototype.delete.call(guarded, 'LD_PRELOAD'), TypeError);
  }
  assert.equal(validateServerSpec({ command: 'node', env: { LD_PRELOAD: '/tmp/evil.so' } }).ok, false);
}));

test('NMCP-TC-086: Zero dynamic vm execution, hardened userscript sink checks, CSP frame-ancestors, CI hygiene, and filesystem/boundary guards', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0009', async () => {
  // 1. Repository-wide zero vm.* dynamic execution scan
  const scanFiles = [
    ...collectSourceFiles(path.join(ROOT_DIR, 'src'), ['.mjs', '.js']),
    ...collectSourceFiles(path.join(ROOT_DIR, 'scripts'), ['.mjs', '.js']),
    ...collectSourceFiles(path.join(ROOT_DIR, 'test'), ['.mjs', '.js']),
  ].filter((f) => path.basename(f) !== 'security-and-boundary-regressions.test.mjs');
  const forbiddenVmRe = /\bnode:vm\b|\bfrom\s+['"]vm['"]|\bvm\.(?:compileFunction|Script|runIn\w+|createContext)\s*\(/;
  for (const file of scanFiles) {
    const raw = fs.readFileSync(file, 'utf8');
    const codeOnly = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('//'))
      .join('\n');
    assert.equal(forbiddenVmRe.test(codeOnly), false, `Forbidden dynamic vm reference in ${path.relative(ROOT_DIR, file)}`);
  }

  // 2. Userscript sink guard blocks vm.*, bare Function(, comment-breakout, indirect eval, computed access, string timers, and constructor chains
  for (const bad of [
    'vm.compileFunction("return 1");',
    'vm.runInNewContext("1");',
    'const x = "node:vm";',
    'const f = Function("return 1");',
    'const g = AsyncFunction("return 1");',
    "const a = '/*'; eval('1'); const b = '*/';",
    '(0, eval)("1");',
    "globalThis['ev' + 'al']('1');",
    "setTimeout('alert(1)', 0);",
    "setInterval('alert(1)', 100);",
    "globalThis['Fun' + 'ction']('return 1');",
    "({}).constructor.constructor('return 1');",
  ]) {
    assert.equal(verifyUserscriptSafety(bad).ok, false, `verifyUserscriptSafety must reject: ${bad}`);
  }

  // 3. Sidecar CSP clickjacking headers (strict standalone loopback denial)
  assert.match(STRICT_SIDECAR_CSP, /frame-ancestors 'none'/);
  assert.equal(SECURITY_HEADERS['X-Frame-Options'], 'DENY');

  // 4. CI workflow enforces strict origin-only https:// scoped registry, npm cache, no-audit/no-fund/prefer-offline, split checkout/install, --ignore-scripts, and .npmrc cleanup
  const ciYml = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.equal(ciYml.includes('${host#http://}'), false, 'CI must not allow plaintext http:// Nexus mirror');
  assert.match(ciYml, /URL\.parse\(raw\)/);
  assert.match(ciYml, /parsed\.origin/);
  assert.match(ciYml, /cache:\s*'npm'/);
  assert.match(ciYml, /@jaeseongs95:registry=%s\/repository\/npm-group\//);
  assert.doesNotMatch(ciYml, /(?:^|['"\s])registry=%s\/repository\/npm-group\//);
  assert.match(ciYml, /audit=false\\nfund=false\\nupdate-notifier=false\\nprefer-offline=true/);
  assert.match(ciYml, /npm ci --omit=dev --ignore-scripts --prefer-offline --no-audit --no-fund --prefix "\$\{RUNNER_TEMP\}\/extenra"/);
  assert.match(ciYml, /npm ci --ignore-scripts --prefer-offline --no-audit --no-fund/);
  const extenraInstallStep = ciYml.match(/- name: Install Extenra dependencies[\s\S]*?(?=\n\s*- name:)/);
  assert.ok(extenraInstallStep, 'Install Extenra dependencies step must exist');
  assert.equal(extenraInstallStep[0].includes('NEXUS_NPM_TOKEN'), false, 'Extenra public prod install must not receive private registry token');
  assert.match(ciYml, /if:\s*always\(\)/);
  assert.match(ciYml, /rm -f "\$HOME\/\.npmrc"/);
  const lockJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package-lock.json'), 'utf8'));
  assert.match(String(lockJson.packages?.['node_modules/acorn']?.resolved || ''), /^https:\/\/registry\.npmjs\.org\/acorn\//);
  assert.equal('resolved' in (lockJson.packages?.['node_modules/@jaeseongs95/veridger-test-adapter'] || {}), false, 'Optional private adapter must not pin internal registry URL in public lockfile');

  // 5. Paths, Node version guard, and script version checks
  for (const dev of ['C:\\CONIN$', 'C:\\CONOUT$', 'C:\\CLOCK$']) {
    assert.equal(isUnsafeLocalPath(dev), true, `Expected reserved Windows device blocked: ${dev}`);
  }
  assert.equal(workspaceUriToLocalPath('file:///C:/foo/CONOUT$'), null);
  assert.equal(parseNodeMajor('24.0.0evil'), null);
  assert.equal(parseNodeMajor('024.0.0'), null);
  assert.equal(parseNodeMajor('24.19.0'), 24);
  assert.throws(() => assertSafeVersion('01.0.0'));
  assert.equal(assertSafeVersion('7.0.0'), '7.0.0');

  // 6. ls-inspector normalizes loopback origin via parsed.origin and rethrows non-network bugs
  const seenUrls = [];
  const blockedInspector = createAntigravityLsInspector({
    lsAddress: '127.0.0.1:43210?evil=1#frag',
    csrfToken: 'tok',
    fetchImpl: async (url) => {
      seenUrls.push(String(url));
      return { ok: true, status: 200, json: async () => ({ states: [] }) };
    },
  });
  const blockedRes = await blockedInspector.inspectRuntime();
  assert.equal(blockedRes.available, false);
  assert.equal(seenUrls.length, 0);

  const goodInspector = createAntigravityLsInspector({
    lsAddress: '127.0.0.1:43210',
    csrfToken: 'tok',
    fetchImpl: async (url) => {
      seenUrls.push(String(url));
      return { ok: true, status: 200, json: async () => ({ states: [] }) };
    },
  });
  assert.equal((await goodInspector.inspectRuntime()).available, true);
  assert.equal(seenUrls.every((u) => u.startsWith('http://127.0.0.1:43210/exa.')), true);

  const badInspector = createAntigravityLsInspector({
    lsAddress: '127.0.0.1:43210',
    csrfToken: 'tok',
    fetchImpl: async () => {
      throw new RangeError('unexpected logic defect');
    },
  });
  await assert.rejects(() => badInspector.inspectRuntime(), RangeError);

  // 8. manager-service masks confirmationPreview.command in upsertServer
  const svc = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({ exists: true, rawText: '{"mcpServers":{}}\n', sha256: 'abc', displayPath: 'p' }),
      writeGlobalConfig: async () => ({ ok: true, sha256: 'def' }),
      readPluginConfigs: async () => [],
      readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
    },
  });
  const previewRes = await svc.upsertServer({
    name: 'secret-cmd',
    spec: { command: 'https://user:PassWord99@example.com/tool' },
    expectedSha256: 'abc',
    confirmStdio: false,
  });
  assert.equal(previewRes.code, ERROR_CODES.CONFIRMATION_REQUIRED);
  assert.equal(String(previewRes.confirmationPreview?.command || '').includes('PassWord99'), false);

  // 9. host-config-store rejects unallowlisted diagnostic codes
  const hb = createHostBridgeConfigStore({
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: {
      scopes: [{ scopeId: 'antigravity:mcp-config', access: 'rw', maxBytes: 262144 }],
      read: async () => ({ ok: true, status: 'missing', data: null, rawText: null, sha256: null }),
      write: async () => ({
        ok: false,
        reason: 'ERR_UNKNOWN_FAKE',
        diagnostic: { code: 'ERR_UNKNOWN_FAKE', category: 'bad', safeSummary: 'secret=xyz' },
      }),
    },
  });
  const hbRes = await hb.writeGlobalConfig({ rawText: '{}', expectedSha256: null });
  assert.equal(hbRes.ok, false);
  assert.equal(hbRes.code, ERROR_CODES.IO_ERROR);
  assert.equal(String(hbRes.error || '').includes('secret=xyz'), false);
}));

test('NMCP-TC-086B: Hardlink, file symlink, and directory junction defenses without silent pass', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0010', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sec-links-'));
  try {
    await t.test('hardlink defense on read and fs-config-store', async (st) => {
      const origFile = path.join(tmpDir, 'orig.json');
      const hlDir = path.join(tmpDir, 'hl');
      fs.mkdirSync(hlDir, { recursive: true });
      const hardLink = path.join(hlDir, 'mcp_config.json');
      fs.writeFileSync(origFile, '{"mcpServers":{}}\n', 'utf8');
      try {
        fs.linkSync(origFile, hardLink);
      } catch (err) {
        if (err && (err.code === 'EPERM' || err.code === 'ENOTSUP' || err.code === 'EACCES')) {
          st.skip(`Hardlink creation unavailable on this OS/filesystem (${err.code})`);
          return;
        }
        throw err;
      }
      assert.throws(() => readScriptRegularFile(hardLink), /ERR_HARDLINK_NOT_ALLOWED/);
      const hlStore = createFsConfigStore({
        globalConfigPath: hardLink,
        backupDir: path.join(tmpDir, 'bkp'),
      });
      await assert.rejects(() => hlStore.readGlobalConfig(), (err) => err?.code === ERROR_CODES.WRITE_JAIL_VIOLATION);
    });

    await t.test('file symlink defense on readLegacyConfig', async (st) => {
      const symTarget = path.join(tmpDir, 'target.json');
      const symLegacy = path.join(tmpDir, 'legacy-link.json');
      fs.writeFileSync(symTarget, '{"mcpServers":{}}\n', 'utf8');
      try {
        fs.symlinkSync(symTarget, symLegacy, 'file');
      } catch (err) {
        if (err && (err.code === 'EPERM' || err.code === 'ENOTSUP' || err.code === 'EACCES')) {
          st.skip(`File symlink creation unavailable without elevated privilege (${err.code})`);
          return;
        }
        throw err;
      }
      const symStore = createFsConfigStore({
        globalConfigPath: path.join(tmpDir, 'mcp_config.json'),
        legacyConfigPath: symLegacy,
        backupDir: path.join(tmpDir, 'bkp2'),
      });
      await assert.rejects(() => symStore.readLegacyConfig(), (err) => err?.code === ERROR_CODES.WRITE_JAIL_VIOLATION);
    });

    await t.test('directory junction/symlink defense (always runs on non-privileged Windows)', async () => {
      const outsideDir = path.join(tmpDir, 'outside-dir');
      const junctionDir = path.join(tmpDir, 'junction-dir');
      fs.mkdirSync(outsideDir, { recursive: true });
      fs.writeFileSync(path.join(outsideDir, 'mcp_config.json'), '{"mcpServers":{}}\n', 'utf8');
      fs.symlinkSync(outsideDir, junctionDir, 'junction');
      const jStore = createFsConfigStore({
        globalConfigPath: path.join(junctionDir, 'mcp_config.json'),
        backupDir: path.join(tmpDir, 'bkp3'),
      });
      await assert.rejects(() => jStore.readGlobalConfig(), (err) => err?.code === ERROR_CODES.WRITE_JAIL_VIOLATION);
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}));

test('NMCP-TC-087: Panel status enum localization, APG/WCAG attribute allowlist, Label in Name, and initial Quick Panel corrupt recovery', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0011', async () => {
  const tEn = (k, ...args) => (typeof NATIVE_PANEL_I18N.en[k] === 'function' ? NATIVE_PANEL_I18N.en[k](...args) : NATIVE_PANEL_I18N.en[k]);
  const tKo = (k, ...args) => (typeof NATIVE_PANEL_I18N.ko[k] === 'function' ? NATIVE_PANEL_I18N.ko[k](...args) : NATIVE_PANEL_I18N.ko[k]);

  // Unknown status enum must never leak raw enum string
  const unknownView = resolveRuntimeStatusPresentation({ disabled: false, runtime: { status: 'MCP_SERVER_STATUS_FUTURE_RAW', toolCount: 2 } }, tEn);
  assert.equal(unknownView.statusText.includes('MCP_SERVER_STATUS_'), false);
  assert.match(unknownView.statusText, /Configured/);

  // SC 2.5.3 Label in Name
  assert.equal(tEn('refreshTitle').includes(tEn('refresh')), true);
  assert.equal(tKo('refreshTitle').includes(tKo('refresh')), true);
  assert.equal(tEn('refreshServerTitle', 'srv1').includes(tEn('refreshServer')), true);
  assert.equal(tKo('refreshServerTitle', 'srv1').includes(tKo('refreshServer')), true);

  // Expanded accessibility literal allowlist
  const attrs = new Map();
  const mockNode = { setAttribute: (k, v) => attrs.set(k, v) };
  for (const allowed of ['data-agy-mcp-theme', 'aria-controls', 'aria-labelledby', 'aria-describedby', 'aria-invalid', 'aria-live', 'aria-modal', 'tabindex', 'spellcheck']) {
    assert.equal(setSafeElementAttr(mockNode, allowed, 'val'), true, `Expected ${allowed} allowed`);
  }
  assert.equal(setSafeElementAttr(mockNode, 'onclick', 'alert(1)'), false);

  // Quick Panel preserves configCorruptDesktopRecovery on initial openQuickPanel()
  let openedPanelSpec = null;
  const runtime = {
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
    onUpdateStatusChange: () => () => {},
    onDispose: () => {},
    showToast: () => ({ id: 't', dismiss() {} }),
    confirm: async () => true,
    registerCommand: () => ({ dispose() {}, update() {} }),
    registerStatusItem: () => ({ dispose() {}, update() {} }),
    registerSectionAction: () => ({ dispose() {}, update() {} }),
    registerSettingsPage: () => ({ dispose() {}, update() {} }),
    openPanel: (spec) => {
      openedPanelSpec = spec;
      return { update() {}, close() {}, setTitle() {}, pushEscapeHandler: () => () => {} };
    },
    openModal: () => ({ close() {}, setTitle() {}, pushEscapeHandler: () => () => {} }),
    createStyleElementSafe: () => ({ textContent: '' }),
    createConfigService: () => ({
      getSnapshot: async () => ({
        ok: false,
        code: ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED,
        errors: [ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED],
      }),
    }),
    redactText: (x) => String(x || ''),
    signal: null,
  };
  const shell = createMcpV3Shell({ runtime });
  shell.start();
  await shell.refreshSnapshot();
  shell.openQuickPanel();
  assert.ok(openedPanelSpec, 'openQuickPanel must open panel');
  assert.match(JSON.stringify(openedPanelSpec), /Desktop|corrupt/i);
  shell.dispose();
}));

test('NMCP-TC-088: Renderer transpiler error boundaries, batch syntax check fallback, and deterministic test discovery sorting', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0012', () => {
  // 1. checkWrappedFunctionsSyntaxWithNode: empty, single-entry, and batch failure fallback identifying exact label
  checkWrappedFunctionsSyntaxWithNode([]);
  checkWrappedFunctionsSyntaxWithNode([{ source: 'return 1;', params: [], label: 'single.js' }]);
  assert.throws(
    () =>
      checkWrappedFunctionsSyntaxWithNode([
        { source: 'const ok = 1;', params: ['module'], label: 'good.js' },
        { source: 'const broken = ;', params: ['module'], label: 'bad-mod.js' },
      ]),
    /ERR_BUNDLE_SYNTAX_INVALID:bad-mod\.js:/
  );

  // 2. transpileEsmModuleToCjs aliased bindings, multiline export, and fail-closed import/export/raw guards
  const transpiled = transpileEsmModuleToCjs(
    `import { foo as bar } from './dep.mjs';\nconst x = bar;\nexport {\n  x as outVal\n};\n`,
    'core',
    'src/core/sample.mjs'
  );
  assert.match(transpiled, /const \{ foo: bar \} = require\("\.\/dep\.js"\);/);
  assert.match(transpiled, /exports\.outVal = x;/);

  assert.throws(() => transpileEsmModuleToCjs('const s = "</script>";', 'core', 'bad-raw.mjs'), /ERR_RENDERER_FORBIDDEN_RAW_SEQUENCE/);
  assert.throws(() => transpileEsmModuleToCjs("import { a } from './x.js';", 'core', 'bad-ext.mjs'), /ERR_RENDERER_UNSUPPORTED_IMPORT/);
  assert.throws(() => transpileEsmModuleToCjs("import { a } from 'node:fs';", 'core', 'bad-core.mjs'), /ERR_RENDERER_UNSUPPORTED_IMPORT/);
  assert.throws(() => transpileEsmModuleToCjs("import { a } from '../other/x.mjs';", 'renderer', 'bad-ren.mjs'), /ERR_RENDERER_UNSUPPORTED_IMPORT/);
  assert.throws(() => transpileEsmModuleToCjs("import { * as ns } from './x.mjs';", 'core', 'bad-bind.mjs'), /ERR_RENDERER_UNSUPPORTED_BINDING/);
  assert.throws(() => transpileEsmModuleToCjs("import foo from './x.mjs';", 'core', 'bad-imp.mjs'), /ERR_RENDERER_UNSUPPORTED_IMPORT_SYNTAX/);
  assert.throws(() => transpileEsmModuleToCjs("export { a } from './x.mjs';", 'core', 'bad-exp.mjs'), /ERR_RENDERER_UNSUPPORTED_EXPORT_SYNTAX/);

  // 3. collectTestFiles returns deterministic ASCII-sorted list and handles missing directories
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sort-tests-'));
  try {
    assert.deepEqual(collectTestFiles(path.join(tmpDir, 'missing')), []);
    fs.writeFileSync(path.join(tmpDir, 'z.test.mjs'), '', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'a.test.mjs'), '', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'm.test.mjs'), '', 'utf8');
    const found = collectTestFiles(tmpDir).map((p) => path.basename(p));
    assert.deepEqual(found, ['a.test.mjs', 'm.test.mjs', 'z.test.mjs']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}));
