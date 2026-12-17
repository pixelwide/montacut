import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CROP, EASINGS, EASING_NAMES, PRESETS, PRESET_NAMES, SCALE_MAX, SCALE_MIN,
  SERIAL_VERSION, applyEasing, applyPreset, createPanZoom, cropRect, deserializePanZoom,
  normalizeCrop, resolveEasing, samplePanZoom, sampleRect, serializePanZoom, validatePanZoom,
} from './kenburns-panzoom-ui.mjs';

const approx = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} ≈ ${expected}`);

test('normalizeCrop clamps out-of-range values and fills defaults', () => {
  assert.deepEqual(normalizeCrop({ cx: -2, cy: 5, scale: 99 }), { cx: 0, cy: 1, scale: SCALE_MAX });
  assert.deepEqual(normalizeCrop({ cx: 0.2, cy: 0.8, scale: 0.1 }), { cx: 0.2, cy: 0.8, scale: SCALE_MIN });
  assert.deepEqual(normalizeCrop(), DEFAULT_CROP);
  assert.deepEqual(normalizeCrop({ cx: 0.3 }), { cx: 0.3, cy: 0.5, scale: 1 });
});

test('normalizeCrop rejects non-finite and non-numeric input', () => {
  assert.throws(() => normalizeCrop({ cx: NaN }), TypeError);
  assert.throws(() => normalizeCrop({ scale: Infinity }), TypeError);
  assert.throws(() => normalizeCrop({ cx: '0.5' }), TypeError);
  assert.throws(() => normalizeCrop(null), TypeError);
});

test('presets expose four recipes in range with expected direction', () => {
  assert.deepEqual([...PRESET_NAMES].sort(), ['pan-left-to-right', 'pan-right-to-left', 'zoom-in', 'zoom-out']);
  for (const name of PRESET_NAMES) {
    for (const crop of [PRESETS[name].start, PRESETS[name].end]) {
      assert.ok(crop.cx >= 0 && crop.cx <= 1 && crop.cy >= 0 && crop.cy <= 1);
      assert.ok(crop.scale >= SCALE_MIN && crop.scale <= SCALE_MAX);
    }
  }
  assert.ok(PRESETS['zoom-in'].end.scale > PRESETS['zoom-in'].start.scale);
  assert.ok(PRESETS['zoom-out'].end.scale < PRESETS['zoom-out'].start.scale);
  assert.ok(PRESETS['pan-left-to-right'].start.cx < PRESETS['pan-left-to-right'].end.cx);
  assert.ok(PRESETS['pan-right-to-left'].start.cx > PRESETS['pan-right-to-left'].end.cx);
});

test('applyPreset returns normalized spec and supports partial overrides', () => {
  const spec = applyPreset('zoom-in', { easing: 'ease-in-out', end: { scale: 3 } });
  assert.equal(spec.preset, 'zoom-in');
  assert.equal(spec.easing, 'ease-in-out');
  assert.deepEqual(spec.start, { cx: 0.5, cy: 0.5, scale: 1 });
  assert.deepEqual(spec.end, { cx: 0.5, cy: 0.5, scale: 3 });
});

test('invalid preset and easing names throw RangeError', () => {
  assert.throws(() => applyPreset('zoom-in-out'), RangeError);
  assert.throws(() => applyPreset('zoom-in', { easing: 'bounce' }), RangeError);
  assert.throws(() => resolveEasing('bounce'), RangeError);
  assert.throws(() => createPanZoom({ preset: 'nope' }), RangeError);
  assert.throws(() => createPanZoom({ preset: 'zoom-in', easing: 'nope' }), RangeError);
  assert.equal(resolveEasing('linear'), EASINGS.linear);
  assert.deepEqual(EASING_NAMES, ['linear', 'ease-in-out']);
});

test('createPanZoom validates spec shape and freezes result', () => {
  assert.throws(() => createPanZoom({}), TypeError);
  assert.throws(() => createPanZoom({ start: { cx: 0.5, cy: 0.5, scale: 1 } }), TypeError);
  assert.throws(() => createPanZoom(null), TypeError);
  const custom = createPanZoom({
    start: { cx: -1, cy: 0.5, scale: 1 },
    end: { cx: 0.5, cy: 0.5, scale: 8 },
  });
  assert.equal(custom.preset, null);
  assert.deepEqual(custom.start, { cx: 0, cy: 0.5, scale: 1 });
  assert.deepEqual(custom.end, { cx: 0.5, cy: 0.5, scale: 4 });
  assert.ok(Object.isFrozen(custom));
});

test('easings: endpoints, midpoint, clamping, bad progress', () => {
  approx(applyEasing('linear', 0.25), 0.25);
  for (const name of EASING_NAMES) {
    approx(applyEasing(name, 0), 0);
    approx(applyEasing(name, 1), 1);
    approx(applyEasing(name, 0.5), 0.5);
    approx(applyEasing(name, -3), 0);
    approx(applyEasing(name, 7), 1);
  }
  approx(applyEasing('ease-in-out', 0.25), 0.0625);
  approx(applyEasing('ease-in-out', 0.75), 0.9375);
  assert.throws(() => applyEasing('linear', NaN), TypeError);
  assert.throws(() => applyEasing('linear', '0.5'), TypeError);
});

test('samplePanZoom matches start/end exactly at and beyond boundaries', () => {
  const pz = createPanZoom({ preset: 'pan-left-to-right', easing: 'ease-in-out' });
  assert.deepEqual(samplePanZoom(pz, 0), { ...pz.start });
  assert.deepEqual(samplePanZoom(pz, 1), { ...pz.end });
  assert.deepEqual(samplePanZoom(pz, -5), { ...pz.start });
  assert.deepEqual(samplePanZoom(pz, 5), { ...pz.end });
  assert.deepEqual(samplePanZoom(pz), { ...pz.start });
  assert.throws(() => samplePanZoom(pz, NaN), TypeError);
  assert.throws(() => samplePanZoom({}, 0.5), TypeError);
});

test('linear interpolation hits expected midpoints', () => {
  const pz = createPanZoom({ preset: 'zoom-in', easing: 'linear' });
  assert.deepEqual(samplePanZoom(pz, 0.5), { cx: 0.5, cy: 0.5, scale: 1.5 });
  assert.deepEqual(samplePanZoom(pz, 0.25), { cx: 0.5, cy: 0.5, scale: 1.25 });
});

test('ease-in-out matches linear at midpoint but differs at quarter', () => {
  const linear = createPanZoom({ preset: 'zoom-in', easing: 'linear' });
  const eased = createPanZoom({ preset: 'zoom-in', easing: 'ease-in-out' });
  assert.deepEqual(samplePanZoom(eased, 0.5), samplePanZoom(linear, 0.5));
  assert.deepEqual(samplePanZoom(eased, 0.25), { cx: 0.5, cy: 0.5, scale: 1.0625 });
  assert.notDeepEqual(samplePanZoom(eased, 0.25), samplePanZoom(linear, 0.25));
});

test('samples stay in range and move monotonically for every preset/easing', () => {
  for (const preset of PRESET_NAMES) {
    for (const easing of EASING_NAMES) {
      const pz = createPanZoom({ preset, easing });
      const signCx = Math.sign(pz.end.cx - pz.start.cx);
      const signScale = Math.sign(pz.end.scale - pz.start.scale);
      let prev = null;
      for (let i = 0; i <= 20; i += 1) {
        const crop = samplePanZoom(pz, i / 20);
        assert.ok(crop.cx >= 0 && crop.cx <= 1 && crop.cy >= 0 && crop.cy <= 1);
        assert.ok(crop.scale >= SCALE_MIN && crop.scale <= SCALE_MAX);
        if (prev) {
          assert.ok(crop.cx === prev.cx || Math.sign(crop.cx - prev.cx) === signCx);
          assert.ok(crop.scale === prev.scale || Math.sign(crop.scale - prev.scale) === signScale);
        }
        prev = crop;
      }
    }
  }
});

test('cropRect keeps rect inside frame with size 1/scale', () => {
  for (const preset of PRESET_NAMES) {
    const pz = createPanZoom({ preset });
    for (const p of [0, 0.5, 1]) {
      const rect = sampleRect(pz, p);
      approx(rect.w, 1 / samplePanZoom(pz, p).scale);
      approx(rect.h, rect.w);
      assert.ok(rect.x >= 0 && rect.x + rect.w <= 1 + 1e-12);
      assert.ok(rect.y >= 0 && rect.y + rect.h <= 1 + 1e-12);
    }
  }
  assert.deepEqual(cropRect({ cx: 0, cy: 0, scale: 2 }), { x: 0, y: 0, w: 0.5, h: 0.5 });
  assert.deepEqual(cropRect({ cx: 0.5, cy: 0.5, scale: 1 }), { x: 0, y: 0, w: 1, h: 1 });
});

test('serialize/deserialize round-trips presets and custom keyframes', () => {
  const presetPz = createPanZoom({ preset: 'pan-right-to-left', easing: 'ease-in-out' });
  assert.equal(JSON.parse(serializePanZoom(presetPz)).version, SERIAL_VERSION);
  assert.deepEqual(deserializePanZoom(serializePanZoom(presetPz)), presetPz);
  const custom = createPanZoom({
    start: { cx: 0.1, cy: 0.2, scale: 1.2 },
    end: { cx: 0.9, cy: 0.8, scale: 3.5 },
    easing: 'linear',
  });
  assert.deepEqual(deserializePanZoom(serializePanZoom(custom)), custom);
});

test('deserialize rejects bad payloads and clamps out-of-range values', () => {
  assert.throws(() => deserializePanZoom('{not json'), SyntaxError);
  assert.throws(() => deserializePanZoom('[]'), TypeError);
  assert.throws(() => deserializePanZoom(123), TypeError);
  assert.throws(() => deserializePanZoom(JSON.stringify({ version: 99 })), RangeError);
  const clamped = deserializePanZoom(JSON.stringify({
    version: SERIAL_VERSION, easing: 'linear',
    start: { cx: -1, cy: 2, scale: 0 }, end: { cx: 5, cy: -5, scale: 10 },
  }));
  assert.deepEqual(clamped.start, { cx: 0, cy: 1, scale: 1 });
  assert.deepEqual(clamped.end, { cx: 1, cy: 0, scale: 4 });
  const noEasing = deserializePanZoom(JSON.stringify({
    version: SERIAL_VERSION,
    start: { cx: 0.5, cy: 0.5, scale: 1 }, end: { cx: 0.5, cy: 0.5, scale: 2 },
  }));
  assert.equal(noEasing.easing, 'linear');
});

test('validatePanZoom reports ok and errors without throwing', () => {
  const good = validatePanZoom({ preset: 'zoom-out', easing: 'ease-in-out' });
  assert.equal(good.ok, true);
  assert.equal(good.value.preset, 'zoom-out');
  const bad = validatePanZoom({ preset: 'spin' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Unknown preset/);
});
