// MontaCut clip duration numeric direct input: pure parsing + state module.
// No DOM, no I/O, no platform APIs. Times are stored in seconds, all interval
// math is done on integer frames derived from the injected fps.

export const CLIP_DURATION_INPUT_VERSION = 1;
export const DEFAULT_FPS = 30;

export const DURATION_INPUT_FORMATS = Object.freeze({
  AUTO: 'auto',
  SECONDS: 'seconds',
  FRAMES: 'frames',
  TIMECODE: 'timecode',
});

export const DURATION_INPUT_REASONS = Object.freeze({
  INVALID_FPS: 'INVALID_FPS',
  INVALID_FORMAT: 'INVALID_FORMAT',
  INVALID_INPUT_TYPE: 'INVALID_INPUT_TYPE',
  EMPTY_INPUT: 'EMPTY_INPUT',
  NOT_A_NUMBER: 'NOT_A_NUMBER',
  NON_FINITE: 'NON_FINITE',
  NEGATIVE_VALUE: 'NEGATIVE_VALUE',
  INVALID_FRAME_COUNT: 'INVALID_FRAME_COUNT',
  INVALID_TIMECODE: 'INVALID_TIMECODE',
  FRAME_OUT_OF_RANGE: 'FRAME_OUT_OF_RANGE',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
});

export const ANCHOR_MODES = Object.freeze({
  START: 'start', // 시작점 고정: timeline start + source in fixed
  END: 'end', // 끝점 고정: timeline end + source out fixed
});

export const OVERLAP_POLICIES = Object.freeze({
  KEEP_GAP: 'keep-gap', // 뒤 클립 고정, 겹치면 차단(덮어쓰기 금지)
  PUSH: 'push', // 뒤 클립을 같은 delta만큼 밀어 간격 유지
});

export const DURATION_BLOCK_REASONS = Object.freeze({
  INVALID_COMMAND: 'INVALID_COMMAND',
  UNKNOWN_COMMAND: 'UNKNOWN_COMMAND',
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_ANCHOR_MODE: 'INVALID_ANCHOR_MODE',
  INVALID_OVERLAP_POLICY: 'INVALID_OVERLAP_POLICY',
  CLIP_NOT_FOUND: 'CLIP_NOT_FOUND',
  LOCKED_CLIP: 'LOCKED_CLIP',
  LOCKED_TRACK: 'LOCKED_TRACK',
  OVERLAP: 'OVERLAP',
  NEGATIVE_START: 'NEGATIVE_START',
  NOTHING_TO_UNDO: 'NOTHING_TO_UNDO',
  INVALID_BATCH: 'INVALID_BATCH',
  INVALID_SELECTION: 'INVALID_SELECTION',
  INVALID_RECIPE: 'INVALID_RECIPE',
});

export const CLAMP_REASONS = Object.freeze({
  MIN_DURATION: 'MIN_DURATION',
  SOURCE_RANGE: 'SOURCE_RANGE',
  TIMELINE_START: 'TIMELINE_START',
});

const EPS = 1e-9;
const MAX_SAFE_FRAMES = Number.MAX_SAFE_INTEGER;
const FORMAT_VALUES = new Set(Object.values(DURATION_INPUT_FORMATS));
const ANCHOR_VALUES = new Set(Object.values(ANCHOR_MODES));
const POLICY_VALUES = new Set(Object.values(OVERLAP_POLICIES));

const NUMERIC_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const FRAMES_SUFFIX_RE = /^([+-]?\d+)\s*(?:f|fr|frame|frames)$/i;
const FRAMES_EXPLICIT_RE = /^([+-]?\d+)\s*(?:f|fr|frame|frames)?$/i;
const SECONDS_SUFFIX_RE =
  /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(?:s|sec|secs|second|seconds)$/i;
const SECONDS_EXPLICIT_RE =
  /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(?:s|sec|secs|second|seconds)?$/i;
const TIMECODE_RE = /^(\d+):(\d{2}):(\d{2}):(\d{2})$/;

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isValidId = (value) =>
  (typeof value === 'string' && value.length > 0) ||
  (typeof value === 'number' && Number.isFinite(value));
const toFrames = (seconds, fps) => Math.round(seconds * fps);
const fromFrames = (frames, fps) => frames / fps;
const nominalFps = (fps) => Math.max(1, Math.round(fps));

function blocked(code, message, details = {}) {
  return Object.freeze({ code, message, ...details });
}

function isValidFps(fps) {
  return isFiniteNumber(fps) && fps > 0;
}

// ---------------------------------------------------------------------------
// Input parsing
// ---------------------------------------------------------------------------

function parseFailure(reason, message, base) {
  return {
    ok: false,
    reason,
    message,
    format: base.format ?? null,
    input: base.input,
    fps: base.fps ?? null,
    frames: null,
    seconds: null,
    timecode: null,
    normalized: null,
  };
}

function parseSuccess(format, frames, base, extra = {}) {
  const fps = base.fps;
  const seconds = fromFrames(frames, fps);
  const timecode = formatDurationTimecode(frames, fps);
  let normalized;
  if (format === DURATION_INPUT_FORMATS.FRAMES) {
    normalized = `${frames}f`;
  } else if (format === DURATION_INPUT_FORMATS.TIMECODE) {
    normalized = timecode;
  } else {
    normalized = `${String(seconds)}s`;
  }
  return {
    ok: true,
    reason: null,
    message: null,
    format,
    input: base.input,
    fps,
    frames,
    seconds,
    timecode,
    normalized,
    ...extra,
  };
}

function parseSecondsValue(value, fps) {
  if (!isFiniteNumber(value)) {
    return { ok: false, reason: DURATION_INPUT_REASONS.NON_FINITE };
  }
  if (value < 0) {
    return { ok: false, reason: DURATION_INPUT_REASONS.NEGATIVE_VALUE };
  }
  const frames = Math.round(value * fps);
  if (!Number.isSafeInteger(frames) || frames > MAX_SAFE_FRAMES) {
    return { ok: false, reason: DURATION_INPUT_REASONS.OUT_OF_RANGE };
  }
  return {
    ok: true,
    frames,
    snapped: Math.abs(fromFrames(frames, fps) - value) > EPS,
  };
}

function parseFramesValue(value) {
  if (!isFiniteNumber(value)) {
    return { ok: false, reason: DURATION_INPUT_REASONS.NON_FINITE };
  }
  if (!Number.isInteger(value)) {
    return { ok: false, reason: DURATION_INPUT_REASONS.INVALID_FRAME_COUNT };
  }
  if (value < 0) {
    return { ok: false, reason: DURATION_INPUT_REASONS.NEGATIVE_VALUE };
  }
  if (!Number.isSafeInteger(value) || value > MAX_SAFE_FRAMES) {
    return { ok: false, reason: DURATION_INPUT_REASONS.OUT_OF_RANGE };
  }
  return { ok: true, frames: value };
}

function parseSecondsText(text, fps, explicit) {
  const re = explicit ? SECONDS_EXPLICIT_RE : SECONDS_SUFFIX_RE;
  const match = re.exec(text);
  if (!match) {
    if (NUMERIC_RE.test(text)) {
      return parseSecondsValue(Number(text), fps);
    }
    return { ok: false, reason: DURATION_INPUT_REASONS.NOT_A_NUMBER };
  }
  return parseSecondsValue(Number(match[1]), fps);
}

function parseFramesText(text, explicit) {
  const re = explicit ? FRAMES_EXPLICIT_RE : FRAMES_SUFFIX_RE;
  const match = re.exec(text);
  if (!match) {
    if (NUMERIC_RE.test(text)) {
      const asNumber = Number(text);
      if (Number.isFinite(asNumber) && !Number.isInteger(asNumber)) {
        return { ok: false, reason: DURATION_INPUT_REASONS.INVALID_FRAME_COUNT };
      }
    }
    return { ok: false, reason: DURATION_INPUT_REASONS.NOT_A_NUMBER };
  }
  return parseFramesValue(Number(match[1]));
}

function parseTimecodeText(text, fps) {
  const trimmed = text.trim();
  const match = TIMECODE_RE.exec(trimmed);
  if (!match) {
    return { ok: false, reason: DURATION_INPUT_REASONS.INVALID_TIMECODE };
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const framesPart = Number(match[4]);
  if (minutes >= 60 || seconds >= 60) {
    return { ok: false, reason: DURATION_INPUT_REASONS.INVALID_TIMECODE };
  }
  const base = nominalFps(fps);
  if (framesPart >= base) {
    return { ok: false, reason: DURATION_INPUT_REASONS.FRAME_OUT_OF_RANGE };
  }
  const totalFrames = (hours * 3600 + minutes * 60 + seconds) * base + framesPart;
  if (!Number.isSafeInteger(totalFrames) || totalFrames > MAX_SAFE_FRAMES) {
    return { ok: false, reason: DURATION_INPUT_REASONS.OUT_OF_RANGE };
  }
  return { ok: true, frames: totalFrames };
}

/** Format non-negative integer frames as HH:MM:SS:FF. */
export function formatDurationTimecode(frames, fps = DEFAULT_FPS) {
  if (!isValidFps(fps)) {
    throw new RangeError('fps must be a finite number > 0');
  }
  if (!Number.isInteger(frames) || frames < 0) {
    throw new RangeError('frames must be a non-negative integer');
  }
  const base = nominalFps(fps);
  const ff = frames % base;
  const totalSeconds = Math.floor(frames / base);
  const ss = totalSeconds % 60;
  const mm = Math.floor(totalSeconds / 60) % 60;
  const hh = Math.floor(totalSeconds / 3600);
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

/**
 * Parse a numeric duration input.
 * Auto mode: "1.5"/"1.5s" = seconds, "45f" = frames, "00:00:01:15" = timecode.
 * Explicit `options.format` = 'seconds' | 'frames' | 'timecode'.
 * Never throws for bad user input; returns { ok, reason, message, ... }.
 */
export function parseDurationInput(input, options = {}) {
  const opts = options === undefined ? {} : options;
  if (!isPlainObject(opts)) {
    return parseFailure(
      DURATION_INPUT_REASONS.INVALID_FORMAT,
      'options must be a plain object',
      { input, fps: null, format: null },
    );
  }
  const fps = opts.fps === undefined ? DEFAULT_FPS : opts.fps;
  if (!isValidFps(fps)) {
    return parseFailure(
      DURATION_INPUT_REASONS.INVALID_FPS,
      `fps must be a finite number > 0: ${String(fps)}`,
      { input, fps, format: opts.format ?? null },
    );
  }
  const requestedFormat =
    opts.format === undefined ? DURATION_INPUT_FORMATS.AUTO : opts.format;
  if (!FORMAT_VALUES.has(requestedFormat)) {
    return parseFailure(
      DURATION_INPUT_REASONS.INVALID_FORMAT,
      `unknown duration input format: ${String(requestedFormat)}`,
      { input, fps, format: requestedFormat },
    );
  }

  const base = { input, fps, format: requestedFormat };
  let format = requestedFormat;
  let parsed;

  if (requestedFormat === DURATION_INPUT_FORMATS.TIMECODE) {
    if (typeof input !== 'string') {
      return parseFailure(
        DURATION_INPUT_REASONS.INVALID_INPUT_TYPE,
        'timecode input must be a string',
        base,
      );
    }
    if (input.trim() === '') {
      return parseFailure(
        DURATION_INPUT_REASONS.EMPTY_INPUT,
        'duration input is empty',
        base,
      );
    }
    parsed = parseTimecodeText(input, fps);
  } else if (requestedFormat === DURATION_INPUT_FORMATS.FRAMES) {
    if (typeof input === 'number') {
      parsed = parseFramesValue(input);
    } else if (typeof input === 'string') {
      const text = input.trim();
      if (text === '') {
        return parseFailure(
          DURATION_INPUT_REASONS.EMPTY_INPUT,
          'duration input is empty',
          base,
        );
      }
      parsed = parseFramesText(text, true);
    } else {
      return parseFailure(
        DURATION_INPUT_REASONS.INVALID_INPUT_TYPE,
        'frame input must be a number or string',
        base,
      );
    }
  } else if (requestedFormat === DURATION_INPUT_FORMATS.SECONDS) {
    if (typeof input === 'number') {
      parsed = parseSecondsValue(input, fps);
    } else if (typeof input === 'string') {
      const text = input.trim();
      if (text === '') {
        return parseFailure(
          DURATION_INPUT_REASONS.EMPTY_INPUT,
          'duration input is empty',
          base,
        );
      }
      parsed = parseSecondsText(text, fps, true);
    } else {
      return parseFailure(
        DURATION_INPUT_REASONS.INVALID_INPUT_TYPE,
        'seconds input must be a number or string',
        base,
      );
    }
  } else {
    // auto
    if (typeof input === 'number') {
      format = DURATION_INPUT_FORMATS.SECONDS;
      parsed = parseSecondsValue(input, fps);
    } else if (typeof input === 'string') {
      const text = input.trim();
      if (text === '') {
        return parseFailure(
          DURATION_INPUT_REASONS.EMPTY_INPUT,
          'duration input is empty',
          base,
        );
      }
      if (text.includes(':')) {
        format = DURATION_INPUT_FORMATS.TIMECODE;
        parsed = parseTimecodeText(text, fps);
      } else if (FRAMES_SUFFIX_RE.test(text)) {
        format = DURATION_INPUT_FORMATS.FRAMES;
        parsed = parseFramesText(text, false);
      } else if (SECONDS_SUFFIX_RE.test(text)) {
        format = DURATION_INPUT_FORMATS.SECONDS;
        parsed = parseSecondsText(text, fps, false);
      } else if (NUMERIC_RE.test(text)) {
        format = DURATION_INPUT_FORMATS.SECONDS;
        parsed = parseSecondsText(text, fps, false);
      } else {
        return parseFailure(
          DURATION_INPUT_REASONS.NOT_A_NUMBER,
          `unrecognized duration input: ${JSON.stringify(input)}`,
          { ...base, format: null },
        );
      }
    } else {
      return parseFailure(
        DURATION_INPUT_REASONS.INVALID_INPUT_TYPE,
        'duration input must be a number or string',
        base,
      );
    }
  }

  if (!parsed.ok) {
    const formatForFailure =
      requestedFormat === DURATION_INPUT_FORMATS.AUTO ? format : requestedFormat;
    return parseFailure(parsed.reason, parsed.message ?? `invalid duration input (${parsed.reason})`, {
      ...base,
      format: formatForFailure,
    });
  }

  const extra = {};
  if (format === DURATION_INPUT_FORMATS.SECONDS && parsed.snapped !== undefined) {
    extra.snapped = parsed.snapped;
  }
  return parseSuccess(format, parsed.frames, { ...base, format }, extra);
}

// ---------------------------------------------------------------------------
// State model
// ---------------------------------------------------------------------------

function cloneClip(clip) {
  return { ...clip };
}

function cloneTracks(tracks) {
  return tracks.map((track) => ({
    id: track.id,
    locked: track.locked,
    clips: track.clips.map(cloneClip),
  }));
}

function cloneChange(change) {
  return change === null || change === undefined ? null : structuredClone(change);
}

function cloneHistoryEntry(entry) {
  return {
    ...entry,
    change: cloneChange(entry.change),
    before: entry.before
      ? {
          anchorMode: entry.before.anchorMode,
          overlapPolicy: entry.before.overlapPolicy,
          tracks: cloneTracks(entry.before.tracks),
        }
      : null,
    after: entry.after
      ? {
          anchorMode: entry.after.anchorMode,
          overlapPolicy: entry.after.overlapPolicy,
          tracks: cloneTracks(entry.after.tracks),
        }
      : null,
  };
}

function snapshot(state) {
  return {
    anchorMode: state.anchorMode,
    overlapPolicy: state.overlapPolicy,
    tracks: cloneTracks(state.tracks),
  };
}

function normalizeClip(raw, fps, index) {
  if (!isPlainObject(raw)) {
    throw new TypeError(`clip at index ${index} must be a plain object`);
  }
  if (!isValidId(raw.id)) {
    throw new TypeError(`clip at index ${index} must have a non-empty string/number id`);
  }
  if (!isFiniteNumber(raw.start) || raw.start < 0) {
    throw new RangeError(`clip ${raw.id} start must be a finite number >= 0`);
  }
  if (!isFiniteNumber(raw.duration) || raw.duration <= 0) {
    throw new RangeError(`clip ${raw.id} duration must be a finite number > 0`);
  }
  const sourceStart = raw.sourceStart === undefined ? 0 : raw.sourceStart;
  if (!isFiniteNumber(sourceStart) || sourceStart < 0) {
    throw new RangeError(`clip ${raw.id} sourceStart must be a finite number >= 0`);
  }
  const startFrames = Math.max(0, toFrames(raw.start, fps));
  const durationFrames = Math.max(1, toFrames(raw.duration, fps));
  const sourceStartFrames = Math.max(0, toFrames(sourceStart, fps));
  const sourceDurationFrames =
    raw.sourceDuration === undefined
      ? sourceStartFrames + durationFrames
      : Math.max(1, toFrames(raw.sourceDuration, fps));
  if (!isFiniteNumber(raw.sourceDuration) && raw.sourceDuration !== undefined) {
    throw new RangeError(`clip ${raw.id} sourceDuration must be a finite number`);
  }
  if (sourceStartFrames + durationFrames > sourceDurationFrames) {
    throw new RangeError(
      `clip ${raw.id} source range exceeds sourceDuration (${sourceStartFrames}+${durationFrames} > ${sourceDurationFrames} frames)`,
    );
  }
  if (raw.locked !== undefined && typeof raw.locked !== 'boolean') {
    throw new TypeError(`clip ${raw.id} locked must be boolean`);
  }
  return {
    id: raw.id,
    start: fromFrames(startFrames, fps),
    duration: fromFrames(durationFrames, fps),
    sourceStart: fromFrames(sourceStartFrames, fps),
    sourceDuration: fromFrames(sourceDurationFrames, fps),
    locked: raw.locked === true,
  };
}

function normalizeTracks(rawTracks, fps) {
  if (!Array.isArray(rawTracks)) {
    throw new TypeError('tracks must be an array');
  }
  const seenTrackIds = new Set();
  const seenClipIds = new Set();
  return rawTracks.map((rawTrack, trackIndex) => {
    if (!isPlainObject(rawTrack)) {
      throw new TypeError(`track at index ${trackIndex} must be a plain object`);
    }
    if (!isValidId(rawTrack.id)) {
      throw new TypeError(`track at index ${trackIndex} must have a valid id`);
    }
    if (seenTrackIds.has(rawTrack.id)) {
      throw new RangeError(`duplicate track id: ${rawTrack.id}`);
    }
    seenTrackIds.add(rawTrack.id);
    if (rawTrack.locked !== undefined && typeof rawTrack.locked !== 'boolean') {
      throw new TypeError(`track ${rawTrack.id} locked must be boolean`);
    }
    if (rawTrack.clips !== undefined && !Array.isArray(rawTrack.clips)) {
      throw new TypeError(`track ${rawTrack.id} clips must be an array`);
    }
    const clips = (rawTrack.clips ?? []).map((rawClip, clipIndex) => {
      const clip = normalizeClip(rawClip, fps, clipIndex);
      if (seenClipIds.has(clip.id)) {
        throw new RangeError(`duplicate clip id: ${clip.id}`);
      }
      seenClipIds.add(clip.id);
      return clip;
    });
    clips.sort((a, b) => a.start - b.start || String(a.id).localeCompare(String(b.id)));
    return { id: rawTrack.id, locked: rawTrack.locked === true, clips };
  });
}

function normalizeSnapshot(raw, fps) {
  if (!isPlainObject(raw)) {
    throw new TypeError('history snapshot must be a plain object');
  }
  const anchorMode = raw.anchorMode === undefined ? ANCHOR_MODES.START : raw.anchorMode;
  if (!ANCHOR_VALUES.has(anchorMode)) {
    throw new RangeError(`unknown anchor mode: ${String(anchorMode)}`);
  }
  const overlapPolicy =
    raw.overlapPolicy === undefined ? OVERLAP_POLICIES.KEEP_GAP : raw.overlapPolicy;
  if (!POLICY_VALUES.has(overlapPolicy)) {
    throw new RangeError(`unknown overlap policy: ${String(overlapPolicy)}`);
  }
  return {
    anchorMode,
    overlapPolicy,
    tracks: normalizeTracks(raw.tracks ?? [], fps),
  };
}

function normalizeHistory(rawHistory, fps) {
  if (rawHistory === undefined) return [];
  if (!Array.isArray(rawHistory)) {
    throw new TypeError('history must be an array');
  }
  return rawHistory.map((entry) => {
    if (!isPlainObject(entry)) throw new TypeError('history entry must be an object');
    if (!isPlainObject(entry.before) || !isPlainObject(entry.after)) {
      throw new TypeError('history entry must have before/after snapshots');
    }
    return {
      type: entry.type ?? null,
      clipId: entry.clipId ?? null,
      before: normalizeSnapshot(entry.before, fps),
      after: normalizeSnapshot(entry.after, fps),
      change: entry.change === undefined ? null : structuredClone(entry.change),
    };
  });
}

/** Create a normalized clip-duration input state. */
export function createClipDurationState(initial = {}) {
  if (!isPlainObject(initial)) {
    throw new TypeError('state must be a plain object');
  }
  const fps = initial.fps === undefined ? DEFAULT_FPS : initial.fps;
  if (!isValidFps(fps)) {
    throw new RangeError('fps must be a finite number > 0');
  }
  const anchorMode = initial.anchorMode === undefined ? ANCHOR_MODES.START : initial.anchorMode;
  if (!ANCHOR_VALUES.has(anchorMode)) {
    throw new RangeError(`anchorMode must be one of ${[...ANCHOR_VALUES].join(', ')}`);
  }
  const overlapPolicy =
    initial.overlapPolicy === undefined ? OVERLAP_POLICIES.KEEP_GAP : initial.overlapPolicy;
  if (!POLICY_VALUES.has(overlapPolicy)) {
    throw new RangeError(`overlapPolicy must be one of ${[...POLICY_VALUES].join(', ')}`);
  }
  return {
    version: CLIP_DURATION_INPUT_VERSION,
    fps,
    anchorMode,
    overlapPolicy,
    tracks: normalizeTracks(initial.tracks ?? [], fps),
    history: normalizeHistory(initial.history, fps),
  };
}

export function normalizeClipDurationState(state) {
  return createClipDurationState(state);
}

export function getDurationTrack(state, trackId) {
  return state.tracks.find((track) => track.id === trackId) ?? null;
}

export function getDurationClip(state, clipId) {
  for (const track of state.tracks) {
    const index = track.clips.findIndex((clip) => clip.id === clipId);
    if (index !== -1) {
      return { track, clip: track.clips[index], index };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Interval math
// ---------------------------------------------------------------------------

function intervalInfo(startFrames, durationFrames, sourceStartFrames, fps) {
  const sourceEndFrames = sourceStartFrames + durationFrames;
  const endFrames = startFrames + durationFrames;
  return {
    startFrames,
    durationFrames,
    sourceStartFrames,
    sourceEndFrames,
    endFrames,
    start: fromFrames(startFrames, fps),
    duration: fromFrames(durationFrames, fps),
    sourceStart: fromFrames(sourceStartFrames, fps),
    sourceEnd: fromFrames(sourceEndFrames, fps),
    end: fromFrames(endFrames, fps),
  };
}

function computeClampedInterval({
  anchorMode,
  requestedFrames,
  startFrames,
  durationFrames,
  sourceStartFrames,
  sourceDurationFrames,
}) {
  const endFrames = startFrames + durationFrames;
  const sourceEndFrames = sourceStartFrames + durationFrames;
  const reasons = [];
  const addReason = (reason) => {
    if (!reasons.includes(reason)) reasons.push(reason);
  };
  if (requestedFrames < 1) addReason(CLAMP_REASONS.MIN_DURATION);

  let maxFrames;
  if (anchorMode === ANCHOR_MODES.START) {
    maxFrames = sourceDurationFrames - sourceStartFrames;
    if (requestedFrames > maxFrames) addReason(CLAMP_REASONS.SOURCE_RANGE);
  } else {
    const timelineMax = endFrames;
    const sourceMax = sourceEndFrames;
    maxFrames = Math.min(timelineMax, sourceMax);
    if (requestedFrames > maxFrames) {
      if (maxFrames === sourceMax) addReason(CLAMP_REASONS.SOURCE_RANGE);
      if (maxFrames === timelineMax) addReason(CLAMP_REASONS.TIMELINE_START);
    }
  }
  const appliedFrames = Math.min(Math.max(requestedFrames, 1), maxFrames);
  let nextStartFrames;
  let nextSourceStartFrames;
  if (anchorMode === ANCHOR_MODES.START) {
    nextStartFrames = startFrames;
    nextSourceStartFrames = sourceStartFrames;
  } else {
    nextStartFrames = endFrames - appliedFrames;
    nextSourceStartFrames = sourceEndFrames - appliedFrames;
  }
  return {
    appliedFrames,
    nextStartFrames,
    nextSourceStartFrames,
    maxFrames,
    clamped: reasons.length > 0,
    reasons,
  };
}

function findOverlaps(tracks, fps) {
  const overlaps = [];
  for (const track of tracks) {
    const sorted = track.clips
      .map((clip) => {
        const startFrames = toFrames(clip.start, fps);
        const durationFrames = Math.max(1, toFrames(clip.duration, fps));
        return { clip, startFrames, endFrames: startFrames + durationFrames };
      })
      .sort(
        (a, b) =>
          a.startFrames - b.startFrames || String(a.clip.id).localeCompare(String(b.clip.id)),
      );
    let prev = null;
    for (const current of sorted) {
      if (prev && current.startFrames < prev.endFrames) {
        const overlapStartFrames = current.startFrames;
        const overlapEndFrames = Math.min(prev.endFrames, current.endFrames);
        overlaps.push({
          trackId: track.id,
          clipIds: [prev.clip.id, current.clip.id],
          overlapStartFrames,
          overlapEndFrames,
          overlapFrames: Math.max(0, overlapEndFrames - overlapStartFrames),
          overlapStart: fromFrames(overlapStartFrames, fps),
          overlapEnd: fromFrames(overlapEndFrames, fps),
          overlapSeconds: fromFrames(Math.max(0, overlapEndFrames - overlapStartFrames), fps),
        });
      }
      if (!prev || current.endFrames > prev.endFrames) prev = current;
    }
  }
  return overlaps;
}

function resolveCommandInput(command) {
  if (Object.prototype.hasOwnProperty.call(command, 'input')) {
    return { input: command.input, format: command.format };
  }
  if (Object.prototype.hasOwnProperty.call(command, 'frames')) {
    return { input: command.frames, format: DURATION_INPUT_FORMATS.FRAMES };
  }
  if (Object.prototype.hasOwnProperty.call(command, 'seconds')) {
    return { input: command.seconds, format: DURATION_INPUT_FORMATS.SECONDS };
  }
  return { input: command.input, format: command.format };
}

function buildGapInfo(nextClip, targetEndFrames, fps) {
  if (!nextClip) return null;
  const frames = toFrames(nextClip.start, fps) - targetEndFrames;
  return { clipId: nextClip.id, frames, seconds: fromFrames(frames, fps) };
}

/**
 * Pure planning step for a single clip duration change. Returns the candidate
 * state plus detailed clamp / push / overlap information without touching
 * history.
 */
export function planClipDurationChange(state, command) {
  if (!isPlainObject(command)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(DURATION_BLOCK_REASONS.INVALID_COMMAND, 'command must be a plain object'),
      change: null,
      nextState: state,
    };
  }
  const anchorMode = command.anchorMode === undefined ? state.anchorMode : command.anchorMode;
  if (!ANCHOR_VALUES.has(anchorMode)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        DURATION_BLOCK_REASONS.INVALID_ANCHOR_MODE,
        `unknown anchor mode: ${String(anchorMode)}`,
        { anchorMode },
      ),
      change: null,
      nextState: state,
    };
  }
  const overlapPolicy =
    command.overlapPolicy === undefined ? state.overlapPolicy : command.overlapPolicy;
  if (!POLICY_VALUES.has(overlapPolicy)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        DURATION_BLOCK_REASONS.INVALID_OVERLAP_POLICY,
        `unknown overlap policy: ${String(overlapPolicy)}`,
        { overlapPolicy },
      ),
      change: null,
      nextState: state,
    };
  }

  const resolved = resolveCommandInput(command);
  const parsed = parseDurationInput(resolved.input, {
    fps: state.fps,
    format: resolved.format,
  });
  if (!parsed.ok) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        DURATION_BLOCK_REASONS.INVALID_INPUT,
        parsed.message ?? 'invalid duration input',
        {
          reason: parsed.reason,
          input: resolved.input,
          format: resolved.format ?? DURATION_INPUT_FORMATS.AUTO,
        },
      ),
      change: null,
      nextState: state,
    };
  }

  const found = getDurationClip(state, command.clipId);
  if (!found) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        DURATION_BLOCK_REASONS.CLIP_NOT_FOUND,
        `clip not found: ${String(command.clipId)}`,
        { clipId: command.clipId },
      ),
      change: null,
      nextState: state,
    };
  }
  const { track: targetTrack, clip: targetClip, index: targetIndex } = found;
  if (targetClip.locked) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        DURATION_BLOCK_REASONS.LOCKED_CLIP,
        `clip is locked: ${targetClip.id}`,
        { clipId: targetClip.id, trackId: targetTrack.id },
      ),
      change: null,
      nextState: state,
    };
  }
  if (targetTrack.locked) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        DURATION_BLOCK_REASONS.LOCKED_TRACK,
        `track is locked: ${targetTrack.id}`,
        { clipId: targetClip.id, trackId: targetTrack.id },
      ),
      change: null,
      nextState: state,
    };
  }

  const fps = state.fps;
  const startFrames = toFrames(targetClip.start, fps);
  const durationFrames = toFrames(targetClip.duration, fps);
  const sourceStartFrames = toFrames(targetClip.sourceStart, fps);
  const sourceDurationFrames = toFrames(targetClip.sourceDuration, fps);
  const oldEndFrames = startFrames + durationFrames;
  const oldSourceEndFrames = sourceStartFrames + durationFrames;

  const clamp = computeClampedInterval({
    anchorMode,
    requestedFrames: parsed.frames,
    startFrames,
    durationFrames,
    sourceStartFrames,
    sourceDurationFrames,
  });
  const newDurationFrames = clamp.appliedFrames;
  const newStartFrames = clamp.nextStartFrames;
  const newSourceStartFrames = clamp.nextSourceStartFrames;
  const newEndFrames = newStartFrames + newDurationFrames;
  const deltaFrames = newDurationFrames - durationFrames;
  const deltaEndFrames = newEndFrames - oldEndFrames;

  const candidateTracks = cloneTracks(state.tracks);
  const candidateTrack = candidateTracks.find((track) => track.id === targetTrack.id);
  const candidateClip = candidateTrack.clips[targetIndex];
  candidateClip.start = fromFrames(newStartFrames, fps);
  candidateClip.duration = fromFrames(newDurationFrames, fps);
  candidateClip.sourceStart = fromFrames(newSourceStartFrames, fps);

  const nextOriginalClip = targetTrack.clips[targetIndex + 1] ?? null;
  const nextCandidateClip = candidateTrack.clips[targetIndex + 1] ?? null;
  const previousGapAfter = buildGapInfo(nextOriginalClip, oldEndFrames, fps);

  const pushed = [];
  if (overlapPolicy === OVERLAP_POLICIES.PUSH && deltaEndFrames !== 0) {
    const trailing = candidateTrack.clips.slice(targetIndex + 1);
    for (const trailingClip of trailing) {
      if (trailingClip.locked) {
        const change = {
          clipId: targetClip.id,
          trackId: targetTrack.id,
          anchorMode,
          overlapPolicy,
          input: parsed,
          requestedFrames: parsed.frames,
          appliedFrames: newDurationFrames,
          previous: intervalInfo(startFrames, durationFrames, sourceStartFrames, fps),
          next: intervalInfo(newStartFrames, newDurationFrames, newSourceStartFrames, fps),
          clamp: { clamped: clamp.clamped, reasons: clamp.reasons, maxFrames: clamp.maxFrames },
          deltaFrames,
          delta: fromFrames(deltaFrames, fps),
          pushed: [],
          overlaps: [],
          gapAfter: buildGapInfo(nextCandidateClip, newEndFrames, fps),
          previousGapAfter,
          gapPreserved: null,
        };
        return {
          ok: false,
          status: 'blocked',
          blocked: blocked(
            DURATION_BLOCK_REASONS.LOCKED_CLIP,
            `trailing clip is locked: ${trailingClip.id}`,
            { clipId: trailingClip.id, trackId: targetTrack.id },
          ),
          change,
          nextState: state,
        };
      }
      const fromStartFrames = toFrames(trailingClip.start, fps);
      const toStartFrames = fromStartFrames + deltaEndFrames;
      if (toStartFrames < 0) {
        const change = {
          clipId: targetClip.id,
          trackId: targetTrack.id,
          anchorMode,
          overlapPolicy,
          input: parsed,
          requestedFrames: parsed.frames,
          appliedFrames: newDurationFrames,
          previous: intervalInfo(startFrames, durationFrames, sourceStartFrames, fps),
          next: intervalInfo(newStartFrames, newDurationFrames, newSourceStartFrames, fps),
          clamp: { clamped: clamp.clamped, reasons: clamp.reasons, maxFrames: clamp.maxFrames },
          deltaFrames,
          delta: fromFrames(deltaFrames, fps),
          pushed: [...pushed],
          overlaps: [],
          gapAfter: buildGapInfo(nextCandidateClip, newEndFrames, fps),
          previousGapAfter,
          gapPreserved: null,
        };
        return {
          ok: false,
          status: 'blocked',
          blocked: blocked(
            DURATION_BLOCK_REASONS.NEGATIVE_START,
            `pushing clip would move it before 0: ${trailingClip.id}`,
            {
              clipId: trailingClip.id,
              trackId: targetTrack.id,
              fromStart: fromFrames(fromStartFrames, fps),
              toStartFrames,
            },
          ),
          change,
          nextState: state,
        };
      }
      trailingClip.start = fromFrames(toStartFrames, fps);
      pushed.push({
        clipId: trailingClip.id,
        trackId: targetTrack.id,
        fromStartFrames,
        toStartFrames,
        deltaFrames: deltaEndFrames,
        fromStart: fromFrames(fromStartFrames, fps),
        toStart: fromFrames(toStartFrames, fps),
        delta: fromFrames(deltaEndFrames, fps),
      });
    }
  }

  const gapAfter = buildGapInfo(nextCandidateClip, newEndFrames, fps);
  const gapPreserved =
    previousGapAfter && gapAfter
      ? previousGapAfter.frames === gapAfter.frames
      : null;

  const previous = intervalInfo(startFrames, durationFrames, sourceStartFrames, fps);
  const next = intervalInfo(newStartFrames, newDurationFrames, newSourceStartFrames, fps);
  const change = {
    clipId: targetClip.id,
    trackId: targetTrack.id,
    anchorMode,
    overlapPolicy,
    input: parsed,
    requestedFrames: parsed.frames,
    appliedFrames: newDurationFrames,
    previous,
    next,
    clamp: { clamped: clamp.clamped, reasons: clamp.reasons, maxFrames: clamp.maxFrames },
    deltaFrames,
    delta: fromFrames(deltaFrames, fps),
    pushed,
    overlaps: [],
    gapAfter,
    previousGapAfter,
    gapPreserved,
  };

  const unchanged =
    startFrames === newStartFrames &&
    durationFrames === newDurationFrames &&
    sourceStartFrames === newSourceStartFrames &&
    pushed.length === 0;
  if (unchanged) {
    return {
      ok: true,
      status: 'noop',
      blocked: null,
      change,
      nextState: state,
    };
  }

  const overlaps = findOverlaps(candidateTracks, fps);
  if (overlaps.length > 0) {
    change.overlaps = overlaps;
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        DURATION_BLOCK_REASONS.OVERLAP,
        `duration change would overlap ${overlaps.length} clip pair(s)`,
        { overlaps },
      ),
      change,
      nextState: state,
    };
  }

  return {
    ok: true,
    status: 'applied',
    blocked: null,
    change,
    nextState: { ...state, tracks: candidateTracks },
  };
}

/** Pure state transition for one clip duration change. */
export function changeClipDuration(state, command) {
  const plan = planClipDurationChange(state, command);
  if (!plan.ok) {
    return {
      ok: false,
      status: 'blocked',
      blocked: plan.blocked,
      change: plan.change,
      state,
    };
  }
  if (plan.status === 'noop') {
    return {
      ok: true,
      status: 'noop',
      blocked: null,
      change: plan.change,
      state,
    };
  }
  const entry = {
    type: 'setDuration',
    clipId: plan.change.clipId,
    before: snapshot(state),
    after: snapshot(plan.nextState),
    change: cloneChange(plan.change),
  };
  const nextState = {
    ...plan.nextState,
    history: [...state.history.map(cloneHistoryEntry), entry],
  };
  return {
    ok: true,
    status: 'applied',
    blocked: null,
    change: plan.change,
    state: nextState,
  };
}

/** Alias with an explicit state-transition name for AI/API adapters. */
export function applyDurationTransition(state, command) {
  return changeClipDuration(state, command);
}

export function setDurationAnchorMode(state, anchorMode) {
  if (!ANCHOR_VALUES.has(anchorMode)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        DURATION_BLOCK_REASONS.INVALID_ANCHOR_MODE,
        `unknown anchor mode: ${String(anchorMode)}`,
        { anchorMode },
      ),
      change: null,
      state,
    };
  }
  if (state.anchorMode === anchorMode) {
    return {
      ok: true,
      status: 'noop',
      blocked: null,
      change: { previousMode: state.anchorMode, mode: anchorMode },
      state,
    };
  }
  const nextBase = { ...state, anchorMode };
  const change = { previousMode: state.anchorMode, mode: anchorMode };
  const entry = {
    type: 'setAnchorMode',
    clipId: null,
    before: snapshot(state),
    after: snapshot(nextBase),
    change: cloneChange(change),
  };
  return {
    ok: true,
    status: 'applied',
    blocked: null,
    change,
    state: {
      ...nextBase,
      history: [...state.history.map(cloneHistoryEntry), entry],
    },
  };
}

export function setDurationOverlapPolicy(state, overlapPolicy) {
  if (!POLICY_VALUES.has(overlapPolicy)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        DURATION_BLOCK_REASONS.INVALID_OVERLAP_POLICY,
        `unknown overlap policy: ${String(overlapPolicy)}`,
        { overlapPolicy },
      ),
      change: null,
      state,
    };
  }
  if (state.overlapPolicy === overlapPolicy) {
    return {
      ok: true,
      status: 'noop',
      blocked: null,
      change: { previousPolicy: state.overlapPolicy, policy: overlapPolicy },
      state,
    };
  }
  const nextBase = { ...state, overlapPolicy };
  const change = { previousPolicy: state.overlapPolicy, policy: overlapPolicy };
  const entry = {
    type: 'setOverlapPolicy',
    clipId: null,
    before: snapshot(state),
    after: snapshot(nextBase),
    change: cloneChange(change),
  };
  return {
    ok: true,
    status: 'applied',
    blocked: null,
    change,
    state: {
      ...nextBase,
      history: [...state.history.map(cloneHistoryEntry), entry],
    },
  };
}

export function canUndoClipDuration(state) {
  return Array.isArray(state.history) && state.history.length > 0;
}

export function getClipDurationHistory(state) {
  return (state.history ?? []).map(cloneHistoryEntry);
}

export function undoClipDuration(state) {
  if (!canUndoClipDuration(state)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(DURATION_BLOCK_REASONS.NOTHING_TO_UNDO, 'no undo history'),
      restored: null,
      state,
    };
  }
  const history = state.history.map(cloneHistoryEntry);
  const entry = history.pop();
  const nextState = {
    ...state,
    anchorMode: entry.before.anchorMode,
    overlapPolicy: entry.before.overlapPolicy,
    tracks: cloneTracks(entry.before.tracks),
    history,
  };
  return {
    ok: true,
    status: 'undone',
    blocked: null,
    restored: {
      type: entry.type ?? null,
      clipId: entry.clipId ?? null,
      change: cloneChange(entry.change),
    },
    state: nextState,
  };
}

// ---------------------------------------------------------------------------
// Batch / selection
// ---------------------------------------------------------------------------

/**
 * Apply an ordered list of duration commands. Each item succeeds or fails on
 * its own; failures are reported per item without discarding prior successes.
 */
export function applyDurationBatch(state, items) {
  if (!Array.isArray(items)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(DURATION_BLOCK_REASONS.INVALID_BATCH, 'batch items must be an array'),
      state,
      results: [],
      summary: { total: 0, applied: 0, noop: 0, blocked: 0, failed: 0 },
    };
  }
  let current = state;
  const results = [];
  let appliedCount = 0;
  let noopCount = 0;
  let blockedCount = 0;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const result = executeDurationInputCommand(current, item);
    if (result.status === 'applied') appliedCount += 1;
    else if (result.status === 'noop') noopCount += 1;
    else blockedCount += 1;
    results.push({
      index,
      clipId: isPlainObject(item) ? item.clipId ?? null : null,
      ok: result.ok,
      status: result.status,
      blocked: result.blocked,
      change: result.change ?? null,
    });
    current = result.state;
  }
  const total = items.length;
  const summary = {
    total,
    applied: appliedCount,
    noop: noopCount,
    blocked: blockedCount,
    failed: blockedCount,
  };
  let status;
  if (blockedCount === 0) {
    status = appliedCount > 0 ? 'applied' : 'noop';
  } else if (appliedCount > 0 || noopCount > 0) {
    status = 'partial';
  } else {
    status = 'blocked';
  }
  return {
    ok: blockedCount === 0,
    status,
    blocked: null,
    state: current,
    results,
    summary,
  };
}

/** Apply the same numeric input to several selected clips. */
export function applyDurationToSelection(state, selection) {
  if (!isPlainObject(selection) || !Array.isArray(selection.clipIds)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        DURATION_BLOCK_REASONS.INVALID_SELECTION,
        'selection must be an object with a clipIds array',
      ),
      state,
      results: [],
      summary: { total: 0, applied: 0, noop: 0, blocked: 0, failed: 0 },
    };
  }
  const items = selection.clipIds.map((clipId) => {
    const command = {
      type: 'setDuration',
      clipId,
      anchorMode: selection.anchorMode,
      overlapPolicy: selection.overlapPolicy,
    };
    if (Object.prototype.hasOwnProperty.call(selection, 'input')) {
      command.input = selection.input;
    }
    if (Object.prototype.hasOwnProperty.call(selection, 'format')) {
      command.format = selection.format;
    }
    if (Object.prototype.hasOwnProperty.call(selection, 'frames')) {
      command.frames = selection.frames;
    }
    if (Object.prototype.hasOwnProperty.call(selection, 'seconds')) {
      command.seconds = selection.seconds;
    }
    return command;
  });
  const batch = applyDurationBatch(state, items);
  return {
    ...batch,
    selection: { clipIds: [...selection.clipIds] },
  };
}

// ---------------------------------------------------------------------------
// AI / API commands and recipes
// ---------------------------------------------------------------------------

/** Single AI/API dispatcher using the same pure transitions as the UI. */
export function executeDurationInputCommand(state, command) {
  if (!isPlainObject(command)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(DURATION_BLOCK_REASONS.INVALID_COMMAND, 'command must be a plain object'),
      change: null,
      state,
    };
  }
  const type = command.type === undefined ? 'setDuration' : command.type;
  switch (type) {
    case 'setDuration':
      return changeClipDuration(state, command);
    case 'setAnchorMode':
      return setDurationAnchorMode(state, command.anchorMode ?? command.mode);
    case 'setOverlapPolicy':
      return setDurationOverlapPolicy(
        state,
        command.overlapPolicy ?? command.policy,
      );
    case 'batch':
      return applyDurationBatch(state, command.items);
    case 'applySelection':
      return applyDurationToSelection(state, command);
    case 'undo':
      return undoClipDuration(state);
    default:
      return {
        ok: false,
        status: 'blocked',
        blocked: blocked(
          DURATION_BLOCK_REASONS.UNKNOWN_COMMAND,
          `unknown duration command: ${String(type)}`,
          { type },
        ),
        change: null,
        state,
      };
  }
}

/** Run an ordered AI recipe against the same pure transitions. */
export function runDurationInputRecipe(state, steps) {
  if (!Array.isArray(steps)) {
    return {
      ok: false,
      state,
      results: [],
      summary: { total: 0, applied: 0, noop: 0, blocked: 0, failed: 0 },
      blocked: blocked(
        DURATION_BLOCK_REASONS.INVALID_RECIPE,
        'recipe steps must be an array',
      ),
    };
  }
  let current = state;
  const results = [];
  let appliedCount = 0;
  let noopCount = 0;
  let blockedCount = 0;
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    const result = executeDurationInputCommand(current, step);
    if (result.status === 'applied') appliedCount += 1;
    else if (result.status === 'noop') noopCount += 1;
    else if (result.status === 'blocked') blockedCount += 1;
    results.push({
      index,
      ok: result.ok,
      status: result.status,
      blocked: result.blocked ?? null,
      change: result.change ?? null,
      restored: result.restored ?? null,
    });
    current = result.state;
  }
  return {
    ok: results.every((result) => result.ok),
    state: current,
    results,
    summary: {
      total: steps.length,
      applied: appliedCount,
      noop: noopCount,
      blocked: blockedCount,
      failed: blockedCount,
    },
    blocked: null,
  };
}

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

export function serializeClipDurationState(state) {
  return JSON.stringify(state);
}

export function deserializeClipDurationState(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(raw)) return null;
  if (raw.version !== CLIP_DURATION_INPUT_VERSION) return null;
  try {
    return createClipDurationState(raw);
  } catch {
    return null;
  }
}
