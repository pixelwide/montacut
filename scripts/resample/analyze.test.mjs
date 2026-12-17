import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ACTIONS,
  REASONS,
  computeOutputLength,
  detectBroadcastMismatch,
  evaluateClip,
  evaluatePlan,
  formatRateLabel,
  gcd,
  simplifyRatio,
} from './index.mjs';

function makeClip(overrides = {}) {
  return {
    id: 'test-clip',
    label: '테스트 클립',
    category: 'sfx',
    sourceSampleRate: 48000,
    sourceChannels: 1,
    sourceBitDepth: 16,
    lengthSamples: 48000,
    timelineSampleRate: 48000,
    targetBitDepth: 16,
    ...overrides,
  };
}

test('gcd 는 최대공약수를 계산한다', () => {
  assert.equal(gcd(44100, 48000), 300);
  assert.equal(gcd(96000, 48000), 48000);
  assert.equal(gcd(7, 13), 1);
});

test('simplifyRatio 는 44.1k→48k 를 160:147 비정수비로 분류한다', () => {
  const info = simplifyRatio(44100, 48000);
  assert.equal(info.numerator, 160);
  assert.equal(info.denominator, 147);
  assert.equal(info.label, '160:147');
  assert.equal(info.kind, 'fractional');
  assert.equal(info.integerRatio, false);
  assert.equal(info.isUpsample, true);
  assert.equal(info.isDownsample, false);
  assert.ok(Math.abs(info.ratio - 48000 / 44100) < 1e-12);
});

test('simplifyRatio 는 48k→44.1k 를 147:160 비정수비 다운샘플로 분류한다', () => {
  const info = simplifyRatio(48000, 44100);
  assert.equal(info.label, '147:160');
  assert.equal(info.kind, 'fractional');
  assert.equal(info.isDownsample, true);
  assert.equal(info.isUpsample, false);
});

test('simplifyRatio 는 동일 샘플레이트를 identical 로 분류한다', () => {
  const info = simplifyRatio(48000, 48000);
  assert.equal(info.kind, 'identical');
  assert.equal(info.label, '1:1');
  assert.equal(info.integerRatio, true);
  assert.equal(info.isUpsample, false);
  assert.equal(info.isDownsample, false);
});

test('simplifyRatio 는 44.1k→88.2k 를 정수비 업샘플로 분류한다', () => {
  const info = simplifyRatio(44100, 88200);
  assert.equal(info.label, '2:1');
  assert.equal(info.kind, 'integer-up');
  assert.equal(info.integerRatio, true);
  assert.equal(info.isUpsample, true);
});

test('simplifyRatio 는 96k→48k 를 정수비 다운샘플로 분류한다', () => {
  const info = simplifyRatio(96000, 48000);
  assert.equal(info.label, '1:2');
  assert.equal(info.kind, 'integer-down');
  assert.equal(info.integerRatio, true);
  assert.equal(info.isDownsample, true);
});

test('simplifyRatio 는 48k→32k 를 2:3 비정수비로 분류한다', () => {
  const info = simplifyRatio(48000, 32000);
  assert.equal(info.label, '2:3');
  assert.equal(info.kind, 'fractional');
  assert.equal(info.integerRatio, false);
});

test('simplifyRatio 는 잘못된 샘플레이트에 예외를 던진다', () => {
  assert.throws(() => simplifyRatio(0, 48000), /양의 정수/);
  assert.throws(() => simplifyRatio(44100, -1), /양의 정수/);
  assert.throws(() => simplifyRatio(44100.5, 48000), /양의 정수/);
});

test('computeOutputLength 는 정확한 비율의 출력 샘플 수를 계산한다', () => {
  const out = computeOutputLength(44100, 48000, 441000);
  assert.equal(out.expectedOutputSamples, 480000);
  assert.equal(out.exactOutputSamples, 480000);
  assert.equal(out.lengthErrorSamples, 0);
  assert.equal(out.lengthErrorMs, 0);
  assert.equal(out.sourceDurationMs, 10000);
  assert.equal(out.outputDurationMs, 10000);
  assert.equal(out.durationDeltaMs, 0);
});

test('computeOutputLength 는 반올림 길이 오차를 ms 단위로 계산한다', () => {
  const out = computeOutputLength(44100, 48000, 441130);
  assert.equal(out.expectedOutputSamples, 480141);
  assert.ok(Math.abs(out.exactOutputSamples - 480141.4965986) < 1e-6);
  assert.ok(Math.abs(out.lengthErrorSamples - 0.4965986) < 1e-6);
  assert.ok(Math.abs(out.lengthErrorMs - 0.0103458) < 1e-6);
});

test('computeOutputLength 는 96k→48k 다운샘플 출력 샘플 수를 계산한다', () => {
  const out = computeOutputLength(96000, 48000, 960000);
  assert.equal(out.expectedOutputSamples, 480000);
  assert.equal(out.lengthErrorMs, 0);
});

test('computeOutputLength 는 잘못된 길이 샘플 수에 예외를 던진다', () => {
  assert.throws(() => computeOutputLength(48000, 48000, 0), /양의 정수/);
  assert.throws(() => computeOutputLength(48000, 48000, 1.5), /양의 정수/);
});

test('detectBroadcastMismatch 는 44.1k↔48k 를 방송 규격 불일치로 판정한다', () => {
  const up = detectBroadcastMismatch(44100, 48000, [44100, 48000]);
  assert.ok(up);
  assert.equal(up.transition, '44.1kHz→48kHz');
  const down = detectBroadcastMismatch(48000, 44100, [44100, 48000]);
  assert.ok(down);
  assert.equal(down.transition, '48kHz→44.1kHz');
});

test('detectBroadcastMismatch 는 동일 규격과 44.1k→88.2k 를 불일치로 보지 않는다', () => {
  assert.equal(detectBroadcastMismatch(48000, 48000, [44100, 48000]), null);
  assert.equal(detectBroadcastMismatch(44100, 88200, [44100, 48000]), null);
});

test('formatRateLabel 은 샘플레이트를 읽기 쉬운 문자열로 만든다', () => {
  assert.equal(formatRateLabel(44100), '44.1kHz');
  assert.equal(formatRateLabel(48000), '48kHz');
  assert.equal(formatRateLabel(22050), '22050Hz');
  assert.equal(formatRateLabel(0), '0Hz');
});

test('동일 규격 16bit 클립은 정상이며 변환 불필요 조치를 받는다', () => {
  const result = evaluateClip(makeClip());
  assert.equal(result.grade, 'normal');
  assert.equal(result.gradeLabel, '정상');
  assert.equal(result.ditherRequired, false);
  assert.ok(result.reasonCodes.includes(REASONS.IDENTICAL_RATE.code));
  assert.deepEqual(result.actions, [ACTIONS.NO_CONVERSION]);
  assert.equal(result.ratioKind, 'identical');
});

test('동일 샘플레이트 24→16bit 클립은 디더 필요 주의 판정을 받는다', () => {
  const result = evaluateClip(makeClip({ sourceBitDepth: 24, targetBitDepth: 16 }));
  assert.equal(result.grade, 'warning');
  assert.equal(result.gradeLabel, '주의');
  assert.equal(result.bitDepthReduction, true);
  assert.equal(result.ditherRequired, true);
  assert.ok(result.reasonCodes.includes(REASONS.DITHER_REQUIRED.code));
  assert.deepEqual(result.actions, [ACTIONS.DITHER]);
});

test('디더 규칙을 끄면 24→16bit 축소도 디더 조치 없이 정상 처리된다', () => {
  const result = evaluateClip(
    makeClip({ sourceBitDepth: 24, targetBitDepth: 16 }),
    { dither: { enabled: false } },
  );
  assert.equal(result.grade, 'normal');
  assert.equal(result.bitDepthReduction, true);
  assert.equal(result.ditherRequired, false);
  assert.ok(!result.reasonCodes.includes(REASONS.DITHER_REQUIRED.code));
  assert.deepEqual(result.actions, [ACTIONS.NO_CONVERSION]);
});

test('대상 비트심도가 원본과 같으면 디더가 필요 없다', () => {
  const result = evaluateClip(makeClip({ sourceBitDepth: 24, targetBitDepth: 24 }));
  assert.equal(result.grade, 'normal');
  assert.equal(result.ditherRequired, false);
  assert.ok(!result.reasonCodes.includes(REASONS.DITHER_REQUIRED.code));
});

test('44.1k 대사 24→48k 16bit 는 방송 불일치·업샘플·비정수비·디더 주의 판정이다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'dialogue',
      sourceSampleRate: 44100,
      timelineSampleRate: 48000,
      sourceBitDepth: 24,
      targetBitDepth: 16,
      lengthSamples: 441000,
    }),
  );
  assert.equal(result.grade, 'warning');
  assert.equal(result.broadcastMismatch, true);
  assert.equal(result.broadcastTransition, '44.1kHz→48kHz');
  assert.equal(result.ratioKind, 'fractional');
  assert.equal(result.integerRatio, false);
  assert.equal(result.isUpsample, true);
  assert.equal(result.expectedOutputSamples, 480000);
  assert.equal(result.highQualityRequired, true);
  for (const code of [
    REASONS.FRACTIONAL_RATIO.code,
    REASONS.UPSAMPLE_NO_GAIN.code,
    REASONS.BROADCAST_MISMATCH.code,
    REASONS.DITHER_REQUIRED.code,
    REASONS.HIGH_QUALITY_REQUIRED.code,
  ]) {
    assert.ok(result.reasonCodes.includes(code), `누락된 사유 코드: ${code}`);
  }
  assert.deepEqual(result.actions, [
    ACTIONS.HIGH_QUALITY_RESAMPLE,
    ACTIONS.DITHER,
  ]);
});

test('48k→44.1k 클립은 다운샘플로 분류되고 업샘플 사유가 없다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'music',
      sourceSampleRate: 48000,
      timelineSampleRate: 44100,
      lengthSamples: 480000,
    }),
  );
  assert.equal(result.isDownsample, true);
  assert.equal(result.isUpsample, false);
  assert.equal(result.broadcastMismatch, true);
  assert.ok(result.reasonCodes.includes(REASONS.DOWNSAMPLE.code));
  assert.ok(!result.reasonCodes.includes(REASONS.UPSAMPLE_NO_GAIN.code));
  assert.equal(result.grade, 'warning');
});

test('44.1k→88.2k 정수비 업샘플은 업샘플 무의미 주의 판정이다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'music',
      sourceSampleRate: 44100,
      timelineSampleRate: 88200,
      lengthSamples: 441000,
    }),
  );
  assert.equal(result.ratioKind, 'integer-up');
  assert.equal(result.integerRatio, true);
  assert.equal(result.broadcastMismatch, false);
  assert.equal(result.isUpsample, true);
  assert.equal(result.grade, 'warning');
  assert.ok(result.reasonCodes.includes(REASONS.UPSAMPLE_NO_GAIN.code));
  assert.deepEqual(result.actions, [ACTIONS.HIGH_QUALITY_RESAMPLE]);
});

test('효과음 96k→48k 16bit 정수비 다운샘플은 정상 판정이다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'sfx',
      sourceSampleRate: 96000,
      timelineSampleRate: 48000,
      lengthSamples: 960000,
    }),
  );
  assert.equal(result.grade, 'normal');
  assert.equal(result.ratioKind, 'integer-down');
  assert.equal(result.highQualityRequired, false);
  assert.equal(result.ditherRequired, false);
  assert.ok(result.reasonCodes.includes(REASONS.INTEGER_RATIO.code));
  assert.ok(result.reasonCodes.includes(REASONS.DOWNSAMPLE.code));
  assert.deepEqual(result.actions, [ACTIONS.INTEGER_RESAMPLE]);
});

test('효과음 96k→48k 24→16bit 는 디더 주의와 정수비 리샘플 조치를 받는다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'sfx',
      sourceSampleRate: 96000,
      timelineSampleRate: 48000,
      sourceBitDepth: 24,
      targetBitDepth: 16,
      lengthSamples: 960000,
    }),
  );
  assert.equal(result.grade, 'warning');
  assert.equal(result.highQualityRequired, false);
  assert.deepEqual(result.actions, [
    ACTIONS.INTEGER_RESAMPLE,
    ACTIONS.DITHER,
  ]);
});

test('허용 비율을 초과하면 차단되고 원본 재요청 조치를 받는다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'dialogue',
      sourceSampleRate: 8000,
      timelineSampleRate: 96000,
      lengthSamples: 80000,
    }),
  );
  assert.equal(result.grade, 'blocked');
  assert.equal(result.gradeLabel, '차단');
  assert.equal(result.ratio, 12);
  assert.ok(result.reasonCodes.includes(REASONS.RATIO_OUT_OF_RANGE.code));
  assert.deepEqual(result.actions, [ACTIONS.REQUEST_SOURCE]);
});

test('허용 비율 하한 0.25 경계는 차단하지 않는다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'sfx',
      sourceSampleRate: 192000,
      timelineSampleRate: 48000,
      lengthSamples: 1920000,
    }),
  );
  assert.equal(result.ratio, 0.25);
  assert.ok(!result.reasonCodes.includes(REASONS.RATIO_OUT_OF_RANGE.code));
  assert.equal(result.grade, 'normal');
});

test('허용 비율 상한 4 경계는 차단하지 않는다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'sfx',
      sourceSampleRate: 12000,
      timelineSampleRate: 48000,
      lengthSamples: 120000,
    }),
  );
  assert.equal(result.ratio, 4);
  assert.ok(!result.reasonCodes.includes(REASONS.RATIO_OUT_OF_RANGE.code));
  assert.equal(result.grade, 'warning');
});

test('규칙 상한을 낮추면 비율 초과로 차단된다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'sfx',
      sourceSampleRate: 44100,
      timelineSampleRate: 96000,
      lengthSamples: 441000,
    }),
    { allowedRatio: { min: 0.25, max: 2 } },
  );
  assert.equal(result.grade, 'blocked');
  assert.ok(result.reasonCodes.includes(REASONS.RATIO_OUT_OF_RANGE.code));
});

test('최대 길이 오차를 초과하면 차단된다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'dialogue',
      sourceSampleRate: 44100,
      timelineSampleRate: 48000,
      sourceBitDepth: 24,
      targetBitDepth: 16,
      lengthSamples: 441130,
    }),
    { maxLengthErrorMs: 0.005 },
  );
  assert.equal(result.grade, 'blocked');
  assert.equal(result.expectedOutputSamples, 480141);
  assert.ok(result.reasonCodes.includes(REASONS.LENGTH_ERROR_EXCEEDED.code));
  assert.deepEqual(result.actions, [ACTIONS.REQUEST_SOURCE]);
});

test('최대 길이 오차가 충분히 크면 같은 클립이 차단되지 않는다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'dialogue',
      sourceSampleRate: 44100,
      timelineSampleRate: 48000,
      lengthSamples: 441130,
    }),
    { maxLengthErrorMs: 0.5 },
  );
  assert.notEqual(result.grade, 'blocked');
  assert.ok(!result.reasonCodes.includes(REASONS.LENGTH_ERROR_EXCEEDED.code));
});

test('대사·음악 카테고리 변환은 고품질 리샘플 필요 조건이 된다', () => {
  const dialogue = evaluateClip(
    makeClip({
      category: 'dialogue',
      sourceSampleRate: 48000,
      timelineSampleRate: 96000,
      lengthSamples: 48000,
    }),
  );
  assert.equal(dialogue.highQualityRequired, true);
  assert.ok(dialogue.highQualityReasons.some((r) => r.includes('대사 카테고리')));
  assert.ok(dialogue.reasonCodes.includes(REASONS.HIGH_QUALITY_REQUIRED.code));

  const sfx = evaluateClip(
    makeClip({
      category: 'sfx',
      sourceSampleRate: 96000,
      timelineSampleRate: 48000,
      lengthSamples: 96000,
    }),
  );
  assert.equal(sfx.highQualityRequired, false);
});

test('고품질 조건을 모두 끄면 고품질 필요 사유가 사라진다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'sfx',
      sourceSampleRate: 44100,
      timelineSampleRate: 48000,
      lengthSamples: 441000,
    }),
    {
      highQuality: {
        categories: [],
        onFractionalRatio: false,
        onBroadcastMismatch: false,
        onUpsample: false,
        minSourceSampleRate: 8000,
      },
    },
  );
  assert.equal(result.highQualityRequired, false);
  assert.ok(!result.reasonCodes.includes(REASONS.HIGH_QUALITY_REQUIRED.code));
  assert.ok(!result.reasonCodes.includes(REASONS.LOW_SOURCE_RATE.code));
  assert.ok(result.reasonCodes.includes(REASONS.FRACTIONAL_RATIO.code));
  assert.deepEqual(result.actions, [ACTIONS.HIGH_QUALITY_RESAMPLE]);
});

test('저해상도 원본은 변환 시 저해상도원본 사유를 추가한다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'sfx',
      sourceSampleRate: 22050,
      timelineSampleRate: 48000,
      lengthSamples: 220500,
    }),
  );
  assert.ok(result.reasonCodes.includes(REASONS.LOW_SOURCE_RATE.code));
  assert.equal(result.grade, 'warning');
});

test('minSourceSampleRate 를 낮추면 저해상도원본 사유가 사라진다', () => {
  const result = evaluateClip(
    makeClip({
      category: 'sfx',
      sourceSampleRate: 22050,
      timelineSampleRate: 48000,
      lengthSamples: 220500,
    }),
    { highQuality: { minSourceSampleRate: 16000 } },
  );
  assert.ok(!result.reasonCodes.includes(REASONS.LOW_SOURCE_RATE.code));
});

test('원본 샘플레이트가 0이면 입력오류로 차단된다', () => {
  const result = evaluateClip(makeClip({ sourceSampleRate: 0 }));
  assert.equal(result.grade, 'blocked');
  assert.deepEqual(result.reasonCodes, [REASONS.INVALID_INPUT.code]);
  assert.deepEqual(result.actions, [ACTIONS.REQUEST_SOURCE]);
  assert.equal(result.expectedOutputSamples, null);
  assert.equal(result.ratio, null);
});

test('길이 샘플 수가 0이면 입력오류로 차단된다', () => {
  const result = evaluateClip(makeClip({ lengthSamples: 0 }));
  assert.equal(result.grade, 'blocked');
  assert.ok(result.reasonCodes.includes(REASONS.INVALID_INPUT.code));
});

test('알 수 없는 카테고리는 입력오류로 차단된다', () => {
  const result = evaluateClip(makeClip({ category: 'ambient' }));
  assert.equal(result.grade, 'blocked');
  assert.ok(result.reasonCodes.includes(REASONS.INVALID_INPUT.code));
});

test('id 가 없는 클립은 대체 id 로 차단된다', () => {
  const clip = makeClip();
  delete clip.id;
  const result = evaluateClip(clip);
  assert.equal(result.grade, 'blocked');
  assert.equal(result.id, 'clip-1');
  assert.ok(result.reasonCodes.includes(REASONS.INVALID_INPUT.code));
});

test('클립 항목이 객체가 아니면 입력오류로 차단된다', () => {
  const result = evaluateClip('not-a-clip');
  assert.equal(result.grade, 'blocked');
  assert.equal(result.id, 'clip-1');
  assert.ok(result.reasonCodes.includes(REASONS.INVALID_INPUT.code));
});

test('클립 targetBitDepth 가 규칙보다 우선한다', () => {
  const result = evaluateClip(
    makeClip({ sourceBitDepth: 24, targetBitDepth: 24 }),
    { targetBitDepth: 16 },
  );
  assert.equal(result.timeline.bitDepth, 24);
  assert.equal(result.ditherRequired, false);
  assert.equal(result.grade, 'normal');
});

test('클립에 targetBitDepth 가 없으면 규칙 targetBitDepth 를 사용한다', () => {
  const clip = makeClip({ sourceBitDepth: 24 });
  delete clip.targetBitDepth;
  const result = evaluateClip(clip, { targetBitDepth: 16 });
  assert.equal(result.timeline.bitDepth, 16);
  assert.equal(result.ditherRequired, true);
  assert.equal(result.grade, 'warning');
});

test('클립에 timelineSampleRate 가 없으면 규칙 timeline.sampleRate 를 사용한다', () => {
  const clip = makeClip({ sourceSampleRate: 48000 });
  delete clip.timelineSampleRate;
  const result = evaluateClip(clip, {
    timeline: { sampleRate: 44100, bitDepth: 16, channels: 2 },
  });
  assert.equal(result.timeline.sampleRate, 44100);
  assert.equal(result.ratioKind, 'fractional');
});

test('evaluatePlan 은 클립 목록이 아니면 예외를 던진다', () => {
  assert.throws(() => evaluatePlan(null), /배열/);
  assert.throws(() => evaluatePlan({}), /배열/);
});

test('evaluatePlan 은 등급별 건수와 사유·조치 집계를 만든다', () => {
  const clips = [
    makeClip({ id: 'a' }),
    makeClip({ id: 'b', sourceBitDepth: 24 }),
    makeClip({ id: 'c', sourceSampleRate: 8000, timelineSampleRate: 96000 }),
  ];
  const plan = evaluatePlan(clips);
  assert.equal(plan.summary.total, 3);
  assert.deepEqual(plan.summary.counts, { normal: 1, warning: 1, blocked: 1 });
  assert.deepEqual(plan.summary.normalIds, ['a']);
  assert.deepEqual(plan.summary.warningIds, ['b']);
  assert.deepEqual(plan.summary.blockedIds, ['c']);
  assert.equal(plan.summary.reasonCounts[REASONS.DITHER_REQUIRED.code], 1);
  assert.equal(plan.summary.reasonCounts[REASONS.RATIO_OUT_OF_RANGE.code], 1);
  assert.equal(plan.summary.actionCounts[ACTIONS.REQUEST_SOURCE], 1);
});

test('evaluatePlan 은 입력 클립과 규칙을 변경하지 않는다', () => {
  const clips = [
    makeClip({ id: 'a', sourceBitDepth: 24 }),
    makeClip({ id: 'b', sourceSampleRate: 44100 }),
  ];
  const rules = { maxLengthErrorMs: 0.2, highQuality: { categories: ['dialogue'] } };
  const clipsBefore = structuredClone(clips);
  const rulesBefore = structuredClone(rules);
  evaluatePlan(clips, rules);
  assert.deepEqual(clips, clipsBefore);
  assert.deepEqual(rules, rulesBefore);
});

test('evaluatePlan 은 같은 입력에 대해 결정적인 결과를 낸다', () => {
  const clips = [makeClip({ id: 'a' }), makeClip({ id: 'b', sourceBitDepth: 24 })];
  const first = evaluatePlan(clips, { maxLengthErrorMs: 0.01 });
  const second = evaluatePlan(clips, { maxLengthErrorMs: 0.01 });
  assert.deepEqual(first, second);
});
