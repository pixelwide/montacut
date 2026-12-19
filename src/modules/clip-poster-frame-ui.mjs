// clip-poster-frame-ui.mjs — DOM-free poster frame state for MontaCut clips.

export const POSTER_STATE_VERSION = 1;
export const POSTER_POLICIES = Object.freeze(['first', 'middle']);
export const DEFAULT_POLICY = 'first';
const MODES = ['custom', 'default'];

function assertClip(clip) {
  if (!clip || typeof clip !== 'object') throw new TypeError('clip must be an object');
  if (typeof clip.id !== 'string' || clip.id.length === 0) throw new TypeError('clip.id must be a non-empty string');
  if (!Number.isFinite(clip.start) || !Number.isFinite(clip.end)) throw new RangeError('clip start/end must be finite numbers');
  if (clip.start > clip.end) throw new RangeError('clip.start must be <= clip.end');
  return clip;
}

function assertTime(time, label = 'time') {
  if (typeof time !== 'number' || !Number.isFinite(time)) throw new RangeError(`${label} must be a finite number`);
  return time;
}

function assertPolicy(policy) {
  if (!POSTER_POLICIES.includes(policy)) throw new RangeError(`unknown poster policy: ${policy}`);
  return policy;
}

function assertState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new TypeError('state must be a plain object');
  return state;
}

function makeEntry(clipId, time, mode, policy) {
  return { clipId, time, mode, policy: mode === 'default' ? policy : null };
}

function validateEntry(entry) {
  if (!entry || typeof entry !== 'object') throw new TypeError('poster entry must be an object');
  if (typeof entry.clipId !== 'string' || entry.clipId.length === 0) throw new TypeError('poster.clipId must be a non-empty string');
  assertTime(entry.time, 'poster.time');
  if (!MODES.includes(entry.mode)) throw new RangeError(`invalid poster mode: ${entry.mode}`);
  if (entry.mode === 'default') assertPolicy(entry.policy);
  else if (entry.policy !== null && entry.policy !== undefined) assertPolicy(entry.policy);
  return entry;
}

export function clampTime(clip, time) {
  assertClip(clip);
  assertTime(time);
  if (time < clip.start) return clip.start;
  if (time > clip.end) return clip.end;
  return time;
}

export function defaultPosterTime(clip, policy = DEFAULT_POLICY) {
  assertClip(clip);
  assertPolicy(policy);
  return policy === 'middle' ? clip.start + (clip.end - clip.start) / 2 : clip.start;
}

export function createDefaultPoster(clip, policy = DEFAULT_POLICY) {
  return makeEntry(clip.id, defaultPosterTime(clip, policy), 'default', policy);
}

export function getPoster(state, clip, policy = DEFAULT_POLICY) {
  assertState(state);
  assertClip(clip);
  assertPolicy(policy);
  return state[clip.id] ?? createDefaultPoster(clip, policy);
}

export function setPosterFrame(state, clip, time) {
  const next = { ...assertState(state) };
  assertClip(clip);
  const clamped = clampTime(clip, time);
  const before = state[clip.id] ?? null;
  const poster = makeEntry(clip.id, clamped, 'custom', null);
  next[clip.id] = poster;
  return { state: next, poster, clamped: clamped !== time, inverse: { op: 'set', clipId: clip.id, before } };
}

export function setPosterFrameFromPlayhead(state, clip, playheadTime) {
  return setPosterFrame(state, clip, playheadTime);
}

export function resetPosterFrame(state, clip, policy = DEFAULT_POLICY) {
  const next = { ...assertState(state) };
  assertClip(clip);
  assertPolicy(policy);
  const before = state[clip.id] ?? null;
  const poster = createDefaultPoster(clip, policy);
  next[clip.id] = poster;
  return { state: next, poster, inverse: { op: 'set', clipId: clip.id, before } };
}

export function adjustPosterForTrim(state, clip, policy = DEFAULT_POLICY) {
  const next = { ...assertState(state) };
  assertClip(clip);
  assertPolicy(policy);
  const before = state[clip.id] ?? null;
  let poster = before;
  let changed = false;
  if (!before) {
    poster = createDefaultPoster(clip, policy);
    changed = true;
  } else if (before.mode === 'default') {
    const p = before.policy ?? policy;
    const t = defaultPosterTime(clip, p);
    if (before.time !== t) {
      poster = makeEntry(clip.id, t, 'default', p);
      changed = true;
    }
  } else if (before.time < clip.start || before.time > clip.end) {
    poster = makeEntry(clip.id, clampTime(clip, before.time), 'custom', null);
    changed = true;
  }
  next[clip.id] = poster;
  return { state: next, poster, changed, inverse: { op: 'set', clipId: clip.id, before } };
}

export function inheritPosterForClone(state, sourceClip, targetClip, policy = DEFAULT_POLICY) {
  const next = { ...assertState(state) };
  assertClip(sourceClip);
  assertClip(targetClip);
  assertPolicy(policy);
  const source = state[sourceClip.id] ?? createDefaultPoster(sourceClip, policy);
  validateEntry(source);
  const before = state[targetClip.id] ?? null;
  const poster = source.mode === 'default'
    ? createDefaultPoster(targetClip, source.policy ?? policy)
    : makeEntry(targetClip.id, clampTime(targetClip, source.time), 'custom', null);
  next[targetClip.id] = poster;
  return { state: next, poster, inverse: { op: 'set', clipId: targetClip.id, before } };
}

export function splitPoster(state, clip, splitTime, leftClip, rightClip, policy = DEFAULT_POLICY) {
  const next = { ...assertState(state) };
  assertClip(clip);
  assertClip(leftClip);
  assertClip(rightClip);
  assertPolicy(policy);
  assertTime(splitTime, 'splitTime');
  if (splitTime < clip.start || splitTime > clip.end) throw new RangeError('splitTime must be within clip range');
  const source = state[clip.id] ?? createDefaultPoster(clip, policy);
  validateEntry(source);
  const changes = [];
  for (const id of new Set([clip.id, leftClip.id, rightClip.id])) {
    changes.push({ clipId: id, before: state[id] ?? null });
  }
  const left = source.mode === 'default'
    ? createDefaultPoster(leftClip, source.policy ?? policy)
    : makeEntry(leftClip.id, clampTime(leftClip, source.time), 'custom', null);
  const right = createDefaultPoster(rightClip, policy);
  next[leftClip.id] = left;
  next[rightClip.id] = right;
  if (clip.id !== leftClip.id && clip.id !== rightClip.id) delete next[clip.id];
  return { state: next, left, right, inverse: { op: 'batch', changes } };
}

export function resetAllPosters(state, clips, policy = DEFAULT_POLICY) {
  const next = { ...assertState(state) };
  assertPolicy(policy);
  if (!Array.isArray(clips)) throw new TypeError('clips must be an array');
  const beforeById = new Map();
  for (const clip of clips) {
    assertClip(clip);
    if (!beforeById.has(clip.id)) beforeById.set(clip.id, state[clip.id] ?? null);
    next[clip.id] = createDefaultPoster(clip, policy);
  }
  const changes = [...beforeById].map(([clipId, before]) => ({ clipId, before }));
  return { state: next, inverse: { op: 'batch', changes } };
}

export function applyInverse(state, inverse) {
  const next = { ...assertState(state) };
  if (!inverse || typeof inverse !== 'object') throw new TypeError('inverse must be an object');
  const restore = (clipId, before) => {
    if (before === null || before === undefined) delete next[clipId];
    else next[clipId] = { ...validateEntry(before) };
  };
  if (inverse.op === 'noop') return next;
  if (inverse.op === 'set') {
    restore(inverse.clipId, inverse.before);
    return next;
  }
  if (inverse.op === 'batch') {
    if (!Array.isArray(inverse.changes)) throw new TypeError('inverse.changes must be an array');
    for (const c of inverse.changes) restore(c.clipId, c.before);
    return next;
  }
  throw new RangeError(`unknown inverse op: ${inverse.op}`);
}

export function serializePosterState(state) {
  assertState(state);
  const items = Object.keys(state).sort().map((key) => {
    const e = validateEntry(state[key]);
    if (e.clipId !== key) throw new RangeError(`poster key mismatch for ${key}`);
    return { clipId: e.clipId, time: e.time, mode: e.mode, policy: e.mode === 'default' ? e.policy : null };
  });
  return JSON.stringify({ version: POSTER_STATE_VERSION, items });
}

export function deserializePosterState(json) {
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new RangeError('invalid poster state JSON');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.version !== POSTER_STATE_VERSION || !Array.isArray(parsed.items)) {
    throw new RangeError('invalid poster state payload');
  }
  const state = {};
  for (const raw of parsed.items) {
    const e = validateEntry(raw);
    if (Object.prototype.hasOwnProperty.call(state, e.clipId)) throw new RangeError(`duplicate clipId: ${e.clipId}`);
    state[e.clipId] = { clipId: e.clipId, time: e.time, mode: e.mode, policy: e.mode === 'default' ? e.policy : null };
  }
  return state;
}
