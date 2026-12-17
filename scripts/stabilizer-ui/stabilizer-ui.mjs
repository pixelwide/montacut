// 몬타컷 클립별 흔들림 보정 UI 순수 모듈 (DOM/브라우저 의존 없음)
// 상태·연산·직렬화만 제공한다. 크롭/변형/마스크 UI와 무관하게 보정 설정만 다룬다.

export const CROP_MODES = Object.freeze(['auto', 'fill', 'none']);
export const ANALYSIS_RESOLUTIONS = Object.freeze(['quarter', 'half', 'full']);
export const RANGES = Object.freeze({ strength: [0, 100], smoothness: [0, 100] });
export const PRESET_NAMES = Object.freeze(['light', 'standard', 'strong', 'walking']);
export const PRESETS = Object.freeze({
  light: Object.freeze({ strength: 25, smoothness: 30, cropMode: 'auto', rollingShutter: false, analysisResolution: 'half' }),
  standard: Object.freeze({ strength: 50, smoothness: 50, cropMode: 'auto', rollingShutter: false, analysisResolution: 'half' }),
  strong: Object.freeze({ strength: 80, smoothness: 70, cropMode: 'auto', rollingShutter: true, analysisResolution: 'half' }),
  walking: Object.freeze({ strength: 65, smoothness: 85, cropMode: 'fill', rollingShutter: true, analysisResolution: 'full' }),
});
export const DEFAULT_SETTINGS = Object.freeze({ ...PRESETS.standard, preset: 'standard' });
export const CROP_WARN_SCALE = 1.2;
export const MAX_CROP_SCALE = 2.5;
export class StabilizerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StabilizerError';
    this.code = code;
  }
}
const NUMERIC_FIELDS = ['strength', 'smoothness'];
const ENUM_FIELDS = { cropMode: CROP_MODES, analysisResolution: ANALYSIS_RESOLUTIONS };
const SETTING_KEYS = ['strength', 'smoothness', 'cropMode', 'rollingShutter', 'analysisResolution'];
const ALLOWED_KEYS = new Set([...SETTING_KEYS, 'preset']);
const clone = (s) => ({ ...s });
const round = (n, d = 4) => Number(n.toFixed(d));
function invalid(code, msg, strict) {
  if (strict) throw new StabilizerError(code, msg);
}

// 범위 클램프·타입/열거형 거부 규칙: strict=false면 기본값으로 대체, strict=true면 거부.
export function normalizeSettings(input, { strict = false } = {}) {
  if (input !== undefined && (input === null || typeof input !== 'object' || Array.isArray(input))) {
    invalid('INVALID_SETTINGS', 'settings must be an object', strict); input = {};
  }
  const src = input ?? {};
  if (strict) for (const k of Object.keys(src)) invalid('UNKNOWN_FIELD', `unknown field: ${k}`, !ALLOWED_KEYS.has(k));
  const out = {};
  for (const field of NUMERIC_FIELDS) {
    const [min, max] = RANGES[field];
    const v = src[field];
    if (v === undefined) out[field] = DEFAULT_SETTINGS[field];
    else if (typeof v !== 'number' || !Number.isFinite(v)) {
      invalid('INVALID_NUMBER', `${field} must be a finite number`, strict);
      out[field] = DEFAULT_SETTINGS[field];
    } else out[field] = Math.min(max, Math.max(min, v));
  }
  for (const [field, allowed] of Object.entries(ENUM_FIELDS)) {
    const v = src[field];
    if (v === undefined) out[field] = DEFAULT_SETTINGS[field];
    else if (allowed.includes(v)) out[field] = v;
    else {
      invalid('INVALID_ENUM', `${field} must be one of ${allowed.join(', ')}`, strict);
      out[field] = DEFAULT_SETTINGS[field];
    }
  }
  if (src.rollingShutter === undefined) out.rollingShutter = DEFAULT_SETTINGS.rollingShutter;
  else if (typeof src.rollingShutter === 'boolean') out.rollingShutter = src.rollingShutter;
  else {
    invalid('INVALID_BOOLEAN', 'rollingShutter must be boolean', strict);
    out.rollingShutter = DEFAULT_SETTINGS.rollingShutter;
  }
  const preset = src.preset;
  if (preset === undefined) out.preset = input === undefined ? DEFAULT_SETTINGS.preset : 'custom';
  else if (preset === 'custom' || PRESET_NAMES.includes(preset)) out.preset = preset;
  else { invalid('UNKNOWN_PRESET', `unknown preset: ${preset}`, strict); out.preset = 'custom'; }
  return out;
}

// 원시 입력 검증(클램프 전). 반환된 오류가 비면 유효.
export function validateSettings(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['settings must be an object'];
  for (const k of Object.keys(input)) if (!ALLOWED_KEYS.has(k)) errors.push(`unknown field: ${k}`);
  for (const field of NUMERIC_FIELDS) {
    const v = input[field], [min, max] = RANGES[field];
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)) errors.push(`${field} out of range`);
  }
  for (const [field, allowed] of Object.entries(ENUM_FIELDS)) {
    if (input[field] !== undefined && !allowed.includes(input[field])) errors.push(`${field} invalid`);
  }
  if (input.rollingShutter !== undefined && typeof input.rollingShutter !== 'boolean') errors.push('rollingShutter invalid');
  if (input.preset !== undefined && input.preset !== 'custom' && !PRESET_NAMES.includes(input.preset)) errors.push('preset invalid');
  return errors;
}

const restoreToken = (prev) => ({ type: 'settings/restore', settings: clone(prev) });

export function applyPreset(name, current = DEFAULT_SETTINGS) {
  if (!PRESET_NAMES.includes(name)) throw new StabilizerError('UNKNOWN_PRESET', `unknown preset: ${name}`);
  const prev = normalizeSettings(current);
  return { settings: normalizeSettings({ ...PRESETS[name], preset: name }, { strict: true }), inverse: restoreToken(prev) };
}

// 부분 패치. patch.preset으로 프리셋 적용+수동 조정을 한 번에 표현할 수 있다.
// 프리셋 값과 달라지는 순간 preset은 'custom'으로 표시된다.
export function patchSettings(current, patch, { strict = true } = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new StabilizerError('INVALID_PATCH', 'patch must be an object');
  const prev = normalizeSettings(current);
  const { preset, ...fields } = patch;
  let base = prev;
  if (preset !== undefined) {
    if (preset === 'custom') base = { ...prev, preset: 'custom' };
    else if (PRESET_NAMES.includes(preset)) base = normalizeSettings({ ...PRESETS[preset], preset }, { strict: true });
    else if (strict) throw new StabilizerError('UNKNOWN_PRESET', `unknown preset: ${preset}`);
    else base = { ...prev, preset: 'custom' };
  }
  if (strict) for (const k of Object.keys(fields)) {
    if (!ALLOWED_KEYS.has(k)) throw new StabilizerError('UNKNOWN_FIELD', `unknown field: ${k}`);
  }
  const next = normalizeSettings({ ...base, ...fields }, { strict });
  next.preset = SETTING_KEYS.some((k) => next[k] !== base[k]) ? 'custom' : base.preset;
  return { settings: next, inverse: restoreToken(prev) };
}

// 되돌리기: 변경 시 받은 inverse를 그대로 넘기면 직전 설정으로 복원.
export function applyInverse(inverse, { strict = true } = {}) {
  if (!inverse || inverse.type !== 'settings/restore' || !inverse.settings) throw new StabilizerError('INVALID_INVERSE', 'invalid inverse token');
  return normalizeSettings(inverse.settings, { strict });
}

export function serializeSettings(settings) {
  return JSON.stringify({ v: 1, ...normalizeSettings(settings) });
}

export function deserializeSettings(text, options = {}) {
  let data;
  try { data = JSON.parse(text); } catch { throw new StabilizerError('INVALID_JSON', 'invalid settings JSON'); }
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.v !== 1) throw new StabilizerError('INVALID_VERSION', 'unsupported settings format');
  const { v, ...rest } = data;
  return normalizeSettings(rest, options);
}

// ---- 분석 상태 기계: idle -> analyzing -> done|failed, 소스 변경 시 stale ----
export function createAnalysisState() {
  return { status: 'idle', progress: 0, error: null, sourceKey: null, analyzedKey: null };
}

export function startAnalysis(state, sourceKey) {
  const key = String(sourceKey ?? '');
  if (!key) throw new StabilizerError('INVALID_SOURCE', 'sourceKey required');
  return { ...state, status: 'analyzing', progress: 0, error: null, sourceKey: key };
}

export function updateAnalysisProgress(state, progress) {
  if (state.status !== 'analyzing') return state;
  if (typeof progress !== 'number' || !Number.isFinite(progress)) {
    throw new StabilizerError('INVALID_PROGRESS', 'progress must be a finite number');
  }
  return { ...state, progress: Math.min(1, Math.max(0, progress)) };
}

export function completeAnalysis(state) {
  if (state.status !== 'analyzing') return state;
  return { ...state, status: 'done', progress: 1, error: null, analyzedKey: state.sourceKey };
}

export function failAnalysis(state, message = 'analysis failed') {
  if (state.status !== 'analyzing') return state;
  return { ...state, status: 'failed', error: String(message) };
}

export function cancelAnalysis(state) {
  if (state.status !== 'analyzing') return state;
  if (!state.analyzedKey) return { ...state, status: 'idle', progress: 0, error: null };
  const same = state.analyzedKey === state.sourceKey;
  return { ...state, status: same ? 'done' : 'stale', progress: same ? 1 : 0, error: null };
}

// 원본 구간/속도가 바뀌면 호출. 이전 분석이 있으면 stale로 표시한다.
export function syncSource(state, sourceKey) {
  const key = String(sourceKey ?? '');
  if (!key) throw new StabilizerError('INVALID_SOURCE', 'sourceKey required');
  if (state.status === 'analyzing' && state.sourceKey === key) return state;
  if (state.analyzedKey === key) return { ...state, status: 'done', progress: 1, error: null, sourceKey: key };
  return { ...state, sourceKey: key, status: state.analyzedKey ? 'stale' : 'idle', progress: 0, error: null };
}

export function makeSourceKey({ start, end, speed = 1 } = {}) {
  for (const [k, v] of Object.entries({ start, end, speed })) {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new StabilizerError('INVALID_SOURCE', `${k} must be a finite number`);
    }
  }
  if (end < start) throw new StabilizerError('INVALID_SOURCE', 'end must be >= start');
  if (speed <= 0) throw new StabilizerError('INVALID_SOURCE', 'speed must be > 0');
  return `${start}:${end}@${speed}`;
}

// ---- 자동 크롭 배율 ----
// 샘플: { tx, ty } = 프레임 폭/높이 대비 정규화 이동, rot = 도(degree).
// 프레임 네 모서리가 출력 프레임을 모두 덮도록 하는 최소 확대 배율을 계산한다.
function requiredScaleForSample(sample) {
  const { tx = 0, ty = 0, rot = 0 } = sample;
  for (const [k, v] of Object.entries({ tx, ty, rot })) {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new StabilizerError('INVALID_SAMPLE', `${k} must be a finite number`);
    }
  }
  const r = (rot * Math.PI) / 180;
  const cos = Math.cos(r), sin = Math.sin(r);
  const wx = cos * tx + sin * ty;
  const wy = -sin * tx + cos * ty;
  let s = 1;
  for (const [cx, cy] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
    const vx = cos * cx + sin * cy;
    const vy = -sin * cx + cos * cy;
    for (const [v, w] of [[vx, wx], [vy, wy]]) {
      if (v === 0) continue;
      const denom = 0.5 - Math.sign(v) * w;
      if (denom <= 0) return Infinity;
      s = Math.max(s, Math.abs(v) / denom);
    }
  }
  return s;
}

export function resolutionLossPct(scale) {
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale < 1) return 0;
  return (1 - 1 / (scale * scale)) * 100;
}

export function computeAutoCrop(samples, { cropMode = 'auto', warnScale = CROP_WARN_SCALE, maxScale = MAX_CROP_SCALE } = {}) {
  if (!Array.isArray(samples)) throw new StabilizerError('INVALID_SAMPLES', 'samples must be an array');
  if (!CROP_MODES.includes(cropMode)) throw new StabilizerError('INVALID_CROP_MODE', `unknown cropMode: ${cropMode}`);
  if (typeof warnScale !== 'number' || !Number.isFinite(warnScale) || warnScale < 1 ||
      typeof maxScale !== 'number' || !Number.isFinite(maxScale) || maxScale < 1) {
    throw new StabilizerError('INVALID_SCALE_LIMIT', 'warnScale/maxScale must be >= 1');
  }
  let required = 1;
  for (const sample of samples) {
    if (!sample || typeof sample !== 'object') throw new StabilizerError('INVALID_SAMPLE', 'sample must be an object');
    required = Math.max(required, requiredScaleForSample(sample));
  }
  const capped = required > maxScale;
  const cappedScale = Math.min(required, maxScale);
  const scale = cropMode === 'auto' ? cappedScale : 1;
  return {
    cropMode,
    frameCount: samples.length,
    requiredScale: round(cappedScale),
    scale: round(scale),
    resolutionLossPct: round(resolutionLossPct(scale), 2),
    warning: required > warnScale,
    capped,
  };
}
