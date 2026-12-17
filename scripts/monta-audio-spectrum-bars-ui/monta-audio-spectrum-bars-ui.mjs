/**
 * Pure spectrum-bar UI model (no DOM dependencies).
 * Values flow: raw bands -> normalizeBands -> resampleBands -> layout + peak state.
 */

function assertFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function normalizeBands(raw, options = {}) {
  if (!Array.isArray(raw)) throw new TypeError('raw must be an array');
  const { scale = 'linear', minDb = -90, maxDb = 0 } = options ?? {};
  if (scale !== 'linear' && scale !== 'db') {
    throw new RangeError("scale must be 'linear' or 'db'");
  }
  assertFinite(minDb, 'minDb');
  assertFinite(maxDb, 'maxDb');
  if (scale === 'db' && !(maxDb > minDb)) {
    throw new RangeError('maxDb must be greater than minDb');
  }
  return raw.map((value, i) => {
    assertFinite(value, `raw[${i}]`);
    if (scale === 'linear') return clamp01(value);
    return clamp01((value - minDb) / (maxDb - minDb));
  });
}

export function resampleBands(values, barCount) {
  if (!Array.isArray(values)) throw new TypeError('values must be an array');
  if (!Number.isInteger(barCount) || barCount < 0) {
    throw new RangeError('barCount must be a non-negative integer');
  }
  values.forEach((v, i) => {
    assertFinite(v, `values[${i}]`);
    if (v < 0 || v > 1) throw new RangeError(`values[${i}] must be within 0..1`);
  });
  if (barCount === 0) return [];
  const n = values.length;
  if (n === 0) return new Array(barCount).fill(0);
  const out = new Array(barCount);
  if (n <= barCount) {
    for (let i = 0; i < barCount; i++) {
      const idx = Math.min(n - 1, Math.floor(((i + 0.5) * n) / barCount));
      out[i] = values[idx];
    }
    return out;
  }
  for (let i = 0; i < barCount; i++) {
    const start = Math.floor((i * n) / barCount);
    const end = Math.max(start + 1, Math.floor(((i + 1) * n) / barCount));
    let sum = 0;
    for (let j = start; j < end && j < n; j++) sum += values[j];
    out[i] = sum / (end - start);
  }
  return out;
}

export function computeBarLayout({ count, width, gap = 0, padding = 0 }) {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError('count must be a non-negative integer');
  }
  assertFinite(width, 'width');
  if (width <= 0) throw new RangeError('width must be greater than 0');
  assertFinite(gap, 'gap');
  if (gap < 0) throw new RangeError('gap must be >= 0');
  assertFinite(padding, 'padding');
  if (padding < 0) throw new RangeError('padding must be >= 0');
  const totalWidth = count === 0
    ? padding * 2
    : padding * 2 + count * width + (count - 1) * gap;
  const bars = [];
  for (let i = 0; i < count; i++) {
    bars.push({ index: i, x: padding + i * (width + gap), width });
  }
  return { totalWidth, bars };
}

export function createPeakState(count) {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError('count must be a non-negative integer');
  }
  return { peaks: new Array(count).fill(0), holds: new Array(count).fill(0) };
}

function validatePeakState(state, count) {
  if (!state || typeof state !== 'object') throw new TypeError('state must be an object');
  const { peaks, holds } = state;
  if (!Array.isArray(peaks) || !Array.isArray(holds) || peaks.length !== holds.length) {
    throw new TypeError('state.peaks and state.holds must be arrays of equal length');
  }
  if (count !== undefined && peaks.length !== count) {
    throw new RangeError(`state length ${peaks.length} does not match bar count ${count}`);
  }
  peaks.forEach((p, i) => {
    assertFinite(p, `peaks[${i}]`);
    if (p < 0 || p > 1) throw new RangeError(`peaks[${i}] must be within 0..1`);
  });
  holds.forEach((h, i) => {
    assertFinite(h, `holds[${i}]`);
    if (h < 0) throw new RangeError(`holds[${i}] must be >= 0`);
  });
  return { peaks: [...peaks], holds: [...holds] };
}

export function advancePeaks(state, values, dtMs, options = {}) {
  if (!Array.isArray(values)) throw new TypeError('values must be an array');
  const base = validatePeakState(state, values.length);
  assertFinite(dtMs, 'dtMs');
  if (dtMs < 0) throw new RangeError('dtMs must be >= 0');
  const { holdMs = 250, decayPerSecond = 1.2 } = options ?? {};
  assertFinite(holdMs, 'holdMs');
  if (holdMs < 0) throw new RangeError('holdMs must be >= 0');
  assertFinite(decayPerSecond, 'decayPerSecond');
  if (decayPerSecond < 0) throw new RangeError('decayPerSecond must be >= 0');

  const peaks = new Array(values.length);
  const holds = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    assertFinite(value, `values[${i}]`);
    if (value < 0 || value > 1) throw new RangeError(`values[${i}] must be within 0..1`);
    let peak = base.peaks[i];
    let hold = base.holds[i];
    if (value >= peak) {
      peak = value;
      hold = holdMs;
    } else if (hold > 0) {
      const overflow = Math.max(0, dtMs - hold);
      hold = Math.max(0, hold - dtMs);
      if (overflow > 0) {
        peak = Math.max(value, peak - decayPerSecond * (overflow / 1000));
      }
    } else {
      peak = Math.max(value, peak - decayPerSecond * (dtMs / 1000));
    }
    peaks[i] = peak;
    holds[i] = hold;
  }
  return { peaks, holds };
}

export function serializePeakState(state) {
  const { peaks, holds } = validatePeakState(state);
  return JSON.stringify({ version: 1, peaks, holds });
}

export function deserializePeakState(json) {
  if (typeof json !== 'string') throw new TypeError('json must be a string');
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    throw new TypeError('invalid JSON');
  }
  if (!data || typeof data !== 'object' || data.version !== 1) {
    throw new RangeError('unsupported peak state version');
  }
  return validatePeakState({ peaks: data.peaks, holds: data.holds });
}

export function buildSpectrumFrame(input = {}) {
  const {
    raw = [],
    width = 8,
    gap = 2,
    padding = 0,
    barCount,
    dtMs = 0,
    state,
    normalize,
    peak,
  } = input ?? {};
  const normalized = normalizeBands(raw, normalize);
  const count = barCount ?? normalized.length;
  const values = resampleBands(normalized, count);
  const layout = computeBarLayout({ count, width, gap, padding });
  const baseState = state ?? createPeakState(count);
  const nextState = advancePeaks(baseState, values, dtMs, peak);
  const bars = layout.bars.map((bar, i) => ({
    ...bar,
    value: values[i],
    peak: nextState.peaks[i],
  }));
  return { totalWidth: layout.totalWidth, bars, state: nextState };
}
