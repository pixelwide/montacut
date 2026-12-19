import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KINDS, PRESETS, DEFAULT_SETTINGS, MIN_RADIUS, MAX_RADIUS,
  resolvePreset, normalizeRadius, normalizeAngle, normalizeKind,
  normalizeSettings, applyPreset, validateSettings,
  createKernel, normalizeKernel, clampPixel, blurRow,
  serializeSettings, deserializeSettings,
} from '../src/modules/blur-strength-ui.mjs';

const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('normalizeRadius clamps to 0..100 and handles bad input', () => {
  assert.equal(normalizeRadius(-5), MIN_RADIUS);
  assert.equal(normalizeRadius(150), MAX_RADIUS);
  assert.equal(normalizeRadius(42.5), 42.5);
  assert.equal(normalizeRadius('12'), 12);
  assert.equal(normalizeRadius(NaN, 8), 8);
  assert.equal(normalizeRadius(Infinity, 200), MAX_RADIUS);
});

test('normalizeAngle wraps into 0..360', () => {
  assert.equal(normalizeAngle(0), 0);
  assert.equal(normalizeAngle(360), 0);
  assert.equal(normalizeAngle(450), 90);
  assert.equal(normalizeAngle(-90), 270);
  assert.equal(normalizeAngle('180'), 180);
  assert.equal(normalizeAngle(NaN), 0);
});

test('normalizeKind accepts known kinds and falls back on unknown names', () => {
  for (const k of KINDS) assert.equal(normalizeKind(` ${k.toUpperCase()} `), k);
  assert.equal(normalizeKind('radial'), 'gaussian');
  assert.equal(normalizeKind('radial', 'box'), 'box');
  assert.equal(normalizeKind(null, 'weird'), 'gaussian');
});

test('presets apply by key and Korean alias with overrides', () => {
  assert.equal(PRESETS.weak.label, '약');
  assert.equal(resolvePreset('배경 흐림').radius, PRESETS.background.radius);
  assert.equal(resolvePreset('nope'), null);

  const std = applyPreset('표준');
  assert.deepEqual(std, { radius: 12, kind: 'gaussian', angle: 0 });

  const strong = applyPreset('strong', { angle: 45, kind: 'directional' });
  assert.deepEqual(strong, { radius: 32, kind: 'directional', angle: 45 });

  const bg = applyPreset('background blur', { radius: 500 });
  assert.equal(bg.radius, MAX_RADIUS);

  const fallback = applyPreset('unknown-preset', { radius: 7 });
  assert.deepEqual(fallback, { radius: 7, kind: DEFAULT_SETTINGS.kind, angle: 0 });
});

test('normalizeSettings clamps and defaults malformed input', () => {
  assert.deepEqual(normalizeSettings(), { ...DEFAULT_SETTINGS });
  assert.deepEqual(normalizeSettings(null), { ...DEFAULT_SETTINGS });
  assert.deepEqual(normalizeSettings([1, 2]), { ...DEFAULT_SETTINGS });
  assert.deepEqual(
    normalizeSettings({ preset: 'weak', radius: -3, kind: 'box', angle: -10 }),
    { radius: 0, kind: 'box', angle: 350 },
  );
  assert.deepEqual(
    normalizeSettings({ preset: 'missing', kind: 'missing', radius: 999, angle: 720 }),
    { radius: 100, kind: 'gaussian', angle: 0 },
  );
});

test('validateSettings reports invalid preset, kind, radius and angle', () => {
  assert.deepEqual(validateSettings({ preset: 'weak', radius: 10, kind: 'box', angle: 360 }), { ok: true, errors: [] });
  assert.deepEqual(validateSettings({ radius: 0, kind: 'gaussian', angle: 0 }), { ok: true, errors: [] });

  const bad = validateSettings({ preset: 'mega', kind: 'radial', radius: 101, angle: -1 });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 4);
  assert.match(bad.errors.join('|'), /preset/);
  assert.match(bad.errors.join('|'), /kind/);
  assert.match(bad.errors.join('|'), /radius/);
  assert.match(bad.errors.join('|'), /angle/);

  assert.equal(validateSettings(null).ok, false);
  assert.equal(validateSettings({ radius: NaN }).ok, false);
});

test('createKernel returns normalized symmetric weights for every kind', () => {
  for (const kind of KINDS) {
    for (const radius of [0.2, 1, 5, 12, 100]) {
      const kernel = createKernel({ kind, radius, angle: 30 });
      close(sum(kernel), 1, 1e-12);
      assert.equal(kernel.length % 2, 1);
      for (let i = 0; i < kernel.length; i++) {
        close(kernel[i], kernel[kernel.length - 1 - i], 1e-12);
        assert.ok(kernel[i] >= 0);
      }
    }
  }
  assert.deepEqual(createKernel('gaussian', 0), [1]);
  assert.deepEqual(createKernel('box', 0), [1]);
});

test('box kernel is uniform and directional differs from box', () => {
  const box = createKernel({ kind: 'box', radius: 2 });
  assert.deepEqual(box, [0.2, 0.2, 0.2, 0.2, 0.2]);
  const dir = createKernel({ kind: 'directional', radius: 2, angle: 90 });
  assert.equal(dir.length, 5);
  assert.ok(dir[2] > dir[0]);
  close(sum(dir), 1, 1e-12);
  assert.notDeepEqual(dir, box);
});

test('normalizeKernel repairs zero/negative/empty weights', () => {
  assert.deepEqual(normalizeKernel([2, 2]), [0.5, 0.5]);
  assert.deepEqual(normalizeKernel([0, 0, 0]), [1 / 3, 1 / 3, 1 / 3]);
  assert.deepEqual(normalizeKernel([]), [1]);
  const fixed = normalizeKernel([-1, 3, NaN]);
  close(sum(fixed), 1, 1e-12);
});

test('blurRow keeps original for radius 0 and clamps input/output', () => {
  const row = [10, 20, 30, 40];
  assert.deepEqual(blurRow(row, { radius: 0, kind: 'gaussian', angle: 0 }), row);
  assert.notEqual(blurRow(row, { radius: 0, kind: 'gaussian', angle: 0 }), row);
  assert.deepEqual(blurRow([-5, 300, 12.5], { radius: 0 }), [0, 255, 12.5]);
  assert.equal(clampPixel(NaN), 0);
  assert.equal(clampPixel(999), 255);
  assert.equal(clampPixel(-1, 0, 10), 0);
  assert.equal(clampPixel(11, 0, 10), 10);
});

test('blurRow preserves constant rows and replicates edges', () => {
  const flat = [128, 128, 128, 128, 128];
  for (const kind of KINDS) {
    const out = blurRow(flat, { kind, radius: 3, angle: 15 });
    for (const v of out) close(v, 128, 1e-9);
  }
  const out = blurRow([0, 0, 255, 0, 0], { kind: 'box', radius: 1 });
  assert.equal(out.length, 5);
  close(out[0], (0 + 0 + 0) / 3, 1e-9);
  close(out[2], (0 + 255 + 0) / 3, 1e-9);
  close(out[4], (0 + 0 + 0) / 3, 1e-9);
});

test('blurRow clamps blurred output and handles empty/1px rows', () => {
  assert.deepEqual(blurRow([], { radius: 5 }), []);
  assert.deepEqual(blurRow([42], { radius: 5, kind: 'box' }), [42]);
  const hot = blurRow([255, 255], { radius: 4, kind: 'gaussian' }, 0, 0, { min: 0, max: 255 });
  for (const v of hot) assert.ok(v >= 0 && v <= 255);
  const strCall = blurRow([10, 10, 10], 'box', 2);
  for (const v of strCall) close(v, 10, 1e-9);
});

test('serialization round-trips normalized settings', () => {
  const settings = normalizeSettings({ radius: 37.5, kind: 'directional', angle: 359 });
  const json = serializeSettings(settings);
  assert.equal(typeof json, 'string');
  assert.deepEqual(deserializeSettings(json), settings);
  const raw = JSON.parse(json);
  assert.equal(raw.version, 1);
  assert.deepEqual(Object.keys(raw).sort(), ['angle', 'kind', 'radius', 'version']);
  const wrapped = deserializeSettings(JSON.stringify({ radius: 999, kind: 'bad', angle: -45 }));
  assert.deepEqual(wrapped, { radius: 100, kind: 'gaussian', angle: 315 });
});

test('deserializeSettings falls back on malformed payloads', () => {
  assert.deepEqual(deserializeSettings('not json'), { ...DEFAULT_SETTINGS });
  assert.deepEqual(deserializeSettings('null'), { ...DEFAULT_SETTINGS });
  assert.deepEqual(deserializeSettings('[]'), { ...DEFAULT_SETTINGS });
  assert.deepEqual(deserializeSettings(undefined), { ...DEFAULT_SETTINGS });
});
