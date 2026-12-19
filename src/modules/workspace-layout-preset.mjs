// workspace-layout-preset.mjs — pure workspace panel layout preset model (no DOM, no I/O, no storage).
// Panels: media, inspector, color, timeline, audioMixer. Each panel has visible / slot (left|right|bottom) / ratio.
// Ratios inside a slot sum to 1 (visible panels). Slot ratios size the left/right/bottom regions; the center stage
// takes the remainder. Every exported function is pure and returns fresh objects (inputs are never mutated).

export const LAYOUT_PRESET_VERSION = 1;
export const LAYOUT_PANELS = Object.freeze(['media', 'inspector', 'color', 'timeline', 'audioMixer']);
export const LAYOUT_SLOTS = Object.freeze(['left', 'right', 'bottom']);
export const LAYOUT_PRESET_ICONS = Object.freeze({
  edit: 'scissors',
  color: 'palette',
  audio: 'waveform',
  custom: 'bookmark',
});
export const DEFAULT_LAYOUT_PRESET_ID = 'builtin:edit';
export const BUILTIN_LAYOUT_PRESET_IDS = Object.freeze(['builtin:edit', 'builtin:color', 'builtin:audio']);
export const LAYOUT_PRESET_LIMITS = Object.freeze({
  minPanelRatio: 0.05,
  maxPanelRatio: 0.95,
  minSlotRatio: 0.08,
  maxSlotRatio: 0.6,
  maxHorizontalSlotTotal: 0.75,
  maxBottomSlotRatio: 0.65,
  maxPresetNameLength: 60,
  defaultViewport: Object.freeze({ width: 1280, height: 720 }),
});
export const LAYOUT_PANEL_MIN_SIZE = Object.freeze({
  media: Object.freeze({ minWidth: 180, minHeight: 120 }),
  inspector: Object.freeze({ minWidth: 200, minHeight: 140 }),
  color: Object.freeze({ minWidth: 200, minHeight: 140 }),
  timeline: Object.freeze({ minWidth: 160, minHeight: 120 }),
  audioMixer: Object.freeze({ minWidth: 160, minHeight: 140 }),
});
export const LAYOUT_STAGE_MIN_SIZE = Object.freeze({ width: 240, height: 180 });
export const LAYOUT_PRESET_ERROR_CODES = Object.freeze({
  INVALID_NAME: 'INVALID_NAME',
  DUPLICATE_NAME: 'DUPLICATE_NAME',
  UNKNOWN_PRESET: 'UNKNOWN_PRESET',
  BUILTIN_PRESET_IMMUTABLE: 'BUILTIN_PRESET_IMMUTABLE',
});

const EPS = 1e-9;
const LIMITS = LAYOUT_PRESET_LIMITS;

const PANEL_DEFAULTS = Object.freeze({
  media: Object.freeze({ visible: true, slot: 'left', ratio: 1 }),
  inspector: Object.freeze({ visible: true, slot: 'right', ratio: 1 }),
  color: Object.freeze({ visible: false, slot: 'right', ratio: 0.45 }),
  timeline: Object.freeze({ visible: true, slot: 'bottom', ratio: 1 }),
  audioMixer: Object.freeze({ visible: false, slot: 'bottom', ratio: 0.4 }),
});

const BUILTIN_PRESET_SPECS = Object.freeze([
  Object.freeze({
    id: 'builtin:edit',
    name: 'edit',
    label: '편집',
    icon: LAYOUT_PRESET_ICONS.edit,
    aliases: Object.freeze(['편집', 'edit']),
    slots: Object.freeze({ left: 0.2, right: 0.22, bottom: 0.28 }),
    panels: Object.freeze({
      media: Object.freeze({ visible: true, slot: 'left', ratio: 1 }),
      inspector: Object.freeze({ visible: true, slot: 'right', ratio: 1 }),
      color: Object.freeze({ visible: false, slot: 'right', ratio: 0.45 }),
      timeline: Object.freeze({ visible: true, slot: 'bottom', ratio: 1 }),
      audioMixer: Object.freeze({ visible: false, slot: 'bottom', ratio: 0.4 }),
    }),
  }),
  Object.freeze({
    id: 'builtin:color',
    name: 'color',
    label: '색상',
    icon: LAYOUT_PRESET_ICONS.color,
    aliases: Object.freeze(['색상', 'color', 'colour']),
    slots: Object.freeze({ left: 0.16, right: 0.3, bottom: 0.24 }),
    panels: Object.freeze({
      media: Object.freeze({ visible: true, slot: 'left', ratio: 1 }),
      inspector: Object.freeze({ visible: true, slot: 'right', ratio: 0.45 }),
      color: Object.freeze({ visible: true, slot: 'right', ratio: 0.55 }),
      timeline: Object.freeze({ visible: true, slot: 'bottom', ratio: 1 }),
      audioMixer: Object.freeze({ visible: false, slot: 'bottom', ratio: 0.4 }),
    }),
  }),
  Object.freeze({
    id: 'builtin:audio',
    name: 'audio',
    label: '오디오',
    icon: LAYOUT_PRESET_ICONS.audio,
    aliases: Object.freeze(['오디오', 'audio']),
    slots: Object.freeze({ left: 0.18, right: 0.22, bottom: 0.42 }),
    panels: Object.freeze({
      media: Object.freeze({ visible: true, slot: 'left', ratio: 1 }),
      inspector: Object.freeze({ visible: false, slot: 'right', ratio: 1 }),
      color: Object.freeze({ visible: false, slot: 'right', ratio: 0.5 }),
      timeline: Object.freeze({ visible: true, slot: 'bottom', ratio: 0.55 }),
      audioMixer: Object.freeze({ visible: true, slot: 'bottom', ratio: 0.45 }),
    }),
  }),
]);

// --- small pure helpers ---------------------------------------------------------------------------

const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isPositiveNumber = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;

function layoutError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function isLayoutPanel(panel) {
  return typeof panel === 'string' && LAYOUT_PANELS.includes(panel);
}

export function isLayoutSlot(slot) {
  return typeof slot === 'string' && LAYOUT_SLOTS.includes(slot);
}

function sanitizePanelRatio(value, fallback) {
  if (!isPositiveNumber(value)) return clamp(fallback, LIMITS.minPanelRatio, LIMITS.maxPanelRatio);
  return clamp(value, LIMITS.minPanelRatio, LIMITS.maxPanelRatio);
}

function sanitizeSlotRatio(value, fallback, max) {
  if (!isPositiveNumber(value)) return clamp(fallback, LIMITS.minSlotRatio, max);
  return clamp(value, LIMITS.minSlotRatio, max);
}

// Normalize a group of ratios so they sum to 1 while respecting [min, max].
function normalizeGroupRatios(entries, min, max) {
  const count = entries.length;
  if (count === 0) return {};
  if (count === 1) return { [entries[0].key]: 1 };
  const weights = entries.map((entry) => sanitizePanelRatio(entry.ratio, 1));
  const result = {};
  let active = entries.map((entry, index) => ({ key: entry.key, weight: weights[index] }));
  let remaining = 1;
  while (active.length > 0) {
    const weightSum = active.reduce((acc, item) => acc + item.weight, 0);
    const next = [];
    let consumed = 0;
    let fixed = false;
    for (const item of active) {
      const share = weightSum > 0 ? (remaining * item.weight) / weightSum : remaining / active.length;
      if (share < min - EPS) {
        result[item.key] = min;
        consumed += min;
        fixed = true;
      } else if (share > max + EPS) {
        result[item.key] = max;
        consumed += max;
        fixed = true;
      } else {
        next.push(item);
      }
    }
    if (!fixed) {
      for (const item of active) {
        result[item.key] = weightSum > 0 ? (remaining * item.weight) / weightSum : remaining / active.length;
      }
      break;
    }
    remaining -= consumed;
    active = next;
    if (remaining < 0) remaining = 0;
  }
  return result;
}

function normalizeSlotRatios(slots) {
  const src = isPlainObject(slots) ? slots : {};
  let left = sanitizeSlotRatio(src.left, 0.2, LIMITS.maxSlotRatio);
  let right = sanitizeSlotRatio(src.right, 0.22, LIMITS.maxSlotRatio);
  let bottom = sanitizeSlotRatio(src.bottom, 0.28, LIMITS.maxBottomSlotRatio);
  const horizontalTotal = left + right;
  if (horizontalTotal > LIMITS.maxHorizontalSlotTotal + EPS) {
    const scale = LIMITS.maxHorizontalSlotTotal / horizontalTotal;
    left *= scale;
    right *= scale;
  }
  left = clamp(left, LIMITS.minSlotRatio, LIMITS.maxSlotRatio);
  right = clamp(right, LIMITS.minSlotRatio, LIMITS.maxSlotRatio);
  bottom = clamp(bottom, LIMITS.minSlotRatio, LIMITS.maxBottomSlotRatio);
  return { left, right, bottom };
}

// --- layout --------------------------------------------------------------------------------------

export function normalizePresetLayout(layout) {
  const srcPanels = isPlainObject(layout) && isPlainObject(layout.panels) ? layout.panels : {};
  const srcSlots = isPlainObject(layout) && isPlainObject(layout.slots) ? layout.slots : {};

  const visibleFlags = {};
  const panelSlots = {};
  const rawRatios = {};
  for (const panel of LAYOUT_PANELS) {
    const raw = isPlainObject(srcPanels[panel]) ? srcPanels[panel] : {};
    const defaults = PANEL_DEFAULTS[panel];
    visibleFlags[panel] = typeof raw.visible === 'boolean' ? raw.visible : defaults.visible;
    panelSlots[panel] = isLayoutSlot(raw.slot) ? raw.slot : defaults.slot;
    rawRatios[panel] = sanitizePanelRatio(raw.ratio, defaults.ratio);
  }

  const finalRatios = {};
  for (const slot of LAYOUT_SLOTS) {
    const visible = LAYOUT_PANELS
      .filter((panel) => visibleFlags[panel] && panelSlots[panel] === slot)
      .map((panel) => ({ key: panel, ratio: rawRatios[panel] }));
    const group = normalizeGroupRatios(visible, LIMITS.minPanelRatio, LIMITS.maxPanelRatio);
    for (const panel of LAYOUT_PANELS) {
      if (panelSlots[panel] !== slot) continue;
      finalRatios[panel] = visibleFlags[panel] ? group[panel] : rawRatios[panel];
    }
  }

  const panels = {};
  for (const panel of LAYOUT_PANELS) {
    panels[panel] = {
      visible: visibleFlags[panel],
      slot: panelSlots[panel],
      ratio: finalRatios[panel],
    };
  }
  return {
    version: LAYOUT_PRESET_VERSION,
    slots: normalizeSlotRatios(srcSlots),
    panels,
  };
}

function findBuiltinSpec(ref) {
  if (typeof ref !== 'string') return null;
  const key = ref.trim().toLowerCase();
  if (!key) return null;
  for (const spec of BUILTIN_PRESET_SPECS) {
    if (spec.id.toLowerCase() === key) return spec;
    if (spec.name.toLowerCase() === key) return spec;
    if (spec.label.toLowerCase() === key) return spec;
    if (spec.aliases.some((alias) => alias.toLowerCase() === key)) return spec;
  }
  return null;
}

export function createLayoutPreset(ref = 'edit') {
  const spec = findBuiltinSpec(ref) || BUILTIN_PRESET_SPECS[0];
  return normalizePresetLayout({ slots: spec.slots, panels: spec.panels });
}

export function createDefaultLayout() {
  return createLayoutPreset('edit');
}

export function setLayoutPanelVisible(layout, panel, visible) {
  const next = normalizePresetLayout(layout);
  if (!isLayoutPanel(panel) || typeof visible !== 'boolean') return next;
  next.panels[panel].visible = visible;
  return normalizePresetLayout(next);
}

export function toggleLayoutPanel(layout, panel) {
  const next = normalizePresetLayout(layout);
  if (!isLayoutPanel(panel)) return next;
  next.panels[panel].visible = !next.panels[panel].visible;
  return normalizePresetLayout(next);
}

export function setLayoutPanelRatio(layout, panel, ratio) {
  const next = normalizePresetLayout(layout);
  if (!isLayoutPanel(panel) || !isPositiveNumber(ratio)) return next;
  const target = clamp(ratio, LIMITS.minPanelRatio, LIMITS.maxPanelRatio);
  if (!next.panels[panel].visible) {
    next.panels[panel].ratio = target;
    return normalizePresetLayout(next);
  }
  const slot = next.panels[panel].slot;
  const peers = LAYOUT_PANELS.filter(
    (other) => other !== panel && next.panels[other].visible && next.panels[other].slot === slot,
  );
  if (peers.length === 0) {
    next.panels[panel].ratio = 1;
    return normalizePresetLayout(next);
  }
  const peerSum = peers.reduce((acc, other) => acc + next.panels[other].ratio, 0);
  const rest = 1 - target;
  next.panels[panel].ratio = target;
  for (const other of peers) {
    next.panels[other].ratio = peerSum > 0
      ? (next.panels[other].ratio / peerSum) * rest
      : rest / peers.length;
  }
  return normalizePresetLayout(next);
}

export function setLayoutPanelSlot(layout, panel, slot) {
  const next = normalizePresetLayout(layout);
  if (!isLayoutPanel(panel) || !isLayoutSlot(slot)) return next;
  if (next.panels[panel].slot === slot) return next;
  next.panels[panel].slot = slot;
  if (next.panels[panel].visible) {
    const peers = LAYOUT_PANELS.filter(
      (other) => other !== panel && next.panels[other].visible && next.panels[other].slot === slot,
    );
    if (peers.length > 0) {
      const peerSum = peers.reduce((acc, other) => acc + next.panels[other].ratio, 0);
      next.panels[panel].ratio = 0.5;
      for (const other of peers) {
        next.panels[other].ratio = peerSum > 0
          ? (next.panels[other].ratio / peerSum) * 0.5
          : 0.5 / peers.length;
      }
    }
  }
  return normalizePresetLayout(next);
}

export function setSlotRatio(layout, slot, ratio) {
  const next = normalizePresetLayout(layout);
  if (!isLayoutSlot(slot) || !isPositiveNumber(ratio)) return next;
  next.slots[slot] = ratio;
  return normalizePresetLayout(next);
}

// --- preset library (builtin + user presets) -----------------------------------------------------

function builtinPresetRecord(spec) {
  return {
    id: spec.id,
    kind: 'builtin',
    name: spec.name,
    label: spec.label,
    aliases: [...spec.aliases],
    icon: spec.icon,
    layout: createLayoutPreset(spec.id),
    immutable: true,
  };
}

export function createPresetLibrary() {
  const presets = {};
  for (const spec of BUILTIN_PRESET_SPECS) presets[spec.id] = builtinPresetRecord(spec);
  return {
    version: LAYOUT_PRESET_VERSION,
    activePresetId: DEFAULT_LAYOUT_PRESET_ID,
    presets,
    order: [...BUILTIN_LAYOUT_PRESET_IDS],
    nextUserIndex: 1,
  };
}

function normalizePresetLibrary(library) {
  const base = createPresetLibrary();
  if (!isPlainObject(library)) return base;
  const seenIds = new Set(BUILTIN_LAYOUT_PRESET_IDS);
  const seenNames = new Set();
  for (const spec of BUILTIN_PRESET_SPECS) {
    for (const value of [spec.name, spec.label, ...spec.aliases]) seenNames.add(value.toLowerCase());
  }
  const presets = { ...base.presets };
  const order = [...base.order];
  let nextUserIndex = 1;
  let rawUsers = [];
  if (Array.isArray(library.userPresets)) {
    rawUsers = library.userPresets;
  } else if (isPlainObject(library.presets)) {
    const ids = Array.isArray(library.order) ? library.order : Object.keys(library.presets);
    for (const id of ids) {
      const preset = library.presets[id];
      if (isPlainObject(preset) && preset.kind === 'user') {
        rawUsers.push({ id: preset.id ?? id, name: preset.name, layout: preset.layout });
      }
    }
  }
  for (const raw of rawUsers) {
    if (!isPlainObject(raw)) continue;
    if (typeof raw.name !== 'string' || raw.name.trim() === '') continue;
    const name = raw.name.trim().slice(0, LIMITS.maxPresetNameLength);
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) continue;
    let id = null;
    if (typeof raw.id === 'string' && /^user:[A-Za-z0-9_-]+$/.test(raw.id) && !seenIds.has(raw.id)) {
      id = raw.id;
    } else {
      while (seenIds.has(`user:${nextUserIndex}`)) nextUserIndex += 1;
      id = `user:${nextUserIndex}`;
    }
    const numeric = /^user:(\d+)$/.exec(id);
    if (numeric) nextUserIndex = Math.max(nextUserIndex, Number(numeric[1]) + 1);
    seenIds.add(id);
    seenNames.add(nameKey);
    presets[id] = {
      id,
      kind: 'user',
      name,
      label: name,
      icon: LAYOUT_PRESET_ICONS.custom,
      layout: normalizePresetLayout(raw.layout),
      immutable: false,
    };
    order.push(id);
  }
  const activePresetId = typeof library.activePresetId === 'string' && presets[library.activePresetId]
    ? library.activePresetId
    : DEFAULT_LAYOUT_PRESET_ID;
  return { version: LAYOUT_PRESET_VERSION, activePresetId, presets, order, nextUserIndex };
}

export function resolveLayoutPreset(library, ref) {
  const lib = normalizePresetLibrary(library);
  if (typeof ref !== 'string') return null;
  const key = ref.trim();
  if (!key) return null;
  if (lib.presets[key]) return lib.presets[key];
  const lower = key.toLowerCase();
  for (const id of lib.order) {
    const preset = lib.presets[id];
    if (preset.id.toLowerCase() === lower) return preset;
    if (preset.name.toLowerCase() === lower) return preset;
    if (preset.label && preset.label.toLowerCase() === lower) return preset;
    if (Array.isArray(preset.aliases) && preset.aliases.some((alias) => alias.toLowerCase() === lower)) {
      return preset;
    }
  }
  return null;
}

export function listLayoutPresets(library) {
  const lib = normalizePresetLibrary(library);
  return lib.order.map((id) => {
    const preset = lib.presets[id];
    return {
      id: preset.id,
      kind: preset.kind,
      name: preset.name,
      label: preset.label,
      active: preset.id === lib.activePresetId,
    };
  });
}

// Icon-button descriptors for the icon-first toolbar flow.
export function listPresetButtons(library) {
  const lib = normalizePresetLibrary(library);
  return lib.order.map((id) => {
    const preset = lib.presets[id];
    const isUser = preset.kind === 'user';
    return {
      id: preset.id,
      kind: preset.kind,
      name: preset.name,
      label: preset.label,
      icon: preset.icon,
      ariaLabel: `${preset.label} 레이아웃 프리셋`,
      active: preset.id === lib.activePresetId,
      canRename: isUser,
      canDelete: isUser,
    };
  });
}

function normalizePresetName(name) {
  if (typeof name !== 'string') {
    throw layoutError(LAYOUT_PRESET_ERROR_CODES.INVALID_NAME, 'preset name must be a non-empty string');
  }
  const trimmed = name.trim();
  if (!trimmed) {
    throw layoutError(LAYOUT_PRESET_ERROR_CODES.INVALID_NAME, 'preset name must not be empty');
  }
  if (trimmed.length > LIMITS.maxPresetNameLength) {
    throw layoutError(
      LAYOUT_PRESET_ERROR_CODES.INVALID_NAME,
      `preset name must be at most ${LIMITS.maxPresetNameLength} characters`,
    );
  }
  return trimmed;
}

function assertUniquePresetName(lib, name, ignoreId = null) {
  const key = name.toLowerCase();
  for (const id of lib.order) {
    if (id === ignoreId) continue;
    const preset = lib.presets[id];
    const candidates = [preset.name, preset.label, ...(preset.aliases || [])];
    if (candidates.some((value) => typeof value === 'string' && value.toLowerCase() === key)) {
      throw layoutError(LAYOUT_PRESET_ERROR_CODES.DUPLICATE_NAME, `preset name already in use: ${name}`);
    }
  }
}

function requirePreset(lib, ref) {
  const preset = resolveLayoutPreset(lib, ref);
  if (!preset) {
    throw layoutError(LAYOUT_PRESET_ERROR_CODES.UNKNOWN_PRESET, `unknown layout preset: ${String(ref)}`);
  }
  return preset;
}

export function activatePreset(library, ref) {
  const lib = normalizePresetLibrary(library);
  const preset = requirePreset(lib, ref);
  return { ...lib, activePresetId: preset.id };
}

export function saveUserPreset(library, name, layout, options = {}) {
  const lib = normalizePresetLibrary(library);
  const cleanName = normalizePresetName(name);
  assertUniquePresetName(lib, cleanName);
  let nextUserIndex = lib.nextUserIndex;
  while (lib.presets[`user:${nextUserIndex}`]) nextUserIndex += 1;
  const id = `user:${nextUserIndex}`;
  const record = {
    id,
    kind: 'user',
    name: cleanName,
    label: cleanName,
    icon: LAYOUT_PRESET_ICONS.custom,
    layout: normalizePresetLayout(layout),
    immutable: false,
  };
  const activate = isPlainObject(options) && options.activate === true;
  return {
    version: LAYOUT_PRESET_VERSION,
    activePresetId: activate ? id : lib.activePresetId,
    presets: { ...lib.presets, [id]: record },
    order: [...lib.order, id],
    nextUserIndex: nextUserIndex + 1,
  };
}

export function renameUserPreset(library, ref, newName) {
  const lib = normalizePresetLibrary(library);
  const preset = requirePreset(lib, ref);
  if (preset.kind !== 'user') {
    throw layoutError(
      LAYOUT_PRESET_ERROR_CODES.BUILTIN_PRESET_IMMUTABLE,
      `builtin preset cannot be renamed: ${preset.id}`,
    );
  }
  const cleanName = normalizePresetName(newName);
  assertUniquePresetName(lib, cleanName, preset.id);
  return {
    ...lib,
    presets: {
      ...lib.presets,
      [preset.id]: { ...preset, name: cleanName, label: cleanName },
    },
  };
}

export function deleteUserPreset(library, ref) {
  const lib = normalizePresetLibrary(library);
  const preset = requirePreset(lib, ref);
  if (preset.kind !== 'user') {
    throw layoutError(
      LAYOUT_PRESET_ERROR_CODES.BUILTIN_PRESET_IMMUTABLE,
      `builtin preset cannot be deleted: ${preset.id}`,
    );
  }
  const presets = { ...lib.presets };
  delete presets[preset.id];
  return {
    ...lib,
    activePresetId: lib.activePresetId === preset.id ? DEFAULT_LAYOUT_PRESET_ID : lib.activePresetId,
    presets,
    order: lib.order.filter((id) => id !== preset.id),
  };
}

// --- preset switch plan / diff -------------------------------------------------------------------

export function diffLayouts(before, after) {
  const b = normalizePresetLayout(before);
  const a = normalizePresetLayout(after);
  const changes = [];
  const panelStates = [];
  for (const panel of LAYOUT_PANELS) {
    const bp = b.panels[panel];
    const ap = a.panels[panel];
    const visibleChanged = bp.visible !== ap.visible;
    const slotChanged = bp.slot !== ap.slot;
    const ratioChanged = Math.abs(bp.ratio - ap.ratio) > EPS;
    if (visibleChanged) changes.push({ type: 'visibility', panel, before: bp.visible, after: ap.visible });
    if (slotChanged) changes.push({ type: 'slot', panel, before: bp.slot, after: ap.slot });
    if (ratioChanged) changes.push({ type: 'ratio', panel, before: bp.ratio, after: ap.ratio });
    panelStates.push({
      panel,
      before: { ...bp },
      after: { ...ap },
      visibleChanged,
      slotChanged,
      ratioChanged,
      changed: visibleChanged || slotChanged || ratioChanged,
    });
  }
  const slotRatioChanges = [];
  for (const slot of LAYOUT_SLOTS) {
    if (Math.abs(b.slots[slot] - a.slots[slot]) > EPS) {
      slotRatioChanges.push({ slot, before: b.slots[slot], after: a.slots[slot] });
    }
  }
  const changed = changes.length > 0 || slotRatioChanges.length > 0;
  return { changed, panelStates, changes, slotRatioChanges, before: b, after: a };
}

export function planPresetSwitch(layout, library, ref) {
  const lib = normalizePresetLibrary(library);
  const preset = requirePreset(lib, ref);
  const current = normalizePresetLayout(layout);
  const target = normalizePresetLayout(preset.layout);
  const diff = diffLayouts(current, target);
  return {
    presetId: preset.id,
    presetName: preset.name,
    presetLabel: preset.label,
    presetKind: preset.kind,
    icon: preset.icon,
    changed: diff.changed,
    before: diff.before,
    after: diff.after,
    panelStates: diff.panelStates,
    changes: diff.changes,
    slotRatioChanges: diff.slotRatioChanges,
  };
}

export function switchPreset(state, ref) {
  const src = isPlainObject(state) ? state : {};
  const lib = normalizePresetLibrary(src.library);
  const currentLayout = src.layout === undefined || src.layout === null
    ? resolveLayoutPreset(lib, lib.activePresetId).layout
    : normalizePresetLayout(src.layout);
  const plan = planPresetSwitch(currentLayout, lib, ref);
  return {
    library: { ...lib, activePresetId: plan.presetId },
    layout: plan.after,
    plan,
  };
}

// --- viewport resize plan ------------------------------------------------------------------------

// Distribute `total` px across items by weight while honoring minimum sizes.
function distributeSpace(total, items) {
  const count = items.length;
  if (count === 0) return { sizes: {}, adjusted: false };
  const safeTotal = Number.isFinite(total) && total > 0 ? total : 0;
  const mins = items.map((item) => (Number.isFinite(item.min) && item.min > 0 ? item.min : 0));
  const weights = items.map((item) => (Number.isFinite(item.weight) && item.weight > 0 ? item.weight : 0));
  const minSum = mins.reduce((acc, value) => acc + value, 0);
  if (safeTotal <= 0) {
    return {
      sizes: Object.fromEntries(items.map((item) => [item.key, 0])),
      adjusted: true,
    };
  }
  if (minSum >= safeTotal - EPS) {
    const sizes = {};
    items.forEach((item, index) => {
      sizes[item.key] = minSum > 0 ? (safeTotal * mins[index]) / minSum : safeTotal / count;
    });
    return { sizes, adjusted: minSum > safeTotal + EPS };
  }
  const sizes = {};
  let active = items.map((item, index) => ({ key: item.key, weight: weights[index], min: mins[index] }));
  let remaining = safeTotal;
  let adjusted = false;
  while (active.length > 0) {
    const weightSum = active.reduce((acc, item) => acc + item.weight, 0);
    const next = [];
    let consumed = 0;
    for (const item of active) {
      const share = weightSum > 0 ? (remaining * item.weight) / weightSum : remaining / active.length;
      if (share < item.min - EPS) {
        sizes[item.key] = item.min;
        consumed += item.min;
        adjusted = true;
      } else {
        next.push(item);
      }
    }
    if (next.length === active.length) {
      const nextWeightSum = next.reduce((acc, item) => acc + item.weight, 0);
      for (const item of next) {
        sizes[item.key] = nextWeightSum > 0
          ? (remaining * item.weight) / nextWeightSum
          : remaining / next.length;
      }
      break;
    }
    remaining = Math.max(0, remaining - consumed);
    active = next;
  }
  return { sizes, adjusted };
}

export function planWindowResize(layout, viewport) {
  const normalized = normalizePresetLayout(layout);
  const adjustments = [];
  const defaults = LIMITS.defaultViewport;
  let width = defaults.width;
  let height = defaults.height;
  if (isPlainObject(viewport)) {
    if (Number.isFinite(viewport.width) && viewport.width > 0) width = viewport.width;
    else adjustments.push({ kind: 'viewport', axis: 'width', requested: viewport.width, actual: width });
    if (Number.isFinite(viewport.height) && viewport.height > 0) height = viewport.height;
    else adjustments.push({ kind: 'viewport', axis: 'height', requested: viewport.height, actual: height });
  } else {
    adjustments.push({ kind: 'viewport', axis: 'both', requested: viewport, actual: { width, height } });
  }

  const visibleBySlot = { left: [], right: [], bottom: [] };
  for (const panel of LAYOUT_PANELS) {
    const entry = normalized.panels[panel];
    if (entry.visible) visibleBySlot[entry.slot].push(panel);
  }
  const active = {
    left: visibleBySlot.left.length > 0,
    right: visibleBySlot.right.length > 0,
    bottom: visibleBySlot.bottom.length > 0,
  };
  const minLeft = active.left
    ? Math.max(...visibleBySlot.left.map((panel) => LAYOUT_PANEL_MIN_SIZE[panel].minWidth))
    : 0;
  const minRight = active.right
    ? Math.max(...visibleBySlot.right.map((panel) => LAYOUT_PANEL_MIN_SIZE[panel].minWidth))
    : 0;
  const minBottom = active.bottom
    ? Math.max(...visibleBySlot.bottom.map((panel) => LAYOUT_PANEL_MIN_SIZE[panel].minHeight))
    : 0;

  const leftWeight = active.left ? normalized.slots.left : 0;
  const rightWeight = active.right ? normalized.slots.right : 0;
  const centerWidthWeight = Math.max(0.01, 1 - leftWeight - rightWeight);
  const horizontalItems = [];
  if (active.left) horizontalItems.push({ key: 'left', weight: leftWeight, min: minLeft });
  if (active.right) horizontalItems.push({ key: 'right', weight: rightWeight, min: minRight });
  horizontalItems.push({ key: 'center', weight: centerWidthWeight, min: LAYOUT_STAGE_MIN_SIZE.width });
  const horizontal = distributeSpace(width, horizontalItems);
  const horizontalWeightSum = horizontalItems.reduce((acc, item) => acc + item.weight, 0);
  for (const item of horizontalItems) {
    const desired = horizontalWeightSum > 0 ? (width * item.weight) / horizontalWeightSum : width / horizontalItems.length;
    const actual = horizontal.sizes[item.key];
    if (Math.abs(desired - actual) > 1e-6) {
      adjustments.push({ kind: 'min-size', axis: 'horizontal', target: item.key, requested: desired, actual });
    }
  }

  const bottomWeight = active.bottom ? normalized.slots.bottom : 0;
  const centerHeightWeight = Math.max(0.01, 1 - bottomWeight);
  const verticalItems = [];
  if (active.bottom) verticalItems.push({ key: 'bottom', weight: bottomWeight, min: minBottom });
  verticalItems.push({ key: 'center', weight: centerHeightWeight, min: LAYOUT_STAGE_MIN_SIZE.height });
  const vertical = distributeSpace(height, verticalItems);
  const verticalWeightSum = verticalItems.reduce((acc, item) => acc + item.weight, 0);
  for (const item of verticalItems) {
    const desired = verticalWeightSum > 0 ? (height * item.weight) / verticalWeightSum : height / verticalItems.length;
    const actual = vertical.sizes[item.key];
    if (Math.abs(desired - actual) > 1e-6) {
      adjustments.push({ kind: 'min-size', axis: 'vertical', target: item.key, requested: desired, actual });
    }
  }

  const leftWidth = active.left ? horizontal.sizes.left : 0;
  const rightWidth = active.right ? horizontal.sizes.right : 0;
  const centerX = leftWidth;
  const centerWidth = Math.max(0, width - leftWidth - rightWidth);
  const bottomHeight = active.bottom ? vertical.sizes.bottom : 0;
  const centerHeight = Math.max(0, height - bottomHeight);

  const slots = {
    left: {
      active: active.left,
      x: 0,
      y: 0,
      width: leftWidth,
      height,
      ratio: width > 0 ? leftWidth / width : 0,
      minSize: minLeft,
    },
    right: {
      active: active.right,
      x: width - rightWidth,
      y: 0,
      width: rightWidth,
      height,
      ratio: width > 0 ? rightWidth / width : 0,
      minSize: minRight,
    },
    bottom: {
      active: active.bottom,
      x: centerX,
      y: centerHeight,
      width: centerWidth,
      height: bottomHeight,
      ratio: height > 0 ? bottomHeight / height : 0,
      minSize: minBottom,
    },
  };
  const center = {
    x: centerX,
    y: 0,
    width: centerWidth,
    height: centerHeight,
    minWidth: LAYOUT_STAGE_MIN_SIZE.width,
    minHeight: LAYOUT_STAGE_MIN_SIZE.height,
  };

  const panels = {};
  const effectivePanels = {};
  for (const panel of LAYOUT_PANELS) {
    const entry = normalized.panels[panel];
    if (!entry.visible) {
      panels[panel] = { visible: false, slot: entry.slot, x: 0, y: 0, width: 0, height: 0 };
      effectivePanels[panel] = null;
      continue;
    }
    const peers = visibleBySlot[entry.slot];
    const slotRect = slots[entry.slot];
    const weightSum = peers.reduce((acc, id) => acc + normalized.panels[id].ratio, 0);
    if (entry.slot === 'bottom') {
      const items = peers.map((id) => ({
        key: id,
        weight: normalized.panels[id].ratio,
        min: LAYOUT_PANEL_MIN_SIZE[id].minWidth,
      }));
      const distributed = distributeSpace(slotRect.width, items);
      for (const item of items) {
        const desired = weightSum > 0
          ? (slotRect.width * item.weight) / weightSum
          : slotRect.width / items.length;
        const actual = distributed.sizes[item.key];
        if (Math.abs(desired - actual) > 1e-6) {
          adjustments.push({ kind: 'min-size', axis: 'panel-width', target: item.key, requested: desired, actual });
        }
      }
      let cursorX = slotRect.x;
      for (const id of peers) {
        const rectWidth = distributed.sizes[id];
        panels[id] = {
          visible: true,
          slot: entry.slot,
          x: cursorX,
          y: slotRect.y,
          width: rectWidth,
          height: slotRect.height,
        };
        effectivePanels[id] = slotRect.width > 0 ? rectWidth / slotRect.width : 0;
        cursorX += rectWidth;
      }
      continue;
    }
    // left / right slots stack panels vertically
    const items = peers.map((id) => ({
      key: id,
      weight: normalized.panels[id].ratio,
      min: LAYOUT_PANEL_MIN_SIZE[id].minHeight,
    }));
    const distributed = distributeSpace(slotRect.height, items);
    for (const item of items) {
      const desired = weightSum > 0
        ? (slotRect.height * item.weight) / weightSum
        : slotRect.height / items.length;
      const actual = distributed.sizes[item.key];
      if (Math.abs(desired - actual) > 1e-6) {
        adjustments.push({ kind: 'min-size', axis: 'panel-height', target: item.key, requested: desired, actual });
      }
    }
    let cursorY = slotRect.y;
    for (const id of peers) {
      const rectHeight = distributed.sizes[id];
      panels[id] = {
        visible: true,
        slot: entry.slot,
        x: slotRect.x,
        y: cursorY,
        width: slotRect.width,
        height: rectHeight,
      };
      effectivePanels[id] = slotRect.height > 0 ? rectHeight / slotRect.height : 0;
      cursorY += rectHeight;
    }
  }
  return {
    viewport: { width, height },
    layout: normalized,
    center,
    slots,
    panels,
    effectiveRatios: {
      slots: {
        left: slots.left.ratio,
        right: slots.right.ratio,
        bottom: slots.bottom.ratio,
      },
      panels: effectivePanels,
    },
    adjusted: adjustments.length > 0,
    adjustments,
  };
}

// --- serialization -------------------------------------------------------------------------------

function layoutToPlain(layout) {
  const normalized = normalizePresetLayout(layout);
  const panels = {};
  for (const panel of LAYOUT_PANELS) panels[panel] = { ...normalized.panels[panel] };
  return { version: LAYOUT_PRESET_VERSION, slots: { ...normalized.slots }, panels };
}

function libraryToPlain(library) {
  const lib = normalizePresetLibrary(library);
  const userPresets = lib.order
    .filter((id) => lib.presets[id].kind === 'user')
    .map((id) => {
      const preset = lib.presets[id];
      return { id: preset.id, name: preset.name, layout: layoutToPlain(preset.layout) };
    });
  return { version: LAYOUT_PRESET_VERSION, activePresetId: lib.activePresetId, userPresets };
}

function parseMaybeJson(input) {
  if (typeof input !== 'string') return input;
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

export function serializePresetLayout(layout) {
  return JSON.stringify(layoutToPlain(layout));
}

export function deserializePresetLayout(input) {
  const parsed = parseMaybeJson(input);
  if (!isPlainObject(parsed)) return createDefaultLayout();
  return normalizePresetLayout(parsed);
}

export function serializeLayoutPresetLibrary(library) {
  return JSON.stringify(libraryToPlain(library));
}

export function deserializeLayoutPresetLibrary(input) {
  const parsed = parseMaybeJson(input);
  if (!isPlainObject(parsed)) return createPresetLibrary();
  return normalizePresetLibrary(parsed);
}

export function serializeWorkspaceLayout(state) {
  const src = isPlainObject(state) ? state : {};
  const library = normalizePresetLibrary(src.library);
  const layout = src.layout === undefined || src.layout === null
    ? resolveLayoutPreset(library, library.activePresetId).layout
    : normalizePresetLayout(src.layout);
  return JSON.stringify({
    version: LAYOUT_PRESET_VERSION,
    library: libraryToPlain(library),
    layout: layoutToPlain(layout),
  });
}

export function deserializeWorkspaceLayout(input) {
  const parsed = parseMaybeJson(input);
  if (!isPlainObject(parsed)) {
    const library = createPresetLibrary();
    return { library, layout: resolveLayoutPreset(library, library.activePresetId).layout };
  }
  const library = isPlainObject(parsed.library)
    ? normalizePresetLibrary(parsed.library)
    : createPresetLibrary();
  const layout = parsed.layout === undefined || parsed.layout === null
    ? resolveLayoutPreset(library, library.activePresetId).layout
    : normalizePresetLayout(parsed.layout);
  return { library, layout };
}

// --- AI recipes ----------------------------------------------------------------------------------

function applyPresetRefToLayout(layout, ref, library) {
  if (typeof ref !== 'string') return layout;
  if (library) {
    const preset = resolveLayoutPreset(library, ref);
    if (!preset) return layout;
    return normalizePresetLayout(preset.layout);
  }
  const spec = findBuiltinSpec(ref);
  if (!spec) return layout;
  return createLayoutPreset(spec.id);
}

function applyLayoutStep(layout, step, library) {
  if (typeof step === 'string') return applyPresetRefToLayout(layout, step, library);
  if (!isPlainObject(step)) return layout;
  const type = typeof step.type === 'string' ? step.type.trim().toLowerCase() : '';
  switch (type) {
    case 'preset':
    case 'apply':
    case 'switch':
      return applyPresetRefToLayout(layout, step.preset ?? step.id ?? step.name, library);
    case 'reset':
      return createLayoutPreset(step.preset ?? 'edit');
    case 'show':
      return setLayoutPanelVisible(layout, step.panel, true);
    case 'hide':
      return setLayoutPanelVisible(layout, step.panel, false);
    case 'toggle':
      return toggleLayoutPanel(layout, step.panel);
    case 'ratio':
    case 'setratio':
      return setLayoutPanelRatio(layout, step.panel, step.ratio);
    case 'slot':
    case 'move':
      return setLayoutPanelSlot(layout, step.panel, step.slot);
    case 'slotratio':
      return setSlotRatio(layout, step.slot, step.ratio);
    default:
      return layout;
  }
}

export function applyLayoutRecipe(layout, recipe, library = null) {
  let next = normalizePresetLayout(layout);
  if (typeof recipe === 'string') return applyPresetRefToLayout(next, recipe, library);
  if (Array.isArray(recipe)) {
    for (const step of recipe) next = applyLayoutStep(next, step, library);
    return next;
  }
  if (!isPlainObject(recipe)) return next;
  if (recipe.reset) next = createLayoutPreset(recipe.preset ?? 'edit');
  else if (recipe.preset !== undefined) next = applyPresetRefToLayout(next, recipe.preset, library);
  if (isPlainObject(recipe.slots)) {
    for (const slot of LAYOUT_SLOTS) {
      if (recipe.slots[slot] !== undefined) next = setSlotRatio(next, slot, recipe.slots[slot]);
    }
  }
  if (isPlainObject(recipe.panels)) {
    for (const panel of LAYOUT_PANELS) {
      if (!(panel in recipe.panels)) continue;
      const value = recipe.panels[panel];
      if (typeof value === 'boolean') {
        next = setLayoutPanelVisible(next, panel, value);
      } else if (isPlainObject(value)) {
        if (value.slot !== undefined) next = setLayoutPanelSlot(next, panel, value.slot);
        if (typeof value.visible === 'boolean') next = setLayoutPanelVisible(next, panel, value.visible);
        if (value.ratio !== undefined) next = setLayoutPanelRatio(next, panel, value.ratio);
      }
    }
  }
  return next;
}

export function applyWorkspaceRecipe(state, recipe) {
  const src = isPlainObject(state) ? state : {};
  let library = normalizePresetLibrary(src.library);
  let layout = src.layout === undefined || src.layout === null
    ? resolveLayoutPreset(library, library.activePresetId).layout
    : normalizePresetLayout(src.layout);
  const steps = typeof recipe === 'string'
    ? [recipe]
    : Array.isArray(recipe)
      ? recipe
      : isPlainObject(recipe)
        ? [recipe]
        : [];
  for (const step of steps) {
    if (typeof step === 'string') {
      try {
        const result = switchPreset({ library, layout }, step);
        library = result.library;
        layout = result.layout;
      } catch {
        // unknown preset reference: skip step
      }
      continue;
    }
    if (!isPlainObject(step)) continue;
    const type = typeof step.type === 'string' ? step.type.trim().toLowerCase() : '';
    if (!type) {
      layout = applyLayoutRecipe(layout, step, library);
      continue;
    }
    try {
      if (type === 'preset' || type === 'switch' || type === 'activate' || type === 'apply') {
        const ref = step.preset ?? step.id ?? step.name ?? step.presetId;
        const result = switchPreset({ library, layout }, ref);
        library = result.library;
        layout = result.layout;
      } else if (type === 'save' || type === 'savelayout') {
        const target = step.layout !== undefined ? normalizePresetLayout(step.layout) : layout;
        library = saveUserPreset(library, step.name, target, { activate: step.activate === true });
        if (step.activate === true) layout = target;
      } else if (type === 'rename') {
        const ref = step.id ?? step.preset ?? step.name;
        library = renameUserPreset(library, ref, step.newName ?? step.to);
      } else if (type === 'delete' || type === 'remove') {
        const ref = step.preset ?? step.id ?? step.name;
        const preset = resolveLayoutPreset(library, ref);
        const wasActive = preset !== null && library.activePresetId === preset.id;
        library = deleteUserPreset(library, ref);
        if (wasActive) {
          layout = normalizePresetLayout(resolveLayoutPreset(library, library.activePresetId).layout);
        }
      } else {
        layout = applyLayoutStep(layout, step, library);
      }
    } catch {
      // defensive: invalid recipe step is skipped, state stays unchanged
    }
  }
  return { library, layout };
}
