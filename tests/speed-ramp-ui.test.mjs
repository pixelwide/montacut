import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_SPEED,
  MAX_SPEED,
  SPEED_SNAP_PRESETS,
  PRESET_NAMES,
  AUDIO_DEFAULTS,
  createSpeedCurve,
  validateCurve,
  createPresetCurve,
  applyPreset,
  buildLayout,
  getTimelineDuration,
  getTimelineFrameCount,
  mapSourceToTimeline,
  mapTimelineToSource,
  mapTimelineToSourceFrame,
  mapSourceToTimelineFrame,
  speedToNormalizedY,
  normalizedYToSpeed,
  computeUiState,
  snapSpeedMultiplier,
  getSnapStops,
  dragSegmentSpeed,
  dragSegmentBoundary,
  dragHandle,
  buildAudioPlan,
} from '../src/modules/speed-ramp-ui.mjs';

const approx = (actual, expected, eps = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} ≈ ${expected}`);
};

const hasCode = (errors, code) => errors.some((e) => e.code === code);

const makeCurve = (sourceDuration, segments, options) => {
  const result = createSpeedCurve({ sourceDuration, segments }, options);
  assert.equal(result.ok, true, `curve should be valid: ${JSON.stringify(result.errors)}`);
  return result.curve;
};

/* ------------------------------------------------------------------ */
/* Curve model: validation, alignment, freeze, presets                 */
/* ------------------------------------------------------------------ */

test('curve: valid contiguous curve normalizes defaults', () => {
  const result = createSpeedCurve({
    sourceDuration: 100,
    segments: [
      { start: 0, end: 40, speed: 1 },
      { start: 40, end: 100, speed: 2, direction: 'reverse' },
    ],
  });
  assert.equal(result.ok, true);
  assert.equal(result.curve.segments[0].id, 'seg-0');
  assert.equal(result.curve.segments[0].direction, 'forward');
  assert.equal(result.curve.segments[0].kind, 'speed');
  assert.equal(result.curve.segments[1].id, 'seg-1');
  assert.equal(result.curve.segments[1].direction, 'reverse');
});

test('curve: freeze shorthand normalizes kind, speed and duration', () => {
  const curve = makeCurve(100, [
    { start: 0, end: 60, speed: 1 },
    { start: 60, end: 80, freeze: true },
    { start: 80, end: 100, speed: 1 },
  ]);
  const freeze = curve.segments[1];
  assert.equal(freeze.kind, 'freeze');
  assert.equal(freeze.speed, 0);
  assert.equal(freeze.duration, 20);
});

test('curve: rejects empty segments and bad sourceDuration', () => {
  const empty = createSpeedCurve({ sourceDuration: 10, segments: [] });
  assert.equal(empty.ok, false);
  assert.equal(hasCode(empty.errors, 'SEGMENTS_REQUIRED'), true);

  for (const bad of [0, -5, 1.5, '10', NaN]) {
    const r = createSpeedCurve({ sourceDuration: bad, segments: [{ start: 0, end: 1, speed: 1 }] });
    assert.equal(r.ok, false);
    assert.equal(hasCode(r.errors, 'INVALID_SOURCE_DURATION'), true, `bad sourceDuration ${bad}`);
  }
});

test('curve: rejects speed outside 0.1..10 and non-finite speed', () => {
  const low = createSpeedCurve({ sourceDuration: 10, segments: [{ start: 0, end: 10, speed: 0.09 }] });
  assert.equal(low.ok, false);
  assert.equal(hasCode(low.errors, 'SPEED_OUT_OF_RANGE'), true);

  const high = createSpeedCurve({ sourceDuration: 10, segments: [{ start: 0, end: 10, speed: 10.01 }] });
  assert.equal(high.ok, false);
  assert.equal(hasCode(high.errors, 'SPEED_OUT_OF_RANGE'), true);

  const nan = createSpeedCurve({ sourceDuration: 10, segments: [{ start: 0, end: 10, speed: NaN }] });
  assert.equal(nan.ok, false);
  assert.equal(hasCode(nan.errors, 'INVALID_SPEED'), true);

  assert.equal(createSpeedCurve({ sourceDuration: 10, segments: [{ start: 0, end: 10, speed: MIN_SPEED }] }).ok, true);
  assert.equal(createSpeedCurve({ sourceDuration: 10, segments: [{ start: 0, end: 10, speed: MAX_SPEED }] }).ok, true);
});

test('curve: rejects boundary gap, overlap, start/end mismatch', () => {
  const gap = validateCurve({
    sourceDuration: 100,
    segments: [
      { id: 'a', start: 0, end: 40, speed: 1 },
      { id: 'b', start: 50, end: 100, speed: 1 },
    ],
  });
  assert.equal(gap.valid, false);
  assert.equal(hasCode(gap.errors, 'BOUNDARY_GAP'), true);

  const overlap = validateCurve({
    sourceDuration: 100,
    segments: [
      { id: 'a', start: 0, end: 60, speed: 1 },
      { id: 'b', start: 50, end: 100, speed: 1 },
    ],
  });
  assert.equal(overlap.valid, false);
  assert.equal(hasCode(overlap.errors, 'BOUNDARY_OVERLAP'), true);

  const startMismatch = validateCurve({
    sourceDuration: 100,
    segments: [{ id: 'a', start: 5, end: 100, speed: 1 }],
  });
  assert.equal(hasCode(startMismatch.errors, 'BOUNDARY_START_MISMATCH'), true);

  const endMismatch = validateCurve({
    sourceDuration: 100,
    segments: [{ id: 'a', start: 0, end: 90, speed: 1 }],
  });
  assert.equal(hasCode(endMismatch.errors, 'BOUNDARY_END_MISMATCH'), true);
});

test('curve: rejects non-integer, out-of-range and inverted boundaries', () => {
  const nonInt = validateCurve({
    sourceDuration: 10,
    segments: [{ id: 'a', start: 0, end: 5.5, speed: 1 }],
  });
  assert.equal(hasCode(nonInt.errors, 'INVALID_BOUNDARY'), true);

  const out = validateCurve({
    sourceDuration: 10,
    segments: [{ id: 'a', start: 0, end: 12, speed: 1 }],
  });
  assert.equal(hasCode(out.errors, 'OUT_OF_RANGE'), true);

  const inverted = validateCurve({
    sourceDuration: 10,
    segments: [{ id: 'a', start: 6, end: 4, speed: 1 }],
  });
  assert.equal(hasCode(inverted.errors, 'INVALID_RANGE'), true);
});

test('curve: rejects min segment length, duplicate id, bad direction/kind/freeze duration', () => {
  const tooShort = createSpeedCurve(
    {
      sourceDuration: 10,
      segments: [
        { id: 'a', start: 0, end: 3, speed: 1 },
        { id: 'b', start: 3, end: 10, speed: 1 },
      ],
    },
    { minSegmentFrames: 5 },
  );
  assert.equal(tooShort.ok, false);
  assert.equal(hasCode(tooShort.errors, 'MIN_SEGMENT_LENGTH'), true);

  const dup = validateCurve({
    sourceDuration: 10,
    segments: [
      { id: 'a', start: 0, end: 5, speed: 1 },
      { id: 'a', start: 5, end: 10, speed: 1 },
    ],
  });
  assert.equal(hasCode(dup.errors, 'DUPLICATE_ID'), true);

  const badDir = validateCurve({
    sourceDuration: 10,
    segments: [{ id: 'a', start: 0, end: 10, speed: 1, direction: 'sideways' }],
  });
  assert.equal(hasCode(badDir.errors, 'INVALID_DIRECTION'), true);

  const badKind = validateCurve({
    sourceDuration: 10,
    segments: [{ id: 'a', start: 0, end: 10, speed: 1, kind: 'warp' }],
  });
  assert.equal(hasCode(badKind.errors, 'INVALID_KIND'), true);

  const badFreeze = validateCurve({
    sourceDuration: 10,
    segments: [{ id: 'a', start: 0, end: 10, kind: 'freeze', duration: 0 }],
  });
  assert.equal(hasCode(badFreeze.errors, 'INVALID_FREEZE_DURATION'), true);
});

test('preset: constant produces single segment and clamps speed', () => {
  const r = createPresetCurve('constant', { sourceDuration: 100, speed: 2 });
  assert.equal(r.ok, true);
  assert.equal(r.curve.segments.length, 1);
  assert.equal(r.curve.segments[0].speed, 2);
  assert.equal(getTimelineDuration(r.curve), 50);

  const clampedHigh = createPresetCurve('constant', { sourceDuration: 10, speed: 99 });
  assert.equal(clampedHigh.curve.segments[0].speed, MAX_SPEED);
  const clampedLow = createPresetCurve('constant', { sourceDuration: 10, speed: 0.001 });
  assert.equal(clampedLow.curve.segments[0].speed, MIN_SPEED);
});

test('preset: accelerate partitions contiguously with monotonic speeds', () => {
  const r = createPresetCurve('accelerate', { sourceDuration: 30, steps: 3, startSpeed: 1, endSpeed: 3 });
  assert.equal(r.ok, true);
  const { segments, sourceDuration } = r.curve;
  assert.equal(sourceDuration, 30);
  assert.equal(segments.length, 3);
  assert.deepEqual(segments.map((s) => [s.start, s.end]), [[0, 10], [10, 20], [20, 30]]);
  assert.deepEqual(segments.map((s) => s.speed), [1, 2, 3]);
  approx(getTimelineDuration(r.curve), 10 + 5 + 10 / 3);
});

test('preset: decelerate produces decreasing speeds and applyPreset keeps sourceDuration', () => {
  const base = makeCurve(40, [{ start: 0, end: 40, speed: 1 }]);
  const r = applyPreset(base, 'decelerate', { steps: 4, startSpeed: 4, endSpeed: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.curve.sourceDuration, 40);
  const speeds = r.curve.segments.map((s) => s.speed);
  assert.deepEqual(speeds, [4, 3, 2, 1]);
  for (let i = 1; i < speeds.length; i++) assert.ok(speeds[i] < speeds[i - 1]);
  assert.equal(validateCurve(r.curve).valid, true);
});

test('preset: steps reduce to frame count and unknown preset is rejected', () => {
  const r = createPresetCurve('accelerate', { sourceDuration: 2, steps: 5, startSpeed: 1, endSpeed: 2 });
  assert.equal(r.ok, true);
  assert.equal(r.curve.segments.length, 2);
  assert.deepEqual(r.curve.segments.map((s) => [s.start, s.end]), [[0, 1], [1, 2]]);

  const unknown = createPresetCurve('warp', { sourceDuration: 10 });
  assert.equal(unknown.ok, false);
  assert.equal(hasCode(unknown.errors, 'UNKNOWN_PRESET'), true);
  assert.deepEqual(PRESET_NAMES, ['constant', 'accelerate', 'decelerate']);
});

/* ------------------------------------------------------------------ */
/* Time mapping                                                        */
/* ------------------------------------------------------------------ */

test('mapping: constant speed integrates duration and inverts', () => {
  const curve = makeCurve(100, [{ start: 0, end: 100, speed: 2 }]);
  assert.equal(getTimelineDuration(curve), 50);
  assert.equal(getTimelineFrameCount(curve), 50);
  approx(mapSourceToTimeline(curve, 0), 0);
  approx(mapSourceToTimeline(curve, 20), 10);
  approx(mapSourceToTimeline(curve, 100), 50);
  approx(mapTimelineToSource(curve, 0), 0);
  approx(mapTimelineToSource(curve, 10), 20);
  approx(mapTimelineToSource(curve, 50), 100);
  assert.equal(mapTimelineToSourceFrame(curve, 10), 20);
  assert.equal(mapSourceToTimelineFrame(curve, 21), 10);
});

test('mapping: multi-segment duration is integral of each segment', () => {
  const curve = makeCurve(100, [
    { start: 0, end: 50, speed: 1 },
    { start: 50, end: 80, speed: 2 },
    { start: 80, end: 100, speed: 0.5 },
  ]);
  approx(getTimelineDuration(curve), 50 + 15 + 40);
  assert.equal(getTimelineFrameCount(curve), 105);
  approx(mapSourceToTimeline(curve, 50), 50);
  approx(mapSourceToTimeline(curve, 80), 65);
  approx(mapSourceToTimeline(curve, 90), 65 + 20);
  approx(mapTimelineToSource(curve, 65), 80);
  approx(mapTimelineToSource(curve, 85), 90);
});

test('mapping: clamps out-of-range inputs', () => {
  const curve = makeCurve(10, [{ start: 0, end: 10, speed: 2 }]);
  assert.equal(mapSourceToTimeline(curve, -5), 0);
  assert.equal(mapSourceToTimeline(curve, 999), 5);
  assert.equal(mapTimelineToSource(curve, -1), 0);
  assert.equal(mapTimelineToSource(curve, 999), 10);
  assert.equal(mapTimelineToSourceFrame(curve, -1), 0);
  assert.equal(mapTimelineToSourceFrame(curve, 999), 9);
});

test('mapping: reverse segment plays end-to-start and keeps duration', () => {
  const curve = makeCurve(100, [{ start: 0, end: 100, speed: 2, direction: 'reverse' }]);
  assert.equal(getTimelineDuration(curve), 50);
  approx(mapTimelineToSource(curve, 0), 100);
  approx(mapTimelineToSource(curve, 10), 80);
  approx(mapTimelineToSource(curve, 25), 50);
  approx(mapTimelineToSource(curve, 50), 0);
  approx(mapSourceToTimeline(curve, 100), 0);
  approx(mapSourceToTimeline(curve, 50), 25);
  approx(mapSourceToTimeline(curve, 0), 50);
  assert.equal(mapTimelineToSourceFrame(curve, 0), 99);
  assert.equal(mapTimelineToSourceFrame(curve, 0.5), 99);
  assert.equal(mapTimelineToSourceFrame(curve, 1), 98);
  assert.equal(mapTimelineToSourceFrame(curve, 49.5), 1);
  assert.equal(mapTimelineToSourceFrame(curve, 49.999), 0);
});

test('mapping: freeze segment holds one source frame for explicit duration', () => {
  const curve = makeCurve(100, [
    { start: 0, end: 20, speed: 1 },
    { start: 20, end: 30, kind: 'freeze', duration: 12 },
    { start: 30, end: 100, speed: 1 },
  ]);
  approx(getTimelineDuration(curve), 20 + 12 + 70);
  const layout = buildLayout(curve);
  assert.deepEqual(layout.segments.map((s) => s.timelineStart), [0, 20, 32]);

  approx(mapSourceToTimeline(curve, 25), 20);
  approx(mapTimelineToSource(curve, 20), 20);
  approx(mapTimelineToSource(curve, 25.5), 20);
  approx(mapTimelineToSource(curve, 31.9), 20);
  approx(mapTimelineToSource(curve, 32), 30);
  approx(mapSourceToTimeline(curve, 30), 32);
  assert.equal(mapTimelineToSourceFrame(curve, 25), 20);
});

test('mapping: mixed forward + freeze + reverse layout', () => {
  const curve = makeCurve(100, [
    { start: 0, end: 30, speed: 1 },
    { start: 30, end: 50, kind: 'freeze', duration: 12 },
    { start: 50, end: 100, speed: 2, direction: 'reverse' },
  ]);
  approx(getTimelineDuration(curve), 30 + 12 + 25);
  assert.equal(getTimelineFrameCount(curve), 67);
  approx(mapSourceToTimeline(curve, 35), 30);
  approx(mapSourceToTimeline(curve, 75), 42 + 12.5);
  approx(mapSourceToTimeline(curve, 50), 67);
  approx(mapTimelineToSource(curve, 42), 100);
  approx(mapTimelineToSource(curve, 54.5), 75);
  approx(mapTimelineToSource(curve, 66.9), 50.2);
  approx(mapTimelineToSource(curve, 67), 50);
});

test('mapping: non-integer duration rounds up to frame count', () => {
  const curve = makeCurve(10, [{ start: 0, end: 10, speed: 3 }]);
  approx(getTimelineDuration(curve), 10 / 3);
  assert.equal(getTimelineFrameCount(curve), 4);
  assert.equal(mapTimelineToSourceFrame(curve, 3.9), 9);
});

/* ------------------------------------------------------------------ */
/* UI state, snapping, drag                                            */
/* ------------------------------------------------------------------ */

test('ui: handles, normalized/pixel coordinates and selection', () => {
  const curve = makeCurve(100, [
    { id: 'a', start: 0, end: 50, speed: 1 },
    { id: 'b', start: 50, end: 100, speed: 10 },
  ]);
  const ui = computeUiState(curve, { selectedSegmentId: 'b', width: 200, height: 100, padding: 10 });
  assert.equal(ui.handles.length, 4);
  assert.equal(ui.segments.length, 2);
  assert.equal(ui.selection.exists, true);
  assert.equal(ui.selection.index, 1);
  assert.equal(ui.segments[0].selected, false);
  assert.equal(ui.segments[1].selected, true);

  const aStart = ui.handles.find((h) => h.id === 'a:start');
  const bEnd = ui.handles.find((h) => h.id === 'b:end');
  assert.equal(aStart.locked, true);
  assert.equal(aStart.x, 0);
  assert.equal(aStart.y, 0.5);
  assert.equal(aStart.pixel.x, 10);
  assert.equal(aStart.pixel.y, 50);
  assert.equal(bEnd.locked, true);
  assert.equal(bEnd.x, 1);
  assert.equal(bEnd.y, 1);
  assert.equal(bEnd.pixel.x, 190);
  assert.equal(bEnd.pixel.y, 10);

  const missing = computeUiState(curve, { selectedSegmentId: 'nope' });
  assert.equal(missing.selection.exists, false);
  assert.equal(missing.selection.index, -1);
});

test('ui: speedToNormalizedY / normalizedYToSpeed log scale and freeze', () => {
  assert.equal(speedToNormalizedY(0), 0);
  assert.equal(speedToNormalizedY(MIN_SPEED), 0);
  approx(speedToNormalizedY(1), 0.5, 1e-5);
  assert.equal(speedToNormalizedY(MAX_SPEED), 1);
  assert.equal(normalizedYToSpeed(0), MIN_SPEED);
  approx(normalizedYToSpeed(0.5), 1, 1e-4);
  approx(normalizedYToSpeed(1), MAX_SPEED, 1e-4);
  approx(normalizedYToSpeed(speedToNormalizedY(2)), 2, 1e-3);
});

test('ui: snap speed to step and clamp range', () => {
  assert.equal(snapSpeedMultiplier(1.26, { step: 0.1 }), 1.3);
  assert.equal(snapSpeedMultiplier(1.3, { step: 0.25 }), 1.25);
  assert.equal(snapSpeedMultiplier(0.01, { step: 0.1 }), MIN_SPEED);
  assert.equal(snapSpeedMultiplier(99, { step: 0.1 }), MAX_SPEED);
  assert.equal(snapSpeedMultiplier(NaN, { step: 0.1 }), MIN_SPEED);
  assert.deepEqual(SPEED_SNAP_PRESETS, [0.05, 0.1, 0.25, 0.5, 1]);
  const stops = getSnapStops({ step: 1 });
  assert.deepEqual(stops, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const fine = getSnapStops({ step: 0.5 });
  assert.equal(fine[0], 0.5);
  assert.equal(fine[fine.length - 1], 10);
});

test('drag: speed snaps, clamps, is immutable and rejects freeze/invalid input', () => {
  const curve = makeCurve(100, [
    { id: 'a', start: 0, end: 50, speed: 1 },
    { id: 'b', start: 50, end: 100, speed: 1 },
  ]);
  const r = dragSegmentSpeed(curve, 0, 1.26, { step: 0.1 });
  assert.equal(r.ok, true);
  assert.equal(r.speed, 1.3);
  assert.equal(r.changed, true);
  assert.equal(r.curve.segments[0].speed, 1.3);
  assert.equal(curve.segments[0].speed, 1, 'original curve must stay immutable');

  const clamped = dragSegmentSpeed(curve, 1, 50, { step: 0.1 });
  assert.equal(clamped.speed, MAX_SPEED);

  const freezeCurve = makeCurve(100, [
    { id: 'a', start: 0, end: 50, speed: 1 },
    { id: 'b', start: 50, end: 100, kind: 'freeze', duration: 10 },
  ]);
  const freezeDrag = dragSegmentSpeed(freezeCurve, 1, 2);
  assert.equal(freezeDrag.ok, false);
  assert.equal(freezeDrag.reason.code, 'FREEZE_SEGMENT');

  const badIndex = dragSegmentSpeed(curve, 9, 2);
  assert.equal(badIndex.reason.code, 'INVALID_SEGMENT_INDEX');
  const badSpeed = dragSegmentSpeed(curve, 0, NaN);
  assert.equal(badSpeed.reason.code, 'INVALID_SPEED');
});

test('drag: boundary move updates both adjacent segments', () => {
  const curve = makeCurve(100, [
    { id: 'a', start: 0, end: 50, speed: 1 },
    { id: 'b', start: 50, end: 100, speed: 2 },
  ]);
  const r = dragSegmentBoundary(curve, 1, 'start', 40);
  assert.equal(r.ok, true);
  assert.equal(r.curve.segments[0].end, 40);
  assert.equal(r.curve.segments[1].start, 40);
  assert.equal(curve.segments[0].end, 50, 'original curve must stay immutable');
  assert.equal(validateCurve(r.curve).valid, true);

  const byHandle = dragHandle(curve, 'a:end', 60);
  assert.equal(byHandle.ok, true);
  assert.equal(byHandle.curve.segments[0].end, 60);
  assert.equal(byHandle.curve.segments[1].start, 60);
  assert.equal(dragHandle(curve, 'nope:end', 10).reason.code, 'HANDLE_NOT_FOUND');
});

test('drag: min segment length rejection returns reason and details', () => {
  const curve = makeCurve(100, [
    { id: 'a', start: 0, end: 50, speed: 1 },
    { id: 'b', start: 50, end: 100, speed: 1 },
  ]);
  const segTooShort = dragSegmentBoundary(curve, 1, 'start', 98, { minSegmentFrames: 5 });
  assert.equal(segTooShort.ok, false);
  assert.equal(segTooShort.reason.code, 'MIN_SEGMENT_LENGTH');
  assert.equal(segTooShort.reason.segmentIndex, 1);
  assert.equal(segTooShort.reason.actual, 2);
  assert.equal(segTooShort.reason.required, 5);

  const prevTooShort = dragSegmentBoundary(curve, 1, 'start', 3, { minSegmentFrames: 5 });
  assert.equal(prevTooShort.ok, false);
  assert.equal(prevTooShort.reason.code, 'MIN_SEGMENT_LENGTH');
  assert.equal(prevTooShort.reason.segmentIndex, 0);
  assert.equal(prevTooShort.reason.actual, 3);

  const nextTooShort = dragSegmentBoundary(curve, 0, 'end', 96, { minSegmentFrames: 5 });
  assert.equal(nextTooShort.ok, false);
  assert.equal(nextTooShort.reason.code, 'MIN_SEGMENT_LENGTH');
  assert.equal(nextTooShort.reason.segmentIndex, 1);
  assert.equal(nextTooShort.reason.actual, 4);

  const ok = dragSegmentBoundary(curve, 1, 'start', 95, { minSegmentFrames: 5 });
  assert.equal(ok.ok, true);
});

test('drag: rejects locked outer boundaries, non-integer and out-of-range frames', () => {
  const curve = makeCurve(100, [
    { id: 'a', start: 0, end: 50, speed: 1 },
    { id: 'b', start: 50, end: 100, speed: 1 },
  ]);
  assert.equal(dragSegmentBoundary(curve, 0, 'start', 1).reason.code, 'BOUNDARY_LOCKED');
  assert.equal(dragSegmentBoundary(curve, 1, 'end', 99).reason.code, 'BOUNDARY_LOCKED');
  assert.equal(dragSegmentBoundary(curve, 1, 'start', 40.5).reason.code, 'NON_INTEGER_FRAME');
  assert.equal(dragSegmentBoundary(curve, 1, 'start', -1).reason.code, 'OUT_OF_RANGE');
  assert.equal(dragSegmentBoundary(curve, 1, 'end', 101).reason.code, 'OUT_OF_RANGE');
  assert.equal(dragSegmentBoundary(curve, 1, 'middle', 60).reason.code, 'INVALID_EDGE');
  assert.equal(dragSegmentBoundary(curve, 9, 'end', 60).reason.code, 'INVALID_SEGMENT_INDEX');
  assert.equal(dragSegmentBoundary(curve, 0, 'start', 0).ok, true);
  assert.equal(dragSegmentBoundary(curve, 1, 'end', 100).ok, true);
});

/* ------------------------------------------------------------------ */
/* Audio linkage rules                                                 */
/* ------------------------------------------------------------------ */

test('audio: no audio resolves to none without mute recommendation', () => {
  const curve = makeCurve(100, [{ start: 0, end: 100, speed: 2 }]);
  const plan = buildAudioPlan(curve);
  assert.equal(plan.hasAudio, false);
  assert.equal(plan.effectivePitchMode, 'none');
  assert.equal(plan.pitchPreserved, false);
  assert.equal(plan.requiresTimeStretch, false);
  assert.equal(plan.mismatch.checked, false);
  assert.equal(plan.muteRecommended, false);
  assert.deepEqual(plan.muteReasons, []);
});

test('audio: unchanged speed keeps original pitch and matches length', () => {
  const curve = makeCurve(100, [{ start: 0, end: 100, speed: 1 }]);
  const plan = buildAudioPlan(curve, { audio: { present: true, timelineFrames: 100 } });
  assert.equal(plan.effectivePitchMode, 'original');
  assert.equal(plan.pitchPreserved, true);
  assert.equal(plan.requiresTimeStretch, false);
  assert.equal(plan.mismatch.checked, true);
  assert.equal(plan.mismatch.matched, true);
  assert.equal(plan.mismatch.kind, 'match');
  assert.equal(plan.muteRecommended, false);
});

test('audio: speed change auto-selects pitch preserve with time stretch', () => {
  const curve = makeCurve(100, [{ start: 0, end: 100, speed: 2 }]);
  const plan = buildAudioPlan(curve, { audio: { present: true, timelineFrames: 50 } });
  assert.equal(plan.speedChanged, true);
  assert.equal(plan.effectivePitchMode, 'preserve');
  assert.equal(plan.pitchPreserved, true);
  assert.equal(plan.requiresTimeStretch, true);
  assert.equal(plan.mismatch.matched, true);
  assert.equal(plan.muteRecommended, false);
  assert.equal(plan.segments[0].pitchStrategy, 'preserve');
});

test('audio: explicit resample mode changes pitch and skips time stretch', () => {
  const curve = makeCurve(100, [{ start: 0, end: 100, speed: 2 }]);
  const plan = buildAudioPlan(curve, {
    pitchMode: 'resample',
    audio: { present: true, timelineFrames: 50 },
  });
  assert.equal(plan.effectivePitchMode, 'resample');
  assert.equal(plan.pitchPreserved, false);
  assert.equal(plan.requiresTimeStretch, false);
  assert.equal(plan.segments[0].pitchStrategy, 'resample');

  assert.throws(() => buildAudioPlan(curve, { pitchMode: 'bogus' }), RangeError);
});

test('audio: length mismatch detects shorter/longer and honors tolerance', () => {
  const curve = makeCurve(100, [{ start: 0, end: 100, speed: 2 }]);
  const shorter = buildAudioPlan(curve, { audio: { timelineFrames: 40 }, toleranceFrames: 1 });
  assert.equal(shorter.mismatch.checked, true);
  assert.equal(shorter.mismatch.matched, false);
  assert.equal(shorter.mismatch.kind, 'audio-shorter');
  assert.equal(shorter.mismatch.deltaFrames, -10);
  assert.equal(shorter.muteRecommended, true);
  assert.equal(hasCode(shorter.muteReasons, 'AUDIO_LENGTH_MISMATCH'), true);

  const longer = buildAudioPlan(curve, { audio: { timelineFrames: 60 } });
  assert.equal(longer.mismatch.kind, 'audio-longer');
  assert.equal(longer.mismatch.deltaFrames, 10);

  const withinTolerance = buildAudioPlan(curve, { audio: { timelineFrames: 51 }, toleranceFrames: 1 });
  assert.equal(withinTolerance.mismatch.matched, true);
  assert.equal(withinTolerance.mismatch.kind, 'match');
  assert.equal(withinTolerance.muteRecommended, false);

  const presentFalse = buildAudioPlan(curve, { audio: { present: false, timelineFrames: 0 } });
  assert.equal(presentFalse.hasAudio, false);
  assert.equal(presentFalse.mismatch.checked, false);
});

test('audio: freeze segment recommends muting that segment', () => {
  const curve = makeCurve(70, [
    { id: 'a', start: 0, end: 50, speed: 1 },
    { id: 'b', start: 50, end: 70, kind: 'freeze', duration: 10 },
  ]);
  const plan = buildAudioPlan(curve, { audio: { timelineFrames: 60 } });
  assert.equal(plan.hasFreeze, true);
  assert.equal(plan.effectivePitchMode, 'preserve');
  assert.equal(plan.requiresTimeStretch, true);
  assert.equal(plan.segments[1].pitchStrategy, 'mute');
  assert.equal(plan.muteRecommended, true);
  assert.deepEqual(plan.muteSegmentIndices, [1]);
  assert.equal(hasCode(plan.muteReasons, 'FREEZE_SEGMENT'), true);
  assert.equal(plan.mismatch.matched, true);
});

test('audio: extreme slow/fast speeds recommend mute and warn on pitch preserve range', () => {
  const slow = makeCurve(100, [{ start: 0, end: 100, speed: 0.2 }]);
  const slowPlan = buildAudioPlan(slow, { audio: { timelineFrames: 500 } });
  assert.equal(hasCode(slowPlan.muteReasons, 'EXTREME_SLOW_SPEED'), true);
  assert.equal(hasCode(slowPlan.warnings, 'PITCH_PRESERVE_OUT_OF_RANGE'), true);
  assert.equal(slowPlan.muteRecommended, true);
  assert.deepEqual(slowPlan.muteSegmentIndices, [0]);

  const fast = makeCurve(100, [{ start: 0, end: 100, speed: 5 }]);
  const fastPlan = buildAudioPlan(fast, { audio: { timelineFrames: 20 } });
  assert.equal(hasCode(fastPlan.muteReasons, 'EXTREME_FAST_SPEED'), true);
  assert.equal(fastPlan.mismatch.matched, true);
  assert.equal(fastPlan.muteRecommended, true);
  assert.equal(AUDIO_DEFAULTS.muteSpeedMin, 0.25);
  assert.equal(AUDIO_DEFAULTS.muteSpeedMax, 4);
});

test('audio: reverse segment warns but does not force mute at 1x', () => {
  const curve = makeCurve(100, [{ start: 0, end: 100, speed: 1, direction: 'reverse' }]);
  const plan = buildAudioPlan(curve, { audio: { timelineFrames: 100 } });
  assert.equal(plan.hasReverse, true);
  assert.equal(plan.requiresTimeStretch, true);
  assert.equal(hasCode(plan.warnings, 'REVERSE_AUDIO'), true);
  assert.equal(plan.muteRecommended, false);
});

test('audio: combined mismatch + freeze collects all mute reasons', () => {
  const curve = makeCurve(100, [
    { id: 'a', start: 0, end: 80, speed: 5 },
    { id: 'b', start: 80, end: 100, kind: 'freeze', duration: 10 },
  ]);
  const plan = buildAudioPlan(curve, { audio: { timelineFrames: 30 }, toleranceFrames: 1 });
  const codes = plan.muteReasons.map((r) => r.code).sort();
  assert.deepEqual(codes, ['AUDIO_LENGTH_MISMATCH', 'EXTREME_FAST_SPEED', 'FREEZE_SEGMENT']);
  assert.deepEqual(plan.muteSegmentIndices, [0, 1]);
  assert.equal(plan.mismatch.kind, 'audio-longer');
});
