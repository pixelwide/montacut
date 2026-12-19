// MontaCut export size/bitrate estimator (pure ESM, DOM-free, no Node APIs).
// Invalid input throws TypeError/RangeError. Sizes use 1024-based MB; bitrates use kbps (1000 bit/s).

// Replaceable platform boundary: only encoder names differ per OS (mac-first default).
export const PLATFORM_CODEC_ENCODERS = Object.freeze({
  darwin: Object.freeze({ h264: 'libx264', hevc: 'libx265', av1: 'libsvtav1', vp9: 'libvpx-vp9' }),
});

export const CODECS = Object.freeze({
  h264: Object.freeze({ label: 'H.264', efficiency: 1.0 }), hevc: Object.freeze({ label: 'HEVC', efficiency: 0.65 }),
  av1: Object.freeze({ label: 'AV1', efficiency: 0.5 }), vp9: Object.freeze({ label: 'VP9', efficiency: 0.6 }),
});

export const QUALITY_LEVELS = Object.freeze({ low: 0.6, medium: 1.0, high: 1.4 });
export const DEFAULT_CODEC = 'h264';
export const DEFAULT_QUALITY = 'medium';
export const MIN_QUALITY_RATIO = QUALITY_LEVELS.low;

// Recommended H.264 bitrates (kbps) by pixel area, interpolated across fps 24/30/60.
export const BITRATE_TABLE = Object.freeze([
  { width: 854, height: 480, fps: { 24: 1500, 30: 2000, 60: 3500 } },
  { width: 1280, height: 720, fps: { 24: 3000, 30: 4000, 60: 6500 } },
  { width: 1920, height: 1080, fps: { 24: 7000, 30: 9000, 60: 15000 } },
  { width: 2560, height: 1440, fps: { 24: 14000, 30: 18000, 60: 30000 } },
  { width: 3840, height: 2160, fps: { 24: 30000, 30: 40000, 60: 65000 } },
].map((row) => Object.freeze({ ...row, fps: Object.freeze(row.fps) })));

function requireFinite(name, value, { min = 0, exclusiveMin = false, integer = false, max = Infinity } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${name} must be a finite number`);
  if (integer && !Number.isInteger(value)) throw new RangeError(`${name} must be an integer`);
  if (exclusiveMin ? value <= min : value < min) throw new RangeError(`${name} must be ${exclusiveMin ? '>' : '>='} ${min}`);
  if (value > max) throw new RangeError(`${name} must be <= ${max}`);
  return value;
}

function requireKey(name, value, table) {
  if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(table, value)) {
    throw new RangeError(`unknown ${name}: ${String(value)}`);
  }
  return value;
}

function validateDims({ width, height, fps }) {
  requireFinite('width', width, { min: 0, exclusiveMin: true, integer: true });
  requireFinite('height', height, { min: 0, exclusiveMin: true, integer: true });
  requireFinite('fps', fps, { min: 0, exclusiveMin: true, max: 240 });
}

function lerp(a, b, t) { return a + (b - a) * t; }

function interpolateFps(fpsMap, fps) {
  const keys = Object.keys(fpsMap).map(Number).sort((a, b) => a - b);
  if (fps <= keys[0]) return fpsMap[keys[0]];
  if (fps >= keys[keys.length - 1]) return fpsMap[keys[keys.length - 1]];
  for (let i = 0; i < keys.length - 1; i += 1) {
    if (fps <= keys[i + 1]) return lerp(fpsMap[keys[i]], fpsMap[keys[i + 1]], (fps - keys[i]) / (keys[i + 1] - keys[i]));
  }
  return fpsMap[keys[keys.length - 1]];
}

export function recommendedBitrateKbps({
  width, height, fps, codec = DEFAULT_CODEC, quality = DEFAULT_QUALITY,
} = {}) {
  validateDims({ width, height, fps });
  requireKey('codec', codec, CODECS);
  requireKey('quality', quality, QUALITY_LEVELS);
  const area = width * height;
  const rows = BITRATE_TABLE.map((r) => ({ area: r.width * r.height, kbps: interpolateFps(r.fps, fps) }));
  let base;
  if (area <= rows[0].area) base = rows[0].kbps;
  else if (area >= rows[rows.length - 1].area) base = rows[rows.length - 1].kbps;
  else {
    base = rows[rows.length - 1].kbps;
    for (let i = 0; i < rows.length - 1; i += 1) {
      if (area <= rows[i + 1].area) {
        base = lerp(rows[i].kbps, rows[i + 1].kbps, (area - rows[i].area) / (rows[i + 1].area - rows[i].area));
        break;
      }
    }
  }
  return base * CODECS[codec].efficiency * QUALITY_LEVELS[quality];
}

export function estimateExport({
  durationSec, width, height, fps, codec = DEFAULT_CODEC, quality = DEFAULT_QUALITY,
  videoBitrateKbps, audioKbps = 192, containerOverhead = 0.01,
} = {}) {
  requireFinite('durationSec', durationSec, { min: 0, exclusiveMin: true });
  validateDims({ width, height, fps });
  requireKey('codec', codec, CODECS);
  requireKey('quality', quality, QUALITY_LEVELS);
  requireFinite('audioKbps', audioKbps, { min: 0 });
  requireFinite('containerOverhead', containerOverhead, { min: 0, max: 0.5 });
  const videoKbps = videoBitrateKbps === undefined || videoBitrateKbps === null
    ? recommendedBitrateKbps({ width, height, fps, codec, quality })
    : requireFinite('videoBitrateKbps', videoBitrateKbps, { min: 0, exclusiveMin: true });
  const videoBytes = Math.round(((videoKbps * 1000) / 8) * durationSec);
  const audioBytes = Math.round(((audioKbps * 1000) / 8) * durationSec);
  const overheadBytes = Math.round((videoBytes + audioBytes) * containerOverhead);
  const bytes = videoBytes + audioBytes + overheadBytes;
  return { videoBitrateKbps: videoKbps, audioKbps, totalBitrateKbps: videoKbps + audioKbps,
    videoBytes, audioBytes, overheadBytes, bytes, megabytes: bytes / 1048576 };
}

export function invertToTargetSize({
  targetMB, durationSec, width, height, fps, codec = DEFAULT_CODEC,
  audioKbps = 192, containerOverhead = 0.01,
} = {}) {
  requireFinite('targetMB', targetMB, { min: 0, exclusiveMin: true });
  requireFinite('durationSec', durationSec, { min: 0, exclusiveMin: true });
  validateDims({ width, height, fps });
  requireKey('codec', codec, CODECS);
  requireFinite('audioKbps', audioKbps, { min: 0 });
  requireFinite('containerOverhead', containerOverhead, { min: 0, max: 0.5 });
  const totalKbps = (targetMB * 1048576 * 8) / (durationSec * 1000);
  const videoBitrateKbps = totalKbps / (1 + containerOverhead) - audioKbps;
  const minVideoBitrateKbps = recommendedBitrateKbps({ width, height, fps, codec, quality: 'low' });
  const achievable = videoBitrateKbps > 0;
  const belowMinQuality = videoBitrateKbps < minVideoBitrateKbps;
  const warning = !achievable ? '목표 용량이 오디오 용량보다 작아 비디오 비트레이트를 배정할 수 없습니다.'
    : belowMinQuality ? '목표 용량이 최소 화질 하한보다 낮습니다. 화질 저하가 예상됩니다.' : null;
  return { targetMB, durationSec, totalBitrateKbps: Math.max(0, totalKbps / (1 + containerOverhead)),
    videoBitrateKbps: Math.max(0, videoBitrateKbps), audioKbps, minVideoBitrateKbps, belowMinQuality, achievable, warning };
}

export function buildInverseCommand(params, { input = 'input.mp4', output = 'output.mp4', platform = 'darwin' } = {}) {
  if (typeof input !== 'string' || input.length === 0) throw new TypeError('input must be a non-empty string');
  if (typeof output !== 'string' || output.length === 0) throw new TypeError('output must be a non-empty string');
  requireKey('platform', platform, PLATFORM_CODEC_ENCODERS);
  const codec = params?.codec ?? DEFAULT_CODEC;
  requireKey('codec', codec, CODECS);
  const result = invertToTargetSize(params);
  if (!result.achievable) throw new RangeError(result.warning);
  const encoder = PLATFORM_CODEC_ENCODERS[platform][codec];
  const videoKbps = Math.max(1, Math.round(result.videoBitrateKbps));
  const args = ['-y', '-i', input, '-c:v', encoder, '-b:v', `${videoKbps}k`, '-c:a', 'aac', '-b:a', `${Math.round(result.audioKbps)}k`, output];
  return { ...result, encoder, args };
}

export function normalizeSettings(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('settings must be an object');
  const out = {
    durationSec: input.durationSec, width: input.width, height: input.height, fps: input.fps,
    codec: input.codec ?? DEFAULT_CODEC, quality: input.quality ?? DEFAULT_QUALITY,
    audioKbps: input.audioKbps ?? 192, containerOverhead: input.containerOverhead ?? 0.01,
    videoBitrateKbps: input.videoBitrateKbps ?? null, targetMB: input.targetMB ?? null,
  };
  requireFinite('durationSec', out.durationSec, { min: 0, exclusiveMin: true });
  validateDims(out);
  requireKey('codec', out.codec, CODECS);
  requireKey('quality', out.quality, QUALITY_LEVELS);
  requireFinite('audioKbps', out.audioKbps, { min: 0 });
  requireFinite('containerOverhead', out.containerOverhead, { min: 0, max: 0.5 });
  if (out.videoBitrateKbps !== null) requireFinite('videoBitrateKbps', out.videoBitrateKbps, { min: 0, exclusiveMin: true });
  if (out.targetMB !== null) requireFinite('targetMB', out.targetMB, { min: 0, exclusiveMin: true });
  return out;
}

export function serializeSettings(settings) { return JSON.stringify(normalizeSettings(settings)); }

export function deserializeSettings(json) {
  if (typeof json !== 'string') throw new TypeError('json must be a string');
  let parsed;
  try { parsed = JSON.parse(json); } catch { throw new SyntaxError('invalid settings JSON'); }
  return normalizeSettings(parsed);
}

export const ACTIONS = Object.freeze({
  recommendedBitrateKbps, estimateExport, invertToTargetSize,
  buildInverseCommand, normalizeSettings, serializeSettings, deserializeSettings,
});

export function dispatch(action, payload = {}) {
  const fn = ACTIONS[action];
  if (typeof fn !== 'function') throw new RangeError(`unknown action: ${action}`);
  return fn(payload);
}
