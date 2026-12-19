import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../src/modules/export-range-ui.mjs';

const base = () => R.createState({ timelineDuration: 100 });
test('createState defaults and rejects invalid timeline', () => {
  const s = base();
  assert.equal(s.timelineDuration, 100);
  assert.deepEqual(s.points, { in: 0, out: 100 });
  assert.equal(s.mode, 'custom');
  assert.equal(s.ranges.length, 0);
  assert.throws(() => R.createState({ timelineDuration: 0 }), RangeError);
  assert.throws(() => R.createState({ timelineDuration: NaN }), RangeError);
  assert.throws(() => R.createState({ timelineDuration: -5 }), RangeError);
  assert.throws(() => R.createState({ timelineDuration: 10, mode: 'bogus' }), RangeError);
});
test('in/out points clamp to timeline and guarantee minimum duration', () => {
  let s = R.setInPoint(base(), 150);
  assert.deepEqual(s.points, { in: 99.9, out: 100 });
  s = R.setOutPoint(base(), 20);
  assert.deepEqual(s.points, { in: 0, out: 20 });
  s = R.setOutPoint(base(), 20);
  s = R.setInPoint(s, 50);
  assert.deepEqual(s.points, { in: 20, out: 50 });
  s = R.setPoints(base(), 50, 50);
  assert.ok(Math.abs(s.points.out - s.points.in - R.MIN_RANGE_DURATION) < 1e-9);
  s = R.setPoints(s, 100, 100);
  assert.deepEqual(s.points, { in: 99.9, out: 100 });
});
test('in>out input is corrected by swapping', () => {
  let s = R.setPoints(base(), 70, 30);
  assert.deepEqual(s.points, { in: 30, out: 70 });
  assert.equal(s.mode, 'custom');
});
test('negative and NaN inputs are rejected', () => {
  const s = base();
  assert.throws(() => R.setInPoint(s, -1), RangeError);
  assert.throws(() => R.setOutPoint(s, NaN), RangeError);
  assert.throws(() => R.setOutPoint(s, Infinity), RangeError);
  assert.throws(() => R.setPoints(s, '10', 20), RangeError);
  assert.throws(() => R.addRange(s, { start: -2, end: 5 }), RangeError);
  assert.throws(() => R.addRange(s, { start: 0, end: NaN }), RangeError);
});
test('playhead and marker setters behave like point setters', () => {
  let s = R.setInFromPlayhead(base(), 10);
  s = R.setOutFromPlayhead(s, 40);
  assert.deepEqual(s.points, { in: 10, out: 40 });
  s = R.setInFromMarker(s, 5);
  s = R.setOutFromMarker(s, 25);
  assert.deepEqual(s.points, { in: 5, out: 25 });
});
test('mode switching yields effective ranges', () => {
  let s = R.setPoints(base(), 10, 40);
  assert.deepEqual(R.getEffectiveRange(s), { start: 10, end: 40, duration: 30, mode: 'custom' });
  s = R.setMode(s, 'full');
  assert.deepEqual(R.getEffectiveRange(s), { start: 0, end: 100, duration: 100, mode: 'full' });
  s = R.setRangeFromClip(s, { start: 60, end: 80 });
  assert.equal(s.mode, 'selection');
  assert.deepEqual(R.getEffectiveRange(s), { start: 60, end: 80, duration: 20, mode: 'selection' });
  s = R.setMode(s, 'custom');
  assert.deepEqual(R.getEffectiveRange(s), { start: 10, end: 40, duration: 30, mode: 'custom' });
  assert.throws(() => R.setMode(s, 'nope'), RangeError);
});
test('clip selection clamps to timeline, swaps reversed, handles empty clip', () => {
  let s = R.setRangeFromClip(base(), { start: 80, end: 150 });
  assert.deepEqual(s.selectionRange, { start: 80, end: 100 });
  s = R.setRangeFromClip(s, { start: 50, end: 20 });
  assert.deepEqual(s.selectionRange, { start: 20, end: 50 });
  s = R.setRangeFromClip(s, { start: 30, end: 30 });
  assert.equal(s.selectionRange, null);
  assert.equal(R.getEffectiveRange(s).duration, 100); // falls back to custom points
  assert.throws(() => R.setRangeFromClip(s, null), RangeError);
});
test('addRange auto-names, clamps, ignores empty ranges', () => {
  let s = R.addRange(base(), { start: 5, end: 12 });
  assert.equal(s.ranges.length, 1);
  assert.equal(s.ranges[0].name, '구간 1 (00:05–00:12)');
  assert.equal(s.ranges[0].id, 'r1');
  s = R.addRange(s, { start: 120, end: 150 });
  // clamped to empty -> ignored
  assert.equal(s.ranges.length, 1);
  s = R.addRange(s, { start: 90, end: 130 });
  assert.deepEqual({ start: s.ranges[1].start, end: s.ranges[1].end }, { start: 90, end: 100 });
  s = R.removeRange(s, 'r2');
  assert.equal(s.ranges.length, 1);
  s = R.addRange(s, { start: 50, end: 50 });
  assert.equal(s.ranges.length, 1);
  s = R.addRange(s, { start: 20, end: 30, name: '인트로' });
  assert.equal(s.ranges[1].name, '인트로');
  assert.equal(s.ranges[1].id, 'r3');
});
test('overlapping and adjacent ranges merge; durations are computed', () => {
  let s = base();
  s = R.addRange(s, { start: 0, end: 10 });
  s = R.addRange(s, { start: 8, end: 20 });
  s = R.addRange(s, { start: 20, end: 25 });
  s = R.addRange(s, { start: 30, end: 35 });
  assert.equal(s.ranges.length, 2);
  assert.deepEqual({ start: s.ranges[0].start, end: s.ranges[0].end }, { start: 0, end: 25 });
  assert.equal(R.getTotalDuration(s), 30);
  assert.equal(R.getRangeDuration(s.ranges[1]), 5);
  const merged = R.mergeOverlaps({ ...s, ranges: [...s.ranges, { id: 'x', name: 'x', start: 24, end: 31 }] });
  assert.equal(merged.ranges.length, 1);
  assert.deepEqual({ start: merged.ranges[0].start, end: merged.ranges[0].end }, { start: 0, end: 35 });
});
test('removeRange and moveRange reorder without mutating original', () => {
  let s = R.addRange(base(), { start: 0, end: 10 });
  s = R.addRange(s, { start: 20, end: 30 });
  s = R.addRange(s, { start: 40, end: 50 });
  const before = s.ranges.map((r) => r.id);
  const moved = R.moveRange(s, 'r3', 0);
  assert.deepEqual(moved.ranges.map((r) => r.id), ['r3', 'r1', 'r2']);
  assert.deepEqual(s.ranges.map((r) => r.id), before);
  const clamped = R.moveRange(s, 'r1', 99);
  assert.deepEqual(clamped.ranges.map((r) => r.id), ['r2', 'r3', 'r1']);
  const removed = R.removeRange(s, 'r2');
  assert.deepEqual(removed.ranges.map((r) => r.id), ['r1', 'r3']);
  assert.equal(R.removeRange(s, 'missing'), s);
  assert.throws(() => R.moveRange(s, 'r1', 1.5), RangeError);
});
test('addCurrentRange adds the active effective range', () => {
  let s = R.setPoints(base(), 10, 30);
  s = R.addCurrentRange(s);
  assert.equal(s.ranges.length, 1);
  assert.deepEqual({ start: s.ranges[0].start, end: s.ranges[0].end }, { start: 10, end: 30 });
  const full = R.addCurrentRange(R.setMode(base(), 'full'));
  assert.equal(R.getTotalDuration(full), 100);
});
test('setTimelineDuration clamps points, selection, and ranges', () => {
  let s = R.setPoints(base(), 40, 90);
  s = R.setRangeFromClip(s, { start: 50, end: 95 });
  s = R.setMode(s, 'custom');
  s = R.addRange(s, { start: 10, end: 30 });
  s = R.addRange(s, { start: 70, end: 90 });
  s = R.setTimelineDuration(s, 50);
  assert.equal(s.timelineDuration, 50);
  assert.deepEqual(s.points, { in: 40, out: 50 });
  assert.deepEqual(s.selectionRange, { start: 50, end: 50 } && null);
  assert.equal(s.ranges.length, 1);
  assert.deepEqual({ start: s.ranges[0].start, end: s.ranges[0].end }, { start: 10, end: 30 });
  assert.throws(() => R.setTimelineDuration(s, 0), RangeError);
});
test('serialize/deserialize roundtrip preserves state', () => {
  let s = R.setPoints(base(), 5, 45);
  s = R.setRangeFromClip(s, { start: 60, end: 75 });
  s = R.addRange(s, { start: 10, end: 20 });
  s = R.addRange(s, { start: 50, end: 60 });
  const json = R.serialize(s);
  assert.equal(typeof json, 'string');
  const back = R.deserialize(json);
  assert.deepEqual(back, s);
  assert.deepEqual(R.deserialize(JSON.parse(json)), s);
  // adding after roundtrip keeps ids unique
  const next = R.addRange(back, { start: 80, end: 90 });
  assert.equal(next.ranges[2].id, 'r3');
});
test('deserialize repairs boundary payloads and rejects malformed ones', () => {
  const repaired = R.deserialize({
    timelineDuration: 60,
    mode: 'selection',
    points: { in: 70, out: 10 },
    selectionRange: { start: 5, end: 90 },
    ranges: [
      { start: 50, end: 80 },
      { start: 10, end: 10 },
      { start: 5, end: 15, name: '유지' },
      { start: 12, end: 20 },
    ],
    nextId: 1,
  });
  assert.deepEqual(repaired.points, { in: 10, out: 60 });
  assert.deepEqual(repaired.selectionRange, { start: 5, end: 60 });
  assert.equal(repaired.ranges.length, 2);
  assert.deepEqual(repaired.ranges[0], { id: 'r3', name: '유지', start: 5, end: 20 });
  assert.deepEqual(repaired.ranges[1], { id: 'r1', name: '구간 1 (00:50–01:00)', start: 50, end: 60 });
  assert.equal(repaired.nextId, 4);
  assert.throws(() => R.deserialize('{bad json'), RangeError);
  assert.throws(() => R.deserialize(42), RangeError);
  assert.throws(() => R.deserialize({ timelineDuration: -1 }), RangeError);
  assert.throws(() => R.deserialize({ timelineDuration: 10, ranges: [{ start: -1, end: 5 }] }), RangeError);
});
test('formatTime and autoRangeName', () => {
  assert.equal(R.formatTime(0), '00:00');
  assert.equal(R.formatTime(75.9), '01:15');
  assert.equal(R.formatTime(3661), '1:01:01');
  assert.equal(R.autoRangeName(2, 65, 125), '구간 2 (01:05–02:05)');
  assert.throws(() => R.formatTime(-1), RangeError);
});
