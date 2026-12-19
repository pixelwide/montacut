import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STICKER_LIMITS,
  ISSUE_CODES,
  normalizeRotation,
  resolveSafeArea,
  rotatedBounds,
  clampToSafeArea,
  validateTiming,
  validateStickerSpec,
  buildStickerPlan,
  msToFrameIndex,
  frameToMs,
  mapToRenderOverlays,
  activeOverlaysAt,
} from '../src/modules/sticker-plan.mjs';

function approx(actual, expected, epsilon = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

function baseSticker(overrides = {}) {
  return {
    id: 'sticker-1',
    assetId: 'asset-1',
    x: 500,
    y: 400,
    width: 200,
    height: 100,
    rotation: 0,
    opacity: 1,
    startMs: 0,
    endMs: 1000,
    zIndex: 0,
    ...overrides,
  };
}

const CANVAS = { width: 1080, height: 1920 };

// ---------------------------------------------------------------------------
// normalizeRotation / rotatedBounds
// ---------------------------------------------------------------------------

test('normalizeRotation: wraps into (-180, 180]', () => {
  assert.equal(normalizeRotation(0), 0);
  assert.equal(normalizeRotation(45), 45);
  assert.equal(normalizeRotation(180), 180);
  assert.equal(normalizeRotation(-180), 180);
  assert.equal(normalizeRotation(181), -179);
  assert.equal(normalizeRotation(270), -90);
  assert.equal(normalizeRotation(-270), 90);
  assert.equal(normalizeRotation(540), 180);
  assert.equal(normalizeRotation(-450), -90);
  assert.equal(normalizeRotation(360), 0);
  assert.equal(normalizeRotation(-0), 0);
  assert.throws(() => normalizeRotation(NaN), RangeError);
  assert.throws(() => normalizeRotation(Infinity), RangeError);
  assert.throws(() => normalizeRotation('90'), RangeError);
});

test('rotatedBounds: 0/90/180 degrees and symmetric 45 degrees', () => {
  const zero = rotatedBounds({ x: 200, y: 100, width: 100, height: 50 }, 0);
  assert.deepEqual(zero, { x: 150, y: 75, width: 100, height: 50 });

  const ninety = rotatedBounds({ x: 200, y: 100, width: 100, height: 50 }, 90);
  assert.deepEqual(ninety, { x: 175, y: 50, width: 50, height: 100 });

  const negNinety = rotatedBounds({ x: 200, y: 100, width: 100, height: 50 }, -90);
  assert.deepEqual(negNinety, ninety);

  const oneEighty = rotatedBounds({ x: 200, y: 100, width: 100, height: 50 }, 180);
  assert.deepEqual(oneEighty, zero);

  const fortyFive = rotatedBounds({ x: 200, y: 100, width: 100, height: 50 }, 45);
  approx(fortyFive.width, (100 + 50) * Math.SQRT1_2);
  approx(fortyFive.height, (100 + 50) * Math.SQRT1_2);
  approx(fortyFive.x + fortyFive.width / 2, 200);
  approx(fortyFive.y + fortyFive.height / 2, 100);

  const negFortyFive = rotatedBounds({ x: 200, y: 100, width: 100, height: 50 }, -45);
  approx(negFortyFive.width, fortyFive.width);
  approx(negFortyFive.height, fortyFive.height);
});

test('rotatedBounds: rejects malformed rect', () => {
  assert.throws(() => rotatedBounds(null), TypeError);
  assert.throws(() => rotatedBounds({ x: 0, y: 0, width: 0, height: 10 }), RangeError);
  assert.throws(() => rotatedBounds({ x: NaN, y: 0, width: 10, height: 10 }), TypeError);
});

// ---------------------------------------------------------------------------
// resolveSafeArea
// ---------------------------------------------------------------------------

test('resolveSafeArea: default full canvas and custom safe area', () => {
  assert.deepEqual(resolveSafeArea(CANVAS), { x: 0, y: 0, width: 1080, height: 1920 });
  assert.deepEqual(
    resolveSafeArea(CANVAS, { x: 60, y: 120, width: 960, height: 1600 }),
    { x: 60, y: 120, width: 960, height: 1600 },
  );
});

test('resolveSafeArea: intersects with canvas and applies margin', () => {
  assert.deepEqual(
    resolveSafeArea(CANVAS, { x: -100, y: 1800, width: 500, height: 400 }),
    { x: 0, y: 1800, width: 400, height: 120 },
  );
  assert.deepEqual(
    resolveSafeArea(CANVAS, { x: 100, y: 100, width: 800, height: 600 }, 50),
    { x: 150, y: 150, width: 700, height: 500 },
  );
});

test('resolveSafeArea: rejects empty or invalid areas', () => {
  assert.throws(() => resolveSafeArea({ width: 0, height: 100 }), RangeError);
  assert.throws(() => resolveSafeArea(CANVAS, { x: 2000, y: 0, width: 100, height: 100 }), RangeError);
  assert.throws(() => resolveSafeArea(CANVAS, null, -1), RangeError);
  assert.throws(() => resolveSafeArea(CANVAS, null, 540), RangeError);
  assert.throws(() => resolveSafeArea(CANVAS, { x: 0, y: 0, width: -1, height: 10 }), RangeError);
});

// ---------------------------------------------------------------------------
// clampToSafeArea
// ---------------------------------------------------------------------------

test('clampToSafeArea: leaves inside stickers untouched', () => {
  const safeArea = { x: 100, y: 100, width: 800, height: 600 };
  const result = clampToSafeArea(
    { x: 500, y: 400, width: 200, height: 100, rotation: 0 },
    safeArea,
  );
  assert.equal(result.clamped, false);
  assert.equal(result.overflow, false);
  assert.equal(result.x, 500);
  assert.equal(result.y, 400);
  assert.equal(result.dx, 0);
  assert.equal(result.dy, 0);
  assert.deepEqual(result.bounds, { x: 400, y: 350, width: 200, height: 100 });
  assert.deepEqual(result.safeArea, safeArea);
});

test('clampToSafeArea: clamps left/top and right/bottom edges', () => {
  const safeArea = { x: 100, y: 100, width: 800, height: 600 };
  const topLeft = clampToSafeArea({ x: 50, y: 50, width: 200, height: 100 }, safeArea);
  assert.equal(topLeft.clamped, true);
  assert.equal(topLeft.x, 200);
  assert.equal(topLeft.y, 150);
  assert.equal(topLeft.dx, 150);
  assert.equal(topLeft.dy, 100);
  assert.equal(topLeft.overflow, false);
  assert.deepEqual(topLeft.bounds, { x: 100, y: 100, width: 200, height: 100 });

  const bottomRight = clampToSafeArea({ x: 5000, y: 5000, width: 200, height: 100 }, safeArea);
  assert.equal(bottomRight.clamped, true);
  assert.equal(bottomRight.x, 800);
  assert.equal(bottomRight.y, 650);
  assert.deepEqual(bottomRight.bounds, { x: 700, y: 600, width: 200, height: 100 });
});

test('clampToSafeArea: accounts for rotated bounding box', () => {
  const safeArea = { x: 100, y: 100, width: 800, height: 600 };
  const result = clampToSafeArea(
    { x: 50, y: 50, width: 200, height: 100, rotation: 90 },
    safeArea,
  );
  assert.equal(result.x, 150);
  assert.equal(result.y, 200);
  assert.equal(result.clamped, true);
  assert.deepEqual(result.bounds, { x: 100, y: 100, width: 100, height: 200 });

  const diag = clampToSafeArea(
    { x: 0, y: 0, width: 200, height: 100, rotation: 45 },
    safeArea,
  );
  const half = ((200 + 100) * Math.SQRT1_2) / 2;
  approx(diag.x, 100 + half);
  approx(diag.y, 100 + half);
  assert.ok(diag.bounds.x >= 100 - 1e-6);
  assert.ok(diag.bounds.y >= 100 - 1e-6);
});

test('clampToSafeArea: oversized sticker is centered with overflow flags', () => {
  const safeArea = { x: 100, y: 100, width: 800, height: 600 };
  const result = clampToSafeArea({ x: 0, y: 0, width: 1000, height: 800 }, safeArea);
  assert.equal(result.x, 500);
  assert.equal(result.y, 400);
  assert.equal(result.clamped, true);
  assert.equal(result.overflow, true);
  assert.equal(result.overflowX, true);
  assert.equal(result.overflowY, true);
});

test('clampToSafeArea: margin shrinks effective area and validates inputs', () => {
  const safeArea = { x: 100, y: 100, width: 800, height: 600 };
  const result = clampToSafeArea(
    { x: 0, y: 0, width: 200, height: 100 },
    safeArea,
    { margin: 50 },
  );
  assert.equal(result.x, 250);
  assert.equal(result.y, 200);
  assert.deepEqual(result.safeArea, { x: 150, y: 150, width: 700, height: 500 });

  assert.throws(() => clampToSafeArea(null, safeArea), TypeError);
  assert.throws(() => clampToSafeArea({ x: 0, y: 0, width: 100, height: 100 }, safeArea, { margin: -1 }), RangeError);
  assert.throws(() => clampToSafeArea({ x: 0, y: 0, width: 100, height: 100 }, safeArea, { margin: 400 }), RangeError);
});

// ---------------------------------------------------------------------------
// validateTiming
// ---------------------------------------------------------------------------

test('validateTiming: valid aligned range and defaults', () => {
  const aligned = validateTiming({ startMs: 0, endMs: 1000 }, { durationMs: 5000, fps: 30 });
  assert.equal(aligned.ok, true);
  assert.deepEqual(aligned.timing, { startMs: 0, endMs: 1000, durationMs: 1000 });
  assert.deepEqual(aligned.errors, []);
  assert.deepEqual(aligned.warnings, []);

  const defaults = validateTiming({}, { durationMs: 2000 });
  assert.equal(defaults.ok, true);
  assert.deepEqual(defaults.timing, { startMs: 0, endMs: 2000, durationMs: 2000 });

  const withStart = validateTiming({ startMs: 250 }, { durationMs: 2000 });
  assert.equal(withStart.ok, true);
  assert.equal(withStart.timing.endMs, 2000);
});

test('validateTiming: rejects invalid, reversed, short and out-of-range ranges', () => {
  assert.equal(validateTiming(null).errors[0].code, ISSUE_CODES.INVALID_INPUT);
  assert.equal(
    validateTiming({ startMs: -1, endMs: 100 }).errors[0].code,
    ISSUE_CODES.INVALID_START,
  );
  assert.equal(
    validateTiming({ startMs: 0, endMs: '100' }).errors[0].code,
    ISSUE_CODES.INVALID_END,
  );
  assert.equal(
    validateTiming({ startMs: 500, endMs: 500 }).errors[0].code,
    ISSUE_CODES.TIMING_ORDER,
  );
  assert.equal(
    validateTiming({ startMs: 500, endMs: 400 }).errors[0].code,
    ISSUE_CODES.TIMING_ORDER,
  );
  assert.equal(
    validateTiming({ startMs: 0, endMs: 100 }, { minDurationMs: 500 }).errors[0].code,
    ISSUE_CODES.TIMING_TOO_SHORT,
  );
  assert.equal(
    validateTiming({ startMs: 0, endMs: 6000 }, { durationMs: 5000 }).errors[0].code,
    ISSUE_CODES.TIMING_OUT_OF_RANGE,
  );
  assert.equal(
    validateTiming({ startMs: 5000, endMs: 5100 }, { durationMs: 5000 }).errors[0].code,
    ISSUE_CODES.TIMING_OUT_OF_RANGE,
  );
  assert.equal(
    validateTiming({}).errors[0].code,
    ISSUE_CODES.INVALID_END,
  );
});

test('validateTiming: warns on non-frame-aligned timings', () => {
  const misaligned = validateTiming({ startMs: 110, endMs: 1000 }, { durationMs: 5000, fps: 30 });
  assert.equal(misaligned.ok, true);
  assert.equal(misaligned.warnings.length, 1);
  assert.equal(misaligned.warnings[0].code, ISSUE_CODES.TIMING_FRAME_MISALIGNED);

  const aligned = validateTiming({ startMs: 100, endMs: 1000 }, { durationMs: 5000, fps: 30 });
  assert.equal(aligned.warnings.length, 0);
});

test('validateTiming: rejects invalid context', () => {
  assert.throws(() => validateTiming({ endMs: 100 }, { durationMs: 0 }), RangeError);
  assert.throws(() => validateTiming({ endMs: 100 }, { fps: -30 }), RangeError);
  assert.throws(() => validateTiming({ endMs: 100 }, { minDurationMs: -1 }), RangeError);
  assert.throws(() => validateTiming({ endMs: 100 }, []), TypeError);
});

// ---------------------------------------------------------------------------
// validateStickerSpec
// ---------------------------------------------------------------------------

test('validateStickerSpec: normalizes valid spec with defaults', () => {
  const minimal = {
    id: '  hello  ',
    assetId: '  asset-9  ',
    x: 10,
    y: 20,
    width: 100,
    height: 50,
    startMs: 0,
    endMs: 500,
  };
  const report = validateStickerSpec(minimal, { durationMs: 2000 });
  assert.equal(report.ok, true);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.spec, {
    id: 'hello',
    assetId: 'asset-9',
    x: 10,
    y: 20,
    width: 100,
    height: 50,
    rotation: 0,
    opacity: 1,
    startMs: 0,
    endMs: 500,
    durationMs: 500,
    zIndex: 0,
    flipX: false,
    flipY: false,
  });
});

test('validateStickerSpec: src alias, rotation normalization and full fields', () => {
  const report = validateStickerSpec(
    baseSticker({
      assetId: undefined,
      src: 'sticker-src.png',
      rotation: 270,
      opacity: 0.5,
      zIndex: -2,
      flipX: true,
      flipY: true,
    }),
    { durationMs: 5000, fps: 30 },
  );
  assert.equal(report.ok, true);
  assert.equal(report.spec.assetId, 'sticker-src.png');
  assert.equal(report.spec.rotation, -90);
  assert.equal(report.spec.opacity, 0.5);
  assert.equal(report.spec.zIndex, -2);
  assert.equal(report.spec.flipX, true);
  assert.equal(report.spec.flipY, true);
});

test('validateStickerSpec: reports field errors and returns null spec', () => {
  const cases = [
    [{ id: '' }, ISSUE_CODES.INVALID_ID],
    [{ assetId: '   ' }, ISSUE_CODES.INVALID_ASSET_ID],
    [{ x: NaN }, ISSUE_CODES.INVALID_X],
    [{ y: '400' }, ISSUE_CODES.INVALID_Y],
    [{ width: 0 }, ISSUE_CODES.INVALID_WIDTH],
    [{ width: 20000 }, ISSUE_CODES.INVALID_WIDTH],
    [{ height: -5 }, ISSUE_CODES.INVALID_HEIGHT],
    [{ rotation: Infinity }, ISSUE_CODES.INVALID_ROTATION],
    [{ opacity: 1.5 }, ISSUE_CODES.INVALID_OPACITY],
    [{ opacity: -0.1 }, ISSUE_CODES.INVALID_OPACITY],
    [{ zIndex: 1.5 }, ISSUE_CODES.INVALID_Z_INDEX],
    [{ flipX: 'yes' }, ISSUE_CODES.INVALID_FLIP_X],
    [{ flipY: 1 }, ISSUE_CODES.INVALID_FLIP_Y],
    [{ startMs: -10 }, ISSUE_CODES.INVALID_START],
    [{ endMs: 500, startMs: 500 }, ISSUE_CODES.TIMING_ORDER],
    [{ endMs: 6000 }, ISSUE_CODES.TIMING_OUT_OF_RANGE],
  ];
  for (const [overrides, expectedCode] of cases) {
    const report = validateStickerSpec(baseSticker(overrides), { durationMs: 5000 });
    assert.equal(report.ok, false, `expected failure for ${JSON.stringify(overrides)}`);
    assert.equal(report.spec, null);
    assert.ok(
      report.errors.some((issue) => issue.code === expectedCode),
      `expected ${expectedCode}, got ${report.errors.map((issue) => issue.code).join(',')}`,
    );
  }

  assert.equal(validateStickerSpec(null).errors[0].code, ISSUE_CODES.INVALID_INPUT);
  assert.equal(validateStickerSpec([]).errors[0].code, ISSUE_CODES.INVALID_INPUT);
});

test('validateStickerSpec: warnings for canvas/safe area and frame misalignment do not fail', () => {
  const report = validateStickerSpec(
    baseSticker({ x: 0, y: 0, startMs: 110, endMs: 1000 }),
    {
      durationMs: 5000,
      fps: 30,
      canvas: CANVAS,
      safeArea: { x: 100, y: 100, width: 500, height: 500 },
    },
  );
  assert.equal(report.ok, true);
  const codes = report.warnings.map((issue) => issue.code);
  assert.ok(codes.includes(ISSUE_CODES.STICKER_OUTSIDE_CANVAS));
  assert.ok(codes.includes(ISSUE_CODES.OUTSIDE_SAFE_AREA));
  assert.ok(codes.includes(ISSUE_CODES.TIMING_FRAME_MISALIGNED));
});

test('validateStickerSpec: does not mutate frozen input', () => {
  const input = Object.freeze(baseSticker({ rotation: 450 }));
  const snapshot = JSON.stringify(input);
  const report = validateStickerSpec(input, { durationMs: 5000 });
  assert.equal(report.ok, true);
  assert.equal(JSON.stringify(input), snapshot);
  assert.equal(report.spec.rotation, 90);
});

// ---------------------------------------------------------------------------
// buildStickerPlan
// ---------------------------------------------------------------------------

test('buildStickerPlan: clamps, sorts and reports warnings', () => {
  const input = {
    canvas: CANVAS,
    durationMs: 10000,
    fps: 30,
    safeArea: { x: 0, y: 0, width: 1080, height: 1700 },
    stickers: [
      baseSticker({ id: 'top-layer', assetId: 'a', x: -100, y: 100, zIndex: 5, endMs: 3000 }),
      baseSticker({ id: 'bottom-layer', assetId: 'b', x: 900, y: 1900, zIndex: 1, startMs: 1000, endMs: 4000 }),
    ],
  };
  const snapshot = JSON.stringify(input);
  const plan = buildStickerPlan(input);

  assert.equal(plan.ok, true);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.canvas, CANVAS);
  assert.equal(plan.durationMs, 10000);
  assert.equal(plan.fps, 30);
  assert.deepEqual(plan.safeArea, { x: 0, y: 0, width: 1080, height: 1700 });

  assert.deepEqual(plan.stickers.map((s) => s.id), ['bottom-layer', 'top-layer']);

  const bottom = plan.stickers[0];
  assert.equal(bottom.x, 900);
  assert.equal(bottom.y, 1650);
  assert.equal(bottom.clamped, true);
  assert.deepEqual(bottom.bounds, { x: 800, y: 1600, width: 200, height: 100 });

  const top = plan.stickers[1];
  assert.equal(top.x, 100);
  assert.equal(top.y, 100);
  assert.equal(top.clamped, true);
  assert.deepEqual(top.bounds, { x: 0, y: 50, width: 200, height: 100 });

  const codes = plan.warnings.map((issue) => issue.code);
  assert.ok(codes.includes(ISSUE_CODES.CLAMPED_TO_SAFE_AREA));
  assert.equal(plan.warnings.filter((w) => w.code === ISSUE_CODES.CLAMPED_TO_SAFE_AREA).length, 2);
  assert.equal(JSON.stringify(input), snapshot);
});

test('buildStickerPlan: stable ordering by zIndex, startMs, source index', () => {
  const plan = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 5000,
    stickers: [
      baseSticker({ id: 'c', zIndex: 2, startMs: 0, endMs: 2000 }),
      baseSticker({ id: 'b', zIndex: 1, startMs: 1000, endMs: 2000 }),
      baseSticker({ id: 'a', zIndex: 1, startMs: 1000, endMs: 2000 }),
      baseSticker({ id: 'd', zIndex: 1, startMs: 0, endMs: 2000 }),
    ],
  });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.stickers.map((s) => s.id), ['d', 'b', 'a', 'c']);
  assert.deepEqual(plan.stickers.map((s) => s.sourceIndex), [3, 1, 2, 0]);
});

test('buildStickerPlan: invalid stickers are skipped and reported', () => {
  const plan = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 5000,
    stickers: [
      baseSticker({ id: 'good' }),
      baseSticker({ id: 'bad-width', width: 0 }),
      { id: 'bad-shape' },
    ],
  });
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.stickers.map((s) => s.id), ['good']);
  const codes = plan.errors.map((issue) => issue.code);
  assert.ok(codes.includes(ISSUE_CODES.INVALID_WIDTH));
  assert.ok(plan.errors.some((issue) => issue.index === 2 && issue.code === ISSUE_CODES.INVALID_ASSET_ID));
});

test('buildStickerPlan: duplicate id is an error and keeps the first', () => {
  const plan = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 5000,
    stickers: [
      baseSticker({ id: 'dup', assetId: 'first' }),
      baseSticker({ id: 'dup', assetId: 'second' }),
    ],
  });
  assert.equal(plan.ok, false);
  assert.equal(plan.stickers.length, 1);
  assert.equal(plan.stickers[0].assetId, 'first');
  assert.equal(plan.errors[0].code, ISSUE_CODES.DUPLICATE_ID);
  assert.equal(plan.errors[0].index, 1);
});

test('buildStickerPlan: clampTiming clamps into project duration', () => {
  const raw = baseSticker({ startMs: 0, endMs: 12000 });
  const clamped = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 10000,
    clampTiming: true,
    stickers: [raw],
  });
  assert.equal(clamped.ok, true);
  assert.equal(clamped.stickers[0].startMs, 0);
  assert.equal(clamped.stickers[0].endMs, 10000);
  assert.ok(clamped.warnings.some((w) => w.code === ISSUE_CODES.TIMING_CLAMPED));
  assert.equal(raw.endMs, 12000);

  const early = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 10000,
    clampTiming: true,
    stickers: [baseSticker({ id: 'early', startMs: -500, endMs: 1000 })],
  });
  assert.equal(early.ok, true);
  assert.equal(early.stickers[0].startMs, 0);
  assert.equal(early.stickers[0].endMs, 1000);
  assert.ok(early.warnings.some((w) => w.code === ISSUE_CODES.TIMING_CLAMPED));

  const strict = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 10000,
    stickers: [raw],
  });
  assert.equal(strict.ok, false);
  const strictCodes = strict.errors.map((issue) => issue.code);
  assert.ok(strictCodes.includes(ISSUE_CODES.TIMING_OUT_OF_RANGE));
});

test('buildStickerPlan: clampToSafeArea false leaves position and warns', () => {
  const plan = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 5000,
    safeArea: { x: 100, y: 100, width: 800, height: 600 },
    clampToSafeArea: false,
    stickers: [baseSticker({ id: 'left-out', x: 0, y: 0 })],
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.stickers[0].x, 0);
  assert.equal(plan.stickers[0].y, 0);
  assert.equal(plan.stickers[0].clamped, false);
  assert.deepEqual(plan.stickers[0].bounds, { x: -100, y: -50, width: 200, height: 100 });
  const codes = plan.warnings.map((w) => w.code);
  assert.ok(codes.includes(ISSUE_CODES.OUTSIDE_SAFE_AREA));
  assert.ok(codes.includes(ISSUE_CODES.STICKER_OUTSIDE_CANVAS));
});

test('buildStickerPlan: oversized sticker warning and safeAreaMargin', () => {
  const plan = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 5000,
    safeArea: { x: 100, y: 100, width: 400, height: 300 },
    safeAreaMargin: 20,
    stickers: [baseSticker({ id: 'huge', width: 1000, height: 800 })],
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.stickers[0].overflow, true);
  assert.equal(plan.stickers[0].x, 300);
  assert.equal(plan.stickers[0].y, 250);
  assert.ok(plan.warnings.some((w) => w.code === ISSUE_CODES.STICKER_BIGGER_THAN_SAFE_AREA));
  assert.deepEqual(plan.safeArea, { x: 120, y: 120, width: 360, height: 260 });
});

test('buildStickerPlan: empty list, determinism and context errors', () => {
  const empty = buildStickerPlan({ canvas: CANVAS, durationMs: 1000, stickers: [] });
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.stickers, []);
  assert.deepEqual(empty.errors, []);
  assert.deepEqual(empty.warnings, []);
  assert.deepEqual(empty.safeArea, { x: 0, y: 0, width: 1080, height: 1920 });

  const input = {
    canvas: CANVAS,
    durationMs: 5000,
    fps: 30,
    stickers: [baseSticker({ id: 'one' }), baseSticker({ id: 'two', zIndex: 1, x: 900 })],
  };
  const a = buildStickerPlan(structuredClone(input));
  const b = buildStickerPlan(structuredClone(input));
  assert.equal(JSON.stringify(a), JSON.stringify(b));

  assert.throws(() => buildStickerPlan(null), TypeError);
  assert.throws(() => buildStickerPlan({ canvas: CANVAS, durationMs: 1000, stickers: 'nope' }), TypeError);
  assert.throws(() => buildStickerPlan({ canvas: { width: 0, height: 100 }, durationMs: 1000, stickers: [] }), RangeError);
  assert.throws(() => buildStickerPlan({ canvas: CANVAS, durationMs: 0, stickers: [] }), RangeError);
  assert.throws(() => buildStickerPlan({ canvas: CANVAS, durationMs: 1000, stickers: [], fps: 0 }), RangeError);
  assert.throws(() => buildStickerPlan({ canvas: CANVAS, durationMs: 1000, stickers: [], clampToSafeArea: 'yes' }), TypeError);
  assert.throws(() => buildStickerPlan({ canvas: CANVAS, durationMs: 1000, stickers: [], clampTiming: 1 }), TypeError);
  assert.throws(() => buildStickerPlan({ canvas: CANVAS, durationMs: 1000, stickers: [], safeAreaMargin: -5 }), RangeError);
});

// ---------------------------------------------------------------------------
// frame helpers
// ---------------------------------------------------------------------------

test('msToFrameIndex / frameToMs', () => {
  assert.equal(msToFrameIndex(0, 30), 0);
  assert.equal(msToFrameIndex(1000, 30), 30);
  assert.equal(msToFrameIndex(33.333, 30), 1);
  assert.equal(msToFrameIndex(1000, 24), 24);
  assert.equal(frameToMs(30, 30), 1000);
  assert.equal(frameToMs(24, 24), 1000);
  approx(frameToMs(1, 24), 41.666667);
  assert.throws(() => msToFrameIndex(-1, 30), RangeError);
  assert.throws(() => msToFrameIndex(1000, 0), RangeError);
  assert.throws(() => frameToMs(NaN, 30), TypeError);
  assert.throws(() => frameToMs(1, -1), RangeError);
});

// ---------------------------------------------------------------------------
// mapToRenderOverlays / activeOverlaysAt
// ---------------------------------------------------------------------------

test('mapToRenderOverlays: maps geometry, timing and transform fields', () => {
  const plan = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 10000,
    fps: 30,
    stickers: [
      baseSticker({
        id: 'badge',
        assetId: 'asset-badge',
        x: 540,
        y: 960,
        width: 200,
        height: 100,
        rotation: 0,
        opacity: 0.75,
        startMs: 1000,
        endMs: 2500,
        zIndex: 2,
        flipX: true,
      }),
      baseSticker({
        id: 'intro',
        assetId: 'asset-intro',
        x: 300,
        y: 300,
        startMs: 0,
        endMs: 1000,
        zIndex: 1,
      }),
    ],
  });
  assert.equal(plan.ok, true);

  const render = mapToRenderOverlays(plan);
  assert.deepEqual(render.canvas, CANVAS);
  assert.equal(render.fps, 30);
  assert.equal(render.overlays.length, 2);

  const intro = render.overlays[0];
  const badge = render.overlays[1];
  assert.equal(intro.id, 'intro');
  assert.equal(badge.id, 'badge');
  assert.equal(badge.assetId, 'asset-badge');
  assert.equal(badge.kind, 'sticker');
  assert.equal(badge.zIndex, 2);
  assert.equal(badge.startMs, 1000);
  assert.equal(badge.endMs, 2500);
  assert.equal(badge.durationMs, 1500);
  assert.equal(badge.startFrame, 30);
  assert.equal(badge.endFrame, 75);
  assert.deepEqual(badge.center, { x: 540, y: 960 });
  assert.deepEqual(badge.size, { width: 200, height: 100 });
  assert.deepEqual(badge.rect, { x: 440, y: 910, width: 200, height: 100 });
  assert.deepEqual(badge.rotatedBounds, { x: 440, y: 910, width: 200, height: 100 });
  assert.equal(badge.rotationDeg, 0);
  assert.equal(badge.opacity, 0.75);
  assert.equal(badge.flipX, true);
  assert.equal(badge.flipY, false);
  assert.deepEqual(badge.transform, {
    anchor: 'center',
    x: 540,
    y: 960,
    width: 200,
    height: 100,
    rotationDeg: 0,
    opacity: 0.75,
    flipX: true,
    flipY: false,
  });
  assert.equal(badge.normalized.centerX, 0.5);
  assert.equal(badge.normalized.centerY, 0.5);
  approx(badge.normalized.width, 200 / 1080);
  approx(badge.normalized.height, 100 / 1920);
});

test('mapToRenderOverlays: custom fps, rotated bounds and tiny durations', () => {
  const plan = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 10000,
    fps: 30,
    stickers: [
      baseSticker({
        id: 'rotated',
        x: 540,
        y: 960,
        width: 200,
        height: 100,
        rotation: 90,
        startMs: 1000,
        endMs: 2500,
      }),
    ],
  });
  const render24 = mapToRenderOverlays(plan, { fps: 24 });
  assert.equal(render24.fps, 24);
  assert.equal(render24.overlays[0].startFrame, 24);
  assert.equal(render24.overlays[0].endFrame, 60);
  assert.equal(render24.overlays[0].rotationDeg, 90);
  assert.deepEqual(render24.overlays[0].rect, { x: 440, y: 910, width: 200, height: 100 });
  assert.deepEqual(render24.overlays[0].rotatedBounds, { x: 490, y: 860, width: 100, height: 200 });

  const tiny = mapToRenderOverlays(
    {
      canvas: CANVAS,
      durationMs: 1000,
      stickers: [
        {
          id: 'tiny',
          assetId: 'asset-tiny',
          x: 100,
          y: 100,
          width: 50,
          height: 50,
          rotation: 0,
          opacity: 1,
          startMs: 0,
          endMs: 10,
          zIndex: 0,
        },
      ],
    },
    { fps: 1 },
  );
  assert.equal(tiny.overlays[0].startFrame, 0);
  assert.equal(tiny.overlays[0].endFrame, 1);
});

test('mapToRenderOverlays: atMs returns active overlays in z order', () => {
  const plan = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 10000,
    fps: 30,
    stickers: [
      baseSticker({ id: 'low', zIndex: 1, startMs: 0, endMs: 2000 }),
      baseSticker({ id: 'high', zIndex: 5, startMs: 1000, endMs: 3000 }),
      baseSticker({ id: 'later', zIndex: 0, startMs: 3000, endMs: 4000 }),
    ],
  });

  const at1000 = mapToRenderOverlays(plan, { atMs: 1000 });
  assert.equal(at1000.atMs, 1000);
  assert.deepEqual(at1000.activeOverlays.map((o) => o.id), ['low', 'high']);

  const at2000 = mapToRenderOverlays(plan, { atMs: 2000 });
  assert.deepEqual(at2000.activeOverlays.map((o) => o.id), ['high']);

  const at3000 = mapToRenderOverlays(plan, { atMs: 3000 });
  assert.deepEqual(at3000.activeOverlays.map((o) => o.id), ['later']);
});

test('activeOverlaysAt: half-open [startMs, endMs) boundaries', () => {
  const plan = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 5000,
    stickers: [baseSticker({ id: 'a', startMs: 1000, endMs: 2000 })],
  });
  const render = mapToRenderOverlays(plan);

  assert.deepEqual(activeOverlaysAt(render, 0), []);
  assert.deepEqual(activeOverlaysAt(render, 999.999), []);
  assert.deepEqual(activeOverlaysAt(render, 1000).map((o) => o.id), ['a']);
  assert.deepEqual(activeOverlaysAt(render, 1999.999).map((o) => o.id), ['a']);
  assert.deepEqual(activeOverlaysAt(render, 2000), []);
  assert.deepEqual(activeOverlaysAt(render.overlays, 1500).map((o) => o.id), ['a']);

  assert.throws(() => activeOverlaysAt(null, 0), TypeError);
  assert.throws(() => activeOverlaysAt(render, -1), RangeError);
});

test('mapToRenderOverlays: rejects malformed plan and options', () => {
  assert.throws(() => mapToRenderOverlays(null), TypeError);
  assert.throws(() => mapToRenderOverlays({ canvas: CANVAS, stickers: 'no' }), TypeError);
  assert.throws(
    () => mapToRenderOverlays({ canvas: CANVAS, stickers: [] }, { fps: 0 }),
    RangeError,
  );
  assert.throws(
    () => mapToRenderOverlays({ canvas: CANVAS, stickers: [] }, { atMs: -1 }),
    RangeError,
  );
  assert.throws(
    () => mapToRenderOverlays({ canvas: CANVAS, stickers: [{ id: 'x' }] }),
    TypeError,
  );
});

// ---------------------------------------------------------------------------
// end-to-end scenario
// ---------------------------------------------------------------------------

test('end-to-end: vertical short-form sticker plan with bottom UI safe area', () => {
  const plan = buildStickerPlan({
    canvas: CANVAS,
    durationMs: 8000,
    fps: 30,
    safeArea: { x: 40, y: 80, width: 1000, height: 1500 },
    safeAreaMargin: 20,
    stickers: [
      {
        id: 'cta',
        assetId: 'sticker-cta',
        x: 1000,
        y: 1700,
        width: 300,
        height: 160,
        rotation: 355,
        opacity: 0.9,
        startMs: 1000,
        endMs: 5000,
        zIndex: 3,
      },
      {
        id: 'sparkle',
        assetId: 'sticker-sparkle',
        x: 100,
        y: 100,
        width: 120,
        height: 120,
        rotation: 0,
        opacity: 0.6,
        startMs: 0,
        endMs: 2000,
        zIndex: 1,
      },
    ],
  });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.safeArea, { x: 60, y: 100, width: 960, height: 1460 });
  assert.deepEqual(plan.stickers.map((s) => s.id), ['sparkle', 'cta']);

  for (const sticker of plan.stickers) {
    const bounds = sticker.bounds;
    assert.ok(bounds.x >= plan.safeArea.x - 1e-6);
    assert.ok(bounds.y >= plan.safeArea.y - 1e-6);
    assert.ok(bounds.x + bounds.width <= plan.safeArea.x + plan.safeArea.width + 1e-6);
    assert.ok(bounds.y + bounds.height <= plan.safeArea.y + plan.safeArea.height + 1e-6);
  }

  const render = mapToRenderOverlays(plan, { atMs: 1500 });
  assert.deepEqual(render.activeOverlays.map((o) => o.id), ['sparkle', 'cta']);
  assert.equal(render.overlays[1].startFrame, 30);
  assert.equal(render.overlays[1].endFrame, 150);
  assert.equal(render.overlays[1].rotationDeg, -5);
});

test('STICKER_LIMITS is frozen and sane', () => {
  assert.ok(Object.isFrozen(STICKER_LIMITS));
  assert.equal(STICKER_LIMITS.minOpacity, 0);
  assert.equal(STICKER_LIMITS.maxOpacity, 1);
  assert.ok(STICKER_LIMITS.maxWidth > STICKER_LIMITS.minWidth);
});
