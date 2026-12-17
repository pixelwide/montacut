import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_RULES, normalizeRules } from './index.mjs';

test('normalizeRules 는 기본 규칙을 반환한다', () => {
  const rules = normalizeRules();
  assert.deepEqual(rules.allowedRatio, { min: 0.25, max: 4 });
  assert.equal(rules.maxLengthErrorMs, 0.5);
  assert.equal(rules.targetBitDepth, 16);
  assert.deepEqual(rules.highQuality.categories, ['dialogue', 'music']);
  assert.equal(rules.dither.enabled, true);
});

test('normalizeRules 는 부분 규칙을 기본값과 병합한다', () => {
  const rules = normalizeRules({
    maxLengthErrorMs: 0.05,
    allowedRatio: { max: 2 },
    dither: { enabled: false },
  });
  assert.equal(rules.maxLengthErrorMs, 0.05);
  assert.deepEqual(rules.allowedRatio, { min: 0.25, max: 2 });
  assert.equal(rules.dither.enabled, false);
  assert.deepEqual(rules.highQuality.categories, ['dialogue', 'music']);
});

test('normalizeRules 결과를 변경해도 기본 규칙은 변하지 않는다', () => {
  const rules = normalizeRules();
  rules.allowedRatio.min = 0.9;
  rules.highQuality.categories.push('sfx');
  assert.equal(DEFAULT_RULES.allowedRatio.min, 0.25);
  assert.deepEqual(DEFAULT_RULES.highQuality.categories, ['dialogue', 'music']);
});

test('normalizeRules 는 객체가 아니면 예외를 던진다', () => {
  assert.throws(() => normalizeRules(null), /객체/);
  assert.throws(() => normalizeRules([]), /객체/);
  assert.throws(() => normalizeRules('rules'), /객체/);
});

test('normalizeRules 는 알 수 없는 최상위 키를 거부한다', () => {
  assert.throws(() => normalizeRules({ unknownKey: 1 }), /알 수 없는 규칙 키/);
});

test('normalizeRules 는 알 수 없는 중첩 키를 거부한다', () => {
  assert.throws(
    () => normalizeRules({ highQuality: { unknownFlag: true } }),
    /알 수 없는 규칙 키/,
  );
  assert.throws(
    () => normalizeRules({ allowedRatio: { middle: 1 } }),
    /알 수 없는 규칙 키/,
  );
});

test('normalizeRules 는 allowedRatio.max 가 min 보다 작으면 예외를 던진다', () => {
  assert.throws(
    () => normalizeRules({ allowedRatio: { min: 2, max: 1 } }),
    /max 는 min 이상/,
  );
});

test('normalizeRules 는 allowedRatio.min 이 0 이하이면 예외를 던진다', () => {
  assert.throws(
    () => normalizeRules({ allowedRatio: { min: 0 } }),
    /0보다 커야/,
  );
  assert.throws(
    () => normalizeRules({ allowedRatio: { min: -1 } }),
    /0보다 커야/,
  );
});

test('normalizeRules 는 maxLengthErrorMs 가 음수이면 예외를 던진다', () => {
  assert.throws(() => normalizeRules({ maxLengthErrorMs: -0.1 }), /0 이상/);
});

test('normalizeRules 는 숫자가 아닌 maxLengthErrorMs 를 거부한다', () => {
  assert.throws(() => normalizeRules({ maxLengthErrorMs: '0.5' }), /유한한 숫자/);
  assert.throws(() => normalizeRules({ maxLengthErrorMs: Number.NaN }), /유한한 숫자/);
});

test('normalizeRules 는 빈 broadcastRates 를 거부한다', () => {
  assert.throws(() => normalizeRules({ broadcastRates: [] }), /비어 있지 않은 배열/);
});

test('normalizeRules 는 잘못된 broadcastRates 원소를 거부한다', () => {
  assert.throws(
    () => normalizeRules({ broadcastRates: [44100, 0] }),
    /양의 정수/,
  );
});

test('normalizeRules 는 알 수 없는 카테고리를 거부한다', () => {
  assert.throws(
    () => normalizeRules({ highQuality: { categories: ['ambient'] } }),
    /알 수 없는 카테고리/,
  );
});

test('normalizeRules 는 highQuality 불리언 조건을 검증한다', () => {
  assert.throws(
    () => normalizeRules({ highQuality: { onUpsample: 'yes' } }),
    /불리언/,
  );
});

test('normalizeRules 는 잘못된 timeline 샘플레이트를 거부한다', () => {
  assert.throws(
    () => normalizeRules({ timeline: { sampleRate: 0 } }),
    /양의 정수/,
  );
  assert.throws(
    () => normalizeRules({ timeline: { bitDepth: 1.5 } }),
    /양의 정수/,
  );
});

test('normalizeRules 는 배열이 필요한 규칙에 객체를 넣으면 거부한다', () => {
  assert.throws(
    () => normalizeRules({ broadcastRates: { a: 1 } }),
    /배열/,
  );
  assert.throws(
    () => normalizeRules({ highQuality: { categories: 'dialogue' } }),
    /배열/,
  );
});
