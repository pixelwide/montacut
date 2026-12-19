// Pure, DOM-free typography metrics + layout model for MontaCut text blocks.
// All exported functions are deterministic and safe to call from UI, workers, or AI recipes.

export const RANGES = Object.freeze({
  letterSpacing: Object.freeze({ min: -0.1, max: 0.5, default: 0 }),
  lineHeight: Object.freeze({ min: 0.8, max: 2.5, default: 1.4 }),
  paragraphSpacing: Object.freeze({ min: 0, max: 2, default: 0.6 }),
});

export const FIELDS = Object.freeze(['letterSpacing', 'lineHeight', 'paragraphSpacing']);

export const PRESETS = Object.freeze({
  caption: Object.freeze({ letterSpacing: 0.02, lineHeight: 1.25, paragraphSpacing: 0.25 }),
  title: Object.freeze({ letterSpacing: -0.02, lineHeight: 1.1, paragraphSpacing: 0.35 }),
  body: Object.freeze({ letterSpacing: 0, lineHeight: 1.5, paragraphSpacing: 0.75 }),
});

export const PRESET_ALIASES = Object.freeze({
  caption: 'caption',
  subtitle: 'caption',
  자막: 'caption',
  title: 'title',
  heading: 'title',
  제목: 'title',
  body: 'body',
  text: 'body',
  본문: 'body',
});

// Layout constants. Averages are intentionally simple so callers can predict output.
export const METRICS = Object.freeze({
  avgCharWidthEm: 0.55,
  ascentRatio: 0.8,
});

function codedError(Ctor, code, message) {
  const err = new Ctor(message);
  err.code = code;
  return err;
}

function clamp(value, { min, max }) {
  const clamped = Math.min(max, Math.max(min, value));
  return Object.is(clamped, -0) ? 0 : clamped;
}

function normalizeField(value, range) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return range.default;
  return clamp(value, range);
}

/** Clamp/normalize any partial input into a complete typography object. */
export function normalizeTypography(input) {
  const source = input && typeof input === 'object' ? input : {};
  return {
    letterSpacing: normalizeField(source.letterSpacing, RANGES.letterSpacing),
    lineHeight: normalizeField(source.lineHeight, RANGES.lineHeight),
    paragraphSpacing: normalizeField(source.paragraphSpacing, RANGES.paragraphSpacing),
  };
}

/** Strict validation: missing/non-number fields and out-of-range values are errors. */
export function validateTypography(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      valid: false,
      errors: [{ field: '*', code: 'NOT_OBJECT', message: 'Typography must be an object.' }],
      value: normalizeTypography(input),
    };
  }
  const errors = [];
  for (const field of FIELDS) {
    const range = RANGES[field];
    const value = input[field];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push({ field, code: 'INVALID_NUMBER', message: `${field} must be a finite number.` });
    } else if (value < range.min || value > range.max) {
      errors.push({
        field,
        code: 'OUT_OF_RANGE',
        message: `${field} must be between ${range.min} and ${range.max}.`,
        min: range.min,
        max: range.max,
      });
    }
  }
  return { valid: errors.length === 0, errors, value: normalizeTypography(input) };
}

/** Resolve a preset name (English or Korean alias) to its canonical key. */
export function resolvePresetName(name) {
  if (typeof name !== 'string') {
    throw codedError(RangeError, 'UNKNOWN_PRESET', `Unknown typography preset: ${String(name)}`);
  }
  const key = PRESET_ALIASES[name.trim().toLowerCase()];
  if (!key || !Object.hasOwn(PRESETS, key)) {
    throw codedError(RangeError, 'UNKNOWN_PRESET', `Unknown typography preset: ${name}`);
  }
  return key;
}

/** Build a normalized typography object from a preset plus optional overrides. */
export function applyPreset(name, overrides = {}) {
  const key = resolvePresetName(name);
  const extra = overrides && typeof overrides === 'object' ? overrides : {};
  return normalizeTypography({ ...PRESETS[key], ...extra });
}

/** Stable JSON serialization of the normalized typography values. */
export function serializeTypography(input) {
  const t = normalizeTypography(input);
  return JSON.stringify({
    version: 1,
    letterSpacing: t.letterSpacing,
    lineHeight: t.lineHeight,
    paragraphSpacing: t.paragraphSpacing,
  });
}

/** Parse serialized typography; supports optional `preset` as a base. */
export function deserializeTypography(serialized) {
  if (typeof serialized !== 'string') {
    throw codedError(TypeError, 'INVALID_SERIALIZED', 'Serialized typography must be a string.');
  }
  let parsed;
  try {
    parsed = JSON.parse(serialized);
  } catch (cause) {
    throw codedError(TypeError, 'INVALID_JSON', `Invalid typography JSON: ${cause.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw codedError(TypeError, 'INVALID_SERIALIZED', 'Serialized typography must be a JSON object.');
  }
  if (typeof parsed.preset === 'string') return applyPreset(parsed.preset, parsed);
  return normalizeTypography(parsed);
}

function toCount(value, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

function lineCountsByParagraph(lineCount, paragraphCount) {
  const base = Math.floor(lineCount / paragraphCount);
  const remainder = lineCount % paragraphCount;
  return Array.from({ length: paragraphCount }, (_, p) => base + (p < remainder ? 1 : 0));
}

/**
 * Estimate block width, line baselines, and total height without DOM.
 * Accepts explicit charCount/fontSize/lineCount/paragraphCount, or `text` to derive counts.
 */
export function measureTextLayout(input = {}) {
  const options = input && typeof input === 'object' ? input : {};
  const typography = normalizeTypography(options.typography);
  const fontSize = options.fontSize;
  if (typeof fontSize !== 'number' || !Number.isFinite(fontSize) || fontSize <= 0) {
    throw codedError(RangeError, 'INVALID_FONT_SIZE', 'fontSize must be a positive finite number.');
  }

  const text = typeof options.text === 'string' ? options.text : undefined;
  const derivedChars = text === undefined ? undefined : Array.from(text).length;
  const derivedLines =
    text === undefined ? undefined : Math.max(1, text.split(/\r\n|\r|\n/).length);

  const charCount = toCount(options.charCount, toCount(derivedChars, 0));
  const lineHeightPx = fontSize * typography.lineHeight;
  const paragraphSpacingPx = fontSize * typography.paragraphSpacing;

  if (charCount === 0) {
    return {
      typography,
      fontSize,
      charCount: 0,
      lineCount: 0,
      paragraphCount: 0,
      lineHeightPx,
      paragraphSpacingPx,
      estimatedWidth: 0,
      totalHeight: 0,
      baselines: [],
      lines: [],
    };
  }

  const lineCount = Math.max(1, toCount(options.lineCount, toCount(derivedLines, 1)));
  const paragraphCount = Math.min(
    lineCount,
    Math.max(1, toCount(options.paragraphCount, 1)),
  );

  const longestLineChars = Math.ceil(charCount / lineCount);
  const charAdvancePx = fontSize * (METRICS.avgCharWidthEm + typography.letterSpacing);
  const naturalWidth = longestLineChars * charAdvancePx;
  const maxWidth =
    typeof options.maxWidth === 'number' && Number.isFinite(options.maxWidth) && options.maxWidth > 0
      ? options.maxWidth
      : undefined;
  const estimatedWidth = maxWidth === undefined ? naturalWidth : Math.min(naturalWidth, maxWidth);

  const counts = lineCountsByParagraph(lineCount, paragraphCount);
  const baselines = [];
  const lines = [];
  let top = 0;
  let index = 0;
  for (let p = 0; p < paragraphCount; p += 1) {
    for (let j = 0; j < counts[p]; j += 1) {
      const baseline = top + (lineHeightPx - fontSize) / 2 + fontSize * METRICS.ascentRatio;
      lines.push({ index, paragraphIndex: p, top, baseline, bottom: top + lineHeightPx });
      baselines.push(baseline);
      top += lineHeightPx;
      index += 1;
    }
    if (p < paragraphCount - 1) top += paragraphSpacingPx;
  }

  return {
    typography,
    fontSize,
    charCount,
    lineCount,
    paragraphCount,
    lineHeightPx,
    paragraphSpacingPx,
    estimatedWidth,
    totalHeight: top,
    baselines,
    lines,
  };
}
