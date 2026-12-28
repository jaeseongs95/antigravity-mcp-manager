/**
 * Lossless JSON Document Engine with Fail-Closed Parsing & SHA-256 CAS (`src/core/document-engine.mjs`).
 *
 * Invariants:
 * 1. Never coerces malformed JSON into `{ mcpServers: {} }`.
 * 2. Preserves all unknown top-level keys and unknown per-server keys losslessly.
 * 3. Rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
 * 4. Detects line endings (`\r\n` vs `\n`) and preserves them on serialization.
 */

import { ERROR_CODES, FORBIDDEN_OBJECT_KEYS, isPlainObject } from './model.mjs';
import { sanitizeJsonParseErrorMessage } from './secret-redactor.mjs';
import { sha256Hex } from './sha256.mjs';

const _WeakSetProtoHas = WeakSet.prototype.has;
const _WeakSetProtoAdd = WeakSet.prototype.add;
const _ReflectApply = Reflect.apply;
const _ObjectHasOwn = Object.hasOwn;
const _ObjectEntries = Object.entries;
const _ObjectKeys = Object.keys;

/**
 * Maximum allowed JSON nesting depth in config documents.
 * Prevents V8 `JSON.stringify` call-stack overflow and quadratic 2-space indent amplification.
 *
 * @type {64}
 */
export const MAX_JSON_NESTING_DEPTH = 64;

function detectEol(text) {
  return String(text || '').includes('\r\n') ? '\r\n' : '\n';
}

function extractSyntaxPosition(rawText, errorMessage) {
  const posMatch = /position\s+(\d+)/i.exec(String(errorMessage || ''));
  if (!posMatch) return { line: null, column: null };
  const offset = Number(posMatch[1]);
  if (!Number.isFinite(offset) || offset < 0) return { line: null, column: null };
  const slice = rawText.slice(0, offset);
  const lines = slice.split('\n');
  return {
    line: lines.length,
    column: lines[lines.length - 1].length + 1,
  };
}

function inspectDocumentStructure(root, maxDepth = MAX_JSON_NESTING_DEPTH) {
  if (!root || typeof root !== 'object') return null;
  const stack = [{ node: root, depth: 0 }];
  const seen = new WeakSet();
  while (stack.length > 0) {
    const current = stack.pop();
    const { node, depth } = current;
    if (depth > maxDepth) {
      return { kind: 'depth', maxDepth };
    }
    if (!node || typeof node !== 'object' || _ReflectApply(_WeakSetProtoHas, seen, [node])) continue;
    _ReflectApply(_WeakSetProtoAdd, seen, [node]);
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i -= 1) {
        const item = node[i];
        if (item && typeof item === 'object') {
          stack.push({ node: item, depth: depth + 1 });
        }
      }
      continue;
    }
    const entries = _ObjectEntries(node);
    for (let i = 0; i < entries.length; i += 1) {
      const [key] = entries[i];
      if (FORBIDDEN_OBJECT_KEYS.has(key)) return { kind: 'forbidden', key };
    }
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const [, value] = entries[i];
      if (value && typeof value === 'object') {
        stack.push({ node: value, depth: depth + 1 });
      }
    }
  }
  return null;
}

/**
 * @typedef {object} ParsedConfigDocument
 * @property {boolean} ok
 * @property {string} [code]
 * @property {boolean} exists
 * @property {string | null} sha256
 * @property {'\n' | '\r\n'} eol
 * @property {Record<string, unknown> | null} doc
 * @property {Record<string, Record<string, unknown>>} servers
 * @property {string} rawText
 * @property {{ message: string, line: number | null, column: number | null } | null} parseError
 */

function readOwnPlainEntry(obj, key) {
  if (!isPlainObject(obj)) return undefined;
  const entries = _ObjectEntries(obj);
  for (let i = 0; i < entries.length; i += 1) {
    if (entries[i][0] === key) return entries[i][1];
  }
  return undefined;
}

function replacePlainKey(obj, key, value) {
  const entries = [];
  let replaced = false;
  for (const [k, v] of Object.entries(obj)) {
    if (k === key) {
      entries.push([k, value]);
      replaced = true;
    } else {
      entries.push([k, v]);
    }
  }
  if (!replaced) {
    entries.push([key, value]);
  }
  return Object.fromEntries(entries);
}

/**
 * Parses `rawText` fail-closed.
 * - `exists === false` -> empty valid document `{ mcpServers: {} }` with `sha256: null`.
 * - `exists === true` and whitespace-only -> fail-closed `MALFORMED_JSON` (never silently overwrites empty/corrupt file).
 *
 * @param {string} rawText
 * @param {boolean} [exists=true]
 * @param {string} [serversRootKey='mcpServers']
 * @returns {Promise<ParsedConfigDocument>}
 */
export async function parseConfigDocument(rawText, exists = true, serversRootKey = 'mcpServers') {
  if (!exists) {
    return {
      ok: true,
      exists: false,
      sha256: null,
      eol: '\n',
      doc: Object.fromEntries([[serversRootKey, {}]]),
      servers: {},
      rawText: '',
      parseError: null,
    };
  }

  const text = String(rawText ?? '');
  const sha256 = await sha256Hex(text);
  const eol = detectEol(text);

  if (!text.trim()) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED_JSON,
      exists: true,
      sha256,
      eol,
      doc: null,
      servers: {},
      rawText: text,
      parseError: {
        message: 'Config file is empty (0 bytes) and cannot be parsed as JSON.',
        line: 1,
        column: 1,
      },
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const pos = extractSyntaxPosition(text, err?.message);
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED_JSON,
      exists: true,
      sha256,
      eol,
      doc: null,
      servers: {},
      rawText: text,
      parseError: {
        message: sanitizeJsonParseErrorMessage(err),
        line: pos.line,
        column: pos.column,
      },
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED_JSON,
      exists: true,
      sha256,
      eol,
      doc: null,
      servers: {},
      rawText: text,
      parseError: {
        message: 'Top-level JSON value must be an object.',
        line: 1,
        column: 1,
      },
    };
  }

  const structureIssue = inspectDocumentStructure(parsed, MAX_JSON_NESTING_DEPTH);
  if (structureIssue) {
    return {
      ok: false,
      code: ERROR_CODES.VALIDATION_ERROR,
      exists: true,
      sha256,
      eol,
      doc: null,
      servers: {},
      rawText: text,
      parseError: {
        message:
          structureIssue.kind === 'depth'
            ? `Config JSON exceeds maximum nesting depth (${structureIssue.maxDepth}).`
            : `Forbidden key "${structureIssue.key}" detected in config JSON.`,
        line: null,
        column: null,
      },
    };
  }

  const serversObj = readOwnPlainEntry(parsed, serversRootKey);
  if (serversObj !== undefined && !isPlainObject(serversObj)) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED_JSON,
      exists: true,
      sha256,
      eol,
      doc: null,
      servers: {},
      rawText: text,
      parseError: {
        message: `"${serversRootKey}" must be a JSON object.`,
        line: null,
        column: null,
      },
    };
  }

  return {
    ok: true,
    exists: true,
    sha256,
    eol,
    doc: parsed,
    servers: serversObj || {},
    rawText: text,
    parseError: null,
  };
}

/**
 * Serializes a config document with 2-space indentation and preserves original EOL endings.
 *
 * @param {Record<string, unknown>} doc
 * @param {'\n' | '\r\n'} [eol='\n']
 * @returns {string}
 */
export function serializeConfigDocument(doc, eol = '\n') {
  const json = `${JSON.stringify(doc, null, 2)}\n`;
  return eol === '\r\n' ? json.replace(/\n/g, '\r\n') : json;
}

/**
 * Losslessly merges updated known fields onto `existingSpec`, preserving unknown host/future keys.
 *
 * @param {Record<string, unknown> | null} existingSpec
 * @param {Record<string, unknown>} nextSpec
 * @returns {Record<string, unknown>}
 */
export function mergeServerSpecLossless(existingSpec, nextSpec) {
  const base = isPlainObject(existingSpec) ? { ...existingSpec } : {};
  const hasOwnCommand = isPlainObject(nextSpec) && _ObjectHasOwn(nextSpec, 'command') && nextSpec.command !== undefined;
  const hasOwnUrl = isPlainObject(nextSpec) && _ObjectHasOwn(nextSpec, 'url') && nextSpec.url !== undefined;
  const hasOwnServerUrl = isPlainObject(nextSpec) && _ObjectHasOwn(nextSpec, 'serverUrl') && nextSpec.serverUrl !== undefined;
  const isNextStdio = hasOwnCommand;
  const isNextHttp = hasOwnUrl || hasOwnServerUrl;

  if (isNextStdio) {
    delete base.url;
    delete base.serverUrl;
    delete base.headers;
    base.command = nextSpec.command;
    const nextArgs = _ObjectHasOwn(nextSpec, 'args') ? nextSpec.args : undefined;
    if (Array.isArray(nextArgs) && nextArgs.length > 0) base.args = [...nextArgs];
    else delete base.args;
    const nextEnv = _ObjectHasOwn(nextSpec, 'env') ? nextSpec.env : undefined;
    if (isPlainObject(nextEnv) && _ObjectKeys(nextEnv).length > 0) base.env = { ...nextEnv };
    else delete base.env;
  } else if (isNextHttp) {
    delete base.command;
    delete base.args;
    delete base.env;
    delete base.serverUrl;
    base.url = hasOwnUrl ? nextSpec.url : nextSpec.serverUrl;
    const nextHeaders = _ObjectHasOwn(nextSpec, 'headers') ? nextSpec.headers : undefined;
    if (isPlainObject(nextHeaders) && _ObjectKeys(nextHeaders).length > 0) {
      base.headers = { ...nextHeaders };
    } else {
      delete base.headers;
    }
  }

  const nextDisabled = isPlainObject(nextSpec) && _ObjectHasOwn(nextSpec, 'disabled') ? nextSpec.disabled : undefined;
  if (typeof nextDisabled === 'boolean') {
    if (nextDisabled) base.disabled = true;
    else delete base.disabled;
  }

  const nextDisabledTools =
    isPlainObject(nextSpec) && _ObjectHasOwn(nextSpec, 'disabledTools') ? nextSpec.disabledTools : undefined;
  if (Array.isArray(nextDisabledTools)) {
    if (nextDisabledTools.length > 0) base.disabledTools = [...nextDisabledTools];
    else delete base.disabledTools;
  }

  return base;
}

/**
 * Applies a server upsert or rename losslessly to a parsed config document and returns serialized JSON.
 *
 * @param {ParsedConfigDocument} parsedDoc
 * @param {{ name: string, originalName?: string | null, spec: Record<string, unknown> }} mutation
 * @param {string} [serversRootKey='mcpServers']
 * @returns {string}
 */
export function applyUpsertToDocument(parsedDoc, { name, originalName = null, spec }, serversRootKey = 'mcpServers') {
  const rawPrev = readOwnPlainEntry(parsedDoc.doc, serversRootKey);
  const prevServers = isPlainObject(rawPrev) ? rawPrev : {};
  const targetLookup = originalName || name;
  const existingSpec = Object.hasOwn(prevServers, targetLookup)
    ? readOwnPlainEntry(prevServers, targetLookup)
    : null;
  const merged = mergeServerSpecLossless(existingSpec, spec);

  const nextEntries = [];
  let inserted = false;
  for (const [k, v] of Object.entries(prevServers)) {
    if (originalName && k === originalName) {
      nextEntries.push([name, merged]);
      inserted = true;
    } else if (!originalName && k === name) {
      nextEntries.push([name, merged]);
      inserted = true;
    } else {
      nextEntries.push([k, v]);
    }
  }
  if (!inserted) {
    nextEntries.push([name, merged]);
  }

  const nextDoc = replacePlainKey(parsedDoc.doc, serversRootKey, Object.fromEntries(nextEntries));
  return serializeConfigDocument(nextDoc, parsedDoc.eol);
}

/**
 * Toggles the native `disabled` flag on an existing server entry, returning `null` if not found.
 *
 * @param {ParsedConfigDocument} parsedDoc
 * @param {string} name
 * @param {boolean} disabled
 * @param {string} [serversRootKey='mcpServers']
 * @returns {string | null}
 */
export function applyToggleDisabledToDocument(parsedDoc, name, disabled, serversRootKey = 'mcpServers') {
  const rawPrev = readOwnPlainEntry(parsedDoc.doc, serversRootKey);
  const prevServers = isPlainObject(rawPrev) ? rawPrev : {};
  if (!Object.hasOwn(prevServers, name)) {
    return null;
  }
  const existing = readOwnPlainEntry(prevServers, name);
  const updated = { ...(isPlainObject(existing) ? existing : {}) };
  if (disabled) updated.disabled = true;
  else delete updated.disabled;
  const nextServers = replacePlainKey(prevServers, name, updated);
  const nextDoc = replacePlainKey(parsedDoc.doc, serversRootKey, nextServers);
  return serializeConfigDocument(nextDoc, parsedDoc.eol);
}

/**
 * Deletes an existing server entry from a parsed config document, returning `null` if not found.
 *
 * @param {ParsedConfigDocument} parsedDoc
 * @param {string} name
 * @param {string} [serversRootKey='mcpServers']
 * @returns {string | null}
 */
export function applyDeleteFromDocument(parsedDoc, name, serversRootKey = 'mcpServers') {
  const rawPrev = readOwnPlainEntry(parsedDoc.doc, serversRootKey);
  const prevServers = isPlainObject(rawPrev) ? rawPrev : {};
  if (!Object.hasOwn(prevServers, name)) {
    return null;
  }
  const nextEntries = [];
  for (const [k, v] of Object.entries(prevServers)) {
    if (k !== name) nextEntries.push([k, v]);
  }
  const nextDoc = replacePlainKey(parsedDoc.doc, serversRootKey, Object.fromEntries(nextEntries));
  return serializeConfigDocument(nextDoc, parsedDoc.eol);
}
