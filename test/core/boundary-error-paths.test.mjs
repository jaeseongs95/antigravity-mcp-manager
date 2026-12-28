import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { McpManagerService } from '../../src/core/manager-service.mjs';
import { ERROR_CODES } from '../../src/core/model.mjs';
import {
  REDACTED_MASK,
  readSafeErrorStringProp,
  readSafeOwnDataProp,
  redactUrl,
  redactUrlParamValue,
  sanitizeJsonParseErrorMessage,
} from '../../src/core/secret-redactor.mjs';
import { sha256Hex } from '../../src/core/sha256.mjs';
import { createAntigravityLsInspector } from '../../src/adapters/antigravity/ls-inspector.mjs';
import { createFsConfigStore } from '../../src/adapters/fs-config-store.mjs';
import { statusForErrorCode } from '../../src/adapters/sidecar/http-app.mjs';
import { startDesktopMcpServer } from '../../src/adapters/antigravity/desktop-server.mjs';
import { createNativeMcpPanel } from '../../src/adapters/antigravity/renderer/native-mcp-panel.mjs';
import {
  buildUserscriptArtifacts,
  emitRemoteRegisterModulesSource,
  snapshotRendererBundle,
} from '../../scripts/build-userscript.mjs';
import { buildReleaseArtifacts } from '../../scripts/build-release-archive.mjs';
import { veridgerCase, veridgerKind } from '../helpers/veridger-adapter.mjs';

veridgerKind('UNIT');

function flushAsync(ticks = 8) {
  let p = Promise.resolve();
  for (let i = 0; i < ticks; i += 1) {
    p = p.then(() => new Promise((r) => setImmediate(r)));
  }
  return p;
}

class MiniElement {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attrs = new Map();
    this.listeners = new Map();
    this.style = {};
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.focused = false;
    this.focusCalls = 0;
    this._textContent = '';
    this.className = '';
    this.classList = {
      toggle: (token, force) => {
        const parts = String(this.className || '').split(/\s+/).filter(Boolean);
        const has = parts.includes(token);
        const enable = force === undefined ? !has : Boolean(force);
        if (enable && !has) parts.push(token);
        else if (!enable && has) parts.splice(parts.indexOf(token), 1);
        this.className = parts.join(' ');
        return enable;
      },
      contains: (token) => String(this.className || '').split(/\s+/).includes(token),
    };
  }

  get childNodes() {
    return this.children;
  }

  get firstChild() {
    return this.children[0] || null;
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this.children.map((c) => c.textContent || '').join('');
  }

  set textContent(val) {
    this.children = [];
    this._textContent = String(val ?? '');
  }

  appendChild(child) {
    if (!child) return child;
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(node, refNode) {
    if (!node) return node;
    if (node.parentNode) node.parentNode.removeChild(node);
    const idx = this.children.indexOf(refNode);
    node.parentNode = this;
    if (idx === -1) this.children.push(node);
    else this.children.splice(idx, 0, node);
    return node;
  }

  replaceChild(nextNode, oldNode) {
    const idx = this.children.indexOf(oldNode);
    if (idx === -1) return oldNode;
    if (nextNode.parentNode) nextNode.parentNode.removeChild(nextNode);
    oldNode.parentNode = null;
    nextNode.parentNode = this;
    this.children[idx] = nextNode;
    return oldNode;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  setAttribute(k, v) {
    this.attrs.set(k, String(v));
  }

  getAttribute(k) {
    return this.attrs.has(k) ? this.attrs.get(k) : null;
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }

  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx !== -1) list.splice(idx, 1);
  }

  focus() {
    this.focused = true;
    this.focusCalls += 1;
  }

  dispatch(type, event = {}) {
    const ev = {
      type,
      target: this,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      defaultPrevented: false,
      ...event,
    };
    const list = this.listeners.get(type) || [];
    for (const fn of list.slice()) {
      fn(ev);
    }
    return ev;
  }

  click() {
    return this.dispatch('click', {});
  }
}

function findByTestId(node, testId) {
  if (!node || typeof node !== 'object') return null;
  if (node.getAttribute?.('data-testid') === testId) return node;
  for (const child of node.children || []) {
    const hit = findByTestId(child, testId);
    if (hit) return hit;
  }
  return null;
}

function createFakeDocument() {
  return {
    createElement: (tag) => new MiniElement(tag),
    createTextNode: (text) => {
      const node = new MiniElement('#text');
      node._textContent = String(text ?? '');
      return node;
    },
    addEventListener() {},
    removeEventListener() {},
  };
}

function writeMinimalReleaseTree(rootDir, { schemaVersion = 4, bundleShaOverride = null } = {}) {
  fs.mkdirSync(path.join(rootDir, 'src', 'core'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'bundle', 'renderer'), { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'src', 'core', 'model.mjs'), 'export const X = 1;\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'bundle', 'package.json'), '{"type":"commonjs"}\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'bundle', 'renderer', 'index.js'), 'module.exports = {};\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'package.json'), JSON.stringify({ name: 'demo-addon', version: '1.0.0' }), 'utf8');
  fs.writeFileSync(path.join(rootDir, 'README.md'), '# demo\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'README.ko.md'), '# demo ko\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'CHANGELOG.md'), '# changelog\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'CHANGELOG.ko.md'), '# changelog ko\n', 'utf8');
  fs.mkdirSync(path.join(rootDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'assets', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'LICENSE'), 'MIT\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'plugin.json'), JSON.stringify({ name: 'demo-addon', version: '1.0.0' }), 'utf8');
  const snap = snapshotRendererBundle(fs.realpathSync(rootDir), {
    rootDir: 'bundle/renderer',
    entryFile: 'index.js',
    format: 'cjs',
  });
  fs.writeFileSync(
    path.join(rootDir, 'addon-manifest.json'),
    JSON.stringify({
      schemaVersion,
      pluginId: 'demo-addon',
      displayName: 'Demo Addon',
      version: '1.0.0',
      entry: { rendererBundle: { rootDir: 'bundle/renderer', entryFile: 'index.js', format: 'cjs' } },
      integrity: { rendererBundleSha256: bundleShaOverride || snap.bundleSha256 },
      permissions: { ui: { surfaces: ['settingsPage'] }, storage: { maxBytes: 1024 } },
    }),
    'utf8'
  );
  return snap;
}

test('NMCP-TC-089: ManagerService restores nested masked extensions and CLI args while preferring structured diagnostics', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0001', async () => {
  const secretQueryVal = 'tok_super_secret_987';
  const maskedQueryVal = redactUrlParamValue(secretQueryVal);
  const existingDoc = {
    mcpServers: {
      svc: {
        url: `https://example.com/mcp?token=${secretQueryVal}`,
        customMeta: {
          endpoint: `https://api.example.com/v1?api_key=${secretQueryVal}`,
          secretToken: 'nested_secret_value',
          items: [REDACTED_MASK, { inner: REDACTED_MASK }, 'plain'],
          deep: { a: { b: { c: { d: { e: { f: { g: 'too_deep_orig' } } } } } } },
        },
      },
      cli: {
        command: 'npx',
        args: ['--token=cli_secret_value_1', '--mode=read'],
      },
    },
  };
  let storedRaw = JSON.stringify(existingDoc, null, 2);
  let storedSha = await sha256Hex(storedRaw);

  const svc = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({ exists: true, rawText: storedRaw, sha256: storedSha, displayPath: 'mem' }),
      writeGlobalConfig: async ({ rawText }) => {
        storedRaw = rawText;
        storedSha = await sha256Hex(rawText);
        return {
          ok: true,
          sha256: storedSha,
          hostRefreshed: false,
          hostRefreshReason: 'RAW_SECRET_REASON_SHOULD_NOT_ECHO',
          hostRefreshDiagnostic: {
            code: 'ERR_HOST_REFRESH_TIMEOUT',
            category: 'host',
            safeSummary: 'Host refresh timed out.',
          },
        };
      },
      readPluginConfigs: async () => [],
      readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
    },
    runtimeInspector: {
      inspectRuntime: async () => ({
        available: true,
        servers: {
          svc: {
            status: 'MCP_SERVER_STATUS_ERROR',
            toolCount: -5,
            error: 'RAW_RUNTIME_SECRET_SHOULD_NOT_ECHO',
            diagnostic: {
              code: 'ERR_NETWORK',
              category: 'network',
              safeSummary: 'Network connection failed.',
            },
          },
        },
        plugins: [],
      }),
    },
  });

  // Update HTTP server sending masked nested extensions and masked query parameter
  const snapBefore = await svc.getSnapshot();
  const cliEntry = snapBefore.globalConfig.servers.find((s) => s.name === 'cli');
  assert.ok(cliEntry);
  const prevArgsMasked = cliEntry.spec.args;
  const upsertRes = await svc.upsertServer({
    name: 'svc',
    originalName: 'svc',
    expectedSha256: storedSha,
    spec: {
      url: `https://example.com/mcp?token=${maskedQueryVal}`,
      customMeta: {
        endpoint: `https://api.example.com/v1?api_key=${maskedQueryVal}`,
        secretToken: REDACTED_MASK,
        items: [REDACTED_MASK, { inner: REDACTED_MASK }, 'updated', 'extra'],
        deep: { a: { b: { c: { d: { e: { f: { g: REDACTED_MASK } } } } } } },
        newKey: 'added',
      },
    },
    confirmStdio: false,
  });
  assert.equal(upsertRes.ok, true);
  assert.equal(upsertRes.hostRefreshed, false);
  assert.equal(upsertRes.hostRefreshDiagnostic?.code, 'ERR_HOST_REFRESH_TIMEOUT');
  assert.equal(upsertRes.hostRefreshReason.includes('RAW_SECRET_REASON_SHOULD_NOT_ECHO'), false);

  const saved = JSON.parse(storedRaw).mcpServers.svc;
  assert.equal(saved.url, `https://example.com/mcp?token=${secretQueryVal}`);
  assert.equal(saved.customMeta.endpoint, `https://api.example.com/v1?api_key=${secretQueryVal}`);
  assert.equal(saved.customMeta.secretToken, 'nested_secret_value');
  assert.equal(saved.customMeta.items[0], REDACTED_MASK);
  assert.deepEqual(saved.customMeta.items[1], { inner: REDACTED_MASK });
  // applyUpsertToDocument losslessly preserves existing unknown extension fields on structured updates
  assert.equal(saved.customMeta.items[2], 'plain');
  assert.equal(saved.customMeta.items.length, 3);
  assert.equal(saved.customMeta.deep.a.b.c.d.e.f.g, 'too_deep_orig');
  assert.equal(Object.hasOwn(saved.customMeta, 'newKey'), false);

  // Update Stdio server preserving masked CLI secret arg
  const cliRes = await svc.upsertServer({
    name: 'cli',
    originalName: 'cli',
    expectedSha256: storedSha,
    spec: {
      command: 'npx',
      args: [prevArgsMasked[0], '--mode=write'],
    },
    confirmStdio: true,
  });
  assert.equal(cliRes.ok, true);
  assert.deepEqual(JSON.parse(storedRaw).mcpServers.cli.args, ['--token=cli_secret_value_1', '--mode=write']);

  // Runtime normalization prefers diagnostic safeSummary and clamps negative toolCount
  const snapAfter = await svc.getSnapshot();
  const rt = snapAfter.globalConfig.servers[0].runtime;
  assert.equal(rt.toolCount, 0);
  assert.equal(rt.diagnostic?.code, 'ERR_NETWORK');
  assert.equal(rt.error.includes('RAW_RUNTIME_SECRET_SHOULD_NOT_ECHO'), false);
}));

test('NMCP-TC-090: Build scripts reject unsafe JSON modules, invalid bundle specs, schema drift, and stale manifest hashes', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0002', () => {
  // emitRemoteRegisterModulesSource JSON safety checks
  assert.throws(
    () => emitRemoteRegisterModulesSource(new Map([['bad.json', Buffer.from('{"__proto__":{"polluted":true}}', 'utf8')]])),
    /ERR_UNSAFE_JSON_PROTO_KEY/
  );
  const deepJson = `${'['.repeat(70)}1${']'.repeat(70)}`;
  assert.throws(
    () => emitRemoteRegisterModulesSource(new Map([['deep.json', Buffer.from(deepJson, 'utf8')]])),
    /ERR_JSON_MAX_DEPTH_EXCEEDED/
  );
  const okJsonSrc = emitRemoteRegisterModulesSource(new Map([['ok.json', Buffer.from('[{"k":"v"}]', 'utf8')]]));
  assert.match(okJsonSrc, /ok\.json/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-build-err-'));
  try {
    const realTmp = fs.realpathSync(tmpDir);
    // snapshotRendererBundle invalid spec boundaries
    assert.throws(() => snapshotRendererBundle(realTmp, null), /ERR_MISSING_RENDERER_BUNDLE/);
    assert.throws(() => snapshotRendererBundle(realTmp, { format: 'esm', rootDir: 'bundle', entryFile: 'a.js' }), /ERR_UNSUPPORTED_RENDERER_BUNDLE_FORMAT/);
    assert.throws(() => snapshotRendererBundle(realTmp, { format: 'cjs', rootDir: '', entryFile: 'a.js' }), /ERR_RENDERER_UNSAFE_PATH/);
    assert.throws(() => snapshotRendererBundle(realTmp, { format: 'cjs', rootDir: '../escape', entryFile: 'a.js' }), /ERR_RENDERER_UNSAFE_PATH/);
    assert.throws(() => snapshotRendererBundle(realTmp, { format: 'cjs', rootDir: 'bundle', entryFile: 'CON.js' }), /ERR_RENDERER_UNSAFE_PATH/);
    assert.throws(() => snapshotRendererBundle(realTmp, { format: 'cjs', rootDir: 'bundle', entryFile: 'a.json' }), /ERR_RENDERER_UNSAFE_PATH/);
    assert.throws(() => snapshotRendererBundle(realTmp, { format: 'cjs', rootDir: 'missing-dir', entryFile: 'a.js' }), /ERR_RENDERER_NOT_FOUND/);

    const fileAsRoot = path.join(realTmp, 'not-a-dir');
    fs.writeFileSync(fileAsRoot, 'x', 'utf8');
    assert.throws(() => snapshotRendererBundle(realTmp, { format: 'cjs', rootDir: 'not-a-dir', entryFile: 'a.js' }), /ERR_RENDERER_NOT_FOUND/);

    const badExtDir = path.join(realTmp, 'bad-ext');
    fs.mkdirSync(badExtDir, { recursive: true });
    fs.writeFileSync(path.join(badExtDir, 'notes.txt'), 'nope', 'utf8');
    assert.throws(() => snapshotRendererBundle(realTmp, { format: 'cjs', rootDir: 'bad-ext', entryFile: 'index.js' }), /ERR_BUNDLE_UNSAFE_PATH/);

    const missingEntryDir = path.join(realTmp, 'no-entry');
    fs.mkdirSync(missingEntryDir, { recursive: true });
    fs.writeFileSync(path.join(missingEntryDir, 'other.js'), 'module.exports = {};\n', 'utf8');
    assert.throws(() => snapshotRendererBundle(realTmp, { format: 'cjs', rootDir: 'no-entry', entryFile: 'index.js' }), /ERR_RENDERER_NOT_FOUND/);

    // buildUserscriptArtifacts schema & integrity mismatch
    const badSchemaDir = path.join(realTmp, 'bad-schema');
    writeMinimalReleaseTree(badSchemaDir, { schemaVersion: 3 });
    assert.throws(
      () => buildUserscriptArtifacts({
        pluginDir: badSchemaDir,
        manifestPath: path.join(badSchemaDir, 'addon-manifest.json'),
        outDir: path.join(realTmp, 'out-us-1'),
      }),
      /ERR_UNSUPPORTED_SCHEMA_VERSION/
    );
    assert.throws(
      () => buildReleaseArtifacts({
        rootDir: badSchemaDir,
        outDir: path.join(realTmp, 'out-rel-1'),
        includeUserscript: false,
      }),
      /ERR_RELEASE_UNSUPPORTED_SCHEMA_VERSION/
    );

    const staleDir = path.join(realTmp, 'stale-bundle');
    writeMinimalReleaseTree(staleDir, { bundleShaOverride: '0'.repeat(64) });
    assert.throws(
      () => buildUserscriptArtifacts({
        pluginDir: staleDir,
        manifestPath: path.join(staleDir, 'addon-manifest.json'),
        outDir: path.join(realTmp, 'out-us-2'),
      }),
      /ERR_MANIFEST_BUNDLE_INTEGRITY_MISMATCH/
    );
    assert.throws(
      () => buildReleaseArtifacts({
        rootDir: staleDir,
        outDir: path.join(realTmp, 'out-rel-2'),
        includeUserscript: false,
      }),
      /ERR_RELEASE_RENDERER_BUNDLE_STALE/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}));

test('NMCP-TC-091: Adapter error boundaries propagate non-network failures, map 503, and rethrow unexpected FS errors', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0003', async () => {
  // http-app status codes
  assert.equal(statusForErrorCode(ERROR_CODES.REMOTE_HOST_NOT_CONNECTED), 503);
  assert.equal(statusForErrorCode(ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED), 409);

  // ls-inspector aborted signal, SyntaxError vs non-SyntaxError, network code vs unexpected code
  let fetchCalls = 0;
  const aborted = new AbortController();
  aborted.abort();
  const inspectorAborted = createAntigravityLsInspector({
    lsAddress: '127.0.0.1:40000',
    csrfToken: 'tok',
    fetchImpl: async () => { fetchCalls += 1; return { ok: true, json: async () => ({}) }; },
  });
  const abortedRes = await inspectorAborted.inspectRuntime([], { signal: aborted.signal });
  assert.equal(abortedRes.available, false);
  assert.equal(fetchCalls, 0);

  const inspectorNonSyntax = createAntigravityLsInspector({
    lsAddress: '127.0.0.1:40000',
    csrfToken: 'tok',
    fetchImpl: async () => ({ ok: true, json: async () => { throw new RangeError('boom'); } }),
  });
  await assert.rejects(() => inspectorNonSyntax.inspectRuntime([]), /RangeError|boom/);

  const inspectorNetCode = createAntigravityLsInspector({
    lsAddress: '127.0.0.1:40000',
    csrfToken: 'tok',
    fetchImpl: async () => { throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }); },
  });
  assert.equal((await inspectorNetCode.inspectRuntime([])).available, false);

  const inspectorUnexpected = createAntigravityLsInspector({
    lsAddress: '127.0.0.1:40000',
    csrfToken: 'tok',
    fetchImpl: async () => { throw Object.assign(new Error('bug'), { code: 'ERR_UNEXPECTED_BUG' }); },
  });
  await assert.rejects(() => inspectorUnexpected.inspectRuntime([]), /bug/);

  // fs-config-store readLegacyConfig & readPluginConfigs unexpected error rethrow + ENOTDIR
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-fs-err-'));
  try {
    const fileAsParent = path.join(tmpDir, 'plain-file');
    fs.writeFileSync(fileAsParent, 'x', 'utf8');
    const store = createFsConfigStore({
      globalConfigPath: path.join(tmpDir, 'mcp_config.json'),
      pluginRoots: [path.join(tmpDir, 'plugins')],
      legacyConfigPath: path.join(fileAsParent, 'legacy.json'),
      backupDir: path.join(tmpDir, 'backups'),
    });
    await assert.rejects(() => store.readLegacyConfig(), (err) => err?.code === ERROR_CODES.WRITE_JAIL_VIOLATION);

    const origLstat = fs.lstatSync;
    const origReaddir = fs.readdirSync;
    try {
      const legacyTarget = path.join(tmpDir, 'legacy-target.json');
      const eioStore = createFsConfigStore({
        globalConfigPath: path.join(tmpDir, 'mcp_config.json'),
        pluginRoots: [path.join(tmpDir, 'plugins-eio')],
        legacyConfigPath: legacyTarget,
        backupDir: path.join(tmpDir, 'backups'),
      });
      fs.lstatSync = (p, ...rest) => {
        if (String(p) === legacyTarget) throw Object.assign(new Error('disk-eio'), { code: 'EIO' });
        return origLstat.call(fs, p, ...rest);
      };
      await assert.rejects(() => eioStore.readLegacyConfig(), (err) => err?.code === 'EIO');

      fs.lstatSync = origLstat;
      const pluginsRoot = path.join(tmpDir, 'plugins-eio');
      fs.mkdirSync(pluginsRoot, { recursive: true });
      const resolvedPluginsRoot = path.resolve(pluginsRoot);
      const realPluginsRoot = fs.realpathSync(pluginsRoot);
      fs.readdirSync = (p, ...rest) => {
        const candidate = path.resolve(String(p));
        if (candidate === resolvedPluginsRoot || candidate === realPluginsRoot) {
          throw Object.assign(new Error('readdir-eio'), { code: 'EIO' });
        }
        return origReaddir.call(fs, p, ...rest);
      };
      await assert.rejects(() => eioStore.readPluginConfigs(), (err) => err?.code === 'EIO');
    } finally {
      fs.lstatSync = origLstat;
      fs.readdirSync = origReaddir;
    }

    // desktop-server returns 500 JSON when service handler throws unexpectedly
    const srv = await startDesktopMcpServer({ homeDir: tmpDir, port: 0 });
    const origGetSnapshot = McpManagerService.prototype.getSnapshot;
    try {
      McpManagerService.prototype.getSnapshot = async () => { throw new Error('boom-500'); };
      const res = await fetch(`http://127.0.0.1:${srv.port}/api/snapshot`, {
        method: 'POST',
        headers: {
          Host: `127.0.0.1:${srv.port}`,
          Origin: `http://127.0.0.1:${srv.port}`,
          'Content-Type': 'application/json',
          'x-sidecar-token': srv.token,
        },
        body: '{}',
      });
      assert.equal(res.status, 500);
      const body = await res.json();
      assert.equal(body.ok, false);
      assert.equal(JSON.stringify(body).includes('boom-500'), false);
    } finally {
      McpManagerService.prototype.getSnapshot = origGetSnapshot;
      await srv.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}));

test('NMCP-TC-092: NativeMcpPanel handles dirty raw confirm, APG Tabs keyboard/IME, openExternal rejection, Smart Paste errors, and corrupt retry', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0004', async () => {
  const prevDoc = globalThis.document;
  globalThis.document = createFakeDocument();
  try {
    let rawText = JSON.stringify({ mcpServers: { alpha: { url: 'https://example.com/mcp' } } }, null, 2);
    let sha = await sha256Hex(rawText);
    let confirmResult = false;
    let confirmCalls = 0;
    let loadCalls = 0;

    const service = new McpManagerService({
      configStore: {
        readGlobalConfig: async () => {
          loadCalls += 1;
          return { exists: true, rawText, sha256: sha, displayPath: 'mem' };
        },
        writeGlobalConfig: async ({ rawText: next }) => {
          rawText = next;
          sha = await sha256Hex(next);
          return { ok: true, sha256: sha };
        },
        readPluginConfigs: async () => [],
        readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
      },
    });
    const origPreview = service.previewSmartPaste.bind(service);
    service.previewSmartPaste = () => {
      throw new Error('smart-paste-boom token=SuperSecretPaste123');
    };

    const runtime = {
      getSurface: () => 'desktop',
      getLayoutMode: () => 'desktop',
      hasConfigBridge: () => true,
      hasRemoteHostBridge: () => false,
      getRemoteBridgeState: () => ({ available: false, connected: false, baseUrl: null }),
      getConfigStoreMode: () => 'host-bridge',
      resolveEffectiveLang: () => 'en',
      readSavedLang: () => 'en',
      loadSavedLang: async () => 'en',
      writeSavedLang: () => true,
      getThemeMode: () => 'dark',
      onThemeChange: () => () => {},
      onLocaleChange: () => () => {},
      onRemoteBridgeChange: () => () => {},
      onVisibilityChange: () => () => {},
      isVisible: () => true,
      canOpenExternal: () => true,
      hasUpdates: () => true,
      openExternal: async () => { throw new Error('open-external-rejected'); },
      getUpdateStatus: () => ({
        supported: true,
        updateAvailable: true,
        latestVersion: '8.0.0',
        releaseUrl: 'https://github.com/jaeseongs95/antigravity-mcp-manager/releases/tag/v8.0.0',
      }),
      checkForUpdates: async () => ({ ok: true }),
      onUpdateStatusChange: () => () => {},
      confirm: async () => {
        confirmCalls += 1;
        return confirmResult;
      },
      showToast() {},
    };

    const panel = createNativeMcpPanel({
      service,
      runtime,
      mode: 'host-bridge',
      showLangSwitch: false,
      showUpdates: true,
    });
    await flushAsync();

    // Release link openExternal rejection sets warning banner without unhandled rejection
    const relLink = findByTestId(panel.element, 'link-update-release');
    assert.ok(relLink);
    relLink.click();
    await flushAsync();
    assert.match(findByTestId(panel.element, 'status-banner')?.textContent || '', /browser|open|브라우저/i);

    // APG Tabs: IME guard ignores ArrowRight; non-IME ArrowRight switches to Raw & focuses tabRaw; Home switches back
    const tabServers = findByTestId(panel.element, 'tab-servers');
    const tabRaw = findByTestId(panel.element, 'tab-raw');
    const tablist = tabServers.parentNode;
    tablist.dispatch('keydown', { key: 'ArrowRight', isComposing: true });
    assert.equal(tabRaw.focusCalls, 0);
    tablist.dispatch('keydown', { key: 'ArrowRight', isComposing: false });
    await flushAsync();
    assert.equal(tabRaw.focusCalls, 1);

    // Dirty raw draft confirm cancel keeps draft, confirm accept discards and reloads
    const rawTa = findByTestId(panel.element, 'raw-json-textarea');
    assert.ok(rawTa);
    rawTa.value = '{"dirty":true}';
    rawTa.dispatch('input', {});
    const beforeLoads = loadCalls;
    const btnRefresh = findByTestId(panel.element, 'btn-refresh');
    confirmResult = false;
    btnRefresh.click();
    await flushAsync();
    assert.equal(confirmCalls, 1);
    assert.equal(loadCalls, beforeLoads);
    assert.equal(findByTestId(panel.element, 'raw-json-textarea')?.value, '{"dirty":true}');

    confirmResult = true;
    btnRefresh.click();
    await flushAsync();
    assert.equal(confirmCalls, 2);
    assert.ok(loadCalls > beforeLoads);

    // Switch back via Home key
    tablist.dispatch('keydown', { key: 'Home', isComposing: false });
    await flushAsync();
    assert.equal(tabServers.focusCalls, 1);

    // Smart Paste throwing error clears preview and redacts secret
    const btnPaste = findByTestId(panel.element, 'btn-toggle-smart-paste');
    assert.ok(btnPaste);
    btnPaste.click();
    await flushAsync();
    const btnPreview = findByTestId(panel.element, 'btn-preview-paste');
    assert.ok(btnPreview);
    btnPreview.click();
    await flushAsync();
    const bannerTxt = findByTestId(panel.element, 'status-banner')?.textContent || '';
    assert.match(bannerTxt, /ERR_INTERNAL_ERROR|Failed to load MCP configuration|MCP 설정을 불러오지|REDACTED|failed/i);
    assert.equal(bannerTxt.includes('SuperSecretPaste123'), false);
    service.previewSmartPaste = origPreview;
    panel.dispose();

    // Corrupt config retry button triggers reload
    let corruptLoads = 0;
    const corruptPanel = createNativeMcpPanel({
      service: new McpManagerService({
        configStore: {
          readGlobalConfig: async () => {
            corruptLoads += 1;
            throw Object.assign(new Error('corrupt'), {
              code: ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED,
              diagnostic: { code: ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED, category: 'config', safeSummary: 'Desktop recovery required.' },
            });
          },
          writeGlobalConfig: async () => ({ ok: false, code: ERROR_CODES.CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED }),
          readPluginConfigs: async () => [],
          readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
        },
      }),
      runtime,
      mode: 'host-bridge',
      showLangSwitch: false,
    });
    await flushAsync();
    const retryBtn = findByTestId(corruptPanel.element, 'btn-retry-corrupt-config');
    assert.ok(retryBtn);
    const beforeCorruptLoads = corruptLoads;
    retryBtn.click();
    await flushAsync();
    assert.ok(corruptLoads > beforeCorruptLoads);
    corruptPanel.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
}));

test('NMCP-TC-093: Safe property reads, nested URL parameter redaction, JSON syntax allowlist, and panel quota insertBefore', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0005', async () => {
  // Closed-key safe property read immune to throwing Proxy traps and hostile DOMException prototype getters
  const throwingProxy = new Proxy({}, {
    getOwnPropertyDescriptor() {
      throw new Error('trap-boom');
    },
  });
  assert.equal(readSafeOwnDataProp(throwingProxy, 'safeSummary'), undefined);
  const benignObj = { safeSummary: 'ok-summary' };
  assert.equal(readSafeOwnDataProp(benignObj, 'safeSummary'), 'ok-summary');

  if (typeof DOMException === 'function') {
    const fakeDomEx = Object.create(DOMException.prototype);
    assert.equal(readSafeErrorStringProp(fakeDomEx, 'message'), '');
  }

  // Encoded and embedded userinfo in URL tokens & parameter values
  assert.equal(redactUrlParamValue('plain_value'), 'plain_value');
  const encHttp = encodeURIComponent('https://alice:TopSecret1@nested.example/path');
  assert.equal(redactUrlParamValue(encHttp).includes('TopSecret1'), false);
  assert.equal(redactUrlParamValue('prefix https://bob:TopSecret2@embedded.example/p').includes('TopSecret2'), false);
  const encBackslash = encodeURIComponent('https:\\\\carol:TopSecret3@bs.example/p');
  assert.equal(redactUrl(`https://outer.example/cb?next=${encBackslash}`).includes('TopSecret3'), false);
  const encSchemeRel = encodeURIComponent('//dave:TopSecret4@sr.example/p');
  assert.equal(redactUrl(`https://outer.example/cb?${encSchemeRel}`).includes('TopSecret4'), false);

  // JSON parse error allowlist maps unterminated string without echoing raw secret fragments
  const jsonMsg = sanitizeJsonParseErrorMessage('Unterminated string in JSON at position 12 secret=XYZ999');
  assert.match(jsonMsg, /Invalid string literal in JSON/);
  assert.equal(jsonMsg.includes('XYZ999'), false);

  // Remote-draft quota badge inserts cleanly via insertBefore when action buttons already occupy the bar
  const prevDoc = globalThis.document;
  globalThis.document = createFakeDocument();
  try {
    let resolveQuota;
    let markQuotaRequested;
    const quotaRequested = new Promise((r) => { markQuotaRequested = r; });
    const quotaPromise = new Promise((r) => { resolveQuota = r; });
    const rawText = JSON.stringify({ mcpServers: {} });
    const sha = await sha256Hex(rawText);
    const panel = createNativeMcpPanel({
      service: new McpManagerService({
        configStore: {
          readGlobalConfig: async () => ({ exists: true, rawText, sha256: sha, displayPath: 'draft' }),
          writeGlobalConfig: async () => ({ ok: true, sha256: sha }),
          readPluginConfigs: async () => [],
          readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
        },
      }),
      runtime: {
        getSurface: () => 'remote-web',
        getLayoutMode: () => 'desktop',
        hasConfigBridge: () => false,
        hasRemoteHostBridge: () => false,
        getRemoteBridgeState: () => ({ available: false, connected: false, baseUrl: null }),
        getConfigStoreMode: () => 'remote-draft',
        resolveEffectiveLang: () => 'en',
        readSavedLang: () => 'en',
        loadSavedLang: async () => 'en',
        writeSavedLang: () => true,
        getThemeMode: () => 'dark',
        onThemeChange: () => () => {},
        onLocaleChange: () => () => {},
        onRemoteBridgeChange: () => () => {},
        onVisibilityChange: () => () => {},
        isVisible: () => true,
        getStorageQuota: () => {
          markQuotaRequested();
          return quotaPromise;
        },
        showToast() {},
      },
      mode: 'remote-draft',
      showLangSwitch: false,
    });
    await quotaRequested;
    await flushAsync();
    const ioBar = findByTestId(panel.element, 'remote-io-bar');
    assert.ok(ioBar && ioBar.children.length >= 2);
    resolveQuota({ usedBytes: 1024, maxBytes: 10240 });
    await flushAsync();
    const badge = findByTestId(panel.element, 'remote-storage-quota');
    assert.ok(badge);
    assert.match(badge.textContent, /10%/);
    panel.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
}));
