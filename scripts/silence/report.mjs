import { formatRatio, formatSeconds } from './format.mjs';

function cell(value) {
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function timeRange(start, end) {
  return `${formatSeconds(start)}~${formatSeconds(end)}초`;
}

const SKIP_REASON_LABELS = {
  too_short: '너무 짧은 무음',
  vanished_after_padding: '여백으로 사라짐',
  residual_too_short: '잔여 구간 과소',
  max_cut_ratio_exceeded: '최대 컷 비율 초과',
};

const POINT_KIND_LABELS = {
  'cut-out': '컷 아웃',
  'cut-in': '컷 인',
};

export function renderMarkdown(plan, options = {}) {
  if (plan === null || typeof plan !== 'object' || !plan.totals || !plan.validation) {
    throw new TypeError('plan must be a cut plan object');
  }
  const { title = '컷 계획 검사 요약' } = options;
  const { totals, policy, validation } = plan;
  const lines = [];

  lines.push(`# ${title}`, '');
  if (plan.name) lines.push(`- 이름: ${cell(plan.name)}`);
  lines.push(`- 계획 버전: ${plan.version}`);
  lines.push('');

  lines.push('## 요약', '');
  lines.push('| 항목 | 값 |', '| --- | --- |');
  lines.push(`| 원본 길이 | ${formatSeconds(totals.sourceDuration)}초 |`);
  lines.push(`| 제거 길이 | ${formatSeconds(totals.removedDuration)}초 |`);
  lines.push(`| 유지 길이 | ${formatSeconds(totals.keptDuration)}초 |`);
  lines.push(`| 절약 비율 | ${formatRatio(totals.savedRatio)} |`);
  lines.push(`| 컷 수 | ${totals.cutCount} |`);
  lines.push(`| 유지 구간 수 | ${totals.keepCount} |`);
  lines.push(`| 건너뜀 수 | ${totals.skippedCount} |`);
  lines.push(`| 오류 수 | ${totals.errorCount} |`);
  lines.push(`| 경고 수 | ${totals.warningCount} |`);
  lines.push('');

  lines.push('## 정책', '');
  lines.push('| 항목 | 값 |', '| --- | --- |');
  lines.push(`| 최소 무음 길이 | ${formatSeconds(policy.minSilence)}초 |`);
  lines.push(`| 무음 시작쪽 여백 | ${formatSeconds(policy.paddingBefore)}초 |`);
  lines.push(`| 무음 끝쪽 여백 | ${formatSeconds(policy.paddingAfter)}초 |`);
  lines.push(`| 컷 후 최소 잔여 구간 | ${formatSeconds(policy.minRemaining)}초 |`);
  lines.push(`| 최대 컷 비율 | ${formatRatio(policy.maxCutRatio)} |`);
  lines.push('');

  lines.push('## 컷 목록', '');
  if (plan.cuts.length === 0) {
    lines.push('컷이 없습니다.', '');
  } else {
    lines.push(
      '| # | 원본 제거 구간 | 제거 길이 | 편집 후 위치 | dB | 원본 인덱스 |',
      '| --- | --- | --- | --- | --- | --- |',
    );
    for (const cut of plan.cuts) {
      lines.push(
        `| ${cut.id} | ${timeRange(cut.removedStart, cut.removedEnd)} | ${formatSeconds(cut.removedDuration)}초 | ${formatSeconds(cut.editedStart)}초 | ${cut.db === null ? '-' : formatSeconds(cut.db, 1)} | ${cut.sourceIndices.join(', ')} |`,
      );
    }
    lines.push('');
  }

  lines.push('## 유지 구간', '');
  if (plan.keepSegments.length === 0) {
    lines.push('유지 구간이 없습니다.', '');
  } else {
    lines.push(
      '| # | 원본 구간 | 길이 | 편집 구간 |',
      '| --- | --- | --- | --- |',
    );
    for (const segment of plan.keepSegments) {
      lines.push(
        `| ${segment.index} | ${timeRange(segment.start, segment.end)} | ${formatSeconds(segment.duration)}초 | ${timeRange(segment.editedStart, segment.editedEnd)} |`,
      );
    }
    lines.push('');
  }

  lines.push('## 컷 지점 매핑', '');
  if (plan.cutPoints.length === 0) {
    lines.push('컷 지점이 없습니다.', '');
  } else {
    lines.push(
      '| 종류 | 컷 | 원본 시각 | 편집 후 시각 |',
      '| --- | --- | --- | --- |',
    );
    for (const point of plan.cutPoints) {
      lines.push(
        `| ${POINT_KIND_LABELS[point.kind] ?? point.kind} | ${point.cutId} | ${formatSeconds(point.sourceTime)}초 | ${formatSeconds(point.editedTime)}초 |`,
      );
    }
    lines.push('');
  }

  lines.push('## 건너뜀', '');
  if (plan.skipped.length === 0) {
    lines.push('건너뜀 없음.', '');
  } else {
    lines.push(
      '| 사유 | 원본 구간 | 길이 | 메시지 |',
      '| --- | --- | --- | --- |',
    );
    for (const item of plan.skipped) {
      const label = SKIP_REASON_LABELS[item.reason] ?? item.reason;
      lines.push(
        `| ${cell(label)} (${cell(item.reason)}) | ${timeRange(item.start, item.end)} | ${formatSeconds(item.end - item.start)}초 | ${cell(item.message)} |`,
      );
    }
    lines.push('');
  }

  lines.push('## 검증 오류', '');
  if (validation.errors.length === 0) {
    lines.push('없음.', '');
  } else {
    for (const error of validation.errors) {
      lines.push(`- [${error.code}] ${cell(error.message)}`);
    }
    lines.push('');
  }

  lines.push('## 경고', '');
  if (validation.warnings.length === 0) {
    lines.push('없음.', '');
  } else {
    for (const warning of validation.warnings) {
      lines.push(`- [${warning.code}] ${cell(warning.message)}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
