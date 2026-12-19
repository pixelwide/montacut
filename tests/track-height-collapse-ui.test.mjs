import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STAGE_ORDER, DEFAULT_STAGE_HEIGHTS, createTrackHeightState, getTrack, nearestStage,
  setStage, setTrackHeight, setPinned, togglePinned, collapseAll, expandAll,
  unifyHeights, computeLayout, suggestAutoShrink, serializeState, deserializeState,
} from '../src/modules/track-height-collapse-ui.mjs';

const sample = () => [
  { id: 'v1', kind: 'video', defaultHeight: 72 },
  { id: 'a1', kind: 'audio', defaultHeight: 48 },
  { id: 't1', kind: 'text' },
];

test('create: defaults, kinds, defaultHeight and invalid track filtering', () => {
  const state = createTrackHeightState([
    { id: 'v1', kind: 'video', defaultHeight: 72 }, { id: 'a1', kind: 'audio', defaultHeight: 48 },
    { id: 'x' }, { id: 'v1', kind: 'dup' }, { kind: 'noid' }, null, { id: '' }, { id: 'bad', defaultHeight: -5 }]);
  assert.equal(state.tracks.length, 4);
  assert.deepEqual(state.tracks.map((t) => t.id), ['v1', 'a1', 'x', 'bad']);
  assert.equal(getTrack(state, 'v1').stage, 'normal');
  assert.equal(getTrack(state, 'a1').stage, 'small');
  assert.equal(getTrack(state, 'x').kind, 'video');
  assert.equal(getTrack(state, 'x').stage, 'normal');
  assert.equal(getTrack(state, 'bad').height, 72);
  assert.equal(getTrack(state, 'missing'), null);
  assert.equal(createTrackHeightState().tracks.length, 0);
  assert.equal(createTrackHeightState(null).tracks.length, 0);
});
test('create: options sanitize invalid values', () => {
  const state = createTrackHeightState([{ id: 'a' }], {
    stageHeights: { small: -1, normal: 80 }, minHeight: 0, maxHeight: 10, snapThreshold: -3,
  });
  assert.equal(state.stageHeights.small, DEFAULT_STAGE_HEIGHTS.small);
  assert.equal(state.stageHeights.normal, 80);
  assert.equal(state.minHeight, 20);
  assert.equal(state.maxHeight, 240);
  assert.equal(state.snapThreshold, 6);
});
test('setStage: valid, invalid stage and unknown id', () => {
  const s0 = createTrackHeightState(sample());
  const s1 = setStage(s0, 'v1', 'large');
  assert.equal(getTrack(s1, 'v1').height, DEFAULT_STAGE_HEIGHTS.large);
  assert.equal(getTrack(s1, 'v1').stage, 'large');
  assert.equal(getTrack(s0, 'v1').stage, 'normal');
  assert.equal(setStage(s1, 'v1', 'large'), s1);
  assert.equal(setStage(s1, 'v1', 'huge'), s1);
  assert.equal(setStage(s1, 'nope', 'small'), s1);
});
test('setTrackHeight: clamp, snap, reject negative/NaN/Infinity', () => {
  const s0 = createTrackHeightState(sample());
  const low = setTrackHeight(s0, 'v1', 5);
  assert.equal(getTrack(low, 'v1').height, 24); // clamp to min 20, then snap to collapsed
  assert.equal(getTrack(low, 'v1').stage, 'collapsed');
  const high = setTrackHeight(s0, 'v1', 999);
  assert.equal(getTrack(high, 'v1').height, 240);
  assert.equal(getTrack(high, 'v1').stage, 'large');
  const snap = setTrackHeight(s0, 'v1', 50);
  assert.equal(getTrack(snap, 'v1').height, DEFAULT_STAGE_HEIGHTS.small);
  assert.equal(getTrack(snap, 'v1').stage, 'small');
  const custom = setTrackHeight(s0, 'v1', 95);
  assert.equal(getTrack(custom, 'v1').height, 95);
  assert.equal(getTrack(custom, 'v1').stage, 'normal');
  for (const bad of [-1, NaN, Infinity, '80', null, undefined]) {
    assert.equal(setTrackHeight(s0, 'v1', bad), s0);
  }
  assert.equal(setTrackHeight(s0, 'nope', 80), s0);
});
test('nearestStage picks closest stage', () => {
  const s = createTrackHeightState(sample());
  assert.equal(nearestStage(s, 24), 'collapsed');
  assert.equal(nearestStage(s, 60), 'small');
  assert.equal(nearestStage(s, 110), 'large');
  assert.deepEqual(STAGE_ORDER, ['collapsed', 'small', 'normal', 'large']);
});
test('pinning: setPinned and togglePinned', () => {
  const s0 = createTrackHeightState(sample());
  const s1 = setPinned(s0, 'a1', true);
  assert.equal(getTrack(s1, 'a1').pinned, true);
  assert.equal(setPinned(s1, 'a1', true), s1);
  const s2 = togglePinned(s1, 'a1');
  assert.equal(getTrack(s2, 'a1').pinned, false);
  assert.equal(togglePinned(s0, 'nope'), s0);
  assert.equal(setPinned(s0, 'nope', true), s0);
});
test('batch: collapseAll, expandAll, unifyHeights keep pinned flags', () => {
  const s0 = setPinned(createTrackHeightState(sample()), 'v1', true);
  const collapsed = collapseAll(s0);
  assert.ok(collapsed.tracks.every((t) => t.stage === 'collapsed' && t.height === 24));
  assert.equal(getTrack(collapsed, 'v1').pinned, true);
  assert.equal(collapseAll(collapsed), collapsed);
  const expanded = expandAll(collapsed);
  assert.ok(expanded.tracks.every((t) => t.stage === 'normal' && t.height === 72));
  const unified = unifyHeights(s0, 'large');
  assert.ok(unified.tracks.every((t) => t.stage === 'large' && t.height === 120));
  assert.equal(unifyHeights(s0, 'bogus'), s0);
  assert.deepEqual(unifyHeights(s0), expandAll(s0));
});
test('layout: pinned and scroll regions separated with y offsets', () => {
  let s = createTrackHeightState(sample());
  s = setPinned(s, 'v1', true);
  s = setPinned(s, 't1', true);
  s = setStage(s, 'v1', 'small');
  s = setStage(s, 't1', 'collapsed');
  const layout = computeLayout(s, 100);
  assert.equal(layout.pinnedHeight, 48 + 24);
  assert.equal(layout.scrollHeight, 48);
  assert.equal(layout.totalHeight, 120);
  assert.equal(layout.visibleScrollHeight, 28);
  assert.equal(layout.scrollable, true);
  const byId = Object.fromEntries(layout.tracks.map((t) => [t.id, t]));
  assert.equal(byId.v1.y, 0);
  assert.equal(byId.v1.region, 'pinned');
  assert.equal(byId.t1.y, 48);
  assert.equal(byId.a1.y, 0);
  assert.equal(byId.a1.region, 'scroll');
  assert.equal(computeLayout(s).visibleScrollHeight, 48);
  assert.equal(computeLayout(s).scrollable, false);
});
test('layout edge cases: empty, only pinned, viewport smaller than pinned', () => {
  const empty = computeLayout(createTrackHeightState());
  assert.deepEqual({ p: empty.pinnedHeight, s: empty.scrollHeight, t: empty.totalHeight, v: empty.visibleScrollHeight }, { p: 0, s: 0, t: 0, v: 0 });
  let onlyPinned = createTrackHeightState([{ id: 'p1' }, { id: 'p2' }]);
  onlyPinned = setPinned(setPinned(onlyPinned, 'p1', true), 'p2', true);
  const lp = computeLayout(onlyPinned, 50);
  assert.equal(lp.scrollHeight, 0);
  assert.equal(lp.visibleScrollHeight, 0);
  assert.equal(lp.pinnedHeight, 144);
  assert.equal(lp.scrollable, false);
  assert.equal(lp.tracks.every((t) => t.region === 'pinned'), true);
});
test('suggestAutoShrink: downgrades to fit viewport and reports changes', () => {
  const s = createTrackHeightState(Array.from({ length: 6 }, (_, i) => ({ id: `t${i}` })));
  const fits = suggestAutoShrink(s, 1000);
  assert.equal(fits.fits, true);
  assert.equal(fits.changes.length, 0);
  assert.equal(fits.state, s);
  const shrink = suggestAutoShrink(s, 200);
  assert.equal(shrink.fits, true);
  assert.ok(shrink.totalHeight <= 200);
  assert.ok(shrink.totalHeight < shrink.beforeHeight);
  assert.ok(shrink.changes.length > 0);
  assert.equal(computeLayout(shrink.state).totalHeight, shrink.totalHeight);
  for (const c of shrink.changes) {
    assert.ok(STAGE_ORDER.indexOf(c.to) < STAGE_ORDER.indexOf(c.from));
    assert.equal(getTrack(shrink.state, c.id).stage, c.to);
  }
  const tiny = suggestAutoShrink(s, 50);
  assert.equal(tiny.fits, false);
  assert.ok(tiny.state.tracks.every((t) => t.stage === 'collapsed'));
});
test('suggestAutoShrink: prefers scroll tracks, handles invalid viewport and pinned-only', () => {
  let s = createTrackHeightState([{ id: 'p' }, { id: 'a' }]);
  s = setPinned(s, 'p', true);
  const res = suggestAutoShrink(s, 100);
  assert.equal(res.fits, true);
  assert.equal(getTrack(res.state, 'p').stage, 'normal');
  assert.equal(getTrack(res.state, 'a').stage, 'collapsed');
  const bad = suggestAutoShrink(s, NaN);
  assert.equal(bad.fits, false);
  assert.equal(bad.state, s);
  const onlyPinned = setPinned(createTrackHeightState([{ id: 'p' }]), 'p', true);
  const r2 = suggestAutoShrink(onlyPinned, 30);
  assert.equal(r2.fits, true);
  assert.equal(getTrack(r2.state, 'p').stage, 'collapsed');
});
test('serialize/deserialize roundtrip preserves state and options', () => {
  let s = createTrackHeightState(sample(), { snapThreshold: 4, maxHeight: 200 });
  s = setPinned(s, 'v1', true);
  s = setStage(s, 'a1', 'large');
  s = setTrackHeight(s, 't1', 100);
  const back = deserializeState(serializeState(s));
  assert.deepEqual(back, s);
  assert.deepEqual([back.maxHeight, back.snapThreshold], [200, 4]);
  assert.equal(getTrack(back, 'v1').pinned, true);
  assert.equal(getTrack(back, 't1').height, 100);
  assert.equal(deserializeState(JSON.stringify({ tracks: [] })).tracks.length, 0);
});
test('deserialize rejects malformed input and sanitizes track data', () => {
  for (const bad of ['not json', null, {}, '[]']) assert.equal(deserializeState(bad), null);
  const s = deserializeState(JSON.stringify({ tracks: [
    { id: 'ok', height: 5, pinned: 1 }, { id: 'neg', height: -10 }, { id: 'ok' }, { nope: true },
  ] }));
  assert.equal(s.tracks.length, 2);
  assert.equal(getTrack(s, 'ok').height, 20);
  assert.equal(getTrack(s, 'ok').pinned, true);
  assert.equal(getTrack(s, 'neg').height, 72);
});
test('state is immutable across operations', () => {
  const s = createTrackHeightState(sample());
  const snapshot = serializeState(s);
  setStage(s, 'v1', 'large');
  setTrackHeight(s, 'v1', 90);
  setPinned(s, 'v1', true);
  collapseAll(s);
  suggestAutoShrink(s, 10);
  computeLayout(s);
  assert.equal(serializeState(s), snapshot);
});
