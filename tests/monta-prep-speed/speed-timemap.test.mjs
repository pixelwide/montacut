import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_POLICY,
  SCHEMA_VERSION,
  buildTimemapPlan,
  computeEditedDuration,
  createTimeMap,
  inspectTimemap,
  renderMarkdown,
} from '../../src/modules/monta-prep-speed/scripts/speed/index.mjs';

const BASE_POLICY = {
  minSpeed: 0.25,
  maxSpeed: 4,
  frameAlign: false,
  maxRampSlope: 2,
  frameToleranceFrames: 1e-6,
};

function makeInput(segments, overrides = {}) {
  return {
    sourceDuration: 10,
    fps: 30,
    policy: { ...BASE_POLICY },
    segments,
    ...overrides,
  };
}

function codes(plan, severity) {
  return plan.diagnostics
    .filter((item) => !severity || item.severity === severity)
    .map((item) => item.code);
}

function findDiag(plan, code, predicate = () => true) {
  return plan.diagnostics.find((item) => item.code === code && predicate(item));
}

function loadSample(name) {
  const url = new URL(`../../src/modules/monta-prep-speed/samples/speed/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

function assertClose(actual, expected, tolerance = 1e-9, message = '') {
  assert.ok(
    typeof actual === 'number' && Number.isFinite(actual),
    `${message} actual must be finite: ${actual}`,
  );
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message} expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)})`,
  );
}

test('상수 구간 편집 길이 = 원본 길이 / 배속', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 4, speed: 2, interpolation: 'constant' }], {
      sourceDuration: 4,
    }),
  );
  assert.equal(plan.valid, true);
  assert.equal(plan.segments[0].editedDuration, 2);
  assert.equal(plan.totalEditedDuration, 2);
});

test('선형 가속 램프 편집 길이는 로그 적분과 일치한다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 4, speed: 1, endSpeed: 2, interpolation: 'linear' }], {
      sourceDuration: 4,
    }),
  );
  assertClose(plan.segments[0].editedDuration, 4 * Math.log(2), 1e-12);
});

test('선형 감속 램프 편집 길이는 로그 적분과 일치한다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 4, speed: 2, endSpeed: 0.5, interpolation: 'linear' }], {
      sourceDuration: 4,
    }),
  );
  assertClose(plan.segments[0].editedDuration, (4 / 1.5) * Math.log(4), 1e-12);
});

test('시작·끝 배속이 같은 선형 램프는 상수와 동일하게 계산된다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 2, speed: 1.5, endSpeed: 1.5, interpolation: 'linear' }], {
      sourceDuration: 2,
    }),
  );
  assertClose(plan.segments[0].editedDuration, 2 / 1.5, 1e-12);
  assert.equal(plan.segments[0].rampSlope, 0);
  assert.equal(codes(plan).includes('EXCESSIVE_RAMP_SLOPE'), false);
});

test('혼합 구간의 총 편집 길이는 구간별 합과 같다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 1, speed: 2, interpolation: 'constant' },
        { sourceStart: 1, sourceEnd: 3, speed: 1, endSpeed: 2, interpolation: 'linear' },
        { sourceStart: 3, sourceEnd: 6, speed: 0.5, interpolation: 'constant' },
      ],
      { sourceDuration: 6 },
    ),
  );
  const expected = 0.5 + 2 * Math.log(2) + 6;
  assertClose(plan.totalEditedDuration, expected, 1e-12);
  assertClose(plan.segments[2].editedStart, 0.5 + 2 * Math.log(2), 1e-12);
  assertClose(plan.segments[2].editedEnd, expected, 1e-12);
});

test('원본→편집 매핑: 상수 구간의 시작·중간·끝', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 4, speed: 2, interpolation: 'constant' }], {
      sourceDuration: 4,
    }),
  );
  const { sourceToEdited } = createTimeMap(plan);
  assert.equal(sourceToEdited(0), 0);
  assert.equal(sourceToEdited(2), 1);
  assert.equal(sourceToEdited(4), 2);
});

test('원본→편집 매핑: 선형 램프 중간점은 적분값과 일치한다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 4, speed: 1, endSpeed: 2, interpolation: 'linear' }], {
      sourceDuration: 4,
    }),
  );
  const { sourceToEdited } = createTimeMap(plan);
  assertClose(sourceToEdited(2), 4 * Math.log1p(0.5), 1e-12);
});

test('원본→편집 매핑: 빈틈과 범위 밖은 null', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 2, speed: 1, interpolation: 'constant' },
        { sourceStart: 4, sourceEnd: 6, speed: 1, interpolation: 'constant' },
      ],
      { sourceDuration: 6 },
    ),
  );
  const { sourceToEdited } = createTimeMap(plan);
  assert.equal(sourceToEdited(3), null);
  assert.equal(sourceToEdited(-0.1), null);
  assert.equal(sourceToEdited(6.1), null);
  assert.equal(sourceToEdited(1), 1);
  assert.equal(sourceToEdited(5), 3);
});

test('편집→원본 매핑: 상수 구간 역함수', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 4, speed: 2, interpolation: 'constant' }], {
      sourceDuration: 4,
    }),
  );
  const { editedToSource } = createTimeMap(plan);
  assert.equal(editedToSource(0), 0);
  assert.equal(editedToSource(1), 2);
  assert.equal(editedToSource(2), 4);
});

test('편집→원본 매핑: 선형 램프 왕복 변환이 원본 시각으로 돌아온다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 5, speed: 0.5, endSpeed: 2.5, interpolation: 'linear' },
      ],
      { sourceDuration: 5 },
    ),
  );
  const { sourceToEdited, editedToSource } = createTimeMap(plan);
  for (const sourceTime of [0, 0.5, 1.7, 3.3, 4.99, 5]) {
    const editedTime = sourceToEdited(sourceTime);
    assert.notEqual(editedTime, null);
    const back = editedToSource(editedTime);
    assertClose(back, sourceTime, 1e-9, `sourceTime=${sourceTime}`);
  }
});

test('편집→원본 매핑: 총 편집 길이 경계와 범위 밖', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 2, sourceEnd: 5, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 5,
    }),
  );
  const { editedToSource } = createTimeMap(plan);
  assert.equal(editedToSource(0), 2);
  assert.equal(editedToSource(3), 5);
  assert.equal(editedToSource(3.001), null);
  assert.equal(editedToSource(-0.001), null);
});

test('연속 구간 경계에서 두 매핑이 같은 원본 시각을 가리킨다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 2, speed: 1, interpolation: 'constant' },
        { sourceStart: 2, sourceEnd: 4, speed: 2, interpolation: 'constant' },
      ],
      { sourceDuration: 4 },
    ),
  );
  const { sourceToEdited, editedToSource } = createTimeMap(plan);
  assert.equal(sourceToEdited(2), 2);
  assert.equal(editedToSource(2), 2);
  assert.equal(sourceToEdited(2.5), 2.25);
});

test('계획을 JSON으로 직렬화한 뒤에도 매핑이 동일하게 동작한다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 3, speed: 0.5, endSpeed: 2, interpolation: 'linear' },
        { sourceStart: 3, sourceEnd: 5, speed: 1, interpolation: 'constant' },
      ],
      { sourceDuration: 5 },
    ),
  );
  const clone = JSON.parse(JSON.stringify(plan));
  const originalMap = createTimeMap(plan);
  const cloneMap = createTimeMap(clone);
  assertClose(cloneMap.sourceToEdited(1.5), originalMap.sourceToEdited(1.5), 1e-12);
  assertClose(cloneMap.editedToSource(1.5), originalMap.editedToSource(1.5), 1e-12);
});

test('겹침 구간은 상세 정보가 있는 오류로 분류된다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { id: 'a', sourceStart: 0, sourceEnd: 3, speed: 1, interpolation: 'constant' },
        { id: 'b', sourceStart: 2, sourceEnd: 4, speed: 1, interpolation: 'constant' },
      ],
      { sourceDuration: 4 },
    ),
  );
  assert.equal(plan.valid, false);
  const overlap = findDiag(plan, 'OVERLAP');
  assert.ok(overlap);
  assert.equal(overlap.severity, 'error');
  assert.equal(overlap.details.duration, 1);
  assert.equal(overlap.details.previousSegmentIndex, 0);
  assert.equal(overlap.details.overlapStart, 2);
  assert.equal(overlap.details.overlapEnd, 3);
});

test('내부 빈틈은 경고로 분류되고 계획은 유효하다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 2, speed: 1, interpolation: 'constant' },
        { sourceStart: 4, sourceEnd: 6, speed: 1, interpolation: 'constant' },
      ],
      { sourceDuration: 6 },
    ),
  );
  assert.equal(plan.valid, true);
  const gap = findDiag(plan, 'GAP', (item) => item.details.kind === 'internal');
  assert.ok(gap);
  assert.equal(gap.severity, 'warning');
  assert.equal(gap.details.from, 2);
  assert.equal(gap.details.to, 4);
  assert.equal(gap.details.duration, 2);
});

test('앞쪽 빈틈은 leading 경고로 기록된다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 1, sourceEnd: 3, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 3,
    }),
  );
  const gap = findDiag(plan, 'GAP', (item) => item.details.kind === 'leading');
  assert.ok(gap);
  assert.equal(gap.details.from, 0);
  assert.equal(gap.details.to, 1);
});

test('뒤쪽 빈틈은 trailing 경고로 기록된다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 2, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 3,
    }),
  );
  const gap = findDiag(plan, 'GAP', (item) => item.details.kind === 'trailing');
  assert.ok(gap);
  assert.equal(gap.details.from, 2);
  assert.equal(gap.details.to, 3);
});

test('역순 구간은 REVERSED_RANGE 오류', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 3, sourceEnd: 2, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 5,
    }),
  );
  assert.ok(findDiag(plan, 'REVERSED_RANGE'));
  assert.equal(plan.segments[0].computable, false);
  assert.equal(plan.segments[0].editedDuration, null);
});

test('길이 0 구간은 EMPTY_RANGE 오류', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 2, sourceEnd: 2, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 5,
    }),
  );
  assert.ok(findDiag(plan, 'EMPTY_RANGE'));
  assert.equal(plan.valid, false);
});

test('음수 원본 시각은 NEGATIVE_TIME 오류', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: -1, sourceEnd: 1, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 3,
    }),
  );
  assert.ok(findDiag(plan, 'NEGATIVE_TIME'));
  assert.equal(codes(plan).includes('OUT_OF_DURATION'), false);
});

test('원본 길이 초과 구간은 OUT_OF_DURATION 오류', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 11, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 10,
    }),
  );
  const diag = findDiag(plan, 'OUT_OF_DURATION');
  assert.ok(diag);
  assert.equal(diag.details.overshootSeconds, 1);
  assert.equal(plan.segments[0].editedDuration, 11);
});

test('음수 배속(역재생)은 거부되어 편집 길이와 매핑에서 제외된다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { id: 'head', sourceStart: 0, sourceEnd: 2, speed: 1, interpolation: 'constant' },
        { id: 'rev', sourceStart: 2, sourceEnd: 4, speed: -1, interpolation: 'constant' },
        { id: 'tail', sourceStart: 4, sourceEnd: 6, speed: 1, interpolation: 'constant' },
      ],
      { sourceDuration: 6 },
    ),
  );
  const rev = plan.segments.find((segment) => segment.id === 'rev');
  assert.ok(findDiag(plan, 'NEGATIVE_SPEED'));
  assert.equal(rev.computable, false);
  assert.equal(rev.editedDuration, null);
  assert.equal(plan.totalEditedDuration, 4);
  assert.equal(codes(plan).includes('GAP'), false);
  const { sourceToEdited } = createTimeMap(plan);
  assert.equal(sourceToEdited(3), null);
});

test('배속 0은 ZERO_SPEED 오류', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 2, speed: 0, interpolation: 'constant' }], {
      sourceDuration: 2,
    }),
  );
  assert.ok(findDiag(plan, 'ZERO_SPEED'));
  assert.equal(plan.segments[0].computable, false);
});

test('선형 램프의 음수 endSpeed는 NEGATIVE_SPEED 오류', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 2, speed: 1, endSpeed: -2, interpolation: 'linear' }], {
      sourceDuration: 2,
    }),
  );
  const diag = findDiag(plan, 'NEGATIVE_SPEED');
  assert.ok(diag);
  assert.equal(diag.details.field, 'endSpeed');
  assert.equal(plan.segments[0].computable, false);
});

test('선형 램프에 endSpeed가 없으면 MISSING_END_SPEED 오류', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 2, speed: 1, interpolation: 'linear' }], {
      sourceDuration: 2,
    }),
  );
  assert.ok(findDiag(plan, 'MISSING_END_SPEED'));
  assert.equal(plan.segments[0].computable, false);
});

test('알 수 없는 보간 방식은 INVALID_INTERPOLATION 오류', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 2, speed: 1, interpolation: 'cubic' }], {
      sourceDuration: 2,
    }),
  );
  assert.ok(findDiag(plan, 'INVALID_INTERPOLATION'));
  assert.equal(plan.segments[0].computable, false);
});

test('비유한 시각은 INVALID_TIME 오류이며 JSON에 null로 남는다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: Number.NaN, sourceEnd: 2, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 2,
    }),
  );
  assert.ok(findDiag(plan, 'INVALID_TIME', (item) => item.details.field === 'sourceStart'));
  assert.equal(plan.segments[0].sourceStart, null);
  assert.doesNotThrow(() => JSON.stringify(plan));
});

test('객체가 아닌 구간은 INVALID_SEGMENT 오류로 처리된다', () => {
  const plan = buildTimemapPlan(makeInput([null], { sourceDuration: 2 }));
  assert.ok(findDiag(plan, 'INVALID_SEGMENT'));
  assert.equal(plan.segments.length, 1);
  assert.equal(plan.segments[0].sourceStart, null);
  assert.equal(plan.segments[0].computable, false);
});

test('정렬되지 않은 입력은 경고 후 정렬되어 계획에 반영된다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { id: 'late', sourceStart: 4, sourceEnd: 6, speed: 1, interpolation: 'constant' },
        { id: 'early', sourceStart: 0, sourceEnd: 2, speed: 1, interpolation: 'constant' },
      ],
      { sourceDuration: 6 },
    ),
  );
  assert.ok(findDiag(plan, 'UNSORTED_SEGMENTS'));
  assert.deepEqual(plan.segments.map((segment) => segment.id), ['early', 'late']);
  assert.deepEqual(plan.segments.map((segment) => segment.index), [1, 0]);
});

test('정책 최소 배속 미만은 SPEED_OUT_OF_RANGE 경고', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 2, speed: 0.25, interpolation: 'constant' }], {
      sourceDuration: 2,
      policy: { ...BASE_POLICY, minSpeed: 0.5, maxSpeed: 2 },
    }),
  );
  const diag = findDiag(plan, 'SPEED_OUT_OF_RANGE');
  assert.ok(diag);
  assert.equal(diag.severity, 'warning');
  assert.equal(diag.details.field, 'speed');
  assert.equal(diag.details.value, 0.25);
  assert.equal(plan.valid, true);
});

test('정책 최대 배속 초과는 SPEED_OUT_OF_RANGE 경고', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 2, speed: 3, interpolation: 'constant' }], {
      sourceDuration: 2,
      policy: { ...BASE_POLICY, minSpeed: 0.5, maxSpeed: 2 },
    }),
  );
  const diag = findDiag(plan, 'SPEED_OUT_OF_RANGE');
  assert.ok(diag);
  assert.equal(diag.details.value, 3);
  assert.equal(diag.details.maxSpeed, 2);
});

test('선형 램프의 endSpeed 범위 이탈도 경고한다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 2, speed: 1, endSpeed: 5, interpolation: 'linear' }], {
      sourceDuration: 2,
    }),
  );
  const diag = findDiag(plan, 'SPEED_OUT_OF_RANGE', (item) => item.details.field === 'endSpeed');
  assert.ok(diag);
  assert.equal(diag.details.value, 5);
});

test('과도한 램프 기울기는 EXCESSIVE_RAMP_SLOPE 경고', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 1, speed: 1, endSpeed: 3, interpolation: 'linear' }], {
      sourceDuration: 1,
      policy: { ...BASE_POLICY, maxRampSlope: 1 },
    }),
  );
  const diag = findDiag(plan, 'EXCESSIVE_RAMP_SLOPE');
  assert.ok(diag);
  assert.equal(diag.severity, 'warning');
  assert.equal(diag.details.slope, 2);
  assert.equal(diag.details.absSlope, 2);
  assert.equal(plan.valid, true);
});

test('램프 기울기가 정책 상한과 같으면 경고하지 않는다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 1, speed: 1, endSpeed: 3, interpolation: 'linear' }], {
      sourceDuration: 1,
      policy: { ...BASE_POLICY, maxRampSlope: 2 },
    }),
  );
  assert.equal(codes(plan).includes('EXCESSIVE_RAMP_SLOPE'), false);
});

test('편집 길이가 1프레임 미만인 구간은 SUBFRAME_SEGMENT 경고', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 0.02, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 0.02,
      fps: 30,
    }),
  );
  const diag = findDiag(plan, 'SUBFRAME_SEGMENT');
  assert.ok(diag);
  assert.equal(diag.severity, 'warning');
  assertClose(diag.details.frameDuration, 1 / 30, 1e-12);
  assert.equal(plan.valid, true);
});

test('편집 길이가 1프레임 이상이면 SUBFRAME_SEGMENT 경고가 없다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 0.04, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 0.04,
      fps: 30,
    }),
  );
  assert.equal(codes(plan).includes('SUBFRAME_SEGMENT'), false);
});

test('frameAlign이 꺼져 있어도 프레임 정렬 오차는 계산된다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 1, speed: 1, endSpeed: 2, interpolation: 'linear' }], {
      sourceDuration: 1,
      fps: 30,
    }),
  );
  const segment = plan.segments[0];
  assert.ok(segment.alignmentErrorFrames > 0.1);
  assert.ok(segment.alignmentErrorFrames < 0.3);
  assertClose(plan.frameAlignment.maxErrorFrames, segment.alignmentErrorFrames, 1e-12);
  assert.equal(codes(plan).includes('FRAME_ALIGNMENT'), false);
});

test('frameAlign 정책이 켜지면 어긋난 경계에 FRAME_ALIGNMENT 경고', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 1, speed: 1, endSpeed: 2, interpolation: 'linear' }], {
      sourceDuration: 1,
      fps: 30,
      policy: { ...BASE_POLICY, frameAlign: true, frameToleranceFrames: 1e-3 },
    }),
  );
  const diag = findDiag(plan, 'FRAME_ALIGNMENT');
  assert.ok(diag);
  assert.equal(diag.severity, 'warning');
  assert.ok(diag.details.startAlignmentErrorFrames < 1e-9);
  assert.ok(diag.details.endAlignmentErrorFrames > 0.1);
});

test('frameAlign 정책에서 프레임에 정확히 맞는 상수 구간은 경고가 없다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 1, speed: 1, interpolation: 'constant' },
        { sourceStart: 1, sourceEnd: 2, speed: 1, interpolation: 'constant' },
      ],
      {
        sourceDuration: 2,
        fps: 30,
        policy: { ...BASE_POLICY, frameAlign: true, frameToleranceFrames: 1e-3 },
      },
    ),
  );
  assert.equal(plan.valid, true);
  assert.equal(plan.summary.warningCount, 0);
  assert.deepEqual(plan.segments.map((segment) => segment.frameStart), [0, 30]);
  assert.deepEqual(plan.segments.map((segment) => segment.frameEnd), [30, 60]);
  assert.ok(plan.frameAlignment.maxErrorFrames < 1e-9);
});

test('프레임 허용 오차가 크면 어긋남이 있어도 경고하지 않는다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 1, speed: 1, endSpeed: 2, interpolation: 'linear' }], {
      sourceDuration: 1,
      fps: 30,
      policy: { ...BASE_POLICY, frameAlign: true, frameToleranceFrames: 1 },
    }),
  );
  assert.equal(codes(plan).includes('FRAME_ALIGNMENT'), false);
});

test('경고만 있는 계획은 valid=true이고 오류만 valid=false로 만든다', () => {
  const warningOnly = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 2, speed: 1, interpolation: 'constant' },
        { sourceStart: 4, sourceEnd: 6, speed: 1, interpolation: 'constant' },
      ],
      { sourceDuration: 6 },
    ),
  );
  assert.equal(warningOnly.valid, true);
  assert.equal(warningOnly.summary.errorCount, 0);
  assert.ok(warningOnly.summary.warningCount > 0);

  const withError = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 11, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 10,
    }),
  );
  assert.equal(withError.valid, false);
  assert.ok(withError.summary.errorCount > 0);
});

test('요약 카운트와 총 편집 길이는 진단·구간 목록과 일치한다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 3, speed: 1, interpolation: 'constant' },
        { sourceStart: 2, sourceEnd: 5, speed: 5, interpolation: 'constant' },
      ],
      { sourceDuration: 5 },
    ),
  );
  const errors = plan.diagnostics.filter((item) => item.severity === 'error').length;
  const warnings = plan.diagnostics.filter((item) => item.severity === 'warning').length;
  assert.equal(plan.summary.errorCount, errors);
  assert.equal(plan.summary.warningCount, warnings);
  assert.equal(plan.summary.segmentCount, 2);
  assert.equal(plan.summary.computableSegmentCount, 2);
  assertClose(plan.summary.totalEditedDuration, plan.totalEditedDuration, 1e-12);
  assertClose(plan.summary.totalEditedDuration, 3 + 3 / 5, 1e-12);
});

test('계획은 JSON 직렬화 가능한 값만 담고 schemaVersion을 포함한다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 2, speed: 1, endSpeed: 2, interpolation: 'linear' },
        { sourceStart: 2, sourceEnd: 4, speed: 1, interpolation: 'constant' },
      ],
      { sourceDuration: 4 },
    ),
  );
  assert.equal(plan.schemaVersion, SCHEMA_VERSION);
  const serialized = JSON.stringify(plan);
  const parsed = JSON.parse(serialized);
  assert.deepEqual(parsed, plan);
  assert.equal(typeof parsed.segments[0].editedDuration, 'number');
});

test('마크다운 요약에는 판정·표·진단 코드가 포함된다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { id: 'a', sourceStart: 0, sourceEnd: 3, speed: 1, interpolation: 'constant' },
        { id: 'b', sourceStart: 2, sourceEnd: 4, speed: 1, interpolation: 'constant' },
      ],
      { sourceDuration: 4 },
    ),
  );
  const markdown = renderMarkdown(plan);
  assert.match(markdown, /# 몬타컷 타임리맵 검사 요약/);
  assert.match(markdown, /오류 있음/);
  assert.match(markdown, /\| # \| ID \| 원본 구간\(s\) \|/);
  assert.match(markdown, /OVERLAP/);
  assert.match(markdown, /\| a \|/);
});

test('깨끗한 계획의 마크다운은 오류·경고 없음 문구를 보여준다', () => {
  const plan = buildTimemapPlan(loadSample('01-normal-ramp.json'));
  const markdown = renderMarkdown(plan);
  assert.match(markdown, /통과/);
  assert.match(markdown, /오류가 없습니다\./);
  assert.match(markdown, /경고가 없습니다\./);
});

test('샘플 1(정상 램프): 오류·경고 없이 유효하고 총 편집 길이가 맞다', () => {
  const plan = buildTimemapPlan(loadSample('01-normal-ramp.json'));
  assert.equal(plan.valid, true);
  assert.equal(plan.summary.errorCount, 0);
  assert.equal(plan.summary.warningCount, 0);
  assert.equal(plan.segments.length, 4);
  assert.equal(plan.summary.computableSegmentCount, 4);
  const expected =
    (2 / -1) * Math.log(0.5) + 4 + (2 / -0.5) * Math.log(0.5) + 4;
  assertClose(plan.totalEditedDuration, expected, 1e-12);
  const { sourceToEdited, editedToSource } = createTimeMap(plan);
  assert.equal(sourceToEdited(0), 0);
  assertClose(sourceToEdited(10), plan.totalEditedDuration, 1e-9);
  assertClose(editedToSource(plan.totalEditedDuration), 10, 1e-9);
});

test('샘플 2(겹침+범위 이탈): 오류와 경고가 모두 검출된다', () => {
  const plan = buildTimemapPlan(loadSample('02-overlap-range.json'));
  assert.equal(plan.valid, false);
  const allCodes = codes(plan);
  assert.ok(allCodes.includes('OVERLAP'));
  assert.ok(allCodes.includes('OUT_OF_DURATION'));
  assert.ok(allCodes.includes('SPEED_OUT_OF_RANGE'));
  assert.ok(allCodes.includes('FRAME_ALIGNMENT'));
  const overlap = findDiag(plan, 'OVERLAP');
  assertClose(overlap.details.duration, 0.5, 1e-12);
  const expected = (4 / 1.5) * Math.log(4) + 3.5 / 3 + 4;
  assertClose(plan.totalEditedDuration, expected, 1e-9);
  const overrun = findDiag(plan, 'OUT_OF_DURATION');
  assertClose(overrun.details.overshootSeconds, 1, 1e-12);
});

test('샘플 3(역재생 음수 배속 거부): 음수 구간이 제외되고 매핑에 빈 구멍이 생긴다', () => {
  const plan = buildTimemapPlan(loadSample('03-negative-speed.json'));
  assert.equal(plan.valid, false);
  assert.equal(plan.summary.errorCount, 1);
  assert.equal(plan.summary.warningCount, 0);
  assert.ok(codes(plan).includes('NEGATIVE_SPEED'));
  const reverse = plan.segments.find((segment) => segment.id === 'reverse-rejected');
  assert.equal(reverse.computable, false);
  assert.equal(reverse.editedDuration, null);
  assert.equal(plan.totalEditedDuration, 4);
  const { sourceToEdited, editedToSource } = createTimeMap(plan);
  assert.equal(sourceToEdited(3), null);
  assertClose(editedToSource(3), 5, 1e-12);
});

test('최상위 입력 구조가 잘못되면 예외를 던진다', () => {
  assert.throws(() => buildTimemapPlan(null), TypeError);
  assert.throws(() => buildTimemapPlan(makeInput([], { sourceDuration: 0 })), RangeError);
  assert.throws(() => buildTimemapPlan(makeInput([], { fps: 0 })), RangeError);
  assert.throws(() => buildTimemapPlan(makeInput([], { segments: 'nope' })), TypeError);
  assert.throws(() => buildTimemapPlan(makeInput([], { policy: 'nope' })), TypeError);
  assert.throws(
    () => buildTimemapPlan(makeInput([], { policy: { ...BASE_POLICY, minSpeed: 0 } })),
    RangeError,
  );
  assert.throws(
    () => buildTimemapPlan(makeInput([], { policy: { ...BASE_POLICY, maxSpeed: 0.1 } })),
    RangeError,
  );
});

test('정책을 생략하면 기본 정책이 적용된다', () => {
  const plan = buildTimemapPlan({
    sourceDuration: 4,
    fps: 30,
    segments: [{ sourceStart: 0, sourceEnd: 4, speed: 1, interpolation: 'constant' }],
  });
  assert.deepEqual(plan.input.policy, DEFAULT_POLICY);
  assert.equal(plan.valid, true);
  assert.equal(plan.totalEditedDuration, 4);
});

test('빈 구간 배열은 EMPTY_PLAN 경고와 0 길이 계획을 만든다', () => {
  const plan = buildTimemapPlan(makeInput([], { sourceDuration: 5 }));
  assert.equal(plan.valid, true);
  assert.ok(findDiag(plan, 'EMPTY_PLAN'));
  assert.equal(plan.segments.length, 0);
  assert.equal(plan.totalEditedDuration, 0);
  const { sourceToEdited, editedToSource } = createTimeMap(plan);
  assert.equal(sourceToEdited(0), null);
  assert.equal(editedToSource(0), null);
});

test('선형 램프 역함수는 중간 지점에서 해석적 해와 일치한다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 4, speed: 1, endSpeed: 2, interpolation: 'linear' }], {
      sourceDuration: 4,
    }),
  );
  const { editedToSource } = createTimeMap(plan);
  const halfEdited = plan.totalEditedDuration / 2;
  const expectedSource = 4 * (Math.SQRT2 - 1);
  assertClose(editedToSource(halfEdited), expectedSource, 1e-12);
});

test('샘플 1의 원본→편집 매핑은 단조 비감소한다', () => {
  const plan = buildTimemapPlan(loadSample('01-normal-ramp.json'));
  const { sourceToEdited } = createTimeMap(plan);
  let previous = -Infinity;
  for (let sourceTime = 0; sourceTime <= 10 + 1e-9; sourceTime += 0.25) {
    const edited = sourceToEdited(Math.min(sourceTime, 10));
    assert.notEqual(edited, null);
    assert.ok(edited >= previous - 1e-9, `not monotonic at ${sourceTime}`);
    previous = edited;
  }
});

test('겹침 구간의 원본→편집 매핑은 먼저 정렬된 구간을 우선한다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { id: 'first', sourceStart: 0, sourceEnd: 3, speed: 1, interpolation: 'constant' },
        { id: 'second', sourceStart: 2, sourceEnd: 4, speed: 2, interpolation: 'constant' },
      ],
      { sourceDuration: 4 },
    ),
  );
  const { sourceToEdited } = createTimeMap(plan);
  assertClose(sourceToEdited(2.5), 2.5, 1e-12);
});

test('유효하지 않은 구간이 있어도 마크다운 렌더링이 깨지지 않는다', () => {
  const plan = buildTimemapPlan(makeInput([null], { sourceDuration: 2 }));
  const markdown = renderMarkdown(plan);
  assert.match(markdown, /INVALID_SEGMENT/);
  assert.match(markdown, /—/);
});

test('프레임 정렬 요약은 구간별 최대 오차와 일치한다', () => {
  const plan = buildTimemapPlan(loadSample('02-overlap-range.json'));
  const maxFromSegments = Math.max(
    ...plan.segments
      .filter((segment) => segment.alignmentErrorFrames !== null)
      .map((segment) => segment.alignmentErrorFrames),
  );
  assertClose(plan.frameAlignment.maxErrorFrames, maxFromSegments, 1e-12);
  assertClose(plan.summary.maxFrameAlignmentErrorFrames, maxFromSegments, 1e-12);
  assertClose(plan.frameAlignment.maxErrorSeconds, maxFromSegments / 30, 1e-12);
});

test('정책 경계값과 정확히 같은 배속은 범위 경고가 없다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 2, speed: 0.5, endSpeed: 2, interpolation: 'linear' }], {
      sourceDuration: 2,
      policy: { ...BASE_POLICY, minSpeed: 0.5, maxSpeed: 2 },
    }),
  );
  assert.equal(codes(plan).includes('SPEED_OUT_OF_RANGE'), false);
  assert.equal(plan.summary.warningCount, 0);
  assert.equal(plan.valid, true);
});

test('급격한 감속 램프도 절대 기울기로 경고한다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 0.5, speed: 4, endSpeed: 0.5, interpolation: 'linear' }], {
      sourceDuration: 0.5,
      policy: { ...BASE_POLICY, maxRampSlope: 2 },
    }),
  );
  const diag = findDiag(plan, 'EXCESSIVE_RAMP_SLOPE');
  assert.ok(diag);
  assertClose(diag.details.absSlope, 7, 1e-12);
  assertClose(diag.details.slope, -7, 1e-12);
});

test('램프 기울기와 상수 구간 기울기 필드가 계산된다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 4, speed: 1, endSpeed: 2, interpolation: 'linear' },
        { sourceStart: 4, sourceEnd: 6, speed: 1, interpolation: 'constant' },
      ],
      { sourceDuration: 6 },
    ),
  );
  assertClose(plan.segments[0].rampSlope, 0.25, 1e-12);
  assert.equal(plan.segments[1].rampSlope, 0);
});

test('inspectTimemap은 계획·매핑 함수 쌍·마크다운을 함께 반환한다', () => {
  const input = makeInput(
    [{ sourceStart: 0, sourceEnd: 2, speed: 1, endSpeed: 2, interpolation: 'linear' }],
    { sourceDuration: 2 },
  );
  const result = inspectTimemap(input);
  assert.equal(typeof result.map.sourceToEdited, 'function');
  assert.equal(typeof result.map.editedToSource, 'function');
  assert.match(result.markdown, /# 몬타컷 타임리맵 검사 요약/);
  assertClose(
    result.plan.totalEditedDuration,
    buildTimemapPlan(input).totalEditedDuration,
    1e-12,
  );
});

test('computeEditedDuration은 선형·상수 공식을 직접 계산한다', () => {
  assertClose(
    computeEditedDuration({
      sourceStart: 0,
      sourceEnd: 3,
      speed: 2,
      interpolation: 'constant',
    }),
    1.5,
    1e-12,
  );
  assertClose(
    computeEditedDuration({
      sourceStart: 1,
      sourceEnd: 4,
      speed: 1,
      endSpeed: 3,
      interpolation: 'linear',
    }),
    (3 / 2) * Math.log(3),
    1e-12,
  );
});

test('희소 segments 배열의 빈 슬롯은 INVALID_SEGMENT로 처리된다', () => {
  const segments = [];
  segments.length = 3;
  segments[0] = { sourceStart: 0, sourceEnd: 2, speed: 1, interpolation: 'constant' };
  segments[2] = { sourceStart: 2, sourceEnd: 4, speed: 1, interpolation: 'constant' };
  const plan = buildTimemapPlan(makeInput(segments, { sourceDuration: 4 }));
  const invalid = findDiag(plan, 'INVALID_SEGMENT');
  assert.ok(invalid);
  assert.equal(invalid.segmentIndex, 1);
  assert.equal(invalid.details.receivedType, 'undefined');
  assert.equal(plan.segments.length, 3);
  assert.equal(plan.summary.segmentCount, 3);
  assert.equal(plan.segments.find((segment) => segment.index === 1).id, 'segment-1');
  assert.equal(plan.segments.find((segment) => segment.index === 1).computable, false);
  assert.equal(plan.valid, false);
  assert.equal(plan.summary.computableSegmentCount, 2);
  assertClose(plan.totalEditedDuration, 4, 1e-12);
});

test('프로토타입 없는 객체 interpolation도 예외 없이 INVALID_INTERPOLATION로 처리된다', () => {
  const interpolation = Object.create(null);
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 2, speed: 1, interpolation }], {
      sourceDuration: 2,
    }),
  );
  const diag = findDiag(plan, 'INVALID_INTERPOLATION');
  assert.ok(diag);
  assert.equal(typeof plan.segments[0].interpolation, 'string');
  assert.equal(plan.segments[0].computable, false);
  assert.doesNotThrow(() => JSON.stringify(plan));
});

test('순환 참조 객체 speed도 JSON 직렬화 가능한 INVALID_SPEED로 처리된다', () => {
  const speed = {};
  speed.self = speed;
  const plan = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 2, speed, interpolation: 'constant' }], {
      sourceDuration: 2,
    }),
  );
  const diag = findDiag(plan, 'INVALID_SPEED');
  assert.ok(diag);
  assert.equal(diag.details.value, '[object Object]');
  assert.equal(plan.segments[0].computable, false);
  assert.doesNotThrow(() => JSON.stringify(plan));
});

test('정책 필드 타입·범위 오류는 TypeError/RangeError를 던진다', () => {
  assert.throws(
    () => buildTimemapPlan(makeInput([], { policy: { ...BASE_POLICY, frameAlign: 'yes' } })),
    TypeError,
  );
  assert.throws(
    () => buildTimemapPlan(makeInput([], { policy: { ...BASE_POLICY, maxRampSlope: 0 } })),
    RangeError,
  );
  assert.throws(
    () => buildTimemapPlan(makeInput([], { policy: { ...BASE_POLICY, maxRampSlope: Number.NaN } })),
    RangeError,
  );
  assert.throws(
    () =>
      buildTimemapPlan(
        makeInput([], { policy: { ...BASE_POLICY, frameToleranceFrames: -1 } }),
      ),
    RangeError,
  );
  assert.throws(() => buildTimemapPlan(makeInput([], { policy: [] })), TypeError);
});

test('비유한 speed/endSpeed는 INVALID_SPEED 오류이고 details가 JSON 안전하다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { id: 'a', sourceStart: 0, sourceEnd: 2, speed: Infinity, interpolation: 'constant' },
        { id: 'b', sourceStart: 2, sourceEnd: 4, speed: 1, endSpeed: -Infinity, interpolation: 'linear' },
      ],
      { sourceDuration: 4 },
    ),
  );
  const speedDiag = findDiag(
    plan,
    'INVALID_SPEED',
    (item) => item.segmentId === 'a' && item.details.field === 'speed',
  );
  assert.ok(speedDiag);
  assert.equal(speedDiag.details.value, 'Infinity');
  const endDiag = findDiag(
    plan,
    'INVALID_SPEED',
    (item) => item.segmentId === 'b' && item.details.field === 'endSpeed',
  );
  assert.ok(endDiag);
  assert.equal(endDiag.details.value, '-Infinity');
  assert.equal(plan.summary.computableSegmentCount, 0);
  assert.doesNotThrow(() => JSON.stringify(plan));
});

test('원본 길이 초과 판정은 EPS 허용 오차 경계를 따른다', () => {
  const within = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 10 + 5e-10, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 10,
    }),
  );
  assert.equal(codes(within).includes('OUT_OF_DURATION'), false);
  const beyond = buildTimemapPlan(
    makeInput([{ sourceStart: 0, sourceEnd: 10 + 2e-9, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 10,
    }),
  );
  assert.ok(findDiag(beyond, 'OUT_OF_DURATION'));
});

test('프레임 허용 오차와 정확히 같은 정렬 오차는 경고하지 않는다', () => {
  const baseInput = makeInput(
    [{ sourceStart: 0, sourceEnd: 1, speed: 1, endSpeed: 2, interpolation: 'linear' }],
    { sourceDuration: 1, fps: 30 },
  );
  const probe = buildTimemapPlan(baseInput);
  const errorFrames = probe.segments[0].alignmentErrorFrames;
  assert.ok(errorFrames > 0);
  const plan = buildTimemapPlan({
    ...baseInput,
    policy: { ...BASE_POLICY, frameAlign: true, frameToleranceFrames: errorFrames },
  });
  assert.equal(codes(plan).includes('FRAME_ALIGNMENT'), false);
});

test('EPS 이내로 붙은 구간은 겹침·빈틈으로 판정하지 않는다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 2, speed: 1, interpolation: 'constant' },
        { sourceStart: 2 + 5e-10, sourceEnd: 4, speed: 1, interpolation: 'constant' },
      ],
      { sourceDuration: 4 },
    ),
  );
  assert.equal(codes(plan).includes('OVERLAP'), false);
  assert.equal(codes(plan).includes('GAP'), false);
});

test('createTimeMap은 plan 구조가 잘못되면 TypeError를 던진다', () => {
  assert.throws(() => createTimeMap(null), TypeError);
  assert.throws(() => createTimeMap({ segments: 'nope' }), TypeError);
});

test('computeEditedDuration은 길이 0 이하 구간에서 0을 반환한다', () => {
  assert.equal(
    computeEditedDuration({ sourceStart: 2, sourceEnd: 2, speed: 1, interpolation: 'constant' }),
    0,
  );
  assert.equal(
    computeEditedDuration({ sourceStart: 3, sourceEnd: 2, speed: 1, interpolation: 'constant' }),
    0,
  );
});

test('id가 없거나 공백이면 segment-<index>를 쓰고 interpolation 기본값은 constant다', () => {
  const plan = buildTimemapPlan(
    makeInput(
      [
        { sourceStart: 0, sourceEnd: 1, speed: 1 },
        { id: '   ', sourceStart: 1, sourceEnd: 2, speed: 1 },
      ],
      { sourceDuration: 2 },
    ),
  );
  assert.deepEqual(plan.segments.map((segment) => segment.id), ['segment-0', 'segment-1']);
  assert.deepEqual(
    plan.segments.map((segment) => segment.interpolation),
    ['constant', 'constant'],
  );
  assert.equal(plan.valid, true);
});

test('마크다운 표는 ID의 파이프·줄바꿈을 이스케이프한다', () => {
  const plan = buildTimemapPlan(
    makeInput([{ id: 'a|b\nc', sourceStart: 0, sourceEnd: 2, speed: 1, interpolation: 'constant' }], {
      sourceDuration: 2,
    }),
  );
  const markdown = renderMarkdown(plan);
  assert.ok(markdown.includes('| a\\|b c |'));
});
