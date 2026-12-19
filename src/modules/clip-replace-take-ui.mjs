/**
 * MontaCut clip replace / take replace UI state module (pure ESM, DOM-free)
 *
 * 타임라인 클립을 같은 위치에서 다른 소스/테이크로 교체할 때 필요한 상태 전이만 다룬다.
 * 실제 미디어 디코딩·렌더·프로젝트 파일 쓰기는 하지 않는다.
 *
 * 재사용:
 *  - 클립 기본 형식 검증: ./clip-duplicate-array-ui.mjs 의 validateClip
 *  - 프로젝트 잠금/읽기전용 판정·경로/파일명 정규화: ./media-relink-ui.mjs
 */

import { validateClip } from './clip-duplicate-array-ui.mjs';
import {
  getBlockedReason,
  normalizePath,
  basenameOf,
  REASONS as RELINK_REASONS,
} from './media-relink-ui.mjs';

export const CLIP_REPLACE_TAKE_VERSION = 1;
export const CLIP_REPLACE_TAKE_KIND = 'clip-replace-take';
export const CLIP_REPLACE_PLAN_KIND = 'clip-replace-take-plan';
export const CLIP_REPLACE_UNDO_KIND = 'clip-replace-take-undo';

export const CLIP_REPLACE_SELECTION_MODES = Object.freeze(['single', 'same-source']);
export const CLIP_REPLACE_SHORT_POLICIES = Object.freeze(['trim', 'freeze', 'reject']);
export const CLIP_REPLACE_LONG_POLICIES = Object.freeze(['trim', 'reject']);
export const CLIP_REPLACE_INHERIT_KEYS = Object.freeze(['effects', 'keyframes', 'subtitles']);
export const CLIP_REPLACE_LENGTH_STATUSES = Object.freeze(['exact', 'short', 'long', 'invalid']);

export const CLIP_REPLACE_BLOCK_REASONS = Object.freeze({
  NO_TARGETS: 'no-targets',
  TARGET_NOT_FOUND: 'target-not-found',
  TARGET_INVALID: 'target-invalid',
  TARGET_LOCKED: 'target-locked',
  NO_CANDIDATE: 'no-candidate',
  CANDIDATE_NOT_FOUND: 'candidate-not-found',
  CANDIDATE_INVALID: 'candidate-invalid',
  SOURCE_TOO_SHORT: 'source-too-short',
  SOURCE_TOO_LONG: 'source-too-long',
  PROJECT_LOCKED: 'project-locked',
  PROJECT_READ_ONLY: 'project-read-only',
  NO_APPLICABLE_TARGETS: 'no-applicable-targets',
  NOTHING_TO_UNDO: 'nothing-to-undo',
});

export const CLIP_REPLACE_DEFAULT_OPTIONS = Object.freeze({
  shortPolicy: 'freeze',
  longPolicy: 'trim',
  inherit: Object.freeze({ effects: true, keyframes: true, subtitles: true }),
});

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
  } else {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return Object.freeze(value);
}

function uniqueStrings(values) {
  const seen = new Set();
  const out = [];
  for (const value of values) {
    if (!isNonEmptyString(value) || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function firstNonEmptyString(...values) {
  for (const value of values) {
    if (isNonEmptyString(value)) return value;
  }
  return null;
}

function mapProjectBlockedReason(project) {
  const reason = getBlockedReason(project);
  if (reason === RELINK_REASONS.LOCKED_PROJECT) return CLIP_REPLACE_BLOCK_REASONS.PROJECT_LOCKED;
  if (reason === RELINK_REASONS.READ_ONLY) return CLIP_REPLACE_BLOCK_REASONS.PROJECT_READ_ONLY;
  return null;
}

function normalizeProject(input) {
  if (!isPlainObject(input)) return { locked: false, readOnly: false };
  return {
    locked: input.locked === true,
    readOnly: input.readOnly === true,
  };
}

// ---------------------------------------------------------------------------
// models
// ---------------------------------------------------------------------------

export function normalizeClipReplaceClip(input) {
  const base = validateClip(input);
  if (!base.ok) {
    throw new TypeError(
      `invalid clip: ${base.errors.map((e) => `${e.field} ${e.message}`).join('; ')}`,
    );
  }
  const sourceId = firstNonEmptyString(input.sourceId, input.assetId, input.asset_id);
  if (!sourceId) throw new TypeError('invalid clip: sourceId is required');

  const sourceIn = input.sourceIn ?? input.inPoint ?? 0;
  if (!isFiniteNumber(sourceIn) || sourceIn < 0) {
    throw new TypeError('invalid clip: sourceIn must be a finite number >= 0');
  }
  const sourceOut = input.sourceOut ?? input.outPoint ?? sourceIn + input.duration;
  if (!isFiniteNumber(sourceOut) || sourceOut <= sourceIn) {
    throw new TypeError('invalid clip: sourceOut must be a finite number > sourceIn');
  }

  return {
    ...input,
    id: input.id,
    trackId: input.trackId,
    start: input.start,
    duration: input.duration,
    sourceId,
    sourceIn,
    sourceOut,
    locked: input.locked === true,
    trackLocked: input.trackLocked === true,
    effects: input.effects ?? null,
    keyframes: Array.isArray(input.keyframes) ? [...input.keyframes] : [],
    subtitles: Array.isArray(input.subtitles) ? [...input.subtitles] : [],
    freezeFrames: isFiniteNumber(input.freezeFrames) && input.freezeFrames >= 0 ? input.freezeFrames : 0,
  };
}

export function normalizeTakeCandidate(input) {
  if (!isPlainObject(input)) throw new TypeError('candidate must be an object');
  if (!isNonEmptyString(input.id)) throw new TypeError('candidate.id is required');
  if (!isFiniteNumber(input.duration) || input.duration <= 0) {
    throw new TypeError('candidate.duration must be a finite number > 0');
  }
  const inPoint = input.inPoint ?? 0;
  if (!isFiniteNumber(inPoint) || inPoint < 0) {
    throw new TypeError('candidate.inPoint must be a finite number >= 0');
  }
  const outPoint = input.outPoint ?? input.duration;
  if (!isFiniteNumber(outPoint) || outPoint <= inPoint || outPoint > input.duration) {
    throw new TypeError('candidate.outPoint must be > inPoint and <= duration');
  }
  const sourceId = firstNonEmptyString(input.sourceId, input.assetId, input.asset_id, input.id);
  const path = typeof input.path === 'string' ? normalizePath(input.path) : null;
  const name = isNonEmptyString(input.name)
    ? input.name
    : path
      ? basenameOf(path)
      : input.id;

  return {
    ...input,
    id: input.id,
    sourceId,
    name,
    path,
    duration: input.duration,
    inPoint,
    outPoint,
  };
}

function normalizePolicies(input) {
  const raw = isPlainObject(input) ? input : {};
  const shortPolicy = raw.shortPolicy ?? CLIP_REPLACE_DEFAULT_OPTIONS.shortPolicy;
  const longPolicy = raw.longPolicy ?? CLIP_REPLACE_DEFAULT_OPTIONS.longPolicy;
  if (!CLIP_REPLACE_SHORT_POLICIES.includes(shortPolicy)) {
    throw new RangeError(`invalid shortPolicy: ${shortPolicy}`);
  }
  if (!CLIP_REPLACE_LONG_POLICIES.includes(longPolicy)) {
    throw new RangeError(`invalid longPolicy: ${longPolicy}`);
  }
  return { shortPolicy, longPolicy };
}

function normalizeInherit(input) {
  const raw = isPlainObject(input) ? input : {};
  const out = {};
  for (const key of CLIP_REPLACE_INHERIT_KEYS) {
    const value = raw[key] ?? CLIP_REPLACE_DEFAULT_OPTIONS.inherit[key];
    if (typeof value !== 'boolean') throw new TypeError(`inherit.${key} must be a boolean`);
    out[key] = value;
  }
  return out;
}

function normalizeUndo(input) {
  if (input === undefined || input === null) return null;
  if (!isPlainObject(input) || !Array.isArray(input.entries)) {
    throw new TypeError('undo snapshot must have entries');
  }
  const entries = input.entries.map((entry, index) => {
    if (!isPlainObject(entry) || !isNonEmptyString(entry.id)) {
      throw new TypeError(`undo.entries[${index}].id is required`);
    }
    return {
      id: entry.id,
      clip: normalizeClipReplaceClip(entry.clip),
    };
  });
  return {
    version: CLIP_REPLACE_TAKE_VERSION,
    kind: CLIP_REPLACE_UNDO_KIND,
    entries,
    candidateId: entryStringOrNull(input.candidateId),
  };
}

function entryStringOrNull(value) {
  return isNonEmptyString(value) ? value : null;
}

export function normalizeClipReplaceState(raw) {
  if (!isPlainObject(raw)) throw new TypeError('state must be an object');
  if (raw.version !== CLIP_REPLACE_TAKE_VERSION) {
    throw new RangeError(`unsupported state version: ${raw.version}`);
  }
  if (raw.kind !== CLIP_REPLACE_TAKE_KIND) {
    throw new TypeError(`unsupported state kind: ${raw.kind}`);
  }
  const clips = Array.isArray(raw.clips) ? raw.clips.map(normalizeClipReplaceClip) : [];
  const candidates = Array.isArray(raw.candidates)
    ? raw.candidates.map(normalizeTakeCandidate)
    : [];
  const clipIds = new Set(clips.map((c) => c.id));
  const selectedTargetIds = uniqueStrings(
    Array.isArray(raw.selectedTargetIds) ? raw.selectedTargetIds : [],
  ).filter((id) => clipIds.has(id));
  const selectedCandidateId = candidates.some((c) => c.id === raw.selectedCandidateId)
    ? raw.selectedCandidateId
    : null;
  const selectionMode = CLIP_REPLACE_SELECTION_MODES.includes(raw.selectionMode)
    ? raw.selectionMode
    : 'single';
  const revision = Number.isInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;

  return deepFreeze({
    version: CLIP_REPLACE_TAKE_VERSION,
    kind: CLIP_REPLACE_TAKE_KIND,
    project: normalizeProject(raw.project),
    clips,
    candidates,
    selectionMode,
    selectedTargetIds,
    selectedCandidateId,
    policies: normalizePolicies(raw.policies),
    inherit: normalizeInherit(raw.inherit),
    plan: isPlainObject(raw.plan) ? raw.plan : null,
    applied: isPlainObject(raw.applied) ? raw.applied : null,
    undo: normalizeUndo(raw.undo),
    revision,
  });
}

export function createClipReplaceState(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const clips = Array.isArray(opts.clips) ? opts.clips.map(normalizeClipReplaceClip) : [];
  const candidates = Array.isArray(opts.candidates)
    ? opts.candidates.map(normalizeTakeCandidate)
    : [];
  const clipIds = new Set(clips.map((c) => c.id));
  const requested = Array.isArray(opts.selectedTargetIds)
    ? opts.selectedTargetIds
    : isNonEmptyString(opts.selectedTargetId)
      ? [opts.selectedTargetId]
      : [];
  const selectedTargetIds = uniqueStrings(requested).filter((id) => clipIds.has(id));
  const selectedCandidateId = candidates.some((c) => c.id === opts.selectedCandidateId)
    ? opts.selectedCandidateId
    : null;
  const selectionMode = CLIP_REPLACE_SELECTION_MODES.includes(opts.selectionMode)
    ? opts.selectionMode
    : 'single';

  return deepFreeze({
    version: CLIP_REPLACE_TAKE_VERSION,
    kind: CLIP_REPLACE_TAKE_KIND,
    project: normalizeProject(opts.project),
    clips,
    candidates,
    selectionMode,
    selectedTargetIds,
    selectedCandidateId,
    policies: normalizePolicies(opts.policies),
    inherit: normalizeInherit(opts.inherit),
    plan: null,
    applied: null,
    undo: null,
    revision: 0,
  });
}

function bump(state, patch) {
  return deepFreeze({
    ...state,
    ...patch,
    plan: patch.plan === undefined ? null : patch.plan,
    revision: state.revision + 1,
  });
}

// ---------------------------------------------------------------------------
// selection / candidates / toggles
// ---------------------------------------------------------------------------

export function selectClipReplaceTarget(state, clipId) {
  if (clipId === null || clipId === undefined || clipId === '') {
    if (state.selectedTargetIds.length === 0 && state.selectionMode === 'single') return state;
    return bump(state, { selectionMode: 'single', selectedTargetIds: [] });
  }
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip) return state;
  if (
    state.selectionMode === 'single' &&
    state.selectedTargetIds.length === 1 &&
    state.selectedTargetIds[0] === clipId
  ) {
    return state;
  }
  return bump(state, { selectionMode: 'single', selectedTargetIds: [clipId] });
}

function resolveSameSourceIds(state, reference, options = {}) {
  let sourceId = null;
  if (isNonEmptyString(reference)) {
    const refClip = state.clips.find((c) => c.id === reference);
    if (refClip) {
      sourceId = refClip.sourceId;
    } else if (state.clips.some((c) => c.sourceId === reference)) {
      sourceId = reference;
    }
  } else if (isPlainObject(reference)) {
    const refId = firstNonEmptyString(reference.id, reference.clipId);
    if (refId) {
      const refClip = state.clips.find((c) => c.id === refId);
      if (refClip) sourceId = refClip.sourceId;
    }
    if (!sourceId) sourceId = firstNonEmptyString(reference.sourceId, reference.assetId, reference.asset_id);
  }
  if (!sourceId) return [];
  let matches = state.clips.filter((c) => c.sourceId === sourceId);
  if (options.includeLocked === false) {
    matches = matches.filter((c) => !c.locked && !c.trackLocked);
  }
  return matches.map((c) => c.id);
}

export function selectSameSourceClipReplaceTargets(state, reference, options = {}) {
  const ids = resolveSameSourceIds(state, reference, options);
  if (ids.length === 0) return state;
  const same =
    state.selectionMode === 'same-source' &&
    ids.length === state.selectedTargetIds.length &&
    ids.every((id, i) => id === state.selectedTargetIds[i]);
  if (same) return state;
  return bump(state, { selectionMode: 'same-source', selectedTargetIds: ids });
}

export function setClipReplaceClips(state, clips) {
  if (!Array.isArray(clips)) throw new TypeError('clips must be an array');
  const normalized = clips.map(normalizeClipReplaceClip);
  const clipIds = new Set(normalized.map((c) => c.id));
  return bump(state, {
    clips: normalized,
    selectedTargetIds: state.selectedTargetIds.filter((id) => clipIds.has(id)),
  });
}

export function setClipReplaceCandidates(state, candidates) {
  if (!Array.isArray(candidates)) throw new TypeError('candidates must be an array');
  const normalized = candidates.map(normalizeTakeCandidate);
  const selectedCandidateId = normalized.some((c) => c.id === state.selectedCandidateId)
    ? state.selectedCandidateId
    : null;
  return bump(state, { candidates: normalized, selectedCandidateId });
}

export function selectClipReplaceCandidate(state, candidateId) {
  if (candidateId === null || candidateId === undefined || candidateId === '') {
    if (state.selectedCandidateId === null) return state;
    return bump(state, { selectedCandidateId: null });
  }
  if (!state.candidates.some((c) => c.id === candidateId)) return state;
  if (state.selectedCandidateId === candidateId) return state;
  return bump(state, { selectedCandidateId: candidateId });
}

export function setClipReplacePolicies(state, patch) {
  if (!isPlainObject(patch)) throw new TypeError('policies patch must be an object');
  const next = normalizePolicies({ ...state.policies, ...patch });
  return bump(state, { policies: next });
}

export function setClipReplaceInherit(state, patch) {
  if (!isPlainObject(patch)) throw new TypeError('inherit patch must be an object');
  for (const key of Object.keys(patch)) {
    if (!CLIP_REPLACE_INHERIT_KEYS.includes(key)) {
      throw new TypeError(`unknown inherit key: ${key}`);
    }
  }
  const next = normalizeInherit({ ...state.inherit, ...patch });
  return bump(state, { inherit: next });
}

export function toggleClipReplaceInherit(state, key) {
  if (!CLIP_REPLACE_INHERIT_KEYS.includes(key)) {
    throw new RangeError(`unknown inherit key: ${key}`);
  }
  return bump(state, { inherit: { ...state.inherit, [key]: !state.inherit[key] } });
}

// ---------------------------------------------------------------------------
// candidate length evaluation
// ---------------------------------------------------------------------------

function invalidEvaluation(candidateInput, targetInput, blockedReason, extra = {}) {
  return {
    targetId: isPlainObject(targetInput) && isNonEmptyString(targetInput.id) ? targetInput.id : null,
    candidateId: isPlainObject(candidateInput) && isNonEmptyString(candidateInput.id)
      ? candidateInput.id
      : null,
    candidateName: isPlainObject(candidateInput) && isNonEmptyString(candidateInput.name)
      ? candidateInput.name
      : null,
    requiredDuration: null,
    availableDuration: null,
    delta: null,
    shortBy: 0,
    longBy: 0,
    lengthStatus: 'invalid',
    decision: 'invalid',
    applicable: false,
    blockedReason,
    preservedInPoint: null,
    timelineStart: null,
    timelineDuration: null,
    sourceId: null,
    sourceIn: null,
    sourceOut: null,
    freezeFrames: 0,
    warnings: [],
    ...extra,
  };
}

export function evaluateTakeCandidateForTarget(candidateInput, targetInput, policiesInput) {
  let target;
  let candidate;
  let policies;
  try {
    target = normalizeClipReplaceClip(targetInput);
  } catch {
    return invalidEvaluation(candidateInput, targetInput, CLIP_REPLACE_BLOCK_REASONS.TARGET_INVALID);
  }
  try {
    candidate = normalizeTakeCandidate(candidateInput);
  } catch {
    return invalidEvaluation(candidateInput, target, CLIP_REPLACE_BLOCK_REASONS.CANDIDATE_INVALID);
  }
  try {
    policies = normalizePolicies(policiesInput);
  } catch {
    return invalidEvaluation(candidateInput, target, CLIP_REPLACE_BLOCK_REASONS.CANDIDATE_INVALID);
  }

  const requiredDuration = target.duration;
  const availableDuration = candidate.outPoint - candidate.inPoint;
  const delta = availableDuration - requiredDuration;
  const shortBy = delta < 0 ? -delta : 0;
  const longBy = delta > 0 ? delta : 0;

  let lengthStatus = 'exact';
  if (delta < 0) lengthStatus = 'short';
  else if (delta > 0) lengthStatus = 'long';

  let decision = 'exact';
  let applicable = true;
  let blockedReason = null;
  let timelineDuration = target.duration;
  let sourceIn = candidate.inPoint;
  let sourceOut = candidate.inPoint + requiredDuration;
  let freezeFrames = 0;

  if (lengthStatus === 'short') {
    if (policies.shortPolicy === 'freeze') {
      decision = 'freeze';
      sourceOut = candidate.outPoint;
      freezeFrames = shortBy;
    } else if (policies.shortPolicy === 'trim') {
      decision = 'trim';
      timelineDuration = availableDuration;
      sourceOut = candidate.outPoint;
    } else {
      decision = 'reject';
      applicable = false;
      blockedReason = CLIP_REPLACE_BLOCK_REASONS.SOURCE_TOO_SHORT;
      sourceOut = candidate.outPoint;
    }
  } else if (lengthStatus === 'long') {
    if (policies.longPolicy === 'trim') {
      decision = 'trim';
      sourceOut = candidate.inPoint + requiredDuration;
    } else {
      decision = 'reject';
      applicable = false;
      blockedReason = CLIP_REPLACE_BLOCK_REASONS.SOURCE_TOO_LONG;
      sourceOut = candidate.outPoint;
    }
  }

  const warnings = [];
  if (lengthStatus === 'short') warnings.push(`short-${decision}`);
  if (lengthStatus === 'long') warnings.push(`long-${decision}`);

  return {
    targetId: target.id,
    candidateId: candidate.id,
    candidateName: candidate.name,
    requiredDuration,
    availableDuration,
    delta,
    shortBy,
    longBy,
    lengthStatus,
    decision,
    applicable,
    blockedReason,
    preservedInPoint: candidate.inPoint,
    timelineStart: target.start,
    timelineDuration,
    sourceId: candidate.sourceId,
    sourceIn,
    sourceOut,
    freezeFrames,
    warnings,
  };
}

export function evaluateTakeCandidateList(state, targetId) {
  const target = state.clips.find((c) => c.id === targetId);
  if (!target) return [];
  return state.candidates.map((candidate) =>
    evaluateTakeCandidateForTarget(candidate, target, state.policies),
  );
}

// ---------------------------------------------------------------------------
// replacement plan / apply / undo
// ---------------------------------------------------------------------------

function blockedPlanEntry({ targetId, target = null, candidate = null, blockedReason }) {
  return {
    targetId,
    trackId: target ? target.trackId : null,
    candidateId: candidate ? candidate.id : null,
    candidateName: candidate ? candidate.name : null,
    previousSourceId: target ? target.sourceId : null,
    sourceId: candidate ? candidate.sourceId : null,
    lengthStatus: 'invalid',
    decision: 'reject',
    applicable: false,
    status: 'blocked',
    blockedReason,
    requiredDuration: target ? target.duration : null,
    availableDuration: null,
    shortBy: 0,
    longBy: 0,
    timelineStart: target ? target.start : null,
    timelineDuration: target ? target.duration : null,
    sourceIn: null,
    sourceOut: null,
    freezeFrames: 0,
    inherited: null,
    replacedClip: null,
    warnings: [],
  };
}

export function buildClipReplacePlan(state, options = {}) {
  const inherit = isPlainObject(options.inherit)
    ? normalizeInherit({ ...state.inherit, ...options.inherit })
    : state.inherit;
  const policies = isPlainObject(options.policies)
    ? normalizePolicies({ ...state.policies, ...options.policies })
    : state.policies;
  const projectBlocked = mapProjectBlockedReason(state.project);
  const candidate =
    state.candidates.find((c) => c.id === state.selectedCandidateId) ?? null;
  const targetIds = state.selectedTargetIds;

  const entries = targetIds.map((targetId) => {
    const target = state.clips.find((c) => c.id === targetId) ?? null;
    if (!target) {
      return blockedPlanEntry({
        targetId,
        blockedReason: CLIP_REPLACE_BLOCK_REASONS.TARGET_NOT_FOUND,
      });
    }
    if (projectBlocked) {
      return blockedPlanEntry({
        targetId,
        target,
        candidate,
        blockedReason: projectBlocked,
      });
    }
    if (target.locked || target.trackLocked) {
      return blockedPlanEntry({
        targetId,
        target,
        candidate,
        blockedReason: CLIP_REPLACE_BLOCK_REASONS.TARGET_LOCKED,
      });
    }
    if (!candidate) {
      return blockedPlanEntry({
        targetId,
        target,
        blockedReason: CLIP_REPLACE_BLOCK_REASONS.NO_CANDIDATE,
      });
    }

    const ev = evaluateTakeCandidateForTarget(candidate, target, policies);
    if (!ev.applicable) {
      return {
        ...blockedPlanEntry({
          targetId,
          target,
          candidate,
          blockedReason: ev.blockedReason,
        }),
        lengthStatus: ev.lengthStatus,
        decision: ev.decision,
        requiredDuration: ev.requiredDuration,
        availableDuration: ev.availableDuration,
        shortBy: ev.shortBy,
        longBy: ev.longBy,
        timelineStart: ev.timelineStart,
        timelineDuration: ev.timelineDuration,
        sourceIn: ev.sourceIn,
        sourceOut: ev.sourceOut,
        freezeFrames: ev.freezeFrames,
        warnings: ev.warnings,
      };
    }

    const inherited = {
      effects: inherit.effects,
      keyframes: inherit.keyframes,
      subtitles: inherit.subtitles,
    };
    const replacedClip = {
      ...target,
      sourceId: candidate.sourceId,
      sourceIn: ev.sourceIn,
      sourceOut: ev.sourceOut,
      duration: ev.timelineDuration,
      freezeFrames: ev.freezeFrames,
      takeId: candidate.id,
      previousSourceId: target.sourceId,
      effects: inherited.effects ? target.effects ?? null : null,
      keyframes: inherited.keyframes ? [...target.keyframes] : [],
      subtitles: inherited.subtitles ? [...target.subtitles] : [],
    };

    return {
      targetId,
      trackId: target.trackId,
      candidateId: candidate.id,
      candidateName: candidate.name,
      previousSourceId: target.sourceId,
      sourceId: candidate.sourceId,
      lengthStatus: ev.lengthStatus,
      decision: ev.decision,
      applicable: true,
      status: 'applicable',
      blockedReason: null,
      requiredDuration: ev.requiredDuration,
      availableDuration: ev.availableDuration,
      shortBy: ev.shortBy,
      longBy: ev.longBy,
      timelineStart: ev.timelineStart,
      timelineDuration: ev.timelineDuration,
      sourceIn: ev.sourceIn,
      sourceOut: ev.sourceOut,
      freezeFrames: ev.freezeFrames,
      inherited,
      replacedClip,
      warnings: ev.warnings,
    };
  });

  const applicableCount = entries.filter((e) => e.applicable).length;
  const blockedCount = entries.length - applicableCount;
  let blockedReason = null;
  if (entries.length === 0) blockedReason = CLIP_REPLACE_BLOCK_REASONS.NO_TARGETS;
  else if (projectBlocked) blockedReason = projectBlocked;
  else if (!candidate) blockedReason = CLIP_REPLACE_BLOCK_REASONS.NO_CANDIDATE;
  else if (applicableCount === 0) {
    blockedReason = entries.find((e) => e.blockedReason)?.blockedReason ??
      CLIP_REPLACE_BLOCK_REASONS.NO_APPLICABLE_TARGETS;
  }

  return deepFreeze({
    version: CLIP_REPLACE_TAKE_VERSION,
    kind: CLIP_REPLACE_PLAN_KIND,
    candidateId: candidate ? candidate.id : null,
    policies,
    inherit,
    entries,
    targetCount: entries.length,
    applicableCount,
    blockedCount,
    canApply: applicableCount > 0,
    allApplicable: applicableCount > 0 && blockedCount === 0,
    blockedReason,
  });
}

export function applyClipReplacePlan(state, options = {}) {
  const plan = buildClipReplacePlan(state, options);
  if (!plan.canApply) {
    return {
      ok: false,
      reason: plan.blockedReason ?? CLIP_REPLACE_BLOCK_REASONS.NO_APPLICABLE_TARGETS,
      state,
      plan,
      replacements: [],
      skipped: plan.entries.filter((e) => !e.applicable),
      undo: null,
    };
  }

  const applicable = plan.entries.filter((e) => e.applicable);
  const skipped = plan.entries.filter((e) => !e.applicable);
  const replacementById = new Map(applicable.map((e) => [e.targetId, e.replacedClip]));
  const snapshotEntries = [];
  for (const entry of applicable) {
    const original = state.clips.find((c) => c.id === entry.targetId);
    if (original) snapshotEntries.push({ id: original.id, clip: original });
  }
  const undo = {
    version: CLIP_REPLACE_TAKE_VERSION,
    kind: CLIP_REPLACE_UNDO_KIND,
    entries: snapshotEntries,
    candidateId: plan.candidateId,
  };
  const clips = state.clips.map((clip) => replacementById.get(clip.id) ?? clip);
  const next = deepFreeze({
    ...state,
    clips,
    plan,
    applied: {
      candidateId: plan.candidateId,
      entries: applicable.map((e) => ({
        targetId: e.targetId,
        previousSourceId: e.previousSourceId,
        sourceId: e.sourceId,
        timelineStart: e.timelineStart,
        timelineDuration: e.timelineDuration,
        freezeFrames: e.freezeFrames,
        decision: e.decision,
        inherited: e.inherited,
      })),
      skipped: skipped.map((e) => ({
        targetId: e.targetId,
        blockedReason: e.blockedReason,
      })),
      appliedRevision: state.revision + 1,
    },
    undo,
    revision: state.revision + 1,
  });

  return {
    ok: true,
    reason: null,
    state: next,
    plan,
    replacements: applicable.map((e) => e.replacedClip),
    skipped,
    undo,
  };
}

export function undoClipReplace(state) {
  if (!state.undo || !Array.isArray(state.undo.entries) || state.undo.entries.length === 0) {
    return {
      ok: false,
      reason: CLIP_REPLACE_BLOCK_REASONS.NOTHING_TO_UNDO,
      state,
      restored: [],
    };
  }
  const snapshotById = new Map(state.undo.entries.map((e) => [e.id, e.clip]));
  const clips = state.clips.map((clip) => snapshotById.get(clip.id) ?? clip);
  for (const entry of state.undo.entries) {
    if (!clips.some((clip) => clip.id === entry.id)) clips.push(entry.clip);
  }
  const next = deepFreeze({
    ...state,
    clips,
    plan: null,
    applied: null,
    undo: null,
    revision: state.revision + 1,
  });
  return {
    ok: true,
    reason: null,
    state: next,
    restored: state.undo.entries.map((e) => e.clip),
  };
}

// ---------------------------------------------------------------------------
// icon-centric view
// ---------------------------------------------------------------------------

export function buildClipReplaceTakeView(state) {
  const plan = buildClipReplacePlan(state);
  const selectedTargets = state.selectedTargetIds
    .map((id) => state.clips.find((c) => c.id === id))
    .filter(Boolean);

  const targetRows = selectedTargets.map((clip) => {
    const locked = clip.locked || clip.trackLocked;
    return {
      id: clip.id,
      trackId: clip.trackId,
      sourceId: clip.sourceId,
      start: clip.start,
      duration: clip.duration,
      selected: true,
      icon: 'film',
      statusIcon: locked ? 'lock' : 'check',
      badgeIcons: locked ? ['lock'] : [],
    };
  });

  const candidateRows = state.candidates.map((candidate) => {
    const evaluations = selectedTargets.map((target) =>
      evaluateTakeCandidateForTarget(candidate, target, state.policies),
    );
    let lengthStatus = 'unknown';
    let decision = 'none';
    let applicable = false;
    let badgeIcon = 'circle';
    if (evaluations.length > 0) {
      applicable = evaluations.every((e) => e.applicable);
      if (evaluations.some((e) => e.lengthStatus === 'short')) lengthStatus = 'short';
      else if (evaluations.some((e) => e.lengthStatus === 'long')) lengthStatus = 'long';
      else if (evaluations.every((e) => e.lengthStatus === 'exact')) lengthStatus = 'exact';
      else lengthStatus = evaluations[0]?.lengthStatus ?? 'invalid';

      const decisions = new Set(evaluations.map((e) => e.decision));
      decision = decisions.size === 1 ? evaluations[0].decision : 'mixed';
      if (!applicable) badgeIcon = 'ban';
      else if (lengthStatus === 'exact') badgeIcon = 'check';
      else if (lengthStatus === 'short') {
        badgeIcon = decision === 'freeze' ? 'snowflake' : decision === 'trim' ? 'scissors' : 'ban';
      } else if (lengthStatus === 'long') {
        badgeIcon = decision === 'trim' ? 'scissors' : 'ban';
      } else {
        badgeIcon = 'alert';
      }
    }
    return {
      id: candidate.id,
      name: candidate.name,
      icon: 'film',
      duration: candidate.duration,
      lengthStatus,
      decision,
      applicable,
      badgeIcon,
      selected: candidate.id === state.selectedCandidateId,
    };
  });

  const policyIcons = {
    shortPolicy:
      state.policies.shortPolicy === 'freeze'
        ? 'snowflake'
        : state.policies.shortPolicy === 'trim'
          ? 'scissors'
          : 'ban',
    longPolicy: state.policies.longPolicy === 'trim' ? 'scissors' : 'ban',
  };

  const iconActions = [
    { id: 'apply', icon: 'replace', enabled: plan.canApply, badgeCount: plan.applicableCount },
    { id: 'undo', icon: 'undo', enabled: Boolean(state.undo) },
    { id: 'plan', icon: 'list-checks', enabled: state.selectedTargetIds.length > 0 },
  ];

  const toggles = CLIP_REPLACE_INHERIT_KEYS.map((key) => ({
    id: key,
    icon: key === 'effects' ? 'sparkles' : key === 'keyframes' ? 'diamond' : 'captions',
    value: state.inherit[key],
  }));

  return deepFreeze({
    version: CLIP_REPLACE_TAKE_VERSION,
    selectionMode: state.selectionMode,
    targetRows,
    candidateRows,
    selectedCandidateId: state.selectedCandidateId,
    toggles,
    policyIcons,
    iconActions,
    summary: {
      targetCount: state.selectedTargetIds.length,
      candidateCount: state.candidates.length,
      applicableCount: plan.applicableCount,
      blockedCount: plan.blockedCount,
      canApply: plan.canApply,
      blockedReason: plan.blockedReason,
      statusIcon: plan.canApply
        ? 'check'
        : plan.blockedReason
          ? 'alert'
          : 'circle',
    },
  });
}

// ---------------------------------------------------------------------------
// serialization / AI recipe / MCP boundary
// ---------------------------------------------------------------------------

export function serializeClipReplaceState(state) {
  const normalized = normalizeClipReplaceState(state);
  return JSON.stringify(normalized);
}

export function deserializeClipReplaceState(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      return null;
    }
  }
  try {
    return normalizeClipReplaceState(data);
  } catch {
    return null;
  }
}

function commandResult(state, overrides = {}) {
  return {
    ok: true,
    status: 'ok',
    state,
    blocked: false,
    reason: null,
    result: null,
    ...overrides,
  };
}

function blockedResult(state, reason, result = null) {
  return {
    ok: false,
    status: 'blocked',
    state,
    blocked: true,
    reason,
    result,
  };
}

export function executeClipReplaceCommand(state, command) {
  if (!isPlainObject(command)) {
    return blockedResult(state, 'invalid-command');
  }
  const type = command.type ?? command.op;

  switch (type) {
    case 'selectTarget': {
      const targetId = command.targetId ?? command.clipId ?? null;
      if (targetId !== null && !state.clips.some((c) => c.id === targetId)) {
        return blockedResult(state, CLIP_REPLACE_BLOCK_REASONS.TARGET_NOT_FOUND);
      }
      const next = selectClipReplaceTarget(state, targetId);
      return commandResult(next, { result: { selectedTargetIds: next.selectedTargetIds } });
    }
    case 'selectSameSource': {
      const reference =
        command.targetId ?? command.clipId ?? command.reference ?? command.sourceId ?? null;
      if (reference === null) return blockedResult(state, 'invalid-command');
      const ids = resolveSameSourceIds(state, reference, {
        includeLocked: command.includeLocked,
      });
      if (ids.length === 0) {
        return blockedResult(state, CLIP_REPLACE_BLOCK_REASONS.TARGET_NOT_FOUND);
      }
      const next = selectSameSourceClipReplaceTargets(state, reference, {
        includeLocked: command.includeLocked,
      });
      return commandResult(next, {
        result: { selectedTargetIds: next.selectedTargetIds, selectionMode: next.selectionMode },
      });
    }
    case 'setClips': {
      if (!Array.isArray(command.clips)) return blockedResult(state, 'invalid-clips');
      try {
        const next = setClipReplaceClips(state, command.clips);
        return commandResult(next, { result: { clipCount: next.clips.length } });
      } catch {
        return blockedResult(state, 'invalid-clips');
      }
    }
    case 'setCandidates': {
      if (!Array.isArray(command.candidates)) return blockedResult(state, 'invalid-candidates');
      try {
        const next = setClipReplaceCandidates(state, command.candidates);
        return commandResult(next, { result: { candidateCount: next.candidates.length } });
      } catch {
        return blockedResult(state, 'invalid-candidates');
      }
    }
    case 'selectCandidate': {
      const candidateId = command.candidateId ?? null;
      if (
        candidateId !== null &&
        !state.candidates.some((c) => c.id === candidateId)
      ) {
        return blockedResult(state, CLIP_REPLACE_BLOCK_REASONS.CANDIDATE_NOT_FOUND);
      }
      const next = selectClipReplaceCandidate(state, candidateId);
      return commandResult(next, { result: { selectedCandidateId: next.selectedCandidateId } });
    }
    case 'setPolicy':
    case 'setPolicies': {
      const patch = isPlainObject(command.patch)
        ? command.patch
        : {
            ...(command.shortPolicy !== undefined ? { shortPolicy: command.shortPolicy } : {}),
            ...(command.longPolicy !== undefined ? { longPolicy: command.longPolicy } : {}),
          };
      try {
        const next = setClipReplacePolicies(state, patch);
        return commandResult(next, { result: { policies: next.policies } });
      } catch {
        return blockedResult(state, 'invalid-policy');
      }
    }
    case 'setInherit': {
      const patch = isPlainObject(command.patch)
        ? command.patch
        : isPlainObject(command.inherit)
          ? command.inherit
          : {
              ...(command.effects !== undefined ? { effects: command.effects } : {}),
              ...(command.keyframes !== undefined ? { keyframes: command.keyframes } : {}),
              ...(command.subtitles !== undefined ? { subtitles: command.subtitles } : {}),
            };
      try {
        const next = setClipReplaceInherit(state, patch);
        return commandResult(next, { result: { inherit: next.inherit } });
      } catch {
        return blockedResult(state, 'invalid-inherit');
      }
    }
    case 'toggleInherit': {
      try {
        const next = toggleClipReplaceInherit(state, command.key);
        return commandResult(next, { result: { inherit: next.inherit } });
      } catch {
        return blockedResult(state, 'invalid-inherit');
      }
    }
    case 'evaluate': {
      const targetId = command.targetId ?? state.selectedTargetIds[0] ?? null;
      if (!targetId) return blockedResult(state, CLIP_REPLACE_BLOCK_REASONS.NO_TARGETS);
      if (!state.clips.some((c) => c.id === targetId)) {
        return blockedResult(state, CLIP_REPLACE_BLOCK_REASONS.TARGET_NOT_FOUND);
      }
      const candidates = evaluateTakeCandidateList(state, targetId);
      return commandResult(state, { result: { targetId, candidates } });
    }
    case 'plan': {
      const plan = buildClipReplacePlan(state);
      return commandResult(state, {
        blocked: !plan.canApply,
        reason: plan.canApply ? null : plan.blockedReason,
        result: plan,
      });
    }
    case 'apply': {
      const applied = applyClipReplacePlan(state, command.options);
      if (!applied.ok) {
        return blockedResult(state, applied.reason, applied.plan);
      }
      return commandResult(applied.state, {
        result: {
          plan: applied.plan,
          replacements: applied.replacements,
          skipped: applied.skipped,
          undo: applied.undo,
        },
      });
    }
    case 'undo': {
      const undone = undoClipReplace(state);
      if (!undone.ok) return blockedResult(state, undone.reason);
      return commandResult(undone.state, { result: { restored: undone.restored } });
    }
    case 'view': {
      return commandResult(state, { result: buildClipReplaceTakeView(state) });
    }
    case 'serialize': {
      return commandResult(state, { result: serializeClipReplaceState(state) });
    }
    case 'deserialize': {
      const next = deserializeClipReplaceState(command.json ?? command.state);
      if (!next) return blockedResult(state, 'invalid-state');
      return commandResult(next, { result: { revision: next.revision } });
    }
    default:
      return blockedResult(state, 'unknown-command');
  }
}

export function runClipReplaceRecipe(state, recipe) {
  let steps;
  let parsed = recipe;
  if (typeof recipe === 'string') {
    try {
      parsed = JSON.parse(recipe);
    } catch {
      return {
        ok: false,
        status: 'blocked',
        state,
        blocked: true,
        reason: 'invalid-recipe',
        results: [],
        failedStepIndex: null,
      };
    }
  }
  if (Array.isArray(parsed)) steps = parsed;
  else if (isPlainObject(parsed) && Array.isArray(parsed.steps)) steps = parsed.steps;
  else {
    return {
      ok: false,
      status: 'blocked',
      state,
      blocked: true,
      reason: 'invalid-recipe',
      results: [],
      failedStepIndex: null,
    };
  }

  let current = state;
  const results = [];
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const optional = isPlainObject(step) && step.optional === true;
    const command = isPlainObject(step) && isPlainObject(step.command)
      ? step.command
      : step;
    if (!isPlainObject(command)) {
      results.push(blockedResult(current, 'invalid-command'));
      if (!optional) {
        return {
          ok: false,
          status: 'blocked',
          state: current,
          blocked: true,
          reason: 'invalid-command',
          results,
          failedStepIndex: i,
        };
      }
      continue;
    }
    const res = executeClipReplaceCommand(current, command);
    results.push(res);
    current = res.state;
    if (!res.ok && !optional) {
      return {
        ok: false,
        status: 'blocked',
        state: current,
        blocked: true,
        reason: res.reason,
        results,
        failedStepIndex: i,
      };
    }
  }
  return {
    ok: true,
    status: 'ok',
    state: current,
    blocked: false,
    reason: null,
    results,
    failedStepIndex: null,
  };
}

export default {
  createClipReplaceState,
  selectClipReplaceTarget,
  selectSameSourceClipReplaceTargets,
  setClipReplaceCandidates,
  setClipReplaceClips,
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
};
