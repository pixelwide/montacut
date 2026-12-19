import test from 'node:test';
import assert from 'node:assert/strict';

import {
  REASON_CODES,
  EDIT_OPERATIONS,
  BADGE_STAGES,
  compareClips,
  indexClips,
  createLinkState,
  getLinkedCompanion,
  linkClips,
  unlinkClips,
  unlinkWithSelection,
  expandSelectionWithLinks,
  createGroupState,
  getGroupForClip,
  getGroupById,
  getGroupClips,
  groupClips,
  ungroupClips,
  moveGroup,
  collectPropagationTargets,
  planEditPropagation,
  applyPropagatedDelete,
  getClipBadges,
  getGroupBoundaries,
  getActionAvailability,
  computeScreenState,
} from '../src/modules/clip-link-group-ui.mjs';

function makeClips() {
  return [
    { id: 'v1', track: 0, start: 0, end: 5, mediaType: 'video' },
    { id: 'a1', track: 1, start: 0, end: 5, mediaType: 'audio' },
    { id: 'v2', track: 0, start: 5, end: 10, mediaType: 'video' },
    { id: 'a2', track: 1, start: 5, end: 10, mediaType: 'audio' },
    { id: 'v3', track: 0, start: 10, end: 14, mediaType: 'video' },
    { id: 'a3', track: 1, start: 10, end: 14, mediaType: 'audio' },
    { id: 'over', track: 0, start: 12, end: 16, mediaType: 'video' },
    { id: 'far', track: 2, start: 0, end: 3, mediaType: 'video' },
  ];
}

function linkedPair() {
  const clips = makeClips();
  const links = linkClips(createLinkState(), clips, 'v1', 'a1');
  assert.equal(links.ok, true);
  return { clips, links: links.state };
}

// ---------------------------------------------------------------------------
// Link state model
// ---------------------------------------------------------------------------

test('createLinkState normalizes pairs, drops self/invalid/conflicting links, and freezes', () => {
  const state = createLinkState({
    pairs: [
      ['b', 'a'],
      ['a', 'c'], // a already linked -> dropped
      ['x', 'x'], // self -> dropped
      { a: 'c', b: 'd' },
      ['e'], // malformed -> dropped
    ],
  });
  assert.deepEqual(
    state.pairs.map((p) => [p.a, p.b]),
    [
      ['a', 'b'],
      ['c', 'd'],
    ],
  );
  assert.equal(Object.isFrozen(state), true);
  assert.equal(Object.isFrozen(state.pairs), true);
  assert.equal(Object.isFrozen(state.pairs[0]), true);
  // array input is accepted too
  assert.deepEqual(createLinkState([['y', 'x']]).pairs, [{ a: 'x', b: 'y' }]);
});

test('linkClips links a video/audio pair in both directions', () => {
  const clips = makeClips();
  const initial = createLinkState();
  const result = linkClips(initial, clips, 'v1', 'a1');
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(result.reason, null);
  assert.deepEqual(result.pair, { a: 'a1', b: 'v1' });
  assert.equal(getLinkedCompanion(result.state, 'v1'), 'a1');
  assert.equal(getLinkedCompanion(result.state, 'a1'), 'v1');
  assert.equal(getLinkedCompanion(result.state, 'v2'), null);
  assert.equal(initial.pairs.length, 0, 'input state is not mutated');
});

test('linkClips rejects missing clips and self-link with reasons', () => {
  const clips = makeClips();
  const state = createLinkState();

  const missingA = linkClips(state, clips, 'nope', 'a1');
  assert.equal(missingA.ok, false);
  assert.equal(missingA.reason.code, REASON_CODES.MISSING_CLIP);
  assert.equal(missingA.reason.clipId, 'nope');
  assert.equal(missingA.changed, false);

  const missingB = linkClips(state, clips, 'v1', 'nope');
  assert.equal(missingB.reason.code, REASON_CODES.MISSING_CLIP);
  assert.equal(missingB.reason.clipId, 'nope');

  const same = linkClips(state, clips, 'v1', 'v1');
  assert.equal(same.ok, false);
  assert.equal(same.reason.code, REASON_CODES.SAME_CLIP);
  assert.equal(same.state.pairs.length, 0);
});

test('linkClips rejects re-linking the same pair and already-linked clips with conflict details', () => {
  const { clips, links } = linkedPair();

  const again = linkClips(links, clips, 'v1', 'a1');
  assert.equal(again.ok, false);
  assert.equal(again.reason.code, REASON_CODES.ALREADY_LINKED);
  assert.equal(again.reason.clipId, 'v1');
  assert.equal(again.reason.partnerId, 'a1');
  assert.deepEqual(again.state.pairs, links.pairs);

  const conflict = linkClips(links, clips, 'v1', 'a2');
  assert.equal(conflict.ok, false);
  assert.equal(conflict.reason.code, REASON_CODES.CLIP_ALREADY_LINKED);
  assert.equal(conflict.reason.clipId, 'v1');
  assert.equal(conflict.reason.linkedTo, 'a1');
  assert.deepEqual(conflict.reason.conflicts, [
    { clipId: 'v1', linkedTo: 'a1' },
  ]);
  assert.deepEqual(conflict.state.pairs, links.pairs);

  const conflictB = linkClips(links, clips, 'v2', 'a1');
  assert.equal(conflictB.reason.code, REASON_CODES.CLIP_ALREADY_LINKED);
  assert.equal(conflictB.reason.clipId, 'a1');
  assert.equal(conflictB.reason.linkedTo, 'v1');
});

test('unlinkClips removes only the requested pair and reports missing links', () => {
  const clips = makeClips();
  const first = linkClips(createLinkState(), clips, 'v1', 'a1').state;
  const both = linkClips(first, clips, 'v2', 'a2').state;

  const result = unlinkClips(both, 'v1');
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(result.partnerId, 'a1');
  assert.deepEqual(result.state.pairs, [{ a: 'a2', b: 'v2' }]);
  assert.equal(getLinkedCompanion(result.state, 'a1'), null);
  assert.equal(getLinkedCompanion(result.state, 'v2'), 'a2');

  const missing = unlinkClips(result.state, 'v3');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason.code, REASON_CODES.NOT_LINKED);
  assert.equal(missing.changed, false);
  assert.deepEqual(missing.state.pairs, [{ a: 'a2', b: 'v2' }]);
});

test('unlinkWithSelection keeps individual clips selected after unlink', () => {
  const { clips, links } = linkedPair();
  const selection = { selectedIds: ['v1', 'a1'], anchorId: 'v1' };

  const result = unlinkWithSelection(links, selection, 'v1');
  assert.equal(result.ok, true);
  assert.equal(result.partnerId, 'a1');
  assert.deepEqual(result.selection.selectedIds, ['v1', 'a1']);
  assert.equal(result.selection.anchorId, 'v1');
  assert.deepEqual(result.linkState.pairs, []);

  // After unlink, expanding just one clip no longer pulls the companion.
  const expanded = expandSelectionWithLinks(
    result.linkState,
    clips,
    result.selection.selectedIds,
  );
  assert.deepEqual(expanded.selectedIds, ['v1', 'a1']);
  assert.deepEqual(expanded.addedIds, []);
  assert.deepEqual(expanded.companionIds, []);

  const oneExpanded = expandSelectionWithLinks(result.linkState, clips, ['v1']);
  assert.deepEqual(oneExpanded.selectedIds, ['v1']);
  assert.deepEqual(oneExpanded.addedIds, []);
});

test('expandSelectionWithLinks computes the companion selection set in timeline order', () => {
  const clips = makeClips();
  let links = createLinkState();
  links = linkClips(links, clips, 'v2', 'a2').state;
  links = linkClips(links, clips, 'v1', 'a1').state;

  const expanded = expandSelectionWithLinks(links, clips, ['v2']);
  assert.deepEqual(expanded.selectedIds, ['v2', 'a2']);
  assert.deepEqual(expanded.addedIds, ['a2']);
  assert.deepEqual(expanded.companionIds, ['a2']);
  assert.deepEqual(expanded.links, [{ clipId: 'v2', partnerId: 'a2' }]);
  assert.deepEqual(expanded.pairs, [{ a: 'a2', b: 'v2' }]);

  const both = expandSelectionWithLinks(links, clips, ['a2', 'v2', 'v2']);
  assert.deepEqual(both.selectedIds, ['v2', 'a2']);
  assert.deepEqual(both.addedIds, []);
  assert.deepEqual(both.companionIds, ['v2', 'a2']);

  const ignored = expandSelectionWithLinks(links, clips, ['v1', 'missing']);
  assert.deepEqual(ignored.selectedIds, ['v1', 'a1']);
  assert.deepEqual(ignored.addedIds, ['a1']);
});

test('link state supports numeric and string ids distinctly', () => {
  const clips = [
    { id: 1, track: 0, start: 0, end: 2 },
    { id: '1', track: 1, start: 0, end: 2 },
    { id: 2, track: 1, start: 2, end: 4 },
  ];
  const result = linkClips(createLinkState(), clips, 1, '1');
  assert.equal(result.ok, true);
  assert.equal(getLinkedCompanion(result.state, 1), '1');
  assert.equal(getLinkedCompanion(result.state, '1'), 1);
  assert.equal(getLinkedCompanion(result.state, 2), null);
});

// ---------------------------------------------------------------------------
// Group operations
// ---------------------------------------------------------------------------

test('groupClips groups selected clips in timeline order with deterministic ids', () => {
  const clips = makeClips();
  const initial = createGroupState();
  const result = groupClips(initial, clips, ['a2', 'v2']);
  assert.equal(result.ok, true);
  assert.equal(result.group.id, 'g1');
  assert.deepEqual(result.group.clipIds, ['v2', 'a2']);
  assert.equal(Object.isFrozen(result.state), true);
  assert.equal(Object.isFrozen(result.group), true);
  assert.equal(initial.groups.length, 0, 'input state is not mutated');

  const second = groupClips(result.state, clips, ['v3', 'a3']);
  assert.equal(second.group.id, 'g2');
  assert.deepEqual(
    second.state.groups.map((g) => g.id),
    ['g1', 'g2'],
  );

  const explicit = groupClips(createGroupState(), clips, ['v1', 'a1'], {
    groupId: 'intro',
  });
  assert.equal(explicit.ok, true);
  assert.equal(explicit.group.id, 'intro');
  assert.equal(getGroupById(explicit.state, 'intro').id, 'intro');
  assert.equal(getGroupForClip(explicit.state, 'a1').id, 'intro');
  assert.equal(getGroupForClip(explicit.state, 'v2'), null);
  assert.deepEqual(
    getGroupClips(explicit.state, clips, 'intro').map((c) => c.id),
    ['v1', 'a1'],
  );
});

test('groupClips rejects invalid inputs, duplicate group ids, and duplicate members', () => {
  const clips = makeClips();
  const state = createGroupState();

  const tooFew = groupClips(state, clips, ['v1']);
  assert.equal(tooFew.ok, false);
  assert.equal(tooFew.reason.code, REASON_CODES.NOT_ENOUGH_CLIPS);

  const empty = groupClips(state, clips, []);
  assert.equal(empty.reason.code, REASON_CODES.NOT_ENOUGH_CLIPS);

  const missing = groupClips(state, clips, ['v1', 'nope']);
  assert.equal(missing.reason.code, REASON_CODES.MISSING_CLIP);
  assert.equal(missing.reason.clipId, 'nope');

  const created = groupClips(state, clips, ['v1', 'a1'], { groupId: 'g1' });
  const dupId = groupClips(created.state, clips, ['v2', 'a2'], {
    groupId: 'g1',
  });
  assert.equal(dupId.reason.code, REASON_CODES.GROUP_ID_EXISTS);
  assert.equal(dupId.reason.groupId, 'g1');

  const badId = groupClips(state, clips, ['v1', 'a1'], { groupId: '' });
  assert.equal(badId.reason.code, REASON_CODES.INVALID_GROUP_ID);

  // duplicates are deduped before the minimum-size check
  const deduped = groupClips(state, clips, ['v1', 'v1']);
  assert.equal(deduped.reason.code, REASON_CODES.NOT_ENOUGH_CLIPS);
  assert.equal(deduped.reason.count, 1);
});

test('nested groups are rejected with a deterministic reason', () => {
  const clips = makeClips();
  const first = groupClips(createGroupState(), clips, ['v1', 'a1']);
  const nested = groupClips(first.state, clips, ['v1', 'v2']);
  assert.equal(nested.ok, false);
  assert.equal(nested.reason.code, REASON_CODES.CLIP_ALREADY_GROUPED);
  assert.equal(nested.reason.clipId, 'v1');
  assert.equal(nested.reason.groupId, 'g1');
  assert.deepEqual(nested.state.groups, first.state.groups);
});

test('ungroupClips dissolves by group id or member clip id and preserves clip order/track', () => {
  const clips = makeClips();
  const originalSnapshot = structuredClone(clips);
  const grouped = groupClips(createGroupState(), clips, ['v2', 'a2']);
  const withSecond = groupClips(grouped.state, clips, ['v3', 'a3']);

  const byGroup = ungroupClips(withSecond.state, clips, 'g1');
  assert.equal(byGroup.ok, true);
  assert.deepEqual(byGroup.clipIds, ['v2', 'a2']);
  assert.deepEqual(
    byGroup.state.groups.map((g) => g.id),
    ['g2'],
  );
  assert.deepEqual(byGroup.clips, originalSnapshot);
  assert.deepEqual(clips, originalSnapshot);

  const byClip = ungroupClips(byGroup.state, clips, 'a3');
  assert.equal(byClip.ok, true);
  assert.equal(byClip.group.id, 'g2');
  assert.deepEqual(byClip.state.groups, []);
  assert.deepEqual(byClip.clips, originalSnapshot);

  const missing = ungroupClips(byClip.state, clips, 'g1');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason.code, REASON_CODES.GROUP_NOT_FOUND);
});

test('moveGroup shifts all members together and clamps to bounds', () => {
  const clips = [
    { id: 'a', track: 0, start: 2, end: 4 },
    { id: 'b', track: 1, start: 3, end: 5 },
    { id: 'other', track: 0, start: 10, end: 12 },
  ];
  const grouped = groupClips(createGroupState(), clips, ['a', 'b']);
  const bounds = { start: 0, end: 12 };

  const moved = moveGroup(grouped.state, clips, 'g1', 1, { bounds });
  assert.equal(moved.ok, true);
  assert.equal(moved.delta, 1);
  assert.equal(moved.clamped, false);
  assert.equal(moved.changed, true);
  const byId = new Map(moved.clips.map((c) => [c.id, c]));
  assert.deepEqual(byId.get('a'), { id: 'a', track: 0, start: 3, end: 5 });
  assert.deepEqual(byId.get('b'), { id: 'b', track: 1, start: 4, end: 6 });
  assert.deepEqual(byId.get('other'), {
    id: 'other',
    track: 0,
    start: 10,
    end: 12,
  });
  assert.deepEqual(clips[0], { id: 'a', track: 0, start: 2, end: 4 });

  const lowerClamp = moveGroup(grouped.state, clips, 'g1', -100, { bounds });
  assert.equal(lowerClamp.ok, true);
  assert.equal(lowerClamp.delta, -2);
  assert.equal(lowerClamp.clamped, true);
  assert.deepEqual(
    lowerClamp.clips.slice(0, 2).map((c) => [c.start, c.end]),
    [
      [0, 2],
      [1, 3],
    ],
  );

  const upperClamp = moveGroup(grouped.state, clips, 'g1', 100, {
    bounds: { start: 0, end: 10 },
  });
  assert.equal(upperClamp.ok, true);
  assert.equal(upperClamp.delta, 5); // maxEnd 5 -> 10 (touches other at 10)
  assert.equal(upperClamp.clamped, true);
  assert.deepEqual(
    upperClamp.clips.slice(0, 2).map((c) => [c.start, c.end]),
    [
      [7, 9],
      [8, 10],
    ],
  );

  // delta 0 -> ok, unchanged, not changed
  const zero = moveGroup(grouped.state, clips, 'g1', 0, { bounds });
  assert.equal(zero.ok, true);
  assert.equal(zero.changed, false);
  assert.equal(zero.delta, 0);
});

test('moveGroup detects collisions after clamping and blocks partial moves', () => {
  const clips = [
    { id: 'v1', track: 0, start: 0, end: 5 },
    { id: 'a1', track: 1, start: 0, end: 5 },
    { id: 'blockerV', track: 0, start: 8, end: 10 },
    { id: 'blockerA', track: 1, start: 9, end: 11 },
  ];
  const grouped = groupClips(createGroupState(), clips, ['v1', 'a1']);

  // Moving by 3 puts v1 at [3,8], touching blockerV at 8 (allowed).
  const touching = moveGroup(grouped.state, clips, 'g1', 3, {
    bounds: { start: 0, end: 20 },
  });
  assert.equal(touching.ok, true);
  assert.deepEqual(touching.collisions, []);

  // Moving by 4 overlaps only the video blocker; audio still touches at 9.
  const collidedOne = moveGroup(grouped.state, clips, 'g1', 4, {
    bounds: { start: 0, end: 20 },
  });
  assert.equal(collidedOne.ok, false);
  assert.equal(collidedOne.changed, false);
  assert.equal(collidedOne.reason.code, REASON_CODES.GROUP_COLLISION);
  assert.equal(collidedOne.clamped, false);
  assert.deepEqual(collidedOne.clips, clips);
  assert.equal(collidedOne.proposedClips[0].start, 4);
  assert.deepEqual(collidedOne.collisions, [
    {
      clipId: 'v1',
      otherId: 'blockerV',
      track: 0,
      overlapStart: 8,
      overlapEnd: 9,
    },
  ]);

  // Moving by 5 overlaps both the video and audio blockers.
  const collidedBoth = moveGroup(grouped.state, clips, 'g1', 5, {
    bounds: { start: 0, end: 20 },
  });
  assert.equal(collidedBoth.ok, false);
  assert.equal(collidedBoth.collisions.length, 2);
  assert.deepEqual(collidedBoth.collisions, [
    {
      clipId: 'v1',
      otherId: 'blockerV',
      track: 0,
      overlapStart: 8,
      overlapEnd: 10,
    },
    {
      clipId: 'a1',
      otherId: 'blockerA',
      track: 1,
      overlapStart: 9,
      overlapEnd: 10,
    },
  ]);

  // Clamp can bring a requested move into a collision-free position.
  const clampedIntoFree = moveGroup(grouped.state, clips, 'g1', 100, {
    bounds: { start: 0, end: 8 },
  });
  assert.equal(clampedIntoFree.delta, 3);
  assert.equal(clampedIntoFree.clamped, true);
  assert.equal(clampedIntoFree.ok, true);
});

test('moveGroup ignores non-overlapping tracks and reports invalid arguments', () => {
  const clips = [
    { id: 'a', track: 0, start: 0, end: 2 },
    { id: 'b', track: 1, start: 0, end: 2 },
    { id: 'other', track: 2, start: 2, end: 4 },
  ];
  const grouped = groupClips(createGroupState(), clips, ['a', 'b']);
  const moved = moveGroup(grouped.state, clips, 'g1', 2, {
    bounds: { start: 0, end: 10 },
  });
  assert.equal(moved.ok, true);
  assert.equal(moved.delta, 2);

  const missing = moveGroup(grouped.state, clips, 'nope', 1);
  assert.equal(missing.reason.code, REASON_CODES.GROUP_NOT_FOUND);

  const badDelta = moveGroup(grouped.state, clips, 'g1', Number.NaN);
  assert.equal(badDelta.reason.code, REASON_CODES.INVALID_DELTA);

  const badBounds = moveGroup(grouped.state, clips, 'g1', 1, {
    bounds: { start: 5, end: 1 },
  });
  assert.equal(badBounds.reason.code, REASON_CODES.INVALID_BOUNDS);

  const nonFiniteBounds = moveGroup(grouped.state, clips, 'g1', 1, {
    bounds: { start: 0, end: Number.POSITIVE_INFINITY },
  });
  assert.equal(nonFiniteBounds.reason.code, REASON_CODES.INVALID_BOUNDS);

  const emptyGroup = createGroupState([{ id: 'g1', clipIds: ['ghost'] }]);
  const empty = moveGroup(emptyGroup, clips, 'g1', 1);
  assert.equal(empty.reason.code, REASON_CODES.EMPTY_GROUP);
});

// ---------------------------------------------------------------------------
// Edit propagation
// ---------------------------------------------------------------------------

test('collectPropagationTargets expands links and groups transitively', () => {
  const clips = makeClips();
  let links = createLinkState();
  links = linkClips(links, clips, 'v1', 'a1').state;
  links = linkClips(links, clips, 'v2', 'a2').state;
  const grouped = groupClips(createGroupState(), clips, ['a1', 'v2']);

  // v1 -> linked a1 -> grouped v2 -> linked a2
  const expanded = collectPropagationTargets(
    ['v1'],
    clips,
    links,
    grouped.state,
  );
  assert.deepEqual(expanded.primaryIds, ['v1']);
  assert.deepEqual(expanded.targetIds, ['v1', 'v2', 'a1', 'a2']);
  assert.deepEqual(expanded.companionIds, ['v2', 'a1', 'a2']);
  assert.deepEqual(expanded.groupIds, ['g1']);
  assert.deepEqual(expanded.linkedPairs, [
    { a: 'a1', b: 'v1' },
    { a: 'a2', b: 'v2' },
  ]);
});

test('planEditPropagation returns companion targets for trim, split, and delete', () => {
  const { clips, links } = linkedPair();
  const grouped = groupClips(createGroupState(), clips, ['v2', 'a2']);

  for (const operation of ['trim', 'split', 'delete']) {
    const plan = planEditPropagation(
      operation,
      ['v1'],
      clips,
      links,
      grouped.state,
    );
    assert.equal(plan.ok, true);
    assert.equal(plan.operation, operation);
    assert.deepEqual(plan.targetIds, ['v1', 'a1']);
    assert.deepEqual(plan.primaryIds, ['v1']);
    assert.deepEqual(plan.companionIds, ['a1']);
    assert.deepEqual(plan.appliedIds, ['v1', 'a1']);
    assert.deepEqual(plan.blocked, []);
    assert.equal(plan.reason, null);
  }

  const groupPlan = planEditPropagation(
    EDIT_OPERATIONS.DELETE,
    ['v2'],
    clips,
    links,
    grouped.state,
  );
  assert.equal(groupPlan.ok, true);
  assert.deepEqual(groupPlan.targetIds, ['v2', 'a2']);
  assert.deepEqual(groupPlan.groupIds, ['g1']);
});

test('planEditPropagation blocks locked clips and returns no applied targets (no partial apply)', () => {
  const clips = makeClips();
  clips[0].locked = true; // v1 locked
  const links = linkClips(createLinkState(), clips, 'v1', 'a1').state;

  const plan = planEditPropagation('delete', ['a1'], clips, links, createGroupState());
  assert.equal(plan.ok, false);
  assert.equal(plan.reason.code, REASON_CODES.LOCKED_CLIP);
  assert.equal(plan.reason.clipId, 'v1');
  assert.deepEqual(plan.targetIds, ['v1', 'a1']);
  assert.deepEqual(plan.appliedIds, []);
  assert.deepEqual(plan.blocked, [
    { clipId: 'v1', code: REASON_CODES.LOCKED_CLIP, track: 0 },
  ]);

  const planWithLockedClipOption = planEditPropagation(
    'trim',
    ['v2'],
    makeClips(),
    createLinkState(),
    createGroupState(),
    { lockedClipIds: ['v2'] },
  );
  assert.equal(planWithLockedClipOption.ok, false);
  assert.equal(planWithLockedClipOption.reason.code, REASON_CODES.LOCKED_CLIP);
  assert.deepEqual(planWithLockedClipOption.appliedIds, []);
});

test('planEditPropagation blocks locked tracks from options or clip flags', () => {
  const clips = makeClips();
  const grouped = groupClips(createGroupState(), clips, ['v1', 'a1']);

  const plan = planEditPropagation(
    'split',
    ['v1'],
    clips,
    createLinkState(),
    grouped.state,
    { lockedTrackIds: [1] }, // a1 is on track 1
  );
  assert.equal(plan.ok, false);
  assert.equal(plan.reason.code, REASON_CODES.LOCKED_TRACK);
  assert.equal(plan.reason.track, 1);
  assert.equal(plan.reason.clipId, 'a1');
  assert.deepEqual(plan.appliedIds, []);
  assert.deepEqual(plan.blocked, [
    { clipId: 'a1', code: REASON_CODES.LOCKED_TRACK, track: 1 },
  ]);

  const flagged = makeClips();
  flagged[4].trackLocked = true; // v3
  const flaggedPlan = planEditPropagation(
    'delete',
    ['v3'],
    flagged,
    createLinkState(),
    createGroupState(),
    { lockedTracks: ['1'] }, // string track id should not match numeric track
  );
  assert.equal(flaggedPlan.ok, false);
  assert.equal(flaggedPlan.reason.code, REASON_CODES.LOCKED_TRACK);
  assert.equal(flaggedPlan.reason.clipId, 'v3');
});

test('planEditPropagation validates operation, targets, and missing clips', () => {
  const clips = makeClips();
  const badOp = planEditPropagation(
    'copy',
    ['v1'],
    clips,
    createLinkState(),
    createGroupState(),
  );
  assert.equal(badOp.ok, false);
  assert.equal(badOp.reason.code, REASON_CODES.INVALID_OPERATION);

  const noTargets = planEditPropagation(
    'delete',
    [],
    clips,
    createLinkState(),
    createGroupState(),
  );
  assert.equal(noTargets.reason.code, REASON_CODES.NO_TARGETS);

  const missing = planEditPropagation(
    'delete',
    ['v1', 'ghost'],
    clips,
    createLinkState(),
    createGroupState(),
  );
  assert.equal(missing.reason.code, REASON_CODES.MISSING_CLIP);
  assert.equal(missing.reason.clipId, 'ghost');
  assert.deepEqual(missing.appliedIds, []);
});

test('applyPropagatedDelete removes companions atomically and cleans links/groups', () => {
  const clips = makeClips();
  let links = linkClips(createLinkState(), clips, 'v1', 'a1').state;
  links = linkClips(links, clips, 'v2', 'a2').state;
  let groups = groupClips(createGroupState(), clips, ['a1', 'v2']).state;
  groups = groupClips(groups, clips, ['v3', 'a3']).state;

  // deleting v1 pulls linked a1, which pulls grouped v2, which pulls linked a2
  const result = applyPropagatedDelete(['v1'], clips, links, groups);
  assert.equal(result.ok, true);
  assert.deepEqual(result.deletedIds, ['v1', 'v2', 'a1', 'a2']);
  assert.deepEqual(
    result.clips.map((c) => c.id),
    ['v3', 'a3', 'over', 'far'],
  );
  assert.deepEqual(result.linkState.pairs, []);
  // g1 had all members deleted -> dissolved; g2 survives
  assert.deepEqual(
    result.groupState.groups.map((g) => g.id),
    ['g2'],
  );
  assert.deepEqual(result.groupState.groups[0].clipIds, ['v3', 'a3']);
  assert.equal(clips.length, 8, 'input clips are not mutated');
  assert.equal(links.pairs.length, 2, 'input link state is not mutated');
});

test('applyPropagatedDelete dissolves groups when members are deleted', () => {
  const clips = makeClips();
  const groups = groupClips(createGroupState(), clips, ['v1', 'a1']).state;
  const result = applyPropagatedDelete(['v1'], clips, createLinkState(), groups);
  assert.equal(result.ok, true);
  assert.deepEqual(result.deletedIds, ['v1', 'a1']);
  assert.deepEqual(result.groupState.groups, []);

  // Editing one member propagates to every member of the group.
  const three = makeClips();
  const grouped = groupClips(createGroupState(), three, ['v1', 'v2', 'a2']).state;
  const groupDelete = applyPropagatedDelete(
    ['v1'],
    three,
    createLinkState(),
    grouped,
  );
  assert.equal(groupDelete.ok, true);
  assert.deepEqual(groupDelete.deletedIds, ['v1', 'v2', 'a2']);
  assert.deepEqual(groupDelete.groupState.groups, []);
});

test('applyPropagatedDelete leaves everything untouched when a companion is locked', () => {
  const clips = makeClips();
  clips[1].locked = true; // a1 locked
  const links = linkClips(createLinkState(), clips, 'v1', 'a1').state;
  const groups = groupClips(createGroupState(), clips, ['v2', 'a2']).state;

  const result = applyPropagatedDelete(['v1'], clips, links, groups);
  assert.equal(result.ok, false);
  assert.equal(result.reason.code, REASON_CODES.LOCKED_CLIP);
  assert.deepEqual(result.deletedIds, []);
  assert.equal(result.changed, false);
  assert.deepEqual(result.clips, clips);
  assert.deepEqual(result.linkState.pairs, links.pairs);
  assert.deepEqual(result.groupState.groups, groups.groups);
});

// ---------------------------------------------------------------------------
// Screen state output
// ---------------------------------------------------------------------------

test('getClipBadges reports none/link/group/both stages in timeline order', () => {
  const clips = makeClips();
  let links = linkClips(createLinkState(), clips, 'v1', 'a1').state;
  let groups = groupClips(createGroupState(), clips, ['a1', 'v2']).state;
  links = linkClips(links, clips, 'v2', 'a2').state;

  const badges = getClipBadges(clips, links, groups);
  const byId = new Map(badges.map((b) => [b.clipId, b]));

  assert.equal(byId.get('v1').badgeStage, BADGE_STAGES.LINK);
  assert.equal(byId.get('v1').badgeLevel, 1);
  assert.deepEqual(byId.get('v1').badges, ['link']);
  assert.deepEqual(byId.get('v1').link, {
    linked: true,
    level: 1,
    partnerId: 'a1',
    badge: 'link',
  });
  assert.equal(byId.get('v1').group.grouped, false);

  // a1 is linked to v1 and grouped with v2 -> both
  assert.equal(byId.get('a1').badgeStage, BADGE_STAGES.BOTH);
  assert.equal(byId.get('a1').badgeLevel, 2);
  assert.deepEqual(byId.get('a1').badges, ['link', 'group']);
  assert.equal(byId.get('a1').group.groupId, 'g1');

  // v2 is grouped and linked -> both
  assert.equal(byId.get('v2').badgeStage, BADGE_STAGES.BOTH);
  assert.equal(byId.get('v2').link.partnerId, 'a2');

  // v3 is unrelated
  assert.equal(byId.get('v3').badgeStage, BADGE_STAGES.NONE);
  assert.equal(byId.get('v3').badgeLevel, 0);
  assert.deepEqual(byId.get('v3').badges, []);

  // timeline order (track, start, end, id)
  assert.deepEqual(
    badges.map((b) => b.clipId),
    ['v1', 'v2', 'v3', 'over', 'a1', 'a2', 'a3', 'far'],
  );
});

test('getGroupBoundaries computes time/track display ranges and per-track ranges', () => {
  const clips = [
    { id: 'a', track: 0, start: 1, end: 3 },
    { id: 'b', track: 1, start: 2, end: 6 },
    { id: 'c', track: 0, start: 4, end: 5 },
    { id: 'd', track: 2, start: 0, end: 2 },
  ];
  const groups = groupClips(createGroupState(), clips, ['a', 'b', 'c']).state;
  const boundaries = getGroupBoundaries(clips, groups);
  assert.equal(boundaries.length, 1);
  const g = boundaries[0];
  assert.equal(g.groupId, 'g1');
  assert.deepEqual(g.clipIds, ['a', 'c', 'b']);
  assert.equal(g.start, 1);
  assert.equal(g.end, 6);
  assert.equal(g.duration, 5);
  assert.equal(g.trackStart, 0);
  assert.equal(g.trackEnd, 1);
  assert.deepEqual(g.tracks, [0, 1]);
  assert.equal(g.empty, false);
  assert.deepEqual(g.trackRanges, [
    { track: 0, start: 1, end: 5, clipIds: ['a', 'c'] },
    { track: 1, start: 2, end: 6, clipIds: ['b'] },
  ]);

  // empty group (all members removed from clip list) is reported last
  const withGhost = createGroupState([
    { id: 'ghost', clipIds: ['missing'] },
    { id: 'real', clipIds: ['d', 'a'] },
  ]);
  const multi = getGroupBoundaries(clips, withGhost);
  assert.deepEqual(
    multi.map((b) => b.groupId),
    ['real', 'ghost'],
  );
  assert.equal(multi[1].empty, true);
  assert.equal(multi[1].start, null);
  assert.deepEqual(multi[1].tracks, []);
});

test('getActionAvailability returns enabled flags and disabled reasons for link/unlink', () => {
  const clips = makeClips();
  const links = linkClips(createLinkState(), clips, 'v1', 'a1').state;

  const none = getActionAvailability(clips, [], links, createGroupState());
  assert.equal(none.link.enabled, false);
  assert.equal(none.link.reason.code, REASON_CODES.NO_SELECTION);
  assert.equal(none.unlink.reason.code, REASON_CODES.NO_SELECTION);
  assert.equal(none.group.reason.code, REASON_CODES.NO_SELECTION);
  assert.equal(none.ungroup.reason.code, REASON_CODES.NO_SELECTION);

  const one = getActionAvailability(clips, ['v2'], links, createGroupState());
  assert.equal(one.link.enabled, false);
  assert.equal(one.link.reason.code, REASON_CODES.NEED_TWO_CLIPS);
  assert.equal(one.unlink.enabled, false);
  assert.equal(one.unlink.reason.code, REASON_CODES.NO_LINKED_CLIP);

  const three = getActionAvailability(
    clips,
    ['v1', 'v2', 'a2'],
    links,
    createGroupState(),
  );
  assert.equal(three.link.reason.code, REASON_CODES.NEED_TWO_CLIPS);
  assert.equal(three.link.reason.selectedCount, 3);
  assert.equal(three.group.enabled, true);

  const twoUnlinked = getActionAvailability(
    clips,
    ['v2', 'a2'],
    links,
    createGroupState(),
  );
  assert.equal(twoUnlinked.link.enabled, true);
  assert.equal(twoUnlinked.link.reason, null);
  assert.equal(twoUnlinked.unlink.enabled, false);
  assert.equal(twoUnlinked.unlink.reason.code, REASON_CODES.NO_LINKED_CLIP);
  assert.equal(twoUnlinked.group.enabled, true);

  const already = getActionAvailability(
    clips,
    ['v1', 'a1'],
    links,
    createGroupState(),
  );
  assert.equal(already.link.enabled, false);
  assert.equal(already.link.reason.code, REASON_CODES.ALREADY_LINKED);
  assert.equal(already.unlink.enabled, true);
  assert.equal(already.group.enabled, true);

  const conflict = getActionAvailability(
    clips,
    ['v1', 'v2'],
    links,
    createGroupState(),
  );
  assert.equal(conflict.link.enabled, false);
  assert.equal(conflict.link.reason.code, REASON_CODES.CLIP_ALREADY_LINKED);
  assert.equal(conflict.link.reason.clipId, 'v1');
  assert.equal(conflict.link.reason.linkedTo, 'a1');

  const linkedOnly = getActionAvailability(
    clips,
    { selectedIds: ['a1', 'ghost'] },
    links,
    createGroupState(),
  );
  assert.equal(linkedOnly.unlink.enabled, true);
  assert.equal(linkedOnly.link.reason.code, REASON_CODES.NEED_TWO_CLIPS);
});

test('getActionAvailability handles group/ungroup availability and nested rejection', () => {
  const clips = makeClips();
  const links = createLinkState();
  const groups = groupClips(createGroupState(), clips, ['v1', 'a1']).state;

  const one = getActionAvailability(clips, ['v2'], links, groups);
  assert.equal(one.group.enabled, false);
  assert.equal(one.group.reason.code, REASON_CODES.NEED_AT_LEAST_TWO_CLIPS);
  assert.equal(one.ungroup.reason.code, REASON_CODES.NO_GROUPED_CLIP);

  const groupedSelection = getActionAvailability(
    clips,
    ['v1', 'a1'],
    links,
    groups,
  );
  assert.equal(groupedSelection.group.enabled, false);
  assert.equal(
    groupedSelection.group.reason.code,
    REASON_CODES.CLIP_ALREADY_GROUPED,
  );
  assert.equal(groupedSelection.group.reason.clipId, 'v1');
  assert.equal(groupedSelection.group.reason.groupId, 'g1');
  assert.equal(groupedSelection.ungroup.enabled, true);

  const mixed = getActionAvailability(
    clips,
    ['v1', 'v2'],
    links,
    groups,
  );
  assert.equal(mixed.group.reason.code, REASON_CODES.CLIP_ALREADY_GROUPED);
  assert.equal(mixed.ungroup.enabled, true);
});

test('computeScreenState composes selection, badges, boundaries, and actions', () => {
  const clips = makeClips();
  const links = linkClips(createLinkState(), clips, 'v1', 'a1').state;
  const groups = groupClips(createGroupState(), clips, ['v2', 'a2']).state;
  const clipsSnapshot = structuredClone(clips);
  const selection = { selectedIds: ['a1', 'v1'], anchorId: 'v1' };

  const screen = computeScreenState(clips, selection, links, groups);
  assert.deepEqual(screen.selectedIds, ['v1', 'a1']);
  assert.equal(screen.clipBadges.length, clips.length);
  assert.equal(screen.groupBoundaries.length, 1);
  assert.equal(screen.groupBoundaries[0].groupId, 'g1');
  assert.equal(screen.groupBoundaries[0].start, 5);
  assert.equal(screen.groupBoundaries[0].end, 10);
  assert.equal(screen.actions.link.enabled, false);
  assert.equal(screen.actions.link.reason.code, REASON_CODES.ALREADY_LINKED);
  assert.equal(screen.actions.unlink.enabled, true);
  assert.equal(screen.actions.group.enabled, true);
  assert.equal(screen.actions.ungroup.enabled, false);
  assert.deepEqual(clips, clipsSnapshot, 'inputs are not mutated');
});

test('indexClips/compareClips provide deterministic ordering and drop invalid clips', () => {
  const clips = [
    { id: 'b', track: 1, start: 2, end: 3 },
    { id: 'a', track: 0, start: 1, end: 4 },
    { id: 'swap', track: 0, start: 5, end: 2 },
    { id: '', track: 0, start: 0, end: 1 },
    { id: 'nan', track: 0, start: Number.NaN, end: 1 },
    { id: 'a', track: 2, start: 0, end: 1 }, // duplicate id -> ignored
  ];
  const index = indexClips(clips);
  assert.deepEqual(
    index.list.map((e) => e.id),
    ['a', 'swap', 'b'],
  );
  assert.equal(index.byId.get('swap').start, 2);
  assert.equal(index.byId.get('swap').end, 5);
  assert.equal(index.byId.get('a').track, 0);
  assert.equal(compareClips({ track: 0, start: 1, end: 2, id: 'x' }, { track: 0, start: 1, end: 2, id: 'y' }), -1);
});
