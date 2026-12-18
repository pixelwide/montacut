import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURRENT_VERSION, MIN_ZOOM, MAX_ZOOM, DEFAULT_VIEW,
  normalizeViewState, restoreViewState, serializeViewState, parseViewState,
  runOperation, runInstruction,
} from '../src/modules/monta-session-restore-view-ui-prep.mjs';

const saved = { version: 2, playhead: 12, selectedClipId: 'c1', scrollLeft: 300, zoom: 120 };
const context = { duration: 60, viewportWidth: 800, clips: ['c1', { id: 'c2' }] };

test('normalizeViewState accepts a valid current state', () => {
  assert.deepEqual(normalizeViewState(saved), saved);
});

test('legacy v1 and unversioned saves fill defaults', () => {
  const expected = { ...DEFAULT_VIEW, playhead: 5 };
  assert.deepEqual(normalizeViewState({ version: 1, playhead: 5 }), { version: CURRENT_VERSION, ...expected });
  assert.deepEqual(normalizeViewState({ playhead: 5 }), { version: CURRENT_VERSION, ...expected });
});

test('normalizeViewState rejects invalid input', () => {
  assert.throws(() => normalizeViewState(null), TypeError);
  assert.throws(() => normalizeViewState([]), TypeError);
  assert.throws(() => normalizeViewState({ ...saved, version: 9 }), RangeError);
  assert.throws(() => normalizeViewState({ version: 1.5, playhead: 0 }), RangeError);
  assert.throws(() => normalizeViewState({ version: 2, playhead: 0, scrollLeft: 0, zoom: 100 }), TypeError);
  assert.throws(() => normalizeViewState({ ...saved, playhead: -1 }), TypeError);
  assert.throws(() => normalizeViewState({ ...saved, playhead: NaN }), TypeError);
  assert.throws(() => normalizeViewState({ ...saved, scrollLeft: Infinity }), TypeError);
  assert.throws(() => normalizeViewState({ ...saved, zoom: 0 }), TypeError);
  assert.throws(() => normalizeViewState({ ...saved, selectedClipId: '' }), TypeError);
  assert.throws(() => normalizeViewState({ ...saved, selectedClipId: 7 }), TypeError);
});

test('restoreViewState keeps valid state within project bounds', () => {
  const out = restoreViewState(saved, context);
  assert.equal(out.playhead, 12);
  assert.equal(out.selectedClipId, 'c1');
  assert.equal(out.scrollLeft, 300);
  assert.equal(out.zoom, 120);
  assert.equal(out.maxScrollLeft, 60 * 120 - 800);
  assert.deepEqual(out.flags, {
    playheadClamped: false, scrollClamped: false, zoomClamped: false, selectionCleared: false,
  });
});

test('restoreViewState clamps playhead, scroll, zoom and clears deleted selection', () => {
  const out = restoreViewState(
    { version: 2, playhead: 999, selectedClipId: 'gone', scrollLeft: 999999, zoom: 99999 },
    { duration: 10, viewportWidth: 500, clips: [{ id: 'c1' }], maxZoom: 400 },
  );
  assert.equal(out.playhead, 10);
  assert.equal(out.selectedClipId, null);
  assert.equal(out.zoom, 400);
  assert.equal(out.scrollLeft, 10 * 400 - 500);
  assert.deepEqual(out.flags, {
    playheadClamped: true, scrollClamped: true, zoomClamped: true, selectionCleared: true,
  });
});

test('restoreViewState clamps zoom up and scroll to zero when content fits', () => {
  const low = restoreViewState(
    { version: 2, playhead: 0, selectedClipId: null, scrollLeft: 50, zoom: 0.01 },
    { duration: 5, viewportWidth: 2000, clips: [] },
  );
  assert.equal(low.zoom, MIN_ZOOM);
  assert.equal(low.scrollLeft, 0);
  assert.equal(low.maxScrollLeft, 0);
  assert.equal(low.flags.zoomClamped, true);
  assert.equal(low.flags.scrollClamped, true);

  const high = restoreViewState({ ...saved, zoom: 5000 }, context);
  assert.equal(high.zoom, MAX_ZOOM);
  assert.equal(high.flags.zoomClamped, true);
  const custom = restoreViewState({ ...saved, zoom: 5000 }, { ...context, minZoom: 10, maxZoom: 500 });
  assert.equal(custom.zoom, 500);
});

test('restoreViewState handles zero duration and validates context', () => {
  const out = restoreViewState(saved, { duration: 0, viewportWidth: 100, clips: ['c1'] });
  assert.equal(out.playhead, 0);
  assert.equal(out.scrollLeft, 0);
  assert.equal(out.selectedClipId, 'c1');
  assert.throws(() => restoreViewState(saved, { duration: -1 }), TypeError);
  assert.throws(() => restoreViewState(saved, { duration: 1, clips: 'c1' }), TypeError);
  assert.throws(() => restoreViewState(saved, { duration: 1, clips: [{}] }), TypeError);
  assert.throws(() => restoreViewState(saved, { duration: 1, minZoom: 10, maxZoom: 5 }), RangeError);
  assert.throws(() => restoreViewState(saved, null), TypeError);
});

test('serialize/parse round-trips and upgrades legacy saves', () => {
  const json = serializeViewState(saved);
  assert.deepEqual(parseViewState(json), saved);
  assert.deepEqual(parseViewState(serializeViewState({ version: 1, playhead: 3 })), {
    version: CURRENT_VERSION, ...DEFAULT_VIEW, playhead: 3,
  });
  assert.throws(() => parseViewState('{bad'), TypeError);
  assert.throws(() => parseViewState('{"version":7}'), RangeError);
});

test('runOperation and runInstruction share the same behavior', () => {
  const restored = runOperation('restore', { state: saved, context });
  assert.deepEqual(restored, restoreViewState(saved, context));
  assert.deepEqual(runOperation('normalize', { state: saved }), saved);
  assert.equal(runOperation('serialize', { state: saved }), serializeViewState(saved));
  assert.deepEqual(runOperation('parse', { json: serializeViewState(saved) }), saved);
  assert.deepEqual(
    runInstruction(JSON.stringify({ op: 'restore', payload: { state: saved, context } })),
    restored,
  );
  assert.throws(() => runOperation('nope', {}), TypeError);
  assert.throws(() => runOperation('restore', []), TypeError);
  assert.throws(() => runInstruction('not json'), TypeError);
  assert.throws(() => runInstruction('[]'), TypeError);
});
