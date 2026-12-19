/**
 * 타임리맵 계획을 사람이 읽는 마크다운 검사 요약으로 렌더링한다.
 */

function formatNumber(value, digits = 3) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(digits).replace(/\.?0+$/, '');
}

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

/**
 * @param {ReturnType<import('./timemap.mjs').buildTimemapPlan>} plan
 * @returns {string}
 */
export function renderMarkdown(plan) {
  const summary = plan.summary ?? {};
  const input = plan.input ?? {};
  const policy = input.policy;
  const lines = [];

  lines.push('# 몬타컷 타임리맵 검사 요약');
  lines.push('');
  lines.push(`- 판정: **${plan.valid ? '통과' : '오류 있음'}**`);
  lines.push(
    `- 오류 ${summary.errorCount ?? 0}건 · 경고 ${summary.warningCount ?? 0}건`,
  );
  lines.push(
    `- 원본 길이: ${formatNumber(input.sourceDuration, 3)}s · fps: ${formatNumber(input.fps, 3)}`,
  );
  lines.push(`- 총 편집 길이: ${formatNumber(plan.totalEditedDuration, 3)}s`);
  lines.push(
    `- 프레임 경계 최대 정렬 오차: ${formatNumber(plan.frameAlignment?.maxErrorFrames, 6)}프레임 (${formatNumber(plan.frameAlignment?.maxErrorSeconds, 6)}s)`,
  );
  if (policy) {
    lines.push(
      `- 정책: 배속 ${formatNumber(policy.minSpeed, 3)}~${formatNumber(policy.maxSpeed, 3)} · 프레임 정렬 ${policy.frameAlign ? '필수' : '미적용'} · 최대 램프 기울기 ${formatNumber(policy.maxRampSlope, 3)}/s`,
    );
  }
  lines.push('');

  lines.push('## 구간');
  lines.push('');
  lines.push('| # | ID | 원본 구간(s) | 배속 | 보간 | 편집 구간(s) | 편집 길이(s) | 프레임 오차 |');
  lines.push('|---:|---|---|---|---|---|---:|---:|');

  for (const segment of plan.segments ?? []) {
    const range =
      segment.sourceStart !== null &&
      segment.sourceStart !== undefined &&
      segment.sourceEnd !== null &&
      segment.sourceEnd !== undefined
        ? `${formatNumber(segment.sourceStart, 3)}–${formatNumber(segment.sourceEnd, 3)}`
        : '—';
    let speed = '—';
    if (segment.speed !== null && segment.speed !== undefined) {
      if (
        segment.interpolation === 'linear' &&
        segment.endSpeed !== null &&
        segment.endSpeed !== undefined
      ) {
        speed = `${formatNumber(segment.speed, 3)}→${formatNumber(segment.endSpeed, 3)}`;
      } else {
        speed = formatNumber(segment.speed, 3);
      }
    }
    const edited =
      segment.editedStart !== null &&
      segment.editedStart !== undefined &&
      segment.editedEnd !== null &&
      segment.editedEnd !== undefined
        ? `${formatNumber(segment.editedStart, 3)}–${formatNumber(segment.editedEnd, 3)}`
        : '—';
    const duration = formatNumber(segment.editedDuration, 3);
    const alignment = formatNumber(segment.alignmentErrorFrames, 6);
    lines.push(
      `| ${segment.index} | ${escapeCell(segment.id)} | ${range} | ${speed} | ${escapeCell(segment.interpolation)} | ${edited} | ${duration} | ${alignment} |`,
    );
  }
  lines.push('');

  const sections = [
    ['오류', 'error', '오류가 없습니다.'],
    ['경고', 'warning', '경고가 없습니다.'],
  ];
  for (const [title, severity, emptyMessage] of sections) {
    lines.push(`## ${title}`);
    lines.push('');
    const items = (plan.diagnostics ?? []).filter((item) => item.severity === severity);
    if (items.length === 0) {
      lines.push(emptyMessage);
    } else {
      for (const item of items) {
        const location =
          item.segmentIndex !== undefined
            ? `구간 #${item.segmentIndex}${item.segmentId ? ` (${item.segmentId})` : ''}`
            : '전체';
        lines.push(`- \`${item.code}\` [${location}] ${item.message}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}
