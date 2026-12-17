// Pure blur strength/kind/angle settings + 1D kernel helpers (no DOM, no I/O).

export const KINDS = Object.freeze(['gaussian', 'box', 'directional']);

export const PRESETS = Object.freeze({
  weak: Object.freeze({ label: '약', radius: 4, kind: 'gaussian', angle: 0 }),
  standard: Object.freeze({ label: '표준', radius: 12, kind: 'gaussian', angle: 0 }),
  strong: Object.freeze({ label: '강', radius: 32, kind: 'gaussian', angle: 0 }),
  background: Object.freeze({ label: '배경 흐림', radius: 48, kind: 'gaussian', angle: 0 }),
});

const PRESET_ALIASES = Object.freeze({
  weak: 'weak', '약': 'weak',
  standard: 'standard', '표준': 'standard',
  strong: 'strong', '강': 'strong',
  background: 'background', '배경 흐림': 'background', 'background blur': 'background',
});

export const MIN_RADIUS = 0;
export const MAX_RADIUS = 100;
export const DEFAULT_SETTINGS = Object.freeze({ radius: 12, kind: 'gaussian', angle: 0 });
export const SERIALIZATION_VERSION = 1;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function resolvePreset(name) {
  if (typeof name !== 'string') return null;
  const key = PRESET_ALIASES[name.trim().toLowerCase()];
  return key ? PRESETS[key] : null;
}

export function normalizeRadius(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return clamp(Number(fallback) || 0, MIN_RADIUS, MAX_RADIUS);
  return clamp(n, MIN_RADIUS, MAX_RADIUS);
}

export function normalizeAngle(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const wrapped = ((n % 360) + 360) % 360;
  return wrapped === 360 ? 0 : wrapped;
}

export function normalizeKind(value, fallback = 'gaussian') {
  const kind = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (KINDS.includes(kind)) return kind;
  return KINDS.includes(fallback) ? fallback : 'gaussian';
}

export function normalizeSettings(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ...DEFAULT_SETTINGS };
  }
  const preset = input.preset !== undefined ? resolvePreset(input.preset) : null;
  const base = preset || DEFAULT_SETTINGS;
  return {
    radius: normalizeRadius(input.radius !== undefined ? input.radius : base.radius, base.radius),
    kind: normalizeKind(input.kind !== undefined ? input.kind : base.kind, base.kind),
    angle: normalizeAngle(input.angle !== undefined ? input.angle : base.angle),
  };
}

export function applyPreset(name, overrides = {}) {
  const preset = resolvePreset(name);
  const base = preset || DEFAULT_SETTINGS;
  const extra = overrides && typeof overrides === 'object' ? overrides : {};
  return normalizeSettings({
    radius: extra.radius !== undefined ? extra.radius : base.radius,
    kind: extra.kind !== undefined ? extra.kind : base.kind,
    angle: extra.angle !== undefined ? extra.angle : base.angle,
  });
}

export function validateSettings(input) {
  const errors = [];
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['settings must be an object'] };
  }
  if (input.preset !== undefined && !resolvePreset(input.preset)) {
    errors.push(`unknown preset: ${String(input.preset)}`);
  }
  if (input.kind !== undefined) {
    const kind = typeof input.kind === 'string' ? input.kind.trim().toLowerCase() : '';
    if (!KINDS.includes(kind)) errors.push(`unknown kind: ${String(input.kind)}`);
  }
  if (input.radius !== undefined) {
    const r = Number(input.radius);
    if (!Number.isFinite(r) || r < MIN_RADIUS || r > MAX_RADIUS) {
      errors.push(`radius out of range (${MIN_RADIUS}..${MAX_RADIUS}): ${String(input.radius)}`);
    }
  }
  if (input.angle !== undefined) {
    const a = Number(input.angle);
    if (!Number.isFinite(a) || a < 0 || a > 360) {
      errors.push(`angle out of range (0..360): ${String(input.angle)}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function createKernel(settingsOrKind, radiusArg, angleArg) {
  const settings = typeof settingsOrKind === 'string'
    ? normalizeSettings({ kind: settingsOrKind, radius: radiusArg, angle: angleArg })
    : normalizeSettings(settingsOrKind);
  const r = Math.round(settings.radius);
  if (r <= 0) return [1];

  const size = r * 2 + 1;
  const weights = new Array(size);
  for (let i = 0; i < size; i++) {
    const x = i - r;
    if (settings.kind === 'box') {
      weights[i] = 1;
    } else if (settings.kind === 'directional') {
      // Triangular falloff along the blur axis; angle selects the 2D direction.
      weights[i] = r + 1 - Math.abs(x);
    } else {
      const sigma = Math.max(r / 2, 0.5);
      weights[i] = Math.exp(-(x * x) / (2 * sigma * sigma));
    }
  }
  return normalizeKernel(weights);
}

export function normalizeKernel(weights) {
  const list = Array.from(weights, (w) => {
    const n = Number(w);
    return Number.isFinite(n) && n > 0 ? n : 0;
  });
  if (list.length === 0) return [1];
  const total = list.reduce((sum, w) => sum + w, 0);
  if (total <= 0) {
    const even = new Array(list.length).fill(1 / list.length);
    return even;
  }
  const normalized = list.map((w) => w / total);
  // Fold floating-point drift into the center tap so the sum is 1 within epsilon.
  const center = Math.floor(normalized.length / 2);
  const drift = 1 - normalized.reduce((sum, w) => sum + w, 0);
  normalized[center] += drift;
  return normalized;
}

export function clampPixel(value, min = 0, max = 255) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return clamp(n, min, max);
}

export function blurRow(pixels, settingsOrKind, radiusArg, angleArg, options = {}) {
  const settings = typeof settingsOrKind === 'string'
    ? normalizeSettings({ kind: settingsOrKind, radius: radiusArg, angle: angleArg })
    : normalizeSettings(settingsOrKind);
  const min = options.min !== undefined ? Number(options.min) : 0;
  const max = options.max !== undefined ? Number(options.max) : 255;
  const src = Array.from(pixels || [], (v) => clampPixel(v, min, max));
  const kernel = createKernel(settings);
  const r = (kernel.length - 1) / 2;
  if (r <= 0 || src.length === 0) return src;

  const out = new Array(src.length);
  for (let i = 0; i < src.length; i++) {
    let acc = 0;
    for (let k = 0; k < kernel.length; k++) {
      const idx = clamp(i + k - r, 0, src.length - 1);
      acc += src[idx] * kernel[k];
    }
    out[i] = clampPixel(acc, min, max);
  }
  return out;
}

export function serializeSettings(settings) {
  const s = normalizeSettings(settings);
  return JSON.stringify({
    version: SERIALIZATION_VERSION,
    radius: s.radius,
    kind: s.kind,
    angle: s.angle,
  });
}

export function deserializeSettings(text) {
  if (typeof text !== 'string') return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(text);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_SETTINGS };
    }
    return normalizeSettings({
      radius: parsed.radius,
      kind: parsed.kind,
      angle: parsed.angle,
    });
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
