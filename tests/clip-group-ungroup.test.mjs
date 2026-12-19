import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STATE_VERSION,
  REASON_CODES,
  ACTIONS,
  indexClips,
  normalizeGroupState,
  createGroupState,
  computeGroupBounds,
  getGroupById,
  getGroupForClip,
  groupClips,
  ungroupClips,
  moveGroup,
  deleteGroup,
  computeGroupOverlays,
  serializeState,
  deserializeState,
  applyCommand,
  applyRecipe,
} from '../src/modules/clip-group-ungroup.mjs';

function makeClips() {
  return [
    { id: 'v1', track: 0, start: 0, end: 50, label: 'A', locked: false },
    { id: 'a1', track: 1, start: 0, end: 50, gain: 0.8 },
    { id: 'v2', track: 0, start: 60, end: 100, label: 'B' },
    { id: 'a2', track: 1, start: 60, end: 100, gain: 1 },
    { id: 'v3', track: 0, start: 120, end: 160, label: 'C' },
    { id: 'over', track: 0, start: 140, end: 180, label: 'overlap' },
    { id: 'far', track: 2, start: 0, end: 30 },
    { id: 'locked', track: 0, start: 200, end: 220, locked: true },
    { id: 'trackLocked', track: 3, start: 0, end: 20, trackLocked: true },
    { id: 'rev', track: 2, start: 30, end: 10 },
    { id: 'bad', track: 0, start: Number.NaN, end: 5 },
  ];
}

function grouped(ids = ['v1', 'a1'], options = { id: 'g1' }) {
  const clips = makeClips();
  const result = groupClips(createGroupState(), clips, ids, options);
  assert.equal(result.ok, true);
  return { clips, state: result.state, result };
}

// ---------------------------------------------------------------------------
// State and indexing
// ---------------------------------------------------------------------------

test('createGroupState creates a frozen v1 state and accepts saved state', () => {
  const state = createGroupState();
  assert.equal(state.version, STATE_VERSION);
  assert.deepEqual(state.groups, []);
  assert.equal(Object.isFrozen(state), true);
  assert.equal(Object.isFrozen(state.groups), true);

  const saved = { version: STATE_VERSION, groups: [{ id: 'g1', clipIds: ['v1', 'a1'] }] };
  const restored = createGroupState(saved);
  assert.deepEqual(restored.groups, saved.groups);
  assert.equal(Object.isFrozen(restored.groups[0].clipIds), true);

  assert.deepEqual(createGroupState('{broken').groups, []);
  assert.deepEqual(createGroupState({ groups: 'nope' }).groups, []);
  assert.deepEqual(createGroupState([{ id: 'g1', clipIds: ['v1', 'a1'] }]).groups, saved.groups);
});

test('indexClips normalizes reversed bounds and drops invalid clips', () => {
  const index = indexClips(makeClips());
  assert.equal(index.get('rev').start, 10);
  assert.equal(index.get('rev').end, 30);
  assert.equal(index.has('bad'), false);
  assert.equal(indexClips(null).size, 0);
});

test('normalizeGroupState rejects duplicate group ids and nested membership', () => {
  const duplicateGroup = normalizeGroupState({
    groups: [
      { id: 'g1', clipIds: ['v1', 'a1'] },
      { id: 'g1', clipIds: ['v2', 'a2'] },
    ],
  });
  assert.equal(duplicateGroup.ok, false);
  assert.equal(duplicateGroup.reason.code, REASON_CODES.INVALID_STATE);

  const nested = normalizeGroupState({
    groups: [
      { id: 'g1', clipIds: ['v1', 'a1'] },
      { id: 'g2', clipIds: ['a1', 'v2'] },
    ],
  });
  assert.equal(nested.ok, false);
  assert.equal(nested.reason.code, REASON_CODES.NESTED_GROUP);
  assert.equal(nested.reason.clipId, 'a1');
  assert.equal(nested.reason.existingGroupId, 'g1');
});

// ---------------------------------------------------------------------------
// Group creation
// ---------------------------------------------------------------------------

test('groupClips creates a flat group with computed boundary and tracks', () => {
  const clips = makeClips();
  const initial = createGroupState();
  const result = groupClips(initial, clips, ['a1', 'v1'], { id: 'g1' });

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(result.group.id, 'g1');
  assert.deepEqual(result.group.clipIds, ['v1', 'a1']);
  assert.deepEqual(result.bounds, { startFrame: 0, endFrame: 50 });
  assert.deepEqual(result.tracks, [0, 1]);
  assert.deepEqual(result.state.groups, [{ id: 'g1', clipIds: ['v1', 'a1'] }]);

  // Inputs are never mutated.
  assert.deepEqual(initial.groups, []);
  assert.equal(clips.length, makeClips().length);
  assert.deepEqual(clips, makeClips());
});

test('groupClips auto-generates non-colliding ids and handles custom ids', () => {
  const clips = makeClips();
  const named = groupClips(createGroupState(), clips, ['v1', 'a1'], { id: 'g1' });
  assert.equal(named.ok, true);

  const auto = groupClips(named.state, clips, ['v2', 'a2']);
  assert.equal(auto.ok, true);
  assert.equal(auto.group.id, 'g2');

  const viaGroupIdOption = groupClips(named.state, clips, ['v2', 'a2'], { groupId: 'intro' });
  assert.equal(viaGroupIdOption.ok, true);
  assert.equal(viaGroupIdOption.group.id, 'intro');
});

test('groupClips normalizes reversed clip bounds and computes tracks deterministically', () => {
  const clips = makeClips();
  const result = groupClips(createGroupState(), clips, ['rev', 'far']);
  assert.equal(result.ok, true);
  assert.deepEqual(result.bounds, { startFrame: 0, endFrame: 30 });
  assert.deepEqual(result.tracks, [2]);
  assert.deepEqual(result.group.clipIds, ['far', 'rev']);
});

test('groupClips supports numeric clip ids and frame-named fields', () => {
  const clips = [
    { id: 1, track: 0, startFrame: 0, endFrame: 10 },
    { id: 2, track: 1, startFrame: 20, endFrame: 30 },
  ];
  const result = groupClips(createGroupState(), clips, [2, 1]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.group.clipIds, [1, 2]);
  assert.deepEqual(result.bounds, { startFrame: 0, endFrame: 30 });
  assert.equal(serializeState(result.state).includes('"clipIds":[1,2]'), true);
});

test('groupClips enforces minimum size, duplicates, missing clips, locks and nesting', () => {
  const clips = makeClips();
  const base = createGroupState();

  assert.equal(groupClips(base, clips, 'v1').reason.code, REASON_CODES.INVALID_INPUT);
  assert.equal(groupClips(base, clips, []).reason.code, REASON_CODES.EMPTY_GROUP);
  assert.equal(groupClips(base, clips, ['v1']).reason.code, REASON_CODES.TOO_FEW_CLIPS);
  assert.equal(groupClips(base, clips, ['v1', 'v1']).reason.code, REASON_CODES.DUPLICATE_CLIP_ID);
  assert.equal(groupClips(base, clips, ['v1', 'missing']).reason.code, REASON_CODES.MISSING_CLIP);
  assert.equal(groupClips(base, clips, ['v1', 'bad']).reason.code, REASON_CODES.MISSING_CLIP);

  const locked = groupClips(base, clips, ['v1', 'locked']);
  assert.equal(locked.ok, false);
  assert.equal(locked.reason.code, REASON_CODES.LOCKED_CLIP);
  assert.deepEqual(locked.reason.lockedClipIds, ['locked']);

  const trackLocked = groupClips(base, clips, ['v1', 'trackLocked']);
  assert.equal(trackLocked.reason.code, REASON_CODES.LOCKED_CLIP);
  assert.deepEqual(trackLocked.reason.lockedClipIds, ['trackLocked']);

  const optionLocked = groupClips(base, clips, ['v1', 'a1'], { lockedClipIds: ['a1'] });
  assert.equal(optionLocked.reason.code, REASON_CODES.LOCKED_CLIP);

  const optionTrackLocked = groupClips(base, clips, ['v1', 'a1'], { lockedTracks: [1] });
  assert.equal(optionTrackLocked.reason.code, REASON_CODES.LOCKED_CLIP);

  const first = groupClips(base, clips, ['v1', 'a1'], { id: 'g1' });
  const nested = groupClips(first.state, clips, ['a1', 'v2']);
  assert.equal(nested.ok, false);
  assert.equal(nested.reason.code, REASON_CODES.NESTED_GROUP);
  assert.equal(nested.reason.clipId, 'a1');
  assert.equal(nested.reason.groupId, 'g1');
  assert.deepEqual(nested.state.groups, first.state.groups);

  assert.equal(
    groupClips(first.state, clips, ['v2', 'a2'], { id: 'g1' }).reason.code,
    REASON_CODES.GROUP_ID_EXISTS,
  );
  assert.equal(
    groupClips(base, clips, ['v1', 'a1'], { id: '' }).reason.code,
    REASON_CODES.INVALID_GROUP_ID,
  );
  assert.equal(
    groupClips(base, clips, ['v1', 'a1'], { id: null }).reason.code,
    REASON_CODES.INVALID_GROUP_ID,
  );
  assert.equal(groupClips({}, clips, ['v1', 'a1']).reason.code, REASON_CODES.INVALID_STATE);
});

test('computeGroupBounds reports boundaries, tracks and missing clips', () => {
  const clips = makeClips();
  const bounds = computeGroupBounds(clips, ['a1', 'v1']);
  assert.equal(bounds.ok, true);
  assert.equal(bounds.startFrame, 0);
  assert.equal(bounds.endFrame, 50);
  assert.deepEqual(bounds.tracks, [0, 1]);
  assert.deepEqual(bounds.clipIds, ['v1', 'a1']);

  const reversed = computeGroupBounds(clips, ['rev', 'far']);
  assert.equal(reversed.ok, true);
  assert.deepEqual(reversed.bounds, { startFrame: 0, endFrame: 30 });

  const missing = computeGroupBounds(clips, ['v1', 'nope']);
  assert.equal(missing.ok, false);
  assert.equal(missing.reason.code, REASON_CODES.MISSING_CLIP);
  assert.deepEqual(missing.missingIds, ['nope']);

  assert.equal(computeGroupBounds(clips, []).reason.code, REASON_CODES.EMPTY_GROUP);
  assert.equal(computeGroupBounds(clips, 'v1').reason.code, REASON_CODES.INVALID_INPUT);
});

// ---------------------------------------------------------------------------
// Ungroup
// ---------------------------------------------------------------------------

test('ungroupClips restores member clips untouched and removes only that group', () => {
  const clips = makeClips();
  const g1 = groupClips(createGroupState(), clips, ['v1', 'a1'], { id: 'g1' });
  const g2 = groupClips(g1.state, clips, ['v2', 'a2'], { id: 'g2' });
  const snapshot = structuredClone(clips);

  const result = ungroupClips(g2.state, clips, 'g1');
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(result.group.id, 'g1');
  assert.deepEqual(result.clipIds, ['v1', 'a1']);
  assert.deepEqual(result.clips, snapshot);
  assert.notEqual(result.clips, clips);
  assert.deepEqual(result.bounds, { startFrame: 0, endFrame: 50 });
  assert.deepEqual(result.tracks, [0, 1]);
  assert.deepEqual(result.state.groups.map((group) => group.id), ['g2']);
  assert.deepEqual(g2.state.groups.map((group) => group.id), ['g1', 'g2']);

  // Can be looked up by a member clip id as well.
  const byClip = ungroupClips(g2.state, clips, 'a2');
  assert.equal(byClip.ok, true);
  assert.equal(byClip.group.id, 'g2');

  // After ungrouping, clips can be grouped again (no nesting).
  const regrouped = groupClips(result.state, clips, ['v1', 'a1']);
  assert.equal(regrouped.ok, true);
});

test('ungroupClips reports missing group and nested malformed state', () => {
  const { clips, state } = grouped();
  const missing = ungroupClips(state, clips, 'nope');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason.code, REASON_CODES.GROUP_NOT_FOUND);
  assert.deepEqual(missing.clips, clips);

  const nestedState = {
    groups: [
      { id: 'g1', clipIds: ['v1', 'a1'] },
      { id: 'g2', clipIds: ['a1', 'v2'] },
    ],
  };
  const nested = ungroupClips(nestedState, clips, 'g1');
  assert.equal(nested.ok, false);
  assert.equal(nested.reason.code, REASON_CODES.NESTED_GROUP);
});

test('getGroupById and getGroupForClip resolve flat groups', () => {
  const { state } = grouped();
  assert.equal(getGroupById(state, 'g1').id, 'g1');
  assert.equal(getGroupById(state, 'nope'), null);
  assert.equal(getGroupForClip(state, 'a1').id, 'g1');
  assert.equal(getGroupForClip(state, 'v2'), null);
});

// ---------------------------------------------------------------------------
// Move
// ---------------------------------------------------------------------------

test('moveGroup shifts all members by delta while preserving relative offsets', () => {
  const clips = makeClips();
  const created = groupClips(createGroupState(), clips, ['v1', 'a2'], { id: 'g1' });
  assert.equal(created.ok, true);
  const before = structuredClone(clips);

  const moved = moveGroup(created.state, clips, 'g1', 10);
  assert.equal(moved.ok, true);
  assert.equal(moved.changed, true);
  assert.equal(moved.delta, 10);
  assert.equal(moved.clamped, false);
  assert.deepEqual(moved.movedIds, ['v1', 'a2']);
  assert.deepEqual(moved.offsets, [
    { clipId: 'v1', offsetStart: 0, offsetEnd: 50 },
    { clipId: 'a2', offsetStart: 60, offsetEnd: 100 },
  ]);
  assert.deepEqual(moved.bounds, { startFrame: 10, endFrame: 110 });
  assert.equal(moved.clips.find((c) => c.id === 'v1').start, 10);
  assert.equal(moved.clips.find((c) => c.id === 'v1').end, 60);
  assert.equal(moved.clips.find((c) => c.id === 'a2').start, 70);
  assert.equal(moved.clips.find((c) => c.id === 'a2').end, 110);
  assert.equal(moved.clips.find((c) => c.id === 'v1').label, 'A');
  assert.deepEqual(clips, before);
  assert.deepEqual(moved.state.groups, created.state.groups);
});

test('moveGroup clamps to bounds and rejects invalid delta, bounds, and group ids', () => {
  const { clips, state } = grouped();

  const clampedLow = moveGroup(state, clips, 'g1', -20, { bounds: { start: 0, end: 200 } });
  assert.equal(clampedLow.ok, true);
  assert.equal(clampedLow.delta, 0);
  assert.equal(clampedLow.clamped, true);
  assert.equal(clampedLow.changed, false);

  const clampedHigh = moveGroup(state, clips, 'g1', 5000, { bounds: { start: 0, end: 1000 } });
  assert.equal(clampedHigh.ok, true);
  assert.equal(clampedHigh.delta, 950);
  assert.equal(clampedHigh.clamped, true);
  assert.equal(clampedHigh.bounds.startFrame, 950);

  assert.equal(moveGroup(state, clips, 'missing', 10).reason.code, REASON_CODES.GROUP_NOT_FOUND);
  assert.equal(moveGroup(state, clips, 'g1', Number.NaN).reason.code, REASON_CODES.INVALID_DELTA);
  assert.equal(
    moveGroup(state, clips, 'g1', 10, { bounds: { start: 100, end: 10 } }).reason.code,
    REASON_CODES.INVALID_BOUNDS,
  );
  assert.equal(
    moveGroup(state, clips, 'g1', 10, { bounds: { start: 0, end: 'end' } }).reason.code,
    REASON_CODES.INVALID_BOUNDS,
  );
});

test('moveGroup blocks when a locked clip or locked track is included', () => {
  const { clips, state } = grouped();
  const lockedClips = clips.map((clip) =>
    clip.id === 'a1' ? { ...clip, locked: true } : clip,
  );

  const locked = moveGroup(state, lockedClips, 'g1', 10);
  assert.equal(locked.ok, false);
  assert.equal(locked.reason.code, REASON_CODES.LOCKED_CLIP);
  assert.deepEqual(locked.reason.lockedClipIds, ['a1']);
  assert.deepEqual(locked.clips, lockedClips);
  assert.equal(locked.changed, false);

  const optionLocked = moveGroup(state, clips, 'g1', 10, { lockedClipIds: ['v1'] });
  assert.equal(optionLocked.reason.code, REASON_CODES.LOCKED_CLIP);
  assert.deepEqual(optionLocked.reason.lockedClipIds, ['v1']);

  const trackLocked = moveGroup(state, clips, 'g1', 10, { lockedTracks: [1] });
  assert.equal(trackLocked.reason.code, REASON_CODES.LOCKED_CLIP);
  assert.deepEqual(trackLocked.reason.lockedClipIds, ['a1']);
});

test('moveGroup detects collisions with non-group clips and allows touching edges', () => {
  const { clips, state } = grouped();

  // v1 0..50 -> 10..60 touches v2 60..100 (touching is allowed).
  const touching = moveGroup(state, clips, 'g1', 10);
  assert.equal(touching.ok, true);

  // Moving by 60 overlaps v2 (60..100) and a2 (60..100).
  const collision = moveGroup(state, clips, 'g1', 60);
  assert.equal(collision.ok, false);
  assert.equal(collision.reason.code, REASON_CODES.GROUP_COLLISION);
  assert.equal(collision.changed, false);
  assert.deepEqual(collision.clips, clips);
  assert.equal(collision.delta, 60);
  const pairs = collision.collisions.map((c) => `${c.clipId}:${c.otherId}`);
  assert.deepEqual(pairs, ['v1:v2', 'a1:a2']);
  assert.equal(collision.collisions[0].overlapStart, 60);
  assert.equal(collision.collisions[0].overlapEnd, 100);
  assert.equal(collision.proposedClips.find((c) => c.id === 'v1').start, 60);
  assert.equal(collision.proposedClips.find((c) => c.id === 'a1').start, 60);

  // Clips on other tracks are ignored (far on track 2 does not collide).
  const farGroup = groupClips(createGroupState(), clips, ['far', 'rev'], { id: 'gFar' });
  const farMove = moveGroup(farGroup.state, clips, 'gFar', 5);
  assert.equal(farMove.ok, true);
  assert.equal(farMove.collisions.length, 0);
  assert.equal(farMove.clips.find((c) => c.id === 'far').start, 5);
  assert.equal(farMove.clips.find((c) => c.id === 'rev').start, 15);
});

test('moveGroup updates startFrame/endFrame clips when those fields are used', () => {
  const clips = [
    { id: 'f1', track: 0, startFrame: 0, endFrame: 10 },
    { id: 'f2', track: 1, startFrame: 20, endFrame: 30 },
  ];
  const created = groupClips(createGroupState(), clips, ['f1', 'f2'], { id: 'g1' });
  const moved = moveGroup(created.state, clips, 'g1', 5);
  assert.equal(moved.ok, true);
  assert.equal(moved.clips[0].startFrame, 5);
  assert.equal(moved.clips[0].endFrame, 15);
  assert.equal(moved.clips[1].startFrame, 25);
  assert.equal(moved.clips[1].endFrame, 35);
  assert.equal('start' in moved.clips[0], false);
});

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

test('deleteGroup removes the group and all member clips atomically', () => {
  const clips = makeClips();
  const g1 = groupClips(createGroupState(), clips, ['v1', 'a1'], { id: 'g1' });
  const g2 = groupClips(g1.state, clips, ['v2', 'a2'], { id: 'g2' });
  const before = structuredClone(clips);

  const deleted = deleteGroup(g2.state, clips, 'g1');
  assert.equal(deleted.ok, true);
  assert.equal(deleted.changed, true);
  assert.equal(deleted.group.id, 'g1');
  assert.deepEqual(deleted.deletedClipIds, ['v1', 'a1']);
  assert.deepEqual(deleted.remainingClips.map((c) => c.id), [
    'v2', 'a2', 'v3', 'over', 'far', 'locked', 'trackLocked', 'rev', 'bad',
  ]);
  assert.deepEqual(deleted.clips, deleted.remainingClips);
  assert.deepEqual(deleted.state.groups.map((group) => group.id), ['g2']);
  assert.deepEqual(clips, before);
});

test('deleteGroup blocks on locked clips and reports missing groups', () => {
  const { clips, state } = grouped();
  const lockedClips = clips.map((clip) =>
    clip.id === 'v1' ? { ...clip, locked: true } : clip,
  );

  const locked = deleteGroup(state, lockedClips, 'g1');
  assert.equal(locked.ok, false);
  assert.equal(locked.reason.code, REASON_CODES.LOCKED_CLIP);
  assert.deepEqual(locked.reason.lockedClipIds, ['v1']);
  assert.deepEqual(locked.deletedClipIds, []);
  assert.deepEqual(locked.state.groups.map((group) => group.id), ['g1']);
  assert.deepEqual(locked.clips, lockedClips);

  const missing = deleteGroup(state, clips, 'nope');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason.code, REASON_CODES.GROUP_NOT_FOUND);
});

// ---------------------------------------------------------------------------
// UI overlays
// ---------------------------------------------------------------------------

test('computeGroupOverlays exposes icon badge and thin outline data', () => {
  const { clips, state } = grouped();
  const overlays = computeGroupOverlays(clips, state);
  assert.equal(overlays.length, 1);
  const overlay = overlays[0];
  assert.equal(overlay.groupId, 'g1');
  assert.equal(overlay.icon, 'group');
  assert.deepEqual(overlay.badge, { icon: 'group', size: 'small' });
  assert.deepEqual(overlay.outline, { style: 'thin' });
  assert.deepEqual(overlay.bounds, { startFrame: 0, endFrame: 50 });
  assert.deepEqual(overlay.tracks, [0, 1]);
  assert.equal(overlay.clipCount, 2);
  assert.equal(Object.isFrozen(overlay), true);
  assert.deepEqual(computeGroupOverlays(clips, {}), []);
});

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

test('serializeState and deserializeState round-trip flat groups', () => {
  const clips = makeClips();
  const state = groupClips(
    groupClips(createGroupState(), clips, ['v1', 'a1'], { id: 'g1' }).state,
    clips,
    ['v2', 'a2'],
    { id: 'g2' },
  ).state;

  const json = serializeState(state);
  const parsed = JSON.parse(json);
  assert.equal(parsed.version, STATE_VERSION);
  assert.deepEqual(parsed.groups, [
    { id: 'g1', clipIds: ['v1', 'a1'] },
    { id: 'g2', clipIds: ['v2', 'a2'] },
  ]);

  const restored = deserializeState(json);
  assert.deepEqual(restored.groups, state.groups);
  assert.equal(Object.isFrozen(restored), true);
  assert.deepEqual(deserializeState(parsed).groups, state.groups);
  assert.equal(serializeState(restored), json);
});

test('deserializeState rejects malformed, nested, duplicate and wrong-version data', () => {
  assert.equal(deserializeState('{broken'), null);
  assert.equal(deserializeState(null), null);
  assert.equal(deserializeState({ groups: 'nope' }), null);
  assert.equal(deserializeState({ version: 99, groups: [] }), null);
  assert.equal(deserializeState({ groups: [{ id: 'g1', clipIds: ['v1'] }] }), null);
  assert.equal(deserializeState({ groups: [{ id: 'g1', clipIds: ['v1', 'v1'] }] }), null);
  assert.equal(deserializeState({
    groups: [
      { id: 'g1', clipIds: ['v1', 'a1'] },
      { id: 'g2', clipIds: ['a1', 'v2'] },
    ],
  }), null);
  assert.equal(deserializeState({
    groups: [
      { id: 'g1', clipIds: ['v1', 'a1'] },
      { id: 'g1', clipIds: ['v2', 'a2'] },
    ],
  }), null);
  assert.equal(deserializeState({ groups: [{ id: '', clipIds: ['v1', 'a1'] }] }), null);
  assert.equal(deserializeState({ groups: [{ id: 'g1', clipIds: ['v1', ''] }] }), null);
});

// ---------------------------------------------------------------------------
// AI / API recipe
// ---------------------------------------------------------------------------

test('applyRecipe runs group, moveGroup, ungroup and deleteGroup in order', () => {
  const clips = makeClips();
  const recipe = [
    { action: ACTIONS.GROUP, groupId: 'g1', clipIds: ['v1', 'a1'] },
    { action: ACTIONS.MOVE_GROUP, groupId: 'g1', delta: 10 },
    { action: ACTIONS.GROUP, groupId: 'g2', clipIds: ['v2', 'a2'] },
    { action: ACTIONS.DELETE_GROUP, groupId: 'g1' },
    { action: ACTIONS.UNGROUP, groupId: 'g2' },
  ];
  const result = applyRecipe(createGroupState(), clips, recipe);
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 5);
  assert.deepEqual(result.results.map((r) => r.groupId), ['g1', 'g1', 'g2', 'g1', 'g2']);
  assert.deepEqual(result.state.groups, []);
  // v1/a1 were moved then deleted; v2/a2 remain untouched.
  assert.equal(result.clips.some((c) => c.id === 'v1'), false);
  assert.equal(result.clips.find((c) => c.id === 'v2').start, 60);
});

test('applyRecipe stops at the first failure and keeps prior state and clips', () => {
  const clips = makeClips();
  const recipe = [
    { action: ACTIONS.GROUP, groupId: 'g1', clipIds: ['v1', 'a1'] },
    { action: ACTIONS.MOVE_GROUP, groupId: 'g1', delta: 60 },
    { action: ACTIONS.UNGROUP, groupId: 'g1' },
  ];
  const result = applyRecipe(createGroupState(), clips, recipe);
  assert.equal(result.ok, false);
  assert.equal(result.stepIndex, 1);
  assert.equal(result.reason.code, REASON_CODES.GROUP_COLLISION);
  assert.equal(result.results.length, 1);
  assert.deepEqual(result.state.groups, [{ id: 'g1', clipIds: ['v1', 'a1'] }]);
  assert.deepEqual(result.clips, clips);
});

test('applyRecipe and applyCommand return deterministic errors for bad input', () => {
  const clips = makeClips();
  const badRecipe = applyRecipe(createGroupState(), clips, 'not-an-array');
  assert.equal(badRecipe.ok, false);
  assert.equal(badRecipe.reason.code, REASON_CODES.INVALID_INPUT);
  assert.deepEqual(badRecipe.results, []);

  const unknown = applyRecipe(createGroupState(), clips, [{ action: 'explode' }]);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason.code, REASON_CODES.UNKNOWN_ACTION);
  assert.equal(unknown.stepIndex, 0);

  const direct = applyCommand(createGroupState(), clips, {
    action: ACTIONS.GROUP,
    clipIds: ['v1', 'a1'],
  });
  assert.equal(direct.ok, true);
  assert.equal(direct.group.id, 'g1');

  const notObject = applyCommand(createGroupState(), clips, null);
  assert.equal(notObject.reason.code, REASON_CODES.INVALID_INPUT);
});
