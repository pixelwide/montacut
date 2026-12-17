/**
 * 판정 결과를 JSON 문자열과 마크다운 요약으로 출력하는 포매터.
 */

import { KIND_LABELS, REASON_TEXT, STATUS_LABELS } from './detector.mjs';

function formatNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
  const rounded = Math.round(value * 1000) / 1000;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

function formatDetail(item) {
  const ignored = new Set(['code', 'reason', 'kind', 'level']);
  const extras = {};
  for (const [key, value] of Object.entries(item)) {
    if (!ignored.has(key) && value !== undefined) {
      extras[key] = value;
    }
  }
  if (Object.keys(extras).length === 0) return '';
  return ` 세부: \`${JSON.stringify(extras)}\``;
}

export function toJSON(result) {
  return JSON.stringify(result, null, 2);
}

export function toMarkdown(result) {
  const lines = [];
  const statusLabel = STATUS_LABELS[result.status] ?? result.status;
  const summary = result.summary ?? {};

  lines.push('# 타임라인 검사 요약');
  lines.push('');
  lines.push(`- 상태: **${statusLabel}** (\`${result.status}\`)`);
  lines.push(
    `- 사유 코드: ${(result.reasonCodes ?? []).map((code) => `\`${code}\``).join(', ') || '-'}`,
  );
  lines.push('');

  lines.push('## 집계');
  lines.push('');
  lines.push(`- 클립: ${summary.clipCount ?? 0}개`);
  lines.push(`- 트랙: ${summary.trackCount ?? 0}개`);
  lines.push(`- 샘플: ${summary.sampleCount ?? 0}개`);
  lines.push(`- 오류: ${summary.errorCount ?? 0}건`);
  lines.push(`- 경고(탐지 구간): ${summary.warningCount ?? 0}건`);
  lines.push(
    `- 갭: ${summary.gapCount ?? 0}건 / 블랙: ${summary.blackCount ?? 0}건 / 프리즈: ${summary.freezeCount ?? 0}건`,
  );
  lines.push('');

  lines.push('## 정책');
  lines.push('');
  if (result.policy) {
    lines.push(`- 허용 갭: ${formatNumber(result.policy.allowedGap)}초`);
    lines.push(`- 블랙 밝기 임계: ${formatNumber(result.policy.blackBrightness)}`);
    lines.push(`- 프리즈 차이 임계: ${formatNumber(result.policy.freezeDiff)}`);
    lines.push(`- 최소 지속 시간: ${formatNumber(result.policy.minDuration)}초`);
  } else {
    lines.push('- 유효한 정책이 없습니다.');
  }
  lines.push('');

  lines.push('## 오류');
  lines.push('');
  if ((result.errors ?? []).length === 0) {
    lines.push('없음');
  } else {
    for (const error of result.errors) {
      const reason = error.reason ?? REASON_TEXT[error.code] ?? '';
      lines.push(`- \`${error.code}\` ${reason}${formatDetail(error)}`);
    }
  }
  lines.push('');

  lines.push('## 탐지 구간');
  lines.push('');
  if ((result.detections ?? []).length === 0) {
    lines.push('없음');
  } else {
    lines.push('| 종류 | 시작(초) | 종료(초) | 길이(초) | 트랙 | 사유 코드 | 사유 |');
    lines.push('| --- | ---: | ---: | ---: | --- | --- | --- |');
    for (const detection of result.detections) {
      const kindLabel = KIND_LABELS[detection.kind] ?? detection.kind;
      const reason = detection.reason ?? REASON_TEXT[detection.code] ?? '';
      lines.push(
        `| ${escapeCell(kindLabel)} | ${formatNumber(detection.start)} | ${formatNumber(
          detection.end,
        )} | ${formatNumber(detection.duration)} | ${escapeCell(
          detection.track ?? '-',
        )} | \`${escapeCell(detection.code)}\` | ${escapeCell(reason)} |`,
      );
    }
  }
  lines.push('');

  return lines.join('\n');
}
