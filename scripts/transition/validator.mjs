import {
  BUILTIN_CURVES,
  CROSSFADE_CURVES,
  FADE_CURVES,
  analyzeCurveShape,
  evaluateCrossfadeSum,
} from "./curves.mjs";

export const DEFAULT_TOLERANCE = Object.freeze({
  equalPower: 0.01,
  equalGain: 0.01,
});

export const DEFAULT_OPTIONS = Object.freeze({
  tolerance: DEFAULT_TOLERANCE,
  curveSamples: 256,
  crossfadeSamples: 512,
  monotonicEpsilon: 1e-9,
});

export const REASON_CODES = Object.freeze({
  // 입력/구조
  INPUT_SHAPE: "입력_형식_오류",
  NO_CLIPS: "클립_없음",
  MISSING_ID: "식별자_누락",
  DUPLICATE_CLIP_ID: "식별자_중복",
  DUPLICATE_CROSSFADE_ID: "크로스페이드_중복",
  MISSING_TRACK: "트랙_누락",
  // 샘플 경계
  BOUNDARY_TYPE: "경계_유형_오류",
  BOUNDARY_NON_INTEGER: "경계_비정수",
  BOUNDARY_NEGATIVE: "경계_음수",
  BOUNDARY_RANGE: "경계_범위_오류",
  // 페이드/곡선
  FADE_DEFINITION: "페이드_정의_오류",
  FADE_EXCEEDS_CLIP: "페이드_길이_초과",
  FADE_SUM_EXCEEDS_CLIP: "페이드_합_초과",
  CURVE_DEFINITION: "곡선_정의_오류",
  CURVE_NON_MONOTONIC: "곡선_비단조",
  // 크로스페이드
  UNKNOWN_CLIP: "참조_클립_없음",
  OVERLAP_OUT_OF_RANGE: "겹침_범위_밖",
  EQUAL_POWER_SUM_ERROR: "등파워_합_오차",
  EQUAL_GAIN_SUM_ERROR: "등이득_합_오차",
  TRACK_MISMATCH: "트랙_불일치",
  SAME_CLIP_CROSSFADE: "동일_클립_크로스페이드",
  // 통과
  PASS: "정상",
});

export function normalizeOptions(options = {}) {
  const rawTolerance = options?.tolerance;
  let tolerance = { ...DEFAULT_TOLERANCE };
  if (typeof rawTolerance === "number" && Number.isFinite(rawTolerance) && rawTolerance >= 0) {
    tolerance = { equalPower: rawTolerance, equalGain: rawTolerance };
  } else if (rawTolerance && typeof rawTolerance === "object") {
    if (
      typeof rawTolerance.equalPower === "number" &&
      Number.isFinite(rawTolerance.equalPower) &&
      rawTolerance.equalPower >= 0
    ) {
      tolerance.equalPower = rawTolerance.equalPower;
    }
    if (
      typeof rawTolerance.equalGain === "number" &&
      Number.isFinite(rawTolerance.equalGain) &&
      rawTolerance.equalGain >= 0
    ) {
      tolerance.equalGain = rawTolerance.equalGain;
    }
  }

  const curveSamples =
    Number.isInteger(options?.curveSamples) && options.curveSamples >= 2
      ? options.curveSamples
      : DEFAULT_OPTIONS.curveSamples;
  const crossfadeSamples =
    Number.isInteger(options?.crossfadeSamples) && options.crossfadeSamples >= 2
      ? options.crossfadeSamples
      : DEFAULT_OPTIONS.crossfadeSamples;
  const monotonicEpsilon =
    typeof options?.monotonicEpsilon === "number" &&
    Number.isFinite(options.monotonicEpsilon) &&
    options.monotonicEpsilon >= 0
      ? options.monotonicEpsilon
      : DEFAULT_OPTIONS.monotonicEpsilon;

  return { tolerance, curveSamples, crossfadeSamples, monotonicEpsilon };
}

function makeFinding(severity, code, targetType, targetId, message, details) {
  const finding = { severity, code, targetType, targetId, message };
  if (details && Object.keys(details).length > 0) {
    finding.details = details;
  }
  return finding;
}

function error(code, targetType, targetId, message, details) {
  return makeFinding("error", code, targetType, targetId, message, details);
}

function warning(code, targetType, targetId, message, details) {
  return makeFinding("warning", code, targetType, targetId, message, details);
}

function pass(targetType, targetId, message, details) {
  return makeFinding("pass", REASON_CODES.PASS, targetType, targetId, message, details);
}

function classify(localFindings) {
  if (localFindings.some((f) => f.severity === "error")) return "error";
  if (localFindings.some((f) => f.severity === "warning")) return "warning";
  return "pass";
}

function checkSampleBoundary(value, field, targetType, targetId, local) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    local.push(
      error(
        REASON_CODES.BOUNDARY_TYPE,
        targetType,
        targetId,
        `${field} 값이 유한한 숫자가 아닙니다.`,
        { field, value },
      ),
    );
    return null;
  }
  let ok = true;
  if (!Number.isInteger(value)) {
    local.push(
      error(
        REASON_CODES.BOUNDARY_NON_INTEGER,
        targetType,
        targetId,
        `${field} 값 ${value}이(가) 정수가 아닙니다.`,
        { field, value },
      ),
    );
    ok = false;
  }
  if (value < 0) {
    local.push(
      error(
        REASON_CODES.BOUNDARY_NEGATIVE,
        targetType,
        targetId,
        `${field} 값 ${value}이(가) 음수입니다.`,
        { field, value },
      ),
    );
    ok = false;
  }
  return ok ? value : null;
}

function validatePointSeries(points, direction, field, targetType, targetId, opts, local) {
  if (!Array.isArray(points) || points.length < 2) {
    local.push(
      error(
        REASON_CODES.CURVE_DEFINITION,
        targetType,
        targetId,
        `${field} 커스텀 곡선 점은 2개 이상의 배열이어야 합니다.`,
        { field },
      ),
    );
    return null;
  }

  const normalized = [];
  for (let i = 0; i < points.length; i += 1) {
    const raw = points[i];
    let t;
    let gain;
    if (Array.isArray(raw)) {
      [t, gain] = raw;
    } else if (raw && typeof raw === "object") {
      t = raw.t;
      gain = raw.gain;
    }
    if (
      typeof t !== "number" ||
      typeof gain !== "number" ||
      !Number.isFinite(t) ||
      !Number.isFinite(gain)
    ) {
      local.push(
        error(
          REASON_CODES.CURVE_DEFINITION,
          targetType,
          targetId,
          `${field}[${i}] 점의 t/gain이 유한한 숫자가 아닙니다.`,
          { field, index: i },
        ),
      );
      return null;
    }
    if (t < 0 || t > 1) {
      local.push(
        error(
          REASON_CODES.CURVE_DEFINITION,
          targetType,
          targetId,
          `${field}[${i}] t 값 ${t}이(가) 0~1 범위를 벗어났습니다.`,
          { field, index: i, t },
        ),
      );
      return null;
    }
    normalized.push({ t, gain });
  }

  for (let i = 1; i < normalized.length; i += 1) {
    if (normalized[i].t <= normalized[i - 1].t) {
      local.push(
        error(
          REASON_CODES.CURVE_DEFINITION,
          targetType,
          targetId,
          `${field} 점의 t 값이 오름차순이 아닙니다.`,
          { field, index: i },
        ),
      );
      return null;
    }
  }

  if (
    Math.abs(normalized[0].t - 0) > 1e-9 ||
    Math.abs(normalized[normalized.length - 1].t - 1) > 1e-9
  ) {
    local.push(
      error(
        REASON_CODES.CURVE_DEFINITION,
        targetType,
        targetId,
        `${field} 커스텀 곡선은 t=0과 t=1 점을 포함해야 합니다.`,
        { field },
      ),
    );
    return null;
  }

  const shape = analyzeCurveShape(
    "linear",
    direction,
    normalized,
    opts.curveSamples,
    opts.monotonicEpsilon,
  );
  if (!shape.rangeOk || !shape.endpointsOk) {
    local.push(
      error(
        REASON_CODES.CURVE_DEFINITION,
        targetType,
        targetId,
        `${field} 곡선의 게인 범위 또는 끝점이 잘못되었습니다.`,
        {
          field,
          min: shape.min,
          max: shape.max,
          startGain: shape.startGain,
          endGain: shape.endGain,
        },
      ),
    );
  }
  if (!shape.monotonic) {
    local.push(
      error(
        REASON_CODES.CURVE_NON_MONOTONIC,
        targetType,
        targetId,
        `${field} 곡선이 단조가 아닙니다.`,
        { field, direction },
      ),
    );
  }
  return normalized;
}

function validateFade(rawFade, fadeKey, direction, targetType, targetId, opts, local) {
  if (rawFade === undefined || rawFade === null) {
    return {
      present: false,
      lengthSamples: 0,
      curve: "linear",
      points: null,
    };
  }
  if (typeof rawFade !== "object" || Array.isArray(rawFade)) {
    local.push(
      error(
        REASON_CODES.FADE_DEFINITION,
        targetType,
        targetId,
        `${fadeKey} 정의가 객체가 아닙니다.`,
        { field: fadeKey },
      ),
    );
    return { present: true, lengthSamples: null, curve: null, points: null };
  }

  let lengthSamples = null;
  if (!("lengthSamples" in rawFade)) {
    local.push(
      error(
        REASON_CODES.FADE_DEFINITION,
        targetType,
        targetId,
        `${fadeKey}.lengthSamples 값이 없습니다.`,
        { field: `${fadeKey}.lengthSamples` },
      ),
    );
  } else {
    lengthSamples = checkSampleBoundary(
      rawFade.lengthSamples,
      `${fadeKey}.lengthSamples`,
      targetType,
      targetId,
      local,
    );
  }

  const curve = rawFade.curve;
  if (typeof curve !== "string" || !FADE_CURVES.includes(curve)) {
    local.push(
      error(
        REASON_CODES.FADE_DEFINITION,
        targetType,
        targetId,
        `${fadeKey} 곡선 종류 '${String(curve)}'이(가) 지원되지 않습니다.`,
        { field: `${fadeKey}.curve`, curve },
      ),
    );
    return { present: true, lengthSamples, curve: null, points: null };
  }

  let points = null;
  if (curve === "custom") {
    points = validatePointSeries(
      rawFade.points,
      direction,
      `${fadeKey}.points`,
      targetType,
      targetId,
      opts,
      local,
    );
  } else {
    const shape = analyzeCurveShape(
      curve,
      direction,
      null,
      opts.curveSamples,
      opts.monotonicEpsilon,
    );
    if (!shape.rangeOk || !shape.endpointsOk) {
      local.push(
        error(
          REASON_CODES.CURVE_DEFINITION,
          targetType,
          targetId,
          `${fadeKey} 곡선의 게인 범위 또는 끝점이 잘못되었습니다.`,
          { field: `${fadeKey}.curve`, curve },
        ),
      );
    }
    if (!shape.monotonic) {
      local.push(
        error(
          REASON_CODES.CURVE_NON_MONOTONIC,
          targetType,
          targetId,
          `${fadeKey} 곡선이 단조가 아닙니다.`,
          { field: `${fadeKey}.curve`, curve, direction },
        ),
      );
    }
  }

  return { present: true, lengthSamples, curve, points };
}

function validateClip(clip, index, opts, isDuplicate = false) {
  const local = [];
  const targetType = "clip";
  const fallbackId = `clip[${index}]`;
  const id =
    clip && typeof clip.id === "string" && clip.id.trim().length > 0
      ? clip.id
      : fallbackId;

  if (!clip || typeof clip !== "object" || Array.isArray(clip)) {
    local.push(
      error(
        REASON_CODES.INPUT_SHAPE,
        targetType,
        id,
        `clips[${index}] 항목이 객체가 아닙니다.`,
        { index },
      ),
    );
    return {
      report: {
        id,
        track: null,
        status: classify(local),
        clipLengthSamples: null,
        findings: local,
      },
      info: {
        id,
        raw: null,
        start: null,
        end: null,
        track: null,
        validRange: false,
        hasId: false,
      },
      findings: local,
    };
  }

  if (typeof clip.id !== "string" || clip.id.trim().length === 0) {
    local.push(
      error(
        REASON_CODES.MISSING_ID,
        targetType,
        id,
        `clips[${index}]에 id가 없습니다.`,
        { index },
      ),
    );
  } else if (isDuplicate) {
    local.push(
      error(
        REASON_CODES.DUPLICATE_CLIP_ID,
        targetType,
        id,
        `클립 ID '${id}'이(가) 중복되었습니다.`,
        { clipId: id },
      ),
    );
  }

  let track = null;
  if (typeof clip.track !== "string" || clip.track.trim().length === 0) {
    local.push(
      warning(
        REASON_CODES.MISSING_TRACK,
        targetType,
        id,
        `클립 '${id}'에 track 정보가 없습니다.`,
      ),
    );
  } else {
    track = clip.track;
  }

  const start = checkSampleBoundary(
    clip.startSample,
    "startSample",
    targetType,
    id,
    local,
  );
  const end = checkSampleBoundary(
    clip.endSample,
    "endSample",
    targetType,
    id,
    local,
  );

  let clipLength = null;
  if (start !== null && end !== null) {
    if (end <= start) {
      local.push(
        error(
          REASON_CODES.BOUNDARY_RANGE,
          targetType,
          id,
          `클립 '${id}'의 endSample(${end})이(가) startSample(${start})보다 크지 않습니다.`,
          { startSample: start, endSample: end },
        ),
      );
    } else {
      clipLength = end - start;
    }
  }

  const fadeIn = validateFade(
    clip.fadeIn,
    "fadeIn",
    "in",
    targetType,
    id,
    opts,
    local,
  );
  const fadeOut = validateFade(
    clip.fadeOut,
    "fadeOut",
    "out",
    targetType,
    id,
    opts,
    local,
  );

  if (clipLength !== null) {
    const inLen = fadeIn.lengthSamples;
    const outLen = fadeOut.lengthSamples;
    let anyExceeds = false;
    if (inLen !== null && inLen > clipLength) {
      anyExceeds = true;
      local.push(
        error(
          REASON_CODES.FADE_EXCEEDS_CLIP,
          targetType,
          id,
          `클립 '${id}'의 fadeIn 길이(${inLen})가 클립 길이(${clipLength})를 넘습니다.`,
          { fade: "fadeIn", fadeLengthSamples: inLen, clipLengthSamples: clipLength },
        ),
      );
    }
    if (outLen !== null && outLen > clipLength) {
      anyExceeds = true;
      local.push(
        error(
          REASON_CODES.FADE_EXCEEDS_CLIP,
          targetType,
          id,
          `클립 '${id}'의 fadeOut 길이(${outLen})가 클립 길이(${clipLength})를 넘습니다.`,
          { fade: "fadeOut", fadeLengthSamples: outLen, clipLengthSamples: clipLength },
        ),
      );
    }
    if (!anyExceeds && inLen !== null && outLen !== null && inLen + outLen > clipLength) {
      local.push(
        error(
          REASON_CODES.FADE_SUM_EXCEEDS_CLIP,
          targetType,
          id,
          `클립 '${id}'의 페이드인+아웃 합(${inLen + outLen})이 클립 길이(${clipLength})를 넘습니다.`,
          {
            fadeInLengthSamples: inLen,
            fadeOutLengthSamples: outLen,
            sumSamples: inLen + outLen,
            clipLengthSamples: clipLength,
          },
        ),
      );
    }
  }

  const status = classify(local);
  if (status === "pass") {
    local.push(
      pass(
        targetType,
        id,
        `클립 '${id}'의 경계·페이드 길이·곡선이 정상입니다.`,
        { clipLengthSamples: clipLength },
      ),
    );
  }

  return {
    report: {
      id,
      track,
      status,
      clipLengthSamples: clipLength,
      findings: local,
    },
    info: {
      id,
      raw: clip,
      start,
      end,
      track,
      clipLength,
      validRange: start !== null && end !== null && end > start,
      hasId: typeof clip.id === "string" && clip.id.trim().length > 0,
    },
    findings: local,
  };
}

function validateCrossfade(xf, index, opts, clipInfoMap, isDuplicate = false) {
  const local = [];
  const targetType = "crossfade";
  const fallbackId = `crossfade[${index}]`;
  const id =
    xf && typeof xf.id === "string" && xf.id.trim().length > 0
      ? xf.id
      : fallbackId;

  if (!xf || typeof xf !== "object" || Array.isArray(xf)) {
    local.push(
      error(
        REASON_CODES.INPUT_SHAPE,
        targetType,
        id,
        `crossfades[${index}] 항목이 객체가 아닙니다.`,
        { index },
      ),
    );
    const status = classify(local);
    return {
      report: {
        id,
        status,
        fromClipId: null,
        toClipId: null,
        findings: local,
      },
      findings: local,
    };
  }

  if (typeof xf.id !== "string" || xf.id.trim().length === 0) {
    local.push(
      error(
        REASON_CODES.MISSING_ID,
        targetType,
        id,
        `crossfades[${index}]에 id가 없습니다.`,
        { index },
      ),
    );
  } else if (isDuplicate) {
    local.push(
      error(
        REASON_CODES.DUPLICATE_CROSSFADE_ID,
        targetType,
        id,
        `크로스페이드 ID '${id}'이(가) 중복되었습니다.`,
        { crossfadeId: id },
      ),
    );
  }

  const fromInfo =
    typeof xf.fromClipId === "string" ? clipInfoMap.get(xf.fromClipId) : undefined;
  const toInfo =
    typeof xf.toClipId === "string" ? clipInfoMap.get(xf.toClipId) : undefined;

  if (!fromInfo) {
    local.push(
      error(
        REASON_CODES.UNKNOWN_CLIP,
        targetType,
        id,
        `크로스페이드 '${id}'의 fromClipId '${String(xf.fromClipId)}'를 찾을 수 없습니다.`,
        { field: "fromClipId", clipId: xf.fromClipId ?? null },
      ),
    );
  }
  if (!toInfo) {
    local.push(
      error(
        REASON_CODES.UNKNOWN_CLIP,
        targetType,
        id,
        `크로스페이드 '${id}'의 toClipId '${String(xf.toClipId)}'를 찾을 수 없습니다.`,
        { field: "toClipId", clipId: xf.toClipId ?? null },
      ),
    );
  }
  if (
    fromInfo &&
    toInfo &&
    typeof xf.fromClipId === "string" &&
    xf.fromClipId === xf.toClipId
  ) {
    local.push(
      warning(
        REASON_CODES.SAME_CLIP_CROSSFADE,
        targetType,
        id,
        `크로스페이드 '${id}'가 같은 클립 '${xf.fromClipId}'을(를) 두 번 참조합니다.`,
        { clipId: xf.fromClipId },
      ),
    );
  }

  if (
    fromInfo &&
    toInfo &&
    fromInfo.track &&
    toInfo.track &&
    fromInfo.track !== toInfo.track
  ) {
    local.push(
      warning(
        REASON_CODES.TRACK_MISMATCH,
        targetType,
        id,
        `크로스페이드 '${id}'의 두 클립 트랙이 다릅니다(${fromInfo.track} ≠ ${toInfo.track}).`,
        { fromTrack: fromInfo.track, toTrack: toInfo.track },
      ),
    );
  }

  const start = checkSampleBoundary(
    xf.startSample,
    "startSample",
    targetType,
    id,
    local,
  );
  const end = checkSampleBoundary(
    xf.endSample,
    "endSample",
    targetType,
    id,
    local,
  );

  let rangeValid = false;
  if (start !== null && end !== null) {
    if (end <= start) {
      local.push(
        error(
          REASON_CODES.BOUNDARY_RANGE,
          targetType,
          id,
          `크로스페이드 '${id}'의 endSample(${end})이(가) startSample(${start})보다 크지 않습니다.`,
          { startSample: start, endSample: end },
        ),
      );
    } else {
      rangeValid = true;
    }
  }

  if (
    rangeValid &&
    fromInfo &&
    toInfo &&
    fromInfo.validRange &&
    toInfo.validRange
  ) {
    const overlapStart = Math.max(fromInfo.start, toInfo.start);
    const overlapEnd = Math.min(fromInfo.end, toInfo.end);
    const hasOverlap = overlapStart < overlapEnd;
    if (!hasOverlap || start < overlapStart || end > overlapEnd) {
      local.push(
        error(
          REASON_CODES.OVERLAP_OUT_OF_RANGE,
          targetType,
          id,
          `크로스페이드 '${id}' 구간 [${start}, ${end})이 두 클립의 겹침 [${overlapStart}, ${overlapEnd}) 밖입니다.`,
          {
            crossfadeStartSample: start,
            crossfadeEndSample: end,
            overlapStartSample: overlapStart,
            overlapEndSample: overlapEnd,
            hasOverlap,
          },
        ),
      );
    }
  }

  const curve = xf.curve === undefined ? "equal-power" : xf.curve;
  let curveValid = true;
  if (typeof curve !== "string" || !CROSSFADE_CURVES.includes(curve)) {
    curveValid = false;
    local.push(
      error(
        REASON_CODES.CURVE_DEFINITION,
        targetType,
        id,
        `크로스페이드 '${id}' 곡선 종류 '${String(curve)}'이(가) 지원되지 않습니다.`,
        { field: "curve", curve },
      ),
    );
  }

  let outPoints = null;
  let inPoints = null;
  let pointsValid = true;
  if (xf.outPoints !== undefined) {
    outPoints = validatePointSeries(
      xf.outPoints,
      "out",
      "outPoints",
      targetType,
      id,
      opts,
      local,
    );
    if (!outPoints) pointsValid = false;
  }
  if (xf.inPoints !== undefined) {
    inPoints = validatePointSeries(
      xf.inPoints,
      "in",
      "inPoints",
      targetType,
      id,
      opts,
      local,
    );
    if (!inPoints) pointsValid = false;
  }

  if (rangeValid && curveValid && pointsValid) {
    const tolerance =
      curve === "equal-power" ? opts.tolerance.equalPower : opts.tolerance.equalGain;
    const result = evaluateCrossfadeSum(
      curve,
      outPoints,
      inPoints,
      opts.crossfadeSamples,
      tolerance,
    );
    if (!result.ok) {
      const code =
        result.rule === "equal-power"
          ? REASON_CODES.EQUAL_POWER_SUM_ERROR
          : REASON_CODES.EQUAL_GAIN_SUM_ERROR;
      const label = result.rule === "equal-power" ? "제곱합" : "합";
      local.push(
        error(
          code,
          targetType,
          id,
          `크로스페이드 '${id}'의 ${result.rule} ${label} 최대 오차 ${result.maxDeviation.toFixed(6)}이(가) 허용오차 ${tolerance}를 넘습니다.`,
          {
            rule: result.rule,
            curve,
            maxDeviation: result.maxDeviation,
            tolerance,
            at: result.at,
            samples: result.samples,
          },
        ),
      );
    }
  }

  const status = classify(local);
  if (status === "pass") {
    local.push(
      pass(
        targetType,
        id,
        `크로스페이드 '${id}'의 겹침 구간·곡선 합 정합이 정상입니다.`,
        {
          fromClipId: xf.fromClipId,
          toClipId: xf.toClipId,
          startSample: start,
          endSample: end,
          curve,
        },
      ),
    );
  }

  return {
    report: {
      id,
      status,
      fromClipId: xf.fromClipId ?? null,
      toClipId: xf.toClipId ?? null,
      startSample: start,
      endSample: end,
      curve: typeof curve === "string" ? curve : null,
      findings: local,
    },
    findings: local,
  };
}

export function validateMontage(input, options = {}) {
  const opts = normalizeOptions(options);
  const findings = [];
  const clipReports = [];
  const crossfadeReports = [];
  const clipInfoMap = new Map();

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    findings.push(
      error(
        REASON_CODES.INPUT_SHAPE,
        "input",
        "input",
        "입력 데이터가 JSON 객체가 아닙니다.",
      ),
    );
    return buildResult(findings, clipReports, crossfadeReports, opts, 0, 0);
  }

  const rawClips = input.clips;
  const rawCrossfades = input.crossfades === undefined ? [] : input.crossfades;

  if (!Array.isArray(rawClips)) {
    findings.push(
      error(
        REASON_CODES.INPUT_SHAPE,
        "input",
        "clips",
        "clips 필드가 배열이 아닙니다.",
        { field: "clips" },
      ),
    );
  } else if (rawClips.length === 0) {
    findings.push(
      error(
        REASON_CODES.NO_CLIPS,
        "input",
        "clips",
        "검사할 클립이 없습니다.",
        { field: "clips" },
      ),
    );
  }

  if (!Array.isArray(rawCrossfades)) {
    findings.push(
      error(
        REASON_CODES.INPUT_SHAPE,
        "input",
        "crossfades",
        "crossfades 필드가 배열이 아닙니다.",
        { field: "crossfades" },
      ),
    );
  }

  const clips = Array.isArray(rawClips) ? rawClips : [];
  const crossfades = Array.isArray(rawCrossfades) ? rawCrossfades : [];

  const seenClipIds = new Set();
  for (let i = 0; i < clips.length; i += 1) {
    const rawClip = clips[i];
    const rawId =
      rawClip && typeof rawClip.id === "string" && rawClip.id.trim().length > 0
        ? rawClip.id
        : null;
    const isDuplicate = rawId !== null && seenClipIds.has(rawId);
    if (rawId !== null) seenClipIds.add(rawId);
    const { report, info, findings: local } = validateClip(
      rawClip,
      i,
      opts,
      isDuplicate,
    );
    clipReports.push(report);
    findings.push(...local);
    if (info.hasId && !clipInfoMap.has(info.id)) {
      clipInfoMap.set(info.id, info);
    }
  }

  const seenCrossfadeIds = new Set();
  for (let i = 0; i < crossfades.length; i += 1) {
    const rawCrossfade = crossfades[i];
    const rawId =
      rawCrossfade &&
      typeof rawCrossfade.id === "string" &&
      rawCrossfade.id.trim().length > 0
        ? rawCrossfade.id
        : null;
    const isDuplicate = rawId !== null && seenCrossfadeIds.has(rawId);
    if (rawId !== null) seenCrossfadeIds.add(rawId);
    const { report, findings: local } = validateCrossfade(
      rawCrossfade,
      i,
      opts,
      clipInfoMap,
      isDuplicate,
    );
    crossfadeReports.push(report);
    findings.push(...local);
  }

  return buildResult(
    findings,
    clipReports,
    crossfadeReports,
    opts,
    clips.length,
    crossfades.length,
  );
}

function buildResult(
  findings,
  clipReports,
  crossfadeReports,
  opts,
  clipCount,
  crossfadeCount,
) {
  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.filter((f) => f.severity === "warning").length;
  const passes = findings.filter((f) => f.severity === "pass").length;
  const status = errors > 0 ? "error" : warnings > 0 ? "warning" : "pass";

  return {
    ok: status !== "error",
    status,
    summary: {
      errors,
      warnings,
      passes,
      totalFindings: findings.length,
      clipCount,
      crossfadeCount,
    },
    options: opts,
    clips: clipReports,
    crossfades: crossfadeReports,
    findings,
  };
}
