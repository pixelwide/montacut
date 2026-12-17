import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULTS,
  clamp01,
  computeProgress,
  markerFromTime,
  normalizeConfig,
  computeOverlayLayout,
  serializeOverlayConfig,
  deserializeOverlayConfig,
} from './monta-progress-bar-overlay-ui.mjs';

const VIEWPORT = { width: 1000, height: 600 };

test('computeProgress: ratio and boundary clamps', () => {
  assert.equal(computeProgress(0, 100), 0);
  assert.equal(computeProgress(25, 100), 0.25);
  assert.equal(computeProgress(100, 100), 1);
  assert.equal(computeProgress(150, 100), 1);
  assert.equal(computeProgress(-10, 100), 0);
});

test('computeProgress: rejects invalid input', () => {
  assert.throws(() => computeProgress(1, 0), RangeError);
  assert.throws(() => computeProgress(1, -5), RangeError);
  assert.throws(() => computeProgress(1, NaN), TypeError);
  assert.throws(() => computeProgress(Infinity, 10), TypeError);
  assert.throws(() => computeProgress('5', 10), TypeError);
  assert.throws(() => computeProgress(5, '10'), TypeError);
});

test('clamp01: clamps and rejects non-finite values', () => {
  assert.equal(clamp01(-0.5), 0);
  assert.equal(clamp01(0.4), 0.4);
  assert.equal(clamp01(2), 1);
  assert.throws(() => clamp01(Number.NaN), TypeError);
  assert.throws(() => clamp01('0.5'), TypeError);
});

test('normalizeConfig: defaults and custom values', () => {
  assert.deepEqual(normalizeConfig(), DEFAULTS);
  const config = normalizeConfig({
    position: 'top',
    thickness: 12,
    trackColor: '#fff',
    fillColor: '#00ff0080',
    inset: 8,
    markers: [{ ratio: 0.5, color: '#123456', label: 'mid' }],
  });
  assert.equal(config.position, 'top');
  assert.equal(config.thickness, 12);
  assert.equal(config.trackColor, '#fff');
  assert.equal(config.fillColor, '#00ff0080');
  assert.equal(config.inset, 8);
  assert.deepEqual(config.markers, [{ ratio: 0.5, color: '#123456', label: 'mid' }]);
  assert.ok(Object.isFrozen(config));
  assert.ok(Object.isFrozen(config.markers));
});

test('normalizeConfig: rejects invalid input', () => {
  const bad = [
    null,
    [],
    { position: 'left' },
    { thickness: 0 },
    { thickness: 65 },
    { thickness: Infinity },
    { inset: -1 },
    { inset: 401 },
    { trackColor: 'red' },
    { fillColor: '#12' },
    { markers: 'none' },
    { markers: [{ ratio: -0.1 }] },
    { markers: [{ ratio: 1.1 }] },
    { markers: [{ ratio: NaN }] },
    { markers: [{ ratio: 0.5, color: 'blue' }] },
    { markers: [{ ratio: 0.5, label: 7 }] },
    { markers: [{ ratio: 0.5, label: 'x'.repeat(121) }] },
  ];
  for (const input of bad) {
    assert.throws(() => normalizeConfig(input), Error, JSON.stringify(input));
  }
  const many = Array.from({ length: 201 }, () => ({ ratio: 0.5 }));
  assert.throws(() => normalizeConfig({ markers: many }), RangeError);
});
test('markerFromTime: converts time and clamps to [0, 1]', () => {
  assert.deepEqual(markerFromTime(30, 60, { color: '#abc', label: 'half' }), {
    ratio: 0.5,
    color: '#abc',
    label: 'half',
  });
  assert.equal(markerFromTime(-3, 60).ratio, 0);
  assert.equal(markerFromTime(90, 60).ratio, 1);
  assert.throws(() => markerFromTime(10, 0), RangeError);
  assert.throws(() => markerFromTime(10, 20, { color: 'bad' }), TypeError);
  assert.throws(() => markerFromTime(10, 20, { label: 5 }), TypeError);
});

test('layout: bottom bar geometry, fill ratio, colors', () => {
  const layout = computeOverlayLayout(
    { position: 'bottom', thickness: 10, inset: 20, trackColor: '#111', fillColor: '#0f0' },
    VIEWPORT,
    0.25,
  );
  assert.equal(layout.ratio, 0.25);
  assert.equal(layout.position, 'bottom');
  assert.deepEqual(layout.bar, { x: 20, y: 570, width: 960, height: 10 });
  assert.deepEqual(layout.fill, { x: 20, y: 570, width: 240, height: 10 });
  assert.deepEqual(layout.colors, { track: '#111', fill: '#0f0' });
});

test('layout: top bar geometry and progress clamp', () => {
  const layout = computeOverlayLayout({ position: 'top', thickness: 8, inset: 5 }, VIEWPORT, 1.5);
  assert.equal(layout.ratio, 1);
  assert.deepEqual(layout.bar, { x: 5, y: 5, width: 990, height: 8 });
  assert.equal(layout.fill.width, 990);
  assert.equal(computeOverlayLayout({}, VIEWPORT, -2).ratio, 0);
});

test('layout: clamps inset and thickness inside small viewport', () => {
  const small = { width: 100, height: 30 };
  const bottom = computeOverlayLayout({ position: 'bottom', thickness: 64, inset: 400 }, small, 0.5);
  assert.deepEqual(bottom.bar, { x: 50, y: 15, width: 0, height: 0 });
  assert.equal(bottom.fill.width, 0);
  const top = computeOverlayLayout({ position: 'top', thickness: 10, inset: 20 }, { width: 100, height: 50 }, 0.5);
  assert.deepEqual(top.bar, { x: 20, y: 20, width: 60, height: 10 });
  const zero = computeOverlayLayout({ thickness: 10 }, { width: 0, height: 0 }, 0.5);
  assert.deepEqual(zero.bar, { x: 0, y: 0, width: 0, height: 0 });
});

test('layout: marker positions clamp to bar bounds', () => {
  const config = {
    inset: 10,
    markers: [
      { ratio: 0, label: 'start' },
      { ratio: 0.5, color: '#fff' },
      { ratio: 1, label: 'end' },
    ],
  };
  const layout = computeOverlayLayout(config, VIEWPORT, 0.3);
  assert.deepEqual(layout.markers.map(({ ratio, x, y, height }) => ({ ratio, x, y, height })), [
    { ratio: 0, x: 10, y: 584, height: 6 },
    { ratio: 0.5, x: 500, y: 584, height: 6 },
    { ratio: 1, x: 990, y: 584, height: 6 },
  ]);
  assert.equal(layout.markers[0].label, 'start');
  assert.equal(layout.markers[1].color, '#fff');
});

test('layout: rejects invalid viewport and progress', () => {
  assert.throws(() => computeOverlayLayout({}, null, 0.5), TypeError);
  assert.throws(() => computeOverlayLayout({}, { width: -1, height: 10 }, 0.5), RangeError);
  assert.throws(() => computeOverlayLayout({}, { width: 10, height: NaN }, 0.5), TypeError);
  assert.throws(() => computeOverlayLayout({}, VIEWPORT, NaN), TypeError);
  assert.throws(() => computeOverlayLayout({ position: 'side' }, VIEWPORT, 0.5), TypeError);
});

test('serialization: roundtrip preserves normalized config', () => {
  const input = {
    position: 'top',
    thickness: 4,
    trackColor: '#00000080',
    fillColor: '#ff3b30',
    inset: 2,
    markers: [markerFromTime(15, 60, { label: 'a' }), { ratio: 1, color: '#fff' }],
  };
  const normalized = normalizeConfig(input);
  const json = serializeOverlayConfig(input);
  assert.equal(typeof json, 'string');
  assert.deepEqual(deserializeOverlayConfig(json), normalized);
  assert.equal(serializeOverlayConfig(deserializeOverlayConfig(json)), json);
});

test('serialization: rejects invalid payloads', () => {
  assert.throws(() => serializeOverlayConfig({ thickness: 0 }), RangeError);
  assert.throws(() => deserializeOverlayConfig('{bad'), SyntaxError);
  assert.throws(() => deserializeOverlayConfig('{"position":"left"}'), TypeError);
  assert.throws(() => deserializeOverlayConfig(123), TypeError);
});
