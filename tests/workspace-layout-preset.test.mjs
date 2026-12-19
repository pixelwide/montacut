import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LAYOUT_PRESET_VERSION,
  LAYOUT_PANELS,
  LAYOUT_SLOTS,
  LAYOUT_PRESET_ICONS,
  DEFAULT_LAYOUT_PRESET_ID,
  BUILTIN_LAYOUT_PRESET_IDS,
  LAYOUT_PRESET_LIMITS,
  LAYOUT_PANEL_MIN_SIZE,
  LAYOUT_STAGE_MIN_SIZE,
  LAYOUT_PRESET_ERROR_CODES,
  isLayoutPanel,
  isLayoutSlot,
  normalizePresetLayout,
  createLayoutPreset,
  createDefaultLayout,
  setLayoutPanelVisible,
  toggleLayoutPanel,
  setLayoutPanelRatio,
  setLayoutPanelSlot,
  setSlotRatio,
  createPresetLibrary,
  resolveLayoutPreset,
  listLayoutPresets,
  listPresetButtons,
  activatePreset,
  saveUserPreset,
  renameUserPreset,
  deleteUserPreset,
  diffLayouts,
  planPresetSwitch,
  switchPreset,
  planWindowResize,
  serializePresetLayout,
  deserializePresetLayout,
  serializeLayoutPresetLibrary,
  deserializeLayoutPresetLibrary,
  serializeWorkspaceLayout,
  deserializeWorkspaceLayout,
  applyLayoutRecipe,
  applyWorkspaceRecipe,
} from '../src/modules/workspace-layout-preset.mjs';

const EPS = 1e-9;
const approx = (actual, expected, eps = 1e-9, label = '') => {
  assert.ok(Math.abs(actual - expected) <= eps, `${label} expected ${expected}, got ${actual}`);
};

const deepFreeze = (value) => {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
};

const visibleInSlot = (layout, slot) =>
  LAYOUT_PANELS.filter((panel) => layout.panels[panel].visible && layout.panels[panel].slot === slot);

const assertLayoutInvariants = (layout, label = '') => {
  assert.equal(layout.version, LAYOUT_PRESET_VERSION, `${label} version`);
  assert.deepEqual(Object.keys(layout.panels), [...LAYOUT_PANELS], `${label} panel keys`);
  for (const slot of LAYOUT_SLOTS) {
    const visible = visibleInSlot(layout, slot);
    const sum = visible.reduce((acc, panel) => acc + layout.panels[panel].ratio, 0);
    if (visible.length > 0) approx(sum, 1, 1e-9, `${label} ${slot} ratio sum`);
    if (visible.length === 1) {
      approx(layout.panels[visible[0]].ratio, 1, 1e-9, `${label} ${visible[0]} solo ratio`);
    } else {
      for (const panel of visible) {
        const ratio = layout.panels[panel].ratio;
        assert.ok(ratio >= LAYOUT_PRESET_LIMITS.minPanelRatio - EPS, `${label} ${panel} min ratio`);
        assert.ok(ratio <= LAYOUT_PRESET_LIMITS.maxPanelRatio + EPS, `${label} ${panel} max ratio`);
      }
    }
  }
  const { left, right, bottom } = layout.slots;
  assert.ok(left + right <= LAYOUT_PRESET_LIMITS.maxHorizontalSlotTotal + EPS, `${label} horizontal slot sum`);
  assert.ok(bottom <= LAYOUT_PRESET_LIMITS.maxBottomSlotRatio + EPS, `${label} bottom slot max`);
  for (const slot of LAYOUT_SLOTS) {
    assert.ok(layout.slots[slot] >= LAYOUT_PRESET_LIMITS.minSlotRatio - EPS, `${label} ${slot} slot min`);
  }
};

// --- builtin presets -----------------------------------------------------------------------------

test('builtin presets: edit, color, audio with icons and stable ids', () => {
  const library = createPresetLibrary();
  assert.equal(library.version, LAYOUT_PRESET_VERSION);
  assert.equal(library.activePresetId, DEFAULT_LAYOUT_PRESET_ID);
  assert.deepEqual([...BUILTIN_LAYOUT_PRESET_IDS], ['builtin:edit', 'builtin:color', 'builtin:audio']);

  const list = listLayoutPresets(library);
  assert.deepEqual(list.map((p) => p.id), ['builtin:edit', 'builtin:color', 'builtin:audio']);
  assert.deepEqual(list.map((p) => p.name), ['edit', 'color', 'audio']);
  assert.deepEqual(list.map((p) => p.label), ['편집', '색상', '오디오']);
  assert.deepEqual(list.map((p) => p.kind), ['builtin', 'builtin', 'builtin']);
  assert.deepEqual(list.map((p) => p.active), [true, false, false]);

  const buttons = listPresetButtons(library);
  assert.deepEqual(buttons.map((b) => b.icon), [
    LAYOUT_PRESET_ICONS.edit,
    LAYOUT_PRESET_ICONS.color,
    LAYOUT_PRESET_ICONS.audio,
  ]);
  for (const button of buttons) {
    assert.equal(button.canRename, false);
    assert.equal(button.canDelete, false);
    assert.ok(button.ariaLabel.includes(button.label));
    assert.ok(button.ariaLabel.includes('레이아웃'));
  }
});

test('createLayoutPreset: each builtin produces a valid normalized layout', () => {
  const edit = createLayoutPreset('edit');
  assertLayoutInvariants(edit, 'edit');
  assert.equal(edit.panels.media.visible, true);
  assert.equal(edit.panels.media.slot, 'left');
  assert.equal(edit.panels.inspector.visible, true);
  assert.equal(edit.panels.color.visible, false);
  assert.equal(edit.panels.timeline.visible, true);
  assert.equal(edit.panels.audioMixer.visible, false);

  const color = createLayoutPreset('color');
  assertLayoutInvariants(color, 'color');
  assert.equal(color.panels.color.visible, true);
  assert.equal(color.panels.color.slot, 'right');
  assert.equal(color.panels.inspector.visible, true);
  approx(color.panels.color.ratio, 0.55, 1e-9, 'color panel ratio');
  approx(color.panels.inspector.ratio, 0.45, 1e-9, 'inspector ratio');

  const audio = createLayoutPreset('audio');
  assertLayoutInvariants(audio, 'audio');
  assert.equal(audio.panels.timeline.visible, true);
  assert.equal(audio.panels.audioMixer.visible, true);
  assert.equal(audio.panels.inspector.visible, false);
  approx(audio.panels.timeline.ratio, 0.55, 1e-9, 'timeline ratio');
  approx(audio.panels.audioMixer.ratio, 0.45, 1e-9, 'audioMixer ratio');
  assert.equal(audio.slots.bottom, 0.42);
});

test('createLayoutPreset: aliases and labels resolve, unknown falls back to edit', () => {
  const color = createLayoutPreset('color');
  assert.deepEqual(createLayoutPreset('색상'), color);
  assert.deepEqual(createLayoutPreset('COLOUR'), color);
  assert.deepEqual(createLayoutPreset('builtin:color'), color);
  assert.deepEqual(createLayoutPreset('오디오'), createLayoutPreset('audio'));
  assert.deepEqual(createLayoutPreset('nope'), createLayoutPreset('edit'));
  assert.deepEqual(createLayoutPreset(null), createLayoutPreset('edit'));
  assert.deepEqual(createDefaultLayout(), createLayoutPreset('edit'));
  assert.equal(isLayoutPanel('media'), true);
  assert.equal(isLayoutPanel('preview'), false);
  assert.equal(isLayoutSlot('bottom'), true);
  assert.equal(isLayoutSlot('top'), false);
});

// --- normalization / invalid input defense -------------------------------------------------------

test('normalizePresetLayout: null/invalid roots fall back to default edit layout', () => {
  const expected = createLayoutPreset('edit');
  for (const input of [null, undefined, [], 'text', 42, true]) {
    assert.deepEqual(normalizePresetLayout(input), expected);
  }
});

test('normalizePresetLayout: null entries, unknown panels, bad fields use safe defaults', () => {
  const input = {
    slots: null,
    panels: {
      media: null,
      inspector: 'bad',
      color: [],
      timeline: { visible: 'yes', slot: 'top', ratio: 'big' },
      audioMixer: { visible: false, slot: 'left', ratio: 0 },
      ghost: { visible: true, slot: 'left', ratio: 1 },
    },
  };
  const result = normalizePresetLayout(input);
  assertLayoutInvariants(result, 'null-entry');
  assert.equal(result.panels.media.visible, true);
  assert.equal(result.panels.inspector.visible, true);
  assert.equal(result.panels.color.visible, false);
  assert.equal(result.panels.timeline.visible, true);
  assert.equal(result.panels.timeline.slot, 'bottom');
  approx(result.panels.timeline.ratio, 1);
  // valid slot is kept for hidden panels; invalid ratio falls back to the panel default
  assert.equal(result.panels.audioMixer.visible, false);
  assert.equal(result.panels.audioMixer.slot, 'left');
  approx(result.panels.audioMixer.ratio, 0.4);
  assert.equal('ghost' in result.panels, false);
});

test('normalizePresetLayout: ratio sums above 1 are renormalized within bounds', () => {
  const result = normalizePresetLayout({
    panels: {
      inspector: { visible: true, slot: 'right', ratio: 0.8 },
      color: { visible: true, slot: 'right', ratio: 0.6 },
    },
  });
  assertLayoutInvariants(result, 'sum>1');
  approx(result.panels.inspector.ratio + result.panels.color.ratio, 1);
  approx(result.panels.inspector.ratio, 0.8 / 1.4, 1e-9, 'proportional inspector');
  approx(result.panels.color.ratio, 0.6 / 1.4, 1e-9, 'proportional color');
});

test('normalizePresetLayout: out-of-range ratios clamp to [0.05, 0.95] then normalize', () => {
  const result = normalizePresetLayout({
    panels: {
      inspector: { visible: true, slot: 'right', ratio: 0.99 },
      color: { visible: true, slot: 'right', ratio: 0.01 },
    },
  });
  assertLayoutInvariants(result, 'bounds');
  approx(result.panels.inspector.ratio, 0.95);
  approx(result.panels.color.ratio, 0.05);
  assert.ok(result.panels.color.ratio >= LAYOUT_PRESET_LIMITS.minPanelRatio - EPS);
  assert.ok(result.panels.inspector.ratio <= LAYOUT_PRESET_LIMITS.maxPanelRatio + EPS);
});

test('normalizePresetLayout: slot ratios overflow is scaled/clamped, center keeps room', () => {
  const result = normalizePresetLayout({ slots: { left: 0.9, right: 0.9, bottom: 0.99 } });
  assertLayoutInvariants(result, 'slots');
  approx(result.slots.left, 0.375);
  approx(result.slots.right, 0.375);
  approx(result.slots.bottom, 0.65);
  assert.ok(1 - result.slots.left - result.slots.right >= 0.25 - EPS);

  const invalidSlots = normalizePresetLayout({ slots: { left: null, right: NaN, bottom: -3 } });
  assert.deepEqual(invalidSlots.slots, createLayoutPreset('edit').slots);
});

test('normalizePresetLayout: single visible panel in a slot always gets ratio 1', () => {
  const result = normalizePresetLayout({
    panels: {
      media: { visible: true, slot: 'left', ratio: 0.3 },
      inspector: { visible: true, slot: 'right', ratio: 0.2 },
      timeline: { visible: true, slot: 'bottom', ratio: 0.4 },
    },
  });
  approx(result.panels.media.ratio, 1);
  approx(result.panels.inspector.ratio, 1);
  approx(result.panels.timeline.ratio, 1);
});

test('normalizePresetLayout: input is not mutated and output is a fresh object', () => {
  const input = deepFreeze(createLayoutPreset('color'));
  const snapshot = JSON.stringify(input);
  const result = normalizePresetLayout(input);
  assert.notEqual(result, input);
  assert.equal(JSON.stringify(input), snapshot);
  assert.deepEqual(result, input);
});

// --- panel operations ----------------------------------------------------------------------------

test('visibility ops: unknown panels and non-boolean values are ignored', () => {
  const layout = createLayoutPreset('edit');
  const hidden = setLayoutPanelVisible(layout, 'media', false);
  assert.equal(hidden.panels.media.visible, false);
  // hidden panels keep a clamped restore ratio (not part of the visible sum)
  approx(hidden.panels.media.ratio, LAYOUT_PRESET_LIMITS.maxPanelRatio);
  assert.equal(layout.panels.media.visible, true); // input untouched

  assert.deepEqual(setLayoutPanelVisible(layout, 'ghost', false), layout);
  assert.deepEqual(setLayoutPanelVisible(layout, 'media', 'no'), layout);
  assert.deepEqual(toggleLayoutPanel(layout, 'ghost'), layout);

  const toggled = toggleLayoutPanel(layout, 'color');
  assert.equal(toggled.panels.color.visible, true);
  assertLayoutInvariants(toggled, 'toggle-color');
  const toggledBack = toggleLayoutPanel(toggled, 'color');
  assert.equal(toggledBack.panels.color.visible, false);
  assertLayoutInvariants(toggledBack, 'toggle-color-back');
});

test('setLayoutPanelRatio: adjusts peers in the same slot only', () => {
  let layout = createLayoutPreset('color'); // right: inspector 0.45, color 0.55
  layout = setLayoutPanelRatio(layout, 'color', 0.3);
  assertLayoutInvariants(layout, 'ratio-color');
  approx(layout.panels.color.ratio, 0.3);
  approx(layout.panels.inspector.ratio, 0.7);
  approx(layout.panels.media.ratio, 1);
  approx(layout.panels.timeline.ratio, 1);

  // hidden panel ratio update does not touch visible peers
  const edit = createLayoutPreset('edit');
  const hiddenRatio = setLayoutPanelRatio(edit, 'color', 0.35);
  approx(hiddenRatio.panels.color.ratio, 0.35);
  approx(hiddenRatio.panels.inspector.ratio, 1);

  // invalid values / unknown panel / single visible panel
  assert.deepEqual(setLayoutPanelRatio(edit, 'inspector', 0), edit);
  assert.deepEqual(setLayoutPanelRatio(edit, 'inspector', NaN), edit);
  assert.deepEqual(setLayoutPanelRatio(edit, 'inspector', 'x'), edit);
  assert.deepEqual(setLayoutPanelRatio(edit, 'ghost', 0.4), edit);
  const single = setLayoutPanelRatio(edit, 'media', 0.3);
  approx(single.panels.media.ratio, 1);
});

test('setLayoutPanelSlot: moves panel and rebalances visible peers in target slot', () => {
  let layout = createLayoutPreset('color');
  layout = setLayoutPanelSlot(layout, 'color', 'left');
  assert.equal(layout.panels.color.slot, 'left');
  assertLayoutInvariants(layout, 'slot-left');
  // media was alone on left, now shares with color: 50/50 by default
  approx(layout.panels.media.ratio, 0.5);
  approx(layout.panels.color.ratio, 0.5);
  assert.equal(layout.panels.inspector.visible, true);
  approx(layout.panels.inspector.ratio, 1);

  const noop = setLayoutPanelSlot(layout, 'color', 'diagonal');
  assert.deepEqual(noop, layout);
  assert.deepEqual(setLayoutPanelSlot(layout, 'ghost', 'left'), layout);
});

test('setSlotRatio: clamps invalid and out-of-range slot ratios', () => {
  const layout = createLayoutPreset('edit');
  const wider = setSlotRatio(layout, 'left', 0.3);
  assert.equal(wider.slots.left, 0.3);
  const clamped = setSlotRatio(layout, 'bottom', 0.99);
  assert.equal(clamped.slots.bottom, LAYOUT_PRESET_LIMITS.maxBottomSlotRatio);
  assert.deepEqual(setSlotRatio(layout, 'top', 0.3), layout);
  assert.deepEqual(setSlotRatio(layout, 'left', -1), layout);
});

// --- user presets: save / rename / delete / activate ---------------------------------------------

test('saveUserPreset: stores normalized current layout as a user preset', () => {
  const library = createPresetLibrary();
  const custom = deepFreeze(setLayoutPanelVisible(createLayoutPreset('edit'), 'color', true));
  const saved = saveUserPreset(library, '  My Layout  ', custom);
  assert.notEqual(saved, library);
  assert.equal(library.order.length, 3); // input untouched
  assert.equal(saved.order.length, 4);
  assert.equal(saved.presets['user:1'].kind, 'user');
  assert.equal(saved.presets['user:1'].name, 'My Layout');
  assert.equal(saved.presets['user:1'].icon, LAYOUT_PRESET_ICONS.custom);
  assert.deepEqual(saved.presets['user:1'].layout, normalizePresetLayout(custom));
  assert.equal(saved.nextUserIndex, 2);

  const list = listLayoutPresets(saved);
  assert.equal(list.length, 4);
  assert.deepEqual(list[3], { id: 'user:1', kind: 'user', name: 'My Layout', label: 'My Layout', active: false });
  const button = listPresetButtons(saved)[3];
  assert.equal(button.icon, 'bookmark');
  assert.equal(button.canRename, true);
  assert.equal(button.canDelete, true);
  assert.ok(button.ariaLabel.includes('My Layout'));

  const activated = saveUserPreset(library, 'Second', custom, { activate: true });
  assert.equal(activated.activePresetId, 'user:1');
  const second = saveUserPreset(activated, 'Third', createLayoutPreset('audio'));
  assert.equal(second.presets['user:2'].name, 'Third');
});

test('saveUserPreset: rejects empty, too long, non-string and duplicate names', () => {
  const library = createPresetLibrary();
  const layout = createDefaultLayout();
  for (const bad of ['', '   ', null, undefined, 42, 'x'.repeat(61)]) {
    assert.throws(
      () => saveUserPreset(library, bad, layout),
      (error) => error.code === LAYOUT_PRESET_ERROR_CODES.INVALID_NAME,
    );
  }
  const saved = saveUserPreset(library, 'My Layout', layout);
  for (const dup of ['my layout', 'MY LAYOUT', 'edit', '편집', 'color', '색상', 'audio', '오디오']) {
    assert.throws(
      () => saveUserPreset(saved, dup, layout),
      (error) => error.code === LAYOUT_PRESET_ERROR_CODES.DUPLICATE_NAME,
      `duplicate ${dup}`,
    );
  }
});

test('renameUserPreset: renames user presets, protects builtins and names', () => {
  let library = saveUserPreset(createPresetLibrary(), 'First', createLayoutPreset('color'));
  const original = library;
  library = renameUserPreset(library, 'user:1', 'Renamed');
  assert.equal(library.presets['user:1'].name, 'Renamed');
  assert.equal(original.presets['user:1'].name, 'First'); // pure
  assert.equal(resolveLayoutPreset(library, 'Renamed').id, 'user:1');
  assert.equal(resolveLayoutPreset(library, 'First'), null);
  assert.deepEqual(library.presets['user:1'].layout, createLayoutPreset('color'));

  // rename to own name is allowed
  assert.equal(renameUserPreset(library, 'user:1', 'Renamed').presets['user:1'].name, 'Renamed');

  assert.throws(
    () => renameUserPreset(library, 'builtin:edit', 'X'),
    (error) => error.code === LAYOUT_PRESET_ERROR_CODES.BUILTIN_PRESET_IMMUTABLE,
  );
  assert.throws(
    () => renameUserPreset(library, 'user:99', 'X'),
    (error) => error.code === LAYOUT_PRESET_ERROR_CODES.UNKNOWN_PRESET,
  );
  assert.throws(
    () => renameUserPreset(library, 'user:1', 'audio'),
    (error) => error.code === LAYOUT_PRESET_ERROR_CODES.DUPLICATE_NAME,
  );
  assert.throws(
    () => renameUserPreset(library, 'user:1', '   '),
    (error) => error.code === LAYOUT_PRESET_ERROR_CODES.INVALID_NAME,
  );
});

test('deleteUserPreset: removes user presets, falls back when active, protects builtins', () => {
  let library = createPresetLibrary();
  library = saveUserPreset(library, 'First', createLayoutPreset('audio'), { activate: true });
  library = saveUserPreset(library, 'Second', createLayoutPreset('color'));
  assert.equal(library.activePresetId, 'user:1');

  const deleted = deleteUserPreset(library, 'user:1');
  assert.equal(deleted.activePresetId, DEFAULT_LAYOUT_PRESET_ID);
  assert.deepEqual(deleted.order, ['builtin:edit', 'builtin:color', 'builtin:audio', 'user:2']);
  assert.equal(deleted.presets['user:1'], undefined);

  const deletedInactive = deleteUserPreset(library, 'Second');
  assert.equal(deletedInactive.activePresetId, 'user:1');
  assert.deepEqual(deletedInactive.order, ['builtin:edit', 'builtin:color', 'builtin:audio', 'user:1']);

  assert.throws(
    () => deleteUserPreset(library, 'builtin:color'),
    (error) => error.code === LAYOUT_PRESET_ERROR_CODES.BUILTIN_PRESET_IMMUTABLE,
  );
  assert.throws(
    () => deleteUserPreset(library, 'nope'),
    (error) => error.code === LAYOUT_PRESET_ERROR_CODES.UNKNOWN_PRESET,
  );
});

test('activatePreset / resolveLayoutPreset: resolves ids, names, labels and aliases', () => {
  const library = createPresetLibrary();
  assert.equal(resolveLayoutPreset(library, 'builtin:color').id, 'builtin:color');
  assert.equal(resolveLayoutPreset(library, 'color').id, 'builtin:color');
  assert.equal(resolveLayoutPreset(library, '색상').id, 'builtin:color');
  assert.equal(resolveLayoutPreset(library, ' COLOUR ').id, 'builtin:color');
  assert.equal(resolveLayoutPreset(library, 'missing'), null);
  assert.equal(resolveLayoutPreset(library, null), null);

  const active = activatePreset(library, '오디오');
  assert.equal(active.activePresetId, 'builtin:audio');
  assert.equal(library.activePresetId, DEFAULT_LAYOUT_PRESET_ID);
  assert.throws(
    () => activatePreset(library, 'missing'),
    (error) => error.code === LAYOUT_PRESET_ERROR_CODES.UNKNOWN_PRESET,
  );
});

// --- preset switch plan --------------------------------------------------------------------------

test('planPresetSwitch: computes panel state plan without mutating current layout', () => {
  const library = createPresetLibrary();
  const current = deepFreeze(createLayoutPreset('edit'));
  const plan = planPresetSwitch(current, library, 'color');
  assert.equal(plan.presetId, 'builtin:color');
  assert.equal(plan.presetName, 'color');
  assert.equal(plan.presetLabel, '색상');
  assert.equal(plan.icon, LAYOUT_PRESET_ICONS.color);
  assert.equal(plan.changed, true);
  assert.deepEqual(plan.after, createLayoutPreset('color'));
  assert.deepEqual(plan.before, createLayoutPreset('edit'));

  const visibility = plan.changes.find((c) => c.type === 'visibility' && c.panel === 'color');
  assert.deepEqual(visibility, { type: 'visibility', panel: 'color', before: false, after: true });
  const colorState = plan.panelStates.find((s) => s.panel === 'color');
  assert.equal(colorState.visibleChanged, true);
  assert.equal(colorState.changed, true);
  const mediaState = plan.panelStates.find((s) => s.panel === 'media');
  assert.equal(mediaState.changed, false);

  const slotKeys = plan.slotRatioChanges.map((c) => c.slot).sort();
  assert.deepEqual(slotKeys, ['bottom', 'left', 'right']);
});

test('planPresetSwitch: same preset is a no-op plan, unknown throws', () => {
  const library = createPresetLibrary();
  const plan = planPresetSwitch(createLayoutPreset('edit'), library, '편집');
  assert.equal(plan.changed, false);
  assert.deepEqual(plan.changes, []);
  assert.deepEqual(plan.slotRatioChanges, []);
  assert.deepEqual(plan.after, createLayoutPreset('edit'));
  assert.throws(
    () => planPresetSwitch(createLayoutPreset('edit'), library, 'ghost'),
    (error) => error.code === LAYOUT_PRESET_ERROR_CODES.UNKNOWN_PRESET,
  );
});

test('switchPreset: updates active preset and applies target layout', () => {
  const library = createPresetLibrary();
  const state = { library, layout: createLayoutPreset('edit') };
  const switched = switchPreset(state, 'audio');
  assert.equal(switched.library.activePresetId, 'builtin:audio');
  assert.deepEqual(switched.layout, createLayoutPreset('audio'));
  assert.equal(switched.plan.presetId, 'builtin:audio');
  assert.equal(library.activePresetId, 'builtin:edit'); // input untouched
  assert.deepEqual(state.layout, createLayoutPreset('edit'));
});

test('diffLayouts: reports slot ratio, visibility, slot and ratio changes', () => {
  const before = createLayoutPreset('edit');
  const after = setLayoutPanelSlot(createLayoutPreset('color'), 'color', 'left');
  const diff = diffLayouts(before, after);
  assert.equal(diff.changed, true);
  assert.ok(diff.changes.some((c) => c.type === 'slot' && c.panel === 'color'));
  assert.ok(diff.changes.some((c) => c.type === 'visibility' && c.panel === 'color'));
  assert.ok(diff.slotRatioChanges.length > 0);
  assert.equal(diffLayouts(before, before).changed, false);
});

// --- viewport resize plan ------------------------------------------------------------------------

test('planWindowResize: roomy viewport keeps ratios and produces non-overlapping rects', () => {
  const layout = deepFreeze(createLayoutPreset('edit'));
  const plan = planWindowResize(layout, { width: 1440, height: 900 });
  assert.equal(plan.adjusted, false);
  assert.deepEqual(plan.adjustments, []);

  const { left, right, bottom } = plan.slots;
  approx(left.width, 288, 1e-6, 'left width');
  approx(right.width, 316.8, 1e-6, 'right width');
  approx(bottom.height, 252, 1e-6, 'bottom height');
  approx(plan.center.width, 1440 - 288 - 316.8, 1e-6, 'center width');
  approx(plan.center.height, 900 - 252, 1e-6, 'center height');
  approx(plan.center.x, 288, 1e-6, 'center x');
  approx(plan.center.y, 0, 1e-6, 'center y');
  approx(right.x + right.width, 1440, 1e-6, 'right edge');

  const media = plan.panels.media;
  assert.deepEqual(
    { x: media.x, y: media.y, width: media.width, height: media.height },
    { x: 0, y: 0, width: 288, height: 900 },
  );
  const timeline = plan.panels.timeline;
  approx(timeline.x, 288, 1e-6);
  approx(timeline.y, 648, 1e-6);
  approx(timeline.width, plan.center.width, 1e-6);
  approx(timeline.height, 252, 1e-6);
  assert.deepEqual(plan.panels.color, { visible: false, slot: 'right', x: 0, y: 0, width: 0, height: 0 });
  assert.equal(plan.effectiveRatios.panels.color, null);
  approx(plan.effectiveRatios.slots.left, 0.2, 1e-9);
  approx(plan.effectiveRatios.slots.bottom, 0.28, 1e-9);
});

test('planWindowResize: audio preset preserves bottom split ratios when space allows', () => {
  const plan = planWindowResize(createLayoutPreset('audio'), { width: 1440, height: 900 });
  assert.equal(plan.adjusted, false);
  approx(plan.slots.right.active, false);
  assert.equal(plan.slots.right.width, 0);
  approx(plan.center.width, 1440 - 0.18 * 1440, 1e-6);
  approx(plan.effectiveRatios.panels.timeline, 0.55, 1e-9);
  approx(plan.effectiveRatios.panels.audioMixer, 0.45, 1e-9);
  const timeline = plan.panels.timeline;
  const mixer = plan.panels.audioMixer;
  approx(timeline.x, plan.slots.bottom.x, 1e-6);
  approx(mixer.x, timeline.x + timeline.width, 1e-6);
  approx(mixer.width + timeline.width, plan.slots.bottom.width, 1e-6);
  assert.deepEqual(plan.panels.inspector, { visible: false, slot: 'right', x: 0, y: 0, width: 0, height: 0 });
});

test('planWindowResize: small window clamps to minimum sizes and reports adjustments', () => {
  const layout = createLayoutPreset('color');
  const plan = planWindowResize(layout, { width: 640, height: 420 });
  assert.equal(plan.adjusted, true);
  assert.ok(plan.adjustments.length > 0);
  assert.ok(plan.adjustments.some((a) => a.kind === 'min-size'));

  const media = plan.panels.media;
  const inspector = plan.panels.inspector;
  const color = plan.panels.color;
  const timeline = plan.panels.timeline;
  assert.ok(media.width >= LAYOUT_PANEL_MIN_SIZE.media.minWidth - EPS, 'media min width');
  assert.ok(inspector.width >= LAYOUT_PANEL_MIN_SIZE.inspector.minWidth - EPS, 'inspector min width');
  assert.ok(color.width >= LAYOUT_PANEL_MIN_SIZE.color.minWidth - EPS, 'color min width');
  assert.ok(plan.center.width >= LAYOUT_STAGE_MIN_SIZE.width - EPS, 'center min width');
  assert.ok(timeline.height >= LAYOUT_PANEL_MIN_SIZE.timeline.minHeight - EPS, 'timeline min height');
  assert.ok(plan.center.height >= LAYOUT_STAGE_MIN_SIZE.height - EPS, 'center min height');

  approx(plan.slots.left.width + plan.slots.right.width + plan.center.width, 640, 1e-6, 'width sum');
  approx(plan.slots.bottom.height + plan.center.height, 420, 1e-6, 'height sum');
  approx(plan.slots.right.width, 200, 1e-6, 'right min width');
  approx(plan.slots.left.width, 180, 1e-6, 'left min width');
  // inspector + color stack inside right slot
  approx(inspector.height + color.height, plan.slots.right.height, 1e-6);
  assert.ok(inspector.height >= LAYOUT_PANEL_MIN_SIZE.inspector.minHeight - EPS);
  assert.ok(color.height >= LAYOUT_PANEL_MIN_SIZE.color.minHeight - EPS);
});

test('planWindowResize: tiny viewport scales minimums without negative or overflowing sizes', () => {
  const plan = planWindowResize(createLayoutPreset('edit'), { width: 300, height: 200 });
  assert.equal(plan.adjusted, true);
  assert.ok(plan.adjustments.length > 0);
  const rects = [plan.slots.left, plan.slots.right, plan.slots.bottom, plan.center, ...Object.values(plan.panels)];
  for (const rect of rects) {
    assert.ok(rect.width >= 0, 'non-negative width');
    assert.ok(rect.height >= 0, 'non-negative height');
  }
  approx(plan.slots.left.width + plan.slots.right.width + plan.center.width, 300, 1e-6, 'tiny width sum');
  approx(plan.slots.bottom.height + plan.center.height, 200, 1e-6, 'tiny height sum');
  approx(plan.slots.left.width + plan.slots.right.width, 300 - plan.center.width, 1e-6, 'tiny slots fill');
  approx(plan.panels.timeline.height, plan.slots.bottom.height, 1e-6);
});

test('planWindowResize: invalid viewport falls back to default size with adjustment entry', () => {
  const plan = planWindowResize(createLayoutPreset('edit'), null);
  assert.deepEqual(plan.viewport, { width: 1280, height: 720 });
  assert.equal(plan.adjusted, true);
  assert.ok(plan.adjustments.some((a) => a.kind === 'viewport'));

  const bad = planWindowResize(createLayoutPreset('edit'), { width: -10, height: NaN });
  assert.deepEqual(bad.viewport, { width: 1280, height: 720 });
  assert.equal(bad.adjustments.filter((a) => a.kind === 'viewport').length, 2);
});

test('planWindowResize: does not mutate frozen layout input', () => {
  const layout = deepFreeze(createLayoutPreset('color'));
  const snapshot = JSON.stringify(layout);
  planWindowResize(layout, { width: 1000, height: 700 });
  assert.equal(JSON.stringify(layout), snapshot);
});

// --- serialization -------------------------------------------------------------------------------

test('layout serialization: JSON roundtrip and malformed fallback', () => {
  const layout = setLayoutPanelVisible(setLayoutPanelRatio(createLayoutPreset('color'), 'color', 0.3), 'audioMixer', true);
  const json = serializePresetLayout(layout);
  assert.equal(typeof json, 'string');
  const parsed = JSON.parse(json);
  assert.equal(parsed.version, LAYOUT_PRESET_VERSION);
  assert.deepEqual(deserializePresetLayout(json), normalizePresetLayout(layout));
  assert.deepEqual(deserializePresetLayout(parsed), normalizePresetLayout(layout));
  for (const bad of ['{oops', 'null', null, [], 42, '[]']) {
    assert.deepEqual(deserializePresetLayout(bad), createLayoutPreset('edit'));
  }
});

test('library serialization: roundtrip keeps user presets, active id and id sequencing', () => {
  let library = createPresetLibrary();
  library = saveUserPreset(library, 'First', createLayoutPreset('color'));
  library = saveUserPreset(library, 'Second', createLayoutPreset('audio'), { activate: true });
  const json = serializeLayoutPresetLibrary(library);
  const restored = deserializeLayoutPresetLibrary(json);
  assert.equal(restored.activePresetId, 'user:2');
  assert.deepEqual(restored.order, ['builtin:edit', 'builtin:color', 'builtin:audio', 'user:1', 'user:2']);
  assert.equal(restored.presets['user:1'].name, 'First');
  assert.deepEqual(restored.presets['user:1'].layout, createLayoutPreset('color'));
  assert.deepEqual(restored.presets['user:2'].layout, createLayoutPreset('audio'));
  assert.equal(restored.nextUserIndex, 3);

  const next = saveUserPreset(restored, 'Third', createLayoutPreset('edit'));
  assert.equal(next.presets['user:3'].name, 'Third');
  assert.equal(next.order.length, 6);

  for (const bad of ['{oops', null, [], 42]) {
    const fallback = deserializeLayoutPresetLibrary(bad);
    assert.deepEqual(listLayoutPresets(fallback), listLayoutPresets(createPresetLibrary()));
    assert.equal(fallback.activePresetId, DEFAULT_LAYOUT_PRESET_ID);
  }
});

test('library deserialization: drops invalid entries, dedupes names/ids, repairs layouts', () => {
  const restored = deserializeLayoutPresetLibrary({
    activePresetId: 'user:1',
    userPresets: [
      null,
      'bad',
      {},
      { name: '   ' },
      { id: 'user:1', name: 'Mine', layout: null },
      { id: 'user:1', name: 'Other', layout: { panels: { ghost: { visible: true } } } },
      { name: 'mine', layout: createLayoutPreset('audio') },
      { id: 'bad-id', name: 'edit', layout: createLayoutPreset('audio') },
      { id: 'bad-id', name: 'Third', layout: createLayoutPreset('audio') },
    ],
  });
  assert.equal(restored.activePresetId, 'user:1');
  assert.deepEqual(restored.order, ['builtin:edit', 'builtin:color', 'builtin:audio', 'user:1', 'user:2', 'user:3']);
  assert.equal(restored.presets['user:1'].name, 'Mine');
  assert.deepEqual(restored.presets['user:1'].layout, createLayoutPreset('edit'));
  assert.equal(restored.presets['user:2'].name, 'Other');
  assert.deepEqual(restored.presets['user:2'].layout, createLayoutPreset('edit'));
  assert.equal(restored.presets['user:3'].name, 'Third');
  assert.equal(restored.nextUserIndex, 4);

  const badActive = deserializeLayoutPresetLibrary({ activePresetId: 'user:404', userPresets: [] });
  assert.equal(badActive.activePresetId, DEFAULT_LAYOUT_PRESET_ID);
});

test('workspace serialization: roundtrip of library + layout, fallbacks for malformed input', () => {
  let library = createPresetLibrary();
  library = saveUserPreset(library, 'Mine', createLayoutPreset('audio'));
  const layout = setLayoutPanelRatio(
    setLayoutPanelVisible(createLayoutPreset('color'), 'audioMixer', true),
    'color',
    0.25,
  );
  const state = { library, layout };
  const json = serializeWorkspaceLayout(state);
  const restored = deserializeWorkspaceLayout(json);
  assert.equal(restored.library.activePresetId, library.activePresetId);
  assert.equal(restored.library.presets['user:1'].name, 'Mine');
  assert.deepEqual(restored.layout, normalizePresetLayout(layout));

  for (const bad of ['{oops', null, '[]', 42]) {
    const fallback = deserializeWorkspaceLayout(bad);
    assert.equal(fallback.library.activePresetId, DEFAULT_LAYOUT_PRESET_ID);
    assert.deepEqual(fallback.layout, createLayoutPreset('edit'));
  }

  // missing layout falls back to the active preset layout
  const activeColor = activatePreset(createPresetLibrary(), 'color');
  const activeJson = serializeWorkspaceLayout({ library: activeColor });
  const activeRestored = deserializeWorkspaceLayout(activeJson);
  assert.equal(activeRestored.library.activePresetId, 'builtin:color');
  assert.deepEqual(activeRestored.layout, createLayoutPreset('color'));
});

// --- AI recipes ----------------------------------------------------------------------------------

test('applyLayoutRecipe: preset string, step array, object recipe and unknown step defense', () => {
  const edit = createDefaultLayout();
  assert.deepEqual(applyLayoutRecipe(edit, 'color'), createLayoutPreset('color'));
  assert.deepEqual(applyLayoutRecipe(edit, 'unknown'), edit);

  const stepped = applyLayoutRecipe(edit, [
    { type: 'hide', panel: 'media' },
    { type: 'show', panel: 'color' },
    { type: 'ratio', panel: 'color', ratio: 0.3 },
    { type: 'slotratio', slot: 'bottom', ratio: 0.5 },
    { type: 'show', panel: 'audioMixer' },
    { type: 'ratio', panel: 'timeline', ratio: 0.6 },
    null,
    42,
    { type: 'ratio', panel: 'media', ratio: -1 },
    { type: 'ratio', panel: 'ghost', ratio: 0.5 },
    { type: 'slot', panel: 'media', slot: 'top' },
    { type: 'bogus' },
  ]);
  assertLayoutInvariants(stepped, 'recipe-steps');
  assert.equal(stepped.panels.media.visible, false);
  assert.equal(stepped.panels.color.visible, true);
  approx(stepped.panels.color.ratio, 0.3);
  approx(stepped.panels.inspector.ratio, 0.7);
  approx(stepped.slots.bottom, 0.5);
  approx(stepped.panels.timeline.ratio, 0.6);
  approx(stepped.panels.audioMixer.ratio, 0.4);
  assert.equal(stepped.panels.media.slot, 'left');

  const objectRecipe = applyLayoutRecipe(edit, {
    preset: 'audio',
    slots: { left: 0.2 },
    panels: {
      inspector: { visible: true, slot: 'right', ratio: 0.3 },
      color: true,
    },
  });
  assertLayoutInvariants(objectRecipe, 'recipe-object');
  assert.equal(objectRecipe.panels.media.slot, 'left');
  approx(objectRecipe.slots.left, 0.2);
  assert.equal(objectRecipe.panels.inspector.visible, true);
  assert.equal(objectRecipe.panels.color.visible, true);
  approx(objectRecipe.panels.inspector.ratio + objectRecipe.panels.color.ratio, 1);
  assert.equal(objectRecipe.panels.audioMixer.visible, true);

  const reset = applyLayoutRecipe(edit, { reset: true, preset: 'color', panels: { media: false } });
  assert.equal(reset.panels.media.visible, false);
  assert.equal(reset.panels.color.visible, true);
  assert.equal(reset.panels.inspector.visible, true);
});

test('applyLayoutRecipe: resolves user presets when a library is supplied', () => {
  const library = saveUserPreset(createPresetLibrary(), 'Mine', createLayoutPreset('audio'));
  const result = applyLayoutRecipe(createDefaultLayout(), [{ type: 'preset', preset: 'Mine' }], library);
  assert.deepEqual(result, createLayoutPreset('audio'));
  assert.deepEqual(applyLayoutRecipe(createDefaultLayout(), 'Mine', library), createLayoutPreset('audio'));
  // without library, user preset name is unknown -> unchanged
  assert.deepEqual(applyLayoutRecipe(createDefaultLayout(), 'Mine'), createDefaultLayout());
});

test('applyWorkspaceRecipe: save, switch, rename, delete and layout steps', () => {
  const state = {
    library: createPresetLibrary(),
    layout: createDefaultLayout(),
  };
  const saved = applyWorkspaceRecipe(state, [
    { type: 'save', name: 'My Edit' },
    { type: 'show', panel: 'color' },
    { type: 'ratio', panel: 'color', ratio: 0.3 },
  ]);
  assert.equal(saved.library.presets['user:1'].name, 'My Edit');
  assert.deepEqual(saved.library.presets['user:1'].layout, createDefaultLayout());
  assert.equal(saved.library.activePresetId, 'builtin:edit');
  approx(saved.layout.panels.color.ratio, 0.3);
  approx(saved.layout.panels.inspector.ratio, 0.7);
  assert.equal(state.library.order.length, 3); // input untouched

  const switched = applyWorkspaceRecipe(saved, [{ type: 'switch', name: 'My Edit' }]);
  assert.equal(switched.library.activePresetId, 'user:1');
  assert.deepEqual(switched.layout, createDefaultLayout());

  const renamed = applyWorkspaceRecipe(switched, [{ type: 'rename', id: 'user:1', newName: 'Mine' }]);
  assert.equal(renamed.library.presets['user:1'].name, 'Mine');

  const deleted = applyWorkspaceRecipe(renamed, [{ type: 'delete', name: 'Mine' }]);
  assert.equal(deleted.library.activePresetId, DEFAULT_LAYOUT_PRESET_ID);
  assert.deepEqual(deleted.layout, createDefaultLayout());
  assert.equal(deleted.library.order.length, 3);

  const activated = applyWorkspaceRecipe(state, [
    { type: 'save', name: 'Audio Focus', layout: createLayoutPreset('audio'), activate: true },
  ]);
  assert.equal(activated.library.activePresetId, 'user:1');
  assert.deepEqual(activated.layout, createLayoutPreset('audio'));

  const stringSwitch = applyWorkspaceRecipe(state, 'color');
  assert.equal(stringSwitch.library.activePresetId, 'builtin:color');
  assert.deepEqual(stringSwitch.layout, createLayoutPreset('color'));

  const layoutObject = applyWorkspaceRecipe(state, [{ panels: { media: false } }]);
  assert.equal(layoutObject.layout.panels.media.visible, false);
  assert.equal(layoutObject.library.activePresetId, 'builtin:edit');
});

test('applyWorkspaceRecipe: invalid steps are skipped without throwing', () => {
  const state = deepFreeze({
    library: createPresetLibrary(),
    layout: createDefaultLayout(),
  });
  const result = applyWorkspaceRecipe(state, [
    null,
    'ghost-preset',
    { type: 'save', name: '' },
    { type: 'rename', id: 'builtin:edit', newName: 'X' },
    { type: 'delete', id: 'user:404' },
    { type: 'show', panel: 'ghost' },
  ]);
  assert.deepEqual(result.library, createPresetLibrary());
  assert.deepEqual(result.layout, createDefaultLayout());
});
