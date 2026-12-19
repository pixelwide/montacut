import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OPERATION, RECIPE_SCHEMA, validateRequest, planBatchTrim,
  serializePlan, deserializePlan, toRecipe, fromRecipe,
} from '../src/modules/monta-timeline-batch-trim-gap-ui-prep.mjs';

const baseClips = () => [
  { id: 'a', start: 0, duration: 4 },
  { id: 'b', start: 5, duration: 3 },
  { id: 'c', start: 10, duration: 2 },
];
const find = (plan, id) => plan.changes.find((c) => c.id === id);

test('target mode keeps gaps and shifts following clips', () => {
  const req = { clips: baseClips(), selectedIds: ['a', 'b'], mode: 'target', targetDuration: 2 };
  const plan = planBatchTrim(req);
  assert.equal(plan.ok, true);
  assert.equal(plan.status, 'ok');
  assert.deepEqual(find(plan, 'a'), { id: 'a', oldStart: 0, oldDuration: 4, start: 0, duration: 2, delta: -2 });
  assert.deepEqual(find(plan, 'b'), { id: 'b', oldStart: 5, oldDuration: 3, start: 3, duration: 2, delta: -1 });
  // gap a-b = 3-2 = 1 (was 1); c shifts by -3, gap b-c = 7-5 = 2 (was 2)
  assert.deepEqual(plan.moves, [{ id: 'c', oldStart: 10, start: 7, delta: -3 }]);
  assert.deepEqual(plan.overlaps, []);
});

test('ratio mode scales selected clips and keeps unselected', () => {
  const req = { clips: baseClips(), selectedIds: ['a', 'c'], mode: 'ratio', ratio: 0.5 };
  const plan = planBatchTrim(req);
  assert.equal(plan.status, 'ok');
  assert.equal(find(plan, 'a').duration, 2);
  assert.equal(find(plan, 'c').duration, 1);
  assert.equal(find(plan, 'b'), undefined);
  assert.equal(plan.moves.find((m) => m.id === 'b').delta, -2);
  assert.equal(find(plan, 'c').start, 8);
});

test('insufficient source: block rejects, warn clamps', () => {
  const clips = [{ id: 'a', start: 0, duration: 2, sourceDuration: 3 }, { id: 'b', start: 4, duration: 2 }];
  const blocked = planBatchTrim({ clips, selectedIds: ['a'], mode: 'target', targetDuration: 5, insufficient: 'block' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.issues[0].code, 'INSUFFICIENT_SOURCE');
  assert.equal(blocked.issues[0].severity, 'blocking');
  assert.equal(find(blocked, 'a').duration, 5);

  const warned = planBatchTrim({ clips, selectedIds: ['a'], mode: 'target', targetDuration: 5, insufficient: 'warn' });
  assert.equal(warned.ok, true);
  assert.equal(warned.status, 'warning');
  assert.equal(warned.issues[0].severity, 'warning');
  assert.equal(find(warned, 'a').duration, 3);
  assert.equal(warned.moves.find((m) => m.id === 'b').delta, 1);
});

test('repack mode removes gaps and shifts trailing clips', () => {
  const clips = [
    { id: 'a', start: 0, duration: 4 },
    { id: 'b', start: 6, duration: 1 },
    { id: 'c', start: 10, duration: 2 },
    { id: 'd', start: 14, duration: 2 },
  ];
  const plan = planBatchTrim({ clips, selectedIds: ['a', 'c'], mode: 'target', targetDuration: 2, keepGaps: false, gap: 1 });
  assert.equal(plan.status, 'ok');
  assert.equal(find(plan, 'a').start, 0);
  assert.equal(find(plan, 'c').start, 3);
  assert.equal(plan.moves.find((m) => m.id === 'b'), undefined);
  assert.deepEqual(plan.moves.find((m) => m.id === 'd'), { id: 'd', oldStart: 14, start: 7, delta: -7 });
  assert.deepEqual(plan.overlaps, []);
});

test('overlap detection reports overlapping pairs', () => {
  const clips = [
    { id: 'a', start: 0, duration: 4 },
    { id: 'b', start: 2, duration: 2 },
    { id: 'c', start: 6, duration: 3 },
  ];
  const plan = planBatchTrim({ clips, selectedIds: ['a', 'c'], mode: 'target', targetDuration: 3, keepGaps: false });
  assert.equal(plan.status, 'ok');
  assert.equal(plan.overlaps.length, 2);
  assert.deepEqual(plan.overlaps[0], { a: 'a', b: 'b', overlap: 1 });
});

test('invalid input is rejected with errors', () => {
  assert.equal(planBatchTrim(null).status, 'invalid');
  const req = { clips: baseClips(), selectedIds: ['a'], mode: 'target', targetDuration: 2 };
  assert.deepEqual(validateRequest(req), []);
  assert.equal(planBatchTrim({ ...req, mode: 'bogus' }).status, 'invalid');
  assert.equal(planBatchTrim({ ...req, selectedIds: ['zzz'] }).status, 'invalid');
  assert.equal(planBatchTrim({ ...req, selectedIds: [] }).status, 'invalid');
  assert.equal(planBatchTrim({ ...req, targetDuration: 0 }).status, 'invalid');
  assert.equal(planBatchTrim({ ...req, clips: [{ id: 'a', start: -1, duration: 1 }] }).status, 'invalid');
  assert.equal(planBatchTrim({ ...req, clips: [{ id: 'a', start: 0, duration: 1 }, { id: 'a', start: 2, duration: 1 }] }).status, 'invalid');
  assert.equal(planBatchTrim({ ...req, ratio: 1, mode: 'ratio', gap: -1 }).status, 'invalid');
  assert.equal(planBatchTrim({ ...req, keepGaps: 'yes' }).status, 'invalid');
});

test('plan serialization round-trips', () => {
  const plan = planBatchTrim({ clips: baseClips(), selectedIds: ['a'], mode: 'ratio', ratio: 0.5 });
  const json = serializePlan(plan);
  assert.deepEqual(deserializePlan(json), plan);
  assert.deepEqual(deserializePlan(plan), plan);
  assert.throws(() => deserializePlan('{"operation":"other"}'), /Invalid plan payload/);
});

test('recipe round-trips to identical plan', () => {
  const req = { clips: baseClips(), selectedIds: ['a', 'b'], mode: 'target', targetDuration: 2 };
  const recipe = toRecipe(req);
  assert.equal(recipe.schema, RECIPE_SCHEMA);
  assert.equal(recipe.operation, OPERATION);
  assert.deepEqual(planBatchTrim(fromRecipe(recipe)), planBatchTrim(req));
  assert.throws(() => fromRecipe({ schema: 'x', operation: OPERATION }), /Unsupported recipe/);
  assert.throws(() => toRecipe({ clips: [] }), /Invalid request/);
});

test('request is not mutated', () => {
  const req = { clips: baseClips(), selectedIds: ['a'], mode: 'target', targetDuration: 2 };
  const snapshot = structuredClone(req);
  planBatchTrim(req);
  assert.deepEqual(req, snapshot);
});
