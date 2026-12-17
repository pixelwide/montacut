/**
 * 몬타컷 멀티캠 동기화 오프셋·드리프트 검사기 (순수 모듈, 외부 의존성 없음)
 *
 * 입력의 모든 값은 합성 데이터이며, 실제 미디어 파일에는 접근하지 않는다.
 *
 * 마커 쌍 [refSec, candSec]은 "기준 클립의 refSec 지점과 후보 클립의 candSec 지점이
 * 같은 소리/사건"임을 뜻한다. 따라서 candSec - refSec > 0 이면 후보 클립의 미디어
 * 시계가 기준보다 앞서 있다고 해석한다.
 *
 * - 오프셋(초): candSec - refSec 값들의 중앙값.
 *   타임라인 제안 시작 프레임 = 기준 시작 프레임 - round(offsetSec * 기준 fps).
 * - 드리프트(ppm): candSec = slope * refSec + intercept 선형 회귀의 (slope - 1) * 1e6.
 * - 잔차(ms): 회귀 직선으로 예측한 candSec와 실제 candSec의 차이.
 */

const DEFAULT_TOLERANCE_MS = 10;
const DEFAULT_DRIFT_TOLERANCE_PPM = 500;

/** -0을 0으로 정규화하고 지정 자릿수로 반올림한다. */
export function round(value, digits = 6) {
  if (!Number.isFinite(value)) return value;
  const rounded = Number(value.toFixed(digits));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function assertClip(clip, label) {
  if (!clip || typeof clip !== 'object' || Array.isArray(clip)) {
    throw new TypeError(`${label} 클립 객체가 필요합니다.`);
  }
  if (typeof clip.id !== 'string' || clip.id.trim() === '') {
    throw new TypeError(`${label} 클립 id는 비어 있지 않은 문자열이어야 합니다.`);
  }
  if (!isFiniteNumber(clip.fps) || clip.fps <= 0) {
    throw new TypeError(`${label} 클립 fps는 0보다 큰 유한 숫자여야 합니다.`);
  }
  if (!Number.isInteger(clip.startTimecodeFrame) || clip.startTimecodeFrame < 0) {
    throw new TypeError(`${label} 클립 startTimecodeFrame은 0 이상의 정수여야 합니다.`);
  }
  if (!Number.isInteger(clip.lengthFrames) || clip.lengthFrames <= 0) {
    throw new TypeError(`${label} 클립 lengthFrames는 1 이상의 정수여야 합니다.`);
  }
  if (!isFiniteNumber(clip.sampleRate) || clip.sampleRate <= 0) {
    throw new TypeError(`${label} 클립 sampleRate는 0보다 큰 유한 숫자여야 합니다.`);
  }
}

/** 값 목록의 중앙값. 짝수 개면 가운데 두 값의 평균. */
export function median(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new TypeError('median()에는 하나 이상의 숫자가 필요합니다.');
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * 최소제곱 선형 회귀: y = slope * x + intercept
 * x 분산이 0이면 slope/intercept를 null로 반환한다.
 */
export function linearRegression(xs, ys) {
  if (!Array.isArray(xs) || !Array.isArray(ys) || xs.length !== ys.length) {
    throw new TypeError('linearRegression()의 xs와 ys 길이가 같아야 합니다.');
  }
  const n = xs.length;
  if (n === 0) throw new TypeError('linearRegression()에는 하나 이상의 점이 필요합니다.');

  const meanX = xs.reduce((sum, v) => sum + v, 0) / n;
  const meanY = ys.reduce((sum, v) => sum + v, 0) / n;

  let covariance = 0;
  let varianceX = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    covariance += dx * dy;
    varianceX += dx * dx;
  }

  if (varianceX === 0) {
    return { slope: null, intercept: null, meanX, meanY };
  }

  const slope = covariance / varianceX;
  const intercept = meanY - slope * meanX;
  return { slope, intercept, meanX, meanY };
}

/**
 * 마커 쌍으로 오프셋(중앙값)과 드리프트(선형 회귀 기울기)를 추정한다.
 *
 * @param {Array<[number, number]>} markers [기준 초, 후보 초] 쌍 배열
 * @returns {object} 추정 결과. 마커가 부족하거나 유효하지 않으면 상태 플래그를 포함한다.
 */
export function estimateSync(markers) {
  if (!Array.isArray(markers)) {
    return {
      valid: false,
      markerCount: 0,
      invalidMarker: false,
      offsetSec: null,
      offsetMs: null,
      slope: null,
      driftPpm: null,
      interceptSec: null,
      residualsMs: [],
      maxResidualMs: null,
      rmsResidualMs: null,
      spreadInsufficient: false,
    };
  }

  let invalidMarker = false;
  const refs = [];
  const cands = [];

  for (const pair of markers) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !isFiniteNumber(pair[0]) ||
      !isFiniteNumber(pair[1]) ||
      pair[0] < 0 ||
      pair[1] < 0
    ) {
      invalidMarker = true;
      continue;
    }
    refs.push(pair[0]);
    cands.push(pair[1]);
  }

  const markerCount = refs.length;

  if (invalidMarker || markerCount < 2) {
    return {
      valid: false,
      markerCount,
      invalidMarker,
      offsetSec: null,
      offsetMs: null,
      slope: null,
      driftPpm: null,
      interceptSec: null,
      residualsMs: [],
      maxResidualMs: null,
      rmsResidualMs: null,
      spreadInsufficient: false,
    };
  }

  const deltas = refs.map((ref, i) => cands[i] - ref);
  const offsetSec = median(deltas);
  const regression = linearRegression(refs, cands);

  if (regression.slope === null) {
    return {
      valid: false,
      markerCount,
      invalidMarker: false,
      offsetSec,
      offsetMs: offsetSec * 1000,
      slope: null,
      driftPpm: null,
      interceptSec: null,
      residualsMs: [],
      maxResidualMs: null,
      rmsResidualMs: null,
      spreadInsufficient: true,
    };
  }

  const residualsMs = [];
  let maxResidualMs = 0;
  let sumSquares = 0;
  for (let i = 0; i < markerCount; i += 1) {
    const predicted = regression.slope * refs[i] + regression.intercept;
    const residualMs = (cands[i] - predicted) * 1000;
    residualsMs.push(residualMs);
    maxResidualMs = Math.max(maxResidualMs, Math.abs(residualMs));
    sumSquares += residualMs * residualMs;
  }
  const rmsResidualMs = Math.sqrt(sumSquares / markerCount);

  return {
    valid: true,
    markerCount,
    invalidMarker: false,
    offsetSec,
    offsetMs: offsetSec * 1000,
    slope: regression.slope,
    driftPpm: (regression.slope - 1) * 1e6,
    interceptSec: regression.intercept,
    residualsMs,
    maxResidualMs,
    rmsResidualMs,
    spreadInsufficient: false,
  };
}

function makeReason(code, message) {
  return { code, message };
}

/**
 * 입력 전체를 검사해 클립별 판정과 요약을 반환한다.
 *
 * @param {object} input
 * @param {object} input.reference 기준 클립
 * @param {object[]} input.candidates 후보 클립 배열
 * @param {number} [input.toleranceMs=10] 마커 잔차 허용 오차(ms)
 * @param {number} [input.driftTolerancePpm=500] 드리프트 경고 기준(ppm)
 */
export function analyzeMulticam(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('입력은 객체여야 합니다.');
  }
  if (!input.reference) {
    throw new TypeError('reference 클립이 필요합니다.');
  }
  if (!Array.isArray(input.candidates)) {
    throw new TypeError('candidates는 배열이어야 합니다.');
  }

  const toleranceMs = input.toleranceMs ?? DEFAULT_TOLERANCE_MS;
  const driftTolerancePpm = input.driftTolerancePpm ?? DEFAULT_DRIFT_TOLERANCE_PPM;
  if (!isFiniteNumber(toleranceMs) || toleranceMs < 0) {
    throw new TypeError('toleranceMs는 0 이상의 유한 숫자여야 합니다.');
  }
  if (!isFiniteNumber(driftTolerancePpm) || driftTolerancePpm < 0) {
    throw new TypeError('driftTolerancePpm은 0 이상의 유한 숫자여야 합니다.');
  }

  const reference = input.reference;
  assertClip(reference, '기준');
  if (reference.locked !== undefined && typeof reference.locked !== 'boolean') {
    throw new TypeError('기준 클립 locked는 불리언이어야 합니다.');
  }

  const referenceEndFrame = reference.startTimecodeFrame + reference.lengthFrames;
  const referenceInfo = {
    id: reference.id,
    fps: reference.fps,
    startTimecodeFrame: reference.startTimecodeFrame,
    lengthFrames: reference.lengthFrames,
    sampleRate: reference.sampleRate,
    endFrame: referenceEndFrame,
  };

  const clips = [];

  for (const candidate of input.candidates) {
    assertClip(candidate, '후보');
    if (typeof candidate.locked !== 'boolean') {
      throw new TypeError(`후보 클립 ${candidate.id}의 locked는 불리언이어야 합니다.`);
    }

    const blocks = [];
    const warnings = [];
    const sync = estimateSync(candidate.markers);

    const metrics = {
      markerCount: sync.markerCount,
      offsetSec: null,
      offsetMs: null,
      regressionSlope: null,
      driftPpm: null,
      interceptSec: null,
      residualsMs: [],
      maxResidualMs: null,
      rmsResidualMs: null,
      fpsMismatch: candidate.fps !== reference.fps,
      frameConversionErrorFrames: null,
      proposedStartFrame: null,
      candidateLengthInRefFrames: null,
      proposedEndFrame: null,
      referenceEndFrame,
      lengthOverflowFrames: 0,
      overlaps: [],
    };

    if (sync.invalidMarker) {
      blocks.push(makeReason('INVALID_MARKER', '마커 값이 유효하지 않습니다. [기준 초, 후보 초] 형태의 0 이상 유한 숫자여야 합니다.'));
    }
    if (sync.markerCount < 2) {
      blocks.push(makeReason('INSUFFICIENT_MARKERS', `싱크 마커가 ${sync.markerCount}개뿐이라 오프셋·드리프트를 추정할 수 없습니다. 최소 2개가 필요합니다.`));
    }
    if (sync.spreadInsufficient) {
      blocks.push(makeReason('MARKER_SPREAD_INSUFFICIENT', '마커의 기준 시각이 모두 같아 선형 회귀 기울기(드리프트)를 추정할 수 없습니다.'));
    }

    if (sync.offsetSec !== null) {
      metrics.offsetSec = round(sync.offsetSec);
      metrics.offsetMs = round(sync.offsetMs);
    }
    if (sync.slope !== null) {
      metrics.regressionSlope = round(sync.slope, 9);
      metrics.driftPpm = round(sync.driftPpm, 3);
      metrics.interceptSec = round(sync.interceptSec);
      metrics.residualsMs = sync.residualsMs.map((v) => round(v));
      metrics.maxResidualMs = round(sync.maxResidualMs);
      metrics.rmsResidualMs = round(sync.rmsResidualMs);
    }

    const offsetForPlacement = sync.offsetSec ?? 0;
    const proposedStartFrame = reference.startTimecodeFrame - Math.round(offsetForPlacement * reference.fps);
    const normalizedStart = Object.is(proposedStartFrame, -0) ? 0 : proposedStartFrame;
    const candidateLengthInRefFrames = Math.round(
      (candidate.lengthFrames / candidate.fps) * reference.fps,
    );
    const proposedEndFrame = normalizedStart + candidateLengthInRefFrames;

    metrics.proposedStartFrame = normalizedStart;
    metrics.candidateLengthInRefFrames = candidateLengthInRefFrames;
    metrics.proposedEndFrame = proposedEndFrame;

    if (sync.valid) {
      const offsetFramesRef = offsetForPlacement * reference.fps;
      const offsetFramesCandidate = offsetForPlacement * candidate.fps;
      metrics.frameConversionErrorFrames = round(
        Math.abs(offsetFramesRef - offsetFramesCandidate),
      );
    }

    if (sync.valid) {
      if (metrics.maxResidualMs > toleranceMs) {
        blocks.push(
          makeReason(
            'RESIDUAL_EXCEEDS_TOLERANCE',
            `마커 잔차 최대 ${round(metrics.maxResidualMs, 3)} ms가 허용 오차 ${toleranceMs} ms를 초과했습니다.`,
          ),
        );
      }
      if (Math.abs(metrics.driftPpm) > driftTolerancePpm) {
        warnings.push(
          makeReason(
            'DRIFT_CORRECTION_NEEDED',
            `드리프트 ${round(metrics.driftPpm, 3)} ppm이 경고 기준 ${driftTolerancePpm} ppm을 초과해 보정이 필요합니다.`,
          ),
        );
      }
    }

    if (normalizedStart < 0) {
      blocks.push(
        makeReason(
          'NEGATIVE_START_FRAME',
          `제안 시작 프레임 ${normalizedStart}이 음수여서 타임라인에 배치할 수 없습니다.`,
        ),
      );
    }

    if (candidate.locked && normalizedStart !== candidate.startTimecodeFrame) {
      blocks.push(
        makeReason(
          'LOCKED_CLIP_MOVE',
          `잠긴 클립을 기존 시작 프레임 ${candidate.startTimecodeFrame}에서 제안 프레임 ${normalizedStart}으로 이동해야 합니다.`,
        ),
      );
    }

    if (metrics.fpsMismatch) {
      const errorFrames = metrics.frameConversionErrorFrames ?? 0;
      warnings.push(
        makeReason(
          'FPS_MISMATCH',
          `fps 불일치(기준 ${reference.fps}, 후보 ${candidate.fps})로 프레임 환산 오차가 ${round(errorFrames, 3)} 프레임 발생했습니다.`,
        ),
      );
    }

    if (proposedEndFrame > referenceEndFrame) {
      const overflow = proposedEndFrame - referenceEndFrame;
      metrics.lengthOverflowFrames = overflow;
      warnings.push(
        makeReason(
          'LENGTH_OVERFLOW',
          `제안 구간 끝 ${proposedEndFrame} 프레임이 기준 클립 끝 ${referenceEndFrame} 프레임을 ${overflow} 프레임 초과했습니다.`,
        ),
      );
    }

    clips.push({
      id: candidate.id,
      status: 'pass',
      verdictKo: '통과',
      locked: candidate.locked,
      existingStartFrame: candidate.startTimecodeFrame,
      fps: candidate.fps,
      sampleRate: candidate.sampleRate,
      metrics,
      blocks,
      warnings,
      reasons: [],
    });
  }

  // 후보 클립 간 제안 구간 겹침 경고 (멀티캠 특성상 겹침 자체는 정보성 경고)
  for (let i = 0; i < clips.length; i += 1) {
    for (let j = i + 1; j < clips.length; j += 1) {
      const a = clips[i];
      const b = clips[j];
      const aStart = a.metrics.proposedStartFrame;
      const aEnd = a.metrics.proposedEndFrame;
      const bStart = b.metrics.proposedStartFrame;
      const bEnd = b.metrics.proposedEndFrame;
      const overlapFrames = Math.min(aEnd, bEnd) - Math.max(aStart, bStart);
      if (overlapFrames > 0) {
        a.metrics.overlaps.push({ with: b.id, frames: overlapFrames });
        b.metrics.overlaps.push({ with: a.id, frames: overlapFrames });
        a.warnings.push(
          makeReason(
            'OVERLAP_WARNING',
            `후보 클립 ${b.id}와 제안 구간이 ${overlapFrames} 프레임 겹칩니다.`,
          ),
        );
        b.warnings.push(
          makeReason(
            'OVERLAP_WARNING',
            `후보 클립 ${a.id}와 제안 구간이 ${overlapFrames} 프레임 겹칩니다.`,
          ),
        );
      }
    }
  }

  let passed = 0;
  let warningCount = 0;
  let blocked = 0;

  for (const clip of clips) {
    clip.reasons = [...clip.blocks, ...clip.warnings];
    if (clip.blocks.length > 0) {
      clip.status = 'blocked';
      clip.verdictKo = '차단';
      blocked += 1;
    } else if (clip.warnings.length > 0) {
      clip.status = 'warning';
      clip.verdictKo = '경고';
      warningCount += 1;
    } else {
      clip.status = 'pass';
      clip.verdictKo = '통과';
      passed += 1;
    }
  }

  return {
    toleranceMs,
    driftTolerancePpm,
    reference: referenceInfo,
    summary: {
      total: clips.length,
      passed,
      warnings: warningCount,
      blocked,
    },
    clips,
  };
}
