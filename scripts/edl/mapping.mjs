/**
 * 소스 프레임 → 타임라인 프레임 매핑.
 * 타임라인 각 프레임 시각의 가장 가까운 소스 프레임을 선택(nearest)하고,
 * 중복(같은 소스 프레임 반복)과 누락(선택되지 않은 소스 프레임)을 계산한다.
 */

import { normalizeFps } from './fps.mjs';

export class MappingError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'MappingError';
    this.code = code;
    this.details = details;
  }
}

export const MAPPING_STRATEGIES = Object.freeze(['nearest', 'floor', 'ceil']);

/**
 * 소스 프레임 수를 타임라인 프레임 수로 환산한다(반올림, 최소 1프레임).
 * 정확한 비율: sourceFrames * (timeline.num / timeline.den) / (source.num / source.den)
 */
export function computeTimelineFrameCount(sourceFrames, sourceFps, timelineFps) {
  const src = normalizeFps(sourceFps);
  const tl = normalizeFps(timelineFps);
  if (!Number.isInteger(sourceFrames) || sourceFrames < 1) {
    throw new MappingError('INVALID_LENGTH', `소스 프레임 수는 1 이상의 정수여야 합니다: ${sourceFrames}`, {
      sourceFrames,
    });
  }
  const exact = (sourceFrames * tl.num * src.den) / (tl.den * src.num);
  return Math.max(1, Math.round(exact));
}

function compareRate(a, b) {
  // a > b 이면 양수
  return a.num * b.den - b.num * a.den;
}

function clampSourceIndex(index, sourceFrames) {
  if (index < 0) return 0;
  if (index > sourceFrames - 1) return sourceFrames - 1;
  return index;
}

/**
 * @param {object} params
 * @param {number|string|object} params.sourceFps
 * @param {number|string|object} params.timelineFps
 * @param {number} params.lengthFrames 소스 길이(프레임)
 * @param {'nearest'|'floor'|'ceil'} [params.strategy='nearest']
 */
export function buildFrameMapping({
  sourceFps,
  timelineFps,
  lengthFrames,
  strategy = 'nearest',
}) {
  const src = normalizeFps(sourceFps);
  const tl = normalizeFps(timelineFps);

  if (!MAPPING_STRATEGIES.includes(strategy)) {
    throw new MappingError(
      'INVALID_STRATEGY',
      `지원하지 않는 매핑 전략입니다: ${strategy} (지원: ${MAPPING_STRATEGIES.join(', ')})`,
      { strategy },
    );
  }
  if (!Number.isInteger(lengthFrames) || lengthFrames < 1) {
    throw new MappingError('INVALID_LENGTH', `소스 프레임 수는 1 이상의 정수여야 합니다: ${lengthFrames}`, {
      lengthFrames,
    });
  }

  const sourceFrames = lengthFrames;
  const timelineFrames = computeTimelineFrameCount(sourceFrames, src, tl);
  const rateCmp = compareRate(tl, src); // 타임라인이 더 빠르면 > 0
  const rateRelation = rateCmp === 0 ? 'same' : rateCmp > 0 ? 'faster' : 'slower';
  const mode = rateRelation === 'same' ? 'nearest' : rateRelation === 'faster' ? 'duplicate' : 'drop';

  // 타임라인 1프레임당 소스 프레임 이동량
  const sourcePerTimeline = (src.num * tl.den) / (src.den * tl.num);

  const timelineToSource = new Array(timelineFrames);
  const duplicatePositions = [];
  const dropPositions = [];
  let expectedSource = 0;

  let maxAbsAlignmentErrorSeconds = 0;
  let maxAbsAlignmentErrorAt = null;

  for (let t = 0; t < timelineFrames; t += 1) {
    const sourcePosition = t * sourcePerTimeline;
    let sourceIndex;
    if (strategy === 'nearest') sourceIndex = Math.round(sourcePosition);
    else if (strategy === 'floor') sourceIndex = Math.floor(sourcePosition);
    else sourceIndex = Math.ceil(sourcePosition);
    sourceIndex = clampSourceIndex(sourceIndex, sourceFrames);
    timelineToSource[t] = sourceIndex;

    // 누락된 소스 프레임: 이전에 기대하던 번호부터 현재 선택 직전까지
    while (expectedSource < sourceIndex) {
      dropPositions.push({ sourceFrame: expectedSource, timelineFrame: t });
      expectedSource += 1;
    }
    if (sourceIndex >= expectedSource) expectedSource = sourceIndex + 1;

    if (t > 0 && sourceIndex === timelineToSource[t - 1]) {
      duplicatePositions.push({ timelineFrame: t, sourceFrame: sourceIndex });
    }

    const timelineSeconds = (t * tl.den) / tl.num;
    const sourceSeconds = (sourceIndex * src.den) / src.num;
    const errorSeconds = timelineSeconds - sourceSeconds;
    const absError = Math.abs(errorSeconds);
    if (absError > maxAbsAlignmentErrorSeconds) {
      maxAbsAlignmentErrorSeconds = absError;
      maxAbsAlignmentErrorAt = t;
    }
  }

  while (expectedSource < sourceFrames) {
    dropPositions.push({ sourceFrame: expectedSource, timelineFrame: timelineFrames });
    expectedSource += 1;
  }

  const timelineDurationSeconds = (timelineFrames * tl.den) / tl.num;
  const sourceDurationSeconds = (sourceFrames * src.den) / src.num;
  const endDriftSeconds = timelineDurationSeconds - sourceDurationSeconds;
  const endDriftFrames = (endDriftSeconds * tl.num) / tl.den;
  const maxAbsAlignmentErrorMs = maxAbsAlignmentErrorSeconds * 1000;
  const maxAbsAlignmentErrorFrames = (maxAbsAlignmentErrorSeconds * tl.num) / tl.den;

  return {
    strategy,
    mode,
    rateRelation,
    sourceFrames,
    timelineFrames,
    timelineToSource,
    duplicates: {
      count: duplicatePositions.length,
      positions: duplicatePositions,
    },
    drops: {
      count: dropPositions.length,
      positions: dropPositions,
    },
    maxAbsAlignmentErrorMs,
    maxAbsAlignmentErrorFrames,
    maxAbsAlignmentErrorTimelineFrame: maxAbsAlignmentErrorAt,
    endDriftMs: endDriftSeconds * 1000,
    endDriftFrames,
    accumulatedErrorMs: endDriftSeconds * 1000,
    sourceDurationSeconds,
    timelineDurationSeconds,
  };
}
