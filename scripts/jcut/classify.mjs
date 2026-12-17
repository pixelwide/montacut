/**
 * 클립의 비디오/오디오 구간 기하 계산과 J컷·L컷·동기 분류.
 */

import { CLASSIFICATION_LABELS } from './messages.mjs';

/**
 * 클립 시간값이 모두 유한한 숫자인지 검사한다.
 * @param {any} clip
 * @returns {boolean}
 */
export function hasValidTimes(clip) {
  if (!clip || typeof clip !== 'object') return false;
  return ['videoStartMs', 'videoEndMs', 'audioStartMs', 'audioEndMs'].every(
    (key) => typeof clip[key] === 'number' && Number.isFinite(clip[key]),
  );
}

/**
 * 클립 구간의 길이와 오프셋, 분류를 계산한다.
 *
 * 정의:
 * - startOffsetMs = audioStartMs - videoStartMs (음수 = 오디오 선행 = J컷 방향)
 * - endOffsetMs   = audioEndMs - videoEndMs     (양수 = 오디오 후행 = L컷 방향)
 * - leadMs = max(0, videoStartMs - audioStartMs)  (오디오 선행량)
 * - tailMs = max(0, audioEndMs - videoEndMs)      (오디오 후행량)
 * - maxObservedOffsetMs = max(leadMs, tailMs)
 *
 * @param {object} clip
 */
export function analyzeClipGeometry(clip) {
  if (!hasValidTimes(clip)) {
    return {
      valid: false,
      videoDurationMs: null,
      audioDurationMs: null,
      startOffsetMs: null,
      endOffsetMs: null,
      leadMs: null,
      tailMs: null,
      maxObservedOffsetMs: null,
      classification: 'invalid',
      classificationLabel: CLASSIFICATION_LABELS.invalid,
    };
  }

  const {
    videoStartMs,
    videoEndMs,
    audioStartMs,
    audioEndMs,
  } = clip;

  const videoDurationMs = videoEndMs - videoStartMs;
  const audioDurationMs = audioEndMs - audioStartMs;
  const startOffsetMs = audioStartMs - videoStartMs;
  const endOffsetMs = audioEndMs - videoEndMs;
  const leadMs = Math.max(0, videoStartMs - audioStartMs);
  const tailMs = Math.max(0, audioEndMs - videoEndMs);

  let classification;
  if (leadMs > 0 && tailMs > 0) {
    classification = 'j_l_cut';
  } else if (leadMs > 0) {
    classification = 'j_cut';
  } else if (tailMs > 0) {
    classification = 'l_cut';
  } else if (startOffsetMs === 0 && endOffsetMs === 0) {
    classification = 'sync';
  } else {
    classification = 'mismatch';
  }

  return {
    valid: true,
    videoDurationMs,
    audioDurationMs,
    startOffsetMs,
    endOffsetMs,
    leadMs,
    tailMs,
    maxObservedOffsetMs: Math.max(leadMs, tailMs),
    classification,
    classificationLabel: CLASSIFICATION_LABELS[classification],
  };
}
