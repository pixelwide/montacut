/**
 * 자막 QC 입력 스키마 검증 및 설정 기본값.
 * 의존성 없는 순수 ESM 모듈.
 */

export const DEFAULT_SETTINGS = Object.freeze({
  minDurationMs: 800,
  maxCps: 17,
  minGapMs: 100,
  corrections: Object.freeze({}),
  bannedPhrases: Object.freeze([]),
  requireSpeaker: false,
});

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isFiniteNumber = (value) =>
  typeof value === 'number' && Number.isFinite(value);

const isNonEmptyString = (value) =>
  typeof value === 'string' && value.trim().length > 0;

/**
 * 입력 스키마를 검증한다.
 * @param {unknown} input
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateInput(input) {
  const errors = [];

  if (!isPlainObject(input)) {
    return { ok: false, errors: ['입력은 JSON 객체여야 합니다.'] };
  }

  if (!Array.isArray(input.cues)) {
    errors.push('cues는 배열이어야 합니다.');
  } else {
    const seenIds = new Set();
    input.cues.forEach((cue, index) => {
      const path = `cues[${index}]`;

      if (!isPlainObject(cue)) {
        errors.push(`${path}은(는) 객체여야 합니다.`);
        return;
      }

      if (!isNonEmptyString(cue.id)) {
        errors.push(`${path}.id는 비어 있지 않은 문자열이어야 합니다.`);
      } else if (seenIds.has(cue.id)) {
        errors.push(`${path}.id "${cue.id}"이(가) 중복되었습니다.`);
      } else {
        seenIds.add(cue.id);
      }

      if (!isFiniteNumber(cue.startMs) || cue.startMs < 0) {
        errors.push(`${path}.startMs는 0 이상의 유한한 숫자여야 합니다.`);
      }

      if (!isFiniteNumber(cue.endMs) || cue.endMs < 0) {
        errors.push(`${path}.endMs는 0 이상의 유한한 숫자여야 합니다.`);
      }

      if (typeof cue.text !== 'string') {
        errors.push(`${path}.text는 문자열이어야 합니다.`);
      }

      if (cue.speaker !== undefined && typeof cue.speaker !== 'string') {
        errors.push(`${path}.speaker는 문자열이어야 합니다.`);
      }
    });
  }

  if (input.settings !== undefined) {
    const settings = input.settings;
    if (!isPlainObject(settings)) {
      errors.push('settings는 객체여야 합니다.');
    } else {
      if (
        settings.minDurationMs !== undefined &&
        (!isFiniteNumber(settings.minDurationMs) || settings.minDurationMs < 0)
      ) {
        errors.push(
          'settings.minDurationMs는 0 이상의 유한한 숫자여야 합니다.',
        );
      }

      if (
        settings.maxCps !== undefined &&
        (!isFiniteNumber(settings.maxCps) || settings.maxCps <= 0)
      ) {
        errors.push('settings.maxCps는 0보다 큰 유한한 숫자여야 합니다.');
      }

      if (
        settings.minGapMs !== undefined &&
        (!isFiniteNumber(settings.minGapMs) || settings.minGapMs < 0)
      ) {
        errors.push('settings.minGapMs는 0 이상의 유한한 숫자여야 합니다.');
      }

      if (settings.corrections !== undefined) {
        if (!isPlainObject(settings.corrections)) {
          errors.push(
            'settings.corrections는 틀린 표현→올바른 표현 객체여야 합니다.',
          );
        } else {
          for (const [wrong, right] of Object.entries(settings.corrections)) {
            if (!isNonEmptyString(wrong)) {
              errors.push(
                'settings.corrections의 키는 비어 있지 않은 문자열이어야 합니다.',
              );
            }
            if (typeof right !== 'string') {
              errors.push(
                `settings.corrections["${wrong}"] 값은 문자열이어야 합니다.`,
              );
            }
          }
        }
      }

      if (settings.bannedPhrases !== undefined) {
        if (!Array.isArray(settings.bannedPhrases)) {
          errors.push('settings.bannedPhrases는 문자열 배열이어야 합니다.');
        } else {
          settings.bannedPhrases.forEach((phrase, index) => {
            if (!isNonEmptyString(phrase)) {
              errors.push(
                `settings.bannedPhrases[${index}]는 비어 있지 않은 문자열이어야 합니다.`,
              );
            }
          });
        }
      }

      if (
        settings.requireSpeaker !== undefined &&
        typeof settings.requireSpeaker !== 'boolean'
      ) {
        errors.push('settings.requireSpeaker는 불리언이어야 합니다.');
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * 검증된 input의 settings에 기본값을 채워 새 객체로 반환한다.
 * @param {object} [settings]
 */
export function resolveSettings(settings = {}) {
  return {
    minDurationMs: settings.minDurationMs ?? DEFAULT_SETTINGS.minDurationMs,
    maxCps: settings.maxCps ?? DEFAULT_SETTINGS.maxCps,
    minGapMs: settings.minGapMs ?? DEFAULT_SETTINGS.minGapMs,
    corrections: { ...(settings.corrections ?? {}) },
    bannedPhrases: [...(settings.bannedPhrases ?? DEFAULT_SETTINGS.bannedPhrases)],
    requireSpeaker: settings.requireSpeaker ?? DEFAULT_SETTINGS.requireSpeaker,
  };
}
