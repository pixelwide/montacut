import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_POLICY, normalizePolicy, validateInput } from '../../src/modules/monta-prep-proxysync/scripts/proxy-sync/index.mjs';
import { makeCase } from './helpers.mjs';

test('유효한 입력은 기본 정책으로 통과한다', () => {
  const result = validateInput(makeCase());
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.policy, DEFAULT_POLICY);
});

test('null 입력은 입력_누락 오류를 반환한다', () => {
  const result = validateInput(null);
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].code, '입력_누락');
  assert.equal(result.errors[0].status, '오류');
});

test('빈 객체 입력은 입력_누락 오류를 반환한다', () => {
  const result = validateInput({});
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].code, '입력_누락');
  assert.deepEqual(result.errors[0].details.missingSides, ['original', 'proxy']);
});

test('원본만 있고 프록시가 없으면 입력_누락이다', () => {
  const input = makeCase();
  delete input.proxy;
  const result = validateInput(input);
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].code, '입력_누락');
  assert.deepEqual(result.errors[0].details.missingSides, ['proxy']);
});

test('필수 필드 누락은 필수_필드_누락 오류를 만든다', () => {
  const input = makeCase();
  delete input.original.durationMs;
  delete input.proxy.channelLayout;
  const result = validateInput(input);
  assert.equal(result.valid, false);
  const codes = result.errors.map((e) => e.code);
  assert.ok(codes.includes('필수_필드_누락'));
  assert.equal(result.errors.filter((e) => e.code === '필수_필드_누락').length, 2);
});

test('0 이하 또는 비유한 수치는 입력_값_오류다', () => {
  const input = makeCase();
  input.original.durationMs = 0;
  input.proxy.frameRate = -30;
  input.proxy.audioSampleRate = Number.POSITIVE_INFINITY;
  input.original.channelCount = 1.5;
  const result = validateInput(input);
  assert.equal(result.valid, false);
  const invalidFields = result.errors
    .filter((e) => e.code === '입력_값_오류')
    .map((e) => `${e.details.side}.${e.details.field}`);
  assert.ok(invalidFields.includes('original.durationMs'));
  assert.ok(invalidFields.includes('proxy.frameRate'));
  assert.ok(invalidFields.includes('proxy.audioSampleRate'));
  assert.ok(invalidFields.includes('original.channelCount'));
});

test('channelLayout 길이가 channelCount와 다르면 채널_레이아웃_불일치다', () => {
  const input = makeCase();
  input.proxy.channelCount = 3;
  input.proxy.channelLayout = ['L', 'R'];
  const result = validateInput(input);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.code === '채널_레이아웃_불일치'));
});

test('channelLayout에 중복 채널이 있으면 채널_레이아웃_불일치다', () => {
  const input = makeCase();
  input.original.channelLayout = ['L', 'L'];
  const result = validateInput(input);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.code === '채널_레이아웃_불일치'));
});

test('잘못된 타임코드는 타임코드_형식_오류다', () => {
  const input = makeCase();
  input.original.startTimecode = '00:00:99:00';
  const result = validateInput(input);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.code === '타임코드_형식_오류'));
});

test('sampleCount가 정수가 아니면 입력_값_오류다', () => {
  const input = makeCase();
  input.proxy.sampleCount = 44100.5;
  const result = validateInput(input);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.code === '입력_값_오류' && e.details.field === 'sampleCount'));
});

test('정책은 누락된 키만 기본값으로 병합한다', () => {
  const result = normalizePolicy({ maxOffsetMs: 12, maxDurationDiffMs: 40 });
  assert.equal(result.ok, true);
  assert.equal(result.policy.maxOffsetMs, 12);
  assert.equal(result.policy.maxDurationDiffMs, 40);
  assert.equal(result.policy.maxSampleRoundingSamples, DEFAULT_POLICY.maxSampleRoundingSamples);
});

test('정책이 객체가 아니거나 음수이면 정책_값_오류다', () => {
  assert.equal(normalizePolicy('bad').errors[0].code, '정책_값_오류');
  const negative = normalizePolicy({ maxOffsetMs: -1, frameRateTolerance: Number.NaN });
  assert.equal(negative.ok, false);
  assert.equal(negative.errors.length, 2);
  assert.ok(negative.errors.every((e) => e.code === '정책_값_오류'));
});

test('문자열 입력은 예외 없이 입력_누락 오류를 반환한다', () => {
  const result = validateInput('not-an-object');
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].code, '입력_누락');
});

test('original 또는 proxy가 배열이면 입력_누락으로 처리한다', () => {
  const input = makeCase();
  input.original = [];
  input.proxy = [];
  const result = validateInput(input);
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].code, '입력_누락');
  assert.deepEqual(result.errors[0].details.missingSides, ['original', 'proxy']);
});

test('정책이 null이거나 배열이면 정책_값_오류다', () => {
  assert.equal(normalizePolicy(null).errors[0].code, '정책_값_오류');
  assert.equal(normalizePolicy([]).errors[0].code, '정책_값_오류');
});

test('channelLayout 원소가 공백 문자열이면 입력_값_오류다', () => {
  const input = makeCase();
  input.proxy.channelLayout = ['L', '   '];
  const result = validateInput(input);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.code === '입력_값_오류' && e.details.field === 'channelLayout'));
});

test('앞뒤 공백이 있는 타임코드는 허용된다', () => {
  const input = makeCase();
  input.original.startTimecode = ' 00:00:00:00 ';
  const result = validateInput(input);
  assert.equal(result.valid, true);
});
