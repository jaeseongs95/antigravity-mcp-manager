/**
 * Shared Cross-Platform Filesystem & Identifier Safety Helpers (`scripts/fs-safety.mjs`).
 *
 * Enforces Windows/POSIX path confinement across build scripts:
 * - Never calls `fs.existsSync` before `fs.lstatSync` (blocks dangling symlink bypass).
 * - Rejects UNC shares (including mixed-slash `\/`, `/\`), Win32 device prefixes,
 *   drive-relative paths, NTFS ADS (`:`), control characters, and Windows reserved DOS names.
 * - Walks every ancestor and leaf segment via `lstatSync` to block symlinks and NTFS junctions.
 * - Opens files with `O_NOFOLLOW` and validates regular file type via `fstatSync`.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isUnsafeLocalPath, isUnsafeWindowsSegment } from '../src/adapters/antigravity/paths.mjs';

export { isUnsafeWindowsSegment };
export const WINDOWS_RESERVED_NAME_RE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:[ .]*\.|[ .]*$)/i;
export const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
export const PLUGIN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const SAFE_VERSION_RE = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]{1,48})?(?:\+[0-9A-Za-z.-]{1,48})?$/;

/**
 * Performs `fs.lstatSync` without following symlinks, returning `null` only on `ENOENT`.
 *
 * @param {string} targetPath
 * @returns {import('node:fs').Stats | null}
 */
export function lstatSafeNoFollow(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * Normalizes OS temp directory aliases (such as macOS `/var` -> `/private/var`) to their real path.
 *
 * @param {string} absPath
 * @returns {string}
 */
export function normalizeOsTempAlias(absPath) {
  const tmpPrefix = path.resolve(os.tmpdir());
  const realTmp = fs.realpathSync(tmpPrefix);
  const rel = path.relative(tmpPrefix, absPath);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel ? path.join(realTmp, rel) : realTmp;
  }
  return absPath;
}

/**
 * Validates that `rawPluginId` is a safe plugin identifier without reserved Windows device names.
 *
 * @param {unknown} rawPluginId
 * @returns {string}
 */
export function assertSafePluginId(rawPluginId) {
  if (
    typeof rawPluginId !== 'string' ||
    !PLUGIN_ID_RE.test(rawPluginId) ||
    isUnsafeWindowsSegment(rawPluginId)
  ) {
    throw new Error(`ERR_INVALID_PLUGIN_ID:${rawPluginId}`);
  }
  return rawPluginId;
}

/**
 * Validates that `rawVersion` conforms to strict semantic version syntax.
 *
 * @param {unknown} rawVersion
 * @param {string} [errCode='ERR_INVALID_VERSION']
 * @returns {string}
 */
export function assertSafeVersion(rawVersion, errCode = 'ERR_INVALID_VERSION') {
  if (typeof rawVersion !== 'string' || !SAFE_VERSION_RE.test(rawVersion)) {
    throw new Error(`${errCode}:${rawVersion}`);
  }
  return rawVersion;
}

/**
 * Validates that `fileName` is a single safe path segment without separators, colons, or reserved names.
 *
 * @param {unknown} fileName
 * @param {string} [errCode='ERR_UNSAFE_FILE_NAME']
 * @returns {string}
 */
export function assertSafeSingleFileName(fileName, errCode = 'ERR_UNSAFE_FILE_NAME') {
  if (
    typeof fileName !== 'string' ||
    !fileName ||
    CONTROL_CHAR_RE.test(fileName) ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    fileName.includes(':') ||
    fileName === '.' ||
    fileName === '..' ||
    isUnsafeWindowsSegment(fileName)
  ) {
    throw new Error(`${errCode}:${fileName}`);
  }
  return fileName;
}

/**
 * Validates a local directory path and rejects symlinks/junctions on every existing ancestor segment.
 *
 * @param {string} rawDirPath
 * @param {string} [errCode='ERR_UNSAFE_DIR']
 * @param {string} [symlinkErrCode='ERR_SYMLINK_FORBIDDEN']
 * @returns {string}
 */
export function assertSafeLocalDirPath(
  rawDirPath,
  errCode = 'ERR_UNSAFE_DIR',
  symlinkErrCode = 'ERR_SYMLINK_FORBIDDEN'
) {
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
      throw new Error(`${symlinkErrCode}:${rawDirPath}`);
    }
    if (!st.isDirectory()) {
      throw new Error(`${errCode}:${rawDirPath}`);
    }
  }
  return target;
}

/**
 * Validates an existing local directory path with zero symlink/junction ancestors and returns its realpath.
 *
 * @param {string} rawDirPath
 * @param {string} [errCode='ERR_UNSAFE_DIR']
 * @param {string} [symlinkErrCode='ERR_SYMLINK_FORBIDDEN']
 * @returns {string}
 */
export function resolveSafeLocalDir(
  rawDirPath,
  errCode = 'ERR_UNSAFE_DIR',
  symlinkErrCode = 'ERR_SYMLINK_FORBIDDEN'
) {
  const safeDir = assertSafeLocalDirPath(rawDirPath, errCode, symlinkErrCode);
  const st = lstatSafeNoFollow(safeDir);
  if (!st || !st.isDirectory()) {
    throw new Error(`${errCode}:${rawDirPath}`);
  }
  return fs.realpathSync(safeDir);
}

/**
 * Validates an existing regular local file path and every ancestor segment without following symlinks.
 *
 * @param {string} rawFilePath
 * @param {{ unsafeErrCode?: string, notFoundErrCode?: string, symlinkErrCode?: string }} [codes]
 * @returns {string}
 */
export function assertSafeLocalFilePath(
  rawFilePath,
  {
    unsafeErrCode = 'ERR_UNSAFE_FILE',
    notFoundErrCode = 'ERR_FILE_NOT_FOUND',
    symlinkErrCode = 'ERR_SYMLINK_FORBIDDEN',
  } = {}
) {
  if (isUnsafeLocalPath(rawFilePath)) {
    throw new Error(`${unsafeErrCode}:${rawFilePath}`);
  }
  const target = normalizeOsTempAlias(path.resolve(rawFilePath));
  const parsed = path.parse(target);
  const segs = target.slice(parsed.root.length).split(path.sep).filter(Boolean);
  if (segs.length === 0) {
    throw new Error(`${unsafeErrCode}:${rawFilePath}`);
  }
  let cur = parsed.root;
  for (let i = 0; i < segs.length; i += 1) {
    cur = path.join(cur, segs[i]);
    const st = lstatSafeNoFollow(cur);
    const isLeaf = i === segs.length - 1;
    if (!st) {
      throw new Error(`${notFoundErrCode}:${rawFilePath}`);
    }
    if (st.isSymbolicLink()) {
      throw new Error(`${symlinkErrCode}:${rawFilePath}`);
    }
    if (isLeaf) {
      if (!st.isFile()) {
        throw new Error(`${unsafeErrCode}:${rawFilePath}`);
      }
    } else if (!st.isDirectory()) {
      throw new Error(`${unsafeErrCode}:${rawFilePath}`);
    }
  }
  return fs.realpathSync(target);
}

/**
 * Reads a regular file using `O_NOFOLLOW` and `fstatSync` verification to prevent TOCTOU symlink swaps.
 *
 * @param {string} filePath
 * @returns {Buffer}
 */
export function readRegularFileNoFollow(filePath) {
  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(filePath, openFlags);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`ERR_NON_REGULAR_FILE:${filePath}`);
    }
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Safely creates (if absent) and resolves an output directory while verifying zero symlink/junction ancestors.
 *
 * @param {string} outDir
 * @param {string} [errCode='ERR_UNSAFE_OUT_DIR']
 * @param {string} [symlinkErrCode='ERR_SYMLINK_FORBIDDEN']
 * @returns {string}
 */
export function prepareSafeOutputDir(
  outDir,
  errCode = 'ERR_UNSAFE_OUT_DIR',
  symlinkErrCode = 'ERR_SYMLINK_FORBIDDEN'
) {
  const safeOutTarget = assertSafeLocalDirPath(outDir, errCode, symlinkErrCode);
  fs.mkdirSync(safeOutTarget, { recursive: true });
  assertSafeLocalDirPath(safeOutTarget, errCode, symlinkErrCode);
  return fs.realpathSync(safeOutTarget);
}

/**
 * Resolves a single output filename confined strictly inside `realOutDir`, rejecting existing symlinks/directories.
 *
 * @param {string} realOutDir
 * @param {string} fileName
 * @param {string} [errCode='ERR_UNSAFE_OUTPUT_TARGET']
 * @param {string} [symlinkErrCode='ERR_SYMLINK_FORBIDDEN']
 * @returns {string}
 */
export function assertSafeOutputTarget(
  realOutDir,
  fileName,
  errCode = 'ERR_UNSAFE_OUTPUT_TARGET',
  symlinkErrCode = 'ERR_SYMLINK_FORBIDDEN'
) {
  assertSafeSingleFileName(fileName, errCode);
  const fullPath = path.resolve(realOutDir, fileName);
  const rel = path.relative(realOutDir, fullPath);
  if (rel !== fileName || rel.includes(path.sep)) {
    throw new Error(`${errCode}:${fileName}`);
  }
  const st = lstatSafeNoFollow(fullPath);
  if (st && (st.isSymbolicLink() || !st.isFile())) {
    throw new Error(`${symlinkErrCode}:${fileName}`);
  }
  return fullPath;
}
