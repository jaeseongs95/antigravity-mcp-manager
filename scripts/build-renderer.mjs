#!/usr/bin/env node
/**
 * Zero-Dependency Deterministic Modular Renderer Bundle Builder (`scripts/build-renderer.mjs`).
 *
 * Compiles the SOLID ESM domain & renderer modules (`src/core/*.mjs` and
 * `src/adapters/antigravity/renderer/*.mjs`) into a deterministic multi-file CommonJS
 * `AddonManifest.v4` renderer bundle under `bundle/renderer/` (`entryFile: "index.js"`,
 * `format: "cjs"`) for Extenra v6.1.0+ (Desktop Isolated World 998 & Remote Web).
 *
 * Guarantees:
 * - Zero runtime npm dependencies (Node 24+ built-ins only).
 * - Exact domain-separated Merkle SHA-256 parity with Extenra v6.1.0 `computeRendererBundleSha256`.
 * - Non-executing `node --check` syntax validation and raw breakout-sequence rejection on every module.
 * - Windows/POSIX symlink & NTFS junction confinement via `scripts/fs-safety.mjs`.
 */

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSupportedNodeVersion } from '../src/adapters/node-version-guard.mjs';
import { isUnsafeLocalPath } from '../src/adapters/antigravity/paths.mjs';
import {
  assertSafeLocalDirPath,
  assertSafeLocalFilePath,
  assertSafeOutputTarget,
  assertSafeSingleFileName,
  lstatSafeNoFollow,
  prepareSafeOutputDir,
  readRegularFileNoFollow,
  resolveSafeLocalDir,
  writeFileAtomicSafe,
} from './fs-safety.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const RENDERER_BUNDLE_ROOT_REL = 'bundle/renderer';
export const RENDERER_BUNDLE_ENTRY_FILE = 'index.js';
export const RENDERER_BUNDLE_FORMAT = 'cjs';
export const RENDERER_BUNDLE_DIR = path.join(ROOT_DIR, 'bundle', 'renderer');

const FORBIDDEN_RAW_SOURCE_RE = /[\u2028\u2029]|<\/script|<!--|-->/i;
const EXPORT_DECL_RE = /^export\s+(?:const|async\s+function|function|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/;

/**
 * Validates CommonJS module syntax inside a wrapped parameter list using non-executing `node --check`.
 *
 * @param {string} source
 * @param {readonly string[]} params
 * @param {string} label
 * @returns {void}
 */
export function checkWrappedFunctionSyntaxWithNode(source, params, label) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-modcheck-'));
  const tmpFile = path.join(tmpDir, 'module-check.cjs');
  const wrapped = `'use strict';\n(function(${params.join(', ')}) {\n${String(source || '')}\n});\n`;
  try {
    fs.writeFileSync(tmpFile, wrapped, 'utf8');
    const res = spawnSync(process.execPath, ['--check', tmpFile], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (res.error) {
      throw new Error(`ERR_BUNDLE_SYNTAX_INVALID:${label}:${res.error.message || String(res.error)}`, { cause: res.error });
    }
    if (res.status !== 0) {
      const detail = String(res.stderr || res.stdout || `exit ${res.status}`).trim();
      throw new Error(`ERR_BUNDLE_SYNTAX_INVALID:${label}:${detail}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Validates multiple CommonJS module bodies in a single non-executing `node --check` subprocess,
 * falling back to per-entry checking only on failure to identify the exact offending module label.
 *
 * @param {readonly { source: string, params: readonly string[], label: string }[]} entries
 * @returns {void}
 */
export function checkWrappedFunctionsSyntaxWithNode(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return;
  if (entries.length === 1) {
    const only = entries[0];
    checkWrappedFunctionSyntaxWithNode(only.source, only.params, only.label);
    return;
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-batchcheck-'));
  const tmpFile = path.join(tmpDir, 'bundle-batch-check.cjs');
  const combined = entries
    .map((entry) => `(function(${entry.params.join(', ')}) {\n${String(entry.source || '')}\n});`)
    .join('\n\n');
  try {
    fs.writeFileSync(tmpFile, `'use strict';\n${combined}\n`, 'utf8');
    const res = spawnSync(process.execPath, ['--check', tmpFile], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (!res.error && res.status === 0) {
      return;
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  for (const entry of entries) {
    checkWrappedFunctionSyntaxWithNode(entry.source, entry.params, entry.label);
  }
}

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
  'native-panel-i18n.mjs',
  'native-panel-dom.mjs',
  'native-panel-views.mjs',
  'native-mcp-panel.mjs',
  'addon-styles.mjs',
  'mcp-v3-shell.mjs',
]);

export const RENDERER_JSON_MODULES = Object.freeze(['native-panel-i18n.json']);

function compareAscii(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function mapImportSpecifier(rawSpec, layer) {
  const spec = String(rawSpec || '').trim();
  if (layer === 'renderer' && spec.startsWith('./') && spec.endsWith('.json')) {
    return spec;
  }
  if (!spec.endsWith('.mjs')) {
    throw new Error(`ERR_RENDERER_UNSUPPORTED_IMPORT:${layer}:${spec}`);
  }
  if (layer === 'core') {
    if (!spec.startsWith('./')) {
      throw new Error(`ERR_RENDERER_UNSUPPORTED_IMPORT:${layer}:${spec}`);
    }
    return `${spec.slice(0, -4)}.js`;
  }
  if (layer === 'renderer') {
    if (spec.startsWith('../../../core/')) {
      return `../core/${spec.slice('../../../core/'.length, -4)}.js`;
    }
    if (spec.startsWith('./')) {
      return `${spec.slice(0, -4)}.js`;
    }
  }
  throw new Error(`ERR_RENDERER_UNSUPPORTED_IMPORT:${layer}:${spec}`);
}

function parseNamedBindings(rawList) {
  const bindings = [];
  const items = rawList.split(',');
  for (const rawItem of items) {
    const trimmed = rawItem.trim();
    if (!trimmed) continue;
    const asMatch = /^([A-Za-z_$][A-Za-z0-9_$]*)\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(trimmed);
    if (asMatch) {
      bindings.push({ imported: asMatch[1], local: asMatch[2] });
    } else if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(trimmed)) {
      bindings.push({ imported: trimmed, local: trimmed });
    } else {
      throw new Error(`ERR_RENDERER_UNSUPPORTED_BINDING:${trimmed}`);
    }
  }
  return bindings;
}

function emitRequireStatement(importBlock, layer) {
  const compact = importBlock.replace(/\s+/g, ' ').trim();
  const jsonDefaultMatch =
    /^import\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s*(['"])([^'"]+\.json)\2(?:\s+with\s*\{\s*type\s*:\s*['"]json['"]\s*})?\s*;?$/.exec(
      compact
    );
  if (jsonDefaultMatch) {
    const localName = jsonDefaultMatch[1];
    const cjsSpec = mapImportSpecifier(jsonDefaultMatch[3], layer);
    return `const ${localName} = require(${JSON.stringify(cjsSpec)});`;
  }
  const match = /^import\s*\{([^}]*)}\s*from\s*(['"])([^'"]+)\2\s*;?$/.exec(compact);
  if (!match) {
    throw new Error(`ERR_RENDERER_UNSUPPORTED_IMPORT_SYNTAX:${compact}`);
  }
  const bindings = parseNamedBindings(match[1]);
  const cjsSpec = mapImportSpecifier(match[3], layer);
  const props = bindings
    .map((b) => (b.imported === b.local ? b.local : `${b.imported}: ${b.local}`))
    .join(', ');
  return `const { ${props} } = require(${JSON.stringify(cjsSpec)});`;
}

function collectReExportBindings(exportBlock, exportPairs) {
  const compact = exportBlock.replace(/\s+/g, ' ').trim();
  const match = /^export\s*\{([^}]*)}\s*;?$/.exec(compact);
  if (!match) {
    throw new Error(`ERR_RENDERER_UNSUPPORTED_EXPORT_SYNTAX:${compact}`);
  }
  for (const b of parseNamedBindings(match[1])) {
    exportPairs.push({ local: b.imported, exported: b.local });
  }
}

function isImportTerminated(trimmedLine) {
  return /\bfrom\s*['"][^'"]+['"](?:\s+with\s*\{\s*type\s*:\s*['"]json['"]\s*})?\s*;?$/.test(trimmedLine);
}

/**
 * Transpiles a strict ESM domain or renderer source module into a CommonJS module string
 * compatible with Extenra v6.1.0 `AddonManifest.v4` `rendererBundle` execution.
 *
 * @param {string} sourceText
 * @param {'core' | 'renderer'} layer
 * @param {string} moduleKey
 * @param {{ skipSyntaxCheck?: boolean }} [options]
 * @returns {string}
 */
export function transpileEsmModuleToCjs(sourceText, layer, moduleKey, { skipSyntaxCheck = false } = {}) {
  const normalized = String(sourceText || '').replace(/\r\n/g, '\n');
  if (FORBIDDEN_RAW_SOURCE_RE.test(normalized)) {
    throw new Error(`ERR_RENDERER_FORBIDDEN_RAW_SEQUENCE:${moduleKey}`);
  }
  const lines = normalized.split('\n');
  const requireLines = [];
  const bodyLines = [];
  const exportPairs = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trimStart();
    if (trimmed.startsWith('import ')) {
      let block = line;
      while (!isImportTerminated(block.trim()) && i + 1 < lines.length) {
        i += 1;
        block += `\n${lines[i]}`;
      }
      requireLines.push(emitRequireStatement(block, layer));
      i += 1;
      continue;
    }
    if (trimmed.startsWith('export {') || trimmed.startsWith('export{')) {
      let block = line;
      while (!block.includes('}') && i + 1 < lines.length) {
        i += 1;
        block += `\n${lines[i]}`;
      }
      collectReExportBindings(block, exportPairs);
      i += 1;
      continue;
    }
    const declMatch = EXPORT_DECL_RE.exec(trimmed);
    if (declMatch) {
      const indent = line.slice(0, line.length - trimmed.length);
      const exportName = declMatch[1];
      exportPairs.push({ local: exportName, exported: exportName });
      bodyLines.push(`${indent}${trimmed.slice('export '.length)}`);
      i += 1;
      continue;
    }
    bodyLines.push(line);
    i += 1;
  }

  const seenExports = new Set();
  const exportLines = [];
  for (const pair of exportPairs) {
    if (seenExports.has(pair.exported)) continue;
    seenExports.add(pair.exported);
    exportLines.push(`exports.${pair.exported} = ${pair.local};`);
  }

  const sections = [
    `'use strict';`,
    `// AUTO-GENERATED by scripts/build-renderer.mjs from ${moduleKey} — DO NOT EDIT DIRECTLY.`,
  ];
  if (requireLines.length > 0) {
    sections.push(requireLines.join('\n'));
  }
  const trimmedBody = bodyLines.join('\n').trim();
  if (trimmedBody) {
    sections.push(trimmedBody);
  }
  if (exportLines.length > 0) {
    sections.push(exportLines.join('\n'));
  }

  const cjsSource = `${sections.join('\n\n')}\n`;
  if (!skipSyntaxCheck) {
    checkWrappedFunctionSyntaxWithNode(cjsSource, ['module', 'exports', 'require'], moduleKey);
  }
  return cjsSource;
}

/**
 * Generates the deterministic `AddonManifest.v4` CJS entry module (`bundle/renderer/index.js`).
 *
 * @param {{ skipSyntaxCheck?: boolean }} [options]
 * @returns {string}
 */
export function buildBundleEntrySource({ skipSyntaxCheck = false } = {}) {
  const entrySource = `'use strict';

// AUTO-GENERATED by scripts/build-renderer.mjs — DO NOT EDIT DIRECTLY.
// AddonManifest.v4 modular CJS entrypoint for Extenra v6.1.0+ (Desktop & Remote Web).

const { createHostRuntime } = require('./renderer/host-runtime.js');
const { createMcpV3Shell } = require('./renderer/mcp-v3-shell.js');

/**
 * Activates Antigravity MCP Manager inside an Extenra v6.1.0+ \`AddonContextV3\` host handle.
 *
 * @param {Record<string, unknown>} ctx
 * @returns {void}
 */
function activate(ctx) {
  if (!ctx || typeof ctx !== 'object') {
    throw new Error('ERR_MISSING_ADDON_CONTEXT_V3');
  }
  const runtime = createHostRuntime({ ctx });
  const shell = createMcpV3Shell({ runtime });
  let booted = false;
  let bootDisposed = false;
  runtime.onDispose(() => {
    bootDisposed = true;
  });
  const bootShell = () => {
    if (booted || bootDisposed) return;
    booted = true;
    shell.start();
  };
  const isDomReady = typeof document === 'undefined' || document.readyState !== 'loading';
  if (isDomReady) {
    bootShell();
  } else if (typeof runtime.whenDomReady === 'function') {
    Promise.resolve(runtime.whenDomReady()).then(bootShell, bootShell);
  } else {
    bootShell();
  }
}

module.exports = activate;
`;
  if (!skipSyntaxCheck) {
    checkWrappedFunctionSyntaxWithNode(entrySource, ['module', 'exports', 'require'], RENDERER_BUNDLE_ENTRY_FILE);
  }
  return entrySource;
}

/**
 * Computes the domain-separated Merkle SHA-256 digest matching Extenra v6.1.0 `computeRendererBundleSha256`.
 *
 * @param {Map<string, Buffer | string>} filesMap
 * @param {string} [format='cjs']
 * @param {string} [entryKey='index.js']
 * @returns {string}
 */
export function computeRendererBundleSha256(
  filesMap,
  format = RENDERER_BUNDLE_FORMAT,
  entryKey = RENDERER_BUNDLE_ENTRY_FILE
) {
  const sortedKeys = Array.from(filesMap.keys()).toSorted(compareAscii);
  const hasher = crypto.createHash('sha256');
  hasher.update('extenra-renderer-bundle-v1\n', 'utf8');
  hasher.update(`format:${String(format || RENDERER_BUNDLE_FORMAT)}\n`, 'utf8');
  hasher.update(`entry:${String(entryKey || RENDERER_BUNDLE_ENTRY_FILE)}\n`, 'utf8');
  for (const key of sortedKeys) {
    const raw = filesMap.get(key);
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8');
    hasher.update(key, 'utf8');
    hasher.update('\0', 'utf8');
    hasher.update(crypto.hash('sha256', buf, 'hex'), 'utf8');
    hasher.update('\n', 'utf8');
  }
  return hasher.digest('hex');
}

/**
 * Deterministically transpiles all core and renderer ESM modules into an in-memory `AddonManifest.v4` CJS bundle.
 *
 * @param {{ rootDir?: string }} [options]
 * @returns {{ files: Map<string, Buffer>, entryKey: string, format: 'cjs', fileCount: number, totalBytes: number, bundleSha256: string }}
 */
export function assembleRendererBundle({ rootDir = ROOT_DIR } = {}) {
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

  const files = new Map();
  const syntaxEntries = [];
  let totalBytes = 0;

  const compileGroup = (layer, dirPath, fileList, srcPrefix) => {
    for (const fileName of fileList) {
      assertSafeSingleFileName(fileName, 'ERR_RENDERER_UNSAFE_SOURCE');
      const safeFilePath = assertSafeLocalFilePath(path.join(dirPath, fileName), {
        unsafeErrCode: 'ERR_RENDERER_UNSAFE_SOURCE',
        notFoundErrCode: 'ERR_RENDERER_MISSING_SOURCE',
        symlinkErrCode: 'ERR_RENDERER_SYMLINK_FORBIDDEN',
      });
      const raw = readRegularFileNoFollow(safeFilePath).toString('utf8');
      const outKey = `${layer}/${fileName.slice(0, -4)}.js`;
      const label = `${srcPrefix}/${fileName}`;
      const cjsCode = transpileEsmModuleToCjs(raw, layer, label, { skipSyntaxCheck: true });
      syntaxEntries.push({ source: cjsCode, params: ['module', 'exports', 'require'], label });
      const buf = Buffer.from(cjsCode, 'utf8');
      files.set(outKey, buf);
      totalBytes += buf.length;
    }
  };

  compileGroup('core', coreDir, CORE_MODULE_ORDER, 'src/core');
  compileGroup('renderer', rendererDir, MODULE_ORDER, 'src/adapters/antigravity/renderer');

  for (const jsonName of RENDERER_JSON_MODULES) {
    assertSafeSingleFileName(jsonName, 'ERR_RENDERER_UNSAFE_SOURCE');
    const safeJsonPath = assertSafeLocalFilePath(path.join(rendererDir, jsonName), {
      unsafeErrCode: 'ERR_RENDERER_UNSAFE_SOURCE',
      notFoundErrCode: 'ERR_RENDERER_MISSING_SOURCE',
      symlinkErrCode: 'ERR_RENDERER_SYMLINK_FORBIDDEN',
    });
    const rawJson = readRegularFileNoFollow(safeJsonPath).toString('utf8').replace(/\r\n/g, '\n');
    const parsed = JSON.parse(rawJson);
    const normalizedBuf = Buffer.from(`${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
    files.set(`renderer/${jsonName}`, normalizedBuf);
    totalBytes += normalizedBuf.length;
  }

  const entrySource = buildBundleEntrySource({ skipSyntaxCheck: true });
  syntaxEntries.push({ source: entrySource, params: ['module', 'exports', 'require'], label: RENDERER_BUNDLE_ENTRY_FILE });
  checkWrappedFunctionsSyntaxWithNode(syntaxEntries);
  const entryBuf = Buffer.from(entrySource, 'utf8');
  files.set(RENDERER_BUNDLE_ENTRY_FILE, entryBuf);
  totalBytes += entryBuf.length;

  const sortedFiles = new Map(
    Array.from(files.entries()).toSorted((a, b) => compareAscii(a[0], b[0]))
  );
  const bundleSha256 = computeRendererBundleSha256(
    sortedFiles,
    RENDERER_BUNDLE_FORMAT,
    RENDERER_BUNDLE_ENTRY_FILE
  );

  return {
    files: sortedFiles,
    entryKey: RENDERER_BUNDLE_ENTRY_FILE,
    format: RENDERER_BUNDLE_FORMAT,
    fileCount: sortedFiles.size,
    totalBytes,
    bundleSha256,
  };
}

/**
 * Recursively traverses a confined bundle directory in deterministic ASCII order without following symlinks.
 *
 * @param {string} rootDirAbs
 * @param {{
 *   symlinkErrCode?: string,
 *   unsafeErrCode?: string,
 *   validateEntryName?: (name: string) => void,
 *   onFile?: (relPosix: string, fullAbs: string) => void,
 *   onAfterDir?: (relPosix: string, fullAbs: string) => void,
 * }} [hooks]
 */
export function walkConfinedBundleDir(
  rootDirAbs,
  {
    symlinkErrCode = 'ERR_RENDERER_SYMLINK_FORBIDDEN',
    unsafeErrCode = 'ERR_RENDERER_UNSAFE_OUTPUT',
    validateEntryName,
    onFile,
    onAfterDir,
  } = {}
) {
  function visit(dirAbs, relPrefix) {
    const entries = fs.readdirSync(dirAbs, { withFileTypes: true }).toSorted((a, b) => compareAscii(a.name, b.name));
    for (const ent of entries) {
      if (typeof validateEntryName === 'function') validateEntryName(ent.name);
      const full = path.join(dirAbs, ent.name);
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      const st = lstatSafeNoFollow(full);
      if (!st) continue;
      if (st.isSymbolicLink()) {
        throw Object.assign(new Error(`${symlinkErrCode}:${rel}`), { code: symlinkErrCode });
      }
      if (st.isDirectory()) {
        visit(full, rel);
        if (typeof onAfterDir === 'function') onAfterDir(rel, full);
      } else if (st.isFile()) {
        if (typeof onFile === 'function') onFile(rel, full);
      } else {
        throw Object.assign(new Error(`${unsafeErrCode}:${rel}`), { code: unsafeErrCode });
      }
    }
  }
  visit(rootDirAbs, '');
}

function pruneStaleBundleEntries(realOutDir, expectedRelFiles, expectedRelDirs) {
  walkConfinedBundleDir(realOutDir, {
    onFile(rel, full) {
      if (!expectedRelFiles.has(rel)) {
        fs.unlinkSync(full);
      }
    },
    onAfterDir(rel, full) {
      if (!expectedRelDirs.has(rel) && fs.readdirSync(full).length === 0) {
        fs.rmdirSync(full);
      }
    },
  });
}

/**
 * Writes the modular `AddonManifest.v4` CJS renderer bundle to `outputDir` with symlink/junction confinement.
 *
 * @param {{ rootDir?: string, outputDir?: string, nodeVersion?: string }} [options]
 * @returns {{ outputDir: string, entryKey: string, format: 'cjs', fileCount: number, totalBytes: number, bundleSha256: string, files: Map<string, Buffer> }}
 */
export function buildRendererBundle({
  rootDir = ROOT_DIR,
  outputDir = RENDERER_BUNDLE_DIR,
  nodeVersion = process.versions.node,
} = {}) {
  assertSupportedNodeVersion(nodeVersion);
  if (isUnsafeLocalPath(outputDir)) {
    throw Object.assign(new Error(`ERR_RENDERER_UNSAFE_OUTPUT:${outputDir}`), {
      code: 'ERR_RENDERER_UNSAFE_OUTPUT',
    });
  }
  const bundle = assembleRendererBundle({ rootDir });
  const realOutDir = prepareSafeOutputDir(
    outputDir,
    'ERR_RENDERER_UNSAFE_OUTPUT',
    'ERR_RENDERER_SYMLINK_FORBIDDEN'
  );

  const expectedFiles = new Set(bundle.files.keys());
  const expectedDirs = new Set();
  for (const relPosix of expectedFiles) {
    const parts = relPosix.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      expectedDirs.add(parts.slice(0, i).join('/'));
    }
  }

  for (const relDir of Array.from(expectedDirs).toSorted(compareAscii)) {
    prepareSafeOutputDir(
      path.join(realOutDir, ...relDir.split('/')),
      'ERR_RENDERER_UNSAFE_OUTPUT',
      'ERR_RENDERER_SYMLINK_FORBIDDEN'
    );
  }

  for (const [relPosix, buf] of bundle.files.entries()) {
    const parts = relPosix.split('/');
    const fileName = parts[parts.length - 1];
    const parentAbs = parts.length > 1 ? path.join(realOutDir, ...parts.slice(0, -1)) : realOutDir;
    const realParent = assertSafeLocalDirPath(
      parentAbs,
      'ERR_RENDERER_UNSAFE_OUTPUT',
      'ERR_RENDERER_SYMLINK_FORBIDDEN'
    );
    const safeTarget = assertSafeOutputTarget(
      realParent,
      fileName,
      'ERR_RENDERER_UNSAFE_OUTPUT',
      'ERR_RENDERER_SYMLINK_FORBIDDEN'
    );
    writeFileAtomicSafe(safeTarget, buf);
  }

  pruneStaleBundleEntries(realOutDir, expectedFiles, expectedDirs);

  return {
    outputDir: realOutDir,
    entryKey: bundle.entryKey,
    format: bundle.format,
    fileCount: bundle.fileCount,
    totalBytes: bundle.totalBytes,
    bundleSha256: bundle.bundleSha256,
    files: bundle.files,
  };
}

function collectDiskBundleFiles(realBundleDir) {
  const found = new Map();
  walkConfinedBundleDir(realBundleDir, {
    onFile(rel, full) {
      found.set(rel, readRegularFileNoFollow(full));
    },
  });
  return found;
}

/**
 * Verifies that the on-disk modular renderer bundle matches freshly transpiled sources byte-for-byte
 * and, when `manifestPath` is provided, matches `addon-manifest.json`'s `integrity.rendererBundleSha256`.
 *
 * @param {{ rootDir?: string, outputDir?: string, manifestPath?: string | null, nodeVersion?: string }} [options]
 * @returns {{ ok: true, fileCount: number, totalBytes: number, bundleSha256: string }}
 */
export function checkRendererBundle({
  rootDir = ROOT_DIR,
  outputDir = RENDERER_BUNDLE_DIR,
  manifestPath = path.join(rootDir, 'addon-manifest.json'),
  nodeVersion = process.versions.node,
} = {}) {
  assertSupportedNodeVersion(nodeVersion);
  const expected = assembleRendererBundle({ rootDir });
  const realOutDir = resolveSafeLocalDir(
    outputDir,
    'ERR_RENDERER_UNSAFE_OUTPUT',
    'ERR_RENDERER_SYMLINK_FORBIDDEN'
  );
  const actualFiles = collectDiskBundleFiles(realOutDir);
  if (actualFiles.size !== expected.files.size) {
    throw new Error(
      `ERR_RENDERER_BUNDLE_DRIFT:file_count_mismatch(expected=${expected.files.size},actual=${actualFiles.size})`
    );
  }
  for (const [relKey, expectedBuf] of expected.files.entries()) {
    const actualBuf = actualFiles.get(relKey);
    if (!actualBuf || Buffer.compare(actualBuf, expectedBuf) !== 0) {
      throw new Error(`ERR_RENDERER_BUNDLE_DRIFT:${relKey}`);
    }
  }
  const actualSha = computeRendererBundleSha256(
    actualFiles,
    RENDERER_BUNDLE_FORMAT,
    RENDERER_BUNDLE_ENTRY_FILE
  );
  if (actualSha !== expected.bundleSha256) {
    throw new Error('ERR_RENDERER_BUNDLE_SHA_MISMATCH');
  }
  if (manifestPath) {
    const safeManifest = assertSafeLocalFilePath(manifestPath, {
      unsafeErrCode: 'ERR_RENDERER_UNSAFE_MANIFEST',
      notFoundErrCode: 'ERR_RENDERER_MISSING_MANIFEST',
      symlinkErrCode: 'ERR_RENDERER_SYMLINK_FORBIDDEN',
    });
    const manifest = JSON.parse(readRegularFileNoFollow(safeManifest).toString('utf8'));
    const declaredSha = manifest?.integrity?.rendererBundleSha256 || null;
    if (declaredSha !== expected.bundleSha256) {
      throw new Error(
        `ERR_MANIFEST_BUNDLE_INTEGRITY_MISMATCH:expected=${expected.bundleSha256},declared=${String(declaredSha)}`
      );
    }
  }
  return {
    ok: true,
    fileCount: expected.fileCount,
    totalBytes: expected.totalBytes,
    bundleSha256: expected.bundleSha256,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--check')) {
    const checked = checkRendererBundle();
    process.stdout.write(
      `OK modular renderer bundle (${checked.fileCount} files, ${checked.totalBytes} bytes, sha256=${checked.bundleSha256})\n`
    );
  } else {
    const built = buildRendererBundle();
    process.stdout.write(
      `Built ${path.relative(ROOT_DIR, built.outputDir)} (${built.fileCount} files, ${built.totalBytes} bytes, sha256=${built.bundleSha256})\n`
    );
  }
}
