#!/usr/bin/env node
/**
 * Zero-Dependency Deterministic Renderer Assembler (`scripts/build-renderer.mjs`).
 *
 * Assembles the modular SOLID renderer sources (`src/adapters/antigravity/renderer/*.mjs`)
 * into the single browser-executable `AddonManifest.v3` entry script
 * (`bundle/addon-renderer.js`) executed by Extenra (`extenra`, v4.0.0+)
 * (Desktop & Remote Web) inside `(function(addonHost){ ... })(__addonHandle)`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSupportedNodeVersion } from '../src/adapters/node-version-guard.mjs';
import { isUnsafeLocalPath } from '../src/adapters/antigravity/paths.mjs';
import {
  assertSafeLocalFilePath,
  assertSafeOutputTarget,
  assertSafeSingleFileName,
  prepareSafeOutputDir,
  readRegularFileNoFollow,
  resolveSafeLocalDir,
} from './fs-safety.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
export const RENDERER_OUTPUT_PATH = path.join(ROOT_DIR, 'bundle', 'addon-renderer.js');

export const CORE_MODULE_ORDER = Object.freeze([
  'model.mjs',
  'sha256.mjs',
  'ports.mjs',
  'secret-redactor.mjs',
  'collision-detector.mjs',
  'validator.mjs',
  'document-engine.mjs',
  'input-parser.mjs',
  'manager-service.mjs',
]);

export const MODULE_ORDER = Object.freeze([
  'host-config-store.mjs',
  'storage-draft-config-store.mjs',
  'host-runtime.mjs',
  'native-mcp-panel.mjs',
  'addon-styles.mjs',
  'mcp-v3-shell.mjs',
]);

const EXPORT_DECL_PREFIXES = Object.freeze([
  'export const ',
  'export let ',
  'export var ',
  'export async function ',
  'export function ',
  'export class ',
]);

function stripExportDeclKeyword(line) {
  const trimmed = line.trimStart();
  const indent = line.slice(0, line.length - trimmed.length);
  for (const prefix of EXPORT_DECL_PREFIXES) {
    if (trimmed.startsWith(prefix)) {
      return `${indent}${trimmed.slice('export '.length)}`;
    }
  }
  return line;
}

function isImportEndLine(trimmedLine) {
  const fromIdx = trimmedLine.lastIndexOf('from ');
  if (fromIdx === -1) return false;
  const rest = trimmedLine.slice(fromIdx + 5).trim();
  const quote = rest[0];
  if (quote !== "'" && quote !== '"') return false;
  const closeIdx = rest.indexOf(quote, 1);
  if (closeIdx === -1) return false;
  const tail = rest.slice(closeIdx + 1).trim();
  return tail === '' || tail === ';';
}

function stripModuleSyntax(sourceText) {
  const lines = sourceText.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inImport = false;
  let inReExport = false;

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (inImport) {
      if (isImportEndLine(trimmed)) {
        inImport = false;
      }
      continue;
    }
    if (inReExport) {
      if (trimmed.includes('}')) {
        inReExport = false;
      }
      continue;
    }
    if (trimmed.startsWith('import ')) {
      if (!isImportEndLine(trimmed)) {
        inImport = true;
      }
      continue;
    }
    if (trimmed.startsWith('export {') || trimmed.startsWith('export{')) {
      if (!trimmed.includes('}')) {
        inReExport = true;
      }
      continue;
    }
    out.push(stripExportDeclKeyword(line));
  }

  return out.join('\n').trim();
}

/**
 * Deterministically assembles pure core and renderer ESM modules into the `AddonManifest.v3` renderer source.
 *
 * @param {{ rootDir?: string }} [options]
 * @returns {string}
 */
export function assembleRendererSource({ rootDir = ROOT_DIR } = {}) {
  const realRoot = resolveSafeLocalDir(
    rootDir,
    'ERR_RENDERER_UNSAFE_ROOT',
    'ERR_RENDERER_SYMLINK_FORBIDDEN'
  );
  const coreDir = resolveSafeLocalDir(
    path.join(realRoot, 'src', 'core'),
    'ERR_RENDERER_UNSAFE_SOURCE',
    'ERR_RENDERER_SYMLINK_FORBIDDEN'
  );
  const rendererDir = resolveSafeLocalDir(
    path.join(realRoot, 'src', 'adapters', 'antigravity', 'renderer'),
    'ERR_RENDERER_UNSAFE_SOURCE',
    'ERR_RENDERER_SYMLINK_FORBIDDEN'
  );

  const formatSection = (label, dirPath, fileName) => {
    assertSafeSingleFileName(fileName, 'ERR_RENDERER_UNSAFE_SOURCE');
    const safeFilePath = assertSafeLocalFilePath(path.join(dirPath, fileName), {
      unsafeErrCode: 'ERR_RENDERER_UNSAFE_SOURCE',
      notFoundErrCode: 'ERR_RENDERER_MISSING_SOURCE',
      symlinkErrCode: 'ERR_RENDERER_SYMLINK_FORBIDDEN',
    });
    const raw = readRegularFileNoFollow(safeFilePath).toString('utf8');
    const body = stripModuleSyntax(raw);
    return `  // --- module: ${label} ---\n${body
      .split('\n')
      .map((line) => (line.length > 0 ? `  ${line}` : ''))
      .join('\n')}`;
  };

  const sections = [
    ...CORE_MODULE_ORDER.map((fileName) => formatSection(`core/${fileName}`, coreDir, fileName)),
    ...MODULE_ORDER.map((fileName) => formatSection(fileName, rendererDir, fileName)),
  ];

  return [
    '/**',
    ' * AUTO-GENERATED AddonManifest.v3 Renderer Entry (`bundle/addon-renderer.js`).',
    ' * Source of truth: `src/adapters/antigravity/renderer/*.mjs` (run `npm run build:renderer`).',
    ' *',
    ' * Executed by Extenra (`extenra`, v5.0.0+, Desktop & Remote Web) as',
    ' * `(function(addonHost){ ... })(__addonHandle)` with `AddonContextV3` (`apiVersion: 3`).',
    ' * ZERO unsafe DOM sinks, ZERO direct DOM scraping, 100% 3-Tier API-First.',
    ' */',
    '',
    '(function (addonHost) {',
    "  'use strict';",
    '',
    '  if (!addonHost || addonHost.apiVersion !== 3 || !addonHost.ui || !addonHost.storage || !addonHost.lifecycle) {',
    '    return;',
    '  }',
    '',
    sections.join('\n\n'),
    '',
    '  // --- composition root (AddonContextV3 API-First) ---',
    '  const doc = typeof document !== "undefined" ? document : null;',
    '  const win = typeof window !== "undefined" ? window : null;',
    '  const runtime = createHostRuntime({ ctx: addonHost, doc });',
    '  const shell = createMcpV3Shell({ runtime, doc, win });',
    '  const startShell = () => {',
    '    if (!addonHost.lifecycle?.signal?.aborted) {',
    '      shell.start();',
    '    }',
    '  };',
    '  if (doc && doc.readyState === "loading" && typeof addonHost.lifecycle?.whenDomReady === "function") {',
    '    void addonHost.lifecycle.whenDomReady().then(startShell).catch(() => {});',
    '  } else {',
    '    startShell();',
    '  }',
    '})(typeof addonHost !== "undefined" ? addonHost : undefined);',
    '',
  ].join('\n');
}

/**
 * Validates output paths and writes the assembled renderer bundle to disk.
 *
 * @param {{ outputPath?: string, rootDir?: string, nodeVersion?: string }} [options]
 * @returns {{ outputPath: string, bytes: number }}
 */
export function buildRendererFile({
  outputPath = RENDERER_OUTPUT_PATH,
  rootDir = ROOT_DIR,
  nodeVersion = process.versions.node,
} = {}) {
  assertSupportedNodeVersion(nodeVersion);
  if (
    typeof outputPath !== 'string' ||
    isUnsafeLocalPath(outputPath) ||
    outputPath.endsWith('/') ||
    outputPath.endsWith('\\')
  ) {
    throw new Error(`ERR_RENDERER_UNSAFE_OUTPUT:${outputPath}`);
  }
  const fileName = path.basename(outputPath);
  assertSafeSingleFileName(fileName, 'ERR_RENDERER_UNSAFE_OUTPUT');
  const rawParentDir = path.dirname(outputPath);
  const realOutDir = prepareSafeOutputDir(
    rawParentDir,
    'ERR_RENDERER_UNSAFE_OUTPUT',
    'ERR_RENDERER_SYMLINK_FORBIDDEN'
  );
  const safeOutFile = assertSafeOutputTarget(
    realOutDir,
    fileName,
    'ERR_RENDERER_UNSAFE_OUTPUT',
    'ERR_RENDERER_SYMLINK_FORBIDDEN'
  );
  const source = assembleRendererSource({ rootDir });
  fs.writeFileSync(safeOutFile, source, 'utf8');
  return { outputPath: path.resolve(outputPath), bytes: Buffer.byteLength(source, 'utf8') };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assertSupportedNodeVersion();
  const result = buildRendererFile();
  process.stdout.write(`Built ${path.relative(ROOT_DIR, result.outputPath)} (${result.bytes} bytes)\n`);
}
