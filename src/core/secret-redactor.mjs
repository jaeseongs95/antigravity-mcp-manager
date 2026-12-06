/**
 * Secret Redaction & Masking (`src/core/secret-redactor.mjs`).
 * Ensures env values, header values, URL credentials, OAuth tokens, and JWTs
 * never leak in redacted DTOs, UI surfaces, or error diagnostics.
 */

import { isPlainObject } from './model.mjs';

export const REDACTED_MASK = '••••••••';

const SENSITIVE_PARAM_NAME_RE = /token|key|secret|auth|pass|code|sig|assertion|jwt|credential|cookie|session/i;
const SENSITIVE_BODY_KEY_RE =
  /token|api[ _+-]?key|secret|passwd|password|private[ _+-]?key|code[ _+-]?verifier|client[ _+-]?assertion|credential|jwt|authorization|cookie|session|^code$|auth[ _+-]?code|authorization[ _+-]?code|signature/i;
const SAFE_CODE_CONSTANT_RE = /^(?:ERR_[A-Z0-9_]{1,60}|\d{3})$/;
const KEY_BRACKET_SEG_SRC = '\\[[A-Za-z0-9._%+\\-\' "\\\\]{0,64}\\]';
const QUOTED_KEY_BODY_SRC = `(?:[A-Za-z0-9._%+-]| (?=[A-Za-z0-9._%+-])|${KEY_BRACKET_SEG_SRC}){1,128}`;
const BARE_KEY_BODY_SRC = `[A-Za-z0-9_%+-](?:[A-Za-z0-9._%+-]|${KEY_BRACKET_SEG_SRC}){0,127}`;
const ESC_QUOTE_SRC = '(?:\\\\{7}|\\\\{0,3})["\']';
const KV_SEP_SRC = '\\s*(?:=|:(?!\\/\\/))\\s*';
const BARE_KEY_BOUNDARY_SRC = '(?:^|(?<=[\\s,;({[&?#\'"]))';
const BARE_KV_PREFIX_SOURCE = `(?:(${ESC_QUOTE_SRC})(${QUOTED_KEY_BODY_SRC})\\1|${BARE_KEY_BOUNDARY_SRC}(${BARE_KEY_BODY_SRC}))${KV_SEP_SRC}`;
const QUOTED_KV_PREFIX_SOURCE = `(?:(${ESC_QUOTE_SRC})(${QUOTED_KEY_BODY_SRC})\\1${KV_SEP_SRC}|${BARE_KEY_BOUNDARY_SRC}(${BARE_KEY_BODY_SRC})${KV_SEP_SRC})(${ESC_QUOTE_SRC})`;
const ANY_SCHEME_RE =
  /[a-z][a-z0-9+.-]{0,24}(?::\/\/|%(?:25){0,4}3a%(?:25){0,4}2f%(?:25){0,4}2f)/gi;
const ENCODED_SCHEME_TEST_RE = /[a-z][a-z0-9+.-]{0,24}%(?:25){0,4}3a%(?:25){0,4}2f%(?:25){0,4}2f/i;
const ENCODED_COLON_RE = /%(?:25){0,4}3a/i;
const RAW_JWT_RE = /\bey[IJ][A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g;
const RAW_SECRET_PREFIX_RE =
  /\b(?:sk_(?:live|test)_[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g;
const COOKIE_HEADER_RE = /\b((?:set-)?cookie\s*:\s*)([^\r\n]+)/gi;
const BEARER_BASIC_PREFIX_SOURCE = '\\b((?:Bearer|Basic)[ \\t]+)';
const APIKEY_HEADER_RE = /\b((?:x-api-key|api-key|x-auth-token|x-access-token|x-session-token|x-secret-key)\s*:\s*)([^\s\r\n"',;<>]+)/gi;
const URL_PARAM_DELIM_SOURCE = '[?&#;]|%(?:25){0,4}(?:3[fFbB]|26|23)';
const HEX_PAIR_RE = /^[0-9A-F]{2}$/;
const JSON_QUOTED_EXCERPT_RE =
  /\b(Unexpected token|Unrecognized token|Unexpected identifier|Unexpected keyword|Unexpected string|Unexpected number|Unexpected character)\s+(?:'[^']*'|"[^"]*"|'[^']*|"[^"]*)/gi;
const JSON_BARE_IN_JSON_RE =
  /\b(Unexpected token|Unrecognized token|Unexpected identifier|Unexpected keyword)\s+\S+\s+in JSON/gi;
const JSON_TRAILING_BARE_TOKEN_RE =
  /\b(Unrecognized token|Unexpected identifier|Unexpected keyword)\s+\S+/gi;

function isBracketInnerKeyCode(code) {
  return code === 32 || code === 34 || code === 39;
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
    const c = seg.charCodeAt(i);
    if (c < 48 || c > 57) return false;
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
  return stripSegmentQuotes(key.slice(0, end)) || key;
}

function isAuthHeaderKey(key) {
  const seg = extractLastBracketSegment(decodeKeyForSensitivity(key)).toLowerCase();
  return seg === 'authorization' || seg === 'proxy-authorization';
}

function isPotentiallySensitiveKey(key, { isUrlParam = false } = {}) {
  const re = isUrlParam ? SENSITIVE_PARAM_NAME_RE : SENSITIVE_BODY_KEY_RE;
  const decodedKey = decodeKeyForSensitivity(key);
  if (re.test(decodedKey)) return true;
  const lastSeg = extractLastBracketSegment(decodedKey);
  return lastSeg !== decodedKey && re.test(lastSeg);
}

function isSensitiveKeyValue(key, value, { isUrlParam = false } = {}) {
  const re = isUrlParam ? SENSITIVE_PARAM_NAME_RE : SENSITIVE_BODY_KEY_RE;
  const decodedKey = decodeKeyForSensitivity(key);
  const lastSeg = extractLastBracketSegment(decodedKey);
  const matchedFull = re.test(decodedKey);
  const matchedSeg = lastSeg !== decodedKey && re.test(lastSeg);
  if (!matchedFull && !matchedSeg) return false;
  const isBareCodeKey =
    decodedKey.toLowerCase() === 'code' || (!matchedFull && lastSeg.toLowerCase() === 'code');
  if (!isUrlParam && isBareCodeKey && SAFE_CODE_CONSTANT_RE.test(String(value || '').trim())) {
    return false;
  }
  return true;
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
  return { hex, length: p + 2 - idx, prefix: text.slice(idx, p) };
}

const AUTHORITY_STOP_HEX = new Set(['2F', '3F', '23', '20', '22', '27', '0A', '0D']);

function redactEmbeddedCredentials(text) {
  let out = '';
  let lastIdx = 0;
  ANY_SCHEME_RE.lastIndex = 0;
  let match;
  while ((match = ANY_SCHEME_RE.exec(text)) !== null) {
    const schemeEnd = match.index + match[0].length;
    if (schemeEnd < lastIdx) continue;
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
      if (
        ch === '/' ||
        ch === '?' ||
        ch === '#' ||
        ch === '"' ||
        ch === "'" ||
        ch === '\\' ||
        ch === '<' ||
        ch === '>' ||
        /\s/.test(ch)
      ) {
        break;
      }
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
          if (AUTHORITY_STOP_HEX.has(tok.hex)) {
            break;
          }
          i += tok.length;
          continue;
        }
      }
      i += 1;
    }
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
      ANY_SCHEME_RE.lastIndex = lastIdx;
    } else {
      ANY_SCHEME_RE.lastIndex = Math.max(schemeEnd, i);
    }
  }
  out += text.slice(lastIdx);
  return out;
}

const URL_ENCODED_STOP_HEX = new Set(['3F', '26', '23', '3B', '22', '27', '0A', '0D']);

function isPercentEncodedDelimiter(text, idx, { stopOnEncodedSpace = true } = {}) {
  const tok = readPercentEncodedByte(text, idx);
  if (!tok) return false;
  if (tok.hex === '20') return stopOnEncodedSpace;
  return URL_ENCODED_STOP_HEX.has(tok.hex);
}

function isSafeParamKeyCode(code) {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 43 ||
    code === 45 ||
    code === 46 ||
    code === 91 ||
    code === 93 ||
    code === 95
  );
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
      const allowed = isSafeParamKeyCode(byteVal) || (bracketDepth > 0 && isBracketInnerKeyCode(byteVal));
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

function redactMixedUrlParams(text, { stopOnEncodedSpace = true } = {}) {
  let out = '';
  let lastIdx = 0;
  const delimRe = new RegExp(URL_PARAM_DELIM_SOURCE, 'g');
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
    const { decodedKey, prefixEnd } = parsedKey;
    let end = prefixEnd;
    while (end < text.length) {
      const ch = text[end];
      if (isUrlValueTerminatorChar(ch)) break;
      if (ch === '%' && isPercentEncodedDelimiter(text, end, { stopOnEncodedSpace })) {
        break;
      }
      end += 1;
    }
    const rawVal = text.slice(prefixEnd, end);
    if (isSensitiveKeyValue(decodedKey, rawVal, { isUrlParam: true })) {
      out += text.slice(lastIdx, prefixEnd);
      out += 'REDACTED';
      lastIdx = end;
    }
    delimRe.lastIndex = end;
  }
  out += text.slice(lastIdx);
  return out;
}

function readLeadingQuote(text, start) {
  let p = start;
  while (p < text.length && p - start < 7 && text.charCodeAt(p) === 92) p += 1;
  if (p >= text.length) return null;
  const ch = text[p];
  if (ch !== '"' && ch !== "'") return null;
  const bsCount = p - start;
  return bsCount <= 3 || bsCount === 7 ? text.slice(start, p + 1) : null;
}

function findQuotedValueEnd(text, valStart, openQuote) {
  const quoteChar = openQuote[openQuote.length - 1];
  const bsCount = openQuote.length - 1;
  const mod = (bsCount + 1) * 2;
  let i = valStart;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\r' || ch === '\n') {
      return { valueEnd: i, matchedClose: '' };
    }
    if (ch === '\\') {
      let j = i;
      while (j < text.length && text[j] === '\\') j += 1;
      const bsRun = j - i;
      if (j < text.length && text[j] === quoteChar) {
        const isEscapedQuote = bsCount === 2 ? bsRun > 2 : bsRun % mod === mod - 1;
        if (isEscapedQuote) {
          i = j + 1;
          continue;
        }
        const closeWithOpenQuote =
          bsCount === 2 ? bsRun === 2 : bsCount > 0 && bsRun % mod === bsCount;
        if (closeWithOpenQuote) {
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

function resolveRedactedQuotedValue(key, rawVal, depth) {
  if (isSensitiveKeyValue(key, rawVal, { isUrlParam: false })) {
    if (!isAuthHeaderKey(key)) return 'REDACTED';
    const schemeInfo = readAuthScheme(rawVal, 0);
    return schemeInfo ? `${schemeInfo.scheme} REDACTED` : 'REDACTED';
  }
  if (depth < 4 && (rawVal.includes('"') || rawVal.includes("'"))) {
    const nested = redactQuotedKeyValues(rawVal, depth + 1);
    return nested !== rawVal ? nested : null;
  }
  return null;
}

function redactQuotedKeyValues(text, depth = 0) {
  let out = '';
  let lastIdx = 0;
  const prefixRe = new RegExp(QUOTED_KV_PREFIX_SOURCE, 'g');
  let match;
  while ((match = prefixRe.exec(text)) !== null) {
    const start = match.index;
    if (start < lastIdx) continue;
    const key = match[2] || match[3];
    const valStart = start + match[0].length;
    const { valueEnd, matchedClose } = findQuotedValueEnd(text, valStart, match[4]);
    const endIdx = valueEnd + matchedClose.length;
    const replacement = resolveRedactedQuotedValue(key, text.slice(valStart, valueEnd), depth);
    if (replacement !== null) {
      out += `${text.slice(lastIdx, valStart)}${replacement}${matchedClose}`;
      lastIdx = endIdx;
    }
    prefixRe.lastIndex = endIdx;
  }
  out += text.slice(lastIdx);
  return out;
}

function redactUrlInternal(rawUrl, depth = 0) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  if (depth > 3) return redactEmbeddedCredentials(redactMixedUrlParams(rawUrl, { stopOnEncodedSpace: false }));
  try {
    const parsed = new URL(rawUrl.trim());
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
          : redactEmbeddedCredentials(redactMixedUrlParams(val, { stopOnEncodedSpace: false }));
        if (nextVal !== val) parsed.searchParams.set(key, nextVal);
      }
    }
    if (parsed.hash) {
      parsed.hash = redactEmbeddedCredentials(redactMixedUrlParams(parsed.hash, { stopOnEncodedSpace: false }));
    }
    return parsed.href;
  } catch {
    return redactEmbeddedCredentials(redactMixedUrlParams(rawUrl, { stopOnEncodedSpace: false }));
  }
}

export function redactUrl(rawUrl) {
  return redactUrlInternal(rawUrl, 0);
}

export function maskSecretMap(mapObj) {
  if (!isPlainObject(mapObj)) return {};
  const masked = {};
  for (const [k, v] of Object.entries(mapObj)) {
    masked[k] = typeof v === 'string' && v.length > 0 ? REDACTED_MASK : '';
  }
  return masked;
}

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

function isAsciiLetter(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAuthParamKeyChar(code) {
  return (
    isAsciiLetter(code) ||
    (code >= 48 && code <= 57) ||
    code === 45 ||
    code === 46 ||
    code === 95
  );
}

function isAuthSchemeChar(code) {
  return isAuthParamKeyChar(code) || code === 43;
}

function skipHorizontalSpaces(text, pos) {
  let p = pos;
  while (p < text.length && (text[p] === ' ' || text[p] === '\t')) p += 1;
  return p;
}

function readAuthScheme(text, cursor) {
  if (cursor >= text.length || !isAsciiLetter(text.charCodeAt(cursor))) return null;
  let p = cursor + 1;
  while (p < text.length && p - cursor < 128 && isAuthSchemeChar(text.charCodeAt(p))) p += 1;
  if (p - cursor < 2 || p >= text.length || (text[p] !== ' ' && text[p] !== '\t')) {
    return null;
  }
  const credStart = skipHorizontalSpaces(text, p);
  if (credStart >= text.length || text.charCodeAt(credStart) === 0 || /[\r\n=,;}&\]]/.test(text[credStart])) {
    return null;
  }
  return { scheme: text.slice(cursor, p), credStart };
}

function redactSchemeTokens(text) {
  let out = '';
  let lastIdx = 0;
  const prefixRe = new RegExp(BEARER_BASIC_PREFIX_SOURCE, 'gi');
  let match;
  while ((match = prefixRe.exec(text)) !== null) {
    const start = match.index;
    if (start < lastIdx) continue;
    const valStart = start + match[0].length;
    const end = valStart < text.length ? scanQuotedOrBareToken(text, valStart) : valStart;
    if (end > valStart) {
      out += `${text.slice(lastIdx, valStart)}REDACTED`;
      lastIdx = end;
      prefixRe.lastIndex = end;
    }
  }
  out += text.slice(lastIdx);
  return out;
}

function scanQuotedOrBareToken(text, start) {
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
      let j = end;
      while (j < text.length && text[j] === '\\') j += 1;
      if (j < text.length && (text[j] === '"' || text[j] === "'")) break;
      end = j;
      continue;
    }
    end += 1;
  }
  return end;
}

function scanAuthParamEnd(text, start) {
  let p = start;
  while (p < text.length && isAuthParamKeyChar(text.charCodeAt(p))) p += 1;
  if (p === start) return -1;
  const eqIdx = skipHorizontalSpaces(text, p);
  if (eqIdx >= text.length || text[eqIdx] !== '=') return -1;
  const valStart = skipHorizontalSpaces(text, eqIdx + 1);
  const valEnd = valStart < text.length ? scanQuotedOrBareToken(text, valStart) : valStart;
  if (valEnd > valStart) return valEnd;
  if (valStart < text.length && text[skipHorizontalSpaces(text, valStart)] === ',') {
    return valStart;
  }
  return -1;
}

function scanAuthCredentialEnd(text, start) {
  let end = scanAuthParamEnd(text, start);
  if (end === -1) return scanQuotedOrBareToken(text, start);
  while (end < text.length) {
    const commaIdx = skipHorizontalSpaces(text, end);
    if (text[commaIdx] !== ',') break;
    const nextStart = skipHorizontalSpaces(text, commaIdx + 1);
    const nextEnd = scanAuthParamEnd(text, nextStart);
    if (nextEnd === -1) break;
    end = nextEnd;
  }
  return end;
}

function scanAuthValue(text, cursor) {
  const schemeInfo = readAuthScheme(text, cursor);
  if (schemeInfo) {
    const credEnd = scanAuthCredentialEnd(text, schemeInfo.credStart);
    if (credEnd > schemeInfo.credStart) {
      return { end: credEnd, replacement: `${schemeInfo.scheme} REDACTED` };
    }
    return null;
  }
  const tokenEnd = scanAuthCredentialEnd(text, cursor);
  if (tokenEnd > cursor) {
    return { end: tokenEnd, replacement: 'REDACTED' };
  }
  return null;
}

function scanBareKvValue(text, start) {
  if (readLeadingQuote(text, start)) return start;
  let end = start;
  while (end < text.length) {
    const ch = text[end];
    if (/[\s&"'<>},;]/.test(ch)) break;
    if (ch === '\\') {
      let j = end;
      while (j < text.length && text[j] === '\\') j += 1;
      if (j < text.length && (text[j] === '"' || text[j] === "'")) break;
      end = j;
      continue;
    }
    end += 1;
  }
  return end;
}

function getAlreadyRedactedAuthEnd(text, valStart) {
  if (readLeadingQuote(text, valStart)) return -1;
  const authScan = scanAuthValue(text, valStart);
  if (!authScan || text.slice(valStart, authScan.end) !== authScan.replacement) return -1;
  return authScan.end;
}

function redactBareKeyValues(text) {
  let out = '';
  let lastIdx = 0;
  const prefixRe = new RegExp(BARE_KV_PREFIX_SOURCE, 'g');
  let match;
  while ((match = prefixRe.exec(text)) !== null) {
    const start = match.index;
    if (start < lastIdx) continue;
    const key = match[2] || match[3];
    const valStart = start + match[0].length;
    if (isAuthHeaderKey(key)) {
      const skippedEnd = getAlreadyRedactedAuthEnd(text, valStart);
      if (skippedEnd !== -1) {
        prefixRe.lastIndex = skippedEnd;
        continue;
      }
    }
    if (!isPotentiallySensitiveKey(key, { isUrlParam: false })) {
      prefixRe.lastIndex = valStart;
      continue;
    }
    const valEnd = scanBareKvValue(text, valStart);
    if (valEnd > valStart && isSensitiveKeyValue(key, text.slice(valStart, valEnd), { isUrlParam: false })) {
      out += `${text.slice(lastIdx, valStart)}REDACTED`;
      lastIdx = valEnd;
      prefixRe.lastIndex = valEnd;
    } else {
      prefixRe.lastIndex = valStart;
    }
  }
  out += text.slice(lastIdx);
  return out;
}

function redactAuthHeaders(text) {
  let out = '';
  let lastIdx = 0;
  const prefixRe = new RegExp(BARE_KV_PREFIX_SOURCE, 'g');
  let match;
  while ((match = prefixRe.exec(text)) !== null) {
    const start = match.index;
    if (start < lastIdx) continue;
    const key = match[2] || match[3];
    const cursor = start + match[0].length;
    if (!isAuthHeaderKey(key) || readLeadingQuote(text, cursor)) {
      prefixRe.lastIndex = cursor;
      continue;
    }
    const authScan = scanAuthValue(text, cursor);
    if (authScan) {
      out += `${text.slice(lastIdx, cursor)}${authScan.replacement}`;
      lastIdx = authScan.end;
      prefixRe.lastIndex = authScan.end;
    } else {
      prefixRe.lastIndex = cursor;
    }
  }
  out += text.slice(lastIdx);
  return out;
}

export function redactErrorMessage(message) {
  let text = redactSchemeTokens(String(message || ''));
  text = redactQuotedKeyValues(text);
  text = text.replace(COOKIE_HEADER_RE, '$1REDACTED');
  text = redactAuthHeaders(text);
  text = text.replace(APIKEY_HEADER_RE, '$1REDACTED');
  text = redactMixedUrlParams(text);
  text = redactBareKeyValues(text);
  text = redactEmbeddedCredentials(text);
  text = text.replace(RAW_JWT_RE, 'REDACTED');
  text = text.replace(RAW_SECRET_PREFIX_RE, 'REDACTED');
  return text;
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
 */
export function sanitizeJsonParseErrorMessage(err) {
  const raw = String(err?.message || err || 'Invalid JSON');
  const withoutExcerpt = stripJsonSyntaxExcerpt(raw);
  return redactErrorMessage(withoutExcerpt).trim() || 'Invalid JSON';
}
