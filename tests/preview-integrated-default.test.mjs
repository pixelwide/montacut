import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('desktop preview defaults to app-integrated embedded mode and restores saved choice', () => {
  const bin = read('desktop/src/bin/montacut_desktop.rs');
  assert.doesNotMatch(bin, /let mut surface_mode = "detached"/);
  assert.match(bin, /load_saved_surface_mode\(&cache_dir\)/);
  assert.match(bin, /unwrap_or\("embedded"\)/);
  assert.match(bin, /\.with_visible\(initial_detached\)/);
  const server = read('desktop/src/server.rs');
  assert.match(server, /pub fn normalize_surface_mode/);
  assert.match(server, /pub fn load_saved_surface_mode/);
  assert.match(server, /pub fn save_surface_mode/);
  assert.match(server, /preview_prefs_path\(cache_dir\)/);
  assert.match(server, /surface_mode: state\.current_surface_mode\(\)/);
  assert.match(server, /route\("\/api\/preview\/surface"/);
});

test('viewer toggle switches integrated/detached mode and persists through bootstrap state', () => {
  const viewer = read('src/components/editor/ViewerPanel.svelte');
  assert.match(viewer, /data-testid="preview-surface-toggle"/);
  assert.match(viewer, /data-surface-mode=\{surfaceMode\}/);
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /surface_mode:\s*tickMsg\.surface_mode/);
  assert.match(shell, /const nextMode =\s*res\.surface_mode/);
  assert.match(shell, /if \(boot\.surface_mode !== 'detached' && !boot\.detached_visible\) return;/);
  const api = read('src/lib/editor/api.ts');
  assert.match(api, /setPreviewSurfaceMode/);
  assert.match(api, /\/api\/preview\/surface/);
});

test('B-03: viewer swaps preview frames through a preloaded hidden layer instead of clearing the visible img', () => {
  const viewer = read('src/components/editor/ViewerPanel.svelte');
  // The visible img no longer binds directly to the changing preview URL.
  assert.doesNotMatch(viewer, /<img\s+src=\{previewPngUrl\}/);
  assert.match(viewer, /class="preview-layers"/);
  assert.match(viewer, /class:layer-active=\{layer\.slot === activeSlot\}/);
  assert.match(viewer, /class:layer-preload=\{layer\.slot !== activeSlot\}/);
  assert.match(viewer, /onload=\{\(e\) => handlePreviewLayerLoad\(layer\.slot, layer\.url, e\.currentTarget as HTMLImageElement\)\}/);
  assert.match(viewer, /function queuePreviewUrl/);
  assert.match(viewer, /function loadNextPendingPreview/);
  // Patch-split: 프레임 커버리지 판정은 modules/preview-visual-frame.mjs 담당,
  // 호스트는 resolvePreviewUrlFrame 호출만 남긴다.
  assert.match(viewer, /const previewUrlFrame = \$derived\(\s*resolvePreviewUrlFrame\(\{/);
  assert.match(viewer, /previewFrame: previewFrame \?\? null/);
  assert.match(viewer, /playheadFrame: previewFrameValue/);
  assert.match(viewer, /\.embedded-img\.layer-preload\s*\{[\s\S]*?visibility:\s*visible/);
  assert.match(viewer, /\.embedded-img\.layer-active\s*\{[\s\S]*?visibility:\s*visible/);
});
