/**
 * 몬타컷 color-preset 계획 모듈 (순수 함수, 외부 의존성 없음)
 *
 * 입력 검증 -> 프리셋/오버라이드 해석 -> 강도(0..1) 선형 보간 -> ffmpeg 필터 계획 생성.
 * 모든 경계값(0, 1, 파라미터 최소/최대)은 포함(inclusive)으로 처리한다.
 * 입력 객체는 변형하지 않는다.
 */

/** 보간 기준이 되는 중립 파라미터. */
export const NEUTRAL_PARAMS = Object.freeze({
  temperature: 0,
  tint: 0,
  exposure: 0,
  contrast: 0,
  saturation: 0,
  highlights: 0,
  shadows: 0,
  gamma: 1,
  vibrance: 0,
});

/** 허용 파라미터 이름(고정 순서). */
export const PARAM_NAMES = Object.freeze(Object.keys(NEUTRAL_PARAMS));

/** 파라미터별 허용 범위(양 끝 포함). */
export const PARAM_RANGES = Object.freeze({
  temperature: Object.freeze({ min: -1, max: 1 }),
  tint: Object.freeze({ min: -1, max: 1 }),
  exposure: Object.freeze({ min: -1, max: 1 }),
  contrast: Object.freeze({ min: -1, max: 1 }),
  saturation: Object.freeze({ min: -1, max: 1 }),
  highlights: Object.freeze({ min: -1, max: 1 }),
  shadows: Object.freeze({ min: -1, max: 1 }),
  gamma: Object.freeze({ min: 0.5, max: 2 }),
  vibrance: Object.freeze({ min: -1, max: 1 }),
});

/** 프리셋 정의(모두 검증된 범위 내 값). */
export const PRESETS = Object.freeze({
  neutral: NEUTRAL_PARAMS,
  warm: Object.freeze({
    temperature: 0.25,
    tint: 0.05,
    exposure: 0.05,
    contrast: 0.08,
    saturation: 0.1,
    highlights: 0.02,
    shadows: 0.05,
    gamma: 1.02,
    vibrance: 0.12,
  }),
  cool: Object.freeze({
    temperature: -0.25,
    tint: -0.03,
    exposure: 0,
    contrast: 0.06,
    saturation: 0.05,
    highlights: 0,
    shadows: 0.06,
    gamma: 1,
    vibrance: 0.08,
  }),
  cinematic: Object.freeze({
    temperature: 0.12,
    tint: -0.06,
    exposure: -0.05,
    contrast: 0.22,
    saturation: -0.08,
    highlights: -0.1,
    shadows: 0.12,
    gamma: 0.98,
    vibrance: 0.05,
  }),
  film: Object.freeze({
    temperature: 0.08,
    tint: 0.04,
    exposure: -0.03,
    contrast: 0.14,
    saturation: -0.12,
    highlights: -0.06,
    shadows: 0.16,
    gamma: 1.04,
    vibrance: 0.04,
  }),
  vivid: Object.freeze({
    temperature: 0.05,
    tint: 0,
    exposure: 0.03,
    contrast: 0.16,
    saturation: 0.3,
    highlights: 0.05,
    shadows: 0.04,
    gamma: 1.03,
    vibrance: 0.25,
  }),
  pastel: Object.freeze({
    temperature: 0.04,
    tint: 0.02,
    exposure: 0.08,
    contrast: -0.12,
    saturation: -0.06,
    highlights: 0.08,
    shadows: 0.1,
    gamma: 1.05,
    vibrance: 0.06,
  }),
  mono: Object.freeze({
    temperature: 0,
    tint: 0,
    exposure: 0,
    contrast: 0.18,
    saturation: -1,
    highlights: 0.02,
    shadows: 0.04,
    gamma: 1,
    vibrance: -1,
  }),
});

export const PRESET_NAMES = Object.freeze(Object.keys(PRESETS));

/** UI 표시용 프리셋 라벨(고정 순서). */
export const PRESET_LABELS = Object.freeze({
  neutral: '중립',
  warm: '따뜻함',
  cool: '차가움',
  cinematic: '시네마틱',
  film: '필름',
  vivid: '선명함',
  pastel: '파스텔',
  mono: '모노',
});

/** 숫자를 [min, max] 로 제한(양 끝 포함). */
export function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/** 소수 자릿수 반올림 + -0 정규화. */
export function roundTo(value, digits = 6) {
  const factor = 10 ** digits;
  const rounded = Math.round((value + Number.EPSILON * Math.sign(value)) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function makeError(code, field, message) {
  return { code, field, message };
}

/**
 * 강도(intensity) 단독 검증. 0..1 양 끝 포함.
 * @returns {{ok: boolean, errors: Array<{code:string,field:string,message:string}>}}
 */
export function validateIntensity(intensity, field = 'intensity') {
  const errors = [];
  if (!isFiniteNumber(intensity)) {
    errors.push(makeError('INVALID_INTENSITY', field, '강도는 유한한 숫자여야 합니다.'));
  } else if (intensity < 0 || intensity > 1) {
    errors.push(makeError('INTENSITY_OUT_OF_RANGE', field, '강도는 0 이상 1 이하여야 합니다.'));
  }
  return { ok: errors.length === 0, errors };
}

/** 프리셋 이름 단독 검증(프로토타입 키 거부). */
export function validatePresetName(preset, field = 'preset') {
  const errors = [];
  if (typeof preset !== 'string' || !Object.hasOwn(PRESETS, preset)) {
    errors.push(makeError('UNKNOWN_PRESET', field, `알 수 없는 프리셋입니다: ${String(preset)}`));
  }
  return { ok: errors.length === 0, errors };
}

/** 오버라이드 객체 검증(알 수 없는 키, 프로토타입 키, 범위 초과, 비숫자). */
export function validateOverrides(overrides, field = 'overrides') {
  const errors = [];
  if (overrides === undefined) return { ok: true, errors };
  if (!isPlainObject(overrides)) {
    errors.push(makeError('INVALID_OVERRIDES', field, `${field}는 일반 객체여야 합니다.`));
    return { ok: false, errors };
  }
  for (const key of Object.keys(overrides)) {
    if (!Object.hasOwn(PARAM_RANGES, key)) {
      errors.push(makeError('UNKNOWN_PARAM', `${field}.${key}`, `알 수 없는 파라미터입니다: ${key}`));
      continue;
    }
    const value = overrides[key];
    if (!isFiniteNumber(value)) {
      errors.push(makeError('INVALID_PARAM', `${field}.${key}`, `${key}는 유한한 숫자여야 합니다.`));
      continue;
    }
    const range = PARAM_RANGES[key];
    if (value < range.min || value > range.max) {
      errors.push(
        makeError(
          'PARAM_OUT_OF_RANGE',
          `${field}.${key}`,
          `${key}는 ${range.min} 이상 ${range.max} 이하여야 합니다.`,
        ),
      );
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * 단일 클립 color-preset 입력 검증.
 * 입력: { clipId, preset, intensity, overrides? }
 * @returns {{ok: boolean, errors: Array<{code:string,field:string,message:string}>}}
 */
export function validateClip(clip) {
  const errors = [];
  if (!isPlainObject(clip)) {
    errors.push(makeError('INVALID_CLIP', 'clip', '클립 계획은 일반 객체여야 합니다.'));
    return { ok: false, errors };
  }

  const { clipId, preset, intensity, overrides } = clip;

  if (typeof clipId !== 'string' || clipId.trim() === '') {
    errors.push(makeError('INVALID_CLIP_ID', 'clipId', 'clipId는 비어 있지 않은 문자열이어야 합니다.'));
  } else if (clipId.length > 200) {
    errors.push(makeError('CLIP_ID_TOO_LONG', 'clipId', 'clipId는 200자 이하여야 합니다.'));
  }

  errors.push(...validatePresetName(preset).errors);
  errors.push(...validateIntensity(intensity).errors);
  errors.push(...validateOverrides(overrides).errors);

  return { ok: errors.length === 0, errors };
}

/**
 * 프리셋 + 오버라이드를 합친 유효 파라미터(강도 적용 전).
 * 검증 없이 호출하면 알 수 없는 프리셋/오버라이드에 대해 null 을 반환한다.
 */
export function resolveParams(preset, overrides = undefined) {
  if (typeof preset !== 'string' || !Object.hasOwn(PRESETS, preset)) return null;
  const base = PRESETS[preset];
  const merged = {};
  for (const key of PARAM_NAMES) merged[key] = base[key];
  if (overrides !== undefined) {
    if (!isPlainObject(overrides)) return null;
    for (const key of Object.keys(overrides)) {
      if (Object.hasOwn(PARAM_RANGES, key)) merged[key] = overrides[key];
    }
  }
  return merged;
}

/**
 * 파라미터를 중립값에서 강도만큼 선형 보간한다.
 * intensity=0 -> NEUTRAL_PARAMS, intensity=1 -> params 그대로.
 */
export function interpolateParams(params, intensity) {
  if (!isFiniteNumber(intensity) || intensity < 0 || intensity > 1) {
    throw new RangeError('intensity must be a finite number in [0, 1]');
  }
  if (!isPlainObject(params)) {
    throw new TypeError('params must be a plain object');
  }
  const out = {};
  for (const key of PARAM_NAMES) {
    const base = NEUTRAL_PARAMS[key];
    const target = params[key];
    if (!isFiniteNumber(target)) {
      throw new TypeError(`params.${key} must be a finite number`);
    }
    out[key] = roundTo(base + (target - base) * intensity, 6);
  }
  return out;
}

/**
 * 클립 입력을 검증하고 보간된 유효 파라미터를 반환한다.
 * @returns {{ok: true, params: object} | {ok: false, errors: Array}}
 */
export function resolvePreset(clip) {
  const { ok, errors } = validateClip(clip);
  if (!ok) return { ok: false, errors };
  const effective = resolveParams(clip.preset, clip.overrides);
  const params = interpolateParams(effective, clip.intensity);
  return { ok: true, params };
}

/** 숫자를 필터 문자열용으로 안정적으로 포맷(지수 표기 방지, -0 제거). */
export function formatNumber(value, digits = 4) {
  const rounded = roundTo(value, digits);
  if (rounded === 0) return '0';
  return String(rounded);
}

function eqSegment(p) {
  const contrast = clamp(1 + p.contrast, 0, 2);
  const brightness = clamp(p.exposure, -1, 1);
  const saturation = clamp(1 + p.saturation, 0, 3);
  const gamma = clamp(p.gamma, 0.1, 10);
  const identity = contrast === 1 && brightness === 0 && saturation === 1 && gamma === 1;
  if (identity) return null;
  return `eq=contrast=${formatNumber(contrast)}:brightness=${formatNumber(brightness)}:saturation=${formatNumber(saturation)}:gamma=${formatNumber(gamma)}`;
}

function colorBalanceSegment(p) {
  const temperature = clamp(p.temperature, -1, 1);
  const tint = clamp(p.tint, -1, 1);
  const highlights = clamp(p.highlights, -1, 1);
  const shadows = clamp(p.shadows, -1, 1);

  const values = [
    ['rs', shadows * 0.5],
    ['bs', -shadows * 0.5],
    ['rm', temperature * 0.4],
    ['gm', tint * 0.4],
    ['bm', -temperature * 0.4],
    ['rh', highlights * 0.5],
    ['bh', -highlights * 0.5],
  ];
  const parts = [];
  for (const [name, raw] of values) {
    const v = roundTo(clamp(raw, -1, 1), 4);
    if (v !== 0) parts.push(`${name}=${formatNumber(v)}`);
  }
  if (parts.length === 0) return null;
  return `colorbalance=${parts.join(':')}`;
}

function vibranceSegment(p) {
  const intensity = roundTo(clamp(p.vibrance, -2, 2), 4);
  if (intensity === 0) return null;
  return `vibrance=intensity=${formatNumber(intensity)}`;
}

/**
 * 보간된 파라미터 -> ffmpeg 비디오 필터 세그먼트 배열.
 * 순서는 항상 eq -> colorbalance -> vibrance 로 결정적이다.
 */
export function buildFilters(params) {
  if (!isPlainObject(params)) {
    throw new TypeError('params must be a plain object');
  }
  const filters = [];
  for (const segment of [eqSegment(params), colorBalanceSegment(params), vibranceSegment(params)]) {
    if (segment !== null) filters.push(segment);
  }
  return filters;
}

/**
 * 단일 클립의 ffmpeg 필터 계획.
 * 검증 실패 시 {ok:false, errors}. 성공 시 필터 체인/중립 여부 포함.
 */
export function buildFilterPlan(clip) {
  const resolved = resolvePreset(clip);
  if (!resolved.ok) return { ok: false, errors: resolved.errors };
  const filters = buildFilters(resolved.params);
  return {
    ok: true,
    clipId: clip.clipId,
    preset: clip.preset,
    intensity: clip.intensity,
    params: resolved.params,
    filters,
    filterChain: filters.join(','),
    isNeutral: filters.length === 0,
  };
}

/**
 * 여러 클립의 렌더 필터 계획을 생성한다.
 * 잘못된 클립은 예외 없이 오류 목록과 함께 결과에 남긴다.
 */
export function buildRenderPlan(clips) {
  const summary = { total: 0, valid: 0, invalid: 0, neutral: 0, graded: 0 };
  if (!Array.isArray(clips)) {
    return {
      ok: false,
      errors: [makeError('INVALID_CLIPS', 'clips', 'clips는 배열이어야 합니다.')],
      clips: [],
      summary,
    };
  }

  const items = [];
  const planErrors = [];
  const seenIds = new Map();
  summary.total = clips.length;

  for (let index = 0; index < clips.length; index += 1) {
    if (!(index in clips)) {
      const err = makeError('MISSING_CLIP', `clips[${index}]`, '빈 배열 슬롯입니다.');
      planErrors.push({ index, clipId: null, ...err });
      items.push({ index, clipId: null, ok: false, errors: [err] });
      summary.invalid += 1;
      continue;
    }

    const clip = clips[index];
    const validated = validateClip(clip);
    if (!validated.ok) {
      const clipId = isPlainObject(clip) && typeof clip.clipId === 'string' ? clip.clipId : null;
      for (const err of validated.errors) planErrors.push({ index, clipId, ...err });
      items.push({ index, clipId, ok: false, errors: validated.errors });
      summary.invalid += 1;
      continue;
    }

    if (seenIds.has(clip.clipId)) {
      const err = makeError(
        'DUPLICATE_CLIP_ID',
        'clipId',
        `중복된 clipId입니다: ${clip.clipId} (첫 위치 ${seenIds.get(clip.clipId)})`,
      );
      planErrors.push({ index, clipId: clip.clipId, ...err });
      items.push({ index, clipId: clip.clipId, ok: false, errors: [err] });
      summary.invalid += 1;
      continue;
    }
    seenIds.set(clip.clipId, index);

    const planned = buildFilterPlan(clip);
    items.push({ index, ...planned });
    summary.valid += 1;
    if (planned.isNeutral) summary.neutral += 1;
    else summary.graded += 1;
  }

  return {
    ok: planErrors.length === 0,
    errors: planErrors,
    clips: items,
    summary,
  };
}

export default {
  NEUTRAL_PARAMS,
  PARAM_NAMES,
  PARAM_RANGES,
  PRESETS,
  PRESET_NAMES,
  PRESET_LABELS,
  clamp,
  roundTo,
  validateIntensity,
  validatePresetName,
  validateOverrides,
  validateClip,
  resolveParams,
  interpolateParams,
  resolvePreset,
  formatNumber,
  buildFilters,
  buildFilterPlan,
  buildRenderPlan,
};
