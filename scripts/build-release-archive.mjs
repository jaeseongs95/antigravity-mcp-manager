#!/usr/bin/env node
/**
 * Deterministic Release Archive & SHA256SUMS Builder (`scripts/build-release-archive.mjs`).
 *
 * Emits Extenra v6.1.0+ trusted-asset-verifier / github-addon-installer compatible `AddonManifest.v4` release assets:
 * - `antigravity-mcp-manager-v<version>.tar.gz` (deterministic POSIX USTAR tar + gzip including `bundle/renderer/**`)
 * - `antigravity-mcp-manager.user.js` & `antigravity-mcp-manager.meta.js` (modular `@require` Userscript)
 * - `SHA256SUMS.txt` (SHA-256 manifest for archive and userscript assets)
 *
 * Guarantees:
 * - Zero runtime npm dependencies (the release archive runs on Node 24+ built-ins only; local/CI Userscript AST verification uses `acorn` devDependency).
 * - Windows FS safety: uses `lstatSync` directly (never `existsSync` precheck), rejects symlinks/junctions,
 *   traversal, UNC prefixes, NTFS ADS (`:`), and Windows reserved filenames.
 * - Cross-OS byte-exact determinism: sorted POSIX paths, fixed mtime=0, uid=0, gid=0, gzip OS byte=0x03.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { assertSupportedNodeVersion } from '../src/adapters/node-version-guard.mjs';
import { checkRendererBundle } from './build-renderer.mjs';
import { buildUserscriptArtifacts, snapshotRendererBundle } from './build-userscript.mjs';
import {
  CONTROL_CHAR_RE,
  assertSafeLocalDirPath,
  assertSafeOutputTarget,
  assertSafePluginId,
  assertSafeVersion,
  isUnsafeWindowsSegment,
  lstatSafeNoFollow,
  prepareSafeOutputDir,
  readRegularFileNoFollow,
  resolveSafeLocalDir,
  writeFileAtomicSafe,
} from './fs-safety.mjs';

const PASSTHROUGH_RENDERER_CHECK_CODES = new Set([
  'ERR_RENDERER_SYMLINK_FORBIDDEN',
  'ERR_RENDERER_UNSAFE_OUTPUT',
  'ERR_RENDERER_UNSAFE_MANIFEST',
  'ERR_RENDERER_MISSING_MANIFEST',
  'ERR_RENDERER_MISSING_SOURCE',
  'ERR_RENDERER_UNSAFE_SOURCE',
  'ERR_HARDLINK_NOT_ALLOWED',
  'ERR_NON_REGULAR_FILE',
]);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DEFAULT_RELEASE_OUT_DIR = path.join(ROOT_DIR, 'dist', 'release');

export const RELEASE_ROOT_FILES = Object.freeze([
  'addon-manifest.json',
  'plugin.json',
  'package.json',
  'bundle/package.json',
  'LICENSE',
  'README.md',
  'README.ko.md',
  'CHANGELOG.md',
  'CHANGELOG.ko.md',
  'assets/logo.svg',
]);

export const RELEASE_RECURSIVE_DIRS = Object.freeze(['bundle/renderer', 'src']);

function sha256Hex(bufOrStr) {
  return crypto.hash('sha256', bufOrStr, 'hex');
}

function assertSafeRelativePosixPath(relPosix) {
  if (typeof relPosix !== 'string' || !relPosix) {
    throw new Error('ERR_RELEASE_EMPTY_PATH');
  }
  if (
    CONTROL_CHAR_RE.test(relPosix) ||
    relPosix.startsWith('/') ||
    relPosix.includes('\\') ||
    relPosix.includes(':')
  ) {
    throw new Error(`ERR_RELEASE_UNSAFE_PATH:${relPosix}`);
  }
  const segs = relPosix.split('/');
  for (const seg of segs) {
    if (!seg || seg === '.' || seg === '..' || isUnsafeWindowsSegment(seg)) {
      throw new Error(`ERR_RELEASE_UNSAFE_PATH:${relPosix}`);
    }
  }
}

function resolveSafeRootDir(rootDir) {
  return resolveSafeLocalDir(rootDir, 'ERR_RELEASE_UNSAFE_ROOT_DIR', 'ERR_RELEASE_SYMLINK_FORBIDDEN');
}

function assertConfinedNoSymlink(realRoot, targetPath) {
  const resolved = path.resolve(targetPath);
  const rel = path.relative(realRoot, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`ERR_RELEASE_PATH_ESCAPE:${targetPath}`);
  }
  const parts = rel.split(path.sep).filter(Boolean);
  let cur = realRoot;
  for (const part of parts) {
    cur = path.join(cur, part);
    const st = lstatSafeNoFollow(cur);
    if (!st) {
      throw new Error(`ERR_RELEASE_MISSING_ENTRY:${rel}`);
    }
    if (st.isSymbolicLink()) {
      throw new Error(`ERR_RELEASE_SYMLINK_FORBIDDEN:${rel}`);
    }
  }
  return { resolved, relPosix: parts.join('/') };
}

function collectFilesRecursively(realRoot, dirPath, outRelPaths) {
  const { resolved } = assertConfinedNoSymlink(realRoot, dirPath);
  const entries = fs.readdirSync(resolved, { withFileTypes: true }).toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const ent of entries) {
    const childPath = path.join(resolved, ent.name);
    const st = lstatSafeNoFollow(childPath);
    if (!st) continue;
    if (st.isSymbolicLink()) {
      throw new Error(`ERR_RELEASE_SYMLINK_FORBIDDEN:${path.relative(realRoot, childPath)}`);
    }
    if (st.isDirectory()) {
      collectFilesRecursively(realRoot, childPath, outRelPaths);
    } else if (st.isFile()) {
      const { relPosix } = assertConfinedNoSymlink(realRoot, childPath);
      assertSafeRelativePosixPath(relPosix);
      outRelPaths.push(relPosix);
    }
  }
}

/**
 * Collects and lexicographically sorts all validated POSIX relative paths included in the release tarball.
 *
 * @param {string} [rootDir=ROOT_DIR]
 * @returns {string[]}
 */
export function collectReleaseFilePaths(rootDir = ROOT_DIR) {
  const realRoot = resolveSafeRootDir(rootDir);
  const relSet = new Set();

  for (const rel of RELEASE_ROOT_FILES) {
    assertSafeRelativePosixPath(rel);
    const full = path.join(realRoot, ...rel.split('/'));
    const { relPosix } = assertConfinedNoSymlink(realRoot, full);
    const st = lstatSafeNoFollow(full);
    if (!st.isFile()) {
      throw new Error(`ERR_RELEASE_NON_REGULAR_FILE:${rel}`);
    }
    relSet.add(relPosix);
  }

  let pluginMeta;
  try {
    pluginMeta = JSON.parse(readRegularFileNoFollow(path.join(realRoot, 'plugin.json')).toString('utf8'));
  } catch (err) {
    throw new Error('ERR_RELEASE_INVALID_PLUGIN_JSON', { cause: err });
  }
  if (!pluginMeta || typeof pluginMeta !== 'object' || Array.isArray(pluginMeta)) {
    throw new Error('ERR_RELEASE_INVALID_PLUGIN_JSON');
  }
  if (Object.hasOwn(pluginMeta, 'logo') && pluginMeta.logo !== null) {
    const logoRel = typeof pluginMeta.logo === 'string' ? pluginMeta.logo.trim() : '';
    assertSafeRelativePosixPath(logoRel);
    const fullLogo = path.join(realRoot, ...logoRel.split('/'));
    const { relPosix } = assertConfinedNoSymlink(realRoot, fullLogo);
    if (!lstatSafeNoFollow(fullLogo).isFile()) {
      throw new Error(`ERR_RELEASE_NON_REGULAR_FILE:${logoRel}`);
    }
    relSet.add(relPosix);
  }

  for (const dirRel of RELEASE_RECURSIVE_DIRS) {
    assertSafeRelativePosixPath(dirRel);
    const fullDir = path.join(realRoot, ...dirRel.split('/'));
    const st = lstatSafeNoFollow(fullDir);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) {
      throw new Error(`ERR_RELEASE_REQUIRED_DIR_MISSING:${dirRel}`);
    }
    const collected = [];
    collectFilesRecursively(realRoot, fullDir, collected);
    for (const rel of collected) {
      relSet.add(rel);
    }
  }

  return Array.from(relSet).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function splitUstarNameAndPrefix(posixPath) {
  const bytes = Buffer.byteLength(posixPath, 'utf8');
  if (bytes <= 100) {
    return { name: posixPath, prefix: '' };
  }
  const slashIdx = posixPath.lastIndexOf('/');
  if (slashIdx > 0) {
    const prefix = posixPath.slice(0, slashIdx);
    const name = posixPath.slice(slashIdx + 1);
    if (Buffer.byteLength(prefix, 'utf8') <= 155 && Buffer.byteLength(name, 'utf8') <= 100) {
      return { name, prefix };
    }
  }
  throw new Error(`ERR_TAR_PATH_TOO_LONG:${posixPath}`);
}

function writeTarString(buf, offset, length, value) {
  const src = Buffer.from(String(value || ''), 'utf8');
  if (src.length > length) {
    throw new Error(`ERR_TAR_FIELD_OVERFLOW:${value}`);
  }
  src.copy(buf, offset, 0, src.length);
}

function writeTarOctal(buf, offset, length, num) {
  const oct = Math.max(0, Math.floor(Number(num) || 0)).toString(8);
  const padded = oct.padStart(length - 1, '0');
  if (padded.length > length - 1) {
    throw new Error(`ERR_TAR_OCTAL_OVERFLOW:${num}`);
  }
  buf.write(padded, offset, padded.length, 'ascii');
  buf[offset + length - 1] = 0;
}

/**
 * Encodes a 512-byte deterministic POSIX USTAR tar header with zeroed mtime/uid/gid.
 *
 * @param {string} entryPath
 * @param {number} size
 * @param {{ typeFlag?: string, mode?: number }} [options]
 * @returns {Buffer}
 */
export function createUstarHeader(entryPath, size, { typeFlag = '0', mode = 0o644 } = {}) {
  const header = Buffer.alloc(512, 0);
  const { name, prefix } = splitUstarNameAndPrefix(entryPath);
  writeTarString(header, 0, 100, name);
  writeTarOctal(header, 100, 8, mode);
  writeTarOctal(header, 108, 8, 0);
  writeTarOctal(header, 116, 8, 0);
  writeTarOctal(header, 124, 12, size);
  writeTarOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header[156] = typeFlag.charCodeAt(0);
  writeTarString(header, 257, 6, 'ustar\0');
  writeTarString(header, 263, 2, '00');
  writeTarString(header, 265, 32, 'root');
  writeTarString(header, 297, 32, 'root');
  writeTarOctal(header, 329, 8, 0);
  writeTarOctal(header, 337, 8, 0);
  if (prefix) {
    writeTarString(header, 345, 155, prefix);
  }
  let sum = 0;
  for (let i = 0; i < 512; i += 1) {
    sum += header[i];
  }
  const chk = sum.toString(8).padStart(6, '0');
  header.write(chk, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

/**
 * Packs in-memory `{ path, data, mode? }` entries into a cross-OS byte-exact gzip-compressed USTAR archive.
 *
 * @param {Array<{ path: string, data: Buffer | string, mode?: number }>} entries
 * @returns {Buffer}
 */
export function packDeterministicTarGz(entries) {
  const chunks = [];
  const sorted = entries.toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const ent of sorted) {
    assertSafeRelativePosixPath(ent.path);
    const dataBuf = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(ent.data || '');
    const header = createUstarHeader(ent.path, dataBuf.length, {
      typeFlag: '0',
      mode: ent.mode || 0o644,
    });
    chunks.push(header);
    if (dataBuf.length > 0) {
      chunks.push(dataBuf);
      const rem = dataBuf.length % 512;
      if (rem !== 0) {
        chunks.push(Buffer.alloc(512 - rem, 0));
      }
    }
  }
  chunks.push(Buffer.alloc(1024, 0));
  const tarBuf = Buffer.concat(chunks);
  const gzBuf = zlib.gzipSync(tarBuf, { level: 9 });
  // Normalize gzip header mtime (bytes 4..7 = 0) and OS flag (byte 9 = 0x03 Unix) for 3-OS determinism.
  if (gzBuf.length >= 10 && gzBuf[0] === 0x1f && gzBuf[1] === 0x8b) {
    gzBuf[4] = 0;
    gzBuf[5] = 0;
    gzBuf[6] = 0;
    gzBuf[7] = 0;
    gzBuf[9] = 0x03;
  }
  return gzBuf;
}

/**
 * Formats lowercase SHA-256 checksum entries in standard `SHA256SUMS.txt` LF format.
 *
 * @param {Array<{ sha256: string, fileName: string }>} entries
 * @returns {string}
 */
export function formatSha256Sums(entries) {
  return (
    entries
      .map(({ sha256, fileName }) => `${String(sha256).toLowerCase()}  ${String(fileName)}`)
      .join('\n') + '\n'
  );
}

function safeReleaseOutputPath(realOutDir, fileName) {
  return assertSafeOutputTarget(
    realOutDir,
    fileName,
    'ERR_RELEASE_UNSAFE_PATH',
    'ERR_RELEASE_SYMLINK_FORBIDDEN'
  );
}

/**
 * Builds deterministic release archive, renderer asset, optional userscript artifacts, and `SHA256SUMS.txt`.
 *
 * @param {{ rootDir?: string, outDir?: string, includeUserscript?: boolean, hostLibUrl?: string, nodeVersion?: string }} [options]
 * @returns {Record<string, unknown>}
 */
export function buildReleaseArtifacts({
  rootDir = ROOT_DIR,
  outDir = DEFAULT_RELEASE_OUT_DIR,
  includeUserscript = true,
  hostLibUrl = '',
  nodeVersion = process.versions.node,
} = {}) {
  assertSupportedNodeVersion(nodeVersion);
  const realRoot = resolveSafeRootDir(rootDir);
  assertSafeLocalDirPath(outDir, 'ERR_RELEASE_UNSAFE_OUT_DIR', 'ERR_RELEASE_SYMLINK_FORBIDDEN');
  // Validate all required files, parent directories (including bundle/), and src/** BEFORE reading any file bytes.
  const relFiles = collectReleaseFilePaths(realRoot);

  const pkg = JSON.parse(readRegularFileNoFollow(path.join(realRoot, 'package.json')).toString('utf8'));
  const manifest = JSON.parse(readRegularFileNoFollow(path.join(realRoot, 'addon-manifest.json')).toString('utf8'));
  const rawPluginId = typeof manifest.pluginId === 'string' ? manifest.pluginId.trim() : '';
  const rawVersion = typeof manifest.version === 'string' ? manifest.version.trim() : '';
  if (!rawPluginId || !rawVersion) {
    throw new Error('ERR_RELEASE_INVALID_MANIFEST_META');
  }
  const pluginId = assertSafePluginId(rawPluginId);
  const version = assertSafeVersion(rawVersion, 'ERR_RELEASE_INVALID_VERSION');
  if (pkg.version !== version) {
    throw new Error(`ERR_RELEASE_VERSION_MISMATCH:package=${pkg.version},manifest=${version}`);
  }

  const rootPrefix = `${pluginId}-v${version}`;
  const archiveName = `${pluginId}-v${version}.tar.gz`;
  assertSafeRelativePosixPath(rootPrefix);
  assertSafeRelativePosixPath(archiveName);

  if (manifest.schemaVersion !== 4) {
    throw new Error(`ERR_RELEASE_UNSUPPORTED_SCHEMA_VERSION:${manifest.schemaVersion}`);
  }
  const bundleSnap = snapshotRendererBundle(realRoot, manifest.entry?.rendererBundle);
  const declaredBundleSha = manifest.integrity?.rendererBundleSha256 || null;
  if (declaredBundleSha && declaredBundleSha !== bundleSnap.bundleSha256) {
    throw new Error('ERR_RELEASE_RENDERER_BUNDLE_STALE');
  }
  if (realRoot === fs.realpathSync(ROOT_DIR)) {
    try {
      checkRendererBundle({
        rootDir: realRoot,
        outputDir: path.join(realRoot, 'bundle', 'renderer'),
        manifestPath: path.join(realRoot, 'addon-manifest.json'),
        nodeVersion,
      });
    } catch (err) {
      if (err && typeof err.code === 'string' && PASSTHROUGH_RENDERER_CHECK_CODES.has(err.code)) {
        throw err;
      }
      throw Object.assign(new Error('ERR_RELEASE_RENDERER_BUNDLE_STALE', { cause: err }), {
        code: 'ERR_RELEASE_RENDERER_BUNDLE_STALE',
      });
    }
  }

  const tarEntries = relFiles.map((rel) => ({
    path: `${rootPrefix}/${rel}`,
    data: readRegularFileNoFollow(path.join(realRoot, ...rel.split('/'))),
    mode: 0o644,
  }));

  const archiveBuf = packDeterministicTarGz(tarEntries);
  const archiveSha256 = sha256Hex(archiveBuf);

  const realOutDir = prepareSafeOutputDir(
    outDir,
    'ERR_RELEASE_UNSAFE_OUT_DIR',
    'ERR_RELEASE_SYMLINK_FORBIDDEN'
  );

  const archivePath = safeReleaseOutputPath(realOutDir, archiveName);
  writeFileAtomicSafe(archivePath, archiveBuf);

  const checksumEntries = [
    { fileName: archiveName, sha256: archiveSha256, size: archiveBuf.length, path: archivePath },
  ];

  if (includeUserscript) {
    safeReleaseOutputPath(realOutDir, `${pluginId}.user.js`);
    safeReleaseOutputPath(realOutDir, `${pluginId}.meta.js`);
    safeReleaseOutputPath(realOutDir, 'build-manifest.json');
    const usRes = buildUserscriptArtifacts({
      manifestPath: path.join(realRoot, 'addon-manifest.json'),
      pluginDir: realRoot,
      outDir: realOutDir,
      ...(hostLibUrl ? { hostLibUrl } : {}),
    });
    const userFileName = path.basename(usRes.userscriptPath);
    const metaFileName = path.basename(usRes.metaPath);
    checksumEntries.push(
      {
        fileName: userFileName,
        sha256: usRes.buildManifest.files[userFileName],
        size: fs.statSync(usRes.userscriptPath).size,
        path: usRes.userscriptPath,
      },
      {
        fileName: metaFileName,
        sha256: usRes.buildManifest.files[metaFileName],
        size: fs.statSync(usRes.metaPath).size,
        path: usRes.metaPath,
      }
    );
  }

  const checksumsText = formatSha256Sums(checksumEntries);
  const checksumsPath = safeReleaseOutputPath(realOutDir, 'SHA256SUMS.txt');
  writeFileAtomicSafe(checksumsPath, checksumsText, 'utf8');
  const checksumsSha256 = sha256Hex(Buffer.from(checksumsText, 'utf8'));

  return {
    pluginId,
    version,
    rootPrefix,
    fileCount: tarEntries.length,
    archiveName,
    archivePath,
    archiveSha256,
    archiveSize: archiveBuf.length,
    rendererBundleSha256: bundleSnap.bundleSha256,
    checksumsPath,
    checksumsSha256,
    checksumEntries,
  };
}

/**
 * Verifies byte-exact release archive and `SHA256SUMS.txt` determinism across two isolated temp builds.
 *
 * @param {{ rootDir?: string, nodeVersion?: string }} [options]
 * @returns {{ ok: true, archiveName: string, archiveSha256: string, archiveSize: number, fileCount: number, checksumsSha256: string, assetCount: number }}
 */
export function checkReleaseArtifacts({ rootDir = ROOT_DIR, nodeVersion = process.versions.node } = {}) {
  assertSupportedNodeVersion(nodeVersion);
  const tmp1 = fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-release-check-1-'));
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-release-check-2-'));
  try {
    const r1 = buildReleaseArtifacts({ rootDir, outDir: tmp1, includeUserscript: true });
    const r2 = buildReleaseArtifacts({ rootDir, outDir: tmp2, includeUserscript: true });
    if (r1.archiveSha256 !== r2.archiveSha256) {
      throw new Error('ERR_RELEASE_ARCHIVE_NON_DETERMINISTIC');
    }
    if (r1.checksumsSha256 !== r2.checksumsSha256) {
      throw new Error('ERR_RELEASE_CHECKSUMS_NON_DETERMINISTIC');
    }
    const gunzipped = zlib.gunzipSync(fs.readFileSync(r1.archivePath));
    if (gunzipped.length < 1536 || gunzipped.length % 512 !== 0) {
      throw new Error('ERR_RELEASE_TAR_ALIGNMENT_INVALID');
    }
    return {
      ok: true,
      archiveName: r1.archiveName,
      archiveSha256: r1.archiveSha256,
      archiveSize: r1.archiveSize,
      fileCount: r1.fileCount,
      checksumsSha256: r1.checksumsSha256,
      assetCount: r1.checksumEntries.length,
    };
  } finally {
    fs.rmSync(tmp1, { recursive: true, force: true });
    fs.rmSync(tmp2, { recursive: true, force: true });
  }
}

/**
 * Parses CLI flags (`--check`, `--out-dir`) for `scripts/build-release-archive.mjs`.
 *
 * @param {string[]} argv
 * @returns {{ check: boolean, outDir: string }}
 */
export function parseCliArgs(argv) {
  const args = { check: false, outDir: DEFAULT_RELEASE_OUT_DIR };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      args.check = true;
    } else if (arg === '--out-dir' && argv[i + 1] !== undefined) {
      args.outDir = argv[++i];
    } else if (arg.startsWith('--out-dir=')) {
      args.outDir = arg.slice('--out-dir='.length);
    }
  }
  return args;
}

/**
 * Executes the release archive builder CLI, failing fast on Node.js `< 24.0.0`.
 *
 * @param {string[]} [argv=process.argv.slice(2)]
 * @param {{ log?: (line: string) => void, nodeVersion?: string }} [options]
 * @returns {Record<string, unknown>}
 */
export function runReleaseArchiveCli(
  argv = process.argv.slice(2),
  { log = console.log, nodeVersion = process.versions.node } = {}
) {
  assertSupportedNodeVersion(nodeVersion);
  const cli = parseCliArgs(argv);
  if (cli.check) {
    const res = checkReleaseArtifacts({ nodeVersion });
    log(JSON.stringify(res, null, 2));
    return res;
  }
  const res = buildReleaseArtifacts({ outDir: cli.outDir, nodeVersion });
  const summary = {
    ok: true,
    pluginId: res.pluginId,
    version: res.version,
    archiveName: res.archiveName,
    archiveSize: res.archiveSize,
    archiveSha256: res.archiveSha256,
    fileCount: res.fileCount,
    checksumsPath: res.checksumsPath,
    checksumsSha256: res.checksumsSha256,
    assets: res.checksumEntries.map((e) => ({ fileName: e.fileName, size: e.size, sha256: e.sha256 })),
  };
  log(JSON.stringify(summary, null, 2));
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runReleaseArchiveCli();
}
