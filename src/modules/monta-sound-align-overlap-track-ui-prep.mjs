// 몬타컷 사운드 위치 정렬 겹침 클립 트랙 배치 순수 모듈 (DOM/플랫폼 의존 없음)
export const OVERLAP_SCHEMA_VERSION = 1;
export const NEW_TRACK_PREFIX = "new-track-";

const isStr = (v) => typeof v === "string" && v.trim().length > 0;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function rangesOverlap(aStart, aDuration, bStart, bDuration) {
  const vals = [aStart, aDuration, bStart, bDuration];
  if (!vals.every(isNum)) throw new TypeError("range values must be finite numbers");
  if (aDuration <= 0 || bDuration <= 0) throw new RangeError("duration must be > 0");
  return aStart < bStart + bDuration && bStart < aStart + aDuration;
}

function normalizeClips(clips) {
  if (!Array.isArray(clips)) throw new TypeError("clips must be an array");
  const seen = new Set();
  return clips.map((c, i) => {
    if (!isObj(c)) throw new TypeError(`clips[${i}] must be an object`);
    if (!isStr(c.clipId)) throw new TypeError(`clips[${i}].clipId required`);
    if (seen.has(c.clipId)) throw new RangeError(`duplicate clipId: ${c.clipId}`);
    seen.add(c.clipId);
    if (!isStr(c.trackId)) throw new TypeError(`clips[${i}].trackId required`);
    if (!isNum(c.start) || c.start < 0) throw new RangeError(`clips[${i}].start must be >= 0`);
    if (!isNum(c.duration) || c.duration <= 0) throw new RangeError(`clips[${i}].duration must be > 0`);
    if (c.fixed != null && typeof c.fixed !== "boolean") throw new TypeError(`clips[${i}].fixed must be boolean`);
    return { clipId: c.clipId, trackId: c.trackId, start: c.start, duration: c.duration, fixed: c.fixed === true, index: i };
  });
}

function buildTrackOrder(tracks, clips) {
  const order = [];
  const add = (id) => { if (!order.includes(id)) order.push(id); };
  if (tracks != null) {
    if (!Array.isArray(tracks)) throw new TypeError("tracks must be an array");
    for (const t of tracks) {
      if (!isStr(t)) throw new TypeError("track id must be a non-empty string");
      if (order.includes(t)) throw new RangeError(`duplicate trackId: ${t}`);
      order.push(t);
    }
  }
  for (const c of clips) if (c.fixed) add(c.trackId);
  for (const c of clips) add(c.trackId);
  return order;
}

function buildLayout(clips, inputTracks) {
  const order = buildTrackOrder(inputTracks, clips);
  const occupied = new Map(order.map((id) => [id, []]));
  const target = new Map();
  for (const c of clips) {
    if (!c.fixed) continue;
    occupied.get(c.trackId).push([c.start, c.start + c.duration]);
    target.set(c.clipId, c.trackId);
  }
  const nextNewId = () => {
    let n = 1;
    while (order.includes(`${NEW_TRACK_PREFIX}${n}`)) n++;
    return `${NEW_TRACK_PREFIX}${n}`;
  };
  const newTrackIds = [];
  const movable = clips.filter((c) => !c.fixed).sort((a, b) => a.start - b.start || a.index - b.index);
  for (const c of movable) {
    const end = c.start + c.duration;
    let trackId = null;
    for (const id of order) {
      if (!occupied.get(id).some(([s, e]) => c.start < e && s < end)) { trackId = id; break; }
    }
    if (trackId === null) {
      trackId = nextNewId();
      order.push(trackId);
      occupied.set(trackId, []);
      newTrackIds.push(trackId);
    }
    occupied.get(trackId).push([c.start, end]);
    target.set(c.clipId, trackId);
  }
  const placements = Object.freeze(clips.map((c) => {
    const trackId = target.get(c.clipId);
    return Object.freeze({
      clipId: c.clipId, trackId, originalTrackId: c.trackId,
      start: c.start, duration: c.duration, fixed: c.fixed, moved: trackId !== c.trackId,
    });
  }));
  const changes = Object.freeze(placements.filter((p) => p.moved).map((p) => Object.freeze({
    clipId: p.clipId,
    from: Object.freeze({ trackId: p.originalTrackId, start: p.start, duration: p.duration }),
    to: Object.freeze({ trackId: p.trackId, start: p.start, duration: p.duration }),
  })));
  return {
    version: OVERLAP_SCHEMA_VERSION,
    tracks: Object.freeze(order),
    newTrackIds: Object.freeze(newTrackIds),
    placements,
    changes,
    sourceClips: Object.freeze(clips.map((c) => Object.freeze({
      clipId: c.clipId, trackId: c.trackId, start: c.start, duration: c.duration, fixed: c.fixed,
    }))),
    sourceTracks: inputTracks == null ? null : Object.freeze([...inputTracks]),
  };
}

export function createOverlapLayout(input) {
  if (!isObj(input)) throw new TypeError("layout input must be an object");
  const clips = normalizeClips(input.clips);
  return Object.freeze(buildLayout(clips, input.tracks));
}

function assertState(state) {
  if (!isObj(state) || state.version !== OVERLAP_SCHEMA_VERSION || !Array.isArray(state.placements) || !Array.isArray(state.tracks)) {
    throw new TypeError("invalid layout state");
  }
  return state;
}

export function getOverlapSummary(state) {
  assertState(state);
  return Object.freeze({
    clipCount: state.placements.length,
    fixedCount: state.placements.filter((p) => p.fixed).length,
    movedCount: state.changes.length,
    newTrackCount: state.newTrackIds.length,
    newTrackIds: state.newTrackIds,
  });
}

export function serializeLayout(state) {
  assertState(state);
  const out = {
    version: OVERLAP_SCHEMA_VERSION,
    clips: state.sourceClips.map((c) => ({ ...c })),
  };
  if (state.sourceTracks) out.tracks = [...state.sourceTracks];
  return JSON.stringify(out);
}

export function deserializeLayout(json) {
  let data;
  try { data = typeof json === "string" ? JSON.parse(json) : json; } catch { throw new RangeError("invalid layout JSON"); }
  if (!isObj(data) || data.version !== OVERLAP_SCHEMA_VERSION) throw new RangeError("unsupported layout version");
  return createOverlapLayout({ clips: data.clips, tracks: data.tracks });
}

export function applyRecipe(state, recipe) {
  let r = recipe;
  if (typeof r === "string") {
    try { r = JSON.parse(r); } catch { throw new RangeError("invalid recipe JSON"); }
  }
  if (!isObj(r)) throw new TypeError("recipe must be an object");
  if (r.version !== undefined && r.version !== OVERLAP_SCHEMA_VERSION) throw new RangeError("unsupported recipe version");
  let next = state;
  if (r.clips !== undefined) next = createOverlapLayout({ clips: r.clips, tracks: r.tracks });
  if (r.steps === undefined) {
    if (r.clips === undefined) throw new TypeError("recipe requires clips or steps");
    return next;
  }
  if (!Array.isArray(r.steps)) throw new TypeError("recipe.steps must be an array");
  for (const step of r.steps) {
    if (!isObj(step) || typeof step.type !== "string") throw new TypeError("invalid recipe step");
    if (step.type === "layout") {
      next = createOverlapLayout({ clips: step.clips, tracks: step.tracks ?? (next ? next.sourceTracks : undefined) });
    } else if (step.type === "setFixed") {
      if (!next) throw new RangeError("setFixed requires existing layout");
      if (!isStr(step.clipId) || typeof step.fixed !== "boolean") throw new TypeError("setFixed requires clipId and boolean fixed");
      if (!next.sourceClips.some((c) => c.clipId === step.clipId)) throw new RangeError(`unknown clipId: ${step.clipId}`);
      const clips = next.sourceClips.map((c) => ({ ...c, fixed: c.clipId === step.clipId ? step.fixed : c.fixed }));
      next = createOverlapLayout({ clips, tracks: next.sourceTracks });
    } else throw new RangeError(`unknown recipe step: ${step.type}`);
  }
  return next;
}
