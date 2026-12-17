/**
 * Speed ramp (time remapping) UI core for MontaCut.
 * Pure ES module: no DOM, no I/O, deterministic. Usable from UI, API or AI recipes.
 *
 * Model:
 *   curve = {
 *     sourceDuration: integer frames (> 0),
 *     segments: [{
 *       id, start, end,              // source frame range [start, end), contiguous
 *       speed,                       // 0.1..10 for kind 'speed'; 0 for kind 'freeze'
 *       direction: 'forward'|'reverse',
 *       kind: 'speed'|'freeze',
 *       duration?                    // timeline frames, freeze only (integer >= 1)
 *     }]
 *   }
 */

export const MIN_SPEED = 0.1;
export const MAX_SPEED = 10;
export const MIN_SEGMENT_FRAMES = 1;
export const SPEED_SNAP_PRESETS = Object.freeze([0.05, 0.1, 0.25, 0.5, 1]);

const EPS = 1e-9;

const round6 = (v) => Math.round(v * 1e6) / 1e6;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isInt = (v) => Number.isInteger(v);

const err = (code, message, details = {}) => ({ code, message, ...details });

function cloneCurve(curve) {
  return {
    ...curve,
    segments: curve.segments.map((seg) => ({ ...seg })),
  };
}

function clampSpeed(speed) {
  return clamp(speed, MIN_SPEED, MAX_SPEED);
}

/* ------------------------------------------------------------------ */
/* Curve validation & construction                                     */
/* ------------------------------------------------------------------ */

function normalizeSegment(raw, index) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { id: `seg-${index}`, start: NaN, end: NaN, speed: NaN, direction: 'forward', kind: 'speed' };
  }
  const kind = raw.kind ?? (raw.freeze === true ? 'freeze' : 'speed');
  const direction = raw.direction ?? 'forward';
  if (kind === 'freeze') {
    const duration = raw.duration ?? (isInt(raw.start) && isInt(raw.end) ? raw.end - raw.start : undefined);
    return {
      ...raw,
      id: raw.id ?? `seg-${index}`,
      start: raw.start,
      end: raw.end,
      speed: 0,
      direction,
      kind,
      duration,
    };
  }
  return {
    ...raw,
    id: raw.id ?? `seg-${index}`,
    start: raw.start,
    end: raw.end,
    speed: raw.speed,
    direction,
    kind,
    duration: undefined,
  };
}

function normalizeCurveInput(input) {
  const source = input && typeof input === 'object' ? input : {};
  const rawSegments = Array.isArray(source.segments) ? source.segments : null;
  const segments = rawSegments ? rawSegments.map((s, i) => normalizeSegment(s, i)) : [];
  return {
    sourceDuration: source.sourceDuration,
    segments,
  };
}

function validateNormalized(curve, { minSegmentFrames = MIN_SEGMENT_FRAMES } = {}) {
  const errors = [];
  const { sourceDuration, segments } = curve;

  if (!isInt(sourceDuration) || sourceDuration <= 0) {
    errors.push(err('INVALID_SOURCE_DURATION', 'sourceDuration must be a positive integer frame count', { actual: sourceDuration }));
  }
  if (!Array.isArray(segments) || segments.length === 0) {
    errors.push(err('SEGMENTS_REQUIRED', 'at least one speed segment is required'));
    return errors;
  }
  if (!isInt(minSegmentFrames) || minSegmentFrames < 1) {
    errors.push(err('INVALID_MIN_SEGMENT_FRAMES', 'minSegmentFrames must be an integer >= 1', { actual: minSegmentFrames }));
    minSegmentFrames = 1;
  }

  const seenIds = new Set();

  segments.forEach((seg, i) => {
    if (!isInt(seg.start) || !isInt(seg.end)) {
      errors.push(err('INVALID_BOUNDARY', 'segment boundaries must be integer frames', { segmentIndex: i, start: seg.start, end: seg.end }));
    } else {
      if (seg.start < 0 || seg.end > sourceDuration) {
        errors.push(err('OUT_OF_RANGE', 'segment is outside source duration', { segmentIndex: i, start: seg.start, end: seg.end, sourceDuration }));
      }
      if (seg.start >= seg.end) {
        errors.push(err('INVALID_RANGE', 'segment start must be smaller than end', { segmentIndex: i, start: seg.start, end: seg.end }));
      } else if (seg.end - seg.start < minSegmentFrames) {
        errors.push(err('MIN_SEGMENT_LENGTH', 'segment is shorter than minSegmentFrames', {
          segmentIndex: i,
          actual: seg.end - seg.start,
          required: minSegmentFrames,
        }));
      }
    }

    if (seenIds.has(seg.id)) {
      errors.push(err('DUPLICATE_ID', 'segment id must be unique', { segmentIndex: i, id: seg.id }));
    }
    seenIds.add(seg.id);

    if (seg.kind !== 'speed' && seg.kind !== 'freeze') {
      errors.push(err('INVALID_KIND', "segment kind must be 'speed' or 'freeze'", { segmentIndex: i, kind: seg.kind }));
    }
    if (seg.direction !== 'forward' && seg.direction !== 'reverse') {
      errors.push(err('INVALID_DIRECTION', "direction must be 'forward' or 'reverse'", { segmentIndex: i, direction: seg.direction }));
    }

    if (seg.kind === 'speed') {
      if (typeof seg.speed !== 'number' || !Number.isFinite(seg.speed)) {
        errors.push(err('INVALID_SPEED', 'speed must be a finite number', { segmentIndex: i, speed: seg.speed }));
      } else if (seg.speed < MIN_SPEED || seg.speed > MAX_SPEED) {
        errors.push(err('SPEED_OUT_OF_RANGE', `speed must be between ${MIN_SPEED} and ${MAX_SPEED}`, {
          segmentIndex: i,
          speed: seg.speed,
          min: MIN_SPEED,
          max: MAX_SPEED,
        }));
      }
    } else if (seg.kind === 'freeze') {
      if (!isInt(seg.duration) || seg.duration < 1) {
        errors.push(err('INVALID_FREEZE_DURATION', 'freeze segment requires an integer duration >= 1', {
          segmentIndex: i,
          duration: seg.duration,
        }));
      }
    }
  });

  // Boundary alignment: first starts at 0, contiguous (no gap / overlap), last ends at sourceDuration.
  const first = segments[0];
  if (first && first.start !== 0) {
    errors.push(err('BOUNDARY_START_MISMATCH', 'first segment must start at frame 0', { segmentIndex: 0, start: first.start }));
  }
  for (let i = 1; i < segments.length; i++) {
    const prev = segments[i - 1];
    const seg = segments[i];
    if (seg.start > prev.end) {
      errors.push(err('BOUNDARY_GAP', 'gap between segments', { segmentIndex: i, previousEnd: prev.end, start: seg.start }));
    } else if (seg.start < prev.end) {
      errors.push(err('BOUNDARY_OVERLAP', 'segments overlap', { segmentIndex: i, previousEnd: prev.end, start: seg.start }));
    }
  }
  const last = segments[segments.length - 1];
  if (last && last.end !== sourceDuration) {
    errors.push(err('BOUNDARY_END_MISMATCH', 'last segment must end at sourceDuration', {
      segmentIndex: segments.length - 1,
      end: last.end,
      sourceDuration,
    }));
  }

  return errors;
}

/**
 * Validate a curve (raw or normalized). Returns { valid, errors }.
 */
export function validateCurve(curve, options = {}) {
  const normalized = normalizeCurveInput(curve);
  const errors = validateNormalized(normalized, options);
  return { valid: errors.length === 0, errors };
}

/**
 * Build a normalized, validated curve.
 * @returns {{ok:true, curve:object} | {ok:false, errors:Array}}
 */
export function createSpeedCurve(input, options = {}) {
  const curve = normalizeCurveInput(input);
  const errors = validateNormalized(curve, options);
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, curve };
}

/* ------------------------------------------------------------------ */
/* Presets (constant / accelerate / decelerate)                        */
/* ------------------------------------------------------------------ */

export const PRESET_NAMES = Object.freeze(['constant', 'accelerate', 'decelerate']);

function presetSegmentList(presetName, options) {
  const { sourceDuration } = options;
  const stepsOption = Number.isFinite(options.steps) ? Math.floor(options.steps) : 3;

  if (presetName === 'constant') {
    const speed = clampSpeed(Number.isFinite(options.speed) ? options.speed : 1);
    return [{ id: 'seg-0', start: 0, end: sourceDuration, speed: round6(speed), direction: 'forward', kind: 'speed' }];
  }

  const isAccel = presetName === 'accelerate';
  const startSpeed = clampSpeed(Number.isFinite(options.startSpeed) ? options.startSpeed : isAccel ? 1 : 2);
  const endSpeed = clampSpeed(Number.isFinite(options.endSpeed) ? options.endSpeed : isAccel ? 2 : 1);

  const steps = clamp(stepsOption, 1, Math.max(1, isInt(sourceDuration) ? sourceDuration : 1));
  const segments = [];
  for (let i = 0; i < steps; i++) {
    const start = i === 0 ? 0 : Math.round((i * sourceDuration) / steps);
    const end = i === steps - 1 ? sourceDuration : Math.round(((i + 1) * sourceDuration) / steps);
    const t = steps === 1 ? 0 : i / (steps - 1);
    const speed = round6(clampSpeed(startSpeed + (endSpeed - startSpeed) * t));
    segments.push({
      id: `seg-${i}`,
      start,
      end,
      speed,
      direction: 'forward',
      kind: 'speed',
    });
  }
  return segments;
}

/**
 * Create a curve from a preset: 'constant' | 'accelerate' | 'decelerate'.
 * Options: { sourceDuration, speed, startSpeed, endSpeed, steps, minSegmentFrames }
 */
export function createPresetCurve(presetName, options = {}) {
  if (!PRESET_NAMES.includes(presetName)) {
    return { ok: false, errors: [err('UNKNOWN_PRESET', 'unknown preset name', { presetName, allowed: [...PRESET_NAMES] })] };
  }
  const segments = presetSegmentList(presetName, options);
  return createSpeedCurve(
    { sourceDuration: options.sourceDuration, segments },
    { minSegmentFrames: options.minSegmentFrames ?? MIN_SEGMENT_FRAMES },
  );
}

/**
 * Replace a curve's segments using a preset, keeping sourceDuration.
 */
export function applyPreset(curve, presetName, options = {}) {
  return createPresetCurve(presetName, { ...options, sourceDuration: curve.sourceDuration });
}

/* ------------------------------------------------------------------ */
/* Time mapping (integration over segments)                            */
/* ------------------------------------------------------------------ */

/**
 * Compute per-segment timeline placement and total output length.
 */
export function buildLayout(curve) {
  let timeline = 0;
  const segments = curve.segments.map((seg, index) => {
    const timelineDuration = seg.kind === 'freeze' ? seg.duration : (seg.end - seg.start) / seg.speed;
    const entry = {
      ...seg,
      index,
      timelineStart: timeline,
      timelineEnd: timeline + timelineDuration,
      timelineDuration,
    };
    timeline += timelineDuration;
    return entry;
  });
  return {
    sourceDuration: curve.sourceDuration,
    timelineDuration: timeline,
    segments,
  };
}

/** Total output length in (fractional) timeline frames. */
export function getTimelineDuration(curve) {
  return buildLayout(curve).timelineDuration;
}

/** Integer timeline frame count (ceiling), minimum 1. */
export function getTimelineFrameCount(curve) {
  return Math.max(1, Math.ceil(getTimelineDuration(curve) - EPS));
}

/**
 * Map a source frame coordinate to a timeline frame coordinate.
 * Coordinates are continuous in [0, sourceDuration] / [0, timelineDuration].
 */
export function mapSourceToTimeline(curve, sourceFrame) {
  const layout = buildLayout(curve);
  const s = clamp(sourceFrame, 0, layout.sourceDuration);
  if (s >= layout.sourceDuration - EPS) {
    const last = layout.segments[layout.segments.length - 1];
    if (last && (last.kind === 'freeze' || last.direction === 'reverse')) return last.timelineStart;
    return layout.timelineDuration;
  }

  for (const seg of layout.segments) {
    if (s >= seg.start && s < seg.end) {
      if (seg.kind === 'freeze') return seg.timelineStart;
      if (seg.direction === 'reverse') {
        return seg.timelineStart + (seg.end - s) / seg.speed;
      }
      return seg.timelineStart + (s - seg.start) / seg.speed;
    }
  }
  return layout.timelineDuration;
}

/**
 * Map a timeline frame coordinate to a source frame coordinate.
 */
export function mapTimelineToSource(curve, timelineFrame) {
  const layout = buildLayout(curve);
  const t = clamp(timelineFrame, 0, layout.timelineDuration);
  if (t >= layout.timelineDuration - EPS) {
    const last = layout.segments[layout.segments.length - 1];
    if (!last) return layout.sourceDuration;
    if (last.kind === 'freeze' || last.direction === 'reverse') return last.start;
    return last.end;
  }

  for (const seg of layout.segments) {
    if (t >= seg.timelineStart && t < seg.timelineEnd) {
      if (seg.kind === 'freeze') return seg.start;
      if (seg.direction === 'reverse') {
        return seg.end - (t - seg.timelineStart) * seg.speed;
      }
      return seg.start + (t - seg.timelineStart) * seg.speed;
    }
  }
  return layout.sourceDuration;
}

/** Integer source frame index for a timeline frame coordinate (floor + clamp). */
export function mapTimelineToSourceFrame(curve, timelineFrame) {
  const duration = getTimelineDuration(curve);
  const t = clamp(timelineFrame, 0, Math.max(duration - EPS, 0));
  const source = mapTimelineToSource(curve, t);
  let frame = Math.floor(source + EPS);
  if (frame >= curve.sourceDuration) frame = curve.sourceDuration - 1;
  if (frame < 0) frame = 0;
  return frame;
}

/** Integer timeline frame index for a source frame coordinate (floor + clamp). */
export function mapSourceToTimelineFrame(curve, sourceFrame) {
  const duration = getTimelineDuration(curve);
  const t = mapSourceToTimeline(curve, sourceFrame);
  const frameCount = Math.max(1, Math.ceil(duration - EPS));
  return clamp(Math.floor(t + EPS), 0, frameCount - 1);
}

/* ------------------------------------------------------------------ */
/* UI state (handles, selection, coordinates)                          */
/* ------------------------------------------------------------------ */

/** Normalized log-scale Y: 0.1x -> 0, 1x -> 0.5, 10x -> 1, freeze (0) -> 0. */
export function speedToNormalizedY(speed) {
  if (!(speed > 0)) return 0;
  const s = clamp(speed, MIN_SPEED, MAX_SPEED);
  return round6(Math.log(s / MIN_SPEED) / Math.log(MAX_SPEED / MIN_SPEED));
}

export function normalizedYToSpeed(y) {
  const t = clamp(y, 0, 1);
  if (t <= 0) return MIN_SPEED;
  return round6(MIN_SPEED * Math.pow(MAX_SPEED / MIN_SPEED, t));
}

/**
 * Build view-model for the speed curve editor.
 * @returns {{handles:Array, segments:Array, selection:object, timelineDuration:number, timelineFrames:number}}
 */
export function computeUiState(curve, {
  selectedSegmentId = null,
  width = 100,
  height = 100,
  padding = 0,
} = {}) {
  const layout = buildLayout(curve);
  const usableW = Math.max(0, width - 2 * padding);
  const usableH = Math.max(0, height - 2 * padding);
  const toPixel = (x, y) => ({
    x: round6(padding + x * usableW),
    y: round6(padding + (1 - y) * usableH),
  });

  const handles = [];
  const segments = layout.segments.map((seg) => {
    const selected = selectedSegmentId !== null && seg.id === selectedSegmentId;
    const speed = seg.kind === 'freeze' ? 0 : seg.speed;
    const y = speedToNormalizedY(speed);
    const x0 = seg.start / layout.sourceDuration;
    const x1 = seg.end / layout.sourceDuration;
    const isFirst = seg.index === 0;
    const isLast = seg.index === layout.segments.length - 1;

    handles.push({
      id: `${seg.id}:start`,
      segmentId: seg.id,
      segmentIndex: seg.index,
      edge: 'start',
      sourceFrame: seg.start,
      timelineFrame: seg.timelineStart,
      speed,
      kind: seg.kind,
      direction: seg.direction,
      x: round6(x0),
      y,
      pixel: toPixel(x0, y),
      selected,
      locked: isFirst,
    });
    handles.push({
      id: `${seg.id}:end`,
      segmentId: seg.id,
      segmentIndex: seg.index,
      edge: 'end',
      sourceFrame: seg.end,
      timelineFrame: seg.timelineEnd,
      speed,
      kind: seg.kind,
      direction: seg.direction,
      x: round6(x1),
      y,
      pixel: toPixel(x1, y),
      selected,
      locked: isLast,
    });

    return {
      id: seg.id,
      index: seg.index,
      start: seg.start,
      end: seg.end,
      speed,
      kind: seg.kind,
      direction: seg.direction,
      duration: seg.duration,
      selected,
      timelineStart: seg.timelineStart,
      timelineEnd: seg.timelineEnd,
      timelineDuration: seg.timelineDuration,
      x0: round6(x0),
      x1: round6(x1),
      y,
    };
  });

  const selectedIndex = selectedSegmentId === null
    ? -1
    : layout.segments.findIndex((seg) => seg.id === selectedSegmentId);

  return {
    sourceDuration: layout.sourceDuration,
    timelineDuration: layout.timelineDuration,
    timelineFrames: getTimelineFrameCount(curve),
    selectedSegmentId,
    selection: {
      segmentId: selectedSegmentId,
      index: selectedIndex,
      exists: selectedIndex >= 0,
    },
    handles,
    segments,
  };
}

/* ------------------------------------------------------------------ */
/* Drag helpers (snapping, boundary moves, rejection reasons)          */
/* ------------------------------------------------------------------ */

/** Snap a speed multiplier to a drag step and clamp to 0.1..10. */
export function snapSpeedMultiplier(value, { step = 0.1, min = MIN_SPEED, max = MAX_SPEED } = {}) {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 0.1;
  const safeMin = Number.isFinite(min) ? min : MIN_SPEED;
  const safeMax = Number.isFinite(max) ? max : MAX_SPEED;
  if (!Number.isFinite(value)) return round6(clamp(safeMin, safeMin, safeMax));
  const snapped = Math.round(value / safeStep) * safeStep;
  return round6(clamp(snapped, safeMin, safeMax));
}

/** Discrete snap stops between min and max (inclusive multiples of step). */
export function getSnapStops({ step = 0.1, min = MIN_SPEED, max = MAX_SPEED } = {}) {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 0.1;
  const start = Math.ceil((min - EPS) / safeStep);
  const end = Math.floor((max + EPS) / safeStep);
  const stops = [];
  for (let k = start; k <= end; k++) {
    const value = round6(k * safeStep);
    if (value >= min - EPS && value <= max + EPS) stops.push(value);
  }
  return stops;
}

function failDrag(code, message, details = {}) {
  return { ok: false, reason: { code, message, ...details } };
}

/**
 * Drag a segment's speed multiplier (snapped).
 * @returns {{ok:true, curve:object, segmentIndex:number, speed:number, changed:boolean} | {ok:false, reason:object}}
 */
export function dragSegmentSpeed(curve, segmentIndex, rawSpeed, { step = 0.1, min = MIN_SPEED, max = MAX_SPEED } = {}) {
  const seg = curve.segments[segmentIndex];
  if (!seg) return failDrag('INVALID_SEGMENT_INDEX', 'segment index not found', { segmentIndex });
  if (seg.kind === 'freeze') {
    return failDrag('FREEZE_SEGMENT', 'freeze segments have no speed multiplier', { segmentIndex, segmentId: seg.id });
  }
  if (typeof rawSpeed !== 'number' || !Number.isFinite(rawSpeed)) {
    return failDrag('INVALID_SPEED', 'speed must be a finite number', { segmentIndex, rawSpeed });
  }
  const speed = snapSpeedMultiplier(rawSpeed, { step, min, max });
  const next = cloneCurve(curve);
  next.segments[segmentIndex].speed = speed;
  return { ok: true, curve: next, segmentIndex, speed, changed: speed !== seg.speed };
}

/**
 * Drag a shared boundary between segments. Keeps boundaries aligned and enforces min segment length.
 * @param {'start'|'end'} edge
 * @returns {{ok:true, curve:object, segmentIndex:number, edge:string, boundary:number} | {ok:false, reason:object}}
 */
export function dragSegmentBoundary(curve, segmentIndex, edge, newSourceFrame, { minSegmentFrames = MIN_SEGMENT_FRAMES } = {}) {
  const seg = curve.segments[segmentIndex];
  if (!seg) return failDrag('INVALID_SEGMENT_INDEX', 'segment index not found', { segmentIndex });
  if (edge !== 'start' && edge !== 'end') {
    return failDrag('INVALID_EDGE', "edge must be 'start' or 'end'", { segmentIndex, edge });
  }
  if (!isInt(newSourceFrame)) {
    return failDrag('NON_INTEGER_FRAME', 'boundary must be an integer source frame', { segmentIndex, edge, newSourceFrame });
  }
  if (newSourceFrame < 0 || newSourceFrame > curve.sourceDuration) {
    return failDrag('OUT_OF_RANGE', 'boundary is outside source duration', {
      segmentIndex, edge, newSourceFrame, sourceDuration: curve.sourceDuration,
    });
  }
  const minLen = isInt(minSegmentFrames) && minSegmentFrames >= 1 ? minSegmentFrames : MIN_SEGMENT_FRAMES;

  if (edge === 'start') {
    if (segmentIndex === 0) {
      if (newSourceFrame !== 0) {
        return failDrag('BOUNDARY_LOCKED', 'first segment start is locked to frame 0', { segmentIndex, edge, expected: 0, actual: newSourceFrame });
      }
      return { ok: true, curve: cloneCurve(curve), segmentIndex, edge, boundary: 0 };
    }
    const prev = curve.segments[segmentIndex - 1];
    const prevLen = newSourceFrame - prev.start;
    const segLen = seg.end - newSourceFrame;
    if (prevLen < minLen) {
      return failDrag('MIN_SEGMENT_LENGTH', 'previous segment would be too short', {
        segmentIndex: segmentIndex - 1,
        boundarySegmentIndex: segmentIndex,
        edge,
        boundary: newSourceFrame,
        actual: prevLen,
        required: minLen,
      });
    }
    if (segLen < minLen) {
      return failDrag('MIN_SEGMENT_LENGTH', 'segment would be too short', {
        segmentIndex,
        edge,
        boundary: newSourceFrame,
        actual: segLen,
        required: minLen,
      });
    }
    const next = cloneCurve(curve);
    next.segments[segmentIndex - 1].end = newSourceFrame;
    next.segments[segmentIndex].start = newSourceFrame;
    return { ok: true, curve: next, segmentIndex, edge, boundary: newSourceFrame };
  }

  // edge === 'end'
  if (segmentIndex === curve.segments.length - 1) {
    if (newSourceFrame !== curve.sourceDuration) {
      return failDrag('BOUNDARY_LOCKED', 'last segment end is locked to sourceDuration', {
        segmentIndex, edge, expected: curve.sourceDuration, actual: newSourceFrame,
      });
    }
    return { ok: true, curve: cloneCurve(curve), segmentIndex, edge, boundary: newSourceFrame };
  }
  const nextSeg = curve.segments[segmentIndex + 1];
  const segLen = newSourceFrame - seg.start;
  const nextLen = nextSeg.end - newSourceFrame;
  if (segLen < minLen) {
    return failDrag('MIN_SEGMENT_LENGTH', 'segment would be too short', {
      segmentIndex,
      edge,
      boundary: newSourceFrame,
      actual: segLen,
      required: minLen,
    });
  }
  if (nextLen < minLen) {
    return failDrag('MIN_SEGMENT_LENGTH', 'next segment would be too short', {
      segmentIndex: segmentIndex + 1,
      boundarySegmentIndex: segmentIndex,
      edge,
      boundary: newSourceFrame,
      actual: nextLen,
      required: minLen,
    });
  }
  const next = cloneCurve(curve);
  next.segments[segmentIndex].end = newSourceFrame;
  next.segments[segmentIndex + 1].start = newSourceFrame;
  return { ok: true, curve: next, segmentIndex, edge, boundary: newSourceFrame };
}

/**
 * Drag by handle id ("<segmentId>:start" | "<segmentId>:end").
 */
export function dragHandle(curve, handleId, newSourceFrame, options = {}) {
  const raw = String(handleId);
  const sep = raw.lastIndexOf(':');
  if (sep < 0) return failDrag('HANDLE_NOT_FOUND', 'handle id not found', { handleId });
  const segmentId = raw.slice(0, sep);
  const edge = raw.slice(sep + 1);
  const segmentIndex = curve.segments.findIndex((seg) => seg.id === segmentId);
  if (segmentIndex < 0) return failDrag('HANDLE_NOT_FOUND', 'handle id not found', { handleId });
  return dragSegmentBoundary(curve, segmentIndex, edge, newSourceFrame, options);
}

/* ------------------------------------------------------------------ */
/* Audio linkage rules                                                 */
/* ------------------------------------------------------------------ */

export const AUDIO_DEFAULTS = Object.freeze({
  pitchMode: 'auto', // 'auto' | 'preserve' | 'resample'
  toleranceFrames: 1,
  preserveSpeedMin: 0.25,
  preserveSpeedMax: 4,
  muteSpeedMin: 0.25,
  muteSpeedMax: 4,
});

/**
 * Resolve pitch handling, audio-length mismatch and mute recommendation for a speed curve.
 *
 * @param {object} curve
 * @param {object} [options]
 * @param {'auto'|'preserve'|'resample'} [options.pitchMode]
 * @param {{present?:boolean, timelineFrames?:number}|null} [options.audio] current linked audio clip
 * @returns {object} audio plan
 */
export function buildAudioPlan(curve, options = {}) {
  const pitchMode = options.pitchMode ?? AUDIO_DEFAULTS.pitchMode;
  if (!['auto', 'preserve', 'resample'].includes(pitchMode)) {
    throw new RangeError(`pitchMode must be 'auto', 'preserve' or 'resample' (got ${pitchMode})`);
  }
  const toleranceFrames = Number.isFinite(options.toleranceFrames) ? options.toleranceFrames : AUDIO_DEFAULTS.toleranceFrames;
  const preserveSpeedMin = options.preserveSpeedMin ?? AUDIO_DEFAULTS.preserveSpeedMin;
  const preserveSpeedMax = options.preserveSpeedMax ?? AUDIO_DEFAULTS.preserveSpeedMax;
  const muteSpeedMin = options.muteSpeedMin ?? AUDIO_DEFAULTS.muteSpeedMin;
  const muteSpeedMax = options.muteSpeedMax ?? AUDIO_DEFAULTS.muteSpeedMax;

  const layout = buildLayout(curve);
  const timelineDuration = layout.timelineDuration;
  const timelineFrames = getTimelineFrameCount(curve);

  const audio = options.audio && typeof options.audio === 'object' ? options.audio : null;
  const hasAudio = Boolean(audio && audio.present !== false);

  const freezeSegments = layout.segments.filter((seg) => seg.kind === 'freeze');
  const reverseSegments = layout.segments.filter((seg) => seg.direction === 'reverse');
  const hasFreeze = freezeSegments.length > 0;
  const hasReverse = reverseSegments.length > 0;
  const speedChanged = layout.segments.some((seg) => seg.kind === 'freeze' || seg.speed !== 1);
  const requiresProcessing = speedChanged || hasReverse;

  let effectivePitchMode;
  if (!hasAudio) effectivePitchMode = 'none';
  else if (pitchMode === 'preserve') effectivePitchMode = 'preserve';
  else if (pitchMode === 'resample') effectivePitchMode = 'resample';
  else effectivePitchMode = requiresProcessing ? 'preserve' : 'original';

  const pitchPreserved = effectivePitchMode === 'preserve' || effectivePitchMode === 'original';
  const requiresTimeStretch = hasAudio && effectivePitchMode === 'preserve' && requiresProcessing;

  const segments = layout.segments.map((seg) => {
    const isFreeze = seg.kind === 'freeze';
    const speed = isFreeze ? 0 : seg.speed;
    let pitchStrategy = 'none';
    if (hasAudio) {
      if (isFreeze) pitchStrategy = 'mute';
      else if (effectivePitchMode === 'preserve') pitchStrategy = 'preserve';
      else if (effectivePitchMode === 'resample') pitchStrategy = 'resample';
      else pitchStrategy = 'original';
    }
    return {
      id: seg.id,
      index: seg.index,
      start: seg.start,
      end: seg.end,
      speed,
      kind: seg.kind,
      direction: seg.direction,
      timelineStart: seg.timelineStart,
      timelineEnd: seg.timelineEnd,
      timelineDuration: seg.timelineDuration,
      pitchStrategy,
      speedInPreserveRange: isFreeze ? false : speed >= preserveSpeedMin && speed <= preserveSpeedMax,
    };
  });

  const mismatch = {
    checked: false,
    expectedFrames: timelineFrames,
    expectedDuration: timelineDuration,
    actualFrames: null,
    deltaFrames: null,
    toleranceFrames,
    matched: null,
    kind: 'unchecked',
  };
  if (hasAudio && Number.isFinite(audio.timelineFrames)) {
    const actualFrames = audio.timelineFrames;
    const deltaFrames = actualFrames - timelineFrames;
    let kind = 'match';
    if (deltaFrames > toleranceFrames) kind = 'audio-longer';
    else if (deltaFrames < -toleranceFrames) kind = 'audio-shorter';
    Object.assign(mismatch, {
      checked: true,
      actualFrames,
      deltaFrames,
      matched: kind === 'match',
      kind,
    });
  }

  const muteReasons = [];
  const muteSegmentIndices = new Set();
  const warnings = [];

  if (hasAudio) {
    for (const seg of layout.segments) {
      if (seg.kind === 'freeze') {
        muteSegmentIndices.add(seg.index);
        muteReasons.push({
          code: 'FREEZE_SEGMENT',
          segmentIndex: seg.index,
          segmentId: seg.id,
          message: 'freeze segment has no continuous source audio; mute that segment',
        });
      } else if (seg.speed < muteSpeedMin) {
        muteSegmentIndices.add(seg.index);
        muteReasons.push({
          code: 'EXTREME_SLOW_SPEED',
          segmentIndex: seg.index,
          segmentId: seg.id,
          speed: seg.speed,
          threshold: muteSpeedMin,
          message: 'speed is below muteSpeedMin; time-stretch artifacts likely',
        });
      } else if (seg.speed > muteSpeedMax) {
        muteSegmentIndices.add(seg.index);
        muteReasons.push({
          code: 'EXTREME_FAST_SPEED',
          segmentIndex: seg.index,
          segmentId: seg.id,
          speed: seg.speed,
          threshold: muteSpeedMax,
          message: 'speed is above muteSpeedMax; time-stretch artifacts likely',
        });
      }
      if (seg.kind !== 'freeze' && effectivePitchMode === 'preserve'
        && (seg.speed < preserveSpeedMin || seg.speed > preserveSpeedMax)) {
        warnings.push({
          code: 'PITCH_PRESERVE_OUT_OF_RANGE',
          segmentIndex: seg.index,
          segmentId: seg.id,
          speed: seg.speed,
          message: 'speed is outside preserve range; pitch-preserving stretch quality may degrade',
        });
      }
    }
    if (mismatch.checked && !mismatch.matched) {
      muteReasons.push({
        code: 'AUDIO_LENGTH_MISMATCH',
        message: 'audio timeline length differs from video timeline; re-sync or mute',
        deltaFrames: mismatch.deltaFrames,
        toleranceFrames,
        kind: mismatch.kind,
      });
    }
    if (hasReverse) {
      warnings.push({
        code: 'REVERSE_AUDIO',
        message: 'reverse segment requires reversed audio processing',
        segmentIndices: reverseSegments.map((seg) => seg.index),
      });
    }
  }

  return {
    hasAudio,
    pitchModeRequested: pitchMode,
    effectivePitchMode,
    pitchPreserved,
    requiresTimeStretch,
    speedChanged,
    hasFreeze,
    hasReverse,
    timelineDuration,
    timelineFrames,
    mismatch,
    muteRecommended: hasAudio && muteReasons.length > 0,
    muteReasons,
    muteSegmentIndices: [...muteSegmentIndices].sort((a, b) => a - b),
    warnings,
    segments,
  };
}
