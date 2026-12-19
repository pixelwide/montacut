import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCandidates, createState, setSelected, toggleCandidate, selectAll, clearSelection,
  selectRange, applyTrim, undoTrim, serializeState, deserializeState, runRecipe,
} from '../src/modules/silence-trim-ui.mjs';

const silence = (start, end, level = -40) => ({ start, end, level });
const base = () => createState(
  [silence(1, 3), silence(5, 7, -20), silence(8, 12, -50)],
  { clipStart: 0, clipEnd: 13, minDuration: 1, padding: 0.25, mergeGap: 0 },
);

test('detectCandidates applies padding, minDuration, and level filter', () => {
  const cs = detectCandidates([silence(1, 3, -40), silence(4, 4.4, -40), silence(6, 9, -40)],
    { clipStart: 0, clipEnd: 10, minDuration: 1, padding: 0.25, maxLevel: -30 });
  assert.deepEqual(cs.map(({ start, end }) => [start, end]), [[1.25, 2.75], [6.25, 8.75]]);
  assert.equal(cs[0].id, 's1');
  assert.equal(cs.every((c) => c.selected === false), true);
});

test('padding can be asymmetric and defaults to zero', () => {
  const cs = detectCandidates([silence(2, 6)], { clipStart: 0, clipEnd: 10, padding: { start: 0.5, end: 1 } });
  assert.deepEqual([cs[0].start, cs[0].end], [2.5, 5]);
  const plain = detectCandidates([silence(2, 6)], { clipStart: 0, clipEnd: 10 });
  assert.deepEqual([plain[0].start, plain[0].end], [2, 6]);
});

test('adjacent candidates merge within mergeGap and keep max level', () => {
  const cs = detectCandidates([silence(0, 2, -50), silence(2.5, 4, -30), silence(8, 9, -50)],
    { clipStart: 0, clipEnd: 10, mergeGap: 0.6 });
  assert.equal(cs.length, 2);
  assert.deepEqual([cs[0].start, cs[0].end, cs[0].level], [0, 4, -30]);
  assert.deepEqual([cs[1].start, cs[1].end], [8, 9]);
});

test('overlapping input silences merge before padding and clamping', () => {
  const cs = detectCandidates([silence(3, 7), silence(5, 9), silence(0, 0.5)],
    { clipStart: 1, clipEnd: 8, padding: 0.5 });
  assert.deepEqual(cs.map(({ start, end }) => [start, end]), [[3.5, 8]]);
});

test('candidates clamp to clip bounds and fully clipped ones drop', () => {
  const cs = detectCandidates([silence(0, 1), silence(9, 12), silence(4, 6)],
    { clipStart: 2, clipEnd: 10, minDuration: 0.5 });
  assert.deepEqual(cs.map(({ start, end }) => [start, end]), [[4, 6], [9, 10]]);
});

test('empty silence list and clip inference', () => {
  const st = createState([], {});
  assert.deepEqual(st.clip, { start: 0, end: 0 });
  assert.deepEqual(st.candidates, []);
  const r = applyTrim(st);
  assert.deepEqual(r.kept, []);
  assert.equal(r.saved, 0);
});

test('whole clip silence yields empty kept list when selected', () => {
  const st = selectAll(createState([silence(0, 10)], { clipStart: 0, clipEnd: 10 }));
  const r = applyTrim(st);
  assert.deepEqual(r.removed, [{ start: 0, end: 10 }]);
  assert.deepEqual(r.kept, []);
  assert.equal(r.saved, 10);
  assert.equal(r.afterDuration, 0);
});

test('invalid negative or NaN inputs are rejected with codes', () => {
  const bad = [
    [[silence(-1, 2)], 'INVALID_SILENCE'],
    [[silence(1, 2, NaN)], 'INVALID_SILENCE'],
    [[{ start: NaN, end: 2 }], 'INVALID_SILENCE'],
    [[silence(3, 3)], 'INVALID_SILENCE'],
    [[silence(4, 2)], 'INVALID_SILENCE'],
  ];
  for (const [silences, code] of bad) {
    assert.throws(() => detectCandidates(silences), (e) => e.code === code);
  }
  assert.throws(() => detectCandidates('nope'), (e) => e.code === 'INVALID_INPUT');
  assert.throws(() => detectCandidates([silence(0, 1)], { minDuration: -1 }), (e) => e.code === 'INVALID_OPTION');
  assert.throws(() => detectCandidates([silence(0, 1)], { padding: NaN }), (e) => e.code === 'INVALID_OPTION');
  assert.throws(() => detectCandidates([silence(0, 1)], { clipStart: 5, clipEnd: 1 }), (e) => e.code === 'INVALID_CLIP');
});

test('selection toggles, select all, clear, and unknown id error', () => {
  let st = base();
  assert.equal(st.candidates.length, 3);
  st = toggleCandidate(st, 's2');
  assert.deepEqual(st.candidates.map((c) => c.selected), [false, true, false]);
  st = toggleCandidate(st, 's2');
  assert.deepEqual(st.candidates.map((c) => c.selected), [false, false, false]);
  st = setSelected(st, ['s1', 's3']);
  assert.deepEqual(st.candidates.map((c) => c.selected), [true, false, true]);
  st = setSelected(st, ['s1'], false);
  assert.deepEqual(st.candidates.map((c) => c.selected), [false, false, true]);
  st = selectRange(st, 0, 4);
  assert.deepEqual(st.candidates.map((c) => c.selected), [true, false, true]);
  assert.deepEqual(clearSelection(st).candidates.map((c) => c.selected), [false, false, false]);
  assert.deepEqual(selectAll(st).candidates.map((c) => c.selected), [true, true, true]);
  assert.throws(() => toggleCandidate(st, 'zzz'), (e) => e.code === 'UNKNOWN_CANDIDATE');
});

test('mutators are immutable', () => {
  const st = base();
  const snap = JSON.stringify(st);
  selectAll(st);
  setSelected(st, ['s1']);
  applyTrim(selectAll(st));
  assert.equal(JSON.stringify(st), snap);
});

test('applyTrim computes kept intervals, saved time, and out mapping', () => {
  let st = base();
  st = setSelected(st, ['s1', 's3']);
  const r = applyTrim(st);
  assert.equal(r.beforeDuration, 13);
  assert.deepEqual(r.removed, [{ start: 1.25, end: 2.75 }, { start: 8.25, end: 11.75 }]);
  assert.equal(r.saved, 5);
  assert.equal(r.afterDuration, 8);
  assert.deepEqual(r.kept, [
    { start: 0, end: 1.25, outStart: 0, outEnd: 1.25 },
    { start: 2.75, end: 8.25, outStart: 1.25, outEnd: 6.75 },
    { start: 11.75, end: 13, outStart: 6.75, outEnd: 8 },
  ]);
});

test('applyTrim with no selection keeps whole clip and saves nothing', () => {
  const r = applyTrim(base());
  assert.deepEqual(r.removed, []);
  assert.deepEqual(r.kept, [{ start: 0, end: 13, outStart: 0, outEnd: 13 }]);
  assert.equal(r.saved, 0);
  assert.equal(r.afterDuration, 13);
});

test('applyTrim respects custom bounds and clips selected candidates', () => {
  const st = selectAll(base());
  const r = applyTrim(st, { clipStart: 2, clipEnd: 9 });
  assert.deepEqual(r.removed, [{ start: 2, end: 2.75 }, { start: 5.25, end: 6.75 }, { start: 8.25, end: 9 }]);
  assert.equal(r.saved, 3);
  assert.equal(r.afterDuration, 4);
});

test('undoTrim restores selection state from inverse', () => {
  const st = setSelected(base(), ['s2']);
  const r = applyTrim(st);
  const restored = undoTrim(r);
  assert.deepEqual(restored, st);
  assert.throws(() => undoTrim({}), (e) => e.code === 'NO_INVERSE');
});

test('serializeState / deserializeState round trip and validation', () => {
  const st = selectAll(base());
  const json = serializeState(st);
  assert.deepEqual(deserializeState(json), st);
  assert.throws(() => deserializeState('{bad'), (e) => e.code === 'INVALID_STATE');
  const broken = JSON.parse(json);
  broken.candidates[0].start = -1;
  assert.throws(() => deserializeState(JSON.stringify(broken)), (e) => e.code === 'INVALID_STATE');
});

test('runRecipe drives selection and apply for AI/API use', () => {
  const out = runRecipe(base(), [
    { op: 'select', ids: ['s1'] },
    { op: 'selectRange', start: 8, end: 9 },
    { op: 'apply' },
  ]);
  assert.deepEqual(out.state.candidates.map((c) => c.selected), [true, false, true]);
  assert.equal(out.applied.length, 1);
  assert.equal(out.applied[0].saved, 5);
  assert.throws(() => runRecipe(base(), [{ op: 'nope' }]), (e) => e.code === 'UNKNOWN_OP');
  assert.throws(() => runRecipe(base(), 'x'), (e) => e.code === 'INVALID_RECIPE');
});
