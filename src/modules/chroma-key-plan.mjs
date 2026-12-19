/**
 * 몬타컷 chroma-key 계획 모듈 (순수 함수, 외부 의존성 없음)
 *
 * 입력 검증 -> 프리셋/오버라이드 해석 -> 강도(0..1) 선형 보간 ->
 * ffmpeg 필터 계획(chromakey + colorchannelmixer despill) 생성.
 * 모든 경계값(0, 1, 파라미터 최소/최대, 지배 채널 마진)은 포함(inclusive)으로 처리한다.
 */

/** 보간 기준이 되는 중립 파라미터(강도 0 = 키잉 없음). */
export const NEUTRAL_PARAMS = Object.freeze({
  similarity: 0,
  blend: 0,
  despill: 0,
});

/** 허용 파라미터 이름(고정 순서). */
export const PARAM_NAMES = Object.freeze(Object.keys(NEUTRAL_PARAMS));

/** 파라미터별 허용 범위(양 끝 포함). */
export const PARAM_RANGES = Object.freeze({
  similarity: Object.freeze({ min: 0, max: 1 }),
  blend: Object.freeze({ min: 0, max: 1 }),
  despill: Object.freeze({ min: 0, max: 1 }),
});

/** 키 컬러 우세 채널 최소 마진(최대 채널 - 차대 채널). 양 끝 포함. */
export const MIN_KEY_DOMINANCE = 0.05;

/** 스필 채널 후보(고정 순서). */
export const SPILL_CHANNELS = Object.freeze(['R', 'G', 'B']);

/** 프리셋 정의(모두 검증된 범위 내 값). */
export const PRESETS = Object.freeze({
  green: Object.freeze({
    keyColor: '#00FF00',
    similarity: 0.18,
    blend: 0.12,
    despill: 0.5,
  }),
  blue: Object.freeze({
    keyColor: '#0000FF',
    similarity: 0.2,
    blend: 0.12,
    despill: 0.5,
  }),
});

export const PRESET_NAMES = Object.freeze(Object.keys(PRESETS));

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
 * "#RRGGBB" 또는 "RRGGBB" 6자리 hex 문자열을 파싱한다.
 * @returns {{ok: true, hex: string, rgb: [number, number, number]} | {ok: false, error: object}}
 */
export function parseHexColor(value, field = 'keyColor') {
  if (typeof value !== 'string') {
    return {
      ok: false,
      error: makeError('INVALID_KEY_COLOR', field, '키 컬러는 #RRGGBB hex 문자열이어야 합니다.'),
    };
  }
  const match = /^#?([0-9a-fA-F]{6})$/.exec(value.trim());
  if (!match) {
    return {
      ok: false,
      error: makeError('INVALID_KEY_COLOR', field, '키 컬러는 #RRGGBB hex 문자열이어야 합니다.'),
    };
  }
  const digits = match[1].toUpperCase();
  const rgb = [
    parseInt(digits.slice(0, 2), 16) / 255,
    parseInt(digits.slice(2, 4), 16) / 255,
    parseInt(digits.slice(4, 6), 16) / 255,
  ];
  return { ok: true, hex: `#${digits}`, rgb };
}

/** RGB(0..1) 배열의 채널 지배 마진(최대 채널 - 차대 채널). */
export function keyColorDominance(rgb) {
  if (!Array.isArray(rgb) || rgb.length !== 3 || !rgb.every(isFiniteNumber)) {
    throw new TypeError('rgb must be an array of 3 finite numbers');
  }
  const ordered = [...rgb].sort((a, b) => b - a);
  return ordered[0] - ordered[1];
}

/** 키 컬러의 우세 채널(R/G/B)을 반환한다. 유효하지 않으면 null. */
export function deriveSpillChannel(keyColor) {
  const parsed = parseHexColor(keyColor);
  if (!parsed.ok) return null;
  const rgb = parsed.rgb;
  let best = 0;
  for (let i = 1; i < 3; i += 1) {
    if (rgb[i] > rgb[best]) best = i;
  }
  return SPILL_CHANNELS[best];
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

/**
 * 오버라이드 객체 검증(알 수 없는 키, 프로토타입 키, 범위 초과, 비숫자, 잘못된 키 컬러).
 */
function validateOverrides(overrides) {
  const errors = [];
  if (overrides === undefined) return errors;
  if (!isPlainObject(overrides)) {
    errors.push(makeError('INVALID_OVERRIDES', 'overrides', 'overrides는 일반 객체여야 합니다.'));
    return errors;
  }
  for (const key of Object.keys(overrides)) {
    if (key === 'keyColor') {
      const parsed = parseHexColor(overrides.keyColor, 'overrides.keyColor');
      if (!parsed.ok) errors.push(parsed.error);
      continue;
    }
    if (!Object.hasOwn(PARAM_RANGES, key)) {
      errors.push(makeError('UNKNOWN_PARAM', `overrides.${key}`, `알 수 없는 파라미터입니다: ${key}`));
      continue;
    }
    const value = overrides[key];
    if (!isFiniteNumber(value)) {
      errors.push(makeError('INVALID_PARAM', `overrides.${key}`, `${key}는 유한한 숫자여야 합니다.`));
      continue;
    }
    const range = PARAM_RANGES[key];
    if (value < range.min || value > range.max) {
      errors.push(
        makeError(
          'PARAM_OUT_OF_RANGE',
          `overrides.${key}`,
          `${key}는 ${range.min} 이상 ${range.max} 이하여야 합니다.`,
        ),
      );
    }
  }
  return errors;
}

/**
 * 단일 클립 chroma-key 입력 검증.
 * 입력: { clipId, preset, intensity, overrides? }
 * overrides 허용 키: keyColor, similarity, blend, despill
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

  const presetOk = typeof preset === 'string' && Object.hasOwn(PRESETS, preset);
  if (!presetOk) {
    errors.push(makeError('UNKNOWN_PRESET', 'preset', `알 수 없는 프리셋입니다: ${String(preset)}`));
  }

  errors.push(...validateIntensity(intensity).errors);
  const overrideErrors = validateOverrides(overrides);
  errors.push(...overrideErrors);

  // 유효 키 컬러의 지배 채널 마진 검증(오버라이드가 유효할 때만).
  if (presetOk) {
    let effectiveKey = PRESETS[preset].keyColor;
    if (isPlainObject(overrides) && Object.hasOwn(overrides, 'keyColor')) {
      const parsed = parseHexColor(overrides.keyColor, 'overrides.keyColor');
      if (parsed.ok) effectiveKey = parsed.hex;
      else effectiveKey = null;
    }
    if (effectiveKey !== null) {
      const parsed = parseHexColor(effectiveKey);
      if (parsed.ok && keyColorDominance(parsed.rgb) < MIN_KEY_DOMINANCE) {
        errors.push(
          makeError(
            'KEY_COLOR_NOT_DOMINANT',
            'overrides.keyColor',
            `키 컬러는 우세 채널 마진이 ${MIN_KEY_DOMINANCE} 이상이어야 합니다.`,
          ),
        );
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * 프리셋 + 오버라이드를 합친 유효 파라미터(강도 적용 전).
 * 검증 없이 호출하면 알 수 없는 프리셋/잘못된 오버라이드에 대해 null 을 반환한다.
 * 반환: { keyColor, similarity, blend, despill }
 */
export function resolveParams(preset, overrides = undefined) {
  if (typeof preset !== 'string' || !Object.hasOwn(PRESETS, preset)) return null;
  const base = PRESETS[preset];
  const merged = {
    keyColor: base.keyColor,
    similarity: base.similarity,
    blend: base.blend,
    despill: base.despill,
  };
  if (overrides !== undefined) {
    if (!isPlainObject(overrides)) return null;
    for (const key of Object.keys(overrides)) {
      if (key === 'keyColor') {
        const parsed = parseHexColor(overrides.keyColor);
        if (!parsed.ok) return null;
        merged.keyColor = parsed.hex;
      } else if (Object.hasOwn(PARAM_RANGES, key)) {
        merged[key] = overrides[key];
      }
    }
  }
  return merged;
}

/**
 * 숫자 파라미터를 중립값에서 강도만큼 선형 보간한다.
 * intensity=0 -> NEUTRAL_PARAMS, intensity=1 -> params 그대로.
 */
export function interpolateParams(params, intensity) {
  if (!isFiniteNumber(intensity) || intensity < 0 || intensity > 1) {
    throw new RangeError('intensity must be a finite number in [0, 1]');
  }
  const out = {};
  for (const key of PARAM_NAMES) {
    const base = NEUTRAL_PARAMS[key];
    const target = params[key];
    out[key] = roundTo(base + (target - base) * intensity, 6);
  }
  return out;
}

/**
 * 클립 입력을 검증하고 보간된 유효 파라미터와 키 컬러/스필 채널을 반환한다.
 * @returns {{ok: true, keyColor: string, spillChannel: string, params: object} | {ok: false, errors: Array}}
 */
export function resolveKey(clip) {
  const { ok, errors } = validateClip(clip);
  if (!ok) return { ok: false, errors };
  const effective = resolveParams(clip.preset, clip.overrides);
  const params = interpolateParams(effective, clip.intensity);
  const spillChannel = deriveSpillChannel(effective.keyColor);
  return { ok: true, keyColor: effective.keyColor, spillChannel, params };
}

/** 숫자를 필터 문자열용으로 안정적으로 포맷(지수 표기 방지, -0 제거). */
export function formatNumber(value, digits = 4) {
  const rounded = roundTo(value, digits);
  if (rounded === 0) return '0';
  return String(rounded);
}

function chromakeySegment(params, keyColor) {
  const similarity = roundTo(clamp(params.similarity, 0, 1), 4);
  const blend = roundTo(clamp(params.blend, 0, 1), 4);
  if (similarity === 0 && blend === 0) return null;
  const parsed = parseHexColor(keyColor);
  if (!parsed.ok) {
    throw new TypeError('keyColor must be a valid hex color string');
  }
  const ffColor = `0x${parsed.hex.slice(1)}`;
  return `chromakey=color=${ffColor}:similarity=${formatNumber(similarity)}:blend=${formatNumber(blend)}:yuv=0`;
}

function despillSegment(params, keyColor) {
  const strength = roundTo(clamp(params.despill, 0, 1), 4);
  if (strength === 0) return null;
  const parsed = parseHexColor(keyColor);
  if (!parsed.ok) {
    throw new TypeError('keyColor must be a valid hex color string');
  }
  const rgb = parsed.rgb;
  let best = 0;
  for (let i = 1; i < 3; i += 1) {
    if (rgb[i] > rgb[best]) best = i;
  }
  const channel = SPILL_CHANNELS[best].toLowerCase();
  const others = SPILL_CHANNELS.map((c) => c.toLowerCase()).filter((c) => c !== channel);
  const own = roundTo(1 - strength, 4);
  const half = roundTo(strength / 2, 4);
  const parts = [
    `${channel}${channel}=${formatNumber(own)}`,
    `${channel}${others[0]}=${formatNumber(half)}`,
    `${channel}${others[1]}=${formatNumber(half)}`,
  ];
  return `colorchannelmixer=${parts.join(':')}`;
}

/**
 * 보간된 파라미터 + 키 컬러 -> ffmpeg 비디오 필터 세그먼트 배열.
 * 순서는 항상 chromakey -> colorchannelmixer(despill) 로 결정적이다.
 */
export function buildFilters(params, keyColor) {
  const filters = [];
  for (const segment of [chromakeySegment(params, keyColor), despillSegment(params, keyColor)]) {
    if (segment !== null) filters.push(segment);
  }
  return filters;
}

/**
 * 단일 클립의 ffmpeg 필터 계획.
 * 검증 실패 시 {ok:false, errors}. 성공 시 필터 체인/중립 여부 포함.
 */
export function buildClipPlan(clip) {
  const resolved = resolveKey(clip);
  if (!resolved.ok) return { ok: false, errors: resolved.errors };
  const filters = buildFilters(resolved.params, resolved.keyColor);
  return {
    ok: true,
    clipId: clip.clipId,
    preset: clip.preset,
    intensity: clip.intensity,
    keyColor: resolved.keyColor,
    spillChannel: resolved.spillChannel,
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
  const summary = { total: 0, valid: 0, invalid: 0, neutral: 0, keyed: 0 };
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
    else summary.keyed += 1;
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
  MIN_KEY_DOMINANCE,
  SPILL_CHANNELS,
  PRESETS,
  PRESET_NAMES,
  clamp,
  roundTo,
  parseHexColor,
  keyColorDominance,
  deriveSpillChannel,
  validateIntensity,
  validateClip,
  resolveParams,
  interpolateParams,
  resolveKey,
  formatNumber,
  buildFilters,
  buildClipPlan,
  buildRenderPlan,
};
