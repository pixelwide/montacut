// 평가 결과를 마크다운 요약으로 변환한다.

const STATUS_LABEL = {
  pass: '통과',
  warning: '경고',
  error: '오류',
};

function cell(value) {
  const text = value == null ? '-' : String(value);
  return text.replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function issueLines(issues) {
  if (!issues || issues.length === 0) return ['- 없음'];
  return issues.map((item) => `- \`${item.code}\` — ${item.message}`);
}

export function formatMarkdown(result) {
  const statusLabel = STATUS_LABEL[result.status] ?? result.status;
  const lines = [];
  lines.push('# 몬타컷 클립 그룹·잠금 정합 검사 결과');
  lines.push('');
  lines.push(`- 상태: **${statusLabel}** (\`${result.status}\`)`);
  lines.push(`- 판정 코드: \`${result.reasonCode}\` — ${result.message}`);
  lines.push(`- 적용 여부: ${result.applied ? '예' : '아니오'}`);
  lines.push(`- 연산 유형: \`${result.operation?.type ?? '없음'}\``);
  lines.push('');

  lines.push(`## 오류 (${result.errors.length})`);
  lines.push(...issueLines(result.errors));
  lines.push('');
  lines.push(`## 경고 (${result.warnings.length})`);
  lines.push(...issueLines(result.warnings));
  lines.push('');

  lines.push(`## 변경된 클립 (${result.changedClipIds.length})`);
  lines.push(
    result.changedClipIds.length > 0
      ? `- ${result.changedClipIds.map((id) => `\`${id}\``).join(', ')}`
      : '- 없음',
  );
  lines.push('');

  lines.push('## 타임라인 요약');
  lines.push('');
  lines.push('| 구분 | 클립 수 | 그룹 수 |');
  lines.push('| --- | ---: | ---: |');
  lines.push(
    `| 적용 전 | ${result.before.clips.length} | ${result.before.groups.length} |`,
  );
  lines.push(
    `| 적용 후 | ${result.after.clips.length} | ${result.after.groups.length} |`,
  );
  lines.push('');

  lines.push('## 적용 후 클립');
  lines.push('');
  if (result.after.clips.length === 0) {
    lines.push('- 없음');
  } else {
    lines.push('| ID | 트랙 | 시작 | 길이 | 그룹 | 잠금 | 링크 오디오 |');
    lines.push('| --- | --- | ---: | ---: | --- | --- | --- |');
    for (const clip of result.after.clips) {
      lines.push(
        `| ${cell(clip.id)} | ${cell(clip.trackId)} | ${cell(clip.start)} | ${cell(clip.duration)} | ${cell(clip.groupId)} | ${clip.locked ? '예' : '아니오'} | ${cell(clip.linkedAudioId)} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 적용 후 그룹');
  lines.push('');
  if (result.after.groups.length === 0) {
    lines.push('- 없음');
  } else {
    lines.push('| 그룹 | 구성원 |');
    lines.push('| --- | --- |');
    for (const group of result.after.groups) {
      lines.push(
        `| ${cell(group.id)} | ${cell(group.clipIds.join(', ') || '없음')} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 연산 요청');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(result.operation ?? null, null, 2));
  lines.push('```');
  lines.push('');

  return lines.join('\n');
}
