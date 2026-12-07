/**
 * Domain constants, error codes, and transport types (`src/core/model.mjs`).
 * 100% vendor-independent and runtime-agnostic (zero Node/DOM/host imports).
 */

export const TRANSPORT_KINDS = Object.freeze({
  STDIO: 'stdio',
  STREAMABLE_HTTP: 'streamable_http',
  LEGACY_SSE: 'legacy_sse',
});

export const ERROR_CODES = Object.freeze({
  MALFORMED_JSON: 'MALFORMED_JSON',
  CONFLICT: 'CONFLICT',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  NOT_FOUND: 'NOT_FOUND',
  COLLISION: 'COLLISION',
  CONFIRMATION_REQUIRED: 'CONFIRMATION_REQUIRED',
  WRITE_JAIL_VIOLATION: 'WRITE_JAIL_VIOLATION',
  LOCK_BUSY: 'LOCK_BUSY',
  IO_ERROR: 'IO_ERROR',
});

export const FORBIDDEN_OBJECT_KEYS = Object.freeze(
  new Set(['__proto__', 'constructor', 'prototype'])
);

/**
 * Environment variables that hijack dynamic linkers, interpreters, or command resolution.
 * Hard-blocked or flagged before persistence.
 */
export const DANGEROUS_ENV_KEYS = Object.freeze(
  new Set([
    'LD_PRELOAD',
    'LD_LIBRARY_PATH',
    'LD_AUDIT',
    'LD_DEBUG',
    'LD_DEBUG_OUTPUT',
    'GCONV_PATH',
    'HOSTALIASES',
    'DYLD_INSERT_LIBRARIES',
    'DYLD_LIBRARY_PATH',
    'NODE_OPTIONS',
    'NODE_PATH',
    'NODE_EXTRA_CA_CERTS',
    'NODE_TLS_REJECT_UNAUTHORIZED',
    'ELECTRON_RUN_AS_NODE',
    'JAVA_TOOL_OPTIONS',
    '_JAVA_OPTIONS',
    'JDK_JAVA_OPTIONS',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'REQUESTS_CA_BUNDLE',
    'CURL_CA_BUNDLE',
    'GIT_SSH_COMMAND',
    'GIT_EXEC_PATH',
    'GIT_EXTERNAL_DIFF',
    'EDITOR',
    'VISUAL',
    'PYTHONPATH',
    'PYTHONSTARTUP',
    'PYTHONHOME',
    'PYTHONUSERBASE',
    'RUBYOPT',
    'RUBYLIB',
    'PERL5OPT',
    'PERL5LIB',
    'BASH_ENV',
    'ZDOTDIR',
    'CDPATH',
    'ENV',
    'IFS',
    'COMSPEC',
    'PATHEXT',
    'PROMPT_COMMAND',
  ])
);

export const CAUTION_ENV_KEYS = Object.freeze(new Set(['PATH']));

/**
 * @typedef {'stdio' | 'streamable_http' | 'legacy_sse'} TransportKind
 * @typedef {'MALFORMED_JSON' | 'CONFLICT' | 'VALIDATION_ERROR' | 'NOT_FOUND' | 'COLLISION' | 'CONFIRMATION_REQUIRED' | 'WRITE_JAIL_VIOLATION' | 'LOCK_BUSY' | 'IO_ERROR'} DomainErrorCode
 */

/**
 * Returns `true` when `value` is a plain JSON-compatible object (with `Object.prototype` or `null` prototype).
 *
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Creates a prototype-free dictionary object (`Object.create(null)`).
 *
 * @returns {Record<string, unknown>}
 */
export function createSafeRecord() {
  return Object.create(null);
}
