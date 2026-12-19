/**
 * monta-cut clip replace planning module (pure functions, zero dependencies).
 *
 * Replaces a timeline clip's media source while preserving trim, effects,
 * transitions, markers and lock state. Provides a reversible snapshot.
 *
 * All functions are pure: inputs are never mutated.
 */

export const DEFAULT_MIN_DURATION = 0.1;

export const BLOCK_REASONS = Object.freeze({
  INVALID_INPUT: 'INVALID_INPUT',
  CLIP_LOCKED: 'CLIP_LOCKED',
  SOURCE_TOO_SHORT: 'SOURCE_TOO_SHORT',
  TRIM_DISABLED: 'TRIM_DISABLED',
});

export const PLAN_STATUS = Object.freeze({
  OK: 'ok',
  TRIMMED: 'trimmed',
  BLOCKED: 'blocked',
  INVALID: 'invalid',
});

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function deepClone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

/**
 * Validate replacement input.
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateReplaceInput(input) {
  const errors = [];
  if (!input || typeof input !== 'object') {
    return { ok: false, errors: ['MISSING_INPUT'] };
  }
  const { clip, newSource } = input;

  if (!clip || typeof clip !== 'object') {
    errors.push('MISSING_CLIP');
  } else {
    if (!isNonEmptyString(clip.id)) errors.push('INVALID_CLIP_ID');
    if (!isNonEmptyString(clip.sourceId)) errors.push('INVALID_CLIP_SOURCE_ID');
    if (!isFiniteNumber(clip.start) || !isFiniteNumber(clip.end)) {
      errors.push('INVALID_CLIP_RANGE');
    } else if (clip.start < 0 || clip.end <= clip.start) {
      errors.push('INVALID_CLIP_RANGE');
    }
    if (clip.timelineStart !== undefined && !isFiniteNumber(clip.timelineStart)) {
      errors.push('INVALID_TIMELINE_START');
    }
    if (clip.effects !== undefined && !Array.isArray(clip.effects)) {
      errors.push('INVALID_EFFECTS');
    }
    if (clip.transitions !== undefined && !Array.isArray(clip.transitions)) {
      errors.push('INVALID_TRANSITIONS');
    }
    if (clip.markers !== undefined && !Array.isArray(clip.markers)) {
      errors.push('INVALID_MARKERS');
    }
    if (clip.locked !== undefined && typeof clip.locked !== 'boolean') {
      errors.push('INVALID_LOCKED');
    }
  }

  if (!newSource || typeof newSource !== 'object') {
    errors.push('MISSING_NEW_SOURCE');
  } else {
    if (!isNonEmptyString(newSource.id)) errors.push('INVALID_NEW_SOURCE_ID');
    if (!isFiniteNumber(newSource.duration) || newSource.duration <= 0) {
      errors.push('INVALID_NEW_SOURCE_DURATION');
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Judge whether the new source can cover the clip duration, and compute the
 * resulting in/out range (trim adjustment or block).
 *
 * @param {object} params
 * @param {object} params.clip
 * @param {object} params.newSource
 * @param {boolean} [params.allowTrim=true]
 * @param {number} [params.minDuration=DEFAULT_MIN_DURATION]
 * @returns {object} fit result
 */
export function evaluateLengthFit({ clip, newSource, allowTrim = true, minDuration = DEFAULT_MIN_DURATION }) {
  if (!clip || !newSource || !isFiniteNumber(clip.start) || !isFiniteNumber(clip.end)) {
    return { status: PLAN_STATUS.INVALID, reason: BLOCK_REASONS.INVALID_INPUT };
  }
  if (!isFiniteNumber(minDuration) || minDuration <= 0) {
    return { status: PLAN_STATUS.INVALID, reason: BLOCK_REASONS.INVALID_INPUT };
  }
  if (!isFiniteNumber(newSource.duration) || newSource.duration <= 0) {
    return { status: PLAN_STATUS.INVALID, reason: BLOCK_REASONS.INVALID_INPUT };
  }

  const clipDuration = clip.end - clip.start;
  const available = newSource.duration;

  if (clip.locked === true) {
    return {
      status: PLAN_STATUS.BLOCKED,
      reason: BLOCK_REASONS.CLIP_LOCKED,
      clipDuration,
      availableDuration: available,
    };
  }

  // Enough source duration: keep duration, keep in-point if the tail fits,
  // otherwise shift in-point left so the out-point lands on source end.
  if (available >= clipDuration) {
    const newStart = Math.min(clip.start, available - clipDuration);
    const newEnd = newStart + clipDuration;
    return {
      status: PLAN_STATUS.OK,
      reason: null,
      clipDuration,
      availableDuration: available,
      newStart,
      newEnd,
      shifted: newStart !== clip.start,
      trimDelta: 0,
    };
  }

  // Source shorter than clip duration.
  if (!allowTrim) {
    return {
      status: PLAN_STATUS.BLOCKED,
      reason: BLOCK_REASONS.TRIM_DISABLED,
      clipDuration,
      availableDuration: available,
      shortfall: clipDuration - available,
    };
  }

  if (available < minDuration) {
    return {
      status: PLAN_STATUS.BLOCKED,
      reason: BLOCK_REASONS.SOURCE_TOO_SHORT,
      clipDuration,
      availableDuration: available,
      shortfall: clipDuration - available,
      minDuration,
    };
  }

  // Trim the clip to the available source length, keeping the in-point when
  // possible while respecting minDuration.
  const newStart = Math.min(clip.start, Math.max(0, available - minDuration));
  const newEnd = Math.min(available, newStart + clipDuration);
  if (newEnd - newStart < minDuration) {
    return {
      status: PLAN_STATUS.BLOCKED,
      reason: BLOCK_REASONS.SOURCE_TOO_SHORT,
      clipDuration,
      availableDuration: available,
      shortfall: clipDuration - available,
      minDuration,
    };
  }
  return {
    status: PLAN_STATUS.TRIMMED,
    reason: null,
    clipDuration,
    availableDuration: available,
    newStart,
    newEnd,
    shifted: newStart !== clip.start,
    trimDelta: newEnd - newStart - clipDuration, // negative
  };
}

/**
 * Build a full replace plan (preservation + undo snapshot).
 * @param {object} input { clip, newSource, options? }
 * @returns {object} plan
 */
export function buildReplacePlan(input) {
  const validation = validateReplaceInput(input);
  if (!validation.ok) {
    return {
      ok: false,
      status: PLAN_STATUS.INVALID,
      errors: validation.errors,
      reason: BLOCK_REASONS.INVALID_INPUT,
    };
  }

  const { clip, newSource } = input;
  const options = (input && input.options) || {};
  const allowTrim = options.allowTrim !== undefined ? Boolean(options.allowTrim) : true;
  const minDuration = options.minDuration !== undefined ? options.minDuration : DEFAULT_MIN_DURATION;
  const preserveEffects = options.preserveEffects !== undefined ? Boolean(options.preserveEffects) : true;
  const preserveTransitions = options.preserveTransitions !== undefined ? Boolean(options.preserveTransitions) : true;
  const preserveMarkers = options.preserveMarkers !== undefined ? Boolean(options.preserveMarkers) : true;

  const fit = evaluateLengthFit({ clip, newSource, allowTrim, minDuration });
  if (fit.status === PLAN_STATUS.INVALID) {
    return {
      ok: false,
      status: PLAN_STATUS.INVALID,
      errors: [fit.reason],
      reason: fit.reason,
    };
  }

  const snapshot = {
    clipId: clip.id,
    previousSourceId: clip.sourceId,
    previousStart: clip.start,
    previousEnd: clip.end,
    previousDuration: clip.end - clip.start,
    previousClip: deepClone(clip),
  };

  if (fit.status === PLAN_STATUS.BLOCKED) {
    return {
      ok: false,
      status: PLAN_STATUS.BLOCKED,
      reason: fit.reason,
      clipId: clip.id,
      locked: clip.locked === true,
      fit,
      snapshot,
    };
  }

  const effects = preserveEffects ? deepClone(clip.effects || []) : [];
  const transitions = preserveTransitions ? deepClone(clip.transitions || []) : [];
  const markers = preserveMarkers ? deepClone(clip.markers || []) : [];

  const warnings = [];
  if (fit.shifted) warnings.push('IN_POINT_SHIFTED');
  if (fit.status === PLAN_STATUS.TRIMMED) warnings.push('CLIP_TRIMMED');

  const newDuration = fit.newEnd - fit.newStart;
  const droppedMarkers = [];
  const keptMarkers = [];
  for (const marker of markers) {
    if (marker && isFiniteNumber(marker.time) && marker.time >= 0 && marker.time <= newDuration) {
      keptMarkers.push(marker);
    } else if (marker && isFiniteNumber(marker.time)) {
      droppedMarkers.push(marker);
    } else {
      keptMarkers.push(marker);
    }
  }
  if (droppedMarkers.length > 0) warnings.push('MARKERS_OUT_OF_RANGE');

  return {
    ok: true,
    status: fit.status,
    clipId: clip.id,
    newSourceId: newSource.id,
    newSourceDuration: newSource.duration,
    range: { start: fit.newStart, end: fit.newEnd },
    duration: newDuration,
    previousDuration: snapshot.previousDuration,
    trim: {
      applied: fit.status === PLAN_STATUS.TRIMMED,
      delta: fit.trimDelta || 0,
    },
    locked: clip.locked === true,
    preserved: {
      effects,
      transitions,
      markers: keptMarkers,
    },
    droppedMarkers,
    warnings,
    snapshot,
  };
}

/**
 * Apply a successful plan to a clip, returning a new clip object.
 * Throws if the plan is not applicable.
 */
export function applyReplacePlan(clip, plan) {
  if (!plan || plan.ok !== true) {
    throw new Error('Cannot apply a non-ok replace plan');
  }
  if (!clip || clip.id !== plan.clipId) {
    throw new Error('Clip does not match plan');
  }
  return {
    ...deepClone(clip),
    sourceId: plan.newSourceId,
    start: plan.range.start,
    end: plan.range.end,
    effects: deepClone(plan.preserved.effects),
    transitions: deepClone(plan.preserved.transitions),
    markers: deepClone(plan.preserved.markers),
    locked: clip.locked === true,
  };
}

/**
 * Restore the clip state captured in a plan snapshot (undo).
 */
export function restoreFromSnapshot(snapshot) {
  if (!snapshot || !snapshot.previousClip) {
    throw new Error('Invalid replace snapshot');
  }
  return deepClone(snapshot.previousClip);
}
