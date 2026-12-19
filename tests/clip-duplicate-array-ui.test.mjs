import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VERSION, MAX_COUNT, RESET_DEFAULTS, validateClip, validateDuplicateOptions,
  planDuplicateArray, validatePlan, serializePlan, deserializePlan,
} from '../src/modules/clip-duplicate-array-ui.mjs';

const baseClip = () => ({
  id: 'c1', trackId: 't1', start: 10, duration: 4,
  name: 'intro', color: '#fff', opacity: 0.8, locked: true, custom: 'keep',
});
const okPlan = (sel, opts, ctx) => {
  const res = planDuplicateArray(sel, opts, ctx);
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  return res.plan;
};
const errCodes = (res) => res.errors.map((e) => e.code);

test('options defaults and normalization', () => {
  const r = validateDuplicateOptions({}, baseClip());
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, {
    count: 1, interval: 0, direction: 'after', targetTrackId: 't1',
    overlapPolicy: 'shift', propertyPolicy: 'inherit',
    resetFields: Object.keys(RESET_DEFAULTS),
  });
});

test('options boundary: count 0, over max, non-integer, negative interval', () => {
  assert.deepEqual(errCodes(validateDuplicateOptions({ count: 0 }, baseClip())), ['INVALID_COUNT']);
  assert.deepEqual(errCodes(validateDuplicateOptions({ count: MAX_COUNT + 1 }, baseClip())), ['INVALID_COUNT']);
  assert.deepEqual(errCodes(validateDuplicateOptions({ count: 1.5 }, baseClip())), ['INVALID_COUNT']);
  assert.deepEqual(errCodes(validateDuplicateOptions({ interval: -1 }, baseClip())), ['INVALID_INTERVAL']);
  assert.equal(validateDuplicateOptions({ count: MAX_COUNT, interval: 0 }, baseClip()).ok, true);
});

test('options boundary: direction, policies, target track', () => {
  assert.deepEqual(errCodes(validateDuplicateOptions({ direction: 'sideways' }, baseClip())), ['INVALID_DIRECTION']);
  assert.deepEqual(errCodes(validateDuplicateOptions({ overlapPolicy: 'x' }, baseClip())), ['INVALID_OVERLAP_POLICY']);
  assert.deepEqual(errCodes(validateDuplicateOptions({ propertyPolicy: 'x' }, baseClip())), ['INVALID_PROPERTY_POLICY']);
  assert.deepEqual(errCodes(validateDuplicateOptions({ direction: 'parallel' }, baseClip())), ['MISSING_TARGET_TRACK']);
  assert.deepEqual(errCodes(validateDuplicateOptions({ direction: 'parallel', targetTrackId: 't1' }, baseClip())), ['TARGET_TRACK_SAME']);
  assert.deepEqual(errCodes(validateDuplicateOptions({ direction: 'after', targetTrackId: 't2' }, baseClip())), ['INVALID_TARGET_TRACK']);
  assert.equal(validateDuplicateOptions({ direction: 'parallel', targetTrackId: 't2' }, baseClip()).ok, true);
});

test('selection boundary: empty, multi, invalid clip', () => {
  assert.deepEqual(errCodes(planDuplicateArray([], {})), ['EMPTY_SELECTION']);
  assert.deepEqual(errCodes(planDuplicateArray([baseClip(), baseClip()], {})), ['MULTI_SELECTION_UNSUPPORTED']);
  assert.deepEqual(errCodes(planDuplicateArray(null, {})), ['EMPTY_SELECTION']);
  assert.equal(validateClip({ id: 'c', trackId: 't', start: -1, duration: 1 }).ok, false);
  assert.equal(validateClip({ id: 'c', trackId: 't', start: 0, duration: 0 }).ok, false);
});

test('after: sequential starts with interval, ids, undo, inherited props', () => {
  const plan = okPlan(baseClip(), { count: 3, interval: 2 });
  assert.equal(plan.version, VERSION);
  assert.deepEqual(plan.copies.map((c) => c.start), [16, 22, 28]);
  assert.deepEqual(plan.copies.map((c) => c.id), ['c1__dup1', 'c1__dup2', 'c1__dup3']);
  assert.deepEqual(plan.rejected, []);
  assert.deepEqual(plan.undo, { type: 'delete-clips', clipIds: ['c1__dup1', 'c1__dup2', 'c1__dup3'], restoreSelectionId: 'c1' });
  for (const c of plan.copies) {
    assert.equal(c.trackId, 't1');
    assert.equal(c.duration, 4);
    assert.equal(c.sourceId, 'c1');
    assert.equal(c.name, 'intro');
    assert.equal(c.custom, 'keep');
  }
});

test('interval 0 places copies touching end-to-end without overlap', () => {
  const plan = okPlan(baseClip(), { count: 2 });
  assert.deepEqual(plan.copies.map((c) => c.start), [14, 18]);
  assert.deepEqual(plan.rejected, []);
});

test('before: chronological ascending order and clamp at 0', () => {
  const plan = okPlan({ ...baseClip(), start: 20 }, { count: 2, interval: 1, direction: 'before' });
  assert.deepEqual(plan.copies.map((c) => c.start), [10, 15]);
  assert.deepEqual(plan.copies.map((c) => c.id), ['c1__dup1', 'c1__dup2']);
  const clamped = okPlan({ ...baseClip(), start: 2 }, { count: 2, direction: 'before' });
  assert.ok(clamped.copies.every((c) => c.start >= 0));
  assert.deepEqual(clamped.copies.map((c) => c.start), [6, 10]);
});

test('parallel: copies placed on different target track', () => {
  const plan = okPlan(baseClip(), { count: 2, interval: 0, direction: 'parallel', targetTrackId: 't2' });
  assert.deepEqual(plan.copies.map((c) => c.trackId), ['t2', 't2']);
  assert.deepEqual(plan.copies.map((c) => c.start), [14, 18]);
  assert.equal(plan.options.targetTrackId, 't2');
});

test('reset policy: known fields use defaults, unknown reset fields deleted, others kept', () => {
  const plan = okPlan(baseClip(), { propertyPolicy: 'reset' });
  const c = plan.copies[0];
  assert.equal(c.name, RESET_DEFAULTS.name);
  assert.equal(c.color, RESET_DEFAULTS.color);
  assert.equal(c.opacity, RESET_DEFAULTS.opacity);
  assert.equal(c.locked, RESET_DEFAULTS.locked);
  assert.equal(c.custom, 'keep');
  const custom = okPlan(baseClip(), { propertyPolicy: 'reset', resetFields: ['custom', 'name'] });
  assert.equal('custom' in custom.copies[0], false);
  assert.equal(custom.copies[0].name, '');
  assert.equal(custom.copies[0].color, '#fff');
});

test('overlap shift pushes copy past existing clips (chained)', () => {
  const ctx = { clips: [
    { id: 'x1', trackId: 't1', start: 14, duration: 4 },
    { id: 'x2', trackId: 't1', start: 18, duration: 5 },
  ] };
  const plan = okPlan(baseClip(), { count: 2 }, ctx);
  assert.deepEqual(plan.copies.map((c) => c.start), [23, 27]);
  assert.deepEqual(plan.copies.map((c) => c.id), ['c1__dup1', 'c1__dup2']);
  assert.equal(plan.rejected.length, 0);
});

test('overlap reject skips conflicting copies and records reasons', () => {
  const ctx = { clips: [
    { id: 'x1', trackId: 't1', start: 14, duration: 4 },
    { id: 'x2', trackId: 't1', start: 22, duration: 2 },
  ] };
  const plan = okPlan(baseClip(), { count: 3, overlapPolicy: 'reject' }, ctx);
  assert.deepEqual(plan.copies.map((c) => c.start), [18]);
  assert.deepEqual(plan.rejected, [
    { index: 1, trackId: 't1', start: 14, reason: 'overlap' },
    { index: 3, trackId: 't1', start: 22, reason: 'overlap' },
  ]);
  assert.deepEqual(plan.undo.clipIds, ['c1__dup1']);
});

test('id rule skips ids already used by existing clips', () => {
  const ctx = { clips: [
    { id: 'c1__dup1', trackId: 't9', start: 0, duration: 1 },
    { id: 'c1__dup3', trackId: 't9', start: 2, duration: 1 },
  ] };
  const plan = okPlan(baseClip(), { count: 3 }, ctx);
  assert.deepEqual(plan.copies.map((c) => c.id), ['c1__dup2', 'c1__dup4', 'c1__dup5']);
});

test('serialize/deserialize round-trip preserves plan', () => {
  const plan = okPlan(baseClip(), { count: 2, interval: 3, propertyPolicy: 'reset' });
  const text = serializePlan(plan);
  const res = deserializePlan(text);
  assert.equal(res.ok, true);
  assert.deepEqual(res.plan, plan);
  assert.deepEqual(validatePlan(res.plan), []);
  assert.deepEqual(res.plan.undo, plan.undo);
});

test('deserialize rejects bad input and invalid plan shapes', () => {
  assert.deepEqual(errCodes(deserializePlan(123)), ['INVALID_SERIALIZED']);
  assert.deepEqual(errCodes(deserializePlan('{nope')), ['INVALID_JSON']);
  assert.deepEqual(errCodes(deserializePlan('[]')), ['INVALID_PLAN']);
  const plan = okPlan(baseClip(), { count: 1 });
  const badVersion = { ...plan, version: 99 };
  assert.ok(errCodes(deserializePlan(JSON.stringify(badVersion))).includes('UNSUPPORTED_VERSION'));
  const badCopy = { ...plan, copies: [{ id: 'a', trackId: 't', start: -1, duration: 1 }] };
  assert.ok(errCodes(deserializePlan(JSON.stringify(badCopy))).includes('INVALID_PLAN'));
  const badUndo = { ...plan, undo: { type: 'other', clipIds: [] } };
  assert.ok(errCodes(deserializePlan(JSON.stringify(badUndo))).includes('INVALID_PLAN'));
  assert.throws(() => serializePlan({ version: 1 }), TypeError);
});

test('planning is deterministic and does not mutate inputs', () => {
  const clip = baseClip();
  const ctx = { clips: [{ id: 'x1', trackId: 't1', start: 14, duration: 4 }] };
  const snapshot = JSON.stringify({ clip, ctx });
  const a = okPlan(clip, { count: 2, interval: 1 }, ctx);
  const b = okPlan(clip, { count: 2, interval: 1 }, ctx);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify({ clip, ctx }), snapshot);
});
