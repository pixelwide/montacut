// DOM-free clip split/merge core for MontaCut.
// Frames are integers; clips are half-open [start, end). sourceOffset is in source frames.
// State: { tracks: [{ id, locked?, clips: [clip] }], markers?: [{ id, kind, frame, clipIds }] }
// clip: { id, start, end, sourceId, sourceOffset, speed?, volume?, effects?, keyframes?,
//         fadeIn?, fadeOut?, linkId?, locked? } — keyframes use clip-local frames ({ at, ... }).

const clone = (v) => JSON.parse(JSON.stringify(v));
const err = (code, message, details) =>
  Object.assign(new Error(message), { code, ...(details ? { details } : {}) });
const EPS = 1e-6;
const isInt = Number.isInteger;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const speedOf = (c) => c.speed ?? 1;
const volumeOf = (c) => c.volume ?? 1;
const effectsOf = (c) => c.effects ?? [];
const keyframesOf = (c) => c.keyframes ?? [];
const fadeInOf = (c) => c.fadeIn ?? 0;
const fadeOutOf = (c) => c.fadeOut ?? 0;
const srcOffsetOf = (c) => c.sourceOffset ?? 0;
const linkOf = (c) => c.linkId ?? null;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function validateState(state) {
  if (!state || !Array.isArray(state.tracks)) throw err('INVALID_STATE', 'state.tracks must be an array');
  if (state.markers !== undefined && !Array.isArray(state.markers))
    throw err('INVALID_STATE', 'state.markers must be an array');
  const tids = new Set();
  const cids = new Set();
  for (const t of state.tracks) {
    if (!t || typeof t.id !== 'string' || tids.has(t.id))
      throw err('INVALID_STATE', 'track id must be unique string');
    tids.add(t.id);
    if (!Array.isArray(t.clips)) throw err('INVALID_STATE', `track ${t.id}: clips must be an array`);
    for (const c of t.clips) {
      const bad = (m) => err('INVALID_CLIP', `clip ${c?.id}: ${m}`);
      if (!c || typeof c.id !== 'string' || cids.has(c.id)) throw bad('id must be unique string');
      cids.add(c.id);
      if (!isInt(c.start) || !isInt(c.end) || c.start < 0 || c.end <= c.start) throw bad('invalid start/end');
      if (typeof c.sourceId !== 'string' || !c.sourceId) throw bad('sourceId required');
      if (!isNum(srcOffsetOf(c)) || srcOffsetOf(c) < 0) throw bad('invalid sourceOffset');
      for (const [k, ok] of [['speed', (v) => isNum(v) && v > 0], ['volume', (v) => isNum(v) && v >= 0],
        ['fadeIn', (v) => isInt(v) && v >= 0], ['fadeOut', (v) => isInt(v) && v >= 0],
        ['effects', Array.isArray], ['keyframes', Array.isArray]])
        if (c[k] !== undefined && !ok(c[k])) throw bad(`invalid ${k}`);
    }
  }
  return state;
}
export function createState(tracks = []) {
  return validateState({ tracks: clone(tracks), markers: [] });
}
export function resetState() {
  return { tracks: [], markers: [] };
}
function locate(state, clipId) {
  for (let ti = 0; ti < state.tracks.length; ti++) {
    const track = state.tracks[ti];
    for (let ci = 0; ci < track.clips.length; ci++) {
      if (track.clips[ci].id === clipId) return { ti, ci, track, clip: track.clips[ci] };
    }
  }
  throw err('CLIP_NOT_FOUND', `clip not found: ${clipId}`);
}
function uniqueId(base, used, suffix = '~split') {
  let id = `${base}${suffix}`;
  let n = 2;
  while (used.has(id)) id = `${base}${suffix}${n++}`;
  used.add(id);
  return id;
}
function checkPolicy(lockedPolicy) {
  if (lockedPolicy !== 'reject' && lockedPolicy !== 'skip')
    throw err('INVALID_OPTION', `lockedPolicy: ${lockedPolicy}`);
}
export function splitClip(state, options = {}) {
  const { clipId, at, minLength = 1, allowShort = false, lockedPolicy = 'reject' } = options;
  validateState(state);
  if (!isInt(at) || at < 0) throw err('INVALID_FRAME', 'at must be a non-negative integer frame');
  if (!isInt(minLength) || minLength < 1)
    throw err('INVALID_MIN_LENGTH', 'minLength must be integer >= 1');
  checkPolicy(lockedPolicy);
  const target = locate(state, clipId);
  if (at <= target.clip.start || at >= target.clip.end)
    throw err('OUTSIDE_CLIP', `frame ${at} not strictly inside clip ${clipId} [${target.clip.start}, ${target.clip.end})`);
  const before = clone(state);
  const skipped = (reason) => ({ state: clone(state), skipped: true, reason, warnings: [], inverse: null });
  const linkId = linkOf(target.clip);
  const targets = [];
  for (const track of state.tracks) {
    for (const clip of track.clips) {
      if (clip.id === clipId || (linkId !== null && linkOf(clip) === linkId)) targets.push({ track, clip });
    }
  }
  const active = [];
  const warnings = [];
  for (const { track, clip } of targets) {
    const isTarget = clip.id === clipId;
    if (track.locked || clip.locked) {
      const reason = track.locked ? 'LOCKED_TRACK' : 'LOCKED_CLIP';
      if (lockedPolicy === 'reject') throw err(reason, `${track.id}/${clip.id} is locked`);
      if (isTarget) return skipped(reason);
      continue;
    }
    if (at <= clip.start || at >= clip.end)
      throw err('LINKED_BOUNDARY', `linked clip ${clip.id} does not span split frame ${at}`);
    const leftLen = at - clip.start;
    const rightLen = clip.end - at;
    if (leftLen < minLength || rightLen < minLength) {
      const side = leftLen < minLength ? 'left' : 'right';
      const length = side === 'left' ? leftLen : rightLen;
      if (!allowShort)
        throw err('PIECE_TOO_SHORT', `clip ${clip.id}: ${side} piece ${length} < minLength ${minLength}`, {
          clipId: clip.id, side, length, minLength,
        });
      warnings.push({ code: 'SHORT_PIECE', clipId: clip.id, side, length, minLength });
    }
    active.push({ track, clip });
  }
  const next = clone(state);
  const used = new Set(state.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  const pairs = [];
  for (const { track, clip } of active) {
    const nt = next.tracks.find((t) => t.id === track.id);
    const idx = nt.clips.findIndex((c) => c.id === clip.id);
    const offset = at - clip.start;
    const rightId = uniqueId(clip.id, used);
    const left = clone(clip);
    const right = clone(clip);
    left.end = at;
    right.id = rightId;
    right.start = at;
    right.sourceOffset = srcOffsetOf(clip) + offset * speedOf(clip);
    left.fadeIn = Math.min(fadeInOf(clip), offset);
    left.fadeOut = 0;
    right.fadeIn = 0;
    right.fadeOut = Math.min(fadeOutOf(clip), clip.end - at);
    left.keyframes = keyframesOf(clip).filter((k) => k.at < offset).map(clone);
    right.keyframes = keyframesOf(clip)
      .filter((k) => k.at >= offset)
      .map((k) => ({ ...clone(k), at: k.at - offset }));
    nt.clips.splice(idx, 1, left, right);
    pairs.push({ trackId: track.id, leftId: clip.id, rightId });
  }
  next.markers = next.markers ?? [];
  const usedMarkers = new Set(next.markers.map((m) => m.id));
  let markerId = `split-${next.markers.length + 1}`;
  let n = 2;
  while (usedMarkers.has(markerId)) markerId = `split-${next.markers.length + 1}-${n++}`;
  const marker = { id: markerId, kind: 'split', frame: at,
    clipIds: pairs.flatMap((p) => [p.leftId, p.rightId]) };
  next.markers.push(marker);
  const newIds = pairs.map((p) => p.rightId);
  return { state: next, at, splitPoint: { frame: at, pairs }, marker, warnings,
    inverse: { op: 'split', clipId, at, newIds, before, after: clone(next) } };
}
export function mergeClips(state, options = {}) {
  const { leftId, rightId, lockedPolicy = 'reject' } = options;
  validateState(state);
  checkPolicy(lockedPolicy);
  if (leftId === rightId) throw err('INVALID_MERGE', 'leftId and rightId must differ');
  const L = locate(state, leftId);
  const R = locate(state, rightId);
  if (L.ti !== R.ti) throw err('TRACK_MISMATCH', 'clips are on different tracks');
  const before = clone(state);
  const skipped = (reason) => ({ state: clone(state), skipped: true, reason, inverse: null });
  if (L.track.locked || R.track.locked) {
    if (lockedPolicy === 'reject') throw err('LOCKED_TRACK', `track ${L.track.id} is locked`);
    return skipped('LOCKED_TRACK');
  }
  if (L.clip.locked || R.clip.locked) {
    if (lockedPolicy === 'reject') throw err('LOCKED_CLIP', 'clip is locked');
    return skipped('LOCKED_CLIP');
  }
  const l = L.clip;
  const r = R.clip;
  if (r.start !== l.end)
    throw err('NOT_ADJACENT', `clips not adjacent: ${leftId}.end=${l.end}, ${rightId}.start=${r.start}`);
  if (l.sourceId !== r.sourceId) throw err('SOURCE_MISMATCH', 'clips use different sources');
  if (Math.abs(speedOf(l) - speedOf(r)) > EPS) throw err('SPEED_DIFFER', 'clip speeds differ');
  if (Math.abs(volumeOf(l) - volumeOf(r)) > EPS) throw err('VOLUME_DIFFER', 'clip volumes differ');
  if (!same(effectsOf(l), effectsOf(r))) throw err('EFFECTS_DIFFER', 'clip effects differ');
  if (linkOf(l) !== linkOf(r)) throw err('LINK_MISMATCH', 'clip linkIds differ');
  const expected = srcOffsetOf(l) + (l.end - l.start) * speedOf(l);
  if (Math.abs(srcOffsetOf(r) - expected) > EPS)
    throw err('SOURCE_GAP', `source offsets not contiguous (expected ${expected}, got ${srcOffsetOf(r)})`);
  const next = clone(state);
  const nt = next.tracks.find((t) => t.id === L.track.id);
  const nl = nt.clips.find((c) => c.id === leftId);
  const nr = nt.clips.find((c) => c.id === rightId);
  const leftLen = nl.end - nl.start;
  const total = leftLen + (nr.end - nr.start);
  const boundary = nl.end;
  nl.end = nr.end;
  nl.fadeIn = Math.min(fadeInOf(nl), total);
  nl.fadeOut = Math.min(fadeOutOf(nr), total);
  nl.keyframes = [...keyframesOf(nl), ...keyframesOf(nr).map((k) => ({ ...clone(k), at: k.at + leftLen }))]
    .map(clone)
    .sort((a, b) => a.at - b.at);
  nt.clips.splice(nt.clips.indexOf(nr), 1);
  if (Array.isArray(next.markers)) {
    next.markers = next.markers.filter(
      (m) => !(m?.kind === 'split' && m.frame === boundary && m.clipIds?.includes(leftId) && m.clipIds?.includes(rightId)),
    );
  }
  const merged = { id: nl.id, trackId: nt.id, start: nl.start, end: nl.end,
    length: total, sourceOffset: srcOffsetOf(nl), removedId: rightId };
  return { state: next, merged, inverse: { op: 'merge', leftId, rightId, before, after: clone(next) } };
}
export function serializeState(state) {
  return JSON.stringify(validateState(state));
}
export function deserializeState(text) {
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw err('INVALID_STATE', 'invalid JSON'); }
  return validateState(parsed);
}
export function undo(result) {
  if (!result?.inverse?.before) throw err('NO_INVERSE', 'result has no inverse state');
  return clone(result.inverse.before);
}
export function redo(result) {
  if (!result?.inverse?.after) throw err('NO_INVERSE', 'result has no inverse state');
  return clone(result.inverse.after);
}
export function runRecipe(state, recipe) {
  const steps = Array.isArray(recipe) ? recipe : recipe?.steps;
  if (!Array.isArray(steps) || steps.length === 0) throw err('INVALID_RECIPE', 'recipe needs steps');
  const before = clone(validateState(state));
  let cur = clone(before);
  const results = [];
  for (const step of steps) {
    if (!step || typeof step !== 'object') throw err('INVALID_RECIPE', 'step must be an object');
    if (step.op === 'split') {
      const r = splitClip(cur, { clipId: step.clipId, at: step.at, minLength: step.minLength,
        allowShort: step.allowShort, lockedPolicy: step.lockedPolicy });
      results.push(r); cur = r.state;
    } else if (step.op === 'merge') {
      const r = mergeClips(cur, { leftId: step.leftId, rightId: step.rightId, lockedPolicy: step.lockedPolicy });
      results.push(r); cur = r.state;
    } else throw err('UNKNOWN_OP', `unknown op: ${step.op}`);
  }
  return { state: cur, results, inverse: { op: 'recipe', before, after: clone(cur) } };
}
