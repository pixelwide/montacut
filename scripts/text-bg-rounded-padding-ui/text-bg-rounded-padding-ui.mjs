// Pure, DOM-free text background box layout (rounded radius, ratio padding, fit).
// All returned values are plain JSON-serializable objects.

const DEFAULTS = Object.freeze({
  fontSize: 48,
  lineHeight: 1.25,
  maxWidth: null,
  padding: 0.35, // ratio of fontSize
  radius: { unit: 'ratio', value: 0.35 }, // ratio of min(width, height) or px
  charWidthRatio: 0.55, // latin/space width in em
  wideCharRatio: 1, // CJK/emoji width in em
  inset: 0,
});

export const TEXT_BG_RECIPES = Object.freeze({
  caption: Object.freeze({ padding: 0.35, radius: { unit: 'ratio', value: 0.35 }, lineHeight: 1.25 }),
  pill: Object.freeze({
    padding: { top: 0.2, right: 0.7, bottom: 0.2, left: 0.7 },
    radius: { unit: 'ratio', value: 0.5 },
    lineHeight: 1.2,
  }),
  box: Object.freeze({ padding: 0.5, radius: { unit: 'px', value: 24 }, lineHeight: 1.3 }),
});

export function resolveTextBgRecipe(name, overrides = {}) {
  const base = TEXT_BG_RECIPES[name];
  if (!base) throw new Error(`Unknown text bg recipe: ${name}`);
  return { ...base, ...overrides };
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
const nonNeg = (v, fallback = 0) => {
  const n = num(v);
  return n === null ? fallback : Math.max(0, n);
};
const positive = (v, fallback) => {
  const n = num(v);
  return n === null || n <= 0 ? fallback : n;
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const WIDE_CHAR = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}]/u;

export function normalizePaddingRatios(padding) {
  if (typeof padding === 'number') {
    const r = nonNeg(padding, 0);
    return { top: r, right: r, bottom: r, left: r };
  }
  const p = padding && typeof padding === 'object' ? padding : {};
  const v = p.vertical ?? 0;
  const h = p.horizontal ?? 0;
  return { top: nonNeg(p.top ?? v, 0), right: nonNeg(p.right ?? h, 0),
    bottom: nonNeg(p.bottom ?? v, 0), left: nonNeg(p.left ?? h, 0) };
}

export function normalizePadding(padding, fontSize = 1) {
  const ratios = normalizePaddingRatios(padding);
  const size = positive(fontSize, 1);
  return {
    top: ratios.top * size,
    right: ratios.right * size,
    bottom: ratios.bottom * size,
    left: ratios.left * size,
    ratios,
  };
}

export function normalizeRadiusConfig(radius) {
  if (typeof radius === 'number') return { unit: 'px', value: nonNeg(radius, 0) };
  if (typeof radius === 'string') {
    const s = radius.trim();
    const ratio = s.endsWith('%');
    return { unit: ratio ? 'ratio' : 'px', value: nonNeg(parseFloat(s) / (ratio ? 100 : 1), 0) };
  }
  if (radius && typeof radius === 'object') {
    const isRatio = radius.unit === 'ratio' || (radius.unit !== 'px' && radius.ratio != null);
    const raw = radius.value ?? (isRatio ? radius.ratio : radius.px);
    return { unit: isRatio ? 'ratio' : 'px', value: nonNeg(raw, 0) };
  }
  return { ...DEFAULTS.radius };
}

export function normalizeRadius(radius, box = {}) {
  const cfg = normalizeRadiusConfig(radius);
  const width = nonNeg(box.width, 0);
  const height = nonNeg(box.height, 0);
  const minSide = Math.max(0, Math.min(width, height));
  const maxRadius = minSide / 2;
  const requestedPx = cfg.unit === 'ratio' ? cfg.value * minSide : cfg.value;
  const px = clamp(requestedPx, 0, maxRadius);
  return { px, ratio: minSide > 0 ? px / minSide : 0, requestedPx, clamped: requestedPx > maxRadius };
}

export function normalizeTextBgConfig(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const maxWidth = src.maxWidth == null ? null : nonNeg(src.maxWidth, 0);
  const rect = src.safeArea && typeof src.safeArea === 'object' ? src.safeArea : null;
  const safeArea =
    rect && num(rect.width) !== null && num(rect.height) !== null
      ? { x: num(rect.x) ?? 0, y: num(rect.y) ?? 0, width: nonNeg(rect.width, 0), height: nonNeg(rect.height, 0) }
      : null;
  const pos = src.position && typeof src.position === 'object' ? src.position : null;
  const position = pos && num(pos.x) !== null && num(pos.y) !== null ? { x: Number(pos.x), y: Number(pos.y) } : null;
  return {
    text: typeof src.text === 'string' ? src.text : '',
    fontSize: positive(src.fontSize, DEFAULTS.fontSize),
    lineHeight: positive(src.lineHeight, DEFAULTS.lineHeight),
    maxWidth,
    padding: normalizePaddingRatios(src.padding ?? DEFAULTS.padding),
    radius: normalizeRadiusConfig(src.radius ?? DEFAULTS.radius),
    charWidthRatio: positive(src.charWidthRatio, DEFAULTS.charWidthRatio),
    wideCharRatio: positive(src.wideCharRatio, DEFAULTS.wideCharRatio),
    safeArea,
    position,
    inset: nonNeg(src.inset ?? DEFAULTS.inset, 0),
  };
}

export function serializeTextBgConfig(config) {
  return JSON.stringify(normalizeTextBgConfig(config));
}

export function deserializeTextBgConfig(json) {
  if (typeof json !== 'string') return null;
  try {
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return normalizeTextBgConfig(parsed);
  } catch {
    return null;
  }
}

function estimateLineWidth(line, fontSize, cfg) {
  let em = 0;
  for (const ch of line) em += WIDE_CHAR.test(ch) ? cfg.wideCharRatio : cfg.charWidthRatio;
  return em * fontSize;
}

export function measureTextBox(text, options = {}) {
  const cfg = normalizeTextBgConfig({ ...options, text });
  const pad = normalizePadding(cfg.padding, cfg.fontSize);
  const available =
    cfg.maxWidth === null ? Infinity : Math.max(0, cfg.maxWidth - pad.left - pad.right);
  const paragraphs = cfg.text === '' ? [''] : cfg.text.split('\n');
  let lineCount = 0;
  let contentWidth = 0;
  for (const para of paragraphs) {
    const w = estimateLineWidth(para, cfg.fontSize, cfg);
    let lines = 1;
    if (Number.isFinite(available) && available > 0 && w > available) {
      lines = Math.ceil(w / available);
    }
    lineCount += lines;
    const lineWidth = Number.isFinite(available) ? Math.min(w, available) : w;
    contentWidth = Math.max(contentWidth, lineWidth);
  }
  const contentHeight = lineCount * cfg.fontSize * cfg.lineHeight;
  const width = contentWidth + pad.left + pad.right;
  const height = contentHeight + pad.top + pad.bottom;
  const radius = normalizeRadius(cfg.radius, { width, height });
  return { text: cfg.text, fontSize: cfg.fontSize, lineHeight: cfg.lineHeight, lineCount,
    contentWidth, contentHeight, padding: pad, radius, width, height };
}

export function fitBoxToSafeArea(box, constraints = {}) {
  const safe = constraints.safeArea ?? { x: 0, y: 0, width: box.width, height: box.height };
  const inset = nonNeg(constraints.inset, 0);
  const area = { x: safe.x + inset, y: safe.y + inset,
    width: Math.max(0, safe.width - inset * 2), height: Math.max(0, safe.height - inset * 2) };
  const sx = box.width > 0 ? area.width / box.width : 1;
  const sy = box.height > 0 ? area.height / box.height : 1;
  const scale = Math.max(0, Math.min(1, sx, sy));
  const width = box.width * scale;
  const height = box.height * scale;
  const desired = constraints.position ?? { x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2 };
  const maxX = area.x + Math.max(0, area.width - width);
  const maxY = area.y + Math.max(0, area.height - height);
  const x = clamp(desired.x, area.x, maxX);
  const y = clamp(desired.y, area.y, maxY);
  const padding = { top: box.padding.top * scale, right: box.padding.right * scale,
    bottom: box.padding.bottom * scale, left: box.padding.left * scale, ratios: { ...box.padding.ratios } };
  const radius = normalizeRadius(
    { unit: 'px', value: box.radius.requestedPx * scale },
    { width, height },
  );
  return { x, y, width, height, scale, fontSize: box.fontSize * scale, lineHeight: box.lineHeight,
    lineCount: box.lineCount, contentWidth: box.contentWidth * scale, contentHeight: box.contentHeight * scale,
    padding, radius, adjusted: { scaled: scale < 1, movedX: x !== desired.x, movedY: y !== desired.y,
      moved: x !== desired.x || y !== desired.y,
      overflow: box.width > area.width + 1e-9 || box.height > area.height + 1e-9 } };
}

export function computeTextBackground(text, options = {}) {
  const config = normalizeTextBgConfig({ ...options, text });
  const box = measureTextBox(config.text, config);
  const placement = fitBoxToSafeArea(box, {
    safeArea: config.safeArea,
    position: config.position,
    inset: config.inset,
  });
  return { config, box, placement };
}
