import { POLICIES, TRACK_KINDS } from './constants.mjs';

export class ValidationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ValidationError';
    this.code = code;
  }
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function validatePolicy(policy) {
  if (!POLICIES.includes(policy)) {
    throw new ValidationError(
      'INVALID_POLICY',
      `request.policy는 reject, push, trim-neighbor 중 하나여야 합니다: ${String(policy)}`,
    );
  }
  return policy;
}

export function validateTracks(tracks) {
  if (!Array.isArray(tracks)) {
    throw new ValidationError('INVALID_TRACKS', 'tracks는 배열이어야 합니다.');
  }
  const seen = new Set();
  return tracks.map((track, index) => {
    if (!isPlainObject(track)) {
      throw new ValidationError('INVALID_TRACK', `트랙은 객체여야 합니다. (인덱스 ${index})`);
    }
    if (typeof track.id !== 'string' || track.id.trim() === '') {
      throw new ValidationError(
        'INVALID_TRACK_ID',
        `트랙 id는 비어 있지 않은 문자열이어야 합니다. (인덱스 ${index})`,
      );
    }
    if (seen.has(track.id)) {
      throw new ValidationError('DUPLICATE_TRACK_ID', `트랙 id가 중복되었습니다: ${track.id}`);
    }
    seen.add(track.id);
    if (!TRACK_KINDS.includes(track.kind)) {
      throw new ValidationError(
        'INVALID_TRACK_KIND',
        `트랙 종류는 video, audio, subtitle 중 하나여야 합니다: ${String(track.kind)}`,
      );
    }
    return { id: track.id, kind: track.kind };
  });
}

export function validateClips(clips, trackIds) {
  if (!Array.isArray(clips)) {
    throw new ValidationError('INVALID_CLIPS', 'clips는 배열이어야 합니다.');
  }
  const seen = new Set();
  return clips.map((clip, index) => {
    if (!isPlainObject(clip)) {
      throw new ValidationError('INVALID_CLIP', `클립은 객체여야 합니다. (인덱스 ${index})`);
    }
    if (typeof clip.id !== 'string' || clip.id.trim() === '') {
      throw new ValidationError(
        'INVALID_CLIP_ID',
        `클립 id는 비어 있지 않은 문자열이어야 합니다. (인덱스 ${index})`,
      );
    }
    if (seen.has(clip.id)) {
      throw new ValidationError('DUPLICATE_CLIP_ID', `클립 id가 중복되었습니다: ${clip.id}`);
    }
    seen.add(clip.id);
    if (typeof clip.trackId !== 'string' || !trackIds.has(clip.trackId)) {
      throw new ValidationError(
        'UNKNOWN_CLIP_TRACK',
        `클립 ${clip.id}의 트랙을 찾을 수 없습니다: ${String(clip.trackId)}`,
      );
    }
    if (!isFiniteNumber(clip.startMs) || clip.startMs < 0) {
      throw new ValidationError(
        'INVALID_CLIP_START',
        `클립 ${clip.id}의 시작 시각은 0 이상의 유한한 숫자여야 합니다.`,
      );
    }
    if (!isFiniteNumber(clip.durationMs) || clip.durationMs <= 0) {
      throw new ValidationError(
        'INVALID_CLIP_DURATION',
        `클립 ${clip.id}의 길이는 0보다 큰 유한한 숫자여야 합니다.`,
      );
    }
    if (clip.locked !== undefined && typeof clip.locked !== 'boolean') {
      throw new ValidationError(
        'INVALID_CLIP_LOCKED',
        `클립 ${clip.id}의 locked 값은 불리언이어야 합니다.`,
      );
    }
    return {
      id: clip.id,
      trackId: clip.trackId,
      startMs: clip.startMs,
      durationMs: clip.durationMs,
      locked: clip.locked === true,
    };
  });
}

export function validateRequest(request, clips) {
  if (!isPlainObject(request)) {
    throw new ValidationError('INVALID_REQUEST', 'request는 객체여야 합니다.');
  }
  if (typeof request.clipId !== 'string' || request.clipId.trim() === '') {
    throw new ValidationError(
      'INVALID_REQUEST_CLIP_ID',
      'request.clipId는 비어 있지 않은 문자열이어야 합니다.',
    );
  }
  if (!clips.some((clip) => clip.id === request.clipId)) {
    throw new ValidationError(
      'UNKNOWN_REQUEST_CLIP',
      `이동할 클립을 찾을 수 없습니다: ${request.clipId}`,
    );
  }
  if (!isFiniteNumber(request.proposedStartMs)) {
    throw new ValidationError(
      'INVALID_PROPOSED_START',
      'request.proposedStartMs는 유한한 숫자여야 합니다.',
    );
  }
  if (!isFiniteNumber(request.snapThresholdMs) || request.snapThresholdMs < 0) {
    throw new ValidationError(
      'INVALID_SNAP_THRESHOLD',
      'request.snapThresholdMs는 0 이상의 유한한 숫자여야 합니다.',
    );
  }
  let playheadMs = null;
  if (request.playheadMs !== undefined && request.playheadMs !== null) {
    if (!isFiniteNumber(request.playheadMs) || request.playheadMs < 0) {
      throw new ValidationError(
        'INVALID_PLAYHEAD',
        'request.playheadMs는 0 이상의 유한한 숫자여야 합니다.',
      );
    }
    playheadMs = request.playheadMs;
  }
  const rawMarkers = request.markers === undefined ? [] : request.markers;
  if (!Array.isArray(rawMarkers)) {
    throw new ValidationError('INVALID_MARKERS', 'request.markers는 배열이어야 합니다.');
  }
  const markers = rawMarkers.map((marker, index) => {
    if (!isFiniteNumber(marker) || marker < 0) {
      throw new ValidationError(
        'INVALID_MARKER',
        `request.markers[${index}]는 0 이상의 유한한 숫자여야 합니다.`,
      );
    }
    return marker;
  });
  const policy = request.policy === undefined ? 'reject' : validatePolicy(request.policy);
  return {
    clipId: request.clipId,
    proposedStartMs: request.proposedStartMs,
    snapThresholdMs: request.snapThresholdMs,
    playheadMs,
    markers,
    policy,
  };
}

export function validateInput(input) {
  if (!isPlainObject(input)) {
    throw new ValidationError('INVALID_INPUT', '입력은 객체여야 합니다.');
  }
  const tracks = validateTracks(input.tracks);
  const trackIds = new Set(tracks.map((track) => track.id));
  const clips = validateClips(input.clips, trackIds);
  const request = validateRequest(input.request, clips);
  return { tracks, clips, request };
}
