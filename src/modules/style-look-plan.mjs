/**
 * 몬타컷 style-look 계획 모듈 (순수 함수, 외부 의존성 없음)
 *
 * 입력 검증 -> 스타일/오버라이드 해석 -> 강도(0..1) 선형 보간 -> ffmpeg 필터 계획 생성.
 * 모든 경계값(0, 1, 파라미터 최소/최대)은 포함(inclusive)으로 처리한다.
 * 입력 객체는 변형하지 않는다.
 *
 * 필터 체인은 항상 선형(단일 -vf)이며 순서는 결정적이다:
 *   eq -> colorbalance -> curves -> unsharp -> gblur -> vignette -> noise
 */

/** 보간 기준이 되는 중립 파라미터. */
export const NEUTRAL_PARAMS = Object.freeze({
  temperature: 0,
  tint: 0,
  exposure: 0,
  contrast: 0,
  saturation: 0,
  gamma: 1,
  fade: 0,
  grain: 0,
  vignette: 0,
  sharpen: 0,
  soften: 0,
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
  gamma: Object.freeze({ min: 0.5, max: 2 }),
  fade: Object.freeze({ min: 0, max: 1 }),
  grain: Object.freeze({ min: 0, max: 1 }),
  vignette: Object.freeze({ min: 0, max: 1 }),
  sharpen: Object.freeze({ min: 0, max: 1 }),
  soften: Object.freeze({ min: 0, max: 1 }),
});

/** 스타일(룩) 정의(모두 검증된 범위 내 값). */
export const STYLES = Object.freeze({
  neutral: NEUTRAL_PARAMS,
  film: Object.freeze({
    temperature: 0.12,
    tint: 0.05,
    exposure: 0,
    contrast: 0.12,
    saturation: -0.08,
    gamma: 0.98,
    fade: 0.25,
    grain: 0.35,
    vignette: 0.25,
    sharpen: 0.1,
    soften: 0,
  }),
  vintage: Object.freeze({
    temperature: 0.2,
    tint: 0.08,
    exposure: 0.05,
    contrast: -0.05,
    saturation: -0.15,
    gamma: 1.05,
    fade: 0.4,
    grain: 0.5,
    vignette: 0.4,
    sharpen: 0,
    soften: 0.1,
  }),
  cinematic: Object.freeze({
    temperature: 0.12,
    tint: -0.08,
    exposure: -0.05,
    contrast: 0.22,
    saturation: -0.1,
    gamma: 0.95,
    fade: 0.15,
    grain: 0.15,
    vignette: 0.35,
    sharpen: 0.15,
    soften: 0,
  }),
  dreamy: Object.freeze({
    temperature: 0.08,
    tint: 0.06,
    exposure: 0.08,
    contrast: -0.08,
    saturation: 0.05,
    gamma: 1.08,
    fade: 0.2,
    grain: 0.1,
    vignette: 0.15,
    sharpen: 0,
    soften: 0.45,
  }),
  crisp: Object.freeze({
    temperature: 0,
    tint: 0,
    exposure: 0.03,
    contrast: 0.14,
    saturation: 0.08,
    gamma: 0.98,
    fade: 0,
    grain: 0.05,
    vignette: 0.05,
    sharpen: 0.5,
    soften: 0,
  }),
  noir: Object.freeze({
    temperature: -0.05,
    tint: 0,
    exposure: -0.05,
    contrast: 0.3,
    saturation: -1,
    gamma: 0.92,
    fade: 0.1,
    grain: 0.45,
    vignette: 0.45,
    sharpen: 0.2,
    soften: 0,
  }),
  pastel: Object.freeze({
    temperature: 0.05,
    tint: 0.05,
    exposure: 0.1,
    contrast: -0.12,
    saturation: -0.1,
    gamma: 1.1,
    fade: 0.3,
    grain: 0.08,
    vignette: 0.1,
    sharpen: 0,
    soften: 0.15,
  }),
  vivid: Object.freeze({
    temperature: 0,
    tint: 0,
    exposure: 0.02,
    contrast: 0.16,
    saturation: 0.35,
    gamma: 1,
    fade: 0,
    grain: 0.05,
    vignette: 0.1,
    sharpen: 0.3,
    soften: 0,
  }),
});

export const STYLE_NAMES = Object.freeze(Object.keys(STYLES));

/** UI 표시용 스타일 라벨(고정 순서). */
export const STYLE_LABELS = Object.freeze({
  neutral: '중립',
  film: '필름',
  vintage: '빈티지',
  cinematic: '시네마틱',
  dreamy: '드리미',
  crisp: '크리스프',
  noir: '느와르',
  pastel: '파스텔',
  vivid: '비비드',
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

/** 스타일 이름 단독 검증(프로토타입 키 거부). */
export function validateStyleName(style, field = 'style') {
  const errors = [];
  if (typeof style !== 'string' || !Object.hasOwn(STYLES, style)) {
    errors.push(makeError('UNKNOWN_STYLE', field, `알 수 없는 스타일입니다: ${String(style)}`));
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
 * 단일 클립 style-look 입력 검증.
 * 입력: { clipId, style, intensity, overrides? }
 * @returns {{ok: boolean, errors: Array<{code:string,field:string,message:string}>}}
 */
export function validateClip(clip) {
  const errors = [];
  if (!isPlainObject(clip)) {
    errors.push(makeError('INVALID_CLIP', 'clip', '클립 계획은 일반 객체여야 합니다.'));
    return { ok: false, errors };
  }

  const { clipId, style, intensity, overrides } = clip;

  if (typeof clipId !== 'string' || clipId.trim() === '') {
    errors.push(makeError('INVALID_CLIP_ID', 'clipId', 'clipId는 비어 있지 않은 문자열이어야 합니다.'));
  } else if (clipId.length > 200) {
    errors.push(makeError('CLIP_ID_TOO_LONG', 'clipId', 'clipId는 200자 이하여야 합니다.'));
  }

  errors.push(...validateStyleName(style).errors);
  errors.push(...validateIntensity(intensity).errors);
  errors.push(...validateOverrides(overrides).errors);

  return { ok: errors.length === 0, errors };
}

/**
 * 스타일 + 오버라이드를 합친 유효 파라미터(강도 적용 전).
 * 검증 없이 호출하면 알 수 없는 스타일/오버라이드에 대해 null 을 반환한다.
 */
export function resolveParams(style, overrides = undefined) {
  if (typeof style !== 'string' || !Object.hasOwn(STYLES, style)) return null;
  const base = STYLES[style];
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
export function resolveStyle(clip) {
  const { ok, errors } = validateClip(clip);
  if (!ok) return { ok: false, errors };
  const effective = resolveParams(clip.style, clip.overrides);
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
  const contrast = roundTo(clamp(1 + p.contrast, 0, 2), 6);
  const brightness = roundTo(clamp(p.exposure, -1, 1), 6);
  const saturation = roundTo(clamp(1 + p.saturation, 0, 2), 6);
  const gamma = roundTo(clamp(p.gamma, 0.1, 10), 6);
  const identity = contrast === 1 && brightness === 0 && saturation === 1 && gamma === 1;
  if (identity) return null;
  return `eq=contrast=${formatNumber(contrast)}:brightness=${formatNumber(brightness)}:saturation=${formatNumber(saturation)}:gamma=${formatNumber(gamma)}`;
}

function colorBalanceSegment(p) {
  const temperature = clamp(p.temperature, -1, 1);
  const tint = clamp(p.tint, -1, 1);

  // temperature > 0: 붉게(rm +, bm -) / < 0: 푸르게.
  // tint > 0: 마젠타(gm -) / < 0: 초록(gm +).
  const values = [
    ['rm', temperature * 0.4],
    ['gm', -tint * 0.4],
    ['bm', -temperature * 0.4],
  ];
  const parts = [];
  for (const [name, raw] of values) {
    const v = roundTo(clamp(raw, -1, 1), 4);
    if (v !== 0) parts.push(`${name}=${formatNumber(v)}`);
  }
  if (parts.length === 0) return null;
  return `colorbalance=${parts.join(':')}`;
}

function curvesSegment(p) {
  const fade = roundTo(clamp(p.fade, 0, 1), 6);
  if (fade === 0) return null;
  // 블랙 리프트(밀키한 암부): 0 -> fade*0.25, 1 -> 1.
  const lift = roundTo(clamp(fade * 0.25, 0, 1), 4);
  return `curves=all='0/${formatNumber(lift)} 1/1'`;
}

function unsharpSegment(p) {
  const sharpen = roundTo(clamp(p.sharpen, 0, 1), 6);
  if (sharpen === 0) return null;
  const amount = roundTo(clamp(sharpen * 1.5, 0, 1.5), 4);
  return `unsharp=5:5:${formatNumber(amount)}:5:5:0`;
}

function softenSegment(p) {
  const soften = roundTo(clamp(p.soften, 0, 1), 6);
  if (soften === 0) return null;
  const sigma = roundTo(clamp(soften * 4, 0, 4), 4);
  return `gblur=sigma=${formatNumber(sigma)}`;
}

function vignetteSegment(p) {
  const vignette = roundTo(clamp(p.vignette, 0, 1), 6);
  if (vignette === 0) return null;
  // ffmpeg vignette angle 은 0..PI/2. 0..1 강도를 0..1.2 rad 로 매핑.
  const angle = roundTo(clamp(vignette * 1.2, 0, Math.PI / 2), 4);
  return `vignette=angle=${formatNumber(angle)}`;
}

function grainSegment(p) {
  const grain = roundTo(clamp(p.grain, 0, 1), 6);
  if (grain === 0) return null;
  const strength = roundTo(clamp(grain * 30, 0, 100), 4);
  return `noise=alls=${formatNumber(strength)}:allf=t+u`;
}

/**
 * 보간된 파라미터 -> ffmpeg 비디오 필터 세그먼트 배열.
 * 순서는 항상 eq -> colorbalance -> curves -> unsharp -> gblur -> vignette -> noise 로 결정적이다.
 */
export function buildFilters(params) {
  if (!isPlainObject(params)) {
    throw new TypeError('params must be a plain object');
  }
  const filters = [];
  for (const segment of [
    eqSegment(params),
    colorBalanceSegment(params),
    curvesSegment(params),
    unsharpSegment(params),
    softenSegment(params),
    vignetteSegment(params),
    grainSegment(params),
  ]) {
    if (segment !== null) filters.push(segment);
  }
  return filters;
}

/**
 * 단일 클립의 ffmpeg 필터 계획.
 * 검증 실패 시 {ok:false, errors}. 성공 시 필터 체인/중립 여부 포함.
 */
export function buildClipPlan(clip) {
  const resolved = resolveStyle(clip);
  if (!resolved.ok) return { ok: false, errors: resolved.errors };
  const filters = buildFilters(resolved.params);
  return {
    ok: true,
    clipId: clip.clipId,
    style: clip.style,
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
  const summary = { total: 0, valid: 0, invalid: 0, neutral: 0, styled: 0 };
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

    const planned = buildClipPlan(clip);
    items.push({ index, ...planned });
    summary.valid += 1;
    if (planned.isNeutral) summary.neutral += 1;
    else summary.styled += 1;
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
  STYLES,
  STYLE_NAMES,
  STYLE_LABELS,
  clamp,
  roundTo,
  validateIntensity,
  validateStyleName,
  validateOverrides,
  validateClip,
  resolveParams,
  interpolateParams,
  resolveStyle,
  formatNumber,
  buildFilters,
  buildClipPlan,
  buildRenderPlan,
};
