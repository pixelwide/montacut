import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSITION_TYPES, ALIGNMENTS, maxDuration, planOverlap, createTransition,
  setDuration, adjustDuration, setType, setAlignment, removeTransition,
  applyInverse, clearTransitions, serializeTransitions, deserializeTransitions,
  blendAt, progressAt, blendAtFrame,
} from '../src/modules/transition-ui.mjs';

const spec = (over = {}) => ({
  cutId: 'c1', prevClipId: 'A', nextClipId: 'B', cut: 100,
  type: 'crossDissolve', duration: 10, alignment: 'center',
  prevOut: 20, nextIn: 20, ...over,
});

test('maxDuration per alignment', () => {
  assert.equal(maxDuration('prevEnd', { prevOut: 7, nextIn: 0 }), 7);
  assert.equal(maxDuration('nextStart', { prevOut: 0, nextIn: 5 }), 5);
  assert.equal(maxDuration('center', { prevOut: 4, nextIn: 2 }), 5);
  assert.equal(maxDuration('center', { prevOut: 1, nextIn: 0 }), 1);
  assert.equal(maxDuration('center', { prevOut: 0, nextIn: 9 }), 0);
  assert.equal(maxDuration('center', { prevOut: 0, nextIn: 0 }), 0);
  assert.equal(maxDuration('bogus', { prevOut: 3, nextIn: 3 }), 0);
});

test('planOverlap geometry for each alignment', () => {
  const c = planOverlap(100, 'center', 10, { prevOut: 20, nextIn: 20 });
  assert.deepEqual([c.startFrame, c.endFrame, c.prevFrames, c.nextFrames], [95, 105, 5, 5]);
  assert.equal(c.clamped, false);
  const p = planOverlap(100, 'prevEnd', 8, { prevOut: 8, nextIn: 0 });
  assert.deepEqual([p.startFrame, p.endFrame], [92, 100]);
  const n = planOverlap(100, 'nextStart', 8, { prevOut: 0, nextIn: 8 });
  assert.deepEqual([n.startFrame, n.endFrame], [100, 108]);
  const odd = planOverlap(100, 'center', 5, { prevOut: 10, nextIn: 10 });
  assert.deepEqual([odd.prevFrames, odd.nextFrames, odd.startFrame, odd.endFrame], [3, 2, 97, 102]);
  assert.equal(planOverlap(100, 'center', 0, { prevOut: 5, nextIn: 5 }), null);
  assert.equal(planOverlap(100, 'center', 5, { prevOut: 0, nextIn: 0 }), null);
});

test('createTransition clamps duration to available handles', () => {
  const res = createTransition({}, spec({ duration: 30, alignment: 'center', prevOut: 4, nextIn: 20 }));
  assert.equal(res.ok, true);
  assert.equal(res.clamped, true);
  assert.equal(res.transition.duration, 8);
  assert.equal(res.transition.maxDuration, 8);
  assert.deepEqual([res.transition.startFrame, res.transition.endFrame], [96, 104]);
});

test('createTransition rejection rules', () => {
  assert.equal(createTransition({}, spec({ duration: 0 })).error, 'invalid-duration');
  assert.equal(createTransition({}, spec({ duration: -3 })).error, 'invalid-duration');
  assert.equal(createTransition({}, spec({ duration: 1.5 })).error, 'invalid-duration');
  assert.equal(createTransition({}, spec({ prevOut: 0, nextIn: 0 })).error, 'insufficient-handle');
  assert.equal(createTransition({}, spec({ alignment: 'prevEnd', prevOut: 0 })).error, 'insufficient-handle');
  assert.equal(createTransition({}, spec({ type: 'spin' })).error, 'unknown-type');
  assert.equal(createTransition({}, spec({ alignment: 'left' })).error, 'unknown-alignment');
  assert.equal(createTransition({}, spec({ cutId: '' })).error, 'invalid-id');
  const first = createTransition({}, spec());
  assert.equal(createTransition(first.state, spec()).error, 'duplicate');
  assert.deepEqual(first.state, { c1: first.transition });
});

test('setDuration and adjustDuration clamp/reject', () => {
  let s = createTransition({}, spec()).state;
  const ctx = { prevOut: 6, nextIn: 6 };
  let r = setDuration(s, 'c1', 50, ctx);
  assert.equal(r.ok, true);
  assert.equal(r.clamped, true);
  assert.equal(r.transition.duration, 12);
  s = r.state;
  r = adjustDuration(s, 'c1', -4, ctx);
  assert.equal(r.ok, true);
  assert.equal(r.transition.duration, 8);
  s = r.state;
  r = adjustDuration(s, 'c1', 20, ctx);
  assert.equal(r.transition.duration, 12);
  s = r.state;
  assert.equal(setDuration(s, 'c1', 0, ctx).error, 'invalid-duration');
  assert.equal(adjustDuration(s, 'c1', -12, ctx).error, 'duration-too-small');
  assert.equal(adjustDuration(s, 'c1', 1.5, ctx).error, 'invalid-delta');
  assert.equal(setDuration(s, 'nope', 4, ctx).error, 'not-found');
});

test('setType, setAlignment and geometry re-clamp', () => {
  let s = createTransition({}, spec({ duration: 20, alignment: 'prevEnd', prevOut: 20, nextIn: 3 })).state;
  assert.equal(s.c1.duration, 20);
  let r = setAlignment(s, 'c1', 'nextStart', { prevOut: 20, nextIn: 3 });
  assert.equal(r.ok, true);
  assert.equal(r.transition.duration, 3);
  assert.deepEqual([r.transition.startFrame, r.transition.endFrame], [100, 103]);
  s = r.state;
  r = setType(s, 'c1', 'wipe');
  assert.equal(r.ok, true);
  assert.equal(r.transition.type, 'wipe');
  assert.equal(r.transition.duration, 3);
  s = r.state;
  assert.equal(setType(s, 'c1', 'nope').error, 'unknown-type');
  assert.equal(setAlignment(s, 'c1', 'prevEnd', { prevOut: 0, nextIn: 3 }).error, 'insufficient-handle');
  assert.equal(setAlignment(s, 'c1', 'up', { prevOut: 5, nextIn: 5 }).error, 'unknown-alignment');
});

test('remove, clear and undo inverses', () => {
  const created = createTransition({}, spec());
  const removed = removeTransition(created.state, 'c1');
  assert.equal(removed.ok, true);
  assert.deepEqual(removed.state, {});
  assert.equal(removeTransition(removed.state, 'c1').error, 'not-found');
  const restored = applyInverse(removed.state, removed.inverse);
  assert.deepEqual(restored, created.state);
  const undone = applyInverse(created.state, created.inverse);
  assert.deepEqual(undone, {});
  const updated = setDuration(created.state, 'c1', 6, { prevOut: 20, nextIn: 20 });
  assert.deepEqual(applyInverse(updated.state, updated.inverse), created.state);
  assert.deepEqual(clearTransitions(), {});
});

test('serialize / deserialize round-trip and validation', () => {
  const s = createTransition({}, spec()).state;
  const json = serializeTransitions(s);
  const back = deserializeTransitions(json);
  assert.equal(back.ok, true);
  assert.deepEqual(back.state, s);
  assert.equal(deserializeTransitions('{oops').error, 'invalid-json');
  assert.equal(deserializeTransitions('{"version":2,"transitions":[]}').error, 'invalid-schema');
  const bad = JSON.stringify({ version: 1, transitions: [{ ...s.c1, duration: 0 }] });
  assert.equal(deserializeTransitions(bad).error, 'invalid-record');
});

test('blendAt coefficients and frame progress', () => {
  assert.deepEqual(blendAt('crossDissolve', 0), { from: 1, to: 0 });
  assert.deepEqual(blendAt('crossDissolve', 0.5), { from: 0.5, to: 0.5 });
  assert.deepEqual(blendAt('crossDissolve', 2), { from: 0, to: 1 });
  assert.deepEqual(blendAt('fade', 0.5), { from: 0, to: 0, black: 1 });
  assert.deepEqual(blendAt('fade', 0), { from: 1, to: 0, black: 0 });
  assert.deepEqual(blendAt('wipe', 0.25), { from: 1, to: 1, edge: 0.25 });
  assert.deepEqual(blendAt('slide', 0.75), { from: 1, to: 1, offset: 0.75 });
  assert.throws(() => blendAt('spin', 0.5));
  const t = createTransition({}, spec({ duration: 10 })).transition;
  assert.equal(progressAt(t, 90), 0);
  assert.equal(progressAt(t, 100), 0.5);
  assert.equal(progressAt(t, 105), 1);
  assert.deepEqual(blendAtFrame(t, 100), { from: 0.5, to: 0.5 });
  assert.equal(TRANSITION_TYPES.length, 4);
  assert.equal(ALIGNMENTS.length, 3);
});
