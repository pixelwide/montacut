// 몬타컷 샤픈·디테일 강도 UI 순수 모듈 (DOM 의존 없음)
// 강도(0~200) · 반경(0.1~5px) · 임계값(0~50) 정규화/프리셋/언샤프 마스크 근사/직렬화.

export const SHARPEN_FIELDS = Object.freeze(['intensity', 'radius', 'threshold']);
export const SETTINGS_VERSION = 1;

export const SHARPEN_LIMITS = Object.freeze({
  intensity: Object.freeze({ min: 0, max: 200, default: 100, step: 1 }),
  radius: Object.freeze({ min: 0.1, max: 5, default: 1, step: 0.1 }),
  threshold: Object.freeze({ min: 0, max: 50, default: 0, step: 1 }),
});

const PRESET_LIST = [
  { id: 'weak', label: '약', intensity: 50, radius: 0.8, threshold: 2 },
  { id: 'standard', label: '표준', intensity: 100, radius: 1.2, threshold: 1 },
  { id: 'strong', label: '강', intensity: 160, radius: 2, threshold: 0 },
];

export const SHARPEN_PRESETS = Object.freeze(
  Object.fromEntries(PRESET_LIST.map((p) => [p.id, Object.freeze({ ...p })])),
);

export const DEFAULT_SHARPEN = Object.freeze({
  intensity: SHARPEN_LIMITS.intensity.default,
  radius: SHARPEN_LIMITS.radius.default,
  threshold: SHARPEN_LIMITS.threshold.default,
});

const PIXEL_MIN = 0;
const PIXEL_MAX = 255;

const decimalsOf = (step) => (String(step).split('.')[1] || '').length;

function normalizeField(field, value) {
  const lim = SHARPEN_LIMITS[field];
  if (typeof value !== 'number' || !Number.isFinite(value)) return lim.default;
  const factor = 10 ** decimalsOf(lim.step);
  const rounded = Math.round(value * factor) / factor;
  return Math.min(lim.max, Math.max(lim.min, rounded));
}

function asRecord(input) {
  return input && typeof input === 'object' && !Array.isArray(input) ? input : {};
}

function pickDefined(obj) {
  const src = asRecord(obj);
  const out = {};
  for (const field of SHARPEN_FIELDS) {
    if (src[field] !== undefined) out[field] = src[field];
  }
  return out;
}

/** 범위 밖 값은 클램프, 숫자가 아니면 기본값으로 정규화한다. */
export function normalizeSettings(input = {}) {
  const src = asRecord(input);
  const out = {};
  for (const field of SHARPEN_FIELDS) out[field] = normalizeField(field, src[field]);
  return out;
}

/** 타입 오류(errors)와 클램프된 필드(clamped)를 함께 보고한다. */
export function validateSettings(input = {}) {
  const errors = [];
  const clamped = [];
  if (input !== undefined && (input === null || typeof input !== 'object' || Array.isArray(input))) {
    errors.push('설정은 객체여야 합니다');
  }
  const src = asRecord(input);
  for (const field of SHARPEN_FIELDS) {
    const v = src[field];
    if (v === undefined) continue;
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors.push(`${field}: 유한한 수가 아닙니다`);
      continue;
    }
    const lim = SHARPEN_LIMITS[field];
    if (v < lim.min || v > lim.max) clamped.push(field);
  }
  return { ok: errors.length === 0, errors, clamped, value: normalizeSettings(src) };
}

/** 영문 id(weak/standard/strong) 또는 한글 라벨(약/표준/강)로 프리셋을 찾는다. */
export function findPreset(name) {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  const key = trimmed.toLowerCase();
  return PRESET_LIST.find((p) => p.id === key || p.label === trimmed) ?? null;
}

/** 프리셋을 적용하고 overrides로 개별 필드를 덮어쓴다. 잘못된 이름은 RangeError. */
export function applyPreset(name, overrides = {}) {
  const preset = findPreset(name);
  if (!preset) throw new RangeError(`알 수 없는 샤픈 프리셋: ${String(name)}`);
  const base = { intensity: preset.intensity, radius: preset.radius, threshold: preset.threshold };
  return normalizeSettings({ ...base, ...pickDefined(overrides) });
}

/** { preset, intensity, radius, threshold } 레시피를 설정으로 해석한다. */
export function resolveSettings(input = {}) {
  const src = asRecord(input);
  if (src.preset !== undefined && src.preset !== null) {
    return applyPreset(src.preset, src);
  }
  return normalizeSettings(src);
}

const clampPixel = (v) => Math.min(PIXEL_MAX, Math.max(PIXEL_MIN, v));

function sharpenValue(original, blurred, intensity, threshold) {
  const diff = original - blurred;
  if (Math.abs(diff) < threshold) return clampPixel(Math.round(original));
  return clampPixel(Math.round(original + diff * (intensity / 100)));
}

/** 언샤프 마스크 근사: original + (original - blurred) * intensity/100, 0~255 클램프. */
export function sharpenPixel(original, blurred, settings = {}) {
  const { intensity, threshold } = normalizeSettings(settings);
  return sharpenValue(original, blurred, intensity, threshold);
}

/** 1D 박스 블러(가우시안 근사). radius는 픽셀 단위, 경계는 복제 처리. */
export function boxBlur1d(values, radius) {
  if (!Array.isArray(values)) throw new TypeError('값 배열이 필요합니다');
  const n = values.length;
  if (n === 0) return [];
  const half = Math.round(normalizeField('radius', radius));
  if (half === 0) return values.map((v) => clampPixel(Math.round(v)));
  const size = half * 2 + 1;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -half; k <= half; k++) {
      const idx = Math.min(n - 1, Math.max(0, i + k));
      sum += values[idx];
    }
    out[i] = sum / size;
  }
  return out;
}

/** 원본·블러 배열에서 픽셀별 샤픈 결과(정수, 0~255)를 만든다. */
export function sharpenPixels(originals, blurred, settings = {}) {
  if (!Array.isArray(originals) || !Array.isArray(blurred)) {
    throw new TypeError('원본과 블러 픽셀 배열이 필요합니다');
  }
  if (originals.length !== blurred.length) {
    throw new RangeError('원본과 블러 배열 길이가 다릅니다');
  }
  const { intensity, threshold } = normalizeSettings(settings);
  return originals.map((o, i) => sharpenValue(o, blurred[i], intensity, threshold));
}

/** 채널 배열 하나에 블러→샤픈 파이프라인을 적용한다. */
export function sharpenChannel(values, settings = {}) {
  if (!Array.isArray(values)) throw new TypeError('값 배열이 필요합니다');
  const s = normalizeSettings(settings);
  return sharpenPixels(values, boxBlur1d(values, s.radius), s);
}

/** 버전 포함 JSON 문자열로 직렬화한다. */
export function serializeSettings(settings = {}) {
  const s = normalizeSettings(settings);
  return JSON.stringify({ version: SETTINGS_VERSION, ...s });
}

/** JSON 문자열 또는 객체를 설정으로 복원한다. 범위 밖 값은 클램프된다. */
export function deserializeSettings(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      throw new SyntaxError('샤픈 설정 JSON을 해석할 수 없습니다');
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('샤픈 설정은 객체여야 합니다');
  }
  if (data.version !== undefined && data.version !== SETTINGS_VERSION) {
    throw new RangeError(`지원하지 않는 설정 버전: ${String(data.version)}`);
  }
  return normalizeSettings(data);
}
