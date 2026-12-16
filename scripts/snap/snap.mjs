import { SNAP_PRIORITY, SNAP_REASON_LABELS } from './constants.mjs';
import { ValidationError } from './validate.mjs';

function makeCandidate(positionMs, reason, extra = {}) {
  return {
    positionMs,
    reason,
    reasonLabel: SNAP_REASON_LABELS[reason],
    priority: SNAP_PRIORITY[reason],
    ...extra,
  };
}

export function buildSnapCandidates({
  clips,
  trackId,
  excludeClipId,
  playheadMs = null,
  markers = [],
}) {
  const candidates = [];

  if (typeof playheadMs === 'number' && Number.isFinite(playheadMs) && playheadMs >= 0) {
    candidates.push(makeCandidate(playheadMs, 'playhead'));
  }

  for (const markerMs of markers) {
    if (typeof markerMs === 'number' && Number.isFinite(markerMs) && markerMs >= 0) {
      candidates.push(makeCandidate(markerMs, 'marker'));
    }
  }

  for (const clip of clips) {
    if (clip.trackId !== trackId || clip.id === excludeClipId) continue;
    candidates.push(
      makeCandidate(clip.startMs, 'clip-start', { clipId: clip.id, edge: 'start' }),
    );
    candidates.push(
      makeCandidate(clip.startMs + clip.durationMs, 'clip-end', { clipId: clip.id, edge: 'end' }),
    );
  }

  candidates.push(makeCandidate(0, 'zero'));

  return candidates;
}

export function computeSnap({ proposedStartMs, thresholdMs, candidates }) {
  if (typeof proposedStartMs !== 'number' || !Number.isFinite(proposedStartMs)) {
    throw new ValidationError('INVALID_PROPOSED_START', 'proposedStartMs는 유한한 숫자여야 합니다.');
  }
  if (typeof thresholdMs !== 'number' || !Number.isFinite(thresholdMs) || thresholdMs < 0) {
    throw new ValidationError(
      'INVALID_SNAP_THRESHOLD',
      'snapThresholdMs는 0 이상의 유한한 숫자여야 합니다.',
    );
  }
  if (!Array.isArray(candidates)) {
    throw new ValidationError('INVALID_CANDIDATES', '스냅 후보는 배열이어야 합니다.');
  }

  const eligible = [];
  for (const candidate of candidates) {
    const distanceMs = Math.abs(candidate.positionMs - proposedStartMs);
    if (distanceMs <= thresholdMs) {
      eligible.push({ ...candidate, distanceMs });
    }
  }

  if (eligible.length === 0) {
    return {
      snapped: false,
      proposedStartMs,
      thresholdMs,
      startMs: proposedStartMs,
      candidateMs: null,
      deltaMs: 0,
      distanceMs: null,
      reason: null,
      reasonLabel: null,
      clipId: null,
      edge: null,
    };
  }

  // 정렬: 거리 -> 우선순위(플레이헤드>마커>클립 경계>0) -> 작은 좌표 -> 안정 정렬(생성 순)
  eligible.sort(
    (a, b) =>
      a.distanceMs - b.distanceMs ||
      a.priority - b.priority ||
      a.positionMs - b.positionMs,
  );
  const chosen = eligible[0];

  return {
    snapped: true,
    proposedStartMs,
    thresholdMs,
    startMs: chosen.positionMs,
    candidateMs: chosen.positionMs,
    deltaMs: chosen.positionMs - proposedStartMs,
    distanceMs: chosen.distanceMs,
    reason: chosen.reason,
    reasonLabel: chosen.reasonLabel,
    clipId: chosen.clipId ?? null,
    edge: chosen.edge ?? null,
  };
}

export function snapClipStart({
  clips,
  trackId,
  excludeClipId,
  proposedStartMs,
  thresholdMs,
  playheadMs = null,
  markers = [],
}) {
  const candidates = buildSnapCandidates({
    clips,
    trackId,
    excludeClipId,
    playheadMs,
    markers,
  });
  return computeSnap({ proposedStartMs, thresholdMs, candidates });
}
