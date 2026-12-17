// Pure, DOM-independent watermark/logo overlay config + layout module.
// Policy: bad shapes/types/enums/unknown keys throw; out-of-range numbers clamp; rotation normalizes to [0,360).
export const ANCHORS = Object.freeze(['top-left', 'top-center', 'top-right', 'middle-left', 'center',
  'middle-right', 'bottom-left', 'bottom-center', 'bottom-right']);
export const DEFAULT_CONFIG = Object.freeze({
  anchor: 'bottom-right', margin: { x: { value: 0.04, unit: 'ratio' }, y: { value: 0.04, unit: 'ratio' } },
  widthRatio: 0.2, opacity: 0.8, rotation: 0,
  timing: { mode: 'full', start: 0, end: 0, fadeIn: 0.3, fadeOut: 0.3 },
  canvas: { width: 1920, height: 1080 }, source: { width: 512, height: 512 },
  safeArea: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 },
});
const TOP_KEYS = ['anchor', 'margin', 'widthRatio', 'opacity', 'rotation', 'timing', 'canvas', 'source', 'safeArea'];
const SIZE_KEYS = ['width', 'height'];
const SAFE_KEYS = ['top', 'right', 'bottom', 'left'];
const TIMING_KEYS = ['mode', 'start', 'end', 'fadeIn', 'fadeOut'];
const EPS = 1e-6;

export class WatermarkValidationError extends Error {
  constructor(errors) {
    const list = Array.isArray(errors) ? errors : [errors];
    super(list.join('; ')); this.name = 'WatermarkValidationError'; this.errors = list;
  }
}
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function checkKeys(obj, allowed, path, errors) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) errors.push(`${path}.${k}: unknown key`);
}
function num(v, fb, path, errors) {
  if (v === undefined) return fb;
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    errors.push(`${path}: finite number required`);
    return fb;
  }
  return v;
}
export function normalizeRotation(deg) {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) throw new WatermarkValidationError(['rotation: finite number required']);
  return ((deg % 360) + 360) % 360;
}
function normAxis(input, fb, path, errors) {
  if (input === undefined) return { ...fb };
  if (!isObj(input)) { errors.push(`${path}: object required`); return { ...fb }; }
  checkKeys(input, ['value', 'unit'], path, errors);
  let unit = input.unit === undefined ? fb.unit : input.unit;
  if (unit !== 'px' && unit !== 'ratio') { errors.push(`${path}.unit: must be px or ratio`); unit = fb.unit; }
  const raw = num(input.value, fb.value, `${path}.value`, errors);
  return { value: clamp(raw, 0, unit === 'px' ? 4096 : 0.5), unit };
}
function normSize(input, fb, path, errors) {
  if (input === undefined) return { ...fb };
  if (!isObj(input)) { errors.push(`${path}: object required`); return { ...fb }; }
  checkKeys(input, SIZE_KEYS, path, errors);
  const out = {};
  for (const k of SIZE_KEYS) {
    const v = num(input[k], fb[k], `${path}.${k}`, errors);
    if (v <= 0) { errors.push(`${path}.${k}: must be > 0`); out[k] = fb[k]; }
    else out[k] = clamp(Math.round(v), 1, 16384);
  }
  return out;
}
function normTiming(input, errors) {
  const d = DEFAULT_CONFIG.timing;
  if (input === undefined) return { ...d };
  if (!isObj(input)) { errors.push('timing: object required'); return { ...d }; }
  checkKeys(input, TIMING_KEYS, 'timing', errors);
  let mode = input.mode === undefined ? d.mode : input.mode;
  if (mode !== 'full' && mode !== 'range') { errors.push('timing.mode: must be full or range'); mode = d.mode; }
  const start = clamp(num(input.start, d.start, 'timing.start', errors), 0, 1e6);
  const end = Math.max(start, clamp(num(input.end, d.end, 'timing.end', errors), 0, 1e6));
  const fadeIn = clamp(num(input.fadeIn, d.fadeIn, 'timing.fadeIn', errors), 0, 1e6);
  const fadeOut = clamp(num(input.fadeOut, d.fadeOut, 'timing.fadeOut', errors), 0, 1e6);
  return { mode, start, end, fadeIn, fadeOut };
}
function normSafe(input, errors) {
  const d = DEFAULT_CONFIG.safeArea;
  if (input === undefined) return { ...d };
  if (!isObj(input)) { errors.push('safeArea: object required'); return { ...d }; }
  checkKeys(input, SAFE_KEYS, 'safeArea', errors);
  const out = {};
  for (const k of SAFE_KEYS) out[k] = clamp(num(input[k], d[k], `safeArea.${k}`, errors), 0, 0.5);
  return out;
}
function buildConfig(input) {
  const errors = [];
  const d = structuredClone(DEFAULT_CONFIG);
  if (input === undefined) return { config: d, errors };
  if (!isObj(input)) { errors.push('config: object required'); return { config: d, errors }; }
  checkKeys(input, TOP_KEYS, 'config', errors);
  const anchor = input.anchor === undefined ? d.anchor : input.anchor;
  if (!ANCHORS.includes(anchor)) errors.push('anchor: invalid anchor');
  let margin = d.margin;
  if (input.margin !== undefined) {
    if (!isObj(input.margin)) errors.push('margin: object required');
    else {
      checkKeys(input.margin, ['x', 'y'], 'margin', errors);
      margin = {
        x: normAxis(input.margin.x, d.margin.x, 'margin.x', errors),
        y: normAxis(input.margin.y, d.margin.y, 'margin.y', errors),
      };
    }
  }
  const widthRatio = clamp(num(input.widthRatio, d.widthRatio, 'widthRatio', errors), 0.01, 1);
  const opacity = clamp(num(input.opacity, d.opacity, 'opacity', errors), 0, 1);
  const rotation = normalizeRotation(num(input.rotation, d.rotation, 'rotation', errors));
  const config = { anchor: ANCHORS.includes(anchor) ? anchor : d.anchor, margin, widthRatio, opacity, rotation,
    timing: normTiming(input.timing, errors), canvas: normSize(input.canvas, d.canvas, 'canvas', errors),
    source: normSize(input.source, d.source, 'source', errors), safeArea: normSafe(input.safeArea, errors) };
  return { config, errors };
}
export function validateConfig(input) {
  const { errors } = buildConfig(input);
  return { ok: errors.length === 0, errors };
}
export function normalizeConfig(input) {
  const { config, errors } = buildConfig(input);
  if (errors.length) throw new WatermarkValidationError(errors);
  return config;
}
export function resetConfig() {
  return normalizeConfig({});
}
// Deep-merges patch over config; returns { config, inverse } where inverse is a
// patch that restores the previous config via applyPatch(next, inverse).
export function applyPatch(config, patch) {
  const prev = normalizeConfig(config);
  if (!isObj(patch)) throw new WatermarkValidationError(['patch: object required']);
  const merged = { ...prev };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (key === 'margin') {
      if (!isObj(value)) { merged.margin = value; continue; }
      const m = { ...prev.margin, ...value };
      if (isObj(value.x)) m.x = { ...prev.margin.x, ...value.x };
      if (isObj(value.y)) m.y = { ...prev.margin.y, ...value.y };
      merged.margin = m;
    } else if (key === 'timing' || key === 'canvas' || key === 'source' || key === 'safeArea') {
      merged[key] = isObj(value) ? { ...prev[key], ...value } : value;
    } else {
      merged[key] = value;
    }
  }
  const next = normalizeConfig(merged);
  const inverse = {};
  for (const key of Object.keys(next)) {
    if (JSON.stringify(next[key]) !== JSON.stringify(prev[key])) inverse[key] = prev[key];
  }
  return { config: next, inverse };
}
function axisPx(axis, canvasSize) {
  return axis.unit === 'px' ? axis.value : axis.value * canvasSize;
}
export function computeLayout(config, canvasOverride) {
  const cfg = normalizeConfig(config);
  const canvas = canvasOverride === undefined
    ? cfg.canvas
    : normalizeConfig({ ...cfg, canvas: { ...cfg.canvas, ...canvasOverride } }).canvas;
  const width = Math.max(1, Math.round(canvas.width * cfg.widthRatio));
  const height = Math.max(1, Math.round(width * (cfg.source.height / cfg.source.width)));
  const mx = axisPx(cfg.margin.x, canvas.width);
  const my = axisPx(cfg.margin.y, canvas.height);
  const parts = cfg.anchor.split('-');
  const [vAnchor, hAnchor] = parts.length === 2 ? parts : ['middle', cfg.anchor];
  // Center axes ignore margin; anchored axes push inward by margin.
  const hx = hAnchor === 'left' ? 0 : hAnchor === 'right' ? 1 : 0.5;
  const vy = vAnchor === 'top' ? 0 : vAnchor === 'bottom' ? 1 : 0.5;
  const rawX = hx * (canvas.width - width) + (hx === 0 ? mx : hx === 1 ? -mx : 0);
  const rawY = vy * (canvas.height - height) + (vy === 0 ? my : vy === 1 ? -my : 0);
  const x = width >= canvas.width ? 0 : clamp(rawX, 0, canvas.width - width);
  const y = height >= canvas.height ? 0 : clamp(rawY, 0, canvas.height - height);
  const rect = { x, y, width, height };
  const rad = (cfg.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const bw = width * cos + height * sin;
  const bh = width * sin + height * cos;
  const cx = x + width / 2;
  const cy = y + height / 2;
  const bounds = { x: cx - bw / 2, y: cy - bh / 2, width: bw, height: bh };
  const safeRect = { x: canvas.width * cfg.safeArea.left, y: canvas.height * cfg.safeArea.top,
    width: canvas.width * (1 - cfg.safeArea.left - cfg.safeArea.right),
    height: canvas.height * (1 - cfg.safeArea.top - cfg.safeArea.bottom) };
  const inside = (r, outer) =>
    r.x >= outer.x - EPS && r.y >= outer.y - EPS &&
    r.x + r.width <= outer.x + outer.width + EPS && r.y + r.height <= outer.y + outer.height + EPS;
  const insideCanvas = inside(bounds, { x: 0, y: 0, width: canvas.width, height: canvas.height });
  const insideSafeArea = inside(bounds, safeRect);
  const warnings = [];
  if (!insideCanvas) warnings.push('CANVAS_OVERFLOW');
  if (!insideSafeArea) warnings.push('SAFE_AREA_EXCEEDED');
  return { canvas: { ...canvas }, anchor: cfg.anchor, rect, bounds, rotation: cfg.rotation,
    opacity: cfg.opacity, safeRect, insideCanvas, insideSafeArea, warnings };
}
export function resolveTiming(config, duration) {
  const cfg = normalizeConfig(config);
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    throw new WatermarkValidationError(['duration: positive finite number required']);
  }
  const t = cfg.timing;
  const start = t.mode === 'full' ? 0 : clamp(t.start, 0, duration);
  const end = t.mode === 'full' ? duration : clamp(t.end, start, duration);
  const span = end - start;
  const fadeIn = Math.min(t.fadeIn, span);
  const fadeOut = Math.min(t.fadeOut, span - fadeIn);
  return { mode: t.mode, start, end, fadeIn, fadeOut, duration };
}
// [start, end) visibility; alpha = opacity * fade factor.
export function overlayStateAt(config, duration, time) {
  const cfg = normalizeConfig(config);
  if (typeof time !== 'number' || !Number.isFinite(time)) {
    throw new WatermarkValidationError(['time: finite number required']);
  }
  const t = resolveTiming(cfg, duration);
  if (time < t.start || time >= t.end) return { visible: false, alpha: 0, opacity: cfg.opacity };
  let k = 1;
  if (t.fadeIn > 0 && time - t.start < t.fadeIn) k = Math.min(k, (time - t.start) / t.fadeIn);
  if (t.fadeOut > 0 && t.end - time < t.fadeOut) k = Math.min(k, (t.end - time) / t.fadeOut);
  k = clamp(k, 0, 1);
  return { visible: k > 0, alpha: cfg.opacity * k, opacity: cfg.opacity };
}
export function serializeConfig(config) {
  return JSON.stringify(normalizeConfig(config));
}
export function deserializeConfig(text) {
  if (typeof text !== 'string') throw new WatermarkValidationError(['serialized config: string required']);
  let data;
  try { data = JSON.parse(text); } catch { throw new WatermarkValidationError(['serialized config: invalid JSON']); }
  return normalizeConfig(data);
}
export function createPresetStore(initial) {
  const presets = new Map();
  const checkName = (name) => {
    if (typeof name !== 'string' || !name.trim()) throw new WatermarkValidationError(['preset name: non-empty string required']);
  };
  if (initial !== undefined) {
    if (!isObj(initial)) throw new WatermarkValidationError(['presets: object required']);
    for (const [name, cfg] of Object.entries(initial)) { checkName(name); presets.set(name, serializeConfig(cfg)); }
  }
  return {
    save(name, config) { checkName(name); presets.set(name, serializeConfig(config)); return name; },
    load(name) {
      if (!presets.has(name)) throw new WatermarkValidationError([`preset not found: ${name}`]);
      return deserializeConfig(presets.get(name));
    },
    has(name) { return presets.has(name); },
    list() { return [...presets.keys()]; },
    remove(name) { return presets.delete(name); },
    toJSON() { return Object.fromEntries([...presets].map(([k, v]) => [k, JSON.parse(v)])); },
  };
}
