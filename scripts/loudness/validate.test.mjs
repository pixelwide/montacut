import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_POLICY,
  createNormalizationPlan,
  normalizePolicy,
  validateMeasurement,
  validateProfiles,
} from './index.mjs';

const measurement = () => ({
  integratedLufs: -14,
  shortTermMaxLufs: -11,
  momentaryMaxLufs: -10,
  truePeakDbtp: -2,
  lra: 8,
  silenceRatio: 0.05,
  shortTermLufs: [-15, -14, -14.2],
});

const profiles = () => [
  { name: 'YouTube', targetLufs: -14, toleranceLufs: 1, truePeakLimitDbtp: -1 },
];

test('measurement가 없으면 TypeError를 던진다', () => {
  assert.throws(() => validateMeasurement(undefined), /measurement는 객체/);
});

test('measurement가 배열이면 TypeError를 던진다', () => {
  assert.throws(() => validateMeasurement([]), /measurement는 객체/);
});

test('통합 라우드니스가 숫자가 아니면 TypeError를 던진다', () => {
  const m = measurement();
  m.integratedLufs = 'loud';
  assert.throws(() => validateMeasurement(m), /integratedLufs/);
});

test('통합 라우드니스가 NaN이면 TypeError를 던진다', () => {
  const m = measurement();
  m.integratedLufs = Number.NaN;
  assert.throws(() => validateMeasurement(m), /integratedLufs/);
});

test('LRA가 음수이면 RangeError를 던진다', () => {
  const m = measurement();
  m.lra = -1;
  assert.throws(() => validateMeasurement(m), /lra는 0 이상/);
});

test('무음 비율이 1을 넘으면 RangeError를 던진다', () => {
  const m = measurement();
  m.silenceRatio = 1.2;
  assert.throws(() => validateMeasurement(m), /silenceRatio/);
});

test('무음 비율이 음수이면 RangeError를 던진다', () => {
  const m = measurement();
  m.silenceRatio = -0.01;
  assert.throws(() => validateMeasurement(m), /silenceRatio/);
});

test('shortTermLufs가 배열이 아니면 TypeError를 던진다', () => {
  const m = measurement();
  m.shortTermLufs = -14;
  assert.throws(() => validateMeasurement(m), /shortTermLufs는 배열/);
});

test('shortTermLufs에 숫자/null이 아닌 값이 있으면 TypeError를 던진다', () => {
  const m = measurement();
  m.shortTermLufs = [-15, 'x'];
  assert.throws(() => validateMeasurement(m), /shortTermLufs\[1\]/);
});

test('shortTermLufs의 null 구간은 허용한다', () => {
  const m = measurement();
  m.shortTermLufs = [-15, null, -14];
  assert.doesNotThrow(() => validateMeasurement(m));
});

test('profiles가 비어 있으면 TypeError를 던진다', () => {
  assert.throws(() => validateProfiles([]), /하나 이상/);
});

test('profiles가 배열이 아니면 TypeError를 던진다', () => {
  assert.throws(() => validateProfiles({}), /하나 이상/);
});

test('프로필 이름이 비어 있으면 TypeError를 던진다', () => {
  assert.throws(
    () => validateProfiles([{ name: '  ', targetLufs: -14, toleranceLufs: 1, truePeakLimitDbtp: -1 }]),
    /name은 비어 있지 않은/,
  );
});

test('프로필 허용 오차가 음수이면 RangeError를 던진다', () => {
  assert.throws(
    () => validateProfiles([{ name: 'A', targetLufs: -14, toleranceLufs: -1, truePeakLimitDbtp: -1 }]),
    /toleranceLufs는 0 이상/,
  );
});

test('프로필 목표 LUFS가 유한 숫자가 아니면 TypeError를 던진다', () => {
  assert.throws(
    () => validateProfiles([{ name: 'A', targetLufs: Infinity, toleranceLufs: 1, truePeakLimitDbtp: -1 }]),
    /targetLufs/,
  );
});

test('중복된 프로필 이름은 RangeError를 던진다', () => {
  assert.throws(
    () => validateProfiles([
      { name: 'YouTube', targetLufs: -14, toleranceLufs: 1, truePeakLimitDbtp: -1 },
      { name: 'YouTube', targetLufs: -12, toleranceLufs: 1, truePeakLimitDbtp: -1 },
    ]),
    /중복된 플랫폼/,
  );
});

test('정책을 생략하면 기본 정책을 사용한다', () => {
  const policy = normalizePolicy();
  assert.deepEqual(policy, { ...DEFAULT_POLICY });
});

test('정책 일부만 지정하면 나머지는 기본값으로 채운다', () => {
  const policy = normalizePolicy({ limiterAllowed: false, maxGainAdjustmentDb: 6 });
  assert.equal(policy.limiterAllowed, false);
  assert.equal(policy.maxGainAdjustmentDb, 6);
  assert.equal(policy.minLraWarn, DEFAULT_POLICY.minLraWarn);
});

test('정책이 객체가 아니면 TypeError를 던진다', () => {
  assert.throws(() => normalizePolicy(null), /policy는 객체/);
  assert.throws(() => normalizePolicy([]), /policy는 객체/);
});

test('최대 게인 조정량이 음수이면 RangeError를 던진다', () => {
  assert.throws(() => normalizePolicy({ maxGainAdjustmentDb: -1 }), /maxGainAdjustmentDb/);
});

test('리미터 허용이 불리언이 아니면 TypeError를 던진다', () => {
  assert.throws(() => normalizePolicy({ limiterAllowed: 'yes' }), /limiterAllowed/);
});

test('무음 비율 경고 기준이 범위를 벗어나면 RangeError를 던진다', () => {
  assert.throws(() => normalizePolicy({ silenceRatioWarn: 1.5 }), /silenceRatioWarn/);
});

test('최대 LRA 경고 기준이 최소 기준보다 작으면 RangeError를 던진다', () => {
  assert.throws(() => normalizePolicy({ minLraWarn: 10, maxLraWarn: 5 }), /maxLraWarn/);
});

test('구간 점프 기준이 0 이하이면 RangeError를 던진다', () => {
  assert.throws(() => normalizePolicy({ jumpThresholdDb: 0 }), /jumpThresholdDb/);
});

test('노이즈 플로어 기준이 음수이면 RangeError를 던진다', () => {
  assert.throws(() => normalizePolicy({ noiseFloorRiseWarnDb: -0.1 }), /noiseFloorRiseWarnDb/);
});

test('createNormalizationPlan은 잘못된 measurement를 검증한다', () => {
  assert.throws(
    () => createNormalizationPlan({ measurement: { ...measurement(), truePeakDbtp: NaN }, profiles: profiles() }),
    /truePeakDbtp/,
  );
});
