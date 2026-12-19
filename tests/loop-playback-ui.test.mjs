import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LoopPlayback,
  createLoopPlayback,
  normalizeRange,
  computePlaybackWindow,
  decideLoop,
} from '../src/modules/loop-playback-ui.mjs';

test('set/replace/clear range and in<out validation', () => {
  const lp = createLoopPlayback({ timelineFrames: 100 });
  const first = lp.setRange(10, 40);
  assert.deepEqual(first.range, { inFrame: 10, outFrame: 40 });
  assert.equal(lp.playhead, 10);
  const replaced = lp.setRange(20, 60);
  assert.deepEqual(replaced.range, { inFrame: 20, outFrame: 60 });
  assert.deepEqual(replaced.undo, { op: 'setRange', previous: { inFrame: 10, outFrame: 40 } });
  assert.equal(lp.clearRange().range, null);
  assert.equal(lp.playback, null);
  assert.throws(() => lp.setRange(5, 5), /inFrame < outFrame/);
  assert.throws(() => lp.setRange(9, 3), /inFrame < outFrame/);
  assert.throws(() => lp.setRange(1.5, 4), /integer/);
});

test('zero-length after clamp rejected and timeline end clamped', () => {
  assert.deepEqual(normalizeRange(-5, 150, 100), { inFrame: 0, outFrame: 100 });
  assert.throws(() => normalizeRange(100, 120, 100), /inFrame < outFrame/);
  assert.throws(() => normalizeRange(-10, -1, 100), /inFrame < outFrame/);
  const lp = new LoopPlayback({ timelineFrames: 50 });
  assert.deepEqual(lp.setRange(40, 999).range, { inFrame: 40, outFrame: 50 });
});

test('frame nudge clamps at bounds', () => {
  const lp = new LoopPlayback({ timelineFrames: 100 });
  lp.setRange(10, 20);
  assert.deepEqual(lp.nudgeIn(5).range, { inFrame: 15, outFrame: 20 });
  assert.deepEqual(lp.nudgeIn(100).range, { inFrame: 19, outFrame: 20 });
  assert.deepEqual(lp.nudgeIn(-100).range, { inFrame: 0, outFrame: 20 });
  assert.deepEqual(lp.nudgeOut(100).range, { inFrame: 0, outFrame: 100 });
  assert.deepEqual(lp.nudgeOut(-100).range, { inFrame: 0, outFrame: 1 });
  assert.throws(() => lp.nudgeIn(1.2), /integer/);
  assert.throws(() => new LoopPlayback().nudgeOut(1), /no range/);
});

test('preroll/postroll window clamps to timeline', () => {
  const range = { inFrame: 5, outFrame: 20 };
  assert.deepEqual(
    computePlaybackWindow(range, { timelineFrames: 100, prerollFrames: 10, postrollFrames: 15 }),
    { startFrame: 0, endFrame: 35, inFrame: 5, outFrame: 20 },
  );
  const lp = new LoopPlayback({ timelineFrames: 30, prerollFrames: 4, postrollFrames: 50 });
  lp.setRange(2, 25);
  assert.deepEqual(lp.playback, { startFrame: 0, endFrame: 30, inFrame: 2, outFrame: 25 });
  assert.equal(lp.playhead, 0);
  lp.setPreroll(0);
  assert.equal(lp.playback.startFrame, 2);
});

test('playhead loop decision with infinite and finite counts', () => {
  const win = { startFrame: 5, endFrame: 20 };
  assert.deepEqual(decideLoop({ playhead: 19, window: win }), {
    action: 'continue', nextFrame: 19, completedLoops: 0, finished: false,
  });
  assert.deepEqual(decideLoop({ playhead: 20, window: win, maxLoops: 2 }), {
    action: 'loop', nextFrame: 5, completedLoops: 1, finished: false,
  });
  assert.deepEqual(decideLoop({ playhead: 25, window: win, completedLoops: 1, maxLoops: 2 }), {
    action: 'stop', nextFrame: 20, completedLoops: 2, finished: true,
  });
  assert.deepEqual(decideLoop({ playhead: 20, window: win, completedLoops: 9 }), {
    action: 'loop', nextFrame: 5, completedLoops: 10, finished: false,
  });
});

test('controller onPlayhead loops, stops, and stays finished', () => {
  const lp = new LoopPlayback({ timelineFrames: 100, prerollFrames: 2, postrollFrames: 3, maxLoops: 2 });
  lp.setRange(10, 20); // window [8, 23)
  assert.equal(lp.onPlayhead(10).action, 'continue');
  const looped = lp.onPlayhead(23);
  assert.deepEqual(looped, { action: 'loop', nextFrame: 8, completedLoops: 1, finished: false });
  assert.equal(lp.playhead, 8);
  const stopped = lp.onPlayhead(30);
  assert.deepEqual(stopped, { action: 'stop', nextFrame: 23, completedLoops: 2, finished: true });
  assert.equal(lp.onPlayhead(8).action, 'stop');
  lp.seek(8);
  assert.equal(lp.onPlayhead(8).action, 'continue');
});

test('maxLoops=1 plays once; no range returns none', () => {
  const lp = new LoopPlayback({ timelineFrames: 40, maxLoops: 1 });
  assert.equal(lp.onPlayhead(12).action, 'none');
  assert.equal(lp.playhead, 12);
  lp.setRange(0, 10);
  assert.equal(lp.onPlayhead(10).action, 'stop');
  assert.equal(lp.finished, true);
});

test('undo tokens restore range, options, and reset snapshot', () => {
  const lp = new LoopPlayback({ timelineFrames: 100, prerollFrames: 1 });
  const r = lp.setRange(10, 30);
  const n = lp.nudgeIn(4);
  assert.deepEqual(lp.applyUndo(n.undo), { inFrame: 10, outFrame: 30 });
  assert.deepEqual(lp.range, { inFrame: 10, outFrame: 30 });
  lp.applyUndo(r.undo);
  assert.equal(lp.range, null);

  lp.setRange(10, 30);
  const p = lp.setPreroll(7);
  assert.equal(lp.prerollFrames, 7);
  lp.applyUndo(p.undo);
  assert.equal(lp.prerollFrames, 1);

  lp.seek(12);
  const resetToken = lp.reset().undo;
  assert.equal(lp.range, null);
  assert.equal(lp.prerollFrames, 1);
  lp.applyUndo(resetToken);
  assert.deepEqual(lp.range, { inFrame: 10, outFrame: 30 });
  assert.equal(lp.playhead, 12);
  assert.equal(lp.prerollFrames, 1);
});

test('serialize/deserialize roundtrip including Infinity and validation', () => {
  const lp = new LoopPlayback({ timelineFrames: 80, fps: 24, prerollFrames: 3, postrollFrames: 2, maxLoops: Infinity });
  lp.setRange(5, 30);
  lp.setMaxLoops(Infinity);
  lp.seek(17);
  const raw = JSON.parse(JSON.stringify(lp));
  const restored = LoopPlayback.fromJSON(raw);
  assert.deepEqual(restored.toJSON(), lp.toJSON());
  assert.deepEqual(restored.playback, lp.playback);
  assert.equal(restored.maxLoops, Infinity);
  assert.equal(restored.onPlayhead(32).action, 'loop');
  assert.throws(() => LoopPlayback.fromJSON({ version: 2 }), /unsupported snapshot/);
  assert.throws(() => LoopPlayback.fromJSON({ ...raw, playhead: 1.5 }), /integer/);
});

test('recipe executes AI-style command list with undo stack', () => {
  const lp = new LoopPlayback({ timelineFrames: 60 });
  const results = lp.runRecipe([
    { type: 'setRange', inFrame: 5, outFrame: 15 },
    { type: 'nudgeOut', delta: 5 },
    { type: 'setPreroll', frames: 2 },
    { type: 'setPostroll', frames: 1 },
    { type: 'setMaxLoops', count: 1 },
    { type: 'onPlayhead', frame: 21 },
  ]);
  assert.equal(results[0].range.outFrame, 15);
  assert.equal(results[1].range.outFrame, 20);
  assert.deepEqual(lp.playback, { startFrame: 3, endFrame: 21, inFrame: 5, outFrame: 20 });
  assert.equal(results[5].action, 'stop');
  lp.runRecipe([{ type: 'undo' }, { type: 'undo' }]);
  assert.equal(lp.maxLoops, null);
  assert.equal(lp.postrollFrames, 0);
  assert.throws(() => lp.runRecipe([{ type: 'bogus' }]), /unknown recipe step/);
  assert.throws(() => lp.runRecipe('nope'), /recipe must be an array/);
});
