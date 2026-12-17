// Privacy blur/mosaic track state & operations (pure, DOM-free).
// Coordinates are normalized to [0,1]; strength is normalized to [0,1].
// Region shape:
// { id, kind:'face'|'plate'|'custom', label, startFrame, endFrame,
//   mode:'blur'|'mosaic', strength, enabled, keyframes:[{frame,x,y,w,h}] }

export const KINDS = Object.freeze(['face', 'plate', 'custom']);
export const MODES = Object.freeze(['blur', 'mosaic']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v) => Number.isInteger(v);
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const round = (v) => Math.round(v * 1e12) / 1e12;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function num(v, name) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${name} must be a finite number`);
  return v;
}

function assertFrame(v, name = 'frame') {
  if (!isInt(v) || v < 0) throw new RangeError(`${name} must be a non-negative integer`);
  return v;
}

function assertId(id) {
  if (typeof id !== 'string' || id.length === 0) throw new TypeError('id must be a non-empty string');
  return id;
}

export function normalizeRect(rect) {
  if (!isObj(rect)) throw new TypeError('rect must be an object');
  let x = clamp(num(rect.x, 'x'), 0, 1);
  let y = clamp(num(rect.y, 'y'), 0, 1);
  let w = num(rect.w, 'w');
  let h = num(rect.h, 'h');
  if (w <= 0 || h <= 0) throw new RangeError('rect width/height must be positive');
  w = Math.min(w, 1 - x);
  h = Math.min(h, 1 - y);
  if (w <= 0 || h <= 0) throw new RangeError('rect is outside the normalized canvas');
  return { x: round(x), y: round(y), w: round(w), h: round(h) };
}

function normalizeKeyframe(kf) {
  if (!isObj(kf)) throw new TypeError('keyframe must be an object');
  const frame = assertFrame(kf.frame, 'keyframe.frame');
  const r = normalizeRect(kf);
  return { frame, x: r.x, y: r.y, w: r.w, h: r.h };
}

function normalizeStrength(v) {
  return clamp(num(v, 'strength'), 0, 1);
}

function normalizeKeyframes(list) {
  if (!Array.isArray(list)) throw new TypeError('keyframes must be an array');
  const byFrame = new Map();
  for (const kf of list) {
    const n = normalizeKeyframe(kf);
    byFrame.set(n.frame, n); // duplicate frame: later entry replaces earlier
  }
  return [...byFrame.values()].sort((a, b) => a.frame - b.frame);
}

export function normalizeRegion(input) {
  if (!isObj(input)) throw new TypeError('region must be an object');
  const id = assertId(input.id);
  if (!KINDS.includes(input.kind)) throw new RangeError(`invalid kind: ${input.kind}`);
  if (!MODES.includes(input.mode ?? 'blur')) throw new RangeError(`invalid mode: ${input.mode}`);
  const label = input.label ?? '';
  if (typeof label !== 'string') throw new TypeError('label must be a string');
  const enabled = input.enabled ?? true;
  if (typeof enabled !== 'boolean') throw new TypeError('enabled must be a boolean');
  const startFrame = assertFrame(input.startFrame, 'startFrame');
  const endFrame = assertFrame(input.endFrame, 'endFrame');
  if (startFrame > endFrame) throw new RangeError('startFrame must be <= endFrame');
  return {
    id,
    kind: input.kind,
    label,
    startFrame,
    endFrame,
    mode: input.mode ?? 'blur',
    strength: normalizeStrength(input.strength ?? 0.5),
    enabled,
    keyframes: normalizeKeyframes(input.keyframes ?? []),
  };
}

export function cloneRegion(r) {
  return {
    id: r.id,
    kind: r.kind,
    label: r.label,
    startFrame: r.startFrame,
    endFrame: r.endFrame,
    mode: r.mode,
    strength: r.strength,
    enabled: r.enabled,
    keyframes: r.keyframes.map((k) => ({ frame: k.frame, x: k.x, y: k.y, w: k.w, h: k.h })),
  };
}

export function createRegion(input) {
  return normalizeRegion(input);
}

export function updateRegion(region, patch) {
  if (!isObj(patch)) throw new TypeError('patch must be an object');
  const next = normalizeRegion({ ...cloneRegion(region), ...patch, id: region.id });
  return same(next, region) ? region : next;
}

// ---- Keyframes ----

export function addKeyframe(region, frame, rect) {
  assertFrame(frame, 'keyframe.frame');
  const r = normalizeRect(rect);
  const kf = { frame, x: r.x, y: r.y, w: r.w, h: r.h };
  const existing = region.keyframes.find((k) => k.frame === frame);
  if (existing && same(existing, kf)) return region;
  const keyframes = normalizeKeyframes([...region.keyframes.filter((k) => k.frame !== frame), kf]);
  return { ...cloneRegion(region), keyframes };
}

export const updateKeyframe = addKeyframe;

export function removeKeyframe(region, frame) {
  assertFrame(frame, 'keyframe.frame');
  if (!region.keyframes.some((k) => k.frame === frame)) {
    throw new RangeError(`keyframe not found at frame ${frame}`);
  }
  return { ...cloneRegion(region), keyframes: region.keyframes.filter((k) => k.frame !== frame) };
}

function rectOf(kf) {
  return { x: kf.x, y: kf.y, w: kf.w, h: kf.h };
}

// Interpolate ignoring enabled/range (used internally for boundary sampling).
function rectAtAnyFrame(region, frame) {
  const kfs = region.keyframes;
  if (kfs.length === 0) return null;
  if (frame <= kfs[0].frame) return rectOf(kfs[0]);
  const last = kfs[kfs.length - 1];
  if (frame >= last.frame) return rectOf(last);
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (frame >= a.frame && frame <= b.frame) {
      const t = (frame - a.frame) / (b.frame - a.frame);
      return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        w: a.w + (b.w - a.w) * t,
        h: a.h + (b.h - a.h) * t,
      };
    }
  }
  return rectOf(last);
}

// Returns interpolated rect at frame, or null when outside segment / disabled / no keyframes.
export function interpolateRect(region, frame) {
  assertFrame(frame, 'frame');
  if (!region.enabled) return null;
  if (frame < region.startFrame || frame > region.endFrame) return null;
  return rectAtAnyFrame(region, frame);
}

// ---- Segment editing ----

export function splitRegion(region, frame) {
  assertFrame(frame, 'frame');
  if (frame < region.startFrame || frame >= region.endFrame) {
    throw new RangeError('split frame must be within [startFrame, endFrame)');
  }
  const leftRect = rectAtAnyFrame(region, frame);
  const rightRect = rectAtAnyFrame(region, frame + 1);
  const leftKfs = region.keyframes.filter((k) => k.frame <= frame);
  const rightKfs = region.keyframes.filter((k) => k.frame > frame);
  if (leftRect && !leftKfs.some((k) => k.frame === frame)) leftKfs.push({ frame, ...leftRect });
  if (rightRect && !rightKfs.some((k) => k.frame === frame + 1)) rightKfs.push({ frame: frame + 1, ...rightRect });
  const base = cloneRegion(region);
  const left = normalizeRegion({ ...base, endFrame: frame, keyframes: leftKfs });
  const right = normalizeRegion({
    ...base,
    id: `${region.id}-split-${frame + 1}`,
    startFrame: frame + 1,
    keyframes: rightKfs,
  });
  return [left, right];
}

export function mergeRegions(a, b) {
  if (a.kind !== b.kind) throw new RangeError('cannot merge regions of different kinds');
  if (a.endFrame + 1 < b.startFrame || b.endFrame + 1 < a.startFrame) {
    throw new RangeError('regions are not overlapping or adjacent');
  }
  const byFrame = new Map();
  for (const k of a.keyframes) byFrame.set(k.frame, { ...k });
  for (const k of b.keyframes) byFrame.set(k.frame, { ...k }); // later segment wins on duplicate frame
  const keyframes = [...byFrame.values()].sort((x, y) => x.frame - y.frame);
  return normalizeRegion({
    ...cloneRegion(a),
    label: a.label || b.label,
    startFrame: Math.min(a.startFrame, b.startFrame),
    endFrame: Math.max(a.endFrame, b.endFrame),
    enabled: a.enabled && b.enabled,
    keyframes,
  });
}

export function resizeRegion(region, { startFrame, endFrame }) {
  assertFrame(startFrame, 'startFrame');
  assertFrame(endFrame, 'endFrame');
  if (startFrame > endFrame) throw new RangeError('startFrame must be <= endFrame');
  if (startFrame === region.startFrame && endFrame === region.endFrame) return region;
  let keyframes = region.keyframes
    .filter((k) => k.frame >= startFrame && k.frame <= endFrame)
    .map((k) => ({ ...k }));
  if (keyframes.length === 0) {
    const sampleFrame = clamp(startFrame, region.keyframes[0]?.frame ?? startFrame, region.keyframes.at(-1)?.frame ?? startFrame);
    const rect = rectAtAnyFrame(region, sampleFrame);
    if (rect) keyframes.push({ frame: startFrame, ...rect });
  }
  return normalizeRegion({ ...cloneRegion(region), startFrame, endFrame, keyframes });
}

export function mergeOverlapping(regions) {
  if (!Array.isArray(regions)) throw new TypeError('regions must be an array');
  const out = [];
  let merged = false;
  for (const raw of regions) {
    let current = cloneRegion(normalizeRegion(raw));
    let i = 0;
    while (i < out.length) {
      const other = out[i];
      const overlaps = !(current.endFrame + 1 < other.startFrame || other.endFrame + 1 < current.startFrame);
      if (other.kind === current.kind && overlaps) {
        current = mergeRegions(other, current);
        out.splice(i, 1);
        merged = true;
        i = 0;
      } else i++;
    }
    out.push(current);
  }
  return merged ? out : regions;
}

// ---- State transitions ----

export function createState(regions = []) {
  if (!Array.isArray(regions)) throw new TypeError('regions must be an array');
  const normalized = regions.map(normalizeRegion);
  const ids = new Set();
  for (const r of normalized) {
    if (ids.has(r.id)) throw new RangeError(`duplicate region id: ${r.id}`);
    ids.add(r.id);
  }
  return { regions: normalized, selectedIds: [], draft: null };
}

function resolveRegions(state) {
  if (!state.draft) return state.regions;
  return state.regions.map((r) => (r.id === state.draft.id ? state.draft.region : r));
}

export function resolveStateRegions(state) {
  return resolveRegions(state);
}

function normalizeIds(state, ids) {
  const arr = typeof ids === 'string' ? [ids] : ids;
  if (!Array.isArray(arr)) throw new TypeError('ids must be a string or array');
  const known = new Set(state.regions.map((r) => r.id));
  const out = [];
  for (const id of arr) {
    if (typeof id !== 'string' || !known.has(id)) throw new RangeError(`unknown region id: ${id}`);
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

export function select(state, ids) {
  const nextIds = normalizeIds(state, ids);
  if (same(nextIds, state.selectedIds)) return state;
  return { ...state, selectedIds: nextIds, draft: null };
}

export function beginEdit(state, id = state.selectedIds[0]) {
  if (id === undefined) throw new RangeError('no region selected');
  const region = state.regions.find((r) => r.id === id);
  if (!region) throw new RangeError(`unknown region id: ${id}`);
  if (state.draft && state.draft.id === id) return state;
  return { ...state, draft: { id, region: cloneRegion(region) } };
}

export function preview(state, patch) {
  if (!state.draft) throw new Error('no active draft');
  const current = state.draft.region;
  const nextRegion = updateRegion(current, patch);
  if (nextRegion === current) return state;
  return { ...state, draft: { id: state.draft.id, region: nextRegion } };
}

export function commit(state) {
  if (!state.draft) return state;
  const { id, region } = state.draft;
  const regions = state.regions.map((r) => (r.id === id ? cloneRegion(region) : r));
  return { ...state, regions, draft: null };
}

export function cancel(state) {
  if (!state.draft) return state;
  return { ...state, draft: null };
}

// ---- Batch operations ----

export function setStrength(state, strength, ids = state.selectedIds) {
  const value = normalizeStrength(strength);
  const target = normalizeIds(state, ids);
  if (target.length === 0) return state;
  let changed = false;
  const regions = state.regions.map((r) => {
    if (!target.includes(r.id) || r.strength === value) return r;
    changed = true;
    return { ...r, strength: value };
  });
  let draft = state.draft;
  if (draft && target.includes(draft.id) && draft.region.strength !== value) {
    changed = true;
    draft = { id: draft.id, region: { ...draft.region, strength: value } };
  }
  return changed ? { ...state, regions, draft } : state;
}

export function setKindEnabled(state, kind, enabled) {
  if (!KINDS.includes(kind)) throw new RangeError(`invalid kind: ${kind}`);
  if (typeof enabled !== 'boolean') throw new TypeError('enabled must be a boolean');
  let changed = false;
  const regions = state.regions.map((r) => {
    if (r.kind !== kind || r.enabled === enabled) return r;
    changed = true;
    return { ...r, enabled };
  });
  let draft = state.draft;
  if (draft && draft.region.kind === kind && draft.region.enabled !== enabled) {
    changed = true;
    draft = { id: draft.id, region: { ...draft.region, enabled } };
  }
  return changed ? { ...state, regions, draft } : state;
}

export function activeRegionsAt(stateOrRegions, frame) {
  assertFrame(frame, 'frame');
  const regions = Array.isArray(stateOrRegions) ? stateOrRegions : resolveRegions(stateOrRegions);
  const out = [];
  for (const r of regions) {
    if (!r.enabled || frame < r.startFrame || frame > r.endFrame) continue;
    const rect = rectAtAnyFrame(r, frame);
    if (!rect) continue;
    out.push({ id: r.id, kind: r.kind, label: r.label, mode: r.mode, strength: r.strength, rect, frame });
  }
  return out;
}

// ---- Serialization ----

export function serialize(regions) {
  if (!Array.isArray(regions)) throw new TypeError('regions must be an array');
  return JSON.stringify({ version: 1, regions: regions.map(normalizeRegion) });
}

function parsePayload(input) {
  let data = input;
  if (typeof input === 'string') data = JSON.parse(input);
  if (!isObj(data)) throw new TypeError('payload must be an object or JSON string');
  if (data.version !== undefined && data.version !== 1) throw new RangeError(`unsupported version: ${data.version}`);
  if (!Array.isArray(data.regions)) throw new TypeError('payload.regions must be an array');
  const regions = data.regions.map(normalizeRegion);
  const ids = new Set();
  for (const r of regions) {
    if (ids.has(r.id)) throw new RangeError(`duplicate region id: ${r.id}`);
    ids.add(r.id);
  }
  return { data, regions };
}

export function deserialize(input) {
  return parsePayload(input).regions;
}

export function serializeState(state) {
  return JSON.stringify({
    version: 1,
    regions: state.regions.map(normalizeRegion),
    selectedIds: [...state.selectedIds],
  });
}

export function deserializeState(input) {
  const { data, regions } = parsePayload(input);
  const selectedIds = data.selectedIds ?? [];
  if (!Array.isArray(selectedIds)) throw new TypeError('selectedIds must be an array');
  const state = createState(regions);
  const ids = normalizeIds(state, selectedIds);
  return { ...state, selectedIds: ids };
}
