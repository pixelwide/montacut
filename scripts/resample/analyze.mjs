/**
 * 합성 메타데이터 기반 오디오 샘플레이트 변환 계획 판정기.
 * 실제 오디오를 읽지 않고 순수 계산만 수행한다.
 */

import {
  ACTIONS,
  CATEGORY_LABELS,
  GRADE_LABELS,
  REASONS,
  normalizeRules,
} from './rules.mjs';

export function gcd(a, b) {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

export function formatRateLabel(rate) {
  if (!Number.isFinite(rate)) return String(rate);
  if (rate <= 0) return `${rate}Hz`;
  if (rate % 1000 === 0) return `${rate / 1000}kHz`;
  if (rate % 100 === 0) return `${(rate / 1000).toFixed(1)}kHz`;
  return `${rate}Hz`;
}

/**
 * 변환 비율(타임라인/원본)을 기약분수로 단순화하고 유형을 분류한다.
 * @param {number} sourceSampleRate
 * @param {number} timelineSampleRate
 */
export function simplifyRatio(sourceSampleRate, timelineSampleRate) {
  if (!Number.isInteger(sourceSampleRate) || sourceSampleRate <= 0) {
    throw new RangeError('sourceSampleRate 는 양의 정수여야 합니다.');
  }
  if (!Number.isInteger(timelineSampleRate) || timelineSampleRate <= 0) {
    throw new RangeError('timelineSampleRate 는 양의 정수여야 합니다.');
  }
  const divisor = gcd(sourceSampleRate, timelineSampleRate);
  const numerator = timelineSampleRate / divisor;
  const denominator = sourceSampleRate / divisor;
  const ratio = timelineSampleRate / sourceSampleRate;

  let kind;
  if (numerator === denominator) {
    kind = 'identical';
  } else if (denominator === 1) {
    kind = 'integer-up';
  } else if (numerator === 1) {
    kind = 'integer-down';
  } else {
    kind = 'fractional';
  }

  return {
    sourceSampleRate,
    timelineSampleRate,
    numerator,
    denominator,
    label: `${numerator}:${denominator}`,
    ratio,
    kind,
    integerRatio: kind !== 'fractional',
    isUpsample: timelineSampleRate > sourceSampleRate,
    isDownsample: timelineSampleRate < sourceSampleRate,
  };
}

/**
 * 반올림 방식(사사오입)으로 예상 출력 샘플 수와 길이 오차를 계산한다.
 * 부동소수점 누적 오차를 피하기 위해 정수 분자/분모로 계산한다.
 */
export function computeOutputLength(sourceSampleRate, timelineSampleRate, lengthSamples) {
  if (!Number.isInteger(lengthSamples) || lengthSamples <= 0) {
    throw new RangeError('lengthSamples 는 양의 정수여야 합니다.');
  }
  const ratioInfo = simplifyRatio(sourceSampleRate, timelineSampleRate);
  const { numerator, denominator } = ratioInfo;
  const scaled = lengthSamples * numerator;
  const whole = Math.floor(scaled / denominator);
  const remainder = scaled - whole * denominator;
  const rounded = whole + (remainder * 2 >= denominator ? 1 : 0);
  const errorNumerator = Math.abs(rounded * denominator - scaled);
  const lengthErrorSamples = errorNumerator / denominator;
  const lengthErrorMs = (lengthErrorSamples / timelineSampleRate) * 1000;
  const sourceDurationMs = (lengthSamples / sourceSampleRate) * 1000;
  const outputDurationMs = (rounded / timelineSampleRate) * 1000;

  return {
    ...ratioInfo,
    exactOutputSamples: scaled / denominator,
    expectedOutputSamples: rounded,
    lengthErrorSamples,
    lengthErrorMs,
    sourceDurationMs,
    outputDurationMs,
    durationDeltaMs: outputDurationMs - sourceDurationMs,
  };
}

export function detectBroadcastMismatch(sourceSampleRate, timelineSampleRate, broadcastRates) {
  if (sourceSampleRate === timelineSampleRate) return null;
  const set = new Set(broadcastRates);
  if (set.has(sourceSampleRate) && set.has(timelineSampleRate)) {
    return {
      transition: `${formatRateLabel(sourceSampleRate)}→${formatRateLabel(timelineSampleRate)}`,
      pair: [sourceSampleRate, timelineSampleRate],
    };
  }
  return null;
}

function collectHighQualityReasons(clip, rules, ratioInfo, broadcastMismatch) {
  if (ratioInfo.kind === 'identical') return [];
  const hq = rules.highQuality;
  const reasons = [];
  if (hq.categories.includes(clip.category)) {
    reasons.push(`${CATEGORY_LABELS[clip.category]} 카테고리`);
  }
  if (hq.onFractionalRatio && ratioInfo.kind === 'fractional') {
    reasons.push('비정수비 변환');
  }
  if (hq.onBroadcastMismatch && broadcastMismatch) {
    reasons.push('방송 규격 불일치');
  }
  if (hq.onUpsample && ratioInfo.isUpsample) {
    reasons.push('업샘플 변환');
  }
  if (clip.sourceSampleRate < hq.minSourceSampleRate) {
    reasons.push(
      `저해상도 원본(${clip.sourceSampleRate}Hz < ${hq.minSourceSampleRate}Hz)`,
    );
  }
  return reasons;
}

function makeReason(def, message) {
  return {
    id: def.id,
    code: def.code,
    severity: def.severity,
    message,
  };
}

function validateClip(clip, rules, index) {
  const errors = [];
  if (typeof clip !== 'object' || clip === null || Array.isArray(clip)) {
    return { errors: ['클립 항목이 객체가 아닙니다.'], id: `clip-${index + 1}` };
  }
  const id =
    typeof clip.id === 'string' && clip.id.trim() !== ''
      ? clip.id
      : `clip-${index + 1}`;
  if (typeof clip.id !== 'string' || clip.id.trim() === '') {
    errors.push('id 는 비어 있지 않은 문자열이어야 합니다.');
  }
  if (typeof clip.label !== 'string' || clip.label.trim() === '') {
    errors.push('label 은 비어 있지 않은 문자열이어야 합니다.');
  }
  if (!Object.hasOwn(CATEGORY_LABELS, clip.category)) {
    errors.push(`category 는 dialogue/music/sfx 중 하나여야 합니다(현재: ${String(clip.category)}).`);
  }
  const timelineRate = clip.timelineSampleRate ?? rules.timeline.sampleRate;
  const targetBitDepth =
    clip.targetBitDepth ?? clip.timelineBitDepth ?? rules.targetBitDepth;
  const numericChecks = [
    ['sourceSampleRate', clip.sourceSampleRate],
    ['timelineSampleRate', timelineRate],
    ['sourceChannels', clip.sourceChannels],
    ['sourceBitDepth', clip.sourceBitDepth],
    ['lengthSamples', clip.lengthSamples],
    ['targetBitDepth', targetBitDepth],
  ];
  for (const [name, value] of numericChecks) {
    if (!Number.isInteger(value) || value <= 0) {
      errors.push(`${name} 는 양의 정수여야 합니다(현재: ${String(value)}).`);
    }
  }
  return { errors, id, timelineRate, targetBitDepth };
}

function buildInvalidResult(clip, rules, index, validation) {
  const safeClip = typeof clip === 'object' && clip !== null ? clip : {};
  const sourceSampleRate = safeClip.sourceSampleRate;
  const timelineRate =
    safeClip.timelineSampleRate ?? rules.timeline.sampleRate;
  const targetBitDepth =
    safeClip.targetBitDepth ?? safeClip.timelineBitDepth ?? rules.targetBitDepth;
  const reason = makeReason(
    REASONS.INVALID_INPUT,
    `입력 메타데이터 오류: ${validation.errors.join(' ')}`,
  );
  return {
    id: validation.id,
    label: typeof safeClip.label === 'string' ? safeClip.label : '',
    category: safeClip.category ?? null,
    categoryLabel: CATEGORY_LABELS[safeClip.category] ?? '알 수 없음',
    source: {
      sampleRate: sourceSampleRate ?? null,
      channels: safeClip.sourceChannels ?? null,
      bitDepth: safeClip.sourceBitDepth ?? null,
      lengthSamples: safeClip.lengthSamples ?? null,
      durationMs: null,
    },
    timeline: {
      sampleRate: timelineRate ?? null,
      bitDepth: targetBitDepth ?? null,
    },
    ratio: null,
    ratioFraction: null,
    ratioKind: 'invalid',
    integerRatio: false,
    isUpsample: false,
    isDownsample: false,
    broadcastMismatch: false,
    broadcastTransition: null,
    expectedOutputSamples: null,
    exactOutputSamples: null,
    lengthErrorSamples: null,
    lengthErrorMs: null,
    outputDurationMs: null,
    durationDeltaMs: null,
    bitDepthReduction: false,
    ditherRequired: false,
    highQualityRequired: false,
    highQualityReasons: [],
    grade: 'blocked',
    gradeLabel: GRADE_LABELS.blocked,
    reasons: [reason],
    reasonCodes: [reason.code],
    actions: [ACTIONS.REQUEST_SOURCE],
  };
}

function evaluateClipNormalized(clip, rules, index) {
  const validation = validateClip(clip, rules, index);
  if (validation.errors.length > 0) {
    return buildInvalidResult(clip, rules, index, validation);
  }

  const id = clip.id;
  const timelineRate = validation.timelineRate;
  const targetBitDepth = validation.targetBitDepth;
  const lengthInfo = computeOutputLength(
    clip.sourceSampleRate,
    timelineRate,
    clip.lengthSamples,
  );
  const ratioInfo = {
    kind: lengthInfo.kind,
    numerator: lengthInfo.numerator,
    denominator: lengthInfo.denominator,
    label: lengthInfo.label,
    ratio: lengthInfo.ratio,
    integerRatio: lengthInfo.integerRatio,
    isUpsample: lengthInfo.isUpsample,
    isDownsample: lengthInfo.isDownsample,
  };
  const broadcastMismatch = detectBroadcastMismatch(
    clip.sourceSampleRate,
    timelineRate,
    rules.broadcastRates,
  );
  const highQualityReasons = collectHighQualityReasons(
    clip,
    rules,
    ratioInfo,
    broadcastMismatch,
  );
  const highQualityRequired =
    ratioInfo.kind !== 'identical' && highQualityReasons.length > 0;
  const bitDepthReduction = clip.sourceBitDepth > targetBitDepth;
  const ditherRequired = rules.dither.enabled && bitDepthReduction;

  const reasons = [];
  const pushReason = (def, message) => {
    if (!reasons.some((existing) => existing.id === def.id)) {
      reasons.push(makeReason(def, message));
    }
  };

  if (ratioInfo.kind === 'identical') {
    pushReason(
      REASONS.IDENTICAL_RATE,
      `원본과 타임라인 샘플레이트가 동일합니다(${formatRateLabel(clip.sourceSampleRate)}).`,
    );
  } else if (ratioInfo.kind === 'integer-up' || ratioInfo.kind === 'integer-down') {
    pushReason(
      REASONS.INTEGER_RATIO,
      `정수비 변환(${ratioInfo.label})입니다.`,
    );
  } else {
    pushReason(
      REASONS.FRACTIONAL_RATIO,
      `비정수비 변환(${ratioInfo.label})으로 리샘플 품질 저하 위험이 있습니다.`,
    );
  }

  if (ratioInfo.isUpsample) {
    pushReason(
      REASONS.UPSAMPLE_NO_GAIN,
      `업샘플(${formatRateLabel(clip.sourceSampleRate)}→${formatRateLabel(timelineRate)})은 원본에 없는 고주파를 복원하지 못합니다.`,
    );
  } else if (ratioInfo.isDownsample) {
    pushReason(
      REASONS.DOWNSAMPLE,
      `다운샘플(${formatRateLabel(clip.sourceSampleRate)}→${formatRateLabel(timelineRate)}) 변환입니다.`,
    );
  }

  if (broadcastMismatch) {
    pushReason(
      REASONS.BROADCAST_MISMATCH,
      `${formatRateLabel(clip.sourceSampleRate)}↔${formatRateLabel(timelineRate)} 방송 규격 불일치(${broadcastMismatch.transition})입니다.`,
    );
  }

  if (ditherRequired) {
    pushReason(
      REASONS.DITHER_REQUIRED,
      `비트심도 축소(${clip.sourceBitDepth}bit→${targetBitDepth}bit)로 디더 적용이 필요합니다.`,
    );
  }

  if (highQualityRequired) {
    pushReason(
      REASONS.HIGH_QUALITY_REQUIRED,
      `고품질 리샘플 필요 조건: ${highQualityReasons.join(', ')}.`,
    );
  }

  if (ratioInfo.kind !== 'identical' && clip.sourceSampleRate < rules.highQuality.minSourceSampleRate) {
    pushReason(
      REASONS.LOW_SOURCE_RATE,
      `원본 샘플레이트 ${clip.sourceSampleRate}Hz가 최소 권장 ${rules.highQuality.minSourceSampleRate}Hz보다 낮습니다.`,
    );
  }

  if (ratioInfo.ratio < rules.allowedRatio.min || ratioInfo.ratio > rules.allowedRatio.max) {
    pushReason(
      REASONS.RATIO_OUT_OF_RANGE,
      `변환 비율 ${ratioInfo.ratio.toFixed(4)}(${ratioInfo.label})이(가) 허용 범위 ${rules.allowedRatio.min}~${rules.allowedRatio.max} 밖입니다.`,
    );
  }

  if (lengthInfo.lengthErrorMs > rules.maxLengthErrorMs + 1e-12) {
    pushReason(
      REASONS.LENGTH_ERROR_EXCEEDED,
      `예상 길이 오차 ${lengthInfo.lengthErrorMs.toFixed(6)}ms가 최대 허용 ${rules.maxLengthErrorMs}ms를 초과했습니다.`,
    );
  }

  const hasBlock = reasons.some((reason) => reason.severity === 'block');
  const hasWarn = reasons.some((reason) => reason.severity === 'warn');
  const grade = hasBlock ? 'blocked' : hasWarn ? 'warning' : 'normal';

  let actions;
  if (hasBlock) {
    actions = [ACTIONS.REQUEST_SOURCE];
  } else {
    actions = [];
    if (ratioInfo.kind !== 'identical') {
      if (
        highQualityRequired ||
        ratioInfo.kind === 'fractional' ||
        broadcastMismatch ||
        ratioInfo.isUpsample
      ) {
        actions.push(ACTIONS.HIGH_QUALITY_RESAMPLE);
      } else {
        actions.push(ACTIONS.INTEGER_RESAMPLE);
      }
    }
    if (ditherRequired) actions.push(ACTIONS.DITHER);
    if (actions.length === 0) actions.push(ACTIONS.NO_CONVERSION);
  }

  return {
    id,
    label: clip.label,
    category: clip.category,
    categoryLabel: CATEGORY_LABELS[clip.category],
    source: {
      sampleRate: clip.sourceSampleRate,
      channels: clip.sourceChannels,
      bitDepth: clip.sourceBitDepth,
      lengthSamples: clip.lengthSamples,
      durationMs: lengthInfo.sourceDurationMs,
    },
    timeline: {
      sampleRate: timelineRate,
      bitDepth: targetBitDepth,
    },
    ratio: ratioInfo.ratio,
    ratioFraction: {
      numerator: ratioInfo.numerator,
      denominator: ratioInfo.denominator,
      label: ratioInfo.label,
    },
    ratioKind: ratioInfo.kind,
    integerRatio: ratioInfo.integerRatio,
    isUpsample: ratioInfo.isUpsample,
    isDownsample: ratioInfo.isDownsample,
    broadcastMismatch: Boolean(broadcastMismatch),
    broadcastTransition: broadcastMismatch ? broadcastMismatch.transition : null,
    expectedOutputSamples: lengthInfo.expectedOutputSamples,
    exactOutputSamples: lengthInfo.exactOutputSamples,
    lengthErrorSamples: lengthInfo.lengthErrorSamples,
    lengthErrorMs: lengthInfo.lengthErrorMs,
    outputDurationMs: lengthInfo.outputDurationMs,
    durationDeltaMs: lengthInfo.durationDeltaMs,
    bitDepthReduction,
    ditherRequired,
    highQualityRequired,
    highQualityReasons,
    grade,
    gradeLabel: GRADE_LABELS[grade],
    reasons,
    reasonCodes: reasons.map((reason) => reason.code),
    actions,
  };
}

/**
 * 클립 1건을 판정한다.
 * @param {object} clip
 * @param {object} [rulesInput]
 */
export function evaluateClip(clip, rulesInput = {}) {
  const rules = normalizeRules(rulesInput);
  return evaluateClipNormalized(clip, rules, 0);
}

function tally(values) {
  const counts = {};
  for (const value of values) {
    counts[value] = (counts[value] ?? 0) + 1;
  }
  return counts;
}

/**
 * 클립 목록 전체를 판정하고 요약을 만든다.
 * @param {object[]} clips
 * @param {object} [rulesInput]
 */
export function evaluatePlan(clips, rulesInput = {}) {
  if (!Array.isArray(clips)) {
    throw new TypeError('클립 목록은 배열이어야 합니다.');
  }
  const rules = normalizeRules(rulesInput);
  const results = clips.map((clip, index) =>
    evaluateClipNormalized(clip, rules, index),
  );
  const counts = { normal: 0, warning: 0, blocked: 0 };
  for (const result of results) {
    counts[result.grade] += 1;
  }
  const reasonCounts = tally(
    results.flatMap((result) => result.reasonCodes),
  );
  const actionCounts = tally(
    results.flatMap((result) => result.actions),
  );

  return {
    rules,
    clips: results,
    summary: {
      total: results.length,
      counts,
      reasonCounts,
      actionCounts,
      blockedIds: results.filter((r) => r.grade === 'blocked').map((r) => r.id),
      warningIds: results.filter((r) => r.grade === 'warning').map((r) => r.id),
      normalIds: results.filter((r) => r.grade === 'normal').map((r) => r.id),
    },
  };
}
