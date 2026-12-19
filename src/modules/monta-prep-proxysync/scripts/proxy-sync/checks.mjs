import { CHECK_KEYS, CHECK_NAMES, CODES, STATUS } from './constants.mjs';
import { parseTimecode, timecodeDiffFrames, timecodeDiffMs } from './timecode.mjs';

const EPSILON = 1e-9;

export function round6(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value;
  return Math.round(value * 1e6) / 1e6;
}

function makeItem(checkKey, status, code, message, details = {}) {
  return {
    check: checkKey,
    name: CHECK_NAMES[checkKey],
    status,
    code,
    message,
    details,
  };
}

function arraysEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((value, idx) => value === b[idx]);
}

/**
 * 명시적 sampleCount가 있으면 사용하고, 없으면 길이(ms)와 샘플레이트로 추정한다.
 */
export function resolveSampleCount(meta) {
  if (Number.isFinite(meta.sampleCount) && meta.sampleCount > 0) {
    return meta.sampleCount;
  }
  return Math.round((meta.durationMs * meta.audioSampleRate) / 1000);
}

export function checkDuration(original, proxy, policy) {
  const signedDurationDiffMs = proxy.durationMs - original.durationMs;
  const durationDiffMs = Math.abs(signedDurationDiffMs);
  const details = {
    durationDiffMs: round6(durationDiffMs),
    signedDurationDiffMs: round6(signedDurationDiffMs),
    allowedMs: policy.maxDurationDiffMs,
    originalDurationMs: original.durationMs,
    proxyDurationMs: proxy.durationMs,
  };

  if (durationDiffMs - policy.maxDurationDiffMs > EPSILON) {
    return makeItem(
      CHECK_KEYS.DURATION,
      STATUS.ERROR,
      CODES.DURATION_EXCEEDED,
      `길이 차이 ${round6(durationDiffMs)}ms가 허용치 ${policy.maxDurationDiffMs}ms를 초과했습니다.`,
      details,
    );
  }
  return makeItem(
    CHECK_KEYS.DURATION,
    STATUS.PASS,
    CODES.DURATION_OK,
    `길이 차이 ${round6(durationDiffMs)}ms가 허용치 ${policy.maxDurationDiffMs}ms 이내입니다.`,
    details,
  );
}

export function checkFrameRate(original, proxy, policy) {
  const diffFps = Math.abs(proxy.frameRate - original.frameRate);
  const details = {
    originalFrameRate: original.frameRate,
    proxyFrameRate: proxy.frameRate,
    diffFps: round6(diffFps),
    toleranceFps: policy.frameRateTolerance,
  };

  if (diffFps - policy.frameRateTolerance > 1e-12) {
    return makeItem(
      CHECK_KEYS.FRAMERATE,
      STATUS.ERROR,
      CODES.FRAMERATE_MISMATCH,
      `프레임레이트가 일치하지 않습니다(원본 ${original.frameRate}fps, 프록시 ${proxy.frameRate}fps).`,
      details,
    );
  }
  return makeItem(
    CHECK_KEYS.FRAMERATE,
    STATUS.PASS,
    CODES.FRAMERATE_OK,
    `프레임레이트가 일치합니다(${original.frameRate}fps).`,
    details,
  );
}

export function checkSampleRate(original, proxy, policy) {
  const originalSamples = resolveSampleCount(original);
  const proxySamples = resolveSampleCount(proxy);
  const originalSampleRate = original.audioSampleRate;
  const proxySampleRate = proxy.audioSampleRate;
  const allowedSamples = policy.maxSampleRoundingSamples;

  if (originalSampleRate === proxySampleRate) {
    // 동일 샘플레이트에서는 길이 차이와 별개로, 명시된 sampleCount가
    // 해당 메타의 길이·샘플레이트로 계산한 기대 샘플 수와 맞는지 검사한다.
    const expectedOriginalSamples = Math.round((original.durationMs * originalSampleRate) / 1000);
    const expectedProxySamples = Math.round((proxy.durationMs * proxySampleRate) / 1000);
    const originalDeviation = Math.abs(originalSamples - expectedOriginalSamples);
    const proxyDeviation = Math.abs(proxySamples - expectedProxySamples);
    const diffSamples = Math.max(originalDeviation, proxyDeviation);
    const details = {
      originalSampleRate,
      proxySampleRate,
      converted: false,
      originalSamples,
      proxySamples,
      expectedOriginalSamples,
      expectedProxySamples,
      diffSamples,
      roundingErrorSamples: diffSamples,
      allowedSamples,
    };
    if (diffSamples - allowedSamples > EPSILON) {
      return makeItem(
        CHECK_KEYS.SAMPLERATE,
        STATUS.ERROR,
        CODES.SAMPLE_COUNT_MISMATCH,
        `동일 샘플레이트에서 샘플 수가 길이 기준 기대값과 ${diffSamples}샘플 차이가 나며 허용치 ${allowedSamples}샘플을 초과했습니다.`,
        details,
      );
    }
    return makeItem(
      CHECK_KEYS.SAMPLERATE,
      STATUS.PASS,
      CODES.SAMPLERATE_SAME_OK,
      `샘플레이트가 동일하며 샘플 수 편차는 ${diffSamples}샘플입니다.`,
      details,
    );
  }

  const idealProxySamples = (originalSamples * proxySampleRate) / originalSampleRate;
  const expectedProxySamples = Math.round(idealProxySamples);
  const roundingErrorSamples = Math.abs(proxySamples - idealProxySamples);
  const deltaSamples = proxySamples - expectedProxySamples;
  const details = {
    originalSampleRate,
    proxySampleRate,
    converted: true,
    originalSamples,
    idealProxySamples: round6(idealProxySamples),
    expectedProxySamples,
    proxySamples,
    deltaSamples,
    roundingErrorSamples: round6(roundingErrorSamples),
    allowedSamples,
  };

  if (roundingErrorSamples - allowedSamples > EPSILON) {
    return makeItem(
      CHECK_KEYS.SAMPLERATE,
      STATUS.ERROR,
      CODES.SAMPLERATE_ROUNDING_ERROR,
      `샘플레이트 변환 시 샘플 반올림 오차 ${round6(roundingErrorSamples)}샘플이 허용치 ${allowedSamples}샘플을 초과했습니다.`,
      details,
    );
  }
  return makeItem(
    CHECK_KEYS.SAMPLERATE,
    STATUS.PASS,
    CODES.SAMPLERATE_CONVERTED_OK,
    `샘플레이트 변환(${originalSampleRate}→${proxySampleRate}Hz) 반올림 오차 ${round6(roundingErrorSamples)}샘플이 허용치 ${allowedSamples}샘플 이내입니다.`,
    details,
  );
}

export function checkChannels(original, proxy) {
  const originalLayout = original.channelLayout;
  const proxyLayout = proxy.channelLayout;
  const originalCount = original.channelCount;
  const proxyCount = proxy.channelCount;
  const baseDetails = {
    originalChannelCount: originalCount,
    proxyChannelCount: proxyCount,
    originalLayout,
    proxyLayout,
  };

  if (proxyCount === originalCount) {
    if (arraysEqual(originalLayout, proxyLayout)) {
      return makeItem(
        CHECK_KEYS.CHANNELS,
        STATUS.PASS,
        CODES.CHANNEL_OK,
        `채널 수(${proxyCount})와 채널 순서가 일치합니다.`,
        baseDetails,
      );
    }
    const missing = originalLayout.filter((ch) => !proxyLayout.includes(ch));
    const extra = proxyLayout.filter((ch) => !originalLayout.includes(ch));
    if (missing.length > 0) {
      return makeItem(
        CHECK_KEYS.CHANNELS,
        STATUS.ERROR,
        CODES.CHANNEL_MISSING,
        `프록시에 원본 채널이 누락되었습니다: ${missing.join(', ')}`,
        { ...baseDetails, missing, extra },
      );
    }
    return makeItem(
      CHECK_KEYS.CHANNELS,
      STATUS.ERROR,
      CODES.CHANNEL_ORDER_MISMATCH,
      `채널 순서가 원본과 다릅니다(원본 ${originalLayout.join('→')}, 프록시 ${proxyLayout.join('→')}).`,
      { ...baseDetails, expectedOrder: originalLayout, actualOrder: proxyLayout },
    );
  }

  if (proxyCount > originalCount) {
    return makeItem(
      CHECK_KEYS.CHANNELS,
      STATUS.ERROR,
      CODES.CHANNEL_COUNT_MISMATCH,
      `프록시 채널 수(${proxyCount})가 원본 채널 수(${originalCount})보다 많습니다.`,
      baseDetails,
    );
  }

  // 다운믹스: 프록시 채널 수가 더 적은 경우
  if (proxyCount === 2) {
    const required = ['L', 'R'];
    const missingInProxy = required.filter((ch) => !proxyLayout.includes(ch));
    const missingInOriginal = required.filter((ch) => !originalLayout.includes(ch));
    if (missingInProxy.length > 0) {
      return makeItem(
        CHECK_KEYS.CHANNELS,
        STATUS.ERROR,
        CODES.CHANNEL_DOWNMIX_MISSING,
        `스테레오 다운믹스에 필요한 채널이 누락되었습니다: ${missingInProxy.join(', ')}`,
        { ...baseDetails, missing: missingInProxy, expectedLayout: required },
      );
    }
    if (missingInOriginal.length > 0) {
      return makeItem(
        CHECK_KEYS.CHANNELS,
        STATUS.ERROR,
        CODES.CHANNEL_DOWNMIX_MISSING,
        `원본 레이아웃에 스테레오 다운믹스 기준 채널이 없습니다: ${missingInOriginal.join(', ')}`,
        { ...baseDetails, missing: missingInOriginal, expectedLayout: required },
      );
    }
    if (proxyLayout[0] !== 'L' || proxyLayout[1] !== 'R') {
      return makeItem(
        CHECK_KEYS.CHANNELS,
        STATUS.ERROR,
        CODES.CHANNEL_ORDER_MISMATCH,
        `스테레오 다운믹스 채널 순서가 L→R이 아닙니다(프록시 ${proxyLayout.join('→')}).`,
        { ...baseDetails, expectedOrder: required, actualOrder: proxyLayout },
      );
    }
    return makeItem(
      CHECK_KEYS.CHANNELS,
      STATUS.PASS,
      CODES.CHANNEL_DOWNMIX_OK,
      `${originalCount}채널에서 2채널(L→R) 다운믹스가 정상입니다.`,
      { ...baseDetails, downmixTo: proxyLayout },
    );
  }

  if (proxyCount === 1) {
    const allowedMonoLayouts = [['M'], ['C']];
    if (!allowedMonoLayouts.some((layout) => arraysEqual(layout, proxyLayout))) {
      return makeItem(
        CHECK_KEYS.CHANNELS,
        STATUS.ERROR,
        CODES.CHANNEL_DOWNMIX_MISSING,
        `모노 다운믹스 레이아웃이 올바르지 않습니다(프록시 ${proxyLayout.join(',')}).`,
        { ...baseDetails, expectedLayout: ['M'], actualLayout: proxyLayout },
      );
    }
    return makeItem(
      CHECK_KEYS.CHANNELS,
      STATUS.PASS,
      CODES.CHANNEL_DOWNMIX_OK,
      `${originalCount}채널에서 모노(${proxyLayout[0]}) 다운믹스가 정상입니다.`,
      { ...baseDetails, downmixTo: proxyLayout },
    );
  }

  // 3채널 이상 부분 다운믹스: 원본 레이아웃의 부분집합이면서 순서를 유지해야 한다.
  const missing = originalLayout.filter((ch) => !proxyLayout.includes(ch));
  const expectedMissingCount = originalCount - proxyCount;
  if (missing.length !== expectedMissingCount) {
    return makeItem(
      CHECK_KEYS.CHANNELS,
      STATUS.ERROR,
      CODES.CHANNEL_DOWNMIX_MISSING,
      `부분 다운믹스에서 누락 채널 수가 예상(${expectedMissingCount})과 다릅니다: ${missing.join(', ') || '없음'}`,
      { ...baseDetails, missing, expectedMissingCount },
    );
  }
  const expectedOrder = originalLayout.filter((ch) => proxyLayout.includes(ch));
  if (!arraysEqual(expectedOrder, proxyLayout)) {
    return makeItem(
      CHECK_KEYS.CHANNELS,
      STATUS.ERROR,
      CODES.CHANNEL_ORDER_MISMATCH,
      `부분 다운믹스 채널 순서가 원본과 다릅니다(원본 기준 ${expectedOrder.join('→')}, 프록시 ${proxyLayout.join('→')}).`,
      { ...baseDetails, expectedOrder, actualOrder: proxyLayout },
    );
  }
  return makeItem(
    CHECK_KEYS.CHANNELS,
    STATUS.PASS,
    CODES.CHANNEL_DOWNMIX_OK,
    `${originalCount}채널에서 ${proxyCount}채널로 부분 다운믹스가 정상입니다.`,
    { ...baseDetails, downmixTo: proxyLayout },
  );
}

export function checkTimecode(original, proxy) {
  const originalParsed = parseTimecode(original.startTimecode, original.frameRate);
  const proxyParsed = parseTimecode(proxy.startTimecode, proxy.frameRate);

  if (!originalParsed.ok || !proxyParsed.ok) {
    return makeItem(
      CHECK_KEYS.TIMECODE,
      STATUS.ERROR,
      CODES.TIMECODE_FORMAT_INVALID,
      `시작 타임코드를 해석할 수 없습니다: ${!originalParsed.ok ? originalParsed.error : proxyParsed.error}`,
      {
        original: original.startTimecode,
        proxy: proxy.startTimecode,
        originalError: originalParsed.ok ? null : originalParsed.error,
        proxyError: proxyParsed.ok ? null : proxyParsed.error,
      },
    );
  }

  const diffMs = timecodeDiffMs(originalParsed, proxyParsed);
  const diffFrames = timecodeDiffFrames(originalParsed, proxyParsed);
  const details = {
    original: original.startTimecode,
    proxy: proxy.startTimecode,
    originalFrameRate: original.frameRate,
    proxyFrameRate: proxy.frameRate,
    diffMs: round6(diffMs),
    diffFrames,
  };

  if (diffMs <= 1e-6) {
    return makeItem(
      CHECK_KEYS.TIMECODE,
      STATUS.PASS,
      CODES.TIMECODE_OK,
      `시작 타임코드가 일치합니다(${original.startTimecode}).`,
      details,
    );
  }
  return makeItem(
    CHECK_KEYS.TIMECODE,
    STATUS.ERROR,
    CODES.TIMECODE_MISMATCH,
    `시작 타임코드가 일치하지 않습니다(원본 ${original.startTimecode}, 프록시 ${proxy.startTimecode}, 차이 ${round6(diffMs)}ms).`,
    details,
  );
}

export function checkFrameAlignment(proxy, policy) {
  const frameMs = 1000 / proxy.frameRate;
  const exactFrames = proxy.durationMs / frameMs;
  const nearestFrame = Math.round(exactFrames);
  const alignmentOffsetMs = Math.abs(proxy.durationMs - nearestFrame * frameMs);
  const details = {
    frameRate: proxy.frameRate,
    frameMs: round6(frameMs),
    exactFrames: round6(exactFrames),
    nearestFrame,
    alignmentOffsetMs: round6(alignmentOffsetMs),
    allowedMs: policy.maxOffsetMs,
  };

  if (alignmentOffsetMs - policy.maxOffsetMs > EPSILON) {
    return makeItem(
      CHECK_KEYS.FRAME_ALIGN,
      STATUS.ERROR,
      CODES.FRAME_ALIGN_ERROR,
      `프레임 경계 정렬 오프셋 ${round6(alignmentOffsetMs)}ms가 허용치 ${policy.maxOffsetMs}ms를 초과했습니다.`,
      details,
    );
  }
  return makeItem(
    CHECK_KEYS.FRAME_ALIGN,
    STATUS.PASS,
    CODES.FRAME_ALIGN_OK,
    `프레임 경계 정렬 오프셋 ${round6(alignmentOffsetMs)}ms가 허용치 ${policy.maxOffsetMs}ms 이내입니다.`,
    details,
  );
}

export function checkPadding(original, proxy, policy) {
  const rawDeficitMs = original.durationMs - proxy.durationMs;
  const deficitMs = Math.abs(rawDeficitMs) <= EPSILON ? 0 : rawDeficitMs;
  const paddingNeededMs = Math.max(0, deficitMs);
  const trimNeededMs = Math.max(0, -deficitMs);
  const paddingNeededSamples =
    paddingNeededMs > 0 ? Math.ceil((paddingNeededMs * proxy.audioSampleRate) / 1000) : 0;
  const details = {
    paddingNeededMs: round6(paddingNeededMs),
    paddingNeededSamples,
    trimNeededMs: round6(trimNeededMs),
    thresholdMs: policy.silencePaddingThresholdMs,
    proxySampleRate: proxy.audioSampleRate,
  };

  if (paddingNeededMs - policy.silencePaddingThresholdMs > EPSILON) {
    return makeItem(
      CHECK_KEYS.PADDING,
      STATUS.WARNING,
      CODES.PADDING_NEEDED,
      `프록시가 ${round6(paddingNeededMs)}ms 짧아 무음 패딩 ${paddingNeededSamples}샘플이 필요합니다.`,
      details,
    );
  }
  return makeItem(
    CHECK_KEYS.PADDING,
    STATUS.PASS,
    CODES.PADDING_NOT_NEEDED,
    trimNeededMs > 0
      ? `무음 패딩은 불필요하며 ${round6(trimNeededMs)}ms 트림 여유가 있습니다.`
      : '무음 패딩이 필요하지 않습니다.',
    details,
  );
}
