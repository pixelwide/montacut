// DOM-free silence trim candidate planner (half-open intervals [start, end)).
// Units are caller-defined (seconds or frames); numbers must be finite, >= 0.
const err = (code, message) => Object.assign(new Error(message), { code });
export const clone = (value) => JSON.parse(JSON.stringify(value));
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const optNum = (v, name, { min = 0, gt = false } = {}) => {
  if (!num(v) || (gt ? v <= min : v < min)) throw err('INVALID_OPTION', `${name} must be finite ${gt ? '>' : '>='} ${min}`);
  return v;
};

function resolveOptions(options = {}) {
  const o = { minDuration: 0, padding: 0, mergeGap: 0, maxLevel: Infinity, ...options };
  optNum(o.minDuration, 'minDuration');
  optNum(o.mergeGap, 'mergeGap');
  if (typeof o.maxLevel !== 'number' || Number.isNaN(o.maxLevel)) throw err('INVALID_OPTION', 'maxLevel must be a number');
  let padStart = 0;
  let padEnd = 0;
  if (num(o.padding)) { padStart = padEnd = optNum(o.padding, 'padding'); }
  else if (o.padding && typeof o.padding === 'object') {
    padStart = optNum(o.padding.start ?? 0, 'padding.start');
    padEnd = optNum(o.padding.end ?? 0, 'padding.end');
  } else throw err('INVALID_OPTION', 'padding must be number or {start,end}');
  return { minDuration: o.minDuration, padding: { start: padStart, end: padEnd }, mergeGap: o.mergeGap, maxLevel: o.maxLevel };
}

function validateClip(clipStart, clipEnd) {
  optNum(clipStart, 'clipStart');
  if (!num(clipEnd) || clipEnd < clipStart) throw err('INVALID_CLIP', 'clipEnd must be finite >= clipStart');
}

function normalizeSilences(silences, maxLevel) {
  if (!Array.isArray(silences)) throw err('INVALID_INPUT', 'silences must be an array');
  const items = silences.map((s, i) => {
    if (!s || !num(s.start) || !num(s.end)) throw err('INVALID_SILENCE', `silence ${i}: start/end must be finite`);
    if (s.start < 0 || s.end <= s.start) throw err('INVALID_SILENCE', `silence ${i}: invalid start/end`);
    const level = s.level === undefined ? 0 : s.level;
    if (!num(level)) throw err('INVALID_SILENCE', `silence ${i}: level must be finite`);
    return { start: s.start, end: s.end, level };
  }).filter((s) => s.level <= maxLevel);
  items.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const s of items) {
    const last = merged[merged.length - 1];
    if (last && s.start <= last.end) {
      last.end = Math.max(last.end, s.end);
      last.level = Math.max(last.level, s.level);
    } else merged.push({ ...s });
  }
  return merged;
}

export function detectCandidates(silences, options = {}) {
  const o = resolveOptions(options);
  const clipStart = options.clipStart ?? 0;
  const raw = normalizeSilences(silences, o.maxLevel);
  const inferredEnd = raw.reduce((m, s) => Math.max(m, s.end), clipStart);
  const clipEnd = options.clipEnd === undefined ? inferredEnd : options.clipEnd;
  validateClip(clipStart, clipEnd);

  const padded = [];
  for (const s of raw) {
    const start = Math.max(clipStart, s.start + o.padding.start);
    const end = Math.min(clipEnd, s.end - o.padding.end);
    if (end <= start) continue;
    if (end - start < o.minDuration) continue;
    padded.push({ start, end, level: s.level });
  }
  const merged = [];
  for (const c of padded) {
    const last = merged[merged.length - 1];
    if (last && c.start - last.end <= o.mergeGap) {
      last.end = Math.max(last.end, c.end);
      last.level = Math.max(last.level, c.level);
    } else merged.push({ ...c });
  }
  return merged.map((c, i) => ({ id: `s${i + 1}`, start: c.start, end: c.end, level: c.level, selected: false }));
}

export function createState(silences, options = {}) {
  const o = resolveOptions(options);
  const clipStart = options.clipStart ?? 0;
  const raw = normalizeSilences(silences, o.maxLevel);
  const clipEnd = options.clipEnd === undefined ? raw.reduce((m, s) => Math.max(m, s.end), clipStart) : options.clipEnd;
  validateClip(clipStart, clipEnd);
  const candidates = detectCandidates(silences, { ...options, clipStart, clipEnd });
  return { clip: { start: clipStart, end: clipEnd }, options: o, candidates };
}

function assertState(state) {
  if (!state || !state.clip || !Array.isArray(state.candidates)) throw err('INVALID_STATE', 'invalid state shape');
  validateClip(state.clip.start, state.clip.end);
  const ids = new Set();
  for (const c of state.candidates) {
    if (!c || typeof c.id !== 'string' || ids.has(c.id)) throw err('INVALID_STATE', 'candidate id must be unique string');
    ids.add(c.id);
    if (!num(c.start) || !num(c.end) || c.start < 0 || c.end <= c.start) throw err('INVALID_STATE', `candidate ${c.id}: invalid start/end`);
    if (!num(c.level) || typeof c.selected !== 'boolean') throw err('INVALID_STATE', `candidate ${c.id}: invalid level/selected`);
  }
  return state;
}

function mapSelected(state, fn) {
  assertState(state);
  const next = clone(state);
  next.candidates = next.candidates.map((c) => ({ ...c, selected: fn(c) }));
  return next;
}

export function setSelected(state, ids, selected = true) {
  assertState(state);
  if (!Array.isArray(ids)) throw err('INVALID_INPUT', 'ids must be an array');
  const known = new Set(state.candidates.map((c) => c.id));
  for (const id of ids) if (!known.has(id)) throw err('UNKNOWN_CANDIDATE', `unknown candidate: ${id}`);
  const want = new Set(ids);
  return mapSelected(state, (c) => (want.has(c.id) ? Boolean(selected) : c.selected));
}
export const toggleCandidate = (state, id, selected) =>
  setSelected(state, [id], selected === undefined ? !state.candidates.find((c) => c.id === id)?.selected : selected);
export const selectAll = (state) => mapSelected(state, () => true);
export const clearSelection = (state) => mapSelected(state, () => false);
export const selectRange = (state, start, end) => {
  optNum(start, 'start'); optNum(end, 'end');
  const lo = Math.min(start, end), hi = Math.max(start, end);
  return mapSelected(state, (c) => (c.start < hi && c.end > lo ? true : c.selected));
};

export function applyTrim(state, bounds = {}) {
  assertState(state);
  const clipStart = bounds.clipStart ?? state.clip.start;
  const clipEnd = bounds.clipEnd ?? state.clip.end;
  validateClip(clipStart, clipEnd);
  const picked = state.candidates.filter((c) => c.selected)
    .map((c) => ({ start: Math.max(clipStart, c.start), end: Math.min(clipEnd, c.end) }))
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const removed = [];
  for (const r of picked) {
    const last = removed[removed.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else removed.push({ ...r });
  }
  const kept = [];
  let cursor = clipStart;
  let out = 0;
  const addKept = (start, end) => {
    if (end <= start) return;
    kept.push({ start, end, outStart: out, outEnd: out + (end - start) });
    out += end - start;
  };
  for (const r of removed) {
    addKept(cursor, r.start);
    cursor = Math.max(cursor, r.end);
  }
  addKept(cursor, clipEnd);
  const beforeDuration = clipEnd - clipStart;
  const afterDuration = out;
  const saved = removed.reduce((s, r) => s + (r.end - r.start), 0);
  return {
    kept, removed, saved, beforeDuration, afterDuration,
    inverse: { state: clone(state), kept: clone(kept), removed: clone(removed), saved },
  };
}

export function undoTrim(result) {
  if (!result || !result.inverse || !result.inverse.state) throw err('NO_INVERSE', 'missing inverse state');
  return clone(result.inverse.state);
}

export function serializeState(state) {
  return JSON.stringify(assertState(state));
}
export function deserializeState(json) {
  let parsed;
  try { parsed = JSON.parse(json); } catch { throw err('INVALID_STATE', 'invalid JSON'); }
  return assertState(parsed);
}

export function runRecipe(state, steps) {
  if (!Array.isArray(steps)) throw err('INVALID_RECIPE', 'steps must be an array');
  let current = clone(assertState(state));
  const applied = [];
  for (const step of steps) {
    if (!step || typeof step.op !== 'string') throw err('INVALID_RECIPE', 'step.op required');
    switch (step.op) {
      case 'select': current = setSelected(current, step.ids ?? [], true); break;
      case 'deselect': current = setSelected(current, step.ids ?? [], false); break;
      case 'selectAll': current = selectAll(current); break;
      case 'clear': current = clearSelection(current); break;
      case 'selectRange': current = selectRange(current, step.start, step.end); break;
      case 'apply': {
        const r = applyTrim(current, { clipStart: step.clipStart, clipEnd: step.clipEnd });
        applied.push(r);
        break;
      }
      default: throw err('UNKNOWN_OP', `unknown op: ${step.op}`);
    }
  }
  return { state: current, applied };
}
