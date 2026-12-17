/**
 * Pure timeline clip trim / ripple / roll editing module.
 *
 * Units in the public API are seconds; all math is performed on integer frames
 * derived from the project fps, so results are deterministic and frame-snapped.
 *
 * No DOM, store, or I/O dependencies: UI drag handlers and AI tool calls can
 * both drive the same commands.
 */

export class ClipEditError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ClipEditError';
    this.code = code;
  }
}

const MODES = new Set(['trim', 'ripple', 'roll']);
const EDGES = new Set(['start', 'end']);

function assertFiniteNumber(value, name, code = 'INVALID_NUMBER') {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ClipEditError(code, `${name} must be a finite number`);
  }
  return value;
}

function resolveMinFrames(fps, minClipDuration) {
  const seconds = minClipDuration === undefined ? 1 / fps : minClipDuration;
  assertFiniteNumber(seconds, 'minClipDuration', 'INVALID_MIN_CLIP_DURATION');
  if (seconds <= 0) {
    throw new ClipEditError(
      'INVALID_MIN_CLIP_DURATION',
      'minClipDuration must be greater than 0',
    );
  }
  // ceil so the resulting frame count never undercuts the requested minimum.
  return Math.max(1, Math.ceil(seconds * fps - 1e-9));
}

function cloneTimeline(timeline) {
  return {
    ...timeline,
    clips: timeline.clips.map((clip) => ({ ...clip })),
  };
}

function cloneChanges(changes) {
  return changes.map((change) => ({
    ...change,
    previous: { ...change.previous },
  }));
}

/**
 * Snap a time value in seconds to the nearest project frame.
 */
export function snapToFrame(seconds, fps) {
  assertFiniteNumber(seconds, 'seconds');
  assertFiniteNumber(fps, 'fps', 'INVALID_FPS');
  if (fps <= 0) {
    throw new ClipEditError('INVALID_FPS', 'fps must be greater than 0');
  }
  const frames = Math.round(seconds * fps);
  return frames === 0 ? 0 : frames / fps;
}

/**
 * Validate and normalize a timeline.
 *
 * Timeline shape:
 *   { fps, minClipDuration?, clips: [{ id, start, duration, sourceOffset, sourceDuration }] }
 *
 * - All times are snapped to the frame grid.
 * - Clips are returned sorted by start.
 * - Clips must not overlap (adjacency is allowed).
 * - Each clip must fit inside its source media:
 *     0 <= sourceOffset and sourceOffset + duration <= sourceDuration.
 */
export function normalizeTimeline(timeline, options = {}) {
  if (!timeline || typeof timeline !== 'object' || Array.isArray(timeline)) {
    throw new ClipEditError('INVALID_TIMELINE', 'timeline must be an object');
  }

  const fps = assertFiniteNumber(timeline.fps, 'fps', 'INVALID_FPS');
  if (fps <= 0) {
    throw new ClipEditError('INVALID_FPS', 'fps must be greater than 0');
  }

  const minSeconds =
    options.minClipDuration !== undefined
      ? options.minClipDuration
      : timeline.minClipDuration;
  const minFrames = resolveMinFrames(fps, minSeconds);

  if (!Array.isArray(timeline.clips)) {
    throw new ClipEditError('INVALID_TIMELINE', 'timeline.clips must be an array');
  }

  const seenIds = new Set();
  const entries = timeline.clips.map((clip, index) => {
    if (!clip || typeof clip !== 'object' || Array.isArray(clip)) {
      throw new ClipEditError(
        'INVALID_CLIP',
        `clip at index ${index} must be an object`,
      );
    }

    const { id } = clip;
    if (typeof id !== 'string' || id.length === 0) {
      throw new ClipEditError(
        'INVALID_CLIP_ID',
        `clip at index ${index} must have a non-empty string id`,
      );
    }
    if (seenIds.has(id)) {
      throw new ClipEditError('DUPLICATE_CLIP_ID', `duplicate clip id: ${id}`);
    }
    seenIds.add(id);

    const start = assertFiniteNumber(clip.start, `clip ${id} start`, 'INVALID_CLIP');
    const duration = assertFiniteNumber(
      clip.duration,
      `clip ${id} duration`,
      'INVALID_CLIP',
    );
    const sourceOffset =
      clip.sourceOffset === undefined
        ? 0
        : assertFiniteNumber(
            clip.sourceOffset,
            `clip ${id} sourceOffset`,
            'INVALID_CLIP',
          );
    const sourceDuration = assertFiniteNumber(
      clip.sourceDuration,
      `clip ${id} sourceDuration`,
      'INVALID_CLIP',
    );

    if (start < 0) {
      throw new ClipEditError(
        'INVALID_CLIP',
        `clip ${id} start must not be negative`,
      );
    }
    if (duration <= 0) {
      throw new ClipEditError(
        'INVALID_CLIP_DURATION',
        `clip ${id} duration must be greater than 0`,
      );
    }
    if (sourceOffset < 0 || sourceDuration < 0) {
      throw new ClipEditError(
        'INVALID_SOURCE_RANGE',
        `clip ${id} source range must not be negative`,
      );
    }
    if (sourceOffset + duration > sourceDuration + 1e-9) {
      throw new ClipEditError(
        'INVALID_SOURCE_RANGE',
        `clip ${id} exceeds its source duration`,
      );
    }

    const startF = Math.round(start * fps);
    const durF = Math.round(duration * fps);
    const offF = Math.round(sourceOffset * fps);
    const srcF = Math.round(sourceDuration * fps);

    if (startF < 0 || durF < 1 || offF < 0 || srcF < 0) {
      throw new ClipEditError(
        'INVALID_CLIP',
        `clip ${id} has invalid frame values`,
      );
    }
    if (durF < minFrames) {
      throw new ClipEditError(
        'CLIP_TOO_SHORT',
        `clip ${id} is shorter than minClipDuration`,
      );
    }
    if (offF + durF > srcF) {
      throw new ClipEditError(
        'INVALID_SOURCE_RANGE',
        `clip ${id} exceeds its source duration on the frame grid`,
      );
    }

    return {
      clip,
      index,
      id,
      startF,
      durF,
      offF,
      srcF,
    };
  });

  entries.sort((a, b) => a.startF - b.startF || a.index - b.index);

  for (let i = 1; i < entries.length; i += 1) {
    const prev = entries[i - 1];
    const curr = entries[i];
    if (curr.startF < prev.startF + prev.durF) {
      throw new ClipEditError(
        'OVERLAPPING_CLIPS',
        `clip ${curr.id} overlaps clip ${prev.id}`,
      );
    }
  }

  const clips = entries.map((entry) => ({
    ...entry.clip,
    id: entry.id,
    start: entry.startF / fps,
    duration: entry.durF / fps,
    sourceOffset: entry.offF / fps,
    sourceDuration: entry.srcF / fps,
  }));

  return {
    ...timeline,
    fps,
    minClipDuration: minFrames / fps,
    clips,
  };
}

function normalizeCommand(command) {
  if (!command || typeof command !== 'object' || Array.isArray(command)) {
    throw new ClipEditError('INVALID_COMMAND', 'command must be an object');
  }
  const { clipId, edge } = command;
  if (typeof clipId !== 'string' || clipId.length === 0) {
    throw new ClipEditError('INVALID_CLIP_ID', 'command.clipId must be a string');
  }
  if (!EDGES.has(edge)) {
    throw new ClipEditError('INVALID_EDGE', 'command.edge must be "start" or "end"');
  }
  const mode = command.mode === undefined ? 'trim' : command.mode;
  if (!MODES.has(mode)) {
    throw new ClipEditError(
      'INVALID_MODE',
      'command.mode must be "trim", "ripple", or "roll"',
    );
  }
  const delta = command.delta === undefined ? 0 : command.delta;
  assertFiniteNumber(delta, 'delta', 'INVALID_DELTA');

  return { clipId, edge, mode, delta };
}

function clampDelta(delta, lower, upper) {
  if (lower > upper) {
    throw new ClipEditError(
      'IMPOSSIBLE_EDIT',
      'edit bounds are inverted; timeline is inconsistent',
    );
  }
  if (delta < lower) {
    return { delta: lower, clamped: true };
  }
  if (delta > upper) {
    return { delta: upper, clamped: true };
  }
  return { delta, clamped: false };
}

function toFrameClips(timeline) {
  const fps = timeline.fps;
  return timeline.clips.map((clip) => ({
    id: clip.id,
    start: Math.round(clip.start * fps),
    duration: Math.round(clip.duration * fps),
    sourceOffset: Math.round(clip.sourceOffset * fps),
    sourceDuration: Math.round(clip.sourceDuration * fps),
    raw: clip,
  }));
}

/**
 * Compute one edit against a normalized timeline.
 * deltaFrames is the requested drag delta, snapped to integer frames.
 */
function computeEdit(originalTimeline, command, minFrames, deltaFrames) {
  const fps = originalTimeline.fps;
  const clips = toFrameClips(originalTimeline);
  const index = clips.findIndex((clip) => clip.id === command.clipId);
  if (index === -1) {
    throw new ClipEditError(
      'CLIP_NOT_FOUND',
      `clip not found: ${command.clipId}`,
    );
  }

  const before = clips.map((clip) => ({ ...clip }));
  const reasons = new Map();
  const { mode, edge } = command;
  let appliedFrames = 0;
  let clamped = false;

  if (mode === 'trim') {
    const clip = clips[index];
    if (edge === 'end') {
      const end = clip.start + clip.duration;
      const lower = minFrames - clip.duration;
      let upper = clip.sourceDuration - clip.sourceOffset - clip.duration;
      if (index + 1 < clips.length) {
        upper = Math.min(upper, clips[index + 1].start - end);
      }
      const result = clampDelta(deltaFrames, lower, upper);
      appliedFrames = result.delta;
      clamped = result.clamped;
      clip.duration += appliedFrames;
      reasons.set(clip.id, 'edit');
    } else {
      const lowerBase = Math.max(-clip.start, -clip.sourceOffset);
      let lower = lowerBase;
      if (index > 0) {
        const prev = clips[index - 1];
        lower = Math.max(lower, prev.start + prev.duration - clip.start);
      }
      const upper = clip.duration - minFrames;
      const result = clampDelta(deltaFrames, lower, upper);
      appliedFrames = result.delta;
      clamped = result.clamped;
      clip.start += appliedFrames;
      clip.duration -= appliedFrames;
      clip.sourceOffset += appliedFrames;
      reasons.set(clip.id, 'edit');
    }
  } else if (mode === 'ripple') {
    const clip = clips[index];
    let shiftFrames = 0;
    if (edge === 'end') {
      const lower = minFrames - clip.duration;
      const upper = clip.sourceDuration - clip.sourceOffset - clip.duration;
      const result = clampDelta(deltaFrames, lower, upper);
      appliedFrames = result.delta;
      clamped = result.clamped;
      clip.duration += appliedFrames;
      shiftFrames = appliedFrames;
    } else {
      // Ripple head trim keeps the clip's timeline start fixed and its source
      // out-point fixed; the in-point moves and the clip end follows.
      const lower = -clip.sourceOffset;
      const upper = clip.duration - minFrames;
      const result = clampDelta(deltaFrames, lower, upper);
      appliedFrames = result.delta;
      clamped = result.clamped;
      clip.sourceOffset += appliedFrames;
      clip.duration -= appliedFrames;
      shiftFrames = -appliedFrames;
    }
    reasons.set(clip.id, 'edit');
    if (shiftFrames !== 0) {
      for (let i = index + 1; i < clips.length; i += 1) {
        clips[i].start += shiftFrames;
        reasons.set(clips[i].id, 'ripple-shift');
      }
    }
  } else {
    // Roll: move the shared boundary between adjacent clips A (left) and B (right).
    let aIndex;
    let bIndex;
    if (edge === 'end') {
      aIndex = index;
      bIndex = index + 1;
    } else {
      aIndex = index - 1;
      bIndex = index;
    }
    if (aIndex < 0 || bIndex >= clips.length) {
      throw new ClipEditError(
        'NO_ADJACENT_CLIP',
        `clip ${command.clipId} has no adjacent clip for roll editing`,
      );
    }
    const a = clips[aIndex];
    const b = clips[bIndex];
    if (a.start + a.duration !== b.start) {
      throw new ClipEditError(
        'NOT_ADJACENT',
        `clips ${a.id} and ${b.id} are not adjacent`,
      );
    }
    const lower = Math.max(
      minFrames - a.duration,
      -b.sourceOffset,
    );
    const upper = Math.min(
      a.sourceDuration - a.sourceOffset - a.duration,
      b.duration - minFrames,
    );
    const result = clampDelta(deltaFrames, lower, upper);
    appliedFrames = result.delta;
    clamped = result.clamped;

    a.duration += appliedFrames;
    b.start += appliedFrames;
    b.duration -= appliedFrames;
    b.sourceOffset += appliedFrames;
    reasons.set(a.id, 'roll');
    reasons.set(b.id, 'roll');
  }

  const newClips = clips.map((clip) => ({
    ...clip.raw,
    id: clip.id,
    start: clip.start / fps,
    duration: clip.duration / fps,
    sourceOffset: clip.sourceOffset / fps,
    sourceDuration: clip.sourceDuration / fps,
  }));

  const changes = [];
  for (let i = 0; i < before.length; i += 1) {
    const prev = before[i];
    const next = clips[i];
    if (
      prev.start !== next.start ||
      prev.duration !== next.duration ||
      prev.sourceOffset !== next.sourceOffset
    ) {
      changes.push({
        clipId: next.id,
        start: next.start / fps,
        duration: next.duration / fps,
        sourceOffset: next.sourceOffset / fps,
        previous: {
          start: prev.start / fps,
          duration: prev.duration / fps,
          sourceOffset: prev.sourceOffset / fps,
        },
        reason: reasons.get(next.id) || 'edit',
      });
    }
  }

  return {
    timeline: { ...originalTimeline, clips: newClips },
    changes,
    appliedDeltaFrames: appliedFrames,
    clamped,
  };
}

function recomputeSession(session, command, deltaSeconds, status) {
  const fps = session.originalTimeline.fps;
  const minFrames = resolveMinFrames(
    fps,
    session.originalTimeline.minClipDuration,
  );
  const deltaFrames = Math.round(deltaSeconds * fps);
  const preview = computeEdit(
    session.originalTimeline,
    command,
    minFrames,
    deltaFrames,
  );

  return {
    ...session,
    status,
    command: { ...command, delta: deltaSeconds },
    timeline: preview.timeline,
    changes: preview.changes,
    requestedDelta: deltaFrames === 0 ? 0 : deltaFrames / fps,
    appliedDelta:
      preview.appliedDeltaFrames === 0 ? 0 : preview.appliedDeltaFrames / fps,
    clamped: preview.clamped,
  };
}

/**
 * Create an idle trim session snapshot.
 *
 * Session states: idle -> trimming -> committed | cancelled.
 * All operations return new session objects; the input is never mutated.
 */
export function createTrimSession(timeline, options = {}) {
  const normalized = normalizeTimeline(timeline, options);
  const original = cloneTimeline(normalized);
  return {
    status: 'idle',
    originalTimeline: original,
    timeline: cloneTimeline(original),
    command: null,
    changes: [],
    requestedDelta: 0,
    appliedDelta: 0,
    clamped: false,
    minClipDuration: normalized.minClipDuration,
  };
}

/**
 * Start a trim gesture. Command:
 *   { clipId, edge: 'start' | 'end', mode?: 'trim' | 'ripple' | 'roll', delta?: seconds }
 */
export function beginTrim(session, command) {
  if (!session || session.status !== 'idle') {
    throw new ClipEditError(
      'INVALID_STATE',
      `beginTrim requires an idle session (got ${session?.status})`,
    );
  }
  const normalized = normalizeCommand(command);
  return recomputeSession(session, normalized, normalized.delta, 'trimming');
}

/**
 * Update the drag delta of an active trim gesture.
 * The preview is always recomputed from the original timeline snapshot, so
 * repeated updates cannot accumulate drift.
 */
export function updateTrim(session, update) {
  if (!session || session.status !== 'trimming') {
    throw new ClipEditError(
      'INVALID_STATE',
      `updateTrim requires a trimming session (got ${session?.status})`,
    );
  }
  let delta;
  if (typeof update === 'number') {
    delta = update;
  } else if (update && typeof update === 'object' && 'delta' in update) {
    delta = update.delta;
  } else {
    throw new ClipEditError(
      'INVALID_DELTA',
      'updateTrim requires a delta number or { delta }',
    );
  }
  assertFiniteNumber(delta, 'delta', 'INVALID_DELTA');
  return recomputeSession(session, session.command, delta, 'trimming');
}

/**
 * Commit the gesture. Returns the committed session with `changes` and the
 * updated `timeline`.
 */
export function commitTrim(session) {
  if (!session || session.status !== 'trimming') {
    throw new ClipEditError(
      'INVALID_STATE',
      `commitTrim requires a trimming session (got ${session?.status})`,
    );
  }
  return {
    ...session,
    status: 'committed',
    timeline: cloneTimeline(session.timeline),
    changes: cloneChanges(session.changes),
  };
}

/**
 * Cancel the gesture. Restores the original timeline snapshot and clears changes.
 */
export function cancelTrim(session) {
  if (!session || session.status !== 'trimming') {
    throw new ClipEditError(
      'INVALID_STATE',
      `cancelTrim requires a trimming session (got ${session?.status})`,
    );
  }
  return {
    ...session,
    status: 'cancelled',
    timeline: cloneTimeline(session.originalTimeline),
    changes: [],
    requestedDelta: 0,
    appliedDelta: 0,
    clamped: false,
  };
}

/**
 * One-shot helper for AI / API callers: begin, apply, and commit in one call.
 * Returns a committed session ({ status, timeline, changes, ... }).
 */
export function applyTrimCommand(timeline, command, options = {}) {
  const session = createTrimSession(timeline, options);
  return commitTrim(beginTrim(session, command));
}
