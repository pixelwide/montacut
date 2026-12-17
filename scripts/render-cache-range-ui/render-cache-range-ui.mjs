// Render cache range state for timeline UI. Pure, DOM-free, AI/command friendly.
// Ranges are half-open [start, end) in seconds, clamped to [0, totalDuration].

export const CACHE_RANGE_VERSION = 1;
const EPS = 1e-9;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const maxEndOf = (ranges) => {
  if (!Array.isArray(ranges)) return 0;
  return ranges.reduce((m, r) => {
    if (!r || !isNum(r.start) || !isNum(r.end)) return m;
    return Math.max(m, r.start, r.end);
  }, 0);
};

function normalizeOne(range, total) {
  if (!range || typeof range !== 'object') return null;
  if (!isNum(range.start) || !isNum(range.end)) return null;
  const start = clamp(Math.min(range.start, range.end), 0, total);
  const end = clamp(Math.max(range.start, range.end), 0, total);
  if (end - start <= EPS) return null;
  return { start, end };
}

/** Clamp, drop empty/outside ranges, sort, merge overlapping and adjacent ranges. */
export function normalizeRanges(ranges, totalDuration) {
  const total = isNum(totalDuration) ? Math.max(0, totalDuration) : 0;
  if (total <= 0 || !Array.isArray(ranges)) return [];
  const list = ranges
    .map((r) => normalizeOne(r, total))
    .filter(Boolean)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const r of list) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + EPS) last.end = Math.max(last.end, r.end);
    else out.push({ start: r.start, end: r.end });
  }
  return out;
}

export const mergeRanges = normalizeRanges;

export function addRange(ranges, range, totalDuration) {
  const base = Array.isArray(ranges) ? ranges : [];
  return normalizeRanges([...base, range], totalDuration);
}

/** Split one range at `at`; zero-length result is dropped. */
export function splitRange(range, at) {
  if (!range || !isNum(range.start) || !isNum(range.end) || !isNum(at)) return [];
  const start = Math.min(range.start, range.end);
  const end = Math.max(range.start, range.end);
  if (end - start <= EPS) return [];
  if (at <= start + EPS || at >= end - EPS) return [{ start, end }];
  return [
    { start, end: at },
    { start: at, end },
  ];
}

/** Split cached ranges at `at` (kept unmerged so the cut is visible). */
export function splitAt(ranges, at, totalDuration) {
  const out = [];
  for (const r of normalizeRanges(ranges, totalDuration)) out.push(...splitRange(r, at));
  return out;
}

export function cachedDuration(ranges, totalDuration) {
  const total = isNum(totalDuration) ? Math.max(0, totalDuration) : maxEndOf(ranges);
  return normalizeRanges(ranges, total).reduce((sum, r) => sum + (r.end - r.start), 0);
}

export function cacheRatio(ranges, totalDuration) {
  const total = isNum(totalDuration) ? Math.max(0, totalDuration) : maxEndOf(ranges);
  if (!(total > 0)) return 0;
  return cachedDuration(ranges, total) / total;
}

/** Spans invalidated by an edit event, clamped and merged. */
export function invalidationRanges(edit, totalDuration) {
  if (!edit || typeof edit !== 'object') throw new TypeError('edit must be an object');
  const total = isNum(totalDuration) ? Math.max(0, totalDuration) : 0;
  const { type } = edit;
  if (type === 'resolution' || type === 'quality') {
    return total > 0 ? [{ start: 0, end: total }] : [];
  }
  let spans;
  if (type === 'move' || type === 'trim') {
    spans = [edit.from ?? edit.before, edit.to ?? edit.after];
  } else if (type === 'effect') {
    const r = edit.range ?? edit.from ?? edit.before;
    spans = [r, edit.range ?? edit.to ?? edit.after];
  } else {
    throw new TypeError(`unknown edit type: ${String(type)}`);
  }
  return normalizeRanges(spans.filter(Boolean), total);
}

function subtractRanges(cached, cuts, total) {
  const inv = normalizeRanges(cuts, total);
  const out = [];
  for (const r of normalizeRanges(cached, total)) {
    let cursor = r.start;
    for (const cut of inv) {
      if (cut.end <= cursor + EPS) continue;
      if (cut.start >= r.end - EPS) break;
      if (cut.start > cursor + EPS) out.push({ start: cursor, end: Math.min(cut.start, r.end) });
      cursor = Math.max(cursor, cut.end);
      if (cursor >= r.end - EPS) break;
    }
    if (r.end - cursor > EPS) out.push({ start: cursor, end: r.end });
  }
  return out;
}

/**
 * Invalidate affected cache spans for an edit.
 * resolution/quality edits invalidate everything; others only the edit footprint.
 */
export function invalidateForEdit(ranges, edit, totalDuration) {
  const total = isNum(totalDuration) ? Math.max(0, totalDuration) : 0;
  const full = edit?.type === 'resolution' || edit?.type === 'quality';
  const invalidated = invalidationRanges(edit, total);
  const remaining = full ? [] : subtractRanges(ranges, invalidated, total);
  return { fullInvalidation: full, invalidated, remaining };
}

export function serializeCacheState(state) {
  const total = isNum(state?.totalDuration) ? Math.max(0, state.totalDuration) : 0;
  const ranges = normalizeRanges(state?.ranges, total);
  return JSON.stringify({ version: CACHE_RANGE_VERSION, totalDuration: total, ranges });
}

export function deserializeCacheState(input) {
  let parsed;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch (err) {
      throw new Error(`invalid cache state JSON: ${err.message}`);
    }
  } else if (input && typeof input === 'object') {
    parsed = input;
  } else {
    throw new TypeError('cache state must be a JSON string or object');
  }
  if (!parsed || typeof parsed !== 'object') throw new TypeError('cache state must be an object');
  if (parsed.version != null && parsed.version !== CACHE_RANGE_VERSION) {
    throw new Error(`unsupported cache state version: ${parsed.version}`);
  }
  const total = isNum(parsed.totalDuration) ? Math.max(0, parsed.totalDuration) : 0;
  return {
    version: CACHE_RANGE_VERSION,
    totalDuration: total,
    ranges: normalizeRanges(parsed.ranges, total),
  };
}

/** Machine-readable recipe for AI/tool callers. */
export const CACHE_RANGE_RECIPE = Object.freeze({
  version: CACHE_RANGE_VERSION,
  state: { totalDuration: 'number (seconds)', ranges: 'Array<{start,end}> half-open seconds' },
  commands: {
    add: { params: ['range'], effect: 'merge range into cache' },
    split: { params: ['at'], effect: 'split cached range at time (unmerged)' },
    invalidate: { params: ['edit'], effect: 'remove invalidated spans' },
    inspect: { params: [], effect: 'return ranges, cachedDuration, ratio' },
    serialize: { params: [], effect: 'return JSON string' },
  },
  editTypes: {
    move: '{type:"move", from:{start,end}, to:{start,end}}',
    trim: '{type:"trim", before:{start,end}, after:{start,end}}',
    effect: '{type:"effect", range:{start,end}}',
    resolution: '{type:"resolution"}',
    quality: '{type:"quality"}',
  },
});

/** Apply an AI/API command to a cache state. Returns { state, result }. */
export function applyCacheCommand(state, command) {
  if (!command || typeof command !== 'object') throw new TypeError('command must be an object');
  const total = isNum(state?.totalDuration) ? Math.max(0, state.totalDuration) : 0;
  const ranges = normalizeRanges(state?.ranges, total);
  const next = (nextRanges) => ({ totalDuration: total, ranges: nextRanges });
  switch (command.type) {
    case 'add': {
      const merged = addRange(ranges, command.range, total);
      return { state: next(merged), result: { ranges: merged } };
    }
    case 'split': {
      const pieces = splitAt(ranges, command.at, total);
      return { state: next(pieces), result: { ranges: pieces } };
    }
    case 'invalidate': {
      const res = invalidateForEdit(ranges, command.edit, total);
      return { state: next(res.remaining), result: res };
    }
    case 'inspect': {
      return {
        state: next(ranges),
        result: { ranges, cachedDuration: cachedDuration(ranges, total), ratio: cacheRatio(ranges, total) },
      };
    }
    case 'serialize': {
      return { state: next(ranges), result: { json: serializeCacheState(next(ranges)) } };
    }
    default:
      throw new TypeError(`unknown command type: ${String(command.type)}`);
  }
}
