import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PANELS,
  PRESET_NAMES,
  MIN_RATIO,
  MAX_RATIO,
  LAYOUT_VERSION,
  createLayout,
  normalizeLayout,
  setPanelVisible,
  togglePanel,
  setPanelRatio,
  applyPreset,
  detectPreset,
  serializeLayout,
  deserializeLayout,
  applyRecipe,
  isPanelName,
} from './workspace-panel-layout-ui.mjs';

const visiblePanels = (layout) => PANELS.filter((p) => layout.panels[p].visible);
const visibleSum = (layout) =>
  visiblePanels(layout).reduce((acc, p) => acc + layout.panels[p].ratio, 0);

test('default layout is valid edit preset', () => {
  const layout = createLayout();
  assert.equal(layout.version, LAYOUT_VERSION);
  assert.equal(detectPreset(layout), 'edit');
  assert.deepEqual(visiblePanels(layout), ['media', 'preview', 'timeline']);
  assert.ok(Math.abs(visibleSum(layout) - 1) < 1e-9);
  assert.equal(layout.panels.inspector.visible, false);
});

test('all presets apply, normalize and detect', () => {
  for (const name of PRESET_NAMES) {
    const layout = applyPreset(createLayout(), name);
    assert.equal(detectPreset(layout), name, name);
    assert.ok(Math.abs(visibleSum(layout) - 1) < 1e-9, name);
    for (const p of visiblePanels(layout)) {
      const r = layout.panels[p].ratio;
      assert.ok(r >= MIN_RATIO - 1e-9 && r <= MAX_RATIO + 1e-9, `${name}/${p}`);
    }
  }
});

test('unknown preset falls back to edit', () => {
  const layout = applyPreset(createLayout('minimal'), 'nope');
  assert.equal(detectPreset(layout), 'edit');
  assert.equal(detectPreset(createLayout('not-a-preset')), 'edit');
});

test('panel visibility toggle and all-hidden state', () => {
  let layout = createLayout();
  layout = setPanelVisible(layout, 'inspector', true);
  assert.equal(layout.panels.inspector.visible, true);
  assert.ok(Math.abs(visibleSum(layout) - 1) < 1e-9);
  assert.equal(detectPreset(layout), null);

  layout = togglePanel(layout, 'inspector');
  assert.equal(layout.panels.inspector.visible, false);

  let hidden = createLayout();
  for (const p of PANELS) hidden = setPanelVisible(hidden, p, false);
  assert.deepEqual(visiblePanels(hidden), []);
  assert.equal(detectPreset(hidden), null);
});

test('single visible panel gets ratio 1', () => {
  let layout = createLayout();
  for (const p of ['media', 'timeline', 'inspector']) layout = setPanelVisible(layout, p, false);
  assert.deepEqual(visiblePanels(layout), ['preview']);
  assert.equal(layout.panels.preview.ratio, 1);
});

test('ratio setter clamps, renormalizes and respects bounds', () => {
  let layout = createLayout();
  layout = setPanelRatio(layout, 'preview', 0.6);
  assert.ok(Math.abs(layout.panels.preview.ratio - 0.6) < 1e-9);
  assert.ok(Math.abs(visibleSum(layout) - 1) < 1e-9);

  const extreme = setPanelRatio(createLayout(), 'preview', 0.99);
  assert.ok(extreme.panels.preview.ratio <= MAX_RATIO + 1e-9);
  for (const p of visiblePanels(extreme)) {
    assert.ok(extreme.panels[p].ratio >= MIN_RATIO - 1e-9);
  }
  assert.ok(Math.abs(visibleSum(extreme) - 1) < 1e-9);

  const tiny = setPanelRatio(createLayout(), 'preview', 0.01);
  assert.ok(tiny.panels.preview.ratio >= MIN_RATIO - 1e-9);
  assert.ok(Math.abs(visibleSum(tiny) - 1) < 1e-9);

  const hidden = setPanelRatio(createLayout(), 'inspector', 0.4);
  assert.equal(hidden.panels.inspector.ratio, 0.4);
  assert.ok(Math.abs(visibleSum(hidden) - 1) < 1e-9);
});

test('unknown panels are ignored by setters and toggles', () => {
  const base = createLayout();
  assert.equal(isPanelName('media'), true);
  assert.equal(isPanelName('unknown'), false);
  assert.deepEqual(setPanelVisible(base, 'unknown', true), base);
  assert.deepEqual(togglePanel(base, 'unknown'), base);
  assert.deepEqual(setPanelRatio(base, 'unknown', 0.5), base);
  const withUnknown = { version: 1, panels: { ...base.panels, mystery: { visible: true, ratio: 0.5 } } };
  const normalized = normalizeLayout(withUnknown);
  assert.equal('mystery' in normalized.panels, false);
  assert.deepEqual(Object.keys(normalized.panels), [...PANELS]);
});

test('invalid ratios fall back to defaults and partial layouts are repaired', () => {
  for (const bad of [NaN, Infinity, -1, 0, 5, '0.5', null, undefined]) {
    const layout = normalizeLayout({ panels: { preview: { visible: true, ratio: bad } } });
    assert.ok(Number.isFinite(layout.panels.preview.ratio));
    assert.ok(layout.panels.preview.ratio >= MIN_RATIO);
    assert.ok(Math.abs(visibleSum(layout) - 1) < 1e-9);
  }
  const partial = normalizeLayout({ panels: { media: { visible: true } } });
  assert.equal(partial.panels.media.visible, true);
  assert.equal(partial.panels.preview.visible, true);
  assert.ok(Math.abs(visibleSum(partial) - 1) < 1e-9);
  assert.equal(normalizeLayout(null).version, LAYOUT_VERSION);
});

test('serialize roundtrip preserves layout', () => {
  const layout = setPanelRatio(applyPreset(createLayout(), 'color'), 'preview', 0.35);
  const text = serializeLayout(layout);
  const parsed = deserializeLayout(text);
  assert.deepEqual(parsed, normalizeLayout(layout));
  assert.equal(serializeLayout(parsed), text);
  assert.equal(detectPreset(parsed), null);
});

test('malformed serialized input falls back to edit', () => {
  for (const bad of ['{oops', '[]', 'null', '"str"', 42, null]) {
    const layout = deserializeLayout(bad);
    assert.equal(detectPreset(layout), 'edit');
    assert.ok(Math.abs(visibleSum(layout) - 1) < 1e-9);
  }
});

test('recipes support presets, steps and panel maps', () => {
  let layout = applyRecipe(createLayout(), 'audio');
  assert.equal(detectPreset(layout), 'audio');

  layout = applyRecipe(layout, [
    { type: 'preset', preset: 'edit' },
    { type: 'hide', panel: 'media' },
    { type: 'ratio', panel: 'preview', ratio: 0.6 },
    { type: 'bogus', panel: 'preview' },
    { type: 'hide', panel: 'unknown' },
  ]);
  assert.equal(layout.panels.media.visible, false);
  assert.ok(Math.abs(layout.panels.preview.ratio - 0.6) < 1e-9);
  assert.ok(Math.abs(visibleSum(layout) - 1) < 1e-9);

  layout = applyRecipe(layout, {
    preset: 'color',
    panels: { inspector: false, preview: { ratio: 0.5 }, unknown: true },
  });
  assert.equal(detectPreset(layout), null);
  assert.equal(layout.panels.inspector.visible, false);
  assert.ok(Math.abs(visibleSum(layout) - 1) < 1e-9);

  layout = applyRecipe(layout, { reset: true, panels: { timeline: true } });
  assert.equal(detectPreset(layout), 'edit');
  assert.equal(applyRecipe(createLayout(), 123).panels.preview.visible, true);
});

test('operations are immutable', () => {
  const base = createLayout();
  const snapshot = JSON.stringify(base);
  setPanelVisible(base, 'inspector', true);
  setPanelRatio(base, 'preview', 0.7);
  applyPreset(base, 'minimal');
  applyRecipe(base, [{ type: 'toggle', panel: 'media' }]);
  assert.equal(JSON.stringify(base), snapshot);
});
