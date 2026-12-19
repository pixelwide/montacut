import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clone, validateState, totalLength, normalizeRange, snapRange, createRange,
  liftRange, extractRange, keepOnlyRange, serializeState, deserializeState, undo, runRecipe,
} from '../src/modules/range-lift-extract-ui.mjs';

const makeState = () => ({
  tracks: [
    { id: 'v1', clips: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 10, end: 30 }, { id: 'c', start: 30, end: 40 }] },
    { id: 'a1', clips: [{ id: 'm', start: 0, end: 40 }] },
  ],
});
const spanState = (extra = {}) => ({
  tracks: [
    { id: 'v1', ...extra, clips: [{ id: 'a', start: 0, end: 40, linkId: 'L' }] },
    { id: 'a1', clips: [{ id: 'm', start: 0, end: 40, linkId: 'L' }] },
  ],
});
const codeOf = (fn, code) => assert.throws(fn, (e) => e.code === code);

test('normalizeRange: reversed corrected, empty/short/invalid rejected', () => {
  assert.deepEqual(normalizeRange(30, 10), { start: 10, end: 30 });
  assert.deepEqual(normalizeRange(5, 5 + 2, { minLength: 2 }), { start: 5, end: 7 });
  codeOf(() => normalizeRange(10, 10), 'EMPTY_RANGE');
  codeOf(() => normalizeRange(0, 3, { minLength: 5 }), 'EMPTY_RANGE');
  codeOf(() => normalizeRange(-1, 5), 'INVALID_FRAME');
  codeOf(() => normalizeRange(0, 5.5), 'INVALID_FRAME');
  codeOf(() => normalizeRange(0, 5, { minLength: 0 }), 'INVALID_RANGE');
});

test('snapRange/createRange snap to clip boundaries with tolerance and fallback', () => {
  const s = makeState();
  assert.deepEqual(snapRange({ start: 12, end: 27 }, s), { start: 10, end: 30 });
  assert.deepEqual(createRange(12, 27, { snap: s, tolerance: 2 }), { start: 10, end: 27 });
  assert.deepEqual(createRange(9, 11, { snap: s }), { start: 9, end: 11 }); // collapse falls back
  assert.deepEqual(createRange(27, 12, { snap: s }), { start: 10, end: 30 });
  assert.deepEqual(snapRange({ start: 0, end: 40 }, { tracks: [] }), { start: 0, end: 40 });
});

test('lift: split/trim/remove, trailing clips stay, gap reported', () => {
  const s = makeState();
  const r = liftRange(s, { start: 5, end: 25 });
  const v1 = r.state.tracks[0].clips;
  assert.deepEqual(v1.map((c) => [c.id, c.start, c.end]), [['a', 0, 5], ['b', 25, 30], ['c', 30, 40]]);
  const a1 = r.state.tracks[1].clips;
  assert.equal(a1.length, 2);
  assert.deepEqual([a1[0].start, a1[0].end], [0, 5]);
  assert.deepEqual([a1[1].start, a1[1].end], [25, 40]);
  assert.notEqual(a1[1].id, 'm');
  assert.equal(r.beforeLength, 40);
  assert.equal(r.afterLength, 40);
  assert.deepEqual(r.gap, { start: 5, end: 25 });
  assert.deepEqual(r.affected.map((x) => [x.clipId, x.action]), [
    ['a', 'trimmed'], ['b', 'trimmed'], ['m', 'split'],
  ]);
  assert.deepEqual(s, makeState(), 'input state not mutated');
});

test('lift: whole range and out-of-range', () => {
  const r = liftRange(makeState(), { start: 0, end: 40 });
  assert.equal(r.state.tracks.every((t) => t.clips.length === 0), true);
  assert.equal(r.afterLength, 0);
  assert.deepEqual(r.gap, { start: 0, end: 40 });
  const far = liftRange(makeState(), { start: 50, end: 60 });
  assert.deepEqual(far.affected, []);
  assert.equal(far.afterLength, 40);
});

test('extract: ripple shifts trailing clips and closes gap', () => {
  const r = extractRange(makeState(), { start: 5, end: 25 });
  const v1 = r.state.tracks[0].clips;
  assert.deepEqual(v1.map((c) => [c.id, c.start, c.end]), [['a', 0, 5], ['b', 5, 10], ['c', 10, 20]]);
  const a1 = r.state.tracks[1].clips;
  assert.deepEqual(a1.map((c) => [c.start, c.end]), [[0, 5], [5, 20]]);
  assert.equal(r.beforeLength, 40);
  assert.equal(r.afterLength, 20);
  const c = r.affected.find((x) => x.clipId === 'c');
  assert.deepEqual([c.action, c.from, c.to], ['shifted', { start: 30, end: 40 }, { start: 10, end: 20 }]);
});

test('extract: whole range, exact-edge clips', () => {
  const r = extractRange(makeState(), { start: 0, end: 40 });
  assert.equal(r.afterLength, 0);
  const edge = extractRange({ tracks: [{ id: 't', clips: [{ id: 'x', start: 0, end: 10 }] }] }, { start: 10, end: 20 });
  assert.deepEqual(edge.affected, []);
  assert.deepEqual(edge.state.tracks[0].clips[0], { id: 'x', start: 0, end: 10 });
});

test('extract: locked track reject/skip', () => {
  const s = makeState();
  s.tracks[0].locked = true;
  codeOf(() => extractRange(s, { start: 5, end: 25 }), 'LOCKED_TRACK');
  const r = extractRange(s, { start: 5, end: 25 }, { lockedPolicy: 'skip' });
  assert.deepEqual(r.state.tracks[0].clips, makeState().tracks[0].clips);
  assert.deepEqual(r.state.tracks[1].clips.map((c) => [c.start, c.end]), [[0, 5], [5, 20]]);
  codeOf(() => extractRange(s, { start: 5, end: 25 }, { lockedPolicy: 'bogus' }), 'INVALID_OPTION');
});

test('extract: linked clips reject/skip', () => {
  const s = spanState();
  codeOf(() => extractRange(s, { start: 5, end: 25 }), 'LINKED_CLIP');
  const r = extractRange(s, { start: 5, end: 25 }, { linkedPolicy: 'skip' });
  assert.deepEqual(r.state, s);
  assert.deepEqual(r.affected, []);
  assert.equal(r.afterLength, 40);
  codeOf(() => extractRange(s, { start: 5, end: 25 }, { linkedPolicy: 'bad' }), 'INVALID_OPTION');
  const both = extractRange(spanState(), { start: 5, end: 25 }, { lockedPolicy: 'skip', linkedPolicy: 'skip' });
  assert.equal(both.afterLength, 40);
});

test('keepOnly: trim both sides, drop outside, shift to 0', () => {
  const r = keepOnlyRange(makeState(), { start: 5, end: 25 });
  const v1 = r.state.tracks[0].clips;
  assert.deepEqual(v1.map((c) => [c.id, c.start, c.end]), [['a', 0, 5], ['b', 5, 20]]);
  const a1 = r.state.tracks[1].clips;
  assert.deepEqual(a1.map((c) => [c.start, c.end]), [[0, 20]]);
  assert.equal(r.afterLength, 20);
  assert.equal(r.affected.length, 4);
  const all = keepOnlyRange(makeState(), { start: 0, end: 40 });
  assert.equal(all.afterLength, 40);
  assert.deepEqual(all.affected, []);
  assert.deepEqual(all.state, makeState());
});

test('edge cases: no tracks, invalid frames, empty clips', () => {
  codeOf(() => liftRange({ tracks: [] }, { start: 0, end: 5 }), 'NO_TRACKS');
  codeOf(() => liftRange(makeState(), { start: 5, end: 5 }), 'EMPTY_RANGE');
  codeOf(() => liftRange(makeState(), { start: -1, end: 5 }), 'INVALID_FRAME');
  codeOf(() => liftRange(makeState(), { start: 0, end: 'x' }), 'INVALID_FRAME');
  const empty = extractRange({ tracks: [{ id: 't', clips: [] }] }, { start: 0, end: 5 });
  assert.equal(empty.beforeLength, 0);
  assert.equal(empty.afterLength, 0);
});

test('serialize/deserialize round-trip and validation', () => {
  const s = makeState();
  const text = serializeState(s);
  assert.deepEqual(deserializeState(text), s);
  codeOf(() => deserializeState('{bad'), 'INVALID_STATE');
  codeOf(() => deserializeState(JSON.stringify({ tracks: [{ id: 't', clips: [{ id: 'x', start: 5, end: 5 }] }] })), 'INVALID_CLIP');
  codeOf(() => deserializeState(JSON.stringify({ tracks: [{ id: 't', clips: [] }, { id: 't', clips: [] }] })), 'INVALID_STATE');
  codeOf(() => validateState({ tracks: [{ id: 't', clips: [{ id: 'x', start: 0, end: 5 }, { id: 'x', start: 6, end: 9 }] }] }), 'INVALID_CLIP');
});

test('undo restores state after each op', () => {
  const s = makeState();
  for (const fn of [liftRange, extractRange, keepOnlyRange]) {
    const r = fn(s, { start: 5, end: 25 });
    assert.deepEqual(undo(r), s);
    assert.notDeepEqual(r.state, s);
  }
  codeOf(() => undo({}), 'NO_INVERSE');
});

test('runRecipe: multi-step, snap, affected aggregation, errors', () => {
  const s = makeState();
  const one = runRecipe(s, [{ op: 'extract', in: 5, out: 25 }]);
  assert.deepEqual(one.state, extractRange(s, { start: 5, end: 25 }).state);
  assert.equal(one.afterLength, 20);
  assert.deepEqual(one.inverse.before, s);

  const two = runRecipe(s, [
    { op: 'lift', range: { start: 5, end: 25 } },
    { op: 'keepOnly', in: 0, out: 10 },
  ]);
  assert.equal(two.results.length, 2);
  assert.equal(two.beforeLength, 40);
  assert.equal(two.afterLength, 5);
  assert.deepEqual(two.state.tracks[0].clips.map((c) => [c.id, c.start, c.end]), [['a', 0, 5]]);
  assert.deepEqual(two.state.tracks[1].clips.map((c) => [c.start, c.end]), [[0, 5]]);
  assert.equal(two.affected.some((x) => x.clipId === 'c' && x.action === 'removed'), true);

  const snapped = runRecipe(s, [{ op: 'lift', in: 12, out: 27, snap: true }]);
  assert.deepEqual(snapped.results[0].range, { start: 10, end: 30 });
  codeOf(() => runRecipe(s, [{ op: 'nope', in: 0, out: 5 }]), 'UNKNOWN_OP');
  codeOf(() => runRecipe(s, []), 'INVALID_RECIPE');
  codeOf(() => runRecipe(s, null), 'INVALID_RECIPE');
  assert.equal(totalLength(s), 40);
  assert.deepEqual(clone(s), makeState());
});
