#!/usr/bin/env node
/**
 * Packages Montacut as a self-contained macOS .app bundle.
 *
 * The bundle contains:
 *   Contents/MacOS/montacut_desktop
 *   Contents/Info.plist
 *   Contents/Resources/Montacut.icns
 *   Contents/Resources/assets/fonts/** (bundled OFL fonts for Rust burn-in)
 *   Contents/Resources/dist/web/** (index.html + assets, no dev server needed)
 *
 * Usage:
 *   node scripts/package-mac-bundle.mjs [--binary <path>] [--dist <dir>] [--out <Montacut.app>]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const BINARY = path.resolve(arg('--binary', path.join(ROOT, 'desktop/target/release/montacut_desktop')));
const DIST = path.resolve(arg('--dist', path.join(ROOT, 'dist/web')));
const OUT_APP = path.resolve(arg('--out', path.join(ROOT, 'dist/mac/Montacut.app')));
const INFO_PLIST = path.join(ROOT, 'desktop/assets/Info.plist');
const ICON = path.join(ROOT, 'desktop/assets/Montacut.icns');
const FONTS_SRC = path.join(ROOT, 'assets/fonts');
const REQUIRED_FONT = path.join(FONTS_SRC, 'NotoSerifKR-Medium.ttf');

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const listFiles = (dir, rel = '') => {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(dir, next));
    else if (entry.isFile()) out.push(next);
  }
  return out;
};

for (const [label, file] of [
  ['binary', BINARY],
  ['dist index.html', path.join(DIST, 'index.html')],
  ['Info.plist', INFO_PLIST],
  ['icon', ICON],
  ['Noto Serif KR font', REQUIRED_FONT],
]) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    console.error(`package-mac-bundle: missing ${label}: ${file}`);
    process.exit(1);
  }
}

fs.rmSync(OUT_APP, { recursive: true, force: true });
const contents = path.join(OUT_APP, 'Contents');
const macos = path.join(contents, 'MacOS');
const resources = path.join(contents, 'Resources');
const bundledWeb = path.join(resources, 'dist/web');
const bundledFonts = path.join(resources, 'assets/fonts');
fs.mkdirSync(macos, { recursive: true });
fs.mkdirSync(bundledWeb, { recursive: true });
fs.mkdirSync(bundledFonts, { recursive: true });

const bundledBinary = path.join(macos, 'montacut_desktop');
fs.copyFileSync(BINARY, bundledBinary);
fs.chmodSync(bundledBinary, 0o755);
fs.copyFileSync(INFO_PLIST, path.join(contents, 'Info.plist'));
fs.copyFileSync(ICON, path.join(resources, 'Montacut.icns'));
fs.cpSync(FONTS_SRC, bundledFonts, { recursive: true });
fs.cpSync(DIST, bundledWeb, { recursive: true });
fs.writeFileSync(path.join(contents, 'PkgInfo'), 'APPL????');

const webFiles = listFiles(bundledWeb).map((rel) => ({
  path: rel,
  bytes: fs.statSync(path.join(bundledWeb, rel)).size,
  sha256: sha256(path.join(bundledWeb, rel)),
}));
const fontFiles = listFiles(bundledFonts).map((rel) => ({
  path: rel,
  bytes: fs.statSync(path.join(bundledFonts, rel)).size,
  sha256: sha256(path.join(bundledFonts, rel)),
}));
const manifest = {
  generatedAt: new Date().toISOString(),
  app: OUT_APP,
  bundleId: 'net.pixelwide.montacut',
  binary: {
    source: BINARY,
    bundled: bundledBinary,
    bytes: fs.statSync(bundledBinary).size,
    sha256: sha256(bundledBinary),
  },
  infoPlistSha256: sha256(path.join(contents, 'Info.plist')),
  icon: {
    path: path.join(resources, 'Montacut.icns'),
    bytes: fs.statSync(path.join(resources, 'Montacut.icns')).size,
    sha256: sha256(path.join(resources, 'Montacut.icns')),
  },
  fonts: {
    dir: bundledFonts,
    files: fontFiles,
  },
  web: {
    dir: bundledWeb,
    hasIndexHtml: fs.existsSync(path.join(bundledWeb, 'index.html')),
    indexSha256: sha256(path.join(bundledWeb, 'index.html')),
    files: webFiles,
  },
};
const manifestPath = `${OUT_APP}.manifest.json`;
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
