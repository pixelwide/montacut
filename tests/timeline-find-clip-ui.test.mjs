import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFindState,
  setFilter,
  navigate,
  selectResult,
  removeClips,
  getResultClips,
  getStatus,
  computeTargetViewport,
  serializeFindState,
  deserializeFindState,
} from '../src/modules/timeline-find-clip-ui.mjs';

const CLIPS = [
  { id: 'c3', trackId: 'v1', startMs: 5000, durationMs: 2000, name: 'City Sunset', tags: ['b-roll', 'warm'], kind: 'video' },
  { id: 'c1', trackId: 'v1', startMs: 0, durationMs: 1000, name: 'Intro Title', tags: ['title'], kind: 'text' },
  { id: 'c2', trackId: 'a1', startMs: 1000, durationMs: 3000, name: 'Voice Over', tags: ['voice', 'warm'], kind: 'audio' },
  { id: 'c4', trackId: 'v2', startMs: 1000, durationMs: 1500, name: 'Logo Sting', tags: ['logo'], kind: 'video' },
];

test('filters by query, tags, kind, track and empty query', () => {
  assert.deepEqual(createFindState({ clips: CLIPS }).results, ['c1', 'c2', 'c4', 'c3']);
  assert.deepEqual(createFindState({ clips: CLIPS, filter: { query: '  sunset ' } }).results, ['c3']);
  assert.deepEqual(createFindState({ clips: CLIPS, filter: { query: 'warm' } }).results, ['c2', 'c3']);
  assert.deepEqual(createFindState({ clips: CLIPS, filter: { tags: ['WARM', 'voice'] } }).results, ['c2']);
  assert.deepEqual(createFindState({ clips: CLIPS, filter: { kind: 'VIDEO' } }).results, ['c4', 'c3']);
  assert.deepEqual(createFindState({ clips: CLIPS, filter: { trackId: 'v1' } }).results, ['c1', 'c3']);
  assert.deepEqual(createFindState({ clips: CLIPS, filter: { query: '   ', tags: [] } }).results, ['c1', 'c2', 'c4', 'c3']);
  assert.deepEqual(createFindState({ clips: CLIPS, filter: { query: 'nomatch' } }).results, []);
});

test('result clips expose sorted clips and stay detached', () => {
  const state = createFindState({ clips: CLIPS });
  const result = getResultClips(state);
  assert.deepEqual(result.map((c) => c.id), ['c1', 'c2', 'c4', 'c3']);
  result[0].name = 'mutated';
  assert.equal(getResultClips(state)[0].name, 'Intro Title');
});

test('navigate next/prev from playhead with wrap-around', () => {
  const base = createFindState({ clips: CLIPS, filter: { query: 'o' }, playheadMs: 0 });
  assert.deepEqual(base.results, ['c1', 'c2', 'c4', 'c3']);
  assert.equal(navigate(base, 'next').currentClipId, 'c2');
  assert.equal(navigate(base, 'next', 1500).currentClipId, 'c3');
  assert.equal(navigate(base, 'next', 9000).currentClipId, 'c1');
  assert.equal(navigate(base, 'prev', 1500).currentClipId, 'c4');
  assert.equal(navigate(base, 'prev', 0).currentClipId, 'c3');
  assert.equal(navigate(base, 'prev', 1).currentClipId, 'c1');
});

test('navigate steps from current selection and handles empty results', () => {
  let state = createFindState({ clips: CLIPS, playheadMs: 0 });
  state = navigate(state, 'next', 0);
  assert.equal(state.currentClipId, 'c2');
  assert.equal(navigate(state, 'next').currentClipId, 'c4');
  assert.equal(navigate(state, 'prev').currentClipId, 'c1');
  assert.equal(navigate(navigate(state, 'prev'), 'prev').currentClipId, 'c3');
  const empty = createFindState({ clips: CLIPS, filter: { query: 'zzz' } });
  const moved = navigate(empty, 'next');
  assert.equal(moved.currentClipId, null);
  assert.deepEqual(getStatus(moved), {
    total: 0, index: -1, position: 0, currentClipId: null, hasResults: false, hasSelection: false,
  });
});

test('status reports count and position, selection validates index', () => {
  let state = createFindState({ clips: CLIPS, filter: { kind: 'video' } });
  assert.deepEqual(getStatus(state), {
    total: 2, index: -1, position: 0, currentClipId: null, hasResults: true, hasSelection: false,
  });
  state = selectResult(state, 1);
  assert.deepEqual(getStatus(state), {
    total: 2, index: 1, position: 2, currentClipId: 'c3', hasResults: true, hasSelection: true,
  });
  assert.throws(() => selectResult(state, 2), TypeError);
  assert.throws(() => selectResult(state, -1), TypeError);
  assert.throws(() => selectResult(state, 0.5), TypeError);
});

test('filter changes recompute results and drop stale selection', () => {
  let state = createFindState({ clips: CLIPS, currentClipId: 'c3' });
  assert.equal(getStatus(state).position, 4);
  state = setFilter(state, { kind: 'video' });
  assert.equal(state.currentClipId, 'c3');
  assert.equal(getStatus(state).position, 2);
  state = setFilter(state, { kind: 'audio' });
  assert.equal(state.currentClipId, null);
  assert.deepEqual(state.results, ['c2']);
  state = setFilter(state, { kind: null, trackId: null });
  assert.deepEqual(state.results, ['c1', 'c2', 'c4', 'c3']);
});

test('removing clips corrects selection index and handles empty list', () => {
  let state = createFindState({ clips: CLIPS, currentClipId: 'c4' });
  assert.equal(getStatus(state).position, 3);
  state = removeClips(state, ['c4']);
  assert.equal(state.currentClipId, 'c3');
  assert.equal(getStatus(state).position, 3);
  state = removeClips(state, ['c1', 'c2', 'c3']);
  assert.equal(state.currentClipId, null);
  assert.equal(getStatus(state).total, 0);
});

test('target viewport fits clip with padding and clamps zoom', () => {
  const state = selectResult(createFindState({ clips: CLIPS }), 0); // c1 at 0..1000
  const vp = computeTargetViewport(state, { viewportWidthPx: 850, paddingRatio: 0.2 });
  assert.equal(vp.clipId, 'c1');
  assert.equal(vp.startMs, 0);
  assert.ok(Math.abs(vp.pixelsPerMs - 0.68) < 1e-9);
  assert.ok(Math.abs(vp.visibleMs - 1250) < 1e-9);
  const wide = computeTargetViewport(selectResult(createFindState({ clips: CLIPS }), 3), { viewportWidthPx: 1000 });
  assert.ok(wide.startMs > 0);
  const capped = computeTargetViewport(state, { viewportWidthPx: 850, paddingRatio: 0.2, maxPixelsPerMs: 0.5 });
  assert.equal(capped.pixelsPerMs, 0.5);
  assert.equal(capped.startMs, 0);
  const narrow = computeTargetViewport(state, { viewportWidthPx: 100, maxPixelsPerMs: 0.00001, minPixelsPerMs: 0.000001 });
  assert.equal(narrow.pixelsPerMs, 0.00001);
  assert.equal(computeTargetViewport(createFindState({ clips: CLIPS })), null);
});

test('serialize/deserialize round-trips state', () => {
  let state = createFindState({ clips: CLIPS, filter: { query: 'warm' }, playheadMs: 1200 });
  state = navigate(state, 'next');
  const json = serializeFindState(state);
  assert.deepEqual(deserializeFindState(json), state);
  assert.equal(deserializeFindState(serializeFindState(state)).currentClipId, state.currentClipId);
});

test('invalid inputs are rejected', () => {
  assert.throws(() => createFindState(null), TypeError);
  assert.throws(() => createFindState({ clips: 'nope' }), TypeError);
  assert.throws(() => createFindState({ clips: [{ id: 'x' }] }), TypeError);
  assert.throws(() => createFindState({ clips: [{ ...CLIPS[0], durationMs: 0 }] }), TypeError);
  assert.throws(() => createFindState({ clips: [{ ...CLIPS[0], startMs: -1 }] }), TypeError);
  assert.throws(() => createFindState({ clips: [CLIPS[0], { ...CLIPS[0] }] }), TypeError);
  assert.throws(() => createFindState({ clips: CLIPS, playheadMs: -5 }), TypeError);
  assert.throws(() => createFindState({ clips: CLIPS, playheadMs: Number.NaN }), TypeError);
  assert.throws(() => createFindState({ clips: CLIPS, filter: { query: 3 } }), TypeError);
  assert.throws(() => createFindState({ clips: CLIPS, filter: { tags: 'warm' } }), TypeError);
  assert.throws(() => createFindState({ clips: CLIPS, filter: { bogus: 1 } }), TypeError);
  assert.throws(() => createFindState({ clips: CLIPS, filter: { kind: '  ' } }), TypeError);
  const state = createFindState({ clips: CLIPS });
  assert.throws(() => navigate(state, 'sideways'), TypeError);
  assert.throws(() => navigate(state, 'next', -1), TypeError);
  assert.throws(() => removeClips(state, 'c1'), TypeError);
  assert.throws(() => setFilter(state, null), TypeError);
  assert.throws(() => computeTargetViewport(state, { viewportWidthPx: 0 }), TypeError);
  assert.throws(() => computeTargetViewport(state, { paddingRatio: 1 }), TypeError);
  assert.throws(() => deserializeFindState('not json'), TypeError);
  assert.throws(() => deserializeFindState(JSON.stringify({ version: 99 })), TypeError);
  assert.throws(() => deserializeFindState(42), TypeError);
});
