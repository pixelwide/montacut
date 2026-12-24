// MontaCut drag-select / multi-selection edit recipe core (DOM-free, I/O-free).
// The same recipe JSON is accepted by POST /api/selection/edit so AI recipes
// can select, move, delete, toggle (V) and duplicate a multi-clip selection.

export const DRAG_SELECT_EDIT_VERSION = 1;
export const SELECTION_EDIT_OPS = Object.freeze([
  'select',
  'move',
  'delete',
  'toggle',
  'duplicate',
]);
export const SELECTION_EDIT_API = Object.freeze({
  version: DRAG_SELECT_EDIT_VERSION,
  endpoint: '/api/selection/edit',
  ops: SELECTION_EDIT_OPS,
  recipeSchema: 'montacut.selection_edit_recipe.v1',
  commands: Object.freeze({
    select: 'SessionViewIntent::SelectClips',
    move: 'ManualCommand::MoveClips',
    delete: 'ManualCommand::RangeDelete',
    toggle: 'ManualCommand::SetClipEnabled',
    duplicate: 'ManualCommand::DuplicateClips',
  }),
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isInt = (v) => isNum(v) && Math.abs(v - Math.round(v)) < 1e-9;
const fail = (msg) => {
  throw new RangeError(msg);
};
const clone = (v) => JSON.parse(JSON.stringify(v));

function idList(value, label = 'clip_ids') {
  if (!Array.isArray(value)) fail(`${label} must be an array`);
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    if (typeof raw !== 'string' || raw.length === 0) {
      fail(`${label} must contain non-empty string ids`);
    }
    if (seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
  }
  return out;
}

function normalizeOperation(op) {
  if (typeof op === 'string') {
    if (!SELECTION_EDIT_OPS.includes(op)) fail(`unknown op: ${op}`);
    return { op };
  }
  if (!isObj(op) || typeof op.op !== 'string') fail('operation must have an op string');
  const kind = op.op;
  if (!SELECTION_EDIT_OPS.includes(kind)) fail(`unknown op: ${kind}`);
  const rawIds = op.clip_ids ?? op.clipIds ?? op.selected_ids ?? op.selectedIds;
  if (kind === 'select') {
    const ids = idList(rawIds ?? [], 'clip_ids');
    const mode = op.mode ?? 'replace';
    if (!['replace', 'add', 'subtract'].includes(mode)) fail(`unknown select mode: ${mode}`);
    return { op: 'select', clip_ids: ids, mode };
  }
  if (kind === 'move') {
    if (Array.isArray(op.moves) && op.moves.length > 0) {
      const moves = op.moves.map((m) => {
        if (!isObj(m)) fail('move.moves entries must be objects');
        const clipId = m.clip_id ?? m.clipId;
        if (typeof clipId !== 'string' || clipId.length === 0) fail('move.clip_id required');
        const hasFrame = isInt(m.new_start_frame ?? m.newStartFrame ?? m.new_start);
        const newStartFrame = m.new_start_frame ?? m.newStartFrame ?? m.new_start;
        if (!hasFrame) fail('move.new_start_frame must be an integer frame');
        const target = m.target_track_id ?? m.targetTrackId ?? null;
        if (target !== null && (typeof target !== 'string' || target.length === 0)) {
          fail('move.target_track_id must be a non-empty string');
        }
        return {
          clip_id: clipId,
          new_start_frame: Math.round(newStartFrame),
          target_track_id: target,
        };
      });
      return { op: 'move', moves };
    }
    const ids = idList(rawIds, 'clip_ids');
    if (ids.length === 0) fail('move needs clip_ids or moves');
    const delta = op.delta_frames ?? op.deltaFrames;
    if (!isInt(delta)) fail('move.delta_frames must be an integer frame');
    const target = op.target_track_id ?? op.targetTrackId ?? null;
    if (target !== null && (typeof target !== 'string' || target.length === 0)) {
      fail('move.target_track_id must be a non-empty string');
    }
    return {
      op: 'move',
      clip_ids: ids,
      delta_frames: Math.round(delta),
      target_track_id: target,
    };
  }
  if (kind === 'delete') {
    const ids = idList(rawIds, 'clip_ids');
    if (ids.length === 0) fail('delete needs clip_ids');
    return { op: 'delete', clip_ids: ids, ripple: Boolean(op.ripple) };
  }
  if (kind === 'toggle') {
    const ids = idList(rawIds, 'clip_ids');
    if (ids.length === 0) fail('toggle needs clip_ids');
    const enabled = op.enabled;
    if (enabled !== undefined && enabled !== null && typeof enabled !== 'boolean') {
      fail('toggle.enabled must be boolean when provided');
    }
    return {
      op: 'toggle',
      clip_ids: ids,
      enabled: enabled === undefined ? null : enabled,
    };
  }
  // duplicate
  const ids = idList(rawIds, 'clip_ids');
  if (ids.length === 0) fail('duplicate needs clip_ids');
  const offset = op.offset_frames ?? op.offsetFrames;
  if (offset !== undefined && offset !== null && (!isInt(offset) || offset <= 0)) {
    fail('duplicate.offset_frames must be a positive integer');
  }
  return {
    op: 'duplicate',
    clip_ids: ids,
    offset_frames: offset === undefined || offset === null ? null : Math.round(offset),
  };
}

export function normalizeSelectionRecipe(recipe) {
  const rawOps = Array.isArray(recipe)
    ? recipe
    : isObj(recipe)
      ? (recipe.operations ?? recipe.ops ?? recipe.steps)
      : null;
  if (!Array.isArray(rawOps) || rawOps.length === 0) {
    fail('recipe needs at least one operation');
  }
  const operations = rawOps.map(normalizeOperation);
  const out = {
    schema: SELECTION_EDIT_API.recipeSchema,
    operations,
  };
  if (isObj(recipe) && Array.isArray(recipe.selected_clip_ids ?? recipe.selectedClipIds)) {
    out.selected_clip_ids = idList(
      recipe.selected_clip_ids ?? recipe.selectedClipIds,
      'selected_clip_ids'
    );
  }
  return out;
}

export function validateSelectionRecipe(recipe) {
  const errors = [];
  try {
    normalizeSelectionRecipe(recipe);
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
  }
  return { ok: errors.length === 0, errors };
}

function clipRange(clip) {
  const s = Math.round(clip?.tl_range?.start?.num ?? clip?.start ?? 0);
  const e = Math.round(clip?.tl_range?.end?.num ?? clip?.end ?? s);
  return { start: Math.min(s, e), end: Math.max(s, e) };
}

function setClipRange(clip, start, end) {
  clip.tl_range = {
    ...(clip.tl_range ?? {}),
    start: { ...(clip.tl_range?.start ?? {}), num: Math.round(start) },
    end: { ...(clip.tl_range?.end ?? {}), num: Math.round(end) },
  };
}

function uniqueId(base, used) {
  let id = base;
  let n = 2;
  while (used.has(id)) {
    id = `${base}_${n}`;
    n += 1;
  }
  used.add(id);
  return id;
}

export function planSelectionRecipe(project, recipe) {
  const norm = normalizeSelectionRecipe(recipe);
  const clips = project?.timeline?.clips ?? [];
  const byId = new Map(clips.map((c) => [c.clip_id, c]));
  const targetIds = [];
  for (const op of norm.operations) {
    const ids = op.moves ? op.moves.map((m) => m.clip_id) : (op.clip_ids ?? []);
    for (const id of ids) {
      if (byId.has(id) && !targetIds.includes(id)) targetIds.push(id);
    }
  }
  return { recipe: norm, target_clip_ids: targetIds, operations: norm.operations.map((o) => o.op) };
}

/**
 * Pure recipe executor mirroring POST /api/selection/edit on project JSON.
 * Selection changes are returned in `selected_ids`; each edit operation is a
 * single atomic revision/undo unit on the host.
 */
export function executeSelectionRecipe(project, recipe, opts = {}) {
  if (!isObj(project) || !project.timeline) fail('project with timeline required');
  const norm = normalizeSelectionRecipe(recipe);
  const out = clone(project);
  const clips = out.timeline.clips ?? (out.timeline.clips = []);
  const total = Math.max(1, Math.round(out.timeline?.sequence?.target_duration?.num ?? 1));
  let selectedIds = idList(
    opts.selectedClipIds ?? norm.selected_clip_ids ?? [],
    'selected_clip_ids'
  ).filter((id) => clips.some((c) => c.clip_id === id));
  const applied = [];
  const newClipIds = [];
  const usedIds = new Set(clips.map((c) => c.clip_id));
  let editOps = 0;

  for (const op of norm.operations) {
    if (op.op === 'select') {
      const existing = new Set(selectedIds);
      const hit = op.clip_ids.filter((id) => clips.some((c) => c.clip_id === id));
      if (op.mode === 'add') {
        selectedIds = [...selectedIds, ...hit.filter((id) => !existing.has(id))];
      } else if (op.mode === 'subtract') {
        const remove = new Set(hit);
        selectedIds = selectedIds.filter((id) => !remove.has(id));
      } else {
        selectedIds = [...hit];
      }
      applied.push({ op: 'select', mode: op.mode, clip_ids: [...selectedIds] });
      continue;
    }

    if (op.op === 'move') {
      const moves = op.moves ?? op.clip_ids.map((id) => ({ clip_id: id, delta_frames: op.delta_frames }));
      const resolved = [];
      for (const m of moves) {
        const clip = clips.find((c) => c.clip_id === m.clip_id);
        if (!clip) fail(`unknown clip: ${m.clip_id}`);
        const range = clipRange(clip);
        const dur = Math.max(1, range.end - range.start);
        const desired =
          m.new_start_frame !== undefined ? m.new_start_frame : range.start + m.delta_frames;
        const start = Math.max(0, Math.min(Math.max(0, total - dur), Math.round(desired)));
        const trackId =
          m.target_track_id ?? op.target_track_id ?? clip.track_id;
        resolved.push({ clip, fromStart: range.start, start, end: start + dur, trackId });
      }
      for (const r of resolved) {
        r.clip.track_id = r.trackId;
        setClipRange(r.clip, r.start, r.end);
        applied.push({
          op: 'move',
          clip_id: r.clip.clip_id,
          from_frame: r.fromStart,
          to_frame: r.start,
          track_id: r.trackId,
        });
      }
      editOps += 1;
      continue;
    }

    if (op.op === 'delete') {
      const removeSet = new Set(op.clip_ids);
      const removed = clips.filter((c) => removeSet.has(c.clip_id));
      if (removed.length !== op.clip_ids.length) {
        const missing = op.clip_ids.find((id) => !clips.some((c) => c.clip_id === id));
        fail(`unknown clip: ${missing}`);
      }
      for (const r of removed) {
        const idx = clips.findIndex((c) => c.clip_id === r.clip_id);
        if (idx >= 0) clips.splice(idx, 1);
        if (op.ripple) {
          const rr = clipRange(r);
          const dur = rr.end - rr.start;
          for (const other of clips) {
            const or = clipRange(other);
            if (other.track_id === r.track_id && or.start >= rr.end) {
              setClipRange(other, or.start - dur, or.end - dur);
            }
          }
        }
        applied.push({ op: 'delete', clip_id: r.clip_id, ripple: op.ripple });
      }
      const removedIds = new Set(removed.map((r) => r.clip_id));
      selectedIds = selectedIds.filter((id) => !removedIds.has(id));
      editOps += 1;
      continue;
    }

    if (op.op === 'toggle') {
      const targets = clips.filter((c) => op.clip_ids.includes(c.clip_id));
      if (targets.length !== op.clip_ids.length) {
        const missing = op.clip_ids.find((id) => !clips.some((c) => c.clip_id === id));
        fail(`unknown clip: ${missing}`);
      }
      const nextEnabled =
        op.enabled === null ? !targets.every((c) => c.enabled !== false) : Boolean(op.enabled);
      for (const c of targets) {
        c.enabled = nextEnabled;
        applied.push({ op: 'toggle', clip_id: c.clip_id, enabled: nextEnabled });
      }
      editOps += 1;
      continue;
    }

    // duplicate
    const sources = clips.filter((c) => op.clip_ids.includes(c.clip_id));
    if (sources.length !== op.clip_ids.length) {
      const missing = op.clip_ids.find((id) => !clips.some((c) => c.clip_id === id));
      fail(`unknown clip: ${missing}`);
    }
    const ranges = sources.map(clipRange);
    const minStart = Math.min(...ranges.map((r) => r.start));
    const maxEnd = Math.max(...ranges.map((r) => r.end));
    const requestedOffset = op.offset_frames ?? Math.max(1, maxEnd - minStart);
    const maxOffset = Math.max(0, total - maxEnd);
    let offset = Math.min(requestedOffset, maxOffset);
    const overlapsExisting = (src, s, e) =>
      clips.some((other) => {
        if (other.track_id !== src.track_id) return false;
        const o = clipRange(other);
        return o.start < e && s < o.end;
      });
    for (let cand = requestedOffset; cand <= maxOffset; cand += 1) {
      const ok = sources.every((src) => {
        const r = clipRange(src);
        const s = r.start + cand;
        const e = r.end + cand;
        return s >= 0 && e <= total && !overlapsExisting(src, s, e);
      });
      if (ok) {
        offset = cand;
        break;
      }
    }
    const copies = [];
    for (const src of sources) {
      const r = clipRange(src);
      const copy = clone(src);
      copy.clip_id = uniqueId(`${src.clip_id}_copy`, usedIds);
      setClipRange(copy, r.start + offset, r.end + offset);
      copies.push(copy);
      newClipIds.push(copy.clip_id);
    }
    clips.push(...copies);
    selectedIds = copies.map((c) => c.clip_id);
    applied.push({
      op: 'duplicate',
      source_clip_ids: [...op.clip_ids],
      new_clip_ids: copies.map((c) => c.clip_id),
      offset_frames: offset,
    });
    editOps += 1;
  }

  if (editOps > 0) out.current_rev = (out.current_rev ?? 0) + 1;
  return {
    ok: true,
    project: out,
    selected_ids: selectedIds,
    new_clip_ids: newClipIds,
    applied,
  };
}

export const runSelectionRecipe = executeSelectionRecipe;
