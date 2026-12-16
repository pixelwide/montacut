import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DECISION_STATUS,
  D10_ITEMS,
  buildAuditSummary,
  collectFfmpegInfo,
  collectNodeSbom,
  parseCargoLock,
  parseCargoManifestLicense,
  renderAuditText,
  renderD10DocketMarkdown,
  renderRightsAuditMarkdown,
  writeAuditOutputs,
} from './audit_licenses_sbom.mjs';

const SCRIPT = fileURLToPath(new URL('./audit_licenses_sbom.mjs', import.meta.url));

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'u13-audit-'));
  const cargoHome = path.join(root, 'fake-cargo-home');
  fs.mkdirSync(cargoHome, { recursive: true });
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify(
      {
        name: 'fixture',
        version: '0.0.0',
        private: true,
        dependencies: { 'pkg-a': '^1.0.0' },
        devDependencies: { 'pkg-b': '^2.0.0' },
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(
    path.join(root, 'package-lock.json'),
    JSON.stringify(
      {
        name: 'fixture',
        lockfileVersion: 3,
        packages: {
          '': { name: 'fixture', version: '0.0.0' },
          'node_modules/pkg-a': {
            version: '1.0.0',
            license: 'MIT',
            resolved: 'https://registry.npmjs.org/pkg-a/-/pkg-a-1.0.0.tgz',
          },
          'node_modules/pkg-b': {
            version: '2.0.0',
            license: 'Apache-2.0',
            dev: true,
          },
          'node_modules/pkg-no-license': {
            version: '3.0.0',
          },
        },
      },
      null,
      2,
    ),
  );

  fs.mkdirSync(path.join(root, 'engine', 'crates', 'montacut-ir'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'engine', 'Cargo.toml'),
    '[workspace]\nmembers = ["crates/montacut-ir"]\n\n[workspace.package]\nversion = "0.1.0"\nlicense = "UNLICENSED"\n',
  );
  fs.writeFileSync(
    path.join(root, 'engine', 'crates', 'montacut-ir', 'Cargo.toml'),
    '[package]\nname = "montacut-ir"\nversion.workspace = true\nlicense.workspace = true\n\n[dependencies]\nserde = "1"\n',
  );
  fs.writeFileSync(
    path.join(root, 'engine', 'Cargo.lock'),
    [
      'version = 4',
      '',
      '[[package]]',
      'name = "montacut-ir"',
      'version = "0.1.0"',
      '',
      '[[package]]',
      'name = "serde"',
      'version = "1.0.228"',
      'source = "registry+https://github.com/rust-lang/crates.io-index"',
      'checksum = "abc123"',
      '',
      '[[package]]',
      'name = "uncached-crate"',
      'version = "0.5.0"',
      'source = "registry+https://github.com/rust-lang/crates.io-index"',
      'checksum = "def456"',
      '',
    ].join('\n'),
  );
  // Offline local registry metadata for serde only.
  const serdeDir = path.join(
    cargoHome,
    'registry',
    'src',
    'index.crates.io-000000',
    'serde-1.0.228',
  );
  fs.mkdirSync(serdeDir, { recursive: true });
  fs.writeFileSync(
    path.join(serdeDir, 'Cargo.toml'),
    '[package]\nname = "serde"\nversion = "1.0.228"\nlicense = "MIT OR Apache-2.0"\n',
  );

  fs.mkdirSync(path.join(root, 'desktop'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'desktop', 'Cargo.toml'),
    '[workspace]\nmembers = ["."]\n\n[package]\nname = "montacut-desktop"\nversion = "0.1.0"\n',
  );
  fs.writeFileSync(
    path.join(root, 'desktop', 'Cargo.lock'),
    [
      'version = 4',
      '',
      '[[package]]',
      'name = "montacut-desktop"',
      'version = "0.1.0"',
      '',
      '[[package]]',
      'name = "serde"',
      'version = "1.0.228"',
      'source = "registry+https://github.com/rust-lang/crates.io-index"',
      'checksum = "abc123"',
      '',
    ].join('\n'),
  );

  const mediaSrc = path.join(root, 'engine', 'crates', 'montacut-media', 'src');
  fs.mkdirSync(mediaSrc, { recursive: true });
  fs.writeFileSync(
    path.join(mediaSrc, 'subtitle_png.rs'),
    'const FONT: &str = "/System/Library/Fonts/AppleSDGothicNeo.ttc";\n',
  );
  return { root, cargoHome };
}

test('parseCargoLock extracts packages and source', () => {
  const parsed = parseCargoLock(
    'version = 4\n\n[[package]]\nname = "a"\nversion = "1.0.0"\nsource = "registry+x"\nchecksum = "c"\n\n[[package]]\nname = "b"\nversion = "2.0.0"\n',
  );
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], {
    name: 'a',
    version: '1.0.0',
    source: 'registry+x',
    checksum: 'c',
  });
  assert.equal(parsed[1].source, null);
});

test('parseCargoManifestLicense handles workspace inheritance', () => {
  const ws = parseCargoManifestLicense(
    '[workspace.package]\nlicense = "UNLICENSED"\n',
  );
  assert.equal(ws.workspace_license, 'UNLICENSED');
  const crate = parseCargoManifestLicense(
    '[package]\nname = "x"\nlicense.workspace = true\n',
  );
  assert.equal(crate.inherited_workspace_license, true);
  assert.equal(crate.package_license, null);
});

test('collectFfmpegInfo parses local version and buildconf flags', () => {
  const run = (cmd, args) => {
    if (args.includes('-version')) {
      return {
        ok: true,
        stdout: 'ffmpeg version 9.9-test Copyright\nconfiguration: --enable-gpl --enable-libx264\n',
        stderr: '',
        status: 0,
      };
    }
    return {
      ok: true,
      stdout: 'configuration:\n    --enable-gpl\n    --enable-libx264\n    --enable-version3\n',
      stderr: '',
      status: 0,
    };
  };
  const info = collectFfmpegInfo({ ffmpegBin: 'ffmpeg', run });
  assert.equal(info.available, true);
  assert.equal(info.version, 'ffmpeg version 9.9-test Copyright');
  assert.equal(info.signals.gpl_enabled, true);
  assert.equal(info.signals.libx264_enabled, true);
  assert.equal(info.signals.version3_enabled, true);
  assert.equal(info.signals.nonfree_enabled, false);
  assert.equal(info.network_used, false);
});

test('collectFfmpegInfo fails open as unavailable without throwing', () => {
  const run = () => ({ ok: false, stdout: '', stderr: 'not found', status: 127 });
  const info = collectFfmpegInfo({ run });
  assert.equal(info.available, false);
  assert.equal(info.version, null);
  assert.match(info.error, /not found/);
});

test('node SBOM collects licenses, direct deps and missing-license packages', () => {
  const { root } = makeFixture();
  const node = collectNodeSbom(root);
  assert.equal(node.package_count, 3);
  assert.deepEqual(node.direct_dependencies, ['pkg-a', 'pkg-b']);
  assert.equal(node.license_distribution.MIT, 1);
  assert.equal(node.license_distribution['Apache-2.0'], 1);
  assert.equal(node.license_distribution.UNKNOWN, 1);
  assert.deepEqual(node.missing_license, ['pkg-no-license@3.0.0']);
  assert.equal(node.packages.find((p) => p.name === 'pkg-a').direct, true);
  assert.equal(node.packages.find((p) => p.name === 'pkg-b').dev, true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('buildAuditSummary is offline, deterministic, D10-undecided, and reads local cargo metadata', () => {
  const { root, cargoHome } = makeFixture();
  const run = () => ({ ok: false, stdout: '', stderr: 'ffmpeg off', status: 127 });
  const summary = buildAuditSummary({ root, cargoHome, run });
  assert.equal(summary.decision_status, 'OPEN-BOSS_UNDECIDED');
  assert.equal(summary.network_used, false);
  assert.equal(summary.offline_only, true);

  const ir = summary.rust.engine.packages.find((p) => p.name === 'montacut-ir');
  assert.equal(ir.license, 'UNLICENSED');
  assert.equal(ir.license_status, 'DECLARED_IN_MANIFEST');
  const serde = summary.rust.engine.packages.find((p) => p.name === 'serde');
  assert.equal(serde.license, 'MIT OR Apache-2.0');
  assert.equal(serde.license_status, 'DECLARED_IN_LOCAL_REGISTRY_MANIFEST');
  const uncached = summary.rust.engine.packages.find((p) => p.name === 'uncached-crate');
  assert.equal(uncached.license, null);
  assert.equal(uncached.license_status, 'UNKNOWN_OFFLINE');
  assert.match(uncached.metadata_source, /UNKNOWN_OFFLINE/);

  const desktopPkg = summary.rust.desktop.packages.find((p) => p.name === 'montacut-desktop');
  assert.equal(desktopPkg.license, null);
  assert.equal(desktopPkg.license_status, 'UNSPECIFIED_IN_MANIFEST');

  assert.equal(summary.ffmpeg.available, false);
  assert.ok(summary.unverified.some((u) => u.includes('FFMPEG_PROBE_UNAVAILABLE')));
  assert.ok(summary.fonts.some((f) => f.path === '/System/Library/Fonts/AppleSDGothicNeo.ttc'));

  const second = buildAuditSummary({ root, cargoHome, run });
  assert.deepEqual(second, summary);
  fs.rmSync(root, { recursive: true, force: true });
});

test('renderers keep D10 decision status OPEN-BOSS_UNDECIDED and never decide', () => {
  const { root, cargoHome } = makeFixture();
  const run = () => ({ ok: false, stdout: '', stderr: 'ffmpeg off', status: 127 });
  const summary = buildAuditSummary({ root, cargoHome, run });
  const rights = renderRightsAuditMarkdown(summary);
  const docket = renderD10DocketMarkdown(summary);
  assert.match(rights, /decision_status: `OPEN-BOSS_UNDECIDED`/);
  assert.match(docket, /decision_status: `OPEN-BOSS_UNDECIDED`/);
  assert.match(docket, /D10-1/);
  assert.match(docket, /D10-5/);
  assert.match(docket, /결정 금지/);
  assert.equal(DECISION_STATUS, 'OPEN-BOSS_UNDECIDED');
  assert.equal(D10_ITEMS.length, 5);
  assert.match(renderAuditText(summary), /decision_status=OPEN-BOSS_UNDECIDED/);
  assert.doesNotMatch(docket, /채택한다|결정한다|배포 승인/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('writeAuditOutputs writes sbom_summary.json and docs only when asked', () => {
  const { root, cargoHome } = makeFixture();
  const outDir = path.join(root, 'out');
  const run = () => ({ ok: false, stdout: '', stderr: 'ffmpeg off', status: 127 });
  const summary = buildAuditSummary({ root, cargoHome, run });
  const written = writeAuditOutputs(summary, { outDir, root, writeDocs: true });
  assert.ok(fs.existsSync(written.jsonPath));
  assert.ok(fs.existsSync(written.rightsAuditPath));
  assert.ok(fs.existsSync(written.docketPath));
  const parsed = JSON.parse(fs.readFileSync(written.jsonPath, 'utf8'));
  assert.equal(parsed.decision_status, 'OPEN-BOSS_UNDECIDED');
  assert.match(
    fs.readFileSync(written.docketPath, 'utf8'),
    /decision_status: `OPEN-BOSS_UNDECIDED`/,
  );
  fs.rmSync(root, { recursive: true, force: true });
});

test('CLI runs offline with missing ffmpeg and writes summary JSON', () => {
  const { root, cargoHome } = makeFixture();
  const outDir = path.join(root, 'out');
  const result = spawnSync(
    process.execPath,
    [
      SCRIPT,
      '--root',
      root,
      '--out-dir',
      outDir,
      '--cargo-home',
      cargoHome,
      '--ffmpeg-bin',
      '/nonexistent-ffmpeg-u13-p6',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /decision_status=OPEN-BOSS_UNDECIDED/);
  const summaryPath = path.join(outDir, 'sbom_summary.json');
  assert.ok(fs.existsSync(summaryPath));
  const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
  assert.equal(summary.network_used, false);
  assert.equal(summary.ffmpeg.available, false);
  fs.rmSync(root, { recursive: true, force: true });
});
