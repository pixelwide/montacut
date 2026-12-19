import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CLIP_REPLACE_TAKE_VERSION,
  CLIP_REPLACE_TAKE_KIND,
  CLIP_REPLACE_SELECTION_MODES,
  CLIP_REPLACE_SHORT_POLICIES,
  CLIP_REPLACE_LONG_POLICIES,
  CLIP_REPLACE_INHERIT_KEYS,
  CLIP_REPLACE_BLOCK_REASONS,
  CLIP_REPLACE_DEFAULT_OPTIONS,
  createClipReplaceState,
  normalizeClipReplaceState,
  normalizeClipReplaceClip,
  normalizeTakeCandidate,
  selectClipReplaceTarget,
  selectSameSourceClipReplaceTargets,
  setClipReplaceClips,
  setClipReplaceCandidates,
  selectClipReplaceCandidate,
  setClipReplacePolicies,
  setClipReplaceInherit,
  toggleClipReplaceInherit,
  evaluateTakeCandidateForTarget,
  evaluateTakeCandidateList,
  buildClipReplacePlan,
  applyClipReplacePlan,
  undoClipReplace,
  buildClipReplaceTakeView,
  executeClipReplaceCommand,
  runClipReplaceRecipe,
  serializeClipReplaceState,
  deserializeClipReplaceState,
} from '../src/modules/clip-replace-take-ui.mjs';

function clip(overrides = {}) {
  return {
    id: 'c1',
    trackId: 'v1',
    start: 100,
    duration: 60,
    sourceId: 'asset-a',
    sourceIn: 10,
    sourceOut: 70,
    effects: { brightness: 0.2 },
    keyframes: [{ t: 0, x: 1 }],
    subtitles: [{ text: 'hi' }],
    ...overrides,
  };
}

function candidate(overrides = {}) {
  return {
    id: 'take-1',
    name: 'Take 1',
    sourceId: 'asset-b',
    duration: 60,
    inPoint: 0,
    outPoint: 60,
    ...overrides,
  };
}

function baseState(overrides = {}) {
  return createClipReplaceState({
    clips: [
      clip(),
      clip({ id: 'c2', trackId: 'v2', start: 300, sourceId: 'asset-a' }),
      clip({ id: 'c3', start: 500, sourceId: 'asset-c' }),
    ],
    candidates: [
      candidate(),
      candidate({ id: 'take-2', name: 'Take 2', sourceId: 'asset-d', duration: 90, outPoint: 90 }),
    ],
    selectedTargetIds: ['c1'],
    selectedCandidateId: 'take-1',
    ...overrides,
  });
}

test('constants and defaults are frozen/expected', () => {
  assert.equal(CLIP_REPLACE_TAKE_VERSION, 1);
  assert.equal(CLIP_REPLACE_TAKE_KIND, 'clip-replace-take');
  assert.deepEqual([...CLIP_REPLACE_SELECTION_MODES], ['single', 'same-source']);
  assert.deepEqual([...CLIP_REPLACE_SHORT_POLICIES], ['trim', 'freeze', 'reject']);
  assert.deepEqual([...CLIP_REPLACE_LONG_POLICIES], ['trim', 'reject']);
  assert.deepEqual([...CLIP_REPLACE_INHERIT_KEYS], ['effects', 'keyframes', 'subtitles']);
  assert.equal(CLIP_REPLACE_DEFAULT_OPTIONS.shortPolicy, 'freeze');
  assert.equal(CLIP_REPLACE_DEFAULT_OPTIONS.longPolicy, 'trim');
  assert.equal(CLIP_REPLACE_DEFAULT_OPTIONS.inherit.effects, true);
  assert.equal(CLIP_REPLACE_DEFAULT_OPTIONS.inherit.keyframes, true);
  assert.equal(CLIP_REPLACE_DEFAULT_OPTIONS.inherit.subtitles, true);
  assert.ok(Object.isFrozen(CLIP_REPLACE_DEFAULT_OPTIONS));
  assert.equal(CLIP_REPLACE_BLOCK_REASONS.SOURCE_TOO_SHORT, 'source-too-short');
});

test('createClipReplaceState normalizes clips/candidates and freezes state', () => {
  const state = baseState();
  assert.equal(state.version, 1);
  assert.equal(state.kind, 'clip-replace-take');
  assert.equal(state.clips.length, 3);
  assert.equal(state.candidates.length, 2);
  assert.deepEqual(state.selectedTargetIds, ['c1']);
  assert.equal(state.selectedCandidateId, 'take-1');
  assert.equal(state.selectionMode, 'single');
  assert.equal(state.revision, 0);
  assert.ok(Object.isFrozen(state));
  assert.ok(Object.isFrozen(state.clips));
  assert.ok(Object.isFrozen(state.clips[0]));
  assert.ok(Object.isFrozen(state.candidates));
});

test('normalizeClipReplaceClip validates geometry via reused clip-duplicate validateClip', () => {
  assert.throws(() => normalizeClipReplaceClip({ id: 'x' }), /invalid clip/);
  assert.throws(
    () => normalizeClipReplaceClip(clip({ duration: 0 })),
    /invalid clip/,
  );
  assert.throws(
    () => normalizeClipReplaceClip(clip({ sourceId: '' })),
    /sourceId/,
  );
  assert.throws(
    () => normalizeClipReplaceClip(clip({ sourceIn: -1 })),
    /sourceIn/,
  );
  const normalized = normalizeClipReplaceClip({
    ...clip(),
    asset_id: 'asset-legacy',
    sourceId: undefined,
  });
  assert.equal(normalized.sourceId, 'asset-legacy');
  assert.equal(normalized.locked, false);
  assert.equal(normalized.trackLocked, false);
  assert.deepEqual(normalized.keyframes, [{ t: 0, x: 1 }]);
});

test('normalizeTakeCandidate validates range and derives name from path', () => {
  assert.throws(() => normalizeTakeCandidate(null), /object/);
  assert.throws(() => normalizeTakeCandidate(candidate({ id: '' })), /id/);
  assert.throws(() => normalizeTakeCandidate(candidate({ duration: 0 })), /duration/);
  assert.throws(() => normalizeTakeCandidate(candidate({ inPoint: -1 })), /inPoint/);
  assert.throws(
    () => normalizeTakeCandidate(candidate({ inPoint: 20, outPoint: 20 })),
    /outPoint/,
  );
  assert.throws(
    () => normalizeTakeCandidate(candidate({ outPoint: 999 })),
    /outPoint/,
  );
  const c = normalizeTakeCandidate(
    candidate({ name: undefined, path: 'C:\\media\\takes\\take_A.mov' }),
  );
  assert.equal(c.name, 'take_A.mov');
  assert.equal(c.path, 'C:/media/takes/take_A.mov');
});

test('selection: single target select/clear, unknown id is a no-op', () => {
  const s0 = baseState({ selectedTargetIds: [] });
  const s1 = selectClipReplaceTarget(s0, 'c2');
  assert.deepEqual(s1.selectedTargetIds, ['c2']);
  assert.equal(s1.selectionMode, 'single');
  assert.equal(s1.revision, 1);
  assert.notEqual(s1, s0);
  assert.equal(selectClipReplaceTarget(s1, 'missing'), s1);
  assert.equal(selectClipReplaceTarget(s1, 'c2'), s1);
  const cleared = selectClipReplaceTarget(s1, null);
  assert.deepEqual(cleared.selectedTargetIds, []);
  assert.equal(cleared.revision, 2);
});

test('selection: same-source batch selects all clips sharing sourceId only', () => {
  const s0 = baseState({ selectedTargetIds: [] });
  const s1 = selectSameSourceClipReplaceTargets(s0, 'c1');
  assert.equal(s1.selectionMode, 'same-source');
  assert.deepEqual(s1.selectedTargetIds, ['c1', 'c2']);
  assert.equal(s1.revision, 1);
  assert.equal(selectSameSourceClipReplaceTargets(s1, 'c1'), s1);
  const bySource = selectSameSourceClipReplaceTargets(s0, 'asset-c');
  assert.deepEqual(bySource.selectedTargetIds, ['c3']);
  const none = selectSameSourceClipReplaceTargets(s0, 'unknown');
  assert.equal(none, s0);
});

test('selection: same-source can exclude locked clips', () => {
  const s0 = baseState({
    clips: [clip(), clip({ id: 'c2', sourceId: 'asset-a', locked: true })],
    selectedTargetIds: [],
  });
  const s1 = selectSameSourceClipReplaceTargets(s0, 'c1', { includeLocked: false });
  assert.deepEqual(s1.selectedTargetIds, ['c1']);
  const s2 = selectSameSourceClipReplaceTargets(s0, 'c1');
  assert.deepEqual(s2.selectedTargetIds, ['c1', 'c2']);
});

test('setters: clips/candidates/candidate/policies/inherit update immutably', () => {
  const s0 = baseState();
  const s1 = setClipReplaceClips(s0, [clip({ id: 'c9', start: 900 })]);
  assert.deepEqual(s1.clips.map((c) => c.id), ['c9']);
  assert.deepEqual(s1.selectedTargetIds, []);
  assert.equal(s0.clips.length, 3);

  const s2 = setClipReplaceCandidates(s0, [candidate({ id: 'take-9' })]);
  assert.equal(s2.selectedCandidateId, null);
  assert.equal(s0.candidates.length, 2);

  const s3 = selectClipReplaceCandidate(s0, 'take-2');
  assert.equal(s3.selectedCandidateId, 'take-2');
  assert.equal(selectClipReplaceCandidate(s3, 'missing'), s3);
  const s4 = selectClipReplaceCandidate(s3, null);
  assert.equal(s4.selectedCandidateId, null);

  const s5 = setClipReplacePolicies(s0, { shortPolicy: 'trim', longPolicy: 'reject' });
  assert.equal(s5.policies.shortPolicy, 'trim');
  assert.equal(s5.policies.longPolicy, 'reject');
  assert.equal(s0.policies.shortPolicy, 'freeze');
  assert.throws(() => setClipReplacePolicies(s0, { shortPolicy: 'bad' }), /shortPolicy/);
  assert.throws(() => setClipReplacePolicies(s0, { longPolicy: 'bad' }), /longPolicy/);

  const s6 = setClipReplaceInherit(s0, { effects: false });
  assert.equal(s6.inherit.effects, false);
  assert.equal(s6.inherit.keyframes, true);
  assert.throws(() => setClipReplaceInherit(s0, { unknown: true }), /unknown/);
  assert.throws(() => setClipReplaceInherit(s0, { effects: 'yes' }), /boolean/);

  const s7 = toggleClipReplaceInherit(s0, 'keyframes');
  assert.equal(s7.inherit.keyframes, false);
  assert.equal(s0.inherit.keyframes, true);
  assert.throws(() => toggleClipReplaceInherit(s0, 'bad'), /unknown/);
});

test('evaluate: exact length applies with preserved in/out start and timeline', () => {
  const target = clip({ duration: 60, start: 100 });
  const take = candidate({ duration: 100, inPoint: 15, outPoint: 75 });
  const ev = evaluateTakeCandidateForTarget(take, target, {
    shortPolicy: 'freeze',
    longPolicy: 'trim',
  });
  assert.equal(ev.lengthStatus, 'exact');
  assert.equal(ev.decision, 'exact');
  assert.equal(ev.applicable, true);
  assert.equal(ev.blockedReason, null);
  assert.equal(ev.requiredDuration, 60);
  assert.equal(ev.availableDuration, 60);
  assert.equal(ev.delta, 0);
  assert.equal(ev.preservedInPoint, 15);
  assert.equal(ev.timelineStart, 100);
  assert.equal(ev.timelineDuration, 60);
  assert.equal(ev.sourceIn, 15);
  assert.equal(ev.sourceOut, 75);
  assert.equal(ev.freezeFrames, 0);
});

test('evaluate: short candidate with freeze policy keeps length and adds freeze frames', () => {
  const target = clip({ duration: 60, start: 100 });
  const take = candidate({ duration: 100, inPoint: 10, outPoint: 40 });
  const ev = evaluateTakeCandidateForTarget(take, target, { shortPolicy: 'freeze' });
  assert.equal(ev.lengthStatus, 'short');
  assert.equal(ev.decision, 'freeze');
  assert.equal(ev.applicable, true);
  assert.equal(ev.shortBy, 30);
  assert.equal(ev.timelineStart, 100);
  assert.equal(ev.timelineDuration, 60);
  assert.equal(ev.sourceIn, 10);
  assert.equal(ev.sourceOut, 40);
  assert.equal(ev.freezeFrames, 30);
  assert.deepEqual(ev.warnings, ['short-freeze']);
});

test('evaluate: short candidate with trim policy shortens timeline length', () => {
  const target = clip({ duration: 60, start: 100 });
  const take = candidate({ duration: 30, inPoint: 0, outPoint: 30 });
  const ev = evaluateTakeCandidateForTarget(take, target, { shortPolicy: 'trim' });
  assert.equal(ev.lengthStatus, 'short');
  assert.equal(ev.decision, 'trim');
  assert.equal(ev.applicable, true);
  assert.equal(ev.timelineStart, 100);
  assert.equal(ev.timelineDuration, 30);
  assert.equal(ev.sourceOut, 30);
  assert.equal(ev.freezeFrames, 0);
  assert.deepEqual(ev.warnings, ['short-trim']);
});

test('evaluate: short candidate with reject policy blocks', () => {
  const target = clip({ duration: 60 });
  const take = candidate({ duration: 20, outPoint: 20 });
  const ev = evaluateTakeCandidateForTarget(take, target, { shortPolicy: 'reject' });
  assert.equal(ev.lengthStatus, 'short');
  assert.equal(ev.decision, 'reject');
  assert.equal(ev.applicable, false);
  assert.equal(ev.blockedReason, 'source-too-short');
  assert.deepEqual(ev.warnings, ['short-reject']);
});

test('evaluate: long candidate trims source range or rejects by policy', () => {
  const target = clip({ duration: 60 });
  const take = candidate({ duration: 120, inPoint: 5, outPoint: 120 });
  const trim = evaluateTakeCandidateForTarget(take, target, { longPolicy: 'trim' });
  assert.equal(trim.lengthStatus, 'long');
  assert.equal(trim.decision, 'trim');
  assert.equal(trim.applicable, true);
  assert.equal(trim.longBy, 55);
  assert.equal(trim.timelineDuration, 60);
  assert.equal(trim.sourceIn, 5);
  assert.equal(trim.sourceOut, 65);
  assert.deepEqual(trim.warnings, ['long-trim']);

  const reject = evaluateTakeCandidateForTarget(take, target, { longPolicy: 'reject' });
  assert.equal(reject.lengthStatus, 'long');
  assert.equal(reject.decision, 'reject');
  assert.equal(reject.applicable, false);
  assert.equal(reject.blockedReason, 'source-too-long');
});

test('evaluate: invalid target/candidate inputs return blocked evaluations', () => {
  const badTarget = evaluateTakeCandidateForTarget(candidate(), { id: 'x' }, {});
  assert.equal(badTarget.lengthStatus, 'invalid');
  assert.equal(badTarget.applicable, false);
  assert.equal(badTarget.blockedReason, 'target-invalid');

  const badCandidate = evaluateTakeCandidateForTarget(
    { id: 'bad', duration: -1 },
    clip(),
    {},
  );
  assert.equal(badCandidate.lengthStatus, 'invalid');
  assert.equal(badCandidate.applicable, false);
  assert.equal(badCandidate.blockedReason, 'candidate-invalid');
});

test('evaluateTakeCandidateList returns one evaluation per candidate for target', () => {
  const state = baseState({
    candidates: [
      candidate({ id: 'exact', duration: 60, outPoint: 60 }),
      candidate({ id: 'short', duration: 30, outPoint: 30 }),
      candidate({ id: 'long', duration: 90, outPoint: 90 }),
    ],
  });
  const list = evaluateTakeCandidateList(state, 'c1');
  assert.equal(list.length, 3);
  assert.deepEqual(list.map((e) => e.lengthStatus), ['exact', 'short', 'long']);
  assert.deepEqual(list.map((e) => e.targetId), ['c1', 'c1', 'c1']);
  assert.deepEqual(evaluateTakeCandidateList(state, 'missing'), []);
});

test('plan: no targets, no candidate, project locked/read-only blocked reasons', () => {
  const noTargets = buildClipReplacePlan(baseState({ selectedTargetIds: [] }));
  assert.equal(noTargets.canApply, false);
  assert.equal(noTargets.blockedReason, 'no-targets');
  assert.equal(noTargets.entries.length, 0);

  const noCandidate = buildClipReplacePlan(baseState({ selectedCandidateId: null }));
  assert.equal(noCandidate.canApply, false);
  assert.equal(noCandidate.blockedReason, 'no-candidate');
  assert.equal(noCandidate.entries[0].blockedReason, 'no-candidate');

  const locked = buildClipReplacePlan(baseState({ project: { locked: true } }));
  assert.equal(locked.canApply, false);
  assert.equal(locked.blockedReason, 'project-locked');
  assert.equal(locked.entries[0].blockedReason, 'project-locked');

  const readOnly = buildClipReplacePlan(baseState({ project: { readOnly: true } }));
  assert.equal(readOnly.blockedReason, 'project-read-only');
});

test('plan: locked target/track blocks only that target; partial plan canApply', () => {
  const state = baseState({
    clips: [
      clip(),
      clip({ id: 'c2', sourceId: 'asset-a', locked: true }),
      clip({ id: 'c3', sourceId: 'asset-a', trackLocked: true }),
    ],
    selectedTargetIds: ['c1', 'c2', 'c3'],
    selectionMode: 'same-source',
  });
  const plan = buildClipReplacePlan(state);
  assert.equal(plan.targetCount, 3);
  assert.equal(plan.applicableCount, 1);
  assert.equal(plan.blockedCount, 2);
  assert.equal(plan.canApply, true);
  assert.equal(plan.allApplicable, false);
  assert.equal(plan.blockedReason, null);
  assert.equal(plan.entries[0].status, 'applicable');
  assert.equal(plan.entries[1].blockedReason, 'target-locked');
  assert.equal(plan.entries[2].blockedReason, 'target-locked');
});

test('plan: inherit toggles decide whether effects/keyframes/subtitles carry over', () => {
  const state = baseState({
    inherit: { effects: false, keyframes: true, subtitles: false },
  });
  const plan = buildClipReplacePlan(state);
  const entry = plan.entries[0];
  assert.deepEqual(entry.inherited, { effects: false, keyframes: true, subtitles: false });
  assert.equal(entry.replacedClip.effects, null);
  assert.deepEqual(entry.replacedClip.keyframes, [{ t: 0, x: 1 }]);
  assert.deepEqual(entry.replacedClip.subtitles, []);
  assert.equal(entry.replacedClip.sourceId, 'asset-b');
  assert.equal(entry.replacedClip.start, 100);
  assert.equal(entry.replacedClip.duration, 60);
  assert.equal(entry.replacedClip.takeId, 'take-1');

  const allOn = buildClipReplacePlan(baseState());
  assert.deepEqual(allOn.entries[0].replacedClip.effects, { brightness: 0.2 });
  assert.deepEqual(allOn.entries[0].replacedClip.subtitles, [{ text: 'hi' }]);
});

test('plan: policies control short/long decisions per target entry', () => {
  const state = baseState({
    candidates: [candidate({ duration: 30, outPoint: 30 })],
    policies: { shortPolicy: 'reject' },
  });
  const plan = buildClipReplacePlan(state);
  assert.equal(plan.canApply, false);
  assert.equal(plan.blockedReason, 'source-too-short');
  assert.equal(plan.entries[0].lengthStatus, 'short');
  assert.equal(plan.entries[0].decision, 'reject');
  assert.equal(plan.entries[0].replacedClip, null);

  const freezePlan = buildClipReplacePlan(state, { policies: { shortPolicy: 'freeze' } });
  assert.equal(freezePlan.canApply, true);
  assert.equal(freezePlan.entries[0].freezeFrames, 30);
  assert.equal(freezePlan.entries[0].timelineDuration, 60);
});

test('apply: replaces applicable clips in place, records snapshot, and undoes exactly', () => {
  const state = baseState({
    clips: [
      clip(),
      clip({ id: 'c2', sourceId: 'asset-a', locked: true }),
    ],
    selectedTargetIds: ['c1', 'c2'],
    selectionMode: 'same-source',
  });
  const beforeClips = state.clips.map((c) => JSON.parse(JSON.stringify(c)));
  const applied = applyClipReplacePlan(state);
  assert.equal(applied.ok, true);
  assert.equal(applied.replacements.length, 1);
  assert.equal(applied.skipped.length, 1);
  assert.equal(applied.skipped[0].targetId, 'c2');
  assert.equal(applied.state.clips[0].sourceId, 'asset-b');
  assert.equal(applied.state.clips[0].takeId, 'take-1');
  assert.equal(applied.state.clips[0].start, 100);
  assert.equal(applied.state.clips[1].sourceId, 'asset-a');
  assert.equal(applied.state.applied.entries.length, 1);
  assert.equal(applied.state.applied.skipped[0].blockedReason, 'target-locked');
  assert.equal(applied.state.undo.entries.length, 1);
  assert.equal(applied.state.undo.entries[0].id, 'c1');
  assert.equal(applied.state.revision, 1);

  const undone = undoClipReplace(applied.state);
  assert.equal(undone.ok, true);
  assert.equal(undone.state.clips[0].sourceId, 'asset-a');
  assert.equal(undone.state.clips[0].takeId, undefined);
  assert.deepEqual(
    undone.state.clips.map((c) => JSON.parse(JSON.stringify(c))),
    beforeClips,
  );
  assert.equal(undone.state.applied, null);
  assert.equal(undone.state.undo, null);
  assert.equal(undone.state.plan, null);
  assert.equal(undone.state.revision, 2);
});

test('apply: no applicable target blocks and leaves state unchanged', () => {
  const state = baseState({
    selectedCandidateId: null,
  });
  const res = applyClipReplacePlan(state);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'no-candidate');
  assert.equal(res.state, state);
  assert.deepEqual(res.replacements, []);
});

test('undo: without snapshot returns nothing-to-undo and keeps state', () => {
  const state = baseState();
  const res = undoClipReplace(state);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'nothing-to-undo');
  assert.equal(res.state, state);
  assert.deepEqual(res.restored, []);
});

test('serialization: round-trip preserves state, applied plan, and undo snapshot', () => {
  const applied = applyClipReplacePlan(baseState());
  const json = serializeClipReplaceState(applied.state);
  assert.equal(typeof json, 'string');
  const restored = deserializeClipReplaceState(json);
  assert.ok(restored);
  assert.equal(restored.version, 1);
  assert.equal(restored.kind, 'clip-replace-take');
  assert.equal(restored.clips[0].sourceId, 'asset-b');
  assert.equal(restored.applied.entries.length, 1);
  assert.equal(restored.undo.entries[0].clip.sourceId, 'asset-a');
  assert.equal(restored.selectedCandidateId, 'take-1');
  assert.ok(Object.isFrozen(restored));

  const undone = undoClipReplace(restored);
  assert.equal(undone.ok, true);
  assert.equal(undone.state.clips[0].sourceId, 'asset-a');
});

test('deserialization rejects invalid JSON, version, kind, and undo shape', () => {
  assert.equal(deserializeClipReplaceState('{bad json'), null);
  assert.equal(deserializeClipReplaceState(null), null);
  assert.equal(
    deserializeClipReplaceState({ ...baseState(), version: 99 }),
    null,
  );
  assert.equal(
    deserializeClipReplaceState({ ...baseState(), kind: 'other' }),
    null,
  );
  const state = baseState();
  const badUndo = { ...state, undo: { version: 1, kind: 'x', entries: 'nope' } };
  assert.equal(deserializeClipReplaceState(badUndo), null);
  assert.throws(() => normalizeClipReplaceState(null), /object/);
});

test('command: selection, candidates, policies, inherit, evaluate, plan', () => {
  let state = baseState({ selectedTargetIds: [], selectedCandidateId: null });

  let res = executeClipReplaceCommand(state, { type: 'selectTarget', targetId: 'c1' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.selectedTargetIds, ['c1']);
  state = res.state;

  res = executeClipReplaceCommand(state, { type: 'selectSameSource', targetId: 'c1' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.selectedTargetIds, ['c1', 'c2']);
  state = res.state;

  res = executeClipReplaceCommand(state, { type: 'selectSameSource', targetId: 'missing' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'target-not-found');
  assert.equal(res.state, state);

  res = executeClipReplaceCommand(state, { type: 'selectCandidate', candidateId: 'take-1' });
  assert.equal(res.ok, true);
  assert.equal(res.state.selectedCandidateId, 'take-1');
  state = res.state;

  res = executeClipReplaceCommand(state, { type: 'selectCandidate', candidateId: 'missing' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'candidate-not-found');

  res = executeClipReplaceCommand(state, {
    type: 'setPolicies',
    shortPolicy: 'trim',
    longPolicy: 'reject',
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.policies, { shortPolicy: 'trim', longPolicy: 'reject' });
  state = res.state;

  res = executeClipReplaceCommand(state, { type: 'setPolicy', shortPolicy: 'bad' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid-policy');

  res = executeClipReplaceCommand(state, { type: 'setInherit', effects: false });
  assert.equal(res.ok, true);
  assert.equal(res.state.inherit.effects, false);
  state = res.state;

  res = executeClipReplaceCommand(state, { type: 'toggleInherit', key: 'subtitles' });
  assert.equal(res.ok, true);
  assert.equal(res.state.inherit.subtitles, false);
  state = res.state;

  res = executeClipReplaceCommand(state, { type: 'evaluate', targetId: 'c1' });
  assert.equal(res.ok, true);
  assert.equal(res.result.candidates.length, 2);
  assert.equal(res.result.candidates[0].targetId, 'c1');

  res = executeClipReplaceCommand(state, { type: 'plan' });
  assert.equal(res.ok, true);
  assert.equal(res.result.canApply, true);
  assert.equal(res.result.applicableCount, 2);

  res = executeClipReplaceCommand(state, { type: 'view' });
  assert.equal(res.ok, true);
  assert.ok(Array.isArray(res.result.iconActions));
});

test('command: apply/undo/serialize/deserialize/unknown and invalid commands', () => {
  let state = baseState();
  let res = executeClipReplaceCommand(state, { type: 'apply' });
  assert.equal(res.ok, true);
  assert.equal(res.state.clips[0].sourceId, 'asset-b');
  state = res.state;

  res = executeClipReplaceCommand(state, { type: 'serialize' });
  assert.equal(res.ok, true);
  const json = res.result;

  res = executeClipReplaceCommand(state, { type: 'deserialize', json });
  assert.equal(res.ok, true);
  assert.equal(res.state.clips[0].sourceId, 'asset-b');

  res = executeClipReplaceCommand(state, { type: 'deserialize', json: '{bad' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid-state');

  res = executeClipReplaceCommand(state, { type: 'undo' });
  assert.equal(res.ok, true);
  assert.equal(res.state.clips[0].sourceId, 'asset-a');
  state = res.state;

  res = executeClipReplaceCommand(state, { type: 'undo' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'nothing-to-undo');

  res = executeClipReplaceCommand(state, { type: 'setClips', clips: 'nope' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid-clips');

  res = executeClipReplaceCommand(state, { type: 'setCandidates', candidates: [{ id: 'x' }] });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid-candidates');

  res = executeClipReplaceCommand(state, { type: 'evaluate', targetId: 'missing' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'target-not-found');

  res = executeClipReplaceCommand(state, { type: 'nope' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'unknown-command');

  res = executeClipReplaceCommand(state, null);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid-command');
});

test('recipe: sequential commands run through same pure boundary', () => {
  const start = baseState({ selectedTargetIds: [], selectedCandidateId: null });
  const recipe = {
    steps: [
      { type: 'selectSameSource', targetId: 'c1' },
      { type: 'selectCandidate', candidateId: 'take-1' },
      { type: 'setPolicy', shortPolicy: 'freeze' },
      { type: 'toggleInherit', key: 'effects' },
      { type: 'plan' },
      { type: 'apply' },
      { type: 'view' },
    ],
  };
  const result = runClipReplaceRecipe(start, recipe);
  assert.equal(result.ok, true);
  assert.equal(result.status, 'ok');
  assert.equal(result.failedStepIndex, null);
  assert.equal(result.results.length, 7);
  assert.equal(result.state.clips[0].sourceId, 'asset-b');
  assert.equal(result.state.clips[1].sourceId, 'asset-b');
  assert.equal(result.state.clips[0].effects, null);
  assert.equal(result.results[6].result.summary.applicableCount, 2);
});

test('recipe: JSON string recipe, optional skip, and stop on failure', () => {
  const jsonRecipe = JSON.stringify({
    steps: [
      { type: 'selectTarget', targetId: 'c1' },
      { type: 'selectCandidate', candidateId: 'missing', optional: true },
      { type: 'selectCandidate', candidateId: 'take-1' },
      { type: 'plan' },
    ],
  });
  const okRes = runClipReplaceRecipe(baseState({ selectedTargetIds: [], selectedCandidateId: null }), jsonRecipe);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.results.length, 4);
  assert.equal(okRes.results[1].ok, false);
  assert.equal(okRes.state.selectedCandidateId, 'take-1');

  const failRes = runClipReplaceRecipe(baseState(), {
    steps: [
      { type: 'selectCandidate', candidateId: 'missing' },
      { type: 'apply' },
    ],
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.failedStepIndex, 0);
  assert.equal(failRes.reason, 'candidate-not-found');
  assert.equal(failRes.results.length, 1);
  assert.equal(failRes.state.selectedCandidateId, 'take-1');

  assert.equal(runClipReplaceRecipe(baseState(), 123).reason, 'invalid-recipe');
  assert.equal(runClipReplaceRecipe(baseState(), '{bad').reason, 'invalid-recipe');
  assert.equal(
    runClipReplaceRecipe(baseState(), { steps: [{ optional: true, command: null }] }).ok,
    true,
  );
});

test('view: icon-centric rows, toggles, badge icons, and actions', () => {
  const shortState = baseState({
    candidates: [
      candidate({ id: 'short-freeze', duration: 30, outPoint: 30 }),
      candidate({ id: 'short-reject', duration: 30, outPoint: 30 }),
    ],
    selectedCandidateId: 'short-freeze',
    policies: { shortPolicy: 'freeze' },
  });
  const view = buildClipReplaceTakeView(shortState);
  assert.equal(view.version, 1);
  assert.equal(view.targetRows.length, 1);
  assert.equal(view.targetRows[0].icon, 'film');
  assert.equal(view.targetRows[0].statusIcon, 'check');
  assert.equal(view.candidateRows.length, 2);
  assert.equal(view.candidateRows[0].lengthStatus, 'short');
  assert.equal(view.candidateRows[0].decision, 'freeze');
  assert.equal(view.candidateRows[0].badgeIcon, 'snowflake');
  assert.equal(view.candidateRows[0].selected, true);
  assert.deepEqual(
    view.toggles.map((t) => [t.id, t.icon, t.value]),
    [
      ['effects', 'sparkles', true],
      ['keyframes', 'diamond', true],
      ['subtitles', 'captions', true],
    ],
  );
  assert.equal(view.policyIcons.shortPolicy, 'snowflake');
  assert.equal(view.policyIcons.longPolicy, 'scissors');
  const applyAction = view.iconActions.find((a) => a.id === 'apply');
  assert.equal(applyAction.icon, 'replace');
  assert.equal(applyAction.enabled, true);
  assert.equal(applyAction.badgeCount, 1);
  assert.equal(view.iconActions.find((a) => a.id === 'undo').enabled, false);
  assert.equal(view.summary.applicableCount, 1);
  assert.equal(view.summary.statusIcon, 'check');

  const lockedView = buildClipReplaceTakeView(
    baseState({ clips: [clip({ locked: true })], selectedTargetIds: ['c1'] }),
  );
  assert.equal(lockedView.targetRows[0].statusIcon, 'lock');
  assert.equal(lockedView.summary.statusIcon, 'alert');
  assert.equal(lockedView.summary.blockedReason, 'target-locked');
});

test('purity: inputs are not mutated and repeated calls are deterministic', () => {
  const clips = [clip()];
  const candidates = [candidate()];
  const snapshotClips = JSON.stringify(clips);
  const snapshotCandidates = JSON.stringify(candidates);
  const state = createClipReplaceState({
    clips,
    candidates,
    selectedTargetId: 'c1',
    selectedCandidateId: 'take-1',
  });
  assert.equal(JSON.stringify(clips), snapshotClips);
  assert.equal(JSON.stringify(candidates), snapshotCandidates);
  const plan1 = buildClipReplacePlan(state);
  const plan2 = buildClipReplacePlan(state);
  assert.deepEqual(plan1, plan2);
  const applied1 = applyClipReplacePlan(state);
  const applied2 = applyClipReplacePlan(state);
  assert.deepEqual(applied1.state, applied2.state);
  assert.equal(JSON.stringify(clips), snapshotClips);
});
