import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRecipe, createGradientFill, deserializeGradientFill, formatColor,
  GradientFillError, listPresets, normalizeAngle, normalizeStops, parseColor,
  sampleAt, serializeGradientFill,
} from '../src/modules/text-gradient-fill-ui.mjs';

const hex = (s) => parseColor(s);
const stop = (offset, color) => ({ offset, color });

test('normalizeAngle wraps into 0..360', () => {
  assert.equal(normalizeAngle(0), 0);
  assert.equal(normalizeAngle(360), 0);
  assert.equal(normalizeAngle(-90), 270);
  assert.equal(normalizeAngle(450), 90);
  assert.equal(normalizeAngle(45.5), 45.5);
  assert.throws(() => normalizeAngle('abc'), (e) => e instanceof GradientFillError && e.code === 'INVALID_ANGLE');
  assert.throws(() => normalizeAngle(NaN), { code: 'INVALID_ANGLE' });
});

test('parseColor / formatColor support hex forms and rgba', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor('#ff000080'), { r: 255, g: 0, b: 0, a: 0.502 });
  assert.deepEqual(parseColor('transparent'), { r: 0, g: 0, b: 0, a: 0 });
  assert.deepEqual(parseColor({ r: 10, g: 20, b: 30, a: 0.5 }), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.equal(formatColor(hex('#ff0000')), '#ff0000');
  assert.equal(formatColor(hex('#ff000080')), '#ff000080');
  assert.throws(() => parseColor('#12'), { code: 'INVALID_COLOR' });
  assert.throws(() => parseColor({ r: 300, g: 0, b: 0 }), { code: 'INVALID_COLOR' });
});

test('normalizeStops validates count and offsets', () => {
  assert.throws(() => normalizeStops([]), { code: 'INVALID_STOP_COUNT' });
  assert.throws(() => normalizeStops([stop(0, '#000')]), { code: 'INVALID_STOP_COUNT' });
  assert.throws(() => normalizeStops(Array.from({ length: 6 }, (_, i) => stop(i / 5, '#000'))), { code: 'INVALID_STOP_COUNT' });
  assert.throws(() => normalizeStops('nope'), { code: 'INVALID_STOPS' });
  assert.throws(() => normalizeStops([stop(-0.1, '#000'), stop(1, '#fff')]), { code: 'INVALID_OFFSET' });
  assert.throws(() => normalizeStops([stop(0, '#000'), stop(1.1, '#fff')]), { code: 'INVALID_OFFSET' });
  assert.throws(() => normalizeStops([stop(NaN, '#000'), stop(1, '#fff')]), { code: 'INVALID_OFFSET' });
  assert.throws(() => normalizeStops([stop(0, 'red'), stop(1, '#fff')]), { code: 'INVALID_COLOR' });
  assert.throws(() => normalizeStops([null, stop(1, '#fff')]), { code: 'INVALID_STOP' });
});

test('normalizeStops sorts and collapses duplicate offsets (last wins)', () => {
  const out = normalizeStops([stop(1, '#0000ff'), stop(0, '#ff0000'), stop(0, '#00ff00'), stop(0.5, '#ffffff')]);
  assert.deepEqual(out.map((s) => s.offset), [0, 0.5, 1]);
  assert.deepEqual(out[0].color, hex('#00ff00'));
  assert.deepEqual(out[2].color, hex('#0000ff'));
  // position alias is accepted
  const alias = normalizeStops([{ position: 0, color: '#000' }, { position: 1, color: '#fff' }]);
  assert.deepEqual(alias.map((s) => s.offset), [0, 1]);
});

test('sampleAt interpolates RGBA linearly and clamps', () => {
  const stops = [stop(0, '#000000'), stop(1, '#ffffff')];
  assert.deepEqual(sampleAt(stops, 0.5), { r: 128, g: 128, b: 128, a: 1 });
  assert.deepEqual(sampleAt(stops, -1), { r: 0, g: 0, b: 0, a: 1 });
  assert.deepEqual(sampleAt(stops, 2), { r: 255, g: 255, b: 255, a: 1 });
  assert.throws(() => sampleAt(stops, 'x'), { code: 'INVALID_POSITION' });
});

test('sampleAt handles alpha and inner segments', () => {
  const stops = [stop(0, '#ff0000'), stop(0.25, '#0000ff80'), stop(0.75, '#00ff00')];
  const mid = sampleAt(stops, 0.25);
  assert.deepEqual(mid, { r: 0, g: 0, b: 255, a: 0.502 });
  const seg = sampleAt(stops, 0.5);
  assert.equal(seg.r, 0);
  assert.equal(seg.g, 128);
  assert.equal(seg.b, 128);
  assert.ok(Math.abs(seg.a - 0.751) < 0.002);
});

test('sampleAt clamps outside first/last stop positions', () => {
  const stops = [stop(0.2, '#ff0000'), stop(0.8, '#0000ff')];
  assert.deepEqual(sampleAt(stops, 0), hex('#ff0000'));
  assert.deepEqual(sampleAt(stops, 0.1), hex('#ff0000'));
  assert.deepEqual(sampleAt(stops, 0.9), hex('#0000ff'));
  assert.deepEqual(sampleAt(stops, 1), hex('#0000ff'));
});

test('presets and createGradientFill', () => {
  const names = listPresets();
  assert.ok(names.includes('sunset') && names.includes('ocean'));
  const sunset = createGradientFill({ preset: 'sunset' });
  assert.equal(sunset.angle, 135);
  assert.equal(sunset.stops.length, 3);
  const overridden = createGradientFill({ preset: 'ocean', angle: -30 });
  assert.equal(overridden.angle, 330);
  assert.equal(overridden.stops.length, 2);
  assert.throws(() => createGradientFill({ preset: 'missing' }), { code: 'UNKNOWN_PRESET' });
  const css = sunset.toCSS();
  assert.match(css, /^linear-gradient\(135deg, #ff6a3d 0%, #ff3d8b 50%, #7b2ff7 100%\)$/);
});

test('applyRecipe supports preset, angle, stops and rejects unknown keys', () => {
  const fill = applyRecipe({ preset: 'gold', angle: 200, stops: [stop(0, '#000'), stop(1, '#fff')] });
  assert.equal(fill.angle, 200);
  assert.equal(fill.stops.length, 2);
  assert.throws(() => applyRecipe({ preset: 'gold', color: '#fff' }), { code: 'UNKNOWN_RECIPE_KEY' });
  assert.throws(() => applyRecipe([]), { code: 'INVALID_RECIPE' });
  assert.throws(() => applyRecipe(null), { code: 'INVALID_RECIPE' });
});

test('serialize/deserialize round-trip', () => {
  const source = createGradientFill({ angle: 405, stops: [stop(1, '#0000ff'), stop(0, '#ff0000cc'), stop(0.5, '#ffffff')] });
  const json = serializeGradientFill(source);
  const restored = deserializeGradientFill(json);
  assert.equal(restored.angle, 45);
  assert.deepEqual(restored.stops, source.stops);
  assert.equal(serializeGradientFill(restored), json);
  assert.deepEqual(restored.sample(0.25), source.sample(0.25));
});

test('deserialize rejects malformed payloads', () => {
  assert.throws(() => deserializeGradientFill('{'), { code: 'INVALID_JSON' });
  assert.throws(() => deserializeGradientFill('[]'), { code: 'INVALID_SERIALIZED' });
  assert.throws(() => deserializeGradientFill(JSON.stringify({ version: 2, angle: 0, stops: [] })), { code: 'UNSUPPORTED_VERSION' });
  assert.throws(
    () => deserializeGradientFill(JSON.stringify({ version: 1, angle: 0, stops: [stop(0, '#000')] })),
    { code: 'INVALID_STOP_COUNT' },
  );
  assert.throws(() => deserializeGradientFill(123), { code: 'INVALID_SERIALIZED' });
});
