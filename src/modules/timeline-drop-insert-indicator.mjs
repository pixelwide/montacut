// timeline-drop-insert-indicator.mjs
// Pure, DOM-free drop insertion indicator + commit planning for MontaCut timeline.
// The same pure resolution is used for hover/preview and for the final drop commit.
//
// Time unit: frame (finite number). Track order: input.tracks array order (top -> bottom).
// Track contract: { id, kind, locked?, y?, height?, clips?: [...] }
// Flat clips contract: input.clips = [{ id, trackId, start, duration, ...extra }]
// Layout contract: { pixelsPerFrame, originX?, startFrame?, trackHeight?, top?,
//                    trackLayout?: [{ trackId|id, y?, top?, height? }] }
// Media item contract: { id?, path?, name?, kind: 'video'|'audio'|'subtitle', duration }

export const DROP_INDICATOR_VERSION = 1;

export const MEDIA_KINDS = Object.freeze({
  VIDEO: 'video',
  AUDIO: 'audio',
  SUBTITLE: 'subtitle',
});
const MEDIA_KIND_SET = new Set(Object.values(MEDIA_KINDS));
const MEDIA_KIND_ALIASES = Object.freeze({ image: MEDIA_KINDS.VIDEO });

export const DROP_MODES = Object.freeze({
  INSERT: 'insert',
  OVERWRITE: 'overwrite',
  AUTO: 'auto',
});
const DROP_MODE_SET = new Set(Object.values(DROP_MODES));

export const DROP_KINDS = Object.freeze({
  INSERT_GAP: 'insert-gap',
  INSERT_BETWEEN: 'insert-between',
  OVERWRITE: 'overwrite',
});

export const DROP_REASONS = Object.freeze({
  OUTSIDE_TRACK: 'outside-track',
  LOCKED_TRACK: 'locked-track',
  INCOMPATIBLE_MEDIA: 'incompatible-media',
  INVALID_POINTER: 'invalid-pointer',
  INVALID_LAYOUT: 'invalid-layout',
  INVALID_MODE: 'invalid-mode',
  NO_TRACKS: 'no-tracks',
  EMPTY_DROP: 'empty-drop',
  INVALID_MEDIA: 'invalid-media',
});

export const SNAP_REASONS = Object.freeze({
  SNAPPED: 'snapped',
  NO_CANDIDATE: 'no-candidate',
  DISABLED: 'disabled',
  BYPASS: 'bypass',
});

export const INVALID_ITEM_REASONS = Object.freeze({
  NOT_OBJECT: 'not-object',
  INVALID_KIND: 'invalid-kind',
  INVALID_DURATION: 'invalid-duration',
});

export const DEFAULT_SNAP = Object.freeze({
  enabled: true,
  thresholdPx: 8,
});

export const DEFAULT_TRACK_HEIGHT = 48;

const REASON_MESSAGES = Object.freeze({
  [DROP_REASONS.OUTSIDE_TRACK]: '포인터가 트랙 영역 밖에 있습니다.',
  [DROP_REASONS.LOCKED_TRACK]: '대상 트랙이 잠겨 있습니다.',
  [DROP_REASONS.INCOMPATIBLE_MEDIA]: '대상 트랙과 미디어 종류가 호환되지 않습니다.',
  [DROP_REASONS.INVALID_POINTER]: '포인터 좌표가 유효하지 않습니다.',
  [DROP_REASONS.INVALID_LAYOUT]: '트랙 레이아웃(픽셀/프레임)이 유효하지 않습니다.',
  [DROP_REASONS.INVALID_MODE]: '드롭 모드가 insert, overwrite, auto 중 하나가 아닙니다.',
  [DROP_REASONS.NO_TRACKS]: '타임라인에 트랙이 없습니다.',
  [DROP_REASONS.EMPTY_DROP]: '드롭된 미디어 항목이 없습니다.',
  [DROP_REASONS.INVALID_MEDIA]: '드롭된 미디어 항목이 모두 유효하지 않습니다.',
});

// Platform boundary: platform-specific input labels live here so the core stays portable.
// Development baseline is macOS (darwin); other platforms are listed for later adapters.
export const PLATFORM_DROP_BINDINGS = Object.freeze({
  darwin: Object.freeze({
    platform: 'darwin',
    snapBypassKey: 'Alt',
    labels: Object.freeze({ snapBypass: 'Option' }),
  }),
  win32: Object.freeze({
    platform: 'win32',
    snapBypassKey: 'Alt',
    labels: Object.freeze({ snapBypass: 'Alt' }),
  }),
  linux: Object.freeze({
    platform: 'linux',
    snapBypassKey: 'Alt',
    labels: Object.freeze({ snapBypass: 'Alt' }),
  }),
});

export function detectDropPlatform() {
  const globalProcess = globalThis.process;
  const raw = globalProcess && typeof globalProcess.platform === 'string'
    ? globalProcess.platform
    : 'darwin';
  return Object.prototype.hasOwnProperty.call(PLATFORM_DROP_BINDINGS, raw) ? raw : 'linux';
}

export function getDropPlatformBindings(platform = detectDropPlatform()) {
  const key = Object.prototype.hasOwnProperty.call(PLATFORM_DROP_BINDINGS, platform)
    ? platform
    : 'linux';
  return PLATFORM_DROP_BINDINGS[key];
}

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

function cloneClip(clip) {
  return { ...clip };
}

function clipEnd(clip) {
  return clip.start + clip.duration;
}

function normalizeMediaKind(rawKind) {
  if (typeof rawKind !== 'string') return null;
  const lowered = rawKind.trim().toLowerCase();
  const aliased = MEDIA_KIND_ALIASES[lowered] ?? lowered;
  return MEDIA_KIND_SET.has(aliased) ? aliased : null;
}

function normalizeTrackKind(rawKind) {
  if (typeof rawKind !== 'string') return MEDIA_KINDS.VIDEO;
  const lowered = rawKind.trim().toLowerCase();
  if (MEDIA_KIND_SET.has(lowered)) return lowered;
  if (lowered.startsWith('video') || lowered.startsWith('image')) return MEDIA_KINDS.VIDEO;
  if (lowered.startsWith('audio')) return MEDIA_KINDS.AUDIO;
  if (lowered.startsWith('subtitle') || lowered.startsWith('caption')) return MEDIA_KINDS.SUBTITLE;
  return lowered;
}

function makeUniqueIdFactory(initialIds) {
  const used = new Set(initialIds);
  return (base) => {
    const root = isNonEmptyString(base) ? base.trim() : 'clip';
    let id = root;
    let n = 2;
    while (used.has(id)) {
      id = `${root}-${n}`;
      n += 1;
    }
    used.add(id);
    return id;
  };
}

function resolveLayout(input) {
  const layout = input && typeof input.layout === 'object' && input.layout !== null
    ? input.layout
    : {};
  const pick = (key, fallback) => {
    if (layout[key] !== undefined) return layout[key];
    if (input && input[key] !== undefined) return input[key];
    return fallback;
  };
  const rawPixelsPerFrame = pick('pixelsPerFrame', 1);
  const pixelsPerFrame = isFiniteNumber(rawPixelsPerFrame) && rawPixelsPerFrame > 0
    ? rawPixelsPerFrame
    : null;
  const rawOriginX = pick('originX', 0);
  const originX = isFiniteNumber(rawOriginX) ? rawOriginX : 0;
  const rawStartFrame = pick('startFrame', 0);
  const startFrame = isFiniteNumber(rawStartFrame) && rawStartFrame >= 0 ? rawStartFrame : 0;
  const rawTrackHeight = pick('trackHeight', DEFAULT_TRACK_HEIGHT);
  const trackHeight = isFiniteNumber(rawTrackHeight) && rawTrackHeight > 0
    ? rawTrackHeight
    : DEFAULT_TRACK_HEIGHT;
  const rawTop = pick('top', 0);
  const top = isFiniteNumber(rawTop) ? rawTop : 0;
  const rawTrackLayout = pick('trackLayout', pick('tracks', null));
  const trackLayout = Array.isArray(rawTrackLayout) ? rawTrackLayout : [];
  return { pixelsPerFrame, originX, startFrame, trackHeight, top, trackLayout };
}

function normalizeClips(rawClips, trackId) {
  const seen = new Set();
  const result = [];
  for (const raw of rawClips) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const id = isNonEmptyString(raw.id) ? raw.id : null;
    if (!id || seen.has(id)) continue;
    if (!isFiniteNumber(raw.start) || raw.start < 0) continue;
    if (!isFiniteNumber(raw.duration) || raw.duration <= 0) continue;
    seen.add(id);
    result.push({
      ...raw,
      id,
      trackId,
      start: raw.start,
      duration: raw.duration,
    });
  }
  result.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return result;
}

function normalizeTracks(input, layout) {
  const rawTracks = Array.isArray(input.tracks) ? input.tracks : [];
  const flatClips = Array.isArray(input.clips) ? input.clips : [];
  const seen = new Set();
  const tracks = [];
  rawTracks.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const id = isNonEmptyString(raw.id) ? raw.id : null;
    if (!id || seen.has(id)) return;
    seen.add(id);

    const layoutEntry = layout.trackLayout.find(
      (entry) => entry && typeof entry === 'object' && (entry.trackId === id || entry.id === id),
    ) ?? layout.trackLayout[index] ?? {};
    const safeLayoutEntry = layoutEntry && typeof layoutEntry === 'object' ? layoutEntry : {};

    const rawHeight = isFiniteNumber(raw.height) && raw.height > 0
      ? raw.height
      : isFiniteNumber(safeLayoutEntry.height) && safeLayoutEntry.height > 0
        ? safeLayoutEntry.height
        : layout.trackHeight;
    const height = rawHeight > 0 ? rawHeight : DEFAULT_TRACK_HEIGHT;

    const rawY = isFiniteNumber(raw.y)
      ? raw.y
      : isFiniteNumber(raw.top)
        ? raw.top
        : isFiniteNumber(safeLayoutEntry.y)
          ? safeLayoutEntry.y
          : isFiniteNumber(safeLayoutEntry.top)
            ? safeLayoutEntry.top
            : layout.top + index * height;

    const kind = normalizeTrackKind(raw.kind ?? raw.type ?? safeLayoutEntry.kind);
    const locked = raw.locked === true || safeLayoutEntry.locked === true;

    const nestedClips = Array.isArray(raw.clips)
      ? raw.clips.map((clip) => (clip && typeof clip === 'object' ? { ...clip, trackId: id } : clip))
      : [];
    const flatForTrack = flatClips
      .filter((clip) => clip && typeof clip === 'object' && clip.trackId === id)
      .map((clip) => ({ ...clip }));
    const clips = normalizeClips([...nestedClips, ...flatForTrack], id);

    tracks.push({ id, kind, locked, y: rawY, height, clips });
  });
  return tracks;
}

function readPointer(input) {
  const pointer = input.pointer && typeof input.pointer === 'object' ? input.pointer : {};
  const x = pointer.x !== undefined ? pointer.x : input.x !== undefined ? input.x : input.pointerX;
  const y = pointer.y !== undefined ? pointer.y : input.y !== undefined ? input.y : input.pointerY;
  return { x, y };
}

function readItems(input) {
  const raw = input.items ?? input.files ?? input.media ?? input.assets ?? [];
  return Array.isArray(raw) ? raw : [];
}

function itemDuplicateKey(item) {
  if (isNonEmptyString(item.path)) return `path:${item.path}`;
  if (isNonEmptyString(item.id)) return `id:${item.id}`;
  if (isNonEmptyString(item.name)) return `name:${item.name}`;
  return null;
}

export function normalizeDropItems(rawItems) {
  const list = Array.isArray(rawItems) ? rawItems : [];
  const items = [];
  const duplicates = [];
  const invalidItems = [];
  const seenKeys = new Set();

  list.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      invalidItems.push({ index, reason: INVALID_ITEM_REASONS.NOT_OBJECT });
      return;
    }
    const kind = normalizeMediaKind(raw.kind);
    if (!kind) {
      invalidItems.push({ index, reason: INVALID_ITEM_REASONS.INVALID_KIND, kind: raw.kind ?? null });
      return;
    }
    if (!isFiniteNumber(raw.duration) || raw.duration <= 0) {
      invalidItems.push({
        index,
        reason: INVALID_ITEM_REASONS.INVALID_DURATION,
        duration: raw.duration ?? null,
      });
      return;
    }
    const key = itemDuplicateKey(raw);
    if (key !== null && seenKeys.has(key)) {
      duplicates.push({
        index,
        key,
        id: isNonEmptyString(raw.id) ? raw.id : null,
        name: isNonEmptyString(raw.name) ? raw.name : null,
      });
      return;
    }
    if (key !== null) seenKeys.add(key);
    items.push({ ...raw, kind, duration: raw.duration });
  });

  return { items, duplicates, invalidItems, totalCount: list.length };
}

function findTrackAtY(tracks, y) {
  return tracks.find((track) => y >= track.y && y < track.y + track.height) ?? null;
}

const SNAP_PRIORITY = Object.freeze({
  'clip-start': 0,
  'clip-end': 1,
  playhead: 2,
  'timeline-start': 3,
});

function resolveSnap(rawTime, { snap, bypassSnap, pixelsPerFrame, clips, playhead }) {
  const snapObject = snap && typeof snap === 'object' ? snap : {};
  const enabled = snapObject.enabled !== false;
  const bypass = bypassSnap === true || snapObject.bypass === true;
  const thresholdPx = isFiniteNumber(snapObject.thresholdPx) && snapObject.thresholdPx >= 0
    ? snapObject.thresholdPx
    : DEFAULT_SNAP.thresholdPx;
  const thresholdFrames = thresholdPx / pixelsPerFrame;
  const base = {
    applied: false,
    rawTime,
    time: rawTime,
    target: null,
    thresholdPx,
    thresholdFrames,
    reason: SNAP_REASONS.NO_CANDIDATE,
  };
  if (!enabled) return { ...base, reason: SNAP_REASONS.DISABLED };
  if (bypass) return { ...base, reason: SNAP_REASONS.BYPASS };

  const candidates = [{ time: 0, kind: 'timeline-start', clipId: null }];
  for (const clip of clips) {
    candidates.push({ time: clip.start, kind: 'clip-start', clipId: clip.id });
    candidates.push({ time: clipEnd(clip), kind: 'clip-end', clipId: clip.id });
  }
  if (isFiniteNumber(playhead) && playhead >= 0) {
    candidates.push({ time: playhead, kind: 'playhead', clipId: null });
  }

  let best = null;
  for (const candidate of candidates) {
    const distance = Math.abs(candidate.time - rawTime);
    if (distance > thresholdFrames + 1e-9) continue;
    if (!best) {
      best = { candidate, distance };
      continue;
    }
    const bestDistance = best.distance;
    if (distance < bestDistance - 1e-9) {
      best = { candidate, distance };
      continue;
    }
    if (Math.abs(distance - bestDistance) <= 1e-9) {
      const priority = SNAP_PRIORITY[candidate.kind] ?? 9;
      const bestPriority = SNAP_PRIORITY[best.candidate.kind] ?? 9;
      if (priority < bestPriority || (priority === bestPriority && candidate.time < best.candidate.time)) {
        best = { candidate, distance };
      }
    }
  }

  if (!best) return base;
  return {
    ...base,
    applied: true,
    time: best.candidate.time,
    target: { ...best.candidate },
    reason: SNAP_REASONS.SNAPPED,
  };
}

function makeFailure(base, reason, extra = {}) {
  return {
    ...base,
    ...extra,
    ok: false,
    available: false,
    reason,
    message: REASON_MESSAGES[reason] ?? reason,
  };
}

function sortClips(clips) {
  clips.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return clips;
}

export function resolveDropInsertion(input = {}) {
  const safeInput = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const layout = resolveLayout(safeInput);
  const pointer = readPointer(safeInput);
  const rawItems = readItems(safeInput);
  const normalizedItems = normalizeDropItems(rawItems);
  const tracks = normalizeTracks(safeInput, layout);

  const rawRequestedMode = safeInput.mode ?? safeInput.editMode
    ?? (safeInput.layout && safeInput.layout.mode)
    ?? DROP_MODES.INSERT;
  const requestedMode = typeof rawRequestedMode === 'string'
    ? rawRequestedMode.trim().toLowerCase()
    : rawRequestedMode;

  const pointerSummary = {
    x: isFiniteNumber(pointer.x) ? pointer.x : null,
    y: isFiniteNumber(pointer.y) ? pointer.y : null,
  };

  const base = {
    version: DROP_INDICATOR_VERSION,
    ok: false,
    available: false,
    reason: null,
    message: '',
    pointer: pointerSummary,
    track: null,
    targetTrackId: null,
    time: null,
    rawTime: null,
    endTime: null,
    duration: 0,
    requestedMode,
    mode: null,
    kind: null,
    snap: null,
    items: normalizedItems.items,
    duplicates: normalizedItems.duplicates,
    invalidItems: normalizedItems.invalidItems,
    incompatibleItems: [],
    ghosts: [],
    placedClips: [],
    insertLine: { visible: false, trackId: null, time: null },
    overlappingClips: [],
    overlappingClipIds: [],
    overwriteCandidate: false,
    pushedClips: [],
    splitClips: [],
    removedClipIds: [],
    trimmedClipIds: [],
    nextTrackClips: null,
  };

  if (layout.pixelsPerFrame === null) {
    return makeFailure(base, DROP_REASONS.INVALID_LAYOUT);
  }
  if (!isFiniteNumber(pointer.x) || !isFiniteNumber(pointer.y)) {
    return makeFailure(base, DROP_REASONS.INVALID_POINTER);
  }
  if (tracks.length === 0) {
    return makeFailure(base, DROP_REASONS.NO_TRACKS);
  }

  const track = findTrackAtY(tracks, pointer.y);
  if (!track) {
    return makeFailure(base, DROP_REASONS.OUTSIDE_TRACK);
  }
  const trackIndex = tracks.indexOf(track);
  const trackSummary = {
    id: track.id,
    kind: track.kind,
    locked: track.locked,
    index: trackIndex,
    y: track.y,
    height: track.height,
  };
  base.track = trackSummary;
  base.targetTrackId = track.id;

  if (track.locked) {
    return makeFailure(base, DROP_REASONS.LOCKED_TRACK);
  }
  if (!DROP_MODE_SET.has(requestedMode)) {
    return makeFailure(base, DROP_REASONS.INVALID_MODE);
  }
  if (rawItems.length === 0) {
    return makeFailure(base, DROP_REASONS.EMPTY_DROP);
  }
  if (normalizedItems.items.length === 0) {
    return makeFailure(base, DROP_REASONS.INVALID_MEDIA);
  }

  const incompatibleItems = normalizedItems.items.filter((item) => item.kind !== track.kind);
  if (incompatibleItems.length > 0) {
    return makeFailure(base, DROP_REASONS.INCOMPATIBLE_MEDIA, {
      incompatibleItems: incompatibleItems.map((item) => ({
        id: isNonEmptyString(item.id) ? item.id : null,
        name: isNonEmptyString(item.name) ? item.name : null,
        kind: item.kind,
      })),
    });
  }

  const rawTime = Math.max(
    0,
    layout.startFrame + (pointer.x - layout.originX) / layout.pixelsPerFrame,
  );
  const playhead = safeInput.playhead !== undefined ? safeInput.playhead : layout.playhead;
  const snap = resolveSnap(rawTime, {
    snap: safeInput.snap,
    bypassSnap: safeInput.bypassSnap,
    pixelsPerFrame: layout.pixelsPerFrame,
    clips: track.clips,
    playhead,
  });
  const time = Math.max(0, snap.time);

  let mode = requestedMode;
  if (mode === DROP_MODES.AUTO) {
    const insideClip = track.clips.some((clip) => clip.start < time && time < clipEnd(clip));
    mode = insideClip ? DROP_MODES.OVERWRITE : DROP_MODES.INSERT;
  }

  const allClipIds = tracks.flatMap((entry) => entry.clips.map((clip) => clip.id));
  const takeId = makeUniqueIdFactory(allClipIds);

  const ghosts = [];
  let cursor = time;
  normalizedItems.items.forEach((item, index) => {
    const baseId = isNonEmptyString(item.id)
      ? item.id
      : isNonEmptyString(item.name)
        ? item.name
        : `drop-${index + 1}`;
    const id = takeId(baseId);
    const start = cursor;
    const end = start + item.duration;
    cursor = end;
    ghosts.push({
      id,
      itemId: isNonEmptyString(item.id) ? item.id : null,
      name: isNonEmptyString(item.name) ? item.name : null,
      kind: item.kind,
      trackId: track.id,
      start,
      end,
      duration: item.duration,
    });
  });
  const totalDuration = cursor - time;
  const endTime = cursor;

  const placedClips = ghosts.map((ghost, index) => {
    const item = normalizedItems.items[index];
    return {
      ...item,
      mediaId: isNonEmptyString(item.id) ? item.id : null,
      id: ghost.id,
      trackId: track.id,
      start: ghost.start,
      duration: ghost.duration,
      sourceIn: 0,
      kind: ghost.kind,
    };
  });

  const overlappingClips = track.clips
    .filter((clip) => clip.start < endTime && clipEnd(clip) > time)
    .map((clip) => ({
      ...clip,
      end: clipEnd(clip),
      overlapStart: Math.max(clip.start, time),
      overlapEnd: Math.min(clipEnd(clip), endTime),
    }));

  const pushedClips = [];
  const splitClips = [];
  const removedClipIds = [];
  const trimmedClipIds = [];
  let nextClips = [];
  let kind;

  if (mode === DROP_MODES.OVERWRITE) {
    kind = overlappingClips.length > 0 ? DROP_KINDS.OVERWRITE : DROP_KINDS.INSERT_GAP;
    for (const clip of track.clips) {
      const end = clipEnd(clip);
      if (end <= time || clip.start >= endTime) {
        nextClips.push(cloneClip(clip));
        continue;
      }
      if (clip.start >= time && end <= endTime) {
        removedClipIds.push(clip.id);
        continue;
      }
      if (clip.start < time && end <= endTime) {
        const trimmed = { ...clip, duration: time - clip.start };
        nextClips.push(trimmed);
        trimmedClipIds.push(clip.id);
        continue;
      }
      if (clip.start >= time && end > endTime) {
        const trimmed = {
          ...clip,
          start: endTime,
          duration: end - endTime,
          sourceIn: (isFiniteNumber(clip.sourceIn) ? clip.sourceIn : 0) + (endTime - clip.start),
        };
        nextClips.push(trimmed);
        trimmedClipIds.push(clip.id);
        continue;
      }
      const leftDuration = time - clip.start;
      const rightId = takeId(`${clip.id}-split`);
      const left = { ...clip, duration: leftDuration };
      const right = {
        ...clip,
        id: rightId,
        start: endTime,
        duration: end - endTime,
        sourceIn: (isFiniteNumber(clip.sourceIn) ? clip.sourceIn : 0) + (endTime - clip.start),
      };
      nextClips.push(left, right);
      splitClips.push({
        id: clip.id,
        leftId: clip.id,
        tailId: rightId,
        at: endTime,
        leftDuration: left.duration,
        tailDuration: right.duration,
      });
    }
    nextClips.push(...placedClips.map(cloneClip));
  } else {
    const hasFollowingClips = track.clips.some((clip) => clipEnd(clip) > time);
    kind = hasFollowingClips ? DROP_KINDS.INSERT_BETWEEN : DROP_KINDS.INSERT_GAP;
    for (const clip of track.clips) {
      const end = clipEnd(clip);
      if (end <= time) {
        nextClips.push(cloneClip(clip));
        continue;
      }
      if (clip.start < time) {
        const leftDuration = time - clip.start;
        const tailDuration = end - time;
        const tailId = takeId(`${clip.id}-split`);
        const left = { ...clip, duration: leftDuration };
        const tail = {
          ...clip,
          id: tailId,
          start: time + totalDuration,
          duration: tailDuration,
          sourceIn: (isFiniteNumber(clip.sourceIn) ? clip.sourceIn : 0) + leftDuration,
        };
        nextClips.push(left, tail);
        splitClips.push({
          id: clip.id,
          leftId: clip.id,
          tailId,
          at: time,
          tailFromStart: time,
          tailToStart: time + totalDuration,
        });
        continue;
      }
      const moved = { ...clip, start: clip.start + totalDuration };
      nextClips.push(moved);
      pushedClips.push({
        id: clip.id,
        fromStart: clip.start,
        toStart: moved.start,
      });
    }
    nextClips.push(...placedClips.map(cloneClip));
  }
  nextClips = sortClips(nextClips);

  return {
    ...base,
    ok: true,
    available: true,
    reason: null,
    message: '',
    track: trackSummary,
    targetTrackId: track.id,
    rawTime,
    time,
    endTime,
    duration: totalDuration,
    mode,
    kind,
    snap,
    ghosts,
    placedClips,
    insertLine: {
      visible: true,
      trackId: track.id,
      time,
      endTime,
      mode,
      kind,
    },
    overlappingClips,
    overlappingClipIds: overlappingClips.map((clip) => clip.id),
    overwriteCandidate: overlappingClips.length > 0,
    pushedClips,
    splitClips,
    removedClipIds,
    trimmedClipIds,
    nextTrackClips: nextClips,
  };
}

export function createDropIndicator(input = {}) {
  return resolveDropInsertion(input);
}

function cloneRawTracks(rawTracks) {
  if (!Array.isArray(rawTracks)) return [];
  return rawTracks.map((track) => {
    if (!track || typeof track !== 'object') return track;
    return {
      ...track,
      ...(Array.isArray(track.clips)
        ? { clips: track.clips.map((clip) => (clip && typeof clip === 'object' ? { ...clip } : clip)) }
        : {}),
    };
  });
}

export function applyDropInsertion(input = {}) {
  const safeInput = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const indicator = resolveDropInsertion(safeInput);

  if (!indicator.ok) {
    return {
      ok: false,
      available: false,
      reason: indicator.reason,
      message: indicator.message,
      tracks: cloneRawTracks(safeInput.tracks),
      placedClips: [],
      changes: [],
      indicator,
      plan: indicator,
    };
  }

  const layout = resolveLayout(safeInput);
  const tracks = normalizeTracks(safeInput, layout);
  const nextTracks = tracks.map((track) => {
    if (track.id === indicator.targetTrackId) {
      return {
        ...track,
        clips: indicator.nextTrackClips.map((clip) => ({ ...clip })),
      };
    }
    return { ...track, clips: track.clips.map((clip) => ({ ...clip })) };
  });

  const changes = [{
    kind: indicator.kind,
    mode: indicator.mode,
    trackId: indicator.targetTrackId,
    start: indicator.time,
    end: indicator.endTime,
    duration: indicator.duration,
    placedClipIds: indicator.placedClips.map((clip) => clip.id),
    overlappingClipIds: [...indicator.overlappingClipIds],
    pushedClipIds: indicator.pushedClips.map((clip) => clip.id),
    splitClipIds: indicator.splitClips.map((clip) => clip.id),
    removedClipIds: [...indicator.removedClipIds],
    trimmedClipIds: [...indicator.trimmedClipIds],
  }];

  return {
    ok: true,
    available: true,
    reason: null,
    message: '',
    tracks: nextTracks,
    placedClips: indicator.placedClips.map((clip) => ({ ...clip })),
    changes,
    indicator,
    plan: indicator,
  };
}

export function commitDropInsertion(input = {}) {
  return applyDropInsertion(input);
}

function mergeDropInput(base, params) {
  const safeBase = base && typeof base === 'object' && !Array.isArray(base) ? base : {};
  const safeParams = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
  const merged = { ...safeBase, ...safeParams };
  if (safeParams.pointer && typeof safeParams.pointer === 'object') {
    const basePointer = safeBase.pointer && typeof safeBase.pointer === 'object' ? safeBase.pointer : {};
    merged.pointer = { ...basePointer, ...safeParams.pointer };
  }
  if (safeParams.layout && typeof safeParams.layout === 'object') {
    const baseLayout = safeBase.layout && typeof safeBase.layout === 'object' ? safeBase.layout : {};
    merged.layout = { ...baseLayout, ...safeParams.layout };
  }
  if (safeParams.snap && typeof safeParams.snap === 'object') {
    const baseSnap = safeBase.snap && typeof safeBase.snap === 'object' ? safeBase.snap : {};
    merged.snap = { ...baseSnap, ...safeParams.snap };
  }
  return merged;
}

export function executeDropIndicatorCommand(input = {}, command = {}) {
  const safeCommand = command && typeof command === 'object' ? command : {};
  const op = safeCommand.op ?? safeCommand.action ?? null;
  const params = safeCommand.params && typeof safeCommand.params === 'object' ? safeCommand.params : {};
  const merged = mergeDropInput(input, params);

  if (
    op === 'timeline.drop.resolve'
    || op === 'resolve'
    || op === 'timeline.drop.preview'
    || op === 'preview'
  ) {
    const indicator = resolveDropInsertion(merged);
    return { op, ok: indicator.ok, reason: indicator.reason, indicator, state: indicator };
  }
  if (op === 'timeline.drop.commit' || op === 'commit' || op === 'apply') {
    const applied = applyDropInsertion(merged);
    return {
      op,
      ok: applied.ok,
      reason: applied.reason,
      applied,
      tracks: applied.tracks,
      indicator: applied.indicator,
    };
  }
  return { op, ok: false, reason: 'invalid-op', indicator: null };
}

export function runDropIndicatorRecipe(input = {}, steps = []) {
  if (!Array.isArray(steps)) {
    return { ok: false, reason: 'invalid-steps', results: [], input };
  }
  let current = input && typeof input === 'object' && !Array.isArray(input) ? { ...input } : {};
  const results = [];
  let ok = true;

  for (const step of steps) {
    const safeStep = step && typeof step === 'object' ? step : {};
    const result = executeDropIndicatorCommand(current, safeStep);
    results.push(result);
    if (!result.ok) {
      ok = false;
      break;
    }
    if (result.op === 'timeline.drop.commit' || result.op === 'commit' || result.op === 'apply') {
      const params = safeStep.params && typeof safeStep.params === 'object' ? safeStep.params : {};
      const merged = mergeDropInput(current, params);
      current = { ...merged, tracks: result.tracks, clips: [] };
    }
  }

  return { ok, results, input: current };
}
