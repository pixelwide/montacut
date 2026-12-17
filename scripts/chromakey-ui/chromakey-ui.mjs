// 몬타컷 크로마키 키컬러·허용범위 UI용 순수 모듈 (DOM 의존 없음)
// 좌표계: RGB 0~1, tolerance/softness/spill 0~1, alpha 0(투명)~1(불투명)

export const DEFAULT_PRESET_NAME = 'standard';

export const PRESETS = Object.freeze({
  green: Object.freeze({
    keyColor: Object.freeze({ r: 0, g: 1, b: 0 }),
    tolerance: 0.4,
    softness: 0.1,
    spill: 0.5,
  }),
  blue: Object.freeze({
    keyColor: Object.freeze({ r: 0, g: 0, b: 1 }),
    tolerance: 0.4,
    softness: 0.1,
    spill: 0.5,
  }),
  standard: Object.freeze({
    keyColor: Object.freeze({ r: 0, g: 1, b: 0 }),
    tolerance: 0.35,
    softness: 0.08,
    spill: 0.4,
  }),
});

export function clamp01(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return clamp01(fallback, 0);
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return n;
}

function normalizeChannel(value, fallback) {
  return clamp01(value, fallback);
}

export function normalizeKeyColor(value, fallback = PRESETS[DEFAULT_PRESET_NAME].keyColor) {
  const src = Array.isArray(value)
    ? { r: value[0], g: value[1], b: value[2] }
    : value && typeof value === 'object'
      ? value
      : {};
  return {
    r: normalizeChannel(src.r, fallback.r),
    g: normalizeChannel(src.g, fallback.g),
    b: normalizeChannel(src.b, fallback.b),
  };
}

export function normalizeParams(input, base = PRESETS[DEFAULT_PRESET_NAME]) {
  const src = input && typeof input === 'object' ? input : {};
  const root = PRESETS[DEFAULT_PRESET_NAME];
  const b = base && typeof base === 'object' ? base : root;
  const fallback = {
    keyColor: normalizeKeyColor(b.keyColor, root.keyColor),
    tolerance: clamp01(b.tolerance, root.tolerance),
    softness: clamp01(b.softness, root.softness),
    spill: clamp01(b.spill, root.spill),
  };
  return {
    keyColor: normalizeKeyColor(src.keyColor, fallback.keyColor),
    tolerance: clamp01(src.tolerance, fallback.tolerance),
    softness: clamp01(src.softness, fallback.softness),
    spill: clamp01(src.spill, fallback.spill),
  };
}

export function applyPreset(name, overrides = {}) {
  const key = typeof name === 'string' ? name.trim().toLowerCase() : '';
  const preset = Object.prototype.hasOwnProperty.call(PRESETS, key)
    ? PRESETS[key]
    : PRESETS[DEFAULT_PRESET_NAME];
  const src = overrides && typeof overrides === 'object' ? overrides : {};
  return normalizeParams({ ...preset, ...src }, preset);
}

export function normalizePixel(pixel) {
  const src = Array.isArray(pixel)
    ? { r: pixel[0], g: pixel[1], b: pixel[2] }
    : pixel && typeof pixel === 'object'
      ? pixel
      : {};
  return {
    r: clamp01(src.r, 0),
    g: clamp01(src.g, 0),
    b: clamp01(src.b, 0),
  };
}

function keyDistance(pixel, keyColor) {
  const dr = pixel.r - keyColor.r;
  const dg = pixel.g - keyColor.g;
  const db = pixel.b - keyColor.b;
  return Math.min(1, Math.sqrt(dr * dr + dg * dg + db * db) / Math.sqrt(3));
}

export function computeAlpha(pixel, params) {
  const p = normalizePixel(pixel);
  const cfg = normalizeParams(params);
  const d = keyDistance(p, cfg.keyColor);
  const eps = 1e-9;
  if (d <= cfg.tolerance + eps) return 0;
  if (cfg.softness <= 0) return 1;
  const edge = cfg.tolerance + cfg.softness;
  if (d >= edge - eps) return 1;
  return clamp01((d - cfg.tolerance) / cfg.softness, 1);
}

export function suppressSpill(pixel, params) {
  const p = normalizePixel(pixel);
  const cfg = normalizeParams(params);
  const { r, g, b } = cfg.keyColor;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 1e-6) return p; // 무채색 키는 억제할 지배 채널 없음
  const dom = max === r ? 'r' : max === g ? 'g' : 'b';
  const others = dom === 'r' ? ['g', 'b'] : dom === 'g' ? ['r', 'b'] : ['r', 'g'];
  const otherMax = Math.max(p[others[0]], p[others[1]]);
  const excess = Math.max(0, p[dom] - otherMax);
  if (excess <= 0) return p;
  return { ...p, [dom]: clamp01(p[dom] - cfg.spill * excess, 0) };
}

export function keyPixel(pixel, params) {
  const p = normalizePixel(pixel);
  const cfg = normalizeParams(params);
  const alpha = computeAlpha(p, cfg);
  const keyed = suppressSpill(p, cfg);
  return { r: keyed.r, g: keyed.g, b: keyed.b, a: alpha };
}

export function validateParams(input) {
  const errors = [];
  if (!input || typeof input !== 'object') {
    return { ok: false, errors: ['params must be an object'], value: normalizeParams({}) };
  }
  const checkUnit = (name) => {
    const v = input[name];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
      errors.push(`${name} must be a number in 0..1`);
    }
  };
  checkUnit('tolerance');
  checkUnit('softness');
  checkUnit('spill');
  const kc = input.keyColor;
  const channels = Array.isArray(kc)
    ? kc
    : kc && typeof kc === 'object'
      ? [kc.r, kc.g, kc.b]
      : null;
  if (!channels || channels.length < 3) {
    errors.push('keyColor must be [r,g,b] or {r,g,b}');
  } else {
    channels.slice(0, 3).forEach((c, i) => {
      if (typeof c !== 'number' || !Number.isFinite(c) || c < 0 || c > 1) {
        errors.push(`keyColor[${i}] must be a number in 0..1`);
      }
    });
  }
  return { ok: errors.length === 0, errors, value: normalizeParams(input) };
}

export function serializeParams(params) {
  const cfg = normalizeParams(params);
  return JSON.stringify({
    version: 1,
    keyColor: [cfg.keyColor.r, cfg.keyColor.g, cfg.keyColor.b],
    tolerance: cfg.tolerance,
    softness: cfg.softness,
    spill: cfg.spill,
  });
}

export function deserializeParams(json, fallbackName = DEFAULT_PRESET_NAME) {
  const fallback = applyPreset(fallbackName);
  if (json && typeof json === 'object') return normalizeParams(json, fallback);
  if (typeof json !== 'string' || !json.trim()) return fallback;
  try {
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback;
    return normalizeParams(parsed, fallback);
  } catch {
    return fallback;
  }
}
