// monta-project-canvas-resize-reframe-ui-prep.mjs — 프로젝트 캔버스 크기 변경·클립 재배치 순수 모듈
// 좌표 규약: 클립 rect {x,y,w,h}는 캔버스 기준 정규화 좌표(0..1), x/y=좌상단.
// 모드: keep-ratio(비율 유지·면적 기하평균 균일 스케일, 중심 유지) / fit(맞춤·중앙 포함) / fill(채우기·중앙 덮음).
export const SCHEMA_VERSION = 1;
export const RESIZE_MODES = Object.freeze(['keep-ratio', 'fit', 'fill']);
export const SAFE_KINDS = Object.freeze(['text', 'subtitle']);
export const CANVAS_PRESETS = Object.freeze({
  '16:9': Object.freeze({ width: 1920, height: 1080 }), '9:16': Object.freeze({ width: 1080, height: 1920 }),
  '1:1': Object.freeze({ width: 1080, height: 1080 }), '4:5': Object.freeze({ width: 1080, height: 1350 }),
});
// 자막·텍스트 안전 여백(정규화, 권장값). 커스텀 캔버스는 화면비에 가장 가까운 프리셋 값을 쓴다.
export const SAFE_MARGINS = Object.freeze({
  '16:9': Object.freeze({ top: 0.05, bottom: 0.08, left: 0.05, right: 0.05 }), '9:16': Object.freeze({ top: 0.10, bottom: 0.22, left: 0.06, right: 0.06 }),
  '1:1': Object.freeze({ top: 0.06, bottom: 0.12, left: 0.06, right: 0.06 }), '4:5': Object.freeze({ top: 0.08, bottom: 0.18, left: 0.06, right: 0.06 }),
});
const MIN_SIDE = 16, MAX_SIDE = 16384, EPS = 1e-12;
const KINDS = Object.freeze(['video', 'image', 'text', 'subtitle']);
const MODE_ALIASES = Object.freeze({
  'keep-ratio': 'keep-ratio', proportional: 'keep-ratio', fit: 'fit', contain: 'fit', fill: 'fill', cover: 'fill',
});
const clean = (n) => (Math.abs(n) < EPS ? 0 : n), freeze = Object.freeze;
const isNum = (n) => typeof n === 'number' && Number.isFinite(n), isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export function resolveCanvas(input) {
  if (typeof input === 'string') {
    if (!Object.hasOwn(CANVAS_PRESETS, input)) throw new RangeError(`Unknown canvas preset: ${input}`);
    const p = CANVAS_PRESETS[input];
    return freeze({ name: input, width: p.width, height: p.height, aspect: p.width / p.height });
  }
  if (!isObj(input)) throw new TypeError('canvas must be a preset name or {width,height}');
  if (input.preset != null) return resolveCanvas(input.preset);
  if (typeof input.name === 'string' && Object.hasOwn(CANVAS_PRESETS, input.name)) return resolveCanvas(input.name);
  for (const k of ['width', 'height']) {
    const v = input[k];
    if (!Number.isInteger(v)) throw new TypeError(`canvas.${k} must be an integer: ${String(v)}`);
    if (v < MIN_SIDE || v > MAX_SIDE) throw new RangeError(`canvas.${k} out of range (${MIN_SIDE}..${MAX_SIDE}): ${v}`);
  }
  const { width, height } = input;
  return freeze({ name: 'custom', width, height, aspect: width / height });
}
export function safeMarginsFor(canvas) {
  const c = resolveCanvas(canvas);
  if (Object.hasOwn(SAFE_MARGINS, c.name)) return SAFE_MARGINS[c.name];
  const r = c.aspect;
  return SAFE_MARGINS[r < 0.85 ? '9:16' : r < 1.2 ? '1:1' : r < 1.5 ? '4:5' : '16:9'];
}
export function normalizeRect(rect, label = 'rect') {
  if (!isObj(rect)) throw new TypeError(`${label} must be {x,y,w,h}`);
  for (const k of ['x', 'y', 'w', 'h']) if (!isNum(rect[k])) throw new TypeError(`${label}.${k} must be a finite number: ${String(rect[k])}`);
  if (rect.w <= 0 || rect.h <= 0) throw new RangeError(`${label} w/h must be > 0: ${rect.w}x${rect.h}`);
  return freeze({ x: clean(rect.x), y: clean(rect.y), w: clean(rect.w), h: clean(rect.h) });
}
function normalizeKind(kind, label) {
  if (typeof kind !== 'string' || !KINDS.includes(kind)) throw new RangeError(`${label}.kind invalid: ${String(kind)}`);
  return kind;
}
function normalizeClip(clip, i = 0) {
  if (!isObj(clip)) throw new TypeError(`clips[${i}] must be an object`);
  if (typeof clip.id !== 'string' || !clip.id.trim()) throw new TypeError(`clips[${i}].id must be a non-empty string`);
  const kind = normalizeKind(clip.kind ?? 'video', `clips[${i}]`);
  return freeze({ ...clip, id: clip.id, kind, rect: normalizeRect(clip.rect, `clips[${i}].rect`) });
}
export function normalizeProject(project) {
  if (!isObj(project)) throw new TypeError('project must be an object');
  if (!Array.isArray(project.clips)) throw new TypeError('project.clips must be an array');
  const canvas = resolveCanvas(project.canvas), seen = new Set();
  const clips = project.clips.map((c, i) => {
    const n = normalizeClip(c, i);
    if (seen.has(n.id)) throw new RangeError(`duplicate clip id: ${n.id}`);
    seen.add(n.id);
    return n;
  });
  return freeze({ ...project, canvas, clips: freeze(clips) });
}
function normalizeMode(mode) {
  if (typeof mode !== 'string' || !Object.hasOwn(MODE_ALIASES, mode)) throw new RangeError(`Unknown resize mode: ${String(mode)}`);
  return MODE_ALIASES[mode];
}
function toPixels(rect, canvas) {
  return freeze({ x: clean(rect.x * canvas.width), y: clean(rect.y * canvas.height), w: clean(rect.w * canvas.width), h: clean(rect.h * canvas.height) });
}
/** 클립 rect 하나를 대상 캔버스로 재배치. 자막·텍스트는 대상 안전영역 안으로 클램프한다. */
export function reframeClip(clip, fromCanvas, toCanvas, { mode = 'fit' } = {}) {
  const c = normalizeClip(clip), from = resolveCanvas(fromCanvas), to = resolveCanvas(toCanvas), m = normalizeMode(mode);
  const r = c.rect, NW = to.width, NH = to.height;
  const pw = r.w * from.width, ph = r.h * from.height;
  let s = m === 'keep-ratio' ? Math.sqrt((NW / from.width) * (NH / from.height))
    : m === 'fit' ? Math.min(NW / from.width, NH / from.height) : Math.max(NW / from.width, NH / from.height);
  let nw = pw * s, nh = ph * s;
  let cx = m === 'keep-ratio' ? (r.x + r.w / 2) * NW : NW / 2;
  let cy = m === 'keep-ratio' ? (r.y + r.h / 2) * NH : NH / 2;
  if (m === 'fit') {
    if (nw > NW || nh > NH) { const k = Math.min(NW / nw, NH / nh); nw *= k; nh *= k; s *= k; }
    cx = Math.min(NW - nw / 2, Math.max(nw / 2, cx));
    cy = Math.min(NH - nh / 2, Math.max(nh / 2, cy));
  } else if (m === 'fill' && (nw < NW || nh < NH)) {
    const k = Math.max(NW / nw, NH / nh); nw *= k; nh *= k; s *= k;
  }
  let out = { x: (cx - nw / 2) / NW, y: (cy - nh / 2) / NH, w: nw / NW, h: nh / NH };
  let safeAdjusted = false;
  if (SAFE_KINDS.includes(c.kind)) {
    const mg = safeMarginsFor(to), sw = 1 - mg.left - mg.right, sh = 1 - mg.top - mg.bottom;
    const w = Math.min(out.w, sw), h = Math.min(out.h, sh);
    const x = Math.min(1 - mg.right - w, Math.max(mg.left, out.x));
    const y = Math.min(1 - mg.bottom - h, Math.max(mg.top, out.y));
    safeAdjusted = w !== out.w || h !== out.h || x !== out.x || y !== out.y;
    out = { x, y, w, h };
  }
  const rect = freeze({ x: clean(out.x), y: clean(out.y), w: clean(out.w), h: clean(out.h) });
  return freeze({ id: c.id, kind: c.kind, mode: m, before: r, rect, after: rect, scale: clean(s), safeAdjusted });
}
export function previewCanvasResize(project, targetCanvas, { mode = 'fit', clipModes = {} } = {}) {
  const p = normalizeProject(project), to = resolveCanvas(targetCanvas), baseMode = normalizeMode(mode);
  if (!isObj(clipModes)) throw new TypeError('clipModes must be an object');
  const items = p.clips.map((clip) => {
    const m = normalizeMode(clipModes[clip.id] ?? baseMode);
    const res = reframeClip(clip, p.canvas, to, { mode: m });
    const changed = ['x', 'y', 'w', 'h'].some((k) => res.before[k] !== res.after[k]);
    return freeze({ ...res, mode: m, changed,
      before: freeze({ rect: clip.rect, pixels: toPixels(clip.rect, p.canvas) }),
      after: freeze({ rect: res.rect, pixels: toPixels(res.rect, to) }) });
  });
  return freeze({ from: p.canvas, to, mode: baseMode, clipModes: freeze({ ...clipModes }), items: freeze(items),
    changedCount: items.filter((it) => it.changed).length });
}
export function applyCanvasResize(project, targetCanvas, options = {}) {
  const p = normalizeProject(project), preview = previewCanvasResize(p, targetCanvas, options);
  const byId = new Map(preview.items.map((it) => [it.id, it]));
  const clips = p.clips.map((c) => freeze({ ...c, rect: byId.get(c.id).after.rect }));
  const undo = freeze({
    version: SCHEMA_VERSION, from: p.canvas, to: preview.to, mode: preview.mode, clipModes: preview.clipModes,
    clips: freeze(p.clips.map((c) => freeze({ id: c.id, kind: c.kind, rect: c.rect }))),
  });
  return freeze({ project: freeze({ ...p, canvas: preview.to, clips: freeze(clips) }), preview, undo });
}
function normalizeUndo(undo) {
  if (!isObj(undo)) throw new TypeError('undo must be an object');
  if (undo.version !== SCHEMA_VERSION) throw new RangeError(`Unsupported undo version: ${String(undo.version)}`);
  const from = resolveCanvas(undo.from), to = resolveCanvas(undo.to), mode = normalizeMode(undo.mode);
  if (!isObj(undo.clipModes)) throw new TypeError('undo.clipModes must be an object');
  if (!Array.isArray(undo.clips)) throw new TypeError('undo.clips must be an array');
  const seen = new Set();
  const clips = undo.clips.map((c, i) => {
    if (!isObj(c) || typeof c.id !== 'string' || !c.id.trim()) throw new TypeError(`undo.clips[${i}].id invalid`);
    if (seen.has(c.id)) throw new RangeError(`duplicate undo clip id: ${c.id}`);
    seen.add(c.id);
    const kind = normalizeKind(c.kind ?? 'video', `undo.clips[${i}]`);
    return freeze({ id: c.id, kind, rect: normalizeRect(c.rect, `undo.clips[${i}].rect`) });
  });
  return freeze({ version: SCHEMA_VERSION, from, to, mode, clipModes: freeze({ ...undo.clipModes }), clips: freeze(clips) });
}
export function serializeResizeUndo(undo) {
  return JSON.stringify(normalizeUndo(undo));
}
export function deserializeResizeUndo(json) {
  if (typeof json !== 'string') throw new TypeError('json must be a string');
  let data;
  try { data = JSON.parse(json); } catch (e) { throw new TypeError(`Invalid undo JSON: ${e.message}`); }
  return normalizeUndo(data);
}
export function revertCanvasResize(project, undo) {
  const p = normalizeProject(project), u = normalizeUndo(undo);
  const current = new Map(p.clips.map((c) => [c.id, c]));
  if (current.size !== u.clips.length || u.clips.some((c) => !current.has(c.id))) {
    throw new RangeError('Undo clips do not match project clips');
  }
  const restored = new Map(u.clips.map((c) => [c.id, c]));
  const clips = p.clips.map((c) => freeze({ ...c, kind: restored.get(c.id).kind, rect: restored.get(c.id).rect }));
  return freeze({ ...p, canvas: u.from, clips: freeze(clips) });
}
/** AI API·레시피용: {type:'resizeCanvas', canvas, mode?, clipModes?, op?:'apply'|'preview'} */
export function runResizeRecipe(project, recipe) {
  if (!isObj(recipe)) throw new TypeError('recipe must be an object');
  if (recipe.type !== 'resizeCanvas') throw new TypeError(`Unknown recipe type: ${String(recipe.type)}`);
  if (!('canvas' in recipe)) throw new TypeError('recipe.canvas is required');
  const opts = { mode: recipe.mode ?? 'fit', clipModes: recipe.clipModes ?? {} };
  if (recipe.op === 'preview') return previewCanvasResize(project, recipe.canvas, opts);
  if (recipe.op != null && recipe.op !== 'apply') throw new RangeError(`Unknown recipe op: ${String(recipe.op)}`);
  return applyCanvasResize(project, recipe.canvas, opts);
}
