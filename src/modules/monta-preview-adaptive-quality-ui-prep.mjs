// MontaCut preview adaptive quality state/command module (pure, DOM-free).

export const SCALES = Object.freeze([1, 0.5, 0.25]);
export const DEFAULT_CONFIG = Object.freeze({
  downThreshold: 0.05,
  upThreshold: 0.02,
  minHoldMs: 2000,
  stableMs: 5000,
});
const VERSION = 1;

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

export function assertScale(scale, label = 'scale') {
  if (!SCALES.includes(scale)) throw new RangeError(`unknown ${label}: ${String(scale)}`);
  return scale;
}
export function assertDropRate(rate) {
  if (!isFiniteNumber(rate) || rate < 0 || rate > 1) {
    throw new RangeError(`invalid dropRate: ${String(rate)}`);
  }
  return rate;
}
export function assertTime(ms, label = 'nowMs') {
  if (!isFiniteNumber(ms) || ms < 0) throw new RangeError(`invalid ${label}: ${String(ms)}`);
  return ms;
}
function assertNullableTime(ms, label) {
  return ms === null || ms === undefined ? null : assertTime(ms, label);
}
function assertMode(mode) {
  if (mode !== 'auto' && mode !== 'manual') throw new RangeError(`unknown mode: ${String(mode)}`);
  return mode;
}
function ensureState(state) {
  if (!state || typeof state !== 'object') throw new TypeError('state object required');
  if (state.version !== VERSION) throw new RangeError(`unsupported state version: ${String(state.version)}`);
  return state;
}

export function createState(initial = {}) {
  const scale = assertScale(initial.scale ?? 1);
  const mode = assertMode(initial.mode ?? 'auto');
  const config = { ...DEFAULT_CONFIG, ...(initial.config ?? {}) };
  for (const key of ['downThreshold', 'upThreshold', 'minHoldMs', 'stableMs']) {
    if (!isFiniteNumber(config[key]) || config[key] < 0) {
      throw new RangeError(`invalid config.${key}: ${String(config[key])}`);
    }
  }
  if (config.upThreshold > config.downThreshold) {
    throw new RangeError('upThreshold must be <= downThreshold');
  }
  return {
    version: VERSION,
    mode,
    scale,
    manualScale: assertScale(initial.manualScale ?? scale, 'manualScale'),
    config,
    lastDropRate: initial.lastDropRate === undefined ? 0 : assertDropRate(initial.lastDropRate),
    stableSinceMs: assertNullableTime(initial.stableSinceMs, 'stableSinceMs'),
    lastChangeMs: assertNullableTime(initial.lastChangeMs, 'lastChangeMs'),
    exporting: Boolean(initial.exporting),
    exportRestoreScale:
      initial.exportRestoreScale === null || initial.exportRestoreScale === undefined
        ? null
        : assertScale(initial.exportRestoreScale, 'exportRestoreScale'),
  };
}

export function reportMetrics(state, metrics) {
  const s = ensureState(state);
  if (!metrics || typeof metrics !== 'object') throw new TypeError('metrics object required');
  const dropRate = assertDropRate(metrics.dropRate);
  const nowMs = assertTime(metrics.nowMs);
  if (s.exporting || s.mode === 'manual') {
    return { ...s, lastDropRate: dropRate };
  }
  const { downThreshold, upThreshold, minHoldMs, stableMs } = s.config;
  const holdOk = s.lastChangeMs === null || nowMs - s.lastChangeMs >= minHoldMs;
  const idx = SCALES.indexOf(s.scale);
  if (dropRate > downThreshold) {
    if (idx < SCALES.length - 1 && holdOk) {
      return { ...s, scale: SCALES[idx + 1], lastDropRate: dropRate, lastChangeMs: nowMs, stableSinceMs: null };
    }
    return { ...s, lastDropRate: dropRate, stableSinceMs: null };
  }
  if (dropRate <= upThreshold) {
    const stableSinceMs = s.stableSinceMs ?? nowMs;
    const stableLongEnough = nowMs - stableSinceMs >= stableMs;
    if (idx > 0 && holdOk && stableLongEnough) {
      return { ...s, scale: SCALES[idx - 1], lastDropRate: dropRate, lastChangeMs: nowMs, stableSinceMs: null };
    }
    return { ...s, lastDropRate: dropRate, stableSinceMs };
  }
  return { ...s, lastDropRate: dropRate, stableSinceMs: null };
}

export function applyCommand(state, command) {
  const s = ensureState(state);
  if (!command || typeof command !== 'object' || typeof command.type !== 'string') {
    throw new TypeError('command with type required');
  }
  switch (command.type) {
    case 'setMode': {
      const mode = assertMode(command.mode);
      if (mode === 'manual') {
        const scale = assertScale(command.scale ?? s.manualScale);
        return { ...s, mode, scale, manualScale: scale, stableSinceMs: null };
      }
      return { ...s, mode, stableSinceMs: null };
    }
    case 'setScale': {
      const scale = assertScale(command.scale);
      return { ...s, mode: 'manual', scale, manualScale: scale, stableSinceMs: null };
    }
    case 'reportMetrics':
      return reportMetrics(s, command);
    case 'export': {
      const scale = assertScale(command.scale ?? 1);
      const restoreScale = assertScale(command.restoreScale ?? s.scale, 'restoreScale');
      return { ...s, exporting: true, exportRestoreScale: restoreScale, scale };
    }
    case 'endExport': {
      if (!s.exporting) return s;
      return { ...s, exporting: false, exportRestoreScale: null, scale: s.exportRestoreScale ?? s.scale };
    }
    default:
      throw new RangeError(`unknown command type: ${command.type}`);
  }
}

export const setMode = (state, mode, scale) =>
  applyCommand(state, { type: 'setMode', mode, ...(scale === undefined ? {} : { scale }) });
export const setManualScale = (state, scale) => applyCommand(state, { type: 'setScale', scale });
export function buildExportCommand(state) {
  const s = ensureState(state);
  return { type: 'export', scale: 1, restoreScale: s.scale, reason: 'export' };
}
export const buildEndExportCommand = () => ({ type: 'endExport' });

export function serializeState(state) {
  return JSON.stringify(ensureState(state));
}
export function deserializeState(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch (err) {
      throw new TypeError(`invalid state JSON: ${err.message}`);
    }
  }
  if (!raw || typeof raw !== 'object') throw new TypeError('state object required');
  if (raw.version !== undefined && raw.version !== VERSION) {
    throw new RangeError(`unsupported state version: ${String(raw.version)}`);
  }
  return createState(raw);
}
