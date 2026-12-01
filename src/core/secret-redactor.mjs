/**
 * Secret Redaction & Masking (`src/core/secret-redactor.mjs`).
 * Ensures env values, header values, URL credentials, OAuth tokens, and JWTs
 * never leak in redacted DTOs, UI surfaces, or error diagnostics.
 */

import { isPlainObject } from './model.mjs';

export const REDACTED_MASK = '••••••••';

const SENSITIVE_PARAM_NAME_RE = /token|key|secret|auth|pass|code|sig|assertion|jwt|credential|cookie|session/i;
const SENSITIVE_BODY_KEY_RE =
  /token|api_?key|api-key|secret|passwd|password|private_?key|code_verifier|client_assertion|credential|jwt|authorization|cookie|session|^code$|auth_?code|authorization_code|signature/i;
const SAFE_CODE_CONSTANT_RE = /^(?:ERR_[A-Z0-9_]{1,60}|\d{3})$/;
const URL_KV_RE = /([?&#])([A-Za-z0-9._-]{1,128})=([^&#\s"'<>]+)/g;
const BARE_KV_RE = /(\b([A-Za-z0-9._-]{1,128})\s*(?:=|:(?!\/\/))\s*)([^\s&"'<>},;]+)/g;
const URL_EMBEDDED_CREDS_RE = /([a-z][a-z0-9+.-]{0,24}:\/\/)([^@/\s?#]{1,512})@/gi;
const ENCODED_SCHEME_RE = /[a-z][a-z0-9+.-]{0,24}%(?:25){0,4}3a%(?:25){0,4}2f%(?:25){0,4}2f/gi;
const RAW_JWT_RE = /\bey[IJ][A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g;
const RAW_SECRET_PREFIX_RE =
  /\b(?:sk_(?:live|test)_[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g;
const COOKIE_HEADER_RE = /\b((?:set-)?cookie\s*:\s*)([^\r\n]+)/gi;
const AUTH_HEADER_RE = /\b((?:proxy-)?authorization\s*:\s*)(?:([A-Za-z0-9_-]{2,20})\s+)?([^\s\r\n"',;<>]+)/gi;
const APIKEY_HEADER_RE = /\b((?:x-api-key|api-key|x-auth-token|x-access-token|x-session-token|x-secret-key)\s*:\s*)([^\s\r\n"',;<>]+)/gi;
const PCT_PARAM_START_RE = /%(?:25){0,4}(?:3[fF]|26|23)([A-Za-z0-9._-]{1,128})%(?:25){0,4}3[dD]/g;
const QUOTED_KV_PREFIX_RE =
  /(?:(\\{0,2}")([A-Za-z0-9._-]{1,128})\1\s*:\s*|\b([A-Za-z0-9._-]{1,128})\s*(?:=|:(?!\/\/))\s*)(\\{0,2}["'])/g;

function isSensitiveKeyValue(key, value, { isUrlParam = false } = {}) {
  const re = isUrlParam ? SENSITIVE_PARAM_NAME_RE : SENSITIVE_BODY_KEY_RE;
  if (!re.test(key)) return false;
  if (!isUrlParam && key.toLowerCase() === 'code' && SAFE_CODE_CONSTANT_RE.test(String(value || '').trim())) {
    return false;
  }
  return true;
}

function redactEncodedEmbeddedCredentials(text) {
  let out = '';
  let lastIdx = 0;
  ENCODED_SCHEME_RE.lastIndex = 0;
  let match;
  while ((match = ENCODED_SCHEME_RE.exec(text)) !== null) {
    const schemeEnd = match.index + match[0].length;
    let i = schemeEnd;
    let foundAt = -1;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '/' || ch === '?' || ch === '#' || ch === '@' || ch === '"' || ch === "'" || /\s/.test(ch)) {
        break;
      }
      if (ch === '%' && i + 2 < text.length) {
        const hex = text.slice(i + 1, i + 3).toUpperCase();
        if (hex === '40') {
          foundAt = i;
          break;
        }
        if (hex === '2F' || hex === '3F' || hex === '23' || hex === '20') {
          break;
        }
        i += 3;
        continue;
      }
      i += 1;
    }
    if (foundAt > schemeEnd) {
      const userinfo = text.slice(schemeEnd, foundAt);
      out += text.slice(lastIdx, schemeEnd);
      out += /%3a/i.test(userinfo) ? 'REDACTED%3AREDACTED%40' : 'REDACTED%40';
      lastIdx = foundAt + 3;
      ENCODED_SCHEME_RE.lastIndex = lastIdx;
    }
  }
  out += text.slice(lastIdx);
  return out;
}

function redactEmbeddedCredentials(text) {
  const rawDone = text.replace(URL_EMBEDDED_CREDS_RE, (_full, scheme, userinfo) =>
    userinfo.includes(':') ? `${scheme}REDACTED:REDACTED@` : `${scheme}REDACTED@`
  );
  return redactEncodedEmbeddedCredentials(rawDone);
}

function isPercentEncodedDelimiter(text, idx) {
  if (text[idx] !== '%') return false;
  let p = idx + 1;
  while (p + 1 < text.length && text[p] === '2' && text[p + 1] === '5') {
    p += 2;
  }
  if (p + 1 >= text.length) return false;
  const hex = text.slice(p, p + 2).toUpperCase();
  return hex === '26' || hex === '23' || hex === '20' || hex === '22' || hex === '27' || hex === '0A' || hex === '0D';
}

function redactPercentEncodedParams(text) {
  let out = '';
  let lastIdx = 0;
  PCT_PARAM_START_RE.lastIndex = 0;
  let match;
  while ((match = PCT_PARAM_START_RE.exec(text)) !== null) {
    const start = match.index;
    const prefixEnd = start + match[0].length;
    const key = match[1];
    let end = prefixEnd;
    while (end < text.length) {
      const ch = text[end];
      if (ch === '&' || ch === '#' || ch === '"' || ch === "'" || ch === '<' || ch === '>' || /\s/.test(ch)) {
        break;
      }
      if (ch === '%' && isPercentEncodedDelimiter(text, end)) {
        break;
      }
      end += 1;
    }
    const rawVal = text.slice(prefixEnd, end);
    out += text.slice(lastIdx, prefixEnd);
    out += isSensitiveKeyValue(key, rawVal, { isUrlParam: true }) ? 'REDACTED' : rawVal;
    lastIdx = end;
    PCT_PARAM_START_RE.lastIndex = end;
  }
  out += text.slice(lastIdx);
  return out;
}

function redactQuotedKeyValues(text) {
  let out = '';
  let lastIdx = 0;
  QUOTED_KV_PREFIX_RE.lastIndex = 0;
  let match;
  while ((match = QUOTED_KV_PREFIX_RE.exec(text)) !== null) {
    const start = match.index;
    if (start < lastIdx) continue;
    const key = match[2] || match[3];
    const openQuote = match[4];
    const quoteChar = openQuote[openQuote.length - 1];
    const valStart = start + match[0].length;
    let i = valStart;
    let matchedClose = '';
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\r' || ch === '\n') {
        break;
      }
      if (openQuote.length > 1 && text.startsWith(openQuote, i)) {
        matchedClose = openQuote;
        break;
      }
      if (openQuote.length === 1) {
        if (ch === '\\' && i + 1 < text.length) {
          i += 2;
          continue;
        }
        if (ch === quoteChar) {
          matchedClose = quoteChar;
          break;
        }
      } else if (ch === quoteChar) {
        matchedClose = quoteChar;
        break;
      }
      i += 1;
    }
    const rawVal = text.slice(valStart, i);
    const endIdx = matchedClose ? i + matchedClose.length : i;
    if (isSensitiveKeyValue(key, rawVal, { isUrlParam: false })) {
      out += text.slice(lastIdx, valStart);
      out += 'REDACTED';
      if (matchedClose) out += matchedClose;
      lastIdx = endIdx;
      QUOTED_KV_PREFIX_RE.lastIndex = endIdx;
    } else if (rawVal.includes('://') || rawVal.includes('%3') || rawVal.includes('%25') || rawVal.includes('=')) {
      const nestedRedacted = redactUrlParams(redactPercentEncodedParams(redactEmbeddedCredentials(rawVal)));
      out += text.slice(lastIdx, valStart);
      out += nestedRedacted;
      if (matchedClose) out += matchedClose;
      lastIdx = endIdx;
      QUOTED_KV_PREFIX_RE.lastIndex = endIdx;
    }
  }
  out += text.slice(lastIdx);
  return out;
}

function redactUrlParams(text) {
  return text.replace(URL_KV_RE, (full, sep, key, val) => {
    if (isSensitiveKeyValue(key, val, { isUrlParam: true })) {
      return `${sep}${key}=REDACTED`;
    }
    return full;
  });
}

function redactUrlInternal(rawUrl, depth = 0) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  if (depth > 3) return redactEmbeddedCredentials(redactUrlParams(redactPercentEncodedParams(rawUrl)));
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.username) parsed.username = 'REDACTED';
    if (parsed.password) parsed.password = 'REDACTED';
    if (parsed.pathname && /%(?:25)*(?:23|3[fF]|26)/i.test(parsed.pathname)) {
      parsed.pathname = redactPercentEncodedParams(parsed.pathname);
    }
    for (const [key, val] of [...parsed.searchParams.entries()]) {
      if (isSensitiveKeyValue(key, val, { isUrlParam: true })) {
        parsed.searchParams.set(key, 'REDACTED');
      } else if (val && (/^[a-z][a-z0-9+.-]*:\/\//i.test(val) || /%(?:25)*3[dD]|=/.test(val))) {
        const nextVal = /^[a-z][a-z0-9+.-]*:\/\//i.test(val)
          ? redactUrlInternal(val, depth + 1)
          : redactEmbeddedCredentials(redactUrlParams(redactPercentEncodedParams(val)));
        parsed.searchParams.set(key, nextVal);
      }
    }
    if (parsed.hash) {
      parsed.hash = redactEmbeddedCredentials(redactUrlParams(redactPercentEncodedParams(parsed.hash)));
    }
    return parsed.href;
  } catch {
    return redactEmbeddedCredentials(redactUrlParams(redactPercentEncodedParams(rawUrl)));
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

function redactBareKeyValues(text) {
  let out = '';
  let lastIdx = 0;
  BARE_KV_RE.lastIndex = 0;
  let match;
  while ((match = BARE_KV_RE.exec(text)) !== null) {
    const start = match.index;
    const prefix = match[1];
    const key = match[2];
    const rawVal = match[3];
    let valEnd = rawVal.length;
    while (valEnd > 0 && rawVal.charCodeAt(valEnd - 1) === 44) valEnd -= 1;
    const cleanVal = rawVal.slice(0, valEnd);
    const trailingCommas = rawVal.slice(valEnd);
    if (isSensitiveKeyValue(key, cleanVal, { isUrlParam: false })) {
      out += text.slice(lastIdx, start + prefix.length);
      out += `REDACTED${trailingCommas}`;
      lastIdx = start + match[0].length;
      BARE_KV_RE.lastIndex = lastIdx;
    } else {
      // Do not swallow a following `sensitive_key: secret` inside a non-sensitive label like `log: access_token: ...`
      BARE_KV_RE.lastIndex = start + prefix.length;
    }
  }
  out += text.slice(lastIdx);
  return out;
}

export function redactErrorMessage(message) {
  let text = String(message || '')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1REDACTED')
    .replace(/(Basic\s+)[A-Za-z0-9+/=]+/gi, '$1REDACTED');
  text = redactQuotedKeyValues(text);
  text = text
    .replace(COOKIE_HEADER_RE, '$1REDACTED')
    .replace(AUTH_HEADER_RE, (_full, headerPrefix, scheme) =>
      scheme ? `${headerPrefix}${scheme} REDACTED` : `${headerPrefix}REDACTED`
    )
    .replace(APIKEY_HEADER_RE, '$1REDACTED');
  text = redactPercentEncodedParams(text);
  text = redactUrlParams(text);
  text = redactBareKeyValues(text);
  text = redactEmbeddedCredentials(text);
  text = text.replace(RAW_JWT_RE, 'REDACTED');
  text = text.replace(RAW_SECRET_PREFIX_RE, 'REDACTED');
  return text;
}

/**
 * Strips raw document excerpts from V8 `JSON.parse` `SyntaxError` messages
 * (e.g. `Unexpected token 's', "...secret..." is not valid JSON`) and redacts
 * any remaining sensitive fragments so malformed JSON never leaks secrets.
 */
export function sanitizeJsonParseErrorMessage(err) {
  const raw = String(err?.message || err || 'Invalid JSON');
  const withoutExcerpt = raw
    .replace(/,\s*"[\s\S]*"(?=\s+is not valid JSON)/gi, '')
    .replace(/\bUnexpected token\s+['"][^'"]{0,32}['"]/gi, 'Unexpected token')
    .replace(/\bUnexpected token\s+\S+\s+in JSON/gi, 'Unexpected token in JSON');
  return redactErrorMessage(withoutExcerpt).trim() || 'Invalid JSON';
}
