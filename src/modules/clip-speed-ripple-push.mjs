// MontaCut clip speed change: ripple push / keep-gap pure state module.
// No DOM, no I/O, no platform APIs. All times are in seconds, snapped to the
// project frame grid (fps) for deterministic overlap and push math.

export const SPEED_RIPPLE_VERSION = 1;
export const DEFAULT_FPS = 30;
export const MIN_CLIP_SPEED = 0.1;
export const MAX_CLIP_SPEED = 8;

export const SPEED_MODES = Object.freeze({
  RIPPLE: 'ripple',
  KEEP_GAP: 'keep-gap',
});

export const SPEED_BLOCK_REASONS = Object.freeze({
  INVALID_STATE: 'INVALID_STATE',
  INVALID_COMMAND: 'INVALID_COMMAND',
  UNKNOWN_COMMAND: 'UNKNOWN_COMMAND',
  INVALID_SPEED: 'INVALID_SPEED',
  INVALID_MODE: 'INVALID_MODE',
  CLIP_NOT_FOUND: 'CLIP_NOT_FOUND',
  LOCKED_CLIP: 'LOCKED_CLIP',
  LOCKED_TRACK: 'LOCKED_TRACK',
  OVERLAP: 'OVERLAP',
  NEGATIVE_START: 'NEGATIVE_START',
  NOTHING_TO_UNDO: 'NOTHING_TO_UNDO',
  INVALID_RECIPE: 'INVALID_RECIPE',
});

const EPS = 1e-9;
const MODE_VALUES = new Set(Object.values(SPEED_MODES));

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isValidId = (value) =>
  (typeof value === 'string' && value.length > 0) ||
  (typeof value === 'number' && Number.isFinite(value));
const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const roundFrames = (seconds, fps) => Math.round(seconds * fps);
const toFrames = (seconds, fps) => Math.round(seconds * fps);
const fromFrames = (frames, fps) => frames / fps;

function assertSpeed(speed, code = SPEED_BLOCK_REASONS.INVALID_SPEED) {
  if (!isFiniteNumber(speed) || speed < MIN_CLIP_SPEED - EPS || speed > MAX_CLIP_SPEED + EPS) {
    throw new RangeError(
      `${code}: speed must be a finite number between ${MIN_CLIP_SPEED} and ${MAX_CLIP_SPEED}: ${String(speed)}`,
    );
  }
  return speed;
}

function isValidSpeed(speed) {
  return (
    isFiniteNumber(speed) &&
    speed >= MIN_CLIP_SPEED - EPS &&
    speed <= MAX_CLIP_SPEED + EPS
  );
}

function blocked(code, message, details = {}) {
  return Object.freeze({ code, message, ...details });
}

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

function cloneHistoryEntry(entry) {
  return {
    ...entry,
    change: entry.change ? structuredClone(entry.change) : null,
    before: entry.before
      ? { mode: entry.before.mode, tracks: cloneTracks(entry.before.tracks) }
      : null,
    after: entry.after
      ? { mode: entry.after.mode, tracks: cloneTracks(entry.after.tracks) }
      : null,
  };
}

function snapshot(state) {
  return { mode: state.mode, tracks: cloneTracks(state.tracks) };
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
  const speed = raw.speed === undefined ? 1 : raw.speed;
  if (!isValidSpeed(speed)) {
    throw new RangeError(
      `clip ${raw.id} speed must be between ${MIN_CLIP_SPEED} and ${MAX_CLIP_SPEED}`,
    );
  }
  const sourceDuration =
    raw.sourceDuration === undefined ? raw.duration * speed : raw.sourceDuration;
  if (!isFiniteNumber(sourceDuration) || sourceDuration <= 0) {
    throw new RangeError(`clip ${raw.id} sourceDuration must be a finite number > 0`);
  }
  if (raw.groupId !== undefined && raw.groupId !== null && !isValidId(raw.groupId)) {
    throw new TypeError(`clip ${raw.id} groupId must be a valid id or null`);
  }
  if (raw.locked !== undefined && typeof raw.locked !== 'boolean') {
    throw new TypeError(`clip ${raw.id} locked must be boolean`);
  }
  const startFrames = Math.max(0, toFrames(raw.start, fps));
  const durationFrames = Math.max(1, toFrames(raw.duration, fps));
  return {
    id: raw.id,
    start: fromFrames(startFrames, fps),
    duration: fromFrames(durationFrames, fps),
    sourceDuration,
    speed,
    groupId: raw.groupId === undefined ? null : raw.groupId,
    locked: raw.locked === true,
  };
}

function normalizeHistory(rawHistory) {
  if (rawHistory === undefined) return [];
  if (!Array.isArray(rawHistory)) {
    throw new TypeError('history must be an array');
  }
  const out = [];
  for (const entry of rawHistory) {
    if (!isPlainObject(entry)) throw new TypeError('history entry must be an object');
    if (!isPlainObject(entry.before) || !isPlainObject(entry.after)) {
      throw new TypeError('history entry must have before/after snapshots');
    }
    if (!Array.isArray(entry.before.tracks) || !Array.isArray(entry.after.tracks)) {
      throw new TypeError('history snapshots must have tracks arrays');
    }
    const copied = cloneHistoryEntry(entry);
    out.push(copied);
  }
  return out;
}

/** Create a normalized, immutable-by-convention speed ripple state. */
export function createSpeedRippleState(initial = {}) {
  if (!isPlainObject(initial)) {
    throw new TypeError('state must be a plain object');
  }
  const fps = initial.fps === undefined ? DEFAULT_FPS : initial.fps;
  if (!isFiniteNumber(fps) || fps <= 0) {
    throw new RangeError('fps must be a finite number > 0');
  }
  const mode = initial.mode === undefined ? SPEED_MODES.RIPPLE : initial.mode;
  if (!MODE_VALUES.has(mode)) {
    throw new RangeError(`mode must be one of ${[...MODE_VALUES].join(', ')}`);
  }
  if (initial.tracks !== undefined && !Array.isArray(initial.tracks)) {
    throw new TypeError('tracks must be an array');
  }
  const rawTracks = initial.tracks ?? [];
  const seenTrackIds = new Set();
  const seenClipIds = new Set();
  const tracks = rawTracks.map((rawTrack, trackIndex) => {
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
    return {
      id: rawTrack.id,
      locked: rawTrack.locked === true,
      clips,
    };
  });
  return {
    version: SPEED_RIPPLE_VERSION,
    fps,
    mode,
    tracks,
    history: normalizeHistory(initial.history),
  };
}

export function normalizeSpeedRippleState(state) {
  return createSpeedRippleState(state);
}

/** New timeline duration for a source duration at the requested playback speed. */
export function computeNewDuration(sourceDuration, newSpeed, fps = DEFAULT_FPS) {
  if (!isFiniteNumber(sourceDuration) || sourceDuration <= 0) {
    throw new RangeError('sourceDuration must be a finite number > 0');
  }
  if (!isFiniteNumber(fps) || fps <= 0) {
    throw new RangeError('fps must be a finite number > 0');
  }
  assertSpeed(newSpeed);
  const frames = Math.max(1, roundFrames(sourceDuration / newSpeed, fps));
  return fromFrames(frames, fps);
}

export function getClipSourceDuration(clip) {
  if (!isPlainObject(clip)) throw new TypeError('clip must be an object');
  if (isFiniteNumber(clip.sourceDuration) && clip.sourceDuration > 0) {
    return clip.sourceDuration;
  }
  const speed = clip.speed === undefined ? 1 : clip.speed;
  return clip.duration * speed;
}

export function getTrack(state, trackId) {
  return state.tracks.find((track) => track.id === trackId) ?? null;
}

export function getClip(state, clipId) {
  for (const track of state.tracks) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (clip) return { track, clip };
  }
  return null;
}

function findOverlaps(tracks, fps) {
  const overlaps = [];
  for (const track of tracks) {
    const sorted = track.clips
      .map((clip) => {
        const startF = toFrames(clip.start, fps);
        const durationF = Math.max(1, toFrames(clip.duration, fps));
        return { clip, startF, endF: startF + durationF };
      })
      .sort((a, b) => a.startF - b.startF || String(a.clip.id).localeCompare(String(b.clip.id)));
    let prev = null;
    for (const current of sorted) {
      if (prev && current.startF < prev.endF) {
        overlaps.push({
          trackId: track.id,
          clipIds: [prev.clip.id, current.clip.id],
          overlapStart: fromFrames(current.startF, fps),
          overlapEnd: fromFrames(Math.min(prev.endF, current.endF), fps),
        });
      }
      if (!prev || current.endF > prev.endF) prev = current;
    }
  }
  return overlaps;
}

function buildChange(clip, trackId, mode, speed, previousDuration, newDuration, pushed, skipped) {
  return {
    clipId: clip.id,
    trackId,
    mode,
    previousSpeed: clip.speed,
    speed,
    previousDuration,
    newDuration,
    delta: newDuration - previousDuration,
    pushed,
    skipped,
  };
}

/**
 * Pure planning step: compute the candidate state, pushed clips and overlap
 * status without touching undo history. Used by both UI previews and the
 * state transition function below.
 */
export function planClipSpeedChange(state, command) {
  if (!isPlainObject(command)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(SPEED_BLOCK_REASONS.INVALID_COMMAND, 'command must be an object'),
      change: null,
      nextState: state,
    };
  }
  const speed = command.speed;
  if (!isValidSpeed(speed)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        SPEED_BLOCK_REASONS.INVALID_SPEED,
        `speed must be a finite number between ${MIN_CLIP_SPEED} and ${MAX_CLIP_SPEED}`,
        { speed },
      ),
      change: null,
      nextState: state,
    };
  }
  const mode = command.mode === undefined ? state.mode : command.mode;
  if (!MODE_VALUES.has(mode)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(SPEED_BLOCK_REASONS.INVALID_MODE, `unknown speed mode: ${String(mode)}`, {
        mode,
      }),
      change: null,
      nextState: state,
    };
  }
  const found = getClip(state, command.clipId);
  if (!found) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        SPEED_BLOCK_REASONS.CLIP_NOT_FOUND,
        `clip not found: ${String(command.clipId)}`,
        { clipId: command.clipId },
      ),
      change: null,
      nextState: state,
    };
  }
  const { track: targetTrack, clip: targetClip } = found;
  if (targetClip.locked) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(SPEED_BLOCK_REASONS.LOCKED_CLIP, `clip is locked: ${targetClip.id}`, {
        clipId: targetClip.id,
        trackId: targetTrack.id,
      }),
      change: null,
      nextState: state,
    };
  }
  if (targetTrack.locked) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        SPEED_BLOCK_REASONS.LOCKED_TRACK,
        `track is locked: ${targetTrack.id}`,
        { clipId: targetClip.id, trackId: targetTrack.id },
      ),
      change: null,
      nextState: state,
    };
  }

  const fps = state.fps;
  const previousDuration = targetClip.duration;
  if (Math.abs(speed - targetClip.speed) <= EPS) {
    const change = buildChange(
      targetClip,
      targetTrack.id,
      mode,
      speed,
      previousDuration,
      previousDuration,
      [],
      [],
    );
    return { ok: true, status: 'noop', blocked: null, change, nextState: state };
  }

  const sourceDuration = getClipSourceDuration(targetClip);
  const newDuration = computeNewDuration(sourceDuration, speed, fps);
  const oldDurationFrames = toFrames(previousDuration, fps);
  const newDurationFrames = toFrames(newDuration, fps);
  const deltaFrames = newDurationFrames - oldDurationFrames;
  const delta = fromFrames(deltaFrames, fps);

  const candidateTracks = cloneTracks(state.tracks);
  const candidateTrack = candidateTracks.find((track) => track.id === targetTrack.id);
  const candidateClip = candidateTrack.clips.find((clip) => clip.id === targetClip.id);
  candidateClip.speed = speed;
  candidateClip.duration = newDuration;

  const pushed = [];
  const skipped = [];

  if (mode === SPEED_MODES.RIPPLE && deltaFrames !== 0) {
    const trackMeta = new Map();
    const groupMap = new Map();
    for (const track of candidateTracks) {
      for (const clip of track.clips) {
        trackMeta.set(clip.id, { track, clip });
        if (clip.groupId !== null && clip.groupId !== undefined) {
          const list = groupMap.get(clip.groupId) ?? [];
          list.push({ track, clip });
          groupMap.set(clip.groupId, list);
        }
      }
    }

    const originalTrackOrder = state.tracks
      .find((track) => track.id === targetTrack.id)
      .clips.map((clip) => clip.id);
    const targetIndex = originalTrackOrder.indexOf(targetClip.id);
    const subsequentIds = originalTrackOrder.slice(targetIndex + 1);

    const moveSet = new Set();
    const groupedIds = new Set();
    const processedGroups = new Set();
    const immovableGroups = new Set();
    const skippedIds = new Set();
    const pushSkipped = (clipId, trackId, reason) => {
      const key = `${String(trackId)}:${String(clipId)}`;
      if (skippedIds.has(key)) return;
      skippedIds.add(key);
      skipped.push({ clipId, trackId, reason });
    };

    for (const clipId of subsequentIds) {
      const meta = trackMeta.get(clipId);
      if (!meta) continue;
      if (meta.clip.locked) {
        pushSkipped(clipId, meta.track.id, 'locked-clip');
        continue;
      }
      if (meta.track.locked) {
        pushSkipped(clipId, meta.track.id, 'locked-track');
        continue;
      }
      const groupId = meta.clip.groupId;
      if (groupId !== null && groupId !== undefined && processedGroups.has(groupId)) {
        if (immovableGroups.has(groupId)) {
          pushSkipped(clipId, meta.track.id, 'group-locked');
        } else {
          moveSet.add(clipId);
          groupedIds.add(clipId);
        }
        continue;
      }
      moveSet.add(clipId);
      if (groupId !== null && groupId !== undefined) {
        processedGroups.add(groupId);
        const members = groupMap.get(groupId) ?? [];
        const immovable = members.find(
          (member) => member.clip.locked || member.track.locked,
        );
        if (immovable) {
          immovableGroups.add(groupId);
          for (const member of members) {
            moveSet.delete(member.clip.id);
            if (member.clip.id !== targetClip.id) {
              pushSkipped(member.clip.id, member.track.id, 'group-locked');
            }
          }
        } else {
          for (const member of members) {
            if (member.clip.id === targetClip.id) continue;
            moveSet.add(member.clip.id);
            groupedIds.add(member.clip.id);
          }
        }
      }
    }

    let negativeStart = null;
    for (const clipId of moveSet) {
      const meta = trackMeta.get(clipId);
      if (!meta) continue;
      const fromStart = meta.clip.start;
      const startFrames = toFrames(fromStart, fps) + deltaFrames;
      if (startFrames < 0) {
        negativeStart = { clipId, trackId: meta.track.id, fromStart };
        break;
      }
      meta.clip.start = fromFrames(startFrames, fps);
      pushed.push({
        clipId,
        trackId: meta.track.id,
        fromStart,
        toStart: meta.clip.start,
        delta,
        grouped: groupedIds.has(clipId),
      });
    }
    if (negativeStart) {
      const change = buildChange(
        targetClip,
        targetTrack.id,
        mode,
        speed,
        previousDuration,
        newDuration,
        pushed,
        skipped,
      );
      return {
        ok: false,
        status: 'blocked',
        blocked: blocked(
          SPEED_BLOCK_REASONS.NEGATIVE_START,
          `ripple push would move clip before 0: ${negativeStart.clipId}`,
          negativeStart,
        ),
        change,
        nextState: state,
      };
    }
  }

  pushed.sort((a, b) => a.toStart - b.toStart || String(a.clipId).localeCompare(String(b.clipId)));
  const change = buildChange(
    targetClip,
    targetTrack.id,
    mode,
    speed,
    previousDuration,
    newDuration,
    pushed,
    skipped,
  );

  const overlaps = findOverlaps(candidateTracks, fps);
  if (overlaps.length > 0) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(
        SPEED_BLOCK_REASONS.OVERLAP,
        `speed change would overlap ${overlaps.length} clip pair(s)`,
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

/** UI helper: dry-run whether a speed change can be applied. */
export function canChangeClipSpeed(state, command) {
  return planClipSpeedChange(state, command);
}

/**
 * Pure state transition for a speed change. On overlap/blocked errors the
 * original state reference is returned unchanged, and the blocked reason is
 * included in the result so the UI can show an "adjustment unavailable" mark.
 */
export function changeClipSpeed(state, command) {
  const plan = planClipSpeedChange(state, command);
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
    type: 'setSpeed',
    clipId: plan.change.clipId,
    mode: plan.change.mode,
    before: snapshot(state),
    after: snapshot(plan.nextState),
    change: structuredClone(plan.change),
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
export function applySpeedTransition(state, command) {
  return changeClipSpeed(state, command);
}

/** Change the ripple / keep-gap mode for future edits. */
export function setSpeedMode(state, mode) {
  if (!MODE_VALUES.has(mode)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(SPEED_BLOCK_REASONS.INVALID_MODE, `unknown speed mode: ${String(mode)}`, {
        mode,
      }),
      change: null,
      state,
    };
  }
  if (state.mode === mode) {
    return {
      ok: true,
      status: 'noop',
      blocked: null,
      change: { previousMode: state.mode, mode },
      state,
    };
  }
  const nextBase = { ...state, mode };
  const entry = {
    type: 'setMode',
    mode,
    before: snapshot(state),
    after: snapshot(nextBase),
    change: { previousMode: state.mode, mode },
  };
  const nextState = {
    ...nextBase,
    history: [...state.history.map(cloneHistoryEntry), entry],
  };
  return {
    ok: true,
    status: 'applied',
    blocked: null,
    change: { previousMode: state.mode, mode },
    state: nextState,
  };
}

export function canUndoClipSpeedChange(state) {
  return Array.isArray(state.history) && state.history.length > 0;
}

export function getUndoHistory(state) {
  return (state.history ?? []).map(cloneHistoryEntry);
}

/** Restore the state snapshot recorded before the last speed/mode change. */
export function undoClipSpeedChange(state) {
  if (!canUndoClipSpeedChange(state)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(SPEED_BLOCK_REASONS.NOTHING_TO_UNDO, 'no undo history'),
      restored: null,
      state,
    };
  }
  const history = state.history.map(cloneHistoryEntry);
  const entry = history.pop();
  const nextState = {
    ...state,
    mode: entry.before.mode,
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
      mode: entry.before.mode,
      change: entry.change ? structuredClone(entry.change) : null,
    },
    state: nextState,
  };
}

/** Single AI/API command dispatcher. */
export function executeSpeedCommand(state, command) {
  if (!isPlainObject(command)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: blocked(SPEED_BLOCK_REASONS.INVALID_COMMAND, 'command must be an object'),
      change: null,
      state,
    };
  }
  switch (command.type) {
    case 'setSpeed':
      return changeClipSpeed(state, command);
    case 'setMode':
      return setSpeedMode(state, command.mode);
    case 'toggleMode':
      return setSpeedMode(
        state,
        state.mode === SPEED_MODES.RIPPLE ? SPEED_MODES.KEEP_GAP : SPEED_MODES.RIPPLE,
      );
    case 'undo':
      return undoClipSpeedChange(state);
    default:
      return {
        ok: false,
        status: 'blocked',
        blocked: blocked(
          SPEED_BLOCK_REASONS.UNKNOWN_COMMAND,
          `unknown speed command: ${String(command.type)}`,
          { type: command.type },
        ),
        change: null,
        state,
      };
  }
}

/** Run an ordered AI recipe of commands against the same pure transitions. */
export function runSpeedRecipe(state, steps) {
  if (!Array.isArray(steps)) {
    return {
      ok: false,
      state,
      results: [],
      blocked: blocked(SPEED_BLOCK_REASONS.INVALID_RECIPE, 'recipe steps must be an array'),
    };
  }
  let current = state;
  const results = [];
  for (const step of steps) {
    const result = executeSpeedCommand(current, step);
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

export function serializeSpeedRippleState(state) {
  return JSON.stringify(state);
}

export function deserializeSpeedRippleState(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(raw)) return null;
  if (raw.version !== SPEED_RIPPLE_VERSION) return null;
  try {
    return createSpeedRippleState(raw);
  } catch {
    return null;
  }
}
