import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTimeline, detectGaps, createGapCloseState, selectGap, planCloseGap,
  applyClosePlan, closeGap, undoLastClose, serializeState, deserializeState,
  runGapCommand,
} from '../src/modules/timeline-gap-close-ui.mjs';

const clip = (id, start, duration) => ({ id, start, duration });
const ids = (gaps) => gaps.map((g) => g.id);

const baseTimeline = () => ({
  tracks: [
    { id: 'v1', clips: [clip('a1', 0, 2), clip('a2', 5, 2), clip('a3', 8, 1)] },
    { id: 'v2', locked: true, clips: [clip('b1', 1, 1), clip('b2', 6, 1)] },
  ],
});

const syncTimeline = () => ({
  tracks: [
    { id: 'v1', clips: [clip('a1', 0, 2), clip('a2', 5, 2)] },
    { id: 'v2', clips: [clip('b1', 0, 1), clip('b2', 6, 1)] },
    { id: 'v3', locked: true, clips: [clip('c1', 6, 1)] },
  ],
});

test('detects per-track gaps, excludes locked tracks, and sorts by start', () => {
  const gaps = detectGaps(baseTimeline());
  assert.deepEqual(ids(gaps), ['v1:2-5', 'v1:7-8']);
  assert.equal(gaps[0].length, 3);
  assert.equal(gaps[0].afterClipId, 'a1');
  assert.equal(gaps[0].beforeClipId, 'a2');
  assert.equal(gaps[0].trackIndex, 0);
  const sorted = detectGaps({
    tracks: [
      { id: 't1', clips: [clip('x', 0, 2), clip('y', 5, 1)] },
      { id: 't2', clips: [clip('p', 0, 1), clip('q', 3, 1)] },
    ],
  });
  assert.deepEqual(ids(sorted), ['t2:1-3', 't1:2-5']);
  assert.ok(detectGaps(baseTimeline(), { includeLocked: true }).some((g) => g.trackId === 'v2'));
});

test('threshold filters gaps and treats negative threshold as zero', () => {
  assert.deepEqual(ids(detectGaps(baseTimeline(), { minGapLength: 2 })), ['v1:2-5']);
  assert.deepEqual(ids(detectGaps(baseTimeline(), { minGapLength: 3 })), ['v1:2-5']);
  assert.deepEqual(detectGaps(baseTimeline(), { minGapLength: 3.01 }), []);
  assert.deepEqual(ids(detectGaps(baseTimeline(), { minGapLength: -5 })), ['v1:2-5', 'v1:7-8']);
});

test('handles leading gaps, no gaps, zero/negative lengths, and invalid clips', () => {
  const leading = detectGaps({ tracks: [{ id: 't', clips: [clip('c', 2, 1)] }] });
  assert.deepEqual(ids(leading), ['t:0-2']);
  const noLeading = detectGaps({ tracks: [{ id: 't', clips: [clip('c', 2, 1)] }] }, { includeLeading: false });
  assert.deepEqual(noLeading, []);
  // Overlapping clips produce no negative gap.
  const overlap = { tracks: [{ id: 't', clips: [clip('a', 0, 4), clip('b', 3, 2), clip('c', 3, 2)] }] };
  assert.deepEqual(detectGaps(overlap), []);
  assert.deepEqual(detectGaps({ tracks: [{ id: 't', clips: [clip('a', 0, 5)] }] }), []);
  const normalized = normalizeTimeline({
    tracks: [{ id: 't', clips: [clip('negStart', -3, 2), clip('zero', 1, 0), clip('negDur', 3, -1)] }],
  });
  assert.deepEqual(normalized.tracks[0].clips, [{ id: 'negStart', start: 0, duration: 2 }]);
});

test('selection state updates and rejects unknown gap ids', () => {
  let state = createGapCloseState(baseTimeline());
  state = selectGap(state, 'v1:2-5');
  assert.equal(state.selectedGapId, 'v1:2-5');
  state = selectGap(state, null);
  assert.equal(state.selectedGapId, null);
  assert.throws(() => selectGap(state, 'v1:99-100'), (err) => err.code === 'GAP_NOT_FOUND');
});

test('plan closes gap on target track and apply updates timeline and history', () => {
  const state = selectGap(createGapCloseState(baseTimeline()), 'v1:2-5');
  const plan = planCloseGap(state);
  assert.equal(plan.ok, true);
  assert.equal(plan.delta, -3);
  assert.equal(plan.syncOtherTracks, true);
  assert.deepEqual(plan.moves.map((m) => [m.clipId, m.to.start]), [['a2', 2], ['a3', 5]]);
  assert.deepEqual(plan.affectedTrackIds, ['v1']);
  assert.equal(plan.inverse.delta, 3);
  assert.equal(plan.inverse.moves.length, 2);
  const next = applyClosePlan(state, plan);
  assert.deepEqual(next.timeline.tracks[0].clips.map((c) => [c.id, c.start]), [['a1', 0], ['a2', 2], ['a3', 5]]);
  assert.deepEqual(ids(next.gaps), ['v1:4-5']);
  assert.equal(next.history.length, 1);
  assert.equal(next.selectedGapId, null);
});

test('sync option moves later clips on other unlocked tracks and keeps locked tracks', () => {
  const state = selectGap(createGapCloseState(syncTimeline()), 'v1:2-5');
  const synced = planCloseGap(state);
  assert.equal(synced.ok, true);
  assert.deepEqual(synced.moves.map((m) => [m.trackId, m.clipId, m.to.start]), [
    ['v1', 'a2', 2], ['v2', 'b2', 3],
  ]);
  const local = planCloseGap(state, { syncOtherTracks: false });
  assert.equal(local.ok, true);
  assert.deepEqual(local.moves.map((m) => [m.trackId, m.clipId, m.to.start]), [['v1', 'a2', 2]]);
  const applied = applyClosePlan(state, synced);
  assert.equal(applied.timeline.tracks[2].clips[0].start, 6);
});

test('rejects overlap from sync with reasons and keeps state unchanged', () => {
  const tl = {
    tracks: [
      { id: 'v1', clips: [clip('a1', 0, 2), clip('a2', 5, 2)] },
      { id: 'v2', clips: [clip('b1', 3, 3), clip('b2', 5, 3)] },
    ],
  };
  const state = selectGap(createGapCloseState(tl), 'v1:2-5');
  const plan = planCloseGap(state);
  assert.equal(plan.ok, false);
  assert.equal(plan.code, 'OVERLAP');
  assert.equal(plan.reasons[0].trackId, 'v2');
  assert.equal(plan.reasons[0].clipId, 'b1');
  assert.equal(plan.reasons[0].conflictClipId, 'b2');
  assert.equal(plan.reasons[0].overlap, 2);
  const closed = closeGap(state);
  assert.equal(closed.state, state);
  assert.equal(closed.state.history.length, 0);
  // Sync off does not inspect unaffected tracks with pre-existing overlap.
  assert.equal(planCloseGap(state, { syncOtherTracks: false }).ok, true);
});

test('rejects missing selection, missing gap, and invalid plan application', () => {
  const state = createGapCloseState(baseTimeline());
  assert.equal(planCloseGap(state).code, 'NO_GAP_SELECTED');
  assert.equal(planCloseGap(state, { gapId: 'nope' }).code, 'GAP_NOT_FOUND');
  const rejected = planCloseGap(state);
  assert.throws(() => applyClosePlan(state, rejected), (err) => err.code === 'NO_GAP_SELECTED');
});

test('undo restores timeline after single and synced closes', () => {
  const initial = selectGap(createGapCloseState(syncTimeline()), 'v1:2-5');
  const { state: closed } = closeGap(initial);
  const { state: undone, undone: entry } = undoLastClose(closed);
  assert.equal(entry.kind, 'close-gap');
  assert.equal(undone.timeline.tracks[0].clips[1].start, 5);
  assert.equal(undone.timeline.tracks[1].clips[1].start, 6);
  assert.equal(undone.history.length, 0);
  assert.deepEqual(undone.gaps, initial.gaps);
  const empty = undoLastClose(undone);
  assert.equal(empty.undone, null);
  assert.equal(empty.state, undone);
});

test('serialize/deserialize round-trips state and rejects bad version', () => {
  let state = selectGap(createGapCloseState(baseTimeline(), { minGapLength: 1 }), 'v1:2-5');
  state = closeGap(state).state;
  state = selectGap(state, 'v1:4-5');
  assert.deepEqual(deserializeState(serializeState(state)), state);
  assert.throws(() => deserializeState(JSON.stringify({ version: 99 })), (err) => err.code === 'INVALID_STATE');
});

test('runGapCommand drives detect/select/planClose/close/undo without DOM', () => {
  let state = createGapCloseState(syncTimeline());
  assert.ok(runGapCommand(state, { type: 'detect' }).result.some((g) => g.id === 'v1:2-5'));
  const selected = runGapCommand(state, { type: 'select', gapId: 'v1:2-5' });
  assert.equal(selected.result.id, 'v1:2-5');
  state = selected.state;
  const planned = runGapCommand(state, { type: 'planClose', syncOtherTracks: false });
  assert.equal(planned.result.ok, true);
  assert.equal(planned.state, state);
  const closed = runGapCommand(state, { type: 'close', syncOtherTracks: false });
  assert.equal(closed.result.ok, true);
  assert.equal(closed.state.history.length, 1);
  const undone = runGapCommand(closed.state, { type: 'undo' });
  assert.equal(undone.state.history.length, 0);
  assert.deepEqual(undone.state.timeline, state.timeline);
  assert.throws(() => runGapCommand(state, { type: 'bogus' }), (err) => err.code === 'UNKNOWN_COMMAND');
});
