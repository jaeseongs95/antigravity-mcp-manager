/**
 * Safe Static DOM Builder & Allowlisted Attribute Helpers (`src/adapters/antigravity/renderer/native-panel-dom.mjs`).
 *
 * SOLID Boundaries:
 * - SRP: Enforces closed literal element creation, allowlisted attributes, safe URL validation,
 *   and zero-HTML-sink DOM assembly compliant with Extenra v6.1.0 `AnalyzerPolicyV1`.
 */

import { RAW_URL_FORBIDDEN_CHAR_RE } from '../../../core/validator.mjs';
import { normalizeSafeOAuthUrl } from './host-config-store.mjs';

const _ObjectHasOwn = Object.hasOwn;
const _MapProtoGet = Map.prototype.get;
const _ReflectApply = Reflect.apply;

export const NATIVE_PANEL_ATTR = 'data-agy-mcp-native-panel';

function isSafeHttpsUrlCandidate(trimmed) {
  if (RAW_URL_FORBIDDEN_CHAR_RE.test(trimmed)) return false;
  const parsed = URL.parse(trimmed);
  return Boolean(parsed && parsed.protocol === 'https:' && !parsed.username && !parsed.password);
}

/**
 * Normalizes an HTTPS-only URL without embedded credentials or forbidden control/whitespace chars, returning `null` otherwise.
 *
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function normalizeSafeHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl || RAW_URL_FORBIDDEN_CHAR_RE.test(rawUrl)) return null;
  if (!isSafeHttpsUrlCandidate(rawUrl)) return null;
  const parsed = URL.parse(rawUrl);
  if (parsed && parsed.protocol === 'https:') {
    return parsed.href;
  }
  return null;
}

/**
 * Returns `true` when a keyboard event occurred during IME composition.
 *
 * @param {KeyboardEvent | Record<string, unknown> | null | undefined} event
 * @returns {boolean}
 */
export function isImeComposing(event) {
  return Boolean(event && (event.isComposing === true || event.keyCode === 229));
}

function setLiteralDataOrAriaAttr(node, key, attrVal) {
  switch (key) {
    case 'data-testid': node.setAttribute('data-testid', attrVal); return true;
    case 'data-secret-input': node.setAttribute('data-secret-input', attrVal); return true;
    case 'data-kv-key-input': node.setAttribute('data-kv-key-input', attrVal); return true;
    case 'data-kv-row-idx': node.setAttribute('data-kv-row-idx', attrVal); return true;
    case 'data-agy-mcp-native-panel': node.setAttribute('data-agy-mcp-native-panel', attrVal); return true;
    case 'data-agy-mcp-surface': node.setAttribute('data-agy-mcp-surface', attrVal); return true;
    case 'data-agy-mcp-inline': node.setAttribute('data-agy-mcp-inline', attrVal); return true;
    case 'data-agy-mcp-lang': node.setAttribute('data-agy-mcp-lang', attrVal); return true;
    case 'data-agy-mcp-lang-btn': node.setAttribute('data-agy-mcp-lang-btn', attrVal); return true;
    case 'data-agy-mcp-mode': node.setAttribute('data-agy-mcp-mode', attrVal); return true;
    case 'data-agy-mcp-theme': node.setAttribute('data-agy-mcp-theme', attrVal); return true;
    case 'aria-busy': node.setAttribute('aria-busy', attrVal); return true;
    case 'aria-controls': node.setAttribute('aria-controls', attrVal); return true;
    case 'aria-describedby': node.setAttribute('aria-describedby', attrVal); return true;
    case 'aria-invalid': node.setAttribute('aria-invalid', attrVal); return true;
    case 'aria-label': node.setAttribute('aria-label', attrVal); return true;
    case 'aria-labelledby': node.setAttribute('aria-labelledby', attrVal); return true;
    case 'aria-live': node.setAttribute('aria-live', attrVal); return true;
    case 'aria-modal': node.setAttribute('aria-modal', attrVal); return true;
    case 'aria-pressed': node.setAttribute('aria-pressed', attrVal); return true;
    case 'aria-selected': node.setAttribute('aria-selected', attrVal); return true;
    default: return false;
  }
}

/**
 * Sets a DOM attribute strictly through a closed literal allowlist, blocking unknown attributes,
 * event-handler attributes, and unsafe `href` schemes while keeping every `setAttribute` sink
 * statically verifiable by Extenra v6.1.0 `AnalyzerPolicyV1` cross-module AST analysis.
 *
 * @param {{ setAttribute: (name: string, value: string) => void }} node
 * @param {string} key
 * @param {string} attrVal
 * @returns {boolean}
 */
export function setSafeElementAttr(node, key, attrVal) {
  if (!node || typeof node.setAttribute !== 'function' || typeof key !== 'string' || !key) {
    return false;
  }
  const safeVal = String(attrVal ?? '');
  if (setLiteralDataOrAriaAttr(node, key, safeVal)) {
    return true;
  }
  switch (key) {
    case 'accept': node.setAttribute('accept', safeVal); return true;
    case 'autocomplete': node.setAttribute('autocomplete', safeVal); return true;
    case 'for': node.setAttribute('for', safeVal); return true;
    case 'id': node.setAttribute('id', safeVal); return true;
    case 'placeholder': node.setAttribute('placeholder', safeVal); return true;
    case 'rel': node.setAttribute('rel', safeVal); return true;
    case 'role': node.setAttribute('role', safeVal); return true;
    case 'rows': node.setAttribute('rows', safeVal); return true;
    case 'selected': node.setAttribute('selected', safeVal); return true;
    case 'spellcheck': node.setAttribute('spellcheck', safeVal); return true;
    case 'tabindex': node.setAttribute('tabindex', safeVal); return true;
    case 'target': node.setAttribute('target', safeVal); return true;
    case 'title': node.setAttribute('title', safeVal); return true;
    case 'type': node.setAttribute('type', safeVal); return true;
    case 'href': {
      if (!normalizeSafeOAuthUrl(safeVal)) return false;
      const parsedHref = URL.parse(safeVal);
      if (!parsedHref) return false;
      node.setAttribute('href', parsedHref.href);
      return true;
    }
    default:
      return false;
  }
}

function isAttrPresent(val) {
  return val !== undefined && val !== null && val !== false;
}

function formatAttrValue(val) {
  return val === true ? '' : String(val);
}

/**
 * Creates a fixed-arity `el(tag, props, ...)` DOM element factory bound to `doc`.
 * Mutates the newly created `node` directly inside `el` without forwarding `doc` or `node`
 * through helper parameters, keeping `AnalyzerPolicyV1` cross-module container tracking exact.
 *
 * @param {Document} doc
 * @returns {(tag: string, props?: Record<string, unknown> | null, c1?: unknown, c2?: unknown, c3?: unknown, c4?: unknown, c5?: unknown, c6?: unknown, c7?: unknown, c8?: unknown) => Element}
 */
export function createDomBuilder(doc) {
  return function el(tag, props, c1, c2, c3, c4, c5, c6, c7, c8) {
    let node;
    switch (tag) {
      case 'a': node = doc.createElement('a'); break;
      case 'button': node = doc.createElement('button'); break;
      case 'div': node = doc.createElement('div'); break;
      case 'fieldset': node = doc.createElement('fieldset'); break;
      case 'h1': node = doc.createElement('h1'); break;
      case 'h2': node = doc.createElement('h2'); break;
      case 'header': node = doc.createElement('header'); break;
      case 'input': node = doc.createElement('input'); break;
      case 'label': node = doc.createElement('label'); break;
      case 'legend': node = doc.createElement('legend'); break;
      case 'option': node = doc.createElement('option'); break;
      case 'section': node = doc.createElement('section'); break;
      case 'select': node = doc.createElement('select'); break;
      case 'span': node = doc.createElement('span'); break;
      case 'strong': node = doc.createElement('strong'); break;
      case 'textarea': node = doc.createElement('textarea'); break;
      default: throw new Error(`ERR_FORBIDDEN_DOM_TAG:${String(tag)}`);
    }

    let deferredValue;
    if (props && typeof props === 'object') {
      const ownMap = new Map(Object.entries(props));
      const own = (k) => _ReflectApply(_MapProtoGet, ownMap, [k]);
      const className = own('className');
      const value = own('value');
      const checked = own('checked');
      const disabled = own('disabled');
      const dataset = own('dataset');
      if (isAttrPresent(className)) node.className = String(className);
      if (isAttrPresent(value)) deferredValue = String(value);
      if (isAttrPresent(checked)) node.checked = Boolean(checked);
      if (isAttrPresent(disabled)) node.disabled = Boolean(disabled);
      if (dataset && typeof dataset === 'object') {
        if (_ObjectHasOwn(dataset, 'testid') && dataset.testid !== undefined && dataset.testid !== null) {
          node.setAttribute('data-testid', String(dataset.testid));
        }
        if (_ObjectHasOwn(dataset, 'secretInput') && dataset.secretInput !== undefined && dataset.secretInput !== null) {
          node.setAttribute('data-secret-input', String(dataset.secretInput));
        }
        if (_ObjectHasOwn(dataset, 'kvKeyInput') && dataset.kvKeyInput !== undefined && dataset.kvKeyInput !== null) {
          node.setAttribute('data-kv-key-input', String(dataset.kvKeyInput));
        }
        if (_ObjectHasOwn(dataset, 'kvRowIdx') && dataset.kvRowIdx !== undefined && dataset.kvRowIdx !== null) {
          node.setAttribute('data-kv-row-idx', String(dataset.kvRowIdx));
        }
      }
      if (isAttrPresent(own('accept'))) node.setAttribute('accept', formatAttrValue(own('accept')));
      if (isAttrPresent(own('autocomplete'))) node.setAttribute('autocomplete', formatAttrValue(own('autocomplete')));
      if (isAttrPresent(own('for'))) node.setAttribute('for', formatAttrValue(own('for')));
      if (isAttrPresent(own('id'))) node.setAttribute('id', formatAttrValue(own('id')));
      if (isAttrPresent(own('placeholder'))) node.setAttribute('placeholder', formatAttrValue(own('placeholder')));
      if (isAttrPresent(own('rel'))) node.setAttribute('rel', formatAttrValue(own('rel')));
      if (isAttrPresent(own('role'))) node.setAttribute('role', formatAttrValue(own('role')));
      if (isAttrPresent(own('rows'))) node.setAttribute('rows', formatAttrValue(own('rows')));
      if (isAttrPresent(own('selected'))) node.setAttribute('selected', formatAttrValue(own('selected')));
      if (isAttrPresent(own('spellcheck'))) node.setAttribute('spellcheck', formatAttrValue(own('spellcheck')));
      if (isAttrPresent(own('tabindex'))) node.setAttribute('tabindex', formatAttrValue(own('tabindex')));
      if (isAttrPresent(own('target'))) node.setAttribute('target', formatAttrValue(own('target')));
      if (isAttrPresent(own('title'))) node.setAttribute('title', formatAttrValue(own('title')));
      if (isAttrPresent(own('type'))) node.setAttribute('type', formatAttrValue(own('type')));
      if (isAttrPresent(own('data-testid'))) node.setAttribute('data-testid', formatAttrValue(own('data-testid')));
      if (isAttrPresent(own('data-secret-input'))) node.setAttribute('data-secret-input', formatAttrValue(own('data-secret-input')));
      if (isAttrPresent(own('data-kv-key-input'))) node.setAttribute('data-kv-key-input', formatAttrValue(own('data-kv-key-input')));
      if (isAttrPresent(own('data-kv-row-idx'))) node.setAttribute('data-kv-row-idx', formatAttrValue(own('data-kv-row-idx')));
      if (isAttrPresent(own('data-agy-mcp-native-panel'))) node.setAttribute('data-agy-mcp-native-panel', formatAttrValue(own('data-agy-mcp-native-panel')));
      if (isAttrPresent(own('data-agy-mcp-surface'))) node.setAttribute('data-agy-mcp-surface', formatAttrValue(own('data-agy-mcp-surface')));
      if (isAttrPresent(own('data-agy-mcp-inline'))) node.setAttribute('data-agy-mcp-inline', formatAttrValue(own('data-agy-mcp-inline')));
      if (isAttrPresent(own('data-agy-mcp-lang'))) node.setAttribute('data-agy-mcp-lang', formatAttrValue(own('data-agy-mcp-lang')));
      if (isAttrPresent(own('data-agy-mcp-lang-btn'))) node.setAttribute('data-agy-mcp-lang-btn', formatAttrValue(own('data-agy-mcp-lang-btn')));
      if (isAttrPresent(own('data-agy-mcp-mode'))) node.setAttribute('data-agy-mcp-mode', formatAttrValue(own('data-agy-mcp-mode')));
      if (isAttrPresent(own('data-agy-mcp-theme'))) node.setAttribute('data-agy-mcp-theme', formatAttrValue(own('data-agy-mcp-theme')));
      if (isAttrPresent(own('aria-busy'))) node.setAttribute('aria-busy', formatAttrValue(own('aria-busy')));
      if (isAttrPresent(own('aria-controls'))) node.setAttribute('aria-controls', formatAttrValue(own('aria-controls')));
      if (isAttrPresent(own('aria-describedby'))) node.setAttribute('aria-describedby', formatAttrValue(own('aria-describedby')));
      if (isAttrPresent(own('aria-invalid'))) node.setAttribute('aria-invalid', formatAttrValue(own('aria-invalid')));
      if (isAttrPresent(own('aria-label'))) node.setAttribute('aria-label', formatAttrValue(own('aria-label')));
      if (isAttrPresent(own('aria-labelledby'))) node.setAttribute('aria-labelledby', formatAttrValue(own('aria-labelledby')));
      if (isAttrPresent(own('aria-live'))) node.setAttribute('aria-live', formatAttrValue(own('aria-live')));
      if (isAttrPresent(own('aria-modal'))) node.setAttribute('aria-modal', formatAttrValue(own('aria-modal')));
      if (isAttrPresent(own('aria-pressed'))) node.setAttribute('aria-pressed', formatAttrValue(own('aria-pressed')));
      if (isAttrPresent(own('aria-selected'))) node.setAttribute('aria-selected', formatAttrValue(own('aria-selected')));
    }

    const hasOnlyFirstString =
      typeof c1 === 'string' &&
      c2 === undefined &&
      c3 === undefined &&
      c4 === undefined &&
      c5 === undefined &&
      c6 === undefined &&
      c7 === undefined &&
      c8 === undefined &&
      typeof doc.createTextNode !== 'function';
    if (hasOnlyFirstString) {
      node.textContent = c1;
    } else {
      const childSlots = [c1, c2, c3, c4, c5, c6, c7, c8];
      for (const child of childSlots) {
        if (child === null || child === undefined || child === false) continue;
        if (Array.isArray(child)) {
          for (const item of child) {
            if (item === null || item === undefined || item === false) continue;
            if (typeof item === 'string') {
              if (typeof doc.createTextNode === 'function') {
                node.appendChild(doc.createTextNode(item));
              } else {
                const span = doc.createElement('span');
                span.textContent = item;
                node.appendChild(span);
              }
            } else {
              node.appendChild(item);
            }
          }
        } else if (typeof child === 'string') {
          if (typeof doc.createTextNode === 'function') {
            node.appendChild(doc.createTextNode(child));
          } else {
            const span = doc.createElement('span');
            span.textContent = child;
            node.appendChild(span);
          }
        } else {
          node.appendChild(child);
        }
      }
    }
    if (deferredValue !== undefined) {
      node.value = deferredValue;
    }
    return node;
  };
}
