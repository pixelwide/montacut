import test from 'node:test';
import assert from 'node:assert/strict';
import * as dock from '../src/modules/workspace-dock-ui.mjs';

const ids = (layout) => {
  const out = [];
  const walk = (n) => { if (!n) return; if (n.type === 'panel') out.push(n.id); else { walk(n.first); walk(n.second); } };
  walk(layout.root);
  return out;
};

test('default layout exposes five panels and builtin presets', () => {
  const layout = dock.createLayout();
  assert.deepEqual(ids(layout).sort(), ['inspector', 'media', 'mixer', 'preview', 'timeline']);
  const state = dock.createState();
  assert.deepEqual(dock.listPresets(state).sort(), ['default', 'review']);
  for (const p of Object.values(layout.panels)) {
    assert.ok(p.minSize > 0 && p.defaultSize > 0);
    assert.equal(p.collapsed, false);
    assert.equal(p.hidden, false);
  }
});

test('movePanel re-docks relative to target and rejects invalid references', () => {
  const base = dock.createLayout();
  const moved = dock.movePanel(base, 'mixer', 'preview', 'col', 0.4);
  assert.notEqual(moved, base);
  assert.ok(ids(moved).includes('mixer'));
  assert.equal(ids(moved).length, 5);
  const find = (n) => {
    if (!n) return null;
    if (n.type === 'split' && n.direction === 'col' && n.ratio === 0.4) return n;
    return n.type === 'split' ? find(n.first) || find(n.second) : null;
  };
  const split = find(moved.root);
  assert.ok(split);
  assert.equal(split.first.id, 'preview');
  assert.equal(split.second.id, 'mixer');
  assert.throws(() => dock.movePanel(base, 'ghost', 'preview'));
  assert.throws(() => dock.movePanel(base, 'media', 'ghost'));
  assert.throws(() => dock.movePanel(base, 'media', 'media'));
  assert.throws(() => dock.movePanel(base, 'media', 'preview', 'diag'));
});

test('movePanel returns same object when placement is unchanged', () => {
  const base = dock.createLayout();
  const once = dock.movePanel(base, 'mixer', 'timeline', 'row', 0.72);
  assert.equal(once, base);
});

test('resizeSplit clamps by minimum sizes and is immutable', () => {
  const base = dock.createLayout();
  const resized = dock.resizeSplit(base, ['second'], 0.01, 1000);
  assert.notEqual(resized, base);
  // timeline min 120 of 1000px -> ratio >= 0.12
  assert.equal(resized.root.second.ratio, 0.12);
  assert.equal(dock.resizeSplit(base, ['second'], 0.99, 1000).root.second.ratio, 0.84);
  assert.equal(base.root.second.ratio, 0.72);
  const noop = dock.resizeSplit(resized, ['second'], 0.5, 1000);
  assert.equal(noop.root.second.ratio, 0.5);
  assert.equal(dock.resizeSplit(noop, ['second'], 0.5, 1000), noop);
  assert.throws(() => dock.resizeSplit(base, [], 0.5));
  assert.throws(() => dock.resizeSplit(base, ['first', 'first'], 0.5));
  assert.throws(() => dock.resizeSplit(base, ['second'], 0.5, 0));
});

test('collapse, expand and hide toggles are pure with same-object no-ops', () => {
  const base = dock.createLayout();
  const collapsed = dock.setCollapsed(base, 'media', true);
  assert.equal(collapsed.panels.media.collapsed, true);
  assert.equal(dock.setCollapsed(collapsed, 'media', true), collapsed);
  const expanded = dock.setCollapsed(collapsed, 'media', false);
  assert.equal(expanded.panels.media.collapsed, false);
  const hidden = dock.togglePanel(base, 'inspector');
  assert.equal(hidden.panels.inspector.hidden, true);
  assert.equal(dock.togglePanel(hidden, 'inspector').panels.inspector.hidden, false);
  assert.equal(dock.setHidden(base, 'inspector', false), base);
  assert.throws(() => dock.setCollapsed(base, 'nope', true));
});

test('presets save, reject duplicates, apply and delete', () => {
  let state = dock.createState();
  const custom = dock.setHidden(state.layout, 'mixer', true);
  state = dock.savePreset(state, 'my-cut', custom);
  assert.ok(dock.listPresets(state).includes('my-cut'));
  assert.throws(() => dock.savePreset(state, 'my-cut'));
  assert.throws(() => dock.savePreset(state, 'default'));
  assert.throws(() => dock.savePreset(state, '   '));
  const applied = dock.applyPreset(state, 'my-cut');
  assert.equal(applied.layout.panels.mixer.hidden, true);
  assert.equal(applied.layout.preset, 'my-cut');
  assert.equal(dock.applyPreset(applied, 'my-cut'), applied);
  const review = dock.applyPreset(applied, 'review');
  assert.equal(review.layout.panels.media.hidden, true);
  assert.equal(review.layout.panels.mixer.hidden, true);
  assert.throws(() => dock.applyPreset(state, 'missing'));
  assert.throws(() => dock.deletePreset(state, 'default'));
  assert.equal(dock.deletePreset(state, 'missing'), state);
  const removed = dock.deletePreset(state, 'my-cut');
  assert.deepEqual(dock.listPresets(removed).sort(), ['default', 'review']);
});

test('narrow screen plan collapses by priority then restores', () => {
  const base = dock.createLayout();
  const wide = dock.planNarrow(base, 4000);
  assert.equal(wide.layout, base);
  assert.deepEqual(wide.collapsed, []);
  const narrow = dock.planNarrow(base, 500);
  assert.ok(narrow.collapsed.length > 0);
  // media has lowest priority, so it collapses first
  assert.equal(narrow.collapsed[0], 'media');
  assert.equal(narrow.layout.panels.media.collapsed, true);
  const restored = dock.restoreAutoCollapsed(narrow.layout, narrow.collapsed);
  assert.deepEqual(restored, base);
  assert.equal(dock.restoreAutoCollapsed(base, []), base);
  assert.throws(() => dock.planNarrow(base, 0));
});

test('narrow plan can collapse everything when width is tiny', () => {
  const base = dock.createLayout();
  const plan = dock.planNarrow(base, 50);
  assert.deepEqual(plan.collapsed.sort(), ['inspector', 'media', 'mixer', 'preview', 'timeline']);
  assert.equal(dock.restoreAutoCollapsed(plan.layout, plan.collapsed).panels.preview.collapsed, false);
});

test('empty and single-panel layouts behave safely', () => {
  const empty = dock.createEmptyLayout();
  dock.assertLayout(empty);
  assert.deepEqual(dock.serializeLayout(empty), JSON.stringify(empty));
  assert.equal(dock.planNarrow(empty, 100).layout, empty);
  assert.throws(() => dock.getPanel(empty, 'media'));
  const single = dock.createEmptyLayout();
  single.panels.media = { id: 'media', ...dock.PANEL_SPECS.media, collapsed: false, hidden: false };
  single.root = { type: 'panel', id: 'media' };
  dock.assertLayout(single);
  assert.equal(dock.planNarrow(single, 400).layout, single);
  assert.throws(() => dock.movePanel(single, 'media', 'media'));
});

test('serialization round-trips layout and state, rejects corrupt data', () => {
  const layout = dock.movePanel(dock.createLayout(), 'mixer', 'preview', 'col', 0.35);
  const round = dock.deserializeLayout(dock.serializeLayout(layout));
  assert.deepEqual(round, layout);
  assert.throws(() => dock.deserializeLayout('{bad'));
  assert.throws(() => dock.deserializeLayout(JSON.stringify({ ...layout, root: { type: 'panel', id: 'ghost' }, panels: {} })));
  assert.throws(() => dock.deserializeLayout(JSON.stringify({ ...layout, root: { type: 'split', direction: 'x', ratio: 0.5, first: null, second: null } })));
  let state = dock.savePreset(dock.createState(), 'custom', layout);
  const stateRound = dock.deserializeState(dock.serializeState(state));
  assert.deepEqual(stateRound, state);
  assert.throws(() => dock.deserializeState(JSON.stringify({ layout, presets: { default: layout } })));
  assert.throws(() => dock.deserializeState('{"layout":{}}'));
});
