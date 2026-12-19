// Pure export-range state module (no DOM). Times are seconds.
export const MODES = Object.freeze({ FULL: 'full', SELECTION: 'selection', CUSTOM: 'custom' });
export const MIN_RANGE_DURATION = 0.1;
const EPS = 1e-9;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

function assertFinite(v, label) {
  if (!isNum(v)) throw new RangeError(`${label}: finite number required`);
  return v;
}
function assertNonNeg(v, label) {
  assertFinite(v, label);
  if (v < 0) throw new RangeError(`${label}: must be >= 0`);
  return v;
}
function assertTimeline(t) {
  assertFinite(t, 'timelineDuration');
  if (t <= 0) throw new RangeError('timelineDuration must be > 0');
  return t;
}
function assertMode(mode) {
  if (!Object.values(MODES).includes(mode)) throw new RangeError(`unknown mode: ${mode}`);
  return mode;
}

function clampRange(start, end, timeline) {
  assertNonNeg(start, 'start');
  assertNonNeg(end, 'end');
  const a = clamp(Math.min(start, end), 0, timeline);
  const b = clamp(Math.max(start, end), 0, timeline);
  if (b - a <= EPS) return null;
  return { start: a, end: b };
}

function clampPoints(a, b, timeline) {
  assertNonNeg(a, 'inPoint');
  assertNonNeg(b, 'outPoint');
  const min = Math.min(MIN_RANGE_DURATION, timeline);
  let start = clamp(Math.min(a, b), 0, timeline);
  let end = clamp(Math.max(a, b), 0, timeline);
  if (end - start < min) {
    end = Math.min(timeline, start + min);
    start = Math.max(0, end - min);
  }
  return { in: start, out: end };
}

function mergeRecords(records) {
  const sorted = [...records].sort((x, y) => x.start - y.start || x.end - y.end);
  const out = [];
  for (const r of sorted) {
    const prev = out[out.length - 1];
    if (prev && r.start <= prev.end + EPS) {
      prev.end = Math.max(prev.end, r.end);
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

export function formatTime(seconds) {
  assertNonNeg(seconds, 'seconds');
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function autoRangeName(index, start, end) {
  return `구간 ${index} (${formatTime(start)}–${formatTime(end)})`;
}

export function createState(opts = {}) {
  const timelineDuration = assertTimeline(opts.timelineDuration ?? 60);
  const mode = assertMode(opts.mode ?? MODES.CUSTOM);
  const points = clampPoints(opts.inPoint ?? 0, opts.outPoint ?? timelineDuration, timelineDuration);
  return { version: 1, timelineDuration, mode, points, selectionRange: null, ranges: [], nextId: 1 };
}

export function setTimelineDuration(state, duration) {
  const t = assertTimeline(duration);
  const points = clampPoints(state.points.in, state.points.out, t);
  const selectionRange = state.selectionRange
    ? clampRange(state.selectionRange.start, state.selectionRange.end, t)
    : null;
  const ranges = mergeRecords(
    state.ranges
      .map((r) => {
        const cr = clampRange(r.start, r.end, t);
        return cr ? { ...r, ...cr } : null;
      })
      .filter(Boolean),
  );
  return { ...state, timelineDuration: t, points, selectionRange, ranges };
}

export function setMode(state, mode) {
  return { ...state, mode: assertMode(mode) };
}

export function setPoints(state, inPoint, outPoint) {
  const points = clampPoints(inPoint, outPoint, state.timelineDuration);
  return { ...state, mode: MODES.CUSTOM, points };
}
export function setInPoint(state, time) {
  return setPoints(state, time, state.points.out);
}
export function setOutPoint(state, time) {
  return setPoints(state, state.points.in, time);
}
export const setInFromPlayhead = setInPoint;
export const setOutFromPlayhead = setOutPoint;
export const setInFromMarker = setInPoint;
export const setOutFromMarker = setOutPoint;

export function setRangeFromClip(state, clip) {
  if (!clip || typeof clip !== 'object') throw new RangeError('clip: { start, end } required');
  const range = clampRange(clip.start, clip.end, state.timelineDuration);
  return { ...state, mode: MODES.SELECTION, selectionRange: range };
}

export function getEffectiveRange(state, mode = state.mode) {
  assertMode(mode);
  if (mode === MODES.FULL) {
    const d = state.timelineDuration;
    return { start: 0, end: d, duration: d, mode };
  }
  if (mode === MODES.SELECTION && state.selectionRange) {
    const { start, end } = state.selectionRange;
    return { start, end, duration: end - start, mode };
  }
  const { in: start, out: end } = state.points;
  return { start, end, duration: end - start, mode };
}

export function addRange(state, input) {
  if (!input || typeof input !== 'object') throw new RangeError('range: { start, end } required');
  const normalized = clampRange(input.start, input.end, state.timelineDuration);
  if (!normalized) return state;
  const id = `r${state.nextId}`;
  const givenName = typeof input.name === 'string' ? input.name.trim() : '';
  const name = givenName || autoRangeName(state.ranges.length + 1, normalized.start, normalized.end);
  const ranges = mergeRecords([...state.ranges, { id, name, ...normalized }]);
  return { ...state, ranges, nextId: state.nextId + 1 };
}

export function addCurrentRange(state) {
  const eff = getEffectiveRange(state);
  return addRange(state, { start: eff.start, end: eff.end });
}

export function removeRange(state, id) {
  const ranges = state.ranges.filter((r) => r.id !== id);
  return ranges.length === state.ranges.length ? state : { ...state, ranges };
}

export function moveRange(state, id, toIndex) {
  if (!Number.isInteger(toIndex)) throw new RangeError('toIndex must be an integer');
  const from = state.ranges.findIndex((r) => r.id === id);
  if (from < 0) return state;
  const ranges = [...state.ranges];
  const [item] = ranges.splice(from, 1);
  ranges.splice(clamp(toIndex, 0, ranges.length), 0, item);
  return { ...state, ranges };
}

export function mergeOverlaps(state) {
  return { ...state, ranges: mergeRecords(state.ranges) };
}

export function getRangeDuration(range) {
  return assertNonNeg(range.end, 'end') - assertNonNeg(range.start, 'start');
}

export function getTotalDuration(state) {
  return state.ranges.reduce((sum, r) => sum + (r.end - r.start), 0);
}

export function serialize(state) {
  return JSON.stringify({
    version: 1,
    timelineDuration: state.timelineDuration,
    mode: state.mode,
    points: state.points,
    selectionRange: state.selectionRange,
    ranges: state.ranges,
    nextId: state.nextId,
  });
}

export function deserialize(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      throw new RangeError('invalid JSON');
    }
  } else if (!input || typeof input !== 'object') {
    throw new RangeError('serialized state must be JSON string or object');
  }
  if (!data || typeof data !== 'object') throw new RangeError('invalid state payload');
  const timelineDuration = assertTimeline(data.timelineDuration);
  const mode = assertMode(data.mode ?? MODES.CUSTOM);
  const p = data.points ?? {};
  const points = clampPoints(p.in ?? 0, p.out ?? timelineDuration, timelineDuration);
  const selectionRange = data.selectionRange
    ? clampRange(data.selectionRange.start, data.selectionRange.end, timelineDuration)
    : null;
  const rawRanges = Array.isArray(data.ranges) ? data.ranges : [];
  const ranges = mergeRecords(
    rawRanges
      .map((r, i) => {
        if (!r || typeof r !== 'object') return null;
        const cr = clampRange(r.start, r.end, timelineDuration);
        if (!cr) return null;
        const id = typeof r.id === 'string' && r.id ? r.id : `r${i + 1}`;
        const name = typeof r.name === 'string' && r.name.trim() ? r.name : autoRangeName(i + 1, cr.start, cr.end);
        return { id, name, ...cr };
      })
      .filter(Boolean),
  );
  const maxId = ranges.reduce((m, r) => Math.max(m, Number(/^r(\d+)$/.exec(r.id)?.[1] ?? 0)), 0);
  const nextId = Math.max(Number.isInteger(data.nextId) && data.nextId > 0 ? data.nextId : 1, maxId + 1);
  return { version: 1, timelineDuration, mode, points, selectionRange, ranges, nextId };
}
