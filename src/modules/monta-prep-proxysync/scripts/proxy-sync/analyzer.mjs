import { CHECK_KEYS, CODES, STATUS } from './constants.mjs';
import {
  checkChannels,
  checkDuration,
  checkFrameAlignment,
  checkFrameRate,
  checkPadding,
  checkSampleRate,
  checkTimecode,
} from './checks.mjs';
import { isPlainObject, validateInput } from './validate.mjs';

function emptyMetrics() {
  return {
    durationDiffMs: null,
    sampleRoundingError: null,
    channelCountDelta: null,
    timecodeDiffMs: null,
    frameAlignmentOffsetMs: null,
    paddingNeededMs: null,
    paddingNeededSamples: null,
  };
}

export function summarize(items) {
  const counts = {
    [STATUS.PASS]: 0,
    [STATUS.WARNING]: 0,
    [STATUS.ERROR]: 0,
  };
  for (const item of items) {
    if (counts[item.status] === undefined) counts[item.status] = 0;
    counts[item.status] += 1;
  }

  let status = STATUS.PASS;
  if (counts[STATUS.ERROR] > 0) status = STATUS.ERROR;
  else if (counts[STATUS.WARNING] > 0) status = STATUS.WARNING;

  return { status, counts };
}

function buildMetrics(items) {
  const byCheck = new Map(items.map((item) => [item.check, item]));
  const duration = byCheck.get(CHECK_KEYS.DURATION)?.details ?? {};
  const sampleRate = byCheck.get(CHECK_KEYS.SAMPLERATE)?.details ?? {};
  const channels = byCheck.get(CHECK_KEYS.CHANNELS)?.details ?? {};
  const timecode = byCheck.get(CHECK_KEYS.TIMECODE)?.details ?? {};
  const frameAlign = byCheck.get(CHECK_KEYS.FRAME_ALIGN)?.details ?? {};
  const padding = byCheck.get(CHECK_KEYS.PADDING)?.details ?? {};

  const channelCountDelta =
    typeof channels.originalChannelCount === 'number' && typeof channels.proxyChannelCount === 'number'
      ? channels.proxyChannelCount - channels.originalChannelCount
      : null;

  return {
    durationDiffMs: duration.durationDiffMs ?? null,
    sampleRoundingError: sampleRate.roundingErrorSamples ?? null,
    channelCountDelta,
    timecodeDiffMs: timecode.diffMs ?? null,
    frameAlignmentOffsetMs: frameAlign.alignmentOffsetMs ?? null,
    paddingNeededMs: padding.paddingNeededMs ?? null,
    paddingNeededSamples: padding.paddingNeededSamples ?? null,
  };
}

/**
 * 단일 케이스 분석.
 * @param {object} input 원본·프록시 메타 쌍과 정책
 * @param {{id?: string, label?: string}} [options]
 * @returns {object} 항목별 결과 JSON 객체
 */
export function analyzeCase(input, options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const id =
    isPlainObject(input) && typeof input.id === 'string' && input.id !== ''
      ? input.id
      : opts.id ?? '알 수 없음';
  const label =
    isPlainObject(input) && typeof input.label === 'string' && input.label !== ''
      ? input.label
      : opts.label ?? id;

  const validation = validateInput(input);
  if (!validation.valid) {
    const items = validation.errors;
    const summary = summarize(items);
    return {
      id,
      label,
      status: summary.status,
      counts: summary.counts,
      policy: { ...validation.policy },
      items,
      metrics: emptyMetrics(),
    };
  }

  const { original, proxy } = input;
  const policy = validation.policy;

  const items = [
    checkDuration(original, proxy, policy),
    checkFrameRate(original, proxy, policy),
    checkSampleRate(original, proxy, policy),
    checkChannels(original, proxy, policy),
    checkTimecode(original, proxy, policy),
    checkFrameAlignment(proxy, policy),
    checkPadding(original, proxy, policy),
  ];

  const summary = summarize(items);
  return {
    id,
    label,
    status: summary.status,
    counts: summary.counts,
    policy: { ...policy },
    items,
    metrics: buildMetrics(items),
  };
}

/**
 * 여러 케이스 일괄 분석.
 * @param {Array<object>} inputs
 */
export function analyzeBatch(inputs, options = {}) {
  if (!Array.isArray(inputs)) {
    throw new TypeError('입력 목록은 배열이어야 합니다.');
  }
  const opts = isPlainObject(options) ? options : {};
  const results = Array.from(inputs, (input, index) =>
    analyzeCase(input, { id: opts.idPrefix ? `${opts.idPrefix}-${index + 1}` : undefined }),
  );

  const caseStatusCounts = {
    [STATUS.PASS]: 0,
    [STATUS.WARNING]: 0,
    [STATUS.ERROR]: 0,
  };
  const itemStatusCounts = {
    [STATUS.PASS]: 0,
    [STATUS.WARNING]: 0,
    [STATUS.ERROR]: 0,
  };

  for (const result of results) {
    caseStatusCounts[result.status] += 1;
    for (const item of result.items) {
      itemStatusCounts[item.status] += 1;
    }
  }

  let overallStatus = STATUS.PASS;
  if (caseStatusCounts[STATUS.ERROR] > 0) overallStatus = STATUS.ERROR;
  else if (caseStatusCounts[STATUS.WARNING] > 0) overallStatus = STATUS.WARNING;

  return {
    overallStatus,
    summary: {
      totalCases: results.length,
      caseStatusCounts,
      itemStatusCounts,
    },
    results,
  };
}

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

function dominantCodes(result) {
  const priority = { [STATUS.ERROR]: 0, [STATUS.WARNING]: 1, [STATUS.PASS]: 2 };
  const sorted = [...result.items].sort((a, b) => priority[a.status] - priority[b.status]);
  const codes = [];
  for (const item of sorted) {
    if (codes.length >= 3) break;
    if (item.status === STATUS.PASS && codes.length > 0) continue;
    codes.push(item.code);
  }
  if (codes.length === 0) return '-';
  return [...new Set(codes)].join(', ');
}

function formatMetric(value, unit = '') {
  if (value === null || value === undefined) return '-';
  return `${value}${unit}`;
}

/**
 * 마크다운 요약 문자열 생성.
 * @param {Array<object>|{results: Array<object>, summary?: object, overallStatus?: string}} input
 */
export function renderMarkdownReport(input) {
  const results = Array.isArray(input) ? input : input?.results;
  if (!Array.isArray(results)) {
    throw new TypeError('마크다운 보고서 입력은 결과 배열 또는 analyzeBatch 결과여야 합니다.');
  }

  const computedCaseCounts = { [STATUS.PASS]: 0, [STATUS.WARNING]: 0, [STATUS.ERROR]: 0 };
  const computedItemCounts = { [STATUS.PASS]: 0, [STATUS.WARNING]: 0, [STATUS.ERROR]: 0 };
  for (const result of results) {
    computedCaseCounts[result.status] += 1;
    for (const item of result.items) computedItemCounts[item.status] += 1;
  }

  let overallStatus = STATUS.PASS;
  if (computedCaseCounts[STATUS.ERROR] > 0) overallStatus = STATUS.ERROR;
  else if (computedCaseCounts[STATUS.WARNING] > 0) overallStatus = STATUS.WARNING;

  const lines = [];
  lines.push('# 몬타컷 프록시 오디오 정합 검사 요약');
  lines.push('');
  lines.push(`- 전체 판정: **${overallStatus}**`);
  lines.push(
    `- 케이스: ${results.length}건 (${STATUS.PASS} ${computedCaseCounts[STATUS.PASS]} / ${STATUS.WARNING} ${computedCaseCounts[STATUS.WARNING]} / ${STATUS.ERROR} ${computedCaseCounts[STATUS.ERROR]})`,
  );
  lines.push(
    `- 검사 항목: ${results.reduce((sum, r) => sum + r.items.length, 0)}개 (${STATUS.PASS} ${computedItemCounts[STATUS.PASS]} / ${STATUS.WARNING} ${computedItemCounts[STATUS.WARNING]} / ${STATUS.ERROR} ${computedItemCounts[STATUS.ERROR]})`,
  );
  lines.push('');
  lines.push('## 케이스 요약');
  lines.push('');
  lines.push('| ID | 라벨 | 판정 | 오류 | 경고 | 통과 | 주요 사유 코드 |');
  lines.push('| --- | --- | --- | ---: | ---: | ---: | --- |');
  for (const result of results) {
    lines.push(
      `| ${escapeCell(result.id)} | ${escapeCell(result.label)} | ${result.status} | ${result.counts[STATUS.ERROR]} | ${result.counts[STATUS.WARNING]} | ${result.counts[STATUS.PASS]} | ${escapeCell(dominantCodes(result))} |`,
    );
  }
  lines.push('');
  lines.push('## 케이스별 상세');
  lines.push('');

  for (const result of results) {
    lines.push(`### ${escapeCell(result.id)} · ${escapeCell(result.label)} (${result.status})`);
    lines.push('');
    const m = result.metrics ?? {};
    lines.push(
      `- 지표: 길이 차이 ${formatMetric(m.durationDiffMs, 'ms')}, 샘플 반올림 오차 ${formatMetric(m.sampleRoundingError, '샘플')}, 채널 수 차이 ${formatMetric(m.channelCountDelta)}, 타임코드 차이 ${formatMetric(m.timecodeDiffMs, 'ms')}, 프레임 정렬 오프셋 ${formatMetric(m.frameAlignmentOffsetMs, 'ms')}, 무음 패딩 ${formatMetric(m.paddingNeededMs, 'ms')} / ${formatMetric(m.paddingNeededSamples, '샘플')}`,
    );
    lines.push('');
    lines.push('| 검사 | 판정 | 사유 코드 | 설명 |');
    lines.push('| --- | --- | --- | --- |');
    for (const item of result.items) {
      lines.push(
        `| ${escapeCell(item.name)} | ${item.status} | ${escapeCell(item.code)} | ${escapeCell(item.message)} |`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}
