import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RECIPE_VERSION, slipClip, slideClip, serializeRecipe, deserializeRecipe, applyRecipe,
} from '../src/modules/monta-clip-slip-slide-trim-ui-prep.mjs';

const FPS = 30;
const F = (frames) => frames / FPS;
const frame = (v) => Math.round(v * FPS);
const clip = (id, startFrames, durFrames, srcInFrames, srcDurFrames) => ({
  id, start: F(startFrames), duration: F(durFrames), sourceIn: F(srcInFrames),
  sourceOut: F(srcInFrames + durFrames), sourceDuration: F(srcDurFrames),
});
const clipFrames = (c) => ({
  id: c.id, start: frame(c.start), duration: frame(c.duration),
  sourceIn: frame(c.sourceIn), sourceOut: frame(c.sourceOut), sourceDuration: frame(c.sourceDuration),
});
const opts = { fps: FPS, minFrames: 1 };

test('slip shifts source in/out together and snaps to frames', () => {
  const a = clip('a', 0, 60, 30, 300);
  const r = slipClip(a, 0.5, opts);
  assert.equal(r.ok, true);
  assert.deepEqual(clipFrames(r.clip), { ...clipFrames(a), sourceIn: 45, sourceOut: 105 });
  assert.equal(r.deltaFrames, 15);
  assert.equal(r.clamped, false);
  const snapped = slipClip(a, 0.04, opts);
  assert.equal(snapped.deltaFrames, 1);
  assert.equal(frame(snapped.clip.sourceIn), 31);
  assert.equal(frame(snapped.clip.duration), 60);
  assert.equal(snapped.clip.start, a.start);
  assert.equal(a.sourceIn, 1);
});

test('slip clamps to source boundaries', () => {
  const a = clip('a', 0, 60, 30, 300);
  const hi = slipClip(a, 100, opts);
  assert.equal(hi.ok, true);
  assert.equal(frame(hi.clip.sourceOut), 300);
  assert.equal(frame(hi.clip.sourceIn), 240);
  assert.equal(hi.clamped, true);
  assert.equal(hi.deltaFrames, 210);
  const lo = slipClip(a, -100, opts);
  assert.equal(lo.ok, true);
  assert.equal(frame(lo.clip.sourceIn), 0);
  assert.equal(frame(lo.clip.sourceOut), 60);
  assert.equal(lo.clamped, true);
  assert.equal(lo.deltaFrames, -30);
});

test('slide end/start transfers frames between adjacent clips', () => {
  const clips = [clip('a', 0, 60, 0, 300), clip('b', 60, 60, 60, 300)];
  const end = slideClip(clips, 0, 'end', 0.5, opts);
  assert.equal(end.ok, true);
  assert.equal(end.deltaFrames, 15);
  assert.deepEqual(clipFrames(end.clips[0]), { ...clipFrames(clips[0]), duration: 75, sourceOut: 75 });
  assert.deepEqual(clipFrames(end.clips[1]), { ...clipFrames(clips[1]), start: 75, duration: 45, sourceIn: 75 });
  assert.equal(end.clips[1].sourceOut, clips[1].sourceOut);
  const back = slideClip(end.clips, 0, 'end', -0.5, opts);
  assert.deepEqual(back.clips.map(clipFrames), clips.map(clipFrames));
  const start = slideClip(clips, 1, 'start', 0.5, opts);
  assert.equal(start.ok, true);
  assert.deepEqual(start.clips.map(clipFrames), end.clips.map(clipFrames));
  assert.equal(clips[0].duration, 2);
});

test('slide guarantees minimum length and source bounds', () => {
  const clips = [clip('a', 0, 60, 0, 300), clip('b', 60, 60, 60, 300)];
  const min = slideClip(clips, 0, 'end', 10, opts);
  assert.equal(min.ok, true);
  assert.equal(min.clamped, true);
  assert.equal(frame(min.clips[1].duration), 1);
  assert.equal(frame(min.clips[0].duration), 119);
  assert.equal(frame(min.clips[1].sourceIn), 119);
  assert.equal(min.deltaFrames, 59);
  const prevMin = slideClip(clips, 1, 'start', -10, opts);
  assert.equal(prevMin.clamped, true);
  assert.equal(frame(prevMin.clips[0].duration), 1);
  assert.equal(frame(prevMin.clips[1].duration), 119);
  const atSourceEnd = [clip('a', 0, 60, 240, 300), clip('b', 60, 60, 60, 300)];
  const stuck = slideClip(atSourceEnd, 0, 'end', 0.5, opts);
  assert.equal(stuck.ok, true);
  assert.equal(stuck.deltaFrames, 0);
  assert.equal(stuck.clamped, true);
});

test('rejects invalid inputs and impossible slides', () => {
  const a = clip('a', 0, 60, 0, 300);
  const b = clip('b', 60, 60, 60, 300);
  assert.equal(slipClip(a, 1, { fps: 0 }).reason, 'invalid fps');
  assert.equal(slipClip(a, NaN, opts).reason, 'invalid delta');
  assert.equal(slipClip({ ...a, sourceOut: 9 }, 1, opts).reason, 'clip source span must equal duration');
  assert.equal(slipClip(a, 1, { fps: FPS, minFrames: 0 }).reason, 'invalid minFrames');
  assert.equal(slideClip([a], 0, 'end', 0.5, opts).reason, 'no next clip to slide');
  assert.equal(slideClip([a, b], 0, 'start', 0.5, opts).reason, 'no previous clip to slide');
  assert.equal(slideClip([a, b], 0, 'middle', 0.5, opts).reason, 'invalid edge');
  assert.equal(slideClip([a, b], 5, 'end', 0.5, opts).reason, 'invalid index');
  assert.equal(slideClip([a, b], 0, 'end', NaN, opts).reason, 'invalid delta');
  assert.equal(slideClip([a, { ...b, start: F(61) }], 0, 'end', 0.5, opts).reason, 'clips are not adjacent');
  assert.equal(slideClip([a, b], 0, 'end', 1, { fps: FPS, minFrames: 61 }).reason, 'no feasible slide range');
});

test('recipe serializes, deserializes, and applies deterministically', () => {
  const clips = [clip('a', 0, 60, 30, 300), clip('b', 60, 60, 60, 300)];
  const recipe = { version: RECIPE_VERSION, ops: [
    { type: 'slip', clipId: 'a', deltaFrames: 15 },
    { type: 'slide', clipId: 'a', edge: 'end', deltaFrames: -10 },
  ] };
  const ser = serializeRecipe(recipe);
  assert.equal(ser.ok, true);
  const de = deserializeRecipe(ser.json);
  assert.equal(de.ok, true);
  assert.deepEqual(de.recipe, recipe);
  assert.deepEqual(deserializeRecipe(serializeRecipe(de.recipe).json).recipe, recipe);
  const applied = applyRecipe(clips, de.recipe, opts);
  assert.equal(applied.ok, true);
  const slipped = slipClip(clips[0], F(15), opts);
  const direct = slideClip([slipped.clip, clips[1]], 0, 'end', F(-10), opts);
  assert.deepEqual(applied.clips.map(clipFrames), direct.clips.map(clipFrames));
  assert.equal(clips[0].sourceIn, 1);
});

test('recipe validation rejects malformed input', () => {
  assert.equal(deserializeRecipe('{').ok, false);
  assert.equal(deserializeRecipe(42).ok, false);
  assert.equal(serializeRecipe({ version: 2, ops: [] }).reason, 'unsupported recipe version');
  assert.equal(serializeRecipe({ version: 1, ops: [] }).reason, 'recipe ops must be a non-empty array');
  assert.equal(serializeRecipe({ version: 1, ops: [{ type: 'slip', clipId: 'a', deltaFrames: 1.5 }] }).reason, 'invalid op.deltaFrames');
  assert.equal(serializeRecipe({ version: 1, ops: [{ type: 'slide', clipId: 'a', edge: 'x', deltaFrames: 1 }] }).reason, 'invalid op.edge');
  assert.equal(serializeRecipe({ version: 1, ops: [{ type: 'rotate', clipId: 'a', deltaFrames: 1 }] }).reason, 'invalid op.type');
  const missing = applyRecipe([clip('a', 0, 60, 0, 300)], {
    version: 1, ops: [{ type: 'slip', clipId: 'z', deltaFrames: 1 }],
  }, opts);
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /clip not found/);
});
