import {
  CHECK_KEYS,
  CHECK_NAMES,
  CODES,
  DEFAULT_POLICY,
  POLICY_KEYS,
  REQUIRED_MEDIA_FIELDS,
  STATUS,
} from './constants.mjs';
import { parseTimecode } from './timecode.mjs';

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorItem(code, message, details = {}) {
  return {
    check: CHECK_KEYS.INPUT,
    name: CHECK_NAMES[CHECK_KEYS.INPUT],
    status: STATUS.ERROR,
    code,
    message,
    details,
  };
}

/**
 * 정책 병합 및 검증. 누락된 키는 기본값을 사용한다.
 * @returns {{ok: boolean, policy: object, errors: Array}}
 */
export function normalizePolicy(policy) {
  const errors = [];
  const merged = { ...DEFAULT_POLICY };

  if (policy === undefined) {
    return { ok: true, policy: merged, errors };
  }
  if (!isPlainObject(policy)) {
    errors.push(
      errorItem(CODES.POLICY_VALUE_INVALID, '정책은 객체여야 합니다.', {
        received: policy === null ? 'null' : typeof policy,
      }),
    );
    return { ok: false, policy: merged, errors };
  }

  for (const key of POLICY_KEYS) {
    if (policy[key] === undefined) continue;
    const value = policy[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      errors.push(
        errorItem(CODES.POLICY_VALUE_INVALID, `정책 ${key}는 0 이상의 유한한 수여야 합니다.`, {
          key,
          received: value,
        }),
      );
      continue;
    }
    merged[key] = value;
  }

  return { ok: errors.length === 0, policy: merged, errors };
}

function validateMediaSide(sideName, meta, errors) {
  const present = (field) => meta[field] !== undefined && meta[field] !== null && meta[field] !== '';

  const missing = REQUIRED_MEDIA_FIELDS.filter((field) => !present(field));
  if (missing.length > 0) {
    errors.push(
      errorItem(CODES.REQUIRED_FIELD_MISSING, `${sideName} 필수 필드가 누락되었습니다: ${missing.join(', ')}`, {
        side: sideName,
        missing,
      }),
    );
  }

  if (present('durationMs')) {
    const value = meta.durationMs;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      errors.push(
        errorItem(CODES.INPUT_VALUE_INVALID, `${sideName}.durationMs는 0보다 큰 유한한 수여야 합니다.`, {
          side: sideName,
          field: 'durationMs',
          received: value,
        }),
      );
    }
  }

  if (present('frameRate')) {
    const value = meta.frameRate;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      errors.push(
        errorItem(CODES.INPUT_VALUE_INVALID, `${sideName}.frameRate는 0보다 큰 유한한 수여야 합니다.`, {
          side: sideName,
          field: 'frameRate',
          received: value,
        }),
      );
    }
  }

  if (present('audioSampleRate')) {
    const value = meta.audioSampleRate;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      errors.push(
        errorItem(CODES.INPUT_VALUE_INVALID, `${sideName}.audioSampleRate는 0보다 큰 유한한 수여야 합니다.`, {
          side: sideName,
          field: 'audioSampleRate',
          received: value,
        }),
      );
    }
  }

  if (present('channelCount')) {
    const value = meta.channelCount;
    if (!Number.isInteger(value) || value < 1) {
      errors.push(
        errorItem(CODES.INPUT_VALUE_INVALID, `${sideName}.channelCount는 1 이상의 정수여야 합니다.`, {
          side: sideName,
          field: 'channelCount',
          received: value,
        }),
      );
    }
  }

  if (present('channelLayout')) {
    const layout = meta.channelLayout;
    if (!Array.isArray(layout) || layout.some((ch) => typeof ch !== 'string' || ch.trim() === '')) {
      errors.push(
        errorItem(CODES.INPUT_VALUE_INVALID, `${sideName}.channelLayout은 비어 있지 않은 문자열 배열이어야 합니다.`, {
          side: sideName,
          field: 'channelLayout',
          received: layout,
        }),
      );
    } else {
      if (Number.isInteger(meta.channelCount) && layout.length !== meta.channelCount) {
        errors.push(
          errorItem(
            CODES.CHANNEL_LAYOUT_INVALID,
            `${sideName}.channelLayout 길이(${layout.length})가 channelCount(${meta.channelCount})와 다릅니다.`,
            { side: sideName, channelCount: meta.channelCount, layoutLength: layout.length },
          ),
        );
      }
      const duplicates = layout.filter((ch, idx) => layout.indexOf(ch) !== idx);
      if (duplicates.length > 0) {
        errors.push(
          errorItem(CODES.CHANNEL_LAYOUT_INVALID, `${sideName}.channelLayout에 중복 채널이 있습니다: ${[...new Set(duplicates)].join(', ')}`, {
            side: sideName,
            duplicates: [...new Set(duplicates)],
          }),
        );
      }
    }
  }

  if (present('sampleCount')) {
    const value = meta.sampleCount;
    if (!Number.isInteger(value) || value < 1) {
      errors.push(
        errorItem(CODES.INPUT_VALUE_INVALID, `${sideName}.sampleCount는 1 이상의 정수여야 합니다.`, {
          side: sideName,
          field: 'sampleCount',
          received: value,
        }),
      );
    }
  }

  if (present('startTimecode')) {
    const frameRateValid =
      typeof meta.frameRate === 'number' && Number.isFinite(meta.frameRate) && meta.frameRate > 0;
    if (frameRateValid) {
      const parsed = parseTimecode(meta.startTimecode, meta.frameRate);
      if (!parsed.ok) {
        errors.push(
          errorItem(CODES.TIMECODE_FORMAT_INVALID, `${sideName}.startTimecode 형식 오류: ${parsed.error}`, {
            side: sideName,
            field: 'startTimecode',
            received: meta.startTimecode,
            reason: parsed.error,
          }),
        );
      }
    } else if (typeof meta.startTimecode !== 'string' || !/^\d{2}:\d{2}:\d{2}[:;]\d{2}$/.test(meta.startTimecode.trim())) {
      errors.push(
        errorItem(CODES.TIMECODE_FORMAT_INVALID, `${sideName}.startTimecode 형식이 HH:MM:SS:FF 가 아닙니다.`, {
          side: sideName,
          field: 'startTimecode',
          received: meta.startTimecode,
        }),
      );
    }
  }
}

/**
 * 입력 전체 검증. 입력이 비어 있어도 예외를 던지지 않고 오류 항목 목록을 반환한다.
 * @returns {{valid: boolean, errors: Array, policy: object}}
 */
export function validateInput(input) {
  const errors = [];
  const policyResult = normalizePolicy(isPlainObject(input) ? input.policy : undefined);
  errors.push(...policyResult.errors);

  if (!isPlainObject(input)) {
    errors.push(
      errorItem(CODES.INPUT_MISSING, '입력이 비어 있거나 객체가 아닙니다.', {
        received: input === null ? 'null' : typeof input,
      }),
    );
    return { valid: false, errors, policy: policyResult.policy };
  }

  const missingSides = [];
  if (!isPlainObject(input.original)) missingSides.push('original');
  if (!isPlainObject(input.proxy)) missingSides.push('proxy');

  if (missingSides.length > 0) {
    errors.push(
      errorItem(CODES.INPUT_MISSING, `원본 또는 프록시 메타가 없습니다: ${missingSides.join(', ')}`, {
        missingSides,
      }),
    );
    return { valid: errors.length === 0, errors, policy: policyResult.policy };
  }

  validateMediaSide('original', input.original, errors);
  validateMediaSide('proxy', input.proxy, errors);

  return { valid: errors.length === 0, errors, policy: policyResult.policy };
}
