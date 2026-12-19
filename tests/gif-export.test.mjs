import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_LIMITS,
  GifExportError,
  validateGifExportInput,
  estimateFrameCount,
  estimateGifSize,
  planPaletteFilters,
  suggestShrink,
  createGifExportPlan,
} from '../src/modules/gif-export.mjs';

const VALID_INPUT = Object.freeze({
  start: 1.5,
  end: 4.0,
  width: 480,
  height: 270,
  fps: 12,
});

function assertGifError(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof GifExportError, `expected GifExportError, got ${err}`);
    assert.equal(err.code, code);
    return true;
  });
}

// ---------------------------------------------------------------------------
// validateGifExportInput
// ---------------------------------------------------------------------------

test('validateGifExportInput: valid input is normalized and frozen', () => {
  const out = validateGifExportInput(VALID_INPUT);
  assert.equal(out.start, 1.5);
  assert.equal(out.end, 4.0);
  assert.equal(out.duration, 2.5);
  assert.equal(out.width, 480);
  assert.equal(out.height, 270);
  assert.equal(out.fps, 12);
  assert.ok(Object.isFrozen(out));
});

test('validateGifExportInput: fractional fps is rounded to 3 decimals', () => {
  const out = validateGifExportInput({ ...VALID_INPUT, fps: 12.34567 });
  assert.equal(out.fps, 12.346);
});

test('validateGifExportInput: reversed segment throws SEGMENT_REVERSED', () => {
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, start: 5, end: 2 }),
    'SEGMENT_REVERSED',
  );
});

test('validateGifExportInput: empty segment throws SEGMENT_EMPTY', () => {
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, start: 2, end: 2 }),
    'SEGMENT_EMPTY',
  );
});

test('validateGifExportInput: negative / non-finite / string segment bounds', () => {
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, start: -0.5 }),
    'START_NEGATIVE',
  );
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, start: NaN }),
    'START_INVALID',
  );
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, end: Infinity }),
    'END_INVALID',
  );
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, start: '1' }),
    'START_INVALID',
  );
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, end: null }),
    'END_INVALID',
  );
});

test('validateGifExportInput: invalid input container', () => {
  for (const bad of [null, undefined, [], 'x', 42]) {
    assertGifError(() => validateGifExportInput(bad), 'INPUT_INVALID');
  }
});

test('validateGifExportInput: oversized resolution throws RESOLUTION_TOO_LARGE', () => {
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, width: 1280 }),
    'RESOLUTION_TOO_LARGE',
  );
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, height: 1080 }),
    'RESOLUTION_TOO_LARGE',
  );
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, width: 4000, height: 3000 }),
    'RESOLUTION_TOO_LARGE',
  );
});

test('validateGifExportInput: resolution validation errors', () => {
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, width: 480.5 }),
    'DIMENSION_NOT_INTEGER',
  );
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, height: '270' }),
    'DIMENSION_INVALID',
  );
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, width: 8 }),
    'DIMENSION_TOO_SMALL',
  );
  assertGifError(
    () => validateGifExportInput({ ...VALID_INPUT, height: 0 }),
    'DIMENSION_TOO_SMALL',
  );
});

test('validateGifExportInput: fps validation errors', () => {
  assertGifError(() => validateGifExportInput({ ...VALID_INPUT, fps: 0 }), 'FPS_TOO_LOW');
  assertGifError(() => validateGifExportInput({ ...VALID_INPUT, fps: -5 }), 'FPS_TOO_LOW');
  assertGifError(() => validateGifExportInput({ ...VALID_INPUT, fps: 60 }), 'FPS_TOO_HIGH');
  assertGifError(() => validateGifExportInput({ ...VALID_INPUT, fps: NaN }), 'FPS_INVALID');
  assertGifError(() => validateGifExportInput({ ...VALID_INPUT, fps: '12' }), 'FPS_INVALID');
});

test('validateGifExportInput: custom limits are honored', () => {
  const out = validateGifExportInput(
    { ...VALID_INPUT, width: 1920, height: 1080, fps: 30 },
    { maxWidth: 1920, maxHeight: 1080, maxFps: 30 },
  );
  assert.equal(out.width, 1920);
  assert.equal(out.height, 1080);
  assert.equal(out.fps, 30);
  assertGifError(
    () => validateGifExportInput(VALID_INPUT, { maxWidth: 320 }),
    'RESOLUTION_TOO_LARGE',
  );
  assertGifError(
    () => validateGifExportInput(VALID_INPUT, { maxFps: 10 }),
    'FPS_TOO_HIGH',
  );
});

// ---------------------------------------------------------------------------
// estimateFrameCount
// ---------------------------------------------------------------------------

test('estimateFrameCount: basic and edge cases', () => {
  assert.equal(estimateFrameCount(2.5, 10), 25);
  assert.equal(estimateFrameCount(3, 12), 36);
  assert.equal(estimateFrameCount(2, 12.5), 25);
  assert.equal(estimateFrameCount(0.01, 1), 1); // always at least 1 frame
  assert.equal(estimateFrameCount(1 / 60, 30), 1);
});

test('estimateFrameCount: invalid args throw', () => {
  assertGifError(() => estimateFrameCount(0, 10), 'DURATION_INVALID');
  assertGifError(() => estimateFrameCount(-1, 10), 'DURATION_INVALID');
  assertGifError(() => estimateFrameCount(NaN, 10), 'DURATION_INVALID');
  assertGifError(() => estimateFrameCount(2, 0), 'FPS_INVALID');
  assertGifError(() => estimateFrameCount(2, -1), 'FPS_INVALID');
  assertGifError(() => estimateFrameCount(2, Infinity), 'FPS_INVALID');
});

// ---------------------------------------------------------------------------
// estimateGifSize
// ---------------------------------------------------------------------------

test('estimateGifSize: returns coherent estimate', () => {
  const out = estimateGifSize({
    width: 480,
    height: 270,
    fps: 12,
    duration: 2.5,
  });
  assert.equal(out.frames, 30);
  assert.equal(out.pixelsPerFrame, 129600);
  assert.ok(out.estimatedBytes > 0);
  assert.ok(Number.isFinite(out.estimatedMB));
  assert.equal(out.estimatedBytes, Math.round(2048 + 30 * 129600 * 0.25));
  assert.equal(out.bytesPerFrame, Math.round(129600 * 0.25));
});

test('estimateGifSize: monotonic with resolution, duration and fps', () => {
  const base = { width: 320, height: 180, fps: 10, duration: 2 };
  const small = estimateGifSize(base);
  const wider = estimateGifSize({ ...base, width: 640 });
  const taller = estimateGifSize({ ...base, height: 360 });
  const longer = estimateGifSize({ ...base, duration: 4 });
  const faster = estimateGifSize({ ...base, fps: 20 });

  assert.ok(wider.estimatedBytes > small.estimatedBytes);
  assert.ok(taller.estimatedBytes > small.estimatedBytes);
  assert.ok(longer.estimatedBytes > small.estimatedBytes);
  assert.ok(faster.estimatedBytes > small.estimatedBytes);
});

test('estimateGifSize: explicit frames and options are respected', () => {
  const withFrames = estimateGifSize({
    width: 100,
    height: 100,
    fps: 10,
    duration: 1,
    frames: 5,
  });
  const withoutFrames = estimateGifSize({
    width: 100,
    height: 100,
    fps: 10,
    duration: 1,
  });
  assert.equal(withFrames.frames, 5);
  assert.ok(withFrames.estimatedBytes < withoutFrames.estimatedBytes);

  const complex = estimateGifSize(
    { width: 100, height: 100, fps: 10, duration: 1 },
    { complexity: 2 },
  );
  assert.ok(complex.estimatedBytes > withoutFrames.estimatedBytes);
});

test('estimateGifSize: invalid input throws', () => {
  assertGifError(() => estimateGifSize(null), 'INPUT_INVALID');
  assertGifError(
    () => estimateGifSize({ width: 0, height: 100, fps: 10, duration: 1 }),
    'DIMENSION_INVALID',
  );
  assertGifError(
    () => estimateGifSize({ width: 100.5, height: 100, fps: 10, duration: 1 }),
    'DIMENSION_INVALID',
  );
  assertGifError(
    () => estimateGifSize({ width: 100, height: 100, fps: 0, duration: 1 }),
    'FPS_INVALID',
  );
  assertGifError(
    () => estimateGifSize({ width: 100, height: 100, fps: 10, duration: 0 }),
    'DURATION_INVALID',
  );
  assertGifError(
    () => estimateGifSize({ width: 100, height: 100, fps: 10, duration: 1, frames: -1 }),
    'FRAMES_INVALID',
  );
  assertGifError(
    () =>
      estimateGifSize(
        { width: 100, height: 100, fps: 10, duration: 1 },
        { bytesPerPixelPerFrame: 0 },
      ),
    'ESTIMATE_OPTION_INVALID',
  );
});

// ---------------------------------------------------------------------------
// planPaletteFilters
// ---------------------------------------------------------------------------

test('planPaletteFilters: builds a two-pass palettegen/paletteuse plan', () => {
  const plan = planPaletteFilters(VALID_INPUT, {
    inputPath: '/tmp/in.mp4',
    palettePath: '/tmp/palette.png',
    outputPath: '/tmp/out.gif',
  });

  assert.equal(plan.input.path, '/tmp/in.mp4');
  assert.equal(plan.input.start, 1.5);
  assert.equal(plan.input.end, 4.0);
  assert.equal(plan.input.duration, 2.5);
  assert.equal(plan.output.path, '/tmp/out.gif');
  assert.equal(plan.output.frames, 30);
  assert.equal(plan.output.loop, 0);

  assert.match(plan.pass1.filter, /fps=12/);
  assert.match(plan.pass1.filter, /scale=480:270:flags=lanczos/);
  assert.match(plan.pass1.filter, /palettegen=max_colors=256:stats_mode=diff/);
  assert.doesNotMatch(plan.pass1.filter, /paletteuse/);
  assert.equal(plan.pass1.output, '/tmp/palette.png');

  assert.match(plan.pass2.filter, /^\[0:v\]fps=12,scale=480:270:flags=lanczos\[x\];/);
  assert.match(plan.pass2.filter, /\[x\]\[1:v\]paletteuse=dither=sierra2_4a:diff_mode=rectangle/);
  assert.doesNotMatch(plan.pass2.filter, /palettegen/);
  assert.equal(plan.pass2.output, '/tmp/out.gif');

  // pass 1 argv
  const a1 = plan.pass1.args;
  assert.equal(a1[a1.indexOf('-ss') + 1], '1.5');
  assert.equal(a1[a1.indexOf('-t') + 1], '2.5');
  assert.equal(a1[a1.indexOf('-i') + 1], '/tmp/in.mp4');
  assert.equal(a1[a1.indexOf('-vf') + 1], plan.pass1.filter);
  assert.equal(a1.at(-1), '/tmp/palette.png');

  // pass 2 argv uses both inputs and the palette
  const a2 = plan.pass2.args;
  assert.equal(a2[a2.indexOf('-ss') + 1], '1.5');
  assert.equal(a2[a2.indexOf('-t') + 1], '2.5');
  const inputIndexes = a2.reduce((acc, v, i) => (v === '-i' ? [...acc, i] : acc), []);
  assert.equal(inputIndexes.length, 2);
  assert.equal(a2[inputIndexes[0] + 1], '/tmp/in.mp4');
  assert.equal(a2[inputIndexes[1] + 1], '/tmp/palette.png');
  assert.equal(a2[a2.indexOf('-filter_complex') + 1], plan.pass2.filter);
  assert.equal(a2[a2.indexOf('-loop') + 1], '0');
  assert.equal(a2.at(-1), '/tmp/out.gif');
  assert.ok(a2.includes('-an'));
});

test('planPaletteFilters: custom options are applied', () => {
  const plan = planPaletteFilters(VALID_INPUT, {
    maxColors: 128,
    dither: 'bayer',
    statsMode: 'full',
    loop: 3,
  });
  assert.match(plan.pass1.filter, /palettegen=max_colors=128:stats_mode=full/);
  assert.match(plan.pass2.filter, /paletteuse=dither=bayer:diff_mode=rectangle/);
  assert.equal(plan.output.loop, 3);
  assert.equal(plan.pass1.args.at(-1), 'palette.png');
  assert.equal(plan.pass2.args.at(-1), 'output.gif');
});

test('planPaletteFilters: invalid options throw', () => {
  assertGifError(() => planPaletteFilters(VALID_INPUT, { inputPath: '' }), 'PATH_INVALID');
  assertGifError(() => planPaletteFilters(VALID_INPUT, { outputPath: '  ' }), 'PATH_INVALID');
  assertGifError(() => planPaletteFilters(VALID_INPUT, { maxColors: 1 }), 'MAX_COLORS_INVALID');
  assertGifError(() => planPaletteFilters(VALID_INPUT, { maxColors: 257 }), 'MAX_COLORS_INVALID');
  assertGifError(
    () => planPaletteFilters(VALID_INPUT, { maxColors: 100.5 }),
    'MAX_COLORS_INVALID',
  );
  assertGifError(() => planPaletteFilters(VALID_INPUT, { dither: 'nope' }), 'DITHER_INVALID');
  assertGifError(() => planPaletteFilters(VALID_INPUT, { statsMode: 'nope' }), 'STATS_MODE_INVALID');
  assertGifError(() => planPaletteFilters(VALID_INPUT, { loop: -2 }), 'LOOP_INVALID');
  assertGifError(() => planPaletteFilters(VALID_INPUT, { loop: 1.5 }), 'LOOP_INVALID');
  assertGifError(() => planPaletteFilters(VALID_INPUT, null), 'OPTIONS_INVALID');
  assertGifError(
    () => planPaletteFilters({ ...VALID_INPUT, start: 5, end: 2 }),
    'SEGMENT_REVERSED',
  );
});

// ---------------------------------------------------------------------------
// suggestShrink
// ---------------------------------------------------------------------------

test('suggestShrink: within limits reports no changes', () => {
  const estimate = {
    ...VALID_INPUT,
    duration: VALID_INPUT.end - VALID_INPUT.start,
    frames: estimateFrameCount(2.5, 12),
  };
  const result = suggestShrink(estimate);

  assert.equal(result.needed, false);
  assert.equal(result.feasible, true);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.changes, []);
  assert.equal(result.proposal.width, VALID_INPUT.width);
  assert.equal(result.proposal.height, VALID_INPUT.height);
  assert.equal(result.proposal.fps, VALID_INPUT.fps);
  assert.equal(result.proposal.duration, 2.5);
  assert.equal(result.proposal.start, VALID_INPUT.start);
  assert.equal(result.proposal.end, VALID_INPUT.end);
  assert.equal(result.proposal.frames, 30);
  assert.ok(result.proposal.estimatedBytes > 0);
});

test('suggestShrink: accepts duration instead of start/end and computes missing fields', () => {
  const result = suggestShrink({ width: 320, height: 180, fps: 10, duration: 2 });
  assert.equal(result.needed, false);
  assert.equal(result.feasible, true);
  assert.equal(result.proposal.start, 0);
  assert.equal(result.proposal.end, 2);
  assert.equal(result.proposal.frames, 20);
  assert.ok(result.proposal.estimatedBytes > 0);
});

test('suggestShrink: size overage shrinks dimensions and stays feasible', () => {
  const estimate = {
    start: 0,
    end: 10,
    duration: 10,
    width: 960,
    height: 540,
    fps: 24,
    frames: 240,
    estimatedBytes: 80 * 1024 * 1024,
  };
  const snapshot = structuredClone(estimate);
  const result = suggestShrink(estimate);

  assert.equal(result.needed, true);
  assert.equal(result.feasible, true);
  assert.ok(result.violations.includes('bytes'));
  assert.ok(result.proposal.estimatedBytes <= DEFAULT_LIMITS.maxBytes);
  assert.ok(result.proposal.width <= estimate.width);
  assert.ok(result.proposal.height <= estimate.height);
  assert.equal(result.proposal.width % 2, 0);
  assert.equal(result.proposal.height % 2, 0);
  assert.ok(result.proposal.width >= DEFAULT_LIMITS.minWidth);
  assert.ok(result.proposal.height >= DEFAULT_LIMITS.minHeight);
  assert.ok(result.changes.length > 0);
  // original object was not mutated
  assert.deepEqual(estimate, snapshot);
});

test('suggestShrink: frame overage lowers fps to fit maxFrames', () => {
  const estimate = {
    start: 0,
    duration: 30,
    width: 320,
    height: 180,
    fps: 50,
    frames: 1500,
  };
  const result = suggestShrink(estimate);

  assert.equal(result.needed, true);
  assert.equal(result.feasible, true);
  assert.ok(result.violations.includes('frames'));
  assert.ok(result.proposal.frames <= DEFAULT_LIMITS.maxFrames);
  assert.ok(result.proposal.fps < estimate.fps);
  assert.equal(result.proposal.duration, 30);
});

test('suggestShrink: duration overage trims selection to maxDurationSec', () => {
  const estimate = {
    start: 5,
    end: 65,
    duration: 60,
    width: 320,
    height: 180,
    fps: 10,
  };
  const result = suggestShrink(estimate);

  assert.equal(result.needed, true);
  assert.equal(result.feasible, true);
  assert.ok(result.violations.includes('duration'));
  assert.equal(result.proposal.start, 5);
  assert.equal(result.proposal.duration, DEFAULT_LIMITS.maxDurationSec);
  assert.equal(result.proposal.end, 5 + DEFAULT_LIMITS.maxDurationSec);
  assert.ok(result.proposal.frames <= DEFAULT_LIMITS.maxFrames);
});

test('suggestShrink: resolution overage scales down preserving aspect ratio', () => {
  const estimate = {
    duration: 2,
    width: 4000,
    height: 3000,
    fps: 10,
  };
  const result = suggestShrink(estimate);

  assert.equal(result.needed, true);
  assert.ok(result.violations.includes('resolution'));
  assert.ok(result.proposal.width <= DEFAULT_LIMITS.maxWidth);
  assert.ok(result.proposal.height <= DEFAULT_LIMITS.maxHeight);
  assert.equal(result.proposal.width % 2, 0);
  assert.equal(result.proposal.height % 2, 0);
  const origRatio = estimate.width / estimate.height;
  const newRatio = result.proposal.width / result.proposal.height;
  assert.ok(Math.abs(origRatio - newRatio) < 0.05, `aspect changed: ${origRatio} -> ${newRatio}`);
  assert.equal(result.feasible, true);
});

test('suggestShrink: combined extreme overage yields a feasible proposal', () => {
  const estimate = {
    start: 10,
    end: 100,
    duration: 90,
    width: 1920,
    height: 1080,
    fps: 60,
    frames: 5400,
    estimatedBytes: 200 * 1024 * 1024,
  };
  const result = suggestShrink(estimate);

  assert.equal(result.needed, true);
  assert.equal(result.feasible, true);
  for (const v of ['duration', 'resolution', 'frames', 'fps', 'bytes']) {
    assert.ok(result.violations.includes(v), `expected violation ${v}`);
  }
  assert.ok(result.proposal.duration <= DEFAULT_LIMITS.maxDurationSec);
  assert.ok(result.proposal.width <= DEFAULT_LIMITS.maxWidth);
  assert.ok(result.proposal.height <= DEFAULT_LIMITS.maxHeight);
  assert.ok(result.proposal.fps <= DEFAULT_LIMITS.maxFps);
  assert.ok(result.proposal.frames <= DEFAULT_LIMITS.maxFrames);
  assert.ok(result.proposal.estimatedBytes <= DEFAULT_LIMITS.maxBytes);
  assert.equal(result.proposal.start, 10);
});

test('suggestShrink: custom limits are honored', () => {
  const limits = {
    maxDurationSec: 5,
    maxFrames: 50,
    maxWidth: 320,
    maxHeight: 240,
    minWidth: 32,
    minHeight: 32,
    minFps: 2,
    maxFps: 10,
    maxBytes: 200 * 1024,
  };
  const result = suggestShrink(
    { duration: 10, width: 640, height: 480, fps: 20 },
    limits,
  );

  assert.equal(result.needed, true);
  assert.equal(result.feasible, true);
  assert.ok(result.proposal.duration <= limits.maxDurationSec);
  assert.ok(result.proposal.width <= limits.maxWidth);
  assert.ok(result.proposal.height <= limits.maxHeight);
  assert.ok(result.proposal.width >= limits.minWidth);
  assert.ok(result.proposal.height >= limits.minHeight);
  assert.ok(result.proposal.fps <= limits.maxFps);
  assert.ok(result.proposal.frames <= limits.maxFrames);
  assert.ok(result.proposal.estimatedBytes <= limits.maxBytes);
});

test('suggestShrink: proposal can be fed back into validation/planning', () => {
  const result = suggestShrink({
    duration: 90,
    width: 1920,
    height: 1080,
    fps: 60,
    estimatedBytes: 200 * 1024 * 1024,
  });
  assert.equal(result.feasible, true);

  const plan = createGifExportPlan({
    start: result.proposal.start,
    end: result.proposal.end,
    width: result.proposal.width,
    height: result.proposal.height,
    fps: result.proposal.fps,
  });
  assert.equal(plan.withinLimits, true);
  assert.ok(plan.estimate.estimatedBytes <= DEFAULT_LIMITS.maxBytes);
});

test('suggestShrink: invalid estimate throws', () => {
  assertGifError(() => suggestShrink(null), 'ESTIMATE_INVALID');
  assertGifError(() => suggestShrink({}), 'DURATION_INVALID');
  assertGifError(
    () => suggestShrink({ duration: 1, width: 100, height: 100, fps: 0 }),
    'FPS_INVALID',
  );
  assertGifError(
    () => suggestShrink({ duration: 1, width: 100.5, height: 100, fps: 10 }),
    'DIMENSION_INVALID',
  );
  assertGifError(
    () => suggestShrink({ duration: 1, width: 100, height: 100, fps: 10 }, 'bad'),
    'LIMITS_INVALID',
  );
});

// ---------------------------------------------------------------------------
// createGifExportPlan
// ---------------------------------------------------------------------------

test('createGifExportPlan: small input is within limits and complete', () => {
  const plan = createGifExportPlan(VALID_INPUT, {
    ffmpeg: { inputPath: 'clip.mp4', outputPath: 'clip.gif' },
  });

  assert.equal(plan.withinLimits, true);
  assert.equal(plan.frames, 30);
  assert.equal(plan.estimate.frames, 30);
  assert.equal(plan.estimate.estimatedBytes, plan.shrink.original.estimatedBytes);
  assert.equal(plan.shrink.needed, false);
  assert.match(plan.palette.pass1.filter, /palettegen/);
  assert.match(plan.palette.pass2.filter, /paletteuse/);
  assert.equal(plan.palette.input.path, 'clip.mp4');
  assert.equal(plan.palette.output.path, 'clip.gif');
});

test('createGifExportPlan: budget overage is flagged with a shrink proposal', () => {
  const plan = createGifExportPlan({
    start: 0,
    end: 30,
    width: 960,
    height: 540,
    fps: 50,
  });

  assert.equal(plan.frames, 1500);
  assert.equal(plan.withinLimits, false);
  assert.equal(plan.shrink.needed, true);
  assert.equal(plan.shrink.feasible, true);
  assert.ok(plan.shrink.proposal.frames <= DEFAULT_LIMITS.maxFrames);
  assert.ok(plan.shrink.proposal.estimatedBytes <= DEFAULT_LIMITS.maxBytes);
});

test('createGifExportPlan: oversized resolution throws', () => {
  assertGifError(
    () => createGifExportPlan({ ...VALID_INPUT, width: 1920, height: 1080 }),
    'RESOLUTION_TOO_LARGE',
  );
});

test('createGifExportPlan: invalid options throw', () => {
  assertGifError(() => createGifExportPlan(VALID_INPUT, null), 'OPTIONS_INVALID');
  assertGifError(
    () => createGifExportPlan(VALID_INPUT, { limits: { maxFps: 5 } }),
    'FPS_TOO_HIGH',
  );
  assertGifError(
    () => createGifExportPlan(VALID_INPUT, { ffmpeg: { dither: 'bad' } }),
    'DITHER_INVALID',
  );
});
