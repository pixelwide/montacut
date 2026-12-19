// MontaCut clip freeze-frame hold: pure state module.
// No DOM, no I/O, no platform APIs.
//
// Model (all coordinates are integer frames, 0-based):
//   state = { version, fps, mode, tracks: [{ id, locked, clips: [...] }] }
//   clip  = { id, start, duration, sourceIn, hasAudio, locked, holds: [...] }
//   hold  = { id, at, durationFrames, sourceFrame }
//
// `clip.duration` is always the ORIGINAL clip length. A hold is an overlay on
// the clip's source-relative position `at` (0..duration inclusive). The clip's
// timeline length is `duration + sum(holds.durationFrames)`, so changing a hold
// length only moves the delta and releasing every hold restores the original
// clip length exactly.
//
// Boundary positions are allowed:
//   at = 0          -> hold is placed before the first source frame (position 'start')
//   at = duration   -> hold is placed after the last source frame and holds the
//                      last frame (position 'end'); sourceFrame = sourceIn + duration - 1
//
// All transition functions are pure: inputs are never mutated, and on a
// blocked command the original state reference is returned unchanged with a
// `blocked` reason so UI badges and AI/API callers share the same judgment.

export const FREEZE_HOLD_VERSION = 1;
export const DEFAULT_FREEZE_HOLD_FPS = 30;
export const MIN_FREEZE_HOLD_FRAMES = 1;
export const MAX_FREEZE_HOLD_FRAMES = 1800;

export const FREEZE_HOLD_MODES = Object.freeze({
  RIPPLE: 'ripple',
  KEEP_GAP: 'keep-gap',
});

export const FREEZE_HOLD_AUDIO_POLICIES = Object.freeze({
  MUTE: 'mute',
  KEEP: 'keep',
});

export const FREEZE_HOLD_POSITIONS = Object.freeze({
  START: 'start',
  INSIDE: 'inside',
  END: 'end',
});

export const FREEZE_HOLD_BLOCK_REASONS = Object.freeze({
  INVALID_STATE: 'INVALID_STATE',
  INVALID_COMMAND: 'INVALID_COMMAND',
  UNKNOWN_COMMAND: 'UNKNOWN_COMMAND',
  INVALID_CLIP_ID: 'INVALID_CLIP_ID',
  CLIP_NOT_FOUND: 'CLIP_NOT_FOUND',
  LOCKED_CLIP: 'LOCKED_CLIP',
  LOCKED_TRACK: 'LOCKED_TRACK',
  INVALID_AT: 'INVALID_AT',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  INVALID_HOLD_DURATION: 'INVALID_HOLD_DURATION',
  INVALID_MODE: 'INVALID_MODE',
  INVALID_AUDIO_POLICY: 'INVALID_AUDIO_POLICY',
  INVALID_HOLD_ID: 'INVALID_HOLD_ID',
  HOLD_ID_CONFLICT: 'HOLD_ID_CONFLICT',
  HOLD_AT_CONFLICT: 'HOLD_AT_CONFLICT',
  HOLD_NOT_FOUND: 'HOLD_NOT_FOUND',
  HOLD_ID_REQUIRED: 'HOLD_ID_REQUIRED',
  OVERLAP: 'OVERLAP',
  NEGATIVE_START: 'NEGATIVE_START',
  INVALID_RECIPE: 'INVALID_RECIPE',
});

const REASONS = FREEZE_HOLD_BLOCK_REASONS;
const MODE_VALUES = new Set(Object.values(FREEZE_HOLD_MODES));
const AUDIO_VALUES = new Set(Object.values(FREEZE_HOLD_AUDIO_POLICIES));

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isInt = (value) => Number.isInteger(value);
const isValidId = (value) =>
  (typeof value === 'string' && value.length > 0) ||
  (typeof value === 'number' && Number.isFinite(value));

function blocked(code, message, details = {}) {
  return Object.freeze({ code, message, ...details });
}

function planBlocked(reason, state, change = null) {
  return { ok: false, status: 'blocked', blocked: reason, change, nextState: state };
}

function transitionBlocked(reason, state, change = null) {
  return { ok: false, status: 'blocked', blocked: reason, change, state };
}

function ensureState(state) {
  if (!isPlainObject(state) || !Array.isArray(state.tracks)) {
    return blocked(REASONS.INVALID_STATE, 'state must be an object with a tracks array');
  }
  return null;
}

function isValidHoldDuration(value) {
  return (
    isInt(value) &&
    value >= MIN_FREEZE_HOLD_FRAMES &&
    value <= MAX_FREEZE_HOLD_FRAMES
  );
}

function holdLimitDetails(durationFrames) {
  return {
    durationFrames,
    min: MIN_FREEZE_HOLD_FRAMES,
    max: MAX_FREEZE_HOLD_FRAMES,
  };
}

function cloneHold(hold) {
  return { ...hold };
}

function cloneClip(clip) {
  return {
    ...clip,
    holds: Array.isArray(clip.holds) ? clip.holds.map(cloneHold) : [],
  };
}

function cloneTracks(tracks) {
  return tracks.map((track) => ({
    id: track.id,
    locked: track.locked === true,
    clips: track.clips.map(cloneClip),
  }));
}

function sortHolds(holds) {
  return holds
    .slice()
    .sort((a, b) => a.at - b.at || String(a.id).localeCompare(String(b.id)));
}

function clipTimelineDuration(clip) {
  const holds = Array.isArray(clip.holds) ? clip.holds : [];
  let total = clip.duration;
  for (const hold of holds) total += hold.durationFrames;
  return total;
}

function segmentsOfClip(clip) {
  const sourceIn = clip.sourceIn ?? 0;
  const holds = sortHolds(Array.isArray(clip.holds) ? clip.holds : []);
  const segments = [];
  let timelineCursor = clip.start;
  let sourceCursor = 0;

  for (const hold of holds) {
    if (hold.at > sourceCursor) {
      const len = hold.at - sourceCursor;
      segments.push(
        Object.freeze({
          kind: 'source',
          timelineStart: timelineCursor,
          timelineEnd: timelineCursor + len,
          durationFrames: len,
          sourceIn: sourceIn + sourceCursor,
          sourceOut: sourceIn + hold.at,
        }),
      );
      timelineCursor += len;
    }
    segments.push(
      Object.freeze({
        kind: 'hold',
        timelineStart: timelineCursor,
        timelineEnd: timelineCursor + hold.durationFrames,
        durationFrames: hold.durationFrames,
        sourceFrame: hold.sourceFrame,
        holdId: hold.id,
        at: hold.at,
      }),
    );
    timelineCursor += hold.durationFrames;
    sourceCursor = hold.at;
  }

  if (sourceCursor < clip.duration) {
    const len = clip.duration - sourceCursor;
    segments.push(
      Object.freeze({
        kind: 'source',
        timelineStart: timelineCursor,
        timelineEnd: timelineCursor + len,
        durationFrames: len,
        sourceIn: sourceIn + sourceCursor,
        sourceOut: sourceIn + clip.duration,
      }),
    );
    timelineCursor += len;
  }

  return segments;
}

function assertClipLike(clip) {
  if (!isPlainObject(clip)) throw new TypeError('clip must be a plain object');
  if (!isInt(clip.start) || clip.start < 0) {
    throw new RangeError('clip.start must be an integer >= 0');
  }
  if (!isInt(clip.duration) || clip.duration < 1) {
    throw new RangeError('clip.duration must be an integer >= 1');
  }
  if (clip.sourceIn !== undefined && (!isInt(clip.sourceIn) || clip.sourceIn < 0)) {
    throw new RangeError('clip.sourceIn must be an integer >= 0');
  }
  if (clip.holds !== undefined && !Array.isArray(clip.holds)) {
    throw new TypeError('clip.holds must be an array');
  }
  for (const hold of clip.holds ?? []) {
    if (!isPlainObject(hold)) throw new TypeError('hold must be a plain object');
    if (!isValidId(hold.id)) throw new TypeError('hold.id must be a valid id');
    if (!isInt(hold.at) || hold.at < 0 || hold.at > clip.duration) {
      throw new RangeError(`hold.at must be an integer within 0..${clip.duration}`);
    }
    if (!isValidHoldDuration(hold.durationFrames)) {
      throw new RangeError(
        `hold.durationFrames must be an integer within ${MIN_FREEZE_HOLD_FRAMES}..${MAX_FREEZE_HOLD_FRAMES}`,
      );
    }
  }
}

function normalizeHold(raw, clip, clipId, seenHoldIds, seenAt) {
  if (!isPlainObject(raw)) {
    throw new TypeError(`hold in clip ${clipId} must be a plain object`);
  }
  if (!isValidId(raw.id)) {
    throw new TypeError(`hold in clip ${clipId} must have a valid id`);
  }
  if (seenHoldIds.has(raw.id)) {
    throw new RangeError(`duplicate hold id in clip ${clipId}: ${raw.id}`);
  }
  seenHoldIds.add(raw.id);
  if (!isInt(raw.at) || raw.at < 0 || raw.at > clip.duration) {
    throw new RangeError(
      `hold ${raw.id} at must be an integer within 0..${clip.duration}`,
    );
  }
  if (seenAt.has(raw.at)) {
    throw new RangeError(`duplicate hold position at=${raw.at} in clip ${clipId}`);
  }
  seenAt.add(raw.at);
  if (!isValidHoldDuration(raw.durationFrames)) {
    throw new RangeError(
      `hold ${raw.id} durationFrames must be an integer within ${MIN_FREEZE_HOLD_FRAMES}..${MAX_FREEZE_HOLD_FRAMES}`,
    );
  }
  // sourceFrame is derived from sourceIn + position (boundary end holds last frame).
  const sourceFrame = clip.sourceIn + Math.min(raw.at, clip.duration - 1);
  return { id: raw.id, at: raw.at, durationFrames: raw.durationFrames, sourceFrame };
}

function normalizeClip(raw, index) {
  if (!isPlainObject(raw)) {
    throw new TypeError(`clip at index ${index} must be a plain object`);
  }
  if (!isValidId(raw.id)) {
    throw new TypeError(`clip at index ${index} must have a valid id`);
  }
  if (!isInt(raw.start) || raw.start < 0) {
    throw new RangeError(`clip ${raw.id} start must be an integer >= 0`);
  }
  if (!isInt(raw.duration) || raw.duration < 1) {
    throw new RangeError(`clip ${raw.id} duration must be an integer >= 1`);
  }
  const sourceIn = raw.sourceIn === undefined ? 0 : raw.sourceIn;
  if (!isInt(sourceIn) || sourceIn < 0) {
    throw new RangeError(`clip ${raw.id} sourceIn must be an integer >= 0`);
  }
  if (raw.hasAudio !== undefined && typeof raw.hasAudio !== 'boolean') {
    throw new TypeError(`clip ${raw.id} hasAudio must be boolean`);
  }
  if (raw.locked !== undefined && typeof raw.locked !== 'boolean') {
    throw new TypeError(`clip ${raw.id} locked must be boolean`);
  }
  if (raw.holds !== undefined && !Array.isArray(raw.holds)) {
    throw new TypeError(`clip ${raw.id} holds must be an array`);
  }
  const base = { id: raw.id, start: raw.start, duration: raw.duration, sourceIn };
  const seenHoldIds = new Set();
  const seenAt = new Set();
  const holds = (raw.holds ?? [])
    .map((hold) => normalizeHold(hold, base, raw.id, seenHoldIds, seenAt))
    .sort((a, b) => a.at - b.at || String(a.id).localeCompare(String(b.id)));
  return {
    id: raw.id,
    start: raw.start,
    duration: raw.duration,
    sourceIn,
    hasAudio: raw.hasAudio === true,
    locked: raw.locked === true,
    holds,
  };
}

/** Create a normalized freeze-frame hold state. Throws on malformed input. */
export function createFreezeHoldState(initial = {}) {
  if (!isPlainObject(initial)) {
    throw new TypeError('state must be a plain object');
  }
  const fps = initial.fps === undefined ? DEFAULT_FREEZE_HOLD_FPS : initial.fps;
  if (!isFiniteNumber(fps) || fps <= 0) {
    throw new RangeError('fps must be a finite number > 0');
  }
  const mode = initial.mode === undefined ? FREEZE_HOLD_MODES.RIPPLE : initial.mode;
  if (!MODE_VALUES.has(mode)) {
    throw new RangeError(`mode must be one of ${[...MODE_VALUES].join(', ')}`);
  }
  if (initial.tracks !== undefined && !Array.isArray(initial.tracks)) {
    throw new TypeError('tracks must be an array');
  }
  const seenTrackIds = new Set();
  const seenClipIds = new Set();
  const tracks = (initial.tracks ?? []).map((rawTrack, trackIndex) => {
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
      const clip = normalizeClip(rawClip, clipIndex);
      if (seenClipIds.has(clip.id)) {
        throw new RangeError(`duplicate clip id: ${clip.id}`);
      }
      seenClipIds.add(clip.id);
      return clip;
    });
    clips.sort((a, b) => a.start - b.start || String(a.id).localeCompare(String(b.id)));
    return { id: rawTrack.id, locked: rawTrack.locked === true, clips };
  });
  return {
    version: FREEZE_HOLD_VERSION,
    fps,
    mode,
    tracks,
  };
}

export function normalizeFreezeHoldState(state) {
  return createFreezeHoldState(state);
}

export function getFreezeHoldTrack(state, trackId) {
  if (!isPlainObject(state) || !Array.isArray(state.tracks)) return null;
  return state.tracks.find((track) => track.id === trackId) ?? null;
}

export function getFreezeHoldClip(state, clipId) {
  if (!isPlainObject(state) || !Array.isArray(state.tracks)) return null;
  for (const track of state.tracks) {
    const clip = (track.clips ?? []).find((item) => item.id === clipId);
    if (clip) return { track, clip };
  }
  return null;
}

/** Timeline length of a clip in frames: original duration + all hold durations. */
export function getFreezeHoldTimelineDuration(clip) {
  assertClipLike(clip);
  return clipTimelineDuration(clip);
}

/** Split a clip into source/hold segments with absolute timeline coordinates. */
export function computeFreezeHoldSegments(clip) {
  assertClipLike(clip);
  const sourceIn = clip.sourceIn ?? 0;
  const normalized = {
    ...clip,
    sourceIn,
    holds: (clip.holds ?? []).map((hold) => ({
      id: hold.id,
      at: hold.at,
      durationFrames: hold.durationFrames,
      sourceFrame:
        hold.sourceFrame === undefined
          ? sourceIn + Math.min(hold.at, clip.duration - 1)
          : hold.sourceFrame,
    })),
  };
  return segmentsOfClip(normalized);
}

/** Icon-badge summary for the clip (no text; used by the icon-centered UI). */
export function getFreezeHoldBadge(clip) {
  assertClipLike(clip);
  const holds = sortHolds(Array.isArray(clip.holds) ? clip.holds : []);
  const holdFrames = holds.reduce((sum, hold) => sum + hold.durationFrames, 0);
  return Object.freeze({
    visible: holds.length > 0,
    icon: 'freeze-hold',
    count: holds.length,
    holdFrames,
    holdIds: holds.map((hold) => hold.id),
  });
}

function generateHoldId(clip) {
  const existing = new Set((clip.holds ?? []).map((hold) => hold.id));
  const base = `${String(clip.id)}:hold:`;
  let n = 1;
  while (existing.has(`${base}${n}`)) n += 1;
  return `${base}${n}`;
}

/**
 * Pure judgment of a freeze-frame hold insertion request (no state change).
 * Validates clip range, boundary frames, hold length limits, audio policy,
 * lock state and duplicate hold position/id.
 */
export function validateFreezeHoldInsert(state, command) {
  const invalidState = ensureState(state);
  if (invalidState) return { ok: false, blocked: invalidState };
  if (!isPlainObject(command)) {
    return {
      ok: false,
      blocked: blocked(REASONS.INVALID_COMMAND, 'command must be an object'),
    };
  }
  if (!isValidId(command.clipId)) {
    return {
      ok: false,
      blocked: blocked(REASONS.INVALID_CLIP_ID, 'clipId must be a valid id', {
        clipId: command.clipId,
      }),
    };
  }
  const found = getFreezeHoldClip(state, command.clipId);
  if (!found) {
    return {
      ok: false,
      blocked: blocked(REASONS.CLIP_NOT_FOUND, `clip not found: ${String(command.clipId)}`, {
        clipId: command.clipId,
      }),
    };
  }
  const { track, clip } = found;
  if (clip.locked) {
    return {
      ok: false,
      blocked: blocked(REASONS.LOCKED_CLIP, `clip is locked: ${String(clip.id)}`, {
        clipId: clip.id,
        trackId: track.id,
      }),
    };
  }
  if (track.locked) {
    return {
      ok: false,
      blocked: blocked(REASONS.LOCKED_TRACK, `track is locked: ${String(track.id)}`, {
        clipId: clip.id,
        trackId: track.id,
      }),
    };
  }
  const at = command.at;
  if (!isInt(at) || at < 0) {
    return {
      ok: false,
      blocked: blocked(REASONS.INVALID_AT, 'at must be an integer frame >= 0', { at }),
    };
  }
  if (at > clip.duration) {
    return {
      ok: false,
      blocked: blocked(
        REASONS.OUT_OF_RANGE,
        `at ${at} is outside clip range 0..${clip.duration}`,
        { at, clipDuration: clip.duration },
      ),
    };
  }
  const durationFrames = command.durationFrames;
  if (!isValidHoldDuration(durationFrames)) {
    return {
      ok: false,
      blocked: blocked(
        REASONS.INVALID_HOLD_DURATION,
        `hold duration must be an integer within ${MIN_FREEZE_HOLD_FRAMES}..${MAX_FREEZE_HOLD_FRAMES}`,
        holdLimitDetails(durationFrames),
      ),
    };
  }
  const mode =
    command.mode === undefined
      ? state.mode ?? FREEZE_HOLD_MODES.RIPPLE
      : command.mode;
  if (!MODE_VALUES.has(mode)) {
    return {
      ok: false,
      blocked: blocked(REASONS.INVALID_MODE, `unknown mode: ${String(mode)}`, { mode }),
    };
  }
  const audioPolicy =
    command.audioPolicy === undefined
      ? FREEZE_HOLD_AUDIO_POLICIES.MUTE
      : command.audioPolicy;
  if (!AUDIO_VALUES.has(audioPolicy)) {
    return {
      ok: false,
      blocked: blocked(
        REASONS.INVALID_AUDIO_POLICY,
        `unknown audio policy: ${String(audioPolicy)}`,
        { audioPolicy },
      ),
    };
  }
  const existingHolds = Array.isArray(clip.holds) ? clip.holds : [];
  const atConflict = existingHolds.find((hold) => hold.at === at);
  if (atConflict) {
    return {
      ok: false,
      blocked: blocked(
        REASONS.HOLD_AT_CONFLICT,
        `a hold already exists at frame ${at} in clip ${String(clip.id)}`,
        { clipId: clip.id, at, holdId: atConflict.id },
      ),
    };
  }
  let holdId;
  if (command.holdId !== undefined) {
    if (!isValidId(command.holdId)) {
      return {
        ok: false,
        blocked: blocked(REASONS.INVALID_HOLD_ID, 'holdId must be a valid id', {
          holdId: command.holdId,
        }),
      };
    }
    if (existingHolds.some((hold) => hold.id === command.holdId)) {
      return {
        ok: false,
        blocked: blocked(
          REASONS.HOLD_ID_CONFLICT,
          `hold id already exists: ${String(command.holdId)}`,
          { clipId: clip.id, holdId: command.holdId },
        ),
      };
    }
    holdId = command.holdId;
  } else {
    holdId = generateHoldId(clip);
  }

  const position =
    at === 0
      ? FREEZE_HOLD_POSITIONS.START
      : at === clip.duration
        ? FREEZE_HOLD_POSITIONS.END
        : FREEZE_HOLD_POSITIONS.INSIDE;
  const isBoundary = position !== FREEZE_HOLD_POSITIONS.INSIDE;
  const sourceIn = clip.sourceIn ?? 0;
  const sourceFrame = sourceIn + Math.min(at, clip.duration - 1);
  const audioPresent = clip.hasAudio === true;
  const audio = Object.freeze({
    present: audioPresent,
    policy: audioPolicy,
    action: audioPresent ? audioPolicy : 'none',
  });

  return {
    ok: true,
    blocked: null,
    clipId: clip.id,
    trackId: track.id,
    at,
    position,
    isBoundary,
    durationFrames,
    mode,
    audioPolicy,
    audio,
    sourceFrame,
    holdId,
    limits: Object.freeze({
      min: MIN_FREEZE_HOLD_FRAMES,
      max: MAX_FREEZE_HOLD_FRAMES,
    }),
  };
}

function findOverlaps(tracks) {
  const overlaps = [];
  for (const track of tracks) {
    const sorted = track.clips
      .map((clip) => ({
        clip,
        start: clip.start,
        end: clip.start + clipTimelineDuration(clip),
      }))
      .sort(
        (a, b) =>
          a.start - b.start || String(a.clip.id).localeCompare(String(b.clip.id)),
      );
    let prev = null;
    for (const current of sorted) {
      if (prev && current.start < prev.end) {
        overlaps.push({
          trackId: track.id,
          clipIds: [prev.clip.id, current.clip.id],
          overlapStart: current.start,
          overlapEnd: Math.min(prev.end, current.end),
        });
      }
      if (!prev || current.end > prev.end) prev = current;
    }
  }
  return overlaps;
}

function shiftFollowingClips(candidateTracks, trackId, targetClipId, originalOrderIds, delta) {
  const track = candidateTracks.find((item) => item.id === trackId);
  const targetIndex = originalOrderIds.indexOf(targetClipId);
  const subsequentIds = originalOrderIds.slice(targetIndex + 1);
  const pushed = [];
  const skipped = [];
  let negativeStart = null;

  for (const clipId of subsequentIds) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (!clip) continue;
    if (clip.locked) {
      skipped.push({ clipId, trackId, reason: 'locked-clip' });
      continue;
    }
    const fromStart = clip.start;
    const toStart = fromStart + delta;
    if (toStart < 0) {
      negativeStart = { clipId, trackId, fromStart };
      break;
    }
    clip.start = toStart;
    pushed.push({ clipId, trackId, fromStart, toStart, delta });
  }
  pushed.sort(
    (a, b) => a.toStart - b.toStart || String(a.clipId).localeCompare(String(b.clipId)),
  );
  return { pushed, skipped, negativeStart };
}

function resolveHold(clip, holdId) {
  const holds = Array.isArray(clip.holds) ? clip.holds : [];
  if (holdId === undefined || holdId === null) {
    if (holds.length === 0) {
      return {
        blocked: blocked(REASONS.HOLD_NOT_FOUND, `clip has no hold: ${String(clip.id)}`, {
          clipId: clip.id,
        }),
      };
    }
    if (holds.length > 1) {
      return {
        blocked: blocked(
          REASONS.HOLD_ID_REQUIRED,
          `clip has multiple holds; holdId is required: ${String(clip.id)}`,
          { clipId: clip.id, holdIds: holds.map((hold) => hold.id) },
        ),
      };
    }
    return { hold: holds[0] };
  }
  if (!isValidId(holdId)) {
    return {
      blocked: blocked(REASONS.INVALID_HOLD_ID, 'holdId must be a valid id', { holdId }),
    };
  }
  const hold = holds.find((item) => item.id === holdId);
  if (!hold) {
    return {
      blocked: blocked(REASONS.HOLD_NOT_FOUND, `hold not found: ${String(holdId)}`, {
        clipId: clip.id,
        holdId,
      }),
    };
  }
  return { hold };
}

/**
 * Preview a hold insertion: validation result plus the split math, resulting
 * segments, ripple push list and candidate state. Does not mutate `state`.
 */
export function planFreezeHoldInsert(state, command) {
  const validation = validateFreezeHoldInsert(state, command);
  if (!validation.ok) {
    return planBlocked(validation.blocked, state);
  }
  const { track, clip } = getFreezeHoldClip(state, validation.clipId);
  const { holdId, at, durationFrames, mode, sourceFrame, audio } = validation;

  const candidateTracks = cloneTracks(state.tracks);
  const candidateTrack = candidateTracks.find((item) => item.id === track.id);
  const candidateClip = candidateTrack.clips.find((item) => item.id === clip.id);
  candidateClip.holds = sortHolds([
    ...(candidateClip.holds ?? []),
    { id: holdId, at, durationFrames, sourceFrame },
  ]);

  const previousTimelineDuration = clipTimelineDuration(clip);
  const newTimelineDuration = previousTimelineDuration + durationFrames;
  const delta = durationFrames;

  let pushed = [];
  let skipped = [];
  let negativeStart = null;
  if (mode === FREEZE_HOLD_MODES.RIPPLE) {
    const originalOrderIds = track.clips.map((item) => item.id);
    const shifted = shiftFollowingClips(
      candidateTracks,
      track.id,
      clip.id,
      originalOrderIds,
      delta,
    );
    pushed = shifted.pushed;
    skipped = shifted.skipped;
    negativeStart = shifted.negativeStart;
  }

  const segments = segmentsOfClip(candidateClip);
  const holdSegment = segments.find(
    (segment) => segment.kind === 'hold' && segment.holdId === holdId,
  );
  const timelineStart = holdSegment ? holdSegment.timelineStart : clip.start;
  const timelineEnd = holdSegment ? holdSegment.timelineEnd : clip.start;
  const clipTimelineEnd = clip.start + newTimelineDuration;

  const change = {
    type: 'insertHold',
    clipId: clip.id,
    trackId: track.id,
    mode,
    holdId,
    at,
    position: validation.position,
    isBoundary: validation.isBoundary,
    sourceFrame,
    audio,
    split: {
      beforeFrames: at,
      holdFrames: durationFrames,
      afterFrames: clip.duration - at,
      timelineBeforeFrames: timelineStart - clip.start,
      timelineAfterFrames: clipTimelineEnd - timelineEnd,
      previousTimelineDuration,
      newTimelineDuration,
    },
    previousTimelineDuration,
    newTimelineDuration,
    delta,
    pushed,
    skipped,
    segments,
  };

  if (negativeStart) {
    return planBlocked(
      blocked(
        REASONS.NEGATIVE_START,
        `ripple push would move clip before 0: ${String(negativeStart.clipId)}`,
        negativeStart,
      ),
      state,
      change,
    );
  }
  const overlaps = findOverlaps(candidateTracks);
  if (overlaps.length > 0) {
    return planBlocked(
      blocked(
        REASONS.OVERLAP,
        `hold insertion would overlap ${overlaps.length} clip pair(s)`,
        { overlaps },
      ),
      state,
      change,
    );
  }

  return {
    ok: true,
    status: 'applied',
    blocked: null,
    change,
    nextState: { ...state, tracks: candidateTracks },
  };
}

/** UI helper: dry-run whether a hold can be inserted (returns the plan). */
export function canInsertFreezeHold(state, command) {
  return planFreezeHoldInsert(state, command);
}

/** Pure transition: insert a freeze-frame hold into a clip. */
export function insertFreezeHold(state, command) {
  const plan = planFreezeHoldInsert(state, command);
  if (!plan.ok) {
    return transitionBlocked(plan.blocked, state, plan.change);
  }
  return {
    ok: true,
    status: 'applied',
    blocked: null,
    change: plan.change,
    state: plan.nextState,
  };
}

/**
 * Preview a hold duration change: delta split, ripple push list, resulting
 * segments and overlap status. Shrinking pulls following clips back in ripple
 * mode; growing in keep-gap mode blocks on overlap.
 */
export function planFreezeHoldDurationChange(state, command) {
  const invalidState = ensureState(state);
  if (invalidState) return planBlocked(invalidState, state);
  if (!isPlainObject(command)) {
    return planBlocked(
      blocked(REASONS.INVALID_COMMAND, 'command must be an object'),
      state,
    );
  }
  if (!isValidId(command.clipId)) {
    return planBlocked(
      blocked(REASONS.INVALID_CLIP_ID, 'clipId must be a valid id', {
        clipId: command.clipId,
      }),
      state,
    );
  }
  const found = getFreezeHoldClip(state, command.clipId);
  if (!found) {
    return planBlocked(
      blocked(REASONS.CLIP_NOT_FOUND, `clip not found: ${String(command.clipId)}`, {
        clipId: command.clipId,
      }),
      state,
    );
  }
  const { track, clip } = found;
  if (clip.locked) {
    return planBlocked(
      blocked(REASONS.LOCKED_CLIP, `clip is locked: ${String(clip.id)}`, {
        clipId: clip.id,
        trackId: track.id,
      }),
      state,
    );
  }
  if (track.locked) {
    return planBlocked(
      blocked(REASONS.LOCKED_TRACK, `track is locked: ${String(track.id)}`, {
        clipId: clip.id,
        trackId: track.id,
      }),
      state,
    );
  }
  const mode =
    command.mode === undefined
      ? state.mode ?? FREEZE_HOLD_MODES.RIPPLE
      : command.mode;
  if (!MODE_VALUES.has(mode)) {
    return planBlocked(
      blocked(REASONS.INVALID_MODE, `unknown mode: ${String(mode)}`, { mode }),
      state,
    );
  }
  const resolved = resolveHold(clip, command.holdId);
  if (resolved.blocked) return planBlocked(resolved.blocked, state);
  const hold = resolved.hold;
  const durationFrames = command.durationFrames;
  if (!isValidHoldDuration(durationFrames)) {
    return planBlocked(
      blocked(
        REASONS.INVALID_HOLD_DURATION,
        `hold duration must be an integer within ${MIN_FREEZE_HOLD_FRAMES}..${MAX_FREEZE_HOLD_FRAMES}`,
        holdLimitDetails(durationFrames),
      ),
      state,
    );
  }

  const previousTimelineDuration = clipTimelineDuration(clip);
  const delta = durationFrames - hold.durationFrames;
  if (delta === 0) {
    return {
      ok: true,
      status: 'noop',
      blocked: null,
      change: {
        type: 'setHoldDuration',
        clipId: clip.id,
        trackId: track.id,
        mode,
        holdId: hold.id,
        previousDurationFrames: hold.durationFrames,
        durationFrames,
        delta: 0,
        previousTimelineDuration,
        newTimelineDuration: previousTimelineDuration,
        pushed: [],
        skipped: [],
        segments: segmentsOfClip(clip),
      },
      nextState: state,
    };
  }

  const candidateTracks = cloneTracks(state.tracks);
  const candidateTrack = candidateTracks.find((item) => item.id === track.id);
  const candidateClip = candidateTrack.clips.find((item) => item.id === clip.id);
  const candidateHold = candidateClip.holds.find((item) => item.id === hold.id);
  candidateHold.durationFrames = durationFrames;

  const newTimelineDuration = previousTimelineDuration + delta;
  let pushed = [];
  let skipped = [];
  let negativeStart = null;
  if (mode === FREEZE_HOLD_MODES.RIPPLE) {
    const originalOrderIds = track.clips.map((item) => item.id);
    const shifted = shiftFollowingClips(
      candidateTracks,
      track.id,
      clip.id,
      originalOrderIds,
      delta,
    );
    pushed = shifted.pushed;
    skipped = shifted.skipped;
    negativeStart = shifted.negativeStart;
  }

  const change = {
    type: 'setHoldDuration',
    clipId: clip.id,
    trackId: track.id,
    mode,
    holdId: hold.id,
    previousDurationFrames: hold.durationFrames,
    durationFrames,
    delta,
    previousTimelineDuration,
    newTimelineDuration,
    pushed,
    skipped,
    segments: segmentsOfClip(candidateClip),
  };

  if (negativeStart) {
    return planBlocked(
      blocked(
        REASONS.NEGATIVE_START,
        `ripple shift would move clip before 0: ${String(negativeStart.clipId)}`,
        negativeStart,
      ),
      state,
      change,
    );
  }
  const overlaps = findOverlaps(candidateTracks);
  if (overlaps.length > 0) {
    return planBlocked(
      blocked(
        REASONS.OVERLAP,
        `hold duration change would overlap ${overlaps.length} clip pair(s)`,
        { overlaps },
      ),
      state,
      change,
    );
  }

  return {
    ok: true,
    status: 'applied',
    blocked: null,
    change,
    nextState: { ...state, tracks: candidateTracks },
  };
}

/** Pure transition: change an existing hold's duration. */
export function setFreezeHoldDuration(state, command) {
  const plan = planFreezeHoldDurationChange(state, command);
  if (!plan.ok) {
    return transitionBlocked(plan.blocked, state, plan.change);
  }
  return {
    ok: true,
    status: plan.status,
    blocked: null,
    change: plan.change,
    state: plan.nextState,
  };
}

/**
 * Preview releasing a hold: removes the hold overlay, shifts following clips
 * back in ripple mode, and reports whether the original clip is fully restored.
 */
export function planFreezeHoldRelease(state, command) {
  const invalidState = ensureState(state);
  if (invalidState) return planBlocked(invalidState, state);
  if (!isPlainObject(command)) {
    return planBlocked(
      blocked(REASONS.INVALID_COMMAND, 'command must be an object'),
      state,
    );
  }
  if (!isValidId(command.clipId)) {
    return planBlocked(
      blocked(REASONS.INVALID_CLIP_ID, 'clipId must be a valid id', {
        clipId: command.clipId,
      }),
      state,
    );
  }
  const found = getFreezeHoldClip(state, command.clipId);
  if (!found) {
    return planBlocked(
      blocked(REASONS.CLIP_NOT_FOUND, `clip not found: ${String(command.clipId)}`, {
        clipId: command.clipId,
      }),
      state,
    );
  }
  const { track, clip } = found;
  if (clip.locked) {
    return planBlocked(
      blocked(REASONS.LOCKED_CLIP, `clip is locked: ${String(clip.id)}`, {
        clipId: clip.id,
        trackId: track.id,
      }),
      state,
    );
  }
  if (track.locked) {
    return planBlocked(
      blocked(REASONS.LOCKED_TRACK, `track is locked: ${String(track.id)}`, {
        clipId: clip.id,
        trackId: track.id,
      }),
      state,
    );
  }
  const mode =
    command.mode === undefined
      ? state.mode ?? FREEZE_HOLD_MODES.RIPPLE
      : command.mode;
  if (!MODE_VALUES.has(mode)) {
    return planBlocked(
      blocked(REASONS.INVALID_MODE, `unknown mode: ${String(mode)}`, { mode }),
      state,
    );
  }
  const resolved = resolveHold(clip, command.holdId);
  if (resolved.blocked) return planBlocked(resolved.blocked, state);
  const hold = resolved.hold;

  const candidateTracks = cloneTracks(state.tracks);
  const candidateTrack = candidateTracks.find((item) => item.id === track.id);
  const candidateClip = candidateTrack.clips.find((item) => item.id === clip.id);
  candidateClip.holds = (candidateClip.holds ?? []).filter((item) => item.id !== hold.id);

  const previousTimelineDuration = clipTimelineDuration(clip);
  const delta = -hold.durationFrames;
  const newTimelineDuration = previousTimelineDuration + delta;

  let pushed = [];
  let skipped = [];
  let negativeStart = null;
  if (mode === FREEZE_HOLD_MODES.RIPPLE) {
    const originalOrderIds = track.clips.map((item) => item.id);
    const shifted = shiftFollowingClips(
      candidateTracks,
      track.id,
      clip.id,
      originalOrderIds,
      delta,
    );
    pushed = shifted.pushed;
    skipped = shifted.skipped;
    negativeStart = shifted.negativeStart;
  }

  const holdsRemaining = candidateClip.holds.length;
  const change = {
    type: 'releaseHold',
    clipId: clip.id,
    trackId: track.id,
    mode,
    holdId: hold.id,
    releasedDurationFrames: hold.durationFrames,
    delta,
    previousTimelineDuration,
    newTimelineDuration,
    pushed,
    skipped,
    restored: {
      clipId: clip.id,
      originalDurationFrames: clip.duration,
      holdsRemaining,
      fullyRestored: holdsRemaining === 0 && newTimelineDuration === clip.duration,
      restoredTimelineDuration: newTimelineDuration,
    },
    segments: segmentsOfClip(candidateClip),
  };

  if (negativeStart) {
    return planBlocked(
      blocked(
        REASONS.NEGATIVE_START,
        `ripple shift would move clip before 0: ${String(negativeStart.clipId)}`,
        negativeStart,
      ),
      state,
      change,
    );
  }
  const overlaps = findOverlaps(candidateTracks);
  if (overlaps.length > 0) {
    return planBlocked(
      blocked(
        REASONS.OVERLAP,
        `hold release would overlap ${overlaps.length} clip pair(s)`,
        { overlaps },
      ),
      state,
      change,
    );
  }

  return {
    ok: true,
    status: 'applied',
    blocked: null,
    change,
    nextState: { ...state, tracks: candidateTracks },
  };
}

/** Pure transition: release (remove) a freeze-frame hold and restore the clip. */
export function releaseFreezeHold(state, command) {
  const plan = planFreezeHoldRelease(state, command);
  if (!plan.ok) {
    return transitionBlocked(plan.blocked, state, plan.change);
  }
  return {
    ok: true,
    status: 'applied',
    blocked: null,
    change: plan.change,
    state: plan.nextState,
  };
}

/** Change the ripple / keep-gap mode for future hold edits. */
export function setFreezeHoldMode(state, mode) {
  const invalidState = ensureState(state);
  if (invalidState) return transitionBlocked(invalidState, state);
  if (!MODE_VALUES.has(mode)) {
    return transitionBlocked(
      blocked(REASONS.INVALID_MODE, `unknown mode: ${String(mode)}`, { mode }),
      state,
    );
  }
  const current = state.mode ?? FREEZE_HOLD_MODES.RIPPLE;
  if (current === mode) {
    return {
      ok: true,
      status: 'noop',
      blocked: null,
      change: { previousMode: current, mode },
      state,
    };
  }
  return {
    ok: true,
    status: 'applied',
    blocked: null,
    change: { previousMode: current, mode },
    state: { ...state, mode },
  };
}

/** Single AI/API command dispatcher sharing the UI transitions. */
export function executeFreezeHoldCommand(state, command) {
  if (!isPlainObject(command)) {
    return transitionBlocked(
      blocked(REASONS.INVALID_COMMAND, 'command must be an object'),
      state,
    );
  }
  switch (command.type) {
    case 'insertHold':
      return insertFreezeHold(state, command);
    case 'setHoldDuration':
      return setFreezeHoldDuration(state, command);
    case 'releaseHold':
      return releaseFreezeHold(state, command);
    case 'setMode':
      return setFreezeHoldMode(state, command.mode);
    case 'toggleMode':
      return setFreezeHoldMode(
        state,
        (state?.mode ?? FREEZE_HOLD_MODES.RIPPLE) === FREEZE_HOLD_MODES.RIPPLE
          ? FREEZE_HOLD_MODES.KEEP_GAP
          : FREEZE_HOLD_MODES.RIPPLE,
      );
    default:
      return transitionBlocked(
        blocked(
          REASONS.UNKNOWN_COMMAND,
          `unknown freeze hold command: ${String(command.type)}`,
          { type: command.type },
        ),
        state,
      );
  }
}

/** Run an ordered AI/API recipe of commands against the same pure transitions. */
export function runFreezeHoldRecipe(state, steps) {
  if (!Array.isArray(steps)) {
    return {
      ok: false,
      state,
      results: [],
      blocked: blocked(REASONS.INVALID_RECIPE, 'recipe steps must be an array'),
    };
  }
  let current = state;
  const results = [];
  for (const step of steps) {
    const result = executeFreezeHoldCommand(current, step);
    results.push(result);
    current = result.state;
  }
  return {
    ok: results.every((result) => result.ok),
    state: current,
    results,
    blocked: null,
  };
}

export function serializeFreezeHoldState(state) {
  return JSON.stringify(createFreezeHoldState(state));
}

export function deserializeFreezeHoldState(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(raw)) return null;
  if (raw.version !== FREEZE_HOLD_VERSION) return null;
  try {
    return createFreezeHoldState(raw);
  } catch {
    return null;
  }
}
