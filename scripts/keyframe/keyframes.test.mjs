import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateCase,
  normalizeKeyframes,
  sampleKeyframes,
  solveCubicBezier,
} from './index.mjs';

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

const simpleKeys = [
  { time: 0, value: 0, easing: 'linear' },
  { time: 2, value: 10, easing: 'linear' },
];

test('선형 구간 중간값과 적용 구간·이징 메타데이터를 계산한다', () => {
  const result = sampleKeyframes(simpleKeys, [1]);
  const sample = result.samples[0];
  assertClose(sample.value, 5);
  assertClose(sample.rawValue, 5);
  assert.equal(sample.clamped, false);
  assert.equal(sample.extrapolated, false);
  assert.equal(sample.segment.kind, 'interpolate');
  assert.equal(sample.segment.fromTime, 0);
  assert.equal(sample.segment.toTime, 2);
  assert.equal(sample.segment.fromKeyIndex, 0);
  assert.equal(sample.segment.toKeyIndex, 1);
  assert.equal(sample.segment.easing.type, 'linear');
  assertClose(sample.segment.progress, 0.5);
});

test('정확히 키 시각이면 해당 키 값을 반환하고 key 구간으로 표시한다', () => {
  const result = sampleKeyframes(simpleKeys, [0, 2]);
  assert.equal(result.samples[0].value, 0);
  assert.equal(result.samples[0].segment.kind, 'key');
  assert.equal(result.samples[1].value, 10);
  assert.equal(result.samples[1].segment.kind, 'key');
  assert.equal(result.samples[1].extrapolated, false);
});

test('hold 이징은 다음 키 직전까지 시작 값을 유지한다', () => {
  const keys = [
    { time: 0, value: 0, easing: 'hold' },
    { time: 2, value: 10, easing: 'linear' },
  ];
  const result = sampleKeyframes(keys, [0, 0.5, 1.5, 1.999, 2]);
  assert.deepEqual(
    result.samples.map((sample) => sample.value),
    [0, 0, 0, 0, 10],
  );
  assert.equal(result.samples[1].segment.easing.type, 'hold');
  assert.equal(result.samples[1].segment.progress, 0);
  assert.equal(result.samples[4].segment.kind, 'key');
  assert.equal(result.samples[4].value, 10);
});

test('ease-in-out 구간은 2차 곡선 수식으로 계산한다', () => {
  const keys = [
    { time: 0, value: 0, easing: 'ease-in-out' },
    { time: 2, value: 10, easing: 'linear' },
  ];
  const result = sampleKeyframes(keys, [0.5, 1, 1.5]);
  assertClose(result.samples[0].value, 1.25);
  assertClose(result.samples[1].value, 5);
  assertClose(result.samples[2].value, 8.75);
});

test('cubic-bezier 구간은 solveCubicBezier 결과와 일치한다', () => {
  const keys = [
    {
      time: 0,
      value: 0,
      easing: { type: 'cubic-bezier', points: [0.25, 0.1, 0.25, 1] },
    },
    { time: 1, value: 100, easing: 'linear' },
  ];
  const result = sampleKeyframes(keys, [0.5]);
  const expected = solveCubicBezier(0.25, 0.1, 0.25, 1, 0.5) * 100;
  assertClose(result.samples[0].value, expected, 1e-7);
  assert.equal(result.samples[0].segment.easing.type, 'cubic-bezier');
});

test('첫 키 이전 시각은 첫 키 값을 hold로 고정하고 경고한다', () => {
  const keys = [
    { time: 1, value: 0.25, easing: 'ease-out' },
    { time: 2, value: 0.75, easing: 'ease-in' },
  ];
  const result = sampleKeyframes(keys, [0, 0.5, 1], { range: { min: 0, max: 1 } });
  for (const sample of result.samples) {
    assert.equal(sample.value, 0.25);
  }
  assert.equal(result.samples[0].extrapolated, true);
  assert.equal(result.samples[0].segment.kind, 'before');
  assert.equal(result.samples[0].segment.easing.type, 'hold');
  assert.equal(result.samples[0].warnings[0].code, 'EXTRAPOLATION_BEFORE');
  assert.equal(result.samples[2].extrapolated, false);
  assert.equal(result.samples[2].segment.kind, 'key');
  assert.match(result.samples[0].warnings[0].message, /첫 키프레임 이전/);
});

test('마지막 키 이후 시각은 마지막 키 값을 hold로 고정하고 경고한다', () => {
  const keys = [
    { time: 1, value: 0.25, easing: 'linear' },
    { time: 2, value: 0.75, easing: 'linear' },
  ];
  const result = sampleKeyframes(keys, [2, 2.5, 3], { range: { min: 0, max: 1 } });
  assert.equal(result.samples[0].value, 0.75);
  assert.equal(result.samples[0].extrapolated, false);
  assert.equal(result.samples[1].value, 0.75);
  assert.equal(result.samples[1].extrapolated, true);
  assert.equal(result.samples[1].segment.kind, 'after');
  assert.equal(result.samples[1].warnings[0].code, 'EXTRAPOLATION_AFTER');
  assert.equal(result.samples[2].value, 0.75);
});

test('허용 범위를 넘는 계산값은 클램프하고 경고한다', () => {
  const keys = [
    { time: 0, value: 0, easing: 'linear' },
    { time: 1, value: 2, easing: 'linear' },
  ];
  const result = sampleKeyframes(keys, [0.75, 1], { range: { min: 0, max: 1 } });
  assert.equal(result.samples[0].rawValue, 1.5);
  assert.equal(result.samples[0].value, 1);
  assert.equal(result.samples[0].clamped, true);
  assert.equal(result.samples[0].warnings[0].code, 'VALUE_CLAMPED');
  assert.equal(result.samples[0].warnings[0].min, 0);
  assert.equal(result.samples[0].warnings[0].max, 1);
  assert.equal(result.samples[1].value, 1);
  assert.equal(result.samples[1].clamped, true);
  assert.equal(result.summary.clampedCount, 2);
});

test('허용 범위 아래로 벗어난 값도 최솟값으로 클램프한다', () => {
  const keys = [
    { time: 0, value: -2, easing: 'linear' },
    { time: 1, value: 0, easing: 'linear' },
  ];
  const result = sampleKeyframes(keys, [0.25], { range: { min: 0, max: 1 } });
  assert.equal(result.samples[0].rawValue, -1.5);
  assert.equal(result.samples[0].value, 0);
  assert.equal(result.samples[0].clamped, true);
  assert.equal(result.samples[0].warnings[0].code, 'VALUE_CLAMPED');
});

test('범위 안의 값은 클램프하지 않고 경고도 없다', () => {
  const result = sampleKeyframes(simpleKeys, [0.5, 1, 1.5], {
    range: { min: 0, max: 10 },
  });
  assert.ok(result.samples.every((sample) => sample.clamped === false));
  assert.equal(result.warnings.length, 0);
});

test('범위를 생략하면 클램프하지 않는다', () => {
  const result = sampleKeyframes(simpleKeys, [1]);
  assert.equal(result.range, null);
  assert.equal(result.samples[0].value, 5);
  assert.equal(result.samples[0].clamped, false);
});

test('잘못된 cubic-bezier 제어점은 경고 후 선형으로 대체한다', () => {
  const keys = [
    {
      time: 0,
      value: 0,
      easing: { type: 'cubic-bezier', points: [1.5, 0, 0.5, 1] },
    },
    { time: 1, value: 10, easing: 'linear' },
  ];
  const result = sampleKeyframes(keys, [0.5]);
  assert.equal(result.samples[0].value, 5);
  assert.equal(result.keys[0].easing.type, 'linear');
  assert.equal(result.keys[0].easing.fallback, true);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0].code, 'INVALID_BEZIER_CONTROL_POINT');
  assert.equal(result.warnings[0].keyIndex, 0);
  assert.equal(result.warnings[0].keyTime, 0);
  assert.match(result.warnings[0].message, /선형 보간으로 대체/);
});

test('같은 시각 중복 키는 뒤에 입력된 키를 우선 적용하고 경고한다', () => {
  const keys = [
    { time: 0, value: 0, easing: 'linear' },
    { time: 1, value: 10, easing: 'linear' },
    { time: 1, value: 20, easing: 'linear' },
    { time: 2, value: 30, easing: 'linear' },
  ];
  const result = sampleKeyframes(keys, [0.5, 1, 1.5]);
  assert.deepEqual(result.keys.map((key) => key.sourceIndex), [0, 2, 3]);
  assert.deepEqual(result.keys.map((key) => key.time), [0, 1, 2]);
  assert.deepEqual(result.keys.map((key) => key.value), [0, 20, 30]);
  assert.equal(result.samples[0].value, 10);
  assert.equal(result.samples[1].value, 20);
  assert.equal(result.samples[2].value, 25);
  const warning = result.warnings.find((item) => item.code === 'DUPLICATE_KEY_TIME');
  assert.ok(warning);
  assert.equal(warning.time, 1);
  assert.equal(warning.keptSourceIndex, 2);
  assert.deepEqual(warning.droppedSourceIndexes, [1]);
  assert.match(warning.message, /뒤에 입력된 키를 우선/);
  assert.equal(result.summary.duplicateKeyCount, 1);
});

test('같은 시각 키가 3개면 마지막 키만 남기고 경고는 한 번만 낸다', () => {
  const keys = [
    { time: 1, value: 1 },
    { time: 1, value: 2 },
    { time: 1, value: 3 },
  ];
  const { keys: normalized, warnings } = normalizeKeyframes(keys);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].value, 3);
  assert.equal(normalized[0].sourceIndex, 2);
  assert.equal(warnings.filter((warning) => warning.code === 'DUPLICATE_KEY_TIME').length, 1);
  assert.deepEqual(warnings[0].droppedSourceIndexes, [0, 1]);
});

test('allowDuplicateKeys=false이면 키 간격 0을 ZERO_INTERVAL 오류로 거부한다', () => {
  const keys = [
    { time: 0, value: 0 },
    { time: 1, value: 1 },
    { time: 1, value: 2 },
  ];
  expectCode(
    () => normalizeKeyframes(keys, { allowDuplicateKeys: false }),
    'ZERO_INTERVAL',
  );
  expectCode(
    () => sampleKeyframes(keys, [0.5], { allowDuplicateKeys: false }),
    'ZERO_INTERVAL',
  );
});

test('키프레임을 시각 오름차순으로 안정 정렬한다', () => {
  const keys = [
    { time: 2, value: 20 },
    { time: 0, value: 0 },
    { time: 1, value: 10 },
  ];
  const { keys: normalized } = normalizeKeyframes(keys);
  assert.deepEqual(normalized.map((key) => key.time), [0, 1, 2]);
  assert.deepEqual(normalized.map((key) => key.sourceIndex), [1, 2, 0]);
  const result = sampleKeyframes(keys, [0.5, 1.5]);
  assert.equal(result.samples[0].value, 5);
  assert.equal(result.samples[1].value, 15);
  assert.equal(result.samples[1].segment.fromKeyIndex, 2);
  assert.equal(result.samples[1].segment.toKeyIndex, 0);
});

test('키가 하나뿐이면 모든 시각에서 그 값을 유지한다', () => {
  const result = sampleKeyframes([{ time: 1, value: 7 }], [0, 1, 2]);
  assert.deepEqual(result.samples.map((sample) => sample.value), [7, 7, 7]);
  assert.equal(result.samples[0].extrapolated, true);
  assert.equal(result.samples[0].segment.kind, 'before');
  assert.equal(result.samples[1].segment.kind, 'key');
  assert.equal(result.samples[2].extrapolated, true);
  assert.equal(result.samples[2].segment.kind, 'after');
  assert.equal(result.warnings.filter((w) => w.code === 'EXTRAPOLATION_BEFORE').length, 1);
  assert.equal(result.warnings.filter((w) => w.code === 'EXTRAPOLATION_AFTER').length, 1);
});

test('easing을 생략한 키는 linear로 동작한다', () => {
  const result = sampleKeyframes([
    { time: 0, value: 0 },
    { time: 2, value: 4 },
  ], [1]);
  assert.equal(result.keys[0].easing.type, 'linear');
  assert.equal(result.samples[0].value, 2);
});

test('이전 구간이 hold여도 마지막 키 시각에서는 마지막 키 값을 반환한다', () => {
  const keys = [
    { time: 0, value: 0, easing: 'hold' },
    { time: 1, value: 10, easing: 'linear' },
  ];
  const result = sampleKeyframes(keys, [1]);
  assert.equal(result.samples[0].value, 10);
  assert.equal(result.samples[0].segment.kind, 'key');
});

test('중복 키 병합 후 구간 보간은 유지된 키 값을 사용한다', () => {
  const keys = [
    { time: 0, value: 0 },
    { time: 1, value: 5 },
    { time: 1, value: 9 },
    { time: 2, value: 19 },
  ];
  const result = sampleKeyframes(keys, [0.5, 1.5]);
  assert.equal(result.samples[0].value, 4.5);
  assert.equal(result.samples[1].value, 14);
});

test('베지어 오버슈트(y가 1 초과)는 허용 범위로 클램프된다', () => {
  const keys = [
    {
      time: 0,
      value: 0,
      easing: { type: 'cubic-bezier', points: [0.34, 1.56, 0.64, 1] },
    },
    { time: 1, value: 50, easing: 'linear' },
  ];
  const result = sampleKeyframes(keys, [0.4], { range: { min: -50, max: 50 } });
  assert.ok(result.samples[0].rawValue > 50);
  assert.equal(result.samples[0].value, 50);
  assert.equal(result.samples[0].clamped, true);
  assert.equal(result.samples[0].warnings[0].code, 'VALUE_CLAMPED');
});

test('전역 경고와 샘플별 경고에 sampleIndex가 기록된다', () => {
  const result = sampleKeyframes(
    [
      { time: 1, value: 0.5 },
      { time: 2, value: 0.5 },
    ],
    [0, 1, 2, 3],
    { range: { min: 0, max: 1 } },
  );
  assert.equal(result.warnings.length, 2);
  assert.equal(result.warnings[0].code, 'EXTRAPOLATION_BEFORE');
  assert.equal(result.warnings[0].sampleIndex, 0);
  assert.equal(result.warnings[1].code, 'EXTRAPOLATION_AFTER');
  assert.equal(result.warnings[1].sampleIndex, 3);
  assert.equal(result.samples[0].warnings.length, 1);
  assert.equal(result.samples[0].warnings[0].sampleIndex, 0);
});

test('요약 카운트가 샘플·경고·클램프·외삽 수와 일치한다', () => {
  const result = sampleKeyframes(
    [
      { time: 1, value: 0 },
      { time: 1, value: 0.5 },
      { time: 2, value: 2 },
    ],
    [0, 0.5, 1.5, 2, 3],
    { range: { min: 0, max: 1 } },
  );
  assert.equal(result.summary.keyCount, 2);
  assert.equal(result.summary.sampleCount, 5);
  assert.equal(result.summary.warningCount, result.warnings.length);
  assert.equal(result.summary.clampedCount, result.samples.filter((s) => s.clamped).length);
  assert.equal(result.summary.extrapolatedCount, 3);
  assert.equal(result.summary.duplicateKeyCount, 1);
});

test('evaluateCase는 property와 range를 결과에 보존하고 samples 별칭도 받는다', () => {
  const result = evaluateCase({
    property: 'opacity',
    range: { min: 0, max: 1 },
    keyframes: [
      { time: 0, value: 0 },
      { time: 1, value: 1 },
    ],
    samples: [0.5],
  });
  assert.equal(result.property, 'opacity');
  assert.deepEqual(result.range, { min: 0, max: 1 });
  assert.equal(result.samples[0].value, 0.5);
});

test('빈 키프레임 목록은 EMPTY_KEYFRAMES 오류', () => {
  expectCode(() => normalizeKeyframes([]), 'EMPTY_KEYFRAMES');
  expectCode(() => normalizeKeyframes(null), 'EMPTY_KEYFRAMES');
});

test('키프레임이 객체가 아니거나 필드가 없으면 INVALID_KEYFRAME 오류', () => {
  expectCode(() => normalizeKeyframes([null]), 'INVALID_KEYFRAME');
  expectCode(() => normalizeKeyframes([{ time: 0 }]), 'INVALID_KEYFRAME');
  expectCode(() => normalizeKeyframes([{ value: 1 }]), 'INVALID_KEYFRAME');
});

test('음수 키 시각은 NEGATIVE_TIME 오류로 거부한다', () => {
  expectCode(
    () => normalizeKeyframes([{ time: -0.1, value: 1 }]),
    'NEGATIVE_TIME',
  );
});

test('키 시각의 NaN과 Infinity는 NAN_INPUT 오류로 거부한다', () => {
  expectCode(
    () => normalizeKeyframes([{ time: Number.NaN, value: 1 }]),
    'NAN_INPUT',
  );
  expectCode(
    () => normalizeKeyframes([{ time: Number.POSITIVE_INFINITY, value: 1 }]),
    'NAN_INPUT',
  );
});

test('키 값의 NaN과 Infinity는 NAN_INPUT 오류로 거부한다', () => {
  expectCode(
    () => normalizeKeyframes([{ time: 0, value: Number.NaN }]),
    'NAN_INPUT',
  );
  expectCode(
    () => normalizeKeyframes([{ time: 0, value: Number.NEGATIVE_INFINITY }]),
    'NAN_INPUT',
  );
});

test('샘플 시각 목록이 배열이 아니면 INVALID_SAMPLES 오류', () => {
  expectCode(() => sampleKeyframes(simpleKeys, '0,1'), 'INVALID_SAMPLES');
  expectCode(() => sampleKeyframes(simpleKeys, null), 'INVALID_SAMPLES');
});

test('음수 샘플 시각은 NEGATIVE_TIME 오류로 거부한다', () => {
  expectCode(() => sampleKeyframes(simpleKeys, [-1]), 'NEGATIVE_TIME');
});

test('NaN 샘플 시각은 NAN_INPUT 오류로 거부한다', () => {
  expectCode(
    () => sampleKeyframes(simpleKeys, [Number.NaN]),
    'NAN_INPUT',
  );
});

test('잘못된 허용 범위는 INVALID_RANGE 오류로 거부한다', () => {
  expectCode(() => sampleKeyframes(simpleKeys, [1], { range: { min: 2, max: 1 } }), 'INVALID_RANGE');
  expectCode(() => sampleKeyframes(simpleKeys, [1], { range: { min: Number.NaN, max: 1 } }), 'INVALID_RANGE');
  expectCode(() => sampleKeyframes(simpleKeys, [1], { range: 5 }), 'INVALID_RANGE');
});

test('샘플 목록이 비어 있으면 빈 결과를 반환한다', () => {
  const result = sampleKeyframes(simpleKeys, []);
  assert.equal(result.samples.length, 0);
  assert.equal(result.summary.sampleCount, 0);
  assert.equal(result.summary.warningCount, 0);
});
