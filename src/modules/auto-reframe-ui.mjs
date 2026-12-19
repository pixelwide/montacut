// auto-reframe-ui.mjs — DOM-free focus tracking & crop-window planner (MontaCut)
export const RATIO_PRESETS = Object.freeze({
  '16:9': [16, 9], '9:16': [9, 16], '1:1': [1, 1], '4:5': [4, 5],
  '5:4': [5, 4], '4:3': [4, 3], '3:4': [3, 4], '21:9': [21, 9],
});
export const DEFAULT_OPTIONS = Object.freeze({
  fps: 30, maxSpeed: 0.75, alpha: 0.35, jumpThreshold: 0.25,
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v) => clamp(v, 0, 1);
const evenFloor = (n) => Math.max(2, Math.floor(n / 2) * 2);

export function parseRatio(ratio) {
  let w, h;
  if (typeof ratio === 'string') {
    const key = ratio.trim();
    if (RATIO_PRESETS[key]) [w, h] = RATIO_PRESETS[key];
    else {
      const m = key.match(/^(\d+(?:\.\d+)?)[:/](\d+(?:\.\d+)?)$/);
      if (m) { w = Number(m[1]); h = Number(m[2]); }
    }
  } else if (Array.isArray(ratio) && ratio.length === 2) {
    [w, h] = ratio.map(Number);
  } else if (ratio && typeof ratio === 'object') {
    w = Number(ratio.width ?? ratio.w);
    h = Number(ratio.height ?? ratio.h);
  }
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    throw new RangeError(`invalid ratio: ${JSON.stringify(ratio)}`);
  }
  return { w, h, value: w / h };
}

export function assertResolution(source) {
  const width = source?.width;
  const height = source?.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2) {
    throw new RangeError('source resolution must be integers >= 2');
  }
  return { width, height };
}

export function computeCropSize(source, ratio) {
  const src = assertResolution(source);
  const { w, h } = parseRatio(ratio);
  let cw, ch;
  if (src.width / src.height > w / h) { ch = src.height; cw = (src.height * w) / h; }
  else { cw = src.width; ch = (src.width * h) / w; }
  return {
    width: Math.min(evenFloor(cw), evenFloor(src.width)),
    height: Math.min(evenFloor(ch), evenFloor(src.height)),
  };
}

// Rules: centers are clamped to [0,1]; times must be finite, start >= 0, end > start;
// segments must be sorted and non-overlapping (touching allowed).
export function normalizeSegments(segments) {
  if (!Array.isArray(segments)) throw new TypeError('segments must be an array');
  const out = segments.map((seg, i) => {
    const start = Number(seg?.start), end = Number(seg?.end);
    const x = Number(seg?.x), y = Number(seg?.y);
    if (![start, end, x, y].every(Number.isFinite)) {
      throw new RangeError(`segment[${i}] has non-finite values`);
    }
    if (start < 0 || end <= start) throw new RangeError(`segment[${i}] invalid time range`);
    return { start, end, x: clamp01(x), y: clamp01(y) };
  });
  for (let i = 1; i < out.length; i++) {
    if (out[i].start < out[i - 1].start) throw new RangeError('segments must be sorted by start');
    if (out[i].start < out[i - 1].end) throw new RangeError('segments must not overlap');
  }
  return out;
}

function sampleNormalized(segs, time) {
  if (!segs.length) return { x: 0.5, y: 0.5 };
  const first = segs[0], last = segs[segs.length - 1];
  if (time <= first.start) return { x: first.x, y: first.y };
  if (time >= last.end) return { x: last.x, y: last.y };
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i], next = segs[i + 1];
    if (time >= s.start && time <= s.end) return { x: s.x, y: s.y };
    if (next && time > s.end && time < next.start) {
      const k = (time - s.end) / (next.start - s.end);
      return { x: s.x + (next.x - s.x) * k, y: s.y + (next.y - s.y) * k };
    }
  }
  return { x: last.x, y: last.y };
}

export function sampleFocus(segments, time) {
  if (!Number.isFinite(time)) throw new RangeError('time must be finite');
  return sampleNormalized(normalizeSegments(segments), time);
}

export function placeCropWindow(source, crop, focus) {
  const src = assertResolution(source);
  const fx = Number(focus?.x), fy = Number(focus?.y);
  if (!Number.isFinite(fx) || !Number.isFinite(fy)) throw new RangeError('focus must be finite');
  const cw = Number(crop?.width), ch = Number(crop?.height);
  if (!Number.isFinite(cw) || !Number.isFinite(ch) || cw < 2 || ch < 2) {
    throw new RangeError('crop size must be >= 2');
  }
  const width = Math.min(evenFloor(cw), evenFloor(src.width));
  const height = Math.min(evenFloor(ch), evenFloor(src.height));
  const x = clamp(clamp01(fx) * src.width - width / 2, 0, src.width - width);
  const y = clamp(clamp01(fy) * src.height - height / 2, 0, src.height - height);
  return { x, y, width, height };
}

function normalizeOptions(options = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options };
  if (!Number.isFinite(o.fps) || o.fps <= 0) throw new RangeError('fps must be > 0');
  if (!Number.isFinite(o.maxSpeed) || o.maxSpeed < 0) throw new RangeError('maxSpeed must be >= 0');
  if (!Number.isFinite(o.alpha) || o.alpha <= 0 || o.alpha > 1) throw new RangeError('alpha must be in (0,1]');
  if (!Number.isFinite(o.jumpThreshold) || o.jumpThreshold < 0) throw new RangeError('jumpThreshold must be >= 0');
  return o;
}

// samples: [{time,x,y}] sorted by time. Returns smoothed samples + jump flags.
export function smoothFocusSamples(samples, options = {}) {
  const opts = normalizeOptions(options);
  if (!Array.isArray(samples)) throw new TypeError('samples must be an array');
  const out = [], jumps = [], suggestedSplits = [];
  let prevRaw = null, prevOut = null, prevTime = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const time = Number(s?.time), rawX = Number(s?.x), rawY = Number(s?.y);
    if (![time, rawX, rawY].every(Number.isFinite)) throw new RangeError(`samples[${i}] has non-finite values`);
    if (i > 0 && time < prevTime) throw new RangeError('samples must be sorted by time');
    const rx = clamp01(rawX), ry = clamp01(rawY);
    let jump = false;
    if (prevRaw) {
      const dist = Math.hypot(rx - prevRaw.x, ry - prevRaw.y);
      if (dist > opts.jumpThreshold) {
        jump = true;
        jumps.push({ index: i, time, distance: dist, from: { ...prevRaw }, to: { x: rx, y: ry } });
        suggestedSplits.push(time);
      }
    }
    let lx = rx, ly = ry;
    if (prevOut) {
      const dt = Math.max(0, time - prevTime);
      const dx = rx - prevOut.x, dy = ry - prevOut.y;
      const dist = Math.hypot(dx, dy), maxDist = opts.maxSpeed * dt;
      if (dist > maxDist && dist > 0) { const k = maxDist / dist; lx = prevOut.x + dx * k; ly = prevOut.y + dy * k; }
    }
    const x = prevOut ? prevOut.x + opts.alpha * (lx - prevOut.x) : lx;
    const y = prevOut ? prevOut.y + opts.alpha * (ly - prevOut.y) : ly;
    out.push({ time, x, y, rawX: rx, rawY: ry, jump });
    prevRaw = { x: rx, y: ry };
    prevOut = { x, y };
    prevTime = time;
  }
  return { samples: out, jumps, suggestedSplits };
}

function buildTimes(duration, fps) {
  if (duration === 0) return [0];
  const times = [];
  const count = Math.floor(duration * fps + 1e-9);
  for (let i = 0; i <= count; i++) times.push(Math.min(duration, i / fps));
  if (times[times.length - 1] < duration - 1e-9) times.push(duration);
  return times;
}

export function createRecipe(input = {}) {
  if (!input || typeof input !== 'object') throw new TypeError('recipe must be an object');
  const source = assertResolution(input.source);
  const { w, h } = parseRatio(input.ratio ?? '16:9');
  const ratio = `${w}:${h}`;
  const segments = normalizeSegments(input.segments ?? []);
  const options = normalizeOptions(input.options);
  const duration = input.duration ?? (segments.length ? segments[segments.length - 1].end : 0);
  if (!Number.isFinite(duration) || duration < 0) throw new RangeError('duration must be >= 0');
  return { version: 1, source, ratio, segments, options, duration };
}

export function serializeRecipe(input) {
  return JSON.stringify(createRecipe(input));
}

export function deserializeRecipe(json) {
  const parsed = typeof json === 'string' ? JSON.parse(json) : json;
  if (parsed?.version !== 1) throw new RangeError('unsupported recipe version');
  return createRecipe(parsed);
}

export function planAutoReframe(input) {
  const recipe = createRecipe(input);
  const crop = computeCropSize(recipe.source, recipe.ratio);
  const times = buildTimes(recipe.duration, recipe.options.fps);
  const raw = times.map((t) => ({ time: t, ...sampleNormalized(recipe.segments, t) }));
  const { samples, jumps, suggestedSplits } = smoothFocusSamples(raw, recipe.options);
  const frames = samples.map((s) => {
    const focus = { x: s.x, y: s.y };
    return {
      time: s.time, focus, rawFocus: { x: s.rawX, y: s.rawY },
      window: placeCropWindow(recipe.source, crop, focus), jump: s.jump,
    };
  });
  return {
    source: recipe.source, ratio: recipe.ratio, crop, frames, jumps,
    suggestedSplits, splitSuggested: jumps.length > 0,
  };
}
