// @ts-nocheck
/**
 * FX03 P0-A color/texture primitive schemas and deterministic parameter helpers.
 * Pure and DOM-free: shared by the editor UI, effect stack, API, and tests.
 */

const LABEL = (ko, en, ja) => Object.freeze({ ko, en, ja });

export const FX03_LAYER_TYPES = Object.freeze([
  'grain',
  'liftGammaGain',
  'curves',
  'halation',
  'glow',
  'vignette',
]);

export const FX03_DEFAULT_CURVE = Object.freeze([[0, 0], [0.5, 0.5], [1, 1]]);
export const FX03_IDENTITY_CURVE = Object.freeze([[0, 0], [1, 1]]);

export const FX03_PRIMITIVE_SCHEMAS = Object.freeze({
  grain: Object.freeze({
    label: LABEL('그레인', 'Grain', '粒子'),
    params: Object.freeze({
      strength: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.2, label: LABEL('강도', 'Strength', '強度') },
      size: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.35, label: LABEL('크기', 'Size', 'サイズ') },
      roughness: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.5, label: LABEL('거칠기', 'Roughness', '粗さ') },
      luma: { type: 'number', min: 0, max: 1, step: 0.01, default: 1, label: LABEL('휘도 비율', 'Luma amount', '輝度の量') },
      chroma: { type: 'number', min: 0, max: 1, step: 0.01, default: 0, label: LABEL('색도 비율', 'Chroma amount', '彩度の量') },
      seed: { type: 'integer', min: 0, max: 0xffffffff, step: 1, default: 1, label: LABEL('시드', 'Seed', 'シード') },
    }),
  }),
  liftGammaGain: Object.freeze({
    label: LABEL('리프트·감마·게인', 'Lift / Gamma / Gain', 'リフト・ガンマ・ゲイン'),
    params: Object.freeze({
      liftR: { type: 'number', min: -1, max: 1, step: 0.01, default: 0, label: LABEL('리프트 R', 'Lift R', 'リフト R') },
      liftG: { type: 'number', min: -1, max: 1, step: 0.01, default: 0, label: LABEL('리프트 G', 'Lift G', 'リフト G') },
      liftB: { type: 'number', min: -1, max: 1, step: 0.01, default: 0, label: LABEL('리프트 B', 'Lift B', 'リフト B') },
      gammaR: { type: 'number', min: 0.1, max: 3, step: 0.01, default: 1, label: LABEL('감마 R', 'Gamma R', 'ガンマ R') },
      gammaG: { type: 'number', min: 0.1, max: 3, step: 0.01, default: 1, label: LABEL('감마 G', 'Gamma G', 'ガンマ G') },
      gammaB: { type: 'number', min: 0.1, max: 3, step: 0.01, default: 1, label: LABEL('감마 B', 'Gamma B', 'ガンマ B') },
      gainR: { type: 'number', min: 0, max: 3, step: 0.01, default: 1, label: LABEL('게인 R', 'Gain R', 'ゲイン R') },
      gainG: { type: 'number', min: 0, max: 3, step: 0.01, default: 1, label: LABEL('게인 G', 'Gain G', 'ゲイン G') },
      gainB: { type: 'number', min: 0, max: 3, step: 0.01, default: 1, label: LABEL('게인 B', 'Gain B', 'ゲイン B') },
    }),
  }),
  curves: Object.freeze({
    label: LABEL('커브', 'Curves', 'カーブ'),
    params: Object.freeze({
      master: { type: 'points', min: 0, max: 1, default: FX03_DEFAULT_CURVE, label: LABEL('마스터 커브', 'Master curve', 'マスターカーブ') },
      red: { type: 'points', min: 0, max: 1, default: FX03_IDENTITY_CURVE, label: LABEL('레드 커브', 'Red curve', 'レッドカーブ') },
      green: { type: 'points', min: 0, max: 1, default: FX03_IDENTITY_CURVE, label: LABEL('그린 커브', 'Green curve', 'グリーンカーブ') },
      blue: { type: 'points', min: 0, max: 1, default: FX03_IDENTITY_CURVE, label: LABEL('블루 커브', 'Blue curve', 'ブルーカーブ') },
    }),
  }),
  halation: Object.freeze({
    label: LABEL('할레이션', 'Halation', 'ハレーション'),
    params: Object.freeze({
      threshold: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.65, label: LABEL('임계값', 'Threshold', 'しきい値') },
      radius: { type: 'number', min: 0, max: 100, step: 0.1, default: 12, label: LABEL('반경', 'Radius', '半径') },
      strength: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.35, label: LABEL('강도', 'Strength', '強度') },
      color: { type: 'color', default: '#ff5a2e', label: LABEL('색상', 'Color', '色') },
    }),
  }),
  glow: Object.freeze({
    label: LABEL('글로우', 'Glow', 'グロー'),
    params: Object.freeze({
      threshold: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.6, label: LABEL('임계값', 'Threshold', 'しきい値') },
      radius: { type: 'number', min: 0, max: 100, step: 0.1, default: 16, label: LABEL('반경', 'Radius', '半径') },
      strength: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.4, label: LABEL('강도', 'Strength', '強度') },
    }),
  }),
  vignette: Object.freeze({
    label: LABEL('비네트', 'Vignette', 'ビネット'),
    params: Object.freeze({
      amount: { type: 'number', min: 0, max: 1.5, step: 0.01, default: 0.5, label: LABEL('강도', 'Amount', '強度') },
      midpoint: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.5, label: LABEL('중심점', 'Midpoint', '中間点') },
      roundness: { type: 'number', min: -1, max: 1, step: 0.01, default: 0, label: LABEL('둥글기', 'Roundness', '丸み') },
      feather: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.5, label: LABEL('페더', 'Feather', 'フェザー') },
    }),
  }),
});

export function fx03Schema(type) {
  return FX03_PRIMITIVE_SCHEMAS[type] ?? null;
}

export function fx03Label(type, locale = 'ko') {
  const labels = FX03_PRIMITIVE_SCHEMAS[type]?.label;
  return labels?.[locale] || labels?.ko || type;
}

export function fx03ParamLabel(type, key, locale = 'ko') {
  const labels = FX03_PRIMITIVE_SCHEMAS[type]?.params?.[key]?.label;
  return labels?.[locale] || labels?.ko || key;
}

export function isFx03LayerType(type) {
  return Object.hasOwn(FX03_PRIMITIVE_SCHEMAS, type);
}

export function fx03DefaultParams(type) {
  const schema = FX03_PRIMITIVE_SCHEMAS[type];
  if (!schema) return {};
  const out = {};
  for (const [key, spec] of Object.entries(schema.params)) {
    out[key] = spec.type === 'points' ? spec.default.map((p) => [...p]) : spec.default;
  }
  return out;
}

export function formatCurveCoord(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return '0';
  const s = String(n);
  if (!/[eE]/.test(s)) return s;
  const [mantissa, expPart] = s.toLowerCase().split('e');
  const exp = Number(expPart);
  const sign = mantissa.startsWith('-') ? '-' : '';
  const body = sign ? mantissa.slice(1) : mantissa;
  const dot = body.indexOf('.');
  const pointIndex = dot === -1 ? body.length : dot;
  const digits = body.replace('.', '');
  const decimalPos = pointIndex + exp;
  if (decimalPos <= 0) return `${sign}0.${'0'.repeat(-decimalPos)}${digits}`;
  if (decimalPos >= digits.length) return `${sign}${digits}${'0'.repeat(decimalPos - digits.length)}`;
  return `${sign}${digits.slice(0, decimalPos)}.${digits.slice(decimalPos)}`;
}

export function normalizeCurvePoints(raw, fallback = FX03_IDENTITY_CURVE) {
  let points = raw;
  if (typeof points === 'string') {
    points = points.trim().split(/\s+/).filter(Boolean).map((pair) => pair.split('/').map(Number));
  } else if (Array.isArray(points)) {
    points = points.map((p) => Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number(p?.x), Number(p?.y)]);
  } else {
    points = fallback;
  }
  const cleaned = [];
  for (const pair of Array.isArray(points) ? points : []) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const x = Math.max(0, Math.min(1, Number(pair[0])));
    const y = Math.max(0, Math.min(1, Number(pair[1])));
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    cleaned.push([x, y]);
  }
  cleaned.sort((a, b) => a[0] - b[0]);
  const dedup = [];
  for (const p of cleaned) {
    if (dedup.length && Math.abs(dedup[dedup.length - 1][0] - p[0]) < 1e-9) dedup[dedup.length - 1] = p;
    else dedup.push(p);
  }
  if (dedup.length === 0) return fallback.map((p) => [...p]);
  if (dedup.length === 1) return dedup;
  return dedup;
}

export function normalizeHexColor(raw, fallback = '#ff5a2e') {
  const s = String(raw ?? '').trim();
  const m = /^#?([0-9a-fA-F]{6})$/.exec(s);
  if (!m) return fallback;
  return `#${m[1].toLowerCase()}`;
}

export function parseHexColor(raw, fallback = [1, 0.353, 0.18]) {
  const s = normalizeHexColor(raw, '');
  if (!s) return fallback;
  const n = Number.parseInt(s.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function numOr(v, fallback) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

export function normalizeFx03Param(type, key, value) {
  const schema = FX03_PRIMITIVE_SCHEMAS[type]?.params?.[key];
  if (!schema) return value;
  if (schema.type === 'points') return normalizeCurvePoints(value, schema.default);
  if (schema.type === 'color') return normalizeHexColor(value, schema.default);
  if (schema.type === 'integer') {
    const n = Math.round(numOr(value, schema.default));
    return Math.max(schema.min, Math.min(schema.max, n));
  }
  if (schema.type === 'number') {
    const n = numOr(value, schema.default);
    return Math.max(schema.min, Math.min(schema.max, n));
  }
  return value;
}

export function normalizeFx03Params(type, params = {}) {
  const schema = FX03_PRIMITIVE_SCHEMAS[type];
  if (!schema) return { ...(params ?? {}) };
  const out = { ...(params ?? {}) };
  for (const [key, spec] of Object.entries(schema.params)) {
    if (out[key] !== undefined) out[key] = normalizeFx03Param(type, key, out[key]);
    else if (spec.type !== 'points') out[key] = spec.default;
    else if (type !== 'curves') out[key] = spec.default.map((p) => [...p]);
  }
  if (type === 'curves') {
    out.master = normalizeCurvePoints(out.master, FX03_DEFAULT_CURVE);
    out.red = normalizeCurvePoints(out.red, FX03_IDENTITY_CURVE);
    out.green = normalizeCurvePoints(out.green, FX03_IDENTITY_CURVE);
    out.blue = normalizeCurvePoints(out.blue, FX03_IDENTITY_CURVE);
  }
  if (type === 'grain') {
    const seedDefault = FX03_PRIMITIVE_SCHEMAS.grain.params.seed.default;
    out.seed = Math.round(numOr(out.seed, seedDefault)) >>> 0;
  }
  return out;
}
