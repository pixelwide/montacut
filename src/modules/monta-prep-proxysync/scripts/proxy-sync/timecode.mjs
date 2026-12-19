/**
 * 시작 타임코드 파싱·비교 유틸리티.
 * 지원 형식: HH:MM:SS:FF (논드롭), HH:MM:SS;FF (드롭 표기, 근사 계산)
 */

const TIMECODE_PATTERN = /^(\d{2}):(\d{2}):(\d{2})([:;])(\d{2})$/;

/**
 * @param {string} value
 * @param {number} frameRate
 * @returns {{ok: true, hh: number, mm: number, ss: number, ff: number, separator: string, dropFrame: boolean, totalMs: number, totalFrames: number} | {ok: false, error: string}}
 */
export function parseTimecode(value, frameRate) {
  if (typeof value !== 'string') {
    return { ok: false, error: '타임코드가 문자열이 아닙니다.' };
  }
  if (!Number.isFinite(frameRate) || frameRate <= 0) {
    return { ok: false, error: '프레임레이트가 유효하지 않습니다.' };
  }
  const match = TIMECODE_PATTERN.exec(value.trim());
  if (!match) {
    return { ok: false, error: '타임코드 형식이 HH:MM:SS:FF 가 아닙니다.' };
  }

  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const ss = Number(match[3]);
  const separator = match[4];
  const ff = Number(match[5]);
  const maxFrame = Math.ceil(frameRate) - 1;

  if (mm > 59 || ss > 59) {
    return { ok: false, error: '분 또는 초가 0..59 범위를 벗어났습니다.' };
  }
  if (ff > maxFrame) {
    return { ok: false, error: `프레임 값이 0..${maxFrame} 범위를 벗어났습니다.` };
  }

  const seconds = hh * 3600 + mm * 60 + ss;
  const totalMs = seconds * 1000 + (ff / frameRate) * 1000;
  const totalFrames = Math.round(seconds * frameRate + ff);

  return {
    ok: true,
    hh,
    mm,
    ss,
    ff,
    separator,
    dropFrame: separator === ';',
    totalMs,
    totalFrames,
  };
}

/**
 * 파싱된 타임코드를 문자열로 되돌린다.
 */
export function formatTimecode(parts) {
  const pad = (n) => String(n).padStart(2, '0');
  const separator = parts.separator ?? ':';
  return `${pad(parts.hh)}:${pad(parts.mm)}:${pad(parts.ss)}${separator}${pad(parts.ff)}`;
}

/**
 * 두 파싱 타임코드의 절대 시간 차이(ms).
 */
export function timecodeDiffMs(a, b) {
  return Math.abs(a.totalMs - b.totalMs);
}

/**
 * 두 파싱 타임코드의 프레임 수 차이.
 */
export function timecodeDiffFrames(a, b) {
  return Math.abs(a.totalFrames - b.totalFrames);
}
