import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_POLICY,
  applyInverse,
  adjustPosterForTrim,
  clampTime,
  createDefaultPoster,
  defaultPosterTime,
  deserializePosterState,
  getPoster,
  inheritPosterForClone,
  resetAllPosters,
  resetPosterFrame,
  serializePosterState,
  setPosterFrame,
  setPosterFrameFromPlayhead,
  splitPoster,
} from '../src/modules/clip-poster-frame-ui.mjs';

const clip = { id: 'c1', start: 10, end: 20 };
const clip2 = { id: 'c2', start: 0, end: 5 };

test('clampTime clamps and rejects invalid input', () => {
  assert.equal(clampTime(clip, 5), 10);
  assert.equal(clampTime(clip, 25), 20);
  assert.equal(clampTime(clip, 15), 15);
  assert.throws(() => clampTime(clip, Number.NaN), RangeError);
  assert.throws(() => clampTime(clip, Infinity), RangeError);
  assert.throws(() => clampTime(clip, '12'), RangeError);
  assert.throws(() => clampTime({ id: 'x', start: 5, end: 1 }, 2), RangeError);
  assert.throws(() => clampTime({ id: '', start: 0, end: 1 }, 0), TypeError);
});

test('default policies and default poster entry', () => {
  assert.equal(DEFAULT_POLICY, 'first');
  assert.equal(defaultPosterTime(clip), 10);
  assert.equal(defaultPosterTime(clip, 'middle'), 15);
  assert.deepEqual(createDefaultPoster(clip, 'middle'), { clipId: 'c1', time: 15, mode: 'default', policy: 'middle' });
  assert.throws(() => defaultPosterTime(clip, 'last'), RangeError);
  assert.deepEqual(getPoster({}, clip, 'middle'), createDefaultPoster(clip, 'middle'));
});

test('setPosterFrame clamps to clip range and supports undo', () => {
  const r = setPosterFrame({}, clip, 50);
  assert.equal(r.poster.time, 20);
  assert.equal(r.poster.mode, 'custom');
  assert.equal(r.clamped, true);
  const inRange = setPosterFrame(r.state, clip, 13);
  assert.equal(inRange.poster.time, 13);
  assert.equal(inRange.clamped, false);
  assert.deepEqual(applyInverse(inRange.state, inRange.inverse), r.state);
  assert.deepEqual(applyInverse(r.state, r.inverse), {});
});

test('playhead-based set clamps playhead into clip', () => {
  const r = setPosterFrameFromPlayhead({}, clip, -4);
  assert.equal(r.poster.time, 10);
  const r2 = setPosterFrameFromPlayhead(r.state, clip, 17.5);
  assert.equal(r2.poster.time, 17.5);
  assert.deepEqual(applyInverse(r2.state, r2.inverse), r.state);
});

test('resetPosterFrame returns to policy default with undo', () => {
  const custom = setPosterFrame({}, clip, 14);
  const reset = resetPosterFrame(custom.state, clip, 'middle');
  assert.deepEqual(reset.poster, { clipId: 'c1', time: 15, mode: 'default', policy: 'middle' });
  assert.deepEqual(applyInverse(reset.state, reset.inverse), custom.state);
});

test('trim adjustment: default follows policy, custom clamps or stays', () => {
  const trimmed = { id: 'c1', start: 12, end: 18 };
  const custom = setPosterFrame({}, clip, 11);
  const adj = adjustPosterForTrim(custom.state, trimmed);
  assert.equal(adj.changed, true);
  assert.deepEqual(adj.poster, { clipId: 'c1', time: 12, mode: 'custom', policy: null });
  assert.deepEqual(applyInverse(adj.state, adj.inverse), custom.state);

  const inside = setPosterFrame({}, clip, 15);
  const same = adjustPosterForTrim(inside.state, trimmed);
  assert.equal(same.changed, false);
  assert.equal(same.poster.time, 15);

  const def = resetPosterFrame({}, clip, 'middle');
  const shifted = adjustPosterForTrim(def.state, trimmed);
  assert.equal(shifted.poster.time, 15);
  assert.equal(shifted.changed, false);
  const trimmed2 = { id: 'c1', start: 12, end: 16 };
  const shifted2 = adjustPosterForTrim(def.state, trimmed2);
  assert.equal(shifted2.poster.time, 14);
  assert.equal(shifted2.changed, true);

  const missing = adjustPosterForTrim({}, clip, 'middle');
  assert.deepEqual(missing.poster, createDefaultPoster(clip, 'middle'));
  assert.deepEqual(applyInverse(missing.state, missing.inverse), {});
});

test('clone inherits custom time clamped and default policy', () => {
  const custom = setPosterFrame({}, clip, 19);
  const target = { id: 'c2', start: 0, end: 15 };
  const cloned = inheritPosterForClone(custom.state, clip, target);
  assert.deepEqual(cloned.poster, { clipId: 'c2', time: 15, mode: 'custom', policy: null });
  assert.deepEqual(applyInverse(cloned.state, cloned.inverse), custom.state);

  const def = resetPosterFrame({}, clip, 'middle');
  const clonedDef = inheritPosterForClone(def.state, clip, target);
  assert.deepEqual(clonedDef.poster, { clipId: 'c2', time: 7.5, mode: 'default', policy: 'middle' });
});

test('split inherits left and resets right to policy default', () => {
  const left = { id: 'c1', start: 10, end: 15 };
  const right = { id: 'c1r', start: 15, end: 20 };
  const custom = setPosterFrame({}, clip, 18);
  const sp = splitPoster(custom.state, clip, 15, left, right, 'middle');
  assert.deepEqual(sp.left, { clipId: 'c1', time: 15, mode: 'custom', policy: null });
  assert.deepEqual(sp.right, { clipId: 'c1r', time: 17.5, mode: 'default', policy: 'middle' });
  assert.deepEqual(applyInverse(sp.state, sp.inverse), custom.state);
  assert.throws(() => splitPoster(custom.state, clip, 9, left, right), RangeError);
  assert.throws(() => splitPoster(custom.state, clip, Number.NaN, left, right), RangeError);
});

test('resetAllPosters resets listed clips only and supports batch undo', () => {
  let s = setPosterFrame({}, clip, 13).state;
  s = setPosterFrame(s, clip2, 2).state;
  const untouched = { id: 'c3', start: 0, end: 1 };
  s = setPosterFrame(s, untouched, 0.5).state;
  const res = resetAllPosters(s, [clip, clip2], 'middle');
  assert.equal(res.state.c1.time, 15);
  assert.equal(res.state.c1.mode, 'default');
  assert.equal(res.state.c2.time, 2.5);
  assert.equal(res.state.c3.time, 0.5);
  assert.equal(res.state.c3.mode, 'custom');
  assert.deepEqual(applyInverse(res.state, res.inverse), s);
});

test('serialize/deserialize round-trip and validation', () => {
  let s = setPosterFrame({}, clip, 14).state;
  s = resetPosterFrame(s, clip2, 'middle').state;
  const json = serializePosterState(s);
  assert.deepEqual(deserializePosterState(json), s);
  assert.equal(JSON.parse(json).version, 1);
  assert.deepEqual(deserializePosterState(serializePosterState({})), {});
  assert.throws(() => deserializePosterState('not json'), RangeError);
  assert.throws(() => deserializePosterState(JSON.stringify({ version: 2, items: [] })), RangeError);
  assert.throws(() => deserializePosterState(JSON.stringify({ version: 1, items: [{ clipId: 'c1', time: 1, mode: 'custom' }, { clipId: 'c1', time: 2, mode: 'custom' }] })), RangeError);
  assert.throws(() => deserializePosterState(JSON.stringify({ version: 1, items: [{ clipId: 'c1', time: null, mode: 'custom' }] })), RangeError);
  assert.throws(() => serializePosterState({ c1: { clipId: 'c2', time: 1, mode: 'custom', policy: null } }), RangeError);
  assert.throws(() => serializePosterState(null), TypeError);
});

test('operations do not mutate input state', () => {
  const base = setPosterFrame({}, clip, 12).state;
  const snapshot = structuredClone(base);
  setPosterFrame(base, clip, 19);
  resetPosterFrame(base, clip);
  adjustPosterForTrim(base, { id: 'c1', start: 10, end: 11 });
  splitPoster(base, clip, 15, { id: 'c1', start: 10, end: 15 }, { id: 'c1r', start: 15, end: 20 });
  resetAllPosters(base, [clip], 'middle');
  assert.deepEqual(base, snapshot);
});
