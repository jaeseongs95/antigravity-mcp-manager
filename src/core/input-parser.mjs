/**
 * Declarative Smart Paste Parser (`src/core/input-parser.mjs`).
 *
 * Parses ONLY declarative JSON snippets (`mcpServers` map, single named entry, or raw spec)
 * and absolute http(s) URLs. Explicitly rejects raw shell command strings (`npx ...`, `curl ...`)
 * in v1 per security invariants. Normalizes `serverUrl` -> `url` and surfaces an editable
 * `mcp-remote` preview when a legacy `/sse` endpoint is detected.
 */

import { FORBIDDEN_OBJECT_KEYS, TRANSPORT_KINDS, isPlainObject } from './model.mjs';
import { redactUrl, sanitizeJsonParseErrorMessage } from './secret-redactor.mjs';
import { isLegacySseUrl, validateServerName, validateServerSpec } from './validator.mjs';

function deriveNameFromUrl(rawUrl) {
  const u = URL.parse(rawUrl);
  if (!u) return 'remote-mcp';
  const hostPart = u.hostname.replace(/^www\./i, '').split('.')[0] || 'remote-mcp';
  const clean = hostPart.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[^A-Za-z0-9]+/, '');
  return clean ? clean.slice(0, 48) : 'remote-mcp';
}

const _ObjectHasOwn = Object.hasOwn;

function normalizeParsedSpec(rawSpec) {
  const spec = isPlainObject(rawSpec) ? { ...rawSpec } : {};
  if (_ObjectHasOwn(spec, 'serverUrl') && spec.serverUrl !== undefined && (!_ObjectHasOwn(spec, 'url') || spec.url === undefined)) {
    spec.url = spec.serverUrl;
    delete spec.serverUrl;
  }
  return spec;
}

function resolveCanonicalHttpHref(rawUrl) {
  if (typeof rawUrl !== 'string' || /[\x00-\x20\x7f]/.test(rawUrl)) return null;
  const parsed = URL.parse(rawUrl);
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) return null;
  return parsed.href;
}

function buildEntryPreview(name, rawSpec) {
  const normalized = normalizeParsedSpec(rawSpec);
  const nameCheck = validateServerName(name);
  const specCheck = validateServerSpec(normalized);
  if (!specCheck.ok) {
    for (const urlField of ['url', 'serverUrl']) {
      const candidate = _ObjectHasOwn(normalized, urlField) ? normalized[urlField] : undefined;
      if (typeof candidate === 'string') {
        const parsedUrl = URL.parse(candidate);
        if (parsedUrl && (parsedUrl.username || parsedUrl.password)) {
          if (urlField === 'url') {
            normalized.url = redactUrl(candidate);
          } else {
            normalized.serverUrl = redactUrl(candidate);
          }
        }
      }
    }
  }
  const legacySseDetected = specCheck.transport === TRANSPORT_KINDS.LEGACY_SSE;
  const canonicalSseHref = legacySseDetected && specCheck.ok ? resolveCanonicalHttpHref(normalized.url) : null;
  const mcpRemotePreview = canonicalSseHref
    ? {
        command: 'npx',
        args: ['-y', 'mcp-remote', canonicalSseHref],
      }
    : null;

  return {
    name,
    spec: normalized,
    transport: specCheck.transport,
    legacySseDetected,
    mcpRemotePreview,
    requiresStdioConfirmation: specCheck.requiresStdioConfirmation,
    valid: nameCheck.ok && specCheck.ok,
    errors: [...nameCheck.errors, ...specCheck.errors],
    warnings: [...specCheck.warnings],
  };
}

function buildEntriesPreviewResult(sourceKind, entries) {
  return {
    ok: entries.every((e) => e.valid),
    sourceKind,
    entries,
    errors: entries.flatMap((e) => e.errors.map((m) => `[${e.name}] ${m}`)),
    warnings: entries.flatMap((e) => e.warnings.map((m) => `[${e.name}] ${m}`)),
  };
}

/**
 * @typedef {object} ParsedSmartPasteEntry
 * @property {string} name
 * @property {Record<string, unknown>} spec
 * @property {import('./model.mjs').TransportKind | null} transport
 * @property {boolean} legacySseDetected
 * @property {{ command: string, args: string[] } | null} mcpRemotePreview
 * @property {boolean} requiresStdioConfirmation
 * @property {boolean} valid
 * @property {string[]} errors
 * @property {string[]} warnings
 */

/**
 * Parses declarative Smart Paste input (absolute HTTP(S) URL or JSON configuration) without executing commands.
 *
 * @param {unknown} rawInput
 * @returns {{ ok: boolean, sourceKind?: string, entries: ParsedSmartPasteEntry[], errors: string[], warnings: string[] }}
 */
export function parseDeclarativeInput(rawInput) {
  const text = String(rawInput ?? '').trim();
  if (!text) {
    return { ok: false, entries: [], errors: ['Paste a JSON configuration or an https:// MCP URL.'], warnings: [] };
  }

  // 1. Direct HTTP(S) URL
  if (/^https?:\/\/\S+$/i.test(text)) {
    const name = deriveNameFromUrl(text);
    const entry = buildEntryPreview(name, { url: text });
    return {
      ok: entry.valid,
      sourceKind: 'url',
      entries: [entry],
      errors: entry.errors,
      warnings: entry.warnings,
    };
  }

  // 2. Reject raw shell strings explicitly (v1 security boundary)
  if (!text.startsWith('{') && !text.startsWith('[')) {
    return {
      ok: false,
      sourceKind: 'rejected_shell',
      entries: [],
      errors: [
        'Raw shell commands (e.g. npx/uvx/curl) are not parsed automatically. Paste a JSON mcpServers snippet, an https:// URL, or fill the structured Stdio form (command + args).',
      ],
      warnings: [],
    };
  }

  // 3. Structured JSON snippet
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return {
      ok: false,
      sourceKind: 'invalid_json',
      entries: [],
      errors: [`Invalid JSON: ${sanitizeJsonParseErrorMessage(err)}`],
      warnings: [],
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      sourceKind: 'invalid_json',
      entries: [],
      errors: ['JSON input must be an object.'],
      warnings: [],
    };
  }

  // Case A: { "mcpServers": { "name": { ... } } }
  if (_ObjectHasOwn(parsed, 'mcpServers') && isPlainObject(parsed.mcpServers)) {
    const rawEntries = Object.entries(parsed.mcpServers);
    const forbiddenEntry = rawEntries.find(([k]) => FORBIDDEN_OBJECT_KEYS.has(k));
    if (forbiddenEntry) {
      return {
        ok: false,
        sourceKind: 'json_map',
        entries: [],
        errors: [`Forbidden server key "${forbiddenEntry[0]}".`],
        warnings: [],
      };
    }
    const entries = rawEntries.map(([k, v]) => buildEntryPreview(k, v));
    if (entries.length === 0) {
      return { ok: false, sourceKind: 'json_map', entries: [], errors: ['"mcpServers" object is empty.'], warnings: [] };
    }
    return buildEntriesPreviewResult('json_map', entries);
  }

  // Case B: Raw single server spec { "command": ... } or { "url": ... } or { "serverUrl": ... }
  const hasOwnCommand = _ObjectHasOwn(parsed, 'command') && parsed.command !== undefined;
  const hasOwnUrl = _ObjectHasOwn(parsed, 'url') && parsed.url !== undefined;
  const hasOwnServerUrl = _ObjectHasOwn(parsed, 'serverUrl') && parsed.serverUrl !== undefined;
  if (hasOwnCommand || hasOwnUrl || hasOwnServerUrl) {
    const suggestedName =
      hasOwnUrl && typeof parsed.url === 'string'
        ? deriveNameFromUrl(parsed.url)
        : hasOwnServerUrl && typeof parsed.serverUrl === 'string'
          ? deriveNameFromUrl(parsed.serverUrl)
          : 'custom-mcp';
    const entry = buildEntryPreview(suggestedName, parsed);
    return {
      ok: entry.valid,
      sourceKind: 'json_spec',
      entries: [entry],
      errors: entry.errors,
      warnings: entry.warnings,
    };
  }

  // Case C: Named entry map { "my-server": { "url": ... } }
  const keys = Object.keys(parsed);
  if (keys.length > 0 && keys.every((k) => !FORBIDDEN_OBJECT_KEYS.has(k) && isPlainObject(parsed[k]))) {
    const entries = keys.map((k) => buildEntryPreview(k, parsed[k]));
    return buildEntriesPreviewResult('json_named', entries);
  }

  return {
    ok: false,
    sourceKind: 'unknown_json',
    entries: [],
    errors: ['Unrecognized JSON shape. Expected { "mcpServers": { ... } }, a named server map, or a server spec with "command"/"url".'],
    warnings: [],
  };
}

export { isLegacySseUrl };
