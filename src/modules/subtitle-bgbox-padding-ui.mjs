// Pure subtitle background-box & padding model (no DOM). Text shadow/outline is out of scope.

export const RANGES = Object.freeze({
  opacity: Object.freeze({ min: 0, max: 1 }),
  cornerRadiusPx: Object.freeze({ min: 0, max: 100 }),
  paddingVerticalRatio: Object.freeze({ min: 0, max: 2 }),
  paddingHorizontalRatio: Object.freeze({ min: 0, max: 2 }),
});

export const DEFAULT_STATE = Object.freeze({
  backgroundColor: '#000000',
  opacity: 0.6,
  cornerRadiusPx: 8,
  paddingVerticalRatio: 0.25,
  paddingHorizontalRatio: 0.5,
});

export const PRESETS = Object.freeze({
  none: Object.freeze({
    backgroundColor: '#000000',
    opacity: 0,
    cornerRadiusPx: 0,
    paddingVerticalRatio: 0,
    paddingHorizontalRatio: 0,
  }),
  translucentBlack: Object.freeze({
    backgroundColor: '#000000',
    opacity: 0.6,
    cornerRadiusPx: 8,
    paddingVerticalRatio: 0.25,
    paddingHorizontalRatio: 0.5,
  }),
  whiteBox: Object.freeze({
    backgroundColor: '#ffffff',
    opacity: 0.9,
    cornerRadiusPx: 4,
    paddingVerticalRatio: 0.2,
    paddingHorizontalRatio: 0.4,
  }),
});

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_RE = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([0-9]*\.?[0-9]+)\s*)?\)$/i;

/** Validate CSS-like color: hex (3/4/6/8), rgb()/rgba(), or "transparent". */
export function isValidColor(value) {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  if (v.toLowerCase() === 'transparent') return true;
  if (HEX_RE.test(v)) return true;
  const m = RGB_RE.exec(v);
  if (!m) return false;
  for (let i = 1; i <= 3; i += 1) {
    if (Number(m[i]) > 255) return false;
  }
  if (m[4] !== undefined) {
    const a = Number(m[4]);
    if (!Number.isFinite(a) || a < 0 || a > 1) return false;
  }
  return true;
}

/** Validate/normalize state. Invalid colors fall back to default; numbers clamp. */
export function validateState(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const errors = [];
  const state = {};

  if (src.backgroundColor === undefined) {
    state.backgroundColor = DEFAULT_STATE.backgroundColor;
  } else if (isValidColor(src.backgroundColor)) {
    state.backgroundColor = src.backgroundColor.trim();
  } else {
    errors.push(`backgroundColor: invalid color ${JSON.stringify(src.backgroundColor)}`);
    state.backgroundColor = DEFAULT_STATE.backgroundColor;
  }

  for (const key of Object.keys(RANGES)) {
    const { min, max } = RANGES[key];
    const raw = src[key];
    if (raw === undefined) {
      state[key] = DEFAULT_STATE[key];
      continue;
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      errors.push(`${key}: not a finite number`);
      state[key] = DEFAULT_STATE[key];
      continue;
    }
    if (raw < min || raw > max) {
      errors.push(`${key}: out of range [${min}, ${max}]`);
      state[key] = Math.min(max, Math.max(min, raw));
    } else {
      state[key] = raw;
    }
  }

  return { valid: errors.length === 0, errors, state };
}

export function normalizeState(input) {
  return validateState(input).state;
}

export function createState(overrides = {}) {
  return normalizeState({ ...DEFAULT_STATE, ...overrides });
}

export function applyPreset(state, presetName) {
  const preset = PRESETS[presetName];
  if (!preset) {
    throw new RangeError(`unknown preset: ${JSON.stringify(presetName)}`);
  }
  const base = normalizeState(state);
  return normalizeState({ ...base, ...preset });
}

/** Convert padding ratios (relative to font size) into pixel insets. */
export function paddingToPx(state, fontSizePx) {
  if (typeof fontSizePx !== 'number' || !Number.isFinite(fontSizePx) || fontSizePx <= 0) {
    throw new RangeError('fontSizePx must be a positive finite number');
  }
  const s = normalizeState(state);
  const vertical = s.paddingVerticalRatio * fontSizePx;
  const horizontal = s.paddingHorizontalRatio * fontSizePx;
  return {
    vertical,
    horizontal,
    top: vertical,
    bottom: vertical,
    left: horizontal,
    right: horizontal,
  };
}

function isWideChar(cp) {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

/** Estimate rendered text width without DOM: wide glyphs ~1em, others ~0.55em. */
export function estimateTextWidth(text, fontSizePx) {
  if (typeof fontSizePx !== 'number' || !Number.isFinite(fontSizePx) || fontSizePx <= 0) {
    throw new RangeError('fontSizePx must be a positive finite number');
  }
  let em = 0;
  for (const ch of String(text)) {
    em += isWideChar(ch.codePointAt(0)) ? 1 : 0.55;
  }
  return em * fontSizePx;
}

function wrapLine(line, maxWidthPx, fontSizePx) {
  if (!maxWidthPx || estimateTextWidth(line, fontSizePx) <= maxWidthPx) return [line];
  const out = [];
  let current = '';
  let width = 0;
  for (const ch of line) {
    const cw = estimateTextWidth(ch, fontSizePx);
    if (current && width + cw > maxWidthPx) {
      out.push(current);
      current = ch;
      width = cw;
    } else {
      current += ch;
      width += cw;
    }
  }
  if (current) out.push(current);
  return out;
}

/** Estimate multi-line box size (content + padding). */
export function estimateBox(state, { lines, fontSizePx, lineHeightRatio = 1.2, maxWidthPx = null } = {}) {
  if (typeof fontSizePx !== 'number' || !Number.isFinite(fontSizePx) || fontSizePx <= 0) {
    throw new RangeError('fontSizePx must be a positive finite number');
  }
  if (typeof lineHeightRatio !== 'number' || !Number.isFinite(lineHeightRatio) || lineHeightRatio <= 0) {
    throw new RangeError('lineHeightRatio must be a positive finite number');
  }
  const s = normalizeState(state);
  const rawLines = Array.isArray(lines) ? lines : lines == null ? [''] : [String(lines)];
  const source = rawLines.length ? rawLines.map((l) => String(l)) : [''];
  const wrapped = maxWidthPx
    ? source.flatMap((l) => wrapLine(l, maxWidthPx, fontSizePx))
    : source;
  const pad = paddingToPx(s, fontSizePx);
  const contentWidth = wrapped.reduce((m, l) => Math.max(m, estimateTextWidth(l, fontSizePx)), 0);
  const contentHeight = wrapped.length * fontSizePx * lineHeightRatio;
  return {
    width: contentWidth + pad.left + pad.right,
    height: contentHeight + pad.top + pad.bottom,
    contentWidth,
    contentHeight,
    padding: pad,
    lines: wrapped,
    fontSizePx,
  };
}

/** Check whether a box at (x, y) overflows the viewport (with optional margin). */
export function checkOverflow(box = {}, viewport = {}, margin = 0) {
  const { x = 0, y = 0, width = 0, height = 0 } = box;
  const { width: vw, height: vh } = viewport;
  if (![x, y, width, height, vw, vh, margin].every((n) => typeof n === 'number' && Number.isFinite(n))) {
    throw new RangeError('box, viewport and margin must be finite numbers');
  }
  const overflowLeft = Math.max(0, margin - x);
  const overflowTop = Math.max(0, margin - y);
  const overflowRight = Math.max(0, x + width - (vw - margin));
  const overflowBottom = Math.max(0, y + height - (vh - margin));
  const edges = [];
  if (overflowLeft > 0) edges.push('left');
  if (overflowRight > 0) edges.push('right');
  if (overflowTop > 0) edges.push('top');
  if (overflowBottom > 0) edges.push('bottom');
  return {
    overflow: edges.length > 0,
    edges,
    overflowLeft,
    overflowRight,
    overflowTop,
    overflowBottom,
  };
}

export function serializeState(state) {
  return JSON.stringify({ version: 1, ...normalizeState(state) });
}

export function deserializeState(json) {
  let parsed;
  try {
    parsed = typeof json === 'string' ? JSON.parse(json) : null;
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ...DEFAULT_STATE };
  }
  return normalizeState(parsed);
}
