import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MARKER_KINDS,
  DEFAULT_SNAP_THRESHOLD,
  normalizeMarker,
  normalizeMarkers,
  sortMarkers,
  mergeDuplicateMarkers,
  createMarker,
  markerStart,
  markerEnd,
  buildChapters,
  buildChapterPlan,
  formatTimestamp,
  formatYouTubeChapters,
  planSelection,
  planMove,
  planDelete,
  planDuplicate,
  applyMarkerPlan,
  findActiveMarker,
  isMarkerActive,
  getPanelState,
} from '../src/modules/marker-chapter-ui.mjs';

const near = (actual, expected, eps = 1e-6) => {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `expected ${actual} to be within ${eps} of ${expected}`,
  );
};

test('normalizeMarker clamps point markers and fills defaults', () => {
  const m = normalizeMarker({ id: 'p1', type: 'point', time: 99, label: '  hi  ' }, { duration: 30 });
  assert.equal(m.type, 'point');
  assert.equal(m.time, 30);
  assert.equal(m.label, 'hi');
  assert.equal(m.kind, MARKER_KINDS.NOTE);
  assert.equal(m.color, '#10b981');
});

test('normalizeMarker clamps negative time to 0 and range swaps start/end', () => {
  const point = normalizeMarker({ id: 'p', time: -4 }, { duration: 10 });
  assert.equal(point.time, 0);

  const range = normalizeMarker({ id: 'r', type: 'range', start: 12, end: 4 }, { duration: 10 });
  assert.equal(range.start, 4);
  assert.equal(range.end, 10);
  assert.equal(markerStart(range), 4);
  assert.equal(markerEnd(range), 10);
});

test('createMarker generates deterministic unique ids', () => {
  const existing = [{ id: 'marker-1', type: 'point', time: 1 }];
  const created = createMarker({ type: 'point', time: 5 }, { existingMarkers: existing, duration: 20 });
  assert.equal(created.id, 'marker-2');
  const explicit = createMarker({ id: 'custom', type: 'range', start: 2, end: 6 }, { existingMarkers: existing });
  assert.equal(explicit.id, 'custom');
  assert.equal(explicit.kind, MARKER_KINDS.NOTE);
});

test('normalizeMarkers sorts ascending and clamps to timeline', () => {
  const out = normalizeMarkers([
    { id: 'b', type: 'point', time: 20 },
    { id: 'a', type: 'point', time: -3 },
    { id: 'c', type: 'range', start: 8, end: 15 },
  ], { duration: 10 });
  assert.deepEqual(out.map(m => m.id), ['a', 'c', 'b']);
  assert.equal(out[0].time, 0);
  assert.equal(out[1].end, 10);
  assert.equal(out[2].time, 10);
});

test('sortMarkers supports desc without mutating input', () => {
  const markers = [
    { id: 'a', type: 'point', time: 1 },
    { id: 'b', type: 'point', time: 5 },
  ];
  const desc = sortMarkers(markers, { direction: 'desc' });
  assert.deepEqual(desc.map(m => m.id), ['b', 'a']);
  assert.deepEqual(markers.map(m => m.id), ['a', 'b']);
});

test('normalizeMarkers merges duplicate point markers at same time and kind', () => {
  const out = normalizeMarkers([
    { id: 'a', type: 'point', time: 5, kind: 'chapter', label: 'Intro' },
    { id: 'b', type: 'point', time: 5, kind: 'chapter', label: 'Start' },
  ], { duration: 30 });
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'a');
  assert.equal(out[0].label, 'Intro / Start');
  assert.equal(out[0].mergedCount, 2);
  assert.deepEqual(out[0].mergedIds, ['a', 'b']);
});

test('normalizeMarkers does not merge same time with different kind by default', () => {
  const out = normalizeMarkers([
    { id: 'a', type: 'point', time: 5, kind: 'chapter' },
    { id: 'b', type: 'point', time: 5, kind: 'highlight' },
  ], { duration: 30 });
  assert.equal(out.length, 2);
});

test('mergeDuplicateMarkers supports mergeBy geometry across kinds', () => {
  const out = mergeDuplicateMarkers([
    { id: 'a', type: 'point', time: 5, kind: 'chapter', label: 'A' },
    { id: 'b', type: 'point', time: 5, kind: 'highlight', label: 'B' },
  ], { mergeBy: 'geometry' });
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, 'chapter');
  assert.equal(out[0].label, 'A / B');
});

test('normalizeMarkers merges identical range duplicates', () => {
  const out = normalizeMarkers([
    { id: 'r1', type: 'range', start: 2, end: 6, kind: 'highlight' },
    { id: 'r2', type: 'range', start: 2, end: 6, kind: 'highlight' },
  ], { duration: 20 });
  assert.equal(out.length, 1);
  assert.equal(out[0].mergedCount, 2);
});

test('buildChapters derives segments, order, and lengths from point markers', () => {
  const chapters = buildChapters([
    { id: 'm1', type: 'point', time: 20, kind: 'chapter', label: 'B' },
    { id: 'm0', type: 'point', time: 0, kind: 'chapter', label: 'A' },
    { id: 'm2', type: 'point', time: 45, kind: 'chapter', label: 'C' },
  ], { duration: 60, minChapterLength: 10 });
  assert.equal(chapters.length, 3);
  assert.deepEqual(chapters.map(c => c.index), [1, 2, 3]);
  assert.deepEqual(chapters.map(c => c.label), ['A', 'B', 'C']);
  assert.deepEqual(chapters.map(c => c.start), [0, 20, 45]);
  assert.deepEqual(chapters.map(c => c.end), [20, 45, 60]);
  assert.deepEqual(chapters.map(c => c.length), [20, 25, 15]);
});

test('buildChapters inserts implicit intro chapter at 0', () => {
  const chapters = buildChapters([
    { id: 'm1', type: 'point', time: 15, label: 'Main' },
  ], { duration: 40, minChapterLength: 10 });
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].start, 0);
  assert.equal(chapters[0].label, '인트로');
  assert.equal(chapters[0].implicit, true);
  assert.equal(chapters[1].start, 15);
  assert.equal(chapters[1].length, 25);
});

test('buildChapters uses range chapter markers as boundaries', () => {
  const chapters = buildChapters([
    { id: 'r', type: 'range', start: 10, end: 20, kind: 'chapter', label: 'RangeChapter' },
  ], { duration: 30, minChapterLength: 5 });
  assert.equal(chapters.length, 2);
  assert.equal(chapters[1].start, 10);
  assert.equal(chapters[1].label, 'RangeChapter');
});

test('buildChapters merges a short last chapter into previous', () => {
  const chapters = buildChapters([
    { id: 'a', type: 'point', time: 0, label: 'A' },
    { id: 'b', type: 'point', time: 25, label: 'B' },
  ], { duration: 30, minChapterLength: 10 });
  assert.equal(chapters.length, 1);
  assert.equal(chapters[0].start, 0);
  assert.equal(chapters[0].end, 30);
  assert.equal(chapters[0].label, 'A');
});

test('buildChapters merges a short first chapter with next', () => {
  const chapters = buildChapters([
    { id: 'a', type: 'point', time: 0, label: 'A' },
    { id: 'b', type: 'point', time: 3, label: 'B' },
    { id: 'c', type: 'point', time: 20, label: 'C' },
  ], { duration: 40, minChapterLength: 10 });
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].start, 0);
  assert.equal(chapters[0].end, 20);
  assert.equal(chapters[0].label, 'A');
  assert.equal(chapters[1].label, 'C');
});

test('buildChapters keeps short chapter when mergeShort is false', () => {
  const chapters = buildChapters([
    { id: 'a', type: 'point', time: 0, label: 'A' },
    { id: 'b', type: 'point', time: 3, label: 'B' },
  ], { duration: 30, minChapterLength: 10, mergeShort: false });
  assert.equal(chapters.length, 2);
  assert.equal(chapters[1].length, 27);
  assert.equal(chapters[1].label, 'B');
});

test('buildChapters returns single intro chapter for empty markers', () => {
  const chapters = buildChapters([], { duration: 25 });
  assert.equal(chapters.length, 1);
  assert.equal(chapters[0].start, 0);
  assert.equal(chapters[0].end, 25);
  assert.equal(chapters[0].label, '인트로');
});

test('buildChapters returns empty array for zero duration', () => {
  assert.deepEqual(buildChapters([], { duration: 0 }), []);
});

test('buildChapters filters by kinds option', () => {
  const chapters = buildChapters([
    { id: 'a', type: 'point', time: 0, kind: 'chapter', label: 'A' },
    { id: 'b', type: 'point', time: 12, kind: 'highlight', label: 'H' },
    { id: 'c', type: 'point', time: 24, kind: 'chapter', label: 'C' },
  ], { duration: 40, kinds: ['chapter'], minChapterLength: 10 });
  assert.deepEqual(chapters.map(c => c.label), ['A', 'C']);
});

test('formatTimestamp formats YouTube style timestamps', () => {
  assert.equal(formatTimestamp(0), '0:00');
  assert.equal(formatTimestamp(65.9), '1:05');
  assert.equal(formatTimestamp(3723), '1:02:03');
  assert.equal(formatTimestamp(-5), '0:00');
});

test('formatYouTubeChapters renders lines and fallback titles', () => {
  const text = formatYouTubeChapters([
    { index: 1, start: 0, label: '인트로' },
    { index: 2, start: 65, label: '' },
  ]);
  assert.equal(text, '0:00 인트로\n1:05 챕터 2');
});

test('buildChapterPlan returns valid plan for 3+ chapters', () => {
  const plan = buildChapterPlan([
    { id: 'a', type: 'point', time: 0, label: 'A' },
    { id: 'b', type: 'point', time: 20, label: 'B' },
    { id: 'c', type: 'point', time: 40, label: 'C' },
  ], { duration: 60, minChapterLength: 10 });
  assert.equal(plan.valid, true);
  assert.deepEqual(plan.issues, []);
  assert.equal(plan.chapters.length, 3);
  assert.equal(plan.lines.length, 3);
  assert.equal(plan.text, '0:00 A\n0:20 B\n0:40 C');
});

test('buildChapterPlan reports too_few_chapters and invalid_duration', () => {
  const few = buildChapterPlan([
    { id: 'a', type: 'point', time: 0, label: 'A' },
    { id: 'b', type: 'point', time: 20, label: 'B' },
  ], { duration: 40, minChapterLength: 10 });
  assert.equal(few.valid, false);
  assert.ok(few.issues.some(i => i.code === 'too_few_chapters'));

  const empty = buildChapterPlan([], { duration: 0 });
  assert.ok(empty.issues.some(i => i.code === 'invalid_duration'));
});

test('planSelection handles replace, select, toggle, add, remove, clear, all', () => {
  const markers = [
    { id: 'a', type: 'point', time: 1 },
    { id: 'b', type: 'point', time: 2 },
    { id: 'c', type: 'point', time: 3 },
  ];
  assert.deepEqual(
    planSelection([], { type: 'replace', ids: ['b', 'a', 'x'] }, { markers }).selectedIds,
    ['a', 'b'],
  );
  assert.deepEqual(
    planSelection(['a'], { type: 'select', id: 'c' }, { markers }).selectedIds,
    ['c'],
  );
  assert.deepEqual(
    planSelection(['a'], { type: 'toggle', id: 'b' }, { markers }).selectedIds,
    ['a', 'b'],
  );
  assert.deepEqual(
    planSelection(['a', 'b'], { type: 'toggle', id: 'a' }, { markers }).selectedIds,
    ['b'],
  );
  assert.deepEqual(
    planSelection(['a'], { type: 'add', ids: ['c', 'c'] }, { markers }).selectedIds,
    ['a', 'c'],
  );
  assert.deepEqual(
    planSelection(['a', 'b'], { type: 'remove', id: 'a' }, { markers }).selectedIds,
    ['b'],
  );
  assert.deepEqual(
    planSelection(['a', 'b'], { type: 'clear' }, { markers }).selectedIds,
    [],
  );
  assert.deepEqual(
    planSelection([], { type: 'all' }, { markers }).selectedIds,
    ['a', 'b', 'c'],
  );
});

test('planSelection supports timeline-order range selection', () => {
  const markers = [
    { id: 'c', type: 'point', time: 30 },
    { id: 'a', type: 'point', time: 10 },
    { id: 'b', type: 'point', time: 20 },
    { id: 'd', type: 'point', time: 40 },
  ];
  const result = planSelection(['d'], { type: 'range', fromId: 'a', toId: 'c' }, { markers });
  assert.deepEqual(result.selectedIds, ['a', 'b', 'c']);
  assert.deepEqual(result.removedIds, ['d']);
});

test('planSelection reports changed and added/removed ids', () => {
  const result = planSelection(['a'], { type: 'toggle', id: 'b' }, {
    markers: [
      { id: 'a', type: 'point', time: 1 },
      { id: 'b', type: 'point', time: 2 },
    ],
  });
  assert.equal(result.changed, true);
  assert.deepEqual(result.addedIds, ['b']);
  assert.deepEqual(result.removedIds, []);
});

test('planMove moves a single marker by delta', () => {
  const markers = [{ id: 'a', type: 'point', time: 10 }];
  const plan = planMove({ markers, selectedIds: ['a'], delta: 2.5, duration: 60, snapEnabled: false });
  assert.equal(plan.delta, 2.5);
  assert.equal(plan.operations.length, 1);
  assert.deepEqual(plan.operations[0].from, { start: 10, end: 10 });
  assert.deepEqual(plan.operations[0].to, { start: 12.5, end: 12.5 });
  assert.equal(plan.snap.snapped, false);
});

test('planMove clamps selection group to timeline bounds', () => {
  const markers = [
    { id: 'a', type: 'point', time: 2 },
    { id: 'b', type: 'point', time: 8 },
  ];
  const startClamp = planMove({
    markers, selectedIds: ['a', 'b'], delta: -10, duration: 20, snapEnabled: false,
  });
  assert.equal(startClamp.delta, -2);
  assert.equal(startClamp.clamped, true);
  assert.deepEqual(startClamp.operations.map(o => o.to.start), [0, 6]);

  const endClamp = planMove({
    markers, selectedIds: ['a', 'b'], delta: 20, duration: 20, snapEnabled: false,
  });
  assert.equal(endClamp.delta, 12);
  assert.deepEqual(endClamp.operations.map(o => o.to.start), [14, 20]);
});

test('planMove snaps to playhead within threshold', () => {
  const markers = [{ id: 'a', type: 'point', time: 10 }];
  const plan = planMove({
    markers, selectedIds: ['a'], delta: 4.9, playhead: 15, duration: 60, snapThreshold: DEFAULT_SNAP_THRESHOLD,
  });
  assert.equal(plan.snap.snapped, true);
  assert.equal(plan.snap.targetType, 'playhead');
  assert.equal(plan.snap.targetTime, 15);
  assert.equal(plan.delta, 5);
});

test('planMove snaps to clip boundaries', () => {
  const markers = [{ id: 'a', type: 'point', time: 10 }];
  const plan = planMove({
    markers, selectedIds: ['a'], delta: 2, clipBoundaries: [12.05, 30], duration: 60, snapThreshold: 0.1,
  });
  assert.equal(plan.snap.snapped, true);
  assert.equal(plan.snap.targetType, 'clip');
  assert.equal(plan.snap.targetTime, 12.05);
  near(plan.delta, 2.05);
});

test('planMove snaps to other markers but not to selected markers', () => {
  const markers = [
    { id: 'a', type: 'point', time: 10 },
    { id: 'b', type: 'point', time: 20 },
  ];
  const snapPlan = planMove({
    markers, selectedIds: ['a'], delta: 9.95, duration: 60, snapThreshold: 0.1,
  });
  assert.equal(snapPlan.snap.snapped, true);
  assert.equal(snapPlan.snap.targetType, 'marker');
  assert.equal(snapPlan.snap.targetId, 'b');
  assert.equal(snapPlan.delta, 10);

  const bothPlan = planMove({
    markers, selectedIds: ['a', 'b'], delta: 0.05, duration: 60, snapThreshold: 0.1,
  });
  assert.equal(bothPlan.snap.snapped, false);
});

test('planMove does not snap outside threshold and snaps range edges', () => {
  const markers = [{ id: 'r', type: 'range', start: 10, end: 14 }];
  const noSnap = planMove({
    markers, selectedIds: ['r'], delta: 2, clipBoundaries: [17], duration: 60, snapThreshold: 0.1,
  });
  assert.equal(noSnap.snap.snapped, false);

  const edgeSnap = planMove({
    markers, selectedIds: ['r'], delta: 2.95, clipBoundaries: [17], duration: 60, snapThreshold: 0.1,
  });
  assert.equal(edgeSnap.snap.snapped, true);
  assert.equal(edgeSnap.snap.markerEdge, 'end');
  assert.equal(edgeSnap.snap.targetTime, 17);
  near(edgeSnap.delta, 3);
  near(edgeSnap.operations[0].to.start, 13);
  near(edgeSnap.operations[0].to.end, 17);
});

test('planMove honors anchorId for multi-selection snapping', () => {
  const markers = [
    { id: 'a', type: 'point', time: 10 },
    { id: 'b', type: 'point', time: 30 },
  ];
  const plan = planMove({
    markers, selectedIds: ['a', 'b'], anchorId: 'b', delta: 4.95, playhead: 35, duration: 60, snapThreshold: 0.1,
  });
  assert.equal(plan.anchorId, 'b');
  assert.equal(plan.snap.markerId, 'b');
  assert.equal(plan.delta, 5);
  assert.deepEqual(plan.operations.map(o => o.to.start), [15, 35]);
});

test('planDelete lists delete operations for selection', () => {
  const markers = [
    { id: 'a', type: 'point', time: 1 },
    { id: 'b', type: 'range', start: 2, end: 4 },
    { id: 'c', type: 'point', time: 6 },
  ];
  const plan = planDelete({ markers, selectedIds: ['c', 'a', 'missing'] });
  assert.deepEqual(plan.deletedIds, ['a', 'c']);
  assert.equal(plan.operations.every(op => op.type === 'delete'), true);
  assert.deepEqual(plan.selectedIds, []);
});

test('planDuplicate creates deterministic ids, offsets, and clamps', () => {
  const markers = [
    { id: 'a', type: 'point', time: 5 },
    { id: 'b', type: 'range', start: 8, end: 12 },
    { id: 'a-copy', type: 'point', time: 1 },
  ];
  const plan = planDuplicate({ markers, selectedIds: ['a', 'b'], offset: 2, duration: 13 });
  assert.deepEqual(plan.selectedIds, ['a-copy-2', 'b-copy']);
  assert.equal(plan.newMarkers[0].time, 7);
  assert.equal(plan.newMarkers[1].start, 10);
  assert.equal(plan.newMarkers[1].end, 13);
  assert.equal(plan.operations.length, 2);
});

test('planDuplicate supports custom idFactory and no selection', () => {
  const markers = [{ id: 'a', type: 'point', time: 5 }];
  const plan = planDuplicate({
    markers,
    selectedIds: ['a'],
    idFactory: (marker, n) => `${marker.id}-dup-${n}`,
    duration: 20,
  });
  assert.deepEqual(plan.selectedIds, ['a-dup-1']);

  const empty = planDuplicate({ markers, selectedIds: [] });
  assert.deepEqual(empty.operations, []);
});

test('applyMarkerPlan executes move, delete, duplicate without mutating input', () => {
  const markers = [
    { id: 'a', type: 'point', time: 5, label: 'A' },
    { id: 'b', type: 'range', start: 8, end: 12, label: 'B' },
  ];
  const move = planMove({ markers, selectedIds: ['a'], delta: 3, duration: 30, snapEnabled: false });
  const moved = applyMarkerPlan(markers, move);
  assert.equal(moved.find(m => m.id === 'a').time, 8);
  assert.equal(markers[0].time, 5);

  const del = planDelete({ markers, selectedIds: ['b'] });
  const deleted = applyMarkerPlan(markers, del);
  assert.deepEqual(deleted.map(m => m.id), ['a']);

  const dup = planDuplicate({ markers, selectedIds: ['a'], offset: 10, duration: 30 });
  const duplicated = applyMarkerPlan(markers, dup);
  assert.deepEqual(duplicated.map(m => m.id), ['a', 'b', 'a-copy']);
  assert.equal(duplicated.find(m => m.id === 'a-copy').time, 15);
});

test('findActiveMarker prefers containing range and nearest point within tolerance', () => {
  const markers = [
    { id: 'r1', type: 'range', start: 0, end: 20 },
    { id: 'r2', type: 'range', start: 5, end: 10 },
    { id: 'p1', type: 'point', time: 6 },
  ];
  assert.equal(findActiveMarker(markers, 7).id, 'r2');
  assert.equal(findActiveMarker(markers, 25), null);

  const points = [
    { id: 'p1', type: 'point', time: 10 },
    { id: 'p2', type: 'point', time: 10.02 },
  ];
  assert.equal(findActiveMarker(points, 10.015, { tolerance: 0.05 }).id, 'p2');
  assert.equal(findActiveMarker(points, 10.5, { tolerance: 0.05 }), null);
});

test('isMarkerActive checks range and point tolerance', () => {
  assert.equal(isMarkerActive({ type: 'range', start: 5, end: 10 }, 10.02, { tolerance: 0.05 }), true);
  assert.equal(isMarkerActive({ type: 'range', start: 5, end: 10 }, 11, { tolerance: 0.05 }), false);
  assert.equal(isMarkerActive({ type: 'point', time: 10 }, 10.04, { tolerance: 0.05 }), true);
  assert.equal(isMarkerActive({ type: 'point', time: 10 }, 10.1, { tolerance: 0.05 }), false);
});

test('getPanelState filters by query and kind and sorts directionally', () => {
  const markers = [
    { id: 'a', type: 'point', time: 10, kind: 'chapter', label: 'Intro' },
    { id: 'b', type: 'point', time: 30, kind: 'highlight', label: 'Big Moment' },
    { id: 'c', type: 'range', start: 20, end: 25, kind: 'note', label: 'intro note' },
  ];
  const state = getPanelState({
    markers,
    playhead: 22,
    query: 'intro',
    kinds: ['chapter', 'note'],
    sortDirection: 'desc',
  });
  assert.deepEqual(state.markers.map(m => m.id), ['c', 'a']);
  assert.equal(state.sortDirection, 'desc');
  assert.equal(state.totalCount, 3);
  assert.equal(state.visibleCount, 2);
  assert.equal(state.activeMarker.id, 'c');
  assert.equal(state.activeMarkerId, 'c');
  assert.deepEqual(state.counts.byKind, { chapter: 1, highlight: 1, note: 1 });
  assert.equal(state.markers[0].isActive, true);
  assert.equal(state.markers[1].isActive, false);
});

test('getPanelState marks multiple active markers and selected ids', () => {
  const markers = [
    { id: 'p', type: 'point', time: 10, kind: 'chapter', label: 'P' },
    { id: 'r', type: 'range', start: 5, end: 15, kind: 'highlight', label: 'R' },
    { id: 'x', type: 'point', time: 40, kind: 'note', label: 'X' },
  ];
  const state = getPanelState({
    markers,
    playhead: 10,
    activeTolerance: 0.05,
    selectedIds: ['x'],
  });
  assert.equal(state.activeMarker.id, 'r');
  assert.deepEqual(state.activeMarkerIds, ['p', 'r']);
  assert.equal(state.hasActive, true);
  assert.equal(state.markers.find(m => m.id === 'x').isSelected, true);
  assert.equal(state.markers.find(m => m.id === 'p').isActive, true);
  assert.equal(state.markers.find(m => m.id === 'x').isActive, false);
});

test('getPanelState returns empty view when nothing matches', () => {
  const state = getPanelState({
    markers: [{ id: 'a', type: 'point', time: 1, kind: 'note', label: 'A' }],
    query: 'zzz',
  });
  assert.equal(state.visibleCount, 0);
  assert.equal(state.hasVisible, false);
  assert.equal(state.activeMarker, null);
  assert.equal(state.hasActive, false);
});
