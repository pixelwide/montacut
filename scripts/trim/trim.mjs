/**
 * 몬타컷 리플·롤·슬립 트림 연산 정합 검사기
 *
 * 프레임 단위의 합성 타임라인을 입력으로 받아 다음 연산을 순수 함수로 적용한다.
 * - ripple: 대상 클립의 뒤쪽 끝을 delta만큼 조정하고, 뒤따르는 모든 클립을 같은 delta만큼 이동
 * - roll:   대상 클립과 바로 뒤 인접 클립의 공유 경계를 delta만큼 이동
 * - slip:   타임라인 위치/길이는 고정하고 대상 클립의 소스 시작만 delta만큼 이동
 *
 * 모든 성공 연산은 다음 불변식을 만족해야 한다.
 * - 클립 간 겹침 0
 * - 연속 클립 사이의 모든 빈틈(간격) 보존
 * - 총 길이 변화 = ripple의 delta, roll/slip은 0
 * - 소스 범위 유효, 최소 길이 충족
 */

export const REASON_CODES = Object.freeze({
  APPLIED: '적용',
  NO_CHANGE: '변경없음',
  CLIP_NOT_FOUND: '클립없음',
  UNKNOWN_OPERATION: '알수없는연산',
  INVALID_DELTA: '델타오류',
  MIN_DURATION: '최소길이위반',
  SOURCE_RANGE: '소스범위초과',
  NO_ADJACENT_CLIP: '인접클립없음',
  OVERLAP: '겹침위반',
  INVARIANT_VIOLATION: '불변식위반',
});

export const OPERATION_TYPES = Object.freeze(['ripple', 'roll', 'slip']);

export class TimelineValidationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TimelineValidationError';
    this.code = code;
    this.reasonCode = '타임라인오류';
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resolveMinDuration(value) {
  const minDuration = value ?? 1;
  if (!Number.isSafeInteger(minDuration) || minDuration < 1) {
    throw new TimelineValidationError(
      'INVALID_OPTIONS',
      'minDuration은 1 이상의 안전한 정수여야 합니다.',
    );
  }
  return minDuration;
}

function cloneClips(clips) {
  return clips.map((clip) => ({ ...clip }));
}

function arraysEqual(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function requireSafeInteger(value, label, clipId) {
  if (!Number.isSafeInteger(value)) {
    throw new TimelineValidationError(
      'INVALID_FIELD',
      `클립 '${clipId}'의 ${label}은(는) 안전한 정수여야 합니다. 받은 값: ${String(value)}`,
    );
  }
}

/**
 * 타임라인 구조를 검사하고 시작 프레임 순으로 정렬된 클립 복사본을 반환한다.
 * 겹침·소스 범위·minDuration 같은 규칙 검사는 validateTimeline/checkInvariants에서 수행한다.
 */
function normalizeClips(timeline) {
  let rawClips;
  if (Array.isArray(timeline)) {
    rawClips = timeline;
  } else if (isPlainObject(timeline) && Array.isArray(timeline.clips)) {
    rawClips = timeline.clips;
  } else {
    throw new TimelineValidationError(
      'INVALID_TIMELINE_SHAPE',
      '타임라인은 클립 배열 또는 { clips: [...] } 형식이어야 합니다.',
    );
  }

  const seenIds = new Set();
  const clips = rawClips.map((raw, index) => {
    if (!isPlainObject(raw)) {
      throw new TimelineValidationError(
        'INVALID_CLIP',
        `클립 목록의 ${index}번째 항목이 객체가 아닙니다.`,
      );
    }

    const { id, start, duration, sourceStart, sourceDuration } = raw;
    if (typeof id !== 'string' || id.trim() === '') {
      throw new TimelineValidationError(
        'INVALID_CLIP_ID',
        `클립 목록의 ${index}번째 항목에 유효한 id가 없습니다.`,
      );
    }
    if (seenIds.has(id)) {
      throw new TimelineValidationError(
        'DUPLICATE_CLIP_ID',
        `클립 id '${id}'가 중복되었습니다.`,
      );
    }
    seenIds.add(id);

    requireSafeInteger(start, 'start', id);
    requireSafeInteger(duration, 'duration', id);
    requireSafeInteger(sourceStart, 'sourceStart', id);
    requireSafeInteger(sourceDuration, 'sourceDuration', id);

    if (start < 0) {
      throw new TimelineValidationError(
        'NEGATIVE_START',
        `클립 '${id}'의 시작 프레임은 0 이상이어야 합니다. 받은 값: ${start}`,
      );
    }
    if (duration < 1) {
      throw new TimelineValidationError(
        'INVALID_DURATION',
        `클립 '${id}'의 길이는 1 이상이어야 합니다. 받은 값: ${duration}`,
      );
    }
    if (sourceStart < 0) {
      throw new TimelineValidationError(
        'NEGATIVE_SOURCE_START',
        `클립 '${id}'의 소스 시작은 0 이상이어야 합니다. 받은 값: ${sourceStart}`,
      );
    }
    if (sourceDuration < 1) {
      throw new TimelineValidationError(
        'INVALID_SOURCE_DURATION',
        `클립 '${id}'의 소스 길이는 1 이상이어야 합니다. 받은 값: ${sourceDuration}`,
      );
    }

    return { id, start, duration, sourceStart, sourceDuration };
  });

  clips.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  return clips;
}

/**
 * 입력 타임라인의 규칙(최소 길이·소스 범위·겹침)을 검사한다.
 * 위반 시 TimelineValidationError를 던진다.
 */
export function validateTimeline(timeline, options = {}) {
  const minDuration = resolveMinDuration(options.minDuration ?? 1);
  const clips = normalizeClips(timeline);

  for (const clip of clips) {
    if (clip.duration < minDuration) {
      throw new TimelineValidationError(
        'MIN_DURATION',
        `클립 '${clip.id}'의 길이 ${clip.duration}프레임이 최소 길이 ${minDuration}프레임 미만입니다.`,
      );
    }
    if (clip.sourceStart + clip.duration > clip.sourceDuration) {
      throw new TimelineValidationError(
        'SOURCE_RANGE',
        `클립 '${clip.id}'의 소스 범위 ${clip.sourceStart}..${clip.sourceStart + clip.duration}가 소스 길이 ${clip.sourceDuration}을(를) 초과합니다.`,
      );
    }
  }

  for (let index = 1; index < clips.length; index += 1) {
    const previous = clips[index - 1];
    const current = clips[index];
    const gap = current.start - (previous.start + previous.duration);
    if (gap < 0) {
      throw new TimelineValidationError(
        'OVERLAP',
        `클립 '${previous.id}'와(과) '${current.id}'가 ${-gap}프레임 겹칩니다.`,
      );
    }
  }

  return clips;
}

function summarizeClips(clips) {
  const gapFrames = [];
  const gapDetails = [];
  for (let index = 1; index < clips.length; index += 1) {
    const previous = clips[index - 1];
    const current = clips[index];
    const frames = current.start - (previous.start + previous.duration);
    gapFrames.push(frames);
    gapDetails.push({
      afterClipId: previous.id,
      beforeClipId: current.id,
      frames,
    });
  }

  const start = clips.length > 0 ? clips[0].start : 0;
  const end = clips.length > 0
    ? clips.reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0)
    : 0;

  return {
    clipCount: clips.length,
    start,
    end,
    totalLength: end,
    span: end - start,
    totalGapFrames: gapFrames.reduce((sum, value) => sum + value, 0),
    gapFrames,
    gapDetails,
    hasOverlap: gapFrames.some((value) => value < 0),
    clips: clips.map((clip) => ({
      id: clip.id,
      start: clip.start,
      end: clip.start + clip.duration,
      duration: clip.duration,
      sourceStart: clip.sourceStart,
      sourceEnd: clip.sourceStart + clip.duration,
      sourceDuration: clip.sourceDuration,
    })),
  };
}

/**
 * 타임라인 요약을 반환한다. 입력은 유효한 타임라인이어야 한다.
 */
export function summarizeTimeline(timeline, options = {}) {
  const clips = validateTimeline(timeline, options);
  return summarizeClips(clips);
}

/**
 * 연산 적용 전후의 불변식을 검사한다.
 * before/after는 구조적으로 유효한 클립 목록이어야 하며,
 * 겹침·소스 범위·최소 길이 위반은 checks에서 false로 드러난다.
 */
export function checkInvariants(before, after, operation, options = {}) {
  const minDuration = resolveMinDuration(options.minDuration ?? 1);
  const beforeClips = normalizeClips(before);
  const afterClips = normalizeClips(after);
  const beforeSummary = summarizeClips(beforeClips);
  const afterSummary = summarizeClips(afterClips);

  let expectedDelta;
  if (options.expectedTotalLengthDelta !== undefined) {
    expectedDelta = options.expectedTotalLengthDelta;
  } else if (
    isPlainObject(operation)
    && operation.type === 'ripple'
    && Number.isSafeInteger(operation.delta)
  ) {
    expectedDelta = operation.delta;
  } else {
    expectedDelta = 0;
  }

  const actualDelta = afterSummary.totalLength - beforeSummary.totalLength;
  const checks = {
    noOverlap: afterSummary.gapFrames.every((frames) => frames >= 0),
    gapsPreserved: arraysEqual(beforeSummary.gapFrames, afterSummary.gapFrames),
    totalLengthDeltaMatches: actualDelta === expectedDelta,
    sourceRangesValid: afterClips.every(
      (clip) => clip.sourceStart >= 0
        && clip.sourceStart + clip.duration <= clip.sourceDuration,
    ),
    minDurationSatisfied: afterClips.every(
      (clip) => clip.duration >= minDuration,
    ),
    clipCountPreserved: afterClips.length === beforeClips.length,
  };

  return {
    ok: Object.values(checks).every(Boolean),
    checks,
    expectedTotalLengthDelta: expectedDelta,
    actualTotalLengthDelta: actualDelta,
    before: beforeSummary,
    after: afterSummary,
  };
}

function normalizeOperation(operation) {
  if (!isPlainObject(operation)) {
    return { type: undefined, clipId: undefined, delta: undefined };
  }
  return {
    type: operation.type,
    clipId: operation.clipId,
    delta: operation.delta,
  };
}

function signed(value) {
  return value > 0 ? `+${value}` : String(value);
}

function describeInvariantFailure(checks) {
  const labels = {
    noOverlap: '겹침 없음',
    gapsPreserved: '빈틈 보존',
    totalLengthDeltaMatches: '총 길이 변화 일치',
    sourceRangesValid: '소스 범위 유효',
    minDurationSatisfied: '최소 길이 충족',
    clipCountPreserved: '클립 수 보존',
  };
  return Object.entries(checks)
    .filter(([, ok]) => !ok)
    .map(([key]) => labels[key] ?? key)
    .join(', ');
}

function buildResult({
  operation,
  status,
  reasonCode,
  reason,
  beforeClips,
  afterClips,
  minDuration,
  expectedTotalLengthDelta,
}) {
  const invariant = checkInvariants(beforeClips, afterClips, operation, {
    minDuration,
    expectedTotalLengthDelta,
  });
  return {
    operation,
    status,
    applied: status === 'applied',
    reasonCode,
    reason,
    before: invariant.before,
    after: invariant.after,
    timeline: cloneClips(afterClips),
    invariant,
  };
}

function blockedResult({
  operation,
  reasonCode,
  reason,
  beforeClips,
  minDuration,
}) {
  return buildResult({
    operation,
    status: 'blocked',
    reasonCode,
    reason,
    beforeClips,
    afterClips: beforeClips,
    minDuration,
    expectedTotalLengthDelta: 0,
  });
}

function appliedResult({
  operation,
  reasonCode,
  reason,
  beforeClips,
  afterClips,
  minDuration,
}) {
  const expectedTotalLengthDelta = operation.type === 'ripple' ? operation.delta : 0;
  const candidate = buildResult({
    operation,
    status: 'applied',
    reasonCode,
    reason,
    beforeClips,
    afterClips,
    minDuration,
    expectedTotalLengthDelta,
  });

  if (!candidate.invariant.ok) {
    const failed = describeInvariantFailure(candidate.invariant.checks);
    if (!candidate.invariant.checks.noOverlap) {
      return blockedResult({
        operation,
        reasonCode: REASON_CODES.OVERLAP,
        reason: `연산 후 클립 겹침이 발생했습니다. (${failed})`,
        beforeClips,
        minDuration,
      });
    }
    return blockedResult({
      operation,
      reasonCode: REASON_CODES.INVARIANT_VIOLATION,
      reason: `연산 후 불변식 검사 실패: ${failed}`,
      beforeClips,
      minDuration,
    });
  }
  return candidate;
}

/**
 * 단일 트림 연산을 타임라인에 적용한다.
 * 차단된 연산은 타임라인을 변경하지 않으며, 결과에 한국어 사유 코드와 사유를 담는다.
 */
export function applyOperation(timeline, operation, options = {}) {
  const minDuration = resolveMinDuration(options.minDuration ?? 1);
  const beforeClips = validateTimeline(timeline, { minDuration });
  const op = normalizeOperation(operation);

  if (!OPERATION_TYPES.includes(op.type)) {
    return blockedResult({
      operation: op,
      reasonCode: REASON_CODES.UNKNOWN_OPERATION,
      reason: `지원하지 않는 연산 종류 '${String(op.type)}'입니다. (ripple, roll, slip만 허용)`,
      beforeClips,
      minDuration,
    });
  }

  if (!Number.isSafeInteger(op.delta)) {
    return blockedResult({
      operation: op,
      reasonCode: REASON_CODES.INVALID_DELTA,
      reason: `델타는 안전한 정수 프레임이어야 합니다. 받은 값: ${String(op.delta)}`,
      beforeClips,
      minDuration,
    });
  }

  const index = beforeClips.findIndex((clip) => clip.id === op.clipId);
  if (index === -1) {
    return blockedResult({
      operation: op,
      reasonCode: REASON_CODES.CLIP_NOT_FOUND,
      reason: `대상 클립 '${String(op.clipId)}'을(를) 찾을 수 없습니다.`,
      beforeClips,
      minDuration,
    });
  }

  const target = beforeClips[index];
  const nextClips = cloneClips(beforeClips);
  const delta = op.delta;

  if (op.type === 'ripple') {
    const newDuration = target.duration + delta;
    if (!Number.isSafeInteger(newDuration) || newDuration < minDuration) {
      return blockedResult({
        operation: op,
        reasonCode: REASON_CODES.MIN_DURATION,
        reason: `대상 클립 '${target.id}'의 새 길이 ${String(newDuration)}프레임이 최소 길이 ${minDuration}프레임 미만입니다.`,
        beforeClips,
        minDuration,
      });
    }
    if (target.sourceStart + newDuration > target.sourceDuration) {
      return blockedResult({
        operation: op,
        reasonCode: REASON_CODES.SOURCE_RANGE,
        reason: `대상 클립 '${target.id}'의 소스 범위 ${target.sourceStart}..${target.sourceStart + newDuration}가 소스 길이 ${target.sourceDuration}을(를) 초과합니다.`,
        beforeClips,
        minDuration,
      });
    }

    nextClips[index].duration = newDuration;
    const followingCount = nextClips.length - index - 1;
    for (let cursor = index + 1; cursor < nextClips.length; cursor += 1) {
      nextClips[cursor].start += delta;
    }

    if (delta === 0) {
      return appliedResult({
        operation: op,
        reasonCode: REASON_CODES.NO_CHANGE,
        reason: `대상 클립 '${target.id}'의 델타가 0이라 타임라인이 변하지 않았습니다.`,
        beforeClips,
        afterClips: nextClips,
        minDuration,
      });
    }

    return appliedResult({
      operation: op,
      reasonCode: REASON_CODES.APPLIED,
      reason: `대상 클립 '${target.id}'의 길이를 ${target.duration}→${newDuration}프레임으로 조정하고 뒤 클립 ${followingCount}개를 ${signed(delta)}프레임 이동했습니다.`,
      beforeClips,
      afterClips: nextClips,
      minDuration,
    });
  }

  if (op.type === 'roll') {
    if (index === beforeClips.length - 1) {
      return blockedResult({
        operation: op,
        reasonCode: REASON_CODES.NO_ADJACENT_CLIP,
        reason: `대상 클립 '${target.id}' 바로 뒤에 롤할 인접 클립이 없습니다.`,
        beforeClips,
        minDuration,
      });
    }

    const adjacent = beforeClips[index + 1];
    const gap = adjacent.start - (target.start + target.duration);
    if (gap !== 0) {
      return blockedResult({
        operation: op,
        reasonCode: REASON_CODES.NO_ADJACENT_CLIP,
        reason: `대상 클립 '${target.id}'와(과) '${adjacent.id}' 사이에 ${gap}프레임 빈틈이 있어 롤할 수 없습니다.`,
        beforeClips,
        minDuration,
      });
    }

    const targetNewDuration = target.duration + delta;
    const adjacentNewDuration = adjacent.duration - delta;
    const adjacentNewStart = adjacent.start + delta;
    const adjacentNewSourceStart = adjacent.sourceStart + delta;

    if (
      !Number.isSafeInteger(targetNewDuration)
      || !Number.isSafeInteger(adjacentNewDuration)
      || targetNewDuration < minDuration
      || adjacentNewDuration < minDuration
    ) {
      return blockedResult({
        operation: op,
        reasonCode: REASON_CODES.MIN_DURATION,
        reason: `롤 후 길이(대상 '${target.id}' ${String(targetNewDuration)}프레임, 인접 '${adjacent.id}' ${String(adjacentNewDuration)}프레임) 중 하나가 최소 길이 ${minDuration}프레임 미만입니다.`,
        beforeClips,
        minDuration,
      });
    }

    const targetSourceOverflow = target.sourceStart + targetNewDuration > target.sourceDuration;
    const adjacentSourceOverflow = adjacentNewSourceStart < 0
      || adjacentNewSourceStart + adjacentNewDuration > adjacent.sourceDuration;
    if (targetSourceOverflow || adjacentSourceOverflow) {
      const parts = [];
      if (targetSourceOverflow) {
        parts.push(
          `대상 '${target.id}' 소스 범위 ${target.sourceStart}..${target.sourceStart + targetNewDuration}가 소스 길이 ${target.sourceDuration} 초과`,
        );
      }
      if (adjacentSourceOverflow) {
        parts.push(
          `인접 '${adjacent.id}' 소스 범위 ${adjacentNewSourceStart}..${adjacentNewSourceStart + adjacentNewDuration}가 소스 범위 0..${adjacent.sourceDuration} 벗어남`,
        );
      }
      return blockedResult({
        operation: op,
        reasonCode: REASON_CODES.SOURCE_RANGE,
        reason: `롤 소스 범위 위반: ${parts.join(' / ')}`,
        beforeClips,
        minDuration,
      });
    }

    nextClips[index].duration = targetNewDuration;
    nextClips[index + 1].start = adjacentNewStart;
    nextClips[index + 1].duration = adjacentNewDuration;
    nextClips[index + 1].sourceStart = adjacentNewSourceStart;

    if (delta === 0) {
      return appliedResult({
        operation: op,
        reasonCode: REASON_CODES.NO_CHANGE,
        reason: `대상 클립 '${target.id}'의 델타가 0이라 타임라인이 변하지 않았습니다.`,
        beforeClips,
        afterClips: nextClips,
        minDuration,
      });
    }

    return appliedResult({
      operation: op,
      reasonCode: REASON_CODES.APPLIED,
      reason: `경계를 ${signed(delta)}프레임 이동해 '${target.id}' 길이를 ${target.duration}→${targetNewDuration}, '${adjacent.id}' 길이를 ${adjacent.duration}→${adjacentNewDuration}프레임으로 상호 조정했습니다.`,
      beforeClips,
      afterClips: nextClips,
      minDuration,
    });
  }

  // slip
  const newSourceStart = target.sourceStart + delta;
  const newSourceEnd = newSourceStart + target.duration;
  if (newSourceStart < 0 || newSourceEnd > target.sourceDuration) {
    return blockedResult({
      operation: op,
      reasonCode: REASON_CODES.SOURCE_RANGE,
      reason: `대상 클립 '${target.id}'의 소스 범위 ${newSourceStart}..${newSourceEnd}가 허용 범위 0..${target.sourceDuration}을(를) 벗어납니다.`,
      beforeClips,
      minDuration,
    });
  }

  nextClips[index].sourceStart = newSourceStart;

  if (delta === 0) {
    return appliedResult({
      operation: op,
      reasonCode: REASON_CODES.NO_CHANGE,
      reason: `대상 클립 '${target.id}'의 델타가 0이라 타임라인이 변하지 않았습니다.`,
      beforeClips,
      afterClips: nextClips,
      minDuration,
    });
  }

  return appliedResult({
    operation: op,
    reasonCode: REASON_CODES.APPLIED,
    reason: `타임라인 위치는 유지하고 '${target.id}'의 소스 시작을 ${target.sourceStart}→${newSourceStart}프레임으로 이동했습니다.`,
    beforeClips,
    afterClips: nextClips,
    minDuration,
  });
}

/**
 * 연산 목록을 순서대로 적용한다. 차단된 연산은 타임라인을 변경하지 않고 다음 연산으로 넘어간다.
 */
export function applyOperations(timeline, operations, options = {}) {
  if (!Array.isArray(operations)) {
    throw new TypeError('연산 목록은 배열이어야 합니다.');
  }
  const minDuration = resolveMinDuration(options.minDuration ?? 1);
  const initialClips = validateTimeline(timeline, { minDuration });
  let currentClips = cloneClips(initialClips);
  const initial = summarizeClips(initialClips);
  const results = [];

  for (let index = 0; index < operations.length; index += 1) {
    const result = applyOperation(currentClips, operations[index], { minDuration });
    result.index = index;
    results.push(result);
    currentClips = result.timeline;
  }

  const appliedCount = results.filter((result) => result.applied).length;
  const blockedCount = results.length - appliedCount;
  const byReasonCode = {};
  for (const result of results) {
    byReasonCode[result.reasonCode] = (byReasonCode[result.reasonCode] ?? 0) + 1;
  }

  return {
    initial,
    results,
    final: summarizeClips(currentClips),
    summary: {
      totalOperations: results.length,
      appliedCount,
      blockedCount,
      invariantOk: results.every((result) => result.invariant.ok),
      byReasonCode,
    },
  };
}

function escapeCell(value) {
  return String(value ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function formatDelta(value) {
  return `${signed(value)}프레임`;
}

function renderClipsTable(summary) {
  if (summary.clips.length === 0) {
    return '_클립 없음_\n';
  }
  const lines = [
    '| 클립 | 시작 | 끝 | 길이 | 소스 시작 | 소스 끝 | 소스 길이 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const clip of summary.clips) {
    lines.push(
      `| ${escapeCell(clip.id)} | ${clip.start} | ${clip.end} | ${clip.duration} | ${clip.sourceStart} | ${clip.sourceEnd} | ${clip.sourceDuration} |`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function renderGapSummary(summary) {
  if (summary.gapDetails.length === 0) {
    return '빈틈 없음(클립 1개 이하)';
  }
  return summary.gapDetails
    .map((gap) => `${gap.afterClipId}→${gap.beforeClipId}: ${gap.frames}프레임`)
    .join(', ');
}

function renderInvariant(invariant) {
  const labels = [
    ['noOverlap', '겹침 없음'],
    ['gapsPreserved', '빈틈 보존'],
    ['totalLengthDeltaMatches', '총 길이 변화 일치'],
    ['sourceRangesValid', '소스 범위 유효'],
    ['minDurationSatisfied', '최소 길이 충족'],
    ['clipCountPreserved', '클립 수 보존'],
  ];
  const details = labels
    .map(([key, label]) => `${label}: ${invariant.checks[key] ? '통과' : '실패'}`)
    .join(', ');
  return `${invariant.ok ? '통과' : '실패'} (${details})`;
}

function renderOperationResult(result) {
  const operation = result.operation ?? {};
  const type = operation.type ?? '(없음)';
  const clipId = operation.clipId ?? '(없음)';
  const delta = Number.isSafeInteger(operation.delta)
    ? formatDelta(operation.delta)
    : String(operation.delta);
  const statusLabel = result.applied ? '적용' : '차단';
  const actualDelta = result.after.totalLength - result.before.totalLength;
  const expectedDelta = result.invariant.expectedTotalLengthDelta;
  const gapsPreserved = result.invariant.checks.gapsPreserved ? '보존' : '변경됨';

  const lines = [];
  lines.push(`### 연산 ${(result.index ?? 0) + 1} — \`${type}\` / 클립 \`${clipId}\` / 델타 ${delta}`);
  lines.push('');
  lines.push(`- 결과: **${statusLabel}** (\`${result.reasonCode}\`)`);
  lines.push(`- 사유: ${result.reason}`);
  lines.push(`- 총 길이: ${result.before.totalLength} → ${result.after.totalLength}프레임 (변화 ${signed(actualDelta)}, 기대 ${signed(expectedDelta)})`);
  lines.push(`- 빈틈: [${result.before.gapFrames.join(', ')}] → [${result.after.gapFrames.join(', ')}] (${gapsPreserved})`);
  lines.push(`- 불변식: ${renderInvariant(result.invariant)}`);
  lines.push('');
  lines.push('#### 전 타임라인 요약');
  lines.push('');
  lines.push(`- 클립 ${result.before.clipCount}개, 총 길이 ${result.before.totalLength}프레임, 빈틈 합 ${result.before.totalGapFrames}프레임`);
  lines.push(`- 빈틈: ${renderGapSummary(result.before)}`);
  lines.push('');
  lines.push(renderClipsTable(result.before));
  lines.push('#### 후 타임라인 요약');
  lines.push('');
  lines.push(`- 클립 ${result.after.clipCount}개, 총 길이 ${result.after.totalLength}프레임, 빈틈 합 ${result.after.totalGapFrames}프레임`);
  lines.push(`- 빈틈: ${renderGapSummary(result.after)}`);
  lines.push('');
  lines.push(renderClipsTable(result.after));
  return lines.join('\n');
}

/**
 * 실행 결과(단일 run 또는 케이스 배열)를 마크다운 보고서로 렌더링한다.
 * 케이스 배열의 각 항목은 { id, title, description, run } 형태를 기대한다.
 */
export function renderMarkdownReport(runOrCases, options = {}) {
  const cases = Array.isArray(runOrCases)
    ? runOrCases
    : [{
      id: options.caseId ?? 'RUN',
      title: options.title ?? '몬타컷 트림 연산 정합 검사',
      description: options.description ?? '',
      run: runOrCases,
    }];

  const totalOperations = cases.reduce((sum, item) => sum + item.run.results.length, 0);
  const totalApplied = cases.reduce(
    (sum, item) => sum + item.run.results.filter((result) => result.applied).length,
    0,
  );
  const totalBlocked = totalOperations - totalApplied;
  const allInvariantOk = cases.every((item) => item.run.summary.invariantOk);

  const lines = [];
  lines.push('# 몬타컷 리플·롤·슬립 트림 연산 정합 검사 보고서');
  lines.push('');
  lines.push('합성 타임라인과 합성 트림 연산만 사용한 순수 연산 검증 결과입니다. 프레임 단위 정수로 계산합니다.');
  lines.push('');
  lines.push('## 전체 요약');
  lines.push('');
  lines.push(`- 합성 케이스: ${cases.length}건`);
  lines.push(`- 전체 연산: ${totalOperations}건 (적용 ${totalApplied}건 / 차단 ${totalBlocked}건)`);
  lines.push(`- 전체 불변식: ${allInvariantOk ? '통과' : '실패'}`);
  lines.push('');
  lines.push('| 케이스 | 제목 | 연산 | 적용 | 차단 | 불변식 |');
  lines.push('| --- | --- | ---: | ---: | ---: | --- |');
  for (const item of cases) {
    const applied = item.run.results.filter((result) => result.applied).length;
    const blocked = item.run.results.length - applied;
    lines.push(
      `| ${escapeCell(item.id)} | ${escapeCell(item.title)} | ${item.run.results.length} | ${applied} | ${blocked} | ${item.run.summary.invariantOk ? '통과' : '실패'} |`,
    );
  }
  lines.push('');
  lines.push('## 케이스별 연산 결과');
  lines.push('');

  for (const item of cases) {
    lines.push(`## ${item.id}. ${item.title}`);
    lines.push('');
    if (item.description) {
      lines.push(item.description);
      lines.push('');
    }
    lines.push(`- 연산 ${item.run.results.length}건: 적용 ${item.run.results.filter((r) => r.applied).length}건 / 차단 ${item.run.results.filter((r) => !r.applied).length}건`);
    lines.push(`- 초기 총 길이: ${item.run.initial.totalLength}프레임, 최종 총 길이: ${item.run.final.totalLength}프레임`);
    lines.push(`- 케이스 불변식: ${item.run.summary.invariantOk ? '통과' : '실패'}`);
    lines.push('');
    for (const result of item.run.results) {
      lines.push(renderOperationResult(result));
      lines.push('');
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
}
