// J/L cut UI prep — pure, DOM-free state/ops module.
// Sign convention: offsets are seconds relative to the nominal cut point
// (positive = later/right, negative = earlier/left).
//   audioOffset < videoOffset => 'j' (J-cut: next clip's audio starts first)
//   audioOffset > videoOffset => 'l' (L-cut: next clip's video starts first)
//   equal                     => 'none'
export const J = 'j';
export const L = 'l';
export const NONE = 'none';
export const MIN_DURATION = 1e-6;
const TRACKS = ['audio', 'video'];
const key = (aId, bId) => `${aId}>${bId}`;
const cloneCuts = (cuts) =>
  Object.fromEntries(Object.entries(cuts || {}).map(([k, v]) => [k, { ...v }]));
function boundaryIndex(state, aId, bId) {
  const j = state.clips.findIndex((c) => c.id === aId);
  if (j < 0 || j >= state.clips.length - 1) return null;
  return state.clips[j + 1].id === bId ? j : null;
}
const boundaryKeyAt = (state, j) => key(state.clips[j].id, state.clips[j + 1].id);
function offsetAt(state, j, track) {
  if (j < 0 || j > state.clips.length - 2) return 0;
  const cut = state.cuts[boundaryKeyAt(state, j)];
  return cut ? cut[`${track}Offset`] : 0;
}
function nominalTime(state, j) {
  let t = 0;
  for (let i = 0; i <= j; i++) t += state.clips[i].duration;
  return t;
}
// Valid range for boundary j on one track: neighboring cut offsets,
// clip lengths (non-empty segments) and source handles of both clips.
function clampRange(state, j, track) {
  const a = state.clips[j];
  const b = state.clips[j + 1];
  const p = offsetAt(state, j - 1, track);
  const q = offsetAt(state, j + 1, track);
  const lo = Math.max(p - a.duration + MIN_DURATION, -b.handles[`${track}In`]);
  const hi = Math.min(b.duration + q - MIN_DURATION, a.handles[`${track}Out`]);
  return [lo, hi];
}
function clampOffset(state, j, track, value) {
  const [lo, hi] = clampRange(state, j, track);
  if (lo > hi + 1e-9) return null;
  const c = Math.min(hi, Math.max(lo, value));
  return Object.is(c, -0) ? 0 : c;
}
export function classifyOffsets(audioOffset, videoOffset) {
  if (!Number.isFinite(audioOffset) || !Number.isFinite(videoOffset)) throw new Error('invalid-offset');
  if (audioOffset < videoOffset) return J;
  if (audioOffset > videoOffset) return L;
  return NONE;
}
function cutInfo(state, j) {
  const audioOffset = offsetAt(state, j, 'audio');
  const videoOffset = offsetAt(state, j, 'video');
  const nominal = nominalTime(state, j);
  return {
    aId: state.clips[j].id, bId: state.clips[j + 1].id, nominal,
    audioOffset, videoOffset,
    audioCut: nominal + audioOffset, videoCut: nominal + videoOffset,
    type: classifyOffsets(audioOffset, videoOffset),
  };
}
export function createState(clips) {
  if (!Array.isArray(clips) || clips.length < 2) throw new Error('at least 2 clips required');
  const seen = new Set();
  const norm = clips.map((c) => {
    if (!c || typeof c.id !== 'string' || !c.id) throw new Error('invalid clip id');
    if (seen.has(c.id)) throw new Error(`duplicate clip id: ${c.id}`);
    seen.add(c.id);
    if (!Number.isFinite(c.duration) || c.duration <= MIN_DURATION) throw new Error(`invalid duration: ${c.id}`);
    const h = c.handles || {};
    const handles = {};
    for (const k of ['audioIn', 'audioOut', 'videoIn', 'videoOut']) {
      const v = h[k] ?? 0;
      if (!Number.isFinite(v) || v < 0) throw new Error(`invalid handle: ${c.id}.${k}`);
      handles[k] = v;
    }
    return { id: c.id, duration: c.duration, handles };
  });
  return { version: 1, clips: norm, cuts: {} };
}
function writeCut(state, j, requested) {
  const prev = { audioOffset: offsetAt(state, j, 'audio'), videoOffset: offsetAt(state, j, 'video') };
  const clamped = {};
  for (const t of TRACKS) {
    const v = requested[`${t}Offset`];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      return { ok: false, error: 'invalid-offset', state };
    }
    const c = clampOffset(state, j, t, v);
    if (c == null) return { ok: false, error: 'no-valid-offset', state };
    clamped[`${t}Offset`] = c;
  }
  const cuts = cloneCuts(state.cuts);
  const k = boundaryKeyAt(state, j);
  if (clamped.audioOffset === 0 && clamped.videoOffset === 0) delete cuts[k];
  else cuts[k] = clamped;
  const next = { version: 1, clips: state.clips, cuts };
  const aId = state.clips[j].id;
  const bId = state.clips[j + 1].id;
  const wasEmpty = prev.audioOffset === 0 && prev.videoOffset === 0;
  return {
    ok: true, state: next, cut: cutInfo(next, j),
    clamped: clamped.audioOffset !== requested.audioOffset || clamped.videoOffset !== requested.videoOffset,
    inverse: wasEmpty ? { op: 'release', aId, bId } : { op: 'apply', aId, bId, ...prev },
  };
}
export function applyCut(state, aId, bId, offsets = {}) {
  const j = boundaryIndex(state, aId, bId);
  if (j == null) return { ok: false, error: 'not-adjacent', state };
  return writeCut(state, j, {
    audioOffset: offsets.audioOffset ?? 0,
    videoOffset: offsets.videoOffset ?? 0,
  });
}
export const releaseCut = (state, aId, bId) =>
  applyCut(state, aId, bId, { audioOffset: 0, videoOffset: 0 });
export function invertCut(state, aId, bId) {
  const j = boundaryIndex(state, aId, bId);
  if (j == null) return { ok: false, error: 'not-adjacent', state };
  return writeCut(state, j, {
    audioOffset: offsetAt(state, j, 'video'),
    videoOffset: offsetAt(state, j, 'audio'),
  });
}
export function nudgeCut(state, aId, bId, { track = 'audio', delta } = {}) {
  const j = boundaryIndex(state, aId, bId);
  if (j == null) return { ok: false, error: 'not-adjacent', state };
  if (!Number.isFinite(delta)) return { ok: false, error: 'invalid-offset', state };
  if (!['audio', 'video', 'both'].includes(track)) {
    return { ok: false, error: 'invalid-track', state };
  }
  const cur = { audioOffset: offsetAt(state, j, 'audio'), videoOffset: offsetAt(state, j, 'video') };
  return writeCut(state, j, {
    audioOffset: cur.audioOffset + (track === 'video' ? 0 : delta),
    videoOffset: cur.videoOffset + (track === 'audio' ? 0 : delta),
  });
}
export function getCut(state, aId, bId) {
  const j = boundaryIndex(state, aId, bId);
  return j == null ? null : cutInfo(state, j);
}
function cutTimes(state, track) {
  const times = [0];
  let t = 0;
  for (let j = 0; j < state.clips.length - 1; j++) {
    t += state.clips[j].duration;
    times.push(t + offsetAt(state, j, track));
  }
  times.push(t + state.clips[state.clips.length - 1].duration);
  return times;
}
export function timeline(state) {
  const a = cutTimes(state, 'audio');
  const v = cutTimes(state, 'video');
  return {
    clips: state.clips.map((c, i) => ({
      id: c.id,
      audio: { start: a[i], end: a[i + 1] },
      video: { start: v[i], end: v[i + 1] },
    })),
    boundaries: state.clips.slice(0, -1).map((_, j) => cutInfo(state, j)),
  };
}
function normalizeCuts(state, rawCuts) {
  if (rawCuts == null || typeof rawCuts !== 'object') throw new Error('invalid cuts');
  const cuts = {};
  for (const [k, v] of Object.entries(rawCuts)) {
    const sep = k.indexOf('>');
    if (sep <= 0 || !v || typeof v !== 'object') throw new Error(`invalid cut: ${k}`);
    const j = boundaryIndex(state, k.slice(0, sep), k.slice(sep + 1));
    if (j == null) throw new Error(`invalid cut pair: ${k}`);
    const audioOffset = v.audioOffset ?? 0;
    const videoOffset = v.videoOffset ?? 0;
    if (!Number.isFinite(audioOffset) || !Number.isFinite(videoOffset)) {
      throw new Error(`invalid offset: ${k}`);
    }
    if (audioOffset !== 0 || videoOffset !== 0) cuts[k] = { audioOffset, videoOffset };
  }
  const next = { version: 1, clips: state.clips, cuts };
  for (let j = 0; j < next.clips.length - 1; j++) {
    for (const t of TRACKS) {
      const v = offsetAt(next, j, t);
      const c = clampOffset(next, j, t, v);
      if (c == null || Math.abs(c - v) > 1e-9) {
        throw new Error(`offset out of range: ${boundaryKeyAt(next, j)}`);
      }
    }
  }
  return next;
}
export function serialize(state) {
  return JSON.stringify({ version: 1, clips: state.clips, cuts: state.cuts });
}
export function deserialize(json) {
  const raw = typeof json === 'string' ? JSON.parse(json) : json;
  if (!raw || raw.version !== 1) throw new Error('unsupported state version');
  return normalizeCuts(createState(raw.clips), raw.cuts || {});
}
export function resetState(state) {
  return {
    ok: true,
    state: { version: 1, clips: state.clips, cuts: {} },
    inverse: { op: 'restore', cuts: cloneCuts(state.cuts) },
  };
}
function restoreCuts(state, cuts) {
  try {
    const next = normalizeCuts(state, cuts);
    return {
      ok: true, state: next,
      inverse: { op: 'restore', cuts: cloneCuts(state.cuts) },
    };
  } catch {
    return { ok: false, error: 'invalid-cuts', state };
  }
}
export function dispatch(state, cmd) {
  if (!cmd || typeof cmd !== 'object') return { ok: false, error: 'invalid-command', state };
  switch (cmd.op) {
    case 'apply': return applyCut(state, cmd.aId, cmd.bId, cmd);
    case 'release':
    case 'clear': return releaseCut(state, cmd.aId, cmd.bId);
    case 'invert': return invertCut(state, cmd.aId, cmd.bId);
    case 'nudge': return nudgeCut(state, cmd.aId, cmd.bId, cmd);
    case 'reset': return resetState(state);
    case 'restore': return restoreCuts(state, cmd.cuts);
    default: return { ok: false, error: 'unknown-op', state };
  }
}
export function applyRecipe(state, commands) {
  let cur = state;
  const results = [];
  for (const cmd of commands || []) {
    const r = dispatch(cur, cmd);
    results.push(r);
    if (!r.ok) return { ok: false, error: r.error, state: cur, results };
    cur = r.state;
  }
  return { ok: true, state: cur, results };
}
