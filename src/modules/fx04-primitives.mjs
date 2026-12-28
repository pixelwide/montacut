// @ts-nocheck
/**
 * FX04 P0-B old-TV / temporal primitive schemas and deterministic seeded
 * temporal helpers. Pure and DOM-free: shared by the editor UI, effect stack,
 * registry, API, and tests.
 */

const LABEL = (ko, en, ja) => Object.freeze({ ko, en, ja });

const WAVEFORM_OPTIONS = Object.freeze([
  Object.freeze({ value: 'sine', label: LABEL('사인', 'Sine', 'サイン') }),
  Object.freeze({ value: 'square', label: LABEL('사각', 'Square', '矩形') }),
  Object.freeze({ value: 'random', label: LABEL('랜덤', 'Random', 'ランダム') }),
]);

export const FX04_LAYER_TYPES = Object.freeze([
  'scanlines',
  'rgbShift',
  'colorBleed',
  'brightnessFlicker',
  'jitter',
  'pixelate',
]);

export const FX04_WAVEFORMS = Object.freeze(WAVEFORM_OPTIONS.map((o) => o.value));

/** Stable phase identifiers shared with engine/crates/montacut-media/src/fx04.rs. */
export const FX04_TEMPORAL_PHASE_IDS = Object.freeze({
  brightnessFlicker: 1,
  jitterX: 2,
  jitterY: 3,
});

export const FX04_PRIMITIVE_SCHEMAS = Object.freeze({
  scanlines: Object.freeze({
    label: LABEL('스캔라인', 'Scanlines', '走査線'),
    params: Object.freeze({
      spacing: { type: 'integer', min: 2, max: 16, step: 1, default: 4, label: LABEL('간격', 'Spacing', '間隔') },
      darkness: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.35, label: LABEL('어둡기', 'Darkness', '暗さ') },
      softness: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.25, label: LABEL('부드러움', 'Softness', 'やわらかさ') },
    }),
  }),
  rgbShift: Object.freeze({
    label: LABEL('RGB 시프트', 'RGB Shift', 'RGB シフト'),
    params: Object.freeze({
      redX: { type: 'integer', min: -50, max: 50, step: 1, default: 2, label: LABEL('빨강 X', 'Red X', '赤 X') },
      redY: { type: 'integer', min: -50, max: 50, step: 1, default: 0, label: LABEL('빨강 Y', 'Red Y', '赤 Y') },
      greenX: { type: 'integer', min: -50, max: 50, step: 1, default: 0, label: LABEL('초록 X', 'Green X', '緑 X') },
      greenY: { type: 'integer', min: -50, max: 50, step: 1, default: 0, label: LABEL('초록 Y', 'Green Y', '緑 Y') },
      blueX: { type: 'integer', min: -50, max: 50, step: 1, default: -2, label: LABEL('파랑 X', 'Blue X', '青 X') },
      blueY: { type: 'integer', min: -50, max: 50, step: 1, default: 0, label: LABEL('파랑 Y', 'Blue Y', '青 Y') },
    }),
  }),
  colorBleed: Object.freeze({
    label: LABEL('색번짐', 'Color Bleed', '色にじみ'),
    params: Object.freeze({
      blur: { type: 'number', min: 0, max: 12, step: 0.5, default: 4, label: LABEL('색번짐 흐림', 'Chroma blur', '色にじみぼかし') },
      delay: { type: 'integer', min: -24, max: 24, step: 1, default: 2, label: LABEL('색번짐 지연', 'Chroma delay', '色にじみ遅延') },
    }),
  }),
  brightnessFlicker: Object.freeze({
    label: LABEL('밝기 흔들림', 'Brightness Flicker', '明るさの揺れ'),
    params: Object.freeze({
      amount: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.15, label: LABEL('흔들림 강도', 'Flicker amount', '揺れの強さ') },
      frequency: { type: 'number', min: 0.1, max: 30, step: 0.1, default: 4, label: LABEL('주파수', 'Frequency', '周波数') },
      waveform: { type: 'enum', values: FX04_WAVEFORMS, options: WAVEFORM_OPTIONS, default: 'sine', label: LABEL('파형', 'Waveform', '波形') },
      seed: { type: 'integer', min: 0, max: 0xffffffff, step: 1, default: 1, label: LABEL('시드', 'Seed', 'シード') },
    }),
  }),
  jitter: Object.freeze({
    label: LABEL('지터', 'Jitter', 'ジッター'),
    params: Object.freeze({
      amplitudeX: { type: 'number', min: 0, max: 50, step: 0.5, default: 4, label: LABEL('X 진폭', 'X amplitude', 'X 振幅') },
      amplitudeY: { type: 'number', min: 0, max: 50, step: 0.5, default: 3, label: LABEL('Y 진폭', 'Y amplitude', 'Y 振幅') },
      frequency: { type: 'number', min: 0.1, max: 30, step: 0.1, default: 4, label: LABEL('주파수', 'Frequency', '周波数') },
      seed: { type: 'integer', min: 0, max: 0xffffffff, step: 1, default: 1, label: LABEL('시드', 'Seed', 'シード') },
    }),
  }),
  pixelate: Object.freeze({
    label: LABEL('픽셀화', 'Pixelate', 'ピクセル化'),
    params: Object.freeze({
      blockSize: { type: 'integer', min: 1, max: 64, step: 1, default: 8, label: LABEL('블록 크기', 'Block size', 'ブロックサイズ') },
    }),
  }),
});

export function fx04Schema(type) {
  return FX04_PRIMITIVE_SCHEMAS[type] ?? null;
}

export function fx04Label(type, locale = 'ko') {
  const labels = FX04_PRIMITIVE_SCHEMAS[type]?.label;
  return labels?.[locale] || labels?.ko || type;
}

export function fx04ParamLabel(type, key, locale = 'ko') {
  const labels = FX04_PRIMITIVE_SCHEMAS[type]?.params?.[key]?.label;
  return labels?.[locale] || labels?.ko || key;
}

export function isFx04LayerType(type) {
  return Object.hasOwn(FX04_PRIMITIVE_SCHEMAS, type);
}

export function fx04DefaultParams(type) {
  const schema = FX04_PRIMITIVE_SCHEMAS[type];
  if (!schema) return {};
  const out = {};
  for (const [key, spec] of Object.entries(schema.params)) {
    out[key] = spec.default;
  }
  return out;
}

function numOr(v, fallback) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

export function normalizeFx04Param(type, key, value) {
  const schema = FX04_PRIMITIVE_SCHEMAS[type]?.params?.[key];
  if (!schema) return value;
  if (schema.type === 'integer') {
    const n = Math.round(numOr(value, schema.default));
    return Math.max(schema.min, Math.min(schema.max, n));
  }
  if (schema.type === 'number') {
    const n = numOr(value, schema.default);
    return Math.max(schema.min, Math.min(schema.max, n));
  }
  if (schema.type === 'enum') {
    return schema.values.includes(value) ? value : schema.default;
  }
  if (schema.type === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (value === 1 || value === '1' || value === 'true' || value === 'on') return true;
    if (value === 0 || value === '0' || value === 'false' || value === 'off') return false;
    return schema.default;
  }
  return value;
}

export function normalizeFx04Params(type, params = {}) {
  const schema = FX04_PRIMITIVE_SCHEMAS[type];
  if (!schema) return { ...(params ?? {}) };
  const out = { ...(params ?? {}) };
  for (const [key, spec] of Object.entries(schema.params)) {
    if (out[key] !== undefined) out[key] = normalizeFx04Param(type, key, out[key]);
    else out[key] = spec.default;
  }
  return out;
}

function round6(v) {
  return Math.round(v * 1e6) / 1e6;
}

export function fx04SeededPhase(seed, phaseId) {
  const s = (Math.round(numOr(seed, 1)) >>> 0) % 65537;
  const frac = ((s * 0.61803398875 + phaseId * 0.27182818284) % 1 + 1) % 1;
  return frac * Math.PI * 2;
}

/**
 * Deterministic temporal value in [-1, 1] shared by preview tests and the
 * expression builder. Mirrors engine/crates/montacut-media/src/fx04.rs.
 */
export function fx04TemporalValue(seed, phaseId, frame, frequency, fps, waveform = 'sine') {
  const freq = round6(Math.max(0.1, Math.min(30, numOr(frequency, 4))));
  const rate = round6(numOr(fps, 30) > 0 ? numOr(fps, 30) : 30);
  const s = (Math.round(numOr(seed, 1)) >>> 0) % 65537;
  const rawPhase = fx04SeededPhase(seed, phaseId);
  const w = ((2 * Math.PI * freq * Number(frame)) / rate);
  if (waveform === 'square') return Math.sin(w + round6(rawPhase)) >= 0 ? 1 : -1;
  if (waveform === 'random') {
    const bucket = Math.floor((Number(frame) * freq) / rate);
    const seedTerm = round6(s * 0.017 + phaseId * 7.13);
    const arg = (bucket + seedTerm) * 12.9898;
    const frac = ((Math.abs(Math.sin(arg) * 43758.5453) % 1) + 1) % 1;
    return frac * 2 - 1;
  }
  return 0.6 * Math.sin(w + round6(rawPhase))
    + 0.3 * Math.sin(2 * w + round6(rawPhase * 0.7))
    + 0.1 * Math.sin(3 * w + round6(rawPhase * 1.3));
}

/** FFmpeg geq expression for the same seeded temporal value (uses N frames). */
export function fx04TemporalValueExpr(seed, phaseId, frequency, fps, waveform = 'sine', frameExpr = 'N') {
  const f6 = (v) => {
    const n = Number(v);
    return (Object.is(n, -0) ? 0 : n).toFixed(6);
  };
  const freq = Math.max(0.1, Math.min(30, numOr(frequency, 4)));
  const rate = numOr(fps, 30) > 0 ? numOr(fps, 30) : 30;
  const s = (Math.round(numOr(seed, 1)) >>> 0) % 65537;
  const rawPhase = fx04SeededPhase(seed, phaseId);
  const w = `(2*PI*${f6(freq)}*${frameExpr}/${f6(rate)})`;
  if (waveform === 'square') return `if(gte(sin(${w}+${f6(rawPhase)}),0),1,-1)`;
  if (waveform === 'random') {
    const bucket = `floor(${frameExpr}*${f6(freq)}/${f6(rate)})`;
    const seedTerm = f6(s * 0.017 + phaseId * 7.13);
    return `mod(abs(sin((${bucket}+${seedTerm})*12.9898)*43758.5453),1)*2-1`;
  }
  return `0.6*sin(${w}+${f6(rawPhase)})+0.3*sin(2*${w}+${f6(rawPhase * 0.7)})+0.1*sin(3*${w}+${f6(rawPhase * 1.3)})`;
}
