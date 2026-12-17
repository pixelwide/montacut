/**
 * 정책 정규화 및 기본값.
 * 정책은 순수 데이터이며, 모든 시간 단위는 ms(밀리초)이다.
 */

export const DEFAULT_POLICY = Object.freeze({
  maxOffsetMs: 300,
  minClipLengthMs: 500,
  allowAudioOverlap: false,
  lockedClipsImmobile: true,
});

function assertNonNegativeFinite(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError(`정책 ${name}은(는) 0 이상의 유한한 숫자여야 합니다.`);
  }
}

function assertBoolean(name, value) {
  if (typeof value !== 'boolean') {
    throw new TypeError(`정책 ${name}은(는) 불리언이어야 합니다.`);
  }
}

/**
 * 입력 정책을 기본값과 병합하고 검증한다.
 * @param {Partial<typeof DEFAULT_POLICY> | undefined | null} policy
 * @returns {typeof DEFAULT_POLICY}
 */
export function normalizePolicy(policy) {
  if (policy === undefined || policy === null) {
    return { ...DEFAULT_POLICY };
  }
  if (typeof policy !== 'object' || Array.isArray(policy)) {
    throw new TypeError('정책은 객체여야 합니다.');
  }

  const merged = { ...DEFAULT_POLICY, ...policy };

  assertNonNegativeFinite('maxOffsetMs', merged.maxOffsetMs);
  assertNonNegativeFinite('minClipLengthMs', merged.minClipLengthMs);
  assertBoolean('allowAudioOverlap', merged.allowAudioOverlap);
  assertBoolean('lockedClipsImmobile', merged.lockedClipsImmobile);

  return {
    maxOffsetMs: merged.maxOffsetMs,
    minClipLengthMs: merged.minClipLengthMs,
    allowAudioOverlap: merged.allowAudioOverlap,
    lockedClipsImmobile: merged.lockedClipsImmobile,
  };
}
