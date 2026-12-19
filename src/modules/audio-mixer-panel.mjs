/**
 * audio-mixer-panel.mjs
 *
 * Pure, DOM-independent model for the MontaCut audio mixer panel.
 *
 * Covers:
 * - Per-track fader model: dB <-> linear conversion, -60..+12 dB clamp,
 *   0 dB snap, fader position mapping.
 * - Pan (-1..1) clamp/center snap and equal-power left/right gains.
 * - Mute/solo interaction: solo masks non-solo tracks, mute wins over solo,
 *   master fader applies to every track.
 * - Level meter display state: peak hold + decay, clip threshold + hold,
 *   zone colors and bar positions.
 * - Fader drag / keyboard fine-adjust plans (step sizes, Shift fine,
 *   Alt reset). Plans only describe the target value; applying them to
 *   state is the caller's job (`applyFaderPlan` is an optional helper).
 *
 * All functions are pure: they never mutate inputs and always return new
 * objects. Safe to call from UI handlers and AI/API tools with JSON state.
 */

/* ------------------------------------------------------------------ */
/* Constants                                                          */
/* ------------------------------------------------------------------ */

export const MIN_DB = -60;
export const MAX_DB = 12;
export const ZERO_DB = 0;
export const ZERO_SNAP_DB = 0.5;

export const MIN_PAN = -1;
export const MAX_PAN = 1;
export const PAN_CENTER = 0;
export const PAN_SNAP = 0.02;

export const MASTER_MIN_DB = MIN_DB;
export const MASTER_MAX_DB = MAX_DB;

export const METER_FLOOR_DB = MIN_DB;
export const METER_CEIL_DB = MAX_DB;

export const CLIP_THRESHOLD_DB = 0;
export const CAUTION_THRESHOLD_DB = -18;
export const HOT_THRESHOLD_DB = -6;

export const PEAK_HOLD_MS = 1500;
export const CLIP_HOLD_MS = 1200;
export const LEVEL_DECAY_DB_PER_SEC = 60;
export const PEAK_DECAY_DB_PER_SEC = 20;

export const KEY_STEP_DB = 1;
export const FINE_STEP_DB = 0.1;
export const PAGE_STEP_DB = 3;
export const DEFAULT_PIXELS_PER_DB = 8;
export const FINE_DRAG_SCALE = 0.1;

export const FADER_KEYS = Object.freeze([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
]);

export const REASONS = Object.freeze({
  OK: 'ok',
  TRACK_NOT_FOUND: 'track-not-found',
  INVALID_VALUE: 'invalid-value',
  INVALID_TRACK: 'invalid-track',
  INVALID_SESSION: 'invalid-session',
  INVALID_POINTER: 'invalid-pointer',
  UNSUPPORTED_KEY: 'unsupported-key',
});

export const MUTE_REASONS = Object.freeze({
  NONE: 'none',
  MUTED: 'muted',
  NOT_SOLOED: 'not-soloed',
  TRACK_NOT_FOUND: 'track-not-found',
});

export const METER_ZONES = Object.freeze({
  SAFE: Object.freeze({ zone: 'safe', color: '#2ecc71' }),
  CAUTION: Object.freeze({ zone: 'caution', color: '#f1c40f' }),
  HOT: Object.freeze({ zone: 'hot', color: '#e67e22' }),
  CLIP: Object.freeze({ zone: 'clip', color: '#e74c3c' }),
});

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

const isFiniteNumber = (value) =>
  typeof value === 'number' && Number.isFinite(value);

const isTrackId = (id) => typeof id === 'string' && id.length > 0;

function roundTo(value, digits = 2) {
  const factor = 10 ** digits;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

const roundDb = (value) => roundTo(value, 2);
const roundPan = (value) => roundTo(value, 3);
const roundGain = (value) => roundTo(value, 6);
const roundPos = (value) => roundTo(value, 4);

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/* ------------------------------------------------------------------ */
/* Fader dB model                                                     */
/* ------------------------------------------------------------------ */

/**
 * Clamp a fader dB value into [-60, +12], snap near 0 dB, and round to
 * 0.01 dB. Non-finite input falls back to 0 dB.
 */
export function clampDb(value, options = {}) {
  const snap = options.snap !== false;
  if (!isFiniteNumber(value)) return ZERO_DB;
  let db = clampNumber(value, MIN_DB, MAX_DB);
  db = roundDb(db);
  if (snap && Math.abs(db) <= ZERO_SNAP_DB) db = ZERO_DB;
  return db;
}

/** Convert fader dB to linear gain (10^(dB/20)), clamped to the dB range. */
export function dbToLinear(db) {
  const clamped = clampDb(db, { snap: false });
  return 10 ** (clamped / 20);
}

/** Convert linear gain to fader dB, clamped to [-60, +12] and rounded. */
export function linearToDb(linear) {
  if (!isFiniteNumber(linear)) return linear === Infinity ? MAX_DB : MIN_DB;
  if (linear <= 0) return MIN_DB;
  const db = 20 * Math.log10(linear);
  return roundDb(clampNumber(db, MIN_DB, MAX_DB));
}

/** Map fader dB to a 0..1 UI position (linear in dB). */
export function dbToPosition(db) {
  const clamped = clampDb(db, { snap: false });
  return roundPos((clamped - MIN_DB) / (MAX_DB - MIN_DB));
}

/** Map a 0..1 UI position to fader dB with clamp + 0 dB snap. */
export function positionToDb(position, options = {}) {
  if (!isFiniteNumber(position)) return ZERO_DB;
  const pos = clampNumber(position, 0, 1);
  const db = MIN_DB + pos * (MAX_DB - MIN_DB);
  return clampDb(db, options);
}

/* ------------------------------------------------------------------ */
/* Pan model                                                          */
/* ------------------------------------------------------------------ */

/**
 * Clamp pan into [-1, 1], snap to center near 0, round to 0.001.
 * Non-finite input falls back to center (0).
 */
export function clampPan(value, options = {}) {
  const snap = options.snap !== false;
  if (!isFiniteNumber(value)) return PAN_CENTER;
  let pan = clampNumber(value, MIN_PAN, MAX_PAN);
  pan = roundPan(pan);
  if (snap && Math.abs(pan) <= PAN_SNAP) pan = PAN_CENTER;
  return pan;
}

/**
 * Equal-power pan gains. Center gives ~0.7071 on both channels,
 * full left gives { left: 1, right: 0 }, full right the reverse.
 */
export function panToGains(pan) {
  const p = isFiniteNumber(pan) ? clampNumber(pan, MIN_PAN, MAX_PAN) : 0;
  const angle = ((p + 1) * Math.PI) / 4;
  return {
    left: roundGain(Math.cos(angle)),
    right: roundGain(Math.sin(angle)),
  };
}

/* ------------------------------------------------------------------ */
/* Mixer state + track mutations                                      */
/* ------------------------------------------------------------------ */

/** Normalize an input track into a complete mixer track record. */
export function createTrack(input = {}) {
  const id = isTrackId(input.id) ? input.id : null;
  const name =
    typeof input.name === 'string' && input.name.length > 0
      ? input.name
      : id;
  return {
    id,
    name,
    volumeDb: clampDb(input.volumeDb ?? ZERO_DB),
    pan: clampPan(input.pan ?? PAN_CENTER),
    muted: input.muted === true,
    solo: input.solo === true,
  };
}

/**
 * Create a normalized mixer state.
 * Accepts an array of tracks or `{ tracks, masterVolumeDb }`.
 */
export function createMixerState(input = {}) {
  const source = Array.isArray(input) ? { tracks: input } : input ?? {};
  const tracks = Array.isArray(source.tracks)
    ? source.tracks.map((t) => createTrack(t))
    : [];
  return {
    tracks,
    masterVolumeDb: clampDb(source.masterVolumeDb ?? ZERO_DB),
  };
}

function cloneState(state) {
  const tracks = Array.isArray(state?.tracks)
    ? state.tracks.map((t) => ({ ...t }))
    : [];
  return {
    tracks,
    masterVolumeDb: clampDb(state?.masterVolumeDb ?? ZERO_DB),
  };
}

function findIndex(state, trackId) {
  const tracks = Array.isArray(state?.tracks) ? state.tracks : [];
  return tracks.findIndex((t) => t.id === trackId);
}

/** Return a copy of the track for an id, or null. */
export function getTrack(state, trackId) {
  const index = findIndex(state, trackId);
  return index === -1 ? null : { ...state.tracks[index] };
}

/** Set a track's fader dB (clamped/snapped). Non-finite input is rejected. */
export function setVolumeDb(state, trackId, db) {
  const next = cloneState(state);
  const index = findIndex(next, trackId);
  if (index === -1) {
    return {
      ok: false,
      reason: REASONS.TRACK_NOT_FOUND,
      state: next,
      track: null,
    };
  }
  if (!isFiniteNumber(db)) {
    return {
      ok: false,
      reason: REASONS.INVALID_VALUE,
      state: next,
      track: null,
    };
  }
  next.tracks[index].volumeDb = clampDb(db);
  return {
    ok: true,
    reason: REASONS.OK,
    state: next,
    track: { ...next.tracks[index] },
  };
}

/** Set a track's pan (clamped/center-snapped). Non-finite input is rejected. */
export function setPan(state, trackId, pan) {
  const next = cloneState(state);
  const index = findIndex(next, trackId);
  if (index === -1) {
    return {
      ok: false,
      reason: REASONS.TRACK_NOT_FOUND,
      state: next,
      track: null,
    };
  }
  if (!isFiniteNumber(pan)) {
    return {
      ok: false,
      reason: REASONS.INVALID_VALUE,
      state: next,
      track: null,
    };
  }
  next.tracks[index].pan = clampPan(pan);
  return {
    ok: true,
    reason: REASONS.OK,
    state: next,
    track: { ...next.tracks[index] },
  };
}

function setTrackFlag(state, trackId, flag, value) {
  const next = cloneState(state);
  const index = findIndex(next, trackId);
  if (index === -1) {
    return {
      ok: false,
      reason: REASONS.TRACK_NOT_FOUND,
      state: next,
      track: null,
    };
  }
  next.tracks[index][flag] = value === true;
  return {
    ok: true,
    reason: REASONS.OK,
    state: next,
    track: { ...next.tracks[index] },
  };
}

function toggleTrackFlag(state, trackId, flag) {
  const index = findIndex(state, trackId);
  if (index === -1) {
    return {
      ok: false,
      reason: REASONS.TRACK_NOT_FOUND,
      state: cloneState(state),
      track: null,
    };
  }
  return setTrackFlag(state, trackId, flag, !state.tracks[index][flag]);
}

export const setMuted = (state, trackId, muted) =>
  setTrackFlag(state, trackId, 'muted', muted);
export const toggleMuted = (state, trackId) =>
  toggleTrackFlag(state, trackId, 'muted');
export const setSolo = (state, trackId, solo) =>
  setTrackFlag(state, trackId, 'solo', solo);
export const toggleSolo = (state, trackId) =>
  toggleTrackFlag(state, trackId, 'solo');

/** Set the master fader dB (clamped/snapped). */
export function setMasterVolumeDb(state, db) {
  const next = cloneState(state);
  if (!isFiniteNumber(db)) {
    return {
      ok: false,
      reason: REASONS.INVALID_VALUE,
      state: next,
      masterVolumeDb: next.masterVolumeDb,
    };
  }
  next.masterVolumeDb = clampDb(db);
  return {
    ok: true,
    reason: REASONS.OK,
    state: next,
    masterVolumeDb: next.masterVolumeDb,
  };
}

/* ------------------------------------------------------------------ */
/* Mute / solo resolution                                             */
/* ------------------------------------------------------------------ */

/** True when at least one track is soloed. */
export function hasAnySolo(state) {
  const tracks = Array.isArray(state?.tracks) ? state.tracks : [];
  return tracks.some((t) => t.solo === true);
}

/**
 * Resolve whether a track is silent and why.
 *
 * Rules:
 * - Mute wins over solo: a muted track is silent even when soloed.
 * - If any track is soloed, every non-solo track is silent.
 * - Otherwise the track is audible.
 *
 * Returns { found, trackId, silent, reason, anySolo }.
 */
export function resolveTrackMute(state, trackId) {
  const tracks = Array.isArray(state?.tracks) ? state.tracks : [];
  const anySolo = tracks.some((t) => t.solo === true);
  const track = tracks.find((t) => t.id === trackId);
  if (!track) {
    return {
      found: false,
      trackId,
      silent: false,
      reason: MUTE_REASONS.TRACK_NOT_FOUND,
      anySolo,
    };
  }
  if (track.muted === true) {
    return {
      found: true,
      trackId,
      silent: true,
      reason: MUTE_REASONS.MUTED,
      anySolo,
    };
  }
  if (anySolo && track.solo !== true) {
    return {
      found: true,
      trackId,
      silent: true,
      reason: MUTE_REASONS.NOT_SOLOED,
      anySolo,
    };
  }
  return {
    found: true,
    trackId,
    silent: false,
    reason: MUTE_REASONS.NONE,
    anySolo,
  };
}

/**
 * Resolve a single track's output gain.
 *
 * Returns null when the track does not exist. Otherwise:
 * { trackId, found, silent, reason, volumeDb, linear, pan, panGains,
 *   masterDb, masterLinear, masterApplied, left, right, anySolo }
 *
 * `left`/`right` include track fader, equal-power pan, silence and
 * (by default) the master fader. Pass `{ includeMaster: false }` to
 * exclude the master fader.
 */
export function resolveTrackOutput(state, trackId, options = {}) {
  const track = (Array.isArray(state?.tracks) ? state.tracks : []).find(
    (t) => t.id === trackId,
  );
  if (!track) return null;
  const mute = resolveTrackMute(state, trackId);
  const includeMaster = options.includeMaster !== false;
  const volumeDb = clampDb(track.volumeDb);
  const linear = dbToLinear(volumeDb);
  const pan = clampPan(track.pan, { snap: false });
  const panGains = panToGains(pan);
  const masterDb = clampDb(state?.masterVolumeDb ?? ZERO_DB);
  const masterLinear = dbToLinear(masterDb);
  const masterApplied = includeMaster;
  const factor = mute.silent ? 0 : linear * (includeMaster ? masterLinear : 1);
  return {
    trackId,
    found: true,
    silent: mute.silent,
    reason: mute.reason,
    volumeDb,
    linear: roundGain(linear),
    pan,
    panGains,
    masterDb,
    masterLinear: roundGain(masterLinear),
    masterApplied,
    left: roundGain(factor * panGains.left),
    right: roundGain(factor * panGains.right),
    anySolo: mute.anySolo,
  };
}

/**
 * Resolve the whole mix: per-track outputs (master applied), solo ids,
 * silent ids and audible ids.
 */
export function resolveMix(state) {
  const tracks = Array.isArray(state?.tracks) ? state.tracks : [];
  const anySolo = tracks.some((t) => t.solo === true);
  const masterDb = clampDb(state?.masterVolumeDb ?? ZERO_DB);
  const masterLinear = dbToLinear(masterDb);
  const outputs = tracks.map((t) => resolveTrackOutput(state, t.id));
  return {
    anySolo,
    soloTrackIds: tracks.filter((t) => t.solo === true).map((t) => t.id),
    silentTrackIds: outputs.filter((o) => o.silent).map((o) => o.trackId),
    audibleTrackIds: outputs.filter((o) => !o.silent).map((o) => o.trackId),
    master: { volumeDb: masterDb, linear: roundGain(masterLinear) },
    tracks: outputs,
  };
}

/* ------------------------------------------------------------------ */
/* Level meter                                                        */
/* ------------------------------------------------------------------ */

/** Create a fresh meter state resting at the floor. */
export function createMeterState() {
  return {
    levelDb: METER_FLOOR_DB,
    peakDb: METER_FLOOR_DB,
    peakHoldUntilMs: null,
    clipped: false,
    clipUntilMs: null,
    updatedAtMs: null,
  };
}

function clampMeterDb(value) {
  if (!isFiniteNumber(value)) return METER_FLOOR_DB;
  return roundDb(clampNumber(value, METER_FLOOR_DB, METER_CEIL_DB));
}

function resolveInputPeakDb(input) {
  if (isFiniteNumber(input?.peakDb)) return clampMeterDb(input.peakDb);
  if (isFiniteNumber(input?.peakLinear)) {
    if (input.peakLinear <= 0) return METER_FLOOR_DB;
    return clampMeterDb(20 * Math.log10(input.peakLinear));
  }
  return METER_FLOOR_DB;
}

/**
 * Advance the meter state by one frame.
 *
 * input: { peakDb } or { peakLinear }, optional nowMs.
 * - Level falls at LEVEL_DECAY_DB_PER_SEC when the input drops.
 * - Peak holds for PEAK_HOLD_MS then falls at PEAK_DECAY_DB_PER_SEC.
 * - Clipping latches for CLIP_HOLD_MS when peak >= CLIP_THRESHOLD_DB.
 *
 * Missing/invalid input is treated as silence (floor). `nowMs` defaults to
 * the previous timestamp, so omitted time causes no decay.
 */
export function updateMeter(state, input = {}) {
  const prev = state ?? createMeterState();
  const incoming = resolveInputPeakDb(input);
  const prevUpdated = isFiniteNumber(prev.updatedAtMs) ? prev.updatedAtMs : null;
  const nowMs = isFiniteNumber(input?.nowMs)
    ? input.nowMs
    : prevUpdated ?? 0;
  const dtMs =
    prevUpdated === null ? 0 : Math.max(0, nowMs - prevUpdated);

  const prevLevel = isFiniteNumber(prev.levelDb)
    ? prev.levelDb
    : METER_FLOOR_DB;
  const decayedLevel =
    prevLevel - (LEVEL_DECAY_DB_PER_SEC * dtMs) / 1000;
  const levelDb = clampMeterDb(Math.max(incoming, decayedLevel));

  const prevPeak = isFiniteNumber(prev.peakDb) ? prev.peakDb : METER_FLOOR_DB;
  const prevHoldUntil = isFiniteNumber(prev.peakHoldUntilMs)
    ? prev.peakHoldUntilMs
    : null;
  let peakDb;
  let peakHoldUntilMs;
  if (incoming > prevPeak) {
    peakDb = incoming;
    peakHoldUntilMs = nowMs + PEAK_HOLD_MS;
  } else if (prevHoldUntil !== null && nowMs < prevHoldUntil) {
    peakDb = prevPeak;
    peakHoldUntilMs = prevHoldUntil;
  } else {
    const decayStart = prevHoldUntil !== null
      ? Math.max(prevHoldUntil, prevUpdated ?? nowMs)
      : prevUpdated ?? nowMs;
    const peakDecayMs = Math.max(0, nowMs - decayStart);
    const decayedPeak = Math.max(
      METER_FLOOR_DB,
      prevPeak - (PEAK_DECAY_DB_PER_SEC * peakDecayMs) / 1000,
    );
    if (incoming > decayedPeak) {
      peakDb = incoming;
      peakHoldUntilMs = nowMs + PEAK_HOLD_MS;
    } else {
      peakDb = clampMeterDb(decayedPeak);
      peakHoldUntilMs = null;
    }
  }

  const prevClipUntil = isFiniteNumber(prev.clipUntilMs)
    ? prev.clipUntilMs
    : null;
  let clipped;
  let clipUntilMs;
  if (incoming >= CLIP_THRESHOLD_DB) {
    clipped = true;
    clipUntilMs = nowMs + CLIP_HOLD_MS;
  } else if (prev.clipped === true && prevClipUntil !== null && nowMs < prevClipUntil) {
    clipped = true;
    clipUntilMs = prevClipUntil;
  } else {
    clipped = false;
    clipUntilMs = null;
  }

  return {
    levelDb: clampMeterDb(levelDb),
    peakDb: clampMeterDb(peakDb),
    peakHoldUntilMs,
    clipped,
    clipUntilMs,
    updatedAtMs: nowMs,
  };
}

/** Return a fresh meter state (convenience reset). */
export function resetMeter() {
  return createMeterState();
}

/** Map a dB value to its meter zone descriptor { zone, color }. */
export function zoneForDb(db) {
  const value = isFiniteNumber(db) ? db : METER_FLOOR_DB;
  if (value >= CLIP_THRESHOLD_DB) return { ...METER_ZONES.CLIP };
  if (value >= HOT_THRESHOLD_DB) return { ...METER_ZONES.HOT };
  if (value >= CAUTION_THRESHOLD_DB) return { ...METER_ZONES.CAUTION };
  return { ...METER_ZONES.SAFE };
}

/** Map a dB value to a 0..1 meter bar position (floor..clip threshold). */
export function meterPosition(db) {
  const value = isFiniteNumber(db) ? db : METER_FLOOR_DB;
  const span = CLIP_THRESHOLD_DB - METER_FLOOR_DB;
  return roundPos(
    clampNumber((value - METER_FLOOR_DB) / span, 0, 1),
  );
}

/**
 * Produce the display snapshot for a meter state.
 * { levelDb, peakDb, clipped, levelZone, peakZone, levelColor,
 *   peakColor, levelPosition, peakPosition, clipThresholdDb }
 */
export function meterDisplay(state) {
  const levelDb = clampMeterDb(state?.levelDb);
  const peakDb = clampMeterDb(state?.peakDb);
  const levelZone = zoneForDb(levelDb);
  const peakZone = zoneForDb(peakDb);
  return {
    levelDb,
    peakDb,
    clipped: state?.clipped === true,
    levelZone: levelZone.zone,
    peakZone: peakZone.zone,
    levelColor: levelZone.color,
    peakColor: peakZone.color,
    levelPosition: meterPosition(levelDb),
    peakPosition: meterPosition(peakDb),
    clipThresholdDb: CLIP_THRESHOLD_DB,
  };
}

/* ------------------------------------------------------------------ */
/* Fader drag / keyboard adjustment plans                             */
/* ------------------------------------------------------------------ */

function invalidPlan(kind, trackId, reason, extra = {}) {
  return {
    ok: false,
    reason,
    kind,
    trackId: isTrackId(trackId) ? trackId : null,
    fromDb: 0,
    nextDb: 0,
    deltaDb: 0,
    reset: false,
    fine: false,
    snapped: false,
    clamped: false,
    ...extra,
  };
}

/**
 * Start a fader drag session. Pure data; no DOM listeners.
 * `startPointerY` and `pointerY` use client Y coordinates (down = larger).
 */
export function createFaderDragSession(input = {}) {
  const pixelsPerDb =
    isFiniteNumber(input.pixelsPerDb) && input.pixelsPerDb > 0
      ? input.pixelsPerDb
      : DEFAULT_PIXELS_PER_DB;
  const fineScale =
    isFiniteNumber(input.fineScale) && input.fineScale > 0
      ? input.fineScale
      : FINE_DRAG_SCALE;
  return {
    trackId: isTrackId(input.trackId) ? input.trackId : null,
    startDb: clampDb(input.startDb ?? ZERO_DB),
    startPointerY: isFiniteNumber(input.startPointerY)
      ? input.startPointerY
      : 0,
    pixelsPerDb,
    fineScale,
  };
}

/**
 * Compute the target dB for a drag update.
 * Dragging up (smaller pointerY) raises the fader.
 * Shift = fine scale, Alt = reset to 0 dB (takes precedence).
 *
 * Returns a plan: { ok, reason, kind:'fader-drag', trackId, fromDb,
 *   nextDb, deltaDb, pointerDeltaPx, fine, reset, snapped, clamped }.
 */
export function planFaderDrag(session, input = {}) {
  if (
    !session ||
    typeof session !== 'object' ||
    !isFiniteNumber(session.startDb) ||
    !isFiniteNumber(session.startPointerY) ||
    !isFiniteNumber(session.pixelsPerDb) ||
    session.pixelsPerDb <= 0
  ) {
    return invalidPlan('fader-drag', session?.trackId, REASONS.INVALID_SESSION);
  }
  const trackId = isTrackId(session.trackId) ? session.trackId : null;
  if (!trackId) {
    return invalidPlan('fader-drag', null, REASONS.INVALID_TRACK);
  }
  if (!isFiniteNumber(input.pointerY)) {
    return invalidPlan('fader-drag', trackId, REASONS.INVALID_POINTER, {
      fromDb: session.startDb,
      nextDb: session.startDb,
    });
  }

  const fromDb = clampDb(session.startDb);
  const pointerDeltaPx = roundTo(session.startPointerY - input.pointerY, 4);

  if (input.altKey === true) {
    const nextDb = ZERO_DB;
    return {
      ok: true,
      reason: REASONS.OK,
      kind: 'fader-drag',
      trackId,
      fromDb,
      nextDb,
      deltaDb: roundDb(nextDb - fromDb),
      pointerDeltaPx,
      fine: false,
      reset: true,
      snapped: false,
      clamped: false,
    };
  }

  const fine = input.shiftKey === true;
  const scale = fine
    ? isFiniteNumber(session.fineScale) && session.fineScale > 0
      ? session.fineScale
      : FINE_DRAG_SCALE
    : 1;
  const rawDb =
    fromDb + (pointerDeltaPx / session.pixelsPerDb) * scale;
  const nextDb = clampDb(rawDb, { snap: true });
  const snapped =
    nextDb === ZERO_DB && rawDb !== ZERO_DB && Math.abs(rawDb) <= ZERO_SNAP_DB;
  const clamped = rawDb < MIN_DB || rawDb > MAX_DB;

  return {
    ok: true,
    reason: REASONS.OK,
    kind: 'fader-drag',
    trackId,
    fromDb,
    nextDb,
    deltaDb: roundDb(nextDb - fromDb),
    pointerDeltaPx,
    fine,
    reset: false,
    snapped,
    clamped,
  };
}

/**
 * Compute the target dB for a keyboard adjustment.
 * input: { trackId, currentDb, key, shiftKey, altKey,
 *          stepDb?, fineStepDb?, coarseStepDb? }
 *
 * - ArrowUp/ArrowDown: ±stepDb (default 1 dB)
 * - Shift + arrow: ±fineStepDb (default 0.1 dB)
 * - PageUp/PageDown: ±coarseStepDb (default 3 dB)
 * - Alt + any supported key: reset to 0 dB
 */
export function planKeyboardFader(input = {}) {
  const trackId = isTrackId(input.trackId) ? input.trackId : null;
  if (!trackId) {
    return invalidPlan('fader-key', null, REASONS.INVALID_TRACK, {
      handled: false,
      key: input.key ?? null,
      action: 'none',
    });
  }
  if (!isFiniteNumber(input.currentDb)) {
    return invalidPlan('fader-key', trackId, REASONS.INVALID_VALUE, {
      handled: false,
      key: input.key ?? null,
      action: 'none',
    });
  }
  const key = input.key;
  if (!FADER_KEYS.includes(key)) {
    return invalidPlan('fader-key', trackId, REASONS.UNSUPPORTED_KEY, {
      handled: false,
      key: key ?? null,
      action: 'none',
      fromDb: clampDb(input.currentDb),
      nextDb: clampDb(input.currentDb),
    });
  }

  const fromDb = clampDb(input.currentDb, { snap: false });
  const stepDb =
    isFiniteNumber(input.stepDb) && input.stepDb > 0
      ? input.stepDb
      : KEY_STEP_DB;
  const fineStepDb =
    isFiniteNumber(input.fineStepDb) && input.fineStepDb > 0
      ? input.fineStepDb
      : FINE_STEP_DB;
  const coarseStepDb =
    isFiniteNumber(input.coarseStepDb) && input.coarseStepDb > 0
      ? input.coarseStepDb
      : PAGE_STEP_DB;

  if (input.altKey === true) {
    const nextDb = ZERO_DB;
    return {
      ok: true,
      reason: REASONS.OK,
      kind: 'fader-key',
      handled: true,
      key,
      action: 'reset',
      trackId,
      fromDb,
      nextDb,
      deltaDb: roundDb(nextDb - fromDb),
      fine: false,
      reset: true,
      snapped: false,
      clamped: false,
    };
  }

  const isPage = key === 'PageUp' || key === 'PageDown';
  const direction = key === 'ArrowUp' || key === 'PageUp' ? 1 : -1;
  const fine = input.shiftKey === true && !isPage;
  const step = isPage ? coarseStepDb : fine ? fineStepDb : stepDb;
  const rawDb = fromDb + direction * step;
  const nextDb = clampDb(rawDb, { snap: true });
  const snapped =
    nextDb === ZERO_DB && rawDb !== ZERO_DB && Math.abs(rawDb) <= ZERO_SNAP_DB;
  const clamped = rawDb < MIN_DB || rawDb > MAX_DB;

  return {
    ok: true,
    reason: REASONS.OK,
    kind: 'fader-key',
    handled: true,
    key,
    action: 'adjust',
    trackId,
    fromDb,
    nextDb,
    deltaDb: roundDb(nextDb - fromDb),
    fine,
    reset: false,
    snapped,
    clamped,
  };
}

/**
 * Optional helper: apply a fader plan to mixer state.
 * Callers that want to own execution can just read `plan.nextDb` and
 * call `setVolumeDb` themselves.
 */
export function applyFaderPlan(state, plan) {
  if (!plan || plan.ok !== true || !isTrackId(plan.trackId)) {
    return {
      ok: false,
      reason: REASONS.INVALID_TRACK,
      state: cloneState(state),
      track: null,
    };
  }
  if (!isFiniteNumber(plan.nextDb)) {
    return {
      ok: false,
      reason: REASONS.INVALID_VALUE,
      state: cloneState(state),
      track: null,
    };
  }
  return setVolumeDb(state, plan.trackId, plan.nextDb);
}
