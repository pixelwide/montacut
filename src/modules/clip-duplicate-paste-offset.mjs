// clip-duplicate-paste-offset.mjs
// Pure, DOM-free timeline clip duplicate/paste placement rules (MontaCut).
// All functions return new values and never mutate the input timeline or clipboard.

export const CLIP_PLACEMENT_VERSION = 1;

export const PASTE_FAILURE_CODES = Object.freeze({
  OVERLAP: 'OVERLAP',
  TRACK_LOCKED: 'TRACK_LOCKED',
  TRACK_HIDDEN: 'TRACK_HIDDEN',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  TRACK_NOT_FOUND: 'TRACK_NOT_FOUND',
  EMPTY_CLIPBOARD: 'EMPTY_CLIPBOARD',
  INVALID_INPUT: 'INVALID_INPUT',
  CLIP_NOT_FOUND: 'CLIP_NOT_FOUND',
});

// Short icon/tooltip payloads so UI layers can stay icon-first.
export const PASTE_FAILURE_INFO = Object.freeze({
  [PASTE_FAILURE_CODES.OVERLAP]: Object.freeze({ icon: 'overlap', tooltip: '겹침' }),
  [PASTE_FAILURE_CODES.TRACK_LOCKED]: Object.freeze({ icon: 'lock', tooltip: '잠긴 트랙' }),
  [PASTE_FAILURE_CODES.TRACK_HIDDEN]: Object.freeze({ icon: 'eye-off', tooltip: '숨긴 트랙' }),
  [PASTE_FAILURE_CODES.OUT_OF_RANGE]: Object.freeze({ icon: 'alert', tooltip: '범위 초과' }),
  [PASTE_FAILURE_CODES.TRACK_NOT_FOUND]: Object.freeze({ icon: 'alert', tooltip: '트랙 없음' }),
  [PASTE_FAILURE_CODES.EMPTY_CLIPBOARD]: Object.freeze({ icon: 'clipboard', tooltip: '붙여넣을 클립 없음' }),
  [PASTE_FAILURE_CODES.INVALID_INPUT]: Object.freeze({ icon: 'alert', tooltip: '잘못된 입력' }),
  [PASTE_FAILURE_CODES.CLIP_NOT_FOUND]: Object.freeze({ icon: 'alert', tooltip: '클립 없음' }),
});

export const CLIP_PLACEMENT_OPS = Object.freeze([
  'clip.duplicate',
  'clip.copy',
  'clip.paste',
]);

const CLIPBOARD_KIND = 'monta.clip-placement-clipboard';
const MAX_DUPLICATE_COUNT = 50;
const EPS = 1e-9;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const round = (n) => Math.round(n * 1e6) / 1e6;
const idValid = (id) =>
  (typeof id === 'string' && id.length > 0) ||
  (typeof id === 'number' && Number.isFinite(id));

function cloneValue(value) {
  if (value === null || typeof value !== 'object') return value;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // fall through to plain clone for non-structured-cloneable data
    }
  }
  if (Array.isArray(value)) return value.map(cloneValue);
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = cloneValue(v);
  return out;
}

export function getPasteFailureInfo(code) {
  const info = PASTE_FAILURE_INFO[code];
  if (!info) return { code, icon: 'alert', tooltip: '실패' };
  return { code, icon: info.icon, tooltip: info.tooltip };
}

function failure(code, details = {}) {
  return failureFromReasons([{ code, ...details }]);
}

function failureFromReasons(reasons) {
  const list = Array.isArray(reasons) && reasons.length ? reasons : [{ code: PASTE_FAILURE_CODES.INVALID_INPUT }];
  const primary = list[0];
  return {
    ok: false,
    version: CLIP_PLACEMENT_VERSION,
    code: primary.code,
    reasons: list,
    info: getPasteFailureInfo(primary.code),
  };
}

function overlaps(start, duration, otherStart, otherDuration) {
  return start < otherStart + otherDuration - EPS && otherStart < start + duration - EPS;
}

function normalizeExistingClip(raw, trackId, index) {
  if (!isObj(raw)) return null;
  const id = idValid(raw.id) ? raw.id : `${trackId}-clip-${index}`;
  if (!isNum(raw.start) || raw.start < 0) return null;
  if (!isNum(raw.duration) || raw.duration <= 0) return null;
  const clip = cloneValue(raw);
  clip.id = id;
  clip.start = round(raw.start);
  clip.duration = round(raw.duration);
  return clip;
}

function readTimeline(timeline) {
  const base = isObj(timeline) ? timeline : {};
  const rawTracks = Array.isArray(base.tracks) ? base.tracks : [];
  const rawFlatClips = Array.isArray(base.clips) ? base.clips : [];
  const hasOwnClips = Object.prototype.hasOwnProperty.call(base, 'clips') && Array.isArray(base.clips);
  const hasNestedClips = rawTracks.some((t) => isObj(t) && Array.isArray(t.clips));
  const shape = hasNestedClips || !hasOwnClips ? 'nested' : 'flat';
  const tracks = [];

  if (shape === 'nested') {
    rawTracks.forEach((rawTrack, ti) => {
      if (!isObj(rawTrack)) return;
      const id = idValid(rawTrack.id) ? rawTrack.id : `track-${ti}`;
      const clips = [];
      const rawClips = Array.isArray(rawTrack.clips) ? rawTrack.clips : [];
      rawClips.forEach((rawClip, ci) => {
        const clip = normalizeExistingClip(rawClip, id, ci);
        if (clip) clips.push(clip);
      });
      tracks.push({
        id,
        locked: rawTrack.locked === true,
        hidden: rawTrack.hidden === true,
        clips,
        raw: cloneValue(rawTrack),
      });
    });
  } else {
    const byId = new Map();
    rawTracks.forEach((rawTrack, ti) => {
      if (!isObj(rawTrack)) return;
      const id = idValid(rawTrack.id) ? rawTrack.id : `track-${ti}`;
      const track = {
        id,
        locked: rawTrack.locked === true,
        hidden: rawTrack.hidden === true,
        clips: [],
        raw: cloneValue(rawTrack),
      };
      tracks.push(track);
      byId.set(String(id), track);
    });
    rawFlatClips.forEach((rawClip, ci) => {
      if (!isObj(rawClip) || !idValid(rawClip.trackId)) return;
      const key = String(rawClip.trackId);
      let track = byId.get(key);
      if (!track) {
        track = {
          id: rawClip.trackId,
          locked: false,
          hidden: false,
          clips: [],
          raw: { id: rawClip.trackId },
        };
        tracks.push(track);
        byId.set(key, track);
      }
      const clip = normalizeExistingClip(rawClip, track.id, ci);
      if (clip) track.clips.push(clip);
    });
  }

  let maxDuration = null;
  if (isNum(base.maxDuration) && base.maxDuration >= 0) maxDuration = round(base.maxDuration);
  else if (isNum(base.duration) && base.duration > 0) maxDuration = round(base.duration);

  return {
    shape,
    base: cloneValue(base),
    tracks,
    maxDuration,
  };
}

function buildOutputTimeline(norm, tracks) {
  const base = cloneValue(norm.base);
  if (norm.shape === 'flat') {
    const outClips = [];
    const outTracks = [];
    for (const track of tracks) {
      const rawTrack = isObj(track.raw) ? cloneValue(track.raw) : { id: track.id };
      outTracks.push(rawTrack);
      for (const clip of track.clips) {
        const out = cloneValue(clip);
        out.trackId = track.id;
        outClips.push(out);
      }
    }
    base.tracks = outTracks;
    base.clips = outClips;
    return base;
  }
  base.tracks = tracks.map((track) => {
    const rawTrack = isObj(track.raw) ? cloneValue(track.raw) : { id: track.id };
    rawTrack.clips = track.clips.map((clip) => cloneValue(clip));
    return rawTrack;
  });
  return base;
}

export function normalizeClipTimeline(timeline) {
  const norm = readTimeline(timeline);
  return {
    version: CLIP_PLACEMENT_VERSION,
    shape: norm.shape,
    maxDuration: norm.maxDuration,
    tracks: norm.tracks.map((track) => ({
      id: track.id,
      locked: track.locked,
      hidden: track.hidden,
      clips: track.clips.map((clip) => cloneValue(clip)),
    })),
  };
}

function findClip(norm, clipId) {
  if (clipId === null || clipId === undefined) return null;
  const key = String(clipId);
  for (let ti = 0; ti < norm.tracks.length; ti += 1) {
    const track = norm.tracks[ti];
    for (let ci = 0; ci < track.clips.length; ci += 1) {
      if (String(track.clips[ci].id) === key) {
        return { clip: track.clips[ci], track, trackIndex: ti, clipIndex: ci };
      }
    }
  }
  return null;
}

function rawClipExists(timeline, clipId) {
  if (!isObj(timeline)) return false;
  const key = String(clipId);
  const arrays = [];
  if (Array.isArray(timeline.tracks)) {
    for (const track of timeline.tracks) {
      if (isObj(track) && Array.isArray(track.clips)) arrays.push(track.clips);
    }
  }
  if (Array.isArray(timeline.clips)) arrays.push(timeline.clips);
  for (const arr of arrays) {
    for (const clip of arr) {
      if (isObj(clip) && clip.id !== undefined && String(clip.id) === key) return true;
    }
  }
  return false;
}

function resolveMaxDuration(norm, options) {
  if (options.maxDuration !== undefined) {
    if (!isNum(options.maxDuration) || options.maxDuration < 0) {
      return { error: failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'maxDuration', value: options.maxDuration }) };
    }
    return { value: round(options.maxDuration) };
  }
  return { value: norm.maxDuration };
}

function generateIdFactory(options) {
  const used = new Set();
  return (allTracks) => {
    for (const track of allTracks) {
      for (const clip of track.clips) used.add(String(clip.id));
    }
    if (options.idGenerator === undefined) {
      return (sourceId) => {
        let n = 1;
        let id = `${sourceId}-copy`;
        while (used.has(id)) {
          n += 1;
          id = `${sourceId}-copy-${n}`;
        }
        used.add(id);
        return { id };
      };
    }
    if (typeof options.idGenerator !== 'function') {
      return () => ({ error: failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'idGenerator' }) });
    }
    return (sourceId, index) => {
      const id = options.idGenerator(sourceId, index);
      if (!idValid(id)) {
        return { error: failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'idGenerator', value: id }) };
      }
      if (used.has(String(id))) {
        return { error: failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'idGenerator', value: id }) };
      }
      used.add(String(id));
      return { id };
    };
  };
}

function findFreeStart(occupied, desiredStart, duration, gap, keepGap) {
  let start = desiredStart;
  const sorted = [...occupied].sort((a, b) => a.start - b.start || String(a.id).localeCompare(String(b.id)));
  for (const clip of sorted) {
    const clipEnd = clip.start + clip.duration;
    if (start + duration <= clip.start + EPS) break;
    if (start < clipEnd - EPS && clip.start < start + duration - EPS) {
      start = clipEnd + (keepGap ? gap : 0);
    }
  }
  return round(start);
}

export function duplicateClipOnTrack(timeline, clipId, options = {}) {
  const opts = isObj(options) ? options : {};
  const norm = readTimeline(timeline);

  if (clipId === null || clipId === undefined || clipId === '') {
    return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'clipId' });
  }
  const found = findClip(norm, clipId);
  if (!found) {
    const code = rawClipExists(timeline, clipId)
      ? PASTE_FAILURE_CODES.INVALID_INPUT
      : PASTE_FAILURE_CODES.CLIP_NOT_FOUND;
    return failure(code, { field: 'clipId', clipId });
  }

  const gap = opts.gap ?? 0;
  if (!isNum(gap) || gap < 0) {
    return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'gap', value: opts.gap });
  }
  const keepGap = opts.keepGap ?? true;
  if (typeof keepGap !== 'boolean') {
    return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'keepGap', value: opts.keepGap });
  }
  const count = opts.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > MAX_DUPLICATE_COUNT) {
    return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'count', value: opts.count });
  }
  const maxCheck = resolveMaxDuration(norm, opts);
  if (maxCheck.error) return maxCheck.error;
  const maxDuration = maxCheck.value;

  const { clip: sourceClip, track, trackIndex } = found;
  const trackReasons = [];
  if (track.locked) trackReasons.push({ code: PASTE_FAILURE_CODES.TRACK_LOCKED, trackId: track.id });
  if (track.hidden) trackReasons.push({ code: PASTE_FAILURE_CODES.TRACK_HIDDEN, trackId: track.id });
  if (trackReasons.length) return failureFromReasons(trackReasons);

  const nextIdFor = generateIdFactory(opts)(norm.tracks);
  const occupied = track.clips.map((clip) => ({
    id: clip.id,
    start: clip.start,
    duration: clip.duration,
  }));

  const addedEntries = [];
  const placements = [];
  let cursorEnd = round(sourceClip.start + sourceClip.duration);
  const gapValue = round(gap);

  for (let i = 1; i <= count; i += 1) {
    const desiredStart = round(cursorEnd + gapValue);
    const start = findFreeStart(occupied, desiredStart, sourceClip.duration, gapValue, keepGap);
    const end = round(start + sourceClip.duration);
    if (maxDuration !== null && end > maxDuration + EPS) {
      return failure(PASTE_FAILURE_CODES.OUT_OF_RANGE, {
        field: 'maxDuration',
        clipId: sourceClip.id,
        start,
        duration: sourceClip.duration,
        end,
        maxDuration,
        copyIndex: i,
      });
    }
    const idResult = nextIdFor(sourceClip.id, i - 1);
    if (idResult.error) return idResult.error;

    const copy = cloneValue(sourceClip);
    copy.id = idResult.id;
    copy.start = start;
    copy.duration = sourceClip.duration;
    addedEntries.push({ clip: copy, trackId: track.id, sourceId: sourceClip.id });
    placements.push({
      id: idResult.id,
      sourceId: sourceClip.id,
      trackId: track.id,
      start,
      duration: sourceClip.duration,
      desiredStart,
      pushed: start > desiredStart + EPS,
      copyIndex: i,
    });
    occupied.push({ id: idResult.id, start, duration: sourceClip.duration });
    cursorEnd = end;
  }

  const nextTracks = norm.tracks.map((t, index) => (
    index === trackIndex
      ? { ...t, clips: [...t.clips, ...addedEntries.map((entry) => entry.clip)] }
      : t
  ));

  return {
    ok: true,
    version: CLIP_PLACEMENT_VERSION,
    timeline: buildOutputTimeline(norm, nextTracks),
    added: addedEntries.map(({ clip, trackId }) => ({ ...cloneValue(clip), trackId })),
    placements,
    undo: {
      type: 'remove-clips',
      clipIds: addedEntries.map((entry) => entry.clip.id),
      restoreSelectionId: sourceClip.id,
    },
  };
}

export function createClipClipboard(timeline, clipIds, options = {}) {
  const norm = readTimeline(timeline);
  const opts = isObj(options) ? options : {};
  const rawIds = Array.isArray(clipIds) ? clipIds : (clipIds === undefined || clipIds === null ? [] : [clipIds]);
  if (rawIds.length === 0) {
    return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'clipIds' });
  }
  const uniqueIds = [];
  const seen = new Set();
  for (const id of rawIds) {
    if (id === null || id === undefined || id === '') {
      return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'clipIds', value: id });
    }
    const key = String(id);
    if (!seen.has(key)) {
      seen.add(key);
      uniqueIds.push(id);
    }
  }

  const selected = [];
  for (const id of uniqueIds) {
    const found = findClip(norm, id);
    if (!found) {
      const code = rawClipExists(timeline, id)
        ? PASTE_FAILURE_CODES.INVALID_INPUT
        : PASTE_FAILURE_CODES.CLIP_NOT_FOUND;
      return failure(code, { field: 'clipIds', clipId: id });
    }
    selected.push(found);
  }

  const baseStart = round(Math.min(...selected.map((entry) => entry.clip.start)));
  const baseTrackIndex = Math.min(...selected.map((entry) => entry.trackIndex));
  const baseTrackId = norm.tracks[baseTrackIndex].id;
  const sorted = [...selected].sort((a, b) => (
    a.clip.start - b.clip.start || String(a.clip.id).localeCompare(String(b.clip.id))
  ));

  let originPlayhead = null;
  if (opts.playhead !== undefined && opts.playhead !== null) {
    if (!isNum(opts.playhead) || opts.playhead < 0) {
      return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'playhead', value: opts.playhead });
    }
    originPlayhead = round(opts.playhead);
  }

  const clipboard = {
    kind: CLIPBOARD_KIND,
    version: CLIP_PLACEMENT_VERSION,
    baseStart,
    baseTrackId,
    originPlayhead,
    clips: sorted.map(({ clip, track }) => {
      const data = cloneValue(clip);
      delete data.id;
      delete data.start;
      delete data.duration;
      delete data.trackId;
      return {
        sourceId: clip.id,
        sourceTrackId: track.id,
        startOffset: round(clip.start - baseStart),
        duration: clip.duration,
        data,
      };
    }),
  };

  return { ok: true, version: CLIP_PLACEMENT_VERSION, clipboard };
}

function normalizeClipboard(input) {
  if (input === null || input === undefined) {
    return failure(PASTE_FAILURE_CODES.EMPTY_CLIPBOARD, { field: 'clipboard' });
  }
  let items;
  let mode = 'absolute';
  let baseStart = null;
  let baseTrackId = null;
  let originPlayhead = null;

  if (Array.isArray(input)) {
    items = input;
  } else if (isObj(input)) {
    if (!Array.isArray(input.clips)) {
      return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'clipboard.clips' });
    }
    items = input.clips;
    if (items.length === 0) {
      return failure(PASTE_FAILURE_CODES.EMPTY_CLIPBOARD, { field: 'clipboard.clips' });
    }
    if (input.baseStart !== undefined && input.baseStart !== null) {
      if (!isNum(input.baseStart) || input.baseStart < 0) {
        return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'clipboard.baseStart', value: input.baseStart });
      }
      baseStart = round(input.baseStart);
    }
    if (input.baseTrackId !== undefined && input.baseTrackId !== null) {
      if (!idValid(input.baseTrackId)) {
        return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'clipboard.baseTrackId' });
      }
      baseTrackId = input.baseTrackId;
    }
    if (input.originPlayhead !== undefined && input.originPlayhead !== null) {
      if (!isNum(input.originPlayhead) || input.originPlayhead < 0) {
        return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'clipboard.originPlayhead', value: input.originPlayhead });
      }
      originPlayhead = round(input.originPlayhead);
    }
    const usesOffset = input.kind === CLIPBOARD_KIND || items.some(
      (item) => isObj(item) && Object.prototype.hasOwnProperty.call(item, 'startOffset'),
    );
    mode = usesOffset ? 'offset' : 'absolute';
  } else {
    return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'clipboard' });
  }

  if (!Array.isArray(items) || items.length === 0) {
    return failure(PASTE_FAILURE_CODES.EMPTY_CLIPBOARD, { field: 'clipboard.clips' });
  }

  const parsed = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!isObj(item)) {
      return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: `clipboard.clips[${i}]` });
    }
    const sourceId = item.sourceId ?? item.id;
    if (!idValid(sourceId)) {
      return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: `clipboard.clips[${i}].sourceId` });
    }
    if (!isNum(item.duration) || item.duration <= 0) {
      return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: `clipboard.clips[${i}].duration`, value: item.duration });
    }
    let startOffset = null;
    let rawStart = null;
    if (mode === 'offset') {
      if (!isNum(item.startOffset) || item.startOffset < 0) {
        return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: `clipboard.clips[${i}].startOffset`, value: item.startOffset });
      }
      startOffset = round(item.startOffset);
    } else {
      if (!isNum(item.start) || item.start < 0) {
        return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: `clipboard.clips[${i}].start`, value: item.start });
      }
      rawStart = round(item.start);
    }

    let data;
    if (mode === 'offset' && item.data !== undefined) {
      if (!isObj(item.data)) {
        return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: `clipboard.clips[${i}].data` });
      }
      data = cloneValue(item.data);
    } else {
      data = cloneValue(item);
      delete data.id;
      delete data.sourceId;
      delete data.start;
      delete data.duration;
      delete data.startOffset;
      delete data.trackId;
      delete data.sourceTrackId;
    }
    parsed.push({
      sourceId,
      sourceTrackId: item.sourceTrackId ?? item.trackId ?? null,
      startOffset,
      rawStart,
      duration: round(item.duration),
      data,
    });
  }

  if (mode === 'absolute') {
    const minStart = round(Math.min(...parsed.map((item) => item.rawStart)));
    if (baseStart === null) baseStart = minStart;
    for (const item of parsed) {
      item.startOffset = round(item.rawStart - baseStart);
      if (item.startOffset < 0) {
        return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'clipboard.baseStart' });
      }
    }
  } else if (baseStart === null) {
    baseStart = 0;
  }

  const clips = parsed
    .map((item) => ({
      sourceId: item.sourceId,
      sourceTrackId: item.sourceTrackId,
      startOffset: item.startOffset,
      duration: item.duration,
      data: item.data,
    }))
    .sort((a, b) => a.startOffset - b.startOffset || String(a.sourceId).localeCompare(String(b.sourceId)));

  return {
    ok: true,
    clipboard: {
      kind: CLIPBOARD_KIND,
      version: CLIP_PLACEMENT_VERSION,
      baseStart,
      baseTrackId,
      originPlayhead,
      clips,
    },
  };
}

function resolveTargetTrack(norm, clipboard, options) {
  if (options.targetTrackIndex !== undefined) {
    const idx = options.targetTrackIndex;
    if (!Number.isInteger(idx) || idx < 0 || idx >= norm.tracks.length) {
      return { error: failure(PASTE_FAILURE_CODES.OUT_OF_RANGE, { field: 'targetTrackIndex', value: idx }) };
    }
    return { track: norm.tracks[idx], trackIndex: idx };
  }
  if (options.targetTrackId !== undefined) {
    const key = String(options.targetTrackId);
    const idx = norm.tracks.findIndex((track) => String(track.id) === key);
    if (idx < 0) {
      return { error: failure(PASTE_FAILURE_CODES.TRACK_NOT_FOUND, { field: 'targetTrackId', value: options.targetTrackId }) };
    }
    return { track: norm.tracks[idx], trackIndex: idx };
  }
  if (clipboard.baseTrackId !== null && clipboard.baseTrackId !== undefined) {
    const key = String(clipboard.baseTrackId);
    const idx = norm.tracks.findIndex((track) => String(track.id) === key);
    if (idx < 0) {
      return { error: failure(PASTE_FAILURE_CODES.TRACK_NOT_FOUND, { field: 'baseTrackId', value: clipboard.baseTrackId }) };
    }
    return { track: norm.tracks[idx], trackIndex: idx };
  }
  if (norm.tracks.length === 0) {
    return { error: failure(PASTE_FAILURE_CODES.TRACK_NOT_FOUND, { field: 'tracks' }) };
  }
  return { track: norm.tracks[0], trackIndex: 0 };
}

export function pasteClipsAtPlayhead(timeline, clipboardInput, options = {}) {
  const opts = isObj(options) ? options : {};
  const norm = readTimeline(timeline);
  const clipResult = normalizeClipboard(clipboardInput);
  if (!clipResult.ok) return clipResult;
  const clipboard = clipResult.clipboard;

  const playhead = opts.playhead ?? clipboard.originPlayhead;
  if (!isNum(playhead)) {
    return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'playhead', value: playhead });
  }
  if (playhead < 0) {
    return failure(PASTE_FAILURE_CODES.OUT_OF_RANGE, { field: 'playhead', value: playhead });
  }

  const target = resolveTargetTrack(norm, clipboard, opts);
  if (target.error) return target.error;
  const { track, trackIndex } = target;

  const trackReasons = [];
  if (track.locked) trackReasons.push({ code: PASTE_FAILURE_CODES.TRACK_LOCKED, trackId: track.id });
  if (track.hidden) trackReasons.push({ code: PASTE_FAILURE_CODES.TRACK_HIDDEN, trackId: track.id });
  if (trackReasons.length) return failureFromReasons(trackReasons);

  const maxCheck = resolveMaxDuration(norm, opts);
  if (maxCheck.error) return maxCheck.error;
  const maxDuration = maxCheck.value;

  const candidates = clipboard.clips.map((item, index) => {
    const start = round(playhead + item.startOffset);
    const duration = item.duration;
    return {
      index,
      sourceId: item.sourceId,
      data: item.data,
      start,
      duration,
      end: round(start + duration),
      startOffset: item.startOffset,
    };
  });

  const reasons = [];
  if (maxDuration !== null) {
    for (const cand of candidates) {
      if (cand.start < 0 || cand.end > maxDuration + EPS) {
        reasons.push({
          code: PASTE_FAILURE_CODES.OUT_OF_RANGE,
          field: 'maxDuration',
          trackId: track.id,
          clipId: cand.sourceId,
          start: cand.start,
          duration: cand.duration,
          end: cand.end,
          maxDuration,
        });
      }
    }
  }

  for (const cand of candidates) {
    for (const existing of track.clips) {
      if (overlaps(cand.start, cand.duration, existing.start, existing.duration)) {
        reasons.push({
          code: PASTE_FAILURE_CODES.OVERLAP,
          trackId: track.id,
          clipId: cand.sourceId,
          conflictClipId: existing.id,
          start: cand.start,
          duration: cand.duration,
          conflictStart: existing.start,
          conflictDuration: existing.duration,
        });
      }
    }
  }
  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      const a = candidates[i];
      const b = candidates[j];
      if (overlaps(a.start, a.duration, b.start, b.duration)) {
        reasons.push({
          code: PASTE_FAILURE_CODES.OVERLAP,
          trackId: track.id,
          clipId: a.sourceId,
          conflictClipId: b.sourceId,
          start: a.start,
          duration: a.duration,
          conflictStart: b.start,
          conflictDuration: b.duration,
        });
      }
    }
  }
  if (reasons.length) return failureFromReasons(reasons);

  const nextIdFor = generateIdFactory(opts)(norm.tracks);
  const addedEntries = [];
  const placements = [];
  for (const cand of candidates) {
    const idResult = nextIdFor(cand.sourceId, cand.index);
    if (idResult.error) return idResult.error;
    const clip = cloneValue(cand.data);
    clip.id = idResult.id;
    clip.start = cand.start;
    clip.duration = cand.duration;
    addedEntries.push({ clip, trackId: track.id, sourceId: cand.sourceId });
    placements.push({
      id: idResult.id,
      sourceId: cand.sourceId,
      trackId: track.id,
      start: cand.start,
      duration: cand.duration,
      startOffset: cand.startOffset,
    });
  }

  const nextTracks = norm.tracks.map((t, index) => (
    index === trackIndex
      ? { ...t, clips: [...t.clips, ...addedEntries.map((entry) => entry.clip)] }
      : t
  ));

  return {
    ok: true,
    version: CLIP_PLACEMENT_VERSION,
    timeline: buildOutputTimeline(norm, nextTracks),
    added: addedEntries.map(({ clip, trackId }) => ({ ...cloneValue(clip), trackId })),
    placements,
    undo: {
      type: 'remove-clips',
      clipIds: addedEntries.map((entry) => entry.clip.id),
    },
  };
}

export function serializeClipPlacementClipboard(clipboard) {
  const normalized = normalizeClipboard(clipboard);
  if (!normalized.ok) throw new TypeError(`invalid clipboard: ${normalized.code}`);
  return JSON.stringify(normalized.clipboard);
}

export function deserializeClipPlacementClipboard(json) {
  if (typeof json !== 'string') {
    return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'clipboardJson' });
  }
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'clipboardJson' });
  }
  const normalized = normalizeClipboard(parsed);
  if (!normalized.ok) return normalized;
  return { ok: true, version: CLIP_PLACEMENT_VERSION, clipboard: normalized.clipboard };
}

function commandParams(command) {
  const params = isObj(command.params) ? { ...command, ...command.params } : command;
  if (isObj(params.options)) {
    for (const [key, value] of Object.entries(params.options)) {
      if (params[key] === undefined) params[key] = value;
    }
  }
  return params;
}

function normalizeOp(op) {
  if (op === 'clip.duplicate' || op === 'timeline.clip.duplicate') return 'duplicate';
  if (op === 'clip.copy' || op === 'timeline.clip.copy') return 'copy';
  if (op === 'clip.paste' || op === 'timeline.clip.paste') return 'paste';
  return null;
}

export function executeClipPlacementCommand(timeline, command) {
  if (!isObj(command)) {
    return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'command' });
  }
  const params = commandParams(command);
  const op = normalizeOp(params.op ?? params.type);
  if (!op) {
    return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'op', value: params.op ?? params.type });
  }

  if (op === 'duplicate') {
    return duplicateClipOnTrack(timeline, params.clipId, {
      gap: params.gap,
      keepGap: params.keepGap,
      count: params.count,
      maxDuration: params.maxDuration,
      idGenerator: params.idGenerator,
    });
  }

  if (op === 'copy') {
    const clipIds = params.clipIds ?? params.selectedIds ?? params.clipId;
    const result = createClipClipboard(timeline, clipIds, { playhead: params.playhead });
    if (!result.ok) return result;
    const out = { ...result };
    if (params.serialize) out.clipboardJson = serializeClipPlacementClipboard(result.clipboard);
    return out;
  }

  let clipboard = params.clipboard;
  if (params.clipboardJson !== undefined) {
    const parsed = deserializeClipPlacementClipboard(params.clipboardJson);
    if (!parsed.ok) return parsed;
    clipboard = parsed.clipboard;
  }
  return pasteClipsAtPlayhead(timeline, clipboard, {
    targetTrackId: params.targetTrackId,
    targetTrackIndex: params.targetTrackIndex,
    playhead: params.playhead,
    maxDuration: params.maxDuration,
    idGenerator: params.idGenerator,
  });
}

export function runClipPlacementRecipe(timeline, recipe) {
  const steps = Array.isArray(recipe) ? recipe : (isObj(recipe) && Array.isArray(recipe.steps) ? recipe.steps : null);
  if (!steps) {
    return failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'recipe' });
  }
  let currentTimeline = timeline;
  let lastClipboard = null;
  const clipboards = new Map();
  const results = [];

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (!isObj(step)) {
      return {
        ...failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: `steps[${i}]` }),
        step: i,
        results,
        timeline: currentTimeline,
      };
    }
    const command = commandParams(step);
    const op = normalizeOp(command.op ?? command.type);
    if (op === 'paste' && command.clipboard === undefined && command.clipboardJson === undefined) {
      const fromName = command.clipboardFrom;
      if (fromName !== undefined) {
        if (!clipboards.has(fromName)) {
          return {
            ...failure(PASTE_FAILURE_CODES.INVALID_INPUT, { field: 'clipboardFrom', value: fromName }),
            step: i,
            results,
            timeline: currentTimeline,
          };
        }
        command.clipboard = clipboards.get(fromName);
      } else if (lastClipboard) {
        command.clipboard = lastClipboard;
      }
    }

    const result = executeClipPlacementCommand(currentTimeline, command);
    results.push(result);
    if (!result.ok) {
      return {
        ...result,
        step: i,
        results,
        timeline: currentTimeline,
      };
    }
    if (op === 'copy') {
      lastClipboard = result.clipboard;
      if (command.as !== undefined) clipboards.set(command.as, result.clipboard);
    }
    if (result.timeline !== undefined) currentTimeline = result.timeline;
  }

  return {
    ok: true,
    version: CLIP_PLACEMENT_VERSION,
    timeline: currentTimeline,
    results,
    clipboard: lastClipboard,
  };
}
