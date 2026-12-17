// split-pip-layout-ui.mjs — DOM-free state/ops for split-screen & PIP layout.
export const PRESETS = Object.freeze({
  'split-v': { kind: 'split', cellIds: ['a', 'b'] },
  'split-h': { kind: 'split', cellIds: ['a', 'b'] },
  'grid-3': { kind: 'split', cellIds: ['a', 'b', 'c'] },
  'grid-4': { kind: 'split', cellIds: ['a', 'b', 'c', 'd'] },
  'pip-br': { kind: 'pip', corner: 'br', cellIds: ['main', 'pip'] },
  'pip-bl': { kind: 'pip', corner: 'bl', cellIds: ['main', 'pip'] },
  'pip-tr': { kind: 'pip', corner: 'tr', cellIds: ['main', 'pip'] },
  'pip-tl': { kind: 'pip', corner: 'tl', cellIds: ['main', 'pip'] },
});
// Grid descriptors: [id, col, row, colSpan, rowSpan].
const GRIDS = {
  'split-v': { cols: 2, rows: 1, cells: [['a', 0, 0, 1, 1], ['b', 1, 0, 1, 1]] },
  'split-h': { cols: 1, rows: 2, cells: [['a', 0, 0, 1, 1], ['b', 0, 1, 1, 1]] },
  'grid-3': { cols: 2, rows: 2, cells: [['a', 0, 0, 1, 2], ['b', 1, 0, 1, 1], ['c', 1, 1, 1, 1]] },
  'grid-4': { cols: 2, rows: 2, cells: [['a', 0, 0, 1, 1], ['b', 1, 0, 1, 1], ['c', 0, 1, 1, 1], ['d', 1, 1, 1, 1]] },
};
const DEFAULT_STYLE = { gap: 16, margin: 16, radius: 16, borderWidth: 0 };
const clone = (v) => structuredClone(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const assertPos = (name, v) => { if (!isNum(v) || v <= 0) throw new RangeError(`${name} must be > 0`); };
const assertNonNeg = (name, v) => { if (!isNum(v) || v < 0) throw new RangeError(`${name} must be >= 0`); };
const assertFinite = (name, v) => { if (!isNum(v)) throw new RangeError(`${name} must be finite`); };
const assertPreset = (p) => { if (!Object.hasOwn(PRESETS, p)) throw new RangeError(`unknown preset: ${p}`); };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rect = (id, x, y, width, height) => ({ id, x, y, width, height });

function validateStyle(style) {
  assertNonNeg('gap', style.gap); assertNonNeg('margin', style.margin);
  assertNonNeg('radius', style.radius); assertNonNeg('borderWidth', style.borderWidth);
  return { gap: style.gap, margin: style.margin, radius: style.radius, borderWidth: style.borderWidth };
}
function validateRect(name, r) {
  assertFinite(`${name}.x`, r.x); assertFinite(`${name}.y`, r.y);
  assertPos(`${name}.width`, r.width); assertPos(`${name}.height`, r.height);
}
export function clampPipRect(canvas, r) {
  validateRect('pip', r);
  const width = Math.min(r.width, canvas.width), height = Math.min(r.height, canvas.height);
  return { x: clamp(r.x, 0, canvas.width - width), y: clamp(r.y, 0, canvas.height - height), width, height };
}
function cornerPos(canvas, corner, width, height, inset) {
  return {
    x: corner.endsWith('r') ? canvas.width - width - inset : inset,
    y: corner.startsWith('b') ? canvas.height - height - inset : inset,
    width, height,
  };
}
export function createLayout({ canvas, preset = 'split-v', style = {}, assignments = {}, pip, pipAspect = 9 / 16 } = {}) {
  if (!canvas) throw new TypeError('canvas is required');
  assertPos('canvas.width', canvas.width); assertPos('canvas.height', canvas.height);
  assertPreset(preset);
  if (pipAspect != null) assertPos('pipAspect', pipAspect);
  const mergedStyle = validateStyle({ ...DEFAULT_STYLE, ...style });
  const normalized = { width: canvas.width, height: canvas.height };
  let pipRect;
  if (pip) { validateRect('pip', pip); pipRect = clampPipRect(normalized, pip); }
  else {
    let width = normalized.width * 0.3;
    let height = pipAspect != null ? width / pipAspect : normalized.height * 0.3;
    if (height > normalized.height) { height = normalized.height; width = pipAspect != null ? height * pipAspect : width; }
    const corner = PRESETS[preset].kind === 'pip' ? PRESETS[preset].corner : 'br';
    pipRect = clampPipRect(normalized, cornerPos(normalized, corner, width, height, mergedStyle.margin));
  }
  const clean = {};
  for (const [k, v] of Object.entries(assignments)) if (typeof v === 'string' && v) clean[k] = v;
  return { version: 1, canvas: normalized, preset, style: mergedStyle, assignments: clean, pip: pipRect, pipAspect };
}
export function computeCellRects(state) {
  const { canvas, style, preset } = state;
  const def = PRESETS[preset];
  const ix = style.margin, iy = style.margin, g = style.gap;
  const iw = canvas.width - ix * 2, ih = canvas.height - iy * 2;
  if (iw <= 0 || ih <= 0) throw new RangeError('margin leaves no canvas area');
  let raw;
  if (def.kind === 'pip') {
    raw = [rect('main', ix, iy, iw, ih), { id: 'pip', ...clampPipRect(canvas, state.pip) }];
  } else {
    const grid = GRIDS[preset];
    const cw = (iw - g * (grid.cols - 1)) / grid.cols, ch = (ih - g * (grid.rows - 1)) / grid.rows;
    if (cw <= 0 || ch <= 0) throw new RangeError('gap leaves no cell area');
    raw = grid.cells.map(([id, col, row, cs, rs]) => rect(
      id, ix + col * (cw + g), iy + row * (ch + g), cw * cs + g * (cs - 1), ch * rs + g * (rs - 1),
    ));
  }
  const b = style.borderWidth;
  return raw.map((r) => {
    const content = { x: r.x + b, y: r.y + b, width: r.width - b * 2, height: r.height - b * 2 };
    if (content.width <= 0 || content.height <= 0) throw new RangeError('borderWidth leaves no content area');
    return { ...r, radius: Math.min(style.radius, Math.min(r.width, r.height) / 2), content };
  });
}
export function getActiveCells(state) {
  return computeCellRects(state).map((c) => ({ ...c, clipId: state.assignments[c.id] ?? null }));
}
export function computeCrop(source, box, mode = 'cover') {
  assertPos('source.width', source.width); assertPos('source.height', source.height);
  assertPos('rect.width', box.width); assertPos('rect.height', box.height);
  if (mode === 'cover') {
    const scale = Math.max(box.width / source.width, box.height / source.height);
    const width = box.width / scale, height = box.height / scale;
    return {
      mode, scale,
      source: { x: (source.width - width) / 2, y: (source.height - height) / 2, width, height },
      dest: { x: box.x, y: box.y, width: box.width, height: box.height },
    };
  }
  if (mode === 'contain') {
    const scale = Math.min(box.width / source.width, box.height / source.height);
    const width = source.width * scale, height = source.height * scale;
    return {
      mode, scale,
      source: { x: 0, y: 0, width: source.width, height: source.height },
      dest: { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height },
    };
  }
  throw new RangeError(`unknown crop mode: ${mode}`);
}
export function assignClip(state, cellId, clipId) {
  if (!PRESETS[state.preset].cellIds.includes(cellId)) throw new RangeError(`unknown cell: ${cellId}`);
  if (clipId == null) return clearCell(state, cellId);
  if (typeof clipId !== 'string' || !clipId) throw new TypeError('clipId must be a non-empty string');
  return { ...state, assignments: { ...state.assignments, [cellId]: clipId } };
}
export function clearCell(state, cellId) {
  if (!PRESETS[state.preset].cellIds.includes(cellId)) throw new RangeError(`unknown cell: ${cellId}`);
  const assignments = { ...state.assignments };
  delete assignments[cellId];
  return { ...state, assignments };
}
export function assignClips(state, clipIds) {
  if (!Array.isArray(clipIds)) throw new TypeError('clipIds must be an array');
  let next = state;
  PRESETS[state.preset].cellIds.forEach((cellId, i) => {
    next = clipIds[i] == null ? clearCell(next, cellId) : assignClip(next, cellId, clipIds[i]);
  });
  return next;
}
export function setPreset(state, preset) { assertPreset(preset); return { ...state, preset }; }
export function setStyle(state, patch = {}) { return { ...state, style: validateStyle({ ...state.style, ...patch }) }; }
export function setPipAspect(state, aspectRatio) {
  if (aspectRatio != null) assertPos('aspectRatio', aspectRatio);
  return { ...state, pipAspect: aspectRatio };
}
export function movePip(state, x, y) {
  assertFinite('x', x); assertFinite('y', y);
  return { ...state, pip: clampPipRect(state.canvas, { ...state.pip, x, y }) };
}
export function resizePip(state, width, height, { keepAspect = state.pipAspect != null } = {}) {
  assertPos('width', width); assertPos('height', height);
  let w = width, h = height;
  const aspect = keepAspect ? state.pipAspect : null;
  if (aspect != null) {
    h = w / aspect;
    if (w > state.canvas.width) { w = state.canvas.width; h = w / aspect; }
    if (h > state.canvas.height) { h = state.canvas.height; w = h * aspect; }
  } else { w = Math.min(w, state.canvas.width); h = Math.min(h, state.canvas.height); }
  return { ...state, pip: clampPipRect(state.canvas, { ...state.pip, width: w, height: h }) };
}
export function getSnapTargets(canvas) {
  assertPos('canvas.width', canvas.width); assertPos('canvas.height', canvas.height);
  return { x: [0, canvas.width / 2, canvas.width], y: [0, canvas.height / 2, canvas.height] };
}
export function snapPip(state, { threshold = 8 } = {}) {
  assertNonNeg('threshold', threshold);
  const p = state.pip, targets = getSnapTargets(state.canvas);
  const best = (starts, lines) => {
    let hit = null;
    for (const start of starts) for (const line of lines) {
      const delta = line - start;
      if (Math.abs(delta) <= threshold && (!hit || Math.abs(delta) < Math.abs(hit.delta))) hit = { delta, line };
    }
    return hit;
  };
  const hx = best([p.x, p.x + p.width / 2, p.x + p.width], targets.x);
  const hy = best([p.y, p.y + p.height / 2, p.y + p.height], targets.y);
  const next = clampPipRect(state.canvas, { ...p, x: hx ? p.x + hx.delta : p.x, y: hy ? p.y + hy.delta : p.y });
  return { state: { ...state, pip: next }, guides: { x: hx ? hx.line : null, y: hy ? hy.line : null } };
}
export function serializeLayout(state) {
  const assignments = {};
  for (const key of Object.keys(state.assignments).sort()) {
    if (typeof state.assignments[key] === 'string' && state.assignments[key]) assignments[key] = state.assignments[key];
  }
  return JSON.stringify({
    version: 1,
    canvas: { width: state.canvas.width, height: state.canvas.height },
    preset: state.preset,
    style: validateStyle(state.style),
    assignments,
    pip: { x: state.pip.x, y: state.pip.y, width: state.pip.width, height: state.pip.height },
    pipAspect: state.pipAspect ?? null,
  });
}
export function deserializeLayout(json) {
  let raw;
  try { raw = JSON.parse(json); } catch { throw new SyntaxError('invalid layout JSON'); }
  if (!raw || typeof raw !== 'object') throw new TypeError('layout must be an object');
  if (raw.version !== 1) throw new RangeError('unsupported layout version');
  return createLayout({
    canvas: raw.canvas, preset: raw.preset, style: raw.style,
    assignments: raw.assignments, pip: raw.pip, pipAspect: raw.pipAspect ?? null,
  });
}
export function applyOp(state, op) {
  if (!op || typeof op.type !== 'string') throw new TypeError('op.type is required');
  const prev = clone(state);
  const oldClip = op.cellId !== undefined ? (state.assignments[op.cellId] ?? null) : null;
  const inverseClip = () => (oldClip == null
    ? { type: 'clear', cellId: op.cellId } : { type: 'assign', cellId: op.cellId, clipId: oldClip });
  let next, inverse;
  switch (op.type) {
    case 'assign': next = assignClip(state, op.cellId, op.clipId); inverse = inverseClip(); break;
    case 'clear': next = clearCell(state, op.cellId); inverse = inverseClip(); break;
    case 'movePip': next = movePip(state, op.x, op.y);
      inverse = { type: 'movePip', x: prev.pip.x, y: prev.pip.y }; break;
    case 'resizePip': next = resizePip(state, op.width, op.height, { keepAspect: op.keepAspect ?? false });
      inverse = { type: 'resizePip', width: prev.pip.width, height: prev.pip.height, keepAspect: false }; break;
    case 'setPreset': next = setPreset(state, op.preset);
      inverse = { type: 'setPreset', preset: prev.preset }; break;
    case 'setStyle': next = setStyle(state, op.style);
      inverse = { type: 'setStyle', style: prev.style }; break;
    case 'setPipAspect': next = setPipAspect(state, op.aspectRatio);
      inverse = { type: 'setPipAspect', aspectRatio: prev.pipAspect }; break;
    case 'restore': next = clone(op.state); inverse = { type: 'restore', state: prev }; break;
    default: throw new RangeError(`unknown op: ${op.type}`);
  }
  return { state: next, inverse };
}
