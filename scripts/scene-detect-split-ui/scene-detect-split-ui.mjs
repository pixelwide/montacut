/**
 * monta-cut scene detection / auto split review UI core (pure, DOM-free)
 *
 * - All times are in seconds on the source timeline [0, duration].
 * - Every function is pure: inputs are never mutated and new objects are returned.
 * - Works without DOM / framework so UI handlers and AI/API calls share the same API.
 *
 * Typical flow:
 *   const model = createCandidateModel(analysis.candidates, {
 *     duration: analysis.duration, fps: 30, minSceneLength: 1.5, threshold: 0.5,
 *   });
 *   let review = createReviewState(model);
 *   review = setDecision(review, id, 'accepted').state;
 *   review = moveCandidate(review, id, newTime).state;
 *   const plan = buildSplitPlan(review, { fps: 30 });
 *   const screen = getScreenState(review);
 */

const TIME_EPS = 1e-6;

export const DEFAULT_MIN_SCENE_LENGTH = 1.5;
export const DEFAULT_THRESHOLD = 0.5;
export const MAX_HISTORY = 100;

export const CONFIDENCE_THRESHOLDS = Object.freeze({
  high: 0.75,
  medium: 0.5,
});

export const CONFIDENCE_TIERS = Object.freeze({
  high: Object.freeze({ key: 'high', label: '높음', color: '#22c55e' }),
  medium: Object.freeze({ key: 'medium', label: '보통', color: '#f59e0b' }),
  low: Object.freeze({ key: 'low', label: '낮음', color: '#ef4444' }),
});

export const DECISIONS = Object.freeze({
  ACCEPTED: 'accepted',
  EXCLUDED: 'excluded',
});

export const REASONS = Object.freeze({
  INVALID_ENTRY: 'invalid_entry',
  INVALID_POSITION: 'invalid_position',
  OUT_OF_RANGE: 'out_of_range',
  INVALID_FRAME_INDEX: 'invalid_frame_index',
  INVALID_CONFIDENCE: 'invalid_confidence',
  INVALID_ID: 'invalid_id',
  DUPLICATE_ID: 'duplicate_id',
  CANDIDATE_NOT_FOUND: 'candidate_not_found',
  INVALID_DECISION: 'invalid_decision',
  INVALID_IDS: 'invalid_ids',
  BOUNDARY_POSITION: 'boundary_position',
  MIN_GAP_VIOLATION: 'min_gap_violation',
  INVALID_DELTA: 'invalid_delta',
  NOTHING_TO_UNDO: 'nothing_to_undo',
  // split plan issues
  CUT_AT_BOUNDARY: 'cut_at_boundary',
  CUT_OUT_OF_RANGE: 'cut_out_of_range',
  DUPLICATE_CUT: 'duplicate_cut',
  MIN_SCENE_VIOLATION: 'min_scene_violation',
  INVALID_CLIP: 'invalid_clip',
  NEGATIVE_DURATION: 'negative_duration',
  CLIP_DURATION_MISMATCH: 'clip_duration_mismatch',
  SOURCE_TIME_MISMATCH: 'source_time_mismatch',
  NON_CONTIGUOUS: 'non_contiguous',
  DURATION_MISMATCH: 'duration_mismatch',
  BOUNDS_MISMATCH: 'bounds_mismatch',
});

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidId(value) {
  return (
    (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function compareIds(a, b) {
  const as = String(a);
  const bs = String(b);
  if (as < bs) return -1;
  if (as > bs) return 1;
  return 0;
}

function roundTime(value) {
  return Math.round(value * 1e6) / 1e6;
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function assertDuration(duration) {
  if (!isFiniteNumber(duration)) {
    throw new TypeError('duration must be a finite number (seconds)');
  }
  if (duration < 0) {
    throw new RangeError('duration must be >= 0');
  }
  return roundTime(duration);
}

function normalizeThresholdValue(threshold) {
  if (!isFiniteNumber(threshold)) {
    throw new TypeError('threshold must be a finite number');
  }
  if (threshold < 0 || threshold > 1) {
    throw new RangeError('threshold must be between 0 and 1');
  }
  return threshold;
}

function normalizeMinSceneLengthValue(value) {
  if (!isFiniteNumber(value)) {
    throw new TypeError('minSceneLength must be a finite number');
  }
  if (value <= 0) {
    throw new RangeError('minSceneLength must be > 0');
  }
  return value;
}

function normalizeFpsValue(fps) {
  if (fps === undefined || fps === null) return null;
  if (!isFiniteNumber(fps)) {
    throw new TypeError('fps must be a finite number');
  }
  if (fps <= 0) {
    throw new RangeError('fps must be > 0');
  }
  return fps;
}

function resolveDuration(rawInput, duration) {
  if (duration !== undefined) return duration;
  if (
    rawInput &&
    !Array.isArray(rawInput) &&
    typeof rawInput === 'object' &&
    isFiniteNumber(rawInput.duration)
  ) {
    return rawInput.duration;
  }
  return duration;
}

function freezeCandidate(candidate) {
  const reasons = Array.isArray(candidate.reasons)
    ? Object.freeze([...candidate.reasons])
    : Object.freeze([]);
  const reasonCodes = Array.isArray(candidate.reasonCodes)
    ? Object.freeze([...candidate.reasonCodes])
    : Object.freeze([]);
  return Object.freeze({ ...candidate, reasons, reasonCodes });
}

function sortByTimeThenId(a, b) {
  if (a.time !== b.time) return a.time - b.time;
  return compareIds(a.id, b.id);
}

function sortCandidates(candidates) {
  return [...candidates].sort(sortByTimeThenId);
}

// ---------------------------------------------------------------------------
// 1. detection candidate model
// ---------------------------------------------------------------------------

/**
 * Validate / normalize raw candidates (planner candidates or UI input).
 *
 * Accepted raw fields:
 *   { id?, time | t | position | frameIndex(+fps), confidence, kind?, source?,
 *     manual?, score?, status?, reasons?, reasonCodes? }
 *
 * Invalid entries are returned in `rejected` with a reason code.
 * Same-position candidates are deduplicated (higher confidence wins).
 */
export function normalizeCandidates(rawInput, options = {}) {
  let rawCandidates = rawInput;
  let duration = options.duration;
  if (
    rawInput &&
    !Array.isArray(rawInput) &&
    typeof rawInput === 'object' &&
    Array.isArray(rawInput.candidates)
  ) {
    rawCandidates = rawInput.candidates;
    if (duration === undefined && isFiniteNumber(rawInput.duration)) {
      duration = rawInput.duration;
    }
  }
  if (!Array.isArray(rawCandidates)) {
    throw new TypeError('candidates must be an array or an object with candidates[]');
  }
  duration = assertDuration(duration);
  const fps = normalizeFpsValue(options.fps);
  const idPrefix = typeof options.idPrefix === 'string' && options.idPrefix.length > 0
    ? options.idPrefix
    : 'cand';

  const rejected = [];
  const parsed = [];
  const usedIds = new Set();

  for (let index = 0; index < rawCandidates.length; index += 1) {
    const raw = rawCandidates[index];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      rejected.push(Object.freeze({ index, reason: REASONS.INVALID_ENTRY }));
      continue;
    }

    let frameIndex = null;
    if (raw.frameIndex !== undefined && raw.frameIndex !== null) {
      if (!Number.isInteger(raw.frameIndex) || raw.frameIndex < 0) {
        rejected.push(Object.freeze({ index, reason: REASONS.INVALID_FRAME_INDEX }));
        continue;
      }
      frameIndex = raw.frameIndex;
    }

    let time = null;
    for (const key of ['time', 't', 'position']) {
      if (isFiniteNumber(raw[key])) {
        time = raw[key];
        break;
      }
    }
    if (time === null && frameIndex !== null && fps !== null) {
      time = frameIndex / fps;
    }
    if (time === null) {
      rejected.push(Object.freeze({ index, reason: REASONS.INVALID_POSITION }));
      continue;
    }
    if (!isFiniteNumber(time) || time < 0 || time > duration + TIME_EPS) {
      rejected.push(Object.freeze({ index, reason: REASONS.OUT_OF_RANGE }));
      continue;
    }
    time = roundTime(Math.min(time, duration));

    if (frameIndex === null && fps !== null) {
      frameIndex = Math.round(time * fps);
    }

    if (!isFiniteNumber(raw.confidence) || raw.confidence < 0 || raw.confidence > 1) {
      rejected.push(Object.freeze({ index, reason: REASONS.INVALID_CONFIDENCE }));
      continue;
    }

    let id;
    if (raw.id !== undefined && raw.id !== null) {
      if (!isValidId(raw.id)) {
        rejected.push(Object.freeze({ index, reason: REASONS.INVALID_ID }));
        continue;
      }
      id = raw.id;
    } else {
      id = `${idPrefix}-${index + 1}`;
    }
    if (usedIds.has(id)) {
      let suffix = 2;
      let candidateId = `${id}-${suffix}`;
      while (usedIds.has(candidateId)) {
        suffix += 1;
        candidateId = `${id}-${suffix}`;
      }
      id = candidateId;
    }
    usedIds.add(id);

    const manual = raw.manual === true || raw.source === 'manual';
    parsed.push({
      id,
      time,
      frameIndex,
      confidence: raw.confidence,
      kind: typeof raw.kind === 'string' ? raw.kind : manual ? 'manual' : 'unknown',
      source: typeof raw.source === 'string' ? raw.source : manual ? 'manual' : 'detected',
      manual,
      score: isFiniteNumber(raw.score) ? raw.score : null,
      sourceStatus: typeof raw.status === 'string' ? raw.status : null,
      reasons: Array.isArray(raw.reasons) ? [...raw.reasons] : [],
      reasonCodes: Array.isArray(raw.reasonCodes) ? [...raw.reasonCodes] : [],
      _order: index,
    });
  }

  parsed.sort((a, b) => {
    if (a.time !== b.time) return a.time - b.time;
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return a._order - b._order;
  });

  const candidates = [];
  const duplicates = [];
  for (const entry of parsed) {
    const kept = candidates[candidates.length - 1];
    if (kept && Math.abs(entry.time - kept.time) <= TIME_EPS) {
      duplicates.push(Object.freeze({
        id: entry.id,
        time: entry.time,
        confidence: entry.confidence,
        keptId: kept.id,
        reason: 'duplicate_position',
      }));
      continue;
    }
    const { _order, ...rest } = entry;
    candidates.push(rest);
  }

  return Object.freeze({
    candidates: Object.freeze(candidates.map(freezeCandidate)),
    rejected: Object.freeze(rejected),
    duplicates: Object.freeze(duplicates),
  });
}

/**
 * Merge or remove candidates that would create a scene shorter than minSceneLength.
 *
 * - Interior short scene: lower-confidence candidate is merged into the higher one.
 *   Confidence tie keeps the earlier candidate (removes the later one).
 * - Short scene at clip start/end: the adjacent candidate is removed (mergedInto: null).
 * - Repeats shortest-first until every segment (including edges) is >= minSceneLength.
 */
export function applyMinSceneLength(candidates, options = {}) {
  const duration = assertDuration(options.duration);
  const minSceneLength = options.minSceneLength === undefined
    ? DEFAULT_MIN_SCENE_LENGTH
    : normalizeMinSceneLengthValue(options.minSceneLength);
  if (!Array.isArray(candidates)) {
    throw new TypeError('candidates must be an array');
  }

  let active = sortCandidates(
    candidates.filter((c) => c && typeof c === 'object' && isFiniteNumber(c.time)),
  );
  const merged = [];

  while (active.length > 0) {
    const boundaries = [0, ...active.map((c) => c.time), duration];
    let best = null;
    for (let i = 0; i < boundaries.length - 1; i += 1) {
      const length = boundaries[i + 1] - boundaries[i];
      if (length < minSceneLength - TIME_EPS) {
        if (best === null || length < best.length - TIME_EPS) {
          best = { index: i, length };
        }
      }
    }
    if (best === null) break;

    const i = best.index;
    const left = i > 0 ? active[i - 1] : null;
    const right = i < active.length ? active[i] : null;
    let victim;
    let survivor = null;
    if (left && right) {
      if (right.confidence > left.confidence) {
        survivor = right;
        victim = left;
      } else {
        survivor = left;
        victim = right;
      }
    } else if (left) {
      victim = left;
    } else {
      victim = right;
    }

    active = active.filter((c) => c.id !== victim.id);
    merged.push({
      id: victim.id,
      time: victim.time,
      frameIndex: victim.frameIndex ?? null,
      confidence: victim.confidence,
      mergedInto: survivor ? survivor.id : null,
      reason: survivor ? 'short_scene_merged' : 'short_scene_removed',
    });
  }

  merged.sort((a, b) => {
    if (a.time !== b.time) return a.time - b.time;
    return compareIds(a.id, b.id);
  });

  return Object.freeze({
    candidates: Object.freeze(sortCandidates(active).map(freezeCandidate)),
    merged: Object.freeze(merged.map((m) => Object.freeze(m))),
  });
}

function computeModelCounts(candidates, merged, rejected) {
  let accepted = 0;
  let excluded = 0;
  let manual = 0;
  for (const c of candidates) {
    if (c.decision === DECISIONS.ACCEPTED) accepted += 1;
    else excluded += 1;
    if (c.manual) manual += 1;
  }
  return Object.freeze({
    total: candidates.length + merged.length,
    active: candidates.length,
    accepted,
    excluded,
    manual,
    merged: merged.length,
    rejected: rejected.length,
  });
}

function decideAuto(confidence, threshold) {
  return confidence >= threshold ? DECISIONS.ACCEPTED : DECISIONS.EXCLUDED;
}

function freezeModel(model) {
  return Object.freeze({
    ...model,
    candidates: Object.freeze(model.candidates.map(freezeCandidate)),
    sourceCandidates: Object.freeze(model.sourceCandidates.map(freezeCandidate)),
    merged: Object.freeze(model.merged.map((m) => Object.freeze(m))),
    rejected: Object.freeze([...model.rejected]),
    duplicates: Object.freeze([...model.duplicates]),
  });
}

/**
 * Build the detection candidate model: normalize -> min scene length -> threshold decisions.
 */
export function createCandidateModel(rawInput, options = {}) {
  const duration = assertDuration(resolveDuration(rawInput, options.duration));
  const fps = normalizeFpsValue(options.fps);
  const minSceneLength = options.minSceneLength === undefined
    ? DEFAULT_MIN_SCENE_LENGTH
    : normalizeMinSceneLengthValue(options.minSceneLength);
  const threshold = options.threshold === undefined
    ? DEFAULT_THRESHOLD
    : normalizeThresholdValue(options.threshold);

  const normalized = normalizeCandidates(rawInput, {
    duration,
    fps,
    idPrefix: options.idPrefix,
  });
  const { candidates: activeBase, merged } = applyMinSceneLength(normalized.candidates, {
    duration,
    minSceneLength,
  });

  const candidates = activeBase.map((c) => ({
    ...c,
    decision: decideAuto(c.confidence, threshold),
    decisionSource: 'auto',
  }));

  return freezeModel({
    duration,
    fps,
    minSceneLength,
    threshold,
    candidates,
    sourceCandidates: normalized.candidates,
    merged,
    rejected: normalized.rejected,
    duplicates: normalized.duplicates,
    counts: computeModelCounts(candidates, merged, normalized.rejected),
  });
}

/**
 * Recompute the model with a new threshold and/or minSceneLength.
 * Manual decisions already present on the model are preserved by default.
 */
export function recomputeModel(model, options = {}) {
  if (!model || typeof model !== 'object' || !Array.isArray(model.sourceCandidates)) {
    throw new TypeError('model must be created by createCandidateModel');
  }
  const threshold = options.threshold === undefined
    ? model.threshold
    : normalizeThresholdValue(options.threshold);
  const minSceneLength = options.minSceneLength === undefined
    ? model.minSceneLength
    : normalizeMinSceneLengthValue(options.minSceneLength);
  const preserveManual = options.preserveManual !== false;

  const manualById = new Map();
  if (preserveManual) {
    for (const c of model.candidates) {
      if (c.decisionSource === 'manual') manualById.set(c.id, c.decision);
    }
  }

  const { candidates: activeBase, merged } = applyMinSceneLength(model.sourceCandidates, {
    duration: model.duration,
    minSceneLength,
  });

  const candidates = activeBase.map((c) => {
    const manualDecision = manualById.get(c.id);
    const decision = manualDecision ?? decideAuto(c.confidence, threshold);
    return {
      ...c,
      decision,
      decisionSource: manualDecision ? 'manual' : 'auto',
    };
  });

  return freezeModel({
    duration: model.duration,
    fps: model.fps,
    minSceneLength,
    threshold,
    candidates,
    sourceCandidates: model.sourceCandidates,
    merged,
    rejected: model.rejected,
    duplicates: model.duplicates,
    counts: computeModelCounts(candidates, merged, model.rejected),
  });
}

/** Threshold slider change on a candidate model. */
export function setModelThreshold(model, threshold, options = {}) {
  normalizeThresholdValue(threshold);
  return recomputeModel(model, { ...options, threshold });
}

// ---------------------------------------------------------------------------
// 2. review state
// ---------------------------------------------------------------------------

function freezeHistory(history) {
  return Object.freeze([...history]);
}

function freezeReviewState(state, historyOverride) {
  const history = historyOverride === undefined ? state.history : historyOverride;
  return Object.freeze({
    duration: state.duration,
    fps: state.fps ?? null,
    minSceneLength: state.minSceneLength,
    threshold: state.threshold,
    candidates: Object.freeze(state.candidates.map(freezeCandidate)),
    merged: Object.freeze((state.merged || []).map((m) => Object.freeze(m))),
    rejected: Object.freeze([...(state.rejected || [])]),
    selectedId: state.selectedId ?? null,
    history: freezeHistory(history || []),
  });
}

function isModelLike(input) {
  return (
    input !== null &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    Array.isArray(input.sourceCandidates) &&
    Array.isArray(input.candidates) &&
    isFiniteNumber(input.duration) &&
    isFiniteNumber(input.threshold)
  );
}

/** Snapshot of the review state without undo history (for explicit undo/redo stacks). */
export function snapshotState(state) {
  if (!state || typeof state !== 'object') {
    throw new TypeError('state must be a review state object');
  }
  return Object.freeze({
    duration: state.duration,
    fps: state.fps ?? null,
    minSceneLength: state.minSceneLength,
    threshold: state.threshold,
    candidates: Object.freeze([...(state.candidates || [])]),
    merged: Object.freeze([...(state.merged || [])]),
    rejected: Object.freeze([...(state.rejected || [])]),
    selectedId: state.selectedId ?? null,
  });
}

/** Rebuild a review state from a snapshot (history is empty unless provided). */
export function restoreSnapshot(snapshot, options = {}) {
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.candidates)) {
    throw new TypeError('snapshot must be created by snapshotState');
  }
  assertDuration(snapshot.duration);
  return freezeReviewState(
    {
      duration: snapshot.duration,
      fps: snapshot.fps ?? null,
      minSceneLength: snapshot.minSceneLength ?? DEFAULT_MIN_SCENE_LENGTH,
      threshold: snapshot.threshold ?? DEFAULT_THRESHOLD,
      candidates: snapshot.candidates,
      merged: snapshot.merged || [],
      rejected: snapshot.rejected || [],
      selectedId: snapshot.selectedId ?? null,
    },
    options.history || [],
  );
}

/**
 * Create a review state from a candidate model, a raw candidate array,
 * or a planner result ({ duration, candidates }).
 */
export function createReviewState(input, options = {}) {
  const model = isModelLike(input)
    ? input
    : createCandidateModel(input, options);

  const selectedId = isValidId(options.selectedId) &&
    model.candidates.some((c) => c.id === options.selectedId)
    ? options.selectedId
    : null;

  return freezeReviewState(
    {
      duration: model.duration,
      fps: model.fps ?? null,
      minSceneLength: model.minSceneLength,
      threshold: model.threshold,
      candidates: model.candidates,
      merged: model.merged || [],
      rejected: model.rejected || [],
      selectedId,
    },
    [],
  );
}

function pushHistory(state) {
  const previous = snapshotState(state);
  const next = [...state.history, previous];
  const trimmed = next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
  return { previous, history: trimmed };
}

function findCandidate(state, id) {
  return state.candidates.find((c) => c.id === id) || null;
}

function reject(state, reason, details) {
  const result = { state, ok: false, changed: false, reason };
  if (details !== undefined) result.details = details;
  return result;
}

function success(state, extra = {}) {
  return { state, ok: true, changed: false, reason: null, ...extra };
}

/**
 * Set a candidate decision manually ('accepted' | 'excluded').
 */
export function setDecision(state, id, decision, options = {}) {
  if (decision !== DECISIONS.ACCEPTED && decision !== DECISIONS.EXCLUDED) {
    return reject(state, REASONS.INVALID_DECISION, { decision });
  }
  const index = state.candidates.findIndex((c) => c.id === id);
  if (index === -1) {
    return reject(state, REASONS.CANDIDATE_NOT_FOUND, { id });
  }
  const source = options.source === 'auto' ? 'auto' : 'manual';
  const current = state.candidates[index];
  if (current.decision === decision && current.decisionSource === source) {
    return success(state, { changed: false, changedIds: [] });
  }
  const updated = { ...current, decision, decisionSource: source };
  const candidates = state.candidates.map((c, i) => (i === index ? updated : c));
  const { previous, history } = pushHistory(state);
  const next = freezeReviewState({ ...state, candidates }, history);
  return success(next, {
    changed: true,
    changedIds: [id],
    previous,
    candidate: findCandidate(next, id),
  });
}

export function acceptCandidate(state, id, options = {}) {
  return setDecision(state, id, DECISIONS.ACCEPTED, options);
}

export function excludeCandidate(state, id, options = {}) {
  return setDecision(state, id, DECISIONS.EXCLUDED, options);
}

export function toggleDecision(state, id) {
  const current = findCandidate(state, id);
  if (!current) return reject(state, REASONS.CANDIDATE_NOT_FOUND, { id });
  const nextDecision = current.decision === DECISIONS.ACCEPTED
    ? DECISIONS.EXCLUDED
    : DECISIONS.ACCEPTED;
  return setDecision(state, id, nextDecision);
}

/**
 * Check minimum gap against adjacent active candidates and clip edges.
 * Returns null or { reason, details } with the smallest violating gap.
 */
export function validateGap(state, time, options = {}) {
  const excludeId = options.excludeId ?? null;
  const acceptedOnly = options.acceptedOnly === true;
  const minSceneLength = state.minSceneLength;
  const duration = state.duration;
  const violations = [];

  const others = state.candidates
    .filter((c) => c.id !== excludeId && (!acceptedOnly || c.decision === DECISIONS.ACCEPTED))
    .slice()
    .sort(sortByTimeThenId);

  let before = null;
  let after = null;
  for (const c of others) {
    if (c.time <= time) {
      if (!before || c.time > before.time) before = c;
    } else if (!after || c.time < after.time) {
      after = c;
    }
  }

  if (before) {
    const gap = time - before.time;
    if (gap < minSceneLength - TIME_EPS) {
      violations.push({
        gap,
        details: {
          neighborId: before.id,
          neighborTime: before.time,
          side: 'before',
          gap: roundTime(gap),
          minSceneLength,
        },
      });
    }
  }
  if (after) {
    const gap = after.time - time;
    if (gap < minSceneLength - TIME_EPS) {
      violations.push({
        gap,
        details: {
          neighborId: after.id,
          neighborTime: after.time,
          side: 'after',
          gap: roundTime(gap),
          minSceneLength,
        },
      });
    }
  }
  if (time < minSceneLength - TIME_EPS) {
    violations.push({
      gap: time,
      details: {
        neighborId: null,
        edge: 'start',
        neighborTime: 0,
        side: 'before',
        gap: roundTime(time),
        minSceneLength,
      },
    });
  }
  if (duration - time < minSceneLength - TIME_EPS) {
    violations.push({
      gap: duration - time,
      details: {
        neighborId: null,
        edge: 'end',
        neighborTime: duration,
        side: 'after',
        gap: roundTime(duration - time),
        minSceneLength,
      },
    });
  }

  if (violations.length === 0) return null;
  violations.sort((a, b) => a.gap - b.gap);
  return { reason: REASONS.MIN_GAP_VIOLATION, details: violations[0].details };
}

function generateManualId(state) {
  const used = new Set([
    ...state.candidates.map((c) => String(c.id)),
    ...state.merged.map((m) => String(m.id)),
  ]);
  let n = 1;
  while (used.has(`manual-${n}`)) n += 1;
  return `manual-${n}`;
}

/**
 * Add a manual cut candidate. Rejects boundary positions, invalid values,
 * duplicate ids and minimum-gap violations with a reason code.
 */
export function addManualCandidate(state, input, options = {}) {
  const source = isFiniteNumber(input)
    ? { time: input }
    : input && typeof input === 'object'
      ? input
      : {};
  const rawTime = source.time ?? source.t ?? source.position;
  if (!isFiniteNumber(rawTime)) {
    return reject(state, REASONS.INVALID_POSITION, { time: rawTime });
  }
  const time = roundTime(rawTime);
  if (time < 0 || time > state.duration) {
    return reject(state, REASONS.INVALID_POSITION, { time, duration: state.duration });
  }
  if (time <= 0 || time >= state.duration) {
    return reject(state, REASONS.BOUNDARY_POSITION, { time, duration: state.duration });
  }

  const confidence = source.confidence === undefined ? 1 : source.confidence;
  if (!isFiniteNumber(confidence) || confidence < 0 || confidence > 1) {
    return reject(state, REASONS.INVALID_CONFIDENCE, { confidence });
  }

  const rawId = source.id !== undefined ? source.id : options.id;
  let id;
  if (rawId !== undefined && rawId !== null) {
    if (!isValidId(rawId)) {
      return reject(state, REASONS.INVALID_ID, { id: rawId });
    }
    const exists = state.candidates.some((c) => c.id === rawId) ||
      state.merged.some((m) => m.id === rawId);
    if (exists) {
      return reject(state, REASONS.DUPLICATE_ID, { id: rawId });
    }
    id = rawId;
  } else {
    id = generateManualId(state);
  }

  const requestedDecision = source.decision ?? options.decision;
  if (
    requestedDecision !== undefined &&
    requestedDecision !== DECISIONS.ACCEPTED &&
    requestedDecision !== DECISIONS.EXCLUDED
  ) {
    return reject(state, REASONS.INVALID_DECISION, { decision: requestedDecision });
  }
  const decision = requestedDecision ?? DECISIONS.ACCEPTED;

  const violation = validateGap(state, time, options);
  if (violation) {
    return reject(state, violation.reason, violation.details);
  }

  const candidate = freezeCandidate({
    id,
    time,
    frameIndex: state.fps ? Math.round(time * state.fps) : null,
    confidence,
    kind: typeof source.kind === 'string' ? source.kind : 'manual',
    source: 'manual',
    manual: true,
    score: null,
    sourceStatus: null,
    reasons: [],
    reasonCodes: [],
    decision,
    decisionSource: 'manual',
  });

  const candidates = sortCandidates([...state.candidates, candidate]);
  const { previous, history } = pushHistory(state);
  const selectedId = options.select === false ? state.selectedId : id;
  const next = freezeReviewState({ ...state, candidates, selectedId }, history);
  return success(next, {
    changed: true,
    changedIds: [id],
    previous,
    candidate: findCandidate(next, id),
  });
}

/**
 * Fine-tune a candidate position. Rejects with a reason when the new position
 * violates the minimum gap to adjacent candidates or clip edges.
 */
export function moveCandidate(state, id, newTime, options = {}) {
  const current = findCandidate(state, id);
  if (!current) return reject(state, REASONS.CANDIDATE_NOT_FOUND, { id });
  if (!isFiniteNumber(newTime)) {
    return reject(state, REASONS.INVALID_POSITION, { time: newTime });
  }
  const time = roundTime(newTime);
  if (time < 0 || time > state.duration) {
    return reject(state, REASONS.INVALID_POSITION, { time, duration: state.duration });
  }
  if (time <= 0 || time >= state.duration) {
    return reject(state, REASONS.BOUNDARY_POSITION, { time, duration: state.duration });
  }
  if (time === current.time) {
    return success(state, { changed: false, changedIds: [], candidate: current });
  }

  const violation = validateGap(state, time, { ...options, excludeId: id });
  if (violation) {
    return reject(state, violation.reason, violation.details);
  }

  const updated = freezeCandidate({
    ...current,
    time,
    frameIndex: state.fps ? Math.round(time * state.fps) : current.frameIndex ?? null,
  });
  const candidates = sortCandidates(
    state.candidates.map((c) => (c.id === id ? updated : c)),
  );
  const { previous, history } = pushHistory(state);
  const next = freezeReviewState({ ...state, candidates }, history);
  return success(next, {
    changed: true,
    changedIds: [id],
    previous,
    candidate: findCandidate(next, id),
  });
}

/** Relative nudge (e.g. arrow key / frame step) around moveCandidate. */
export function nudgeCandidate(state, id, delta, options = {}) {
  const current = findCandidate(state, id);
  if (!current) return reject(state, REASONS.CANDIDATE_NOT_FOUND, { id });
  if (!isFiniteNumber(delta)) {
    return reject(state, REASONS.INVALID_DELTA, { delta });
  }
  return moveCandidate(state, id, current.time + delta, options);
}

/** Highlight/select a candidate marker (null clears selection). No history entry. */
export function selectCandidate(state, id) {
  if (id === null || id === undefined) {
    if (state.selectedId === null) {
      return success(state, { changed: false, selectedId: null });
    }
    const next = freezeReviewState({ ...state, selectedId: null }, state.history);
    return success(next, { changed: true, selectedId: null });
  }
  const current = findCandidate(state, id);
  if (!current) return reject(state, REASONS.CANDIDATE_NOT_FOUND, { id });
  if (state.selectedId === id) {
    return success(state, { changed: false, selectedId: id });
  }
  const next = freezeReviewState({ ...state, selectedId: id }, state.history);
  return success(next, { changed: true, selectedId: id });
}

/**
 * Bulk accept/exclude. Targets all active candidates unless options.ids is given.
 * Pushes one snapshot so the whole bulk action can be undone in one step.
 */
export function bulkSetDecision(state, decision, options = {}) {
  if (decision !== DECISIONS.ACCEPTED && decision !== DECISIONS.EXCLUDED) {
    return reject(state, REASONS.INVALID_DECISION, { decision });
  }
  let targetIds = null;
  if (options.ids !== undefined && options.ids !== null) {
    if (!Array.isArray(options.ids)) {
      return reject(state, REASONS.INVALID_IDS);
    }
    targetIds = new Set(options.ids);
  }

  const changedIds = [];
  const candidates = state.candidates.map((c) => {
    if (targetIds && !targetIds.has(c.id)) return c;
    if (c.decision === decision && c.decisionSource === 'manual') return c;
    changedIds.push(c.id);
    return freezeCandidate({ ...c, decision, decisionSource: 'manual' });
  });

  if (changedIds.length === 0) {
    return success(state, { changed: false, changedIds: [] });
  }
  const { previous, history } = pushHistory(state);
  const next = freezeReviewState({ ...state, candidates }, history);
  return success(next, {
    changed: true,
    changedIds,
    previous,
  });
}

export function acceptAll(state, options = {}) {
  return bulkSetDecision(state, DECISIONS.ACCEPTED, options);
}

export function excludeAll(state, options = {}) {
  return bulkSetDecision(state, DECISIONS.EXCLUDED, options);
}

/**
 * Threshold slider change on the review state.
 * Auto decisions are recomputed; manual decisions are preserved by default.
 */
export function setReviewThreshold(state, threshold, options = {}) {
  const nextThreshold = normalizeThresholdValue(threshold);
  const preserveManual = options.preserveManual !== false;
  const changedIds = [];
  let changed = nextThreshold !== state.threshold;

  const candidates = state.candidates.map((c) => {
    if (preserveManual && c.decisionSource === 'manual') return c;
    const decision = decideAuto(c.confidence, nextThreshold);
    if (c.decision !== decision || c.decisionSource !== 'auto') {
      changed = true;
      changedIds.push(c.id);
      return freezeCandidate({ ...c, decision, decisionSource: 'auto' });
    }
    return c;
  });

  if (!changed) {
    return success(state, { changed: false, changedIds: [] });
  }
  const { previous, history } = pushHistory(state);
  const next = freezeReviewState({ ...state, threshold: nextThreshold, candidates }, history);
  return success(next, {
    changed: true,
    changedIds,
    previous,
  });
}

/** Undo the last recorded review command (bulk actions, moves, threshold changes, etc.). */
export function undo(state) {
  if (!state.history || state.history.length === 0) {
    return reject(state, REASONS.NOTHING_TO_UNDO);
  }
  const history = state.history.slice(0, -1);
  const snapshot = state.history[state.history.length - 1];
  const restored = freezeReviewState(
    {
      ...snapshot,
      history: [],
    },
    history,
  );
  return {
    state: restored,
    ok: true,
    changed: true,
    reason: null,
    restored: snapshot,
  };
}

// ---------------------------------------------------------------------------
// 3. split operation
// ---------------------------------------------------------------------------

function pad2(value) {
  return String(value).padStart(2, '0');
}

/**
 * Format seconds as timecode.
 * - fps provided: HH:MM:SS:FF
 * - otherwise: HH:MM:SS.mmm
 */
export function formatTimecode(seconds, fps = null) {
  if (!isFiniteNumber(seconds)) {
    throw new TypeError('seconds must be a finite number');
  }
  const safe = Math.max(0, seconds);
  if (fps !== null && fps !== undefined) {
    const fpsValue = normalizeFpsValue(fps);
    const framesPerSecond = Math.max(1, Math.round(fpsValue));
    const totalFrames = Math.round(safe * fpsValue);
    const frames = totalFrames % framesPerSecond;
    const totalSeconds = Math.floor(totalFrames / framesPerSecond);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    return `${pad2(hours)}:${pad2(minutes)}:${pad2(secs)}:${pad2(frames)}`;
  }
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(secs)}.${String(ms).padStart(3, '0')}`;
}

/**
 * Verify split invariants: each clip length matches its range and the sum of
 * clip durations equals the source duration (no gap/overlap).
 */
export function validateSplitPlan(plan, options = {}) {
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.clips)) {
    throw new TypeError('plan must be an object with clips[]');
  }
  const sourceDuration = options.duration ?? plan.sourceDuration ?? plan.duration;
  if (!isFiniteNumber(sourceDuration) || sourceDuration < 0) {
    throw new TypeError('source duration must be a finite number >= 0');
  }

  const issues = [];
  let totalDuration = 0;
  let previousEnd = null;

  for (let i = 0; i < plan.clips.length; i += 1) {
    const clip = plan.clips[i];
    if (!clip || typeof clip !== 'object') {
      issues.push({ code: REASONS.INVALID_CLIP, index: i });
      continue;
    }
    const { start, end, duration } = clip;
    if (!isFiniteNumber(start) || !isFiniteNumber(end) || !isFiniteNumber(duration)) {
      issues.push({ code: REASONS.INVALID_CLIP, index: i });
      continue;
    }
    if (end < start - TIME_EPS) {
      issues.push({ code: REASONS.NEGATIVE_DURATION, index: i, start, end });
      continue;
    }
    if (Math.abs(duration - (end - start)) > TIME_EPS) {
      issues.push({
        code: REASONS.CLIP_DURATION_MISMATCH,
        index: i,
        expected: roundTime(end - start),
        actual: duration,
      });
    }
    if (sourceDuration > 0 && duration <= 0) {
      issues.push({ code: REASONS.NEGATIVE_DURATION, index: i, duration });
    }
    if (isFiniteNumber(clip.sourceStart) && isFiniteNumber(clip.sourceEnd)) {
      if (Math.abs((clip.sourceEnd - clip.sourceStart) - (end - start)) > TIME_EPS) {
        issues.push({
          code: REASONS.SOURCE_TIME_MISMATCH,
          index: i,
          sourceStart: clip.sourceStart,
          sourceEnd: clip.sourceEnd,
          duration,
        });
      }
    }
    if (i === 0) {
      if (Math.abs(start) > TIME_EPS) {
        issues.push({ code: REASONS.BOUNDS_MISMATCH, index: i, expectedStart: 0, actualStart: start });
      }
    } else if (previousEnd !== null && Math.abs(start - previousEnd) > TIME_EPS) {
      issues.push({
        code: REASONS.NON_CONTIGUOUS,
        index: i,
        previousEnd,
        start,
      });
    }
    previousEnd = end;
    totalDuration += duration;
  }

  if (plan.clips.length === 0) {
    if (sourceDuration > 0) {
      issues.push({ code: REASONS.DURATION_MISMATCH, expected: sourceDuration, actual: 0 });
    }
  } else if (previousEnd !== null && Math.abs(previousEnd - sourceDuration) > TIME_EPS) {
    issues.push({
      code: REASONS.BOUNDS_MISMATCH,
      index: plan.clips.length - 1,
      expectedEnd: sourceDuration,
      actualEnd: previousEnd,
    });
  }

  if (Math.abs(totalDuration - sourceDuration) > TIME_EPS) {
    issues.push({
      code: REASONS.DURATION_MISMATCH,
      expected: roundTime(sourceDuration),
      actual: roundTime(totalDuration),
      delta: roundTime(totalDuration - sourceDuration),
    });
  }

  return Object.freeze({
    valid: issues.length === 0,
    issues: Object.freeze(issues.map((issue) => Object.freeze(issue))),
    totalDuration: roundTime(totalDuration),
    sourceDuration: roundTime(sourceDuration),
    clipCount: plan.clips.length,
  });
}

/**
 * Build clip ranges from accepted cut points.
 * Original timecodes are preserved via sourceStart/sourceEnd (offset by sourceOffset).
 */
export function buildSplitPlan(input, options = {}) {
  let duration = options.duration;
  let rawCandidates;
  if (Array.isArray(input)) {
    rawCandidates = input;
  } else if (input && typeof input === 'object') {
    rawCandidates = Array.isArray(input.candidates) ? input.candidates : [];
    if (duration === undefined) duration = input.duration;
  } else {
    throw new TypeError('input must be a review state, model, or candidates array');
  }
  const sourceDuration = assertDuration(duration);
  const fps = normalizeFpsValue(options.fps ?? (input && input.fps) ?? null);
  const sourceOffset = options.sourceOffset === undefined ? 0 : options.sourceOffset;
  if (!isFiniteNumber(sourceOffset)) {
    throw new TypeError('sourceOffset must be a finite number');
  }
  const minSceneLength = options.minSceneLength === undefined || options.minSceneLength === null
    ? null
    : normalizeMinSceneLengthValue(options.minSceneLength);
  const sourceClipId = options.sourceClipId ?? null;

  const issues = [];
  const accepted = rawCandidates
    .filter((c) => {
      if (!c || typeof c !== 'object') return false;
      if (!isFiniteNumber(c.time)) return false;
      if (c.decision === undefined) return true;
      return c.decision === DECISIONS.ACCEPTED;
    })
    .slice()
    .sort(sortByTimeThenId);

  const cuts = [];
  for (const c of accepted) {
    const time = roundTime(c.time);
    if (time < 0 || time > sourceDuration) {
      issues.push({ code: REASONS.CUT_OUT_OF_RANGE, candidateId: c.id, time });
      continue;
    }
    if (time <= 0 || time >= sourceDuration) {
      issues.push({ code: REASONS.CUT_AT_BOUNDARY, candidateId: c.id, time });
      continue;
    }
    const last = cuts[cuts.length - 1];
    if (last && Math.abs(time - last.time) <= TIME_EPS) {
      issues.push({ code: REASONS.DUPLICATE_CUT, candidateId: c.id, time, keptId: last.candidateId });
      continue;
    }
    cuts.push({
      candidateId: c.id,
      time,
      sourceTime: roundTime(time + sourceOffset),
      frameIndex: c.frameIndex ?? null,
      confidence: c.confidence ?? null,
      manual: c.manual === true,
      sourceTimecode: formatTimecode(time + sourceOffset, fps),
    });
  }

  const boundaries = [0, ...cuts.map((c) => c.time), sourceDuration];
  const clips = [];
  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const start = roundTime(boundaries[i]);
    const end = roundTime(boundaries[i + 1]);
    const clipDuration = roundTime(end - start);
    const sourceStart = roundTime(start + sourceOffset);
    const sourceEnd = roundTime(end + sourceOffset);
    if (minSceneLength !== null && clipDuration < minSceneLength - TIME_EPS) {
      issues.push({
        code: REASONS.MIN_SCENE_VIOLATION,
        index: i,
        start,
        end,
        duration: clipDuration,
        minSceneLength,
      });
    }
    clips.push(Object.freeze({
      index: i,
      start,
      end,
      duration: clipDuration,
      sourceStart,
      sourceEnd,
      sourceDuration: clipDuration,
      sourceClipId,
      startCutId: i === 0 ? null : cuts[i - 1].candidateId,
      endCutId: i < cuts.length ? cuts[i].candidateId : null,
      startFrame: fps === null ? null : Math.round(start * fps),
      endFrame: fps === null ? null : Math.round(end * fps),
      startTimecode: formatTimecode(sourceStart, fps),
      endTimecode: formatTimecode(sourceEnd, fps),
    }));
  }

  const draft = {
    sourceDuration,
    sourceOffset,
    fps,
    clips,
  };
  const invariant = validateSplitPlan(draft, { duration: sourceDuration });
  const allIssues = [...issues, ...invariant.issues];

  return Object.freeze({
    duration: sourceDuration,
    sourceDuration,
    sourceOffset,
    fps,
    sourceClipId,
    cuts: Object.freeze(cuts.map((c) => Object.freeze(c))),
    clips: Object.freeze(clips),
    cutCount: cuts.length,
    clipCount: clips.length,
    totalDuration: invariant.totalDuration,
    invariant,
    issues: Object.freeze(allIssues.map((issue) => Object.freeze(issue))),
    valid: allIssues.length === 0 && invariant.valid,
  });
}

// ---------------------------------------------------------------------------
// 4. screen state
// ---------------------------------------------------------------------------

export function getConfidenceTier(confidence, thresholds = CONFIDENCE_THRESHOLDS) {
  const high = isFiniteNumber(thresholds?.high) ? thresholds.high : CONFIDENCE_THRESHOLDS.high;
  const medium = isFiniteNumber(thresholds?.medium) ? thresholds.medium : CONFIDENCE_THRESHOLDS.medium;
  if (!isFiniteNumber(confidence)) return 'low';
  if (confidence >= high) return 'high';
  if (confidence >= medium) return 'medium';
  return 'low';
}

/**
 * Produce view-ready timeline markers and panel state.
 * Markers are sorted by time with position ratio, confidence color tier and highlight.
 */
export function getScreenState(state, options = {}) {
  if (!state || typeof state !== 'object' || !Array.isArray(state.candidates)) {
    throw new TypeError('state must be a review state');
  }
  const duration = state.duration;
  const thresholds = options.thresholds ?? CONFIDENCE_THRESHOLDS;
  const selectedId = state.selectedId ?? null;

  const markers = state.candidates
    .slice()
    .sort(sortByTimeThenId)
    .map((c) => {
      const tier = getConfidenceTier(c.confidence, thresholds);
      const tierInfo = CONFIDENCE_TIERS[tier];
      return Object.freeze({
        id: c.id,
        time: c.time,
        position: c.time,
        positionRatio: duration > 0 ? clamp01(c.time / duration) : 0,
        frameIndex: c.frameIndex ?? null,
        confidence: c.confidence,
        tier,
        tierLabel: tierInfo.label,
        color: tierInfo.color,
        decision: c.decision,
        accepted: c.decision === DECISIONS.ACCEPTED,
        decisionSource: c.decisionSource,
        manual: c.manual === true,
        selected: c.id === selectedId,
        kind: c.kind,
        source: c.source,
      });
    });

  const selectedMarker = markers.find((m) => m.selected) || null;
  let acceptedCount = 0;
  let excludedCount = 0;
  let manualCount = 0;
  for (const marker of markers) {
    if (marker.accepted) acceptedCount += 1;
    else excludedCount += 1;
    if (marker.manual) manualCount += 1;
  }
  const acceptedCutTimes = markers.filter((m) => m.accepted).map((m) => m.time);
  const undoDepth = Array.isArray(state.history) ? state.history.length : 0;

  return Object.freeze({
    duration,
    threshold: state.threshold,
    minSceneLength: state.minSceneLength,
    markers: Object.freeze(markers),
    selectedId,
    selectedMarker,
    acceptedCutTimes: Object.freeze(acceptedCutTimes),
    splitPreview: Object.freeze({
      cutCount: acceptedCutTimes.length,
      clipCount: acceptedCutTimes.length + 1,
    }),
    counts: Object.freeze({
      total: markers.length,
      accepted: acceptedCount,
      excluded: excludedCount,
      manual: manualCount,
      merged: Array.isArray(state.merged) ? state.merged.length : 0,
      rejected: Array.isArray(state.rejected) ? state.rejected.length : 0,
      selected: selectedMarker ? 1 : 0,
    }),
    canUndo: undoDepth > 0,
    undoDepth,
  });
}
