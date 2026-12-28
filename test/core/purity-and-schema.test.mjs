import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { sha256Hex } from '../../src/core/sha256.mjs';
import { validateServerName, validateServerSpec } from '../../src/core/validator.mjs';
import { REDACTED_MASK, redactErrorMessage, redactServerSpec, redactUrl } from '../../src/core/secret-redactor.mjs';
import { parseDeclarativeInput } from '../../src/core/input-parser.mjs';
import { detectCollisions } from '../../src/core/collision-detector.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('UNIT');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CORE_DIR = path.resolve(__dirname, '../../src/core');

test('NMCP-TC-001: src/core/** is 100% vendor-independent and free of Node/DOM/Sidecar/host/framework imports', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0020', () => {
  const files = fs.readdirSync(CORE_DIR).filter((f) => f.endsWith('.mjs')).sort();
  assert.equal(files.length, 9);

  const bannedModulePattern =
    '(?:node:|fs|path|os|child_process|http|https|net|sidecar_sdk|electron|react(?:\\/|\\b)|@?angular(?:\\/|\\b))';
  const bannedStaticImportRe = new RegExp(`from\\s+['"]${bannedModulePattern}`, 'i');
  const bannedDynamicImportRe = new RegExp(`\\b(?:import|require)\\s*\\(\\s*['"]${bannedModulePattern}`, 'i');
  const bannedRequireRe = /\brequire\s*\(/;
  const bannedVendorRe =
    /\b(?:antigravity|sidecar_sdk|electron|react|__reactFiber|angular|__ngContext__|child_process)\b/i;
  const bannedDomGlobalRe = /(?<![./-])\b(?:window|document|localStorage|sessionStorage)\b(?!-)/;

  // Self-verify detectors catch dynamic imports, require(), and framework imports
  assert.equal(bannedDynamicImportRe.test("await import('node:fs')"), true);
  assert.equal(bannedDynamicImportRe.test("require('child_process')"), true);
  assert.equal(bannedStaticImportRe.test("import React from 'react'"), true);
  assert.equal(bannedStaticImportRe.test("import { Component } from '@angular/core'"), true);
  assert.equal(bannedRequireRe.test("const x = require('./a')"), true);

  for (const file of files) {
    const src = fs.readFileSync(path.join(CORE_DIR, file), 'utf8');
    // Strip block & line comments for pure code inspection
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    assert.equal(bannedStaticImportRe.test(codeOnly), false, `Banned static import in src/core/${file}`);
    assert.equal(bannedDynamicImportRe.test(codeOnly), false, `Banned dynamic import/require in src/core/${file}`);
    assert.equal(bannedRequireRe.test(codeOnly), false, `Banned CommonJS require() in src/core/${file}`);
    assert.equal(bannedVendorRe.test(codeOnly), false, `Banned vendor/host/framework identifier in src/core/${file}`);
    assert.equal(bannedDomGlobalRe.test(codeOnly), false, `Banned DOM/storage global in src/core/${file}`);
  }
}));

test('NMCP-TC-002: sha256Hex (Web Crypto standard API) matches Node crypto FIPS 180-4 across ASCII, Korean UTF-8, and emoji surrogate pairs', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0021', async () => {
  const samples = ['', 'abc', '한글 MCP 설정 🚀\n{"mcpServers":{}}'];
  for (const s of samples) {
    const expected = crypto.hash('sha256', s, 'hex');
    assert.equal(await sha256Hex(s), expected);
  }
}));

test('NMCP-TC-003: validator enforces Stdio & Streamable HTTP invariants, blocks dangerous env, prototype keys, and cleartext HTTP auth', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0022', () => {
  assert.equal(validateServerName('my-mcp_1.0').ok, true);
  assert.equal(validateServerName('__proto__').ok, false);
  assert.equal(validateServerName('constructor').ok, false);
  assert.equal(validateServerName('  bad  ').ok, false);

  // Dual transport rejected
  const dual = validateServerSpec({ command: 'node', url: 'https://mcp.example.com/mcp' });
  assert.equal(dual.ok, false);

  // Dangerous env key hard-blocked
  const badEnv = validateServerSpec({ command: 'node', args: ['srv.js'], env: { NODE_OPTIONS: '--require evil.js' } });
  assert.equal(badEnv.ok, false);

  // PATH triggers warning + requiresStdioConfirmation
  const pathEnv = validateServerSpec({ command: 'node', args: ['srv.js'], env: { PATH: '/usr/bin' } });
  assert.equal(pathEnv.ok, true);
  assert.equal(pathEnv.requiresStdioConfirmation, true);
  assert.ok(pathEnv.warnings.length >= 1);

  // Cleartext http:// with Authorization header on non-loopback blocked
  const badHttp = validateServerSpec({
    url: 'http://api.example.com/mcp',
    headers: { Authorization: 'Bearer secret123' },
  });
  assert.equal(badHttp.ok, false);

  // Cleartext http:// with sensitive query token on non-loopback blocked
  const badHttpQuery = validateServerSpec({
    url: 'http://api.example.com/mcp?api_key=secret123',
  });
  assert.equal(badHttpQuery.ok, false);

  // Loopback http:// with Authorization allowed
  const loopbackHttp = validateServerSpec({
    url: 'http://127.0.0.1:8080/mcp',
    headers: { Authorization: 'Bearer local-dev' },
  });
  assert.equal(loopbackHttp.ok, true);

  // Embedded credentials in URL blocked
  const embeddedCred = validateServerSpec({ url: 'https://user:pass@mcp.example.com/mcp' });
  assert.equal(embeddedCred.ok, false);

  // Case-insensitive duplicate headers rejected
  const dupHeader = validateServerSpec({
    url: 'https://mcp.example.com/mcp',
    headers: { Authorization: 'Bearer a', authorization: 'Bearer b' },
  });
  assert.equal(dupHeader.ok, false);

  // CRLF & NUL injection defense in command, args, and HTTP headers
  assert.equal(validateServerSpec({ command: 'node\r\nevil' }).ok, false);
  assert.equal(validateServerSpec({ command: 'node\nevil' }).ok, false);
  assert.equal(validateServerSpec({ command: 'node\0evil' }).ok, false);
  assert.equal(validateServerSpec({ command: '   ' }).ok, false);
  assert.equal(validateServerSpec({ command: 'node', args: 'not-array' }).ok, false);
  assert.equal(validateServerSpec({ command: 'node', args: [123] }).ok, false);
  assert.equal(validateServerSpec({ command: 'node', args: ['ok.js', 'evil\0arg'] }).ok, false);
  assert.equal(
    validateServerSpec({ url: 'https://mcp.example.com/mcp', headers: { 'X-Custom': 'val\r\nInjected: 1' } }).ok,
    false
  );
  assert.equal(
    validateServerSpec({ url: 'https://mcp.example.com/mcp', headers: { 'X-Custom': 'val\0null' } }).ok,
    false
  );
  assert.equal(
    validateServerSpec({ url: 'https://mcp.example.com/mcp', headers: { 'Bad Header': 'val' } }).ok,
    false
  );
  assert.equal(
    validateServerSpec({ url: 'https://mcp.example.com/mcp', headers: { 'X-Num': 123 } }).ok,
    false
  );
  assert.equal(validateServerSpec({ url: 'https://mcp.example.com/mcp', headers: ['bad'] }).ok, false);

  // Prototype-pollution key defense across server name, spec root, env, and headers
  assert.equal(validateServerName('prototype').ok, false);
  assert.equal(validateServerSpec(JSON.parse('{"__proto__":{"polluted":true},"url":"https://mcp.example.com/mcp"}')).ok, false);
  assert.equal(validateServerSpec({ constructor: {}, url: 'https://mcp.example.com/mcp' }).ok, false);
  assert.equal(validateServerSpec({ prototype: {}, url: 'https://mcp.example.com/mcp' }).ok, false);
  assert.equal(
    validateServerSpec({ command: 'node', env: JSON.parse('{"__proto__":"evil"}') }).ok,
    false
  );
  assert.equal(
    validateServerSpec({ command: 'node', env: { constructor: 'evil' } }).ok,
    false
  );
  assert.equal(
    validateServerSpec({ command: 'node', env: { prototype: 'evil' } }).ok,
    false
  );
  assert.equal(
    validateServerSpec({ url: 'https://mcp.example.com/mcp', headers: JSON.parse('{"__proto__":"evil"}') }).ok,
    false
  );
  assert.equal(
    validateServerSpec({ url: 'https://mcp.example.com/mcp', headers: { constructor: 'evil' } }).ok,
    false
  );
  assert.equal(
    validateServerSpec({ url: 'https://mcp.example.com/mcp', headers: { prototype: 'evil' } }).ok,
    false
  );

  // Additional env / disabledTools / loopback / plain http warning invariants
  assert.equal(validateServerSpec({ command: 'node', env: 'not-obj' }).ok, false);
  assert.equal(validateServerSpec({ command: 'node', env: { '123INVALID': 'x' } }).ok, false);
  assert.equal(validateServerSpec({ command: 'node', env: { GOOD_KEY: 123 } }).ok, false);
  assert.equal(validateServerSpec({ command: 'node', env: { LD_PRELOAD: '/tmp/a.so' } }).ok, false);
  assert.equal(validateServerSpec({ url: 'https://mcp.example.com/mcp', disabledTools: 'not-array' }).ok, false);
  assert.equal(validateServerSpec({ url: 'https://mcp.example.com/mcp', disabledTools: [''] }).ok, false);
  assert.equal(
    validateServerSpec({ url: 'http://[::1]:8080/mcp', headers: { Authorization: 'Bearer local' } }).ok,
    true
  );
  const plainHttpNoAuth = validateServerSpec({ url: 'http://plain.example.com/mcp' });
  assert.equal(plainHttpNoAuth.ok, true);
  assert.ok(plainHttpNoAuth.warnings.some((w) => w.includes('unencrypted http://')));
}));

test('NMCP-TC-004: secret-redactor masks env, headers, URL credentials, and error tokens', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0023', () => {
  const redacted = redactServerSpec({
    url: 'https://user:secret@mcp.example.com/mcp?api_key=abc123&mode=read',
    headers: { Authorization: 'Bearer top-secret' },
    env: { DB_PASS: 'hunter2', EMPTY: '' },
  });
  assert.equal(redacted.headers.Authorization, REDACTED_MASK);
  assert.equal(redacted.env.DB_PASS, REDACTED_MASK);
  assert.equal(redacted.env.EMPTY, '');
  assert.equal(redacted.url.includes('secret'), false);
  assert.equal(redacted.url.includes('abc123'), false);
  assert.equal(redactUrl('https://mcp.example.com/mcp?token=xyz').includes('xyz'), false);
  assert.equal(redactErrorMessage('Failed with Bearer sk-live-9999').includes('sk-live-9999'), false);
}));

test('NMCP-TC-005: declarative Smart Paste parses JSON/URL, normalizes serverUrl, warns on legacy /sse, and rejects raw shell strings', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0024', () => {
  // Raw shell string rejected
  const shellRes = parseDeclarativeInput('npx -y @modelcontextprotocol/server-memory');
  assert.equal(shellRes.ok, false);
  assert.equal(shellRes.sourceKind, 'rejected_shell');

  // Streamable HTTP URL
  const urlRes = parseDeclarativeInput('https://mcp.example.com/mcp');
  assert.equal(urlRes.ok, true);
  assert.equal(urlRes.entries.length, 1);
  assert.equal(urlRes.entries[0].spec.url, 'https://mcp.example.com/mcp');
  assert.equal(urlRes.entries[0].legacySseDetected, false);

  // Legacy SSE URL detected with editable mcp-remote preview
  const sseRes = parseDeclarativeInput('https://legacy.example.com/sse');
  assert.equal(sseRes.ok, true);
  assert.equal(sseRes.entries[0].legacySseDetected, true);
  assert.deepEqual(sseRes.entries[0].mcpRemotePreview, {
    command: 'npx',
    args: ['-y', 'mcp-remote', 'https://legacy.example.com/sse'],
  });

  // serverUrl normalized to url in mcpServers map
  const jsonRes = parseDeclarativeInput(JSON.stringify({
    mcpServers: {
      docs: { serverUrl: 'https://docs.example.com/mcp' },
    },
  }));
  assert.equal(jsonRes.ok, true);
  assert.equal(jsonRes.entries[0].name, 'docs');
  assert.equal(jsonRes.entries[0].spec.url, 'https://docs.example.com/mcp');
  assert.equal(jsonRes.entries[0].spec.serverUrl, undefined);
}));

test('NMCP-TC-006: collision-detector flags case-insensitive global duplicates and global-vs-plugin collisions', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-UNIT-0025', () => {
  const res = detectCollisions(
    ['GitHub', 'github', 'linear'],
    [{ name: 'Linear', pluginName: 'Linear Official', pluginDir: 'linear' }]
  );
  assert.equal(res.globalCaseDuplicates.length, 1);
  assert.equal(res.pluginCollisions.length, 1);
  assert.equal(res.pluginCollisions[0].globalName, 'linear');
  assert.equal(res.pluginCollisions[0].pluginDir, 'linear');
}));
