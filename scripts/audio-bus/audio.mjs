// 순수 오디오 수치 유틸리티. 외부 의존성 없음.

export const EPSILON = 1e-9;
export const FULL_SCALE = 1.0;

export function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function dbToLinear(db) {
  return 10 ** (db / 20);
}

export function linearToDb(linear) {
  if (!(linear > 0)) return -Infinity;
  return 20 * Math.log10(linear);
}

export function round(value, digits = 6) {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * 채널 수 호환성 판정.
 * - 동일: match
 * - 모노(1) -> 스테레오(2): upmix 허용 (L/R 동일 레벨 복제)
 * - 그 외(2->1 등): mismatch
 */
export function channelCompatibility(sourceChannels, destChannels) {
  if (
    !Number.isInteger(sourceChannels) ||
    !Number.isInteger(destChannels) ||
    sourceChannels < 1 ||
    destChannels < 1
  ) {
    return { kind: 'invalid' };
  }
  if (sourceChannels === destChannels) return { kind: 'match' };
  if (sourceChannels === 1 && destChannels === 2) return { kind: 'upmix' };
  return { kind: 'mismatch' };
}

/**
 * 채널 변환. 지원하지 않는 조합이면 null.
 * 모노 -> 스테레오는 동일 레벨 복제 업믹스.
 */
export function convertChannels(signal, fromChannels, toChannels) {
  if (!Array.isArray(signal) || signal.length !== fromChannels) return null;
  if (fromChannels === toChannels) return signal.slice();
  if (fromChannels === 1 && toChannels === 2) {
    return [signal[0], signal[0]];
  }
  return null;
}

/**
 * 팬 적용(밸런스 법).
 * - 모노(1ch): 팬 무시
 * - 스테레오(2ch): pan=-1 왼쪽만, 0 중앙(양쪽 1.0), +1 오른쪽만
 */
export function applyPan(signal, pan) {
  if (!Array.isArray(signal)) return signal;
  if (signal.length === 1) return signal.slice();
  if (signal.length === 2) {
    const p = clamp(Number.isFinite(pan) ? pan : 0, -1, 1);
    const left = p <= 0 ? 1 : 1 - p;
    const right = p >= 0 ? 1 : 1 + p;
    return [signal[0] * left, signal[1] * right];
  }
  return signal.slice();
}

export function scaleSignal(signal, gainLinear) {
  return signal.map((value) => value * gainLinear);
}

export function peakOf(signal) {
  let peak = 0;
  for (const value of signal) {
    const abs = Math.abs(value);
    if (abs > peak) peak = abs;
  }
  return peak;
}

export function sumPeakAcrossChannels(perChannelPeaks) {
  if (!Array.isArray(perChannelPeaks) || perChannelPeaks.length === 0) return 0;
  let max = 0;
  for (const value of perChannelPeaks) {
    const abs = Math.abs(value);
    if (abs > max) max = abs;
  }
  return max;
}

export function isClipping(peak, ceiling = FULL_SCALE) {
  return peak > ceiling + EPSILON;
}

/**
 * 0 dBFS 기준 헤드룸(dB). 피크가 0이면 null.
 */
export function headroomDb(peak, ceiling = FULL_SCALE) {
  if (!(peak > 0)) return null;
  return linearToDb(ceiling / peak);
}
