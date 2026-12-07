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
const URL_PARAM_DELIM_SOURCE = '[?&#;]|%(?:25){0,4}(?:3[fFbB]|26|23|09|0[aAdD]|20)';
const URL_PARAM_SLASH_DELIM_SOURCE = '[?&#;/]|%(?:25){0,4}(?:3[fFbB]|26|23|09|0[aAdD]|20|2[fF])';
const JSON_EXCERPT_PREFIX_RE =
  /\b(Unexpected token|Unrecognized token|Unexpected identifier|Unexpected keyword|Unexpected string|Unexpected number|Unexpected character)[ \t]+/gi;
const JSON_BARE_IN_JSON_RE =
  /\b(Unexpected token|Unrecognized token|Unexpected identifier|Unexpected keyword)\s+\S+\s+in JSON/gi;
const JSON_TRAILING_BARE_TOKEN_RE =
  /\b(Unrecognized token|Unexpected identifier|Unexpected keyword)\s+(?!(?:at|in|of|near|is)\b)\S+/gi;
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

const HEX_NIBBLE_INVALID = -1;

function hexNibble(code) {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 55;
  if (code >= 97 && code <= 102) return code - 87;
  return HEX_NIBBLE_INVALID;
}

function readPercentEncodedByte(text, idx) {
  if (text.charCodeAt(idx) !== 37) return null;
  let p = idx + 1;
  let depth = 0;
  while (
    depth < 4 &&
    p + 1 < text.length &&
    text.charCodeAt(p) === 50 &&
    text.charCodeAt(p + 1) === 53
  ) {
    p += 2;
    depth += 1;
  }
  if (p + 1 >= text.length) return null;
  const hi = hexNibble(text.charCodeAt(p));
  const lo = hexNibble(text.charCodeAt(p + 1));
  if (hi < 0 || lo < 0) return null;
  const byteVal = (hi << 4) | lo;
  const hex = byteVal < 16 ? `0${byteVal.toString(16).toUpperCase()}` : byteVal.toString(16).toUpperCase();
  return { byteVal, hex, length: p + 2 - idx, prefix: text.slice(idx, p), depth: depth + 1 };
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
        const byteVal = tok.byteVal;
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

function findMatchingOpenBracket(key, closeIdx) {
  let depth = 1;
  for (let p = closeIdx - 1; p >= 0; p -= 1) {
    const code = key.charCodeAt(p);
    if (code === 93) {
      depth += 1;
    } else if (code === 91) {
      depth -= 1;
      if (depth === 0) return p;
    }
  }
  return -1;
}

function extractLastBracketSegment(key) {
  let end = key.length;
  while (end >= 2 && key.charCodeAt(end - 1) === 93) {
    const open = findMatchingOpenBracket(key, end - 1);
    if (open === -1) break;
    const rawInner = key.slice(open + 1, end - 1);
    const cleanSeg = rawInner.endsWith(']')
      ? extractLastBracketSegment(rawInner)
      : stripSegmentQuotes(rawInner);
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

function isSchemeNameChar(code) {
  return isAsciiLetter(code) || isAsciiDigit(code) || code === 43 || code === 45 || code === 46;
}

function matchUrlSchemeAt(text, start) {
  if (start >= text.length || !isAsciiLetter(text.charCodeAt(start))) return null;
  let p = start + 1;
  const maxNameEnd = Math.min(text.length, start + 25);
  while (p < maxNameEnd && isSchemeNameChar(text.charCodeAt(p))) p += 1;
  if (p + 2 < text.length && text[p] === ':' && text[p + 1] === '/' && text[p + 2] === '/') {
    return { schemeEnd: p + 3, schemeEncDepth: 0 };
  }
  if (p < text.length && text[p] === '%') {
    const cTok = readPercentEncodedByte(text, p);
    if (!cTok || cTok.hex !== '3A') return null;
    const s1 = readPercentEncodedByte(text, p + cTok.length);
    if (!s1 || s1.hex !== '2F') return null;
    const s2 = readPercentEncodedByte(text, p + cTok.length + s1.length);
    if (!s2 || s2.hex !== '2F') return null;
    return { schemeEnd: p + cTok.length + s1.length + s2.length, schemeEncDepth: cTok.depth };
  }
  return null;
}

function formatRedactedUserinfo(userinfo, atToken) {
  if (userinfo.includes(':')) return `REDACTED:REDACTED${atToken}`;
  const encodedColonMatch = ENCODED_COLON_RE.exec(userinfo);
  if (encodedColonMatch) return `REDACTED${encodedColonMatch[0]}REDACTED${atToken}`;
  return `REDACTED${atToken}`;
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
      out += text.slice(lastIdx, schemeEnd);
      out += formatRedactedUserinfo(text.slice(schemeEnd, foundAt), atToken);
      lastIdx = foundAt + foundAtLen;
      schemeRe.lastIndex = lastIdx;
    } else {
      schemeRe.lastIndex = Math.max(schemeEnd, endIdx);
    }
  }
  out += text.slice(lastIdx);
  return out;
}

function isPercentEncodedDelimiter(text, idx, { stopOnEncodedSpace = false } = {}) {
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

function isAllowedUrlKeyByte(byteVal, bracketDepth, disallowSlash, allowSpace) {
  if (disallowSlash && byteVal === 47) return false;
  if (isSafeParamKeyCode(byteVal)) return true;
  if (allowSpace && byteVal === 32) return true;
  return bracketDepth > 0 && isBracketInnerKeyCode(byteVal);
}

function readNextUrlKeyUnit(text, p) {
  const code = text.charCodeAt(p);
  if (code === 61) return { kind: 'eq', nextP: p + 1 };
  if (code !== 37) return { kind: 'byte', byteVal: code, ch: text[p], allowSpace: false, nextP: p + 1 };
  const tok = readPercentEncodedByte(text, p);
  if (!tok) return { kind: 'invalid', nextP: p + 1 };
  if (tok.hex === '3D') return { kind: 'eq', nextP: p + tok.length };
  return {
    kind: 'byte',
    byteVal: tok.byteVal,
    ch: String.fromCharCode(tok.byteVal),
    allowSpace: true,
    nextP: p + tok.length,
  };
}

function readEncodedUrlParamKey(text, keyStart, { disallowSlash = false } = {}) {
  let p = keyStart;
  let decodedKey = '';
  let bracketDepth = 0;
  let outerSpaces = 0;
  let firstBacktrackPos = -1;
  const failAt = (pos) => ({ ok: false, failPos: firstBacktrackPos === -1 ? pos : firstBacktrackPos });
  while (p < text.length) {
    const unit = readNextUrlKeyUnit(text, p);
    if (unit.kind === 'eq') {
      return decodedKey.length > 0 ? { ok: true, decodedKey, prefixEnd: unit.nextP } : { ok: false, failPos: unit.nextP };
    }
    if (unit.kind === 'invalid') return failAt(unit.nextP);
    if (
      decodedKey.length >= MAX_KEY_LENGTH ||
      !isAllowedUrlKeyByte(unit.byteVal, bracketDepth, disallowSlash, unit.allowSpace)
    ) {
      return failAt(p);
    }
    if (bracketDepth === 0 && (unit.byteVal === 32 || unit.byteVal === 47)) {
      if (firstBacktrackPos === -1) firstBacktrackPos = p;
      if (unit.byteVal === 32 && (outerSpaces += 1) > 4) return failAt(p);
    }
    bracketDepth = updateBracketDepth(bracketDepth, unit.byteVal);
    decodedKey += unit.ch;
    p = unit.nextP;
  }
  return failAt(p);
}

function isUrlValueTerminatorChar(ch, stopOnSlash) {
  return (
    ch === '?' ||
    ch === '&' ||
    ch === '#' ||
    ch === ';' ||
    (stopOnSlash && ch === '/') ||
    ch === '"' ||
    ch === "'" ||
    ch === '\\' ||
    ch === '<' ||
    ch === '>' ||
    /\s/.test(ch)
  );
}

function scanUrlParamValueEnd(text, prefixEnd, { stopOnEncodedSpace = false, stopOnSlash = false } = {}) {
  let end = prefixEnd;
  while (end < text.length) {
    const ch = text[end];
    if (isUrlValueTerminatorChar(ch, stopOnSlash)) break;
    if (ch === '%' && isPercentEncodedDelimiter(text, end, { stopOnEncodedSpace })) {
      break;
    }
    end += 1;
  }
  return end;
}

function isSlashDelimToken(delimToken) {
  return delimToken === '/' || delimToken.toUpperCase().endsWith('2F');
}

function applyUrlParamRedaction(text, decodedKey, prefixEnd, state, scanOpts) {
  if (!isPotentiallySensitiveKey(decodedKey, { isUrlParam: true })) {
    return prefixEnd;
  }
  const end = scanUrlParamValueEnd(text, prefixEnd, scanOpts);
  if (end > prefixEnd) {
    state.out += text.slice(state.lastIdx, prefixEnd);
    state.out += 'REDACTED';
    state.lastIdx = end;
    return end;
  }
  return prefixEnd;
}

function scanLeadingUrlParamChain(text, startPos, state, scanOpts) {
  let cursor = startPos;
  let hops = 0;
  while (cursor < text.length && hops < MAX_URL_NEST_DEPTH + 1) {
    const leading = readEncodedUrlParamKey(text, cursor, { disallowSlash: scanOpts.stopOnSlash });
    if (!leading.ok) break;
    const nextCursor = applyUrlParamRedaction(text, leading.decodedKey, leading.prefixEnd, state, scanOpts);
    if (nextCursor > leading.prefixEnd) return nextCursor;
    cursor = leading.prefixEnd;
    hops += 1;
  }
  return cursor;
}

function redactMixedUrlParams(
  text,
  { stopOnEncodedSpace = false, allowLeadingParam = false, allowSlashDelim = true, stopOnSlash = false } = {}
) {
  const state = { out: '', lastIdx: 0 };
  const scanOpts = { stopOnEncodedSpace, stopOnSlash };
  const delimRe = new RegExp(allowSlashDelim ? URL_PARAM_SLASH_DELIM_SOURCE : URL_PARAM_DELIM_SOURCE, 'g');
  if (allowLeadingParam && text.length > 0) {
    delimRe.lastIndex = scanLeadingUrlParamChain(text, 0, state, scanOpts);
  }
  let match;
  while ((match = delimRe.exec(text)) !== null) {
    const start = match.index;
    if (start < state.lastIdx) continue;
    const keyStart = start + match[0].length;
    const parsedKey = readEncodedUrlParamKey(text, keyStart, {
      disallowSlash: stopOnSlash || isSlashDelimToken(match[0]),
    });
    if (!parsedKey.ok) {
      delimRe.lastIndex = Math.max(keyStart, parsedKey.failPos);
      continue;
    }
    const nextCursor = applyUrlParamRedaction(text, parsedKey.decodedKey, parsedKey.prefixEnd, state, scanOpts);
    delimRe.lastIndex =
      nextCursor > parsedKey.prefixEnd
        ? nextCursor
        : scanLeadingUrlParamChain(text, parsedKey.prefixEnd, state, scanOpts);
  }
  state.out += text.slice(state.lastIdx);
  return state.out;
}

function redactUrlSegment(segment, opts = {}) {
  return redactMixedUrlParams(redactEmbeddedCredentials(segment), { stopOnEncodedSpace: false, ...opts });
}

function redactUrlInternal(rawUrl, depth = 0) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  if (depth > 3) return redactUrlSegment(rawUrl);
  const parsed = URL.parse(rawUrl.trim());
  if (!parsed) {
    return redactUrlSegment(rawUrl);
  }
  if (parsed.username) parsed.username = 'REDACTED';
  if (parsed.password) parsed.password = 'REDACTED';
  if (parsed.pathname && (parsed.pathname.includes('%') || parsed.pathname.includes('='))) {
    parsed.pathname = redactUrlSegment(parsed.pathname, { allowSlashDelim: true, stopOnSlash: true });
  }
  if (parsed.search) {
    const redactedSearch = redactUrlSegment(parsed.search);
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
        : redactUrlSegment(val, { allowLeadingParam: true });
      if (nextVal !== val) parsed.searchParams.set(key, nextVal);
    }
  }
  if (parsed.hash) {
    parsed.hash = redactUrlSegment(parsed.hash);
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

function isEnglishApostrophe(text, start) {
  if (start <= 0 || !isAsciiLetter(text.charCodeAt(start - 1))) return false;
  if (start + 1 < text.length && isAsciiLetter(text.charCodeAt(start + 1))) return true;
  return start >= 2 && isAsciiLetter(text.charCodeAt(start - 2));
}

function readLeadingQuote(text, start, { allowApostropheGuard = false } = {}) {
  let p = start;
  while (p < text.length && text.charCodeAt(p) === 92) p += 1;
  if (p >= text.length) return null;
  const ch = text[p];
  if (ch !== '"' && ch !== "'") return null;
  if (allowApostropheGuard && ch === "'" && p === start && isEnglishApostrophe(text, start)) {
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

function findQuotedValueEnd(text, valStart, openQuote, maxEnd = text.length) {
  const quoteChar = openQuote[openQuote.length - 1];
  const bsCount = openQuote.length - 1;
  const isJsonLayer = bsCount === 0 || isPowerOfTwoMinusOne(bsCount);
  const limit = Math.min(text.length, maxEnd);
  let i = valStart;
  while (i < limit) {
    const ch = text[i];
    if (ch === '\r' || ch === '\n') {
      return { valueEnd: i, matchedClose: '' };
    }
    if (ch === '\\') {
      let j = i;
      while (j < limit && text.charCodeAt(j) === 92) j += 1;
      if (j < limit && text[j] === quoteChar) {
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

function isPlausibleSecondaryAuthChallenge(text, schemeInfo, firstParamOk, firstEnd) {
  if (KNOWN_APIKEY_SCHEME_RE.test(schemeInfo.scheme) || firstParamOk) return true;
  if (NON_SECRET_PROSE_WORDS.has(schemeInfo.scheme.toLowerCase())) return false;
  const credWord = text.slice(schemeInfo.credStart, firstEnd);
  if (!credWord) return false;
  if (credWord[0] === '"' || credWord[0] === "'" || credWord[0] === '\\') return true;
  if (NON_SECRET_PROSE_WORDS.has(credWord.toLowerCase())) return false;
  return /[A-Z0-9_-]/.test(schemeInfo.scheme);
}

function scanNextAuthChallengeEnd(text, start, opts) {
  const schemeInfo = readAuthScheme(text, start, opts.depth || 0);
  if (!schemeInfo) return { end: -1, isParam: false };
  const firstParam = scanAuthParamEnd(text, schemeInfo.credStart, opts);
  const firstEnd = firstParam.ok
    ? firstParam.end
    : scanQuotedOrBareToken(text, schemeInfo.credStart, opts);
  if (firstEnd <= schemeInfo.credStart) return { end: -1, isParam: false };
  if (!isPlausibleSecondaryAuthChallenge(text, schemeInfo, firstParam.ok, firstEnd)) {
    return { end: -1, isParam: false };
  }
  return { end: firstEnd, isParam: firstParam.ok };
}

function scanAuthContinuationAfterComma(text, nextStart, opts) {
  const next = scanAuthParamEnd(text, nextStart, opts);
  if (next.ok) {
    return isNonAuthMetaContinuation(next.key) ? { end: -1, isParam: false } : { end: next.end, isParam: true };
  }
  return scanNextAuthChallengeEnd(text, nextStart, opts);
}

function resolveAuthContinuationStep(text, end, hasParamSyntax, opts) {
  const depth = opts.depth || 0;
  let sepIdx = skipHorizontalSpaces(text, end);
  let sepCh = text[sepIdx];
  if (sepCh === ';' && text[skipHorizontalSpaces(text, sepIdx + 1)] === ',') {
    sepIdx = skipHorizontalSpaces(text, sepIdx + 1);
    sepCh = ',';
  }
  if (sepCh === ',') {
    const nextStart = skipAuthParamSepSpaces(text, sepIdx + 1, { afterDelim: true, depth });
    return scanAuthContinuationAfterComma(text, nextStart, opts);
  }
  if (sepCh === ';') {
    const nextStart = skipAuthParamSepSpaces(text, sepIdx + 1, { afterDelim: true, depth });
    const next = scanAuthParamEnd(text, nextStart, opts);
    return next.ok && !isNonAuthMetaContinuation(next.key)
      ? { end: next.end, isParam: true }
      : { end: -1, isParam: false };
  }
  if (!hasParamSyntax) return { end: -1, isParam: false };
  const nextStart = skipAuthParamSepSpaces(text, end, { afterDelim: false, depth });
  if (nextStart <= end) return { end: -1, isParam: false };
  const next = scanAuthParamEnd(text, nextStart, opts);
  return next.ok && !isNonAuthMetaContinuation(next.key)
    ? { end: next.end, isParam: true }
    : { end: -1, isParam: false };
}

function scanAuthCredentialEnd(text, start, opts = {}) {
  const first = scanAuthParamEnd(text, start, opts);
  let hasParamSyntax = first.ok;
  let end = first.ok ? first.end : scanQuotedOrBareToken(text, start, opts);
  if (end <= start) return start;
  while (end < text.length) {
    const step = resolveAuthContinuationStep(text, end, hasParamSyntax, opts);
    if (step.end <= end) break;
    end = step.end;
    if (step.isParam) hasParamSyntax = true;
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

function readBracketSegment(text, start, maxEnd) {
  if (text.charCodeAt(start) !== 91) return -1;
  let p = start + 1;
  let depth = 1;
  const limit = Math.min(text.length, maxEnd);
  while (p < limit) {
    const c = text.charCodeAt(p);
    if (c === 10 || c === 13) return -1;
    if (c === 91) {
      depth += 1;
      if (depth > 32 || depth > limit - p) return -1;
    } else if (c === 93) {
      depth -= 1;
      if (depth === 0) return p + 1;
    }
    p += 1;
  }
  return -1;
}

function readBareKey(text, start) {
  const firstCode = text.charCodeAt(start);
  const maxKeyEnd = start + MAX_KEY_LENGTH;
  let p = start;
  if (firstCode === 91) {
    while (p < text.length && p < maxKeyEnd && text.charCodeAt(p) === 91) {
      const nextP = readBracketSegment(text, p, maxKeyEnd);
      if (nextP === -1) return null;
      p = nextP;
    }
    if (p === start) return null;
    const sepInfo = matchKvSeparator(text, p);
    return sepInfo ? { key: text.slice(start, p), ...sepInfo } : null;
  }
  if (!isBareKeyStartChar(firstCode)) return null;
  let seenBracket = false;
  while (p < text.length && p < maxKeyEnd) {
    const c = text.charCodeAt(p);
    if (c === 91) {
      const nextP = readBracketSegment(text, p, maxKeyEnd);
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
  text = redactMixedUrlParams(text, { stopOnEncodedSpace: false });
  text = text.replace(RAW_JWT_RE, 'REDACTED');
  text = text.replace(RAW_SECRET_PREFIX_RE, 'REDACTED');
  return text;
}

function resolveFoldedHeaderStart(text, valStart, depth) {
  const folded = skipAuthParamSepSpaces(text, valStart, { afterDelim: false, depth });
  return folded > valStart ? folded : valStart;
}

function resolveBareValueAfterKey(text, key, valStart, { depth, inQuoted }) {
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
  if (isCookieHeaderKey(key)) {
    const start = resolveFoldedHeaderStart(text, valStart, depth);
    const end = scanCookieLineEnd(text, start, depth);
    if (end > start) {
      return { replaceStart: start, replaceEnd: end, replacement: 'REDACTED', nextIdx: end };
    }
    return { nextIdx: start };
  }
  if (isAuthHeaderKey(key)) {
    const start = resolveFoldedHeaderStart(text, valStart, depth);
    const authScan = scanAuthValue(text, start, { inQuoted, depth });
    if (authScan) {
      return {
        replaceStart: start,
        replaceEnd: authScan.end,
        replacement: authScan.replacement,
        nextIdx: authScan.end,
      };
    }
    return { nextIdx: start };
  }
  if (isApiKeyHeaderKey(key)) {
    const start = resolveFoldedHeaderStart(text, valStart, depth);
    const apiScan = scanApiKeyValue(text, start, { inQuoted, depth });
    if (apiScan) {
      return {
        replaceStart: start,
        replaceEnd: apiScan.end,
        replacement: apiScan.replacement,
        nextIdx: apiScan.end,
      };
    }
    return { nextIdx: start };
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

function isValidCloseBoundaryChar(text, idx, depth) {
  if (idx >= text.length) return true;
  const ch = text[idx];
  if (/[\s,}\]):;&=.!?>|]/.test(ch)) return true;
  return ch === '\\' && matchEscapedWhitespace(text, idx, { depth }) > 0;
}

function looksLikeOpenedQuotedSegment(text, valueEnd, closeEnd, openQuote, depth) {
  const afterWs = skipHorizontalSpaces(text, closeEnd);
  if (afterWs >= text.length || readLeadingQuote(text, afterWs)) return false;
  const q2 = findQuotedValueEnd(text, closeEnd, openQuote, closeEnd + MAX_KEY_LENGTH);
  if (!q2.matchedClose) return false;
  const q2End = q2.valueEnd + q2.matchedClose.length;
  if (matchKvSeparator(text, q2End)) return true;
  return (
    valueEnd > 0 &&
    /[{[(=:,]/.test(text[valueEnd - 1]) &&
    isValidCloseBoundaryChar(text, q2End, depth)
  );
}

function isLikelyFalseCloseQuote(text, valueEnd, closeEnd, openQuote, depth) {
  if (closeEnd >= text.length) return false;
  if (!isValidCloseBoundaryChar(text, closeEnd, depth)) return true;
  const ch = text[closeEnd];
  if (ch === ' ' || ch === '\t' || (valueEnd > 0 && /[{[(,\s=:]/.test(text[valueEnd - 1]))) {
    return looksLikeOpenedQuotedSegment(text, valueEnd, closeEnd, openQuote, depth);
  }
  return false;
}

function mergeQuotedKeyAndValueAction(text, contentStart, valueEnd, nestedContent, valAction) {
  if (nestedContent === null) return valAction;
  if (valAction.replacement === undefined) {
    return {
      replaceStart: contentStart,
      replaceEnd: valueEnd,
      replacement: nestedContent,
      nextIdx: valAction.nextIdx,
    };
  }
  return {
    replaceStart: contentStart,
    replaceEnd: valAction.replaceEnd,
    replacement: `${nestedContent}${text.slice(valueEnd, valAction.replaceStart)}${valAction.replacement}`,
    nextIdx: valAction.nextIdx,
  };
}

function isFalseCloseBeforeKvSep(text, valueEnd, closeEnd, openQuote, depth) {
  if (closeEnd >= text.length || valueEnd <= 0) return false;
  const ch = text[closeEnd];
  if (ch !== ':' && ch !== '=') return false;
  if (!/[{[(,\s=:]/.test(text[valueEnd - 1])) return false;
  return looksLikeOpenedQuotedSegment(text, valueEnd, closeEnd, openQuote, depth);
}

function redactNestedQuotedContent(content, depth) {
  if (depth >= MAX_QUOTE_DEPTH || content.length === 0) return null;
  const nested = redactStructuredSegment(content, depth + 1);
  return nested === content ? null : nested;
}

function matchQuotedKeySeparator(text, content, closeEnd) {
  if (content.length < 1 || content.length > MAX_KEY_LENGTH) return null;
  if (content.includes('\n') || content.includes('\r')) return null;
  return matchKvSeparator(text, closeEnd);
}

function handleQuotedSegmentAt(text, pos, openQuote, { depth, inQuoted }) {
  const contentStart = pos + openQuote.length;
  const { valueEnd, matchedClose } = findQuotedValueEnd(text, contentStart, openQuote);
  if (!matchedClose) {
    return { nextIdx: contentStart };
  }
  const closeEnd = valueEnd + matchedClose.length;
  const content = text.slice(contentStart, valueEnd);
  if (isFalseCloseBeforeKvSep(text, valueEnd, closeEnd, openQuote, depth)) {
    return { nextIdx: contentStart };
  }
  const sepInfo = matchQuotedKeySeparator(text, content, closeEnd);
  if (sepInfo) {
    const nestedContent = redactNestedQuotedContent(content, depth);
    const valAction = resolveBareValueAfterKey(text, content, sepInfo.valStart, { depth, inQuoted });
    return mergeQuotedKeyAndValueAction(text, contentStart, valueEnd, nestedContent, valAction);
  }
  if (isLikelyFalseCloseQuote(text, valueEnd, closeEnd, openQuote, depth)) {
    return { nextIdx: contentStart };
  }
  const nested = redactNestedQuotedContent(content, depth);
  if (nested !== null) {
    return {
      replaceStart: contentStart,
      replaceEnd: valueEnd,
      replacement: nested,
      nextIdx: closeEnd,
    };
  }
  return { nextIdx: closeEnd };
}

function isBareBoundaryAt(text, pos, justAfterEscapedWs) {
  if (pos === 0 || justAfterEscapedWs) return true;
  return !isIdentBodyChar(text.charCodeAt(pos - 1));
}

function tryRedactUrlAuthorityAt(text, pos) {
  const scheme = matchUrlSchemeAt(text, pos);
  if (!scheme) return null;
  const { foundAt, foundAtLen, atToken } = scanAuthorityAt(text, scheme.schemeEnd, scheme.schemeEncDepth);
  if (foundAt > scheme.schemeEnd) {
    return {
      replaceStart: scheme.schemeEnd,
      replaceEnd: foundAt + foundAtLen,
      replacement: formatRedactedUserinfo(text.slice(scheme.schemeEnd, foundAt), atToken),
      nextIdx: foundAt + foundAtLen,
    };
  }
  return { nextIdx: scheme.schemeEnd };
}

function minValidPos(a, b) {
  if (a === -1) return b;
  if (b === -1) return a;
  return a < b ? a : b;
}

function canReachKvSepWithinKeyLimit(text, start, nextSepPos) {
  if (nextSepPos === -1) return false;
  if (nextSepPos <= start + MAX_KEY_LENGTH) return true;
  const boundaryCh = text[start + MAX_KEY_LENGTH];
  return boundaryCh === ' ' || boundaryCh === '\t';
}

function tryHandleBareBoundaryAt(text, pos, sepCursor, ctx) {
  const urlAction = tryRedactUrlAuthorityAt(text, pos);
  if (urlAction) return urlAction;

  const schemeValStart = matchBearerOrBasicPrefix(text, pos);
  if (schemeValStart !== -1 && matchEscapedWhitespace(text, schemeValStart, { depth: ctx.depth }) === 0) {
    const end = scanAuthCredentialEnd(text, schemeValStart, ctx);
    if (end > schemeValStart) {
      return { replaceStart: schemeValStart, replaceEnd: end, replacement: 'REDACTED', nextIdx: end };
    }
  }

  if (sepCursor.colon !== -1 && sepCursor.colon < pos) sepCursor.colon = text.indexOf(':', pos);
  if (sepCursor.eq !== -1 && sepCursor.eq < pos) sepCursor.eq = text.indexOf('=', pos);
  const nextSepPos = minValidPos(sepCursor.colon, sepCursor.eq);
  if (!canReachKvSepWithinKeyLimit(text, pos, nextSepPos)) return null;
  const keyInfo = readBareKey(text, pos);
  return keyInfo ? resolveBareValueAfterKey(text, keyInfo.key, keyInfo.valStart, ctx) : null;
}

function redactStructuredSegment(text, depth = 0) {
  const ctx = { depth, inQuoted: depth > 0 };
  const sepCursor = { colon: text.indexOf(':'), eq: text.indexOf('=') };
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
        applyAction(handleQuotedSegmentAt(text, i, text.slice(i, bsEnd + 1), ctx));
        continue;
      }
      i = bsEnd;
      justAfterEscapedWs = false;
      continue;
    }

    const openQuote = readLeadingQuote(text, i, { allowApostropheGuard: true });
    if (openQuote) {
      applyAction(handleQuotedSegmentAt(text, i, openQuote, ctx));
      continue;
    }

    if (isBareBoundaryAt(text, i, justAfterEscapedWs)) {
      const bareAction = tryHandleBareBoundaryAt(text, i, sepCursor, ctx);
      if (bareAction) {
        applyAction(bareAction);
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

function scanJsonExcerptQuotedEnd(raw, quoteStart) {
  const openQuote = readLeadingQuote(raw, quoteStart);
  if (!openQuote) return -1;
  if (openQuote.length === 1) {
    const q = openQuote;
    let p = quoteStart + 1;
    while (p < raw.length) {
      const ch = raw[p];
      if (ch === '\\') {
        p = Math.min(raw.length, p + 2);
        continue;
      }
      if (ch === q) return p + 1;
      p += 1;
    }
    return raw.length;
  }
  const { valueEnd, matchedClose } = findQuotedValueEnd(raw, quoteStart + openQuote.length, openQuote);
  return matchedClose ? valueEnd + matchedClose.length : raw.length;
}

function stripJsonQuotedExcerpts(raw) {
  const re = new RegExp(JSON_EXCERPT_PREFIX_RE.source, 'gi');
  let out = '';
  let lastIdx = 0;
  let match;
  while ((match = re.exec(raw)) !== null) {
    const valStart = match.index + match[0].length;
    if (valStart >= raw.length) break;
    const excerptEnd = scanJsonExcerptQuotedEnd(raw, valStart);
    if (excerptEnd === -1) continue;
    out += raw.slice(lastIdx, match.index);
    out += match[1];
    lastIdx = excerptEnd;
    re.lastIndex = excerptEnd;
  }
  out += raw.slice(lastIdx);
  return out;
}

function stripJsonSyntaxExcerpt(raw) {
  let text = stripJsonQuotedExcerpts(raw)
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
