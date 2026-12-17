// Pure timeline minimap math/state helpers. No DOM, no timers, no side effects.

function assertFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return value;
}

export function assertNonNegative(value, name = 'value') {
  assertFiniteNumber(value, name);
  if (value < 0) throw new RangeError(`${name} must be >= 0`);
  return value;
}

export function assertPositive(value, name = 'value') {
  assertFiniteNumber(value, name);
  if (value <= 0) throw new RangeError(`${name} must be > 0`);
  return value;
}

function validateMap(map) {
  if (!map || typeof map !== 'object') throw new TypeError('map is required');
  assertNonNegative(map.duration, 'duration');
  assertPositive(map.width, 'width');
  const minViewportMs = map.minViewportMs ?? 0;
  assertNonNegative(minViewportMs, 'minViewportMs');
  return { duration: map.duration, width: map.width, minViewportMs };
}

export function createMinimapMap({ duration, width, minViewportMs = 0 } = {}) {
  const map = validateMap({ duration, width, minViewportMs });
  return Object.freeze(map);
}

export function timeToX(time, map) {
  const m = validateMap(map);
  assertNonNegative(time, 'time');
  if (m.duration === 0) return 0;
  return (Math.min(time, m.duration) / m.duration) * m.width;
}

export function xToTime(x, map) {
  const m = validateMap(map);
  assertNonNegative(x, 'x');
  if (m.duration === 0) return 0;
  return (Math.min(x, m.width) / m.width) * m.duration;
}

export function clampViewport(viewport, map) {
  const m = validateMap(map);
  if (!viewport || typeof viewport !== 'object') throw new TypeError('viewport is required');
  assertNonNegative(viewport.start, 'viewport.start');
  assertNonNegative(viewport.end, 'viewport.end');
  if (viewport.end < viewport.start) throw new RangeError('viewport.end must be >= viewport.start');
  if (m.duration === 0) return { start: 0, end: 0 };
  const minSpan = Math.min(m.minViewportMs, m.duration);
  const span = Math.min(m.duration, Math.max(viewport.end - viewport.start, minSpan));
  const start = Math.min(Math.max(viewport.start, 0), m.duration - span);
  return { start, end: start + span };
}

export function viewportToBox(viewport, map) {
  const m = validateMap(map);
  const v = clampViewport(viewport, m);
  const x = timeToX(v.start, m);
  return { x, width: timeToX(v.end, m) - x };
}

export function boxToViewport(box, map) {
  const m = validateMap(map);
  if (!box || typeof box !== 'object') throw new TypeError('box is required');
  assertNonNegative(box.x, 'box.x');
  assertNonNegative(box.width, 'box.width');
  if (m.duration === 0) return { start: 0, end: 0 };
  const toTime = (px) => (Math.min(px, m.width) / m.width) * m.duration;
  const start = toTime(box.x);
  return clampViewport({ start, end: toTime(box.x + box.width) }, m);
}

export function dragViewport(viewport, deltaX, map) {
  const m = validateMap(map);
  assertFiniteNumber(deltaX, 'deltaX');
  const v = clampViewport(viewport, m);
  if (m.duration === 0) return v;
  const span = v.end - v.start;
  const deltaMs = (deltaX / m.width) * m.duration;
  const start = Math.min(Math.max(v.start + deltaMs, 0), m.duration - span);
  return { start, end: start + span };
}

export function centerViewportAt(time, span, map) {
  const m = validateMap(map);
  assertNonNegative(time, 'time');
  assertNonNegative(span, 'span');
  if (m.duration === 0) return { start: 0, end: 0 };
  const minSpan = Math.min(m.minViewportMs, m.duration);
  const effectiveSpan = Math.min(m.duration, Math.max(span, minSpan));
  const t = Math.min(time, m.duration);
  const start = Math.min(Math.max(t - effectiveSpan / 2, 0), m.duration - effectiveSpan);
  return { start, end: start + effectiveSpan };
}

export function clickToViewport(x, span, map) {
  return centerViewportAt(xToTime(x, map), span, map);
}

export function shouldFollowPlayhead(viewport, playhead, map) {
  const m = validateMap(map);
  assertNonNegative(playhead, 'playhead');
  const v = clampViewport(viewport, m);
  const t = Math.min(playhead, m.duration);
  return t < v.start || t > v.end;
}

export function followPlayhead(viewport, playhead, map) {
  const m = validateMap(map);
  assertNonNegative(playhead, 'playhead');
  const v = clampViewport(viewport, m);
  if (m.duration === 0) return v;
  const t = Math.min(playhead, m.duration);
  if (t >= v.start && t <= v.end) return v;
  const span = v.end - v.start;
  const start = Math.min(Math.max(t < v.start ? t : t - span, 0), m.duration - span);
  return { start, end: start + span };
}

export function summarizeClips(clips, map) {
  const m = validateMap(map);
  if (!Array.isArray(clips)) throw new TypeError('clips must be an array');
  const byTrack = new Map();
  for (const clip of clips) {
    if (!clip || typeof clip !== 'object') throw new TypeError('clip must be an object');
    const { track } = clip;
    if (typeof track !== 'string' && typeof track !== 'number') {
      throw new TypeError('clip.track must be a string or number');
    }
    assertNonNegative(clip.start, 'clip.start');
    assertNonNegative(clip.end, 'clip.end');
    if (clip.end < clip.start) throw new RangeError('clip.end must be >= clip.start');
    const entry = { start: Math.min(clip.start, m.duration), end: Math.min(clip.end, m.duration) };
    if (!byTrack.has(track)) byTrack.set(track, []);
    byTrack.get(track).push(entry);
  }
  const bars = [];
  for (const [track, intervals] of byTrack) {
    intervals.sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [];
    for (const it of intervals) {
      const last = merged[merged.length - 1];
      if (last && it.start <= last.end) {
        last.end = Math.max(last.end, it.end);
        last.count += 1;
      } else {
        merged.push({ start: it.start, end: it.end, count: 1 });
      }
    }
    for (const seg of merged) {
      const x = timeToX(seg.start, m);
      bars.push({ track, ...seg, x, width: timeToX(seg.end, m) - x });
    }
  }
  return bars;
}

export function applyMinimapAction(state, action) {
  if (!state || typeof state !== 'object') throw new TypeError('state is required');
  if (!action || typeof action !== 'object') throw new TypeError('action is required');
  const map = createMinimapMap(state.map);
  const viewport = clampViewport(state.viewport, map);
  const playhead = Math.min(assertNonNegative(state.playhead ?? 0, 'playhead'), map.duration);
  switch (action.type) {
    case 'drag':
      return { map, viewport: dragViewport(viewport, action.deltaX, map), playhead };
    case 'click':
      return {
        map,
        viewport: clickToViewport(action.x, viewport.end - viewport.start, map),
        playhead,
      };
    case 'follow':
    case 'seek': {
      const next = Math.min(assertNonNegative(action.playhead ?? playhead, 'playhead'), map.duration);
      const follow = action.type === 'follow' || action.follow !== false;
      return { map, viewport: follow ? followPlayhead(viewport, next, map) : viewport, playhead: next };
    }
    default:
      throw new RangeError(`unknown minimap action: ${String(action.type)}`);
  }
}

export function serializeMinimapState(state) {
  if (!state || typeof state !== 'object') throw new TypeError('state is required');
  const map = createMinimapMap(state.map);
  const viewport = clampViewport(state.viewport, map);
  const playhead = Math.min(assertNonNegative(state.playhead ?? 0, 'playhead'), map.duration);
  return JSON.stringify({ map, viewport, playhead });
}

export function parseMinimapState(json) {
  let raw;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new SyntaxError('invalid minimap state JSON');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError('minimap state must be an object');
  }
  const map = createMinimapMap(raw.map);
  const viewport = clampViewport(raw.viewport, map);
  const playhead = Math.min(assertNonNegative(raw.playhead ?? 0, 'playhead'), map.duration);
  return { map, viewport, playhead };
}
