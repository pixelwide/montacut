import test from 'node:test';
import assert from 'node:assert/strict';
import { NUDGE_AMOUNTS, createState, slip, slide, nudge, serialize, deserialize,
  resetState, applyAction, undo, runRecipe } from '../src/modules/slip-slide-ui.mjs';

const clip = (id, start, duration, sourceIn, sourceDuration) => ({
  id,
  start,
  duration,
  sourceIn,
  sourceOut: sourceIn + duration,
  sourceDuration,
});

const timeline = () => createState({
  minDuration: 2,
  clips: [
    clip('a', 0, 10, 5, 40),
    clip('b', 10, 10, 20, 40),
    clip('c', 20, 10, 10, 40),
  ],
});

test('slip moves source in/out together and keeps timeline position/length', () => {
  const s = timeline();
  const r = slip(s, 1, 4);
  assert.equal(r.ok, true);
  assert.equal(r.applied, 4);
  const c = r.state.clips[1];
  assert.deepEqual([c.start, c.duration, c.sourceIn, c.sourceOut], [10, 10, 24, 34]);
  assert.deepEqual(r.inverse, { type: 'slip', clipIndex: 1, delta: -4 });
  assert.deepEqual(s.clips[1].sourceIn, 20, 'input state not mutated');
});

test('slip clamps to source bounds and returns actual applied amount', () => {
  const s = timeline();
  const head = slip(s, 1, -50);
  assert.equal(head.ok, true);
  assert.equal(head.applied, -20);
  assert.equal(head.state.clips[1].sourceIn, 0);
  assert.equal(head.state.clips[1].sourceOut, 10);

  const tail = slip(s, 1, 50);
  assert.equal(tail.applied, 10);
  assert.equal(tail.state.clips[1].sourceOut, 40);
  assert.equal(tail.state.clips[1].duration, 10);
});

test('slip rejects zero/invalid delta, bad index, and zero-handle clips', () => {
  const s = timeline();
  assert.equal(slip(s, 1, 0).reason, 'zero-or-invalid-delta');
  assert.equal(slip(s, 1, 1.5).reason, 'zero-or-invalid-delta');
  assert.equal(slip(s, 9, 1).reason, 'invalid-clip-index');
  const noRoom = createState({ clips: [clip('x', 0, 5, 0, 5)] });
  assert.equal(slip(noRoom, 0, 1).reason, 'clamped-to-zero');
  assert.throws(() => createState({ clips: [clip('z', 0, 0, 0, 0)] }), /zero-handle/);
});

test('slide extends prev out and trims next in while moving the clip', () => {
  const s = timeline();
  const r = slide(s, 1, 3);
  assert.equal(r.ok, true);
  assert.equal(r.applied, 3);
  const [a, b, c] = r.state.clips;
  assert.deepEqual([a.duration, a.sourceOut], [13, 18]);
  assert.deepEqual([b.start, b.duration], [13, 10]);
  assert.deepEqual([c.start, c.duration, c.sourceIn], [23, 7, 13]);
  assert.equal(a.start + a.duration, b.start);
  assert.equal(b.start + b.duration, c.start);
});

test('slide negative direction grows next and shrinks prev', () => {
  const s = timeline();
  const r = slide(s, 1, -4);
  assert.equal(r.ok, true);
  assert.equal(r.applied, -4);
  const [a, b, c] = r.state.clips;
  assert.deepEqual([a.duration, a.sourceOut], [6, 11]);
  assert.deepEqual([b.start], [6]);
  assert.deepEqual([c.start, c.duration, c.sourceIn], [16, 14, 6]);
});

test('slide clamps by min duration on both sides', () => {
  const s = timeline();
  const right = slide(s, 1, 100);
  assert.equal(right.applied, 8, 'next clip cannot go below minDuration 2');
  assert.equal(right.state.clips[2].duration, 2);
  const left = slide(s, 1, -100);
  assert.equal(left.applied, -8, 'prev clip cannot go below minDuration 2');
  assert.equal(left.state.clips[0].duration, 2);
});

test('slide clamps by neighbor source handles', () => {
  const s = createState({
    minDuration: 1,
    clips: [
      clip('a', 0, 5, 0, 6), // prev sourceOut can grow by only 1
      clip('b', 5, 5, 0, 10),
      clip('c', 10, 5, 0, 10), // next sourceIn starts at 0, cannot trim head further? trim is positive
    ],
  });
  const right = slide(s, 1, 10);
  assert.equal(right.applied, 1);
  assert.equal(right.state.clips[0].sourceOut, 6);
  const s2 = createState({
    minDuration: 1,
    clips: [
      clip('a', 0, 5, 0, 10),
      clip('b', 5, 5, 0, 10),
      clip('c', 10, 5, 0, 10), // sourceIn 0 -> cannot extend next head for negative delta
    ],
  });
  const left = slide(s2, 1, -5);
  assert.equal(left.reason, 'clamped-to-zero');
});

test('slide rejects edge clips, zero move, non-contiguous clips', () => {
  const s = timeline();
  assert.equal(slide(s, 0, 1).reason, 'no-neighbor');
  assert.equal(slide(s, 2, 1).reason, 'no-neighbor');
  assert.equal(slide(s, 1, 0).reason, 'zero-or-invalid-delta');
  const gap = createState({
    clips: [clip('a', 0, 5, 0, 10), clip('b', 7, 5, 0, 10), clip('c', 12, 5, 0, 10)],
  });
  assert.equal(slide(gap, 1, 1).reason, 'not-contiguous');
});

test('nudge accepts only ±1/±5/±10 and routes to slide or slip', () => {
  assert.deepEqual([...NUDGE_AMOUNTS], [-10, -5, -1, 1, 5, 10]);
  const s = createState({
    minDuration: 1,
    clips: [
      clip('a', 0, 20, 0, 60),
      clip('b', 20, 20, 20, 60),
      clip('c', 40, 20, 20, 60),
    ],
  });
  for (const amount of NUDGE_AMOUNTS) {
    const r = nudge(s, 1, amount);
    assert.equal(r.ok, true);
    assert.equal(r.applied, amount);
  }
  const slipNudge = nudge(s, 1, 5, 'slip');
  assert.equal(slipNudge.ok, true);
  assert.equal(slipNudge.state.clips[1].sourceIn, 25);
  assert.equal(nudge(s, 1, 3).reason, 'invalid-nudge-amount');
  assert.equal(nudge(s, 1, 5, 'trim').reason, 'invalid-nudge-mode');
});

test('undo applies inverse operation for slip, slide and reset', () => {
  const s = timeline();
  const slipped = slip(s, 1, 4);
  const undone = undo(slipped.state, slipped);
  assert.equal(undone.ok, true);
  assert.deepEqual(undone.state.clips, s.clips);

  const slid = slide(s, 1, -3);
  const restored = undo(slid.state, slid);
  assert.deepEqual(restored.state.clips, s.clips);

  const reset = applyAction(slid.state, { type: 'reset' });
  assert.deepEqual(reset.state.clips, s.clips);
  const back = undo(reset.state, reset);
  assert.deepEqual(back.state.clips, slid.state.clips);
});

test('serialize/deserialize round-trips state and preserves initial snapshot', () => {
  const s = timeline();
  const edited = slide(s, 1, 2).state;
  const round = deserialize(serialize(edited));
  assert.equal(round.ok, true);
  assert.deepEqual(round.state.clips, edited.clips);
  assert.deepEqual(round.state.initial, s.clips);
  assert.deepEqual(resetState(round.state).clips, s.clips);
  assert.equal(deserialize('{bad').reason, 'invalid-json');
  assert.equal(deserialize({ clips: [clip('z', 0, 0, 0, 0)] }).reason, 'zero-handle');
});

test('applyAction and runRecipe support scripted action sequences', () => {
  const s = timeline();
  assert.equal(applyAction(s, { type: 'bogus' }).reason, 'unknown-action');
  const r = runRecipe(s, [
    { type: 'slide', clipIndex: 1, delta: 2 },
    { type: 'slip', clipIndex: 1, delta: -1 },
    { type: 'nudge', clipIndex: 1, amount: -1 },
  ]);
  assert.equal(r.ok, true);
  assert.equal(r.records.length, 3);
  assert.equal(r.state.clips[1].start, 11);
  assert.equal(r.state.clips[1].sourceIn, 19);
  const bad = runRecipe(s, [{ type: 'slide', clipIndex: 0, delta: 1 }]);
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'no-neighbor');
  assert.equal(bad.state, s);
});
