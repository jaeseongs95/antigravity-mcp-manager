/**
 * Secret Redaction & Masking (`src/core/secret-redactor.mjs`).
 * Ensures env values, header values, and URL credentials never leak in redacted DTOs or logs.
 */

import { isPlainObject } from './model.mjs';

export const REDACTED_MASK = '••••••••';

const SENSITIVE_PARAM_NAME_RE = /token|key|secret|auth|pass|code|sig|assertion|jwt|credential/i;
const SENSITIVE_BODY_KEY_RE =
  /token|api_?key|api-key|secret|passwd|password|private_?key|code_verifier|client_assertion|credential|jwt/i;
const URL_KV_RE = /([?&#])([A-Za-z0-9._-]{1,128})=([^&#\s"'<>]+)/g;
const QUOTED_JSON_KV_RE = /("([A-Za-z0-9._-]{1,128})"\s*:\s*")([^"\r\n]+)(")/g;
const BARE_KV_RE = /(\b([A-Za-z0-9._-]{1,128})=)([^\s&"'<>},;]+)/g;
const URL_EMBEDDED_CREDS_RE = /(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi;

function redactUrlParams(text) {
  return text.replace(URL_KV_RE, (full, sep, key) =>
    SENSITIVE_PARAM_NAME_RE.test(key) ? `${sep}${key}=REDACTED` : full
  );
}

export function redactUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.username || parsed.password) {
      parsed.username = 'REDACTED';
      parsed.password = 'REDACTED';
    }
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_PARAM_NAME_RE.test(key)) {
        parsed.searchParams.set(key, 'REDACTED');
      }
    }
    if (parsed.hash) {
      parsed.hash = redactUrlParams(parsed.hash);
    }
    return parsed.href;
  } catch {
    return redactUrlParams(rawUrl).replace(URL_EMBEDDED_CREDS_RE, '$1REDACTED:REDACTED@');
  }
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

export function redactErrorMessage(message) {
  const step1 = String(message || '')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1REDACTED')
    .replace(/(Basic\s+)[A-Za-z0-9+/=]+/gi, '$1REDACTED');
  const step2 = redactUrlParams(step1)
    .replace(QUOTED_JSON_KV_RE, (full, prefix, key, _val, suffix) =>
      SENSITIVE_BODY_KEY_RE.test(key) ? `${prefix}REDACTED${suffix}` : full
    )
    .replace(BARE_KV_RE, (full, prefix, key) =>
      SENSITIVE_BODY_KEY_RE.test(key) ? `${prefix}REDACTED` : full
    );
  return step2.replace(URL_EMBEDDED_CREDS_RE, '$1REDACTED:REDACTED@');
}
