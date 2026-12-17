// 결과 JSON 및 마크다운 요약 포매터.

const SEVERITY_LABEL = {
  error: '오류',
  warning: '경고',
  pass: '통과',
};

const STATUS_LABEL = {
  error: '오류',
  warning: '경고',
  pass: '통과',
};

function escapeCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

export function formatResultJson(result) {
  return JSON.stringify(result, null, 2);
}

export function formatResultMarkdown(result) {
  const lines = [];
  lines.push(`# 멀티트랙 버스·라우팅 정합 검사 결과: ${result.id}`);
  lines.push('');
  if (result.name) lines.push(`- 이름: ${result.name}`);
  lines.push(`- 판정: **${STATUS_LABEL[result.status] || result.status}** (\`${result.status}\`)`);
  lines.push(
    `- 집계: 오류 ${result.summary.errors} / 경고 ${result.summary.warnings} / 통과 ${result.summary.passes}`,
  );
  lines.push('');

  lines.push('## 판정 항목');
  lines.push('');
  lines.push('| 구분 | 코드 | 사유 | 대상 |');
  lines.push('| --- | --- | --- | --- |');
  if (result.findings.length === 0) {
    lines.push('| - | - | 판정 항목 없음 | - |');
  } else {
    for (const finding of result.findings) {
      lines.push(
        `| ${SEVERITY_LABEL[finding.severity] || finding.severity} | \`${finding.code}\` | ${escapeCell(finding.message)} | ${escapeCell(finding.refs.join(', ')) || '-'} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 실제 들리는 트랙');
  lines.push('');
  lines.push(`- 가청: ${result.audibleTracks.length > 0 ? result.audibleTracks.join(', ') : '없음'}`);
  lines.push(`- 무음: ${result.silentTracks.length > 0 ? result.silentTracks.join(', ') : '없음'}`);
  lines.push('');

  lines.push('## 마스터 피크');
  lines.push('');
  lines.push(`- 최대 피크(선형): ${result.masterPeak.max}`);
  lines.push(
    `- 헤드룸: ${result.masterPeak.headroomDb === null ? '측정 불가' : `${result.masterPeak.headroomDb} dB`}`,
  );
  lines.push(`- 클리핑 위험: ${result.masterPeak.clippingRisk ? '있음' : '없음'}`);
  lines.push('');

  if (result.cycles.length > 0) {
    lines.push('## 순환 경로');
    lines.push('');
    for (const cycle of result.cycles) {
      lines.push(`- ${cycle.join(' → ')}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function formatBatchMarkdown(results) {
  const lines = [];
  lines.push('# 멀티트랙 버스·라우팅 정합 검사 요약');
  lines.push('');
  lines.push('| 샘플 | 이름 | 판정 | 오류 | 경고 | 통과 | 가청 트랙 | 최대 피크 | 클리핑 위험 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const result of results) {
    lines.push(
      `| \`${escapeCell(result.id)}\` | ${escapeCell(result.name)} | ${STATUS_LABEL[result.status] || result.status} | ${result.summary.errors} | ${result.summary.warnings} | ${result.summary.passes} | ${escapeCell(result.audibleTracks.join(', ')) || '-'} | ${result.masterPeak.max} | ${result.masterPeak.clippingRisk ? '있음' : '없음'} |`,
    );
  }
  lines.push('');
  for (const result of results) {
    lines.push('---');
    lines.push('');
    lines.push(formatResultMarkdown(result));
    lines.push('');
  }
  return lines.join('\n');
}
