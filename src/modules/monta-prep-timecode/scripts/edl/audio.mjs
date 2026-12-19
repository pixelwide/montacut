/**
 * 오디오 샘플 경계 정합 계산.
 * - 클립 끝에서의 소스 오디오 샘플 수와 타임라인 오디오 샘플 수 차이
 * - 각 타임라인 프레임 경계가 정수 샘플 위치에서 벗어난 최대 거리
 */

import { normalizeFps } from './fps.mjs';

export class AudioAlignmentError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'AudioAlignmentError';
    this.code = code;
    this.details = details;
  }
}

export function computeAudioAlignment({
  sourceFps,
  timelineFps,
  sourceFrames,
  timelineFrames,
  sampleRate,
  toleranceFrames = 1,
  audioToleranceSamples = null,
}) {
  const src = normalizeFps(sourceFps);
  const tl = normalizeFps(timelineFps);

  if (!Number.isInteger(sampleRate) || sampleRate <= 0) {
    throw new AudioAlignmentError(
      'INVALID_SAMPLE_RATE',
      `오디오 샘플레이트는 양의 정수여야 합니다: ${sampleRate}`,
      { sampleRate },
    );
  }
  if (!Number.isInteger(sourceFrames) || sourceFrames < 1) {
    throw new AudioAlignmentError(
      'INVALID_SOURCE_FRAMES',
      `소스 프레임 수는 1 이상의 정수여야 합니다: ${sourceFrames}`,
      { sourceFrames },
    );
  }
  if (!Number.isInteger(timelineFrames) || timelineFrames < 1) {
    throw new AudioAlignmentError(
      'INVALID_TIMELINE_FRAMES',
      `타임라인 프레임 수는 1 이상의 정수여야 합니다: ${timelineFrames}`,
      { timelineFrames },
    );
  }
  if (typeof toleranceFrames !== 'number' || !Number.isFinite(toleranceFrames) || toleranceFrames < 0) {
    throw new AudioAlignmentError(
      'INVALID_TOLERANCE_FRAMES',
      `프레임 허용 오차는 0 이상의 유한수여야 합니다: ${toleranceFrames}`,
      { toleranceFrames },
    );
  }

  const sourceSamplesExact = (sourceFrames * sampleRate * src.den) / src.num;
  const timelineSamplesExact = (timelineFrames * sampleRate * tl.den) / tl.num;
  const sourceSamples = Math.round(sourceSamplesExact);
  const timelineSamples = Math.round(timelineSamplesExact);
  const endSampleDelta = timelineSamples - sourceSamples;
  const endSampleMismatch = Math.abs(endSampleDelta);

  // 타임라인 프레임 경계(0..timelineFrames)의 이상적 샘플 위치와 가장 가까운 정수 샘플의 거리
  let maxBoundaryMisalignmentSamples = 0;
  let maxBoundaryMisalignmentTimelineFrame = 0;
  for (let t = 0; t <= timelineFrames; t += 1) {
    const idealSample = (t * sampleRate * tl.den) / tl.num;
    const misalignment = Math.min(0.5, Math.abs(idealSample - Math.round(idealSample)));
    if (misalignment > maxBoundaryMisalignmentSamples) {
      maxBoundaryMisalignmentSamples = misalignment;
      maxBoundaryMisalignmentTimelineFrame = t;
    }
  }

  let toleranceSamples;
  if (audioToleranceSamples !== null && audioToleranceSamples !== undefined) {
    if (
      typeof audioToleranceSamples !== 'number' ||
      !Number.isFinite(audioToleranceSamples) ||
      audioToleranceSamples < 0
    ) {
      throw new AudioAlignmentError(
        'INVALID_AUDIO_TOLERANCE',
        `오디오 샘플 허용 오차는 0 이상의 유한수여야 합니다: ${audioToleranceSamples}`,
        { audioToleranceSamples },
      );
    }
    toleranceSamples = audioToleranceSamples;
  } else {
    // 프레임 허용 오차를 타임라인 샘플 수로 환산
    toleranceSamples = Math.round((toleranceFrames * sampleRate * tl.den) / tl.num);
  }

  let status;
  if (endSampleMismatch === 0) status = 'pass';
  else if (endSampleMismatch > toleranceSamples) status = 'error';
  else status = 'warning';

  return {
    sampleRate,
    sourceSamples,
    timelineSamples,
    endSampleDelta,
    endSampleMismatch,
    toleranceSamples,
    sourceSamplesPerFrame: (sampleRate * src.den) / src.num,
    timelineSamplesPerFrame: (sampleRate * tl.den) / tl.num,
    maxBoundaryMisalignmentSamples,
    maxBoundaryMisalignmentTimelineFrame,
    status,
  };
}
