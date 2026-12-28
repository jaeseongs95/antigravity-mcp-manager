/**
 * Optional Veridger test-case annotation adapter (`test/helpers/veridger-adapter.mjs`).
 *
 * Uses `@jaeseongs95/veridger-test-adapter` when installed from the configured registry, and
 * falls back cleanly to a zero-dependency pass-through when running `npm test` on public
 * clones or fork PRs where the optional package is unavailable.
 */

let sdk = null;
try {
  sdk = await import('@jaeseongs95/veridger-test-adapter/veridger-sdk.js');
} catch (err) {
  if (err?.code !== 'ERR_MODULE_NOT_FOUND') {
    throw err;
  }
}

export function veridgerKind(kind) {
  if (sdk && typeof sdk.veridgerKind === 'function') {
    return sdk.veridgerKind(kind);
  }
  return undefined;
}

export function veridgerCase(caseIds, fn) {
  if (sdk && typeof sdk.veridgerCase === 'function') {
    return sdk.veridgerCase(caseIds, fn);
  }
  if (typeof fn !== 'function') {
    throw new TypeError('veridgerCase requires a test callback function as its second argument');
  }
  return fn;
}
