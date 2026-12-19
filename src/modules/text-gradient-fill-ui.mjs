// Pure text-gradient fill model: stops, angle, interpolation, serialization.
// No DOM / no dependencies. Safe to import from UI, workers, or AI recipe runners.

export const MIN_STOPS = 2;
export const MAX_STOPS = 5;
export const SCHEMA_VERSION = 1;

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export class GradientFillError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'GradientFillError';
    this.code = code;
  }
}

const fail = (code, msg) => { throw new GradientFillError(code, msg); };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, digits) => { const f = 10 ** digits; return Math.round(v * f) / f; };

export function normalizeAngle(angle) {
  const n = Number(angle);
  if (!Number.isFinite(n)) fail('INVALID_ANGLE', `angle must be a finite number, got ${angle}`);
  const wrapped = ((n % 360) + 360) % 360;
  return Object.is(wrapped, -0) ? 0 : wrapped;
}

export function parseColor(input) {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const { r, g, b, a = 1 } = input;
    const ok = [r, g, b, a].every((v) => Number.isFinite(v));
    if (!ok || r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255 || a < 0 || a > 1) {
      fail('INVALID_COLOR', `invalid rgba object: ${JSON.stringify(input)}`);
    }
    return { r: Math.round(r), g: Math.round(g), b: Math.round(b), a };
  }
  if (typeof input !== 'string') fail('INVALID_COLOR', `color must be a string or rgba object`);
  const s = input.trim().toLowerCase();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (!HEX_RE.test(s)) fail('INVALID_COLOR', `unsupported color: ${input}`);
  let h = s.slice(1);
  if (h.length <= 4) h = [...h].map((c) => c + c).join('');
  const n = (i) => parseInt(h.slice(i, i + 2), 16);
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? round(n(6) / 255, 4) : 1 };
}

export function formatColor({ r, g, b, a = 1 }) {
  const hx = (v) => Math.round(v).toString(16).padStart(2, '0');
  const base = `#${hx(r)}${hx(g)}${hx(b)}`;
  if (a >= 1) return base;
  return base + hx(clamp(a, 0, 1) * 255);
}

export function normalizeStop(stop, index) {
  if (!stop || typeof stop !== 'object') fail('INVALID_STOP', `stop[${index}] must be an object`);
  const rawPos = stop.offset ?? stop.position;
  const pos = Number(rawPos);
  if (!Number.isFinite(pos) || pos < 0 || pos > 1) {
    fail('INVALID_OFFSET', `stop[${index}] offset must be in 0..1, got ${rawPos}`);
  }
  return { offset: pos, color: parseColor(stop.color) };
}

export function normalizeStops(stops) {
  if (!Array.isArray(stops)) fail('INVALID_STOPS', 'stops must be an array');
  if (stops.length < MIN_STOPS || stops.length > MAX_STOPS) {
    fail('INVALID_STOP_COUNT', `stops must have ${MIN_STOPS}..${MAX_STOPS} entries, got ${stops.length}`);
  }
  const normalized = stops.map(normalizeStop);
  // Stable sort by offset; duplicate offsets collapse to the last one in input order.
  const sorted = normalized
    .map((s, i) => ({ ...s, i }))
    .sort((a, b) => a.offset - b.offset || a.i - b.i);
  const merged = [];
  for (const s of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && prev.offset === s.offset) merged[merged.length - 1] = { offset: s.offset, color: s.color };
    else merged.push({ offset: s.offset, color: s.color });
  }
  return merged;
}

function lerpColor(a, b, f) {
  const mix = (x, y) => x + (y - x) * f;
  return {
    r: Math.round(mix(a.r, b.r)),
    g: Math.round(mix(a.g, b.g)),
    b: Math.round(mix(a.b, b.b)),
    a: round(mix(a.a, b.a), 3),
  };
}

export function sampleAt(stops, t) {
  const list = normalizeStops(stops);
  const tn = Number(t);
  if (!Number.isFinite(tn)) fail('INVALID_POSITION', `t must be a finite number, got ${t}`);
  const p = clamp(tn, 0, 1);
  if (p <= list[0].offset) return { ...list[0].color };
  const last = list[list.length - 1];
  if (p >= last.offset) return { ...last.color };
  for (let i = 1; i < list.length; i++) {
    const hi = list[i];
    if (p <= hi.offset) {
      const lo = list[i - 1];
      const span = hi.offset - lo.offset;
      const f = span === 0 ? 0 : (p - lo.offset) / span;
      return lerpColor(lo.color, hi.color, f);
    }
  }
  return { ...last.color };
}

export const PRESETS = Object.freeze({
  sunset: { angle: 135, stops: [{ offset: 0, color: '#ff6a3d' }, { offset: 0.5, color: '#ff3d8b' }, { offset: 1, color: '#7b2ff7' }] },
  ocean: { angle: 90, stops: [{ offset: 0, color: '#00c6ff' }, { offset: 1, color: '#0072ff' }] },
  mono: { angle: 180, stops: [{ offset: 0, color: '#ffffff' }, { offset: 1, color: '#444444' }] },
  gold: { angle: 45, stops: [{ offset: 0, color: '#fff1b8' }, { offset: 0.5, color: '#ffb800' }, { offset: 1, color: '#a86b00' }] },
});

export function listPresets() {
  return Object.keys(PRESETS);
}

export function createGradientFill(input = {}) {
  const base = input.preset ? PRESETS[input.preset] : undefined;
  if (input.preset && !base) fail('UNKNOWN_PRESET', `unknown preset: ${input.preset}`);
  const stops = normalizeStops(input.stops ?? base?.stops ?? PRESETS.mono.stops);
  const angle = normalizeAngle(input.angle ?? base?.angle ?? 180);
  const config = { version: SCHEMA_VERSION, angle, stops };
  return {
    ...config,
    sample: (t) => sampleAt(stops, t),
    toCSS: () => `linear-gradient(${angle}deg, ${stops.map((s) => `${formatColor(s.color)} ${round(s.offset * 100, 2)}%`).join(', ')})`,
    toJSON: () => serializeGradientFill(config),
  };
}

export function applyRecipe(recipe = {}) {
  if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe)) fail('INVALID_RECIPE', 'recipe must be an object');
  const allowed = new Set(['preset', 'angle', 'stops']);
  for (const key of Object.keys(recipe)) {
    if (!allowed.has(key)) fail('UNKNOWN_RECIPE_KEY', `unknown recipe key: ${key}`);
  }
  return createGradientFill(recipe);
}

export function serializeGradientFill(config) {
  const fill = createGradientFill(config);
  return JSON.stringify({
    version: SCHEMA_VERSION,
    angle: fill.angle,
    stops: fill.stops.map((s) => ({ offset: round(s.offset, 4), color: formatColor(s.color) })),
  });
}

export function deserializeGradientFill(text) {
  if (typeof text !== 'string') fail('INVALID_SERIALIZED', 'serialized input must be a JSON string');
  let data;
  try { data = JSON.parse(text); } catch { fail('INVALID_JSON', 'serialized input is not valid JSON'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('INVALID_SERIALIZED', 'root must be an object');
  if (data.version !== SCHEMA_VERSION) fail('UNSUPPORTED_VERSION', `expected version ${SCHEMA_VERSION}, got ${data.version}`);
  return createGradientFill({ angle: data.angle, stops: data.stops });
}
