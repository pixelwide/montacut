// workspace-dock-ui.mjs — pure layout/docking model (no DOM). All ops are immutable.
const DIRECTIONS = new Set(['row', 'col']);
export const COLLAPSED_SIZE = 32;
const MIN_RATIO = 0.05;
const MAX_RATIO = 0.95;
export const PANEL_SPECS = {
  media: { minSize: 180, defaultSize: 260, priority: 1 },
  preview: { minSize: 240, defaultSize: 480, priority: 5 },
  inspector: { minSize: 200, defaultSize: 280, priority: 2 },
  timeline: { minSize: 120, defaultSize: 220, priority: 4 },
  mixer: { minSize: 160, defaultSize: 200, priority: 3 },
};
const clone = (v) => JSON.parse(JSON.stringify(v));
const fail = (msg) => { throw new Error(msg); };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const panelNode = (id) => ({ type: 'panel', id });
const splitNode = (direction, ratio, first, second) => ({ type: 'split', direction, ratio, first, second });
export function createLayout() {
  const panels = {};
  for (const [id, spec] of Object.entries(PANEL_SPECS)) {
    panels[id] = { id, ...spec, collapsed: false, hidden: false };
  }
  const root = splitNode('col', 0.72,
    splitNode('row', 0.3, panelNode('media'), splitNode('row', 0.68, panelNode('preview'), panelNode('inspector'))),
    splitNode('row', 0.72, panelNode('timeline'), panelNode('mixer')));
  return { preset: 'default', panels, root };
}
export const createEmptyLayout = () => ({ preset: 'empty', panels: {}, root: null });
function builtins() {
  const review = createLayout();
  review.preset = 'review';
  review.panels.media.hidden = true;
  review.panels.mixer.hidden = true;
  return { default: createLayout(), review };
}
function validateNode(node, panels, seen) {
  if (node === null || node === undefined) return;
  if (node.type === 'panel') {
    if (!panels[node.id]) fail(`unknown panel: ${node.id}`);
    if (seen.has(node.id)) fail(`duplicate panel: ${node.id}`);
    seen.add(node.id);
    return;
  }
  if (node.type !== 'split' || !DIRECTIONS.has(node.direction)) fail('invalid split node');
  if (!(node.ratio > 0 && node.ratio < 1)) fail('invalid split ratio');
  validateNode(node.first, panels, seen);
  validateNode(node.second, panels, seen);
}
function assertPanels(layout) {
  if (!layout || typeof layout !== 'object' || !layout.panels || typeof layout.panels !== 'object') fail('invalid layout');
  for (const p of Object.values(layout.panels)) {
    const ok = p && typeof p.id === 'string' && p.minSize > 0 && p.defaultSize > 0 && typeof p.priority === 'number'
      && typeof p.collapsed === 'boolean' && typeof p.hidden === 'boolean';
    if (!ok) fail(`invalid panel record: ${p && p.id}`);
  }
}
export function assertLayout(layout) {
  assertPanels(layout);
  const seen = new Set();
  validateNode(layout.root, layout.panels, seen);
  for (const id of Object.keys(layout.panels)) if (!seen.has(id)) fail(`orphan panel: ${id}`);
  return layout;
}
export function getPanel(layout, id) {
  const panel = layout && layout.panels && layout.panels[id];
  if (!panel) fail(`unknown panel: ${id}`);
  return panel;
}
function removePanel(node, id) {
  if (!node) return { root: null, found: false };
  if (node.type === 'panel') return node.id === id ? { root: null, found: true } : { root: node, found: false };
  const a = removePanel(node.first, id);
  if (a.found) return { root: a.root === null ? node.second : { ...node, first: a.root }, found: true };
  const b = removePanel(node.second, id);
  if (b.found) return { root: b.root === null ? node.first : { ...node, second: b.root }, found: true };
  return { root: node, found: false };
}
function insertRelative(node, targetId, id, direction, ratio) {
  if (!node) return { root: null, found: false };
  if (node.type === 'panel') {
    if (node.id !== targetId) return { root: node, found: false };
    return { root: splitNode(direction, ratio, panelNode(targetId), panelNode(id)), found: true };
  }
  const a = insertRelative(node.first, targetId, id, direction, ratio);
  if (a.found) return { root: { ...node, first: a.root }, found: true };
  const b = insertRelative(node.second, targetId, id, direction, ratio);
  if (b.found) return { root: { ...node, second: b.root }, found: true };
  return { root: node, found: false };
}
export function movePanel(layout, id, targetId, direction = 'row', ratio = 0.5) {
  assertLayout(layout);
  getPanel(layout, id);
  getPanel(layout, targetId);
  if (id === targetId) fail('cannot dock panel relative to itself');
  if (!DIRECTIONS.has(direction)) fail(`invalid direction: ${direction}`);
  if (!(ratio > 0 && ratio < 1)) fail('invalid ratio');
  const removed = removePanel(layout.root, id);
  if (!removed.found) fail(`panel not in tree: ${id}`);
  const inserted = insertRelative(removed.root, targetId, id, direction, clamp(ratio, MIN_RATIO, MAX_RATIO));
  if (!inserted.found) fail(`target not in tree: ${targetId}`);
  if (JSON.stringify(inserted.root) === JSON.stringify(layout.root)) return layout;
  return { ...layout, root: inserted.root };
}
function subtreeMin(node, panels) {
  if (!node) return 0;
  if (node.type === 'panel') {
    const p = panels[node.id];
    if (p.hidden) return 0;
    return p.collapsed ? COLLAPSED_SIZE : p.minSize;
  }
  const a = subtreeMin(node.first, panels);
  const b = subtreeMin(node.second, panels);
  return node.direction === 'row' ? a + b : Math.max(a, b);
}
export function resizeSplit(layout, path, ratio, totalPx = 1000) {
  assertLayout(layout);
  if (!Array.isArray(path) || path.length === 0) fail('path must be non-empty');
  if (!(totalPx > 0)) fail('totalPx must be positive');
  let target = layout.root;
  for (const step of path) {
    if (!target || target.type !== 'split' || (step !== 'first' && step !== 'second')) fail('invalid path');
    target = target[step];
  }
  if (!target || target.type !== 'split') fail('path does not point to a split');
  const minA = subtreeMin(target.first, layout.panels);
  const minB = subtreeMin(target.second, layout.panels);
  let lo = clamp(minA / totalPx, MIN_RATIO, MAX_RATIO);
  let hi = clamp(1 - minB / totalPx, MIN_RATIO, MAX_RATIO);
  if (lo > hi) lo = hi;
  const next = clamp(ratio, lo, hi);
  if (next === target.ratio) return layout;
  const rebuild = (node, depth) => {
    if (depth === path.length) return { ...node, ratio: next };
    const step = path[depth];
    return { ...node, [step]: rebuild(node[step], depth + 1) };
  };
  return { ...layout, root: rebuild(layout.root, 0) };
}
function setFlag(layout, id, key, value) {
  const panel = getPanel(layout, id);
  if (panel[key] === value) return layout;
  return { ...layout, panels: { ...layout.panels, [id]: { ...panel, [key]: value } } };
}
export const setCollapsed = (layout, id, collapsed) => setFlag(layout, id, 'collapsed', !!collapsed);
export const setHidden = (layout, id, hidden) => setFlag(layout, id, 'hidden', !!hidden);
export const togglePanel = (layout, id) => setFlag(layout, id, 'hidden', !getPanel(layout, id).hidden);
export function planNarrow(layout, width) {
  assertLayout(layout);
  if (!(width > 0)) fail('width must be positive');
  const order = Object.values(layout.panels)
    .filter((p) => !p.hidden && !p.collapsed)
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
    .map((p) => p.id);
  let current = layout;
  const collapsed = [];
  for (const id of order) {
    if (subtreeMin(current.root, current.panels) <= width) break;
    current = setCollapsed(current, id, true);
    collapsed.push(id);
  }
  return { layout: current, collapsed };
}
export function restoreAutoCollapsed(layout, ids) {
  let current = layout;
  for (const id of ids || []) {
    if (current.panels && current.panels[id] && current.panels[id].collapsed) current = setCollapsed(current, id, false);
  }
  return current;
}
export function createState() {
  return { layout: createLayout(), presets: {} };
}
const allPresets = (state) => ({ ...builtins(), ...state.presets });
export function listPresets(state) {
  return Object.keys(allPresets(state));
}
export function applyPreset(state, name) {
  const presets = allPresets(state);
  if (!presets[name]) fail(`unknown preset: ${name}`);
  const next = clone(presets[name]);
  next.preset = name;
  if (JSON.stringify(next) === JSON.stringify(state.layout)) return state;
  return { ...state, layout: next };
}
export function savePreset(state, name, layout = state.layout) {
  if (typeof name !== 'string' || !name.trim()) fail('invalid preset name');
  if (builtins()[name]) fail(`reserved preset name: ${name}`);
  if (state.presets[name]) fail(`duplicate preset: ${name}`);
  assertLayout(layout);
  const copy = clone(layout);
  copy.preset = name;
  return { ...state, presets: { ...state.presets, [name]: copy } };
}
export function deletePreset(state, name) {
  if (builtins()[name]) fail(`cannot delete builtin preset: ${name}`);
  if (!state.presets[name]) return state;
  const { [name]: _drop, ...presets } = state.presets;
  return { ...state, presets };
}
export const serializeLayout = (layout) => JSON.stringify(assertLayout(layout));
export function deserializeLayout(text) {
  let layout;
  try { layout = JSON.parse(text); } catch { fail('invalid JSON'); }
  return clone(assertLayout(layout));
}
export function serializeState(state) {
  assertLayout(state.layout);
  return JSON.stringify(state);
}
export function deserializeState(text) {
  let state;
  try { state = JSON.parse(text); } catch { fail('invalid JSON'); }
  if (!state || typeof state !== 'object' || !state.presets || typeof state.presets !== 'object') fail('invalid state');
  assertLayout(state.layout);
  for (const name of Object.keys(state.presets)) {
    if (builtins()[name]) fail(`reserved preset name: ${name}`);
    assertLayout(state.presets[name]);
  }
  return state;
}
