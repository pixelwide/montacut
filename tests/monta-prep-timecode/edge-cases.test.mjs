import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AnalyzerInputError,
  FpsError,
  MappingError,
  AudioAlignmentError,
  PolicyError,
  DEFAULT_POLICY,
  normalizeFps,
  normalizePolicy,
  validateTimecode,
  framesPerDay,
  parseTimecode,
  framesToTimecode,
  frameToSeconds,
  secondsToFrame,
  computeTimelineFrameCount,
  buildFrameMapping,
  computeAudioAlignment,
  analyzeTimeline,
  statusLabel,
} from '../../src/modules/monta-prep-timecode/scripts/edl/timecode-index.mjs';

function clip(overrides = {}) {
  return {
    id: 'A',
    label: '테스트 클립',
    sourceFps: 25,
    dropFrame: false,
    startTimecode: '00:00:00:00',
    lengthFrames: 25,
    ...overrides,
  };
}

function input(overrides = {}) {
  return {
    name: '경계 테스트',
    timeline: { fps: 25, dropFrame: false, startTimecode: '00:00:00:00' },
    policy: {},
    clips: [clip()],
    ...overrides,
  };
}

test('analyzer: timelineStartTimecode null은 미지정으로 처리한다(문서 스키마 호환)', () => {
  const report = analyzeTimeline(
    input({
      clips: [
        clip({ id: 'A', timelineStartTimecode: null, lengthFrames: 25 }),
        clip({ id: 'B', timelineStartTimecode: null, lengthFrames: 25 }),
      ],
    })
  );
  assert.equal(report.clips[0].timelinePlacement.explicitStart, false);
  assert.equal(report.clips[0].timelinePlacement.startFrame, 0);
  assert.equal(report.clips[0].timelinePlacement.errors.length, 0);
  assert.equal(report.clips[1].timelinePlacement.startFrame, 25);
  assert.equal(report.summary.overallStatus, 'pass');
});

test('analyzer: 희소 clips 배열의 빈 슬롯을 조용히 건너뛰지 않고 INVALID_CLIP을 낸다', () => {
  const clips = new Array(2);
  clips[1] = clip({ id: 'B' });
  assert.throws(
    () => analyzeTimeline(input({ clips })),
    (error) => error instanceof AnalyzerInputError && error.code === 'INVALID_CLIP'
  );
});

test('analyzer: 잘못된 매핑 전략은 MappingError(INVALID_STRATEGY)로 전달된다', () => {
  assert.throws(
    () => analyzeTimeline(input({ clips: [clip({ strategy: 'linear' })] })),
    (error) => error instanceof MappingError && error.code === 'INVALID_STRATEGY'
  );
});

test('analyzer: DF 타임라인 기본 시작 타임코드와 24시간 랩어라운드를 처리한다', () => {
  const report = analyzeTimeline({
    timeline: { fps: 29.97, dropFrame: true },
    clips: [
      clip({
        id: 'A',
        sourceFps: 29.97,
        dropFrame: true,
        startTimecode: '00:00:00;00',
        lengthFrames: 30,
        timelineStartTimecode: '23:59:59;29',
      }),
    ],
  });
  assert.equal(report.timeline.startTimecode, '00:00:00;00');
  assert.equal(report.clips[0].timelinePlacement.startFrame, 2589407);
  assert.equal(report.clips[0].timelinePlacement.startTimecode, '23:59:59;29');
  assert.equal(report.clips[0].timelinePlacement.endTimecode, '00:00:00;29');
  assert.equal(report.clips[0].status, 'pass');
});

test('analyzer: 정책 null은 기본값으로 처리되고 빈 문자열 placement는 오류다', () => {
  const report = analyzeTimeline(
    input({
      policy: null,
      clips: [clip({ timelineStartTimecode: '' })],
    })
  );
  assert.deepEqual(report.policy, { ...DEFAULT_POLICY });
  assert.equal(report.clips[0].timelinePlacement.explicitStart, true);
  assert.equal(report.clips[0].timelinePlacement.errors[0].code, 'INVALID_FORMAT');
  assert.equal(report.clips[0].status, 'error');
});

test('policy: 명시적 undefined 필드는 기본값으로 되돌리고 알 수 없는 키는 무시한다', () => {
  const p = normalizePolicy({
    toleranceFrames: undefined,
    allowDuplicates: undefined,
    audioSampleRate: undefined,
    audioToleranceSamples: undefined,
    unknownKey: 123,
  });
  assert.deepEqual(p, { ...DEFAULT_POLICY });
  assert.throws(
    () => normalizePolicy({ audioToleranceSamples: Infinity }),
    (error) => error instanceof PolicyError && error.code === 'INVALID_AUDIO_TOLERANCE'
  );
});

test('report: statusLabel은 프로토타입 키를 문자열로 반환한다', () => {
  assert.equal(statusLabel('pass'), '통과');
  assert.equal(statusLabel('constructor'), 'constructor');
  assert.equal(statusLabel('toString'), 'toString');
  assert.equal(statusLabel(undefined), 'undefined');
});

test('fps: 유리수 문자열 공백/소수 표기와 잘못된 객체 입력 경계', () => {
  assert.equal(normalizeFps(' 24000 / 1001 ').id, '23.976');
  assert.equal(normalizeFps('30000.0/1001.0').id, '29.97');
  for (const bad of ['constructor', '__proto__', [], { num: 0, den: 1001 }, { num: 25 }]) {
    assert.throws(
      () => normalizeFps(bad),
      (error) => error instanceof FpsError && error.code === 'UNSUPPORTED_FPS',
      `bad=${JSON.stringify(bad)}`
    );
  }
});

test('timecode: 24시간 경계와 비문자열/DF 미지원 검증 결과를 점검한다', () => {
  assert.equal(framesPerDay('29.97', { dropFrame: true }), 2589408);
  assert.equal(framesToTimecode(2589407, '29.97', { dropFrame: true }), '23:59:59;29');
  assert.throws(
    () => framesToTimecode(2589408, '29.97', { dropFrame: true }),
    (error) => error.code === 'FRAME_OUT_OF_RANGE'
  );
  const nonString = validateTimecode(123, '25', { dropFrame: false });
  assert.equal(nonString.valid, false);
  assert.equal(nonString.errors[0].code, 'INVALID_FORMAT');
  const unsupported = validateTimecode('00:00:01;00', '25', { dropFrame: true });
  assert.ok(unsupported.errors.some((e) => e.code === 'DROP_FRAME_UNSUPPORTED'));
  assert.equal(parseTimecode('23:59:59;29', '29.97', { dropFrame: true }), 2589407);
});

test('timecode: 초/프레임 변환의 비유한값과 반올림 경계', () => {
  assert.throws(
    () => frameToSeconds(NaN, '25'),
    (error) => error.code === 'NON_FINITE_FRAME'
  );
  assert.throws(
    () => secondsToFrame(Infinity, '25'),
    (error) => error.code === 'NON_FINITE_SECONDS'
  );
  assert.equal(secondsToFrame(0.999999, '25', 'floor'), 24);
  assert.equal(secondsToFrame(0.999999, '25', 'ceil'), 25);
  assert.equal(secondsToFrame(-1, '25', 'round'), -25);
});

test('mapping: 1프레임 클립과 floor/ceil 전략의 중복·누락 경계', () => {
  assert.equal(computeTimelineFrameCount(1, '23.976', '29.97'), 1);
  assert.throws(
    () => computeTimelineFrameCount(0, '25', '25'),
    (error) => error instanceof MappingError && error.code === 'INVALID_LENGTH'
  );
  const single = buildFrameMapping({
    sourceFps: '25',
    timelineFps: '25',
    lengthFrames: 1,
  });
  assert.equal(single.timelineFrames, 1);
  assert.deepEqual(single.timelineToSource, [0]);
  const floorMap = buildFrameMapping({
    sourceFps: '23.976',
    timelineFps: '29.97',
    lengthFrames: 240,
    strategy: 'floor',
  });
  assert.equal(floorMap.timelineToSource.length, 300);
  assert.equal(floorMap.duplicates.count + floorMap.drops.count > 0, true);
});

test('audio: 허용 오차 경계와 비유한/비정수 입력 검증', () => {
  const base = {
    sourceFps: '29.97',
    timelineFps: '25',
    sourceFrames: 300,
    timelineFrames: 250,
    sampleRate: 48000,
  };
  const exact = computeAudioAlignment({ ...base, audioToleranceSamples: 480 });
  assert.equal(exact.status, 'warning');
  assert.equal(computeAudioAlignment({ ...base, audioToleranceSamples: 479 }).status, 'error');
  assert.throws(
    () => computeAudioAlignment({ ...base, sampleRate: NaN }),
    (error) => error instanceof AudioAlignmentError && error.code === 'INVALID_SAMPLE_RATE'
  );
  assert.throws(
    () => computeAudioAlignment({ ...base, toleranceFrames: Infinity }),
    (error) => error.code === 'INVALID_TOLERANCE_FRAMES'
  );
  assert.throws(
    () => computeAudioAlignment({ ...base, audioToleranceSamples: NaN }),
    (error) => error.code === 'INVALID_AUDIO_TOLERANCE'
  );
});
