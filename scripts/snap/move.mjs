import { MIN_CLIP_DURATION_MS } from './constants.mjs';
import { resolvePolicy } from './overlap.mjs';
import { snapClipStart } from './snap.mjs';
import { validateInput, validatePolicy } from './validate.mjs';

function baseResult(normalized, moving, policy) {
  const { request } = normalized;
  return {
    ok: false,
    policy,
    reason: null,
    message: '',
    clipId: moving.id,
    trackId: moving.trackId,
    originalStartMs: moving.startMs,
    proposedStartMs: request.proposedStartMs,
    targetStartMs: request.proposedStartMs,
    finalStartMs: moving.startMs,
    durationMs: moving.durationMs,
    snap: null,
    overlappingClipIds: [],
    lockedClipId: null,
    changes: [],
    clips: normalized.clips.map((clip) => ({ ...clip })),
  };
}

export function moveClip(input, options = {}) {
  const normalized = validateInput(input);
  const { clips, request } = normalized;
  const moving = clips.find((clip) => clip.id === request.clipId);
  const policy = options.policy === undefined ? request.policy : validatePolicy(options.policy);
  const result = baseResult(normalized, moving, policy);

  if (moving.locked) {
    return {
      ...result,
      reason: 'locked-clip',
      message: `잠긴 클립은 이동할 수 없습니다: ${moving.id}`,
    };
  }
  if (request.proposedStartMs < 0) {
    return {
      ...result,
      reason: 'negative-start',
      message: `클립 시작 시각은 음수일 수 없습니다: ${request.proposedStartMs}`,
    };
  }
  if (!(moving.durationMs > 0)) {
    return {
      ...result,
      reason: 'invalid-duration',
      message: `클립 길이는 0보다 커야 합니다: ${moving.durationMs}`,
    };
  }

  const snap = snapClipStart({
    clips,
    trackId: moving.trackId,
    excludeClipId: moving.id,
    proposedStartMs: request.proposedStartMs,
    thresholdMs: request.snapThresholdMs,
    playheadMs: request.playheadMs,
    markers: request.markers,
  });

  const resolved = resolvePolicy({
    clips,
    movingClipId: moving.id,
    startMs: snap.startMs,
    durationMs: moving.durationMs,
    policy,
    minClipDurationMs: MIN_CLIP_DURATION_MS,
  });

  const finalClip = resolved.clips.find((clip) => clip.id === moving.id);
  let message = resolved.message;
  if (resolved.ok) {
    const snapNote = snap.snapped
      ? `스냅: ${snap.reasonLabel} (${snap.distanceMs}ms)`
      : '스냅 없음';
    message = `클립 ${moving.id}을(를) ${snap.startMs}ms로 이동했습니다. (${snapNote}, 변경 ${resolved.changes.length}건)`;
  }

  return {
    ...result,
    ok: resolved.ok,
    reason: resolved.reason,
    message,
    targetStartMs: snap.startMs,
    finalStartMs: finalClip.startMs,
    snap,
    overlappingClipIds: resolved.overlappingClipIds,
    lockedClipId: resolved.lockedClipId,
    changes: resolved.changes,
    clips: resolved.clips,
  };
}
