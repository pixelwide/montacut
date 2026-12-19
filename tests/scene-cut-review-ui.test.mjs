import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCENE_CUT_REVIEW_VERSION,
  SCENE_CUT_REVIEW_KIND,
  SCENE_CUT_REVIEW_ERROR_CODES as CODE,
  SCENE_CUT_REVIEW_ICONS,
  SCENE_CUT_REVIEW_OPS,
  SceneCutReviewError,
  createSceneCutReviewState,
  setSceneCutThreshold,
  setSceneCutDecision,
  approveSceneCutCandidate,
  rejectSceneCutCandidate,
  toggleSceneCutApproval,
  approveAllSceneCuts,
  rejectAllSceneCuts,
  selectSceneCutCandidate,
  undoSceneCutReview,
  buildSceneCutApplyPlan,
  applySceneCutReview,
  getSceneCutReviewView,
  executeSceneCutReviewOp,
  runSceneCutReviewRecipe,
  serializeSceneCutReviewState,
  deserializeSceneCutReviewState,
} from '../src/modules/scene-cut-review-ui.mjs';

const rawInput = {
  duration: 20,
  candidates: [
    { id: 'a', time: 0.5, confidence: 0.9 }, // start edge too short -> removed
    { id: 'b', time: 5, confidence: 0.9 }, // accepted
    { id: 'c', time: 6, confidence: 0.4 }, // short gap -> merged into b
    { id: 'd', time: 12, confidence: 0.8 }, // accepted
    { id: 'e', time: 15, confidence: 0.3 }, // below threshold -> excluded
    { id: 'bad-confidence', time: 18, confidence: 2 },
    { id: 'bad-range', time: 25, confidence: 0.8 },
  ],
};

const makeState = (options = {}) =>
  createSceneCutReviewState(rawInput, { fps: 30, minSceneLength: 2, threshold: 0.5, ...options });

const rejectCode = (fn, code) =>
  assert.throws(fn, (err) => err instanceof SceneCutReviewError && err.code === code);

test('creates review state from planner-like input, filters threshold and merges min-gap candidates', () => {
  const state = makeState();
  assert.equal(state.version, SCENE_CUT_REVIEW_VERSION);
  assert.equal(state.kind, SCENE_CUT_REVIEW_KIND);
  assert.equal(state.applied, null);
  assert.equal(state.revision, 0);
  assert.ok(Object.isFrozen(state));
  assert.ok(Object.isFrozen(state.review));

  const ids = state.review.candidates.map((c) => c.id);
  assert.deepEqual(ids, ['b', 'd', 'e']);
  assert.deepEqual(
    state.review.candidates.map((c) => [c.id, c.decision]),
    [
      ['b', 'accepted'],
      ['d', 'accepted'],
      ['e', 'excluded'],
    ],
  );
  assert.deepEqual(state.review.merged.map((m) => m.id), ['a', 'c']);
  assert.equal(state.review.merged.find((m) => m.id === 'a').mergedInto, null);
  assert.equal(state.review.merged.find((m) => m.id === 'c').mergedInto, 'b');
  assert.equal(state.review.rejected.length, 2);
  assert.equal(createSceneCutReviewState(state), state);
});

test('wraps an existing scene-detect review state without losing manual decisions', () => {
  const base = makeState();
  const wrapped = createSceneCutReviewState(base.review);
  assert.equal(wrapped.review.candidates.find((c) => c.id === 'b').decision, 'accepted');
  assert.equal(wrapped.review.candidates.find((c) => c.id === 'e').decision, 'excluded');
  assert.equal(wrapped.revision, 0);
});

test('threshold transition updates auto decisions and preserves manual decisions', () => {
  const state = makeState();
  const manual = rejectSceneCutCandidate(state, 'b');
  assert.equal(manual.ok, true);
  assert.equal(manual.changed, true);
  assert.equal(manual.state.revision, 1);
  assert.equal(state.review.candidates.find((c) => c.id === 'b').decision, 'accepted');

  const raised = setSceneCutThreshold(manual.state, 0.85);
  assert.equal(raised.ok, true);
  assert.equal(raised.changed, true);
  assert.equal(raised.state.review.threshold, 0.85);
  assert.equal(raised.state.review.candidates.find((c) => c.id === 'b').decision, 'excluded');
  assert.equal(raised.state.review.candidates.find((c) => c.id === 'b').decisionSource, 'manual');
  assert.equal(raised.state.review.candidates.find((c) => c.id === 'd').decision, 'excluded');

  const reset = setSceneCutThreshold(raised.state, 0.1, { preserveManual: false });
  assert.equal(reset.state.review.candidates.find((c) => c.id === 'b').decision, 'accepted');
  assert.equal(reset.state.review.candidates.find((c) => c.id === 'd').decision, 'accepted');
  assert.equal(reset.state.review.candidates.find((c) => c.id === 'e').decision, 'accepted');
});

test('single candidate approve/reject/toggle/select transitions and errors', () => {
  const state = makeState();
  const rejected = rejectSceneCutCandidate(state, 'b');
  assert.equal(rejected.state.review.candidates.find((c) => c.id === 'b').decision, 'excluded');
  assert.equal(rejected.state.revision, 1);
  assert.equal(rejected.state.review.candidates.find((c) => c.id === 'b').decisionSource, 'manual');

  const toggled = toggleSceneCutApproval(rejected.state, 'b');
  assert.equal(toggled.ok, true);
  assert.equal(toggled.changed, true);
  assert.equal(toggled.state.review.candidates.find((c) => c.id === 'b').decision, 'accepted');

  const approved = approveSceneCutCandidate(toggled.state, 'e');
  assert.equal(approved.state.review.candidates.find((c) => c.id === 'e').decision, 'accepted');

  const set = setSceneCutDecision(approved.state, 'd', 'rejected');
  assert.equal(set.ok, true);
  assert.equal(set.state.review.candidates.find((c) => c.id === 'd').decision, 'excluded');

  const missing = approveSceneCutCandidate(set.state, 'nope');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'candidate_not_found');
  assert.equal(missing.state, set.state);

  const badDecision = setSceneCutDecision(set.state, 'b', 'maybe');
  assert.equal(badDecision.ok, false);
  assert.equal(badDecision.reason, 'invalid_decision');
  assert.equal(badDecision.state, set.state);

  const selected = selectSceneCutCandidate(set.state, 'b');
  assert.equal(selected.ok, true);
  assert.equal(selected.changed, true);
  assert.equal(selected.state.review.selectedId, 'b');
  const cleared = selectSceneCutCandidate(selected.state, null);
  assert.equal(cleared.state.review.selectedId, null);
});

test('bulk approve/reject and undo work as single steps', () => {
  const state = makeState();
  const allRejected = rejectAllSceneCuts(state);
  assert.equal(allRejected.ok, true);
  assert.equal(allRejected.changed, true);
  assert.deepEqual(
    allRejected.state.review.candidates.map((c) => c.decision),
    ['excluded', 'excluded', 'excluded'],
  );

  const undone = undoSceneCutReview(allRejected.state);
  assert.equal(undone.ok, true);
  assert.equal(undone.changed, true);
  assert.deepEqual(
    undone.state.review.candidates.map((c) => c.decision),
    ['accepted', 'accepted', 'excluded'],
  );

  const subset = approveAllSceneCuts(state, { ids: ['e'] });
  assert.equal(subset.ok, true);
  assert.equal(subset.changed, true);
  assert.deepEqual(subset.changedIds, ['e']);
  assert.equal(subset.state.review.candidates.find((c) => c.id === 'e').decision, 'accepted');
  assert.equal(subset.state.review.candidates.find((c) => c.id === 'd').decision, 'accepted');

  const nothing = undoSceneCutReview(state);
  assert.equal(nothing.ok, false);
  assert.equal(nothing.reason, 'nothing_to_undo');
  assert.equal(nothing.state, state);
});

test('apply plan uses approved candidates only, sorted by time, and removes duplicate cuts', () => {
  const state = makeState();
  const plan = buildSceneCutApplyPlan(state, { sourceClipId: 'clip-1', fps: 30 });
  assert.equal(plan.approvedOnly, true);
  assert.equal(plan.sorted, true);
  assert.equal(plan.deduped, true);
  assert.deepEqual(plan.cutTimes, [5, 12]);
  assert.deepEqual(plan.cutIds, ['b', 'd']);
  assert.equal(plan.cutCount, 2);
  assert.equal(plan.clipCount, 3);
  assert.equal(plan.valid, true);
  assert.equal(plan.duplicatesRemoved, 0);
  assert.equal(plan.sourceClipId, 'clip-1');
  assert.deepEqual(plan.cuts.map((c) => c.time), [5, 12]);
  assert.equal(plan.clips[0].start, 0);
  assert.equal(plan.clips[plan.clips.length - 1].end, 20);

  const crafted = createSceneCutReviewState({
    duration: 20,
    fps: 30,
    minSceneLength: 1.5,
    threshold: 0.5,
    candidates: [
      { id: 'c2', time: 12, confidence: 0.9, decision: 'accepted', decisionSource: 'manual' },
      { id: 'c1', time: 5, confidence: 0.9, decision: 'accepted', decisionSource: 'manual' },
      { id: 'c3', time: 5, confidence: 0.8, decision: 'accepted', decisionSource: 'manual' },
    ],
    merged: [],
    rejected: [],
    selectedId: null,
    history: [],
  });
  const deduped = buildSceneCutApplyPlan(crafted);
  assert.deepEqual(deduped.cutTimes, [5, 12]);
  assert.deepEqual(deduped.cutIds, ['c1', 'c2']);
  assert.equal(deduped.duplicatesRemoved, 1);
  assert.equal(deduped.issues.some((i) => i.code === 'duplicate_cut'), true);
});

test('apply records applied plan snapshot, is idempotent, and invalidates on review changes', () => {
  const state = makeState();
  const noCuts = rejectAllSceneCuts(state);
  const emptyApply = applySceneCutReview(noCuts.state, { sourceClipId: 'clip-1' });
  assert.equal(emptyApply.ok, false);
  assert.equal(emptyApply.reason, 'no_approved_cuts');
  assert.equal(emptyApply.changed, false);
  assert.equal(emptyApply.state, noCuts.state);

  const applied = applySceneCutReview(state, { sourceClipId: 'clip-1', fps: 30 });
  assert.equal(applied.ok, true);
  assert.equal(applied.changed, true);
  assert.equal(applied.state.revision, 1);
  assert.equal(applied.state.review, state.review);
  assert.deepEqual(applied.state.applied.cutTimes, [5, 12]);
  assert.deepEqual(applied.state.applied.cutIds, ['b', 'd']);
  assert.equal(applied.state.applied.clipCount, 3);
  assert.equal(applied.state.applied.sourceClipId, 'clip-1');
  assert.equal(applied.state.applied.fps, 30);

  const again = applySceneCutReview(applied.state, { sourceClipId: 'clip-1', fps: 30 });
  assert.equal(again.ok, true);
  assert.equal(again.changed, false);
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.state, applied.state);

  const selected = selectSceneCutCandidate(applied.state, 'd');
  assert.equal(selected.ok, true);
  assert.equal(selected.changed, true);
  assert.deepEqual(selected.state.applied.cutTimes, [5, 12]);

  const changedReview = rejectSceneCutCandidate(selected.state, 'd');
  assert.equal(changedReview.ok, true);
  assert.equal(changedReview.state.applied, null);

  const crafted = createSceneCutReviewState({
    duration: 20,
    fps: 30,
    minSceneLength: 1.5,
    threshold: 0.5,
    candidates: [
      { id: 'c1', time: 5, confidence: 0.9, decision: 'accepted', decisionSource: 'manual' },
      { id: 'c2', time: 5, confidence: 0.8, decision: 'accepted', decisionSource: 'manual' },
    ],
    merged: [],
    rejected: [],
    selectedId: null,
    history: [],
  });
  const duplicateApply = applySceneCutReview(crafted, { sourceClipId: 'clip-dup' });
  assert.equal(duplicateApply.ok, true);
  assert.equal(duplicateApply.state.applied.duplicatesRemoved, 1);
  assert.deepEqual(duplicateApply.state.applied.cutTimes, [5]);
});

test('view model exposes icon-centric actions, counts, markers and apply preview', () => {
  const state = makeState();
  const view = getSceneCutReviewView(state);
  assert.equal(view.threshold, 0.5);
  assert.equal(view.minSceneLength, 2);
  assert.deepEqual(view.markers.map((m) => m.id), ['b', 'd', 'e']);
  assert.deepEqual(view.markers.map((m) => m.decision), ['approved', 'approved', 'rejected']);
  assert.deepEqual(view.markers.map((m) => m.icon), [
    SCENE_CUT_REVIEW_ICONS.approve,
    SCENE_CUT_REVIEW_ICONS.approve,
    SCENE_CUT_REVIEW_ICONS.reject,
  ]);
  assert.equal(view.counts.total, 3);
  assert.equal(view.counts.approved, 2);
  assert.equal(view.counts.rejected, 1);
  assert.equal(view.counts.merged, 2);
  assert.equal(view.counts.invalid, 2);
  assert.deepEqual(view.applyPreview.cutTimes, [5, 12]);
  assert.equal(view.applyPreview.clipCount, 3);
  assert.equal(view.actions.apply.disabled, false);
  assert.equal(view.actions.apply.icon, SCENE_CUT_REVIEW_ICONS.apply);
  assert.equal(view.actions.apply.count, 2);
  assert.equal(view.actions.undo.disabled, true);
  assert.equal(view.actions.threshold.value, 0.5);

  const rejected = rejectAllSceneCuts(state).state;
  const view2 = getSceneCutReviewView(rejected);
  assert.equal(view2.actions.apply.disabled, true);
  assert.equal(view2.actions.undo.disabled, false);
  assert.equal(view2.counts.approved, 0);
});

test('recipe dispatches pure ops in order and stops on failure unless optional', () => {
  const state = makeState();
  const recipe = {
    steps: [
      { op: 'setThreshold', threshold: 0.85 },
      { op: 'approve', id: 'd' },
      { op: 'toggle', id: 'e' },
      { op: 'reject', id: 'b' },
      { op: 'apply', sourceClipId: 'clip-1', fps: 30 },
      { op: 'view' },
    ],
  };
  const result = runSceneCutReviewRecipe(state, recipe);
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(result.results.length, 6);
  assert.equal(result.state.review.threshold, 0.85);
  assert.deepEqual(result.state.applied.cutTimes, [12, 15]);
  assert.equal(result.results[5].view.counts.approved, 2);
  assert.equal(state.review.threshold, 0.5);
  assert.equal(state.applied, null);

  const failed = runSceneCutReviewRecipe(state, [
    { op: 'approve', id: 'missing' },
    { op: 'rejectAll' },
  ]);
  assert.equal(failed.ok, false);
  assert.equal(failed.failedIndex, 0);
  assert.equal(failed.reason, 'candidate_not_found');
  assert.equal(failed.results.length, 1);
  assert.equal(failed.state, state);

  const optional = runSceneCutReviewRecipe(state, [
    { op: 'approve', id: 'missing', optional: true },
    { op: 'rejectAll' },
  ]);
  assert.equal(optional.ok, true);
  assert.equal(optional.changed, true);
  assert.equal(optional.state.review.candidates.every((c) => c.decision === 'excluded'), true);

  const invalid = runSceneCutReviewRecipe(state, { nope: true });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, 'invalid_recipe');

  const unknown = executeSceneCutReviewOp(state, { op: 'nope' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, 'unknown_op');
  assert.equal(executeSceneCutReviewOp(state, null).reason, 'invalid_op');

  const planOp = executeSceneCutReviewOp(state, { op: 'buildPlan', sourceClipId: 'clip-1' });
  assert.equal(planOp.ok, true);
  assert.deepEqual(planOp.plan.cutTimes, [5, 12]);
  assert.ok(SCENE_CUT_REVIEW_OPS.includes('apply'));
});

test('serialization round-trips state, applied plan and undo history', () => {
  const changed = rejectSceneCutCandidate(makeState(), 'b');
  const applied = applySceneCutReview(changed.state, { sourceClipId: 'clip-1', fps: 30 });
  const json = serializeSceneCutReviewState(applied.state);
  const restored = deserializeSceneCutReviewState(json);
  assert.equal(restored.version, SCENE_CUT_REVIEW_VERSION);
  assert.equal(restored.kind, SCENE_CUT_REVIEW_KIND);
  assert.equal(restored.revision, applied.state.revision);
  assert.deepEqual(restored.review.candidates.map((c) => [c.id, c.decision]), [
    ['b', 'excluded'],
    ['d', 'accepted'],
    ['e', 'excluded'],
  ]);
  assert.deepEqual(restored.applied.cutTimes, [12]);
  assert.equal(restored.applied.sourceClipId, 'clip-1');
  const view = getSceneCutReviewView(restored);
  assert.equal(view.counts.approved, 1);
  const undone = undoSceneCutReview(restored);
  assert.equal(undone.ok, true);
  assert.equal(undone.state.review.candidates.find((c) => c.id === 'b').decision, 'accepted');
  assert.equal(undone.state.applied, null);
});

test('deserialize rejects malformed, unsupported and incomplete states', () => {
  rejectCode(() => deserializeSceneCutReviewState('{bad json'), CODE.INVALID_JSON);
  rejectCode(() => deserializeSceneCutReviewState({ ...JSON.parse(serializeSceneCutReviewState(makeState())), version: 2 }), CODE.UNSUPPORTED_VERSION);
  rejectCode(() => deserializeSceneCutReviewState({ ...JSON.parse(serializeSceneCutReviewState(makeState())), kind: 'other' }), CODE.INVALID_STATE);
  rejectCode(() => deserializeSceneCutReviewState({ version: 1, kind: SCENE_CUT_REVIEW_KIND, review: {} }), CODE.INVALID_REVIEW);
  rejectCode(
    () => deserializeSceneCutReviewState({ ...JSON.parse(serializeSceneCutReviewState(makeState())), applied: { cutTimes: 'x' } }),
    CODE.INVALID_APPLIED,
  );
  rejectCode(() => deserializeSceneCutReviewState(42), CODE.INVALID_STATE);
});

test('invalid wrapper state and invalid inputs are rejected defensively', () => {
  const bad = { version: 1, kind: SCENE_CUT_REVIEW_KIND, review: {}, applied: null, revision: 0 };
  rejectCode(() => approveSceneCutCandidate(bad, 'x'), CODE.INVALID_STATE);
  rejectCode(() => setSceneCutThreshold(bad, 0.5), CODE.INVALID_STATE);
  rejectCode(() => buildSceneCutApplyPlan(bad), CODE.INVALID_STATE);
  rejectCode(() => getSceneCutReviewView(bad), CODE.INVALID_STATE);
  rejectCode(() => serializeSceneCutReviewState(bad), CODE.INVALID_STATE);
  rejectCode(() => deserializeSceneCutReviewState(null), CODE.INVALID_STATE);
  assert.throws(() => makeState({ threshold: 2 }), RangeError);
  assert.throws(() => makeState({ minSceneLength: 0 }), RangeError);
});
