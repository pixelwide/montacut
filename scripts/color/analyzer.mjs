import {
  KNOWN_COLORSPACES,
  KNOWN_RANGES,
  REASON_CODES,
  REASON_MESSAGES,
  SEVERITY,
  VALID_BIT_DEPTHS,
} from './constants.mjs';
import {
  hasDithering,
  hasLogConversion,
  hasTonemapping,
  isHdrMetadataPresent,
  isKnownColorspace,
  isKnownRange,
  isKnownTransfer,
  isLogClip,
  isSdrExport,
  normalizeClip,
  normalizeProject,
  resolveLogConversion,
} from './normalize.mjs';

function makeReason(code, severity, detail) {
  const base = REASON_MESSAGES[code];
  return {
    code,
    severity,
    message: detail ? `${base}: ${detail}` : base,
  };
}

export function analyzeClipReasons(clip, project) {
  const reasons = [];

  if (!clip.isObject) {
    reasons.push(makeReason(REASON_CODES.INVALID_CLIP, SEVERITY.ERROR, '객체가 아닌 클립 항목'));
  } else if (!clip.hasValidId) {
    reasons.push(makeReason(REASON_CODES.INVALID_CLIP, SEVERITY.ERROR, 'ID 누락'));
  }

  if (!isKnownColorspace(clip.colorspace)) {
    reasons.push(
      makeReason(
        REASON_CODES.UNKNOWN_COLORSPACE,
        SEVERITY.ERROR,
        String(clip.colorspaceRaw ?? '값 없음'),
      ),
    );
  }

  if (!isKnownTransfer(clip.transfer)) {
    reasons.push(
      makeReason(
        REASON_CODES.UNKNOWN_TRANSFER,
        SEVERITY.ERROR,
        String(clip.transferRaw ?? '값 없음'),
      ),
    );
  }

  if (!isKnownRange(clip.range)) {
    reasons.push(
      makeReason(
        REASON_CODES.UNKNOWN_RANGE,
        SEVERITY.ERROR,
        String(clip.rangeRaw ?? '값 없음'),
      ),
    );
  }

  if (!Number.isInteger(clip.bitDepth) || !VALID_BIT_DEPTHS.includes(clip.bitDepth)) {
    reasons.push(
      makeReason(
        REASON_CODES.INVALID_BIT_DEPTH,
        SEVERITY.ERROR,
        String(clip.bitDepth ?? '값 없음'),
      ),
    );
  }

  if (isLogClip(clip) && !hasLogConversion(clip, project)) {
    reasons.push(makeReason(REASON_CODES.MISSING_LOG_CONVERSION, SEVERITY.ERROR));
  }

  if (
    isKnownRange(clip.range) &&
    isKnownRange(project.export.range) &&
    clip.range !== project.export.range
  ) {
    reasons.push(
      makeReason(
        REASON_CODES.RANGE_DOUBLE_CONVERSION,
        SEVERITY.WARNING,
        `클립 ${clip.range} → 내보내기 ${project.export.range}`,
      ),
    );
  }

  const needsBt2020ToBt709 =
    clip.colorspace === 'bt2020' && project.export.colorspace === 'bt709';
  if (needsBt2020ToBt709 && !hasTonemapping(project)) {
    reasons.push(
      makeReason(
        REASON_CODES.MISSING_TONEMAPPING_BT2020_TO_BT709,
        SEVERITY.ERROR,
        `톤매핑 정책=${String(project.tonemapping)}`,
      ),
    );
  }

  const hdrToSdr = isHdrMetadataPresent(clip.hdrMetadata) && isSdrExport(project);
  if (hdrToSdr && !hasTonemapping(project)) {
    reasons.push(
      makeReason(
        REASON_CODES.MISSING_TONEMAPPING_HDR_TO_SDR,
        SEVERITY.ERROR,
        `내보내기 ${project.export.colorspace}/${project.export.transfer}`,
      ),
    );
  }

  const bitDepthReductionTo8 =
    Number.isInteger(clip.bitDepth) &&
    Number.isInteger(project.export.bitDepth) &&
    clip.bitDepth >= 10 &&
    project.export.bitDepth <= 8;
  if (bitDepthReductionTo8 && !hasDithering(project)) {
    reasons.push(
      makeReason(
        REASON_CODES.DITHERING_MISSING,
        SEVERITY.WARNING,
        `${clip.bitDepth}비트 → ${project.export.bitDepth}비트`,
      ),
    );
  }

  return reasons;
}

export function buildConversionPlan(clip, project, reasons) {
  const steps = [];
  let order = 1;
  const hasReason = (code) => reasons.some((reason) => reason.code === code);
  const push = (step) => {
    steps.push({ order: order++, ...step });
  };

  const knownSourceColorspace = isKnownColorspace(clip.colorspace);
  const knownTargetColorspace = isKnownColorspace(project.export.colorspace);
  const knownWorkingColorspace = isKnownColorspace(project.workingColorspace);

  push({
    type: 'transfer-decode',
    from: clip.transfer,
    to: 'scene-linear',
    status: isKnownTransfer(clip.transfer) ? 'ready' : 'unknown',
    note: isKnownTransfer(clip.transfer)
      ? '소스 전송함수 디코딩'
      : '전송함수를 알 수 없어 확인 필요',
  });

  const logClip = isLogClip(clip);
  if (logClip) {
    const present = hasLogConversion(clip, project);
    push({
      type: 'log-conversion',
      from: 'log',
      to: project.workingColorspace,
      policy: resolveLogConversion(clip, project),
      status: present ? 'ready' : 'missing',
      note: present ? '로그 변환 경로 적용' : '로그 변환 경로 누락',
    });
  }

  if (
    !logClip &&
    knownSourceColorspace &&
    knownWorkingColorspace &&
    clip.colorspace !== project.workingColorspace
  ) {
    push({
      type: 'gamut-conversion',
      from: clip.colorspace,
      to: project.workingColorspace,
      status: 'ready',
      note: '작업 색공간으로 색역 변환',
    });
  }

  const needsBt2020ToBt709 =
    clip.colorspace === 'bt2020' && project.export.colorspace === 'bt709';
  const needsHdrToSdr = isHdrMetadataPresent(clip.hdrMetadata) && isSdrExport(project);
  if (needsBt2020ToBt709 || needsHdrToSdr) {
    const missing =
      hasReason(REASON_CODES.MISSING_TONEMAPPING_BT2020_TO_BT709) ||
      hasReason(REASON_CODES.MISSING_TONEMAPPING_HDR_TO_SDR);
    push({
      type: 'tonemapping',
      from: clip.colorspace,
      to: project.export.colorspace,
      policy: project.tonemapping,
      status: missing ? 'missing' : 'ready',
      note: missing ? '톤매핑 정책 누락' : '톤매핑 정책 적용',
    });
  }

  if (
    knownWorkingColorspace &&
    knownTargetColorspace &&
    project.workingColorspace !== project.export.colorspace
  ) {
    push({
      type: 'gamut-conversion',
      from: project.workingColorspace,
      to: project.export.colorspace,
      status: 'ready',
      note: '내보내기 색공간으로 색역 변환',
    });
  }

  if (
    isKnownRange(clip.range) &&
    isKnownRange(project.export.range) &&
    clip.range !== project.export.range
  ) {
    push({
      type: 'range-conversion',
      from: clip.range,
      to: project.export.range,
      status: 'ready',
      note: '범위 변환(이중 변환 위험 확인 필요)',
    });
  }

  if (
    Number.isInteger(clip.bitDepth) &&
    Number.isInteger(project.export.bitDepth) &&
    clip.bitDepth !== project.export.bitDepth
  ) {
    push({
      type: 'bit-depth-conversion',
      from: clip.bitDepth,
      to: project.export.bitDepth,
      status: 'ready',
      note: `${clip.bitDepth}비트 → ${project.export.bitDepth}비트`,
    });
  }

  const needsDithering =
    Number.isInteger(clip.bitDepth) &&
    Number.isInteger(project.export.bitDepth) &&
    clip.bitDepth >= 10 &&
    project.export.bitDepth <= 8;
  if (needsDithering) {
    const missing = hasReason(REASON_CODES.DITHERING_MISSING);
    push({
      type: 'dithering',
      from: clip.bitDepth,
      to: project.export.bitDepth,
      policy: project.export.dithering,
      status: missing ? 'missing' : 'ready',
      note: missing ? '디더링 정책 누락' : '디더링 정책 적용',
    });
  }

  return {
    source: {
      colorspace: clip.colorspace,
      transfer: clip.transfer,
      range: clip.range,
      bitDepth: clip.bitDepth,
      hdrMetadata: clip.hdrMetadata,
    },
    workingColorspace: project.workingColorspace,
    target: {
      colorspace: project.export.colorspace,
      transfer: project.export.transfer,
      range: project.export.range,
      bitDepth: project.export.bitDepth,
    },
    tonemapping: project.tonemapping,
    dithering: project.export.dithering,
    steps,
  };
}

export function statusFromReasons(reasons) {
  if (reasons.some((reason) => reason.severity === SEVERITY.ERROR)) return SEVERITY.ERROR;
  if (reasons.some((reason) => reason.severity === SEVERITY.WARNING)) return SEVERITY.WARNING;
  return SEVERITY.PASS;
}

export function analyzeClip(rawClip, project, index = 0) {
  const clip = normalizeClip(rawClip, index);
  const reasons = analyzeClipReasons(clip, project);
  const status = statusFromReasons(reasons);
  const plan = buildConversionPlan(clip, project, reasons);
  return {
    id: clip.id,
    status,
    reasons,
    plan,
  };
}

export function analyzeProject(input) {
  if (input == null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('입력은 { project, clips } 형태의 객체여야 합니다.');
  }
  if (!Array.isArray(input.clips)) {
    throw new TypeError('입력의 clips는 배열이어야 합니다.');
  }
  if (
    input.project == null ||
    typeof input.project !== 'object' ||
    Array.isArray(input.project)
  ) {
    throw new TypeError('입력의 project는 객체여야 합니다.');
  }

  const project = normalizeProject(input.project);
  const clips = Array.from(input.clips, (rawClip, index) => analyzeClip(rawClip, project, index));

  const summary = {
    total: clips.length,
    pass: clips.filter((clip) => clip.status === SEVERITY.PASS).length,
    warning: clips.filter((clip) => clip.status === SEVERITY.WARNING).length,
    error: clips.filter((clip) => clip.status === SEVERITY.ERROR).length,
    errorReasons: clips.reduce(
      (count, clip) =>
        count + clip.reasons.filter((reason) => reason.severity === SEVERITY.ERROR).length,
      0,
    ),
    warningReasons: clips.reduce(
      (count, clip) =>
        count + clip.reasons.filter((reason) => reason.severity === SEVERITY.WARNING).length,
      0,
    ),
  };

  const status =
    summary.error > 0 ? SEVERITY.ERROR : summary.warning > 0 ? SEVERITY.WARNING : SEVERITY.PASS;

  return {
    status,
    summary,
    project,
    clips,
  };
}

export { KNOWN_COLORSPACES, KNOWN_RANGES };
