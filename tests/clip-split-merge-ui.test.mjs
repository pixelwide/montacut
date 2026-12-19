import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateState, createState, resetState, splitClip, mergeClips,
  serializeState, deserializeState, undo, redo, runRecipe,
} from '../src/modules/clip-split-merge-ui.mjs';

const clip = (over = {}) => ({ id: 'a', start: 0, end: 100, sourceId: 'src1', sourceOffset: 10, ...over });
const stateOf = (clips, extra = {}) => ({ tracks: [{ id: 'v1', clips }], markers: [], ...extra });
const twoTracks = (vClips, aClips) => ({ tracks: [{ id: 'v1', clips: vClips }, { id: 'a1', clips: aClips }], markers: [] });
const errCode = (fn, code) => assert.throws(fn, (e) => { assert.equal(e.code, code); return true; });

const rich = () => clip({
  id: 'a', start: 20, end: 120, sourceOffset: 10, speed: 1, volume: 0.8,
  effects: [{ type: 'blur', amount: 2 }],
  keyframes: [{ at: 0, v: 0 }, { at: 30, v: 1 }, { at: 80, v: 2 }],
  fadeIn: 10, fadeOut: 20,
});

test('split: left keeps id, right gets new id, offsets/effects/keyframes/fades inherit', () => {
  const input = stateOf([rich()]);
  const snapshot = structuredClone(input);
  const r = splitClip(input, { clipId: 'a', at: 70 });
  assert.deepEqual(input, snapshot, 'input must not mutate');
  const [left, right] = r.state.tracks[0].clips;
  assert.equal(left.id, 'a');
  assert.deepEqual([left.start, left.end, left.sourceOffset], [20, 70, 10]);
  assert.equal(right.id, 'a~split');
  assert.deepEqual([right.start, right.end, right.sourceOffset], [70, 120, 60]);
  assert.deepEqual(left.effects, right.effects);
  assert.notEqual(left.effects, right.effects, 'effects are deep-copied');
  assert.deepEqual(left.keyframes, [{ at: 0, v: 0 }, { at: 30, v: 1 }]);
  assert.deepEqual(right.keyframes, [{ at: 30, v: 2 }]);
  assert.deepEqual([left.fadeIn, left.fadeOut, right.fadeIn, right.fadeOut], [10, 0, 0, 20]);
  assert.equal(r.marker.kind, 'split');
  assert.equal(r.marker.frame, 70);
  assert.deepEqual(r.marker.clipIds, ['a', 'a~split']);
  assert.deepEqual(r.splitPoint.pairs, [{ trackId: 'v1', leftId: 'a', rightId: 'a~split' }]);
  assert.deepEqual(r.state.markers, [r.marker]);
  assert.equal(r.inverse.op, 'split');
  assert.deepEqual(r.inverse.newIds, ['a~split']);
  assert.deepEqual(undo(r), input);
  assert.deepEqual(redo(r), r.state);
});

test('split: new id avoids collisions and speed scales sourceOffset', () => {
  const s = stateOf([clip({ id: 'a', end: 100 }), clip({ id: 'a~split', start: 100, end: 150 })]);
  const r1 = splitClip(s, { clipId: 'a', at: 40 });
  assert.deepEqual(r1.state.tracks[0].clips.map((c) => c.id), ['a', 'a~split2', 'a~split']);
  const r2 = splitClip(stateOf([clip({ speed: 2, start: 0, end: 100, sourceOffset: 5 })]), { clipId: 'a', at: 40 });
  assert.equal(r2.state.tracks[0].clips[1].sourceOffset, 85);
});

test('split: boundary, frame, clip and minLength validation', () => {
  const s = stateOf([clip({ start: 10, end: 20 })]);
  errCode(() => splitClip(s, { clipId: 'a', at: 10 }), 'OUTSIDE_CLIP');
  errCode(() => splitClip(s, { clipId: 'a', at: 20 }), 'OUTSIDE_CLIP');
  errCode(() => splitClip(s, { clipId: 'a', at: 5 }), 'OUTSIDE_CLIP');
  errCode(() => splitClip(s, { clipId: 'a', at: 12.5 }), 'INVALID_FRAME');
  errCode(() => splitClip(s, { clipId: 'a', at: -1 }), 'INVALID_FRAME');
  errCode(() => splitClip(s, { clipId: 'zzz', at: 15 }), 'CLIP_NOT_FOUND');
  errCode(() => splitClip(s, { clipId: 'a', at: 15, minLength: 0 }), 'INVALID_MIN_LENGTH');
  const wide = stateOf([clip({ start: 0, end: 100 })]);
  errCode(() => splitClip(wide, { clipId: 'a', at: 2, minLength: 5 }), 'PIECE_TOO_SHORT');
  const ok = splitClip(wide, { clipId: 'a', at: 2, minLength: 5, allowShort: true });
  assert.deepEqual(ok.warnings, [{ code: 'SHORT_PIECE', clipId: 'a', side: 'left', length: 2, minLength: 5 }]);
  assert.equal(ok.state.tracks[0].clips.length, 2);
});

test('split: locked track/clip reject or skip', () => {
  const trackLocked = { tracks: [{ id: 'v1', locked: true, clips: [clip()] }], markers: [] };
  errCode(() => splitClip(trackLocked, { clipId: 'a', at: 50 }), 'LOCKED_TRACK');
  const skip = splitClip(trackLocked, { clipId: 'a', at: 50, lockedPolicy: 'skip' });
  assert.equal(skip.skipped, true);
  assert.equal(skip.reason, 'LOCKED_TRACK');
  assert.deepEqual(skip.state, trackLocked);
  const clipLocked = stateOf([clip({ locked: true })]);
  errCode(() => splitClip(clipLocked, { clipId: 'a', at: 50 }), 'LOCKED_CLIP');
  assert.equal(splitClip(clipLocked, { clipId: 'a', at: 50, lockedPolicy: 'skip' }).skipped, true);
  errCode(() => splitClip(stateOf([clip()]), { clipId: 'a', at: 50, lockedPolicy: 'nope' }), 'INVALID_OPTION');
});

test('split: linked audio/video clips split together; boundary and locked linked rules', () => {
  const s = twoTracks([clip({ id: 'v', linkId: 'L1' })], [clip({ id: 'au', linkId: 'L1' })]);
  const r = splitClip(s, { clipId: 'v', at: 40 });
  assert.deepEqual(r.state.tracks[0].clips.map((c) => c.id), ['v', 'v~split']);
  assert.deepEqual(r.state.tracks[1].clips.map((c) => c.id), ['au', 'au~split']);
  assert.equal(r.state.tracks[1].clips[1].start, 40);
  assert.deepEqual(r.marker.clipIds, ['v', 'v~split', 'au', 'au~split']);
  assert.equal(r.inverse.newIds.length, 2);
  const mismatch = twoTracks([clip({ id: 'v', linkId: 'L1' })], [clip({ id: 'au', linkId: 'L1', start: 60, end: 100 })]);
  errCode(() => splitClip(mismatch, { clipId: 'v', at: 40 }), 'LINKED_BOUNDARY');
  const lockedAudio = { tracks: [
    { id: 'v1', clips: [clip({ id: 'v', linkId: 'L1' })] },
    { id: 'a1', locked: true, clips: [clip({ id: 'au', linkId: 'L1' })] },
  ], markers: [] };
  errCode(() => splitClip(lockedAudio, { clipId: 'v', at: 40 }), 'LOCKED_TRACK');
  const skipped = splitClip(lockedAudio, { clipId: 'v', at: 40, lockedPolicy: 'skip' });
  assert.deepEqual(skipped.state.tracks[0].clips.map((c) => c.id), ['v', 'v~split']);
  assert.deepEqual(skipped.state.tracks[1].clips.map((c) => c.id), ['au']);
});

const pair = (lOver = {}, rOver = {}) => stateOf([
  clip({ id: 'L', start: 0, end: 50, sourceOffset: 10, effects: [{ t: 'x' }], keyframes: [{ at: 5, v: 1 }], fadeIn: 5, fadeOut: 0, ...lOver }),
  clip({ id: 'R', start: 50, end: 100, sourceOffset: 60, effects: [{ t: 'x' }], keyframes: [{ at: 0, v: 2 }], fadeIn: 0, fadeOut: 8, ...rOver }),
]);

test('merge: adjacent contiguous clips merge into left id with combined metadata', () => {
  const s = pair();
  s.markers.push({ id: 'split-1', kind: 'split', frame: 50, clipIds: ['L', 'R'] });
  const snapshot = structuredClone(s);
  const r = mergeClips(s, { leftId: 'L', rightId: 'R' });
  assert.deepEqual(s, snapshot, 'input must not mutate');
  assert.equal(r.state.tracks[0].clips.length, 1);
  const m = r.state.tracks[0].clips[0];
  assert.deepEqual([m.id, m.start, m.end, m.sourceOffset], ['L', 0, 100, 10]);
  assert.deepEqual(m.keyframes, [{ at: 5, v: 1 }, { at: 50, v: 2 }]);
  assert.deepEqual([m.fadeIn, m.fadeOut], [5, 8]);
  assert.deepEqual(r.merged, { id: 'L', trackId: 'v1', start: 0, end: 100, length: 100, sourceOffset: 10, removedId: 'R' });
  assert.deepEqual(r.state.markers, [], 'split marker at boundary removed');
  assert.equal(r.inverse.op, 'merge');
  assert.deepEqual(undo(r), s);
  assert.deepEqual(redo(r), r.state);
});

test('merge: rejection reasons', () => {
  errCode(() => mergeClips(pair(), { leftId: 'L', rightId: 'L' }), 'INVALID_MERGE');
  errCode(() => mergeClips(pair(), { leftId: 'L', rightId: 'nope' }), 'CLIP_NOT_FOUND');
  errCode(() => mergeClips(pair({}, { start: 60 }), { leftId: 'L', rightId: 'R' }), 'NOT_ADJACENT');
  errCode(() => mergeClips(pair({}, { sourceId: 'src2' }), { leftId: 'L', rightId: 'R' }), 'SOURCE_MISMATCH');
  errCode(() => mergeClips(pair({}, { speed: 2, sourceOffset: 110 }), { leftId: 'L', rightId: 'R' }), 'SPEED_DIFFER');
  errCode(() => mergeClips(pair({}, { volume: 0.5 }), { leftId: 'L', rightId: 'R' }), 'VOLUME_DIFFER');
  errCode(() => mergeClips(pair({}, { effects: [{ t: 'y' }] }), { leftId: 'L', rightId: 'R' }), 'EFFECTS_DIFFER');
  errCode(() => mergeClips(pair({}, { sourceOffset: 61 }), { leftId: 'L', rightId: 'R' }), 'SOURCE_GAP');
  errCode(() => mergeClips(pair({}, { linkId: 'L1' }), { leftId: 'L', rightId: 'R' }), 'LINK_MISMATCH');
  const twoTracksState = { tracks: [
    { id: 'v1', clips: [clip({ id: 'L', start: 0, end: 50 })] },
    { id: 'v2', clips: [clip({ id: 'R', start: 50, end: 100, sourceOffset: 60 })] },
  ], markers: [] };
  errCode(() => mergeClips(twoTracksState, { leftId: 'L', rightId: 'R' }), 'TRACK_MISMATCH');
});

test('merge: locked track/clip reject or skip', () => {
  const trackLocked = { tracks: [{ id: 'v1', locked: true, clips: pair().tracks[0].clips }], markers: [] };
  errCode(() => mergeClips(trackLocked, { leftId: 'L', rightId: 'R' }), 'LOCKED_TRACK');
  const skipped = mergeClips(trackLocked, { leftId: 'L', rightId: 'R', lockedPolicy: 'skip' });
  assert.equal(skipped.skipped, true);
  assert.deepEqual(skipped.state, trackLocked);
  const clipLocked = pair({ locked: true });
  errCode(() => mergeClips(clipLocked, { leftId: 'L', rightId: 'R' }), 'LOCKED_CLIP');
  assert.equal(mergeClips(clipLocked, { leftId: 'L', rightId: 'R', lockedPolicy: 'skip' }).skipped, true);
});

test('state validation, createState/resetState, serialization roundtrip', () => {
  const s = createState([{ id: 'v1', clips: [rich()] }]);
  assert.deepEqual(s.markers, []);
  assert.deepEqual(resetState(), { tracks: [], markers: [] });
  assert.deepEqual(deserializeState(serializeState(s)), s);
  assert.deepEqual(validateState(s), s);
  errCode(() => deserializeState('{nope'), 'INVALID_STATE');
  errCode(() => deserializeState('null'), 'INVALID_STATE');
  errCode(() => validateState({ tracks: [{ id: 'v1', clips: [clip(), clip()] }] }), 'INVALID_CLIP');
  errCode(() => validateState(stateOf([clip({ end: 0 })])), 'INVALID_CLIP');
  errCode(() => validateState(stateOf([clip({ sourceId: '' })])), 'INVALID_CLIP');
  errCode(() => validateState(stateOf([clip({ speed: 0 })])), 'INVALID_CLIP');
  errCode(() => validateState(stateOf([clip({ fadeIn: -1 })])), 'INVALID_CLIP');
  errCode(() => validateState(stateOf([clip({ effects: 'x' })])), 'INVALID_CLIP');
  errCode(() => validateState({ tracks: 'x' }), 'INVALID_STATE');
  errCode(() => validateState({ tracks: [], markers: 'x' }), 'INVALID_STATE');
  errCode(() => validateState({ tracks: [{ id: 't', clips: [] }, { id: 't', clips: [] }] }), 'INVALID_STATE');
  errCode(() => undo({}), 'NO_INVERSE');
  errCode(() => redo({ inverse: {} }), 'NO_INVERSE');
});

test('recipe: split then merge roundtrips state; unknown op and empty recipe rejected', () => {
  const original = stateOf([rich()]);
  const r = runRecipe(original, { steps: [
    { op: 'split', clipId: 'a', at: 70 },
    { op: 'merge', leftId: 'a', rightId: 'a~split' },
  ] });
  assert.equal(r.results.length, 2);
  assert.equal(r.results[0].inverse.newIds[0], 'a~split');
  assert.deepEqual(r.state, original, 'split+merge restores clip, keyframes, fades and markers');
  assert.deepEqual(undo(r), original);
  errCode(() => runRecipe(original, []), 'INVALID_RECIPE');
  errCode(() => runRecipe(original, { steps: [] }), 'INVALID_RECIPE');
  errCode(() => runRecipe(original, { steps: [{ op: 'trim', clipId: 'a' }] }), 'UNKNOWN_OP');
  errCode(() => runRecipe(original, { steps: [null] }), 'INVALID_RECIPE');
});
