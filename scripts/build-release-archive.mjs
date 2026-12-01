#!/usr/bin/env node
/**
 * Zero-Dependency Deterministic Release Archive & SHA256SUMS Builder (`scripts/build-release-archive.mjs`).
 *
 * Emits Extenra v3.7.0+ trusted-asset-verifier / github-addon-installer compatible release assets:
 * - `antigravity-mcp-manager-v<version>.tar.gz` (deterministic POSIX USTAR tar + gzip)
 * - `SHA256SUMS.txt` (SHA-256 manifest for archive, renderer bundle, and userscript assets)
 *
 * Guarantees:
 * - Zero external dependencies (Node 22+ built-ins only).
 * - Windows FS safety: uses `lstatSync` directly (never `existsSync` precheck), rejects symlinks/junctions,
 *   traversal, UNC prefixes, and Windows reserved filenames.
 * - Cross-OS byte-exact determinism: sorted POSIX paths, fixed mtime=0, uid=0, gid=0, gzip OS byte=0x03.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { assembleRendererSource } from './build-renderer.mjs';
import { buildUserscriptArtifacts } from './build-userscript.mjs';
import { isUnsafeLocalPath } from '../src/adapters/antigravity/paths.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DEFAULT_RELEASE_OUT_DIR = path.join(ROOT_DIR, 'dist', 'release');

const WINDOWS_RESERVED_NAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export const RELEASE_ROOT_FILES = Object.freeze([
  'addon-manifest.json',
  'plugin.json',
  'package.json',
  'LICENSE',
  'README.md',
  'README.ko.md',
  'CHANGELOG.md',
  'CHANGELOG.ko.md',
  'bundle/addon-renderer.js',
]);

export const RELEASE_RECURSIVE_DIRS = Object.freeze(['src']);

function lstatSafeNoFollow(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function sha256Hex(bufOrStr) {
  return crypto.createHash('sha256').update(bufOrStr).digest('hex');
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
    if (!seg || seg === '.' || seg === '..' || WINDOWS_RESERVED_NAME_RE.test(seg)) {
      throw new Error(`ERR_RELEASE_UNSAFE_PATH:${relPosix}`);
    }
  }
}

function normalizeOsTempAlias(absPath) {
  const tmpPrefix = path.resolve(os.tmpdir());
  const realTmp = fs.realpathSync(tmpPrefix);
  const rel = path.relative(tmpPrefix, absPath);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return path.join(realTmp, rel);
  }
  return absPath;
}

function assertSafeLocalDirPath(rawDirPath, errCode) {
  if (isUnsafeLocalPath(rawDirPath)) {
    throw new Error(`${errCode}:${rawDirPath}`);
  }
  const target = normalizeOsTempAlias(path.resolve(rawDirPath));
  const parsed = path.parse(target);
  const segs = target.slice(parsed.root.length).split(path.sep).filter(Boolean);
  let cur = parsed.root;
  for (const seg of segs) {
    cur = path.join(cur, seg);
    const st = lstatSafeNoFollow(cur);
    if (!st) break;
    if (st.isSymbolicLink()) {
      throw new Error(`ERR_RELEASE_SYMLINK_FORBIDDEN:${rawDirPath}`);
    }
    if (!st.isDirectory()) {
      throw new Error(`${errCode}:${rawDirPath}`);
    }
  }
  return target;
}

function resolveSafeRootDir(rootDir) {
  const safeRoot = assertSafeLocalDirPath(rootDir, 'ERR_RELEASE_UNSAFE_ROOT_DIR');
  const st = lstatSafeNoFollow(safeRoot);
  if (!st || !st.isDirectory()) {
    throw new Error(`ERR_RELEASE_UNSAFE_ROOT_DIR:${rootDir}`);
  }
  return fs.realpathSync(safeRoot);
}

function readRegularFileNoFollow(filePath) {
  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(filePath, openFlags);
  try {
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function assertSafeOutputTarget(realOutDir, fileName) {
  assertSafeRelativePosixPath(fileName);
  const fullPath = path.join(realOutDir, fileName);
  const st = lstatSafeNoFollow(fullPath);
  if (st && (st.isSymbolicLink() || !st.isFile())) {
    throw new Error(`ERR_RELEASE_SYMLINK_FORBIDDEN:${fileName}`);
  }
  return fullPath;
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
  const entries = fs.readdirSync(resolved, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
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

  return Array.from(relSet).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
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

export function packDeterministicTarGz(entries) {
  const chunks = [];
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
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

export function formatSha256Sums(entries) {
  return (
    entries
      .map(({ sha256, fileName }) => `${String(sha256).toLowerCase()}  ${String(fileName)}`)
      .join('\n') + '\n'
  );
}

export function buildReleaseArtifacts({
  rootDir = ROOT_DIR,
  outDir = DEFAULT_RELEASE_OUT_DIR,
  includeUserscript = true,
  hostLibUrl = '',
} = {}) {
  const realRoot = resolveSafeRootDir(rootDir);
  const safeOutTarget = assertSafeLocalDirPath(outDir, 'ERR_RELEASE_UNSAFE_OUT_DIR');
  // Validate all required files, parent directories (including bundle/), and src/** BEFORE reading any file bytes.
  const relFiles = collectReleaseFilePaths(realRoot);

  const pkg = JSON.parse(readRegularFileNoFollow(path.join(realRoot, 'package.json')).toString('utf8'));
  const manifest = JSON.parse(readRegularFileNoFollow(path.join(realRoot, 'addon-manifest.json')).toString('utf8'));
  const pluginId = String(manifest.pluginId || '').trim();
  const version = String(manifest.version || '').trim();
  if (!pluginId || !version) {
    throw new Error('ERR_RELEASE_INVALID_MANIFEST_META');
  }
  if (pkg.version !== version) {
    throw new Error(`ERR_RELEASE_VERSION_MISMATCH:package=${pkg.version},manifest=${version}`);
  }

  const rootPrefix = `${pluginId}-v${version}`;
  const archiveName = `${pluginId}-v${version}.tar.gz`;
  assertSafeRelativePosixPath(rootPrefix);
  assertSafeRelativePosixPath(archiveName);

  const rendererPath = path.join(realRoot, 'bundle', 'addon-renderer.js');
  const rendererBytes = readRegularFileNoFollow(rendererPath);
  if (realRoot === fs.realpathSync(ROOT_DIR)) {
    const assembled = Buffer.from(assembleRendererSource(), 'utf8');
    if (!rendererBytes.equals(assembled)) {
      throw new Error('ERR_RELEASE_RENDERER_BUNDLE_STALE');
    }
  }

  const tarEntries = relFiles.map((rel) => ({
    path: `${rootPrefix}/${rel}`,
    data: readRegularFileNoFollow(path.join(realRoot, ...rel.split('/'))),
    mode: 0o644,
  }));

  const archiveBuf = packDeterministicTarGz(tarEntries);
  const archiveSha256 = sha256Hex(archiveBuf);

  fs.mkdirSync(safeOutTarget, { recursive: true });
  assertSafeLocalDirPath(safeOutTarget, 'ERR_RELEASE_UNSAFE_OUT_DIR');
  const realOutDir = fs.realpathSync(safeOutTarget);

  const archivePath = assertSafeOutputTarget(realOutDir, archiveName);
  fs.writeFileSync(archivePath, archiveBuf);

  const rendererAssetName = 'addon-renderer.js';
  const rendererAssetPath = assertSafeOutputTarget(realOutDir, rendererAssetName);
  fs.writeFileSync(rendererAssetPath, rendererBytes);
  const rendererSha256 = sha256Hex(rendererBytes);

  const checksumEntries = [
    { fileName: archiveName, sha256: archiveSha256, size: archiveBuf.length, path: archivePath },
    { fileName: rendererAssetName, sha256: rendererSha256, size: rendererBytes.length, path: rendererAssetPath },
  ];

  if (includeUserscript) {
    assertSafeOutputTarget(realOutDir, `${pluginId}.user.js`);
    assertSafeOutputTarget(realOutDir, `${pluginId}.meta.js`);
    assertSafeOutputTarget(realOutDir, 'build-manifest.json');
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
  const checksumsPath = assertSafeOutputTarget(realOutDir, 'SHA256SUMS.txt');
  fs.writeFileSync(checksumsPath, checksumsText, 'utf8');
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
    checksumsPath,
    checksumsSha256,
    checksumEntries,
  };
}

export function checkReleaseArtifacts({ rootDir = ROOT_DIR } = {}) {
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

export function parseCliArgs(argv) {
  const args = { check: false, outDir: DEFAULT_RELEASE_OUT_DIR };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      args.check = true;
    } else if (arg === '--out-dir' && argv[i + 1]) {
      args.outDir = path.resolve(argv[++i]);
    } else if (arg.startsWith('--out-dir=')) {
      args.outDir = path.resolve(arg.slice('--out-dir='.length));
    }
  }
  return args;
}

export function runReleaseArchiveCli(argv = process.argv.slice(2), { log = console.log } = {}) {
  const cli = parseCliArgs(argv);
  if (cli.check) {
    const res = checkReleaseArtifacts();
    log(JSON.stringify(res, null, 2));
    return res;
  }
  const res = buildReleaseArtifacts({ outDir: cli.outDir });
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
