/**
 * 검사 결과와 마커를 유튜브 챕터 텍스트, CSV, 마크다운 요약으로 내보낸다.
 */

import {
  collapseWhitespace,
  formatTimestamp,
  trimTitle,
} from './format.mjs';

function prepareMarkers(markers) {
  if (!Array.isArray(markers)) {
    throw new TypeError('markers must be an array');
  }
  return markers
    .map((marker, index) => {
      if (marker === null || typeof marker !== 'object' || Array.isArray(marker)) {
        throw new TypeError(`marker at index ${index} must be an object`);
      }
      if (typeof marker.startSec !== 'number' || !Number.isFinite(marker.startSec)) {
        throw new RangeError(
          `marker at index ${index} has invalid startSec: ${String(marker.startSec)}`,
        );
      }
      if (marker.startSec < 0) {
        throw new RangeError(
          `marker at index ${index} has negative startSec: ${marker.startSec}`,
        );
      }
      return { marker, index };
    })
    .sort(
      (a, b) =>
        a.marker.startSec - b.marker.startSec || a.index - b.index,
    )
    .map((entry) => entry.marker);
}

/**
 * 유튜브 챕터 텍스트를 만든다.
 * 시작 시각 오름차순으로 안정 정렬하며, 빈 제목은 "챕터 N"으로 대체한다.
 */
export function toYouTubeChapters(markers, { forceHours = false } = {}) {
  const prepared = prepareMarkers(markers);
  return prepared
    .map((marker, index) => {
      const timestamp = formatTimestamp(marker.startSec, { forceHours });
      const title = collapseWhitespace(marker.title) || `챕터 ${index + 1}`;
      return `${timestamp} ${title}`;
    })
    .join('\n');
}

function escapeCsvField(value) {
  const text = value === undefined || value === null ? '' : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * 마커를 CSV로 내보낸다. RFC 4180 스타일로 쉼표·따옴표·줄바꿈을 이스케이프한다.
 */
export function toCsv(markers) {
  const prepared = prepareMarkers(markers);
  const header = ['id', 'startSec', 'timestamp', 'title', 'color', 'kind'];
  const rows = prepared.map((marker) => [
    marker.id ?? '',
    marker.startSec,
    formatTimestamp(marker.startSec),
    trimTitle(marker.title),
    marker.color ?? '',
    marker.kind ?? '',
  ]);
  return [header, ...rows]
    .map((fields) => fields.map(escapeCsvField).join(','))
    .join('\n') + '\n';
}

function escapeMarkdownCell(value) {
  const text = value === undefined || value === null ? '' : String(value);
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function formatIssuePosition(issue) {
  if (typeof issue.index === 'number') return `#${issue.index + 1}`;
  if (Array.isArray(issue.markerIds) && issue.markerIds.length > 0) {
    return issue.markerIds.map(String).join(', ');
  }
  return '-';
}

function formatIssueMarker(issue) {
  if (issue.markerId !== undefined && issue.markerId !== null) {
    return String(issue.markerId);
  }
  if (Array.isArray(issue.markerIds) && issue.markerIds.length > 0) {
    return issue.markerIds.map(String).join(', ');
  }
  return '-';
}

function renderIssueTable(issues) {
  if (issues.length === 0) return '없음';
  const lines = [
    '| 코드 | 위치 | 마커 | 설명 |',
    '| --- | --- | --- | --- |',
  ];
  for (const issue of issues) {
    lines.push(
      `| ${escapeMarkdownCell(issue.code)} | ${escapeMarkdownCell(formatIssuePosition(issue))} | ${escapeMarkdownCell(formatIssueMarker(issue))} | ${escapeMarkdownCell(issue.message)} |`,
    );
  }
  return lines.join('\n');
}

function renderAction(action) {
  switch (action.type) {
    case 'sort':
      return `- **정렬**: ${action.message}`;
    case 'insertZero':
      return `- **00:00 삽입**: ${action.message} → \`${formatTimestamp(action.marker.startSec)} ${escapeMarkdownCell(action.marker.title)}\``;
    case 'normalizeTitle':
      return `- **제목 정규화**: 마커 ${String(action.markerId)} — \`${escapeMarkdownCell(action.from)}\` → \`${escapeMarkdownCell(action.to)}\` (${action.reason})`;
    case 'merge': {
      const reasonLabel =
        action.reason === 'duplicate' ? '중복 시각' : '최소 간격 미달';
      return `- **병합 제안**: ${String(action.keepId)} ← ${String(action.mergeId)} (${formatTimestamp(action.atSec)}, 간격 ${action.gapSec}초, ${reasonLabel}) → 제안 제목 \`${escapeMarkdownCell(action.suggestedTitle)}\``;
    }
    default:
      return `- **${String(action.type)}**: ${action.message ?? ''}`;
  }
}

/**
 * validateTimeline() 결과를 마크다운 검사 요약으로 바꾼다.
 */
export function toMarkdownReport(
  report,
  { title = '몬타컷 타임라인 검사 요약', includeProposed = true } = {},
) {
  if (
    report === null ||
    typeof report !== 'object' ||
    report.summary === undefined ||
    !Array.isArray(report.issues) ||
    report.plan === undefined ||
    !Array.isArray(report.plan.actions) ||
    !Array.isArray(report.plan.proposedMarkers) ||
    report.input === undefined
  ) {
    throw new TypeError('report must be a validateTimeline() result');
  }

  const { summary, input, issues, plan } = report;
  const statusLabel =
    summary.status === 'error'
      ? '오류'
      : summary.status === 'warning'
        ? '경고'
        : '정상';
  const policy = input.policy;
  const errors = issues.filter((issue) => issue.severity === 'error');
  const warnings = issues.filter((issue) => issue.severity === 'warning');

  const lines = [
    `# ${title}`,
    '',
    `- 상태: **${statusLabel}** (오류 ${summary.errorCount}, 경고 ${summary.warningCount})`,
    `- 타임라인 길이: ${input.durationSec}초 (${formatTimestamp(input.durationSec)})`,
    `- 마커 수: ${summary.markerCount}`,
    `- 유효 마커 수: ${summary.validMarkerCount}`,
    `- 고유 챕터 수: ${summary.chapterCount}`,
    `- 정책: 최소 간격 ${policy.minChapterGapSec}초, 최소 챕터 ${policy.minChapterCount}개, 제목 최대 ${policy.titleMaxLength}자`,
    '',
    '## 오류',
    '',
    renderIssueTable(errors),
    '',
    '## 경고',
    '',
    renderIssueTable(warnings),
    '',
    '## 교정안',
    '',
  ];

  if (plan.actions.length === 0) {
    lines.push('- 교정안 없음 (이미 정책을 충족합니다.)');
  } else {
    for (const action of plan.actions) {
      lines.push(renderAction(action));
    }
  }

  if (includeProposed && plan.proposedMarkers.length > 0) {
    lines.push('', '## 교정 후 제안 챕터', '');
    for (let i = 0; i < plan.proposedMarkers.length; i += 1) {
      const marker = plan.proposedMarkers[i];
      const timestamp =
        typeof marker.startSec === 'number' &&
        Number.isFinite(marker.startSec) &&
        marker.startSec >= 0
          ? formatTimestamp(marker.startSec)
          : `${String(marker.startSec)}s`;
      const markerTitle =
        collapseWhitespace(marker.title) || `챕터 ${i + 1}`;
      lines.push(`- ${timestamp} ${markerTitle}`);
    }
  }

  return lines.join('\n');
}
