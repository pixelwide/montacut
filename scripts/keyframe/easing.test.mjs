import test from 'node:test';
import assert from 'node:assert/strict';
import {
  easeProgress,
  normalizeEasing,
  solveCubicBezier,
} from './easing.mjs';

function assertClose(actual, expected, epsilon = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${expected}, got ${actual}`,
  );
}

function expectCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(error.code, code);
    assert.ok(error.message.length > 0);
    return true;
  });
}

test('linear 이징은 진행률을 그대로 반환한다', () => {
  assert.equal(easeProgress('linear', 0), 0);
  assert.equal(easeProgress('linear', 0.25), 0.25);
  assert.equal(easeProgress('linear', 0.5), 0.5);
  assert.equal(easeProgress('linear', 1), 1);
});

test('hold 이징은 진행률 0을 반환한다', () => {
  assert.equal(easeProgress('hold', 0), 0);
  assert.equal(easeProgress('hold', 0.4), 0);
  assert.equal(easeProgress('hold', 1), 0);
});

test('ease-in 이징은 t^2 수식을 따른다', () => {
  assertClose(easeProgress('ease-in', 0.25), 0.0625);
  assertClose(easeProgress('ease-in', 0.5), 0.25);
  assertClose(easeProgress('ease-in', 0.8), 0.64);
});

test('ease-out 이징은 1-(1-t)^2 수식을 따른다', () => {
  assertClose(easeProgress('ease-out', 0.25), 0.4375);
  assertClose(easeProgress('ease-out', 0.5), 0.75);
  assertClose(easeProgress('ease-out', 0.8), 0.96);
});

test('ease-in-out 이징은 구간별 2차 수식을 따른다', () => {
  assertClose(easeProgress('ease-in-out', 0.25), 0.125);
  assertClose(easeProgress('ease-in-out', 0.5), 0.5);
  assertClose(easeProgress('ease-in-out', 0.75), 0.875);
});

test('cubic-bezier(0,0,1,1)은 선형과 같다', () => {
  for (const t of [0, 0.1, 0.33, 0.5, 0.75, 1]) {
    assertClose(
      easeProgress({ type: 'cubic-bezier', points: [0, 0, 1, 1] }, t),
      t,
      1e-7,
    );
  }
});

test('cubic-bezier 대칭 곡선은 중앙에서 0.5를 반환한다', () => {
  assertClose(
    easeProgress({ type: 'cubic-bezier', points: [0.42, 0, 0.58, 1] }, 0.5),
    0.5,
    1e-7,
  );
  assertClose(
    easeProgress({ type: 'cubic-bezier', points: [0.42, 0, 0.58, 1] }, 0.25)
      + easeProgress({ type: 'cubic-bezier', points: [0.42, 0, 0.58, 1] }, 0.75),
    1,
    1e-7,
  );
});

test('solveCubicBezier는 양 끝점을 정확히 반환한다', () => {
  assert.equal(solveCubicBezier(0.25, 0.1, 0.25, 1, 0), 0);
  assert.equal(solveCubicBezier(0.25, 0.1, 0.25, 1, 1), 1);
  assert.equal(solveCubicBezier(0.25, 0.1, 0.25, 1, -0.5), 0);
  assert.equal(solveCubicBezier(0.25, 0.1, 0.25, 1, 1.5), 1);
});

test('cubic-bezier 곡선은 단조 증가한다', () => {
  const easing = { type: 'cubic-bezier', points: [0.25, 0.1, 0.25, 1] };
  let previous = -Infinity;
  for (let step = 0; step <= 20; step += 1) {
    const value = easeProgress(easing, step / 20);
    assert.ok(value >= previous - 1e-9, `not monotonic at step ${step}`);
    previous = value;
  }
});

test('easeProgress는 진행률을 0~1로 클램프한다', () => {
  assert.equal(easeProgress('linear', -1), 0);
  assert.equal(easeProgress('linear', 2), 1);
  assert.equal(easeProgress('ease-in-out', -0.5), 0);
  assert.equal(easeProgress('ease-in-out', 1.5), 1);
});

test('easeProgress는 NaN 진행률을 거부한다', () => {
  expectCode(() => easeProgress('linear', Number.NaN), 'NAN_INPUT');
});

test('지원하지 않는 이징 문자열은 INVALID_EASING 오류를 던진다', () => {
  expectCode(() => normalizeEasing('bounce'), 'INVALID_EASING');
});

test('cubic-bezier 제어점 개수가 4개가 아니면 INVALID_EASING 오류', () => {
  expectCode(
    () => normalizeEasing({ type: 'cubic-bezier', points: [0, 0, 1] }),
    'INVALID_EASING',
  );
});

test('cubic-bezier 제어점에 NaN이 있으면 NAN_INPUT 오류', () => {
  expectCode(
    () => normalizeEasing({ type: 'cubic-bezier', points: [0.2, Number.NaN, 0.5, 1] }),
    'NAN_INPUT',
  );
});

test('cubic-bezier 제어점 x가 0~1 밖이면 선형 대체와 경고를 반환한다', () => {
  const { easing, warning } = normalizeEasing({
    type: 'cubic-bezier',
    points: [1.2, 0, 0.5, 1],
  });
  assert.equal(easing.type, 'linear');
  assert.equal(easing.fallback, true);
  assert.equal(easing.fallbackReason, 'INVALID_BEZIER_CONTROL_POINT');
  assert.equal(warning.code, 'INVALID_BEZIER_CONTROL_POINT');
  assert.match(warning.message, /0~1/);
  assert.equal(easeProgress(easing, 0.5), 0.5);
});

test('이징을 생략하면 linear로 정규화된다', () => {
  const { easing, warning } = normalizeEasing(undefined);
  assert.deepEqual(easing, { type: 'linear' });
  assert.equal(warning, null);
});

test('객체 형태의 명명 이징도 허용한다', () => {
  const { easing } = normalizeEasing({ type: 'ease-out' });
  assert.deepEqual(easing, { type: 'ease-out' });
  assert.equal(easeProgress(easing, 0.5), 0.75);
});

test('cubic-bezier 필드만 있는 객체는 cubic-bezier로 해석한다', () => {
  const { easing } = normalizeEasing({ x1: 0.2, y1: 0.1, x2: 0.8, y2: 0.9 });
  assert.equal(easing.type, 'cubic-bezier');
  assert.deepEqual(easing.points, [0.2, 0.1, 0.8, 0.9]);
});

test('숫자나 배열 이징은 INVALID_EASING 오류', () => {
  expectCode(() => normalizeEasing(42), 'INVALID_EASING');
  expectCode(() => normalizeEasing([0, 0, 1, 1]), 'INVALID_EASING');
});
