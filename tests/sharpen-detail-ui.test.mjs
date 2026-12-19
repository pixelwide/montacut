import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SHARPEN,
  SHARPEN_LIMITS,
  SHARPEN_PRESETS,
  applyPreset,
  boxBlur1d,
  deserializeSettings,
  findPreset,
  normalizeSettings,
  resolveSettings,
  serializeSettings,
  sharpenChannel,
  sharpenPixel,
  sharpenPixels,
  validateSettings,
} from '../src/modules/sharpen-detail-ui.mjs';

test('normalizeSettings: 빈 입력은 기본값을 쓴다', () => {
  assert.deepEqual(normalizeSettings(), { ...DEFAULT_SHARPEN });
  assert.deepEqual(normalizeSettings(null), { ...DEFAULT_SHARPEN });
});

test('normalizeSettings: 범위 밖 값은 경계로 클램프한다', () => {
  assert.deepEqual(normalizeSettings({ intensity: 999, radius: 0, threshold: -5 }), {
    intensity: 200,
    radius: 0.1,
    threshold: 0,
  });
  assert.deepEqual(normalizeSettings({ intensity: -1, radius: 99, threshold: 500 }), {
    intensity: 0,
    radius: 5,
    threshold: 50,
  });
});

test('normalizeSettings: 반경은 0.1 단위로 반올림하고 비숫자는 기본값', () => {
  assert.equal(normalizeSettings({ radius: 1.26 }).radius, 1.3);
  assert.equal(normalizeSettings({ radius: 0.84 }).radius, 0.8);
  assert.deepEqual(normalizeSettings({ intensity: NaN, radius: '2', threshold: Infinity }), {
    ...DEFAULT_SHARPEN,
  });
});

test('validateSettings: 정상 설정은 ok이며 클램프 필드를 보고한다', () => {
  const ok = validateSettings({ intensity: 120, radius: 1.5, threshold: 4 });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.clamped, []);
  assert.deepEqual(ok.value, { intensity: 120, radius: 1.5, threshold: 4 });

  const clamped = validateSettings({ intensity: 300, threshold: 99 });
  assert.equal(clamped.ok, true);
  assert.deepEqual(clamped.clamped, ['intensity', 'threshold']);
  assert.equal(clamped.value.intensity, 200);
  assert.equal(clamped.value.threshold, 50);
});

test('validateSettings: 타입 오류를 errors에 담는다', () => {
  const bad = validateSettings({ intensity: '100', radius: NaN });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 2);
  assert.equal(bad.value.intensity, 100);
  assert.equal(validateSettings([1, 2]).ok, false);
});

test('findPreset: 영문 id와 한글 라벨을 모두 찾는다', () => {
  assert.equal(findPreset('weak').label, '약');
  assert.equal(findPreset('표준').id, 'standard');
  assert.equal(findPreset(' 강 ').id, 'strong');
  assert.equal(findPreset('unknown'), null);
  assert.equal(findPreset(123), null);
  assert.equal(SHARPEN_PRESETS.strong.intensity, 160);
});

test('applyPreset: 프리셋 값과 overrides를 적용하고 범위를 지킨다', () => {
  assert.deepEqual(applyPreset('weak'), { intensity: 50, radius: 0.8, threshold: 2 });
  assert.deepEqual(applyPreset('강', { intensity: 250, threshold: 0 }), {
    intensity: 200,
    radius: 2,
    threshold: 0,
  });
  assert.equal(applyPreset('standard', { radius: undefined }).radius, 1.2);
});

test('applyPreset: 잘못된 프리셋 이름은 RangeError를 던진다', () => {
  assert.throws(() => applyPreset('turbo'), RangeError);
  assert.throws(() => applyPreset(''), /알 수 없는/);
  assert.throws(() => applyPreset(null), RangeError);
});

test('resolveSettings: preset이 있으면 프리셋 기반으로 해석한다', () => {
  assert.deepEqual(resolveSettings({ preset: 'strong', radius: 3 }), {
    intensity: 160,
    radius: 3,
    threshold: 0,
  });
  assert.deepEqual(resolveSettings({ intensity: 70 }), { ...DEFAULT_SHARPEN, intensity: 70 });
  assert.throws(() => resolveSettings({ preset: 'nope' }), RangeError);
});

test('sharpenPixel: 임계값 미만 차이는 원본을 유지한다', () => {
  const s = { intensity: 200, radius: 1, threshold: 10 };
  assert.equal(sharpenPixel(100, 94, s), 100);
  assert.equal(sharpenPixel(100, 108, s), 100);
  assert.equal(sharpenPixel(100, 110, s), 80); // |diff| === threshold는 적용
});

test('sharpenPixel: 임계값 이상 차이는 강도 비율로 샤픈한다', () => {
  const s = { intensity: 100, radius: 1, threshold: 10 };
  assert.equal(sharpenPixel(100, 90, s), 110);
  assert.equal(sharpenPixel(100, 90, { ...s, intensity: 200 }), 120);
  assert.equal(sharpenPixel(100, 90, { ...s, intensity: 0 }), 100);
});

test('sharpenPixel: 결과는 0~255 정수로 클램프된다', () => {
  const s = { intensity: 200, radius: 1, threshold: 0 };
  assert.equal(sharpenPixel(250, 200, s), 255);
  assert.equal(sharpenPixel(5, 60, s), 0);
  assert.equal(sharpenPixel(100.4, 100.4, s), 100);
});

test('boxBlur1d: 균일 배열은 그대로이고 경계는 복제된다', () => {
  assert.deepEqual(boxBlur1d([10, 10, 10, 10], 1), [10, 10, 10, 10]);
  assert.deepEqual(boxBlur1d([0, 0, 90], 1), [0, 30, 60]);
  assert.deepEqual(boxBlur1d([], 2), []);
  assert.throws(() => boxBlur1d('nope', 1), TypeError);
});

test('sharpenPixels: 원본·블러 배열에서 픽셀별 결과를 만든다', () => {
  const s = { intensity: 100, radius: 1, threshold: 0 };
  assert.deepEqual(sharpenPixels([100, 200], [90, 210], s), [110, 190]);
  assert.throws(() => sharpenPixels([1, 2], [1], s), RangeError);
  assert.throws(() => sharpenPixels([1], null, s), TypeError);
});

test('sharpenChannel: 평탄한 채널은 유지되고 결과는 0~255 정수다', () => {
  const flat = [128, 128, 128, 128];
  assert.deepEqual(sharpenChannel(flat, { intensity: 150, radius: 1, threshold: 0 }), flat);
  const out = sharpenChannel([0, 0, 255, 255, 255], { intensity: 200, radius: 2, threshold: 0 });
  for (const v of out) {
    assert.equal(Number.isInteger(v), true);
    assert.equal(v >= 0 && v <= 255, true);
  }
  assert.equal(out[2], 255);
  assert.throws(() => sharpenChannel('x'), TypeError);
});

test('직렬화: 설정을 JSON으로 왕복해도 동일하다', () => {
  const settings = { intensity: 140, radius: 1.7, threshold: 6 };
  const json = serializeSettings(settings);
  assert.equal(JSON.parse(json).version, 1);
  assert.deepEqual(deserializeSettings(json), settings);
});

test('직렬화: 범위 밖 값은 복원 시 클램프되고 여분 키는 무시된다', () => {
  const json = JSON.stringify({ version: 1, intensity: 500, radius: 0, extra: 'x' });
  assert.deepEqual(deserializeSettings(json), { intensity: 200, radius: 0.1, threshold: 0 });
  assert.deepEqual(deserializeSettings({ intensity: 80 }), { ...DEFAULT_SHARPEN, intensity: 80 });
});

test('직렬화: 잘못된 JSON·버전·타입은 예외를 던진다', () => {
  assert.throws(() => deserializeSettings('{oops'), SyntaxError);
  assert.throws(() => deserializeSettings({ version: 2, intensity: 10 }), RangeError);
  assert.throws(() => deserializeSettings('[]'), TypeError);
  assert.throws(() => deserializeSettings(null), TypeError);
});

test('상수: 한계와 프리셋은 동결되어 있다', () => {
  assert.equal(Object.isFrozen(SHARPEN_LIMITS.radius), true);
  assert.equal(Object.isFrozen(SHARPEN_PRESETS.weak), true);
  assert.equal(Object.isFrozen(DEFAULT_SHARPEN), true);
});
