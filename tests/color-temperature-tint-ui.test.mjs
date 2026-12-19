import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION, MIN_KELVIN, MAX_KELVIN, DEFAULT_KELVIN, MIN_TINT, MAX_TINT,
  PRESETS, PRESET_NAMES, DEFAULT_STATE,
  normalizeKelvin, normalizeTint, createState, applyPreset, setTemperature, setTint,
  computeGains, applyGainsToPixel, applyGainsToPixels, applyWhiteBalance,
  serializeState, deserializeState,
} from '../src/modules/color-temperature-tint-ui.mjs';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('상수·프리셋·기본 상태', () => {
  assert.equal(SCHEMA_VERSION, 1);
  assert.deepEqual([MIN_KELVIN, MAX_KELVIN, DEFAULT_KELVIN], [2000, 12000, 6500]);
  assert.deepEqual([MIN_TINT, MAX_TINT], [-100, 100]);
  assert.deepEqual(PRESET_NAMES, ['tungsten', 'fluorescent', 'daylight', 'shade']);
  for (const name of PRESET_NAMES) {
    const p = PRESETS[name];
    assert.ok(p.kelvin >= MIN_KELVIN && p.kelvin <= MAX_KELVIN);
    assert.ok(p.tint >= MIN_TINT && p.tint <= MAX_TINT);
  }
  assert.deepEqual(DEFAULT_STATE, { kelvin: 6500, tint: 0, preset: 'custom' });
  assert.deepEqual(createState(), DEFAULT_STATE);
});

test('색온도·틴트 정규화: 경계 포함·범위 밖 클램프·비숫자 거부', () => {
  assert.equal(normalizeKelvin(MIN_KELVIN), MIN_KELVIN);
  assert.equal(normalizeKelvin(MAX_KELVIN), MAX_KELVIN);
  assert.equal(normalizeKelvin(1000), MIN_KELVIN);
  assert.equal(normalizeKelvin(20000), MAX_KELVIN);
  assert.equal(normalizeKelvin(5600), 5600);
  assert.equal(normalizeTint(MIN_TINT), MIN_TINT);
  assert.equal(normalizeTint(MAX_TINT), MAX_TINT);
  assert.equal(normalizeTint(-500), MIN_TINT);
  assert.equal(normalizeTint(500), MAX_TINT);
  for (const bad of [NaN, Infinity, -Infinity, '6500', null, undefined]) {
    assert.throws(() => normalizeKelvin(bad), TypeError);
    assert.throws(() => normalizeTint(bad), TypeError);
  }
});

test('프리셋 적용·검증·불변성', () => {
  const before = createState({ kelvin: 5000, tint: 10 });
  for (const name of PRESET_NAMES) {
    const next = applyPreset(before, name);
    assert.deepEqual(next, { ...PRESETS[name], preset: name });
    assert.deepEqual(createState({ preset: name }), next);
  }
  assert.deepEqual(before, { kelvin: 5000, tint: 10, preset: 'custom' });
  assert.deepEqual(createState({ preset: 'tungsten', kelvin: 5000 }), {
    kelvin: 5000, tint: 0, preset: 'custom',
  });
  for (const bad of ['nope', 'constructor', '__proto__', '', null, 1]) {
    assert.throws(() => applyPreset(before, bad), RangeError);
  }
  assert.throws(() => createState({ preset: 'unknown' }), RangeError);
  assert.throws(() => createState('bad'), TypeError);
});

test('수동 색온도·틴트 조정: 클램프·custom 전환·불변성', () => {
  const base = createState({ preset: 'daylight' });
  assert.equal(base.preset, 'daylight');
  const warmer = setTemperature(base, 1000);
  assert.deepEqual(warmer, { kelvin: 2000, tint: 0, preset: 'custom' });
  assert.equal(base.kelvin, 5600);
  const tinted = setTint(warmer, 999);
  assert.deepEqual(tinted, { kelvin: 2000, tint: 100, preset: 'custom' });
  assert.deepEqual(setTemperature(tinted, 6500), { kelvin: 6500, tint: 100, preset: 'custom' });
  assert.throws(() => setTemperature(base, NaN), TypeError);
  assert.throws(() => setTint(base, '10'), TypeError);
});

test('RGB 게인: 6500K 기준 (1,1,1)과 방향성', () => {
  assert.deepEqual(computeGains({ kelvin: 6500, tint: 0 }), { r: 1, g: 1, b: 1 });
  assert.deepEqual(computeGains(), { r: 1, g: 1, b: 1 });
  const warm = computeGains({ kelvin: 3200, tint: 0 });
  assert.ok(warm.r > 1 && warm.b < 1);
  close(warm.g, 1);
  const cool = computeGains({ kelvin: 9300, tint: 0 });
  assert.ok(cool.r < 1 && cool.b > 1);
  close(cool.g, 1);
  const magenta = computeGains({ kelvin: 6500, tint: 100 });
  assert.ok(magenta.r > 1 && magenta.b > 1 && magenta.g < 1);
  const green = computeGains({ kelvin: 6500, tint: -100 });
  assert.ok(green.r < 1 && green.b < 1 && green.g > 1);
  assert.deepEqual(computeGains(6500), { r: 1, g: 1, b: 1 });
});

test('RGB 게인: 범위 밖 입력은 경계값과 동일·모든 채널 양수', () => {
  assert.deepEqual(computeGains({ kelvin: 500, tint: -500 }), computeGains({ kelvin: 2000, tint: -100 }));
  assert.deepEqual(computeGains({ kelvin: 50000, tint: 500 }), computeGains({ kelvin: 12000, tint: 100 }));
  for (const kelvin of [2000, 4000, 6500, 9000, 12000]) {
    for (const tint of [-100, 0, 100]) {
      const g = computeGains({ kelvin, tint });
      for (const ch of [g.r, g.g, g.b]) assert.ok(Number.isFinite(ch) && ch > 0);
    }
  }
});

test('단일 픽셀 적용: 곱셈·반올림·0~255 클램프·불변성', () => {
  assert.deepEqual(applyGainsToPixel([100, 100, 100], { r: 1.2, g: 1, b: 0.5 }), [120, 100, 50]);
  assert.deepEqual(applyGainsToPixel([250, 250, 250], { r: 2, g: 2, b: 2 }), [255, 255, 255]);
  assert.deepEqual(applyGainsToPixel([1, 1, 1], { r: 0.01, g: 0.01, b: 0.01 }), [0, 0, 0]);
  assert.deepEqual(applyGainsToPixel([200, 150, 50], { r: 1, g: 1, b: 1 }), [200, 150, 50]);
  const px = [10, 20, 30];
  applyGainsToPixel(px, { r: 2, g: 2, b: 2 });
  assert.deepEqual(px, [10, 20, 30]);
  assert.throws(() => applyGainsToPixel([1, 2], { r: 1, g: 1, b: 1 }), TypeError);
  assert.throws(() => applyGainsToPixel([1, 2, 3], { r: 1, g: 1 }), TypeError);
});

test('픽셀 배열 적용: RGB/RGBA·타입배열·알파 보존·검증', () => {
  const gains = { r: 1.5, g: 0.5, b: 1 };
  const rgb = [100, 100, 100, 200, 200, 200];
  assert.deepEqual(applyGainsToPixels(rgb, gains), [150, 50, 100, 255, 100, 200]);
  assert.deepEqual(rgb, [100, 100, 100, 200, 200, 200]);
  const rgba = [100, 100, 100, 77, 200, 200, 200, 255];
  assert.deepEqual(applyGainsToPixels(rgba, gains, { channels: 4 }),
    [150, 50, 100, 77, 255, 100, 200, 255]);
  const typed = new Uint8ClampedArray([10, 20, 30, 40, 50, 60]);
  const out = applyGainsToPixels(typed, { r: 2, g: 1, b: 1 });
  assert.ok(out instanceof Uint8ClampedArray);
  assert.deepEqual(Array.from(out), [20, 20, 30, 80, 50, 60]);
  assert.throws(() => applyGainsToPixels([1, 2, 3, 4], gains), RangeError);
  assert.throws(() => applyGainsToPixels(rgb, gains, { channels: 2 }), RangeError);
  assert.throws(() => applyGainsToPixels('abc', gains), TypeError);
});

test('레시피 편의 함수 applyWhiteBalance', () => {
  const px = [128, 128, 128];
  assert.deepEqual(applyWhiteBalance(px, { kelvin: 6500, tint: 0 }), [128, 128, 128]);
  const warm = applyWhiteBalance(px, { preset: 'tungsten' });
  assert.ok(warm[0] > 128 && warm[2] < 128);
  const cool = applyWhiteBalance(px, { preset: 'shade' });
  assert.ok(cool[0] < 128 && cool[2] > 128);
});

test('직렬화/역직렬화 왕복과 버전·형식 검증', () => {
  const states = [
    { kelvin: 6500, tint: 0, preset: 'custom' },
    { kelvin: 3200, tint: 0, preset: 'tungsten' },
    createState({ preset: 'fluorescent' }),
    { kelvin: 3333.5, tint: -42, preset: 'custom' },
  ];
  for (const s of states) {
    const json = serializeState(s);
    const parsed = JSON.parse(json);
    assert.equal(parsed.version, SCHEMA_VERSION);
    assert.deepEqual(deserializeState(json), createState(s));
  }
  assert.deepEqual(deserializeState(serializeState({ kelvin: 99999, tint: -999 })), {
    kelvin: MAX_KELVIN, tint: MIN_TINT, preset: 'custom',
  });
  assert.throws(() => serializeState({ kelvin: NaN }), TypeError);
  assert.throws(() => deserializeState(123), TypeError);
  assert.throws(() => deserializeState('{bad'), SyntaxError);
  assert.throws(() => deserializeState(JSON.stringify({ version: 2, state: {} })), RangeError);
  assert.throws(() => deserializeState(JSON.stringify({ version: 1 })), RangeError);
});

test('역직렬화 경계: 범위 밖 클램프·잘못된 프리셋 이름 보정', () => {
  const clamped = deserializeState(JSON.stringify({
    version: 1, state: { kelvin: 500, tint: 500, preset: 'custom' },
  }));
  assert.deepEqual(clamped, { kelvin: MIN_KELVIN, tint: MAX_TINT, preset: 'custom' });
  const badPreset = deserializeState(JSON.stringify({
    version: 1, state: { kelvin: 4500, tint: 20, preset: 'bogus' },
  }));
  assert.deepEqual(badPreset, { kelvin: 4500, tint: 20, preset: 'custom' });
  const protoPreset = deserializeState(JSON.stringify({
    version: 1, state: { preset: 'constructor' },
  }));
  assert.deepEqual(protoPreset, DEFAULT_STATE);
  const presetOnly = deserializeState(JSON.stringify({
    version: 1, state: { preset: 'shade' },
  }));
  assert.deepEqual(presetOnly, { kelvin: 7500, tint: 5, preset: 'shade' });
});
