/**
 * 평가 결과를 한국어 마크다운 요약으로 렌더링한다.
 */

function formatNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return String(value);
  }
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function escapeCell(value) {
  return String(value)
    .replaceAll('\\', '\\\\')
    .replaceAll('|', '\\|')
    .replaceAll('\r', ' ')
    .replaceAll('\n', ' ');
}

function formatEasing(easing) {
  if (!easing || typeof easing !== 'object') return String(easing ?? '-');
  if (easing.type === 'cubic-bezier') {
    const points = Array.isArray(easing.points)
      ? easing.points
      : [easing.x1, easing.y1, easing.x2, easing.y2];
    return `cubic-bezier(${points.map(formatNumber).join(', ')})`;
  }
  if (easing.fallback) {
    return `${easing.type} (요청: ${easing.requestedType}, 대체)`;
  }
  return String(easing.type ?? '-');
}

function formatSegment(segment) {
  if (!segment) return '-';
  if (segment.kind === 'before') return `첫 키 이전 (${formatNumber(segment.fromTime)}초 고정)`;
  if (segment.kind === 'after') return `마지막 키 이후 (${formatNumber(segment.fromTime)}초 고정)`;
  if (segment.kind === 'key') return `키 지점 (${formatNumber(segment.fromTime)}초)`;
  return `${formatNumber(segment.fromTime)}~${formatNumber(segment.toTime)}초 (보간)`;
}

/**
 * @param {Record<string, unknown>} result sampleKeyframes 반환값
 * @param {{ title?: string }} [options]
 * @returns {string}
 */
export function renderMarkdown(result, options = {}) {
  if (!result || typeof result !== 'object' || !Array.isArray(result.samples)) {
    throw new TypeError('renderMarkdown에는 sampleKeyframes 결과 객체가 필요합니다.');
  }

  const title = options.title ?? '키프레임 보간 검사 결과';
  const lines = [];

  lines.push(`# ${escapeCell(title)}`, '');
  if (result.property !== null && result.property !== undefined) {
    lines.push(`- 속성: \`${escapeCell(result.property)}\``);
  }
  lines.push(`- 키프레임 수: ${result.keys?.length ?? 0}`);
  lines.push(`- 샘플 수: ${result.samples.length}`);
  lines.push(`- 경고 수: ${result.warnings?.length ?? 0}`);
  if (result.range) {
    lines.push(`- 허용 범위: ${formatNumber(result.range.min)} ~ ${formatNumber(result.range.max)}`);
  }
  if (result.summary) {
    lines.push(`- 클램프된 샘플: ${result.summary.clampedCount}건`);
    lines.push(`- 외삽된 샘플: ${result.summary.extrapolatedCount}건`);
  }
  lines.push('');

  lines.push('## 키프레임', '');
  if (!result.keys || result.keys.length === 0) {
    lines.push('- 키프레임 없음', '');
  } else {
    lines.push('| # | 시각(초) | 값 | 이징 | 원본 인덱스 |');
    lines.push('| ---: | ---: | ---: | --- | ---: |');
    result.keys.forEach((key, index) => {
      lines.push(`| ${index} | ${formatNumber(key.time)} | ${formatNumber(key.value)} | ${escapeCell(formatEasing(key.easing))} | ${key.sourceIndex} |`);
    });
    lines.push('');
  }

  lines.push('## 샘플별 계산값', '');
  lines.push('| # | 시각(초) | 계산값 | 원시값 | 클램프 | 외삽 | 적용 구간 | 적용 이징 | 경고 코드 |');
  lines.push('| ---: | ---: | ---: | ---: | --- | --- | --- | --- | --- |');
  for (const sample of result.samples) {
    const warningCodes = sample.warnings.length > 0
      ? sample.warnings.map((warning) => warning.code).join(', ')
      : '-';
    lines.push(`| ${sample.index} | ${formatNumber(sample.time)} | ${formatNumber(sample.value)} | ${formatNumber(sample.rawValue)} | ${sample.clamped ? '예' : '아니오'} | ${sample.extrapolated ? '예' : '아니오'} | ${escapeCell(formatSegment(sample.segment))} | ${escapeCell(formatEasing(sample.segment?.easing))} | ${escapeCell(warningCodes)} |`);
  }
  lines.push('');

  lines.push('## 경고 목록', '');
  if (!result.warnings || result.warnings.length === 0) {
    lines.push('- 경고 없음', '');
  } else {
    lines.push('| # | 코드 | 사유 | 샘플 | 시각(초) |');
    lines.push('| ---: | --- | --- | ---: | ---: |');
    result.warnings.forEach((warning, index) => {
      const sampleLabel = warning.sampleIndex === undefined ? '-' : warning.sampleIndex;
      const timeLabel = warning.time === undefined ? (warning.keyTime ?? '-') : formatNumber(warning.time);
      lines.push(`| ${index} | ${escapeCell(warning.code)} | ${escapeCell(warning.message)} | ${sampleLabel} | ${escapeCell(formatNumber(timeLabel))} |`);
    });
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}
