import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_POLICY,
  checkPitchPlan,
  validateInput,
  runSamples,
  SYNTHETIC_SAMPLES,
} from '../../src/modules/monta-prep-pitchpreserve/scripts/audio/pitch-plan.mjs';
import * as audioIndex from '../../src/modules/monta-prep-pitchpreserve/scripts/audio/index.mjs';

const base = () => ({
  clip: { durationSec: 10, sampleRate: 48000, channels: 2 },
  speed: 1.25,
  preservePitch: true,
  policy: { minSpeed: 0.5, maxSpeed: 2, extremeSpeedThreshold: 1.75, lengthToleranceSec: 0.001 },
});

test('정상 입력은 통과한다', () => {
  const r = checkPitchPlan(base());
  assert.equal(r.status, '통과');
  assert.equal(r.ok, true);
  assert.deepEqual(r.reasonCodes, []);
});

test('출력 길이는 원본/배율로 계산된다', () => {
  const r = checkPitchPlan({ ...base(), speed: 1.25 });
  assert.equal(r.outputDurationSec, 8);
  assert.equal(r.outputSamples, 384000);
});

test('피치 보존 켜짐이면 반음 이동은 0이다', () => {
  const r = checkPitchPlan(base());
  assert.equal(r.pitchShiftSemitones, 0);
});

test('피치 보존 꺼짐 2배속은 +12반음이다', () => {
  const r = checkPitchPlan({ ...base(), speed: 2, preservePitch: false, policy: { ...base().policy, extremeSpeedThreshold: 2.5 } });
  assert.equal(r.status, '통과');
  assert.ok(Math.abs(r.pitchShiftSemitones - 12) < 1e-9);
});

test('피치 보존 꺼짐 1.5배속 반음 이동 공식', () => {
  const r = checkPitchPlan({ ...base(), speed: 1.5, preservePitch: false });
  assert.ok(Math.abs(r.pitchShiftSemitones - 12 * Math.log2(1.5)) < 1e-9);
});

test('피치 보존 꺼짐 0.5배속은 -12반음이다', () => {
  const r = checkPitchPlan({
    ...base(),
    speed: 0.5,
    preservePitch: false,
    policy: { ...base().policy, extremeSpeedThreshold: 2.5 },
  });
  assert.ok(Math.abs(r.pitchShiftSemitones + 12) < 1e-9);
  assert.equal(r.status, '통과');
});

test('허용 배율 최소 경계값은 통과한다', () => {
  const r = checkPitchPlan({
    ...base(),
    speed: 0.5,
    policy: { ...base().policy, extremeSpeedThreshold: 2.5 },
  });
  assert.equal(r.status, '통과');
});

test('허용 배율 최대 경계값은 범위 내로 처리된다', () => {
  const r = checkPitchPlan({
    ...base(),
    speed: 2,
    policy: { ...base().policy, extremeSpeedThreshold: 2.5 },
  });
  assert.ok(!r.reasonCodes.includes('배율_범위_초과'));
  assert.equal(r.status, '통과');
});

test('범위 밖 배율은 오류다', () => {
  const r = checkPitchPlan({ ...base(), speed: 3 });
  assert.equal(r.status, '오류');
  assert.equal(r.ok, false);
  assert.ok(r.reasonCodes.includes('배율_범위_초과'));
});

test('범위 아래 배율은 오류다', () => {
  const r = checkPitchPlan({ ...base(), speed: 0.25 });
  assert.equal(r.status, '오류');
  assert.ok(r.reasonCodes.includes('배율_범위_초과'));
});

test('극단 배율 고속은 경고다', () => {
  const r = checkPitchPlan({ ...base(), speed: 1.8 });
  assert.equal(r.status, '경고');
  assert.equal(r.ok, true);
  assert.deepEqual(r.reasonCodes, ['극단_배율']);
});

test('극단 배율 저속(역수 이하)은 경고다', () => {
  const r = checkPitchPlan({ ...base(), speed: 0.5, policy: { ...base().policy, extremeSpeedThreshold: 1.75 } });
  assert.equal(r.status, '경고');
  assert.ok(r.reasonCodes.includes('극단_배율'));
});

test('보존 켜짐 + 배율 1.0은 불필요 처리 경고다', () => {
  const r = checkPitchPlan({ ...base(), speed: 1 });
  assert.equal(r.status, '경고');
  assert.deepEqual(r.reasonCodes, ['불필요_피치보존']);
  assert.equal(r.outputDurationSec, 10);
});

test('보존 꺼짐 + 배율 1.0은 경고 없이 통과한다', () => {
  const r = checkPitchPlan({ ...base(), speed: 1, preservePitch: false });
  assert.equal(r.status, '통과');
  assert.equal(r.pitchShiftSemitones, 0);
});

test('빈 입력은 오류다', () => {
  const r = checkPitchPlan({});
  assert.equal(r.status, '오류');
  assert.ok(r.reasonCodes.includes('클립_누락'));
  assert.ok(r.reasonCodes.includes('배율_오류'));
});

test('null 입력도 오류로 처리된다', () => {
  const r = checkPitchPlan(null);
  assert.equal(r.status, '오류');
  assert.ok(r.reasonCodes.includes('빈_입력'));
});

test('원본 길이 0은 오류다', () => {
  const r = checkPitchPlan({ ...base(), clip: { ...base().clip, durationSec: 0 } });
  assert.equal(r.status, '오류');
  assert.ok(r.reasonCodes.includes('클립_길이_오류'));
});

test('샘플레이트/채널 오류를 검출한다', () => {
  const r = checkPitchPlan({ ...base(), clip: { durationSec: 5, sampleRate: 0, channels: 0 } });
  assert.ok(r.reasonCodes.includes('샘플레이트_오류'));
  assert.ok(r.reasonCodes.includes('채널_오류'));
});

test('배율 0 이하는 오류다', () => {
  const r = checkPitchPlan({ ...base(), speed: 0 });
  assert.ok(r.reasonCodes.includes('배율_오류'));
});

test('피치 보존 여부 누락은 오류다', () => {
  const { preservePitch, ...rest } = base();
  const r = checkPitchPlan(rest);
  assert.ok(r.reasonCodes.includes('피치보존_설정_오류'));
});

test('측정 출력 길이가 허용 오차를 넘으면 오류다', () => {
  const r = checkPitchPlan({
    ...base(),
    clip: { ...base().clip, outputDurationSec: 8.5 },
  });
  assert.equal(r.status, '오류');
  assert.ok(r.reasonCodes.includes('출력_길이_오차_초과'));
});

test('측정 출력 길이가 허용 오차 이내면 통과한다', () => {
  const r = checkPitchPlan({
    ...base(),
    clip: { ...base().clip, outputDurationSec: 8.0005 },
  });
  assert.equal(r.status, '통과');
});

test('정책 범위가 뒤집히면 정책 오류다', () => {
  const r = checkPitchPlan({ ...base(), policy: { minSpeed: 2, maxSpeed: 0.5 } });
  assert.ok(r.reasonCodes.includes('정책_설정_오류'));
});

test('정책 허용 오차 음수는 정책 오류다', () => {
  const r = checkPitchPlan({ ...base(), policy: { lengthToleranceSec: -0.1 } });
  assert.ok(r.reasonCodes.includes('정책_설정_오류'));
});

test('결과는 JSON 직렬화 가능하다', () => {
  const r = checkPitchPlan(base());
  const parsed = JSON.parse(JSON.stringify(r));
  assert.equal(parsed.status, '통과');
  assert.equal(parsed.outputSamples, 384000);
});

test('합성 샘플은 최소 6건이며 모두 검사 가능하다', () => {
  assert.ok(SYNTHETIC_SAMPLES.length >= 6);
  const out = runSamples();
  assert.equal(out.length, SYNTHETIC_SAMPLES.length);
  for (const { result } of out) {
    assert.ok(['통과', '경고', '오류'].includes(result.status));
    assert.ok(Array.isArray(result.reasonCodes));
  }
});

test('합성 샘플별 기대 상태가 맞다', () => {
  const byName = Object.fromEntries(runSamples().map((s) => [s.name, s.result]));
  assert.equal(byName['정상'].status, '통과');
  assert.equal(byName['경계값_허용최소'].status, '통과');
  assert.equal(byName['극단_배율'].status, '경고');
  assert.equal(byName['범위_밖'].status, '오류');
  assert.equal(byName['보존_꺼짐'].status, '통과');
  assert.equal(byName['보존_켜짐_배율1'].status, '경고');
  assert.equal(byName['빈_입력'].status, '오류');
});

test('validateInput은 정상 입력에 문제를 반환하지 않는다', () => {
  assert.deepEqual(validateInput(base()).issues, []);
});

test('오류와 경고가 함께 있으면 상태는 오류다', () => {
  const r = checkPitchPlan({ ...base(), speed: 3 });
  assert.equal(r.status, '오류');
  assert.ok(r.reasonCodes.includes('배율_범위_초과'));
  assert.ok(r.reasonCodes.includes('극단_배율'));
});

// --- 경계·오류 보강 ---

test('객체가 아닌 입력(원시값/배열)은 빈 입력 오류다', () => {
  for (const input of [undefined, 0, 'abc', true, []]) {
    const r = checkPitchPlan(input);
    assert.equal(r.status, '오류');
    assert.deepEqual(r.reasonCodes, ['빈_입력']);
    assert.equal(r.speed, null);
    assert.equal(r.preservePitch, null);
  }
});

test('배열 clip은 클립 누락 오류로 처리된다', () => {
  const r = checkPitchPlan({ ...base(), clip: [] });
  assert.equal(r.status, '오류');
  assert.ok(r.reasonCodes.includes('클립_누락'));
  assert.ok(!r.reasonCodes.includes('클립_길이_오류'));
});

test('clip 길이/샘플레이트/채널의 비유한값·음수를 검출한다', () => {
  const r = checkPitchPlan({
    ...base(),
    clip: { durationSec: Infinity, sampleRate: NaN, channels: 1.5 },
  });
  assert.ok(r.reasonCodes.includes('클립_길이_오류'));
  assert.ok(r.reasonCodes.includes('샘플레이트_오류'));
  assert.ok(r.reasonCodes.includes('채널_오류'));

  const negative = checkPitchPlan({ ...base(), clip: { durationSec: -1, sampleRate: -48000, channels: -1 } });
  assert.ok(negative.reasonCodes.includes('클립_길이_오류'));
  assert.ok(negative.reasonCodes.includes('샘플레이트_오류'));
  assert.ok(negative.reasonCodes.includes('채널_오류'));
});

test('측정 출력 길이의 NaN·음수는 오류다', () => {
  const nan = checkPitchPlan({ ...base(), clip: { ...base().clip, outputDurationSec: NaN } });
  assert.ok(nan.reasonCodes.includes('측정_길이_오류'));
  const neg = checkPitchPlan({ ...base(), clip: { ...base().clip, outputDurationSec: -0.001 } });
  assert.ok(neg.reasonCodes.includes('측정_길이_오류'));
});

test('측정 출력 길이 0은 허용되지만 실제 길이 오차로 오류 판정된다', () => {
  const r = checkPitchPlan({ ...base(), clip: { ...base().clip, outputDurationSec: 0 } });
  assert.ok(!r.reasonCodes.includes('측정_길이_오류'));
  assert.ok(r.reasonCodes.includes('출력_길이_오차_초과'));
});

test('배율 NaN·Infinity·문자열·음수는 배율 오류다', () => {
  for (const speed of [NaN, Infinity, -Infinity, '1.25', -1]) {
    const r = checkPitchPlan({ ...base(), speed });
    assert.equal(r.status, '오류');
    assert.ok(r.reasonCodes.includes('배율_오류'));
  }
});

test('정책이 null·배열·원시값이면 정책 오류다', () => {
  for (const policy of [null, [], 'strict', 3]) {
    const r = checkPitchPlan({ ...base(), policy });
    assert.ok(r.reasonCodes.includes('정책_설정_오류'));
  }
});

test('정책 필드의 각 경계 위반을 검출한다', () => {
  const cases = [
    { minSpeed: 0 },
    { maxSpeed: -1 },
    { minSpeed: NaN },
    { maxSpeed: Infinity },
    { extremeSpeedThreshold: 0.99 },
    { extremeSpeedThreshold: NaN },
    { lengthToleranceSec: NaN },
    { lengthToleranceSec: -0.0001 },
  ];
  for (const policy of cases) {
    const r = checkPitchPlan({ ...base(), policy: { ...base().policy, ...policy } });
    assert.ok(r.reasonCodes.includes('정책_설정_오류'), JSON.stringify(policy));
  }
});

test('정책 필드 일부만 지정하면 나머지는 기본값을 쓴다', () => {
  const r = checkPitchPlan({ ...base(), policy: { lengthToleranceSec: 0.01 } });
  assert.equal(r.status, '통과');
  assert.equal(DEFAULT_POLICY.minSpeed, 0.5);
  assert.equal(DEFAULT_POLICY.maxSpeed, 2);
  assert.equal(DEFAULT_POLICY.extremeSpeedThreshold, 1.75);
  assert.equal(DEFAULT_POLICY.lengthToleranceSec, 0.001);
});

test('정책 허용 오차 0에서는 반올림 오차가 있으면 오류다', () => {
  const r = checkPitchPlan({
    ...base(),
    clip: { durationSec: 1, sampleRate: 48000, channels: 1 },
    speed: 3,
    policy: { minSpeed: 0.5, maxSpeed: 4, extremeSpeedThreshold: 4, lengthToleranceSec: 0 },
  });
  // 1/3 초 = 16000 샘플 정확히 나누어떨어져 오차 0
  assert.equal(r.lengthErrorSec, 0);
  assert.equal(r.status, '통과');

  const r2 = checkPitchPlan({
    ...base(),
    clip: { durationSec: 1, sampleRate: 48000, channels: 1 },
    speed: 1.3,
    policy: { minSpeed: 0.5, maxSpeed: 4, extremeSpeedThreshold: 4, lengthToleranceSec: 0 },
  });
  assert.ok(r2.lengthErrorSec > 0);
  assert.ok(r2.reasonCodes.includes('출력_길이_오차_초과'));
});

test('측정 출력 길이가 허용 오차와 정확히 같으면 통과한다', () => {
  const r = checkPitchPlan({
    ...base(),
    clip: { ...base().clip, outputDurationSec: 8.001 },
  });
  assert.equal(r.status, '통과');
});

test('측정 출력 길이가 허용 오차를 조금이라도 넘으면 오류다', () => {
  const r = checkPitchPlan({
    ...base(),
    clip: { ...base().clip, outputDurationSec: 8.0010001 },
  });
  assert.ok(r.reasonCodes.includes('출력_길이_오차_초과'));
});

test('극단 배율 임계값 경계(고속/저속 정확히 일치)는 경고다', () => {
  const high = checkPitchPlan({ ...base(), speed: 1.75 });
  assert.deepEqual(high.reasonCodes, ['극단_배율']);
  const low = checkPitchPlan({ ...base(), speed: 1 / 1.75 });
  assert.deepEqual(low.reasonCodes, ['극단_배율']);
});

test('극단 배율 임계값 안쪽은 경고가 아니다', () => {
  const high = checkPitchPlan({ ...base(), speed: 1.74 });
  assert.equal(high.status, '통과');
  const low = checkPitchPlan({ ...base(), speed: 0.58 });
  assert.equal(low.status, '통과');
});

test('아주 작은 배율로 출력 길이가 무한대가 되면 명시적 오류다', () => {
  const r = checkPitchPlan({
    ...base(),
    speed: 1e-308,
    policy: { minSpeed: 1e-308, maxSpeed: 2, extremeSpeedThreshold: 1.75, lengthToleranceSec: 0.001 },
  });
  assert.equal(r.status, '오류');
  assert.equal(r.ok, false);
  assert.ok(r.reasonCodes.includes('출력_길이_오류'));
  assert.equal(r.outputDurationSec, null);
  assert.equal(r.outputSamples, null);
  assert.doesNotThrow(() => JSON.stringify(r));
});

test('아주 짧은 클립도 최소 1샘플로 계산된다', () => {
  const r = checkPitchPlan({
    ...base(),
    clip: { durationSec: 1e-9, sampleRate: 48000, channels: 1 },
  });
  assert.equal(r.outputSamples, 1);
  assert.ok(Number.isFinite(r.lengthErrorSec));
});

test('알 수 없는 추가 필드는 무시한다', () => {
  const r = checkPitchPlan({ ...base(), extra: 'x', clip: { ...base().clip, codec: 'aac' } });
  assert.equal(r.status, '통과');
});

test('공개 API 재수출(index.mjs)이 동일하게 동작한다', () => {
  assert.equal(audioIndex.checkPitchPlan, checkPitchPlan);
  assert.equal(audioIndex.validateInput, validateInput);
  assert.equal(audioIndex.runSamples, runSamples);
  assert.equal(audioIndex.SYNTHETIC_SAMPLES, SYNTHETIC_SAMPLES);
  assert.equal(audioIndex.DEFAULT_POLICY, DEFAULT_POLICY);
});

test('CLI 실행 시 합성 샘플 JSON을 출력하고 종료 코드 0이다', () => {
  const script = fileURLToPath(new URL('../../src/modules/monta-prep-pitchpreserve/scripts/audio/pitch-plan.mjs', import.meta.url));
  const out = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(out.status, 0);
  const parsed = JSON.parse(out.stdout);
  assert.equal(parsed.length, SYNTHETIC_SAMPLES.length);
  assert.equal(parsed[0].name, '정상');
  assert.equal(parsed[0].result.status, '통과');
});
