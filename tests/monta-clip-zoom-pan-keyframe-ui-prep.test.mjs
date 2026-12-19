import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CROP, EASINGS, EASING_NAMES, PRESETS, PRESET_NAMES, SCALE_MAX, SCALE_MIN,
  SERIAL_VERSION, applyCommand, applyEasing, applyPreset, clampCenter, createClipZoomPan,
  cropRect, deserializeClipZoomPan, normalizeCrop, sampleKeyframe, sampleRect,
  serializeClipZoomPan, validateClipZoomPan,
} from '../src/modules/monta-clip-zoom-pan-keyframe-ui-prep.mjs';

const approx = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} ≈ ${expected}`);

test('normalizeCrop clamps centers into the frame and fills defaults', () => {
  assert.deepEqual(normalizeCrop(), DEFAULT_CROP);
  assert.deepEqual(normalizeCrop({ cx: -2, cy: 5, scale: 2 }), { cx: 0.25, cy: 0.75, scale: 2 });
  assert.deepEqual(normalizeCrop({ cx: 0.5, cy: 0.5, scale: 1 }), DEFAULT_CROP);
  assert.deepEqual(clampCenter(0.5, 0.5, 4), { cx: 0.5, cy: 0.5 });
});
test('invalid inputs are rejected (scale < 1, > max, NaN, non-number)', () => {
  assert.throws(() => normalizeCrop({ scale: 0.5 }), RangeError);
  assert.throws(() => normalizeCrop({ scale: SCALE_MAX + 0.1 }), RangeError);
  assert.throws(() => normalizeCrop({ scale: NaN }), TypeError);
  assert.throws(() => normalizeCrop({ cx: NaN }), TypeError);
  assert.throws(() => normalizeCrop({ cx: '0.5' }), TypeError);
  assert.throws(() => normalizeCrop({ cy: Infinity }), TypeError);
  assert.throws(() => normalizeCrop(null), TypeError);
  assert.throws(() => createClipZoomPan({ start: { scale: 1 } }), TypeError);
});
test('easing catalog: linear and ease-in-out with clamped progress', () => {
  assert.deepEqual(EASING_NAMES, ['linear', 'ease-in-out']);
  approx(applyEasing('linear', 0.25), 0.25);
  approx(applyEasing('ease-in-out', 0.25), 0.0625);
  approx(applyEasing('ease-in-out', 0.75), 0.9375);
  approx(applyEasing('ease-in-out', -1), 0);
  approx(applyEasing('ease-in-out', 2), 1);
  assert.throws(() => applyEasing('bounce', 0.5), RangeError);
  assert.throws(() => applyEasing('linear', NaN), TypeError);
});
test('sampleKeyframe interpolates scale/center with linear and ease-in-out', () => {
  const spec = createClipZoomPan({
    easing: 'linear',
    start: { cx: 0.5, cy: 0.5, scale: 1 },
    end: { cx: 0.5, cy: 0.5, scale: 3 },
  });
  const mid = sampleKeyframe(spec, 0.5);
  approx(mid.scale, 2);
  approx(mid.cx, 0.5);
  approx(mid.cy, 0.5);
  assert.deepEqual(sampleKeyframe(spec, 0), spec.start);
  assert.deepEqual(sampleKeyframe(spec, 1), spec.end);

  const eased = createClipZoomPan({ ...spec, easing: 'ease-in-out' });
  const quarter = sampleKeyframe(eased, 0.25);
  approx(quarter.scale, 1 + 2 * 0.0625);
  assert.ok(Math.abs(quarter.scale - sampleKeyframe(spec, 0.25).scale) > 0.01);
});

test('center stays inside the frame at every sampled scale', () => {
  const spec = createClipZoomPan({
    start: { cx: 0, cy: 0, scale: 1 },
    end: { cx: 1, cy: 1, scale: 2 },
  });
  assert.deepEqual(spec.start, { cx: 0.5, cy: 0.5, scale: 1 });
  assert.deepEqual(spec.end, { cx: 0.75, cy: 0.75, scale: 2 });
  for (let i = 0; i <= 20; i += 1) {
    const rect = sampleRect(spec, i / 20);
    assert.ok(rect.x >= 0 && rect.x + rect.w <= 1 + 1e-9, `x out of frame at ${i}`);
    assert.ok(rect.y >= 0 && rect.y + rect.h <= 1 + 1e-9, `y out of frame at ${i}`);
    approx(rect.w, 1 / sampleKeyframe(spec, i / 20).scale);
  }
});

test('presets generate valid commands for zoom and pan', () => {
  assert.deepEqual(PRESET_NAMES, [
    'zoom-in', 'zoom-out', 'pan-left-to-right', 'pan-right-to-left',
  ]);
  for (const name of PRESET_NAMES) {
    const spec = createClipZoomPan({ preset: name, easing: 'ease-in-out' });
    assert.equal(spec.preset, name);
    assert.equal(spec.easing, 'ease-in-out');
    assert.ok(spec.start.scale >= SCALE_MIN && spec.end.scale <= SCALE_MAX);
  }
  const zoomIn = createClipZoomPan({ preset: 'zoom-in' });
  approx(sampleKeyframe(zoomIn, 0.5).scale, 1.5);
  const pan = applyPreset('pan-left-to-right', { easing: 'linear' });
  assert.ok(pan.end.cx > pan.start.cx);
  assert.throws(() => applyPreset('spin'), RangeError);
  assert.throws(() => createClipZoomPan({ preset: 'zoom-in', easing: 'bounce' }), RangeError);
});

test('applyCommand mirrors the UI API for AI/recipe commands', () => {
  const fromPreset = applyCommand({ command: 'clip-zoom-pan', preset: 'zoom-out' });
  assert.deepEqual(fromPreset, createClipZoomPan({ preset: 'zoom-out' }));
  const explicit = applyCommand({
    command: 'clip-zoom-pan',
    easing: 'ease-in-out',
    start: { cx: 0.4, cy: 0.5, scale: 1.2 },
    end: { cx: 0.6, cy: 0.5, scale: 1.8 },
  });
  assert.equal(explicit.easing, 'ease-in-out');
  assert.equal(explicit.start.scale, 1.2);
  assert.throws(() => applyCommand({ command: 'unknown', preset: 'zoom-in' }), RangeError);
});

test('validateClipZoomPan reports ok/value or ok:false/error', () => {
  const ok = validateClipZoomPan({ preset: 'zoom-in' });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.preset, 'zoom-in');
  const bad = validateClipZoomPan({ start: { scale: 0.5 }, end: { scale: 1 } });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /scale/);
});

test('serialization round-trips and rejects bad payloads', () => {
  const spec = createClipZoomPan({
    easing: 'ease-in-out',
    start: { cx: 0.3, cy: 0.4, scale: 1.1 },
    end: { cx: 0.7, cy: 0.6, scale: 2.2 },
  });
  const json = serializeClipZoomPan(spec);
  assert.equal(JSON.parse(json).version, SERIAL_VERSION);
  const restored = deserializeClipZoomPan(json);
  assert.deepEqual(restored, spec);
  assert.deepEqual(sampleKeyframe(restored, 0.5), sampleKeyframe(spec, 0.5));
  assert.throws(() => deserializeClipZoomPan('{'), SyntaxError);
  assert.throws(() => deserializeClipZoomPan('{"version":2}'), RangeError);
  assert.throws(() => deserializeClipZoomPan(123), TypeError);
  assert.throws(() => deserializeClipZoomPan('[]'), TypeError);
  assert.throws(() => serializeClipZoomPan({ start: { scale: NaN } }), TypeError);
});

test('cropRect is exact and EASINGS stay pure', () => {
  const rect = cropRect({ cx: 0.5, cy: 0.5, scale: 2 });
  assert.deepEqual(rect, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  const edge = cropRect({ cx: 0, cy: 1, scale: 4 });
  approx(edge.x, 0);
  approx(edge.y, 0.75);
  approx(EASINGS.linear(0.3), 0.3);
  assert.ok(Object.isFrozen(PRESETS['zoom-in']) && Object.isFrozen(DEFAULT_CROP));
});
