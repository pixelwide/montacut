// Pure source-monitor In/Out -> timeline insertion state model.
// No DOM, no Node APIs. Frames are integer indices at the project fps.
// All state transitions return a new state and never mutate the input state.

export const SOURCE_INSERT_STATE_VERSION = 1;

export const SOURCE_INSERT_MODES = Object.freeze({
  RIPPLE: 'ripple',
  OVERWRITE: 'overwrite',
});

export const SOURCE_INSERT_REASONS = Object.freeze({
  NO_SOURCE_ASSET: 'no-source-asset',
  INVALID_SOURCE_RANGE: 'invalid-source-range',
  TRACK_NOT_FOUND: 'track-not-found',
  TRACK_LOCKED: 'track-locked',
  COLLISION: 'collision',
  INVALID_PLAYHEAD: 'invalid-playhead',
  INVALID_MODE: 'invalid-mode',
  UNKNOWN_COMMAND: 'unknown-command',
});

// Platform boundary: keyboard names/labels live here so the core stays portable.
// Development baseline is macOS (darwin); win32/linux are listed for later adapters.
// No build/test is performed for win32/linux yet.
export const SOURCE_INSERT_PLATFORM_BINDINGS = Object.freeze({
  darwin: Object.freeze({
    platform: 'darwin',
    setIn: 'i',
    setOut: 'o',
    clearRange: 'x',
    insertRipple: 'F9',
    insertOverwrite: 'F10',
    labels: Object.freeze({
      setIn: 'I',
      setOut: 'O',
      clearRange: 'X',
      insertRipple: 'F9',
      insertOverwrite: 'F10',
    }),
    note: 'macOS 기준 바인딩',
  }),
  win32: Object.freeze({
    platform: 'win32',
    setIn: 'i',
    setOut: 'o',
    clearRange: 'x',
    insertRipple: 'F9',
    insertOverwrite: 'F10',
    labels: Object.freeze({
      setIn: 'I',
      setOut: 'O',
      clearRange: 'X',
      insertRipple: 'F9',
      insertOverwrite: 'F10',
    }),
    note: 'Windows 어댑터용 목록(빌드/테스트 보류)',
  }),
  linux: Object.freeze({
    platform: 'linux',
    setIn: 'i',
    setOut: 'o',
    clearRange: 'x',
    insertRipple: 'F9',
    insertOverwrite: 'F10',
    labels: Object.freeze({
      setIn: 'I',
      setOut: 'O',
      clearRange: 'X',
      insertRipple: 'F9',
      insertOverwrite: 'F10',
    }),
    note: 'Linux 어댑터용 목록(빌드/테스트 보류)',
  }),
});

const isNum = (value) => typeof value === 'number' && Number.isFinite(value);
const fail = (message) => {
  throw new RangeError(message);
};

function toFrame(value, label) {
  if (!isNum(value)) fail(`${label}: finite number required`);
  return Math.round(value);
}

function assertNonNegativeFrame(value, label) {
  const frame = toFrame(value, label);
  if (frame < 0) fail(`${label}: must be >= 0`);
  return frame;
}

function assertMode(mode) {
  if (mode !== SOURCE_INSERT_MODES.RIPPLE && mode !== SOURCE_INSERT_MODES.OVERWRITE) {
    fail(`unknown insert mode: ${mode}`);
  }
  return mode;
}

function normalizeAssets(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const asset of raw) {
    if (!asset || typeof asset !== 'object') continue;
    if (typeof asset.id !== 'string' || asset.id.length === 0) continue;
    if (seen.has(asset.id)) continue;
    if (!isNum(asset.durationFrames)) continue;
    const durationFrames = Math.floor(asset.durationFrames);
    if (durationFrames <= 0) continue;
    seen.add(asset.id);
    out.push({ ...asset, id: asset.id, durationFrames });
  }
  return out;
}

function normalizeTracks(raw) {
  if (!Array.isArray(raw)) return [];
  const seenTracks = new Set();
  const seenClips = new Set();
  const out = [];
  for (const track of raw) {
    if (!track || typeof track !== 'object') continue;
    if (typeof track.id !== 'string' || track.id.length === 0) continue;
    if (seenTracks.has(track.id)) continue;
    seenTracks.add(track.id);
    const clips = [];
    if (Array.isArray(track.clips)) {
      for (const clip of track.clips) {
        if (!clip || typeof clip !== 'object') continue;
        if (typeof clip.id !== 'string' || clip.id.length === 0) continue;
        if (seenClips.has(clip.id)) continue;
        if (!isNum(clip.start) || !isNum(clip.duration)) continue;
        const start = Math.round(clip.start);
        const duration = Math.round(clip.duration);
        if (start < 0 || duration <= 0) continue;
        seenClips.add(clip.id);
        clips.push({
          ...clip,
          id: clip.id,
          trackId: track.id,
          start,
          duration,
          sourceIn: isNum(clip.sourceIn) ? Math.max(0, Math.round(clip.sourceIn)) : 0,
          locked: clip.locked === true,
        });
      }
    }
    clips.sort((a, b) => a.start - b.start || String(a.id).localeCompare(String(b.id)));
    out.push({
      ...track,
      id: track.id,
      locked: track.locked === true,
      clips,
    });
  }
  return out;
}

function normalizeSelectedClipIds(raw, tracks) {
  if (!Array.isArray(raw)) return [];
  const valid = new Set();
  for (const track of tracks) {
    for (const clip of track.clips) valid.add(clip.id);
  }
  const seen = new Set();
  const out = [];
  for (const id of raw) {
    if (typeof id !== 'string' || !valid.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function findAsset(state, assetId = state.sourceAssetId) {
  if (typeof assetId !== 'string') return null;
  return state.assets.find((asset) => asset.id === assetId) ?? null;
}

function findTrack(state, trackId) {
  return state.tracks.find((track) => track.id === trackId) ?? null;
}

function normalizeOptionalPoint(value, duration, label) {
  if (value === null || value === undefined) return null;
  const frame = toFrame(value, label);
  if (frame < 0 || frame > duration) fail(`${label}: out of range 0..${duration}`);
  return frame;
}

function normalizeLastInsert(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return { ...raw };
}

export function createSourceInsertState(input = {}) {
  const fps = isNum(input.fps) && input.fps > 0 ? input.fps : 30;
  const assets = normalizeAssets(
    input.assets ?? (input.sourceAsset ? [input.sourceAsset] : []),
  );
  const tracks = normalizeTracks(input.tracks);
  let sourceAssetId =
    typeof input.sourceAssetId === 'string' && assets.some((asset) => asset.id === input.sourceAssetId)
      ? input.sourceAssetId
      : null;
  if (sourceAssetId === null && input.sourceAssetId === undefined && assets.length > 0) {
    sourceAssetId = assets[0].id;
  }
  const asset = sourceAssetId ? assets.find((item) => item.id === sourceAssetId) : null;
  const duration = asset ? asset.durationFrames : 0;

  let sourceInFrame = normalizeOptionalPoint(input.sourceInFrame ?? null, duration, 'sourceInFrame');
  let sourceOutFrame = normalizeOptionalPoint(input.sourceOutFrame ?? null, duration, 'sourceOutFrame');
  if (sourceInFrame !== null && sourceOutFrame !== null && sourceOutFrame <= sourceInFrame) {
    fail('sourceInFrame must be < sourceOutFrame');
  }
  if (!asset && (sourceInFrame !== null || sourceOutFrame !== null)) {
    fail('source points require a selected source asset');
  }

  let sourcePlayheadFrame = 0;
  if (input.sourcePlayheadFrame !== undefined && input.sourcePlayheadFrame !== null) {
    sourcePlayheadFrame = assertNonNegativeFrame(input.sourcePlayheadFrame, 'sourcePlayheadFrame');
    if (asset) sourcePlayheadFrame = Math.min(sourcePlayheadFrame, duration);
  }

  const insertMode =
    input.insertMode === undefined ? SOURCE_INSERT_MODES.RIPPLE : assertMode(input.insertMode);
  const playhead =
    input.playhead === undefined ? 0 : assertNonNegativeFrame(input.playhead, 'playhead');
  const selectedTrackId =
    typeof input.selectedTrackId === 'string' && tracks.some((track) => track.id === input.selectedTrackId)
      ? input.selectedTrackId
      : null;
  const selectedClipIds = normalizeSelectedClipIds(
    input.selectedClipIds ?? input.selectedIds,
    tracks,
  );

  return {
    version: SOURCE_INSERT_STATE_VERSION,
    fps,
    assets,
    sourceAssetId,
    sourceInFrame,
    sourceOutFrame,
    sourcePlayheadFrame,
    insertMode,
    playhead,
    tracks,
    selectedTrackId,
    selectedClipIds,
    lastInsert: normalizeLastInsert(input.lastInsert),
  };
}

export function selectSourceAsset(state, assetId) {
  if (typeof assetId !== 'string' || !state.assets.some((asset) => asset.id === assetId)) {
    fail(`unknown source asset: ${assetId}`);
  }
  return {
    ...state,
    sourceAssetId: assetId,
    sourceInFrame: null,
    sourceOutFrame: null,
    sourcePlayheadFrame: 0,
  };
}

export function seekSource(state, frame) {
  const asset = findAsset(state);
  if (!asset) fail('no source asset selected');
  const target = toFrame(frame, 'sourceFrame');
  const clamped = Math.min(Math.max(target, 0), asset.durationFrames);
  return { ...state, sourcePlayheadFrame: clamped };
}

export function setSourceInPoint(state, frame) {
  const asset = findAsset(state);
  if (!asset) fail('no source asset selected');
  const value = assertNonNegativeFrame(frame, 'sourceInFrame');
  if (value > asset.durationFrames) fail(`sourceInFrame: out of range 0..${asset.durationFrames}`);
  if (state.sourceOutFrame !== null && value >= state.sourceOutFrame) {
    fail('sourceInFrame must be < sourceOutFrame');
  }
  return { ...state, sourceInFrame: value };
}

export function setSourceOutPoint(state, frame) {
  const asset = findAsset(state);
  if (!asset) fail('no source asset selected');
  const value = assertNonNegativeFrame(frame, 'sourceOutFrame');
  if (value > asset.durationFrames) fail(`sourceOutFrame: out of range 0..${asset.durationFrames}`);
  if (state.sourceInFrame !== null && value <= state.sourceInFrame) {
    fail('sourceOutFrame must be > sourceInFrame');
  }
  return { ...state, sourceOutFrame: value };
}

export function clearSourceRange(state) {
  return { ...state, sourceInFrame: null, sourceOutFrame: null };
}

export function setInsertMode(state, mode) {
  return { ...state, insertMode: assertMode(mode) };
}

export function setPlayhead(state, frame) {
  return { ...state, playhead: assertNonNegativeFrame(frame, 'playhead') };
}

export function selectTrack(state, trackId) {
  if (trackId === null) return { ...state, selectedTrackId: null };
  if (typeof trackId !== 'string' || !state.tracks.some((track) => track.id === trackId)) {
    fail(`unknown track: ${trackId}`);
  }
  return { ...state, selectedTrackId: trackId };
}

export function selectClips(state, clipIds) {
  if (!Array.isArray(clipIds)) fail('clipIds: array required');
  const next = normalizeSelectedClipIds(clipIds, state.tracks);
  const unchanged =
    next.length === state.selectedClipIds.length &&
    next.every((id, index) => id === state.selectedClipIds[index]);
  if (unchanged) return state;
  return { ...state, selectedClipIds: next };
}

export function getSourceRange(state) {
  const asset = findAsset(state);
  if (!asset) fail('no source asset selected');
  const duration = asset.durationFrames;
  const inFrame = state.sourceInFrame;
  const outFrame = state.sourceOutFrame;
  if (inFrame !== null && (!isNum(inFrame) || inFrame < 0 || inFrame > duration)) {
    fail('sourceInFrame: out of range');
  }
  if (outFrame !== null && (!isNum(outFrame) || outFrame < 0 || outFrame > duration)) {
    fail('sourceOutFrame: out of range');
  }
  if (inFrame !== null && outFrame !== null && outFrame <= inFrame) {
    fail('sourceInFrame must be < sourceOutFrame');
  }
  const explicit = inFrame !== null && outFrame !== null;
  const start = explicit ? inFrame : 0;
  const end = explicit ? outFrame : duration;
  return {
    assetId: asset.id,
    start,
    end,
    duration: end - start,
    explicit,
    source: explicit ? 'inout' : 'full',
    assetDurationFrames: duration,
    inFrame,
    outFrame,
  };
}

function failure(reason, message, extra = {}) {
  return {
    ok: false,
    canInsert: false,
    reason,
    message,
    conflictIds: [],
    ...extra,
  };
}

function makeIdFactory(tracks) {
  const used = new Set();
  for (const track of tracks) {
    for (const clip of track.clips) used.add(clip.id);
  }
  return (base) => {
    const root = typeof base === 'string' && base.length > 0 ? base : 'clip';
    let id = root;
    let suffix = 2;
    while (used.has(id)) id = `${root}-${suffix++}`;
    used.add(id);
    return id;
  };
}

function uniquePush(list, value) {
  if (!list.includes(value)) list.push(value);
}

function computeTimelineEnd(tracks) {
  let end = 0;
  for (const track of tracks) {
    for (const clip of track.clips) {
      const clipEnd = clip.start + clip.duration;
      if (clipEnd > end) end = clipEnd;
    }
  }
  return end;
}

function planInsert(state, options = {}) {
  const mode = options.mode === undefined ? state.insertMode : options.mode;
  if (mode !== SOURCE_INSERT_MODES.RIPPLE && mode !== SOURCE_INSERT_MODES.OVERWRITE) {
    return {
      result: failure(
        SOURCE_INSERT_REASONS.INVALID_MODE,
        '삽입 방식은 ripple 또는 overwrite 여야 합니다',
        { mode, trackId: options.trackId ?? state.selectedTrackId ?? null },
      ),
    };
  }

  const asset = findAsset(state);
  if (!asset) {
    return {
      result: failure(
        SOURCE_INSERT_REASONS.NO_SOURCE_ASSET,
        '소스 클립을 먼저 선택하세요',
        { mode, trackId: options.trackId ?? state.selectedTrackId ?? null },
      ),
    };
  }

  let range;
  try {
    range = getSourceRange(state);
  } catch (error) {
    return {
      result: failure(
        SOURCE_INSERT_REASONS.INVALID_SOURCE_RANGE,
        error instanceof Error ? error.message : '소스 인점/아웃점이 올바르지 않습니다',
        { mode, trackId: options.trackId ?? state.selectedTrackId ?? null, assetId: asset.id },
      ),
    };
  }

  if (!isNum(state.playhead) || state.playhead < 0) {
    return {
      result: failure(
        SOURCE_INSERT_REASONS.INVALID_PLAYHEAD,
        '재생헤드 위치가 올바르지 않습니다',
        { mode, trackId: options.trackId ?? state.selectedTrackId ?? null, assetId: asset.id },
      ),
    };
  }

  const requestedTrackId =
    options.trackId ?? state.selectedTrackId ?? state.tracks[0]?.id ?? null;
  const track = findTrack(state, requestedTrackId);
  if (!track) {
    return {
      result: failure(
        SOURCE_INSERT_REASONS.TRACK_NOT_FOUND,
        '대상 트랙을 찾을 수 없습니다',
        { mode, trackId: requestedTrackId, assetId: asset.id },
      ),
    };
  }

  const start = Math.round(state.playhead);
  const duration = range.duration;
  const end = start + duration;
  const baseResult = {
    mode,
    trackId: track.id,
    assetId: asset.id,
    start,
    end,
    duration,
    sourceRange: {
      start: range.start,
      end: range.end,
      explicit: range.explicit,
      source: range.source,
    },
  };

  if (track.locked) {
    return {
      result: failure(
        SOURCE_INSERT_REASONS.TRACK_LOCKED,
        '대상 트랙이 잠겨 있어 삽입할 수 없습니다',
        baseResult,
      ),
    };
  }

  const takeId = makeIdFactory(state.tracks);
  const requestedClipId = options.clipId ?? options.newClipId;
  const newClipId = takeId(
    typeof requestedClipId === 'string' && requestedClipId.length > 0
      ? requestedClipId
      : `clip-${asset.id}`,
  );

  const nextClips = [];
  const changes = [];
  const shiftedClipIds = [];
  const removedClipIds = [];
  const trimmedClipIds = [];
  const splitClipIds = [];
  const affectedClipIds = [];
  const conflictIds = [];

  for (const clip of track.clips) {
    const clipStart = clip.start;
    const clipEnd = clip.start + clip.duration;
    const locked = clip.locked === true;

    if (mode === SOURCE_INSERT_MODES.RIPPLE) {
      if (clipEnd <= start) {
        nextClips.push({ ...clip });
        continue;
      }
      uniquePush(affectedClipIds, clip.id);
      if (locked) uniquePush(conflictIds, clip.id);
      if (clipStart < start) {
        const leftDuration = start - clipStart;
        const left = { ...clip, duration: leftDuration };
        const right = {
          ...clip,
          id: takeId(`${clip.id}-split`),
          start: end,
          duration: clipEnd - start,
          sourceIn: (clip.sourceIn || 0) + leftDuration,
        };
        nextClips.push(left, right);
        uniquePush(splitClipIds, clip.id);
        changes.push({
          kind: 'split',
          trackId: track.id,
          clipId: clip.id,
          before: { ...clip },
          after: [{ ...left }, { ...right }],
          createdIds: [right.id],
        });
      } else {
        const moved = { ...clip, start: clipStart + duration };
        nextClips.push(moved);
        uniquePush(shiftedClipIds, clip.id);
        changes.push({
          kind: 'shift',
          trackId: track.id,
          clipId: clip.id,
          before: { ...clip },
          after: { ...moved },
          createdIds: [],
        });
      }
      continue;
    }

    // overwrite
    if (clipEnd <= start || clipStart >= end) {
      nextClips.push({ ...clip });
      continue;
    }
    uniquePush(affectedClipIds, clip.id);
    if (locked) uniquePush(conflictIds, clip.id);
    const startsBefore = clipStart < start;
    const endsAfter = clipEnd > end;
    if (!startsBefore && !endsAfter) {
      uniquePush(removedClipIds, clip.id);
      changes.push({
        kind: 'remove',
        trackId: track.id,
        clipId: clip.id,
        before: { ...clip },
        after: null,
        createdIds: [],
      });
    } else if (startsBefore && !endsAfter) {
      const trimmed = { ...clip, duration: start - clipStart };
      nextClips.push(trimmed);
      uniquePush(trimmedClipIds, clip.id);
      changes.push({
        kind: 'trim',
        trackId: track.id,
        clipId: clip.id,
        before: { ...clip },
        after: { ...trimmed },
        createdIds: [],
      });
    } else if (!startsBefore && endsAfter) {
      const trimmed = {
        ...clip,
        start: end,
        duration: clipEnd - end,
        sourceIn: (clip.sourceIn || 0) + (end - clipStart),
      };
      nextClips.push(trimmed);
      uniquePush(trimmedClipIds, clip.id);
      changes.push({
        kind: 'trim',
        trackId: track.id,
        clipId: clip.id,
        before: { ...clip },
        after: { ...trimmed },
        createdIds: [],
      });
    } else {
      const leftDuration = start - clipStart;
      const left = { ...clip, duration: leftDuration };
      const right = {
        ...clip,
        id: takeId(`${clip.id}-split`),
        start: end,
        duration: clipEnd - end,
        sourceIn: (clip.sourceIn || 0) + (end - clipStart),
      };
      nextClips.push(left, right);
      uniquePush(splitClipIds, clip.id);
      changes.push({
        kind: 'split',
        trackId: track.id,
        clipId: clip.id,
        before: { ...clip },
        after: [{ ...left }, { ...right }],
        createdIds: [right.id],
      });
    }
  }

  const extraClip =
    options.clip && typeof options.clip === 'object' && !Array.isArray(options.clip)
      ? options.clip
      : {};
  const newClip = {
    ...extraClip,
    id: newClipId,
    trackId: track.id,
    assetId: asset.id,
    start,
    duration,
    sourceIn: range.start,
    sourceOut: range.end,
    locked: extraClip.locked === true,
  };
  nextClips.push(newClip);
  nextClips.sort((a, b) => a.start - b.start || String(a.id).localeCompare(String(b.id)));
  changes.push({
    kind: 'insert',
    trackId: track.id,
    clipId: newClipId,
    before: null,
    after: { ...newClip },
    createdIds: [newClipId],
  });

  if (conflictIds.length > 0) {
    return {
      result: failure(
        SOURCE_INSERT_REASONS.COLLISION,
        '잠긴 클립과 겹쳐 삽입할 수 없습니다',
        {
          ...baseResult,
          conflictIds,
          affectedClipIds,
          newClipId,
          newClip,
        },
      ),
    };
  }

  const nextTracks = state.tracks.map((item) =>
    item.id === track.id ? { ...item, clips: nextClips } : { ...item, clips: item.clips.map((c) => ({ ...c })) },
  );
  const result = {
    ok: true,
    canInsert: true,
    reason: null,
    message: null,
    ...baseResult,
    newClipId,
    newClip,
    shiftedClipIds,
    removedClipIds,
    trimmedClipIds,
    splitClipIds,
    affectedClipIds,
    conflictIds: [],
    changes,
    timelineEnd: computeTimelineEnd(nextTracks),
    nextPlayhead: end,
    selectedClipIds: [newClipId],
  };
  return { result, nextTracks, nextClips };
}

export function previewSourceInsert(state, options = {}) {
  const plan = planInsert(state, options);
  if (!plan.result.ok) return plan.result;
  return {
    ...plan.result,
    previewClips: plan.nextClips.map((clip) => ({ ...clip })),
  };
}

export function insertSourceRange(state, options = {}) {
  const plan = planInsert(state, options);
  if (!plan.result.ok) {
    return { ok: false, state, result: plan.result };
  }
  const nextState = {
    ...state,
    tracks: plan.nextTracks,
    playhead: plan.result.nextPlayhead,
    selectedTrackId: plan.result.trackId,
    selectedClipIds: [plan.result.newClipId],
    lastInsert: {
      clipId: plan.result.newClipId,
      trackId: plan.result.trackId,
      assetId: plan.result.assetId,
      mode: plan.result.mode,
      start: plan.result.start,
      end: plan.result.end,
      duration: plan.result.duration,
      sourceRange: { ...plan.result.sourceRange },
    },
  };
  return { ok: true, state: nextState, result: plan.result };
}

export function detectSourceInsertPlatform() {
  const globalProcess = globalThis.process;
  const raw =
    globalProcess && typeof globalProcess.platform === 'string'
      ? globalProcess.platform
      : 'darwin';
  return Object.prototype.hasOwnProperty.call(SOURCE_INSERT_PLATFORM_BINDINGS, raw)
    ? raw
    : 'linux';
}

export function getSourceInsertKeyBindings(platform = detectSourceInsertPlatform()) {
  const key = Object.prototype.hasOwnProperty.call(SOURCE_INSERT_PLATFORM_BINDINGS, platform)
    ? platform
    : 'linux';
  return SOURCE_INSERT_PLATFORM_BINDINGS[key];
}

export function matchSourceInsertKey(keyOrEvent, platform = detectSourceInsertPlatform()) {
  const key =
    typeof keyOrEvent === 'string'
      ? keyOrEvent
      : keyOrEvent && typeof keyOrEvent.key === 'string'
        ? keyOrEvent.key
        : null;
  if (key === null) return null;
  const bindings = getSourceInsertKeyBindings(platform);
  const normalized = key.length === 1 ? key.toLowerCase() : key;
  if (normalized === bindings.setIn) return 'setIn';
  if (normalized === bindings.setOut) return 'setOut';
  if (normalized === bindings.clearRange) return 'clearRange';
  if (normalized === bindings.insertRipple) return 'insertRipple';
  if (normalized === bindings.insertOverwrite) return 'insertOverwrite';
  return null;
}

export const SOURCE_INSERT_RECIPE = Object.freeze({
  module: 'monta-source-monitor-inout-insert',
  commands: Object.freeze({
    selectSource: { args: { assetId: 'string' } },
    seekSource: { args: { frame: 'integer frames' } },
    setInPoint: { args: { frame: 'integer frames' } },
    setOutPoint: { args: { frame: 'integer frames' } },
    clearSourceRange: { args: {} },
    setInsertMode: { args: { mode: 'ripple | overwrite' } },
    setPlayhead: { args: { frame: 'integer frames' } },
    selectTrack: { args: { trackId: 'string' } },
    selectClips: { args: { clipIds: 'string[]' } },
    previewInsert: {
      args: { trackId: 'string?', mode: 'ripple | overwrite?', clipId: 'string?' },
    },
    insert: {
      args: {
        trackId: 'string?',
        mode: 'ripple | overwrite?',
        clipId: 'string?',
        clip: 'object?',
      },
    },
    getSourceRange: { args: {} },
  }),
});

export function executeSourceInsertCommand(state, command) {
  if (!command || typeof command !== 'object') fail('command: object required');
  const params =
    command.params && typeof command.params === 'object'
      ? { ...command, ...command.params }
      : command;
  const type = params.type ?? params.op;
  const done = (nextState, result) => ({ ok: true, state: nextState, result });

  switch (type) {
    case 'selectSource':
      return done(selectSourceAsset(state, params.assetId), { assetId: params.assetId });
    case 'seekSource': {
      const next = seekSource(state, params.frame);
      return done(next, { frame: next.sourcePlayheadFrame });
    }
    case 'setInPoint':
    case 'setSourceInPoint': {
      const next = setSourceInPoint(state, params.frame);
      return done(next, { frame: next.sourceInFrame });
    }
    case 'setOutPoint':
    case 'setSourceOutPoint': {
      const next = setSourceOutPoint(state, params.frame);
      return done(next, { frame: next.sourceOutFrame });
    }
    case 'clearSourceRange':
      return done(clearSourceRange(state), { cleared: true });
    case 'setInsertMode': {
      const next = setInsertMode(state, params.mode);
      return done(next, { mode: next.insertMode });
    }
    case 'setPlayhead': {
      const next = setPlayhead(state, params.frame);
      return done(next, { frame: next.playhead });
    }
    case 'selectTrack': {
      const next = selectTrack(state, params.trackId ?? null);
      return done(next, { trackId: next.selectedTrackId });
    }
    case 'selectClips': {
      const next = selectClips(state, params.clipIds ?? []);
      return done(next, { clipIds: [...next.selectedClipIds] });
    }
    case 'getSourceRange':
      return done(state, getSourceRange(state));
    case 'previewInsert': {
      const result = previewSourceInsert(state, {
        trackId: params.trackId,
        mode: params.mode,
        clipId: params.clipId ?? params.newClipId,
        clip: params.clip,
      });
      return { ok: result.ok, state, result };
    }
    case 'insert':
    case 'insertSourceRange': {
      const out = insertSourceRange(state, {
        trackId: params.trackId,
        mode: params.mode,
        clipId: params.clipId ?? params.newClipId,
        clip: params.clip,
      });
      return { ok: out.ok, state: out.state, result: out.result };
    }
    default:
      return {
        ok: false,
        state,
        result: {
          ok: false,
          reason: SOURCE_INSERT_REASONS.UNKNOWN_COMMAND,
          message: `unknown command: ${type}`,
        },
      };
  }
}

export function runSourceInsertRecipe(state, steps) {
  if (!Array.isArray(steps)) fail('steps: array required');
  let next = state;
  const results = [];
  let ok = true;
  for (const step of steps) {
    const out = executeSourceInsertCommand(next, step);
    results.push(out.result);
    next = out.state;
    if (!out.ok) {
      ok = false;
      break;
    }
  }
  return { ok, state: next, results };
}

export function serializeSourceInsertState(state) {
  return JSON.stringify({
    version: SOURCE_INSERT_STATE_VERSION,
    fps: state.fps,
    assets: state.assets,
    sourceAssetId: state.sourceAssetId,
    sourceInFrame: state.sourceInFrame,
    sourceOutFrame: state.sourceOutFrame,
    sourcePlayheadFrame: state.sourcePlayheadFrame,
    insertMode: state.insertMode,
    playhead: state.playhead,
    tracks: state.tracks.map((track) => ({
      ...track,
      locked: track.locked === true,
      clips: track.clips.map((clip) => ({ ...clip })),
    })),
    selectedTrackId: state.selectedTrackId,
    selectedClipIds: state.selectedClipIds,
    lastInsert: state.lastInsert,
  });
}

export function deserializeSourceInsertState(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (data.version !== SOURCE_INSERT_STATE_VERSION) return null;
  try {
    return createSourceInsertState({
      ...data,
      assets: data.assets,
      tracks: data.tracks,
      sourceAssetId: data.sourceAssetId,
      sourceInFrame: data.sourceInFrame,
      sourceOutFrame: data.sourceOutFrame,
      sourcePlayheadFrame: data.sourcePlayheadFrame,
      insertMode: data.insertMode,
      playhead: data.playhead,
      selectedTrackId: data.selectedTrackId,
      selectedClipIds: data.selectedClipIds,
      lastInsert: data.lastInsert,
    });
  } catch {
    return null;
  }
}
