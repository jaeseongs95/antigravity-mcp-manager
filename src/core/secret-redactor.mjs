/**
 * Secret Redaction & Masking (`src/core/secret-redactor.mjs`).
 * Ensures env values, header values, URL credentials, OAuth tokens, and JWTs
 * never leak in redacted DTOs, UI surfaces, or error diagnostics.
 *
 * Uses a single-pass quote-aware structural scanner (O(N), monotonic cursor,
 * zero backtracking regexes) so quoted literals, nested JSON escapes,
 * multi-parameter auth headers, and URL credentials never desynchronize.
 */

import { isPlainObject } from './model.mjs';

export const REDACTED_MASK = '••••••••';

const SENSITIVE_PARAM_NAME_RE = /token|key|secret|auth|pass|code|sig|assertion|jwt|credential|cookie|session/i;
const SENSITIVE_BODY_KEY_RE =
  /token|api[ _+-]?key|secret|passwd|password|private[ _+-]?key|code[ _+-]?verifier|client[ _+-]?assertion|credential|jwt|authorization|cookie|session|^code$|auth[ _+-]?code|authorization[ _+-]?code|signature/i;
const SAFE_CODE_CONSTANT_RE = /^(?:ERR_[A-Z0-9_]{1,60}|\d{3})$/;
const APIKEY_HEADER_KEY_RE = /^(?:x-api-key|api-key|x-auth-token|x-access-token|x-session-token|x-secret-key)$/i;
const COOKIE_HEADER_KEY_RE = /^(?:set-)?cookie$/i;
const KNOWN_APIKEY_SCHEME_RE =
  /^(?:bearer|basic|token|apikey|api-key|key|digest|mac|hawk|oauth|negotiate|secret|hmac|sharedkey|accesskey|session|aws4-[a-z0-9-]+)$/i;
const NON_AUTH_LOG_META_KEYS = new Set([
  'status',
  'status_code',
  'http_status',
  'level',
  'method',
  'host',
  'path',
  'url',
  'duration',
  'elapsed',
  'time',
  'timestamp',
  'msg',
  'message',
  'err',
  'error',
]);
const ANY_SCHEME_RE =
  /[a-z][a-z0-9+.-]{0,24}(?::\/\/|%(?:25){0,4}3a%(?:25){0,4}2f%(?:25){0,4}2f)/gi;
const ENCODED_SCHEME_TEST_RE = /[a-z][a-z0-9+.-]{0,24}%(?:25){0,4}3a%(?:25){0,4}2f%(?:25){0,4}2f/i;
const ENCODED_COLON_RE = /%(?:25){0,4}3a/i;
const RAW_JWT_RE = /\bey[IJ][A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g;
const RAW_SECRET_PREFIX_RE =
  /\b(?:sk_(?:live|test)_[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g;
const URL_PARAM_DELIM_SOURCE = '[?&#;]|%(?:25){0,4}(?:3[fFbB]|26|23)';
const HEX_PAIR_RE = /^[0-9A-F]{2}$/;
const JSON_QUOTED_EXCERPT_RE =
  /\b(Unexpected token|Unrecognized token|Unexpected identifier|Unexpected keyword|Unexpected string|Unexpected number|Unexpected character)\s+(?:'[^']*'|"[^"]*"|'[^']*|"[^"]*)/gi;
const JSON_BARE_IN_JSON_RE =
  /\b(Unexpected token|Unrecognized token|Unexpected identifier|Unexpected keyword)\s+\S+\s+in JSON/gi;
const JSON_TRAILING_BARE_TOKEN_RE =
  /\b(Unrecognized token|Unexpected identifier|Unexpected keyword)\s+\S+/gi;
const AUTHORITY_STOP_HEX = new Set(['2F', '3F', '23', '20', '22', '27', '0A', '0D']);
const URL_ENCODED_STOP_HEX = new Set(['3F', '26', '23', '3B', '22', '27', '0A', '0D']);
const NON_SECRET_PROSE_WORDS = new Set([
  'in',
  'for',
  'from',
  'at',
  'on',
  'to',
  'with',
  'by',
  'of',
  'and',
  'or',
  'is',
  'was',
  'are',
  'not',
  'failed',
  'rejected',
  'expired',
  'invalid',
  'missing',
  'error',
  'denied',
  'unauthorized',
  'forbidden',
  'returned',
  'received',
  'while',
  'during',
  'after',
  'before',
]);
const MAX_URL_NEST_DEPTH = 3;
const MAX_QUOTE_DEPTH = 6;
const MAX_KEY_LENGTH = 256;

function isAsciiLetter(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiDigit(code) {
  return code >= 48 && code <= 57;
}

function isWordChar(code) {
  return isAsciiLetter(code) || isAsciiDigit(code) || code === 95;
}

function isIdentBodyChar(code) {
  return isWordChar(code) || code === 45;
}

function isBracketInnerKeyCode(code) {
  return code === 32 || code === 34 || code === 39;
}

function isPowerOfTwoMinusOne(n) {
  return n > 0 && ((n + 1) & n) === 0;
}

function readPercentEncodedByte(text, idx) {
  if (text[idx] !== '%') return null;
  let p = idx + 1;
  let depth = 0;
  while (depth < 4 && p + 1 < text.length && text[p] === '2' && text[p + 1] === '5') {
    p += 2;
    depth += 1;
  }
  if (p + 1 >= text.length) return null;
  const hex = text.slice(p, p + 2).toUpperCase();
  if (!HEX_PAIR_RE.test(hex)) return null;
  return { hex, length: p + 2 - idx, prefix: text.slice(idx, p), depth: depth + 1 };
}

function isSafeParamKeyCode(code) {
  return (
    isAsciiDigit(code) ||
    isAsciiLetter(code) ||
    code === 43 ||
    code === 45 ||
    code === 46 ||
    code === 47 ||
    code === 58 ||
    code === 91 ||
    code === 93 ||
    code === 95
  );
}

function decodeKeyForSensitivity(key) {
  const normalized = key.includes('+') ? key.replaceAll('+', ' ') : key;
  if (!normalized.includes('%')) return normalized;
  let out = '';
  let p = 0;
  while (p < normalized.length) {
    if (normalized.charCodeAt(p) === 37) {
      const tok = readPercentEncodedByte(normalized, p);
      if (tok) {
        const byteVal = Number.parseInt(tok.hex, 16);
        if (isSafeParamKeyCode(byteVal) || isBracketInnerKeyCode(byteVal)) {
          out += String.fromCharCode(byteVal);
          p += tok.length;
          continue;
        }
      }
    }
    out += normalized[p];
    p += 1;
  }
  return out;
}

function stripSegmentQuotes(rawSeg) {
  let s = rawSeg.trim();
  while (s.length >= 2) {
    let bs = 0;
    while (bs < s.length && s.charCodeAt(bs) === 92) bs += 1;
    const openQ = s[bs];
    if (
      (openQ === '"' || openQ === "'") &&
      s.length >= bs * 2 + 2 &&
      s.endsWith(`${'\\'.repeat(bs)}${openQ}`)
    ) {
      s = s.slice(bs + 1, s.length - bs - 1).trim();
      continue;
    }
    break;
  }
  return s;
}

function isNumericAscii(seg) {
  if (!seg) return false;
  for (let i = 0; i < seg.length; i += 1) {
    if (!isAsciiDigit(seg.charCodeAt(i))) return false;
  }
  return true;
}

function extractLastBracketSegment(key) {
  let end = key.length;
  while (end >= 2 && key.charCodeAt(end - 1) === 93) {
    const open = key.lastIndexOf('[', end - 2);
    if (open === -1) break;
    const cleanSeg = stripSegmentQuotes(key.slice(open + 1, end - 1));
    if (!cleanSeg || isNumericAscii(cleanSeg)) {
      end = open;
      continue;
    }
    return cleanSeg;
  }
  return stripSegmentQuotes(key.slice(0, end)) || key.trim();
}

function extractNamespaceTail(seg) {
  const lastColon = seg.lastIndexOf(':');
  const lastSlash = seg.lastIndexOf('/');
  const splitIdx = Math.max(lastColon, lastSlash);
  if (splitIdx === -1 || splitIdx + 1 >= seg.length) return seg;
  const tail = seg.slice(splitIdx + 1).trim();
  return tail && !isNumericAscii(tail) ? tail : seg;
}

function resolveKeySegments(key) {
  const decodedKey = decodeKeyForSensitivity(key).trim();
  const lastSeg = extractLastBracketSegment(decodedKey);
  const nsTail = extractNamespaceTail(lastSeg);
  return { decodedKey, lastSeg, nsTail };
}

function isAuthHeaderKey(key) {
  if (key.length < 13) return false;
  const { lastSeg, nsTail } = resolveKeySegments(key);
  const a = lastSeg.toLowerCase();
  const b = nsTail.toLowerCase();
  return (
    a === 'authorization' ||
    a === 'proxy-authorization' ||
    b === 'authorization' ||
    b === 'proxy-authorization'
  );
}

function isApiKeyHeaderKey(key) {
  if (key.length < 7) return false;
  const { lastSeg, nsTail } = resolveKeySegments(key);
  return APIKEY_HEADER_KEY_RE.test(lastSeg) || APIKEY_HEADER_KEY_RE.test(nsTail);
}

function isCookieHeaderKey(key) {
  if (key.length < 6) return false;
  const { lastSeg, nsTail } = resolveKeySegments(key);
  return COOKIE_HEADER_KEY_RE.test(lastSeg) || COOKIE_HEADER_KEY_RE.test(nsTail);
}

function isPotentiallySensitiveKey(key, { isUrlParam = false } = {}) {
  if (key.length < 3) return false;
  const re = isUrlParam ? SENSITIVE_PARAM_NAME_RE : SENSITIVE_BODY_KEY_RE;
  const { decodedKey, lastSeg, nsTail } = resolveKeySegments(key);
  if (re.test(decodedKey)) return true;
  if (lastSeg !== decodedKey && re.test(lastSeg)) return true;
  return nsTail !== lastSeg && re.test(nsTail);
}

function isSensitiveKeyValue(key, value, { isUrlParam = false } = {}) {
  if (key.length < 3) return false;
  const re = isUrlParam ? SENSITIVE_PARAM_NAME_RE : SENSITIVE_BODY_KEY_RE;
  const { decodedKey, lastSeg, nsTail } = resolveKeySegments(key);
  const matchedFull = re.test(decodedKey);
  const matchedSeg = lastSeg !== decodedKey && re.test(lastSeg);
  const matchedNs = nsTail !== lastSeg && re.test(nsTail);
  if (!matchedFull && !matchedSeg && !matchedNs) return false;
  const isBareCodeKey =
    decodedKey.toLowerCase() === 'code' ||
    (!matchedFull && (lastSeg.toLowerCase() === 'code' || nsTail.toLowerCase() === 'code'));
  if (!isUrlParam && isBareCodeKey && SAFE_CODE_CONSTANT_RE.test(String(value || '').trim())) {
    return false;
  }
  return true;
}

function getEncodedSchemeDepth(schemeStr) {
  const pctIdx = schemeStr.indexOf('%');
  if (pctIdx === -1) return 0;
  const tok = readPercentEncodedByte(schemeStr, pctIdx);
  return tok ? tok.depth : 1;
}

function isLiteralAuthorityStop(ch) {
  return (
    ch === '/' ||
    ch === '?' ||
    ch === '#' ||
    ch === '"' ||
    ch === "'" ||
    ch === '\\' ||
    ch === '<' ||
    ch === '>' ||
    /\s/.test(ch)
  );
}

function scanAuthorityAt(text, schemeEnd, schemeEncDepth) {
  let i = schemeEnd;
  let foundAt = -1;
  let foundAtLen = 0;
  let atToken = '@';
  while (i < text.length) {
    const ch = text[i];
    if (ch === '@') {
      foundAt = i;
      foundAtLen = 1;
      atToken = '@';
      i += 1;
      continue;
    }
    if (isLiteralAuthorityStop(ch)) break;
    if (ch === '%') {
      const tok = readPercentEncodedByte(text, i);
      if (tok) {
        if (tok.hex === '40') {
          foundAt = i;
          foundAtLen = tok.length;
          atToken = `${tok.prefix}40`;
          i += tok.length;
          continue;
        }
        if (schemeEncDepth > 0 && tok.depth <= schemeEncDepth && AUTHORITY_STOP_HEX.has(tok.hex)) {
          break;
        }
        i += tok.length;
        continue;
      }
    }
    i += 1;
  }
  return { endIdx: i, foundAt, foundAtLen, atToken };
}

function redactEmbeddedCredentials(text) {
  let out = '';
  let lastIdx = 0;
  const schemeRe = new RegExp(ANY_SCHEME_RE.source, 'gi');
  let match;
  while ((match = schemeRe.exec(text)) !== null) {
    const schemeEnd = match.index + match[0].length;
    if (schemeEnd < lastIdx) continue;
    const schemeEncDepth = match[0].endsWith('://') ? 0 : getEncodedSchemeDepth(match[0]);
    const { endIdx, foundAt, foundAtLen, atToken } = scanAuthorityAt(text, schemeEnd, schemeEncDepth);
    if (foundAt > schemeEnd) {
      const userinfo = text.slice(schemeEnd, foundAt);
      const encodedColonMatch = ENCODED_COLON_RE.exec(userinfo);
      out += text.slice(lastIdx, schemeEnd);
      if (userinfo.includes(':')) {
        out += `REDACTED:REDACTED${atToken}`;
      } else if (encodedColonMatch) {
        out += `REDACTED${encodedColonMatch[0]}REDACTED${atToken}`;
      } else {
        out += `REDACTED${atToken}`;
      }
      lastIdx = foundAt + foundAtLen;
      schemeRe.lastIndex = lastIdx;
    } else {
      schemeRe.lastIndex = Math.max(schemeEnd, endIdx);
    }
  }
  out += text.slice(lastIdx);
  return out;
}

function isPercentEncodedDelimiter(text, idx, { stopOnEncodedSpace = true } = {}) {
  const tok = readPercentEncodedByte(text, idx);
  if (!tok) return false;
  if (tok.hex === '20') return stopOnEncodedSpace;
  return URL_ENCODED_STOP_HEX.has(tok.hex);
}

function updateBracketDepth(depth, code) {
  if (code === 91) return depth + 1;
  if (code === 93 && depth > 0) return depth - 1;
  return depth;
}

function readEncodedUrlParamKey(text, keyStart) {
  let p = keyStart;
  let decodedKey = '';
  let bracketDepth = 0;
  while (p < text.length) {
    const code = text.charCodeAt(p);
    if (code === 61) {
      return decodedKey.length > 0 ? { ok: true, decodedKey, prefixEnd: p + 1 } : { ok: false, failPos: p + 1 };
    }
    if (code === 37) {
      const tok = readPercentEncodedByte(text, p);
      if (!tok) return { ok: false, failPos: p + 1 };
      if (tok.hex === '3D') {
        return decodedKey.length > 0
          ? { ok: true, decodedKey, prefixEnd: p + tok.length }
          : { ok: false, failPos: p + tok.length };
      }
      const byteVal = Number.parseInt(tok.hex, 16);
      const allowed =
        isSafeParamKeyCode(byteVal) ||
        byteVal === 32 ||
        (bracketDepth > 0 && isBracketInnerKeyCode(byteVal));
      if (decodedKey.length >= 128 || !allowed) return { ok: false, failPos: p };
      bracketDepth = updateBracketDepth(bracketDepth, byteVal);
      decodedKey += String.fromCharCode(byteVal);
      p += tok.length;
      continue;
    }
    const allowed = isSafeParamKeyCode(code) || (bracketDepth > 0 && isBracketInnerKeyCode(code));
    if (decodedKey.length >= 128 || !allowed) return { ok: false, failPos: p };
    bracketDepth = updateBracketDepth(bracketDepth, code);
    decodedKey += text[p];
    p += 1;
  }
  return { ok: false, failPos: p };
}

function isUrlValueTerminatorChar(ch) {
  return (
    ch === '?' ||
    ch === '&' ||
    ch === '#' ||
    ch === ';' ||
    ch === '"' ||
    ch === "'" ||
    ch === '\\' ||
    ch === '<' ||
    ch === '>' ||
    /\s/.test(ch)
  );
}

function scanUrlParamValueEnd(text, prefixEnd, stopOnEncodedSpace) {
  let end = prefixEnd;
  while (end < text.length) {
    const ch = text[end];
    if (isUrlValueTerminatorChar(ch)) break;
    if (ch === '%' && isPercentEncodedDelimiter(text, end, { stopOnEncodedSpace })) {
      break;
    }
    end += 1;
  }
  return end;
}

function redactMixedUrlParams(text, { stopOnEncodedSpace = true, allowLeadingParam = false, depth = 0 } = {}) {
  let out = '';
  let lastIdx = 0;
  const delimRe = new RegExp(URL_PARAM_DELIM_SOURCE, 'g');
  const processParam = (decodedKey, prefixEnd) => {
    const end = scanUrlParamValueEnd(text, prefixEnd, stopOnEncodedSpace);
    const rawVal = text.slice(prefixEnd, end);
    if (isSensitiveKeyValue(decodedKey, rawVal, { isUrlParam: true })) {
      out += text.slice(lastIdx, prefixEnd);
      out += 'REDACTED';
      lastIdx = end;
    } else if (depth < MAX_URL_NEST_DEPTH && (rawVal.includes('=') || rawVal.includes('%'))) {
      const nested = redactMixedUrlParams(rawVal, {
        stopOnEncodedSpace,
        allowLeadingParam: true,
        depth: depth + 1,
      });
      if (nested !== rawVal) {
        out += text.slice(lastIdx, prefixEnd);
        out += nested;
        lastIdx = end;
      }
    }
    return end;
  };
  if (allowLeadingParam && text.length > 0) {
    const leading = readEncodedUrlParamKey(text, 0);
    if (leading.ok) {
      delimRe.lastIndex = processParam(leading.decodedKey, leading.prefixEnd);
    }
  }
  let match;
  while ((match = delimRe.exec(text)) !== null) {
    const start = match.index;
    if (start < lastIdx) continue;
    const keyStart = start + match[0].length;
    const parsedKey = readEncodedUrlParamKey(text, keyStart);
    if (!parsedKey.ok) {
      delimRe.lastIndex = Math.max(keyStart, parsedKey.failPos);
      continue;
    }
    delimRe.lastIndex = processParam(parsedKey.decodedKey, parsedKey.prefixEnd);
  }
  out += text.slice(lastIdx);
  return out;
}

function redactUrlInternal(rawUrl, depth = 0) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  if (depth > 3) return redactEmbeddedCredentials(redactMixedUrlParams(rawUrl, { stopOnEncodedSpace: false }));
  const parsed = URL.parse(rawUrl.trim());
  if (!parsed) {
    return redactEmbeddedCredentials(redactMixedUrlParams(rawUrl, { stopOnEncodedSpace: false }));
  }
  if (parsed.username) parsed.username = 'REDACTED';
  if (parsed.password) parsed.password = 'REDACTED';
  if (parsed.pathname && (parsed.pathname.includes('%') || parsed.pathname.includes('='))) {
    parsed.pathname = redactEmbeddedCredentials(
      redactMixedUrlParams(parsed.pathname, { stopOnEncodedSpace: false })
    );
  }
  if (parsed.search) {
    const redactedSearch = redactEmbeddedCredentials(
      redactMixedUrlParams(parsed.search, { stopOnEncodedSpace: false })
    );
    if (redactedSearch !== parsed.search) {
      parsed.search = redactedSearch;
    }
  }
  for (const [key, val] of [...parsed.searchParams.entries()]) {
    if (isSensitiveKeyValue(key, val, { isUrlParam: true })) {
      if (val !== 'REDACTED') parsed.searchParams.set(key, 'REDACTED');
    } else if (
      val &&
      (/^[a-z][a-z0-9+.-]*:\/\//i.test(val) || /%(?:25)*3[dD]|=/.test(val) || ENCODED_SCHEME_TEST_RE.test(val))
    ) {
      const nextVal = /^[a-z][a-z0-9+.-]*:\/\//i.test(val)
        ? redactUrlInternal(val, depth + 1)
        : redactEmbeddedCredentials(
            redactMixedUrlParams(val, { stopOnEncodedSpace: false, allowLeadingParam: true })
          );
      if (nextVal !== val) parsed.searchParams.set(key, nextVal);
    }
  }
  if (parsed.hash) {
    parsed.hash = redactEmbeddedCredentials(redactMixedUrlParams(parsed.hash, { stopOnEncodedSpace: false }));
  }
  return parsed.href;
}

/**
 * Redacts embedded credentials and sensitive query/path/fragment parameters from a URL string.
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
 * Returns a redacted shallow copy of an MCP server specification suitable for UI and diagnostics.
 *
 * @param {unknown} spec
 * @returns {unknown}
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
    } else {
      out[k] = v;
    }
  }
  return out;
}

function isKeySensitiveOrHeader(key) {
  return isAuthHeaderKey(key) || isApiKeyHeaderKey(key) || isCookieHeaderKey(key) || isPotentiallySensitiveKey(key);
}

function startsSensitiveTokenAt(text, pos) {
  if (matchBearerOrBasicPrefix(text, pos) !== -1) return true;
  const k = readBareKey(text, pos);
  return Boolean(k && isKeySensitiveOrHeader(k.key));
}

function matchEscapedWhitespace(text, pos, { includeTab = true, depth = 0 } = {}) {
  if (pos >= text.length || text.charCodeAt(pos) !== 92) return 0;
  let p = pos;
  while (p < text.length && p - pos < 9 && text.charCodeAt(p) === 92) p += 1;
  const bsCount = p - pos;
  if (p >= text.length || bsCount > 8 || (bsCount & (bsCount - 1)) !== 0) return 0;
  const ch = text[p];
  if (ch !== 'n' && ch !== 'r' && !(includeTab && ch === 't')) return 0;
  const expectedBs = depth > 0 ? 1 << Math.min(depth - 1, 3) : 1;
  const afterKey = readBareKey(text, p + 1);
  const afterIsHeader = Boolean(
    matchBearerOrBasicPrefix(text, p + 1) !== -1 ||
      (afterKey && (isAuthHeaderKey(afterKey.key) || isApiKeyHeaderKey(afterKey.key) || isCookieHeaderKey(afterKey.key)))
  );
  if (afterIsHeader) return bsCount + 1;
  const curKey = readBareKey(text, p);
  const curSensitive = Boolean(curKey && isKeySensitiveOrHeader(curKey.key));
  const afterSensitive = startsSensitiveTokenAt(text, p + 1);
  if (bsCount !== expectedBs) {
    return afterSensitive && !curSensitive ? bsCount + 1 : 0;
  }
  if (depth === 0 && curSensitive && !afterSensitive) {
    return 0;
  }
  return bsCount + 1;
}

function readLeadingQuote(text, start, { allowApostropheGuard = false } = {}) {
  let p = start;
  while (p < text.length && text.charCodeAt(p) === 92) p += 1;
  if (p >= text.length) return null;
  const ch = text[p];
  if (ch !== '"' && ch !== "'") return null;
  if (
    allowApostropheGuard &&
    ch === "'" &&
    p === start &&
    start > 0 &&
    isAsciiLetter(text.charCodeAt(start - 1)) &&
    start + 1 < text.length &&
    isAsciiLetter(text.charCodeAt(start + 1))
  ) {
    return null;
  }
  return text.slice(start, p + 1);
}

function isCloseBoundaryAfterQuote(text, nextIdx) {
  return nextIdx >= text.length || /[\s,}\]):;&]/.test(text[nextIdx]);
}

function classifyBackslashQuote(bsCount, bsRun, isJsonLayer, text, quoteIdx) {
  if (isJsonLayer) {
    const mod = (bsCount + 1) * 2;
    if (bsRun % mod === mod - 1) return 'escaped';
    if (bsCount > 0 && bsRun % mod === bsCount) return 'close-open';
    return 'close-bare';
  }
  if (bsRun === bsCount) return 'close-open';
  if (bsRun > bsCount) {
    if ((bsRun - bsCount) % 2 === 1) return 'escaped';
    return isCloseBoundaryAfterQuote(text, quoteIdx + 1) ? 'close-open' : 'escaped';
  }
  return bsRun % 2 === 0 ? 'close-bare' : 'escaped';
}

function findQuotedValueEnd(text, valStart, openQuote) {
  const quoteChar = openQuote[openQuote.length - 1];
  const bsCount = openQuote.length - 1;
  const isJsonLayer = bsCount === 0 || isPowerOfTwoMinusOne(bsCount);
  let i = valStart;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\r' || ch === '\n') {
      return { valueEnd: i, matchedClose: '' };
    }
    if (ch === '\\') {
      let j = i;
      while (j < text.length && text.charCodeAt(j) === 92) j += 1;
      if (j < text.length && text[j] === quoteChar) {
        const kind = classifyBackslashQuote(bsCount, j - i, isJsonLayer, text, j);
        if (kind === 'escaped') {
          i = j + 1;
          continue;
        }
        if (kind === 'close-open') {
          return { valueEnd: j - bsCount, matchedClose: openQuote };
        }
        return { valueEnd: j, matchedClose: quoteChar };
      }
      i = j;
      continue;
    }
    if (ch === quoteChar) {
      return { valueEnd: i, matchedClose: quoteChar };
    }
    i += 1;
  }
  return { valueEnd: i, matchedClose: '' };
}

function isAuthParamKeyChar(code) {
  return isAsciiLetter(code) || isAsciiDigit(code) || code === 45 || code === 46 || code === 95;
}

function isAuthSchemeChar(code) {
  return isAuthParamKeyChar(code) || code === 43;
}

function skipHorizontalSpaces(text, pos) {
  let p = pos;
  while (p < text.length && (text[p] === ' ' || text[p] === '\t')) p += 1;
  return p;
}

function skipFoldingNewline(text, pos, depth = 0) {
  if (pos >= text.length) return pos;
  if (text[pos] === '\r' && text[pos + 1] === '\n') return pos + 2;
  if (text[pos] === '\n' || text[pos] === '\r') return pos + 1;
  const esc1 = matchEscapedWhitespace(text, pos, { includeTab: false, depth });
  if (esc1 > 0) {
    const after1 = pos + esc1;
    if (text[after1 - 1] === 'r') {
      const esc2 = matchEscapedWhitespace(text, after1, { includeTab: false, depth });
      if (esc2 > 0 && text[after1 + esc2 - 1] === 'n') return after1 + esc2;
    }
    return after1;
  }
  return pos;
}

function skipAuthParamSepSpaces(text, pos, { afterDelim = false, depth = 0 } = {}) {
  let p = skipHorizontalSpaces(text, pos);
  const afterNl = skipFoldingNewline(text, p, depth);
  if (afterNl > p) {
    const afterFoldSpaces = skipHorizontalSpaces(text, afterNl);
    if (afterDelim || afterFoldSpaces > afterNl) {
      p = afterFoldSpaces;
    }
  }
  return p;
}

function readAuthScheme(text, cursor, depth = 0) {
  let p = cursor;
  while (p < text.length && isAuthSchemeChar(text.charCodeAt(p))) p += 1;
  if (p === cursor || p >= text.length || (text[p] !== ' ' && text[p] !== '\t')) {
    return null;
  }
  const scheme = text.slice(cursor, p);
  if (scheme.toUpperCase() === 'REDACTED') return null;
  const credStart = skipHorizontalSpaces(text, p);
  if (
    credStart >= text.length ||
    text.charCodeAt(credStart) === 0 ||
    /[\r\n=,;}&\]<>]/.test(text[credStart]) ||
    matchEscapedWhitespace(text, credStart, { depth }) > 0
  ) {
    return null;
  }
  return { scheme, credStart };
}

function scanQuotedOrBareToken(text, start, { inQuoted = false, depth = 0 } = {}) {
  const openQuote = readLeadingQuote(text, start);
  if (openQuote) {
    const { valueEnd, matchedClose } = findQuotedValueEnd(text, start + openQuote.length, openQuote);
    return matchedClose ? valueEnd + matchedClose.length : valueEnd;
  }
  let end = start;
  while (end < text.length) {
    const ch = text[end];
    if (/[\s,;<>'"&}\]]/.test(ch)) break;
    if (ch === '\\') {
      if (matchEscapedWhitespace(text, end, { includeTab: inQuoted, depth }) > 0) break;
      let j = end;
      while (j < text.length && text.charCodeAt(j) === 92) j += 1;
      if (j < text.length && (text[j] === '"' || text[j] === "'")) break;
      end = j;
      continue;
    }
    end += 1;
  }
  return end;
}

function extendBareSemicolonTail(text, start, { inQuoted = false, depth = 0 } = {}) {
  let end = start;
  while (end < text.length && text[end] === ';') {
    const segStart = end + 1;
    if (segStart >= text.length || /[\s,;<>'"&}\]\\=]/.test(text[segStart])) break;
    let p = segStart;
    while (p < text.length && !/[\s,;<>'"&}\]=]/.test(text[p])) {
      if (text[p] === '\\' && matchEscapedWhitespace(text, p, { includeTab: inQuoted, depth }) > 0) break;
      p += 1;
    }
    if (p === segStart || text[p] === '=') break;
    end = p;
  }
  return end;
}

function scanAuthParamEnd(text, start, opts = {}) {
  let p = start;
  while (p < text.length && isAuthParamKeyChar(text.charCodeAt(p))) p += 1;
  if (p === start) return { ok: false };
  const key = text.slice(start, p);
  const eqIdx = skipHorizontalSpaces(text, p);
  if (eqIdx >= text.length || text[eqIdx] !== '=') return { ok: false };
  const valStart = skipHorizontalSpaces(text, eqIdx + 1);
  const isQuotedVal = Boolean(readLeadingQuote(text, valStart));
  let valEnd = valStart < text.length ? scanQuotedOrBareToken(text, valStart, opts) : valStart;
  if (valEnd > valStart) {
    if (!isQuotedVal && text[valEnd] === ';') {
      valEnd = extendBareSemicolonTail(text, valEnd, opts);
    }
    return { ok: true, end: valEnd, key };
  }
  const afterSpaces = skipHorizontalSpaces(text, valStart);
  if (afterSpaces < text.length && (text[afterSpaces] === ',' || text[afterSpaces] === ';')) {
    return { ok: true, end: valStart, key };
  }
  return { ok: false };
}

function isNonAuthMetaContinuation(key) {
  return NON_AUTH_LOG_META_KEYS.has(key.toLowerCase()) && !isPotentiallySensitiveKey(key);
}

function scanAuthCredentialEnd(text, start, opts = {}) {
  const depth = opts.depth || 0;
  const first = scanAuthParamEnd(text, start, opts);
  if (!first.ok) return scanQuotedOrBareToken(text, start, opts);
  let end = first.end;
  while (end < text.length) {
    let sepIdx = skipHorizontalSpaces(text, end);
    let sepCh = text[sepIdx];
    if (sepCh === ';' && text[skipHorizontalSpaces(text, sepIdx + 1)] === ',') {
      sepIdx = skipHorizontalSpaces(text, sepIdx + 1);
      sepCh = ',';
    }
    if (sepCh === ',' || sepCh === ';') {
      const nextStart = skipAuthParamSepSpaces(text, sepIdx + 1, { afterDelim: true, depth });
      const next = scanAuthParamEnd(text, nextStart, opts);
      if (!next.ok) break;
      if (sepCh === ';' && isNonAuthMetaContinuation(next.key)) break;
      end = next.end;
      continue;
    }
    const nextStart = skipAuthParamSepSpaces(text, end, { afterDelim: false, depth });
    if (nextStart <= end) break;
    const next = scanAuthParamEnd(text, nextStart, opts);
    if (!next.ok || isNonAuthMetaContinuation(next.key)) break;
    end = next.end;
  }
  return end;
}

function scanAuthValue(text, cursor, opts = {}) {
  const schemeInfo = readAuthScheme(text, cursor, opts.depth || 0);
  if (schemeInfo) {
    const credEnd = scanAuthCredentialEnd(text, schemeInfo.credStart, opts);
    if (credEnd > schemeInfo.credStart) {
      return { end: credEnd, replacement: `${schemeInfo.scheme} REDACTED` };
    }
    const fallbackEnd = scanQuotedOrBareToken(text, cursor, opts);
    return fallbackEnd > cursor ? { end: fallbackEnd, replacement: 'REDACTED' } : null;
  }
  const tokenEnd = scanAuthCredentialEnd(text, cursor, opts);
  return tokenEnd > cursor ? { end: tokenEnd, replacement: 'REDACTED' } : null;
}

function isContinuationApiKeyCredential(text, credStart, credEnd) {
  const raw = text.slice(credStart, credEnd);
  if (!raw || raw.includes('=')) return true;
  if (raw[0] === '"' || raw[0] === "'" || raw[0] === '\\') return true;
  return !NON_SECRET_PROSE_WORDS.has(raw.toLowerCase());
}

function scanApiKeyValue(text, cursor, opts = {}) {
  const schemeInfo = readAuthScheme(text, cursor, opts.depth || 0);
  if (schemeInfo) {
    const credEnd = scanAuthCredentialEnd(text, schemeInfo.credStart, opts);
    if (credEnd > schemeInfo.credStart) {
      if (KNOWN_APIKEY_SCHEME_RE.test(schemeInfo.scheme)) {
        return { end: credEnd, replacement: `${schemeInfo.scheme} REDACTED` };
      }
      if (isContinuationApiKeyCredential(text, schemeInfo.credStart, credEnd)) {
        return { end: credEnd, replacement: 'REDACTED' };
      }
    }
  }
  const valEnd = scanBareKvValue(text, cursor, opts);
  return valEnd > cursor ? { end: valEnd, replacement: 'REDACTED' } : null;
}

function scanBareKvValue(text, start, { inQuoted = false, depth = 0 } = {}) {
  if (readLeadingQuote(text, start)) return start;
  let end = start;
  while (end < text.length) {
    const ch = text[end];
    if (/[\s&"'<>},;]/.test(ch)) break;
    if (ch === '\\') {
      if (matchEscapedWhitespace(text, end, { includeTab: inQuoted, depth }) > 0) break;
      let j = end;
      while (j < text.length && text.charCodeAt(j) === 92) j += 1;
      if (j < text.length && (text[j] === '"' || text[j] === "'")) break;
      end = j;
      continue;
    }
    end += 1;
  }
  return end;
}

function scanCookieLineEnd(text, start, depth = 0) {
  let end = start;
  while (end < text.length) {
    const ch = text[end];
    if (ch === '\r' || ch === '\n') break;
    if (ch === '\\' && matchEscapedWhitespace(text, end, { includeTab: false, depth }) > 0) break;
    end += 1;
  }
  return end;
}

function matchKvSeparator(text, pos) {
  let p = skipHorizontalSpaces(text, pos);
  if (p >= text.length) return null;
  const sep = text[p];
  if (sep === '=') {
    return { sep: '=', valStart: skipHorizontalSpaces(text, p + 1) };
  }
  if (sep === ':' && !(text[p + 1] === '/' && text[p + 2] === '/')) {
    return { sep: ':', valStart: skipHorizontalSpaces(text, p + 1) };
  }
  return null;
}

function isBareKeyStartChar(code) {
  return isWordChar(code) || code === 37 || code === 43 || code === 45;
}

function isBareKeyContChar(code) {
  return isBareKeyStartChar(code) || code === 46;
}

function readBracketSegment(text, start) {
  if (text.charCodeAt(start) !== 91) return -1;
  let p = start + 1;
  const limit = Math.min(text.length, start + 66);
  while (p < limit) {
    const c = text.charCodeAt(p);
    if (c === 93) return p + 1;
    if (c === 10 || c === 13 || c === 91) return -1;
    p += 1;
  }
  return -1;
}

function readBareKey(text, start) {
  const firstCode = text.charCodeAt(start);
  let p = start;
  if (firstCode === 91) {
    while (p < text.length && p - start < MAX_KEY_LENGTH && text.charCodeAt(p) === 91) {
      const nextP = readBracketSegment(text, p);
      if (nextP === -1) return null;
      p = nextP;
    }
    if (p === start) return null;
    const sepInfo = matchKvSeparator(text, p);
    return sepInfo ? { key: text.slice(start, p), ...sepInfo } : null;
  }
  if (!isBareKeyStartChar(firstCode)) return null;
  let seenBracket = false;
  while (p < text.length && p - start < MAX_KEY_LENGTH) {
    const c = text.charCodeAt(p);
    if (c === 91) {
      const nextP = readBracketSegment(text, p);
      if (nextP === -1) break;
      seenBracket = true;
      p = nextP;
      continue;
    }
    if (seenBracket || !isBareKeyContChar(c)) break;
    p += 1;
  }
  if (p === start) return null;
  if (seenBracket && p < text.length && isBareKeyStartChar(text.charCodeAt(p))) {
    return null;
  }
  const sepInfo = matchKvSeparator(text, p);
  return sepInfo ? { key: text.slice(start, p), ...sepInfo } : null;
}

function matchBearerOrBasicPrefix(text, pos) {
  const rem = text.length - pos;
  if (rem < 6) return -1;
  let wordLen = 0;
  const head6 = text.slice(pos, pos + 6).toLowerCase();
  if (head6 === 'bearer') {
    wordLen = 6;
  } else if (head6.slice(0, 5) === 'basic') {
    wordLen = 5;
  } else {
    return -1;
  }
  const afterWord = pos + wordLen;
  if (afterWord >= text.length || (text[afterWord] !== ' ' && text[afterWord] !== '\t')) {
    return -1;
  }
  const valStart = skipHorizontalSpaces(text, afterWord);
  if (valStart >= text.length || text[valStart] === '=' || text[valStart] === ':') {
    return -1;
  }
  return valStart;
}

function resolveQuotedValueReplacement(key, rawVal, depth) {
  if (isAuthHeaderKey(key)) {
    const schemeInfo = readAuthScheme(rawVal, 0);
    return schemeInfo ? `${schemeInfo.scheme} REDACTED` : 'REDACTED';
  }
  if (isApiKeyHeaderKey(key)) {
    const schemeInfo = readAuthScheme(rawVal, 0);
    return schemeInfo && KNOWN_APIKEY_SCHEME_RE.test(schemeInfo.scheme)
      ? `${schemeInfo.scheme} REDACTED`
      : 'REDACTED';
  }
  if (isCookieHeaderKey(key) || isSensitiveKeyValue(key, rawVal, { isUrlParam: false })) {
    return 'REDACTED';
  }
  if (depth < MAX_QUOTE_DEPTH && rawVal.length > 0) {
    const nested = redactStructuredSegment(rawVal, depth + 1);
    return nested !== rawVal ? nested : null;
  }
  return null;
}

function flushRawChunk(chunk) {
  if (!chunk) return '';
  let text = redactEmbeddedCredentials(chunk);
  text = redactMixedUrlParams(text);
  text = text.replace(RAW_JWT_RE, 'REDACTED');
  text = text.replace(RAW_SECRET_PREFIX_RE, 'REDACTED');
  return text;
}

function resolveBareValueAfterKey(text, key, sep, valStart, { depth, inQuoted }) {
  const valOpen = readLeadingQuote(text, valStart);
  if (valOpen) {
    const valContentStart = valStart + valOpen.length;
    const { valueEnd, matchedClose } = findQuotedValueEnd(text, valContentStart, valOpen);
    const endIdx = valueEnd + matchedClose.length;
    const rawVal = text.slice(valContentStart, valueEnd);
    const replacement = resolveQuotedValueReplacement(key, rawVal, depth);
    if (replacement !== null) {
      return {
        replaceStart: valContentStart,
        replaceEnd: endIdx,
        replacement: `${replacement}${matchedClose}`,
        nextIdx: endIdx,
      };
    }
    return { nextIdx: endIdx };
  }
  if (isCookieHeaderKey(key) && sep === ':') {
    const end = scanCookieLineEnd(text, valStart, depth);
    if (end > valStart) {
      return { replaceStart: valStart, replaceEnd: end, replacement: 'REDACTED', nextIdx: end };
    }
    return { nextIdx: valStart };
  }
  if (isAuthHeaderKey(key)) {
    const authScan = scanAuthValue(text, valStart, { inQuoted, depth });
    if (authScan) {
      return {
        replaceStart: valStart,
        replaceEnd: authScan.end,
        replacement: authScan.replacement,
        nextIdx: authScan.end,
      };
    }
    return { nextIdx: valStart };
  }
  if (isApiKeyHeaderKey(key)) {
    const apiScan = scanApiKeyValue(text, valStart, { inQuoted, depth });
    if (apiScan) {
      return {
        replaceStart: valStart,
        replaceEnd: apiScan.end,
        replacement: apiScan.replacement,
        nextIdx: apiScan.end,
      };
    }
    return { nextIdx: valStart };
  }
  if (isPotentiallySensitiveKey(key, { isUrlParam: false })) {
    const schemeInfo = readAuthScheme(text, valStart, depth);
    if (schemeInfo && KNOWN_APIKEY_SCHEME_RE.test(schemeInfo.scheme)) {
      const credEnd = scanAuthCredentialEnd(text, schemeInfo.credStart, { inQuoted, depth });
      if (credEnd > schemeInfo.credStart) {
        return {
          replaceStart: valStart,
          replaceEnd: credEnd,
          replacement: `${schemeInfo.scheme} REDACTED`,
          nextIdx: credEnd,
        };
      }
    }
    const valEnd = scanBareKvValue(text, valStart, { inQuoted, depth });
    if (valEnd > valStart && isSensitiveKeyValue(key, text.slice(valStart, valEnd), { isUrlParam: false })) {
      return { replaceStart: valStart, replaceEnd: valEnd, replacement: 'REDACTED', nextIdx: valEnd };
    }
  }
  return { nextIdx: valStart };
}

function handleQuotedSegmentAt(text, pos, openQuote, { depth, inQuoted }) {
  const contentStart = pos + openQuote.length;
  const { valueEnd, matchedClose } = findQuotedValueEnd(text, contentStart, openQuote);
  if (!matchedClose) {
    return { nextIdx: contentStart };
  }
  const closeEnd = valueEnd + matchedClose.length;
  const content = text.slice(contentStart, valueEnd);
  const sepInfo =
    content.length >= 1 &&
    content.length <= MAX_KEY_LENGTH &&
    !content.includes('\n') &&
    !content.includes('\r')
      ? matchKvSeparator(text, closeEnd)
      : null;
  if (sepInfo) {
    return resolveBareValueAfterKey(text, content, sepInfo.sep, sepInfo.valStart, { depth, inQuoted });
  }
  if (closeEnd < text.length && isWordChar(text.charCodeAt(closeEnd))) {
    return { nextIdx: contentStart };
  }
  if (depth < MAX_QUOTE_DEPTH && content.length > 0) {
    const nested = redactStructuredSegment(content, depth + 1);
    if (nested !== content) {
      return {
        replaceStart: contentStart,
        replaceEnd: valueEnd,
        replacement: nested,
        nextIdx: closeEnd,
      };
    }
  }
  return { nextIdx: closeEnd };
}

function isBareBoundaryAt(text, pos, justAfterEscapedWs) {
  if (pos === 0 || justAfterEscapedWs) return true;
  return !isIdentBodyChar(text.charCodeAt(pos - 1));
}

function redactStructuredSegment(text, depth = 0) {
  const inQuoted = depth > 0;
  let out = '';
  let rawStart = 0;
  let i = 0;
  let justAfterEscapedWs = false;

  const applyAction = (action) => {
    if (action.replacement !== undefined) {
      out += flushRawChunk(text.slice(rawStart, action.replaceStart));
      out += action.replacement;
      rawStart = action.replaceEnd;
    }
    i = action.nextIdx;
    justAfterEscapedWs = false;
  };

  while (i < text.length) {
    if (text.charCodeAt(i) === 92) {
      const ew = matchEscapedWhitespace(text, i, { depth });
      if (ew > 0) {
        i += ew;
        justAfterEscapedWs = true;
        continue;
      }
      let bsEnd = i;
      while (bsEnd < text.length && text.charCodeAt(bsEnd) === 92) bsEnd += 1;
      if (bsEnd < text.length && (text[bsEnd] === '"' || text[bsEnd] === "'")) {
        applyAction(handleQuotedSegmentAt(text, i, text.slice(i, bsEnd + 1), { depth, inQuoted }));
        continue;
      }
      i = bsEnd;
      justAfterEscapedWs = false;
      continue;
    }

    const openQuote = readLeadingQuote(text, i, { allowApostropheGuard: true });
    if (openQuote) {
      applyAction(handleQuotedSegmentAt(text, i, openQuote, { depth, inQuoted }));
      continue;
    }

    if (isBareBoundaryAt(text, i, justAfterEscapedWs)) {
      const schemeValStart = matchBearerOrBasicPrefix(text, i);
      if (schemeValStart !== -1 && matchEscapedWhitespace(text, schemeValStart, { depth }) === 0) {
        const end = scanQuotedOrBareToken(text, schemeValStart, { inQuoted, depth });
        if (end > schemeValStart) {
          applyAction({
            replaceStart: schemeValStart,
            replaceEnd: end,
            replacement: 'REDACTED',
            nextIdx: end,
          });
          continue;
        }
      }

      const keyInfo = readBareKey(text, i);
      if (keyInfo) {
        applyAction(
          resolveBareValueAfterKey(text, keyInfo.key, keyInfo.sep, keyInfo.valStart, { depth, inQuoted })
        );
        continue;
      }
    }

    justAfterEscapedWs = false;
    if (isIdentBodyChar(text.charCodeAt(i))) {
      while (i < text.length && isIdentBodyChar(text.charCodeAt(i))) i += 1;
    } else {
      i += 1;
    }
  }

  out += flushRawChunk(text.slice(rawStart));
  return out;
}

/**
 * Runs single-pass linear-time structural redaction across an error or diagnostic message string.
 *
 * @param {unknown} message
 * @returns {string}
 */
export function redactErrorMessage(message) {
  return redactStructuredSegment(String(message || ''), 0);
}

function stripJsonSyntaxExcerpt(raw) {
  let text = raw
    .replace(JSON_QUOTED_EXCERPT_RE, '$1')
    .replace(JSON_BARE_IN_JSON_RE, '$1 in JSON')
    .replace(JSON_TRAILING_BARE_TOKEN_RE, '$1');

  const suffix = ' is not valid json';
  const suffixIdx = text.toLowerCase().lastIndexOf(suffix);
  if (suffixIdx !== -1) {
    const before = text.slice(0, suffixIdx);
    const firstQuote = before.indexOf('"');
    if (firstQuote !== -1) {
      let cutStart = firstQuote;
      while (cutStart > 0 && /\s/.test(before[cutStart - 1])) {
        cutStart -= 1;
      }
      if (cutStart > 0 && before[cutStart - 1] === ',') {
        cutStart -= 1;
      }
      const head = before.slice(0, cutStart).trimEnd();
      const tail = text.slice(suffixIdx);
      text = head ? `${head}${tail}` : `Input${tail}`;
    }
  }
  return text;
}

/**
 * Strips raw document excerpts from V8 `JSON.parse` `SyntaxError` messages
 * (including truncated `"..."... is not valid JSON` prefixes) in linear time
 * and redacts any remaining sensitive fragments so malformed JSON never leaks secrets.
 *
 * @param {unknown} err
 * @returns {string}
 */
export function sanitizeJsonParseErrorMessage(err) {
  const raw = String(err?.message || err || 'Invalid JSON');
  const withoutExcerpt = stripJsonSyntaxExcerpt(raw);
  return redactErrorMessage(withoutExcerpt).trim() || 'Invalid JSON';
}
