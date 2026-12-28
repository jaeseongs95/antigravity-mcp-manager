/**
 * Safe Static DOM Builder & Allowlisted Attribute Helpers (`src/adapters/antigravity/renderer/native-panel-dom.mjs`).
 *
 * SOLID Boundaries:
 * - SRP: Enforces closed literal element creation, allowlisted attributes, safe URL validation,
 *   and zero-HTML-sink DOM assembly compliant with Extenra v6.1.0 `AnalyzerPolicyV1`.
 */

import { normalizeSafeOAuthUrl } from './host-config-store.mjs';

export const NATIVE_PANEL_ATTR = 'data-agy-mcp-native-panel';

function isSafeHttpsUrlCandidate(trimmed) {
  const parsed = URL.parse(trimmed);
  return Boolean(parsed && parsed.protocol === 'https:' && !parsed.username && !parsed.password);
}

/**
 * Normalizes an HTTPS-only URL without embedded credentials, returning `null` otherwise.
 *
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function normalizeSafeHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || !isSafeHttpsUrlCandidate(trimmed)) return null;
  const parsed = URL.parse(trimmed);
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
    if (props) {
      if (isAttrPresent(props.className)) node.className = String(props.className);
      if (isAttrPresent(props.value)) deferredValue = String(props.value);
      if (isAttrPresent(props.checked)) node.checked = Boolean(props.checked);
      if (isAttrPresent(props.disabled)) node.disabled = Boolean(props.disabled);
      if (props.dataset && typeof props.dataset === 'object') {
        if (props.dataset.testid !== undefined && props.dataset.testid !== null) {
          node.setAttribute('data-testid', String(props.dataset.testid));
        }
        if (props.dataset.secretInput !== undefined && props.dataset.secretInput !== null) {
          node.setAttribute('data-secret-input', String(props.dataset.secretInput));
        }
      }
      if (isAttrPresent(props.accept)) node.setAttribute('accept', formatAttrValue(props.accept));
      if (isAttrPresent(props.autocomplete)) node.setAttribute('autocomplete', formatAttrValue(props.autocomplete));
      if (isAttrPresent(props.for)) node.setAttribute('for', formatAttrValue(props.for));
      if (isAttrPresent(props.id)) node.setAttribute('id', formatAttrValue(props.id));
      if (isAttrPresent(props.placeholder)) node.setAttribute('placeholder', formatAttrValue(props.placeholder));
      if (isAttrPresent(props.rel)) node.setAttribute('rel', formatAttrValue(props.rel));
      if (isAttrPresent(props.role)) node.setAttribute('role', formatAttrValue(props.role));
      if (isAttrPresent(props.rows)) node.setAttribute('rows', formatAttrValue(props.rows));
      if (isAttrPresent(props.selected)) node.setAttribute('selected', formatAttrValue(props.selected));
      if (isAttrPresent(props.spellcheck)) node.setAttribute('spellcheck', formatAttrValue(props.spellcheck));
      if (isAttrPresent(props.tabindex)) node.setAttribute('tabindex', formatAttrValue(props.tabindex));
      if (isAttrPresent(props.target)) node.setAttribute('target', formatAttrValue(props.target));
      if (isAttrPresent(props.title)) node.setAttribute('title', formatAttrValue(props.title));
      if (isAttrPresent(props.type)) node.setAttribute('type', formatAttrValue(props.type));
      if (isAttrPresent(props['data-testid'])) node.setAttribute('data-testid', formatAttrValue(props['data-testid']));
      if (isAttrPresent(props['data-secret-input'])) node.setAttribute('data-secret-input', formatAttrValue(props['data-secret-input']));
      if (isAttrPresent(props['data-agy-mcp-native-panel'])) node.setAttribute('data-agy-mcp-native-panel', formatAttrValue(props['data-agy-mcp-native-panel']));
      if (isAttrPresent(props['data-agy-mcp-surface'])) node.setAttribute('data-agy-mcp-surface', formatAttrValue(props['data-agy-mcp-surface']));
      if (isAttrPresent(props['data-agy-mcp-inline'])) node.setAttribute('data-agy-mcp-inline', formatAttrValue(props['data-agy-mcp-inline']));
      if (isAttrPresent(props['data-agy-mcp-lang'])) node.setAttribute('data-agy-mcp-lang', formatAttrValue(props['data-agy-mcp-lang']));
      if (isAttrPresent(props['data-agy-mcp-lang-btn'])) node.setAttribute('data-agy-mcp-lang-btn', formatAttrValue(props['data-agy-mcp-lang-btn']));
      if (isAttrPresent(props['data-agy-mcp-mode'])) node.setAttribute('data-agy-mcp-mode', formatAttrValue(props['data-agy-mcp-mode']));
      if (isAttrPresent(props['data-agy-mcp-theme'])) node.setAttribute('data-agy-mcp-theme', formatAttrValue(props['data-agy-mcp-theme']));
      if (isAttrPresent(props['aria-busy'])) node.setAttribute('aria-busy', formatAttrValue(props['aria-busy']));
      if (isAttrPresent(props['aria-controls'])) node.setAttribute('aria-controls', formatAttrValue(props['aria-controls']));
      if (isAttrPresent(props['aria-describedby'])) node.setAttribute('aria-describedby', formatAttrValue(props['aria-describedby']));
      if (isAttrPresent(props['aria-invalid'])) node.setAttribute('aria-invalid', formatAttrValue(props['aria-invalid']));
      if (isAttrPresent(props['aria-label'])) node.setAttribute('aria-label', formatAttrValue(props['aria-label']));
      if (isAttrPresent(props['aria-labelledby'])) node.setAttribute('aria-labelledby', formatAttrValue(props['aria-labelledby']));
      if (isAttrPresent(props['aria-live'])) node.setAttribute('aria-live', formatAttrValue(props['aria-live']));
      if (isAttrPresent(props['aria-modal'])) node.setAttribute('aria-modal', formatAttrValue(props['aria-modal']));
      if (isAttrPresent(props['aria-pressed'])) node.setAttribute('aria-pressed', formatAttrValue(props['aria-pressed']));
      if (isAttrPresent(props['aria-selected'])) node.setAttribute('aria-selected', formatAttrValue(props['aria-selected']));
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
