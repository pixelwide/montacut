import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SpeedError, RECIPES, PITCH_KEEP, SPEED_BANDS, assertSpeed, speedBand, bandRange,
  recommendedPitchKeep, createState, setClipSpeed, setPitchKeep, applyBatch,
  getUndoDiff, canUndo, undo, serializeSetting, parseSetting, serializeState,
  deserializeState, applyRecipe, applyRecipes,
} from '../src/modules/monta-clip-speed-pitch-keep-ui-prep.mjs';

const CLIPS = [
  { id: 'c1', speed: 1, pitchKeep: false },
  { id: 'c2', speed: 0.5, pitchKeep: true },
  { id: 'c3', speed: 2, pitchKeep: true, locked: true },
  { id: 'c4', speed: 4, pitchKeep: false },
];
const rejects = (fn, code) => assert.throws(fn, (e) => e instanceof SpeedError && e.code === code);
const rejectsAll = (pairs) => pairs.forEach(([fn, code]) => rejects(fn, code));
const clip = (s, id) => s.clips.find((c) => c.id === id);
const speeds = (s) => s.clips.map((c) => [c.id, c.speed, c.pitchKeep]);

test('speed bounds 0.1..8, bands, recommended pitch keep', () => {
  assert.deepEqual([assertSpeed(0.1), assertSpeed(8)], [0.1, 8]);
  rejectsAll([[() => assertSpeed(0.09), 'SPEED_OUT_OF_RANGE'], [() => assertSpeed(8.01), 'SPEED_OUT_OF_RANGE'], [() => assertSpeed(0), 'SPEED_OUT_OF_RANGE'], [() => assertSpeed(-1), 'SPEED_OUT_OF_RANGE']]);
  rejectsAll([[() => assertSpeed(NaN), 'INVALID_SPEED'], [() => assertSpeed(Infinity), 'INVALID_SPEED'], [() => assertSpeed('2'), 'INVALID_SPEED']]);
  const s0 = createState(CLIPS);
  rejectsAll([[() => setClipSpeed(s0, 'c1', { speed: 9, pitchKeep: true }), 'SPEED_OUT_OF_RANGE'], [() => setClipSpeed(s0, 'c1', { speed: 1, pitchKeep: 'yes' }), 'INVALID_PITCH_KEEP'], [() => setClipSpeed(s0, 'c1', null), 'INVALID_CHANGE']]);
  assert.deepEqual(SPEED_BANDS.map((b) => b.id), ['slow', 'normal', 'fast']);
  assert.deepEqual([0.1, 0.999, 1, 1.001, 8].map(speedBand), ['slow', 'slow', 'normal', 'fast', 'fast']);
  assert.deepEqual(bandRange('fast'), { id: 'fast', min: 1, max: 8, minExclusive: true });
  rejects(() => bandRange('warp'), 'INVALID_SCOPE');
  assert.deepEqual([0.5, 1, 2].map(recommendedPitchKeep), [true, false, true]);
});
test('state defaults and clip validation', () => {
  const s = createState([{ id: 'a' }, { id: 'b', speed: 2, pitchKeep: true, locked: true }]);
  assert.deepEqual(clip(s, 'a'), { id: 'a', speed: 1, pitchKeep: false, locked: false });
  assert.equal(clip(s, 'b').pitchKeep, true);
  rejectsAll([[() => createState([{ id: 'a' }, { id: 'a' }]), 'DUPLICATE_CLIP_ID'], [() => createState([{ id: '' }]), 'INVALID_CLIP_ID'], [() => createState([{ id: 'a', speed: 0.05 }]), 'SPEED_OUT_OF_RANGE'], [() => createState([{ id: 'a', pitchKeep: 1 }]), 'INVALID_PITCH_KEEP']]);
  rejectsAll([[() => createState([{ id: 'a', locked: 'no' }]), 'INVALID_LOCKED'], [() => createState('nope'), 'INVALID_CLIPS'], [() => setClipSpeed(s, 'zz', { speed: 2 }), 'UNKNOWN_CLIP']]);
});
test('single edit: speed+pitchKeep diff, locked rejects, toggle keeps speed', () => {
  const s0 = createState(CLIPS);
  const s1 = setClipSpeed(s0, 'c1', { speed: 1.5, pitchKeep: PITCH_KEEP.PRESERVE });
  assert.deepEqual([clip(s1, 'c1').speed, clip(s1, 'c1').pitchKeep, clip(s0, 'c1').speed, s0.history.length], [1.5, true, 1, 0]);
  assert.equal(canUndo(s1), true);
  assert.deepEqual(getUndoDiff(s1), { changes: [{ id: 'c1', before: { speed: 1, pitchKeep: false }, after: { speed: 1.5, pitchKeep: true } }], skipped: [] });
  assert.equal(getUndoDiff(s0), null);
  const noop = setClipSpeed(s1, 'c1', { speed: 1.5, pitchKeep: true });
  assert.deepEqual([noop, noop.history.length], [s1, 1]);
  rejectsAll([[() => setClipSpeed(s0, 'c3', { speed: 3 }), 'LOCKED_CLIP'], [() => setPitchKeep(s0, 'c3', false), 'LOCKED_CLIP'], [() => setPitchKeep(s0, 'c4', 'no'), 'INVALID_PITCH_KEEP']]);
  const toggled = setPitchKeep(s0, 'c4', true);
  assert.deepEqual([clip(toggled, 'c4').speed, clip(toggled, 'c4').pitchKeep], [4, true]);
  assert.deepEqual(getUndoDiff(toggled).changes[0].before, { speed: 4, pitchKeep: false });
});
test('batch apply excludes locked clips and reports skipped', () => {
  const s0 = createState(CLIPS);
  const s1 = applyBatch(s0, { speed: 1.25, pitchKeep: true });
  assert.deepEqual(speeds(s1), [['c1', 1.25, true], ['c2', 1.25, true], ['c3', 2, true], ['c4', 1.25, true]]);
  const diff = getUndoDiff(s1);
  assert.deepEqual(diff.changes.map((c) => c.id), ['c1', 'c2', 'c4']);
  assert.deepEqual(diff.skipped, [{ id: 'c3', reason: 'locked' }]);
  assert.equal(speeds(s0)[0][1], 1, 'input state untouched');
  const allLocked = applyBatch(createState([{ id: 'x', locked: true }]), { speed: 2 });
  assert.deepEqual(getUndoDiff(allLocked), { changes: [], skipped: [{ id: 'x', reason: 'locked' }] });
});
test('batch scope selects by band, speed range, or clipIds', () => {
  const s0 = createState(CLIPS);
  const speedsOf = (op) => applyBatch(s0, op).clips.map((c) => c.speed);
  assert.deepEqual(speedsOf({ speed: 1, pitchKeep: false, scope: { band: 'fast' } }), [1, 0.5, 2, 1]);
  assert.deepEqual(speedsOf({ speed: 3, scope: { band: 'slow' } }), [1, 3, 2, 4]);
  assert.deepEqual(speedsOf({ speed: 1, scope: { minSpeed: 0.5, maxSpeed: 2 } }), [1, 1, 2, 4]);
  const byIds = applyBatch(s0, { speed: 0.75, pitchKeep: true, scope: { clipIds: ['c1', 'c4'] } });
  assert.deepEqual(speeds(byIds), [['c1', 0.75, true], ['c2', 0.5, true], ['c3', 2, true], ['c4', 0.75, true]]);
});
test('invalid batch scope and speed are rejected', () => {
  const s0 = createState(CLIPS);
  rejectsAll([[() => applyBatch(s0, { speed: 9 }), 'SPEED_OUT_OF_RANGE'], [() => applyBatch(s0, { speed: 1, pitchKeep: 'x' }), 'INVALID_PITCH_KEEP'], [() => applyBatch(s0, { speed: 1, scope: {} }), 'INVALID_SCOPE']]);
  rejectsAll([[() => applyBatch(s0, { speed: 1, scope: { band: 'slow', clipIds: ['c1'] } }), 'INVALID_SCOPE'], [() => applyBatch(s0, { speed: 1, scope: { clipIds: [] } }), 'INVALID_SCOPE'], [() => applyBatch(s0, { speed: 1, scope: { clipIds: ['nope'] } }), 'UNKNOWN_CLIP']]);
  rejectsAll([[() => applyBatch(s0, { speed: 1, scope: { band: 'warp' } }), 'INVALID_SCOPE'], [() => applyBatch(s0, { speed: 1, scope: { minSpeed: 4, maxSpeed: 2 } }), 'INVALID_SCOPE'], [() => applyBatch(s0, { speed: 1, scope: { minSpeed: 0.01 } }), 'SPEED_OUT_OF_RANGE']]);
  rejectsAll([[() => applyBatch(s0, null), 'INVALID_BATCH'], [() => applyBatch(null, { speed: 1 }), 'INVALID_STATE']]);
});
test('undo restores prior values and pops history', () => {
  const s0 = createState(CLIPS);
  const s1 = setClipSpeed(s0, 'c1', { speed: 2, pitchKeep: true });
  const s2 = applyBatch(s1, { speed: 0.5, pitchKeep: false, scope: { clipIds: ['c1', 'c2'] } });
  assert.deepEqual(speeds(s2), [['c1', 0.5, false], ['c2', 0.5, false], ['c3', 2, true], ['c4', 4, false]]);
  const back1 = undo(s2);
  assert.deepEqual(speeds(back1), [['c1', 2, true], ['c2', 0.5, true], ['c3', 2, true], ['c4', 4, false]]);
  const back0 = undo(back1);
  assert.deepEqual([speeds(back0), canUndo(back0)], [speeds(s0), false]);
  rejects(() => undo(back0), 'NO_UNDO');
});
test('pitch-keep setting serialization round-trips and validates', () => {
  const json = serializeSetting({ speed: 1.5, pitchKeep: true });
  assert.equal(json, '{"speed":1.5,"pitchKeep":true}');
  assert.deepEqual([parseSetting(json), parseSetting({ speed: 0.1, pitchKeep: false })], [{ speed: 1.5, pitchKeep: true }, { speed: 0.1, pitchKeep: false }]);
  rejectsAll([[() => serializeSetting({ speed: 1, pitchKeep: 'yes' }), 'INVALID_PITCH_KEEP'], [() => serializeSetting({ speed: 12, pitchKeep: true }), 'SPEED_OUT_OF_RANGE'], [() => parseSetting('{bad'), 'INVALID_JSON']]);
  rejectsAll([[() => parseSetting('{"speed":1}'), 'INVALID_PITCH_KEEP'], [() => parseSetting('{"speed":1,"pitchKeep":true,"extra":1}'), 'INVALID_SETTING'], [() => parseSetting('[]'), 'INVALID_SETTING']]);
});
test('state serialization round-trips clips and undo diff', () => {
  const s1 = applyBatch(createState(CLIPS), { speed: 1.5, pitchKeep: true, scope: { clipIds: ['c1', 'c2'] } });
  const restored = deserializeState(serializeState(s1));
  assert.deepEqual(restored, s1);
  assert.deepEqual(speeds(undo(restored)), speeds(createState(CLIPS)));
  const ghost = { id: 'ghost', before: { speed: 1, pitchKeep: true }, after: { speed: 2, pitchKeep: true } };
  rejectsAll([[() => deserializeState('nope'), 'INVALID_JSON'], [() => deserializeState({ version: 2, clips: [], history: [] }), 'UNSUPPORTED_VERSION'], [() => deserializeState({ version: 1, clips: [], history: 'x' }), 'INVALID_STATE']]);
  rejectsAll([[() => deserializeState({ version: 1, clips: CLIPS, history: [{ changes: [ghost], skipped: [] }] }), 'INVALID_STATE'], [() => deserializeState({ version: 1, clips: CLIPS, history: [{ changes: [], skipped: [{ id: 'c1', reason: 'other' }] }] }), 'INVALID_STATE']]);
});
test('AI recipes drive the same operations', () => {
  const s0 = createState(CLIPS);
  const s1 = applyRecipes(s0, [RECIPES.setSpeed('c1', 2.5, true), RECIPES.setPitchKeep('c2', false), RECIPES.applyBatch(0.5, true, { band: 'fast' })]);
  assert.deepEqual(speeds(s1), [['c1', 0.5, true], ['c2', 0.5, false], ['c3', 2, true], ['c4', 0.5, true]]);
  const s2 = applyRecipe(s1, RECIPES.undo());
  assert.deepEqual(speeds(s2), [['c1', 2.5, true], ['c2', 0.5, false], ['c3', 2, true], ['c4', 4, false]]);
  assert.equal(s2.history.length, 2);
  rejectsAll([[() => applyRecipe(s1, { op: 'warp' }), 'UNKNOWN_RECIPE'], [() => applyRecipe(s1, null), 'INVALID_RECIPE'], [() => applyRecipes(s1, 'x'), 'INVALID_RECIPE']]);
});
