#!/usr/bin/env node
/**
 * Modular Public HTTPS Userscript Builder (`scripts/build-userscript.mjs`).
 *
 * Emits Extenra (`extenra` v6.1.0+)-compatible modular `AddonManifest.v4` `@require` Userscript artifacts:
 * - `antigravity-mcp-manager.user.js`
 * - `antigravity-mcp-manager.meta.js`
 * - `build-manifest.json`
 *
 * Guarantees:
 * - Zero runtime npm dependencies (shipped runtime uses Node 24+ / browser built-ins only; local/CI AST safety verification uses `acorn` devDependency).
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

import * as acorn from 'acorn';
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
  writeFileAtomicSafe,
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

const FORBIDDEN_TIMER_NAMES = createImmutableStringSet(['setTimeout', 'setInterval']);
const FORBIDDEN_DOCUMENT_WRITE_PROPS = createImmutableStringSet(['write', 'writeln']);
const FORBIDDEN_WORKER_CTORS = createImmutableStringSet(['Worker', 'SharedWorker']);
const FORBIDDEN_BUILTIN_LOADERS = createImmutableStringSet(['getBuiltinModule']);
const FORBIDDEN_CALL_APPLIERS = createImmutableStringSet(['call', 'apply', 'bind']);
const FORBIDDEN_ELEMENT_TAGS = createImmutableStringSet([
  'script',
  'iframe',
  'object',
  'embed',
  'base',
  'meta',
  'link',
  'applet',
  'frame',
  'frameset',
]);
const SENSITIVE_DYNAMIC_RECEIVERS = createImmutableStringSet([
  'globalThis',
  'window',
  'self',
  'frames',
  'parent',
  'top',
  'Reflect',
  'document',
  'process',
]);
const ALLOWED_USERSCRIPT_GRANTS = createImmutableStringSet(USERSCRIPT_GRANTS);
const METADATA_DIRECTIVE_KEY_RE = /^[A-Za-z0-9_-]+$/;
const METADATA_SENSITIVE_DIRECTIVES = createImmutableStringSet([
  'grant',
  'require',
  'match',
  'include',
  'exclude',
  'connect',
  'inject-into',
  'run-at',
  'updateurl',
  'downloadurl',
]);

function parseMetadataDirectiveLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed.startsWith('//')) return null;
  const afterSlash = trimmed.slice(2).trimStart();
  if (!afterSlash.startsWith('@')) return null;
  const rest = afterSlash.slice(1);
  let sepIdx = -1;
  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest.charCodeAt(i);
    if (ch === 32 || ch === 9) {
      sepIdx = i;
      break;
    }
  }
  const key = sepIdx === -1 ? rest : rest.slice(0, sepIdx);
  if (!METADATA_DIRECTIVE_KEY_RE.test(key)) return null;
  const val = sepIdx === -1 ? '' : rest.slice(sepIdx + 1).trim();
  return { key, val };
}

function isForbiddenDynamicKey(propName) {
  if (!propName) return false;
  return (
    FORBIDDEN_DANGEROUS_MEMBER_PROPS.has(propName) ||
    FORBIDDEN_GLOBAL_IDENTS.has(propName) ||
    FORBIDDEN_DOCUMENT_WRITE_PROPS.has(propName) ||
    FORBIDDEN_TIMER_NAMES.has(propName) ||
    FORBIDDEN_WORKER_CTORS.has(propName) ||
    FORBIDDEN_BUILTIN_LOADERS.has(propName) ||
    propName === 'constructor'
  );
}

function evalConstStringAst(node, constStrings = null, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 16) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node.type === 'Identifier' && constStrings && constStrings.has(node.name)) {
    return constStrings.get(node.name);
  }
  if (node.type === 'TemplateLiteral') {
    let out = '';
    for (let i = 0; i < node.quasis.length; i += 1) {
      const cooked = node.quasis[i]?.value?.cooked;
      if (typeof cooked !== 'string') return null;
      out += cooked;
      if (i < node.expressions.length) {
        const part = evalConstStringAst(node.expressions[i], constStrings, depth + 1);
        if (part === null) return null;
        out += part;
      }
    }
    return out;
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = evalConstStringAst(node.left, constStrings, depth + 1);
    if (left === null) return null;
    const right = evalConstStringAst(node.right, constStrings, depth + 1);
    if (right === null) return null;
    return left + right;
  }
  if (node.type === 'CallExpression') {
    const callee = unwrapChainExpr(node.callee);
    if (callee?.type === 'MemberExpression') {
      const propName = getMemberPropName(callee, constStrings, depth + 1);
      if (propName === 'join' && callee.object?.type === 'ArrayExpression') {
        const sep =
          node.arguments.length === 0
            ? ','
            : evalConstStringAst(node.arguments[0], constStrings, depth + 1);
        if (sep === null) return null;
        const parts = [];
        for (const el of callee.object.elements) {
          const s = evalConstStringAst(el, constStrings, depth + 1);
          if (s === null) return null;
          parts.push(s);
        }
        return parts.join(sep);
      }
      if (
        (propName === 'fromCharCode' || propName === 'fromCodePoint') &&
        callee.object?.type === 'Identifier' &&
        callee.object.name === 'String' &&
        node.arguments.length > 0 &&
        node.arguments.length <= 64
      ) {
        const codes = [];
        for (const arg of node.arguments) {
          if (arg?.type !== 'Literal' || typeof arg.value !== 'number' || !Number.isInteger(arg.value)) {
            return null;
          }
          codes.push(arg.value);
        }
        try {
          return propName === 'fromCharCode'
            ? String.fromCharCode(...codes)
            : String.fromCodePoint(...codes);
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function unwrapChainExpr(node) {
  let cur = node;
  while (cur && cur.type === 'ChainExpression') {
    cur = cur.expression;
  }
  return cur;
}

function getMemberPropName(memberNode, constStrings = null, depth = 0) {
  if (!memberNode || memberNode.type !== 'MemberExpression') return null;
  if (!memberNode.computed && memberNode.property?.type === 'Identifier') {
    return memberNode.property.name;
  }
  if (memberNode.computed) {
    return evalConstStringAst(memberNode.property, constStrings, depth + 1);
  }
  return null;
}

function isFunctionCallbackAst(node) {
  return Boolean(
    node &&
      (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression')
  );
}

function isNonReferenceIdentifier(parent, key) {
  if (!parent) return false;
  if (parent.type === 'MemberExpression' && key === 'property' && !parent.computed) return true;
  if (parent.type === 'Property' && key === 'key' && !parent.computed) return true;
  if (parent.type === 'MethodDefinition' && key === 'key' && !parent.computed) return true;
  if (parent.type === 'PropertyDefinition' && key === 'key' && !parent.computed) return true;
  if (parent.type === 'LabeledStatement' && key === 'label') return true;
  if ((parent.type === 'BreakStatement' || parent.type === 'ContinueStatement') && key === 'label') return true;
  return false;
}

function collectConstStringBindings(ast) {
  const candidates = new Map();
  const ambiguous = new Set();
  const stack = [ast];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || typeof node.type !== 'string') continue;
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
      const name = node.id.name;
      if (candidates.has(name)) {
        ambiguous.add(name);
      } else {
        candidates.set(name, node.init);
      }
    } else if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier') {
      ambiguous.add(node.left.name);
    } else if (node.type === 'UpdateExpression' && node.argument?.type === 'Identifier') {
      ambiguous.add(node.argument.name);
    }
    for (const [childKey, childVal] of Object.entries(node)) {
      if (childKey === 'loc' || childKey === 'start' || childKey === 'end') continue;
      if (Array.isArray(childVal)) {
        for (let i = childVal.length - 1; i >= 0; i -= 1) {
          const item = childVal[i];
          if (item && typeof item === 'object' && typeof item.type === 'string') stack.push(item);
        }
      } else if (childVal && typeof childVal === 'object' && typeof childVal.type === 'string') {
        stack.push(childVal);
      }
    }
  }
  const resolved = new Map();
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    for (const [name, initNode] of candidates.entries()) {
      if (ambiguous.has(name) || resolved.has(name)) continue;
      const val = evalConstStringAst(initNode, resolved);
      if (typeof val === 'string') {
        resolved.set(name, val);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return resolved;
}

function getSensitiveReceiverName(node, constStrings) {
  const unwrapped = unwrapChainExpr(node);
  if (!unwrapped) return null;
  if (unwrapped.type === 'Identifier' && SENSITIVE_DYNAMIC_RECEIVERS.has(unwrapped.name)) {
    return unwrapped.name;
  }
  if (unwrapped.type === 'MemberExpression') {
    const prop = getMemberPropName(unwrapped, constStrings);
    if (prop && SENSITIVE_DYNAMIC_RECEIVERS.has(prop)) return prop;
  }
  return null;
}

function isNamedBuiltinObject(node, targetName, constStrings) {
  const unwrapped = unwrapChainExpr(node);
  if (!unwrapped) return false;
  if (unwrapped.type === 'Identifier' && unwrapped.name === targetName) return true;
  if (unwrapped.type === 'MemberExpression') {
    return getMemberPropName(unwrapped, constStrings) === targetName;
  }
  return false;
}

function resolveTimerTargetName(node, constStrings) {
  const unwrapped = unwrapChainExpr(node);
  if (!unwrapped) return null;
  if (unwrapped.type === 'Identifier' && FORBIDDEN_TIMER_NAMES.has(unwrapped.name)) {
    return unwrapped.name;
  }
  if (unwrapped.type === 'MemberExpression') {
    const prop = getMemberPropName(unwrapped, constStrings);
    if (prop && FORBIDDEN_TIMER_NAMES.has(prop)) return prop;
  }
  return null;
}

function verifyUserscriptMetadataHeader(source, violations) {
  const pushOnce = (code) => {
    if (!violations.includes(code)) violations.push(code);
  };
  const lines = source.split('\n');
  let openLine = -1;
  let closeLine = -1;
  let sawCodeBeforeOpen = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (/^\s*\/\/\s*==UserScript==\s*$/i.test(line)) {
      if (openLine !== -1) {
        pushOnce('FORBIDDEN_METADATA:duplicate-open-marker');
      } else {
        openLine = i;
        if (sawCodeBeforeOpen) {
          pushOnce('FORBIDDEN_METADATA:header-not-at-top');
        }
      }
      continue;
    }
    if (/^\s*\/\/\s*==\/UserScript==\s*$/i.test(line)) {
      if (openLine === -1 || closeLine !== -1) {
        pushOnce('FORBIDDEN_METADATA:spoofed-close-marker');
      } else {
        closeLine = i;
      }
      continue;
    }

    const inHeader = openLine !== -1 && closeLine === -1;
    if (inHeader) {
      const parsed = parseMetadataDirectiveLine(line);
      if (!parsed) {
        if (trimmed && !trimmed.startsWith('//')) {
          pushOnce('FORBIDDEN_METADATA:unclosed-header');
          closeLine = i;
        }
        continue;
      }
      const { key, val } = parsed;
      if (key === 'grant') {
        if (!ALLOWED_USERSCRIPT_GRANTS.has(val)) {
          pushOnce(`FORBIDDEN_METADATA:@grant:${val || 'EMPTY'}`);
        }
      } else if (key === 'require') {
        try {
          normalizeHostLibUrl(val);
        } catch {
          pushOnce(`FORBIDDEN_METADATA:@require:${val || 'EMPTY'}`);
        }
      } else if (key === 'updateURL' || key === 'downloadURL') {
        try {
          normalizeHttpsUrl(val, 'ERR_INVALID_META_URL');
        } catch {
          pushOnce(`FORBIDDEN_METADATA:@${key}`);
        }
      }
      continue;
    }

    const outerDirective = parseMetadataDirectiveLine(line);
    if (outerDirective && METADATA_SENSITIVE_DIRECTIVES.has(outerDirective.key.toLowerCase())) {
      pushOnce('FORBIDDEN_METADATA:spoofed-directive');
    }
    if (openLine === -1 && trimmed && !trimmed.startsWith('//') && !trimmed.startsWith('#!')) {
      sawCodeBeforeOpen = true;
    }
  }

  if (openLine !== -1 && closeLine === -1) {
    pushOnce('FORBIDDEN_METADATA:unclosed-header');
  }
}

function collectDocumentAliases(ast, constStrings) {
  const aliases = new Set(['document']);
  const pairs = [];
  const stack = [ast];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || typeof node.type !== 'string') continue;
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
      pairs.push([node.id.name, node.init]);
    } else if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier' && node.right) {
      pairs.push([node.left.name, node.right]);
    } else if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' && node.init) {
      for (const prop of node.id.properties || []) {
        if (prop.type !== 'Property') continue;
        const propName = prop.computed
          ? evalConstStringAst(prop.key, constStrings)
          : prop.key?.type === 'Identifier'
            ? prop.key.name
            : prop.key?.type === 'Literal' && typeof prop.key.value === 'string'
              ? prop.key.value
              : null;
        if (propName === 'document' && prop.value?.type === 'Identifier') {
          aliases.add(prop.value.name);
        }
      }
    }
    for (const [childKey, childVal] of Object.entries(node)) {
      if (childKey === 'loc' || childKey === 'start' || childKey === 'end') continue;
      if (Array.isArray(childVal)) {
        for (let i = childVal.length - 1; i >= 0; i -= 1) {
          const item = childVal[i];
          if (item && typeof item === 'object' && typeof item.type === 'string') stack.push(item);
        }
      } else if (childVal && typeof childVal === 'object' && typeof childVal.type === 'string') {
        stack.push(childVal);
      }
    }
  }
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    for (const [name, initNode] of pairs) {
      if (aliases.has(name)) continue;
      const unwrapped = unwrapChainExpr(initNode);
      if (
        (unwrapped?.type === 'Identifier' && aliases.has(unwrapped.name)) ||
        (unwrapped?.type === 'MemberExpression' && getMemberPropName(unwrapped, constStrings) === 'document')
      ) {
        aliases.add(name);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return aliases;
}

function isAllowedConfigBridgeWriteMember(memberNode, parent, key, documentAliases) {
  if (!memberNode || memberNode.computed) return false;
  const objNode = unwrapChainExpr(memberNode.object);
  if (!objNode || objNode.type !== 'Identifier') return false;
  if (objNode.name !== 'bridge' && objNode.name !== 'configBridge') return false;
  if (documentAliases.has(objNode.name)) return false;
  if (parent?.type === 'UnaryExpression' && parent.operator === 'typeof') return true;
  if (parent?.type === 'CallExpression' && key === 'callee' && Array.isArray(parent.arguments) && parent.arguments.length >= 2) {
    return true;
  }
  return false;
}

function scanSafetyAst(ast, violations) {
  const pushOnce = (code) => {
    if (!violations.includes(code)) violations.push(code);
  };
  const nodeVmSpecifier = 'node:' + 'vm';
  const constStrings = collectConstStringBindings(ast);
  const documentAliases = collectDocumentAliases(ast, constStrings);
  const stack = [{ node: ast, parent: null, key: null }];

  while (stack.length > 0) {
    const { node, parent, key } = stack.pop();
    if (!node || typeof node !== 'object' || typeof node.type !== 'string') continue;

    if (node.type === 'ImportExpression') {
      pushOnce('FORBIDDEN_SINK:import()');
    }

    if (node.type === 'Literal' && node.value === nodeVmSpecifier) {
      pushOnce(`FORBIDDEN_SINK:${nodeVmSpecifier}`);
    }
    if (node.type === 'TemplateLiteral') {
      const foldedTpl = evalConstStringAst(node, constStrings);
      if (foldedTpl === nodeVmSpecifier) {
        pushOnce(`FORBIDDEN_SINK:${nodeVmSpecifier}`);
      }
    }

    if (node.type === 'ObjectPattern') {
      for (const prop of node.properties || []) {
        if (prop.type !== 'Property') continue;
        const propName = prop.computed
          ? evalConstStringAst(prop.key, constStrings)
          : prop.key?.type === 'Identifier'
            ? prop.key.name
            : prop.key?.type === 'Literal' && typeof prop.key.value === 'string'
              ? prop.key.value
              : null;
        if (propName && isForbiddenDynamicKey(propName)) {
          pushOnce(`FORBIDDEN_SINK:destructure:${propName}`);
        }
      }
    }

    if (node.type === 'Identifier' && !isNonReferenceIdentifier(parent, key)) {
      if (FORBIDDEN_GLOBAL_IDENTS.has(node.name)) {
        pushOnce(`FORBIDDEN_SINK:${node.name}`);
      }
      if (FORBIDDEN_BUILTIN_LOADERS.has(node.name)) {
        pushOnce(`FORBIDDEN_SINK:${node.name}`);
      }
    }

    if (node.type === 'MemberExpression') {
      const propName = getMemberPropName(node, constStrings);
      const objNode = unwrapChainExpr(node.object);
      if (propName) {
        if (FORBIDDEN_DANGEROUS_MEMBER_PROPS.has(propName)) {
          pushOnce(`FORBIDDEN_SINK:.${propName}`);
        }
        if (FORBIDDEN_DOCUMENT_WRITE_PROPS.has(propName)) {
          if (
            propName === 'writeln' ||
            !isAllowedConfigBridgeWriteMember(node, parent, key, documentAliases)
          ) {
            pushOnce(`FORBIDDEN_SINK:.${propName}`);
          }
        }
        if (FORBIDDEN_BUILTIN_LOADERS.has(propName)) {
          pushOnce(`FORBIDDEN_SINK:.${propName}`);
        }
        if (propName === 'constructor') {
          pushOnce('FORBIDDEN_SINK:.constructor');
        }
        if (objNode?.type === 'Identifier' && objNode.name === 'vm' && FORBIDDEN_MEMBER_PROPS.has(propName)) {
          pushOnce(`FORBIDDEN_SINK:vm.${propName}`);
        }
      } else if (node.computed) {
        const sensitiveRecv = getSensitiveReceiverName(objNode, constStrings);
        if (sensitiveRecv) {
          pushOnce(`FORBIDDEN_SINK:dynamic-member:${sensitiveRecv}`);
        }
      }
    }

    if (node.type === 'NewExpression') {
      const callee = unwrapChainExpr(node.callee);
      if (callee?.type === 'Identifier' && FORBIDDEN_WORKER_CTORS.has(callee.name)) {
        pushOnce(`FORBIDDEN_SINK:new ${callee.name}`);
      } else if (callee?.type === 'MemberExpression') {
        const propName = getMemberPropName(callee, constStrings);
        if (propName && FORBIDDEN_WORKER_CTORS.has(propName)) {
          pushOnce(`FORBIDDEN_SINK:new ${propName}`);
        }
      }
    }

    if (node.type === 'CallExpression') {
      const callee = unwrapChainExpr(node.callee);
      const timerName = resolveTimerTargetName(callee, constStrings);
      if (timerName) {
        const firstArg = node.arguments?.[0];
        if (!isFunctionCallbackAst(firstArg)) {
          pushOnce(`FORBIDDEN_SINK:${timerName}(non-function)`);
        }
      }

      if (callee?.type === 'Identifier' && callee.name === 'require') {
        const reqSpec = evalConstStringAst(node.arguments?.[0], constStrings);
        if (reqSpec === null) {
          pushOnce('FORBIDDEN_SINK:require(dynamic)');
        } else if (reqSpec === 'vm' || reqSpec === nodeVmSpecifier) {
          pushOnce(`FORBIDDEN_SINK:require:${reqSpec}`);
        }
      }

      if (callee?.type === 'MemberExpression') {
        const propName = getMemberPropName(callee, constStrings);
        const objNode = unwrapChainExpr(callee.object);

        if (propName === 'require') {
          const reqSpec = evalConstStringAst(node.arguments?.[0], constStrings);
          if (reqSpec === null || reqSpec === 'vm' || reqSpec === nodeVmSpecifier) {
            pushOnce(`FORBIDDEN_SINK:require:${reqSpec || 'dynamic'}`);
          }
        }

        if (propName && FORBIDDEN_CALL_APPLIERS.has(propName)) {
          const indirectTimer = resolveTimerTargetName(objNode, constStrings);
          if (indirectTimer) {
            pushOnce(`FORBIDDEN_SINK:${indirectTimer}.${propName}`);
          }
        }

        if (isNamedBuiltinObject(objNode, 'Reflect', constStrings)) {
          if (propName === 'get') {
            const reflectedProp = evalConstStringAst(node.arguments?.[1], constStrings);
            if (reflectedProp === null) {
              pushOnce('FORBIDDEN_SINK:Reflect.get:dynamic');
            } else if (isForbiddenDynamicKey(reflectedProp)) {
              pushOnce(`FORBIDDEN_SINK:Reflect.get:${reflectedProp}`);
            }
          } else if (propName === 'construct') {
            pushOnce('FORBIDDEN_SINK:Reflect.construct');
          } else if (propName === 'apply') {
            const appliedTarget = unwrapChainExpr(node.arguments?.[0]);
            const appliedTimer = resolveTimerTargetName(appliedTarget, constStrings);
            if (appliedTimer) {
              pushOnce(`FORBIDDEN_SINK:Reflect.apply:${appliedTimer}`);
            } else if (appliedTarget?.type === 'Identifier' && FORBIDDEN_GLOBAL_IDENTS.has(appliedTarget.name)) {
              pushOnce(`FORBIDDEN_SINK:Reflect.apply:${appliedTarget.name}`);
            }
          } else if (propName === 'getOwnPropertyDescriptor') {
            const descProp = evalConstStringAst(node.arguments?.[1], constStrings);
            if (descProp === null || isForbiddenDynamicKey(descProp) || getSensitiveReceiverName(node.arguments?.[0], constStrings)) {
              pushOnce(`FORBIDDEN_SINK:Reflect.getOwnPropertyDescriptor:${descProp || 'dynamic'}`);
            }
          }
        }

        if (isNamedBuiltinObject(objNode, 'Object', constStrings)) {
          if (propName === 'getOwnPropertyDescriptors') {
            pushOnce('FORBIDDEN_SINK:Object.getOwnPropertyDescriptors');
          } else if (propName === 'getOwnPropertyDescriptor') {
            const targetRecv = getSensitiveReceiverName(node.arguments?.[0], constStrings);
            const descProp = evalConstStringAst(node.arguments?.[1], constStrings);
            if (targetRecv) {
              pushOnce(`FORBIDDEN_SINK:Object.getOwnPropertyDescriptor:${targetRecv}`);
            } else if (descProp === null || isForbiddenDynamicKey(descProp)) {
              pushOnce(`FORBIDDEN_SINK:Object.getOwnPropertyDescriptor:${descProp || 'dynamic'}`);
            }
          }
        }

        if (propName === 'createElement' || propName === 'createElementNS') {
          const tagArg = propName === 'createElement' ? node.arguments?.[0] : node.arguments?.[1];
          const tagName = evalConstStringAst(tagArg, constStrings);
          if (tagName === null) {
            pushOnce(`FORBIDDEN_SINK:${propName}(dynamic)`);
          } else if (FORBIDDEN_ELEMENT_TAGS.has(tagName.toLowerCase())) {
            pushOnce(`FORBIDDEN_SINK:${propName}:${tagName.toLowerCase()}`);
          }
        }

        if (propName === 'setAttribute' || propName === 'setAttributeNS') {
          const attrArg = propName === 'setAttribute' ? node.arguments?.[0] : node.arguments?.[1];
          const attrName = evalConstStringAst(attrArg, constStrings);
          if (attrName === null) {
            pushOnce(`FORBIDDEN_SINK:${propName}(dynamic)`);
          } else {
            const lowerAttr = attrName.toLowerCase();
            if (lowerAttr === 'srcdoc' || lowerAttr.startsWith('on')) {
              pushOnce(`FORBIDDEN_SINK:${propName}:${lowerAttr}`);
            }
          }
        }
      }
    }

    for (const [childKey, childVal] of Object.entries(node)) {
      if (childKey === 'loc' || childKey === 'start' || childKey === 'end') continue;
      if (Array.isArray(childVal)) {
        for (let i = childVal.length - 1; i >= 0; i -= 1) {
          const item = childVal[i];
          if (item && typeof item === 'object' && typeof item.type === 'string') {
            stack.push({ node: item, parent: node, key: childKey });
          }
        }
      } else if (childVal && typeof childVal === 'object' && typeof childVal.type === 'string') {
        stack.push({ node: childVal, parent: node, key: childKey });
      }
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
 * and computes its exact Extenra v6.1.0 domain-separated Merkle SHA-256 digest.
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
 * Emits a deterministic `function(__defineJs, __defineJson) { ... }` source matching Extenra v6.1.0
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
  verifyUserscriptMetadataHeader(source, violations);
  const syntaxErr = checkJsSyntaxWithNode(source);
  if (syntaxErr) {
    violations.push(syntaxErr);
  }
  let ast = null;
  try {
    ast = acorn.parse(source, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowHashBang: true,
    });
  } catch (parseErr) {
    const msg = parseErr instanceof Error ? parseErr.message : String(parseErr);
    if (!violations.some((v) => v.startsWith('SYNTAX_ERROR:'))) {
      violations.push(`SYNTAX_ERROR:${msg}`);
    }
  }
  if (ast) {
    scanSafetyAst(ast, violations);
  }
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
  writeFileAtomicSafe(userscriptPath, userscriptSource, 'utf8');
  writeFileAtomicSafe(metaPath, metaSource, 'utf8');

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
  writeFileAtomicSafe(buildManifestPath, `${JSON.stringify(buildManifest, null, 2)}\n`, 'utf8');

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
