import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CONFIDENCE_TIERS,
  DECISIONS,
  DEFAULT_MIN_SCENE_LENGTH,
  DEFAULT_THRESHOLD,
  MAX_HISTORY,
  REASONS,
  acceptAll,
  acceptCandidate,
  addManualCandidate,
  applyMinSceneLength,
  buildSplitPlan,
  bulkSetDecision,
  createCandidateModel,
  createReviewState,
  excludeAll,
  excludeCandidate,
  formatTimecode,
  getConfidenceTier,
  getScreenState,
  moveCandidate,
  normalizeCandidates,
  nudgeCandidate,
  recomputeModel,
  restoreSnapshot,
  selectCandidate,
  setDecision,
  setModelThreshold,
  setReviewThreshold,
  snapshotState,
  toggleDecision,
  undo,
  validateGap,
  validateSplitPlan,
} from '../src/modules/scene-detect-split-ui.mjs';

const DURATION = 10;

function raw(overrides = {}) {
  return { t: 3, confidence: 0.8, ...overrides };
}

function modelOf(candidates, options = {}) {
  return createCandidateModel(candidates, {
    duration: DURATION,
    minSceneLength: 1.5,
    threshold: 0.5,
    ...options,
  });
}

function reviewOf(candidates, options = {}) {
  return createReviewState(modelOf(candidates, options));
}

// ---------------------------------------------------------------------------
// candidate normalization
// ---------------------------------------------------------------------------

test('normalizeCandidates accepts planner-shaped candidates and sorts by time', () => {
  const result = normalizeCandidates(
    [
      { frameIndex: 180, t: 6, confidence: 0.4, status: 'rejected', kind: 'hard_cut', score: 0.31, reasons: [{ code: 'X' }], reasonCodes: ['X'] },
      { frameIndex: 30, t: 1, confidence: 0.9, status: 'accepted', kind: 'transition' },
      { t: 3, confidence: 0.7 },
    ],
    { duration: DURATION, fps: 30 },
  );
  assert.deepEqual(result.candidates.map((c) => c.time), [1, 3, 6]);
  assert.deepEqual(result.candidates.map((c) => c.id), ['cand-2', 'cand-3', 'cand-1']);
  assert.equal(result.candidates[0].kind, 'transition');
  assert.equal(result.candidates[2].sourceStatus, 'rejected');
  assert.equal(result.candidates[2].score, 0.31);
  assert.equal(result.candidates[2].frameIndex, 180);
  assert.deepEqual(result.candidates[2].reasonCodes, ['X']);
  assert.equal(result.candidates[0].manual, false);
  assert.equal(result.rejected.length, 0);
});

test('normalizeCandidates accepts planner result object and infers duration', () => {
  const plannerResult = {
    duration: 8,
    candidates: [
      { frameIndex: 60, t: 2, confidence: 0.8, status: 'accepted' },
      { frameIndex: 150, t: 5, confidence: 0.3, status: 'rejected' },
    ],
  };
  const result = normalizeCandidates(plannerResult, { fps: 30 });
  assert.equal(result.candidates.length, 2);
  assert.equal(result.candidates[0].time, 2);
});

test('normalizeCandidates rejects invalid confidence values with reasons', () => {
  const result = normalizeCandidates(
    [
      { t: 1, confidence: Number.NaN },
      { t: 2, confidence: 1.2 },
      { t: 3, confidence: -0.1 },
      { t: 4 },
      { t: 5, confidence: '0.8' },
    ],
    { duration: DURATION },
  );
  assert.equal(result.candidates.length, 0);
  assert.deepEqual(result.rejected.map((r) => r.reason), [
    REASONS.INVALID_CONFIDENCE,
    REASONS.INVALID_CONFIDENCE,
    REASONS.INVALID_CONFIDENCE,
    REASONS.INVALID_CONFIDENCE,
    REASONS.INVALID_CONFIDENCE,
  ]);
});

test('normalizeCandidates rejects invalid positions and frame indices', () => {
  const result = normalizeCandidates(
    [
      { confidence: 0.5 },
      { t: -1, confidence: 0.5 },
      { t: 11, confidence: 0.5 },
      { t: 2, frameIndex: -1, confidence: 0.5 },
      { t: 2, frameIndex: 1.5, confidence: 0.5 },
      { confidence: 0.5, frameIndex: 90 },
    ],
    { duration: DURATION, fps: 30 },
  );
  assert.deepEqual(result.rejected.map((r) => r.reason), [
    REASONS.INVALID_POSITION,
    REASONS.OUT_OF_RANGE,
    REASONS.OUT_OF_RANGE,
    REASONS.INVALID_FRAME_INDEX,
    REASONS.INVALID_FRAME_INDEX,
  ]);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].time, 3);
  assert.equal(result.candidates[0].frameIndex, 90);
});

test('normalizeCandidates derives frameIndex from time and time from frameIndex', () => {
  const fromTime = normalizeCandidates([{ t: 2, confidence: 0.5 }], { duration: DURATION, fps: 24 });
  assert.equal(fromTime.candidates[0].frameIndex, 48);

  const fromFrame = normalizeCandidates([{ frameIndex: 120, confidence: 0.5 }], { duration: DURATION, fps: 24 });
  assert.equal(fromFrame.candidates[0].time, 5);
});

test('normalizeCandidates deduplicates same positions keeping higher confidence', () => {
  const result = normalizeCandidates(
    [
      { id: 'a', t: 3, confidence: 0.4 },
      { id: 'b', t: 3, confidence: 0.9 },
      { id: 'c', t: 5, confidence: 0.5 },
    ],
    { duration: DURATION },
  );
  assert.deepEqual(result.candidates.map((c) => c.id), ['b', 'c']);
  assert.equal(result.duplicates.length, 1);
  assert.equal(result.duplicates[0].id, 'a');
  assert.equal(result.duplicates[0].keptId, 'b');
});

test('normalizeCandidates keeps provided ids and makes duplicate ids unique', () => {
  const result = normalizeCandidates(
    [
      { id: 'x', t: 1, confidence: 0.5 },
      { id: 'x', t: 2, confidence: 0.5 },
      { t: 3, confidence: 0.5 },
    ],
    { duration: DURATION },
  );
  assert.deepEqual(result.candidates.map((c) => c.id), ['x', 'x-2', 'cand-3']);
  assert.equal(result.rejected.length, 0);
});

test('normalizeCandidates rejects non-object entries and bad ids', () => {
  const result = normalizeCandidates(
    [null, 42, { id: {}, t: 1, confidence: 0.5 }],
    { duration: DURATION },
  );
  assert.deepEqual(result.rejected.map((r) => r.reason), [
    REASONS.INVALID_ENTRY,
    REASONS.INVALID_ENTRY,
    REASONS.INVALID_ID,
  ]);
});

test('normalizeCandidates throws for invalid duration or input', () => {
  assert.throws(() => normalizeCandidates([], {}), TypeError);
  assert.throws(() => normalizeCandidates([], { duration: -1 }), RangeError);
  assert.throws(() => normalizeCandidates('nope', { duration: 5 }), TypeError);
  assert.throws(() => normalizeCandidates([], { duration: 5, fps: 0 }), RangeError);
});

// ---------------------------------------------------------------------------
// minimum scene length merge/remove
// ---------------------------------------------------------------------------

test('applyMinSceneLength removes candidates too close to clip edges', () => {
  const result = applyMinSceneLength(
    [
      { id: 'a', time: 0.5, confidence: 0.9, frameIndex: 15 },
      { id: 'b', time: 5, confidence: 0.8, frameIndex: 150 },
      { id: 'c', time: 9.5, confidence: 0.9, frameIndex: 285 },
    ],
    { duration: DURATION, minSceneLength: 1.5 },
  );
  assert.deepEqual(result.candidates.map((c) => c.id), ['b']);
  assert.deepEqual(result.merged.map((m) => m.id), ['a', 'c']);
  assert.equal(result.merged[0].mergedInto, null);
  assert.equal(result.merged[0].reason, 'short_scene_removed');
});

test('applyMinSceneLength merges close candidates into the higher-confidence one', () => {
  const result = applyMinSceneLength(
    [
      { id: 'low', time: 3, confidence: 0.3 },
      { id: 'high', time: 3.5, confidence: 0.9 },
      { id: 'far', time: 7, confidence: 0.8 },
    ],
    { duration: DURATION, minSceneLength: 1.5 },
  );
  assert.deepEqual(result.candidates.map((c) => c.id), ['high', 'far']);
  assert.equal(result.merged.length, 1);
  assert.equal(result.merged[0].id, 'low');
  assert.equal(result.merged[0].mergedInto, 'high');
  assert.equal(result.merged[0].reason, 'short_scene_merged');
});

test('applyMinSceneLength confidence tie keeps the earlier candidate', () => {
  const result = applyMinSceneLength(
    [
      { id: 'early', time: 3, confidence: 0.7 },
      { id: 'late', time: 3.8, confidence: 0.7 },
      { id: 'far', time: 7, confidence: 0.8 },
    ],
    { duration: DURATION, minSceneLength: 1.5 },
  );
  assert.deepEqual(result.candidates.map((c) => c.id), ['early', 'far']);
  assert.equal(result.merged[0].id, 'late');
  assert.equal(result.merged[0].mergedInto, 'early');
});

test('applyMinSceneLength repeats until every segment meets the minimum', () => {
  const result = applyMinSceneLength(
    [
      { id: 'a', time: 1, confidence: 0.2 },
      { id: 'b', time: 2, confidence: 0.4 },
      { id: 'c', time: 3, confidence: 0.6 },
      { id: 'd', time: 7, confidence: 0.9 },
    ],
    { duration: DURATION, minSceneLength: 1.5 },
  );
  // Shortest segments are removed/merged; final remaining segments all >= 1.5.
  const boundaries = [0, ...result.candidates.map((c) => c.time), DURATION];
  for (let i = 0; i < boundaries.length - 1; i += 1) {
    assert.ok(boundaries[i + 1] - boundaries[i] >= 1.5 - 1e-6);
  }
  assert.ok(result.candidates.some((c) => c.id === 'd'));
  assert.ok(result.merged.length >= 1);
});

test('applyMinSceneLength removes all candidates when the clip is shorter than minimum', () => {
  const result = applyMinSceneLength(
    [{ id: 'a', time: 0.5, confidence: 0.9 }],
    { duration: 1, minSceneLength: 1.5 },
  );
  assert.equal(result.candidates.length, 0);
  assert.equal(result.merged.length, 1);
  assert.equal(result.merged[0].mergedInto, null);
});

test('applyMinSceneLength keeps candidates exactly at the minimum distance', () => {
  const result = applyMinSceneLength(
    [
      { id: 'a', time: 1.5, confidence: 0.8 },
      { id: 'b', time: 5, confidence: 0.8 },
      { id: 'c', time: 8.5, confidence: 0.8 },
    ],
    { duration: DURATION, minSceneLength: 1.5 },
  );
  assert.deepEqual(result.candidates.map((c) => c.id), ['a', 'b', 'c']);
  assert.equal(result.merged.length, 0);
});

test('applyMinSceneLength validates options', () => {
  assert.throws(() => applyMinSceneLength([], { duration: 5, minSceneLength: 0 }), RangeError);
  assert.throws(() => applyMinSceneLength('nope', { duration: 5 }), TypeError);
});

// ---------------------------------------------------------------------------
// candidate model + threshold recompute
// ---------------------------------------------------------------------------

test('createCandidateModel applies threshold decisions and counts', () => {
  const model = modelOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.5 },
    { id: 'c', t: 8, confidence: 0.49 },
  ]);
  assert.equal(model.threshold, 0.5);
  assert.deepEqual(model.candidates.map((c) => c.decision), [
    DECISIONS.ACCEPTED,
    DECISIONS.ACCEPTED,
    DECISIONS.EXCLUDED,
  ]);
  assert.ok(model.candidates.every((c) => c.decisionSource === 'auto'));
  assert.equal(model.counts.total, 3);
  assert.equal(model.counts.active, 3);
  assert.equal(model.counts.accepted, 2);
  assert.equal(model.counts.excluded, 1);
  assert.equal(Object.isFrozen(model), true);
});

test('createCandidateModel records merged and rejected counts', () => {
  const model = modelOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 2.4, confidence: 0.3 },
    { id: 'bad', t: 5, confidence: 2 },
  ]);
  assert.equal(model.counts.total, 2); // active + merged
  assert.equal(model.counts.active, 1);
  assert.equal(model.counts.merged, 1);
  assert.equal(model.counts.rejected, 1);
  assert.equal(model.sourceCandidates.length, 2);
});

test('createCandidateModel throws for invalid settings', () => {
  assert.throws(() => createCandidateModel([], {}), TypeError);
  assert.throws(() => createCandidateModel([], { duration: 10, threshold: 1.1 }), RangeError);
  assert.throws(() => createCandidateModel([], { duration: 10, threshold: Number.NaN }), TypeError);
  assert.throws(() => createCandidateModel([], { duration: 10, minSceneLength: 0 }), RangeError);
  assert.throws(() => createCandidateModel([], { duration: 10, fps: -1 }), RangeError);
});

test('setModelThreshold recomputes accepted/excluded without changing merged', () => {
  const model = modelOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.6 },
    { id: 'c', t: 8, confidence: 0.3 },
  ]);
  const strict = setModelThreshold(model, 0.8);
  assert.equal(strict.threshold, 0.8);
  assert.deepEqual(strict.candidates.map((c) => c.decision), [
    DECISIONS.ACCEPTED,
    DECISIONS.EXCLUDED,
    DECISIONS.EXCLUDED,
  ]);
  assert.equal(strict.counts.accepted, 1);

  const loose = setModelThreshold(strict, 0.2);
  assert.deepEqual(loose.candidates.map((c) => c.decision), [
    DECISIONS.ACCEPTED,
    DECISIONS.ACCEPTED,
    DECISIONS.ACCEPTED,
  ]);
  assert.equal(loose.counts.accepted, 3);
});

test('recomputeModel can change minSceneLength and restore previously merged candidates', () => {
  const model = modelOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 2.5, confidence: 0.8 },
    { id: 'c', t: 7, confidence: 0.8 },
  ], { minSceneLength: 1.5 });
  assert.deepEqual(model.candidates.map((c) => c.id), ['a', 'c']);
  assert.equal(model.merged.length, 1);

  const smaller = recomputeModel(model, { minSceneLength: 0.5 });
  assert.deepEqual(smaller.candidates.map((c) => c.id), ['a', 'b', 'c']);
  assert.equal(smaller.merged.length, 0);
});

test('recomputeModel preserves manual decisions on the model', () => {
  const model = modelOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.6 },
  ]);
  const manualModel = {
    ...model,
    candidates: model.candidates.map((c) => (
      c.id === 'b' ? { ...c, decision: 'accepted', decisionSource: 'manual' } : c
    )),
  };
  const strict = setModelThreshold(manualModel, 0.95);
  assert.equal(strict.candidates.find((c) => c.id === 'b').decision, 'accepted');
  assert.equal(strict.candidates.find((c) => c.id === 'b').decisionSource, 'manual');
  assert.equal(strict.candidates.find((c) => c.id === 'a').decision, 'excluded');

  const reset = setModelThreshold(manualModel, 0.95, { preserveManual: false });
  assert.equal(reset.candidates.find((c) => c.id === 'b').decision, 'excluded');
  assert.equal(reset.candidates.find((c) => c.id === 'b').decisionSource, 'auto');
});

test('recomputeModel throws on non-model input', () => {
  assert.throws(() => recomputeModel({ candidates: [] }), TypeError);
});

// ---------------------------------------------------------------------------
// review state
// ---------------------------------------------------------------------------

test('createReviewState builds from model, raw array, and planner result', () => {
  const candidates = [
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.4 },
  ];
  const model = modelOf(candidates);
  const fromModel = createReviewState(model);
  assert.equal(fromModel.duration, DURATION);
  assert.equal(fromModel.fps, null);
  assert.equal(fromModel.minSceneLength, 1.5);
  assert.equal(fromModel.threshold, DEFAULT_THRESHOLD);
  assert.equal(fromModel.candidates.length, 2);
  assert.deepEqual(fromModel.history, []);
  assert.equal(Object.isFrozen(fromModel), true);
  assert.equal(Object.isFrozen(fromModel.candidates), true);

  const fromRaw = createReviewState(candidates, { duration: DURATION, threshold: 0.5 });
  assert.deepEqual(fromRaw.candidates.map((c) => c.id), ['a', 'b']);

  const fromPlanner = createReviewState({
    duration: DURATION,
    candidates: [{ t: 2, confidence: 0.9 }],
  }, { fps: 30 });
  assert.equal(fromPlanner.candidates.length, 1);
  assert.equal(fromPlanner.fps, 30);
});

test('createReviewState honors valid initial selectedId only', () => {
  const model = modelOf([{ id: 'a', t: 2, confidence: 0.9 }]);
  const state = createReviewState(model, { selectedId: 'a' });
  assert.equal(state.selectedId, 'a');
  const bad = createReviewState(model, { selectedId: 'zzz' });
  assert.equal(bad.selectedId, null);
});

test('setDecision / acceptCandidate / excludeCandidate mark manual decisions', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.4 },
  ]);
  const excluded = excludeCandidate(state, 'a');
  assert.equal(excluded.ok, true);
  assert.equal(excluded.changed, true);
  assert.equal(excluded.candidate.decision, DECISIONS.EXCLUDED);
  assert.equal(excluded.candidate.decisionSource, 'manual');
  assert.equal(state.candidates[0].decision, DECISIONS.ACCEPTED); // input untouched
  assert.equal(excluded.state.history.length, 1);

  const accepted = acceptCandidate(excluded.state, 'b');
  assert.equal(accepted.state.candidates.find((c) => c.id === 'b').decision, DECISIONS.ACCEPTED);
  assert.equal(accepted.state.candidates.find((c) => c.id === 'b').decisionSource, 'manual');
});

test('setDecision rejects invalid decision and missing candidate', () => {
  const state = reviewOf([{ id: 'a', t: 2, confidence: 0.9 }]);
  const badDecision = setDecision(state, 'a', 'maybe');
  assert.equal(badDecision.ok, false);
  assert.equal(badDecision.reason, REASONS.INVALID_DECISION);
  assert.equal(badDecision.state, state);

  const missing = setDecision(state, 'zzz', DECISIONS.ACCEPTED);
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, REASONS.CANDIDATE_NOT_FOUND);
});

test('setDecision on same decision/source is a no-op without history', () => {
  const state = reviewOf([{ id: 'a', t: 2, confidence: 0.9 }]);
  const result = setDecision(state, 'a', DECISIONS.ACCEPTED, { source: 'auto' });
  assert.equal(result.ok, true);
  assert.equal(result.changed, false);
  assert.equal(result.state, state);
  assert.equal(result.state.history.length, 0);
});

test('toggleDecision flips decision and marks manual', () => {
  const state = reviewOf([{ id: 'a', t: 2, confidence: 0.9 }]);
  const off = toggleDecision(state, 'a');
  assert.equal(off.state.candidates[0].decision, DECISIONS.EXCLUDED);
  assert.equal(off.state.candidates[0].decisionSource, 'manual');
  const on = toggleDecision(off.state, 'a');
  assert.equal(on.state.candidates[0].decision, DECISIONS.ACCEPTED);
  const missing = toggleDecision(state, 'nope');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, REASONS.CANDIDATE_NOT_FOUND);
});

test('addManualCandidate adds an accepted manual candidate, sorted and selected', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 8, confidence: 0.9 },
  ]);
  const result = addManualCandidate(state, { time: 5, confidence: 0.7 });
  assert.equal(result.ok, true);
  assert.equal(result.candidate.id, 'manual-1');
  assert.equal(result.candidate.manual, true);
  assert.equal(result.candidate.source, 'manual');
  assert.equal(result.candidate.decision, DECISIONS.ACCEPTED);
  assert.equal(result.candidate.decisionSource, 'manual');
  assert.equal(result.candidate.confidence, 0.7);
  assert.deepEqual(result.state.candidates.map((c) => c.time), [2, 5, 8]);
  assert.equal(result.state.selectedId, 'manual-1');
  assert.equal(state.candidates.length, 2); // untouched
});

test('addManualCandidate accepts a bare numeric time and defaults confidence to 1', () => {
  const state = reviewOf([{ id: 'a', t: 2, confidence: 0.9 }]);
  const result = addManualCandidate(state, 5);
  assert.equal(result.ok, true);
  assert.equal(result.candidate.confidence, 1);
  assert.equal(result.candidate.time, 5);
  const noSelect = addManualCandidate(state, 5, { select: false });
  assert.equal(noSelect.state.selectedId, null);
});

test('addManualCandidate rejects boundary, out-of-range and invalid inputs', () => {
  const state = reviewOf([{ id: 'a', t: 5, confidence: 0.9 }]);
  const start = addManualCandidate(state, 0);
  assert.equal(start.reason, REASONS.BOUNDARY_POSITION);
  const end = addManualCandidate(state, DURATION);
  assert.equal(end.reason, REASONS.BOUNDARY_POSITION);
  const negative = addManualCandidate(state, -1);
  assert.equal(negative.reason, REASONS.INVALID_POSITION);
  const tooFar = addManualCandidate(state, 11);
  assert.equal(tooFar.reason, REASONS.INVALID_POSITION);
  const nan = addManualCandidate(state, Number.NaN);
  assert.equal(nan.reason, REASONS.INVALID_POSITION);
  const badConf = addManualCandidate(state, { time: 8, confidence: 1.5 });
  assert.equal(badConf.reason, REASONS.INVALID_CONFIDENCE);
  const badId = addManualCandidate(state, { time: 8, id: '' });
  assert.equal(badId.reason, REASONS.INVALID_ID);
  const dupId = addManualCandidate(state, { time: 8, id: 'a' });
  assert.equal(dupId.reason, REASONS.DUPLICATE_ID);
  const badDecision = addManualCandidate(state, { time: 8, decision: 'x' });
  assert.equal(badDecision.reason, REASONS.INVALID_DECISION);
  assert.equal(state.candidates.length, 1);
});

test('addManualCandidate rejects min gap violation against adjacent candidate', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 7, confidence: 0.9 },
  ], { minSceneLength: 2 });
  const result = addManualCandidate(state, 3);
  assert.equal(result.ok, false);
  assert.equal(result.reason, REASONS.MIN_GAP_VIOLATION);
  assert.equal(result.details.neighborId, 'a');
  assert.equal(result.details.side, 'before');
  assert.equal(result.details.minSceneLength, 2);
  assert.equal(result.state, state);
});

test('addManualCandidate rejects min gap violation against clip edges', () => {
  const state = reviewOf([
    { id: 'a', t: 5, confidence: 0.9 },
  ], { minSceneLength: 2 });
  const nearStart = addManualCandidate(state, 1);
  assert.equal(nearStart.reason, REASONS.MIN_GAP_VIOLATION);
  assert.equal(nearStart.details.edge, 'start');
  const nearEnd = addManualCandidate(state, 9);
  assert.equal(nearEnd.reason, REASONS.MIN_GAP_VIOLATION);
  assert.equal(nearEnd.details.edge, 'end');
});

test('addManualCandidate generates unique manual ids', () => {
  let state = reviewOf([{ id: 'a', t: 2, confidence: 0.9 }]);
  const first = addManualCandidate(state, 5);
  state = first.state;
  const second = addManualCandidate(state, 8);
  assert.equal(second.candidate.id, 'manual-2');
});

test('moveCandidate fine-tunes position, reorders, and updates frame index', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.9 },
    { id: 'c', t: 8, confidence: 0.9 },
  ], { fps: 30, minSceneLength: 1 });
  const result = moveCandidate(state, 'a', 6);
  assert.equal(result.ok, true);
  assert.equal(result.candidate.time, 6);
  assert.equal(result.candidate.frameIndex, 180);
  assert.deepEqual(result.state.candidates.map((c) => c.id), ['b', 'a', 'c']);
  assert.equal(result.state.history.length, 1);
  assert.equal(state.candidates.find((c) => c.id === 'a').time, 2);
});

test('moveCandidate rejects min gap violation with reason details', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 6, confidence: 0.9 },
  ], { minSceneLength: 2 });
  const result = moveCandidate(state, 'a', 5);
  assert.equal(result.ok, false);
  assert.equal(result.reason, REASONS.MIN_GAP_VIOLATION);
  assert.equal(result.details.neighborId, 'b');
  assert.equal(result.details.side, 'after');
  assert.equal(result.details.gap, 1);
  assert.equal(result.state, state);
  assert.equal(result.state.history.length, 0);
});

test('moveCandidate rejects boundary, invalid position, missing candidate, and no-op', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 6, confidence: 0.9 },
  ]);
  assert.equal(moveCandidate(state, 'a', 0).reason, REASONS.BOUNDARY_POSITION);
  assert.equal(moveCandidate(state, 'a', DURATION).reason, REASONS.BOUNDARY_POSITION);
  assert.equal(moveCandidate(state, 'a', -1).reason, REASONS.INVALID_POSITION);
  assert.equal(moveCandidate(state, 'a', 11).reason, REASONS.INVALID_POSITION);
  assert.equal(moveCandidate(state, 'a', Number.NaN).reason, REASONS.INVALID_POSITION);
  assert.equal(moveCandidate(state, 'zzz', 4).reason, REASONS.CANDIDATE_NOT_FOUND);
  const same = moveCandidate(state, 'a', 2);
  assert.equal(same.ok, true);
  assert.equal(same.changed, false);
  assert.equal(same.state, state);
});

test('nudgeCandidate moves by delta and rejects invalid delta', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 6, confidence: 0.9 },
  ]);
  const moved = nudgeCandidate(state, 'a', 1);
  assert.equal(moved.ok, true);
  assert.equal(moved.candidate.time, 3);
  const bad = nudgeCandidate(state, 'a', Number.NaN);
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, REASONS.INVALID_DELTA);
  const missing = nudgeCandidate(state, 'zzz', 1);
  assert.equal(missing.reason, REASONS.CANDIDATE_NOT_FOUND);
});

test('validateGap reports smallest violation and null when valid', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 7, confidence: 0.9 },
  ], { minSceneLength: 2 });
  assert.equal(validateGap(state, 4.5), null);
  const violation = validateGap(state, 3);
  assert.equal(violation.reason, REASONS.MIN_GAP_VIOLATION);
  assert.equal(violation.details.neighborId, 'a');
});

test('selectCandidate highlights and clears without touching history', () => {
  const state = reviewOf([{ id: 'a', t: 2, confidence: 0.9 }]);
  const selected = selectCandidate(state, 'a');
  assert.equal(selected.ok, true);
  assert.equal(selected.changed, true);
  assert.equal(selected.state.selectedId, 'a');
  assert.equal(selected.state.history.length, 0);
  const same = selectCandidate(selected.state, 'a');
  assert.equal(same.changed, false);
  const cleared = selectCandidate(selected.state, null);
  assert.equal(cleared.state.selectedId, null);
  const missing = selectCandidate(state, 'zzz');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, REASONS.CANDIDATE_NOT_FOUND);
});

test('acceptAll / excludeAll apply manual decisions in one undoable step', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.4 },
    { id: 'c', t: 8, confidence: 0.3 },
  ]);
  const allAccepted = acceptAll(state);
  assert.equal(allAccepted.ok, true);
  assert.deepEqual(allAccepted.changedIds, ['a', 'b', 'c']);
  assert.ok(allAccepted.state.candidates.every((c) => c.decision === DECISIONS.ACCEPTED));
  assert.ok(allAccepted.state.candidates.every((c) => c.decisionSource === 'manual'));
  assert.equal(allAccepted.state.history.length, 1);
  assert.ok(allAccepted.previous);

  const allExcluded = excludeAll(allAccepted.state);
  assert.ok(allExcluded.state.candidates.every((c) => c.decision === DECISIONS.EXCLUDED));
  assert.equal(allExcluded.state.history.length, 2);

  const repeated = excludeAll(allExcluded.state);
  assert.equal(repeated.changed, false);
  assert.equal(repeated.state, allExcluded.state);
});

test('bulkSetDecision supports id filters and rejects invalid arguments', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.4 },
  ]);
  const partial = bulkSetDecision(state, DECISIONS.ACCEPTED, { ids: ['b'] });
  assert.deepEqual(partial.changedIds, ['b']);
  assert.equal(partial.state.candidates.find((c) => c.id === 'b').decision, DECISIONS.ACCEPTED);
  assert.equal(partial.state.candidates.find((c) => c.id === 'a').decisionSource, 'auto');

  const badIds = bulkSetDecision(state, DECISIONS.ACCEPTED, { ids: 'b' });
  assert.equal(badIds.reason, REASONS.INVALID_IDS);
  const badDecision = bulkSetDecision(state, 'x');
  assert.equal(badDecision.reason, REASONS.INVALID_DECISION);
});

test('undo restores the previous snapshot and pops history', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.4 },
  ]);
  const excluded = excludeCandidate(state, 'a');
  assert.equal(excluded.state.history.length, 1);
  const undone = undo(excluded.state);
  assert.equal(undone.ok, true);
  assert.equal(undone.state.candidates.find((c) => c.id === 'a').decision, DECISIONS.ACCEPTED);
  assert.equal(undone.state.candidates.find((c) => c.id === 'a').decisionSource, 'auto');
  assert.equal(undone.state.history.length, 0);
  assert.equal(undone.state.selectedId, state.selectedId);

  const empty = undo(undone.state);
  assert.equal(empty.ok, false);
  assert.equal(empty.reason, REASONS.NOTHING_TO_UNDO);
  assert.equal(empty.state, undone.state);
});

test('undo restores bulk action and manual addition in one step', () => {
  let state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.4 },
  ]);
  const added = addManualCandidate(state, 8);
  state = added.state;
  assert.equal(state.candidates.length, 3);
  const undoneAdd = undo(state);
  assert.equal(undoneAdd.state.candidates.length, 2);
  assert.equal(undoneAdd.state.selectedId, null);

  const bulk = acceptAll(undoneAdd.state);
  const undoneBulk = undo(bulk.state);
  assert.equal(undoneBulk.state.candidates.find((c) => c.id === 'b').decision, DECISIONS.EXCLUDED);
  assert.equal(undoneBulk.state.candidates.find((c) => c.id === 'b').decisionSource, 'auto');
});

test('history is capped at MAX_HISTORY and undo walks backwards', () => {
  let state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.9 },
  ]);
  for (let i = 0; i < MAX_HISTORY + 5; i += 1) {
    state = toggleDecision(state, 'a').state;
  }
  assert.equal(state.history.length, MAX_HISTORY);
  let steps = 0;
  while (state.history.length > 0) {
    state = undo(state).state;
    steps += 1;
  }
  assert.equal(steps, MAX_HISTORY);
  assert.equal(undo(state).ok, false);
});

test('snapshotState and restoreSnapshot round-trip without history', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.4 },
  ]);
  const changed = excludeCandidate(state, 'a').state;
  const snapshot = snapshotState(changed);
  assert.equal('history' in snapshot, false);
  assert.equal(Object.isFrozen(snapshot), true);
  const restored = restoreSnapshot(snapshot);
  assert.deepEqual(restored.candidates, changed.candidates);
  assert.equal(restored.selectedId, changed.selectedId);
  assert.deepEqual(restored.history, []);
  assert.throws(() => restoreSnapshot({}), TypeError);
  assert.throws(() => snapshotState(null), TypeError);
});

test('setReviewThreshold recomputes auto decisions and preserves manual ones', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.6 },
    { id: 'c', t: 8, confidence: 0.3 },
  ]);
  const manuallyExcluded = excludeCandidate(state, 'a').state;
  const strict = setReviewThreshold(manuallyExcluded, 0.8);
  assert.equal(strict.ok, true);
  assert.equal(strict.state.threshold, 0.8);
  assert.equal(strict.state.candidates.find((c) => c.id === 'a').decision, DECISIONS.EXCLUDED);
  assert.equal(strict.state.candidates.find((c) => c.id === 'a').decisionSource, 'manual');
  assert.equal(strict.state.candidates.find((c) => c.id === 'b').decision, DECISIONS.EXCLUDED);
  assert.equal(strict.state.candidates.find((c) => c.id === 'b').decisionSource, 'auto');
  assert.equal(strict.state.candidates.find((c) => c.id === 'c').decision, DECISIONS.EXCLUDED);

  const loose = setReviewThreshold(strict.state, 0.5);
  assert.equal(loose.state.candidates.find((c) => c.id === 'b').decision, DECISIONS.ACCEPTED);
  assert.equal(loose.state.candidates.find((c) => c.id === 'a').decision, DECISIONS.EXCLUDED);

  const reset = setReviewThreshold(strict.state, 0.1, { preserveManual: false });
  assert.equal(reset.state.candidates.find((c) => c.id === 'a').decision, DECISIONS.ACCEPTED);
  assert.equal(reset.state.candidates.find((c) => c.id === 'a').decisionSource, 'auto');

  const same = setReviewThreshold(loose.state, 0.5);
  assert.equal(same.changed, false);
  assert.equal(same.state, loose.state);
  assert.throws(() => setReviewThreshold(state, 2), RangeError);
});

test('threshold change undo restores threshold and decisions', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.6 },
  ]);
  const strict = setReviewThreshold(state, 0.8);
  const undone = undo(strict.state);
  assert.equal(undone.state.threshold, 0.5);
  assert.equal(undone.state.candidates.find((c) => c.id === 'b').decision, DECISIONS.ACCEPTED);
});

// ---------------------------------------------------------------------------
// split plan
// ---------------------------------------------------------------------------

test('buildSplitPlan creates contiguous clips from accepted candidates only', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.9 },
    { id: 'c', t: 8, confidence: 0.4 },
  ]);
  const plan = buildSplitPlan(state);
  assert.equal(plan.valid, true);
  assert.deepEqual(plan.issues, []);
  assert.equal(plan.cutCount, 2);
  assert.equal(plan.clipCount, 3);
  assert.deepEqual(plan.cuts.map((c) => c.candidateId), ['a', 'b']);
  assert.deepEqual(plan.clips.map((c) => [c.start, c.end, c.duration]), [
    [0, 2, 2],
    [2, 5, 3],
    [5, 10, 5],
  ]);
  assert.equal(plan.totalDuration, 10);
  assert.equal(plan.invariant.valid, true);
  assert.equal(plan.clips[0].endCutId, 'a');
  assert.equal(plan.clips[1].startCutId, 'a');
  assert.equal(plan.clips[1].endCutId, 'b');
  assert.equal(plan.clips[2].startCutId, 'b');
  assert.equal(plan.clips[2].endCutId, null);
  assert.equal(plan.clips[0].sourceStart, 0);
  assert.equal(plan.clips[2].sourceEnd, 10);
});

test('buildSplitPlan with no accepted cuts returns one full-length clip', () => {
  const state = reviewOf([{ id: 'a', t: 5, confidence: 0.2 }]);
  const plan = buildSplitPlan(state);
  assert.equal(plan.valid, true);
  assert.equal(plan.clipCount, 1);
  assert.equal(plan.cutCount, 0);
  assert.deepEqual(
    [plan.clips[0].start, plan.clips[0].end, plan.clips[0].duration],
    [0, 10, 10],
  );
});

test('buildSplitPlan includes manually added cuts and excludes manually excluded ones', () => {
  let state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.9 },
  ]);
  state = excludeCandidate(state, 'b').state;
  state = addManualCandidate(state, 7).state;
  const plan = buildSplitPlan(state);
  assert.deepEqual(plan.cuts.map((c) => c.candidateId), ['a', 'manual-1']);
  assert.deepEqual(plan.clips.map((c) => [c.start, c.end]), [[0, 2], [2, 7], [7, 10]]);
  assert.equal(plan.valid, true);
});

test('buildSplitPlan preserves original timecodes with sourceOffset and fps', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 6, confidence: 0.9 },
  ], { fps: 30 });
  const plan = buildSplitPlan(state, { sourceOffset: 100, sourceClipId: 'clip-1' });
  assert.equal(plan.fps, 30);
  assert.equal(plan.sourceClipId, 'clip-1');
  assert.deepEqual(plan.clips.map((c) => [c.start, c.end]), [[0, 2], [2, 6], [6, 10]]);
  assert.deepEqual(plan.clips.map((c) => [c.sourceStart, c.sourceEnd]), [
    [100, 102],
    [102, 106],
    [106, 110],
  ]);
  assert.equal(plan.clips[0].sourceClipId, 'clip-1');
  assert.equal(plan.clips[0].startFrame, 0);
  assert.equal(plan.clips[1].startFrame, 60);
  assert.equal(plan.clips[0].startTimecode, formatTimecode(100, 30));
  assert.equal(plan.clips[2].endTimecode, formatTimecode(110, 30));
  assert.equal(plan.valid, true);
  assert.equal(plan.invariant.valid, true);
});

test('buildSplitPlan reports boundary, out-of-range and duplicate cuts', () => {
  const plan = buildSplitPlan(
    [
      { id: 'start', time: 0, decision: 'accepted' },
      { id: 'end', time: 10, decision: 'accepted' },
      { id: 'far', time: 12, decision: 'accepted' },
      { id: 'a', time: 3, decision: 'accepted' },
      { id: 'dup', time: 3, decision: 'accepted' },
      { id: 'b', time: 7, decision: 'accepted' },
    ],
    { duration: 10 },
  );
  const codes = plan.issues.map((i) => i.code);
  assert.ok(codes.includes(REASONS.CUT_AT_BOUNDARY));
  assert.ok(codes.includes(REASONS.CUT_OUT_OF_RANGE));
  assert.ok(codes.includes(REASONS.DUPLICATE_CUT));
  assert.equal(plan.cutCount, 2);
  assert.equal(plan.valid, false);
  assert.equal(plan.invariant.valid, true);
  assert.equal(plan.totalDuration, 10);
});

test('buildSplitPlan reports min scene violation when cuts are too close', () => {
  const plan = buildSplitPlan(
    [
      { id: 'a', time: 2, decision: 'accepted' },
      { id: 'b', time: 2.5, decision: 'accepted' },
      { id: 'c', time: 7, decision: 'accepted' },
    ],
    { duration: 10, minSceneLength: 1.5 },
  );
  assert.equal(plan.valid, false);
  assert.equal(plan.issues.filter((i) => i.code === REASONS.MIN_SCENE_VIOLATION).length, 1);
  assert.equal(plan.issues.find((i) => i.code === REASONS.MIN_SCENE_VIOLATION).index, 1);
  assert.equal(plan.invariant.valid, true);
});

test('buildSplitPlan accepts plain candidate arrays and zero duration', () => {
  const plan = buildSplitPlan([{ id: 'a', time: 3 }], { duration: 10 });
  assert.equal(plan.valid, true);
  assert.equal(plan.clipCount, 2);
  const empty = buildSplitPlan([], { duration: 0 });
  assert.equal(empty.valid, true);
  assert.equal(empty.clipCount, 1);
  assert.equal(empty.totalDuration, 0);
  assert.throws(() => buildSplitPlan([], {}), TypeError);
  assert.throws(() => buildSplitPlan(null, { duration: 5 }), TypeError);
});

test('validateSplitPlan detects duration, clip, source time, and contiguity violations', () => {
  const goodClip = (index, start, end) => ({
    index,
    start,
    end,
    duration: end - start,
    sourceStart: start,
    sourceEnd: end,
  });
  const good = validateSplitPlan({
    sourceDuration: 10,
    clips: [goodClip(0, 0, 4), goodClip(1, 4, 10)],
  });
  assert.equal(good.valid, true);
  assert.equal(good.totalDuration, 10);

  const badDuration = validateSplitPlan({
    sourceDuration: 10,
    clips: [{ ...goodClip(0, 0, 4), duration: 3 }, goodClip(1, 4, 10)],
  });
  assert.ok(badDuration.issues.some((i) => i.code === REASONS.CLIP_DURATION_MISMATCH));

  const badSum = validateSplitPlan({
    sourceDuration: 10,
    clips: [goodClip(0, 0, 4), goodClip(1, 5, 10)],
  });
  const badSumCodes = badSum.issues.map((i) => i.code);
  assert.ok(badSumCodes.includes(REASONS.NON_CONTIGUOUS));
  assert.ok(badSumCodes.includes(REASONS.DURATION_MISMATCH));

  const badSource = validateSplitPlan({
    sourceDuration: 10,
    clips: [{ ...goodClip(0, 0, 4), sourceStart: 0, sourceEnd: 5 }, goodClip(1, 4, 10)],
  });
  assert.ok(badSource.issues.some((i) => i.code === REASONS.SOURCE_TIME_MISMATCH));

  const badBounds = validateSplitPlan({
    sourceDuration: 10,
    clips: [goodClip(0, 1, 10)],
  });
  assert.ok(badBounds.issues.some((i) => i.code === REASONS.BOUNDS_MISMATCH));
  assert.equal(badBounds.valid, false);

  assert.throws(() => validateSplitPlan({}), TypeError);
});

test('formatTimecode formats milliseconds and frame timecodes', () => {
  assert.equal(formatTimecode(0), '00:00:00.000');
  assert.equal(formatTimecode(3.25), '00:00:03.250');
  assert.equal(formatTimecode(3661.5), '01:01:01.500');
  assert.equal(formatTimecode(2, 30), '00:00:02:00');
  assert.equal(formatTimecode(2.5, 30), '00:00:02:15');
  assert.equal(formatTimecode(1.9999), '00:00:02.000');
  assert.equal(formatTimecode(-1), '00:00:00.000');
  assert.throws(() => formatTimecode(Number.NaN), TypeError);
  assert.throws(() => formatTimecode(1, 0), RangeError);
});

// ---------------------------------------------------------------------------
// screen state
// ---------------------------------------------------------------------------

test('getConfidenceTier maps confidence to high/medium/low tiers', () => {
  assert.equal(getConfidenceTier(1), 'high');
  assert.equal(getConfidenceTier(0.75), 'high');
  assert.equal(getConfidenceTier(0.749), 'medium');
  assert.equal(getConfidenceTier(0.5), 'medium');
  assert.equal(getConfidenceTier(0.499), 'low');
  assert.equal(getConfidenceTier(0), 'low');
  assert.equal(getConfidenceTier(Number.NaN), 'low');
  assert.equal(getConfidenceTier(0.6, { high: 0.9, medium: 0.55 }), 'medium');
  assert.equal(getConfidenceTier(0.95, { high: 0.9, medium: 0.55 }), 'high');
});

test('getScreenState returns markers with position, color tier, and selection highlight', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.6 },
    { id: 'c', t: 8, confidence: 0.2 },
  ]);
  const selected = selectCandidate(state, 'b').state;
  const screen = getScreenState(selected);
  assert.equal(screen.duration, 10);
  assert.equal(screen.threshold, 0.5);
  assert.equal(screen.minSceneLength, 1.5);
  assert.deepEqual(screen.markers.map((m) => m.id), ['a', 'b', 'c']);
  assert.deepEqual(screen.markers.map((m) => m.time), [2, 5, 8]);
  assert.deepEqual(screen.markers.map((m) => m.positionRatio), [0.2, 0.5, 0.8]);
  assert.deepEqual(screen.markers.map((m) => m.tier), ['high', 'medium', 'low']);
  assert.deepEqual(screen.markers.map((m) => m.color), [
    CONFIDENCE_TIERS.high.color,
    CONFIDENCE_TIERS.medium.color,
    CONFIDENCE_TIERS.low.color,
  ]);
  assert.deepEqual(screen.markers.map((m) => m.selected), [false, true, false]);
  assert.equal(screen.selectedId, 'b');
  assert.equal(screen.selectedMarker.id, 'b');
  assert.deepEqual(screen.counts, {
    total: 3,
    accepted: 2,
    excluded: 1,
    manual: 0,
    merged: 0,
    rejected: 0,
    selected: 1,
  });
  assert.deepEqual(screen.acceptedCutTimes, [2, 5]);
  assert.deepEqual(screen.splitPreview, { cutCount: 2, clipCount: 3 });
  assert.equal(screen.canUndo, false);
  assert.equal(screen.undoDepth, 0);
  assert.equal(Object.isFrozen(screen.markers), true);
});

test('getScreenState reflects bulk changes, manual additions, and undo depth', () => {
  const state = reviewOf([
    { id: 'a', t: 2, confidence: 0.9 },
    { id: 'b', t: 5, confidence: 0.6 },
  ]);
  const added = addManualCandidate(state, 8).state;
  const bulk = acceptAll(added).state;
  const screen = getScreenState(bulk);
  assert.equal(screen.counts.total, 3);
  assert.equal(screen.counts.accepted, 3);
  assert.equal(screen.counts.manual, 1);
  assert.equal(screen.markers.find((m) => m.id === 'manual-1').manual, true);
  assert.equal(screen.markers.find((m) => m.id === 'manual-1').selected, true);
  assert.equal(screen.canUndo, true);
  assert.equal(screen.undoDepth, 2);

  const undone = undo(bulk).state;
  const screenUndone = getScreenState(undone);
  assert.equal(screenUndone.undoDepth, 1);
  assert.equal(screenUndone.markers.find((m) => m.id === 'b').decisionSource, 'auto');
});

test('getScreenState selectedMarker is null without selection and rejects bad state', () => {
  const state = reviewOf([{ id: 'a', t: 2, confidence: 0.9 }]);
  const screen = getScreenState(state);
  assert.equal(screen.selectedId, null);
  assert.equal(screen.selectedMarker, null);
  assert.equal(screen.counts.selected, 0);
  assert.throws(() => getScreenState(null), TypeError);
});

test('getScreenState handles zero duration without NaN ratios', () => {
  const state = createReviewState({ duration: 0, candidates: [] });
  const screen = getScreenState(state);
  assert.deepEqual(screen.markers, []);
  assert.equal(screen.splitPreview.clipCount, 1);
});

// ---------------------------------------------------------------------------
// end-to-end flow (UI + AI/API share the same calls)
// ---------------------------------------------------------------------------

test('end-to-end: detect -> review -> threshold -> split -> screen', () => {
  const plannerResult = {
    duration: 12,
    candidates: [
      { frameIndex: 30, t: 1, confidence: 0.35, status: 'rejected', kind: 'hard_cut' },
      { frameIndex: 120, t: 4, confidence: 0.92, status: 'accepted', kind: 'hard_cut' },
      { frameIndex: 210, t: 7, confidence: 0.58, status: 'accepted', kind: 'transition' },
      { frameIndex: 330, t: 11, confidence: 0.81, status: 'accepted', kind: 'hard_cut' },
    ],
  };
  let state = createReviewState(plannerResult, {
    fps: 30,
    minSceneLength: 2,
    threshold: 0.5,
  });
  // 1s and 11s candidates are removed by min scene length against edges (1s < 2, 1s < 2).
  assert.deepEqual(state.candidates.map((c) => c.time), [4, 7]);
  assert.equal(state.merged.length, 2);

  // User excludes the transition, then adds a manual cut at 9.
  state = excludeCandidate(state, 'cand-3').state;
  const added = addManualCandidate(state, { time: 9, confidence: 0.9 });
  assert.equal(added.ok, true);
  state = added.state;

  // Threshold slider change recomputes auto decisions, keeps manual excluded.
  state = setReviewThreshold(state, 0.7).state;
  assert.equal(state.candidates.find((c) => c.id === 'cand-3').decision, DECISIONS.EXCLUDED);
  assert.equal(state.candidates.find((c) => c.id === 'cand-2').decision, DECISIONS.ACCEPTED);

  // Fine-tune the manual cut from 9 to 9.5.
  state = moveCandidate(state, 'manual-1', 9.5).state;

  const plan = buildSplitPlan(state, { sourceOffset: 0, fps: 30 });
  assert.equal(plan.valid, true);
  assert.equal(plan.invariant.valid, true);
  assert.deepEqual(plan.cuts.map((c) => c.time), [4, 9.5]);
  assert.deepEqual(plan.clips.map((c) => [c.start, c.end]), [[0, 4], [4, 9.5], [9.5, 12]]);
  assert.equal(plan.totalDuration, 12);

  const screen = getScreenState(state);
  assert.equal(screen.counts.accepted, 2);
  assert.equal(screen.splitPreview.clipCount, 3);
  assert.equal(screen.selectedMarker.id, 'manual-1');
  assert.equal(screen.canUndo, true);

  // Undo the move and check the split preview follows the state.
  const undone = undo(state).state;
  assert.equal(undone.candidates.find((c) => c.id === 'manual-1').time, 9);
  assert.deepEqual(buildSplitPlan(undone).cuts.map((c) => c.time), [4, 9]);
});
