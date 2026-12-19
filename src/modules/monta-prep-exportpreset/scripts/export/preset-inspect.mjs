import {
  AUDIO_CODECS,
  AUDIO_SAMPLE_RATES,
  COLOR_SPACES,
  CONTAINER_AUDIO_COMPAT,
  CONTAINER_VIDEO_COMPAT,
  CONTAINERS,
  CODEC_PIXEL_FORMATS,
  DEFAULT_PIXEL_FORMAT,
  GLOBAL_ASSUMPTIONS,
  MAX_AUDIO_CHANNELS,
  VIDEO_CODECS,
  normalizeColorSpace,
} from './preset-matrix.mjs';
import { resolveGeometry } from './preset-geometry.mjs';
import {
  estimateEncodingTime,
  estimateSize,
  resolveAudioBitrate,
  resolveVideoBitrate,
  suggestForSizeLimit,
} from './preset-estimate.mjs';
import {
  assertNonNegativeNumber,
  assertPositiveInteger,
  assertPositiveNumber,
  isPlainObject,
  round,
} from './preset-util.mjs';

export const SCHEMA_VERSION = 'montaexport.plan.v1';

function makeIssue(code, severity, category, message, details) {
  const issue = { code, severity, category, message };
  if (details && Object.keys(details).length > 0) {
    issue.details = details;
  }
  return issue;
}

export function normalizePolicy(policy = {}) {
  if (!isPlainObject(policy)) {
    throw new TypeError('policy는 객체여야 합니다.');
  }
  const allowUpscale = policy.allowUpscale ?? true;
  if (typeof allowUpscale !== 'boolean') {
    throw new TypeError('policy.allowUpscale은 boolean이어야 합니다.');
  }
  const minBitrate = policy.minBitrate ?? 0;
  assertNonNegativeNumber(minBitrate, 'policy.minBitrate');
  const sizeHeadroomRatio = policy.sizeHeadroomRatio ?? 0.1;
  assertNonNegativeNumber(sizeHeadroomRatio, 'policy.sizeHeadroomRatio');
  const maxBitrateKbps = policy.maxBitrateKbps ?? null;
  if (maxBitrateKbps != null) {
    assertPositiveNumber(maxBitrateKbps, 'policy.maxBitrateKbps');
    if (minBitrate > 0 && maxBitrateKbps < minBitrate) {
      throw new TypeError('policy.maxBitrateKbps는 minBitrate보다 작을 수 없습니다.');
    }
  }
  return { allowUpscale, minBitrate, sizeHeadroomRatio, maxBitrateKbps };
}

export function validateTimeline(timeline) {
  if (!isPlainObject(timeline)) {
    throw new TypeError('timeline은 객체여야 합니다.');
  }
  assertPositiveInteger(timeline.width, 'timeline.width');
  assertPositiveInteger(timeline.height, 'timeline.height');
  assertPositiveNumber(timeline.fps, 'timeline.fps');
  assertPositiveNumber(timeline.durationSec, 'timeline.durationSec');
  assertPositiveInteger(timeline.audioSampleRate, 'timeline.audioSampleRate');
  assertPositiveInteger(timeline.channels, 'timeline.channels');
  const colorSpace = normalizeColorSpace(timeline.colorSpace);
  if (!colorSpace) {
    throw new TypeError(
      `timeline.colorSpace를 알 수 없습니다: ${timeline.colorSpace} (지원: ${COLOR_SPACES.join(', ')})`,
    );
  }
  const isHdr = timeline.isHdr ?? false;
  if (typeof isHdr !== 'boolean') {
    throw new TypeError('timeline.isHdr은 boolean이어야 합니다.');
  }
  return {
    width: timeline.width,
    height: timeline.height,
    fps: timeline.fps,
    durationSec: timeline.durationSec,
    audioSampleRate: timeline.audioSampleRate,
    channels: timeline.channels,
    colorSpace,
    isHdr,
  };
}

function validateOptionalPositiveNumber(value, name) {
  if (value == null) return null;
  assertPositiveNumber(value, name);
  return value;
}

function validateOptionalPositiveInteger(value, name) {
  if (value == null) return null;
  assertPositiveInteger(value, name);
  return value;
}

export function validatePreset(preset, index = 0) {
  const label = `presets[${index}]`;
  if (!isPlainObject(preset)) {
    throw new TypeError(`${label}은(는) 객체여야 합니다.`);
  }
  if (typeof preset.name !== 'string' || preset.name.trim() === '') {
    throw new TypeError(`${label}.name은 비어 있지 않은 문자열이어야 합니다.`);
  }
  if (!CONTAINERS.includes(preset.container)) {
    throw new TypeError(
      `${label}.container가 지원되지 않습니다: ${preset.container} (지원: ${CONTAINERS.join(', ')})`,
    );
  }
  if (!VIDEO_CODECS.includes(preset.videoCodec)) {
    throw new TypeError(
      `${label}.videoCodec이 지원되지 않습니다: ${preset.videoCodec} (지원: ${VIDEO_CODECS.join(', ')})`,
    );
  }
  if (!AUDIO_CODECS.includes(preset.audioCodec)) {
    throw new TypeError(
      `${label}.audioCodec이 지원되지 않습니다: ${preset.audioCodec} (지원: ${AUDIO_CODECS.join(', ')})`,
    );
  }
  assertPositiveInteger(preset.maxWidth, `${label}.maxWidth`);
  assertPositiveInteger(preset.maxHeight, `${label}.maxHeight`);
  assertPositiveNumber(preset.maxFps, `${label}.maxFps`);

  if (!isPlainObject(preset.bitrate)) {
    throw new TypeError(`${label}.bitrate는 객체여야 합니다.`);
  }
  const colorSpace = normalizeColorSpace(preset.colorSpace);
  if (!colorSpace) {
    throw new TypeError(
      `${label}.colorSpace를 알 수 없습니다: ${preset.colorSpace} (지원: ${COLOR_SPACES.join(', ')})`,
    );
  }
  const pixelFormat = preset.pixelFormat ?? DEFAULT_PIXEL_FORMAT[preset.videoCodec];
  if (typeof pixelFormat !== 'string' || pixelFormat.trim() === '') {
    throw new TypeError(`${label}.pixelFormat은 비어 있지 않은 문자열이어야 합니다.`);
  }
  const supportsHdr = preset.supportsHdr ?? false;
  if (typeof supportsHdr !== 'boolean') {
    throw new TypeError(`${label}.supportsHdr은 boolean이어야 합니다.`);
  }
  const platform = preset.platform ?? {};
  if (!isPlainObject(platform)) {
    throw new TypeError(`${label}.platform은 객체여야 합니다.`);
  }
  const audioBitrateKbps = validateOptionalPositiveNumber(
    preset.audioBitrateKbps,
    `${label}.audioBitrateKbps`,
  );

  return {
    name: preset.name.trim(),
    container: preset.container,
    videoCodec: preset.videoCodec,
    audioCodec: preset.audioCodec,
    maxWidth: preset.maxWidth,
    maxHeight: preset.maxHeight,
    maxFps: preset.maxFps,
    bitrate: { ...preset.bitrate },
    pixelFormat: pixelFormat.trim(),
    colorSpace,
    supportsHdr,
    targetWidth: validateOptionalPositiveInteger(preset.targetWidth, `${label}.targetWidth`),
    targetHeight: validateOptionalPositiveInteger(preset.targetHeight, `${label}.targetHeight`),
    minWidth: validateOptionalPositiveInteger(preset.minWidth, `${label}.minWidth`),
    minHeight: validateOptionalPositiveInteger(preset.minHeight, `${label}.minHeight`),
    audioBitrateKbps,
    platform: {
      maxSizeBytes: validateOptionalPositiveNumber(
        platform.maxSizeBytes,
        `${label}.platform.maxSizeBytes`,
      ),
      maxDurationSec: validateOptionalPositiveNumber(
        platform.maxDurationSec,
        `${label}.platform.maxDurationSec`,
      ),
    },
  };
}

function nearestSupportedSampleRate(sampleRate, supported) {
  let best = supported[0];
  let bestDiff = Math.abs(sampleRate - best);
  for (const rate of supported) {
    const diff = Math.abs(sampleRate - rate);
    if (diff < bestDiff || (diff === bestDiff && rate > best)) {
      best = rate;
      bestDiff = diff;
    }
  }
  return best;
}

/**
 * 단일 프리셋에 대해 타임라인 호환성·용량·인코딩 시간을 검사한다.
 */
export function inspectPreset(timelineInput, presetInput, policyInput = {}, index = 0) {
  const timeline = validateTimeline(timelineInput);
  const preset = validatePreset(presetInput, index);
  const policy = normalizePolicy(policyInput);
  const issues = [];

  // 1) 컨테이너-비디오 코덱
  const videoCompat = CONTAINER_VIDEO_COMPAT[preset.container][preset.videoCodec];
  if (videoCompat === 'incompatible') {
    issues.push(
      makeIssue(
        'container_video_codec_incompatible',
        'error',
        'container',
        `${preset.container} 컨테이너는 ${preset.videoCodec} 비디오 코덱과 호환되지 않습니다.`,
        { container: preset.container, videoCodec: preset.videoCodec },
      ),
    );
  } else if (videoCompat === 'caution') {
    issues.push(
      makeIssue(
        'container_video_codec_caution',
        'warning',
        'container',
        `${preset.container} 컨테이너의 ${preset.videoCodec} 비디오 코덱은 일부 재생기에서 지원이 제한될 수 있습니다.`,
        { container: preset.container, videoCodec: preset.videoCodec },
      ),
    );
  }

  // 2) 컨테이너-오디오 코덱
  const audioCompat = CONTAINER_AUDIO_COMPAT[preset.container][preset.audioCodec];
  if (audioCompat === 'incompatible') {
    issues.push(
      makeIssue(
        'container_audio_codec_incompatible',
        'error',
        'container',
        `${preset.container} 컨테이너는 ${preset.audioCodec} 오디오 코덱과 호환되지 않습니다.`,
        { container: preset.container, audioCodec: preset.audioCodec },
      ),
    );
  } else if (audioCompat === 'caution') {
    issues.push(
      makeIssue(
        'container_audio_codec_caution',
        'warning',
        'container',
        `${preset.container} 컨테이너의 ${preset.audioCodec} 오디오 코덱은 일부 플레이어에서 지원이 제한될 수 있습니다.`,
        { container: preset.container, audioCodec: preset.audioCodec },
      ),
    );
  }

  // 3) 픽셀 포맷
  const supportedPixelFormats = CODEC_PIXEL_FORMATS[preset.videoCodec];
  if (!supportedPixelFormats.includes(preset.pixelFormat)) {
    issues.push(
      makeIssue(
        'pixel_format_incompatible',
        'error',
        'codec',
        `${preset.videoCodec} 코덱은 픽셀 포맷 ${preset.pixelFormat}을(를) 지원하지 않습니다.`,
        {
          videoCodec: preset.videoCodec,
          pixelFormat: preset.pixelFormat,
          supportedPixelFormats: [...supportedPixelFormats],
        },
      ),
    );
  }

  // 4) 해상도/fps 기하
  const geometry = resolveGeometry({ timeline, preset, policy });
  if (geometry.capExceeded) {
    issues.push(
      makeIssue(
        'resolution_exceeds_cap',
        'warning',
        'resolution',
        `타임라인 ${geometry.sourceWidth}x${geometry.sourceHeight}이(가) 프리셋 상한 ${geometry.maxWidth}x${geometry.maxHeight}을(를) 초과해 ${geometry.suggestedWidth}x${geometry.suggestedHeight}(으)로 다운스케일을 제안합니다.`,
        {
          sourceWidth: geometry.sourceWidth,
          sourceHeight: geometry.sourceHeight,
          maxWidth: geometry.maxWidth,
          maxHeight: geometry.maxHeight,
          suggestedWidth: geometry.suggestedWidth,
          suggestedHeight: geometry.suggestedHeight,
        },
      ),
    );
  }
  if (geometry.targetExceedsCap) {
    issues.push(
      makeIssue(
        'target_resolution_exceeds_cap',
        'error',
        'resolution',
        `프리셋 목표 해상도 ${geometry.targetWidth}x${geometry.targetHeight}이(가) 상한 ${geometry.maxWidth}x${geometry.maxHeight}을(를) 초과합니다.`,
        {
          targetWidth: geometry.targetWidth,
          targetHeight: geometry.targetHeight,
          maxWidth: geometry.maxWidth,
          maxHeight: geometry.maxHeight,
        },
      ),
    );
  }
  if (geometry.oddSourceAdjusted) {
    issues.push(
      makeIssue(
        'odd_dimensions_even_aligned',
        'warning',
        'resolution',
        `홀수 해상도 ${geometry.sourceWidth}x${geometry.sourceHeight}을(를) 짝수 ${geometry.alignedSourceWidth}x${geometry.alignedSourceHeight}(으)로 정렬했습니다.`,
        {
          sourceWidth: geometry.sourceWidth,
          sourceHeight: geometry.sourceHeight,
          alignedWidth: geometry.alignedSourceWidth,
          alignedHeight: geometry.alignedSourceHeight,
        },
      ),
    );
  }
  if (geometry.fpsCapExceeded) {
    issues.push(
      makeIssue(
        'fps_cap_exceeded',
        'warning',
        'fps',
        `타임라인 ${geometry.sourceFps}fps가 프리셋 상한 ${geometry.maxFps}fps를 초과해 ${geometry.suggestedFps}fps로 제한을 제안합니다.`,
        {
          sourceFps: geometry.sourceFps,
          maxFps: geometry.maxFps,
          suggestedFps: geometry.suggestedFps,
        },
      ),
    );
  }
  if (geometry.upscaleRequired) {
    if (policy.allowUpscale) {
      issues.push(
        makeIssue(
          'upscale_required',
          'warning',
          'resolution',
          `타임라인 ${geometry.sourceWidth}x${geometry.sourceHeight}을(를) 목표 ${geometry.targetWidth}x${geometry.targetHeight}(으)로 업스케일해야 합니다.`,
          {
            sourceWidth: geometry.sourceWidth,
            sourceHeight: geometry.sourceHeight,
            targetWidth: geometry.targetWidth,
            targetHeight: geometry.targetHeight,
          },
        ),
      );
    } else {
      issues.push(
        makeIssue(
          'upscale_not_allowed',
          'error',
          'resolution',
          `정책이 업스케일을 허용하지 않지만 목표 ${geometry.targetWidth}x${geometry.targetHeight}에 도달하려면 업스케일이 필요합니다.`,
          {
            sourceWidth: geometry.sourceWidth,
            sourceHeight: geometry.sourceHeight,
            targetWidth: geometry.targetWidth,
            targetHeight: geometry.targetHeight,
            suggestedWidth: geometry.alignedSourceWidth,
            suggestedHeight: geometry.alignedSourceHeight,
          },
        ),
      );
    }
  }
  if (geometry.targetSpecified && geometry.targetSmaller && !geometry.capExceeded) {
    issues.push(
      makeIssue(
        'downscale_to_target',
        'warning',
        'resolution',
        `프리셋 목표 해상도 ${geometry.targetWidth}x${geometry.targetHeight}에 맞춰 다운스케일합니다.`,
        {
          sourceWidth: geometry.sourceWidth,
          sourceHeight: geometry.sourceHeight,
          targetWidth: geometry.targetWidth,
          targetHeight: geometry.targetHeight,
        },
      ),
    );
  }

  // 5) HDR 톤매핑 / 색공간 변환
  const hdrToSdrTonemap =
    timeline.isHdr &&
    !(preset.supportsHdr === true && preset.colorSpace === 'bt2020');
  if (hdrToSdrTonemap) {
    issues.push(
      makeIssue(
        'hdr_to_sdr_tonemap_required',
        'warning',
        'color',
        `HDR 타임라인을 SDR 프리셋(${preset.colorSpace})으로 내보내므로 톤매핑이 필요합니다.`,
        {
          timelineHdr: timeline.isHdr,
          timelineColorSpace: timeline.colorSpace,
          presetColorSpace: preset.colorSpace,
          presetSupportsHdr: preset.supportsHdr,
        },
      ),
    );
  }
  const colorSpaceConversion =
    !hdrToSdrTonemap && timeline.colorSpace !== preset.colorSpace;
  if (colorSpaceConversion) {
    issues.push(
      makeIssue(
        'colorspace_conversion_required',
        'warning',
        'color',
        `색공간을 ${timeline.colorSpace}에서 ${preset.colorSpace}(으)로 변환해야 합니다.`,
        {
          from: timeline.colorSpace,
          to: preset.colorSpace,
        },
      ),
    );
  }

  // 6) 오디오 샘플레이트/채널
  if (timeline.channels > MAX_AUDIO_CHANNELS) {
    issues.push(
      makeIssue(
        'audio_channels_unsupported',
        'error',
        'audio',
        `오디오 채널 수 ${timeline.channels}이(가) 지원 범위(최대 ${MAX_AUDIO_CHANNELS})를 초과합니다.`,
        { channels: timeline.channels, maxChannels: MAX_AUDIO_CHANNELS },
      ),
    );
  }
  const supportedRates = AUDIO_SAMPLE_RATES[preset.audioCodec];
  if (!supportedRates.includes(timeline.audioSampleRate)) {
    const suggestedSampleRate = nearestSupportedSampleRate(
      timeline.audioSampleRate,
      supportedRates,
    );
    issues.push(
      makeIssue(
        'audio_sample_rate_resample_required',
        'warning',
        'audio',
        `${preset.audioCodec} 코덱은 ${timeline.audioSampleRate}Hz를 그대로 받지 않아 ${suggestedSampleRate}Hz로 리샘플을 제안합니다.`,
        {
          audioCodec: preset.audioCodec,
          sampleRate: timeline.audioSampleRate,
          suggestedSampleRate,
          supportedSampleRates: [...supportedRates],
        },
      ),
    );
  }

  // 7) 비트레이트 정책
  const videoBitrate = resolveVideoBitrate(preset.bitrate, policy);
  if (videoBitrate.targetOutOfRange) {
    issues.push(
      makeIssue(
        'bitrate_target_out_of_range',
        'warning',
        'bitrate',
        `목표 비트레이트 ${videoBitrate.targetKbps}kbps가 프리셋 범위 ${videoBitrate.rangeMinKbps}~${videoBitrate.rangeMaxKbps}kbps를 벗어나 ${videoBitrate.videoKbps}kbps로 보정했습니다.`,
        {
          targetKbps: videoBitrate.targetKbps,
          minKbps: videoBitrate.rangeMinKbps,
          maxKbps: videoBitrate.rangeMaxKbps,
          selectedKbps: videoBitrate.videoKbps,
        },
      ),
    );
  }
  if (videoBitrate.belowPolicyMin) {
    if (videoBitrate.belowPolicyMinImpossible) {
      issues.push(
        makeIssue(
          'bitrate_below_policy_minimum',
          'error',
          'bitrate',
          `프리셋 비트레이트 범위 최대 ${videoBitrate.rangeMaxKbps}kbps가 정책 최소 ${policy.minBitrate}kbps에 미달해 최소 비트레이트를 만족할 수 없습니다.`,
          {
            videoKbps: videoBitrate.videoKbps,
            policyMinKbps: policy.minBitrate,
            rangeMaxKbps: videoBitrate.rangeMaxKbps,
            suggestedKbps: policy.minBitrate,
          },
        ),
      );
    } else {
      issues.push(
        makeIssue(
          'bitrate_below_policy_minimum',
          'warning',
          'bitrate',
          `선택 비트레이트 ${videoBitrate.videoKbps}kbps가 정책 최소 ${policy.minBitrate}kbps보다 낮아 ${policy.minBitrate}kbps 이상을 제안합니다.`,
          {
            videoKbps: videoBitrate.videoKbps,
            policyMinKbps: policy.minBitrate,
            suggestedKbps: policy.minBitrate,
          },
        ),
      );
    }
  }
  if (videoBitrate.abovePolicyMax) {
    issues.push(
      makeIssue(
        'bitrate_above_policy_maximum',
        'warning',
        'bitrate',
        `선택 비트레이트 ${videoBitrate.videoKbps}kbps가 정책 최대 ${videoBitrate.policyMaxKbps}kbps보다 높습니다.`,
        {
          videoKbps: videoBitrate.videoKbps,
          policyMaxKbps: videoBitrate.policyMaxKbps,
          suggestedKbps: videoBitrate.policyMaxKbps,
        },
      ),
    );
  }

  const audioBitrate = resolveAudioBitrate({
    audioCodec: preset.audioCodec,
    sampleRate: timeline.audioSampleRate,
    channels: timeline.channels,
    audioBitrateKbps: preset.audioBitrateKbps,
  });

  // 8) 용량/시간 추정
  const sizeEstimate = estimateSize({
    videoKbps: videoBitrate.videoKbps,
    audioKbps: audioBitrate.audioKbps,
    durationSec: timeline.durationSec,
    container: preset.container,
    sizeHeadroomRatio: policy.sizeHeadroomRatio,
  });
  const encodingTime = estimateEncodingTime({
    videoCodec: preset.videoCodec,
    width: geometry.width,
    height: geometry.height,
    fps: geometry.fps,
    durationSec: timeline.durationSec,
  });

  // 9) 플랫폼 업로드 상한
  const maxSizeBytes = preset.platform.maxSizeBytes;
  const maxDurationSec = preset.platform.maxDurationSec;
  let sizeUtilizationPct = null;
  let sizeWithinLimit = null;
  let maxDurationSecForLimit = null;
  let maxTotalKbpsForLimit = null;
  if (maxSizeBytes != null) {
    sizeUtilizationPct = round((sizeEstimate.headroomBytes / maxSizeBytes) * 100, 2);
    sizeWithinLimit = sizeEstimate.headroomBytes <= maxSizeBytes;
    const suggestion = suggestForSizeLimit({
      maxSizeBytes,
      totalKbps: sizeEstimate.totalKbps,
      container: preset.container,
      sizeHeadroomRatio: policy.sizeHeadroomRatio,
      durationSec: timeline.durationSec,
    });
    maxDurationSecForLimit = suggestion.maxDurationSec;
    maxTotalKbpsForLimit = suggestion.maxTotalKbps;
    if (!sizeWithinLimit) {
      issues.push(
        makeIssue(
          'upload_size_exceeded',
          'error',
          'platform',
          `여유율 포함 예상 용량 ${sizeEstimate.headroomMB}MB가 플랫폼 상한 ${round(maxSizeBytes / (1024 * 1024), 2)}MB를 초과합니다.`,
          {
            estimatedBytes: sizeEstimate.estimatedBytes,
            headroomBytes: sizeEstimate.headroomBytes,
            maxSizeBytes,
            excessBytes: Math.round(sizeEstimate.headroomBytes - maxSizeBytes),
            sizeUtilizationPct,
            maxDurationSecForLimit,
            maxTotalKbpsForLimit,
          },
        ),
      );
    }
  }

  let durationUtilizationPct = null;
  let durationWithinLimit = null;
  if (maxDurationSec != null) {
    durationUtilizationPct = round((timeline.durationSec / maxDurationSec) * 100, 2);
    durationWithinLimit = timeline.durationSec <= maxDurationSec;
    if (!durationWithinLimit) {
      issues.push(
        makeIssue(
          'upload_duration_exceeded',
          'error',
          'platform',
          `타임라인 길이 ${timeline.durationSec}초가 플랫폼 상한 ${maxDurationSec}초를 ${round(timeline.durationSec - maxDurationSec, 2)}초 초과합니다.`,
          {
            durationSec: timeline.durationSec,
            maxDurationSec,
            excessSec: round(timeline.durationSec - maxDurationSec, 2),
            suggestedMaxDurationSec: maxDurationSec,
          },
        ),
      );
    }
  }

  const errors = issues.filter((issue) => issue.severity === 'error');
  const warnings = issues.filter((issue) => issue.severity === 'warning');
  const status = errors.length > 0 ? 'error' : warnings.length > 0 ? 'warning' : 'ok';

  return {
    name: preset.name,
    container: preset.container,
    videoCodec: preset.videoCodec,
    audioCodec: preset.audioCodec,
    status,
    ready: errors.length === 0,
    errorCount: errors.length,
    warningCount: warnings.length,
    issues,
    output: {
      width: geometry.width,
      height: geometry.height,
      fps: geometry.fps,
      evenAligned: geometry.evenAligned,
      sourceWidth: geometry.sourceWidth,
      sourceHeight: geometry.sourceHeight,
      sourceFps: geometry.sourceFps,
      downscaled: geometry.downscaled,
      upscaled: geometry.upscaled,
      suggestedWidth: geometry.suggestedWidth,
      suggestedHeight: geometry.suggestedHeight,
      suggestedFps: geometry.suggestedFps,
      colorSpace: preset.colorSpace,
      hdr: timeline.isHdr && !hdrToSdrTonemap,
      hdrToSdrTonemap,
      colorSpaceConversion,
      pixelFormat: preset.pixelFormat,
    },
    bitrate: {
      mode: videoBitrate.mode,
      videoKbps: videoBitrate.videoKbps,
      audioKbps: audioBitrate.audioKbps,
      totalKbps: sizeEstimate.totalKbps,
      videoSelection: videoBitrate.selection,
      audioSelection: audioBitrate.selection,
      policyMinKbps: videoBitrate.policyMinKbps,
      policyMaxKbps: videoBitrate.policyMaxKbps,
      rangeMinKbps: videoBitrate.rangeMinKbps,
      rangeMaxKbps: videoBitrate.rangeMaxKbps,
      suggestedVideoKbps: videoBitrate.suggestedKbps,
    },
    estimate: {
      ...sizeEstimate,
      encodingTimeSec: {
        low: encodingTime.lowSec,
        high: encodingTime.highSec,
      },
      encodingTimeWorkloadFactor: encodingTime.workloadFactor,
      encodingTimeFactors: encodingTime.factors,
    },
    platform: {
      maxSizeBytes,
      maxDurationSec,
      sizeUtilizationPct,
      durationUtilizationPct,
      sizeWithinLimit,
      durationWithinLimit,
      maxDurationSecForLimit,
      maxTotalKbpsForLimit,
    },
  };
}

/**
 * 타임라인 하나와 프리셋 배열 전체를 검사해 계획 JSON 구조를 반환한다.
 */
export function inspectTimeline({ timeline, presets, policy = {} }) {
  const normalizedTimeline = validateTimeline(timeline);
  const normalizedPolicy = normalizePolicy(policy);
  if (!Array.isArray(presets) || presets.length === 0) {
    throw new TypeError('presets는 비어 있지 않은 배열이어야 합니다.');
  }
  const names = new Set();
  // Array.from으로 희소 배열의 빈 슬롯도 검증 대상에 포함한다.
  const results = Array.from(presets, (preset, index) => {
    const validated = validatePreset(preset, index);
    if (names.has(validated.name)) {
      throw new TypeError(`프리셋 이름이 중복되었습니다: ${validated.name}`);
    }
    names.add(validated.name);
    return inspectPreset(normalizedTimeline, preset, normalizedPolicy, index);
  });

  const summary = {
    total: results.length,
    ok: results.filter((r) => r.status === 'ok').length,
    warning: results.filter((r) => r.status === 'warning').length,
    error: results.filter((r) => r.status === 'error').length,
    ready: results.filter((r) => r.ready).length,
    blocked: results.filter((r) => !r.ready).length,
    allReady: results.every((r) => r.ready),
  };

  return {
    schemaVersion: SCHEMA_VERSION,
    timeline: normalizedTimeline,
    policy: normalizedPolicy,
    presets: results,
    summary,
    assumptions: [...GLOBAL_ASSUMPTIONS],
    disclaimer: '이 검사 결과는 제안이며 실제 인코더·플랫폼 검수 후 반영한다.',
  };
}
