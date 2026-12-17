import { EPSILON, PLAN_VERSION } from './constants.mjs';
import { trimNumber } from './format.mjs';
import { mergeIntervals } from './intervals.mjs';
import { validateInput } from './validate.mjs';

function makeSkipped(merged, reason, message, extra = {}) {
  return {
    sourceIndices: [...merged.sourceIndices],
    start: merged.start,
    end: merged.end,
    db: merged.db,
    reason,
    message,
    ...extra,
  };
}

function makeSkipWarning(skipped) {
  return {
    code: skipped.reason,
    severity: 'warning',
    message: skipped.message,
    sourceIndices: skipped.sourceIndices,
    start: skipped.start,
    end: skipped.end,
  };
}

/**
 * 무음 구간 배열과 정책으로 컷 계획을 만든다.
 *
 * 처리 순서:
 * 1) 입력 검증(오류 구간 제외, 경고 기록)
 * 2) 겹침/맞닿음 병합
 * 3) 최소 무음 길이 미달 → too_short 로 건너뜀
 * 4) 앞뒤 여백 적용 후 제거 구간이 0 이하 → vanished_after_padding 로 건너뜀
 * 5) 시간순 그리디 수락:
 *    - 직전 컷(또는 0)과의 유지 간격 < minRemaining → residual_too_short
 *    - 누적 제거 비율 > maxCutRatio → max_cut_ratio_exceeded
 * 6) 마지막 컷 뒤 꼬리 유지 구간 < minRemaining 이면 마지막 컷 취소(residual_too_short)
 */
export function planCut(input) {
  const validation = validateInput(input);
  const { duration, policy } = validation;
  const warnings = [...validation.warnings];
  const skipped = [];

  const { merged, warnings: overlapWarnings } = mergeIntervals(validation.valid);
  warnings.push(...overlapWarnings);

  // 3~4단계: 후보 컷 구성
  const candidates = [];
  for (const item of merged) {
    const rawLength = item.end - item.start;
    if (rawLength + EPSILON < policy.minSilence) {
      const skippedItem = makeSkipped(
        item,
        'too_short',
        `무음 길이 ${trimNumber(rawLength)}초가 최소 무음 길이 ${trimNumber(policy.minSilence)}초보다 짧습니다.`,
        { removedDuration: 0 },
      );
      skipped.push(skippedItem);
      warnings.push(makeSkipWarning(skippedItem));
      continue;
    }

    const removedStart = item.start + policy.paddingBefore;
    const removedEnd = item.end - policy.paddingAfter;
    const removedDuration = removedEnd - removedStart;
    if (removedDuration <= EPSILON) {
      const skippedItem = makeSkipped(
        item,
        'vanished_after_padding',
        `여백 적용 후 제거 구간이 ${trimNumber(Math.max(removedDuration, 0))}초로 사라집니다.`,
        { removedStart, removedEnd, removedDuration: 0 },
      );
      skipped.push(skippedItem);
      warnings.push(makeSkipWarning(skippedItem));
      continue;
    }

    candidates.push({ ...item, removedStart, removedEnd, removedDuration });
  }

  // 5단계: 시간순 그리디 수락
  const accepted = [];
  let saved = 0;
  const maxSaved = duration * policy.maxCutRatio;

  for (const candidate of candidates) {
    const previous = accepted.length > 0 ? accepted[accepted.length - 1] : null;
    const leftBoundary = previous ? previous.removedEnd : 0;
    const leftGap = candidate.removedStart - leftBoundary;
    if (leftGap + EPSILON < policy.minRemaining) {
      const skippedItem = makeSkipped(
        candidate,
        'residual_too_short',
        `컷 앞 유지 구간 ${trimNumber(Math.max(leftGap, 0))}초가 최소 잔여 구간 ${trimNumber(policy.minRemaining)}초보다 짧습니다.`,
        {
          removedStart: candidate.removedStart,
          removedEnd: candidate.removedEnd,
          removedDuration: candidate.removedDuration,
          residual: Math.max(leftGap, 0),
        },
      );
      skipped.push(skippedItem);
      warnings.push(makeSkipWarning(skippedItem));
      continue;
    }

    if (saved + candidate.removedDuration > maxSaved + EPSILON) {
      const skippedItem = makeSkipped(
        candidate,
        'max_cut_ratio_exceeded',
        `누적 제거 비율이 최대 컷 비율 ${trimNumber(policy.maxCutRatio * 100, 2)}%를 초과합니다(제안 ${trimNumber(((saved + candidate.removedDuration) / duration) * 100, 2)}%).`,
        {
          removedStart: candidate.removedStart,
          removedEnd: candidate.removedEnd,
          removedDuration: candidate.removedDuration,
          projectedRatio: (saved + candidate.removedDuration) / duration,
        },
      );
      skipped.push(skippedItem);
      warnings.push(makeSkipWarning(skippedItem));
      continue;
    }

    accepted.push(candidate);
    saved += candidate.removedDuration;
  }

  // 6단계: 꼬리 유지 구간 검사
  if (accepted.length > 0) {
    const last = accepted[accepted.length - 1];
    const tail = duration - last.removedEnd;
    if (tail + EPSILON < policy.minRemaining) {
      accepted.pop();
      saved -= last.removedDuration;
      const skippedItem = makeSkipped(
        last,
        'residual_too_short',
        `마지막 컷 뒤 유지 구간 ${trimNumber(Math.max(tail, 0))}초가 최소 잔여 구간 ${trimNumber(policy.minRemaining)}초보다 짧아 마지막 컷을 취소합니다.`,
        {
          removedStart: last.removedStart,
          removedEnd: last.removedEnd,
          removedDuration: last.removedDuration,
          residual: Math.max(tail, 0),
        },
      );
      skipped.push(skippedItem);
      warnings.push(makeSkipWarning(skippedItem));
    }
  }

  // 컷 목록과 편집 후 시각 계산
  let removedBefore = 0;
  const cuts = accepted.map((item, position) => {
    const editedStart = item.removedStart - removedBefore;
    const editedEnd = item.removedEnd - (removedBefore + item.removedDuration);
    const cut = {
      id: `cut-${position + 1}`,
      sourceIndices: [...item.sourceIndices],
      silenceStart: item.start,
      silenceEnd: item.end,
      db: item.db,
      removedStart: item.removedStart,
      removedEnd: item.removedEnd,
      removedDuration: item.removedDuration,
      editedStart,
      editedEnd,
    };
    removedBefore += item.removedDuration;
    return cut;
  });

  // 유지 구간(원본/편집 시각 동시 계산)
  const keepSegments = [];
  let cursor = 0;
  let editedCursor = 0;
  let keepIndex = 0;
  const pushKeep = (start, end) => {
    const segmentDuration = end - start;
    if (segmentDuration <= EPSILON) return;
    keepSegments.push({
      index: keepIndex++,
      start,
      end,
      duration: segmentDuration,
      editedStart: editedCursor,
      editedEnd: editedCursor + segmentDuration,
    });
    editedCursor += segmentDuration;
  };
  for (const cut of cuts) {
    pushKeep(cursor, cut.removedStart);
    cursor = cut.removedEnd;
  }
  pushKeep(cursor, duration);

  // 컷 지점 목록: 원본 시각 → 편집 후 시각
  const cutPoints = [];
  for (const cut of cuts) {
    cutPoints.push({
      cutId: cut.id,
      kind: 'cut-out',
      sourceTime: cut.removedStart,
      editedTime: cut.editedStart,
    });
    cutPoints.push({
      cutId: cut.id,
      kind: 'cut-in',
      sourceTime: cut.removedEnd,
      editedTime: cut.editedStart,
    });
  }

  skipped.sort(
    (a, b) =>
      a.start - b.start ||
      a.end - b.end ||
      (a.sourceIndices[0] ?? 0) - (b.sourceIndices[0] ?? 0),
  );

  const keptDuration = duration - saved;
  const plan = {
    version: PLAN_VERSION,
    ...(typeof input.name === 'string' && input.name.length > 0 ? { name: input.name } : {}),
    duration,
    policy,
    cuts,
    keepSegments,
    cutPoints,
    skipped,
    totals: {
      sourceDuration: duration,
      removedDuration: saved,
      keptDuration,
      savedRatio: saved / duration,
      cutCount: cuts.length,
      keepCount: keepSegments.length,
      skippedCount: skipped.length,
      errorCount: validation.errors.length,
      warningCount: warnings.length,
    },
    validation: {
      errors: validation.errors,
      warnings,
      rejectedIntervals: validation.rejected,
      validIntervalCount: validation.valid.length,
      mergedIntervalCount: merged.length,
    },
  };

  return plan;
}
