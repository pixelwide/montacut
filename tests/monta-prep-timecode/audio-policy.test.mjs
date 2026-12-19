import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AudioAlignmentError,
  computeAudioAlignment,
  PolicyError,
  DEFAULT_POLICY,
  normalizePolicy,
} from '../../src/modules/monta-prep-timecode/scripts/edl/timecode-index.mjs';

test('동일 fps 25: 오디오 샘플 경계가 정확히 일치한다', () => {
  const a = computeAudioAlignment({
    sourceFps: '25',
    timelineFps: '25',
    sourceFrames: 125,
    timelineFrames: 125,
    sampleRate: 48000,
  });
  assert.equal(a.sourceSamples, 240000);
  assert.equal(a.timelineSamples, 240000);
  assert.equal(a.endSampleDelta, 0);
  assert.equal(a.endSampleMismatch, 0);
  assert.equal(a.status, 'pass');
});

test('23.976→29.97: 양쪽 모두 480480샘플로 일치한다', () => {
  const a = computeAudioAlignment({
    sourceFps: '23.976',
    timelineFps: '29.97',
    sourceFrames: 240,
    timelineFrames: 300,
    sampleRate: 48000,
  });
  assert.equal(a.sourceSamples, 480480);
  assert.equal(a.timelineSamples, 480480);
  assert.equal(a.endSampleMismatch, 0);
  assert.equal(a.status, 'pass');
  assert.ok(Math.abs(a.maxBoundaryMisalignmentSamples - 0.4) < 1e-9);
});

test('29.97 NDF→25: 480샘플 어긋남은 기본 허용 범위에서 경고다', () => {
  const a = computeAudioAlignment({
    sourceFps: '29.97',
    timelineFps: '25',
    sourceFrames: 300,
    timelineFrames: 250,
    sampleRate: 48000,
    toleranceFrames: 1,
  });
  assert.equal(a.sourceSamples, 480480);
  assert.equal(a.timelineSamples, 480000);
  assert.equal(a.endSampleDelta, -480);
  assert.equal(a.endSampleMismatch, 480);
  assert.equal(a.toleranceSamples, 1920);
  assert.equal(a.status, 'warning');
});

test('허용 오차를 좁히면 샘플 어긋남이 오류로 승격된다', () => {
  const a = computeAudioAlignment({
    sourceFps: '29.97',
    timelineFps: '25',
    sourceFrames: 300,
    timelineFrames: 250,
    sampleRate: 48000,
    toleranceFrames: 0.01,
  });
  assert.equal(a.toleranceSamples, 19);
  assert.equal(a.status, 'error');
});

test('audioToleranceSamples 명시값이 프레임 환산값을 대체한다', () => {
  const exactZero = computeAudioAlignment({
    sourceFps: '29.97',
    timelineFps: '25',
    sourceFrames: 300,
    timelineFrames: 250,
    sampleRate: 48000,
    audioToleranceSamples: 0,
  });
  assert.equal(exactZero.toleranceSamples, 0);
  assert.equal(exactZero.status, 'error');

  const exactBoundary = computeAudioAlignment({
    sourceFps: '29.97',
    timelineFps: '25',
    sourceFrames: 300,
    timelineFrames: 250,
    sampleRate: 48000,
    audioToleranceSamples: 480,
  });
  assert.equal(exactBoundary.status, 'warning');
});

test('프레임당 오디오 샘플 수 메타데이터가 정확하다', () => {
  const a = computeAudioAlignment({
    sourceFps: '25',
    timelineFps: '29.97',
    sourceFrames: 25,
    timelineFrames: 30,
    sampleRate: 48000,
  });
  assert.equal(a.sourceSamplesPerFrame, 1920);
  assert.ok(Math.abs(a.timelineSamplesPerFrame - 1601.6) < 1e-9);
});

test('오디오 계산 입력 검증 오류를 던진다', () => {
  const base = {
    sourceFps: '25',
    timelineFps: '25',
    sourceFrames: 25,
    timelineFrames: 25,
    sampleRate: 48000,
  };
  assert.throws(
    () => computeAudioAlignment({ ...base, sampleRate: 0 }),
    (error) => error instanceof AudioAlignmentError && error.code === 'INVALID_SAMPLE_RATE',
  );
  assert.throws(
    () => computeAudioAlignment({ ...base, sourceFrames: 0 }),
    (error) => error.code === 'INVALID_SOURCE_FRAMES',
  );
  assert.throws(
    () => computeAudioAlignment({ ...base, timelineFrames: 1.5 }),
    (error) => error.code === 'INVALID_TIMELINE_FRAMES',
  );
  assert.throws(
    () => computeAudioAlignment({ ...base, toleranceFrames: -1 }),
    (error) => error.code === 'INVALID_TOLERANCE_FRAMES',
  );
  assert.throws(
    () => computeAudioAlignment({ ...base, audioToleranceSamples: -5 }),
    (error) => error.code === 'INVALID_AUDIO_TOLERANCE',
  );
});

test('정책 기본값은 허용적이며 48000Hz다', () => {
  assert.deepEqual(DEFAULT_POLICY, {
    toleranceFrames: 1,
    allowDuplicates: true,
    allowDrops: true,
    audioSampleRate: 48000,
    audioToleranceSamples: null,
  });
  assert.deepEqual(normalizePolicy(), { ...DEFAULT_POLICY });
});

test('정책 부분 지정은 기본값과 병합된다', () => {
  const p = normalizePolicy({
    toleranceFrames: 0.5,
    allowDuplicates: false,
    audioSampleRate: 44100,
    audioToleranceSamples: 0,
  });
  assert.equal(p.toleranceFrames, 0.5);
  assert.equal(p.allowDuplicates, false);
  assert.equal(p.allowDrops, true);
  assert.equal(p.audioSampleRate, 44100);
  assert.equal(p.audioToleranceSamples, 0);
});

test('잘못된 정책 값은 PolicyError를 던진다', () => {
  assert.throws(
    () => normalizePolicy(null),
    (error) => error instanceof PolicyError && error.code === 'INVALID_POLICY',
  );
  assert.throws(() => normalizePolicy([]), (error) => error.code === 'INVALID_POLICY');
  assert.throws(
    () => normalizePolicy({ toleranceFrames: -1 }),
    (error) => error.code === 'INVALID_TOLERANCE_FRAMES',
  );
  assert.throws(
    () => normalizePolicy({ allowDuplicates: 'yes' }),
    (error) => error.code === 'INVALID_ALLOW_DUPLICATES',
  );
  assert.throws(
    () => normalizePolicy({ allowDrops: 1 }),
    (error) => error.code === 'INVALID_ALLOW_DROPS',
  );
  assert.throws(
    () => normalizePolicy({ audioSampleRate: 48000.5 }),
    (error) => error.code === 'INVALID_SAMPLE_RATE',
  );
  assert.throws(
    () => normalizePolicy({ audioToleranceSamples: '0' }),
    (error) => error.code === 'INVALID_AUDIO_TOLERANCE',
  );
});
