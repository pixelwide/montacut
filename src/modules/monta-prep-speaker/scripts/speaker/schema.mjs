/**
 * 입력 스키마 검증 및 정규화.
 * 합성 인식 세그먼트 목록을 받아 검사기가 바로 사용할 수 있는 구조로 만든다.
 */

export class SchemaError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SchemaError';
  }
}

export const DEFAULT_POLICY = Object.freeze({
  minSegmentMs: 300,
  maxSpeakers: 4,
  overlapToleranceMs: 100,
  lowConfidenceThreshold: 0.6,
  lowConfidenceRatioThreshold: 0.5,
  transitionWindowMs: 5000,
  maxTransitionsPerWindow: 3,
  cutBoundaryToleranceMs: 0,
});

const POLICY_RULES = Object.freeze({
  minSegmentMs: { min: 0 },
  maxSpeakers: { min: 1, integer: true },
  overlapToleranceMs: { min: 0 },
  lowConfidenceThreshold: { min: 0, max: 1 },
  lowConfidenceRatioThreshold: { min: 0, max: 1 },
  transitionWindowMs: { min: 1 },
  maxTransitionsPerWindow: { min: 1, integer: true },
  cutBoundaryToleranceMs: { min: 0 },
});

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertFiniteNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SchemaError(`${label} 값은 유한한 숫자여야 합니다.`);
  }
}

function normalizePolicy(rawPolicy) {
  if (rawPolicy === undefined) {
    return { ...DEFAULT_POLICY };
  }
  if (!isPlainObject(rawPolicy)) {
    throw new SchemaError('policy 는 객체여야 합니다.');
  }
  const policy = { ...DEFAULT_POLICY };
  for (const [key, rule] of Object.entries(POLICY_RULES)) {
    if (rawPolicy[key] === undefined) continue;
    const value = rawPolicy[key];
    assertFiniteNumber(value, `policy.${key}`);
    if (rule.integer && !Number.isInteger(value)) {
      throw new SchemaError(`policy.${key} 는 정수여야 합니다.`);
    }
    if (rule.min !== undefined && value < rule.min) {
      throw new SchemaError(`policy.${key} 는 ${rule.min} 이상이어야 합니다.`);
    }
    if (rule.max !== undefined && value > rule.max) {
      throw new SchemaError(`policy.${key} 는 ${rule.max} 이하여야 합니다.`);
    }
    policy[key] = value;
  }
  return policy;
}

function normalizeTimeline(rawTimeline) {
  if (!isPlainObject(rawTimeline)) {
    throw new SchemaError('timeline 은 객체여야 합니다.');
  }
  assertFiniteNumber(rawTimeline.durationMs, 'timeline.durationMs');
  if (rawTimeline.durationMs <= 0) {
    throw new SchemaError('timeline.durationMs 는 0보다 커야 합니다.');
  }
  const rawBoundaries = rawTimeline.cutBoundariesMs ?? [];
  if (!Array.isArray(rawBoundaries)) {
    throw new SchemaError('timeline.cutBoundariesMs 는 배열이어야 합니다.');
  }
  const cutBoundariesMs = rawBoundaries.map((value, index) => {
    assertFiniteNumber(value, `timeline.cutBoundariesMs[${index}]`);
    if (value < 0 || value > rawTimeline.durationMs) {
      throw new SchemaError(
        `timeline.cutBoundariesMs[${index}] 는 0 이상 타임라인 길이 이하여야 합니다.`,
      );
    }
    return value;
  });
  cutBoundariesMs.sort((a, b) => a - b);
  return { durationMs: rawTimeline.durationMs, cutBoundariesMs };
}

function normalizeWord(rawWord, segmentIndex, wordIndex) {
  const label = `segments[${segmentIndex}].words[${wordIndex}]`;
  if (!isPlainObject(rawWord)) {
    throw new SchemaError(`${label} 는 객체여야 합니다.`);
  }
  assertFiniteNumber(rawWord.startMs, `${label}.startMs`);
  assertFiniteNumber(rawWord.endMs, `${label}.endMs`);
  let confidence = 1;
  if (rawWord.confidence !== undefined) {
    assertFiniteNumber(rawWord.confidence, `${label}.confidence`);
    if (rawWord.confidence < 0 || rawWord.confidence > 1) {
      throw new SchemaError(`${label}.confidence 는 0 이상 1 이하여야 합니다.`);
    }
    confidence = rawWord.confidence;
  }
  const text = rawWord.text ?? '';
  if (typeof text !== 'string') {
    throw new SchemaError(`${label}.text 는 문자열이어야 합니다.`);
  }
  return {
    text,
    startMs: rawWord.startMs,
    endMs: rawWord.endMs,
    confidence,
  };
}

function normalizeSegment(rawSegment, index) {
  const label = `segments[${index}]`;
  if (!isPlainObject(rawSegment)) {
    throw new SchemaError(`${label} 는 객체여야 합니다.`);
  }
  if (typeof rawSegment.id !== 'string' || rawSegment.id.trim() === '') {
    throw new SchemaError(`${label}.id 는 비어 있지 않은 문자열이어야 합니다.`);
  }
  assertFiniteNumber(rawSegment.startMs, `${label}.startMs`);
  assertFiniteNumber(rawSegment.endMs, `${label}.endMs`);
  if (
    typeof rawSegment.speakerId !== 'string' ||
    rawSegment.speakerId.trim() === ''
  ) {
    throw new SchemaError(
      `${label}.speakerId 는 비어 있지 않은 문자열이어야 합니다.`,
    );
  }
  const text = rawSegment.text ?? '';
  if (typeof text !== 'string') {
    throw new SchemaError(`${label}.text 는 문자열이어야 합니다.`);
  }
  const rawWords = rawSegment.words ?? [];
  if (!Array.isArray(rawWords)) {
    throw new SchemaError(`${label}.words 는 배열이어야 합니다.`);
  }
  return {
    id: rawSegment.id,
    startMs: rawSegment.startMs,
    endMs: rawSegment.endMs,
    speakerId: rawSegment.speakerId,
    text,
    words: rawWords.map((word, wordIndex) =>
      normalizeWord(word, index, wordIndex),
    ),
    sourceIndex: index,
  };
}

/**
 * 입력 전체를 검증·정규화한다.
 * @param {unknown} raw
 * @returns {{ id: string, title: string, timeline: object, policy: object, segments: object[] }}
 */
export function normalizeInput(raw) {
  if (!isPlainObject(raw)) {
    throw new SchemaError('입력은 객체여야 합니다.');
  }
  const timeline = normalizeTimeline(raw.timeline);
  const policy = normalizePolicy(raw.policy);
  if (!Array.isArray(raw.segments)) {
    throw new SchemaError('segments 는 배열이어야 합니다.');
  }
  const segments = raw.segments.map((segment, index) =>
    normalizeSegment(segment, index),
  );
  return {
    id: typeof raw.id === 'string' && raw.id.trim() !== '' ? raw.id : 'unnamed',
    title:
      typeof raw.title === 'string' && raw.title.trim() !== ''
        ? raw.title
        : '자동자막 화자·타임스탬프 검사',
    timeline,
    policy,
    segments,
  };
}
