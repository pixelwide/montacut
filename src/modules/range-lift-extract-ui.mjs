// DOM-free timeline range ops: lift, extract (ripple delete), keep-only.
// State: { tracks: [{ id, locked?, clips: [{ id, start, end, linkId? }] }] }
// Range is half-open [start, end) in integer frames.

const err = (code, message) => Object.assign(new Error(message), { code });
export const clone = (value) => JSON.parse(JSON.stringify(value));

export function validateState(state) {
  if (!state || !Array.isArray(state.tracks)) throw err('INVALID_STATE', 'state.tracks must be an array');
  const trackIds = new Set();
  const clipIds = new Set();
  for (const t of state.tracks) {
    if (!t || typeof t.id !== 'string' || trackIds.has(t.id)) throw err('INVALID_STATE', 'track id must be unique string');
    trackIds.add(t.id);
    if (!Array.isArray(t.clips)) throw err('INVALID_STATE', `track ${t.id}: clips must be an array`);
    for (const c of t.clips) {
      if (!c || typeof c.id !== 'string' || clipIds.has(c.id)) throw err('INVALID_CLIP', 'clip id must be unique string');
      clipIds.add(c.id);
      if (!Number.isInteger(c.start) || !Number.isInteger(c.end) || c.start < 0 || c.end <= c.start)
        throw err('INVALID_CLIP', `clip ${c.id}: invalid start/end`);
    }
  }
  return state;
}

export function totalLength(state) {
  let max = 0;
  for (const t of state.tracks) for (const c of t.clips) if (c.end > max) max = c.end;
  return max;
}

export function normalizeRange(inFrame, outFrame, { minLength = 1 } = {}) {
  if (!Number.isInteger(inFrame) || !Number.isInteger(outFrame) || inFrame < 0 || outFrame < 0)
    throw err('INVALID_FRAME', 'in/out must be non-negative integers');
  if (!Number.isInteger(minLength) || minLength < 1) throw err('INVALID_RANGE', 'minLength must be integer >= 1');
  const start = Math.min(inFrame, outFrame);
  const end = Math.max(inFrame, outFrame);
  if (end - start < minLength) throw err('EMPTY_RANGE', `range shorter than ${minLength}`);
  return { start, end };
}

export function snapRange(range, state, { tolerance = Infinity } = {}) {
  const { start, end } = normalizeRange(range?.start, range?.end);
  const bounds = [];
  for (const t of validateState(state).tracks) for (const c of t.clips) bounds.push(c.start, c.end);
  if (!bounds.length) return { start, end };
  const pick = (v, preferLow) => {
    let best = v;
    let bestD = Infinity;
    for (const b of bounds) {
      const d = Math.abs(b - v);
      if (d < bestD || (d === bestD && (preferLow ? b < best : b > best))) { bestD = d; best = b; }
    }
    return bestD <= tolerance ? best : v;
  };
  const ns = pick(start, true);
  const ne = pick(end, false);
  return ne > ns ? { start: ns, end: ne } : { start, end };
}

export function createRange(inFrame, outFrame, { minLength = 1, snap = null, tolerance = Infinity } = {}) {
  const base = normalizeRange(inFrame, outFrame, { minLength });
  if (!snap) return base;
  const snapped = snapRange(base, snap, { tolerance });
  return snapped.end - snapped.start >= minLength ? snapped : base;
}

function uniqueId(base, used) {
  let id = `${base}~split`;
  let n = 2;
  while (used.has(id)) id = `${base}~split${n++}`;
  used.add(id);
  return id;
}

function transform(state, range, { lockedPolicy = 'reject', linkedPolicy = 'reject' } = {}, mode) {
  validateState(state);
  if (!state.tracks.length) throw err('NO_TRACKS', 'state has no tracks');
  const { start: s, end: e } = normalizeRange(range?.start, range?.end);
  const len = e - s;
  const hits = (c) => c.start < e && c.end > s;
  const skippedTracks = new Set();
  const skippedLinks = new Set();
  for (const t of state.tracks) {
    if (t.locked && t.clips.some(hits)) {
      if (lockedPolicy === 'reject') throw err('LOCKED_TRACK', `locked track: ${t.id}`);
      if (lockedPolicy !== 'skip') throw err('INVALID_OPTION', `lockedPolicy: ${lockedPolicy}`);
      skippedTracks.add(t.id);
    }
  }
  for (const t of state.tracks) for (const c of t.clips) {
    if (c.linkId && hits(c)) {
      if (linkedPolicy === 'reject') throw err('LINKED_CLIP', `linked clip: ${c.id}`);
      if (linkedPolicy !== 'skip') throw err('INVALID_OPTION', `linkedPolicy: ${linkedPolicy}`);
      skippedLinks.add(c.linkId);
    }
  }
  const beforeLength = totalLength(state);
  const used = new Set(state.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  const affected = [];
  const next = clone(state);
  for (const t of next.tracks) {
    if (skippedTracks.has(t.id)) continue;
    const out = [];
    for (const c of t.clips) {
      if (c.linkId && skippedLinks.has(c.linkId)) { out.push(c); continue; }
      const from = { start: c.start, end: c.end };
      const hit = hits(c);
      const rec = (action, to) => affected.push({ clipId: c.id, trackId: t.id, action, from, to });
      if (mode === 'lift') {
        if (!hit) { out.push(c); continue; }
        if (c.start >= s && c.end <= e) rec('removed', null);
        else if (c.start < s && c.end <= e) { c.end = s; out.push(c); rec('trimmed', { start: c.start, end: c.end }); }
        else if (c.start >= s) { c.start = e; out.push(c); rec('trimmed', { start: c.start, end: c.end }); }
        else {
          const rightId = uniqueId(c.id, used);
          const left = { ...c, end: s };
          const right = { ...c, id: rightId, start: e };
          out.push(left, right);
          affected.push({ clipId: c.id, trackId: t.id, action: 'split', from, to: [{ start: left.start, end: left.end }, { start: right.start, end: right.end }], newIds: [rightId] });
        }
      } else if (mode === 'extract') {
        if (!hit) {
          if (c.start >= e) { c.start -= len; c.end -= len; out.push(c); rec('shifted', { start: c.start, end: c.end }); }
          else out.push(c);
          continue;
        }
        if (c.start >= s && c.end <= e) rec('removed', null);
        else if (c.start < s && c.end <= e) { c.end = s; out.push(c); rec('trimmed', { start: c.start, end: c.end }); }
        else if (c.start >= s) { c.start = s; c.end -= len; out.push(c); rec('trimmed', { start: c.start, end: c.end }); }
        else {
          const rightId = uniqueId(c.id, used);
          const left = { ...c, end: s };
          const right = { ...c, id: rightId, start: s, end: c.end - len };
          out.push(left, right);
          affected.push({ clipId: c.id, trackId: t.id, action: 'split', from, to: [{ start: left.start, end: left.end }, { start: right.start, end: right.end }], newIds: [rightId] });
        }
      } else {
        if (c.end <= s || c.start >= e) { rec('removed', null); continue; }
        const clipped = c.start < s || c.end > e;
        const ns = Math.max(c.start, s) - s;
        const ne = Math.min(c.end, e) - s;
        if (ns === c.start && ne === c.end) { out.push(c); continue; }
        c.start = ns;
        c.end = ne;
        out.push(c);
        rec(clipped ? 'trimmed' : 'shifted', { start: c.start, end: c.end });
      }
    }
    t.clips = out;
  }
  const result = {
    state: next,
    range: { start: s, end: e },
    beforeLength,
    afterLength: totalLength(next),
    affected,
    inverse: { op: mode, range: { start: s, end: e }, before: clone(state), after: clone(next) },
  };
  if (mode === 'lift') result.gap = { start: s, end: e };
  return result;
}

export function liftRange(state, range, options) {
  return transform(state, range, options, 'lift');
}

export function extractRange(state, range, options) {
  return transform(state, range, options, 'extract');
}

export function keepOnlyRange(state, range, options) {
  return transform(state, range, options, 'keepOnly');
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

export function runRecipe(state, recipe) {
  const steps = Array.isArray(recipe) ? recipe : recipe?.steps;
  if (!Array.isArray(steps) || steps.length === 0) throw err('INVALID_RECIPE', 'recipe needs steps');
  const before = clone(validateState(state));
  let cur = clone(before);
  const results = [];
  const ops = { lift: liftRange, extract: extractRange, ripple: extractRange, keepOnly: keepOnlyRange };
  for (const step of steps) {
    if (!step || typeof step !== 'object') throw err('INVALID_RECIPE', 'step must be an object');
    const fn = ops[step.op];
    if (!fn) throw err('UNKNOWN_OP', `unknown op: ${step.op}`);
    const range = createRange(step.in ?? step.range?.start, step.out ?? step.range?.end, {
      minLength: step.minLength ?? 1,
      snap: step.snap ? cur : null,
      tolerance: step.tolerance ?? Infinity,
    });
    const r = fn(cur, range, { lockedPolicy: step.lockedPolicy, linkedPolicy: step.linkedPolicy });
    results.push(r);
    cur = r.state;
  }
  return {
    state: cur,
    results,
    beforeLength: results[0].beforeLength,
    afterLength: results[results.length - 1].afterLength,
    affected: results.flatMap((r) => r.affected),
    inverse: { before },
  };
}
