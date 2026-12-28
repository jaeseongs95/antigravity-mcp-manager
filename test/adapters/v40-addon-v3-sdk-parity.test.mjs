import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { assembleRendererBundle } from '../../scripts/build-renderer.mjs';
import { createHostRuntime, LANG_STORAGE_KEY } from '../../src/adapters/antigravity/renderer/host-runtime.mjs';
import { V3_IDS, createMcpV3Shell } from '../../src/adapters/antigravity/renderer/mcp-v3-shell.mjs';
import {
  buildModularRendererBrowserScript,
  findChromiumBinary,
  launchCdpSession,
  requireExtenraTestHarnessOrSkip,
  waitUntil,
} from '../helpers/cdp-browser.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('INT');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'addon-manifest.json');
const require = createRequire(import.meta.url);
const IS_CI = process.env.CI === 'true';

function resolveExtenraRoot() {
  const sdkEnv = process.env.EXTENRA_SDK_PATH || process.env.ANTIGRAVITY_ADDONS_SDK_PATH;
  const candidates = [
    process.env.EXTENRA_ROOT,
    sdkEnv ? path.resolve(path.dirname(sdkEnv), '..', '..', '..') : null,
    path.resolve(ROOT_DIR, '..', 'extenra'),
    path.resolve(ROOT_DIR, '..', 'antigravity-addons'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'packages', 'sdk', 'src', 'index.js'))) {
      return dir;
    }
  }
  return null;
}

function loadAddonHostSdk() {
  const extenraRoot = resolveExtenraRoot();
  const candidates = [
    process.env.EXTENRA_SDK_PATH,
    process.env.ANTIGRAVITY_ADDONS_SDK_PATH,
    extenraRoot ? path.join(extenraRoot, 'packages', 'sdk', 'src', 'index.js') : null,
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return require(candidate);
    }
  }
  return null;
}

function resolveExtenraKernelBundlePath() {
  const extenraRoot = resolveExtenraRoot();
  if (!extenraRoot) return null;
  const bundlePath = path.join(extenraRoot, 'dist', 'runtime', 'renderer', 'kernel-bundle.cjs');
  return fs.existsSync(bundlePath) ? bundlePath : null;
}

function loadExtenraHostProfiles() {
  const extenraRoot = resolveExtenraRoot() || path.resolve(ROOT_DIR, '..', 'extenra');
  const desktopProfilePath = path.join(extenraRoot, 'src', 'profiles', 'antigravity.js');
  const remoteProfilePath = path.join(extenraRoot, 'src', 'profiles', 'antigravity-remote-web.js');
  const fallbackTarget = {
    'customizations.mcp-servers.header': {
      excludeAncestorSelectors: ['[data-testid="conversation-view"]', '[data-testid="conversation-list-sidebar"]'],
      headingTexts: ['MCP Servers', 'MCP 서버'],
      requireSiblingActions: true,
    },
  };
  return {
    desktopTargets: fs.existsSync(desktopProfilePath)
      ? require(desktopProfilePath).ANTIGRAVITY_HOST_PROFILE.uiSectionTargets
      : fallbackTarget,
    remoteWebTargets: fs.existsSync(remoteProfilePath)
      ? require(remoteProfilePath).ANTIGRAVITY_REMOTE_WEB_PROFILE.uiSectionTargets
      : fallbackTarget,
  };
}

function mountSimulatedAntigravityMcpHeaderDom(doc) {
  // Decoy inside conversation-view MUST NEVER receive a mounted section action
  const convView = doc.createElement('div');
  convView.setAttribute('data-testid', 'conversation-view');
  const convRow = doc.createElement('div');
  const convLabel = doc.createElement('span');
  convLabel.textContent = 'MCP 서버';
  const convBtns = doc.createElement('div');
  const convCopy = doc.createElement('button');
  convCopy.textContent = 'Copy';
  convBtns.appendChild(convCopy);
  convRow.appendChild(convLabel);
  convRow.appendChild(convBtns);
  convView.appendChild(convRow);
  doc.body.appendChild(convView);

  // Real Antigravity v2.35.2 nested collapsible Customizations > Installed > MCP 서버 3 v header
  const page = doc.createElement('div');
  const headerRow = doc.createElement('div');
  headerRow.setAttribute('id', 'mcp-header-row');
  const leftWrap = doc.createElement('div');
  const toggleBtn = doc.createElement('button');
  const titleSpan = doc.createElement('span');
  titleSpan.textContent = 'MCP 서버';
  const countSpan = doc.createElement('span');
  countSpan.textContent = '3';
  const chevSvg = doc.createElement('svg');
  toggleBtn.appendChild(titleSpan);
  toggleBtn.appendChild(countSpan);
  toggleBtn.appendChild(chevSvg);
  leftWrap.appendChild(toggleBtn);

  const rightActions = doc.createElement('div');
  rightActions.setAttribute('id', 'mcp-right-actions');
  const cfgBtn = doc.createElement('button');
  cfgBtn.textContent = '설정';
  const addBtn = doc.createElement('button');
  addBtn.textContent = '+';
  rightActions.appendChild(cfgBtn);
  rightActions.appendChild(addBtn);
  headerRow.appendChild(leftWrap);
  headerRow.appendChild(rightActions);
  page.appendChild(headerRow);
  doc.body.appendChild(page);

  return { convBtns, rightActions, cfgBtn, addBtn };
}

function sleepWindow(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function drainEventLoopTicks(turns = 3) {
  for (let i = 0; i < turns; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function waitForCondition(predicate, description, timeoutMs = 4000, intervalMs = 15) {
  const ok = await waitUntil(predicate, timeoutMs, intervalMs);
  assert.equal(ok, true, `Timed out waiting for condition: ${description}`);
}

function runAssembledRendererInSdkHost(host, ctx) {
  const assembled = assembleRendererBundle({ rootDir: ROOT_DIR });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-sdk-bundle-'));
  const prevWinDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  try {
    fs.writeFileSync(path.join(tmpDir, 'package.json'), '{"type":"commonjs"}\n', 'utf8');
    for (const [relKey, buf] of assembled.files.entries()) {
      const target = path.join(tmpDir, ...relKey.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buf);
    }
    globalThis.window = host.win;
    globalThis.document = host.doc;
    const activate = require(path.join(tmpDir, 'index.js'));
    activate(ctx);
  } finally {
    if (prevWinDesc) Object.defineProperty(globalThis, 'window', prevWinDesc);
    else delete globalThis.window;
    if (prevDocDesc) Object.defineProperty(globalThis, 'document', prevDocDesc);
    else delete globalThis.document;
    for (const cacheKey of Object.keys(require.cache)) {
      if (cacheKey.startsWith(tmpDir)) {
        delete require.cache[cacheKey];
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test('NMCP-TC-037 (@extenra/sdk Desktop Parity): real createTestHost({ surface: "desktop" }) verifies minimal ISP permissions, real Antigravity nested MCP header DOM section action mount (no false positives), host header [한국어|EN] switch & dynamic getTitle/setTitle (zero duplicate inner switches), mobile <=640px sheet, Tier-3 openModal CRUD, and clean disposePlugin()', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0017', async (t) => {
  const sdk = loadAddonHostSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (IS_CI) {
      assert.fail('@extenra/sdk must be available in CI (set EXTENRA_ROOT / EXTENRA_SDK_PATH) — zero skips allowed');
    }
    t.skip('@extenra/sdk sibling repository is not present in this checkout');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const { desktopTargets } = loadExtenraHostProfiles();
  const host = sdk.createTestHost({
    surface: 'desktop',
    locale: 'ko-KR',
    themeMode: 'dark',
    viewport: { width: 1280, height: 800 },
    uiSectionTargets: desktopTargets,
    configScopes: {
      'antigravity:mcp-config': {
        data: {
          mcpServers: {
            ledger: { url: 'https://ledger.example/mcp' },
          },
        },
        sha256: 'desktop-init-sha',
      },
    },
  });

  const { convBtns, rightActions, cfgBtn } = mountSimulatedAntigravityMcpHeaderDom(host.doc);

  const ctx = await host.mountPlugin(manifest, (addonCtx) => {
    runAssembledRendererInSdkHost(host, addonCtx);
  });

  await waitForCondition(
    () => host.getSectionActions()[0]?.mounted === true && host.getSettingsPages().length === 1,
    'NMCP-TC-037 initial desktop mount'
  );

  // 1. ISP minimal permissions & abstract env contract
  assert.equal(ctx.apiVersion, 3);
  assert.equal(ctx.env.surface, 'desktop');
  assert.equal(ctx.env.layoutMode, 'desktop');
  assert.equal(ctx.env.capabilities.hasConfigBridge, true);
  assert.equal(ctx.env.capabilities.hasNetHttps, false);
  assert.equal(ctx.env.capabilities.hasLocalLoopback, false);
  assert.equal(ctx.env.capabilities.hasDocumentTransform, false);
  assert.equal(ctx.net, undefined, 'Undeclared permissions.net must be omitted from AddonContextV3');
  assert.equal(ctx.dom, undefined, 'Undeclared permissions.dom must be omitted from AddonContextV3');
  assert.ok(ctx.configBridge && typeof ctx.configBridge.read === 'function');
  assert.equal(ctx.configBridge.scopes.length, 3);

  // 2. Tier 1: Desktop uses Settings Page + real DOM-mounted Section Action + Commands (no Status Item on Desktop)
  const statusItems = host.getStatusItems();
  assert.equal(statusItems.length, 0, 'Desktop surface must not register a status item');

  const sectionActions = host.getSectionActions();
  assert.equal(sectionActions.length, 1, 'Desktop must register Customizations MCP Servers header section action');
  assert.equal(sectionActions[0].id, V3_IDS.SECTION_ACTION);
  assert.equal(sectionActions[0].target, V3_IDS.SECTION_TARGET);
  assert.equal(sectionActions[0].label, 'MCP 매니저', 'Korean locale must set Korean section action label');
  assert.equal(sectionActions[0].mounted, true, 'Extenra host must mount button on real Antigravity nested MCP header DOM');
  assert.equal(convBtns.childNodes.length, 1, 'Decoy inside conversation-view must NEVER receive a section action');
  assert.equal(rightActions.childNodes.length, 3, 'Section action group must mount inside right-side action container');
  assert.equal(
    rightActions.childNodes[0].getAttribute('data-addon-host-section-actions'),
    V3_IDS.SECTION_TARGET
  );
  assert.equal(rightActions.childNodes[1], cfgBtn, 'Section action group must be inserted before native header buttons');

  const mountedBtnSelector = `[data-addon-host-section-action-btn="${manifest.pluginId}:${V3_IDS.SECTION_ACTION}"]`;
  const mountedKoBtn = rightActions.querySelector(mountedBtnSelector);
  assert.ok(mountedKoBtn && mountedKoBtn.textContent.includes('MCP 매니저'));

  // Global locale sync (ctx.i18n.onDidChange) updates mounted DOM button in place
  // without detaching or recreating the <button> node (regression guard against periodic DOM thrashing).
  host.setLocale('en-US');
  await waitForCondition(
    () => host.getSectionActions()[0]?.label === 'MCP Manager',
    'NMCP-TC-037 section action locale en-US'
  );
  assert.equal(host.getSectionActions()[0].label, 'MCP Manager', 'Host locale switch must update section action label via ctx.i18n.onDidChange');
  assert.equal(rightActions.querySelector(mountedBtnSelector), mountedKoBtn, 'Section action button node identity must remain stable across updates');
  assert.equal(mountedKoBtn.textContent.includes('MCP Manager'), true);
  host.setLocale('ko-KR');
  await waitForCondition(
    () => host.getSectionActions()[0]?.label === 'MCP 매니저',
    'NMCP-TC-037 section action locale ko-KR'
  );
  assert.equal(host.getSectionActions()[0].label, 'MCP 매니저');
  assert.equal(rightActions.querySelector(mountedBtnSelector), mountedKoBtn, 'Section action button node identity must remain stable across locale round-trip');
  assert.equal(mountedKoBtn.textContent.includes('MCP 매니저'), true);

  // Trusted click on the original surviving mounted DOM button opens the Tier-3 Full Editor modal
  mountedKoBtn.click({ isTrusted: true });
  await waitForCondition(
    () => host.getOverlays({ pluginId: manifest.pluginId, kind: 'modal' }).length > 0,
    'NMCP-TC-037 mounted section action opens modal'
  );
  const sectionModalOv = host.getOverlays({ pluginId: manifest.pluginId, kind: 'modal' })[0];
  assert.ok(sectionModalOv && sectionModalOv.open, 'Clicking mounted Customizations MCP Servers header button must open Full Editor modal');
  host.closeOverlay(sectionModalOv.id);

  const settingsPages = host.getSettingsPages();
  assert.equal(settingsPages.length, 1);
  assert.equal(settingsPages[0].id, V3_IDS.SETTINGS_PAGE);
  assert.equal(settingsPages[0].kind, 'canvas');
  assert.equal(settingsPages[0].showLocaleSwitch, true, 'Settings Page must enable Extenra host header locale switch');
  assert.equal(settingsPages[0].title, 'MCP 매니저', 'Korean locale must set Korean Settings Page title on first run');

  // Dynamic SettingsPageSpec.getTitle() updates sidebar/page title automatically on locale switch
  host.setLocale('en');
  await waitForCondition(
    () => host.getSettingsPages()[0]?.title === 'MCP Manager',
    'NMCP-TC-037 settings page title en'
  );
  assert.equal(host.getSettingsPages()[0].title, 'MCP Manager', 'Settings Page title must update dynamically via getTitle()');
  host.setLocale('ko');
  await waitForCondition(
    () => host.getSettingsPages()[0]?.title === 'MCP 매니저',
    'NMCP-TC-037 settings page title ko'
  );
  assert.equal(host.getSettingsPages()[0].title, 'MCP 매니저');

  const commands = ctx.ui.listCommands().map((c) => c.actionId);
  assert.ok(commands.includes(V3_IDS.CMD_OPEN_MANAGER));
  assert.ok(commands.includes(V3_IDS.CMD_OPEN_PANEL));
  assert.ok(commands.includes(V3_IDS.CMD_OPEN_SETTINGS));

  // 3. Tier 2: Quick Panel (openPanel) uses Extenra v6.1.0 closed Shadow DOM + TestHarnessV1 host header [한국어|EN] switch + dynamic getTitle/setTitle (no duplicate inner toggle) + mobile <=640px sheet
  const panelHandle = ctx.ui.invokeCommand(manifest.pluginId, V3_IDS.CMD_OPEN_PANEL);
  await waitForCondition(
    () => {
      const ov = host.getOverlays({ pluginId: manifest.pluginId, kind: 'panel' })[0];
      return Boolean(ov && host.getOverlayState(ov.id)?.serverCount === 1 && host.getOverlayNode(ov.id, 'mcp-summary-text')?.exists);
    },
    'NMCP-TC-037 quick panel snapshot loaded'
  );
  const panelOv = host.getOverlays({ pluginId: manifest.pluginId, kind: 'panel' })[0];
  assert.ok(panelHandle && panelOv, 'open-mcp-panel command must open Tier-2 declarative panel');
  assert.equal(panelHandle.kind, 'panel');
  assert.equal(panelHandle.bodyEl, null, 'Tier-2 schema panel keeps DOM host-owned');
  assert.equal(host.getOverlayState(panelOv.id).lang, 'ko');
  assert.equal(host.getOverlayState(panelOv.id).serverCount, 1);
  assert.equal(host.getOverlayNode(panelOv.id, 'mcp-summary-text')?.exists, true);
  assert.equal(host.getOverlayNode(panelOv.id, 'mcp-lang-select'), null, 'Quick Panel must not duplicate host header locale switch');
  assert.equal(panelOv.localeSwitch?.visible, true, 'Quick Panel header must render Extenra [한국어|EN] switcher');
  assert.equal(panelOv.localeSwitch?.locale, 'ko');
  assert.equal(panelOv.localeSwitch?.koPressed, true);

  // Untrusted click ignored
  host.triggerOverlayNode(panelOv.id, { headerControl: 'locale-en' }, { type: 'click', trusted: false });
  await drainEventLoopTicks();
  assert.equal(host.getOverlayState(panelOv.id).lang, 'ko');
  // Trusted click switches global host locale, dynamic header title, panel state, and mounted Customizations button
  host.triggerOverlayNode(panelOv.id, { headerControl: 'locale-en' }, { type: 'click', trusted: true });
  await waitForCondition(
    () =>
      ctx.i18n.getLocale() === 'en' &&
      host.getOverlayState(panelOv.id)?.lang === 'en' &&
      host.getOverlays({ pluginId: manifest.pluginId, kind: 'panel' })[0]?.title === 'MCP Manager · Quick Overview' &&
      host.getSectionActions()[0]?.label === 'MCP Manager',
    'NMCP-TC-037 quick panel switch to en'
  );
  assert.equal(ctx.i18n.getLocale(), 'en');
  assert.equal(host.getOverlayState(panelOv.id).lang, 'en');
  assert.equal(host.getOverlays({ pluginId: manifest.pluginId, kind: 'panel' })[0].title, 'MCP Manager · Quick Overview');
  assert.equal(host.getSectionActions()[0].label, 'MCP Manager');
  // Switch back to Korean via host header button
  host.triggerOverlayNode(panelOv.id, { headerControl: 'locale-ko' }, { type: 'click', trusted: true });
  await waitForCondition(
    () =>
      ctx.i18n.getLocale() === 'ko' &&
      host.getOverlayState(panelOv.id)?.lang === 'ko' &&
      host.getOverlays({ pluginId: manifest.pluginId, kind: 'panel' })[0]?.title === 'MCP 매니저 · 빠른 요약' &&
      host.getSectionActions()[0]?.label === 'MCP 매니저',
    'NMCP-TC-037 quick panel switch back to ko'
  );
  assert.equal(ctx.i18n.getLocale(), 'ko');
  assert.equal(host.getOverlayState(panelOv.id).lang, 'ko');
  assert.equal(host.getOverlays({ pluginId: manifest.pluginId, kind: 'panel' })[0].title, 'MCP 매니저 · 빠른 요약');
  assert.equal(host.getSectionActions()[0].label, 'MCP 매니저');

  // Regression guard for F10: clicking Quick Panel 'Reload Config' (mcp-btn-refresh) must reload cleanly
  // without ReferenceError and emit a success toast with the live server count
  assert.equal(host.getOverlayNode(panelOv.id, 'mcp-btn-refresh')?.exists, true, 'Quick Panel must expose mcp-btn-refresh button');
  const expectedReloadToast =
    typeof ctx.configBridge?.refresh === 'function'
      ? '설정을 다시 불러오고 Antigravity MCP 서버 목록을 갱신했습니다 (전역 서버 1개).'
      : '설정을 다시 불러왔습니다 (전역 서버 1개).';
  const readToastText = () => host.getToasts().map((item) => item.message || '').join('\n');
  host.triggerOverlayNode(panelOv.id, { nodeId: 'mcp-btn-refresh' }, { type: 'click', trusted: true });
  await waitForCondition(
    () => readToastText().includes(expectedReloadToast),
    'NMCP-TC-037 quick panel reload toast'
  );
  assert.equal(host.getErrors().length, 0, 'Quick Panel refresh must record 0 kernel errors');
  const toastText = readToastText();
  assert.ok(
    toastText.includes(expectedReloadToast),
    `Quick Panel refresh must emit localized reload success toast (${expectedReloadToast}), got: ${toastText}`
  );
  const desktopPlacement = host.getOverlayPlacement(panelOv.id);
  assert.equal(desktopPlacement.zone, 'drawer');

  // Switch viewport to mobile (<=640px) -> PlacementEngine auto-switches to bottom sheet
  host.setViewport(480, 800);
  assert.equal(ctx.env.layoutMode, 'mobile');
  const mobilePlacement = host.repositionOverlay(panelOv.id);
  assert.equal(mobilePlacement.zone, 'sheet', 'Viewport <=640px must auto-switch Tier-2 panel to mobile bottom sheet');
  host.closeOverlay(panelOv.id);

  // 4. Tier 3: Full Editor Modal mounts NativeMcpPanel via configBridge with Extenra host header locale switch (zero duplicate inner switch) and writes a new server
  host.setViewport(1280, 800);
  const modalHandle = ctx.ui.invokeCommand(manifest.pluginId, V3_IDS.CMD_OPEN_MANAGER);
  await waitForCondition(
    () => Boolean(modalHandle?.bodyEl?.querySelector('[data-testid="global-server-ledger"]')),
    'NMCP-TC-037 full editor modal loaded ledger server'
  );
  assert.ok(modalHandle && modalHandle.bodyEl, 'open-mcp-manager must open Tier-3 modal with bodyEl');
  const modalOv = host.getOverlays({ pluginId: manifest.pluginId, kind: 'modal' }).at(-1);
  assert.ok(modalOv && modalOv.open, 'Modal must expose overlay snapshot via TestHarnessV1');
  assert.equal(modalOv.localeSwitch?.visible, true, 'Full Editor Modal header must render Extenra [한국어|EN] switcher');
  const injectedStyle = modalHandle.bodyEl.querySelector('style');
  assert.ok(injectedStyle, 'Tier-3 modal must inject safe panel <style>');
  assert.equal(injectedStyle.textContent.includes('--ag-primary'), true, 'Panel CSS must adopt Extenra --ag-primary token');
  assert.equal(injectedStyle.textContent.includes('--ag-input-bg'), true, 'Panel CSS must adopt Extenra --ag-input-bg token');
  assert.equal(injectedStyle.textContent.includes('::-webkit-scrollbar'), true, 'Panel CSS must include Extenra sleek scrollbar rules');
  assert.equal(injectedStyle.textContent.includes('prefers-reduced-motion: reduce'), true, 'Panel CSS must respect prefers-reduced-motion');
  assert.equal(modalOv.borderRadius, 'var(--ag-radius, 12px)', 'Extenra modal dialog must use rounded --ag-radius');
  const panelRoot = modalHandle.bodyEl.querySelector('[data-agy-mcp-native-panel="true"]');
  assert.ok(panelRoot, 'NativeMcpPanel must mount inside Tier-3 modal bodyEl');
  assert.equal(panelRoot.querySelector('[data-testid="lang-switch"]'), null, 'NativeMcpPanel must omit duplicate inner language switcher under Extenra');
  assert.equal(panelRoot.getAttribute('data-agy-mcp-mode'), 'host-bridge');
  assert.ok(panelRoot.querySelector('[data-testid="global-server-ledger"]'), 'Desktop configBridge server must render');

  // Clicking Full Editor Modal host header EN/KO switch updates modal header title + panel live
  host.triggerOverlayNode(modalOv.id, { headerControl: 'locale-en' }, { type: 'click', trusted: true });
  await waitForCondition(
    () =>
      host.getOverlays({ pluginId: manifest.pluginId, kind: 'modal' }).find((o) => o.id === modalOv.id)?.title === 'MCP Manager' &&
      panelRoot.getAttribute('data-agy-mcp-lang') === 'en',
    'NMCP-TC-037 modal switch to en'
  );
  assert.equal(host.getOverlays({ pluginId: manifest.pluginId, kind: 'modal' }).find((o) => o.id === modalOv.id).title, 'MCP Manager');
  assert.equal(panelRoot.getAttribute('data-agy-mcp-lang') === 'en', true);
  host.triggerOverlayNode(modalOv.id, { headerControl: 'locale-ko' }, { type: 'click', trusted: true });
  await waitForCondition(
    () =>
      host.getOverlays({ pluginId: manifest.pluginId, kind: 'modal' }).find((o) => o.id === modalOv.id)?.title === 'MCP 매니저' &&
      panelRoot.getAttribute('data-agy-mcp-lang') === 'ko',
    'NMCP-TC-037 modal switch back to ko'
  );
  assert.equal(host.getOverlays({ pluginId: manifest.pluginId, kind: 'modal' }).find((o) => o.id === modalOv.id).title, 'MCP 매니저');
  assert.equal(panelRoot.getAttribute('data-agy-mcp-lang'), 'ko');

  // Add a server through NativeMcpPanel DOM inside mock SDK host
  panelRoot.querySelector('[data-testid="btn-add-server"]').click();
  const nameInput = panelRoot.querySelector('[data-testid="input-server-name"]');
  const urlInput = panelRoot.querySelector('[data-testid="input-http-url"]');
  nameInput.value = 'sdk-desktop-srv';
  nameInput.dispatchEvent({ type: 'input', target: nameInput });
  urlInput.value = 'https://sdk-desktop.example/mcp';
  urlInput.dispatchEvent({ type: 'input', target: urlInput });
  panelRoot.querySelector('[data-testid="btn-save-server"]').click();
  await waitForCondition(async () => {
    const snap = await ctx.configBridge.read('antigravity:mcp-config');
    return snap?.data?.mcpServers?.['sdk-desktop-srv']?.url === 'https://sdk-desktop.example/mcp';
  }, 'NMCP-TC-037 saved sdk-desktop-srv persisted');

  const afterRead = await ctx.configBridge.read('antigravity:mcp-config');
  assert.equal(afterRead.data.mcpServers['sdk-desktop-srv'].url, 'https://sdk-desktop.example/mcp');
  assert.equal(host.getStatusItems().length, 0, 'Desktop must remain free of status items after CRUD save');

  // 5. Clean disposal via host.disposePlugin() removes mounted header group cleanly
  assert.equal(ctx.lifecycle.signal.aborted, false);
  assert.equal(host.disposePlugin(manifest.pluginId), true);
  assert.equal(ctx.lifecycle.signal.aborted, true);
  assert.equal(host.getStatusItems().length, 0);
  assert.equal(host.getSectionActions().length, 0);
  assert.equal(rightActions.childNodes.length, 2, 'disposePlugin() must remove mounted section action group from header');
  assert.equal(rightActions.childNodes[0], cfgBtn);
  assert.equal(host.getSettingsPages().length, 0);
}));

test('NMCP-TC-038 (@extenra/sdk Remote Web Parity — Disconnected): real createTestHost({ surface: "remote-web", remoteBridgeConnected: false }) omits configBridge/net/dom, mounts section action on real Antigravity DOM, uses Extenra host header locale switch without duplicates, shows Host Bridge pairing notice without plugin URL/token inputs, persists CRUD drafts via ctx.storage, renders remote-io-bar, and supports mobile sheet + disposePlugin()', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0018', async (t) => {
  const sdk = loadAddonHostSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (IS_CI) {
      assert.fail('@extenra/sdk must be available in CI (set EXTENRA_ROOT / EXTENRA_SDK_PATH) — zero skips allowed');
    }
    t.skip('@extenra/sdk sibling repository is not present in this checkout');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const { remoteWebTargets } = loadExtenraHostProfiles();
  const host = sdk.createTestHost({
    surface: 'remote-web',
    remoteBridgeConnected: false,
    locale: 'ko-KR',
    themeMode: 'light',
    viewport: { width: 1280, height: 800 },
    uiSectionTargets: remoteWebTargets,
  });

  const { convBtns, rightActions, cfgBtn } = mountSimulatedAntigravityMcpHeaderDom(host.doc);

  let lastOpenedModalHandle = null;
  const ctx = await host.mountPlugin(manifest, (addonCtx) => {
    const origOpenModal = addonCtx.ui.openModal.bind(addonCtx.ui);
    const observedUi = {
      ...addonCtx.ui,
      openModal(...args) {
        const handle = origOpenModal(...args);
        lastOpenedModalHandle = handle;
        return handle;
      },
    };
    const observedCtx = {
      ...addonCtx,
      ui: observedUi,
    };
    runAssembledRendererInSdkHost(host, observedCtx);
  });

  await waitForCondition(
    () =>
      host.getStatusItems().length === 1 &&
      host.getStatusItems()[0]?.badge === '0' &&
      host.getSectionActions()[0]?.mounted === true,
    'NMCP-TC-038 remote disconnected initial mount'
  );

  // 1. Remote Web disconnected capability branching & strict omission of desktop-only namespaces
  assert.equal(ctx.apiVersion, 3);
  assert.equal(ctx.env.surface, 'remote-web');
  assert.equal(ctx.env.capabilities.hasConfigBridge, false);
  assert.equal(ctx.env.capabilities.hasRemoteHostBridge, false);
  assert.equal(ctx.configBridge, undefined, 'configBridge must be strictly undefined on disconnected remote-web');
  assert.equal(ctx.net, undefined);
  assert.equal(ctx.dom, undefined);

  // 2. Tier-1 Status Item, real DOM-mounted Section Action & Settings Page parity
  assert.equal(host.getStatusItems().length, 1);
  assert.equal(host.getStatusItems()[0].badge, '0');
  assert.equal(host.getSectionActions().length, 1);
  assert.equal(host.getSectionActions()[0].target, V3_IDS.SECTION_TARGET);
  assert.equal(host.getSectionActions()[0].mounted, true);
  assert.equal(convBtns.childNodes.length, 1);
  assert.equal(rightActions.childNodes.length, 3);
  assert.equal(host.invokeSectionAction(manifest.pluginId, V3_IDS.SECTION_ACTION).ok, true);
  await waitForCondition(() => {
    const ov = host.getOverlays({ pluginId: manifest.pluginId, kind: 'modal' })[0];
    return Boolean(
      ov &&
        ov.open &&
        ov.hasCanvasBody &&
        lastOpenedModalHandle?.bodyEl?.querySelector('[data-agy-mcp-native-panel="true"]')?.getAttribute('data-agy-mcp-mode') ===
          'remote-draft'
    );
  }, 'NMCP-TC-038 section action modal rendered remote-draft');
  const sectionOv = host.getOverlays({ pluginId: manifest.pluginId, kind: 'modal' })[0];
  assert.ok(sectionOv && sectionOv.open, 'invokeSectionAction must actually open Tier-3 Full Editor modal on Remote Web');
  const sectionPanelRoot = lastOpenedModalHandle?.bodyEl?.querySelector('[data-agy-mcp-native-panel="true"]');
  assert.ok(sectionPanelRoot, 'Section Action modal must mount NativeMcpPanel');
  assert.equal(
    sectionPanelRoot.getAttribute('data-agy-mcp-mode'),
    'remote-draft',
    'Section Action modal must mount NativeMcpPanel in remote-draft mode'
  );
  host.closeOverlay(sectionOv.id);
  assert.equal(host.getSettingsPages().length, 1);

  // 3. Open unified Settings Page -> mounts NativeMcpPanel in remote-draft mode with Host Bridge notice + Import/Copy/Download bar
  const settingsHandle = ctx.ui.invokeCommand(manifest.pluginId, V3_IDS.CMD_OPEN_SETTINGS);
  await waitForCondition(() => {
    const badgeText = settingsHandle?.bodyEl?.querySelector('[data-testid="bridge-status-badge"]')?.textContent || '';
    return (
      Boolean(settingsHandle?.bodyEl?.querySelector('[data-testid="remote-bridge-disconnected-notice"]')) &&
      (badgeText.includes('원격') || badgeText.includes('Remote'))
    );
  }, 'NMCP-TC-038 settings page remote-draft snapshot loaded');
  assert.ok(settingsHandle && settingsHandle.bodyEl);
  const panelRoot = settingsHandle.bodyEl.querySelector('[data-agy-mcp-native-panel="true"]');
  assert.ok(panelRoot);
  assert.equal(panelRoot.getAttribute('data-agy-mcp-mode'), 'remote-draft');
  assert.equal(panelRoot.getAttribute('data-agy-mcp-surface'), 'settings');
  const bridgeNotice = panelRoot.querySelector('[data-testid="remote-bridge-disconnected-notice"]');
  assert.ok(bridgeNotice, 'Disconnected Remote Web must display Host Bridge pairing guidance');
  assert.ok(bridgeNotice.textContent.includes('Addons → Host Bridge'));
  assert.equal(panelRoot.querySelector('[data-testid="input-remote-bridge-url"]'), null, 'Plugin must never render its own remote URL input');
  assert.equal(panelRoot.querySelector('[data-testid="input-remote-bridge-token"]'), null, 'Plugin must never render its own remote token input');
  assert.ok(panelRoot.querySelector('[data-testid="remote-io-bar"]'));

  // Add server -> persisted into ctx.storage (remote-draft:v1)
  panelRoot.querySelector('[data-testid="btn-add-server"]').click();
  const nameInput = panelRoot.querySelector('[data-testid="input-server-name"]');
  const urlInput = panelRoot.querySelector('[data-testid="input-http-url"]');
  nameInput.value = 'sdk-remote-srv';
  nameInput.dispatchEvent({ type: 'input', target: nameInput });
  urlInput.value = 'https://sdk-remote.example/mcp';
  urlInput.dispatchEvent({ type: 'input', target: urlInput });
  panelRoot.querySelector('[data-testid="btn-save-server"]').click();
  await waitForCondition(
    () => host.getStatusItems()[0]?.badge === '1',
    'NMCP-TC-038 remote draft saved badge 1'
  );

  const storedDraft = await ctx.storage.get('remote-draft:v1');
  assert.ok(storedDraft && typeof storedDraft.rawText === 'string');
  assert.ok(storedDraft.rawText.includes('sdk-remote-srv'));
  assert.equal(host.getStatusItems()[0].badge, '1');

  // 4. Tier-2 Quick Panel shows Remote Draft badge, Host Bridge notice, Extenra host header locale switch (zero duplicate inner toggle), and mobile bottom sheet at <=640px
  const quickPanel = ctx.ui.invokeCommand(manifest.pluginId, V3_IDS.CMD_OPEN_PANEL);
  await waitForCondition(
    () => {
      const ov = host.getOverlays({ pluginId: manifest.pluginId, kind: 'panel' })[0];
      const st = ov ? host.getOverlayState(ov.id) : null;
      return st?.mode === 'remote-draft' && st?.serverCount === 1;
    },
    'NMCP-TC-038 quick panel remote-draft loaded'
  );
  const qpOv = host.getOverlays({ pluginId: manifest.pluginId, kind: 'panel' })[0];
  assert.equal(host.getOverlayState(qpOv.id).mode, 'remote-draft');
  assert.equal(host.getOverlayState(qpOv.id).showRemoteBridgeNotice, true);
  assert.equal(host.getOverlayState(qpOv.id).serverCount, 1);
  assert.equal(host.getOverlayNode(qpOv.id, 'mcp-lang-select'), null);
  assert.equal(qpOv.localeSwitch?.visible, true, 'Remote Web Quick Panel must expose host header [한국어|EN] switcher');
  // Untrusted click ignored; trusted click switches to EN and persists to ctx.storage, then back to KO
  host.triggerOverlayNode(qpOv.id, { headerControl: 'locale-en' }, { type: 'click', trusted: false });
  await drainEventLoopTicks();
  assert.equal(host.getOverlayState(qpOv.id).lang, 'ko');
  host.triggerOverlayNode(qpOv.id, { headerControl: 'locale-en' }, { type: 'click', trusted: true });
  await waitForCondition(
    async () =>
      host.getOverlayState(qpOv.id)?.lang === 'en' &&
      host.getSectionActions()[0]?.label === 'MCP Manager' &&
      (await ctx.storage.get(LANG_STORAGE_KEY)) === 'en',
    'NMCP-TC-038 quick panel switched to en'
  );
  assert.equal(host.getOverlayState(qpOv.id).lang, 'en');
  assert.equal(host.getSectionActions()[0].label, 'MCP Manager');
  assert.equal(await ctx.storage.get(LANG_STORAGE_KEY), 'en');
  host.triggerOverlayNode(qpOv.id, { headerControl: 'locale-ko' }, { type: 'click', trusted: true });
  await waitForCondition(
    async () =>
      host.getOverlayState(qpOv.id)?.lang === 'ko' &&
      host.getSectionActions()[0]?.label === 'MCP 매니저' &&
      (await ctx.storage.get(LANG_STORAGE_KEY)) === 'ko',
    'NMCP-TC-038 quick panel switched back to ko'
  );
  assert.equal(host.getOverlayState(qpOv.id).lang, 'ko');
  assert.equal(host.getSectionActions()[0].label, 'MCP 매니저');
  assert.equal(await ctx.storage.get(LANG_STORAGE_KEY), 'ko');
  host.setViewport(390, 844);
  assert.equal(ctx.env.layoutMode, 'mobile');
  assert.equal(host.repositionOverlay(qpOv.id).zone, 'sheet');
  assert.ok(quickPanel);

  // 5. Clean disposal
  assert.equal(host.disposePlugin(manifest.pluginId), true);
  assert.equal(ctx.lifecycle.signal.aborted, true);
  assert.equal(host.getStatusItems().length, 0);
  assert.equal(host.getSectionActions().length, 0);
  assert.equal(rightActions.childNodes.length, 2);
  assert.equal(rightActions.childNodes[0], cfgBtn);
  assert.equal(host.getSettingsPages().length, 0);
}));

test('NMCP-TC-040 (@extenra/sdk Remote Web Connected): real createTestHost({ surface: "remote-web", remoteBridgeConnected: true }) mounts section action on real Antigravity DOM and routes ctx.configBridge live to Desktop mcp_config.json without disconnected notice or plugin URL/token inputs', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0019', async (t) => {
  const sdk = loadAddonHostSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (IS_CI) {
      assert.fail('@extenra/sdk must be available in CI (set EXTENRA_ROOT / EXTENRA_SDK_PATH) — zero skips allowed');
    }
    t.skip('@extenra/sdk sibling repository is not present in this checkout');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const { remoteWebTargets } = loadExtenraHostProfiles();
  const host = sdk.createTestHost({
    surface: 'remote-web',
    remoteBridgeConnected: true,
    locale: 'ko-KR',
    themeMode: 'dark',
    viewport: { width: 1280, height: 800 },
    uiSectionTargets: remoteWebTargets,
    configScopes: {
      'antigravity:mcp-config': {
        data: {
          mcpServers: {
            desktopLive: { url: 'https://desktop-live.example/mcp' },
          },
        },
        sha256: 'remote-live-sha-1',
      },
    },
  });

  const { convBtns, rightActions, cfgBtn } = mountSimulatedAntigravityMcpHeaderDom(host.doc);

  const ctx = await host.mountPlugin(manifest, (addonCtx) => {
    runAssembledRendererInSdkHost(host, addonCtx);
  });

  await waitForCondition(
    () =>
      host.getStatusItems().length === 1 &&
      host.getStatusItems()[0]?.badge === '1' &&
      host.getSectionActions()[0]?.mounted === true,
    'NMCP-TC-040 remote connected initial mount'
  );

  // 1. Connected Remote Host Bridge exposes configBridge + hasRemoteHostBridge === true
  assert.equal(ctx.apiVersion, 3);
  assert.equal(ctx.env.surface, 'remote-web');
  assert.equal(ctx.env.capabilities.hasConfigBridge, true);
  assert.equal(ctx.env.capabilities.hasRemoteHostBridge, true);
  assert.ok(ctx.configBridge && typeof ctx.configBridge.read === 'function');
  assert.equal(ctx.net, undefined);
  assert.equal(ctx.dom, undefined);

  // 2. Remote Web keeps Status Item with live Desktop server count & mounts real DOM Customizations MCP header action
  assert.equal(host.getStatusItems().length, 1);
  assert.equal(host.getStatusItems()[0].badge, '1');
  assert.equal(host.getSectionActions().length, 1);
  assert.equal(host.getSectionActions()[0].target, V3_IDS.SECTION_TARGET);
  assert.equal(host.getSectionActions()[0].badge, null);
  assert.equal(host.getSectionActions()[0].mounted, true);
  assert.equal(convBtns.childNodes.length, 1);
  assert.equal(rightActions.childNodes.length, 3);
  assert.equal(host.invokeSectionAction(manifest.pluginId, V3_IDS.SECTION_ACTION).ok, true);

  // 3. Tier-2 Quick Panel shows host-bridge mode and hides disconnected notice
  const quickPanel = ctx.ui.invokeCommand(manifest.pluginId, V3_IDS.CMD_OPEN_PANEL);
  await waitForCondition(
    () => quickPanel?.getState()?.mode === 'host-bridge' && quickPanel?.getState()?.serverCount === 1,
    'NMCP-TC-040 quick panel host-bridge loaded'
  );
  assert.equal(quickPanel.getState().mode, 'host-bridge');
  assert.equal(quickPanel.getState().remoteBridgeConnected, true);
  assert.equal(quickPanel.getState().showRemoteBridgeNotice, false);
  assert.equal(quickPanel.getState().serverCount, 1);
  quickPanel.close();

  // 4. Unified Settings Page runs live host-bridge CRUD against Desktop mcp_config.json
  const settingsHandle = ctx.ui.invokeCommand(manifest.pluginId, V3_IDS.CMD_OPEN_SETTINGS);
  await waitForCondition(
    () => Boolean(settingsHandle?.bodyEl?.querySelector('[data-testid="global-server-desktopLive"]')),
    'NMCP-TC-040 settings page rendered desktopLive'
  );
  assert.ok(settingsHandle && settingsHandle.bodyEl);
  const panelRoot = settingsHandle.bodyEl.querySelector('[data-agy-mcp-native-panel="true"]');
  assert.ok(panelRoot);
  assert.equal(panelRoot.getAttribute('data-agy-mcp-mode'), 'host-bridge');
  assert.equal(panelRoot.querySelector('[data-testid="remote-bridge-disconnected-notice"]'), null);
  assert.equal(panelRoot.querySelector('[data-testid="remote-io-bar"]'), null);
  assert.ok(panelRoot.querySelector('[data-testid="global-server-desktopLive"]'));

  panelRoot.querySelector('[data-testid="btn-add-server"]').click();
  const nameInput = panelRoot.querySelector('[data-testid="input-server-name"]');
  const urlInput = panelRoot.querySelector('[data-testid="input-http-url"]');
  nameInput.value = 'remote-paired-srv';
  nameInput.dispatchEvent({ type: 'input', target: nameInput });
  urlInput.value = 'https://remote-paired.example/mcp';
  urlInput.dispatchEvent({ type: 'input', target: urlInput });
  panelRoot.querySelector('[data-testid="btn-save-server"]').click();
  await waitUntil(() => host.getStatusItems()[0]?.badge === '2', 3000, 25);

  const afterRead = await ctx.configBridge.read('antigravity:mcp-config');
  assert.equal(afterRead.data.mcpServers['remote-paired-srv'].url, 'https://remote-paired.example/mcp');
  assert.equal(host.getStatusItems()[0].badge, '2');

  // 5. Clean disposal
  assert.equal(host.disposePlugin(manifest.pluginId), true);
  assert.equal(ctx.lifecycle.signal.aborted, true);
  assert.equal(host.getStatusItems().length, 0);
  assert.equal(host.getSectionActions().length, 0);
  assert.equal(rightActions.childNodes.length, 2);
  assert.equal(rightActions.childNodes[0], cfgBtn);
  assert.equal(host.getSettingsPages().length, 0);
}));

function createMinimalMockDoc() {
  const makeNode = (tag) => {
    const attrs = new Map();
    const listeners = new Map();
    const childNodes = [];
    let textContentValue = '';
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      nodeType: 1,
      parentNode: null,
      childNodes,
      style: {},
      className: '',
      value: '',
      checked: false,
      disabled: false,
      get firstChild() {
        return childNodes[0] || null;
      },
      get textContent() {
        if (childNodes.length === 0) return textContentValue;
        return textContentValue + childNodes.map((c) => c.textContent || '').join('');
      },
      set textContent(v) {
        textContentValue = String(v ?? '');
        childNodes.length = 0;
      },
      setAttribute(k, v) {
        attrs.set(String(k), String(v));
      },
      getAttribute(k) {
        return attrs.has(String(k)) ? attrs.get(String(k)) : null;
      },
      appendChild(child) {
        if (!child) return child;
        child.parentNode = el;
        childNodes.push(child);
        return child;
      },
      removeChild(child) {
        const idx = childNodes.indexOf(child);
        if (idx !== -1) {
          childNodes.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      querySelector(selector) {
        const match = String(selector || '').match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        const walk = (n) => {
          for (const c of n.childNodes || []) {
            if (!c || c.nodeType !== 1) continue;
            if (match) {
              const val = c.getAttribute(match[1]);
              if (val !== null && (match[2] === undefined || val === match[2])) return c;
            } else if (c.tagName.toLowerCase() === String(selector).toLowerCase()) {
              return c;
            }
            const nested = walk(c);
            if (nested) return nested;
          }
          return null;
        };
        return walk(el);
      },
    };
    return el;
  };
  return {
    createElement: (tag) => makeNode(tag),
  };
}

function createStandaloneMockContext({ surface = 'desktop', locale = 'ko-KR', initialStorage = {} } = {}) {
  const kv = new Map(Object.entries(initialStorage));
  const storageListeners = new Set();
  const statusItemCalls = [];
  const sectionActionCalls = [];
  const settingsPageCalls = [];
  const openPanelCalls = [];
  const openModalCalls = [];
  const commandCalls = [];
  const toastCalls = [];
  const abortController = new AbortController();
  const disposers = [];

  const ctx = {
    apiVersion: 3,
    meta: {
      pluginId: 'antigravity-mcp-manager',
      displayName: 'Antigravity MCP Manager',
      version: '4.0.1',
      trustLevel: surface === 'desktop' ? 'trusted' : 'restricted',
      sourceSchemaVersion: 4,
    },
    env: {
      surface,
      layoutMode: 'desktop',
      capabilities: {
        hasLocalLoopback: false,
        hasNetHttps: false,
        hasConfigBridge: surface === 'desktop',
        hasSettingsBridge: false,
        hasDocumentTransform: false,
      },
    },
    i18n: {
      getLocale: () => locale,
      t: (k) => k,
    },
    theme: {
      getMode: () => 'dark',
      getTokens: () => ({}),
      getTokenCss: () => '',
      onDidChange: () => () => {},
    },
    ui: {
      showToast: (opts) => {
        toastCalls.push(opts);
        return { id: 'toast', dismiss() {} };
      },
      confirm: async () => true,
      prompt: async () => null,
      registerCommand: (id, spec) => {
        commandCalls.push({ id, spec });
        return { unregister() {}, dispose() {} };
      },
      registerStatusItem: (spec) => {
        statusItemCalls.push(spec);
        return { id: spec.id, update() {}, dispose() {} };
      },
      registerSectionAction: (spec) => {
        const rec = { ...spec, disposed: false };
        sectionActionCalls.push(rec);
        return {
          id: spec.id,
          target: spec.target,
          update(patch) {
            Object.assign(rec, patch);
          },
          dispose() {
            rec.disposed = true;
          },
        };
      },
      registerSettingsPage: (spec) => {
        settingsPageCalls.push(spec);
        return { id: spec.id, open: () => null, update() {}, dispose() {} };
      },
      openPanel: (opts) => {
        openPanelCalls.push(opts);
        return { kind: 'panel', update() {}, close() {} };
      },
      openModal: (opts) => {
        openModalCalls.push(opts);
        return { kind: 'modal', bodyEl: null, close() {} };
      },
      openPopup: () => ({ kind: 'popup', close() {} }),
      createStyleElementSafe: (cssText) => {
        const styleEl = createMinimalMockDoc().createElement('style');
        styleEl.textContent = String(cssText || '');
        return styleEl;
      },
    },
    storage: {
      get: async (k) => (kv.has(k) ? kv.get(k) : undefined),
      set: async (k, v) => {
        const oldValue = kv.get(k);
        kv.set(k, v);
        for (const fn of storageListeners) fn({ key: k, oldValue, newValue: v });
        return true;
      },
      onDidChange: (fn) => {
        storageListeners.add(fn);
        return () => storageListeners.delete(fn);
      },
    },
    lifecycle: {
      signal: abortController.signal,
      onDispose: (fn) => disposers.push(fn),
      addManagedListener: () => () => {},
      runSafe: (fn) => fn(),
    },
  };

  if (surface === 'desktop') {
    ctx.configBridge = {
      scopes: [
        { scopeId: 'antigravity:mcp-config', access: 'rw', maxBytes: 262144 },
        { scopeId: 'antigravity:plugin-mcp-configs', access: 'ro', maxBytes: 262144 },
        { scopeId: 'antigravity:mcp-config-legacy', access: 'ro', maxBytes: 262144 },
      ],
      read: async (scopeId) =>
        scopeId === 'antigravity:mcp-config'
          ? { ok: true, scopeId, status: 'ok', data: { mcpServers: {} }, rawText: null, sha256: 'sha-0' }
          : { ok: true, scopeId, status: 'missing', data: null, rawText: null, sha256: null },
      write: async () => ({ ok: true, currentSha256: 'sha-1' }),
    };
  }

  return { ctx, statusItemCalls, sectionActionCalls, settingsPageCalls, openPanelCalls, openModalCalls, commandCalls, toastCalls, kv, disposers };
}

test('NMCP-TC-039 (Unit): Desktop/Remote Web surface contract — Desktop omits registerStatusItem, both surfaces register Customizations MCP header section action + inline Settings Page with showLocaleSwitch/getTitle & onClose cleanup, Remote Web registers registerStatusItem, and initial language follows ctx.i18n.getLocale() with saved preference override', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0020', async () => {
  // 1. Desktop (ko-KR, no saved preference): NO registerStatusItem, Customizations section action + inline registerSettingsPage + onClose cleanup, Korean default
  const docDesktop = createMinimalMockDoc();
  const desktop = createStandaloneMockContext({ surface: 'desktop', locale: 'ko-KR' });
  const desktopRuntime = createHostRuntime({ ctx: desktop.ctx, doc: docDesktop });
  const desktopShell = createMcpV3Shell({ runtime: desktopRuntime, doc: docDesktop, win: null });
  desktopShell.start();
  await waitForCondition(
    () => desktop.sectionActionCalls.length === 1 && desktop.settingsPageCalls.length === 1,
    'NMCP-TC-039 desktop shell started'
  );

  assert.equal(desktop.statusItemCalls.length, 0, 'Desktop surface must NOT call registerStatusItem()');
  assert.equal(desktop.sectionActionCalls.length, 1, 'Desktop must register Customizations MCP Servers header action');
  assert.equal(desktop.sectionActionCalls[0].target, V3_IDS.SECTION_TARGET);
  assert.equal(desktop.sectionActionCalls[0].label, 'MCP 매니저');
  desktop.sectionActionCalls[0].onClick({});
  assert.equal(desktop.openModalCalls.length, 1, 'Clicking section action must open Full Editor modal');
  assert.equal(desktop.settingsPageCalls.length, 1, 'Desktop surface must register exactly 1 Settings Page');
  const pageSpec = desktop.settingsPageCalls[0];
  assert.equal(pageSpec.id, V3_IDS.SETTINGS_PAGE);
  assert.equal(pageSpec.title, 'MCP 매니저', 'Initial Korean locale must not default to English');
  assert.equal(pageSpec.showLocaleSwitch, true, 'Settings Page must opt into Extenra v3.3.2+ host header locale switch');
  assert.equal(typeof pageSpec.getTitle, 'function', 'Settings Page must provide dynamic getTitle()');
  assert.equal(pageSpec.getTitle(), 'MCP 매니저');

  // Simulate host v3.0.3 inline mount inside mountedContentPane
  const canvasRoot = docDesktop.createElement('div');
  const inlineHandle = { kind: 'inline-settings', bodyEl: canvasRoot, close() {} };
  pageSpec.render(canvasRoot, inlineHandle);
  await waitForCondition(
    () => (canvasRoot.querySelector('[data-agy-mcp-native-panel="true"]')?.childNodes?.length || 0) > 0,
    'NMCP-TC-039 inline settings panel rendered'
  );

  const styleNode = canvasRoot.querySelector('style');
  const panelNode = canvasRoot.querySelector('[data-agy-mcp-native-panel="true"]');
  assert.ok(styleNode && styleNode.textContent.includes('[data-agy-mcp-inline="true"]'), 'Inline Settings CSS rules must be injected');
  assert.ok(panelNode, 'NativeMcpPanel must mount inside inline Settings canvasRoot');
  assert.equal(panelNode.getAttribute('data-agy-mcp-inline'), 'true', 'Inline handle must set data-agy-mcp-inline="true"');
  assert.equal(panelNode.getAttribute('data-agy-mcp-lang'), 'ko', 'Mounted panel must use Korean default from ctx.i18n.getLocale()');
  assert.ok(panelNode.childNodes.length > 0, 'Mounted panel must have rendered DOM children');

  // Simulate Settings tab switch / close -> host invokes spec.onClose()
  pageSpec.onClose();
  assert.equal(panelNode.childNodes.length, 0, 'onClose() must dispose and clear inline settingsCanvasPanel DOM');
  desktopShell.dispose();
  assert.equal(desktop.sectionActionCalls[0].disposed, true, 'dispose() must clean up registered section action');

  // 2. Desktop with Korean locale + saved user preference "en" -> saved preference takes precedence
  const docPref = createMinimalMockDoc();
  const prefDesktop = createStandaloneMockContext({
    surface: 'desktop',
    locale: 'ko-KR',
    initialStorage: { [LANG_STORAGE_KEY]: 'en' },
  });
  const prefRuntime = createHostRuntime({ ctx: prefDesktop.ctx, doc: docPref });
  const prefShell = createMcpV3Shell({ runtime: prefRuntime, doc: docPref, win: null });
  prefShell.start();
  await waitForCondition(
    () => prefRuntime.resolveEffectiveLang() === 'en',
    'NMCP-TC-039 saved lang preference loaded'
  );
  assert.equal(prefRuntime.resolveEffectiveLang(), 'en', 'Saved user preference in ctx.storage must override host locale');
  prefShell.dispose();

  // 3. Remote Web (en-US): DOES call registerStatusItem() aligned right, clicking it opens Tier-2 Quick Panel
  const docRemote = createMinimalMockDoc();
  const remote = createStandaloneMockContext({ surface: 'remote-web', locale: 'en-US' });
  const remoteRuntime = createHostRuntime({ ctx: remote.ctx, doc: docRemote });
  const remoteShell = createMcpV3Shell({ runtime: remoteRuntime, doc: docRemote, win: null });
  remoteShell.start();
  await waitForCondition(
    () => remote.statusItemCalls.length === 1 && remote.settingsPageCalls.length === 1,
    'NMCP-TC-039 remote shell started'
  );

  assert.equal(remote.statusItemCalls.length, 1, 'Remote Web must call registerStatusItem()');
  assert.equal(remote.statusItemCalls[0].id, V3_IDS.STATUS_ITEM);
  assert.equal(remote.statusItemCalls[0].align, 'right');
  assert.equal(remote.settingsPageCalls.length, 1, 'Remote Web must also register Settings Page');
  assert.equal(remote.settingsPageCalls[0].title, 'MCP Manager');

  remote.statusItemCalls[0].onClick({});
  assert.equal(remote.openPanelCalls.length, 1, 'Clicking Remote Web status item must open Tier-2 Quick Panel');
  // Regression guard for F10: Quick Panel onAction({ actionId: 'refresh' }) reloads cleanly and calls showToast
  remote.openPanelCalls[0].onAction({ actionId: 'refresh' });
  await waitForCondition(
    () => remote.toastCalls.length >= 1,
    'NMCP-TC-039 remote quick panel refresh toast'
  );
  assert.equal(remote.toastCalls.length, 1, 'Quick Panel refresh action must emit a reload success toast');
  assert.equal(remote.toastCalls[0].variant, 'success');
  assert.equal(remote.toastCalls[0].message, 'Reloaded MCP config (0 global servers).');
  remoteShell.dispose();
}));

test('NMCP-TC-041 (Unit): Remote Web unified Host Bridge handles ERR_REMOTE_HOST_NOT_CONNECTED cleanly without crash and auto-reloads on host:remote-bridge-changed connect/disconnect', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0021', async () => {
  const doc = createMinimalMockDoc();
  let bridgeConnected = false;
  let lastStatusUpdate = null;
  let lastPanelState = null;
  const eventListeners = new Map();

  const remoteCtx = {
    apiVersion: 3,
    meta: {
      pluginId: 'antigravity-mcp-manager',
      displayName: 'Antigravity MCP Manager',
      version: '4.1.0',
      trustLevel: 'trusted',
      sourceSchemaVersion: 4,
    },
    env: {
      surface: 'remote-web',
      layoutMode: 'desktop',
      capabilities: {
        hasLocalLoopback: false,
        hasNetHttps: false,
        hasConfigBridge: true,
        get hasRemoteHostBridge() {
          return bridgeConnected;
        },
        hasSettingsBridge: false,
        hasDocumentTransform: false,
      },
    },
    i18n: { getLocale: () => 'ko-KR', t: (k) => k },
    theme: { getMode: () => 'dark', getTokens: () => ({}), getTokenCss: () => '', onDidChange: () => () => {} },
    events: {
      on(topic, fn) {
        if (!eventListeners.has(topic)) eventListeners.set(topic, new Set());
        eventListeners.get(topic).add(fn);
        return () => eventListeners.get(topic)?.delete(fn);
      },
    },
    ui: {
      showToast: () => ({ id: 't', dismiss() {} }),
      confirm: async () => true,
      prompt: async () => null,
      registerCommand: () => ({ unregister() {}, dispose() {} }),
      registerStatusItem: (spec) => {
        lastStatusUpdate = { ...spec };
        return {
          id: spec.id,
          update(patch) {
            lastStatusUpdate = { ...lastStatusUpdate, ...patch };
          },
          dispose() {},
        };
      },
      registerSettingsPage: (spec) => {
        remoteCtx._settingsSpec = spec;
        return { id: spec.id, open: () => null, update() {}, dispose() {} };
      },
      openPanel: (opts) => {
        lastPanelState = opts.state;
        return {
          kind: 'panel',
          update(_tree, nextState) {
            lastPanelState = nextState;
          },
          close() {},
        };
      },
      openModal: () => ({ kind: 'modal', bodyEl: null, close() {} }),
      openPopup: () => ({ kind: 'popup', close() {} }),
      createStyleElementSafe: (cssText) => {
        const s = doc.createElement('style');
        s.textContent = String(cssText || '');
        return s;
      },
    },
    storage: {
      get: async () => undefined,
      set: async () => true,
      onDidChange: () => () => {},
    },
    configBridge: {
      scopes: [
        { scopeId: 'antigravity:mcp-config', access: 'rw', maxBytes: 262144 },
        { scopeId: 'antigravity:plugin-mcp-configs', access: 'ro', maxBytes: 262144 },
        { scopeId: 'antigravity:mcp-config-legacy', access: 'ro', maxBytes: 262144 },
      ],
      async read(scopeId) {
        if (!bridgeConnected) {
          return { ok: false, scopeId, status: 'unavailable', data: null, rawText: null, sha256: null, reason: 'ERR_REMOTE_HOST_NOT_CONNECTED' };
        }
        if (scopeId === 'antigravity:mcp-config') {
          return {
            ok: true,
            scopeId,
            status: 'ok',
            data: { mcpServers: { pairedSrv: { url: 'https://paired.example/mcp' } } },
            rawText: null,
            sha256: 'paired-sha-1',
          };
        }
        return { ok: true, scopeId, status: 'missing', data: null, rawText: null, sha256: null };
      },
      async write() {
        if (!bridgeConnected) return { ok: false, reason: 'ERR_REMOTE_HOST_NOT_CONNECTED', currentSha256: null };
        return { ok: true, currentSha256: 'paired-sha-2' };
      },
    },
    lifecycle: {
      signal: new AbortController().signal,
      onDispose: () => {},
      addManagedListener: () => () => {},
      runSafe: (fn) => fn(),
    },
  };

  const runtime = createHostRuntime({ ctx: remoteCtx, doc });
  const shell = createMcpV3Shell({ runtime, doc, win: null });
  shell.start();
  await waitForCondition(
    () => lastStatusUpdate?.badge === '!',
    'NMCP-TC-041 initial disconnected badge'
  );

  // 1. Disconnected initial state: clean guidance notice, badge '!', zero crash, zero URL/token inputs
  assert.equal(lastStatusUpdate.badge, '!');
  shell.openQuickPanel();
  await waitForCondition(
    () => lastPanelState?.mode === 'remote-bridge-disconnected',
    'NMCP-TC-041 quick panel disconnected state'
  );
  assert.equal(lastPanelState.mode, 'remote-bridge-disconnected');
  assert.equal(lastPanelState.showRemoteBridgeNotice, true);
  assert.equal(lastPanelState.hasError, false);

  const canvasRoot = doc.createElement('div');
  remoteCtx._settingsSpec.render(canvasRoot, { kind: 'modal', bodyEl: canvasRoot, close() {} });
  await waitForCondition(
    () => Boolean(canvasRoot.querySelector('[data-testid="remote-bridge-disconnected-notice"]')),
    'NMCP-TC-041 disconnected settings notice'
  );
  const panelRoot = canvasRoot.querySelector('[data-agy-mcp-native-panel="true"]');
  assert.equal(panelRoot.getAttribute('data-agy-mcp-mode'), 'remote-bridge-disconnected');
  const notice = panelRoot.querySelector('[data-testid="remote-bridge-disconnected-notice"]');
  assert.ok(notice, 'Disconnected state must render Host Bridge guidance notice');
  assert.ok(notice.textContent.includes('원격 웹 우측 하단 Addons → Host Bridge 탭에서 데스크톱 호스트를 연결하세요'));
  assert.equal(panelRoot.querySelector('input'), null, 'Disconnected state must not render any plugin URL/token input');

  // 2. Pair via host:remote-bridge-changed { connected: true } -> auto-reloads live Desktop servers
  bridgeConnected = true;
  for (const fn of eventListeners.get('host:remote-bridge-changed') || []) {
    fn({ connected: true, baseUrl: 'http://127.0.0.1:19384' });
  }
  await waitForCondition(
    () =>
      lastStatusUpdate?.badge === '1' &&
      lastPanelState?.mode === 'host-bridge' &&
      Boolean(panelRoot.querySelector('[data-testid="global-server-pairedSrv"]')),
    'NMCP-TC-041 connected auto-reload'
  );

  assert.equal(lastStatusUpdate.badge, '1', 'Status badge must auto-update to live server count on connect');
  assert.equal(lastPanelState.mode, 'host-bridge');
  assert.equal(lastPanelState.showRemoteBridgeNotice, false);
  assert.equal(lastPanelState.serverCount, 1);
  assert.equal(panelRoot.getAttribute('data-agy-mcp-mode'), 'host-bridge');
  assert.equal(panelRoot.querySelector('[data-testid="remote-bridge-disconnected-notice"]'), null);
  assert.ok(panelRoot.querySelector('[data-testid="global-server-pairedSrv"]'), 'Live Desktop server must auto-render after pairing');

  // 3. Disconnect via host:remote-bridge-changed { connected: false } -> cleanly reverts to guidance notice
  bridgeConnected = false;
  for (const fn of eventListeners.get('host:remote-bridge-changed') || []) {
    fn({ connected: false, baseUrl: null });
  }
  await waitForCondition(
    () =>
      lastStatusUpdate?.badge === '!' &&
      lastPanelState?.mode === 'remote-bridge-disconnected' &&
      Boolean(panelRoot.querySelector('[data-testid="remote-bridge-disconnected-notice"]')),
    'NMCP-TC-041 disconnect revert'
  );

  assert.equal(lastStatusUpdate.badge, '!');
  assert.equal(lastPanelState.mode, 'remote-bridge-disconnected');
  assert.equal(lastPanelState.showRemoteBridgeNotice, true);
  assert.equal(panelRoot.getAttribute('data-agy-mcp-mode'), 'remote-bridge-disconnected');
  assert.ok(panelRoot.querySelector('[data-testid="remote-bridge-disconnected-notice"]'));

  shell.dispose();
}));

test('NMCP-TC-042 (Real Chromium CDP E2E + Real Extenra kernel-bundle.cjs + Real Blink MutationObserver): mounted Customizations MCP header button survives 250ms idle MutationObserver window and 120ms real mouse hold with mid-click DOM mutation without node recreation, and real CDP mousePressed->mouseReleased click opens Full Editor modal cleanly', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0022', async (t) => {
  const kernelBundlePath = resolveExtenraKernelBundlePath();
  if (!kernelBundlePath) {
    if (IS_CI) {
      assert.fail('Extenra dist/runtime/renderer/kernel-bundle.cjs must be available in CI (set EXTENRA_ROOT) — zero skips allowed');
    }
    t.skip('Extenra kernel-bundle.cjs is not present in this checkout');
    return;
  }
  const testHarnessPath = requireExtenraTestHarnessOrSkip(t, ROOT_DIR);
  if (!testHarnessPath) return;

  const browserBin = findChromiumBinary();
  if (!browserBin || typeof WebSocket !== 'function') {
    if (IS_CI) {
      assert.fail('Headless Chromium/Edge binary and global WebSocket must be available in CI — zero skips allowed');
    }
    t.skip('Headless Chromium/Edge binary or global WebSocket is unavailable on this host');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const kernelBundleSrc = fs.readFileSync(kernelBundlePath, 'utf8');
  const testHarnessSrc = fs.readFileSync(testHarnessPath, 'utf8');
  const rendererBootScript = buildModularRendererBrowserScript(ROOT_DIR, { mode: 'kernel' });
  const { desktopTargets } = loadExtenraHostProfiles();
  const hostToken = 'extenra-cdp-e2e-host-token-v335';

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-extenra-v335-cdp-'));
  const profileDir = path.join(tmpDir, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });

  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 24px; background: #111; color: #eee; font-family: sans-serif; }
    #mcp-header-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; border: 1px solid #333; border-radius: 8px; }
    #mcp-right-actions { display: flex; align-items: center; gap: 8px; }
    button { padding: 6px 12px; cursor: pointer; }
  </style>
</head>
<body>
  <div data-testid="conversation-view">
    <div>
      <span>MCP 서버</span>
      <div id="decoy-btns"><button type="button">Copy</button></div>
    </div>
  </div>
  <div id="customizations-page">
    <div id="mcp-header-row">
      <div>
        <button type="button" id="mcp-toggle-btn">
          <span>MCP 서버</span>
          <span>3</span>
          <svg width="12" height="12" viewBox="0 0 12 12"></svg>
        </button>
      </div>
      <div id="mcp-right-actions">
        <button type="button" id="mcp-cfg-btn">설정</button>
        <button type="button" id="mcp-add-btn">+</button>
      </div>
    </div>
  </div>
  <script src="/kernel-bundle.cjs"></script>
  <script src="/test-harness-browser.js"></script>
  <script>
    (function () {
      'use strict';
      const manifest = ${JSON.stringify(manifest)};
      const uiSectionTargets = ${JSON.stringify(desktopTargets)};
      const hostToken = ${JSON.stringify(hostToken)};
      const kernel = window.__addonHostKernel;
      const hostBridge = {
        docGenId: 1,
        profileId: 'antigravity',
        setPortalClaim() {},
        saveSettings() { return Promise.resolve({ ok: true, snapshot: null }); },
        reportError() {},
        ping() { return Promise.resolve({ ok: true }); },
        readConfigScope(_pid, scopeId) {
          if (scopeId === 'antigravity:mcp-config') {
            return Promise.resolve({
              ok: true,
              scopeId,
              status: 'ok',
              data: { mcpServers: { ledger: { url: 'https://ledger.example/mcp' } } },
              rawText: null,
              sha256: 'cdp-v335-sha-1',
            });
          }
          return Promise.resolve({ ok: true, scopeId, status: 'missing', data: null, rawText: null, sha256: null });
        },
        writeConfigScope() {
          return Promise.resolve({ ok: true, currentSha256: 'cdp-v335-sha-2' });
        },
      };
      const bootRes = kernel.boot({
        docGenId: 1,
        hostToken,
        hostProfileId: 'antigravity',
        surface: 'desktop',
        hostBridge,
        uiSectionTargets,
      });
      kernel.setHostLocale('ko-KR', hostToken);
      const cbScopes = (manifest.permissions && manifest.permissions.configBridge && manifest.permissions.configBridge.scopes) || [];
      const pluginMeta = {
        pluginId: manifest.pluginId,
        displayName: manifest.displayName,
        version: manifest.version,
        schemaVersion: 4,
        apiVersion: 3,
        sourceSchemaVersion: 4,
        trustLevel: 'trusted',
        hasSettingsBridge: false,
        hasConfigBridge: true,
        configScopes: cbScopes,
        permissions: manifest.permissions,
        uiSlots: [],
        isolation: {},
      };
      const staged = kernel.stagePluginHandle(pluginMeta, hostToken, null);
      const harness = window.ExtenraTestHarness.createKernelTestHarness(kernel, hostToken);
      window.__EXTENRA_TEST__ = { bootRes, kernel, harness, hostToken, runNonce: staged.runNonce, pluginId: manifest.pluginId };
      window.__EXTENRA_CDP_TEST__ = window.__EXTENRA_TEST__;
    })();
  </script>
  <script src="/addon-renderer.js"></script>
</body>
</html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/kernel-bundle.cjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(kernelBundleSrc);
      return;
    }
    if (req.url === '/test-harness-browser.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(testHarnessSrc);
      return;
    }
    if (req.url === '/addon-renderer.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(rendererBootScript);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const session = await launchCdpSession({ browserBin, profileDir });
  try {
    const { cdp, evalMain, exceptions } = session;
    const btnSelector = `[data-addon-host-section-action-btn="${manifest.pluginId}:${V3_IDS.SECTION_ACTION}"]`;
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` });

    assert.equal(
      await waitUntil(() => evalMain(`Boolean(document.querySelector(${JSON.stringify(btnSelector)}))`), 8000, 30),
      true,
      'Real Extenra kernel must mount section action button on Antigravity MCP header DOM in Chromium'
    );

    const mountCheck = await evalMain(`(() => {
      const btn = document.querySelector(${JSON.stringify(btnSelector)});
      const rightActions = document.getElementById('mcp-right-actions');
      const decoyBtns = document.getElementById('decoy-btns');
      window.__btnBefore = btn;
      window.__btnRemovedCount = 0;
      window.__btnAddedCount = 0;
      const spy = new MutationObserver((records) => {
        for (const r of records) {
          for (const n of r.removedNodes) {
            if (n.nodeType === 1 && (n.matches(${JSON.stringify(btnSelector)}) || n.querySelector(${JSON.stringify(btnSelector)}))) {
              window.__btnRemovedCount += 1;
            }
          }
          for (const n of r.addedNodes) {
            if (n.nodeType === 1 && (n.matches(${JSON.stringify(btnSelector)}) || n.querySelector(${JSON.stringify(btnSelector)}))) {
              window.__btnAddedCount += 1;
            }
          }
        }
      });
      spy.observe(rightActions, { childList: true, subtree: true });
      window.__btnSpy = spy;
      const rect = btn.getBoundingClientRect();
      return {
        bootOk: Boolean(window.__EXTENRA_CDP_TEST__.bootRes && window.__EXTENRA_CDP_TEST__.bootRes.ok),
        text: btn.textContent.trim(),
        mountedBeforeCfg: rightActions.firstElementChild.getAttribute('data-addon-host-section-actions'),
        decoyCount: decoyBtns.children.length,
        width: rect.width,
        height: rect.height,
      };
    })()`);
    assert.equal(mountCheck.bootOk, true);
    assert.equal(mountCheck.text, 'MCP 매니저');
    assert.equal(mountCheck.mountedBeforeCfg, V3_IDS.SECTION_TARGET);
    assert.equal(mountCheck.decoyCount, 1, 'Decoy inside conversation-view must NEVER receive a section action');
    assert.ok(mountCheck.width > 0 && mountCheck.height > 0, 'Mounted section action button must have non-zero layout bounds');

    // Wait 250ms idle under real Blink MutationObserver to prove 0 DOM destruction cycles (v3.3.4 destroyed ~7 nodes in 285ms)
    await sleepWindow(250);
    const idleCheck = await evalMain(`(() => {
      const current = document.querySelector(${JSON.stringify(btnSelector)});
      const rect = current ? current.getBoundingClientRect() : null;
      return {
        sameNode: current === window.__btnBefore,
        connected: Boolean(window.__btnBefore && window.__btnBefore.isConnected),
        removedCount: window.__btnRemovedCount,
        addedCount: window.__btnAddedCount,
        x: rect ? rect.left + rect.width / 2 : 0,
        y: rect ? rect.top + rect.height / 2 : 0,
      };
    })()`);
    assert.equal(idleCheck.sameNode, true, 'Button DOM node must not be replaced during 250ms Blink MutationObserver window');
    assert.equal(idleCheck.connected, true);
    assert.equal(idleCheck.removedCount, 0, 'Real Blink MutationObserver must cause 0 button removals');
    assert.equal(idleCheck.addedCount, 0, 'Real Blink MutationObserver must cause 0 button re-insertions');

    // Real user click sequence: mousePressed -> unrelated DOM mutation + 120ms hold -> mouseReleased
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: idleCheck.x, y: idleCheck.y, button: 'left', clickCount: 1 });
    await evalMain(`(() => {
      const noise = document.createElement('span');
      noise.id = 'unrelated-host-mutation';
      noise.textContent = 'tick';
      document.body.appendChild(noise);
    })()`);
    await sleepWindow(120);

    const midHoldCheck = await evalMain(`(() => {
      const current = document.querySelector(${JSON.stringify(btnSelector)});
      return {
        sameNode: current === window.__btnBefore,
        connected: Boolean(window.__btnBefore && window.__btnBefore.isConnected),
        removedCount: window.__btnRemovedCount,
      };
    })()`);
    assert.equal(midHoldCheck.sameNode, true, 'Button DOM node must remain identical throughout 120ms mouse hold + external DOM mutation');
    assert.equal(midHoldCheck.connected, true);
    assert.equal(midHoldCheck.removedCount, 0);

    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: idleCheck.x, y: idleCheck.y, button: 'left', clickCount: 1 });

    // Real Chromium native click dispatch must open Extenra Tier-3 Full Editor modal and render MCP server card
    assert.equal(
      await waitUntil(
        () =>
          evalMain(`(() => {
            const { harness, pluginId, lastCanvasEl } = window.__EXTENRA_CDP_TEST__;
            const modal = harness.getOverlays({ pluginId, kind: 'modal' })[0];
            return Boolean(modal?.open && lastCanvasEl?.querySelector('[data-testid="global-server-ledger"]'));
          })()`),
        8000,
        30
      ),
      true,
      'Real CDP mousePressed->120ms hold->mouseReleased click on mounted Customizations MCP button must open Full Editor modal'
    );

    const teardownCheck = await evalMain(`(() => {
      window.__btnSpy.disconnect();
      const { harness, pluginId } = window.__EXTENRA_CDP_TEST__;
      const kernelErrors = harness.getErrors();
      const disposed = harness.disposePlugin(pluginId);
      const summary = harness.getMountedArtifactSummary(pluginId);
      return {
        kernelErrorCount: kernelErrors.length,
        disposed,
        remainingButtons: document.querySelectorAll(${JSON.stringify(btnSelector)}).length,
        remainingDialogs: summary.overlayCount,
      };
    })()`);
    assert.equal(teardownCheck.kernelErrorCount, 0, 'Real Extenra kernel must record 0 plugin errors');
    assert.equal(teardownCheck.disposed, true);
    assert.equal(teardownCheck.remainingButtons, 0);
    assert.equal(teardownCheck.remainingDialogs, 0);
    assert.equal(exceptions.length, 0, 'Chromium page must record 0 uncaught JS exceptions');
  } finally {
    await session.close();
    await new Promise((r) => server.close(r));
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {}
  }
}));

test('NMCP-TC-058 (@extenra/sdk Scope Actions OAuth Parity): modular bundle/renderer/** renders live auth badges and completes REDIRECT/PASTE/disconnect flows via real createTestHost({ onConfigScopeAction }) (with legacy graceful fallback)', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0023', async (t) => {
  const sdk = loadAddonHostSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (IS_CI) {
      assert.fail('@extenra/sdk must be available in CI (set EXTENRA_ROOT / EXTENRA_SDK_PATH) — zero skips allowed');
    }
    t.skip('@extenra/sdk sibling repository is not present in this checkout');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const { desktopTargets } = loadExtenraHostProfiles();
  const actionLog = [];
  let testAuthed = false;
  let prodAuthed = true;
  let nextStartMode = 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT';

  const host = sdk.createTestHost({
    surface: 'desktop',
    locale: 'ko-KR',
    themeMode: 'dark',
    viewport: { width: 1280, height: 800 },
    uiSectionTargets: desktopTargets,
    confirmResult: true,
    configScopes: {
      'antigravity:mcp-config': {
        data: {
          mcpServers: {
            test_server_mcp: { url: 'https://ssh-test-mcp.example.com/mcp' },
            prod_server_mcp: { url: 'https://ssh-mcp-portal.example.com/mcp' },
          },
        },
        sha256: 'oauth-init-sha',
      },
    },
    onConfigScopeAction: async (scopeId, actionId, payload, meta) => {
      actionLog.push({ scopeId, actionId, payload, pluginId: meta?.pluginId || null });
      if (actionId === 'get-states') {
        return {
          ok: true,
          scopeId,
          actionId,
          isLoading: false,
          servers: {
            test_server_mcp: testAuthed
              ? { status: 'MCP_SERVER_STATUS_READY', toolCount: 27, hasAuthToken: true, needsAuth: false, error: null }
              : { status: 'MCP_SERVER_STATUS_ERROR', toolCount: 0, hasAuthToken: false, needsAuth: true, error: 'Unauthorized' },
            prod_server_mcp: prodAuthed
              ? { status: 'MCP_SERVER_STATUS_READY', toolCount: 27, hasAuthToken: true, needsAuth: false, error: null }
              : { status: 'MCP_SERVER_STATUS_ERROR', toolCount: 0, hasAuthToken: false, needsAuth: true, error: 'Unauthorized' },
          },
          reason: null,
        };
      }
      if (actionId === 'start-oauth') {
        return {
          ok: true,
          scopeId,
          actionId,
          serverName: payload.serverName,
          mode: nextStartMode,
          authUrl: 'https://auth.example.com/oauth/authorize',
          opened: nextStartMode === 'PLUGIN_AUTH_SIGN_IN_MODE_REDIRECT' && payload.openBrowser !== false,
          reason: null,
        };
      }
      if (actionId === 'complete-oauth') {
        testAuthed = true;
        return {
          ok: true,
          scopeId,
          actionId,
          serverName: payload.serverName,
          hostRefreshed: true,
          hostRefreshReason: null,
          reason: null,
        };
      }
      if (actionId === 'disconnect-oauth') {
        if (payload.serverName === 'prod_server_mcp') prodAuthed = false;
        return {
          ok: true,
          scopeId,
          actionId,
          serverName: payload.serverName,
          hostRefreshed: true,
          hostRefreshReason: null,
          reason: null,
        };
      }
      return { ok: false, reason: 'ERR_UNKNOWN_ACTION' };
    },
  });

  const ctx = await host.mountPlugin(manifest, (addonCtx) => {
    runAssembledRendererInSdkHost(host, addonCtx);
  });
  await waitForCondition(
    () => host.getSettingsPages().length === 1,
    'NMCP-TC-058 initial plugin mount'
  );

  const modalHandle = ctx.ui.invokeCommand(manifest.pluginId, V3_IDS.CMD_OPEN_MANAGER);
  const supportsScopeActions = typeof ctx.configBridge?.invokeAction === 'function';
  await waitForCondition(() => {
    const pr = modalHandle?.bodyEl?.querySelector('[data-agy-mcp-native-panel="true"]');
    if (!pr) return false;
    return supportsScopeActions
      ? Boolean(pr.querySelector('[data-testid="auth-badge-test_server_mcp"]'))
      : Boolean(pr.querySelector('[data-testid="status-badge-test_server_mcp"]'));
  }, 'NMCP-TC-058 oauth panel rendered');
  const panelRoot = modalHandle.bodyEl.querySelector('[data-agy-mcp-native-panel="true"]');
  assert.ok(panelRoot, 'Full Editor Modal must mount NativeMcpPanel');

  if (!supportsScopeActions) {
    // Older Extenra hosts without scope actions gracefully fall back to Configured without OAuth buttons
    assert.equal(panelRoot.querySelector('[data-testid="status-badge-test_server_mcp"]').textContent, '설정됨');
    assert.equal(panelRoot.querySelector('[data-testid="btn-auth-test_server_mcp"]'), null);
    assert.equal(panelRoot.querySelector('[data-testid="btn-logout-prod_server_mcp"]'), null);
    assert.equal(host.getErrors().length, 0);
    assert.equal(host.disposePlugin(manifest.pluginId), true);
    return;
  }

  // Live get-states + OAuth parity
  assert.ok(actionLog.some((a) => a.scopeId === 'antigravity:mcp-config' && a.actionId === 'get-states'));
  assert.equal(panelRoot.querySelector('[data-testid="auth-badge-test_server_mcp"]').textContent, '인증 필요');
  assert.equal(panelRoot.querySelector('[data-testid="btn-auth-test_server_mcp"]').textContent, '인증하기');
  assert.equal(panelRoot.querySelector('[data-testid="auth-badge-prod_server_mcp"]').textContent, '인증됨');
  assert.equal(panelRoot.querySelector('[data-testid="status-badge-prod_server_mcp"]').textContent, '준비됨 · 도구 27개');
  assert.equal(panelRoot.querySelector('[data-testid="btn-logout-prod_server_mcp"]').textContent, '로그아웃');

  // 1. Desktop REDIRECT flow + manual check status
  panelRoot.querySelector('[data-testid="btn-auth-test_server_mcp"]').click();
  await waitForCondition(
    () =>
      actionLog.some((a) => a.actionId === 'start-oauth') &&
      Boolean(panelRoot.querySelector('[data-testid="btn-check-oauth-status"]')),
    'NMCP-TC-058 start-oauth redirect UI'
  );
  const startCall = actionLog.find((a) => a.actionId === 'start-oauth');
  assert.ok(startCall, 'Clicking Authenticate must invoke start-oauth scope action');
  assert.equal(startCall.payload.serverName, 'test_server_mcp');
  assert.equal(startCall.payload.openBrowser, true);
  assert.ok(panelRoot.querySelector('[data-testid="btn-check-oauth-status"]'));

  testAuthed = true;
  panelRoot.querySelector('[data-testid="btn-check-oauth-status"]').click();
  await waitForCondition(
    () => panelRoot.querySelector('[data-testid="auth-badge-test_server_mcp"]')?.textContent === '인증됨',
    'NMCP-TC-058 check-oauth-status updated badge'
  );
  assert.equal(panelRoot.querySelector('[data-testid="auth-badge-test_server_mcp"]').textContent, '인증됨');

  // 2. Disconnect OAuth on prod_server_mcp -> confirm in real Extenra confirm dialog via TestHarnessV1
  const findConfirmDialog = () =>
    host.getDialogs({ pluginId: manifest.pluginId, mode: 'confirm' })[0] || null;
  panelRoot.querySelector('[data-testid="btn-logout-prod_server_mcp"]').click();
  await waitForCondition(() => Boolean(findConfirmDialog()), 'NMCP-TC-058 confirm dialog opened');
  const confirmDialog = findConfirmDialog();
  assert.ok(confirmDialog, 'Clicking Sign Out must open Extenra native confirm dialog');
  host.respondDialog(confirmDialog.id, { action: 'confirm', trusted: true });
  await waitForCondition(
    () =>
      actionLog.some((a) => a.actionId === 'disconnect-oauth' && a.payload.serverName === 'prod_server_mcp') &&
      panelRoot.querySelector('[data-testid="auth-badge-prod_server_mcp"]')?.textContent === '인증 필요',
    'NMCP-TC-058 disconnect-oauth completed'
  );
  assert.ok(actionLog.some((a) => a.actionId === 'disconnect-oauth' && a.payload.serverName === 'prod_server_mcp'));
  assert.equal(panelRoot.querySelector('[data-testid="auth-badge-prod_server_mcp"]').textContent, '인증 필요');

  // 3. PASTE flow on prod_server_mcp (after logout) -> complete-oauth
  nextStartMode = 'PLUGIN_AUTH_SIGN_IN_MODE_PASTE';
  panelRoot.querySelector('[data-testid="btn-auth-prod_server_mcp"]').click();
  await waitForCondition(
    () => Boolean(panelRoot.querySelector('[data-testid="input-oauth-code"]')),
    'NMCP-TC-058 paste oauth input rendered'
  );
  const codeInput = panelRoot.querySelector('[data-testid="input-oauth-code"]');
  assert.ok(codeInput, 'PASTE mode must render input-oauth-code');
  codeInput.value = 'extenra-v3312-code';
  codeInput.dispatchEvent({ type: 'input', target: codeInput });
  panelRoot.querySelector('[data-testid="btn-complete-oauth"]').click();
  await waitForCondition(
    () =>
      actionLog.some(
        (a) =>
          a.actionId === 'complete-oauth' &&
          a.payload.serverName === 'prod_server_mcp' &&
          a.payload.authorizationCode === 'extenra-v3312-code'
      ),
    'NMCP-TC-058 complete-oauth invoked'
  );
  assert.ok(
    actionLog.some(
      (a) =>
        a.actionId === 'complete-oauth' &&
        a.payload.serverName === 'prod_server_mcp' &&
        a.payload.authorizationCode === 'extenra-v3312-code'
    )
  );

  assert.equal(host.getErrors().length, 0, 'Real Extenra SDK host must record 0 plugin errors');
  assert.equal(host.disposePlugin(manifest.pluginId), true);
}));

test('NMCP-TC-063 (@extenra/sdk v3.5.0 Full-Stack Parity): modular bundle/renderer/** uses configBridge backups, item.meta, hasSectionTarget, openHostBridgeDialog, openExternal, clipboard, security.redactText, rich Quick Panel list items, and whenDomReady deferred boot', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0024', async (t) => {
  const sdk = loadAddonHostSdk();
  if (!sdk || typeof sdk.createTestHost !== 'function') {
    if (IS_CI) {
      assert.fail('@extenra/sdk must be available in CI (set EXTENRA_ROOT / EXTENRA_SDK_PATH) — zero skips allowed');
    }
    t.skip('@extenra/sdk sibling repository is not present in this checkout');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

  let hostBridgeDialogOpened = 0;
  const clipboardWrites = [];
  const externalOpens = [];

  // 1. Desktop v3.5.0 host WITH section target & backup support
  const desktopHost = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '3.5.0',
    locale: 'en',
    uiSectionTargets: {
      'customizations.mcp-servers.header': { headingTexts: ['MCP Servers', 'MCP 서버'] },
    },
    onOpenHostBridgeDialog: () => {
      hostBridgeDialogOpened += 1;
      return { ok: true, reason: null };
    },
    onClipboardWrite: (text) => {
      clipboardWrites.push(text);
      return { ok: true, reason: null };
    },
    onOpenExternal: (url) => {
      externalOpens.push(url);
      return { ok: true, reason: null };
    },
    configScopes: {
      'antigravity:mcp-config': {
        data: { mcpServers: { initial_srv: { url: 'https://initial.example/mcp' } } },
        sha256: 'sha-v1',
      },
      'antigravity:plugin-mcp-configs': { data: { items: [] }, sha256: 'sha-p1' },
      'antigravity:mcp-config-legacy': { data: { mcpServers: {} }, sha256: 'sha-l1' },
    },
  });

  const desktopCtx = await desktopHost.mountPlugin(manifest, (ctx) => {
    runAssembledRendererInSdkHost(desktopHost, ctx);
  });
  await waitForCondition(
    () => desktopHost.getSectionActions().length === 1,
    'NMCP-TC-063 desktopHost mounted section action'
  );

  // Section Action registered because hasSectionTarget('customizations.mcp-servers.header') === true
  assert.deepEqual(
    desktopHost.getSectionActions().map((a) => a.id),
    ['mcp-manager']
  );

  // Real v3.5.0 configBridge backup list + restore round-trip through our HostBridgeConfigStore
  const { createHostRuntime } = await import('../../src/adapters/antigravity/renderer/host-runtime.mjs');
  const runtime = createHostRuntime({ ctx: desktopCtx, doc: desktopHost.doc });
  assert.equal(runtime.hostVersion, '3.5.0');
  const svc = runtime.createConfigService();
  assert.equal(typeof svc.configStore.listBackups, 'function');
  assert.equal(typeof svc.configStore.restoreLastBackup, 'function');

  // Write a second config so Extenra test-host records a backup of initial_srv
  const snap1 = await svc.getSnapshot({ includeRawText: true });
  const write2 = await svc.upsertServer({
    name: 'second_srv',
    spec: { url: 'https://second.example/mcp' },
    expectedSha256: snap1.globalConfig.sha256,
  });
  assert.equal(write2.ok, true);

  const backups = await svc.configStore.listBackups();
  assert.equal(backups.ok, true);
  assert.ok(backups.backups.length >= 1, 'v3.5.0 listBackups must list the backup created on write');

  const restored = await svc.restoreBackup({
    expectedSha256: write2.sha256,
    backupFileName: backups.backups[0].fileName,
  });
  assert.equal(restored.ok, true);
  assert.equal(restored.restoredFrom, backups.backups[0].fileName);

  const snapAfterRestore = await svc.getSnapshot();
  assert.deepEqual(
    snapAfterRestore.globalConfig.servers.map((s) => s.name),
    ['initial_srv']
  );

  // v3.5.0 runtime facades delegate to real Extenra host callbacks
  assert.equal(runtime.openHostBridgeDialog().ok, true);
  assert.equal(hostBridgeDialogOpened, 1);
  assert.equal((await runtime.writeClipboardText('hello-v350')).ok, true);
  assert.deepEqual(clipboardWrites, ['hello-v350']);
  assert.equal((await runtime.openExternal('https://auth.example.com/login')).ok, true);
  assert.deepEqual(externalOpens, ['https://auth.example.com/login']);
  assert.equal(runtime.hasSectionTarget('customizations.mcp-servers.header'), true);
  assert.equal(runtime.hasSectionTarget('nonexistent.target'), false);

  // Locale switch updates registered command labels via getLabel/update()
  desktopHost.setLocale('ko');
  await waitForCondition(
    () => desktopCtx.ui.listCommands().some((c) => c.label.includes('MCP 매니저')),
    'NMCP-TC-063 Korean command label update'
  );
  const koCmds = desktopCtx.ui.listCommands().map((c) => c.label);
  assert.ok(koCmds.some((l) => l.includes('MCP 매니저')), `Expected Korean command label, got: ${JSON.stringify(koCmds)}`);

  assert.equal(desktopHost.getErrors().length, 0);
  assert.equal(desktopHost.disposePlugin(manifest.pluginId), true);

  // 2. Host WITHOUT customizations.mcp-servers.header target skips registerSectionAction cleanly
  const noTargetHost = sdk.createTestHost({
    surface: 'remote-web',
    hostVersion: '6.1.0',
    remoteBridgeConnected: false,
    uiSectionTargets: {},
  });
  await noTargetHost.mountPlugin(manifest, (ctx) => {
    runAssembledRendererInSdkHost(noTargetHost, ctx);
  });
  await waitForCondition(
    () => noTargetHost.getStatusItems().length === 1,
    'NMCP-TC-063 noTargetHost status item mounted'
  );
  assert.deepEqual(noTargetHost.getSectionActions(), [], 'Must not register section action when hasSectionTarget is false');
  assert.equal(noTargetHost.getStatusItems().length, 1, 'Remote Web must still register status item');
  assert.equal(noTargetHost.getErrors().length, 0);
  assert.equal(noTargetHost.disposePlugin(manifest.pluginId), true);

  // 3. Deferred start via lifecycle.whenDomReady() when doc.readyState === 'loading'
  const loadingHost = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '6.1.0',
    uiSectionTargets: {
      'customizations.mcp-servers.header': { headingTexts: ['MCP Servers'] },
    },
  });
  loadingHost.doc.readyState = 'loading';
  await loadingHost.mountPlugin(manifest, (ctx) => {
    runAssembledRendererInSdkHost(loadingHost, ctx);
  });
  assert.equal(loadingHost.getSettingsPages().length, 0, 'Must defer shell.start() while doc.readyState === loading');
  loadingHost.doc.readyState = 'interactive';
  loadingHost.doc.dispatchEvent({ type: 'DOMContentLoaded' });
  await waitForCondition(
    () => loadingHost.getSettingsPages().length === 1,
    'NMCP-TC-063 deferred shell start on DOMContentLoaded'
  );
  assert.equal(loadingHost.getSettingsPages().length, 1, 'Must start shell once DOMContentLoaded resolves whenDomReady()');
  assert.equal(loadingHost.getErrors().length, 0);
  assert.equal(loadingHost.disposePlugin(manifest.pluginId), true);
}));

test('NMCP-TC-066 (@extenra/sdk v4.0.0 Updates, Static Check, Least-Privilege Isolation & Manifest Validation Parity): addon-manifest.json passes real Extenra v4.0.0 manifest-validator and ag-addon check, rejects older hosts below 4.0.0, preserves ctx.net === undefined, syncs central ctx.i18n.setLocale, works with ctx.env.onRemoteBridgeChange without permissions.events, Desktop ctx.updates check/requestUpdate/requiresHostApproval/emitUpdateStatus work end-to-end, and Remote Web guards ERR_UPDATE_DESKTOP_ONLY', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0025', async (t) => {
  const sdk = loadAddonHostSdk();
  if (!sdk) {
    if (process.env.CI === 'true') {
      assert.fail('Extenra SDK must be available in CI (EXTENRA_ROOT / EXTENRA_SDK_PATH)');
    }
    t.skip('Extenra SDK not found locally');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

  // 1. Validate addon-manifest.json against real Extenra v4.0.0 manifest-validator.js & ag-addon check
  const extenraRoot = resolveExtenraRoot();
  if (extenraRoot) {
    const validatorPath = path.join(extenraRoot, 'src', 'core', 'manifest-validator.js');
    if (fs.existsSync(validatorPath)) {
      const require = createRequire(import.meta.url);
      const { createManifestValidator } = require(validatorPath);
      const validator = createManifestValidator();
      const validation = validator.validate(manifest, {
        hostVersion: '6.1.0',
        hostProfileId: 'antigravity-desktop',
        compatibleHostProfiles: ['antigravity-desktop', 'antigravity-remote-web'],
        checkFilesExist: false,
      });
      assert.equal(
        validation.ok,
        true,
        `addon-manifest.json must pass Extenra v6.1.0 validator: ${JSON.stringify(validation)}`
      );
      const newerValidation = validator.validate(manifest, {
        hostVersion: '6.2.0',
        hostProfileId: 'antigravity-desktop',
        compatibleHostProfiles: ['antigravity-desktop', 'antigravity-remote-web'],
        checkFilesExist: false,
      });
      assert.equal(
        newerValidation.ok,
        true,
        `addon-manifest.json must remain compatible with Extenra v6.1.0+: ${JSON.stringify(newerValidation)}`
      );
      const belowMin = validator.validate(manifest, {
        hostVersion: '6.0.1',
        hostProfileId: 'antigravity-desktop',
        compatibleHostProfiles: ['antigravity-desktop', 'antigravity-remote-web'],
        checkFilesExist: false,
      });
      assert.equal(
        belowMin.ok,
        false,
        `addon-manifest.json must reject hosts below minHostVersion 6.1.0: ${JSON.stringify(belowMin)}`
      );
    }
    const agAddonBin = path.join(extenraRoot, 'packages', 'sdk', 'bin', 'ag-addon.js');
    if (fs.existsSync(agAddonBin)) {
      const { spawnSync } = await import('node:child_process');
      const checkRes = spawnSync(process.execPath, [agAddonBin, 'check', '--policy', '1', '--format', 'json', '--', ROOT_DIR], {
        encoding: 'utf8',
        windowsHide: true,
      });
      assert.equal(checkRes.status, 0, `ag-addon check --policy 1 failed: ${checkRes.stdout}\n${checkRes.stderr}`);
      const parsed = JSON.parse(checkRes.stdout);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.policyVersion, 1);
      assert.equal(parsed.schemaVersion, 4);
      assert.equal(parsed.rendererBundleSha256, manifest.integrity.rendererBundleSha256);
      assert.deepEqual(parsed.diagnostics, []);
      assert.deepEqual(parsed.errors, []);
    }
  }

  // 2. Desktop v6.1.0 host with ctx.updates + emitUpdateStatus + requestUpdate + central setLocale + least-privilege ctx.net isolation
  const updateRequests = [];
  const desktopHost = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '6.1.0',
    initialPortAllocations: {
      'other-plugin': { companion: { port: 41234 } },
    },
    uiSectionTargets: {
      'customizations.mcp-servers.header': { headingTexts: ['MCP Servers'] },
    },
    updateState: {
      [manifest.pluginId]: {
        currentVersion: manifest.version,
        latestVersion: '5.1.0',
        updateAvailable: true,
        releaseTag: 'v5.1.0',
        releaseUrl: 'https://github.com/jaeseongs95/antigravity-mcp-manager/releases/tag/v5.1.0',
        source: 'jaeseongs95/antigravity-mcp-manager',
        trustedSource: true,
      },
    },
    onPluginUpdateRequest: async (pid) => {
      updateRequests.push(pid);
      return {
        ok: false,
        supported: true,
        applied: false,
        requiresHostApproval: true,
        pluginId: pid,
        version: '5.1.0',
        requiresTrustApproval: false,
        liveRendererBundleSha256: null,
        verifiedTier: null,
        signatureVerified: false,
        reason: 'ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL',
      };
    },
  });

  let mountedCtx = null;
  await desktopHost.mountPlugin(manifest, (ctx) => {
    mountedCtx = ctx;
    runAssembledRendererInSdkHost(desktopHost, ctx);
  });
  await waitForCondition(
    () => desktopHost.getSettingsPages().length === 1,
    'NMCP-TC-066 desktopHost mounted'
  );

  assert.equal(mountedCtx.net, undefined, 'Extenra v4.0.0 must keep ctx.net undefined when permissions.net is omitted');
  const rtDesktop = createHostRuntime({ ctx: mountedCtx, doc: desktopHost.doc });
  assert.equal(rtDesktop.writeSavedLang('ko'), true, 'writeSavedLang must sync central Extenra i18n locale');
  assert.equal(mountedCtx.i18n.getLanguage(), 'ko', 'Extenra central ctx.i18n.setLocale must reflect writeSavedLang');
  assert.equal(rtDesktop.hasUpdates(), true, 'Desktop v4.0.0 host must expose ctx.updates');
  const st = await rtDesktop.getUpdateStatus();
  assert.equal(st.ok, true);
  assert.equal(st.supported, true);
  assert.equal(st.updateAvailable, true);
  assert.equal(st.latestVersion, '5.1.0');

  const checked = await rtDesktop.checkForUpdates();
  assert.equal(checked.ok, true);
  assert.equal(checked.latestVersion, '5.1.0');

  const applied = await rtDesktop.requestSelfUpdate();
  assert.equal(applied.ok, false);
  assert.equal(applied.applied, false);
  assert.equal(applied.requiresHostApproval, true);
  assert.equal(applied.reason, 'ERR_TRUSTED_PLUGIN_REQUIRES_HOST_APPROVAL');
  assert.deepEqual(updateRequests, [manifest.pluginId]);

  // Shell live notification on emitUpdateStatus (deduplicated per latestVersion)
  desktopHost.emitUpdateStatus(manifest.pluginId, {
    ok: true,
    supported: true,
    currentVersion: manifest.version,
    latestVersion: '5.1.1',
    updateAvailable: true,
  });
  desktopHost.emitUpdateStatus(manifest.pluginId, {
    ok: true,
    supported: true,
    currentVersion: manifest.version,
    latestVersion: '5.1.1',
    updateAvailable: true,
  });
  const readDesktopToastText = () => desktopHost.getToasts().map((item) => item.message || '').join('\n');
  await waitForCondition(
    () => readDesktopToastText().includes('5.1.1'),
    'NMCP-TC-066 update status toast emitted'
  );
  const toastText = readDesktopToastText();
  const toastHits = toastText.split('5.1.1').length - 1;
  assert.equal(toastHits, 1, `Shell must emit exactly one toast per newly available version, got: ${toastText}`);
  assert.equal(typeof mountedCtx.lifecycle.createDisposableStore, 'function');
  assert.equal(typeof mountedCtx.lifecycle.onVisibilityChange, 'function');
  assert.equal(typeof mountedCtx.storage.compareAndSet, 'function');
  assert.equal(typeof mountedCtx.storage.getQuota, 'function');
  assert.equal(desktopHost.getErrors().length, 0);
  assert.equal(desktopHost.disposePlugin(manifest.pluginId), true);

  // 3. Remote Web v6.1.0 host must report supported: false / ERR_UPDATE_DESKTOP_ONLY, keep ctx.net undefined, expose native onRemoteBridgeChange without permissions.events, and expose real storage quota + atomic CAS
  const remoteHost = sdk.createTestHost({
    surface: 'remote-web',
    hostVersion: '6.1.0',
    uiSectionTargets: {
      'customizations.mcp-servers.header': { headingTexts: ['MCP Servers'] },
    },
  });
  let remoteCtx = null;
  await remoteHost.mountPlugin(manifest, (ctx) => {
    remoteCtx = ctx;
    runAssembledRendererInSdkHost(remoteHost, ctx);
  });
  await waitForCondition(
    () => remoteHost.getStatusItems().length === 1,
    'NMCP-TC-066 remoteHost mounted'
  );
  assert.equal(remoteCtx.net, undefined, 'Remote Web Extenra v4.0.0 must keep ctx.net undefined when permissions.net is omitted');
  const rtRemote = createHostRuntime({ ctx: remoteCtx, doc: remoteHost.doc });
  const unsubRemoteBridge = rtRemote.onRemoteBridgeChange(() => {});
  assert.equal(typeof unsubRemoteBridge, 'function', 'ctx.env.onRemoteBridgeChange must work without permissions.events');
  unsubRemoteBridge();
  const remoteQuota = await rtRemote.getStorageQuota();
  assert.ok(remoteQuota && remoteQuota.maxBytes > 0, 'Real Extenra v4.0.0 remote host must return valid storage quota');
  const remoteService = rtRemote.createConfigService();
  const draftSnap = await remoteService.getSnapshot();
  const draftSave = await remoteService.upsertServer({
    name: 'v490CasSrv',
    spec: { url: 'https://v490.example/mcp' },
    expectedSha256: draftSnap.globalConfig.sha256,
  });
  assert.equal(draftSave.ok, true, `Remote draft write via real Extenra compareAndSet must succeed: ${JSON.stringify(draftSave)}`);
  const remoteStatus = await rtRemote.getUpdateStatus();
  assert.equal(remoteStatus.supported, false);
  assert.equal(remoteStatus.updateAvailable, false);
  assert.equal(remoteStatus.reason, 'ERR_UPDATE_DESKTOP_ONLY');
  assert.equal(remoteHost.getErrors().length, 0);
  assert.equal(remoteHost.disposePlugin(manifest.pluginId), true);
}));

test('NMCP-TC-075 (@extenra/sdk v6.1.0 Per-Server Refresh End-to-End Parity): real Extenra v6.1.0 createTestHost routes refresh-server through built-in scopeAction to onConfigScopeRefresh(kind: "refresh-server"), updates live tool count via get-states, and gracefully falls back to configBridge.refresh when refresh-server is omitted or unsupported', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-INT-0026', async (t) => {
  const sdk = loadAddonHostSdk();
  if (!sdk) {
    if (process.env.CI === 'true') {
      assert.fail('Extenra SDK must be available in CI (EXTENRA_ROOT / EXTENRA_SDK_PATH)');
    }
    t.skip('Extenra SDK not found locally');
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const mcpData = {
    mcpServers: {
      veridger: { url: 'https://ledger-portal.example/mcp' },
      prod_server_mcp: { url: 'https://ssh-mcp.example/mcp' },
    },
  };

  // 1. Desktop v6.1.0 with built-in refresh-server scopeAction
  const desktopRefreshEvents = [];
  const desktopHost = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '6.1.0',
    configScopes: {
      'antigravity:mcp-config': {
        data: mcpData,
        supportsRefresh: true,
        actions: ['get-states', 'start-oauth', 'complete-oauth', 'disconnect-oauth', 'refresh-server'],
      },
    },
    onConfigScopeRefresh: async (scopeId, meta) => {
      desktopRefreshEvents.push({ scopeId, ...meta });
      return { hostRefreshed: true, hostRefreshReason: null };
    },
  });
  let desktopCtx = null;
  await desktopHost.mountPlugin(manifest, (ctx) => {
    desktopCtx = ctx;
    runAssembledRendererInSdkHost(desktopHost, ctx);
  });
  await waitForCondition(
    () => desktopHost.getSettingsPages().length === 1,
    'NMCP-TC-075 desktopHost mounted'
  );

  // Verify real Extenra v3.10.0 SDK exposes refresh-server in scopes[].actions and built-in invokeAction handler
  const globalScopeMeta = (desktopCtx.configBridge.scopes || []).find((s) => s.scopeId === 'antigravity:mcp-config');
  assert.ok(Array.isArray(globalScopeMeta?.actions) && globalScopeMeta.actions.includes('refresh-server'));
  const desktopModal = desktopCtx.ui.invokeCommand(manifest.pluginId, V3_IDS.CMD_OPEN_MANAGER);
  await waitForCondition(
    () => Boolean(desktopModal?.bodyEl?.querySelector('[data-testid="btn-refresh-veridger"]')),
    'NMCP-TC-075 desktop modal rendered btn-refresh-veridger'
  );
  const desktopPanelRoot = desktopModal.bodyEl.querySelector('[data-agy-mcp-native-panel="true"]');
  const btnRefreshVeridger = desktopPanelRoot.querySelector('[data-testid="btn-refresh-veridger"]');
  assert.ok(btnRefreshVeridger, 'Real Extenra v3.10.0 Desktop Full Editor must render btn-refresh-veridger');
  btnRefreshVeridger.click();
  await waitForCondition(
    () => desktopRefreshEvents.length === 1,
    'NMCP-TC-075 desktop refresh-server recorded'
  );
  assert.deepEqual(desktopRefreshEvents, [
    {
      scopeId: 'antigravity:mcp-config',
      pluginId: manifest.pluginId,
      kind: 'refresh-server',
      serverName: 'veridger',
    },
  ]);

  // Also test Quick Panel per-server refresh button in real Extenra v6.1.0 Tier-2 panel via TestHarnessV1
  const quickPanelHandle = desktopCtx.ui.invokeCommand(manifest.pluginId, V3_IDS.CMD_OPEN_PANEL);
  const findQuickPanelOv = () => desktopHost.getOverlays({ pluginId: manifest.pluginId, kind: 'panel' })[0] || null;
  await waitForCondition(() => {
    const ov = findQuickPanelOv();
    return Boolean(
      ov &&
        desktopHost.getOverlayNode(ov.id, { nodeId: 'mcp-server-list', itemId: 'srv-veridger' })?.exists &&
        desktopHost.getOverlayNode(ov.id, { nodeId: 'mcp-server-list', actionId: 'refresh-server' })?.exists
    );
  }, 'NMCP-TC-075 quick panel refresh button rendered');
  const qpOv = findQuickPanelOv();
  assert.ok(qpOv, 'Real Extenra v6.1.0 Quick Panel must render per-server Refresh button');
  desktopHost.triggerOverlayNode(
    qpOv.id,
    { nodeId: 'mcp-server-list', itemId: 'srv-veridger', actionId: 'refresh-server' },
    { type: 'click', trusted: true }
  );
  await waitForCondition(
    () => desktopRefreshEvents.length === 2,
    'NMCP-TC-075 quick panel refresh-server recorded'
  );
  assert.equal(desktopRefreshEvents.length, 2, 'Quick Panel Refresh must invoke refresh-server scopeAction');
  assert.equal(desktopRefreshEvents[1].kind, 'refresh-server');
  assert.equal(desktopRefreshEvents[1].serverName, 'veridger');
  quickPanelHandle?.close?.();
  desktopModal?.close?.();
  assert.equal(desktopHost.getErrors().length, 0);
  assert.equal(desktopHost.disposePlugin(manifest.pluginId), true);

  // 2. Desktop omitting refresh-server from scopes[].actions -> falls back to configBridge.refresh (kind: "refresh")
  const legacyDesktopEvents = [];
  const legacyDesktopHost = sdk.createTestHost({
    surface: 'desktop',
    hostVersion: '6.1.0',
    configScopes: {
      'antigravity:mcp-config': {
        data: mcpData,
        supportsRefresh: true,
        actions: ['get-states', 'start-oauth', 'complete-oauth', 'disconnect-oauth'],
      },
    },
    onConfigScopeRefresh: async (scopeId, meta) => {
      legacyDesktopEvents.push({ scopeId, ...meta });
      return { hostRefreshed: true, hostRefreshReason: null };
    },
  });
  let legacyDesktopCtx = null;
  await legacyDesktopHost.mountPlugin(manifest, (ctx) => {
    legacyDesktopCtx = ctx;
    runAssembledRendererInSdkHost(legacyDesktopHost, ctx);
  });
  await waitForCondition(
    () => legacyDesktopHost.getSettingsPages().length === 1,
    'NMCP-TC-075 legacyDesktopHost mounted'
  );
  const legacyModal = legacyDesktopCtx.ui.invokeCommand(manifest.pluginId, V3_IDS.CMD_OPEN_MANAGER);
  await waitForCondition(
    () => Boolean(legacyModal?.bodyEl?.querySelector('[data-testid="btn-refresh-veridger"]')),
    'NMCP-TC-075 legacy desktop modal rendered btn-refresh-veridger'
  );
  const legacyPanelRoot = legacyModal.bodyEl.querySelector('[data-agy-mcp-native-panel="true"]');
  legacyPanelRoot.querySelector('[data-testid="btn-refresh-veridger"]').click();
  await waitForCondition(
    () => legacyDesktopEvents.length === 1,
    'NMCP-TC-075 legacy fallback refresh recorded'
  );
  assert.deepEqual(legacyDesktopEvents, [
    {
      scopeId: 'antigravity:mcp-config',
      pluginId: manifest.pluginId,
      kind: 'refresh',
    },
  ]);
  legacyModal?.close?.();
  assert.equal(legacyDesktopHost.getErrors().length, 0);
  assert.equal(legacyDesktopHost.disposePlugin(manifest.pluginId), true);

  // 3. Remote Web connected to bridge returning ERR_CONFIG_ACTION_NOT_SUPPORTED -> falls back to refresh and updates live toolCount via get-states
  let liveToolCount = 27;
  const remoteEvents = [];
  const remoteHost = sdk.createTestHost({
    surface: 'remote-web',
    hostVersion: '6.1.0',
    remoteBridgeConnected: true,
    configScopes: {
      'antigravity:mcp-config': {
        data: mcpData,
        supportsRefresh: true,
      },
    },
    onConfigScopeAction: async (_scopeId, actionId) => {
      if (actionId === 'get-states') {
        return {
          ok: true,
          isLoading: false,
          servers: {
            veridger: {
              status: 'MCP_SERVER_STATUS_READY',
              toolCount: liveToolCount,
              hasAuthToken: true,
              needsAuth: false,
              error: null,
            },
          },
        };
      }
      if (actionId === 'refresh-server') {
        remoteEvents.push('action:refresh-server:unsupported');
        return { ok: false, reason: 'ERR_CONFIG_ACTION_NOT_SUPPORTED' };
      }
      return { ok: false, reason: 'ERR_CONFIG_ACTION_NOT_SUPPORTED' };
    },
    onConfigScopeRefresh: async (_scopeId, meta) => {
      remoteEvents.push(`fallback:${meta.kind}`);
      liveToolCount = 39;
      return { hostRefreshed: true, hostRefreshReason: null };
    },
  });
  let remoteCtx = null;
  await remoteHost.mountPlugin(manifest, (ctx) => {
    remoteCtx = ctx;
    runAssembledRendererInSdkHost(remoteHost, ctx);
  });
  await waitForCondition(
    () => remoteHost.getStatusItems().length === 1,
    'NMCP-TC-075 remoteHost mounted'
  );
  const remoteModal = remoteCtx.ui.invokeCommand(manifest.pluginId, V3_IDS.CMD_OPEN_MANAGER);
  await waitForCondition(
    () => Boolean(remoteModal?.bodyEl?.querySelector('[data-testid="status-badge-veridger"]')?.textContent?.includes('27')),
    'NMCP-TC-075 remote modal rendered initial 27 tools'
  );
  const remotePanelRoot = remoteModal.bodyEl.querySelector('[data-agy-mcp-native-panel="true"]');
  assert.ok(remotePanelRoot.querySelector('[data-testid="status-badge-veridger"]').textContent.includes('27'));
  remotePanelRoot.querySelector('[data-testid="btn-refresh-veridger"]').click();
  await waitForCondition(
    () =>
      remoteEvents.length === 2 &&
      Boolean(remotePanelRoot.querySelector('[data-testid="status-badge-veridger"]')?.textContent?.includes('39')),
    'NMCP-TC-075 remote fallback refresh updated live toolCount to 39'
  );
  assert.deepEqual(remoteEvents, ['action:refresh-server:unsupported', 'fallback:refresh']);
  assert.ok(
    remotePanelRoot.querySelector('[data-testid="status-badge-veridger"]').textContent.includes('39'),
    'Live toolCount must update from 27 to 39 after fallback refresh + get-states'
  );
  remoteModal?.close?.();
  assert.equal(remoteHost.getErrors().length, 0);
  assert.equal(remoteHost.disposePlugin(manifest.pluginId), true);
}));
