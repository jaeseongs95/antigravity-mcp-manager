#!/usr/bin/env node
/**
 * Zero-Dependency Deterministic Renderer Assembler (`scripts/build-renderer.mjs`).
 *
 * Assembles the modular SOLID renderer sources (`src/adapters/antigravity/renderer/*.mjs`)
 * into the single browser-executable `AddonManifest.v3` entry script
 * (`bundle/addon-renderer.js`) executed by Extenra (`extenra`, v3.7.0+)
 * (Desktop & Remote Web) inside `(function(addonHost){ ... })(__addonHandle)`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const CORE_SRC_DIR = path.join(ROOT_DIR, 'src', 'core');
const RENDERER_SRC_DIR = path.join(ROOT_DIR, 'src', 'adapters', 'antigravity', 'renderer');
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

export function assembleRendererSource() {
  const formatSection = (label, fullPath) => {
    const raw = fs.readFileSync(fullPath, 'utf8');
    const body = stripModuleSyntax(raw);
    return `  // --- module: ${label} ---\n${body
      .split('\n')
      .map((line) => (line.length > 0 ? `  ${line}` : ''))
      .join('\n')}`;
  };

  const sections = [
    ...CORE_MODULE_ORDER.map((fileName) => formatSection(`core/${fileName}`, path.join(CORE_SRC_DIR, fileName))),
    ...MODULE_ORDER.map((fileName) => formatSection(fileName, path.join(RENDERER_SRC_DIR, fileName))),
  ];

  return [
    '/**',
    ' * AUTO-GENERATED AddonManifest.v3 Renderer Entry (`bundle/addon-renderer.js`).',
    ' * Source of truth: `src/adapters/antigravity/renderer/*.mjs` (run `npm run build:renderer`).',
    ' *',
    ' * Executed by Extenra (`extenra`, v3.7.0+, Desktop & Remote Web) as',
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
    '    void addonHost.lifecycle.whenDomReady().then(startShell);',
    '  } else {',
    '    startShell();',
    '  }',
    '})(typeof addonHost !== "undefined" ? addonHost : undefined);',
    '',
  ].join('\n');
}

export function buildRendererFile({ outputPath = RENDERER_OUTPUT_PATH } = {}) {
  const resolvedPath = path.resolve(outputPath);
  const source = assembleRendererSource();
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  fs.writeFileSync(resolvedPath, source, 'utf8');
  return { outputPath: resolvedPath, bytes: Buffer.byteLength(source, 'utf8') };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = buildRendererFile();
  process.stdout.write(`Built ${path.relative(ROOT_DIR, result.outputPath)} (${result.bytes} bytes)\n`);
}
