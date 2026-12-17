// timeline-ruler-grid-ui.mjs
// Pure, DOM-free timeline ruler/grid spacing model (zoom -> tick intervals, ticks, grid state).

export const STATE_VERSION = 1;

export const DEFAULT_STATE = Object.freeze({
  version: STATE_VERSION,
  pps: 40,
  fps: 30,
  minPps: 4,
  maxPps: 2400,
  minMajorPx: 80,
  minMinorPx: 6,
  minLabelPx: 64,
  grid: Object.freeze({ visible: true, emphasisEvery: 4 }),
});

const FRAME_STEPS = [1, 2, 5, 10, 15, 30];
const SECOND_STEPS = [1, 2, 5, 10, 15, 30];
const MINUTE_STEPS = [60, 120, 300, 600, 1800, 3600];
const SUBDIVISION_STEPS = [10, 5, 4, 2, 1];

function clampNumber(value, fallback, min, max) {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(value, fallback, min, max) {
  return Math.round(clampNumber(value, fallback, min, max));
}

function mod(n, m) {
  return ((n % m) + m) % m;
}

function normalizeGrid(grid) {
  const g = grid && typeof grid === 'object' ? grid : {};
  return {
    visible: typeof g.visible === 'boolean' ? g.visible : DEFAULT_STATE.grid.visible,
    emphasisEvery: clampInt(g.emphasisEvery, DEFAULT_STATE.grid.emphasisEvery, 1, 64),
  };
}

export function createState(partial = {}) {
  const p = partial && typeof partial === 'object' ? partial : {};
  const fps = clampInt(p.fps, DEFAULT_STATE.fps, 1, 240);
  const minPps = clampNumber(p.minPps, DEFAULT_STATE.minPps, 0.01, 1e6);
  const maxPps = clampNumber(p.maxPps, DEFAULT_STATE.maxPps, minPps, 1e6);
  const pps = clampNumber(p.pps, DEFAULT_STATE.pps, minPps, maxPps);
  const minMajorPx = clampNumber(p.minMajorPx, DEFAULT_STATE.minMajorPx, 8, 4096);
  const minMinorPx = clampNumber(p.minMinorPx, DEFAULT_STATE.minMinorPx, 1, minMajorPx);
  const minLabelPx = clampNumber(p.minLabelPx, DEFAULT_STATE.minLabelPx, 0, 4096);
  return {
    version: STATE_VERSION,
    pps, fps, minPps, maxPps, minMajorPx, minMinorPx, minLabelPx,
    grid: normalizeGrid(p.grid),
  };
}

export function clampPps(pps, state = DEFAULT_STATE) {
  const s = state || DEFAULT_STATE;
  const min = clampNumber(s.minPps, DEFAULT_STATE.minPps, 0.01, 1e6);
  const max = Math.max(min, clampNumber(s.maxPps, DEFAULT_STATE.maxPps, min, 1e6));
  const fallback = clampNumber(s.pps, DEFAULT_STATE.pps, min, max);
  return clampNumber(pps, fallback, min, max);
}

export function setZoom(state, pps) {
  return createState({ ...state, pps: clampPps(pps, state) });
}

export function rulerCandidates(fps = DEFAULT_STATE.fps) {
  const safeFps = clampInt(fps, DEFAULT_STATE.fps, 1, 240);
  const list = [];
  for (const frames of FRAME_STEPS) {
    if (frames < safeFps) list.push({ seconds: frames / safeFps, frames, unit: 'frame' });
  }
  if (list.length === 0) list.push({ seconds: 1 / safeFps, frames: 1, unit: 'frame' });
  for (const seconds of SECOND_STEPS) list.push({ seconds, frames: seconds * safeFps, unit: 'second' });
  for (const seconds of MINUTE_STEPS) list.push({ seconds, frames: seconds * safeFps, unit: 'minute' });
  return list;
}

export function chooseMajorInterval(pps, state = DEFAULT_STATE) {
  const s = createState(state);
  const zoom = clampPps(pps, s);
  const list = rulerCandidates(s.fps);
  const fit = list.find((c) => c.seconds * zoom >= s.minMajorPx);
  return { ...(fit || list[list.length - 1]) };
}

export function computeSubdivisions(majorSeconds, pps, state = DEFAULT_STATE) {
  const s = createState(state);
  const zoom = clampPps(pps, s);
  const majorFrames = Math.max(1, Math.round(majorSeconds * s.fps));
  for (const count of SUBDIVISION_STEPS) {
    if (majorFrames % count !== 0) continue;
    if ((majorSeconds / count) * zoom >= s.minMinorPx) {
      return { count, minorSeconds: majorSeconds / count, minorFrames: majorFrames / count };
    }
  }
  return { count: 1, minorSeconds: majorSeconds, minorFrames: majorFrames };
}

export function labelsFit(intervalSeconds, pps, minLabelPx = DEFAULT_STATE.minLabelPx) {
  const interval = Number.isFinite(intervalSeconds) ? Math.abs(intervalSeconds) : 0;
  const zoom = Number.isFinite(pps) ? Math.abs(pps) : 0;
  const min = clampNumber(minLabelPx, DEFAULT_STATE.minLabelPx, 0, 4096);
  return interval * zoom >= min;
}

export function timeToPixel(time, pps) {
  const t = Number.isFinite(time) ? time : 0;
  const zoom = Number.isFinite(pps) && pps > 0 ? pps : 0;
  return t * zoom;
}

export function pixelToTime(pixel, pps) {
  const px = Number.isFinite(pixel) ? pixel : 0;
  const zoom = Number.isFinite(pps) && pps > 0 ? pps : 0;
  return zoom === 0 ? 0 : px / zoom;
}

export function formatTime(seconds, fps = DEFAULT_STATE.fps) {
  const safeFps = clampInt(fps, DEFAULT_STATE.fps, 1, 240);
  const t = Number.isFinite(seconds) ? seconds : 0;
  const sign = t < 0 ? '-' : '';
  const totalFrames = Math.round(Math.abs(t) * safeFps);
  const frames = totalFrames % safeFps;
  const totalSec = Math.floor(totalFrames / safeFps);
  const secs = totalSec % 60;
  const mins = Math.floor(totalSec / 60);
  const pad = (n) => String(n).padStart(2, '0');
  return `${sign}${mins}:${pad(secs)}:${pad(frames)}`;
}

export function buildTicks(state, range = {}) {
  const s = createState(state);
  const major = chooseMajorInterval(s.pps, s);
  const sub = computeSubdivisions(major.seconds, s.pps, s);
  const minorSeconds = sub.minorSeconds;
  const start = Number.isFinite(range.startSeconds) ? range.startSeconds : 0;
  const end = Number.isFinite(range.endSeconds) ? range.endSeconds : 0;
  const maxTicks = clampInt(range.maxTicks, 2000, 1, 100000);
  const majorPx = Math.max(1e-9, major.seconds * s.pps);
  const labelEvery = Math.max(1, Math.ceil(s.minLabelPx / majorPx));
  const meta = {
    pps: s.pps,
    majorIntervalSeconds: major.seconds,
    majorUnit: major.unit,
    minorIntervalSeconds: minorSeconds,
    subdivisions: sub.count,
    labelEvery,
    gridVisible: s.grid.visible,
    emphasisIntervalSeconds: major.seconds * s.grid.emphasisEvery,
    ticks: [],
  };
  if (!(end > start)) return meta;

  const firstIndex = Math.ceil(start / minorSeconds - 1e-9);
  const lastIndex = Math.floor(end / minorSeconds + 1e-9);
  for (let i = firstIndex; i <= lastIndex && meta.ticks.length < maxTicks; i++) {
    const time = i * minorSeconds;
    const isMajor = mod(i, sub.count) === 0;
    const majorIndex = isMajor ? i / sub.count : null;
    const label = isMajor && mod(majorIndex, labelEvery) === 0 ? formatTime(time, s.fps) : null;
    const emphasis = isMajor && s.grid.visible && mod(majorIndex, s.grid.emphasisEvery) === 0;
    meta.ticks.push({
      time,
      pixel: timeToPixel(time, s.pps),
      kind: isMajor ? 'major' : 'minor',
      majorIndex,
      label,
      emphasis,
    });
  }
  return meta;
}

export function setGridVisible(state, visible) {
  const s = createState(state);
  return createState({ ...s, grid: { ...s.grid, visible: Boolean(visible) } });
}

export function setGridEmphasis(state, every) {
  const s = createState(state);
  return createState({ ...s, grid: { ...s.grid, emphasisEvery: every } });
}

export function serializeState(state = DEFAULT_STATE) {
  const s = createState(state);
  return JSON.stringify({
    version: STATE_VERSION,
    pps: s.pps,
    fps: s.fps,
    minPps: s.minPps,
    maxPps: s.maxPps,
    minMajorPx: s.minMajorPx,
    minMinorPx: s.minMinorPx,
    minLabelPx: s.minLabelPx,
    grid: { visible: s.grid.visible, emphasisEvery: s.grid.emphasisEvery },
  });
}

export function deserializeState(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      raw = {};
    }
  }
  if (!raw || typeof raw !== 'object') raw = {};
  return createState(raw);
}
