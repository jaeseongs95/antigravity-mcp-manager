/**
 * AUTO-GENERATED AddonManifest.v3 Renderer Entry (`bundle/addon-renderer.js`).
 * Source of truth: `src/adapters/antigravity/renderer/*.mjs` (run `npm run build:renderer`).
 *
 * Executed by Extenra (`extenra`, v4.0.0+, Desktop & Remote Web) as
 * `(function(addonHost){ ... })(__addonHandle)` with `AddonContextV3` (`apiVersion: 3`).
 * ZERO unsafe DOM sinks, ZERO direct DOM scraping, 100% 3-Tier API-First.
 */

(function (addonHost) {
  'use strict';

  if (!addonHost || addonHost.apiVersion !== 3 || !addonHost.ui || !addonHost.storage || !addonHost.lifecycle) {
    return;
  }

  // --- module: core/model.mjs ---
  /**
   * Domain constants, error codes, and transport types (`src/core/model.mjs`).
   * 100% vendor-independent and runtime-agnostic (zero Node/DOM/host imports).
   */

  const TRANSPORT_KINDS = Object.freeze({
    STDIO: 'stdio',
    STREAMABLE_HTTP: 'streamable_http',
    LEGACY_SSE: 'legacy_sse',
  });

  const ERROR_CODES = Object.freeze({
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

  const FORBIDDEN_OBJECT_KEYS = Object.freeze(
    new Set(['__proto__', 'constructor', 'prototype'])
  );

  /**
   * Environment variables that hijack dynamic linkers, interpreters, or command resolution.
   * Hard-blocked or flagged before persistence.
   */
  const DANGEROUS_ENV_KEYS = Object.freeze(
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

  const CAUTION_ENV_KEYS = Object.freeze(new Set(['PATH']));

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
  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }

  /**
   * Creates a prototype-free dictionary object (`Object.create(null)`).
   *
   * @returns {Record<string, unknown>}
   */
  function createSafeRecord() {
    return Object.create(null);
  }

  // --- module: core/sha256.mjs ---
  /**
   * Standard Web Crypto API SHA-256 over UTF-8 (`src/core/sha256.mjs`).
   * Uses runtime-standard `TextEncoder` + `globalThis.crypto.subtle.digest('SHA-256', ...)`
   * (available natively in Node 24+, Deno, Bun, and modern browsers) with zero hand-rolled
   * cryptography and zero `node:*` imports.
   */

  const UTF8_ENCODER = new TextEncoder();

  /**
   * Computes the lowercase hexadecimal SHA-256 digest of a UTF-8 string using Web Crypto.
   *
   * @param {string} input
   * @returns {Promise<string>}
   */
  async function sha256Hex(input) {
    const bytes = UTF8_ENCODER.encode(String(input ?? ''));
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // --- module: core/ports.mjs ---
  /**
   * Hexagonal Port Contracts (`src/core/ports.mjs`).
   * Pure JSDoc & structural contract validators; zero vendor/runtime dependencies.
   */

  /**
   * @typedef {Object} ConfigReadResult
   * @property {boolean} exists
   * @property {string} rawText
   * @property {string|null} sha256
   * @property {string} displayPath
   */

  /**
   * @typedef {Object} ConfigWriteRequest
   * @property {string} rawText
   * @property {string|null} expectedSha256
   */

  /**
   * @typedef {Object} ConfigWriteResult
   * @property {boolean} ok
   * @property {string} [code]
   * @property {string} [error]
   * @property {string|null} [sha256]
   * @property {string|null} [actualSha256]
   */

  /**
   * @typedef {Object} ConfigStorePort
   * @property {() => Promise<ConfigReadResult>} readGlobalConfig
   * @property {(req: ConfigWriteRequest) => Promise<ConfigWriteResult>} writeGlobalConfig
   * @property {() => Promise<Array<{ pluginName: string, pluginDir: string, rawText: string, displayPath: string }>>} readPluginConfigs
   * @property {() => Promise<{ exists: boolean, rawText: string, displayPath: string }>} readLegacyConfig
   * @property {() => boolean} [supportsHostRefresh]
   * @property {() => Promise<{ ok: boolean, supported?: boolean, hostRefreshed?: boolean, hostRefreshReason?: string|null, code?: string, error?: string }>} [refreshGlobalConfig]
   * @property {() => boolean} [supportsServerRefresh]
   * @property {(req: { serverName: string }) => Promise<{ ok: boolean, supported?: boolean, serverName?: string, hostRefreshed?: boolean, hostRefreshReason?: string|null, fallbackUsed?: boolean, code?: string, error?: string }>} [refreshServer]
   * @property {() => Promise<{ ok: boolean, code?: string, error?: string, sha256?: string|null }>} [restoreLastBackup]
   */

  /**
   * @typedef {Object} ConfigDialectPort
   * @property {string} serversRootKey
   * @property {string} primaryUrlKey
   * @property {string[]} acceptedUrlKeys
   * @property {boolean} supportsNativeDisabled
   * @property {boolean} supportsDisabledTools
   */

  /**
   * @typedef {Object} RuntimeInspectorPort
   * @property {(workspaceUris?: string[]) => Promise<{ available: boolean, isLoading?: boolean, servers: Record<string, { status: string, toolCount: number, toolNames?: string[], error: string|null, hasAuthToken: boolean, needsAuth?: boolean }>, plugins: Array<{ name: string, dir: string, disabled: boolean, isGlobal: boolean, mcpServerNames: string[] }> }>} inspectRuntime
   */

  /**
   * @typedef {Object} McpOAuthPort
   * @property {() => boolean} [supportsOAuth]
   * @property {(req: { serverName: string, openBrowser?: boolean, mode?: string }) => Promise<{ ok: boolean, serverName?: string, mode?: string|null, authUrl?: string|null, opened?: boolean, code?: string, error?: string }>} startOAuthSignIn
   * @property {(req: { serverName: string, authorizationCode: string }) => Promise<{ ok: boolean, serverName?: string, hostRefreshed?: boolean, hostRefreshReason?: string|null, code?: string, error?: string }>} completeOAuthSignIn
   * @property {(req: { serverName: string, account?: string }) => Promise<{ ok: boolean, serverName?: string, hostRefreshed?: boolean, hostRefreshReason?: string|null, code?: string, error?: string }>} disconnectOAuth
   */

  const DEFAULT_GENERIC_DIALECT = Object.freeze({
    serversRootKey: 'mcpServers',
    primaryUrlKey: 'url',
    acceptedUrlKeys: Object.freeze(['url', 'serverUrl']),
    supportsNativeDisabled: true,
    supportsDisabledTools: true,
  });

  /**
   * Validates that an object implements the required `ConfigStorePort` read/write methods.
   *
   * @param {unknown} store
   * @returns {void}
   */
  function assertConfigStorePort(store) {
    if (!store || typeof store.readGlobalConfig !== 'function' || typeof store.writeGlobalConfig !== 'function') {
      throw new TypeError('ConfigStorePort requires readGlobalConfig() and writeGlobalConfig()');
    }
  }

  // --- module: core/secret-redactor.mjs ---
  /**
   * Secret Redaction & Masking (`src/core/secret-redactor.mjs`).
   * Ensures env values, header values, URL credentials, OAuth tokens, and JWTs
   * never leak in redacted DTOs, UI surfaces, or error diagnostics.
   *
   * Uses a single-pass quote-aware structural scanner (O(N), monotonic cursor,
   * zero backtracking regexes) so quoted literals, nested JSON escapes,
   * multi-parameter auth headers, and URL credentials never desynchronize.
   */


  const REDACTED_MASK = '••••••••';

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
  function redactUrl(rawUrl) {
    return redactUrlInternal(rawUrl, 0);
  }

  /**
   * Replaces every non-empty string value in a plain key-value map with `REDACTED_MASK`.
   *
   * @param {unknown} mapObj
   * @returns {Record<string, string>}
   */
  function maskSecretMap(mapObj) {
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
  function redactServerSpec(spec) {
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
  function redactErrorMessage(message) {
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
  function sanitizeJsonParseErrorMessage(err) {
    const raw = String(err?.message || err || 'Invalid JSON');
    const withoutExcerpt = stripJsonSyntaxExcerpt(raw);
    return redactErrorMessage(withoutExcerpt).trim() || 'Invalid JSON';
  }

  // --- module: core/collision-detector.mjs ---
  /**
   * Server Name Collision Detector (`src/core/collision-detector.mjs`).
   * Detects exact & case-insensitive duplicates inside global scope and across plugin scopes.
   */

  /**
   * @typedef {object} CollisionReport
   * @property {Array<{ existingName: string, conflictingName: string }>} globalCaseDuplicates
   * @property {Array<{ serverName: string, globalName: string, pluginName: string, pluginDir: string, exactMatch: boolean }>} pluginCollisions
   */

  /**
   * Detects case-insensitive duplicates inside global servers and collisions against plugin servers.
   *
   * @param {string[]} [globalServerNames=[]]
   * @param {Array<{ name?: string, pluginName?: string, pluginDir?: string }>} [pluginServers=[]]
   * @returns {CollisionReport}
   */
  function detectCollisions(globalServerNames = [], pluginServers = []) {
    const globalCaseDuplicates = [];
    const seenGlobal = new Map();

    for (const name of globalServerNames) {
      const lower = String(name).toLowerCase();
      if (seenGlobal.has(lower)) {
        globalCaseDuplicates.push({
          existingName: seenGlobal.get(lower),
          conflictingName: name,
        });
      } else {
        seenGlobal.set(lower, name);
      }
    }

    const pluginCollisions = [];
    for (const entry of pluginServers) {
      const lower = String(entry.name || '').toLowerCase();
      if (seenGlobal.has(lower)) {
        pluginCollisions.push({
          serverName: entry.name,
          globalName: seenGlobal.get(lower),
          pluginName: entry.pluginName,
          pluginDir: entry.pluginDir,
          exactMatch: seenGlobal.get(lower) === entry.name,
        });
      }
    }

    return {
      globalCaseDuplicates,
      pluginCollisions,
    };
  }

  /**
   * Finds an existing server name colliding case-insensitively with `candidateName`, ignoring `ignoreName`.
   *
   * @param {string[]} existingNames
   * @param {string} candidateName
   * @param {string | null} [ignoreName=null]
   * @returns {string | null}
   */
  function findCaseInsensitiveConflict(existingNames, candidateName, ignoreName = null) {
    const targetLower = String(candidateName || '').toLowerCase();
    const ignoreLower = ignoreName ? String(ignoreName).toLowerCase() : null;
    for (const existing of existingNames) {
      if (ignoreName && existing === ignoreName) continue;
      if (ignoreLower && existing.toLowerCase() === ignoreLower && existing === ignoreName) continue;
      if (existing.toLowerCase() === targetLower) {
        return existing;
      }
    }
    return null;
  }

  // --- module: core/validator.mjs ---
  /**
   * Non-Executing Static Validator for MCP Server Names & Specs (`src/core/validator.mjs`).
   * Enforces Stdio & Streamable HTTP invariants, blocks prototype pollution,
   * rejects dangerous env overrides, and blocks plaintext HTTP credentials on non-loopback hosts.
   */


  const SERVER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
  const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
  const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
  const SENSITIVE_HEADER_RE = /^(authorization|proxy-authorization|x-api-key|api-key|x-auth-token|cookie)$/i;
  const RAW_URL_FORBIDDEN_CHAR_RE = /[\x00-\x20\x7f-\x9f\s\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/;
  const HEADER_VALUE_CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/;
  const COMMAND_CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u061c\u180e\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/;
  const ARG_CONTROL_RE = /[\r\n\0\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/;

  /**
   * Returns `true` when `hostname` resolves to a local loopback address (`localhost`, `127.0.0.1`, or `::1`).
   *
   * @param {string} hostname
   * @returns {boolean}
   */
  function isLoopbackHostname(hostname) {
    const clean = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
  }

  /**
   * Normalizes and validates an OAuth authorization URL (`https:` or loopback `http:`, no embedded credentials).
   *
   * @param {unknown} rawUrl
   * @returns {string | null}
   */
  function normalizeSafeOAuthUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return null;
    if (RAW_URL_FORBIDDEN_CHAR_RE.test(rawUrl)) return null;
    const parsed = URL.parse(rawUrl);
    if (!parsed || parsed.username || parsed.password) return null;
    if (parsed.protocol === 'https:') return parsed.href;
    if (parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname)) {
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
  function isSafeOAuthUrl(rawUrl) {
    return normalizeSafeOAuthUrl(rawUrl) !== null;
  }

  /**
   * Returns `true` when `rawUrl` parses cleanly and its pathname ends with `/sse`.
   *
   * @param {string} rawUrl
   * @returns {boolean}
   */
  function isLegacySseUrl(rawUrl) {
    const parsed = URL.parse(rawUrl);
    return parsed !== null && /\/sse\/?$/i.test(parsed.pathname);
  }

  /**
   * Validates an MCP server identifier against naming, whitespace, and prototype-pollution rules.
   *
   * @param {unknown} name
   * @returns {{ ok: boolean, errors: string[] }}
   */
  function validateServerName(name) {
    const errors = [];
    if (typeof name !== 'string' || !name.trim()) {
      errors.push('Server name is required.');
      return { ok: false, errors };
    }
    const trimmed = name.trim();
    if (trimmed !== name) {
      errors.push('Server name must not have leading or trailing whitespace.');
    }
    if (FORBIDDEN_OBJECT_KEYS.has(trimmed)) {
      errors.push(`Forbidden server name "${trimmed}".`);
    }
    if (!SERVER_NAME_RE.test(trimmed)) {
      errors.push('Server name must start with alphanumeric and contain only A-Z, a-z, 0-9, ".", "_", "-" (max 64 chars).');
    }
    return { ok: errors.length === 0, errors };
  }

  /**
   * Extracts `url` or `serverUrl` from a server spec and flags conflicting dual values.
   *
   * @param {unknown} spec
   * @returns {{ url: unknown, key: 'url' | 'serverUrl' | 'conflict' | null, conflict?: boolean }}
   */
  function extractUrlFromSpec(spec) {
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

  function validateEnvMap(env, errors, warnings) {
    if (!isPlainObject(env)) {
      errors.push('"env" must be an object mapping string keys to string values.');
      return;
    }
    for (const [k, v] of Object.entries(env)) {
      if (FORBIDDEN_OBJECT_KEYS.has(k)) {
        errors.push(`Forbidden env key "${k}".`);
        continue;
      }
      if (!ENV_KEY_RE.test(k)) {
        errors.push(`Invalid env key "${k}".`);
      }
      if (typeof v !== 'string') {
        errors.push(`Env value for "${k}" must be a string.`);
      }
      const upper = k.toUpperCase();
      if (DANGEROUS_ENV_KEYS.has(upper)) {
        errors.push(`Dangerous environment variable "${k}" is blocked for security.`);
      } else if (CAUTION_ENV_KEYS.has(upper)) {
        warnings.push(`Overriding "${k}" alters executable resolution; verify before saving.`);
      }
    }
  }

  function validateHeadersMap(headers, errors) {
    if (!isPlainObject(headers)) {
      errors.push('"headers" must be an object mapping header names to string values.');
      return;
    }
    const seenLower = new Set();
    for (const [hk, hv] of Object.entries(headers)) {
      if (FORBIDDEN_OBJECT_KEYS.has(hk)) {
        errors.push(`Forbidden header key "${hk}".`);
        continue;
      }
      if (!HEADER_NAME_RE.test(hk)) {
        errors.push(`Invalid HTTP header name "${hk}".`);
      }
      const lower = hk.toLowerCase();
      if (seenLower.has(lower)) {
        errors.push(`Duplicate HTTP header "${hk}" (case-insensitive).`);
      }
      seenLower.add(lower);
      if (typeof hv !== 'string' || HEADER_VALUE_CONTROL_RE.test(hv)) {
        errors.push(`Header "${hk}" value must be a single-line string without control characters.`);
      }
    }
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
  function validateServerSpec(spec) {
    const errors = [];
    const warnings = [];
    let requiresStdioConfirmation = false;
    let transport = null;

    if (!isPlainObject(spec)) {
      return {
        ok: false,
        transport: null,
        errors: ['Server configuration must be a JSON object.'],
        warnings: [],
        requiresStdioConfirmation: false,
      };
    }

    for (const key of Object.keys(spec)) {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) {
        errors.push(`Forbidden property "${key}" in server spec.`);
      }
    }

    const hasCommand = Object.hasOwn(spec, 'command') && spec.command !== undefined;
    const urlInfo = extractUrlFromSpec(spec);
    if (urlInfo.conflict) {
      errors.push('Spec cannot define both "url" and "serverUrl" with different values.');
    }
    const hasUrl = urlInfo.key !== null && !urlInfo.conflict;

    if (hasCommand && hasUrl) {
      errors.push('Server spec cannot define both Stdio ("command") and HTTP ("url"/"serverUrl") transports.');
    } else if (!hasCommand && !hasUrl) {
      errors.push('Server spec must define either "command" (Stdio) or "url" (Streamable HTTP).');
    }

    if (hasCommand) {
      transport = TRANSPORT_KINDS.STDIO;
      requiresStdioConfirmation = true;

      if (typeof spec.command !== 'string' || !spec.command.trim()) {
        errors.push('"command" must be a non-empty string.');
      } else if (COMMAND_CONTROL_RE.test(spec.command)) {
        errors.push('"command" must not contain control characters.');
      }

      if (spec.args !== undefined) {
        if (!Array.isArray(spec.args)) {
          errors.push('"args" must be an array of strings.');
        } else {
          for (let i = 0; i < spec.args.length; i += 1) {
            if (typeof spec.args[i] !== 'string') {
              errors.push(`"args[${i}]" must be a string.`);
            } else if (ARG_CONTROL_RE.test(spec.args[i])) {
              errors.push(`"args[${i}]" must not contain control characters (CR, LF, or NUL).`);
            }
          }
        }
      }
    }

    if (hasUrl) {
      if (typeof urlInfo.url !== 'string' || !urlInfo.url.trim()) {
        errors.push(`"${urlInfo.key}" must be a non-empty string.`);
      } else if (RAW_URL_FORBIDDEN_CHAR_RE.test(urlInfo.url)) {
        errors.push(`"${urlInfo.key}" must not contain control characters or unencoded whitespace.`);
      } else {
        const parsed = URL.parse(urlInfo.url);
        if (!parsed) {
          errors.push(`"${urlInfo.key}" must be a valid absolute http(s) URL.`);
        }
        if (parsed) {
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            errors.push(`Unsupported URL protocol "${parsed.protocol}". Only https: and http: are allowed.`);
          } else {
            const isLegacySse = isLegacySseUrl(parsed.href);
            transport = isLegacySse ? TRANSPORT_KINDS.LEGACY_SSE : TRANSPORT_KINDS.STREAMABLE_HTTP;
            if (isLegacySse) {
              warnings.push('Legacy HTTP+SSE (/sse) is not supported directly; use Streamable HTTP (/mcp) or a stdio mcp-remote bridge.');
            }
            if (parsed.username || parsed.password) {
              errors.push('Embedded credentials in URL (user:pass@host) are forbidden; use headers instead.');
            }
            const hasAuthHeader =
              isPlainObject(spec.headers) &&
              Object.keys(spec.headers).some((hk) => SENSITIVE_HEADER_RE.test(hk));
            const hasSensitiveQueryParam = [...parsed.searchParams.keys()].some((qk) =>
              /token|api_?key|secret|auth|pass|code|sig/i.test(qk)
            );
            if (parsed.protocol === 'http:' && !isLoopbackHostname(parsed.hostname)) {
              if (hasAuthHeader || hasSensitiveQueryParam) {
                errors.push('Cleartext http:// with authentication headers or credential query parameters is forbidden on non-loopback hosts; use https://.');
              } else {
                warnings.push('Using unencrypted http:// on a non-loopback host; prefer https://.');
              }
            }
          }
        }
      }
    }

    if (spec.env !== undefined) {
      validateEnvMap(spec.env, errors, warnings);
    }

    if (spec.headers !== undefined) {
      validateHeadersMap(spec.headers, errors);
    }

    if (spec.disabled !== undefined && typeof spec.disabled !== 'boolean') {
      errors.push('"disabled" must be a boolean.');
    }

    if (spec.disabledTools !== undefined) {
      if (!Array.isArray(spec.disabledTools) || spec.disabledTools.some((t) => typeof t !== 'string' || !t.trim())) {
        errors.push('"disabledTools" must be an array of non-empty strings.');
      }
    }

    return {
      ok: errors.length === 0,
      transport,
      errors,
      warnings,
      requiresStdioConfirmation,
    };
  }

  // --- module: core/document-engine.mjs ---
  /**
   * Lossless JSON Document Engine with Fail-Closed Parsing & SHA-256 CAS (`src/core/document-engine.mjs`).
   *
   * Invariants:
   * 1. Never coerces malformed JSON into `{ mcpServers: {} }`.
   * 2. Preserves all unknown top-level keys and unknown per-server keys losslessly.
   * 3. Rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
   * 4. Detects line endings (`\r\n` vs `\n`) and preserves them on serialization.
   */


  function detectEol(text) {
    return String(text || '').includes('\r\n') ? '\r\n' : '\n';
  }

  function extractSyntaxPosition(rawText, errorMessage) {
    const posMatch = /position\s+(\d+)/i.exec(String(errorMessage || ''));
    if (!posMatch) return { line: null, column: null };
    const offset = Number(posMatch[1]);
    if (!Number.isFinite(offset) || offset < 0) return { line: null, column: null };
    const slice = rawText.slice(0, offset);
    const lines = slice.split('\n');
    return {
      line: lines.length,
      column: lines[lines.length - 1].length + 1,
    };
  }

  function hasForbiddenKeyRecursive(node) {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = hasForbiddenKeyRecursive(item);
        if (hit) return hit;
      }
      return null;
    }
    for (const key of Object.keys(node)) {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) return key;
      const hit = hasForbiddenKeyRecursive(node[key]);
      if (hit) return hit;
    }
    return null;
  }

  /**
   * @typedef {object} ParsedConfigDocument
   * @property {boolean} ok
   * @property {string} [code]
   * @property {boolean} exists
   * @property {string | null} sha256
   * @property {'\n' | '\r\n'} eol
   * @property {Record<string, unknown> | null} doc
   * @property {Record<string, Record<string, unknown>>} servers
   * @property {string} rawText
   * @property {{ message: string, line: number | null, column: number | null } | null} parseError
   */

  /**
   * Parses `rawText` fail-closed.
   * - `exists === false` -> empty valid document `{ mcpServers: {} }` with `sha256: null`.
   * - `exists === true` and whitespace-only -> fail-closed `MALFORMED_JSON` (never silently overwrites empty/corrupt file).
   *
   * @param {string} rawText
   * @param {boolean} [exists=true]
   * @param {string} [serversRootKey='mcpServers']
   * @returns {Promise<ParsedConfigDocument>}
   */
  async function parseConfigDocument(rawText, exists = true, serversRootKey = 'mcpServers') {
    if (!exists) {
      return {
        ok: true,
        exists: false,
        sha256: null,
        eol: '\n',
        doc: { [serversRootKey]: {} },
        servers: {},
        rawText: '',
        parseError: null,
      };
    }

    const text = String(rawText ?? '');
    const sha256 = await sha256Hex(text);
    const eol = detectEol(text);

    if (!text.trim()) {
      return {
        ok: false,
        code: ERROR_CODES.MALFORMED_JSON,
        exists: true,
        sha256,
        eol,
        doc: null,
        servers: {},
        rawText: text,
        parseError: {
          message: 'Config file is empty (0 bytes) and cannot be parsed as JSON.',
          line: 1,
          column: 1,
        },
      };
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      const pos = extractSyntaxPosition(text, err?.message);
      return {
        ok: false,
        code: ERROR_CODES.MALFORMED_JSON,
        exists: true,
        sha256,
        eol,
        doc: null,
        servers: {},
        rawText: text,
        parseError: {
          message: sanitizeJsonParseErrorMessage(err),
          line: pos.line,
          column: pos.column,
        },
      };
    }

    if (!isPlainObject(parsed)) {
      return {
        ok: false,
        code: ERROR_CODES.MALFORMED_JSON,
        exists: true,
        sha256,
        eol,
        doc: null,
        servers: {},
        rawText: text,
        parseError: {
          message: 'Top-level JSON value must be an object.',
          line: 1,
          column: 1,
        },
      };
    }

    const forbidden = hasForbiddenKeyRecursive(parsed);
    if (forbidden) {
      return {
        ok: false,
        code: ERROR_CODES.VALIDATION_ERROR,
        exists: true,
        sha256,
        eol,
        doc: null,
        servers: {},
        rawText: text,
        parseError: {
          message: `Forbidden key "${forbidden}" detected in config JSON.`,
          line: null,
          column: null,
        },
      };
    }

    const serversObj = parsed[serversRootKey];
    if (serversObj !== undefined && !isPlainObject(serversObj)) {
      return {
        ok: false,
        code: ERROR_CODES.MALFORMED_JSON,
        exists: true,
        sha256,
        eol,
        doc: null,
        servers: {},
        rawText: text,
        parseError: {
          message: `"${serversRootKey}" must be a JSON object.`,
          line: null,
          column: null,
        },
      };
    }

    return {
      ok: true,
      exists: true,
      sha256,
      eol,
      doc: parsed,
      servers: serversObj || {},
      rawText: text,
      parseError: null,
    };
  }

  /**
   * Serializes a config document with 2-space indentation and preserves original EOL endings.
   *
   * @param {Record<string, unknown>} doc
   * @param {'\n' | '\r\n'} [eol='\n']
   * @returns {string}
   */
  function serializeConfigDocument(doc, eol = '\n') {
    const json = `${JSON.stringify(doc, null, 2)}\n`;
    return eol === '\r\n' ? json.replace(/\n/g, '\r\n') : json;
  }

  /**
   * Losslessly merges updated known fields onto `existingSpec`, preserving unknown host/future keys.
   *
   * @param {Record<string, unknown> | null} existingSpec
   * @param {Record<string, unknown>} nextSpec
   * @returns {Record<string, unknown>}
   */
  function mergeServerSpecLossless(existingSpec, nextSpec) {
    const base = isPlainObject(existingSpec) ? { ...existingSpec } : {};
    const isNextStdio = nextSpec.command !== undefined;
    const isNextHttp = nextSpec.url !== undefined || nextSpec.serverUrl !== undefined;

    if (isNextStdio) {
      delete base.url;
      delete base.serverUrl;
      delete base.headers;
      base.command = nextSpec.command;
      if (Array.isArray(nextSpec.args) && nextSpec.args.length > 0) base.args = [...nextSpec.args];
      else delete base.args;
      if (isPlainObject(nextSpec.env) && Object.keys(nextSpec.env).length > 0) base.env = { ...nextSpec.env };
      else delete base.env;
    } else if (isNextHttp) {
      delete base.command;
      delete base.args;
      delete base.env;
      delete base.serverUrl;
      base.url = nextSpec.url !== undefined ? nextSpec.url : nextSpec.serverUrl;
      if (isPlainObject(nextSpec.headers) && Object.keys(nextSpec.headers).length > 0) {
        base.headers = { ...nextSpec.headers };
      } else {
        delete base.headers;
      }
    }

    if (typeof nextSpec.disabled === 'boolean') {
      if (nextSpec.disabled) base.disabled = true;
      else delete base.disabled;
    }

    if (Array.isArray(nextSpec.disabledTools)) {
      if (nextSpec.disabledTools.length > 0) base.disabledTools = [...nextSpec.disabledTools];
      else delete base.disabledTools;
    }

    return base;
  }

  /**
   * Applies a server upsert or rename losslessly to a parsed config document and returns serialized JSON.
   *
   * @param {ParsedConfigDocument} parsedDoc
   * @param {{ name: string, originalName?: string | null, spec: Record<string, unknown> }} mutation
   * @param {string} [serversRootKey='mcpServers']
   * @returns {string}
   */
  function applyUpsertToDocument(parsedDoc, { name, originalName = null, spec }, serversRootKey = 'mcpServers') {
    const nextDoc = { ...parsedDoc.doc };
    const prevServers = isPlainObject(parsedDoc.doc[serversRootKey]) ? parsedDoc.doc[serversRootKey] : {};
    const nextServers = {};
    const targetLookup = originalName || name;
    const existingSpec = Object.hasOwn(prevServers, targetLookup)
      ? prevServers[targetLookup]
      : null;
    const merged = mergeServerSpecLossless(existingSpec, spec);

    let inserted = false;
    for (const [k, v] of Object.entries(prevServers)) {
      if (originalName && k === originalName) {
        nextServers[name] = merged;
        inserted = true;
      } else if (!originalName && k === name) {
        nextServers[name] = merged;
        inserted = true;
      } else {
        nextServers[k] = v;
      }
    }
    if (!inserted) {
      nextServers[name] = merged;
    }

    nextDoc[serversRootKey] = nextServers;
    return serializeConfigDocument(nextDoc, parsedDoc.eol);
  }

  /**
   * Toggles the native `disabled` flag on an existing server entry, returning `null` if not found.
   *
   * @param {ParsedConfigDocument} parsedDoc
   * @param {string} name
   * @param {boolean} disabled
   * @param {string} [serversRootKey='mcpServers']
   * @returns {string | null}
   */
  function applyToggleDisabledToDocument(parsedDoc, name, disabled, serversRootKey = 'mcpServers') {
    const prevServers = isPlainObject(parsedDoc.doc[serversRootKey]) ? parsedDoc.doc[serversRootKey] : {};
    if (!Object.hasOwn(prevServers, name)) {
      return null;
    }
    const nextDoc = { ...parsedDoc.doc };
    const nextServers = { ...prevServers };
    const updated = { ...prevServers[name] };
    if (disabled) updated.disabled = true;
    else delete updated.disabled;
    nextServers[name] = updated;
    nextDoc[serversRootKey] = nextServers;
    return serializeConfigDocument(nextDoc, parsedDoc.eol);
  }

  /**
   * Deletes an existing server entry from a parsed config document, returning `null` if not found.
   *
   * @param {ParsedConfigDocument} parsedDoc
   * @param {string} name
   * @param {string} [serversRootKey='mcpServers']
   * @returns {string | null}
   */
  function applyDeleteFromDocument(parsedDoc, name, serversRootKey = 'mcpServers') {
    const prevServers = isPlainObject(parsedDoc.doc[serversRootKey]) ? parsedDoc.doc[serversRootKey] : {};
    if (!Object.hasOwn(prevServers, name)) {
      return null;
    }
    const nextDoc = { ...parsedDoc.doc };
    const nextServers = {};
    for (const [k, v] of Object.entries(prevServers)) {
      if (k !== name) nextServers[k] = v;
    }
    nextDoc[serversRootKey] = nextServers;
    return serializeConfigDocument(nextDoc, parsedDoc.eol);
  }

  // --- module: core/input-parser.mjs ---
  /**
   * Declarative Smart Paste Parser (`src/core/input-parser.mjs`).
   *
   * Parses ONLY declarative JSON snippets (`mcpServers` map, single named entry, or raw spec)
   * and absolute http(s) URLs. Explicitly rejects raw shell command strings (`npx ...`, `curl ...`)
   * in v1 per security invariants. Normalizes `serverUrl` -> `url` and surfaces an editable
   * `mcp-remote` preview when a legacy `/sse` endpoint is detected.
   */


  function deriveNameFromUrl(rawUrl) {
    const u = URL.parse(rawUrl);
    if (!u) return 'remote-mcp';
    const hostPart = u.hostname.replace(/^www\./i, '').split('.')[0] || 'remote-mcp';
    const clean = hostPart.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[^A-Za-z0-9]+/, '');
    return clean ? clean.slice(0, 48) : 'remote-mcp';
  }

  function normalizeParsedSpec(rawSpec) {
    const spec = { ...rawSpec };
    if (spec.serverUrl !== undefined && spec.url === undefined) {
      spec.url = spec.serverUrl;
      delete spec.serverUrl;
    }
    return spec;
  }

  function resolveCanonicalHttpHref(rawUrl) {
    if (typeof rawUrl !== 'string' || /[\x00-\x20\x7f]/.test(rawUrl)) return null;
    const parsed = URL.parse(rawUrl);
    if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) return null;
    return parsed.href;
  }

  function buildEntryPreview(name, rawSpec) {
    const normalized = normalizeParsedSpec(rawSpec);
    const nameCheck = validateServerName(name);
    const specCheck = validateServerSpec(normalized);
    const legacySseDetected = specCheck.transport === TRANSPORT_KINDS.LEGACY_SSE;
    const canonicalSseHref = legacySseDetected && specCheck.ok ? resolveCanonicalHttpHref(normalized.url) : null;
    const mcpRemotePreview = canonicalSseHref
      ? {
          command: 'npx',
          args: ['-y', 'mcp-remote', canonicalSseHref],
        }
      : null;

    return {
      name,
      spec: normalized,
      transport: specCheck.transport,
      legacySseDetected,
      mcpRemotePreview,
      requiresStdioConfirmation: specCheck.requiresStdioConfirmation,
      valid: nameCheck.ok && specCheck.ok,
      errors: [...nameCheck.errors, ...specCheck.errors],
      warnings: [...specCheck.warnings],
    };
  }

  function buildEntriesPreviewResult(sourceKind, entries) {
    return {
      ok: entries.every((e) => e.valid),
      sourceKind,
      entries,
      errors: entries.flatMap((e) => e.errors.map((m) => `[${e.name}] ${m}`)),
      warnings: entries.flatMap((e) => e.warnings.map((m) => `[${e.name}] ${m}`)),
    };
  }

  /**
   * @typedef {object} ParsedSmartPasteEntry
   * @property {string} name
   * @property {Record<string, unknown>} spec
   * @property {import('./model.mjs').TransportKind | null} transport
   * @property {boolean} legacySseDetected
   * @property {{ command: string, args: string[] } | null} mcpRemotePreview
   * @property {boolean} requiresStdioConfirmation
   * @property {boolean} valid
   * @property {string[]} errors
   * @property {string[]} warnings
   */

  /**
   * Parses declarative Smart Paste input (absolute HTTP(S) URL or JSON configuration) without executing commands.
   *
   * @param {unknown} rawInput
   * @returns {{ ok: boolean, sourceKind?: string, entries: ParsedSmartPasteEntry[], errors: string[], warnings: string[] }}
   */
  function parseDeclarativeInput(rawInput) {
    const text = String(rawInput ?? '').trim();
    if (!text) {
      return { ok: false, entries: [], errors: ['Paste a JSON configuration or an https:// MCP URL.'], warnings: [] };
    }

    // 1. Direct HTTP(S) URL
    if (/^https?:\/\/\S+$/i.test(text)) {
      const name = deriveNameFromUrl(text);
      const entry = buildEntryPreview(name, { url: text });
      return {
        ok: entry.valid,
        sourceKind: 'url',
        entries: [entry],
        errors: entry.errors,
        warnings: entry.warnings,
      };
    }

    // 2. Reject raw shell strings explicitly (v1 security boundary)
    if (!text.startsWith('{') && !text.startsWith('[')) {
      return {
        ok: false,
        sourceKind: 'rejected_shell',
        entries: [],
        errors: [
          'Raw shell commands (e.g. npx/uvx/curl) are not parsed automatically. Paste a JSON mcpServers snippet, an https:// URL, or fill the structured Stdio form (command + args).',
        ],
        warnings: [],
      };
    }

    // 3. Structured JSON snippet
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      return {
        ok: false,
        sourceKind: 'invalid_json',
        entries: [],
        errors: [`Invalid JSON: ${sanitizeJsonParseErrorMessage(err)}`],
        warnings: [],
      };
    }

    if (!isPlainObject(parsed)) {
      return {
        ok: false,
        sourceKind: 'invalid_json',
        entries: [],
        errors: ['JSON input must be an object.'],
        warnings: [],
      };
    }

    // Case A: { "mcpServers": { "name": { ... } } }
    if (isPlainObject(parsed.mcpServers)) {
      const entries = [];
      for (const [k, v] of Object.entries(parsed.mcpServers)) {
        if (FORBIDDEN_OBJECT_KEYS.has(k)) {
          return { ok: false, sourceKind: 'json_map', entries: [], errors: [`Forbidden server key "${k}".`], warnings: [] };
        }
        entries.push(buildEntryPreview(k, v));
      }
      if (entries.length === 0) {
        return { ok: false, sourceKind: 'json_map', entries: [], errors: ['"mcpServers" object is empty.'], warnings: [] };
      }
      return buildEntriesPreviewResult('json_map', entries);
    }

    // Case B: Raw single server spec { "command": ... } or { "url": ... } or { "serverUrl": ... }
    if (parsed.command !== undefined || parsed.url !== undefined || parsed.serverUrl !== undefined) {
      const suggestedName =
        typeof parsed.url === 'string'
          ? deriveNameFromUrl(parsed.url)
          : typeof parsed.serverUrl === 'string'
            ? deriveNameFromUrl(parsed.serverUrl)
            : 'custom-mcp';
      const entry = buildEntryPreview(suggestedName, parsed);
      return {
        ok: entry.valid,
        sourceKind: 'json_spec',
        entries: [entry],
        errors: entry.errors,
        warnings: entry.warnings,
      };
    }

    // Case C: Named entry map { "my-server": { "url": ... } }
    const keys = Object.keys(parsed);
    if (keys.length > 0 && keys.every((k) => !FORBIDDEN_OBJECT_KEYS.has(k) && isPlainObject(parsed[k]))) {
      const entries = keys.map((k) => buildEntryPreview(k, parsed[k]));
      return buildEntriesPreviewResult('json_named', entries);
    }

    return {
      ok: false,
      sourceKind: 'unknown_json',
      entries: [],
      errors: ['Unrecognized JSON shape. Expected { "mcpServers": { ... } }, a named server map, or a server spec with "command"/"url".'],
      warnings: [],
    };
  }

  // --- module: core/manager-service.mjs ---
  /**
   * Vendor-Independent MCP Manager Use-Case Service (`src/core/manager-service.mjs`).
   *
   * Coordinates `ConfigStorePort`, `ConfigDialectPort`, and optional `RuntimeInspectorPort`.
   * Enforces fail-closed JSON handling, SHA-256 CAS, lossless updates, secret masking/preservation,
   * Stdio confirmation gates, read-only plugin visibility, and 1-time legacy import preview.
   */


  const SAFE_ERROR_CODE_RE = /^[A-Z][A-Z0-9_]{1,63}$/;

  function sanitizeErrorCode(rawCode, fallbackCode) {
    const clean = typeof rawCode === 'string' ? rawCode.trim() : '';
    return SAFE_ERROR_CODE_RE.test(clean) ? clean : fallbackCode;
  }

  function restoreMaskedUrlQuery(existingUrl, incomingUrl) {
    if (typeof existingUrl !== 'string' || typeof incomingUrl !== 'string') return incomingUrl;
    const prev = URL.parse(existingUrl.trim());
    const next = URL.parse(incomingUrl.trim());
    if (prev && next && prev.origin === next.origin && prev.pathname === next.pathname) {
      let changed = false;
      for (const [k, v] of next.searchParams.entries()) {
        if (v === 'REDACTED' && prev.searchParams.has(k)) {
          next.searchParams.set(k, prev.searchParams.get(k));
          changed = true;
        }
      }
      if (changed) return next.href;
    }
    return incomingUrl;
  }

  function restoreMaskedSecrets(existingSpec, incomingSpec) {
    if (!isPlainObject(existingSpec) || !isPlainObject(incomingSpec)) return incomingSpec;
    const out = { ...incomingSpec };
    const prevUrl = typeof existingSpec.url === 'string' ? existingSpec.url : existingSpec.serverUrl;
    if (typeof out.url === 'string' && prevUrl) {
      out.url = restoreMaskedUrlQuery(prevUrl, out.url);
    }
    if (typeof out.serverUrl === 'string' && prevUrl) {
      out.serverUrl = restoreMaskedUrlQuery(prevUrl, out.serverUrl);
    }
    for (const mapKey of ['env', 'headers']) {
      if (isPlainObject(out[mapKey]) && isPlainObject(existingSpec[mapKey])) {
        const mergedMap = { ...out[mapKey] };
        for (const [k, v] of Object.entries(mergedMap)) {
          if (v === REDACTED_MASK && typeof existingSpec[mapKey][k] === 'string') {
            mergedMap[k] = existingSpec[mapKey][k];
          }
        }
        out[mapKey] = mergedMap;
      }
    }
    return out;
  }

  function resolveAuthoritativeSha256(readRes, fallbackSha256) {
    if (!readRes?.exists) return null;
    if (typeof readRes.sha256 === 'string' && readRes.sha256.trim()) {
      return readRes.sha256.trim();
    }
    return fallbackSha256 ?? null;
  }

  function extractHostRefreshMeta(res) {
    if (typeof res?.hostRefreshed !== 'boolean') return {};
    const reason =
      typeof res.hostRefreshReason === 'string' && res.hostRefreshReason.trim()
        ? redactErrorMessage(res.hostRefreshReason.trim())
        : null;
    return {
      hostRefreshed: res.hostRefreshed,
      hostRefreshReason: reason,
    };
  }

  function normalizeRuntimeServer(rt) {
    if (!rt || typeof rt !== 'object') return null;
    const rawErr = typeof rt.error === 'string' && rt.error.trim() ? redactErrorMessage(rt.error.trim()) : null;
    return {
      ...rt,
      status: String(rt.status || 'UNKNOWN'),
      toolCount: Number.isFinite(Number(rt.toolCount)) ? Math.max(0, Number(rt.toolCount)) : 0,
      hasAuthToken: Boolean(rt.hasAuthToken),
      needsAuth: Boolean(rt.needsAuth),
      error: rawErr,
    };
  }

  class McpManagerService {
    /**
     * Creates a vendor-independent MCP Manager service bound to hexagonal port adapters.
     *
     * @param {{ configStore: import('./ports.mjs').ConfigStorePort, dialect?: Partial<import('./ports.mjs').ConfigDialectPort>, runtimeInspector?: import('./ports.mjs').RuntimeInspectorPort | null, oauthPort?: import('./ports.mjs').McpOAuthPort | null }} deps
     */
    constructor({ configStore, dialect = DEFAULT_GENERIC_DIALECT, runtimeInspector = null, oauthPort = null }) {
      assertConfigStorePort(configStore);
      this.configStore = configStore;
      this.dialect = { ...DEFAULT_GENERIC_DIALECT, ...dialect };
      this.runtimeInspector = runtimeInspector;
      this.oauthPort = oauthPort;
    }

    /**
     * Loads the redacted global, plugin, and legacy MCP configuration snapshot plus live runtime states.
     *
     * @param {{ workspaceUris?: string[], includeRawText?: boolean }} [options]
     * @returns {Promise<Record<string, unknown>>}
     */
    async getSnapshot({ workspaceUris = [], includeRawText = false } = {}) {
      const globalRead = await this.configStore.readGlobalConfig();
      const parsedGlobal = await parseConfigDocument(globalRead.rawText, globalRead.exists, this.dialect.serversRootKey);

      const runtime = this.runtimeInspector
        ? await this.runtimeInspector.inspectRuntime(workspaceUris).catch(() => ({
            available: false,
            servers: {},
            plugins: [],
          }))
        : { available: false, servers: {}, plugins: [] };

      const pluginReads = this.configStore.readPluginConfigs
        ? await this.configStore.readPluginConfigs({ workspaceUris }).catch(() => [])
        : [];

      const normalizePathForMatch = (p) => {
        let out = String(p || '').replaceAll('\\', '/');
        while (out.endsWith('/')) {
          out = out.slice(0, -1);
        }
        return out.toLowerCase();
      };
      const runtimePluginsList = Array.isArray(runtime.plugins) ? runtime.plugins : [];
      const runtimePluginsById = new Map();
      const runtimeGlobalPluginsByDir = new Map();
      const runtimeWorkspacePluginsByDir = new Map();
      for (const rp of runtimePluginsList) {
        if (rp?.pluginId) runtimePluginsById.set(rp.pluginId, rp);
        if (rp?.dir) {
          const rpScope =
            rp.scope || (typeof rp.isGlobal === 'boolean' ? (rp.isGlobal ? 'global' : 'workspace') : 'global');
          if (rpScope === 'global') {
            runtimeGlobalPluginsByDir.set(rp.dir, rp);
          } else if (rpScope === 'workspace') {
            runtimeWorkspacePluginsByDir.set(rp.dir, rp);
          }
        }
      }

      const pluginServers = [];
      for (const pFile of pluginReads) {
        const pParsed = await parseConfigDocument(pFile.rawText, true, this.dialect.serversRootKey);
        if (!pParsed.ok) continue;
        const pluginScope = pFile.pluginScope || 'global';
        const pluginId = pFile.pluginId || `${pluginScope}:${pFile.pluginDir}`;
        const normDisplayPath = normalizePathForMatch(pFile.displayPath);
        const pathMatchedPlugin = normDisplayPath
          ? runtimePluginsList.find((rp) => {
              const normRpPath = normalizePathForMatch(rp?.path);
              return normRpPath && (normDisplayPath === normRpPath || normDisplayPath.startsWith(`${normRpPath}/`));
            }) || null
          : null;
        const livePlugin =
          runtimePluginsById.get(pluginId) ||
          pathMatchedPlugin ||
          (pluginScope === 'global'
            ? runtimeGlobalPluginsByDir.get(pFile.pluginDir)
            : runtimeWorkspacePluginsByDir.get(pFile.pluginDir)) ||
          null;
        for (const [sName, sSpec] of Object.entries(pParsed.servers)) {
          const val = validateServerSpec(sSpec);
          const rt = runtime.servers && Object.hasOwn(runtime.servers, sName) ? normalizeRuntimeServer(runtime.servers[sName]) : null;
          pluginServers.push({
            name: sName,
            pluginId,
            pluginScope,
            pluginName: pFile.pluginName,
            pluginDir: pFile.pluginDir,
            pluginDisabled: livePlugin ? Boolean(livePlugin.disabled) : false,
            displayPath: pFile.displayPath,
            transport: val.transport,
            disabled: Boolean(sSpec?.disabled),
            spec: redactServerSpec(sSpec),
            runtime: rt,
            readOnly: true,
          });
        }
      }

      const legacyRead = this.configStore.readLegacyConfig
        ? await this.configStore.readLegacyConfig().catch(() => ({ exists: false, rawText: '', displayPath: '' }))
        : { exists: false, rawText: '', displayPath: '' };

      const legacyServers = [];
      if (legacyRead.exists) {
        const lParsed = await parseConfigDocument(legacyRead.rawText, true, this.dialect.serversRootKey);
        if (lParsed.ok) {
          for (const [sName, sSpec] of Object.entries(lParsed.servers)) {
            const val = validateServerSpec(sSpec);
            legacyServers.push({
              name: sName,
              transport: val.transport,
              spec: redactServerSpec(sSpec),
              valid: val.ok,
              warnings: val.warnings,
            });
          }
        }
      }

      const globalServers = [];
      if (parsedGlobal.ok) {
        for (const [sName, sSpec] of Object.entries(parsedGlobal.servers)) {
          const val = validateServerSpec(sSpec);
          const rt = runtime.servers && Object.hasOwn(runtime.servers, sName) ? normalizeRuntimeServer(runtime.servers[sName]) : null;
          globalServers.push({
            name: sName,
            transport: val.transport,
            disabled: Boolean(sSpec?.disabled),
            spec: redactServerSpec(sSpec),
            validation: {
              ok: val.ok,
              errors: val.errors,
              warnings: val.warnings,
            },
            runtime: rt,
          });
        }
      }

      const collisions = detectCollisions(
        globalServers.map((s) => s.name),
        pluginServers
      );

      return {
        ok: true,
        globalConfig: {
          exists: globalRead.exists,
          displayPath: globalRead.displayPath,
          sha256: resolveAuthoritativeSha256(globalRead, parsedGlobal.sha256),
          malformed: !parsedGlobal.ok,
          parseError: parsedGlobal.parseError,
          servers: globalServers,
          rawText: includeRawText || !parsedGlobal.ok ? globalRead.rawText : undefined,
        },
        pluginServers,
        legacyImport: {
          exists: legacyRead.exists && legacyServers.length > 0,
          displayPath: legacyRead.displayPath,
          servers: legacyServers,
        },
        collisions,
        runtimeAvailable: Boolean(runtime.available),
        runtimeLoading: Boolean(runtime.isLoading),
        runtimePlugins: Array.isArray(runtime.plugins) ? runtime.plugins : [],
        capabilities: {
          supportsNativeDisabled: Boolean(this.dialect.supportsNativeDisabled),
          supportsOAuth: this.supportsOAuth(),
        },
      };
    }

    /**
     * Parses Smart Paste input into a declarative preview without persisting changes.
     *
     * @param {unknown} rawInput
     * @returns {ReturnType<typeof parseDeclarativeInput>}
     */
    previewSmartPaste(rawInput) {
      return parseDeclarativeInput(rawInput);
    }

    async _loadCasConfigDocument(expectedSha256, { malformedFallback = 'Malformed JSON', conflictMessage = 'Config changed on disk. Reload first.' } = {}) {
      const readRes = await this.configStore.readGlobalConfig();
      const parsed = await parseConfigDocument(readRes.rawText, readRes.exists, this.dialect.serversRootKey);
      if (!parsed.ok) {
        return {
          ok: false,
          response: {
            ok: false,
            code: ERROR_CODES.MALFORMED_JSON,
            errors: [parsed.parseError?.message || malformedFallback],
          },
        };
      }
      const currentSha256 = resolveAuthoritativeSha256(readRes, parsed.sha256);
      if (currentSha256 !== expectedSha256) {
        return {
          ok: false,
          response: {
            ok: false,
            code: ERROR_CODES.CONFLICT,
            errors: [conflictMessage],
            actualSha256: currentSha256,
          },
        };
      }
      return { ok: true, parsed, currentSha256 };
    }

    async _writeCasGlobalConfig(rawText, expectedSha256, fallbackError, extraResult = {}) {
      const writeRes = await this.configStore.writeGlobalConfig({
        rawText,
        expectedSha256,
      });
      if (!writeRes.ok) {
        return {
          ok: false,
          code: sanitizeErrorCode(writeRes.code, ERROR_CODES.IO_ERROR),
          errors: [redactErrorMessage(writeRes.error || fallbackError)],
          actualSha256: writeRes.actualSha256 ?? null,
        };
      }
      return { ok: true, sha256: writeRes.sha256, ...extraResult, ...extractHostRefreshMeta(writeRes) };
    }

    /**
     * Creates or updates a global MCP server with mandatory SHA-256 CAS and Stdio confirmation gating.
     *
     * @param {{ name: string, originalName?: string | null, spec: Record<string, unknown>, expectedSha256: string | null, confirmStdio?: boolean }} req
     * @returns {Promise<Record<string, unknown>>}
     */
    async upsertServer({ name, originalName = null, spec, expectedSha256, confirmStdio = false }) {
      if (expectedSha256 === undefined) {
        return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: ['expectedSha256 is required for CAS-protected saves (pass null only when creating a new file).'] };
      }
      const nameCheck = validateServerName(name);
      if (!nameCheck.ok) {
        return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: nameCheck.errors };
      }

      const loaded = await this._loadCasConfigDocument(expectedSha256, {
        malformedFallback: 'Config file contains invalid JSON; repair in Raw JSON mode first.',
        conflictMessage: 'Config file changed on disk since last load. Reload and review before saving.',
      });
      if (!loaded.ok) return loaded.response;
      const { parsed, currentSha256 } = loaded;

      const existingNames = Object.keys(parsed.servers);
      // When originalName is null (create/clone/import), forbid overwriting ANY existing exact or case-insensitive server!
      const conflict = findCaseInsensitiveConflict(existingNames, name, originalName);
      if (conflict) {
        return {
          ok: false,
          code: ERROR_CODES.COLLISION,
          errors: [`Server name "${name}" conflicts with existing server "${conflict}".`],
        };
      }

      const existingSpec = originalName ? parsed.servers[originalName] || null : null;
      const unmaskedSpec = restoreMaskedSecrets(existingSpec, spec);
      const specCheck = validateServerSpec(unmaskedSpec);
      if (!specCheck.ok) {
        return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: specCheck.errors, warnings: specCheck.warnings };
      }

      if (specCheck.requiresStdioConfirmation && !confirmStdio) {
        return {
          ok: false,
          code: ERROR_CODES.CONFIRMATION_REQUIRED,
          errors: ['Explicit confirmation is required before saving a local Stdio command server.'],
          warnings: specCheck.warnings,
          confirmationPreview: {
            name,
            command: unmaskedSpec.command,
            args: unmaskedSpec.args || [],
            envKeys: isPlainObject(unmaskedSpec.env) ? Object.keys(unmaskedSpec.env) : [],
            warnings: specCheck.warnings,
          },
        };
      }

      const nextRaw = applyUpsertToDocument(parsed, { name, originalName, spec: unmaskedSpec }, this.dialect.serversRootKey);
      return this._writeCasGlobalConfig(nextRaw, currentSha256, 'Failed to write mcp_config.json', {
        warnings: specCheck.warnings,
      });
    }

    async toggleServerDisabled({ name, disabled, expectedSha256 }) {
      if (expectedSha256 === undefined) {
        return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: ['expectedSha256 is required for CAS-protected toggle.'] };
      }
      if (!this.dialect.supportsNativeDisabled) {
        return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: ['Native disabled toggle is not supported by this host dialect.'] };
      }
      const loaded = await this._loadCasConfigDocument(expectedSha256);
      if (!loaded.ok) return loaded.response;
      const { parsed, currentSha256 } = loaded;

      const nextRaw = applyToggleDisabledToDocument(parsed, name, Boolean(disabled), this.dialect.serversRootKey);
      if (nextRaw === null) {
        return { ok: false, code: ERROR_CODES.NOT_FOUND, errors: [`Server "${name}" not found.`] };
      }
      return this._writeCasGlobalConfig(nextRaw, currentSha256, 'Failed to toggle server');
    }

    async deleteServer({ name, expectedSha256 }) {
      if (expectedSha256 === undefined) {
        return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: ['expectedSha256 is required for CAS-protected delete.'] };
      }
      const loaded = await this._loadCasConfigDocument(expectedSha256);
      if (!loaded.ok) return loaded.response;
      const { parsed, currentSha256 } = loaded;

      const nextRaw = applyDeleteFromDocument(parsed, name, this.dialect.serversRootKey);
      if (nextRaw === null) {
        return { ok: false, code: ERROR_CODES.NOT_FOUND, errors: [`Server "${name}" not found.`] };
      }
      return this._writeCasGlobalConfig(nextRaw, currentSha256, 'Failed to delete server');
    }

    async clonePluginServer({ pluginId = null, pluginDir = null, serverName, targetName = null, workspaceUris = [], expectedSha256, confirmStdio = false }) {
      const pluginReads = this.configStore.readPluginConfigs
        ? await this.configStore.readPluginConfigs({ workspaceUris })
        : [];
      const targetPlugin = pluginId
        ? pluginReads.find((p) => (p.pluginId || `${p.pluginScope || 'global'}:${p.pluginDir}`) === pluginId)
        : pluginReads.find((p) => p.pluginDir === pluginDir);
      if (!targetPlugin) {
        return { ok: false, code: ERROR_CODES.NOT_FOUND, errors: [`Plugin "${pluginId || pluginDir}" not found.`] };
      }
      const pParsed = await parseConfigDocument(targetPlugin.rawText, true, this.dialect.serversRootKey);
      if (!pParsed.ok || !Object.hasOwn(pParsed.servers, serverName)) {
        return { ok: false, code: ERROR_CODES.NOT_FOUND, errors: [`Server "${serverName}" not found in plugin "${pluginId || pluginDir}".`] };
      }
      return this.upsertServer({
        name: targetName || serverName,
        spec: pParsed.servers[serverName],
        expectedSha256,
        confirmStdio,
      });
    }

    async importLegacyServer({ serverName, targetName = null, expectedSha256, confirmStdio = false }) {
      const legacyRead = this.configStore.readLegacyConfig
        ? await this.configStore.readLegacyConfig()
        : { exists: false, rawText: '' };
      if (!legacyRead.exists) {
        return { ok: false, code: ERROR_CODES.NOT_FOUND, errors: ['Legacy config file does not exist.'] };
      }
      const lParsed = await parseConfigDocument(legacyRead.rawText, true, this.dialect.serversRootKey);
      if (!lParsed.ok || !Object.hasOwn(lParsed.servers, serverName)) {
        return { ok: false, code: ERROR_CODES.NOT_FOUND, errors: [`Server "${serverName}" not found in legacy config.`] };
      }
      return this.upsertServer({
        name: targetName || serverName,
        spec: lParsed.servers[serverName],
        expectedSha256,
        confirmStdio,
      });
    }

    async saveRawJson({ rawText, expectedSha256, confirmStdio = false }) {
      if (expectedSha256 === undefined) {
        return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: ['expectedSha256 is required for CAS-protected raw save.'] };
      }
      const parsedNext = await parseConfigDocument(rawText, true, this.dialect.serversRootKey);
      if (!parsedNext.ok) {
        return {
          ok: false,
          code: parsedNext.code || ERROR_CODES.MALFORMED_JSON,
          errors: [parsedNext.parseError?.message || 'Raw JSON is invalid.'],
        };
      }

      const errors = [];
      const allWarnings = [];
      const stdioServers = [];
      const seenLower = new Set();
      for (const [sName, sSpec] of Object.entries(parsedNext.servers)) {
        const nc = validateServerName(sName);
        if (!nc.ok) errors.push(...nc.errors.map((e) => `[${sName}] ${e}`));
        const lower = sName.toLowerCase();
        if (seenLower.has(lower)) errors.push(`Duplicate server name "${sName}" (case-insensitive).`);
        seenLower.add(lower);
        const sc = validateServerSpec(sSpec);
        if (!sc.ok) errors.push(...sc.errors.map((e) => `[${sName}] ${e}`));
        if (sc.warnings.length > 0) allWarnings.push(...sc.warnings.map((w) => `[${sName}] ${w}`));
        if (sc.requiresStdioConfirmation) {
          stdioServers.push({
            name: sName,
            command: sSpec.command,
            args: Array.isArray(sSpec.args) ? sSpec.args : [],
            envKeys: isPlainObject(sSpec.env) ? Object.keys(sSpec.env) : [],
            warnings: sc.warnings,
          });
        }
      }
      if (errors.length > 0) {
        return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors };
      }

      const currentRead = await this.configStore.readGlobalConfig();
      const fallbackSha256 = currentRead.exists ? await sha256Hex(currentRead.rawText) : null;
      const currentSha256 = resolveAuthoritativeSha256(currentRead, fallbackSha256);
      if (currentSha256 !== expectedSha256) {
        return {
          ok: false,
          code: ERROR_CODES.CONFLICT,
          errors: ['Config changed on disk since last load. Reload before retrying.'],
          actualSha256: currentSha256,
        };
      }

      if (stdioServers.length > 0 && !confirmStdio) {
        const previewCommand = stdioServers
          .map((s) => `${s.name}: ${s.command} ${(s.args || []).join(' ')}`.trim())
          .join(' | ');
        const envKeys = [...new Set(stdioServers.flatMap((s) => s.envKeys))];
        return {
          ok: false,
          code: ERROR_CODES.CONFIRMATION_REQUIRED,
          errors: ['Raw JSON contains Stdio command server(s); explicit confirmation is required before saving.'],
          warnings: allWarnings,
          confirmationPreview: {
            name: stdioServers.map((s) => s.name).join(', '),
            command: previewCommand,
            args: [],
            envKeys,
            warnings: allWarnings,
            servers: stdioServers,
          },
        };
      }

      const normalizedRaw = serializeConfigDocument(parsedNext.doc, parsedNext.eol);
      return this._writeCasGlobalConfig(normalizedRaw, currentSha256, 'Failed to save raw JSON');
    }

    async listBackups() {
      if (typeof this.configStore?.listBackups !== 'function') {
        return {
          ok: false,
          supported: false,
          backups: [],
          code: 'ERR_BACKUPS_UNSUPPORTED',
          errors: ['Backup listing is not supported by this config store.'],
        };
      }
      try {
        const res = await this.configStore.listBackups();
        if (!res?.ok) {
          return {
            ok: false,
            supported: res?.supported !== false,
            backups: [],
            code: sanitizeErrorCode(res?.code, ERROR_CODES.IO_ERROR),
            errors: [redactErrorMessage(res?.error || 'Failed to list config backups.')],
          };
        }
        const backups = Array.isArray(res.backups)
          ? res.backups
              .filter((b) => b && typeof b.fileName === 'string' && b.fileName.trim())
              .map((b) => ({
                fileName: b.fileName.trim(),
                sizeBytes: Number.isFinite(Number(b.sizeBytes)) ? Math.max(0, Number(b.sizeBytes)) : 0,
                modifiedAt: typeof b.modifiedAt === 'string' ? b.modifiedAt : '',
              }))
          : [];
        return { ok: true, supported: true, backups };
      } catch (err) {
        return {
          ok: false,
          supported: true,
          backups: [],
          code: sanitizeErrorCode(err?.code, ERROR_CODES.IO_ERROR),
          errors: [redactErrorMessage(err?.message || 'Failed to list config backups.')],
        };
      }
    }

    async restoreBackup({ expectedSha256, backupFileName = null } = {}) {
      if (expectedSha256 === undefined) {
        return { ok: false, code: ERROR_CODES.VALIDATION_ERROR, errors: ['expectedSha256 is required for CAS-protected backup restore.'] };
      }
      if (typeof this.configStore.restoreLastBackup !== 'function') {
        return { ok: false, code: ERROR_CODES.IO_ERROR, errors: ['Backup restore is not supported by this config store.'] };
      }
      const res = await this.configStore.restoreLastBackup({
        expectedSha256,
        ...(backupFileName ? { backupFileName } : {}),
      });
      if (!res.ok) {
        return {
          ok: false,
          code: sanitizeErrorCode(res.code, ERROR_CODES.IO_ERROR),
          errors: [redactErrorMessage(res.error || 'No backup available to restore.')],
          actualSha256: res.actualSha256 ?? null,
        };
      }
      return {
        ok: true,
        sha256: res.sha256,
        ...(res.restoredFrom ? { restoredFrom: res.restoredFrom } : {}),
        ...extractHostRefreshMeta(res),
      };
    }

    supportsHostRefresh() {
      if (typeof this.configStore?.refreshGlobalConfig !== 'function') return false;
      if (typeof this.configStore.supportsHostRefresh === 'function') {
        return Boolean(this.configStore.supportsHostRefresh());
      }
      return true;
    }

    supportsServerRefresh() {
      if (typeof this.configStore?.refreshServer === 'function') {
        if (typeof this.configStore.supportsServerRefresh === 'function') {
          return Boolean(this.configStore.supportsServerRefresh());
        }
        return true;
      }
      return this.supportsHostRefresh();
    }

    async _runHostRefresh(task, extraBase = {}) {
      try {
        const res = await task();
        const reason =
          typeof res?.hostRefreshReason === 'string' && res.hostRefreshReason.trim()
            ? redactErrorMessage(res.hostRefreshReason.trim())
            : null;
        const fallbackMeta = res?.fallbackUsed === true || extraBase.fallbackUsed === true ? { fallbackUsed: true } : {};
        const resolvedServerName =
          typeof res?.serverName === 'string' && res.serverName.trim()
            ? res.serverName.trim()
            : extraBase.serverName;
        const serverMeta = resolvedServerName !== undefined ? { serverName: resolvedServerName } : {};
        if (res?.ok && res?.hostRefreshed === true) {
          return {
            ok: true,
            supported: true,
            ...serverMeta,
            hostRefreshed: true,
            hostRefreshReason: null,
            ...fallbackMeta,
          };
        }
        const errMsg = redactErrorMessage(res?.error || reason || 'Host MCP server refresh failed.');
        return {
          ok: false,
          supported: res?.supported !== false,
          ...serverMeta,
          hostRefreshed: false,
          hostRefreshReason: reason || 'ERR_HOST_REFRESH_REQUEST_FAILED',
          code: sanitizeErrorCode(res?.code || reason, ERROR_CODES.IO_ERROR),
          errors: [errMsg],
          ...fallbackMeta,
        };
      } catch (err) {
        const errMsg = redactErrorMessage(err?.message || 'Host MCP server refresh failed.');
        const safeErrCode = sanitizeErrorCode(err?.code, ERROR_CODES.IO_ERROR);
        const serverMeta = extraBase.serverName !== undefined ? { serverName: extraBase.serverName } : {};
        const fallbackMeta = extraBase.fallbackUsed === true ? { fallbackUsed: true } : {};
        return {
          ok: false,
          supported: true,
          ...serverMeta,
          hostRefreshed: false,
          hostRefreshReason: sanitizeErrorCode(err?.code, 'ERR_HOST_REFRESH_REQUEST_FAILED'),
          code: safeErrCode,
          errors: [errMsg],
          ...fallbackMeta,
        };
      }
    }

    async refreshHostMcpServers() {
      if (!this.supportsHostRefresh()) {
        return {
          ok: false,
          supported: false,
          hostRefreshed: false,
          hostRefreshReason: 'ERR_HOST_REFRESH_UNSUPPORTED',
          code: 'ERR_HOST_REFRESH_UNSUPPORTED',
          errors: ['Host MCP server refresh is not supported by this config store.'],
        };
      }
      return this._runHostRefresh(() => this.configStore.refreshGlobalConfig());
    }

    async refreshHostMcpServer({ serverName } = {}) {
      const nameCheck = validateServerName(serverName);
      if (!nameCheck.ok) {
        return {
          ok: false,
          supported: this.supportsServerRefresh(),
          serverName: '',
          hostRefreshed: false,
          hostRefreshReason: 'ERR_INVALID_SERVER_NAME',
          code: ERROR_CODES.VALIDATION_ERROR,
          errors: nameCheck.errors,
        };
      }
      if (!this.supportsServerRefresh()) {
        return {
          ok: false,
          supported: false,
          serverName,
          hostRefreshed: false,
          hostRefreshReason: 'ERR_HOST_REFRESH_UNSUPPORTED',
          code: 'ERR_HOST_REFRESH_UNSUPPORTED',
          errors: ['Host MCP server refresh is not supported by this config store.'],
        };
      }
      if (typeof this.configStore?.refreshServer === 'function') {
        return this._runHostRefresh(
          () => this.configStore.refreshServer({ serverName }),
          { serverName }
        );
      }
      return this._runHostRefresh(
        () => this.configStore.refreshGlobalConfig(),
        { serverName, fallbackUsed: true }
      );
    }

    supportsOAuth() {
      if (!this.oauthPort || typeof this.oauthPort.startOAuthSignIn !== 'function') return false;
      if (typeof this.oauthPort.supportsOAuth === 'function') {
        return Boolean(this.oauthPort.supportsOAuth());
      }
      return true;
    }

    async _runOAuthPortAction(methodName, serverName, payload, fallbackCode, fallbackMessage, mapSuccess) {
      if (!this.supportsOAuth() || typeof this.oauthPort[methodName] !== 'function') {
        return {
          ok: false,
          supported: false,
          code: 'ERR_OAUTH_UNSUPPORTED',
          errors: ['MCP OAuth is not supported by this host version.'],
        };
      }
      try {
        const res = await this.oauthPort[methodName](payload);
        if (!res?.ok) {
          const rawCode = String(res?.code || res?.reason || '').trim();
          const code = sanitizeErrorCode(rawCode, fallbackCode);
          const errMsg = redactErrorMessage(res?.error || res?.reason || rawCode || fallbackMessage);
          return { ok: false, supported: true, code, errors: [errMsg] };
        }
        return {
          ok: true,
          supported: true,
          serverName: res.serverName || serverName,
          ...mapSuccess(res),
        };
      } catch (err) {
        const code = sanitizeErrorCode(err?.code, fallbackCode);
        const errMsg = redactErrorMessage(err?.message || fallbackMessage);
        return { ok: false, supported: true, code, errors: [errMsg] };
      }
    }

    async startServerOAuth({ serverName, openBrowser, mode } = {}) {
      const nameCheck = validateServerName(serverName);
      if (!nameCheck.ok) {
        return { ok: false, supported: this.supportsOAuth(), code: ERROR_CODES.VALIDATION_ERROR, errors: nameCheck.errors };
      }
      const result = await this._runOAuthPortAction(
        'startOAuthSignIn',
        serverName,
        { serverName, openBrowser, mode },
        'ERR_OAUTH_START_FAILED',
        'Failed to start MCP OAuth sign-in.',
        (res) => ({
          mode: typeof res.mode === 'string' && res.mode.trim() ? res.mode.trim() : null,
          rawAuthUrl: res.authUrl,
          opened: Boolean(res.opened),
        })
      );
      if (!result.ok) return result;

      const { rawAuthUrl, ...rest } = result;
      if (rawAuthUrl === undefined || rawAuthUrl === null || rawAuthUrl === '') {
        return { ...rest, authUrl: null };
      }
      const normalizedAuthUrl = normalizeSafeOAuthUrl(rawAuthUrl);
      if (!normalizedAuthUrl) {
        return {
          ok: false,
          supported: true,
          code: 'ERR_OAUTH_INVALID_URL',
          errors: ['OAuth provider returned an invalid or unsafe authorization URL.'],
        };
      }
      return { ...rest, authUrl: normalizedAuthUrl };
    }

    async completeServerOAuth({ serverName, authorizationCode } = {}) {
      const nameCheck = validateServerName(serverName);
      if (!nameCheck.ok) {
        return { ok: false, supported: this.supportsOAuth(), code: ERROR_CODES.VALIDATION_ERROR, errors: nameCheck.errors };
      }
      const cleanCode = typeof authorizationCode === 'string' ? authorizationCode.trim() : '';
      if (!cleanCode) {
        return {
          ok: false,
          supported: this.supportsOAuth(),
          code: ERROR_CODES.VALIDATION_ERROR,
          errors: ['Authorization code is required.'],
        };
      }
      return this._runOAuthPortAction(
        'completeOAuthSignIn',
        serverName,
        { serverName, authorizationCode: cleanCode },
        'ERR_OAUTH_COMPLETE_FAILED',
        'Failed to complete MCP OAuth sign-in.',
        (res) => extractHostRefreshMeta(res)
      );
    }

    async disconnectServerOAuth({ serverName, account } = {}) {
      const nameCheck = validateServerName(serverName);
      if (!nameCheck.ok) {
        return { ok: false, supported: this.supportsOAuth(), code: ERROR_CODES.VALIDATION_ERROR, errors: nameCheck.errors };
      }
      return this._runOAuthPortAction(
        'disconnectOAuth',
        serverName,
        { serverName, account },
        'ERR_OAUTH_DISCONNECT_FAILED',
        'Failed to disconnect MCP OAuth session.',
        (res) => extractHostRefreshMeta(res)
      );
    }
  }

  // --- module: host-config-store.mjs ---
  /**
   * Host Named-Scope Config Bridge Store Adapter (`src/adapters/antigravity/renderer/host-config-store.mjs`).
   *
   * SOLID Boundaries:
   * - SRP: Translates Extenra (`extenra`, v4.0.0+) `AddonContextV3` Named-Scope Config Bridge
   *   (`ctx.env.capabilities.hasConfigBridge`, `ctx.configBridge.scopes`, `ctx.configBridge.read`,
   *   `ctx.configBridge.write`) into the vendor-independent `ConfigStorePort` contract consumed by
   *   `src/core/manager-service.mjs`.
   * - DIP: `McpManagerService` and `native-mcp-panel.mjs` depend solely on `ConfigStorePort`,
   *   never directly on Electron IPC or host-specific bridge methods.
   */



  const HOST_CONFIG_SCOPES = Object.freeze({
    GLOBAL_MCP: 'antigravity:mcp-config',
    PLUGIN_MCP: 'antigravity:plugin-mcp-configs',
    LEGACY_MCP: 'antigravity:mcp-config-legacy',
  });

  const HOST_MCP_ACTIONS = Object.freeze({
    GET_STATES: 'get-states',
    START_OAUTH: 'start-oauth',
    COMPLETE_OAUTH: 'complete-oauth',
    DISCONNECT_OAUTH: 'disconnect-oauth',
    REFRESH_SERVER: 'refresh-server',
  });

  const REMOTE_HOST_NOT_CONNECTED_CODE = 'ERR_REMOTE_HOST_NOT_CONNECTED';

  const REMOTE_BRIDGE_DISCONNECTED_REASONS = Object.freeze([
    'ERR_REMOTE_HOST_NOT_CONNECTED',
    'ERR_REMOTE_CONFIG_BRIDGE_OFFLINE',
    'ERR_REMOTE_CONFIG_BRIDGE_READ_ONLY',
    'ERR_REMOTE_TRANSPORT_UNAVAILABLE',
  ]);

  /**
   * Returns `true` when an error or reason code indicates the Remote Web Host Bridge is disconnected.
   *
   * @param {unknown} reasonOrError
   * @returns {boolean}
   */
  function isRemoteBridgeDisconnectedReason(reasonOrError) {
    if (!reasonOrError) return false;
    const code = typeof reasonOrError === 'object' ? String(reasonOrError.code || '') : '';
    const msg = typeof reasonOrError === 'object' ? String(reasonOrError.message || reasonOrError.reason || '') : String(reasonOrError);
    const haystack = `${code} ${msg}`;
    return REMOTE_BRIDGE_DISCONNECTED_REASONS.some((token) => haystack.includes(token));
  }

  function createRemoteDisconnectedError(rawReason) {
    const err = new Error(String(rawReason || REMOTE_HOST_NOT_CONNECTED_CODE));
    err.code = REMOTE_HOST_NOT_CONNECTED_CODE;
    return err;
  }

  const DEFAULT_DISPLAY_PATHS = Object.freeze({
    [HOST_CONFIG_SCOPES.GLOBAL_MCP]: '~/.gemini/config/mcp_config.json',
    [HOST_CONFIG_SCOPES.LEGACY_MCP]: '~/.gemini/antigravity/mcp_config.json',
  });

  function resolveSnapshotRawText(res) {
    if (typeof res?.rawText === 'string') return res.rawText;
    if (res?.status === 'ok' && res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
      return `${JSON.stringify(res.data, null, 2)}\n`;
    }
    return null;
  }

  function findDeclaredScope(configBridge, scopeId) {
    if (!Array.isArray(configBridge?.scopes)) return null;
    return configBridge.scopes.find((s) => s && s.scopeId === scopeId) || null;
  }

  function hasDeclaredScope(configBridge, scopeId, requiredAccess = null) {
    if (!Array.isArray(configBridge?.scopes)) return true;
    const entry = findDeclaredScope(configBridge, scopeId);
    if (!entry) return false;
    if (requiredAccess === 'rw') return entry.access === 'rw';
    if (requiredAccess === 'ro') return entry.access === 'ro' || entry.access === 'rw';
    return true;
  }

  function resolveScopeDisplayPath(configBridge, scopeId, res = null) {
    if (typeof res?.displayPath === 'string' && res.displayPath.trim()) {
      return res.displayPath.trim();
    }
    const entry = findDeclaredScope(configBridge, scopeId);
    if (typeof entry?.displayPath === 'string' && entry.displayPath.trim()) {
      return entry.displayPath.trim();
    }
    return DEFAULT_DISPLAY_PATHS[scopeId] || '';
  }

  function scopeSupportsAction(configBridge, scopeId, actionId) {
    const entry = findDeclaredScope(configBridge, scopeId);
    if (Array.isArray(entry?.actions)) {
      return entry.actions.includes(actionId);
    }
    return true;
  }

  const SAFE_HOST_ERROR_CODE_RE = /^[A-Z][A-Z0-9_]{1,63}$/;

  function mapHostBridgeReasonToErrorCode(reason, fallbackCode = ERROR_CODES.IO_ERROR) {
    const code = String(reason || '').trim();
    if (!code) return fallbackCode;
    if (isRemoteBridgeDisconnectedReason(code)) {
      return REMOTE_HOST_NOT_CONNECTED_CODE;
    }
    if (code === 'ERR_CONFIG_CAS_CONFLICT' || code === ERROR_CODES.CONFLICT) {
      return ERROR_CODES.CONFLICT;
    }
    if (code === 'ERR_CONFIG_LOCK_BUSY' || code === ERROR_CODES.LOCK_BUSY) {
      return ERROR_CODES.LOCK_BUSY;
    }
    if (code === 'ERR_CONFIG_NO_BACKUPS_AVAILABLE' || code === 'ERR_CONFIG_BACKUP_NOT_FOUND') {
      return ERROR_CODES.NOT_FOUND;
    }
    if (
      code === 'ERR_CONFIG_INVALID_JSON' ||
      code === 'ERR_CONFIG_MUST_BE_OBJECT' ||
      code === 'ERR_CONFIG_UNSAFE_PROTO_KEY' ||
      code === 'ERR_CONFIG_FILE_TOO_LARGE' ||
      code === 'ERR_INVALID_EXPECTED_SHA256' ||
      code === 'ERR_INVALID_CONFIG_SCOPE_ID' ||
      code === 'ERR_INVALID_SERVER_NAME'
    ) {
      return ERROR_CODES.VALIDATION_ERROR;
    }
    if (
      code === 'ERR_CONFIG_SYMLINK_FORBIDDEN' ||
      code === 'ERR_CONFIG_ANCESTOR_SYMLINK_FORBIDDEN' ||
      code === 'ERR_CONFIG_BACKUP_SYMLINK_FORBIDDEN' ||
      code === 'ERR_CONFIG_RESERVED_PATH' ||
      code === 'ERR_CONFIG_SCOPE_READ_ONLY' ||
      code.startsWith('ERR_CONFIG_SCOPE_READ_ONLY:')
    ) {
      return ERROR_CODES.WRITE_JAIL_VIOLATION;
    }
    return SAFE_HOST_ERROR_CODE_RE.test(code) ? code : fallbackCode;
  }

  /**
   * Resolves the writable `AddonContextV3` `configBridge` object when global MCP scope access is granted.
   *
   * @param {Record<string, unknown> | null | undefined} ctx
   * @returns {Record<string, unknown> | null}
   */
  function resolveHostConfigBridge(ctx) {
    if (!ctx || typeof ctx !== 'object') return null;
    if (ctx.env?.capabilities?.hasConfigBridge !== true) return null;
    const bridge = ctx.configBridge;
    if (!bridge || typeof bridge !== 'object') return null;
    if (typeof bridge.read !== 'function' || typeof bridge.write !== 'function') {
      return null;
    }
    if (!hasDeclaredScope(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP, 'rw')) {
      return null;
    }
    return bridge;
  }

  /**
   * Creates a `ConfigStorePort` backed by Extenra `AddonContextV3` Named-Scope Config Bridge.
   *
   * @param {Record<string, unknown>} ctx
   * @returns {Readonly<import('../../../core/ports.mjs').ConfigStorePort>}
   */
  function createHostBridgeConfigStore(ctx) {
    const bridge = resolveHostConfigBridge(ctx);
    if (!bridge) {
      throw new TypeError(
        'Host Config Bridge requires ctx.env.capabilities.hasConfigBridge === true, ctx.configBridge.read/write(), and rw access to antigravity:mcp-config'
      );
    }

    async function readGlobalConfig() {
      const res = await bridge.read(HOST_CONFIG_SCOPES.GLOBAL_MCP);
      if (!res || typeof res !== 'object') {
        throw new Error('Host Config Bridge returned an invalid response for global MCP config.');
      }
      if (res.status === 'missing') {
        return {
          exists: false,
          rawText: '',
          sha256: null,
          displayPath: resolveScopeDisplayPath(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP, res),
        };
      }
      if (res.status === 'unavailable' || isRemoteBridgeDisconnectedReason(res.reason)) {
        throw createRemoteDisconnectedError(res.reason);
      }
      if (res.ok === false || res.status === 'error') {
        throw new Error(String(res.reason || 'ERR_CONFIG_READ_FAILED'));
      }
      const displayPath = resolveScopeDisplayPath(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP, res);
      const rawText = resolveSnapshotRawText(res);
      if (rawText === null) {
        throw new Error(String(res.reason || 'ERR_CONFIG_EMPTY_PAYLOAD'));
      }
      return {
        exists: true,
        rawText,
        sha256: typeof res.sha256 === 'string' && res.sha256.trim() ? res.sha256.trim() : null,
        displayPath,
      };
    }

    async function writeGlobalConfig({ rawText, expectedSha256 }) {
      try {
        const res = await bridge.write(
          HOST_CONFIG_SCOPES.GLOBAL_MCP,
          String(rawText ?? ''),
          { expectedSha256: expectedSha256 ?? null }
        );
        if (!res || typeof res !== 'object') {
          return {
            ok: false,
            code: ERROR_CODES.IO_ERROR,
            error: 'Host Config Bridge returned an invalid write response.',
            actualSha256: null,
          };
        }
        if (!res.ok) {
          return {
            ok: false,
            code: mapHostBridgeReasonToErrorCode(res.reason),
            error: String(res.reason || 'Failed to write mcp_config.json via Host Config Bridge.'),
            actualSha256: typeof res.currentSha256 === 'string' ? res.currentSha256 : null,
          };
        }
        const hostRefreshed = typeof res.hostRefreshed === 'boolean' ? res.hostRefreshed : undefined;
        const hostRefreshReason =
          typeof res.hostRefreshReason === 'string' && res.hostRefreshReason.trim()
            ? res.hostRefreshReason.trim()
            : null;
        return {
          ok: true,
          sha256: typeof res.currentSha256 === 'string' ? res.currentSha256 : null,
          backupFileName: typeof res.backupFileName === 'string' ? res.backupFileName : null,
          ...(hostRefreshed === undefined ? {} : { hostRefreshed, hostRefreshReason }),
        };
      } catch (err) {
        const rawReason = String(err?.code || err?.message || '').trim();
        return {
          ok: false,
          code: mapHostBridgeReasonToErrorCode(rawReason),
          error: rawReason || 'Host Config Bridge write failed.',
          actualSha256: null,
        };
      }
    }

    async function readPluginConfigs() {
      if (!hasDeclaredScope(bridge, HOST_CONFIG_SCOPES.PLUGIN_MCP, 'ro')) {
        return [];
      }
      const res = await bridge.read(HOST_CONFIG_SCOPES.PLUGIN_MCP);
      if (!res || typeof res !== 'object') {
        throw new Error('Host Config Bridge returned an invalid response for plugin MCP configs.');
      }
      if (res.status === 'missing') {
        return [];
      }
      if (res.status === 'unavailable' || isRemoteBridgeDisconnectedReason(res.reason)) {
        throw createRemoteDisconnectedError(res.reason);
      }
      if (res.ok === false || res.status === 'error') {
        throw new Error(String(res.reason || 'ERR_CONFIG_PLUGIN_READ_FAILED'));
      }
      const rawItems = Array.isArray(res.items) ? res.items : [];
      const normalized = [];
      for (const item of rawItems) {
        if (!item || typeof item !== 'object') continue;
        if (item.status !== 'ok') continue;
        const rawText = resolveSnapshotRawText(item);
        if (rawText === null) continue;
        const rawId = String(item.pluginId || '').trim();
        if (!rawId) continue;
        const colonIdx = rawId.indexOf(':');
        const lastColonIdx = rawId.lastIndexOf(':');
        const pluginScope = rawId.startsWith('workspace:') ? 'workspace' : 'global';
        const pluginDir = lastColonIdx >= 0 ? rawId.slice(lastColonIdx + 1).trim() : rawId;
        if (!pluginDir) continue;
        const pluginId = colonIdx >= 0 ? rawId : `${pluginScope}:${pluginDir}`;
        const metaObj =
          (item.meta && typeof item.meta === 'object' ? item.meta : null) ||
          (item.pluginMeta && typeof item.pluginMeta === 'object' ? item.pluginMeta : null);
        const pluginName =
          (typeof metaObj?.displayName === 'string' && metaObj.displayName.trim()) || pluginDir;
        const pluginVersion =
          typeof metaObj?.version === 'string' && metaObj.version.trim() ? metaObj.version.trim() : null;
        const itemDisplayPath =
          (typeof item.displayPath === 'string' && item.displayPath.trim()) ||
          (pluginScope === 'workspace'
            ? `<workspace>/.agents/plugins/${pluginDir}/mcp_config.json`
            : `~/.gemini/config/plugins/${pluginDir}/mcp_config.json`);
        normalized.push({
          pluginId,
          pluginScope,
          pluginName,
          ...(pluginVersion ? { pluginVersion } : {}),
          pluginDir,
          rawText,
          displayPath: itemDisplayPath,
        });
      }
      return normalized;
    }

    async function readLegacyConfig() {
      if (!hasDeclaredScope(bridge, HOST_CONFIG_SCOPES.LEGACY_MCP, 'ro')) {
        return { exists: false, rawText: '', displayPath: '' };
      }
      try {
        const res = await bridge.read(HOST_CONFIG_SCOPES.LEGACY_MCP);
        if (!res || typeof res !== 'object' || res.ok === false || res.status === 'missing' || res.status === 'error') {
          return { exists: false, rawText: '', displayPath: '' };
        }
        const rawText = resolveSnapshotRawText(res);
        if (rawText === null) {
          return { exists: false, rawText: '', displayPath: '' };
        }
        return {
          exists: true,
          rawText,
          displayPath: resolveScopeDisplayPath(bridge, HOST_CONFIG_SCOPES.LEGACY_MCP, res),
        };
      } catch {
        return { exists: false, rawText: '', displayPath: '' };
      }
    }

    function supportsHostRefresh() {
      if (typeof bridge.refresh !== 'function') return false;
      const entry = findDeclaredScope(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP);
      return entry?.supportsRefresh !== false;
    }

    function canInvokeServerRefreshAction() {
      return (
        typeof bridge.invokeAction === 'function' &&
        scopeSupportsAction(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP, HOST_MCP_ACTIONS.REFRESH_SERVER)
      );
    }

    function supportsServerRefresh() {
      return canInvokeServerRefreshAction() || supportsHostRefresh();
    }

    function normalizeRefreshOutcome(res, fallbackMsg, extra = {}) {
      if (!res || typeof res !== 'object') {
        return {
          ok: false,
          supported: true,
          hostRefreshed: false,
          hostRefreshReason: 'ERR_HOST_REFRESH_REQUEST_FAILED',
          code: ERROR_CODES.IO_ERROR,
          error: 'Host Config Bridge returned an invalid refresh response.',
          ...extra,
        };
      }
      const rawReason = String(res.hostRefreshReason || res.reason || '').trim() || null;
      const refreshed = Boolean(res.ok && res.hostRefreshed === true);
      if (!refreshed) {
        const redactedReason = rawReason ? redactErrorMessage(rawReason) : 'ERR_HOST_REFRESH_REQUEST_FAILED';
        return {
          ok: false,
          supported: rawReason !== 'ERR_HOST_REFRESH_UNSUPPORTED',
          hostRefreshed: false,
          hostRefreshReason: redactedReason,
          code: mapHostBridgeReasonToErrorCode(
            rawReason || 'ERR_HOST_REFRESH_REQUEST_FAILED',
            'ERR_HOST_REFRESH_REQUEST_FAILED'
          ),
          error: rawReason ? redactErrorMessage(rawReason) : fallbackMsg,
          ...extra,
        };
      }
      return {
        ok: true,
        supported: true,
        hostRefreshed: true,
        hostRefreshReason: null,
        ...extra,
      };
    }

    function buildRefreshExceptionOutcome(err, extra = {}) {
      const rawReason = String(err?.code || err?.message || '').trim() || 'ERR_HOST_REFRESH_REQUEST_FAILED';
      return {
        ok: false,
        supported: true,
        hostRefreshed: false,
        hostRefreshReason: redactErrorMessage(rawReason),
        code: mapHostBridgeReasonToErrorCode(rawReason, 'ERR_HOST_REFRESH_REQUEST_FAILED'),
        error: redactErrorMessage(rawReason),
        ...extra,
      };
    }

    async function refreshGlobalConfig() {
      if (typeof bridge.refresh !== 'function') {
        return {
          ok: false,
          supported: false,
          hostRefreshed: false,
          hostRefreshReason: 'ERR_HOST_REFRESH_UNSUPPORTED',
          code: 'ERR_HOST_REFRESH_UNSUPPORTED',
          error: 'Host Config Bridge refresh is not supported by this host version.',
        };
      }
      try {
        const res = await bridge.refresh(HOST_CONFIG_SCOPES.GLOBAL_MCP);
        return normalizeRefreshOutcome(res, 'Host MCP server refresh failed.');
      } catch (err) {
        return buildRefreshExceptionOutcome(err);
      }
    }

    async function fallbackRefreshGlobalForServer(cleanName) {
      if (!supportsHostRefresh()) {
        return {
          ok: false,
          supported: false,
          serverName: cleanName,
          hostRefreshed: false,
          hostRefreshReason: 'ERR_HOST_REFRESH_UNSUPPORTED',
          code: 'ERR_HOST_REFRESH_UNSUPPORTED',
          error: 'Host MCP server refresh is not supported by this host version.',
        };
      }
      const fallbackRes = await refreshGlobalConfig();
      return {
        ...fallbackRes,
        serverName: cleanName,
        fallbackUsed: true,
      };
    }

    async function refreshServer({ serverName } = {}) {
      const cleanName = typeof serverName === 'string' ? serverName.trim() : '';
      if (
        !cleanName ||
        cleanName.length > 128 ||
        /[\x00-\x1f\x7f]/.test(cleanName) ||
        FORBIDDEN_OBJECT_KEYS.has(cleanName)
      ) {
        return {
          ok: false,
          supported: supportsServerRefresh(),
          serverName: '',
          hostRefreshed: false,
          hostRefreshReason: 'ERR_INVALID_SERVER_NAME',
          code: ERROR_CODES.VALIDATION_ERROR,
          error: 'Server name is invalid.',
        };
      }
      if (!canInvokeServerRefreshAction()) {
        return fallbackRefreshGlobalForServer(cleanName);
      }
      try {
        const res = await bridge.invokeAction(
          HOST_CONFIG_SCOPES.GLOBAL_MCP,
          HOST_MCP_ACTIONS.REFRESH_SERVER,
          { serverName: cleanName }
        );
        if (res && typeof res === 'object' && !res.ok && String(res.reason || '').trim() === 'ERR_CONFIG_ACTION_NOT_SUPPORTED') {
          return fallbackRefreshGlobalForServer(cleanName);
        }
        const resolvedName =
          typeof res?.serverName === 'string' && res.serverName.trim() ? res.serverName.trim() : cleanName;
        return normalizeRefreshOutcome(res, 'Host MCP server refresh failed.', {
          serverName: resolvedName,
          fallbackUsed: false,
        });
      } catch (err) {
        const rawReason = String(err?.code || err?.message || '').trim();
        if (rawReason === 'ERR_CONFIG_ACTION_NOT_SUPPORTED') {
          return fallbackRefreshGlobalForServer(cleanName);
        }
        return buildRefreshExceptionOutcome(err, { serverName: cleanName, fallbackUsed: false });
      }
    }

    const globalScopeEntry = findDeclaredScope(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP);
    const backupsEnabled =
      ctx.env?.capabilities?.hasConfigBackups !== false && globalScopeEntry?.supportsBackups !== false;

    async function listBackups() {
      try {
        const res = await bridge.listBackups(HOST_CONFIG_SCOPES.GLOBAL_MCP);
        if (!res || typeof res !== 'object') {
          return { ok: false, code: ERROR_CODES.IO_ERROR, error: 'Host Config Bridge returned an invalid backup list response.', backups: [] };
        }
        if (!res.ok) {
          const rawReason = String(res.reason || 'ERR_CONFIG_LIST_BACKUPS_FAILED').trim();
          return {
            ok: false,
            code: mapHostBridgeReasonToErrorCode(rawReason),
            error: redactErrorMessage(rawReason),
            backups: [],
          };
        }
        const backups = Array.isArray(res.backups)
          ? res.backups
              .filter((b) => b && typeof b === 'object' && typeof b.fileName === 'string' && b.fileName.trim())
              .map((b) => ({
                fileName: b.fileName.trim(),
                sizeBytes: Number.isFinite(Number(b.sizeBytes)) ? Math.max(0, Number(b.sizeBytes)) : 0,
                modifiedAt: typeof b.modifiedAt === 'string' ? b.modifiedAt : '',
              }))
          : [];
        return { ok: true, backups };
      } catch (err) {
        const rawReason = String(err?.code || err?.message || 'ERR_CONFIG_LIST_BACKUPS_FAILED').trim();
        return {
          ok: false,
          code: mapHostBridgeReasonToErrorCode(rawReason),
          error: redactErrorMessage(rawReason),
          backups: [],
        };
      }
    }

    async function restoreLastBackup({ expectedSha256, backupFileName = null } = {}) {
      try {
        const opts = {
          expectedSha256: expectedSha256 ?? null,
          ...(typeof backupFileName === 'string' && backupFileName.trim() ? { backupFileName: backupFileName.trim() } : {}),
        };
        const res = await bridge.restoreBackup(HOST_CONFIG_SCOPES.GLOBAL_MCP, opts);
        if (!res || typeof res !== 'object') {
          return {
            ok: false,
            code: ERROR_CODES.IO_ERROR,
            error: 'Host Config Bridge returned an invalid backup restore response.',
            actualSha256: null,
          };
        }
        if (!res.ok) {
          const rawReason = String(res.reason || 'No backup available to restore.').trim();
          return {
            ok: false,
            code: mapHostBridgeReasonToErrorCode(rawReason),
            error: redactErrorMessage(rawReason),
            actualSha256: typeof res.currentSha256 === 'string' ? res.currentSha256 : null,
          };
        }
        return {
          ok: true,
          sha256: typeof res.currentSha256 === 'string' ? res.currentSha256 : null,
          ...(typeof res.restoredFrom === 'string' && res.restoredFrom.trim() ? { restoredFrom: res.restoredFrom.trim() } : {}),
          ...normalizeHostRefreshFields(res),
        };
      } catch (err) {
        const rawReason = String(err?.code || err?.message || 'Host Config Bridge backup restore failed.').trim();
        return {
          ok: false,
          code: mapHostBridgeReasonToErrorCode(rawReason),
          error: redactErrorMessage(rawReason),
          actualSha256: null,
        };
      }
    }

    const store = {
      readGlobalConfig,
      writeGlobalConfig,
      readPluginConfigs,
      readLegacyConfig,
      supportsHostRefresh,
      refreshGlobalConfig,
      supportsServerRefresh,
      refreshServer,
    };
    if (backupsEnabled && typeof bridge.listBackups === 'function') {
      store.listBackups = listBackups;
    }
    if (backupsEnabled && typeof bridge.restoreBackup === 'function') {
      store.restoreLastBackup = restoreLastBackup;
    }
    return Object.freeze(store);
  }

  function normalizeHostRefreshFields(res) {
    if (typeof res?.hostRefreshed !== 'boolean') return {};
    const hostRefreshReason =
      typeof res.hostRefreshReason === 'string' && res.hostRefreshReason.trim()
        ? res.hostRefreshReason.trim()
        : null;
    return { hostRefreshed: res.hostRefreshed, hostRefreshReason };
  }

  /**
   * Creates a `RuntimeInspectorPort` delegating to the `antigravity:mcp-config` `get-states` scope action.
   *
   * @param {Record<string, unknown>} ctx
   * @returns {Readonly<import('../../../core/ports.mjs').RuntimeInspectorPort> | null}
   */
  function createHostBridgeRuntimeInspector(ctx) {
    const bridge = resolveHostConfigBridge(ctx);
    if (
      !bridge ||
      typeof bridge.invokeAction !== 'function' ||
      !scopeSupportsAction(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP, HOST_MCP_ACTIONS.GET_STATES)
    ) {
      return null;
    }

    async function inspectRuntime() {
      try {
        const res = await bridge.invokeAction(HOST_CONFIG_SCOPES.GLOBAL_MCP, HOST_MCP_ACTIONS.GET_STATES, {});
        if (!res || typeof res !== 'object' || res.ok !== true) {
          return { available: false, isLoading: false, servers: {}, plugins: [] };
        }
        const rawServers = res.servers && typeof res.servers === 'object' ? res.servers : {};
        const servers = Object.create(null);
        for (const [name, entry] of Object.entries(rawServers)) {
          if (!name || !entry || typeof entry !== 'object') continue;
          servers[name] = {
            status: String(entry.status || 'UNKNOWN'),
            toolCount: Number.isFinite(Number(entry.toolCount)) ? Math.max(0, Number(entry.toolCount)) : 0,
            toolNames: [],
            hasAuthToken: Boolean(entry.hasAuthToken),
            needsAuth: Boolean(entry.needsAuth),
            error: typeof entry.error === 'string' && entry.error.trim() ? redactErrorMessage(entry.error.trim()) : null,
          };
        }
        return {
          available: true,
          isLoading: Boolean(res.isLoading),
          servers,
          plugins: [],
        };
      } catch {
        return { available: false, isLoading: false, servers: {}, plugins: [] };
      }
    }

    return Object.freeze({ inspectRuntime });
  }

  /**
   * Creates an `McpOAuthPort` delegating to `start-oauth`, `complete-oauth`, and `disconnect-oauth` scope actions.
   *
   * @param {Record<string, unknown>} ctx
   * @returns {Readonly<import('../../../core/ports.mjs').McpOAuthPort> | null}
   */
  function createHostBridgeOAuthPort(ctx) {
    const bridge = resolveHostConfigBridge(ctx);
    if (
      !bridge ||
      typeof bridge.invokeAction !== 'function' ||
      !scopeSupportsAction(bridge, HOST_CONFIG_SCOPES.GLOBAL_MCP, HOST_MCP_ACTIONS.START_OAUTH)
    ) {
      return null;
    }

    function supportsOAuth() {
      return true;
    }

    async function invokeOAuthAction(actionId, payload, fallbackReason) {
      try {
        const res = await bridge.invokeAction(HOST_CONFIG_SCOPES.GLOBAL_MCP, actionId, payload);
        if (!res || typeof res !== 'object') {
          return { ok: false, code: ERROR_CODES.IO_ERROR, error: 'Host Config Bridge returned an invalid OAuth response.' };
        }
        if (!res.ok) {
          const rawReason = String(res.reason || res.error || fallbackReason).trim();
          return {
            ok: false,
            code: mapHostBridgeReasonToErrorCode(rawReason, fallbackReason),
            error: redactErrorMessage(rawReason),
          };
        }
        return { ok: true, res };
      } catch (err) {
        const rawReason = String(err?.code || err?.message || fallbackReason).trim();
        return {
          ok: false,
          code: mapHostBridgeReasonToErrorCode(rawReason, fallbackReason),
          error: redactErrorMessage(rawReason),
        };
      }
    }

    async function startOAuthSignIn({ serverName, openBrowser, mode } = {}) {
      const payload = { serverName: String(serverName || '') };
      if (typeof openBrowser === 'boolean') payload.openBrowser = openBrowser;
      if (typeof mode === 'string' && mode.trim()) payload.mode = mode.trim();

      const outcome = await invokeOAuthAction(HOST_MCP_ACTIONS.START_OAUTH, payload, 'ERR_OAUTH_START_FAILED');
      if (!outcome.ok) return outcome;
      const { res } = outcome;
      let normalizedAuthUrl = null;
      if (res.authUrl !== undefined && res.authUrl !== null && res.authUrl !== '') {
        normalizedAuthUrl = normalizeSafeOAuthUrl(res.authUrl);
        if (!normalizedAuthUrl) {
          return { ok: false, code: 'ERR_OAUTH_INVALID_URL', error: 'ERR_OAUTH_INVALID_URL' };
        }
      }
      return {
        ok: true,
        serverName: typeof res.serverName === 'string' && res.serverName.trim() ? res.serverName.trim() : payload.serverName,
        mode: typeof res.mode === 'string' && res.mode.trim() ? res.mode.trim() : null,
        authUrl: normalizedAuthUrl,
        opened: Boolean(res.opened),
      };
    }

    async function completeOAuthSignIn({ serverName, authorizationCode } = {}) {
      const payload = {
        serverName: String(serverName || ''),
        authorizationCode: String(authorizationCode || ''),
      };
      const outcome = await invokeOAuthAction(HOST_MCP_ACTIONS.COMPLETE_OAUTH, payload, 'ERR_OAUTH_COMPLETE_FAILED');
      if (!outcome.ok) return outcome;
      const { res } = outcome;
      return {
        ok: true,
        serverName: typeof res.serverName === 'string' && res.serverName.trim() ? res.serverName.trim() : payload.serverName,
        ...normalizeHostRefreshFields(res),
      };
    }

    async function disconnectOAuth({ serverName, account } = {}) {
      const payload = { serverName: String(serverName || '') };
      if (typeof account === 'string' && account.trim()) payload.account = account.trim();
      const outcome = await invokeOAuthAction(HOST_MCP_ACTIONS.DISCONNECT_OAUTH, payload, 'ERR_OAUTH_DISCONNECT_FAILED');
      if (!outcome.ok) return outcome;
      const { res } = outcome;
      return {
        ok: true,
        serverName: typeof res.serverName === 'string' && res.serverName.trim() ? res.serverName.trim() : payload.serverName,
        ...normalizeHostRefreshFields(res),
      };
    }

    return Object.freeze({
      supportsOAuth,
      startOAuthSignIn,
      completeOAuthSignIn,
      disconnectOAuth,
    });
  }

  // --- module: storage-draft-config-store.mjs ---
  /**
   * AddonContextV3 Storage-Backed Draft Config Store (`src/adapters/antigravity/renderer/storage-draft-config-store.mjs`).
   *
   * SOLID Boundaries:
   * - SRP: Implements the vendor-independent `ConfigStorePort` contract over `ctx.storage`
   *   (`get`/`set`/`onDidChange`) for surfaces where local filesystem Config Bridge is unavailable
   *   (e.g., Remote Web or restricted Desktop). Enforces UTF-8 SHA-256 CAS guards and byte budgets.
   * - LSP / DIP: Drop-in substitute for `HostBridgeConfigStore` consumed by `McpManagerService`
   *   and `native-mcp-panel.mjs` with zero direct `window.localStorage` or `settingsBridge` calls.
   */


  const STORAGE_DRAFT_SCHEMA_VERSION = 1;
  const STORAGE_DRAFT_MAX_BYTES = 240000;
  const STORAGE_DRAFT_KEY = 'remote-draft:v1';
  const STORAGE_DRAFT_DISPLAY_PATH = 'browser-draft://mcp_config.json (ctx.storage)';

  function utf8ByteLength(text) {
    const s = String(text ?? '');
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(s).length;
    }
    return s.length;
  }

  function extractDraftRawText(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
    if (typeof record.rawText === 'string') return record.rawText;
    if (record.mcpServers && typeof record.mcpServers === 'object' && !Array.isArray(record.mcpServers)) {
      return `${JSON.stringify({ mcpServers: record.mcpServers }, null, 2)}\n`;
    }
    return null;
  }

  /**
   * Creates a `ConfigStorePort` storing offline browser MCP configuration drafts inside scoped `ctx.storage`.
   *
   * @param {{ get: (key: string) => Promise<unknown>, set: (key: string, value: unknown) => Promise<unknown>, compareAndSet?: (key: string, expected: unknown, next: unknown) => Promise<boolean> }} storage
   * @param {{ key?: string }} [options]
   * @returns {Readonly<import('../../../core/ports.mjs').ConfigStorePort>}
   */
  function createStorageDraftConfigStore(storage, { key = STORAGE_DRAFT_KEY } = {}) {
    if (!storage || typeof storage.get !== 'function' || typeof storage.set !== 'function') {
      throw new TypeError('Storage draft config store requires ctx.storage.get() and ctx.storage.set()');
    }

    let cachedSha256 = null;

    async function readCurrentState() {
      const record = await storage.get(key);
      const rawText = extractDraftRawText(record);
      if (rawText === null) {
        cachedSha256 = null;
        return { exists: false, rawText: '', sha256: null, record };
      }
      const sha256 = await sha256Hex(rawText);
      cachedSha256 = sha256;
      return { exists: true, rawText, sha256, record };
    }

    async function readGlobalConfig() {
      const cur = await readCurrentState();
      return {
        exists: cur.exists,
        rawText: cur.rawText,
        sha256: cur.sha256,
        displayPath: STORAGE_DRAFT_DISPLAY_PATH,
      };
    }

    async function writeGlobalConfig({ rawText, expectedSha256 }) {
      const nextText = String(rawText ?? '');
      if (utf8ByteLength(nextText) > STORAGE_DRAFT_MAX_BYTES) {
        return {
          ok: false,
          code: ERROR_CODES.VALIDATION_ERROR,
          error: `Remote draft exceeds maximum size (${STORAGE_DRAFT_MAX_BYTES} bytes).`,
          actualSha256: cachedSha256,
        };
      }

      const cur = await readCurrentState();
      const expected = expectedSha256 ?? null;
      if (expected !== cur.sha256) {
        return {
          ok: false,
          code: ERROR_CODES.CONFLICT,
          error: 'MCP draft changed in another tab or session (CAS conflict). Reload latest before retrying.',
          actualSha256: cur.sha256,
        };
      }

      const nextSha256 = await sha256Hex(nextText);
      const payload = {
        schemaVersion: STORAGE_DRAFT_SCHEMA_VERSION,
        rawText: nextText,
        updatedAt: new Date().toISOString(),
      };

      try {
        const useAtomicCas = typeof storage.compareAndSet === 'function';
        const saved = useAtomicCas
          ? await storage.compareAndSet(key, cur.record, payload)
          : await storage.set(key, payload);
        if (saved === false) {
          if (useAtomicCas) {
            const latest = await readCurrentState();
            return {
              ok: false,
              code: ERROR_CODES.CONFLICT,
              error: 'MCP draft changed in another tab or session (CAS conflict). Reload latest before retrying.',
              actualSha256: latest.sha256,
            };
          }
          return {
            ok: false,
            code: ERROR_CODES.IO_ERROR,
            error: 'Failed to persist MCP draft to ctx.storage.',
            actualSha256: cur.sha256,
          };
        }
        cachedSha256 = nextSha256;
        return {
          ok: true,
          sha256: nextSha256,
          backupFileName: null,
        };
      } catch (err) {
        const rawReason = String(err?.code || err?.message || '').trim();
        if (rawReason.includes('ERR_STORAGE_CONFLICT')) {
          const latest = await readCurrentState();
          return {
            ok: false,
            code: ERROR_CODES.CONFLICT,
            error: 'MCP draft changed in another tab or session (CAS conflict). Reload latest before retrying.',
            actualSha256: latest.sha256,
          };
        }
        const isValidation =
          rawReason.includes('QUOTA') ||
          rawReason.includes('TOO_LARGE') ||
          rawReason.includes('INVALID') ||
          rawReason.includes('PROTO');
        return {
          ok: false,
          code: isValidation ? ERROR_CODES.VALIDATION_ERROR : ERROR_CODES.IO_ERROR,
          error: rawReason || 'Failed to persist MCP draft to ctx.storage.',
          actualSha256: cur.sha256,
        };
      }
    }

    async function readPluginConfigs() {
      return [];
    }

    async function readLegacyConfig() {
      return { exists: false, rawText: '', displayPath: '' };
    }

    return Object.freeze({
      readGlobalConfig,
      writeGlobalConfig,
      readPluginConfigs,
      readLegacyConfig,
    });
  }

  // --- module: host-runtime.mjs ---
  /**
   * AddonContextV3 Runtime Adapter (`src/adapters/antigravity/renderer/host-runtime.mjs`).
   *
   * SOLID Boundaries:
   * - SRP: Validates `AddonContextV3` (`apiVersion === 3`), branches strictly on abstract
   *   `ctx.env.surface` / `ctx.env.layoutMode` / `ctx.env.capabilities.hasConfigBridge` (zero
   *   `hostProfileId`, zero raw DOM scraping, zero `window.localStorage`), manages `ctx.storage`
   *   language persistence, and exposes a narrow capability facade to UI adapters.
   * - DIP: `mcp-v3-shell.mjs` and `native-mcp-panel.mjs` depend on this capability port rather
   *   than host internals.
   */


  const LANG_STORAGE_KEY = 'lang';
  const REMOTE_BRIDGE_CHANGED_EVENT = 'host:remote-bridge-changed';

  /**
   * Normalizes a BCP-47 locale string into a supported UI language code (`"ko"`, `"en"`, or `""`).
   *
   * @param {unknown} raw
   * @returns {'ko' | 'en' | ''}
   */
  function normalizeLangCode(raw) {
    const val = String(raw || '').trim().toLowerCase();
    if (val === 'ko' || val.startsWith('ko-') || val.startsWith('ko_')) return 'ko';
    if (val === 'en' || val.startsWith('en-') || val.startsWith('en_')) return 'en';
    return '';
  }

  /**
   * Creates a visibility-aware bounded polling scheduler that pauses while hidden and resumes immediately when visible.
   *
   * @param {{ runtime?: Record<string, Function>, intervalMs?: number, maxAttempts?: number, isActive?: () => boolean, onTick: (ctx: { target: unknown, attempts: number, isLastAttempt: boolean, isCurrent: () => boolean }) => Promise<boolean> | boolean }} options
   * @returns {Readonly<{ start: (nextTarget: unknown) => void, stop: () => void, onVisibility: (visible: boolean) => void }>}
   */
  function createVisibilityAwarePoller({
    runtime,
    intervalMs = 1500,
    maxAttempts = 6,
    isActive = () => true,
    onTick,
  }) {
    let timer = null;
    let target = null;
    let attempts = 0;
    let paused = false;
    let inFlightGen = null;
    let generation = 0;

    function scheduleTimeout(fn, delayMs) {
      return typeof runtime?.setTimeout === 'function' ? runtime.setTimeout(fn, delayMs) : setTimeout(fn, delayMs);
    }

    function cancelTimeout(id) {
      if (typeof runtime?.clearTimeout === 'function') {
        runtime.clearTimeout(id);
      } else {
        clearTimeout(id);
      }
    }

    function isHostVisible() {
      return typeof runtime?.isVisible === 'function' ? runtime.isVisible() !== false : true;
    }

    function stop() {
      generation += 1;
      if (timer !== null) {
        cancelTimeout(timer);
        timer = null;
      }
      target = null;
      attempts = 0;
      paused = false;
      inFlightGen = null;
    }

    function scheduleNext(expectedTarget, expectedGen) {
      if (!isActive() || generation !== expectedGen || target !== expectedTarget) return;
      if (!isHostVisible()) {
        paused = true;
        return;
      }
      paused = false;
      timer = scheduleTimeout(() => {
        timer = null;
        void tick(expectedTarget, expectedGen);
      }, Math.max(10, Number(intervalMs) || 1500));
    }

    async function tick(expectedTarget, expectedGen) {
      if (
        !isActive() ||
        generation !== expectedGen ||
        target !== expectedTarget ||
        inFlightGen === expectedGen
      ) {
        return;
      }
      if (!isHostVisible()) {
        paused = true;
        return;
      }
      inFlightGen = expectedGen;
      try {
        attempts += 1;
        const done = await onTick({
          target: expectedTarget,
          attempts,
          isLastAttempt: attempts >= maxAttempts,
          isCurrent: () => isActive() && generation === expectedGen && target === expectedTarget,
        });
        if (
          !isActive() ||
          generation !== expectedGen ||
          target !== expectedTarget ||
          done ||
          attempts >= maxAttempts
        ) {
          return;
        }
        scheduleNext(expectedTarget, expectedGen);
      } finally {
        if (inFlightGen === expectedGen) {
          inFlightGen = null;
        }
      }
    }

    function start(nextTarget) {
      stop();
      if (!isActive() || maxAttempts <= 0) return;
      target = nextTarget;
      attempts = 0;
      scheduleNext(nextTarget, generation);
    }

    function onVisibility(visible) {
      if (!isActive() || target === null) return;
      if (visible === false) {
        if (timer !== null) {
          cancelTimeout(timer);
          timer = null;
        }
        paused = true;
        return;
      }
      if (visible === true && (paused || timer !== null)) {
        if (timer !== null) {
          cancelTimeout(timer);
          timer = null;
        }
        paused = false;
        void tick(target, generation);
      }
    }

    return Object.freeze({ start, stop, onVisibility });
  }

  /**
   * Validates that `ctx` conforms to the required `AddonContextV3` (`apiVersion === 3`) capability shape.
   *
   * @param {unknown} ctx
   * @returns {Record<string, unknown>}
   */
  function assertAddonContextV3(ctx) {
    if (!ctx || typeof ctx !== 'object') {
      throw new Error('ERR_MISSING_ADDON_CONTEXT_V3');
    }
    if (ctx.apiVersion !== 3) {
      throw new Error(`ERR_UNSUPPORTED_ADDON_API_VERSION:${String(ctx.apiVersion)}`);
    }
    for (const ns of ['meta', 'env', 'ui', 'storage', 'i18n', 'theme', 'lifecycle']) {
      if (!ctx[ns] || typeof ctx[ns] !== 'object') {
        throw new Error(`ERR_INVALID_ADDON_CONTEXT_V3:${ns}`);
      }
    }
    for (const fn of ['openPanel', 'openModal', 'registerSettingsPage', 'registerStatusItem', 'registerCommand', 'showToast', 'confirm']) {
      if (typeof ctx.ui[fn] !== 'function') {
        throw new Error(`ERR_INVALID_ADDON_CONTEXT_V3:ui.${fn}`);
      }
    }
    for (const fn of ['get', 'set', 'onDidChange']) {
      if (typeof ctx.storage[fn] !== 'function') {
        throw new Error(`ERR_INVALID_ADDON_CONTEXT_V3:storage.${fn}`);
      }
    }
    if (typeof ctx.lifecycle.onDispose !== 'function') {
      throw new Error('ERR_INVALID_ADDON_CONTEXT_V3:lifecycle.onDispose');
    }
    return ctx;
  }

  /**
   * Creates the capability facade wrapping `AddonContextV3` for `mcp-v3-shell.mjs` and `native-mcp-panel.mjs`.
   *
   * @param {{ ctx: Record<string, unknown>, doc?: Document | null }} options
   * @returns {Readonly<Record<string, unknown>>}
   */
  function createHostRuntime({ ctx, doc = typeof document !== 'undefined' ? document : null }) {
    const v3 = assertAddonContextV3(ctx);
    const pluginId = String(v3.meta.pluginId || 'antigravity-mcp-manager');
    const displayName = String(v3.meta.displayName || 'Antigravity MCP Manager');
    const version = String(v3.meta.version || '5.0.1');
    const trustLevel = String(v3.meta.trustLevel || 'restricted');
    const surface = v3.env.surface === 'remote-web' ? 'remote-web' : 'desktop';
    const hostVersion =
      typeof v3.env.hostVersion === 'string' && v3.env.hostVersion.trim() ? v3.env.hostVersion.trim() : null;

    let savedLang = '';

    function detectDefaultLang() {
      try {
        const locale =
          typeof v3.i18n.getLanguage === 'function'
            ? v3.i18n.getLanguage()
            : typeof v3.i18n.getLocale === 'function'
              ? v3.i18n.getLocale()
              : 'en';
        return normalizeLangCode(locale) || 'en';
      } catch {
        return 'en';
      }
    }

    function readSavedLang() {
      return savedLang;
    }

    function resolveEffectiveLang() {
      if (savedLang === 'ko' || savedLang === 'en') return savedLang;
      return detectDefaultLang();
    }

    async function loadSavedLang() {
      try {
        const stored = await v3.storage.get(LANG_STORAGE_KEY);
        savedLang = normalizeLangCode(stored);
      } catch {
        // Ignore storage read errors; fall back to host locale
      }
      return resolveEffectiveLang();
    }

    function writeSavedLang(lang) {
      const norm = normalizeLangCode(lang);
      if (!norm) return false;
      savedLang = norm;
      if (typeof v3.i18n.setLocale === 'function') {
        try {
          v3.i18n.setLocale(norm, { persist: true });
        } catch {
          // Ignore host locale sync errors; still persist plugin storage preference
        }
      }
      try {
        Promise.resolve(v3.storage.set(LANG_STORAGE_KEY, norm)).catch(() => {});
        return true;
      } catch {
        return false;
      }
    }

    function getSurface() {
      return surface;
    }

    function getLayoutMode() {
      return String(v3.env.layoutMode || 'desktop');
    }

    function hasConfigBridge() {
      return Boolean(resolveHostConfigBridge(v3));
    }

    function getRemoteBridgeState() {
      if (typeof v3.env.getRemoteBridgeState === 'function') {
        try {
          const st = v3.env.getRemoteBridgeState();
          if (st && typeof st === 'object') {
            return {
              available: Boolean(st.available),
              connected: Boolean(st.connected),
              baseUrl: typeof st.baseUrl === 'string' && st.baseUrl.trim() ? st.baseUrl.trim() : null,
            };
          }
        } catch {
          // Fall back to capability flags
        }
      }
      const connected = Boolean(v3.env?.capabilities?.hasRemoteHostBridge === true);
      return {
        available: surface === 'remote-web' && hasConfigBridge(),
        connected,
        baseUrl: null,
      };
    }

    function hasRemoteHostBridge() {
      return getRemoteBridgeState().connected;
    }

    function getConfigStoreMode() {
      if (surface === 'remote-web') {
        if (hasConfigBridge()) {
          return hasRemoteHostBridge() ? 'host-bridge' : 'remote-bridge-disconnected';
        }
        return 'remote-draft';
      }
      return hasConfigBridge() ? 'host-bridge' : 'remote-draft';
    }

    function onRemoteBridgeChange(cb) {
      if (typeof cb !== 'function') return () => {};
      if (typeof v3.env.onRemoteBridgeChange === 'function') {
        return v3.env.onRemoteBridgeChange((state) => {
          cb(state && typeof state === 'object' ? state : {});
        });
      }
      if (!v3.events || typeof v3.events.on !== 'function') {
        return () => {};
      }
      return v3.events.on(REMOTE_BRIDGE_CHANGED_EVENT, (payload) => {
        cb(payload && typeof payload === 'object' ? payload : {});
      });
    }

    function redactText(text) {
      const coreRedacted = redactErrorMessage(text);
      if (typeof v3.security?.redactText === 'function') {
        try {
          const hostRedacted = v3.security.redactText(coreRedacted);
          if (typeof hostRedacted === 'string') return hostRedacted;
        } catch {
          // Keep core redaction result on host helper failure
        }
      }
      return coreRedacted;
    }

    function openHostBridgeDialog() {
      if (typeof v3.ui.openHostBridgeDialog !== 'function') {
        return { ok: false, reason: 'ERR_HOST_BRIDGE_DIALOG_UNSUPPORTED' };
      }
      try {
        const res = v3.ui.openHostBridgeDialog();
        return { ok: Boolean(res?.ok), reason: res?.reason || null };
      } catch (err) {
        return { ok: false, reason: redactText(err?.message || 'ERR_HOST_BRIDGE_DIALOG_FAILED') };
      }
    }

    async function openExternal(url) {
      if (typeof v3.env.openExternal !== 'function') {
        return { ok: false, reason: 'ERR_OPEN_EXTERNAL_UNSUPPORTED' };
      }
      try {
        const res = await v3.env.openExternal(String(url || ''));
        return { ok: Boolean(res?.ok), reason: res?.reason || null };
      } catch (err) {
        return { ok: false, reason: redactText(err?.message || 'ERR_OPEN_EXTERNAL_FAILED') };
      }
    }

    async function writeClipboardText(text) {
      if (typeof v3.clipboard?.writeText !== 'function') {
        return { ok: false, reason: 'ERR_CLIPBOARD_UNSUPPORTED' };
      }
      try {
        const res = await v3.clipboard.writeText(String(text ?? ''));
        return { ok: Boolean(res?.ok), reason: res?.reason || null };
      } catch (err) {
        return { ok: false, reason: redactText(err?.message || 'ERR_CLIPBOARD_WRITE_FAILED') };
      }
    }

    async function exportText(opts) {
      if (typeof v3.files?.exportText !== 'function') {
        return { ok: false, reason: 'ERR_FILES_EXPORT_UNSUPPORTED' };
      }
      try {
        const res = await v3.files.exportText(opts);
        return {
          ok: Boolean(res?.ok),
          ...(typeof res?.filename === 'string' ? { filename: res.filename } : {}),
          reason: res?.reason || null,
        };
      } catch (err) {
        return { ok: false, reason: redactText(err?.message || 'ERR_FILES_EXPORT_FAILED') };
      }
    }

    async function importText(opts) {
      if (typeof v3.files?.importText !== 'function') {
        return { ok: false, reason: 'ERR_FILES_IMPORT_UNSUPPORTED' };
      }
      try {
        const res = await v3.files.importText(opts);
        return {
          ok: Boolean(res?.ok),
          cancelled: Boolean(res?.cancelled),
          ...(typeof res?.name === 'string' ? { name: res.name } : {}),
          ...(typeof res?.size === 'number' ? { size: res.size } : {}),
          ...(typeof res?.text === 'string' ? { text: res.text } : {}),
          reason: res?.reason || null,
        };
      } catch (err) {
        return { ok: false, reason: redactText(err?.message || 'ERR_FILES_IMPORT_FAILED') };
      }
    }

    function hasSectionTarget(targetId) {
      if (typeof v3.ui.hasSectionTarget !== 'function') return true;
      try {
        return Boolean(v3.ui.hasSectionTarget(targetId));
      } catch {
        return false;
      }
    }

    function hasUpdates() {
      return Boolean(v3.updates && typeof v3.updates.getStatus === 'function');
    }

    function normalizeHostUpdateSummary(rawHost) {
      if (!rawHost || typeof rawHost !== 'object') return null;
      return {
        currentVersion: typeof rawHost.currentVersion === 'string' ? redactText(rawHost.currentVersion) : null,
        latestVersion: typeof rawHost.latestVersion === 'string' ? redactText(rawHost.latestVersion) : null,
        updateAvailable: Boolean(rawHost.updateAvailable),
        restartRequired: Boolean(rawHost.restartRequired),
        stagedVersion: typeof rawHost.stagedVersion === 'string' ? redactText(rawHost.stagedVersion) : null,
      };
    }

    function normalizeUpdateStatus(res, fallbackReason = null) {
      const outer = res && typeof res === 'object' ? res : {};
      const inner = outer.plugin && typeof outer.plugin === 'object' ? outer.plugin : null;
      const raw = inner ? { ...outer, ...inner } : outer;
      const hostSummary = normalizeHostUpdateSummary(
        (inner && inner.host && typeof inner.host === 'object' ? inner.host : null) ||
          (outer.host && typeof outer.host === 'object' ? outer.host : null)
      );
      const supported = raw.supported !== false && fallbackReason !== 'ERR_UPDATES_UNSUPPORTED';
      return {
        ok: raw.ok !== undefined ? Boolean(raw.ok) : Boolean(inner),
        supported,
        pluginId: typeof raw.pluginId === 'string' && raw.pluginId ? raw.pluginId : pluginId,
        currentVersion: typeof raw.currentVersion === 'string' ? raw.currentVersion : version,
        latestVersion: typeof raw.latestVersion === 'string' ? raw.latestVersion : version,
        updateAvailable: Boolean(supported && raw.updateAvailable),
        releaseTag: typeof raw.releaseTag === 'string' ? raw.releaseTag : null,
        releaseUrl: typeof raw.releaseUrl === 'string' ? raw.releaseUrl : null,
        publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt : null,
        source: typeof raw.source === 'string' ? raw.source : null,
        trustedSource: Boolean(raw.trustedSource),
        reason: raw.reason ? redactText(raw.reason) : fallbackReason,
        checkedAt: typeof raw.checkedAt === 'string' ? raw.checkedAt : null,
        pendingTrustApproval: Boolean(raw.pendingTrustApproval),
        ...(hostSummary ? { host: hostSummary } : {}),
      };
    }

    async function callUpdateStatusMethod(methodName, failReason) {
      if (!v3.updates || typeof v3.updates[methodName] !== 'function') {
        return normalizeUpdateStatus({ ok: false, supported: false }, 'ERR_UPDATES_UNSUPPORTED');
      }
      try {
        const res = await v3.updates[methodName]();
        return normalizeUpdateStatus(res);
      } catch (err) {
        return normalizeUpdateStatus(
          { ok: false, supported: getSurface() === 'desktop' },
          redactText(err?.message || failReason)
        );
      }
    }

    function getUpdateStatus() {
      return callUpdateStatusMethod('getStatus', 'ERR_UPDATE_STATUS_FAILED');
    }

    function checkForUpdates() {
      return callUpdateStatusMethod('check', 'ERR_UPDATE_CHECK_FAILED');
    }

    async function requestSelfUpdate() {
      if (!v3.updates || typeof v3.updates.requestUpdate !== 'function') {
        return {
          ok: false,
          supported: false,
          applied: false,
          pluginId,
          version,
          requiresTrustApproval: false,
          requiresHostApproval: false,
          expandedPermissions: [],
          liveRendererSha256: null,
          verifiedTier: null,
          signatureVerified: false,
          reason: 'ERR_UPDATES_UNSUPPORTED',
        };
      }
      try {
        const res = await v3.updates.requestUpdate();
        const raw = res && typeof res === 'object' ? res : {};
        return {
          ok: Boolean(raw.ok),
          supported: raw.supported !== false,
          applied: Boolean(raw.applied),
          pluginId: typeof raw.pluginId === 'string' && raw.pluginId ? raw.pluginId : pluginId,
          version: typeof raw.version === 'string' ? raw.version : null,
          requiresTrustApproval: Boolean(raw.requiresTrustApproval),
          requiresHostApproval: Boolean(raw.requiresHostApproval),
          expandedPermissions: Array.isArray(raw.expandedPermissions)
            ? raw.expandedPermissions.map((item) => redactText(item))
            : [],
          liveRendererSha256: typeof raw.liveRendererSha256 === 'string' ? raw.liveRendererSha256 : null,
          verifiedTier: typeof raw.verifiedTier === 'string' ? raw.verifiedTier : null,
          signatureVerified: Boolean(raw.signatureVerified),
          reason: raw.reason ? redactText(raw.reason) : null,
        };
      } catch (err) {
        return {
          ok: false,
          supported: getSurface() === 'desktop',
          applied: false,
          pluginId,
          version: null,
          requiresTrustApproval: false,
          requiresHostApproval: false,
          expandedPermissions: [],
          liveRendererSha256: null,
          verifiedTier: null,
          signatureVerified: false,
          reason: redactText(err?.message || 'ERR_UPDATE_APPLY_FAILED'),
        };
      }
    }

    function onUpdateStatusChange(cb) {
      if (typeof cb !== 'function' || !v3.updates || typeof v3.updates.onStatusChange !== 'function') {
        return () => {};
      }
      return v3.updates.onStatusChange((status) => {
        cb(normalizeUpdateStatus(status));
      });
    }

    function createConfigService() {
      if (hasConfigBridge()) {
        const configStore = createHostBridgeConfigStore(v3);
        const runtimeInspector = createHostBridgeRuntimeInspector(v3);
        const oauthPort = createHostBridgeOAuthPort(v3);
        return new McpManagerService({ configStore, runtimeInspector, oauthPort });
      }
      const configStore = createStorageDraftConfigStore(v3.storage, { key: STORAGE_DRAFT_KEY });
      return new McpManagerService({ configStore });
    }

    function createStyleElementSafe(cssText) {
      if (typeof v3.ui.createStyleElementSafe === 'function') {
        return v3.ui.createStyleElementSafe(cssText);
      }
      if (!doc || typeof doc.createElement !== 'function') return null;
      const styleEl = doc.createElement('style');
      styleEl.textContent = String(cssText || '');
      return styleEl;
    }

    function showToast(opts) {
      try {
        return v3.ui.showToast(opts);
      } catch {
        return { id: '', dismiss() {} };
      }
    }

    async function confirm(opts) {
      try {
        return Boolean(await v3.ui.confirm(opts));
      } catch {
        return false;
      }
    }

    function onStorageChange(cb) {
      if (typeof cb !== 'function') return () => {};
      return v3.storage.onDidChange((ev) => {
        if (ev && ev.key === LANG_STORAGE_KEY) {
          savedLang = normalizeLangCode(ev.newValue);
        }
        cb(ev);
      });
    }

    function onThemeChange(cb) {
      if (typeof cb !== 'function' || typeof v3.theme.onDidChange !== 'function') return () => {};
      return v3.theme.onDidChange(cb);
    }

    function onLocaleChange(cb) {
      if (typeof cb !== 'function' || !v3.i18n || typeof v3.i18n.onDidChange !== 'function') return () => {};
      return v3.i18n.onDidChange((nextLocale) => {
        const norm = normalizeLangCode(nextLocale);
        if (norm && savedLang !== norm) {
          savedLang = norm;
          try {
            Promise.resolve(v3.storage.set(LANG_STORAGE_KEY, norm)).catch(() => {});
          } catch {
            // Ignore storage sync errors on central locale change
          }
        }
        cb(norm || nextLocale);
      });
    }

    async function getStorageQuota() {
      if (typeof v3.storage.getQuota !== 'function') return null;
      try {
        const q = await v3.storage.getQuota();
        if (!q || typeof q !== 'object') return null;
        const usedBytes = Number(q.usedBytes);
        const maxBytes = Number(q.maxBytes);
        if (!Number.isFinite(usedBytes) || !Number.isFinite(maxBytes) || maxBytes <= 0) return null;
        const remainingBytes = Number.isFinite(Number(q.remainingBytes))
          ? Math.max(0, Number(q.remainingBytes))
          : Math.max(0, maxBytes - usedBytes);
        const keyCount = Number.isFinite(Number(q.keyCount)) ? Math.max(0, Number(q.keyCount)) : 0;
        return { usedBytes: Math.max(0, usedBytes), maxBytes, remainingBytes, keyCount };
      } catch {
        return null;
      }
    }

    function getStoragePersistenceMode() {
      if (typeof v3.storage.getPersistenceMode !== 'function') return null;
      try {
        const mode = v3.storage.getPersistenceMode();
        return typeof mode === 'string' && mode.trim() ? mode.trim() : null;
      } catch {
        return null;
      }
    }

    function isVisible() {
      return typeof v3.lifecycle.isVisible === 'boolean' ? v3.lifecycle.isVisible : true;
    }

    function onVisibilityChange(cb) {
      if (typeof cb !== 'function' || typeof v3.lifecycle.onVisibilityChange !== 'function') return () => {};
      return v3.lifecycle.onVisibilityChange((ev) => {
        cb({
          visible: typeof ev?.visible === 'boolean' ? ev.visible : isVisible(),
          reason: typeof ev?.reason === 'string' ? ev.reason : 'visibilitychange',
        });
      });
    }

    function createDisposableStore() {
      if (typeof v3.lifecycle.createDisposableStore === 'function') {
        return v3.lifecycle.createDisposableStore();
      }
      const entries = [];
      let storeDisposed = false;
      const disposeEntry = (d) => {
        try {
          if (typeof d === 'function') d();
          else if (typeof d?.dispose === 'function') d.dispose();
          else if (typeof d?.unregister === 'function') d.unregister();
        } catch {
          // Ignore teardown errors
        }
      };
      return Object.freeze({
        get isDisposed() {
          return storeDisposed;
        },
        add(disposable) {
          if (!disposable) return disposable;
          if (storeDisposed) {
            disposeEntry(disposable);
            return disposable;
          }
          entries.push(disposable);
          return disposable;
        },
        dispose() {
          if (storeDisposed) return;
          storeDisposed = true;
          for (let i = entries.length - 1; i >= 0; i -= 1) {
            disposeEntry(entries[i]);
          }
          entries.length = 0;
        },
      });
    }

    function registerSectionAction(spec) {
      if (typeof v3.ui.registerSectionAction !== 'function') return null;
      return v3.ui.registerSectionAction(spec);
    }

    return Object.freeze({
      apiVersion: 3,
      pluginId,
      displayName,
      version,
      trustLevel,
      hostVersion,
      getSurface,
      getLayoutMode,
      hasConfigBridge,
      hasRemoteHostBridge,
      getRemoteBridgeState,
      getConfigStoreMode,
      createConfigService,
      getStorageQuota,
      getStoragePersistenceMode,
      readSavedLang,
      loadSavedLang,
      writeSavedLang,
      resolveEffectiveLang,
      showToast,
      confirm,
      openHostBridgeDialog,
      canOpenHostBridgeDialog: () => typeof v3.ui.openHostBridgeDialog === 'function',
      openExternal,
      canOpenExternal: () => typeof v3.env.openExternal === 'function',
      writeClipboardText,
      hasClipboardWrite: () => typeof v3.clipboard?.writeText === 'function',
      exportText,
      hasFilesExport: () => typeof v3.files?.exportText === 'function',
      importText,
      hasFilesImport: () => typeof v3.files?.importText === 'function',
      redactText,
      registerCommand: (commandId, spec) => v3.ui.registerCommand(commandId, spec),
      registerStatusItem: (spec) => v3.ui.registerStatusItem(spec),
      registerSectionAction,
      hasSectionTarget,
      hasUpdates,
      getUpdateStatus,
      checkForUpdates,
      requestSelfUpdate,
      onUpdateStatusChange,
      registerSettingsPage: (spec) => v3.ui.registerSettingsPage(spec),
      openPanel: (opts) => v3.ui.openPanel(opts),
      openModal: (opts) => v3.ui.openModal(opts),
      openPopup: (opts) => v3.ui.openPopup(opts),
      createStyleElementSafe,
      getThemeMode: () => (typeof v3.theme.getMode === 'function' ? v3.theme.getMode() : 'dark'),
      onThemeChange,
      onLocaleChange,
      onStorageChange,
      onRemoteBridgeChange,
      isVisible,
      onVisibilityChange,
      createDisposableStore,
      signal: v3.lifecycle.signal || null,
      onDispose: (fn) => v3.lifecycle.onDispose(fn),
      whenDomReady: () =>
        typeof v3.lifecycle.whenDomReady === 'function'
          ? Promise.resolve(v3.lifecycle.whenDomReady())
          : Promise.resolve(true),
      setTimeout: (fn, delayMs) =>
        typeof v3.lifecycle.setTimeout === 'function'
          ? v3.lifecycle.setTimeout(fn, delayMs)
          : globalThis.setTimeout(fn, delayMs),
      clearTimeout: (id) =>
        typeof v3.lifecycle.clearTimeout === 'function'
          ? v3.lifecycle.clearTimeout(id)
          : globalThis.clearTimeout(id),
      setInterval: (fn, intervalMs) =>
        typeof v3.lifecycle.setInterval === 'function'
          ? v3.lifecycle.setInterval(fn, intervalMs)
          : globalThis.setInterval(fn, intervalMs),
      clearInterval: (id) =>
        typeof v3.lifecycle.clearInterval === 'function'
          ? v3.lifecycle.clearInterval(id)
          : globalThis.clearInterval(id),
      addManagedListener: (target, type, listener, opts) => {
        if (typeof v3.lifecycle.addManagedListener === 'function') {
          return v3.lifecycle.addManagedListener(target, type, listener, opts);
        }
        if (target && typeof target.addEventListener === 'function') {
          target.addEventListener(type, listener, opts);
          return () => {
            try {
              target.removeEventListener(type, listener, opts);
            } catch {}
          };
        }
        return () => {};
      },
      runSafe: (fn) => (typeof v3.lifecycle.runSafe === 'function' ? v3.lifecycle.runSafe(fn) : fn()),
    });
  }

  // --- module: native-mcp-panel.mjs ---
  /**
   * Native Shadow DOM MCP Manager CRUD Panel (`src/adapters/antigravity/renderer/native-mcp-panel.mjs`).
   *
   * SOLID Boundaries:
   * - SRP: Renders the full interactive MCP Manager UI (Global CRUD, Stdio confirmation gate,
   *   Declarative Smart Paste, Raw JSON with CAS conflict & backup restore, Read-Only Plugin
   *   list + Clone to Global, Legacy import, EN/KO switcher) inside Shadow DOM with ZERO
   *   unsafe HTML injection or dynamic script execution sinks (DOM APIs + textContent only).
   * - DIP: Consumes `McpManagerService` via `runtime.createConfigService()` (backed by
   *   `HostBridgeConfigStore`), remaining completely decoupled from Electron IPC or filesystem.
   */


  const NATIVE_PANEL_ATTR = 'data-agy-mcp-native-panel';

  function buildBilingualI18n(entries) {
    const en = {};
    const ko = {};
    for (const [key, pair] of Object.entries(entries)) {
      en[key] = pair[0];
      ko[key] = pair[1];
    }
    return {
      en: Object.freeze(en),
      ko: Object.freeze(ko),
    };
  }

  const NATIVE_PANEL_I18N = Object.freeze(buildBilingualI18n({
    appTitle: ['MCP Manager', 'MCP 매니저'],
    langAria: ['Language', '언어 선택'],
    loading: ['Loading…', '불러오는 중…'],
    bridgeConnected: ['Host Bridge Connected', '호스트 브리지 연결됨'],
    remoteBridgeDisconnectedBadge: ['Host Bridge Disconnected', '호스트 브리지 미연결'],
    remoteBridgeDisconnectedTitle: ['Desktop Host Bridge Not Connected', '데스크톱 호스트 브리지 미연결'],
    remoteBridgeDisconnectedNotice: [
      'Connect your Desktop host in the bottom-right Addons → Host Bridge tab on Remote Web.',
      '원격 웹 우측 하단 Addons → Host Bridge 탭에서 데스크톱 호스트를 연결하세요.',
    ],
    openHostBridgeSettings: ['Open Host Bridge', '호스트 브리지 연결'],
    remoteDraftBadge: ['Remote Draft (Browser)', '원격 초안 (브라우저 저장)'],
    refresh: ['Reload Config', '설정 다시 읽기'],
    refreshTitle: [
      'Reload mcp_config.json and plugin MCP configs from disk, and refresh host MCP servers when supported',
      '디스크의 mcp_config.json·플러그인 MCP 설정을 다시 읽고, 호스트 지원 시 Antigravity MCP 서버 목록도 갱신합니다',
    ],
    reloadedConfigNotice: [
      (count) => `Reloaded mcp_config.json from disk (${count} global server${count === 1 ? '' : 's'}).`,
      (count) => `설정 파일을 다시 불러왔습니다 (전역 서버 ${count}개).`,
    ],
    reloadedAndHostRefreshedNotice: [
      (count) => `Reloaded mcp_config.json (${count} global server${count === 1 ? '' : 's'}) and refreshed Antigravity MCP servers.`,
      (count) => `설정을 다시 불러오고 Antigravity MCP 서버 목록을 갱신했습니다 (전역 서버 ${count}개).`,
    ],
    reloadedHostRefreshFailedNotice: [
      (count, reason) => `Reloaded mcp_config.json (${count} global server${count === 1 ? '' : 's'}), but host MCP refresh failed${reason ? ` (${reason})` : ''}.`,
      (count, reason) => `설정은 다시 불러왔으나(전역 서버 ${count}개) 호스트 MCP 목록 갱신에 실패했습니다${reason ? ` (${reason})` : ''}.`,
    ],
    reloadedDraftNotice: [
      (count) => `Reloaded browser draft (${count} server${count === 1 ? '' : 's'}).`,
      (count) => `임시 초안을 다시 불러왔습니다 (서버 ${count}개).`,
    ],
    savedAndHostRefreshedNotice: [
      'Saved mcp_config.json and refreshed Antigravity MCP servers.',
      'mcp_config.json을 저장하고 Antigravity MCP 서버 목록을 갱신했습니다.',
    ],
    savedPendingHostRefreshNotice: [
      'Saved mcp_config.json. Automatic host refresh requires Extenra v3.3.11+ (start a new turn or restart Antigravity if the native MCP Servers list does not update immediately).',
      'mcp_config.json에 저장했습니다. 즉시 자동 갱신은 Extenra v3.3.11+가 필요하며, 기본 MCP 서버 목록에 바로 보이지 않으면 새 대화를 시작하거나 Antigravity를 재시작하세요.',
    ],
    savedHostRefreshFailedNotice: [
      (reason) => `Saved mcp_config.json, but host MCP refresh failed${reason ? ` (${reason})` : ''}. Retry host refresh or start a new turn to update the native MCP Servers list.`,
      (reason) => `mcp_config.json에 저장했으나 호스트 MCP 목록 갱신에 실패했습니다${reason ? ` (${reason})` : ''}. 호스트 갱신 재시도 또는 새 대화 시작 후 확인해 주세요.`,
    ],
    retryHostRefresh: ['Retry Host Refresh', '호스트 갱신 재시도'],
    refreshServer: ['Refresh', '갱신'],
    refreshingServer: ['Refreshing…', '갱신 중…'],
    refreshServerTitle: [
      (name) => `Reload tools and metadata for "${name}"`,
      (name) => `"${name}" 서버의 메타데이터와 도구 목록을 새로 불러옵니다`,
    ],
    serverRefreshedNotice: [
      (name, toolCount) =>
        Number(toolCount) > 0
          ? `Refreshed "${name}" (${Number(toolCount)} tool${Number(toolCount) === 1 ? '' : 's'}).`
          : `Refreshed "${name}" metadata.`,
      (name, toolCount) =>
        Number(toolCount) > 0
          ? `"${name}" 메타데이터를 갱신했습니다 (도구 ${Number(toolCount)}개).`
          : `"${name}" 메타데이터를 갱신했습니다.`,
    ],
    serverRefreshedAuthRequiredNotice: [
      (name) => `Refreshed "${name}" status (authentication required).`,
      (name) => `"${name}" 상태를 갱신했습니다 (인증 필요).`,
    ],
    serverRefreshedErrorNotice: [
      (name, reason) => `Refreshed "${name}", but the server reported an error${reason ? ` (${reason})` : ''}.`,
      (name, reason) => `"${name}" 갱신을 완료했으나 서버 오류가 보고되었습니다${reason ? ` (${reason})` : ''}.`,
    ],
    serverRefreshingLoadingNotice: [
      (name) => `Refreshing "${name}" metadata… waiting for updated tools.`,
      (name) => `"${name}" 메타데이터를 새로 불러오는 중입니다…`,
    ],
    serverRefreshStillLoadingNotice: [
      (name) => `"${name}" is still loading metadata. Click Refresh again shortly to check updated tools.`,
      (name) => `"${name}" 메타데이터를 계속 불러오는 중입니다. 잠시 후 갱신을 다시 눌러 확인해 주세요.`,
    ],
    serverRefreshFailedNotice: [
      (name, reason) => `Failed to refresh "${name}"${reason ? ` (${reason})` : ''}.`,
      (name, reason) => `"${name}" 메타데이터 갱신에 실패했습니다${reason ? ` (${reason})` : ''}.`,
    ],
    hostRefreshSucceededNotice: ['Refreshed Antigravity MCP servers.', 'Antigravity MCP 서버 목록을 갱신했습니다.'],
    hostRefreshFailedNotice: [
      (reason) => `Host MCP refresh failed${reason ? ` (${reason})` : ''}. Start a new turn or restart Antigravity to sync.`,
      (reason) => `호스트 MCP 목록 갱신에 실패했습니다${reason ? ` (${reason})` : ''}. 새 대화를 시작하거나 Antigravity를 재시작하세요.`,
    ],
    addServer: ['+ Add Server', '+ 서버 추가'],
    tabServers: ['Servers', '서버 목록'],
    tabRaw: ['Raw JSON', '원본 JSON'],
    remoteDraftHint: [
      'Browser-local draft (ctx.storage). Import or export mcp_config.json to sync with Desktop.',
      '브라우저 저장소(ctx.storage) 기반 원격 초안입니다. PC와 동기화하려면 mcp_config.json을 가져오거나 내보내세요.',
    ],
    remoteStorageQuota: [
      (usedKb = '0', maxKb = '0', pct = 0) => `Storage: ${usedKb} / ${maxKb} KB (${pct}%)`,
      (usedKb = '0', maxKb = '0', pct = 0) => `저장소: ${usedKb} / ${maxKb} KB (${pct}%)`,
    ],
    storagePersistenceVolatile: [
      'Temporary memory (clears on reload — download JSON to keep)',
      '임시 메모리 저장(새로고침 시 초기화 — JSON 다운로드 권장)',
    ],
    storagePersistenceDurable: [
      (mode = 'storage') => `Persistent (${mode})`,
      (mode = 'storage') => `영구 저장 (${mode})`,
    ],
    importJsonFile: ['Import JSON', 'JSON 가져오기'],
    copyJson: ['Copy JSON', 'JSON 복사'],
    downloadJson: ['Download JSON', 'JSON 다운로드'],
    copiedJsonNotice: ['Copied mcp_config.json to clipboard.', 'mcp_config.json을 클립보드에 복사했습니다.'],
    downloadedJsonNotice: ['Downloaded mcp_config.json.', 'mcp_config.json 파일을 다운로드했습니다.'],
    importedJsonNotice: ['Imported mcp_config.json into browser draft.', 'JSON 파일을 브라우저 초안으로 가져왔습니다.'],
    importJsonFailed: ['Failed to import JSON file.', 'JSON 파일 가져오기에 실패했습니다.'],
    copyJsonFailed: [
      'Clipboard copy unavailable. Use Raw JSON or Download JSON.',
      '클립보드 복사를 사용할 수 없습니다. 원본 JSON 또는 다운로드를 이용해 주세요.',
    ],
    downloadJsonFailed: ['Failed to download mcp_config.json.', 'mcp_config.json 다운로드에 실패했습니다.'],
    loadFailed: ['Failed to load MCP configuration.', 'MCP 설정을 불러오지 못했습니다.'],
    saveFailed: ['Save failed.', '저장에 실패했습니다.'],
    cloneFailed: ['Clone failed.', '복제에 실패했습니다.'],
    importFailed: ['Import failed.', '가져오기에 실패했습니다.'],
    rawSaveFailed: ['Raw JSON save failed.', '원본 JSON 저장에 실패했습니다.'],
    toggleFailed: ['Toggle failed.', '상태 변경에 실패했습니다.'],
    deleteFailed: ['Delete failed.', '삭제에 실패했습니다.'],
    restoreFailed: ['Restore failed.', '백업 복원에 실패했습니다.'],
    conflictMessage: [
      'mcp_config.json changed on disk (Conflict). Reload latest before retrying.',
      '디스크의 mcp_config.json이 변경되었습니다 (충돌). 최신 상태를 불러온 뒤 다시 시도하세요.',
    ],
    reloadLatest: ['Reload Latest', '최신 상태 불러오기'],
    confirmStdioTitle: [
      (name) => `Confirm Local Stdio Command: ${name || ''}`,
      (name) => `로컬 Stdio 명령 확인: ${name || ''}`,
    ],
    rawStdioPreviewName: ['mcp_config.json (Raw JSON)', 'mcp_config.json (원본 JSON)'],
    rawStdioPreviewCmd: ['Contains Stdio command server(s)', 'Stdio 명령어 서버가 포함되어 있습니다'],
    confirmAndSave: ['Confirm & Save', '확인 후 저장'],
    cancel: ['Cancel', '취소'],
    brokenJsonTitle: [
      (loc) => `Broken mcp_config.json detected${loc}`,
      (loc) => `손상된 mcp_config.json 감지${loc}`,
    ],
    brokenJsonFallback: [
      'File cannot be parsed as JSON. Structured edits are blocked to prevent data loss.',
      'JSON 구문 오류가 있어 데이터 손실을 막기 위해 구조화 편집이 차단되었습니다.',
    ],
    restoreBackup: ['Restore Last Good Backup', '마지막 정상 백업 복원'],
    smartPasteTitle: ['Declarative Smart Paste', '스마트 붙여넣기 (JSON / URL)'],
    smartPastePlaceholder: [
      'Paste mcpServers JSON or https://... Streamable HTTP URL (raw shell commands are rejected)',
      'mcpServers JSON 또는 https://... Streamable HTTP URL을 붙여넣으세요 (일반 셸 명령은 거부됨)',
    ],
    previewPaste: ['Preview Paste', '미리보기'],
    loadIntoEditor: ['Load into Editor', '편집기로 불러오기'],
    useMcpRemoteTemplate: ['Use mcp-remote Stdio Template', 'mcp-remote Stdio 템플릿 사용'],
    hideQuickPaste: ['Hide', '닫기'],
    quickPasteBtn: ['Quick Paste JSON / URL', 'JSON / URL 빠른 붙여넣기'],
    settingsSubtitle: [
      'Manage global MCP servers in ~/.gemini/config/mcp_config.json and inspect plugin servers.',
      '~/.gemini/config/mcp_config.json의 전역 MCP 서버를 관리하고 플러그인 서버를 확인합니다.',
    ],
    kvKeyPlaceholder: ['KEY', '키 (KEY)'],
    kvValuePlaceholder: ['VALUE (masked)', '값 (마스킹됨)'],
    remove: ['Remove', '제거'],
    addKvItem: [(label) => `+ Add ${label}`, (label) => `+ ${label} 추가`],
    editServerTitle: [(name) => `Edit Server: ${name}`, (name) => `서버 편집: ${name}`],
    addGlobalServerTitle: ['Add Global MCP Server', '전역 MCP 서버 추가'],
    serverNameLabel: ['Server Name', '서버 이름'],
    transportLabel: ['Transport', '전송 방식'],
    transportHttpOption: ['Streamable HTTP (url)', 'Streamable HTTP (URL)'],
    transportStdioOption: ['Stdio (local command)', 'Stdio (로컬 명령어)'],
    commandLabel: ['Command', '명령어'],
    argsLabel: ['Arguments (one per line)', '인자 (한 줄에 하나씩)'],
    envVarLabel: ['Environment Variable', '환경 변수'],
    endpointUrlLabel: ['Endpoint URL', '엔드포인트 URL'],
    httpHeaderLabel: ['HTTP Header', 'HTTP 헤더'],
    save: ['Save', '저장'],
    legacyDetected: [
      (count) => `Legacy config detected (${count} server(s))`,
      (count) => `이전 설정 파일 감지됨 (서버 ${count}개)`,
    ],
    importNamed: [(name) => `Import "${name}"`, (name) => `"${name}" 가져오기`],
    dismiss: ['Dismiss', '닫기'],
    globalServersTitle: [(count) => `Global MCP Servers (${count})`, (count) => `전역 MCP 서버 (${count})`],
    pluginServersTitle: [
      (count) => `Plugin MCP Servers (Read-Only · ${count})`,
      (count) => `플러그인 MCP 서버 (읽기 전용 · ${count})`,
    ],
    noGlobalServers: ['No global MCP servers configured yet.', '등록된 전역 MCP 서버가 없습니다.'],
    statusDisabled: ['Disabled', '비활성화됨'],
    statusReady: ['Ready', '준비됨'],
    statusPending: ['Connecting…', '연결 중'],
    statusError: ['Error', '오류'],
    statusDisabledByAdmin: ['Disabled by Admin', '관리자 비활성화'],
    statusConfigured: ['Configured', '설정됨'],
    authAuthenticated: ['Authenticated', '인증됨'],
    authRequired: ['Auth Required', '인증 필요'],
    authenticate: ['Authenticate', '인증하기'],
    authenticating: ['Authenticating…', '인증 중…'],
    signOut: ['Sign Out', '로그아웃'],
    oauthFlowTitle: [(name) => `OAuth Sign-In: ${name || ''}`, (name) => `OAuth 인증: ${name || ''}`],
    oauthOpenPage: ['Open Sign-In Page', '인증 페이지 열기'],
    oauthPasteHint: [
      'Open the sign-in page, copy the authorization code, and paste it below to complete authentication.',
      '인증 페이지를 열어 로그인한 뒤 발급된 인증 코드를 아래에 붙여넣고 인증을 완료하세요.',
    ],
    oauthRemoteOpenHint: [
      'Open the sign-in page in a new tab to complete login, then click Check Status.',
      '새 탭에서 인증 페이지를 열어 로그인을 완료한 뒤 상태 확인을 누르세요.',
    ],
    oauthCodeLabel: ['Authorization Code', '인증 코드'],
    oauthCodePlaceholder: ['Paste authorization code', '인증 코드를 붙여넣으세요'],
    oauthCompleteBtn: ['Complete Sign-In', '인증 완료'],
    oauthCheckStatusBtn: ['Check Status', '상태 확인'],
    oauthBrowserOpenedNotice: [
      (name) => `Opened browser for "${name}" OAuth sign-in. Complete login in your browser; status updates automatically.`,
      (name) => `"${name}" MCP 인증 페이지를 브라우저에서 열었습니다. 브라우저에서 로그인을 완료하면 상태가 자동으로 갱신됩니다.`,
    ],
    oauthCompletedNotice: [
      (name) => `Authenticated "${name}" successfully.`,
      (name) => `"${name}" MCP 인증이 완료되었습니다.`,
    ],
    oauthPollTimeoutNotice: [
      (name) => `Still waiting for "${name}" OAuth sign-in. After completing login in your browser, click Reload Config.`,
      (name) => `"${name}" 인증 완료를 기다리고 있습니다. 브라우저에서 로그인을 마친 뒤 설정 다시 읽기를 눌러주세요.`,
    ],
    oauthStartFailed: [
      (name, reason) => `Failed to start OAuth sign-in for "${name}"${reason ? ` (${reason})` : ''}.`,
      (name, reason) => `"${name}" OAuth 인증을 시작하지 못했습니다${reason ? ` (${reason})` : ''}.`,
    ],
    oauthCompleteFailed: [
      (name, reason) => `Failed to complete OAuth sign-in for "${name}"${reason ? ` (${reason})` : ''}.`,
      (name, reason) => `"${name}" OAuth 인증 완료 처리에 실패했습니다${reason ? ` (${reason})` : ''}.`,
    ],
    oauthCodeRequired: ['Please enter the authorization code.', '인증 코드를 입력해 주세요.'],
    oauthDisconnectConfirmTitle: [(name) => `Sign Out: ${name || ''}`, (name) => `로그아웃: ${name || ''}`],
    oauthDisconnectConfirmMessage: [
      (name) => `Disconnect the saved OAuth session for "${name}"?`,
      (name) => `"${name}" MCP 서버의 저장된 OAuth 인증을 해제할까요?`,
    ],
    oauthDisconnectConfirmDetail: [
      'You will need to sign in again before this MCP server can access authenticated tools.',
      '인증이 필요한 도구를 다시 사용하려면 재인증해야 합니다.',
    ],
    oauthDisconnectedNotice: [(name) => `Signed out of "${name}".`, (name) => `"${name}" MCP 인증을 해제했습니다.`],
    oauthDisconnectFailed: [
      (name, reason) => `Failed to sign out of "${name}"${reason ? ` (${reason})` : ''}.`,
      (name, reason) => `"${name}" 로그아웃에 실패했습니다${reason ? ` (${reason})` : ''}.`,
    ],
    toolsSuffix: [(count) => ` · ${count} tools`, (count) => ` · 도구 ${count}개`],
    transportUnknown: ['unknown', '알 수 없음'],
    enable: ['Enable', '활성화'],
    disable: ['Disable', '비활성화'],
    edit: ['Edit', '편집'],
    delete: ['Delete', '삭제'],
    pluginBadge: [
      (name, disabled) => `Plugin · ${name}${disabled ? ' (Disabled)' : ''}`,
      (name, disabled) => `플러그인 · ${name}${disabled ? ' (비활성화됨)' : ''}`,
    ],
    collidesWithGlobal: [
      (name) => `Collides with global "${name}"`,
      (name) => `전역 "${name}"과 이름 충돌`,
    ],
    cloneToGlobal: ['Clone to Global', '전역으로 복제'],
    validateAndSaveRaw: ['Validate & Save Raw JSON', '검증 후 원본 JSON 저장'],
    checkUpdates: ['Check Updates', '업데이트 확인'],
    checkingUpdates: ['Checking…', '확인 중…'],
    updateAvailableBanner: [
      (latest, current) => `Update available: v${latest} (current v${current || '?'})`,
      (latest, current) => `새 업데이트 있음: v${latest} (현재 v${current || '?'})`,
    ],
    updateNow: ['Update Now', '지금 업데이트'],
    updatingNow: ['Updating…', '업데이트 중…'],
    updateViewRelease: ['Release Notes', '릴리즈 노트'],
    updateConfirmTitle: ['Update Antigravity MCP Manager', 'Antigravity MCP 매니저 업데이트'],
    updateConfirmMessage: [
      (latest) => `Download and apply verified release v${latest}?`,
      (latest) => `검증된 릴리즈 v${latest}을(를) 다운로드하여 적용할까요?`,
    ],
    updateConfirmDetail: [
      'Your saved mcp_config.json and plugin data directory are preserved. Trusted plugins require SHA-256 trust confirmation after update.',
      '기존 mcp_config.json과 플러그인 data 폴더는 보존됩니다. 신뢰(trusted) 플러그인은 업데이트 후 SHA-256 신뢰 승인이 필요합니다.',
    ],
    updateUpToDateNotice: [
      (ver) => `Antigravity MCP Manager is up to date (v${ver}).`,
      (ver) => `Antigravity MCP 매니저가 최신 버전입니다 (v${ver}).`,
    ],
    updateAppliedNotice: [
      (ver) => `Updated to v${ver}. Restart Antigravity if prompted to load the updated bundle.`,
      (ver) => `v${ver}(으)로 업데이트를 적용했습니다. 안내에 따라 Antigravity를 재시작하면 새 번들이 로드됩니다.`,
    ],
    updateTrustApprovalNotice: [
      (ver, shaPrefix) =>
        `Updated to v${ver}${shaPrefix ? ` (SHA-256 ${shaPrefix}…)` : ''}. Confirm trust approval in Extenra Settings -> Native Host Addons to activate.`,
      (ver, shaPrefix) =>
        `v${ver}(으)로 업데이트되었습니다${shaPrefix ? ` (SHA-256 ${shaPrefix}…)` : ''}. Extenra 설정 → 네이티브 호스트 애드온 목록에서 신뢰 승인을 확정해 활성화하세요.`,
    ],
    updateHostApprovalNotice: [
      (ver, expandedText) =>
        `v${ver || 'latest'} requires explicit host approval${expandedText ? ` (permission changes: ${expandedText})` : ''}. Apply the update in Extenra Settings -> Addon Manager.`,
      (ver, expandedText) =>
        `v${ver || '최신'} 업데이트는 보안 정책상 호스트의 명시적 승인이 필요합니다${expandedText ? ` (권한 변경: ${expandedText})` : ''}. Extenra 설정 → 애드온 관리에서 업데이트를 승인·적용하세요.`,
    ],
    updateUserGestureNotice: [
      'Please click Update Now directly to authorize the update request.',
      '업데이트를 요청하려면 지금 업데이트 버튼을 직접 다시 클릭해 주세요.',
    ],
    updateCheckFailedNotice: [
      (reason) => `Update check failed${reason ? ` (${reason})` : ''}.`,
      (reason) => `업데이트 확인에 실패했습니다${reason ? ` (${reason})` : ''}.`,
    ],
    updateApplyFailedNotice: [
      (reason) => `Update failed${reason ? ` (${reason})` : ''}.`,
      (reason) => `업데이트 적용에 실패했습니다${reason ? ` (${reason})` : ''}.`,
    ],
    hostRestartRequiredBanner: [
      (ver) =>
        `Extenra${ver ? ` v${ver}` : ''} host update is staged. Restart Antigravity Desktop to apply it.`,
      (ver) =>
        `Extenra${ver ? ` v${ver}` : ''} 호스트 업데이트가 준비되었습니다. Antigravity Desktop을 재시작해 적용하세요.`,
    ],
    hostUpdateAvailableBanner: [
      (latest, current) =>
        `Extenra host update available: v${latest} (current v${current || '?'}). Upgrade via Extenra Settings.`,
      (latest, current) =>
        `Extenra 호스트 업데이트 있음: v${latest} (현재 v${current || '?'}). Extenra 설정에서 호스트를 업그레이드할 수 있습니다.`,
    ],
    pendingTrustApprovalBanner: [
      (ver) =>
        `Trust approval pending${ver ? ` for v${ver}` : ''}. Confirm SHA-256 trust in Extenra Settings -> Native Host Addons to activate.`,
      (ver) =>
        `${ver ? `v${ver}의 ` : ''}SHA-256 신뢰 승인이 대기 중입니다. Extenra 설정 → 네이티브 호스트 애드온 목록에서 승인해 활성화하세요.`,
    ],
    deleteConfirmTitle: ['Delete MCP Server', 'MCP 서버 삭제'],
    deleteConfirmMessage: [
      (name = '') => `Delete global MCP server "${name}" from mcp_config.json?`,
      (name = '') => `전역 mcp_config.json에서 "${name}" 서버를 삭제할까요?`,
    ],
    deleteConfirmDetail: [
      'A backup snapshot is kept automatically before modifying mcp_config.json.',
      'mcp_config.json을 수정하기 전에 자동으로 백업 스냅샷이 보관됩니다.',
    ],
    restoreConfirmTitle: ['Restore Configuration Backup', '설정 백업 복원'],
    restoreConfirmMessage: [
      'Overwrite current mcp_config.json with the selected backup snapshot?',
      '선택한 백업 스냅샷으로 현재 mcp_config.json을 덮어쓸까요?',
    ],
    restoreConfirmDetail: [
      'Current unsaved changes will be replaced using CAS conflict protection.',
      '현재 설정은 CAS 충돌 보호를 거쳐 선택한 백업 내용으로 복원됩니다.',
    ],
    latestBackupLabel: ['Latest backup snapshot', '가장 최근 백업 스냅샷'],
    backupsBtn: ['Backups', '백업 목록'],
    backupsTitle: ['Configuration Backups', '설정 백업 이력'],
    backupsLoading: ['Loading backups…', '백업 목록 불러오는 중…'],
    backupsEmpty: ['No backups available yet.', '저장된 백업이 아직 없습니다.'],
    backupsLoadFailed: ['Failed to load backup list.', '백업 목록을 불러오지 못했습니다.'],
    restoreSelectedBackup: ['Restore', '복원'],
    closeBtn: ['Close', '닫기'],
  }));

  /**
   * Maps a server's live runtime and OAuth state into a localized badge label, tone, and action flags.
   *
   * @param {Record<string, unknown>} server
   * @param {(key: string, ...args: unknown[]) => string} t
   * @returns {Record<string, unknown>}
   */
  function resolveRuntimeStatusPresentation(server, t) {
    if (server?.disabled) {
      return {
        statusText: t('statusDisabled'),
        statusClass: 'mcp-badge-muted',
        authBadgeText: null,
        authBadgeClass: '',
        needsAuth: false,
        isAuthenticated: false,
        errorText: null,
      };
    }
    const rt = server?.runtime;
    if (!rt || typeof rt !== 'object') {
      return {
        statusText: t('statusConfigured'),
        statusClass: 'mcp-badge-muted',
        authBadgeText: null,
        authBadgeClass: '',
        needsAuth: false,
        isAuthenticated: false,
        errorText: null,
      };
    }
    const isAuthenticated = Boolean(rt.hasAuthToken);
    const needsAuth = !isAuthenticated && Boolean(rt.needsAuth);
    const errorText = typeof rt.error === 'string' && rt.error.trim() ? rt.error.trim() : null;

    let statusText = null;
    let statusClass = 'mcp-badge-muted';
    if (rt.status === 'MCP_SERVER_STATUS_READY') {
      statusText = `${t('statusReady')}${rt.toolCount ? t('toolsSuffix', rt.toolCount) : ''}`;
      statusClass = 'mcp-badge-ok';
    } else if (rt.status === 'MCP_SERVER_STATUS_PENDING') {
      statusText = t('statusPending');
    } else if (rt.status === 'MCP_SERVER_STATUS_DISABLED_BY_ADMIN') {
      statusText = t('statusDisabledByAdmin');
      statusClass = 'mcp-badge-warn';
    } else if (rt.status === 'MCP_SERVER_STATUS_ERROR') {
      if (!needsAuth) {
        statusText = t('statusError');
        statusClass = 'mcp-badge-err';
      }
    } else {
      statusText = `${rt.status || t('statusConfigured')}${rt.toolCount ? t('toolsSuffix', rt.toolCount) : ''}`;
      statusClass = errorText ? 'mcp-badge-err' : 'mcp-badge-muted';
    }

    let authBadgeText = null;
    let authBadgeClass = '';
    if (needsAuth) {
      authBadgeText = t('authRequired');
      authBadgeClass = 'mcp-badge-warn';
    } else if (isAuthenticated) {
      authBadgeText = t('authAuthenticated');
      authBadgeClass = 'mcp-badge-ok';
    }

    return {
      statusText,
      statusClass,
      authBadgeText,
      authBadgeClass,
      needsAuth,
      isAuthenticated,
      errorText,
    };
  }

  /**
   * Mounts the full Tier-3 Shadow DOM MCP Manager CRUD panel onto a host-managed canvas container.
   *
   * @param {{ container: HTMLElement, runtime: Record<string, unknown>, doc?: Document, win?: Window | null, onChanged?: () => void, mode?: 'modal' | 'inline-settings', overlayHandle?: Record<string, unknown> | null }} options
   * @returns {{ reload: () => Promise<void>, refreshLocale: () => void, destroy: () => void }}
   */
  function createNativeMcpPanel({
    runtime,
    service,
    mode = null,
    surface = 'settings',
    inline = false,
    showLangSwitch = false,
    onLangChange = () => {},
    onSnapshotChange = () => {},
    onRemoteBridgeDisconnect = () => {},
    doc = document,
    win: winOverride = null,
    oauthPollIntervalMs = 2000,
    oauthPollMaxAttempts = 30,
    serverRefreshPollIntervalMs = 1500,
    serverRefreshPollMaxAttempts = 6,
  }) {
    if (!service) {
      throw new Error('ERR_MISSING_MCP_MANAGER_SERVICE');
    }

    const fixedMode =
      mode === 'remote-draft' || mode === 'host-bridge' || mode === 'remote-bridge-disconnected' ? mode : null;
    const win = winOverride || doc?.defaultView || (typeof window !== 'undefined' ? window : null);

    let disposed = false;
    let remoteBridgeDisconnected = false;
    let activeTab = 'servers';

    function getPanelMode() {
      if (fixedMode) return fixedMode;
      const liveMode =
        typeof runtime.getConfigStoreMode === 'function' ? runtime.getConfigStoreMode() : 'host-bridge';
      if (remoteBridgeDisconnected && liveMode !== 'remote-draft') {
        return 'remote-bridge-disconnected';
      }
      return liveMode;
    }

    function isRemoteDraftMode() {
      return getPanelMode() === 'remote-draft';
    }

    function isRemoteBridgeDisconnectedMode() {
      return getPanelMode() === 'remote-bridge-disconnected';
    }

    function shouldShowRemoteBridgeGuide() {
      if (isRemoteBridgeDisconnectedMode()) return true;
      const isRemoteSurface = typeof runtime.getSurface === 'function' && runtime.getSurface() === 'remote-web';
      const connected = typeof runtime.hasRemoteHostBridge === 'function' && runtime.hasRemoteHostBridge();
      return isRemoteSurface && !connected;
    }
    let snapshot = null;
    let bannerState = null;
    let legacyDismissed = false;
    let editorState = null;
    let pendingStdioConfirm = null;
    let pastePreview = null;
    let pasteInputDraft = '';
    let smartPasteOpen = false;
    let rawDraft = '';
    let rawDraftDirty = false;
    let snapshotRequestSeq = 0;
    let disconnectEpoch = 0;
    let mutationToken = 0;
    let busy = false;
    let mutating = false;
    let authBusyServer = null;
    let refreshBusyServer = null;
    let oauthFlowState = null;
    let storageQuota = null;
    let storageQuotaSeq = 0;
    let backupsPanelOpen = false;
    let backupsLoading = false;
    let backupsList = [];
    let backupsError = '';
    let updateStatus = null;
    let updateChecking = false;
    let updateApplying = false;
    let unsubscribeUpdates = null;
    let unsubscribeVisibility = null;

    function canUseUpdates() {
      const isRemoteSurface = typeof runtime.getSurface === 'function' && runtime.getSurface() === 'remote-web';
      if (isRemoteSurface) return false;
      if (typeof runtime.hasUpdates !== 'function' || !runtime.hasUpdates()) return false;
      return updateStatus?.supported !== false;
    }

    function normalizeSafeHttpsUrl(rawUrl) {
      if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
      const parsed = URL.parse(rawUrl.trim());
      if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
      return parsed.href;
    }

    function getLang() {
      const resolved =
        typeof runtime.resolveEffectiveLang === 'function'
          ? runtime.resolveEffectiveLang()
          : runtime.readSavedLang();
      return resolved === 'ko' ? 'ko' : 'en';
    }

    function t(key, ...args) {
      const lang = getLang();
      const dict = NATIVE_PANEL_I18N[lang] || NATIVE_PANEL_I18N.en;
      const entry = dict[key] !== undefined ? dict[key] : NATIVE_PANEL_I18N.en[key];
      return typeof entry === 'function' ? entry(...args) : entry;
    }

    function isImeComposing(event) {
      return Boolean(event && (event.isComposing === true || event.keyCode === 229));
    }

    function clearNode(node) {
      if (!node) return;
      let child = node.firstChild;
      while (child) {
        node.removeChild(child);
        child = node.firstChild;
      }
    }

    function createTextChild(text) {
      const str = String(text);
      if (typeof doc.createTextNode === 'function') {
        return doc.createTextNode(str);
      }
      const span = doc.createElement('span');
      span.textContent = str;
      return span;
    }

    function setClassFlag(node, token, enabled) {
      if (!node) return;
      if (node.classList && typeof node.classList.toggle === 'function') {
        node.classList.toggle(token, Boolean(enabled));
        return;
      }
      const parts = String(node.className || '')
        .split(/\s+/)
        .filter(Boolean);
      const has = parts.includes(token);
      if (enabled && !has) parts.push(token);
      else if (!enabled && has) parts.splice(parts.indexOf(token), 1);
      node.className = parts.join(' ');
    }

    const SAFE_EL_ATTR_MAP = Object.freeze({
      accept: 'accept',
      autocomplete: 'autocomplete',
      href: 'href',
      placeholder: 'placeholder',
      rel: 'rel',
      role: 'role',
      rows: 'rows',
      selected: 'selected',
      target: 'target',
      title: 'title',
      type: 'type',
    });

    function setSafeElementAttr(node, key, attrVal) {
      if (key.startsWith('data-')) {
        node.setAttribute(`data-${key.slice(5)}`, attrVal);
      } else if (key.startsWith('aria-')) {
        node.setAttribute(`aria-${key.slice(5)}`, attrVal);
      } else if (Object.hasOwn(SAFE_EL_ATTR_MAP, key)) {
        node.setAttribute(SAFE_EL_ATTR_MAP[key], attrVal);
      }
    }

    function toDataAttrName(camelKey) {
      return `data-${String(camelKey).replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
    }

    function applyElementDataset(node, datasetObj) {
      for (const [dk, dv] of Object.entries(datasetObj)) {
        if (dv !== undefined && dv !== null) {
          node.setAttribute(toDataAttrName(dk), String(dv));
        }
      }
    }

    function applyElementProps(node, props) {
      let deferredValue;
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'className') node.className = String(v);
        else if (k === 'value') deferredValue = String(v);
        else if (k === 'checked') node.checked = Boolean(v);
        else if (k === 'disabled') node.disabled = Boolean(v);
        else if (k === 'dataset' && typeof v === 'object') applyElementDataset(node, v);
        else if (k.startsWith('on')) {
          if (typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        } else {
          setSafeElementAttr(node, k, v === true ? '' : String(v));
        }
      }
      return deferredValue;
    }

    function el(tag, props, ...children) {
      const node = doc.createElement(tag);
      const deferredValue = props ? applyElementProps(node, props) : undefined;
      const flatChildren = [];
      for (const child of children) {
        if (child === null || child === undefined || child === false) continue;
        if (Array.isArray(child)) {
          for (const c of child) {
            if (c !== null && c !== undefined && c !== false) flatChildren.push(c);
          }
        } else {
          flatChildren.push(child);
        }
      }
      if (flatChildren.length === 1 && typeof flatChildren[0] === 'string' && typeof doc.createTextNode !== 'function') {
        node.textContent = flatChildren[0];
      } else {
        for (const c of flatChildren) {
          node.appendChild(typeof c === 'string' ? createTextChild(c) : c);
        }
      }
      if (deferredValue !== undefined) {
        node.value = deferredValue;
      }
      return node;
    }

    const root = el('section', {
      [NATIVE_PANEL_ATTR]: 'true',
      'data-agy-mcp-surface': surface,
      'data-agy-mcp-mode': getPanelMode(),
      ...(inline ? { 'data-agy-mcp-inline': 'true' } : {}),
    });
    const shell = el('div', { className: 'mcp-shell' });
    const headerEl = el('header', { className: 'mcp-header' });
    const titleGroup = el('div', { className: 'mcp-title-group' });
    const titleEl = surface === 'settings' ? el('h1', { className: 'mcp-title' }) : null;
    const statusBadge = el('span', {
      className: isRemoteBridgeDisconnectedMode()
        ? 'mcp-badge mcp-badge-warn'
        : isRemoteDraftMode()
          ? 'mcp-badge mcp-badge-info'
          : 'mcp-badge mcp-badge-ok',
      dataset: { testid: 'bridge-status-badge' },
    });
    if (titleEl) titleGroup.appendChild(titleEl);
    titleGroup.appendChild(statusBadge);

    const actionsGroup = el('div', { className: 'mcp-header-actions' });
    const langSwitch = el('div', {
      className: 'mcp-lang-switch',
      role: 'group',
      dataset: { testid: 'lang-switch' },
    });
    const btnLangEn = el(
      'button',
      {
        type: 'button',
        className: 'mcp-lang-btn',
        'data-agy-mcp-lang-btn': 'en',
        onClick: (ev) => {
          ev.preventDefault();
          runtime.writeSavedLang('en');
          syncLang();
          onLangChange('en');
        },
      },
      'EN'
    );
    const btnLangKo = el(
      'button',
      {
        type: 'button',
        className: 'mcp-lang-btn',
        'data-agy-mcp-lang-btn': 'ko',
        onClick: (ev) => {
          ev.preventDefault();
          runtime.writeSavedLang('ko');
          syncLang();
          onLangChange('ko');
        },
      },
      '한국어'
    );
    langSwitch.appendChild(btnLangEn);
    langSwitch.appendChild(btnLangKo);

    const btnCheckUpdates = el('button', {
      type: 'button',
      className: 'mcp-btn',
      dataset: { testid: 'btn-check-updates' },
      onClick: () => void handleCheckUpdates(),
    });
    const btnRefresh = el('button', {
      type: 'button',
      className: 'mcp-btn',
      dataset: { testid: 'btn-refresh' },
      onClick: () => void loadSnapshot(activeTab === 'raw', { notifyUser: true }),
    });
    const btnAdd = el('button', {
      type: 'button',
      className: 'mcp-btn mcp-btn-primary',
      dataset: { testid: 'btn-add-server' },
      onClick: () => openEditorForServer(null),
    });
    if (showLangSwitch) {
      actionsGroup.appendChild(langSwitch);
    }
    if (canUseUpdates()) {
      actionsGroup.appendChild(btnCheckUpdates);
    }
    actionsGroup.appendChild(btnRefresh);
    actionsGroup.appendChild(btnAdd);
    headerEl.appendChild(titleGroup);
    headerEl.appendChild(actionsGroup);

    const tabsEl = el('div', { className: 'mcp-tabs', role: 'tablist' });
    const tabServers = el('button', {
      type: 'button',
      className: 'mcp-tab',
      role: 'tab',
      dataset: { testid: 'tab-servers' },
      onClick: () => {
        activeTab = 'servers';
        pastePreview = null;
        scrubSensitiveState({ keepRawIfMalformed: true });
        renderAll();
      },
    });
    const tabRaw = el('button', {
      type: 'button',
      className: 'mcp-tab',
      role: 'tab',
      dataset: { testid: 'tab-raw' },
      onClick: () => {
        activeTab = 'raw';
        pastePreview = null;
        scrubSensitiveState({ keepRawIfMalformed: true });
        void loadSnapshot(true);
      },
    });
    tabsEl.appendChild(tabServers);
    tabsEl.appendChild(tabRaw);

    const bannerRegion = el('div', { className: 'mcp-banner-region' });
    const mainRegion = el('div', { className: 'mcp-main-region' });

    shell.appendChild(headerEl);
    shell.appendChild(tabsEl);
    shell.appendChild(bannerRegion);
    shell.appendChild(mainRegion);
    root.appendChild(shell);

    function redactText(text) {
      return typeof runtime.redactText === 'function' ? runtime.redactText(text) : redactErrorMessage(text);
    }

    const oauthPoller = createVisibilityAwarePoller({
      runtime,
      intervalMs: oauthPollIntervalMs,
      maxAttempts: oauthPollMaxAttempts,
      isActive: () => !disposed && !remoteBridgeDisconnected,
      onTick: async ({ target: serverName, isLastAttempt, isCurrent }) => {
        const epoch = disconnectEpoch;
        if (!mutating) {
          await loadSnapshot(false);
        }
        if (!isCurrent() || epoch !== disconnectEpoch || remoteBridgeDisconnected) return true;
        if (isServerAuthResolved(snapshot, serverName)) {
          oauthPoller.stop();
          scrubOAuthFlowState();
          const msg = t('oauthCompletedNotice', serverName);
          setBanner('info', msg);
          runtime.showToast?.({ message: msg, variant: 'success' });
          renderAll();
          return true;
        }
        if (isLastAttempt) {
          oauthPoller.stop();
          setBanner('info', t('oauthPollTimeoutNotice', serverName));
          return true;
        }
        return false;
      },
    });

    const serverRefreshPoller = createVisibilityAwarePoller({
      runtime,
      intervalMs: serverRefreshPollIntervalMs,
      maxAttempts: serverRefreshPollMaxAttempts,
      isActive: () => !disposed && !remoteBridgeDisconnected,
      onTick: async ({ target: serverName, isLastAttempt, isCurrent }) => {
        const epoch = disconnectEpoch;
        let freshOk = false;
        if (!mutating) {
          const seq = ++snapshotRequestSeq;
          const freshRes = await fetchFreshSnapshotGuarded(seq, epoch);
          if (!isCurrent() || epoch !== disconnectEpoch || freshRes.status === 'disconnected') return true;
          freshOk = freshRes.status === 'ok';
        }
        if (freshOk && !isServerMetadataLoading(snapshot, serverName)) {
          serverRefreshPoller.stop();
          emitServerRefreshResultFeedback(serverName, snapshot);
          renderAll();
          return true;
        }
        if (isLastAttempt) {
          serverRefreshPoller.stop();
          setBanner('info', t('serverRefreshStillLoadingNotice', serverName));
          renderAll();
          return true;
        }
        return false;
      },
    });

    function stopOAuthPoll() {
      oauthPoller.stop();
    }

    function startOAuthPoll(serverName) {
      oauthPoller.start(serverName);
    }

    function stopServerRefreshPoll() {
      serverRefreshPoller.stop();
    }

    function startServerRefreshPoll(serverName) {
      serverRefreshPoller.start(serverName);
    }

    function scrubOAuthFlowState() {
      if (oauthFlowState) {
        oauthFlowState.codeDraft = '';
        oauthFlowState = null;
      }
    }

    function scrubSensitiveState({ keepRawIfMalformed = false, clearSnapshot = false } = {}) {
      if (editorState) {
        editorState.envRows = [];
        editorState.headerRows = [];
        editorState = null;
      }
      scrubOAuthFlowState();
      pendingStdioConfirm = null;
      pastePreview = null;
      pasteInputDraft = '';
      if (!keepRawIfMalformed || !snapshot?.globalConfig?.malformed) {
        rawDraft = '';
        rawDraftDirty = false;
      }
      if (clearSnapshot) {
        snapshot = null;
      }
    }

    function canUseOAuth() {
      return (
        !isRemoteDraftMode() &&
        typeof service.supportsOAuth === 'function' &&
        service.supportsOAuth() &&
        typeof service.startServerOAuth === 'function'
      );
    }

    function isServerAuthResolved(snap, serverName) {
      const entry = (snap?.globalConfig?.servers || []).find((srv) => srv.name === serverName);
      if (!entry?.runtime) return false;
      if (entry.runtime.hasAuthToken) return true;
      return entry.runtime.status === 'MCP_SERVER_STATUS_READY' && !entry.runtime.needsAuth;
    }

    function isServerMetadataLoading(snap, serverName) {
      if (snap?.runtimeLoading === true) return true;
      const entry = (snap?.globalConfig?.servers || []).find((srv) => srv.name === serverName);
      return entry?.runtime?.status === 'MCP_SERVER_STATUS_PENDING';
    }

    function emitServerRefreshResultFeedback(serverName, snap) {
      const entry = (snap?.globalConfig?.servers || []).find((srv) => srv.name === serverName);
      const rt = entry?.runtime;
      if (rt && !rt.hasAuthToken && rt.needsAuth) {
        const msg = t('serverRefreshedAuthRequiredNotice', serverName);
        setBanner('warn', msg);
        runtime.showToast?.({ message: msg, variant: 'warning' });
        return;
      }
      if (rt?.status === 'MCP_SERVER_STATUS_ERROR') {
        const reason = rt.error ? redactText(rt.error) : '';
        const msg = t('serverRefreshedErrorNotice', serverName, reason);
        setBanner('warn', msg);
        runtime.showToast?.({ message: msg, variant: 'warning' });
        return;
      }
      const msg = t('serverRefreshedNotice', serverName, rt?.toolCount || 0);
      setBanner('info', msg);
      runtime.showToast?.({ message: msg, variant: 'success' });
    }

    function markRemoteBridgeDisconnected({ notifyShell = true } = {}) {
      if (disposed) return;
      disconnectEpoch += 1;
      snapshotRequestSeq += 1;
      mutationToken += 1;
      const alreadyCleanDisconnected =
        remoteBridgeDisconnected &&
        !editorState &&
        !oauthFlowState &&
        !pendingStdioConfirm &&
        !smartPasteOpen &&
        !backupsPanelOpen &&
        !snapshot &&
        !bannerState;
      stopOAuthPoll();
      stopServerRefreshPoll();
      refreshBusyServer = null;
      authBusyServer = null;
      scrubSensitiveState({ keepRawIfMalformed: false, clearSnapshot: true });
      smartPasteOpen = false;
      backupsPanelOpen = false;
      backupsLoading = false;
      backupsList = [];
      backupsError = '';
      busy = false;
      mutating = false;
      remoteBridgeDisconnected = true;
      bannerState = null;
      if (!alreadyCleanDisconnected) {
        syncStaticLabels();
        renderAll();
      }
      if (notifyShell && typeof onRemoteBridgeDisconnect === 'function') {
        try {
          onRemoteBridgeDisconnect();
        } catch {}
      }
    }

    function formatOAuthFailureReason(res) {
      return redactText((res?.errors || []).join(' ').trim() || res?.code || '');
    }

    async function runOAuthRequest(serverName, failureKey, { toastOnFailure = false } = {}, task) {
      const epoch = disconnectEpoch;
      authBusyServer = serverName;
      renderAll();
      try {
        const res = await task();
        if (disposed || epoch !== disconnectEpoch) return null;
        if (isRemoteBridgeDisconnectedReason(res?.code || (res?.errors || []).join(' '))) {
          markRemoteBridgeDisconnected();
          return null;
        }
        if (!res?.ok) {
          const msg = t(failureKey, serverName, formatOAuthFailureReason(res));
          setBanner('error', msg);
          if (toastOnFailure) runtime.showToast?.({ message: msg, variant: 'warning' });
          return null;
        }
        return res;
      } catch (err) {
        if (disposed || epoch !== disconnectEpoch) return null;
        if (isRemoteBridgeDisconnectedReason(err)) {
          markRemoteBridgeDisconnected();
          return null;
        }
        const rawReason = err?.code || err?.message || '';
        setBanner('error', t(failureKey, serverName, redactText(rawReason)));
        return null;
      } finally {
        if (!disposed && epoch === disconnectEpoch) {
          authBusyServer = null;
          renderAll();
        }
      }
    }

    async function handleStartOAuth(server) {
      if (!server?.name || disposed || authBusyServer || !canUseOAuth()) return;
      const serverName = server.name;
      const epoch = disconnectEpoch;
      stopOAuthPoll();
      scrubOAuthFlowState();
      const isRemoteSurface = typeof runtime.getSurface === 'function' && runtime.getSurface() === 'remote-web';
      const res = await runOAuthRequest(serverName, 'oauthStartFailed', { toastOnFailure: true }, () =>
        service.startServerOAuth({ serverName, openBrowser: !isRemoteSurface })
      );
      if (!res || disposed || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;

      const safeUrl = normalizeSafeOAuthUrl(res.authUrl);
      const isPasteMode = res.mode === 'PLUGIN_AUTH_SIGN_IN_MODE_PASTE';
      if (res.opened && !isPasteMode) {
        const msg = t('oauthBrowserOpenedNotice', serverName);
        setBanner('info', msg, [
          {
            label: t('oauthCheckStatusBtn'),
            testid: 'btn-check-oauth-status',
            onClick: () => void handleCheckOAuthStatus(serverName),
          },
          {
            label: t('cancel'),
            testid: 'btn-cancel-oauth-banner',
            onClick: () => {
              stopOAuthPoll();
              clearBanner();
            },
          },
        ]);
        runtime.showToast?.({ message: msg, variant: 'info' });
        startOAuthPoll(serverName);
        return;
      }
      oauthFlowState = {
        serverName,
        mode: res.mode || 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT',
        authUrl: safeUrl,
        opened: Boolean(res.opened),
        codeDraft: '',
      };
      clearBanner();
      if (!isPasteMode) {
        startOAuthPoll(serverName);
      }
      renderAll();
    }

    async function handleCheckOAuthStatus(serverName) {
      if (disposed) return;
      const epoch = disconnectEpoch;
      await loadSnapshot(false);
      if (disposed || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;
      if (isServerAuthResolved(snapshot, serverName)) {
        stopOAuthPoll();
        scrubOAuthFlowState();
        const msg = t('oauthCompletedNotice', serverName);
        setBanner('info', msg);
        runtime.showToast?.({ message: msg, variant: 'success' });
        renderAll();
      }
    }

    async function handleCompleteOAuth() {
      if (!oauthFlowState || disposed || authBusyServer || typeof service.completeServerOAuth !== 'function') return;
      const serverName = oauthFlowState.serverName;
      const epoch = disconnectEpoch;
      const code = String(oauthFlowState.codeDraft || '').trim();
      if (!code) {
        setBanner('warn', t('oauthCodeRequired'));
        return;
      }
      const res = await runOAuthRequest(serverName, 'oauthCompleteFailed', {}, () =>
        service.completeServerOAuth({ serverName, authorizationCode: code })
      );
      if (!res || disposed || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;
      stopOAuthPoll();
      scrubOAuthFlowState();
      const msg = t('oauthCompletedNotice', serverName);
      setBanner('info', msg);
      runtime.showToast?.({ message: msg, variant: 'success' });
      await loadSnapshot(false);
    }

    async function handleDisconnectOAuth(server) {
      if (!server?.name || disposed || authBusyServer || typeof service.disconnectServerOAuth !== 'function') return;
      const serverName = server.name;
      const epoch = disconnectEpoch;
      const confirmed = await runtime.confirm({
        title: t('oauthDisconnectConfirmTitle', serverName),
        message: t('oauthDisconnectConfirmMessage', serverName),
        details: [t('oauthDisconnectConfirmDetail')],
        variant: 'danger',
        destructive: true,
        confirmLabel: t('signOut'),
        cancelLabel: t('cancel'),
      });
      if (!confirmed || disposed || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;
      stopOAuthPoll();
      scrubOAuthFlowState();
      const res = await runOAuthRequest(serverName, 'oauthDisconnectFailed', {}, () =>
        service.disconnectServerOAuth({ serverName })
      );
      if (!res || disposed || epoch !== disconnectEpoch || remoteBridgeDisconnected) return;
      const msg = t('oauthDisconnectedNotice', serverName);
      setBanner('info', msg);
      runtime.showToast?.({ message: msg, variant: 'success' });
      await loadSnapshot(false);
    }

    function renderOAuthFlowCard() {
      if (!oauthFlowState) return null;
      const flow = oauthFlowState;
      const isPasteMode = flow.mode === 'PLUGIN_AUTH_SIGN_IN_MODE_PASTE';
      const isBusy = authBusyServer === flow.serverName;
      return el(
        'section',
        {
          className: 'mcp-card',
          dataset: { testid: 'oauth-flow-panel' },
          onKeydown: (e) => {
            if (isImeComposing(e)) return;
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              stopOAuthPoll();
              scrubOAuthFlowState();
              renderAll();
            }
          },
        },
        el('strong', null, t('oauthFlowTitle', flow.serverName)),
        el('div', { className: 'mcp-subtitle' }, isPasteMode ? t('oauthPasteHint') : t('oauthRemoteOpenHint')),
        flow.authUrl
          ? el(
              'div',
              { className: 'mcp-row-actions' },
              el(
                'a',
                {
                  href: flow.authUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  className: 'mcp-btn mcp-btn-primary mcp-btn-sm mcp-btn-link',
                  dataset: { testid: 'link-oauth-url' },
                  onClick: (ev) => {
                    const canExternal =
                      typeof runtime.canOpenExternal === 'function'
                        ? runtime.canOpenExternal()
                        : typeof runtime.openExternal === 'function';
                    if (!canExternal || !flow.authUrl.startsWith('https://')) return;
                    ev.preventDefault();
                    void Promise.resolve(runtime.openExternal(flow.authUrl)).then((res) => {
                      if (!res?.ok && win && typeof win.open === 'function') {
                        win.open(flow.authUrl, '_blank', 'noopener,noreferrer');
                      }
                    });
                  },
                },
                t('oauthOpenPage')
              )
            )
          : null,
        isPasteMode
          ? el(
              'div',
              { className: 'mcp-field' },
              el('label', null, t('oauthCodeLabel')),
              el('input', {
                type: 'password',
                className: 'mcp-input',
                autocomplete: 'off',
                placeholder: t('oauthCodePlaceholder'),
                value: flow.codeDraft,
                dataset: { testid: 'input-oauth-code', secretInput: 'true' },
                onInput: (e) => {
                  flow.codeDraft = e.target.value;
                },
              })
            )
          : null,
        el(
          'div',
          { className: 'mcp-row-actions' },
          isPasteMode
            ? el(
                'button',
                {
                  type: 'button',
                  className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
                  disabled: isBusy,
                  dataset: { testid: 'btn-complete-oauth' },
                  onClick: () => void handleCompleteOAuth(),
                },
                t('oauthCompleteBtn')
              )
            : el(
                'button',
                {
                  type: 'button',
                  className: 'mcp-btn mcp-btn-sm',
                  disabled: isBusy,
                  dataset: { testid: 'btn-check-oauth-status' },
                  onClick: () => void handleCheckOAuthStatus(flow.serverName),
                },
                t('oauthCheckStatusBtn')
              ),
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-sm',
              dataset: { testid: 'btn-cancel-oauth' },
              onClick: () => {
                stopOAuthPoll();
                scrubOAuthFlowState();
                renderAll();
              },
            },
            t('cancel')
          )
        )
      );
    }

    function setBanner(kind, message, actions = []) {
      bannerState = { kind, message, actions };
      renderBanners();
    }

    function clearBanner() {
      bannerState = null;
      renderBanners();
    }

    function canRetryHostRefresh() {
      return (
        !isRemoteDraftMode() &&
        typeof service.supportsHostRefresh === 'function' &&
        service.supportsHostRefresh() &&
        typeof service.refreshHostMcpServers === 'function'
      );
    }

    function canUseServerRefresh() {
      if (isRemoteDraftMode()) return false;
      if (typeof service.supportsServerRefresh === 'function') {
        return Boolean(service.supportsServerRefresh()) && typeof service.refreshHostMcpServer === 'function';
      }
      return canRetryHostRefresh();
    }

    async function fetchFreshSnapshotGuarded(seq, expectedEpoch = disconnectEpoch) {
      let fresh = null;
      try {
        fresh = await service.getSnapshot({ includeRawText: activeTab === 'raw' });
      } catch (err) {
        if (disposed || seq !== snapshotRequestSeq || expectedEpoch !== disconnectEpoch) return { status: 'stale' };
        if (isRemoteBridgeDisconnectedReason(err)) {
          markRemoteBridgeDisconnected();
          return { status: 'disconnected' };
        }
        return { status: 'error' };
      }
      if (disposed || seq !== snapshotRequestSeq || expectedEpoch !== disconnectEpoch) return { status: 'stale' };
      if (fresh && !fresh.ok && isRemoteBridgeDisconnectedReason(fresh.code || (fresh.errors || []).join(' '))) {
        markRemoteBridgeDisconnected();
        return { status: 'disconnected' };
      }
      if (fresh?.ok) {
        remoteBridgeDisconnected = false;
        snapshot = fresh;
        if (typeof onSnapshotChange === 'function') {
          try {
            onSnapshotChange(fresh);
          } catch {}
        }
        return { status: 'ok', snapshot: fresh };
      }
      return { status: 'error' };
    }

    function setServerRefreshFailureNotice(server, reason, { withToastRetry = false } = {}) {
      const serverName = server.name;
      const msg = t('serverRefreshFailedNotice', serverName, reason);
      setBanner('warn', msg, [
        {
          label: t('refreshServer'),
          testid: 'btn-retry-server-refresh',
          onClick: () => void handleRefreshServer(server),
        },
      ]);
      runtime.showToast?.({
        message: msg,
        variant: 'warning',
        ...(withToastRetry
          ? {
              action: {
                label: t('refreshServer'),
                onClick: () => void handleRefreshServer(server),
              },
            }
          : {}),
      });
    }

    async function handleRefreshServer(server) {
      if (!server?.name || disposed || refreshBusyServer || mutating || !canUseServerRefresh()) return;
      const serverName = server.name;
      const epoch = disconnectEpoch;
      if (Array.isArray(snapshot?.globalConfig?.servers)) {
        const liveEntry = snapshot.globalConfig.servers.find((srv) => srv.name === serverName);
        if (!liveEntry || liveEntry.disabled) return;
      }
      stopServerRefreshPoll();
      refreshBusyServer = serverName;
      renderAll();
      try {
        const res =
          typeof service.refreshHostMcpServer === 'function'
            ? await service.refreshHostMcpServer({ serverName })
            : await service.refreshHostMcpServers();
        if (disposed || epoch !== disconnectEpoch) return;
        if (
          isRemoteBridgeDisconnectedReason(
            res?.code || res?.hostRefreshReason || (res?.errors || []).join(' ')
          )
        ) {
          markRemoteBridgeDisconnected();
          return;
        }
        if (!res?.ok || res?.hostRefreshed !== true) {
          const reason = redactText(
            res?.hostRefreshReason || (res?.errors || []).join(' ').trim() || res?.code || ''
          );
          setServerRefreshFailureNotice(server, reason, { withToastRetry: true });
          return;
        }
        const seq = ++snapshotRequestSeq;
        const freshRes = await fetchFreshSnapshotGuarded(seq, epoch);
        if (freshRes.status === 'stale' || freshRes.status === 'disconnected' || epoch !== disconnectEpoch) return;
        if (freshRes.status === 'error') {
          setServerRefreshFailureNotice(server, '', { withToastRetry: true });
          return;
        }
        if (isServerMetadataLoading(snapshot, serverName) && serverRefreshPollMaxAttempts > 0) {
          const loadingMsg = t('serverRefreshingLoadingNotice', serverName);
          setBanner('info', loadingMsg);
          runtime.showToast?.({ message: loadingMsg, variant: 'info' });
          startServerRefreshPoll(serverName);
          return;
        }
        emitServerRefreshResultFeedback(serverName, snapshot);
      } catch (err) {
        if (disposed || epoch !== disconnectEpoch) return;
        if (isRemoteBridgeDisconnectedReason(err)) {
          markRemoteBridgeDisconnected();
          return;
        }
        setServerRefreshFailureNotice(server, redactText(err?.code || err?.message || ''));
      } finally {
        if (!disposed && epoch === disconnectEpoch) {
          refreshBusyServer = null;
          renderAll();
        }
      }
    }

    function buildRetryHostRefreshActions() {
      if (!canRetryHostRefresh()) return [];
      return [
        {
          label: t('retryHostRefresh'),
          testid: 'btn-retry-host-refresh',
          onClick: () => void handleRetryHostRefresh(),
        },
      ];
    }

    function applyPostMutationSyncFeedback(data, { successNoticeKey = null } = {}) {
      if (successNoticeKey) {
        setBanner('info', t(successNoticeKey));
        return;
      }
      if (isRemoteDraftMode()) {
        clearBanner();
        return;
      }
      if (data?.hostRefreshed === true) {
        const msg = t('savedAndHostRefreshedNotice');
        setBanner('info', msg);
        if (typeof runtime.showToast === 'function') {
          runtime.showToast({ message: msg, variant: 'success' });
        }
        return;
      }
      if (data?.hostRefreshed === false) {
        const msg = t('savedHostRefreshFailedNotice', data.hostRefreshReason || '');
        const retryActions = buildRetryHostRefreshActions();
        setBanner('warn', msg, retryActions);
        if (typeof runtime.showToast === 'function') {
          runtime.showToast({
            message: msg,
            variant: 'warning',
            ...(retryActions.length > 0
              ? { action: { label: t('retryHostRefresh'), onClick: () => void handleRetryHostRefresh() } }
              : {}),
          });
        }
        return;
      }
      setBanner('info', t('savedPendingHostRefreshNotice'));
    }

    async function handleRetryHostRefresh() {
      if (mutating || disposed || !canRetryHostRefresh()) return;
      const epoch = disconnectEpoch;
      const token = ++mutationToken;
      mutating = true;
      try {
        const res = await service.refreshHostMcpServers();
        if (disposed || epoch !== disconnectEpoch) return;
        if (isRemoteBridgeDisconnectedReason(res?.code || res?.hostRefreshReason || (res?.errors || []).join(' '))) {
          markRemoteBridgeDisconnected();
          return;
        }
        if (res?.ok && res?.hostRefreshed === true) {
          const msg = t('hostRefreshSucceededNotice');
          setBanner('info', msg);
          if (typeof runtime.showToast === 'function') {
            runtime.showToast({ message: msg, variant: 'success' });
          }
          return;
        }
        const msg = t('hostRefreshFailedNotice', res?.hostRefreshReason || '');
        setBanner('warn', msg, buildRetryHostRefreshActions());
        if (typeof runtime.showToast === 'function') {
          runtime.showToast({ message: msg, variant: 'warning' });
        }
      } catch (err) {
        if (disposed || epoch !== disconnectEpoch) return;
        if (isRemoteBridgeDisconnectedReason(err)) {
          markRemoteBridgeDisconnected();
        } else {
          const msg = t('hostRefreshFailedNotice', redactText(err?.code || err?.message || ''));
          setBanner('warn', msg, buildRetryHostRefreshActions());
        }
      } finally {
        if (token === mutationToken) {
          mutating = false;
        }
      }
    }

    function handleConflictBanner() {
      pendingStdioConfirm = null;
      bannerState = {
        kind: 'warn',
        message: t('conflictMessage'),
        actions: [
          {
            label: t('reloadLatest'),
            testid: 'btn-reload-latest',
            onClick: () => {
              clearBanner();
              void loadSnapshot(true);
            },
          },
        ],
      };
      renderAll();
    }

    function mapToKvRows(record) {
      return Object.entries(record || {}).map(([key, value]) => ({ key, value }));
    }

    function kvRowsToMap(rows) {
      const out = {};
      for (const row of rows) {
        const k = row.key.trim();
        if (k) out[k] = row.value;
      }
      return Object.keys(out).length > 0 ? out : null;
    }

    function openEditorForServer(serverEntry = null) {
      pendingStdioConfirm = null;
      const spec = serverEntry?.spec || {};
      const isEdit = Boolean(serverEntry);
      const isStdio = isEdit && spec.command !== undefined;
      const safeArgs = Array.isArray(spec.args)
        ? spec.args.map((a) => String(a).replace(/[\r\n\0]+/g, '')).join('\n')
        : '';
      editorState = {
        mode: isEdit ? 'edit' : 'create',
        originalName: isEdit ? serverEntry.name : null,
        name: isEdit ? serverEntry.name : '',
        transport: isStdio ? 'stdio' : 'streamable_http',
        url: isEdit ? spec.url || spec.serverUrl || '' : '',
        command: isEdit ? spec.command || '' : '',
        argsText: isEdit ? safeArgs : '',
        envRows: isEdit ? mapToKvRows(spec.env) : [],
        headerRows: isEdit ? mapToKvRows(spec.headers) : [],
        disabled: isEdit ? Boolean(serverEntry.disabled) : false,
      };
      activeTab = 'servers';
      renderAll();
    }

    function buildSpecFromEditor() {
      if (!editorState) return null;
      const spec = {};
      if (editorState.transport === 'stdio') {
        spec.command = editorState.command.trim();
        const args = editorState.argsText.split('\n').map((l) => l.trim()).filter(Boolean);
        if (args.length > 0) spec.args = args;
        const env = kvRowsToMap(editorState.envRows);
        if (env) spec.env = env;
      } else {
        spec.url = editorState.url.trim();
        const headers = kvRowsToMap(editorState.headerRows);
        if (headers) spec.headers = headers;
      }
      if (editorState.disabled) spec.disabled = true;
      return spec;
    }

    async function applyReloadNotifyBanner(count, seq, expectedEpoch = disconnectEpoch) {
      if (isRemoteDraftMode()) {
        const msg = t('reloadedDraftNotice', count);
        bannerState = { kind: 'info', message: msg, actions: [] };
        runtime.showToast?.({ message: msg, variant: 'success' });
        return true;
      }
      if (!canRetryHostRefresh()) {
        const msg = t('reloadedConfigNotice', count);
        bannerState = { kind: 'info', message: msg, actions: [] };
        runtime.showToast?.({ message: msg, variant: 'success' });
        return true;
      }
      const hr = await service.refreshHostMcpServers();
      if (disposed || seq !== snapshotRequestSeq || expectedEpoch !== disconnectEpoch) return false;
      if (
        isRemoteBridgeDisconnectedReason(
          hr?.code || hr?.hostRefreshReason || (hr?.errors || []).join(' ')
        )
      ) {
        markRemoteBridgeDisconnected();
        return false;
      }
      if (hr?.ok && hr?.hostRefreshed === true) {
        const freshRes = await fetchFreshSnapshotGuarded(seq, expectedEpoch);
        if (freshRes.status === 'stale' || freshRes.status === 'disconnected') return false;
        const freshCount = Array.isArray(snapshot?.globalConfig?.servers) ? snapshot.globalConfig.servers.length : count;
        const msg = t('reloadedAndHostRefreshedNotice', freshCount);
        bannerState = { kind: 'info', message: msg, actions: [] };
        runtime.showToast?.({ message: msg, variant: 'success' });
        return true;
      }
      if (hr?.supported === false) {
        const msg = t('reloadedConfigNotice', count);
        bannerState = { kind: 'info', message: msg, actions: [] };
        runtime.showToast?.({ message: msg, variant: 'success' });
        return true;
      }
      const msg = t('reloadedHostRefreshFailedNotice', count, hr?.hostRefreshReason || '');
      bannerState = { kind: 'warn', message: msg, actions: buildRetryHostRefreshActions() };
      runtime.showToast?.({ message: msg, variant: 'warning' });
      return true;
    }

    async function loadSnapshot(includeRawText = activeTab === 'raw', { notifyUser = false } = {}) {
      if (disposed) return;
      if (notifyUser) {
        stopServerRefreshPoll();
      }
      const seq = ++snapshotRequestSeq;
      const epoch = disconnectEpoch;
      const liveMode =
        fixedMode || (typeof runtime.getConfigStoreMode === 'function' ? runtime.getConfigStoreMode() : 'host-bridge');
      if (liveMode === 'remote-bridge-disconnected') {
        markRemoteBridgeDisconnected();
        return;
      }
      busy = true;
      syncStaticLabels();
      try {
        const data = await service.getSnapshot({ includeRawText });
        if (disposed || seq !== snapshotRequestSeq || epoch !== disconnectEpoch) return;
        busy = false;
        if (!data || !data.ok) {
          const joinedErr = (data?.errors || [t('loadFailed')]).join(' ');
          if (isRemoteBridgeDisconnectedReason(data?.code || joinedErr)) {
            markRemoteBridgeDisconnected();
            return;
          }
          setBanner('error', joinedErr);
          syncStaticLabels();
          return;
        }
        remoteBridgeDisconnected = false;
        snapshot = data;
        if (typeof data.globalConfig?.rawText === 'string' && (includeRawText || (!rawDraftDirty && !rawDraft))) {
          rawDraft = data.globalConfig.rawText;
          if (includeRawText) rawDraftDirty = false;
        }
        if (data.globalConfig?.malformed) {
          activeTab = 'raw';
        }
        if (typeof onSnapshotChange === 'function') {
          try {
            onSnapshotChange(data);
          } catch {}
        }
        if (notifyUser) {
          const count = Array.isArray(data.globalConfig?.servers) ? data.globalConfig.servers.length : 0;
          const stillCurrent = await applyReloadNotifyBanner(count, seq, epoch);
          if (!stillCurrent) return;
        }
        if (isRemoteDraftMode()) {
          void refreshStorageQuota();
        }
        syncStaticLabels();
        renderAll();
      } catch (err) {
        if (disposed || seq !== snapshotRequestSeq || epoch !== disconnectEpoch) return;
        busy = false;
        if (isRemoteBridgeDisconnectedReason(err)) {
          markRemoteBridgeDisconnected();
          return;
        }
        setBanner('error', redactText(err?.message || '') || t('loadFailed'));
        syncStaticLabels();
      }
    }

    function toConfirmPreview(data, fallback) {
      const base = data?.confirmationPreview || fallback;
      return { ...base, warnings: base.warnings || data?.warnings || [] };
    }

    function handleMutationFailure(data, fallbackErrorKey) {
      if (data?.code === 'CONFLICT') {
        handleConflictBanner();
        return false;
      }
      const joinedErr = (data?.errors || [data?.error || t(fallbackErrorKey)]).filter(Boolean).join(' ');
      if (isRemoteBridgeDisconnectedReason(data?.code || joinedErr)) {
        markRemoteBridgeDisconnected();
        return false;
      }
      setBanner('error', joinedErr || t(fallbackErrorKey));
      return false;
    }

    async function runMutation(fallbackErrorKey, task) {
      if (mutating || disposed) return;
      const epoch = disconnectEpoch;
      const token = ++mutationToken;
      const isStale = () => disposed || epoch !== disconnectEpoch;
      mutating = true;
      try {
        const reloadMode = await task(isStale);
        if (isStale()) return;
        if (reloadMode) {
          await loadSnapshot(reloadMode === 'raw');
        }
      } catch (err) {
        if (isStale()) return;
        if (isRemoteBridgeDisconnectedReason(err)) {
          markRemoteBridgeDisconnected();
        } else {
          setBanner('error', redactText(err?.message || '') || t(fallbackErrorKey));
        }
      } finally {
        if (token === mutationToken) {
          mutating = false;
        }
      }
    }

    async function submitEditor(confirmStdio = false) {
      if (!editorState || !snapshot || disposed) return;
      await runMutation('saveFailed', async (isStale) => {
        const spec = buildSpecFromEditor();
        const payload = {
          name: editorState.name.trim(),
          originalName: editorState.originalName,
          spec,
          expectedSha256: snapshot.globalConfig.sha256,
          confirmStdio,
        };
        const data = await service.upsertServer(payload);
        if (isStale()) return false;
        if (data.code === 'CONFIRMATION_REQUIRED') {
          pendingStdioConfirm = {
            kind: 'upsert',
            payload,
            preview: toConfirmPreview(data, {
              name: payload.name,
              command: spec.command,
              args: spec.args || [],
              envKeys: spec.env ? Object.keys(spec.env) : [],
            }),
          };
          renderAll();
          return false;
        }
        if (!data.ok) {
          return handleMutationFailure(data, 'saveFailed');
        }
        scrubSensitiveState({ keepRawIfMalformed: true });
        applyPostMutationSyncFeedback(data);
        return activeTab === 'raw' ? 'raw' : 'list';
      });
    }

    async function submitClonePlugin(ps, confirmStdio = false) {
      if (!snapshot || disposed) return;
      await runMutation('cloneFailed', async (isStale) => {
        const targetName = `${ps.name}-copy`;
        const payload = {
          pluginId: ps.pluginId || null,
          pluginDir: ps.pluginDir,
          serverName: ps.name,
          targetName,
          expectedSha256: snapshot.globalConfig.sha256,
          confirmStdio,
        };
        const data = await service.clonePluginServer(payload);
        if (isStale()) return false;
        if (data.code === 'CONFIRMATION_REQUIRED') {
          pendingStdioConfirm = {
            kind: 'clone',
            payload,
            preview: toConfirmPreview(data, {
              name: targetName,
              command: ps.spec?.command || '',
              args: ps.spec?.args || [],
              envKeys: ps.spec?.env ? Object.keys(ps.spec.env) : [],
            }),
          };
          renderAll();
          return false;
        }
        if (!data.ok) {
          return handleMutationFailure(data, 'cloneFailed');
        }
        pendingStdioConfirm = null;
        applyPostMutationSyncFeedback(data);
        return 'list';
      });
    }

    async function submitImportLegacy(ls, confirmStdio = false) {
      if (!snapshot || disposed) return;
      await runMutation('importFailed', async (isStale) => {
        const payload = {
          serverName: ls.name,
          expectedSha256: snapshot.globalConfig.sha256,
          confirmStdio,
        };
        const data = await service.importLegacyServer(payload);
        if (isStale()) return false;
        if (data.code === 'CONFIRMATION_REQUIRED') {
          pendingStdioConfirm = {
            kind: 'legacy',
            payload,
            preview: toConfirmPreview(data, {
              name: ls.name,
              command: ls.spec?.command || '',
              args: ls.spec?.args || [],
              envKeys: ls.spec?.env ? Object.keys(ls.spec.env) : [],
            }),
          };
          renderAll();
          return false;
        }
        if (!data.ok) {
          return handleMutationFailure(data, 'importFailed');
        }
        pendingStdioConfirm = null;
        applyPostMutationSyncFeedback(data);
        return 'list';
      });
    }

    async function submitRawJson(confirmStdio = false, rawTextOverride = null, successNoticeKey = null) {
      if (!snapshot || disposed) return;
      await runMutation('rawSaveFailed', async (isStale) => {
        const nextRawText = typeof rawTextOverride === 'string' ? rawTextOverride : rawDraft;
        const payload = {
          rawText: nextRawText,
          expectedSha256: snapshot.globalConfig.sha256,
          confirmStdio,
        };
        const data = await service.saveRawJson(payload);
        if (isStale()) return false;
        if (data.code === 'CONFIRMATION_REQUIRED') {
          pendingStdioConfirm = {
            kind: 'raw',
            payload,
            successNoticeKey,
            preview: toConfirmPreview(data, {
              name: t('rawStdioPreviewName'),
              command: t('rawStdioPreviewCmd'),
              args: [],
              envKeys: [],
            }),
          };
          renderAll();
          return false;
        }
        if (!data.ok) {
          return handleMutationFailure(data, 'rawSaveFailed');
        }
        pendingStdioConfirm = null;
        applyPostMutationSyncFeedback(data, { successNoticeKey });
        return activeTab === 'raw' ? 'raw' : 'list';
      });
    }

    async function resolveExportRawText() {
      if (activeTab === 'raw' && rawDraftDirty && typeof rawDraft === 'string' && rawDraft.trim()) {
        return rawDraft;
      }
      if (typeof snapshot?.globalConfig?.rawText === 'string' && snapshot.globalConfig.rawText.trim()) {
        return snapshot.globalConfig.rawText;
      }
      const fresh = await service.getSnapshot({ includeRawText: true });
      if (fresh?.ok && typeof fresh.globalConfig?.rawText === 'string' && fresh.globalConfig.rawText.trim()) {
        return fresh.globalConfig.rawText;
      }
      return '{\n  "mcpServers": {}\n}\n';
    }

    async function handleImportJsonText(rawText) {
      if (disposed) return;
      if (!snapshot) {
        await loadSnapshot(true);
        if (!snapshot || disposed) return;
      }
      rawDraft = String(rawText ?? '');
      rawDraftDirty = true;
      await submitRawJson(false, rawDraft, 'importedJsonNotice');
    }

    async function handleCopyJson() {
      if (disposed) return;
      try {
        const text = await resolveExportRawText();
        const canHostClipboard =
          typeof runtime.hasClipboardWrite === 'function'
            ? runtime.hasClipboardWrite()
            : typeof runtime.writeClipboardText === 'function';
        if (canHostClipboard) {
          const hostRes = await runtime.writeClipboardText(text);
          if (hostRes?.ok) {
            if (!disposed) {
              setBanner('info', t('copiedJsonNotice'));
              runtime.showToast?.({ message: t('copiedJsonNotice'), variant: 'success' });
            }
            return;
          }
        }
        const clipboard = win?.navigator?.clipboard;
        if (!clipboard || typeof clipboard.writeText !== 'function') {
          setBanner('warn', t('copyJsonFailed'));
          return;
        }
        await clipboard.writeText(text);
        if (!disposed) {
          setBanner('info', t('copiedJsonNotice'));
          runtime.showToast?.({ message: t('copiedJsonNotice'), variant: 'success' });
        }
      } catch {
        if (!disposed) setBanner('warn', t('copyJsonFailed'));
      }
    }

    async function handleDownloadJson() {
      if (disposed) return;
      try {
        const text = await resolveExportRawText();
        const canHostExport =
          typeof runtime.hasFilesExport === 'function'
            ? runtime.hasFilesExport()
            : typeof runtime.exportText === 'function';
        if (canHostExport) {
          const hostRes = await runtime.exportText({
            filename: 'mcp_config.json',
            content: text,
            mimeType: 'application/json;charset=utf-8',
          });
          if (hostRes?.ok) {
            if (!disposed) {
              setBanner('info', t('downloadedJsonNotice'));
              runtime.showToast?.({ message: t('downloadedJsonNotice'), variant: 'success' });
            }
            return;
          }
        }
        const BlobCtor = win?.Blob || (typeof Blob !== 'undefined' ? Blob : null);
        const UrlApi = win?.URL || (typeof URL !== 'undefined' ? URL : null);
        if (!BlobCtor || !UrlApi || typeof UrlApi.createObjectURL !== 'function') {
          setBanner('warn', t('downloadJsonFailed'));
          return;
        }
        const blob = new BlobCtor([text], { type: 'application/json;charset=utf-8' });
        const href = UrlApi.createObjectURL(blob);
        const link = doc.createElement('a');
        link.setAttribute('href', href);
        link.setAttribute('download', 'mcp_config.json');
        link.style.display = 'none';
        const parent = doc.body || root;
        parent.appendChild(link);
        try {
          link.click();
        } finally {
          if (link.parentNode) link.parentNode.removeChild(link);
          if (typeof UrlApi.revokeObjectURL === 'function') {
            UrlApi.revokeObjectURL(href);
          }
        }
        if (!disposed) {
          setBanner('info', t('downloadedJsonNotice'));
          runtime.showToast?.({ message: t('downloadedJsonNotice'), variant: 'success' });
        }
      } catch {
        if (!disposed) setBanner('error', t('downloadJsonFailed'));
      }
    }

    async function handleImportButtonClick(fileInput) {
      if (disposed) return;
      const canHostImport =
        typeof runtime.hasFilesImport === 'function'
          ? runtime.hasFilesImport()
          : typeof runtime.importText === 'function';
      if (!canHostImport) {
        fileInput.click();
        return;
      }
      try {
        const res = await runtime.importText({ accept: '.json,application/json', maxBytes: 262144 });
        if (disposed || res?.cancelled) return;
        if (res?.ok && typeof res.text === 'string') {
          await handleImportJsonText(res.text);
          return;
        }
        if (res?.reason === 'ERR_FILES_IMPORT_UNSUPPORTED') {
          fileInput.click();
          return;
        }
        setBanner('error', t('importJsonFailed'));
      } catch {
        if (!disposed) setBanner('error', t('importJsonFailed'));
      }
    }

    async function refreshStorageQuota() {
      if (disposed || typeof runtime.getStorageQuota !== 'function') return;
      const seq = ++storageQuotaSeq;
      const next = await runtime.getStorageQuota();
      if (disposed || seq !== storageQuotaSeq) return;
      storageQuota = next;
      if (isRemoteDraftMode()) {
        renderAll();
      }
    }

    function renderStorageQuotaBadge() {
      if (!storageQuota || !storageQuota.maxBytes) return null;
      const usedKb = (storageQuota.usedBytes / 1024).toFixed(1);
      const maxKb = Math.round(storageQuota.maxBytes / 1024);
      const pct = Math.min(100, Math.round((storageQuota.usedBytes / storageQuota.maxBytes) * 100));
      return el(
        'span',
        {
          className: pct >= 85 ? 'mcp-badge mcp-badge-warn' : 'mcp-badge mcp-badge-muted',
          dataset: { testid: 'remote-storage-quota' },
        },
        t('remoteStorageQuota', usedKb, maxKb, pct)
      );
    }

    function renderStoragePersistenceBadge() {
      if (typeof runtime.getStoragePersistenceMode !== 'function') return null;
      const mode = runtime.getStoragePersistenceMode();
      if (!mode) return null;
      const isVolatile = mode === 'memory';
      return el(
        'span',
        {
          className: isVolatile ? 'mcp-badge mcp-badge-warn' : 'mcp-badge mcp-badge-muted',
          dataset: { testid: 'remote-storage-persistence' },
        },
        isVolatile ? t('storagePersistenceVolatile') : t('storagePersistenceDurable', mode)
      );
    }

    function renderRemoteIoBar() {
      const fileInput = el('input', {
        type: 'file',
        accept: '.json,application/json',
        className: 'mcp-file-input-hidden',
        dataset: { testid: 'input-import-json-file' },
        onChange: (ev) => {
          const inputEl = ev.target;
          const file = inputEl?.files?.[0];
          if (!file) return;
          Promise.resolve()
            .then(() => {
              if (typeof file.text === 'function') return file.text();
              return new Promise((resolve, reject) => {
                const ReaderCtor = win?.FileReader || (typeof FileReader !== 'undefined' ? FileReader : null);
                if (!ReaderCtor) {
                  reject(new Error('FileReader unavailable'));
                  return;
                }
                const reader = new ReaderCtor();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = () => reject(reader.error || new Error('File read failed'));
                reader.readAsText(file);
              });
            })
            .then((text) => handleImportJsonText(text))
            .catch(() => {
              if (!disposed) setBanner('error', t('importJsonFailed'));
            })
            .finally(() => {
              if (inputEl) inputEl.value = '';
            });
        },
      });

      return el(
        'div',
        { className: 'mcp-remote-io-bar', dataset: { testid: 'remote-io-bar' } },
        el('span', { className: 'mcp-remote-io-hint' }, t('remoteDraftHint')),
        renderStorageQuotaBadge(),
        renderStoragePersistenceBadge(),
        fileInput,
        el(
          'div',
          { className: 'mcp-row-actions' },
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-sm',
              dataset: { testid: 'btn-import-json-file' },
              onClick: () => void handleImportButtonClick(fileInput),
            },
            t('importJsonFile')
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-sm',
              dataset: { testid: 'btn-copy-json' },
              onClick: () => void handleCopyJson(),
            },
            t('copyJson')
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-sm',
              dataset: { testid: 'btn-download-json' },
              onClick: () => void handleDownloadJson(),
            },
            t('downloadJson')
          )
        )
      );
    }

    async function confirmPendingStdio() {
      if (!pendingStdioConfirm || disposed) return;
      const { kind, payload, successNoticeKey } = pendingStdioConfirm;
      const dispatch = {
        upsert: () => submitEditor(true),
        clone: () =>
          submitClonePlugin(
            {
              pluginId: payload.pluginId || null,
              pluginDir: payload.pluginDir,
              name: payload.serverName,
            },
            true
          ),
        legacy: () => submitImportLegacy({ name: payload.serverName }, true),
        raw: () => submitRawJson(true, payload?.rawText ?? null, successNoticeKey || null),
      };
      const action = dispatch[kind];
      if (action) await action();
    }

    async function handleToggleDisabled(server) {
      if (!snapshot || disposed) return;
      await runMutation('toggleFailed', async (isStale) => {
        const data = await service.toggleServerDisabled({
          name: server.name,
          disabled: !server.disabled,
          expectedSha256: snapshot.globalConfig.sha256,
        });
        if (isStale()) return false;
        if (!data.ok) {
          return handleMutationFailure(data, 'toggleFailed');
        }
        applyPostMutationSyncFeedback(data);
        return 'list';
      });
    }

    function canListBackups() {
      if (isRemoteDraftMode()) return false;
      return typeof service.listBackups === 'function' || typeof service.configStore?.listBackups === 'function';
    }

    async function loadBackupsList() {
      if (disposed || !canListBackups()) return;
      const epoch = disconnectEpoch;
      backupsLoading = true;
      backupsError = '';
      renderAll();
      try {
        const res =
          typeof service.listBackups === 'function'
            ? await service.listBackups()
            : await service.configStore.listBackups();
        if (disposed || epoch !== disconnectEpoch) return;
        if (!res?.ok) {
          const joinedErr = (res?.errors || [res?.error]).filter(Boolean).join(' ');
          if (isRemoteBridgeDisconnectedReason(res?.code || joinedErr)) {
            backupsLoading = false;
            markRemoteBridgeDisconnected();
            return;
          }
          backupsList = [];
          backupsError = redactText(joinedErr || t('backupsLoadFailed'));
        } else {
          backupsList = Array.isArray(res.backups) ? res.backups : [];
          backupsError = '';
        }
      } catch (err) {
        if (!disposed && epoch === disconnectEpoch) {
          if (isRemoteBridgeDisconnectedReason(err)) {
            backupsLoading = false;
            markRemoteBridgeDisconnected();
            return;
          }
          backupsList = [];
          backupsError = redactText(err?.message || '') || t('backupsLoadFailed');
        }
      } finally {
        if (!disposed && epoch === disconnectEpoch) {
          backupsLoading = false;
          renderAll();
        }
      }
    }

    function formatServerCodePreview(server) {
      if (!server) return '';
      const spec = server.spec && typeof server.spec === 'object' ? server.spec : server;
      if (server.transport === 'stdio' || spec.command) {
        const cmd = typeof spec.command === 'string' ? spec.command : '';
        const args = Array.isArray(spec.args) ? spec.args : [];
        return redactText([cmd, ...args].join(' ').trim());
      }
      const endpoint =
        typeof spec.url === 'string' && spec.url
          ? spec.url
          : typeof spec.serverUrl === 'string'
            ? spec.serverUrl
            : '';
      return redactText(endpoint);
    }

    async function handleDelete(server) {
      if (!snapshot || disposed) return;
      const epoch = disconnectEpoch;
      if (typeof runtime.confirm === 'function') {
        const codeBlock = formatServerCodePreview(server);
        const ok = await runtime.confirm({
          title: t('deleteConfirmTitle'),
          message: t('deleteConfirmMessage', server.name),
          details: [t('deleteConfirmDetail')],
          ...(codeBlock ? { codeBlock } : {}),
          variant: 'danger',
          destructive: true,
          confirmLabel: t('delete'),
          cancelLabel: t('cancel'),
        });
        if (!ok || disposed || epoch !== disconnectEpoch || !snapshot) return;
      }
      await runMutation('deleteFailed', async (isStale) => {
        const data = await service.deleteServer({
          name: server.name,
          expectedSha256: snapshot.globalConfig.sha256,
        });
        if (isStale()) return false;
        if (!data.ok) {
          return handleMutationFailure(data, 'deleteFailed');
        }
        applyPostMutationSyncFeedback(data);
        return 'list';
      });
    }

    async function handleRestoreBackup(backupFileName = null) {
      if (!snapshot || disposed) return;
      const epoch = disconnectEpoch;
      if (typeof runtime.confirm === 'function') {
        const ok = await runtime.confirm({
          title: t('restoreConfirmTitle'),
          message: t('restoreConfirmMessage'),
          details: [t('restoreConfirmDetail')],
          codeBlock: backupFileName || t('latestBackupLabel'),
          variant: 'danger',
          destructive: true,
          confirmLabel: t('restoreSelectedBackup'),
          cancelLabel: t('cancel'),
        });
        if (!ok || disposed || epoch !== disconnectEpoch || !snapshot) return;
      }
      await runMutation('restoreFailed', async (isStale) => {
        const data = await service.restoreBackup({
          expectedSha256: snapshot.globalConfig.sha256,
          ...(backupFileName ? { backupFileName } : {}),
        });
        if (isStale()) return false;
        if (!data.ok) {
          return handleMutationFailure(data, 'restoreFailed');
        }
        backupsPanelOpen = false;
        applyPostMutationSyncFeedback(data);
        return backupFileName ? 'list' : 'raw';
      });
    }

    function renderBackupsCard() {
      const bodyNodes = [];
      if (backupsLoading) {
        bodyNodes.push(el('div', { className: 'mcp-empty' }, t('backupsLoading')));
      } else if (backupsError) {
        bodyNodes.push(el('div', { className: 'mcp-banner mcp-banner-error' }, backupsError));
      } else if (backupsList.length === 0) {
        bodyNodes.push(el('div', { className: 'mcp-empty' }, t('backupsEmpty')));
      } else {
        for (const b of backupsList) {
          const kb = (Math.max(0, Number(b.sizeBytes) || 0) / 1024).toFixed(1);
          const meta = b.modifiedAt ? `${b.modifiedAt} · ${kb} KB` : `${kb} KB`;
          bodyNodes.push(
            el(
              'div',
              { className: 'mcp-server-header', dataset: { testid: `backup-item-${b.fileName}` } },
              el(
                'div',
                null,
                el('span', { className: 'mcp-server-name' }, b.fileName),
                el('div', { className: 'mcp-subtitle' }, meta)
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'mcp-btn mcp-btn-sm',
                  dataset: { testid: `btn-restore-backup-${b.fileName}` },
                  onClick: () => void handleRestoreBackup(b.fileName),
                },
                t('restoreSelectedBackup')
              )
            )
          );
        }
      }
      return el(
        'div',
        { className: 'mcp-card', dataset: { testid: 'backups-card' } },
        el(
          'div',
          { className: 'mcp-server-header' },
          el('strong', null, t('backupsTitle')),
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-sm',
              dataset: { testid: 'btn-close-backups' },
              onClick: () => {
                backupsPanelOpen = false;
                renderAll();
              },
            },
            t('closeBtn')
          )
        ),
        ...bodyNodes
      );
    }

    function renderStdioConfirmPanel() {
      if (!pendingStdioConfirm) return null;
      const p = pendingStdioConfirm.preview || {};
      const envKeys = Array.isArray(p.envKeys) ? p.envKeys.filter(Boolean) : [];
      const warnings = Array.isArray(p.warnings) ? p.warnings.filter(Boolean) : [];
      return el(
        'div',
        { className: 'mcp-banner mcp-banner-warn', dataset: { testid: 'stdio-confirm-panel' } },
        el('strong', null, t('confirmStdioTitle', p.name)),
        el('div', { className: 'mcp-server-meta' }, `${p.command || ''} ${(p.args || []).join(' ')}`.trim()),
        envKeys.length > 0
          ? el('div', { className: 'mcp-server-meta', dataset: { testid: 'stdio-confirm-env-keys' } }, `env: ${envKeys.join(', ')}`)
          : null,
        warnings.length > 0
          ? el('div', { className: 'mcp-badge mcp-badge-warn', dataset: { testid: 'stdio-confirm-warnings' } }, warnings.join(' '))
          : null,
        el(
          'div',
          { className: 'mcp-banner-actions' },
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
              dataset: { testid: 'btn-confirm-stdio' },
              onClick: () => void confirmPendingStdio(),
            },
            t('confirmAndSave')
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-sm',
              dataset: { testid: 'btn-cancel-stdio' },
              onClick: () => {
                pendingStdioConfirm = null;
                renderAll();
              },
            },
            t('cancel')
          )
        )
      );
    }

    async function loadInitialUpdateStatus() {
      if (!canUseUpdates() || typeof runtime.getUpdateStatus !== 'function') return;
      try {
        const res = await runtime.getUpdateStatus();
        if (disposed) return;
        updateStatus = res;
        syncStaticLabels();
        renderBanners();
      } catch {
        // Non-fatal: ignore initial update status check errors
      }
    }

    async function handleCheckUpdates() {
      if (disposed || updateChecking || updateApplying || !canUseUpdates()) return;
      if (typeof runtime.checkForUpdates !== 'function') return;
      updateChecking = true;
      syncStaticLabels();
      try {
        const res = await runtime.checkForUpdates();
        if (disposed) return;
        updateStatus = res;
        if (!res?.supported) {
          syncStaticLabels();
          renderBanners();
          return;
        }
        if (!res.ok) {
          const msg = t('updateCheckFailedNotice', res.reason || '');
          setBanner('warn', msg);
          runtime.showToast?.({ message: msg, variant: 'warning' });
          return;
        }
        if (res.updateAvailable) {
          const msg = t('updateAvailableBanner', res.latestVersion, res.currentVersion || runtime.version);
          runtime.showToast?.({ message: msg, variant: 'info' });
        } else {
          const msg = t('updateUpToDateNotice', res.currentVersion || runtime.version || '');
          setBanner('info', msg);
          runtime.showToast?.({ message: msg, variant: 'success' });
        }
      } finally {
        if (!disposed) {
          updateChecking = false;
          syncStaticLabels();
          renderBanners();
        }
      }
    }

    async function handleApplyUpdate() {
      if (disposed || updateApplying || !canUseUpdates() || !updateStatus?.updateAvailable) return;
      if (typeof runtime.requestSelfUpdate !== 'function') return;
      const targetVer = updateStatus.latestVersion || '';
      const confirmed = await runtime.confirm({
        title: t('updateConfirmTitle'),
        message: t('updateConfirmMessage', targetVer),
        details: [t('updateConfirmDetail')],
        confirmLabel: t('updateNow'),
        cancelLabel: t('cancel'),
      });
      if (!confirmed || disposed) return;
      updateApplying = true;
      renderBanners();
      try {
        const res = await runtime.requestSelfUpdate();
        if (disposed) return;
        if (!res?.ok || !res?.applied) {
          const reason = res?.reason || '';
          const needsHostApproval =
            Boolean(res?.requiresHostApproval) ||
            reason === 'ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL' ||
            reason === 'ERR_AUTO_UPDATE_DISABLED_BY_POLICY' ||
            reason === 'ERR_SELF_UPDATE_POLICY_DISABLED';
          if (needsHostApproval) {
            const expandedText = Array.isArray(res?.expandedPermissions)
              ? res.expandedPermissions.filter(Boolean).join(', ')
              : '';
            const msg = t('updateHostApprovalNotice', targetVer, expandedText);
            setBanner('info', msg);
            runtime.showToast?.({ message: msg, variant: 'info' });
            return;
          }
          if (reason === 'ERR_UPDATE_USER_GESTURE_REQUIRED') {
            const msg = t('updateUserGestureNotice');
            setBanner('warn', msg);
            runtime.showToast?.({ message: msg, variant: 'warning' });
            return;
          }
          const msg = t('updateApplyFailedNotice', reason);
          setBanner('error', msg);
          runtime.showToast?.({ message: msg, variant: 'error' });
          return;
        }
        const appliedVer = res.version || targetVer;
        updateStatus = {
          ...updateStatus,
          updateAvailable: false,
          latestVersion: appliedVer,
          pendingTrustApproval: Boolean(res.requiresTrustApproval),
        };
        const shaPrefix = res.liveRendererSha256 ? res.liveRendererSha256.slice(0, 12) : '';
        const msg = res.requiresTrustApproval
          ? t('updateTrustApprovalNotice', appliedVer, shaPrefix)
          : t('updateAppliedNotice', appliedVer);
        setBanner('info', msg);
        runtime.showToast?.({ message: msg, variant: 'success' });
      } finally {
        if (!disposed) {
          updateApplying = false;
          syncStaticLabels();
          renderBanners();
        }
      }
    }

    function renderBanners() {
      clearNode(bannerRegion);
      if (canUseUpdates() && updateStatus?.supported && updateStatus?.updateAvailable) {
        const safeReleaseUrl = normalizeSafeHttpsUrl(updateStatus.releaseUrl);
        bannerRegion.appendChild(
          el(
            'div',
            { className: 'mcp-banner mcp-banner-info', role: 'status', dataset: { testid: 'update-available-banner' } },
            el('div', null, t('updateAvailableBanner', updateStatus.latestVersion, updateStatus.currentVersion || runtime.version)),
            el(
              'div',
              { className: 'mcp-banner-actions' },
              el(
                'button',
                {
                  type: 'button',
                  className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
                  disabled: updateApplying,
                  dataset: { testid: 'btn-apply-update' },
                  onClick: () => void handleApplyUpdate(),
                },
                updateApplying ? t('updatingNow') : t('updateNow')
              ),
              safeReleaseUrl
                ? el(
                    'a',
                    {
                      href: safeReleaseUrl,
                      target: '_blank',
                      rel: 'noopener noreferrer',
                      className: 'mcp-btn mcp-btn-sm mcp-btn-link',
                      dataset: { testid: 'link-update-release' },
                      onClick: (e) => {
                        if (typeof runtime.canOpenExternal === 'function' && runtime.canOpenExternal()) {
                          e.preventDefault();
                          void runtime.openExternal(safeReleaseUrl);
                        }
                      },
                    },
                    t('updateViewRelease')
                  )
                : null
            )
          )
        );
      }
      if (canUseUpdates() && updateStatus?.supported && updateStatus?.pendingTrustApproval && !updateStatus?.updateAvailable) {
        bannerRegion.appendChild(
          el(
            'div',
            {
              className: 'mcp-banner mcp-banner-warn',
              role: 'status',
              dataset: { testid: 'pending-trust-banner' },
            },
            el('div', null, t('pendingTrustApprovalBanner', updateStatus.latestVersion || ''))
          )
        );
      }
      const hostInfo = canUseUpdates() && updateStatus?.supported ? updateStatus.host : null;
      if (hostInfo && (hostInfo.restartRequired || hostInfo.updateAvailable)) {
        const hostMsg = hostInfo.restartRequired
          ? t('hostRestartRequiredBanner', hostInfo.stagedVersion || hostInfo.latestVersion || '')
          : t('hostUpdateAvailableBanner', hostInfo.latestVersion || '', hostInfo.currentVersion || '');
        bannerRegion.appendChild(
          el(
            'div',
            {
              className: hostInfo.restartRequired ? 'mcp-banner mcp-banner-warn' : 'mcp-banner mcp-banner-info',
              role: 'status',
              dataset: { testid: 'host-update-banner' },
            },
            el('div', null, hostMsg)
          )
        );
      }
      if (snapshot?.globalConfig?.malformed) {
        const err = snapshot.globalConfig.parseError;
        const loc = err?.line ? ` (line ${err.line}, col ${err.column || 1})` : '';
        const canRestore = typeof service.configStore?.restoreLastBackup === 'function';
        bannerRegion.appendChild(
          el(
            'div',
            { className: 'mcp-banner mcp-banner-error', role: 'alert', dataset: { testid: 'malformed-json-banner' } },
            el('strong', null, t('brokenJsonTitle', loc)),
            el('div', null, err?.message || t('brokenJsonFallback')),
            canRestore
              ? el(
                  'div',
                  { className: 'mcp-banner-actions' },
                  el(
                    'button',
                    {
                      type: 'button',
                      className: 'mcp-btn mcp-btn-sm',
                      dataset: { testid: 'btn-restore-backup' },
                      onClick: () => void handleRestoreBackup(),
                    },
                    t('restoreBackup')
                  )
                )
              : null
          )
        );
      }

      if (bannerState) {
        bannerRegion.appendChild(
          el(
            'div',
            {
              className: `mcp-banner ${
                bannerState.kind === 'error'
                  ? 'mcp-banner-error'
                  : bannerState.kind === 'info'
                    ? 'mcp-banner-info'
                    : 'mcp-banner-warn'
              }`,
              role: 'alert',
              dataset: { testid: 'status-banner' },
            },
            el('div', null, bannerState.message),
            bannerState.actions?.length
              ? el(
                  'div',
                  { className: 'mcp-banner-actions' },
                  bannerState.actions.map((a) =>
                    el(
                      'button',
                      {
                        type: 'button',
                        className: 'mcp-btn mcp-btn-sm',
                        dataset: a.testid ? { testid: a.testid } : undefined,
                        onClick: a.onClick,
                      },
                      a.label
                    )
                  )
                )
              : null
          )
        );
      }
    }

    function renderSmartPasteCard() {
      const inputEl = el('textarea', {
        rows: '3',
        className: 'mcp-textarea',
        value: pasteInputDraft,
        placeholder: t('smartPastePlaceholder'),
        dataset: { testid: 'smart-paste-input' },
        onInput: (e) => {
          pasteInputDraft = e.target.value;
        },
        onKeydown: (e) => {
          if (isImeComposing(e)) return;
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            runPreview();
          }
        },
      });

      function runPreview() {
        pastePreview = service.previewSmartPaste(inputEl.value || pasteInputDraft);
        renderAll();
      }

      const previewNodes = [];
      if (pastePreview) {
        if (pastePreview.errors?.length) {
          previewNodes.push(el('div', { className: 'mcp-banner mcp-banner-error' }, pastePreview.errors.join(' ')));
        }
        for (const entry of pastePreview.entries || []) {
          previewNodes.push(
            el(
              'div',
              { className: 'mcp-card', dataset: { testid: 'paste-preview-entry' } },
              el(
                'div',
                { className: 'mcp-server-header' },
                el('span', { className: 'mcp-server-name' }, entry.name),
                el('span', { className: 'mcp-badge mcp-badge-muted' }, entry.transport || t('transportUnknown'))
              ),
              entry.warnings?.length ? el('div', { className: 'mcp-badge mcp-badge-warn' }, entry.warnings.join(' ')) : null,
              el(
                'div',
                { className: 'mcp-row-actions' },
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
                    dataset: { testid: 'btn-load-paste-entry' },
                    onClick: () => {
                      openEditorForServer({ name: entry.name, spec: entry.spec, disabled: false });
                      editorState.mode = 'create';
                      editorState.originalName = null;
                      pastePreview = null;
                      renderAll();
                    },
                  },
                  t('loadIntoEditor')
                ),
                entry.mcpRemotePreview
                  ? el(
                      'button',
                      {
                        type: 'button',
                        className: 'mcp-btn mcp-btn-sm',
                        onClick: () => {
                          openEditorForServer({ name: entry.name, spec: entry.mcpRemotePreview, disabled: false });
                          editorState.mode = 'create';
                          editorState.originalName = null;
                          pastePreview = null;
                          renderAll();
                        },
                      },
                      t('useMcpRemoteTemplate')
                    )
                  : null
              )
            )
          );
        }
      }

      return el(
        'section',
        { className: 'mcp-card', dataset: { testid: 'smart-paste-card' } },
        el(
          'div',
          { className: 'mcp-server-header' },
          el('strong', null, t('smartPasteTitle')),
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-sm',
              onClick: () => {
                smartPasteOpen = false;
                pastePreview = null;
                pasteInputDraft = '';
                renderAll();
              },
            },
            t('hideQuickPaste')
          )
        ),
        inputEl,
        el(
          'div',
          { className: 'mcp-row-actions' },
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-sm',
              dataset: { testid: 'btn-preview-paste' },
              onClick: runPreview,
            },
            t('previewPaste')
          )
        ),
        previewNodes
      );
    }

    function renderKvEditor(label, rows) {
      const container = el('div', { className: 'mcp-field' }, el('label', null, label));
      rows.forEach((row, idx) => {
        container.appendChild(
          el(
            'div',
            { className: 'mcp-kv-row' },
            el('input', {
              type: 'text',
              className: 'mcp-input',
              placeholder: t('kvKeyPlaceholder'),
              value: row.key,
              onInput: (e) => {
                row.key = e.target.value;
              },
            }),
            el('input', {
              type: 'password',
              className: 'mcp-input',
              autocomplete: 'off',
              placeholder: t('kvValuePlaceholder'),
              value: row.value,
              dataset: { secretInput: 'true' },
              onInput: (e) => {
                row.value = e.target.value;
              },
            }),
            el(
              'button',
              {
                type: 'button',
                className: 'mcp-btn mcp-btn-danger mcp-btn-sm',
                onClick: () => {
                  rows.splice(idx, 1);
                  renderAll();
                },
              },
              t('remove')
            )
          )
        );
      });
      container.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'mcp-btn mcp-btn-sm',
            onClick: () => {
              rows.push({ key: '', value: '' });
              renderAll();
            },
          },
          t('addKvItem', label)
        )
      );
      return container;
    }

    function renderEditorCard() {
      if (!editorState) return null;
      const isStdio = editorState.transport === 'stdio';
      return el(
        'section',
        {
          className: 'mcp-card',
          dataset: { testid: 'server-editor-card' },
          onKeydown: (e) => {
            if (isImeComposing(e)) return;
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              scrubSensitiveState({ keepRawIfMalformed: true });
              renderAll();
            }
          },
        },
        el(
          'strong',
          null,
          editorState.mode === 'edit' ? t('editServerTitle', editorState.originalName) : t('addGlobalServerTitle')
        ),
        el(
          'div',
          { className: 'mcp-field' },
          el('label', null, t('serverNameLabel')),
          el('input', {
            type: 'text',
            className: 'mcp-input',
            value: editorState.name,
            dataset: { testid: 'input-server-name' },
            onInput: (e) => {
              editorState.name = e.target.value;
            },
          })
        ),
        el(
          'div',
          { className: 'mcp-field' },
          el('label', null, t('transportLabel')),
          el(
            'select',
            {
              className: 'mcp-select',
              value: editorState.transport,
              dataset: { testid: 'select-transport' },
              onChange: (e) => {
                editorState.transport = e.target.value;
                pendingStdioConfirm = null;
                renderAll();
              },
            },
            el('option', { value: 'streamable_http', selected: !isStdio }, t('transportHttpOption')),
            el('option', { value: 'stdio', selected: isStdio }, t('transportStdioOption'))
          )
        ),
        isStdio
          ? [
              el(
                'div',
                { className: 'mcp-field' },
                el('label', null, t('commandLabel')),
                el('input', {
                  type: 'text',
                  className: 'mcp-input',
                  value: editorState.command,
                  placeholder: 'node / npx / uvx',
                  dataset: { testid: 'input-stdio-command' },
                  onInput: (e) => {
                    editorState.command = e.target.value;
                  },
                })
              ),
              el(
                'div',
                { className: 'mcp-field' },
                el('label', null, t('argsLabel')),
                el('textarea', {
                  rows: '3',
                  className: 'mcp-textarea',
                  value: editorState.argsText,
                  dataset: { testid: 'input-stdio-args' },
                  onInput: (e) => {
                    editorState.argsText = e.target.value;
                  },
                })
              ),
              renderKvEditor(t('envVarLabel'), editorState.envRows),
            ]
          : [
              el(
                'div',
                { className: 'mcp-field' },
                el('label', null, t('endpointUrlLabel')),
                el('input', {
                  type: 'text',
                  className: 'mcp-input',
                  value: editorState.url,
                  placeholder: 'https://example.com/mcp',
                  dataset: { testid: 'input-http-url' },
                  onInput: (e) => {
                    editorState.url = e.target.value;
                  },
                })
              ),
              renderKvEditor(t('httpHeaderLabel'), editorState.headerRows),
            ],
        pendingStdioConfirm?.kind === 'upsert' ? renderStdioConfirmPanel() : null,
        el(
          'div',
          { className: 'mcp-row-actions' },
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-primary',
              dataset: { testid: 'btn-save-server' },
              onClick: () => void submitEditor(false),
            },
            t('save')
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn',
              dataset: { testid: 'btn-cancel-editor' },
              onClick: () => {
                scrubSensitiveState({ keepRawIfMalformed: true });
                renderAll();
              },
            },
            t('cancel')
          )
        )
      );
    }

    function renderRemoteBridgeDisconnectedNotice({ card = false } = {}) {
      const canOpenBridgeDialog =
        typeof runtime.canOpenHostBridgeDialog === 'function'
          ? runtime.canOpenHostBridgeDialog()
          : typeof runtime.openHostBridgeDialog === 'function';
      const openBridgeBtn = canOpenBridgeDialog
        ? el(
            'button',
            {
              type: 'button',
              className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
              dataset: { testid: 'btn-open-host-bridge' },
              onClick: () => {
                runtime.openHostBridgeDialog?.();
              },
            },
            t('openHostBridgeSettings')
          )
        : null;

      if (card) {
        return el(
          'section',
          { className: 'mcp-card', dataset: { testid: 'remote-bridge-disconnected-notice' } },
          el('strong', null, t('remoteBridgeDisconnectedTitle')),
          el('div', { className: 'mcp-subtitle' }, t('remoteBridgeDisconnectedNotice')),
          el(
            'div',
            { className: 'mcp-row-actions' },
            openBridgeBtn,
            el(
              'button',
              {
                type: 'button',
                className: 'mcp-btn mcp-btn-sm',
                dataset: { testid: 'btn-retry-remote-bridge' },
                onClick: () => void loadSnapshot(activeTab === 'raw'),
              },
              t('refresh')
            )
          )
        );
      }
      return el(
        'div',
        { className: 'mcp-banner mcp-banner-info', dataset: { testid: 'remote-bridge-disconnected-notice' } },
        el('span', null, t('remoteBridgeDisconnectedNotice')),
        openBridgeBtn
      );
    }

    function renderServersTab() {
      if (isRemoteBridgeDisconnectedMode()) {
        return [renderRemoteBridgeDisconnectedNotice({ card: true })];
      }
      const nodes = [];
      if (shouldShowRemoteBridgeGuide()) {
        nodes.push(renderRemoteBridgeDisconnectedNotice({ card: false }));
      }
      if (isRemoteDraftMode()) {
        nodes.push(renderRemoteIoBar());
      }
      if (pendingStdioConfirm && (pendingStdioConfirm.kind === 'clone' || pendingStdioConfirm.kind === 'legacy' || (isRemoteDraftMode() && pendingStdioConfirm.kind === 'raw'))) {
        nodes.push(renderStdioConfirmPanel());
      }

      if (snapshot?.legacyImport?.exists && !legacyDismissed) {
        nodes.push(
          el(
            'div',
            { className: 'mcp-banner mcp-banner-warn', dataset: { testid: 'legacy-import-banner' } },
            el('strong', null, t('legacyDetected', snapshot.legacyImport.servers.length)),
            el('div', { className: 'mcp-server-meta' }, snapshot.legacyImport.displayPath),
            el(
              'div',
              { className: 'mcp-banner-actions' },
              snapshot.legacyImport.servers.map((ls) =>
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'mcp-btn mcp-btn-sm',
                    dataset: { testid: `btn-import-legacy-${ls.name}` },
                    onClick: () => void submitImportLegacy(ls, false),
                  },
                  t('importNamed', ls.name)
                )
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'mcp-btn mcp-btn-sm',
                  onClick: () => {
                    legacyDismissed = true;
                    renderAll();
                  },
                },
                t('dismiss')
              )
            )
          )
        );
      }

      if (editorState) {
        nodes.push(renderEditorCard());
      } else if (!snapshot?.globalConfig?.malformed) {
        if (!smartPasteOpen) {
          nodes.push(
            el(
              'div',
              { className: 'mcp-toolbar-row' },
              el('span', { className: 'mcp-subtitle' }, t('settingsSubtitle')),
              el(
                'div',
                { className: 'mcp-row-actions' },
                canListBackups()
                  ? el(
                      'button',
                      {
                        type: 'button',
                        className: 'mcp-btn mcp-btn-sm',
                        dataset: { testid: 'btn-toggle-backups' },
                        onClick: () => {
                          backupsPanelOpen = !backupsPanelOpen;
                          if (backupsPanelOpen) {
                            void loadBackupsList();
                          } else {
                            renderAll();
                          }
                        },
                      },
                      t('backupsBtn')
                    )
                  : null,
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'mcp-btn mcp-btn-sm',
                    dataset: { testid: 'btn-toggle-smart-paste' },
                    onClick: () => {
                      smartPasteOpen = true;
                      renderAll();
                    },
                  },
                  t('quickPasteBtn')
                )
              )
            )
          );
        } else {
          nodes.push(renderSmartPasteCard());
        }
      }

      if (backupsPanelOpen && canListBackups()) {
        nodes.push(renderBackupsCard());
      }

      if (oauthFlowState) {
        nodes.push(renderOAuthFlowCard());
      }

      const formatTransport = (tr) =>
        tr === 'streamable_http' ? 'HTTP' : tr === 'stdio' ? 'Stdio' : tr || t('transportUnknown');
      const oauthSupported = canUseOAuth();
      const serverRefreshSupported = canUseServerRefresh();
      const globalServers = snapshot?.globalConfig?.servers || [];
      nodes.push(el('h2', { className: 'mcp-section-title' }, t('globalServersTitle', globalServers.length)));
      const globalList = el('div', { className: 'mcp-server-list' });
      for (const s of globalServers) {
        const stView = resolveRuntimeStatusPresentation(s, t);
        const isAuthBusy = authBusyServer === s.name;
        const isRefreshBusy = refreshBusyServer === s.name;
        globalList.appendChild(
          el(
            'div',
            {
              className: `mcp-server-row${s.disabled ? ' mcp-row-disabled' : ''}`,
              dataset: { testid: `global-server-${s.name}` },
            },
            el(
              'div',
              { className: 'mcp-server-info' },
              el(
                'div',
                { className: 'mcp-server-header' },
                el('span', { className: 'mcp-server-name' }, s.name),
                el(
                  'div',
                  { className: 'mcp-server-badges' },
                  stView.authBadgeText
                    ? el(
                        'span',
                        {
                          className: `mcp-badge ${stView.authBadgeClass}`,
                          dataset: { testid: `auth-badge-${s.name}` },
                        },
                        stView.authBadgeText
                      )
                    : null,
                  stView.statusText
                    ? el(
                        'span',
                        {
                          className: `mcp-badge ${stView.statusClass}`,
                          dataset: { testid: `status-badge-${s.name}` },
                        },
                        stView.statusText
                      )
                    : null,
                  el('span', { className: 'mcp-badge mcp-badge-muted' }, formatTransport(s.transport))
                )
              ),
              el('div', { className: 'mcp-server-meta' }, s.spec?.url || s.spec?.serverUrl || s.spec?.command || ''),
              stView.errorText
                ? el(
                    'div',
                    { className: 'mcp-server-error', dataset: { testid: `server-error-${s.name}` } },
                    stView.errorText
                  )
                : null
            ),
            el(
              'div',
              { className: 'mcp-row-actions mcp-server-row-actions' },
              oauthSupported && stView.needsAuth
                ? el(
                    'button',
                    {
                      type: 'button',
                      className: 'mcp-btn mcp-btn-primary mcp-btn-sm',
                      disabled: Boolean(authBusyServer),
                      dataset: { testid: `btn-auth-${s.name}` },
                      onClick: () => void handleStartOAuth(s),
                    },
                    isAuthBusy ? t('authenticating') : t('authenticate')
                  )
                : null,
              serverRefreshSupported && !s.disabled
                ? el(
                    'button',
                    {
                      type: 'button',
                      className: 'mcp-btn mcp-btn-sm',
                      disabled: Boolean(refreshBusyServer || mutating),
                      title: t('refreshServerTitle', s.name),
                      'aria-label': t('refreshServerTitle', s.name),
                      'aria-busy': isRefreshBusy ? 'true' : undefined,
                      dataset: { testid: `btn-refresh-${s.name}` },
                      onClick: () => void handleRefreshServer(s),
                    },
                    isRefreshBusy ? t('refreshingServer') : t('refreshServer')
                  )
                : null,
              oauthSupported && stView.isAuthenticated && typeof service.disconnectServerOAuth === 'function'
                ? el(
                    'button',
                    {
                      type: 'button',
                      className: 'mcp-btn mcp-btn-sm',
                      disabled: Boolean(authBusyServer),
                      dataset: { testid: `btn-logout-${s.name}` },
                      onClick: () => void handleDisconnectOAuth(s),
                    },
                    t('signOut')
                  )
                : null,
              el(
                'button',
                {
                  type: 'button',
                  className: 'mcp-btn mcp-btn-sm',
                  dataset: { testid: `btn-toggle-${s.name}` },
                  onClick: () => void handleToggleDisabled(s),
                },
                s.disabled ? t('enable') : t('disable')
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'mcp-btn mcp-btn-sm',
                  dataset: { testid: `btn-edit-${s.name}` },
                  onClick: () => openEditorForServer(s),
                },
                t('edit')
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'mcp-btn mcp-btn-danger mcp-btn-sm',
                  dataset: { testid: `btn-delete-${s.name}` },
                  onClick: () => void handleDelete(s),
                },
                t('delete')
              )
            )
          )
        );
      }
      if (globalServers.length === 0) {
        globalList.appendChild(el('div', { className: 'mcp-empty-row' }, t('noGlobalServers')));
      }
      nodes.push(globalList);

      const pluginServers = snapshot?.pluginServers || [];
      if (pluginServers.length > 0) {
        nodes.push(el('h2', { className: 'mcp-section-title' }, t('pluginServersTitle', pluginServers.length)));
        const pluginList = el('div', { className: 'mcp-server-list' });
        for (const ps of pluginServers) {
          const collision = (snapshot.collisions?.pluginCollisions || []).find(
            (c) => c.pluginDir === ps.pluginDir && c.serverName === ps.name
          );
          const safePluginKey = String(ps.pluginId || ps.pluginDir).replace(/[^a-zA-Z0-9_-]/g, '-');
          pluginList.appendChild(
            el(
              'div',
              { className: 'mcp-server-row', dataset: { testid: `plugin-server-${safePluginKey}-${ps.name}` } },
              el(
                'div',
                { className: 'mcp-server-info' },
                el(
                  'div',
                  { className: 'mcp-server-header' },
                  el('span', { className: 'mcp-server-name' }, ps.name),
                  el(
                    'div',
                    { className: 'mcp-server-badges' },
                    el('span', { className: 'mcp-badge mcp-badge-muted' }, t('pluginBadge', ps.pluginName, ps.pluginDisabled)),
                    collision ? el('span', { className: 'mcp-badge mcp-badge-warn' }, t('collidesWithGlobal', collision.globalName)) : null
                  )
                ),
                el('div', { className: 'mcp-server-meta' }, ps.spec?.url || ps.spec?.serverUrl || ps.spec?.command || '')
              ),
              el(
                'div',
                { className: 'mcp-row-actions mcp-server-row-actions' },
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'mcp-btn mcp-btn-sm',
                    dataset: { testid: `btn-clone-${safePluginKey}-${ps.name}` },
                    onClick: () => void submitClonePlugin(ps, false),
                  },
                  t('cloneToGlobal')
                )
              )
            )
          );
        }
        nodes.push(pluginList);
      }

      return nodes;
    }

    function renderRawTab() {
      if (isRemoteBridgeDisconnectedMode()) {
        return [renderRemoteBridgeDisconnectedNotice({ card: true })];
      }
      const ta = el('textarea', {
        className: 'mcp-textarea mcp-mono',
        value: rawDraft,
        dataset: { testid: 'raw-json-textarea' },
        onInput: (e) => {
          rawDraft = e.target.value;
          rawDraftDirty = true;
        },
      });
      return [
        shouldShowRemoteBridgeGuide() ? renderRemoteBridgeDisconnectedNotice({ card: false }) : null,
        isRemoteDraftMode() ? renderRemoteIoBar() : null,
        el(
          'section',
          { className: 'mcp-card' },
          el('strong', null, snapshot?.globalConfig?.displayPath || '~/.gemini/config/mcp_config.json'),
          ta,
          pendingStdioConfirm?.kind === 'raw' ? renderStdioConfirmPanel() : null,
          el(
            'div',
            { className: 'mcp-row-actions' },
            el(
              'button',
              {
                type: 'button',
                className: 'mcp-btn mcp-btn-primary',
                dataset: { testid: 'btn-save-raw' },
                onClick: () => void submitRawJson(false),
              },
              t('validateAndSaveRaw')
            )
          )
        ),
      ];
    }

    function syncStaticLabels() {
      const lang = getLang();
      const currentMode = getPanelMode();
      root.setAttribute('data-agy-mcp-lang', lang);
      root.setAttribute('data-agy-mcp-mode', currentMode);
      if (titleEl) titleEl.textContent = t('appTitle');
      statusBadge.className =
        currentMode === 'remote-bridge-disconnected'
          ? 'mcp-badge mcp-badge-warn'
          : currentMode === 'remote-draft'
            ? 'mcp-badge mcp-badge-info'
            : 'mcp-badge mcp-badge-ok';
      statusBadge.textContent =
        busy && !snapshot
          ? t('loading')
          : currentMode === 'remote-bridge-disconnected'
            ? t('remoteBridgeDisconnectedBadge')
            : currentMode === 'remote-draft'
              ? t('remoteDraftBadge')
              : t('bridgeConnected');
      if (showLangSwitch) {
        langSwitch.setAttribute('aria-label', t('langAria'));
        btnLangEn.setAttribute('aria-pressed', lang === 'en' ? 'true' : 'false');
        btnLangKo.setAttribute('aria-pressed', lang === 'ko' ? 'true' : 'false');
      }
      if (canUseUpdates()) {
        if (btnCheckUpdates.parentNode !== actionsGroup) {
          actionsGroup.insertBefore(btnCheckUpdates, btnRefresh);
        }
        btnCheckUpdates.textContent = updateChecking ? t('checkingUpdates') : t('checkUpdates');
        btnCheckUpdates.disabled = updateChecking || updateApplying;
      } else if (btnCheckUpdates.parentNode === actionsGroup) {
        actionsGroup.removeChild(btnCheckUpdates);
      }
      btnRefresh.textContent = t('refresh');
      btnRefresh.setAttribute('title', t('refreshTitle'));
      btnRefresh.setAttribute('aria-label', t('refreshTitle'));
      btnAdd.textContent = t('addServer');
      tabServers.textContent = t('tabServers');
      tabRaw.textContent = t('tabRaw');
    }

    function renderAll() {
      if (disposed) return;
      setClassFlag(tabServers, 'active', activeTab === 'servers');
      tabServers.setAttribute('aria-selected', String(activeTab === 'servers'));
      setClassFlag(tabRaw, 'active', activeTab === 'raw');
      tabRaw.setAttribute('aria-selected', String(activeTab === 'raw'));
      renderBanners();
      clearNode(mainRegion);
      const content = activeTab === 'raw' ? renderRawTab() : renderServersTab();
      for (const node of content) {
        if (node) mainRegion.appendChild(node);
      }
    }

    function syncLang() {
      if (disposed) return;
      syncStaticLabels();
      renderAll();
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      stopOAuthPoll();
      stopServerRefreshPoll();
      refreshBusyServer = null;
      if (typeof unsubscribeUpdates === 'function') {
        try {
          unsubscribeUpdates();
        } catch {}
        unsubscribeUpdates = null;
      }
      if (typeof unsubscribeVisibility === 'function') {
        try {
          unsubscribeVisibility();
        } catch {}
        unsubscribeVisibility = null;
      }
      scrubSensitiveState({ keepRawIfMalformed: false, clearSnapshot: true });
      smartPasteOpen = false;
      backupsPanelOpen = false;
      backupsList = [];
      backupsError = '';
      bannerState = null;
      clearNode(root);
    }

    if (canUseUpdates() && typeof runtime.onUpdateStatusChange === 'function') {
      unsubscribeUpdates = runtime.onUpdateStatusChange((nextStatus) => {
        if (disposed) return;
        updateStatus = nextStatus;
        syncStaticLabels();
        renderBanners();
      });
    }

    if (typeof runtime.onVisibilityChange === 'function') {
      unsubscribeVisibility = runtime.onVisibilityChange((ev) => {
        if (disposed) return;
        oauthPoller.onVisibility(ev?.visible);
        serverRefreshPoller.onVisibility(ev?.visible);
      });
    }

    syncStaticLabels();
    renderAll();
    void loadSnapshot(false);
    void loadInitialUpdateStatus();

    function handleEscape() {
      if (disposed) return false;
      if (pendingStdioConfirm) {
        pendingStdioConfirm = null;
        renderAll();
        return true;
      }
      if (oauthFlowState) {
        stopOAuthPoll();
        scrubOAuthFlowState();
        renderAll();
        return true;
      }
      if (editorState) {
        scrubSensitiveState({ keepRawIfMalformed: true });
        renderAll();
        return true;
      }
      if (backupsPanelOpen) {
        backupsPanelOpen = false;
        renderAll();
        return true;
      }
      if (smartPasteOpen) {
        smartPasteOpen = false;
        pastePreview = null;
        pasteInputDraft = '';
        renderAll();
        return true;
      }
      return false;
    }

    return Object.freeze({
      element: root,
      syncLang,
      refresh: () => loadSnapshot(activeTab === 'raw'),
      handleEscape,
      notifyRemoteBridgeDisconnected: () => markRemoteBridgeDisconnected({ notifyShell: false }),
      dispose,
    });
  }

  // --- module: addon-styles.mjs ---
  /**
   * Tier-3 Canvas CSS Definitions (`src/adapters/antigravity/renderer/addon-styles.mjs`).
   *
   * SOLID Responsibility (SRP):
   * - Declares Extenra (`extenra` v3.2.1) `--ag-*` semantic theme-tokenized CSS for the Tier-3
   *   `NativeMcpPanel` mounted inside host-managed Shadow DOM overlays (`ui.openModal` /
   *   `ui.registerSettingsPage`) via `ctx.ui.createStyleElementSafe(buildNativePanelCss())`.
   * - Aligns with Extenra v3.2.1 tokens (`--ag-primary`, `--ag-primary-hover`, `--ag-primary-fg`,
   *   `--ag-input-bg`, `--ag-surface-hover`, `--ag-border-strong`, `--ag-focus-ring`,
   *   `--ag-scrollbar-thumb`, `--ag-scrollbar-thumb-hover`, `--ag-radius`) with v3.1.x fallbacks.
   * - 100% compliant with Extenra `validateSafeCssText` (zero `@import`, zero CSS nesting,
   *   zero `:has(`, zero unsafe URLs or `data:` URIs).
   */

  /**
   * Builds the CSP-safe semantic `--ag-*` stylesheet for the Tier-3 `NativeMcpPanel` Shadow DOM canvas.
   *
   * @returns {string}
   */
  function buildNativePanelCss() {
    return [
      '[data-agy-mcp-native-panel="true"] {',
      '  box-sizing: border-box;',
      '  width: 100%;',
      '  height: 100%;',
      '  flex: 1 1 auto;',
      '  min-height: 0;',
      '  overflow: auto;',
      '  color: var(--ag-text, #f1f5f9);',
      '  font-family: var(--ag-font, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif);',
      '  font-size: 13px;',
      '  line-height: 1.5;',
      '  scrollbar-width: thin;',
      '  scrollbar-color: var(--ag-scrollbar-thumb, rgba(148, 163, 184, 0.28)) transparent;',
      '}',
      '[data-agy-mcp-native-panel="true"]::-webkit-scrollbar,',
      '[data-agy-mcp-native-panel="true"] .mcp-textarea::-webkit-scrollbar {',
      '  width: 6px;',
      '  height: 6px;',
      '}',
      '[data-agy-mcp-native-panel="true"]::-webkit-scrollbar-track,',
      '[data-agy-mcp-native-panel="true"] .mcp-textarea::-webkit-scrollbar-track {',
      '  background: transparent;',
      '}',
      '[data-agy-mcp-native-panel="true"]::-webkit-scrollbar-thumb,',
      '[data-agy-mcp-native-panel="true"] .mcp-textarea::-webkit-scrollbar-thumb {',
      '  background: var(--ag-scrollbar-thumb, rgba(148, 163, 184, 0.28));',
      '  border-radius: 999px;',
      '}',
      '[data-agy-mcp-native-panel="true"]::-webkit-scrollbar-thumb:hover,',
      '[data-agy-mcp-native-panel="true"] .mcp-textarea::-webkit-scrollbar-thumb:hover {',
      '  background: var(--ag-scrollbar-thumb-hover, rgba(148, 163, 184, 0.46));',
      '}',
      '[data-agy-mcp-native-panel="true"]::-webkit-scrollbar-corner,',
      '[data-agy-mcp-native-panel="true"] .mcp-textarea::-webkit-scrollbar-corner {',
      '  background: transparent;',
      '}',
      '[data-agy-mcp-native-panel="true"] * {',
      '  box-sizing: border-box;',
      '}',
      '[data-agy-mcp-native-panel="true"] .mcp-shell {',
      '  width: 100%;',
      '  max-width: 780px;',
      '  margin: 0 auto;',
      '  padding: 6px 4px 16px;',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 12px;',
      '}',
      '[data-agy-mcp-native-panel="true"][data-agy-mcp-inline="true"] {',
      '  height: auto;',
      '  overflow: visible;',
      '}',
      '[data-agy-mcp-native-panel="true"][data-agy-mcp-inline="true"] .mcp-shell {',
      '  max-width: 860px;',
      '  margin: 0;',
      '  padding: 0 0 12px;',
      '}',
      '.mcp-header {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 10px;',
      '  flex-wrap: wrap;',
      '}',
      '.mcp-title-group {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 10px;',
      '  flex-wrap: wrap;',
      '}',
      '.mcp-title {',
      '  margin: 0;',
      '  font-size: 18px;',
      '  font-weight: 600;',
      '  letter-spacing: -0.02em;',
      '  line-height: 1.3;',
      '  color: var(--ag-text, #f1f5f9);',
      '}',
      '.mcp-header-actions {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 6px;',
      '  flex-wrap: wrap;',
      '}',
      '.mcp-lang-switch {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 2px;',
      '  padding: 2px;',
      '  border: 1px solid var(--ag-border-strong, rgba(255, 255, 255, 0.16));',
      '  border-radius: 8px;',
      '  background: var(--ag-surface-elevated, rgba(255, 255, 255, 0.04));',
      '}',
      '.mcp-lang-btn {',
      '  background: transparent;',
      '  color: var(--ag-text, #f1f5f9);',
      '  opacity: 0.78;',
      '  border: 0;',
      '  border-radius: 6px;',
      '  padding: 4px 9px;',
      '  cursor: pointer;',
      '  font-family: inherit;',
      '  font-size: 11.5px;',
      '  font-weight: 500;',
      '  line-height: 1.3;',
      '  transition: background-color 140ms ease, color 140ms ease, opacity 140ms ease;',
      '}',
      '.mcp-lang-btn:hover {',
      '  background: var(--ag-surface-hover, rgba(255, 255, 255, 0.08));',
      '  opacity: 1;',
      '}',
      '.mcp-lang-btn[aria-pressed="true"] {',
      '  background: var(--ag-primary, #2563eb);',
      '  color: var(--ag-primary-fg, #ffffff);',
      '  opacity: 1;',
      '}',
      '.mcp-lang-btn:focus-visible {',
      '  outline: 2px solid var(--ag-primary, #2563eb);',
      '  outline-offset: 1px;',
      '}',
      '.mcp-tabs {',
      '  display: inline-flex;',
      '  align-self: flex-start;',
      '  gap: 2px;',
      '  padding: 3px;',
      '  border: 1px solid var(--ag-border-strong, rgba(255, 255, 255, 0.16));',
      '  border-radius: 9px;',
      '  background: var(--ag-surface-elevated, rgba(255, 255, 255, 0.04));',
      '}',
      '.mcp-tab {',
      '  background: transparent;',
      '  color: var(--ag-text, #f1f5f9);',
      '  opacity: 0.78;',
      '  border: 0;',
      '  border-radius: 6px;',
      '  padding: 5px 12px;',
      '  cursor: pointer;',
      '  font-family: inherit;',
      '  font-size: 12px;',
      '  font-weight: 500;',
      '  transition: background-color 140ms ease, opacity 140ms ease;',
      '}',
      '.mcp-tab:hover {',
      '  background: var(--ag-surface-hover, rgba(255, 255, 255, 0.08));',
      '  opacity: 1;',
      '}',
      '.mcp-tab.active {',
      '  background: rgba(148, 163, 184, 0.24);',
      '  opacity: 1;',
      '}',
      '.mcp-tab:focus-visible {',
      '  outline: 2px solid var(--ag-primary, #2563eb);',
      '  outline-offset: 1px;',
      '}',
      '.mcp-btn {',
      '  border-radius: 8px;',
      '  padding: 6px 12px;',
      '  font-family: inherit;',
      '  font-size: 12px;',
      '  font-weight: 500;',
      '  cursor: pointer;',
      '  border: 1px solid var(--ag-border-strong, rgba(255, 255, 255, 0.16));',
      '  background: var(--ag-surface-elevated, rgba(255, 255, 255, 0.04));',
      '  color: var(--ag-text, #f1f5f9);',
      '  line-height: 1.3;',
      '  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;',
      '}',
      '.mcp-btn:hover {',
      '  background: var(--ag-surface-hover, rgba(255, 255, 255, 0.08));',
      '  border-color: var(--ag-primary, #2563eb);',
      '}',
      '.mcp-btn:focus-visible {',
      '  outline: 2px solid var(--ag-primary, #2563eb);',
      '  outline-offset: 1px;',
      '}',
      '.mcp-btn:disabled {',
      '  opacity: 0.55;',
      '  cursor: not-allowed;',
      '}',
      '.mcp-btn-link {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  text-decoration: none;',
      '}',
      '.mcp-btn-primary {',
      '  background: var(--ag-primary, #2563eb);',
      '  color: var(--ag-primary-fg, #ffffff);',
      '  border-color: transparent;',
      '  font-weight: 600;',
      '}',
      '.mcp-btn-primary:hover {',
      '  background: var(--ag-primary-hover, #3b82f6);',
      '  border-color: transparent;',
      '}',
      '.mcp-btn-danger {',
      '  background: transparent;',
      '  color: var(--ag-danger, #ef4444);',
      '  border-color: rgba(239, 68, 68, 0.42);',
      '}',
      '.mcp-btn-danger:hover {',
      '  background: rgba(239, 68, 68, 0.14);',
      '  border-color: var(--ag-danger, #ef4444);',
      '}',
      '.mcp-btn-sm {',
      '  padding: 4px 10px;',
      '  font-size: 11.5px;',
      '}',
      '.mcp-badge {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  padding: 2px 8px;',
      '  border-radius: 999px;',
      '  font-size: 11px;',
      '  font-weight: 500;',
      '  border: 1px solid var(--ag-border-strong, rgba(255, 255, 255, 0.16));',
      '  background: rgba(148, 163, 184, 0.14);',
      '}',
      '.mcp-badge-ok {',
      '  color: var(--ag-success, #4ade80);',
      '  border-color: rgba(74, 222, 128, 0.42);',
      '  background: rgba(74, 222, 128, 0.12);',
      '}',
      '.mcp-badge-info {',
      '  color: var(--ag-accent, #38bdf8);',
      '  border-color: rgba(56, 189, 248, 0.42);',
      '  background: rgba(56, 189, 248, 0.12);',
      '}',
      '.mcp-badge-warn {',
      '  color: var(--ag-warning, #fbbf24);',
      '  border-color: rgba(251, 191, 36, 0.45);',
      '  background: rgba(251, 191, 36, 0.12);',
      '}',
      '.mcp-badge-err {',
      '  color: var(--ag-danger, #ef4444);',
      '  border-color: rgba(239, 68, 68, 0.45);',
      '  background: rgba(239, 68, 68, 0.12);',
      '}',
      '.mcp-badge-muted {',
      '  color: var(--ag-text-muted, #94a3b8);',
      '}',
      '.mcp-remote-io-bar {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 8px;',
      '  flex-wrap: wrap;',
      '  padding: 9px 12px;',
      '  border-radius: 10px;',
      '  border: 1px solid rgba(56, 189, 248, 0.34);',
      '  background: rgba(56, 189, 248, 0.08);',
      '}',
      '.mcp-remote-io-hint {',
      '  font-size: 12px;',
      '  color: var(--ag-text, #f1f5f9);',
      '  opacity: 0.9;',
      '  flex: 1 1 220px;',
      '}',
      '.mcp-file-input-hidden {',
      '  display: none;',
      '}',
      '.mcp-banner-region {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 8px;',
      '}',
      '.mcp-main-region {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 12px;',
      '}',
      '.mcp-banner {',
      '  padding: 10px 12px;',
      '  border-radius: 10px;',
      '  border: 1px solid var(--ag-border-strong, rgba(255, 255, 255, 0.16));',
      '  background: var(--ag-surface-elevated, rgba(255, 255, 255, 0.04));',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 6px;',
      '}',
      '.mcp-banner-error {',
      '  border-color: var(--ag-danger, #ef4444);',
      '  background: rgba(239, 68, 68, 0.10);',
      '}',
      '.mcp-banner-warn {',
      '  border-color: var(--ag-warning, #fbbf24);',
      '  background: rgba(251, 191, 36, 0.10);',
      '}',
      '.mcp-banner-info {',
      '  border-color: var(--ag-accent, #38bdf8);',
      '  background: rgba(56, 189, 248, 0.10);',
      '}',
      '.mcp-banner-actions {',
      '  display: flex;',
      '  gap: 6px;',
      '  flex-wrap: wrap;',
      '}',
      '.mcp-toolbar-row {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 10px;',
      '  flex-wrap: wrap;',
      '}',
      '.mcp-subtitle {',
      '  color: var(--ag-text-muted, #94a3b8);',
      '  font-size: 12.5px;',
      '}',
      '.mcp-section-title {',
      '  margin: 4px 0 0;',
      '  font-size: 13.5px;',
      '  font-weight: 600;',
      '  letter-spacing: -0.01em;',
      '}',
      '.mcp-server-list {',
      '  display: flex;',
      '  flex-direction: column;',
      '  border: 1px solid var(--ag-border, rgba(255, 255, 255, 0.09));',
      '  border-radius: var(--ag-radius, 12px);',
      '  background: var(--ag-surface-elevated, rgba(255, 255, 255, 0.04));',
      '  overflow: hidden;',
      '}',
      '.mcp-server-row {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 14px;',
      '  padding: 12px 14px;',
      '  border-bottom: 1px solid var(--ag-border, rgba(255, 255, 255, 0.09));',
      '}',
      '.mcp-server-row:last-child {',
      '  border-bottom: 0;',
      '}',
      '.mcp-server-row.mcp-row-disabled {',
      '  opacity: 0.65;',
      '}',
      '.mcp-empty-row {',
      '  padding: 14px;',
      '  color: var(--ag-text-muted, #94a3b8);',
      '  font-size: 12.5px;',
      '}',
      '.mcp-server-info {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 4px;',
      '  min-width: 0;',
      '  flex: 1 1 auto;',
      '}',
      '.mcp-server-header {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 8px;',
      '  flex-wrap: wrap;',
      '}',
      '.mcp-server-info .mcp-server-header {',
      '  justify-content: flex-start;',
      '}',
      '.mcp-server-name {',
      '  font-size: 13.5px;',
      '  font-weight: 600;',
      '  word-break: break-word;',
      '}',
      '.mcp-server-badges {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 5px;',
      '  flex-wrap: wrap;',
      '}',
      '.mcp-server-meta {',
      '  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;',
      '  font-size: 11.5px;',
      '  color: var(--ag-text-muted, #94a3b8);',
      '  word-break: break-all;',
      '}',
      '.mcp-server-error {',
      '  font-size: 11.5px;',
      '  color: var(--ag-danger, #ef4444);',
      '  word-break: break-word;',
      '}',
      '.mcp-row-actions {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 6px;',
      '  flex-wrap: wrap;',
      '}',
      '.mcp-server-row-actions {',
      '  flex-shrink: 0;',
      '}',
      '.mcp-card {',
      '  border: 1px solid var(--ag-border, rgba(255, 255, 255, 0.09));',
      '  border-radius: var(--ag-radius, 12px);',
      '  padding: 14px 16px;',
      '  background: var(--ag-surface-elevated, rgba(255, 255, 255, 0.04));',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 10px;',
      '}',
      '.mcp-field {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 4px;',
      '}',
      '.mcp-field label {',
      '  font-size: 12px;',
      '  color: var(--ag-text-muted, #94a3b8);',
      '}',
      '.mcp-input, .mcp-select, .mcp-textarea {',
      '  width: 100%;',
      '  background: var(--ag-input-bg, var(--ag-bg, #0d1117));',
      '  color: var(--ag-text, #f1f5f9);',
      '  border: 1px solid var(--ag-border-strong, rgba(255, 255, 255, 0.16));',
      '  border-radius: 8px;',
      '  padding: 7px 10px;',
      '  font-family: inherit;',
      '  font-size: 12.5px;',
      '  transition: border-color 140ms ease, box-shadow 140ms ease;',
      '}',
      '.mcp-textarea {',
      '  min-height: 92px;',
      '  scrollbar-width: thin;',
      '  scrollbar-color: var(--ag-scrollbar-thumb, rgba(148, 163, 184, 0.28)) transparent;',
      '}',
      '.mcp-input:focus-visible, .mcp-select:focus-visible, .mcp-textarea:focus-visible {',
      '  outline: 2px solid var(--ag-primary, #2563eb);',
      '  outline-offset: 1px;',
      '  box-shadow: 0 0 0 3px var(--ag-focus-ring, rgba(59, 130, 246, 0.32));',
      '}',
      '.mcp-textarea.mcp-mono {',
      '  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;',
      '  min-height: 220px;',
      '  resize: vertical;',
      '}',
      '.mcp-kv-row {',
      '  display: grid;',
      '  grid-template-columns: 1fr 1fr auto;',
      '  gap: 6px;',
      '  align-items: center;',
      '}',
      '@media (prefers-reduced-motion: reduce) {',
      '  .mcp-lang-btn, .mcp-tab, .mcp-btn, .mcp-input, .mcp-select, .mcp-textarea {',
      '    transition: none;',
      '  }',
      '}',
    ].join('\n');
  }

  // --- module: mcp-v3-shell.mjs ---
  /**
   * AddonContextV3 3-Tier API-First UI Shell (`src/adapters/antigravity/renderer/mcp-v3-shell.mjs`).
   *
   * SOLID Boundaries:
   * - SRP: Connects Antigravity MCP Manager exclusively through `AddonContextV3` 3-Tier host APIs:
   *   - Tier 1 (Zero-DOM): `registerStatusItem`, `registerSettingsPage`, `registerCommand`, `showToast`, `confirm`
   *   - Tier 2 (Declarative Host Panel): `openPanel` with 17 closed schema primitives (incl. `segmented`) + `handle.update(nextTree, nextState)`
   *     ID-based in-place patching and host-managed mobile bottom-sheet auto-switching (`<=640px`)
   *   - Tier 3 (Host Shadow Canvas): `openModal` + Settings Page `render(canvasRoot)` mounting `NativeMcpPanel`
   *     styled with `ctx.ui.createStyleElementSafe(buildNativePanelCss())`
   * - Zero manual DOM queries, zero coordinate math, zero `hostProfileId` checks, clean `AbortSignal` / `onDispose`.
   */


  const V3_IDS = Object.freeze({
    STATUS_ITEM: 'mcp-manager',
    SECTION_ACTION: 'mcp-manager',
    SECTION_TARGET: 'customizations.mcp-servers.header',
    SETTINGS_PAGE: 'mcp-manager',
    CMD_OPEN_MANAGER: 'open-mcp-manager',
    CMD_OPEN_PANEL: 'open-mcp-panel',
    CMD_OPEN_SETTINGS: 'open-mcp-settings',
  });

  const SHELL_I18N = Object.freeze({
    en: Object.freeze({
      title: 'MCP Manager',
      panelTitle: 'MCP Manager · Quick Overview',
      statusLabel: 'MCP',
      statusTooltip: (mode, count) =>
        mode === 'host-bridge'
          ? `MCP Manager (Host Bridge · ${count} servers)`
          : mode === 'remote-bridge-disconnected'
            ? 'MCP Manager (Host Bridge Disconnected)'
            : `MCP Manager (Remote Draft · ${count} servers)`,
      cmdOpenManager: 'Open MCP Manager',
      cmdOpenPanel: 'Open MCP Quick Panel',
      cmdOpenSettings: 'Open MCP Manager Settings',
      modeHostBridge: 'Host Bridge Connected',
      modeRemoteBridgeDisconnected: 'Host Bridge Disconnected',
      modeRemoteDraft: 'Remote Draft (ctx.storage)',
      remoteBridgeDisconnectedNotice:
        'Connect your Desktop host in the bottom-right Addons → Host Bridge tab on Remote Web.',
      summaryHeading: 'Configured MCP Servers',
      summaryLine: (globalCount, enabledCount, pluginCount) =>
        `Global: ${globalCount} (${enabledCount} active) · Plugins: ${pluginCount}`,
      malformedAlert: 'Broken mcp_config.json detected. Open Full Editor -> Raw JSON to repair safely.',
      loadErrorAlert: 'Failed to load MCP configuration.',
      quickListTitle: 'Global Servers',
      noServersItem: 'No global MCP servers configured yet.',
      enableAction: 'Enable',
      disableAction: 'Disable',
      authRequiredLabel: 'Auth Required',
      authenticatedLabel: 'Authenticated',
      authenticateAction: 'Authenticate',
      refreshServerAction: 'Refresh',
      refreshingServerAction: 'Refreshing…',
      serverRefreshedToast: (name, toolCount) =>
        Number(toolCount) > 0
          ? `Refreshed "${name}" (${Number(toolCount)} tool${Number(toolCount) === 1 ? '' : 's'}).`
          : `Refreshed "${name}" metadata.`,
      serverRefreshedAuthRequiredToast: (name) => `Refreshed "${name}" status (authentication required).`,
      serverRefreshedErrorToast: (name) => `Refreshed "${name}", but the server reported an error.`,
      serverRefreshingLoadingToast: (name) => `Refreshing "${name}" metadata…`,
      serverRefreshStillLoadingToast: (name) => `"${name}" is still loading metadata. Click Refresh again shortly.`,
      serverRefreshFailedToast: (name) => `Failed to refresh "${name}" metadata.`,
      oauthBrowserOpenedToast: (name) => `Opened browser for "${name}" OAuth sign-in.`,
      oauthNeedsManualToast: (name) => `Complete "${name}" OAuth sign-in in the Full Editor.`,
      oauthStartFailedToast: (name) => `Failed to start OAuth sign-in for "${name}".`,
      languageLabel: 'Language',
      openEditorBtn: 'Open Full Editor',
      openEditorTooltip: 'Open the full MCP Manager editor to add, edit, import, or repair servers',
      openSettingsBtn: 'Settings Page',
      refreshBtn: 'Reload Config',
      refreshTooltip: 'Reload mcp_config.json and sync Antigravity MCP servers',
      reloadedToast: (count) => `Reloaded MCP config (${count} global server${count === 1 ? '' : 's'}).`,
      reloadedAndHostRefreshedToast: (count) =>
        `Reloaded MCP config (${count} global server${count === 1 ? '' : 's'}) and refreshed Antigravity MCP servers.`,
      reloadedHostRefreshFailedToast: (count) =>
        `Reloaded MCP config (${count} global server${count === 1 ? '' : 's'}), but host MCP refresh did not complete.`,
      toggledToast: (name, disabled) =>
        disabled ? `Disabled "${name}".` : `Enabled "${name}".`,
      toggledPendingHostRefreshToast: (name, disabled) =>
        disabled
          ? `Disabled "${name}" in mcp_config.json (native list syncs on next turn/restart without Extenra v3.3.11+).`
          : `Enabled "${name}" in mcp_config.json (native list syncs on next turn/restart without Extenra v3.3.11+).`,
      toggledHostRefreshFailedToast: (name, disabled) =>
        disabled
          ? `Disabled "${name}" in mcp_config.json, but host MCP refresh did not complete.`
          : `Enabled "${name}" in mcp_config.json, but host MCP refresh did not complete.`,
      conflictToast: 'Config changed externally (CAS conflict). Reloaded latest snapshot.',
      toggleFailedToast: 'Failed to toggle MCP server.',
      updateAvailableToast: (latest) => `Antigravity MCP Manager v${latest} update is available.`,
      updateToastAction: 'Open',
    }),
    ko: Object.freeze({
      title: 'MCP 매니저',
      panelTitle: 'MCP 매니저 · 빠른 요약',
      statusLabel: 'MCP',
      statusTooltip: (mode, count) =>
        mode === 'host-bridge'
          ? `MCP 매니저 (호스트 브리지 · 서버 ${count}개)`
          : mode === 'remote-bridge-disconnected'
            ? 'MCP 매니저 (호스트 브리지 미연결)'
            : `MCP 매니저 (원격 초안 · 서버 ${count}개)`,
      cmdOpenManager: 'MCP 매니저 열기',
      cmdOpenPanel: 'MCP 빠른 패널 열기',
      cmdOpenSettings: 'MCP 매니저 설정 열기',
      modeHostBridge: '호스트 브리지 연결됨',
      modeRemoteBridgeDisconnected: '호스트 브리지 미연결',
      modeRemoteDraft: '원격 초안 (ctx.storage)',
      remoteBridgeDisconnectedNotice:
        '원격 웹 우측 하단 Addons → Host Bridge 탭에서 데스크톱 호스트를 연결하세요.',
      summaryHeading: '등록된 MCP 서버',
      summaryLine: (globalCount, enabledCount, pluginCount) =>
        `전역: ${globalCount}개 (활성 ${enabledCount}개) · 플러그인: ${pluginCount}개`,
      malformedAlert: '손상된 mcp_config.json이 감지되었습니다. 전체 편집기의 원본 JSON 탭에서 안전하게 복구하세요.',
      loadErrorAlert: 'MCP 설정을 불러오지 못했습니다.',
      quickListTitle: '전역 서버 목록',
      noServersItem: '등록된 전역 MCP 서버가 없습니다.',
      enableAction: '활성화',
      disableAction: '비활성화',
      authRequiredLabel: '인증 필요',
      authenticatedLabel: '인증됨',
      authenticateAction: '인증하기',
      refreshServerAction: '갱신',
      refreshingServerAction: '갱신 중…',
      serverRefreshedToast: (name, toolCount) =>
        Number(toolCount) > 0
          ? `"${name}" 메타데이터를 갱신했습니다 (도구 ${Number(toolCount)}개).`
          : `"${name}" 메타데이터를 갱신했습니다.`,
      serverRefreshedAuthRequiredToast: (name) => `"${name}" 상태를 갱신했습니다 (인증 필요).`,
      serverRefreshedErrorToast: (name) => `"${name}" 갱신을 완료했으나 서버 오류가 보고되었습니다.`,
      serverRefreshingLoadingToast: (name) => `"${name}" 메타데이터를 새로 불러오는 중입니다…`,
      serverRefreshStillLoadingToast: (name) => `"${name}" 메타데이터를 계속 불러오는 중입니다. 잠시 후 다시 갱신해 주세요.`,
      serverRefreshFailedToast: (name) => `"${name}" 메타데이터 갱신에 실패했습니다.`,
      oauthBrowserOpenedToast: (name) => `"${name}" OAuth 인증 페이지를 브라우저에서 열었습니다.`,
      oauthNeedsManualToast: (name) => `전체 편집기에서 "${name}" OAuth 인증을 완료해 주세요.`,
      oauthStartFailedToast: (name) => `"${name}" OAuth 인증을 시작하지 못했습니다.`,
      languageLabel: '언어',
      openEditorBtn: '전체 편집기 열기',
      openEditorTooltip: '전체 MCP 매니저 편집기를 열어 서버 추가·편집·가져오기·복구를 수행합니다',
      openSettingsBtn: '설정 페이지',
      refreshBtn: '설정 다시 읽기',
      refreshTooltip: 'mcp_config.json을 다시 읽고 Antigravity MCP 서버 목록을 갱신합니다',
      reloadedToast: (count) => `설정을 다시 불러왔습니다 (전역 서버 ${count}개).`,
      reloadedAndHostRefreshedToast: (count) =>
        `설정을 다시 불러오고 Antigravity MCP 서버 목록을 갱신했습니다 (전역 서버 ${count}개).`,
      reloadedHostRefreshFailedToast: (count) =>
        `설정은 다시 불러왔으나(전역 서버 ${count}개) 호스트 MCP 목록 갱신이 완료되지 않았습니다.`,
      toggledToast: (name, disabled) =>
        disabled ? `"${name}" 서버를 비활성화했습니다.` : `"${name}" 서버를 활성화했습니다.`,
      toggledPendingHostRefreshToast: (name, disabled) =>
        disabled
          ? `"${name}" 서버를 비활성화했습니다 (Extenra v3.3.11+ 미적용 시 다음 대화/재시작 후 기본 목록 반영).`
          : `"${name}" 서버를 활성화했습니다 (Extenra v3.3.11+ 미적용 시 다음 대화/재시작 후 기본 목록 반영).`,
      toggledHostRefreshFailedToast: (name, disabled) =>
        disabled
          ? `"${name}" 서버를 비활성화했으나 호스트 MCP 자동 갱신이 완료되지 않았습니다.`
          : `"${name}" 서버를 활성화했으나 호스트 MCP 자동 갱신이 완료되지 않았습니다.`,
      conflictToast: '외부에서 설정이 변경되었습니다(CAS 충돌). 최신 상태를 다시 불러왔습니다.',
      toggleFailedToast: 'MCP 서버 상태 변경에 실패했습니다.',
      updateAvailableToast: (latest) => `Antigravity MCP 매니저 v${latest} 업데이트가 있습니다.`,
      updateToastAction: '열기',
    }),
  });

  /**
   * Builds the declarative Tier-2 Quick Panel UI tree and state for `ctx.ui.openPanel` / `handle.update`.
   *
   * @param {Record<string, unknown>} options
   * @returns {{ tree: Record<string, unknown>[], state: Record<string, unknown> }}
   */
  function buildQuickPanelSchema({
    snapshot,
    mode,
    surface,
    lang,
    errorMessage = '',
    remoteBridgeConnected = false,
    supportsOAuth = false,
    supportsServerRefresh = false,
    refreshBusyServer = null,
  }) {
    const dict = SHELL_I18N[lang === 'ko' ? 'ko' : 'en'];
    const globalServers = snapshot?.globalConfig?.servers || [];
    const enabledCount = globalServers.filter((s) => !s.disabled).length;
    const pluginCount = (snapshot?.pluginServers || []).length;
    const malformed = Boolean(snapshot?.globalConfig?.malformed);
    const showRemoteBridgeNotice =
      surface === 'remote-web' && (!remoteBridgeConnected || mode === 'remote-bridge-disconnected');
    const modeBadgeText =
      mode === 'host-bridge'
        ? dict.modeHostBridge
        : mode === 'remote-bridge-disconnected'
          ? dict.modeRemoteBridgeDisconnected
          : dict.modeRemoteDraft;
    const modeBadgeVariant =
      mode === 'host-bridge' ? 'success' : mode === 'remote-bridge-disconnected' ? 'warning' : 'default';

    const serverItems =
      globalServers.length > 0
        ? globalServers.map((s) => {
            const needsAuth = !s.disabled && !s.runtime?.hasAuthToken && Boolean(s.runtime?.needsAuth);
            const isAuthenticated = !s.disabled && Boolean(s.runtime?.hasAuthToken);
            const statusSuffix = s.disabled
              ? dict.disableAction
              : needsAuth
                ? dict.authRequiredLabel
                : isAuthenticated
                  ? dict.authenticatedLabel
                  : s.transport === 'stdio'
                    ? 'Stdio'
                    : 'HTTP';
            const transportLabel = s.transport === 'stdio' ? 'Stdio' : 'Streamable HTTP';
            const toolCount = Number(s.runtime?.toolCount || 0);
            const subtitle = toolCount > 0 ? `${transportLabel} · ${toolCount} tools` : transportLabel;
            const statusBadgeVariant = s.disabled
              ? 'default'
              : needsAuth
                ? 'warning'
                : isAuthenticated
                  ? 'success'
                  : 'default';
            const badges = [{ label: statusSuffix, variant: statusBadgeVariant }];
            const toggleAction = {
              actionId: 'toggle-server',
              label: s.disabled ? dict.enableAction : dict.disableAction,
              variant: s.disabled ? 'primary' : 'default',
              payload: { name: s.name, disabled: !s.disabled },
            };
            const refreshAction =
              !s.disabled && supportsServerRefresh
                ? {
                    actionId: 'refresh-server',
                    label: refreshBusyServer === s.name ? dict.refreshingServerAction : dict.refreshServerAction,
                    variant: 'default',
                    disabled: Boolean(refreshBusyServer),
                    payload: { name: s.name },
                  }
                : null;
            if (needsAuth && supportsOAuth) {
              return {
                id: `srv-${s.name}`,
                label: `${s.name} · ${statusSuffix}`,
                subtitle,
                badges,
                actions: [
                  {
                    actionId: 'start-oauth',
                    label: dict.authenticateAction,
                    variant: 'primary',
                    payload: { name: s.name },
                  },
                  ...(refreshAction ? [refreshAction] : []),
                  toggleAction,
                ],
                actionId: 'start-oauth',
                actionLabel: dict.authenticateAction,
                payload: { name: s.name },
              };
            }
            return {
              id: `srv-${s.name}`,
              label: `${s.name} · ${statusSuffix}`,
              subtitle,
              badges,
              actions: [...(refreshAction ? [refreshAction] : []), toggleAction],
              actionId: 'toggle-server',
              actionLabel: toggleAction.label,
              payload: toggleAction.payload,
            };
          })
        : [{ id: 'empty-global', label: dict.noServersItem }];

    const tree = {
      type: 'stack',
      id: 'mcp-quick-root',
      children: [
        {
          type: 'row',
          id: 'mcp-quick-badges',
          children: [
            {
              type: 'badge',
              id: 'mcp-mode-badge',
              text: modeBadgeText,
              variant: modeBadgeVariant,
            },
            {
              type: 'badge',
              id: 'mcp-surface-badge',
              text: surface,
            },
          ],
        },
        {
          type: 'alert',
          id: 'mcp-remote-bridge-notice',
          variant: 'info',
          text: dict.remoteBridgeDisconnectedNotice,
          visibleWhen: { field: 'showRemoteBridgeNotice', eq: true },
        },
        {
          type: 'alert',
          id: 'mcp-malformed-alert',
          variant: 'danger',
          text: dict.malformedAlert,
          visibleWhen: { field: 'malformed', eq: true },
        },
        {
          type: 'alert',
          id: 'mcp-error-alert',
          variant: 'warning',
          text: errorMessage || dict.loadErrorAlert,
          visibleWhen: { field: 'hasError', eq: true },
        },
        {
          type: 'section',
          id: 'mcp-summary-section',
          title: dict.summaryHeading,
          children: [
            {
              type: 'text',
              id: 'mcp-summary-text',
              text: dict.summaryLine(globalServers.length, enabledCount, pluginCount),
            },
            {
              type: 'list',
              id: 'mcp-server-list',
              items: serverItems,
            },
          ],
        },
        {
          type: 'divider',
          id: 'mcp-quick-divider',
        },
        {
          type: 'row',
          id: 'mcp-quick-actions',
          children: [
            {
              type: 'button',
              id: 'mcp-btn-open-editor',
              label: dict.openEditorBtn,
              tooltip: dict.openEditorTooltip,
              variant: 'primary',
              actionId: 'open-full-editor',
            },
            {
              type: 'button',
              id: 'mcp-btn-refresh',
              label: dict.refreshBtn,
              tooltip: dict.refreshTooltip,
              actionId: 'refresh',
            },
          ],
        },
      ],
    };

    const state = {
      lang: lang === 'ko' ? 'ko' : 'en',
      mode,
      surface,
      remoteBridgeConnected: Boolean(remoteBridgeConnected),
      showRemoteBridgeNotice,
      serverCount: globalServers.length,
      enabledCount,
      pluginCount,
      malformed,
      hasError: Boolean(errorMessage),
    };

    return { tree, state };
  }

  /**
   * Creates the 3-Tier API-First `AddonContextV3` shell coordinating Section Action, Settings Page,
   * Remote Web Status Item, Quick Panel, and Full Editor Modal lifecycles.
   *
   * @param {{ runtime: Record<string, unknown>, doc?: Document | null, win?: Window | null }} options
   * @returns {Readonly<{ start: () => void, dispose: () => void, openQuickPanel: () => void, openFullModal: () => void }>}
   */
  function createMcpV3Shell({
    runtime,
    doc = typeof document !== 'undefined' ? document : null,
    win = typeof window !== 'undefined' ? window : null,
    refreshPollIntervalMs = 1500,
    refreshPollMaxAttempts = 6,
  }) {
    const surface = runtime.getSurface();
    const service = runtime.createConfigService();

    let disposed = false;
    let latestSnapshot = null;
    let latestError = '';
    let remoteBridgeDisconnected = false;
    let snapshotRequestSeq = 0;
    let disconnectEpoch = 0;
    let refreshBusyServer = null;
    let statusItemHandle = null;
    let sectionActionHandle = null;
    let settingsPageHandle = null;
    let quickPanelHandle = null;
    let fullModalHandle = null;
    let settingsOverlayHandle = null;
    let fullModalPanel = null;
    let settingsCanvasPanel = null;
    const commandHandles = [];
    const disposableStore =
      typeof runtime.createDisposableStore === 'function' ? runtime.createDisposableStore() : null;
    const fallbackDisposables = [];

    function trackDisposable(entry) {
      if (!entry) return entry;
      if (disposableStore) return disposableStore.add(entry);
      fallbackDisposables.push(entry);
      return entry;
    }

    function isRemoteBridgeConnected() {
      return typeof runtime.hasRemoteHostBridge === 'function' ? runtime.hasRemoteHostBridge() : false;
    }

    function getMode() {
      if (remoteBridgeDisconnected && surface === 'remote-web') {
        return 'remote-bridge-disconnected';
      }
      return runtime.getConfigStoreMode();
    }

    function getLang() {
      return runtime.resolveEffectiveLang() === 'ko' ? 'ko' : 'en';
    }

    function dict() {
      return SHELL_I18N[getLang()];
    }

    function syncSectionAction() {
      if (!sectionActionHandle || disposed) return;
      const mode = getMode();
      const count = latestSnapshot?.globalConfig?.servers?.length ?? 0;
      const d = dict();
      try {
        sectionActionHandle.update({
          label: d.title,
          tooltip: d.statusTooltip(mode, count),
          badge: mode === 'remote-bridge-disconnected' ? '!' : null,
        });
      } catch {
        // Ignore updates during disposal
      }
    }

    function syncStatusItem() {
      syncSectionAction();
      if (!statusItemHandle || disposed) return;
      const mode = getMode();
      const count = latestSnapshot?.globalConfig?.servers?.length ?? 0;
      const d = dict();
      try {
        statusItemHandle.update({
          label: d.statusLabel,
          tooltip: d.statusTooltip(mode, count),
          badge: mode === 'remote-bridge-disconnected' ? '!' : latestSnapshot ? String(count) : null,
        });
      } catch {
        // Ignore updates during disposal
      }
    }

    function supportsOAuth() {
      return (
        getMode() === 'host-bridge' &&
        typeof service.supportsOAuth === 'function' &&
        service.supportsOAuth() &&
        typeof service.startServerOAuth === 'function'
      );
    }

    function supportsServerRefresh() {
      if (getMode() !== 'host-bridge') return false;
      if (typeof service.supportsServerRefresh === 'function') {
        return Boolean(service.supportsServerRefresh()) && typeof service.refreshHostMcpServer === 'function';
      }
      return (
        typeof service.supportsHostRefresh === 'function' &&
        service.supportsHostRefresh() &&
        typeof service.refreshHostMcpServers === 'function'
      );
    }

    const quickRefreshPoller = createVisibilityAwarePoller({
      runtime,
      intervalMs: refreshPollIntervalMs,
      maxAttempts: refreshPollMaxAttempts,
      isActive: () => !disposed && Boolean(quickPanelHandle) && !remoteBridgeDisconnected,
      onTick: async ({ target: serverName, isLastAttempt, isCurrent }) => {
        const epoch = disconnectEpoch;
        await refreshSnapshot();
        if (!isCurrent() || epoch !== disconnectEpoch || remoteBridgeDisconnected) return true;
        if (!latestError && latestSnapshot?.ok && !isQuickServerLoading(latestSnapshot, serverName)) {
          quickRefreshPoller.stop();
          emitQuickServerRefreshToast(serverName, latestSnapshot);
          return true;
        }
        if (isLastAttempt) {
          quickRefreshPoller.stop();
          runtime.showToast({ message: dict().serverRefreshStillLoadingToast(serverName), variant: 'info' });
          return true;
        }
        return false;
      },
    });

    function stopQuickRefreshPoll() {
      quickRefreshPoller.stop();
    }

    function isQuickServerLoading(snap, serverName) {
      if (snap?.runtimeLoading === true) return true;
      const entry = (snap?.globalConfig?.servers || []).find((srv) => srv.name === serverName);
      return entry?.runtime?.status === 'MCP_SERVER_STATUS_PENDING';
    }

    function emitQuickServerRefreshToast(name, snap) {
      const entry = (snap?.globalConfig?.servers || []).find((srv) => srv.name === name);
      const rt = entry?.runtime;
      if (rt && !rt.hasAuthToken && rt.needsAuth) {
        runtime.showToast({ message: dict().serverRefreshedAuthRequiredToast(name), variant: 'warning' });
        return;
      }
      if (rt?.status === 'MCP_SERVER_STATUS_ERROR') {
        runtime.showToast({ message: dict().serverRefreshedErrorToast(name), variant: 'warning' });
        return;
      }
      runtime.showToast({ message: dict().serverRefreshedToast(name, rt?.toolCount || 0), variant: 'success' });
    }

    function startQuickRefreshPoll(serverName) {
      quickRefreshPoller.start(serverName);
    }

    function syncQuickPanel() {
      if (!quickPanelHandle || disposed) return;
      const { tree, state } = buildQuickPanelSchema({
        snapshot: latestSnapshot,
        mode: getMode(),
        surface,
        lang: getLang(),
        errorMessage: latestError,
        remoteBridgeConnected: isRemoteBridgeConnected(),
        supportsOAuth: supportsOAuth(),
        supportsServerRefresh: supportsServerRefresh(),
        refreshBusyServer,
      });
      try {
        quickPanelHandle.update(tree, state);
      } catch {
        // Panel may already be closed
      }
    }

    function redactText(text) {
      return typeof runtime.redactText === 'function' ? runtime.redactText(text) : redactErrorMessage(text);
    }

    function syncAllUi() {
      if (disposed) return;
      const d = dict();
      syncStatusItem();
      syncQuickPanel();
      for (const entry of commandHandles) {
        if (entry?.handle && typeof entry.handle.update === 'function') {
          try {
            entry.handle.update({ label: d[entry.labelKey] });
          } catch {}
        }
      }
      if (quickPanelHandle && typeof quickPanelHandle.setTitle === 'function') {
        try {
          quickPanelHandle.setTitle(d.panelTitle);
        } catch {}
      }
      if (fullModalHandle && typeof fullModalHandle.setTitle === 'function') {
        try {
          fullModalHandle.setTitle(d.title);
        } catch {}
      }
      if (settingsOverlayHandle && typeof settingsOverlayHandle.setTitle === 'function') {
        try {
          settingsOverlayHandle.setTitle(d.title);
        } catch {}
      }
      if (fullModalPanel) fullModalPanel.syncLang();
      if (settingsCanvasPanel) settingsCanvasPanel.syncLang();
    }

    function propagateRemoteDisconnectedToPanels() {
      if (fullModalPanel && typeof fullModalPanel.notifyRemoteBridgeDisconnected === 'function') {
        fullModalPanel.notifyRemoteBridgeDisconnected();
      }
      if (settingsCanvasPanel && typeof settingsCanvasPanel.notifyRemoteBridgeDisconnected === 'function') {
        settingsCanvasPanel.notifyRemoteBridgeDisconnected();
      }
    }

    function applyShellRemoteDisconnected({ showToast = false, syncAll = false } = {}) {
      if (disposed) return;
      disconnectEpoch += 1;
      snapshotRequestSeq += 1;
      stopQuickRefreshPoll();
      refreshBusyServer = null;
      remoteBridgeDisconnected = true;
      latestSnapshot = null;
      latestError = '';
      propagateRemoteDisconnectedToPanels();
      if (showToast) {
        runtime.showToast({ message: dict().remoteBridgeDisconnectedNotice, variant: 'warning' });
      }
      if (syncAll) {
        syncAllUi();
      } else {
        syncStatusItem();
        syncQuickPanel();
      }
    }

    async function refreshSnapshot() {
      if (disposed) return null;
      if (runtime.getConfigStoreMode() === 'remote-bridge-disconnected') {
        applyShellRemoteDisconnected();
        return null;
      }
      const seq = ++snapshotRequestSeq;
      const epoch = disconnectEpoch;
      try {
        const snap = await service.getSnapshot({ includeRawText: false });
        if (disposed || seq !== snapshotRequestSeq || epoch !== disconnectEpoch) return null;
        if (snap && snap.ok) {
          remoteBridgeDisconnected = false;
          latestSnapshot = snap;
          latestError = '';
        } else {
          const joinedErr = (Array.isArray(snap?.errors) && snap.errors.length ? snap.errors.join(' ') : '') || dict().loadErrorAlert;
          if (isRemoteBridgeDisconnectedReason(snap?.code || joinedErr)) {
            applyShellRemoteDisconnected();
            return null;
          }
          latestError = joinedErr;
        }
      } catch (err) {
        if (disposed || seq !== snapshotRequestSeq || epoch !== disconnectEpoch) return null;
        if (isRemoteBridgeDisconnectedReason(err)) {
          applyShellRemoteDisconnected();
          return null;
        }
        latestError = redactText(err?.message || '') || dict().loadErrorAlert;
      }
      syncStatusItem();
      syncQuickPanel();
      return latestSnapshot;
    }

    function emitQuickToggleToast(name, disabled, res) {
      if (getMode() !== 'host-bridge' || res?.hostRefreshed === true) {
        runtime.showToast({ message: dict().toggledToast(name, disabled), variant: 'success' });
        return;
      }
      if (res?.hostRefreshed === false) {
        runtime.showToast({ message: dict().toggledHostRefreshFailedToast(name, disabled), variant: 'warning' });
        return;
      }
      runtime.showToast({ message: dict().toggledPendingHostRefreshToast(name, disabled), variant: 'info' });
    }

    async function handleQuickRefresh() {
      const epoch = disconnectEpoch;
      await refreshSnapshot();
      if (disposed || epoch !== disconnectEpoch || latestError || remoteBridgeDisconnected || !latestSnapshot?.ok) return;
      const count = Array.isArray(latestSnapshot.globalConfig?.servers) ? latestSnapshot.globalConfig.servers.length : 0;
      const canRefreshHost =
        getMode() === 'host-bridge' &&
        typeof service.supportsHostRefresh === 'function' &&
        service.supportsHostRefresh() &&
        typeof service.refreshHostMcpServers === 'function';
      if (!canRefreshHost) {
        runtime.showToast({ message: dict().reloadedToast(count), variant: 'success' });
        return;
      }
      try {
        const hr = await service.refreshHostMcpServers();
        if (disposed || epoch !== disconnectEpoch) return;
        if (
          isRemoteBridgeDisconnectedReason(
            hr?.code || hr?.hostRefreshReason || (hr?.errors || []).join(' ')
          )
        ) {
          markQuickRemoteDisconnected();
          return;
        }
        if (hr?.ok && hr?.hostRefreshed === true) {
          await refreshSnapshot();
          if (disposed || epoch !== disconnectEpoch || latestError || remoteBridgeDisconnected || !latestSnapshot?.ok) return;
          const freshCount = Array.isArray(latestSnapshot.globalConfig?.servers)
            ? latestSnapshot.globalConfig.servers.length
            : count;
          runtime.showToast({ message: dict().reloadedAndHostRefreshedToast(freshCount), variant: 'success' });
          return;
        }
        if (hr?.supported === false) {
          runtime.showToast({ message: dict().reloadedToast(count), variant: 'success' });
          return;
        }
        runtime.showToast({ message: dict().reloadedHostRefreshFailedToast(count), variant: 'warning' });
      } catch (err) {
        if (disposed || epoch !== disconnectEpoch) return;
        if (isRemoteBridgeDisconnectedReason(err)) {
          markQuickRemoteDisconnected();
          return;
        }
        runtime.showToast({ message: dict().reloadedHostRefreshFailedToast(count), variant: 'warning' });
      }
    }

    function markQuickRemoteDisconnected({ showToast = true } = {}) {
      applyShellRemoteDisconnected({ showToast, syncAll: true });
    }

    async function handleQuickRefreshServer(payload) {
      if (!payload || !payload.name || disposed || refreshBusyServer || !supportsServerRefresh()) return;
      const name = String(payload.name);
      const epoch = disconnectEpoch;
      stopQuickRefreshPoll();
      refreshBusyServer = name;
      syncQuickPanel();
      try {
        const hr =
          typeof service.refreshHostMcpServer === 'function'
            ? await service.refreshHostMcpServer({ serverName: name })
            : await service.refreshHostMcpServers();
        if (disposed || epoch !== disconnectEpoch) return;
        if (
          isRemoteBridgeDisconnectedReason(
            hr?.code || hr?.hostRefreshReason || (hr?.errors || []).join(' ')
          )
        ) {
          markQuickRemoteDisconnected();
          return;
        }
        if (!hr?.ok || hr?.hostRefreshed !== true) {
          runtime.showToast({ message: dict().serverRefreshFailedToast(name), variant: 'warning' });
          return;
        }
        await refreshSnapshot();
        if (disposed || epoch !== disconnectEpoch || latestError || remoteBridgeDisconnected || !latestSnapshot?.ok) return;
        if (fullModalPanel) void fullModalPanel.refresh();
        if (settingsCanvasPanel) void settingsCanvasPanel.refresh();
        if (isQuickServerLoading(latestSnapshot, name) && refreshPollMaxAttempts > 0) {
          runtime.showToast({ message: dict().serverRefreshingLoadingToast(name), variant: 'info' });
          startQuickRefreshPoll(name);
          return;
        }
        emitQuickServerRefreshToast(name, latestSnapshot);
      } catch (err) {
        if (disposed || epoch !== disconnectEpoch) return;
        if (isRemoteBridgeDisconnectedReason(err)) {
          markQuickRemoteDisconnected();
        } else {
          runtime.showToast({ message: dict().serverRefreshFailedToast(name), variant: 'warning' });
        }
      } finally {
        if (epoch === disconnectEpoch) {
          refreshBusyServer = null;
          if (!disposed) syncQuickPanel();
        }
      }
    }

    async function handleQuickStartOAuth(payload) {
      if (!payload || !payload.name || disposed || !supportsOAuth()) return;
      const name = String(payload.name);
      const epoch = disconnectEpoch;
      try {
        const res = await service.startServerOAuth({
          serverName: name,
          openBrowser: surface !== 'remote-web',
        });
        if (disposed || epoch !== disconnectEpoch) return;
        if (isRemoteBridgeDisconnectedReason(res?.code || (res?.errors || []).join(' '))) {
          markQuickRemoteDisconnected();
          return;
        }
        if (!res?.ok) {
          runtime.showToast({ message: dict().oauthStartFailedToast(name), variant: 'error' });
          return;
        }
        if (res.opened && res.mode !== 'PLUGIN_AUTH_SIGN_IN_MODE_PASTE') {
          runtime.showToast({ message: dict().oauthBrowserOpenedToast(name), variant: 'info' });
          return;
        }
        runtime.showToast({ message: dict().oauthNeedsManualToast(name), variant: 'info' });
        if (quickPanelHandle) {
          try {
            quickPanelHandle.close();
          } catch {}
        }
        openFullModal();
      } catch (err) {
        if (disposed || epoch !== disconnectEpoch) return;
        if (isRemoteBridgeDisconnectedReason(err)) {
          markQuickRemoteDisconnected();
        } else {
          runtime.showToast({ message: dict().oauthStartFailedToast(name), variant: 'error' });
        }
      }
    }

    async function handleQuickToggle(payload) {
      if (!payload || !payload.name || disposed) return;
      const epoch = disconnectEpoch;
      if (!latestSnapshot) {
        await refreshSnapshot();
        if (!latestSnapshot || disposed || epoch !== disconnectEpoch) return;
      }
      try {
        const res = await service.toggleServerDisabled({
          name: payload.name,
          disabled: Boolean(payload.disabled),
          expectedSha256: latestSnapshot.globalConfig.sha256,
        });
        if (disposed || epoch !== disconnectEpoch) return;
        if (res.code === 'CONFLICT') {
          runtime.showToast({ message: dict().conflictToast, variant: 'warning' });
          await refreshSnapshot();
          return;
        }
        if (isRemoteBridgeDisconnectedReason(res.code || (res.errors || []).join(' '))) {
          markQuickRemoteDisconnected();
          return;
        }
        if (!res.ok) {
          runtime.showToast({ message: (res.errors || [dict().toggleFailedToast]).join(' '), variant: 'error' });
          return;
        }
        emitQuickToggleToast(payload.name, Boolean(payload.disabled), res);
        await refreshSnapshot();
        if (disposed || epoch !== disconnectEpoch) return;
        if (fullModalPanel) void fullModalPanel.refresh();
        if (settingsCanvasPanel) void settingsCanvasPanel.refresh();
      } catch (err) {
        if (!disposed && epoch === disconnectEpoch) {
          if (isRemoteBridgeDisconnectedReason(err)) {
            markQuickRemoteDisconnected();
          } else {
            runtime.showToast({ message: redactText(err?.message || '') || dict().toggleFailedToast, variant: 'error' });
          }
        }
      }
    }

    function mountNativePanelInCanvas(canvasRoot, overlayHandle, panelSurface) {
      if (!canvasRoot || disposed) return null;
      const styleEl = runtime.createStyleElementSafe(buildNativePanelCss());
      if (styleEl && typeof canvasRoot.appendChild === 'function') {
        canvasRoot.appendChild(styleEl);
      }
      const panel = createNativeMcpPanel({
        runtime,
        service,
        mode: null,
        surface: panelSurface,
        inline: (overlayHandle?.surfaceMode || overlayHandle?.kind) === 'inline-settings',
        showLangSwitch: false,
        doc,
        win,
        onLangChange: () => syncAllUi(),
        onSnapshotChange: (snap) => {
          remoteBridgeDisconnected = false;
          latestSnapshot = snap;
          latestError = '';
          syncStatusItem();
          syncQuickPanel();
        },
        onRemoteBridgeDisconnect: () => markQuickRemoteDisconnected({ showToast: false }),
      });
      canvasRoot.appendChild(panel.element);
      let removeEscape = null;
      if (typeof overlayHandle?.pushEscapeHandler === 'function' && typeof panel.handleEscape === 'function') {
        removeEscape = overlayHandle.pushEscapeHandler(() => panel.handleEscape());
      }
      return Object.freeze({
        element: panel.element,
        syncLang: panel.syncLang,
        refresh: panel.refresh,
        handleEscape: panel.handleEscape,
        notifyRemoteBridgeDisconnected: panel.notifyRemoteBridgeDisconnected,
        dispose: () => {
          if (typeof removeEscape === 'function') {
            try {
              removeEscape();
            } catch {}
            removeEscape = null;
          }
          panel.dispose();
        },
      });
    }

    function openFullModal() {
      if (disposed) return null;
      if (fullModalHandle) {
        try {
          fullModalHandle.close();
        } catch {}
        fullModalHandle = null;
      }
      if (fullModalPanel) {
        fullModalPanel.dispose();
        fullModalPanel = null;
      }

      const handle = runtime.openModal({
        title: dict().title,
        getTitle: () => dict().title,
        showLocaleSwitch: true,
        placement: {
          zone: 'surface-center',
          surface: 'auto',
          width: 820,
          maxHeight: 720,
        },
        onClose: () => {
          if (fullModalPanel) {
            fullModalPanel.dispose();
            fullModalPanel = null;
          }
          fullModalHandle = null;
        },
      });
      fullModalHandle = handle;
      if (handle && handle.bodyEl) {
        fullModalPanel = mountNativePanelInCanvas(handle.bodyEl, handle, 'customizations');
      }
      return handle;
    }

    function openQuickPanel(anchorEl = null) {
      if (disposed) return null;
      if (quickPanelHandle) {
        try {
          quickPanelHandle.close();
        } catch {}
        quickPanelHandle = null;
      }

      const { tree, state } = buildQuickPanelSchema({
        snapshot: latestSnapshot,
        mode: getMode(),
        surface,
        lang: getLang(),
        errorMessage: latestError,
        remoteBridgeConnected: isRemoteBridgeConnected(),
        supportsOAuth: supportsOAuth(),
        supportsServerRefresh: supportsServerRefresh(),
        refreshBusyServer,
      });

      const placement = {
        zone: 'drawer',
        side: 'right',
        width: 420,
        ...(anchorEl ? { anchorEl } : {}),
      };

      const handle = runtime.openPanel({
        title: dict().panelTitle,
        getTitle: () => dict().panelTitle,
        showLocaleSwitch: true,
        placement,
        tree,
        state,
        onChange: (ev) => {
          if (ev && ev.field === 'lang' && (ev.value === 'en' || ev.value === 'ko')) {
            runtime.writeSavedLang(ev.value);
            syncAllUi();
          }
        },
        onAction: (ev) => {
          if (!ev) return;
          if (ev.actionId === 'open-full-editor') {
            if (quickPanelHandle) {
              try {
                quickPanelHandle.close();
              } catch {}
            }
            openFullModal();
          } else if (ev.actionId === 'refresh') {
            void handleQuickRefresh().catch(() => {});
          } else if (ev.actionId === 'toggle-server') {
            void handleQuickToggle(ev.payload);
          } else if (ev.actionId === 'start-oauth') {
            void handleQuickStartOAuth(ev.payload);
          } else if (ev.actionId === 'refresh-server') {
            void handleQuickRefreshServer(ev.payload);
          }
        },
        onClose: () => {
          stopQuickRefreshPoll();
          quickPanelHandle = null;
        },
      });
      quickPanelHandle = handle;
      void refreshSnapshot();
      return handle;
    }

    function openSettingsPage() {
      if (disposed || !settingsPageHandle) return null;
      return settingsPageHandle.open();
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      stopQuickRefreshPoll();
      refreshBusyServer = null;
      if (disposableStore) {
        try {
          disposableStore.dispose();
        } catch {}
      }
      for (let i = fallbackDisposables.length - 1; i >= 0; i -= 1) {
        const entry = fallbackDisposables[i];
        try {
          if (typeof entry === 'function') entry();
          else if (typeof entry?.dispose === 'function') entry.dispose();
          else if (typeof entry?.unregister === 'function') entry.unregister();
        } catch {}
      }
      fallbackDisposables.length = 0;
      commandHandles.length = 0;
      if (quickPanelHandle) {
        try {
          quickPanelHandle.close();
        } catch {}
        quickPanelHandle = null;
      }
      if (fullModalHandle) {
        try {
          fullModalHandle.close();
        } catch {}
        fullModalHandle = null;
      }
      if (fullModalPanel) {
        fullModalPanel.dispose();
        fullModalPanel = null;
      }
      if (settingsCanvasPanel) {
        settingsCanvasPanel.dispose();
        settingsCanvasPanel = null;
      }
      settingsOverlayHandle = null;
      statusItemHandle = null;
      sectionActionHandle = null;
      settingsPageHandle = null;
    }

    function start() {
      if (disposed) return;
      const d = dict();

      // Host v3.0.3 contract:
      // - Desktop renders inline inside Settings via registerSettingsPage() only (no status item).
      // - Remote Web registers registerStatusItem() for the bottom-right entry point.
      if (surface === 'remote-web') {
        statusItemHandle = trackDisposable(
          runtime.registerStatusItem({
            id: V3_IDS.STATUS_ITEM,
            label: d.statusLabel,
            getLabel: () => dict().statusLabel,
            surfaces: ['remote-web'],
            tooltip: d.statusTooltip(getMode(), 0),
            align: 'right',
            priority: 60,
            onClick: (ev) => {
              openQuickPanel(ev?.anchorEl || null);
            },
          })
        );
      }

      // Extenra v3.3.1+ Tier-1 Declarative Section Action:
      // Mounts a host-styled action button on the Customizations -> MCP Servers section header
      // (Desktop & Remote Web) with zero plugin-side DOM scraping.
      const canMountSectionAction =
        typeof runtime.registerSectionAction === 'function' &&
        (typeof runtime.hasSectionTarget === 'function' ? runtime.hasSectionTarget(V3_IDS.SECTION_TARGET) : true);
      if (canMountSectionAction) {
        sectionActionHandle = trackDisposable(
          runtime.registerSectionAction({
            id: V3_IDS.SECTION_ACTION,
            target: V3_IDS.SECTION_TARGET,
            label: d.title,
            getLabel: () => dict().title,
            surfaces: ['desktop', 'remote-web'],
            tooltip: d.statusTooltip(getMode(), 0),
            order: 60,
            onClick: () => {
              openFullModal();
            },
          })
        );
      }

      settingsPageHandle = trackDisposable(
        runtime.registerSettingsPage({
          id: V3_IDS.SETTINGS_PAGE,
          title: d.title,
          getTitle: () => dict().title,
          showLocaleSwitch: true,
          order: 60,
          width: 820,
          render: (canvasRoot, handle) => {
            if (settingsCanvasPanel) {
              settingsCanvasPanel.dispose();
              settingsCanvasPanel = null;
            }
            settingsOverlayHandle = handle || null;
            settingsCanvasPanel = mountNativePanelInCanvas(canvasRoot, handle, 'settings');
          },
          onClose: () => {
            settingsOverlayHandle = null;
            if (settingsCanvasPanel) {
              settingsCanvasPanel.dispose();
              settingsCanvasPanel = null;
            }
          },
        })
      );

      const registeredCommands = [
        {
          labelKey: 'cmdOpenManager',
          handle: trackDisposable(
            runtime.registerCommand(V3_IDS.CMD_OPEN_MANAGER, {
              label: d.cmdOpenManager,
              getLabel: () => dict().cmdOpenManager,
              shortcut: 'Alt+Shift+M',
              run: () => openFullModal(),
            })
          ),
        },
        {
          labelKey: 'cmdOpenPanel',
          handle: trackDisposable(
            runtime.registerCommand(V3_IDS.CMD_OPEN_PANEL, {
              label: d.cmdOpenPanel,
              getLabel: () => dict().cmdOpenPanel,
              run: () => openQuickPanel(),
            })
          ),
        },
        {
          labelKey: 'cmdOpenSettings',
          handle: trackDisposable(
            runtime.registerCommand(V3_IDS.CMD_OPEN_SETTINGS, {
              label: d.cmdOpenSettings,
              getLabel: () => dict().cmdOpenSettings,
              run: () => openSettingsPage(),
            })
          ),
        },
      ];
      commandHandles.push(...registeredCommands);

      trackDisposable(
        runtime.onStorageChange((ev) => {
          if (!ev || disposed) return;
          if (ev.key === LANG_STORAGE_KEY) {
            syncAllUi();
          } else if (ev.key === STORAGE_DRAFT_KEY) {
            void refreshSnapshot();
          }
        })
      );
      trackDisposable(
        runtime.onThemeChange(() => {
          syncQuickPanel();
        })
      );
      if (typeof runtime.onLocaleChange === 'function') {
        trackDisposable(
          runtime.onLocaleChange(() => {
            if (!disposed) syncAllUi();
          })
        );
      }
      if (typeof runtime.onRemoteBridgeChange === 'function') {
        trackDisposable(
          runtime.onRemoteBridgeChange(() => {
            if (disposed) return;
            if (runtime.getConfigStoreMode() === 'remote-bridge-disconnected') {
              applyShellRemoteDisconnected({ showToast: false, syncAll: true });
              return;
            }
            remoteBridgeDisconnected = false;
            latestError = '';
            void refreshSnapshot();
            if (fullModalPanel) void fullModalPanel.refresh();
            if (settingsCanvasPanel) void settingsCanvasPanel.refresh();
            syncAllUi();
          })
        );
      }
      if (typeof runtime.onVisibilityChange === 'function') {
        trackDisposable(
          runtime.onVisibilityChange((ev) => {
            if (disposed) return;
            quickRefreshPoller.onVisibility(ev?.visible);
          })
        );
      }
      if (typeof runtime.onUpdateStatusChange === 'function') {
        let notifiedVersion = null;
        trackDisposable(
          runtime.onUpdateStatusChange((status) => {
            if (disposed || !status?.supported || !status?.updateAvailable || !status?.latestVersion) return;
            if (notifiedVersion === status.latestVersion) return;
            notifiedVersion = status.latestVersion;
            const currentDict = dict();
            runtime.showToast({
              message: currentDict.updateAvailableToast(status.latestVersion),
              variant: 'info',
              action: {
                label: currentDict.updateToastAction,
                onClick: () => openFullModal(),
              },
            });
          })
        );
      }

      if (runtime.signal && typeof runtime.signal.addEventListener === 'function') {
        const onAbort = () => dispose();
        if (typeof runtime.addManagedListener === 'function') {
          trackDisposable(runtime.addManagedListener(runtime.signal, 'abort', onAbort, { once: true }));
        } else {
          runtime.signal.addEventListener('abort', onAbort, { once: true });
          trackDisposable(() => {
            try {
              runtime.signal.removeEventListener('abort', onAbort);
            } catch {}
          });
        }
      }
      runtime.onDispose(() => dispose());

      void runtime.loadSavedLang().then(() => {
        if (!disposed) syncAllUi();
      });
      void refreshSnapshot();
    }

    return Object.freeze({
      start,
      openQuickPanel,
      openFullModal,
      openSettingsPage,
      refreshSnapshot,
      getQuickPanelHandle: () => quickPanelHandle,
      getFullModalHandle: () => fullModalHandle,
      dispose,
    });
  }

  // --- composition root (AddonContextV3 API-First) ---
  const doc = typeof document !== "undefined" ? document : null;
  const win = typeof window !== "undefined" ? window : null;
  const runtime = createHostRuntime({ ctx: addonHost, doc });
  const shell = createMcpV3Shell({ runtime, doc, win });
  const startShell = () => {
    if (!addonHost.lifecycle?.signal?.aborted) {
      shell.start();
    }
  };
  if (doc && doc.readyState === "loading" && typeof addonHost.lifecycle?.whenDomReady === "function") {
    void addonHost.lifecycle.whenDomReady().then(startShell);
  } else {
    startShell();
  }
})(typeof addonHost !== "undefined" ? addonHost : undefined);
