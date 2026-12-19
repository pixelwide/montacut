import test from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../src/modules/timeline-marker-chapter.mjs';
import {
  TIMELINE_MARKER_SCHEMA_VERSION,
  MARKER_COLORS,
  DEFAULT_MARKER_COLOR,
  DEFAULT_MERGE_THRESHOLD,
  TIME_EPSILON,
  MAX_MARKER_NAME_LENGTH,
  normalizeColor,
  normalizeMarkerName,
  normalizeMarkers,
  nextDefaultMarkerName,
  addMarker,
  removeMarker,
  renameMarker,
  setMarkerColor,
  sortMarkers,
  findPreviousMarker,
  findNextMarker,
  getActiveMarker,
  clampTimeToTimeline,
  buildChapters,
  buildTimelineMarkerState,
  applyMarkerRecipe,
  serializeMarkerState,
  deserializeMarkerState,
} from '../src/modules/timeline-marker-chapter.mjs';

const m = (id, time, name = `마커 ${id}`, color = 'yellow') => ({ id, time, name, color });

test('constants are frozen and schema version is 1', () => {
  assert.equal(TIMELINE_MARKER_SCHEMA_VERSION, 1);
  assert.ok(Object.isFrozen(MARKER_COLORS));
  assert.ok(MARKER_COLORS.includes(DEFAULT_MARKER_COLOR));
  assert.equal(DEFAULT_MERGE_THRESHOLD, 0.35);
  assert.equal(TIME_EPSILON, 1e-6);
  assert.equal(MAX_MARKER_NAME_LENGTH, 60);
});

test('export names are all unique (no collision)', () => {
  const names = Object.keys(mod);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.length >= 20);
  for (const name of names) {
    assert.notEqual(mod[name], undefined, `export ${name} must be defined`);
  }
});

test('normalizeColor accepts only known color kinds', () => {
  for (const color of MARKER_COLORS) {
    assert.equal(normalizeColor(color), color);
  }
  assert.throws(() => normalizeColor('teal'), { code: 'E_MARKER_COLOR' });
  assert.throws(() => normalizeColor(''), { code: 'E_MARKER_COLOR' });
  assert.throws(() => normalizeColor(null), { code: 'E_MARKER_COLOR' });
  assert.throws(() => normalizeColor(123), { code: 'E_MARKER_COLOR', name: 'TypeError' });
});

test('normalizeMarkerName trims and rejects invalid names', () => {
  assert.equal(normalizeMarkerName('  인트로  '), '인트로');
  assert.throws(() => normalizeMarkerName('   '), { code: 'E_MARKER_NAME' });
  assert.throws(() => normalizeMarkerName('a'.repeat(61)), { code: 'E_MARKER_NAME' });
  assert.throws(() => normalizeMarkerName('줄\n바꿈'), { code: 'E_MARKER_NAME' });
  assert.throws(() => normalizeMarkerName(42), { code: 'E_MARKER_NAME', name: 'TypeError' });
});

test('addMarker creates sorted frozen marker with default name and color', () => {
  const input = [m('b', 10, '둘'), m('a', 2, '하나')];
  const result = addMarker(input, { time: 5 });
  assert.equal(result.merged, false);
  assert.deepEqual(result.marker, {
    id: 'marker-3',
    time: 5,
    name: '마커 3',
    color: DEFAULT_MARKER_COLOR,
  });
  assert.deepEqual(result.markers.map((x) => x.id), ['a', 'marker-3', 'b']);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.markers));
  assert.ok(Object.isFrozen(result.marker));
  assert.ok(Object.isFrozen(result.markers[0]));
  // 원본 불변
  assert.deepEqual(input.map((x) => x.id), ['b', 'a']);
});

test('addMarker uses explicit id/name/color and rejects duplicates', () => {
  const result = addMarker([m('a', 1, '하나')], {
    id: 'intro',
    time: 3,
    name: '  인트로  ',
    color: 'blue',
  });
  assert.deepEqual(result.marker, { id: 'intro', time: 3, name: '인트로', color: 'blue' });
  assert.throws(
    () => addMarker(result.markers, { id: 'intro', time: 5 }),
    { code: 'E_DUPLICATE_ID' },
  );
});

test('addMarker merges nearby marker within default threshold', () => {
  const base = [m('a', 10, '기존', 'green')];
  // 경계값(정확히 0.35) 포함
  const boundary = addMarker(base, { time: 10 + DEFAULT_MERGE_THRESHOLD });
  assert.equal(boundary.merged, true);
  assert.equal(boundary.marker.id, 'a');
  assert.equal(boundary.markers.length, 1);
  assert.equal(boundary.marker.name, '기존');
  assert.equal(boundary.marker.color, 'green');

  // 살짝 밖이면 새로 추가
  const outside = addMarker(base, { time: 10.351 });
  assert.equal(outside.merged, false);
  assert.equal(outside.markers.length, 2);
});

test('addMarker merge threshold is configurable and chooses nearest marker', () => {
  const base = [m('a', 10), m('b', 11)];
  const merged = addMarker(base, { time: 10.6 }, { mergeThreshold: 0.8 });
  assert.equal(merged.merged, true);
  assert.equal(merged.marker.id, 'b');
  assert.equal(merged.markers.length, 2);

  const disabled = addMarker(base, { time: 10.1 }, { mergeThreshold: 0 });
  assert.equal(disabled.merged, false);
  assert.equal(disabled.markers.length, 3);
  assert.throws(() => addMarker(base, { time: 1 }, { mergeThreshold: -1 }), {
    code: 'E_MERGE_THRESHOLD',
  });
});

test('addMarker validates bad input and timeline bounds', () => {
  const base = [m('a', 1)];
  assert.throws(() => addMarker(base, { time: -0.1 }), { code: 'E_TIME_RANGE' });
  assert.throws(() => addMarker(base, { time: Number.NaN }), { code: 'E_TIME_RANGE' });
  assert.throws(() => addMarker(base, { time: '3' }), { code: 'E_TIME_RANGE', name: 'TypeError' });
  assert.throws(() => addMarker(base, null), { code: 'E_MARKER_INPUT', name: 'TypeError' });
  assert.throws(() => addMarker('nope', { time: 1 }), { code: 'E_MARKERS_INPUT', name: 'TypeError' });
  assert.throws(() => addMarker(base, { time: 1, name: '' }), { code: 'E_MARKER_NAME' });
  assert.throws(() => addMarker(base, { time: 1, color: 'black' }), { code: 'E_MARKER_COLOR' });
  assert.throws(
    () => addMarker(base, { time: 61 }, { timelineDuration: 60 }),
    { code: 'E_TIME_RANGE' },
  );
  assert.equal(
    addMarker(base, { time: 60 }, { timelineDuration: 60 }).markers.length,
    2,
  );
});

test('default names increment and avoid collisions', () => {
  const markers = [m('a', 1, '마커 1'), m('b', 2, '마커 4')];
  assert.equal(nextDefaultMarkerName([]), '마커 1');
  assert.equal(nextDefaultMarkerName(markers), '마커 5');
  assert.equal(nextDefaultMarkerName([m('a', 1, '마커 1'), m('b', 2, '마커 2')]), '마커 3');
});

test('normalizeMarkers / sortMarkers sorts and validates ids and times', () => {
  const sorted = sortMarkers([m('c', 3), m('a', 1), m('b', 2)]);
  assert.deepEqual(sorted.map((x) => x.id), ['a', 'b', 'c']);
  assert.ok(Object.isFrozen(sorted));
  assert.throws(() => normalizeMarkers([m('a', 1), m('a', 2)]), { code: 'E_DUPLICATE_ID' });
  assert.throws(() => normalizeMarkers([{ id: 'a', time: 1 }]), { code: 'E_MARKER_NAME' });
  assert.throws(() => normalizeMarkers([{ time: 1, name: 'x' }]), { code: 'E_MARKER_ID' });
  assert.throws(() => normalizeMarkers([m('a', 5)], { timelineDuration: 4 }), {
    code: 'E_TIME_RANGE',
  });
  assert.throws(() => normalizeMarkers({}), { code: 'E_MARKERS_INPUT', name: 'TypeError' });
  assert.deepEqual(normalizeMarkers([]), []);
});

test('removeMarker removes by id and rejects unknown id', () => {
  const base = [m('a', 1), m('b', 2)];
  const removed = removeMarker(base, 'a');
  assert.deepEqual(removed.map((x) => x.id), ['b']);
  assert.equal(base.length, 2);
  assert.throws(() => removeMarker(base, 'zzz'), { code: 'E_MARKER_NOT_FOUND' });
  assert.throws(() => removeMarker(base, ''), { code: 'E_MARKER_ID' });
});

test('renameMarker and setMarkerColor update marker immutably', () => {
  const base = [m('a', 1), m('b', 2)];
  const renamed = renameMarker(base, 'b', '  클라이맥스  ');
  assert.equal(renamed.find((x) => x.id === 'b').name, '클라이맥스');
  assert.equal(base.find((x) => x.id === 'b').name, '마커 b');
  assert.throws(() => renameMarker(base, 'b', ' '), { code: 'E_MARKER_NAME' });
  assert.throws(() => renameMarker(base, 'zzz', 'x'), { code: 'E_MARKER_NOT_FOUND' });

  const colored = setMarkerColor(base, 'a', 'purple');
  assert.equal(colored.find((x) => x.id === 'a').color, 'purple');
  assert.equal(base.find((x) => x.id === 'a').color, 'yellow');
  assert.throws(() => setMarkerColor(base, 'a', 'gray'), { code: 'E_MARKER_COLOR' });
  assert.throws(() => setMarkerColor(base, 'zzz', 'red'), { code: 'E_MARKER_NOT_FOUND' });
});

test('findPreviousMarker / findNextMarker handle boundaries and exact positions', () => {
  const markers = [m('a', 5), m('b', 10), m('c', 20)];
  assert.equal(findPreviousMarker(markers, 0), null);
  assert.equal(findPreviousMarker(markers, 4.9), null);
  assert.equal(findPreviousMarker(markers, 12).id, 'b');
  assert.equal(findPreviousMarker(markers, 10).id, 'a'); // 정확히 마커 위 -> 이전 마커
  assert.equal(findPreviousMarker(markers, 30).id, 'c');

  assert.equal(findNextMarker(markers, 30), null);
  assert.equal(findNextMarker(markers, 21), null);
  assert.equal(findNextMarker(markers, 12).id, 'c');
  assert.equal(findNextMarker(markers, 10).id, 'c'); // 정확히 마커 위 -> 다음 마커
  assert.equal(findNextMarker(markers, 0).id, 'a');
  assert.equal(findNextMarker([], 5), null);
  assert.equal(findPreviousMarker([], 5), null);
});

test('getActiveMarker picks the last marker at or before playhead', () => {
  const markers = [m('a', 5), m('b', 10), m('c', 20)];
  assert.equal(getActiveMarker(markers, 0), null);
  assert.equal(getActiveMarker(markers, 4.99), null);
  assert.equal(getActiveMarker(markers, 5).id, 'a');
  assert.equal(getActiveMarker(markers, 5 + TIME_EPSILON).id, 'a');
  assert.equal(getActiveMarker(markers, 7).id, 'a');
  assert.equal(getActiveMarker(markers, 10).id, 'b');
  assert.equal(getActiveMarker(markers, 19.999).id, 'b');
  assert.equal(getActiveMarker(markers, 20).id, 'c');
  assert.equal(getActiveMarker(markers, 100).id, 'c');
  assert.equal(getActiveMarker([], 5), null);
});

test('navigation validates time and options', () => {
  const markers = [m('a', 5)];
  assert.throws(() => findNextMarker(markers, -1), { code: 'E_TIME_RANGE' });
  assert.throws(() => findPreviousMarker(markers, Number.POSITIVE_INFINITY), {
    code: 'E_TIME_RANGE',
  });
  assert.throws(() => getActiveMarker(markers, 1, { epsilon: -1 }), { code: 'E_EPSILON' });
});

test('clampTimeToTimeline clamps to boundaries', () => {
  assert.equal(clampTimeToTimeline(-3, 60), 0);
  assert.equal(clampTimeToTimeline(120, 60), 60);
  assert.equal(clampTimeToTimeline(12.5, 60), 12.5);
  assert.throws(() => clampTimeToTimeline(1, 0), { code: 'E_TIMELINE_DURATION' });
  assert.throws(() => clampTimeToTimeline('1', 60), { code: 'E_TIME_RANGE' });
});

test('buildChapters returns empty list for no markers', () => {
  assert.deepEqual(buildChapters([], 60), []);
});

test('buildChapters returns single chapter to timeline end for one marker', () => {
  const chapters = buildChapters([m('a', 12, '시작', 'green')], 60);
  assert.equal(chapters.length, 1);
  assert.deepEqual(chapters[0], {
    index: 0,
    start: 12,
    end: 60,
    duration: 48,
    markerId: 'a',
    name: '시작',
    color: 'green',
  });
  assert.ok(Object.isFrozen(chapters));
  assert.ok(Object.isFrozen(chapters[0]));
});

test('buildChapters pairs markers and extends last chapter to timeline end', () => {
  const markers = [m('b', 20, '본론'), m('a', 5, '인트로'), m('c', 45, '아웃트로')];
  const chapters = buildChapters(markers, 60);
  assert.deepEqual(
    chapters.map((c) => [c.index, c.start, c.end, c.duration, c.markerId, c.name]),
    [
      [0, 5, 20, 15, 'a', '인트로'],
      [1, 20, 45, 25, 'b', '본론'],
      [2, 45, 60, 15, 'c', '아웃트로'],
    ],
  );
});

test('buildChapters handles marker at timeline end and validates bounds', () => {
  const chapters = buildChapters([m('a', 10), m('b', 60)], 60);
  assert.equal(chapters.length, 2);
  assert.equal(chapters[1].start, 60);
  assert.equal(chapters[1].end, 60);
  assert.equal(chapters[1].duration, 0);

  assert.throws(() => buildChapters([m('a', 1)], 0), { code: 'E_TIMELINE_DURATION' });
  assert.throws(() => buildChapters([m('a', 61)], 60), { code: 'E_TIME_RANGE' });
});

test('buildTimelineMarkerState combines navigation, chapters and clamping', () => {
  const state = buildTimelineMarkerState({
    timelineDuration: 60,
    currentTime: 17,
    markers: [m('a', 5, '인트로'), m('b', 20, '본론', 'blue')],
  });
  assert.equal(state.version, TIMELINE_MARKER_SCHEMA_VERSION);
  assert.equal(state.currentTime, 17);
  assert.equal(state.activeMarker.id, 'a');
  assert.equal(state.previousMarker.id, 'a');
  assert.equal(state.nextMarker.id, 'b');
  assert.equal(state.chapters.length, 2);
  assert.equal(state.chapters[0].end, 20);
  assert.equal(state.chapters[1].end, 60);
  assert.ok(Object.isFrozen(state));

  const clampedHigh = buildTimelineMarkerState({
    timelineDuration: 60,
    currentTime: 999,
    markers: [m('a', 5)],
  });
  assert.equal(clampedHigh.currentTime, 60);
  assert.equal(clampedHigh.activeMarker.id, 'a');
  assert.equal(clampedHigh.nextMarker, null);

  const clampedLow = buildTimelineMarkerState({
    timelineDuration: 60,
    currentTime: -10,
    markers: [],
  });
  assert.equal(clampedLow.currentTime, 0);
  assert.equal(clampedLow.activeMarker, null);
  assert.deepEqual(clampedLow.chapters, []);
});

test('applyMarkerRecipe applies add/rename/color/remove in order', () => {
  const result = applyMarkerRecipe([], [
    { action: 'add', id: 'a', time: 5, name: '인트로' },
    { action: 'add', id: 'b', time: 20, name: '본론', color: 'blue' },
    { action: 'add', time: 20.2, name: '중복' }, // 근접 병합 -> b 흡수
    { action: 'rename', id: 'b', name: '핵심' },
    { action: 'color', id: 'b', color: 'red' },
    { action: 'remove', id: 'a' },
  ]);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0], { id: 'b', time: 20, name: '핵심', color: 'red' });
  assert.throws(
    () => applyMarkerRecipe([], [{ action: 'explode' }]),
    { code: 'E_RECIPE_ACTION' },
  );
  assert.throws(() => applyMarkerRecipe([], 'nope'), {
    code: 'E_RECIPE_INPUT',
    name: 'TypeError',
  });
  assert.throws(
    () => applyMarkerRecipe([], [{ action: 'add', time: 70 }], { timelineDuration: 60 }),
    { code: 'E_TIME_RANGE' },
  );
});

test('serialize / deserialize round-trips state and rejects bad input', () => {
  const raw = serializeMarkerState({
    timelineDuration: 60,
    currentTime: 999,
    markers: [m('b', 20, '본론', 'blue'), m('a', 5, '인트로')],
  });
  const parsed = deserializeMarkerState(raw);
  assert.equal(parsed.version, TIMELINE_MARKER_SCHEMA_VERSION);
  assert.equal(parsed.timelineDuration, 60);
  assert.equal(parsed.currentTime, 60);
  assert.deepEqual(parsed.markers.map((x) => x.id), ['a', 'b']);
  assert.ok(Object.isFrozen(parsed));

  const fromObject = deserializeMarkerState({
    version: 1,
    timelineDuration: 30,
    markers: [m('a', 1)],
  });
  assert.equal(fromObject.markers.length, 1);

  assert.throws(() => deserializeMarkerState('{broken'), { code: 'E_DESERIALIZE' });
  assert.throws(
    () => deserializeMarkerState({ version: 2, timelineDuration: 30, markers: [] }),
    { code: 'E_VERSION' },
  );
  assert.throws(() => deserializeMarkerState(42), { code: 'E_DESERIALIZE', name: 'TypeError' });
});
