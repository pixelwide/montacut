import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESETS,
  DEFAULT_PRESET_NAME,
  clamp01,
  normalizeParams,
  applyPreset,
  computeAlpha,
  suppressSpill,
  keyPixel,
  validateParams,
  serializeParams,
  deserializeParams,
} from './chromakey-ui.mjs';

test('프리셋 그린/블루/표준 존재 및 동결', () => {
  assert.ok(PRESETS.green && PRESETS.blue && PRESETS.standard);
  assert.equal(DEFAULT_PRESET_NAME, 'standard');
  assert.ok(Object.isFrozen(PRESETS));
  assert.ok(Object.isFrozen(PRESETS.green.keyColor));
});

test('applyPreset 이름 정규화 및 잘못된 이름 폴백', () => {
  assert.deepEqual(applyPreset(' GREEN ').keyColor, PRESETS.green.keyColor);
  assert.deepEqual(applyPreset('blue').keyColor, PRESETS.blue.keyColor);
  assert.deepEqual(applyPreset('없는이름').keyColor, PRESETS.standard.keyColor);
  assert.deepEqual(applyPreset(null).keyColor, PRESETS.standard.keyColor);
  assert.equal(applyPreset('green', { tolerance: 0.2 }).tolerance, 0.2);
});

test('clamp01 범위 밖 클램프 및 비숫자 폴백', () => {
  assert.equal(clamp01(-0.5, 0.3), 0);
  assert.equal(clamp01(2, 0.3), 1);
  assert.equal(clamp01('0.25', 0.3), 0.25);
  assert.equal(clamp01('abc', 0.3), 0.3);
  assert.equal(clamp01(NaN, 0.3), 0.3);
  assert.equal(clamp01(Infinity, 0.3), 0.3);
});

test('normalizeParams 키컬러 배열/객체 및 비숫자 입력 처리', () => {
  const a = normalizeParams({ keyColor: [0, 0.5, 1], tolerance: '0.2', softness: 'x', spill: 9 });
  assert.deepEqual(a.keyColor, { r: 0, g: 0.5, b: 1 });
  assert.equal(a.tolerance, 0.2);
  assert.equal(a.softness, PRESETS.standard.softness);
  assert.equal(a.spill, 1);
  const b = normalizeParams({ keyColor: { r: -1, g: 'no', b: 2 } });
  assert.deepEqual(b.keyColor, { r: 0, g: PRESETS.standard.keyColor.g, b: 1 });
  const c = normalizeParams(null);
  assert.deepEqual(c, normalizeParams(PRESETS.standard));
});

test('computeAlpha: 허용범위 내 0, 범위 밖 1', () => {
  const params = applyPreset('green');
  assert.equal(computeAlpha([0, 1, 0], params), 0);
  assert.equal(computeAlpha([1, 1, 1], params), 1);
  assert.equal(computeAlpha({ r: 0, g: 0.7, b: 0.1 }, params), 0);
});

test('computeAlpha: 소프트니스 구간 선형 보간 및 경계값', () => {
  const params = normalizeParams({ keyColor: [0, 0, 0], tolerance: 0.3, softness: 0.2 });
  assert.equal(computeAlpha([0.3, 0.3, 0.3], params), 0); // d == tolerance
  assert.ok(Math.abs(computeAlpha([0.4, 0.4, 0.4], params) - 0.5) < 1e-9);
  assert.equal(computeAlpha([0.5, 0.5, 0.5], params), 1); // d == tolerance+softness
  assert.equal(computeAlpha([1, 1, 1], params), 1);
});

test('computeAlpha: 소프트니스 0 스텝 경계 및 tolerance 1', () => {
  const step = normalizeParams({ keyColor: [0, 0, 0], tolerance: 0.3, softness: 0 });
  assert.equal(computeAlpha([0.3, 0.3, 0.3], step), 0);
  assert.equal(computeAlpha([0.31, 0.31, 0.31], step), 1);
  const all = normalizeParams({ keyColor: [0, 0, 0], tolerance: 1, softness: 0.1 });
  assert.equal(computeAlpha([1, 1, 1], all), 0);
});

test('computeAlpha: 잘못된 픽셀 입력 클램프/폴백', () => {
  const params = applyPreset('green');
  assert.equal(computeAlpha(null, params), computeAlpha([0, 0, 0], params));
  assert.equal(computeAlpha({ r: 'bad', g: -5, b: 99 }, params), computeAlpha([0, 0, 1], params));
});

test('suppressSpill: 그린/블루 스필 억제', () => {
  const g = suppressSpill([0.2, 0.9, 0.3], applyPreset('green'));
  assert.ok(g.g < 0.9);
  assert.ok(Math.abs(g.g - (0.3 + (0.9 - 0.3) * (1 - 0.5))) < 1e-9);
  assert.equal(g.r, 0.2);
  assert.equal(g.b, 0.3);

  const b = suppressSpill([0.1, 0.2, 0.8], applyPreset('blue'));
  assert.ok(Math.abs(b.b - (0.2 + (0.8 - 0.2) * (1 - 0.5))) < 1e-9);
  assert.equal(b.r, 0.1);
});

test('suppressSpill: 지배 채널 없음/무채색 키/억제 0', () => {
  const green = applyPreset('green');
  assert.deepEqual(suppressSpill([0.9, 0.2, 0.3], green), { r: 0.9, g: 0.2, b: 0.3 });
  const grayKey = applyPreset('green', { keyColor: [0.5, 0.5, 0.5] });
  assert.deepEqual(suppressSpill([0.2, 0.9, 0.3], grayKey), { r: 0.2, g: 0.9, b: 0.3 });
  const noSpill = applyPreset('green', { spill: 0 });
  assert.deepEqual(suppressSpill([0.2, 0.9, 0.3], noSpill), { r: 0.2, g: 0.9, b: 0.3 });
});

test('keyPixel: 알파와 스필 억제 동시 적용, 값 범위 보장', () => {
  const params = applyPreset('green');
  const out = keyPixel([0.2, 0.9, 0.3], params);
  assert.ok(out.a >= 0 && out.a <= 1);
  assert.ok(out.r >= 0 && out.r <= 1 && out.g >= 0 && out.g <= 1 && out.b >= 0 && out.b <= 1);
  assert.ok(out.g < 0.9);
  const keyed = keyPixel([0, 1, 0], params);
  assert.equal(keyed.a, 0);
  assert.ok(Math.abs(keyed.g - 0.5) < 1e-9);
  const bg = keyPixel([1, 1, 1], params);
  assert.equal(bg.a, 1);
});

test('validateParams: 정상/오류 검출', () => {
  const good = applyPreset('blue');
  assert.deepEqual(validateParams(good), { ok: true, errors: [], value: good });
  const bad = validateParams({ keyColor: [0, 2, 0], tolerance: -1, softness: 'x', spill: NaN });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 4);
  assert.equal(validateParams(null).ok, false);
  assert.equal(validateParams({ tolerance: 0.1 }).errors.some((e) => e.includes('keyColor')), true);
});

test('직렬화 왕복 및 경계 처리', () => {
  const params = normalizeParams({
    keyColor: [0.1, 0.8, 0.2],
    tolerance: 0.33,
    softness: 0.12,
    spill: 0.7,
  });
  const json = serializeParams(params);
  assert.deepEqual(deserializeParams(json), params);
  assert.deepEqual(deserializeParams(JSON.parse(json)), params);
  assert.deepEqual(deserializeParams('{broken'), applyPreset(DEFAULT_PRESET_NAME));
  assert.deepEqual(deserializeParams(''), applyPreset(DEFAULT_PRESET_NAME));
  assert.deepEqual(deserializeParams('null'), applyPreset(DEFAULT_PRESET_NAME));
  assert.deepEqual(deserializeParams('[1,2]'), applyPreset(DEFAULT_PRESET_NAME));
  assert.deepEqual(
    deserializeParams('{broken', 'blue'),
    applyPreset('blue'),
  );
  assert.deepEqual(
    deserializeParams(serializeParams(applyPreset('green')), 'blue'),
    applyPreset('green'),
  );
});
