import { clamp01 } from './metrics.mjs';

export const DEFAULT_SETTINGS = Object.freeze({
  minSceneSec: 1.5,
  maxSceneSec: 12,
  sensitivity: 0.5,
  transitionMinFrames: 3,
  transitionMinHist: 0.12,
  transitionMinMotion: 0.1,
  transitionMinTotalHist: 0.45,
  transitionMaxPeakHist: 0.65,
  transitionMergeGapSec: 1.0,
  mergeGapSec: 0.4,
  silenceThreshold: 0.08,
  silenceMinSec: 0.3,
  silenceAlignSec: 0.5,
});

function requireFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name}는 유한한 숫자여야 합니다.`);
  }
  return value;
}

/**
 * 설정을 기본값과 병합하고 범위를 검증한다.
 */
export function normalizeSettings(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('settings는 객체여야 합니다.');
  }
  const s = { ...DEFAULT_SETTINGS, ...input };

  requireFiniteNumber(s.minSceneSec, 'minSceneSec');
  requireFiniteNumber(s.maxSceneSec, 'maxSceneSec');
  requireFiniteNumber(s.sensitivity, 'sensitivity');
  requireFiniteNumber(s.transitionMinFrames, 'transitionMinFrames');
  requireFiniteNumber(s.transitionMinHist, 'transitionMinHist');
  requireFiniteNumber(s.transitionMinMotion, 'transitionMinMotion');
  requireFiniteNumber(s.transitionMinTotalHist, 'transitionMinTotalHist');
  requireFiniteNumber(s.transitionMaxPeakHist, 'transitionMaxPeakHist');
  requireFiniteNumber(s.transitionMergeGapSec, 'transitionMergeGapSec');
  requireFiniteNumber(s.mergeGapSec, 'mergeGapSec');
  requireFiniteNumber(s.silenceThreshold, 'silenceThreshold');
  requireFiniteNumber(s.silenceMinSec, 'silenceMinSec');
  requireFiniteNumber(s.silenceAlignSec, 'silenceAlignSec');

  if (s.minSceneSec <= 0) {
    throw new RangeError('minSceneSec는 0보다 커야 합니다.');
  }
  if (s.maxSceneSec < s.minSceneSec) {
    throw new RangeError('maxSceneSec는 minSceneSec 이상이어야 합니다.');
  }
  if (s.sensitivity < 0 || s.sensitivity > 1) {
    throw new RangeError('sensitivity는 0 이상 1 이하여야 합니다.');
  }
  if (!Number.isInteger(s.transitionMinFrames) || s.transitionMinFrames < 2) {
    throw new RangeError('transitionMinFrames는 2 이상의 정수여야 합니다.');
  }
  if (s.transitionMinHist < 0 || s.transitionMinHist > 1) {
    throw new RangeError('transitionMinHist는 0 이상 1 이하여야 합니다.');
  }
  if (s.transitionMinMotion < 0 || s.transitionMinMotion > 1) {
    throw new RangeError('transitionMinMotion은 0 이상 1 이하여야 합니다.');
  }
  if (s.transitionMinTotalHist < 0) {
    throw new RangeError('transitionMinTotalHist는 0 이상이어야 합니다.');
  }
  if (s.transitionMaxPeakHist < 0 || s.transitionMaxPeakHist > 1) {
    throw new RangeError('transitionMaxPeakHist는 0 이상 1 이하여야 합니다.');
  }
  if (s.transitionMaxPeakHist < s.transitionMinHist) {
    throw new RangeError('transitionMaxPeakHist는 transitionMinHist 이상이어야 합니다.');
  }
  if (s.transitionMergeGapSec < 0) {
    throw new RangeError('transitionMergeGapSec는 0 이상이어야 합니다.');
  }
  if (s.mergeGapSec < 0) {
    throw new RangeError('mergeGapSec는 0 이상이어야 합니다.');
  }
  if (s.silenceThreshold < 0 || s.silenceThreshold > 1) {
    throw new RangeError('silenceThreshold는 0 이상 1 이하여야 합니다.');
  }
  if (s.silenceMinSec < 0) {
    throw new RangeError('silenceMinSec는 0 이상이어야 합니다.');
  }
  if (s.silenceAlignSec < 0) {
    throw new RangeError('silenceAlignSec는 0 이상이어야 합니다.');
  }

  return {
    minSceneSec: s.minSceneSec,
    maxSceneSec: s.maxSceneSec,
    sensitivity: s.sensitivity,
    transitionMinFrames: s.transitionMinFrames,
    transitionMinHist: s.transitionMinHist,
    transitionMinMotion: s.transitionMinMotion,
    transitionMinTotalHist: s.transitionMinTotalHist,
    transitionMaxPeakHist: s.transitionMaxPeakHist,
    transitionMergeGapSec: s.transitionMergeGapSec,
    mergeGapSec: s.mergeGapSec,
    silenceThreshold: s.silenceThreshold,
    silenceMinSec: s.silenceMinSec,
    silenceAlignSec: s.silenceAlignSec,
  };
}

/**
 * 민감도가 높을수록 컷 수용 임계값이 낮아진다.
 */
export function cutThreshold(settings) {
  const s = normalizeSettings(settings);
  return clamp01(0.46 - 0.3 * s.sensitivity);
}

export function weakThreshold(settings) {
  return cutThreshold(settings) * 0.5;
}
