/**
 * 몬타컷 컬러 보정·LUT 적용 계획 검사 규칙과 사유 코드 정의.
 * 외부 의존성 없이 순수 데이터/함수만 사용한다.
 */

export const STEP_NAMES = Object.freeze([
  'colorSpaceConvert',
  'whiteBalance',
  'exposure',
  'lut',
]);

export const STEP_LABELS = Object.freeze({
  colorSpaceConvert: '색공간 변환',
  whiteBalance: '화이트밸런스 보정',
  exposure: '노출 보정',
  lut: 'LUT 적용',
});

export const STATUS_LABELS = Object.freeze({
  pass: '통과',
  warning: '경고',
  block: '차단',
});

export const PRIORITY_LABELS = Object.freeze({
  1: 'P1',
  2: 'P2',
  3: 'P3',
});

export const DEFAULT_RULES = Object.freeze({
  /** 지원하는 입력 색공간 표 */
  supportedColorSpaces: Object.freeze([
    'rec709',
    'rec2020',
    'displayp3',
    'logc3',
    'slog3',
    'acescg',
  ]),
  /** LUT 강도 허용 범위 (포함) */
  lutIntensityRange: Object.freeze({ min: 0, max: 1 }),
  /** 규칙상 LUT 강도 상한 (허용 범위와 별개로 차단) */
  maxLutIntensity: 0.85,
  /** 피부톤 보호 없이 경고할 고강도 LUT 기준 (이상) */
  highIntensityThreshold: 0.7,
  /** 필수 단계 순서 */
  requiredStepOrder: Object.freeze([
    'colorSpaceConvert',
    'whiteBalance',
    'exposure',
    'lut',
  ]),
  /** 반드시 포함해야 하는 단계 */
  requiredSteps: Object.freeze(['colorSpaceConvert', 'lut']),
  /** 색온도 극단값 경고 범위 (K, 포함) */
  colorTempRangeK: Object.freeze({ min: 2500, max: 9000 }),
  /** 노출 EV 극단값 경고 범위 (포함) */
  exposureRangeEv: Object.freeze({ min: -6, max: 6 }),
  /** 단계 순서 역전 시 판정: 'block' | 'warning' */
  orderViolationSeverity: 'block',
});

/**
 * 사유 코드 정의. severity 는 기본값이며 orderViolationSeverity 등 규칙으로
 * 일부 코드의 판정이 바뀔 수 있다.
 */
export const REASON_DEFINITIONS = Object.freeze({
  INVALID_CLIP_DATA: {
    severity: 'block',
    label: '클립 메타데이터 형식 오류',
  },
  INVALID_CLIP_ID: {
    severity: 'block',
    label: '클립 식별자 누락·형식 오류',
  },
  DUPLICATE_CLIP_ID: {
    severity: 'block',
    label: '중복 클립 식별자',
  },
  INVALID_COLORSPACE: {
    severity: 'block',
    label: '입력 색공간 누락·형식 오류',
  },
  UNSUPPORTED_COLORSPACE: {
    severity: 'block',
    label: '지원하지 않는 입력 색공간',
  },
  COLORSPACE_CONVERT_MISSING: {
    severity: 'block',
    label: '색공간 변환 단계 누락',
  },
  INVALID_STEPS: {
    severity: 'block',
    label: '단계 목록 형식 오류',
  },
  DUPLICATE_STEP: {
    severity: 'block',
    label: '중복 단계',
  },
  LUT_STEP_MISSING: {
    severity: 'block',
    label: 'LUT 적용 단계 누락',
  },
  MISSING_REQUIRED_STEP: {
    severity: 'block',
    label: '필수 단계 누락',
  },
  STEP_ORDER_INVERTED: {
    severity: 'block',
    label: '단계 순서 역전',
  },
  UNKNOWN_STEP: {
    severity: 'warning',
    label: '알 수 없는 단계',
  },
  LUT_INTENSITY_INVALID: {
    severity: 'block',
    label: 'LUT 강도 값 오류',
  },
  LUT_INTENSITY_OUT_OF_RANGE: {
    severity: 'block',
    label: 'LUT 강도 허용 범위 초과',
  },
  LUT_INTENSITY_EXCEEDS_MAX: {
    severity: 'block',
    label: 'LUT 강도 규칙 상한 초과',
  },
  LUT_ID_MISSING: {
    severity: 'block',
    label: 'LUT 식별자 누락',
  },
  INVALID_COLOR_TEMP: {
    severity: 'block',
    label: '색온도 값 오류',
  },
  COLOR_TEMP_EXTREME: {
    severity: 'warning',
    label: '색온도 극단값',
  },
  INVALID_EXPOSURE: {
    severity: 'block',
    label: '노출 EV 값 오류',
  },
  EXPOSURE_EXTREME: {
    severity: 'warning',
    label: '노출 EV 극단값',
  },
  SKIN_PROTECT_MISSING: {
    severity: 'warning',
    label: '피부톤 보호 없는 고강도 LUT',
  },
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function mergeRange(base, override, name) {
  if (override === undefined) {
    return Object.freeze({ ...base });
  }
  if (!isPlainObject(override)) {
    throw new TypeError(`rules.${name}는 객체여야 합니다.`);
  }
  const merged = { ...base, ...override };
  if (!Number.isFinite(merged.min) || !Number.isFinite(merged.max)) {
    throw new TypeError(`rules.${name}.min/max는 유한한 숫자여야 합니다.`);
  }
  if (merged.min > merged.max) {
    throw new RangeError(`rules.${name}.min은 max보다 클 수 없습니다.`);
  }
  return Object.freeze(merged);
}

/**
 * 기본 규칙에 부분 덮어쓰기를 적용해 새 규칙 객체를 만든다.
 * @param {object} [overrides]
 * @returns {object}
 */
export function mergeRules(overrides = {}) {
  if (!isPlainObject(overrides)) {
    throw new TypeError('규칙 덮어쓰기는 객체여야 합니다.');
  }
  const merged = { ...DEFAULT_RULES, ...overrides };

  for (const key of ['supportedColorSpaces', 'requiredStepOrder', 'requiredSteps']) {
    if (!Array.isArray(merged[key])) {
      throw new TypeError(`rules.${key}는 배열이어야 합니다.`);
    }
    merged[key] = Object.freeze([...merged[key]]);
  }
  if (!merged.supportedColorSpaces.every((s) => typeof s === 'string' && s.length > 0)) {
    throw new TypeError('rules.supportedColorSpaces는 비어 있지 않은 문자열 배열이어야 합니다.');
  }
  if (!merged.requiredStepOrder.every((s) => typeof s === 'string' && s.length > 0)) {
    throw new TypeError('rules.requiredStepOrder는 비어 있지 않은 문자열 배열이어야 합니다.');
  }
  if (!merged.requiredSteps.every((s) => typeof s === 'string' && s.length > 0)) {
    throw new TypeError('rules.requiredSteps는 비어 있지 않은 문자열 배열이어야 합니다.');
  }

  merged.lutIntensityRange = mergeRange(
    DEFAULT_RULES.lutIntensityRange,
    overrides.lutIntensityRange,
    'lutIntensityRange',
  );
  merged.colorTempRangeK = mergeRange(
    DEFAULT_RULES.colorTempRangeK,
    overrides.colorTempRangeK,
    'colorTempRangeK',
  );
  merged.exposureRangeEv = mergeRange(
    DEFAULT_RULES.exposureRangeEv,
    overrides.exposureRangeEv,
    'exposureRangeEv',
  );

  if (!Number.isFinite(merged.maxLutIntensity)) {
    throw new TypeError('rules.maxLutIntensity는 유한한 숫자여야 합니다.');
  }
  if (!Number.isFinite(merged.highIntensityThreshold)) {
    throw new TypeError('rules.highIntensityThreshold는 유한한 숫자여야 합니다.');
  }
  if (merged.orderViolationSeverity !== 'block' && merged.orderViolationSeverity !== 'warning') {
    throw new RangeError("rules.orderViolationSeverity는 'block' 또는 'warning'이어야 합니다.");
  }

  return Object.freeze(merged);
}
