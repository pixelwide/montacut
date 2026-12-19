// Pure, DOM-free gap detection and gap-close planning for multi-track timelines.
// Times use the host timeline's unit. All state transitions are immutable.

const EPS = 1e-6;
const VERSION = 1;
const round = (n) => Math.round(n * 1e6) / 1e6;
const keyOf = (trackId, clipId) => `${trackId}\0${clipId}`;
const fail = (code, message, extra = {}) => ({ ok: false, code, reasons: [{ code, message, ...extra }] });
const minOf = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);

export function normalizeTimeline(timeline) {
  const tracks = Array.isArray(timeline?.tracks) ? timeline.tracks : [];
  return {
    tracks: tracks.map((track, ti) => {
      const id = String(track?.id ?? `track-${ti}`);
      const clips = (Array.isArray(track?.clips) ? track.clips : [])
        .map((clip, ci) => {
          const start = Number(clip?.start);
          const duration = Number(clip?.duration);
          return {
            id: String(clip?.id ?? `${id}-clip-${ci}`),
            start: Number.isFinite(start) ? Math.max(0, round(start)) : 0,
            duration: Number.isFinite(duration) ? Math.max(0, round(duration)) : 0,
          };
        })
        .filter((clip) => clip.duration > 0)
        .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
      return { id, locked: Boolean(track?.locked), clips };
    }),
  };
}

export function detectGaps(timeline, options = {}) {
  const tl = normalizeTimeline(timeline);
  const minGapLength = minOf(options.minGapLength);
  const includeLeading = options.includeLeading !== false;
  const includeLocked = options.includeLocked === true;
  const gaps = [];
  tl.tracks.forEach((track, trackIndex) => {
    if (track.locked && !includeLocked) return;
    let cursor = 0;
    let afterClipId = null;
    for (const clip of track.clips) {
      const gapStart = round(cursor);
      const gapEnd = round(clip.start);
      const length = round(gapEnd - gapStart);
      const isLeading = afterClipId === null;
      if ((includeLeading || !isLeading) && length > 0 && length + EPS >= minGapLength) {
        gaps.push({
          id: `${track.id}:${gapStart}-${gapEnd}`, trackId: track.id, trackIndex,
          start: gapStart, end: gapEnd, length, afterClipId, beforeClipId: clip.id,
        });
      }
      cursor = Math.max(cursor, round(clip.start + clip.duration));
      afterClipId = clip.id;
    }
  });
  return gaps.sort((a, b) => a.start - b.start || a.trackIndex - b.trackIndex || a.end - b.end);
}

export function createGapCloseState(timeline, options = {}) {
  const opts = {
    minGapLength: minOf(options.minGapLength),
    includeLeading: options.includeLeading !== false,
    syncOtherTracks: options.syncOtherTracks !== false,
  };
  const normalized = normalizeTimeline(timeline);
  return {
    version: VERSION, timeline: normalized, options: opts,
    gaps: detectGaps(normalized, opts), selectedGapId: null, history: [],
  };
}
const refresh = (state) => ({ ...state, gaps: detectGaps(state.timeline, state.options) });

export function selectGap(state, gapId) {
  if (gapId == null) return { ...state, selectedGapId: null };
  const gap = state.gaps.find((g) => g.id === gapId);
  if (!gap) {
    const err = new Error(`Gap not found: ${gapId}`);
    err.code = 'GAP_NOT_FOUND';
    throw err;
  }
  return { ...state, selectedGapId: gap.id };
}

function findOverlaps(timeline, moves) {
  const moveMap = new Map(moves.map((m) => [keyOf(m.trackId, m.clipId), m]));
  const movedTracks = new Set(moves.map((m) => m.trackId));
  const reasons = [];
  for (const track of timeline.tracks) {
    if (!movedTracks.has(track.id)) continue;
    const intervals = track.clips
      .map((clip) => {
        const m = moveMap.get(keyOf(track.id, clip.id));
        return {
          clipId: clip.id,
          start: m ? m.to.start : clip.start,
          end: m ? m.to.end : round(clip.start + clip.duration),
        };
      })
      .sort((a, b) => a.start - b.start || a.clipId.localeCompare(b.clipId));
    for (let i = 1; i < intervals.length; i += 1) {
      const prev = intervals[i - 1];
      const cur = intervals[i];
      const overlap = round(Math.min(prev.end, cur.end) - Math.max(prev.start, cur.start));
      if (overlap > EPS) {
        reasons.push({
          code: 'OVERLAP',
          message: `Clip ${cur.clipId} overlaps ${prev.clipId} on track ${track.id} by ${overlap}`,
          trackId: track.id, clipId: cur.clipId, conflictClipId: prev.clipId, overlap,
        });
      }
    }
  }
  return reasons;
}

export function planCloseGap(state, options = {}) {
  const gapId = options.gapId ?? state.selectedGapId;
  if (!gapId) return fail('NO_GAP_SELECTED', 'No gap selected');
  const gap = state.gaps.find((g) => g.id === gapId);
  if (!gap) return fail('GAP_NOT_FOUND', `Gap not found: ${gapId}`, { gapId });
  const track = state.timeline.tracks.find((t) => t.id === gap.trackId);
  if (!track) return fail('TRACK_NOT_FOUND', `Track not found: ${gap.trackId}`, { gapId, trackId: gap.trackId });
  if (track.locked) return fail('GAP_LOCKED', `Track is locked: ${gap.trackId}`, { gapId, trackId: gap.trackId });
  if (!(gap.length > 0)) return fail('INVALID_GAP', 'Gap length must be positive', { gapId });
  const syncOtherTracks = options.syncOtherTracks ?? state.options.syncOtherTracks;
  const delta = round(-gap.length);
  const moves = [];
  for (const t of state.timeline.tracks) {
    const isTarget = t.id === gap.trackId;
    if (!isTarget && (!syncOtherTracks || t.locked)) continue;
    for (const clip of t.clips) {
      if (clip.start < gap.end - EPS) continue;
      const toStart = round(clip.start + delta);
      const toEnd = round(clip.start + clip.duration + delta);
      if (toStart < -EPS) {
        return fail('NEGATIVE_TIME', `Clip would move before 0: ${clip.id}`, { gapId, trackId: t.id, clipId: clip.id });
      }
      moves.push({
        trackId: t.id, clipId: clip.id, delta,
        from: { start: clip.start, end: round(clip.start + clip.duration) },
        to: { start: toStart, end: toEnd },
      });
    }
  }
  const conflicts = findOverlaps(state.timeline, moves);
  if (conflicts.length > 0) return { ok: false, code: 'OVERLAP', gapId, reasons: conflicts, gap, delta, syncOtherTracks };
  const inverse = {
    kind: 'close-gap', gapId, delta: round(gap.length),
    moves: moves.map((m) => ({
      trackId: m.trackId, clipId: m.clipId, delta: round(-m.delta),
      from: { ...m.to }, to: { ...m.from },
    })),
  };
  return {
    ok: true, gapId, gap, delta, syncOtherTracks, moves,
    affectedTrackIds: [...new Set(moves.map((m) => m.trackId))],
    inverse,
  };
}

function shiftClips(state, entries) {
  const deltas = new Map(entries.map((m) => [keyOf(m.trackId, m.clipId), m.delta]));
  return {
    tracks: state.timeline.tracks.map((track) => ({
      ...track,
      clips: track.clips
        .map((clip) => {
          const d = deltas.get(keyOf(track.id, clip.id));
          return d === undefined ? clip : { ...clip, start: round(clip.start + d) };
        })
        .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id)),
    })),
  };
}

export function applyClosePlan(state, plan) {
  if (!plan?.ok) {
    const err = new Error(`Cannot apply rejected plan: ${plan?.code ?? 'UNKNOWN'}`);
    err.code = plan?.code ?? 'INVALID_PLAN';
    throw err;
  }
  return refresh({
    ...state, timeline: shiftClips(state, plan.moves),
    selectedGapId: null, history: [...state.history, plan.inverse],
  });
}

export function closeGap(state, options = {}) {
  const plan = planCloseGap(state, options);
  return plan.ok ? { state: applyClosePlan(state, plan), plan } : { state, plan };
}

export function undoLastClose(state) {
  if (state.history.length === 0) return { state, undone: null };
  const entry = state.history[state.history.length - 1];
  const next = refresh({
    ...state, timeline: shiftClips(state, entry.moves),
    selectedGapId: null, history: state.history.slice(0, -1),
  });
  return { state: next, undone: entry };
}

export function serializeState(state) {
  return JSON.stringify({
    version: VERSION, timeline: state.timeline, options: state.options,
    gaps: state.gaps, selectedGapId: state.selectedGapId, history: state.history,
  });
}

export function deserializeState(input) {
  const raw = typeof input === 'string' ? JSON.parse(input) : input;
  if (!raw || raw.version !== VERSION) {
    const err = new Error(`Unsupported state version: ${raw?.version}`);
    err.code = 'INVALID_STATE';
    throw err;
  }
  const base = createGapCloseState(raw.timeline, raw.options);
  const selectedGapId = raw.selectedGapId && base.gaps.some((g) => g.id === raw.selectedGapId)
    ? raw.selectedGapId : null;
  return { ...base, selectedGapId, history: Array.isArray(raw.history) ? raw.history : [] };
}

// DOM-free command runner for AI recipes: detect | select | planClose | close | undo
export function runGapCommand(state, command = {}) {
  switch (command.type) {
    case 'detect':
      return { state, result: state.gaps };
    case 'select': {
      const next = selectGap(state, command.gapId ?? null);
      return { state: next, result: next.gaps.find((g) => g.id === next.selectedGapId) ?? null };
    }
    case 'planClose':
      return { state, result: planCloseGap(state, command) };
    case 'close': {
      const { state: next, plan } = closeGap(state, command);
      return { state: next, result: plan };
    }
    case 'undo': {
      const { state: next, undone } = undoLastClose(state);
      return { state: next, result: undone };
    }
    default: {
      const err = new Error(`Unknown command: ${command.type}`);
      err.code = 'UNKNOWN_COMMAND';
      throw err;
    }
  }
}
