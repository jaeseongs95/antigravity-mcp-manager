/**
 * Shared Headless Chromium/Edge CDP Test Harness (`test/helpers/cdp-browser.mjs`).
 *
 * SOLID Responsibility (SRP):
 * - Single source of truth for locating Chromium/Edge, allocating ephemeral CDP ports,
 *   capturing stderr on launch failure, connecting CDP WebSocket sessions, and simulating
 *   Extenra (`extenra`, v6.1.0+) `AddonManifest.v4` + `AddonContextV3` browser host runtime contract
 *   (3-Tier UI, host header locale switcher `showLocaleSwitch` + dynamic `getTitle`/`setTitle`,
 *   `PlacementSpec` + mobile `<=640px` sheet, 17-primitive declarative schema incl. `segmented` +
 *   `handle.update`, `ctx.storage`, `ctx.configBridge`, `ctx.lifecycle.signal`, and minimal-permission
 *   ISP namespace gating).
 */

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { emitRemoteRegisterModulesSource, snapshotRendererBundle } from '../../scripts/build-userscript.mjs';

export function requireChromiumOrSkip(t) {
  const browserBin = findChromiumBinary();
  if (!browserBin || typeof WebSocket !== 'function') {
    if (process.env.CI === 'true') {
      throw new Error('Headless Chromium/Edge binary and global WebSocket must be available in CI — zero silent skips allowed');
    }
    t.skip('Headless Chromium/Edge binary or global WebSocket is unavailable on this host');
    return null;
  }
  return browserBin;
}

export function resolveExtenraKernelBundlePath(rootDir) {
  const sdkEnv = process.env.EXTENRA_SDK_PATH || process.env.ANTIGRAVITY_ADDONS_SDK_PATH;
  const candidates = [
    process.env.EXTENRA_ROOT,
    sdkEnv ? path.resolve(path.dirname(sdkEnv), '..', '..', '..') : null,
    rootDir ? path.resolve(rootDir, '..', 'extenra') : null,
    rootDir ? path.resolve(rootDir, '..', 'antigravity-addons') : null,
  ].filter(Boolean);
  for (const dir of candidates) {
    const bundlePath = path.join(dir, 'dist', 'runtime', 'renderer', 'kernel-bundle.cjs');
    if (fs.existsSync(bundlePath)) return bundlePath;
  }
  return null;
}

export function resolveExtenraTestHarnessPath(rootDir) {
  const sdkEnv = process.env.EXTENRA_SDK_PATH || process.env.ANTIGRAVITY_ADDONS_SDK_PATH;
  const candidates = [
    process.env.EXTENRA_ROOT,
    sdkEnv ? path.resolve(path.dirname(sdkEnv), '..', '..', '..') : null,
    rootDir ? path.resolve(rootDir, '..', 'extenra') : null,
    rootDir ? path.resolve(rootDir, '..', 'antigravity-addons') : null,
  ].filter(Boolean);
  for (const dir of candidates) {
    const harnessPath = path.join(dir, 'packages', 'sdk', 'dist', 'test-harness-browser.js');
    if (fs.existsSync(harnessPath)) return harnessPath;
  }
  return null;
}

export function requireExtenraTestHarnessOrSkip(t, rootDir) {
  const harnessPath = resolveExtenraTestHarnessPath(rootDir);
  if (!harnessPath) {
    if (process.env.CI === 'true') {
      throw new Error('Extenra packages/sdk/dist/test-harness-browser.js must be available in CI (set EXTENRA_ROOT) — zero silent skips allowed');
    }
    t.skip('Extenra test-harness-browser.js is not present in this checkout');
    return null;
  }
  return harnessPath;
}

export function requireExtenraKernelOrSkip(t, rootDir) {
  const bundlePath = resolveExtenraKernelBundlePath(rootDir);
  if (!bundlePath) {
    if (process.env.CI === 'true') {
      throw new Error('Extenra dist/runtime/renderer/kernel-bundle.cjs must be available in CI (set EXTENRA_ROOT) — zero silent skips allowed');
    }
    t.skip('Extenra kernel-bundle.cjs is not present in this checkout');
    return null;
  }
  return bundlePath;
}

export function buildExtenraKernelBootScript(
  manifest,
  {
    surface = 'desktop',
    locale = 'en-US',
    hostToken = 'extenra-cdp-host-token-v610',
    hasConfigBridge = surface === 'desktop',
    hasRemoteHostBridge = false,
    uiSectionTargets = {
      'customizations.mcp-servers.header': {
        headingTexts: ['MCP Servers', 'MCP 서버'],
      },
    },
  } = {}
) {
  const trustLevel = String(manifest.trustLevel || 'trusted');
  const cbScopes =
    hasConfigBridge && Array.isArray(manifest.permissions?.configBridge?.scopes)
      ? manifest.permissions.configBridge.scopes
      : [];
  return `(function () {
    'use strict';
    const manifest = ${JSON.stringify(manifest)};
    const hostToken = ${JSON.stringify(hostToken)};
    const surface = ${JSON.stringify(surface)};
    const hasConfigBridge = ${JSON.stringify(Boolean(hasConfigBridge))};
    const hasRemoteHostBridge = ${JSON.stringify(Boolean(hasRemoteHostBridge))};
    const kernel = window.__addonHostKernel;
    const bridgeOverride = window.__TEST_V3_CONFIG_BRIDGE__ || null;
    const hostBridge = {
      docGenId: 1,
      profileId: surface === 'remote-web' ? 'antigravity-remote-web' : 'antigravity',
      setPortalClaim() {},
      saveSettings() { return Promise.resolve({ ok: true, snapshot: null }); },
      reportError() {},
      ping() { return Promise.resolve({ ok: true }); },
      getRemoteBridgeStatus() { return { connected: hasRemoteHostBridge }; },
      readConfigScope(_pid, scopeId) {
        if (bridgeOverride && typeof bridgeOverride.read === 'function') {
          return Promise.resolve(bridgeOverride.read(scopeId));
        }
        return Promise.resolve({ ok: true, scopeId, status: 'missing', data: null, rawText: null, sha256: null });
      },
      writeConfigScope(_pid, scopeId, nextDataOrRawJson, opts) {
        if (bridgeOverride && typeof bridgeOverride.write === 'function') {
          return Promise.resolve(bridgeOverride.write(scopeId, nextDataOrRawJson, opts));
        }
        return Promise.resolve({ ok: true, currentSha256: 'sha-written' });
      },
      refreshConfigScope(_pid, scopeId) {
        if (bridgeOverride && typeof bridgeOverride.refresh === 'function') {
          return Promise.resolve(bridgeOverride.refresh(scopeId));
        }
        return Promise.resolve({ ok: true, hostRefreshed: true });
      },
    };
    const bootRes = kernel.boot({
      docGenId: 1,
      hostToken,
      hostProfileId: surface === 'remote-web' ? 'antigravity-remote-web' : 'antigravity',
      surface,
      hostBridge,
      uiSectionTargets: ${JSON.stringify(uiSectionTargets)},
    });
    kernel.setHostLocale(${JSON.stringify(locale)}, hostToken);
    const pluginMeta = {
      pluginId: manifest.pluginId,
      displayName: manifest.displayName,
      version: manifest.version,
      schemaVersion: 4,
      apiVersion: 3,
      sourceSchemaVersion: 4,
      trustLevel: ${JSON.stringify(trustLevel)},
      hasSettingsBridge: false,
      hasConfigBridge,
      hasRemoteHostBridge,
      configScopes: ${JSON.stringify(cbScopes)},
      permissions: manifest.permissions,
      uiSlots: [],
      isolation: {},
    };
    const staged = kernel.stagePluginHandle(pluginMeta, hostToken, null);
    const harness =
      window.ExtenraTestHarness && typeof window.ExtenraTestHarness.createKernelTestHarness === 'function'
        ? window.ExtenraTestHarness.createKernelTestHarness(kernel, hostToken)
        : null;
    window.__EXTENRA_TEST__ = { bootRes, kernel, harness, hostToken, runNonce: staged.runNonce, pluginId: manifest.pluginId };
  })();`;
}

/**
 * Builds an inline browser script that loads the modular `AddonManifest.v4` `bundle/renderer/**`
 * either via Extenra v6.1.0 `kernel.runStagedModuleBundle` (`mode: 'kernel'`) or via a lightweight
 * CommonJS module loader targeting `window.__antigravityAddonHost` (`mode: 'harness'`).
 *
 * @param {string} rootDir
 * @param {{ mode?: 'kernel' | 'harness' }} [options]
 * @returns {string}
 */
export function buildModularRendererBrowserScript(rootDir, { mode = 'kernel' } = {}) {
  const realRoot = fs.realpathSync(rootDir);
  const manifest = JSON.parse(fs.readFileSync(path.join(realRoot, 'addon-manifest.json'), 'utf8'));
  const snap = snapshotRendererBundle(realRoot, manifest.entry?.rendererBundle);
  const registerModulesSrc = emitRemoteRegisterModulesSource(snap.files);
  if (mode === 'kernel') {
    return `(function () {
  'use strict';
  const t = window.__EXTENRA_TEST__;
  if (!t || !t.kernel || typeof t.kernel.runStagedModuleBundle !== 'function') {
    throw new Error('ERR_MISSING_EXTENRA_KERNEL_V6');
  }
  const baseRegister = ${registerModulesSrc};
  const wrappedRegister = function(__defineJs, __defineJson) {
    baseRegister(__defineJs, __defineJson);
    __defineJs('__cdp_test_entry__.js', function(module, exports, require) {
      'use strict';
      const activate = require('./' + ${JSON.stringify(snap.entryKey)});
      module.exports = function(ctx) {
        if (window.__EXTENRA_TEST__) {
          window.__EXTENRA_TEST__.ctx = ctx;
          window.__EXTENRA_TEST__.lastCanvasEl = null;
          window.__EXTENRA_TEST__.exportedFiles = [];
          window.__EXTENRA_TEST__.copiedTexts = [];
        }
        const wrappedUi = Object.freeze(Object.assign({}, ctx.ui, {
          openModal: function(opts) {
            const handle = ctx.ui.openModal(opts);
            if (handle && handle.bodyEl && window.__EXTENRA_TEST__) {
              window.__EXTENRA_TEST__.lastCanvasEl = handle.bodyEl;
            }
            return handle;
          },
          registerSettingsPage: function(spec) {
            if (!spec || typeof spec.render !== 'function') return ctx.ui.registerSettingsPage(spec);
            return ctx.ui.registerSettingsPage(Object.assign({}, spec, {
              render: function(canvasRoot, handle) {
                if (window.__EXTENRA_TEST__) window.__EXTENRA_TEST__.lastCanvasEl = canvasRoot;
                return spec.render(canvasRoot, handle);
              },
            }));
          },
        }));
        const wrappedFiles = ctx.files
          ? Object.freeze(Object.assign({}, ctx.files, {
              exportText: typeof ctx.files.exportText === 'function'
                ? async function(opts) {
                    const res = await ctx.files.exportText(opts);
                    if (window.__EXTENRA_TEST__ && opts) {
                      window.__EXTENRA_TEST__.exportedFiles.push({
                        filename: String(opts.filename || ''),
                        content: String(opts.content ?? ''),
                        mimeType: String(opts.mimeType || ''),
                        ok: Boolean(res?.ok),
                      });
                    }
                    return res;
                  }
                : undefined,
            }))
          : ctx.files;
        const wrappedClipboard = ctx.clipboard
          ? Object.freeze(Object.assign({}, ctx.clipboard, {
              writeText: typeof ctx.clipboard.writeText === 'function'
                ? async function(text) {
                    const res = await ctx.clipboard.writeText(text);
                    if (window.__EXTENRA_TEST__) {
                      window.__EXTENRA_TEST__.copiedTexts.push(String(text ?? ''));
                    }
                    return res;
                  }
                : undefined,
            }))
          : ctx.clipboard;
        const wrappedCtx = Object.freeze(Object.assign({}, ctx, {
          ui: wrappedUi,
          files: wrappedFiles,
          clipboard: wrappedClipboard,
        }));
        return activate(wrappedCtx);
      };
    });
  };
  const res = t.kernel.runStagedModuleBundle(t.runNonce, wrappedRegister, '__cdp_test_entry__.js');
  if (res && res.ok === false) {
    throw new Error('ERR_KERNEL_RUN_STAGED_BUNDLE_FAILED:' + String(res.reason || res.error || 'UNKNOWN'));
  }
})();
`;
  }
  return `(function () {
  'use strict';
  const jsFactories = new Map();
  const jsonSources = new Map();
  const cache = new Map();
  const registerModules = ${registerModulesSrc};
  registerModules(
    function (key, fn) { jsFactories.set(key, fn); },
    function (key, rawJson) { jsonSources.set(key, rawJson); }
  );
  function resolveKey(fromKey, spec) {
    const baseParts = fromKey.split('/').slice(0, -1);
    const relParts = String(spec || '').split('/');
    const out = baseParts.slice();
    for (const seg of relParts) {
      if (!seg || seg === '.') continue;
      if (seg === '..') out.pop();
      else out.push(seg);
    }
    return out.join('/');
  }
  function loadModule(key) {
    if (cache.has(key)) return cache.get(key).exports;
    if (jsonSources.has(key)) {
      const parsed = JSON.parse(jsonSources.get(key));
      const rec = { exports: parsed };
      cache.set(key, rec);
      return parsed;
    }
    const factory = jsFactories.get(key);
    if (!factory) throw new Error('ERR_MODULE_NOT_FOUND:' + key);
    const mod = { exports: {} };
    cache.set(key, mod);
    factory(mod, mod.exports, function (spec) { return loadModule(resolveKey(key, spec)); });
    return mod.exports;
  }
  const activate = loadModule(${JSON.stringify(snap.entryKey)});
  const ctx =
    (typeof addonHost !== 'undefined' && addonHost) ||
    window.__TEST_ADDON_CTX_V3__ ||
    window.__antigravityAddonHost ||
    window.__EXTENRA_TEST__?.ctx;
  if (typeof activate === 'function') activate(ctx);
})();
`;
}

export function findChromiumBinary() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ];
  for (const bin of candidates) {
    if (path.isAbsolute(bin) && fs.existsSync(bin)) return bin;
  }
  return null;
}

export function getFreeTcpPort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

export async function waitUntil(fn, timeoutMs = 8000, intervalMs = 40) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return Boolean(await fn());
}

export async function launchCdpSession({
  browserBin,
  profileDir,
  iframeOrigin = null,
  startupTimeoutMs = 30000,
}) {
  const cdpPort = await getFreeTcpPort();
  const stderrChunks = [];
  const browser = spawn(
    browserBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-extensions',
      '--disable-background-networking',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
  browser.stderr?.on('data', (chunk) => {
    if (stderrChunks.length < 20) stderrChunks.push(String(chunk));
  });

  let ws = null;
  const close = async () => {
    if (ws) {
      try {
        ws.close();
      } catch {}
      ws = null;
    }
    try {
      browser.kill();
    } catch {}
    await new Promise((resolve) => {
      if (browser.exitCode !== null) return resolve();
      const timer = setTimeout(resolve, 3000);
      browser.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  };

  try {
    let wsUrl = null;
    await waitUntil(
      async () => {
        if (browser.exitCode !== null) return true;
        try {
          const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
          if (res.ok) {
            const targets = await res.json();
            const page = targets.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
            if (page) {
              wsUrl = page.webSocketDebuggerUrl;
              return true;
            }
          }
        } catch {}
        return false;
      },
      startupTimeoutMs,
      100
    );

    if (!wsUrl) {
      const stderrText = stderrChunks.join('').trim().slice(0, 600);
      throw new Error(
        `Headless browser did not expose CDP target on port ${cdpPort} (exitCode=${browser.exitCode}): ${stderrText || 'no stderr'}`
      );
    }

    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    let seq = 0;
    const pending = new Map();
    const exceptions = [];
    let iframeSessionId = null;
    let iframeContextId = null;

    const cdp = (method, params = {}, sessionId = undefined) =>
      new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
      });

    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Target.attachedToTarget') {
        const info = msg.params?.targetInfo;
        const sid = msg.params?.sessionId;
        if (sid && info && (info.type === 'iframe' || (iframeOrigin && String(info.url || '').startsWith(iframeOrigin)))) {
          iframeSessionId = sid;
          void cdp('Runtime.enable', {}, sid).catch(() => {});
        }
      } else if (msg.method === 'Runtime.executionContextCreated') {
        const ctx = msg.params?.context;
        if (iframeOrigin && ctx && ctx.origin === iframeOrigin && ctx.auxData?.isDefault) {
          iframeContextId = ctx.id;
        }
      } else if (msg.method === 'Runtime.exceptionThrown') {
        exceptions.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
      }
    });

    const evalMain = async (expression) => {
      const res = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      }
      return res.result?.value;
    };

    const evalIframe = async (expression) => {
      if (iframeSessionId) {
        const res = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, iframeSessionId);
        if (res.exceptionDetails) {
          throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
        }
        return res.result?.value;
      }
      const res = await cdp('Runtime.evaluate', {
        contextId: iframeContextId,
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      }
      return res.result?.value;
    };

    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });

    return {
      cdp,
      evalMain,
      evalIframe,
      hasIframe: () => Boolean(iframeSessionId || iframeContextId),
      exceptions,
      close,
    };
  } catch (err) {
    await close();
    throw err;
  }
}
