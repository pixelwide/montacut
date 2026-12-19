import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMinimapMap,
  timeToX,
  xToTime,
  clampViewport,
  viewportToBox,
  boxToViewport,
  dragViewport,
  centerViewportAt,
  clickToViewport,
  shouldFollowPlayhead,
  followPlayhead,
  summarizeClips,
  applyMinimapAction,
  serializeMinimapState,
  parseMinimapState,
  assertNonNegative,
  assertPositive,
} from '../src/modules/timeline-minimap-ui.mjs';

const map = createMinimapMap({ duration: 1000, width: 500, minViewportMs: 100 });
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('map validation rejects negative, NaN and zero width', () => {
  assert.throws(() => createMinimapMap({ duration: -1, width: 100 }), RangeError);
  assert.throws(() => createMinimapMap({ duration: NaN, width: 100 }), TypeError);
  assert.throws(() => createMinimapMap({ duration: 100, width: 0 }), RangeError);
  assert.throws(() => createMinimapMap({ duration: 100, width: 100, minViewportMs: -1 }), RangeError);
  assert.ok(Object.isFrozen(map));
  assert.throws(() => assertNonNegative(Infinity), TypeError);
  assert.throws(() => assertPositive(-1), RangeError);
});

test('timeToX and xToTime convert and clamp', () => {
  assert.equal(timeToX(0, map), 0);
  assert.equal(timeToX(500, map), 250);
  assert.equal(timeToX(1000, map), 500);
  assert.equal(timeToX(2000, map), 500);
  assert.equal(xToTime(0, map), 0);
  assert.equal(xToTime(250, map), 500);
  assert.equal(xToTime(9999, map), 1000);
  near(xToTime(timeToX(321, map), map), 321);
  assert.throws(() => timeToX(-1, map), RangeError);
  assert.throws(() => timeToX(NaN, map), TypeError);
  assert.throws(() => xToTime(-0.1, map), RangeError);
  assert.throws(() => xToTime(NaN, map), TypeError);
});

test('zero duration is safe', () => {
  const zero = createMinimapMap({ duration: 0, width: 300, minViewportMs: 50 });
  assert.equal(timeToX(0, zero), 0);
  assert.equal(xToTime(100, zero), 0);
  assert.deepEqual(clampViewport({ start: 0, end: 10 }, zero), { start: 0, end: 0 });
  assert.deepEqual(dragViewport({ start: 0, end: 0 }, 40, zero), { start: 0, end: 0 });
  assert.deepEqual(centerViewportAt(5, 10, zero), { start: 0, end: 0 });
  assert.deepEqual(viewportToBox({ start: 0, end: 0 }, zero), { x: 0, width: 0 });
});

test('viewport clamping enforces bounds, min width and oversized viewport', () => {
  assert.deepEqual(clampViewport({ start: 0, end: 100 }, map), { start: 0, end: 100 });
  assert.deepEqual(clampViewport({ start: 950, end: 990 }, map), { start: 900, end: 1000 });
  assert.deepEqual(clampViewport({ start: 100, end: 120 }, map), { start: 100, end: 200 });
  assert.deepEqual(clampViewport({ start: 0, end: 5000 }, map), { start: 0, end: 1000 });
  assert.deepEqual(clampViewport({ start: 300, end: 300 }, map), { start: 300, end: 400 });
  assert.throws(() => clampViewport({ start: 10, end: 5 }, map), RangeError);
  assert.throws(() => clampViewport({ start: -1, end: 5 }, map), RangeError);
});

test('viewportToBox and boxToViewport round trip', () => {
  const box = viewportToBox({ start: 200, end: 600 }, map);
  assert.deepEqual(box, { x: 100, width: 200 });
  assert.deepEqual(boxToViewport(box, map), { start: 200, end: 600 });
  assert.deepEqual(boxToViewport({ x: 400, width: 200 }, map), { start: 800, end: 1000 });
  assert.deepEqual(boxToViewport({ x: 0, width: 600 }, map), { start: 0, end: 1000 });
  assert.throws(() => boxToViewport({ x: -1, width: 10 }, map), RangeError);
  assert.throws(() => boxToViewport({ x: NaN, width: 10 }, map), TypeError);
});

test('dragViewport moves, preserves span and clamps at edges', () => {
  const v = { start: 200, end: 400 };
  assert.deepEqual(dragViewport(v, 100, map), { start: 400, end: 600 });
  assert.deepEqual(dragViewport(v, -1000, map), { start: 0, end: 200 });
  assert.deepEqual(dragViewport(v, 5000, map), { start: 800, end: 1000 });
  assert.deepEqual(dragViewport({ start: 0, end: 3000 }, 100, map), { start: 0, end: 1000 });
  assert.deepEqual(v, { start: 200, end: 400 });
  assert.throws(() => dragViewport(v, NaN, map), TypeError);
  assert.throws(() => dragViewport(v, Infinity, map), TypeError);
});

test('click centers viewport and preserves span', () => {
  assert.deepEqual(clickToViewport(125, 200, map), { start: 150, end: 350 });
  assert.deepEqual(clickToViewport(0, 200, map), { start: 0, end: 200 });
  assert.deepEqual(clickToViewport(500, 200, map), { start: 800, end: 1000 });
  assert.deepEqual(centerViewportAt(500, 10, map), { start: 450, end: 550 });
  assert.throws(() => centerViewportAt(-1, 100, map), RangeError);
});

test('playhead follow detection and shift', () => {
  const v = { start: 200, end: 400 };
  assert.equal(shouldFollowPlayhead(v, 300, map), false);
  assert.equal(shouldFollowPlayhead(v, 200, map), false);
  assert.equal(shouldFollowPlayhead(v, 400, map), false);
  assert.equal(shouldFollowPlayhead(v, 450, map), true);
  assert.equal(shouldFollowPlayhead(v, 100, map), true);
  assert.equal(shouldFollowPlayhead(v, 5000, map), true);
  assert.deepEqual(followPlayhead(v, 300, map), v);
  assert.deepEqual(followPlayhead(v, 450, map), { start: 250, end: 450 });
  assert.deepEqual(followPlayhead(v, 50, map), { start: 50, end: 250 });
  assert.deepEqual(followPlayhead(v, 990, map), { start: 790, end: 990 });
  assert.throws(() => shouldFollowPlayhead(v, -1, map), RangeError);
  assert.throws(() => followPlayhead(v, NaN, map), TypeError);
});

test('summarizeClips merges overlaps per track and keeps tracks separate', () => {
  const clips = [
    { track: 'video', start: 0, end: 100 },
    { track: 'video', start: 80, end: 200 },
    { track: 'video', start: 200, end: 250 },
    { track: 'video', start: 400, end: 500 },
    { track: 'audio', start: 50, end: 150 },
  ];
  const bars = summarizeClips(clips, map);
  assert.equal(bars.length, 3);
  assert.deepEqual(bars[0], { track: 'video', start: 0, end: 250, count: 3, x: 0, width: 125 });
  assert.deepEqual(bars[1], { track: 'video', start: 400, end: 500, count: 1, x: 200, width: 50 });
  assert.deepEqual(bars[2], { track: 'audio', start: 50, end: 150, count: 1, x: 25, width: 50 });
  assert.deepEqual(summarizeClips([], map), []);
  assert.deepEqual(summarizeClips([{ track: 1, start: 0, end: 0 }], map), [
    { track: 1, start: 0, end: 0, count: 1, x: 0, width: 0 },
  ]);
  assert.deepEqual(summarizeClips([{ track: 't', start: 900, end: 1500 }], map), [
    { track: 't', start: 900, end: 1000, count: 1, x: 450, width: 50 },
  ]);
});

test('summarizeClips validates clips', () => {
  assert.throws(() => summarizeClips('nope', map), TypeError);
  assert.throws(() => summarizeClips([{ track: 'a', start: -1, end: 10 }], map), RangeError);
  assert.throws(() => summarizeClips([{ track: 'a', start: NaN, end: 10 }], map), TypeError);
  assert.throws(() => summarizeClips([{ track: 'a', start: 10, end: 5 }], map), RangeError);
  assert.throws(() => summarizeClips([{ start: 0, end: 5 }], map), TypeError);
});

test('serialize and parse round trip', () => {
  const state = { map, viewport: { start: 200, end: 600 }, playhead: 300 };
  const json = serializeMinimapState(state);
  assert.deepEqual(parseMinimapState(json), state);
  assert.equal(serializeMinimapState(parseMinimapState(json)), json);
  const clamped = parseMinimapState(JSON.stringify({
    map: { duration: 1000, width: 500, minViewportMs: 100 },
    viewport: { start: 950, end: 990 },
    playhead: 2000,
  }));
  assert.deepEqual(clamped.viewport, { start: 900, end: 1000 });
  assert.equal(clamped.playhead, 1000);
  assert.throws(() => parseMinimapState('{bad'), SyntaxError);
  assert.throws(() => parseMinimapState('[]'), TypeError);
  assert.throws(() => parseMinimapState(JSON.stringify({
    map: { duration: 1000, width: 500 },
    viewport: { start: 0, end: 100 },
    playhead: -1,
  })), RangeError);
});

test('applyMinimapAction drives drag, click, seek and follow recipes', () => {
  const state = { map, viewport: { start: 200, end: 400 }, playhead: 250 };
  const dragged = applyMinimapAction(state, { type: 'drag', deltaX: 100 });
  assert.deepEqual(dragged.viewport, { start: 400, end: 600 });
  assert.equal(dragged.playhead, 250);
  const clicked = applyMinimapAction(state, { type: 'click', x: 250 });
  assert.deepEqual(clicked.viewport, { start: 400, end: 600 });
  const sought = applyMinimapAction(state, { type: 'seek', playhead: 900 });
  assert.equal(sought.playhead, 900);
  assert.deepEqual(sought.viewport, { start: 700, end: 900 });
  const noFollow = applyMinimapAction(state, { type: 'seek', playhead: 900, follow: false });
  assert.deepEqual(noFollow.viewport, { start: 200, end: 400 });
  assert.equal(noFollow.playhead, 900);
  const followed = applyMinimapAction(state, { type: 'follow', playhead: 50 });
  assert.deepEqual(followed.viewport, { start: 50, end: 250 });
  assert.equal(followed.playhead, 50);
  assert.throws(() => applyMinimapAction(state, { type: 'nope' }), RangeError);
  assert.throws(() => applyMinimapAction(state, { type: 'drag', deltaX: NaN }), TypeError);
  assert.equal(state.viewport.start, 200);
});
