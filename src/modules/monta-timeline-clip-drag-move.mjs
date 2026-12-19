// monta-timeline-clip-drag-move.mjs
// Pure state transitions for dragging timeline clips in time and across tracks.
// No DOM/framework dependency. All transitions return a new state; when nothing
// changes the original state reference is returned.
//
// Time unit: frame (finite number). Track order: state.tracks array order (top -> bottom).
// Clip contract: { id, trackId, start, duration, ...extra }
// Track contract: { id, locked?: boolean, ...extra }

export const DRAG_STATE_VERSION = 1;

export const DEFAULT_SNAP_SETTINGS = Object.freeze({
  enabled: true,
  threshold: 8,
});

export const DRAG_BLOCK_REASONS = Object.freeze({
  COLLISION: 'collision',
  LOCKED_TRACK: 'locked-track',
  TRACK_OUT_OF_RANGE: 'track-out-of-range',
  NEGATIVE_START: 'negative-start',
});

export const DRAG_SNAP_KINDS = Object.freeze({
  PLAYHEAD: 'playhead',
  CLIP_START: 'clip-start',
  CLIP_END: 'clip-end',
});

export const DRAG_SNAP_GUIDE_REASONS = Object.freeze({
  DISABLED: 'disabled',
  BYPASS: 'bypass',
  BLOCKED: 'blocked',
  NO_CANDIDATE: 'no-candidate',
});

// Platform boundary: keyboard names/labels live here so the core stays portable.
// Development baseline is macOS (darwin); other platforms are listed for later adapters.
export const PLATFORM_KEY_BINDINGS = Object.freeze({
  darwin: Object.freeze({
    platform: 'darwin',
    cancelKey: 'Escape',
    snapBypassKey: 'Alt',
    labels: Object.freeze({ cancel: 'Esc', snapBypass: 'Option' }),
  }),
  win32: Object.freeze({
    platform: 'win32',
    cancelKey: 'Escape',
    snapBypassKey: 'Alt',
    labels: Object.freeze({ cancel: 'Esc', snapBypass: 'Alt' }),
  }),
  linux: Object.freeze({
    platform: 'linux',
    cancelKey: 'Escape',
    snapBypassKey: 'Alt',
    labels: Object.freeze({ cancel: 'Esc', snapBypass: 'Alt' }),
  }),
});

const SNAP_KIND_PRIORITY = Object.freeze({
  [DRAG_SNAP_KINDS.PLAYHEAD]: 0,
  [DRAG_SNAP_KINDS.CLIP_START]: 1,
  [DRAG_SNAP_KINDS.CLIP_END]: 2,
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function detectDragPlatform() {
  const globalProcess = globalThis.process;
  const raw = globalProcess && typeof globalProcess.platform === 'string'
    ? globalProcess.platform
    : 'darwin';
  return Object.prototype.hasOwnProperty.call(PLATFORM_KEY_BINDINGS, raw) ? raw : 'linux';
}

export function getClipDragKeyBindings(platform = detectDragPlatform()) {
  const key = Object.prototype.hasOwnProperty.call(PLATFORM_KEY_BINDINGS, platform)
    ? platform
    : 'linux';
  return PLATFORM_KEY_BINDINGS[key];
}

function normalizeSnapSettings(snap) {
  const enabled = snap && snap.enabled === false ? false : DEFAULT_SNAP_SETTINGS.enabled;
  const threshold = snap && isFiniteNumber(snap.threshold) && snap.threshold >= 0
    ? snap.threshold
    : DEFAULT_SNAP_SETTINGS.threshold;
  return { enabled, threshold };
}

function normalizeTracks(tracks) {
  if (!Array.isArray(tracks)) return [];
  const seen = new Set();
  const result = [];
  for (const track of tracks) {
    if (!track || typeof track !== 'object') continue;
    if (typeof track.id !== 'string' || track.id.length === 0) continue;
    if (seen.has(track.id)) continue;
    seen.add(track.id);
    result.push({ ...track, id: track.id, locked: track.locked === true });
  }
  return result;
}

function normalizeClips(clips, tracks) {
  if (!Array.isArray(clips)) return [];
  const trackIds = new Set(tracks.map((track) => track.id));
  const seen = new Set();
  const result = [];
  for (const clip of clips) {
    if (!clip || typeof clip !== 'object') continue;
    if (typeof clip.id !== 'string' || clip.id.length === 0) continue;
    if (seen.has(clip.id)) continue;
    if (typeof clip.trackId !== 'string' || !trackIds.has(clip.trackId)) continue;
    if (!isFiniteNumber(clip.start) || clip.start < 0) continue;
    if (!isFiniteNumber(clip.duration) || clip.duration <= 0) continue;
    seen.add(clip.id);
    result.push({ ...clip });
  }
  return result;
}

function normalizeSelection(selection, clips) {
  if (!Array.isArray(selection)) return [];
  const clipIds = new Set(clips.map((clip) => clip.id));
  const seen = new Set();
  const result = [];
  for (const id of selection) {
    if (typeof id !== 'string' || !clipIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function createClipDragState(input = {}) {
  const tracks = normalizeTracks(input.tracks);
  const clips = normalizeClips(input.clips, tracks);
  const playhead = isFiniteNumber(input.playhead) && input.playhead >= 0 ? input.playhead : 0;
  const selection = normalizeSelection(input.selectedIds ?? input.selection, clips);
  const snap = normalizeSnapSettings(input.snap);
  return {
    version: DRAG_STATE_VERSION,
    clips,
    tracks,
    playhead,
    selection,
    snap,
    drag: null,
    lastDrop: null,
  };
}

function getTrackIndex(state, trackId) {
  return state.tracks.findIndex((track) => track.id === trackId);
}

function getTrack(state, trackId) {
  return state.tracks.find((track) => track.id === trackId) || null;
}

export function selectClips(state, clipIds) {
  if (!state || !Array.isArray(clipIds)) return state;
  const nextSelection = normalizeSelection(clipIds, state.clips);
  if (
    nextSelection.length === state.selection.length &&
    nextSelection.every((id, index) => id === state.selection[index])
  ) {
    return state;
  }
  return { ...state, selection: nextSelection };
}

export function collectClipDragSnapCandidates(state, options = {}) {
  const rawExclude = options.excludeIds;
  const excludeIds = rawExclude instanceof Set
    ? rawExclude
    : new Set(Array.isArray(rawExclude) ? rawExclude : []);
  const trackId = typeof options.trackId === 'string' ? options.trackId : null;
  const candidates = [];
  if (isFiniteNumber(state.playhead)) {
    candidates.push({
      time: state.playhead,
      kind: DRAG_SNAP_KINDS.PLAYHEAD,
      clipId: null,
      trackId: null,
    });
  }
  for (const clip of state.clips) {
    if (excludeIds.has(clip.id)) continue;
    if (trackId !== null && clip.trackId !== trackId) continue;
    candidates.push({
      time: clip.start,
      kind: DRAG_SNAP_KINDS.CLIP_START,
      clipId: clip.id,
      trackId: clip.trackId,
    });
    candidates.push({
      time: clip.start + clip.duration,
      kind: DRAG_SNAP_KINDS.CLIP_END,
      clipId: clip.id,
      trackId: clip.trackId,
    });
  }
  candidates.sort((a, b) => {
    if (a.time !== b.time) return a.time - b.time;
    const pa = SNAP_KIND_PRIORITY[a.kind] ?? 9;
    const pb = SNAP_KIND_PRIORITY[b.kind] ?? 9;
    if (pa !== pb) return pa - pb;
    const ca = a.clipId ?? '';
    const cb = b.clipId ?? '';
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  });
  return candidates;
}

function emptySnap(reason) {
  return {
    applied: false,
    candidate: null,
    delta: 0,
    guide: { visible: false, reason, time: null, kind: null, label: null },
  };
}

function makeSnapResult(candidate, delta) {
  const label = candidate.kind === DRAG_SNAP_KINDS.PLAYHEAD
    ? '재생헤드'
    : candidate.kind === DRAG_SNAP_KINDS.CLIP_START
      ? '클립 시작'
      : '클립 끝';
  return {
    applied: true,
    candidate: { ...candidate },
    delta,
    guide: {
      visible: true,
      reason: null,
      time: candidate.time,
      kind: candidate.kind,
      label,
      clipId: candidate.clipId,
      trackId: candidate.trackId,
    },
  };
}

function buildOriginClips(state, clipIds) {
  const byId = new Map(state.clips.map((clip) => [clip.id, clip]));
  const origin = [];
  for (const id of clipIds) {
    const clip = byId.get(id);
    if (!clip) continue;
    origin.push({
      id: clip.id,
      trackId: clip.trackId,
      trackIndex: getTrackIndex(state, clip.trackId),
      start: clip.start,
      duration: clip.duration,
    });
  }
  return origin;
}

function previewFromOrigin(origin) {
  return origin.map((item) => ({
    id: item.id,
    trackId: item.trackId,
    start: item.start,
    duration: item.duration,
    originStart: item.start,
    originTrackId: item.trackId,
    deltaTime: 0,
    deltaTrack: 0,
  }));
}

function evaluateDrag(state, drag, rawDeltaTime, rawDeltaTrack, options = {}) {
  const deltaTime = rawDeltaTime;
  const deltaTrack = rawDeltaTrack;
  const movingIds = new Set(drag.clipIds);

  // Resolve target track indices and detect range/locked blocks first.
  const targets = [];
  let blockReason = null;
  let conflictIds = [];

  for (const item of drag.origin.clips) {
    const originTrackIndex = getTrackIndex(state, item.trackId);
    const targetTrackIndex = originTrackIndex + deltaTrack;
    if (originTrackIndex < 0 || targetTrackIndex < 0 || targetTrackIndex >= state.tracks.length) {
      blockReason = DRAG_BLOCK_REASONS.TRACK_OUT_OF_RANGE;
      targets.push({
        ...item,
        originTrackIndex,
        targetTrackIndex,
        targetTrackId: null,
      });
      continue;
    }
    const originTrack = state.tracks[originTrackIndex];
    const targetTrack = state.tracks[targetTrackIndex];
    if (originTrack.locked || targetTrack.locked) {
      blockReason = blockReason || DRAG_BLOCK_REASONS.LOCKED_TRACK;
    }
    targets.push({
      ...item,
      originTrackIndex,
      targetTrackIndex,
      targetTrackId: targetTrack.id,
    });
  }

  // Raw desired positions before snapping.
  let desired = targets.map((item) => ({
    id: item.id,
    trackId: item.targetTrackId ?? item.trackId,
    start: item.start + deltaTime,
    duration: item.duration,
    originStart: item.start,
    originTrackId: item.trackId,
    deltaTime,
    deltaTrack,
  }));

  // Snap (playhead + adjacent non-moving clip boundaries on target tracks).
  const snapEnabled = options.bypassSnap === true
    ? false
    : options.snapEnabled === false
      ? false
      : state.snap.enabled;
  const threshold = isFiniteNumber(options.snapThreshold) && options.snapThreshold >= 0
    ? options.snapThreshold
    : state.snap.threshold;

  let snap;
  if (blockReason === DRAG_BLOCK_REASONS.TRACK_OUT_OF_RANGE) {
    snap = emptySnap(DRAG_SNAP_GUIDE_REASONS.BLOCKED);
  } else if (!snapEnabled) {
    snap = emptySnap(
      options.bypassSnap === true
        ? DRAG_SNAP_GUIDE_REASONS.BYPASS
        : DRAG_SNAP_GUIDE_REASONS.DISABLED,
    );
  } else {
    let best = null;
    for (const desiredClip of desired) {
      if (!desiredClip.trackId) continue;
      const candidates = collectClipDragSnapCandidates(state, {
        excludeIds: movingIds,
        trackId: desiredClip.trackId,
      });
      const edges = [
        { time: desiredClip.start, kind: DRAG_SNAP_KINDS.CLIP_START },
        { time: desiredClip.start + desiredClip.duration, kind: DRAG_SNAP_KINDS.CLIP_END },
      ];
      for (const candidate of candidates) {
        for (const edge of edges) {
          const delta = candidate.time - edge.time;
          const distance = Math.abs(delta);
          if (distance > threshold) continue;
          if (best === null || compareSnapChoice(distance, candidate, best) < 0) {
            best = { distance, candidate, delta };
          }
        }
      }
    }
    if (best === null) {
      snap = emptySnap(DRAG_SNAP_GUIDE_REASONS.NO_CANDIDATE);
    } else {
      snap = makeSnapResult(best.candidate, best.delta);
      desired = desired.map((clip) => ({
        ...clip,
        start: clip.start + best.delta,
        deltaTime: clip.deltaTime + best.delta,
      }));
    }
  }

  // Negative start check after snapping.
  if (
    !blockReason &&
    desired.some((clip) => clip.start < 0)
  ) {
    blockReason = DRAG_BLOCK_REASONS.NEGATIVE_START;
  }

  // Same-track collision check against stationary clips (half-open intervals).
  if (!blockReason) {
    for (const moving of desired) {
      if (!moving.trackId) continue;
      const movingEnd = moving.start + moving.duration;
      for (const clip of state.clips) {
        if (movingIds.has(clip.id)) continue;
        if (clip.trackId !== moving.trackId) continue;
        const clipEnd = clip.start + clip.duration;
        if (moving.start < clipEnd && clip.start < movingEnd) {
          blockReason = DRAG_BLOCK_REASONS.COLLISION;
          conflictIds.push(clip.id);
        }
      }
    }
    conflictIds = [...new Set(conflictIds)];
  }

  const blocked = blockReason !== null;
  const preview = blocked
    ? previewFromOrigin(drag.origin.clips)
    : desired.map((clip) => ({ ...clip }));

  return {
    pointer: { deltaTime, deltaTrack },
    desired: { deltaTime, deltaTrack, clips: desired },
    preview: { clips: preview },
    snap,
    blocked,
    blockReason,
    conflictIds,
  };
}

function compareSnapChoice(distance, candidate, best) {
  if (distance !== best.distance) return distance - best.distance;
  const pa = SNAP_KIND_PRIORITY[candidate.kind] ?? 9;
  const pb = SNAP_KIND_PRIORITY[best.candidate.kind] ?? 9;
  if (pa !== pb) return pa - pb;
  if (candidate.time !== best.candidate.time) return candidate.time - best.candidate.time;
  const ca = candidate.clipId ?? '';
  const cb = best.candidate.clipId ?? '';
  return ca < cb ? -1 : ca > cb ? 1 : 0;
}

export function beginClipDrag(state, options = {}) {
  if (!state || !Array.isArray(state.clips)) return state;
  const requested = options.clipIds ?? options.selectedIds ?? state.selection;
  const clipIds = normalizeSelection(requested, state.clips);
  if (clipIds.length === 0) return state;
  const origin = buildOriginClips(state, clipIds);
  if (origin.length === 0) return state;

  const baseDrag = {
    active: true,
    clipIds,
    primaryId: clipIds[0],
    origin: { clips: origin },
    pointer: { deltaTime: 0, deltaTrack: 0 },
    desired: { deltaTime: 0, deltaTrack: 0, clips: [] },
    preview: { clips: previewFromOrigin(origin) },
    snap: emptySnap(
      state.snap.enabled
        ? DRAG_SNAP_GUIDE_REASONS.NO_CANDIDATE
        : DRAG_SNAP_GUIDE_REASONS.DISABLED,
    ),
    blocked: false,
    blockReason: null,
    conflictIds: [],
  };

  const evaluated = evaluateDrag(state, baseDrag, 0, 0, {});
  const drag = {
    ...baseDrag,
    ...evaluated,
    active: true,
    clipIds,
    primaryId: clipIds[0],
    origin: { clips: origin },
  };

  return {
    ...state,
    selection: clipIds,
    drag,
    lastDrop: null,
  };
}

export function updateClipDrag(state, input = {}) {
  if (!state || !state.drag || state.drag.active !== true) return state;
  if (!input || typeof input !== 'object') return state;

  let deltaTrack;
  if (typeof input.targetTrackId === 'string') {
    const targetIndex = getTrackIndex(state, input.targetTrackId);
    const primary = state.drag.origin.clips.find((item) => item.id === state.drag.primaryId);
    const primaryOriginIndex = primary ? getTrackIndex(state, primary.trackId) : -1;
    if (targetIndex < 0 || primaryOriginIndex < 0) return state;
    deltaTrack = targetIndex - primaryOriginIndex;
  } else if (input.deltaTrack === undefined) {
    deltaTrack = state.drag.pointer.deltaTrack;
  } else if (isFiniteNumber(input.deltaTrack)) {
    deltaTrack = Math.trunc(input.deltaTrack);
  } else {
    return state;
  }

  let deltaTime;
  if (input.deltaTime === undefined) {
    deltaTime = state.drag.pointer.deltaTime;
  } else if (isFiniteNumber(input.deltaTime)) {
    deltaTime = input.deltaTime;
  } else {
    return state;
  }

  const evaluated = evaluateDrag(state, state.drag, deltaTime, deltaTrack, {
    bypassSnap: input.bypassSnap === true,
    snapEnabled: input.snapEnabled,
    snapThreshold: input.snapThreshold,
  });

  const drag = {
    ...state.drag,
    ...evaluated,
  };
  return { ...state, drag };
}

export function getClipDragPreview(state) {
  if (!state || !state.drag || state.drag.active !== true) return null;
  return {
    active: true,
    clipIds: [...state.drag.clipIds],
    primaryId: state.drag.primaryId,
    clips: state.drag.preview.clips.map((clip) => ({ ...clip })),
    desiredClips: state.drag.desired.clips.map((clip) => ({ ...clip })),
    blocked: state.drag.blocked,
    blockReason: state.drag.blockReason,
    conflictIds: [...state.drag.conflictIds],
    snap: {
      ...state.drag.snap,
      candidate: state.drag.snap.candidate ? { ...state.drag.snap.candidate } : null,
      guide: { ...state.drag.snap.guide },
    },
    canCommit: !state.drag.blocked,
  };
}

export function commitClipDrag(state) {
  if (!state || !state.drag || state.drag.active !== true) return state;
  const drag = state.drag;
  const previewById = new Map(drag.preview.clips.map((clip) => [clip.id, clip]));
  const originById = new Map(drag.origin.clips.map((clip) => [clip.id, clip]));
  const blocked = drag.blocked === true;

  let clips = state.clips;
  if (!blocked) {
    clips = state.clips.map((clip) => {
      const preview = previewById.get(clip.id);
      if (!preview) return clip;
      return {
        ...clip,
        trackId: preview.trackId,
        start: preview.start,
      };
    });
  } else {
    // Restore original position explicitly even if clips were previewed elsewhere.
    clips = state.clips.map((clip) => {
      const origin = originById.get(clip.id);
      if (!origin) return clip;
      return {
        ...clip,
        trackId: origin.trackId,
        start: origin.start,
      };
    });
  }

  const lastDrop = blocked
    ? {
        committed: false,
        reason: drag.blockReason,
        blockReason: drag.blockReason,
        conflictIds: [...drag.conflictIds],
        clipIds: [...drag.clipIds],
        snap: drag.snap,
      }
    : {
        committed: true,
        reason: null,
        blockReason: null,
        conflictIds: [],
        clipIds: [...drag.clipIds],
        deltaTime: drag.desired.deltaTime,
        deltaTrack: drag.desired.deltaTrack,
        snap: drag.snap,
      };

  return {
    ...state,
    clips,
    drag: null,
    lastDrop,
  };
}

export function cancelClipDrag(state) {
  if (!state || !state.drag || state.drag.active !== true) return state;
  const drag = state.drag;
  const originById = new Map(drag.origin.clips.map((clip) => [clip.id, clip]));
  const clips = state.clips.map((clip) => {
    const origin = originById.get(clip.id);
    if (!origin) return clip;
    return {
      ...clip,
      trackId: origin.trackId,
      start: origin.start,
    };
  });
  return {
    ...state,
    clips,
    drag: null,
    lastDrop: {
      committed: false,
      reason: 'cancelled',
      blockReason: null,
      conflictIds: [],
      clipIds: [...drag.clipIds],
      snap: drag.snap,
    },
  };
}

export function handleClipDragKey(state, keyOrEvent, options = {}) {
  if (!state || !state.drag || state.drag.active !== true) return state;
  const key = typeof keyOrEvent === 'string'
    ? keyOrEvent
    : keyOrEvent && typeof keyOrEvent.key === 'string'
      ? keyOrEvent.key
      : null;
  if (key === null) return state;
  const bindings = getClipDragKeyBindings(options.platform);
  if (key === bindings.cancelKey) {
    return cancelClipDrag(state);
  }
  return state;
}

export function moveClipOnce(state, options = {}) {
  if (!state) return state;
  let next = state;
  if (options.clipIds !== undefined || options.selectedIds !== undefined) {
    next = selectClips(next, options.clipIds ?? options.selectedIds);
  }
  const begun = beginClipDrag(next, { clipIds: options.clipIds ?? options.selectedIds });
  if (begun === next) return next;
  const moved = updateClipDrag(begun, {
    deltaTime: options.deltaTime ?? 0,
    deltaTrack: options.deltaTrack ?? 0,
    targetTrackId: options.targetTrackId,
    bypassSnap: options.bypassSnap,
    snapEnabled: options.snapEnabled,
    snapThreshold: options.snapThreshold,
  });
  return commitClipDrag(moved);
}

export function executeClipDragCommand(state, command) {
  if (!state || !command || typeof command !== 'object') return state;
  const op = command.op ?? command.type;
  const params = command.params && typeof command.params === 'object' ? command.params : command;
  switch (op) {
    case 'timeline.clip.drag.select':
      return selectClips(state, params.clipIds ?? params.selectedIds);
    case 'timeline.clip.drag.begin':
      return beginClipDrag(state, {
        clipIds: params.clipIds ?? params.selectedIds,
      });
    case 'timeline.clip.drag.move':
      return updateClipDrag(state, {
        deltaTime: params.deltaTime,
        deltaTrack: params.deltaTrack,
        targetTrackId: params.targetTrackId,
        bypassSnap: params.bypassSnap,
        snapEnabled: params.snapEnabled,
        snapThreshold: params.snapThreshold,
      });
    case 'timeline.clip.drag.end':
      return commitClipDrag(state);
    case 'timeline.clip.drag.cancel':
      return cancelClipDrag(state);
    case 'timeline.clip.drag.key':
      return handleClipDragKey(state, params.key ?? params.event, {
        platform: params.platform,
      });
    case 'timeline.clip.drag.moveOnce':
      return moveClipOnce(state, {
        clipIds: params.clipIds,
        selectedIds: params.selectedIds,
        deltaTime: params.deltaTime,
        deltaTrack: params.deltaTrack,
        targetTrackId: params.targetTrackId,
        bypassSnap: params.bypassSnap,
        snapEnabled: params.snapEnabled,
        snapThreshold: params.snapThreshold,
      });
    default:
      return state;
  }
}

export function runClipDragRecipe(state, steps) {
  if (!state || !Array.isArray(steps)) return state;
  let next = state;
  for (const step of steps) {
    next = executeClipDragCommand(next, step);
  }
  return next;
}

export function serializeClipDragState(state) {
  if (!state || typeof state !== 'object') return null;
  const payload = {
    version: DRAG_STATE_VERSION,
    clips: Array.isArray(state.clips) ? state.clips : [],
    tracks: Array.isArray(state.tracks)
      ? state.tracks.map((track) => ({ ...track, locked: track.locked === true }))
      : [],
    playhead: state.playhead,
    selectedIds: Array.isArray(state.selection) ? state.selection : [],
    snap: state.snap,
  };
  return JSON.stringify(payload);
}

export function deserializeClipDragState(input) {
  let parsed = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  if (parsed.version !== DRAG_STATE_VERSION) return null;
  if (!Array.isArray(parsed.clips) || !Array.isArray(parsed.tracks)) return null;
  return createClipDragState({
    clips: parsed.clips,
    tracks: parsed.tracks,
    playhead: parsed.playhead,
    selectedIds: parsed.selectedIds,
    snap: parsed.snap,
  });
}
