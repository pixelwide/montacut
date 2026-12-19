/**
 * 몬타컷 장면 전환 감지 결과 검토·분할 적용 UI 상태 모듈 (pure, DOM-free)
 *
 * 기존 `scene-detect-split-ui.mjs`의 후보 모델·최소 간격 병합·임계값 필터·
 * 승인/제외 검토 상태·분할 계획을 그대로 재사용하고, 이 모듈은 그 위에
 * 승인/거부 UI 상태 전이, 적용 계획 스냅샷, 아이콘 중심 뷰, AI 레시피/MCP
 * 호출 경계, 직렬화만 얹는다. 감지 알고리즘·실제 클립 분할·렌더는 하지 않는다.
 */

import {
  DECISIONS,
  REASONS,
  createReviewState,
  restoreSnapshot,
  snapshotState,
  setDecision,
  acceptCandidate,
  excludeCandidate,
  toggleDecision,
  selectCandidate,
  acceptAll,
  excludeAll,
  setReviewThreshold,
  undo,
  buildSplitPlan,
  getScreenState,
} from './scene-detect-split-ui.mjs';

export const SCENE_CUT_REVIEW_VERSION = 1;
export const SCENE_CUT_REVIEW_KIND = 'scene-cut-review';

export const SCENE_CUT_REVIEW_ERROR_CODES = Object.freeze({
  INVALID_STATE: 'invalid_state',
  INVALID_JSON: 'invalid_json',
  UNSUPPORTED_VERSION: 'unsupported_version',
  INVALID_REVIEW: 'invalid_review',
  INVALID_APPLIED: 'invalid_applied',
});

export const SCENE_CUT_REVIEW_ICONS = Object.freeze({
  approve: 'check',
  reject: 'x',
  apply: 'scissors',
  threshold: 'sliders',
  undo: 'undo',
  select: 'cursor',
  marker: 'scissors',
});

export const SCENE_CUT_REVIEW_OPS = Object.freeze([
  'setThreshold',
  'approve',
  'reject',
  'toggle',
  'setDecision',
  'approveAll',
  'rejectAll',
  'select',
  'undo',
  'buildPlan',
  'apply',
  'view',
]);

export class SceneCutReviewError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SceneCutReviewError';
    this.code = code;
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

function freezeApplied(applied) {
  if (applied === null || applied === undefined) return null;
  return Object.freeze({
    ...applied,
    cutTimes: Object.freeze([...(applied.cutTimes || [])]),
    cutIds: Object.freeze([...(applied.cutIds || [])]),
    issues: Object.freeze((applied.issues || []).map((issue) => Object.freeze({ ...issue }))),
  });
}

function wrapState(review, applied = null, revision = 0) {
  return Object.freeze({
    version: SCENE_CUT_REVIEW_VERSION,
    kind: SCENE_CUT_REVIEW_KIND,
    review,
    applied: freezeApplied(applied),
    revision,
  });
}

function isSceneCutState(state) {
  return (
    isObject(state) &&
    state.version === SCENE_CUT_REVIEW_VERSION &&
    state.kind === SCENE_CUT_REVIEW_KIND &&
    isObject(state.review) &&
    Array.isArray(state.review.candidates)
  );
}

function isReviewStateLike(input) {
  return (
    isObject(input) &&
    Array.isArray(input.candidates) &&
    isFiniteNumber(input.duration) &&
    isFiniteNumber(input.threshold) &&
    isFiniteNumber(input.minSceneLength) &&
    !Array.isArray(input.sourceCandidates)
  );
}

function ensureState(state) {
  if (!isSceneCutState(state)) {
    throw new SceneCutReviewError(
      SCENE_CUT_REVIEW_ERROR_CODES.INVALID_STATE,
      'state must be created by createSceneCutReviewState',
    );
  }
  return state;
}

function mapReviewResult(state, result, { invalidateApplied = true } = {}) {
  if (!result.ok) return { ...result, state };
  if (!result.changed) return { ...result, state };
  const nextApplied = invalidateApplied ? null : state.applied;
  return {
    ...result,
    state: wrapState(result.state, nextApplied, state.revision + 1),
  };
}

function normalizeDecision(decision) {
  if (decision === 'approved' || decision === 'accepted' || decision === DECISIONS.ACCEPTED) {
    return DECISIONS.ACCEPTED;
  }
  if (
    decision === 'rejected' ||
    decision === 'reject' ||
    decision === 'excluded' ||
    decision === DECISIONS.EXCLUDED
  ) {
    return DECISIONS.EXCLUDED;
  }
  return null;
}

/**
 * Create review state wrapper from planner result, candidate array, model,
 * existing scene-detect review state, or existing scene-cut review state.
 */
export function createSceneCutReviewState(input, options = {}) {
  if (isSceneCutState(input)) return input;
  if (isReviewStateLike(input)) {
    const review = restoreSnapshot(snapshotState(input), {
      history: Array.isArray(input.history) ? input.history : [],
    });
    return wrapState(review, null, 0);
  }
  const review = createReviewState(input, options);
  return wrapState(review, null, 0);
}

/** Threshold slider transition (reuses scene-detect threshold recompute). */
export function setSceneCutThreshold(state, threshold, options = {}) {
  ensureState(state);
  const result = setReviewThreshold(state.review, threshold, options);
  return mapReviewResult(state, result);
}

/** Set single candidate decision ('approved'/'rejected' aliases supported). */
export function setSceneCutDecision(state, id, decision) {
  ensureState(state);
  const mapped = normalizeDecision(decision);
  if (mapped === null) {
    return {
      state,
      ok: false,
      changed: false,
      reason: REASONS.INVALID_DECISION,
      details: { decision },
    };
  }
  const result = setDecision(state.review, id, mapped);
  return mapReviewResult(state, result);
}

export function approveSceneCutCandidate(state, id) {
  ensureState(state);
  return mapReviewResult(state, acceptCandidate(state.review, id));
}

export function rejectSceneCutCandidate(state, id) {
  ensureState(state);
  return mapReviewResult(state, excludeCandidate(state.review, id));
}

export function toggleSceneCutApproval(state, id) {
  ensureState(state);
  return mapReviewResult(state, toggleDecision(state.review, id));
}

export function approveAllSceneCuts(state, options = {}) {
  ensureState(state);
  return mapReviewResult(state, acceptAll(state.review, options));
}

export function rejectAllSceneCuts(state, options = {}) {
  ensureState(state);
  return mapReviewResult(state, excludeAll(state.review, options));
}

/** Selection only; keeps applied plan because it does not change cut decisions. */
export function selectSceneCutCandidate(state, id) {
  ensureState(state);
  const result = selectCandidate(state.review, id);
  return mapReviewResult(state, result, { invalidateApplied: false });
}

export function undoSceneCutReview(state) {
  ensureState(state);
  return mapReviewResult(state, undo(state.review));
}

/**
 * Build apply plan from approved candidates only.
 * Sorting and exact-duplicate removal are delegated to scene-detect buildSplitPlan.
 */
export function buildSceneCutApplyPlan(state, options = {}) {
  ensureState(state);
  const plan = buildSplitPlan(state.review, options);
  const duplicateIssues = plan.issues.filter((issue) => issue.code === REASONS.DUPLICATE_CUT);
  return Object.freeze({
    ...plan,
    approvedOnly: true,
    sorted: true,
    deduped: true,
    cutTimes: Object.freeze(plan.cuts.map((cut) => cut.time)),
    cutIds: Object.freeze(plan.cuts.map((cut) => cut.candidateId)),
    duplicatesRemoved: duplicateIssues.length,
  });
}

/**
 * Record approved split points as the applied plan (host performs real split).
 * Re-applying the same plan is idempotent (changed: false).
 */
export function applySceneCutReview(state, options = {}) {
  ensureState(state);
  const plan = buildSceneCutApplyPlan(state, options);
  if (plan.cutCount === 0) {
    return { state, ok: false, changed: false, reason: 'no_approved_cuts', plan };
  }
  const onlyDuplicateIssues = plan.issues.every(
    (issue) => issue.code === REASONS.DUPLICATE_CUT,
  );
  if (!plan.invariant.valid || !onlyDuplicateIssues) {
    return {
      state,
      ok: false,
      changed: false,
      reason: 'invalid_apply_plan',
      plan,
      issues: plan.issues,
    };
  }

  const applied = Object.freeze({
    cutTimes: Object.freeze([...plan.cutTimes]),
    cutIds: Object.freeze([...plan.cutIds]),
    cutCount: plan.cutCount,
    clipCount: plan.clipCount,
    sourceDuration: plan.sourceDuration,
    sourceOffset: plan.sourceOffset,
    sourceClipId: plan.sourceClipId,
    fps: plan.fps,
    duplicatesRemoved: plan.duplicatesRemoved,
    issues: Object.freeze(plan.issues.map((issue) => Object.freeze({ ...issue }))),
  });

  const sameApplied =
    state.applied !== null &&
    state.applied.sourceClipId === applied.sourceClipId &&
    state.applied.sourceOffset === applied.sourceOffset &&
    state.applied.fps === applied.fps &&
    state.applied.cutCount === applied.cutCount &&
    state.applied.cutIds.length === applied.cutIds.length &&
    state.applied.cutIds.every((id, i) => id === applied.cutIds[i]);

  if (sameApplied) {
    return { state, ok: true, changed: false, alreadyApplied: true, plan, applied: state.applied };
  }

  const next = wrapState(state.review, applied, state.revision + 1);
  return { state: next, ok: true, changed: true, plan, applied };
}

/** Icon-centric view model for review panel/timeline markers. */
export function getSceneCutReviewView(state, options = {}) {
  ensureState(state);
  const screen = getScreenState(state.review, options);
  const markers = Object.freeze(
    screen.markers.map((marker) =>
      Object.freeze({
        ...marker,
        approved: marker.accepted,
        rejected: !marker.accepted,
        decision: marker.accepted ? 'approved' : 'rejected',
        icon: marker.accepted ? SCENE_CUT_REVIEW_ICONS.approve : SCENE_CUT_REVIEW_ICONS.reject,
      }),
    ),
  );
  const canApply = screen.acceptedCutTimes.length > 0;
  const canUndo = screen.canUndo;
  const counts = Object.freeze({
    total: screen.counts.total,
    approved: screen.counts.accepted,
    rejected: screen.counts.excluded,
    manual: screen.counts.manual,
    merged: screen.counts.merged,
    invalid: screen.counts.rejected,
    selected: screen.counts.selected,
  });
  return Object.freeze({
    duration: screen.duration,
    threshold: screen.threshold,
    minSceneLength: screen.minSceneLength,
    markers,
    selectedId: screen.selectedId,
    selectedMarker: screen.selectedMarker,
    counts,
    applyPreview: Object.freeze({
      cutTimes: screen.acceptedCutTimes,
      cutCount: screen.splitPreview.cutCount,
      clipCount: screen.splitPreview.clipCount,
      canApply,
    }),
    actions: Object.freeze({
      approveAll: Object.freeze({
        icon: SCENE_CUT_REVIEW_ICONS.approve,
        label: '모두 승인',
        disabled: screen.counts.total === 0,
      }),
      rejectAll: Object.freeze({
        icon: SCENE_CUT_REVIEW_ICONS.reject,
        label: '모두 거부',
        disabled: screen.counts.total === 0,
      }),
      apply: Object.freeze({
        icon: SCENE_CUT_REVIEW_ICONS.apply,
        label: '분할 적용',
        disabled: !canApply,
        count: screen.splitPreview.cutCount,
      }),
      undo: Object.freeze({
        icon: SCENE_CUT_REVIEW_ICONS.undo,
        label: '되돌리기',
        disabled: !canUndo,
      }),
      threshold: Object.freeze({
        icon: SCENE_CUT_REVIEW_ICONS.threshold,
        value: screen.threshold,
      }),
    }),
    applied: state.applied,
    revision: state.revision,
    canUndo,
    undoDepth: screen.undoDepth,
  });
}

/** Pure op dispatcher shared by UI handlers, AI recipes, and MCP tools. */
export function executeSceneCutReviewOp(state, op) {
  ensureState(state);
  if (!isObject(op) || typeof op.op !== 'string') {
    return { state, ok: false, changed: false, reason: 'invalid_op' };
  }
  const id = op.id ?? op.candidateId;
  switch (op.op) {
    case 'setThreshold':
    case 'threshold':
      return setSceneCutThreshold(state, op.threshold ?? op.value, op);
    case 'approve':
      return approveSceneCutCandidate(state, id);
    case 'reject':
      return rejectSceneCutCandidate(state, id);
    case 'toggle':
      return toggleSceneCutApproval(state, id);
    case 'setDecision':
      return setSceneCutDecision(state, id, op.decision);
    case 'approveAll':
      return approveAllSceneCuts(state, op);
    case 'rejectAll':
      return rejectAllSceneCuts(state, op);
    case 'select':
      return selectSceneCutCandidate(state, id ?? null);
    case 'undo':
      return undoSceneCutReview(state);
    case 'buildPlan': {
      const plan = buildSceneCutApplyPlan(state, op);
      return { state, ok: true, changed: false, reason: null, plan };
    }
    case 'apply':
      return applySceneCutReview(state, op);
    case 'view': {
      const view = getSceneCutReviewView(state, op);
      return { state, ok: true, changed: false, reason: null, view };
    }
    default:
      return { state, ok: false, changed: false, reason: 'unknown_op', details: { op: op.op } };
  }
}

/** Run ordered ops; stops at first failure unless step.optional === true. */
export function runSceneCutReviewRecipe(state, recipe) {
  ensureState(state);
  const steps = Array.isArray(recipe)
    ? recipe
    : isObject(recipe) && Array.isArray(recipe.steps)
      ? recipe.steps
      : null;
  if (steps === null) {
    return { state, ok: false, changed: false, reason: 'invalid_recipe', results: [] };
  }
  let current = state;
  let changed = false;
  const results = [];
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    const result = executeSceneCutReviewOp(current, step);
    results.push(result);
    if (!result.ok) {
      if (isObject(step) && step.optional === true) continue;
      return {
        state: result.state ?? current,
        ok: false,
        changed,
        reason: result.reason,
        failedIndex: index,
        results,
      };
    }
    if (result.state) current = result.state;
    if (result.changed) changed = true;
  }
  return { state: current, ok: true, changed, reason: null, results };
}

/** JSON-serializable state (versioned envelope for project/session storage). */
export function serializeSceneCutReviewState(state) {
  ensureState(state);
  const review = state.review;
  return JSON.stringify({
    version: SCENE_CUT_REVIEW_VERSION,
    kind: SCENE_CUT_REVIEW_KIND,
    review: {
      duration: review.duration,
      fps: review.fps ?? null,
      minSceneLength: review.minSceneLength,
      threshold: review.threshold,
      candidates: review.candidates,
      merged: review.merged || [],
      rejected: review.rejected || [],
      selectedId: review.selectedId ?? null,
      history: review.history || [],
    },
    applied: state.applied,
    revision: state.revision,
  });
}

function parseSceneCutReviewJson(input) {
  if (typeof input === 'string') {
    try {
      return JSON.parse(input);
    } catch (err) {
      throw new SceneCutReviewError(
        SCENE_CUT_REVIEW_ERROR_CODES.INVALID_JSON,
        `invalid scene cut review JSON: ${err.message}`,
      );
    }
  }
  if (!isObject(input)) {
    throw new SceneCutReviewError(
      SCENE_CUT_REVIEW_ERROR_CODES.INVALID_STATE,
      'state input must be a JSON string or object',
    );
  }
  return input;
}

/** Restore state from serialized envelope, validating version/kind/review. */
export function deserializeSceneCutReviewState(input) {
  const raw = parseSceneCutReviewJson(input);
  if (raw.version !== SCENE_CUT_REVIEW_VERSION) {
    throw new SceneCutReviewError(
      SCENE_CUT_REVIEW_ERROR_CODES.UNSUPPORTED_VERSION,
      `unsupported scene cut review version: ${String(raw.version)}`,
    );
  }
  if (raw.kind !== SCENE_CUT_REVIEW_KIND) {
    throw new SceneCutReviewError(
      SCENE_CUT_REVIEW_ERROR_CODES.INVALID_STATE,
      `unexpected state kind: ${String(raw.kind)}`,
    );
  }
  const reviewRaw = raw.review;
  if (
    !isObject(reviewRaw) ||
    !Array.isArray(reviewRaw.candidates) ||
    !isFiniteNumber(reviewRaw.duration) ||
    !isFiniteNumber(reviewRaw.threshold) ||
    !isFiniteNumber(reviewRaw.minSceneLength)
  ) {
    throw new SceneCutReviewError(
      SCENE_CUT_REVIEW_ERROR_CODES.INVALID_REVIEW,
      'review state requires duration, threshold, minSceneLength, candidates[]',
    );
  }
  let review;
  try {
    review = restoreSnapshot(
      {
        duration: reviewRaw.duration,
        fps: reviewRaw.fps ?? null,
        minSceneLength: reviewRaw.minSceneLength,
        threshold: reviewRaw.threshold,
        candidates: reviewRaw.candidates,
        merged: reviewRaw.merged || [],
        rejected: reviewRaw.rejected || [],
        selectedId: reviewRaw.selectedId ?? null,
      },
      { history: Array.isArray(reviewRaw.history) ? reviewRaw.history : [] },
    );
  } catch (err) {
    throw new SceneCutReviewError(
      SCENE_CUT_REVIEW_ERROR_CODES.INVALID_REVIEW,
      `invalid review state: ${err.message}`,
    );
  }

  let applied = null;
  if (raw.applied !== null && raw.applied !== undefined) {
    const a = raw.applied;
    if (
      !isObject(a) ||
      !Array.isArray(a.cutTimes) ||
      !Array.isArray(a.cutIds) ||
      !isFiniteNumber(a.cutCount) ||
      !isFiniteNumber(a.clipCount)
    ) {
      throw new SceneCutReviewError(
        SCENE_CUT_REVIEW_ERROR_CODES.INVALID_APPLIED,
        'applied snapshot requires cutTimes[], cutIds[], cutCount, clipCount',
      );
    }
    applied = a;
  }
  const revision = Number.isInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;
  return wrapState(review, applied, revision);
}
