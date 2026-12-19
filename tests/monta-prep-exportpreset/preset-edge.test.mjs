import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import * as api from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-index.mjs';
import {
  inspectPreset,
  inspectTimeline,
  normalizePolicy,
  validateTimeline,
  validatePreset,
} from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-inspect.mjs';
import {
  alignEvenDown,
  fitWithinCaps,
  resolveGeometry,
} from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-geometry.mjs';
import {
  estimateSize,
  resolveAudioBitrate,
  resolveVideoBitrate,
  suggestForSizeLimit,
} from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-estimate.mjs';
import { renderMarkdown } from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-report.mjs';
import { runSampleFile } from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-cli.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src/modules/monta-prep-exportpreset');
const cliPath = path.join(root, 'scripts', 'export', 'preset-cli.mjs');

const timeline = {
  width: 1080,
  height: 1920,
  fps: 30,
  durationSec: 30,
  audioSampleRate: 48000,
  channels: 2,
  colorSpace: 'bt709',
  isHdr: false,
};

const policy = { allowUpscale: false, minBitrate: 3000, sizeHeadroomRatio: 0.1 };

const preset = {
  name: 'edge-preset',
  container: 'mp4',
  videoCodec: 'h264',
  audioCodec: 'aac',
  maxWidth: 1080,
  maxHeight: 1920,
  maxFps: 30,
  bitrate: { mode: 'fixed', bitrateKbps: 10000 },
  pixelFormat: 'yuv420p',
  colorSpace: 'bt709',
  platform: { maxSizeBytes: 512 * 1024 * 1024, maxDurationSec: 120 },
};

function codes(result) {
  return result.issues.map((issue) => issue.code);
}

test('index 재수출: 통합 진입점에서 주요 공개 API를 모두 제공한다', () => {
  for (const name of [
    'SCHEMA_VERSION',
    'inspectTimeline',
    'inspectPreset',
    'renderMarkdown',
    'resolveGeometry',
    'fitWithinCaps',
    'alignEvenDown',
    'resolveVideoBitrate',
    'resolveAudioBitrate',
    'estimateSize',
    'estimateEncodingTime',
    'suggestForSizeLimit',
    'normalizePolicy',
    'validateTimeline',
    'validatePreset',
  ]) {
    assert.ok(name in api, `누락된 공개 API: ${name}`);
  }
});

test('inspectTimeline: 희소 presets 배열의 빈 슬롯을 예외로 처리한다', () => {
  const sparseTail = new Array(2);
  sparseTail[0] = preset;
  assert.throws(
    () => inspectTimeline({ timeline, policy, presets: sparseTail }),
    /presets\[1\]/,
  );

  const sparseHead = new Array(2);
  sparseHead[1] = preset;
  assert.throws(
    () => inspectTimeline({ timeline, policy, presets: sparseHead }),
    /presets\[0\]/,
  );
});

test('inspectTimeline: 공백만 다른 중복 프리셋 이름도 중복으로 잡는다', () => {
  assert.throws(
    () =>
      inspectTimeline({
        timeline,
        policy,
        presets: [preset, { ...preset, name: `  ${preset.name}  ` }],
      }),
    /중복/,
  );
});

test('resolveVideoBitrate: null/비객체 policy는 명확한 TypeError를 던진다', () => {
  const bitrate = { mode: 'fixed', bitrateKbps: 5000 };
  assert.throws(() => resolveVideoBitrate(bitrate, null), /policy/);
  assert.throws(() => resolveVideoBitrate(bitrate, []), /policy/);
  assert.throws(() => resolveVideoBitrate(bitrate, 'strict'), /policy/);
  // 생략(undefined)은 기본 정책으로 허용한다.
  assert.equal(resolveVideoBitrate(bitrate).videoKbps, 5000);
});

test('resolveVideoBitrate: 경계값(범위 양끝, min==max, 정책 경계)은 이탈로 보지 않는다', () => {
  const atMin = resolveVideoBitrate(
    { mode: 'range', minKbps: 4000, maxKbps: 8000, targetKbps: 4000 },
    {},
  );
  assert.equal(atMin.targetOutOfRange, false);
  assert.equal(atMin.selection, 'range-target');

  const atMax = resolveVideoBitrate(
    { mode: 'range', minKbps: 4000, maxKbps: 8000, targetKbps: 8000 },
    {},
  );
  assert.equal(atMax.targetOutOfRange, false);
  assert.equal(atMax.videoKbps, 8000);

  const same = resolveVideoBitrate({ mode: 'range', minKbps: 5000, maxKbps: 5000 }, {});
  assert.equal(same.videoKbps, 5000);
  assert.equal(same.selection, 'range-midpoint');

  const exactMin = resolveVideoBitrate(
    { mode: 'fixed', bitrateKbps: 5000 },
    { minBitrate: 5000 },
  );
  assert.equal(exactMin.belowPolicyMin, false);
  assert.equal(exactMin.suggestedKbps, null);

  const exactMax = resolveVideoBitrate(
    { mode: 'fixed', bitrateKbps: 8000 },
    { minBitrate: 0, maxBitrateKbps: 8000 },
  );
  assert.equal(exactMax.abovePolicyMax, false);
});

test('suggestForSizeLimit: 지원하지 않는 컨테이너는 NaN 대신 예외를 던진다', () => {
  assert.throws(
    () =>
      suggestForSizeLimit({
        maxSizeBytes: 1000,
        totalKbps: 1000,
        container: 'mkv',
        sizeHeadroomRatio: 0.1,
        durationSec: 10,
      }),
    /컨테이너/,
  );
});

test('suggestForSizeLimit: 총 비트레이트 0이면 최대 길이는 null, 최대 비트레이트는 계산한다', () => {
  const suggestion = suggestForSizeLimit({
    maxSizeBytes: 1000,
    totalKbps: 0,
    container: 'mp4',
    sizeHeadroomRatio: 0,
    durationSec: 10,
  });
  assert.equal(suggestion.maxDurationSec, null);
  assert.ok(suggestion.maxTotalKbps > 0);
});

test('normalizePolicy: 경계값과 잘못된 정책 입력을 검증한다', () => {
  assert.deepEqual(normalizePolicy(), {
    allowUpscale: true,
    minBitrate: 0,
    sizeHeadroomRatio: 0.1,
    maxBitrateKbps: null,
  });
  assert.equal(normalizePolicy({ minBitrate: 0, maxBitrateKbps: 100 }).maxBitrateKbps, 100);
  assert.throws(() => normalizePolicy({ minBitrate: 5000, maxBitrateKbps: 4000 }), /maxBitrateKbps/);
  assert.throws(() => normalizePolicy({ allowUpscale: 'yes' }), /allowUpscale/);
  assert.throws(() => normalizePolicy({ sizeHeadroomRatio: -0.1 }), /sizeHeadroomRatio/);
  assert.throws(() => normalizePolicy(null), /policy/);
});

test('validateTimeline: isHdr 기본값과 색공간 별칭, 잘못된 타입을 처리한다', () => {
  const normalized = validateTimeline({ ...timeline, colorSpace: 'BT.2020' });
  assert.equal(normalized.colorSpace, 'bt2020');
  assert.equal(normalized.isHdr, false);
  assert.throws(
    () => validateTimeline({ ...timeline, isHdr: 'true' }),
    /isHdr/,
  );
  assert.throws(
    () => validateTimeline({ ...timeline, channels: 2.5 }),
    /channels/,
  );
});

test('validatePreset: 코덱별 기본 픽셀 포맷과 선택 필드 기본값을 채운다', () => {
  const prores = validatePreset(
    {
      ...preset,
      videoCodec: 'prores',
      pixelFormat: undefined,
      platform: undefined,
    },
    0,
  );
  assert.equal(prores.pixelFormat, 'yuv422p10le');
  assert.deepEqual(prores.platform, { maxSizeBytes: null, maxDurationSec: null });

  const hevc = validatePreset(
    { ...preset, videoCodec: 'hevc', pixelFormat: undefined },
    0,
  );
  assert.equal(hevc.pixelFormat, 'yuv420p');

  const trimmed = validatePreset(
    { ...preset, name: '  named  ', pixelFormat: '  yuv420p  ' },
    0,
  );
  assert.equal(trimmed.name, 'named');
  assert.equal(trimmed.pixelFormat, 'yuv420p');
});

test('validatePreset: platform null은 빈 플랫폼으로, 배열/0 비트레이트는 오류로 처리한다', () => {
  const withNullPlatform = validatePreset({ ...preset, platform: null }, 0);
  assert.deepEqual(withNullPlatform.platform, { maxSizeBytes: null, maxDurationSec: null });
  assert.throws(() => validatePreset({ ...preset, platform: [] }, 0), /platform/);
  assert.throws(
    () => validatePreset({ ...preset, audioBitrateKbps: 0 }, 0),
    /audioBitrateKbps/,
  );
  assert.throws(
    () => validatePreset({ ...preset, targetWidth: 1080.5 }, 0),
    /targetWidth/,
  );
});

test('오디오 채널 상한 경계: 8채널은 허용, 9채널은 오류다', () => {
  const eight = inspectPreset({ ...timeline, channels: 8 }, preset, policy);
  assert.ok(!codes(eight).includes('audio_channels_unsupported'));

  const nine = inspectPreset({ ...timeline, channels: 9 }, preset, policy);
  assert.ok(codes(nine).includes('audio_channels_unsupported'));
  assert.equal(nine.status, 'error');
});

test('오디오 샘플레이트: 지원값은 무변환, 미지원값만 리샘플 경고를 남긴다', () => {
  const aac44100 = inspectPreset({ ...timeline, audioSampleRate: 44100 }, preset, policy);
  assert.ok(!codes(aac44100).includes('audio_sample_rate_resample_required'));

  const opus44100 = inspectPreset(
    { ...timeline, audioSampleRate: 44100 },
    { ...preset, container: 'webm', videoCodec: 'av1', audioCodec: 'opus' },
    policy,
  );
  const issue = opus44100.issues.find(
    (i) => i.code === 'audio_sample_rate_resample_required',
  );
  assert.ok(issue);
  assert.equal(issue.details.suggestedSampleRate, 48000);

  const pcm96k = inspectPreset(
    { ...timeline, audioSampleRate: 96000 },
    { ...preset, container: 'mov', videoCodec: 'prores', pixelFormat: 'yuv422p10le', audioCodec: 'pcm', bitrate: { mode: 'fixed', bitrateKbps: 40000 } },
    policy,
  );
  assert.ok(!codes(pcm96k).includes('audio_sample_rate_resample_required'));
  assert.equal(pcm96k.bitrate.audioKbps, 3072);
});

test('geometry: 상한 한 축만 지정(null)해도 비율을 유지해 맞춘다', () => {
  const fit = fitWithinCaps(1920, 1080, null, 720);
  assert.equal(fit.width, 1280);
  assert.equal(fit.height, 720);
  assert.equal(fit.evenAligned, true);
  assert.throws(() => fitWithinCaps(1920, 1080, 0, 720), /maxWidth/);
});

test('geometry: 상한과 fps가 정확히 같으면 초과로 보지 않는다', () => {
  const geometry = resolveGeometry({
    timeline: { ...timeline, width: 1080, height: 1920, fps: 30 },
    preset,
    policy,
  });
  assert.equal(geometry.capExceeded, false);
  assert.equal(geometry.fpsCapExceeded, false);
  assert.equal(geometry.width, 1080);
  assert.equal(geometry.height, 1920);
  assert.equal(geometry.fps, 30);
});

test('geometry: 목표 해상도가 상한과 같으면 초과 오류가 아니다', () => {
  const result = inspectPreset(
    { ...timeline, width: 1280, height: 720, fps: 30 },
    { ...preset, maxWidth: 1920, maxHeight: 1080, targetWidth: 1920, targetHeight: 1080 },
    { ...policy, allowUpscale: true },
  );
  assert.ok(codes(result).includes('upscale_required'));
  assert.ok(!codes(result).includes('target_resolution_exceeds_cap'));
});

test('geometry: 한 축 목표만 지정(높이)해도 비율로 다른 축을 계산한다', () => {
  const geometry = resolveGeometry({
    timeline: { ...timeline, width: 1920, height: 1080, fps: 30 },
    preset: { maxWidth: 3840, maxHeight: 2160, maxFps: 30, targetHeight: 720 },
    policy,
  });
  assert.equal(geometry.targetHeight, 720);
  assert.equal(geometry.targetWidth, 1280);
  assert.equal(geometry.targetSmaller, true);
});

test('geometry: 목표 치수는 짝수 최근접 정렬되고 minWidth/minHeight 별칭을 지원한다', () => {
  const geometry = resolveGeometry({
    timeline: { ...timeline, width: 1920, height: 1080, fps: 30 },
    preset: { maxWidth: 3840, maxHeight: 2160, maxFps: 30, minWidth: 1281, minHeight: 721 },
    policy,
  });
  assert.equal(geometry.targetWidth, 1282);
  assert.equal(geometry.targetHeight, 722);
  assert.equal(geometry.targetSmaller, true);
});

test('geometry: 상한을 한 축만 넘어도 targetExceedsCap 오류를 낸다', () => {
  const result = inspectPreset(
    { ...timeline, width: 1280, height: 720, fps: 30 },
    { ...preset, maxWidth: 1920, maxHeight: 1080, targetWidth: 1920, targetHeight: 1200 },
    { ...policy, allowUpscale: true },
  );
  assert.ok(codes(result).includes('target_resolution_exceeds_cap'));
  assert.equal(result.status, 'error');
});

test('HDR 판정: bt2020이라도 supportsHdr=false면 톤매핑, HDR 지원이어도 bt709면 톤매핑이다', () => {
  const unsupported = inspectPreset(
    { ...timeline, colorSpace: 'bt2020', isHdr: true },
    { ...preset, colorSpace: 'bt2020', supportsHdr: false },
    policy,
  );
  assert.ok(codes(unsupported).includes('hdr_to_sdr_tonemap_required'));
  assert.equal(unsupported.output.hdr, false);

  const bt709 = inspectPreset(
    { ...timeline, colorSpace: 'bt2020', isHdr: true },
    { ...preset, colorSpace: 'bt709', supportsHdr: true },
    policy,
  );
  assert.ok(codes(bt709).includes('hdr_to_sdr_tonemap_required'));
  assert.equal(bt709.output.hdrToSdrTonemap, true);
});

test('색공간 판정: SDR bt709을 bt2020으로 내보내면 변환 경고만 남는다', () => {
  const result = inspectPreset(
    { ...timeline, colorSpace: 'bt709', isHdr: false },
    { ...preset, colorSpace: 'bt2020', supportsHdr: false },
    policy,
  );
  assert.ok(codes(result).includes('colorspace_conversion_required'));
  assert.ok(!codes(result).includes('hdr_to_sdr_tonemap_required'));
  assert.equal(result.output.hdr, false);
  assert.equal(result.output.colorSpaceConversion, true);
});

test('플랫폼 상한 정확히 같은 용량/길이는 초과가 아니다', () => {
  const base = inspectPreset(
    { ...timeline, durationSec: 10 },
    { ...preset, platform: { maxSizeBytes: null, maxDurationSec: 10 } },
    { ...policy, sizeHeadroomRatio: 0 },
  );
  assert.equal(base.platform.durationWithinLimit, true);
  assert.ok(!codes(base).includes('upload_duration_exceeded'));

  const exactSize = inspectPreset(
    { ...timeline, durationSec: 10 },
    { ...preset, platform: { maxSizeBytes: base.estimate.headroomBytes, maxDurationSec: 120 } },
    { ...policy, sizeHeadroomRatio: 0 },
  );
  assert.equal(exactSize.platform.sizeWithinLimit, true);
  assert.ok(!codes(exactSize).includes('upload_size_exceeded'));
  assert.equal(exactSize.platform.sizeUtilizationPct, 100);
});

test('정책 기본값: allowUpscale 생략 시 업스케일은 경고로 통과한다', () => {
  const result = inspectPreset(
    { ...timeline, width: 1280, height: 720, fps: 30 },
    { ...preset, maxWidth: 1920, maxHeight: 1080, targetWidth: 1920, targetHeight: 1080 },
    {},
  );
  assert.ok(codes(result).includes('upscale_required'));
  assert.equal(result.status, 'warning');
  assert.equal(result.ready, true);
});

test('estimateSize: 음수 여유율과 알 수 없는 컨테이너를 거부한다', () => {
  assert.throws(
    () =>
      estimateSize({
        videoKbps: 1000,
        audioKbps: 128,
        durationSec: 10,
        container: 'mp4',
        sizeHeadroomRatio: -0.01,
      }),
    /sizeHeadroomRatio/,
  );
  assert.throws(
    () =>
      estimateSize({
        videoKbps: 1000,
        audioKbps: 128,
        durationSec: 10,
        container: 'avi',
      }),
    /컨테이너/,
  );
});

test('resolveAudioBitrate: PCM 96kHz 6채널과 프리셋 지정 압축 비트레이트를 계산한다', () => {
  const pcm = resolveAudioBitrate({
    audioCodec: 'pcm',
    sampleRate: 96000,
    channels: 6,
  });
  assert.equal(pcm.audioKbps, 9216);
  assert.equal(pcm.selection, 'pcm-uncompressed');

  const opus = resolveAudioBitrate({
    audioCodec: 'opus',
    sampleRate: 48000,
    channels: 6,
    audioBitrateKbps: 160,
  });
  assert.equal(opus.audioKbps, 160);
  assert.equal(opus.selection, 'preset');
});

test('renderMarkdown: 프리셋 이름의 파이프/줄바꿈을 제목과 표에서 이스케이프한다', () => {
  const plan = inspectTimeline({
    timeline,
    policy,
    presets: [{ ...preset, name: 'a|b\nc' }],
  });
  const md = renderMarkdown(plan);
  assert.ok(md.includes('### a\\|b c — 정상'));
  assert.ok(md.includes('| a\\|b c |'));
  assert.ok(!md.includes('### a|b'));
});

test('renderMarkdown: policy/summary가 빠진 불완전한 계획은 예외를 던진다', () => {
  assert.throws(
    () => renderMarkdown({ timeline, presets: [] }),
    /inspectTimeline/,
  );
  assert.throws(
    () => renderMarkdown({ timeline, presets: [], policy }),
    /inspectTimeline/,
  );
});

test('CLI: 파일 없음·잘못된 JSON은 거부하고, 중첩 출력 폴더는 생성한다', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'monta-preset-edge-'));
  await assert.rejects(
    () => runSampleFile(path.join(tmp, 'missing.json'), tmp),
    /ENOENT/,
  );

  const badJson = path.join(tmp, 'bad.json');
  await writeFile(badJson, '{ bad json', 'utf8');
  await assert.rejects(() => runSampleFile(badJson, tmp), /JSON/);

  const sample = JSON.parse(
    await readFile(path.join(root, 'samples', '01-shorts-normal.json'), 'utf8'),
  );
  const validJson = path.join(tmp, 'valid.json');
  await writeFile(validJson, JSON.stringify(sample), 'utf8');
  const nestedOut = path.join(tmp, 'nested', 'out');
  const { plan, planPath, mdPath } = await runSampleFile(validJson, nestedOut);
  assert.equal(plan.summary.total, 2);
  assert.ok((await readFile(planPath, 'utf8')).includes('montaexport.plan.v1'));
  assert.ok((await readFile(mdPath, 'utf8')).includes('## 프리셋 비교표'));
});

test('CLI 실행 파일: 인자가 없으면 사용법을 출력하고 종료 코드 1로 끝난다', () => {
  const result = spawnSync(process.execPath, [cliPath], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /사용법: node scripts\/export\/preset-cli\.mjs/);
});
