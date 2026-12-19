import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RampError, validateClip, speedAt, segmentPlaybackMs, clipPlaybackMs,
  addSegment, removeSegment, splitSegment, setSegmentSpeeds,
  serializeClip, deserializeClip, applyRampOperation, applyRampRecipe,
} from '../src/modules/monta-clip-speed-ramp-ui-prep.mjs';

const base = () => ({
  durationMs: 10000,
  segments: [
    { startMs: 0, endMs: 5000, startSpeed: 1, endSpeed: 2, easing: 'linear' },
    { startMs: 5000, endMs: 10000, startSpeed: 2, endSpeed: 2, easing: 'smooth' },
  ],
});
const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof RampError); return e.code; } return 'NO_THROW'; };

test('validateClip accepts valid clip and rejects overlap/gap/speed/easing', () => {
  validateClip(base());
  const overlap = base();
  overlap.segments[1].startMs = 4000;
  assert.equal(code(() => validateClip(overlap)), 'OVERLAP');
  const gap = base();
  gap.segments[1].startMs = 6000;
  assert.equal(code(() => validateClip(gap)), 'GAP');
  const short = base();
  short.segments[1].endMs = 9000;
  assert.equal(code(() => validateClip(short)), 'GAP');
  const fast = base();
  fast.segments[0].startSpeed = 50;
  assert.equal(code(() => validateClip(fast)), 'SPEED_RANGE');
  const slow = base();
  slow.segments[0].endSpeed = 0.01;
  assert.equal(code(() => validateClip(slow)), 'SPEED_RANGE');
  const badEase = base();
  badEase.segments[0].easing = 'cubic';
  assert.equal(code(() => validateClip(badEase)), 'EASING');
  assert.equal(code(() => validateClip({ durationMs: 0, segments: base().segments })), 'DURATION');
  assert.equal(code(() => validateClip({ durationMs: 10000, segments: [] })), 'SEGMENTS');
  assert.equal(code(() => validateClip(null)), 'CLIP');
});

test('speedAt interpolates linear and smooth', () => {
  const lin = base().segments[0];
  assert.deepEqual([speedAt(lin, 0), speedAt(lin, 2500), speedAt(lin, 5000)], [1, 1.5, 2]);
  assert.deepEqual([speedAt(base().segments[1], 5000), speedAt(base().segments[1], 7500)], [2, 2]);
  const ramp = { startMs: 0, endMs: 1000, startSpeed: 1, endSpeed: 3, easing: 'smooth' };
  assert.equal(speedAt(ramp, 500), 2);
  assert.ok(speedAt(ramp, 250) < 1.5);
  assert.equal(speedAt(ramp, -100), 1);
  assert.equal(speedAt(ramp, 9999), 3);
});

test('segmentPlaybackMs matches linear, smooth, constant formulas', () => {
  assert.ok(Math.abs(segmentPlaybackMs(base().segments[0]) - 5000 * Math.log(2)) < 1e-9);
  assert.equal(segmentPlaybackMs(base().segments[1]), 5000 / 2);
  assert.ok(Math.abs(segmentPlaybackMs({ startMs: 0, endMs: 1000, startSpeed: 1, endSpeed: 4, easing: 'smooth' }) - 500) < 1e-9);
  assert.equal(segmentPlaybackMs({ startMs: 0, endMs: 3000, startSpeed: 1.5, endSpeed: 1.5, easing: 'linear' }), 2000);
  assert.ok(Math.abs(clipPlaybackMs(base()) - (5000 * Math.log(2) + 2500)) < 1e-6);
});

test('splitSegment splits at speedAt and rejects boundaries', () => {
  const split = splitSegment(base(), 2500);
  assert.equal(split.segments.length, 3);
  assert.deepEqual(split.segments[0], { startMs: 0, endMs: 2500, startSpeed: 1, endSpeed: 1.5, easing: 'linear' });
  assert.deepEqual(split.segments[1], { startMs: 2500, endMs: 5000, startSpeed: 1.5, endSpeed: 2, easing: 'linear' });
  assert.ok(Math.abs(clipPlaybackMs(split) - clipPlaybackMs(base())) < 1e-6);
  assert.equal(code(() => splitSegment(base(), 0)), 'RANGE');
  assert.equal(code(() => splitSegment(base(), 5000)), 'BOUNDARY');
  assert.equal(code(() => splitSegment(base(), 10000)), 'RANGE');
  assert.equal(base().segments.length, 2, 'input must not be mutated');
});

test('addSegment carves range and preserves coverage', () => {
  const next = addSegment(base(), { startMs: 2000, endMs: 7000, startSpeed: 3, endSpeed: 1, easing: 'smooth' });
  validateClip(next);
  assert.equal(next.segments.length, 3);
  assert.deepEqual(next.segments.map((s) => [s.startMs, s.endMs]), [[0, 2000], [2000, 7000], [7000, 10000]]);
  assert.deepEqual([next.segments[1].startSpeed, next.segments[1].endSpeed], [3, 1]);
  assert.equal(code(() => addSegment(base(), { startMs: 0, endMs: 1000, startSpeed: 0, endSpeed: 1, easing: 'linear' })), 'SPEED_RANGE');
  assert.equal(code(() => addSegment(base(), { startMs: 9000, endMs: 11000, startSpeed: 1, endSpeed: 1, easing: 'linear' })), 'RANGE');
  assert.equal(code(() => addSegment(base(), { startMs: 100, endMs: 100, startSpeed: 1, endSpeed: 1, easing: 'linear' })), 'RANGE');
});

test('removeSegment absorbs time into neighbor and rejects last', () => {
  const clip = splitSegment(base(), 2500);
  const removed = removeSegment(clip, 1);
  assert.equal(removed.segments.length, 2);
  assert.deepEqual(removed.segments.map((s) => [s.startMs, s.endMs]), [[0, 5000], [5000, 10000]]);
  const first = removeSegment(base(), 0);
  assert.deepEqual(first.segments.map((s) => [s.startMs, s.endMs]), [[0, 10000]]);
  assert.equal(first.segments[0].startSpeed, 2);
  const single = removeSegment(base(), 1);
  assert.equal(code(() => removeSegment(single, 0)), 'LAST_SEGMENT');
  assert.equal(code(() => removeSegment(base(), 5)), 'INDEX');
});

test('setSegmentSpeeds validates range and index', () => {
  const next = setSegmentSpeeds(base(), 0, 0.5, 4);
  assert.equal(next.segments[0].startSpeed, 0.5);
  assert.equal(next.segments[0].endSpeed, 4);
  assert.equal(code(() => setSegmentSpeeds(base(), 0, 11, 1)), 'SPEED_RANGE');
  assert.equal(code(() => setSegmentSpeeds(base(), 9, 1, 1)), 'INDEX');
});

test('serializeClip roundtrip and invalid input rejection', () => {
  const json = serializeClip(base());
  assert.deepEqual(deserializeClip(json), base());
  assert.equal(code(() => deserializeClip('not json')), 'JSON');
  assert.equal(code(() => deserializeClip('{"version":99}')), 'VERSION');
  assert.equal(code(() => deserializeClip(null)), 'INPUT');
  const bad = JSON.parse(json);
  bad.segments[0].endSpeed = 99;
  assert.equal(code(() => deserializeClip(JSON.stringify(bad))), 'SPEED_RANGE');
  assert.equal(code(() => serializeClip({ durationMs: 1000, segments: [] })), 'SEGMENTS');
});

test('applyRampOperation and applyRampRecipe drive the same edits', () => {
  assert.equal(applyRampOperation(base(), { type: 'split', atMs: 2500 }).segments.length, 3);
  assert.equal(code(() => applyRampOperation(base(), { type: 'zoom' })), 'OP');
  assert.equal(code(() => applyRampOperation(base(), null)), 'OP');
  const recipe = {
    version: 1,
    operations: [
      { type: 'split', atMs: 2500 },
      { type: 'speeds', index: 0, startSpeed: 0.5, endSpeed: 1.5 },
      { type: 'remove', index: 1 },
    ],
  };
  const out = applyRampRecipe(base(), recipe);
  validateClip(out);
  assert.equal(out.segments.length, 2);
  assert.equal(out.segments[0].endMs, 5000);
  assert.equal(out.segments[0].startSpeed, 0.5);
  assert.equal(code(() => applyRampRecipe(base(), { version: 1 })), 'RECIPE');
  assert.equal(code(() => applyRampRecipe(base(), { version: 2, operations: [] })), 'RECIPE');
  assert.equal(base().segments.length, 2, 'recipe must not mutate input');
});
