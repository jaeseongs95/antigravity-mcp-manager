/**
 * Fail-Closed Zero-Raw-Echo Secret Redactor & Structured Diagnostic Classifier (`src/core/secret-redactor.mjs`).
 *
 * Security & Architecture Guarantees:
 * - Zero `Function` identifier references (Extenra v6.0.0 Acorn 8.19 AST compliant).
 * - `Reflect.apply`-based safe property inspection: immune to malicious throwing getters
 *   while properly classifying `DOMException` (`AbortError`, `TimeoutError`, etc.).
 * - Closed Official Zero-Raw-Echo Diagnostic Allowlist: arbitrary `ERR_*` tokens and free-text
 *   error strings are never echoed; only allowlisted codes or fixed category summaries are returned.
 * - Single-pass linear-time `O(N)` `redactUrl` covering WHATWG tab/CR/LF stripping, backslash
 *   authorities (`https:\\`), scheme-relative URLs (`//user:pass@host`), multi-pass nibble-encoded
 *   percent escapes (`%25%33%41` / `%25%34%30`), RFC 3986 single quotes, pathname/hash nested
 *   userinfo, and recursive `args` + unknown extension field redaction in `redactServerSpec`.
 * - 3-engine (V8 / SpiderMonkey / JavaScriptCore) closed allowlist `sanitizeJsonParseErrorMessage`
 *   that never echoes quoted document excerpts (double or single quotes).
 */

import { ERROR_CODES, createImmutableStringSet, isPlainObject } from './model.mjs';

const _WeakSetProtoHas = WeakSet.prototype.has;
const _WeakSetProtoAdd = WeakSet.prototype.add;
const _MapProtoGet = Map.prototype.get;
const _ReflectApply = Reflect.apply;

/**
 * UI display placeholder for redacted secret map values.
 *
 * @type {'••••••••'}
 */
export const REDACTED_MASK = '••••••••';

const HTTP_STATUS_CODE_RE = /^ERR_(?:(?:REMOTE_BRIDGE|REMOTE|NET|HOST_REFRESH|UPDATE|GITHUB|MCP)_)?HTTP_[1-5][0-9]{2}$/;
const SENSITIVE_KEY_RE = /(?:^|[^a-z0-9])(?:token|api[_-]?key|apikey|secret|password|passwd|pwd|auth(?:orization)?|credential|cred|private[_-]?key|access[_-]?key|client[_-]?secret|session(?:[_-]?id)?|cookie|bearer|jwt|oauth|refresh|signature|sig|code|key)(?:$|[^a-z0-9])/i;
const SENSITIVE_ARG_FLAG_RE = /^--?(?:token|api[-_]?key|apikey|secret|password|passwd|pwd|auth(?:orization)?|header|hdr|headers|add[-_]?header|set[-_]?header|extra[-_]?header|H|cookie|bearer|access[-_]?token|client[-_]?secret|session[-_]?token|private[-_]?key)$/i;
const SENSITIVE_ARG_KV_RE = /^([a-z0-9_.-]+)[ \t]*([=:])[ \t]*(\S[^\r\n]*)$/i;
const HEADER_VALUE_KV_RE = /^([a-z0-9][a-z0-9_-]*)[ \t]*:[ \t]*(\S[^\r\n]*)$/i;
const AUTH_SCHEME_VALUE_RE = /^(?:bearer|basic|digest|hawk|token|apikey|api-key|ntlm|dpop|vapid|aws4-hmac-sha256|oauth)[ \t]+\S/i;
const URL_SCHEME_PREFIX_RE = /^[a-z][a-z0-9+.-]*:(?:\/\/|\\\\|\/\\|\\\/)/i;
const SCHEME_RELATIVE_PREFIX_RE = /^(?:\/\/|\\\\|\/\\|\\\/)/;
const SCHEME_RELATIVE_AUTHORITY_RE = /(^|[^A-Za-z0-9:/\\])(\/\/|\\\\|\/\\|\\\/)([^/?#\s"<>`{}[\]]+)/g;
const EMBEDDED_SCHEME_AUTHORITY_RE = /(:(?:\/\/|\\\\|\/\\|\\\/))([^/?#\s"<>`{}[\]]+)/g;
const JSON_UNICODE_ESCAPE_RE = /\\u([0-9A-Fa-f]{4})/g;
const SENSITIVE_SHORT_FLAG_EXACT_RE = /^-(?:b|u|H|P|p)$/;
const SENSITIVE_SHORT_FLAG_VALUE_RE = /^(-(?:b|u|H|P|p))([ \t]*)(\S[^\r\n]*)$/;
const SENSITIVE_SHORT_FLAG_WS_ONLY_RE = /^(-(?:b|u|H|P|p))([ \t]*)[ \t]$/;
const INLINE_SHORT_CLI_FLAG_EQ_RE = /(^|[\s"'])(-(?:b|u|H|P|p))([ \t]*=[ \t]*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\S+)/g;
const INLINE_SHORT_CLI_FLAG_WS_RE = /(^|[\s"'])(-(?:b|u|H|P|p))([ \t]+)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^=\s"']\S*)/g;
const INLINE_LONG_CLI_FLAG_EQ_RE = /(^|[\s"'])(--?[a-z0-9][a-z0-9._-]+)([ \t]*=[ \t]*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\S+)/gi;
const INLINE_LONG_CLI_FLAG_WS_RE = /(^|[\s"'])(--?[a-z0-9][a-z0-9._-]+)([ \t]+)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^=\s"']\S*)/gi;
const INLINE_SENSITIVE_CLI_SHORT_ATTACHED_RE = /(^|[\s"'])(-(?:b|u|H|P|p))("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^=\s"']\S*)/g;
const INLINE_KV_USERINFO_RE = /(^|[\s/?#"'=,;&<>`{}[\]])([^\s/:@?#"'=,;&<>`{}[\]]+:[^\s/?@#"'=,;&<>`{}[\]]+@[^\s/?#"'=,;&<>`{}[\]]+)/g;
const OPAQUE_CHAIN_SLASH_USERINFO_RE = /(^|[\s"'=,;&<>`{}[\]])((?:[a-z][a-z0-9+.-]*:)+)([^\s/:@?#"'=,;&<>`{}[\]]+)\/([^\s/?@#"'=,;&<>`{}[\]]+)@([^\s?#"'=,;&<>`{}[\]]+)/gi;
const BENIGN_SINGLE_DASH_LONG_FLAGS = createImmutableStringSet([
  'port', 'path', 'profile', 'proxy', 'prefix', 'pretty', 'print', 'plugin', 'project', 'package',
  'parallel', 'pid', 'ping', 'pool', 'poll', 'proto', 'protocol', 'provider', 'public', 'publish',
  'bundle', 'bind', 'branch', 'build', 'buffer', 'bucket', 'base', 'baseurl', 'base64', 'b64', 'bin', 'binary',
  'usage', 'url', 'uri', 'utf8', 'utf16', 'utf32', 'usetls', 'user', 'username', 'update', 'upgrade', 'upload', 'unix', 'uuid',
  'host', 'hostname', 'hosts', 'help', 'http', 'https', 'html', 'home', 'health', 'height',
]);
const MAX_INSPECT_LEN = 4096;

const ALLOWED_DIAGNOSTIC_CODES_RAW = `
ERR_UNKNOWN
ERR_ABORTED
ERR_TIMEOUT
ERR_AUTH_REQUIRED
ERR_RATE_LIMITED
ERR_NETWORK
ERR_UNAVAILABLE
ERR_CONFLICT
ERR_PERMISSION_DENIED
ERR_INVALID_REQUEST
ERR_INVALID_PAYLOAD
ERR_UNSUPPORTED_NODE_VERSION
ERR_BACKUPS_UNSUPPORTED
ERR_INVALID_SERVER_NAME
ERR_INVALID_EXPECTED_SHA256
ERR_INVALID_CONFIG_SCOPE_ID
ERR_INVALID_CONFIG_ACTION_ID
ERR_INVALID_CONFIG_ACTION_PAYLOAD
ERR_INVALID_AUTHORIZATION_CODE
ERR_INVALID_ACCOUNT
ERR_OAUTH_START_FAILED
ERR_OAUTH_COMPLETE_FAILED
ERR_OAUTH_DISCONNECT_FAILED
ERR_OAUTH_INVALID_URL
ERR_OAUTH_URL_MISSING
ERR_OAUTH_UNSUPPORTED
ERR_MCP_AUTH_REQUIRED
ERR_MCP_AUTH_EXPIRED
ERR_MCP_CONNECTION_FAILED
ERR_MCP_PROCESS_UNAVAILABLE
ERR_MCP_PROTOCOL_ERROR
ERR_MCP_RATE_LIMITED
ERR_MCP_RUNTIME_ERROR
ERR_MCP_TIMEOUT
ERR_MCP_UPSTREAM_UNAVAILABLE
ERR_CONFIG_ACTION_FAILED
ERR_CONFIG_ACTION_NOT_SUPPORTED
ERR_CONFIG_ACTION_UNAVAILABLE
ERR_CONFIG_ANCESTOR_SYMLINK_FORBIDDEN
ERR_CONFIG_BACKUPS_UNAVAILABLE
ERR_CONFIG_BACKUPS_UNSUPPORTED
ERR_CONFIG_BACKUP_FAILED
ERR_CONFIG_BACKUP_LIST_FAILED
ERR_CONFIG_BACKUP_NOT_DIRECTORY
ERR_CONFIG_BACKUP_NOT_FOUND
ERR_CONFIG_BACKUP_READ_FAILED
ERR_CONFIG_BACKUP_RESTORE_FAILED
ERR_CONFIG_BACKUP_STAT_FAILED
ERR_CONFIG_BACKUP_SYMLINK_FORBIDDEN
ERR_CONFIG_BRIDGE_NOT_BOUND
ERR_CONFIG_BRIDGE_NOT_DECLARED
ERR_CONFIG_BRIDGE_UNAVAILABLE
ERR_CONFIG_CAS_CONFLICT
ERR_CONFIG_CORRUPT
ERR_CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED
ERR_CONFIG_EMPTY_PAYLOAD
ERR_CONFIG_FILE_TOO_LARGE
ERR_CONFIG_HARDLINK_FORBIDDEN
ERR_CONFIG_INVALID_BACKUP_NAME
ERR_CONFIG_INVALID_JSON
ERR_CONFIG_LIST_BACKUPS_FAILED
ERR_CONFIG_LOCK_BUSY
ERR_CONFIG_LOCK_FAILED
ERR_CONFIG_MUST_BE_OBJECT
ERR_CONFIG_NOT_DIRECTORY
ERR_CONFIG_NOT_REGULAR_FILE
ERR_CONFIG_NO_BACKUPS_AVAILABLE
ERR_CONFIG_PLUGIN_READ_FAILED
ERR_CONFIG_READ_FAILED
ERR_CONFIG_REALPATH_ESCAPE
ERR_CONFIG_REALPATH_FAILED
ERR_CONFIG_REFRESH_UNAVAILABLE
ERR_CONFIG_RESERVED_PATH
ERR_CONFIG_SCOPE_INVALID
ERR_CONFIG_SCOPE_NOT_DECLARED
ERR_CONFIG_SCOPE_NOT_FOUND
ERR_CONFIG_SCOPE_NOT_SUPPORTED
ERR_CONFIG_SCOPE_PATH_MISSING
ERR_CONFIG_SCOPE_READ_ONLY
ERR_CONFIG_STAT_FAILED
ERR_CONFIG_SYMLINK_FORBIDDEN
ERR_CONFIG_UNSAFE_PATH
ERR_CONFIG_UNSAFE_PROTO_KEY
ERR_CONFIG_WRITE_FAILED
ERR_HOST_REFRESH_INVALID_SPEC
ERR_HOST_REFRESH_LS_UNAVAILABLE
ERR_HOST_REFRESH_MODULE_NOT_FOUND
ERR_HOST_REFRESH_PORT_MISSING
ERR_HOST_REFRESH_REQUEST_FAILED
ERR_HOST_REFRESH_RESPONSE_TOO_LARGE
ERR_HOST_REFRESH_TIMEOUT
ERR_HOST_REFRESH_UNSUPPORTED
ERR_REMOTE_AUTH_FAILED
ERR_REMOTE_AUTH_REQUIRED
ERR_REMOTE_BRIDGE_BAD_URL
ERR_REMOTE_BRIDGE_BODY_TOO_LARGE
ERR_REMOTE_BRIDGE_DISPOSED
ERR_REMOTE_BRIDGE_HOST_FORBIDDEN
ERR_REMOTE_BRIDGE_INTERNAL
ERR_REMOTE_BRIDGE_NOT_FOUND
ERR_REMOTE_BRIDGE_ORIGIN_FORBIDDEN
ERR_REMOTE_BRIDGE_PING_FAILED
ERR_REMOTE_BRIDGE_PLUGIN_NOT_ACTIVE
ERR_REMOTE_BRIDGE_RATE_LIMITED
ERR_REMOTE_BRIDGE_SERVER_ERROR
ERR_REMOTE_BRIDGE_TIMEOUT
ERR_REMOTE_BRIDGE_UNAUTHORIZED
ERR_REMOTE_BRIDGE_UNAVAILABLE
ERR_REMOTE_BRIDGE_UNREACHABLE
ERR_REMOTE_CONFIG_ACTION_FAILED
ERR_REMOTE_CONFIG_BACKUP_LIST_FAILED
ERR_REMOTE_CONFIG_BACKUP_RESTORE_FAILED
ERR_REMOTE_CONFIG_BRIDGE_OFFLINE
ERR_REMOTE_CONFIG_BRIDGE_READ_ONLY
ERR_REMOTE_CONFIG_READ_FAILED
ERR_REMOTE_CONFIG_REFRESH_FAILED
ERR_REMOTE_CONFIG_WRITE_FAILED
ERR_REMOTE_HOST_DISPOSED
ERR_REMOTE_HOST_NOT_CONFIGURED
ERR_REMOTE_HOST_NOT_CONNECTED
ERR_REMOTE_PAIRING_REQUIRED
ERR_REMOTE_REQUEST_FAILED
ERR_REMOTE_TOKEN_INVALID
ERR_REMOTE_TRANSPORT_UNAVAILABLE
ERR_HOST_BRIDGE_DIALOG_FAILED
ERR_HOST_BRIDGE_DIALOG_UNAVAILABLE
ERR_HOST_BRIDGE_DIALOG_UNSUPPORTED
ERR_OPEN_EXTERNAL_FAILED
ERR_OPEN_EXTERNAL_UNAVAILABLE
ERR_OPEN_EXTERNAL_UNSUPPORTED
ERR_CLIPBOARD_TEXT_TOO_LARGE
ERR_CLIPBOARD_UNAVAILABLE
ERR_CLIPBOARD_UNSUPPORTED
ERR_CLIPBOARD_WRITE_FAILED
ERR_FILES_EXPORT_FAILED
ERR_FILES_EXPORT_UNSUPPORTED
ERR_FILES_IMPORT_FAILED
ERR_FILES_IMPORT_UNSUPPORTED
ERR_FILE_EXPORT_FAILED
ERR_FILE_EXPORT_UNAVAILABLE
ERR_FILE_EXPORT_USER_GESTURE_REQUIRED
ERR_FILE_IMPORT_CANCELLED
ERR_FILE_IMPORT_FAILED
ERR_FILE_IMPORT_UNAVAILABLE
ERR_FILE_READ_FAILED
ERR_FILE_TOO_LARGE
ERR_STORAGE_CONFLICT
ERR_STORAGE_INVALID_JSON
ERR_STORAGE_QUOTA_EXCEEDED
ERR_STORAGE_READ_FAILED
ERR_STORAGE_UNSAFE_PROTO_KEY
ERR_STORAGE_WRITE_FAILED
ERR_ALREADY_UP_TO_DATE
ERR_AUTO_UPDATE_DISABLED_BY_POLICY
ERR_SELF_UPDATE_POLICY_DISABLED
ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL
ERR_TRUST_APPROVAL_REQUIRED
ERR_REMOTE_ABORT_DETACH_FAILED
ERR_REMOTE_ABORT_FAILED
ERR_REMOTE_BRIDGE_CONFIG_LOCK_BUSY
ERR_REMOTE_CONNECT_SUPERSEDED
ERR_REMOTE_LISTENER_FAILED
ERR_REMOTE_PING_STALE
ERR_REMOTE_PREFS_LOCK_BUSY
ERR_REMOTE_STORAGE_CLEAR_FAILED
ERR_REMOTE_STORAGE_WRITE_FAILED
ERR_UNSERIALIZABLE_ERROR
ERR_UPDATE_APPLY_FAILED
ERR_UPDATE_CHECK_FAILED
ERR_UPDATE_COPY_READ_FAILED
ERR_UPDATE_DESKTOP_ONLY
ERR_UPDATE_DOWNGRADE_BLOCKED
ERR_UPDATE_STATE
ERR_UPDATE_STATE_NON_REGULAR_OR_SYMLINK
ERR_UPDATE_STATE_PATH_MISSING
ERR_UPDATE_STATE_TOO_LARGE
ERR_UPDATE_STATE_WRITE_FAILED
ERR_UPDATE_STATUS_FAILED
ERR_UPDATE_USER_GESTURE_REQUIRED
ERR_UPDATES_UNSUPPORTED
ERR_PLUGIN_UPDATES_NOT_BOUND
ERR_PLUGIN_UPDATE_BUSY
ERR_PLUGIN_UPDATE_FAILED
ERR_PLUGIN_UPDATE_UNSUPPORTED
ERR_HARDLINK_NOT_ALLOWED
ERR_MANIFEST_FILE_TOO_LARGE
ERR_MANIFEST_HARDLINK_FORBIDDEN
ERR_MANIFEST_READ_FAILED
ERR_MANIFEST_SYMLINK_FORBIDDEN
ERR_BUNDLE_DIR_LIMIT_EXCEEDED
ERR_BUNDLE_DUPLICATE_MODULE
ERR_BUNDLE_FILE_LIMIT_EXCEEDED
ERR_BUNDLE_MODULE_NOT_FOUND
ERR_BUNDLE_REGISTRY_SEALED
ERR_BUNDLE_ROOT_NOT_FOUND
ERR_BUNDLE_SIZE_LIMIT_EXCEEDED
ERR_BUNDLE_SNAPSHOT_FAILED
ERR_BUNDLE_SYMLINK_CYCLE
ERR_BUNDLE_SYMLINK_ESCAPE
ERR_BUNDLE_SYNTAX_INVALID
ERR_BUNDLE_UNSAFE_PATH
ERR_RENDERER_BUNDLE_CASE_COLLISION
ERR_RENDERER_BUNDLE_ENTRY_ESCAPE
ERR_RENDERER_BUNDLE_OVERLAP_FORBIDDEN
ENOENT
EACCES
EPERM
EBUSY
ENOSPC
EROFS
EISDIR
ENOTDIR
ELOOP
ECONNREFUSED
ECONNRESET
ENOTFOUND
ETIMEDOUT
EPIPE
EHOSTUNREACH
ENETUNREACH
EAI_AGAIN
`;

/**
 * Closed allowlist of official MCP Manager, Extenra v6.0.0 host, and POSIX diagnostic codes.
 * Any uppercase identifier outside this registry (and outside `ERR_HTTP_[45]XX`) is never echoed.
 *
 * @type {ReadonlySet<string>}
 */
export const ALLOWED_DIAGNOSTIC_CODES = createImmutableStringSet([
  ...Object.values(ERROR_CODES),
  ...ALLOWED_DIAGNOSTIC_CODES_RAW.split('\n')
    .map((line) => line.trim())
    .filter(Boolean),
]);

export const ALLOWED_DIAGNOSTIC_CATEGORIES = createImmutableStringSet([
  'auth',
  'network',
  'timeout',
  'validation',
  'permission',
  'conflict',
  'filesystem',
  'unavailable',
  'rate_limit',
  'internal',
]);

const DIAGNOSTIC_SAFE_SUMMARIES = Object.freeze(
  Object.assign(Object.create(null), {
    ERR_AUTH_REQUIRED: 'Authentication is required.',
    ERR_MCP_AUTH_REQUIRED: 'Authentication required for this server.',
    ERR_MCP_AUTH_EXPIRED: 'Authentication expired',
    ERR_NETWORK: 'Network request failed.',
    ERR_TIMEOUT: 'Operation timed out.',
    ERR_ABORTED: 'Request aborted.',
    ERR_RATE_LIMITED: 'Rate limit exceeded.',
    ERR_UNAVAILABLE: 'Service is temporarily unavailable.',
    ERR_CONFLICT: 'Resource conflict occurred.',
    ERR_CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED:
      'Configuration file is corrupt and must be recovered in the Desktop application.',
    ERR_REMOTE_HOST_NOT_CONNECTED: 'Remote host bridge is not connected.',
    ERR_REMOTE_BRIDGE_TIMEOUT: 'Remote host bridge request timed out.',
    ERR_HOST_REFRESH_TIMEOUT: 'Host configuration refresh timed out.',
    ERR_HOST_REFRESH_REQUEST_FAILED: 'Host configuration refresh request failed.',
    ERR_HOST_REFRESH_UNSUPPORTED: 'Host configuration refresh is not supported for this scope.',
    ERR_HOST_REFRESH_LS_UNAVAILABLE: 'Host language server endpoint is unavailable.',
  })
);
const DIAGNOSTIC_SAFE_SUMMARIES_MAP = new Map(Object.entries(DIAGNOSTIC_SAFE_SUMMARIES));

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
 * Returns `true` when `code` belongs to the closed official diagnostic error code allowlist.
 *
 * @param {unknown} code
 * @returns {boolean}
 */
export function isAllowlistedDiagnosticCode(code) {
  if (typeof code !== 'string') return false;
  const trimmed = code.trim();
  if (!trimmed) return false;
  return ALLOWED_DIAGNOSTIC_CODES.has(trimmed) || HTTP_STATUS_CODE_RE.test(trimmed);
}

function getOwnDescriptorForAllowedKey(obj, key) {
  switch (key) {
    case 'name':
      return Object.getOwnPropertyDescriptor(obj, 'name');
    case 'code':
      return Object.getOwnPropertyDescriptor(obj, 'code');
    case 'message':
      return Object.getOwnPropertyDescriptor(obj, 'message');
    case 'safeSummary':
      return Object.getOwnPropertyDescriptor(obj, 'safeSummary');
    case 'category':
      return Object.getOwnPropertyDescriptor(obj, 'category');
    case 'reason':
      return Object.getOwnPropertyDescriptor(obj, 'reason');
    case 'httpStatus':
      return Object.getOwnPropertyDescriptor(obj, 'httpStatus');
    case 'retryable':
      return Object.getOwnPropertyDescriptor(obj, 'retryable');
    case 'diagnostic':
      return Object.getOwnPropertyDescriptor(obj, 'diagnostic');
    case 'cause':
      return Object.getOwnPropertyDescriptor(obj, 'cause');
    default:
      return undefined;
  }
}

/**
 * Safely reads an own data property from a closed set of diagnostic/error keys
 * without invoking prototype or throwing getters.
 *
 * @param {unknown} obj
 * @param {string} key
 * @returns {unknown}
 */
export function readSafeOwnDataProp(obj, key) {
  if (!obj || typeof obj !== 'object') return undefined;
  try {
    const desc = getOwnDescriptorForAllowedKey(obj, key);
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
  if (key === 'name' && Object.getPrototypeOf(err) === SyntaxError.prototype) {
    return 'SyntaxError';
  }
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

function decodeJsonUnicodeEscapesLinear(text) {
  if (!text.includes('\\u')) return text;
  return text.replace(JSON_UNICODE_ESCAPE_RE, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function isHexDigitChar(code) {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
}

function isAsciiByteHexPair(text, pos) {
  if (pos + 1 >= text.length) return false;
  const hi = text.charCodeAt(pos);
  const lo = text.charCodeAt(pos + 1);
  return hi >= 48 && hi <= 55 && isHexDigitChar(lo);
}

function isAuthorityScanSafeHex(hex) {
  const byteVal = Number.parseInt(hex, 16);
  // Decode ASCII identifier bytes, ':', '@', and '`' / '^' / etc., while keeping
  // single %2F (/), %3F (?), %23 (#), %5C (\), and %20 (space) encoded.
  if (byteVal === 0x20 || byteVal === 0x23 || byteVal === 0x2f || byteVal === 0x3f || byteVal === 0x5c) {
    return false;
  }
  return byteVal >= 0x21 && byteVal <= 0x7e;
}

/**
 * Single-pass O(N) linear scanner that peels arbitrary-depth `%25` chains (e.g. `%2525253A` -> `:`)
 * without regex backtracking.
 */
function peelPercent25ChainOnce(text, authorityScanOnly = false) {
  const input = String(text ?? '');
  if (!input.includes('%')) return input;
  let out = '';
  let i = 0;
  let changed = false;
  while (i < input.length) {
    if (input.charCodeAt(i) !== 37 /* % */) {
      out += input[i];
      i += 1;
      continue;
    }
    let j = i + 1;
    let saw25 = false;
    while (j + 1 < input.length && input.charCodeAt(j) === 50 /* 2 */ && input.charCodeAt(j + 1) === 53 /* 5 */) {
      saw25 = true;
      j += 2;
    }
    if (isAsciiByteHexPair(input, j)) {
      const hex = input.slice(j, j + 2);
      if (!authorityScanOnly || isAuthorityScanSafeHex(hex)) {
        out += String.fromCharCode(Number.parseInt(hex, 16));
        i = j + 2;
        changed = true;
        continue;
      }
      if (saw25) {
        out += `%${hex}`;
        i = j + 2;
        changed = true;
        continue;
      }
    } else if (saw25) {
      out += '%';
      i = j;
      changed = true;
      continue;
    }
    out += input[i];
    i += 1;
  }
  return changed ? out : input;
}

function decodeAsciiPercentBounded(text, maxPasses = 3) {
  let cur = String(text || '');
  for (let pass = 0; pass < maxPasses; pass += 1) {
    const next = peelPercent25ChainOnce(cur, false);
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

function stripOuterQuotesAndTrim(raw) {
  let s = String(raw || '').trim();
  while (s.length >= 2) {
    const first = s.charAt(0);
    const last = s.charAt(s.length - 1);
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
  let s = decodeJsonUnicodeEscapesLinear(String(rawKey || ''));
  s = decodeAsciiPercentBounded(s, 3);
  return extractLastBracketSegment(s).trim();
}

function isAsciiLowerOrDigit(code) {
  return (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
}

function isAsciiUpper(code) {
  return code >= 65 && code <= 90;
}

function isAsciiLower(code) {
  return code >= 97 && code <= 122;
}

function normalizeIdentifierForSensitivity(text) {
  const s = String(text || '');
  if (s.length < 2) return s;
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const cur = s.charCodeAt(i);
    if (i > 0 && isAsciiUpper(cur)) {
      const prev = s.charCodeAt(i - 1);
      const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (isAsciiLowerOrDigit(prev) || (isAsciiUpper(prev) && isAsciiLower(next))) {
        out += '_';
      }
    }
    out += s[i];
  }
  return out;
}

function matchesSensitiveKeyPattern(candidate) {
  if (!candidate) return false;
  if (SENSITIVE_KEY_RE.test(candidate)) return true;
  const splitCamel = normalizeIdentifierForSensitivity(candidate);
  return splitCamel !== candidate && SENSITIVE_KEY_RE.test(splitCamel);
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
  if (matchesSensitiveKeyPattern(decoded)) return true;
  const rawTrimmed = String(rawKey || '').trim();
  return rawTrimmed !== decoded && matchesSensitiveKeyPattern(rawTrimmed);
}

function scrubAuthorityUserinfo(authority) {
  if (!authority) return authority;
  const decoded = authority.includes('%') ? decodeAsciiPercentBounded(authority, 3) : authority;
  const atIdx = decoded.lastIndexOf('@');
  if (atIdx <= 0) return authority;
  const userinfo = decoded.slice(0, atIdx);
  const hostPart = decoded.slice(atIdx + 1);
  if (userinfo === 'REDACTED' || userinfo === 'REDACTED:REDACTED') {
    return `${userinfo}@${hostPart}`;
  }
  const prefix = userinfo.includes(':') ? 'REDACTED:REDACTED@' : 'REDACTED@';
  return `${prefix}${hostPart}`;
}

function redactSchemeSeparatorsLinear(text) {
  return text.replace(EMBEDDED_SCHEME_AUTHORITY_RE, (full, sep, auth) => {
    const scrubbed = scrubAuthorityUserinfo(auth);
    return scrubbed === auth ? full : `${sep}${scrubbed}`;
  });
}

function redactLeadingSchemeRelative(text) {
  return text.replace(SCHEME_RELATIVE_AUTHORITY_RE, (full, lead, sep, auth) => {
    const scrubbed = scrubAuthorityUserinfo(auth);
    return scrubbed === auth ? full : `${lead}${sep}${scrubbed}`;
  });
}

function hasAnyAuthoritySeparator(text) {
  return text.includes('//') || text.includes('\\\\') || text.includes('/\\') || text.includes('\\/');
}

function decodeForAuthorityScan(text) {
  const input = String(text ?? '');
  if (!input.includes('%')) return input;
  // Peel arbitrary nested %25 chains and percent-encoded ASCII bytes except single %2F/%3F/%23/%5C/%20
  // so encoded delimiters inside userinfo do not truncate the authority token before '@'.
  let cur = input;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = peelPercent25ChainOnce(cur, true);
    if (next === cur) break;
    cur = next;
  }
  return cur.replace(
    /(^|[^A-Za-z0-9/\\])((?:%2[fF]|%5[cC]|\/|\\){2})/g,
    (full, lead, sep) => (sep.includes('%') ? `${lead}//` : full)
  );
}

const OPAQUE_ADDRESS_SCHEME_RE = /^(?:mailto|sip|sips|xmpp):/i;

function redactBareUserinfo(text) {
  if (!text || !text.includes('@')) return text;
  let working = text;
  if (working.includes('/') && working.includes(':')) {
    working = working.replace(OPAQUE_CHAIN_SLASH_USERINFO_RE, (full, lead, schemes, user, pass, host) => {
      if (user === 'REDACTED' && pass === 'REDACTED') return full;
      return `${lead}${schemes}REDACTED/REDACTED@${host}`;
    });
  }
  if (!working.includes(':')) return working;
  return working.replace(INLINE_KV_USERINFO_RE, (full, lead, token) => {
    const schemeMatch = OPAQUE_ADDRESS_SCHEME_RE.exec(token);
    const schemePrefix = schemeMatch ? schemeMatch[0] : '';
    const rest = schemePrefix ? token.slice(schemePrefix.length) : token;
    const atIdx = rest.lastIndexOf('@');
    if (atIdx <= 0) return full;
    const userPart = rest.slice(0, atIdx);
    if (schemePrefix && !userPart.includes(':')) {
      return full;
    }
    if (userPart === 'REDACTED' || userPart === 'REDACTED:REDACTED' || userPart === 'REDACTED/REDACTED') {
      return full;
    }
    return `${lead}${schemePrefix}REDACTED:REDACTED@${rest.slice(atIdx + 1)}`;
  });
}

function redactEmbeddedUserinfo(text) {
  if (!text) return text;
  // Pass 1: scrub raw text first so percent-encoded delimiters (%2F, %3F, %23, %5C, %20) stay inside userinfo.
  if (hasAnyAuthoritySeparator(text) && (text.includes('@') || text.includes('%'))) {
    const rawAfterRel = redactLeadingSchemeRelative(text);
    const rawAfterSchemes = redactSchemeSeparatorsLinear(rawAfterRel);
    if (rawAfterSchemes !== text) return rawAfterSchemes;
  }
  if (!text.includes('%')) return text;
  // Pass 2: peel %25 / : / @ and paired authority separators only, leaving single %2F/%3F/%23/%5C/%20 encoded.
  const working = decodeForAuthorityScan(text);
  if (!working.includes('@') || !hasAnyAuthoritySeparator(working)) return text;
  const afterRelative = redactLeadingSchemeRelative(working);
  const afterSchemes = redactSchemeSeparatorsLinear(afterRelative);
  return afterSchemes === working ? text : afterSchemes;
}

function looksLikeEncodedUrlToken(token) {
  if (!token.includes('%')) return false;
  const decoded = decodeAsciiPercentBounded(token, 3);
  if (decoded === token) return false;
  return (
    decoded.includes('=') ||
    (decoded.includes('@') &&
      (SCHEME_RELATIVE_PREFIX_RE.test(decoded) ||
        decoded.includes('://') ||
        decoded.includes(':\\\\') ||
        decoded.includes(':/\\') ||
        decoded.includes(':\\/')))
  );
}

function redactRawUrlToken(token, depth = 0) {
  if (depth > 3) return 'REDACTED';
  const eqIdx = token.indexOf('=');
  if (eqIdx > 0) {
    const rawKey = token.slice(0, eqIdx);
    const rawVal = token.slice(eqIdx + 1);
    if (isSensitiveKeyName(rawKey)) {
      return rawVal === 'REDACTED' ? token : `${rawKey}=REDACTED`;
    }
    if (
      rawVal &&
      (rawVal.includes('://') ||
        rawVal.includes('@') ||
        rawVal.includes('%') ||
        SCHEME_RELATIVE_PREFIX_RE.test(rawVal))
    ) {
      const nextVal = redactUrlParamValue(rawVal, depth + 1);
      return nextVal === rawVal ? token : `${rawKey}=${nextVal}`;
    }
    return token;
  }
  if (looksLikeEncodedUrlToken(token)) {
    return redactPercentEncodedParams(token, depth);
  }
  return token;
}

function redactRawQueryString(rawQuery, depth = 0) {
  if (!rawQuery || (!rawQuery.includes('=') && !rawQuery.includes('%') && !rawQuery.includes('@'))) {
    return rawQuery;
  }
  if (depth > 3) return 'REDACTED';
  const parts = rawQuery.split(/([&;])/);
  let changed = false;
  const mapped = parts.map((token, idx) => {
    if (idx % 2 === 1 || !token) return token;
    const eqIdx = token.indexOf('=');
    if (eqIdx > 0) {
      const rawVal = token.slice(eqIdx + 1);
      // Only pre-scrub query values with raw authority separators/at-signs here so `%2F` stays intact
      // before `URLSearchParams` decodes it; leave pure percent-encoded `k=v` strings to
      // `redactParsedSearchParams` so `URLSearchParams` preserves encoded `&`/`=` parameter boundaries.
      if (!hasAnyAuthoritySeparator(rawVal) && !rawVal.includes('@')) {
        return token;
      }
    }
    const nextToken = redactRawUrlToken(token, depth);
    if (nextToken !== token) changed = true;
    return nextToken;
  });
  return changed ? mapped.join('') : rawQuery;
}

function redactRawUrlParams(segment, depth = 0) {
  if (!segment || (!segment.includes('=') && !segment.includes('%'))) return segment;
  if (depth > 3) return 'REDACTED';
  const parts = segment.split(/([&;?/#,])/);
  let changed = false;
  const mapped = parts.map((token, idx) => {
    if (idx % 2 === 1 || !token) return token;
    const nextToken = redactRawUrlToken(token, depth);
    if (nextToken !== token) changed = true;
    return nextToken;
  });
  return changed ? mapped.join('') : segment;
}

function redactPercentEncodedParams(token, depth = 0) {
  if (depth > 3) return 'REDACTED';
  const decoded = decodeAsciiPercentBounded(token, 3);
  if (decoded === token) return token;
  const redacted = redactUrlSegment(decoded, depth + 1);
  if (redacted === decoded) return token;
  return encodeURIComponent(redacted);
}

function redactUrlSegment(segment, depth = 0) {
  if (!segment) return '';
  if (depth > 3) return 'REDACTED';
  const afterUserinfo = redactEmbeddedUserinfo(segment);
  return redactRawUrlParams(afterUserinfo, depth);
}

function looksLikeUrlOrSchemeRelative(candidate) {
  const trimmed = candidate.trim();
  return URL_SCHEME_PREFIX_RE.test(trimmed) || SCHEME_RELATIVE_PREFIX_RE.test(trimmed);
}

/**
 * Redacts a single URL query parameter value (which may itself be a nested URL or percent-encoded KV string).
 *
 * @param {string} val
 * @param {number} [depth=0]
 * @returns {string}
 */
export function redactUrlParamValue(val, depth = 0) {
  if (typeof val !== 'string' || !val) return String(val || '');
  if (depth > 3) return 'REDACTED';
  const trimmed = val.trim();
  if (looksLikeUrlOrSchemeRelative(trimmed)) {
    return redactUrlInternal(trimmed, depth + 1);
  }
  const rawScrubbed = redactEmbeddedUserinfo(trimmed);
  if (rawScrubbed !== trimmed) {
    return redactUrlInternal(rawScrubbed, depth + 1);
  }
  const decoded = trimmed.includes('%') ? decodeAsciiPercentBounded(trimmed, 3) : trimmed;
  if (looksLikeUrlOrSchemeRelative(decoded)) {
    return redactUrlInternal(decoded, depth + 1);
  }
  if (decoded.includes('://') || decoded.includes('@') || decoded.includes('=') || val.includes('%')) {
    const scrubbed = redactUrlSegment(decoded, depth + 1);
    if (scrubbed !== decoded) return scrubbed;
    const bareScrubbed = redactBareUserinfo(decoded);
    return bareScrubbed === decoded ? val : bareScrubbed;
  }
  return val;
}

function buildRedactedSearchString(searchParamsEntries, depth) {
  let queryChanged = false;
  const nextEntries = searchParamsEntries.map(([key, val]) => {
    const decKey = key.includes('%') ? decodeKeyForSensitivity(key) : key;
    if (decKey.includes('=')) {
      const eqIdx = decKey.indexOf('=');
      const subKey = decKey.slice(0, eqIdx);
      if (isSensitiveKeyName(subKey)) {
        queryChanged = true;
        return [subKey, 'REDACTED'];
      }
    }
    if (isSensitiveKeyName(key)) {
      if (val !== 'REDACTED') {
        queryChanged = true;
        return [key, 'REDACTED'];
      }
      return [key, val];
    }
    if (
      val &&
      (val.includes('://') || val.includes('@') || val.includes('=') || val.includes('%') || SCHEME_RELATIVE_PREFIX_RE.test(val))
    ) {
      const nextVal = redactUrlParamValue(val, depth);
      if (nextVal !== val) {
        queryChanged = true;
        return [key, nextVal];
      }
    }
    return [key, val];
  });
  return queryChanged ? new URLSearchParams(nextEntries).toString() : null;
}

function hasInspectableUrlChars(part) {
  return Boolean(
    part && (part.includes('%') || part.includes('=') || part.includes('@') || part.includes('://') || part.includes(':\\'))
  );
}

function redactUrlInternal(rawUrl, depth = 0) {
  if (typeof rawUrl !== 'string') return '';
  const input = String(rawUrl);
  if (!input.trim()) return '';
  if (depth > 3) return 'REDACTED';
  // Decode JSON \uXXXX escapes before WHATWG ASCII tab/CR/LF stripping and authority scanning.
  const unicodeDecoded = input.includes('\\u') ? decodeJsonUnicodeEscapesLinear(input) : input;
  const cleaned = unicodeDecoded.replace(/[\t\r\n]+/g, '').trim();
  if (!cleaned) return '';

  const decodedLead = cleaned.includes('%') ? decodeAsciiPercentBounded(cleaned, 3) : cleaned;
  if (SCHEME_RELATIVE_PREFIX_RE.test(cleaned) || SCHEME_RELATIVE_PREFIX_RE.test(decodedLead)) {
    const baseStr = SCHEME_RELATIVE_PREFIX_RE.test(cleaned) ? cleaned : decodedLead;
    return redactUrlSegment(baseStr, depth);
  }

  // Only pre-scrub embedded authority userinfo BEFORE query/hash delimiters so percent-encoded
  // nested URLs inside `?next=` stay stably processed (and idempotently re-encoded) via URL.parse.
  const qIdx = cleaned.indexOf('?');
  const hIdx = cleaned.indexOf('#');
  const headEnd =
    qIdx === -1 ? (hIdx === -1 ? cleaned.length : hIdx) : hIdx === -1 ? qIdx : Math.min(qIdx, hIdx);
  const headPart = cleaned.slice(0, headEnd);
  const preScrubbedHead = redactEmbeddedUserinfo(headPart);
  if (preScrubbedHead !== headPart) {
    return redactUrlInternal(`${preScrubbedHead}${cleaned.slice(headEnd)}`, depth + 1);
  }

  const rawQuery = qIdx !== -1 ? cleaned.slice(qIdx + 1, hIdx === -1 ? cleaned.length : hIdx) : '';
  const scrubbedRawQuery = rawQuery ? redactRawQueryString(rawQuery, depth) : '';
  const workingUrl =
    scrubbedRawQuery !== rawQuery
      ? `${cleaned.slice(0, qIdx + 1)}${scrubbedRawQuery}${hIdx === -1 ? '' : cleaned.slice(hIdx)}`
      : cleaned;

  const parsed = URL.parse(workingUrl);
  if (!parsed) {
    if (decodedLead !== cleaned && URL.parse(decodedLead)) {
      return redactUrlInternal(decodedLead, depth + 1);
    }
    return redactUrlSegment(decodedLead, depth);
  }
  if (parsed.origin === 'null' && parsed.protocol !== 'file:') {
    const segScrubbed = redactUrlSegment(workingUrl, depth);
    const bareScrubbed = redactBareUserinfo(segScrubbed);
    if (bareScrubbed !== segScrubbed) return bareScrubbed;
    if (segScrubbed.includes('%')) {
      const decOpaque = decodeAsciiPercentBounded(segScrubbed, 3);
      if (decOpaque !== segScrubbed) {
        const decBare = redactBareUserinfo(redactUrlSegment(decOpaque, depth + 1));
        if (decBare !== decOpaque) return decBare;
      }
    }
    return segScrubbed;
  }
  if (parsed.username) parsed.username = 'REDACTED';
  if (parsed.password) parsed.password = 'REDACTED';
  if (hasInspectableUrlChars(parsed.pathname)) {
    const nextPath = redactUrlSegment(parsed.pathname, depth + 1);
    if (nextPath !== parsed.pathname) {
      parsed.pathname = nextPath;
      if (parsed.pathname !== nextPath) {
        return redactUrlSegment(cleaned, depth);
      }
    }
  }
  if (parsed.search) {
    const nextSearch = buildRedactedSearchString(Array.from(parsed.searchParams.entries()), depth);
    if (nextSearch !== null) {
      parsed.search = nextSearch;
    }
  }
  if (hasInspectableUrlChars(parsed.hash)) {
    const nextHash = redactUrlSegment(parsed.hash, depth + 1);
    if (nextHash !== parsed.hash) {
      parsed.hash = nextHash;
    }
  }
  return parsed.href;
}

/**
 * Redacts embedded credentials and sensitive query/path/fragment parameters from a URL string in linear time `O(N)`.
 * Note: opaque `mailto:user@host` addresses without authority separators (`//`) are intentionally preserved.
 *
 * @param {string} rawUrl
 * @returns {string}
 */
export function redactUrl(rawUrl) {
  return redactUrlInternal(rawUrl, 0);
}

function readSafePlainEntries(obj) {
  try {
    return Object.entries(obj);
  } catch {
    // Fail closed when a hostile getter throws during property enumeration (never echo getter error text).
    return null;
  }
}

function failClosedObjectMask(obj) {
  try {
    return Object.fromEntries(Object.keys(obj).map((k) => [k, REDACTED_MASK]));
  } catch {
    return REDACTED_MASK;
  }
}

/**
 * Replaces every non-empty string value in a plain key-value map with `REDACTED_MASK`.
 *
 * @param {unknown} mapObj
 * @returns {Record<string, string>}
 */
export function maskSecretMap(mapObj) {
  if (!isPlainObject(mapObj)) return {};
  const entries = readSafePlainEntries(mapObj);
  if (!entries) {
    const masked = failClosedObjectMask(mapObj);
    return typeof masked === 'object' && masked !== null ? masked : {};
  }
  return Object.fromEntries(
    entries.map(([k, v]) => [k, typeof v === 'string' && v.length > 0 ? REDACTED_MASK : ''])
  );
}

function isUrlOrEncodedUrlArg(value) {
  const trimmed = value.replace(/[\t\r\n]+/g, '').trim();
  if (!trimmed) return false;
  if (looksLikeUrlOrSchemeRelative(trimmed)) return true;
  if (!trimmed.includes('%')) return false;
  const decoded = decodeAsciiPercentBounded(trimmed, 3);
  return looksLikeUrlOrSchemeRelative(decoded);
}

function isNonSensitiveSingleDashLongFlag(flag, attachedVal) {
  if (!flag || !attachedVal) return false;
  const firstChar = attachedVal.charAt(0);
  if (firstChar === '"' || firstChar === "'" || firstChar === '=' || firstChar === ':') return false;
  if (flag === '-H') {
    // `-H` attached is only a curl header when it contains `:` or quotes (never `-Host`, `-Help`).
    return !attachedVal.includes(':');
  }
  const combined = `${flag.slice(1)}${attachedVal}`;
  const eqIdx = combined.indexOf('=');
  const word = eqIdx === -1 ? combined : combined.slice(0, eqIdx);
  if (word.includes(':')) return false;
  if (isSensitiveKeyName(word)) return false;
  if (eqIdx !== -1) {
    // For `-b<cookie>=<val>`, only preserve if `word` is a known benign flag or camelCase/snake_case option name.
    if (flag === '-b') {
      const lowerWord = word.toLowerCase();
      return (
        BENIGN_SINGLE_DASH_LONG_FLAGS.has(lowerWord) ||
        /^[a-z]{2,}[A-Z][A-Za-z0-9]*$/.test(word) ||
        /^[a-zA-Z][a-zA-Z0-9]*_[a-zA-Z0-9_]+$/.test(word)
      );
    }
    return /^[a-zA-Z][a-zA-Z0-9._-]+$/.test(word);
  }
  // 2-character single-dash flags (`-ui`, `-up`, `-pr`, `-bg`, `-p2`, `-u2`)
  if (attachedVal.length === 1 && /^[a-zA-Z0-9]$/.test(attachedVal)) return true;
  if (BENIGN_SINGLE_DASH_LONG_FLAGS.has(word.toLowerCase())) return true;
  // Benign camelCase (`-useTls`, `-baseUrl`) or snake_case (`-port_num`) non-sensitive option flags
  if (/^[a-z]{2,}[A-Z][A-Za-z0-9]*$/.test(word)) return true;
  if (/^[a-zA-Z][a-zA-Z0-9]*_[a-zA-Z0-9_]+$/.test(word)) return true;
  return false;
}

function replaceInlineCliFlagMatch(full, lead, flag, sep, val) {
  if (stripOuterQuotesAndTrim(val) === 'REDACTED') return full;
  return `${lead}${flag}${sep}REDACTED`;
}

function replaceInlineLongCliFlagMatch(full, lead, flag, sep, val) {
  const flagName = flag.replace(/^-+/, '');
  if (flagName.length < 2) return full;
  if (!SENSITIVE_ARG_FLAG_RE.test(flag) && !isSensitiveKeyName(flagName)) {
    return full;
  }
  if (stripOuterQuotesAndTrim(val) === 'REDACTED') return full;
  return `${lead}${flag}${sep}REDACTED`;
}

function redactInlineSensitiveCliFlags(text) {
  const afterShortEq = text.replace(INLINE_SHORT_CLI_FLAG_EQ_RE, replaceInlineCliFlagMatch);
  const afterShortWs = afterShortEq.replace(INLINE_SHORT_CLI_FLAG_WS_RE, replaceInlineCliFlagMatch);
  const afterLongEq = afterShortWs.replace(INLINE_LONG_CLI_FLAG_EQ_RE, replaceInlineLongCliFlagMatch);
  const afterLongWs = afterLongEq.replace(INLINE_LONG_CLI_FLAG_WS_RE, replaceInlineLongCliFlagMatch);
  return afterLongWs.replace(INLINE_SENSITIVE_CLI_SHORT_ATTACHED_RE, (full, lead, flag, val) => {
    if (stripOuterQuotesAndTrim(val) === 'REDACTED') return full;
    if (isNonSensitiveSingleDashLongFlag(flag, val)) return full;
    return `${lead}${flag}REDACTED`;
  });
}

/**
 * Redacts credentials inside a single CLI argument string (URLs, encoded URLs, sensitive `key=value`, `Header: value`, or auth schemes).
 *
 * @param {string} arg
 * @returns {string}
 */
export function redactCliArgValue(arg) {
  if (typeof arg !== 'string' || !arg) return '';
  if (isUrlOrEncodedUrlArg(arg)) {
    return redactUrl(arg);
  }
  const shortMatch = SENSITIVE_SHORT_FLAG_VALUE_RE.exec(arg) || SENSITIVE_SHORT_FLAG_WS_ONLY_RE.exec(arg);
  if (shortMatch) {
    const [, flag, ws, val = ''] = shortMatch;
    if (ws.length > 0 || !isNonSensitiveSingleDashLongFlag(flag, val)) {
      return `${flag}${ws}REDACTED`;
    }
  }
  const kvMatch = SENSITIVE_ARG_KV_RE.exec(arg);
  if (kvMatch) {
    const [, rawKey, sep, rawVal] = kvMatch;
    const strippedKey = rawKey.replace(/^-+/, '');
    if (SENSITIVE_ARG_FLAG_RE.test(rawKey) || isSensitiveKeyName(strippedKey)) {
      return `${rawKey}${sep}REDACTED`;
    }
    const unwrappedVal = stripOuterQuotesAndTrim(rawVal);
    if (isUrlOrEncodedUrlArg(unwrappedVal)) {
      const redactedUrlVal = redactUrl(unwrappedVal);
      const parsedOrig = URL.parse(unwrappedVal);
      if (parsedOrig && redactedUrlVal === parsedOrig.href && !parsedOrig.username && !parsedOrig.password) {
        return arg;
      }
      return `${rawKey}${sep}${redactedUrlVal}`;
    }
    if (AUTH_SCHEME_VALUE_RE.test(unwrappedVal)) {
      return `${rawKey}${sep}REDACTED`;
    }
    const hdrMatch = HEADER_VALUE_KV_RE.exec(unwrappedVal);
    if (hdrMatch && (isSensitiveKeyName(hdrMatch[1]) || AUTH_SCHEME_VALUE_RE.test(hdrMatch[2].trim()))) {
      return `${rawKey}${sep}REDACTED`;
    }
  }
  if (AUTH_SCHEME_VALUE_RE.test(arg.trim())) {
    return 'REDACTED';
  }
  let nextArg = arg;
  if (nextArg.includes('-')) {
    nextArg = redactInlineSensitiveCliFlags(nextArg);
  }
  if (hasAnyAuthoritySeparator(nextArg) || nextArg.includes('?') || nextArg.includes('&') || nextArg.includes('%')) {
    return redactUrlSegment(nextArg, 0);
  }
  return nextArg;
}

function isSensitiveArgFlag(arg) {
  const trimmed = arg.trim();
  if (!trimmed || trimmed.includes('=')) return false;
  if (SENSITIVE_SHORT_FLAG_EXACT_RE.test(trimmed)) return true;
  if (SENSITIVE_ARG_FLAG_RE.test(trimmed)) return true;
  if (/^--?[a-z0-9][a-z0-9._-]*$/i.test(trimmed)) {
    const flagName = trimmed.replace(/^-+/, '');
    if (flagName.length >= 2 && isSensitiveKeyName(flagName)) return true;
  }
  return false;
}

function safeCoerceArgItem(item) {
  if (item === null || item === undefined) return '';
  if (typeof item === 'string') return item;
  if (typeof item === 'number' || typeof item === 'boolean' || typeof item === 'bigint') {
    return String(item);
  }
  return REDACTED_MASK;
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
  for (let i = 0; i < args.length; i += 1) {
    let rawItem;
    try {
      rawItem = args[i];
    } catch {
      redactNext = false;
      out.push(REDACTED_MASK);
      continue;
    }
    const str = safeCoerceArgItem(rawItem);
    if (str === REDACTED_MASK) {
      redactNext = false;
      out.push(REDACTED_MASK);
      continue;
    }
    if (redactNext) {
      redactNext = false;
      out.push(str ? 'REDACTED' : '');
      continue;
    }
    if (isSensitiveArgFlag(str)) {
      redactNext = true;
      out.push(str);
      continue;
    }
    out.push(redactCliArgValue(str));
  }
  return out;
}

function redactExtensionValue(value, depth = 0, seen = new WeakSet()) {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'boolean' ||
    typeof value === 'number' ||
    typeof value === 'bigint'
  ) {
    return value;
  }
  if (typeof value === 'string') {
    if (AUTH_SCHEME_VALUE_RE.test(value.trim())) return REDACTED_MASK;
    return redactCliArgValue(value);
  }
  if (typeof value !== 'object') {
    return REDACTED_MASK;
  }
  // Fail closed past max nesting depth or on cyclic references.
  if (depth > 6 || _ReflectApply(_WeakSetProtoHas, seen, [value])) {
    return REDACTED_MASK;
  }
  _ReflectApply(_WeakSetProtoAdd, seen, [value]);
  if (Array.isArray(value)) {
    try {
      return value.map((item) => redactExtensionValue(item, depth + 1, seen));
    } catch {
      return REDACTED_MASK;
    }
  }
  if (isPlainObject(value)) {
    const entries = readSafePlainEntries(value);
    if (!entries) {
      return failClosedObjectMask(value);
    }
    return Object.fromEntries(
      entries.map(([k, v]) => {
        if (isSensitiveKeyName(k)) {
          return [k, typeof v === 'string' ? (v.length > 0 ? REDACTED_MASK : '') : REDACTED_MASK];
        }
        return [k, redactExtensionValue(v, depth + 1, seen)];
      })
    );
  }
  // Fail closed for all non-plain objects (URL, Map, Set, URLSearchParams, Buffer, Error, RegExp, class instances).
  return REDACTED_MASK;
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
  const entries = readSafePlainEntries(spec);
  if (!entries) {
    const masked = failClosedObjectMask(spec);
    return typeof masked === 'object' && masked !== null ? masked : {};
  }
  const seen = new WeakSet();
  _ReflectApply(_WeakSetProtoAdd, seen, [spec]);
  return Object.fromEntries(
    entries.map(([k, v]) => {
      if (k === 'env' && isPlainObject(v)) {
        return ['env', maskSecretMap(v)];
      }
      if (k === 'headers' && isPlainObject(v)) {
        return ['headers', maskSecretMap(v)];
      }
      if ((k === 'url' || k === 'serverUrl') && typeof v === 'string') {
        return [k, redactUrl(v)];
      }
      if (k === 'args' && Array.isArray(v)) {
        return ['args', redactArgsList(v)];
      }
      if (isSensitiveKeyName(k)) {
        return [k, typeof v === 'string' ? (v.length > 0 ? REDACTED_MASK : '') : REDACTED_MASK];
      }
      return [k, redactExtensionValue(v, 0, seen)];
    })
  );
}

function tryClassifyStructuredHostDiagnostic(input) {
  if (!input || typeof input !== 'object') return null;
  const diagCode = readSafeOwnDataProp(input, 'code');
  const diagCategory = readSafeOwnDataProp(input, 'category');
  if (typeof diagCode === 'string' && isAllowlistedDiagnosticCode(diagCode)) {
    const code = diagCode.trim();
    const rawCat = typeof diagCategory === 'string' ? diagCategory.trim() : '';
    const category = ALLOWED_DIAGNOSTIC_CATEGORIES.has(rawCat) ? rawCat : inferCategoryFromCode(code);
    const safeSummary = _ReflectApply(_MapProtoGet, DIAGNOSTIC_SAFE_SUMMARIES_MAP, [code]) || code;
    return Object.freeze({
      code,
      category,
      safeSummary,
    });
  }
  return null;
}

function tryExtractAllowlistedCode(trimmedCode, trimmedRaw) {
  if (isAllowlistedDiagnosticCode(trimmedCode)) return trimmedCode;
  if (isAllowlistedDiagnosticCode(trimmedRaw)) return trimmedRaw;
  const embeddedErrCode = /(?:^|[\s:(\[])(ERR_[A-Z0-9_]{2,64})(?=$|[\s:)\],;])/.exec(trimmedRaw);
  if (embeddedErrCode && isAllowlistedDiagnosticCode(embeddedErrCode[1])) {
    return embeddedErrCode[1];
  }
  return null;
}

function classifyHttpStatusCode(combined) {
  const httpMatch = RAW_HTTP_STATUS_RE.exec(combined);
  if (!httpMatch) return null;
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

function classifyByPattern(errName, combined) {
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
  return null;
}

/**
 * Normalizes an Extenra v6.0.0 `HostDiagnostic` object or error into a safe closed-allowlist summary.
 * Never echoes arbitrary `ERR_*` tokens or raw free-text error messages.
 *
 * @param {unknown} input
 * @param {string} [fallbackCode='ERR_UNKNOWN']
 * @returns {Readonly<{ code: string, category: string, safeSummary: string }>}
 */
export function classifyDiagnostic(input, fallbackCode = 'ERR_UNKNOWN') {
  const safeFallback = isAllowlistedDiagnosticCode(fallbackCode) ? String(fallbackCode).trim() : 'ERR_UNKNOWN';

  const structured = tryClassifyStructuredHostDiagnostic(input);
  if (structured) return structured;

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
  const allowlistedCode = tryExtractAllowlistedCode(trimmedCode, trimmedRaw);
  if (allowlistedCode) {
    return Object.freeze({
      code: allowlistedCode,
      category: inferCategoryFromCode(allowlistedCode),
      safeSummary: allowlistedCode,
    });
  }

  if (errName === 'AbortError' || errName === 'TimeoutError') {
    return Object.freeze({
      code: errName === 'AbortError' ? 'ERR_ABORTED' : 'ERR_TIMEOUT',
      category: 'timeout',
      safeSummary: errName === 'AbortError' ? 'Request aborted' : 'Request timed out',
    });
  }

  const combined = `${errName} ${trimmedRaw}`;
  return (
    classifyHttpStatusCode(combined) ||
    classifyByPattern(errName, combined) ||
    Object.freeze({
      code: safeFallback,
      category: 'internal',
      safeSummary: trimmedRaw ? 'Operation failed (details redacted)' : '',
    })
  );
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
 * Never echoes arbitrary free-text error strings or unallowlisted `ERR_*` tokens;
 * returns only allowlisted error codes or fixed safe diagnostic summaries.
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
