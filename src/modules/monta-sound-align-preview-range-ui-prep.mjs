// 몬타컷 사운드 위치 정렬 미리듣기 구간 선택 순수 모듈 (DOM/플랫폼 의존 없음)
export const PREVIEW_RANGE_SCHEMA_VERSION = 1;
export const PREVIEW_LENGTH_PRESETS = Object.freeze([
  Object.freeze({ id: "short", beforeMs: 500, afterMs: 500 }),
  Object.freeze({ id: "medium", beforeMs: 1000, afterMs: 1000 }),
  Object.freeze({ id: "long", beforeMs: 2000, afterMs: 2000 }),
]);
export const DEFAULT_PRESET_ID = "medium";
export const RECIPE_VERSION = 1;

const fz = Object.freeze;
const isStr = (v) => typeof v === "string" && v.trim().length > 0;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const roundMs = (v) => Math.round(v * 1000) / 1000;

function presetOf(id) {
  if (!isStr(id)) throw new TypeError("preset id must be a non-empty string");
  const p = PREVIEW_LENGTH_PRESETS.find((x) => x.id === id);
  if (!p) throw new RangeError(`unknown preset: ${id}`);
  return p;
}

function checkLength(beforeMs, afterMs) {
  if (!isNum(beforeMs) || !isNum(afterMs)) throw new TypeError("beforeMs/afterMs must be finite numbers");
  if (beforeMs <= 0 || afterMs <= 0) throw new RangeError("beforeMs/afterMs must be > 0");
  return { beforeMs: roundMs(beforeMs), afterMs: roundMs(afterMs) };
}

export function computePreviewRange({ atMs, beforeMs, afterMs, durationMs } = {}) {
  if (![atMs, beforeMs, afterMs, durationMs].every(isNum)) throw new TypeError("range inputs must be finite numbers");
  if (durationMs <= 0) throw new RangeError("durationMs must be > 0");
  if (atMs < 0 || atMs > durationMs) throw new RangeError("atMs out of clip bounds");
  if (beforeMs <= 0 || afterMs <= 0) throw new RangeError("beforeMs/afterMs must be > 0");
  const rawStart = atMs - beforeMs;
  const rawEnd = atMs + afterMs;
  const startMs = roundMs(Math.max(0, Math.min(durationMs, rawStart)));
  const endMs = roundMs(Math.max(0, Math.min(durationMs, rawEnd)));
  return fz({ startMs, endMs, lengthMs: roundMs(endMs - startMs), clampedStart: rawStart < 0, clampedEnd: rawEnd > durationMs });
}

function normalizePoints(points, durationMs) {
  if (!Array.isArray(points) || points.length === 0) throw new TypeError("points must be a non-empty array");
  const seen = new Set();
  const list = points.map((p, i) => {
    if (!isObj(p)) throw new TypeError(`points[${i}] must be an object`);
    if (!isStr(p.pointId)) throw new TypeError(`points[${i}].pointId required`);
    if (seen.has(p.pointId)) throw new RangeError(`duplicate pointId: ${p.pointId}`);
    seen.add(p.pointId);
    if (!isNum(p.atMs)) throw new TypeError(`points[${i}].atMs must be finite`);
    if (p.atMs < 0 || p.atMs > durationMs) throw new RangeError(`points[${i}].atMs out of clip bounds`);
    return { pointId: p.pointId, atMs: roundMs(p.atMs), order: i };
  });
  list.sort((a, b) => a.atMs - b.atMs || a.order - b.order);
  return fz(list.map(({ pointId, atMs }) => fz({ pointId, atMs })));
}

function normalizeState(raw) {
  if (!isObj(raw) || raw.version !== PREVIEW_RANGE_SCHEMA_VERSION) throw new TypeError("unsupported preview state");
  if (!isStr(raw.clipId)) throw new TypeError("clipId required");
  if (!isNum(raw.durationMs) || roundMs(raw.durationMs) <= 0) throw new RangeError("durationMs must be > 0");
  const durationMs = roundMs(raw.durationMs);
  const points = normalizePoints(raw.points, durationMs);
  const { beforeMs, afterMs } = checkLength(raw.beforeMs, raw.afterMs);
  if (typeof raw.loop !== "boolean") throw new TypeError("loop must be boolean");
  const activePointId = raw.activePointId == null ? points[0].pointId : raw.activePointId;
  if (!isStr(activePointId)) throw new TypeError("activePointId required");
  const active = points.find((p) => p.pointId === activePointId);
  if (!active) throw new RangeError(`unknown activePointId: ${activePointId}`);
  return fz({
    version: PREVIEW_RANGE_SCHEMA_VERSION, clipId: raw.clipId, durationMs, points, activePointId,
    beforeMs, afterMs, loop: raw.loop,
    range: computePreviewRange({ atMs: active.atMs, beforeMs, afterMs, durationMs }),
  });
}

export function createPreviewState({
  clipId, durationMs, points, activePointId, beforeMs, afterMs, preset = DEFAULT_PRESET_ID, loop = true,
} = {}) {
  let lengths;
  if (beforeMs != null || afterMs != null) lengths = checkLength(beforeMs, afterMs);
  else {
    const p = presetOf(preset);
    lengths = { beforeMs: p.beforeMs, afterMs: p.afterMs };
  }
  return normalizeState({ version: PREVIEW_RANGE_SCHEMA_VERSION, clipId, durationMs, points, activePointId, ...lengths, loop });
}

const activeIndex = (s) => s.points.findIndex((p) => p.pointId === s.activePointId);
const update = (state, patch) => normalizeState({ ...normalizeState(state), ...patch });

export function getPreviewRange(state) {
  const s = normalizeState(state);
  return fz({ ...s.range, atMs: s.points[activeIndex(s)].atMs, loop: s.loop });
}

export function selectPoint(state, pointId) {
  const s = normalizeState(state);
  if (!isStr(pointId)) throw new TypeError("pointId required");
  if (!s.points.some((p) => p.pointId === pointId)) throw new RangeError(`unknown pointId: ${pointId}`);
  return update(s, { activePointId: pointId });
}

export function movePoint(state, delta) {
  if (!Number.isInteger(delta)) throw new TypeError("delta must be an integer");
  const s = normalizeState(state);
  const n = s.points.length;
  const idx = (((activeIndex(s) + delta) % n) + n) % n;
  return update(s, { activePointId: s.points[idx].pointId });
}

export const nextPoint = (state) => movePoint(state, 1);
export const previousPoint = (state) => movePoint(state, -1);

export function setPreviewLength(state, { beforeMs, afterMs } = {}) {
  const s = normalizeState(state);
  return update(s, checkLength(beforeMs, afterMs));
}

export function applyLengthPreset(state, presetId) {
  const s = normalizeState(state);
  const p = presetOf(presetId);
  return update(s, { beforeMs: p.beforeMs, afterMs: p.afterMs });
}

export function setLoop(state, enabled) {
  const s = normalizeState(state);
  if (typeof enabled !== "boolean") throw new TypeError("enabled must be boolean");
  return update(s, { loop: enabled });
}

export function serializePreviewState(state) {
  return JSON.stringify(normalizeState(state));
}

export function parsePreviewState(json) {
  if (typeof json !== "string") throw new TypeError("json string required");
  let raw;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new SyntaxError("invalid JSON");
  }
  return normalizeState(raw);
}

export function applyRecipe(state, recipe) {
  let r = recipe;
  if (typeof r === "string") {
    try {
      r = JSON.parse(r);
    } catch {
      throw new SyntaxError("invalid recipe JSON");
    }
  }
  if (!isObj(r) || r.version !== RECIPE_VERSION) throw new RangeError("unsupported recipe version");
  if (!Array.isArray(r.steps)) throw new TypeError("steps must be an array");
  let s = normalizeState(state);
  for (const [i, step] of r.steps.entries()) {
    if (!isObj(step)) throw new TypeError(`steps[${i}] must be an object`);
    switch (step.type) {
      case "select": s = selectPoint(s, step.pointId); break;
      case "next": s = nextPoint(s); break;
      case "prev": s = previousPoint(s); break;
      case "preset": s = applyLengthPreset(s, step.preset); break;
      case "length": s = setPreviewLength(s, step); break;
      case "loop": s = setLoop(s, step.enabled); break;
      default: throw new RangeError(`unknown step type: ${step.type}`);
    }
  }
  return s;
}
