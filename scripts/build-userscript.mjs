#!/usr/bin/env node
/**
 * Zero-Dependency Modular Public HTTPS Userscript Builder (`scripts/build-userscript.mjs`).
 *
 * Emits Extenra (`extenra` v6.1.0+)-compatible modular `AddonManifest.v4` `@require` Userscript artifacts:
 * - `antigravity-mcp-manager.user.js`
 * - `antigravity-mcp-manager.meta.js`
 * - `build-manifest.json`
 *
 * Guarantees:
 * - Zero external npm dependencies (Node 24+ built-ins only) so 3-OS CI passes standalone.
 * - Matches Extenra `extenra --build-addon-userscript` (`addon-host` alias) `AddonManifest.v4` contract:
 *   `schemaVersion: 4`, `apiVersion: 3`, `sourceSchemaVersion: 4`, Remote-Web-sanitized `permissions`
 *   stripping desktop-only `configBridge`/`localLoopback`, fail-closed `trustLevel: "restricted"`,
 *   `rendererBundleSha256`, `entryKey`, `registerModules(__defineJs, __defineJson)` with full GM_*
 *   lexical shadowing, `@namespace https://github.com/jaeseongs95/extenra`,
 *   pinned `@require https://github.com/jaeseongs95/extenra/releases/download/v6.1.0/antigravity-remote-host.lib.js#sha256=<64hex>`,
 *   `@inject-into content`, and `GM_*` grants.
 * - Windows FS safety: validates all input and output paths with ancestor/leaf `lstatSync`
 *   (no `existsSync` precheck), blocking symlinks/NTFS junctions, UNC shares, NTFS ADS (`:`),
 *   and Windows reserved DOS device names.
 * - `--check` verifies syntax (`node --check`), zero unsafe DOM/eval sinks, modular renderer bundle parity,
 *   and byte-exact determinism across two independent temp builds.
 */

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkRendererBundle,
  checkWrappedFunctionSyntaxWithNode,
  computeRendererBundleSha256,
  walkConfinedBundleDir,
} from './build-renderer.mjs';
import { createImmutableStringSet } from '../src/core/model.mjs';
import {
  CONTROL_CHAR_RE,
  assertSafeLocalDirPath,
  assertSafeLocalFilePath,
  assertSafeOutputTarget,
  assertSafePluginId,
  assertSafeVersion,
  isUnsafeWindowsSegment,
  lstatSafeNoFollow,
  prepareSafeOutputDir,
  readRegularFileNoFollow,
  resolveSafeLocalDir,
} from './fs-safety.mjs';
import { assertSupportedNodeVersion } from '../src/adapters/node-version-guard.mjs';
import { isUnsafeLocalPath } from '../src/adapters/antigravity/paths.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DEFAULT_OUT_DIR = path.join(ROOT_DIR, 'dist', 'userscript');
export const DEFAULT_NAMESPACE = 'https://github.com/jaeseongs95/extenra';
export const DEFAULT_HOST_LIB_SHA256 =
  '5ae561fcc73a8e09ac5b8e0307d59f648c54e0865bd7c4740b04bd549d3d7a44';
export const DEFAULT_HOST_LIB_BASE_URL =
  'https://github.com/jaeseongs95/extenra/releases/download/v6.1.0/antigravity-remote-host.lib.js';
export const DEFAULT_HOST_LIB_URL = `${DEFAULT_HOST_LIB_BASE_URL}#sha256=${DEFAULT_HOST_LIB_SHA256}`;
export const DEFAULT_UPDATE_BASE_URL =
  'https://github.com/jaeseongs95/antigravity-mcp-manager/releases/latest/download';
export const REMOTE_WEB_PROFILE = Object.freeze({
  id: 'antigravity-remote-web',
  displayName: 'Antigravity Remote Web',
  allowedOrigins: Object.freeze([
    'https://antigravity.google.com',
    'https://antigravity.static.usercontent.goog',
  ]),
});
export const USERSCRIPT_GRANTS = Object.freeze(['GM_getValue', 'GM_setValue', 'GM_deleteValue']);

export const REMOTE_WRAPPER_PARAMS = Object.freeze([
  'module',
  'exports',
  'require',
  'GM',
  'GM_xmlhttpRequest',
  'GM_getValue',
  'GM_setValue',
  'GM_deleteValue',
  'GM_listValues',
  'GM_addStyle',
  'GM_info',
  'GM_openInTab',
  'GM_registerMenuCommand',
  'GM_notification',
  'GM_download',
  'GM_cookie',
  'unsafeWindow',
  '__addonHostRemoteRuntime',
]);

const SRI_SHA256_HASH_RE = /^#sha256=([a-f0-9]{64})$/i;
const HEX_SHA256_RE = /^[a-f0-9]{64}$/i;
const LINE_SEP_RE = /[\r\n\u2028\u2029]/;
const META_CLOSE_MARKER_RE = /==\/?UserScript==/i;
const SHEBANG_PREFIX_RE = /^#![^\r\n\u2028\u2029]*(?:\r\n|[\r\n\u2028\u2029])?/;
const FORBIDDEN_RAW_SOURCE_RE = /[\u2028\u2029]|<\/script|<!--|-->/i;
const SAFE_MODULE_KEY_RE = /^(?!\/)(?![A-Za-z]:)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\0\r\n\\]{1,512}$/;
const DANGEROUS_JSON_KEYS = createImmutableStringSet(['__proto__', 'constructor', 'prototype']);
const MAX_BUNDLE_FILES = 256;
const MAX_SINGLE_FILE_BYTES = 2 * 1024 * 1024;
const MAX_BUNDLE_TOTAL_BYTES = 8 * 1024 * 1024;
const MAX_JSON_MODULE_DEPTH = 64;

const FORBIDDEN_MEMBER_PROPS = createImmutableStringSet([
  'innerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'setHTMLUnsafe',
  'srcdoc',
  'eval',
  'Function',
  'AsyncFunction',
  'GeneratorFunction',
  'AsyncGeneratorFunction',
  'compileFunction',
  'Script',
  'runInNewContext',
  'runInThisContext',
  'runInContext',
  'createContext',
  'write',
  'writeln',
  'createContextualFragment',
  'parseFromString',
]);

const FORBIDDEN_DANGEROUS_MEMBER_PROPS = createImmutableStringSet([
  'innerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'setHTMLUnsafe',
  'srcdoc',
  'eval',
  'Function',
  'AsyncFunction',
  'GeneratorFunction',
  'AsyncGeneratorFunction',
  'compileFunction',
  'runInNewContext',
  'runInThisContext',
  'runInContext',
  'createContext',
  'createContextualFragment',
  'parseFromString',
]);

const FORBIDDEN_GLOBAL_IDENTS = createImmutableStringSet([
  'eval',
  'Function',
  'AsyncFunction',
  'GeneratorFunction',
  'AsyncGeneratorFunction',
]);

const GLOBAL_HOST_IDENTS = createImmutableStringSet([
  'globalThis',
  'window',
  'self',
  'global',
  'frames',
]);

const REGEX_PRECEDING_KEYWORDS = createImmutableStringSet([
  'return',
  'throw',
  'case',
  'typeof',
  'void',
  'delete',
  'in',
  'of',
  'new',
  'yield',
  'await',
  'else',
  'do',
  'instanceof',
]);

function isIdentStartChar(ch) {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 36
  );
}

function isIdentPartChar(ch) {
  const code = ch.charCodeAt(0);
  return isIdentStartChar(ch) || (code >= 48 && code <= 57);
}

function readJsStringToken(source, startIdx, quote) {
  let i = startIdx + 1;
  let value = '';
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\' && i + 1 < source.length) {
      const next = source[i + 1];
      if (next === 'n') value += '\n';
      else if (next === 'r') value += '\r';
      else if (next === 't') value += '\t';
      else value += next;
      i += 2;
      continue;
    }
    if (ch === quote) {
      return { token: { type: quote === '`' ? 'template' : 'string', value }, nextIdx: i + 1 };
    }
    value += ch;
    i += 1;
  }
  return { token: { type: quote === '`' ? 'template' : 'string', value }, nextIdx: i };
}

function tokenizeJsForSafety(source) {
  const tokens = [];
  let i = 0;
  let canStartRegex = true;

  while (i < source.length) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
      i += 1;
      continue;
    }
    // Line comment
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    // Block comment
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i + 1 < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    // String or template literal
    if (ch === "'" || ch === '"' || ch === '`') {
      const res = readJsStringToken(source, i, ch);
      tokens.push(res.token);
      i = res.nextIdx;
      canStartRegex = false;
      continue;
    }
    // Regex literal
    if (ch === '/' && canStartRegex) {
      let j = i + 1;
      let inClass = false;
      while (j < source.length) {
        const rc = source[j];
        if (rc === '\\' && j + 1 < source.length) {
          j += 2;
          continue;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        else if (rc === '/' && !inClass) {
          j += 1;
          while (j < source.length && /[a-zA-Z]/.test(source[j])) j += 1;
          break;
        }
        j += 1;
      }
      tokens.push({ type: 'regex', value: source.slice(i, j) });
      i = j;
      canStartRegex = false;
      continue;
    }
    // Identifier / keyword
    if (isIdentStartChar(ch)) {
      let j = i + 1;
      while (j < source.length && isIdentPartChar(source[j])) j += 1;
      const value = source.slice(i, j);
      tokens.push({ type: 'ident', value });
      canStartRegex = REGEX_PRECEDING_KEYWORDS.has(value);
      i = j;
      continue;
    }
    // Number
    if (ch >= '0' && ch <= '9') {
      let j = i + 1;
      while (j < source.length && /[0-9a-zA-Z_.]/.test(source[j])) j += 1;
      tokens.push({ type: 'number', value: source.slice(i, j) });
      canStartRegex = false;
      i = j;
      continue;
    }
    tokens.push({ type: 'punct', value: ch });
    canStartRegex = !')]}'.includes(ch);
    i += 1;
  }
  return tokens;
}

function evalConstStringExpr(tokens, startIdx, endIdx) {
  if (startIdx >= endIdx) return null;
  let combined = '';
  let expectStr = true;
  for (let i = startIdx; i < endIdx; i += 1) {
    const tok = tokens[i];
    if (expectStr) {
      if (tok.type === 'string' || (tok.type === 'template' && !tok.value.includes('${'))) {
        combined += tok.value;
        expectStr = false;
      } else {
        return null;
      }
    } else if (tok.type === 'punct' && tok.value === '+') {
      expectStr = true;
    } else {
      return null;
    }
  }
  return expectStr ? null : combined;
}

function readBracketMemberName(tokens, openBracketIdx) {
  let depth = 1;
  let j = openBracketIdx + 1;
  while (j < tokens.length && depth > 0) {
    if (tokens[j].type === 'punct' && tokens[j].value === '[') depth += 1;
    else if (tokens[j].type === 'punct' && tokens[j].value === ']') depth -= 1;
    j += 1;
  }
  if (depth !== 0) return { name: null, endIdx: openBracketIdx };
  const closeIdx = j - 1;
  return { name: evalConstStringExpr(tokens, openBracketIdx + 1, closeIdx), endIdx: closeIdx };
}

function scanSafetyTokens(tokens, violations) {
  const pushOnce = (code) => {
    if (!violations.includes(code)) violations.push(code);
  };
  let prevPropWasConstructor = false;
  let skipUntilIdx = -1;
  for (let i = 0; i < tokens.length; i += 1) {
    if (i <= skipUntilIdx) continue;
    const tok = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i + 1 < tokens.length ? tokens[i + 1] : null;

    const nodeVmSpecifier = 'node:' + 'vm';
    if (tok.type === 'string' && tok.value === nodeVmSpecifier) {
      pushOnce(`FORBIDDEN_SINK:${nodeVmSpecifier}`);
    }

    // Direct dot property access
    if (tok.type === 'punct' && tok.value === '.' && next?.type === 'ident') {
      const prop = next.value;
      if (FORBIDDEN_DANGEROUS_MEMBER_PROPS.has(prop)) {
        if (prev?.type === 'ident' && GLOBAL_HOST_IDENTS.has(prev.value) && FORBIDDEN_GLOBAL_IDENTS.has(prop)) {
          pushOnce(`FORBIDDEN_SINK:${prev.value}.${prop}`);
        } else if (prop !== 'eval' && prop !== 'Function') {
          pushOnce(`FORBIDDEN_SINK:.${prop}`);
        } else if (next && tokens[i + 2]?.type === 'punct' && tokens[i + 2].value === '(') {
          pushOnce(`FORBIDDEN_SINK:.${prop}(`);
        }
      }
      if (prop === 'write' || prop === 'writeln') {
        if (prev?.type === 'ident' && prev.value === 'document') {
          pushOnce(`FORBIDDEN_SINK:document.${prop}`);
        }
      }
      if (prev?.type === 'ident' && prev.value === 'vm' && FORBIDDEN_MEMBER_PROPS.has(prop)) {
        pushOnce(`FORBIDDEN_SINK:vm.${prop}`);
      }
      if (prop === 'constructor') {
        if (prevPropWasConstructor) {
          pushOnce('FORBIDDEN_SINK:constructor.constructor');
        }
        prevPropWasConstructor = true;
      } else {
        prevPropWasConstructor = false;
      }
      continue;
    }

    // Computed bracket access: obj['ev'+'al'], obj['Fun'+'ction'], obj['constructor']['constructor']
    if (tok.type === 'punct' && tok.value === '[' && prev && (prev.type === 'ident' || prev.type === 'punct' && ')]}'.includes(prev.value))) {
      const { name, endIdx } = readBracketMemberName(tokens, i);
      if (name !== null) {
        if (FORBIDDEN_DANGEROUS_MEMBER_PROPS.has(name)) {
          pushOnce(`FORBIDDEN_SINK:[${name}]`);
        }
        if (name === 'constructor') {
          if (prevPropWasConstructor) {
            pushOnce('FORBIDDEN_SINK:constructor.constructor');
          }
          prevPropWasConstructor = true;
          skipUntilIdx = endIdx;
          continue;
        }
        prevPropWasConstructor = false;
      }
      continue;
    }

    if (tok.type === 'ident') {
      const isPropAccess = prev?.type === 'punct' && prev.value === '.';
      const isObjKey = next?.type === 'punct' && next.value === ':' && prev?.type === 'punct' && '{,'.includes(prev.value);
      if (!isPropAccess && !isObjKey) {
        if (FORBIDDEN_GLOBAL_IDENTS.has(tok.value)) {
          pushOnce(`FORBIDDEN_SINK:${tok.value}`);
        }
        if ((tok.value === 'Worker' || tok.value === 'SharedWorker') && prev?.type === 'ident' && prev.value === 'new') {
          pushOnce(`FORBIDDEN_SINK:new ${tok.value}`);
        }
        if (tok.value === 'setTimeout' || tok.value === 'setInterval') {
          if (next?.type === 'punct' && next.value === '(') {
            const firstArg = tokens[i + 2];
            if (firstArg && (firstArg.type === 'string' || firstArg.type === 'template')) {
              pushOnce(`FORBIDDEN_SINK:${tok.value}(string)`);
            }
          }
        }
      } else if (isPropAccess && (tok.value === 'setTimeout' || tok.value === 'setInterval')) {
        if (next?.type === 'punct' && next.value === '(') {
          const firstArg = tokens[i + 2];
          if (firstArg && (firstArg.type === 'string' || firstArg.type === 'template')) {
            pushOnce(`FORBIDDEN_SINK:${tok.value}(string)`);
          }
        }
      }
      if (!isPropAccess) {
        prevPropWasConstructor = false;
      }
      continue;
    }
    if (tok.type !== 'punct' || tok.value !== ')') {
      prevPropWasConstructor = false;
    }
  }
}

function compareAscii(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function toLf(text) {
  return String(text || '').replace(/\r\n/g, '\n');
}

function sha256Hex(bufOrStr) {
  return crypto.hash('sha256', bufOrStr, 'hex');
}

function assertSafeNamespace(rawNamespace) {
  if (typeof rawNamespace !== 'string') {
    throw new Error('ERR_UNSAFE_NAMESPACE:EMPTY');
  }
  if (
    !rawNamespace ||
    CONTROL_CHAR_RE.test(rawNamespace) ||
    LINE_SEP_RE.test(rawNamespace) ||
    /\s/.test(rawNamespace) ||
    META_CLOSE_MARKER_RE.test(rawNamespace)
  ) {
    throw new Error(`ERR_UNSAFE_NAMESPACE:${rawNamespace}`);
  }
  return rawNamespace;
}

function assertSafeHeaderLabel(rawLabel, errCode) {
  if (typeof rawLabel !== 'string') {
    throw new Error(`${errCode}:EMPTY`);
  }
  if (CONTROL_CHAR_RE.test(rawLabel) || LINE_SEP_RE.test(rawLabel) || META_CLOSE_MARKER_RE.test(rawLabel)) {
    throw new Error(`${errCode}:${rawLabel}`);
  }
  const trimmed = rawLabel.trim();
  if (!trimmed) {
    throw new Error(`${errCode}:EMPTY`);
  }
  return trimmed;
}

function normalizeHttpsUrl(rawUrl, errPrefix) {
  const value = String(rawUrl || '').trim();
  if (!value) throw new Error(`${errPrefix}:EMPTY`);
  const parsed = URL.parse(value);
  if (!parsed) {
    throw new Error(`${errPrefix}:${rawUrl}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`${errPrefix}_MUST_BE_HTTPS:${rawUrl}`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`${errPrefix}_UNSAFE:${rawUrl}`);
  }
  let href = parsed.href;
  while (href.endsWith('/')) {
    href = href.slice(0, -1);
  }
  return href;
}

/**
 * Validates and pins an HTTPS `@require` host runtime URL with `#sha256=<64-hex>` Subresource Integrity.
 *
 * @param {string} rawUrl
 * @param {{ hostLibSha256?: string | null, hostLibFile?: string | null, allowUnpinned?: boolean }} [options]
 * @returns {string}
 */
export function normalizeHostLibUrl(
  rawUrl,
  { hostLibSha256 = null, hostLibFile = null, allowUnpinned = false } = {}
) {
  const effective = typeof rawUrl === 'string' && rawUrl.trim() ? rawUrl.trim() : DEFAULT_HOST_LIB_URL;
  const parsed = URL.parse(effective);
  if (!parsed) {
    throw new Error(`ERR_INVALID_HOST_LIB_URL:${rawUrl}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`ERR_HOST_LIB_URL_MUST_BE_HTTPS:${rawUrl}`);
  }
  if (parsed.username || parsed.password || parsed.search) {
    throw new Error(`ERR_HOST_LIB_URL_UNSAFE:${rawUrl}`);
  }
  let urlSha = null;
  if (parsed.hash) {
    const m = parsed.hash.match(SRI_SHA256_HASH_RE);
    if (!m) {
      throw new Error(`ERR_HOST_LIB_URL_UNSAFE:${rawUrl}`);
    }
    urlSha = m[1].toLowerCase();
  }

  let computedSha = null;
  if (typeof hostLibSha256 === 'string' && hostLibSha256.trim()) {
    const cleaned = hostLibSha256.trim().toLowerCase();
    if (!HEX_SHA256_RE.test(cleaned)) {
      throw new Error(`ERR_INVALID_HOST_LIB_SHA256:${hostLibSha256}`);
    }
    computedSha = cleaned;
  }
  if (typeof hostLibFile === 'string' && hostLibFile.trim()) {
    const safeLibPath = assertSafeLocalFilePath(hostLibFile.trim(), {
      unsafeErrCode: 'ERR_HOST_LIB_UNSAFE_FILE',
      notFoundErrCode: 'ERR_HOST_LIB_FILE_NOT_FOUND',
      symlinkErrCode: 'ERR_USERSCRIPT_SYMLINK_FORBIDDEN',
    });
    const fileSha = sha256Hex(readRegularFileNoFollow(safeLibPath));
    if (computedSha && computedSha !== fileSha) {
      throw new Error(`ERR_HOST_LIB_SHA256_MISMATCH:${computedSha}:${fileSha}`);
    }
    computedSha = fileSha;
  }

  if (urlSha && computedSha && urlSha !== computedSha) {
    throw new Error(`ERR_HOST_LIB_SHA256_MISMATCH:${urlSha}:${computedSha}`);
  }
  const finalSha = computedSha || urlSha;
  const hashIdx = parsed.href.indexOf('#');
  const baseHref = hashIdx === -1 ? parsed.href : parsed.href.slice(0, hashIdx);
  if (!allowUnpinned && /\/releases\/latest\/download\//i.test(parsed.pathname)) {
    throw new Error(`ERR_HOST_LIB_FLOATING_LATEST_FORBIDDEN:${baseHref}`);
  }
  if (!finalSha && !allowUnpinned) {
    throw new Error(`ERR_HOST_LIB_SRI_REQUIRED:${baseHref}`);
  }
  return finalSha ? `${baseHref}#sha256=${finalSha}` : baseHref;
}

function serializeSafeInlineJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function parseSafeBundleJson(rawText, moduleKey) {
  let parsed;
  try {
    parsed = JSON.parse(rawText, (key, val) => {
      if (DANGEROUS_JSON_KEYS.has(key)) {
        throw Object.assign(new Error(`ERR_UNSAFE_JSON_PROTO_KEY:${moduleKey}:${key}`), {
          code: 'ERR_UNSAFE_JSON_PROTO_KEY',
        });
      }
      return val;
    });
  } catch (err) {
    if (err?.code === 'ERR_UNSAFE_JSON_PROTO_KEY') {
      throw err;
    }
    throw new Error(`ERR_BUNDLE_SYNTAX_INVALID:${moduleKey}:invalid-json`, { cause: err });
  }
  if (parsed !== null && typeof parsed === 'object') {
    const stack = [{ val: parsed, depth: 0 }];
    while (stack.length > 0) {
      const frame = stack.pop();
      if (frame.depth >= MAX_JSON_MODULE_DEPTH) {
        throw new Error(`ERR_JSON_MAX_DEPTH_EXCEEDED:${moduleKey}`);
      }
      const cur = frame.val;
      const nextDepth = frame.depth + 1;
      if (Array.isArray(cur)) {
        for (const item of cur) {
          if (item !== null && typeof item === 'object') {
            stack.push({ val: item, depth: nextDepth });
          }
        }
      } else {
        for (const key of Object.keys(cur)) {
          if (DANGEROUS_JSON_KEYS.has(key)) {
            throw new Error(`ERR_UNSAFE_JSON_PROTO_KEY:${moduleKey}:${key}`);
          }
          const child = cur[key];
          if (child !== null && typeof child === 'object') {
            stack.push({ val: child, depth: nextDepth });
          }
        }
      }
    }
  }
  return parsed;
}

function sanitizeRemotePermissions(rawPerms, finalTrustLevel) {
  if (!rawPerms || typeof rawPerms !== 'object') return null;
  const out = {};
  if (rawPerms.ui && typeof rawPerms.ui === 'object') out.ui = rawPerms.ui;
  if (rawPerms.storage && typeof rawPerms.storage === 'object') out.storage = rawPerms.storage;
  if (rawPerms.events && typeof rawPerms.events === 'object') out.events = rawPerms.events;
  if (rawPerms.services && typeof rawPerms.services === 'object') out.services = rawPerms.services;
  if (rawPerms.net && typeof rawPerms.net === 'object') {
    out.net = {
      httpsHosts: Array.isArray(rawPerms.net.httpsHosts) ? rawPerms.net.httpsHosts.slice() : [],
      localLoopback:
        finalTrustLevel === 'trusted' && Array.isArray(rawPerms.net.localLoopback)
          ? rawPerms.net.localLoopback.slice()
          : [],
      ...(rawPerms.net.userApprovedHttps === true ? { userApprovedHttps: true } : {}),
    };
  }
  if (rawPerms.dom && typeof rawPerms.dom === 'object') {
    out.dom = {
      anchors: Array.isArray(rawPerms.dom.anchors) ? rawPerms.dom.anchors.slice() : [],
      documentTransform: Boolean(rawPerms.dom.documentTransform && finalTrustLevel === 'trusted'),
    };
  }
  return out;
}

function normalizeRelativePosixSpec(rawRel, errCode) {
  if (typeof rawRel !== 'string' || !rawRel.trim()) {
    throw new Error(`${errCode}:EMPTY`);
  }
  const trimmed = rawRel.trim();
  if (isUnsafeLocalPath(trimmed) || trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes(':')) {
    throw new Error(`${errCode}:${rawRel}`);
  }
  const segs = trimmed.split('/');
  for (const seg of segs) {
    if (!seg || seg === '.' || seg === '..' || isUnsafeWindowsSegment(seg)) {
      throw new Error(`${errCode}:${rawRel}`);
    }
  }
  return segs.join('/');
}

function resolveConfinedBundleRoot(realPluginDir, rawRootDir) {
  const relRoot = normalizeRelativePosixSpec(rawRootDir, 'ERR_RENDERER_UNSAFE_PATH');
  const absRoot = path.resolve(realPluginDir, ...relRoot.split('/'));
  const relCheck = path.relative(realPluginDir, absRoot);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    throw new Error(`ERR_RENDERER_OUTSIDE_PLUGIN_DIR:${rawRootDir}`);
  }
  const parts = relCheck.split(path.sep).filter(Boolean);
  let cur = realPluginDir;
  for (const part of parts) {
    cur = path.join(cur, part);
    const st = lstatSafeNoFollow(cur);
    if (!st) {
      throw new Error(`ERR_RENDERER_NOT_FOUND:${rawRootDir}`);
    }
    if (st.isSymbolicLink()) {
      throw new Error(`ERR_RENDERER_SYMLINK_ESCAPE:${rawRootDir}`);
    }
    if (!st.isDirectory()) {
      throw new Error(`ERR_RENDERER_NOT_FOUND:${rawRootDir}`);
    }
  }
  const realBundleRoot = fs.realpathSync(absRoot);
  const realRelCheck = path.relative(realPluginDir, realBundleRoot);
  if (!realRelCheck || realRelCheck.startsWith('..') || path.isAbsolute(realRelCheck)) {
    throw new Error(`ERR_RENDERER_SYMLINK_ESCAPE:${rawRootDir}`);
  }
  return realBundleRoot;
}

/**
 * Snapshots a confined `AddonManifest.v4` modular renderer bundle directory into sorted file buffers
 * and computes its exact Extenra v6.0.1 domain-separated Merkle SHA-256 digest.
 *
 * @param {string} realPluginDir
 * @param {{ rootDir?: string, entryFile?: string, format?: string } | null | undefined} bundleSpec
 * @returns {{ files: Map<string, Buffer>, entryKey: string, format: 'cjs', bundleSha256: string, fileCount: number, totalBytes: number }}
 */
export function snapshotRendererBundle(realPluginDir, bundleSpec) {
  if (!bundleSpec || typeof bundleSpec !== 'object') {
    throw new Error('ERR_MISSING_RENDERER_BUNDLE');
  }
  const format = typeof bundleSpec.format === 'string' ? bundleSpec.format.trim() : '';
  if (format !== 'cjs') {
    throw new Error(`ERR_UNSUPPORTED_RENDERER_BUNDLE_FORMAT:${format}`);
  }
  const entryKey = normalizeRelativePosixSpec(bundleSpec.entryFile, 'ERR_RENDERER_UNSAFE_PATH');
  if (!entryKey.endsWith('.js') && !entryKey.endsWith('.cjs')) {
    throw new Error(`ERR_RENDERER_UNSAFE_PATH:${entryKey}`);
  }
  const realBundleRoot = resolveConfinedBundleRoot(realPluginDir, bundleSpec.rootDir);

  const files = new Map();
  const seenLower = new Set();
  let totalBytes = 0;

  walkConfinedBundleDir(realBundleRoot, {
    symlinkErrCode: 'ERR_RENDERER_SYMLINK_ESCAPE',
    unsafeErrCode: 'ERR_RENDERER_UNSAFE_PATH',
    validateEntryName(name) {
      if (isUnsafeWindowsSegment(name)) {
        throw new Error(`ERR_RENDERER_UNSAFE_PATH:${name}`);
      }
    },
    onFile(relPosix, childAbs) {
      const lower = relPosix.toLowerCase();
      if (!lower.endsWith('.js') && !lower.endsWith('.cjs') && !lower.endsWith('.json')) {
        throw new Error(`ERR_BUNDLE_UNSAFE_PATH:${relPosix}`);
      }
      if (seenLower.has(lower)) {
        throw new Error(`ERR_RENDERER_BUNDLE_CASE_COLLISION:${relPosix}`);
      }
      seenLower.add(lower);
      if (files.size >= MAX_BUNDLE_FILES) {
        throw new Error(`ERR_BUNDLE_FILE_LIMIT_EXCEEDED:${files.size + 1}`);
      }
      const buf = readRegularFileNoFollow(childAbs);
      if (buf.length > MAX_SINGLE_FILE_BYTES) {
        throw new Error(`ERR_BUNDLE_SIZE_LIMIT_EXCEEDED:${relPosix}`);
      }
      totalBytes += buf.length;
      if (totalBytes > MAX_BUNDLE_TOTAL_BYTES) {
        throw new Error(`ERR_BUNDLE_SIZE_LIMIT_EXCEEDED:${totalBytes}`);
      }
      files.set(relPosix, buf);
    },
  });
  if (!files.has(entryKey)) {
    throw new Error(`ERR_RENDERER_NOT_FOUND:${entryKey}`);
  }
  const bundleSha256 = computeRendererBundleSha256(files, format, entryKey);
  return {
    files,
    entryKey,
    format,
    bundleSha256,
    fileCount: files.size,
    totalBytes,
  };
}

function preprocessJsModuleSource(buf, moduleKey) {
  let raw = toLf(buf.toString('utf8'));
  if (raw.charCodeAt(0) === 0xfeff) {
    raw = raw.slice(1);
  }
  if (FORBIDDEN_RAW_SOURCE_RE.test(raw)) {
    throw new Error(`ERR_BUNDLE_SYNTAX_INVALID:${moduleKey}:forbidden-raw-sequence`);
  }
  if (raw.startsWith('#!')) {
    raw = raw.replace(SHEBANG_PREFIX_RE, '');
  }
  checkWrappedFunctionSyntaxWithNode(raw, REMOTE_WRAPPER_PARAMS, moduleKey);
  return raw;
}

/**
 * Emits a deterministic `function(__defineJs, __defineJson) { ... }` source matching Extenra v6.0.1
 * `plugin-module-emitter.js` (Remote Web surface with full GM_* lexical parameter shadowing).
 *
 * @param {Map<string, Buffer>} filesMap
 * @returns {string}
 */
export function emitRemoteRegisterModulesSource(filesMap) {
  const paramList = REMOTE_WRAPPER_PARAMS.join(', ');
  const sortedKeys = Array.from(filesMap.keys()).toSorted(compareAscii);
  if (sortedKeys.length === 0) {
    throw new Error('ERR_BUNDLE_SYNTAX_INVALID:empty-bundle');
  }
  const lines = ['function(__defineJs, __defineJson) {', "'use strict';"];
  for (const posixKey of sortedKeys) {
    if (!SAFE_MODULE_KEY_RE.test(posixKey)) {
      throw new Error(`ERR_BUNDLE_SYNTAX_INVALID:unsafe-key:${posixKey}`);
    }
    const rawBuf = filesMap.get(posixKey);
    const keyLiteral = serializeSafeInlineJson(posixKey);
    const lowerKey = posixKey.toLowerCase();
    if (lowerKey.endsWith('.json')) {
      const parsed = parseSafeBundleJson(rawBuf.toString('utf8'), posixKey);
      const jsonStringLiteral = serializeSafeInlineJson(JSON.stringify(parsed));
      lines.push(`__defineJson(${keyLiteral}, ${jsonStringLiteral});`);
    } else {
      const cleaned = preprocessJsModuleSource(rawBuf, posixKey);
      lines.push(`__defineJs(${keyLiteral}, function(${paramList}) {`);
      lines.push("'use strict';");
      lines.push(cleaned);
      lines.push('});');
    }
  }
  lines.push('}');
  return lines.join('\n');
}

function checkJsSyntaxWithNode(source) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-syntax-'));
  const tmpFile = path.join(tmpDir, 'antigravity-mcp-manager.user.cjs');
  try {
    fs.writeFileSync(tmpFile, source, 'utf8');
    const res = spawnSync(process.execPath, ['--check', tmpFile], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (res.error) {
      return `SYNTAX_ERROR:${res.error.message || String(res.error)}`;
    }
    if (res.status !== 0) {
      const detail = String(res.stderr || res.stdout || `exit ${res.status}`).trim();
      return `SYNTAX_ERROR:${detail}`;
    }
    return null;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Verifies generated Userscript syntax via `node --check` and scans for forbidden DOM/eval sinks.
 *
 * @param {string} code
 * @returns {{ ok: boolean, violations: string[] }}
 */
export function verifyUserscriptSafety(code) {
  const violations = [];
  const source = toLf(code);
  const syntaxErr = checkJsSyntaxWithNode(source);
  if (syntaxErr) {
    violations.push(syntaxErr);
  }
  const tokens = tokenizeJsForSafety(source);
  scanSafetyTokens(tokens, violations);
  return { ok: violations.length === 0, violations };
}

function safeUserscriptOutputPath(realOutDir, fileName) {
  return assertSafeOutputTarget(
    realOutDir,
    fileName,
    'ERR_USERSCRIPT_UNSAFE_OUTPUT',
    'ERR_USERSCRIPT_SYMLINK_FORBIDDEN'
  );
}

/**
 * Builds deterministic modular `AddonManifest.v4` Remote Web Userscript artifacts
 * (`*.user.js`, `*.meta.js`, `build-manifest.json`).
 *
 * @param {{ manifestPath?: string, pluginDir?: string, outDir?: string, hostLibUrl?: string, hostLibSha256?: string | null, hostLibFile?: string | null, updateBaseUrl?: string | null, namespace?: string, nodeVersion?: string }} [options]
 * @returns {{ ok: true, buildManifest: Record<string, unknown>, userscriptPath: string, metaPath: string, buildManifestPath: string }}
 */
export function buildUserscriptArtifacts({
  manifestPath = path.join(ROOT_DIR, 'addon-manifest.json'),
  pluginDir = ROOT_DIR,
  outDir = DEFAULT_OUT_DIR,
  hostLibUrl = DEFAULT_HOST_LIB_URL,
  hostLibSha256 = null,
  hostLibFile = null,
  updateBaseUrl = DEFAULT_UPDATE_BASE_URL,
  namespace = DEFAULT_NAMESPACE,
  nodeVersion = process.versions.node,
} = {}) {
  assertSupportedNodeVersion(nodeVersion);
  assertSafeLocalDirPath(outDir, 'ERR_USERSCRIPT_UNSAFE_OUT_DIR', 'ERR_USERSCRIPT_SYMLINK_FORBIDDEN');
  const safeManifestPath = assertSafeLocalFilePath(manifestPath, {
    unsafeErrCode: 'ERR_USERSCRIPT_UNSAFE_MANIFEST_PATH',
    notFoundErrCode: 'ERR_MANIFEST_NOT_FOUND',
    symlinkErrCode: 'ERR_USERSCRIPT_SYMLINK_FORBIDDEN',
  });
  const realPluginDir = resolveSafeLocalDir(
    pluginDir,
    'ERR_USERSCRIPT_UNSAFE_PLUGIN_DIR',
    'ERR_USERSCRIPT_SYMLINK_FORBIDDEN'
  );

  const manifest = JSON.parse(readRegularFileNoFollow(safeManifestPath).toString('utf8'));
  if (manifest.schemaVersion !== 4) {
    throw new Error(`ERR_UNSUPPORTED_SCHEMA_VERSION:${manifest.schemaVersion}`);
  }
  const bundleSnap = snapshotRendererBundle(realPluginDir, manifest.entry?.rendererBundle);
  const declaredSha = manifest.integrity?.rendererBundleSha256 || null;
  if (declaredSha && declaredSha !== bundleSnap.bundleSha256) {
    throw new Error(
      `ERR_MANIFEST_BUNDLE_INTEGRITY_MISMATCH:expected=${bundleSnap.bundleSha256},declared=${declaredSha}`
    );
  }
  const rendererBundleSha256 = bundleSnap.bundleSha256;
  const registerModulesSource = emitRemoteRegisterModulesSource(bundleSnap.files);

  const safeNamespace = assertSafeNamespace(namespace);
  const safeHostLibUrl = normalizeHostLibUrl(hostLibUrl, { hostLibSha256, hostLibFile });
  const safeUpdateBaseUrl = updateBaseUrl ? normalizeHttpsUrl(updateBaseUrl, 'ERR_INVALID_UPDATE_BASE_URL') : null;

  const pluginId = assertSafePluginId(typeof manifest.pluginId === 'string' ? manifest.pluginId : '');
  const displayName = assertSafeHeaderLabel(
    manifest.displayName === undefined ? pluginId : String(manifest.displayName),
    'ERR_INVALID_DISPLAY_NAME'
  );
  const version = assertSafeVersion(
    manifest.version === undefined ? '1.0.0' : String(manifest.version).trim(),
    'ERR_INVALID_VERSION'
  );
  const userscriptFile = `${pluginId}.user.js`;
  const metaFile = `${pluginId}.meta.js`;

  // Fail closed on unpinned public Userscript builds matching Extenra build-remote.js
  const finalTrustLevel = 'restricted';
  const remotePermissions = sanitizeRemotePermissions(manifest.permissions, finalTrustLevel);

  const pluginMeta = {
    schemaVersion: 4,
    apiVersion: 3,
    sourceSchemaVersion: 4,
    pluginId,
    displayName,
    version,
    trustLevel: finalTrustLevel,
    capabilities: ['renderer'],
    skippedCapabilities: (manifest.capabilities || []).filter((c) => c !== 'renderer'),
    hasDocumentTransformSlot: false,
    hasSettingsBridge: false,
    hasConfigBridge: false,
    configScopes: [],
    uiSlots: Array.isArray(manifest.uiSlots) ? manifest.uiSlots : [],
    isolation: manifest.isolation || {},
    ...(remotePermissions ? { permissions: remotePermissions } : {}),
  };

  const metaLines = [
    '// ==UserScript==',
    `// @name         ${displayName} (${REMOTE_WEB_PROFILE.displayName})`,
    `// @namespace    ${safeNamespace}`,
    `// @version      ${version}`,
    `// @description  Modular AddonManifest.v4 Remote Web Userscript for ${displayName}`,
    ...REMOTE_WEB_PROFILE.allowedOrigins.map((origin) => `// @match        ${origin}/*`),
    '// @run-at       document-idle',
    '// @inject-into  content',
    `// @require      ${safeHostLibUrl}`,
    ...USERSCRIPT_GRANTS.map((grant) => `// @grant        ${grant}`),
  ];
  if (safeUpdateBaseUrl) {
    metaLines.push(`// @updateURL    ${safeUpdateBaseUrl}/${metaFile}`);
    metaLines.push(`// @downloadURL  ${safeUpdateBaseUrl}/${userscriptFile}`);
  }
  metaLines.push('// ==/UserScript==', '');
  const metaSource = metaLines.join('\n');

  const addonLiteral = `{
    pluginMeta: ${serializeSafeInlineJson(pluginMeta)},
    settingsSpec: null,
    initialSettingsSnapshot: null,
    rendererBundleSha256: ${serializeSafeInlineJson(rendererBundleSha256)},
    entryKey: ${serializeSafeInlineJson(bundleSnap.entryKey)},
    registerModules: ${registerModulesSource}
  }`;

  const bodySource = `'use strict';
(function(__desc) {
  const rt = typeof globalThis !== 'undefined' ? globalThis.__addonHostRemoteRuntime : null;
  if (!rt || typeof rt.registerAddon !== 'function' || typeof rt.bootRemoteWebHost !== 'function') {
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[addon-host-remote] @require host library missing for ${pluginId}');
    }
    return;
  }
  rt.registerAddon(__desc);
  Promise.resolve(rt.bootRemoteWebHost())
    .then(function(res) {
      if (res && res.ok === false && typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn('[addon-host-remote] boot skipped (${pluginId}):', res.reason || 'UNKNOWN', res.error || '');
      }
    })
    .catch(function(err) {
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn('[addon-host-remote] boot failed (${pluginId}):', err && err.message ? err.message : String(err));
      }
    });
})(${addonLiteral});
`;

  const userscriptSource = `${metaSource}${bodySource}`;
  const safety = verifyUserscriptSafety(userscriptSource);
  if (!safety.ok) {
    throw new Error(`ERR_USERSCRIPT_SAFETY_FAILED:${JSON.stringify(safety.violations)}`);
  }

  const realOutDir = prepareSafeOutputDir(
    outDir,
    'ERR_USERSCRIPT_UNSAFE_OUT_DIR',
    'ERR_USERSCRIPT_SYMLINK_FORBIDDEN'
  );
  const userscriptPath = safeUserscriptOutputPath(realOutDir, userscriptFile);
  const metaPath = safeUserscriptOutputPath(realOutDir, metaFile);
  const buildManifestPath = safeUserscriptOutputPath(realOutDir, 'build-manifest.json');
  fs.writeFileSync(userscriptPath, userscriptSource, 'utf8');
  fs.writeFileSync(metaPath, metaSource, 'utf8');

  const outputByName = {
    [metaFile]: Buffer.from(metaSource, 'utf8'),
    [userscriptFile]: Buffer.from(userscriptSource, 'utf8'),
  };
  const fileNames = [metaFile, userscriptFile].toSorted(compareAscii);
  const fileHashes = {};
  const rootLines = [];
  for (const name of fileNames) {
    const digest = sha256Hex(outputByName[name]);
    fileHashes[name] = digest;
    rootLines.push(`${name}\0${digest}\n`);
  }
  const buildSha256 = sha256Hex(rootLines.join(''));
  const buildSha8 = buildSha256.slice(0, 8);

  const buildManifest = {
    schemaVersion: 1,
    mode: 'modular-addon-userscript',
    profileId: REMOTE_WEB_PROFILE.id,
    pluginId,
    version,
    rendererBundleSha256,
    entryKey: bundleSnap.entryKey,
    hostLibUrl: safeHostLibUrl,
    updateBaseUrl: safeUpdateBaseUrl,
    connectHosts: [],
    grantXhr: false,
    buildSha8,
    buildSha256,
    userscriptFile,
    metaFile,
    files: fileHashes,
  };
  fs.writeFileSync(buildManifestPath, `${JSON.stringify(buildManifest, null, 2)}\n`, 'utf8');

  return {
    ok: true,
    buildManifest,
    userscriptPath,
    metaPath,
    buildManifestPath,
  };
}

function parseCliArgs(argv) {
  const opts = {
    check: false,
    outDir: DEFAULT_OUT_DIR,
    hostLibUrl: DEFAULT_HOST_LIB_URL,
    hostLibSha256: null,
    hostLibFile: null,
    updateBaseUrl: DEFAULT_UPDATE_BASE_URL,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      opts.check = true;
    } else if (arg === '--out-dir' && argv[i + 1]) {
      opts.outDir = argv[++i];
    } else if (arg === '--host-lib-url' && argv[i + 1]) {
      opts.hostLibUrl = argv[++i];
    } else if (arg === '--host-lib-sha256' && argv[i + 1]) {
      opts.hostLibSha256 = argv[++i];
    } else if (arg === '--host-lib-file' && argv[i + 1]) {
      opts.hostLibFile = argv[++i];
    } else if (arg === '--update-base-url' && argv[i + 1]) {
      opts.updateBaseUrl = argv[++i];
    }
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assertSupportedNodeVersion();
  const opts = parseCliArgs(process.argv.slice(2));
  checkRendererBundle();

  if (opts.check) {
    const tmpA = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-us-a-'));
    const tmpB = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-us-b-'));
    try {
      const a = buildUserscriptArtifacts({
        outDir: tmpA,
        hostLibUrl: opts.hostLibUrl,
        hostLibSha256: opts.hostLibSha256,
        hostLibFile: opts.hostLibFile,
        updateBaseUrl: opts.updateBaseUrl,
      });
      const b = buildUserscriptArtifacts({
        outDir: tmpB,
        hostLibUrl: opts.hostLibUrl,
        hostLibSha256: opts.hostLibSha256,
        hostLibFile: opts.hostLibFile,
        updateBaseUrl: opts.updateBaseUrl,
      });
      if (a.buildManifest.buildSha256 !== b.buildManifest.buildSha256) {
        process.stderr.write('Non-deterministic Userscript build detected.\n');
        process.exit(1);
      }
      process.stdout.write(
        `OK deterministic modular Userscript (${a.buildManifest.userscriptFile}, sha8=${a.buildManifest.buildSha8}, rendererBundleSha256=${a.buildManifest.rendererBundleSha256.slice(0, 12)}...)\n`
      );
    } finally {
      fs.rmSync(tmpA, { recursive: true, force: true });
      fs.rmSync(tmpB, { recursive: true, force: true });
    }
  } else {
    const res = buildUserscriptArtifacts({
      outDir: opts.outDir,
      hostLibUrl: opts.hostLibUrl,
      hostLibSha256: opts.hostLibSha256,
      hostLibFile: opts.hostLibFile,
      updateBaseUrl: opts.updateBaseUrl,
    });
    process.stdout.write(
      `Built ${path.relative(ROOT_DIR, res.userscriptPath)} & ${path.relative(ROOT_DIR, res.metaPath)} (sha8=${res.buildManifest.buildSha8})\n`
    );
  }
}
