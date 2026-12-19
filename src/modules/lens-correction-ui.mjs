// 몬타컷 클립별 렌즈 왜곡·비네팅 보정 UI 순수 모듈 (DOM/브라우저 의존 없음)
// 상태·기하 계산·직렬화만 제공한다. 크롭/변형/마스크/흔들림 보정과 겹치지 않는다.
// 좌표계: 화면 중심 기준 정규화 좌표 x,y ∈ [-1,1] (모서리 반지름 = √2 → 정규화 r=1).
// centerX/centerY는 반프레임 기준 오프셋(0.5 = 프레임 폭의 25% 이동).
// 왜곡: source_r = r * (1 + k1*r^2 + k2*r^4). 비네팅 양수 = 모서리 밝게(보정), 음수 = 어둡게.

export const RANGES = Object.freeze({
  k1: [-0.5, 0.5], k2: [-0.3, 0.3],
  vignette: [-100, 100], midpoint: [0, 100], roundness: [-100, 100],
  centerX: [-0.5, 0.5], centerY: [-0.5, 0.5],
  cropScale: [1, 2],
});
export const PROFILE_NAMES = Object.freeze(['wideActionCam', 'smartphoneWide', 'standard', 'telephoto', 'custom']);
export const PROFILES = Object.freeze({
  wideActionCam: Object.freeze({ k1: 0.28, k2: 0.06, vignette: 20, midpoint: 55, roundness: 0 }),
  smartphoneWide: Object.freeze({ k1: 0.18, k2: 0.03, vignette: 12, midpoint: 50, roundness: 0 }),
  standard: Object.freeze({ k1: 0.05, k2: 0, vignette: 0, midpoint: 50, roundness: 0 }),
  telephoto: Object.freeze({ k1: -0.08, k2: 0.01, vignette: -8, midpoint: 60, roundness: 10 }),
  custom: Object.freeze({ k1: 0, k2: 0, vignette: 0, midpoint: 50, roundness: 0 }),
});
export const PROFILE_FIELDS = Object.freeze(['k1', 'k2', 'vignette', 'midpoint', 'roundness']);
export const DEFAULT_SETTINGS = Object.freeze({
  ...PROFILES.standard, centerX: 0, centerY: 0, autoCrop: true, cropScale: 1, profile: 'standard',
});
export const WARN_CROP_SCALE = 1.35;
export const MAX_CROP_SCALE = 2;

export class LensError extends Error {
  constructor(code, message) { super(message); this.name = 'LensError'; this.code = code; }
}

const SQRT2 = Math.SQRT2;
const NUMERIC_FIELDS = Object.keys(RANGES);
const ALLOWED_KEYS = new Set([...NUMERIC_FIELDS, 'autoCrop', 'profile']);
const clone = (s) => ({ ...s });
const round = (n, d = 4) => Number(n.toFixed(d));
const restoreToken = (prev) => ({ type: 'lens/restore', settings: clone(prev) });

// 범위 클램프·거부 규칙: strict=true는 잘못된 타입/열거형/미지 필드를 거부(범위는 클램프),
// strict=false는 기본값으로 대체한다.
export function normalizeSettings(input, { strict = false } = {}) {
  if (input !== undefined && (input === null || typeof input !== 'object' || Array.isArray(input))) {
    if (strict) throw new LensError('INVALID_SETTINGS', 'settings must be an object');
    input = {};
  }
  const src = input ?? {};
  if (strict) for (const k of Object.keys(src)) {
    if (!ALLOWED_KEYS.has(k)) throw new LensError('UNKNOWN_FIELD', `unknown field: ${k}`);
  }
  const out = {};
  for (const field of NUMERIC_FIELDS) {
    const [min, max] = RANGES[field];
    const v = src[field];
    if (v === undefined) out[field] = DEFAULT_SETTINGS[field];
    else if (typeof v !== 'number' || !Number.isFinite(v)) {
      if (strict) throw new LensError('INVALID_NUMBER', `${field} must be a finite number`);
      out[field] = DEFAULT_SETTINGS[field];
    } else out[field] = Math.min(max, Math.max(min, v));
  }
  if (src.autoCrop === undefined) out.autoCrop = DEFAULT_SETTINGS.autoCrop;
  else if (typeof src.autoCrop === 'boolean') out.autoCrop = src.autoCrop;
  else {
    if (strict) throw new LensError('INVALID_BOOLEAN', 'autoCrop must be boolean');
    out.autoCrop = DEFAULT_SETTINGS.autoCrop;
  }
  if (src.profile === undefined) out.profile = input === undefined ? DEFAULT_SETTINGS.profile : 'custom';
  else if (PROFILE_NAMES.includes(src.profile)) out.profile = src.profile;
  else {
    if (strict) throw new LensError('UNKNOWN_PROFILE', `unknown profile: ${src.profile}`);
    out.profile = 'custom';
  }
  return out;
}

export function validateSettings(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['settings must be an object'];
  for (const k of Object.keys(input)) if (!ALLOWED_KEYS.has(k)) errors.push(`unknown field: ${k}`);
  for (const field of NUMERIC_FIELDS) {
    const v = input[field], [min, max] = RANGES[field];
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)) errors.push(`${field} out of range`);
  }
  if (input.autoCrop !== undefined && typeof input.autoCrop !== 'boolean') errors.push('autoCrop invalid');
  if (input.profile !== undefined && !PROFILE_NAMES.includes(input.profile)) errors.push('profile invalid');
  return errors;
}

export function createInitialSettings() { return clone(DEFAULT_SETTINGS); }

export function applyProfile(current, name) {
  if (!PROFILE_NAMES.includes(name)) throw new LensError('UNKNOWN_PROFILE', `unknown profile: ${name}`);
  const prev = normalizeSettings(current);
  const next = normalizeSettings({ ...prev, ...PROFILES[name], profile: name }, { strict: true });
  return { settings: next, inverse: restoreToken(prev) };
}

// 부분 패치. patch.profile로 프로파일 적용+수동 조정을 한 번에 표현할 수 있다.
// 프로파일 값과 달라지는 순간 profile은 'custom'으로 표시된다.
export function patchSettings(current, patch, { strict = true } = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new LensError('INVALID_PATCH', 'patch must be an object');
  const prev = normalizeSettings(current);
  if (strict) for (const k of Object.keys(patch)) {
    if (!ALLOWED_KEYS.has(k)) throw new LensError('UNKNOWN_FIELD', `unknown field: ${k}`);
  }
  const { profile: profilePatch, ...fields } = patch;
  let base = prev;
  if (profilePatch !== undefined) {
    if (!PROFILE_NAMES.includes(profilePatch)) throw new LensError('UNKNOWN_PROFILE', `unknown profile: ${profilePatch}`);
    base = normalizeSettings({ ...prev, ...PROFILES[profilePatch], profile: profilePatch }, { strict: true });
  }
  const next = normalizeSettings({ ...base, ...fields, profile: base.profile }, { strict });
  if (PROFILE_FIELDS.some((f) => next[f] !== base[f])) next.profile = 'custom';
  else if (profilePatch !== undefined) next.profile = profilePatch;
  return { settings: next, inverse: restoreToken(prev) };
}

// 클립 간 프로파일 복사: source의 보정 설정 전체를 target 클립에 덮어쓴다.
export function copyProfile(target, source) {
  const prev = normalizeSettings(target);
  const next = normalizeSettings(source, { strict: true });
  return { settings: next, inverse: restoreToken(prev) };
}

export function resetSettings(current = DEFAULT_SETTINGS) {
  const prev = normalizeSettings(current);
  return { settings: clone(DEFAULT_SETTINGS), inverse: restoreToken(prev) };
}

export function applyInverse(inverse, { strict = true } = {}) {
  if (!inverse || inverse.type !== 'lens/restore' || !inverse.settings) {
    throw new LensError('INVALID_INVERSE', 'invalid inverse token');
  }
  return normalizeSettings(inverse.settings, { strict });
}

export function serializeSettings(settings) {
  return JSON.stringify({ v: 1, ...normalizeSettings(settings) });
}

export function deserializeSettings(text, options = {}) {
  let data;
  try { data = JSON.parse(text); } catch { throw new LensError('INVALID_JSON', 'invalid settings JSON'); }
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.v !== 1) {
    throw new LensError('INVALID_VERSION', 'unsupported settings format');
  }
  const { v, ...rest } = data;
  return normalizeSettings(rest, options);
}

// AI/레시피용 액션: {type:'profile',name} | {type:'patch',patch} | {type:'copy',from} | {type:'reset'}
export function applyAction(settings, action) {
  if (!action || typeof action !== 'object' || Array.isArray(action)) {
    throw new LensError('INVALID_ACTION', 'action must be an object');
  }
  switch (action.type) {
    case 'profile': return applyProfile(settings, action.name);
    case 'patch': return patchSettings(settings, action.patch, action.options);
    case 'copy': return copyProfile(settings, action.from);
    case 'reset': return resetSettings(settings);
    default: throw new LensError('UNKNOWN_ACTION', `unknown action: ${action.type}`);
  }
}

export function runRecipe(settings, actions) {
  if (!Array.isArray(actions)) throw new LensError('INVALID_ACTION', 'actions must be an array');
  let cur = normalizeSettings(settings);
  const inverses = [];
  for (const action of actions) {
    const res = applyAction(cur, action);
    cur = res.settings;
    inverses.push(res.inverse);
  }
  return { settings: cur, inverses };
}

// ---- 기하 계산 ----
export function distortionFactor(r, k1, k2) {
  const r2 = r * r;
  return 1 + k1 * r2 + k2 * r2 * r2;
}

// 비네팅 강도 곡선: r=0 중심, r=1 모서리. 반환값은 밝기 배율(1 = 변화 없음).
export function vignetteGain(r, { vignette = 0, midpoint = 50, roundness = 0 } = {}) {
  const rr = Math.min(1, Math.max(0, r));
  const r0 = (Math.min(100, Math.max(0, midpoint)) / 100) * 0.85;
  const p = 1 + ((Math.min(100, Math.max(-100, roundness)) + 100) / 100) * 2;
  const t = Math.min(1, Math.max(0, (rr - r0) / (1 - r0)));
  return 1 + (Math.min(100, Math.max(-100, vignette)) / 100) * Math.pow(t, p);
}

export function sampleVignetteCurve(settings, samples = 5) {
  if (!Number.isInteger(samples) || samples < 2 || samples > 65) {
    throw new LensError('INVALID_SAMPLES', 'samples must be an integer in 2..65');
  }
  const s = normalizeSettings(settings);
  const out = [];
  for (let i = 0; i < samples; i++) {
    const r = i / (samples - 1);
    out.push({ r: round(r, 3), gain: round(vignetteGain(r, s), 4) });
  }
  return out;
}

// 유효 화면 영역·필요 확대 배율·과보정 경고를 산출한다.
export function computeGeometry(settings) {
  const s = normalizeSettings(settings);
  let maxR = 0;
  for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    maxR = Math.max(maxR, Math.hypot(x - s.centerX, y - s.centerY) / SQRT2);
  }
  const N = 32;
  let maxSourceR = 0, minFactor = Infinity, monotonic = true, prev = 0;
  for (let i = 0; i <= N; i++) {
    const r = (maxR * i) / N;
    const factor = distortionFactor(r, s.k1, s.k2);
    const f = r * factor;
    if (f < prev - 1e-9) monotonic = false;
    prev = f;
    maxSourceR = Math.max(maxSourceR, f);
    minFactor = Math.min(minFactor, factor);
  }
  const requiredScale = Math.max(1, maxSourceR);
  const scale = s.autoCrop ? Math.min(MAX_CROP_SCALE, requiredScale) : s.cropScale;
  const warnings = [];
  if (!monotonic || minFactor <= 0) warnings.push('fold');
  if (maxSourceR > WARN_CROP_SCALE) warnings.push('over-crop');
  if (maxSourceR > MAX_CROP_SCALE) warnings.push('capped');
  if (maxSourceR > scale + 1e-9) warnings.push('black-border');
  return {
    maxRadius: round(maxR),
    edgeFactor: round(1 + s.k1 + s.k2),
    maxSourceRadius: round(maxSourceR),
    requiredScale: round(requiredScale),
    effectiveScale: round(scale),
    autoCrop: s.autoCrop,
    effectiveAreaPct: round(Math.min(1, maxSourceR / scale) ** 2 * 100, 2),
    monotonic,
    warnings,
    overcorrected: warnings.includes('fold') || warnings.includes('over-crop'),
  };
}
