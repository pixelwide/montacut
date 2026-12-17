import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePolicy, DEFAULT_POLICY } from './policy.mjs';

test('정책 미지정 시 기본값을 사용한다', () => {
  assert.deepEqual(normalizePolicy(undefined), { ...DEFAULT_POLICY });
  assert.deepEqual(normalizePolicy(null), { ...DEFAULT_POLICY });
});

test('부분 정책은 기본값과 병합된다', () => {
  const policy = normalizePolicy({ maxOffsetMs: 120, allowAudioOverlap: true });
  assert.equal(policy.maxOffsetMs, 120);
  assert.equal(policy.minClipLengthMs, DEFAULT_POLICY.minClipLengthMs);
  assert.equal(policy.allowAudioOverlap, true);
  assert.equal(policy.lockedClipsImmobile, true);
});

test('0은 허용되는 경계값이다', () => {
  const policy = normalizePolicy({ maxOffsetMs: 0, minClipLengthMs: 0 });
  assert.equal(policy.maxOffsetMs, 0);
  assert.equal(policy.minClipLengthMs, 0);
});

test('음수 maxOffsetMs는 거부한다', () => {
  assert.throws(() => normalizePolicy({ maxOffsetMs: -1 }), /maxOffsetMs/);
});

test('NaN minClipLengthMs는 거부한다', () => {
  assert.throws(() => normalizePolicy({ minClipLengthMs: Number.NaN }), /minClipLengthMs/);
});

test('불리언이 아닌 allowAudioOverlap은 거부한다', () => {
  assert.throws(() => normalizePolicy({ allowAudioOverlap: 'yes' }), /allowAudioOverlap/);
});

test('객체가 아닌 정책은 거부한다', () => {
  assert.throws(() => normalizePolicy([]), /객체/);
  assert.throws(() => normalizePolicy('x'), /객체/);
});
