// Pure color grading module: levels, gamma, contrast, saturation.
// No DOM dependencies so it can be driven by UI controls, APIs, or recipes.

export const DEFAULTS = Object.freeze({
  black: 0,
  white: 255,
  gamma: 1,
  saturation: 0,
  contrast: 0,
});

export const LIMITS = Object.freeze({
  black: Object.freeze([0, 255]),
  white: Object.freeze([0, 255]),
  gamma: Object.freeze([0.1, 3]),
  saturation: Object.freeze([-100, 100]),
  contrast: Object.freeze([-100, 100]),
});

export const PRESETS = Object.freeze({
  standard: Object.freeze({ black: 0, white: 255, gamma: 1, saturation: 0, contrast: 0 }),
  vivid: Object.freeze({ black: 0, white: 255, gamma: 1.05, saturation: 25, contrast: 18 }),
  soft: Object.freeze({ black: 0, white: 255, gamma: 1.12, saturation: -12, contrast: -10 }),
  monochrome: Object.freeze({ black: 0, white: 255, gamma: 1, saturation: -100, contrast: 8 }),
});

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const finiteOr = (value, fallback) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

export function listPresets() {
  return Object.keys(PRESETS);
}

export function normalizeSettings(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  let black = clamp(Math.round(finiteOr(src.black, DEFAULTS.black)), 0, 255);
  let white = clamp(Math.round(finiteOr(src.white, DEFAULTS.white)), 0, 255);

  // Keep black strictly below white so the level range never collapses.
  if (black >= white) {
    if (white < 255) white = black + 1;
    else black = white - 1;
  }

  return {
    black,
    white,
    gamma: clamp(finiteOr(src.gamma, DEFAULTS.gamma), 0.1, 3),
    saturation: clamp(finiteOr(src.saturation, DEFAULTS.saturation), -100, 100),
    contrast: clamp(finiteOr(src.contrast, DEFAULTS.contrast), -100, 100),
  };
}

export function validateSettings(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['settings must be an object'] };
  }

  const check = (key, min, max, integer = false) => {
    const value = input[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push(`${key} must be a finite number`);
    } else if (value < min || value > max) {
      errors.push(`${key} out of range (${min}..${max})`);
    } else if (integer && !Number.isInteger(value)) {
      errors.push(`${key} must be an integer`);
    }
  };

  check('black', 0, 255, true);
  check('white', 0, 255, true);
  check('gamma', 0.1, 3);
  check('saturation', -100, 100);
  check('contrast', -100, 100);

  if (
    typeof input.black === 'number' &&
    typeof input.white === 'number' &&
    input.black >= input.white
  ) {
    errors.push('black must be less than white');
  }

  return { ok: errors.length === 0, errors };
}

export function applyPreset(name, overrides = {}) {
  if (!Object.prototype.hasOwnProperty.call(PRESETS, name)) {
    throw new RangeError(`unknown preset: ${String(name)}`);
  }
  return normalizeSettings({ ...PRESETS[name], ...overrides });
}

export function isIdentity(settings = {}) {
  const s = normalizeSettings(settings);
  return (
    s.black === DEFAULTS.black &&
    s.white === DEFAULTS.white &&
    s.gamma === DEFAULTS.gamma &&
    s.saturation === DEFAULTS.saturation &&
    s.contrast === DEFAULTS.contrast
  );
}

// Order: levels -> gamma -> contrast -> saturation -> clamp.
export function transformPixel(r, g, b, settings = {}) {
  const s = normalizeSettings(settings);
  if (isIdentity(s)) return [r, g, b];

  const range = s.white - s.black;
  const contrastFactor = 1 + s.contrast / 100;

  let out = [r, g, b].map((channel) => {
    let v = clamp((channel - s.black) / range, 0, 1) * 255;
    if (s.gamma !== 1) {
      v = Math.pow(v / 255, 1 / s.gamma) * 255;
    }
    if (s.contrast !== 0) {
      v = (v - 128) * contrastFactor + 128;
    }
    return v;
  });

  if (s.saturation !== 0) {
    const luma = 0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2];
    const satFactor = 1 + s.saturation / 100;
    out = out.map((v) => luma + (v - luma) * satFactor);
  }

  return out.map((v) => clamp(Math.round(v), 0, 255));
}

export function transformPixels(pixels, settings = {}) {
  const s = normalizeSettings(settings);
  if (isIdentity(s)) return pixels;

  const out = new Array(pixels.length);
  for (let i = 0; i < pixels.length; i += 3) {
    const [r, g, b] = transformPixel(pixels[i], pixels[i + 1], pixels[i + 2], s);
    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
  }
  return out;
}

export function serializeSettings(settings = {}) {
  const s = normalizeSettings(settings);
  return JSON.stringify({ version: 1, ...s });
}

export function deserializeSettings(json) {
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    throw new TypeError('invalid settings JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('settings must be an object');
  }
  return normalizeSettings(data);
}
