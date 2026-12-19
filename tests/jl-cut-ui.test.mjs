import test from 'node:test';
import assert from 'node:assert/strict';
import {
  J, L, NONE, MIN_DURATION, createState, classifyOffsets, getCut,
  applyCut, releaseCut, invertCut, nudgeCut, timeline, serialize, deserialize,
  resetState, dispatch, applyRecipe,
} from '../src/modules/jl-cut-ui.mjs';
const approx = (a, b, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) <= eps, `expected ${a} ~= ${b}`);
const ok = (r) => { assert.equal(r.ok, true, r.error); return r; };
const base = () => createState([
  { id: 'A', duration: 10, handles: { audioIn: 1, audioOut: 3, videoIn: 2, videoOut: 2 } },
  { id: 'B', duration: 8, handles: { audioIn: 2, audioOut: 2, videoIn: 4, videoOut: 1 } },
  { id: 'C', duration: 6, handles: { audioIn: 1, audioOut: 1, videoIn: 1, videoOut: 1 } },
]);
const roomy = () => createState([
  { id: 'A', duration: 10, handles: { audioIn: 100, audioOut: 100, videoIn: 100, videoOut: 100 } },
  { id: 'B', duration: 8, handles: { audioIn: 100, audioOut: 100, videoIn: 100, videoOut: 100 } },
  { id: 'C', duration: 6, handles: { audioIn: 100, audioOut: 100, videoIn: 100, videoOut: 100 } },
]);
test('createState validates and normalizes clips', () => {
  const s = createState([{ id: 'x', duration: 2 }, { id: 'y', duration: 3, handles: { audioIn: 1 } }]);
  assert.deepEqual(s.clips[0].handles, { audioIn: 0, audioOut: 0, videoIn: 0, videoOut: 0 });
  assert.equal(s.clips[1].handles.audioIn, 1);
  assert.deepEqual(s.cuts, {});
  assert.throws(() => createState([{ id: 'x', duration: 2 }]), /at least 2/);
  assert.throws(() => createState([{ id: 'x', duration: 2 }, { id: 'x', duration: 2 }]), /duplicate/);
  assert.throws(() => createState([{ id: 'x', duration: 0 }, { id: 'y', duration: 2 }]), /duration/);
  assert.throws(() => createState([{ id: 'x', duration: 2, handles: { audioIn: -1 } }, { id: 'y', duration: 2 }]), /handle/);
});
test('sign convention: J (audio first) and L (video first)', () => {
  assert.equal(classifyOffsets(-1, 0), J);
  assert.equal(classifyOffsets(0, -1), L);
  assert.equal(classifyOffsets(0.5, 0.5), NONE);
  assert.throws(() => classifyOffsets(NaN, 0), /invalid-offset/);
  const j = ok(applyCut(base(), 'A', 'B', { audioOffset: -1.5, videoOffset: 0 }));
  assert.equal(j.cut.type, J);
  assert.equal(j.cut.nominal, 10);
  assert.equal(j.cut.audioCut, 8.5);
  assert.equal(j.cut.videoCut, 10);
  assert.equal(j.clamped, false);
  const l = ok(applyCut(base(), 'A', 'B', { audioOffset: 1, videoOffset: -1 }));
  assert.equal(l.cut.type, L);
  assert.equal(l.cut.audioCut, 11);
  assert.equal(l.cut.videoCut, 9);
});
test('clamps offsets by source handles and reports clamped', () => {
  let r = ok(applyCut(base(), 'A', 'B', { audioOffset: -99, videoOffset: 0 }));
  assert.equal(r.clamped, true);
  assert.equal(r.cut.audioOffset, -2); // B.audioIn
  r = ok(applyCut(base(), 'A', 'B', { audioOffset: 99, videoOffset: 0 }));
  assert.equal(r.cut.audioOffset, 3); // A.audioOut
  r = ok(applyCut(base(), 'A', 'B', { audioOffset: 0, videoOffset: -99 }));
  assert.equal(r.cut.videoOffset, -4); // B.videoIn
  r = ok(applyCut(base(), 'A', 'B', { audioOffset: 0, videoOffset: 99 }));
  assert.equal(r.cut.videoOffset, 2); // A.videoOut
});
test('clamps by adjacent clip length and prevents boundary overlap', () => {
  let r = ok(applyCut(roomy(), 'A', 'B', { audioOffset: -99, videoOffset: 0 }));
  approx(r.cut.audioOffset, -(10 - MIN_DURATION));
  assert.equal(r.cut.type, J);
  let tl = timeline(r.state);
  approx(tl.clips[0].audio.end - tl.clips[0].audio.start, MIN_DURATION);
  r = ok(applyCut(roomy(), 'A', 'B', { audioOffset: 99, videoOffset: 0 }));
  approx(r.cut.audioOffset, 8 - MIN_DURATION);
  let s = ok(applyCut(roomy(), 'A', 'B', { audioOffset: 6, videoOffset: 0 })).state;
  const r2 = ok(applyCut(s, 'B', 'C', { audioOffset: -99, videoOffset: 0 }));
  approx(r2.cut.audioOffset, -2 + MIN_DURATION);
  tl = timeline(r2.state);
  approx(tl.clips[1].audio.end - tl.clips[1].audio.start, MIN_DURATION);
  assert.ok(tl.clips[0].audio.end <= tl.clips[1].audio.end);
});
test('apply, invert J<->L, nudge, and release', () => {
  let r = ok(applyCut(base(), 'A', 'B', { audioOffset: -1.5, videoOffset: 0 }));
  assert.equal(r.cut.type, J);
  r = ok(invertCut(r.state, 'A', 'B'));
  assert.equal(r.cut.type, L);
  assert.equal(r.cut.audioOffset, 0);
  assert.equal(r.cut.videoOffset, -1.5);
  r = ok(invertCut(r.state, 'A', 'B'));
  assert.equal(r.cut.type, J);
  assert.equal(r.cut.audioOffset, -1.5);
  r = ok(nudgeCut(r.state, 'A', 'B', { track: 'audio', delta: 0.5 }));
  assert.equal(r.cut.audioOffset, -1);
  assert.equal(r.cut.type, J);
  r = ok(nudgeCut(r.state, 'A', 'B', { track: 'both', delta: 0.25 }));
  assert.equal(r.cut.audioOffset, -0.75);
  assert.equal(r.cut.videoOffset, 0.25);
  assert.equal(r.cut.type, J);
  r = ok(nudgeCut(r.state, 'A', 'B', { track: 'video', delta: 99 }));
  assert.equal(r.cut.videoOffset, 2); // A.videoOut
  r = ok(releaseCut(r.state, 'A', 'B'));
  assert.equal(r.cut.type, NONE);
  assert.equal(r.cut.audioOffset, 0);
  assert.equal(r.cut.videoOffset, 0);
  assert.deepEqual(r.state.cuts, {});
});
test('invert clamps when swapped offset exceeds target track handle', () => {
  const s = createState([
    { id: 'A', duration: 10, handles: { audioOut: 5 } },
    { id: 'B', duration: 8, handles: { audioIn: 5, videoIn: 0.5 } },
  ]);
  let r = ok(applyCut(s, 'A', 'B', { audioOffset: -2, videoOffset: 0 }));
  r = ok(invertCut(r.state, 'A', 'B'));
  assert.equal(r.clamped, true);
  assert.equal(r.cut.audioOffset, 0);
  assert.equal(r.cut.videoOffset, -0.5);
  assert.equal(r.cut.type, L);
});
test('timeline returns continuous audio/video segments', () => {
  let r = ok(applyCut(base(), 'A', 'B', { audioOffset: -1.5, videoOffset: 0 }));
  let tl = timeline(r.state);
  assert.deepEqual(tl.clips[0].audio, { start: 0, end: 8.5 });
  assert.deepEqual(tl.clips[0].video, { start: 0, end: 10 });
  assert.deepEqual(tl.clips[1].audio, { start: 8.5, end: 18 });
  assert.deepEqual(tl.clips[1].video, { start: 10, end: 18 });
  assert.equal(tl.clips[2].audio.end, 24);
  r = ok(applyCut(base(), 'A', 'B', { audioOffset: 1, videoOffset: -1 }));
  tl = timeline(r.state);
  assert.equal(tl.clips[0].audio.end, 11);
  assert.equal(tl.clips[0].video.end, 9);
  assert.equal(tl.clips[1].audio.start, 11);
  assert.equal(tl.clips[1].video.start, 9);
  for (let i = 0; i < tl.clips.length - 1; i++) {
    assert.equal(tl.clips[i].audio.end, tl.clips[i + 1].audio.start);
    assert.equal(tl.clips[i].video.end, tl.clips[i + 1].video.start);
  }
  assert.equal(tl.boundaries[0].type, L);
});
test('serialize/deserialize roundtrip and validation', () => {
  let r = ok(applyCut(base(), 'A', 'B', { audioOffset: -1.5, videoOffset: 0 }));
  r = ok(nudgeCut(r.state, 'B', 'C', { track: 'video', delta: -0.5 }));
  const json = serialize(r.state);
  const restored = deserialize(json);
  assert.deepEqual(restored, r.state);
  assert.equal(serialize(restored), json);
  assert.deepEqual(deserialize(JSON.parse(json)), r.state);
  assert.throws(() => deserialize('{"version":2}'), /version/);
  const raw = JSON.parse(json);
  raw.cuts['A>B'].audioOffset = -99;
  assert.throws(() => deserialize(raw), /out of range/);
  raw.cuts['A>B'].audioOffset = -1.5;
  raw.cuts['A>C'] = { audioOffset: 0, videoOffset: -1 };
  assert.throws(() => deserialize(raw), /cut pair/);
  const overlap = JSON.parse(json);
  overlap.cuts['A>B'] = { audioOffset: 6, videoOffset: 0 };
  overlap.cuts['B>C'] = { audioOffset: -5, videoOffset: 0 };
  assert.throws(() => deserialize(overlap), /out of range/);
});
test('inverse operations restore previous state (undo)', () => {
  const s0 = base();
  let r = ok(applyCut(s0, 'A', 'B', { audioOffset: -1.5, videoOffset: 0 }));
  let undo = ok(dispatch(r.state, r.inverse));
  assert.deepEqual(undo.state, s0);
  r = ok(nudgeCut(r.state, 'A', 'B', { track: 'both', delta: 0.5 }));
  undo = ok(dispatch(r.state, r.inverse));
  assert.deepEqual(undo.state, ok(applyCut(s0, 'A', 'B', { audioOffset: -1.5, videoOffset: 0 })).state);
  const before = ok(applyCut(base(), 'A', 'B', { audioOffset: -1, videoOffset: 0 })).state;
  const reset = ok(resetState(before));
  assert.deepEqual(reset.state.cuts, {});
  assert.deepEqual(ok(dispatch(reset.state, reset.inverse)).state, before);
});
test('dispatch recipe and error handling', () => {
  const recipe = [
    { op: 'apply', aId: 'A', bId: 'B', audioOffset: -1, videoOffset: 0 },
    { op: 'nudge', aId: 'A', bId: 'B', track: 'video', delta: -0.5 },
    { op: 'invert', aId: 'A', bId: 'B' },
    { op: 'release', aId: 'B', bId: 'C' },
  ];
  const run = applyRecipe(base(), recipe);
  assert.equal(run.ok, true);
  assert.equal(run.results.length, 4);
  assert.equal(getCut(run.state, 'A', 'B').type, L);
  assert.equal(getCut(run.state, 'B', 'C').type, NONE);
  const fail = applyRecipe(base(), [
    { op: 'apply', aId: 'A', bId: 'B', audioOffset: -1, videoOffset: 0 },
    { op: 'apply', aId: 'A', bId: 'C', audioOffset: -1, videoOffset: 0 },
    { op: 'invert', aId: 'A', bId: 'B' },
  ]);
  assert.equal(fail.ok, false);
  assert.equal(fail.error, 'not-adjacent');
  assert.equal(fail.results.length, 2);
  assert.equal(fail.state.cuts['A>B'].audioOffset, -1);
  assert.equal(dispatch(base(), { op: 'nope' }).error, 'unknown-op');
  assert.equal(dispatch(base(), null).error, 'invalid-command');
  assert.equal(applyCut(base(), 'B', 'A', { audioOffset: 0, videoOffset: 0 }).error, 'not-adjacent');
  assert.equal(applyCut(base(), 'A', 'B', { audioOffset: NaN }).error, 'invalid-offset');
  assert.equal(nudgeCut(base(), 'A', 'B', { track: 'x', delta: 1 }).error, 'invalid-track');
  assert.equal(nudgeCut(base(), 'A', 'B', { track: 'audio', delta: NaN }).error, 'invalid-offset');
  assert.equal(dispatch(base(), { op: 'restore', cuts: { 'A>B': { audioOffset: 99 } } }).error, 'invalid-cuts');
  assert.equal(getCut(base(), 'A', 'C'), null);
});
