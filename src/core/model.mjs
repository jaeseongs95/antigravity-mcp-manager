/**
 * Domain constants, error codes, closed contract enums, and transport types (`src/core/model.mjs`).
 * 100% vendor-independent and runtime-agnostic (zero Node/DOM/host imports).
 */

/**
 * Supported MCP transport identifiers.
 *
 * @type {Readonly<{ STDIO: 'stdio', STREAMABLE_HTTP: 'streamable_http', LEGACY_SSE: 'legacy_sse' }>}
 */
export const TRANSPORT_KINDS = Object.freeze({
  STDIO: 'stdio',
  STREAMABLE_HTTP: 'streamable_http',
  LEGACY_SSE: 'legacy_sse',
});

/**
 * Standardized domain and host bridge error codes.
 *
 * @type {Readonly<Record<string, string>>}
 */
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
  CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED: 'ERR_CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED',
  REMOTE_HOST_NOT_CONNECTED: 'ERR_REMOTE_HOST_NOT_CONNECTED',
});

/**
 * Closed set of Antigravity / Extenra MCP server runtime status codes.
 *
 * @type {Readonly<{ READY: 'MCP_SERVER_STATUS_READY', PENDING: 'MCP_SERVER_STATUS_PENDING', ERROR: 'MCP_SERVER_STATUS_ERROR', DISABLED_BY_ADMIN: 'MCP_SERVER_STATUS_DISABLED_BY_ADMIN', UNKNOWN: 'UNKNOWN' }>}
 */
export const MCP_SERVER_STATUS = Object.freeze({
  READY: 'MCP_SERVER_STATUS_READY',
  PENDING: 'MCP_SERVER_STATUS_PENDING',
  ERROR: 'MCP_SERVER_STATUS_ERROR',
  DISABLED_BY_ADMIN: 'MCP_SERVER_STATUS_DISABLED_BY_ADMIN',
  UNKNOWN: 'UNKNOWN',
});

/**
 * Closed set of renderer configuration store operating modes.
 *
 * @type {Readonly<{ HOST_BRIDGE: 'host-bridge', REMOTE_BRIDGE_DISCONNECTED: 'remote-bridge-disconnected', REMOTE_DRAFT: 'remote-draft' }>}
 */
export const CONFIG_STORE_MODES = Object.freeze({
  HOST_BRIDGE: 'host-bridge',
  REMOTE_BRIDGE_DISCONNECTED: 'remote-bridge-disconnected',
  REMOTE_DRAFT: 'remote-draft',
});

/**
 * Closed set of OAuth sign-in flow modes.
 *
 * @type {Readonly<{ REDIRECT: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT', PASTE: 'PLUGIN_AUTH_SIGN_IN_MODE_PASTE', HOST_OAUTH: 'host-oauth', MANUAL_URL: 'manual-url', NONE: 'none' }>}
 */
export const OAUTH_SIGN_IN_MODES = Object.freeze({
  REDIRECT: 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT',
  PASTE: 'PLUGIN_AUTH_SIGN_IN_MODE_PASTE',
  HOST_OAUTH: 'host-oauth',
  MANUAL_URL: 'manual-url',
  NONE: 'none',
});

/**
 * Closed set of Extenra add-on execution surfaces.
 *
 * @type {Readonly<{ DESKTOP: 'desktop', REMOTE_WEB: 'remote-web' }>}
 */
export const ADDON_SURFACES = Object.freeze({
  DESKTOP: 'desktop',
  REMOTE_WEB: 'remote-web',
});

/**
 * Closed set of Quick Panel declarative action identifiers.
 *
 * @type {Readonly<{ OPEN_FULL_EDITOR: 'open-full-editor', REFRESH: 'refresh', TOGGLE_SERVER: 'toggle-server', START_OAUTH: 'start-oauth', REFRESH_SERVER: 'refresh-server', CONNECT_HOST_BRIDGE: 'connect-host-bridge' }>}
 */
export const QUICK_PANEL_ACTIONS = Object.freeze({
  OPEN_FULL_EDITOR: 'open-full-editor',
  REFRESH: 'refresh',
  TOGGLE_SERVER: 'toggle-server',
  START_OAUTH: 'start-oauth',
  REFRESH_SERVER: 'refresh-server',
  CONNECT_HOST_BRIDGE: 'connect-host-bridge',
});

const _SetProtoHas = Set.prototype.has;
const _SetProtoAdd = Set.prototype.add;
const _ArrayProtoValues = Array.prototype.values;
const _ReflectApply = Reflect.apply;
const _ObjectGetPrototypeOf = Object.getPrototypeOf;
const _ObjectProto = Object.prototype;
const _ArrayIsArray = Array.isArray;

/**
 * Creates a truly immutable read-only string set backed by a private closure-scoped Set and frozen array.
 * Captures intrinsic prototype methods at load time so shared-world prototype tampering cannot bypass `.has()`.
 *
 * @param {Iterable<string>} values
 * @returns {Readonly<{ readonly size: number, has: (value: unknown) => boolean, values: () => IterableIterator<string>, forEach: (callback: (value: string, value2: string, set: unknown) => void, thisArg?: unknown) => void, [Symbol.iterator]: () => IterableIterator<string> }>}
 */
export function createImmutableStringSet(values) {
  const inner = new Set();
  const ordered = [];
  for (const val of values) {
    if (typeof val === 'string' && !_ReflectApply(_SetProtoHas, inner, [val])) {
      _ReflectApply(_SetProtoAdd, inner, [val]);
      ordered.push(val);
    }
  }
  Object.freeze(ordered);
  const size = ordered.length;
  const facade = Object.create(null);
  facade.size = size;
  facade.has = function has(value) {
    return typeof value === 'string' && _ReflectApply(_SetProtoHas, inner, [value]);
  };
  facade.values = function values() {
    return _ReflectApply(_ArrayProtoValues, ordered, []);
  };
  facade.forEach = function forEach(callback, thisArg) {
    for (let i = 0; i < ordered.length; i += 1) {
      const item = ordered[i];
      _ReflectApply(callback, thisArg, [item, item, facade]);
    }
  };
  facade[Symbol.iterator] = function iterator() {
    return _ReflectApply(_ArrayProtoValues, ordered, []);
  };
  return Object.freeze(facade);
}

/**
 * Prototype-pollution keys forbidden in user-supplied objects.
 *
 * @type {ReadonlySet<string>}
 */
export const FORBIDDEN_OBJECT_KEYS = createImmutableStringSet([
  '__proto__',
  'constructor',
  'prototype',
]);

/**
 * Environment variables that hijack dynamic linkers, interpreters, or command resolution.
 * Hard-blocked or flagged before persistence.
 *
 * @type {ReadonlySet<string>}
 */
export const DANGEROUS_ENV_KEYS = createImmutableStringSet([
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
]);

/**
 * Environment variables that trigger a non-blocking warning before persistence.
 *
 * @type {ReadonlySet<string>}
 */
export const CAUTION_ENV_KEYS = createImmutableStringSet(['PATH']);

/**
 * @typedef {'stdio' | 'streamable_http' | 'legacy_sse'} TransportKind
 * @typedef {'MALFORMED_JSON' | 'CONFLICT' | 'VALIDATION_ERROR' | 'NOT_FOUND' | 'COLLISION' | 'CONFIRMATION_REQUIRED' | 'WRITE_JAIL_VIOLATION' | 'LOCK_BUSY' | 'IO_ERROR' | 'ERR_CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED' | 'ERR_REMOTE_HOST_NOT_CONNECTED'} DomainErrorCode
 * @typedef {'MCP_SERVER_STATUS_READY' | 'MCP_SERVER_STATUS_PENDING' | 'MCP_SERVER_STATUS_ERROR' | 'MCP_SERVER_STATUS_DISABLED_BY_ADMIN' | 'UNKNOWN'} McpServerStatus
 * @typedef {'host-bridge' | 'remote-bridge-disconnected' | 'remote-draft'} ConfigStoreMode
 * @typedef {'desktop' | 'remote-web'} AddonSurface
 */

/**
 * Returns `true` when `value` is a plain JSON-compatible object (with `Object.prototype` or `null` prototype).
 *
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isPlainObject(value) {
  if (!value || typeof value !== 'object' || _ArrayIsArray(value)) return false;
  const proto = _ObjectGetPrototypeOf(value);
  return proto === _ObjectProto || proto === null;
}

/**
 * Creates a prototype-free dictionary object (`Object.create(null)`).
 *
 * @returns {Record<string, unknown>}
 */
export function createSafeRecord() {
  return Object.create(null);
}
