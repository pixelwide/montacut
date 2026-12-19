import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planTimingShift,
  normalizeTimingOptions,
  buildInverseOptions,
  serializeTimingPlan,
  deserializeTimingPlan,
  TIMING_PLAN_VERSION,
} from '../src/modules/subtitle-timing-shift-ui.mjs';

const subs = [
  { id: 'a', start: 1000, end: 2000, text: 'one' },
  { id: 'b', start: 2500, end: 3500, text: 'two' },
];

test('shifts all subtitles around zero anchor without mutating input', () => {
  const snapshot = structuredClone(subs);
  const res = planTimingShift(subs, { shiftMs: 500 });
  assert.equal(res.ok, true);
  assert.deepEqual(res.subtitles.map((s) => [s.start, s.end]), [[1500, 2500], [3000, 4000]]);
  assert.equal(res.changes.length, 2);
  assert.deepEqual(res.changes[0].delta, { start: 500, end: 500 });
  assert.equal(res.conflicts.length, 0);
  assert.deepEqual(subs, snapshot);
});

test('scales around first subtitle and playhead anchors', () => {
  const first = planTimingShift(subs, { scale: 2, anchor: 'first' });
  assert.equal(first.ok, true);
  assert.equal(first.anchorMs, 1000);
  assert.deepEqual(first.subtitles.map((s) => [s.start, s.end]), [[1000, 3000], [4000, 6000]]);

  const head = planTimingShift(subs, { scale: 0.5, anchor: 'playhead', playheadMs: 2000 });
  assert.equal(head.ok, true);
  assert.deepEqual(head.subtitles.map((s) => [s.start, s.end]), [[1500, 2000], [2250, 2750]]);
});

test('enforces minimum display duration by extending end', () => {
  const res = planTimingShift([{ id: 'x', start: 0, end: 100 }], { scale: 0.5, minDurationMs: 300 });
  assert.equal(res.ok, true);
  assert.deepEqual([res.subtitles[0].start, res.subtitles[0].end], [0, 300]);
  assert.deepEqual(res.adjustments.minDuration, [0]);
  assert.equal(res.inverse.lossy, true);
  assert.ok(res.inverse.lossReasons.includes('minDuration'));
});

test('push policy cascades overlaps while preserving duration', () => {
  const res = planTimingShift(
    [
      { id: 'a', start: 0, end: 1000 },
      { id: 'b', start: 500, end: 1200 },
      { id: 'c', start: 1100, end: 1500 },
    ],
    { overlapPolicy: 'push' },
  );
  assert.equal(res.ok, true);
  assert.deepEqual(res.subtitles.map((s) => [s.start, s.end]), [[0, 1000], [1000, 1700], [1700, 2100]]);
  assert.equal(res.conflicts.length, 2);
  assert.equal(res.conflicts[0].resolution, 'pushed');
  assert.deepEqual(res.adjustments.pushed, [1, 2]);
});

test('reject policy returns conflicts instead of shifting', () => {
  const res = planTimingShift(
    [{ id: 'a', start: 0, end: 1000 }, { id: 'b', start: 900, end: 1500 }],
    { overlapPolicy: 'reject' },
  );
  assert.equal(res.ok, false);
  assert.equal(res.code, 'OVERLAP');
  assert.equal(res.conflicts.length, 1);
  assert.equal(res.conflicts[0].overlapMs, 100);
  assert.equal(res.conflicts[0].kind, 'overlap');
});

test('handles empty subtitles and negative-time clamping', () => {
  const empty = planTimingShift([], { shiftMs: 100 });
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.subtitles, []);
  assert.deepEqual(empty.changes, []);

  const clamped = planTimingShift([{ id: 'n', start: 100, end: 500 }], { shiftMs: -300 });
  assert.deepEqual(clamped.subtitles.map((s) => [s.start, s.end]), [[0, 200]]);
  assert.deepEqual(clamped.adjustments.clamped, [0]);
  assert.equal(clamped.inverse.lossy, true);

  const unclamped = planTimingShift([{ id: 'n', start: 100, end: 500 }], { shiftMs: -300, clampToZero: false });
  assert.deepEqual(unclamped.subtitles.map((s) => [s.start, s.end]), [[-200, 200]]);
  assert.equal(unclamped.inverse.lossy, false);
});

test('rejects invalid options and subtitles', () => {
  for (const scale of [0, -1, NaN, Infinity]) {
    const res = normalizeTimingOptions({ scale });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'INVALID_OPTIONS');
  }
  assert.equal(planTimingShift(subs, { scale: 0 }).code, 'INVALID_OPTIONS');
  assert.equal(planTimingShift(subs, { scale: -2 }).code, 'INVALID_OPTIONS');
  assert.equal(planTimingShift(subs, { anchor: 'playhead', playheadMs: 'x' }).code, 'INVALID_OPTIONS');
  assert.equal(planTimingShift(subs, { overlapPolicy: 'ignore' }).code, 'INVALID_OPTIONS');
  assert.equal(planTimingShift(subs, { minDurationMs: -1 }).code, 'INVALID_OPTIONS');
  assert.equal(planTimingShift(null, {}).code, 'INVALID_SUBTITLES');
  assert.equal(planTimingShift([{ start: 10, end: 5 }], {}).code, 'INVALID_SUBTITLES');
  assert.equal(planTimingShift([{ start: 'a', end: 5 }], {}).code, 'INVALID_SUBTITLES');
});

test('serialization round-trips and validates envelope', () => {
  const plan = planTimingShift(subs, { shiftMs: -250, scale: 1.5, anchor: 'playhead', playheadMs: 2000, minDurationMs: 400 });
  const text = serializeTimingPlan(plan);
  assert.equal(typeof text, 'string');
  const back = deserializeTimingPlan(text);
  assert.equal(back.ok, true);
  assert.deepEqual(back.plan, plan);
  assert.equal(back.plan.version, TIMING_PLAN_VERSION);

  assert.equal(deserializeTimingPlan('{bad').code, 'INVALID_SERIALIZATION');
  assert.equal(deserializeTimingPlan(JSON.stringify({ ...plan, version: 99 })).code, 'UNSUPPORTED_VERSION');
  assert.equal(deserializeTimingPlan(JSON.stringify({ ...plan, inverse: null })).code, 'INVALID_SERIALIZATION');
});

test('inverse operation restores original times for lossless plans', () => {
  const plan = planTimingShift(subs, { shiftMs: 300, scale: 1.5, anchor: 'first' });
  assert.equal(plan.inverse.lossy, false);
  const inv = buildInverseOptions(plan.inverse);
  assert.equal(inv.ok, true);
  const restored = planTimingShift(plan.subtitles, inv.options);
  assert.equal(restored.ok, true);
  assert.deepEqual(restored.subtitles.map((s) => [s.start, s.end]), subs.map((s) => [s.start, s.end]));
  assert.equal(buildInverseOptions({ scale: 0, shiftMs: 0 }).code, 'INVALID_INVERSE');
});

test('order inversion is detected as an order conflict', () => {
  const res = planTimingShift(
    [{ id: 'a', start: 1000, end: 2000 }, { id: 'b', start: 0, end: 500 }],
    { overlapPolicy: 'reject' },
  );
  assert.equal(res.ok, false);
  assert.equal(res.conflicts[0].kind, 'order');
});
