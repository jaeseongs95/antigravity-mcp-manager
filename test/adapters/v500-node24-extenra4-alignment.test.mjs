import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MIN_NODE_MAJOR,
  MIN_NODE_RANGE,
  assertSupportedNodeVersion,
  checkNodeVersion,
  parseNodeMajor,
} from '../../src/adapters/node-version-guard.mjs';
import { createAntigravityLsInspector } from '../../src/adapters/antigravity/ls-inspector.mjs';
import { startDesktopMcpServer } from '../../src/adapters/antigravity/desktop-server.mjs';
import { workspaceUriToLocalPath } from '../../src/adapters/antigravity/paths.mjs';
import {
  applyDeleteFromDocument,
  applyToggleDisabledToDocument,
  applyUpsertToDocument,
  parseConfigDocument,
} from '../../src/core/document-engine.mjs';
import { parseDeclarativeInput } from '../../src/core/input-parser.mjs';
import { redactUrl } from '../../src/core/secret-redactor.mjs';
import {
  extractUrlFromSpec,
  isLegacySseUrl,
  normalizeSafeOAuthUrl,
  validateServerSpec,
} from '../../src/core/validator.mjs';
import { buildRendererBundle } from '../../scripts/build-renderer.mjs';
import {
  DEFAULT_HOST_LIB_BASE_URL,
  DEFAULT_HOST_LIB_SHA256,
  DEFAULT_HOST_LIB_URL,
  buildUserscriptArtifacts,
  normalizeHostLibUrl,
} from '../../scripts/build-userscript.mjs';
import {
  buildReleaseArtifacts,
  checkReleaseArtifacts,
  packDeterministicTarGz,
  runReleaseArchiveCli,
} from '../../scripts/build-release-archive.mjs';
import { runAllTests } from '../../scripts/run-tests.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('CLI');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

function collectSourceFiles(dirAbs, out = []) {
  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (entry.isFile() && /\.(?:m?js)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

// ============================================================================
// NMCP-TC-076A: Node.js >= 24.0.0 minimum-version policy & fail-fast guards
// ============================================================================
test('NMCP-TC-076A: node-version-guard and all Node CLI/server entry points enforce Node.js >= 24.0.0 fail-fast', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-CLI-0002', async () => {
  assert.equal(MIN_NODE_MAJOR, 24);
  assert.equal(MIN_NODE_RANGE, '>=24.0.0');

  // parseNodeMajor boundary cases
  assert.equal(parseNodeMajor('24.0.0'), 24);
  assert.equal(parseNodeMajor('v24.19.0'), 24);
  assert.equal(parseNodeMajor('25.1.0-nightly'), 25);
  assert.equal(parseNodeMajor('22.18.0'), 22);
  assert.equal(parseNodeMajor(''), null);
  assert.equal(parseNodeMajor('invalid'), null);
  assert.equal(parseNodeMajor('99999999999999999999.0.0'), null);
  assert.equal(parseNodeMajor(null), null);
  assert.equal(parseNodeMajor(undefined), null);
  assert.equal(parseNodeMajor(24), null);

  // checkNodeVersion & assertSupportedNodeVersion
  for (const okVer of ['24.0.0', 'v24.19.0', '24.22.3', '25.0.0']) {
    const res = checkNodeVersion(okVer);
    assert.equal(res.ok, true, `Expected ${okVer} to pass`);
    assert.equal(res.reason, null);
    assert.equal(res.message, null);
    assert.equal(assertSupportedNodeVersion(okVer).ok, true);
  }
  for (const badVer of ['18.20.0', '20.19.0', '22.18.0', '23.11.0', '', 'not-a-semver', null]) {
    const res = checkNodeVersion(badVer);
    assert.equal(res.ok, false, `Expected ${String(badVer)} to fail`);
    assert.equal(res.reason, 'ERR_UNSUPPORTED_NODE_VERSION');
    assert.match(res.message, /Node\.js >= 24\.0\.0/);
    assert.throws(
      () => assertSupportedNodeVersion(badVer),
      (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION' && /24\.0\.0/.test(err.message)
    );
  }
  assert.equal(assertSupportedNodeVersion().ok, true);

  // Fail-fast guards across all build/test/server entry points
  assert.throws(
    () => buildRendererBundle({ nodeVersion: '22.18.0' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION'
  );
  assert.throws(
    () => buildUserscriptArtifacts({ nodeVersion: '22.18.0' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION'
  );
  assert.throws(
    () => buildReleaseArtifacts({ nodeVersion: '22.18.0' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION'
  );
  assert.throws(
    () => checkReleaseArtifacts({ nodeVersion: '22.18.0' }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION'
  );
  assert.throws(
    () => runReleaseArchiveCli(['--check'], { nodeVersion: '22.18.0', log: () => {} }),
    (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION'
  );

  let stderrBuf = '';
  const exitCode = runAllTests([], {
    nodeVersion: '22.18.0',
    stderr: { write: (chunk) => { stderrBuf += String(chunk); } },
  });
  assert.equal(exitCode, 1);
  assert.match(stderrBuf, /ERR_UNSUPPORTED_NODE_VERSION/);

  let unexpectedServer = null;
  try {
    await assert.rejects(
      async () => {
        unexpectedServer = await startDesktopMcpServer({ nodeVersion: '22.18.0' });
      },
      (err) => err && err.code === 'ERR_UNSUPPORTED_NODE_VERSION'
    );
  } finally {
    if (unexpectedServer) {
      await unexpectedServer.close();
    }
  }
}));

// ============================================================================
// NMCP-TC-076B: Node 24 native standard APIs (URL.parse, AbortSignal.timeout/any,
//               crypto.hash, Object.hasOwn, Array.prototype.toSorted) equivalence
// ============================================================================
test('NMCP-TC-076B: Node 24 modernized APIs preserve exact fail-closed validation, abort composition, hashing, and null-proto safety', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-CLI-0003', async () => {
  // 1) URL.parse fail-closed paths across core, adapters, and build scripts
  assert.equal(normalizeSafeOAuthUrl('http://[invalid-url'), null);
  assert.equal(isLegacySseUrl(':::bad-url'), false);
  assert.equal(validateServerSpec({ url: 'http://[bad-host/mcp' }).ok, false);
  assert.equal(parseDeclarativeInput('https://[bad-host/mcp').ok, false);
  assert.equal(redactUrl('http://[invalid?token=secret_123').includes('secret_123'), false);
  assert.equal(workspaceUriToLocalPath(':::bad-uri'), null);
  assert.throws(() => normalizeHostLibUrl(':::bad-url'), /ERR_INVALID_HOST_LIB_URL/);

  // 2) AbortSignal.timeout + AbortSignal.any + pre-aborted + duck-typed external signal cancellation in ls-inspector
  let serverHits = 0;
  const slowServer = http.createServer((_req, res) => {
    serverHits += 1;
    setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{}');
      }
    }, 5000).unref();
  });
  await new Promise((resolve) => slowServer.listen(0, '127.0.0.1', resolve));
  const slowPort = slowServer.address().port;
  try {
    const inspector = createAntigravityLsInspector({
      lsAddress: `127.0.0.1:${slowPort}`,
      csrfToken: 'test-csrf',
      timeoutMs: 2500,
    });

    // Already-aborted native AbortSignal fast path (zero fetchImpl invocations & zero network requests)
    let spyCalls = 0;
    const spyInspector = createAntigravityLsInspector({
      lsAddress: `127.0.0.1:${slowPort}`,
      csrfToken: 'test-csrf',
      fetchImpl: async () => {
        spyCalls += 1;
        return { ok: true, async json() { return {}; } };
      },
    });
    const preAborted = AbortSignal.abort();
    const hitsBeforePre = serverHits;
    const preRes = await inspector.inspectRuntime([], { signal: preAborted });
    const spyPreRes = await spyInspector.inspectRuntime([], { signal: preAborted });
    assert.equal(preRes.available, false);
    assert.equal(spyPreRes.available, false);
    assert.equal(spyCalls, 0);
    assert.equal(serverHits, hitsBeforePre);

    // Native AbortSignal composed via AbortSignal.any()
    const nativeCtrl = new AbortController();
    setTimeout(() => nativeCtrl.abort(), 30).unref();
    const nativeRes = await inspector.inspectRuntime([], { signal: nativeCtrl.signal });
    assert.equal(nativeRes.available, false);

    // Duck-typed mock signal fallback + guaranteed listener removal
    const listeners = [];
    let removedCount = 0;
    const mockSignal = {
      aborted: false,
      addEventListener(_ev, fn) {
        listeners.push(fn);
      },
      removeEventListener(_ev, fn) {
        const idx = listeners.indexOf(fn);
        if (idx !== -1) {
          listeners.splice(idx, 1);
          removedCount += 1;
        }
      },
    };
    setTimeout(() => {
      mockSignal.aborted = true;
      for (const fn of [...listeners]) fn();
    }, 30).unref();
    const duckRes = await inspector.inspectRuntime([], { signal: mockSignal });
    assert.equal(duckRes.available, false);
    assert.ok(removedCount >= 1, 'Duck-typed signal listeners must be removed in finally');

    // Timeout-only AbortSignal.timeout() path
    const fastTimeoutInspector = createAntigravityLsInspector({
      lsAddress: `127.0.0.1:${slowPort}`,
      csrfToken: 'test-csrf',
      timeoutMs: 30,
    });
    const timedOutRes = await fastTimeoutInspector.inspectRuntime([]);
    assert.equal(timedOutRes.available, false);
  } finally {
    await new Promise((resolve) => slowServer.close(resolve));
  }

  // 3) crypto.hash + toSorted deterministic tar.gz equivalence
  const tarA = packDeterministicTarGz([
    { path: 'pkg/z.txt', data: Buffer.from('zeta', 'utf8') },
    { path: 'pkg/a.txt', data: Buffer.from('alpha', 'utf8') },
  ]);
  const tarB = packDeterministicTarGz([
    { path: 'pkg/a.txt', data: Buffer.from('alpha', 'utf8') },
    { path: 'pkg/z.txt', data: Buffer.from('zeta', 'utf8') },
  ]);
  assert.equal(crypto.hash('sha256', tarA, 'hex'), crypto.hash('sha256', tarB, 'hex'));

  // 4) Object.hasOwn null-prototype safety
  const nullProtoSpec = Object.assign(Object.create(null), { url: 'https://mcp.example/mcp' });
  assert.deepEqual(extractUrlFromSpec(nullProtoSpec), { url: 'https://mcp.example/mcp', key: 'url' });
  assert.equal(validateServerSpec(nullProtoSpec).ok, true);
  const parsedDoc = await parseConfigDocument('{"mcpServers":{"srv":{"url":"https://mcp.example/mcp"}}}', true);
  assert.ok(applyUpsertToDocument(parsedDoc, { name: 'srv', originalName: 'srv', spec: nullProtoSpec }).includes('https://mcp.example/mcp'));
  assert.ok(applyToggleDisabledToDocument(parsedDoc, 'srv', true).includes('"disabled": true'));
  assert.equal(applyToggleDisabledToDocument(parsedDoc, 'toString', true), null);
  assert.equal(applyDeleteFromDocument(parsedDoc, 'toString'), null);
}));

// ============================================================================
// NMCP-TC-076C: Node >=24.0.0, Extenra v6.1.0 pinning, docs & JSDoc alignment
// ============================================================================
test('NMCP-TC-076C: Node >=24.0.0 metadata, Extenra v6.1.0 pins, CI workflow, bilingual docs, SECURITY, and 100% JSDoc coverage stay aligned', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-CLI-0004', () => {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const lockPkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package-lock.json'), 'utf8'));
  const pluginJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'plugin.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'addon-manifest.json'), 'utf8'));

  assert.equal(rootPkg.version, '7.1.0');
  assert.equal(rootPkg.engines.node, '>=24.0.0');
  assert.equal(lockPkg.version, rootPkg.version);
  assert.equal(lockPkg.packages[''].version, rootPkg.version);
  assert.equal(lockPkg.packages[''].engines.node, '>=24.0.0');
  assert.equal(pluginJson.version, rootPkg.version);
  assert.equal(manifest.version, rootPkg.version);
  assert.equal(manifest.schemaVersion, 4);
  assert.equal(manifest.compatibility.minHostVersion, '6.1.0');

  // Extenra v6.1.0 Userscript @require SRI pin
  assert.equal(
    DEFAULT_HOST_LIB_BASE_URL,
    'https://github.com/jaeseongs95/extenra/releases/download/v6.1.0/antigravity-remote-host.lib.js'
  );
  assert.equal(
    DEFAULT_HOST_LIB_SHA256,
    '5ae561fcc73a8e09ac5b8e0307d59f648c54e0865bd7c4740b04bd549d3d7a44'
  );
  assert.equal(DEFAULT_HOST_LIB_URL, `${DEFAULT_HOST_LIB_BASE_URL}#sha256=${DEFAULT_HOST_LIB_SHA256}`);

  // CI workflow pinned to Node 24, 40-char commit SHAs, and Extenra v6.1.0
  const ciYml = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ciYml, /node-version:\s*'24'/);
  assert.doesNotMatch(ciYml, /node-version:\s*'(?:18|20|22)'/);
  assert.match(ciYml, /actions\/checkout@[a-f0-9]{40}/);
  assert.match(ciYml, /actions\/setup-node@[a-f0-9]{40}/);
  assert.match(ciYml, /persist-credentials:\s*false/);
  assert.match(ciYml, /3449efd94fbc5254d774ec5e8c118b2b2bc58f83/);
  assert.match(ciYml, /ag-addon\.js"\s+check\s+--policy\s+1\s+--format\s+json/);

  // Primary bilingual docs & security policy synchronized to Node 24 / Extenra v6.1.0 / 7.1.x
  for (const rel of [
    'README.md',
    'README.ko.md',
    'docs/guides/installation.md',
    'docs/guides/installation.ko.md',
    'docs/reference/configuration.md',
    'docs/reference/configuration.ko.md',
  ]) {
    const doc = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.match(doc, /24\.0\.0/, `${rel} must document Node.js 24.0.0+ requirement`);
    assert.doesNotMatch(doc, /Node\.js\s*`?(?:>=\s*)?22\.0\.0`?/i, `${rel} must not retain stale Node 22 prerequisite`);
  }
  for (const rel of [
    'README.md',
    'README.ko.md',
    'docs/guides/installation.md',
    'docs/guides/installation.ko.md',
    'docs/reference/configuration.md',
    'docs/reference/configuration.ko.md',
    'docs/tutorials/getting-started.md',
    'docs/tutorials/getting-started.ko.md',
    'docs/architecture/overview.md',
    'docs/architecture/overview.ko.md',
  ]) {
    const doc = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.match(doc, /6\.1\.0/, `${rel} must document Extenra 6.1.0 requirement`);
  }
  for (const rel of ['SECURITY.md', 'SECURITY.ko.md']) {
    const sec = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.match(sec, /`7\.1\.x`/);
    assert.match(sec, /`< 7\.1\.0`/);
  }

  // 100% JSDoc type contract coverage across all src/ and scripts/ modules
  const allModules = [
    ...collectSourceFiles(path.join(ROOT_DIR, 'src')),
    ...collectSourceFiles(path.join(ROOT_DIR, 'scripts')),
  ];
  assert.ok(allModules.length >= 27, `Expected at least 27 source/script modules, found ${allModules.length}`);
  for (const absPath of allModules) {
    const content = fs.readFileSync(absPath, 'utf8');
    const rel = path.relative(ROOT_DIR, absPath);
    assert.match(
      content,
      /@(?:param|returns|typedef|type)\b/,
      `${rel} must include structured JSDoc type annotations`
    );
    // Non-vacuous check: every exported function/class declaration must be immediately preceded by a real /** ... */ JSDoc block (not plain /* ... */)
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (/^export\s+(?:async\s+)?(?:function|class)\s+([A-Za-z0-9_$]+)/.test(lines[i])) {
        let j = i - 1;
        while (j >= 0 && lines[j].trim() === '') j -= 1;
        let hasJsDoc = false;
        if (j >= 0 && lines[j].trim().endsWith('*/')) {
          let k = j;
          while (k >= 0) {
            const t = lines[k].trim();
            if (t.startsWith('/*')) {
              hasJsDoc = t.startsWith('/**') && !t.startsWith('/***');
              break;
            }
            k -= 1;
          }
        }
        assert.ok(
          hasJsDoc,
          `${rel}:${i + 1} exported declaration must be preceded by a /** ... */ JSDoc block`
        );
      }
    }
  }
}));
