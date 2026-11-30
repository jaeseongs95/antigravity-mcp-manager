import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_HOST_LIB_BASE_URL,
  DEFAULT_HOST_LIB_URL,
  buildUserscriptArtifacts,
  normalizeHostLibUrl,
  verifyUserscriptSafety,
} from '../../scripts/build-userscript.mjs';
import {
  RENDERER_OUTPUT_PATH,
  assembleRendererSource,
  buildRendererFile,
} from '../../scripts/build-renderer.mjs';
import { collectTestFiles, runAllTests } from '../../scripts/run-tests.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

test('NMCP-TC-051 (Scripts Unit): covers build-userscript.mjs validation, SRI file hashing, syntax & sink guards, CLI modes, build-renderer.mjs, and run-tests.mjs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-scripts-cov-'));
  try {
    // 1. normalizeHostLibUrl error branches & hostLibFile hashing
    assert.throws(() => normalizeHostLibUrl('not-a-url'), /ERR_INVALID_HOST_LIB_URL/);
    assert.throws(() => normalizeHostLibUrl('http://example.com/lib.js'), /ERR_HOST_LIB_URL_MUST_BE_HTTPS/);
    assert.throws(() => normalizeHostLibUrl('https://user:pass@example.com/lib.js'), /ERR_HOST_LIB_URL_UNSAFE/);
    assert.throws(() => normalizeHostLibUrl('https://example.com/lib.js?a=1'), /ERR_HOST_LIB_URL_UNSAFE/);
    assert.throws(() => normalizeHostLibUrl(DEFAULT_HOST_LIB_URL, { hostLibSha256: 'short' }), /ERR_INVALID_HOST_LIB_SHA256/);
    assert.throws(
      () => normalizeHostLibUrl(DEFAULT_HOST_LIB_URL, { hostLibFile: path.join(tmpDir, 'missing.js') }),
      /ERR_HOST_LIB_FILE_NOT_FOUND/
    );

    const fakeLib = path.join(tmpDir, 'host.lib.js');
    fs.writeFileSync(fakeLib, 'console.log("host");\n', 'utf8');
    const libSha = crypto.createHash('sha256').update(fs.readFileSync(fakeLib)).digest('hex');
    assert.equal(
      normalizeHostLibUrl(DEFAULT_HOST_LIB_BASE_URL, { hostLibFile: fakeLib }),
      `${DEFAULT_HOST_LIB_BASE_URL}#sha256=${libSha}`
    );
    assert.throws(
      () => normalizeHostLibUrl(DEFAULT_HOST_LIB_BASE_URL, { hostLibFile: fakeLib, hostLibSha256: '0'.repeat(64) }),
      /ERR_HOST_LIB_SHA256_MISMATCH/
    );
    assert.throws(
      () => normalizeHostLibUrl(DEFAULT_HOST_LIB_URL, { hostLibFile: fakeLib }),
      /ERR_HOST_LIB_SHA256_MISMATCH/
    );
    assert.throws(
      () => normalizeHostLibUrl(DEFAULT_HOST_LIB_BASE_URL),
      /ERR_HOST_LIB_SRI_REQUIRED/
    );
    assert.equal(
      normalizeHostLibUrl(DEFAULT_HOST_LIB_BASE_URL, { allowUnpinned: true }),
      DEFAULT_HOST_LIB_BASE_URL
    );

    // SEC-02: invalid pluginId, missing renderer, and symlink escape confinement
    const badIdDir = path.join(tmpDir, 'bad-id-plugin');
    fs.mkdirSync(badIdDir, { recursive: true });
    fs.writeFileSync(path.join(badIdDir, 'r.js'), 'const x = 1;\n', 'utf8');
    const badIdManifest = path.join(badIdDir, 'addon-manifest.json');
    fs.writeFileSync(
      badIdManifest,
      JSON.stringify({ schemaVersion: 3, pluginId: '../evil', entry: { rendererScript: 'r.js' } }),
      'utf8'
    );
    assert.throws(
      () => buildUserscriptArtifacts({ manifestPath: badIdManifest, pluginDir: badIdDir, outDir: tmpDir }),
      /ERR_INVALID_PLUGIN_ID/
    );

    const missingRendererManifest = path.join(badIdDir, 'missing-renderer.json');
    fs.writeFileSync(
      missingRendererManifest,
      JSON.stringify({ schemaVersion: 3, pluginId: 'valid-id', entry: { rendererScript: 'missing.js' } }),
      'utf8'
    );
    assert.throws(
      () => buildUserscriptArtifacts({ manifestPath: missingRendererManifest, pluginDir: badIdDir, outDir: tmpDir }),
      /ERR_RENDERER_NOT_FOUND/
    );

    // 2. verifyUserscriptSafety: syntax error & forbidden sink detection
    const badSyntax = verifyUserscriptSafety('function broken( {');
    assert.equal(badSyntax.ok, false);
    assert.ok(badSyntax.violations.some((v) => v.startsWith('SYNTAX_ERROR:')));

    const badSink = verifyUserscriptSafety('const x = el.innerHTML; eval("1");');
    assert.equal(badSink.ok, false);
    assert.ok(badSink.violations.some((v) => v.startsWith('FORBIDDEN_SINK:')));

    // 3. buildUserscriptArtifacts error branches & optional permissions sanitization
    const badSchemaPath = path.join(tmpDir, 'bad-schema.json');
    fs.writeFileSync(badSchemaPath, JSON.stringify({ schemaVersion: 2 }), 'utf8');
    assert.throws(() => buildUserscriptArtifacts({ manifestPath: badSchemaPath, outDir: tmpDir }), /ERR_UNSUPPORTED_SCHEMA_VERSION/);

    const noRendererPath = path.join(tmpDir, 'no-renderer.json');
    fs.writeFileSync(noRendererPath, JSON.stringify({ schemaVersion: 3, entry: {} }), 'utf8');
    assert.throws(() => buildUserscriptArtifacts({ manifestPath: noRendererPath, outDir: tmpDir }), /ERR_MISSING_RENDERER_SCRIPT/);

    const escapePath = path.join(tmpDir, 'escape.json');
    fs.writeFileSync(escapePath, JSON.stringify({ schemaVersion: 3, entry: { rendererScript: '../outside.js' } }), 'utf8');
    assert.throws(() => buildUserscriptArtifacts({ manifestPath: escapePath, pluginDir: tmpDir, outDir: tmpDir }), /ERR_RENDERER_OUTSIDE_PLUGIN_DIR/);

    assert.throws(
      () => buildUserscriptArtifacts({ outDir: tmpDir, updateBaseUrl: 'http://insecure.example' }),
      /ERR_INVALID_UPDATE_BASE_URL_MUST_BE_HTTPS/
    );
    assert.throws(
      () => buildUserscriptArtifacts({ outDir: tmpDir, updateBaseUrl: 'https://example.com/a?x=1' }),
      /ERR_INVALID_UPDATE_BASE_URL_UNSAFE/
    );
    assert.throws(
      () => buildUserscriptArtifacts({ outDir: tmpDir, updateBaseUrl: 'not-a-url' }),
      /ERR_INVALID_UPDATE_BASE_URL/
    );

    // Manifest with net/dom/events/services permissions -> exercises sanitizeRemotePermissions full paths
    const richPluginDir = path.join(tmpDir, 'rich-plugin');
    fs.mkdirSync(richPluginDir, { recursive: true });
    fs.writeFileSync(path.join(richPluginDir, 'r.js'), 'const ok = 1;\n', 'utf8');
    const richManifest = path.join(richPluginDir, 'addon-manifest.json');
    fs.writeFileSync(
      richManifest,
      JSON.stringify({
        schemaVersion: 3,
        pluginId: 'rich-test',
        displayName: 'Rich Test',
        version: '1.0.0',
        capabilities: ['renderer', 'configBridge'],
        entry: { rendererScript: 'r.js' },
        permissions: {
          ui: { modals: true },
          storage: { maxBytes: 1024 },
          events: { listen: ['a'] },
          services: { provide: [] },
          net: { httpsHosts: ['api.example'], localLoopback: ['127.0.0.1'], userApprovedHttps: true },
          dom: { anchors: ['body'], documentTransform: true },
        },
      }),
      'utf8'
    );
    const richOut = path.join(tmpDir, 'rich-out');
    const richRes = buildUserscriptArtifacts({
      manifestPath: richManifest,
      pluginDir: richPluginDir,
      outDir: richOut,
      updateBaseUrl: 'https://example.com/releases///',
    });
    assert.equal(richRes.ok, true);

    // Assert sanitizeRemotePermissions stripped privileged capabilities (localLoopback, documentTransform, configBridge)
    const richUserJs = fs.readFileSync(richRes.userscriptPath, 'utf8');
    const richMetaJs = fs.readFileSync(richRes.metaPath, 'utf8');
    assert.ok(richMetaJs.includes('// @updateURL    https://example.com/releases/rich-test.meta.js'));
    assert.ok(richMetaJs.includes('// @downloadURL  https://example.com/releases/rich-test.user.js'));

    const richRegistered = [];
    const richSandbox = { console, Promise, globalThis: null };
    richSandbox.globalThis = richSandbox;
    richSandbox.__addonHostRemoteRuntime = {
      registerAddon(desc) {
        richRegistered.push(desc);
        return { ok: true };
      },
      bootRemoteWebHost: () => Promise.resolve({ ok: true }),
    };
    vm.runInNewContext(richUserJs, richSandbox);
    assert.equal(richRegistered.length, 1);
    const meta = JSON.parse(JSON.stringify(richRegistered[0].pluginMeta));
    assert.equal(meta.trustLevel, 'restricted');
    assert.equal(meta.hasConfigBridge, false);
    assert.equal(meta.hasDocumentTransformSlot, false);
    assert.deepEqual(meta.skippedCapabilities, ['configBridge']);
    assert.equal(meta.permissions.configBridge, undefined);
    assert.deepEqual(meta.permissions.ui, { modals: true });
    assert.deepEqual(meta.permissions.storage, { maxBytes: 1024 });
    assert.deepEqual(meta.permissions.events, { listen: ['a'] });
    assert.deepEqual(meta.permissions.services, { provide: [] });
    assert.deepEqual(meta.permissions.net, {
      httpsHosts: ['api.example'],
      localLoopback: [],
      userApprovedHttps: true,
    });
    assert.deepEqual(meta.permissions.dom, {
      anchors: ['body'],
      documentTransform: false,
    });

    // 4. build-userscript.mjs CLI (--check and direct build into tmp outDir)
    const cliOut = path.join(tmpDir, 'cli-out');
    const cliBuild = spawnSync(
      process.execPath,
      [
        path.join(ROOT_DIR, 'scripts', 'build-userscript.mjs'),
        '--out-dir',
        cliOut,
        '--host-lib-url',
        DEFAULT_HOST_LIB_BASE_URL,
        '--host-lib-sha256',
        libSha,
        '--host-lib-file',
        fakeLib,
        '--update-base-url',
        'https://github.com/jaeseongs95/antigravity-mcp-manager/releases/latest/download',
      ],
      { encoding: 'utf8', cwd: ROOT_DIR }
    );
    assert.equal(cliBuild.status, 0, cliBuild.stderr);
    assert.ok(fs.existsSync(path.join(cliOut, 'antigravity-mcp-manager.user.js')));

    const cliCheck = spawnSync(
      process.execPath,
      [path.join(ROOT_DIR, 'scripts', 'build-userscript.mjs'), '--check'],
      { encoding: 'utf8', cwd: ROOT_DIR }
    );
    assert.equal(cliCheck.status, 0, cliCheck.stderr);

    // 5. build-renderer.mjs assembleRendererSource & isolated buildRendererFile parity (F11: never mutate tracked addon-renderer.js)
    const trackedRendererPath = RENDERER_OUTPUT_PATH;
    const trackedMtimeBefore = fs.statSync(trackedRendererPath).mtimeMs;
    const isolatedRendererPath = path.join(tmpDir, 'isolated-out', 'addon-renderer.js');
    const assembled = assembleRendererSource();
    const built = buildRendererFile({ outputPath: isolatedRendererPath });
    assert.equal(built.outputPath, isolatedRendererPath);
    assert.equal(built.bytes, Buffer.byteLength(assembled, 'utf8'));
    assert.equal(fs.readFileSync(isolatedRendererPath, 'utf8'), assembled);
    assert.equal(fs.statSync(trackedRendererPath).mtimeMs, trackedMtimeBefore, 'Tracked addon-renderer.js must not be touched by tests');

    // 6. run-tests.mjs collectTestFiles & runAllTests (F13: isolated temp fixture & stripped NODE_TEST_CONTEXT avoids recursive warning)
    const discovered = collectTestFiles(path.join(ROOT_DIR, 'test'));
    assert.ok(discovered.length >= 8);
    assert.deepEqual(collectTestFiles(path.join(tmpDir, 'does-not-exist')), []);
    const emptyTestDir = path.join(tmpDir, 'empty-tests');
    fs.mkdirSync(emptyTestDir, { recursive: true });
    assert.equal(runAllTests([], { testRoot: emptyTestDir, stdio: 'pipe' }), 1);

    const miniTestDir = path.join(tmpDir, 'mini-tests');
    fs.mkdirSync(miniTestDir, { recursive: true });
    fs.writeFileSync(
      path.join(miniTestDir, 'smoke.test.mjs'),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('mini-smoke', () => { assert.equal(1 + 1, 2); });\n",
      'utf8'
    );
    const cleanChildEnv = { ...process.env };
    delete cleanChildEnv.NODE_TEST_CONTEXT;
    const runStatus = runAllTests(['--test-concurrency=1'], {
      testRoot: miniTestDir,
      env: cleanChildEnv,
      stdio: 'pipe',
    });
    assert.equal(runStatus, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
