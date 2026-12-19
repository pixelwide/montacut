/**
 * voiceover-record-ui.mjs
 *
 * Pure, DOM-independent model for the MontaCut timeline voiceover recording UI.
 *
 * Covers:
 * - Recording session model (target audio track, playhead start frame, input
 *   device id, sample rate/channels, countdown, prompt script + sentence index).
 * - Deterministic state machine:
 *     idle -> countdown -> recording -> paused -> recording -> ended
 *     idle/countdown/recording/paused -> cancelled
 *     ended -> countdown/recording (re-record, previous take preserved)
 * - Input peak-dB sequence classification (clip / warning / good / silence /
 *   invalid), consecutive segment summaries, thresholds and warning flags.
 * - Timeline placement on finish: clip start/end frames from recorded duration,
 *   overlap detection against existing clips, automatic new-track placement.
 * - Boundary handling: zero-length recording, cancel during countdown,
 *   non-finite/negative levels, empty script, paused time excluded.
 *
 * All functions are pure and never mutate their inputs. Session state is plain
 * JSON-serializable data so UI handlers and AI/API tools can drive the exact
 * same recording session.
 */

/* ------------------------------------------------------------------ */
/* Constants                                                          */
/* ------------------------------------------------------------------ */

export const SESSION_STATUS = Object.freeze({
  IDLE: 'idle',
  COUNTDOWN: 'countdown',
  RECORDING: 'recording',
  PAUSED: 'paused',
  ENDED: 'ended',
  CANCELLED: 'cancelled',
});

export const TAKE_STATUS = Object.freeze({
  ACTIVE: 'active',
  REPLACED: 'replaced',
});

export const PLACEMENT_MODES = Object.freeze({
  TARGET_TRACK: 'target-track',
  NEW_TRACK: 'new-track',
});

export const LEVEL_CATEGORIES = Object.freeze({
  CLIP: 'clip',
  WARNING: 'warning',
  GOOD: 'good',
  SILENCE: 'silence',
  INVALID: 'invalid',
});

export const DEFAULT_SAMPLE_RATE = 48000;
export const DEFAULT_CHANNELS = 1;
export const DEFAULT_COUNTDOWN_SEC = 3;
export const DEFAULT_FPS = 30;
export const MIN_CHANNELS = 1;
export const MAX_CHANNELS = 8;

export const DEFAULT_LEVEL_THRESHOLDS = Object.freeze({
  clipDb: 0,
  warningDb: -3,
  silenceDb: -40,
});

export const REASONS = Object.freeze({
  OK: 'ok',
  INVALID_CONFIG: 'invalid-config',
  INVALID_SESSION: 'invalid-session',
  INVALID_STATE: 'invalid-state',
  INVALID_TRACK: 'invalid-track',
  INVALID_DEVICE: 'invalid-device',
  INVALID_VALUE: 'invalid-value',
  INVALID_TIME: 'invalid-time',
  TIME_WENT_BACKWARDS: 'time-went-backwards',
  COUNTDOWN_NOT_ELAPSED: 'countdown-not-elapsed',
  INVALID_SCRIPT: 'invalid-script',
  INVALID_SENTENCE_INDEX: 'invalid-sentence-index',
  INVALID_LEVELS: 'invalid-levels',
  INVALID_THRESHOLDS: 'invalid-thresholds',
  INVALID_CLIPS: 'invalid-clips',
  INVALID_FPS: 'invalid-fps',
});

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

const isFiniteNumber = (value) =>
  typeof value === 'number' && Number.isFinite(value);

const isNonEmptyString = (value) =>
  typeof value === 'string' && value.trim().length > 0;

const isInteger = (value) => Number.isInteger(value);

function roundTo(value, digits = 3) {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function fail(reason, session, extra = {}) {
  return { ok: false, reason, state: session, ...extra };
}

function isSessionLike(session) {
  return (
    session !== null &&
    typeof session === 'object' &&
    typeof session.status === 'string' &&
    typeof session.targetTrackId === 'string' &&
    typeof session.fps === 'number' &&
    Array.isArray(session.takes)
  );
}

function validateAtMs(atMs, session) {
  if (!isFiniteNumber(atMs) || atMs < 0) {
    return { ok: false, reason: REASONS.INVALID_TIME };
  }
  if (
    session &&
    isFiniteNumber(session.updatedAtMs) &&
    atMs < session.updatedAtMs
  ) {
    return { ok: false, reason: REASONS.TIME_WENT_BACKWARDS };
  }
  return { ok: true };
}

function parseSentences(text) {
  if (typeof text !== 'string') return [];
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (normalized.length === 0) return [];

  const sentences = [];
  for (const rawLine of normalized.split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    // Split a line after sentence-ending punctuation, keeping the punctuation.
    const parts = line.match(/[^.!?…。]+[.!?…。]*/g) || [line];
    for (const part of parts) {
      const sentence = part.trim();
      if (sentence.length > 0) sentences.push(sentence);
    }
  }
  return sentences;
}

function normalizeScript(script, reasonOut) {
  let text = '';
  let requestedIndex = 0;

  if (script === undefined || script === null) {
    text = '';
  } else if (typeof script === 'string') {
    text = script;
  } else if (typeof script === 'object' && !Array.isArray(script)) {
    if (script.text !== undefined && typeof script.text !== 'string') {
      reasonOut.reason = REASONS.INVALID_SCRIPT;
      return null;
    }
    text = typeof script.text === 'string' ? script.text : '';
    if (script.currentSentenceIndex !== undefined) {
      if (
        !isInteger(script.currentSentenceIndex) ||
        script.currentSentenceIndex < 0
      ) {
        reasonOut.reason = REASONS.INVALID_SENTENCE_INDEX;
        return null;
      }
      requestedIndex = script.currentSentenceIndex;
    }
  } else {
    reasonOut.reason = REASONS.INVALID_SCRIPT;
    return null;
  }

  const sentences = parseSentences(text);
  let currentSentenceIndex = requestedIndex;
  if (sentences.length === 0) {
    if (requestedIndex !== 0) {
      reasonOut.reason = REASONS.INVALID_SENTENCE_INDEX;
      return null;
    }
    currentSentenceIndex = 0;
  } else if (currentSentenceIndex >= sentences.length) {
    reasonOut.reason = REASONS.INVALID_SENTENCE_INDEX;
    return null;
  }

  return { text, sentences, currentSentenceIndex };
}

/* ------------------------------------------------------------------ */
/* Session creation                                                   */
/* ------------------------------------------------------------------ */

/**
 * Create a new idle voiceover recording session.
 *
 * @param {object} config
 * @param {string} [config.id]
 * @param {string} config.targetTrackId
 * @param {number} [config.startFrame=0]
 * @param {string} config.inputDeviceId
 * @param {number} [config.sampleRate=48000]
 * @param {number} [config.channels=1]
 * @param {number} [config.countdownSec=3]
 * @param {number} [config.fps=30]
 * @param {string|{text:string,currentSentenceIndex?:number}} [config.script='']
 */
export function createSession(config) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    return { ok: false, reason: REASONS.INVALID_CONFIG, state: null };
  }

  if (!isNonEmptyString(config.targetTrackId)) {
    return { ok: false, reason: REASONS.INVALID_TRACK, state: null };
  }
  if (!isNonEmptyString(config.inputDeviceId)) {
    return { ok: false, reason: REASONS.INVALID_DEVICE, state: null };
  }

  const startFrame = config.startFrame === undefined ? 0 : config.startFrame;
  if (!isInteger(startFrame) || startFrame < 0) {
    return { ok: false, reason: REASONS.INVALID_VALUE, state: null };
  }

  const fps = config.fps === undefined ? DEFAULT_FPS : config.fps;
  if (!isFiniteNumber(fps) || fps <= 0 || fps > 240) {
    return { ok: false, reason: REASONS.INVALID_FPS, state: null };
  }

  const sampleRate =
    config.sampleRate === undefined ? DEFAULT_SAMPLE_RATE : config.sampleRate;
  if (!isInteger(sampleRate) || sampleRate <= 0) {
    return { ok: false, reason: REASONS.INVALID_VALUE, state: null };
  }

  const channels =
    config.channels === undefined ? DEFAULT_CHANNELS : config.channels;
  if (
    !isInteger(channels) ||
    channels < MIN_CHANNELS ||
    channels > MAX_CHANNELS
  ) {
    return { ok: false, reason: REASONS.INVALID_VALUE, state: null };
  }

  const countdownSec =
    config.countdownSec === undefined
      ? DEFAULT_COUNTDOWN_SEC
      : config.countdownSec;
  if (!isFiniteNumber(countdownSec) || countdownSec < 0) {
    return { ok: false, reason: REASONS.INVALID_VALUE, state: null };
  }

  const scriptError = { reason: null };
  const script = normalizeScript(config.script, scriptError);
  if (script === null) {
    return { ok: false, reason: scriptError.reason, state: null };
  }

  const id = isNonEmptyString(config.id)
    ? config.id
    : `vo-${config.targetTrackId}-${startFrame}`;

  return {
    ok: true,
    state: {
      id,
      targetTrackId: config.targetTrackId,
      startFrame,
      fps,
      inputDeviceId: config.inputDeviceId,
      sampleRate,
      channels,
      countdownSec,
      script,
      status: SESSION_STATUS.IDLE,
      updatedAtMs: null,
      countdownStartedAtMs: null,
      countdownEndsAtMs: null,
      recordingStartedAtMs: null,
      recordingElapsedMs: 0,
      segmentStartedAtMs: null,
      pausedAtMs: null,
      totalPausedMs: 0,
      pauseCount: 0,
      endedAtMs: null,
      cancelledAtMs: null,
      durationMs: 0,
      takeCounter: 0,
      activeTakeIndex: null,
      pendingReplacesIndex: null,
      placement: null,
      takes: [],
    },
  };
}

/* ------------------------------------------------------------------ */
/* Read-only queries                                                  */
/* ------------------------------------------------------------------ */

/** Elapsed recording time excluding paused time. */
export function getElapsedMs(session, { atMs } = {}) {
  if (!isSessionLike(session)) return 0;
  if (!isFiniteNumber(atMs) || atMs < 0) return 0;

  switch (session.status) {
    case SESSION_STATUS.RECORDING: {
      const base = isFiniteNumber(session.recordingElapsedMs)
        ? session.recordingElapsedMs
        : 0;
      const since = isFiniteNumber(session.segmentStartedAtMs)
        ? Math.max(0, atMs - session.segmentStartedAtMs)
        : 0;
      return roundTo(base + since, 3);
    }
    case SESSION_STATUS.PAUSED:
      return roundTo(session.recordingElapsedMs || 0, 3);
    case SESSION_STATUS.ENDED:
      return roundTo(session.durationMs || 0, 3);
    default:
      return 0;
  }
}

/** Remaining countdown in ms (0 when not counting down or elapsed). */
export function getCountdownRemainingMs(session, { atMs } = {}) {
  if (!isSessionLike(session)) return 0;
  if (session.status !== SESSION_STATUS.COUNTDOWN) return 0;
  if (!isFiniteNumber(atMs) || !isFiniteNumber(session.countdownEndsAtMs)) {
    return 0;
  }
  return Math.max(0, roundTo(session.countdownEndsAtMs - atMs, 3));
}

/** Countdown display state for the overlay. */
export function getCountdownDisplay(session, { atMs } = {}) {
  const remainingMs = getCountdownRemainingMs(session, { atMs });
  const active = isSessionLike(session) &&
    session.status === SESSION_STATUS.COUNTDOWN;
  const remainingSec = roundTo(remainingMs / 1000, 3);
  return {
    active,
    remainingMs,
    remainingSec,
    // 3..2..1 style label; 0 right before recording begins.
    label: active ? String(Math.ceil(remainingMs / 1000)) : '0',
  };
}

/** Current prompt sentence (null for empty script). */
export function getCurrentSentence(session) {
  if (!isSessionLike(session)) return null;
  const script = session.script;
  if (!script || !Array.isArray(script.sentences) || script.sentences.length === 0) {
    return null;
  }
  const index = script.currentSentenceIndex;
  if (!isInteger(index) || index < 0 || index >= script.sentences.length) {
    return null;
  }
  return script.sentences[index];
}

/** Update the current prompt sentence index (clamped? no: invalid returns error). */
export function setSentenceIndex(session, index) {
  if (!isSessionLike(session)) {
    return fail(REASONS.INVALID_SESSION, session);
  }
  const sentences = session.script?.sentences || [];
  if (sentences.length === 0) {
    return fail(REASONS.INVALID_SENTENCE_INDEX, session);
  }
  if (!isInteger(index) || index < 0 || index >= sentences.length) {
    return fail(REASONS.INVALID_SENTENCE_INDEX, session);
  }
  return {
    ok: true,
    state: {
      ...session,
      script: { ...session.script, currentSentenceIndex: index },
    },
  };
}

/** Move to the next sentence. Stays at the last sentence when already there. */
export function nextSentence(session) {
  if (!isSessionLike(session)) {
    return fail(REASONS.INVALID_SESSION, session);
  }
  const sentences = session.script?.sentences || [];
  if (sentences.length === 0) {
    return { ok: true, state: session, atEnd: true, changed: false };
  }
  const current = session.script.currentSentenceIndex;
  if (current >= sentences.length - 1) {
    return { ok: true, state: session, atEnd: true, changed: false };
  }
  return {
    ok: true,
    state: {
      ...session,
      script: { ...session.script, currentSentenceIndex: current + 1 },
    },
    atEnd: false,
    changed: true,
  };
}

/** Move to the previous sentence. Stays at the first sentence when already there. */
export function prevSentence(session) {
  if (!isSessionLike(session)) {
    return fail(REASONS.INVALID_SESSION, session);
  }
  const sentences = session.script?.sentences || [];
  if (sentences.length === 0) {
    return { ok: true, state: session, atStart: true, changed: false };
  }
  const current = session.script.currentSentenceIndex;
  if (current <= 0) {
    return { ok: true, state: session, atStart: true, changed: false };
  }
  return {
    ok: true,
    state: {
      ...session,
      script: { ...session.script, currentSentenceIndex: current - 1 },
    },
    atStart: false,
    changed: true,
  };
}

/* ------------------------------------------------------------------ */
/* State transitions                                                  */
/* ------------------------------------------------------------------ */

function startRecordingState(session, atMs) {
  return {
    ...session,
    status: SESSION_STATUS.RECORDING,
    updatedAtMs: atMs,
    recordingStartedAtMs: atMs,
    recordingElapsedMs: 0,
    segmentStartedAtMs: atMs,
    pausedAtMs: null,
    totalPausedMs: 0,
    pauseCount: 0,
    endedAtMs: null,
    cancelledAtMs: null,
    durationMs: 0,
  };
}

function startCountdownState(session, atMs, pendingReplacesIndex) {
  return {
    ...session,
    status: SESSION_STATUS.COUNTDOWN,
    updatedAtMs: atMs,
    countdownStartedAtMs: atMs,
    countdownEndsAtMs: roundTo(atMs + session.countdownSec * 1000, 3),
    recordingStartedAtMs: null,
    recordingElapsedMs: 0,
    segmentStartedAtMs: null,
    pausedAtMs: null,
    totalPausedMs: 0,
    pauseCount: 0,
    endedAtMs: null,
    cancelledAtMs: null,
    durationMs: 0,
    pendingReplacesIndex,
  };
}

/** idle -> countdown (or recording directly when countdownSec === 0). */
export function startCountdown(session, { atMs } = {}) {
  if (!isSessionLike(session)) {
    return fail(REASONS.INVALID_SESSION, session);
  }
  const timeCheck = validateAtMs(atMs, session);
  if (!timeCheck.ok) return fail(timeCheck.reason, session);

  if (session.status !== SESSION_STATUS.IDLE) {
    return fail(REASONS.INVALID_STATE, session, {
      from: session.status,
      expected: SESSION_STATUS.IDLE,
    });
  }

  if (session.countdownSec === 0) {
    const next = startRecordingState(session, atMs);
    return { ok: true, state: next, event: 'recording-started' };
  }

  const next = startCountdownState(session, atMs, null);
  return { ok: true, state: next, event: 'countdown-started' };
}

/**
 * Advance time-driven state. Only countdown -> recording is time driven.
 * Safe to call every animation frame; no-ops return the same state.
 */
export function tick(session, { atMs } = {}) {
  if (!isSessionLike(session)) {
    return fail(REASONS.INVALID_SESSION, session);
  }
  const timeCheck = validateAtMs(atMs, session);
  if (!timeCheck.ok) return fail(timeCheck.reason, session);

  if (
    session.status === SESSION_STATUS.COUNTDOWN &&
    atMs >= session.countdownEndsAtMs
  ) {
    const next = startRecordingState(session, atMs);
    return {
      ok: true,
      state: next,
      transitioned: true,
      event: 'recording-started',
    };
  }

  return {
    ok: true,
    state: session,
    transitioned: false,
    event: 'none',
    remainingMs: getCountdownRemainingMs(session, { atMs }),
  };
}

/** countdown -> recording; requires the countdown to have elapsed. */
export function beginRecording(session, { atMs } = {}) {
  if (!isSessionLike(session)) {
    return fail(REASONS.INVALID_SESSION, session);
  }
  const timeCheck = validateAtMs(atMs, session);
  if (!timeCheck.ok) return fail(timeCheck.reason, session);

  if (session.status !== SESSION_STATUS.COUNTDOWN) {
    return fail(REASONS.INVALID_STATE, session, {
      from: session.status,
      expected: SESSION_STATUS.COUNTDOWN,
    });
  }
  if (atMs < session.countdownEndsAtMs) {
    return fail(REASONS.COUNTDOWN_NOT_ELAPSED, session, {
      remainingMs: roundTo(session.countdownEndsAtMs - atMs, 3),
    });
  }

  const next = startRecordingState(session, atMs);
  return { ok: true, state: next, event: 'recording-started' };
}

/** recording -> paused. Paused time is excluded from recording duration. */
export function pauseRecording(session, { atMs } = {}) {
  if (!isSessionLike(session)) {
    return fail(REASONS.INVALID_SESSION, session);
  }
  const timeCheck = validateAtMs(atMs, session);
  if (!timeCheck.ok) return fail(timeCheck.reason, session);

  if (session.status !== SESSION_STATUS.RECORDING) {
    return fail(REASONS.INVALID_STATE, session, {
      from: session.status,
      expected: SESSION_STATUS.RECORDING,
    });
  }

  const elapsed = getElapsedMs(session, { atMs });
  const next = {
    ...session,
    status: SESSION_STATUS.PAUSED,
    updatedAtMs: atMs,
    recordingElapsedMs: elapsed,
    segmentStartedAtMs: null,
    pausedAtMs: atMs,
    pauseCount: (session.pauseCount || 0) + 1,
  };
  return { ok: true, state: next, event: 'paused' };
}

/** paused -> recording. Accumulates the paused span separately. */
export function resumeRecording(session, { atMs } = {}) {
  if (!isSessionLike(session)) {
    return fail(REASONS.INVALID_SESSION, session);
  }
  const timeCheck = validateAtMs(atMs, session);
  if (!timeCheck.ok) return fail(timeCheck.reason, session);

  if (session.status !== SESSION_STATUS.PAUSED) {
    return fail(REASONS.INVALID_STATE, session, {
      from: session.status,
      expected: SESSION_STATUS.PAUSED,
    });
  }

  const pausedSpan = Math.max(0, atMs - session.pausedAtMs);
  const next = {
    ...session,
    status: SESSION_STATUS.RECORDING,
    updatedAtMs: atMs,
    totalPausedMs: roundTo((session.totalPausedMs || 0) + pausedSpan, 3),
    segmentStartedAtMs: atMs,
    pausedAtMs: null,
  };
  return { ok: true, state: next, event: 'resumed' };
}

/**
 * recording|paused -> ended. Computes duration (paused spans excluded),
 * timeline placement, and stores a take. Re-record replacement is applied here.
 */
export function endRecording(
  session,
  { atMs, existingClips = [], newTrackId = null, existingTrackIds = [] } = {}
) {
  if (!isSessionLike(session)) {
    return fail(REASONS.INVALID_SESSION, session);
  }
  const timeCheck = validateAtMs(atMs, session);
  if (!timeCheck.ok) return fail(timeCheck.reason, session);

  const canEnd =
    session.status === SESSION_STATUS.RECORDING ||
    session.status === SESSION_STATUS.PAUSED;
  if (!canEnd) {
    return fail(REASONS.INVALID_STATE, session, {
      from: session.status,
      expected: [SESSION_STATUS.RECORDING, SESSION_STATUS.PAUSED],
    });
  }

  let durationMs;
  let totalPausedMs = session.totalPausedMs || 0;

  if (session.status === SESSION_STATUS.RECORDING) {
    durationMs = getElapsedMs(session, { atMs });
  } else {
    // Paused: duration was frozen at pause time. The pause span up to the
    // end timestamp is counted as paused time, not recording time.
    durationMs = roundTo(session.recordingElapsedMs || 0, 3);
    totalPausedMs = roundTo(
      totalPausedMs + Math.max(0, atMs - (session.pausedAtMs || atMs)),
      3
    );
  }

  if (durationMs < 0) durationMs = 0;

  const takeIndex = session.takeCounter || 0;
  const replacesIndex = session.pendingReplacesIndex;
  const clipId = `vo-${session.id}-take-${takeIndex}`;

  const placementResult = computeClipPlacement({
    startFrame: session.startFrame,
    durationMs,
    fps: session.fps,
    targetTrackId: session.targetTrackId,
    existingClips,
    newTrackId,
    existingTrackIds,
    takeIndex,
    clipId,
  });
  if (!placementResult.ok) {
    return fail(placementResult.reason, session);
  }

  const audioFrames = Math.round((durationMs * session.sampleRate) / 1000);
  const placement = placementResult.placement;

  const takes = session.takes.map((take) => ({ ...take }));
  if (
    isInteger(replacesIndex) &&
    replacesIndex >= 0 &&
    replacesIndex < takes.length
  ) {
    takes[replacesIndex] = {
      ...takes[replacesIndex],
      status: TAKE_STATUS.REPLACED,
      replacedByIndex: takeIndex,
      replacedAtMs: atMs,
    };
  }

  const take = {
    index: takeIndex,
    status: TAKE_STATUS.ACTIVE,
    replacesIndex: isInteger(replacesIndex) ? replacesIndex : null,
    replacedByIndex: null,
    startedAtMs: session.recordingStartedAtMs,
    endedAtMs: atMs,
    durationMs,
    totalPausedMs,
    pauseCount: session.pauseCount || 0,
    audioFrames,
    startFrame: placement.startFrame,
    endFrame: placement.endFrame,
    placement,
  };
  takes.push(take);

  const next = {
    ...session,
    status: SESSION_STATUS.ENDED,
    updatedAtMs: atMs,
    recordingElapsedMs: durationMs,
    segmentStartedAtMs: null,
    pausedAtMs: null,
    totalPausedMs,
    endedAtMs: atMs,
    durationMs,
    takeCounter: takeIndex + 1,
    activeTakeIndex: takeIndex,
    pendingReplacesIndex: null,
    placement,
    takes,
  };

  return {
    ok: true,
    state: next,
    event: 'ended',
    take,
    placement,
  };
}

/**
 * idle|countdown|recording|paused -> cancelled.
 * Discards the in-progress take: no take is added and no new clip is produced.
 * If a previous completed take exists (re-record cancelled mid-way), it stays
 * intact and active.
 */
export function cancelSession(session, { atMs } = {}) {
  if (!isSessionLike(session)) {
    return fail(REASONS.INVALID_SESSION, session);
  }
  const timeCheck = validateAtMs(atMs, session);
  if (!timeCheck.ok) return fail(timeCheck.reason, session);

  const cancellable =
    session.status === SESSION_STATUS.IDLE ||
    session.status === SESSION_STATUS.COUNTDOWN ||
    session.status === SESSION_STATUS.RECORDING ||
    session.status === SESSION_STATUS.PAUSED;
  if (!cancellable) {
    return fail(REASONS.INVALID_STATE, session, {
      from: session.status,
      expected: [
        SESSION_STATUS.IDLE,
        SESSION_STATUS.COUNTDOWN,
        SESSION_STATUS.RECORDING,
        SESSION_STATUS.PAUSED,
      ],
    });
  }

  const next = {
    ...session,
    status: SESSION_STATUS.CANCELLED,
    updatedAtMs: atMs,
    cancelledAtMs: atMs,
    segmentStartedAtMs: null,
    pausedAtMs: null,
    pendingReplacesIndex: null,
    // A cancelled in-progress take never adds a placement. A previously
    // completed take (if re-recording was cancelled) remains as-is.
    placement:
      session.activeTakeIndex === null ? null : session.placement,
  };

  return { ok: true, state: next, event: 'cancelled' };
}

/**
 * ended -> countdown (or recording when countdownSec === 0) for another take.
 * Previous takes stay in `takes` and remain active until the new take ends.
 */
export function startRerecord(session, { atMs } = {}) {
  if (!isSessionLike(session)) {
    return fail(REASONS.INVALID_SESSION, session);
  }
  const timeCheck = validateAtMs(atMs, session);
  if (!timeCheck.ok) return fail(timeCheck.reason, session);

  if (session.status !== SESSION_STATUS.ENDED) {
    return fail(REASONS.INVALID_STATE, session, {
      from: session.status,
      expected: SESSION_STATUS.ENDED,
    });
  }

  const pendingReplacesIndex = isInteger(session.activeTakeIndex)
    ? session.activeTakeIndex
    : null;

  if (session.countdownSec === 0) {
    const next = {
      ...startRecordingState(session, atMs),
      pendingReplacesIndex,
    };
    return { ok: true, state: next, event: 'recording-started' };
  }

  const next = startCountdownState(session, atMs, pendingReplacesIndex);
  return { ok: true, state: next, event: 'countdown-started' };
}

/* ------------------------------------------------------------------ */
/* Input level classification                                         */
/* ------------------------------------------------------------------ */

function roundNullable(value, digits = 2) {
  return isFiniteNumber(value) ? roundTo(value, digits) : value;
}

function computeDbStats(samples) {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let count = 0;
  for (const sample of samples) {
    const db = sample.peakDb;
    if (!sample.valid || !isFiniteNumber(db)) continue;
    if (db < min) min = db;
    if (db > max) max = db;
    sum += db;
    count += 1;
  }
  if (count === 0) {
    return { minDb: null, maxDb: null, avgDb: null };
  }
  return {
    minDb: roundTo(min, 2),
    maxDb: roundTo(max, 2),
    avgDb: roundTo(sum / count, 2),
  };
}

/**
 * Classify a sequence of peak dB samples into clip / warning / good / silence
 * / invalid, grouping consecutive identical categories into segments.
 *
 * - >= clipDb      -> clip
 * - >= warningDb   -> warning
 * - >  silenceDb   -> good
 * - <= silenceDb   -> silence
 * - NaN / non-number -> invalid
 * - -Infinity      -> silence, +Infinity -> clip (valid extreme values)
 */
export function classifyInputLevels(levels, options = {}) {
  if (!Array.isArray(levels)) {
    return { ok: false, reason: REASONS.INVALID_LEVELS };
  }
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    return { ok: false, reason: REASONS.INVALID_THRESHOLDS };
  }

  const clipDb =
    options.clipDb === undefined
      ? DEFAULT_LEVEL_THRESHOLDS.clipDb
      : options.clipDb;
  const warningDb =
    options.warningDb === undefined
      ? DEFAULT_LEVEL_THRESHOLDS.warningDb
      : options.warningDb;
  const silenceDb =
    options.silenceDb === undefined
      ? DEFAULT_LEVEL_THRESHOLDS.silenceDb
      : options.silenceDb;

  if (
    !isFiniteNumber(clipDb) ||
    !isFiniteNumber(warningDb) ||
    !isFiniteNumber(silenceDb) ||
    !(silenceDb < warningDb && warningDb <= clipDb)
  ) {
    return { ok: false, reason: REASONS.INVALID_THRESHOLDS };
  }

  let sampleIntervalMs = null;
  if (options.sampleIntervalMs !== undefined && options.sampleIntervalMs !== null) {
    if (
      !isFiniteNumber(options.sampleIntervalMs) ||
      options.sampleIntervalMs <= 0
    ) {
      return { ok: false, reason: REASONS.INVALID_VALUE };
    }
    sampleIntervalMs = options.sampleIntervalMs;
  }

  const samples = levels.map((raw, index) => {
    if (typeof raw !== 'number' || Number.isNaN(raw)) {
      return {
        index,
        peakDb: null,
        valid: false,
        category: LEVEL_CATEGORIES.INVALID,
        clipped: false,
        warning: false,
        silent: false,
      };
    }

    let peakDb;
    let category;

    if (raw === -Infinity) {
      peakDb = -Infinity;
      category = LEVEL_CATEGORIES.SILENCE;
    } else if (raw === Infinity) {
      peakDb = Infinity;
      category = LEVEL_CATEGORIES.CLIP;
    } else if (raw >= clipDb) {
      peakDb = roundTo(raw, 2);
      category = LEVEL_CATEGORIES.CLIP;
    } else if (raw >= warningDb) {
      peakDb = roundTo(raw, 2);
      category = LEVEL_CATEGORIES.WARNING;
    } else if (raw > silenceDb) {
      peakDb = roundTo(raw, 2);
      category = LEVEL_CATEGORIES.GOOD;
    } else {
      peakDb = roundTo(raw, 2);
      category = LEVEL_CATEGORIES.SILENCE;
    }

    return {
      index,
      peakDb,
      valid: true,
      category,
      clipped: category === LEVEL_CATEGORIES.CLIP,
      warning: category === LEVEL_CATEGORIES.WARNING,
      silent: category === LEVEL_CATEGORIES.SILENCE,
    };
  });

  const segments = [];
  let currentSegment = null;

  const finalizeSegment = () => {
    if (!currentSegment) return;
    const segSamples = samples.slice(
      currentSegment.startIndex,
      currentSegment.endIndex + 1
    );
    const stats = computeDbStats(segSamples);
    const count = currentSegment.endIndex - currentSegment.startIndex + 1;
    segments.push({
      index: currentSegment.index,
      startIndex: currentSegment.startIndex,
      endIndex: currentSegment.endIndex,
      count,
      category: currentSegment.category,
      ...stats,
      startMs: sampleIntervalMs === null ? null : roundTo(currentSegment.startIndex * sampleIntervalMs, 3),
      endMs: sampleIntervalMs === null ? null : roundTo((currentSegment.endIndex + 1) * sampleIntervalMs, 3),
      durationMs: sampleIntervalMs === null ? null : roundTo(count * sampleIntervalMs, 3),
    });
    currentSegment = null;
  };

  for (const sample of samples) {
    if (currentSegment && currentSegment.category === sample.category) {
      currentSegment.endIndex = sample.index;
    } else {
      finalizeSegment();
      currentSegment = {
        index: segments.length,
        startIndex: sample.index,
        endIndex: sample.index,
        category: sample.category,
      };
    }
  }
  finalizeSegment();

  const counts = {
    [LEVEL_CATEGORIES.CLIP]: 0,
    [LEVEL_CATEGORIES.WARNING]: 0,
    [LEVEL_CATEGORIES.GOOD]: 0,
    [LEVEL_CATEGORIES.SILENCE]: 0,
    [LEVEL_CATEGORIES.INVALID]: 0,
  };
  for (const sample of samples) counts[sample.category] += 1;

  const totalSamples = samples.length;
  const validSamples =
    counts[LEVEL_CATEGORIES.CLIP] +
    counts[LEVEL_CATEGORIES.WARNING] +
    counts[LEVEL_CATEGORIES.GOOD] +
    counts[LEVEL_CATEGORIES.SILENCE];
  const stats = computeDbStats(samples);

  const ratio = (n) =>
    totalSamples === 0 ? 0 : roundTo(n / totalSamples, 4);

  const summary = {
    totalSamples,
    validSamples,
    invalidSamples: counts[LEVEL_CATEGORIES.INVALID],
    clippedCount: counts[LEVEL_CATEGORIES.CLIP],
    warningCount: counts[LEVEL_CATEGORIES.WARNING],
    goodCount: counts[LEVEL_CATEGORIES.GOOD],
    silentCount: counts[LEVEL_CATEGORIES.SILENCE],
    minDb: stats.minDb,
    maxDb: stats.maxDb,
    peakDb: stats.maxDb,
    avgDb: stats.avgDb,
    ratios: {
      clip: ratio(counts[LEVEL_CATEGORIES.CLIP]),
      warning: ratio(counts[LEVEL_CATEGORIES.WARNING]),
      good: ratio(counts[LEVEL_CATEGORIES.GOOD]),
      silence: ratio(counts[LEVEL_CATEGORIES.SILENCE]),
      invalid: ratio(counts[LEVEL_CATEGORIES.INVALID]),
    },
    flags: {
      hasClipping: counts[LEVEL_CATEGORIES.CLIP] > 0,
      hasWarning: counts[LEVEL_CATEGORIES.WARNING] > 0,
      hasSilence: counts[LEVEL_CATEGORIES.SILENCE] > 0,
      hasInvalid: counts[LEVEL_CATEGORIES.INVALID] > 0,
      isTooQuiet:
        validSamples > 0 &&
        counts[LEVEL_CATEGORIES.SILENCE] === validSamples,
      isClipped:
        totalSamples > 0 &&
        counts[LEVEL_CATEGORIES.CLIP] === totalSamples,
    },
    totalDurationMs:
      sampleIntervalMs === null
        ? null
        : roundTo(totalSamples * sampleIntervalMs, 3),
  };

  return {
    ok: true,
    thresholds: { clipDb, warningDb, silenceDb },
    samples,
    segments,
    summary,
  };
}

/* ------------------------------------------------------------------ */
/* Timeline placement                                                 */
/* ------------------------------------------------------------------ */

function validateExistingClips(clips) {
  if (!Array.isArray(clips)) {
    return { ok: false, reason: REASONS.INVALID_CLIPS };
  }
  const normalized = [];
  for (const clip of clips) {
    if (clip === null || typeof clip !== 'object' || Array.isArray(clip)) {
      return { ok: false, reason: REASONS.INVALID_CLIPS };
    }
    if (!isNonEmptyString(clip.trackId)) {
      return { ok: false, reason: REASONS.INVALID_CLIPS };
    }
    if (
      !isInteger(clip.startFrame) ||
      clip.startFrame < 0 ||
      !isInteger(clip.endFrame) ||
      clip.endFrame < clip.startFrame
    ) {
      return { ok: false, reason: REASONS.INVALID_CLIPS };
    }
    normalized.push({
      id: isNonEmptyString(clip.id) ? clip.id : null,
      trackId: clip.trackId,
      startFrame: clip.startFrame,
      endFrame: clip.endFrame,
    });
  }
  return { ok: true, clips: normalized };
}

function clipsOverlap(aStart, aEnd, bStart, bEnd) {
  // Half-open intervals; a zero-length clip occupies no span and never overlaps.
  if (aStart === aEnd) return false;
  if (bStart === bEnd) return false;
  return aStart < bEnd && aEnd > bStart;
}

function pickNewTrackId(targetTrackId, usedTrackIds, explicitNewTrackId) {
  if (
    isNonEmptyString(explicitNewTrackId) &&
    explicitNewTrackId !== targetTrackId &&
    !usedTrackIds.has(explicitNewTrackId)
  ) {
    return explicitNewTrackId;
  }
  let suffix = 1;
  while (true) {
    const candidate = `${targetTrackId}-vo-${suffix}`;
    if (!usedTrackIds.has(candidate)) return candidate;
    suffix += 1;
  }
}

/**
 * Compute the timeline clip placement for a recorded duration.
 *
 * - startFrame/endFrame come from the playhead and recorded duration (fps).
 * - If the span overlaps clips on the target track, a new track id is chosen
 *   and `onNewTrack` is true.
 * - Zero-length recordings produce a zero-length clip at the playhead and do
 *   not overlap existing clips.
 */
export function computeClipPlacement({
  startFrame,
  durationMs,
  fps,
  targetTrackId,
  existingClips = [],
  newTrackId = null,
  existingTrackIds = [],
  takeIndex = 0,
  clipId = null,
} = {}) {
  if (!isInteger(startFrame) || startFrame < 0) {
    return { ok: false, reason: REASONS.INVALID_VALUE };
  }
  if (!isFiniteNumber(durationMs) || durationMs < 0) {
    return { ok: false, reason: REASONS.INVALID_VALUE };
  }
  if (!isFiniteNumber(fps) || fps <= 0) {
    return { ok: false, reason: REASONS.INVALID_FPS };
  }
  if (!isNonEmptyString(targetTrackId)) {
    return { ok: false, reason: REASONS.INVALID_TRACK };
  }
  if (existingTrackIds !== undefined && !Array.isArray(existingTrackIds)) {
    return { ok: false, reason: REASONS.INVALID_CLIPS };
  }

  const clipsCheck = validateExistingClips(existingClips);
  if (!clipsCheck.ok) return clipsCheck;
  const clips = clipsCheck.clips;

  const durationFrames = Math.max(
    0,
    Math.round((durationMs * fps) / 1000)
  );
  const endFrame = startFrame + durationFrames;

  const conflicts = clips.filter(
    (clip) =>
      clip.trackId === targetTrackId &&
      clipsOverlap(startFrame, endFrame, clip.startFrame, clip.endFrame)
  );

  const overlap = conflicts.length > 0;
  let trackId = targetTrackId;
  let mode = PLACEMENT_MODES.TARGET_TRACK;

  if (overlap) {
    const usedTrackIds = new Set();
    if (Array.isArray(existingTrackIds)) {
      for (const id of existingTrackIds) {
        if (isNonEmptyString(id)) usedTrackIds.add(id);
      }
    }
    for (const clip of clips) usedTrackIds.add(clip.trackId);
    trackId = pickNewTrackId(targetTrackId, usedTrackIds, newTrackId);
    mode = PLACEMENT_MODES.NEW_TRACK;
  }

  const normalizedClipId =
    isNonEmptyString(clipId) ? clipId : `vo-clip-${takeIndex}`;

  const placement = {
    mode,
    trackId,
    targetTrackId,
    onNewTrack: overlap,
    overlap,
    conflicts: conflicts.map((clip) => ({ ...clip })),
    startFrame,
    endFrame,
    durationFrames,
    durationMs: roundTo(durationMs, 3),
    empty: durationFrames === 0,
    clip: {
      id: normalizedClipId,
      trackId,
      startFrame,
      endFrame,
      durationFrames,
      durationMs: roundTo(durationMs, 3),
      source: 'voiceover',
      takeIndex,
    },
  };

  return { ok: true, placement };
}

/* ------------------------------------------------------------------ */
/* Output summary                                                     */
/* ------------------------------------------------------------------ */

/**
 * Summarize the session output for UI/API consumers.
 * A cancelled session with no prior completed take has `clip: null`.
 */
export function resolveSessionOutput(session) {
  if (!isSessionLike(session)) {
    return {
      ok: false,
      reason: REASONS.INVALID_SESSION,
      status: null,
      cancelled: false,
      hasOutput: false,
      clip: null,
      placement: null,
      activeTakeIndex: null,
      takes: [],
    };
  }
  const activeTake =
    isInteger(session.activeTakeIndex) &&
    session.activeTakeIndex >= 0 &&
    session.activeTakeIndex < session.takes.length
      ? session.takes[session.activeTakeIndex]
      : null;
  const placement = activeTake ? activeTake.placement : null;
  const clip = placement ? placement.clip : null;
  return {
    ok: true,
    status: session.status,
    cancelled: session.status === SESSION_STATUS.CANCELLED,
    hasOutput: Boolean(clip),
    clip: clip ? { ...clip } : null,
    placement: placement ? { ...placement } : null,
    activeTakeIndex: session.activeTakeIndex,
    takes: session.takes.map((take) => ({
      index: take.index,
      status: take.status,
      durationMs: take.durationMs,
      replacesIndex: take.replacesIndex,
      replacedByIndex: take.replacedByIndex,
      clip: take.placement?.clip ? { ...take.placement.clip } : null,
    })),
  };
}
