// MontaCut timeline scrub audio preview pure module.
// No DOM, no I/O, no platform APIs. All functions are pure: inputs are never
// mutated and every result is a fresh object. All functions return result
// objects and never throw on bad input.
//
// Two layers:
//   1. Scrub session state machine: idle -> scrubbing -> ended | cancelled.
//      begin stores the current playback state and pauses playback, move only
//      updates the playhead position and preview window, end restores the
//      original playing/paused state, cancel returns to the scrub start position.
//   2. Scrub audio preview window: direction/velocity aware short audio window
//      around the playhead, clamped to min/max duration and timeline bounds,
//      with muted/locked/non-audio tracks excluded. Rapid consecutive moves
//      produce a new token that supersedes the previous one (last position wins),
//      and identical consecutive positions are deduped so audio is not replayed.
//
// Time unit is seconds (floating point), matching timeline playback time.
// The UI is icon-first: preview carries playhead/waveform highlight hints only
// (no text labels) so the host renders state with icons and waveform emphasis.

export const SCRUB_AUDIO_PREVIEW_VERSION = 1;

export const SCRUB_PHASES = Object.freeze({
  IDLE: 'idle',
  SCRUBBING: 'scrubbing',
  ENDED: 'ended',
  CANCELLED: 'cancelled',
});

export const SCRUB_DIRECTIONS = Object.freeze({
  FORWARD: 'forward',
  BACKWARD: 'backward',
  STATIONARY: 'stationary',
});

export const SCRUB_SKIP_REASONS = Object.freeze({
  LOCKED_TRACK: 'LOCKED_TRACK',
  MUTED_TRACK: 'MUTED_TRACK',
  NON_AUDIO_TRACK: 'NON_AUDIO_TRACK',
  INVALID_TRACK: 'INVALID_TRACK',
  LOCKED_CLIP: 'LOCKED_CLIP',
  MUTED_CLIP: 'MUTED_CLIP',
});

export const SCRUB_REASONS = Object.freeze({
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_SESSION: 'INVALID_SESSION',
  INVALID_POSITION: 'INVALID_POSITION',
  INVALID_TIMELINE: 'INVALID_TIMELINE',
  INVALID_TRACKS: 'INVALID_TRACKS',
  INVALID_DIRECTION: 'INVALID_DIRECTION',
  INVALID_VELOCITY: 'INVALID_VELOCITY',
  INVALID_TIME: 'INVALID_TIME',
  INVALID_PLAYING: 'INVALID_PLAYING',
  INVALID_SCRUB_ID: 'INVALID_SCRUB_ID',
  INVALID_COMMAND: 'INVALID_COMMAND',
  INVALID_RECIPE: 'INVALID_RECIPE',
  UNKNOWN_OP: 'UNKNOWN_OP',
  ALREADY_SCRUBBING: 'ALREADY_SCRUBBING',
  NOT_SCRUBBING: 'NOT_SCRUBBING',
  NO_TRACKS: 'NO_TRACKS',
  NO_AUDIBLE_TRACKS: 'NO_AUDIBLE_TRACKS',
  EMPTY_TIMELINE: 'EMPTY_TIMELINE',
});

export const DEFAULT_SCRUB_AUDIO_OPTIONS = Object.freeze({
  minDuration: 0.08,
  maxDuration: 0.4,
  baseDuration: 0.16,
  velocityGain: 0.05,
  behindRatio: 0.25,
  positionEpsilon: 1e-6,
});

// Icon keys for the icon-first UI (playhead + waveform highlight only).
export const SCRUB_AUDIO_ICONS = Object.freeze({
  PLAYHEAD: 'playhead',
  WAVEFORM: 'waveform',
  MUTE: 'mute',
  LOCK: 'lock',
});

// Platform boundary: this module has no OS-specific code (no paths, encoders
// or shortcuts). Mac is the development baseline; time is in seconds and the
// host maps pointer/timing values before calling in.
export const SCRUB_AUDIO_PLATFORM = Object.freeze({
  target: 'darwin',
  timeUnit: 'seconds',
  macOnly: Object.freeze([]),
  dependencies: Object.freeze([]),
});

const PHASE_VALUES = Object.freeze(Object.values(SCRUB_PHASES));
const DIRECTION_VALUES = Object.freeze(Object.values(SCRUB_DIRECTIONS));

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isPositive = (value) => isFiniteNumber(value) && value > 0;
const isNonNegative = (value) => isFiniteNumber(value) && value >= 0;
const isUnit = (value) => isFiniteNumber(value) && value >= 0 && value <= 1;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round6 = (value) => Math.round(value * 1e6) / 1e6;

function fail(reason, message, extra = {}) {
  return { ok: false, reason, message, ...extra };
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

function normalizeTimeline(raw) {
  if (raw === undefined || raw === null) {
    return { ok: true, timeline: { start: 0, end: null } };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'timeline must be an object' };
  }
  const start = raw.start === undefined || raw.start === null ? 0 : raw.start;
  if (!isFiniteNumber(start)) {
    return { ok: false, message: 'timeline.start must be a finite number' };
  }
  let end = null;
  if (raw.end !== undefined && raw.end !== null) {
    if (!isFiniteNumber(raw.end)) {
      return { ok: false, message: 'timeline.end must be a finite number or null' };
    }
    if (raw.end < start) {
      return { ok: false, message: 'timeline.end must be >= timeline.start' };
    }
    end = raw.end;
  }
  return { ok: true, timeline: { start, end } };
}

function normalizeOptions(raw) {
  const defaults = DEFAULT_SCRUB_AUDIO_OPTIONS;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...defaults };
  }
  const minDuration = isPositive(raw.minDuration) ? raw.minDuration : defaults.minDuration;
  let maxDuration = isPositive(raw.maxDuration) ? raw.maxDuration : defaults.maxDuration;
  if (maxDuration < minDuration) maxDuration = minDuration;
  const rawBase = isPositive(raw.baseDuration) ? raw.baseDuration : defaults.baseDuration;
  const baseDuration = clamp(rawBase, minDuration, maxDuration);
  const velocityGain = isNonNegative(raw.velocityGain) ? raw.velocityGain : defaults.velocityGain;
  const behindRatio = isUnit(raw.behindRatio) ? raw.behindRatio : defaults.behindRatio;
  const positionEpsilon = isNonNegative(raw.positionEpsilon)
    ? raw.positionEpsilon
    : defaults.positionEpsilon;
  return { minDuration, maxDuration, baseDuration, velocityGain, behindRatio, positionEpsilon };
}

function clampPosition(position, timeline) {
  let next = position;
  if (next < timeline.start) next = timeline.start;
  if (timeline.end !== null && next > timeline.end) next = timeline.end;
  return next;
}

// ---------------------------------------------------------------------------
// Track filtering (muted / locked / non-audio excluded)
// ---------------------------------------------------------------------------

function isAudioEligible(track, lowerKind) {
  if (track.audio === false || track.hasAudio === false) return false;
  if (track.audio === true || track.hasAudio === true) return true;
  if (lowerKind.startsWith('audio')) return true;
  if (lowerKind === '') return true;
  if (lowerKind.startsWith('video')) return true;
  return false;
}

function classifyTrack(track) {
  if (!track || typeof track !== 'object' || Array.isArray(track)) {
    return { ok: false, trackId: null, reason: SCRUB_SKIP_REASONS.INVALID_TRACK };
  }
  const rawId = track.id ?? track.trackId;
  const trackId = typeof rawId === 'string' && rawId.trim() !== ''
    ? rawId
    : (isFiniteNumber(rawId) ? String(rawId) : null);
  if (trackId === null) {
    return { ok: false, trackId: null, reason: SCRUB_SKIP_REASONS.INVALID_TRACK };
  }
  const rawKind = typeof track.kind === 'string'
    ? track.kind
    : (typeof track.type === 'string' ? track.type : '');
  const lowerKind = rawKind.toLowerCase();
  // Priority: locked -> muted -> non-audio.
  if (track.locked === true) {
    return { ok: false, trackId, reason: SCRUB_SKIP_REASONS.LOCKED_TRACK };
  }
  if (track.muted === true || track.mute === true) {
    return { ok: false, trackId, reason: SCRUB_SKIP_REASONS.MUTED_TRACK };
  }
  if (!isAudioEligible(track, lowerKind)) {
    return { ok: false, trackId, reason: SCRUB_SKIP_REASONS.NON_AUDIO_TRACK };
  }
  return { ok: true, trackId, kind: lowerKind || 'unknown' };
}

function parseClipRange(clip, index) {
  if (!clip || typeof clip !== 'object' || Array.isArray(clip)) return null;
  if (!isFiniteNumber(clip.start)) return null;
  let end;
  if (isFiniteNumber(clip.end)) end = clip.end;
  else if (isFiniteNumber(clip.duration) && clip.duration >= 0) end = clip.start + clip.duration;
  else return null;
  if (end <= clip.start) return null;
  const rawId = clip.id ?? clip.clipId;
  const id = typeof rawId === 'string' && rawId !== '' ? rawId : `clip-${index}`;
  return {
    id,
    start: clip.start,
    end,
    locked: clip.locked === true,
    muted: clip.muted === true || clip.mute === true,
  };
}

function resolveTracks(tracksInput, segment) {
  const skippedClips = [];
  if (tracksInput === undefined || tracksInput === null) {
    return {
      ok: true,
      tracks: [],
      skippedTracks: [],
      skippedClips,
      reason: SCRUB_REASONS.NO_TRACKS,
    };
  }
  if (!Array.isArray(tracksInput)) {
    return { ok: false, reason: SCRUB_REASONS.INVALID_TRACKS, message: 'tracks must be an array' };
  }
  const tracks = [];
  const skippedTracks = [];
  for (let index = 0; index < tracksInput.length; index += 1) {
    const track = tracksInput[index];
    const classified = classifyTrack(track);
    if (!classified.ok) {
      skippedTracks.push({ trackId: classified.trackId, index, reason: classified.reason });
      continue;
    }
    const clips = [];
    if (Array.isArray(track.clips)) {
      for (let clipIndex = 0; clipIndex < track.clips.length; clipIndex += 1) {
        const clip = parseClipRange(track.clips[clipIndex], clipIndex);
        if (!clip) continue;
        const start = Math.max(segment.start, clip.start);
        const end = Math.min(segment.end, clip.end);
        if (end <= start) continue;
        if (clip.locked) {
          skippedClips.push({
            trackId: classified.trackId,
            clipId: clip.id,
            reason: SCRUB_SKIP_REASONS.LOCKED_CLIP,
          });
          continue;
        }
        if (clip.muted) {
          skippedClips.push({
            trackId: classified.trackId,
            clipId: clip.id,
            reason: SCRUB_SKIP_REASONS.MUTED_CLIP,
          });
          continue;
        }
        clips.push({ clipId: clip.id, start, end, duration: end - start });
      }
    }
    tracks.push({
      trackId: classified.trackId,
      index,
      kind: classified.kind,
      start: segment.start,
      end: segment.end,
      duration: segment.duration,
      clips,
    });
  }
  let reason = null;
  if (tracks.length === 0) {
    reason = tracksInput.length === 0 ? SCRUB_REASONS.NO_TRACKS : SCRUB_REASONS.NO_AUDIBLE_TRACKS;
  }
  return { ok: true, tracks, skippedTracks, skippedClips, reason };
}

// ---------------------------------------------------------------------------
// Preview window computation
// ---------------------------------------------------------------------------

function computeSegment({ position, direction, velocity, timeline, options }) {
  const desiredDuration = clamp(
    options.baseDuration + velocity * options.velocityGain,
    options.minDuration,
    options.maxDuration,
  );
  let beforeRatio = 0.5;
  let afterRatio = 0.5;
  if (direction === SCRUB_DIRECTIONS.FORWARD) {
    beforeRatio = options.behindRatio;
    afterRatio = 1 - options.behindRatio;
  } else if (direction === SCRUB_DIRECTIONS.BACKWARD) {
    beforeRatio = 1 - options.behindRatio;
    afterRatio = options.behindRatio;
  }
  const desiredStart = position - desiredDuration * beforeRatio;
  const desiredEnd = position + desiredDuration * afterRatio;
  const tlStart = timeline.start;
  const maxEnd = timeline.end === null ? Infinity : timeline.end;
  if (maxEnd <= tlStart) {
    return {
      start: tlStart,
      end: tlStart,
      duration: 0,
      desiredStart,
      desiredEnd,
      desiredDuration,
      before: 0,
      after: 0,
      startClamped: false,
      endClamped: false,
      shortened: desiredDuration > 0,
      belowMin: desiredDuration > 0,
      empty: true,
    };
  }
  let start = desiredStart;
  let end = desiredEnd;
  if (start < tlStart) {
    const shift = tlStart - start;
    start = tlStart;
    end = Math.min(maxEnd, end + shift);
  }
  if (end > maxEnd) {
    const shift = end - maxEnd;
    end = maxEnd;
    start = Math.max(tlStart, start - shift);
  }
  const EPS = 1e-9;
  // Clamp the reported duration to maxDuration so floating-point subtraction
  // (e.g. 5.3 - 4.9) never breaks the max-length guarantee.
  const duration = Math.min(options.maxDuration, Math.max(0, end - start));
  return {
    start,
    end,
    duration,
    desiredStart,
    desiredEnd,
    desiredDuration,
    before: position - start,
    after: end - position,
    startClamped: Math.abs(start - desiredStart) > EPS,
    endClamped: Math.abs(end - desiredEnd) > EPS,
    shortened: duration < desiredDuration - EPS,
    belowMin: duration < options.minDuration - EPS,
    empty: duration <= 0,
  };
}

function makeDedupeKey(position, segment, tracks) {
  const ids = tracks.map((track) => track.trackId).sort().join(',');
  return `${round6(position)}|${round6(segment.start)}|${round6(segment.end)}|${ids}`;
}

function makeVisual(position, segment, tracks, audible) {
  const trackIds = tracks.map((track) => track.trackId);
  return {
    mode: 'icon',
    showText: false,
    playhead: {
      visible: true,
      position,
      icon: SCRUB_AUDIO_ICONS.PLAYHEAD,
    },
    waveform: {
      highlighted: audible,
      start: segment.start,
      end: segment.end,
      trackIds,
      icon: SCRUB_AUDIO_ICONS.WAVEFORM,
    },
  };
}

/**
 * Pure preview computation. Accepts explicit position/direction/velocity (or
 * previousPosition + dt) and returns the short audio window to preview plus
 * visual hints for the icon-first UI. Never mutates input and never throws.
 */
export function computeScrubAudioPreview(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail(SCRUB_REASONS.INVALID_INPUT, 'input must be an object');
  }
  const timelineRes = normalizeTimeline(input.timeline);
  if (!timelineRes.ok) {
    return fail(SCRUB_REASONS.INVALID_TIMELINE, timelineRes.message);
  }
  const timeline = timelineRes.timeline;
  const options = normalizeOptions(input.options);

  const rawPosition = input.position ?? input.at ?? input.playhead;
  if (!isFiniteNumber(rawPosition)) {
    return fail(SCRUB_REASONS.INVALID_POSITION, 'position must be a finite number');
  }
  const requestedPosition = rawPosition;
  const position = clampPosition(rawPosition, timeline);
  const clamped = position !== requestedPosition;

  let previousPosition = null;
  const rawPrevious = input.previousPosition ?? input.fromPosition;
  if (rawPrevious !== undefined && rawPrevious !== null) {
    if (!isFiniteNumber(rawPrevious)) {
      return fail(SCRUB_REASONS.INVALID_POSITION, 'previousPosition must be a finite number');
    }
    previousPosition = clampPosition(rawPrevious, timeline);
  }

  let direction;
  if (input.direction !== undefined) {
    if (!DIRECTION_VALUES.includes(input.direction)) {
      return fail(
        SCRUB_REASONS.INVALID_DIRECTION,
        `direction must be one of: ${DIRECTION_VALUES.join(', ')}`,
      );
    }
    direction = input.direction;
  } else if (previousPosition !== null) {
    const delta = position - previousPosition;
    if (Math.abs(delta) <= options.positionEpsilon) direction = SCRUB_DIRECTIONS.STATIONARY;
    else direction = delta > 0 ? SCRUB_DIRECTIONS.FORWARD : SCRUB_DIRECTIONS.BACKWARD;
  } else {
    direction = SCRUB_DIRECTIONS.STATIONARY;
  }

  let velocity = 0;
  const rawVelocity = input.velocity ?? input.speed;
  if (rawVelocity !== undefined) {
    if (!isNonNegative(rawVelocity)) {
      return fail(SCRUB_REASONS.INVALID_VELOCITY, 'velocity must be a non-negative finite number');
    }
    velocity = rawVelocity;
  } else if (input.dt !== undefined) {
    if (!isNonNegative(input.dt)) {
      return fail(SCRUB_REASONS.INVALID_TIME, 'dt must be a non-negative finite number');
    }
    if (previousPosition !== null && input.dt > 0) {
      velocity = Math.abs(position - previousPosition) / input.dt;
    }
  }

  const segment = computeSegment({ position, direction, velocity, timeline, options });
  const tracksRes = resolveTracks(input.tracks, segment);
  if (!tracksRes.ok) {
    return fail(tracksRes.reason, tracksRes.message);
  }
  const audible = tracksRes.tracks.length > 0 && segment.duration > 0;
  let reason = null;
  if (segment.duration <= 0) reason = SCRUB_REASONS.EMPTY_TIMELINE;
  else if (!audible) reason = tracksRes.reason;

  const visual = makeVisual(position, segment, tracksRes.tracks, audible);

  return {
    ok: true,
    active: audible,
    audible,
    reason,
    position,
    requestedPosition,
    clamped,
    direction,
    velocity,
    duration: segment.duration,
    segment,
    timeline: { start: timeline.start, end: timeline.end },
    options: { ...options },
    tracks: tracksRes.tracks,
    skippedTracks: tracksRes.skippedTracks,
    skippedClips: tracksRes.skippedClips,
    highlights: tracksRes.tracks.map((track) => ({
      trackId: track.trackId,
      start: track.start,
      end: track.end,
      duration: track.duration,
    })),
    visual,
    dedupeKey: makeDedupeKey(position, segment, tracksRes.tracks),
    shouldPlay: audible,
    token: null,
    supersedesToken: null,
    duplicate: false,
    replacedPrevious: false,
    overlapsPrevious: false,
    overlap: null,
  };
}

// ---------------------------------------------------------------------------
// Session state machine
// ---------------------------------------------------------------------------

function validateSession(session) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) return false;
  if (session.version !== SCRUB_AUDIO_PREVIEW_VERSION) return false;
  if (typeof session.scrubId !== 'string' || session.scrubId === '') return false;
  if (!PHASE_VALUES.includes(session.phase)) return false;
  if (!isFiniteNumber(session.position)) return false;
  if (!isFiniteNumber(session.startPosition)) return false;
  if (!isFiniteNumber(session.lastPosition)) return false;
  if (typeof session.playing !== 'boolean') return false;
  if (session.wasPlaying !== null && typeof session.wasPlaying !== 'boolean') return false;
  if (!session.timeline || typeof session.timeline !== 'object') return false;
  if (!isFiniteNumber(session.timeline.start)) return false;
  if (session.timeline.end !== null && !isFiniteNumber(session.timeline.end)) return false;
  if (session.timeline.end !== null && session.timeline.end < session.timeline.start) return false;
  if (!session.options || typeof session.options !== 'object') return false;
  if (!Number.isInteger(session.previewSeq) || session.previewSeq < 0) return false;
  if (!Number.isInteger(session.moveCount) || session.moveCount < 0) return false;
  if (session.lastPreview !== null) {
    if (!session.lastPreview || typeof session.lastPreview !== 'object') return false;
    if (!Number.isInteger(session.lastPreview.token)) return false;
    if (!isFiniteNumber(session.lastPreview.position)) return false;
  }
  return true;
}

/**
 * Create an idle scrub session. Playback position/state and timeline bounds are
 * captured so transitions can restore them. Returns { ok, session } or
 * { ok:false, reason, message }.
 */
export function createScrubSession(input = {}) {
  let source = input;
  if (source === undefined || source === null) source = {};
  if (typeof source !== 'object' || Array.isArray(source)) {
    return fail(SCRUB_REASONS.INVALID_INPUT, 'input must be an object');
  }
  const timelineRes = normalizeTimeline(source.timeline);
  if (!timelineRes.ok) {
    return fail(SCRUB_REASONS.INVALID_TIMELINE, timelineRes.message);
  }
  const options = normalizeOptions(source.options);
  const rawPosition = source.position ?? 0;
  if (!isFiniteNumber(rawPosition)) {
    return fail(SCRUB_REASONS.INVALID_POSITION, 'position must be a finite number');
  }
  if (source.playing !== undefined && typeof source.playing !== 'boolean') {
    return fail(SCRUB_REASONS.INVALID_PLAYING, 'playing must be a boolean');
  }
  let scrubId = 'scrub';
  if (source.scrubId !== undefined) {
    if (typeof source.scrubId !== 'string' || source.scrubId.trim() === '') {
      return fail(SCRUB_REASONS.INVALID_SCRUB_ID, 'scrubId must be a non-empty string');
    }
    scrubId = source.scrubId;
  }
  if (source.now !== undefined && !isFiniteNumber(source.now)) {
    return fail(SCRUB_REASONS.INVALID_TIME, 'now must be a finite number');
  }
  const timeline = timelineRes.timeline;
  const position = clampPosition(rawPosition, timeline);
  const playing = source.playing === true;
  const now = source.now ?? null;
  const session = {
    version: SCRUB_AUDIO_PREVIEW_VERSION,
    scrubId,
    phase: SCRUB_PHASES.IDLE,
    position,
    startPosition: position,
    lastPosition: position,
    playing,
    wasPlaying: null,
    pausedForScrub: false,
    direction: SCRUB_DIRECTIONS.STATIONARY,
    velocity: 0,
    timeline,
    options,
    previewSeq: 0,
    moveCount: 0,
    duplicateMoveCount: 0,
    lastPreview: null,
    startedAt: null,
    lastMoveAt: now,
    updatedAt: now,
  };
  return { ok: true, session };
}

/**
 * Start scrubbing: remember the current playback state, pause playback, and
 * anchor the start position (used by cancel). Playback must be paused while
 * scrubbing so preview audio does not fight timeline playback.
 */
export function beginScrub(session, input = {}) {
  if (!validateSession(session)) {
    return fail(SCRUB_REASONS.INVALID_SESSION, 'session is invalid', { session: session ?? null });
  }
  if (session.phase === SCRUB_PHASES.SCRUBBING) {
    return fail(SCRUB_REASONS.ALREADY_SCRUBBING, 'scrub is already in progress', { session });
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail(SCRUB_REASONS.INVALID_INPUT, 'input must be an object', { session });
  }
  let position = session.position;
  const rawPosition = input.position ?? input.at;
  if (rawPosition !== undefined) {
    if (!isFiniteNumber(rawPosition)) {
      return fail(SCRUB_REASONS.INVALID_POSITION, 'position must be a finite number', { session });
    }
    position = clampPosition(rawPosition, session.timeline);
  }
  let playing = session.playing;
  if (input.playing !== undefined) {
    if (typeof input.playing !== 'boolean') {
      return fail(SCRUB_REASONS.INVALID_PLAYING, 'playing must be a boolean', { session });
    }
    playing = input.playing;
  }
  if (input.now !== undefined && !isFiniteNumber(input.now)) {
    return fail(SCRUB_REASONS.INVALID_TIME, 'now must be a finite number', { session });
  }
  const now = input.now ?? null;
  const nextSession = {
    ...session,
    phase: SCRUB_PHASES.SCRUBBING,
    position,
    startPosition: position,
    lastPosition: position,
    playing: false,
    wasPlaying: playing,
    pausedForScrub: playing,
    direction: SCRUB_DIRECTIONS.STATIONARY,
    velocity: 0,
    lastPreview: null,
    moveCount: 0,
    duplicateMoveCount: 0,
    startedAt: now,
    lastMoveAt: now,
    updatedAt: now,
  };
  const event = {
    type: 'scrub-start',
    scrubId: session.scrubId,
    position,
    wasPlaying: playing,
    playing: false,
    pausedPlayback: playing,
    resumeOnEnd: playing,
    stopPreview: false,
    timestamp: now,
  };
  return { ok: true, session: nextSession, event };
}

function findOverlap(previous, segment) {
  const start = Math.max(previous.start, segment.start);
  const end = Math.min(previous.end, segment.end);
  if (end <= start) return null;
  return { start, end, duration: end - start };
}

/**
 * Move the scrub playhead. Returns a preview window with a monotonic token that
 * supersedes the previous preview (last position wins). Repeating the same
 * position with the same eligible tracks is deduped (duplicate:true,
 * shouldPlay:false, same token) so rapid pointer jitter does not replay audio.
 */
export function moveScrub(session, input = {}) {
  if (!validateSession(session)) {
    return fail(SCRUB_REASONS.INVALID_SESSION, 'session is invalid', { session: session ?? null });
  }
  if (session.phase !== SCRUB_PHASES.SCRUBBING) {
    return fail(SCRUB_REASONS.NOT_SCRUBBING, 'scrub is not active', { session });
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail(SCRUB_REASONS.INVALID_INPUT, 'input must be an object', { session });
  }
  const rawPosition = input.position ?? input.at;
  if (!isFiniteNumber(rawPosition)) {
    return fail(SCRUB_REASONS.INVALID_POSITION, 'position must be a finite number', { session });
  }
  const previousPosition = session.lastPosition;
  const targetPosition = clampPosition(rawPosition, session.timeline);
  const sameAsPrevious =
    Math.abs(targetPosition - previousPosition) <= session.options.positionEpsilon;

  let dt;
  if (input.dt !== undefined) {
    if (!isNonNegative(input.dt)) {
      return fail(SCRUB_REASONS.INVALID_TIME, 'dt must be a non-negative finite number', { session });
    }
    dt = input.dt;
  } else if (isFiniteNumber(input.now) && isFiniteNumber(session.lastMoveAt)) {
    const diff = input.now - session.lastMoveAt;
    if (diff >= 0) dt = diff;
  }
  if (input.now !== undefined && !isFiniteNumber(input.now)) {
    return fail(SCRUB_REASONS.INVALID_TIME, 'now must be a finite number', { session });
  }

  // Pointer jitter at the same position keeps the previous direction so the
  // preview window (and dedupe) stays stable instead of flipping to centered.
  let direction = input.direction;
  if (direction === undefined && sameAsPrevious && DIRECTION_VALUES.includes(session.direction)) {
    direction = session.direction;
  }

  const previewInput = {
    position: rawPosition,
    previousPosition,
    direction,
    velocity: input.velocity ?? input.speed,
    dt,
    timeline: session.timeline,
    options: session.options,
    tracks: input.tracks,
  };
  const computed = computeScrubAudioPreview(previewInput);
  if (!computed.ok) {
    return fail(computed.reason, computed.message, { session });
  }

  const previous = session.lastPreview;
  const trackIds = computed.tracks.map((track) => track.trackId).sort();
  const sameTracks = previous !== null &&
    Array.isArray(previous.trackIds) &&
    previous.trackIds.length === trackIds.length &&
    previous.trackIds.every((id, index) => id === trackIds[index]);
  const duplicate = previous !== null &&
    Math.abs(computed.position - previous.position) <= session.options.positionEpsilon &&
    sameTracks;

  let token;
  let supersedesToken = null;
  let overlapsPrevious = false;
  let overlap = null;
  let shouldPlay;
  if (duplicate) {
    token = previous.token;
    shouldPlay = false;
  } else {
    token = session.previewSeq + 1;
    supersedesToken = previous !== null ? previous.token : null;
    shouldPlay = computed.audible;
    if (previous !== null) {
      overlap = findOverlap(previous, computed.segment);
      overlapsPrevious = overlap !== null;
    }
  }

  const preview = {
    ...computed,
    token,
    supersedesToken,
    duplicate,
    replacedPrevious: !duplicate && supersedesToken !== null,
    overlapsPrevious,
    overlap,
    shouldPlay,
  };

  const nextSession = {
    ...session,
    position: computed.position,
    lastPosition: computed.position,
    direction: computed.direction,
    velocity: computed.velocity,
    lastPreview: duplicate
      ? previous
      : {
        token,
        position: computed.position,
        start: computed.segment.start,
        end: computed.segment.end,
        direction: computed.direction,
        audible: computed.audible,
        trackIds,
      },
    previewSeq: duplicate ? session.previewSeq : token,
    moveCount: duplicate ? session.moveCount : session.moveCount + 1,
    duplicateMoveCount: duplicate ? session.duplicateMoveCount + 1 : session.duplicateMoveCount,
    lastMoveAt: isFiniteNumber(input.now) ? input.now : session.lastMoveAt,
    updatedAt: isFiniteNumber(input.now) ? input.now : session.updatedAt,
  };

  const event = {
    type: 'scrub-move',
    scrubId: session.scrubId,
    position: computed.position,
    direction: computed.direction,
    velocity: computed.velocity,
    token,
    supersedesToken,
    stopPrevious: supersedesToken !== null,
    shouldPlay,
    duplicate,
    timestamp: isFiniteNumber(input.now) ? input.now : null,
  };

  return { ok: true, session: nextSession, preview, event, duplicate };
}

/**
 * End scrubbing: keep the final playhead position and restore the playback
 * state that was active before beginScrub (playing or paused).
 */
export function endScrub(session, input = {}) {
  if (!validateSession(session)) {
    return fail(SCRUB_REASONS.INVALID_SESSION, 'session is invalid', { session: session ?? null });
  }
  if (session.phase !== SCRUB_PHASES.SCRUBBING) {
    return fail(SCRUB_REASONS.NOT_SCRUBBING, 'scrub is not active', { session });
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail(SCRUB_REASONS.INVALID_INPUT, 'input must be an object', { session });
  }
  if (input.now !== undefined && !isFiniteNumber(input.now)) {
    return fail(SCRUB_REASONS.INVALID_TIME, 'now must be a finite number', { session });
  }
  let finalPosition = session.position;
  const rawPosition = input.position ?? input.at;
  if (rawPosition !== undefined) {
    if (!isFiniteNumber(rawPosition)) {
      return fail(SCRUB_REASONS.INVALID_POSITION, 'position must be a finite number', { session });
    }
    finalPosition = clampPosition(rawPosition, session.timeline);
  }
  const now = input.now ?? null;
  const restoredPlaying = session.wasPlaying === true;
  const token = session.lastPreview !== null ? session.lastPreview.token : null;
  const nextSession = {
    ...session,
    phase: SCRUB_PHASES.ENDED,
    position: finalPosition,
    lastPosition: finalPosition,
    playing: restoredPlaying,
    pausedForScrub: false,
    lastPreview: null,
    lastMoveAt: null,
    updatedAt: now,
  };
  const event = {
    type: 'scrub-end',
    scrubId: session.scrubId,
    position: finalPosition,
    wasPlaying: session.wasPlaying,
    playing: restoredPlaying,
    resumePlayback: restoredPlaying,
    stopPreview: true,
    token,
    timestamp: now,
  };
  return {
    ok: true,
    session: nextSession,
    event,
    playback: { playing: restoredPlaying, position: finalPosition },
  };
}

/**
 * Cancel scrubbing: restore the scrub start position and the original playback
 * state (playing or paused).
 */
export function cancelScrub(session, input = {}) {
  if (!validateSession(session)) {
    return fail(SCRUB_REASONS.INVALID_SESSION, 'session is invalid', { session: session ?? null });
  }
  if (session.phase !== SCRUB_PHASES.SCRUBBING) {
    return fail(SCRUB_REASONS.NOT_SCRUBBING, 'scrub is not active', { session });
  }
  if (input !== null && (typeof input !== 'object' || Array.isArray(input))) {
    return fail(SCRUB_REASONS.INVALID_INPUT, 'input must be an object', { session });
  }
  const safeInput = input ?? {};
  if (safeInput.now !== undefined && !isFiniteNumber(safeInput.now)) {
    return fail(SCRUB_REASONS.INVALID_TIME, 'now must be a finite number', { session });
  }
  const now = safeInput.now ?? null;
  const restoredPlaying = session.wasPlaying === true;
  const restoredPosition = session.startPosition;
  const token = session.lastPreview !== null ? session.lastPreview.token : null;
  const nextSession = {
    ...session,
    phase: SCRUB_PHASES.CANCELLED,
    position: restoredPosition,
    lastPosition: restoredPosition,
    playing: restoredPlaying,
    pausedForScrub: false,
    lastPreview: null,
    lastMoveAt: null,
    updatedAt: now,
  };
  const event = {
    type: 'scrub-cancel',
    scrubId: session.scrubId,
    position: restoredPosition,
    previousPosition: session.position,
    wasPlaying: session.wasPlaying,
    playing: restoredPlaying,
    resumePlayback: restoredPlaying,
    stopPreview: true,
    token,
    timestamp: now,
  };
  return {
    ok: true,
    session: nextSession,
    event,
    playback: { playing: restoredPlaying, position: restoredPosition },
  };
}

/**
 * Read-only snapshot for UI/AI: current playback state implied by the session.
 */
export function getScrubPlayback(session) {
  if (!validateSession(session)) {
    return fail(SCRUB_REASONS.INVALID_SESSION, 'session is invalid');
  }
  return {
    ok: true,
    scrubId: session.scrubId,
    phase: session.phase,
    scrubbing: session.phase === SCRUB_PHASES.SCRUBBING,
    playing: session.playing,
    wasPlaying: session.wasPlaying,
    position: session.position,
    startPosition: session.startPosition,
  };
}

// ---------------------------------------------------------------------------
// AI / API commands and recipes
// ---------------------------------------------------------------------------

export const SCRUB_AUDIO_OPERATIONS = Object.freeze([
  'scrub.create',
  'scrub.begin',
  'scrub.move',
  'scrub.end',
  'scrub.cancel',
  'scrub.preview',
]);

function normalizeOp(rawOp) {
  if (typeof rawOp !== 'string') return null;
  const trimmed = rawOp.trim();
  if (SCRUB_AUDIO_OPERATIONS.includes(trimmed)) return trimmed;
  const short = `scrub.${trimmed}`;
  return SCRUB_AUDIO_OPERATIONS.includes(short) ? short : null;
}

/**
 * Execute one AI/API command on a scrub session. Same decisions as the UI path.
 * `input` carries shared context (session, timeline, options, tracks, position,
 * playing, scrubId, now); `command` is { op, params }.
 */
export function executeScrubAudioCommand(input = {}, command = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail(SCRUB_REASONS.INVALID_INPUT, 'input must be an object');
  }
  if (!command || typeof command !== 'object' || Array.isArray(command)) {
    return fail(SCRUB_REASONS.INVALID_COMMAND, 'command must be an object', {
      session: input.session ?? null,
    });
  }
  const op = normalizeOp(command.op);
  if (op === null) {
    return fail(SCRUB_REASONS.UNKNOWN_OP, `unknown op: ${String(command.op)}`, {
      session: input.session ?? null,
    });
  }
  const params = command.params && typeof command.params === 'object' && !Array.isArray(command.params)
    ? command.params
    : {};

  if (op === 'scrub.create') {
    const created = createScrubSession({
      scrubId: params.scrubId ?? input.scrubId,
      position: params.position ?? input.position,
      playing: params.playing ?? input.playing,
      timeline: params.timeline ?? input.timeline,
      options: params.options ?? input.options,
      now: params.now ?? input.now,
    });
    if (!created.ok) return { ...created, op, session: null };
    return {
      ok: true,
      op,
      session: created.session,
      preview: null,
      event: { type: 'scrub-create', scrubId: created.session.scrubId },
    };
  }

  if (op === 'scrub.preview') {
    const session = input.session ?? null;
    const preview = computeScrubAudioPreview({
      position: params.position ?? input.position ?? (session ? session.position : undefined),
      previousPosition: params.previousPosition ?? input.previousPosition ??
        (session ? session.lastPosition : undefined),
      direction: params.direction ?? input.direction,
      velocity: params.velocity ?? params.speed ?? input.velocity ?? input.speed,
      dt: params.dt ?? input.dt,
      timeline: params.timeline ?? input.timeline ?? (session ? session.timeline : undefined),
      options: params.options ?? input.options ?? (session ? session.options : undefined),
      tracks: params.tracks ?? input.tracks,
    });
    if (!preview.ok) return { ...preview, op, session };
    return { ok: true, op, session, preview, event: null };
  }

  let session = input.session ?? null;
  if (op === 'scrub.begin' && session === null) {
    const created = createScrubSession({
      scrubId: params.scrubId ?? input.scrubId,
      position: params.position ?? input.position,
      playing: params.playing ?? input.playing,
      timeline: params.timeline ?? input.timeline,
      options: params.options ?? input.options,
      now: params.now ?? input.now,
    });
    if (!created.ok) return { ...created, op, session: null };
    session = created.session;
  }
  if (session === null) {
    return fail(SCRUB_REASONS.INVALID_SESSION, 'session is required for this op', {
      op,
      session: null,
    });
  }

  if (op === 'scrub.begin') {
    const result = beginScrub(session, {
      position: params.position ?? input.position,
      playing: params.playing ?? input.playing,
      now: params.now ?? input.now,
    });
    if (!result.ok) return { ...result, op };
    return { ...result, op, preview: null };
  }

  if (op === 'scrub.move') {
    const result = moveScrub(session, {
      position: params.position ?? input.position,
      direction: params.direction ?? input.direction,
      velocity: params.velocity ?? params.speed ?? input.velocity ?? input.speed,
      dt: params.dt ?? input.dt,
      now: params.now ?? input.now,
      tracks: params.tracks ?? input.tracks,
    });
    if (!result.ok) return { ...result, op, preview: null };
    return { ...result, op };
  }

  if (op === 'scrub.end') {
    const result = endScrub(session, {
      position: params.position,
      now: params.now ?? input.now,
    });
    if (!result.ok) return { ...result, op, preview: null };
    return { ...result, op, preview: null };
  }

  // scrub.cancel
  const result = cancelScrub(session, { now: params.now ?? input.now });
  if (!result.ok) return { ...result, op, preview: null };
  return { ...result, op, preview: null };
}

/**
 * Run a recipe of { op, params } steps in order, threading the session. Stops
 * at the first failing step. Returns per-step results and the final session.
 */
export function runScrubAudioRecipe(input = {}, steps) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return fail(SCRUB_REASONS.INVALID_INPUT, 'input must be an object');
  }
  if (!Array.isArray(steps) || steps.length === 0) {
    return fail(SCRUB_REASONS.INVALID_RECIPE, 'steps must be a non-empty array');
  }
  let session = input.session ?? null;
  const results = [];
  let lastPreview = null;
  const events = [];

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (!step || typeof step !== 'object' || Array.isArray(step) || typeof step.op !== 'string') {
      return fail(SCRUB_REASONS.INVALID_RECIPE, `invalid step at index ${index}`, {
        failedStep: index,
        results,
        session,
        preview: lastPreview,
      });
    }
    const stepInput = { ...input, session };
    const result = executeScrubAudioCommand(stepInput, step);
    const normalizedOp = normalizeOp(step.op);
    results.push({
      index,
      op: normalizedOp ?? step.op,
      ok: result.ok,
      reason: result.reason ?? null,
      session: result.session ?? session,
      preview: result.preview ?? null,
      event: result.event ?? null,
    });
    if (result.session) session = result.session;
    if (result.preview) lastPreview = result.preview;
    if (result.event) events.push(result.event);
    if (!result.ok) {
      return {
        ok: false,
        reason: result.reason,
        message: result.message,
        failedStep: index,
        results,
        session,
        preview: result.preview ?? lastPreview,
        events,
      };
    }
  }

  return {
    ok: true,
    results,
    session,
    preview: lastPreview,
    events,
  };
}
