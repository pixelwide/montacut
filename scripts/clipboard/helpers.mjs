// 테스트용 합성 데이터 헬퍼.

export function makeClip(id, trackId, start, end, extra = {}) {
  return {
    id,
    trackId,
    start,
    end,
    sourceIn: start,
    sourceOut: end,
    groupId: null,
    locked: false,
    ...extra,
  };
}

export function makeTrack(id, locked = false) {
  return { id, name: id, locked };
}

export function makeInput({
  tracks = [makeTrack('video-1')],
  clips = [],
  clipboardClips = [],
  anchorFrame = 0,
  copiedAt = 1000,
  expiresAt = 5000,
  ttlMs,
  request = {},
  clipboardOverride,
} = {}) {
  const clipboard = clipboardOverride ?? {
    clips: clipboardClips,
    anchorFrame,
    copiedAt,
  };
  if (!clipboardOverride) {
    if (expiresAt !== undefined) clipboard.expiresAt = expiresAt;
    if (ttlMs !== undefined) clipboard.ttlMs = ttlMs;
  }
  return {
    timeline: { tracks, clips },
    clipboard,
    request: {
      targetFrame: 20,
      trackOffset: 0,
      mode: 'duplicate',
      idRule: { strategy: 'suffix', suffix: '-p' },
      now: 2000,
      ...request,
    },
  };
}
