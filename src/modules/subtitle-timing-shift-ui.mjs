// Pure subtitle timing transform module (no DOM / no I/O).
// Times are integer milliseconds. Transform: t' = anchor + (t - anchor) * scale + shiftMs.

export const TIMING_PLAN_VERSION = 1;
export const ANCHORS = Object.freeze(['zero', 'first', 'playhead']);
export const OVERLAP_POLICIES = Object.freeze(['push', 'reject']);
export const DEFAULT_TIMING_OPTIONS = Object.freeze({
  shiftMs: 0,
  scale: 1,
  anchor: 'zero',
  playheadMs: 0,
  minDurationMs: 0,
  overlapPolicy: 'reject',
  clampToZero: true,
});

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const normZero = (n) => (n === 0 ? 0 : n);
const fail = (code, error, extra = {}) => ({ ok: false, code, error, ...extra });

export function normalizeTimingOptions(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_OPTIONS', 'options must be an object');
  }
  const o = { ...DEFAULT_TIMING_OPTIONS, ...input };
  const errors = [];
  if (!isFiniteNumber(o.shiftMs)) errors.push('shiftMs must be a finite number');
  if (!isFiniteNumber(o.scale) || o.scale <= 0) errors.push('scale must be a finite number > 0');
  if (!ANCHORS.includes(o.anchor)) errors.push(`anchor must be one of: ${ANCHORS.join(', ')}`);
  if (o.anchor === 'playhead' && !isFiniteNumber(o.playheadMs)) {
    errors.push('playheadMs must be a finite number for playhead anchor');
  }
  if (!isFiniteNumber(o.minDurationMs) || o.minDurationMs < 0) {
    errors.push('minDurationMs must be a finite number >= 0');
  }
  if (!OVERLAP_POLICIES.includes(o.overlapPolicy)) {
    errors.push(`overlapPolicy must be one of: ${OVERLAP_POLICIES.join(', ')}`);
  }
  if (typeof o.clampToZero !== 'boolean') errors.push('clampToZero must be a boolean');
  if (errors.length) return fail('INVALID_OPTIONS', errors.join('; '), { errors });
  return {
    ok: true,
    options: {
      shiftMs: o.shiftMs,
      scale: o.scale,
      anchor: o.anchor,
      playheadMs: isFiniteNumber(o.playheadMs) ? o.playheadMs : 0,
      minDurationMs: o.minDurationMs,
      overlapPolicy: o.overlapPolicy,
      clampToZero: o.clampToZero,
    },
  };
}

function validateSubtitles(subtitles) {
  if (!Array.isArray(subtitles)) return fail('INVALID_SUBTITLES', 'subtitles must be an array');
  const errors = [];
  subtitles.forEach((s, i) => {
    if (!s || typeof s !== 'object') {
      errors.push(`subtitle[${i}] must be an object`);
      return;
    }
    if (!isFiniteNumber(s.start)) errors.push(`subtitle[${i}].start must be finite`);
    if (!isFiniteNumber(s.end)) errors.push(`subtitle[${i}].end must be finite`);
    if (isFiniteNumber(s.start) && isFiniteNumber(s.end) && s.end < s.start) {
      errors.push(`subtitle[${i}].end must be >= start`);
    }
  });
  if (errors.length) return fail('INVALID_SUBTITLES', errors.join('; '), { errors });
  return { ok: true };
}

function resolveAnchorMs(subtitles, options) {
  if (options.anchor === 'zero') return 0;
  if (options.anchor === 'playhead') return options.playheadMs;
  return subtitles.length ? subtitles[0].start : 0;
}

export function planTimingShift(subtitles, optionsInput = {}) {
  const norm = normalizeTimingOptions(optionsInput);
  if (!norm.ok) return norm;
  const valid = validateSubtitles(subtitles);
  if (!valid.ok) return valid;

  const options = norm.options;
  const anchorMs = resolveAnchorMs(subtitles, options);
  const flags = { clamped: [], minDuration: [], pushed: [], rounded: [] };

  const working = subtitles.map((s, index) => {
    const rawStart = anchorMs + (s.start - anchorMs) * options.scale + options.shiftMs;
    const rawEnd = anchorMs + (s.end - anchorMs) * options.scale + options.shiftMs;
    let start = normZero(Math.round(rawStart));
    let end = normZero(Math.round(rawEnd));
    if (Math.abs(rawStart - start) > 1e-9 || Math.abs(rawEnd - end) > 1e-9) flags.rounded.push(index);
    if (options.clampToZero) {
      const cStart = Math.max(0, start);
      const cEnd = Math.max(0, end);
      if (cStart !== start || cEnd !== end) flags.clamped.push(index);
      start = cStart;
      end = cEnd;
    }
    if (end - start < options.minDurationMs) {
      end = start + options.minDurationMs;
      flags.minDuration.push(index);
    }
    return { ...s, start, end };
  });

  const conflicts = [];
  for (let i = 1; i < working.length; i++) {
    const prev = working[i - 1];
    const curr = working[i];
    if (curr.start < prev.end) {
      conflicts.push({
        index: i,
        prevIndex: i - 1,
        prevId: prev.id ?? null,
        id: curr.id ?? null,
        kind: curr.start < prev.start ? 'order' : 'overlap',
        overlapMs: prev.end - curr.start,
      });
    }
  }

  if (conflicts.length && options.overlapPolicy === 'reject') {
    return {
      ok: false,
      code: 'OVERLAP',
      error: `${conflicts.length} overlap(s) detected`,
      version: TIMING_PLAN_VERSION,
      options,
      anchorMs,
      subtitles: working,
      conflicts,
    };
  }

  if (conflicts.length && options.overlapPolicy === 'push') {
    for (let i = 1; i < working.length; i++) {
      const prev = working[i - 1];
      const curr = working[i];
      if (curr.start < prev.end) {
        const duration = Math.max(curr.end - curr.start, options.minDurationMs);
        working[i] = { ...curr, start: prev.end, end: prev.end + duration };
        if (!flags.pushed.includes(i)) flags.pushed.push(i);
      }
    }
  }

  const changes = [];
  working.forEach((after, index) => {
    const before = subtitles[index];
    if (before.start !== after.start || before.end !== after.end) {
      changes.push({
        index,
        id: before.id ?? null,
        before: { start: before.start, end: before.end },
        after: { start: after.start, end: after.end },
        delta: { start: after.start - before.start, end: after.end - before.end },
      });
    }
  });

  const lossReasons = [
    flags.clamped.length ? 'clampedToZero' : null,
    flags.minDuration.length ? 'minDuration' : null,
    flags.pushed.length ? 'overlapPush' : null,
    flags.rounded.length ? 'rounding' : null,
  ].filter(Boolean);

  return {
    ok: true,
    version: TIMING_PLAN_VERSION,
    options,
    anchorMs,
    subtitles: working,
    changes,
    conflicts: conflicts.map((c) => ({ ...c, resolution: 'pushed' })),
    adjustments: flags,
    inverse: {
      scale: 1 / options.scale,
      shiftMs: -options.shiftMs / options.scale,
      anchorMs,
      lossy: lossReasons.length > 0,
      lossReasons,
    },
    stats: {
      total: working.length,
      changed: changes.length,
      conflicts: conflicts.length,
      clamped: flags.clamped.length,
      minDurationAdjusted: flags.minDuration.length,
      pushed: flags.pushed.length,
    },
  };
}
export function buildInverseOptions(inverse) {
  if (!inverse || !isFiniteNumber(inverse.scale) || inverse.scale <= 0 || !isFiniteNumber(inverse.shiftMs)) {
    return fail('INVALID_INVERSE', 'inverse requires positive finite scale and finite shiftMs');
  }
  const anchorMs = isFiniteNumber(inverse.anchorMs) ? inverse.anchorMs : 0;
  return {
    ok: true,
    options: {
      scale: inverse.scale,
      shiftMs: inverse.shiftMs,
      anchor: 'playhead',
      playheadMs: anchorMs,
      minDurationMs: 0,
      overlapPolicy: 'reject',
      clampToZero: false,
    },
  };
}

export function serializeTimingPlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    return fail('INVALID_PLAN', 'plan must be an object');
  }
  return JSON.stringify(plan);
}

export function deserializeTimingPlan(json) {
  let plan;
  try {
    plan = typeof json === 'string' ? JSON.parse(json) : json;
  } catch (err) {
    return fail('INVALID_SERIALIZATION', `invalid JSON: ${err.message}`);
  }
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    return fail('INVALID_SERIALIZATION', 'plan must be an object');
  }
  if (plan.version !== TIMING_PLAN_VERSION) {
    return fail('UNSUPPORTED_VERSION', `expected version ${TIMING_PLAN_VERSION}`);
  }
  if (plan.ok !== true) return fail('INVALID_SERIALIZATION', 'only successful plans can be deserialized');
  if (!Array.isArray(plan.subtitles)) return fail('INVALID_SERIALIZATION', 'plan.subtitles must be an array');
  if (!Array.isArray(plan.changes)) return fail('INVALID_SERIALIZATION', 'plan.changes must be an array');
  if (
    !plan.inverse ||
    !isFiniteNumber(plan.inverse.scale) ||
    plan.inverse.scale <= 0 ||
    !isFiniteNumber(plan.inverse.shiftMs)
  ) {
    return fail('INVALID_SERIALIZATION', 'plan.inverse is invalid');
  }
  const opts = normalizeTimingOptions(plan.options);
  if (!opts.ok) return fail('INVALID_SERIALIZATION', `plan.options is invalid: ${opts.error}`);
  return { ok: true, plan };
}
