import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_POLICY, normalizePolicy, validateInput } from './index.mjs';

const basePolicy = {
  minSilence: 0.5,
  paddingBefore: 0.1,
  paddingAfter: 0.1,
  minRemaining: 0.5,
  maxCutRatio: 0.5,
};

test('유효한 입력은 오류/경고 없이 통과한다', () => {
  const result = validateInput({
    duration: 10,
    policy: basePolicy,
    silences: [{ start: 1, end: 2, db: -40 }],
  });
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 0);
  assert.equal(result.valid.length, 1);
  assert.deepEqual(result.valid[0], { index: 0, start: 1, end: 2, db: -40 });
});

test('duration이 0 이하면 RangeError', () => {
  assert.throws(
    () => validateInput({ duration: 0, silences: [] }),
    (error) => error instanceof RangeError,
  );
  assert.throws(
    () => validateInput({ duration: -3, silences: [] }),
    (error) => error instanceof RangeError,
  );
});

test('duration이 유한하지 않으면 RangeError', () => {
  assert.throws(
    () => validateInput({ duration: Number.NaN, silences: [] }),
    (error) => error instanceof RangeError,
  );
  assert.throws(
    () => validateInput({ duration: Infinity, silences: [] }),
    (error) => error instanceof RangeError,
  );
});

test('silences가 배열이 아니면 TypeError', () => {
  assert.throws(
    () => validateInput({ duration: 10, silences: {} }),
    (error) => error instanceof TypeError,
  );
});

test('정책 생략 시 기본 정책을 사용한다', () => {
  const result = validateInput({ duration: 10, silences: [] });
  assert.deepEqual(result.policy, DEFAULT_POLICY);
});

test('정책 일부만 주면 나머지는 기본값으로 채운다', () => {
  const policy = normalizePolicy({ minSilence: 1.2 });
  assert.equal(policy.minSilence, 1.2);
  assert.equal(policy.paddingBefore, DEFAULT_POLICY.paddingBefore);
  assert.equal(policy.maxCutRatio, DEFAULT_POLICY.maxCutRatio);
});

test('정책 값이 유효하지 않으면 예외를 던진다', () => {
  assert.throws(() => normalizePolicy(null), TypeError);
  assert.throws(() => normalizePolicy({ minSilence: Number.NaN }), TypeError);
  assert.throws(() => normalizePolicy({ paddingBefore: -0.1 }), RangeError);
  assert.throws(() => normalizePolicy({ minRemaining: -1 }), RangeError);
  assert.throws(() => normalizePolicy({ maxCutRatio: 1.2 }), RangeError);
  assert.throws(() => normalizePolicy({ maxCutRatio: -0.1 }), RangeError);
});

test('음수 시작/끝 구간은 오류로 분류되고 제외된다', () => {
  const result = validateInput({
    duration: 10,
    policy: basePolicy,
    silences: [
      { start: -1, end: 2, db: -40 },
      { start: 3, end: -2, db: -40 },
    ],
  });
  assert.equal(result.valid.length, 0);
  assert.equal(result.errors.length, 2);
  assert.ok(result.errors.every((issue) => issue.code === 'negative_bound'));
  assert.equal(result.errors[0].severity, 'error');
});

test('역순 구간은 오류로 분류된다', () => {
  const result = validateInput({
    duration: 10,
    policy: basePolicy,
    silences: [{ start: 5, end: 3, db: -40 }],
  });
  assert.equal(result.valid.length, 0);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'reversed');
});

test('유한하지 않은 경계는 오류로 분류된다', () => {
  const result = validateInput({
    duration: 10,
    policy: basePolicy,
    silences: [
      { start: Number.NaN, end: 2, db: -40 },
      { start: 1, end: Infinity, db: -40 },
    ],
  });
  assert.equal(result.errors.length, 2);
  assert.ok(result.errors.every((issue) => issue.code === 'non_finite_bound'));
});

test('전체 길이를 초과하는 구간은 오류로 분류된다', () => {
  const result = validateInput({
    duration: 10,
    policy: basePolicy,
    silences: [{ start: 9, end: 10.5, db: -40 }],
  });
  assert.equal(result.valid.length, 0);
  assert.equal(result.errors[0].code, 'exceeds_duration');
});

test('끝이 전체 길이와 같은 구간은 허용된다', () => {
  const result = validateInput({
    duration: 10,
    policy: basePolicy,
    silences: [{ start: 8, end: 10, db: -40 }],
  });
  assert.equal(result.errors.length, 0);
  assert.equal(result.valid.length, 1);
  assert.equal(result.valid[0].end, 10);
});

test('길이 0 구간은 경고로 분류되고 제외된다', () => {
  const result = validateInput({
    duration: 10,
    policy: basePolicy,
    silences: [{ start: 4, end: 4, db: -40 }],
  });
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0].code, 'zero_length');
  assert.equal(result.valid.length, 0);
  assert.equal(result.rejected[0].reason, 'zero_length');
});

test('dB가 유효하지 않으면 경고 후 null로 처리하고 구간은 유지한다', () => {
  const result = validateInput({
    duration: 10,
    policy: basePolicy,
    silences: [{ start: 1, end: 2, db: 'loud' }],
  });
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0].code, 'invalid_db');
  assert.equal(result.valid.length, 1);
  assert.equal(result.valid[0].db, null);
});

test('객체가 아닌 구간 항목은 오류로 분류된다', () => {
  const result = validateInput({
    duration: 10,
    policy: basePolicy,
    silences: [null, 3, 'x'],
  });
  assert.equal(result.errors.length, 3);
  assert.ok(result.errors.every((issue) => issue.code === 'invalid_interval'));
});

test('오류 구간이 섞여도 유효한 구간은 남는다', () => {
  const result = validateInput({
    duration: 10,
    policy: basePolicy,
    silences: [
      { start: 1, end: 2, db: -40 },
      { start: -1, end: 1, db: -40 },
      { start: 4, end: 5, db: -42 },
    ],
  });
  assert.equal(result.errors.length, 1);
  assert.equal(result.valid.length, 2);
  assert.deepEqual(
    result.valid.map((item) => item.index),
    [0, 2],
  );
});
