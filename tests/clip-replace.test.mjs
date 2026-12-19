import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateReplaceInput,
  evaluateLengthFit,
  buildReplacePlan,
  applyReplacePlan,
  restoreFromSnapshot,
  BLOCK_REASONS,
  PLAN_STATUS,
} from '../src/modules/clip-replace.mjs';

function makeClip(overrides = {}) {
  return {
    id: 'clip-1',
    sourceId: 'src-old',
    start: 2,
    end: 7,
    timelineStart: 10,
    effects: [{ id: 'fx-1', type: 'lut', name: 'warm' }],
    transitions: [{ id: 'tr-1', type: 'crossfade', edge: 'out', duration: 0.5 }],
    markers: [{ id: 'mk-1', time: 1, label: 'beat' }],
    locked: false,
    ...overrides,
  };
}

test('validateReplaceInput accepts valid input', () => {
  const res = validateReplaceInput({ clip: makeClip(), newSource: { id: 'src-new', duration: 30 } });
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
});

test('validateReplaceInput rejects missing input, clip and new source', () => {
  assert.deepEqual(validateReplaceInput(null).errors, ['MISSING_INPUT']);
  assert.ok(validateReplaceInput({ newSource: { id: 'n', duration: 5 } }).errors.includes('MISSING_CLIP'));
  assert.ok(validateReplaceInput({ clip: makeClip() }).errors.includes('MISSING_NEW_SOURCE'));
});

test('validateReplaceInput rejects bad range, id and duration', () => {
  const clip = makeClip({ id: '', start: 5, end: 5 });
  const src = { id: '', duration: 0 };
  const res = validateReplaceInput({ clip, newSource: src });
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes('INVALID_CLIP_ID'));
  assert.ok(res.errors.includes('INVALID_CLIP_RANGE'));
  assert.ok(res.errors.includes('INVALID_NEW_SOURCE_ID'));
  assert.ok(res.errors.includes('INVALID_NEW_SOURCE_DURATION'));

  const neg = validateReplaceInput({ clip: makeClip({ start: -1 }), newSource: { id: 'n', duration: 10 } });
  assert.ok(neg.errors.includes('INVALID_CLIP_RANGE'));

  const nan = validateReplaceInput({ clip: makeClip({ end: Number.NaN }), newSource: { id: 'n', duration: 10 } });
  assert.ok(nan.errors.includes('INVALID_CLIP_RANGE'));

  const badSrc = validateReplaceInput({ clip: makeClip(), newSource: { id: 'n', duration: Infinity } });
  assert.ok(badSrc.errors.includes('INVALID_NEW_SOURCE_DURATION'));
});

test('longer source keeps range and preserves effects/transitions/markers', () => {
  const clip = makeClip();
  const plan = buildReplacePlan({ clip, newSource: { id: 'src-new', duration: 30 } });
  assert.equal(plan.ok, true);
  assert.equal(plan.status, PLAN_STATUS.OK);
  assert.deepEqual(plan.range, { start: 2, end: 7 });
  assert.equal(plan.duration, 5);
  assert.equal(plan.trim.applied, false);
  assert.deepEqual(plan.preserved.effects, clip.effects);
  assert.deepEqual(plan.preserved.transitions, clip.transitions);
  assert.deepEqual(plan.preserved.markers, clip.markers);
  assert.equal(plan.locked, false);
  assert.deepEqual(plan.warnings, []);
});

test('exact-length source fits without trim', () => {
  const clip = makeClip({ start: 0, end: 5 });
  const plan = buildReplacePlan({ clip, newSource: { id: 'src-new', duration: 5 } });
  assert.equal(plan.ok, true);
  assert.equal(plan.status, PLAN_STATUS.OK);
  assert.deepEqual(plan.range, { start: 0, end: 5 });
});

test('source tail shorter than clip in-point shifts in-point', () => {
  const clip = makeClip({ start: 4, end: 9 });
  const plan = buildReplacePlan({ clip, newSource: { id: 'src-new', duration: 6 } });
  assert.equal(plan.ok, true);
  assert.equal(plan.status, PLAN_STATUS.OK);
  assert.deepEqual(plan.range, { start: 1, end: 6 });
  assert.ok(plan.warnings.includes('IN_POINT_SHIFTED'));
});

test('shorter source trims clip and keeps effects/transitions', () => {
  const clip = makeClip({ start: 0, end: 10, markers: [{ id: 'm1', time: 1 }, { id: 'm2', time: 8 }] });
  const plan = buildReplacePlan({ clip, newSource: { id: 'src-new', duration: 6 } });
  assert.equal(plan.ok, true);
  assert.equal(plan.status, PLAN_STATUS.TRIMMED);
  assert.deepEqual(plan.range, { start: 0, end: 6 });
  assert.equal(plan.duration, 6);
  assert.equal(plan.trim.applied, true);
  assert.equal(plan.trim.delta, -4);
  assert.deepEqual(plan.preserved.effects, clip.effects);
  assert.deepEqual(plan.preserved.transitions, clip.transitions);
  assert.deepEqual(plan.preserved.markers, [{ id: 'm1', time: 1 }]);
  assert.deepEqual(plan.droppedMarkers, [{ id: 'm2', time: 8 }]);
  assert.ok(plan.warnings.includes('CLIP_TRIMMED'));
  assert.ok(plan.warnings.includes('MARKERS_OUT_OF_RANGE'));
});

test('shorter source below minDuration is blocked', () => {
  const clip = makeClip({ start: 0, end: 10 });
  const plan = buildReplacePlan({ clip, newSource: { id: 'src-new', duration: 0.05 } });
  assert.equal(plan.ok, false);
  assert.equal(plan.status, PLAN_STATUS.BLOCKED);
  assert.equal(plan.reason, BLOCK_REASONS.SOURCE_TOO_SHORT);
});

test('shorter source with trim disabled is blocked', () => {
  const clip = makeClip({ start: 0, end: 10 });
  const plan = buildReplacePlan({
    clip,
    newSource: { id: 'src-new', duration: 4 },
    options: { allowTrim: false },
  });
  assert.equal(plan.ok, false);
  assert.equal(plan.status, PLAN_STATUS.BLOCKED);
  assert.equal(plan.reason, BLOCK_REASONS.TRIM_DISABLED);
});

test('locked clip is blocked even when source is long enough', () => {
  const clip = makeClip({ locked: true });
  const plan = buildReplacePlan({ clip, newSource: { id: 'src-new', duration: 60 } });
  assert.equal(plan.ok, false);
  assert.equal(plan.status, PLAN_STATUS.BLOCKED);
  assert.equal(plan.reason, BLOCK_REASONS.CLIP_LOCKED);
  assert.equal(plan.locked, true);
  assert.equal(plan.snapshot.previousSourceId, 'src-old');
});

test('evaluateLengthFit handles invalid params', () => {
  assert.equal(evaluateLengthFit({ clip: makeClip(), newSource: { id: 'x', duration: 0 } }).status, PLAN_STATUS.INVALID);
  assert.equal(
    evaluateLengthFit({ clip: makeClip(), newSource: { id: 'x', duration: 5 }, minDuration: 0 }).status,
    PLAN_STATUS.INVALID,
  );
});

test('invalid input returns invalid plan without throwing', () => {
  const plan = buildReplacePlan({ clip: makeClip({ start: 9, end: 3 }), newSource: { id: 'n', duration: 5 } });
  assert.equal(plan.ok, false);
  assert.equal(plan.status, PLAN_STATUS.INVALID);
  assert.ok(plan.errors.includes('INVALID_CLIP_RANGE'));
});

test('buildReplacePlan does not mutate input clip or newSource', () => {
  const clip = makeClip();
  const newSource = { id: 'src-new', duration: 30 };
  const before = JSON.stringify({ clip, newSource });
  const plan = buildReplacePlan({ clip, newSource });
  plan.preserved.effects.push({ id: 'fx-extra' });
  plan.snapshot.previousClip.effects[0].name = 'mutated';
  assert.equal(JSON.stringify({ clip, newSource }), before);
});

test('applyReplacePlan produces new clip preserving effects/transitions/markers/lock', () => {
  const clip = makeClip();
  const plan = buildReplacePlan({ clip, newSource: { id: 'src-new', duration: 30 } });
  const next = applyReplacePlan(clip, plan);
  assert.notEqual(next, clip);
  assert.equal(next.sourceId, 'src-new');
  assert.equal(next.start, 2);
  assert.equal(next.end, 7);
  assert.deepEqual(next.effects, clip.effects);
  assert.deepEqual(next.transitions, clip.transitions);
  assert.deepEqual(next.markers, clip.markers);
  assert.equal(next.locked, false);
  assert.equal(clip.sourceId, 'src-old');
});

test('applyReplacePlan throws on blocked plan or mismatched clip', () => {
  const clip = makeClip({ locked: true });
  const blocked = buildReplacePlan({ clip, newSource: { id: 'src-new', duration: 30 } });
  assert.throws(() => applyReplacePlan(clip, blocked), /non-ok/);
  const ok = buildReplacePlan({ clip: makeClip(), newSource: { id: 'src-new', duration: 30 } });
  assert.throws(() => applyReplacePlan(makeClip({ id: 'other' }), ok), /does not match/);
});

test('restoreFromSnapshot round-trips original clip state', () => {
  const clip = makeClip();
  const plan = buildReplacePlan({ clip, newSource: { id: 'src-new', duration: 30 } });
  const next = applyReplacePlan(clip, plan);
  assert.equal(next.sourceId, 'src-new');
  const restored = restoreFromSnapshot(plan.snapshot);
  assert.deepEqual(restored, clip);
  assert.notEqual(restored, clip);
  assert.throws(() => restoreFromSnapshot(null), /Invalid replace snapshot/);
});

test('options can drop preserved collections explicitly', () => {
  const clip = makeClip();
  const plan = buildReplacePlan({
    clip,
    newSource: { id: 'src-new', duration: 30 },
    options: { preserveEffects: false, preserveTransitions: false, preserveMarkers: false },
  });
  assert.deepEqual(plan.preserved, { effects: [], transitions: [], markers: [] });
});
