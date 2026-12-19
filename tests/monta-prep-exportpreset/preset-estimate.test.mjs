import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWorkloadFactor,
  estimateEncodingTime,
  estimateSize,
  resolveAudioBitrate,
  resolveVideoBitrate,
  suggestForSizeLimit,
} from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-estimate.mjs';

test('resolveVideoBitrate: 고정 비트레이트를 그대로 사용한다', () => {
  const result = resolveVideoBitrate({ mode: 'fixed', bitrateKbps: 12000 }, { minBitrate: 6000 });
  assert.equal(result.mode, 'fixed');
  assert.equal(result.videoKbps, 12000);
  assert.equal(result.selection, 'fixed');
  assert.equal(result.belowPolicyMin, false);
});

test('resolveVideoBitrate: 범위 모드는 target이 없으면 중간값을 사용한다', () => {
  const result = resolveVideoBitrate({ mode: 'range', minKbps: 4000, maxKbps: 8000 }, {});
  assert.equal(result.videoKbps, 6000);
  assert.equal(result.selection, 'range-midpoint');
  assert.equal(result.targetOutOfRange, false);
});

test('resolveVideoBitrate: 범위를 벗어난 target은 클램프하고 플래그를 남긴다', () => {
  const high = resolveVideoBitrate(
    { mode: 'range', minKbps: 4000, maxKbps: 8000, targetKbps: 12000 },
    {},
  );
  assert.equal(high.videoKbps, 8000);
  assert.equal(high.targetOutOfRange, true);
  assert.equal(high.selection, 'range-target-clamped');

  const low = resolveVideoBitrate(
    { mode: 'range', minKbps: 4000, maxKbps: 8000, targetKbps: 1000 },
    {},
  );
  assert.equal(low.videoKbps, 4000);
  assert.equal(low.targetOutOfRange, true);
});

test('resolveVideoBitrate: 잘못된 범위는 예외를 던진다', () => {
  assert.throws(
    () => resolveVideoBitrate({ mode: 'range', minKbps: 9000, maxKbps: 8000 }, {}),
    /minKbps/,
  );
  assert.throws(() => resolveVideoBitrate({ mode: 'fixed', bitrateKbps: 0 }, {}), /bitrateKbps/);
  assert.throws(() => resolveVideoBitrate({ mode: 'cbr' }, {}), /mode/);
});

test('resolveVideoBitrate: 정책 최소 미만 경고와 충족 불가 오류를 구분한다', () => {
  const adjustable = resolveVideoBitrate(
    { mode: 'fixed', bitrateKbps: 2000 },
    { minBitrate: 5000 },
  );
  assert.equal(adjustable.belowPolicyMin, true);
  assert.equal(adjustable.belowPolicyMinImpossible, false);
  assert.equal(adjustable.suggestedKbps, 5000);

  const impossible = resolveVideoBitrate(
    { mode: 'range', minKbps: 1000, maxKbps: 2000 },
    { minBitrate: 5000 },
  );
  assert.equal(impossible.belowPolicyMin, true);
  assert.equal(impossible.belowPolicyMinImpossible, true);
});

test('resolveVideoBitrate: 정책 최대 초과 플래그를 계산한다', () => {
  const result = resolveVideoBitrate(
    { mode: 'fixed', bitrateKbps: 12000 },
    { minBitrate: 0, maxBitrateKbps: 8000 },
  );
  assert.equal(result.abovePolicyMax, true);
  assert.equal(result.suggestedKbps, 8000);
});

test('resolveAudioBitrate: PCM은 샘플레이트×채널×16bit로 계산한다', () => {
  const result = resolveAudioBitrate({
    audioCodec: 'pcm',
    sampleRate: 48000,
    channels: 2,
  });
  assert.equal(result.audioKbps, 1536);
  assert.equal(result.selection, 'pcm-uncompressed');
});

test('resolveAudioBitrate: AAC/Opus 기본값과 3채널 이상 2배 가정', () => {
  const aac = resolveAudioBitrate({ audioCodec: 'aac', sampleRate: 48000, channels: 2 });
  assert.equal(aac.audioKbps, 128);
  assert.equal(aac.selection, 'codec-default');

  const aac6 = resolveAudioBitrate({ audioCodec: 'aac', sampleRate: 48000, channels: 6 });
  assert.equal(aac6.audioKbps, 256);

  const opus = resolveAudioBitrate({ audioCodec: 'opus', sampleRate: 48000, channels: 2 });
  assert.equal(opus.audioKbps, 96);
});

test('resolveAudioBitrate: 프리셋 오디오 비트레이트 지정을 우선한다', () => {
  const result = resolveAudioBitrate({
    audioCodec: 'aac',
    sampleRate: 48000,
    channels: 2,
    audioBitrateKbps: 192,
  });
  assert.equal(result.audioKbps, 192);
  assert.equal(result.selection, 'preset');
});

test('estimateSize: 비디오+오디오 비트레이트, 컨테이너 오버헤드, 여유율을 계산한다', () => {
  const result = estimateSize({
    videoKbps: 1000,
    audioKbps: 128,
    durationSec: 60,
    container: 'mp4',
    sizeHeadroomRatio: 0.1,
  });
  assert.equal(result.videoBytes, 7500000);
  assert.equal(result.audioBytes, 960000);
  assert.equal(result.overheadBytes, 126900);
  assert.equal(result.estimatedBytes, 8586900);
  assert.equal(result.headroomBytes, 9445590);
  assert.equal(result.containerOverheadRatio, 0.015);
});

test('estimateSize: 컨테이너별 오버헤드 비율이 적용된다', () => {
  const base = { videoKbps: 1000, audioKbps: 0, durationSec: 10 };
  const mp4 = estimateSize({ ...base, container: 'mp4' });
  const mov = estimateSize({ ...base, container: 'mov' });
  const webm = estimateSize({ ...base, container: 'webm' });
  assert.equal(mp4.estimatedBytes, 1268750);
  assert.equal(mov.estimatedBytes, 1262500);
  assert.equal(webm.estimatedBytes, 1275000);
  assert.ok(mov.estimatedBytes < mp4.estimatedBytes);
  assert.ok(mp4.estimatedBytes < webm.estimatedBytes);
});

test('estimateSize: 여유율 0이면 estimatedBytes와 headroomBytes가 같다', () => {
  const result = estimateSize({
    videoKbps: 2500,
    audioKbps: 96,
    durationSec: 12.5,
    container: 'webm',
    sizeHeadroomRatio: 0,
  });
  assert.equal(result.headroomBytes, result.estimatedBytes);
  assert.equal(result.estimatedMB, result.headroomMB);
});

test('estimateSize: 지원하지 않는 컨테이너는 예외를 던진다', () => {
  assert.throws(
    () =>
      estimateSize({
        videoKbps: 1000,
        audioKbps: 128,
        durationSec: 10,
        container: 'mkv',
      }),
    /컨테이너/,
  );
});

test('computeWorkloadFactor: 1920x1080@30은 1.0, 3840x2160@60은 8.0이다', () => {
  assert.equal(computeWorkloadFactor({ width: 1920, height: 1080, fps: 30 }), 1);
  assert.equal(computeWorkloadFactor({ width: 3840, height: 2160, fps: 60 }), 8);
  assert.equal(computeWorkloadFactor({ width: 1080, height: 1920, fps: 30 }), 1);
});

test('estimateEncodingTime: h264 1080p30 10초는 5~10초 범위로 추정한다', () => {
  const result = estimateEncodingTime({
    videoCodec: 'h264',
    width: 1920,
    height: 1080,
    fps: 30,
    durationSec: 10,
  });
  assert.equal(result.lowSec, 5);
  assert.equal(result.highSec, 10);
  assert.equal(result.workloadFactor, 1);
  assert.ok(result.assumptions.some((line) => line.includes('가정')));
});

test('estimateEncodingTime: 코덱별 상대 계수 순서가 보존된다', () => {
  const args = { width: 1920, height: 1080, fps: 30, durationSec: 20 };
  const prores = estimateEncodingTime({ ...args, videoCodec: 'prores' });
  const h264 = estimateEncodingTime({ ...args, videoCodec: 'h264' });
  const hevc = estimateEncodingTime({ ...args, videoCodec: 'hevc' });
  const av1 = estimateEncodingTime({ ...args, videoCodec: 'av1' });
  assert.ok(prores.lowSec < h264.lowSec);
  assert.ok(prores.highSec < h264.highSec);
  assert.ok(h264.lowSec < hevc.lowSec);
  assert.ok(h264.highSec < hevc.highSec);
  assert.ok(hevc.highSec <= av1.lowSec);
  assert.ok(av1.lowSec < av1.highSec);
});

test('suggestForSizeLimit: 상한 용량에 맞는 최대 길이와 비트레이트를 제안한다', () => {
  const suggestion = suggestForSizeLimit({
    maxSizeBytes: 100 * 1024 * 1024,
    totalKbps: 10000,
    container: 'mp4',
    sizeHeadroomRatio: 0.1,
    durationSec: 60,
  });
  assert.ok(suggestion.maxDurationSec > 60);
  assert.ok(suggestion.maxDurationSec < 90);
  assert.ok(suggestion.maxTotalKbps > 10000);
  assert.ok(suggestion.maxTotalKbps < 20000);
});
