// MontaCut timeline track-area range selection recipe core (DOM-free, I/O-free).
// Frames are integer half-open [startFrame, endFrame) at the sequence fps.
// The same recipe JSON is accepted by POST /api/range/edit for AI-driven edits.

export const RANGE_SELECT_EDIT_VERSION = 1;
export const RANGE_SELECT_OPS = Object.freeze([
  'split',
  'delete',
  'copy',
  'paste',
  'batch',
  'export',
]);
export const RANGE_SELECT_API = Object.freeze({
  version: RANGE_SELECT_EDIT_VERSION,
  endpoint: '/api/range/edit',
  ops: RANGE_SELECT_OPS,
  recipeSchema: 'montacut.range_select_recipe.v1',
  keyboard: Object.freeze({ in: 'I', out: 'O', clear: 'Escape', nudge: 'ArrowLeft/ArrowRight' }),
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (msg) => {
  throw new RangeError(msg);
};
const clone = (v) => JSON.parse(JSON.stringify(v));

function fpsOf(project) {
  const f = project?.timeline?.sequence?.fps;
  if (!f || !isNum(f.num) || !isNum(f.den) || f.num <= 0 || f.den <= 0) return { num: 30, den: 1 };
  return f;
}

function totalFramesOf(project, fallback) {
  const t = project?.timeline?.sequence?.target_duration;
  if (t && isNum(t.num) && t.num > 0) return Math.round(t.num);
  if (isNum(fallback) && fallback > 0) return Math.round(fallback);
  return 1;
}

function rt(frame, fps) {
  return { num: Math.round(frame), timebase: fps.num, rate_den: fps.den };
}

function tr(start, end, fps) {
  return { start: rt(start, fps), end: rt(end, fps) };
}

function frameOf(t, fallback = 0) {
  if (isNum(t)) return Math.round(t);
  if (t && isNum(t.num)) return Math.round(t.num);
  return fallback;
}

function normalizeClipRange(clip) {
  const s = frameOf(clip?.tl_range?.start ?? clip?.start);
  const e = frameOf(clip?.tl_range?.end ?? clip?.end);
  return { start: Math.min(s, e), end: Math.max(s, e) };
}

export function normalizeRange(startFrame, endFrame, totalFrames = Infinity) {
  if (!isNum(startFrame) || !isNum(endFrame)) fail('range start/end must be finite numbers');
  const max = Number.isFinite(totalFrames) ? Math.max(1, Math.round(totalFrames)) : Infinity;
  const clamp = (v) => Math.max(0, Math.min(max, Math.round(v)));
  const s = clamp(Math.min(startFrame, endFrame));
  const e = clamp(Math.max(startFrame, endFrame));
  if (e <= s) fail('range must have at least 1 frame');
  return { startFrame: s, endFrame: e };
}

export function resolveRangeDrag(params) {
  const total = Math.max(1, Math.round(params?.totalFrames ?? 1));
  const minFrames = Math.max(1, Math.round(params?.minFrames ?? 1));
  const a = Math.max(0, Math.min(total, Math.round(params.anchorFrame)));
  const b = Math.max(0, Math.min(total, Math.round(params.currentFrame)));
  let s = Math.min(a, b);
  let e = Math.max(a, b);
  if (e - s < minFrames) {
    e = Math.min(total, s + minFrames);
    if (e - s < minFrames) s = Math.max(0, e - minFrames);
  }
  if (e <= s) return null;
  return { startFrame: s, endFrame: e };
}

export function nudgeRange(range, key, opts = {}) {
  const total = Math.max(1, Math.round(opts.totalFrames ?? Infinity));
  const step = (opts.shiftKey ? 5 : 1) * (key === 'ArrowLeft' ? -1 : 1);
  let { startFrame: s, endFrame: e } = range;
  if (opts.altKey) {
    s = Math.max(0, Math.min(e - 1, s + step));
  } else if (opts.shiftKey) {
    e = Math.max(s + 1, Math.min(total, e + step));
  } else {
    const len = e - s;
    s = Math.max(0, Math.min(total - len, s + step));
    e = s + len;
  }
  return { startFrame: s, endFrame: e };
}

export function rangeDuration(range) {
  return Math.max(0, range.endFrame - range.startFrame);
}

export function clipIntersectsRange(clip, range) {
  const r = normalizeClipRange(clip);
  return r.start < range.endFrame && r.end > range.startFrame;
}

export function clipsInRange(clips, range) {
  if (!Array.isArray(clips)) return [];
  return clips.filter((c) => clipIntersectsRange(c, range));
}

export function splitBoundaries(clips, range) {
  const set = new Set();
  for (const c of clips ?? []) {
    const r = normalizeClipRange(c);
    for (const b of [range.startFrame, range.endFrame]) {
      if (r.start < b && b < r.end) set.add(b);
    }
  }
  return [...set].sort((a, b) => b - a);
}

export function createRangeSelection(input = {}) {
  const total = Math.max(1, Math.round(input.totalFrames ?? 1));
  const range = normalizeRange(
    input.startFrame ?? input.inFrame ?? 0,
    input.endFrame ?? input.outFrame ?? total,
    total
  );
  return {
    version: RANGE_SELECT_EDIT_VERSION,
    range,
    selectedClipIds: Array.isArray(input.selectedClipIds) ? [...input.selectedClipIds] : [],
    clipboard: Array.isArray(input.clipboard) ? clone(input.clipboard) : [],
  };
}

export function normalizeRecipe(recipe, { totalFrames = Infinity } = {}) {
  if (!isObj(recipe)) fail('recipe must be an object');
  const r = recipe.range ?? recipe;
  const rawStart = r.start_frame ?? r.startFrame ?? r.in ?? r.inFrame ?? r.start;
  const rawEnd = r.end_frame ?? r.endFrame ?? r.out ?? r.outFrame ?? r.end;
  const range = normalizeRange(rawStart, rawEnd, totalFrames);
  const rawOps = Array.isArray(recipe.operations)
    ? recipe.operations
    : recipe.op
      ? [{ op: recipe.op, ...recipe }]
      : [];
  if (rawOps.length === 0) fail('recipe needs at least one operation');
  const operations = rawOps.map((op) => {
    if (typeof op === 'string') return { op };
    if (!isObj(op) || typeof op.op !== 'string') fail('operation must have an op string');
    if (!RANGE_SELECT_OPS.includes(op.op)) fail(`unknown op: ${op.op}`);
    return clone(op);
  });
  const out = {
    schema: RANGE_SELECT_API.recipeSchema,
    range: { start_frame: range.startFrame, end_frame: range.endFrame },
    operations,
  };
  if (Array.isArray(recipe.clipboard)) out.clipboard = clone(recipe.clipboard);
  if (isNum(recipe.paste_at_frame)) out.paste_at_frame = Math.round(recipe.paste_at_frame);
  if (typeof recipe.target_track_id === 'string') out.target_track_id = recipe.target_track_id;
  return out;
}

export function validateRecipe(recipe, opts = {}) {
  const errors = [];
  try {
    normalizeRecipe(recipe, opts);
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
  }
  return { ok: errors.length === 0, errors };
}

function uniqueClipId(base, used) {
  let id = base;
  let n = 2;
  while (used.has(id)) id = `${base}_${n++}`;
  used.add(id);
  return id;
}

function copyClips(clips, range, fps) {
  const out = [];
  const sorted = [...clips].sort(
    (a, b) =>
      normalizeClipRange(a).start - normalizeClipRange(b).start ||
      String(a.clip_id ?? '').localeCompare(String(b.clip_id ?? ''))
  );
  for (const c of sorted) {
    const r = normalizeClipRange(c);
    const os = Math.max(r.start, range.startFrame);
    const oe = Math.min(r.end, range.endFrame);
    if (oe <= os) continue;
    const speed = c.speed ?? { num: 1, den: 1 };
    const ratio = (speed.num ?? 1) / Math.max(1, speed.den ?? 1);
    const srcStart = frameOf(c.src_range?.start, 0) + Math.round((os - r.start) * ratio);
    const srcDur = Math.round((oe - os) * ratio);
    out.push({
      asset_id: c.asset_id,
      track_id: c.track_id,
      role_hint: c.role_hint ?? null,
      src_range: tr(srcStart, srcStart + srcDur, fps),
      tl_duration: rt(oe - os, fps),
      relative_offset: rt(os - range.startFrame, fps),
      speed: { num: speed.num ?? 1, den: speed.den ?? 1 },
      audio_gain_milli_db: c.audio_link?.gain_milli_db ?? 0,
      audio_muted: Boolean(c.audio_link?.muted),
      opacity_micro: c.transform?.opacity_micro ?? 1_000_000,
    });
  }
  return out;
}

function splitClipsAtBoundaries(clips, boundaries, fps, newRev) {
  const used = new Set(clips.map((c) => c.clip_id));
  const applied = [];
  for (const boundary of boundaries) {
    for (let i = 0; i < clips.length; i += 1) {
      const c = clips[i];
      const r = normalizeClipRange(c);
      if (!(r.start < boundary && boundary < r.end)) continue;
      const speed = c.speed ?? { num: 1, den: 1 };
      const ratio = (speed.num ?? 1) / Math.max(1, speed.den ?? 1);
      const srcStart = frameOf(c.src_range?.start, 0);
      const leftSrcEnd = srcStart + Math.round((boundary - r.start) * ratio);
      const rightId = uniqueClipId(`${c.clip_id}__r${boundary}`, used);
      const right = {
        ...clone(c),
        clip_id: rightId,
        tl_range: tr(boundary, r.end, fps),
        src_range: tr(leftSrcEnd, frameOf(c.src_range?.end, r.end), fps),
        origin: {
          created_by: 'split_preserve',
          created_at_rev: newRev,
          split_from_clip_id: c.clip_id,
        },
      };
      const left = {
        ...clone(c),
        tl_range: tr(r.start, boundary, fps),
        src_range: tr(srcStart, leftSrcEnd, fps),
      };
      clips.splice(i, 1, left, right);
      applied.push({ op: 'split', clip_id: c.clip_id, at_frame: boundary, right_clip_id: rightId });
      i += 1;
    }
  }
  return applied;
}

/**
 * Pure recipe executor for AI/offline verification. Mirrors /api/range/edit
 * semantics on project JSON so recipes can be previewed/tested without a host.
 */
export function executeRangeRecipe(project, recipe, opts = {}) {
  if (!isObj(project) || !project.timeline) fail('project with timeline required');
  const fps = fpsOf(project);
  const total = totalFramesOf(project, opts.totalFrames);
  const norm = normalizeRecipe(recipe, { totalFrames: total });
  const range = { startFrame: norm.range.start_frame, endFrame: norm.range.end_frame };
  const out = clone(project);
  out.current_rev = (out.current_rev ?? 0) + 1;
  const clips = out.timeline.clips ?? (out.timeline.clips = []);
  let clipboard = norm.clipboard ? clone(norm.clipboard) : clone(opts.clipboard ?? []);
  const applied = [];
  const effectRecipes = [];
  let exportRange = null;
  const used = new Set(clips.map((c) => c.clip_id));
  let seq = 0;

  const doSplit = () => {
    const b = splitBoundaries(clips, range);
    const a = splitClipsAtBoundaries(clips, b, fps, out.current_rev);
    applied.push(...a);
  };

  for (const op of norm.operations) {
    if (op.op === 'split') {
      doSplit();
    } else if (op.op === 'delete') {
      doSplit();
      const ripple = Boolean(op.ripple);
      const targets = clips
        .filter((c) => {
          const r = normalizeClipRange(c);
          return r.start >= range.startFrame && r.end <= range.endFrame;
        })
        .sort((a, b) => {
          const ar = normalizeClipRange(a);
          const br = normalizeClipRange(b);
          return br.start - ar.start || String(a.clip_id).localeCompare(String(b.clip_id));
        });
      for (const c of targets) {
        const r = normalizeClipRange(c);
        const idx = clips.findIndex((x) => x.clip_id === c.clip_id);
        if (idx >= 0) clips.splice(idx, 1);
        if (ripple) {
          const dur = r.end - r.start;
          for (const other of clips) {
            const or = normalizeClipRange(other);
            if (other.track_id === c.track_id && or.start >= r.end) {
              other.tl_range = tr(or.start - dur, or.end - dur, fps);
            }
          }
        }
        applied.push({ op: 'delete', clip_id: c.clip_id, ripple });
      }
    } else if (op.op === 'copy') {
      clipboard = copyClips(clips, range, fps);
      applied.push({ op: 'copy', clip_count: clipboard.length });
    } else if (op.op === 'paste') {
      if (!clipboard.length) fail('clipboard is empty');
      const at = Math.round(op.at_frame ?? norm.paste_at_frame ?? range.endFrame);
      const targetTrack = op.track_id ?? norm.target_track_id;
      for (const item of clipboard) {
        const off = frameOf(item.relative_offset, 0);
        const dur = frameOf(item.tl_duration, 0);
        const s = at + off;
        const e = s + dur;
        const trackId = targetTrack ?? item.track_id;
        const newId = uniqueClipId(`clp_range_${out.current_rev}_${seq++}`, used);
        // Overwrite overlapping clips on the target track.
        for (let i = clips.length - 1; i >= 0; i -= 1) {
          const c = clips[i];
          const r = normalizeClipRange(c);
          if (c.track_id !== trackId || !(r.start < e && r.end > s)) continue;
          if (r.start < s) {
            c.tl_range = tr(r.start, s, fps);
          } else if (r.end > e) {
            c.tl_range = tr(e, r.end, fps);
          } else {
            clips.splice(i, 1);
          }
        }
        clips.push({
          clip_id: newId,
          track_id: trackId,
          asset_id: item.asset_id,
          role_hint: item.role_hint ?? null,
          sub_role_hint: null,
          src_range: clone(item.src_range),
          tl_range: tr(s, e, fps),
          speed: clone(item.speed ?? { num: 1, den: 1 }),
          speed_approved: false,
          freeze_pad_frames: 0,
          freeze_pad_approved: false,
          transform: {
            x_micro: 0,
            y_micro: 0,
            scale_x_micro: 1_000_000,
            scale_y_micro: 1_000_000,
            crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
            opacity_micro: item.opacity_micro ?? 1_000_000,
            keyframes: [],
          },
          audio_link: {
            linked_audio_clip_id: null,
            gain_milli_db: item.audio_gain_milli_db ?? 0,
            muted: Boolean(item.audio_muted),
            l_cut_offset: rt(0, fps),
            audio_tail_range: null,
          },
          sync_parent: { parent_clip_id: null, offset: rt(0, fps) },
          transition_in: null,
          transition_out: null,
          speed_ramp: null,
          origin: { created_by: 'human', created_at_rev: out.current_rev, split_from_clip_id: null },
        });
        applied.push({ op: 'paste', clip_id: newId, at_frame: s, end_frame: e });
      }
    } else if (op.op === 'batch') {
      doSplit();
      const targetIds = clips
        .filter((c) => {
          const r = normalizeClipRange(c);
          return r.start >= range.startFrame && r.end <= range.endFrame;
        })
        .map((c) => c.clip_id);
      for (const id of targetIds) {
        const c = clips.find((x) => x.clip_id === id);
        if (!c) continue;
        if (isNum(op.speed) && op.speed > 0) {
          const r = normalizeClipRange(c);
          const srcDur = frameOf(c.src_range?.end, r.end) - frameOf(c.src_range?.start, r.start);
          const newDur = Math.max(1, Math.round(srcDur / op.speed));
          const delta = newDur - (r.end - r.start);
          c.tl_range = tr(r.start, r.start + newDur, fps);
          c.speed = { num: Math.round(op.speed * 1000), den: 1000 };
          c.speed_approved = true;
          if (op.speed_ripple !== false) {
            for (const other of clips) {
              const or = normalizeClipRange(other);
              if (other.track_id === c.track_id && or.start >= r.end) {
                other.tl_range = tr(or.start + delta, or.end + delta, fps);
              }
            }
          }
          applied.push({ op: 'speed', clip_id: id, speed: op.speed });
        }
        const gain = op.volume_milli_db ?? op.gain_milli_db;
        if (isNum(gain) || typeof op.muted === 'boolean') {
          c.audio_link = c.audio_link ?? { linked_audio_clip_id: null, gain_milli_db: 0, muted: false };
          if (isNum(gain)) c.audio_link.gain_milli_db = Math.round(gain);
          if (typeof op.muted === 'boolean') c.audio_link.muted = op.muted;
          applied.push({ op: 'volume', clip_id: id, gain_milli_db: c.audio_link.gain_milli_db });
        }
        if (isNum(op.opacity_micro)) {
          c.transform = c.transform ?? {};
          c.transform.opacity_micro = Math.round(op.opacity_micro);
          applied.push({ op: 'opacity', clip_id: id, opacity_micro: c.transform.opacity_micro });
        }
        if (op.style !== undefined || op.preset !== undefined) {
          effectRecipes.push({
            clip_id: id,
            ...(op.style !== undefined ? { style: op.style } : {}),
            ...(isNum(op.style_strength) ? { style_strength: op.style_strength } : {}),
            ...(op.preset !== undefined ? { preset: op.preset } : {}),
            ...(isNum(op.preset_strength) ? { preset_strength: op.preset_strength } : {}),
          });
          applied.push({ op: 'effect', clip_id: id, style: op.style ?? op.preset ?? '' });
        }
      }
    } else if (op.op === 'export') {
      exportRange = {
        start_frame: range.startFrame,
        end_frame: range.endFrame,
        duration_frames: range.endFrame - range.startFrame,
      };
      applied.push({ op: 'export', ...exportRange });
    }
  }
  return {
    ok: true,
    project: out,
    range,
    clipboard,
    applied,
    effect_recipes: effectRecipes,
    export_range: exportRange,
  };
}

export const runRangeRecipe = executeRangeRecipe;
export const planRangeRecipe = (project, recipe, opts = {}) => {
  const fps = fpsOf(project);
  const total = totalFramesOf(project, opts.totalFrames);
  const norm = normalizeRecipe(recipe, { totalFrames: total });
  const range = { startFrame: norm.range.start_frame, endFrame: norm.range.end_frame };
  const clips = project?.timeline?.clips ?? [];
  return {
    recipe: norm,
    range,
    fps,
    split_frames: splitBoundaries(clips, range),
    target_clip_ids: clipsInRange(clips, range).map((c) => c.clip_id),
    operations: norm.operations.map((o) => o.op),
  };
};
