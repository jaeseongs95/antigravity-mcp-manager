/**
 * Server Name Collision Detector (`src/core/collision-detector.mjs`).
 * Detects exact & case-insensitive duplicates inside global scope and across plugin scopes.
 */

/**
 * @typedef {object} CollisionReport
 * @property {Array<{ existingName: string, conflictingName: string }>} globalCaseDuplicates
 * @property {Array<{ serverName: string, globalName: string, pluginName: string, pluginDir: string, exactMatch: boolean }>} pluginCollisions
 */

/**
 * Detects case-insensitive duplicates inside global servers and collisions against plugin servers.
 *
 * @param {string[]} [globalServerNames=[]]
 * @param {Array<{ name?: string, pluginName?: string, pluginDir?: string }>} [pluginServers=[]]
 * @returns {CollisionReport}
 */
export function detectCollisions(globalServerNames = [], pluginServers = []) {
  const seenGlobal = new Map();
  const globalCaseDuplicates = Array.from(globalServerNames, (name) => {
    const lower = String(name).toLowerCase();
    if (seenGlobal.has(lower)) {
      return {
        existingName: seenGlobal.get(lower),
        conflictingName: name,
      };
    }
    seenGlobal.set(lower, name);
    return null;
  }).filter(Boolean);

  const pluginCollisions = Array.from(pluginServers, (entry) => {
    const lower = String(entry.name || '').toLowerCase();
    if (!seenGlobal.has(lower)) return null;
    return {
      serverName: entry.name,
      globalName: seenGlobal.get(lower),
      pluginName: entry.pluginName,
      pluginDir: entry.pluginDir,
      exactMatch: seenGlobal.get(lower) === entry.name,
    };
  }).filter(Boolean);

  return {
    globalCaseDuplicates,
    pluginCollisions,
  };
}

/**
 * Finds an existing server name colliding case-insensitively with `candidateName`, ignoring `ignoreName`.
 *
 * @param {string[]} existingNames
 * @param {string} candidateName
 * @param {string | null} [ignoreName=null]
 * @returns {string | null}
 */
export function findCaseInsensitiveConflict(existingNames, candidateName, ignoreName = null) {
  const targetLower = String(candidateName || '').toLowerCase();
  const ignoreLower = ignoreName ? String(ignoreName).toLowerCase() : null;
  for (const existing of existingNames) {
    if (ignoreName && existing === ignoreName) continue;
    if (ignoreLower && existing.toLowerCase() === ignoreLower && existing === ignoreName) continue;
    if (existing.toLowerCase() === targetLower) {
      return existing;
    }
  }
  return null;
}
