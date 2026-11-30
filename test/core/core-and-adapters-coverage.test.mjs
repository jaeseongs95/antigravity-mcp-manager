import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  ERROR_CODES,
  createSafeRecord,
  isPlainObject,
} from '../../src/core/model.mjs';
import { assertConfigStorePort } from '../../src/core/ports.mjs';
import { redactUrl } from '../../src/core/secret-redactor.mjs';
import {
  applyDeleteFromDocument,
  applyToggleDisabledToDocument,
  parseConfigDocument,
} from '../../src/core/document-engine.mjs';
import { parseDeclarativeInput } from '../../src/core/input-parser.mjs';
import {
  extractUrlFromSpec,
  isLegacySseUrl,
  validateServerName,
  validateServerSpec,
} from '../../src/core/validator.mjs';
import { McpManagerService } from '../../src/core/manager-service.mjs';
import { createFsConfigStore } from '../../src/adapters/fs-config-store.mjs';
import { statusForErrorCode } from '../../src/adapters/sidecar/http-app.mjs';
import { createAntigravityLsInspector } from '../../src/adapters/antigravity/ls-inspector.mjs';
import { resolveAntigravityPaths } from '../../src/adapters/antigravity/paths.mjs';

test('NMCP-TC-048 (Core Unit): covers document-engine, input-parser, validator, model, ports, and secret-redactor remaining branches', async () => {
  // model & ports & redactor
  const safeRec = createSafeRecord();
  assert.equal(Object.getPrototypeOf(safeRec), null);
  assert.equal(isPlainObject(safeRec), true);
  assert.throws(() => assertConfigStorePort(null), TypeError);
  assert.equal(redactUrl('not-a-valid-url?token=secret123&x=1'), 'not-a-valid-url?token=REDACTED&x=1');
  assert.equal(redactUrl(''), '');

  // document-engine edge cases
  const emptyDoc = await parseConfigDocument('   ', true);
  assert.equal(emptyDoc.ok, false);
  assert.equal(emptyDoc.code, ERROR_CODES.MALFORMED_JSON);

  const arrayDoc = await parseConfigDocument('[]', true);
  assert.equal(arrayDoc.ok, false);
  assert.equal(arrayDoc.code, ERROR_CODES.MALFORMED_JSON);

  const protoDoc = await parseConfigDocument('{"mcpServers":{"__proto__":{"url":"https://a.example/mcp"}}}', true);
  assert.equal(protoDoc.ok, false);
  assert.equal(protoDoc.code, ERROR_CODES.VALIDATION_ERROR);

  const badRootDoc = await parseConfigDocument('{"mcpServers":"not-an-object"}', true);
  assert.equal(badRootDoc.ok, false);
  assert.equal(badRootDoc.code, ERROR_CODES.MALFORMED_JSON);

  const okDoc = await parseConfigDocument('{"mcpServers":{"a":{"url":"https://a.example/mcp"}}}', true);
  assert.equal(applyToggleDisabledToDocument(okDoc, 'missing', true), null);
  assert.equal(applyDeleteFromDocument(okDoc, 'missing'), null);

  // input-parser edge cases
  assert.equal(parseDeclarativeInput('').ok, false);
  assert.equal(parseDeclarativeInput('   ').ok, false);
  assert.equal(parseDeclarativeInput('{bad json').sourceKind, 'invalid_json');
  assert.equal(parseDeclarativeInput('["not-obj"]').sourceKind, 'invalid_json');
  assert.equal(parseDeclarativeInput('{"mcpServers":{"__proto__":{"url":"https://a.example"}}}').ok, false);
  assert.equal(parseDeclarativeInput('{"mcpServers":{}}').ok, false);
  const singleUrlSpec = parseDeclarativeInput('{"url":"https://api.example.com/mcp"}');
  assert.equal(singleUrlSpec.ok, true);
  assert.equal(singleUrlSpec.sourceKind, 'json_spec');
  const singleSseSpec = parseDeclarativeInput('{"serverUrl":"https://sse.example.com/sse"}');
  assert.equal(singleSseSpec.sourceKind, 'json_spec');
  assert.equal(singleSseSpec.entries[0].legacySseDetected, true);
  const singleCmdSpec = parseDeclarativeInput('{"command":"node","args":["a.js"]}');
  assert.equal(singleCmdSpec.ok, true);
  assert.equal(singleCmdSpec.entries[0].name, 'custom-mcp');
  const namedMap = parseDeclarativeInput('{"mySrv":{"url":"https://my.example.com/mcp"}}');
  assert.equal(namedMap.ok, true);
  assert.equal(namedMap.sourceKind, 'json_named');
  const unknownShape = parseDeclarativeInput('{"foo":123}');
  assert.equal(unknownShape.ok, false);
  assert.equal(unknownShape.sourceKind, 'unknown_json');
  // invalid url inside spec exercises deriveNameFromUrl catch
  const badUrlSpec = parseDeclarativeInput('{"url":"not-a-url"}');
  assert.equal(badUrlSpec.ok, false);

  // validator edge cases
  assert.equal(isLegacySseUrl('not a url'), false);
  assert.equal(validateServerName('').ok, false);
  assert.equal(validateServerName(123).ok, false);
  assert.equal(extractUrlFromSpec(null).url, null);
  assert.equal(extractUrlFromSpec({ url: 'https://a.example', serverUrl: 'https://b.example' }).conflict, true);
  assert.equal(validateServerSpec(null).ok, false);
  assert.equal(validateServerSpec(JSON.parse('{"__proto__":{"x":1},"url":"https://a.example/mcp"}')).ok, false);
  assert.equal(validateServerSpec({ url: 'https://a.example', serverUrl: 'https://b.example' }).ok, false);
  assert.equal(validateServerSpec({}).ok, false);
  assert.equal(validateServerSpec({ url: '   ' }).ok, false);
  assert.equal(validateServerSpec({ url: '://bad' }).ok, false);
  assert.equal(validateServerSpec({ url: 'ftp://files.example/mcp' }).ok, false);
  assert.equal(validateServerSpec({ url: 'https://a.example/mcp', disabled: 'yes' }).ok, false);
});

test('NMCP-TC-049 (Manager Service Unit): covers error branches across upsert, toggle, delete, clone, importLegacy, saveRawJson, restoreBackup, and getSnapshot', async () => {
  let globalState = { exists: true, rawText: '{"mcpServers":{"s1":{"url":"https://a.example/mcp"}}}\n', sha256: null, displayPath: '/cfg' };
  let writeResult = { ok: true, sha256: 'new-sha' };
  let pluginReads = [{ pluginId: 'global:p1', pluginScope: 'global', pluginDir: 'p1', pluginName: 'P1', rawText: '{"mcpServers":{"ps1":{"url":"https://p.example/mcp"}}}', displayPath: '/p1' }];
  let legacyState = { exists: false, rawText: '', displayPath: '/legacy' };
  let restoreResult = { ok: false, code: ERROR_CODES.NOT_FOUND, error: 'no backup' };
  let hasRestoreFn = true;

  const store = {
    readGlobalConfig: async () => ({ ...globalState }),
    writeGlobalConfig: async () => writeResult,
    readPluginConfigs: async () => pluginReads,
    readLegacyConfig: async () => ({ ...legacyState }),
    get restoreLastBackup() {
      return hasRestoreFn ? async () => restoreResult : undefined;
    },
  };

  const svc = new McpManagerService({
    configStore: store,
    runtimeInspector: {
      inspectRuntime: async () => {
        throw new Error('ls offline');
      },
    },
  });

  // getSnapshot catches runtimeInspector rejection + handles malformed & valid paths
  const snap1 = await svc.getSnapshot({ includeRawText: true });
  assert.equal(snap1.ok, true);
  assert.equal(snap1.runtimeAvailable, false);
  const sha = snap1.globalConfig.sha256;

  // upsertServer validation & write failure
  assert.equal((await svc.upsertServer({ name: 'bad name!', spec: { url: 'https://a.example/mcp' }, expectedSha256: sha })).code, ERROR_CODES.VALIDATION_ERROR);
  assert.equal((await svc.upsertServer({ name: 'good', spec: {}, expectedSha256: sha })).code, ERROR_CODES.VALIDATION_ERROR);
  writeResult = { ok: false, code: ERROR_CODES.LOCK_BUSY, error: 'busy' };
  assert.equal((await svc.upsertServer({ name: 'good', spec: { url: 'https://b.example/mcp' }, expectedSha256: sha })).code, ERROR_CODES.LOCK_BUSY);
  writeResult = { ok: true, sha256: 'next' };

  // toggleServerDisabled edge cases
  assert.equal((await svc.toggleServerDisabled({ name: 's1', disabled: true, expectedSha256: undefined })).code, ERROR_CODES.VALIDATION_ERROR);
  assert.equal((await svc.toggleServerDisabled({ name: 's1', disabled: true, expectedSha256: 'wrong-sha' })).code, ERROR_CODES.CONFLICT);
  assert.equal((await svc.toggleServerDisabled({ name: 'missing', disabled: true, expectedSha256: sha })).code, ERROR_CODES.NOT_FOUND);
  writeResult = { ok: false, code: ERROR_CODES.IO_ERROR, error: 'write fail' };
  assert.equal((await svc.toggleServerDisabled({ name: 's1', disabled: true, expectedSha256: sha })).code, ERROR_CODES.IO_ERROR);
  writeResult = { ok: true, sha256: 'next' };

  // Non-disabled dialect guard
  const noToggleSvc = new McpManagerService({
    configStore: store,
    dialect: { serversRootKey: 'mcpServers', primaryUrlKey: 'url', fallbackUrlKey: 'serverUrl', supportsNativeDisabled: false, supportsDisabledTools: true },
  });
  assert.equal((await noToggleSvc.toggleServerDisabled({ name: 's1', disabled: true, expectedSha256: sha })).code, ERROR_CODES.VALIDATION_ERROR);

  // deleteServer edge cases
  assert.equal((await svc.deleteServer({ name: 's1', expectedSha256: undefined })).code, ERROR_CODES.VALIDATION_ERROR);
  assert.equal((await svc.deleteServer({ name: 's1', expectedSha256: 'wrong' })).code, ERROR_CODES.CONFLICT);
  assert.equal((await svc.deleteServer({ name: 'missing', expectedSha256: sha })).code, ERROR_CODES.NOT_FOUND);
  writeResult = { ok: false, code: ERROR_CODES.IO_ERROR, error: 'del fail' };
  assert.equal((await svc.deleteServer({ name: 's1', expectedSha256: sha })).code, ERROR_CODES.IO_ERROR);
  writeResult = { ok: true, sha256: 'next' };

  // clonePluginServer not found (plugin & server)
  assert.equal((await svc.clonePluginServer({ pluginId: 'global:nope', serverName: 'ps1', expectedSha256: sha })).code, ERROR_CODES.NOT_FOUND);
  assert.equal((await svc.clonePluginServer({ pluginId: 'global:p1', serverName: 'nope', expectedSha256: sha })).code, ERROR_CODES.NOT_FOUND);

  // importLegacyServer missing file & missing server
  assert.equal((await svc.importLegacyServer({ serverName: 'old', expectedSha256: sha })).code, ERROR_CODES.NOT_FOUND);
  legacyState = { exists: true, rawText: '{"mcpServers":{"other":{"url":"https://o.example/mcp"}}}', displayPath: '/legacy' };
  assert.equal((await svc.importLegacyServer({ serverName: 'old', expectedSha256: sha })).code, ERROR_CODES.NOT_FOUND);

  // saveRawJson edge cases: missing sha, malformed, validation/duplicate errors, write failure
  assert.equal((await svc.saveRawJson({ rawText: '{}', expectedSha256: undefined })).code, ERROR_CODES.VALIDATION_ERROR);
  assert.equal((await svc.saveRawJson({ rawText: '{bad', expectedSha256: sha })).code, ERROR_CODES.MALFORMED_JSON);
  assert.equal(
    (await svc.saveRawJson({ rawText: '{"mcpServers":{"A":{"url":"https://a.example/mcp"},"a":{"url":"https://b.example/mcp"}}}', expectedSha256: sha })).code,
    ERROR_CODES.VALIDATION_ERROR
  );
  writeResult = { ok: false, code: ERROR_CODES.IO_ERROR, error: 'raw write fail' };
  assert.equal((await svc.saveRawJson({ rawText: '{"mcpServers":{}}', expectedSha256: sha })).code, ERROR_CODES.IO_ERROR);

  // Malformed current config blocks toggle & delete
  globalState = { exists: true, rawText: '{broken', sha256: null, displayPath: '/cfg' };
  assert.equal((await svc.toggleServerDisabled({ name: 's1', disabled: true, expectedSha256: 'x' })).code, ERROR_CODES.MALFORMED_JSON);
  assert.equal((await svc.deleteServer({ name: 's1', expectedSha256: 'x' })).code, ERROR_CODES.MALFORMED_JSON);

  // restoreBackup edge cases: missing sha, failure result, unsupported store
  assert.equal((await svc.restoreBackup({})).code, ERROR_CODES.VALIDATION_ERROR);
  assert.equal((await svc.restoreBackup({ expectedSha256: 'x' })).code, ERROR_CODES.NOT_FOUND);
  hasRestoreFn = false;
  assert.equal((await svc.restoreBackup({ expectedSha256: 'x' })).code, ERROR_CODES.IO_ERROR);
});

test('NMCP-TC-050 (Adapters Unit): covers fs-config-store, http-app status codes, ls-inspector, and antigravity paths edge cases', async () => {
  // http-app statusForErrorCode full switch
  assert.equal(statusForErrorCode(ERROR_CODES.CONFLICT), 409);
  assert.equal(statusForErrorCode(ERROR_CODES.NOT_FOUND), 404);
  assert.equal(statusForErrorCode(ERROR_CODES.LOCK_BUSY), 423);
  assert.equal(statusForErrorCode(ERROR_CODES.WRITE_JAIL_VIOLATION), 403);
  assert.equal(statusForErrorCode(ERROR_CODES.CONFIRMATION_REQUIRED), 428);
  assert.equal(statusForErrorCode(ERROR_CODES.IO_ERROR), 500);
  assert.equal(statusForErrorCode(ERROR_CODES.VALIDATION_ERROR), 400);
  assert.equal(statusForErrorCode(ERROR_CODES.MALFORMED_JSON), 400);
  assert.equal(statusForErrorCode(ERROR_CODES.COLLISION), 400);
  assert.equal(statusForErrorCode('UNKNOWN'), 500);

  // paths.mjs workspaceUris (valid file:// URI, non-file URI, malformed file:// URI)
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-adapt-cov-'));
  try {
    const wsDir = path.join(tmpRoot, 'ws');
    fs.mkdirSync(wsDir, { recursive: true });
    const resolved = resolveAntigravityPaths({
      homeDir: tmpRoot,
      workspaceUris: [pathToFileURL(wsDir).href, 'https://ignored.example', 'file://%ZZinvalid'],
    });
    assert.equal(resolved.pluginRoots.length, 2);

    // ls-inspector edge cases: missing creds, malformed address, non-ok response, fetch throw, valid states/plugins
    const noCreds = createAntigravityLsInspector({ lsAddress: '', csrfToken: '' });
    assert.equal((await noCreds.inspectRuntime()).available, false);

    const badAddr = createAntigravityLsInspector({ lsAddress: 'http://[bad', csrfToken: 'tok', fetchImpl: async () => ({ ok: true }) });
    assert.equal((await badAddr.inspectRuntime()).available, false);

    const errHttp = createAntigravityLsInspector({
      lsAddress: '127.0.0.1:12345',
      csrfToken: 'tok',
      fetchImpl: async () => ({ ok: false }),
    });
    assert.equal((await errHttp.inspectRuntime()).available, false);

    const okLs = createAntigravityLsInspector({
      lsAddress: '127.0.0.1:12345',
      csrfToken: 'tok',
      fetchImpl: async (url) => ({
        ok: true,
        json: async () =>
          url.includes('GetMcpServerStates')
            ? {
                states: [
                  { name: 'srvA', status: 'MCP_SERVER_STATUS_READY', tools: [{ name: 't1' }, {}], toolErrors: [{ error: 'Bearer secret-xyz' }], hasAuthToken: true },
                  { spec: {} },
                ],
              }
            : {
                plugins: [
                  { name: 'PlugA', path: '/a/b/plug-a', disabled: false, isGlobal: true, mcpServers: [{ name: 'p1' }, {}] },
                  { path: '', disabled: true, isGlobal: false },
                ],
              },
      }),
    });
    const rt = await okLs.inspectRuntime([pathToFileURL(wsDir).href]);
    assert.equal(rt.available, true);
    assert.equal(rt.servers.srvA.toolCount, 2);
    assert.equal(rt.servers.srvA.error.includes('REDACTED'), true);
    assert.equal(rt.plugins.length, 2);

    // fs-config-store edge cases: plugin.json displayName/name/corrupt, legacy read, restoreLastBackup errors (missing sha, no backupDir, no backup file, corrupt backup, lock busy)
    const cfgDir = path.join(tmpRoot, 'cfg');
    const pluginsDir = path.join(cfgDir, 'plugins');
    const p1Dir = path.join(pluginsDir, 'p1');
    const p2Dir = path.join(pluginsDir, 'p2');
    const p3Dir = path.join(pluginsDir, 'p3');
    const bkpDir = path.join(cfgDir, '.backups');
    fs.mkdirSync(p1Dir, { recursive: true });
    fs.mkdirSync(p2Dir, { recursive: true });
    fs.mkdirSync(p3Dir, { recursive: true });
    fs.mkdirSync(bkpDir, { recursive: true });

    fs.writeFileSync(path.join(p1Dir, 'mcp_config.json'), '{"mcpServers":{}}', 'utf8');
    fs.writeFileSync(path.join(p1Dir, 'plugin.json'), '{"displayName":"Nice Plugin"}', 'utf8');
    fs.writeFileSync(path.join(p2Dir, 'mcp_config.json'), '{"mcpServers":{}}', 'utf8');
    fs.writeFileSync(path.join(p2Dir, 'plugin.json'), '{"name":"slug-plugin"}', 'utf8');
    fs.writeFileSync(path.join(p3Dir, 'mcp_config.json'), '{"mcpServers":{}}', 'utf8');
    fs.writeFileSync(path.join(p3Dir, 'plugin.json'), '{bad json', 'utf8');

    const legacyPath = path.join(tmpRoot, 'legacy_mcp.json');
    fs.writeFileSync(legacyPath, '{"mcpServers":{"leg":{"url":"https://l.example/mcp"}}}', 'utf8');

    const globalPath = path.join(cfgDir, 'mcp_config.json');
    const store = createFsConfigStore({
      globalConfigPath: globalPath,
      pluginRoots: [pluginsDir],
      legacyConfigPath: legacyPath,
      backupDir: bkpDir,
    });

    const plugs = await store.readPluginConfigs({ workspaceUris: [pathToFileURL(wsDir).href, 'file://%ZZbad'] });
    assert.equal(plugs.length, 3);
    assert.equal(plugs.find((p) => p.pluginDir === 'p1').pluginName, 'Nice Plugin');
    assert.equal(plugs.find((p) => p.pluginDir === 'p2').pluginName, 'slug-plugin');
    assert.equal(plugs.find((p) => p.pluginDir === 'p3').pluginName, 'p3');

    const leg = await store.readLegacyConfig();
    assert.equal(leg.exists, true);

    // restoreLastBackup error paths
    assert.equal((await store.restoreLastBackup({})).code, ERROR_CODES.VALIDATION_ERROR);
    assert.equal((await store.restoreLastBackup({ expectedSha256: null })).code, ERROR_CODES.NOT_FOUND);

    // Corrupt backup file
    fs.writeFileSync(path.join(bkpDir, 'mcp_config.last-good.json'), '{corrupt', 'utf8');
    assert.equal((await store.restoreLastBackup({ expectedSha256: null })).code, ERROR_CODES.MALFORMED_JSON);

    // Valid backup + fresh lock held -> LOCK_BUSY
    fs.writeFileSync(path.join(bkpDir, 'mcp_config.last-good.json'), '{"mcpServers":{}}\n', 'utf8');
    const lockPath = `${globalPath}.lock`;
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: 'held', createdAt: Date.now() }), 'utf8');
    assert.equal((await store.restoreLastBackup({ expectedSha256: null })).code, ERROR_CODES.LOCK_BUSY);
    assert.equal((await store.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: null })).code, ERROR_CODES.LOCK_BUSY);
    fs.rmSync(lockPath, { force: true });

    // Store without backupDir -> NOT_FOUND
    const noBkpStore = createFsConfigStore({ globalConfigPath: globalPath, backupDir: null });
    assert.equal((await noBkpStore.restoreLastBackup({ expectedSha256: null })).code, ERROR_CODES.NOT_FOUND);

    // Additional fs-config-store edge paths: CAS conflict, malformed overwrite (no backup), duplicate pluginRoots + empty plugin dir, legacy dir, target dir, lock dir
    const emptyPlugDir = path.join(pluginsDir, 'empty-plugin');
    fs.mkdirSync(emptyPlugDir, { recursive: true });
    const dupStore = createFsConfigStore({
      globalConfigPath: globalPath,
      pluginRoots: [pluginsDir, pluginsDir],
      legacyConfigPath: emptyPlugDir,
      backupDir: bkpDir,
    });
    assert.equal((await dupStore.readPluginConfigs()).length, 3);
    assert.equal((await dupStore.readLegacyConfig()).exists, false);

    // Write valid file, then trigger CAS conflict, then corrupt file and overwrite cleanly (skips backup)
    const w1 = await store.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: null });
    assert.equal(w1.ok, true);
    const wConflict = await store.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: 'stale-sha' });
    assert.equal(wConflict.code, ERROR_CODES.CONFLICT);
    fs.writeFileSync(globalPath, '{broken json', 'utf8');
    const brokenRead = await store.readGlobalConfig();
    const wFix = await store.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: brokenRead.sha256 });
    assert.equal(wFix.ok, true);

    // Directory at mcp_config.json triggers WRITE_JAIL_VIOLATION in read/write/restore
    const dirTarget = path.join(tmpRoot, 'dir-case', 'mcp_config.json');
    fs.mkdirSync(dirTarget, { recursive: true });
    const dirStore = createFsConfigStore({ globalConfigPath: dirTarget, backupDir: bkpDir });
    await assert.rejects(() => dirStore.readGlobalConfig(), /not a regular file/);
    assert.equal((await dirStore.writeGlobalConfig({ rawText: '{}', expectedSha256: null })).code, ERROR_CODES.WRITE_JAIL_VIOLATION);
    assert.equal((await dirStore.restoreLastBackup({ expectedSha256: null })).code, ERROR_CODES.WRITE_JAIL_VIOLATION);

    // Directory at lockPath causes acquireLock error handling in write & restore
    const badLockDirTarget = path.join(tmpRoot, 'lock-dir-case', 'mcp_config.json');
    fs.mkdirSync(`${badLockDirTarget}.lock`, { recursive: true });
    const lockDirStore = createFsConfigStore({ globalConfigPath: badLockDirTarget, backupDir: bkpDir });
    const lwRes = await lockDirStore.writeGlobalConfig({ rawText: '{}', expectedSha256: null });
    assert.equal(lwRes.ok, false);
    const lrRes = await lockDirStore.restoreLastBackup({ expectedSha256: null });
    assert.equal(lrRes.ok, false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
