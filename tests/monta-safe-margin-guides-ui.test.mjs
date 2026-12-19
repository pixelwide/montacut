import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASPECT_RATIO_PRESETS, createGuideState, deserializeGuideState, fitFrameRect,
  formatAspectRatio, getGuideGeometry, parseAspectRatio, serializeGuideState,
  setVisibility, toggleVisibility,
} from '../src/modules/monta-safe-margin-guides-ui.mjs';

const closeTo = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${actual} !~= ${expected}`);

test('presets are frozen and include common ratios', () => {
  assert.deepEqual(ASPECT_RATIO_PRESETS['16:9'], { width: 16, height: 9 });
  assert.deepEqual(ASPECT_RATIO_PRESETS['9:16'], { width: 9, height: 16 });
  assert.ok(Object.isFrozen(ASPECT_RATIO_PRESETS));
  assert.ok(Object.isFrozen(ASPECT_RATIO_PRESETS['16:9']));
});

test('parseAspectRatio accepts strings, objects, and decimals', () => {
  assert.deepEqual(parseAspectRatio(' 16 : 9 '), { width: 16, height: 9 });
  assert.deepEqual(parseAspectRatio({ width: 4, height: 5 }), { width: 4, height: 5 });
  assert.deepEqual(parseAspectRatio('1.85:1'), { width: 1.85, height: 1 });
});

test('parseAspectRatio rejects invalid input', () => {
  const bad = ['16:0', 'abc', '', '0:9', '-1:2', '16:9:1', 0, null, [], {}, { width: 0, height: 9 },
    { width: NaN, height: 9 }, { width: Infinity, height: 9 }, { width: 16 }, { width: 16, height: 9, x: 1 }];
  for (const input of bad) assert.throws(() => parseAspectRatio(input));
});

test('formatAspectRatio reduces integers and trims decimals', () => {
  assert.equal(formatAspectRatio({ width: 32, height: 18 }), '16:9');
  assert.equal(formatAspectRatio('9:16'), '9:16');
  assert.equal(formatAspectRatio('1.85000:1'), '1.85:1');
  assert.throws(() => formatAspectRatio('bad'));
});

test('createGuideState defaults and deep freezes', () => {
  const state = createGuideState();
  assert.equal(state.version, 1);
  assert.deepEqual(state.aspectRatio, { width: 16, height: 9 });
  assert.equal(state.safeMargin, 0.1);
  assert.deepEqual(state.visibility, { safeArea: true, center: true, thirds: true });
  assert.ok(Object.isFrozen(state) && Object.isFrozen(state.visibility) && Object.isFrozen(state.aspectRatio));
});

test('createGuideState supports custom values and partial visibility', () => {
  const state = createGuideState({ aspectRatio: '9:16', safeMargin: 0, visibility: { center: false } });
  assert.deepEqual(state.aspectRatio, { width: 9, height: 16 });
  assert.equal(state.safeMargin, 0);
  assert.deepEqual(state.visibility, { safeArea: true, center: false, thirds: true });
});

test('createGuideState rejects invalid options, margin, and visibility', () => {
  for (const margin of [-0.01, 0.5, 1, NaN, '0.1', null]) {
    assert.throws(() => createGuideState({ safeMargin: margin }));
  }
  assert.throws(() => createGuideState({ aspectRatio: null }));
  assert.throws(() => createGuideState({ unknown: true }));
  assert.throws(() => createGuideState({ visibility: { safeArea: 'yes' } }));
  assert.throws(() => createGuideState({ visibility: { extra: true } }));
  assert.throws(() => createGuideState(null));
});

test('setVisibility and toggleVisibility are immutable and validated', () => {
  const state = createGuideState();
  const hidden = setVisibility(state, 'safeArea', false);
  assert.equal(hidden.visibility.safeArea, false);
  assert.equal(state.visibility.safeArea, true);
  assert.ok(Object.isFrozen(hidden.visibility));
  assert.equal(toggleVisibility(hidden, 'safeArea').visibility.safeArea, true);
  assert.throws(() => setVisibility(state, 'bogus', true));
  assert.throws(() => setVisibility(state, 'center', 1));
  assert.throws(() => toggleVisibility(state, 'bogus'));
  assert.throws(() => setVisibility({ ...state, version: 2 }, 'center', true));
});

test('getGuideGeometry returns normalized safe area, center, and thirds', () => {
  const geo = getGuideGeometry(createGuideState({ safeMargin: 0.1 }));
  assert.equal(geo.units, 'normalized');
  assert.equal(geo.viewport, null);
  assert.deepEqual(geo.safeArea, { x: 0.1, y: 0.1, width: 0.8, height: 0.8 });
  assert.deepEqual(geo.center.vertical, [{ x: 0.5, y1: 0, y2: 1 }]);
  assert.deepEqual(geo.center.horizontal, [{ x1: 0, x2: 1, y: 0.5 }]);
  assert.equal(geo.thirds.vertical.length, 2);
  closeTo(geo.thirds.vertical[0].x, 1 / 3);
  closeTo(geo.thirds.vertical[1].x, 2 / 3);
  closeTo(geo.thirds.horizontal[0].y, 1 / 3);
  closeTo(geo.thirds.horizontal[1].y, 2 / 3);
  assert.ok(Object.isFrozen(geo.thirds.vertical[0]));
});

test('getGuideGeometry scales coordinates to a pixel viewport', () => {
  const state = createGuideState({ aspectRatio: '16:9', safeMargin: 0.1 });
  const geo = getGuideGeometry(state, { width: 1600, height: 900 });
  assert.equal(geo.units, 'px');
  assert.deepEqual(geo.viewport, { width: 1600, height: 900 });
  assert.deepEqual(geo.safeArea, { x: 160, y: 90, width: 1280, height: 720 });
  assert.deepEqual(geo.center.vertical, [{ x: 800, y1: 0, y2: 900 }]);
  assert.deepEqual(geo.center.horizontal, [{ x1: 0, x2: 1600, y: 450 }]);
  closeTo(geo.thirds.vertical[0].x, 1600 / 3);
  closeTo(geo.thirds.vertical[1].x, 3200 / 3);
  closeTo(geo.thirds.horizontal[0].y, 300);
  closeTo(geo.thirds.horizontal[1].y, 600);
});

test('getGuideGeometry rejects invalid viewport', () => {
  const state = createGuideState();
  const bad = [null, {}, { width: 0, height: 10 }, { width: 10, height: -1 },
    { width: NaN, height: 10 }, { width: 10, height: 10, extra: 1 }, '100x100'];
  for (const viewport of bad) assert.throws(() => getGuideGeometry(state, viewport));
});

test('fitFrameRect letterboxes 16:9 and pillarboxes 9:16 in a square', () => {
  const wide = fitFrameRect('16:9', { width: 1000, height: 1000 });
  closeTo(wide.width, 1000); closeTo(wide.height, 562.5); closeTo(wide.x, 0); closeTo(wide.y, 218.75);
  const tall = fitFrameRect('9:16', { width: 1000, height: 1000 });
  closeTo(tall.width, 562.5); closeTo(tall.height, 1000); closeTo(tall.x, 218.75); closeTo(tall.y, 0);
  assert.ok(Object.isFrozen(wide));
  assert.throws(() => fitFrameRect('16:9', { width: 0, height: 100 }));
  assert.throws(() => fitFrameRect('nope', { width: 100, height: 100 }));
});

test('safe margin rectangle differs per fitted aspect ratio frame', () => {
  const wideFrame = fitFrameRect('16:9', { width: 1600, height: 900 });
  const wideGeo = getGuideGeometry(createGuideState({ aspectRatio: '16:9', safeMargin: 0.1 }),
    { width: wideFrame.width, height: wideFrame.height });
  assert.deepEqual(wideGeo.safeArea, { x: 160, y: 90, width: 1280, height: 720 });
  const tallFrame = fitFrameRect('9:16', { width: 900, height: 1600 });
  const tallGeo = getGuideGeometry(createGuideState({ aspectRatio: '9:16', safeMargin: 0.1 }),
    { width: tallFrame.width, height: tallFrame.height });
  assert.deepEqual(tallGeo.safeArea, { x: 90, y: 160, width: 720, height: 1280 });
});

test('serializeGuideState / deserializeGuideState roundtrip', () => {
  const state = createGuideState({
    aspectRatio: '4:5', safeMargin: 0.12,
    visibility: { safeArea: false, center: true, thirds: false },
  });
  const json = serializeGuideState(state);
  const restored = deserializeGuideState(json);
  assert.deepEqual(restored, state);
  assert.ok(Object.isFrozen(restored));
  assert.equal(serializeGuideState(restored), json);
  assert.deepEqual(getGuideGeometry(restored), getGuideGeometry(state));
});

test('deserializeGuideState rejects malformed payloads', () => {
  const valid = JSON.parse(serializeGuideState(createGuideState()));
  const cases = [
    '{not json', 'null', '[]',
    JSON.stringify({ ...valid, version: 2 }),
    JSON.stringify({ ...valid, extra: true }),
    JSON.stringify({ ...valid, safeMargin: 0.5 }),
    JSON.stringify({ ...valid, safeMargin: '0.1' }),
    JSON.stringify({ ...valid, aspectRatio: { width: 0, height: 9 } }),
    JSON.stringify({ ...valid, visibility: { safeArea: true, center: true } }),
    JSON.stringify({ ...valid, visibility: { ...valid.visibility, center: 1 } }),
    JSON.stringify({ version: 1, aspectRatio: valid.aspectRatio, safeMargin: 0.1 }),
  ];
  for (const json of cases) assert.throws(() => deserializeGuideState(json));
  for (const value of [null, undefined, 42, {}, valid]) assert.throws(() => deserializeGuideState(value));
});

test('serializeGuideState rejects tampered state', () => {
  const state = createGuideState();
  const cases = [
    { ...state, version: 9 },
    { ...state, safeMargin: -0.1 },
    { ...state, aspectRatio: 'bad' },
    { ...state, visibility: { ...state.visibility, thirds: 'on' } },
    { ...state, extra: 1 },
    { version: 1, aspectRatio: state.aspectRatio, safeMargin: 0.1 },
  ];
  for (const bad of cases) assert.throws(() => serializeGuideState(bad));
  assert.throws(() => serializeGuideState(null));
});
