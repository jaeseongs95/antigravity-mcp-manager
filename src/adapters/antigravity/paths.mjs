/**
 * Antigravity 2.0 Canonical Config & Read-Only Plugin Paths (`src/adapters/antigravity/paths.mjs`).
 *
 * Sole R/W Target: `~/.gemini/config/mcp_config.json`
 * Read-Only Plugin Roots: `~/.gemini/config/plugins`, `<workspace>/.agents/plugins`
 * Read-Only Legacy Detection: `~/.gemini/antigravity/mcp_config.json`
 * Private Backup Dir: `~/.gemini/config/.mcp-manager-backups`
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const LOCAL_FILE_URI_PREFIX_RE = /^file:\/\/\/(?![\\/])/i;
const MIXED_UNC_OR_DEVICE_PREFIX_RE = /^(?:\\\\|\/\/|\\\/|\/\\)/;
const DRIVE_RELATIVE_RE = /^[A-Za-z]:(?![\\/])/;
const WINDOWS_RESERVED_BASE_RE = /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])$/i;

/**
 * Resolves OS temporary directory aliases (e.g. macOS `/var` -> `/private/var`) to their real prefix.
 *
 * @param {string} absPath
 * @returns {string}
 */
export function normalizeOsTempAlias(absPath) {
  const tmpPrefix = path.resolve(os.tmpdir());
  const realTmp = fs.realpathSync(tmpPrefix);
  const rel = path.relative(tmpPrefix, absPath);
  if (rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))) {
    return rel ? path.join(realTmp, rel) : realTmp;
  }
  return absPath;
}

/**
 * Rejects Windows trailing spaces/dots and Windows reserved DOS device names
 * (including space/dot-padded bases before the first dot, e.g. `CON `, `NUL .txt`, `COM0`).
 *
 * @param {unknown} seg
 * @returns {boolean}
 */
export function isUnsafeWindowsSegment(seg) {
  if (typeof seg !== 'string' || !seg) return true;
  if (seg.endsWith(' ') || seg.endsWith('.')) return true;
  const dotIdx = seg.indexOf('.');
  const rawBase = dotIdx === -1 ? seg : seg.slice(0, dotIdx);
  let end = rawBase.length;
  while (end > 0 && (rawBase[end - 1] === ' ' || rawBase[end - 1] === '.')) {
    end -= 1;
  }
  const base = rawBase.slice(0, end);
  return WINDOWS_RESERVED_BASE_RE.test(base);
}

/**
 * Rejects UNC shares (including mixed-slash `\/host/share`, `/\host/share`),
 * Win32 device namespaces (`\\?\`, `\\.\`), drive-relative paths (`C:foo`),
 * control characters, trailing spaces/dots, and Windows reserved DOS device names.
 *
 * @param {unknown} rawPath
 * @returns {boolean}
 */
export function isUnsafeLocalPath(rawPath) {
  if (typeof rawPath !== 'string') return true;
  const trimmed = rawPath.trim();
  if (!trimmed || rawPath !== trimmed || CONTROL_CHAR_RE.test(rawPath)) return true;
  if (MIXED_UNC_OR_DEVICE_PREFIX_RE.test(trimmed)) return true;
  if (DRIVE_RELATIVE_RE.test(trimmed)) return true;
  const withoutDrive = /^[A-Za-z]:[\\/]/.test(trimmed) ? trimmed.slice(2) : trimmed;
  if (withoutDrive.includes(':')) return true;

  const norm = path.normalize(trimmed);
  if (MIXED_UNC_OR_DEVICE_PREFIX_RE.test(norm)) return true;
  const winNorm = path.win32.normalize(trimmed);
  if (winNorm.startsWith('\\\\')) return true;

  const segs = rawPath.split(/[\\/]+/).filter(Boolean);
  for (const seg of segs) {
    if (seg === '.' || seg === '..') continue;
    if (isUnsafeWindowsSegment(seg)) return true;
  }
  return false;
}

/**
 * Converts a local `file://` workspace URI to a safe local filesystem path.
 * Fails closed (`null`) for any non-empty hostname (remote UNC SMB/NTLMv2 share)
 * or unsafe path pattern.
 *
 * @param {unknown} rawUri
 * @returns {string | null}
 */
export function workspaceUriToLocalPath(rawUri) {
  if (typeof rawUri !== 'string') return null;
  const trimmed = rawUri.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return null;
  const parsed = URL.parse(trimmed);
  if (
    !parsed ||
    parsed.protocol !== 'file:' ||
    parsed.hostname !== '' ||
    !LOCAL_FILE_URI_PREFIX_RE.test(trimmed)
  ) {
    return null;
  }
  try {
    const localPath = fileURLToPath(parsed);
    if (isUnsafeLocalPath(localPath)) return null;
    return localPath;
  } catch (err) {
    if (
      err instanceof TypeError ||
      err?.code === 'ERR_INVALID_FILE_URL_PATH' ||
      err?.code === 'ERR_INVALID_FILE_URL_HOST' ||
      err?.code === 'ERR_INVALID_URL_SCHEME'
    ) {
      return null;
    }
    throw err;
  }
}

/**
 * Resolves canonical Antigravity global config, read-only plugin roots, legacy config, and private backup paths.
 *
 * @param {{ homeDir?: string | null, workspaceUris?: string[] }} [options]
 * @returns {{ configDir: string, globalConfigPath: string, pluginRoots: string[], legacyConfigPath: string, backupDir: string }}
 */
export function resolveAntigravityPaths({ homeDir = null, workspaceUris = [] } = {}) {
  const home = homeDir || process.env.USERPROFILE || process.env.HOME || os.homedir();
  if (isUnsafeLocalPath(home)) {
    throw new Error('ERR_UNSAFE_HOME_DIR');
  }
  const configDir = path.join(home, '.gemini', 'config');
  const globalConfigPath = path.join(configDir, 'mcp_config.json');
  const globalPluginsDir = path.join(configDir, 'plugins');
  const legacyConfigPath = path.join(home, '.gemini', 'antigravity', 'mcp_config.json');
  const backupDir = path.join(configDir, '.mcp-manager-backups');

  const pluginRoots = [globalPluginsDir];
  for (const uri of Array.isArray(workspaceUris) ? workspaceUris : []) {
    const wsPath = workspaceUriToLocalPath(uri);
    if (!wsPath) continue;
    pluginRoots.push(path.join(wsPath, '.agents', 'plugins'));
  }

  return {
    configDir,
    globalConfigPath,
    pluginRoots,
    legacyConfigPath,
    backupDir,
  };
}
