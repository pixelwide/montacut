import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeMulticam,
  estimateSync,
  linearRegression,
  median,
  round,
} from './multicam.mjs';

const baseReference = {
  id: 'cam-a',
  fps: 30,
  startTimecodeFrame: 0,
  lengthFrames: 300,
  sampleRate: 48000,
};

const normalMarkers = [
  [1.0, 1.002],
  [3.0, 3.003],
  [5.0, 5.001],
  [7.0, 7.002],
];

function makeCandidate(overrides = {}) {
  return {
    id: 'cam-b',
    fps: 30,
    startTimecodeFrame: 0,
    lengthFrames: 300,
    sampleRate: 48000,
    locked: false,
    markers: normalMarkers,
    ...overrides,
  };
}

function makeInput(candidates, overrides = {}) {
  return {
    toleranceMs: 10,
    driftTolerancePpm: 500,
    reference: { ...baseReference },
    candidates,
    ...overrides,
  };
}

function codes(clip) {
  return clip.reasons.map((reason) => reason.code);
}

function close(actual, expected, epsilon = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

test('median: 홀수 개는 가운데 값', () => {
  assert.equal(median([5, 1, 3]), 3);
});

test('median: 짝수 개는 가운데 두 값의 평균', () => {
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test('median: 빈 배열은 오류', () => {
  assert.throws(() => median([]), /하나 이상/);
});

test('round: -0을 0으로 정규화', () => {
  assert.equal(Object.is(round(-0.0000001, 3), 0), true);
  close(round(1.23456789, 3), 1.235, 0);
});

test('linearRegression: 정확한 직선의 기울기와 절편', () => {
  const { slope, intercept } = linearRegression([0, 2, 4], [1, 5, 9]);
  close(slope, 2);
  close(intercept, 1);
});

test('linearRegression: x 분산이 0이면 기울기 null', () => {
  const { slope, intercept } = linearRegression([2, 2, 2], [1, 2, 3]);
  assert.equal(slope, null);
  assert.equal(intercept, null);
});

test('linearRegression: 길이 불일치 오류', () => {
  assert.throws(() => linearRegression([1], [1, 2]), /길이가 같아야/);
});

test('estimateSync: 1:1 마커는 드리프트 0, 오프셋 중앙값', () => {
  const sync = estimateSync([
    [1, 1.5],
    [3, 3.5],
    [5, 5.5],
  ]);
  assert.equal(sync.valid, true);
  close(sync.offsetSec, 0.5);
  close(sync.offsetMs, 500);
  close(sync.driftPpm, 0, 1e-6);
  close(sync.maxResidualMs, 0, 1e-6);
  close(sync.rmsResidualMs, 0, 1e-6);
});

test('estimateSync: 짝수 마커의 오프셋은 가운데 두 값 평균', () => {
  const sync = estimateSync([
    [1, 1.001],
    [3, 3.003],
    [5, 5.007],
    [7, 7.009],
  ]);
  close(sync.offsetMs, 5);
});

test('estimateSync: 양의 드리프트 ppm 계산', () => {
  const sync = estimateSync([
    [1, 1.002],
    [3, 3.006],
    [5, 5.01],
    [7, 7.014],
  ]);
  close(sync.slope, 1.002, 1e-9);
  close(sync.driftPpm, 2000, 1e-3);
});

test('estimateSync: 음의 드리프트 ppm 계산', () => {
  const sync = estimateSync([
    [1, 0.999],
    [3, 2.997],
    [5, 4.995],
    [7, 6.993],
  ]);
  close(sync.driftPpm, -1000, 1e-3);
});

test('estimateSync: 잔차 최대와 RMS 계산', () => {
  const sync = estimateSync([
    [1, 1.002],
    [3, 3.02],
    [5, 5.002],
  ]);
  close(sync.driftPpm, 0, 1e-6);
  assert.equal(sync.residualsMs.length, 3);
  close(sync.maxResidualMs, 12);
  close(sync.rmsResidualMs, Math.sqrt(72));
});

test('estimateSync: 마커 순서가 결과에 영향 없음', () => {
  const a = estimateSync(normalMarkers);
  const b = estimateSync([...normalMarkers].reverse());
  close(a.offsetMs, b.offsetMs);
  close(a.driftPpm, b.driftPpm);
  close(a.maxResidualMs, b.maxResidualMs);
});

test('estimateSync: 마커 2개 미만은 무효', () => {
  const sync = estimateSync([[1, 1.002]]);
  assert.equal(sync.valid, false);
  assert.equal(sync.markerCount, 1);
});

test('estimateSync: 기준 시각이 모두 같으면 드리프트 추정 불가', () => {
  const sync = estimateSync([
    [1, 1.1],
    [1, 1.2],
  ]);
  assert.equal(sync.valid, false);
  assert.equal(sync.spreadInsufficient, true);
  assert.equal(sync.slope, null);
});

test('estimateSync: 비유한 마커는 무효 처리', () => {
  const sync = estimateSync([
    [1, 1.002],
    [3, Number.NaN],
  ]);
  assert.equal(sync.invalidMarker, true);
  assert.equal(sync.valid, false);
});

test('estimateSync: 음수 마커 시각은 무효 처리', () => {
  const sync = estimateSync([
    [-1, 1],
    [3, 3],
  ]);
  assert.equal(sync.invalidMarker, true);
});

test('estimateSync: 배열이 아니면 무효 처리', () => {
  const sync = estimateSync(null);
  assert.equal(sync.valid, false);
  assert.equal(sync.markerCount, 0);
});

test('analyzeMulticam: 정상 클립은 통과', () => {
  const result = analyzeMulticam(makeInput([makeCandidate()]));
  const clip = result.clips[0];
  assert.equal(clip.status, 'pass');
  assert.equal(clip.verdictKo, '통과');
  assert.deepEqual(clip.reasons, []);
  assert.equal(result.summary.passed, 1);
});

test('analyzeMulticam: 오프셋 부호와 제안 시작 프레임', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        markers: [
          [1, 1.5],
          [3, 3.5],
        ],
        startTimecodeFrame: 60,
      }),
    ], { reference: { ...baseReference, startTimecodeFrame: 60 } }),
  );
  const clip = result.clips[0];
  close(clip.metrics.offsetMs, 500);
  assert.equal(clip.metrics.proposedStartFrame, 45);
  assert.equal(clip.metrics.proposedEndFrame, 345);
});

test('analyzeMulticam: 제안 시작 프레임 반올림', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        markers: [
          [1, 1.01],
          [3, 3.01],
        ],
      }),
    ], { reference: { ...baseReference, startTimecodeFrame: 10 } }),
  );
  // 0.01초 * 30fps = 0.3프레임 -> 반올림 0
  assert.equal(result.clips[0].metrics.proposedStartFrame, 10);

  const result2 = analyzeMulticam(
    makeInput([
      makeCandidate({
        markers: [
          [1, 1.02],
          [3, 3.02],
        ],
      }),
    ], { reference: { ...baseReference, startTimecodeFrame: 10 } }),
  );
  // 0.02초 * 30fps = 0.6프레임 -> 반올림 1
  assert.equal(result2.clips[0].metrics.proposedStartFrame, 9);
});

test('analyzeMulticam: 잔차가 허용 오차를 초과하면 차단', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        markers: [
          [1, 1.002],
          [3, 3.02],
          [5, 5.002],
        ],
      }),
    ], { toleranceMs: 5 }),
  );
  const clip = result.clips[0];
  assert.equal(clip.status, 'blocked');
  assert.ok(codes(clip).includes('RESIDUAL_EXCEEDS_TOLERANCE'));
  assert.match(clip.reasons[0].message, /잔차/);
  assert.equal(clip.metrics.driftPpm, 0);
});

test('analyzeMulticam: 잔차가 허용 오차와 같으면 통과', () => {
  const markers = [
    [1, 1.002],
    [3, 3.02],
    [5, 5.002],
  ];
  close(estimateSync(markers).maxResidualMs, 12);
  const result = analyzeMulticam(
    makeInput([makeCandidate({ markers })], { toleranceMs: 12 }),
  );
  assert.equal(result.clips[0].status, 'pass');
  assert.equal(result.clips[0].metrics.maxResidualMs, 12);
});

test('analyzeMulticam: 드리프트가 기준을 초과하면 경고', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        markers: [
          [1, 1.002],
          [3, 3.006],
          [5, 5.01],
          [7, 7.014],
        ],
      }),
    ], { reference: { ...baseReference, startTimecodeFrame: 30 }, candidates: [
      makeCandidate({
        startTimecodeFrame: 30,
        markers: [
          [1, 1.002],
          [3, 3.006],
          [5, 5.01],
          [7, 7.014],
        ],
      }),
    ] }),
  );
  const clip = result.clips[0];
  assert.equal(clip.status, 'warning');
  assert.equal(clip.verdictKo, '경고');
  assert.ok(codes(clip).includes('DRIFT_CORRECTION_NEEDED'));
  close(clip.metrics.driftPpm, 2000);
});

test('analyzeMulticam: 드리프트가 기준과 같으면 경고 없음', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        markers: [
          [1, 1.002],
          [3, 3.006],
          [5, 5.01],
          [7, 7.014],
        ],
      }),
    ], { driftTolerancePpm: 2000 }),
  );
  assert.equal(result.clips[0].status, 'pass');
});

test('analyzeMulticam: 잠긴 클립이 이미 제안 위치면 통과', () => {
  const result = analyzeMulticam(makeInput([makeCandidate({ locked: true })]));
  assert.equal(result.clips[0].status, 'pass');
});

test('analyzeMulticam: 잠긴 클립 이동 시도는 차단', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        locked: true,
        startTimecodeFrame: 60,
        markers: [
          [1, 1.5],
          [3, 3.5],
        ],
      }),
    ], { reference: { ...baseReference, startTimecodeFrame: 60 } }),
  );
  const clip = result.clips[0];
  assert.equal(clip.status, 'blocked');
  assert.ok(codes(clip).includes('LOCKED_CLIP_MOVE'));
  assert.match(clip.reasons[0].message, /잠긴 클립/);
});

test('analyzeMulticam: 잠금 해제 클립은 이동 허용', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        locked: false,
        startTimecodeFrame: 60,
        markers: [
          [1, 1.5],
          [3, 3.5],
        ],
      }),
    ], { reference: { ...baseReference, startTimecodeFrame: 60 } }),
  );
  const clip = result.clips[0];
  assert.equal(clip.status, 'pass');
  assert.equal(clip.metrics.proposedStartFrame, 45);
});

test('analyzeMulticam: 제안 시작 프레임이 음수면 차단', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        markers: [
          [1, 1.5],
          [3, 3.5],
        ],
      }),
    ]),
  );
  const clip = result.clips[0];
  assert.equal(clip.metrics.proposedStartFrame, -15);
  assert.ok(codes(clip).includes('NEGATIVE_START_FRAME'));
  assert.equal(clip.status, 'blocked');
});

test('analyzeMulticam: 제안 시작 프레임 0은 허용', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        markers: [
          [1, 1.5],
          [3, 3.5],
        ],
      }),
    ], { reference: { ...baseReference, startTimecodeFrame: 15 } }),
  );
  assert.equal(result.clips[0].metrics.proposedStartFrame, 0);
  assert.equal(result.clips[0].status, 'pass');
});

test('analyzeMulticam: 마커 부족은 차단', () => {
  const result = analyzeMulticam(
    makeInput([makeCandidate({ markers: [[1, 1.002]] })]),
  );
  const clip = result.clips[0];
  assert.equal(clip.status, 'blocked');
  assert.ok(codes(clip).includes('INSUFFICIENT_MARKERS'));
  assert.match(clip.reasons.find((r) => r.code === 'INSUFFICIENT_MARKERS').message, /마커/);
});

test('analyzeMulticam: 마커 배열이 없어도 차단', () => {
  const result = analyzeMulticam(
    makeInput([makeCandidate({ markers: undefined })]),
  );
  assert.equal(result.clips[0].status, 'blocked');
  assert.ok(codes(result.clips[0]).includes('INSUFFICIENT_MARKERS'));
});

test('analyzeMulticam: 잘못된 마커는 차단', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        markers: [
          [1, 1.002],
          ['3', 3.003],
        ],
      }),
    ]),
  );
  const clip = result.clips[0];
  assert.equal(clip.status, 'blocked');
  assert.ok(codes(clip).includes('INVALID_MARKER'));
});

test('analyzeMulticam: 기준 시각이 같은 마커는 드리프트 추정 불가로 차단', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        markers: [
          [1, 1.1],
          [1, 1.2],
        ],
      }),
    ]),
  );
  const clip = result.clips[0];
  assert.equal(clip.status, 'blocked');
  assert.ok(codes(clip).includes('MARKER_SPREAD_INSUFFICIENT'));
});

test('analyzeMulticam: 길이 초과 경고', () => {
  const result = analyzeMulticam(
    makeInput([makeCandidate({ lengthFrames: 400 })]),
  );
  const clip = result.clips[0];
  assert.equal(clip.status, 'warning');
  assert.ok(codes(clip).includes('LENGTH_OVERFLOW'));
  assert.equal(clip.metrics.lengthOverflowFrames, 100);
});

test('analyzeMulticam: 정확히 기준 길이면 초과 경고 없음', () => {
  const result = analyzeMulticam(makeInput([makeCandidate({ lengthFrames: 300 })]));
  assert.equal(result.clips[0].status, 'pass');
  assert.equal(result.clips[0].metrics.lengthOverflowFrames, 0);
});

test('analyzeMulticam: 후보 클립 간 겹침 경고', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({ id: 'cam-b' }),
      makeCandidate({ id: 'cam-c' }),
    ]),
  );
  assert.equal(result.clips[0].status, 'warning');
  assert.ok(codes(result.clips[0]).includes('OVERLAP_WARNING'));
  assert.deepEqual(result.clips[0].metrics.overlaps, [{ with: 'cam-c', frames: 300 }]);
  assert.deepEqual(result.clips[1].metrics.overlaps, [{ with: 'cam-b', frames: 300 }]);
});

test('analyzeMulticam: 인접하지만 겹치지 않으면 경고 없음', () => {
  const result = analyzeMulticam(
    makeInput(
      [
        makeCandidate({ id: 'cam-b', lengthFrames: 100 }),
        makeCandidate({
          id: 'cam-c',
          lengthFrames: 100,
          markers: [
            [20, 10],
            [30, 20],
          ],
        }),
      ],
      {
        reference: {
          ...baseReference,
          startTimecodeFrame: 600,
          lengthFrames: 1000,
        },
      },
    ),
  );
  assert.equal(result.clips[0].metrics.proposedEndFrame, 700);
  assert.equal(result.clips[1].metrics.proposedStartFrame, 900);
  assert.equal(result.clips[0].status, 'pass');
  assert.equal(result.clips[1].status, 'pass');
  assert.deepEqual(result.clips[0].metrics.overlaps, []);
});

test('analyzeMulticam: fps 불일치 시 프레임 환산 오차 계산', () => {
  const result = analyzeMulticam(
    makeInput(
      [
        makeCandidate({
          id: 'cam-25',
          fps: 25,
          lengthFrames: 250,
          markers: [
            [2, 3],
            [4, 5],
          ],
        }),
      ],
      { reference: { ...baseReference, startTimecodeFrame: 60 } },
    ),
  );
  const clip = result.clips[0];
  assert.equal(clip.metrics.fpsMismatch, true);
  assert.equal(clip.metrics.frameConversionErrorFrames, 5);
  assert.equal(clip.metrics.candidateLengthInRefFrames, 300);
  assert.equal(clip.metrics.proposedStartFrame, 30);
  assert.ok(codes(clip).includes('FPS_MISMATCH'));
  assert.equal(clip.status, 'warning');
});

test('analyzeMulticam: 같은 fps면 환산 오차 0이고 fps 경고 없음', () => {
  const result = analyzeMulticam(makeInput([makeCandidate()]));
  const clip = result.clips[0];
  assert.equal(clip.metrics.fpsMismatch, false);
  assert.equal(clip.metrics.frameConversionErrorFrames, 0);
  assert.equal(codes(clip).includes('FPS_MISMATCH'), false);
});

test('analyzeMulticam: 샘플레이트를 결과에 보존', () => {
  const result = analyzeMulticam(
    makeInput([makeCandidate({ sampleRate: 44100 })]),
  );
  assert.equal(result.clips[0].sampleRate, 44100);
  assert.equal(result.reference.sampleRate, 48000);
});

test('analyzeMulticam: 요약 카운트와 복수 클립 상태', () => {
  const result = analyzeMulticam(
    makeInput(
      [
        makeCandidate({ id: 'pass-clip', lengthFrames: 100 }),
        makeCandidate({
          id: 'drift-clip',
          lengthFrames: 100,
          markers: [
            [30, 20],
            [32, 22.004],
            [34, 24.008],
            [36, 26.012],
          ],
        }),
        makeCandidate({
          id: 'residual-clip',
          lengthFrames: 100,
          markers: [
            [50, 29.994],
            [52, 32.006],
            [54, 33.994],
          ],
        }),
      ],
      {
        toleranceMs: 5,
        reference: {
          ...baseReference,
          startTimecodeFrame: 600,
          lengthFrames: 2000,
        },
      },
    ),
  );
  assert.equal(result.summary.total, 3);
  assert.equal(result.summary.passed, 1);
  assert.equal(result.summary.warnings, 1);
  assert.equal(result.summary.blocked, 1);
  assert.equal(result.clips[0].status, 'pass');
  assert.equal(result.clips[1].status, 'warning');
  assert.equal(result.clips[2].status, 'blocked');
  assert.equal(result.clips[0].metrics.proposedStartFrame, 600);
  assert.equal(result.clips[1].metrics.proposedStartFrame, 900);
  assert.equal(result.clips[2].metrics.proposedStartFrame, 1200);
});

test('analyzeMulticam: 차단 사유가 경고보다 우선', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        locked: true,
        startTimecodeFrame: 0,
        lengthFrames: 400,
        markers: [
          [1, 1.5],
          [3, 3.5],
        ],
      }),
    ]),
  );
  const clip = result.clips[0];
  assert.equal(clip.status, 'blocked');
  assert.ok(clip.blocks.length > 0);
  assert.ok(clip.warnings.length > 0);
});

test('analyzeMulticam: 기본 허용 오차와 드리프트 기준 적용', () => {
  const input = {
    reference: { ...baseReference },
    candidates: [makeCandidate()],
  };
  const result = analyzeMulticam(input);
  assert.equal(result.toleranceMs, 10);
  assert.equal(result.driftTolerancePpm, 500);
});

test('analyzeMulticam: 잘못된 입력은 오류', () => {
  assert.throws(() => analyzeMulticam(null), /객체/);
  assert.throws(() => analyzeMulticam({}), /reference/);
  assert.throws(
    () => analyzeMulticam({ reference: baseReference, candidates: 'nope' }),
    /배열/,
  );
  assert.throws(
    () => analyzeMulticam(makeInput([], { toleranceMs: -1 })),
    /toleranceMs/,
  );
  assert.throws(
    () => analyzeMulticam(makeInput([], { driftTolerancePpm: -1 })),
    /driftTolerancePpm/,
  );
});

test('analyzeMulticam: 클립 필드 검증', () => {
  assert.throws(
    () => analyzeMulticam(makeInput([makeCandidate({ id: '' })])),
    /id/,
  );
  assert.throws(
    () => analyzeMulticam(makeInput([makeCandidate({ fps: 0 })])),
    /fps/,
  );
  assert.throws(
    () => analyzeMulticam(makeInput([makeCandidate({ startTimecodeFrame: -1 })])),
    /startTimecodeFrame/,
  );
  assert.throws(
    () => analyzeMulticam(makeInput([makeCandidate({ lengthFrames: 1.5 })])),
    /lengthFrames/,
  );
  assert.throws(
    () => analyzeMulticam(makeInput([makeCandidate({ sampleRate: 0 })])),
    /sampleRate/,
  );
  assert.throws(
    () => analyzeMulticam(makeInput([makeCandidate({ locked: 'yes' })])),
    /locked/,
  );
  assert.throws(
    () => analyzeMulticam(makeInput([], { reference: { ...baseReference, locked: 'no' } })),
    /locked/,
  );
});

test('analyzeMulticam: 잔차·RMS는 반올림된 지표로 제공', () => {
  const result = analyzeMulticam(
    makeInput([
      makeCandidate({
        markers: [
          [1, 1.002],
          [3, 3.02],
          [5, 5.002],
        ],
      }),
    ], { toleranceMs: 20 }),
  );
  const m = result.clips[0].metrics;
  assert.equal(m.maxResidualMs, 12);
  close(m.rmsResidualMs, 8.485281, 1e-6);
  assert.equal(m.residualsMs.length, 3);
  assert.equal(m.regressionSlope, 1);
  assert.equal(m.interceptSec, 0.008);
});
