/**
 * 규칙 기본값·정규화·검증.
 * 외부 의존성 없는 순수 모듈.
 */

export const CATEGORY_LABELS = Object.freeze({
  dialogue: '대사',
  music: '음악',
  sfx: '효과음',
});

export const GRADE_LABELS = Object.freeze({
  normal: '정상',
  warning: '주의',
  blocked: '차단',
});

export const ACTIONS = Object.freeze({
  HIGH_QUALITY_RESAMPLE: '고품질 리샘플',
  INTEGER_RESAMPLE: '정수비 리샘플',
  DITHER: '디더 적용',
  REQUEST_SOURCE: '원본 재요청',
  NO_CONVERSION: '변환 불필요',
});

export const REASONS = Object.freeze({
  IDENTICAL_RATE: {
    id: 'IDENTICAL_RATE',
    code: '동일규격',
    severity: 'info',
  },
  INTEGER_RATIO: {
    id: 'INTEGER_RATIO',
    code: '정수비변환',
    severity: 'info',
  },
  FRACTIONAL_RATIO: {
    id: 'FRACTIONAL_RATIO',
    code: '비정수비변환',
    severity: 'warn',
  },
  UPSAMPLE_NO_GAIN: {
    id: 'UPSAMPLE_NO_GAIN',
    code: '업샘플무의미',
    severity: 'warn',
  },
  DOWNSAMPLE: {
    id: 'DOWNSAMPLE',
    code: '다운샘플변환',
    severity: 'info',
  },
  BROADCAST_MISMATCH: {
    id: 'BROADCAST_MISMATCH',
    code: '방송규격불일치',
    severity: 'warn',
  },
  DITHER_REQUIRED: {
    id: 'DITHER_REQUIRED',
    code: '비트심도축소디더필요',
    severity: 'warn',
  },
  HIGH_QUALITY_REQUIRED: {
    id: 'HIGH_QUALITY_REQUIRED',
    code: '고품질리샘플필요',
    severity: 'warn',
  },
  LOW_SOURCE_RATE: {
    id: 'LOW_SOURCE_RATE',
    code: '저해상도원본',
    severity: 'warn',
  },
  RATIO_OUT_OF_RANGE: {
    id: 'RATIO_OUT_OF_RANGE',
    code: '허용비율초과',
    severity: 'block',
  },
  LENGTH_ERROR_EXCEEDED: {
    id: 'LENGTH_ERROR_EXCEEDED',
    code: '길이오차초과',
    severity: 'block',
  },
  INVALID_INPUT: {
    id: 'INVALID_INPUT',
    code: '입력오류',
    severity: 'block',
  },
});

export const DEFAULT_RULES = Object.freeze({
  timeline: Object.freeze({
    sampleRate: 48000,
    bitDepth: 16,
    channels: 2,
  }),
  targetBitDepth: 16,
  allowedRatio: Object.freeze({ min: 0.25, max: 4 }),
  maxLengthErrorMs: 0.5,
  broadcastRates: Object.freeze([44100, 48000]),
  highQuality: Object.freeze({
    categories: Object.freeze(['dialogue', 'music']),
    onFractionalRatio: true,
    onBroadcastMismatch: true,
    onUpsample: true,
    minSourceSampleRate: 44100,
  }),
  dither: Object.freeze({
    enabled: true,
  }),
});

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`규칙 ${name} 값은 유한한 숫자여야 합니다.`);
  }
}

function mergeRuleObject(base, override, path) {
  if (override === undefined) return structuredClone(base);
  if (!isPlainObject(override)) {
    throw new TypeError(`규칙 ${path} 값은 객체여야 합니다.`);
  }
  const merged = structuredClone(base);
  for (const [key, value] of Object.entries(override)) {
    if (!(key in base)) {
      throw new TypeError(`알 수 없는 규칙 키: ${path}.${key}`);
    }
    if (isPlainObject(base[key])) {
      merged[key] = mergeRuleObject(base[key], value, `${path}.${key}`);
    } else if (Array.isArray(base[key])) {
      if (!Array.isArray(value)) {
        throw new TypeError(`규칙 ${path}.${key} 값은 배열이어야 합니다.`);
      }
      merged[key] = [...value];
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

/**
 * 기본 규칙에 사용자 규칙을 병합하고 검증한다.
 * @param {object} [input]
 * @returns {object} 정규화된 규칙
 */
export function normalizeRules(input = {}) {
  if (!isPlainObject(input)) {
    throw new TypeError('규칙은 객체여야 합니다.');
  }
  const rules = mergeRuleObject(DEFAULT_RULES, input, 'rules');

  assertFiniteNumber(rules.timeline.sampleRate, 'timeline.sampleRate');
  if (!Number.isInteger(rules.timeline.sampleRate) || rules.timeline.sampleRate <= 0) {
    throw new RangeError('규칙 timeline.sampleRate 는 양의 정수여야 합니다.');
  }
  assertFiniteNumber(rules.timeline.bitDepth, 'timeline.bitDepth');
  if (!Number.isInteger(rules.timeline.bitDepth) || rules.timeline.bitDepth <= 0) {
    throw new RangeError('규칙 timeline.bitDepth 는 양의 정수여야 합니다.');
  }
  assertFiniteNumber(rules.timeline.channels, 'timeline.channels');
  if (!Number.isInteger(rules.timeline.channels) || rules.timeline.channels <= 0) {
    throw new RangeError('규칙 timeline.channels 는 양의 정수여야 합니다.');
  }

  assertFiniteNumber(rules.targetBitDepth, 'targetBitDepth');
  if (!Number.isInteger(rules.targetBitDepth) || rules.targetBitDepth <= 0) {
    throw new RangeError('규칙 targetBitDepth 는 양의 정수여야 합니다.');
  }

  assertFiniteNumber(rules.allowedRatio.min, 'allowedRatio.min');
  assertFiniteNumber(rules.allowedRatio.max, 'allowedRatio.max');
  if (rules.allowedRatio.min <= 0) {
    throw new RangeError('규칙 allowedRatio.min 은 0보다 커야 합니다.');
  }
  if (rules.allowedRatio.max < rules.allowedRatio.min) {
    throw new RangeError('규칙 allowedRatio.max 는 min 이상이어야 합니다.');
  }

  assertFiniteNumber(rules.maxLengthErrorMs, 'maxLengthErrorMs');
  if (rules.maxLengthErrorMs < 0) {
    throw new RangeError('규칙 maxLengthErrorMs 는 0 이상이어야 합니다.');
  }

  if (!Array.isArray(rules.broadcastRates) || rules.broadcastRates.length === 0) {
    throw new RangeError('규칙 broadcastRates 는 비어 있지 않은 배열이어야 합니다.');
  }
  for (const rate of rules.broadcastRates) {
    if (!Number.isInteger(rate) || rate <= 0) {
      throw new RangeError('규칙 broadcastRates 원소는 양의 정수여야 합니다.');
    }
  }

  if (!Array.isArray(rules.highQuality.categories)) {
    throw new TypeError('규칙 highQuality.categories 는 배열이어야 합니다.');
  }
  for (const category of rules.highQuality.categories) {
    if (!(category in CATEGORY_LABELS)) {
      throw new RangeError(`알 수 없는 카테고리: ${category}`);
    }
  }
  for (const key of ['onFractionalRatio', 'onBroadcastMismatch', 'onUpsample']) {
    if (typeof rules.highQuality[key] !== 'boolean') {
      throw new TypeError(`규칙 highQuality.${key} 는 불리언이어야 합니다.`);
    }
  }
  assertFiniteNumber(rules.highQuality.minSourceSampleRate, 'highQuality.minSourceSampleRate');
  if (!Number.isInteger(rules.highQuality.minSourceSampleRate) || rules.highQuality.minSourceSampleRate <= 0) {
    throw new RangeError('규칙 highQuality.minSourceSampleRate 는 양의 정수여야 합니다.');
  }
  if (typeof rules.dither.enabled !== 'boolean') {
    throw new TypeError('규칙 dither.enabled 는 불리언이어야 합니다.');
  }

  return rules;
}
