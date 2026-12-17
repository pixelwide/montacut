/**
 * 판정 결과를 한국어 마크다운 요약으로 렌더링한다.
 */

import { formatRateLabel } from './analyze.mjs';
import { GRADE_LABELS } from './rules.mjs';

function escapeCell(value) {
  return String(value ?? '')
    .replaceAll('\\', '\\\\')
    .replaceAll('|', '\\|')
    .replaceAll('\n', ' ');
}

function formatNumber(value, digits = 0) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '-';
  }
  return value.toFixed(digits);
}

function formatRatio(result) {
  if (!result.ratioFraction) return '-';
  return `${result.ratioFraction.label} (${formatNumber(result.ratio, 6)})`;
}

function formatSource(result) {
  const source = result.source;
  if (!source || source.sampleRate === null) return '-';
  const rate = formatRateLabel(source.sampleRate);
  return `${rate}/${source.bitDepth}bit/${source.channels}ch`;
}

function formatTimeline(result) {
  const timeline = result.timeline;
  if (!timeline || timeline.sampleRate === null) return '-';
  return `${formatRateLabel(timeline.sampleRate)}/${timeline.bitDepth}bit`;
}

function renderReasonSummary(result) {
  if (result.reasons.length === 0) return '-';
  return result.reasons
    .map((reason) => `[${reason.code}] ${reason.message}`)
    .join('<br>');
}

function renderActions(result) {
  if (result.actions.length === 0) return '-';
  return result.actions.join(', ');
}

function renderReasonCounts(reasonCounts) {
  const entries = Object.entries(reasonCounts);
  if (entries.length === 0) {
    return '_집계할 사유 코드가 없습니다._';
  }
  const lines = [
    '| 사유 코드 | 건수 |',
    '| --- | ---: |',
    ...entries.map(([code, count]) => `| ${escapeCell(code)} | ${count} |`),
  ];
  return lines.join('\n');
}

/**
 * evaluatePlan 결과를 마크다운 문자열로 변환한다.
 * @param {object} planResult
 * @param {{ title?: string }} [options]
 */
export function formatMarkdown(planResult, options = {}) {
  if (!planResult || !Array.isArray(planResult.clips) || !planResult.summary) {
    throw new TypeError('evaluatePlan 결과 객체가 필요합니다.');
  }
  const title = options.title ?? '몬타컷 오디오 리샘플 품질 검사 요약';
  const { summary, clips } = planResult;
  const { counts } = summary;

  const lines = [];
  lines.push(`# ${title}`);
  lines.push('');
  lines.push('## 전체 요약');
  lines.push('');
  lines.push(`- 전체 클립: **${summary.total}건**`);
  lines.push(
    `- ${GRADE_LABELS.normal}: **${counts.normal}건** / ${GRADE_LABELS.warning}: **${counts.warning}건** / ${GRADE_LABELS.blocked}: **${counts.blocked}건**`,
  );
  lines.push(
    `- 허용 비율: ${planResult.rules.allowedRatio.min} ~ ${planResult.rules.allowedRatio.max}`,
  );
  lines.push(`- 최대 길이 오차: ${planResult.rules.maxLengthErrorMs}ms`);
  lines.push(
    `- 고품질 리샘플 필수 카테고리: ${
      planResult.rules.highQuality.categories.length > 0
        ? planResult.rules.highQuality.categories.join(', ')
        : '없음'
    }`,
  );
  lines.push(`- 디더 규칙: ${planResult.rules.dither.enabled ? '사용' : '사용 안 함'}`);
  lines.push('');

  if (summary.blockedIds.length > 0) {
    lines.push('## 차단 클립');
    lines.push('');
    lines.push(summary.blockedIds.map((id) => `- ${escapeCell(id)}`).join('\n'));
    lines.push('');
  }

  lines.push('## 클립별 판정');
  lines.push('');
  if (clips.length === 0) {
    lines.push('_검사할 클립이 없습니다._');
  } else {
    lines.push(
      '| ID | 구분 | 원본 | 타임라인 | 변환 비율 | 예상 출력 샘플 | 길이 오차(ms) | 등급 | 사유 | 권장 조치 |',
    );
    lines.push(
      '| --- | --- | --- | --- | --- | ---: | ---: | --- | --- | --- |',
    );
    for (const result of clips) {
      lines.push(
        `| ${escapeCell(result.id)} | ${escapeCell(result.categoryLabel)} | ${escapeCell(formatSource(result))} | ${escapeCell(formatTimeline(result))} | ${escapeCell(formatRatio(result))} | ${
          result.expectedOutputSamples === null
            ? '-'
            : result.expectedOutputSamples
        } | ${formatNumber(result.lengthErrorMs, 6)} | ${escapeCell(result.gradeLabel)} | ${escapeCell(renderReasonSummary(result))} | ${escapeCell(renderActions(result))} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 사유 코드 집계');
  lines.push('');
  lines.push(renderReasonCounts(summary.reasonCounts));
  lines.push('');

  lines.push('## 권장 조치 집계');
  lines.push('');
  const actionEntries = Object.entries(summary.actionCounts);
  if (actionEntries.length === 0) {
    lines.push('_집계할 권장 조치가 없습니다._');
  } else {
    lines.push('| 권장 조치 | 건수 |');
    lines.push('| --- | ---: |');
    for (const [action, count] of actionEntries) {
      lines.push(`| ${escapeCell(action)} | ${count} |`);
    }
  }
  lines.push('');

  return lines.join('\n');
}
