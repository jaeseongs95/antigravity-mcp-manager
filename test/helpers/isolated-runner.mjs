import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { DANGEROUS_ENV_KEYS } from '../../src/core/model.mjs';

const req = createRequire(import.meta.url);

function buildSanitizedChildEnv() {
  const env = {};
  for (const [key, val] of Object.entries(process.env)) {
    if (val === undefined) continue;
    if (DANGEROUS_ENV_KEYS.has(key.toUpperCase())) continue;
    env[key] = val;
  }
  return env;
}

/**
 * Executes a generated Userscript inside an isolated Node child process (no dynamic eval or VM context).
 *
 * @param {string} userscriptSource
 * @returns {{ registered: Array<Record<string, unknown>>, bootCount: number }}
 */
export function runUserscriptInChildProcess(userscriptSource) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-us-run-'));
  const userJsPath = path.join(tmpDir, 'addon.user.cjs');
  const runnerPath = path.join(tmpDir, 'runner.cjs');
  const runnerCode = `'use strict';
const registered = [];
let bootCount = 0;
globalThis.__addonHostRemoteRuntime = {
  registerAddon(desc) {
    registered.push(desc);
    return { ok: true };
  },
  bootRemoteWebHost() {
    bootCount += 1;
    return Promise.resolve({ ok: true });
  },
};
require(process.argv[2]);
const out = registered.map((desc) => ({
  pluginMeta: desc.pluginMeta,
  rendererBundleSha256: desc.rendererBundleSha256,
  entryKey: desc.entryKey,
  registerModulesType: typeof desc.registerModules,
  runType: typeof desc.run,
}));
process.stdout.write(JSON.stringify({ registered: out, bootCount }));
`;
  try {
    fs.writeFileSync(userJsPath, String(userscriptSource || ''), 'utf8');
    fs.writeFileSync(runnerPath, runnerCode, 'utf8');
    const res = spawnSync(process.execPath, [runnerPath, userJsPath], {
      encoding: 'utf8',
      windowsHide: true,
      env: buildSanitizedChildEnv(),
    });
    if (res.error) {
      throw res.error;
    }
    if (res.status !== 0) {
      throw new Error(`Isolated userscript run failed (${res.status}): ${res.stderr || res.stdout}`);
    }
    return JSON.parse(res.stdout);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Loads a pure self-contained CommonJS expression file (no dynamic eval or VM context) and clears it from the require cache.
 *
 * @param {string} cjsSource
 * @returns {unknown}
 */
export function loadPureCjsModule(cjsSource) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-cjs-load-'));
  const modPath = path.join(tmpDir, 'module.cjs');
  try {
    fs.writeFileSync(modPath, `'use strict';\n${String(cjsSource || '')}\n`, 'utf8');
    return req(modPath);
  } finally {
    delete req.cache[modPath];
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
