import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ROOT_DIR,
  buildReleaseArtifacts,
  checkReleaseArtifacts,
  collectReleaseFilePaths,
  createUstarHeader,
  formatSha256Sums,
  packDeterministicTarGz,
  parseCliArgs,
  runReleaseArchiveCli,
} from '../../scripts/build-release-archive.mjs';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('CLI');

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveExtenraRoot() {
  const candidates = [
    process.env.EXTENRA_ROOT,
    path.resolve(ROOT_DIR, '..', 'extenra'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'src', 'runtime', 'main', 'github-addon-installer.js'))) {
      return dir;
    }
  }
  return null;
}

test('NMCP-TC-068 (Release Archive & Extenra v6.1.0 Trusted Asset Parity): deterministic .tar.gz + SHA256SUMS.txt pass Extenra extractTarGzSafe, parseSha256SumsText, verifyDownloadedAssetIntegrity, installAddonFromGitHub, and symlink/traversal guards', veridgerCase('ANTIGRAVITY_MCP_MANAGER-TC-CLI-0001', async (t) => {
  // 1. Deterministic double-build check
  const checkRes = checkReleaseArtifacts({ rootDir: ROOT_DIR });
  assert.equal(checkRes.ok, true);
  assert.match(checkRes.archiveName, /^antigravity-mcp-manager-v\d+\.\d+\.\d+\.tar\.gz$/);
  assert.match(checkRes.archiveSha256, /^[a-f0-9]{64}$/);
  assert.ok(checkRes.fileCount >= 30);
  assert.equal(checkRes.assetCount, 3);

  // 2. Build into temp dir and verify SHA256SUMS.txt + real Extenra v6.1.0 extractor, verifier & installer
  const tmpOut = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc068-out-')));
  const tmpExtract = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc068-extract-')));
  const tmpInstallRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc068-install-')));
  try {
    const built = buildReleaseArtifacts({ rootDir: ROOT_DIR, outDir: tmpOut, includeUserscript: true });
    const sumsText = fs.readFileSync(built.checksumsPath, 'utf8');
    assert.equal(sumsText.includes('\r'), false, 'SHA256SUMS.txt must use LF newlines');
    assert.ok(sumsText.includes(`${built.archiveSha256}  ${built.archiveName}\n`));
    assert.equal(sumsText.includes('  addon-renderer.js\n'), false);
    assert.ok(sumsText.includes('  antigravity-mcp-manager.user.js\n'));
    assert.ok(sumsText.includes('  antigravity-mcp-manager.meta.js\n'));

    await t.test('Extenra v6.1.0 extractTarGzSafe, verifyDownloadedAssetIntegrity & installAddonFromGitHub parity', async (st) => {
      const extenraRoot = resolveExtenraRoot();
      if (!extenraRoot) {
        if (process.env.CI === 'true') {
          assert.fail('Extenra root must be present in CI for NMCP-TC-068 end-to-end archive verification');
        }
        st.skip('EXTENRA_ROOT unavailable in non-CI local environment');
        return;
      }
      const require = createRequire(import.meta.url);
      const { extractTarGzSafe, installAddonFromGitHub } = require(
        path.join(extenraRoot, 'src', 'runtime', 'main', 'github-addon-installer.js')
      );
      const { parseSha256SumsText, verifyDownloadedAssetIntegrity } = require(
        path.join(extenraRoot, 'src', 'runtime', 'main', 'trusted-asset-verifier.js')
      );

      const releaseBase = `https://github.com/jaeseongs95/antigravity-mcp-manager/releases/download/v${built.version}`;
      const fakeReleaseAssets = [
        ...built.checksumEntries.map((e) => ({
          name: e.fileName,
          digest: `sha256:${e.sha256}`,
          browser_download_url: `${releaseBase}/${e.fileName}`,
        })),
        {
          name: 'SHA256SUMS.txt',
          digest: `sha256:${built.checksumsSha256}`,
          browser_download_url: `${releaseBase}/SHA256SUMS.txt`,
        },
      ];

      // Verify SHA256SUMS.txt parses cleanly and passes verifyDownloadedAssetIntegrity
      const checksumsMap = parseSha256SumsText(sumsText);
      assert.equal(checksumsMap.get(built.archiveName), built.archiveSha256);
      const archiveBuf = fs.readFileSync(built.archivePath);
      const integrity = verifyDownloadedAssetIntegrity({
        assetName: built.archiveName,
        buffer: archiveBuf,
        releaseAsset: fakeReleaseAssets[0],
        checksumsMap,
        requireInChecksums: true,
      });
      assert.equal(integrity.ok, true);
      assert.equal(integrity.verifiedByDigest, true);
      assert.equal(integrity.verifiedByChecksums, true);

      // Verify real Extenra extractTarGzSafe extracts addon-manifest.json, plugin.json + assets/logo.svg, package.json, and modular bundle/renderer/**
      const extracted = extractTarGzSafe(archiveBuf, tmpExtract);
      assert.equal(extracted.fileCount, built.fileCount);
      assert.equal(fs.existsSync(path.join(tmpExtract, 'addon-manifest.json')), true);
      assert.equal(fs.existsSync(path.join(tmpExtract, 'plugin.json')), true);
      assert.equal(fs.existsSync(path.join(tmpExtract, 'assets', 'logo.svg')), true);
      assert.equal(fs.existsSync(path.join(tmpExtract, 'package.json')), true);
      assert.equal(fs.existsSync(path.join(tmpExtract, 'bundle', 'renderer', 'index.js')), true);
      assert.equal(fs.existsSync(path.join(tmpExtract, 'bundle', 'renderer', 'renderer', 'native-panel-i18n.json')), true);
      const extractedManifest = JSON.parse(fs.readFileSync(path.join(tmpExtract, 'addon-manifest.json'), 'utf8'));
      const extractedPluginJson = JSON.parse(fs.readFileSync(path.join(tmpExtract, 'plugin.json'), 'utf8'));
      assert.equal(extractedManifest.schemaVersion, 4);
      assert.equal(extractedManifest.pluginId, 'antigravity-mcp-manager');
      assert.equal(extractedManifest.version, built.version);
      assert.equal(extractedManifest.integrity.rendererBundleSha256, built.rendererBundleSha256);
      assert.equal(extractedPluginJson.logo, 'assets/logo.svg');
      assert.deepEqual(
        fs.readFileSync(path.join(tmpExtract, ...extractedPluginJson.logo.split('/'))),
        fs.readFileSync(path.join(ROOT_DIR, 'assets', 'logo.svg'))
      );

      // Verify full Extenra v3.7.0+ installAddonFromGitHub pipeline end-to-end (fresh install + in-place update preserving data/ and assets/logo.svg)
      const addonsDir = path.join(tmpInstallRoot, 'addons.d');
      const pluginsRootDir = path.join(tmpInstallRoot, 'plugins');
      const installedPluginDir = path.join(pluginsRootDir, 'antigravity-mcp-manager');
      fs.mkdirSync(addonsDir, { recursive: true });
      fs.mkdirSync(pluginsRootDir, { recursive: true });
      const assetBufByUrl = new Map([
        [`${releaseBase}/${built.archiveName}`, archiveBuf],
        [`${releaseBase}/SHA256SUMS.txt`, Buffer.from(sumsText, 'utf8')],
      ]);
      const commonInstallOpts = {
        repoUrl: 'https://github.com/jaeseongs95/antigravity-mcp-manager',
        addonsDir,
        pluginsRootDir,
        hostVersion: '6.1.0',
        profile: {
          id: 'antigravity-desktop',
          compatibleHostProfiles: ['antigravity-desktop', 'antigravity-remote-web'],
        },
        fetchJson: async () => ({
          ok: true,
          status: 200,
          data: {
            tag_name: `v${built.version}`,
            draft: false,
            prerelease: false,
            html_url: `https://github.com/jaeseongs95/antigravity-mcp-manager/releases/tag/v${built.version}`,
            published_at: '2026-12-01T00:00:00Z',
            assets: fakeReleaseAssets,
          },
        }),
        fetchBuffer: async (url) => {
          const buf = assetBufByUrl.get(url);
          if (!buf) return { ok: false, status: 404, reason: 'ERR_NOT_FOUND', buffer: null };
          return { ok: true, status: 200, reason: null, buffer: buf };
        },
      };
      const installRes = await installAddonFromGitHub(commonInstallOpts);
      assert.equal(installRes.ok, true, `installAddonFromGitHub failed: ${JSON.stringify(installRes)}`);
      assert.equal(installRes.pluginId, 'antigravity-mcp-manager');
      assert.equal(installRes.version, built.version);
      assert.equal(installRes.verifiedTier, 'release-checksum-verified');
      assert.equal(installRes.assetSha256, built.archiveSha256);
      assert.equal(installRes.liveRendererBundleSha256, built.rendererBundleSha256);
      assert.equal(fs.existsSync(path.join(installedPluginDir, 'assets', 'logo.svg')), true);
      assert.equal(fs.existsSync(path.join(installedPluginDir, 'bundle', 'renderer', 'index.js')), true);

      fs.mkdirSync(path.join(installedPluginDir, 'data'), { recursive: true });
      fs.writeFileSync(path.join(installedPluginDir, 'data', 'state.json'), '{"kept":true}', 'utf8');
      fs.writeFileSync(path.join(installedPluginDir, 'stale.txt'), 'remove-me', 'utf8');
      const updateRes = await installAddonFromGitHub({
        ...commonInstallOpts,
        expectedPluginId: 'antigravity-mcp-manager',
        allowDowngrade: true,
      });
      assert.equal(updateRes.ok, true, `in-place update failed: ${JSON.stringify(updateRes)}`);
      assert.equal(fs.existsSync(path.join(installedPluginDir, 'assets', 'logo.svg')), true);
      assert.equal(fs.existsSync(path.join(installedPluginDir, 'stale.txt')), false);
      assert.equal(fs.readFileSync(path.join(installedPluginDir, 'data', 'state.json'), 'utf8'), '{"kept":true}');
    });
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
    fs.rmSync(tmpExtract, { recursive: true, force: true });
    fs.rmSync(tmpInstallRoot, { recursive: true, force: true });
  }

  // 3. Security boundary, USTAR prefix split, CLI modes, and version/missing-file rejection tests
  assert.throws(() => packDeterministicTarGz([{ path: '', data: 'x' }]), /ERR_RELEASE_EMPTY_PATH/);
  assert.throws(() => packDeterministicTarGz([{ path: '../escape.txt', data: 'x' }]), /ERR_RELEASE_UNSAFE_PATH/);
  assert.throws(() => packDeterministicTarGz([{ path: 'pkg/CON.txt', data: 'x' }]), /ERR_RELEASE_UNSAFE_PATH/);
  assert.equal(formatSha256Sums([{ sha256: 'A'.repeat(64), fileName: 'a.tar.gz' }]), `${'a'.repeat(64)}  a.tar.gz\n`);

  // USTAR >100 byte path splits cleanly into prefix + name; >255 byte path fails closed
  const longPath = `pkg/${'segment-dir/'.repeat(9)}long-file.txt`;
  assert.ok(longPath.length > 100 && longPath.length <= 255);
  const longHeader = createUstarHeader(longPath, 5);
  assert.equal(longHeader.length, 512);
  const longGz = packDeterministicTarGz([{ path: longPath, data: Buffer.from('hello') }]);
  assert.ok(longGz.length > 0);
  assert.throws(() => createUstarHeader(`${'a/'.repeat(130)}x.txt`, 1), /ERR_TAR_PATH_TOO_LONG/);
  assert.throws(() => createUstarHeader('overflow.bin', 0o100000000000), /ERR_TAR_OCTAL_OVERFLOW/);
  assert.throws(() => packDeterministicTarGz([{ path: '', data: Buffer.from('x') }]), /ERR_RELEASE_EMPTY_PATH/);
  assert.throws(() => packDeterministicTarGz([{ path: '/abs/evil.js', data: Buffer.from('x') }]), /ERR_RELEASE_UNSAFE_PATH/);
  assert.throws(() => packDeterministicTarGz([{ path: 'pkg/../evil.js', data: Buffer.from('x') }]), /ERR_RELEASE_UNSAFE_PATH/);
  assert.throws(() => packDeterministicTarGz([{ path: 'pkg/CON.txt', data: Buffer.from('x') }]), /ERR_RELEASE_UNSAFE_PATH/);
  assert.throws(() => packDeterministicTarGz([{ path: 'pkg/CON .txt', data: Buffer.from('x') }]), /ERR_RELEASE_UNSAFE_PATH/);
  assert.throws(() => packDeterministicTarGz([{ path: 'pkg/NUL .log', data: Buffer.from('x') }]), /ERR_RELEASE_UNSAFE_PATH/);
  assert.throws(() => packDeterministicTarGz([{ path: 'pkg/foo ', data: Buffer.from('x') }]), /ERR_RELEASE_UNSAFE_PATH/);
  assert.throws(() => packDeterministicTarGz([{ path: 'pkg/COM0', data: Buffer.from('x') }]), /ERR_RELEASE_UNSAFE_PATH/);
  assert.throws(() => packDeterministicTarGz([{ path: 'pkg/file.txt:$DATA', data: Buffer.from('x') }]), /ERR_RELEASE_UNSAFE_PATH/);

  // CLI argument parsing & execution (--check, --out-dir, and raw drive-relative rejection)
  assert.equal(parseCliArgs(['--out-dir', 'C:rel-bypass']).outDir, 'C:rel-bypass');
  assert.equal(parseCliArgs(['--out-dir=C:rel-bypass']).outDir, 'C:rel-bypass');
  assert.throws(() => runReleaseArchiveCli(['--out-dir', 'C:rel-bypass']), /ERR_RELEASE_UNSAFE_OUT_DIR/);
  assert.throws(() => runReleaseArchiveCli(['--out-dir=C:rel-bypass']), /ERR_RELEASE_UNSAFE_OUT_DIR/);

  const tmpCliOut = fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc068-cli-'));
  try {
    const parsedSpace = parseCliArgs(['--out-dir', tmpCliOut]);
    assert.equal(parsedSpace.outDir, tmpCliOut);
    assert.equal(parsedSpace.check, false);
    const logs = [];
    const cliCheck = runReleaseArchiveCli(['--check'], { log: (s) => logs.push(s) });
    assert.equal(cliCheck.ok, true);
    const cliBuild = runReleaseArchiveCli([`--out-dir=${tmpCliOut}`], { log: (s) => logs.push(s) });
    assert.equal(cliBuild.ok, true);
    assert.equal(fs.existsSync(cliBuild.checksumsPath), true);
    assert.equal(logs.length, 2);
  } finally {
    fs.rmSync(tmpCliOut, { recursive: true, force: true });
  }

  // Symlink/junction rejection + missing file/dir & version mismatch errors
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc068-sym-'));
  const tmpOutside = fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc068-outside-'));
  const tmpJail = fs.mkdtempSync(path.join(os.tmpdir(), 'nmcp-tc068-jail-'));
  try {
    // Reject UNC, mixed-slash, ADS, non-existent rootDir, and file-as-outDir before any FS read/write
    for (const badPath of [
      '\\\\attacker.example\\share\\rel',
      '\\/attacker.example/share/rel',
      '/\\attacker.example/share/rel',
      'C:\\temp\\rel:ads',
    ]) {
      assert.throws(() => collectReleaseFilePaths(badPath), /ERR_RELEASE_UNSAFE_ROOT_DIR/);
      assert.throws(
        () => buildReleaseArtifacts({ rootDir: ROOT_DIR, outDir: badPath, includeUserscript: false }),
        /ERR_RELEASE_UNSAFE_OUT_DIR/
      );
    }
    assert.throws(() => collectReleaseFilePaths(path.join(tmpJail, 'does-not-exist')), /ERR_RELEASE_UNSAFE_ROOT_DIR/);
    const fileAsOutDir = path.join(tmpJail, 'regular-file');
    fs.writeFileSync(fileAsOutDir, 'not-a-dir', 'utf8');
    assert.throws(
      () => buildReleaseArtifacts({ rootDir: ROOT_DIR, outDir: fileAsOutDir, includeUserscript: false }),
      /ERR_RELEASE_UNSAFE_OUT_DIR/
    );

    // Reject outDir NTFS junction / symlink (direct and nested) and verify zero files written outside
    const linkType = 'junction';
    const junctionOutDir = path.join(tmpJail, 'out-junction');
    fs.symlinkSync(tmpOutside, junctionOutDir, linkType);
    assert.throws(
      () => buildReleaseArtifacts({ rootDir: ROOT_DIR, outDir: junctionOutDir, includeUserscript: false }),
      /ERR_RELEASE_SYMLINK_FORBIDDEN/
    );
    assert.throws(
      () => buildReleaseArtifacts({ rootDir: ROOT_DIR, outDir: path.join(junctionOutDir, 'nested', 'out'), includeUserscript: false }),
      /ERR_RELEASE_SYMLINK_FORBIDDEN/
    );
    assert.deepEqual(fs.readdirSync(tmpOutside), [], 'Junction outDir must not write any files into outside target');

    // Reject rootDir NTFS junction / symlink
    const junctionRootDir = path.join(tmpJail, 'root-junction');
    fs.symlinkSync(ROOT_DIR, junctionRootDir, linkType);
    assert.throws(() => collectReleaseFilePaths(junctionRootDir), /ERR_RELEASE_SYMLINK_FORBIDDEN/);

    // Reject pre-existing directory/junction at output target file inside a real outDir
    const hostileOutDir = path.join(tmpJail, 'hostile-out');
    fs.mkdirSync(path.join(hostileOutDir, 'SHA256SUMS.txt'), { recursive: true });
    assert.throws(
      () => buildReleaseArtifacts({ rootDir: ROOT_DIR, outDir: hostileOutDir, includeUserscript: false }),
      /ERR_RELEASE_SYMLINK_FORBIDDEN/
    );

    fs.mkdirSync(path.join(tmpRepo, 'assets'), { recursive: true });
    fs.mkdirSync(path.join(tmpRepo, 'bundle', 'renderer'), { recursive: true });
    assert.throws(() => collectReleaseFilePaths(tmpRepo), /ERR_RELEASE_MISSING_ENTRY/);
    for (const rel of [
      'addon-manifest.json',
      'plugin.json',
      'package.json',
      'bundle/package.json',
      'LICENSE',
      'README.md',
      'README.ko.md',
      'CHANGELOG.md',
      'CHANGELOG.ko.md',
      'assets/logo.svg',
    ]) {
      fs.writeFileSync(path.join(tmpRepo, ...rel.split('/')), '{}', 'utf8');
    }
    fs.writeFileSync(path.join(tmpRepo, 'bundle', 'renderer', 'index.js'), 'module.exports = function() {};\n', 'utf8');
    assert.throws(() => collectReleaseFilePaths(tmpRepo), /ERR_RELEASE_REQUIRED_DIR_MISSING/);

    // Invalid manifest meta, plugin.json logo validation, slash-in-pluginId junction escape, Windows reserved pluginId & invalid version
    fs.mkdirSync(path.join(tmpRepo, 'src'), { recursive: true });
    for (const badPluginJson of ['{corrupt', 'null', '123', '[]']) {
      fs.writeFileSync(path.join(tmpRepo, 'plugin.json'), badPluginJson, 'utf8');
      assert.throws(() => collectReleaseFilePaths(tmpRepo), /ERR_RELEASE_INVALID_PLUGIN_JSON/);
    }
    fs.writeFileSync(path.join(tmpRepo, 'plugin.json'), JSON.stringify({ logo: null }), 'utf8');
    assert.equal(collectReleaseFilePaths(tmpRepo).includes('assets/logo.svg'), true);
    fs.writeFileSync(path.join(tmpRepo, 'plugin.json'), JSON.stringify({ logo: 123 }), 'utf8');
    assert.throws(() => collectReleaseFilePaths(tmpRepo), /ERR_RELEASE_EMPTY_PATH/);
    fs.writeFileSync(path.join(tmpRepo, 'plugin.json'), JSON.stringify({ logo: '   ' }), 'utf8');
    assert.throws(() => collectReleaseFilePaths(tmpRepo), /ERR_RELEASE_EMPTY_PATH/);
    fs.writeFileSync(path.join(tmpRepo, 'plugin.json'), JSON.stringify({ logo: '../escape.svg' }), 'utf8');
    assert.throws(() => collectReleaseFilePaths(tmpRepo), /ERR_RELEASE_UNSAFE_PATH/);
    fs.writeFileSync(path.join(tmpRepo, 'plugin.json'), JSON.stringify({ logo: 'assets/missing.svg' }), 'utf8');
    assert.throws(() => collectReleaseFilePaths(tmpRepo), /ERR_RELEASE_MISSING_ENTRY/);
    fs.mkdirSync(path.join(tmpRepo, 'assets', 'dir-logo'), { recursive: true });
    fs.writeFileSync(path.join(tmpRepo, 'plugin.json'), JSON.stringify({ logo: 'assets/dir-logo' }), 'utf8');
    assert.throws(() => collectReleaseFilePaths(tmpRepo), /ERR_RELEASE_NON_REGULAR_FILE/);
    fs.rmSync(path.join(tmpRepo, 'assets', 'dir-logo'), { recursive: true, force: true });
    fs.symlinkSync(tmpOutside, path.join(tmpRepo, 'assets', 'linked-logo-dir'), linkType);
    fs.writeFileSync(path.join(tmpOutside, 'logo.svg'), '<svg/>', 'utf8');
    fs.writeFileSync(path.join(tmpRepo, 'plugin.json'), JSON.stringify({ logo: 'assets/linked-logo-dir/logo.svg' }), 'utf8');
    assert.throws(() => collectReleaseFilePaths(tmpRepo), /ERR_RELEASE_SYMLINK_FORBIDDEN/);
    fs.rmSync(path.join(tmpRepo, 'assets', 'linked-logo-dir'), { recursive: true, force: true });
    fs.rmSync(path.join(tmpOutside, 'logo.svg'), { force: true });
    fs.writeFileSync(path.join(tmpRepo, 'assets', 'brand.svg'), '<svg/>', 'utf8');
    fs.writeFileSync(path.join(tmpRepo, 'plugin.json'), JSON.stringify({ logo: 'assets/brand.svg' }), 'utf8');
    assert.equal(collectReleaseFilePaths(tmpRepo).includes('assets/brand.svg'), true);
    fs.rmSync(path.join(tmpRepo, 'assets', 'brand.svg'), { force: true });
    fs.writeFileSync(path.join(tmpRepo, 'plugin.json'), '{}', 'utf8');
    assert.throws(() => buildReleaseArtifacts({ rootDir: tmpRepo, outDir: tmpOutside, includeUserscript: false }), /ERR_RELEASE_INVALID_MANIFEST_META/);
    fs.writeFileSync(path.join(tmpRepo, 'package.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');
    fs.writeFileSync(path.join(tmpRepo, 'addon-manifest.json'), JSON.stringify({ pluginId: 'demo', version: '2.0.0' }), 'utf8');
    assert.throws(() => buildReleaseArtifacts({ rootDir: tmpRepo, outDir: tmpOutside, includeUserscript: false }), /ERR_RELEASE_VERSION_MISMATCH/);

    // pluginId with slash ("sub/pwn") targeting an outDir/sub junction must be rejected with zero outside writes
    const slashOutDir = path.join(tmpJail, 'slash-out');
    fs.mkdirSync(slashOutDir, { recursive: true });
    fs.symlinkSync(tmpOutside, path.join(slashOutDir, 'sub'), linkType);
    for (const badId of ['sub/pwn', 'CON', 'NUL', 'prn.app', 'COM1', 'LPT9', 'demo.']) {
      fs.writeFileSync(path.join(tmpRepo, 'addon-manifest.json'), JSON.stringify({ pluginId: badId, version: '1.0.0' }), 'utf8');
      assert.throws(
        () => buildReleaseArtifacts({ rootDir: tmpRepo, outDir: slashOutDir, includeUserscript: false }),
        /ERR_INVALID_PLUGIN_ID/,
        `Unsafe pluginId must be rejected: ${badId}`
      );
    }
    assert.deepEqual(fs.readdirSync(tmpOutside), [], 'Slash pluginId junction escape must write zero files outside');

    fs.writeFileSync(path.join(tmpRepo, 'package.json'), JSON.stringify({ version: '1.0.0/../../evil' }), 'utf8');
    fs.writeFileSync(path.join(tmpRepo, 'addon-manifest.json'), JSON.stringify({ pluginId: 'demo', version: '1.0.0/../../evil' }), 'utf8');
    assert.throws(
      () => buildReleaseArtifacts({ rootDir: tmpRepo, outDir: slashOutDir, includeUserscript: false }),
      /ERR_RELEASE_INVALID_VERSION/
    );
    fs.writeFileSync(path.join(tmpRepo, 'package.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');
    fs.writeFileSync(path.join(tmpRepo, 'addon-manifest.json'), JSON.stringify({ pluginId: 'demo', version: '1.0.0' }), 'utf8');

    // Junction at bundle/renderer must be rejected BEFORE reading modular bundle files
    fs.rmSync(path.join(tmpRepo, 'bundle'), { recursive: true, force: true });
    fs.mkdirSync(path.join(tmpOutside, 'renderer'), { recursive: true });
    fs.writeFileSync(path.join(tmpOutside, 'renderer', 'index.js'), '// outside', 'utf8');
    fs.symlinkSync(tmpOutside, path.join(tmpRepo, 'bundle'), linkType);
    assert.throws(
      () => buildReleaseArtifacts({ rootDir: tmpRepo, outDir: path.join(tmpJail, 'safe-out'), includeUserscript: false }),
      /ERR_RELEASE_SYMLINK_FORBIDDEN/
    );
    fs.rmSync(path.join(tmpRepo, 'bundle'), { force: true });
    fs.mkdirSync(path.join(tmpRepo, 'bundle', 'renderer'), { recursive: true });
    fs.writeFileSync(path.join(tmpRepo, 'bundle', 'package.json'), '{"type":"commonjs"}\n', 'utf8');
    fs.writeFileSync(path.join(tmpRepo, 'bundle', 'renderer', 'index.js'), 'module.exports = function() {};\n', 'utf8');

    fs.writeFileSync(path.join(tmpOutside, 'secret.txt'), 'outside', 'utf8');
    fs.symlinkSync(tmpOutside, path.join(tmpRepo, 'src', 'linked-outside'), linkType);
    assert.throws(() => collectReleaseFilePaths(tmpRepo), /ERR_RELEASE_SYMLINK_FORBIDDEN/);

    // Required root file replaced by directory must fail closed
    fs.rmSync(path.join(tmpRepo, 'LICENSE'), { force: true });
    fs.mkdirSync(path.join(tmpRepo, 'LICENSE'), { recursive: true });
    assert.throws(() => collectReleaseFilePaths(tmpRepo), /ERR_RELEASE_NON_REGULAR_FILE/);
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
    fs.rmSync(tmpOutside, { recursive: true, force: true });
    fs.rmSync(tmpJail, { recursive: true, force: true });
  }
}));
