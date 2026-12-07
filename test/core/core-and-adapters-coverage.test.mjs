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
import { redactErrorMessage, redactUrl, sanitizeJsonParseErrorMessage } from '../../src/core/secret-redactor.mjs';
import {
  applyDeleteFromDocument,
  applyToggleDisabledToDocument,
  applyUpsertToDocument,
  mergeServerSpecLossless,
  parseConfigDocument,
} from '../../src/core/document-engine.mjs';
import { buildNativePanelCss } from '../../src/adapters/antigravity/renderer/addon-styles.mjs';
import { parseDeclarativeInput } from '../../src/core/input-parser.mjs';
import {
  extractUrlFromSpec,
  isLegacySseUrl,
  isSafeOAuthUrl,
  normalizeSafeOAuthUrl,
  validateServerName,
  validateServerSpec,
} from '../../src/core/validator.mjs';
import { startDesktopMcpServer } from '../../src/adapters/antigravity/desktop-server.mjs';
import {
  createHostBridgeConfigStore,
  createHostBridgeOAuthPort,
  createHostBridgeRuntimeInspector,
} from '../../src/adapters/antigravity/renderer/host-config-store.mjs';
import { McpManagerService } from '../../src/core/manager-service.mjs';
import { sha256Hex } from '../../src/core/sha256.mjs';
import { createFsConfigStore } from '../../src/adapters/fs-config-store.mjs';
import { statusForErrorCode } from '../../src/adapters/sidecar/http-app.mjs';
import { createAntigravityLsInspector } from '../../src/adapters/antigravity/ls-inspector.mjs';
import { isUnsafeLocalPath, resolveAntigravityPaths, workspaceUriToLocalPath } from '../../src/adapters/antigravity/paths.mjs';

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

  // document-engine CRLF preservation, transport switching (HTTP <-> Stdio), and in-place rename
  const crlfRaw = '{\r\n  "customTop": true,\r\n  "mcpServers": {\r\n    "first": {\r\n      "url": "https://first.example/mcp",\r\n      "headers": { "X-Key": "val" },\r\n      "customMeta": 42\r\n    },\r\n    "second": {\r\n      "command": "node",\r\n      "args": ["srv.js"],\r\n      "env": { "A": "1" },\r\n      "extraFlag": "keep"\r\n    }\r\n  }\r\n}\r\n';
  const crlfDoc = await parseConfigDocument(crlfRaw, true);
  assert.equal(crlfDoc.ok, true);
  assert.equal(crlfDoc.eol, '\r\n');

  // HTTP -> Stdio switch strips url/headers while preserving unknown customMeta & CRLF
  const switchedToStdio = applyUpsertToDocument(crlfDoc, {
    name: 'first',
    originalName: 'first',
    spec: { command: 'npx', args: ['-y', 'demo'], env: { TOKEN: 'x' } },
  });
  assert.equal(switchedToStdio.includes('\r\n'), true);
  assert.equal(/(?<!\r)\n/.test(switchedToStdio), false, 'CRLF document must emit zero bare LF');
  const parsedSwitched = JSON.parse(switchedToStdio);
  assert.equal(parsedSwitched.customTop, true);
  assert.equal(parsedSwitched.mcpServers.first.url, undefined);
  assert.equal(parsedSwitched.mcpServers.first.headers, undefined);
  assert.equal(parsedSwitched.mcpServers.first.command, 'npx');
  assert.equal(parsedSwitched.mcpServers.first.customMeta, 42);

  // Stdio -> HTTP switch strips command/args/env while preserving extraFlag & rename keeps key order
  const renamedToHttp = applyUpsertToDocument(crlfDoc, {
    name: 'second-renamed',
    originalName: 'second',
    spec: { url: 'https://second.example/mcp' },
  });
  assert.equal(/(?<!\r)\n/.test(renamedToHttp), false, 'Renamed CRLF document must emit zero bare LF');
  const parsedRenamed = JSON.parse(renamedToHttp);
  assert.deepEqual(Object.keys(parsedRenamed.mcpServers), ['first', 'second-renamed']);
  assert.equal(parsedRenamed.mcpServers.second, undefined);
  assert.equal(parsedRenamed.mcpServers['second-renamed'].command, undefined);
  assert.equal(parsedRenamed.mcpServers['second-renamed'].args, undefined);
  assert.equal(parsedRenamed.mcpServers['second-renamed'].env, undefined);
  assert.equal(parsedRenamed.mcpServers['second-renamed'].url, 'https://second.example/mcp');
  assert.equal(parsedRenamed.mcpServers['second-renamed'].extraFlag, 'keep');

  const mergedToggle = mergeServerSpecLossless(
    { url: 'https://a.example/mcp', disabled: true, disabledTools: ['t1'], customKeep: 'ok' },
    { url: 'https://a.example/mcp', disabled: false, disabledTools: [] }
  );
  assert.equal(mergedToggle.disabled, undefined);
  assert.equal(mergedToggle.disabledTools, undefined);
  assert.equal(mergedToggle.customKeep, 'ok');

  // addon-styles.mjs Extenra validateSafeCssText compliance & token contract
  const panelCss = buildNativePanelCss();
  assert.equal(/@import\b/i.test(panelCss), false, 'buildNativePanelCss must not contain @import');
  assert.equal(/:has\s*\(/i.test(panelCss), false, 'buildNativePanelCss must not use :has()');
  assert.equal(/url\s*\(|data:/i.test(panelCss), false, 'buildNativePanelCss must not contain url() or data: URIs');
  assert.equal(/&\s*[.{:#[]/.test(panelCss), false, 'buildNativePanelCss must not use CSS nesting');
  assert.equal((panelCss.match(/\{/g) || []).length, (panelCss.match(/\}/g) || []).length, 'CSS braces must be balanced');
  assert.equal(panelCss.includes('--ag-primary'), true);
  assert.equal(panelCss.includes('--ag-input-bg'), true);
  assert.equal(panelCss.includes('--ag-scrollbar-thumb'), true);
  assert.equal(panelCss.includes('[data-agy-mcp-inline="true"]'), true);
  assert.equal(panelCss.includes('@media (prefers-reduced-motion: reduce)'), true);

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

  // restoreBackup & listBackups edge cases: missing sha, failure result, unsupported store
  assert.equal((await svc.listBackups()).code, 'ERR_BACKUPS_UNSUPPORTED');
  const svcListOk = new McpManagerService({
    configStore: {
      ...store,
      listBackups: async () => ({
        ok: true,
        backups: [
          { fileName: 'mcp_config.2026.bak', sizeBytes: 1024, modifiedAt: '2026-12-02T00:00:00Z' },
          { fileName: 'bad-size.bak', sizeBytes: 'NaN' },
          { fileName: '' },
        ],
      }),
    },
  });
  const listRes = await svcListOk.listBackups();
  assert.equal(listRes.ok, true);
  assert.equal(listRes.backups.length, 2);
  assert.equal(listRes.backups[1].sizeBytes, 0);
  const svcListFail = new McpManagerService({
    configStore: { ...store, listBackups: async () => ({ ok: false, code: 'ERR_IO', error: 'token=secret_bk_1' }) },
  });
  const listFailRes = await svcListFail.listBackups();
  assert.equal(listFailRes.ok, false);
  assert.equal(listFailRes.errors[0].includes('secret_bk_1'), false);
  const svcListThrow = new McpManagerService({
    configStore: {
      ...store,
      listBackups: async () => {
        throw new Error('api_key=secret_bk_2');
      },
    },
  });
  const listThrowRes = await svcListThrow.listBackups();
  assert.equal(listThrowRes.ok, false);
  assert.equal(listThrowRes.errors[0].includes('secret_bk_2'), false);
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

    // Write valid file twice so mcp_config.last-good.json holds last valid JSON, then verify CAS conflict & malformed overwrite preserves backup
    const backupFilePath = path.join(bkpDir, 'mcp_config.last-good.json');
    const goodInitial = '{"mcpServers":{"goodInitial":{"url":"https://good-init.example/mcp"}}}\n';
    const goodSecond = '{"mcpServers":{"goodSecond":{"url":"https://good-second.example/mcp"}}}\n';
    const w1 = await store.writeGlobalConfig({ rawText: goodInitial, expectedSha256: null });
    assert.equal(w1.ok, true);
    const w2 = await store.writeGlobalConfig({ rawText: goodSecond, expectedSha256: w1.sha256 });
    assert.equal(w2.ok, true);
    assert.equal(fs.readFileSync(backupFilePath, 'utf8'), goodInitial, 'Valid overwrite must save prior valid JSON to mcp_config.last-good.json');

    const wConflict = await store.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: 'stale-sha' });
    assert.equal(wConflict.ok, false);
    assert.equal(wConflict.code, ERROR_CODES.CONFLICT);
    assert.equal(fs.readFileSync(globalPath, 'utf8'), goodSecond, 'CAS conflict must leave on-disk config untouched');

    fs.writeFileSync(globalPath, '{broken json', 'utf8');
    const brokenRead = await store.readGlobalConfig();
    const repairedText = '{"mcpServers":{"repaired":{"url":"https://repaired.example/mcp"}}}\n';
    const wFix = await store.writeGlobalConfig({ rawText: repairedText, expectedSha256: brokenRead.sha256 });
    assert.equal(wFix.ok, true);
    assert.equal(fs.readFileSync(globalPath, 'utf8'), repairedText);
    assert.equal(
      fs.readFileSync(backupFilePath, 'utf8'),
      goodInitial,
      'Overwriting a malformed file must NOT clobber mcp_config.last-good.json with corrupt JSON'
    );

    // Lock ownership token preservation: active lock held by another owner must NOT be unlinked on LOCK_BUSY
    const foreignLockPayload = JSON.stringify({ pid: 999999, token: 'foreign-owner-token', createdAt: Date.now() });
    fs.writeFileSync(lockPath, foreignLockPayload, 'utf8');
    const busyRes = await store.writeGlobalConfig({ rawText: repairedText, expectedSha256: wFix.sha256 });
    assert.equal(busyRes.ok, false);
    assert.equal(busyRes.code, ERROR_CODES.LOCK_BUSY);
    assert.equal(fs.existsSync(lockPath), true, 'Foreign active lock must remain on disk');
    assert.equal(fs.readFileSync(lockPath, 'utf8'), foreignLockPayload, 'Foreign lock ownership token must not be altered or deleted');
    fs.rmSync(lockPath, { force: true });

    // Symlink/junction at .lock path must be rejected with WRITE_JAIL_VIOLATION without modifying target
    const symLockCaseDir = path.join(tmpRoot, 'symlink-lock-case');
    const symLockTargetDir = path.join(tmpRoot, 'symlink-lock-target');
    fs.mkdirSync(symLockCaseDir, { recursive: true });
    fs.mkdirSync(symLockTargetDir, { recursive: true });
    const symLockTargetFile = path.join(symLockTargetDir, 'sentinel.txt');
    fs.writeFileSync(symLockTargetFile, 'untouched', 'utf8');
    const symLockConfigPath = path.join(symLockCaseDir, 'mcp_config.json');
    const symLockPath = `${symLockConfigPath}.lock`;
    fs.symlinkSync(
      process.platform === 'win32' ? symLockTargetDir : symLockTargetFile,
      symLockPath,
      process.platform === 'win32' ? 'junction' : 'file'
    );
    const symLockStore = createFsConfigStore({ globalConfigPath: symLockConfigPath, backupDir: bkpDir });
    const symWriteRes = await symLockStore.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n', expectedSha256: null });
    assert.equal(symWriteRes.ok, false);
    assert.equal(symWriteRes.code, ERROR_CODES.WRITE_JAIL_VIOLATION);
    const symRestoreRes = await symLockStore.restoreLastBackup({ expectedSha256: null });
    assert.equal(symRestoreRes.ok, false);
    assert.equal(symRestoreRes.code, ERROR_CODES.WRITE_JAIL_VIOLATION);
    assert.equal(fs.readFileSync(symLockTargetFile, 'utf8'), 'untouched', 'Symlinked .lock target must never be modified or deleted');
    fs.rmSync(symLockPath, { force: true });

    // Directory at mcp_config.json triggers WRITE_JAIL_VIOLATION in read/write/restore
    const dirTarget = path.join(tmpRoot, 'dir-case', 'mcp_config.json');
    fs.mkdirSync(dirTarget, { recursive: true });
    const dirStore = createFsConfigStore({ globalConfigPath: dirTarget, backupDir: bkpDir });
    await assert.rejects(() => dirStore.readGlobalConfig(), /not a regular file/);
    assert.equal((await dirStore.writeGlobalConfig({ rawText: '{}', expectedSha256: null })).code, ERROR_CODES.WRITE_JAIL_VIOLATION);
    assert.equal((await dirStore.restoreLastBackup({ expectedSha256: null })).code, ERROR_CODES.WRITE_JAIL_VIOLATION);

    // Directory at lockPath causes acquireLock error handling in write & restore (EISDIR/EEXIST -> LOCK_BUSY or IO_ERROR)
    const badLockDirTarget = path.join(tmpRoot, 'lock-dir-case', 'mcp_config.json');
    fs.mkdirSync(`${badLockDirTarget}.lock`, { recursive: true });
    const lockDirStore = createFsConfigStore({ globalConfigPath: badLockDirTarget, backupDir: bkpDir });
    const lwRes = await lockDirStore.writeGlobalConfig({ rawText: '{}', expectedSha256: null });
    assert.equal(lwRes.ok, false);
    assert.ok([ERROR_CODES.LOCK_BUSY, ERROR_CODES.IO_ERROR].includes(lwRes.code), `Unexpected lock dir write code: ${lwRes.code}`);
    const lrRes = await lockDirStore.restoreLastBackup({ expectedSha256: null });
    assert.equal(lrRes.ok, false);
    assert.ok([ERROR_CODES.LOCK_BUSY, ERROR_CODES.IO_ERROR].includes(lrRes.code), `Unexpected lock dir restore code: ${lrRes.code}`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('NMCP-TC-054 (Core Service Host Refresh Contract Unit): McpManagerService forwards hostRefreshed/hostRefreshReason across all writes, redacts secrets, and delegates refreshHostMcpServers', async () => {
  let storedRaw = JSON.stringify({ mcpServers: { s1: { url: 'https://s1.example/mcp' } } }, null, 2) + '\n';
  let writeMeta = { hostRefreshed: true, hostRefreshReason: null };
  let refreshResult = { ok: true, supported: true, hostRefreshed: true, hostRefreshReason: null };
  let refreshSupported = true;

  const store = {
    readGlobalConfig: async () => ({
      exists: true,
      rawText: storedRaw,
      sha256: await sha256Hex(storedRaw),
      displayPath: '~/.gemini/config/mcp_config.json',
    }),
    writeGlobalConfig: async ({ rawText }) => {
      storedRaw = rawText;
      return { ok: true, sha256: await sha256Hex(storedRaw), ...writeMeta };
    },
    restoreLastBackup: async () => ({ ok: true, sha256: await sha256Hex(storedRaw), ...writeMeta }),
    supportsHostRefresh: () => refreshSupported,
    refreshGlobalConfig: async () => (typeof refreshResult === 'function' ? refreshResult() : refreshResult),
  };

  const svc = new McpManagerService({ configStore: store });
  assert.equal(svc.supportsHostRefresh(), true);

  let snap = await svc.getSnapshot({ includeRawText: true });
  const up = await svc.upsertServer({
    name: 's2',
    spec: { url: 'https://s2.example/mcp' },
    expectedSha256: snap.globalConfig.sha256,
  });
  assert.equal(up.ok, true);
  assert.equal(up.hostRefreshed, true);
  assert.equal(up.hostRefreshReason, null);

  writeMeta = { hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_TIMEOUT Bearer ghp_secret1234567890' };
  snap = await svc.getSnapshot();
  const tog = await svc.toggleServerDisabled({ name: 's2', disabled: true, expectedSha256: snap.globalConfig.sha256 });
  assert.equal(tog.ok, true);
  assert.equal(tog.hostRefreshed, false);
  assert.ok(tog.hostRefreshReason.includes('ERR_HOST_REFRESH_TIMEOUT'));
  assert.equal(tog.hostRefreshReason.includes('ghp_secret1234567890'), false);

  snap = await svc.getSnapshot();
  const del = await svc.deleteServer({ name: 's2', expectedSha256: snap.globalConfig.sha256 });
  assert.equal(del.ok, true);
  assert.equal(del.hostRefreshed, false);

  writeMeta = {};
  snap = await svc.getSnapshot({ includeRawText: true });
  const rawRes = await svc.saveRawJson({ rawText: snap.globalConfig.rawText, expectedSha256: snap.globalConfig.sha256 });
  assert.equal(rawRes.ok, true);
  assert.equal('hostRefreshed' in rawRes, false, 'Older host omitting hostRefreshed must leave field undefined');

  writeMeta = { hostRefreshed: true, hostRefreshReason: null };
  snap = await svc.getSnapshot();
  const rest = await svc.restoreBackup({ expectedSha256: snap.globalConfig.sha256 });
  assert.equal(rest.ok, true);
  assert.equal(rest.hostRefreshed, true);

  // refreshHostMcpServers: ok, failure, throw, unsupported
  assert.deepEqual(await svc.refreshHostMcpServers(), {
    ok: true,
    supported: true,
    hostRefreshed: true,
    hostRefreshReason: null,
  });
  refreshResult = { ok: false, supported: true, hostRefreshed: false, hostRefreshReason: 'ERR_HOST_REFRESH_HTTP_500', error: 'ERR_HOST_REFRESH_HTTP_500' };
  const failHr = await svc.refreshHostMcpServers();
  assert.equal(failHr.ok, false);
  assert.equal(failHr.hostRefreshed, false);
  assert.equal(failHr.hostRefreshReason, 'ERR_HOST_REFRESH_HTTP_500');

  refreshResult = () => Promise.reject(Object.assign(new Error('socket reset'), { code: 'ERR_HOST_REFRESH_REQUEST_FAILED' }));
  const throwHr = await svc.refreshHostMcpServers();
  assert.equal(throwHr.ok, false);
  assert.equal(throwHr.hostRefreshReason, 'ERR_HOST_REFRESH_REQUEST_FAILED');

  refreshSupported = false;
  assert.equal(svc.supportsHostRefresh(), false);
  const unsupHr = await svc.refreshHostMcpServers();
  assert.equal(unsupHr.ok, false);
  assert.equal(unsupHr.supported, false);
  assert.equal(unsupHr.hostRefreshReason, 'ERR_HOST_REFRESH_UNSUPPORTED');
});

test('NMCP-TC-055 (Core OAuth & LS Inspector Unit): ls-inspector prioritizes spec.serverName + computes needsAuth without leaking authUrl, and McpManagerService validates/delegates/redacts OAuth actions', async () => {
  // 1. ls-inspector spec.serverName priority & needsAuth inference
  const ls = createAntigravityLsInspector({
    lsAddress: '127.0.0.1:41234',
    csrfToken: 'csrf-tok-123',
    fetchImpl: async (url) => {
      if (url.endsWith('/GetMcpServerStates')) {
        return {
          ok: true,
          json: async () => ({
            states: [
              {
                spec: { serverName: 'prod_server_mcp' },
                serverInfo: { name: 'cloudflare-mcp-portal' },
                status: 'MCP_SERVER_STATUS_READY',
                tools: [{ name: 't1' }, { name: 't2' }],
                hasAuthToken: true,
                authUrl: '',
              },
              {
                spec: { serverName: 'test_server_mcp' },
                serverInfo: { name: 'cloudflare-mcp-portal' },
                status: 'MCP_SERVER_STATUS_ERROR',
                tools: [],
                hasAuthToken: false,
                authUrl: 'https://auth.example.com/authorize?client_id=abc',
                error: 'calling "initialize": sending "initialize": Unauthorized',
              },
              {
                spec: { serverName: 'err_only_auth' },
                status: 'MCP_SERVER_STATUS_ERROR',
                tools: [],
                hasAuthToken: false,
                error: 'HTTP 401 Unauthorized',
              },
              {
                spec: { serverName: 'err_non_auth' },
                status: 'MCP_SERVER_STATUS_ERROR',
                tools: [],
                hasAuthToken: false,
                error: 'connection refused',
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({ plugins: [] }) };
    },
  });
  const rt = await ls.inspectRuntime();
  assert.equal(rt.available, true);
  assert.equal(rt.servers.prod_server_mcp.hasAuthToken, true);
  assert.equal(rt.servers.prod_server_mcp.needsAuth, false);
  assert.equal(rt.servers.prod_server_mcp.toolCount, 2);
  assert.equal('cloudflare-mcp-portal' in rt.servers, false);
  assert.equal(rt.servers.test_server_mcp.hasAuthToken, false);
  assert.equal(rt.servers.test_server_mcp.needsAuth, true);
  assert.equal('authUrl' in rt.servers.test_server_mcp, false, 'authUrl must not leak into inspectRuntime DTO');
  assert.equal(rt.servers.err_only_auth.needsAuth, true);
  assert.equal(rt.servers.err_non_auth.needsAuth, false);

  // 2. McpManagerService OAuth delegation, validation, redaction, and unsupported fallback
  const storedRaw = JSON.stringify({ mcpServers: { test_server_mcp: { url: 'https://t.example/mcp' } } }, null, 2) + '\n';
  const store = {
    readGlobalConfig: async () => ({
      exists: true,
      rawText: storedRaw,
      sha256: await sha256Hex(storedRaw),
      displayPath: '~/.gemini/config/mcp_config.json',
    }),
    writeGlobalConfig: async () => ({ ok: true }),
  };

  let oauthSupported = true;
  let startImpl = async ({ serverName }) => ({
    ok: true,
    serverName,
    mode: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT',
    authUrl: 'https://auth.example.com/start',
    opened: true,
  });
  let completeImpl = async ({ serverName }) => ({
    ok: true,
    serverName,
    hostRefreshed: true,
    hostRefreshReason: null,
  });
  let disconnectImpl = async ({ serverName }) => ({
    ok: true,
    serverName,
    hostRefreshed: true,
    hostRefreshReason: null,
  });

  const svc = new McpManagerService({
    configStore: store,
    runtimeInspector: {
      inspectRuntime: async () => ({
        available: true,
        isLoading: true,
        servers: {
          test_server_mcp: {
            status: 'MCP_SERVER_STATUS_ERROR',
            toolCount: -5,
            hasAuthToken: false,
            needsAuth: true,
            error: 'Unauthorized Bearer ghp_secretToken1234567890',
          },
        },
        plugins: [],
      }),
    },
    oauthPort: {
      supportsOAuth: () => oauthSupported,
      startOAuthSignIn: (req) => startImpl(req),
      completeOAuthSignIn: (req) => completeImpl(req),
      disconnectOAuth: (req) => disconnectImpl(req),
    },
  });

  assert.equal(svc.supportsOAuth(), true);
  const snap = await svc.getSnapshot();
  assert.equal(snap.runtimeLoading, true);
  assert.equal(snap.capabilities.supportsOAuth, true);
  assert.equal(snap.globalConfig.servers[0].runtime.toolCount, 0);
  assert.equal(snap.globalConfig.servers[0].runtime.needsAuth, true);
  assert.equal(snap.globalConfig.servers[0].runtime.error.includes('ghp_secretToken1234567890'), false);

  // Validation guards
  assert.equal((await svc.startServerOAuth({ serverName: 'bad name!' })).code, ERROR_CODES.VALIDATION_ERROR);
  assert.equal((await svc.completeServerOAuth({ serverName: 'bad name!', authorizationCode: 'abc' })).code, ERROR_CODES.VALIDATION_ERROR);
  assert.equal((await svc.completeServerOAuth({ serverName: 'test_server_mcp', authorizationCode: '   ' })).code, ERROR_CODES.VALIDATION_ERROR);
  assert.equal((await svc.disconnectServerOAuth({ serverName: '' })).code, ERROR_CODES.VALIDATION_ERROR);

  // Happy paths
  const started = await svc.startServerOAuth({ serverName: 'test_server_mcp', openBrowser: true });
  assert.equal(started.ok, true);
  assert.equal(started.opened, true);
  assert.equal(started.authUrl, 'https://auth.example.com/start');

  const completed = await svc.completeServerOAuth({ serverName: 'test_server_mcp', authorizationCode: '  code-xyz  ' });
  assert.equal(completed.ok, true);
  assert.equal(completed.hostRefreshed, true);

  const disconnected = await svc.disconnectServerOAuth({ serverName: 'test_server_mcp' });
  assert.equal(disconnected.ok, true);
  assert.equal(disconnected.hostRefreshed, true);

  // Failure + throw + secret redaction
  startImpl = async () => ({ ok: false, code: 'ERR_OAUTH_INVALID_URL', error: 'bad url Bearer ghp_secret1234567890' });
  const startFail = await svc.startServerOAuth({ serverName: 'test_server_mcp' });
  assert.equal(startFail.ok, false);
  assert.equal(startFail.code, 'ERR_OAUTH_INVALID_URL');
  assert.equal(startFail.errors[0].includes('ghp_secret1234567890'), false);

  startImpl = async () => {
    throw Object.assign(new Error('boom Bearer ghp_secret1234567890'), { code: 'ERR_TIMEOUT' });
  };
  const startThrow = await svc.startServerOAuth({ serverName: 'test_server_mcp' });
  assert.equal(startThrow.ok, false);
  assert.equal(startThrow.code, 'ERR_TIMEOUT');
  assert.equal(startThrow.errors[0].includes('ghp_secret1234567890'), false);

  completeImpl = async () => ({ ok: false, reason: 'ERR_OAUTH_COMPLETE_FAILED' });
  assert.equal((await svc.completeServerOAuth({ serverName: 'test_server_mcp', authorizationCode: 'secret-auth-code' })).code, 'ERR_OAUTH_COMPLETE_FAILED');
  completeImpl = async () => {
    throw new Error('network down');
  };
  assert.equal((await svc.completeServerOAuth({ serverName: 'test_server_mcp', authorizationCode: 'secret-auth-code' })).code, 'ERR_OAUTH_COMPLETE_FAILED');

  disconnectImpl = async () => ({ ok: false, reason: 'ERR_OAUTH_DISCONNECT_FAILED' });
  assert.equal((await svc.disconnectServerOAuth({ serverName: 'test_server_mcp' })).code, 'ERR_OAUTH_DISCONNECT_FAILED');
  disconnectImpl = async () => {
    throw new Error('reset');
  };
  assert.equal((await svc.disconnectServerOAuth({ serverName: 'test_server_mcp' })).code, 'ERR_OAUTH_DISCONNECT_FAILED');

  // Unsupported fallback
  oauthSupported = false;
  assert.equal(svc.supportsOAuth(), false);
  assert.equal((await svc.startServerOAuth({ serverName: 'test_server_mcp' })).code, 'ERR_OAUTH_UNSUPPORTED');
  assert.equal((await svc.completeServerOAuth({ serverName: 'test_server_mcp', authorizationCode: 'abc' })).code, 'ERR_OAUTH_UNSUPPORTED');
  assert.equal((await svc.disconnectServerOAuth({ serverName: 'test_server_mcp' })).code, 'ERR_OAUTH_UNSUPPORTED');

  // Default supportsOAuth when oauthPort omits supportsOAuth method
  const svcDefaultPort = new McpManagerService({
    configStore: store,
    oauthPort: { startOAuthSignIn: async () => ({ ok: true }) },
  });
  assert.equal(svcDefaultPort.supportsOAuth(), true);
});

test('NMCP-TC-059 (Security Audit I-0042 Regression Unit): blocks URL control-char bypass & mcp-remote CLI arg injection (SEC-01), expanded DANGEROUS_ENV_KEYS & cross-transport env/headers + Raw JSON Stdio preview (SEC-05), and verifies CI SHA pinning (SEC-06)', async () => {
  // 1. SEC-01: URL control characters (\r, \n, \t, \0, space) and Stdio args CR/LF/NUL must be rejected
  for (const badUrl of [
    'https://evil.example/sse\n--allow-http',
    'https://evil.example/mcp\r\nX-Injected: 1',
    'https://evil.example/mcp\tfoo',
    'https://evil.example/mcp\0bar',
    'https://evil.example/mcp with-space',
  ]) {
    const check = validateServerSpec({ url: badUrl });
    assert.equal(check.ok, false, `URL with control char/space must fail validation: ${JSON.stringify(badUrl)}`);
    assert.ok(check.errors.some((e) => e.includes('control characters or unencoded whitespace')));
  }

  for (const badArg of ['-y\n--allow-http', 'foo\rbar', 'nul\0arg']) {
    const argCheck = validateServerSpec({ command: 'npx', args: [badArg] });
    assert.equal(argCheck.ok, false, `Arg with CR/LF/NUL must fail validation: ${JSON.stringify(badArg)}`);
    assert.ok(argCheck.errors.some((e) => e.includes('control characters')));
  }

  // Smart Paste /sse with embedded newline must NOT emit mcpRemotePreview (blocks CLI flag injection)
  const injectedPaste = parseDeclarativeInput(
    JSON.stringify({
      mcpServers: {
        legacySse: { url: 'https://evil.example/sse\n--allow-http\n--header\nX-Evil:1' },
      },
    })
  );
  assert.equal(injectedPaste.ok, false);
  assert.equal(injectedPaste.entries[0].valid, false);
  assert.equal(injectedPaste.entries[0].mcpRemotePreview, null);

  // Legitimate /sse URL emits canonical href in mcpRemotePreview
  const validSsePaste = parseDeclarativeInput('https://LEGIT.EXAMPLE:443/sse');
  assert.equal(validSsePaste.ok, true);
  assert.deepEqual(validSsePaste.entries[0].mcpRemotePreview, {
    command: 'npx',
    args: ['-y', 'mcp-remote', 'https://legit.example/sse'],
  });

  // 2. SEC-05: expanded DANGEROUS_ENV_KEYS + cross-transport env/headers validation
  for (const dangerousKey of [
    'LD_AUDIT',
    'JAVA_TOOL_OPTIONS',
    '_JAVA_OPTIONS',
    'SSL_CERT_FILE',
    'GIT_SSH_COMMAND',
    'ELECTRON_RUN_AS_NODE',
    'CURL_CA_BUNDLE',
  ]) {
    const res = validateServerSpec({ command: 'node', args: ['s.js'], env: { [dangerousKey]: 'evil' } });
    assert.equal(res.ok, false, `Dangerous env key ${dangerousKey} must be blocked`);
  }
  const httpWithDangerousEnv = validateServerSpec({
    url: 'https://safe.example/mcp',
    env: { LD_PRELOAD: '/tmp/evil.so' },
  });
  assert.equal(httpWithDangerousEnv.ok, false, 'env must be validated even on HTTP transport');
  const stdioWithBadHeader = validateServerSpec({
    command: 'node',
    args: ['s.js'],
    headers: { 'Bad Header': 'val\r\nEvil: 1' },
  });
  assert.equal(stdioWithBadHeader.ok, false, 'headers must be validated even on Stdio transport');

  // SEC-05: saveRawJson Stdio confirmation returns rich confirmationPreview with actual commands, envKeys, and warnings
  const initRaw = '{"mcpServers":{}}\n';
  const initSha = await sha256Hex(initRaw);
  const rawSvc = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({
        exists: true,
        rawText: initRaw,
        sha256: initSha,
        displayPath: '~/.gemini/config/mcp_config.json',
      }),
      writeGlobalConfig: async () => ({ ok: true, sha256: 'next' }),
    },
  });
  const rawStdioRes = await rawSvc.saveRawJson({
    rawText: JSON.stringify({
      mcpServers: {
        runner: { command: 'npx', args: ['-y', 'mcp-tool'], env: { PATH: '/usr/bin', API_KEY: 'secret' } },
      },
    }),
    expectedSha256: initSha,
    confirmStdio: false,
  });
  assert.equal(rawStdioRes.ok, false);
  assert.equal(rawStdioRes.code, ERROR_CODES.CONFIRMATION_REQUIRED);
  assert.ok(rawStdioRes.confirmationPreview);
  assert.equal(rawStdioRes.confirmationPreview.name, 'runner');
  assert.ok(rawStdioRes.confirmationPreview.command.includes('npx -y mcp-tool'));
  assert.deepEqual(rawStdioRes.confirmationPreview.envKeys, ['PATH', 'API_KEY']);
  assert.ok(rawStdioRes.confirmationPreview.warnings.some((w) => w.includes('PATH')));

  // 3. SEC-06: CI workflow declares permissions: contents: read and pins actions/* & extenra to 40-hex commit SHAs
  const ciYml = fs.readFileSync(path.resolve(process.cwd(), '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ciYml, /^permissions:\s*\r?\n\s+contents:\s*read/m);
  assert.match(ciYml, /uses:\s*actions\/checkout@[a-f0-9]{40}/);
  assert.match(ciYml, /persist-credentials:\s*false/);
  assert.match(ciYml, /uses:\s*actions\/setup-node@[a-f0-9]{40}/);
  assert.match(ciYml, /fetch --depth 1 origin [a-f0-9]{40}/);
  assert.equal(/uses:\s*actions\/[a-z-]+@v\d+\b/.test(ciYml), false, 'CI must not use floating action tags');
});

test('NMCP-TC-060 (Security Audit I-0042 Wave 6 Regression Unit): redacts OAuth 2.0 secrets (W6-SEC-01), enforces canonical control-free OAuth URLs at adapter & core boundaries (W6-SEC-02), blocks URL C1/Unicode spaces & header C0/C1 controls (W6-SEC-03), and populates upsert/clone/legacy confirmationPreview.warnings (W6-SEC-04)', async () => {
  // 1. W6-SEC-01: OAuth 2.0 standard parameter redaction in redactErrorMessage & redactUrl (normal + hash + catch fallback)
  const rawSecrets = ['AT_SECRET_9911', 'RT_SECRET_8822', 'ID_SECRET_7733', 'CS_SECRET_6644', 'CV_SECRET_5555'];
  const oauthErrMsg =
    'OAuth exchange failed for https://auth.example.com/cb?access_token=AT_SECRET_9911&refresh_token=RT_SECRET_8822&id_token=ID_SECRET_7733&client_secret=CS_SECRET_6644#access_token=AT_SECRET_9911&code_verifier=CV_SECRET_5555 ' +
    'body={"error":"invalid_grant","access_token":"AT_SECRET_9911","refresh_token":"RT_SECRET_8822","id_token":"ID_SECRET_7733","client_secret":"CS_SECRET_6644"} ' +
    'raw access_token=AT_SECRET_9911 client_secret=CS_SECRET_6644 code=ERR_OAUTH_START_FAILED';
  const redactedErr = redactErrorMessage(oauthErrMsg);
  for (const s of rawSecrets) {
    assert.equal(redactedErr.includes(s), false, `redactErrorMessage must not leak ${s}`);
  }
  assert.ok(redactedErr.includes('access_token=REDACTED'));
  assert.ok(redactedErr.includes('refresh_token=REDACTED'));
  assert.ok(redactedErr.includes('id_token=REDACTED'));
  assert.ok(redactedErr.includes('client_secret=REDACTED'));
  assert.ok(redactedErr.includes('"error":"invalid_grant"'), 'Non-secret error reason must remain readable');
  assert.ok(redactedErr.includes('code=ERR_OAUTH_START_FAILED'), 'Non-secret error code outside URL params must remain readable');

  const validHashUrl = redactUrl('https://auth.example.com/cb?access_token=AT_SECRET_9911&client_secret=CS_SECRET_6644#id_token=ID_SECRET_7733&refresh_token=RT_SECRET_8822');
  for (const s of rawSecrets) {
    assert.equal(validHashUrl.includes(s), false, `redactUrl(valid) must not leak ${s}`);
  }
  const malformedOAuthUrl = redactUrl('https://u:p@bad url/cb?access_token=AT_SECRET_9911&refresh_token=RT_SECRET_8822&id_token=ID_SECRET_7733&client_secret=CS_SECRET_6644');
  for (const s of rawSecrets) {
    assert.equal(malformedOAuthUrl.includes(s), false, `redactUrl(catch fallback) must not leak ${s}`);
  }
  assert.equal(malformedOAuthUrl.includes('u:p@'), false);

  // 2. W6-SEC-02: normalizeSafeOAuthUrl / isSafeOAuthUrl + adapter + core boundary enforcement
  for (const badOAuthUrl of [
    'https://auth.example.com/oauth\r\nX-Injected: 1',
    'https://auth.example.com/oauth\t?a=1',
    'https://auth.example.com/oauth\0',
    'https://auth.example.com/oauth\u0085',
    'https://auth.example.com/oauth\u009b',
    'https://auth.example.com/oauth\u00a0',
    'https://auth.example.com/oauth\u2028',
    'https://auth.example.com/oauth\u2029',
    'https://auth.example.com/oauth\ufeff',
    ' https://auth.example.com/oauth',
    'https://auth.example.com/oauth ',
    'http://evil.example.com/oauth',
    'https://user:pass@auth.example.com/oauth',
    'javascript:alert(1)',
  ]) {
    assert.equal(normalizeSafeOAuthUrl(badOAuthUrl), null, `normalizeSafeOAuthUrl must reject ${JSON.stringify(badOAuthUrl)}`);
    assert.equal(isSafeOAuthUrl(badOAuthUrl), false, `isSafeOAuthUrl must reject ${JSON.stringify(badOAuthUrl)}`);
  }
  assert.equal(
    normalizeSafeOAuthUrl('https://Auth.Example.COM:443/oauth?client_id=abc'),
    'https://auth.example.com/oauth?client_id=abc'
  );
  assert.equal(
    normalizeSafeOAuthUrl('http://127.0.0.1:8080/callback'),
    'http://127.0.0.1:8080/callback'
  );

  // Adapter boundary: host-config-store rejects control/Unicode space URLs and returns canonical parsed.href
  let mockAuthUrl = 'https://auth.example.com/oauth\n--bad';
  const mockCtx = {
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: {
      scopes: [{ scopeId: 'antigravity:mcp-config', access: 'rw' }],
      read: async () => ({ status: 'missing' }),
      write: async () => ({ ok: true }),
      invokeAction: async () => ({ ok: true, serverName: 'veridger', mode: 'REDIRECT', authUrl: mockAuthUrl, opened: false }),
    },
  };
  const adapterOAuth = createHostBridgeOAuthPort(mockCtx);
  const adapterRejected = await adapterOAuth.startOAuthSignIn({ serverName: 'veridger' });
  assert.equal(adapterRejected.ok, false);
  assert.equal(adapterRejected.code, 'ERR_OAUTH_INVALID_URL');

  mockAuthUrl = 'https://Auth.Example.COM:443/login?scope=read';
  const adapterCanonical = await adapterOAuth.startOAuthSignIn({ serverName: 'veridger' });
  assert.equal(adapterCanonical.ok, true);
  assert.equal(adapterCanonical.authUrl, 'https://auth.example.com/login?scope=read');

  // Core boundary: McpManagerService.startServerOAuth enforces normalizeSafeOAuthUrl even against custom oauthPort
  const emptyRaw = '{"mcpServers":{}}\n';
  const emptySha = await sha256Hex(emptyRaw);
  const pluginRaw = JSON.stringify({
    mcpServers: {
      pStdio: { command: 'npx', args: ['-y', 'tool'], env: { PATH: '/opt/bin', SECRET_KEY: 's1' } },
    },
  });
  const legacyRaw = JSON.stringify({
    mcpServers: {
      lStdio: { command: 'node', args: ['legacy.js'], env: { PATH: '/usr/local/bin' } },
    },
  });
  let corePortAuthUrl = 'https://auth.example.com/oauth\u00a0';
  let corePortFailMsg = null;
  const svc = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({
        exists: true,
        rawText: emptyRaw,
        sha256: emptySha,
        displayPath: '~/.gemini/config/mcp_config.json',
      }),
      writeGlobalConfig: async () => ({ ok: true, sha256: 'next' }),
      readPluginConfigs: async () => [
        { pluginId: 'global:p1', pluginDir: 'p1', rawText: pluginRaw, displayPath: 'p1/mcp_config.json' },
      ],
      readLegacyConfig: async () => ({ exists: true, rawText: legacyRaw, displayPath: 'legacy/mcp_config.json' }),
    },
    oauthPort: {
      supportsOAuth: () => true,
      startOAuthSignIn: async () => {
        if (corePortFailMsg) {
          return { ok: false, code: 'ERR_OAUTH_START_FAILED', error: corePortFailMsg };
        }
        return { ok: true, serverName: 'veridger', mode: 'REDIRECT', authUrl: corePortAuthUrl, opened: false };
      },
      completeOAuthSignIn: async () => ({ ok: true }),
      disconnectOAuth: async () => ({ ok: true }),
    },
  });

  const coreRejected = await svc.startServerOAuth({ serverName: 'veridger' });
  assert.equal(coreRejected.ok, false);
  assert.equal(coreRejected.code, 'ERR_OAUTH_INVALID_URL');

  corePortAuthUrl = 'https://OAUTH.EXAMPLE.COM:443/authorize';
  const coreCanonical = await svc.startServerOAuth({ serverName: 'veridger' });
  assert.equal(coreCanonical.ok, true);
  assert.equal(coreCanonical.authUrl, 'https://oauth.example.com/authorize');

  corePortAuthUrl = null;
  const coreNullUrl = await svc.startServerOAuth({ serverName: 'veridger' });
  assert.equal(coreNullUrl.ok, true);
  assert.equal(coreNullUrl.authUrl, null);

  corePortFailMsg = 'token error https://idp.example/cb?access_token=AT_SECRET_9911&client_secret=CS_SECRET_6644';
  const coreRedactedErr = await svc.startServerOAuth({ serverName: 'veridger' });
  assert.equal(coreRedactedErr.ok, false);
  assert.equal(coreRedactedErr.errors.join(' ').includes('AT_SECRET_9911'), false);
  assert.equal(coreRedactedErr.errors.join(' ').includes('CS_SECRET_6644'), false);
  corePortFailMsg = null;

  // 3. W6-SEC-03: URL C1 controls/Unicode spaces & HTTP header C0/DEL/C1 controls & Stdio command/args controls
  for (const badUrl of [
    'https://example.com/mcp\u0080',
    'https://example.com/mcp\u0085',
    'https://example.com/mcp\u009f',
    'https://example.com/mcp\u00a0',
    'https://example.com/mcp\u2028',
    'https://example.com/mcp\u2029',
    'https://example.com/mcp\ufeff',
    'https://example.com/mcp\u3000',
  ]) {
    const res = validateServerSpec({ url: badUrl });
    assert.equal(res.ok, false, `URL with forbidden char ${JSON.stringify(badUrl)} must be rejected`);
  }
  for (const badHeaderVal of ['val\x1b[31mred', 'val\x07bell', 'val\x7fdel', 'val\u0085nel', 'val\u009bcsi', 'val\ttab']) {
    const res = validateServerSpec({
      url: 'https://example.com/mcp',
      headers: { 'X-Custom': badHeaderVal },
    });
    assert.equal(res.ok, false, `Header with control char ${JSON.stringify(badHeaderVal)} must be rejected`);
  }
  assert.equal(validateServerSpec({ command: 'node\x1b', args: [] }).ok, false);
  assert.equal(validateServerSpec({ command: 'node', args: ['a\u2028b'] }).ok, false);

  // 4. W6-SEC-04: upsertServer, clonePluginServer, and importLegacyServer include warnings in confirmationPreview
  const upsertConfirm = await svc.upsertServer({
    name: 'uStdio',
    spec: { command: 'npx', args: ['-y', 'pkg'], env: { PATH: '/custom/bin' } },
    expectedSha256: emptySha,
    confirmStdio: false,
  });
  assert.equal(upsertConfirm.ok, false);
  assert.equal(upsertConfirm.code, ERROR_CODES.CONFIRMATION_REQUIRED);
  assert.ok(upsertConfirm.confirmationPreview.warnings.some((w) => w.includes('PATH')));

  const cloneConfirm = await svc.clonePluginServer({
    pluginId: 'global:p1',
    serverName: 'pStdio',
    targetName: 'pStdio-copy',
    expectedSha256: emptySha,
    confirmStdio: false,
  });
  assert.equal(cloneConfirm.ok, false);
  assert.equal(cloneConfirm.code, ERROR_CODES.CONFIRMATION_REQUIRED);
  assert.ok(cloneConfirm.confirmationPreview.warnings.some((w) => w.includes('PATH')));

  const legacyConfirm = await svc.importLegacyServer({
    serverName: 'lStdio',
    expectedSha256: emptySha,
    confirmStdio: false,
  });
  assert.equal(legacyConfirm.ok, false);
  assert.equal(legacyConfirm.code, ERROR_CODES.CONFIRMATION_REQUIRED);
  assert.ok(legacyConfirm.confirmationPreview.warnings.some((w) => w.includes('PATH')));
});

test('NMCP-TC-062 (Wave 7 Security Audit I-0042/I-0044/I-0045 Regression Unit): redacts HTTP headers/JSON/escaped quotes/quoted bindings/user-only URLs/raw JWTs/percent-encoded nested URLs, sanitizes OAuth & restoreBackup/refresh error codes, blocks invisible & Bidi Unicode controls, and caps unauthenticated chunked-GET body size', async () => {
  // 1. F-I0042-01: Comprehensive secret-redactor coverage
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMTIzIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
  const leakedSecrets = [
    'HDR_TOK_111',
    'HDR_APIKEY_222',
    'HDR_COOKIE_333',
    'HDR_SETCOOKIE_444',
    'JSON_AUTH_555',
    'JSON_COOKIE_666',
    'JSON_SESS_777',
    'JSON_CODE_888',
    'ESC_HEAD_999',
    'ESC_TAIL_000',
    'Q_BIND_111',
    'Q_SINGLE_222',
    'USERONLY_PAT_333',
    'ENC_HASH_444',
    'NESTED_AT_555',
    'NESTED_USER_666',
    'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
  ];
  const complexMsg = [
    'Authorization: Token HDR_TOK_111',
    'X-API-Key: HDR_APIKEY_222',
    'Cookie: sid=HDR_COOKIE_333; other=abc',
    'Set-Cookie: sid=HDR_SETCOOKIE_444; Path=/; HttpOnly',
    '{"authorization":"JSON_AUTH_555","cookie":"JSON_COOKIE_666","session":"JSON_SESS_777","code":"JSON_CODE_888","access_token":"ESC_HEAD_999\\"ESC_TAIL_000","next":"https://app.example/cb?access_token=NESTED_AT_555"}',
    'access_token="Q_BIND_111" client_secret=\'Q_SINGLE_222\' code=ERR_OAUTH_START_FAILED',
    'https://USERONLY_PAT_333@git.example.com/repo.git',
    `raw jwt ${jwt}`,
    'https://idp.example/cb%23access_token%3DENC_HASH_444',
    'https://idp.example/login?next=https%3A%2F%2FNESTED_USER_666%40app.example%2Fcb%3Faccess_token%3DNESTED_AT_555',
  ].join('\n');

  const redactedMsg = redactErrorMessage(complexMsg);
  for (const s of leakedSecrets) {
    assert.equal(redactedMsg.includes(s), false, `redactErrorMessage must not leak ${s}`);
  }
  assert.ok(redactedMsg.includes('code=ERR_OAUTH_START_FAILED'), 'Safe ERR_* code constant must remain readable');

  // redactUrl: user-only credentials, percent-encoded hash, nested URL in non-sensitive query param
  const u1 = redactUrl('https://USERONLY_PAT_333@git.example.com/repo');
  assert.equal(u1.includes('USERONLY_PAT_333'), false);
  const u2 = redactUrl('https://idp.example/cb%23access_token%3DENC_HASH_444');
  assert.equal(u2.includes('ENC_HASH_444'), false);
  const u3 = redactUrl('https://idp.example/login?next=https%3A%2F%2Fapp.example%2Fcb%3Faccess_token%3DNESTED_AT_555');
  assert.equal(u3.includes('NESTED_AT_555'), false);
  const u4 = redactUrl('https://bad url/cb%23access_token%3DENC_HASH_444');
  assert.equal(u4.includes('ENC_HASH_444'), false);

  // 2. F-I0042-02 / I-0044: OAuth code field, restoreBackup, refreshHostMcpServers, and inspectRuntime redaction
  const secretErr = 'OAuth error https://idp.example/cb?access_token=SECRET_OAUTH_CODE_LEAK';
  const bridgeCtx = {
    env: { capabilities: { hasConfigBridge: true } },
    configBridge: {
      scopes: [{ scopeId: 'antigravity:mcp-config', access: 'rw' }],
      read: async () => ({ status: 'missing' }),
      write: async () => ({ ok: true }),
      refresh: async () => ({ ok: false, hostRefreshed: false, reason: secretErr }),
      invokeAction: async (_scope, action) => {
        if (action === 'get-states') {
          return {
            ok: true,
            servers: { s1: { status: 'ERROR', error: secretErr, toolCount: 0, hasAuthToken: false, needsAuth: true } },
          };
        }
        return { ok: false, reason: secretErr };
      },
    },
  };
  const oauthPort = createHostBridgeOAuthPort(bridgeCtx);
  const hostStore = createHostBridgeConfigStore(bridgeCtx);
  const rtInspector = createHostBridgeRuntimeInspector(bridgeCtx);

  const rtOut = await rtInspector.inspectRuntime();
  assert.equal(rtOut.servers.s1.error.includes('SECRET_OAUTH_CODE_LEAK'), false);

  const rawOAuthFail = await oauthPort.startOAuthSignIn({ serverName: 's1' });
  assert.equal(rawOAuthFail.ok, false);
  assert.equal(rawOAuthFail.code, 'ERR_OAUTH_START_FAILED');
  assert.equal(rawOAuthFail.error.includes('SECRET_OAUTH_CODE_LEAK'), false);

  const svcWithLeaks = new McpManagerService({
    configStore: {
      readGlobalConfig: async () => ({ exists: true, rawText: '{"mcpServers":{}}\n', sha256: 'abc', displayPath: 'p' }),
      writeGlobalConfig: async () => ({ ok: false, code: secretErr, error: secretErr }),
      restoreLastBackup: async () => ({ ok: false, code: secretErr, error: secretErr }),
      supportsHostRefresh: () => true,
      refreshGlobalConfig: () => hostStore.refreshGlobalConfig(),
    },
    oauthPort: {
      supportsOAuth: () => true,
      startOAuthSignIn: async () => ({ ok: false, code: secretErr, error: secretErr }),
      completeOAuthSignIn: async () => ({ ok: true }),
      disconnectOAuth: async () => ({ ok: true }),
    },
  });

  const svcOAuthRes = await svcWithLeaks.startServerOAuth({ serverName: 's1' });
  assert.equal(svcOAuthRes.ok, false);
  assert.equal(svcOAuthRes.code, 'ERR_OAUTH_START_FAILED');
  assert.equal(JSON.stringify(svcOAuthRes).includes('SECRET_OAUTH_CODE_LEAK'), false);

  const svcRestoreRes = await svcWithLeaks.restoreBackup({ expectedSha256: 'abc' });
  assert.equal(svcRestoreRes.ok, false);
  assert.equal(svcRestoreRes.code, ERROR_CODES.IO_ERROR);
  assert.equal(JSON.stringify(svcRestoreRes).includes('SECRET_OAUTH_CODE_LEAK'), false);

  const svcRefreshRes = await svcWithLeaks.refreshHostMcpServers();
  assert.equal(svcRefreshRes.ok, false);
  assert.equal(svcRefreshRes.code, 'ERR_HOST_REFRESH_REQUEST_FAILED');
  assert.equal(JSON.stringify(svcRefreshRes).includes('SECRET_OAUTH_CODE_LEAK'), false);

  // 3. F-I0042-03: Zero-width/invisible & Bidi control character rejection in URLs, OAuth URLs, headers, commands, args
  for (const ch of ['\u200b', '\u200c', '\u200d', '\u2060', '\u180e', '\u00ad', '\u202e', '\u2066', '\u200f', '\u061c']) {
    assert.equal(validateServerSpec({ url: `https://example.com/${ch}mcp` }).ok, false, `URL must reject ${JSON.stringify(ch)}`);
    assert.equal(normalizeSafeOAuthUrl(`https://auth.example.com/${ch}login`), null, `OAuth URL must reject ${JSON.stringify(ch)}`);
    assert.equal(
      validateServerSpec({ url: 'https://example.com/mcp', headers: { 'X-Test': `abc${ch}def` } }).ok,
      false,
      `Header must reject ${JSON.stringify(ch)}`
    );
  }
  assert.equal(validateServerSpec({ command: 'node\u202e', args: [] }).ok, false);
  assert.equal(validateServerSpec({ command: 'node', args: ['--flag\u202e'] }).ok, false);

  // 4. F-I0042-04 / I-0045: Unauthenticated chunked-GET streaming >1 MiB rejected with 413 cleanly without OOM
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-chunked-get-'));
  const srv = await startDesktopMcpServer({ homeDir: tmpHome, token: 'test-token-chunked-get', port: 0 });
  try {
    const http = await import('node:http');
    const port = srv.port;
    const statusCode = await new Promise((resolve, reject) => {
      let settled = false;
      const done = (val, isErr = false) => {
        if (settled) return;
        settled = true;
        if (isErr) reject(val);
        else resolve(val);
      };
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/app.js',
          method: 'GET',
          headers: { 'Transfer-Encoding': 'chunked', Connection: 'close' },
        },
        (res) => {
          res.resume();
          done(res.statusCode);
        }
      );
      req.on('error', (err) => {
        if (!settled) done(err, true);
      });
      const chunk = Buffer.alloc(64 * 1024, 'A');
      for (let i = 0; i < 17; i += 1) {
        req.write(chunk);
      }
      req.end();
    });
    assert.equal(statusCode, 413, `Oversized unauthenticated chunked GET must return 413, got: ${statusCode}`);

    // Small chunked GET /preload.js still responds 200 without attempting JSON.parse
    const smallStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/preload.js',
          method: 'GET',
          headers: { 'Transfer-Encoding': 'chunked', Connection: 'close' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        }
      );
      req.on('error', reject);
      req.write('not-json-body');
      req.end();
    });
    assert.equal(smallStatus, 200);

    // Verify authenticated oversized chunked POST /api/raw-json is also capped with 413
    const post413Status = await new Promise((resolve, reject) => {
      let settled = false;
      const done = (val, isErr = false) => {
        if (settled) return;
        settled = true;
        if (isErr) reject(val);
        else resolve(val);
      };
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/api/raw-json',
          method: 'POST',
          headers: {
            'x-sidecar-token': srv.token,
            'Content-Type': 'application/json',
            'Transfer-Encoding': 'chunked',
            Connection: 'close',
          },
        },
        (res) => {
          res.resume();
          done(res.statusCode);
        }
      );
      req.on('error', (err) => {
        if (!settled) done(err, true);
      });
      const chunk = Buffer.alloc(64 * 1024, 'B');
      for (let i = 0; i < 17; i += 1) {
        req.write(chunk);
      }
      req.end();
    });
    assert.equal(post413Status, 413, `Oversized authenticated chunked POST must return 413, got: ${post413Status}`);

    // Verify normal GET /app.js still works cleanly right after
    const okRes = await fetch(`http://127.0.0.1:${port}/app.js`, { headers: { connection: 'close' } });
    assert.equal(okRes.status, 200);
    await okRes.text();
  } finally {
    await srv.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('NMCP-TC-069 (Path Safety, JSON Parse Error Redaction & Nested Secret Redaction Regression): blocks remote file:// UNC shares, mixed-slash/device/reserved paths, V8 JSON SyntaxError secret excerpts, multi-level percent-encoded URLs, escaped JSON, and colon-delimited secret KV', async () => {
  // 1. Remote file:// UNC & unsafe local path blocking (paths.mjs + fs-config-store.mjs)
  assert.equal(workspaceUriToLocalPath(null), null);
  assert.equal(workspaceUriToLocalPath('file://attacker.example/share'), null);
  assert.equal(workspaceUriToLocalPath('file://localhost/share/proj'), null);
  assert.equal(workspaceUriToLocalPath('file://127.0.0.1/c$/share'), null);
  assert.equal(workspaceUriToLocalPath('file:////attacker.example/share'), null);
  assert.equal(workspaceUriToLocalPath('file:///\\attacker.example/share'), null);
  assert.equal(workspaceUriToLocalPath('https://example.com/ws'), null);
  assert.equal(workspaceUriToLocalPath('not-a-uri'), null);
  assert.equal(workspaceUriToLocalPath('file:///tmp/bad\u0000path'), null);
  assert.equal(workspaceUriToLocalPath('file:///tmp/a%00b'), null);
  assert.equal(isUnsafeLocalPath(null), true);

  for (const unsafe of [
    '',
    '\\\\attacker.example\\share\\mcp_config.json',
    '//attacker.example/share/mcp_config.json',
    '\\/attacker.example/share/mcp_config.json',
    '/\\attacker.example/share/mcp_config.json',
    '\\\\?\\C:\\temp\\mcp_config.json',
    '\\\\.\\pipe\\mcp_config.json',
    'C:relative\\mcp_config.json',
    'C:\\safe\\CON\\mcp_config.json',
    'C:\\safe\\CON \\child\\mcp_config.json',
    'C:\\safe\\NUL .txt',
    'C:\\safe\\foo ',
    'C:\\safe\\foo.',
    'C:\\safe\\COM0\\mcp_config.json',
    'C:\\safe\\LPT0 .log',
    'C:\\safe\\nul.json',
    'C:\\safe\\mcp_config.json:$DATA',
    '/tmp/safe/mcp_config.json:ads',
    'C:\\safe\\bad\npath\\mcp_config.json',
  ]) {
    assert.equal(isUnsafeLocalPath(unsafe), true, `Unsafe local path must be blocked: ${JSON.stringify(unsafe)}`);
  }

  const tmpHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc069-')));
  try {
    const validWsDir = path.join(tmpHome, 'valid-ws');
    fs.mkdirSync(validWsDir, { recursive: true });
    const paths = resolveAntigravityPaths({
      homeDir: tmpHome,
      workspaceUris: [
        'file://attacker.example/share',
        'file://localhost/evil',
        pathToFileURL(path.join(tmpHome, 'CON')).href,
        pathToFileURL(validWsDir).href,
      ],
    });
    assert.equal(paths.pluginRoots.length, 2, 'Only global + valid local workspace plugin root may be included');
    assert.equal(paths.pluginRoots.some((p) => p.includes('attacker.example')), false);
    assert.equal(resolveAntigravityPaths({ homeDir: tmpHome, workspaceUris: null }).pluginRoots.length, 1);
    assert.throws(() => resolveAntigravityPaths({ homeDir: '\\\\attacker.example\\share' }), /ERR_UNSAFE_HOME_DIR/);

    assert.throws(
      () => createFsConfigStore({ globalConfigPath: '\\\\attacker.example\\share\\mcp_config.json' }),
      (err) => err?.code === ERROR_CODES.WRITE_JAIL_VIOLATION
    );
    assert.throws(
      () => createFsConfigStore({ globalConfigPath: '\\/attacker.example/share/mcp_config.json' }),
      (err) => err?.code === ERROR_CODES.WRITE_JAIL_VIOLATION
    );

    const store = createFsConfigStore({
      globalConfigPath: paths.globalConfigPath,
      pluginRoots: [paths.pluginRoots[0], '\\\\attacker.example\\share\\plugins', '\\/evil/share/plugins'],
      legacyConfigPath: '\\\\attacker.example\\share\\legacy.json',
      backupDir: '\\\\attacker.example\\share\\backups',
    });
    const plugins = await store.readPluginConfigs({
      workspaceUris: ['file://attacker.example/share', 'file://localhost/share'],
    });
    assert.deepEqual(plugins, []);
    const legacy = await store.readLegacyConfig();
    assert.equal(legacy.exists, false);
    const badBackupRestore = await store.restoreLastBackup({ expectedSha256: null });
    assert.equal(badBackupRestore.ok, false);
    assert.equal(badBackupRestore.code, ERROR_CODES.WRITE_JAIL_VIOLATION);

    // Writing global config with an existing file must also reject unsafe UNC backupDir
    fs.mkdirSync(path.dirname(paths.globalConfigPath), { recursive: true });
    fs.writeFileSync(paths.globalConfigPath, '{"mcpServers":{}}\n', 'utf8');
    const curGlobal = await store.readGlobalConfig();
    const badBackupWrite = await store.writeGlobalConfig({
      rawText: '{"mcpServers":{"a":{"url":"https://a.example/mcp"}}}\n',
      expectedSha256: curGlobal.sha256,
    });
    assert.equal(badBackupWrite.ok, false);
    assert.equal(badBackupWrite.code, ERROR_CODES.WRITE_JAIL_VIOLATION);

    // Corrupt backup JSON error must not leak embedded secret excerpt
    const safeBackupDir = path.join(tmpHome, '.gemini', 'config', '.mcp-manager-backups');
    fs.mkdirSync(safeBackupDir, { recursive: true });
    fs.writeFileSync(
      path.join(safeBackupDir, 'mcp_config.last-good.json'),
      '{"api_key":"sk_live_BACKUP_LEAK_998877" broken',
      'utf8'
    );
    const backupStore = createFsConfigStore({
      globalConfigPath: paths.globalConfigPath,
      backupDir: safeBackupDir,
    });
    const corruptRestore = await backupStore.restoreLastBackup({ expectedSha256: null });
    assert.equal(corruptRestore.ok, false);
    assert.equal(corruptRestore.code, ERROR_CODES.MALFORMED_JSON);
    assert.equal(corruptRestore.error.includes('sk_live_BACKUP_LEAK_998877'), false);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }

  // 2. JSON.parse SyntaxError secret excerpt stripping & redaction (document-engine + input-parser)
  const brokenSecretJson = '{"mcpServers":{"s":{"headers":{"Authorization":"Bearer sk_live_BROKEN_991122"}}} BROKEN';
  const parsedDoc = await parseConfigDocument(brokenSecretJson, true);
  assert.equal(parsedDoc.ok, false);
  assert.equal(parsedDoc.code, ERROR_CODES.MALFORMED_JSON);
  assert.equal(parsedDoc.parseError.message.includes('sk_live_BROKEN_991122'), false);
  assert.equal(parsedDoc.parseError.message.includes('Bearer sk_live'), false);

  const pastedBroken = parseDeclarativeInput('{"token": "sk_live_PASTE_SECRET_554433" !!!');
  assert.equal(pastedBroken.ok, false);
  assert.equal(pastedBroken.sourceKind, 'invalid_json');
  assert.equal(pastedBroken.errors.join(' ').includes('sk_live_PASTE_SECRET_554433'), false);

  const syntheticV8Err = new SyntaxError('Unexpected token \'s\', "{"access_token":"sk_live_EXCERPT_7766"}" is not valid JSON');
  const sanitizedMsg = sanitizeJsonParseErrorMessage(syntheticV8Err);
  assert.equal(sanitizedMsg.includes('sk_live_EXCERPT_7766'), false);
  assert.equal(sanitizedMsg.includes('access_token'), false);

  // V8 truncated JSON error ("..."... is not valid JSON) & real JSON.parse truncation + linear-time 60KB guard
  let realV8TruncErr = null;
  try {
    JSON.parse('sk_live_1234567890_secret_xyz');
  } catch (e) {
    realV8TruncErr = e;
  }
  const redRealV8 = sanitizeJsonParseErrorMessage(realV8TruncErr);
  assert.equal(redRealV8.includes('sk_live_12'), false, `V8 truncated 10-char secret prefix leaked: ${redRealV8}`);
  const truncCases = [
    'Unexpected token \'s\', "sk_live_12"... is not valid JSON',
    'Unexpected token \'"\', "{\\"api_key\\":\\""... is not valid JSON',
    '"secret1234"... is not valid JSON',
    'Unexpected token x in JSON at position 0',
  ];
  for (const tc of truncCases) {
    const out = sanitizeJsonParseErrorMessage(new SyntaxError(tc));
    assert.equal(out.includes('sk_live_12'), false, `Truncated excerpt leaked in: ${out}`);
    assert.equal(out.includes('api_key'), false, `Truncated JSON key leaked in: ${out}`);
    assert.equal(out.includes('secret1234'), false, `Leading truncated excerpt leaked in: ${out}`);
  }
  const redosInput60k = `Unexpected token 'a', "${'"a'.repeat(30000)}`;
  const tJson0 = Date.now();
  const redosOut = sanitizeJsonParseErrorMessage(new SyntaxError(redosInput60k));
  const jsonElapsedMs = Date.now() - tJson0;
  assert.ok(jsonElapsedMs < 500, `sanitizeJsonParseErrorMessage must run in O(N) on 60KB input, took ${jsonElapsedMs}ms`);
  assert.ok(redosOut.length > 0);

  // 3. Single, double (%253F/%253D/%2526/%2540), and triple (%25253F/%25253D/%252526/%252540) percent-encoded nested URL secrets & credentials
  const doubleEncodedNested =
    'https://proxy.example/go?next=https%3A%2F%2Fauth.example%2Fcb%253Faccess_token%253DDoubleTok9988%2526code%253DDoubleCode7766%2526state%253Dok_state';
  const tripleEncodedNested =
    'redirect=https%25253A%25252F%25252Fauth.example%25252Fcb%25253Fclient_secret%25253DTripleSec4433%252526state%25253Dfine';
  const encodedCredsDouble =
    'upstream=https%253A%252F%252Falice%253AdoublePass99%2540api.example.com%252Fv1 ' +
    'userOnly=https%253A%252F%252FtokOnly88%2540api.example.com ' +
    'triple=https%25253A%25252F%25252Fbob%25253AtriplePass77%252540internal.example%25252Fapi';
  const redDoubleMsg = redactErrorMessage(doubleEncodedNested);
  assert.equal(redDoubleMsg.includes('DoubleTok9988'), false, `Double-encoded access_token leaked: ${redDoubleMsg}`);
  assert.equal(redDoubleMsg.includes('DoubleCode7766'), false, `Double-encoded code leaked: ${redDoubleMsg}`);
  assert.ok(redDoubleMsg.includes('ok_state'), `Non-secret state must remain intact: ${redDoubleMsg}`);

  const redDoubleUrl = redactUrl(doubleEncodedNested);
  assert.equal(redDoubleUrl.includes('DoubleTok9988'), false, `redactUrl leaked double-encoded token: ${redDoubleUrl}`);
  assert.equal(redDoubleUrl.includes('DoubleCode7766'), false, `redactUrl leaked double-encoded code: ${redDoubleUrl}`);

  const redTripleMsg = redactErrorMessage(tripleEncodedNested);
  assert.equal(redTripleMsg.includes('TripleSec4433'), false, `Triple-encoded client_secret leaked: ${redTripleMsg}`);
  assert.ok(redTripleMsg.includes('fine'), `Non-secret triple-encoded param must remain intact: ${redTripleMsg}`);

  const redEncodedCreds = redactErrorMessage(encodedCredsDouble);
  for (const leaked of ['alice', 'doublePass99', 'tokOnly88', 'bob', 'triplePass77']) {
    assert.equal(redEncodedCreds.includes(leaked), false, `Multi-encoded URL credential leaked ${leaked}: ${redEncodedCreds}`);
  }
  const redNestedCredUrl = redactUrl('https://proxy.example/?next=https%253A%252F%252Fu1%253Apass99%2540internal.local');
  assert.equal(redNestedCredUrl.includes('pass99'), false, `redactUrl leaked double-encoded embedded password: ${redNestedCredUrl}`);

  // 4. Escaped JSON (including nested escaped quotes), single-quoted KV, & colon-delimited KV redaction
  const escapedJsonErr =
    'upstream body: {\\"access_token\\":\\"sk_live_ESCAPED_112233\\",\\"client_secret\\":\\"ESC_SEC_4455\\",\\"status\\":\\"ok\\"} ' +
    'nestedEsc: {\\"token\\":\\"prefix\\\\\\"NESTED_ESC_SECRET_9911\\",\\"ok\\":\\"yes\\"} ' +
    'trailingBs: {\\"password\\":\\"endbs\\\\\\\\\\" , \\"keep\\":\\"visible\\"} ' +
    'plainEsc: {"secret":"pre\\"PLAIN_ESC_4455"} ' +
    'nested: {\\\\"refresh_token\\\\":\\\\"RT_DOUBLE_ESC_6677\\\\",\\\\"api_key\\\\":\\\\"a\\\\\\\\\\\\"DEEP_DBL_8811\\\\"} ' +
    "singleQuoted: {'api_key': 'SQ_SECRET_1122', 'status': 'ok'} \\'client_secret\\': \\'SQ_ESC_3344\\' 'password'='SQ_EQ_5566' 'token': SQ_BARE_7788 " +
    'log: access_token: COLON_TOK_8899, client_secret:COLON_SEC_0011 password: COLON_PASS_2233 ' +
    'safe: https://api.example.com/mcp code: ERR_TIMEOUT';
  const redEsc = redactErrorMessage(escapedJsonErr);
  for (const leaked of [
    'sk_live_ESCAPED_112233',
    'ESC_SEC_4455',
    'NESTED_ESC_SECRET_9911',
    'endbs',
    'PLAIN_ESC_4455',
    'RT_DOUBLE_ESC_6677',
    'DEEP_DBL_8811',
    'SQ_SECRET_1122',
    'SQ_ESC_3344',
    'SQ_EQ_5566',
    'SQ_BARE_7788',
    'COLON_TOK_8899',
    'COLON_SEC_0011',
    'COLON_PASS_2233',
  ]) {
    assert.equal(redEsc.includes(leaked), false, `redactErrorMessage must redact ${leaked}, got: ${redEsc}`);
  }
  assert.ok(redEsc.includes('\\"ok\\":\\"yes\\"'), `Adjacent non-secret field after nested escaped quote must remain intact: ${redEsc}`);
  assert.ok(redEsc.includes("'status': 'ok'"), `Non-secret single-quoted field must remain intact: ${redEsc}`);
  assert.ok(redEsc.includes('https://api.example.com/mcp'), `Safe HTTPS URL must remain intact: ${redEsc}`);
  assert.ok(redEsc.includes('code: ERR_TIMEOUT'), `Safe error constant must remain intact: ${redEsc}`);

  // Unterminated quoted secrets (newline-terminated, EOF-terminated) & non-quote backslash escapes inside secret values
  const edgeQuoted = redactErrorMessage(
    'token="UNCLOSED_NL_9911\nsafe=ok {\\"password\\":\\"dir\\\\SECRET_BS_2233\\"} broken=\\"UNCLOSED_BS_3344\\" api_key="UNCLOSED_EOF_4455'
  );
  for (const leaked of ['UNCLOSED_NL_9911', 'SECRET_BS_2233', 'UNCLOSED_EOF_4455']) {
    assert.equal(edgeQuoted.includes(leaked), false, `Unterminated or backslash-escaped secret leaked ${leaked}: ${edgeQuoted}`);
  }
  assert.ok(edgeQuoted.includes('safe=ok'), `Text after newline-terminated secret must remain intact: ${edgeQuoted}`);
  const outerClosedEsc = redactErrorMessage('{\\"token\\":\\"OUTER_CLOSE_5566\\\\" next=ok');
  assert.equal(outerClosedEsc.includes('OUTER_CLOSE_5566'), false, `Outer-closed escaped secret leaked: ${outerClosedEsc}`);

  // 5. Linear-time redaction guard against pathological scheme prefixes and trailing comma runs
  const longPathological = `${'a'.repeat(5000)} access_token=LINEAR_SECRET_9900${','.repeat(5000)}`;
  const t0 = Date.now();
  const redLinear = redactErrorMessage(longPathological);
  assert.ok(Date.now() - t0 < 2000, 'Redaction must finish in linear time on pathological inputs');
  assert.equal(redLinear.includes('LINEAR_SECRET_9900'), false);
  assert.ok(redLinear.includes('access_token=REDACTED'));

  // 6. Non-sensitive quoted fields containing :// or = must STILL redact nested quoted/escaped KV secrets
  const nestedQuotedCases = [
    { input: `{"message": "see https://example.com and 'api_key': 'MY_SECRET_123'"}`, secret: 'MY_SECRET_123' },
    { input: `{"error": "x=1, \\"api_key\\": \\"SUPER_SECRET_456\\""}`, secret: 'SUPER_SECRET_456' },
    { input: `{"detail": "https://a.test/cb?foo=1 token='SUPER_SECRET_789'"}`, secret: 'SUPER_SECRET_789' },
  ];
  for (const c of nestedQuotedCases) {
    const out = redactErrorMessage(c.input);
    assert.equal(out.includes(c.secret), false, `Nested quoted secret leaked (${c.secret}): ${out}`);
  }

  // 7. Mixed literal & percent-encoded URL params and mixed scheme/@ embedded credentials
  const mixedUrlCases = [
    { input: 'https://example.com/cb?token%3DMIX_SEC_1&safe=ok', secrets: ['MIX_SEC_1'], keep: 'safe=ok' },
    { input: 'https://example.com/cb%3Fcode=MIX_SEC_2', secrets: ['MIX_SEC_2'] },
    { input: 'https://example.com/cb?a=1%26api_key=MIX_SEC_3#secret%3DMIX_SEC_4', secrets: ['MIX_SEC_3', 'MIX_SEC_4'] },
    { input: 'https%3A%2F%2Falice%3AMIX_PASS_5@evil.com/path', secrets: ['alice', 'MIX_PASS_5'] },
    { input: 'https://alice%3AMIX_PASS_6%40evil.com/path', secrets: ['alice', 'MIX_PASS_6'] },
    { input: 'https://alice:pa%40ss_7@evil.com/path', secrets: ['alice', 'pa%40ss_7'] },
    { input: 'https://example.com/cb?token%3DMIX_SPACE%20SECRET_8', secrets: ['MIX_SPACE', 'SECRET_8'] },
  ];
  for (const c of mixedUrlCases) {
    const redU = redactUrl(c.input);
    for (const s of c.secrets) {
      assert.equal(redU.includes(s), false, `redactUrl leaked ${s} in: ${redU}`);
    }
    if (c.keep) assert.ok(redU.includes(c.keep), `redactUrl must keep ${c.keep} in: ${redU}`);
    if (!c.urlOnly) {
      const redM = redactErrorMessage(c.input);
      for (const s of c.secrets) {
        assert.equal(redM.includes(s), false, `redactErrorMessage leaked ${s} in: ${redM}`);
      }
      if (c.keep) assert.ok(redM.includes(c.keep), `redactErrorMessage must keep ${c.keep} in: ${redM}`);
    }
  }

  // 8. Safari/JSC, SpiderMonkey, and unbounded-length V8 JSON.parse SyntaxError secret excerpt stripping
  const longV8Secret = 'SUPER_LONG_SECRET_TOKEN_EXCEEDING_64_CHARACTERS_0123456789_ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const engineSyntaxCases = [
    { msg: `JSON Parse error: Unrecognized token 'SAFARI_SEC_991122334455'`, secret: 'SAFARI_SEC_991122334455' },
    { msg: `JSON Parse error: Unrecognized token SAFARI_BARE_887766`, secret: 'SAFARI_BARE_887766' },
    { msg: `JSON Parse error: Unexpected identifier "SAFARI_IDENT_5544332211"`, secret: 'SAFARI_IDENT_5544332211' },
    { msg: `JSON.parse: unexpected keyword 'SPIDER_KW_44332211' at line 1 column 1 of the JSON data`, secret: 'SPIDER_KW_44332211' },
    { msg: `Unexpected token '${longV8Secret}' in JSON at position 1`, secret: longV8Secret },
    { msg: `Unexpected token ${longV8Secret} in JSON at position 0`, secret: longV8Secret },
  ];
  for (const ec of engineSyntaxCases) {
    const out = sanitizeJsonParseErrorMessage(new SyntaxError(ec.msg));
    assert.equal(out.includes(ec.secret), false, `Engine SyntaxError leaked ${ec.secret}: ${out}`);
  }

  // 9. Percent-encoded URL parameter names (single/multi-level & nested URLs) and 3x-escaped JSON secrets
  const encodedKeyCases = [
    { input: 'https://api.test/v1?api%5Fkey=ENC_KEY_SEC_1&safe=ok', secret: 'ENC_KEY_SEC_1', keep: 'safe=ok' },
    { input: 'https://api.test/cb?auth%5Fcode=ENC_CODE_SEC_2', secret: 'ENC_CODE_SEC_2' },
    { input: 'https://api.test/cb?x=1&%63ode=ENC_C_SEC_3', secret: 'ENC_C_SEC_3', keep: 'x=1' },
    { input: 'https://proxy.test/?next=https%3A%2F%2Fapi.test%2F%3Fapi%255Fkey%3DENC_NEST_SEC_4', secret: 'ENC_NEST_SEC_4' },
    { input: 'https://api.test/?%2561pi%255fkey%253DENC_DBL_SEC_5&plain%5Fname=keep_me', secret: 'ENC_DBL_SEC_5', keep: 'keep_me' },
    { input: `https://api.test/?${'a'.repeat(122)}_token=ENC_128_SEC_6`, secret: 'ENC_128_SEC_6' },
    { input: `https://api.test/?${'a'.repeat(122)}_token%3DENC_128E_SEC_7`, secret: 'ENC_128E_SEC_7' },
  ];
  for (const c of encodedKeyCases) {
    const redM = redactErrorMessage(c.input);
    const redU = redactUrl(c.input);
    assert.equal(redM.includes(c.secret), false, `redactErrorMessage leaked percent-encoded param secret ${c.secret}: ${redM}`);
    assert.equal(redU.includes(c.secret), false, `redactUrl leaked percent-encoded param secret ${c.secret}: ${redU}`);
    if (c.keep) assert.ok(redM.includes(c.keep), `Non-sensitive param ${c.keep} must remain intact: ${redM}`);
  }
  // Boundary inputs for encoded URL param scanner (empty key, invalid escape, disallowed key byte, over-128 key, non-param '?')
  for (const boundaryInput of [
    'https://api.test/?=noop&%3Dnoop&bad%ZZ=1&sp%20key=1&foo/bar',
    `https://api.test/?${'a'.repeat(130)}=1&${'b'.repeat(128)}%5F=1`,
    'https://api.test/?trailingOnly',
  ]) {
    const res = redactErrorMessage(boundaryInput);
    assert.equal(typeof res, 'string');
    assert.ok(res.startsWith('https://api.test/'));
  }

  const tripleEscapedObj = JSON.stringify(
    JSON.stringify(
      JSON.stringify({
        api_key: 'TRIPLE_API_KEY_9911',
        token: 'part1"TRIPLE_INNER_QUOTE_8822',
        client_secret: 'TRIPLE_TRAILING_BS_7733\\',
        status: 'ok_triple',
      })
    )
  );
  const redTripleJson = redactErrorMessage(`wrapped=${tripleEscapedObj}`);
  for (const leaked of ['TRIPLE_API_KEY_9911', 'TRIPLE_INNER_QUOTE_8822', 'TRIPLE_TRAILING_BS_7733']) {
    assert.equal(redTripleJson.includes(leaked), false, `Triple-escaped JSON leaked ${leaked}: ${redTripleJson}`);
  }
  assert.ok(redTripleJson.includes('ok_triple'), `Non-secret field in triple-escaped JSON must remain intact: ${redTripleJson}`);
  const malformedTriple = redactErrorMessage('{\\\\\\"token\\\\\\":\\\\\\"MALFORMED_TRIPLE_6644\\" next=ok');
  assert.equal(malformedTriple.includes('MALFORMED_TRIPLE_6644'), false, `Malformed triple-escaped token leaked: ${malformedTriple}`);

  // 9b. Quoted Authorization credentials (Bearer/Token/Basic), Digest multi-param headers, and bracketed nested query params
  const authHeaderCases = [
    { input: 'Authorization: Bearer "MY_SECRET_TOKEN_1"', secrets: ['MY_SECRET_TOKEN_1'], expectContains: 'Authorization: Bearer REDACTED' },
    { input: 'Authorization: Token "MY_SECRET_TOKEN_2"', secrets: ['MY_SECRET_TOKEN_2'], expectContains: 'Authorization: Token REDACTED' },
    { input: 'Proxy-Authorization: Basic "dXNlcjpwYXNz"', secrets: ['dXNlcjpwYXNz'], expectContains: 'Proxy-Authorization: Basic REDACTED' },
    {
      input: 'Authorization: Digest username="alice", realm="api", nonce="n1", response="MY_DIGEST_RESP_4"; status=401',
      secrets: ['alice', 'MY_DIGEST_RESP_4'],
      expectContains: 'Authorization: Digest REDACTED; status=401',
    },
    { input: "Bearer 'STANDALONE_Q_1' Basic \"dXNlcjpwYXNz\"", secrets: ['STANDALONE_Q_1', 'dXNlcjpwYXNz'] },
    { input: 'Authorization: raw_only_secret\nHost: api.example.com', secrets: ['raw_only_secret'], expectContains: 'Host: api.example.com' },
    { input: 'Authorization: Bearer tok_bare, status=401', secrets: ['tok_bare'], expectContains: 'status=401' },
    { input: 'Authorization: Token "UNCLOSED_Q_5\nsafe=ok', secrets: ['UNCLOSED_Q_5'], expectContains: 'safe=ok' },
    { input: 'Authorization: Digest username="alice", invalid_tail', secrets: ['alice'], expectContains: 'invalid_tail' },
    { input: 'Authorization: ', secrets: [] },
    { input: 'Authorization: Digest key=', secrets: [] },
  ];
  for (const c of authHeaderCases) {
    const out = redactErrorMessage(c.input);
    for (const s of c.secrets) {
      assert.equal(out.includes(s), false, `Authorization header leaked ${s}: ${out}`);
    }
    if (c.expectContains) {
      assert.ok(out.includes(c.expectContains), `Expected "${c.expectContains}" in: ${out}`);
    }
  }
  const longDigest = `Authorization: Digest ${Array.from({ length: 400 }, (_, i) => `k${i}="v${i}"`).join(', ')}, response="DIGEST_END_99"`;
  const tDigest = Date.now();
  const redDigest = redactErrorMessage(longDigest);
  assert.ok(Date.now() - tDigest < 1000, 'Digest multi-param redaction must run in linear time');
  assert.equal(redDigest.includes('DIGEST_END_99'), false);

  const bracketParamCases = [
    { input: 'https://api.test/v1?auth[token]=BRACKET_SEC_1&filter[page]=2', secret: 'BRACKET_SEC_1', keep: 'filter[page]=2' },
    { input: 'https://api.test/v1?params[api_key]=BRACKET_SEC_2', secret: 'BRACKET_SEC_2' },
    { input: 'https://api.test/v1?params%5Bapi%5Fkey%5D=BRACKET_SEC_3&params%5Bsort%5D=asc', secret: 'BRACKET_SEC_3', keep: 'asc' },
    { input: 'https://proxy.test/?next=https%3A%2F%2Fapi.test%2F%3Fparams%255Bapi%255Fkey%255D%3DBRACKET_SEC_4', secret: 'BRACKET_SEC_4' },
  ];
  for (const c of bracketParamCases) {
    const redM = redactErrorMessage(c.input);
    const redU = redactUrl(c.input);
    assert.equal(redM.includes(c.secret), false, `redactErrorMessage leaked bracket param ${c.secret}: ${redM}`);
    assert.equal(redU.includes(c.secret), false, `redactUrl leaked bracket param ${c.secret}: ${redU}`);
    if (c.keep) assert.ok(redM.includes(c.keep), `Non-sensitive bracket param ${c.keep} must remain intact: ${redM}`);
  }

  // 9c. RFC 7235 BWS Digest, long auth schemes, JSON-escaped quoted Authorization credentials,
  //     Authorization KV (=, :, quoted keys), and non-URL/quoted bracketed nested sensitive keys
  const extendedAuthCases = [
    // RFC 7235 BWS (spaces around '=') in Digest headers (both quoted & unquoted) + long auth schemes
    {
      input: 'Authorization: Digest username = "alice", response = "BWS_DIGEST_RESP_1"; status=401',
      secrets: ['alice', 'BWS_DIGEST_RESP_1'],
      expectContains: 'Authorization: Digest REDACTED; status=401',
    },
    {
      input: 'Proxy-Authorization: Digest username = bob , realm = "corp", response = BWS_DIGEST_BARE_2',
      secrets: ['bob', 'BWS_DIGEST_BARE_2'],
      expectContains: 'Proxy-Authorization: Digest REDACTED',
    },
    {
      input: 'Authorization: VeryLongCustomAuthScheme123456 LONG_SCHEME_SECRET_3',
      secrets: ['LONG_SCHEME_SECRET_3'],
      expectContains: 'Authorization: VeryLongCustomAuthScheme123456 REDACTED',
    },
    {
      input: 'Authorization: AWS4-HMAC-SHA256 Credential=AKIA_FAKE_KEY_1/20261206/us-east-1/s3/aws4_request, Signature=AWS_SIG_SECRET_4',
      secrets: ['AKIA_FAKE_KEY_1', 'AWS_SIG_SECRET_4'],
      expectContains: 'Authorization: AWS4-HMAC-SHA256 REDACTED',
    },
    // JSON-escaped (1x \", 2x \\\", 3x \\\\\\") Authorization credentials across Bearer/Basic/Token/Digest
    {
      input: '{"msg":"Authorization: Bearer \\"ESC_BEARER_SECRET_7\\""}',
      secrets: ['ESC_BEARER_SECRET_7'],
      expectContains: '{"msg":"Authorization: Bearer REDACTED"}',
    },
    {
      input: '{"msg":"Proxy-Authorization: Basic \\"dXNlcjpwYXNzX2VzYw==\\""}',
      secrets: ['dXNlcjpwYXNzX2VzYw=='],
      expectContains: '{"msg":"Proxy-Authorization: Basic REDACTED"}',
    },
    {
      input: '{"msg":"Authorization: Token \\"ESC_TOKEN_SECRET_8\\""}',
      secrets: ['ESC_TOKEN_SECRET_8'],
      expectContains: '{"msg":"Authorization: Token REDACTED"}',
    },
    {
      input: '{"msg":"Authorization: Digest username=\\"alice\\", response=\\"ESC_DIGEST_RESP_9\\""}',
      secrets: ['alice', 'ESC_DIGEST_RESP_9'],
      expectContains: '{"msg":"Authorization: Digest REDACTED"}',
    },
    {
      input: '{"msg":"Authorization: Digest username = \\"alice\\", response = \\"ESC_BWS_DIGEST_10\\""}',
      secrets: ['alice', 'ESC_BWS_DIGEST_10'],
      expectContains: '{"msg":"Authorization: Digest REDACTED"}',
    },
    {
      input: JSON.stringify(JSON.stringify({ msg: 'Authorization: Bearer "DBL_ESC_BEARER_11"' })),
      secrets: ['DBL_ESC_BEARER_11'],
      expectContains: 'Authorization: Bearer REDACTED',
    },
    {
      input: JSON.stringify(JSON.stringify({ msg: 'Authorization: Digest username="alice", response="DBL_ESC_DIGEST_12"' })),
      secrets: ['alice', 'DBL_ESC_DIGEST_12'],
      expectContains: 'Authorization: Digest REDACTED',
    },
    {
      input: JSON.stringify(JSON.stringify(JSON.stringify('Authorization: Token "TRIPLE_ESC_TOK_13"'))),
      secrets: ['TRIPLE_ESC_TOK_13'],
      expectContains: 'Authorization: Token REDACTED',
    },
    {
      input: '{"msg":"Bearer \\"STANDALONE_ESC_B_14\\" Basic \\"c3RhbmRhbG9uZV9lc2M=\\""}',
      secrets: ['STANDALONE_ESC_B_14', 'c3RhbmRhbG9uZV9lc2M='],
      expectContains: 'Bearer REDACTED Basic REDACTED',
    },
    // KV format Authorization=<scheme> <token> / Digest / Custom schemes & quoted keys
    {
      input: 'Authorization=Token KV_TOK_SECRET_22',
      secrets: ['KV_TOK_SECRET_22'],
      expectContains: 'Authorization=Token REDACTED',
    },
    {
      input: 'Proxy-Authorization=Negotiate KV_NEG_SECRET_23&safe=ok',
      secrets: ['KV_NEG_SECRET_23'],
      expectContains: 'Proxy-Authorization=Negotiate REDACTED&safe=ok',
    },
    {
      input: 'Authorization=Digest username="alice", response="KV_DIGEST_SECRET_24"; status=401',
      secrets: ['alice', 'KV_DIGEST_SECRET_24'],
      expectContains: 'Authorization=Digest REDACTED; status=401',
    },
    {
      input: 'Authorization=CustomAuthScheme KV_CUSTOM_SECRET_25 status=401',
      secrets: ['KV_CUSTOM_SECRET_25'],
      expectContains: 'Authorization=CustomAuthScheme REDACTED status=401',
    },
    {
      input: '{"Authorization": "Token JSON_QUOTED_TOK_26", "Proxy-Authorization": "Digest username=\\"alice\\", response=\\"JSON_QUOTED_DIGEST_27\\""}',
      secrets: ['JSON_QUOTED_TOK_26', 'alice', 'JSON_QUOTED_DIGEST_27'],
      expectContains: '"Authorization": "Token REDACTED"',
    },
    {
      input: '{"Authorization": "Token JSON_QUOTED_TOK_26", "Proxy-Authorization": "Digest username=\\"alice\\", response=\\"JSON_QUOTED_DIGEST_27\\""}',
      secrets: ['JSON_QUOTED_TOK_26', 'alice', 'JSON_QUOTED_DIGEST_27'],
      expectContains: '"Proxy-Authorization": "Digest REDACTED"',
    },
    {
      input: '"Authorization": Token QKEY_BARE_TOK_28',
      secrets: ['QKEY_BARE_TOK_28'],
      expectContains: '"Authorization": Token REDACTED',
    },
    {
      input: 'headers[Authorization]=Token BRACKET_AUTH_TOK_29',
      secrets: ['BRACKET_AUTH_TOK_29'],
      expectContains: 'headers[Authorization]=Token REDACTED',
    },
    {
      input: 'Authorization: Digest foo=, response="AFTER_EMPTY_PARAM_30"',
      secrets: ['AFTER_EMPTY_PARAM_30'],
      expectContains: 'Authorization: Digest REDACTED',
    },
    {
      input: 'Authorization: username = "alice", response = "SCHEMELESS_BWS_31"',
      secrets: ['alice', 'SCHEMELESS_BWS_31'],
      expectContains: 'Authorization: REDACTED',
    },
    {
      input: 'Authorization: Token <empty>',
      secrets: [],
      expectContains: 'Authorization: REDACTED <empty>',
    },
  ];
  for (const c of extendedAuthCases) {
    const out = redactErrorMessage(c.input);
    for (const s of c.secrets) {
      assert.equal(out.includes(s), false, `Extended auth redaction leaked ${s}: ${out}`);
    }
    if (c.expectContains) {
      assert.ok(out.includes(c.expectContains), `Expected "${c.expectContains}" in: ${out}`);
    }
  }

  // Non-URL & quoted bracketed nested sensitive keys (BARE_KV_RE & QUOTED_KV_PREFIX_RE)
  const nestedBracketKvCases = [
    { input: 'body auth[token]=NONURL_SEC_5&x=1', secret: 'NONURL_SEC_5', keep: 'x=1' },
    { input: 'form client[secret]=NONURL_SEC_8', secret: 'NONURL_SEC_8' },
    { input: 'GET https://h/x;auth[token]=NONURL_SEC_9', secret: 'NONURL_SEC_9' },
    { input: 'auth[token]: NONURL_SEC_12', secret: 'NONURL_SEC_12' },
    { input: 'data[0][password]=NONURL_PW_13 a[b][code]=NONURL_CODE_14', secret: 'NONURL_PW_13' },
    { input: 'data[0][password]=NONURL_PW_13 a[b][code]=NONURL_CODE_14', secret: 'NONURL_CODE_14' },
    { input: 'body auth%5Btoken%5D=NONURL_ENC_15&filter[page]=2', secret: 'NONURL_ENC_15', keep: 'filter[page]=2' },
    { input: '"auth[token]": "QUOTED_BRACKET_SEC_11", "filter[page]": "2"', secret: 'QUOTED_BRACKET_SEC_11', keep: '"filter[page]": "2"' },
    { input: '{\\"auth[token]\\": \\"ESC_BRACKET_SEC_16\\", \\"filter[page]\\": \\"2\\"}', secret: 'ESC_BRACKET_SEC_16', keep: '\\"filter[page]\\": \\"2\\"' },
    { input: '"data[0][password]": "QUOTED_DEEP_PW_17", "a[b][code]": "QUOTED_DEEP_CODE_18"', secret: 'QUOTED_DEEP_PW_17' },
    { input: '"data[0][password]": "QUOTED_DEEP_PW_17", "a[b][code]": "QUOTED_DEEP_CODE_18"', secret: 'QUOTED_DEEP_CODE_18' },
    { input: '"auth[token]": QUOTED_KEY_BARE_VAL_19', secret: 'QUOTED_KEY_BARE_VAL_19' },
    { input: '{\\"auth[token]\\": ESC_KEY_BARE_VAL_20}', secret: 'ESC_KEY_BARE_VAL_20' },
    { input: 'auth[code][]=PHP_ARR_CODE_SEC_21', secret: 'PHP_ARR_CODE_SEC_21' },
  ];
  for (const c of nestedBracketKvCases) {
    const out = redactErrorMessage(c.input);
    assert.equal(out.includes(c.secret), false, `Nested bracket KV leaked ${c.secret}: ${out}`);
    if (c.keep) assert.ok(out.includes(c.keep), `Non-sensitive bracket KV ${c.keep} must remain intact: ${out}`);
  }
  const nonSensitiveNested = redactErrorMessage('filter[page]=2 filter[sort]: asc error[code]=ERR_TIMEOUT "filter[page]": "2"');
  assert.equal(nonSensitiveNested, 'filter[page]=2 filter[sort]: asc error[code]=ERR_TIMEOUT "filter[page]": "2"');

  // Linear-time stress check on RFC 7235 BWS & escaped quotes & bracket keys
  const bwsStress = `Authorization: Digest ${Array.from({ length: 300 }, (_, i) => `k${i} = \\"v${i}\\"`).join(', ')}, response = \\"BWS_STRESS_END\\"`;
  const tBws = Date.now();
  const redBwsStress = redactErrorMessage(bwsStress);
  assert.ok(Date.now() - tBws < 1000, 'Escaped BWS Digest redaction must run in linear time');
  assert.equal(redBwsStress.includes('BWS_STRESS_END'), false);

  // 9d. Multi-field quote-boundary isolation, numeric/quoted/spaced bracket segments,
  //     delimiter-containing scheme/bare tokens (|, :, \), and semicolon/plus O(N) URL parameter redaction
  const multiFieldAndDelimiterCases = [
    // Multi-field JSON & log quote-boundary isolation (0x..3x escaped, single & double quotes, nested JSON)
    {
      input: '{"error": "missing token:", "secret": "SEC_VAL_A1"}',
      secrets: ['SEC_VAL_A1'],
      expectContains: '"error": "missing token:", "secret": "REDACTED"',
    },
    {
      input: '{"url": "https://a.com?token=", "secret": "SEC_DESYNC_URL"}',
      secrets: ['SEC_DESYNC_URL'],
      expectContains: '"secret": "REDACTED"',
    },
    {
      input: '{"err": "missing token:", "Authorization": "Token \\"SEC_94_2\\""}',
      secrets: ['SEC_94_2'],
      expectContains: '"Authorization": "Token REDACTED"',
    },
    {
      input: '{"error": "bad password:", "auth[token]": "SEC_VAL_A3"}',
      secrets: ['SEC_VAL_A3'],
      expectContains: '"auth[token]": "REDACTED"',
    },
    {
      input: "{'error': 'missing token=', 'Authorization': 'Token \"SEC_SQ_A4\"', 'auth[token]': 'SEC_SQ_A5'}",
      secrets: ['SEC_SQ_A4', 'SEC_SQ_A5'],
      expectContains: "'Authorization': 'Token REDACTED'",
    },
    {
      input: '{"err": "missing Authorization:", "Authorization": "Digest username=\\"alice\\", response=\\"SEC_AUTH_DESYNC_A6\\""}',
      secrets: ['alice', 'SEC_AUTH_DESYNC_A6'],
      expectContains: '"Authorization": "Digest REDACTED"',
    },
    {
      input: '{"err": "missing Authorization:", "Authorization": Token SEC_BARE_DESYNC_A7}',
      secrets: ['SEC_BARE_DESYNC_A7'],
      expectContains: '"Authorization": Token REDACTED',
    },
    {
      input: 'err="missing token:" secret="SEC_LOG_UNQUOTED_A8"',
      secrets: ['SEC_LOG_UNQUOTED_A8'],
      expectContains: 'err="missing token:" secret="REDACTED"',
    },
    {
      input: JSON.stringify({ err: 'missing token:', Authorization: 'Token "SEC_1X_A9"', 'auth[token]': 'SEC_1X_A10' }),
      secrets: ['SEC_1X_A9', 'SEC_1X_A10'],
    },
    {
      input: JSON.stringify(JSON.stringify({ err: 'missing token:', Authorization: 'Token "SEC_2X_A11"', secret: 'SEC_2X_A12' })),
      secrets: ['SEC_2X_A11', 'SEC_2X_A12'],
    },
    {
      input: JSON.stringify(JSON.stringify(JSON.stringify({ err: 'missing token:', secret: 'SEC_3X_A13' }))),
      secrets: ['SEC_3X_A13'],
    },
    {
      input: JSON.stringify({ outer: JSON.stringify({ err: 'missing token:', secret: 'SEC_INNER_A14' }), api_key: 'SEC_OUTER_A15' }),
      secrets: ['SEC_INNER_A14', 'SEC_OUTER_A15'],
    },
    // Numeric array indices ([0], [][12][], ['0'], %5B0%5D) & quoted/spaced bracket segments
    {
      input: 'a[b][code][0]=SEC_CODE_IDX_1 "a[b][code][0]": "SEC_CODE_IDX_2" a[b][code][][12][]=SEC_CODE_IDX_3 a[b][code][\'0\']=SEC_CODE_IDX_4',
      secrets: ['SEC_CODE_IDX_1', 'SEC_CODE_IDX_2', 'SEC_CODE_IDX_3', 'SEC_CODE_IDX_4'],
      expectContains: '"a[b][code][0]": "REDACTED"',
    },
    {
      input: 'headers[Authorization][0]=Token SEC_VAL_B4',
      secrets: ['SEC_VAL_B4'],
      expectContains: 'headers[Authorization][0]=Token REDACTED',
    },
    {
      input: 'headers[Authorization][0]: Digest username="alice", response="SEC_VAL_B5"',
      secrets: ['alice', 'SEC_VAL_B5'],
      expectContains: 'headers[Authorization][0]: Digest REDACTED',
    },
    {
      input: '"headers[Authorization][0]": "Token SEC_AUTH_Q2"',
      secrets: ['SEC_AUTH_Q2'],
      expectContains: '"headers[Authorization][0]": "Token REDACTED"',
    },
    {
      input: '"auth[\'token\']": "SEC_VAL_E3", "auth[access token]": "SEC_VAL_E2", \'auth["api key"][0]\': \'SEC_VAL_E4\'',
      secrets: ['SEC_VAL_E3', 'SEC_VAL_E2', 'SEC_VAL_E4'],
      expectContains: '"auth[access token]": "REDACTED"',
    },
    // Bearer/Basic | and : internal delimiters, percent-encoded Authorization keys, and bare backslash values
    {
      input: '"headers[Authorization]": Bearer 1|SEC_VAL_B1',
      secrets: ['SEC_VAL_B1'],
      expectContains: '"headers[Authorization]": Bearer REDACTED',
    },
    {
      input: '"headers[Authorization]": Basic admin:SEC_VAL_B2',
      secrets: ['admin', 'SEC_VAL_B2'],
      expectContains: '"headers[Authorization]": Basic REDACTED',
    },
    {
      input: 'headers%5BAuthorization%5D: Bearer 1|SEC_VAL_B3',
      secrets: ['SEC_VAL_B3'],
      expectContains: 'headers%5BAuthorization%5D: Bearer REDACTED',
    },
    {
      input: 'upstream rejected Bearer 1|SEC_VAL_B6 and Basic admin:SEC_VAL_B7',
      secrets: ['SEC_VAL_B6', 'admin', 'SEC_VAL_B7'],
      expectContains: 'Bearer REDACTED and Basic REDACTED',
    },
    {
      input: 'password=SEC_\\VAL_E1&safe=1 {"msg":"password=SEC_\\VAL_E1_ESC\\""} Bearer SEC_\\BEARER_BS_2 Authorization: Token SEC_\\AUTH_BS_3 %61pi_key=SEC_PCT_KEY_1',
      secrets: ['SEC_', 'VAL_E1', 'VAL_E1_ESC', 'BEARER_BS_2', 'AUTH_BS_3', 'SEC_PCT_KEY_1'],
      expectContains: 'password=REDACTED&safe=1',
    },
  ];
  for (const c of multiFieldAndDelimiterCases) {
    const out = redactErrorMessage(c.input);
    for (const s of c.secrets) {
      assert.equal(out.includes(s), false, `Redaction leaked ${s} in: ${out}`);
    }
    if (c.expectContains) {
      assert.ok(out.includes(c.expectContains), `Expected "${c.expectContains}" in: ${out}`);
    }
  }
  const preservedIndexedNonSensitive = redactErrorMessage(
    'items[0]=ok error[code][0]=ERR_TIMEOUT filter[page][0]=2 "items[0]": "ok"'
  );
  assert.equal(
    preservedIndexedNonSensitive,
    'items[0]=ok error[code][0]=ERR_TIMEOUT filter[page][0]=2 "items[0]": "ok"'
  );

  // Semicolon (; / %3B / %253B) query & matrix params and plus (+ / %2B) keys across redactUrl & redactErrorMessage
  const semicolonAndPlusUrlCases = [
    { input: 'https://api.example.com/mcp?foo=1;access_token=SEC_VAL_D1', secrets: ['SEC_VAL_D1'], keep: 'foo=1' },
    { input: 'https://h/x;auth[token]=SEC_MATRIX_2', secrets: ['SEC_MATRIX_2'] },
    { input: 'https://api.example.com/mcp?foo=1%3Baccess_token%3DSEC_VAL_D3', secrets: ['SEC_VAL_D3'], keep: 'foo=1' },
    {
      input: 'https://api.example.com/mcp?next=https%3A%2F%2Fa.test%2Fcb%253Bclient_secret%253DSEC_VAL_D4%253Bstate%253Dok',
      secrets: ['SEC_VAL_D4'],
      keep: 'ok',
    },
    { input: 'https://api.example.com/callback?api+key=SEC_VAL_D10&safe+name=keep_plus', secrets: ['SEC_VAL_D10'], keep: 'keep_plus' },
    { input: 'https://api.example.com/callback?api%2Bkey=SEC_VAL_D11&a[b][code][0]=SEC_VAL_D12&??token=SEC_VAL_D13', secrets: ['SEC_VAL_D11', 'SEC_VAL_D12', 'SEC_VAL_D13'] },
    { input: 'https://api.example.com/callback?auth[%27token%27][0]=SEC_VAL_D14&auth[access%20token]=SEC_VAL_D15', secrets: ['SEC_VAL_D14', 'SEC_VAL_D15'] },
  ];
  for (const c of semicolonAndPlusUrlCases) {
    const redM = redactErrorMessage(c.input);
    const redU = redactUrl(c.input);
    for (const s of c.secrets) {
      assert.equal(redM.includes(s), false, `redactErrorMessage leaked ${s} in: ${redM}`);
      assert.equal(redU.includes(s), false, `redactUrl leaked ${s} in: ${redU}`);
    }
    if (c.keep) {
      assert.ok(redM.includes(c.keep), `redactErrorMessage must preserve ${c.keep} in: ${redM}`);
      assert.ok(redU.includes(c.keep), `redactUrl must preserve ${c.keep} in: ${redU}`);
    }
  }

  // Single-pass structural scanner regression suite: quote-boundary isolation, non-word & escaped-ws boundaries,
  // Auth/API-Key scheme & continuation delimiters, arbitrary backslash quotes, nested URL/RFC3986 userinfo, and namespace/bracket keys
  const structuralScannerCases = [
    // Quote-boundary isolation for arrays, prose, nested inner Bearer/Basic/KV
    {
      input: '["Bearer SEC_A1", "next_safe"]',
      secrets: ['SEC_A1'],
      expectContains: '["Bearer REDACTED", "next_safe"]',
    },
    {
      input: '["Basic dXNlcjpwYXNz", "safe_item"]',
      secrets: ['dXNlcjpwYXNz'],
      expectContains: '["Basic REDACTED", "safe_item"]',
    },
    {
      input: '["Authorization: Bearer SEC_A3", "keep_ok"]',
      secrets: ['SEC_A3'],
      expectContains: '["Authorization: Bearer REDACTED", "keep_ok"]',
    },
    {
      input: '{"msg":"token: SEC_A4","ok":true}',
      secrets: ['SEC_A4'],
      expectContains: '"ok":true',
    },
    {
      input: '{"a": "prefix Bearer SEC_B1", "b": "keep_b1"}',
      secrets: ['SEC_B1'],
      expectContains: '{"a": "prefix Bearer REDACTED", "b": "keep_b1"}',
    },
    {
      input: '{"a": "prefix Basic dXNlcjpwYXNz", "b": "keep_b2"}',
      secrets: ['dXNlcjpwYXNz'],
      expectContains: '{"a": "prefix Basic REDACTED", "b": "keep_b2"}',
    },
    {
      input: '{"a": "use token=SEC_B3 and Bearer SEC_B4", "b": "keep_b3"}',
      secrets: ['SEC_B3', 'SEC_B4'],
      expectContains: '"b": "keep_b3"',
    },
    {
      input: "don't expose Bearer SEC_APOS_1 or token=SEC_APOS_2",
      secrets: ['SEC_APOS_1', 'SEC_APOS_2'],
      expectContains: "don't expose Bearer REDACTED or token=REDACTED",
    },
    {
      input: 'missing " before {"token": "SEC_UNCLOSED_1"}',
      secrets: ['SEC_UNCLOSED_1'],
      expectContains: '"token": "REDACTED"',
    },
    // Non-word delimiters and JSON escaped whitespace (\n, \r\n, \t across nesting depths)
    {
      input: 'pipe|token=SEC_NW1 colon:api_key=SEC_NW2 slash/secret=SEC_NW3 <password=SEC_NW4> $Bearer SEC_NW5',
      secrets: ['SEC_NW1', 'SEC_NW2', 'SEC_NW3', 'SEC_NW4', 'SEC_NW5'],
      expectContains: 'pipe|token=REDACTED colon:api_key=REDACTED slash/secret=REDACTED <password=REDACTED> $Bearer REDACTED',
    },
    {
      input: JSON.stringify({ msg: 'HTTP 401\r\nAuthorization: Token SEC_CRLF_1\ntoken=SEC_LF_2\tapi_key=SEC_TAB_3' }),
      secrets: ['SEC_CRLF_1', 'SEC_LF_2', 'SEC_TAB_3'],
    },
    {
      input: JSON.stringify(JSON.stringify({ msg: 'err\nAuthorization: Bearer SEC_DBL_NL_1\ncode=SEC_DBL_NL_2' })),
      secrets: ['SEC_DBL_NL_1', 'SEC_DBL_NL_2'],
    },
    {
      input: '{"a":"err \\nAuthorization: Token SEC_R2_8","b":"err \\ncode=SEC_R2_9"}',
      secrets: ['SEC_R2_8', 'SEC_R2_9'],
    },
    {
      input: 'prefix[0]Cookie: session=SEC_IDX_COOK1 prefix[0]X-API-Key: SEC_IDX_AK1',
      secrets: ['SEC_IDX_COOK1', 'SEC_IDX_AK1'],
    },
    // Auth schemes (1-char, digit-leading, 130+ chars), semicolons, MAC, obs-fold, X-API-Key custom schemes, bare KV schemes
    {
      input: 'Authorization: X SEC_AUTH_1CH; Authorization: 2FA SEC_AUTH_DIG',
      secrets: ['SEC_AUTH_1CH', 'SEC_AUTH_DIG'],
    },
    {
      input: `Authorization: ${'A'.repeat(130)} SEC_AUTH_LONG_SCHEME`,
      secrets: ['SEC_AUTH_LONG_SCHEME'],
    },
    {
      input: 'Authorization: AWS4-HMAC-SHA256 Credential=AKIA_SEC/20261207/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-date, Signature=SIG_HEX_9999; status=401',
      secrets: ['AKIA_SEC', 'SIG_HEX_9999'],
      expectContains: '; status=401',
    },
    {
      input: 'Authorization: Digest username="u1", realm="a;b", response="DIG_RESP_777"; status=401',
      secrets: ['u1', 'DIG_RESP_777'],
      expectContains: '; status=401',
    },
    {
      input: 'Authorization: Digest x=a;b;, response=DIG_TRAIL_888',
      secrets: ['DIG_TRAIL_888'],
    },
    {
      input: 'Authorization: MAC id="MAC_ID_1" ts="1700000" nonce="N1" mac="MAC_SIG_2"',
      secrets: ['MAC_ID_1', 'MAC_SIG_2'],
    },
    {
      input: 'Authorization: Digest username="obs_u",\r\n\tresponse="OBS_RESP_99"',
      secrets: ['obs_u', 'OBS_RESP_99'],
    },
    {
      input: JSON.stringify({ msg: 'Authorization: Digest username="obs_j",\r\n response="OBS_JSON_88"' }),
      secrets: ['obs_j', 'OBS_JSON_88'],
    },
    {
      input: 'X-API-Key: CustomUnknownScheme SEC_AK_CUSTOM1; X-API-Key: failed; "x-api-key": "ApiKey SEC_Q_AK1", "x-api-key": "SEC_Q_AK2"',
      secrets: ['SEC_AK_CUSTOM1', 'SEC_Q_AK1', 'SEC_Q_AK2'],
      expectContains: '"x-api-key": "ApiKey REDACTED", "x-api-key": "REDACTED"',
    },
    {
      input: 'C:\\token=SEC_WIN_BS Bearer=safe_eq Basic:safe_col',
      secrets: ['SEC_WIN_BS'],
      expectContains: 'C:\\token=REDACTED Bearer=safe_eq Basic:safe_col',
    },
    {
      input: 'token=Bearer SEC_KV_BEARER1 secret=Basic dXNlcjpwYXNz',
      secrets: ['SEC_KV_BEARER1', 'dXNlcjpwYXNz'],
    },
    // Arbitrary backslash escape depths (4, 6, 8) and bsCount===2 trailing backslash
    {
      input: '{\\\\"a\\\\": \\\\"foo\\\\\\\\\\\\", \\\\"secret\\\\": \\\\"SEC_BS2_TRAIL\\\\"}',
      secrets: ['SEC_BS2_TRAIL'],
    },
    {
      input: JSON.stringify(JSON.stringify(JSON.stringify({ api_key: 'SEC_TRIPLE_JSON_1', token: 'Bearer SEC_TRIPLE_JSON_2' }))),
      secrets: ['SEC_TRIPLE_JSON_1', 'SEC_TRIPLE_JSON_2'],
    },
    {
      input: '{"x":"\\\\\\\\\\"token\\\\\\\\\\": \\\\\\\\\\"SEC_BS5_1\\\\\\\\\\""}',
      secrets: ['SEC_BS5_1'],
    },
    // Namespace, space, and leading-bracket keys
    {
      input: '"auth:token": "SEC_NS1", "mcp/api_key": "SEC_NS2", "auth [token]": "SEC_NS3", "token ": "SEC_NS4", [token]=SEC_NS5, auth:code=SEC_NS6, headers:Authorization: Bearer SEC_NS7',
      secrets: ['SEC_NS1', 'SEC_NS2', 'SEC_NS3', 'SEC_NS4', 'SEC_NS5', 'SEC_NS6', 'SEC_NS7'],
    },
    {
      input: '"app:code": "SEC_NS_QCODE", "mcp/code": "SEC_NS_SCODE", "headers:Authorization": "Token SEC_NS_QAUTH"',
      secrets: ['SEC_NS_QCODE', 'SEC_NS_SCODE', 'SEC_NS_QAUTH'],
      expectContains: '"app:code": "REDACTED", "mcp/code": "REDACTED", "headers:Authorization": "Token REDACTED"',
    },
  ];
  for (const c of structuralScannerCases) {
    const out = redactErrorMessage(c.input);
    for (const s of c.secrets) {
      assert.equal(out.includes(s), false, `Structural scanner leaked ${s} in: ${out}`);
    }
    if (c.expectContains) {
      assert.ok(out.includes(c.expectContains), `Expected "${c.expectContains}" in: ${out}`);
    }
  }

  // Non-sensitive preservation: Windows paths and safe error/status namespace codes must remain intact
  const preservedSafe = redactErrorMessage(
    'file=C:\\temp\\notes.txt error:code=ERR_TIMEOUT http/status=401 "items[0]": "ok"'
  );
  assert.equal(
    preservedSafe,
    'file=C:\\temp\\notes.txt error:code=ERR_TIMEOUT http/status=401 "items[0]": "ok"'
  );

  // Nested encoded URL params, %20 in param keys, and RFC 3986 percent-encoded userinfo across BOTH redactUrl and redactErrorMessage
  const nestedAndRfc3986UrlCases = [
    { input: 'https://api.example.com/cb?state=access_token%3DSEC_NEST1%26ok%3D1', secrets: ['SEC_NEST1'], keep: 'ok%3D1' },
    { input: 'https://api.example.com/cb?state=foo%253D1%2526client_secret%253DSEC_NEST2', secrets: ['SEC_NEST2'] },
    { input: 'https://api.example.com/cb?api%20key=SEC_SPKEY1&access%20token=SEC_SPKEY2&safe%20name=keep_sp', secrets: ['SEC_SPKEY1', 'SEC_SPKEY2'], keep: 'keep_sp' },
    { input: 'https://alice:p%2Fa%3Fs%23w%20d@api.example.com/mcp?ok=1', secrets: ['alice', 'p%2Fa%3Fs%23w%20d'], keep: 'ok=1' },
    { input: 'https://api.example.com/proxy?next=https%3A%2F%2Fbob%3Ap%252Fass%40inner.example.com%2Fmcp', secrets: ['bob', 'p%252Fass'] },
  ];
  for (const c of nestedAndRfc3986UrlCases) {
    const redM = redactErrorMessage(c.input);
    const redU = redactUrl(c.input);
    for (const s of c.secrets) {
      assert.equal(redM.includes(s), false, `redactErrorMessage leaked ${s} in: ${redM}`);
      assert.equal(redU.includes(s), false, `redactUrl leaked ${s} in: ${redU}`);
    }
    if (c.keep) {
      assert.ok(redM.includes(c.keep), `redactErrorMessage must preserve ${c.keep} in: ${redM}`);
      assert.ok(redU.includes(c.keep), `redactUrl must preserve ${c.keep} in: ${redU}`);
    }
  }

  // Linear-time O(N) guard on 256KB pathological inputs (repeated ?a=1, backslashes, quotes, pipes, auth params)
  const pathologicalInputs = [
    ['query-256k', `${'?a=1'.repeat(64000)}&access_token=LINEAR_256K_Q`],
    ['backslashes-256k', `${'\\'.repeat(256000)} token=LINEAR_256K_BS`],
    ['quotes-256k', `${'"x",'.repeat(64000)} "token":"LINEAR_256K_QU"`],
    ['pipes-256k', `${'|a'.repeat(128000)}|api_key=LINEAR_256K_PI`],
    ['auth-256k', `Authorization: Digest ${'a=1,'.repeat(64000)} response=LINEAR_256K_AU`],
  ];
  for (const [label, payload] of pathologicalInputs) {
    const t0 = Date.now();
    const out = redactErrorMessage(payload);
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 1500, `redactErrorMessage(${label}) must run in O(N), took ${elapsed}ms`);
    assert.equal(out.includes('LINEAR_256K_'), false, `redactErrorMessage(${label}) leaked trailing secret`);
  }

  const repeatedQuery100k = `${'?a=1'.repeat(25000)}&access_token=LINEAR_100K_SEC`;
  const tU0 = Date.now();
  const redQUrl = redactUrl(`https://api.example.com/mcp${repeatedQuery100k}`);
  const redUMs = Date.now() - tU0;
  assert.ok(redUMs < 300, `redactUrl on 100KB '?a=1' must run in O(N), took ${redUMs}ms`);
  assert.equal(redQUrl.includes('LINEAR_100K_SEC'), false);

  // 9c. Colon/equals-followed quoted bodies, %20/%09 encoded URL params, URL path-segment KVs,
  //     RFC 3986 sub-delim userinfo before KVs, multi-challenge Authorization, Cookie=/Set-Cookie=,
  //     unmatched quote/possessive resync on non-word keys, escaped JSON excerpts, and deep/long bracket keys
  const hardenedScannerCases = [
    // Quoted bodies followed by ':' or '='
    { input: 'HTTP 401 "Bearer SEC_Q1": unauthorized', secrets: ['SEC_Q1'], keep: 'unauthorized' },
    { input: 'Failed on "Authorization: Token SEC_Q2": HTTP 401', secrets: ['SEC_Q2'] },
    { input: 'Failed "{\\"token\\": \\"SEC_Q3\\"}": bad payload', secrets: ['SEC_Q3'] },
    { input: 'Error "password=SEC_Q4A": "SEC_Q4B"', secrets: ['SEC_Q4A', 'SEC_Q4B'] },
    { input: 'Error "Bearer SEC_Q5A": "token=SEC_Q5B"', secrets: ['SEC_Q5A', 'SEC_Q5B'] },
    { input: 'Error "https://alice:SEC_Q6$token=1@db.example.com/prod": 500', secrets: ['alice', 'SEC_Q6'] },
    // Percent-encoded %20/%2520 and %09/%0A/%0D URL params (literal prose after space preserved)
    {
      input: 'https://a.com/cb?redirect=https%3A%2F%2Fb.com%3Fauthorization%3DBearer%20SEC_P1 trailing_prose',
      secrets: ['SEC_P1'],
      keep: 'trailing_prose',
    },
    {
      input: 'https://a.com/cb?redirect=https%253A%252F%252Fb.com%253Fauthorization%253DBearer%2520SEC_P2 ok',
      secrets: ['SEC_P2'],
      keep: 'ok',
    },
    { input: 'https://a.com/cb?token=SEC_P3A%20SEC_P3B keep_tail', secrets: ['SEC_P3A', 'SEC_P3B'], keep: 'keep_tail' },
    { input: 'https://a.com/cb?auth%5Btoken%5D%3DBearer%20SEC_P4 keep_tail', secrets: ['SEC_P4'], keep: 'keep_tail' },
    { input: 'https://a.com/cb?a=1%09token%3DSEC_P5&b=2%2509auth%255Btoken%255D%253DSEC_P6', secrets: ['SEC_P5', 'SEC_P6'] },
    { input: 'https://a.com/cb?a=1%20token%3DSEC_P7', secrets: ['SEC_P7'] },
    // RFC 3986 sub-delim userinfo containing KV patterns
    {
      input: 'https://alice:SEC_U1$token=1@db.example.com/prod?ok=1',
      secrets: ['alice', 'SEC_U1'],
      keep: 'https://REDACTED:REDACTED@db.example.com/prod?ok=1',
    },
    {
      input: 'https://alice:SEC_U2!secret:abc@db.example.com/prod',
      secrets: ['alice', 'SEC_U2'],
      keep: 'https://REDACTED:REDACTED@db.example.com/prod',
    },
    {
      input: 'https%3A%2F%2Falice%3ASEC_U3%24token%3D1%40db.example.com%2Fprod',
      secrets: ['alice', 'SEC_U3'],
    },
    // Multi-challenge & positional+parameter Authorization headers (: and =)
    {
      input: 'Authorization: Bearer SEC_A1A, Digest username="alice", response="SEC_A1B"; status=401',
      secrets: ['SEC_A1A', 'alice', 'SEC_A1B'],
      keep: 'Authorization: Bearer REDACTED; status=401',
    },
    {
      input: 'Authorization: Hawk abc123, mac="SEC_A2"; status=401',
      secrets: ['abc123', 'SEC_A2'],
      keep: 'Authorization: Hawk REDACTED; status=401',
    },
    {
      input: 'Authorization=Bearer SEC_A3A, Digest username="alice", response="SEC_A3B"; status=401',
      secrets: ['SEC_A3A', 'alice', 'SEC_A3B'],
      keep: 'Authorization=Bearer REDACTED; status=401',
    },
    {
      input: 'Authorization=Hawk abc123, mac="SEC_A4"; status=401',
      secrets: ['abc123', 'SEC_A4'],
      keep: 'Authorization=Hawk REDACTED; status=401',
    },
    {
      input: 'Authorization: Bearer SEC_A5A, MAC id="h480" ts="1336" mac="SEC_A5B"',
      secrets: ['SEC_A5A', 'h480', 'SEC_A5B'],
    },
    {
      input: 'Authorization: Bearer SEC_A6A, CustomScheme param="SEC_A6B", 2FA SEC_A6C',
      secrets: ['SEC_A6A', 'SEC_A6B', 'SEC_A6C'],
    },
    {
      input: 'Authorization: Bearer SEC_A7, failed to connect',
      secrets: ['SEC_A7'],
      keep: 'failed to connect',
    },
    {
      input: 'Authorization:\r\n  Token SEC_A8',
      secrets: ['SEC_A8'],
    },
    // Cookie= and Set-Cookie= equality KV forms
    { input: 'Cookie=a=1; csrf=SEC_C1; sid=SEC_C2', secrets: ['SEC_C1', 'SEC_C2'], keep: 'Cookie=REDACTED' },
    { input: 'Set-Cookie=sid=SEC_C3; Path=/; HttpOnly', secrets: ['SEC_C3'], keep: 'Set-Cookie=REDACTED' },
    { input: 'headers[nested[Cookie]]=a=1; csrf=SEC_C4', secrets: ['SEC_C4'] },
    // Unmatched quote & plural possessive before non-word-starting quoted keys
    { input: "Error: users' config: {'[token]': 'SEC_Q7'}", secrets: ['SEC_Q7'] },
    { input: "Error: users' config: {' token': 'SEC_Q8'}", secrets: ['SEC_Q8'] },
    { input: 'bad " msg: {"[token]": "SEC_Q9"}', secrets: ['SEC_Q9'] },
    { input: 'bad " msg: {" token": "SEC_Q10"}', secrets: ['SEC_Q10'] },
    { input: 'bad " msg: {":token": "SEC_Q11"}', secrets: ['SEC_Q11'] },
    { input: 'bad " msg: {".token": "SEC_Q12"}', secrets: ['SEC_Q12'] },
    { input: 'bad " msg: [" Bearer SEC_Q13 "]', secrets: ['SEC_Q13'] },
    // Long (>65 chars) and balanced nested bracket keys
    { input: `auth[${'x'.repeat(65)}_token]=SEC_B1`, secrets: ['SEC_B1'] },
    { input: `auth[${'x'.repeat(240)}_token]=SEC_B2`, secrets: ['SEC_B2'] },
    { input: 'auth[nested[token]]=SEC_B3', secrets: ['SEC_B3'] },
    { input: 'auth[nested[code]]=SEC_B4', secrets: ['SEC_B4'] },
    { input: 'headers[nested[Authorization]][0]=Token SEC_B5', secrets: ['SEC_B5'], keep: 'Token REDACTED' },
    { input: 'auth[nested[code]][0]=ERR_TIMEOUT', secrets: [], keep: 'ERR_TIMEOUT' },
  ];
  for (const c of hardenedScannerCases) {
    const out = redactErrorMessage(c.input);
    for (const s of c.secrets) {
      assert.equal(out.includes(s), false, `Hardened scanner leaked ${s} in: ${out}`);
    }
    if (c.keep) {
      assert.ok(out.includes(c.keep), `Hardened scanner must preserve "${c.keep}" in: ${out}`);
    }
  }

  // redactUrl parity for %09/%0A/%0D delimiters, path-segment KVs, and userinfo-before-KV ordering
  const hardenedUrlCases = [
    { input: 'https://a.com/cb?a=1%09token%3DSEC_URL1', secrets: ['SEC_URL1'] },
    { input: 'https://a.com/cb?a=1%09auth%5Btoken%5D%3DSEC_URL2', secrets: ['SEC_URL2'] },
    { input: 'https://a.com/cb?a=1%2509token%253DSEC_URL3', secrets: ['SEC_URL3'] },
    { input: 'https://a.com/v1/token=SEC_URL4/items', secrets: ['SEC_URL4'], keep: 'https://a.com/v1/token=REDACTED/items' },
    { input: 'https://a.com/v1/auth%5Btoken%5D%3DSEC_URL5/items', secrets: ['SEC_URL5'], keep: '/items' },
    { input: 'https://a.com/v1/page=2/items', secrets: [], keep: 'https://a.com/v1/page=2/items' },
    { input: 'https://a.com/?redirect=https%3A%2F%2Falice%3ASEC_URL6%3Btoken%3D1%40b.com%2Fp', secrets: ['alice', 'SEC_URL6'] },
    { input: 'https://alice:SEC_URL7;token=1@db.example.com:badport/prod', secrets: ['alice', 'SEC_URL7'] },
    { input: `https://a.com/${'a/'.repeat(70)}token=SEC_URL8/items`, secrets: ['SEC_URL8'], keep: '/items' },
  ];
  for (const c of hardenedUrlCases) {
    const out = redactUrl(c.input);
    for (const s of c.secrets) {
      assert.equal(out.includes(s), false, `redactUrl leaked ${s} in: ${out}`);
    }
    if (c.keep) {
      assert.ok(out.includes(c.keep), `redactUrl must preserve "${c.keep}" in: ${out}`);
    }
  }

  // Escaped-quote JSON SyntaxError excerpts without "is not valid JSON" suffix
  const escapedJsonSyntaxCases = [
    { msg: 'Unexpected token "{\\"secret\\":\\"SEC_JEX1\\"}" at position 0', secret: 'SEC_JEX1', keep: 'Unexpected token at position 0' },
    { msg: "Unexpected string 'it\\'s SEC_JEX2' at line 1", secret: 'SEC_JEX2', keep: 'Unexpected string at line 1' },
    { msg: 'Unexpected identifier "foo\\\\\\"SEC_JEX3" at col 9', secret: 'SEC_JEX3', keep: 'Unexpected identifier at col 9' },
    { msg: 'Unexpected token "foo\\\\" safe_tail', secret: 'foo', keep: 'safe_tail' },
    { msg: 'Unexpected token "unterminated \\"SEC_JEX4', secret: 'SEC_JEX4' },
    { msg: 'Unexpected character \\"a\\\\\\"SEC_JEX5\\" at 3', secret: 'SEC_JEX5' },
  ];
  for (const c of escapedJsonSyntaxCases) {
    const out = sanitizeJsonParseErrorMessage(new SyntaxError(c.msg));
    assert.equal(out.includes(c.secret), false, `sanitizeJsonParseErrorMessage leaked ${c.secret}: ${out}`);
    if (c.keep) {
      assert.ok(out.includes(c.keep), `sanitizeJsonParseErrorMessage must preserve "${c.keep}" in: ${out}`);
    }
  }

  // Additional 256KB linear-time O(N) stress guards for brackets, %09, %20, encoded schemes, and multi-challenge auth
  const extraStressInputs = [
    ['open-brackets-256k', `${'['.repeat(262144)} token=LINEAR_256K_BR`, 'LINEAR_256K_BR'],
    ['enc-tab-256k', `https://a.com/?a=1${'%09b=2'.repeat(43000)}%09token%3DLINEAR_256K_TAB`, 'LINEAR_256K_TAB'],
    ['enc-space-256k', `https://a.com/?a=${'x%20'.repeat(65000)}token%3DLINEAR_256K_SP`, 'LINEAR_256K_SP'],
    ['enc-scheme-256k', `${'a%3A%2F%2F'.repeat(26000)}https://u:LINEAR_256K_SC@h/p`, 'LINEAR_256K_SC'],
    ['multi-auth-256k', `Authorization: ${'Bearer x, '.repeat(26000)}Digest response="LINEAR_256K_MA"`, 'LINEAR_256K_MA'],
  ];
  for (const [label, payload, secret] of extraStressInputs) {
    const ts0 = Date.now();
    const out = redactErrorMessage(payload);
    const ms = Date.now() - ts0;
    assert.ok(ms < 1500, `redactErrorMessage(${label}) must stay O(N), took ${ms}ms`);
    assert.equal(out.includes(secret), false, `redactErrorMessage(${label}) leaked trailing secret`);
  }

  // 10. Public hygiene: sonar-project.properties must not hardcode internal sonar.host.url
  const sonarProps = fs.readFileSync(path.resolve(process.cwd(), 'sonar-project.properties'), 'utf8');
  assert.equal(/^\s*sonar\.host\.url\s*=/m.test(sonarProps), false, 'sonar-project.properties must not hardcode internal sonar.host.url');
});

test('NMCP-TC-074A (Core Service Per-Server Refresh Unit): McpManagerService validates serverName, delegates refreshHostMcpServer with secret redaction, falls back to refreshGlobalConfig, and handles unsupported stores', async () => {
  const calls = [];
  let serverRefreshOutcome = {
    ok: true,
    supported: true,
    serverName: 'veridger',
    hostRefreshed: true,
    hostRefreshReason: null,
  };
  let supportsServerRefreshFlag = true;
  const baseStore = {
    readGlobalConfig: async () => ({ exists: true, rawText: '{"mcpServers":{}}', sha256: null, displayPath: 'p' }),
    writeGlobalConfig: async () => ({ ok: true, sha256: 's1' }),
    readPluginConfigs: async () => [],
    readLegacyConfig: async () => ({ exists: false, rawText: '', displayPath: '' }),
    supportsHostRefresh: () => true,
    refreshGlobalConfig: async () => {
      calls.push({ kind: 'global' });
      return { ok: true, supported: true, hostRefreshed: true, hostRefreshReason: null };
    },
    supportsServerRefresh: () => supportsServerRefreshFlag,
    refreshServer: async ({ serverName }) => {
      calls.push({ kind: 'server', serverName });
      return typeof serverRefreshOutcome === 'function' ? serverRefreshOutcome(serverName) : serverRefreshOutcome;
    },
  };
  const svc = new McpManagerService({ configStore: baseStore });
  assert.equal(svc.supportsServerRefresh(), true);

  // 1. Invalid server names fail closed before invoking store
  for (const badName of ['', '   ', ' lead', '__proto__', 'constructor', 'bad/name']) {
    const badRes = await svc.refreshHostMcpServer({ serverName: badName });
    assert.equal(badRes.ok, false, `Invalid name ${JSON.stringify(badName)} must fail`);
    assert.equal(badRes.code, ERROR_CODES.VALIDATION_ERROR);
    assert.equal(badRes.hostRefreshReason, 'ERR_INVALID_SERVER_NAME');
  }
  assert.equal(calls.length, 0, 'Invalid server names must never reach configStore');

  // 2. Targeted per-server refresh success
  const okRes = await svc.refreshHostMcpServer({ serverName: 'veridger' });
  assert.deepEqual(okRes, {
    ok: true,
    supported: true,
    serverName: 'veridger',
    hostRefreshed: true,
    hostRefreshReason: null,
  });
  assert.deepEqual(calls, [{ kind: 'server', serverName: 'veridger' }]);

  // 3. Failure & secret redaction in hostRefreshReason / errors
  serverRefreshOutcome = {
    ok: false,
    supported: true,
    serverName: 'veridger',
    hostRefreshed: false,
    hostRefreshReason: 'ERR_HOST_REFRESH_HTTP_500 Authorization: Bearer SECRET_REFRESH_99',
    code: 'ERR_HOST_REFRESH_HTTP_500',
    error: 'Upstream failed with Authorization: Bearer SECRET_REFRESH_99',
  };
  const failRes = await svc.refreshHostMcpServer({ serverName: 'veridger' });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.code, 'ERR_HOST_REFRESH_HTTP_500');
  assert.equal(failRes.serverName, 'veridger');
  assert.equal(failRes.hostRefreshReason.includes('SECRET_REFRESH_99'), false);
  assert.equal(failRes.errors[0].includes('SECRET_REFRESH_99'), false);

  // 4. Thrown disconnect error preserves ERR_REMOTE_HOST_NOT_CONNECTED & redacts secrets
  serverRefreshOutcome = () => {
    const err = new Error('ERR_REMOTE_HOST_NOT_CONNECTED token=SECRET_THROW_88');
    err.code = 'ERR_REMOTE_HOST_NOT_CONNECTED';
    throw err;
  };
  const throwRes = await svc.refreshHostMcpServer({ serverName: 'veridger' });
  assert.equal(throwRes.ok, false);
  assert.equal(throwRes.code, 'ERR_REMOTE_HOST_NOT_CONNECTED');
  assert.equal(throwRes.hostRefreshReason, 'ERR_REMOTE_HOST_NOT_CONNECTED');
  assert.equal(throwRes.errors[0].includes('SECRET_THROW_88'), false);

  // 5. Unsupported store
  supportsServerRefreshFlag = false;
  assert.equal(svc.supportsServerRefresh(), false);
  const unsupRes = await svc.refreshHostMcpServer({ serverName: 'veridger' });
  assert.equal(unsupRes.ok, false);
  assert.equal(unsupRes.supported, false);
  assert.equal(unsupRes.code, 'ERR_HOST_REFRESH_UNSUPPORTED');

  // 6. Store without refreshServer falls back to refreshGlobalConfig with fallbackUsed: true
  const globalOnlyCalls = [];
  const globalOnlySvc = new McpManagerService({
    configStore: {
      readGlobalConfig: baseStore.readGlobalConfig,
      writeGlobalConfig: baseStore.writeGlobalConfig,
      refreshGlobalConfig: async () => {
        globalOnlyCalls.push('global');
        return { ok: true, supported: true, hostRefreshed: true, hostRefreshReason: null };
      },
    },
  });
  assert.equal(globalOnlySvc.supportsServerRefresh(), true);
  const fbRes = await globalOnlySvc.refreshHostMcpServer({ serverName: 'veridger' });
  assert.deepEqual(fbRes, {
    ok: true,
    supported: true,
    serverName: 'veridger',
    hostRefreshed: true,
    hostRefreshReason: null,
    fallbackUsed: true,
  });
  assert.deepEqual(globalOnlyCalls, ['global']);

  // 7. Store with refreshServer but no supportsServerRefresh method defaults to true
  const simpleServerSvc = new McpManagerService({
    configStore: {
      readGlobalConfig: baseStore.readGlobalConfig,
      writeGlobalConfig: baseStore.writeGlobalConfig,
      refreshServer: async ({ serverName }) => ({
        ok: true,
        supported: true,
        serverName,
        hostRefreshed: true,
        hostRefreshReason: null,
      }),
    },
  });
  assert.equal(simpleServerSvc.supportsServerRefresh(), true);
  assert.equal((await simpleServerSvc.refreshHostMcpServer({ serverName: 'veridger' })).ok, true);
});
