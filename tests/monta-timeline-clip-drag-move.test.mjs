import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DRAG_BLOCK_REASONS,
  DRAG_SNAP_GUIDE_REASONS,
  DRAG_SNAP_KINDS,
  DRAG_STATE_VERSION,
  DEFAULT_SNAP_SETTINGS,
  PLATFORM_KEY_BINDINGS,
  beginClipDrag,
  cancelClipDrag,
  collectClipDragSnapCandidates,
  commitClipDrag,
  createClipDragState,
  deserializeClipDragState,
  detectDragPlatform,
  executeClipDragCommand,
  getClipDragKeyBindings,
  getClipDragPreview,
  handleClipDragKey,
  moveClipOnce,
  runClipDragRecipe,
  selectClips,
  serializeClipDragState,
  updateClipDrag,
} from '../src/modules/monta-timeline-clip-drag-move.mjs';

function makeState(overrides = {}) {
  return createClipDragState({
    tracks: [
      { id: 'v1', kind: 'video' },
      { id: 'v2', kind: 'video' },
      { id: 'a1', kind: 'audio' },
    ],
    clips: [
      { id: 'c1', trackId: 'v1', start: 0, duration: 30, assetId: 'asset-1' },
      { id: 'c2', trackId: 'v1', start: 100, duration: 30, assetId: 'asset-2' },
      { id: 'c3', trackId: 'v2', start: 200, duration: 20, assetId: 'asset-3' },
    ],
    playhead: 50,
    ...overrides,
  });
}

test('createClipDragState normalizes input and skips invalid entries', () => {
  const state = createClipDragState({
    tracks: [
      { id: 't1' },
      { id: 't1', locked: true },
      { id: '' },
      null,
      { id: 't2', locked: 'yes' },
    ],
    clips: [
      { id: 'a', trackId: 't1', start: 0, duration: 10, extra: 'keep' },
      { id: 'a', trackId: 't1', start: 20, duration: 10 },
      { id: 'b', trackId: 'missing', start: 0, duration: 10 },
      { id: 'c', trackId: 't1', start: -1, duration: 10 },
      { id: 'd', trackId: 't1', start: 0, duration: 0 },
      { id: 'e', trackId: 't2', start: 5, duration: 5 },
    ],
    playhead: -10,
    selectedIds: ['a', 'a', 'missing', 'e'],
    snap: { enabled: false, threshold: -3 },
  });

  assert.equal(state.version, DRAG_STATE_VERSION);
  assert.deepEqual(state.tracks, [
    { id: 't1', locked: false },
    { id: 't2', locked: false },
  ]);
  assert.equal(state.clips.length, 2);
  assert.equal(state.clips[0].extra, 'keep');
  assert.equal(state.playhead, 0);
  assert.deepEqual(state.selection, ['a', 'e']);
  assert.deepEqual(state.snap, { enabled: false, threshold: DEFAULT_SNAP_SETTINGS.threshold });
  assert.equal(state.drag, null);
  assert.equal(state.lastDrop, null);
});

test('begin/update keeps base clips unchanged and previews new position', () => {
  const state = makeState({ playhead: 500 });
  const begun = beginClipDrag(state, { clipIds: ['c1'] });
  assert.equal(begun.drag.active, true);
  assert.equal(begun.drag.primaryId, 'c1');
  assert.equal(begun.drag.blocked, false);

  const moved = updateClipDrag(begun, { deltaTime: 10, deltaTrack: 1 });
  const preview = getClipDragPreview(moved);
  assert.equal(preview.active, true);
  assert.equal(preview.canCommit, true);
  assert.equal(preview.clips[0].start, 10);
  assert.equal(preview.clips[0].trackId, 'v2');
  assert.equal(preview.clips[0].originStart, 0);
  assert.equal(preview.clips[0].originTrackId, 'v1');
  // Base clips are untouched during preview.
  assert.equal(moved.clips.find((clip) => clip.id === 'c1').start, 0);
  assert.equal(moved.clips.find((clip) => clip.id === 'c1').trackId, 'v1');
  // Earlier state remains immutable.
  assert.equal(state.drag, null);
  assert.equal(begun.drag.pointer.deltaTime, 0);
});

test('commit applies preview position and preserves extra clip fields', () => {
  const state = makeState({ playhead: 500 });
  const result = commitClipDrag(
    updateClipDrag(beginClipDrag(state, { clipIds: ['c1'] }), {
      deltaTime: 12,
      deltaTrack: 2,
    }),
  );
  const clip = result.clips.find((item) => item.id === 'c1');
  assert.equal(clip.start, 12);
  assert.equal(clip.trackId, 'a1');
  assert.equal(clip.assetId, 'asset-1');
  assert.equal(result.drag, null);
  assert.equal(result.lastDrop.committed, true);
  assert.equal(result.lastDrop.deltaTime, 12);
  assert.equal(result.lastDrop.deltaTrack, 2);
});

test('snaps moving clip start to playhead and exposes guide', () => {
  const state = makeState({
    clips: [{ id: 'c1', trackId: 'v1', start: 0, duration: 30 }],
    playhead: 100,
  });
  const moved = updateClipDrag(beginClipDrag(state, { clipIds: ['c1'] }), {
    deltaTime: 95,
    deltaTrack: 0,
  });
  const preview = getClipDragPreview(moved);
  assert.equal(preview.clips[0].start, 100);
  assert.equal(preview.snap.applied, true);
  assert.equal(preview.snap.candidate.kind, DRAG_SNAP_KINDS.PLAYHEAD);
  assert.equal(preview.snap.delta, 5);
  assert.equal(preview.snap.guide.visible, true);
  assert.equal(preview.snap.guide.time, 100);
  assert.equal(preview.snap.guide.label, '재생헤드');
  const committed = commitClipDrag(moved);
  assert.equal(committed.clips[0].start, 100);
  assert.equal(committed.lastDrop.snap.applied, true);
});

test('snaps moving clip end to adjacent clip boundary without collision', () => {
  const state = makeState({
    clips: [
      { id: 'c1', trackId: 'v1', start: 0, duration: 30 },
      { id: 'c2', trackId: 'v1', start: 100, duration: 30 },
    ],
    playhead: 500,
  });
  const moved = updateClipDrag(beginClipDrag(state, { clipIds: ['c1'] }), {
    deltaTime: 68,
    deltaTrack: 0,
  });
  const preview = getClipDragPreview(moved);
  assert.equal(preview.blocked, false);
  assert.equal(preview.clips[0].start, 70);
  assert.equal(preview.snap.applied, true);
  assert.equal(preview.snap.candidate.kind, DRAG_SNAP_KINDS.CLIP_START);
  assert.equal(preview.snap.candidate.clipId, 'c2');
  assert.equal(preview.snap.guide.visible, true);
  const committed = commitClipDrag(moved);
  assert.equal(committed.clips.find((clip) => clip.id === 'c1').start, 70);
});

test('touching adjacent clip boundary is not a collision', () => {
  const state = makeState({
    clips: [
      { id: 'c1', trackId: 'v1', start: 0, duration: 30 },
      { id: 'c2', trackId: 'v1', start: 60, duration: 30 },
    ],
    playhead: 500,
  });
  const moved = updateClipDrag(beginClipDrag(state, { clipIds: ['c1'] }), {
    deltaTime: 30,
    deltaTrack: 0,
  });
  const preview = getClipDragPreview(moved);
  assert.equal(preview.blocked, false);
  assert.equal(preview.clips[0].start, 30);
  assert.equal(commitClipDrag(moved).clips.find((clip) => clip.id === 'c1').start, 30);
});

test('same-track collision blocks move, restores original preview and drop', () => {
  const state = makeState({ playhead: 500 });
  const begun = beginClipDrag(state, { clipIds: ['c1'] });
  const moved = updateClipDrag(begun, { deltaTime: 80, deltaTrack: 0 });
  const preview = getClipDragPreview(moved);
  assert.equal(preview.blocked, true);
  assert.equal(preview.blockReason, DRAG_BLOCK_REASONS.COLLISION);
  assert.deepEqual(preview.conflictIds, ['c2']);
  assert.equal(preview.canCommit, false);
  // Preview restored to original position while blocked.
  assert.equal(preview.clips[0].start, 0);
  assert.equal(preview.clips[0].trackId, 'v1');
  // Desired attempted position is still inspectable for UI feedback.
  assert.equal(preview.desiredClips[0].start, 80);

  const dropped = commitClipDrag(moved);
  assert.equal(dropped.clips.find((clip) => clip.id === 'c1').start, 0);
  assert.equal(dropped.drag, null);
  assert.equal(dropped.lastDrop.committed, false);
  assert.equal(dropped.lastDrop.blockReason, DRAG_BLOCK_REASONS.COLLISION);
  assert.deepEqual(dropped.lastDrop.conflictIds, ['c2']);
});

test('moving off a collision becomes unblocked again', () => {
  const state = makeState({ playhead: 500 });
  let next = beginClipDrag(state, { clipIds: ['c1'] });
  next = updateClipDrag(next, { deltaTime: 80, deltaTrack: 0 });
  assert.equal(next.drag.blocked, true);
  next = updateClipDrag(next, { deltaTime: 200, deltaTrack: 0 });
  assert.equal(next.drag.blocked, false);
  assert.equal(getClipDragPreview(next).clips[0].start, 200);
});

test('locked origin and locked target tracks forbid movement', () => {
  const originLocked = createClipDragState({
    tracks: [{ id: 'v1', locked: true }, { id: 'v2' }],
    clips: [{ id: 'c1', trackId: 'v1', start: 0, duration: 30 }],
    playhead: 500,
  });
  const begun = beginClipDrag(originLocked, { clipIds: ['c1'] });
  assert.equal(begun.drag.blocked, true);
  assert.equal(begun.drag.blockReason, DRAG_BLOCK_REASONS.LOCKED_TRACK);
  const moved = updateClipDrag(begun, { deltaTime: 10, deltaTrack: 1 });
  assert.equal(moved.drag.blockReason, DRAG_BLOCK_REASONS.LOCKED_TRACK);
  const dropped = commitClipDrag(moved);
  assert.equal(dropped.clips[0].start, 0);
  assert.equal(dropped.clips[0].trackId, 'v1');
  assert.equal(dropped.lastDrop.committed, false);

  const targetLocked = createClipDragState({
    tracks: [{ id: 'v1' }, { id: 'v2', locked: true }],
    clips: [{ id: 'c1', trackId: 'v1', start: 0, duration: 30 }],
    playhead: 500,
  });
  const intoLocked = updateClipDrag(beginClipDrag(targetLocked, { clipIds: ['c1'] }), {
    deltaTime: 10,
    deltaTrack: 1,
  });
  assert.equal(intoLocked.drag.blocked, true);
  assert.equal(intoLocked.drag.blockReason, DRAG_BLOCK_REASONS.LOCKED_TRACK);
  assert.equal(getClipDragPreview(intoLocked).clips[0].trackId, 'v1');
  assert.equal(commitClipDrag(intoLocked).clips[0].trackId, 'v1');
});

test('out-of-range track and negative start are blocked and restored', () => {
  const state = makeState({ playhead: 500 });
  const outOfRange = updateClipDrag(beginClipDrag(state, { clipIds: ['c1'] }), {
    deltaTime: 10,
    deltaTrack: 99,
  });
  assert.equal(outOfRange.drag.blocked, true);
  assert.equal(outOfRange.drag.blockReason, DRAG_BLOCK_REASONS.TRACK_OUT_OF_RANGE);
  assert.equal(outOfRange.drag.snap.guide.reason, DRAG_SNAP_GUIDE_REASONS.BLOCKED);

  const negative = updateClipDrag(beginClipDrag(state, { clipIds: ['c1'] }), {
    deltaTime: -10,
    deltaTrack: 0,
    snapEnabled: false,
  });
  assert.equal(negative.drag.blocked, true);
  assert.equal(negative.drag.blockReason, DRAG_BLOCK_REASONS.NEGATIVE_START);
  assert.equal(getClipDragPreview(negative).clips[0].start, 0);
  assert.equal(commitClipDrag(negative).clips.find((clip) => clip.id === 'c1').start, 0);
});

test('multi-selected clips keep relative spacing in time and track', () => {
  const state = createClipDragState({
    tracks: [{ id: 'v1' }, { id: 'v2' }, { id: 'a1' }],
    clips: [
      { id: 'm1', trackId: 'v1', start: 0, duration: 20 },
      { id: 'm2', trackId: 'v1', start: 40, duration: 20 },
      { id: 'm3', trackId: 'v2', start: 10, duration: 10 },
    ],
    playhead: 500,
    selectedIds: ['m1', 'm2', 'm3'],
  });
  const begun = beginClipDrag(state);
  assert.deepEqual(begun.drag.clipIds, ['m1', 'm2', 'm3']);
  const moved = updateClipDrag(begun, { deltaTime: 100, deltaTrack: 1 });
  const preview = getClipDragPreview(moved);
  assert.equal(preview.blocked, false);
  assert.deepEqual(
    preview.clips.map((clip) => [clip.id, clip.trackId, clip.start]),
    [
      ['m1', 'v2', 100],
      ['m2', 'v2', 140],
      ['m3', 'a1', 110],
    ],
  );
  const dropped = commitClipDrag(moved);
  assert.deepEqual(
    dropped.clips.map((clip) => [clip.id, clip.trackId, clip.start]),
    [
      ['m1', 'v2', 100],
      ['m2', 'v2', 140],
      ['m3', 'a1', 110],
    ],
  );
});

test('multi-selected group snaps as one unit', () => {
  const state = createClipDragState({
    tracks: [{ id: 'v1' }, { id: 'v2' }],
    clips: [
      { id: 'm1', trackId: 'v1', start: 0, duration: 20 },
      { id: 'm2', trackId: 'v1', start: 40, duration: 20 },
      { id: 'b1', trackId: 'v2', start: 223, duration: 20 },
    ],
    playhead: 500,
  });
  // Move both selected clips from v1 to v2: m1 100-120, m2 140-160; b1 at 203.
  // m2 end 220 snaps +3 to b1 start 223; group shifts together.
  const moved = updateClipDrag(beginClipDrag(state, { clipIds: ['m1', 'm2'] }), {
    deltaTime: 160,
    deltaTrack: 1,
  });
  const preview = getClipDragPreview(moved);
  // m1 160-180, m2 200-220; m2 end 220 snaps to b1 start 223 (delta +3).
  assert.equal(preview.snap.applied, true);
  assert.equal(preview.snap.delta, 3);
  assert.equal(preview.clips[0].start, 163);
  assert.equal(preview.clips[1].start, 203);
  // Relative spacing preserved.
  assert.equal(preview.clips[1].start - preview.clips[0].start, 40);
  assert.equal(preview.blocked, false);
});

test('snap disabled, bypass and no-candidate states are reported', () => {
  const state = makeState({
    clips: [{ id: 'c1', trackId: 'v1', start: 0, duration: 30 }],
    playhead: 100,
  });

  const bypassed = updateClipDrag(beginClipDrag(state, { clipIds: ['c1'] }), {
    deltaTime: 95,
    deltaTrack: 0,
    bypassSnap: true,
  });
  assert.equal(getClipDragPreview(bypassed).clips[0].start, 95);
  assert.equal(bypassed.drag.snap.applied, false);
  assert.equal(bypassed.drag.snap.guide.visible, false);
  assert.equal(bypassed.drag.snap.guide.reason, DRAG_SNAP_GUIDE_REASONS.BYPASS);

  const disabledState = createClipDragState({
    tracks: [{ id: 'v1' }],
    clips: [{ id: 'c1', trackId: 'v1', start: 0, duration: 30 }],
    playhead: 100,
    snap: { enabled: false },
  });
  const disabled = updateClipDrag(beginClipDrag(disabledState, { clipIds: ['c1'] }), {
    deltaTime: 95,
    deltaTrack: 0,
  });
  assert.equal(getClipDragPreview(disabled).clips[0].start, 95);
  assert.equal(disabled.drag.snap.guide.reason, DRAG_SNAP_GUIDE_REASONS.DISABLED);

  const far = updateClipDrag(beginClipDrag(state, { clipIds: ['c1'] }), {
    deltaTime: 300,
    deltaTrack: 0,
    snapThreshold: 2,
  });
  assert.equal(far.drag.snap.applied, false);
  assert.equal(far.drag.snap.guide.reason, DRAG_SNAP_GUIDE_REASONS.NO_CANDIDATE);
  assert.equal(far.drag.snap.guide.visible, false);
});

test('snap candidates include playhead and non-moving clip boundaries', () => {
  const state = makeState({ playhead: 50 });
  const candidates = collectClipDragSnapCandidates(state, {
    excludeIds: ['c1'],
    trackId: 'v1',
  });
  assert.deepEqual(
    candidates.map((candidate) => [candidate.kind, candidate.time, candidate.clipId]),
    [
      [DRAG_SNAP_KINDS.PLAYHEAD, 50, null],
      [DRAG_SNAP_KINDS.CLIP_START, 100, 'c2'],
      [DRAG_SNAP_KINDS.CLIP_END, 130, 'c2'],
    ],
  );
});

test('Escape cancels drag and restores original positions; platform bindings are isolated', () => {
  const state = makeState({ playhead: 500 });
  const moved = updateClipDrag(beginClipDrag(state, { clipIds: ['c1'] }), {
    deltaTime: 10,
    deltaTrack: 1,
  });
  const cancelled = handleClipDragKey(moved, 'Escape');
  assert.equal(cancelled.drag, null);
  assert.equal(cancelled.clips.find((clip) => clip.id === 'c1').start, 0);
  assert.equal(cancelled.clips.find((clip) => clip.id === 'c1').trackId, 'v1');
  assert.equal(cancelled.lastDrop.reason, 'cancelled');
  assert.equal(cancelled.lastDrop.committed, false);

  const viaEvent = handleClipDragKey(moved, { key: 'Escape' }, { platform: 'darwin' });
  assert.equal(viaEvent.drag, null);
  const unchanged = handleClipDragKey(moved, 'Enter');
  assert.equal(unchanged, moved);

  assert.equal(getClipDragKeyBindings('darwin').labels.snapBypass, 'Option');
  assert.equal(getClipDragKeyBindings('win32').labels.snapBypass, 'Alt');
  assert.equal(getClipDragKeyBindings('unknown-platform').platform, 'linux');
  assert.ok(PLATFORM_KEY_BINDINGS[detectDragPlatform()]);
  assert.equal(cancelClipDrag(state), state);
});

test('cancelClipDrag also restores and clears state', () => {
  const state = makeState({ playhead: 500 });
  const moved = updateClipDrag(beginClipDrag(state, { clipIds: ['c1'] }), {
    deltaTime: 10,
    deltaTrack: 1,
  });
  const cancelled = cancelClipDrag(moved);
  assert.equal(cancelled.clips.find((clip) => clip.id === 'c1').start, 0);
  assert.equal(cancelled.clips.find((clip) => clip.id === 'c1').trackId, 'v1');
  assert.equal(cancelled.drag, null);
});

test('selectClips updates selection immutably', () => {
  const state = makeState();
  const selected = selectClips(state, ['c2', 'c1', 'c2', 'missing']);
  assert.deepEqual(selected.selection, ['c2', 'c1']);
  assert.deepEqual(state.selection, []);
  assert.equal(selectClips(selected, ['c2', 'c1']), selected);
  assert.equal(selectClips(selected, 'bad'), selected);
});

test('executeClipDragCommand and runClipDragRecipe drive the same transitions', () => {
  const state = makeState({ playhead: 500 });

  let next = executeClipDragCommand(state, {
    op: 'timeline.clip.drag.select',
    params: { clipIds: ['c1'] },
  });
  next = executeClipDragCommand(next, { op: 'timeline.clip.drag.begin' });
  next = executeClipDragCommand(next, {
    op: 'timeline.clip.drag.move',
    params: { deltaTime: 10, deltaTrack: 1 },
  });
  next = executeClipDragCommand(next, { op: 'timeline.clip.drag.end' });
  assert.equal(next.clips.find((clip) => clip.id === 'c1').start, 10);
  assert.equal(next.clips.find((clip) => clip.id === 'c1').trackId, 'v2');
  assert.equal(next.lastDrop.committed, true);

  const unknown = executeClipDragCommand(next, { op: 'timeline.clip.unknown' });
  assert.equal(unknown, next);

  const recipeResult = runClipDragRecipe(state, [
    { op: 'timeline.clip.drag.select', params: { clipIds: ['c2'] } },
    { op: 'timeline.clip.drag.begin' },
    { op: 'timeline.clip.drag.move', params: { deltaTime: 5, deltaTrack: 0 } },
    { op: 'timeline.clip.drag.end' },
  ]);
  assert.equal(recipeResult.clips.find((clip) => clip.id === 'c2').start, 105);

  const once = executeClipDragCommand(state, {
    op: 'timeline.clip.drag.moveOnce',
    params: { clipIds: ['c3'], deltaTime: 20, deltaTrack: 0 },
  });
  assert.equal(once.clips.find((clip) => clip.id === 'c3').start, 220);
  assert.equal(once.drag, null);

  const keyCancel = runClipDragRecipe(state, [
    { op: 'timeline.clip.drag.begin', params: { clipIds: ['c1'] } },
    { op: 'timeline.clip.drag.move', params: { deltaTime: 10, deltaTrack: 1 } },
    { op: 'timeline.clip.drag.key', params: { key: 'Escape' } },
  ]);
  assert.equal(keyCancel.drag, null);
  assert.equal(keyCancel.clips.find((clip) => clip.id === 'c1').trackId, 'v1');
});

test('moveClipOnce convenience works for single and multi clip', () => {
  const state = makeState({ playhead: 500 });
  const single = moveClipOnce(state, { clipIds: ['c1'], deltaTime: 10, deltaTrack: 1 });
  assert.equal(single.clips.find((clip) => clip.id === 'c1').start, 10);
  assert.equal(single.clips.find((clip) => clip.id === 'c1').trackId, 'v2');

  const blocked = moveClipOnce(state, { clipIds: ['c1'], deltaTime: 80, deltaTrack: 0 });
  assert.equal(blocked.clips.find((clip) => clip.id === 'c1').start, 0);
  assert.equal(blocked.lastDrop.committed, false);
});

test('serialize/deserialize round trip and reject corrupt input', () => {
  const state = makeState({ playhead: 77 });
  const selected = selectClips(state, ['c2', 'c1']);
  const json = serializeClipDragState(selected);
  assert.equal(typeof json, 'string');
  const restored = deserializeClipDragState(json);
  assert.equal(restored.version, DRAG_STATE_VERSION);
  assert.deepEqual(restored.clips, selected.clips);
  assert.deepEqual(restored.tracks, selected.tracks);
  assert.equal(restored.playhead, 77);
  assert.deepEqual(restored.selection, ['c2', 'c1']);
  assert.equal(restored.drag, null);

  assert.equal(deserializeClipDragState('{bad json'), null);
  assert.equal(deserializeClipDragState(JSON.stringify({ version: 99, clips: [], tracks: [] })), null);
  assert.equal(deserializeClipDragState(JSON.stringify({ version: DRAG_STATE_VERSION })), null);
  assert.equal(deserializeClipDragState(null), null);
  assert.equal(serializeClipDragState(null), null);
});
