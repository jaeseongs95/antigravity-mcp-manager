#!/usr/bin/env node
/**
 * Deterministic Cross-OS Recursive Test Runner (`scripts/run-tests.mjs`).
 * Discovers `test/**\/*.test.mjs` in sorted lexicographic order and runs `node --test`
 * with bounded default concurrency (`--test-concurrency=2`) so headless Chromium CDP
 * suites do not starve CPU/IPC on 2–4 vCPU CI containers.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkNodeVersion } from '../src/adapters/node-version-guard.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const TEST_ROOT = path.join(ROOT_DIR, 'test');

function compareAscii(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Recursively discovers `*.test.mjs` files under `dir` in deterministic ASCII lexicographic order.
 *
 * @param {string} dir
 * @returns {string[]}
 */
export function collectTestFiles(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err?.code === 'ENOENT') return [];
    throw err;
  }
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTestFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.test.mjs')) {
      files.push(full);
    }
  }
  return files.toSorted(compareAscii);
}

/**
 * Runs the full recursive `node --test` suite with bounded concurrency after enforcing Node.js `>= 24.0.0`.
 *
 * @param {string[]} [extraArgs=process.argv.slice(2)]
 * @param {{ testRoot?: string, env?: NodeJS.ProcessEnv, stdio?: import('node:child_process').StdioOptions, nodeVersion?: string, stderr?: { write: (chunk: string) => unknown } }} [options]
 * @returns {number}
 */
export function runAllTests(extraArgs = process.argv.slice(2), options = {}) {
  const stderr = options.stderr || process.stderr;
  const verCheck = checkNodeVersion(options.nodeVersion);
  if (!verCheck.ok) {
    stderr.write(`${verCheck.reason}: ${verCheck.message}\n`);
    return 1;
  }
  const testRoot = options.testRoot ? path.resolve(options.testRoot) : TEST_ROOT;
  const childEnv = options.env || process.env;
  const stdio = options.stdio || 'inherit';
  const testFiles = collectTestFiles(testRoot);
  if (testFiles.length === 0) {
    stderr.write(`No *.test.mjs files found under ${testRoot}\n`);
    return 1;
  }

  const hasConcurrencyFlag = extraArgs.some((arg) => arg === '--test-concurrency' || arg.startsWith('--test-concurrency='));
  const nodeArgs = ['--test', ...(hasConcurrencyFlag ? [] : ['--test-concurrency=2']), ...extraArgs, ...testFiles];

  const res = spawnSync(process.execPath, nodeArgs, {
    cwd: ROOT_DIR,
    stdio,
    env: childEnv,
  });

  if (res.error) {
    stderr.write(`${res.error.stack || res.error}\n`);
    return 1;
  }
  return typeof res.status === 'number' ? res.status : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(runAllTests());
}
