import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RATIO_PRESETS, parseRatio, assertResolution, computeCropSize,
  normalizeSegments, sampleFocus, placeCropWindow, smoothFocusSamples,
  createRecipe, serializeRecipe, deserializeRecipe, planAutoReframe,
} from '../src/modules/auto-reframe-ui.mjs';

const SRC = { width: 1920, height: 1080 };

test('ratio presets and parsing', () => {
  assert.deepEqual(parseRatio('9:16'), { w: 9, h: 16, value: 9 / 16 });
  assert.deepEqual(parseRatio(RATIO_PRESETS['4:5']), { w: 4, h: 5, value: 0.8 });
  assert.deepEqual(parseRatio({ width: 1, height: 1 }), { w: 1, h: 1, value: 1 });
  assert.deepEqual(parseRatio([16, 9]), { w: 16, h: 9, value: 16 / 9 });
  for (const bad of ['', '0:9', '-1:2', '16:0', 'abc', null, [1], { w: 1, h: -2 }]) {
    assert.throws(() => parseRatio(bad), /invalid ratio/);
  }
});

test('crop size: max fit, even rounding, bounds', () => {
  assert.deepEqual(computeCropSize(SRC, '9:16'), { width: 606, height: 1080 });
  assert.deepEqual(computeCropSize(SRC, '1:1'), { width: 1080, height: 1080 });
  assert.deepEqual(computeCropSize(SRC, '4:5'), { width: 864, height: 1080 });
  assert.deepEqual(computeCropSize(SRC, '16:9'), { width: 1920, height: 1080 });
  assert.deepEqual(computeCropSize(SRC, '21:9'), { width: 1920, height: 822 });
  const odd = computeCropSize({ width: 1919, height: 1079 }, '16:9');
  assert.equal(odd.width % 2, 0); assert.equal(odd.height % 2, 0);
  assert.ok(odd.width <= 1919 && odd.height <= 1079);
  assert.throws(() => assertResolution({ width: 1, height: 1080 }), /resolution/);
  assert.throws(() => assertResolution({ width: 1920.5, height: 1080 }), /resolution/);
  assert.throws(() => computeCropSize(SRC, 'nope'), /invalid ratio/);
});

test('segment validation rules', () => {
  assert.deepEqual(normalizeSegments([{ start: 0, end: 1, x: -0.5, y: 1.5 }]),
    [{ start: 0, end: 1, x: 0, y: 1 }]);
  assert.throws(() => normalizeSegments([{ start: 2, end: 1, x: 0.5, y: 0.5 }]), /time range/);
  assert.throws(() => normalizeSegments([{ start: -1, end: 1, x: 0.5, y: 0.5 }]), /time range/);
  assert.throws(() => normalizeSegments([{ start: 0, end: 1, x: NaN, y: 0.5 }]), /non-finite/);
  assert.throws(() => normalizeSegments([
    { start: 1, end: 2, x: 0.5, y: 0.5 }, { start: 0, end: 1, x: 0.5, y: 0.5 },
  ]), /sorted/);
  assert.throws(() => normalizeSegments([
    { start: 0, end: 2, x: 0.5, y: 0.5 }, { start: 1, end: 3, x: 0.5, y: 0.5 },
  ]), /overlap/);
  assert.throws(() => normalizeSegments('x'), /array/);
});

test('focus sampling: hold edges, hold inside, linear gap', () => {
  const segs = [
    { start: 1, end: 2, x: 0.2, y: 0.3 },
    { start: 4, end: 5, x: 0.8, y: 0.7 },
  ];
  assert.deepEqual(sampleFocus(segs, 0), { x: 0.2, y: 0.3 });
  assert.deepEqual(sampleFocus(segs, 1.5), { x: 0.2, y: 0.3 });
  assert.deepEqual(sampleFocus(segs, 3), { x: 0.5, y: 0.5 });
  assert.deepEqual(sampleFocus(segs, 5.5), { x: 0.8, y: 0.7 });
  assert.deepEqual(sampleFocus([], 2), { x: 0.5, y: 0.5 });
  assert.throws(() => sampleFocus(segs, NaN), /time/);
});

test('crop placement: centered, clamped, continuous at edges', () => {
  const crop = computeCropSize(SRC, '9:16');
  const mid = placeCropWindow(SRC, crop, { x: 0.5, y: 0.5 });
  assert.equal(mid.x, 1920 / 2 - crop.width / 2);
  assert.equal(mid.y, 0);
  const left = placeCropWindow(SRC, crop, { x: 0, y: 0.5 });
  assert.equal(left.x, 0);
  const near = placeCropWindow(SRC, crop, { x: 0.05, y: 0.5 });
  assert.equal(near.x, 0); // no jump: stays clamped until focus passes window edge
  const right = placeCropWindow(SRC, crop, { x: 1, y: 1 });
  assert.equal(right.x, SRC.width - crop.width);
  assert.equal(right.y, SRC.height - crop.height);
  const over = placeCropWindow({ width: 100, height: 100 }, { width: 500, height: 500 }, { x: 0.5, y: 0.5 });
  assert.deepEqual(over, { x: 0, y: 0, width: 100, height: 100 });
  assert.throws(() => placeCropWindow(SRC, crop, { x: NaN, y: 0.5 }), /focus/);
});

test('smoothing: speed limit, low-pass, jump split suggestion', () => {
  const samples = [
    { time: 0, x: 0.2, y: 0.5 }, { time: 1, x: 0.9, y: 0.5 },
  ];
  const limited = smoothFocusSamples(samples, { maxSpeed: 0.5, alpha: 1, jumpThreshold: 1 });
  assert.equal(limited.samples[1].x, 0.7);
  const low = smoothFocusSamples(samples, { maxSpeed: 10, alpha: 0.5, jumpThreshold: 1 });
  assert.equal(low.samples[1].x, 0.55);
  const jump = smoothFocusSamples(samples, { maxSpeed: 10, alpha: 1, jumpThreshold: 0.25 });
  assert.equal(jump.jumps.length, 1);
  assert.equal(jump.jumps[0].index, 1);
  assert.deepEqual(jump.suggestedSplits, [1]);
  assert.equal(jump.samples[1].jump, true);
  assert.throws(() => smoothFocusSamples(samples, { alpha: 0 }), /alpha/);
  assert.throws(() => smoothFocusSamples(samples, { maxSpeed: -1 }), /maxSpeed/);
  assert.throws(() => smoothFocusSamples([
    { time: 2, x: 0.5, y: 0.5 }, { time: 1, x: 0.5, y: 0.5 },
  ]), /sorted/);
});

test('recipe round trip and serialization', () => {
  const input = {
    source: SRC, ratio: [9, 16],
    segments: [{ start: 0, end: 2, x: 0.3, y: 0.4 }, { start: 2, end: 4, x: 0.7, y: 0.6 }],
    options: { fps: 10, maxSpeed: 1, alpha: 1, jumpThreshold: 0.5 },
  };
  const recipe = createRecipe(input);
  assert.equal(recipe.ratio, '9:16');
  assert.equal(recipe.version, 1);
  const json = serializeRecipe(input);
  assert.deepEqual(deserializeRecipe(json), recipe);
  assert.deepEqual(deserializeRecipe(JSON.parse(json)), recipe);
  assert.throws(() => deserializeRecipe('{"version":2}'), /version/);
  assert.throws(() => createRecipe({ ...input, duration: -1 }), /duration/);
  assert.throws(() => deserializeRecipe('not json'));
});

test('planAutoReframe: frames, clamping, jump flag', () => {
  const plan = planAutoReframe({
    source: SRC, ratio: '9:16',
    segments: [
      { start: 0, end: 1, x: 0.1, y: 0.5 },
      { start: 1, end: 2, x: 0.9, y: 0.5 },
    ],
    options: { fps: 2, maxSpeed: 10, alpha: 1, jumpThreshold: 0.25 },
  });
  assert.deepEqual(plan.crop, { width: 606, height: 1080 });
  assert.equal(plan.frames.length, 5);
  assert.equal(plan.frames[0].time, 0);
  assert.equal(plan.frames.at(-1).time, 2);
  for (const f of plan.frames) {
    assert.ok(f.window.x >= 0 && f.window.x + f.window.width <= SRC.width);
    assert.ok(f.window.y >= 0 && f.window.y + f.window.height <= SRC.height);
    assert.equal(f.window.width, plan.crop.width);
    assert.equal(f.window.height, plan.crop.height);
  }
  assert.equal(plan.splitSuggested, true);
  assert.ok(plan.jumps.length >= 1);
  assert.ok(plan.suggestedSplits.length >= 1);
  const smoothPlan = planAutoReframe({
    source: SRC, ratio: '1:1',
    segments: [{ start: 0, end: 1, x: 0.5, y: 0.5 }],
    options: { fps: 2, maxSpeed: 1, alpha: 1, jumpThreshold: 0.25 },
  });
  assert.equal(smoothPlan.splitSuggested, false);
  assert.equal(smoothPlan.frames.length, 3);
});
