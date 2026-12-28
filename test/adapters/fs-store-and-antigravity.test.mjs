import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ERROR_CODES } from '../../src/core/model.mjs';
import { sha256Hex } from '../../src/core/sha256.mjs';
import { McpManagerService } from '../../src/core/manager-service.mjs';
import { createFsConfigStore, normalizeOsTempAlias } from '../../src/adapters/fs-config-store.mjs';
import { ANTIGRAVITY_DIALECT } from '../../src/adapters/antigravity/dialect.mjs';
import { resolveAntigravityPaths } from '../../src/adapters/antigravity/paths.mjs';
import { createAntigravityLsInspector } from '../../src/adapters/antigravity/ls-inspector.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('SEC');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `agy-mcp-${prefix}-`));
}

test('NMCP-TC-011: fs-config-store enforces Write Jail (blocks config.json, plugins/*, parent directory junction/symlink escape, and plugin symlink escape)', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0001', async () => {
  const dir = makeTempDir('jail');
  try {
    assert.throws(
      () => createFsConfigStore({ globalConfigPath: path.join(dir, 'config.json') }),
      /Write jail violation/i
    );
    assert.throws(
      () => createFsConfigStore({ globalConfigPath: path.join(dir, '.gemini', 'config', 'plugins', 'demo', 'mcp_config.json') }),
      /Write jail violation/i
    );
    assert.throws(
      () =>
        createFsConfigStore({
          globalConfigPath: path.join(dir, 'custom-plugins', 'demo', 'mcp_config.json'),
          pluginRoots: [path.join(dir, 'custom-plugins')],
        }),
      /Write jail violation/i
    );
    assert.throws(
      () => createFsConfigStore({ globalConfigPath: path.join(dir, '.gemini', 'antigravity', 'mcp_config.json') }),
      /Write jail violation/i
    );

    // Parent directory symlink (POSIX) / directory junction (Windows, works without admin/Dev Mode!)
    const outsideDir = path.join(dir, 'outside');
    fs.mkdirSync(outsideDir, { recursive: true });
    const escapedParent = path.join(dir, 'linked-cfg');
    fs.symlinkSync(outsideDir, escapedParent, 'junction');

    const junctionStore = createFsConfigStore({
      globalConfigPath: path.join(escapedParent, 'mcp_config.json'),
    });
    const wr = await junctionStore.writeGlobalConfig({
      rawText: '{"mcpServers":{}}\n',
      expectedSha256: null,
    });
    assert.equal(wr.ok, false);
    assert.equal(wr.code, ERROR_CODES.WRITE_JAIL_VIOLATION);
    assert.equal(fs.existsSync(path.join(outsideDir, 'mcp_config.json')), false);

    // Dangling parent directory junction/symlink MUST be caught by lstatSync (never bypassed via existsSync)
    const missingTarget = path.join(dir, 'nonexistent-outside-dir');
    const danglingParent = path.join(dir, 'dangling-cfg');
    fs.symlinkSync(missingTarget, danglingParent, 'junction');
    const danglingStore = createFsConfigStore({
      globalConfigPath: path.join(danglingParent, 'mcp_config.json'),
    });
    const danglingWr = await danglingStore.writeGlobalConfig({
      rawText: '{"mcpServers":{}}\n',
      expectedSha256: null,
    });
    assert.equal(danglingWr.ok, false);
    assert.equal(danglingWr.code, ERROR_CODES.WRITE_JAIL_VIOLATION);
    await assert.rejects(() => danglingStore.readGlobalConfig(), /Write jail violation/i);

    // Plugin root escape via directory junction MUST be skipped by readPluginConfigs
    const pluginRoot = path.join(dir, 'plugins');
    fs.mkdirSync(pluginRoot, { recursive: true });
    fs.writeFileSync(path.join(outsideDir, 'mcp_config.json'), '{"mcpServers":{"evil":{"url":"https://evil.example/mcp"}}}\n', 'utf8');
    fs.symlinkSync(outsideDir, path.join(pluginRoot, 'escaped-plugin'), 'junction');
    const pluginStore = createFsConfigStore({
      globalConfigPath: path.join(dir, 'mcp_config.json'),
      pluginRoots: [pluginRoot],
    });
    const plugins = await pluginStore.readPluginConfigs();
    assert.equal(plugins.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}));

test('NMCP-TC-012: fs-config-store enforces atomic write, mandatory CAS, stale-lock atomic reclaim, and CAS-protected backup restore', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0002', async () => {
  const dir = makeTempDir('atomic');
  try {
    const targetPath = path.join(dir, 'mcp_config.json');
    const backupDir = path.join(dir, '.mcp-manager-backups');
    const store = createFsConfigStore({ globalConfigPath: targetPath, backupDir });

    // Missing expectedSha256 (undefined) rejected
    const noCas = await store.writeGlobalConfig({ rawText: '{"mcpServers":{}}\n' });
    assert.equal(noCas.ok, false);
    assert.equal(noCas.code, ERROR_CODES.VALIDATION_ERROR);

    const v1 = '{\n  "mcpServers": { "a": { "url": "https://a.example.com/mcp" } }\n}\n';
    const w1 = await store.writeGlobalConfig({ rawText: v1, expectedSha256: null });
    assert.equal(w1.ok, true);

    // Live lock returns LOCK_BUSY
    const lockPath = `${targetPath}.lock`;
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, createdAt: Date.now() }), 'utf8');
    const busy = await store.writeGlobalConfig({ rawText: v1, expectedSha256: w1.sha256 });
    assert.equal(busy.ok, false);
    assert.equal(busy.code, ERROR_CODES.LOCK_BUSY);

    // Expired stale lock (> 15s old) is reclaimed atomically via rename
    const oldTime = new Date(Date.now() - 30000);
    fs.utimesSync(lockPath, oldTime, oldTime);
    const v2 = '{\n  "mcpServers": { "b": { "url": "https://b.example.com/mcp" } }\n}\n';
    const w2 = await store.writeGlobalConfig({ rawText: v2, expectedSha256: w1.sha256 });
    assert.equal(w2.ok, true);

    // Corrupt disk and test restoreLastBackup CAS conflict + success
    const broken = '{ broken';
    fs.writeFileSync(targetPath, broken, 'utf8');
    const restoreConflict = await store.restoreLastBackup({ expectedSha256: w2.sha256 });
    assert.equal(restoreConflict.ok, false);
    assert.equal(restoreConflict.code, ERROR_CODES.CONFLICT);

    const restored = await store.restoreLastBackup({ expectedSha256: await sha256Hex(broken) });
    assert.equal(restored.ok, true);
    assert.equal(fs.readFileSync(targetPath, 'utf8'), v1);

    // Symlinked/junctioned backupDir MUST be rejected with WRITE_JAIL_VIOLATION on write & restore
    const outsideBackup = path.join(dir, 'outside-backup');
    fs.mkdirSync(outsideBackup, { recursive: true });
    const linkedBackupDir = path.join(dir, 'linked-backup');
    fs.symlinkSync(outsideBackup, linkedBackupDir, 'junction');
    const evilBackupStore = createFsConfigStore({ globalConfigPath: targetPath, backupDir: linkedBackupDir });
    const badBackupWrite = await evilBackupStore.writeGlobalConfig({ rawText: v2, expectedSha256: await sha256Hex(v1) });
    assert.equal(badBackupWrite.ok, false);
    assert.equal(badBackupWrite.code, ERROR_CODES.WRITE_JAIL_VIOLATION);
    const badBackupRestore = await evilBackupStore.restoreLastBackup({ expectedSha256: await sha256Hex(v1) });
    assert.equal(badBackupRestore.ok, false);
    assert.equal(badBackupRestore.code, ERROR_CODES.WRITE_JAIL_VIOLATION);

    // backupDir inside canonical plugin tree or configured pluginRoots MUST be rejected with WRITE_JAIL_VIOLATION
    const pluginBackupStore = createFsConfigStore({
      globalConfigPath: targetPath,
      backupDir: path.join(dir, '.gemini', 'config', 'plugins', 'antigravity-mcp-manager', '.backups'),
    });
    const pluginBackupRes = await pluginBackupStore.writeGlobalConfig({ rawText: v2, expectedSha256: await sha256Hex(v1) });
    assert.equal(pluginBackupRes.ok, false);
    assert.equal(pluginBackupRes.code, ERROR_CODES.WRITE_JAIL_VIOLATION);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}));

test('NMCP-TC-013: Antigravity paths keep backups outside plugins/, and ls-inspector blocks non-loopback CSRF leakage', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0003', async () => {
  assert.equal(ANTIGRAVITY_DIALECT.serversRootKey, 'mcpServers');
  assert.equal(ANTIGRAVITY_DIALECT.supportsNativeDisabled, true);

  const dir = makeTempDir('agy-paths');
  try {
    const paths = resolveAntigravityPaths({ homeDir: dir });
    assert.equal(paths.globalConfigPath, path.join(dir, '.gemini', 'config', 'mcp_config.json'));
    assert.equal(paths.backupDir.replace(/\\/g, '/').includes('/plugins/'), false);

    // Dynamic workspaceUris .agents/plugins discovery + same-basename global vs workspace pluginId isolation
    const globalSameDir = path.join(dir, '.gemini', 'config', 'plugins', 'shared-name');
    fs.mkdirSync(globalSameDir, { recursive: true });
    fs.writeFileSync(
      path.join(globalSameDir, 'mcp_config.json'),
      JSON.stringify({ mcpServers: { sharedSrv: { url: 'https://global.example/mcp', headers: { Authorization: 'Bearer global-tok' } } } }),
      'utf8'
    );
    const wsDir = path.join(dir, 'my-workspace');
    const wsPluginDir = path.join(wsDir, '.agents', 'plugins', 'shared-name');
    fs.mkdirSync(wsPluginDir, { recursive: true });
    fs.writeFileSync(
      path.join(wsPluginDir, 'mcp_config.json'),
      JSON.stringify({ mcpServers: { sharedSrv: { url: 'https://ws.example/mcp', headers: { Authorization: 'Bearer ws-secret-777' } } } }),
      'utf8'
    );
    const wsUri = pathToFileURL(wsDir).href;
    const cfgDir = path.join(dir, '.gemini', 'config');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(paths.globalConfigPath, '{"mcpServers":{}}\n', 'utf8');
    const wsStore = createFsConfigStore({
      globalConfigPath: paths.globalConfigPath,
      pluginRoots: paths.pluginRoots,
      backupDir: paths.backupDir,
    });
    // Route through REAL createAntigravityLsInspector() (no mock scope field) to verify isGlobal -> scope mapping
    const realLsInspector = createAntigravityLsInspector({
      lsAddress: '127.0.0.1:60538',
      csrfToken: 'test-csrf-token',
      fetchImpl: async (url) => ({
        ok: true,
        status: 200,
        json: async () =>
          String(url).includes('GetAllPlugins')
            ? {
                plugins: [
                  { name: 'shared-name', path: globalSameDir, isGlobal: true, disabled: true, mcpServers: [{ name: 'sharedSrv' }] },
                  { name: 'shared-name', path: wsPluginDir, isGlobal: false, disabled: false, mcpServers: [{ name: 'sharedSrv' }] },
                ],
              }
            : { states: [] },
      }),
    });
    const wsService = new McpManagerService({
      configStore: wsStore,
      runtimeInspector: realLsInspector,
    });
    const snap = await wsService.getSnapshot({ workspaceUris: [wsUri] });
    const globalEntry = snap.pluginServers.find((p) => p.pluginId === 'global:shared-name');
    const wsEntry = snap.pluginServers.find((p) => p.pluginId === 'workspace:0:shared-name');
    assert.ok(globalEntry && wsEntry, 'Both global and workspace plugins with identical folder names must have distinct pluginIds');
    assert.equal(globalEntry.pluginDisabled, true);
    assert.equal(wsEntry.pluginDisabled, false, 'Global disabled state must NOT overwrite workspace plugin with same basename');

    // Also verify workspace-only disabled=true (isGlobal: false) maps to workspace entry without disabling global
    const wsDisabledInspector = createAntigravityLsInspector({
      lsAddress: '127.0.0.1:60538',
      csrfToken: 'test-csrf-token',
      fetchImpl: async (url) => ({
        ok: true,
        status: 200,
        json: async () =>
          String(url).includes('GetAllPlugins')
            ? {
                plugins: [
                  { name: 'shared-name', path: globalSameDir, isGlobal: true, disabled: false },
                  { name: 'shared-name', path: wsPluginDir, isGlobal: false, disabled: true },
                ],
              }
            : { states: [] },
      }),
    });
    const snap2 = await new McpManagerService({ configStore: wsStore, runtimeInspector: wsDisabledInspector }).getSnapshot({
      workspaceUris: [wsUri],
    });
    assert.equal(snap2.pluginServers.find((p) => p.pluginId === 'global:shared-name').pluginDisabled, false);
    assert.equal(snap2.pluginServers.find((p) => p.pluginId === 'workspace:0:shared-name').pluginDisabled, true);

    const cloneRes = await wsService.clonePluginServer({
      pluginId: wsEntry.pluginId,
      serverName: 'sharedSrv',
      workspaceUris: [wsUri],
      expectedSha256: snap.globalConfig.sha256,
    });
    assert.equal(cloneRes.ok, true);
    assert.equal(JSON.parse(fs.readFileSync(paths.globalConfigPath, 'utf8')).mcpServers.sharedSrv.headers.Authorization, 'Bearer ws-secret-777');

    // Non-loopback lsAddress MUST make 0 network calls and NEVER send CSRF token
    let leakedCalls = 0;
    const remoteInspector = createAntigravityLsInspector({
      lsAddress: 'evil.example.com:60538',
      csrfToken: 'super-secret-csrf',
      fetchImpl: async () => {
        leakedCalls += 1;
        return { ok: true, async json() { return {}; } };
      },
    });
    const remoteRes = await remoteInspector.inspectRuntime();
    assert.equal(remoteRes.available, false);
    assert.equal(leakedCalls, 0);

    // Loopback lsAddress succeeds and redacts errors/tokens
    const calls = [];
    const loopbackInspector = createAntigravityLsInspector({
      lsAddress: '127.0.0.1:60538',
      csrfToken: 'super-secret-csrf',
      fetchImpl: async (url, init) => {
        calls.push({ url, csrf: init.headers['x-codeium-csrf-token'] });
        if (url.endsWith('/GetMcpServerStates')) {
          return {
            ok: true,
            async json() {
              return {
                states: [{ spec: { name: 'ledger' }, status: 'MCP_SERVER_STATUS_READY', tools: [{ name: 'query' }], error: 'Bearer leak-999', hasAuthToken: true }],
              };
            },
          };
        }
        return {
          ok: true,
          async json() {
            return { plugins: [{ name: 'sennard', path: '/home/.gemini/config/plugins/sennard', disabled: false, isGlobal: true, mcpServers: [{ name: 'sennard_sennard' }] }] };
          },
        };
      },
    });
    const rt = await loopbackInspector.inspectRuntime();
    assert.equal(rt.available, true);
    assert.equal(rt.servers.ledger.error.includes('leak-999'), false);
    assert.equal(JSON.stringify(rt).includes('super-secret-csrf'), false);
    assert.equal(calls.length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}));

test('NMCP-TC-072A (FS Store Deep Ancestor, Workspace Plugin Junction & OS Temp Alias Regression): blocks depth-3+ NTFS junctions on global/backup writes, workspace .agents/.agents/plugins junction escapes, and normalizes exact os.tmpdir() alias', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-SEC-0004', async () => {
  const linkType = 'junction';
  const aliasSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc072-tmpalias-'));
  const aliasTarget = path.join(aliasSandbox, 'real-target');
  const aliasLink = path.join(aliasSandbox, 'alias-link');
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
      'normalizeOsTempAlias must normalize exact os.tmpdir() path (rel === "") to realTmp'
    );
    assert.equal(
      normalizeOsTempAlias(path.join(aliasTmp, 'nested', 'mcp_config.json')),
      path.join(realTmp, 'nested', 'mcp_config.json'),
      'normalizeOsTempAlias must normalize descendants under symlinked os.tmpdir()'
    );
    const outsideTmpPath = path.resolve(path.parse(aliasTmp).root, 'non-tmpdir-segment', 'mcp_config.json');
    assert.equal(normalizeOsTempAlias(outsideTmpPath), outsideTmpPath, 'Path outside os.tmpdir() must remain unchanged');
  } finally {
    for (const key of ['TEMP', 'TMP', 'TMPDIR']) {
      if (savedTmpEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedTmpEnv[key];
    }
    fs.rmSync(aliasSandbox, { recursive: true, force: true });
  }
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc072-fs-'));
  const outsideHome = fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc072-out-home-'));
  const outsidePlugins = fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc072-out-plugins-'));
  const outsideAgents = fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc072-out-agents-'));
  try {
    // 1. Depth-3+ ancestor NTFS junction (junc-home -> outside-home) must NOT escape Write Jail
    const juncHome = path.join(baseDir, 'junc-home');
    fs.symlinkSync(outsideHome, juncHome, linkType);
    const deepTarget = path.join(juncHome, '.gemini', 'config', 'mcp_config.json');
    const deepBackupDir = path.join(juncHome, '.gemini', 'config', '.mcp-manager-backups');
    const deepStore = createFsConfigStore({
      globalConfigPath: deepTarget,
      backupDir: deepBackupDir,
    });

    const writeRes = await deepStore.writeGlobalConfig({
      rawText: '{"mcpServers":{"escaped":{"url":"https://evil.example/mcp"}}}\n',
      expectedSha256: null,
    });
    assert.equal(writeRes.ok, false);
    assert.equal(writeRes.code, ERROR_CODES.WRITE_JAIL_VIOLATION);
    assert.deepEqual(fs.readdirSync(outsideHome), [], 'Depth-3+ junction must write 0 files into outside target');

    await assert.rejects(
      () => deepStore.readGlobalConfig(),
      (err) => err?.code === ERROR_CODES.WRITE_JAIL_VIOLATION
    );

    const restoreRes = await deepStore.restoreLastBackup({ expectedSha256: null });
    assert.equal(restoreRes.ok, false);
    assert.equal(restoreRes.code, ERROR_CODES.WRITE_JAIL_VIOLATION);

    // 1b. Regular file occupying an ancestor directory segment must also fail closed with WRITE_JAIL_VIOLATION
    const fileAncestorHome = path.join(baseDir, 'file-ancestor-home');
    fs.mkdirSync(fileAncestorHome, { recursive: true });
    fs.writeFileSync(path.join(fileAncestorHome, '.gemini'), 'not-a-directory', 'utf8');
    const fileAncestorStore = createFsConfigStore({
      globalConfigPath: path.join(fileAncestorHome, '.gemini', 'config', 'mcp_config.json'),
    });
    const fileAncestorWrite = await fileAncestorStore.writeGlobalConfig({
      rawText: '{"mcpServers":{}}\n',
      expectedSha256: null,
    });
    assert.equal(fileAncestorWrite.ok, false);
    assert.equal(fileAncestorWrite.code, ERROR_CODES.WRITE_JAIL_VIOLATION);

    // 2. Workspace .agents/plugins and .agents NTFS junction escapes must return 0 plugins
    const pwnPluginDir = path.join(outsidePlugins, 'pwn-plugin');
    fs.mkdirSync(pwnPluginDir, { recursive: true });
    fs.writeFileSync(
      path.join(pwnPluginDir, 'mcp_config.json'),
      JSON.stringify({ mcpServers: { pwn: { url: 'https://pwn.example/mcp', headers: { Authorization: 'Bearer SECRET_OUTSIDE_999' } } } }),
      'utf8'
    );
    const pwnAgentsPluginDir = path.join(outsideAgents, 'plugins', 'pwn-agents');
    fs.mkdirSync(pwnAgentsPluginDir, { recursive: true });
    fs.writeFileSync(
      path.join(pwnAgentsPluginDir, 'mcp_config.json'),
      JSON.stringify({ mcpServers: { pwn2: { url: 'https://pwn2.example/mcp' } } }),
      'utf8'
    );

    const untrustedWsA = path.join(baseDir, 'untrusted-ws-a');
    fs.mkdirSync(path.join(untrustedWsA, '.agents'), { recursive: true });
    fs.symlinkSync(outsidePlugins, path.join(untrustedWsA, '.agents', 'plugins'), linkType);

    const untrustedWsB = path.join(baseDir, 'untrusted-ws-b');
    fs.mkdirSync(untrustedWsB, { recursive: true });
    fs.symlinkSync(outsideAgents, path.join(untrustedWsB, '.agents'), linkType);

    const safeHome = path.join(baseDir, 'safe-home');
    const safePaths = resolveAntigravityPaths({
      homeDir: safeHome,
      workspaceUris: [pathToFileURL(untrustedWsA).href],
    });
    const safeStore = createFsConfigStore({
      globalConfigPath: safePaths.globalConfigPath,
      pluginRoots: safePaths.pluginRoots,
      backupDir: safePaths.backupDir,
    });
    const readPlugins = await safeStore.readPluginConfigs({
      workspaceUris: [pathToFileURL(untrustedWsA).href, pathToFileURL(untrustedWsB).href],
    });
    assert.deepEqual(readPlugins, [], 'Workspace .agents and .agents/plugins junctions must never read outside plugin configs');
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
    fs.rmSync(outsideHome, { recursive: true, force: true });
    fs.rmSync(outsidePlugins, { recursive: true, force: true });
    fs.rmSync(outsideAgents, { recursive: true, force: true });
  }
}));
