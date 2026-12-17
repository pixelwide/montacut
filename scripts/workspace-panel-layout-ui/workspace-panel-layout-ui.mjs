// Pure workspace panel layout module (no DOM, no I/O).
// Visible ratios are clamped to [MIN_RATIO, MAX_RATIO] and renormalized to sum 1; hidden ratios are clamped only.

export const LAYOUT_VERSION = 1;
export const PANELS = Object.freeze(['media', 'preview', 'timeline', 'inspector']);
export const MIN_RATIO = 0.1;
export const MAX_RATIO = 0.9;
export const PRESET_NAMES = Object.freeze(['edit', 'color', 'audio', 'minimal']);

const EPS = 1e-9;
const DEFAULT_PRESET = 'edit';

const PRESET_SPECS = Object.freeze({
  edit: { media: [true, 0.2], preview: [true, 0.5], timeline: [true, 0.3], inspector: [false, 0.2] },
  color: { media: [true, 0.15], preview: [true, 0.4], timeline: [true, 0.25], inspector: [true, 0.2] },
  audio: { media: [true, 0.2], preview: [true, 0.2], timeline: [true, 0.35], inspector: [true, 0.25] },
  minimal: { media: [false, 0.3], preview: [true, 0.65], timeline: [true, 0.35], inspector: [false, 0.2] },
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const isPanel = (panel) => typeof panel === 'string' && PANELS.includes(panel);

function sanitizeRatio(value, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1) {
    return clamp(fallback, MIN_RATIO, MAX_RATIO);
  }
  return clamp(value, MIN_RATIO, MAX_RATIO);
}

// Distribute 1.0 across a group of visible panels while honoring bounds.
function normalizeGroup(entries) {
  const n = entries.length;
  if (n === 0) return {};
  if (n === 1) return { [entries[0].panel]: 1 };
  const sum0 = entries.reduce((acc, e) => acc + e.ratio, 0);
  if (Math.abs(sum0 - 1) <= 1e-9 && entries.every((e) => e.ratio >= MIN_RATIO && e.ratio <= MAX_RATIO)) {
    return Object.fromEntries(entries.map((e) => [e.panel, e.ratio]));
  }

  let active = entries.map((e) => ({ panel: e.panel, value: e.ratio }));
  const out = {};
  let remaining = 1;

  while (active.length > 0) {
    const sum = active.reduce((acc, a) => acc + a.value, 0);
    if (!(sum > 0)) {
      const even = remaining / active.length;
      for (const a of active) out[a.panel] = even;
      break;
    }
    const next = [];
    let consumed = 0;
    for (const a of active) {
      const scaled = (remaining * a.value) / sum;
      if (scaled < MIN_RATIO - EPS) {
        out[a.panel] = MIN_RATIO;
        consumed += MIN_RATIO;
      } else if (scaled > MAX_RATIO + EPS) {
        out[a.panel] = MAX_RATIO;
        consumed += MAX_RATIO;
      } else {
        next.push(a);
      }
    }
    if (next.length === active.length) {
      for (const a of active) out[a.panel] = (remaining * a.value) / sum;
      break;
    }
    remaining -= consumed;
    active = next;
  }
  return out;
}

function fallbackSpec(name) {
  const key = typeof name === 'string' ? name.trim().toLowerCase() : '';
  return PRESET_SPECS[key] ? key : DEFAULT_PRESET;
}

function layoutFromSpec(name) {
  const spec = PRESET_SPECS[fallbackSpec(name)];
  const panels = {};
  for (const panel of PANELS) {
    panels[panel] = { visible: spec[panel][0], ratio: spec[panel][1] };
  }
  return { version: LAYOUT_VERSION, panels };
}

export function isPanelName(panel) {
  return isPanel(panel);
}

export function createLayout(preset = DEFAULT_PRESET) {
  return normalizeLayout(layoutFromSpec(preset));
}

export function normalizeLayout(layout) {
  const fallback = PRESET_SPECS[DEFAULT_PRESET];
  const src = layout && typeof layout === 'object' && layout.panels && typeof layout.panels === 'object'
    ? layout.panels
    : {};
  const flags = {};
  const ratios = {};
  const visibleEntries = [];
  for (const panel of PANELS) {
    const entry = src[panel] && typeof src[panel] === 'object' ? src[panel] : {};
    const def = fallback[panel];
    flags[panel] = typeof entry.visible === 'boolean' ? entry.visible : def[0];
    ratios[panel] = sanitizeRatio(entry.ratio, def[1]);
    if (flags[panel]) visibleEntries.push({ panel, ratio: ratios[panel] });
  }
  const visibleRatios = normalizeGroup(visibleEntries);
  const panels = {};
  for (const panel of PANELS) {
    panels[panel] = {
      visible: flags[panel],
      ratio: flags[panel] ? visibleRatios[panel] : ratios[panel],
    };
  }
  return { version: LAYOUT_VERSION, panels };
}

export function setPanelVisible(layout, panel, visible) {
  const next = normalizeLayout(layout);
  if (!isPanel(panel) || typeof visible !== 'boolean') return next;
  next.panels[panel].visible = visible;
  return normalizeLayout(next);
}

export function togglePanel(layout, panel) {
  const next = normalizeLayout(layout);
  if (!isPanel(panel)) return next;
  next.panels[panel].visible = !next.panels[panel].visible;
  return normalizeLayout(next);
}

export function setPanelRatio(layout, panel, ratio) {
  const next = normalizeLayout(layout);
  if (!isPanel(panel)) return next;
  const target = sanitizeRatio(ratio, next.panels[panel].ratio);
  const raw = { panels: {} };
  for (const p of PANELS) raw.panels[p] = { ...next.panels[p] };
  if (!next.panels[panel].visible) {
    raw.panels[panel].ratio = target;
    return normalizeLayout(raw);
  }
  const others = PANELS.filter((p) => p !== panel && next.panels[p].visible);
  if (others.length === 0) {
    raw.panels[panel].ratio = 1;
    return normalizeLayout(raw);
  }
  const sumOthers = others.reduce((acc, p) => acc + next.panels[p].ratio, 0);
  raw.panels[panel].ratio = target;
  for (const p of others) {
    raw.panels[p].ratio = sumOthers > 0
      ? (next.panels[p].ratio / sumOthers) * (1 - target)
      : (1 - target) / others.length;
  }
  return normalizeLayout(raw);
}

export function applyPreset(layout, preset) {
  return normalizeLayout(layoutFromSpec(preset));
}

export function detectPreset(layout) {
  const current = normalizeLayout(layout);
  for (const name of PRESET_NAMES) {
    const spec = normalizeLayout(layoutFromSpec(name));
    const matches = PANELS.every((panel) => {
      const a = current.panels[panel];
      const b = spec.panels[panel];
      if (a.visible !== b.visible) return false;
      if (!a.visible) return true;
      return Math.abs(a.ratio - b.ratio) <= 1e-6;
    });
    if (matches) return name;
  }
  return null;
}

export function serializeLayout(layout) {
  const normalized = normalizeLayout(layout);
  const panels = {};
  for (const panel of PANELS) panels[panel] = { ...normalized.panels[panel] };
  return JSON.stringify({ version: LAYOUT_VERSION, panels });
}

export function deserializeLayout(text) {
  let parsed = text;
  if (typeof text === 'string') {
    try {
      parsed = JSON.parse(text);
    } catch {
      return createLayout(DEFAULT_PRESET);
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return createLayout(DEFAULT_PRESET);
  }
  return normalizeLayout(parsed);
}

function applyStep(layout, step) {
  if (typeof step === 'string') return applyPreset(layout, step);
  if (!step || typeof step !== 'object') return layout;
  const type = typeof step.type === 'string' ? step.type.toLowerCase() : '';
  switch (type) {
    case 'preset':
      return applyPreset(layout, step.preset ?? step.name);
    case 'reset':
      return createLayout(step.preset ?? DEFAULT_PRESET);
    case 'show':
      return setPanelVisible(layout, step.panel, true);
    case 'hide':
      return setPanelVisible(layout, step.panel, false);
    case 'toggle':
      return togglePanel(layout, step.panel);
    case 'ratio':
    case 'setratio':
      return setPanelRatio(layout, step.panel, step.ratio);
    default:
      return layout;
  }
}

// Recipe forms: preset string, array of steps, or { preset?, reset?, panels?: { [panel]: boolean | { visible?, ratio? } } }.
export function applyRecipe(layout, recipe) {
  let next = normalizeLayout(layout);
  if (typeof recipe === 'string') return applyPreset(next, recipe);
  if (Array.isArray(recipe)) {
    for (const step of recipe) next = applyStep(next, step);
    return next;
  }
  if (!recipe || typeof recipe !== 'object') return next;
  if (recipe.reset) next = createLayout(recipe.preset ?? DEFAULT_PRESET);
  else if (recipe.preset !== undefined) next = applyPreset(next, recipe.preset);
  if (recipe.panels && typeof recipe.panels === 'object' && !Array.isArray(recipe.panels)) {
    for (const [panel, value] of Object.entries(recipe.panels)) {
      if (!isPanel(panel)) continue;
      if (typeof value === 'boolean') next = setPanelVisible(next, panel, value);
      else if (value && typeof value === 'object') {
        if (typeof value.visible === 'boolean') next = setPanelVisible(next, panel, value.visible);
        if (value.ratio !== undefined) next = setPanelRatio(next, panel, value.ratio);
      }
    }
  }
  return next;
}
