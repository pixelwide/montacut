import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION,
  inspectPreset,
  inspectTimeline,
} from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-inspect.mjs';

const baseTimeline = {
  width: 1080,
  height: 1920,
  fps: 30,
  durationSec: 30,
  audioSampleRate: 48000,
  channels: 2,
  colorSpace: 'bt709',
  isHdr: false,
};

const basePolicy = {
  allowUpscale: false,
  minBitrate: 3000,
  sizeHeadroomRatio: 0.1,
};

const basePreset = {
  name: 'test-preset',
  container: 'mp4',
  videoCodec: 'h264',
  audioCodec: 'aac',
  maxWidth: 1080,
  maxHeight: 1920,
  maxFps: 30,
  bitrate: { mode: 'fixed', bitrateKbps: 10000 },
  pixelFormat: 'yuv420p',
  colorSpace: 'bt709',
  platform: {
    maxSizeBytes: 512 * 1024 * 1024,
    maxDurationSec: 120,
  },
};

function run(overrides = {}) {
  const timeline = { ...baseTimeline, ...(overrides.timeline ?? {}) };
  const preset = {
    ...basePreset,
    ...(overrides.preset ?? {}),
    bitrate: overrides.preset?.bitrate ?? basePreset.bitrate,
    platform: overrides.preset?.platform ?? basePreset.platform,
  };
  const policy = { ...basePolicy, ...(overrides.policy ?? {}) };
  return inspectPreset(timeline, preset, policy);
}

function codes(result) {
  return result.issues.map((issue) => issue.code);
}

test('기본 프리셋은 오류/경고 없이 정상 판정된다', () => {
  const result = run();
  assert.equal(result.status, 'ok');
  assert.equal(result.ready, true);
  assert.equal(result.errorCount, 0);
  assert.equal(result.warningCount, 0);
  assert.equal(result.output.width, 1080);
  assert.equal(result.output.height, 1920);
  assert.equal(result.output.fps, 30);
  assert.equal(result.output.evenAligned, true);
});

test('webm + h264 조합은 컨테이너 비호환 오류다', () => {
  const result = run({ preset: { container: 'webm', videoCodec: 'h264', audioCodec: 'opus' } });
  assert.ok(codes(result).includes('container_video_codec_incompatible'));
  assert.equal(result.status, 'error');
  assert.equal(result.ready, false);
  const issue = result.issues.find((i) => i.code === 'container_video_codec_incompatible');
  assert.equal(issue.severity, 'error');
  assert.equal(issue.category, 'container');
});

test('mp4 + prores 조합은 컨테이너 비호환 오류다', () => {
  const result = run({
    preset: { videoCodec: 'prores', pixelFormat: 'yuv422p10le', bitrate: { mode: 'fixed', bitrateKbps: 40000 } },
  });
  assert.ok(codes(result).includes('container_video_codec_incompatible'));
  assert.equal(result.status, 'error');
});

test('webm + aac와 mp4 + pcm 오디오 조합은 오류다', () => {
  const webmAac = run({
    preset: { container: 'webm', videoCodec: 'av1', audioCodec: 'aac' },
  });
  assert.ok(codes(webmAac).includes('container_audio_codec_incompatible'));

  const mp4Pcm = run({ preset: { audioCodec: 'pcm' } });
  assert.ok(codes(mp4Pcm).includes('container_audio_codec_incompatible'));
  assert.equal(mp4Pcm.status, 'error');
});

test('mp4 + opus 조합은 호환 경고(caution)로 분류된다', () => {
  const result = run({ preset: { audioCodec: 'opus' } });
  assert.ok(codes(result).includes('container_audio_codec_caution'));
  assert.equal(result.status, 'warning');
  assert.equal(result.ready, true);
});

test('코덱이 지원하지 않는 픽셀 포맷은 오류다', () => {
  const result = run({ preset: { pixelFormat: 'yuv422p10le' } });
  assert.ok(codes(result).includes('pixel_format_incompatible'));
  assert.equal(result.status, 'error');
  const issue = result.issues.find((i) => i.code === 'pixel_format_incompatible');
  assert.ok(issue.details.supportedPixelFormats.includes('yuv420p'));
});

test('해상도 상한 초과는 경고와 짝수 정렬 다운스케일 제안을 남긴다', () => {
  const result = run({
    timeline: { width: 3840, height: 2160, fps: 30 },
    preset: { maxWidth: 1920, maxHeight: 1080 },
  });
  const issue = result.issues.find((i) => i.code === 'resolution_exceeds_cap');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.details.suggestedWidth, 1920);
  assert.equal(issue.details.suggestedHeight, 1080);
  assert.equal(result.output.width, 1920);
  assert.equal(result.output.height, 1080);
  assert.equal(result.output.downscaled, true);
});

test('fps 상한 초과는 경고와 제안 fps를 남긴다', () => {
  const result = run({
    timeline: { fps: 60 },
    preset: { maxFps: 30 },
  });
  const issue = result.issues.find((i) => i.code === 'fps_cap_exceeded');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.details.suggestedFps, 30);
  assert.equal(result.output.fps, 30);
});

test('업스케일 필요: 정책 허용 시 경고, 불허 시 오류다', () => {
  const allowed = run({
    timeline: { width: 1280, height: 720, fps: 30 },
    preset: { maxWidth: 1920, maxHeight: 1080, targetWidth: 1920, targetHeight: 1080 },
    policy: { allowUpscale: true },
  });
  assert.ok(codes(allowed).includes('upscale_required'));
  assert.equal(allowed.status, 'warning');
  assert.equal(allowed.output.upscaled, true);
  assert.equal(allowed.output.width, 1920);

  const blocked = run({
    timeline: { width: 1280, height: 720, fps: 30 },
    preset: { maxWidth: 1920, maxHeight: 1080, targetWidth: 1920, targetHeight: 1080 },
    policy: { allowUpscale: false },
  });
  const issue = blocked.issues.find((i) => i.code === 'upscale_not_allowed');
  assert.ok(issue);
  assert.equal(issue.severity, 'error');
  assert.equal(blocked.status, 'error');
  assert.equal(issue.details.suggestedWidth, 1280);
});

test('목표 해상도가 상한을 넘으면 오류다', () => {
  const result = run({
    timeline: { width: 1280, height: 720, fps: 30 },
    preset: { maxWidth: 1920, maxHeight: 1080, targetWidth: 3840, targetHeight: 2160 },
    policy: { allowUpscale: true },
  });
  assert.ok(codes(result).includes('target_resolution_exceeds_cap'));
  assert.equal(result.status, 'error');
});

test('목표 해상도로의 다운스케일은 경고로 표시된다', () => {
  const result = run({
    timeline: { width: 1920, height: 1080, fps: 30 },
    preset: { maxWidth: 3840, maxHeight: 2160, targetWidth: 1280, targetHeight: 720 },
  });
  assert.ok(codes(result).includes('downscale_to_target'));
  assert.equal(result.output.width, 1280);
  assert.equal(result.output.height, 720);
  assert.equal(result.output.downscaled, true);
});

test('홀수 해상도는 짝수 정렬 경고를 남긴다', () => {
  const result = run({
    timeline: { width: 1919, height: 1079, fps: 30 },
    preset: { maxWidth: 1920, maxHeight: 1080 },
  });
  assert.ok(codes(result).includes('odd_dimensions_even_aligned'));
  assert.equal(result.output.width, 1918);
  assert.equal(result.output.height, 1078);
  assert.equal(result.output.evenAligned, true);
});

test('HDR 타임라인을 SDR 프리셋으로 내보내면 톤매핑 경고가 난다', () => {
  const result = run({
    timeline: { colorSpace: 'bt2020', isHdr: true },
    preset: { colorSpace: 'bt709', supportsHdr: false },
  });
  const issue = result.issues.find((i) => i.code === 'hdr_to_sdr_tonemap_required');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(result.output.hdrToSdrTonemap, true);
  assert.equal(result.output.hdr, false);
  assert.equal(result.output.colorSpace, 'bt709');
  assert.ok(!codes(result).includes('colorspace_conversion_required'));
});

test('HDR 타임라인을 HDR 지원 bt2020 프리셋으로 내보내면 톤매핑이 없다', () => {
  const result = run({
    timeline: { colorSpace: 'bt2020', isHdr: true },
    preset: { colorSpace: 'bt2020', supportsHdr: true, videoCodec: 'hevc', pixelFormat: 'yuv420p10le' },
  });
  assert.ok(!codes(result).includes('hdr_to_sdr_tonemap_required'));
  assert.equal(result.output.hdrToSdrTonemap, false);
  assert.equal(result.output.hdr, true);
  assert.equal(result.output.colorSpaceConversion, false);
});

test('SDR 색공간이 다르면 색공간 변환 경고가 난다', () => {
  const result = run({
    timeline: { colorSpace: 'bt709', isHdr: false },
    preset: { colorSpace: 'bt2020', supportsHdr: false },
  });
  const issue = result.issues.find((i) => i.code === 'colorspace_conversion_required');
  assert.ok(issue);
  assert.equal(issue.details.from, 'bt709');
  assert.equal(issue.details.to, 'bt2020');
  assert.equal(result.output.colorSpaceConversion, true);
  assert.equal(result.output.hdr, false);
});

test('오디오 샘플레이트 비호환은 리샘플 경고를 남긴다', () => {
  const result = run({
    timeline: { audioSampleRate: 44100 },
    preset: { container: 'webm', videoCodec: 'av1', audioCodec: 'opus' },
  });
  const issue = result.issues.find((i) => i.code === 'audio_sample_rate_resample_required');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.details.suggestedSampleRate, 48000);
});

test('오디오 채널이 지원 범위를 넘으면 오류다', () => {
  const result = run({ timeline: { channels: 10 } });
  assert.ok(codes(result).includes('audio_channels_unsupported'));
  assert.equal(result.status, 'error');
});

test('범위를 벗어난 목표 비트레이트는 보정 경고를 남긴다', () => {
  const result = run({
    preset: {
      bitrate: { mode: 'range', minKbps: 4000, maxKbps: 8000, targetKbps: 12000 },
    },
  });
  const issue = result.issues.find((i) => i.code === 'bitrate_target_out_of_range');
  assert.ok(issue);
  assert.equal(issue.details.selectedKbps, 8000);
  assert.equal(result.bitrate.videoKbps, 8000);
});

test('정책 최소 비트레이트 미만은 경고와 제안값을 남긴다', () => {
  const result = run({
    preset: { bitrate: { mode: 'fixed', bitrateKbps: 2000 } },
    policy: { minBitrate: 5000 },
  });
  const issue = result.issues.find((i) => i.code === 'bitrate_below_policy_minimum');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.details.suggestedKbps, 5000);
  assert.equal(result.status, 'warning');
});

test('범위 최대가 정책 최소보다 낮으면 충족 불가 오류다', () => {
  const result = run({
    preset: { bitrate: { mode: 'range', minKbps: 1000, maxKbps: 2000 } },
    policy: { minBitrate: 5000 },
  });
  const issue = result.issues.find((i) => i.code === 'bitrate_below_policy_minimum');
  assert.ok(issue);
  assert.equal(issue.severity, 'error');
  assert.equal(result.status, 'error');
});

test('정책 최대 비트레이트 초과는 경고다', () => {
  const result = run({
    preset: { bitrate: { mode: 'fixed', bitrateKbps: 12000 } },
    policy: { minBitrate: 3000, maxBitrateKbps: 8000 },
  });
  const issue = result.issues.find((i) => i.code === 'bitrate_above_policy_maximum');
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.details.suggestedKbps, 8000);
});

test('플랫폼 용량 상한 초과는 오류와 맞춤 제안을 남긴다', () => {
  const result = run({
    timeline: { durationSec: 60 },
    preset: {
      bitrate: { mode: 'fixed', bitrateKbps: 50000 },
      platform: { maxSizeBytes: 10 * 1024 * 1024, maxDurationSec: 120 },
    },
    policy: { sizeHeadroomRatio: 0 },
  });
  const issue = result.issues.find((i) => i.code === 'upload_size_exceeded');
  assert.ok(issue);
  assert.equal(issue.severity, 'error');
  assert.ok(issue.details.excessBytes > 0);
  assert.ok(issue.details.maxDurationSecForLimit > 0);
  assert.ok(issue.details.maxDurationSecForLimit < 60);
  assert.equal(result.platform.sizeWithinLimit, false);
});

test('플랫폼 길이 상한 초과는 오류다', () => {
  const result = run({
    timeline: { durationSec: 30 },
    preset: { platform: { maxSizeBytes: 512 * 1024 * 1024, maxDurationSec: 20 } },
  });
  const issue = result.issues.find((i) => i.code === 'upload_duration_exceeded');
  assert.ok(issue);
  assert.equal(issue.severity, 'error');
  assert.equal(issue.details.excessSec, 10);
  assert.equal(result.platform.durationWithinLimit, false);
});

test('용량/길이 상한 이내면 플랫폼 오류가 없다', () => {
  const result = run();
  assert.equal(result.platform.sizeWithinLimit, true);
  assert.equal(result.platform.durationWithinLimit, true);
  assert.ok(result.platform.sizeUtilizationPct > 0);
  assert.ok(result.platform.sizeUtilizationPct < 100);
});

test('inspectTimeline: 계획 구조와 요약 카운트를 반환한다', () => {
  const plan = inspectTimeline({
    timeline: baseTimeline,
    policy: basePolicy,
    presets: [
      basePreset,
      { ...basePreset, name: 'webm-bad', container: 'webm', videoCodec: 'h264', audioCodec: 'opus' },
      { ...basePreset, name: 'mp4-opus', audioCodec: 'opus' },
    ],
  });
  assert.equal(plan.schemaVersion, SCHEMA_VERSION);
  assert.equal(plan.timeline.colorSpace, 'bt709');
  assert.equal(plan.presets.length, 3);
  assert.deepEqual(plan.summary, {
    total: 3,
    ok: 1,
    warning: 1,
    error: 1,
    ready: 2,
    blocked: 1,
    allReady: false,
  });
  assert.ok(Array.isArray(plan.assumptions));
  assert.ok(plan.disclaimer.includes('제안'));
});

test('inspectTimeline: 동일 입력은 항상 동일한 JSON을 만든다', () => {
  const input = {
    timeline: baseTimeline,
    policy: basePolicy,
    presets: [basePreset],
  };
  const a = JSON.stringify(inspectTimeline(input));
  const b = JSON.stringify(inspectTimeline(input));
  assert.equal(a, b);
});

test('inspectTimeline: 중복 프리셋 이름은 예외를 던진다', () => {
  assert.throws(
    () =>
      inspectTimeline({
        timeline: baseTimeline,
        policy: basePolicy,
        presets: [basePreset, { ...basePreset }],
      }),
    /중복/,
  );
});

test('inspectTimeline: 빈 프리셋 배열은 예외를 던진다', () => {
  assert.throws(
    () => inspectTimeline({ timeline: baseTimeline, policy: basePolicy, presets: [] }),
    /presets/,
  );
});

test('validate: 잘못된 타임라인/프리셋 입력은 예외를 던진다', () => {
  assert.throws(
    () => inspectTimeline({ timeline: { ...baseTimeline, width: 0 }, presets: [basePreset] }),
    /timeline.width/,
  );
  assert.throws(
    () =>
      inspectTimeline({
        timeline: { ...baseTimeline, colorSpace: 'cmyk' },
        presets: [basePreset],
      }),
    /colorSpace/,
  );
  assert.throws(
    () =>
      inspectTimeline({
        timeline: baseTimeline,
        presets: [{ ...basePreset, container: 'mkv' }],
      }),
    /container/,
  );
  assert.throws(
    () =>
      inspectTimeline({
        timeline: baseTimeline,
        presets: [{ ...basePreset, bitrate: { mode: 'range', minKbps: 9000, maxKbps: 1000 } }],
      }),
    /minKbps/,
  );
});
