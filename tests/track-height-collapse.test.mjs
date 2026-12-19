import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATE_VERSION,
  DEFAULT_MIN_HEIGHT,
  DEFAULT_MAX_HEIGHT,
  DEFAULT_TRACK_HEIGHT,
  DEFAULT_COLLAPSED_HEIGHT,
  TRACK_LAYOUT_COMMAND_TYPES,
  clampTrackHeight,
  createTrackLayoutState,
  getTrackLayoutTrack,
  setTrackLayoutHeight,
  collapseTrackLayout,
  expandTrackLayout,
  toggleTrackLayoutCollapsed,
  collapseAllTrackLayouts,
  expandAllTrackLayouts,
  soloExpandTrackLayout,
  getCollapsedTrackLayoutIds,
  getExpandedTrackLayoutIds,
  isSoloTrackLayoutView,
  getTrackHeaderToggleModel,
  getTrackLayoutToolbarModel,
  serializeTrackHeightState,
  deserializeTrackHeightState,
  executeTrackLayoutCommand,
  runTrackLayoutRecipe,
} from '../src/modules/track-height-collapse.mjs';

const sample = () => [
  { id: 'v1', kind: 'video', height: 80 },
  { id: 'a1', kind: 'audio', height: 48 },
  { id: 't1', kind: 'text', height: 60 },
];

const timelineSample = () => ({
  clips: [
    { id: 'c1', trackId: 'v1', startMs: 1000, durationMs: 2500 },
    { id: 'c2', trackId: 'a1', startMs: 1500, durationMs: 4000 },
  ],
  playheadMs: 2200,
  selection: { clipIds: ['c1'], trackId: 'v1' },
});

test('create: defaults, valid heights, collapse flag and malformed track filtering', () => {
  const state = createTrackLayoutState([
    { id: 'v1', kind: 'video', height: 80 },
    { id: 'a1', kind: 'audio', height: 48, collapsed: true },
    { id: 'bad0', height: 0 },
    { id: 'badNeg', height: -10 },
    { id: 'badNaN', height: NaN },
    { id: 'v1', kind: 'duplicate' },
    { kind: 'no-id' },
    null,
    { id: '' },
  ]);
  assert.equal(state.version, STATE_VERSION);
  assert.equal(state.tracks.length, 5);
  assert.deepEqual(state.tracks.map((t) => t.id), ['v1', 'a1', 'bad0', 'badNeg', 'badNaN']);
  assert.equal(getTrackLayoutTrack(state, 'v1').height, 80);
  assert.equal(getTrackLayoutTrack(state, 'v1').collapsed, false);
  assert.equal(getTrackLayoutTrack(state, 'a1').collapsed, true);
  assert.equal(getTrackLayoutTrack(state, 'a1').height, DEFAULT_COLLAPSED_HEIGHT);
  assert.equal(getTrackLayoutTrack(state, 'a1').restoreHeight, 48);
  assert.equal(getTrackLayoutTrack(state, 'bad0').height, DEFAULT_TRACK_HEIGHT);
  assert.equal(getTrackLayoutTrack(state, 'badNeg').height, DEFAULT_TRACK_HEIGHT);
  assert.equal(getTrackLayoutTrack(state, 'badNaN').height, DEFAULT_TRACK_HEIGHT);
  assert.equal(getTrackLayoutTrack(state, 'missing'), null);
  assert.equal(createTrackLayoutState().tracks.length, 0);
  assert.equal(createTrackLayoutState(null).tracks.length, 0);
});

test('create: options sanitize invalid values and clamp defaults', () => {
  const state = createTrackLayoutState([{ id: 'a' }], {
    minHeight: 0,
    maxHeight: -5,
    collapsedHeight: NaN,
    defaultHeight: 999,
  });
  assert.equal(state.minHeight, DEFAULT_MIN_HEIGHT);
  assert.equal(state.maxHeight, DEFAULT_MAX_HEIGHT);
  assert.equal(state.collapsedHeight, DEFAULT_COLLAPSED_HEIGHT);
  assert.equal(state.defaultHeight, DEFAULT_MAX_HEIGHT);
  assert.equal(clampTrackHeight(1000, state), DEFAULT_MAX_HEIGHT);
  assert.equal(clampTrackHeight(NaN, state), DEFAULT_MIN_HEIGHT);

  const custom = createTrackLayoutState([{ id: 'a' }], {
    minHeight: 40,
    maxHeight: 160,
    collapsedHeight: 20,
    defaultHeight: 100,
  });
  assert.equal(custom.collapsedHeight, 20);
  assert.equal(custom.defaultHeight, 100);
  assert.equal(clampTrackHeight(10, custom), 40);
  assert.equal(clampTrackHeight(999, custom), 160);
});

test('setTrackLayoutHeight: clamps min/max and rejects NaN, 0, negative, non-number, unknown id', () => {
  const s0 = createTrackLayoutState(sample());
  const low = setTrackLayoutHeight(s0, 'v1', 1);
  assert.equal(getTrackLayoutTrack(low, 'v1').height, DEFAULT_MIN_HEIGHT);
  const high = setTrackLayoutHeight(s0, 'v1', 999);
  assert.equal(getTrackLayoutTrack(high, 'v1').height, DEFAULT_MAX_HEIGHT);
  const mid = setTrackLayoutHeight(s0, 'v1', 100);
  assert.equal(getTrackLayoutTrack(mid, 'v1').height, 100);
  assert.equal(getTrackLayoutTrack(mid, 'v1').restoreHeight, 100);
  for (const bad of [0, -1, NaN, Infinity, -Infinity, '80', null, undefined, {}]) {
    assert.equal(setTrackLayoutHeight(s0, 'v1', bad), s0);
  }
  assert.equal(setTrackLayoutHeight(s0, 'nope', 90), s0);
  assert.equal(setTrackLayoutHeight(s0, 'v1', 80), s0);
  assert.equal(getTrackLayoutTrack(s0, 'v1').height, 80);
});

test('collapse fixes height and expand restores the exact previous height', () => {
  const s0 = createTrackLayoutState(sample());
  const s1 = setTrackLayoutHeight(s0, 'v1', 133);
  const s2 = collapseTrackLayout(s1, 'v1');
  assert.equal(getTrackLayoutTrack(s2, 'v1').collapsed, true);
  assert.equal(getTrackLayoutTrack(s2, 'v1').height, DEFAULT_COLLAPSED_HEIGHT);
  assert.equal(getTrackLayoutTrack(s2, 'v1').restoreHeight, 133);
  assert.equal(collapseTrackLayout(s2, 'v1'), s2);
  const s3 = expandTrackLayout(s2, 'v1');
  assert.equal(getTrackLayoutTrack(s3, 'v1').collapsed, false);
  assert.equal(getTrackLayoutTrack(s3, 'v1').height, 133);
  assert.equal(expandTrackLayout(s3, 'v1'), s3);
  assert.equal(collapseTrackLayout(s1, 'nope'), s1);
  assert.equal(expandTrackLayout(s1, 'nope'), s1);
  const toggled = toggleTrackLayoutCollapsed(s1, 'a1');
  assert.equal(getTrackLayoutTrack(toggled, 'a1').collapsed, true);
  assert.equal(toggleTrackLayoutCollapsed(toggled, 'a1').tracks[1].collapsed, false);
  assert.equal(toggleTrackLayoutCollapsed(s1, 'nope'), s1);
});

test('custom collapsedHeight stays fixed and restore uses clamped expanded height', () => {
  const s0 = createTrackLayoutState([{ id: 'a', height: 50 }], {
    minHeight: 40,
    maxHeight: 160,
    collapsedHeight: 18,
  });
  const s1 = setTrackLayoutHeight(s0, 'a', 150);
  const s2 = collapseTrackLayout(s1, 'a');
  assert.equal(getTrackLayoutTrack(s2, 'a').height, 18);
  const s3 = expandTrackLayout(s2, 'a');
  assert.equal(getTrackLayoutTrack(s3, 'a').height, 150);
  const s4 = setTrackLayoutHeight(s0, 'a', 10);
  assert.equal(getTrackLayoutTrack(s4, 'a').height, 40);
});

test('collapseAll/expandAll restore each track independently and are idempotent', () => {
  const s0 = createTrackLayoutState(sample());
  const s1 = setTrackLayoutHeight(s0, 'v1', 111);
  const s2 = setTrackLayoutHeight(s1, 't1', 155);
  const collapsed = collapseAllTrackLayouts(s2);
  assert.deepEqual(collapsed.tracks.map((t) => t.height), [24, 24, 24]);
  assert.ok(collapsed.tracks.every((t) => t.collapsed));
  assert.equal(collapseAllTrackLayouts(collapsed), collapsed);
  assert.deepEqual(getCollapsedTrackLayoutIds(collapsed), ['v1', 'a1', 't1']);
  assert.deepEqual(getExpandedTrackLayoutIds(collapsed), []);
  const expanded = expandAllTrackLayouts(collapsed);
  assert.deepEqual(expanded.tracks.map((t) => t.height), [111, 48, 155]);
  assert.ok(expanded.tracks.every((t) => !t.collapsed));
  assert.equal(expandAllTrackLayouts(expanded), expanded);
  const empty = createTrackLayoutState();
  assert.equal(collapseAllTrackLayouts(empty), empty);
  assert.equal(expandAllTrackLayouts(empty), empty);
});

test('soloExpand shows only target track, restores its height, and is duplicate-safe', () => {
  let s = createTrackLayoutState(sample());
  s = setTrackLayoutHeight(s, 'v1', 120);
  s = setTrackLayoutHeight(s, 'a1', 64);
  s = setTrackLayoutHeight(s, 't1', 96);
  const solo = soloExpandTrackLayout(s, 'a1');
  assert.equal(getTrackLayoutTrack(solo, 'a1').collapsed, false);
  assert.equal(getTrackLayoutTrack(solo, 'a1').height, 64);
  assert.equal(getTrackLayoutTrack(solo, 'v1').collapsed, true);
  assert.equal(getTrackLayoutTrack(solo, 'v1').height, DEFAULT_COLLAPSED_HEIGHT);
  assert.equal(getTrackLayoutTrack(solo, 'v1').restoreHeight, 120);
  assert.equal(getTrackLayoutTrack(solo, 't1').collapsed, true);
  assert.equal(getTrackLayoutTrack(solo, 't1').restoreHeight, 96);
  assert.equal(isSoloTrackLayoutView(solo), true);
  assert.equal(isSoloTrackLayoutView(solo, 'a1'), true);
  assert.equal(isSoloTrackLayoutView(solo, 'v1'), false);
  assert.equal(soloExpandTrackLayout(solo, 'a1'), solo);
  assert.equal(soloExpandTrackLayout(s, 'nope'), s);

  const switched = soloExpandTrackLayout(solo, 't1');
  assert.equal(getTrackLayoutTrack(switched, 't1').collapsed, false);
  assert.equal(getTrackLayoutTrack(switched, 't1').height, 96);
  assert.equal(getTrackLayoutTrack(switched, 'a1').collapsed, true);
  assert.equal(getTrackLayoutTrack(switched, 'a1').restoreHeight, 64);
  assert.equal(getTrackLayoutTrack(switched, 'v1').collapsed, true);
  assert.equal(getTrackLayoutTrack(switched, 'v1').restoreHeight, 120);

  const restoredAll = expandAllTrackLayouts(switched);
  assert.deepEqual(restoredAll.tracks.map((t) => t.height), [120, 64, 96]);
});

test('height and collapse transitions never alter clips, playhead, or selection', () => {
  const timeline = timelineSample();
  const s0 = createTrackLayoutState(sample(), { timeline });
  const expected = timelineSample();
  const snapshot = JSON.stringify(s0.timeline);
  let s = setTrackLayoutHeight(s0, 'v1', 140);
  s = collapseTrackLayout(s, 'v1');
  s = soloExpandTrackLayout(s, 't1');
  s = collapseAllTrackLayouts(s);
  s = expandAllTrackLayouts(s);
  s = toggleTrackLayoutCollapsed(s, 'a1');
  assert.deepEqual(s.timeline, expected);
  assert.equal(JSON.stringify(s.timeline), snapshot);
  assert.equal(s.timeline, s0.timeline);
  assert.equal(s0.timeline.clips[0].startMs, 1000);
  assert.equal(s0.timeline.clips[0].durationMs, 2500);
  assert.equal(s0.timeline.playheadMs, 2200);
  assert.deepEqual(s0.timeline.selection, { clipIds: ['c1'], trackId: 'v1' });
  assert.equal(createTrackLayoutState(sample()).timeline, null);
});

test('state is immutable across every operation and no-op returns same reference', () => {
  const s0 = createTrackLayoutState(sample(), { timeline: timelineSample() });
  const snapshot = serializeTrackHeightState(s0);
  collapseTrackLayout(s0, 'v1');
  expandTrackLayout(s0, 'v1');
  setTrackLayoutHeight(s0, 'v1', 90);
  collapseAllTrackLayouts(s0);
  expandAllTrackLayouts(s0);
  soloExpandTrackLayout(s0, 'a1');
  executeTrackLayoutCommand(s0, { type: 'collapse', trackId: 'v1' });
  assert.equal(serializeTrackHeightState(s0), snapshot);
});

test('header and toolbar icon models stay icon-only and reflect state', () => {
  let s = createTrackLayoutState(sample());
  const expandedModel = getTrackHeaderToggleModel(s, 'v1');
  assert.equal(expandedModel.icon, 'chevron-down');
  assert.equal(expandedModel.iconOnly, true);
  assert.equal(expandedModel.pressed, true);
  assert.equal(expandedModel.collapsed, false);
  assert.equal(expandedModel.height, 80);
  assert.equal(expandedModel.nextHeight, DEFAULT_COLLAPSED_HEIGHT);

  s = collapseTrackLayout(s, 'v1');
  const collapsedModel = getTrackHeaderToggleModel(s, 'v1');
  assert.equal(collapsedModel.icon, 'chevron-right');
  assert.equal(collapsedModel.pressed, false);
  assert.equal(collapsedModel.collapsed, true);
  assert.equal(collapsedModel.height, DEFAULT_COLLAPSED_HEIGHT);
  assert.equal(collapsedModel.nextHeight, 80);
  assert.equal(getTrackHeaderToggleModel(s, 'missing'), null);

  const toolbar0 = getTrackLayoutToolbarModel(s);
  assert.equal(toolbar0.iconOnly, true);
  assert.equal(toolbar0.collapsedCount, 1);
  assert.equal(toolbar0.allCollapsed, false);
  assert.equal(toolbar0.expandAll.disabled, false);
  const toolbarCollapsed = getTrackLayoutToolbarModel(collapseAllTrackLayouts(s));
  assert.equal(toolbarCollapsed.allCollapsed, true);
  assert.equal(toolbarCollapsed.collapseAll.disabled, true);
  assert.equal(toolbarCollapsed.expandAll.disabled, false);
  const toolbarEmpty = getTrackLayoutToolbarModel(createTrackLayoutState());
  assert.equal(toolbarEmpty.collapseAll.disabled, true);
  assert.equal(toolbarEmpty.expandAll.disabled, true);
});

test('serialize/deserialize roundtrip preserves heights, collapse, options and timeline', () => {
  let s = createTrackLayoutState(sample(), {
    minHeight: 40,
    maxHeight: 200,
    collapsedHeight: 22,
    defaultHeight: 90,
    timeline: timelineSample(),
  });
  s = setTrackLayoutHeight(s, 'v1', 170);
  s = setTrackLayoutHeight(s, 'a1', 66);
  s = collapseTrackLayout(s, 'a1');
  s = soloExpandTrackLayout(s, 'v1');
  const json = serializeTrackHeightState(s);
  const back = deserializeTrackHeightState(json);
  assert.deepEqual(back, s);
  assert.equal(back.minHeight, 40);
  assert.equal(back.maxHeight, 200);
  assert.equal(back.collapsedHeight, 22);
  assert.equal(back.defaultHeight, 90);
  assert.equal(getTrackLayoutTrack(back, 'a1').collapsed, true);
  assert.equal(getTrackLayoutTrack(back, 'a1').height, 22);
  assert.equal(getTrackLayoutTrack(back, 'a1').restoreHeight, 66);
  assert.equal(getTrackLayoutTrack(back, 'v1').height, 170);
  assert.deepEqual(back.timeline, timelineSample());
  assert.deepEqual(deserializeTrackHeightState(JSON.parse(json)), s);
});

test('deserialize rejects malformed input, bad version, and sanitizes track entries', () => {
  for (const bad of ['not json', '', null, undefined, 42, [], {}, { tracks: 'no' }]) {
    assert.equal(deserializeTrackHeightState(bad), null);
  }
  assert.equal(deserializeTrackHeightState(JSON.stringify({ version: 2, tracks: [] })), null);
  const s = deserializeTrackHeightState(JSON.stringify({
    version: 1,
    minHeight: 50,
    maxHeight: 120,
    tracks: [
      { id: 'ok', height: 90, restoreHeight: 70, collapsed: true },
      { id: 'neg', height: -5, restoreHeight: 0 },
      { id: 'ok', height: 10 },
      { nope: true },
      null,
    ],
  }));
  assert.equal(s.tracks.length, 2);
  assert.equal(getTrackLayoutTrack(s, 'ok').collapsed, true);
  assert.equal(getTrackLayoutTrack(s, 'ok').height, 24);
  assert.equal(getTrackLayoutTrack(s, 'ok').restoreHeight, 70);
  assert.equal(getTrackLayoutTrack(s, 'neg').height, 72);
  assert.equal(getTrackLayoutTrack(s, 'neg').restoreHeight, 72);
});

test('AI commands call the same pure transitions and guard invalid commands', () => {
  assert.deepEqual(TRACK_LAYOUT_COMMAND_TYPES, [
    'setHeight', 'collapse', 'expand', 'toggleCollapse',
    'setCollapsed', 'collapseAll', 'expandAll', 'soloExpand',
  ]);
  const s0 = createTrackLayoutState(sample());
  let s = executeTrackLayoutCommand(s0, { type: 'setHeight', trackId: 'v1', height: 150 });
  assert.equal(getTrackLayoutTrack(s, 'v1').height, 150);
  s = executeTrackLayoutCommand(s, { type: 'collapse', trackId: 'v1' });
  assert.equal(getTrackLayoutTrack(s, 'v1').collapsed, true);
  s = executeTrackLayoutCommand(s, { type: 'expand', trackId: 'v1' });
  assert.equal(getTrackLayoutTrack(s, 'v1').height, 150);
  s = executeTrackLayoutCommand(s, { type: 'setCollapsed', trackId: 'a1', collapsed: true });
  assert.equal(getTrackLayoutTrack(s, 'a1').collapsed, true);
  s = executeTrackLayoutCommand(s, { type: 'setCollapsed', trackId: 'a1', collapsed: false });
  assert.equal(getTrackLayoutTrack(s, 'a1').collapsed, false);
  s = executeTrackLayoutCommand(s, { type: 'toggleCollapse', trackId: 't1' });
  assert.equal(getTrackLayoutTrack(s, 't1').collapsed, true);
  s = executeTrackLayoutCommand(s, { type: 'collapseAll' });
  assert.ok(s.tracks.every((t) => t.collapsed));
  s = executeTrackLayoutCommand(s, { type: 'expandAll' });
  assert.ok(s.tracks.every((t) => !t.collapsed));
  s = executeTrackLayoutCommand(s, { type: 'soloExpand', trackId: 'a1' });
  assert.equal(isSoloTrackLayoutView(s, 'a1'), true);
  assert.equal(executeTrackLayoutCommand(s, null), s);
  assert.equal(executeTrackLayoutCommand(s, { type: 'unknown' }), s);
  assert.equal(executeTrackLayoutCommand(s, { type: 'setHeight', trackId: 'v1', height: 0 }), s);
  assert.equal(executeTrackLayoutCommand(s, { type: 'setCollapsed', trackId: 'v1' }), s);
});

test('AI recipe runs sequentially and ignores malformed steps or version mismatch', () => {
  const s0 = createTrackLayoutState(sample());
  const steps = [
    { type: 'setHeight', trackId: 'v1', height: 140 },
    { type: 'collapse', trackId: 'a1' },
    { type: 'bogus' },
    null,
    { type: 'collapseAll' },
    { type: 'soloExpand', trackId: 'v1' },
  ];
  const result = runTrackLayoutRecipe(s0, steps);
  assert.equal(getTrackLayoutTrack(result, 'v1').height, 140);
  assert.equal(isSoloTrackLayoutView(result, 'v1'), true);
  assert.equal(getTrackLayoutTrack(result, 'a1').collapsed, true);
  assert.deepEqual(
    runTrackLayoutRecipe(s0, { version: 1, steps }),
    result,
  );
  assert.equal(runTrackLayoutRecipe(s0, { version: 9, steps }), s0);
  assert.equal(runTrackLayoutRecipe(s0, 'nope'), s0);
  assert.equal(runTrackLayoutRecipe(s0, { steps: 'nope' }), s0);
  assert.equal(runTrackLayoutRecipe(s0, []), s0);
});
