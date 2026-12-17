/**
 * 정책 기본값과 입력 검증.
 */

export const DEFAULT_POLICY = Object.freeze({
  allowedOffsetMs: 30,
  maxStretchPercent: 0.5,
  minSegmentLengthSec: 10,
  pitchPreserve: true,
});

export const DEFAULT_ANALYSIS_OPTIONS = Object.freeze({
  sigmaThreshold: 3.5,
  minOutlierResidualSec: 0.005,
  maxOutlierIterations: 3,
  nearLimitRatio: 0.8,
  eps: 1e-9,
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function makeError(code, field, message) {
  return { code, field, message };
}

/**
 * 입력 검증 및 정규화.
 * 성공 시 { errors: [], normalized: { points, clipLengthSec, policy } }
 * 실패 시 { errors: [...], normalized: null }
 */
export function validateInput(input) {
  const errors = [];
  const add = (code, field, message) => errors.push(makeError(code, field, message));

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    add('INVALID_INPUT', 'input', '입력은 객체여야 합니다.');
    return { errors, normalized: null };
  }

  const rawClipLength = input.clipLengthSec ?? input.clipLength;
  let clipLengthSec = null;
  if (!isFiniteNumber(rawClipLength) || rawClipLength <= 0) {
    add('INVALID_CLIP_LENGTH', 'clipLengthSec', '클립 길이는 0보다 큰 유한한 숫자(초)여야 합니다.');
  } else {
    clipLengthSec = rawClipLength;
  }

  const rawPoints = input.points;
  if (!Array.isArray(rawPoints)) {
    add('INVALID_POINTS', 'points', 'points는 배열이어야 합니다.');
  } else if (rawPoints.length < 2) {
    add('INSUFFICIENT_POINTS', 'points', '선형 회귀에는 최소 2개의 싱크 포인트가 필요합니다.');
  }

  const normalizedPoints = [];
  if (Array.isArray(rawPoints)) {
    rawPoints.forEach((point, index) => {
      const field = `points[${index}]`;
      if (!point || typeof point !== 'object' || Array.isArray(point)) {
        add('INVALID_POINT', field, `${field}는 객체여야 합니다.`);
        return;
      }

      const { videoSec, audioSec, confidence } = point;
      let valid = true;

      if (!isFiniteNumber(videoSec)) {
        add('INVALID_VIDEO_SEC', `${field}.videoSec`, '영상 시각은 유한한 숫자여야 합니다.');
        valid = false;
      } else if (videoSec < 0) {
        add('NEGATIVE_VIDEO_SEC', `${field}.videoSec`, '영상 시각은 0 이상이어야 합니다.');
        valid = false;
      } else if (clipLengthSec !== null && videoSec > clipLengthSec + 1e-9) {
        add('POINT_OUT_OF_RANGE', `${field}.videoSec`, '영상 시각이 클립 길이 범위를 벗어났습니다.');
        valid = false;
      }

      if (!isFiniteNumber(audioSec)) {
        add('INVALID_AUDIO_SEC', `${field}.audioSec`, '오디오 시각은 유한한 숫자여야 합니다.');
        valid = false;
      }

      if (!isFiniteNumber(confidence)) {
        add('INVALID_CONFIDENCE', `${field}.confidence`, '신뢰도는 유한한 숫자여야 합니다.');
        valid = false;
      } else if (confidence < 0 || confidence > 1) {
        add('CONFIDENCE_OUT_OF_RANGE', `${field}.confidence`, '신뢰도는 0 이상 1 이하여야 합니다.');
        valid = false;
      }

      if (valid) {
        normalizedPoints.push({
          videoSec,
          audioSec,
          confidence,
        });
      }
    });
  }

  if (normalizedPoints.length >= 2) {
    const distinctTimes = new Set(normalizedPoints.map((point) => point.videoSec));
    if (distinctTimes.size < 2) {
      add('DEGENERATE_POINTS', 'points', '영상 시각이 모두 같아 선형 회귀가 불가능합니다.');
    }
  }

  const rawPolicy = input.policy;
  let policy = null;
  if (!rawPolicy || typeof rawPolicy !== 'object' || Array.isArray(rawPolicy)) {
    add('INVALID_POLICY', 'policy', 'policy는 객체여야 합니다.');
  } else {
    const allowedOffsetMs = rawPolicy.allowedOffsetMs;
    const maxStretchPercent = rawPolicy.maxStretchPercent;
    const rawMinSegmentLength = rawPolicy.minSegmentLengthSec ?? rawPolicy.minSegmentLength;
    const pitchPreserve = rawPolicy.pitchPreserve;

    if (!isFiniteNumber(allowedOffsetMs) || allowedOffsetMs < 0) {
      add('INVALID_ALLOWED_OFFSET', 'policy.allowedOffsetMs', '허용 오프셋(ms)은 0 이상의 유한한 숫자여야 합니다.');
    }
    if (!isFiniteNumber(maxStretchPercent) || maxStretchPercent < 0) {
      add('INVALID_MAX_STRETCH', 'policy.maxStretchPercent', '최대 스트레치 비율(%)은 0 이상의 유한한 숫자여야 합니다.');
    }
    if (!isFiniteNumber(rawMinSegmentLength) || rawMinSegmentLength <= 0) {
      add('INVALID_MIN_SEGMENT_LENGTH', 'policy.minSegmentLengthSec', '최소 구간 길이는 0보다 큰 유한한 숫자(초)여야 합니다.');
    } else if (clipLengthSec !== null && rawMinSegmentLength > clipLengthSec + 1e-9) {
      add('MIN_SEGMENT_LENGTH_EXCEEDS_CLIP', 'policy.minSegmentLengthSec', '최소 구간 길이가 클립 길이보다 큽니다.');
    }
    if (typeof pitchPreserve !== 'boolean') {
      add('INVALID_PITCH_PRESERVE', 'policy.pitchPreserve', '피치 보존 여부는 boolean이어야 합니다.');
    }

    if (
      isFiniteNumber(allowedOffsetMs) &&
      allowedOffsetMs >= 0 &&
      isFiniteNumber(maxStretchPercent) &&
      maxStretchPercent >= 0 &&
      isFiniteNumber(rawMinSegmentLength) &&
      rawMinSegmentLength > 0 &&
      typeof pitchPreserve === 'boolean'
    ) {
      policy = {
        allowedOffsetMs,
        maxStretchPercent,
        minSegmentLengthSec: rawMinSegmentLength,
        pitchPreserve,
      };
    }
  }

  if (errors.length > 0) {
    return { errors, normalized: null };
  }

  return {
    errors: [],
    normalized: {
      points: normalizedPoints,
      clipLengthSec,
      policy,
    },
  };
}
