import { EPSILON } from './constants.mjs';
import { normalizePolicy } from './policy.mjs';

function makeIssue(code, severity, message, extra = {}) {
  return { code, severity, message, ...extra };
}

/**
 * 입력 메타데이터를 검사하고 유효한 무음 구간만 추린다.
 * - 오류(error): 구간 자체를 사용할 수 없어 제외한다.
 * - 경고(warning): 보정/병합하거나 정책 단계에서 건너뛴다.
 */
export function validateInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('input must be an object');
  }
  const { duration, silences } = input;
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new RangeError('duration must be a finite number greater than 0');
  }
  if (!Array.isArray(silences)) {
    throw new TypeError('silences must be an array');
  }
  const policy = normalizePolicy(input.policy);

  const errors = [];
  const warnings = [];
  const valid = [];
  const rejected = [];

  silences.forEach((raw, index) => {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(
        makeIssue('invalid_interval', 'error', `무음 구간 #${index}가 객체가 아닙니다.`, {
          index,
        }),
      );
      rejected.push({ index, reason: 'invalid_interval' });
      return;
    }

    const { start, end } = raw;
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      errors.push(
        makeIssue(
          'non_finite_bound',
          'error',
          `무음 구간 #${index}의 시작/끝이 유한한 숫자가 아닙니다.`,
          { index, start, end },
        ),
      );
      rejected.push({ index, reason: 'non_finite_bound' });
      return;
    }

    let db = raw.db;
    if (!Number.isFinite(db)) {
      warnings.push(
        makeIssue('invalid_db', 'warning', `무음 구간 #${index}의 dB가 유효하지 않아 null로 처리합니다.`, {
          index,
          db,
        }),
      );
      db = null;
    }

    if (start < 0 || end < 0) {
      errors.push(
        makeIssue('negative_bound', 'error', `무음 구간 #${index}에 음수 시각이 있습니다(${start}~${end}).`, {
          index,
          start,
          end,
        }),
      );
      rejected.push({ index, reason: 'negative_bound' });
      return;
    }

    if (end < start) {
      errors.push(
        makeIssue('reversed', 'error', `무음 구간 #${index}의 끝(${end})이 시작(${start})보다 작습니다.`, {
          index,
          start,
          end,
        }),
      );
      rejected.push({ index, reason: 'reversed' });
      return;
    }

    if (end > duration + EPSILON) {
      errors.push(
        makeIssue(
          'exceeds_duration',
          'error',
          `무음 구간 #${index}의 끝(${end})이 전체 길이(${duration})를 초과합니다.`,
          { index, start, end, duration },
        ),
      );
      rejected.push({ index, reason: 'exceeds_duration' });
      return;
    }

    const clampedEnd = Math.min(end, duration);

    if (clampedEnd - start <= EPSILON) {
      warnings.push(
        makeIssue('zero_length', 'warning', `무음 구간 #${index}의 길이가 0이라 제외합니다.`, {
          index,
          start,
          end,
        }),
      );
      rejected.push({ index, reason: 'zero_length' });
      return;
    }

    valid.push({ index, start, end: clampedEnd, db });
  });

  return { duration, policy, errors, warnings, valid, rejected };
}
