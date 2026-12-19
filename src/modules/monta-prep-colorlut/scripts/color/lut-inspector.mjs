import {
  DEFAULT_RULES,
  PRIORITY_LABELS,
  REASON_DEFINITIONS,
  STATUS_LABELS,
  STEP_LABELS,
  STEP_NAMES,
  mergeRules,
} from './lut-rules.mjs';

function makeReason(code, message, meta, severityOverride) {
  const definition = Object.hasOwn(REASON_DEFINITIONS, code)
    ? REASON_DEFINITIONS[code]
    : undefined;
  if (!definition) {
    throw new Error(`정의되지 않은 사유 코드: ${code}`);
  }
  const severity = severityOverride ?? definition.severity;
  return {
    code,
    label: definition.label,
    message,
    severity,
    priority: severity === 'block' ? 1 : 2,
    ...(meta ? { meta } : {}),
  };
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function formatStep(step) {
  return Object.hasOwn(STEP_LABELS, step) ? `${STEP_LABELS[step]}(${step})` : String(step);
}

function inspectSteps(steps, rules, addReason) {
  if (!Array.isArray(steps)) {
    addReason(
      'INVALID_STEPS',
      '적용 순서 단계 목록이 배열이 아닙니다.',
      { receivedType: typeof steps },
    );
    return;
  }

  // 희소 배열의 빈 슬롯도 비어 있는 단계로 검사하기 위해 조밀 배열로 변환한다.
  const normalizedSteps = Array.from(steps);

  if (!normalizedSteps.every(isNonEmptyString)) {
    addReason(
      'INVALID_STEPS',
      '적용 순서 단계 목록에 비어 있거나 문자열이 아닌 단계가 있습니다.',
    );
  }

  const stringSteps = normalizedSteps.filter(isNonEmptyString);

  const seen = new Set();
  const duplicates = new Set();
  for (const step of stringSteps) {
    if (seen.has(step)) duplicates.add(step);
    seen.add(step);
  }
  if (duplicates.size > 0) {
    const list = [...duplicates];
    addReason(
      'DUPLICATE_STEP',
      `중복된 단계가 있습니다: ${list.map(formatStep).join(', ')}`,
      { duplicates: list },
    );
  }

  const knownOrder = rules.requiredStepOrder;
  const knownSet = new Set(knownOrder);
  const unknown = [...new Set(stringSteps.filter((s) => !knownSet.has(s)))];
  if (unknown.length > 0) {
    addReason(
      'UNKNOWN_STEP',
      `규칙에 정의되지 않은 단계가 있습니다: ${unknown.join(', ')}`,
      { unknown },
    );
  }

  for (const required of rules.requiredSteps) {
    if (!stringSteps.includes(required)) {
      if (required === 'colorSpaceConvert') {
        addReason(
          'COLORSPACE_CONVERT_MISSING',
          '색공간 변환(colorSpaceConvert) 단계가 적용 순서에 없습니다.',
          { step: required },
        );
      } else if (required === 'lut') {
        addReason(
          'LUT_STEP_MISSING',
          'LUT 적용(lut) 단계가 적용 순서에 없습니다.',
          { step: required },
        );
      } else {
        addReason(
          'MISSING_REQUIRED_STEP',
          `필수 단계 ${formatStep(required)}가 적용 순서에 없습니다.`,
          { step: required },
        );
      }
    }
  }

  // 알려진 단계들의 상대 순서만 검사한다.
  const present = stringSteps.filter((s) => knownSet.has(s));
  const pairs = [];
  let maxIndex = -1;
  let maxStep = null;
  for (const step of present) {
    const index = knownOrder.indexOf(step);
    if (index < maxIndex) {
      pairs.push([maxStep, step]);
    } else {
      maxIndex = index;
      maxStep = step;
    }
  }
  if (pairs.length > 0) {
    const description = pairs
      .map(([later, earlier]) => `${formatStep(later)}가 ${formatStep(earlier)}보다 먼저 배치되었습니다`)
      .join(', ');
    const severity = rules.orderViolationSeverity;
    addReason(
      'STEP_ORDER_INVERTED',
      `필수 단계 순서(${knownOrder.map(formatStep).join(' → ')})와 다릅니다: ${description}.`,
      { pairs, expectedOrder: [...knownOrder], actualSteps: [...stringSteps] },
      severity,
    );
  }
}

function inspectIntensity(clip, rules, addReason) {
  const intensity = clip.lutIntensity;
  if (!isFiniteNumber(intensity)) {
    addReason(
      'LUT_INTENSITY_INVALID',
      'LUT 강도(lutIntensity)가 유한한 숫자가 아닙니다.',
      { received: intensity },
    );
    return null;
  }

  const { min, max } = rules.lutIntensityRange;
  if (intensity < min || intensity > max) {
    addReason(
      'LUT_INTENSITY_OUT_OF_RANGE',
      `LUT 강도 ${intensity}가 허용 범위 ${min}~${max}를 벗어났습니다.`,
      { intensity, min, max },
    );
    return intensity;
  }

  if (intensity > rules.maxLutIntensity) {
    addReason(
      'LUT_INTENSITY_EXCEEDS_MAX',
      `LUT 강도 ${intensity}가 규칙 상한 ${rules.maxLutIntensity}를 초과했습니다.`,
      { intensity, maxLutIntensity: rules.maxLutIntensity },
    );
  }
  return intensity;
}

/**
 * 단일 클립을 검사한다. 중복 클립 식별자 검사는 호출자가 duplicateIds로 전달한다.
 */
export function inspectClip(clip, rules = DEFAULT_RULES, duplicateIds = new Set()) {
  const normalizedRules = rules === DEFAULT_RULES ? DEFAULT_RULES : mergeRules(rules);
  const reasons = [];
  const addReason = (code, message, meta, severityOverride) => {
    reasons.push(makeReason(code, message, meta, severityOverride));
  };

  const isObject = clip !== null && typeof clip === 'object' && !Array.isArray(clip);
  if (!isObject) {
    addReason('INVALID_CLIP_DATA', '클립 메타데이터가 객체가 아닙니다.');
  }
  const c = isObject ? clip : {};

  const validId = isNonEmptyString(c.id);
  if (!validId) {
    addReason('INVALID_CLIP_ID', '클립 식별자(id)가 비어 있거나 문자열이 아닙니다.');
  } else if (duplicateIds.has(c.id)) {
    addReason(
      'DUPLICATE_CLIP_ID',
      `클립 식별자 "${c.id}"가 여러 클립에서 중복되었습니다.`,
      { clipId: c.id },
    );
  }

  // 입력 색공간
  if (!isNonEmptyString(c.inputColorSpace)) {
    addReason(
      'INVALID_COLORSPACE',
      '입력 색공간(inputColorSpace)이 비어 있거나 문자열이 아닙니다.',
    );
  } else if (!normalizedRules.supportedColorSpaces.includes(c.inputColorSpace)) {
    addReason(
      'UNSUPPORTED_COLORSPACE',
      `입력 색공간 "${c.inputColorSpace}"은(는) 지원 목록에 없습니다.`,
      { inputColorSpace: c.inputColorSpace, supported: [...normalizedRules.supportedColorSpaces] },
    );
  }

  // 적용 순서 단계
  inspectSteps(c.steps, normalizedRules, addReason);

  // LUT 식별자·강도
  if (!isNonEmptyString(c.lutId)) {
    addReason('LUT_ID_MISSING', 'LUT 식별자(lutId)가 비어 있거나 문자열이 아닙니다.');
  }

  const intensity = inspectIntensity(c, normalizedRules, addReason);

  if (
    intensity !== null &&
    intensity >= normalizedRules.highIntensityThreshold &&
    c.skinToneProtect !== true
  ) {
    addReason(
      'SKIN_PROTECT_MISSING',
      `LUT 강도 ${intensity}가 고강도 기준 ${normalizedRules.highIntensityThreshold} 이상인데 피부톤 보호가 꺼져 있습니다.`,
      {
        intensity,
        highIntensityThreshold: normalizedRules.highIntensityThreshold,
        skinToneProtect: c.skinToneProtect === true,
      },
    );
  }

  // 색온도
  if (!isFiniteNumber(c.colorTempK) || c.colorTempK <= 0) {
    addReason(
      'INVALID_COLOR_TEMP',
      '색온도(colorTempK)가 양의 유한한 숫자가 아닙니다.',
      { received: c.colorTempK },
    );
  } else {
    const { min, max } = normalizedRules.colorTempRangeK;
    if (c.colorTempK < min || c.colorTempK > max) {
      addReason(
        'COLOR_TEMP_EXTREME',
        `색온도 ${c.colorTempK}K가 권장 범위 ${min}~${max}K를 벗어났습니다.`,
        { colorTempK: c.colorTempK, min, max },
      );
    }
  }

  // 노출 EV
  if (!isFiniteNumber(c.exposureEv)) {
    addReason(
      'INVALID_EXPOSURE',
      '노출 EV(exposureEv)가 유한한 숫자가 아닙니다.',
      { received: c.exposureEv },
    );
  } else {
    const { min, max } = normalizedRules.exposureRangeEv;
    if (c.exposureEv < min || c.exposureEv > max) {
      addReason(
        'EXPOSURE_EXTREME',
        `노출 EV ${c.exposureEv}가 권장 범위 ${min}~${max}를 벗어났습니다.`,
        { exposureEv: c.exposureEv, min, max },
      );
    }
  }

  reasons.sort((a, b) => a.priority - b.priority);

  const status = reasons.some((r) => r.severity === 'block')
    ? 'block'
    : reasons.some((r) => r.severity === 'warning')
      ? 'warning'
      : 'pass';
  const fixPriority = status === 'block' ? 1 : status === 'warning' ? 2 : 3;

  return {
    clipId: validId ? c.id : null,
    displayId: validId ? c.id : '(식별자 없음)',
    status,
    statusLabel: STATUS_LABELS[status],
    fixPriority,
    fixPriorityLabel: PRIORITY_LABELS[fixPriority],
    reasons,
  };
}

function collectDuplicateIds(clips) {
  const counts = new Map();
  for (const clip of clips) {
    if (clip !== null && typeof clip === 'object' && isNonEmptyString(clip.id)) {
      counts.set(clip.id, (counts.get(clip.id) ?? 0) + 1);
    }
  }
  const duplicates = new Set();
  for (const [id, count] of counts) {
    if (count > 1) duplicates.add(id);
  }
  return duplicates;
}

function escapeCell(value) {
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/**
 * 클립 목록 전체를 검사해 클립별 판정, 요약, 마크다운을 반환한다.
 * @param {Array<object>} clips
 * @param {object} [ruleOverrides]
 */
export function inspectClips(clips, ruleOverrides = {}) {
  if (!Array.isArray(clips)) {
    throw new TypeError('clips는 배열이어야 합니다.');
  }
  const rules = mergeRules(ruleOverrides);
  const duplicateIds = collectDuplicateIds(clips);

  // 희소 배열의 빈 슬롯도 클립으로 검사해 summary.total 과 판정 수가 어긋나지 않게 한다.
  const results = Array.from(clips, (clip, index) => {
    const result = inspectClip(clip, rules, duplicateIds);
    return { index, ...result };
  });

  const summary = {
    total: results.length,
    passed: results.filter((r) => r.status === 'pass').length,
    warnings: results.filter((r) => r.status === 'warning').length,
    blocked: results.filter((r) => r.status === 'block').length,
  };

  const report = {
    summary,
    clips: results,
    rules: {
      supportedColorSpaces: [...rules.supportedColorSpaces],
      lutIntensityRange: { ...rules.lutIntensityRange },
      maxLutIntensity: rules.maxLutIntensity,
      highIntensityThreshold: rules.highIntensityThreshold,
      requiredStepOrder: [...rules.requiredStepOrder],
      requiredSteps: [...rules.requiredSteps],
      colorTempRangeK: { ...rules.colorTempRangeK },
      exposureRangeEv: { ...rules.exposureRangeEv },
      orderViolationSeverity: rules.orderViolationSeverity,
    },
  };

  report.markdown = renderMarkdown(report);
  return report;
}

/**
 * 검사 보고서를 마크다운 요약으로 렌더링한다.
 * @param {{summary: object, clips: Array<object>}} report
 * @returns {string}
 */
export function renderMarkdown(report) {
  if (!report || typeof report !== 'object' || !report.summary || !Array.isArray(report.clips)) {
    throw new TypeError('renderMarkdown에는 inspectClips 결과 보고서가 필요합니다.');
  }
  const { summary, clips } = report;
  const lines = [];

  lines.push('# 몬타컷 컬러 보정·LUT 적용 계획 검사 요약');
  lines.push('');
  lines.push(`- 전체 클립: ${summary.total}`);
  lines.push(`- 통과: ${summary.passed}`);
  lines.push(`- 경고: ${summary.warnings}`);
  lines.push(`- 차단: ${summary.blocked}`);
  lines.push('');
  lines.push('## 클립별 판정');
  lines.push('');
  lines.push('| 우선순위 | 클립 | 판정 | 사유 코드 | 사유 |');
  lines.push('| --- | --- | --- | --- | --- |');

  for (const clip of clips) {
    const id = clip.displayId ?? clip.clipId ?? '(식별자 없음)';
    const statusLabel = clip.statusLabel ?? STATUS_LABELS[clip.status] ?? clip.status;
    const priority = clip.fixPriorityLabel ?? PRIORITY_LABELS[clip.fixPriority] ?? '-';
    if (clip.reasons.length === 0) {
      lines.push(
        `| ${priority} | \`${escapeCell(id)}\` | ${escapeCell(statusLabel)} | - | 이상 없음 |`,
      );
    } else {
      const codes = clip.reasons.map((r) => `\`${r.code}\``).join(', ');
      const messages = clip.reasons.map((r) => r.message).join(' / ');
      lines.push(
        `| ${priority} | \`${escapeCell(id)}\` | ${escapeCell(statusLabel)} | ${escapeCell(codes)} | ${escapeCell(messages)} |`,
      );
    }
  }

  lines.push('');
  lines.push('## 수정 우선순위');
  lines.push('');
  const blockedIds = clips.filter((c) => c.fixPriority === 1).map((c) => c.displayId ?? c.clipId);
  const warningIds = clips.filter((c) => c.fixPriority === 2).map((c) => c.displayId ?? c.clipId);
  lines.push(
    `- P1 차단(${blockedIds.length}): ${blockedIds.length ? blockedIds.map((id) => `\`${id}\``).join(', ') : '없음'}`,
  );
  lines.push(
    `- P2 경고(${warningIds.length}): ${warningIds.length ? warningIds.map((id) => `\`${id}\``).join(', ') : '없음'}`,
  );
  lines.push('');
  lines.push('> 이 결과는 제안이며 검수 후 반영됩니다.');
  lines.push('');

  return lines.join('\n');
}

export { DEFAULT_RULES, STEP_NAMES };
