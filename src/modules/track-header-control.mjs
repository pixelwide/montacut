/**
 * track-header-control.mjs
 *
 * Pure, DOM-independent state helpers for timeline track headers:
 * lock / mute / hide / solo, effective mute resolution (audio vs video),
 * locked-track edit command guards, height clamp / collapse / total,
 * and track reordering with boundary + invalid-input protection.
 *
 * All functions are pure: they never mutate the input state and always
 * return a new state object. Safe to call from UI handlers and AI/API tools.
 */

export const TRACK_KINDS = Object.freeze(['video', 'audio']);
export const TRACK_FLAGS = Object.freeze(['locked', 'muted', 'hidden', 'solo']);

export const MIN_TRACK_HEIGHT = 48;
export const MAX_TRACK_HEIGHT = 240;
export const DEFAULT_TRACK_HEIGHT = 96;
export const COLLAPSED_TRACK_HEIGHT = MIN_TRACK_HEIGHT;

export const EDIT_COMMANDS = Object.freeze(['move', 'delete', 'trim']);

export const REASONS = Object.freeze({
  OK: 'ok',
  TRACK_NOT_FOUND: 'track-not-found',
  TRACK_LOCKED: 'track-locked',
  UNSUPPORTED_COMMAND: 'unsupported-command',
  INVALID_FLAG: 'invalid-flag',
  INVALID_KIND: 'invalid-kind',
  INVALID_HEIGHT: 'invalid-height',
  INVALID_DELTA: 'invalid-delta',
  BOUNDARY: 'boundary',
});

const isFiniteNumber = (value) =>
  typeof value === 'number' && Number.isFinite(value);

const isTrackId = (id) => typeof id === 'string' && id.length > 0;

function normalizeHeight(value, fallback = DEFAULT_TRACK_HEIGHT) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.min(MAX_TRACK_HEIGHT, Math.max(MIN_TRACK_HEIGHT, value));
}

/**
 * Normalize an input track into a complete track-header record.
 * Invalid/missing kind defaults to 'video'; heights are clamped.
 */
export function createTrack(input = {}) {
  const id = isTrackId(input.id) ? input.id : null;
  const kind = TRACK_KINDS.includes(input.kind) ? input.kind : 'video';
  const height = normalizeHeight(input.height);
  const collapsed = input.collapsed === true;
  const expandedHeight = normalizeHeight(
    input.expandedHeight,
    height > COLLAPSED_TRACK_HEIGHT ? height : DEFAULT_TRACK_HEIGHT,
  );

  return {
    id,
    kind,
    locked: input.locked === true,
    muted: input.muted === true,
    hidden: input.hidden === true,
    solo: input.solo === true,
    height: collapsed ? COLLAPSED_TRACK_HEIGHT : height,
    collapsed,
    expandedHeight,
  };
}

/** Create a normalized state from a list of track inputs. */
export function createState(tracks = []) {
  return {
    tracks: Array.isArray(tracks) ? tracks.map((t) => createTrack(t)) : [],
  };
}

function cloneState(state) {
  const tracks = Array.isArray(state?.tracks) ? state.tracks : [];
  return { tracks: tracks.map((t) => ({ ...t })) };
}

function findIndex(state, trackId) {
  const tracks = Array.isArray(state?.tracks) ? state.tracks : [];
  return tracks.findIndex((t) => t.id === trackId);
}

/** Return the track record for an id, or null. */
export function getTrack(state, trackId) {
  const index = findIndex(state, trackId);
  return index === -1 ? null : { ...state.tracks[index] };
}

/**
 * Set a single boolean flag on a track.
 * Returns { ok, state, track, reason }. Unknown id/flag leaves state unchanged.
 */
export function setTrackFlag(state, trackId, flag, value) {
  if (!TRACK_FLAGS.includes(flag)) {
    return { ok: false, reason: REASONS.INVALID_FLAG, state: cloneState(state), track: null };
  }
  const next = cloneState(state);
  const index = findIndex(next, trackId);
  if (index === -1) {
    return { ok: false, reason: REASONS.TRACK_NOT_FOUND, state: next, track: null };
  }
  next.tracks[index][flag] = value === true;
  return { ok: true, reason: REASONS.OK, state: next, track: { ...next.tracks[index] } };
}

/** Toggle a single boolean flag on a track. */
export function toggleTrackFlag(state, trackId, flag) {
  if (!TRACK_FLAGS.includes(flag)) {
    return { ok: false, reason: REASONS.INVALID_FLAG, state: cloneState(state), track: null };
  }
  const index = findIndex(state, trackId);
  if (index === -1) {
    return { ok: false, reason: REASONS.TRACK_NOT_FOUND, state: cloneState(state), track: null };
  }
  const next = setTrackFlag(state, trackId, flag, !state.tracks[index][flag]);
  return next;
}

/** Convenience wrappers for the four header toggles. */
export const toggleLocked = (state, id) => toggleTrackFlag(state, id, 'locked');
export const toggleMuted = (state, id) => toggleTrackFlag(state, id, 'muted');
export const toggleHidden = (state, id) => toggleTrackFlag(state, id, 'hidden');
export const toggleSolo = (state, id) => toggleTrackFlag(state, id, 'solo');

/**
 * Resolve effective mute per track.
 *
 * Rules:
 * - A track is effectively muted when its own `muted` flag is set.
 * - Solo is scoped by track kind: an audio solo mutes other audio tracks
 *   only; a video solo mutes other video tracks only.
 * - When one or more tracks of a kind are soloed, every non-solo track of
 *   that same kind is effectively muted. The soloed track itself stays
 *   audible unless its own `muted` flag is set.
 * - Hidden is reported separately via `hidden`; it does not imply mute.
 *
 * Returns a plain object map: { [trackId]: { muted, reason, kind } }.
 */
export function resolveEffectiveMute(state) {
  const tracks = Array.isArray(state?.tracks) ? state.tracks : [];
  const soloKinds = new Set(
    tracks.filter((t) => t.solo === true).map((t) => t.kind),
  );

  const result = {};
  for (const track of tracks) {
    if (!isTrackId(track.id)) continue;
    let muted = track.muted === true;
    let reason = muted ? 'track-muted' : 'none';
    if (!muted && !track.solo && soloKinds.has(track.kind)) {
      muted = true;
      reason = `solo-${track.kind}`;
    }
    result[track.id] = { muted, reason, kind: track.kind };
  }
  return result;
}

/** True when the given track is effectively muted (own mute or solo masking). */
export function isEffectivelyMuted(state, trackId) {
  const map = resolveEffectiveMute(state);
  return map[trackId]?.muted === true;
}

/**
 * Guard an edit command against a track's lock state.
 * Supported commands: 'move' | 'delete' | 'trim' (clip edits).
 *
 * Returns { allowed, reason, trackId, command }. `reason` is a stable code
 * from REASONS so UI and API callers can surface the same message.
 */
export function checkEditCommand(state, trackId, command) {
  if (!EDIT_COMMANDS.includes(command)) {
    return {
      allowed: false,
      reason: REASONS.UNSUPPORTED_COMMAND,
      trackId,
      command,
    };
  }
  const track = findIndex(state, trackId) === -1 ? null : state.tracks[findIndex(state, trackId)];
  if (!track) {
    return { allowed: false, reason: REASONS.TRACK_NOT_FOUND, trackId, command };
  }
  if (track.locked === true) {
    return { allowed: false, reason: REASONS.TRACK_LOCKED, trackId, command };
  }
  return { allowed: true, reason: REASONS.OK, trackId, command };
}

/** Clamp an arbitrary height into the allowed range. */
export function clampHeight(height) {
  return normalizeHeight(height);
}

/**
 * Set a track's height with clamping. Non-finite input (NaN, null, strings)
 * is rejected without changing state. Expanding past the collapsed minimum
 * un-collapses the track.
 */
export function setTrackHeight(state, trackId, height) {
  const next = cloneState(state);
  const index = findIndex(next, trackId);
  if (index === -1) {
    return { ok: false, reason: REASONS.TRACK_NOT_FOUND, state: next, track: null };
  }
  if (!isFiniteNumber(height)) {
    return { ok: false, reason: REASONS.INVALID_HEIGHT, state: next, track: null };
  }
  const track = next.tracks[index];
  const clamped = normalizeHeight(height);
  track.height = clamped;
  if (clamped > COLLAPSED_TRACK_HEIGHT) {
    track.collapsed = false;
    track.expandedHeight = clamped;
  } else {
    track.collapsed = true;
  }
  return { ok: true, reason: REASONS.OK, state: next, track: { ...track } };
}

/**
 * Collapse or expand a track.
 * Collapsing stores the current expanded height and shrinks to the minimum.
 * Expanding restores the stored expanded height (clamped).
 */
export function setCollapsed(state, trackId, collapsed) {
  const next = cloneState(state);
  const index = findIndex(next, trackId);
  if (index === -1) {
    return { ok: false, reason: REASONS.TRACK_NOT_FOUND, state: next, track: null };
  }
  const track = next.tracks[index];
  if (collapsed === true) {
    if (!track.collapsed) {
      track.expandedHeight = normalizeHeight(track.height);
      track.height = COLLAPSED_TRACK_HEIGHT;
      track.collapsed = true;
    }
  } else {
    track.collapsed = false;
    track.height = normalizeHeight(track.expandedHeight);
  }
  return { ok: true, reason: REASONS.OK, state: next, track: { ...track } };
}

/** Toggle collapse state for a track. */
export function toggleCollapsed(state, trackId) {
  const index = findIndex(state, trackId);
  if (index === -1) {
    return { ok: false, reason: REASONS.TRACK_NOT_FOUND, state: cloneState(state), track: null };
  }
  return setCollapsed(state, trackId, !state.tracks[index].collapsed);
}

/**
 * Sum track heights. By default includes every track; pass
 * { visibleOnly: true } to exclude hidden tracks.
 */
export function totalTrackHeight(state, options = {}) {
  const tracks = Array.isArray(state?.tracks) ? state.tracks : [];
  const visibleOnly = options.visibleOnly === true;
  let total = 0;
  for (const track of tracks) {
    if (visibleOnly && track.hidden === true) continue;
    total += normalizeHeight(track.height);
  }
  return total;
}

/**
 * Move a track up (-1) or down (+1) by `delta` positions.
 *
 * Returns { ok, reason, state, changed } where `changed` lists every track
 * whose position changed as { id, from, to } in new order. Boundary moves
 * and invalid input (missing id, NaN delta) leave state unchanged and report
 * a reason.
 */
export function moveTrack(state, trackId, delta = 0) {
  const next = cloneState(state);
  const tracks = next.tracks;
  const index = tracks.findIndex((t) => t.id === trackId);
  if (index === -1) {
    return { ok: false, reason: REASONS.TRACK_NOT_FOUND, state: next, changed: [] };
  }
  if (!isFiniteNumber(delta)) {
    return { ok: false, reason: REASONS.INVALID_DELTA, state: next, changed: [] };
  }
  const step = Math.trunc(delta);
  if (step === 0) {
    return { ok: false, reason: REASONS.INVALID_DELTA, state: next, changed: [] };
  }
  const target = Math.min(tracks.length - 1, Math.max(0, index + step));
  if (target === index) {
    return { ok: false, reason: REASONS.BOUNDARY, state: next, changed: [] };
  }

  const [moved] = tracks.splice(index, 1);
  tracks.splice(target, 0, moved);

  const changed = tracks
    .map((track, to) => {
      const from = state.tracks.findIndex((t) => t.id === track.id);
      return from === to ? null : { id: track.id, from, to };
    })
    .filter(Boolean);

  return { ok: true, reason: REASONS.OK, state: next, changed };
}
