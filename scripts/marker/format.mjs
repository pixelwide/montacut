/**
 * 시간 표기와 제목 문자열 유틸리티.
 * 외부 의존성 없는 순수 함수만 둔다.
 */

export const TIME_EPSILON = 1e-6;

/**
 * 초를 유튜브 챕터 타임스탬프로 바꾼다.
 * 1시간 미만은 M:SS, 1시간 이상은 H:MM:SS. 소수점 이하 초는 버린다.
 * forceHours=true면 1시간 미만도 H:MM:SS로 표기한다.
 */
export function formatTimestamp(seconds, { forceHours = false } = {}) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
    throw new RangeError(`startSec must be a finite number: ${String(seconds)}`);
  }
  if (seconds < 0) {
    throw new RangeError(`startSec must be >= 0: ${seconds}`);
  }

  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const pad2 = (value) => String(value).padStart(2, '0');

  if (forceHours || hours > 0) {
    return `${hours}:${pad2(minutes)}:${pad2(secs)}`;
  }
  return `${minutes}:${pad2(secs)}`;
}

/** 문자열 제목의 앞뒤 공백만 제거한다. 문자열이 아니면 빈 문자열. */
export function trimTitle(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** 챕터 한 줄에 넣기 좋도록 공백/줄바꿈을 한 칸으로 접는다. */
export function collapseWhitespace(value) {
  return trimTitle(value).replace(/\s+/g, ' ');
}

/** 유니코드 코드 포인트 기준 길이(한글·이모지 포함). */
export function codePointLength(value) {
  return Array.from(String(value)).length;
}

/** 유니코드 코드 포인트 단위로 자른다. */
export function truncateCodePoints(value, maxLength) {
  const chars = Array.from(String(value));
  if (chars.length <= maxLength) return String(value);
  return chars.slice(0, maxLength).join('');
}
