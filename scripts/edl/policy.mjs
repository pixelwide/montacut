/**
 * 검사 정책 기본값과 정규화.
 */

export class PolicyError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'PolicyError';
    this.code = code;
    this.details = details;
  }
}

export const DEFAULT_POLICY = Object.freeze({
  toleranceFrames: 1,
  allowDuplicates: true,
  allowDrops: true,
  audioSampleRate: 48000,
  // null이면 toleranceFrames를 타임라인 샘플 수로 환산해 사용
  audioToleranceSamples: null,
});

export function normalizePolicy(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new PolicyError('INVALID_POLICY', '정책은 객체여야 합니다.', { input });
  }
  // 명시적 undefined 필드는 미지정으로 보고 기본값을 유지한다.
  const merged = { ...DEFAULT_POLICY };
  for (const key of Object.keys(DEFAULT_POLICY)) {
    if (input[key] !== undefined) merged[key] = input[key];
  }

  if (
    typeof merged.toleranceFrames !== 'number' ||
    !Number.isFinite(merged.toleranceFrames) ||
    merged.toleranceFrames < 0
  ) {
    throw new PolicyError(
      'INVALID_TOLERANCE_FRAMES',
      `toleranceFrames는 0 이상의 유한수여야 합니다: ${merged.toleranceFrames}`,
      { toleranceFrames: merged.toleranceFrames },
    );
  }
  if (typeof merged.allowDuplicates !== 'boolean') {
    throw new PolicyError(
      'INVALID_ALLOW_DUPLICATES',
      `allowDuplicates는 boolean이어야 합니다: ${merged.allowDuplicates}`,
      { allowDuplicates: merged.allowDuplicates },
    );
  }
  if (typeof merged.allowDrops !== 'boolean') {
    throw new PolicyError(
      'INVALID_ALLOW_DROPS',
      `allowDrops는 boolean이어야 합니다: ${merged.allowDrops}`,
      { allowDrops: merged.allowDrops },
    );
  }
  if (!Number.isInteger(merged.audioSampleRate) || merged.audioSampleRate <= 0) {
    throw new PolicyError(
      'INVALID_SAMPLE_RATE',
      `audioSampleRate는 양의 정수여야 합니다: ${merged.audioSampleRate}`,
      { audioSampleRate: merged.audioSampleRate },
    );
  }
  if (merged.audioToleranceSamples !== null) {
    if (
      typeof merged.audioToleranceSamples !== 'number' ||
      !Number.isFinite(merged.audioToleranceSamples) ||
      merged.audioToleranceSamples < 0
    ) {
      throw new PolicyError(
        'INVALID_AUDIO_TOLERANCE',
        `audioToleranceSamples는 null 또는 0 이상의 유한수여야 합니다: ${merged.audioToleranceSamples}`,
        { audioToleranceSamples: merged.audioToleranceSamples },
      );
    }
  }

  return {
    toleranceFrames: merged.toleranceFrames,
    allowDuplicates: merged.allowDuplicates,
    allowDrops: merged.allowDrops,
    audioSampleRate: merged.audioSampleRate,
    audioToleranceSamples: merged.audioToleranceSamples,
  };
}
