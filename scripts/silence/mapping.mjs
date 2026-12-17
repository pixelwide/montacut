import { EPSILON } from './constants.mjs';

function assertPlan(plan) {
  if (
    plan === null ||
    typeof plan !== 'object' ||
    !Array.isArray(plan.keepSegments) ||
    plan.totals === null ||
    typeof plan.totals !== 'object' ||
    !Number.isFinite(plan.duration) ||
    !Number.isFinite(plan.totals.keptDuration)
  ) {
    throw new TypeError('plan must be a cut plan object');
  }
}

function assertTime(value, label) {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number`);
  }
}

function clamp(value, min, max) {
  const clamped = Math.min(Math.max(value, min), max);
  return Object.is(clamped, -0) ? 0 : clamped;
}

/**
 * 원본 시각 → 편집 후 시각.
 * 제거 구간 내부(및 경계)는 해당 컷 지점(편집 타임라인의 컷 위치)으로 축약된다.
 */
export function sourceToEdited(plan, sourceTime) {
  assertPlan(plan);
  assertTime(sourceTime, 'sourceTime');
  const { duration } = plan;
  if (sourceTime < -EPSILON || sourceTime > duration + EPSILON) {
    throw new RangeError(`sourceTime ${sourceTime} is outside [0, ${duration}]`);
  }
  const t = clamp(sourceTime, 0, duration);
  const keptDuration = plan.totals.keptDuration;

  for (const segment of plan.keepSegments) {
    if (t >= segment.start - EPSILON && t <= segment.end + EPSILON) {
      const inside = clamp(t, segment.start, segment.end);
      return clamp(segment.editedStart + (inside - segment.start), 0, keptDuration);
    }
  }

  // 제거 구간 내부: 다음 유지 구간의 편집 시작점(= 컷 지점)으로 매핑
  for (const segment of plan.keepSegments) {
    if (segment.start >= t - EPSILON) {
      return clamp(segment.editedStart, 0, keptDuration);
    }
  }

  return clamp(keptDuration, 0, keptDuration);
}

/**
 * 편집 후 시각 → 원본 시각.
 * 유지 구간 경계(컷 지점)는 앞쪽 유지 구간의 끝(제거 시작 시각)으로 매핑된다.
 */
export function editedToSource(plan, editedTime) {
  assertPlan(plan);
  assertTime(editedTime, 'editedTime');
  const keptDuration = plan.totals.keptDuration;
  if (editedTime < -EPSILON || editedTime > keptDuration + EPSILON) {
    throw new RangeError(`editedTime ${editedTime} is outside [0, ${keptDuration}]`);
  }
  const t = clamp(editedTime, 0, keptDuration);

  if (plan.keepSegments.length === 0) return 0;

  for (const segment of plan.keepSegments) {
    if (t >= segment.editedStart - EPSILON && t <= segment.editedEnd + EPSILON) {
      const offset = clamp(t - segment.editedStart, 0, segment.duration);
      const source = segment.start + offset;
      return Object.is(source, -0) ? 0 : source;
    }
  }

  const last = plan.keepSegments[plan.keepSegments.length - 1];
  return Object.is(last.end, -0) ? 0 : last.end;
}

export function createMapper(plan) {
  assertPlan(plan);
  return {
    sourceToEdited: (sourceTime) => sourceToEdited(plan, sourceTime),
    editedToSource: (editedTime) => editedToSource(plan, editedTime),
  };
}
