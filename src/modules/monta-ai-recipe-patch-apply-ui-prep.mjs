// Pure patch apply/conflict logic for AI recipe edits (move/trim/text/volume). No DOM/IO; deep-frozen.
export class PatchError extends Error {
  constructor(code, message) { super(message); this.name = 'PatchError'; this.code = code; }
}
const TYPES = new Set(['move', 'trim', 'text', 'volume']);
const FIELDS = ['start', 'duration', 'text', 'volume'];
const ORDER = ['move', 'trim', 'text', 'volume'];
const VERSION = 1;
const fail = (code, message) => { throw new PatchError(code, message); };
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v) => Number.isInteger(v);
function freeze(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); for (const x of Object.values(v)) freeze(x); }
  return v;
}
export function normalizeTimeline(input) {
  if (!isObj(input) || !Array.isArray(input.clips)) fail('INVALID_TIMELINE', 'timeline must have clips');
  const { duration } = input;
  if (!isInt(duration) || duration <= 0) fail('INVALID_TIMELINE', 'duration must be a positive integer');
  const seen = new Set();
  const clips = input.clips.map((c) => {
    if (!isObj(c)) fail('INVALID_CLIP', 'clip must be an object');
    const { id, start, duration: dur } = c;
    if (typeof id !== 'string' || id.trim() === '') fail('INVALID_CLIP', 'clip id required');
    if (seen.has(id)) fail('DUPLICATE_ID', `duplicate clip id: ${id}`);
    seen.add(id);
    if (!isInt(start) || start < 0 || !isInt(dur) || dur <= 0 || start + dur > duration) fail('TIME_RANGE', `${id} has invalid start/duration`);
    const text = c.text === undefined ? '' : c.text;
    if (typeof text !== 'string' || text.length > 200) fail('VALUE_RANGE', `${id} text invalid`);
    const volume = c.volume === undefined ? 1 : c.volume;
    if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0 || volume > 2) fail('VALUE_RANGE', `${id} volume out of range`);
    return { id, start, duration: dur, text, volume };
  });
  return freeze({ duration, clips });
}
function normalizeLocks(locks, timeline) {
  if (locks === undefined) return [];
  if (!Array.isArray(locks)) fail('INVALID_LOCK', 'locks must be an array');
  return locks.map((l) => {
    if (!isObj(l) || !isInt(l.start) || !isInt(l.end) || l.start < 0 || l.end <= l.start || l.end > timeline.duration) fail('INVALID_LOCK', 'lock must be an integer range within timeline');
    if (l.label !== undefined && typeof l.label !== 'string') fail('INVALID_LOCK', 'lock label must be a string');
    return { start: l.start, end: l.end, ...(l.label === undefined ? {} : { label: l.label }) };
  });
}
function normalizeManualEdits(edits, timeline) {
  if (edits === undefined) return [];
  if (!Array.isArray(edits)) fail('INVALID_MANUAL_EDIT', 'manualEdits must be an array');
  const ids = new Set(timeline.clips.map((c) => c.id));
  return edits.map((e) => {
    if (!isObj(e) || !ids.has(e.clipId) || !FIELDS.includes(e.field)) fail('INVALID_MANUAL_EDIT', 'manual edit must reference existing clip and known field');
    return { clipId: e.clipId, field: e.field };
  });
}
function normalizeItems(items, timeline) {
  if (!Array.isArray(items)) fail('INVALID_ITEM', 'items must be an array');
  const clips = new Map(timeline.clips.map((c) => [c.id, c]));
  const seen = new Set();
  const out = items.map((it) => {
    if (!isObj(it)) fail('INVALID_ITEM', 'item must be an object');
    const { id, type, clipId } = it;
    if (typeof id !== 'string' || id.trim() === '') fail('INVALID_ITEM', 'item id required');
    if (seen.has(id)) fail('DUPLICATE_ID', `duplicate item id: ${id}`);
    seen.add(id);
    if (!TYPES.has(type)) fail('INVALID_ITEM', `unknown item type: ${type}`);
    const clip = clips.get(clipId);
    if (!clip) fail('UNKNOWN_CLIP', `unknown clip: ${clipId}`);
    const base = { id, type, clipId };
    if (type === 'move') {
      if (!isInt(it.start) || it.start < 0 || it.start + clip.duration > timeline.duration) fail('TIME_RANGE', `${id} move out of range`);
      return { ...base, start: it.start };
    }
    if (type === 'trim') {
      if (!isInt(it.duration) || it.duration <= 0 || clip.start + it.duration > timeline.duration) fail('TIME_RANGE', `${id} trim out of range`);
      return { ...base, duration: it.duration };
    }
    if (type === 'text') {
      if (typeof it.text !== 'string' || it.text.length > 200) fail('VALUE_RANGE', `${id} text invalid`);
      return { ...base, text: it.text };
    }
    if (typeof it.volume !== 'number' || !Number.isFinite(it.volume) || it.volume < 0 || it.volume > 2) fail('VALUE_RANGE', `${id} volume out of range`);
    return { ...base, volume: it.volume };
  });
  const byClip = new Map();
  for (const it of out) {
    if (it.type !== 'move' && it.type !== 'trim') continue;
    byClip.set(it.clipId, { ...(byClip.get(it.clipId) || {}), [it.type]: it });
  }
  for (const [clipId, g] of byClip) if (g.move && g.trim && g.move.start + g.trim.duration > timeline.duration) fail('TIME_RANGE', `${clipId} combined move+trim exceeds timeline`);
  return out;
}
export function createPatch(input) {
  if (!isObj(input)) fail('INVALID_PATCH', 'patch must be an object');
  const timeline = normalizeTimeline(input.timeline);
  const locks = normalizeLocks(input.locks, timeline), manualEdits = normalizeManualEdits(input.manualEdits, timeline);
  const items = normalizeItems(input.items === undefined ? [] : input.items, timeline);
  return freeze({ timeline, locks, manualEdits, items });
}
const overlaps = (start, end, r) => start < r.end && r.start < end;
function itemReasons(item, clip, patch) {
  const reasons = [];
  const span = { start: clip.start, end: clip.start + clip.duration };
  const next = item.type === 'move' ? { start: item.start, end: item.start + clip.duration } : item.type === 'trim' ? { start: clip.start, end: clip.start + item.duration } : span;
  if (patch.locks.some((l) => overlaps(span.start, span.end, l) || overlaps(next.start, next.end, l))) reasons.push('LOCKED_RANGE');
  const fields = item.type === 'move' ? ['start'] : item.type === 'trim' ? ['duration'] : [item.type];
  if (patch.manualEdits.some((e) => e.clipId === item.clipId && fields.includes(e.field))) reasons.push('MANUAL_EDIT');
  return reasons;
}
export function evaluatePatch(patch) {
  if (!isObj(patch) || !Array.isArray(patch.items)) fail('INVALID_PATCH', 'patch is invalid');
  const clips = new Map(patch.timeline.clips.map((c) => [c.id, c]));
  return freeze(patch.items.map((item) => {
    const reasons = itemReasons(item, clips.get(item.clipId), patch);
    return { id: item.id, type: item.type, clipId: item.clipId, status: reasons.length ? 'conflict' : 'ok', reasons };
  }));
}
export function diffTimeline(before, after) {
  const prev = new Map(before.clips.map((c) => [c.id, c])), clips = [];
  let totalChanges = 0;
  for (const clip of after.clips) {
    const old = prev.get(clip.id), changes = [];
    if (!old) continue;
    for (const field of FIELDS) if (old[field] !== clip[field]) changes.push({ field, before: old[field], after: clip[field] });
    if (changes.length) { clips.push({ clipId: clip.id, changes }); totalChanges += changes.length; }
  }
  return freeze({ clips, totalChanges });
}
export function applyPatch(patch, options = {}) {
  if (!isObj(patch) || !isObj(patch.timeline) || !Array.isArray(patch.items)) fail('INVALID_PATCH', 'patch is invalid');
  if (!isObj(options)) fail('INVALID_SELECTION', 'options must be an object');
  const { selected } = options, ids = new Set(patch.items.map((it) => it.id));
  let requested;
  if (selected === undefined) requested = ids;
  else {
    if (!Array.isArray(selected)) fail('INVALID_SELECTION', 'selected must be an array');
    for (const id of selected) if (!ids.has(id)) fail('UNKNOWN_ITEM', `unknown item id: ${id}`);
    requested = new Set(selected);
  }
  const clips = new Map(patch.timeline.clips.map((c) => [c.id, c]));
  const reasons = new Map(patch.items.map((it) => [it.id, itemReasons(it, clips.get(it.clipId), patch)]));
  const groups = new Map(); // move+trim on the same clip are atomic
  for (const it of patch.items) if (it.type === 'move' || it.type === 'trim') groups.set(it.clipId, [...(groups.get(it.clipId) || []), it.id]);
  const effective = new Set(requested);
  const depFailed = new Set();
  for (const g of groups.values()) {
    if (!g.some((id) => requested.has(id))) continue;
    for (const id of g) effective.add(id);
    if (g.some((id) => reasons.get(id).length > 0)) for (const id of g) depFailed.add(id);
  }
  const applied = [];
  const skipped = [];
  const appliedIds = new Set();
  for (const it of patch.items) {
    const own = reasons.get(it.id);
    const reason = !effective.has(it.id) ? 'NOT_SELECTED' : own.length ? own[0] : depFailed.has(it.id) ? 'DEPENDENCY_CONFLICT' : null;
    if (reason) { skipped.push({ id: it.id, reason }); continue; }
    applied.push(it.id); appliedIds.add(it.id);
  }
  const nextClips = patch.timeline.clips.map((c) => ({ ...c }));
  const byId = new Map(nextClips.map((c) => [c.id, c]));
  for (const type of ORDER) for (const item of patch.items) {
    if (item.type !== type || !appliedIds.has(item.id)) continue;
    const target = byId.get(item.clipId);
    if (type === 'move') target.start = item.start;
    else if (type === 'trim') target.duration = item.duration;
    else target[type] = item[type];
  }
  const timeline = applied.length ? freeze({ duration: patch.timeline.duration, clips: nextClips }) : patch.timeline;
  return freeze({ timeline, applied, skipped, diff: diffTimeline(patch.timeline, timeline) });
}
export function serializePatch(patch) {
  const { timeline, locks, manualEdits, items } = patch;
  return JSON.stringify({ version: VERSION, timeline, locks, manualEdits, items });
}
export function deserializePatch(text) {
  if (typeof text !== 'string') fail('INVALID_JSON', 'patch JSON must be a string');
  let data;
  try { data = JSON.parse(text); } catch { fail('INVALID_JSON', 'patch JSON is malformed'); }
  if (!isObj(data) || data.version !== VERSION) fail('UNSUPPORTED_VERSION', 'unsupported patch version');
  return createPatch(data);
}
