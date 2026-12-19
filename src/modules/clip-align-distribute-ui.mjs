// Pure multi-select align/distribute state for the MontaCut timeline.
// No DOM access. Clip shape: { id, trackId, start, duration, ...extra }.
const EPS = 1e-6;
const STATE_VERSION = 1;
const ALIGN_MODES = ['start', 'end', 'center'];
const REFERENCES = ['first', 'last', 'playhead', 'selection-start', 'selection-end'];

const endOf = (clip) => clip.start + clip.duration;

function normalizeClips(clips) {
  if (!Array.isArray(clips) || clips.length === 0) throw new Error('clips must be a non-empty array');
  const seen = new Set();
  return clips.map((clip, i) => {
    if (!clip || typeof clip.id !== 'string' || !clip.id) throw new Error(`clip[${i}] missing id`);
    if (seen.has(clip.id)) throw new Error(`duplicate clip id: ${clip.id}`);
    seen.add(clip.id);
    if (typeof clip.trackId !== 'string' || !clip.trackId) throw new Error(`clip[${i}] missing trackId`);
    if (!Number.isFinite(clip.start)) throw new Error(`clip[${i}] invalid start`);
    if (!Number.isFinite(clip.duration) || clip.duration < 0) throw new Error(`clip[${i}] invalid duration`);
    return { id: clip.id, trackId: clip.trackId, start: clip.start, duration: clip.duration };
  });
}

function normalizeRange(range) {
  if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end < range.start) {
    throw new Error('range must be { start, end } with end >= start');
  }
  return { start: range.start, end: range.end };
}

function bounds(clips) {
  let start = Infinity, end = -Infinity;
  for (const c of clips) { start = Math.min(start, c.start); end = Math.max(end, endOf(c)); }
  return { start, end };
}

const byStart = (a, b) => a.start - b.start || a.id.localeCompare(b.id);

function findOverlaps(clips, moves) {
  const nextStart = new Map(moves.map((m) => [m.id, m.to]));
  const tracks = new Map();
  for (const c of clips) {
    const start = nextStart.get(c.id) ?? c.start;
    if (!tracks.has(c.trackId)) tracks.set(c.trackId, []);
    tracks.get(c.trackId).push({ id: c.id, start, end: start + c.duration });
  }
  const overlaps = [];
  for (const [trackId, items] of tracks) {
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        const amount = Math.min(a.end, b.end) - Math.max(a.start, b.start);
        if (amount > EPS) overlaps.push({ trackId, a: a.id, b: b.id, amount });
      }
    }
  }
  return overlaps;
}

function finalize(type, clips, moves, overlaps, overlapPolicy, extra = {}) {
  if (!['reject', 'warn'].includes(overlapPolicy)) throw new Error('overlap must be "reject" or "warn"');
  const warnings = overlaps.map((o) => ({ code: 'overlap', ...o }));
  if (moves.some((m) => m.to < -EPS)) warnings.push({ code: 'negative-start' });
  const accepted = !(overlaps.length > 0 && overlapPolicy === 'reject');
  return {
    type, ...extra, moves, overlaps, warnings, accepted,
    undo: { clips: moves.map((m) => ({ id: m.id, start: m.from })) },
  };
}

export function computeAlign(input = {}) {
  const { clips: raw, mode = 'start', reference = 'first', playhead, range, overlap = 'reject' } = input;
  const clips = normalizeClips(raw);
  if (!ALIGN_MODES.includes(mode)) throw new Error(`unknown align mode: ${mode}`);
  if (!REFERENCES.includes(reference)) throw new Error(`unknown reference: ${reference}`);

  const ordered = [...clips].sort(byStart);
  const first = ordered[0];
  const last = ordered.reduce((max, c) => (endOf(c) > endOf(max) ? c : max), ordered[0]);
  let anchor;
  if (reference === 'playhead') {
    if (!Number.isFinite(playhead)) throw new Error('playhead reference needs numeric playhead');
    anchor = playhead;
  } else if (reference === 'selection-start' || reference === 'selection-end') {
    const r = normalizeRange(range ?? bounds(clips));
    anchor = reference === 'selection-start' ? r.start : r.end;
  } else {
    const refClip = reference === 'first' ? first : last;
    anchor = mode === 'start' ? refClip.start
      : mode === 'end' ? endOf(refClip)
      : refClip.start + refClip.duration / 2;
  }

  const moves = clips.map((c) => {
    const to = mode === 'start' ? anchor
      : mode === 'end' ? anchor - c.duration
      : anchor - c.duration / 2;
    return { id: c.id, trackId: c.trackId, from: c.start, to, delta: to - c.start };
  });
  const overlaps = findOverlaps(clips, moves);
  return finalize('align', clips, moves, overlaps, overlap, { mode, reference, anchor });
}

export function computeDistribute(input = {}) {
  const { clips: raw, mode = 'equal', gap, range, overlap = 'reject' } = input;
  const clips = normalizeClips(raw);
  if (!['equal', 'fixed'].includes(mode)) throw new Error(`unknown distribute mode: ${mode}`);
  const ordered = [...clips].sort(byStart);
  const r = normalizeRange(range ?? bounds(clips));
  const n = ordered.length;
  let step = 0;
  let overflowBy = 0;
  let noop = false;

  if (mode === 'fixed') {
    if (!Number.isFinite(gap) || gap < 0) throw new Error('fixed mode needs non-negative numeric gap');
    step = gap;
    if (n < 2) noop = true;
  } else if (n <= 2) {
    noop = true;
  } else {
    const totalDuration = ordered.reduce((sum, c) => sum + c.duration, 0);
    const span = r.end - r.start;
    step = (span - totalDuration) / (n - 1);
    if (step < 0) { step = 0; overflowBy = totalDuration - span; }
  }

  let cursor = r.start;
  const moves = ordered.map((c) => {
    const to = noop ? c.start : cursor;
    cursor += c.duration + step;
    return { id: c.id, trackId: c.trackId, from: c.start, to, delta: to - c.start };
  });
  if (!noop) {
    const lastEnd = moves[moves.length - 1].to + ordered[ordered.length - 1].duration;
    if (lastEnd > r.end + EPS) overflowBy = Math.max(overflowBy, lastEnd - r.end);
  }

  const overlaps = findOverlaps(clips, moves);
  const result = finalize('distribute', clips, moves, overlaps, overlap, {
    mode, gap: mode === 'fixed' ? gap : step, range: r, noop,
    ...(overflowBy > EPS ? { overflowBy } : {}),
  });
  if (overflowBy > EPS) result.warnings.push({ code: 'overflow', overflowBy });
  if (noop) result.warnings.push({ code: 'too-few-clips' });
  return result;
}

export function applyMoves(clips, result) {
  if (!Array.isArray(clips)) throw new Error('clips must be an array');
  if (!result || !Array.isArray(result.moves)) throw new Error('invalid result');
  const starts = new Map(result.moves.map((m) => [m.id, m.to]));
  for (const id of starts.keys()) {
    if (!clips.some((c) => c.id === id)) throw new Error(`unknown move clip: ${id}`);
  }
  return clips.map((c) => (starts.has(c.id) ? { ...c, start: starts.get(c.id) } : c));
}

export function applyUndo(clips, undo) {
  if (!Array.isArray(clips)) throw new Error('clips must be an array');
  if (!undo || !Array.isArray(undo.clips)) throw new Error('invalid undo');
  const starts = new Map(undo.clips.map((m) => [m.id, m.start]));
  for (const id of starts.keys()) {
    if (!clips.some((c) => c.id === id)) throw new Error(`unknown undo clip: ${id}`);
  }
  return clips.map((c) => (starts.has(c.id) ? { ...c, start: starts.get(c.id) } : c));
}

export function serializeState(state) {
  if (!state || typeof state !== 'object') throw new Error('state must be an object');
  const clips = normalizeClips(state.clips);
  const ids = new Set(clips.map((c) => c.id));
  const selectedIds = Array.isArray(state.selectedIds) ? state.selectedIds : [];
  for (const id of selectedIds) if (!ids.has(id)) throw new Error(`unknown selected clip: ${id}`);
  const payload = {
    version: STATE_VERSION,
    clips,
    selectedIds: [...selectedIds],
    playhead: Number.isFinite(state.playhead) ? state.playhead : 0,
    range: state.range ? normalizeRange(state.range) : null,
  };
  return JSON.stringify(payload);
}

export function deserializeState(text) {
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  if (!data || data.version !== STATE_VERSION) throw new Error('unsupported state version');
  const clips = normalizeClips(data.clips);
  const ids = new Set(clips.map((c) => c.id));
  const selectedIds = Array.isArray(data.selectedIds) ? data.selectedIds : [];
  for (const id of selectedIds) if (!ids.has(id)) throw new Error(`unknown selected clip: ${id}`);
  return {
    clips,
    selectedIds: [...selectedIds],
    playhead: Number.isFinite(data.playhead) ? data.playhead : 0,
    range: data.range ? normalizeRange(data.range) : null,
  };
}

export function runRecipe(state, recipe) {
  if (!recipe || typeof recipe !== 'object') throw new Error('recipe must be an object');
  const clips = normalizeClips(state.clips);
  const selectedIds = Array.isArray(state.selectedIds) ? state.selectedIds : [];
  const selected = selectedIds.length === 0 ? clips : selectedIds.map((id) => {
    const clip = clips.find((c) => c.id === id);
    if (!clip) throw new Error(`unknown selected clip: ${id}`);
    return clip;
  });
  const playhead = recipe.playhead ?? state.playhead;
  const range = recipe.range ?? state.range;
  let result;
  if (recipe.action === 'align') {
    result = computeAlign({ clips: selected, mode: recipe.mode, reference: recipe.reference, playhead, range, overlap: recipe.overlap });
  } else if (recipe.action === 'distribute') {
    result = computeDistribute({ clips: selected, mode: recipe.mode, gap: recipe.gap, range, overlap: recipe.overlap });
  } else {
    throw new Error(`unknown recipe action: ${recipe.action}`);
  }
  const nextClips = result.accepted ? applyMoves(state.clips, result) : state.clips;
  return { state: { ...state, clips: nextClips }, result, applied: result.accepted };
}
