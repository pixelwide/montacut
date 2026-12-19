// slip-slide-ui.mjs — DOM-free clip slip / slide / nudge editing module.
// All positions, durations and source handles are integer frames.

export const NUDGE_AMOUNTS = Object.freeze([-10, -5, -1, 1, 5, 10]);
export const DEFAULT_MIN_DURATION = 1;

const isInt = (n) => Number.isInteger(n);

function cloneClip(c) {
  return {
    id: c.id,
    start: c.start,
    duration: c.duration,
    sourceIn: c.sourceIn,
    sourceOut: c.sourceOut,
    sourceDuration: c.sourceDuration,
  };
}

function cloneClips(clips) {
  return clips.map(cloneClip);
}

function validateClip(c, minDuration) {
  if (!c || typeof c !== 'object') return 'invalid-clip';
  for (const k of ['start', 'duration', 'sourceIn', 'sourceOut', 'sourceDuration']) {
    if (!isInt(c[k])) return `invalid-${k}`;
  }
  if (c.duration <= 0 || c.sourceDuration <= 0) return 'zero-handle';
  if (c.sourceIn < 0 || c.sourceOut > c.sourceDuration) return 'source-out-of-range';
  if (c.sourceOut - c.sourceIn !== c.duration) return 'duration-mismatch';
  if (c.duration < minDuration) return 'below-min-duration';
  if (c.start < 0) return 'negative-start';
  return null;
}

function fail(state, reason) {
  return { ok: false, state, applied: 0, inverse: null, reason };
}

function done(state, applied, inverse) {
  return { ok: true, state, applied, inverse, reason: null };
}

function withClips(state, clips) {
  const initial = state.initial ?? state.clips;
  return { ...state, clips, initial: cloneClips(initial) };
}

export function createState({ clips = [], minDuration = DEFAULT_MIN_DURATION } = {}) {
  if (!isInt(minDuration) || minDuration < 1) throw new RangeError('minDuration must be a positive integer');
  if (!Array.isArray(clips)) throw new TypeError('clips must be an array');
  for (const c of clips) {
    const err = validateClip(c, minDuration);
    if (err) throw new RangeError(`invalid clip: ${err}`);
  }
  const normalized = cloneClips(clips);
  return { version: 1, minDuration, clips: normalized, initial: cloneClips(normalized) };
}

// Slip: timeline start/duration fixed; source in/out move together, clamped to source bounds.
export function slip(state, clipIndex, delta) {
  const clips = state?.clips;
  if (!Array.isArray(clips) || !isInt(clipIndex) || clipIndex < 0 || clipIndex >= clips.length) {
    return fail(state, 'invalid-clip-index');
  }
  if (!isInt(delta) || delta === 0) return fail(state, 'zero-or-invalid-delta');
  const clip = clips[clipIndex];
  const err = validateClip(clip, state.minDuration);
  if (err) return fail(state, err);

  const lo = -clip.sourceIn;
  const hi = clip.sourceDuration - clip.sourceOut;
  const applied = Math.max(lo, Math.min(hi, delta));
  if (applied === 0) return fail(state, 'clamped-to-zero');

  const nextClips = cloneClips(clips);
  const target = nextClips[clipIndex];
  target.sourceIn += applied;
  target.sourceOut += applied;
  return done(withClips(state, nextClips), applied, { type: 'slip', clipIndex, delta: -applied });
}

// Slide: move clip; previous out and next in adjust, both keeping minDuration and source bounds.
export function slide(state, clipIndex, delta) {
  const clips = state?.clips;
  if (!Array.isArray(clips) || !isInt(clipIndex) || clipIndex < 0 || clipIndex >= clips.length) {
    return fail(state, 'invalid-clip-index');
  }
  if (!isInt(delta) || delta === 0) return fail(state, 'zero-or-invalid-delta');
  if (clipIndex === 0 || clipIndex === clips.length - 1) return fail(state, 'no-neighbor');

  const min = state.minDuration;
  const prev = clips[clipIndex - 1];
  const cur = clips[clipIndex];
  const next = clips[clipIndex + 1];
  for (const c of [prev, cur, next]) {
    const err = validateClip(c, min);
    if (err) return fail(state, err);
  }
  if (prev.start + prev.duration !== cur.start || cur.start + cur.duration !== next.start) {
    return fail(state, 'not-contiguous');
  }

  const lo = Math.max(min - prev.duration, -next.sourceIn, -cur.start);
  const hi = Math.min(prev.sourceDuration - prev.sourceOut, next.duration - min);
  if (lo > hi) return fail(state, 'no-room');
  const applied = Math.max(lo, Math.min(hi, delta));
  if (applied === 0) return fail(state, 'clamped-to-zero');

  const nextClips = cloneClips(clips);
  const p = nextClips[clipIndex - 1];
  const c = nextClips[clipIndex];
  const n = nextClips[clipIndex + 1];
  p.duration += applied;
  p.sourceOut += applied;
  c.start += applied;
  n.start += applied;
  n.duration -= applied;
  n.sourceIn += applied;
  return done(withClips(state, nextClips), applied, { type: 'slide', clipIndex, delta: -applied });
}

// Nudge: fixed frame steps ±1/±5/±10. mode 'slide' (default) or 'slip'.
export function nudge(state, clipIndex, amount, mode = 'slide') {
  if (!NUDGE_AMOUNTS.includes(amount)) return fail(state, 'invalid-nudge-amount');
  if (mode === 'slip') return slip(state, clipIndex, amount);
  if (mode === 'slide') return slide(state, clipIndex, amount);
  return fail(state, 'invalid-nudge-mode');
}

export function serialize(state) {
  return JSON.stringify({
    version: state.version ?? 1,
    minDuration: state.minDuration,
    clips: cloneClips(state.clips),
    initial: cloneClips(state.initial ?? state.clips),
  });
}

export function deserialize(input) {
  let raw;
  try {
    raw = typeof input === 'string' ? JSON.parse(input) : input;
  } catch {
    return fail(null, 'invalid-json');
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.clips)) return fail(null, 'invalid-payload');
  const minDuration = raw.minDuration ?? DEFAULT_MIN_DURATION;
  if (!isInt(minDuration) || minDuration < 1) return fail(null, 'invalid-min-duration');
  const initialRaw = Array.isArray(raw.initial) ? raw.initial : raw.clips;
  for (const list of [raw.clips, initialRaw]) {
    for (const c of list) {
      const err = validateClip(c, minDuration);
      if (err) return fail(null, err);
    }
  }
  const state = {
    version: 1,
    minDuration,
    clips: cloneClips(raw.clips),
    initial: cloneClips(initialRaw),
  };
  return done(state, 0, null);
}

export function resetState(state) {
  const base = state.initial ?? state.clips;
  return {
    version: 1,
    minDuration: state.minDuration,
    clips: cloneClips(base),
    initial: cloneClips(base),
  };
}

export function applyAction(state, action) {
  if (!action || typeof action !== 'object') return fail(state, 'invalid-action');
  switch (action.type) {
    case 'slip':
      return slip(state, action.clipIndex, action.delta);
    case 'slide':
      return slide(state, action.clipIndex, action.delta);
    case 'nudge':
      return nudge(state, action.clipIndex, action.amount, action.mode);
    case 'reset': {
      const next = resetState(state);
      return done(next, 0, { type: 'restore', clips: cloneClips(state.clips) });
    }
    case 'restore': {
      if (!Array.isArray(action.clips)) return fail(state, 'invalid-restore');
      for (const c of action.clips) {
        const err = validateClip(c, state.minDuration);
        if (err) return fail(state, err);
      }
      return done({ ...state, clips: cloneClips(action.clips) }, 0, {
        type: 'restore',
        clips: cloneClips(state.clips),
      });
    }
    default:
      return fail(state, 'unknown-action');
  }
}

export function undo(state, record) {
  if (!record || !record.inverse) return fail(state, 'no-inverse');
  return applyAction(state, record.inverse);
}

// Recipe runner for scripted / AI-driven sequences of actions.
export function runRecipe(state, actions) {
  let current = state;
  const records = [];
  for (const action of actions ?? []) {
    const result = applyAction(current, action);
    if (!result.ok) {
      return { ok: false, state: current, records, failed: action, reason: result.reason };
    }
    current = result.state;
    records.push({ action, applied: result.applied, inverse: result.inverse });
  }
  return { ok: true, state: current, records, failed: null, reason: null };
}
