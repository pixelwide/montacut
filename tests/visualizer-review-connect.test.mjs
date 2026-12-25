import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  addMarker,
  deserializeMarkerLayer,
  serializeMarkerLayer,
} from '../src/lib/editor/timelineMarkers.js';
import {
  buildChapters,
  formatYouTubeChapters,
} from '../src/modules/marker-chapter-ui.mjs';
import {
  createSafeAreaGuideState,
  deserializeSafeAreaGuideState,
  serializeSafeAreaGuideState,
  toggleSafeAreaGuideLayer,
  setSafeAreaGuideCanvas,
  computeCanvasGuideGeometry,
} from '../src/modules/preview-safe-area-guide.mjs';
import {
  createState,
  setAspect,
  adjustMargin,
  toPixelRect,
} from '../src/modules/monta-clip-crop-aspect-lock-ui-prep.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('p63 review fix: alpha overlay export syncs trimmed source windows', () => {
  const render = read('engine/crates/montacut-media/src/render.rs');
  assert.match(render, /fn alpha_overlay_sync_stage\(/);
  assert.match(render, /alpha_overlay_sync_stage\(seg, plan\.fps, actual_src_fps\)/);
  assert.match(render, /tpad=stop=\{dur_frames\}:stop_mode=clone/);
  assert.doesNotMatch(
    render,
    /\[\{idx\}:v\]trim=start_frame=0:end_frame=\{dur_frames\},setpts=PTS-STARTPTS\+\{\}/,
  );
});

test('Luna #2 user markers: marker layer serializes, timeline/panel wire and chapters derive', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /deserializeMarkerLayer/);
  assert.match(shell, /serializeMarkerLayer/);
  assert.match(shell, /SetUserMarkers: \{ markers: layer\.markers \}/);
  assert.match(shell, /\{userMarkers\}/);
  const timeline = read('src/components/editor/TimelineDom.svelte');
  assert.match(timeline, /data-testid=\{`user-marker-\$\{marker\.id\}`\}/);
  assert.match(timeline, /data-marker-kind="range"/);
  assert.match(timeline, /data-marker-kind="point"/);
  const inspector = read('src/components/editor/InspectorPanel.svelte');
  assert.match(inspector, /<UserMarkersPanel/);
  const panel = read('src/components/editor/UserMarkersPanel.svelte');
  assert.match(panel, /data-testid="user-markers-panel"/);
  assert.match(panel, /data-testid="user-marker-add-point"/);
  assert.match(panel, /data-testid="user-chapters-text"/);

  assert.match(shell, /function jumpMarker\(forward: boolean\)[\s\S]*?\.\.\.userMarkers\.map\(\(m\) => m\.startFrame\)/);
  const layer = serializeMarkerLayer(
    addMarker([], { frame: 30, name: '훅', color: 'blue' }, { totalFrames: 300 }).markers,
  );
  assert.equal(layer.markers[0].marker_id, 'marker-1');
  assert.equal(layer.markers[0].kind, 'point');
  const restored = deserializeMarkerLayer(layer);
  assert.equal(restored[0].startFrame, 30);
  assert.equal(restored[0].name, '훅');

  const chapters = buildChapters(
    [
      { id: 'm1', type: 'point', kind: 'chapter', time: 0, label: '인트로' },
      { id: 'm2', type: 'point', kind: 'chapter', time: 10, label: '후렴' },
    ],
    { duration: 30, minChapterLength: 1, mergeShort: false },
  );
  assert.equal(chapters.length, 2);
  assert.match(formatYouTubeChapters(chapters), /0:10 후렴/);
});

test('Luna #11 safe-area guide: overlay, toggles and localStorage restore are wired', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /preview-safe-area-guide\.mjs/);
  assert.match(shell, /SAFE_AREA_GUIDE_STORAGE_KEY = 'montacut-preview-safe-area-guide'/);
  assert.match(shell, /serializeSafeAreaGuideState/);
  assert.match(shell, /deserializeSafeAreaGuideState/);
  assert.match(shell, /onToggleSafeAreaGuideLayer=\{handleToggleSafeAreaGuideLayer\}/);
  const viewer = read('src/components/editor/ViewerPanel.svelte');
  assert.match(viewer, /computeCanvasGuideGeometry/);
  assert.match(viewer, /data-testid="safe-area-guide-overlay"/);
  assert.match(viewer, /data-testid={`safe-area-layer-\$\{btn\.layer\}`}/);

  let state = createSafeAreaGuideState({ canvas: { width: 1920, height: 1080 } });
  state = toggleSafeAreaGuideLayer(state, 'thirds');
  state = setSafeAreaGuideCanvas(state, { width: 1080, height: 1920 });
  const restored = deserializeSafeAreaGuideState(serializeSafeAreaGuideState(state));
  assert.equal(restored.canvas.width, 1080);
  assert.equal(restored.visible.thirds, true);
  const geo = computeCanvasGuideGeometry(restored);
  assert.equal(geo.visibleLines.length, 4);
});

test('Luna #9 clip crop aspect lock: panel commits SetClipTransform and locks ratio', () => {
  const inspector = read('src/components/editor/InspectorPanel.svelte');
  assert.match(inspector, /<ClipCropPanel/);
  assert.match(inspector, /primaryClipAsset\.media_kind === 'video'/);
  const panel = read('src/components/editor/ClipCropPanel.svelte');
  assert.match(panel, /monta-clip-crop-aspect-lock-ui-prep\.mjs/);
  assert.match(panel, /SetClipTransform:/);
  assert.match(panel, /data-testid="clip-crop-panel"/);
  assert.match(panel, /data-testid={`clip-crop-aspect-\$\{id\.replace\(':', 'x'\)\}`}/);

  const source = { width: 1920, height: 1080 };
  let state = createState({ source, crop: {}, aspect: 'free' });
  state = setAspect(state, '1:1');
  state = adjustMargin(state, 'left', 0.1);
  const px = toPixelRect(state);
  assert.ok(Math.abs(px.width / px.height - 1) < 0.02, `${px.width}x${px.height}`);
});
