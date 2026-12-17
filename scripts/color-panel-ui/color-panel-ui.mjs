/**
 * 몬타컷 색보정 패널 UI 순수 모듈 (DOM 의존 없음, 외부 의존성 없음, Node >= 20 ESM)
 *
 * - 보정 파라미터 모델(범위/기본값/클램프·거부, 클립별·전체 적용 범위)
 * - 프리셋 연산(적용·저장 이름 검증·초기화·부분 초기화·차이/수정됨 판정)
 * - 슬라이더·수치 입력 동기화(값↔위치, 미세 조정, 더블클릭 초기화, 키보드 증감)
 * - 전/후 비교·바이패스 상태(모드 토글, 분할 위치 0~1 검증, 라벨/렌더 적용 판정)
 *
 * 모든 함수는 불변(입력 state/params 를 수정하지 않음)이며, 반환 state 는 JSON 직렬화 가능하다.
 * AI/API 호출자는 UI 와 동일한 함수에 JSON 인자를 그대로 넘기면 된다.
 */

/* ------------------------------------------------------------------ */
/* 공통 유틸                                                            */
/* ------------------------------------------------------------------ */

const EPSILON = 1e-9;
const VALUE_DECIMALS = 2;
const POSITION_DECIMALS = 4;

function roundTo(value, decimals = VALUE_DECIMALS) {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function copyParams(params) {
  const out = {};
  for (const key of PARAM_KEYS) out[key] = params[key];
  return out;
}

/* ------------------------------------------------------------------ */
/* 1. 파라미터 모델                                                     */
/* ------------------------------------------------------------------ */

/** 색보정 파라미터 키(고정 순서). */
export const PARAM_KEYS = Object.freeze([
  'exposure',
  'contrast',
  'saturation',
  'temperature',
  'tint',
  'highlights',
  'shadows',
]);

/** 파라미터별 한국어 라벨. */
export const PARAM_LABELS = Object.freeze({
  exposure: '노출',
  contrast: '대비',
  saturation: '채도',
  temperature: '색온도',
  tint: '틴트',
  highlights: '하이라이트',
  shadows: '그림자',
});

/** 파라미터별 허용 범위(양 끝 포함)와 기본값/스텝. */
export const PARAM_SPECS = Object.freeze({
  exposure: Object.freeze({
    key: 'exposure',
    label: '노출',
    min: -2,
    max: 2,
    default: 0,
    step: 0.1,
    fineStep: 0.01,
    unit: 'EV',
    decimals: 2,
  }),
  contrast: Object.freeze({
    key: 'contrast',
    label: '대비',
    min: -100,
    max: 100,
    default: 0,
    step: 1,
    fineStep: 0.1,
    unit: '',
    decimals: 2,
  }),
  saturation: Object.freeze({
    key: 'saturation',
    label: '채도',
    min: -100,
    max: 100,
    default: 0,
    step: 1,
    fineStep: 0.1,
    unit: '',
    decimals: 2,
  }),
  temperature: Object.freeze({
    key: 'temperature',
    label: '색온도',
    min: -100,
    max: 100,
    default: 0,
    step: 1,
    fineStep: 0.1,
    unit: '',
    decimals: 2,
  }),
  tint: Object.freeze({
    key: 'tint',
    label: '틴트',
    min: -100,
    max: 100,
    default: 0,
    step: 1,
    fineStep: 0.1,
    unit: '',
    decimals: 2,
  }),
  highlights: Object.freeze({
    key: 'highlights',
    label: '하이라이트',
    min: -100,
    max: 100,
    default: 0,
    step: 1,
    fineStep: 0.1,
    unit: '',
    decimals: 2,
  }),
  shadows: Object.freeze({
    key: 'shadows',
    label: '그림자',
    min: -100,
    max: 100,
    default: 0,
    step: 1,
    fineStep: 0.1,
    unit: '',
    decimals: 2,
  }),
});

/** 파라미터별 허용 범위. */
export const PARAM_RANGES = Object.freeze(
  Object.fromEntries(
    PARAM_KEYS.map((k) => [k, Object.freeze({ min: PARAM_SPECS[k].min, max: PARAM_SPECS[k].max })]),
  ),
);

/** 파라미터별 기본값(중립). */
export const PARAM_DEFAULTS = Object.freeze(
  Object.fromEntries(PARAM_KEYS.map((k) => [k, PARAM_SPECS[k].default])),
);

/** 이유 코드. */
export const REASONS = Object.freeze({
  UNKNOWN_PARAM: 'unknown-param',
  INVALID_VALUE: 'invalid-value',
  OUT_OF_RANGE: 'out-of-range',
  NO_CLIP_SELECTED: 'no-clip-selected',
  INVALID_SCOPE: 'invalid-scope',
  PRESET_NOT_FOUND: 'preset-not-found',
  NO_ACTIVE_PRESET: 'no-active-preset',
  EMPTY_NAME: 'empty-name',
  TOO_LONG: 'too-long',
  INVALID_CHAR: 'invalid-char',
  DUPLICATE_NAME: 'duplicate-name',
  INVALID_MODE: 'invalid-mode',
  UNHANDLED_KEY: 'unhandled-key',
});

export const SCOPES = Object.freeze(['clip', 'global']);
export const MAX_PRESET_NAME_LENGTH = 24;

/** 중립 파라미터 복사본을 만든다. */
export function defaultParams() {
  return copyParams(PARAM_DEFAULTS);
}

/** 파라미터 키 유효성. */
export function isParamKey(key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(PARAM_SPECS, key);
}

/**
 * 단일 파라미터 값 검증.
 * mode='clamp'(기본): 범위 밖은 경계로 클램프하고 clamped=true.
 * mode='reject': 범위 밖은 ok=false, reason='out-of-range'.
 * 비숫자/비유한 값, 알 수 없는 키는 항상 거부.
 */
export function validateParam(key, value, { mode = 'clamp' } = {}) {
  if (!isParamKey(key)) {
    return { ok: false, value: null, clamped: false, reason: REASONS.UNKNOWN_PARAM };
  }
  if (!isFiniteNumber(value)) {
    return { ok: false, value: null, clamped: false, reason: REASONS.INVALID_VALUE };
  }
  const spec = PARAM_SPECS[key];
  const outOfRange = value < spec.min || value > spec.max;
  if (outOfRange && mode === 'reject') {
    return { ok: false, value: null, clamped: false, reason: REASONS.OUT_OF_RANGE };
  }
  const clampedValue = Math.min(spec.max, Math.max(spec.min, value));
  const rounded = Math.min(spec.max, Math.max(spec.min, roundTo(clampedValue, spec.decimals)));
  return { ok: true, value: rounded, clamped: outOfRange, reason: null };
}

/** 클램프 전용 별칭(항상 clamp 모드). */
export function clampParam(key, value) {
  return validateParam(key, value, { mode: 'clamp' });
}

/** 파라미터 객체 전체를 정규화(누락 키는 기본값, 알 수 없는 키는 무시). */
export function normalizeParams(input, { mode = 'clamp' } = {}) {
  const params = defaultParams();
  const issues = [];
  const source = isPlainObject(input) ? input : {};
  for (const key of PARAM_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    const res = validateParam(key, source[key], { mode });
    if (res.ok) {
      params[key] = res.value;
    } else {
      issues.push({ key, value: source[key], reason: res.reason });
    }
  }
  return { ok: issues.length === 0, params, issues };
}

/** 현재 파라미터가 중립(기본값)인지 여부. */
export function isNeutralParams(params) {
  if (!isPlainObject(params)) return false;
  for (const key of PARAM_KEYS) {
    const v = params[key];
    if (!isFiniteNumber(v) || Math.abs(v - PARAM_DEFAULTS[key]) > EPSILON) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* 2. 패널 상태(범위/프리셋/현재값)                                     */
/* ------------------------------------------------------------------ */

/** 기본 프리셋(모두 허용 범위 내). */
export const BUILTIN_PRESETS = Object.freeze([
  Object.freeze({
    id: 'neutral',
    name: '중립',
    builtin: true,
    params: Object.freeze({ ...PARAM_DEFAULTS }),
  }),
  Object.freeze({
    id: 'warm',
    name: '따뜻하게',
    builtin: true,
    params: Object.freeze({
      exposure: 0.15,
      contrast: 8,
      saturation: 10,
      temperature: 25,
      tint: 5,
      highlights: -5,
      shadows: 10,
    }),
  }),
  Object.freeze({
    id: 'cool',
    name: '차갑게',
    builtin: true,
    params: Object.freeze({
      exposure: 0,
      contrast: 5,
      saturation: -5,
      temperature: -25,
      tint: -3,
      highlights: 0,
      shadows: 0,
    }),
  }),
  Object.freeze({
    id: 'cinematic',
    name: '시네마틱',
    builtin: true,
    params: Object.freeze({
      exposure: -0.1,
      contrast: 18,
      saturation: -12,
      temperature: -8,
      tint: 4,
      highlights: -15,
      shadows: 18,
    }),
  }),
  Object.freeze({
    id: 'vivid',
    name: '선명하게',
    builtin: true,
    params: Object.freeze({
      exposure: 0.1,
      contrast: 15,
      saturation: 30,
      temperature: 5,
      tint: 0,
      highlights: 5,
      shadows: -5,
    }),
  }),
  Object.freeze({
    id: 'film',
    name: '필름',
    builtin: true,
    params: Object.freeze({
      exposure: 0.05,
      contrast: -5,
      saturation: -8,
      temperature: 10,
      tint: 3,
      highlights: -20,
      shadows: 15,
    }),
  }),
  Object.freeze({
    id: 'mono',
    name: '모노',
    builtin: true,
    params: Object.freeze({
      exposure: 0,
      contrast: 12,
      saturation: -100,
      temperature: 0,
      tint: 0,
      highlights: 0,
      shadows: 0,
    }),
  }),
]);

function copyPreset(preset) {
  return {
    id: preset.id,
    name: preset.name,
    builtin: Boolean(preset.builtin),
    params: copyParams(normalizeParams(preset.params).params),
  };
}

/**
 * 패널 상태 생성.
 * options: { scope='clip', clipId=null, global?, clips?, presets?, activePresetId=null }
 * - state.global: 전체 적용 파라미터
 * - state.clips: { [clipId]: params } 클립별 파라미터
 * - state.scope: 현재 편집 대상 범위('clip' | 'global')
 * - state.presets: 내장 + 사용자 프리셋 목록
 */
export function createPanelState(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const scope = SCOPES.includes(opts.scope) ? opts.scope : 'clip';
  let clipId = typeof opts.clipId === 'string' && opts.clipId.length > 0 ? opts.clipId : null;

  const global = normalizeParams(opts.global).params;

  const clips = {};
  if (isPlainObject(opts.clips)) {
    for (const [id, params] of Object.entries(opts.clips)) {
      if (typeof id !== 'string' || id.length === 0) continue;
      clips[id] = normalizeParams(params).params;
    }
  }
  if (scope === 'clip' && clipId && !clips[clipId]) {
    clips[clipId] = defaultParams();
  }

  const presets = BUILTIN_PRESETS.map(copyPreset);
  if (Array.isArray(opts.presets)) {
    for (const preset of opts.presets) {
      if (!isPlainObject(preset)) continue;
      if (typeof preset.id !== 'string' || preset.id.length === 0) continue;
      if (typeof preset.name !== 'string' || preset.name.length === 0) continue;
      if (presets.some((p) => p.id === preset.id)) continue;
      presets.push(copyPreset(preset));
    }
  }

  let activePresetId = typeof opts.activePresetId === 'string' ? opts.activePresetId : null;
  if (activePresetId && !presets.some((p) => p.id === activePresetId)) activePresetId = null;

  return {
    scope,
    clipId: scope === 'clip' ? clipId : clipId,
    global,
    clips,
    presets,
    activePresetId,
  };
}

function targetError(state) {
  if (!isPlainObject(state)) return { ok: false, reason: REASONS.INVALID_VALUE };
  if (state.scope !== 'clip' && state.scope !== 'global') {
    return { ok: false, reason: REASONS.INVALID_SCOPE };
  }
  if (state.scope === 'clip' && (typeof state.clipId !== 'string' || state.clipId.length === 0)) {
    return { ok: false, reason: REASONS.NO_CLIP_SELECTED };
  }
  return null;
}

/** 현재 편집 대상의 파라미터 복사본. 대상이 없으면 기본값. */
export function getCurrentParams(state) {
  if (!isPlainObject(state)) return defaultParams();
  if (state.scope === 'global') return copyParams(state.global);
  if (state.scope === 'clip' && state.clipId && state.clips && state.clips[state.clipId]) {
    return copyParams(state.clips[state.clipId]);
  }
  return defaultParams();
}

function withTargetParams(state, nextParams) {
  if (state.scope === 'global') {
    return { ...state, global: copyParams(nextParams) };
  }
  return {
    ...state,
    clips: { ...state.clips, [state.clipId]: copyParams(nextParams) },
  };
}

/** 적용 범위/클립 선택. scope='clip' 이면 clipId 가 필요하고 없으면 새로 등록한다. */
export function selectScope(state, scope, { clipId } = {}) {
  if (!SCOPES.includes(scope)) {
    return { ok: false, state, reason: REASONS.INVALID_SCOPE };
  }
  if (scope === 'global') {
    return { ok: true, state: { ...state, scope: 'global' }, scope: 'global', clipId: state.clipId ?? null };
  }
  const nextClipId =
    typeof clipId === 'string' && clipId.length > 0
      ? clipId
      : typeof state.clipId === 'string' && state.clipId.length > 0
        ? state.clipId
        : null;
  if (!nextClipId) {
    return { ok: false, state, reason: REASONS.NO_CLIP_SELECTED };
  }
  const clips = { ...state.clips };
  if (!clips[nextClipId]) clips[nextClipId] = defaultParams();
  return {
    ok: true,
    state: { ...state, scope: 'clip', clipId: nextClipId, clips },
    scope: 'clip',
    clipId: nextClipId,
  };
}

/** 클립 선택(범위도 clip 으로 전환). */
export function selectClip(state, clipId) {
  return selectScope(state, 'clip', { clipId });
}

/** 단일 파라미터 설정. 기본은 클램프, { mode:'reject' } 로 범위 밖 거부. */
export function setParam(state, key, value, { mode = 'clamp' } = {}) {
  const err = targetError(state);
  if (err) return { ok: false, state, value: null, clamped: false, reason: err.reason };
  const res = validateParam(key, value, { mode });
  if (!res.ok) {
    return { ok: false, state, value: null, clamped: false, reason: res.reason };
  }
  const current = getCurrentParams(state);
  current[key] = res.value;
  const nextState = withTargetParams(state, current);
  return {
    ok: true,
    state: nextState,
    value: res.value,
    clamped: res.clamped,
    reason: null,
    position: valueToSlider(key, res.value).position,
  };
}

/** 여러 파라미터 일괄 설정(전부 유효할 때만 반영). */
export function setParams(state, patch, { mode = 'clamp' } = {}) {
  const err = targetError(state);
  if (err) return { ok: false, state, errors: [{ reason: err.reason }], reason: err.reason };
  if (!isPlainObject(patch)) {
    return {
      ok: false,
      state,
      errors: [{ reason: REASONS.INVALID_VALUE }],
      reason: REASONS.INVALID_VALUE,
    };
  }
  const current = getCurrentParams(state);
  const errors = [];
  const applied = [];
  for (const [key, value] of Object.entries(patch)) {
    const res = validateParam(key, value, { mode });
    if (!res.ok) {
      errors.push({ key, value, reason: res.reason });
      continue;
    }
    current[key] = res.value;
    applied.push({ key, value: res.value, clamped: res.clamped });
  }
  if (errors.length > 0) {
    return { ok: false, state, errors, reason: errors[0].reason };
  }
  return { ok: true, state: withTargetParams(state, current), applied, errors: [] };
}

/** 현재 대상 파라미터를 전체(global)에 복사. */
export function applyCurrentToGlobal(state) {
  const err = targetError(state);
  if (err) return { ok: false, state, reason: err.reason };
  const params = getCurrentParams(state);
  return { ok: true, state: { ...state, global: params }, params, appliedTo: 'global' };
}

/** 현재 대상 파라미터를 모든 기존 클립에 복사. */
export function applyCurrentToAllClips(state) {
  const err = targetError(state);
  if (err) return { ok: false, state, reason: err.reason };
  const params = getCurrentParams(state);
  const clips = {};
  for (const id of Object.keys(state.clips)) clips[id] = copyParams(params);
  return {
    ok: true,
    state: { ...state, clips },
    params,
    appliedTo: 'all-clips',
    clipIds: Object.keys(clips),
  };
}

/**
 * 클립의 실효 파라미터.
 * 클립별 값이 있으면 클립 값, 없으면 전체(global) 값을 사용한다.
 */
export function resolveEffectiveParams(state, clipId) {
  if (!isPlainObject(state)) {
    return { ok: false, params: defaultParams(), source: null, reason: REASONS.INVALID_VALUE };
  }
  if (typeof clipId === 'string' && clipId.length > 0 && state.clips && state.clips[clipId]) {
    return { ok: true, params: copyParams(state.clips[clipId]), source: 'clip', reason: null };
  }
  return { ok: true, params: copyParams(state.global), source: 'global', reason: null };
}

/* ------------------------------------------------------------------ */
/* 3. 프리셋 연산                                                       */
/* ------------------------------------------------------------------ */

/** 프리셋 이름 검증(공백 제거 후 1~24자, 제어/예약 문자 금지). */
export function validatePresetName(name) {
  if (typeof name !== 'string') {
    return { ok: false, name: null, reason: REASONS.INVALID_VALUE };
  }
  const trimmed = name.trim();
  if (trimmed.length === 0) return { ok: false, name: null, reason: REASONS.EMPTY_NAME };
  if (trimmed.length > MAX_PRESET_NAME_LENGTH) {
    return { ok: false, name: trimmed, reason: REASONS.TOO_LONG };
  }
  // 제어 문자 및 파일/경로 예약 문자 금지
  if (/[\u0000-\u001f\u007f/\\:*?"<>|]/.test(trimmed)) {
    return { ok: false, name: trimmed, reason: REASONS.INVALID_CHAR };
  }
  return { ok: true, name: trimmed, reason: null };
}

function findPreset(state, idOrName) {
  if (!isPlainObject(state) || !Array.isArray(state.presets)) return null;
  if (typeof idOrName !== 'string') return null;
  const exactId = state.presets.find((p) => p.id === idOrName);
  if (exactId) return exactId;
  const needle = idOrName.trim().toLowerCase();
  return state.presets.find((p) => p.name.trim().toLowerCase() === needle) ?? null;
}

/** 프리셋 조회(id 또는 이름, 대소문자 무시). */
export function getPreset(state, idOrName) {
  const found = findPreset(state, idOrName);
  return found ? copyPreset(found) : null;
}

/** 프리셋 이름 사용 가능 여부. */
export function isPresetNameAvailable(state, name) {
  const valid = validatePresetName(name);
  if (!valid.ok) return { ok: false, available: false, existingId: null, reason: valid.reason };
  const existing = findPreset(state, valid.name);
  return {
    ok: true,
    available: !existing,
    existingId: existing ? existing.id : null,
    reason: existing ? REASONS.DUPLICATE_NAME : null,
  };
}

/** 프리셋을 현재 편집 대상에 적용. */
export function applyPreset(state, idOrName) {
  const err = targetError(state);
  if (err) return { ok: false, state, reason: err.reason };
  const preset = findPreset(state, idOrName);
  if (!preset) return { ok: false, state, reason: REASONS.PRESET_NOT_FOUND };
  const params = copyParams(preset.params);
  const nextState = { ...withTargetParams(state, params), activePresetId: preset.id };
  return { ok: true, state: nextState, preset: copyPreset(preset), params, reason: null };
}

/**
 * 현재 값을 새 프리셋으로 저장.
 * - 이름 검증 실패: EMPTY_NAME / TOO_LONG / INVALID_CHAR / INVALID_VALUE
 * - 중복(대소문자 무시): overwrite=false 면 DUPLICATE_NAME, overwrite=true 면 기존 항목 갱신
 */
export function savePreset(state, name, { overwrite = false } = {}) {
  const err = targetError(state);
  if (err) return { ok: false, state, preset: null, reason: err.reason };
  const valid = validatePresetName(name);
  if (!valid.ok) return { ok: false, state, preset: null, reason: valid.reason };

  const params = getCurrentParams(state);
  const existing = findPreset(state, valid.name);

  if (existing && !overwrite) {
    return { ok: false, state, preset: null, existingId: existing.id, reason: REASONS.DUPLICATE_NAME };
  }

  if (existing) {
    const updated = {
      id: existing.id,
      name: existing.name,
      builtin: Boolean(existing.builtin),
      params,
    };
    const presets = state.presets.map((p) => (p.id === existing.id ? updated : p));
    return {
      ok: true,
      state: { ...state, presets },
      preset: copyPreset(updated),
      overwritten: true,
      reason: null,
    };
  }

  let counter = 1;
  const usedIds = new Set(state.presets.map((p) => p.id));
  while (usedIds.has(`custom-${counter}`)) counter += 1;
  const created = { id: `custom-${counter}`, name: valid.name, builtin: false, params };
  const presets = [...state.presets, created];
  return {
    ok: true,
    state: { ...state, presets },
    preset: copyPreset(created),
    overwritten: false,
    reason: null,
  };
}

/** 현재 편집 대상을 기본값으로 전체 초기화. */
export function resetAll(state) {
  const err = targetError(state);
  if (err) return { ok: false, state, params: defaultParams(), reason: err.reason };
  const params = defaultParams();
  const nextState = { ...withTargetParams(state, params), activePresetId: null };
  return { ok: true, state: nextState, params, reason: null };
}

/** 단일 파라미터를 기본값으로 초기화. */
export function resetParam(state, key) {
  const err = targetError(state);
  if (err) return { ok: false, state, value: null, reason: err.reason };
  if (!isParamKey(key)) return { ok: false, state, value: null, reason: REASONS.UNKNOWN_PARAM };
  const current = getCurrentParams(state);
  current[key] = PARAM_DEFAULTS[key];
  return {
    ok: true,
    state: withTargetParams(state, current),
    value: PARAM_DEFAULTS[key],
    position: valueToSlider(key, PARAM_DEFAULTS[key]).position,
    reason: null,
  };
}

/**
 * 부분 초기화. keys 에 지정한 파라미터만 되돌린다.
 * to='default'(기본) 이면 기본값으로, to='preset' 이면 활성 프리셋 값으로 되돌린다.
 */
export function resetParams(state, keys, { to = 'default' } = {}) {
  const err = targetError(state);
  if (err) return { ok: false, state, resetKeys: [], reason: err.reason };
  if (!Array.isArray(keys) || keys.length === 0) {
    return { ok: false, state, resetKeys: [], reason: REASONS.INVALID_VALUE };
  }
  if (to !== 'default' && to !== 'preset') {
    return { ok: false, state, resetKeys: [], reason: REASONS.INVALID_VALUE };
  }
  for (const key of keys) {
    if (!isParamKey(key)) return { ok: false, state, resetKeys: [], reason: REASONS.UNKNOWN_PARAM };
  }
  let baseline;
  if (to === 'preset') {
    const preset = state.activePresetId ? findPreset(state, state.activePresetId) : null;
    if (!preset) return { ok: false, state, resetKeys: [], reason: REASONS.NO_ACTIVE_PRESET };
    baseline = preset.params;
  } else {
    baseline = PARAM_DEFAULTS;
  }
  const current = getCurrentParams(state);
  const values = {};
  const resetKeys = [];
  for (const key of keys) {
    if (resetKeys.includes(key)) continue;
    current[key] = baseline[key];
    values[key] = baseline[key];
    resetKeys.push(key);
  }
  return {
    ok: true,
    state: withTargetParams(state, current),
    resetKeys,
    values,
    to,
    reason: null,
  };
}

/** 활성 프리셋 값으로 현재 대상 전체를 되돌린다(수정 취소). */
export function resetToActivePreset(state) {
  const err = targetError(state);
  if (err) return { ok: false, state, params: null, reason: err.reason };
  const preset = state.activePresetId ? findPreset(state, state.activePresetId) : null;
  if (!preset) return { ok: false, state, params: null, reason: REASONS.NO_ACTIVE_PRESET };
  const params = copyParams(preset.params);
  return { ok: true, state: withTargetParams(state, params), params, preset: copyPreset(preset), reason: null };
}

/** 두 파라미터 객체의 차이 산출. */
export function diffParams(params, baseline) {
  const a = normalizeParams(params).params;
  const b = normalizeParams(baseline).params;
  const diffs = [];
  const changedKeys = [];
  for (const key of PARAM_KEYS) {
    const current = a[key];
    const base = b[key];
    const delta = roundTo(current - base, VALUE_DECIMALS);
    const changed = Math.abs(delta) > EPSILON;
    if (changed) changedKeys.push(key);
    diffs.push({
      key,
      label: PARAM_LABELS[key],
      current,
      baseline: base,
      delta,
      changed,
    });
  }
  return {
    ok: true,
    modified: changedKeys.length > 0,
    count: changedKeys.length,
    changedKeys,
    diffs,
  };
}

/** 현재 값과 특정 프리셋(또는 파라미터 객체)의 차이. */
export function diffFromPreset(params, presetOrParams) {
  if (!isPlainObject(presetOrParams)) {
    return { ok: false, modified: false, count: 0, changedKeys: [], diffs: [], reason: REASONS.INVALID_VALUE };
  }
  const baseline = isPlainObject(presetOrParams.params) ? presetOrParams.params : presetOrParams;
  return diffParams(params, baseline);
}

/**
 * 현재 패널 상태의 '수정됨' 판정.
 * 활성 프리셋이 있으면 그 프리셋과, 없으면 기본값과 비교한다.
 */
export function diffStateFromActivePreset(state) {
  const params = getCurrentParams(state);
  const preset = state && state.activePresetId ? findPreset(state, state.activePresetId) : null;
  const baseline = preset ? preset.params : PARAM_DEFAULTS;
  const diff = diffParams(params, baseline);
  return {
    ...diff,
    activePresetId: preset ? preset.id : null,
    presetId: preset ? preset.id : null,
    baseline: preset ? 'preset' : 'default',
  };
}

/** 수정됨 표시 판정(불리언). */
export function isModified(state) {
  return diffStateFromActivePreset(state).modified;
}

/* ------------------------------------------------------------------ */
/* 4. 슬라이더·수치 입력 동기화                                         */
/* ------------------------------------------------------------------ */

/** 파라미터 값 → 슬라이더 위치(0~1). 값은 허용 범위로 클램프된다. */
export function valueToSlider(key, value, { mode = 'clamp' } = {}) {
  if (!isParamKey(key)) {
    return { ok: false, position: 0, value: null, clamped: false, reason: REASONS.UNKNOWN_PARAM };
  }
  const res = validateParam(key, value, { mode });
  if (!res.ok) {
    return { ok: false, position: 0, value: null, clamped: false, reason: res.reason };
  }
  const spec = PARAM_SPECS[key];
  const raw = (res.value - spec.min) / (spec.max - spec.min);
  const position = roundTo(Math.min(1, Math.max(0, raw)), POSITION_DECIMALS);
  return { ok: true, position, value: res.value, clamped: res.clamped, reason: null };
}

/** 미세/일반/거친 증감 단위. */
export function getStep(key, { fine = false, coarse = false } = {}) {
  if (!isParamKey(key)) return null;
  const spec = PARAM_SPECS[key];
  if (fine) return spec.fineStep;
  if (coarse) return roundTo(spec.step * 10, spec.decimals);
  return spec.step;
}

/** 슬라이더 위치(0~1) → 파라미터 값(스텝 양자화). 위치는 [0,1] 검증(거부). */
export function sliderToValue(key, position, { fine = false, coarse = false, step } = {}) {
  if (!isParamKey(key)) {
    return { ok: false, value: null, position: 0, step: null, reason: REASONS.UNKNOWN_PARAM };
  }
  if (!isFiniteNumber(position)) {
    return { ok: false, value: null, position: 0, step: null, reason: REASONS.INVALID_VALUE };
  }
  if (position < 0 || position > 1) {
    return { ok: false, value: null, position: 0, step: null, reason: REASONS.OUT_OF_RANGE };
  }
  const spec = PARAM_SPECS[key];
  const useStep = isFiniteNumber(step) && step > 0 ? step : getStep(key, { fine, coarse });
  const raw = spec.min + position * (spec.max - spec.min);
  const snapped = spec.min + Math.round((raw - spec.min) / useStep) * useStep;
  const clamped = Math.min(spec.max, Math.max(spec.min, snapped));
  const value = roundTo(clamped, spec.decimals);
  const pos = roundTo((value - spec.min) / (spec.max - spec.min), POSITION_DECIMALS);
  return { ok: true, value, position: pos, step: useStep, reason: null };
}

/** 증감(nudge). direction 은 +1/-1, steps 는 배수. */
export function nudgeValue(key, value, { direction = 1, steps = 1, fine = false, coarse = false } = {}) {
  if (!isParamKey(key)) {
    return { ok: false, value: null, previous: null, delta: 0, clamped: false, position: 0, reason: REASONS.UNKNOWN_PARAM };
  }
  const base = validateParam(key, value, { mode: 'clamp' });
  if (!base.ok) {
    return { ok: false, value: null, previous: null, delta: 0, clamped: false, position: 0, reason: base.reason };
  }
  if (direction !== 1 && direction !== -1) {
    return { ok: false, value: null, previous: base.value, delta: 0, clamped: false, position: 0, reason: REASONS.INVALID_VALUE };
  }
  if (!isFiniteNumber(steps) || steps <= 0) {
    return { ok: false, value: null, previous: base.value, delta: 0, clamped: false, position: 0, reason: REASONS.INVALID_VALUE };
  }
  const spec = PARAM_SPECS[key];
  const step = getStep(key, { fine, coarse });
  const raw = base.value + direction * steps * step;
  const outOfRange = raw < spec.min || raw > spec.max;
  const clampedValue = Math.min(spec.max, Math.max(spec.min, raw));
  const next = roundTo(clampedValue, spec.decimals);
  const slider = valueToSlider(key, next);
  return {
    ok: true,
    value: next,
    previous: base.value,
    delta: roundTo(next - base.value, spec.decimals),
    clamped: outOfRange,
    position: slider.position,
    reason: null,
  };
}

/** 표시용 문자열(부호 포함, 불필요한 0 제거). */
export function formatParamValue(key, value) {
  if (!isParamKey(key)) return '';
  const res = validateParam(key, value, { mode: 'clamp' });
  if (!res.ok) return '';
  const v = res.value;
  if (Math.abs(v) < EPSILON) return '0';
  const abs = Math.abs(v);
  const text = Number.isInteger(abs) ? String(abs) : String(roundTo(abs, VALUE_DECIMALS));
  return `${v > 0 ? '+' : '-'}${text}`;
}

/** 수치 입력 문자열 파싱(+/- 부호, 소수 허용, 범위 밖은 클램프). */
export function parseNumericInput(key, input, { mode = 'clamp' } = {}) {
  if (!isParamKey(key)) {
    return { ok: false, value: null, clamped: false, reason: REASONS.UNKNOWN_PARAM };
  }
  let num;
  if (isFiniteNumber(input)) {
    num = input;
  } else if (typeof input === 'string') {
    const text = input.trim();
    if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(text)) {
      return { ok: false, value: null, clamped: false, reason: REASONS.INVALID_VALUE };
    }
    num = Number(text);
    if (!Number.isFinite(num)) {
      return { ok: false, value: null, clamped: false, reason: REASONS.INVALID_VALUE };
    }
  } else {
    return { ok: false, value: null, clamped: false, reason: REASONS.INVALID_VALUE };
  }
  const res = validateParam(key, num, { mode });
  if (!res.ok) return { ok: false, value: null, clamped: false, reason: res.reason };
  return { ok: true, value: res.value, clamped: res.clamped, reason: null };
}

/** 수치 입력을 현재 대상에 반영하고 슬라이더 위치를 함께 반환. */
export function applyNumericInput(state, key, input, { mode = 'clamp' } = {}) {
  const parsed = parseNumericInput(key, input, { mode });
  if (!parsed.ok) {
    return { ok: false, state, value: null, position: null, clamped: false, reason: parsed.reason };
  }
  const set = setParam(state, key, parsed.value, { mode: 'clamp' });
  if (!set.ok) {
    return { ok: false, state, value: null, position: null, clamped: false, reason: set.reason };
  }
  return {
    ok: true,
    state: set.state,
    value: set.value,
    position: set.position,
    clamped: parsed.clamped,
    reason: null,
  };
}

/** 슬라이더 위치 입력을 현재 대상에 반영. */
export function applySliderPosition(state, key, position, { fine = false, coarse = false, step } = {}) {
  const converted = sliderToValue(key, position, { fine, coarse, step });
  if (!converted.ok) {
    return { ok: false, state, value: null, position: null, clamped: false, reason: converted.reason };
  }
  const set = setParam(state, key, converted.value, { mode: 'clamp' });
  if (!set.ok) {
    return { ok: false, state, value: null, position: null, clamped: false, reason: set.reason };
  }
  return {
    ok: true,
    state: set.state,
    value: set.value,
    position: set.position,
    clamped: set.clamped,
    reason: null,
  };
}

/** 더블클릭 초기화 대상 판정. key 없으면 전체 초기화. */
export function planDoubleClickReset(key) {
  if (key === undefined || key === null || key === 'all') {
    return { ok: true, target: 'all', key: null, value: null, resetAll: true, reason: null };
  }
  if (!isParamKey(key)) {
    return { ok: false, target: null, key: null, value: null, resetAll: false, reason: REASONS.UNKNOWN_PARAM };
  }
  return {
    ok: true,
    target: 'param',
    key,
    value: PARAM_DEFAULTS[key],
    resetAll: false,
    reason: null,
  };
}

/**
 * 키보드 증감 계획.
 * ArrowUp/Right +, ArrowDown/Left - (기본 step)
 * Alt+방향키 = 미세(fineStep), Shift+방향키 = 거친(step*10)
 * PageUp/PageDown = ±(step*10), Home = min, End = max
 * Alt+0 = 기본값 리셋
 */
export function planKeyboardParam(key, value, event = {}) {
  if (!isParamKey(key)) {
    return { ok: false, handled: false, value: null, delta: 0, clamped: false, position: 0, reset: false, reason: REASONS.UNKNOWN_PARAM };
  }
  const base = validateParam(key, value, { mode: 'clamp' });
  if (!base.ok) {
    return { ok: false, handled: false, value: null, delta: 0, clamped: false, position: 0, reset: false, reason: base.reason };
  }
  const ev = isPlainObject(event) ? event : {};
  const pressed = typeof ev.key === 'string' ? ev.key : '';
  const shift = Boolean(ev.shiftKey);
  const alt = Boolean(ev.altKey);
  const meta = Boolean(ev.metaKey);
  const spec = PARAM_SPECS[key];
  const coarseStep = roundTo(spec.step * 10, spec.decimals);

  const finish = (next, { handled = true, reset = false, clamped = false } = {}) => ({
    ok: true,
    handled,
    value: next,
    previous: base.value,
    delta: roundTo(next - base.value, spec.decimals),
    clamped,
    position: valueToSlider(key, next).position,
    reset,
    reason: handled ? null : REASONS.UNHANDLED_KEY,
  });

  if (alt && (pressed === '0' || pressed === 'Numpad0')) {
    return finish(PARAM_DEFAULTS[key], { reset: true });
  }
  if (pressed === 'Home') return finish(spec.min);
  if (pressed === 'End') return finish(spec.max);

  let dir = 0;
  let step = spec.step;
  if (pressed === 'ArrowUp' || pressed === 'ArrowRight') dir = 1;
  else if (pressed === 'ArrowDown' || pressed === 'ArrowLeft') dir = -1;
  else if (pressed === 'PageUp') {
    dir = 1;
    step = coarseStep;
  } else if (pressed === 'PageDown') {
    dir = -1;
    step = coarseStep;
  } else {
    return finish(base.value, { handled: false });
  }

  if (dir !== 0) {
    if (alt) step = spec.fineStep;
    else if (shift) step = coarseStep;
  }
  const raw = base.value + dir * step;
  const clamped = raw < spec.min || raw > spec.max;
  const next = roundTo(Math.min(spec.max, Math.max(spec.min, raw)), spec.decimals);
  // 메타키는 현재 기본 동작에 영향 없음(브라우저 단축키 충돌 방지용으로 전달만 받음)
  void meta;
  return finish(next, { clamped });
}

/* ------------------------------------------------------------------ */
/* 5. 전/후 비교·바이패스                                               */
/* ------------------------------------------------------------------ */

export const COMPARE_MODES = Object.freeze(['off', 'split', 'before']);

export const COMPARE_LABELS = Object.freeze({
  off: '보정 후',
  split: '전/후 비교',
  before: '보정 전',
  bypass: '바이패스(원본)',
});

/** 분할 위치(0~1 양 끝 포함) 검증. */
export function validateSplitPosition(position) {
  if (!isFiniteNumber(position)) {
    return { ok: false, value: null, reason: REASONS.INVALID_VALUE };
  }
  if (position < 0 || position > 1) {
    return { ok: false, value: null, reason: REASONS.OUT_OF_RANGE };
  }
  return { ok: true, value: roundTo(position, POSITION_DECIMALS), reason: null };
}

/** 분할 위치 클램프(유효하지 않으면 fallback). */
export function clampSplitPosition(position, fallback = 0.5) {
  if (!isFiniteNumber(position)) return fallback;
  return roundTo(Math.min(1, Math.max(0, position)), POSITION_DECIMALS);
}

/** 비교/바이패스 상태 생성(잘못된 입력은 기본값으로 정규화). */
export function createCompareState(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const mode = COMPARE_MODES.includes(opts.mode) ? opts.mode : 'off';
  const split = validateSplitPosition(opts.splitPosition);
  const splitPosition = split.ok ? split.value : 0.5;
  const bypassed = typeof opts.bypassed === 'boolean' ? opts.bypassed : false;
  return { mode, splitPosition, bypassed };
}

/** 비교 모드 설정. */
export function setCompareMode(state, mode) {
  if (!COMPARE_MODES.includes(mode)) {
    return { ok: false, state, mode: state ? state.mode : null, reason: REASONS.INVALID_MODE };
  }
  return { ok: true, state: { ...state, mode }, mode, reason: null };
}

/** 비교 모드 토글(off → split → before → off). */
export function toggleCompareMode(state) {
  const current = state && COMPARE_MODES.includes(state.mode) ? state.mode : 'off';
  const nextMode = current === 'off' ? 'split' : current === 'split' ? 'before' : 'off';
  return { ok: true, state: { ...state, mode: nextMode }, mode: nextMode, reason: null };
}

/** 분할 위치 설정(0~1 범위 밖/비숫자는 거부, 상태 유지). */
export function setSplitPosition(state, position) {
  const res = validateSplitPosition(position);
  if (!res.ok) {
    return { ok: false, state, splitPosition: state ? state.splitPosition : null, reason: res.reason };
  }
  return {
    ok: true,
    state: { ...state, splitPosition: res.value },
    splitPosition: res.value,
    reason: null,
  };
}

/** 바이패스 설정. */
export function setBypass(state, bypassed) {
  if (typeof bypassed !== 'boolean') {
    return { ok: false, state, bypassed: state ? state.bypassed : null, reason: REASONS.INVALID_VALUE };
  }
  return { ok: true, state: { ...state, bypassed }, bypassed, reason: null };
}

/** 바이패스 토글. */
export function toggleBypass(state) {
  const next = !(state && state.bypassed === true);
  return { ok: true, state: { ...state, bypassed: next }, bypassed: next, reason: null };
}

/** 비교/바이패스 표시 상태 해석. */
export function resolveCompareView(state) {
  const s = createCompareState(state);
  const split = validateSplitPosition(s.splitPosition);
  const splitPosition = split.ok ? split.value : 0.5;

  if (s.bypassed) {
    return {
      ok: true,
      effectiveMode: 'bypass',
      mode: s.mode,
      bypassed: true,
      splitPosition,
      label: COMPARE_LABELS.bypass,
      showOriginal: true,
      showGraded: false,
      showSplit: false,
      showDivider: false,
      originalRatio: 1,
      gradedRatio: 0,
      applyRender: false,
    };
  }

  if (s.mode === 'split') {
    return {
      ok: true,
      effectiveMode: 'split',
      mode: 'split',
      bypassed: false,
      splitPosition,
      label: COMPARE_LABELS.split,
      showOriginal: true,
      showGraded: true,
      showSplit: true,
      showDivider: true,
      originalRatio: splitPosition,
      gradedRatio: roundTo(1 - splitPosition, POSITION_DECIMALS),
      applyRender: true,
    };
  }

  if (s.mode === 'before') {
    return {
      ok: true,
      effectiveMode: 'before',
      mode: 'before',
      bypassed: false,
      splitPosition,
      label: COMPARE_LABELS.before,
      showOriginal: true,
      showGraded: false,
      showSplit: false,
      showDivider: false,
      originalRatio: 1,
      gradedRatio: 0,
      applyRender: true,
    };
  }

  return {
    ok: true,
    effectiveMode: 'off',
    mode: 'off',
    bypassed: false,
    splitPosition,
    label: COMPARE_LABELS.off,
    showOriginal: false,
    showGraded: true,
    showSplit: false,
    showDivider: false,
    originalRatio: 0,
    gradedRatio: 1,
    applyRender: true,
  };
}

/**
 * 클립 렌더 계획: 바이패스/중립 여부에 따라 렌더 적용 여부와 파라미터를 결정한다.
 * - 바이패스: applyGrading=false, params=기본값(중립)
 * - 중립 파라미터: applyGrading=false, isNeutral=true
 */
export function resolveRenderPlan(panelState, compareState, clipId) {
  const effective = resolveEffectiveParams(panelState, clipId);
  const view = resolveCompareView(compareState);
  const isNeutral = isNeutralParams(effective.params);
  const applyGrading = view.applyRender && !isNeutral;
  return {
    ok: effective.ok,
    clipId: typeof clipId === 'string' ? clipId : null,
    applyGrading,
    bypassed: view.bypassed,
    isNeutral,
    source: effective.source,
    params: applyGrading ? effective.params : defaultParams(),
    compare: view,
    label: view.label,
  };
}
