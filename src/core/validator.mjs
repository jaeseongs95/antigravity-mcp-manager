/**
 * Non-Executing Static Validator for MCP Server Names & Specs (`src/core/validator.mjs`).
 * Enforces Stdio & Streamable HTTP invariants, blocks prototype pollution,
 * rejects dangerous env overrides, and blocks plaintext HTTP credentials on non-loopback hosts.
 */

import {
  CAUTION_ENV_KEYS,
  DANGEROUS_ENV_KEYS,
  FORBIDDEN_OBJECT_KEYS,
  TRANSPORT_KINDS,
  isPlainObject,
} from './model.mjs';
import { isSensitiveKeyName } from './secret-redactor.mjs';

const _WeakSetProtoHas = WeakSet.prototype.has;
const _WeakSetProtoAdd = WeakSet.prototype.add;
const _ReflectApply = Reflect.apply;
const MAX_SPEC_NESTING_DEPTH = 64;

function findNestedForbiddenOrExcessDepth(root, maxDepth = MAX_SPEC_NESTING_DEPTH) {
  if (!root || typeof root !== 'object') return [];
  const errors = [];
  const stack = [{ node: root, depth: 0 }];
  const seen = new WeakSet();
  while (stack.length > 0) {
    const { node, depth } = stack.pop();
    if (depth > maxDepth) {
      errors.push(`Server spec exceeds maximum nesting depth (${maxDepth}).`);
      break;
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
    const entries = Object.entries(node);
    for (let i = 0; i < entries.length; i += 1) {
      const [key, value] = entries[i];
      if (FORBIDDEN_OBJECT_KEYS.has(key)) {
        errors.push(`Forbidden property "${key}" in server spec.`);
      } else if (value && typeof value === 'object') {
        stack.push({ node: value, depth: depth + 1 });
      }
    }
  }
  return errors;
}

const SERVER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const SENSITIVE_HEADER_RE =
  /^(?:(?:proxy-|x-)?authorization|cookie|set-cookie|(?:x-)?(?:api[-_]?key|auth[-_]?token|access[-_]?token|session[-_]?token|refresh[-_]?token|id[-_]?token|secret[-_]?key|private[-_]?key|client[-_]?secret|bearer[-_]?token|csrf[-_]?token|xsrf[-_]?token)|.*(?:token|secret|password|passwd|api[-_]?key|auth|credential|cookie).*)$/i;

/**
 * Control, whitespace, and invisible/Bidi characters forbidden in raw URLs.
 *
 * @type {RegExp}
 */
export const RAW_URL_FORBIDDEN_CHAR_RE = /[\x00-\x20\x7f-\x9f\s\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/;
const HEADER_VALUE_CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/;
const COMMAND_CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/;
const ARG_CONTROL_RE = /[\r\n\0\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/;
const STRICT_SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

/**
 * Returns `true` when `rawVersion` strictly conforms to SemVer 2.0.0.
 *
 * @param {unknown} rawVersion
 * @returns {boolean}
 */
export function isStrictSemver(rawVersion) {
  return typeof rawVersion === 'string' && STRICT_SEMVER_RE.test(rawVersion.trim());
}

/**
 * Returns `true` when `hostname` resolves to a local loopback address (`localhost`, `127.0.0.1`, or `::1`).
 *
 * @param {string} hostname
 * @returns {boolean}
 */
export function isLoopbackHostname(hostname) {
  const clean = String(hostname || '').trim().toLowerCase().replace(/^\[|]$/g, '');
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
}

function isSafeOAuthUrlCandidate(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  if (RAW_URL_FORBIDDEN_CHAR_RE.test(rawUrl)) return false;
  const parsed = URL.parse(rawUrl);
  if (!parsed || parsed.username || parsed.password) return false;
  if (parsed.protocol === 'https:') return true;
  return parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname);
}

/**
 * Normalizes and validates an OAuth authorization URL (`https:` or loopback `http:`, no embedded credentials).
 *
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function normalizeSafeOAuthUrl(rawUrl) {
  if (!isSafeOAuthUrlCandidate(rawUrl)) return null;
  const parsed = URL.parse(rawUrl);
  if (parsed && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
    return parsed.href;
  }
  return null;
}

/**
 * Returns `true` when `rawUrl` is a safe canonical OAuth URL.
 *
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
export function isSafeOAuthUrl(rawUrl) {
  return normalizeSafeOAuthUrl(rawUrl) !== null;
}

/**
 * Returns `true` when `rawUrl` parses cleanly and its pathname ends with `/sse`.
 *
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isLegacySseUrl(rawUrl) {
  const parsed = URL.parse(rawUrl);
  return parsed !== null && /\/sse\/?$/i.test(parsed.pathname);
}

/**
 * Validates an MCP server identifier against naming, whitespace, and prototype-pollution rules.
 *
 * @param {unknown} name
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateServerName(name) {
  if (typeof name !== 'string' || !name.trim()) {
    return { ok: false, errors: ['Server name is required.'] };
  }
  const trimmed = name.trim();
  const errors = [
    trimmed !== name ? 'Server name must not have leading or trailing whitespace.' : null,
    FORBIDDEN_OBJECT_KEYS.has(trimmed) ? `Forbidden server name "${trimmed}".` : null,
    !SERVER_NAME_RE.test(trimmed)
      ? 'Server name must start with alphanumeric and contain only A-Z, a-z, 0-9, ".", "_", "-" (max 64 chars).'
      : null,
  ].filter(Boolean);
  return { ok: errors.length === 0, errors };
}

/**
 * Extracts `url` or `serverUrl` from a server spec and flags conflicting dual values.
 *
 * @param {unknown} spec
 * @returns {{ url: unknown, key: 'url' | 'serverUrl' | 'conflict' | null, conflict?: boolean }}
 */
export function extractUrlFromSpec(spec) {
  if (!isPlainObject(spec)) return { url: null, key: null };
  const hasUrl = Object.hasOwn(spec, 'url') && spec.url !== undefined;
  const hasServerUrl = Object.hasOwn(spec, 'serverUrl') && spec.serverUrl !== undefined;
  if (hasUrl && hasServerUrl && spec.url !== spec.serverUrl) {
    return { url: null, key: 'conflict', conflict: true };
  }
  if (hasUrl) return { url: spec.url, key: 'url' };
  if (hasServerUrl) return { url: spec.serverUrl, key: 'serverUrl' };
  return { url: null, key: null };
}

function validateEnvMap(env) {
  if (!isPlainObject(env)) {
    return { errors: ['"env" must be an object mapping string keys to string values.'], warnings: [] };
  }
  const results = Object.entries(env).map(([k, v]) => {
    if (FORBIDDEN_OBJECT_KEYS.has(k)) {
      return { errors: [`Forbidden env key "${k}".`], warnings: [] };
    }
    const upper = k.toUpperCase();
    return {
      errors: [
        !ENV_KEY_RE.test(k) ? `Invalid env key "${k}".` : null,
        typeof v !== 'string' ? `Env value for "${k}" must be a string.` : null,
        DANGEROUS_ENV_KEYS.has(upper) ? `Dangerous environment variable "${k}" is blocked for security.` : null,
      ].filter(Boolean),
      warnings:
        !DANGEROUS_ENV_KEYS.has(upper) && CAUTION_ENV_KEYS.has(upper)
          ? [`Overriding "${k}" alters executable resolution; verify before saving.`]
          : [],
    };
  });
  return {
    errors: results.flatMap((r) => r.errors),
    warnings: results.flatMap((r) => r.warnings),
  };
}

function validateHeadersMap(headers) {
  if (!isPlainObject(headers)) {
    return ['"headers" must be an object mapping header names to string values.'];
  }
  const seenLower = new Map();
  return Object.entries(headers).flatMap(([hk, hv]) => {
    if (FORBIDDEN_OBJECT_KEYS.has(hk)) {
      return [`Forbidden header key "${hk}".`];
    }
    const lower = hk.toLowerCase();
    const isDuplicate = seenLower.has(lower);
    seenLower.set(lower, true);
    return [
      !HEADER_NAME_RE.test(hk) ? `Invalid HTTP header name "${hk}".` : null,
      isDuplicate ? `Duplicate HTTP header "${hk}" (case-insensitive).` : null,
      typeof hv !== 'string' || HEADER_VALUE_CONTROL_RE.test(hv)
        ? `Header "${hk}" value must be a single-line string without control characters.`
        : null,
    ].filter(Boolean);
  });
}

function validateCommandSpec(spec) {
  const cmdErr =
    typeof spec.command !== 'string' || !spec.command.trim()
      ? ['"command" must be a non-empty string.']
      : COMMAND_CONTROL_RE.test(spec.command)
        ? ['"command" must not contain control characters.']
        : [];
  let argsErrs = [];
  if (spec.args !== undefined) {
    if (!Array.isArray(spec.args)) {
      argsErrs = ['"args" must be an array of strings.'];
    } else {
      argsErrs = spec.args
        .map((arg, i) => {
          if (typeof arg !== 'string') return `"args[${i}]" must be a string.`;
          if (ARG_CONTROL_RE.test(arg)) return `"args[${i}]" must not contain control characters (CR, LF, or NUL).`;
          return null;
        })
        .filter(Boolean);
    }
  }
  return [...cmdErr, ...argsErrs];
}

function validateUrlSpec(spec, urlInfo) {
  if (typeof urlInfo.url !== 'string' || !urlInfo.url.trim()) {
    return { transport: null, errors: [`"${urlInfo.key}" must be a non-empty string.`], warnings: [] };
  }
  if (RAW_URL_FORBIDDEN_CHAR_RE.test(urlInfo.url)) {
    return {
      transport: null,
      errors: [`"${urlInfo.key}" must not contain control characters or unencoded whitespace.`],
      warnings: [],
    };
  }
  const parsed = URL.parse(urlInfo.url);
  if (!parsed) {
    return { transport: null, errors: [`"${urlInfo.key}" must be a valid absolute http(s) URL.`], warnings: [] };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      transport: null,
      errors: [`Unsupported URL protocol "${parsed.protocol}". Only https: and http: are allowed.`],
      warnings: [],
    };
  }
  const isLegacySse = isLegacySseUrl(parsed.href);
  const transport = isLegacySse ? TRANSPORT_KINDS.LEGACY_SSE : TRANSPORT_KINDS.STREAMABLE_HTTP;
  const hasAuthHeader =
    isPlainObject(spec.headers) && Object.keys(spec.headers).some((hk) => SENSITIVE_HEADER_RE.test(hk));
  const hasSensitiveQueryParam = [...parsed.searchParams.keys()].some((qk) => isSensitiveKeyName(qk));
  const isCleartextNonLoopback = parsed.protocol === 'http:' && !isLoopbackHostname(parsed.hostname);
  const errors = [
    parsed.username || parsed.password
      ? 'Embedded credentials in URL (user:pass@host) are forbidden; use headers instead.'
      : null,
    isCleartextNonLoopback && (hasAuthHeader || hasSensitiveQueryParam)
      ? 'Cleartext http:// with authentication headers or credential query parameters is forbidden on non-loopback hosts; use https://.'
      : null,
  ].filter(Boolean);
  const warnings = [
    isLegacySse
      ? 'Legacy HTTP+SSE (/sse) is not supported directly; use Streamable HTTP (/mcp) or a stdio mcp-remote bridge.'
      : null,
    isCleartextNonLoopback && !hasAuthHeader && !hasSensitiveQueryParam
      ? 'Using unencrypted http:// on a non-loopback host; prefer https://.'
      : null,
  ].filter(Boolean);
  return { transport, errors, warnings };
}

/**
 * @typedef {object} ServerSpecValidationResult
 * @property {boolean} ok
 * @property {import('./model.mjs').TransportKind | null} transport
 * @property {string[]} errors
 * @property {string[]} warnings
 * @property {boolean} requiresStdioConfirmation
 */

/**
 * Statically validates an MCP server configuration specification without executing any commands or network calls.
 *
 * @param {unknown} spec
 * @returns {ServerSpecValidationResult}
 */
export function validateServerSpec(spec) {
  if (!isPlainObject(spec)) {
    return {
      ok: false,
      transport: null,
      errors: ['Server configuration must be a JSON object.'],
      warnings: [],
      requiresStdioConfirmation: false,
    };
  }

  const forbiddenPropErrors = findNestedForbiddenOrExcessDepth(spec, MAX_SPEC_NESTING_DEPTH);

  const hasCommand = Object.hasOwn(spec, 'command') && spec.command !== undefined;
  const urlInfo = extractUrlFromSpec(spec);
  const hasUrl = urlInfo.key !== null && !urlInfo.conflict;

  const shapeErrors = [
    urlInfo.conflict ? 'Spec cannot define both "url" and "serverUrl" with different values.' : null,
    hasCommand && hasUrl
      ? 'Server spec cannot define both Stdio ("command") and HTTP ("url"/"serverUrl") transports.'
      : null,
    !hasCommand && !hasUrl ? 'Server spec must define either "command" (Stdio) or "url" (Streamable HTTP).' : null,
  ].filter(Boolean);

  const commandErrors = hasCommand ? validateCommandSpec(spec) : [];
  const urlRes = hasUrl ? validateUrlSpec(spec, urlInfo) : { transport: null, errors: [], warnings: [] };
  const transport = hasUrl ? urlRes.transport : hasCommand ? TRANSPORT_KINDS.STDIO : null;
  const requiresStdioConfirmation = hasCommand;

  const envRes = spec.env !== undefined ? validateEnvMap(spec.env) : { errors: [], warnings: [] };
  const headerErrors = spec.headers !== undefined ? validateHeadersMap(spec.headers) : [];
  const tailErrors = [
    spec.disabled !== undefined && typeof spec.disabled !== 'boolean' ? '"disabled" must be a boolean.' : null,
    spec.disabledTools !== undefined &&
    (!Array.isArray(spec.disabledTools) || spec.disabledTools.some((t) => typeof t !== 'string' || !t.trim()))
      ? '"disabledTools" must be an array of non-empty strings.'
      : null,
  ].filter(Boolean);

  const errors = [
    ...forbiddenPropErrors,
    ...shapeErrors,
    ...commandErrors,
    ...urlRes.errors,
    ...envRes.errors,
    ...headerErrors,
    ...tailErrors,
  ];
  const warnings = [...urlRes.warnings, ...envRes.warnings];

  return {
    ok: errors.length === 0,
    transport,
    errors,
    warnings,
    requiresStdioConfirmation,
  };
}
