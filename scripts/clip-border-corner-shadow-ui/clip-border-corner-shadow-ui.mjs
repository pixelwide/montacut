// Pure (DOM-free) clip border / corner radius / shadow model.
// normalize* clamps and falls back; validate* throws on bad input.

export const LIMITS = Object.freeze({
  borderWidth: Object.freeze([0, 40]),
  cornerRadius: Object.freeze([0, 200]),
  shadowOffset: Object.freeze([-100, 100]),
  shadowBlur: Object.freeze([0, 100]),
  shadowOpacity: Object.freeze([0, 1]),
});

export const BORDER_POSITIONS = Object.freeze(['inside', 'center', 'outside']);
export const CORNER_KEYS = Object.freeze(['topLeft', 'topRight', 'bottomRight', 'bottomLeft']);

export const BORDER_PRESETS = Object.freeze({
  none: Object.freeze({ width: 0, color: '#ffffff', position: 'inside' }),
  thinWhite: Object.freeze({ width: 2, color: '#ffffff', position: 'inside' }),
  thickBlack: Object.freeze({ width: 8, color: '#000000', position: 'inside' }),
});
export const BORDER_PRESET_NAMES = Object.freeze(Object.keys(BORDER_PRESETS));

export const DEFAULT_BORDER = BORDER_PRESETS.none;
export const DEFAULT_CORNER_RADIUS = Object.freeze({ topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 });
export const DEFAULT_SHADOW = Object.freeze({ offsetX: 0, offsetY: 0, blur: 0, opacity: 1, color: '#000000' });

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clampNum = (v, min, max, fallback) => clamp(isNum(v) ? v : fallback, min, max);
const asObj = (v) => (v && typeof v === 'object' ? v : {});

/** True when value is a #rgb / #rgba / #rrggbb / #rrggbbaa hex color. */
export function isValidColor(value) {
  return typeof value === 'string' && HEX_RE.test(value.trim());
}

/** Normalizes a hex color to lowercase #rrggbb or #rrggbbaa; invalid input -> fallback. */
export function normalizeColor(value, fallback = '#000000') {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!HEX_RE.test(raw)) {
    return isValidColor(fallback) ? normalizeColor(fallback, '#000000') : '#000000';
  }
  const hex = raw.slice(1);
  const expanded = hex.length === 3 || hex.length === 4
    ? hex.split('').map((c) => c + c).join('') : hex;
  return '#' + expanded;
}

/** Converts a hex color plus opacity (0..1) to a CSS rgba() string. */
export function hexToRgba(color, alpha = 1) {
  const hex = normalizeColor(color).slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const base = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
  const a = Number(clamp(base * clampNum(alpha, 0, 1, 1), 0, 1).toFixed(3));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/** Coerces border input into { width, color, position } with clamped width. */
export function normalizeBorder(input = {}) {
  const src = asObj(input);
  const [min, max] = LIMITS.borderWidth;
  return {
    width: clampNum(src.width, min, max, 0),
    color: normalizeColor(src.color, DEFAULT_BORDER.color),
    position: BORDER_POSITIONS.includes(src.position) ? src.position : 'inside',
  };
}

/** Strict border check: throws on out-of-range width or invalid color/position. */
export function validateBorder(input = {}) {
  if (!input || typeof input !== 'object') throw new TypeError('border must be an object');
  const [min, max] = LIMITS.borderWidth;
  if (!isNum(input.width)) throw new TypeError('border.width must be a finite number');
  if (input.width < min || input.width > max) throw new RangeError(`border.width must be ${min}..${max}`);
  if (input.color !== undefined && !isValidColor(input.color)) {
    throw new TypeError(`border.color must be a hex color, got ${JSON.stringify(input.color)}`);
  }
  if (input.position !== undefined && !BORDER_POSITIONS.includes(input.position)) {
    throw new RangeError(`border.position must be one of ${BORDER_POSITIONS.join('|')}`);
  }
  return normalizeBorder(input);
}

/** Returns a normalized copy of a named border preset; unknown names throw RangeError. */
export function getBorderPreset(name) {
  if (typeof name !== 'string' || !Object.hasOwn(BORDER_PRESETS, name)) {
    throw new RangeError(`unknown border preset: ${JSON.stringify(name)} (expected ${BORDER_PRESET_NAMES.join('|')})`);
  }
  return normalizeBorder(BORDER_PRESETS[name]);
}

/** Returns a new clip style with the named border preset applied (input not mutated). */
export function applyBorderPreset(style = {}, name) {
  const base = normalizeClipStyle(style);
  return { ...base, border: getBorderPreset(name) };
}

/** Max corner radius: min(short side / 2, 200). clipSize = number | { width, height }. */
export function cornerRadiusLimit(clipSize) {
  const hardMax = LIMITS.cornerRadius[1];
  let shortSide = null;
  if (isNum(clipSize)) shortSide = clipSize;
  else if (clipSize && typeof clipSize === 'object') {
    const w = isNum(clipSize.width) ? clipSize.width : null;
    const h = isNum(clipSize.height) ? clipSize.height : null;
    shortSide = w !== null && h !== null ? Math.min(w, h) : (w ?? h);
  }
  return shortSide === null ? hardMax : clamp(Math.max(0, shortSide) / 2, 0, hardMax);
}

/** Normalizes corner radii. Accepts a number (all corners), or { all, topLeft, ... }. */
export function normalizeCornerRadius(input = 0, clipSize) {
  const limit = cornerRadiusLimit(clipSize);
  const src = isNum(input) ? { all: input } : asObj(input);
  const bulk = clampNum(src.all, 0, limit, 0);
  const out = {};
  for (const key of CORNER_KEYS) out[key] = clampNum(src[key], 0, limit, bulk);
  return out;
}

/** Strict corner check: every provided corner must be a finite number within 0..limit. */
export function validateCornerRadius(input, clipSize) {
  const limit = cornerRadiusLimit(clipSize);
  if (!isNum(input) && (!input || typeof input !== 'object')) {
    throw new TypeError('cornerRadius must be a number or an object');
  }
  const src = isNum(input) ? { all: input } : input;
  const keys = isNum(input) ? ['all'] : ['all', ...CORNER_KEYS].filter((k) => src[k] !== undefined);
  for (const key of keys) {
    if (!isNum(src[key])) throw new TypeError(`cornerRadius.${key} must be a finite number`);
    if (src[key] < 0 || src[key] > limit) throw new RangeError(`cornerRadius.${key} must be 0..${limit}`);
  }
  return normalizeCornerRadius(input, clipSize);
}

/** Coerces shadow input into { offsetX, offsetY, blur, opacity, color }. */
export function normalizeShadow(input = {}) {
  const src = asObj(input);
  const [oMin, oMax] = LIMITS.shadowOffset;
  const [bMin, bMax] = LIMITS.shadowBlur;
  const [aMin, aMax] = LIMITS.shadowOpacity;
  return {
    offsetX: clampNum(src.offsetX, oMin, oMax, 0), offsetY: clampNum(src.offsetY, oMin, oMax, 0),
    blur: clampNum(src.blur, bMin, bMax, 0),
    opacity: clampNum(src.opacity, aMin, aMax, DEFAULT_SHADOW.opacity),
    color: normalizeColor(src.color, DEFAULT_SHADOW.color),
  };
}

/** Strict shadow check: throws on non-numeric or out-of-range values. */
export function validateShadow(input = {}) {
  if (!input || typeof input !== 'object') throw new TypeError('shadow must be an object');
  const checks = [
    ['offsetX', ...LIMITS.shadowOffset], ['offsetY', ...LIMITS.shadowOffset],
    ['blur', ...LIMITS.shadowBlur], ['opacity', ...LIMITS.shadowOpacity],
  ];
  for (const [key, min, max] of checks) {
    if (input[key] === undefined) continue;
    if (!isNum(input[key])) throw new TypeError(`shadow.${key} must be a finite number`);
    if (input[key] < min || input[key] > max) throw new RangeError(`shadow.${key} must be ${min}..${max}`);
  }
  if (input.color !== undefined && !isValidColor(input.color)) {
    throw new TypeError(`shadow.color must be a hex color, got ${JSON.stringify(input.color)}`);
  }
  return normalizeShadow(input);
}

/** Builds a CSS box-shadow value; returns 'none' when invisible. */
export function toBoxShadow(input = {}) {
  const s = normalizeShadow(input);
  if (s.opacity <= 0 || (s.offsetX === 0 && s.offsetY === 0 && s.blur === 0)) return 'none';
  return `${s.offsetX}px ${s.offsetY}px ${s.blur}px ${hexToRgba(s.color, s.opacity)}`;
}

/** Builds a CSS border shorthand ('none' when width is 0). */
export function toCssBorder(input = {}) {
  const b = normalizeBorder(input);
  return b.width <= 0 ? 'none' : `${b.width}px solid ${b.color}`;
}

/** Builds a CSS border-radius value ('Npx' when uniform, else 4 corner values). */
export function toCssBorderRadius(input = 0, clipSize) {
  const r = normalizeCornerRadius(input, clipSize);
  const vals = CORNER_KEYS.map((k) => `${r[k]}px`);
  return vals.every((v) => v === vals[0]) ? vals[0] : vals.join(' ');
}

/** Normalizes a full clip style: { border, cornerRadius, shadow }. */
export function normalizeClipStyle(input = {}, clipSize) {
  const src = asObj(input);
  return {
    border: normalizeBorder(src.border),
    cornerRadius: normalizeCornerRadius(src.cornerRadius, clipSize),
    shadow: normalizeShadow(src.shadow),
  };
}

/** Strict full-style check; returns normalized style. */
export function validateClipStyle(input = {}, clipSize) {
  if (!input || typeof input !== 'object') throw new TypeError('clip style must be an object');
  return {
    border: input.border === undefined ? normalizeBorder() : validateBorder(input.border),
    cornerRadius: input.cornerRadius === undefined
      ? normalizeCornerRadius(0, clipSize) : validateCornerRadius(input.cornerRadius, clipSize),
    shadow: input.shadow === undefined ? normalizeShadow() : validateShadow(input.shadow),
  };
}

/**
 * Converts a clip style into DOM-ready CSS values.
 * inside border -> inset box-shadow, center -> border, outside -> outline.
 */
export function toCssClipStyle(input = {}, clipSize) {
  const style = normalizeClipStyle(input, clipSize);
  const { border, cornerRadius, shadow } = style;
  const drop = toBoxShadow(shadow);
  const inset = border.width > 0 && border.position === 'inside'
    ? `inset 0 0 0 ${border.width}px ${border.color}` : null;
  return {
    border: border.position === 'center' ? toCssBorder(border) : 'none',
    outline: border.width > 0 && border.position === 'outside'
      ? `${border.width}px solid ${border.color}` : 'none',
    borderRadius: toCssBorderRadius(cornerRadius, clipSize),
    boxShadow: [drop === 'none' ? null : drop, inset].filter(Boolean).join(', ') || 'none',
    borderPosition: border.position,
  };
}

/** Serializes a normalized clip style to a canonical JSON string. */
export function serializeClipStyle(input = {}, clipSize) {
  return JSON.stringify(normalizeClipStyle(input, clipSize));
}

/** Parses and normalizes a serialized clip style (JSON string or plain object). */
export function deserializeClipStyle(data, clipSize) {
  let raw = data;
  if (typeof data === 'string') {
    try {
      raw = JSON.parse(data);
    } catch (err) {
      throw new SyntaxError(`invalid clip style JSON: ${err.message}`);
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError('clip style must be a JSON object string or an object');
  }
  return normalizeClipStyle(raw, clipSize);
}
