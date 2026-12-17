import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MARKER_COLORS, DEFAULT_MARKER_COLOR, MAX_NOTE_LENGTH,
  clampPosition, normalizeColor, normalizeNote, getColorPreset,
  validateRange, isRangeMarker, createMarker, sortMarkers,
  markersOverlap, findOverlaps, canPlaceMarker, addMarker,
  moveMarker, resizeRange, updateMarker, removeMarker,
  findNextMarker, findPreviousMarker, serializeMarkers, deserializeMarkers,
} from './clip-bookmark-marker-ui.mjs';

test('color preset validation and fallback', () => {
  for (const id of MARKER_COLORS) assert.equal(normalizeColor(id), id);
  assert.equal(normalizeColor('neon'), DEFAULT_MARKER_COLOR);
  assert.equal(normalizeColor(undefined), DEFAULT_MARKER_COLOR);
  assert.equal(normalizeColor(123), DEFAULT_MARKER_COLOR);
  assert.equal(getColorPreset('blue').hex, '#0a84ff');
  assert.equal(getColorPreset('bogus').id, DEFAULT_MARKER_COLOR);
});

test('memo length limit and trimming', () => {
  assert.equal(normalizeNote('  hello  '), 'hello');
  assert.equal(normalizeNote(undefined), '');
  assert.equal(normalizeNote(42), '');
  const long = 'x'.repeat(MAX_NOTE_LENGTH + 50);
  assert.equal(normalizeNote(long).length, MAX_NOTE_LENGTH);
});

test('negative / non-finite position clamping', () => {
  assert.equal(clampPosition(-10), 0);
  assert.equal(clampPosition(12.5), 12.5);
  assert.equal(clampPosition(NaN), 0);
  assert.equal(clampPosition(Infinity), 0);
  assert.equal(clampPosition('5'), 0);
  const m = createMarker({ at: -42, color: 'pink', note: 'n' });
  assert.equal(m.at, 0);
  assert.equal(m.color, 'pink');
});

test('createMarker validates range markers', () => {
  const point = createMarker({ at: 100, color: 'unknown', note: 'x'.repeat(500) });
  assert.equal(point.end, undefined);
  assert.equal(point.color, DEFAULT_MARKER_COLOR);
  assert.equal(point.note.length, MAX_NOTE_LENGTH);
  assert.equal(isRangeMarker(point), false);
  const range = createMarker({ at: 10, end: 20, color: 'green' });
  assert.equal(range.end, 20);
  assert.equal(isRangeMarker(range), true);
  assert.throws(() => createMarker({ at: 20, end: 20 }), RangeError);
  assert.throws(() => createMarker({ at: 20, end: 10 }), RangeError);
  assert.throws(() => createMarker({ at: -5, end: -1 }), RangeError);
  assert.deepEqual(validateRange(0, 5), { valid: true });
  assert.equal(validateRange(5, 5).valid, false);
  assert.equal(validateRange(5, 4).valid, false);
  assert.equal(validateRange(NaN, 4).valid, false);
});

test('add sorts by position and keeps ids unique', () => {
  let list = [];
  list = addMarker(list, { at: 300, color: 'blue' }).markers;
  const b = addMarker(list, { at: 100, color: 'red', id: 'custom' });
  list = b.markers;
  list = addMarker(list, { at: 200 }).markers;
  assert.deepEqual(list.map((m) => m.at), [100, 200, 300]);
  assert.equal(list[0].id, 'custom');
  assert.equal(b.marker.id, 'custom');
  assert.throws(() => addMarker(list, { at: 50, id: 'custom' }), /duplicate/);
  assert.equal(new Set(list.map((m) => m.id)).size, 3);
});

test('move, resize, update, remove', () => {
  let list = addMarker([], { at: 100, end: 200, color: 'yellow', id: 'r' }).markers;
  const moved = moveMarker(list, 'r', 50);
  list = moved.markers;
  assert.equal(moved.marker.at, 50);
  assert.equal(moved.marker.end, 150);
  const clamped = moveMarker(list, 'r', -30);
  list = clamped.markers;
  assert.equal(clamped.marker.at, 0);
  assert.equal(clamped.marker.end, 100);
  const resized = resizeRange(list, 'r', 250);
  list = resized.markers;
  assert.equal(resized.marker.end, 250);
  assert.throws(() => resizeRange(list, 'r', 0), RangeError);
  const updated = updateMarker(list, 'r', { color: 'nope', note: '  hi  ' });
  list = updated.markers;
  assert.equal(updated.marker.color, DEFAULT_MARKER_COLOR);
  assert.equal(updated.marker.note, 'hi');
  assert.throws(() => moveMarker(list, 'missing', 10), RangeError);
  assert.throws(() => updateMarker(list, 'missing', {}), RangeError);
  const p = addMarker([], { at: 5, id: 'p' }).markers;
  assert.throws(() => resizeRange(p, 'p', 10), RangeError);
  assert.equal(removeMarker(list, 'r').length, 0);
  assert.equal(removeMarker(list, 'nope'), list);
});

test('sortMarkers does not mutate input', () => {
  const input = [
    { id: 'b', at: 20, color: 'yellow', note: '' },
    { id: 'a', at: 10, color: 'yellow', note: '' },
  ];
  const sorted = sortMarkers(input);
  assert.deepEqual(sorted.map((m) => m.id), ['a', 'b']);
  assert.deepEqual(input.map((m) => m.id), ['b', 'a']);
});

test('range overlap detection and overlap policy', () => {
  const range = { id: 'r1', at: 100, end: 200, color: 'yellow', note: '' };
  const inner = { id: 'p1', at: 150, color: 'blue', note: '' };
  const edge = { id: 'p2', at: 200, color: 'blue', note: '' };
  const before = { id: 'p3', at: 100, color: 'blue', note: '' };
  const other = { id: 'r2', at: 200, end: 300, color: 'green', note: '' };
  assert.equal(markersOverlap(range, inner), true);
  assert.equal(markersOverlap(range, edge), false);
  assert.equal(markersOverlap(range, before), true);
  assert.equal(markersOverlap(range, other), false);
  assert.equal(markersOverlap(inner, inner), true);
  assert.equal(markersOverlap(inner, edge), false);
  const list = [range];
  assert.equal(findOverlaps(list, inner).length, 1);
  assert.equal(findOverlaps(list, edge).length, 0);
  assert.equal(canPlaceMarker(list, inner).ok, true);
  const strict = canPlaceMarker(list, inner, { allowOverlap: false });
  assert.equal(strict.ok, false);
  assert.equal(strict.overlaps.length, 1);
  assert.equal(canPlaceMarker(list, edge, { allowOverlap: false }).ok, true);
  assert.throws(() => addMarker(list, { at: 150 }, { allowOverlap: false }), RangeError);
  assert.equal(addMarker(list, { at: 150 }, { allowOverlap: true }).markers.length, 2);
});

test('next / previous marker navigation', () => {
  let list = [];
  list = addMarker(list, { at: 100, id: 'a' }).markers;
  list = addMarker(list, { at: 200, id: 'b' }).markers;
  list = addMarker(list, { at: 200, id: 'c' }).markers;
  list = addMarker(list, { at: 300, id: 'd' }).markers;
  assert.equal(findNextMarker(list, 100).id, 'b');
  assert.equal(findNextMarker(list, 200).id, 'd');
  assert.equal(findNextMarker(list, 100, { inclusive: true }).id, 'a');
  assert.equal(findNextMarker(list, 300), null);
  assert.equal(findNextMarker(list, -5).id, 'a');
  assert.equal(findPreviousMarker(list, 300).id, 'c');
  assert.equal(findPreviousMarker(list, 200).id, 'a');
  assert.equal(findPreviousMarker(list, 200, { inclusive: true }).id, 'c');
  assert.equal(findPreviousMarker(list, 100), null);
  assert.equal(findPreviousMarker(list, 50), null);
});

test('serialize / deserialize round trip', () => {
  let list = [];
  list = addMarker(list, { at: 20, color: 'blue', note: 'cut', id: 'p' }).markers;
  list = addMarker(list, { at: 100, end: 180, color: 'red', note: 'keep', id: 'r' }).markers;
  const json = serializeMarkers(list);
  const parsed = JSON.parse(json);
  assert.equal(parsed.version, 1);
  assert.deepEqual(deserializeMarkers(json), list);
  assert.deepEqual(deserializeMarkers(parsed), list);
  assert.deepEqual(deserializeMarkers(list), list);
});

test('deserialize handles boundary and malformed data', () => {
  const json = JSON.stringify({
    version: 1,
    markers: [
      { id: 'neg', at: -50, color: 'neon', note: 'n'.repeat(400) },
      { id: 'bad-range', at: 30, end: 10, color: 'green' },
      { id: 'ok-range', at: 10, end: 40, color: 'purple' },
      { id: 'dup', at: 5, color: 'red' },
      { id: 'dup', at: 6, color: 'red' },
      { id: 'bad-at', at: 'oops', color: 'blue' },
      null,
      { at: NaN },
    ],
  });
  const list = deserializeMarkers(json);
  assert.equal(list.length, 5);
  assert.deepEqual(list.map((m) => m.at), [0, 5, 6, 10, 30]);
  assert.equal(new Set(list.map((m) => m.id)).size, list.length);
  const neg = list.find((m) => m.id === 'neg');
  assert.equal(neg.at, 0);
  assert.equal(neg.color, DEFAULT_MARKER_COLOR);
  assert.equal(neg.note.length, MAX_NOTE_LENGTH);
  assert.equal(list.find((m) => m.id === 'bad-range').end, undefined);
  assert.equal(list.find((m) => m.id === 'ok-range').end, 40);
  assert.deepEqual(deserializeMarkers('not json'), []);
  assert.deepEqual(deserializeMarkers('{}'), []);
  assert.deepEqual(deserializeMarkers(null), []);
  assert.deepEqual(deserializeMarkers({ markers: 'nope' }), []);
});
