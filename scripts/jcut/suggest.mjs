/**
 * 클립별 오프셋 정렬 제안 계산.
 *
 * 정렬 제안 규칙:
 * - 비디오가 오디오보다 늦게 시작하거나(오디오가 비디오 앞을 덮지 않음) 오프셋이 최대치를 초과하면
 *   오디오 시작을 정책 한도 안으로 당긴다.
 * - 비디오가 오디오보다 늦게 끝나거나 오프셋이 최대치를 초과하면
 *   오디오 끝을 정책 한도 안으로 늘린다.
 * - 정상 J컷/L컷(한도 이내, 비디오 구간 커버)은 그대로 유지한다.
 * - 잠금 클립이고 lockedClipsImmobile=true이면 제안이 차단된다.
 */

import { messageForCode } from './messages.mjs';

/**
 * @param {object} clip
 * @param {ReturnType<import('./classify.mjs').analyzeClipGeometry>} geometry
 * @param {import('./policy.mjs').DEFAULT_POLICY} policy
 */
export function buildClipSuggestion(clip, geometry, policy) {
  const before = {
    audioStartMs: clip.audioStartMs ?? null,
    audioEndMs: clip.audioEndMs ?? null,
  };

  if (!geometry.valid) {
    return {
      required: false,
      blocked: false,
      possible: false,
      before,
      candidate: null,
      after: before,
      trimStartMs: 0,
      trimEndMs: 0,
      resultingAudioDurationMs: null,
      minLengthViolation: false,
      candidateMinLengthViolation: false,
      reasonCode: 'ERR_INVALID_CLIP',
      message: '입력값이 유효하지 않아 정렬 제안을 계산할 수 없습니다.',
    };
  }

  const {
    videoStartMs,
    videoEndMs,
    audioStartMs,
    audioEndMs,
  } = clip;
  const {
    videoDurationMs,
    audioDurationMs,
    leadMs,
    tailMs,
  } = geometry;

  const negativeVideo = videoDurationMs < 0;
  const negativeAudio = audioDurationMs < 0;

  let candidate = null;
  if (!negativeVideo) {
    let candStart = audioStartMs;
    let candEnd = audioEndMs;

    if (audioStartMs > videoStartMs) {
      // 오디오가 비디오 시작보다 늦게 시작 → 비디오 시작에 맞춘다.
      candStart = videoStartMs;
    } else if (leadMs > policy.maxOffsetMs) {
      // J컷 오프셋이 한도 초과 → 한도까지만 선행하도록 당긴다.
      candStart = videoStartMs - policy.maxOffsetMs;
    }

    if (audioEndMs < videoEndMs) {
      // 오디오가 비디오 끝보다 먼저 끝남 → 비디오 끝에 맞춘다.
      candEnd = videoEndMs;
    } else if (tailMs > policy.maxOffsetMs) {
      // L컷 오프셋이 한도 초과 → 한도까지만 후행하도록 늘린다.
      candEnd = videoEndMs + policy.maxOffsetMs;
    }

    candidate = { audioStartMs: candStart, audioEndMs: candEnd };
  }

  const possible = candidate !== null && candidate.audioEndMs >= candidate.audioStartMs;
  const candidateDurationMs = possible
    ? candidate.audioEndMs - candidate.audioStartMs
    : null;

  const changed = possible
    ? candidate.audioStartMs !== audioStartMs || candidate.audioEndMs !== audioEndMs
    : true;

  const required = changed || negativeVideo || negativeAudio;
  const locked = Boolean(clip.locked);
  const blocked = required && locked && policy.lockedClipsImmobile;

  let after;
  if (!required) {
    after = before;
  } else if (blocked) {
    after = before;
  } else if (possible) {
    after = candidate;
  } else {
    after = null;
  }

  const resultingAudioDurationMs = after
    && Number.isFinite(after.audioStartMs)
    && Number.isFinite(after.audioEndMs)
    ? after.audioEndMs - after.audioStartMs
    : null;

  const minLengthViolation = Boolean(
    required
      && possible
      && !blocked
      && candidateDurationMs !== null
      && candidateDurationMs < policy.minClipLengthMs,
  );

  const candidateMinLengthViolation = Boolean(
    possible
      && candidateDurationMs !== null
      && candidateDurationMs < policy.minClipLengthMs,
  );

  const trimStartMs = candidate && possible
    ? candidate.audioStartMs - audioStartMs
    : 0;
  const trimEndMs = candidate && possible
    ? audioEndMs - candidate.audioEndMs
    : 0;

  let reasonCode;
  let message;
  if (!required) {
    reasonCode = 'SUGGEST_NONE';
    message = messageForCode('SUGGEST_NONE');
  } else if (blocked) {
    reasonCode = 'WARN_LOCKED_ALIGNMENT_BLOCKED';
    message = messageForCode('WARN_LOCKED_ALIGNMENT_BLOCKED');
  } else if (!possible) {
    reasonCode = negativeVideo ? 'ERR_NEGATIVE_VIDEO_LENGTH' : 'ERR_NEGATIVE_AUDIO_LENGTH';
    message = '구간이 유효하지 않아 정렬 제안을 계산할 수 없습니다.';
  } else {
    reasonCode = 'SUGGEST_ALIGN_AUDIO';
    message = messageForCode('SUGGEST_ALIGN_AUDIO');
  }

  return {
    required,
    blocked,
    possible,
    before,
    candidate: candidate ? { ...candidate } : null,
    after: after ? { ...after } : null,
    trimStartMs,
    trimEndMs,
    resultingAudioDurationMs,
    minLengthViolation,
    candidateMinLengthViolation,
    reasonCode,
    message,
  };
}
