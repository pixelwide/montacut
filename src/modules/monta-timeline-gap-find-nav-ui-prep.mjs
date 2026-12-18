// Pure, DOM-free timeline gap detection & navigation module (MontaCut prep).
export const COMMAND_VERSION = 1;
const EPS = 1e-6;
const OPS = new Set(['findGaps', 'nextGap', 'prevGap', 'describeGap']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, name, { min = -Infinity, exclusiveMin = false } = {}) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${name} must be a finite number`);
  if (exclusiveMin ? v <= min : v < min) throw new RangeError(`${name} must be ${exclusiveMin ? '>' : '>='} ${min}`);
  return v;
};

function normalizeTracks(timeline) {
  const tracks = Array.isArray(timeline) ? timeline : isObj(timeline) ? timeline.tracks : undefined;
  if (!Array.isArray(tracks)) throw new TypeError('timeline must be an array or { tracks: [] }');
  const seen = new Set();
  return tracks.map((track) => {
    if (!isObj(track)) throw new TypeError('track must be an object');
    if (typeof track.id !== 'string' || track.id.trim() === '') throw new TypeError('track.id must be a non-empty string');
    if (seen.has(track.id)) throw new Error(`duplicate track id: ${track.id}`);
    seen.add(track.id);
    if (!Array.isArray(track.clips)) throw new TypeError(`track ${track.id}: clips must be an array`);
    const clips = track.clips.map((clip) => {
      if (!isObj(clip)) throw new TypeError(`track ${track.id}: clip must be an object`);
      const start = num(clip.start, 'clip.start', { min: 0 });
      const end = num(clip.end, 'clip.end', { min: start, exclusiveMin: true });
      return { start, end };
    }).sort((a, b) => a.start - b.start || a.end - b.end);
    return { id: track.id, clips };
  });
}

function normalizeGap(gap) {
  if (!isObj(gap)) throw new TypeError('gap must be an object');
  if (typeof gap.trackId !== 'string' || gap.trackId.trim() === '') throw new TypeError('gap.trackId must be a non-empty string');
  const start = num(gap.start, 'gap.start', { min: 0 });
  const end = num(gap.end, 'gap.end', { min: start, exclusiveMin: true });
  return { trackId: gap.trackId, start, end, duration: end - start };
}

export function findGaps(timeline, options = {}) {
  const tracks = normalizeTracks(timeline);
  const minGapMs = num(options.minGapMs ?? 0, 'minGapMs', { min: 0 });
  const gaps = [];
  for (const track of tracks) {
    let cursor = null;
    for (const clip of track.clips) {
      if (cursor === null) { cursor = clip.end; continue; }
      if (clip.start > cursor + EPS) {
        const duration = clip.start - cursor;
        if (duration >= minGapMs - EPS) gaps.push({ trackId: track.id, start: cursor, end: clip.start, duration });
      }
      if (clip.end > cursor) cursor = clip.end; // merge overlaps/touching clips
    }
  }
  return gaps;
}

export function navigateGaps(gaps, playhead, options = {}) {
  if (!Array.isArray(gaps)) throw new TypeError('gaps must be an array');
  const pos = num(playhead, 'playhead', { min: 0 });
  const direction = options.direction ?? 'next';
  if (direction !== 'next' && direction !== 'prev') throw new RangeError("direction must be 'next' or 'prev'");
  const wrap = options.wrap ?? true;
  if (typeof wrap !== 'boolean') throw new TypeError('wrap must be a boolean');
  const sorted = gaps.map(normalizeGap).sort((a, b) => a.start - b.start);
  if (sorted.length === 0) return null;
  let target = null;
  if (direction === 'next') target = sorted.find((g) => g.start > pos + EPS) ?? (wrap ? sorted[0] : null);
  else target = [...sorted].reverse().find((g) => g.start < pos - EPS) ?? (wrap ? sorted[sorted.length - 1] : null);
  return target ? { gap: target, position: target.start } : null;
}

export const nextGap = (gaps, playhead, options = {}) => navigateGaps(gaps, playhead, { ...options, direction: 'next' });
export const prevGap = (gaps, playhead, options = {}) => navigateGaps(gaps, playhead, { ...options, direction: 'prev' });

export function formatTime(ms) {
  const total = Math.round(num(ms, 'ms', { min: 0 }));
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const rest = `${pad(m)}:${pad(s)}.${pad(total % 1000, 3)}`;
  return h > 0 ? `${h}:${rest}` : rest;
}

export function describeGap(gap) {
  const g = normalizeGap(gap);
  return {
    ...g,
    startLabel: formatTime(g.start),
    endLabel: formatTime(g.end),
    durationLabel: formatTime(g.duration),
  };
}

export function runOperation(command) {
  if (!isObj(command)) throw new TypeError('command must be an object');
  const { op } = command;
  if (!OPS.has(op)) throw new Error(`unknown op: ${String(op)}`);
  if (op === 'findGaps') return { op, gaps: findGaps(command.timeline, { minGapMs: command.minGapMs }) };
  if (op === 'describeGap') return { op, gap: describeGap(command.gap) };
  const gaps = Array.isArray(command.gaps) ? command.gaps : findGaps(command.timeline, { minGapMs: command.minGapMs });
  const result = navigateGaps(gaps, command.playhead, {
    direction: op === 'nextGap' ? 'next' : 'prev',
    wrap: command.wrap,
  });
  return { op, result };
}

export function serializeCommand(command) {
  if (!isObj(command) || !OPS.has(command.op)) throw new Error('invalid command');
  return JSON.stringify({ ...command, v: COMMAND_VERSION });
}

export function deserializeCommand(text) {
  if (typeof text !== 'string') throw new TypeError('serialized command must be a string');
  const parsed = JSON.parse(text);
  if (!isObj(parsed)) throw new TypeError('command must be a JSON object');
  if (parsed.v !== COMMAND_VERSION) throw new Error(`unsupported command version: ${String(parsed.v)}`);
  const { v, ...command } = parsed;
  if (!OPS.has(command.op)) throw new Error(`unknown op: ${String(command.op)}`);
  return command;
}
