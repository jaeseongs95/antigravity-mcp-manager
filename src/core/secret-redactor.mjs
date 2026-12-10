/**
 * Fail-Closed Zero-Raw-Echo Secret Redactor & Structured Diagnostic Classifier (`src/core/secret-redactor.mjs`).
 *
 * Security & Architecture Guarantees:
 * - Zero `Function` identifier references (Extenra v5.0.0 Acorn 8.19 AST compliant).
 * - `Reflect.apply`-based safe property inspection: immune to malicious throwing getters
 *   while properly classifying `DOMException` (`AbortError`, `TimeoutError`, etc.).
 * - Zero-Raw-Echo Allowlist for free-text error messages: raw error strings are never echoed;
 *   only strict allowlisted codes or fixed diagnostic category summaries are returned.
 * - Single-pass linear-time `O(N)` `redactUrl` (zero in-loop `searchParams.set()` re-serialization),
 *   pathname nested userinfo redaction (`@` / `://`), RFC 3986 single-quote userinfo scanning,
 *   and recursive `args` + unknown extension field redaction in `redactServerSpec`.
 * - 3-engine (V8 / SpiderMonkey / JavaScriptCore) closed allowlist `sanitizeJsonParseErrorMessage`
 *   that never echoes quoted document excerpts (double or single quotes).
 */

import { ERROR_CODES, isPlainObject } from './model.mjs';

/**
 * UI display placeholder for redacted secret map values.
 *
 * @type {'••••••••'}
 */
export const REDACTED_MASK = '••••••••';

const STRICT_CODE_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const SENSITIVE_KEY_RE = /(?:^|[^a-z0-9])(?:token|api[_-]?key|apikey|secret|password|passwd|pwd|auth(?:orization)?|credential|cred|private[_-]?key|access[_-]?key|client[_-]?secret|session(?:[_-]?id)?|cookie|bearer|jwt|oauth|refresh|signature|sig|code|key)(?:$|[^a-z0-9])/i;
const SENSITIVE_ARG_FLAG_RE = /^--?(?:token|api[-_]?key|apikey|secret|password|passwd|pwd|auth(?:orization)?|header|H|cookie|bearer|access[-_]?token|client[-_]?secret|session[-_]?token|private[-_]?key)$/i;
const SENSITIVE_ARG_KV_RE = /^(--?[a-z0-9_.-]+|[a-z0-9_.-]+)\s*([=:])\s*(.+)$/i;
const AUTH_SCHEME_VALUE_RE = /^(?:bearer|basic|digest|hawk|token|apikey|api-key|ntlm|dpop|vapid|aws4-hmac-sha256|oauth)\s+.+$/i;
const JSON_UNICODE_ESCAPE_RE = /\\u([0-9a-fA-F]{4})/g;
const MAX_INSPECT_LEN = 4096;

const _DOMExceptionProto = typeof DOMException === 'function' ? DOMException.prototype : null;
const _domExNameGetter =
  _DOMExceptionProto ? Object.getOwnPropertyDescriptor(_DOMExceptionProto, 'name')?.get || null : null;
const _domExMessageGetter =
  _DOMExceptionProto ? Object.getOwnPropertyDescriptor(_DOMExceptionProto, 'message')?.get || null : null;

const RAW_HTTP_STATUS_RE = /\b(?:http[ \t]+status|status(?:[ \t]+code)?|http)(?:[ \t]*[:=][ \t]*|[ \t]+)([45][0-9]{2})\b/i;
const RAW_AUTH_RE = /\b(?:unauthorized|unauthenticated|auth(?:entication|orization)?\s+required|oauth|invalid_token|token\s+expired|access\s+denied|forbidden|401|403)\b/i;
const RAW_RATE_LIMIT_RE = /\b(?:rate\s*limit(?:ed)?|too\s+many\s+requests|quota\s+exceeded|429)\b/i;
const RAW_TIMEOUT_RE = /\b(?:timed?\s*out|etimedout|deadline\s+exceeded|abort(?:ed|error)|timeouterror)\b/i;
const RAW_NETWORK_RE = /\b(?:econnrefused|econnreset|enotfound|eai_again|ehostunreach|enetunreach|epipe|fetch\s+failed|network\s+error|socket\s+hang\s+up|dns|tls|certificate|connect(?:ion)?\s+(?:refused|reset|failed|closed))\b/i;
const RAW_FS_RE = /\b(?:enoent|eacces|eperm|ebusy|enospc|erofs|eisdir|enotdir|eloop|symlink|junction|write\s+jail|no\s+such\s+file)\b/i;
const RAW_VALIDATION_RE = /\b(?:invalid\s+(?:json|config|argument|request|url|parameter|header|spec)|syntaxerror|bad\s+request|malformed|unprocessable|validation)\b/i;
const RAW_CONFLICT_RE = /\b(?:conflict|stale|sha256|mismatch|concurrent\s+modification|409)\b/i;
const RAW_UNAVAILABLE_RE = /\b(?:not\s+connected|disconnected|unavailable|service\s+unavailable|bad\s+gateway|gateway\s+timeout|not\s+running|exited|crashed|502|503|504)\b/i;

/**
 * Safely reads an own data property without invoking prototype or throwing getters.
 *
 * @param {unknown} obj
 * @param {string} key
 * @returns {unknown}
 */
export function readSafeOwnDataProp(obj, key) {
  if (!obj || typeof obj !== 'object') return undefined;
  try {
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (!desc || !Object.hasOwn(desc, 'value')) return undefined;
    return desc.value;
  } catch {
    return undefined;
  }
}

/**
 * Safely reads a string property (`name`, `code`, `message`) from an error or `DOMException`
 * using `Reflect.apply` for `DOMException` prototype getters and own-data-only reads otherwise.
 *
 * @param {unknown} err
 * @param {'name' | 'code' | 'message'} key
 * @returns {string}
 */
export function readSafeErrorStringProp(err, key) {
  if (!err || typeof err !== 'object') return '';
  const ownVal = readSafeOwnDataProp(err, key);
  if (typeof ownVal === 'string') return ownVal.slice(0, MAX_INSPECT_LEN);
  if (_DOMExceptionProto && (key === 'name' || key === 'message')) {
    try {
      if (Object.getPrototypeOf(err) === _DOMExceptionProto || err instanceof DOMException) {
        const getter = key === 'name' ? _domExNameGetter : _domExMessageGetter;
        if (typeof getter === 'function') {
          const val = Reflect.apply(getter, err, []);
          return typeof val === 'string' ? val.slice(0, MAX_INSPECT_LEN) : '';
        }
      }
    } catch {
      return '';
    }
  }
  return '';
}

function stripOuterQuotesAndTrim(raw) {
  let s = String(raw || '').trim();
  while (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      s = s.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return s;
}

function extractLastBracketSegment(key) {
  let current = stripOuterQuotesAndTrim(key);
  for (let depth = 0; depth < 8; depth += 1) {
    const closeIdx = current.lastIndexOf(']');
    if (closeIdx !== current.length - 1) break;
    const openIdx = current.lastIndexOf('[');
    if (openIdx === -1) break;
    const inner = stripOuterQuotesAndTrim(current.slice(openIdx + 1, closeIdx));
    if (!inner) break;
    current = inner;
  }
  return current;
}

/**
 * Decodes percent-encoding, JSON `\uXXXX` unicode escapes, and nested bracket segments
 * so sensitivity checks cannot be bypassed by key encoding tricks.
 *
 * @param {string} rawKey
 * @returns {string}
 */
export function decodeKeyForSensitivity(rawKey) {
  let s = String(rawKey || '');
  if (s.includes('\\u')) {
    s = s.replace(JSON_UNICODE_ESCAPE_RE, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
  }
  for (let pass = 0; pass < 2; pass += 1) {
    if (!s.includes('%')) break;
    try {
      const decoded = decodeURIComponent(s);
      if (decoded === s) break;
      s = decoded;
    } catch {
      break;
    }
  }
  const inner = extractLastBracketSegment(s);
  return inner.trim();
}

/**
 * Returns `true` when `rawKey` represents a credential, token, secret, or auth parameter name.
 *
 * @param {string} rawKey
 * @returns {boolean}
 */
export function isSensitiveKeyName(rawKey) {
  const decoded = decodeKeyForSensitivity(rawKey);
  if (!decoded) return false;
  if (SENSITIVE_KEY_RE.test(decoded)) return true;
  const rawTrimmed = String(rawKey || '').trim();
  return rawTrimmed !== decoded && SENSITIVE_KEY_RE.test(rawTrimmed);
}

function isUrlBoundaryChar(ch) {
  return (
    ch === ' ' ||
    ch === '\t' ||
    ch === '\r' ||
    ch === '\n' ||
    ch === '"' ||
    ch === '<' ||
    ch === '>' ||
    ch === '`' ||
    ch === '{' ||
    ch === '}' ||
    ch === '[' ||
    ch === ']'
  );
}

const EMBEDDED_SCHEME_SEP_RE = /(?:%(?:25)*3a|:)(?:%(?:25)*2f|\/){2}/gi;
const ENCODED_AUTH_TERMINATOR_RE = /^%(?:25)*(?:2f|3f|23|5c|20|09|0a|0d)/i;
const EMBEDDED_AT_RE = /(?:@|%(?:25)*40)/gi;
const EMBEDDED_COLON_RE = /(?::|%(?:25)*3a)/i;

/**
 * Single-pass linear-time redaction of embedded `scheme://user:pass@host` or `scheme://user@host`
 * credentials inside a URL or URL segment, including percent-encoded (`%40`, `%3A`, `%3A%2F%2F`)
 * and double-encoded (`%2540`, `%253A`, `%253A%252F%252F`) variants. Does NOT stop on RFC 3986
 * single quotes (`'`) inside userinfo so passwords containing `'` are fully redacted up to `@`.
 *
 * @param {string} text
 * @returns {string}
 */
function redactEmbeddedUserinfo(text) {
  if (!text) return text;
  const hasSep = text.includes('://') || /%(?:25)*(?:3a|2f)/i.test(text);
  if (!hasSep) return text;
  const hasAt = text.includes('@') || /%(?:25)*40/i.test(text);
  if (!hasAt) return text;

  let out = '';
  let i = 0;
  const len = text.length;
  EMBEDDED_SCHEME_SEP_RE.lastIndex = 0;
  let match;
  while ((match = EMBEDDED_SCHEME_SEP_RE.exec(text)) !== null) {
    if (match.index < i) continue;
    const authStart = match.index + match[0].length;
    let p = authStart;
    while (p < len) {
      const ch = text[p];
      if (ch === '/' || ch === '?' || ch === '#' || ch === '\\' || isUrlBoundaryChar(ch)) {
        break;
      }
      if (ch === '%' && ENCODED_AUTH_TERMINATOR_RE.test(text.slice(p, p + 16))) {
        break;
      }
      p += 1;
    }
    const authority = text.slice(authStart, p);
    let lastAtStart = -1;
    let lastAtEnd = -1;
    if (authority.includes('@') || authority.includes('%')) {
      EMBEDDED_AT_RE.lastIndex = 0;
      let atMatch;
      while ((atMatch = EMBEDDED_AT_RE.exec(authority)) !== null) {
        lastAtStart = atMatch.index;
        lastAtEnd = atMatch.index + atMatch[0].length;
      }
    }
    if (lastAtStart > 0) {
      const userinfo = authority.slice(0, lastAtStart);
      const hasColon = EMBEDDED_COLON_RE.test(userinfo);
      out += text.slice(i, authStart);
      out += hasColon ? 'REDACTED:REDACTED@' : 'REDACTED@';
      i = authStart + lastAtEnd;
      EMBEDDED_SCHEME_SEP_RE.lastIndex = i;
    } else {
      out += text.slice(i, authStart);
      i = authStart;
    }
  }
  out += text.slice(i);
  return out;
}

function redactRawUrlParams(segment) {
  if (!segment || (!segment.includes('=') && !segment.includes('%'))) return segment;
  let working = segment;
  const parts = working.split(/([&;?/#])/);
  let changed = false;
  for (let i = 0; i < parts.length; i += 2) {
    const token = parts[i];
    if (!token) continue;
    const eqIdx = token.indexOf('=');
    if (eqIdx > 0) {
      const rawKey = token.slice(0, eqIdx);
      const rawVal = token.slice(eqIdx + 1);
      if (isSensitiveKeyName(rawKey)) {
        if (rawVal !== 'REDACTED') {
          parts[i] = `${rawKey}=REDACTED`;
          changed = true;
        }
      } else if (rawVal && (rawVal.includes('://') || rawVal.includes('%3A%2F%2F') || rawVal.includes('%3a%2f%2f') || rawVal.includes('@'))) {
        const nextVal = redactUrlParamValue(rawVal, 1);
        if (nextVal !== rawVal) {
          parts[i] = `${rawKey}=${nextVal}`;
          changed = true;
        }
      }
    } else if (
      token.includes('%3D') ||
      token.includes('%3d') ||
      ((token.includes('%40') || token.includes('%2540')) &&
        (/%3a%2f%2f/i.test(token) || /%253a%252f%252f/i.test(token)))
    ) {
      const nextToken = redactPercentEncodedParams(token);
      if (nextToken !== token) {
        parts[i] = nextToken;
        changed = true;
      }
    }
  }
  return changed ? parts.join('') : segment;
}

function redactPercentEncodedParams(token) {
  let decoded = token;
  for (let pass = 0; pass < 2; pass += 1) {
    if (!/%[0-9a-fA-F]{2}/.test(decoded)) break;
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  if (decoded === token) return token;
  const redacted = redactUrlSegment(decoded, 1);
  if (redacted === decoded) return token;
  return encodeURIComponent(redacted);
}

function redactUrlSegment(segment, depth = 0) {
  if (!segment || depth > 3) return segment;
  const afterUserinfo = redactEmbeddedUserinfo(segment);
  return redactRawUrlParams(afterUserinfo);
}

/**
 * Redacts a single URL query parameter value (which may itself be a nested URL or percent-encoded KV string).
 *
 * @param {string} val
 * @param {number} [depth=0]
 * @returns {string}
 */
export function redactUrlParamValue(val, depth = 0) {
  if (typeof val !== 'string' || !val || depth > 3) return String(val || '');
  let candidate = val;
  for (let pass = 0; pass < 3; pass += 1) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate.trim())) {
      return redactUrlInternal(candidate, depth + 1);
    }
    if (!/%[0-9a-fA-F]{2}/.test(candidate)) break;
    try {
      const next = decodeURIComponent(candidate);
      if (next === candidate) break;
      candidate = next;
    } catch {
      break;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate.trim())) {
    return redactUrlInternal(candidate, depth + 1);
  }
  if (candidate.includes('://') || candidate.includes('@') || candidate.includes('=') || val.includes('%')) {
    return redactUrlSegment(candidate, depth + 1);
  }
  return val;
}

function redactUrlInternal(rawUrl, depth = 0) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  if (depth > 3) return redactUrlSegment(rawUrl, depth);
  const trimmed = rawUrl.trim();
  const parsed = URL.parse(trimmed);
  if (!parsed) {
    let decoded = trimmed;
    for (let pass = 0; pass < 3; pass += 1) {
      if (!/%[0-9a-fA-F]{2}/.test(decoded)) break;
      try {
        const next = decodeURIComponent(decoded);
        if (next === decoded) break;
        decoded = next;
      } catch {
        break;
      }
    }
    if (decoded !== trimmed && URL.parse(decoded)) {
      return redactUrlInternal(decoded, depth + 1);
    }
    return redactUrlSegment(decoded, depth);
  }
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*%(?:25)*40/i.test(trimmed)) {
    const scrubbedAuth = redactEmbeddedUserinfo(trimmed);
    if (scrubbedAuth !== trimmed) {
      return redactUrlInternal(scrubbedAuth, depth + 1);
    }
  }
  if (parsed.origin === 'null' && parsed.protocol !== 'file:') {
    return redactUrlSegment(trimmed, depth);
  }
  if (parsed.username) parsed.username = 'REDACTED';
  if (parsed.password) parsed.password = 'REDACTED';
  if (
    parsed.pathname &&
    (parsed.pathname.includes('%') ||
      parsed.pathname.includes('=') ||
      parsed.pathname.includes('@') ||
      parsed.pathname.includes('://'))
  ) {
    const nextPath = redactUrlSegment(parsed.pathname, depth + 1);
    if (nextPath !== parsed.pathname) {
      parsed.pathname = nextPath;
      if (parsed.pathname !== nextPath) {
        return redactUrlSegment(trimmed, depth);
      }
    }
  }
  if (parsed.search) {
    // Single-pass O(N) query reconstruction: never call searchParams.set() in a loop.
    const nextEntries = [];
    let queryChanged = false;
    for (const [key, val] of parsed.searchParams.entries()) {
      const decKey = key.includes('%') ? decodeKeyForSensitivity(key) : key;
      if (decKey.includes('=')) {
        const eqIdx = decKey.indexOf('=');
        const subKey = decKey.slice(0, eqIdx);
        if (isSensitiveKeyName(subKey)) {
          nextEntries.push([subKey, 'REDACTED']);
          queryChanged = true;
          continue;
        }
      }
      if (isSensitiveKeyName(key)) {
        if (val !== 'REDACTED') {
          nextEntries.push([key, 'REDACTED']);
          queryChanged = true;
        } else {
          nextEntries.push([key, val]);
        }
      } else if (
        val &&
        (val.includes('://') || val.includes('@') || val.includes('=') || val.includes('%'))
      ) {
        const nextVal = redactUrlParamValue(val, depth);
        if (nextVal !== val) {
          nextEntries.push([key, nextVal]);
          queryChanged = true;
        } else {
          nextEntries.push([key, val]);
        }
      } else {
        nextEntries.push([key, val]);
      }
    }
    if (queryChanged) {
      parsed.search = new URLSearchParams(nextEntries).toString();
    }
  }
  if (
    parsed.hash &&
    (parsed.hash.includes('%') ||
      parsed.hash.includes('=') ||
      parsed.hash.includes('@') ||
      parsed.hash.includes('://'))
  ) {
    const nextHash = redactUrlSegment(parsed.hash, depth + 1);
    if (nextHash !== parsed.hash) {
      parsed.hash = nextHash;
    }
  }
  return parsed.href;
}

/**
 * Redacts embedded credentials and sensitive query/path/fragment parameters from a URL string in linear time `O(N)`.
 *
 * @param {string} rawUrl
 * @returns {string}
 */
export function redactUrl(rawUrl) {
  return redactUrlInternal(rawUrl, 0);
}

/**
 * Replaces every non-empty string value in a plain key-value map with `REDACTED_MASK`.
 *
 * @param {unknown} mapObj
 * @returns {Record<string, string>}
 */
export function maskSecretMap(mapObj) {
  if (!isPlainObject(mapObj)) return {};
  const masked = {};
  for (const [k, v] of Object.entries(mapObj)) {
    masked[k] = typeof v === 'string' && v.length > 0 ? REDACTED_MASK : '';
  }
  return masked;
}

/**
 * Redacts credentials inside a single CLI argument string (URLs, sensitive `key=value`, `Header: value`, or auth schemes).
 *
 * @param {string} arg
 * @returns {string}
 */
export function redactCliArgValue(arg) {
  if (typeof arg !== 'string' || !arg) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(arg.trim())) {
    return redactUrl(arg);
  }
  const kvMatch = SENSITIVE_ARG_KV_RE.exec(arg);
  if (kvMatch) {
    const [, rawKey, sep, rawVal] = kvMatch;
    if (isSensitiveKeyName(rawKey)) {
      return `${rawKey}${sep}REDACTED`;
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(rawVal.trim())) {
      return `${rawKey}${sep}${redactUrl(rawVal)}`;
    }
    if (AUTH_SCHEME_VALUE_RE.test(rawVal.trim())) {
      return `${rawKey}${sep}REDACTED`;
    }
  }
  if (AUTH_SCHEME_VALUE_RE.test(arg.trim())) {
    return 'REDACTED';
  }
  if (arg.includes('://') || arg.includes('?') || arg.includes('&')) {
    return redactUrlSegment(arg, 0);
  }
  return arg;
}

function isSensitiveArgFlag(arg) {
  const trimmed = arg.trim();
  if (!trimmed || trimmed.includes('=')) return false;
  if (SENSITIVE_ARG_FLAG_RE.test(trimmed)) return true;
  if (/^--?[a-z0-9][a-z0-9._-]*$/i.test(trimmed)) {
    const flagName = trimmed.replace(/^-+/, '');
    if (flagName.length >= 2 && isSensitiveKeyName(flagName)) return true;
  }
  return false;
}

/**
 * Redacts credentials across an array of Stdio CLI arguments (including flag + next-argument pairs).
 *
 * @param {unknown} args
 * @returns {string[]}
 */
export function redactArgsList(args) {
  if (!Array.isArray(args)) return [];
  const out = [];
  let redactNext = false;
  for (const item of args) {
    const str = typeof item === 'string' ? item : String(item ?? '');
    if (redactNext) {
      out.push(str ? 'REDACTED' : '');
      redactNext = false;
      continue;
    }
    if (isSensitiveArgFlag(str)) {
      out.push(str);
      redactNext = true;
      continue;
    }
    out.push(redactCliArgValue(str));
  }
  return out;
}

function redactExtensionValue(value, depth = 0) {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (AUTH_SCHEME_VALUE_RE.test(value.trim())) return REDACTED_MASK;
    return redactCliArgValue(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactExtensionValue(item, depth + 1));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (isSensitiveKeyName(k)) {
        out[k] = typeof v === 'string' ? (v.length > 0 ? REDACTED_MASK : '') : REDACTED_MASK;
      } else {
        out[k] = redactExtensionValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

/**
 * Returns a deeply redacted copy of an MCP server specification suitable for UI and diagnostics.
 * Redacts `env`, `headers`, `url`/`serverUrl`, `args`, and nested unknown extension fields (e.g. `oauth.clientSecret`).
 *
 * @param {unknown} spec
 * @returns {Record<string, unknown>}
 */
export function redactServerSpec(spec) {
  if (!isPlainObject(spec)) return {};
  const out = {};
  for (const [k, v] of Object.entries(spec)) {
    if (k === 'env' && isPlainObject(v)) {
      out.env = maskSecretMap(v);
    } else if (k === 'headers' && isPlainObject(v)) {
      out.headers = maskSecretMap(v);
    } else if ((k === 'url' || k === 'serverUrl') && typeof v === 'string') {
      out[k] = redactUrl(v);
    } else if (k === 'args' && Array.isArray(v)) {
      out.args = redactArgsList(v);
    } else if (isSensitiveKeyName(k)) {
      out[k] = typeof v === 'string' ? (v.length > 0 ? REDACTED_MASK : '') : REDACTED_MASK;
    } else {
      out[k] = redactExtensionValue(v, 0);
    }
  }
  return out;
}

/**
 * Normalizes an Extenra v5.0.0 `HostDiagnostic` object or error into a safe allowlisted summary.
 * Never echoes raw arbitrary error text.
 *
 * @param {unknown} input
 * @param {string} [fallbackCode='ERR_UNKNOWN']
 * @returns {Readonly<{ code: string, category: string, safeSummary: string }>}
 */
export function classifyDiagnostic(input, fallbackCode = 'ERR_UNKNOWN') {
  const safeFallback = STRICT_CODE_RE.test(String(fallbackCode || '')) ? String(fallbackCode) : 'ERR_UNKNOWN';

  if (input && typeof input === 'object') {
    const diagCode = readSafeOwnDataProp(input, 'code');
    const diagSummary = readSafeOwnDataProp(input, 'safeSummary');
    const diagCategory = readSafeOwnDataProp(input, 'category');
    if (typeof diagCode === 'string' && STRICT_CODE_RE.test(diagCode.trim()) && typeof diagSummary === 'string' && diagSummary.trim()) {
      return Object.freeze({
        code: diagCode.trim(),
        category: typeof diagCategory === 'string' && diagCategory.trim() ? diagCategory.trim() : 'internal',
        safeSummary: diagSummary.trim().slice(0, 160),
      });
    }
  }

  let errName = '';
  let errCode = '';
  let rawText = '';
  if (typeof input === 'string') {
    rawText = input.slice(0, MAX_INSPECT_LEN);
  } else if (input && typeof input === 'object') {
    errName = readSafeErrorStringProp(input, 'name');
    errCode = readSafeErrorStringProp(input, 'code');
    rawText = readSafeErrorStringProp(input, 'message');
  }

  const trimmedRaw = rawText.trim();
  const trimmedCode = errCode.trim();

  if (trimmedCode && STRICT_CODE_RE.test(trimmedCode)) {
    return Object.freeze({ code: trimmedCode, category: inferCategoryFromCode(trimmedCode), safeSummary: trimmedCode });
  }
  if (trimmedRaw && STRICT_CODE_RE.test(trimmedRaw)) {
    return Object.freeze({ code: trimmedRaw, category: inferCategoryFromCode(trimmedRaw), safeSummary: trimmedRaw });
  }
  const embeddedErrCode = trimmedRaw.match(/(?:^|[\s:(\[])(ERR_[A-Z0-9_]{2,64})(?=$|[\s:)\],;])/);
  if (embeddedErrCode) {
    const extracted = embeddedErrCode[1];
    return Object.freeze({ code: extracted, category: inferCategoryFromCode(extracted), safeSummary: extracted });
  }

  if (errName === 'AbortError' || errName === 'TimeoutError') {
    return Object.freeze({
      code: errName === 'AbortError' ? 'ERR_ABORTED' : 'ERR_TIMEOUT',
      category: 'timeout',
      safeSummary: errName === 'AbortError' ? 'Request aborted' : 'Request timed out',
    });
  }

  const combined = `${errName} ${trimmedRaw}`;
  const httpMatch = RAW_HTTP_STATUS_RE.exec(combined);
  if (httpMatch) {
    const status = Number(httpMatch[1]);
    if (status === 401 || status === 403) {
      return Object.freeze({ code: `ERR_HTTP_${status}`, category: 'auth', safeSummary: `HTTP ${status} authentication error` });
    }
    if (status === 429) {
      return Object.freeze({ code: 'ERR_HTTP_429', category: 'rate_limit', safeSummary: 'HTTP 429 rate limit exceeded' });
    }
    return Object.freeze({
      code: `ERR_HTTP_${status}`,
      category: status >= 500 ? 'unavailable' : 'validation',
      safeSummary: `HTTP ${status} error`,
    });
  }

  if (RAW_AUTH_RE.test(combined)) {
    return Object.freeze({ code: 'ERR_AUTH_REQUIRED', category: 'auth', safeSummary: 'Authentication required or rejected' });
  }
  if (RAW_RATE_LIMIT_RE.test(combined)) {
    return Object.freeze({ code: 'ERR_RATE_LIMITED', category: 'rate_limit', safeSummary: 'Rate limit exceeded' });
  }
  if (RAW_TIMEOUT_RE.test(combined)) {
    return Object.freeze({ code: 'ERR_TIMEOUT', category: 'timeout', safeSummary: 'Request timed out' });
  }
  if (RAW_NETWORK_RE.test(combined)) {
    return Object.freeze({ code: 'ERR_NETWORK', category: 'network', safeSummary: 'Network connection failed' });
  }
  if (RAW_CONFLICT_RE.test(combined)) {
    return Object.freeze({ code: ERROR_CODES.CONFLICT, category: 'conflict', safeSummary: 'Configuration conflict detected' });
  }
  if (RAW_FS_RE.test(combined)) {
    return Object.freeze({ code: ERROR_CODES.IO_ERROR, category: 'filesystem', safeSummary: 'File system operation failed' });
  }
  if (RAW_VALIDATION_RE.test(combined) || errName === 'SyntaxError') {
    return Object.freeze({ code: ERROR_CODES.VALIDATION_ERROR, category: 'validation', safeSummary: 'Invalid input or JSON syntax' });
  }
  if (RAW_UNAVAILABLE_RE.test(combined)) {
    return Object.freeze({ code: 'ERR_UNAVAILABLE', category: 'unavailable', safeSummary: 'Service unavailable' });
  }

  return Object.freeze({
    code: safeFallback,
    category: 'internal',
    safeSummary: trimmedRaw ? 'Operation failed (details redacted)' : '',
  });
}

function inferCategoryFromCode(code) {
  if (/AUTH|OAUTH|FORBIDDEN|UNAUTHORIZED/.test(code)) return 'auth';
  if (/TIMEOUT|ABORT/.test(code)) return 'timeout';
  if (/NETWORK|DNS|TLS|CONNECT|REMOTE_HOST_NOT_CONNECTED/.test(code)) return 'network';
  if (/CONFLICT|LOCK_BUSY/.test(code)) return 'conflict';
  if (/MALFORMED|VALIDATION|CORRUPT/.test(code)) return 'validation';
  if (/IO_ERROR|WRITE_JAIL|ENOENT|EACCES|EPERM/.test(code)) return 'filesystem';
  if (/RATE_LIMIT/.test(code)) return 'rate_limit';
  return 'internal';
}

/**
 * Fail-Closed Zero-Raw-Echo error message sanitizer.
 * Never echoes arbitrary free-text error strings; returns only allowlisted error codes
 * or fixed safe diagnostic summaries.
 *
 * @param {unknown} message
 * @returns {string}
 */
export function redactErrorMessage(message) {
  if (message === null || message === undefined) return '';
  if (typeof message === 'string' && !message.trim()) return '';
  return classifyDiagnostic(message).safeSummary;
}

/**
 * 3-engine (V8 / SpiderMonkey / JavaScriptCore) closed allowlist sanitizer for `JSON.parse` `SyntaxError`s.
 * Never echoes any quoted document excerpt (double or single quotes); preserves only fixed syntax class
 * and numeric position/line/column metadata.
 *
 * @param {unknown} err
 * @returns {string}
 */
export function sanitizeJsonParseErrorMessage(err) {
  const raw =
    typeof err === 'string'
      ? err.slice(0, MAX_INSPECT_LEN)
      : readSafeErrorStringProp(err, 'message') || '';
  if (!raw.trim()) return 'Invalid JSON';

  const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(raw);
  const posMatch = /position\s+(\d+)/i.exec(raw);
  const location = lineColMatch
    ? ` at line ${lineColMatch[1]} column ${lineColMatch[2]}`
    : posMatch
      ? ` at position ${posMatch[1]}`
      : '';

  if (/unexpected\s+end\s+of\s+json|end\s+of\s+data|unexpected\s+eof/i.test(raw)) {
    return `Unexpected end of JSON input${location}`;
  }
  if (/expected\s+property\s+name|expected\s+double-quoted\s+property/i.test(raw)) {
    return `Expected property name in JSON${location}`;
  }
  if (/trailing\s+comma|expected\s+','\s+or\s+'}'|expected\s+','\s+or\s+']'/i.test(raw)) {
    return `Unexpected syntax in JSON${location}`;
  }
  if (/unterminated\s+string|bad\s+control\s+character|bad\s+escaped\s+character/i.test(raw)) {
    return `Invalid string literal in JSON${location}`;
  }
  if (/unexpected\s+(?:token|non-whitespace|number|string|character)|is\s+not\s+valid\s+json/i.test(raw)) {
    return `Unexpected token in JSON${location}`;
  }
  return `Invalid JSON syntax${location}`;
}
