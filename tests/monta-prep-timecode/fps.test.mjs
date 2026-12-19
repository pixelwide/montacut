import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FPS_CATALOG,
  SUPPORTED_FPS_LABELS,
  FpsError,
  normalizeFps,
  fpsToNumber,
  fpsEquals,
  supportsDropFrame,
  dropFramesPerMinute,
  describeFps,
} from '../../src/modules/monta-prep-timecode/scripts/edl/timecode-index.mjs';

test('지원 fps 카탈로그는 7종이며 동결되어 있다', () => {
  assert.equal(SUPPORTED_FPS_LABELS.length, 7);
  assert.deepEqual(
    [...SUPPORTED_FPS_LABELS].sort(),
    ['23.976', '24', '25', '29.97', '30', '59.94', '60'].sort(),
  );
  assert.ok(Object.isFrozen(FPS_CATALOG));
  for (const entry of Object.values(FPS_CATALOG)) {
    assert.ok(Object.isFrozen(entry));
    assert.ok(entry.num > 0 && entry.den > 0);
  }
});

test('숫자 23.976은 정확한 유리수 24000/1001로 정규화된다', () => {
  const fps = normalizeFps(23.976);
  assert.equal(fps.id, '23.976');
  assert.equal(fps.num, 24000);
  assert.equal(fps.den, 1001);
  assert.equal(fps.nominal, 24);
  assert.equal(fps.supportsDropFrame, false);
});

test('문자열 "29.97"과 유리수 문자열 "30000/1001"은 같은 디스크립터다', () => {
  const a = normalizeFps('29.97');
  const b = normalizeFps('30000/1001');
  assert.equal(a, b);
  assert.equal(a.id, '29.97');
  assert.equal(a.supportsDropFrame, true);
});

test('객체 입력({fps}, {num,den})을 정규화한다', () => {
  assert.equal(normalizeFps({ fps: 25 }).id, '25');
  assert.equal(normalizeFps({ num: 60000, den: 1001 }).id, '59.94');
  assert.equal(normalizeFps(' 24 ').id, '24');
});

test('지원하지 않는 fps는 FpsError(UNSUPPORTED_FPS)를 던진다', () => {
  for (const bad of [12, '12', 'abc', null, undefined, 0, -25, NaN, Infinity]) {
    assert.throws(
      () => normalizeFps(bad),
      (error) => error instanceof FpsError && error.code === 'UNSUPPORTED_FPS',
      `bad input: ${String(bad)}`,
    );
  }
});

test('표기 오차 0.001 이내의 숫자만 허용한다', () => {
  assert.equal(normalizeFps(23.976023976).id, '23.976');
  assert.equal(normalizeFps(59.94005994).id, '59.94');
  assert.throws(() => normalizeFps(23.98), (error) => error.code === 'UNSUPPORTED_FPS');
});

test('fpsToNumber는 정확한 비율의 실수를 반환한다', () => {
  assert.equal(fpsToNumber('25'), 25);
  assert.ok(Math.abs(fpsToNumber('29.97') - 30000 / 1001) < 1e-12);
  assert.ok(Math.abs(fpsToNumber('23.976') - 24000 / 1001) < 1e-12);
});

test('fpsEquals는 유리수 교차곱으로 비교한다', () => {
  assert.equal(fpsEquals('29.97', '30000/1001'), true);
  assert.equal(fpsEquals(23.976, '24000/1001'), true);
  assert.equal(fpsEquals('29.97', 30), false);
  assert.equal(fpsEquals('23.976', 24), false);
});

test('dropFramesPerMinute는 29.97=2, 59.94=4, 나머지=0이다', () => {
  assert.equal(dropFramesPerMinute('29.97'), 2);
  assert.equal(dropFramesPerMinute('59.94'), 4);
  for (const id of ['23.976', '24', '25', '30', '60']) {
    assert.equal(dropFramesPerMinute(id), 0, id);
  }
});

test('supportsDropFrame은 29.97과 59.94만 참이다', () => {
  const supported = SUPPORTED_FPS_LABELS.filter((id) => supportsDropFrame(id));
  assert.deepEqual(supported, ['29.97', '59.94']);
});

test('describeFps는 직렬화 가능한 메타데이터를 반환한다', () => {
  const desc = describeFps('59.94');
  assert.deepEqual(desc, {
    id: '59.94',
    label: '59.94',
    num: 60000,
    den: 1001,
    actual: 60000 / 1001,
    nominal: 60,
    supportsDropFrame: true,
  });
});
