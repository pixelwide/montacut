import {
  AUDIO_CODECS,
  CONTAINER_OVERHEAD_RATIO,
  CODEC_TIME_FACTORS,
  DEFAULT_AUDIO_BITRATE_KBPS,
  PCM_BIT_DEPTH,
  REFERENCE_WORKLOAD,
  SIZE_ASSUMPTIONS,
  TIME_ASSUMPTIONS,
} from './preset-matrix.mjs';
import {
  assertNonNegativeNumber,
  assertPositiveNumber,
  clamp,
  formatMB,
  isPlainObject,
  round,
} from './preset-util.mjs';

/**
 * 프리셋 비트레이트 정책을 해석해 사용할 비디오 비트레이트(kbps)를 결정한다.
 * - fixed: 고정값 사용
 * - range: targetKbps가 있으면 그 값을, 없으면 중간값을 범위로 클램프
 */
export function resolveVideoBitrate(bitrate, policy = {}) {
  if (!isPlainObject(bitrate)) {
    throw new TypeError('preset.bitrate는 객체여야 합니다.');
  }
  if (!isPlainObject(policy)) {
    throw new TypeError('policy는 객체여야 합니다.');
  }
  const mode = bitrate.mode;
  let videoKbps;
  let selection;
  let targetOutOfRange = false;
  let minKbps = null;
  let maxKbps = null;

  if (mode === 'fixed') {
    assertPositiveNumber(bitrate.bitrateKbps, 'bitrate.bitrateKbps');
    videoKbps = bitrate.bitrateKbps;
    selection = 'fixed';
  } else if (mode === 'range') {
    assertPositiveNumber(bitrate.minKbps, 'bitrate.minKbps');
    assertPositiveNumber(bitrate.maxKbps, 'bitrate.maxKbps');
    if (bitrate.minKbps > bitrate.maxKbps) {
      throw new TypeError(
        `bitrate.minKbps(${bitrate.minKbps})는 maxKbps(${bitrate.maxKbps})보다 클 수 없습니다.`,
      );
    }
    minKbps = bitrate.minKbps;
    maxKbps = bitrate.maxKbps;
    if (bitrate.targetKbps != null) {
      assertPositiveNumber(bitrate.targetKbps, 'bitrate.targetKbps');
      targetOutOfRange =
        bitrate.targetKbps < minKbps || bitrate.targetKbps > maxKbps;
      videoKbps = clamp(bitrate.targetKbps, minKbps, maxKbps);
      selection = targetOutOfRange ? 'range-target-clamped' : 'range-target';
    } else {
      videoKbps = (minKbps + maxKbps) / 2;
      selection = 'range-midpoint';
    }
  } else {
    throw new TypeError(`bitrate.mode는 'fixed' 또는 'range'여야 합니다. (받은 값: ${mode})`);
  }

  const policyMin = policy.minBitrate ?? 0;
  const policyMax = policy.maxBitrateKbps ?? null;
  const belowPolicyMin = policyMin > 0 && videoKbps < policyMin;
  const belowPolicyMinImpossible =
    belowPolicyMin && maxKbps != null && maxKbps < policyMin;
  const abovePolicyMax = policyMax != null && videoKbps > policyMax;

  return {
    mode,
    videoKbps: round(videoKbps, 2),
    selection,
    targetKbps: bitrate.targetKbps ?? null,
    targetOutOfRange,
    rangeMinKbps: minKbps,
    rangeMaxKbps: maxKbps,
    policyMinKbps: policyMin,
    policyMaxKbps: policyMax,
    belowPolicyMin,
    belowPolicyMinImpossible,
    abovePolicyMax,
    suggestedKbps: belowPolicyMin
      ? round(policyMin, 2)
      : abovePolicyMax
        ? round(policyMax, 2)
        : null,
  };
}

/**
 * 오디오 비트레이트(kbps) 결정.
 * - pcm: 샘플레이트 × 채널 × 16bit (비압축)
 * - aac/opus: 프리셋 지정값 또는 코덱 기본값(3채널 이상 2배)
 */
export function resolveAudioBitrate({
  audioCodec,
  sampleRate,
  channels,
  audioBitrateKbps = null,
}) {
  if (!AUDIO_CODECS.includes(audioCodec)) {
    throw new TypeError(`지원하지 않는 오디오 코덱입니다: ${audioCodec}`);
  }
  if (audioCodec === 'pcm') {
    const kbps = (sampleRate * channels * PCM_BIT_DEPTH) / 1000;
    return {
      audioKbps: round(kbps, 2),
      selection: 'pcm-uncompressed',
    };
  }
  if (audioBitrateKbps != null) {
    assertPositiveNumber(audioBitrateKbps, 'preset.audioBitrateKbps');
    return {
      audioKbps: round(audioBitrateKbps, 2),
      selection: 'preset',
    };
  }
  const base = DEFAULT_AUDIO_BITRATE_KBPS[audioCodec];
  const kbps = channels > 2 ? base * 2 : base;
  return {
    audioKbps: round(kbps, 2),
    selection: 'codec-default',
  };
}

/** 예상 파일 용량 계산(바이트). */
export function estimateSize({
  videoKbps,
  audioKbps,
  durationSec,
  container,
  sizeHeadroomRatio = 0,
}) {
  assertNonNegativeNumber(videoKbps, 'videoKbps');
  assertNonNegativeNumber(audioKbps, 'audioKbps');
  assertPositiveNumber(durationSec, 'durationSec');
  assertNonNegativeNumber(sizeHeadroomRatio, 'sizeHeadroomRatio');
  const overheadRatio = CONTAINER_OVERHEAD_RATIO[container];
  if (overheadRatio == null) {
    throw new TypeError(`지원하지 않는 컨테이너입니다: ${container}`);
  }
  const totalKbps = videoKbps + audioKbps;
  const videoBytes = (videoKbps * 1000 * durationSec) / 8;
  const audioBytes = (audioKbps * 1000 * durationSec) / 8;
  const payloadBytes = videoBytes + audioBytes;
  const overheadBytes = payloadBytes * overheadRatio;
  const estimatedBytes = payloadBytes + overheadBytes;
  const headroomBytes = estimatedBytes * (1 + sizeHeadroomRatio);

  return {
    durationSec,
    totalKbps: round(totalKbps, 2),
    videoKbps: round(videoKbps, 2),
    audioKbps: round(audioKbps, 2),
    containerOverheadRatio: overheadRatio,
    sizeHeadroomRatio,
    videoBytes: Math.round(videoBytes),
    audioBytes: Math.round(audioBytes),
    overheadBytes: Math.round(overheadBytes),
    estimatedBytes: Math.round(estimatedBytes),
    headroomBytes: Math.round(headroomBytes),
    estimatedMB: formatMB(estimatedBytes),
    headroomMB: formatMB(headroomBytes),
    assumptions: [...SIZE_ASSUMPTIONS],
  };
}

/** 작업량 계수(1920x1080@30 = 1.0). */
export function computeWorkloadFactor({ width, height, fps }) {
  assertPositiveNumber(width, 'width');
  assertPositiveNumber(height, 'height');
  assertPositiveNumber(fps, 'fps');
  return round(
    (width * height * fps) /
      (REFERENCE_WORKLOAD.width * REFERENCE_WORKLOAD.height * REFERENCE_WORKLOAD.fps),
    4,
  );
}

/** 인코딩 시간 범위(초) 추정. */
export function estimateEncodingTime({ videoCodec, width, height, fps, durationSec }) {
  assertPositiveNumber(durationSec, 'durationSec');
  const factor = CODEC_TIME_FACTORS[videoCodec];
  if (!factor) {
    throw new TypeError(`지원하지 않는 비디오 코덱입니다: ${videoCodec}`);
  }
  const workloadFactor = computeWorkloadFactor({ width, height, fps });
  const lowSec = durationSec * factor.low * workloadFactor;
  const highSec = durationSec * factor.high * workloadFactor;
  return {
    lowSec: round(lowSec, 1),
    highSec: round(highSec, 1),
    workloadFactor,
    factors: { ...factor },
    assumptions: [...TIME_ASSUMPTIONS],
  };
}

/**
 * 플랫폼 용량 상한에 맞는 최대 길이(초)와 최대 총 비트레이트(kbps) 제안.
 */
export function suggestForSizeLimit({
  maxSizeBytes,
  totalKbps,
  container,
  sizeHeadroomRatio,
  durationSec,
}) {
  const overheadRatio = CONTAINER_OVERHEAD_RATIO[container];
  if (overheadRatio == null) {
    throw new TypeError(`지원하지 않는 컨테이너입니다: ${container}`);
  }
  const multiplier = (1 + overheadRatio) * (1 + sizeHeadroomRatio);
  const bytesPerSec = (totalKbps * 1000 * multiplier) / 8;
  const maxDurationSec = bytesPerSec > 0 ? maxSizeBytes / bytesPerSec : null;
  const maxTotalKbps =
    durationSec > 0 ? (maxSizeBytes * 8) / (durationSec * 1000 * multiplier) : null;
  return {
    maxDurationSec: maxDurationSec == null ? null : round(maxDurationSec, 1),
    maxTotalKbps: maxTotalKbps == null ? null : round(maxTotalKbps, 2),
  };
}
