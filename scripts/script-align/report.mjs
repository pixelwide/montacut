/**
 * 보고서 JSON·마크다운 직렬화.
 */

const STATUS_LABEL = Object.freeze({
  pass: '통과',
  warning: '경고',
  error: '오류',
});

const SEVERITY_LABEL = Object.freeze({
  error: '오류',
  warning: '경고',
});

const MODE_LABEL = Object.freeze({
  auto: '자동 배정',
  plan: '계획 검증',
});

function escapeCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function percent(ratio) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '-';
  return `${(ratio * 100).toFixed(1)}%`;
}

export function formatJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function formatMarkdown(report) {
  const lines = [];
  lines.push('# 대본-클립 정렬·커버리지 검사 결과');
  lines.push('');
  lines.push(`- 입력 id: \`${report.meta.inputId}\``);
  if (report.meta.title) {
    lines.push(`- 제목: ${report.meta.title}`);
  }
  lines.push(
    `- 판정 모드: ${MODE_LABEL[report.meta.assignmentMode] ?? report.meta.assignmentMode} (\`${report.meta.assignmentMode}\`)`,
  );
  lines.push(
    `- 전체 판정: **${STATUS_LABEL[report.status] ?? report.status}** (\`${report.status}\`)`,
  );
  lines.push('');

  const s = report.summary;
  lines.push('## 요약');
  lines.push('');
  lines.push('| 항목 | 값 |');
  lines.push('| --- | --- |');
  lines.push(`| 문장 수 | ${s.sentenceCount} |`);
  lines.push(`| 후보 클립 수 | ${s.clipCount} |`);
  lines.push(`| 배정 클립 수(고유) | ${s.assignedClipCount} |`);
  lines.push(`| 미배정 클립 수 | ${s.unassignedClipCount} |`);
  lines.push(`| 커버 문장 수 | ${s.coveredSentenceCount} |`);
  lines.push(`| 미커버 문장 수 | ${s.uncoveredSentenceCount} |`);
  lines.push(`| 문장 총 길이(초) | ${s.totalSentenceDurationSec} |`);
  lines.push(`| 배정 총 길이(초) | ${s.totalAssignedDurationSec} |`);
  lines.push(`| 전체 커버리지 비율 | ${percent(s.coverageRatio)} (${s.coverageRatio}) |`);
  lines.push(`| 문장 평균 커버리지 비율 | ${percent(s.averageCoverageRatio)} (${s.averageCoverageRatio}) |`);
  lines.push(`| 평균 태그 점수 | ${s.averageTagScore} |`);
  lines.push(
    `| 오류/경고 건수 | 오류 ${s.errorCount}건, 경고 ${s.warningCount}건 |`,
  );
  lines.push(
    `| 문장 상태 분포 | 통과 ${s.sentencePassCount}, 경고 ${s.sentenceWarningCount}, 오류 ${s.sentenceErrorCount} |`,
  );
  lines.push('');

  lines.push('## 정책');
  lines.push('');
  lines.push('| 정책 | 값 |');
  lines.push('| --- | --- |');
  lines.push(`| 문장당 최소 클립 수 | ${report.policy.minClipsPerSentence} |`);
  lines.push(`| 문장당 최대 클립 수 | ${report.policy.maxClipsPerSentence} |`);
  lines.push(`| 허용 길이 오차 비율 | ${report.policy.lengthToleranceRatio} |`);
  lines.push(`| 태그 일치 최소 점수 | ${report.policy.minTagScore} |`);
  lines.push(`| 잠금 클립 우선 | ${report.policy.preferLocked ? '예' : '아니오'} |`);
  lines.push('');

  lines.push('## 사유 요약');
  lines.push('');
  if (report.reasonSummary.length === 0) {
    lines.push('사유 없음(전체 통과).');
  } else {
    lines.push('| 심각도 | 코드 | 사유 | 건수 |');
    lines.push('| --- | --- | --- | --- |');
    for (const item of report.reasonSummary) {
      lines.push(
        `| ${SEVERITY_LABEL[item.severity] ?? item.severity} | \`${item.code}\` | ${escapeCell(item.reason)} | ${item.count} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 문장별 배정');
  lines.push('');
  if (report.sentences.length === 0) {
    lines.push('문장이 없습니다.');
  } else {
    lines.push(
      '| 문장 | 화자 | 시작(초) | 길이(초) | 배정 클립 | 배정 길이(초) | 커버리지 | 태그 점수 | 상태 | 사유 |',
    );
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const sentence of report.sentences) {
      const clipText = sentence.clipIds.length > 0 ? sentence.clipIds.join(', ') : '-';
      const reasonText =
        sentence.reasons.length > 0
          ? sentence.reasons.map((r) => `${r.code}(${r.reason})`).join(', ')
          : '-';
      lines.push(
        `| ${escapeCell(sentence.sentenceId)} | ${escapeCell(sentence.speaker || '-')} | ${sentence.startSec} | ${sentence.durationSec} | ${escapeCell(clipText)} | ${sentence.assignedDurationSec} | ${percent(sentence.coverageRatio)} (${sentence.coverageRatio}) | ${sentence.tagScore} | ${STATUS_LABEL[sentence.status] ?? sentence.status} | ${escapeCell(reasonText)} |`,
      );
    }
  }
  lines.push('');

  if (report.unassignedClipIds.length > 0) {
    lines.push('## 미배정 클립');
    lines.push('');
    lines.push(report.unassignedClipIds.map((id) => `\`${id}\``).join(', '));
    lines.push('');
  }

  if (report.issues.length > 0) {
    lines.push('## 상세 사유');
    lines.push('');
    lines.push('| 심각도 | 코드 | 사유 | 문장 | 클립 | 메시지 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const issue of report.issues) {
      lines.push(
        `| ${SEVERITY_LABEL[issue.severity] ?? issue.severity} | \`${issue.code}\` | ${escapeCell(issue.reason)} | ${escapeCell(issue.sentenceId ?? '-')} | ${escapeCell(issue.clipId ?? '-')} | ${escapeCell(issue.message)} |`,
      );
    }
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('합성 데이터 기준 제안용 보고서입니다. 검수 후 반영됩니다.');
  lines.push('');
  return lines.join('\n');
}
