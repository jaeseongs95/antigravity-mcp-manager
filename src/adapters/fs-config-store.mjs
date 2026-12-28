/**
 * Local Filesystem `ConfigStorePort` with Write Jail, Ancestor Symlink/Junction Guard,
 * TOCTOU-Safe Advisory Lock, Mandatory SHA-256 CAS, Private Backup, and Same-FS Atomic Replace.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { setTimeout as sleepAsync } from 'node:timers/promises';
import { ERROR_CODES } from '../core/model.mjs';
import { sanitizeJsonParseErrorMessage } from '../core/secret-redactor.mjs';
import { sha256Hex } from '../core/sha256.mjs';
import { isUnsafeLocalPath, normalizeOsTempAlias, workspaceUriToLocalPath } from './antigravity/paths.mjs';

export { normalizeOsTempAlias };

const LOCK_STALE_MS = 15000;
const RETRYABLE_RENAME_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);
const IGNORABLE_CHMOD_CODES = new Set(['ENOTSUP', 'ENOSYS', 'EINVAL']);
const IGNORABLE_PLUGIN_FS_CODES = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP']);
const OPEN_NOFOLLOW_RDONLY = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);

function isInsidePluginTree(targetPath, pluginRoots = []) {
  const normalizedTarget = targetPath.replace(/\\/g, '/').toLowerCase();
  if (
    normalizedTarget.includes('/.gemini/config/plugins/') ||
    normalizedTarget.includes('/.agents/plugins/') ||
    normalizedTarget.endsWith('/.gemini/config/plugins') ||
    normalizedTarget.endsWith('/.agents/plugins')
  ) {
    return true;
  }
  const resolvedTarget = path.resolve(targetPath);
  for (const root of Array.isArray(pluginRoots) ? pluginRoots : []) {
    if (!root || typeof root !== 'string') continue;
    const rel = path.relative(path.resolve(root), resolvedTarget);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      return true;
    }
  }
  const lastPluginsIdx = normalizedTarget.lastIndexOf('/plugins/');
  if (lastPluginsIdx !== -1) {
    const afterPlugins = normalizedTarget.slice(lastPluginsIdx + '/plugins/'.length);
    if (!/(?:^|\/)\.gemini\/config\//.test(afterPlugins)) {
      return true;
    }
  } else if (normalizedTarget.endsWith('/plugins')) {
    return true;
  }
  return false;
}

function readRegularFileNoFollow(filePath) {
  let fd = null;
  let primaryErr = null;
  let closeErrToThrow = null;
  let result = null;
  try {
    fd = fs.openSync(filePath, OPEN_NOFOLLOW_RDONLY);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      throw Object.assign(
        new Error('Write jail violation: target path is not a regular file.'),
        { code: ERROR_CODES.WRITE_JAIL_VIOLATION }
      );
    }
    if (st.nlink > 1) {
      throw Object.assign(
        new Error('Write jail violation: hardlinked file is forbidden.'),
        { code: ERROR_CODES.WRITE_JAIL_VIOLATION }
      );
    }
    result = { exists: true, rawText: fs.readFileSync(fd, 'utf8') };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      result = { exists: false, rawText: '' };
    } else if (err && err.code === 'ELOOP') {
      primaryErr = Object.assign(
        new Error(`Write jail violation: symbolic link detected at "${filePath}".`),
        { code: ERROR_CODES.WRITE_JAIL_VIOLATION, cause: err }
      );
      throw primaryErr;
    } else {
      primaryErr = err;
      throw err;
    }
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (closeErr) {
        if (!primaryErr && closeErr?.code !== 'EBADF') {
          closeErrToThrow = closeErr;
        }
      }
    }
  }
  if (closeErrToThrow) {
    throw closeErrToThrow;
  }
  return result;
}

function assertCanonicalWriteTarget(globalConfigPath, pluginRoots = []) {
  if (isUnsafeLocalPath(globalConfigPath)) {
    throw Object.assign(
      new Error('Write jail violation: unsafe UNC, device, or reserved path is forbidden.'),
      { code: ERROR_CODES.WRITE_JAIL_VIOLATION }
    );
  }
  const resolved = path.resolve(globalConfigPath);
  const base = path.basename(resolved).toLowerCase();
  if (base !== 'mcp_config.json') {
    throw Object.assign(
      new Error(`Write jail violation: only mcp_config.json may be written (got "${base}").`),
      { code: ERROR_CODES.WRITE_JAIL_VIOLATION }
    );
  }
  const normalizedSlashes = resolved.replace(/\\/g, '/').toLowerCase();
  if (isInsidePluginTree(resolved, pluginRoots)) {
    throw Object.assign(
      new Error('Write jail violation: plugin mcp_config.json files are strictly read-only.'),
      { code: ERROR_CODES.WRITE_JAIL_VIOLATION }
    );
  }
  if (normalizedSlashes.endsWith('/antigravity/mcp_config.json')) {
    throw Object.assign(
      new Error('Write jail violation: legacy ~/.gemini/antigravity/mcp_config.json is strictly read-only.'),
      { code: ERROR_CODES.WRITE_JAIL_VIOLATION }
    );
  }
  return resolved;
}

/**
 * Walks EVERY ancestor and leaf segment from filesystem root to `targetPath` via `lstatSync`
 * (normalizing OS temp aliases such as macOS `/var -> /private/var`) to block symlinks and
 * Windows NTFS junctions at any depth, including dangling symlinks.
 */
function verifyNoSymlinkInChain(targetPath, { createParent = false } = {}) {
  const resolved = normalizeOsTempAlias(path.resolve(targetPath));
  const parsed = path.parse(resolved);
  const segs = resolved.slice(parsed.root.length).split(path.sep).filter(Boolean);
  let current = parsed.root;

  for (let i = 0; i < segs.length; i += 1) {
    current = path.join(current, segs[i]);
    const isLeaf = i === segs.length - 1;
    let lst;
    try {
      lst = fs.lstatSync(current);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        if (!isLeaf && createParent) {
          fs.mkdirSync(current, { recursive: true });
          continue;
        }
        break;
      }
      throw err;
    }
    if (lst.isSymbolicLink()) {
      throw Object.assign(
        new Error(`Write jail violation: symbolic link / junction detected at "${current}".`),
        { code: ERROR_CODES.WRITE_JAIL_VIOLATION }
      );
    }
    if (isLeaf) {
      if (!lst.isFile()) {
        throw Object.assign(
          new Error('Write jail violation: target path is not a regular file.'),
          { code: ERROR_CODES.WRITE_JAIL_VIOLATION }
        );
      }
    } else if (!lst.isDirectory()) {
      throw Object.assign(
        new Error(`Write jail violation: ancestor path is not a directory at "${current}".`),
        { code: ERROR_CODES.WRITE_JAIL_VIOLATION }
      );
    }
  }
  return resolved;
}

function acquireLock(lockPath) {
  const ownerToken = crypto.randomBytes(16).toString('hex');
  const payload = JSON.stringify({ pid: process.pid, token: ownerToken, createdAt: Date.now() });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, payload, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      return ownerToken;
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        let st;
        try {
          st = fs.lstatSync(lockPath);
        } catch (statErr) {
          if (statErr && statErr.code === 'ENOENT') continue;
          throw statErr;
        }
        if (st.isSymbolicLink()) {
          throw Object.assign(
            new Error(`Write jail violation: symbolic link detected at lock path "${lockPath}".`),
            { code: ERROR_CODES.WRITE_JAIL_VIOLATION }
          );
        }
        if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
          // Atomic TOCTOU-safe stale lock reclaim: only one racer wins renameSync
          const tomb = `${lockPath}.stale.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
          try {
            fs.renameSync(lockPath, tomb);
            try {
              fs.unlinkSync(tomb);
            } catch (unlinkErr) {
              if (!unlinkErr || unlinkErr.code !== 'ENOENT') {
                process.emitWarning(`Failed to remove reclaimed lock tombstone: ${unlinkErr?.code || 'IO_ERROR'}`, {
                  code: 'AGY_MCP_LOCK_CLEANUP',
                });
              }
            }
            continue;
          } catch (renErr) {
            if (renErr && renErr.code === 'ENOENT') continue;
            if (renErr && (renErr.code === 'EEXIST' || renErr.code === 'ENOTEMPTY' || renErr.code === 'EBUSY')) {
              return null;
            }
            throw renErr;
          }
        }
        return null;
      }
      throw err;
    }
  }
  return null;
}

function releaseLock(lockPath, ownerToken) {
  if (!ownerToken) return;
  try {
    const st = fs.lstatSync(lockPath);
    if (st.isSymbolicLink()) return;
    const { exists: lockExists, rawText: raw } = readRegularFileNoFollow(lockPath);
    if (!lockExists) return;
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (parseErr) {
      if (!(parseErr instanceof SyntaxError)) throw parseErr;
      return;
    }
    if (parsed && parsed.token === ownerToken) {
      fs.unlinkSync(lockPath);
    }
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return;
    process.emitWarning(`Failed to release lock cleanly: ${err?.code || 'IO_ERROR'}`, {
      code: 'AGY_MCP_LOCK_RELEASE',
    });
  }
}

async function atomicWriteSameFs(targetPath, content) {
  const dir = path.dirname(targetPath);
  const tmpPath = path.join(
    dir,
    `.${path.basename(targetPath)}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`
  );
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, 'wx', 0o600);
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;

    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        fs.renameSync(tmpPath, targetPath);
        return;
      } catch (err) {
        lastErr = err;
        if (!RETRYABLE_RENAME_CODES.has(err?.code)) throw err;
        await sleepAsync(25 * (attempt + 1));
      }
    }
    throw lastErr;
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (closeErr) {
        if (closeErr?.code !== 'EBADF') {
          process.emitWarning(`Failed to close temp config descriptor: ${closeErr?.code || 'IO_ERROR'}`, {
            code: 'AGY_MCP_TMP_CLOSE',
          });
        }
      }
    }
    try {
      fs.unlinkSync(tmpPath);
    } catch (unlinkErr) {
      if (unlinkErr && unlinkErr.code !== 'ENOENT') {
        process.emitWarning(`Failed to remove temp config file: ${unlinkErr?.code || 'IO_ERROR'}`, {
          code: 'AGY_MCP_TMP_CLEANUP',
        });
      }
    }
    throw err;
  }
}

async function writePrivateBackup(backupDir, rawText, pluginRoots = []) {
  if (!backupDir) return null;
  if (isUnsafeLocalPath(backupDir)) {
    throw Object.assign(
      new Error('Write jail violation: unsafe backupDir path is forbidden.'),
      { code: ERROR_CODES.WRITE_JAIL_VIOLATION }
    );
  }
  const resolvedBackupDir = path.resolve(backupDir);
  if (isInsidePluginTree(resolvedBackupDir, pluginRoots)) {
    throw Object.assign(
      new Error('Write jail violation: backupDir must not reside inside a plugin directory.'),
      { code: ERROR_CODES.WRITE_JAIL_VIOLATION }
    );
  }
  const backupPath = path.join(resolvedBackupDir, 'mcp_config.last-good.json');
  verifyNoSymlinkInChain(backupPath, { createParent: true });
  try {
    fs.chmodSync(resolvedBackupDir, 0o700);
  } catch (err) {
    if (!err || !IGNORABLE_CHMOD_CODES.has(err.code)) throw err;
  }
  await atomicWriteSameFs(backupPath, rawText);
  try {
    fs.chmodSync(backupPath, 0o600);
  } catch (err) {
    if (!err || !IGNORABLE_CHMOD_CODES.has(err.code)) throw err;
  }
  return backupPath;
}

function isPathInsideDir(childReal, parentReal) {
  const rel = path.relative(parentReal, childReal);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function lstatSafe(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      return null;
    }
    throw err;
  }
}

function isNonSymlinkDirChain(rawDirPath) {
  const resolved = normalizeOsTempAlias(path.resolve(rawDirPath));
  const parsed = path.parse(resolved);
  const segs = resolved.slice(parsed.root.length).split(path.sep).filter(Boolean);
  let current = parsed.root;
  for (const seg of segs) {
    current = path.join(current, seg);
    const st = lstatSafe(current);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) return null;
  }
  return resolved;
}

function resolveConfinedChildDir(parentReal, childName) {
  const childPath = path.join(parentReal, childName);
  const st = lstatSafe(childPath);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) return null;
  const childReal = fs.realpathSync(childPath);
  return isPathInsideDir(childReal, parentReal) ? childReal : null;
}

function resolveSafePluginRoot(root, pluginScope, explicitWsPath = null) {
  if (!root || isUnsafeLocalPath(root)) return null;
  if (pluginScope === 'workspace') {
    const inferredWs =
      explicitWsPath ||
      (path.basename(root) === 'plugins' && path.basename(path.dirname(root)) === '.agents'
        ? path.dirname(path.dirname(root))
        : null);
    if (inferredWs) {
      if (isUnsafeLocalPath(inferredWs)) return null;
      const safeWs = isNonSymlinkDirChain(inferredWs);
      if (!safeWs) return null;
      const wsReal = fs.realpathSync(safeWs);
      const agentsReal = resolveConfinedChildDir(wsReal, '.agents');
      if (!agentsReal) return null;
      const pluginsReal = resolveConfinedChildDir(agentsReal, 'plugins');
      if (!pluginsReal || !isPathInsideDir(pluginsReal, wsReal)) return null;
      return pluginsReal;
    }
  }
  const safeRoot = isNonSymlinkDirChain(root);
  if (!safeRoot) return null;
  return fs.realpathSync(safeRoot);
}

/**
 * Creates a write-jailed local filesystem `ConfigStorePort` enforcing symlink/junction guards,
 * advisory locking, SHA-256 CAS, private backups, and same-filesystem atomic replacement.
 *
 * @param {{ globalConfigPath: string, pluginRoots?: string[], legacyConfigPath?: string | null, backupDir?: string | null }} options
 * @returns {import('../core/ports.mjs').ConfigStorePort}
 */
export function createFsConfigStore({
  globalConfigPath,
  pluginRoots = [],
  legacyConfigPath = null,
  backupDir = null,
}) {
  const canonicalTarget = assertCanonicalWriteTarget(globalConfigPath, pluginRoots);
  const lockPath = `${canonicalTarget}.lock`;

  async function readGlobalConfig() {
    const safeTarget = verifyNoSymlinkInChain(canonicalTarget, { createParent: false });
    const { exists, rawText } = readRegularFileNoFollow(safeTarget);
    if (!exists) {
      return {
        exists: false,
        rawText: '',
        sha256: null,
        displayPath: canonicalTarget,
      };
    }
    return {
      exists: true,
      rawText,
      sha256: await sha256Hex(rawText),
      displayPath: canonicalTarget,
    };
  }

  async function writeGlobalConfig({ rawText, expectedSha256 }) {
    if (expectedSha256 === undefined) {
      return {
        ok: false,
        code: ERROR_CODES.VALIDATION_ERROR,
        error: 'expectedSha256 is required (pass null only when creating a new file).',
      };
    }

    let safeTarget;
    try {
      safeTarget = verifyNoSymlinkInChain(canonicalTarget, { createParent: true });
    } catch (err) {
      return {
        ok: false,
        code: err?.code || ERROR_CODES.WRITE_JAIL_VIOLATION,
        error: err?.message || String(err),
      };
    }

    let lockToken = null;
    try {
      lockToken = acquireLock(lockPath);
    } catch (err) {
      return {
        ok: false,
        code: err?.code || ERROR_CODES.IO_ERROR,
        error: err?.message || String(err),
      };
    }
    if (!lockToken) {
      return {
        ok: false,
        code: ERROR_CODES.LOCK_BUSY,
        error: 'Another save operation is currently holding mcp_config.json.lock.',
      };
    }

    try {
      // Re-verify symlink/junction chain inside the lock to close TOCTOU window
      safeTarget = verifyNoSymlinkInChain(canonicalTarget, { createParent: true });
      const { exists, rawText: currentText } = readRegularFileNoFollow(safeTarget);
      const currentSha = exists ? await sha256Hex(currentText) : null;

      if (currentSha !== expectedSha256) {
        return {
          ok: false,
          code: ERROR_CODES.CONFLICT,
          error: 'mcp_config.json changed on disk before save could commit.',
          actualSha256: currentSha,
        };
      }

      if (exists && currentText.trim()) {
        let validJson = false;
        try {
          JSON.parse(currentText);
          validJson = true;
        } catch (parseErr) {
          // Do not overwrite last-good backup with malformed JSON
          if (!(parseErr instanceof SyntaxError)) throw parseErr;
        }
        if (validJson) {
          await writePrivateBackup(backupDir, currentText, pluginRoots);
        }
      }

      await atomicWriteSameFs(safeTarget, String(rawText));
      return {
        ok: true,
        sha256: await sha256Hex(String(rawText)),
      };
    } catch (err) {
      return {
        ok: false,
        code: err?.code || ERROR_CODES.IO_ERROR,
        error: err?.message || String(err),
      };
    } finally {
      releaseLock(lockPath, lockToken);
    }
  }

  async function readPluginConfigs({ workspaceUris = [] } = {}) {
    const results = [];
    const seenPaths = new Set();

    const effectiveRoots = pluginRoots.map((root, idx) => ({
      root,
      pluginScope: idx === 0 ? 'global' : 'workspace',
      scopePrefix: idx === 0 ? 'global' : `workspace:${idx - 1}`,
      wsPath: null,
    }));
    let wsCounter = Math.max(0, pluginRoots.length - 1);
    for (const uri of Array.isArray(workspaceUris) ? workspaceUris : []) {
      const wsPath = workspaceUriToLocalPath(uri);
      if (!wsPath) continue;
      effectiveRoots.push({
        root: path.join(wsPath, '.agents', 'plugins'),
        pluginScope: 'workspace',
        scopePrefix: `workspace:${wsCounter}`,
        wsPath,
      });
      wsCounter += 1;
    }

    for (const { root, pluginScope, scopePrefix, wsPath } of effectiveRoots) {
      let rootReal;
      let entries;
      try {
        rootReal = resolveSafePluginRoot(root, pluginScope, wsPath);
        if (!rootReal) continue;
        entries = fs.readdirSync(rootReal, { withFileTypes: true });
      } catch (err) {
        if (err && IGNORABLE_PLUGIN_FS_CODES.has(err.code)) continue;
        throw err;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
        const pluginDir = entry.name;
        const pluginId = `${scopePrefix}:${pluginDir}`;
        const pluginPath = path.join(rootReal, pluginDir);
        const pluginStat = lstatSafe(pluginPath);
        if (!pluginStat || pluginStat.isSymbolicLink() || !pluginStat.isDirectory()) continue;
        const mcpPath = path.join(pluginPath, 'mcp_config.json');
        const mcpStat = lstatSafe(mcpPath);
        if (!mcpStat || mcpStat.isSymbolicLink() || !mcpStat.isFile()) continue;
        try {
          const pluginReal = fs.realpathSync(pluginPath);
          if (!isPathInsideDir(pluginReal, rootReal)) continue;
          const realMcp = fs.realpathSync(mcpPath);
          if (!isPathInsideDir(realMcp, pluginReal)) continue;
          if (seenPaths.has(realMcp)) continue;
          seenPaths.add(realMcp);

          let pluginName = pluginDir;
          const manifestPath = path.join(pluginReal, 'plugin.json');
          const manifestStat = lstatSafe(manifestPath);
          if (manifestStat && !manifestStat.isSymbolicLink() && manifestStat.isFile()) {
            try {
              const realManifest = fs.realpathSync(manifestPath);
              if (isPathInsideDir(realManifest, pluginReal)) {
                const { exists: mExists, rawText: mRaw } = readRegularFileNoFollow(realManifest);
                const m = mExists ? JSON.parse(mRaw) : null;
                if (typeof m?.displayName === 'string' && m.displayName.trim()) pluginName = m.displayName.trim();
                else if (typeof m?.name === 'string' && m.name.trim()) pluginName = m.name.trim();
              }
            } catch {
              // Fall back to directory name
            }
          }
          const { exists: mcpExists, rawText } = readRegularFileNoFollow(realMcp);
          if (!mcpExists) continue;
          results.push({
            pluginId,
            pluginScope,
            pluginName,
            pluginDir,
            rawText,
            displayPath: realMcp,
          });
        } catch (err) {
          if (err && (IGNORABLE_PLUGIN_FS_CODES.has(err.code) || err.code === ERROR_CODES.WRITE_JAIL_VIOLATION)) {
            continue;
          }
          throw err;
        }
      }
    }
    return results.toSorted((a, b) => a.pluginId.localeCompare(b.pluginId));
  }

  async function readLegacyConfig() {
    if (!legacyConfigPath || isUnsafeLocalPath(legacyConfigPath)) {
      return { exists: false, rawText: '', displayPath: legacyConfigPath || '' };
    }
    try {
      const rawStat = lstatSafe(legacyConfigPath);
      if (rawStat && rawStat.isDirectory()) {
        return { exists: false, rawText: '', displayPath: legacyConfigPath };
      }
      const safeLegacy = verifyNoSymlinkInChain(legacyConfigPath, { createParent: false });
      const { exists, rawText } = readRegularFileNoFollow(safeLegacy);
      if (!exists) {
        return { exists: false, rawText: '', displayPath: legacyConfigPath };
      }
      return {
        exists: true,
        rawText,
        displayPath: legacyConfigPath,
      };
    } catch (err) {
      if (err && err.code === ERROR_CODES.WRITE_JAIL_VIOLATION) {
        throw err;
      }
      if (err && IGNORABLE_PLUGIN_FS_CODES.has(err.code)) {
        return { exists: false, rawText: '', displayPath: legacyConfigPath };
      }
      throw err;
    }
  }

  async function restoreLastBackup({ expectedSha256 } = {}) {
    if (expectedSha256 === undefined) {
      return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, error: 'expectedSha256 is required for CAS-protected backup restore.' };
    }
    if (!backupDir) {
      return { ok: false, code: ERROR_CODES.NOT_FOUND, error: 'Backup directory is not configured.' };
    }
    if (isUnsafeLocalPath(backupDir)) {
      return { ok: false, code: ERROR_CODES.WRITE_JAIL_VIOLATION, error: 'Write jail violation: unsafe backupDir path is forbidden.' };
    }
    const backupPath = path.join(path.resolve(backupDir), 'mcp_config.last-good.json');
    let safeBackupPath;
    try {
      safeBackupPath = verifyNoSymlinkInChain(backupPath, { createParent: false });
    } catch (err) {
      return { ok: false, code: err?.code || ERROR_CODES.WRITE_JAIL_VIOLATION, error: err?.message || String(err) };
    }

    let backupRead;
    try {
      backupRead = readRegularFileNoFollow(safeBackupPath);
    } catch (err) {
      return { ok: false, code: err?.code || ERROR_CODES.WRITE_JAIL_VIOLATION, error: err?.message || String(err) };
    }
    if (!backupRead.exists) {
      return { ok: false, code: ERROR_CODES.NOT_FOUND, error: 'No previous backup file found.' };
    }

    const backupText = backupRead.rawText;
    try {
      JSON.parse(backupText);
    } catch (err) {
      return { ok: false, code: ERROR_CODES.MALFORMED_JSON, error: sanitizeJsonParseErrorMessage(err) };
    }

    let safeTarget;
    try {
      safeTarget = verifyNoSymlinkInChain(canonicalTarget, { createParent: true });
    } catch (err) {
      return { ok: false, code: err?.code || ERROR_CODES.WRITE_JAIL_VIOLATION, error: err?.message || String(err) };
    }

    let lockToken = null;
    try {
      lockToken = acquireLock(lockPath);
    } catch (err) {
      return { ok: false, code: err?.code || ERROR_CODES.IO_ERROR, error: err?.message || String(err) };
    }
    if (!lockToken) {
      return { ok: false, code: ERROR_CODES.LOCK_BUSY, error: 'Lock busy while restoring backup.' };
    }
    try {
      // Re-verify symlink/junction chain inside the lock to close TOCTOU window
      safeTarget = verifyNoSymlinkInChain(canonicalTarget, { createParent: true });
      const { exists, rawText: currentText } = readRegularFileNoFollow(safeTarget);
      const currentSha = exists ? await sha256Hex(currentText) : null;
      if (currentSha !== expectedSha256) {
        return {
          ok: false,
          code: ERROR_CODES.CONFLICT,
          error: 'mcp_config.json changed on disk before backup restore could commit.',
          actualSha256: currentSha,
        };
      }
      await atomicWriteSameFs(safeTarget, backupText);
      return { ok: true, sha256: await sha256Hex(backupText) };
    } catch (err) {
      return { ok: false, code: err?.code || ERROR_CODES.IO_ERROR, error: err?.message || String(err) };
    } finally {
      releaseLock(lockPath, lockToken);
    }
  }

  return {
    readGlobalConfig,
    writeGlobalConfig,
    readPluginConfigs,
    readLegacyConfig,
    restoreLastBackup,
  };
}
