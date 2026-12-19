import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAlign, computeDistribute, applyMoves, applyUndo,
  serializeState, deserializeState, runRecipe,
} from '../src/modules/clip-align-distribute-ui.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
const clip = (id, trackId, start, duration, extra = {}) => ({ id, trackId, start, duration, ...extra });

test('align start to first clip keeps first fixed and aligns starts', () => {
  const clips = [clip('a', 't1', 10, 5), clip('b', 't2', 30, 3), clip('c', 't3', 50, 8)];
  const r = computeAlign({ clips, mode: 'start', reference: 'first' });
  assert.equal(r.anchor, 10);
  assert.equal(r.accepted, true);
  assert.deepEqual(r.moves.map((m) => m.to), [10, 10, 10]);
  assert.deepEqual(r.moves.map((m) => m.delta), [0, -20, -40]);
});

test('align end to last clip anchors at last end and detects same-track overlap', () => {
  const clips = [clip('a', 't1', 0, 10), clip('b', 't1', 30, 4), clip('c', 't2', 50, 6)];
  const r = computeAlign({ clips, mode: 'end', reference: 'last' });
  assert.equal(r.anchor, 56);
  assert.deepEqual(r.moves.map((m) => m.to), [46, 52, 50]);
  assert.equal(r.overlaps.length, 1);
  assert.deepEqual(r.overlaps[0], { trackId: 't1', a: 'a', b: 'b', amount: 4 });
  assert.equal(r.accepted, false);
  assert.equal(r.warnings[0].code, 'overlap');
});

test('overlap warn policy accepts and reports warnings', () => {
  const clips = [clip('a', 't1', 0, 10), clip('b', 't1', 30, 4)];
  const r = computeAlign({ clips, mode: 'end', reference: 'last', overlap: 'warn' });
  assert.equal(r.accepted, true);
  assert.equal(r.warnings.some((w) => w.code === 'overlap'), true);
});

test('align center to playhead and end to selection range boundaries', () => {
  const clips = [clip('a', 't1', 0, 10), clip('b', 't2', 20, 4)];
  const center = computeAlign({ clips, mode: 'center', reference: 'playhead', playhead: 100 });
  assert.deepEqual(center.moves.map((m) => m.to), [95, 98]);
  const start = computeAlign({ clips, mode: 'start', reference: 'selection-start', range: { start: 5, end: 40 } });
  assert.deepEqual(start.moves.map((m) => m.to), [5, 5]);
  const end = computeAlign({ clips, mode: 'end', reference: 'selection-end', range: { start: 5, end: 40 } });
  assert.deepEqual(end.moves.map((m) => m.to), [30, 36]);
});

test('align rejects unknown reference/mode and missing playhead', () => {
  const clips = [clip('a', 't1', 0, 10)];
  assert.throws(() => computeAlign({ clips, reference: 'nope' }), /unknown reference/);
  assert.throws(() => computeAlign({ clips, mode: 'nope' }), /unknown align mode/);
  assert.throws(() => computeAlign({ clips, reference: 'playhead' }), /playhead/);
});

test('distribute equal spacing fills range with equal gaps', () => {
  const clips = [clip('a', 't1', 0, 4), clip('b', 't2', 12, 4), clip('c', 't3', 30, 4)];
  const r = computeDistribute({ clips, mode: 'equal', range: { start: 0, end: 30 } });
  // total duration 12, span 30, gap 9
  near(r.gap, 9);
  assert.deepEqual(r.moves.map((m) => m.to), [0, 13, 26]);
  assert.equal(r.accepted, true);
  assert.equal(r.noop, false);
  assert.equal(r.undo.clips.find((u) => u.id === 'c').start, 30);
});

test('distribute equal with two clips is a no-op', () => {
  const clips = [clip('a', 't1', 0, 4), clip('b', 't2', 12, 4)];
  const r = computeDistribute({ clips, range: { start: 0, end: 30 } });
  assert.equal(r.noop, true);
  assert.deepEqual(r.moves.map((m) => m.to), [0, 12]);
  assert.equal(r.warnings.some((w) => w.code === 'too-few-clips'), true);
});

test('distribute equal overflows when duration sum exceeds range', () => {
  const clips = [clip('a', 't1', 0, 10), clip('b', 't2', 10, 10), clip('c', 't3', 20, 10)];
  const r = computeDistribute({ clips, range: { start: 0, end: 20 } });
  assert.equal(r.gap, 0);
  assert.equal(r.overflowBy, 10);
  assert.deepEqual(r.moves.map((m) => m.to), [0, 10, 20]);
  assert.equal(r.warnings.some((w) => w.code === 'overflow'), true);
});

test('distribute fixed gap works with two clips and warns on overflow', () => {
  const clips = [clip('a', 't1', 0, 4), clip('b', 't2', 12, 4)];
  const r = computeDistribute({ clips, mode: 'fixed', gap: 2, range: { start: 0, end: 20 } });
  assert.deepEqual(r.moves.map((m) => m.to), [0, 6]);
  assert.equal(r.overflowBy, undefined);
  const tight = computeDistribute({ clips, mode: 'fixed', gap: 20, range: { start: 0, end: 20 } });
  assert.deepEqual(tight.moves.map((m) => m.to), [0, 24]);
  assert.equal(tight.overflowBy, 8);
  const single = computeDistribute({ clips: [clips[0]], mode: 'fixed', gap: 2 });
  assert.equal(single.noop, true);
});

test('applyMoves then applyUndo restores positions and preserves extra fields', () => {
  const clips = [clip('a', 't1', 0, 4, { label: 'A' }), clip('b', 't2', 12, 4, { label: 'B' })];
  const r = computeAlign({ clips, mode: 'start', reference: 'selection-start', range: { start: 3, end: 20 } });
  const moved = applyMoves(clips, r);
  assert.deepEqual(moved.map((c) => c.start), [3, 3]);
  assert.equal(moved[0].label, 'A');
  const restored = applyUndo(moved, r.undo);
  assert.deepEqual(restored, clips);
});

test('serializeState/deserializeState round-trips and validates', () => {
  const state = {
    clips: [clip('a', 't1', 0, 4), clip('b', 't2', 12, 4)],
    selectedIds: ['a', 'b'], playhead: 7, range: { start: 0, end: 20 },
  };
  const json = serializeState(state);
  assert.deepEqual(deserializeState(json), state);
  assert.throws(() => deserializeState(JSON.stringify({ ...JSON.parse(json), version: 99 })), /version/);
  assert.throws(() => deserializeState(JSON.stringify({ ...JSON.parse(json), selectedIds: ['zzz'] })), /unknown selected/);
  assert.throws(() => serializeState({ clips: [clip('a', 't1', 0, 4), clip('a', 't2', 1, 1)] }), /duplicate/);
});

test('runRecipe applies accepted edits and keeps state on rejection', () => {
  const state = {
    clips: [clip('a', 't1', 0, 10), clip('b', 't1', 30, 4), clip('c', 't2', 50, 6)],
    selectedIds: ['a', 'b', 'c'], playhead: 0, range: null,
  };
  const rejected = runRecipe(state, { action: 'align', mode: 'end', reference: 'last' });
  assert.equal(rejected.applied, false);
  assert.equal(rejected.state.clips[0].start, 0);
  const aligned = runRecipe({ ...state, selectedIds: ['a', 'c'] }, { action: 'align', mode: 'start', reference: 'playhead', playhead: 5 });
  assert.equal(aligned.applied, true);
  assert.deepEqual(aligned.state.clips.map((c) => c.start), [5, 30, 5]);
  const distributed = runRecipe(
    { ...state, clips: [clip('a', 't1', 0, 4), clip('b', 't2', 10, 4), clip('c', 't3', 20, 4)], range: { start: 0, end: 30 } },
    { action: 'distribute', mode: 'equal' },
  );
  assert.deepEqual(distributed.state.clips.map((c) => c.start), [0, 13, 26]);
  assert.throws(() => runRecipe(state, { action: 'shuffle' }), /unknown recipe action/);
});
