import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MARKER_COLORS,
  DEFAULT_MARKER_COLOR,
  normalizeUserMarker,
  normalizeUserMarkers,
  addMarker,
  addRangeMarker,
  removeMarker,
  renameMarker,
  setMarkerColor,
  moveMarkers,
  moveMarkerTo,
  findNextMarker,
  findPreviousMarker,
  findActiveMarker,
  buildMarkerSegments,
  getMarkerPanelState,
  applyMarkerRecipe,
  serializeMarkerLayer,
  deserializeMarkerLayer,
  colorHex,
} from '../src/lib/editor/timelineMarkers.js';

test('addMarker at a frame gives an auto-named point marker', () => {
  const { markers, marker } = addMarker([], 120);
  assert.equal(markers.length, 1);
  assert.equal(marker.kind, 'point');
  assert.equal(marker.startFrame, 120);
  assert.equal(marker.endFrame, 120);
  assert.equal(marker.name, '마커 1');
  assert.equal(marker.color, DEFAULT_MARKER_COLOR);
});

test('addMarker accepts name and color, and input stays immutable', () => {
  const base = [];
  const { markers } = addMarker(base, { frame: 30, name: '  훅 시작  ', color: 'blue' });
  assert.deepEqual(base, []);
  assert.equal(markers[0].name, '훅 시작');
  assert.equal(markers[0].color, 'blue');
  assert.equal(colorHex('blue'), '#3b82f6');
  assert.equal(MARKER_COLORS.length >= 5, true);
});

test('addMarker clamps frame and rejects unknown colors to default', () => {
  const { markers } = addMarker([], { frame: 999, color: 'neon' }, { totalFrames: 300 });
  assert.equal(markers[0].startFrame, 300);
  assert.equal(markers[0].color, DEFAULT_MARKER_COLOR);
  const neg = addMarker([], { frame: -20 }, { totalFrames: 300 });
  assert.equal(neg.markers[0].startFrame, 0);
});

test('addMarker keeps markers sorted and unique ids', () => {
  let layer = addMarker([], { frame: 100 }).markers;
  layer = addMarker(layer, { frame: 20 }).markers;
  layer = addMarker(layer, { frame: 80 }).markers;
  assert.deepEqual(layer.map((m) => m.startFrame), [20, 80, 100]);
  assert.equal(new Set(layer.map((m) => m.id)).size, 3);
});

test('range markers normalize start/end order', () => {
  const { markers } = addRangeMarker([], { startFrame: 200, endFrame: 100, name: '구간' });
  assert.equal(markers[0].kind, 'range');
  assert.equal(markers[0].startFrame, 100);
  assert.equal(markers[0].endFrame, 200);
  assert.equal(markers[0].name, '구간');
});

test('remove/rename/color only touch the target marker', () => {
  let layer = addMarker([], { frame: 10 }).markers;
  layer = addMarker(layer, { frame: 20 }).markers;
  const id = layer[1].id;
  layer = renameMarker(layer, id, '후렴').markers;
  assert.equal(layer[1].name, '후렴');
  layer = setMarkerColor(layer, id, 'red').markers;
  assert.equal(layer[1].color, 'red');
  const removed = removeMarker(layer, id);
  assert.equal(removed.removed, true);
  assert.equal(removed.markers.length, 1);
  assert.equal(removeMarker(removed.markers, 'nope').removed, false);
});

test('moveMarkers clamps to the timeline bounds and reports delta', () => {
  let layer = addMarker([], { frame: 10 }, { totalFrames: 100 }).markers;
  const id = layer[0].id;
  const back = moveMarkers(layer, [id], -50, { totalFrames: 100 });
  assert.equal(back.markers[0].startFrame, 0);
  assert.equal(back.delta, -10);
  const fwd = moveMarkers(layer, [id], 500, { totalFrames: 100 });
  assert.equal(fwd.markers[0].startFrame, 100);
  assert.equal(fwd.delta, 90);
});

test('moveMarkerTo sets an absolute frame', () => {
  let layer = addMarker([], { frame: 10 }).markers;
  const id = layer[0].id;
  const res = moveMarkerTo(layer, id, 240);
  assert.equal(res.moved, true);
  assert.equal(res.markers[0].startFrame, 240);
});

test('previous/next marker navigation wraps to the nearest in-direction marker', () => {
  let layer = addMarker([], { frame: 50 }).markers;
  layer = addMarker(layer, { frame: 150 }).markers;
  layer = addMarker(layer, { frame: 250 }).markers;
  assert.equal(findNextMarker(layer, 60).startFrame, 150);
  assert.equal(findNextMarker(layer, 250), null);
  assert.equal(findPreviousMarker(layer, 160).startFrame, 150);
  assert.equal(findPreviousMarker(layer, 50), null);
});

test('findActiveMarker prefers containing range over nearby point', () => {
  let layer = addRangeMarker([], { startFrame: 100, endFrame: 200, name: '구간' }).markers;
  layer = addMarker(layer, { frame: 150, name: '포인트' }).markers;
  const active = findActiveMarker(layer, 150);
  assert.equal(active.kind, 'range');
  assert.equal(findActiveMarker(layer, 400), null);
});

test('buildMarkerSegments spans to totalFrames for the last marker', () => {
  let layer = addMarker([], { frame: 0 }).markers;
  layer = addMarker(layer, { frame: 100 }).markers;
  const segments = buildMarkerSegments(layer, 300);
  assert.equal(segments.length, 2);
  assert.deepEqual([segments[0].startFrame, segments[0].endFrame], [0, 100]);
  assert.deepEqual([segments[1].startFrame, segments[1].endFrame], [100, 300]);
});

test('panel state flags the active marker and filters by query', () => {
  let layer = addMarker([], { frame: 50, name: '인트로' }).markers;
  layer = addMarker(layer, { frame: 150, name: '후렴' }).markers;
  const state = getMarkerPanelState({ markers: layer, playheadFrame: 150, totalFrames: 300, query: '후렴' });
  assert.equal(state.totalCount, 2);
  assert.equal(state.visibleCount, 1);
  assert.equal(state.activeMarkerId, layer[1].id);
  assert.equal(state.markers[0].isActive, true);
});

test('marker recipe supports add/rename/color/move/remove for AI callers', () => {
  const layer = applyMarkerRecipe(
    [],
    [
      { action: 'add', frame: 40, name: 'A', color: 'green' },
      { action: 'add_range', startFrame: 100, endFrame: 160, name: 'B' },
    ],
    { totalFrames: 300 },
  );
  assert.equal(layer.length, 2);
  assert.equal(layer[1].kind, 'range');
  const id = layer[0].id;
  const after = applyMarkerRecipe(layer, [
    { action: 'rename', id, name: 'A2' },
    { action: 'color', id, color: 'pink' },
    { action: 'move', id, frame: 200 },
    { action: 'remove', id: layer[1].id },
  ]);
  assert.equal(after.length, 1);
  assert.equal(after[0].name, 'A2');
  assert.equal(after[0].color, 'pink');
  assert.equal(after[0].startFrame, 200);
  assert.throws(() => applyMarkerRecipe([], [{ action: 'explode' }]));
});

test('marker layer round-trips through serialize/deserialize', () => {
  const layer = addMarker([], { frame: 10, name: '시작', color: 'blue' }).markers;
  const stored = serializeMarkerLayer(layer);
  assert.equal(stored.render_include, false);
  assert.equal(stored.schema_version, 1);
  const restored = deserializeMarkerLayer(JSON.parse(JSON.stringify(stored)));
  assert.deepEqual(restored.map((m) => [m.startFrame, m.name, m.color]), [[10, '시작', 'blue']]);
  assert.deepEqual(deserializeMarkerLayer(null), []);
});

test('normalizeUserMarkers drops junk and dedupes ids', () => {
  const list = normalizeUserMarkers([
    null,
    { id: 'x', frame: 10 },
    { id: 'x', frame: 20 },
    { frame: 'oops' },
  ]);
  assert.equal(list.length, 3);
  assert.equal(new Set(list.map((m) => m.id)).size, 3);
  const single = normalizeUserMarker({ frame: 5 });
  assert.equal(single.kind, 'point');
});
