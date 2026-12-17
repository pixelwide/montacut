/**
 * 공통 오류 타입과 숫자 검증 유틸리티.
 * 의존성 없는 순수 Node ESM 모듈.
 */

export class KeyframeError extends Error {
  /**
   * @param {string} code 한국어 사유를 식별하는 오류 코드
   * @param {string} message 한국어 오류 설명
   * @param {Record<string, unknown>} [details] 추가 진단 정보
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'KeyframeError';
    this.code = code;
    this.details = details;
  }
}

/**
 * 유한한 숫자인지 확인한다. NaN, Infinity, 숫자 아닌 값은 모두 false.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * 유한한 숫자를 요구하고, 아니면 NAN_INPUT 오류를 던진다.
 * @param {unknown} value
 * @param {string} label
 * @param {Record<string, unknown>} [details]
 * @returns {number}
 */
export function assertFiniteNumber(value, label, details = {}) {
  if (!isFiniteNumber(value)) {
    throw new KeyframeError(
      'NAN_INPUT',
      `${label} 값이 NaN이거나 유한한 숫자가 아닙니다.`,
      { ...details, value: String(value) },
    );
  }
  return value;
}
