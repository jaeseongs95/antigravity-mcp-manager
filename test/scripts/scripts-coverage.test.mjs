import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runUserscriptInChildProcess } from '../helpers/isolated-runner.mjs';

import {
  DEFAULT_HOST_LIB_BASE_URL,
  DEFAULT_HOST_LIB_URL,
  buildUserscriptArtifacts,
  emitRemoteRegisterModulesSource,
  normalizeHostLibUrl,
  snapshotRendererBundle,
  verifyUserscriptSafety,
} from '../../scripts/build-userscript.mjs';
import {
  RENDERER_BUNDLE_DIR,
  assembleRendererBundle,
  buildRendererBundle,
  checkRendererBundle,
} from '../../scripts/build-renderer.mjs';
import { collectTestFiles, runAllTests } from '../../scripts/run-tests.mjs';
import {
  assertSafeLocalFilePath,
  assertSafeOutputTarget,
  assertSafeSingleFileName,
  normalizeOsTempAlias,
  readRegularFileNoFollow,
} from '../../scripts/fs-safety.mjs';
import { veridgerCase, veridgerKind } from '../helpers/veridger-adapter.mjs';

veridgerKind('CLI');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

test('NMCP-TC-051 (Scripts Unit): covers build-userscript.mjs validation, SRI file hashing, syntax & sink guards, CLI modes, build-renderer.mjs, and run-tests.mjs', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-CLI-0005', () => {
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
    const libSha = crypto.hash('sha256', fs.readFileSync(fakeLib), 'hex');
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

    // Invalid pluginId, missing renderer, and symlink escape confinement (AddonManifest.v4)
    const badIdDir = path.join(tmpDir, 'bad-id-plugin');
    const badIdBundleDir = path.join(badIdDir, 'bundle', 'renderer');
    fs.mkdirSync(badIdBundleDir, { recursive: true });
    fs.writeFileSync(path.join(badIdBundleDir, 'index.js'), 'module.exports = function() {};\n', 'utf8');
    const v4BundleEntry = { rootDir: 'bundle/renderer', entryFile: 'index.js', format: 'cjs' };
    const badIdManifest = path.join(badIdDir, 'addon-manifest.json');
    fs.writeFileSync(
      badIdManifest,
      JSON.stringify({ schemaVersion: 4, pluginId: '../evil', entry: { rendererBundle: v4BundleEntry } }),
      'utf8'
    );
    assert.throws(
      () => buildUserscriptArtifacts({ manifestPath: badIdManifest, pluginDir: badIdDir, outDir: tmpDir }),
      /ERR_INVALID_PLUGIN_ID/
    );

    // Reject Windows reserved device names & trailing-dot pluginIds
    for (const reservedId of ['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'LPT9', 'con.addon', 'demo.']) {
      fs.writeFileSync(
        badIdManifest,
        JSON.stringify({ schemaVersion: 4, pluginId: reservedId, version: '1.0.0', entry: { rendererBundle: v4BundleEntry } }),
        'utf8'
      );
      assert.throws(
        () => buildUserscriptArtifacts({ manifestPath: badIdManifest, pluginDir: badIdDir, outDir: tmpDir }),
        /ERR_INVALID_PLUGIN_ID/,
        `Reserved or unsafe pluginId must be rejected: ${reservedId}`
      );
    }

    // Reject namespace newline / metadata injection, invalid displayName, and invalid version
    const validMetaManifest = path.join(badIdDir, 'valid-meta.json');
    fs.writeFileSync(
      validMetaManifest,
      JSON.stringify({ schemaVersion: 4, pluginId: 'safe-id', displayName: 'Safe Addon', version: '1.0.0', entry: { rendererBundle: v4BundleEntry } }),
      'utf8'
    );
    for (const badNs of [
      null,
      '',
      'https://example.com\n// @grant unsafeWindow',
      'https://example.com\r\n// @match *://*/*',
      'https://example.com\u2028// @grant GM_xmlhttpRequest',
      'https://example.com ==/UserScript==',
      'https://example.com with-space',
    ]) {
      assert.throws(
        () =>
          buildUserscriptArtifacts({
            manifestPath: validMetaManifest,
            pluginDir: badIdDir,
            outDir: path.join(tmpDir, 'ns-out'),
            namespace: badNs,
          }),
        /ERR_UNSAFE_NAMESPACE/,
        `Unsafe namespace must be rejected: ${JSON.stringify(badNs)}`
      );
    }
    const badDisplayManifest = path.join(badIdDir, 'bad-display.json');
    for (const badDisp of ['Evil\n// @grant unsafeWindow', '   ']) {
      fs.writeFileSync(
        badDisplayManifest,
        JSON.stringify({ schemaVersion: 4, pluginId: 'safe-id', displayName: badDisp, version: '1.0.0', entry: { rendererBundle: v4BundleEntry } }),
        'utf8'
      );
      assert.throws(
        () => buildUserscriptArtifacts({ manifestPath: badDisplayManifest, pluginDir: badIdDir, outDir: path.join(tmpDir, 'disp-out') }),
        /ERR_INVALID_DISPLAY_NAME/
      );
    }
    // Renderer bundle root pointing to a regular file must fail closed with ERR_RENDERER_NOT_FOUND
    fs.writeFileSync(path.join(badIdDir, 'renderer-as-file.js'), 'module.exports = {};\n', 'utf8');
    const fileRootManifest = path.join(badIdDir, 'file-root-renderer.json');
    fs.writeFileSync(
      fileRootManifest,
      JSON.stringify({ schemaVersion: 4, pluginId: 'safe-id', version: '1.0.0', entry: { rendererBundle: { rootDir: 'renderer-as-file.js', entryFile: 'index.js', format: 'cjs' } } }),
      'utf8'
    );
    assert.throws(
      () => buildUserscriptArtifacts({ manifestPath: fileRootManifest, pluginDir: badIdDir, outDir: path.join(tmpDir, 'ok-out') }),
      /ERR_RENDERER_NOT_FOUND/
    );
    const badVerManifest = path.join(badIdDir, 'bad-ver.json');
    fs.writeFileSync(
      badVerManifest,
      JSON.stringify({ schemaVersion: 4, pluginId: 'safe-id', displayName: 'Safe', version: '1.0.0\n// @grant unsafeWindow', entry: { rendererBundle: v4BundleEntry } }),
      'utf8'
    );
    assert.throws(
      () => buildUserscriptArtifacts({ manifestPath: badVerManifest, pluginDir: badIdDir, outDir: path.join(tmpDir, 'ver-out') }),
      /ERR_INVALID_VERSION/
    );

    // Reject outDir NTFS junction/symlink escape, UNC/mixed-slash/ADS paths, symlink inputs & hostile outputs
    const linkType = 'junction';
    const outsideTarget = path.join(tmpDir, 'us-outside');
    fs.mkdirSync(outsideTarget, { recursive: true });
    const junctionOut = path.join(tmpDir, 'us-out-junction');
    fs.symlinkSync(outsideTarget, junctionOut, linkType);
    assert.throws(
      () => buildUserscriptArtifacts({ manifestPath: validMetaManifest, pluginDir: badIdDir, outDir: junctionOut }),
      /ERR_USERSCRIPT_SYMLINK_FORBIDDEN/
    );
    assert.throws(
      () => buildUserscriptArtifacts({ manifestPath: validMetaManifest, pluginDir: badIdDir, outDir: path.join(junctionOut, 'nested') }),
      /ERR_USERSCRIPT_SYMLINK_FORBIDDEN/
    );
    assert.deepEqual(fs.readdirSync(outsideTarget), [], 'Userscript junction outDir must write zero files outside');

    const junctionPluginDir = path.join(tmpDir, 'us-plugin-junction');
    fs.symlinkSync(badIdDir, junctionPluginDir, linkType);
    assert.throws(
      () => buildUserscriptArtifacts({ manifestPath: validMetaManifest, pluginDir: junctionPluginDir, outDir: path.join(tmpDir, 'ok-out') }),
      /ERR_USERSCRIPT_SYMLINK_FORBIDDEN/
    );
    assert.throws(
      () => buildUserscriptArtifacts({ manifestPath: path.join(junctionPluginDir, 'valid-meta.json'), pluginDir: badIdDir, outDir: path.join(tmpDir, 'ok-out') }),
      /ERR_USERSCRIPT_SYMLINK_FORBIDDEN/
    );
    const linkedSubDir = path.join(badIdDir, 'linked-sub');
    fs.writeFileSync(path.join(outsideTarget, 'index.js'), 'module.exports = function() {};\n', 'utf8');
    fs.symlinkSync(outsideTarget, linkedSubDir, linkType);
    const symRendererManifest = path.join(badIdDir, 'sym-renderer.json');
    fs.writeFileSync(
      symRendererManifest,
      JSON.stringify({ schemaVersion: 4, pluginId: 'safe-id', version: '1.0.0', entry: { rendererBundle: { rootDir: 'linked-sub', entryFile: 'index.js', format: 'cjs' } } }),
      'utf8'
    );
    assert.throws(
      () => buildUserscriptArtifacts({ manifestPath: symRendererManifest, pluginDir: badIdDir, outDir: path.join(tmpDir, 'ok-out') }),
      /ERR_RENDERER_SYMLINK_ESCAPE/
    );
    const adsRendererManifest = path.join(badIdDir, 'ads-renderer.json');
    fs.writeFileSync(
      adsRendererManifest,
      JSON.stringify({ schemaVersion: 4, pluginId: 'safe-id', version: '1.0.0', entry: { rendererBundle: { rootDir: 'bundle/renderer', entryFile: 'index.js:$DATA', format: 'cjs' } } }),
      'utf8'
    );
    assert.throws(
      () => buildUserscriptArtifacts({ manifestPath: adsRendererManifest, pluginDir: badIdDir, outDir: path.join(tmpDir, 'ok-out') }),
      /ERR_RENDERER_UNSAFE_PATH/
    );

    for (const badPath of ['\\\\attacker.example\\share\\x', '\\/attacker.example/share/x', 'C:\\temp\\x:ads']) {
      assert.throws(
        () => buildUserscriptArtifacts({ manifestPath: validMetaManifest, pluginDir: badIdDir, outDir: badPath }),
        /ERR_USERSCRIPT_UNSAFE_OUT_DIR/
      );
      assert.throws(
        () => buildUserscriptArtifacts({ manifestPath: badPath, pluginDir: badIdDir, outDir: path.join(tmpDir, 'ok-out') }),
        /ERR_USERSCRIPT_UNSAFE_MANIFEST_PATH/
      );
      assert.throws(
        () => normalizeHostLibUrl(DEFAULT_HOST_LIB_BASE_URL, { hostLibFile: badPath }),
        /ERR_HOST_LIB_UNSAFE_FILE/
      );
    }
    assert.throws(
      () => normalizeHostLibUrl(DEFAULT_HOST_LIB_BASE_URL, { hostLibFile: path.join(junctionPluginDir, 'r.js') }),
      /ERR_USERSCRIPT_SYMLINK_FORBIDDEN/
    );
    const hostileUsOut = path.join(tmpDir, 'hostile-us-out');
    fs.mkdirSync(path.join(hostileUsOut, 'safe-id.user.js'), { recursive: true });
    assert.throws(
      () => buildUserscriptArtifacts({ manifestPath: validMetaManifest, pluginDir: badIdDir, outDir: hostileUsOut }),
      /ERR_USERSCRIPT_SYMLINK_FORBIDDEN/
    );

    // Direct fs-safety.mjs helper boundary checks
    assert.throws(() => assertSafeSingleFileName('sub/file.js'), /ERR_UNSAFE_FILE_NAME/);
    assert.throws(() => assertSafeSingleFileName('CON.js'), /ERR_UNSAFE_FILE_NAME/);
    assert.throws(() => assertSafeLocalFilePath(path.parse(tmpDir).root), /ERR_UNSAFE_FILE/);
    assert.throws(() => assertSafeLocalFilePath(badIdDir), /ERR_UNSAFE_FILE/);
    assert.throws(() => assertSafeLocalFilePath(path.join(fakeLib, 'child.js')), /ERR_UNSAFE_FILE/);
    assert.throws(() => assertSafeOutputTarget(tmpDir, 'a/b'), /ERR_UNSAFE_OUTPUT_TARGET/);
    assert.equal(readRegularFileNoFollow(fakeLib).toString('utf8'), 'console.log("host");\n');

    const missingRendererManifest = path.join(badIdDir, 'missing-renderer.json');
    fs.writeFileSync(
      missingRendererManifest,
      JSON.stringify({ schemaVersion: 4, pluginId: 'valid-id', entry: { rendererBundle: { rootDir: 'bundle/renderer', entryFile: 'missing.js', format: 'cjs' } } }),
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
    fs.writeFileSync(badSchemaPath, JSON.stringify({ schemaVersion: 3 }), 'utf8');
    assert.throws(() => buildUserscriptArtifacts({ manifestPath: badSchemaPath, outDir: tmpDir }), /ERR_UNSUPPORTED_SCHEMA_VERSION/);

    const noRendererPath = path.join(tmpDir, 'no-renderer.json');
    fs.writeFileSync(noRendererPath, JSON.stringify({ schemaVersion: 4, entry: {} }), 'utf8');
    assert.throws(() => buildUserscriptArtifacts({ manifestPath: noRendererPath, outDir: tmpDir }), /ERR_MISSING_RENDERER_BUNDLE/);

    const escapePath = path.join(tmpDir, 'escape.json');
    fs.writeFileSync(escapePath, JSON.stringify({ schemaVersion: 4, entry: { rendererBundle: { rootDir: '../outside', entryFile: 'index.js', format: 'cjs' } } }), 'utf8');
    assert.throws(() => buildUserscriptArtifacts({ manifestPath: escapePath, pluginDir: tmpDir, outDir: tmpDir }), /ERR_RENDERER_UNSAFE_PATH/);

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
    const richBundleDir = path.join(richPluginDir, 'bundle', 'renderer');
    fs.mkdirSync(richBundleDir, { recursive: true });
    fs.writeFileSync(path.join(richBundleDir, 'index.js'), 'module.exports = function() { return 1; };\n', 'utf8');
    fs.writeFileSync(path.join(richBundleDir, 'data.json'), '{"hello":"world"}\n', 'utf8');
    const richManifest = path.join(richPluginDir, 'addon-manifest.json');
    fs.writeFileSync(
      richManifest,
      JSON.stringify({
        schemaVersion: 4,
        pluginId: 'rich-test',
        displayName: 'Rich Test',
        version: '1.0.0',
        capabilities: ['renderer', 'configBridge'],
        entry: { rendererBundle: { rootDir: 'bundle/renderer', entryFile: 'index.js', format: 'cjs' } },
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

    const { registered: richRegistered } = runUserscriptInChildProcess(richUserJs);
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

    const rendererCliCheck = spawnSync(
      process.execPath,
      [path.join(ROOT_DIR, 'scripts', 'build-renderer.mjs'), '--check'],
      { encoding: 'utf8', cwd: ROOT_DIR }
    );
    assert.equal(rendererCliCheck.status, 0, rendererCliCheck.stderr);

    // 5. build-renderer.mjs assembleRendererBundle & isolated buildRendererBundle parity (never mutate tracked bundle/renderer)
    const trackedEntryPath = path.join(RENDERER_BUNDLE_DIR, 'index.js');
    const trackedMtimeBefore = fs.statSync(trackedEntryPath).mtimeMs;
    const isolatedBundleDir = path.join(tmpDir, 'isolated-out', 'renderer');
    const assembled = assembleRendererBundle();
    const built = buildRendererBundle({ outputDir: isolatedBundleDir });
    assert.equal(built.outputDir, fs.realpathSync(isolatedBundleDir));
    assert.equal(built.fileCount, assembled.fileCount);
    assert.equal(built.bundleSha256, assembled.bundleSha256);
    assert.equal(checkRendererBundle({ outputDir: isolatedBundleDir, manifestPath: null }).bundleSha256, assembled.bundleSha256);
    assert.equal(fs.statSync(trackedEntryPath).mtimeMs, trackedMtimeBefore, 'Tracked bundle/renderer must not be touched by tests');

    // 5a. Stale artifact pruning, drift detection, manifest SHA mismatch, and modular bundle fail-closed guards
    const staleDir = path.join(isolatedBundleDir, 'stale-dir');
    fs.mkdirSync(staleDir, { recursive: true });
    fs.writeFileSync(path.join(staleDir, 'orphan.js'), '// stale\n', 'utf8');
    assert.throws(
      () => checkRendererBundle({ outputDir: isolatedBundleDir, manifestPath: null }),
      /ERR_RENDERER_BUNDLE_DRIFT/
    );
    const rebuilt = buildRendererBundle({ outputDir: isolatedBundleDir });
    assert.equal(rebuilt.bundleSha256, assembled.bundleSha256);
    assert.equal(fs.existsSync(staleDir), false, 'buildRendererBundle must prune stale files and empty directories');

    const badManifestPath = path.join(tmpDir, 'bad-manifest.json');
    fs.writeFileSync(
      badManifestPath,
      JSON.stringify({ schemaVersion: 4, integrity: { rendererBundleSha256: '0'.repeat(64) } }),
      'utf8'
    );
    assert.throws(
      () => checkRendererBundle({ outputDir: isolatedBundleDir, manifestPath: badManifestPath }),
      /ERR_MANIFEST_BUNDLE_INTEGRITY_MISMATCH/
    );

    const driftedEntryPath = path.join(isolatedBundleDir, 'index.js');
    const savedEntry = fs.readFileSync(driftedEntryPath);
    fs.writeFileSync(driftedEntryPath, Buffer.concat([savedEntry, Buffer.from('\n// drift\n')]));
    assert.throws(
      () => checkRendererBundle({ outputDir: isolatedBundleDir, manifestPath: null }),
      /ERR_RENDERER_BUNDLE_DRIFT/
    );
    fs.writeFileSync(driftedEntryPath, savedEntry);

    // snapshotRendererBundle & emitRemoteRegisterModulesSource security boundaries
    const realRichPluginDir = fs.realpathSync(richPluginDir);
    assert.throws(() => snapshotRendererBundle(realRichPluginDir, null), /ERR_MISSING_RENDERER_BUNDLE/);
    assert.throws(
      () => snapshotRendererBundle(realRichPluginDir, { format: 'esm', rootDir: 'bundle/renderer', entryFile: 'index.js' }),
      /ERR_UNSUPPORTED_RENDERER_BUNDLE_FORMAT/
    );
    assert.throws(
      () => snapshotRendererBundle(realRichPluginDir, { format: 'cjs', rootDir: 'bundle/renderer', entryFile: 'index.json' }),
      /ERR_RENDERER_UNSAFE_PATH/
    );
    assert.throws(
      () => snapshotRendererBundle(realRichPluginDir, { format: 'cjs', rootDir: '../escape', entryFile: 'index.js' }),
      /ERR_RENDERER_UNSAFE_PATH/
    );
    assert.throws(
      () => snapshotRendererBundle(realRichPluginDir, { format: 'cjs', rootDir: 'missing-dir', entryFile: 'index.js' }),
      /ERR_RENDERER_NOT_FOUND/
    );
    assert.throws(
      () => snapshotRendererBundle(realRichPluginDir, { format: 'cjs', rootDir: 'bundle/renderer', entryFile: 'missing.js' }),
      /ERR_RENDERER_NOT_FOUND/
    );
    const badExtDir = path.join(tmpDir, 'bad-ext-plugin');
    fs.mkdirSync(path.join(badExtDir, 'bundle', 'renderer'), { recursive: true });
    fs.writeFileSync(path.join(badExtDir, 'bundle', 'renderer', 'index.js'), 'module.exports = {};\n', 'utf8');
    fs.writeFileSync(path.join(badExtDir, 'bundle', 'renderer', 'notes.txt'), 'forbidden\n', 'utf8');
    const realBadExtDir = fs.realpathSync(badExtDir);
    assert.throws(
      () => snapshotRendererBundle(realBadExtDir, { format: 'cjs', rootDir: 'bundle/renderer', entryFile: 'index.js' }),
      /ERR_BUNDLE_UNSAFE_PATH/
    );

    assert.throws(() => emitRemoteRegisterModulesSource(new Map()), /ERR_BUNDLE_SYNTAX_INVALID:empty-bundle/);
    assert.throws(
      () => emitRemoteRegisterModulesSource(new Map([['../evil.js', Buffer.from('module.exports = 1;')]])),
      /ERR_BUNDLE_SYNTAX_INVALID:unsafe-key/
    );
    assert.throws(
      () => emitRemoteRegisterModulesSource(new Map([['index.js', Buffer.from('const x = "</script>";')]])),
      /ERR_BUNDLE_SYNTAX_INVALID:index\.js:forbidden-raw-sequence/
    );
    assert.throws(
      () => emitRemoteRegisterModulesSource(new Map([['index.js', Buffer.from('function ( {')]])),
      /ERR_BUNDLE_SYNTAX_INVALID:index\.js:/
    );
    assert.throws(
      () => emitRemoteRegisterModulesSource(new Map([['bad.json', Buffer.from('{"__proto__":{"polluted":true}}')]])),
      /ERR_UNSAFE_JSON_PROTO_KEY:bad\.json:__proto__/
    );
    assert.throws(
      () => emitRemoteRegisterModulesSource(new Map([['bad.json', Buffer.from('{invalid-json')]])),
      /ERR_BUNDLE_SYNTAX_INVALID:bad\.json:invalid-json/
    );
    let deepJson = '{"leaf":1}';
    for (let i = 0; i < 70; i += 1) deepJson = `{"n":${deepJson}}`;
    assert.throws(
      () => emitRemoteRegisterModulesSource(new Map([['deep.json', Buffer.from(deepJson)]])),
      /ERR_JSON_MAX_DEPTH_EXCEEDED:deep\.json/
    );
    const bomJs = emitRemoteRegisterModulesSource(
      new Map([['index.js', Buffer.from('\uFEFF#!/usr/bin/env node\nmodule.exports = 1;\n', 'utf8')]])
    );
    assert.ok(bomJs.includes('__defineJs("index.js"'));

    // 5b. build-renderer.mjs fs-safety: block NTFS junctions/symlinks on output & rootDir, unsafe paths, and trailing-space reserved names
    const rendererOutside = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-renderer-out-'));
    try {
      const linkType = 'junction';
      const juncOut = path.join(tmpDir, 'renderer-junc-out');
      fs.symlinkSync(rendererOutside, juncOut, linkType);
      assert.throws(
        () => buildRendererBundle({ outputDir: juncOut }),
        (err) => err?.code === 'ERR_RENDERER_SYMLINK_FORBIDDEN'
      );
      assert.throws(
        () => buildRendererBundle({ outputDir: path.join(juncOut, 'nested') }),
        (err) => err?.code === 'ERR_RENDERER_SYMLINK_FORBIDDEN'
      );
      assert.deepEqual(fs.readdirSync(rendererOutside), [], 'Junction outputDir must not write outside');

      const juncInsideDir = path.join(tmpDir, 'renderer-bundle-with-junc');
      fs.mkdirSync(juncInsideDir, { recursive: true });
      fs.symlinkSync(rendererOutside, path.join(juncInsideDir, '_junc_entry'), linkType);
      assert.throws(
        () => checkRendererBundle({ outputDir: juncInsideDir, manifestPath: null }),
        (err) => err?.code === 'ERR_RENDERER_SYMLINK_FORBIDDEN'
      );

      const hostileFileLeaf = path.join(tmpDir, 'renderer-hostile-file');
      fs.writeFileSync(hostileFileLeaf, 'not-a-dir', 'utf8');
      assert.throws(
        () => buildRendererBundle({ outputDir: hostileFileLeaf }),
        /ERR_RENDERER_UNSAFE_OUTPUT/
      );

      const juncRoot = path.join(tmpDir, 'renderer-junc-root');
      fs.symlinkSync(ROOT_DIR, juncRoot, linkType);
      assert.throws(() => assembleRendererBundle({ rootDir: juncRoot }), /ERR_RENDERER_SYMLINK_FORBIDDEN/);

      for (const badOut of [
        '\\\\attacker.example\\share\\out',
        '\\/attacker.example/share/out',
        '/\\attacker.example/share/out',
        'C:rel\\out',
        'C:\\temp\\out:$DATA',
        path.join(tmpDir, 'CON ', 'out'),
        path.join(tmpDir, 'NUL .txt'),
        path.join(tmpDir, 'trailing-space '),
      ]) {
        assert.throws(() => buildRendererBundle({ outputDir: badOut }), /ERR_RENDERER_UNSAFE_OUTPUT/);
      }
      for (const badName of ['CON ', 'NUL .txt', 'foo ', 'foo.', 'COM0', 'LPT0 .js']) {
        assert.throws(() => assertSafeSingleFileName(badName), /ERR_UNSAFE_FILE_NAME/);
      }
      const aliasTarget = path.join(tmpDir, 'alias-real-tmp');
      const aliasLink = path.join(tmpDir, 'alias-link-tmp');
      fs.mkdirSync(aliasTarget, { recursive: true });
      fs.symlinkSync(aliasTarget, aliasLink, linkType);
      const savedTmpEnv = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
      try {
        process.env.TEMP = aliasLink;
        process.env.TMP = aliasLink;
        process.env.TMPDIR = aliasLink;
        const aliasTmp = path.resolve(os.tmpdir());
        const realTmp = fs.realpathSync(aliasTmp);
        assert.notEqual(aliasTmp, realTmp, 'Isolated symlink/junction tmpdir must make os.tmpdir() differ from its realpath on all 3 OSes');
        assert.equal(
          normalizeOsTempAlias(aliasTmp),
          realTmp,
          'fs-safety normalizeOsTempAlias must normalize exact os.tmpdir() (rel === "") to realTmp'
        );
        assert.equal(
          normalizeOsTempAlias(path.join(aliasTmp, 'sub', 'out.js')),
          path.join(realTmp, 'sub', 'out.js'),
          'fs-safety normalizeOsTempAlias must normalize descendants under symlinked os.tmpdir()'
        );
      } finally {
        for (const key of ['TEMP', 'TMP', 'TMPDIR']) {
          if (savedTmpEnv[key] === undefined) delete process.env[key];
          else process.env[key] = savedTmpEnv[key];
        }
      }
    } finally {
      fs.rmSync(rendererOutside, { recursive: true, force: true });
    }

    // 6. run-tests.mjs collectTestFiles & runAllTests (isolated temp fixture & stripped NODE_TEST_CONTEXT avoids recursive warning)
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
}));
