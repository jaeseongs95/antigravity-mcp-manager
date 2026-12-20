/**
 * Node.js runtime minimum-version policy and fail-fast guard for Antigravity MCP Manager v5+
 * (`src/adapters/node-version-guard.mjs`).
 *
 * Aligns local Node.js CLI scripts and standalone loopback server entry points with Extenra v4.0.0's
 * Node.js `>= 24.0.0` (Active LTS) runtime baseline with zero external dependencies.
 */

export const MIN_NODE_MAJOR = 24;
export const MIN_NODE_RANGE = '>=24.0.0';

/**
 * @typedef {object} NodeVersionCheckResult
 * @property {boolean} ok - Whether the inspected Node.js version satisfies the minimum major version.
 * @property {number | null} major - Parsed major version number, or `null` when malformed.
 * @property {string} version - Raw version string inspected.
 * @property {number} minMajor - Required minimum Node.js major version.
 * @property {string | null} reason - Error code (`ERR_UNSUPPORTED_NODE_VERSION`) when unsupported, otherwise `null`.
 * @property {string | null} message - Human-readable diagnostic message when unsupported, otherwise `null`.
 */

/**
 * Parses the leading major version number from a Node.js version string (e.g. `"24.19.0"` or `"v24.19.0"`).
 *
 * @param {string} versionStr
 * @returns {number | null}
 */
export function parseNodeMajor(versionStr) {
  if (typeof versionStr !== 'string') return null;
  const match = /^v?(0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(
    versionStr.trim()
  );
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(major) ? major : null;
}

/**
 * Evaluates whether a Node.js runtime version satisfies the minimum supported major version.
 *
 * @param {string} [versionStr=process.versions.node]
 * @param {number} [minMajor=MIN_NODE_MAJOR]
 * @returns {NodeVersionCheckResult}
 */
export function checkNodeVersion(versionStr = process.versions.node, minMajor = MIN_NODE_MAJOR) {
  const normalized = typeof versionStr === 'string' ? versionStr.trim() : '';
  const major = parseNodeMajor(normalized);
  if (major !== null && major >= minMajor) {
    return Object.freeze({
      ok: true,
      major,
      version: normalized,
      minMajor,
      reason: null,
      message: null,
    });
  }
  const display = normalized || 'unknown';
  return Object.freeze({
    ok: false,
    major,
    version: display,
    minMajor,
    reason: 'ERR_UNSUPPORTED_NODE_VERSION',
    message: `Antigravity MCP Manager requires Node.js >= ${minMajor}.0.0 (detected: ${display}). Please upgrade Node.js to v${minMajor} LTS or newer.`,
  });
}

/**
 * Asserts that the active or supplied Node.js version meets the minimum supported major version.
 * Throws an `Error` with `.code = 'ERR_UNSUPPORTED_NODE_VERSION'` when unsupported.
 *
 * @param {string} [versionStr=process.versions.node]
 * @param {number} [minMajor=MIN_NODE_MAJOR]
 * @returns {NodeVersionCheckResult}
 */
export function assertSupportedNodeVersion(versionStr = process.versions.node, minMajor = MIN_NODE_MAJOR) {
  const result = checkNodeVersion(versionStr, minMajor);
  if (!result.ok) {
    const err = new Error(result.message);
    err.code = result.reason;
    throw err;
  }
  return result;
}
