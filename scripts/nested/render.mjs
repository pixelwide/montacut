/**
 * 검사 보고서를 마크다운 요약으로 렌더링한다.
 */

const STATUS_LABELS = {
  pass: '통과',
  warning: '경고',
  error: '오류',
};

function mdCell(value) {
  return String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

function formatSeconds(value) {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return `${num.toFixed(3)}초`;
}

function formatPath(leaf) {
  const parts = [];
  for (const step of leaf.ancestorPath ?? []) {
    parts.push(`${step.sequenceId}/${step.clipId ?? '(id 없음)'}`);
  }
  parts.push(`${leaf.sourceSequenceId}/${leaf.clipId ?? '(id 없음)'}`);
  return parts.join(' → ');
}

export function renderMarkdown(report) {
  if (!report || typeof report !== 'object') {
    throw new TypeError('report는 객체여야 합니다.');
  }
  const summary = report.summary ?? {};
  const statusLabel = STATUS_LABELS[report.status] ?? report.status;
  const lines = [];

  lines.push('# 몬타컷 중첩 시퀀스 검사 결과');
  lines.push('');
  if (report.name) lines.push(`- 계획 이름: ${mdCell(report.name)}`);
  lines.push(`- 판정: **${statusLabel}** (\`${report.status}\`)`);
  lines.push(`- 오류: ${summary.errorCount ?? 0}건 / 경고: ${summary.warningCount ?? 0}건`);
  lines.push(
    `- 시퀀스: ${summary.sequenceCount ?? 0}개 / 원본 클립: ${summary.rawClipCount ?? 0}개 ` +
      `(미디어 ${summary.mediaClipCount ?? 0}, 시퀀스 참조 ${summary.sequenceClipCount ?? 0})`,
  );
  lines.push(
    `- 펼친 클립(루트 합계): ${summary.flattenedClipCount ?? 0}개 / 루트 타임라인 길이 합: ${formatSeconds(summary.totalDuration)}`,
  );
  lines.push(`- 최대 중첩 깊이: ${summary.maxDepth ?? 0} / 상한: ${summary.maxDepthLimit ?? 0}`);
  lines.push(`- 루트 시퀀스: ${(report.roots ?? []).length > 0 ? report.roots.map(mdCell).join(', ') : '(없음)'}`);
  lines.push('');

  lines.push('## 사유 코드 요약');
  lines.push('');
  if ((report.issues ?? []).length === 0) {
    lines.push('이슈가 없습니다.');
  } else {
    const counts = new Map();
    for (const issue of report.issues) {
      const key = `${issue.severity}\u0000${issue.code}`;
      const prev = counts.get(key) ?? { severity: issue.severity, code: issue.code, label: issue.label, count: 0 };
      prev.count += 1;
      counts.set(key, prev);
    }
    lines.push('| 심각도 | 코드 | 사유 | 건수 |');
    lines.push('| --- | --- | --- | ---: |');
    for (const item of counts.values()) {
      lines.push(
        `| ${item.severity === 'error' ? '오류' : '경고'} | \`${mdCell(item.code)}\` | ${mdCell(item.label)} | ${item.count} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 이슈 목록');
  lines.push('');
  if ((report.issues ?? []).length === 0) {
    lines.push('- 없음');
  } else {
    for (const issue of report.issues) {
      const sev = issue.severity === 'error' ? '오류' : '경고';
      lines.push(`- **[${sev}] \`${issue.code}\` ${issue.label}** — ${mdCell(issue.message)}`);
    }
  }
  lines.push('');

  lines.push('## 순환 참조');
  lines.push('');
  if ((report.cycles ?? []).length === 0) {
    lines.push('- 없음');
  } else {
    lines.push('| 유형 | 경로 |');
    lines.push('| --- | --- |');
    for (const cycle of report.cycles) {
      const typeLabel = cycle.type === 'direct' ? '직접(자기 참조)' : '간접';
      lines.push(`| ${typeLabel} | ${cycle.path.map(mdCell).join(' → ')} |`);
    }
  }
  lines.push('');

  lines.push('## 시퀀스 목록');
  lines.push('');
  if ((report.sequences ?? []).length === 0) {
    lines.push('- 없음');
  } else {
    lines.push('| ID | 이름 | 깊이 | 원본 클립 | 펼친 클립 | 펼친 길이 | 참조하는 시퀀스 | 고아 | 빈 시퀀스 |');
    lines.push('| --- | --- | ---: | ---: | ---: | ---: | --- | --- | --- |');
    for (const seq of report.sequences) {
      const refs = (seq.referencedBy ?? []).length > 0 ? seq.referencedBy.map(mdCell).join(', ') : '-';
      lines.push(
        `| ${mdCell(seq.id)} | ${mdCell(seq.name)} | ${seq.depth} | ${seq.clipCount} | ${seq.flattenedClipCount} | ` +
          `${formatSeconds(seq.flattenedDuration)} | ${refs} | ${seq.orphan ? '예' : '아니오'} | ${seq.empty ? '예' : '아니오'} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 펼친 타임라인 (루트)');
  lines.push('');
  const roots = report.roots ?? [];
  if (roots.length === 0) {
    lines.push('- 루트 시퀀스가 없습니다.');
  } else {
    for (const rootId of roots) {
      const flat = report.flattened?.[rootId];
      if (!flat) continue;
      lines.push(`### ${mdCell(rootId)} — 클립 ${flat.clipCount}개, 길이 ${formatSeconds(flat.duration)}`);
      lines.push('');
      if (flat.clips.length === 0) {
        lines.push('- 펼친 미디어 클립이 없습니다.');
        lines.push('');
        continue;
      }
      const sorted = [...flat.clips].sort((a, b) => a.start - b.start || a.end - b.end);
      lines.push('| 시작 | 끝 | 유효 길이 | 유효 속도 | 경로 |');
      lines.push('| ---: | ---: | ---: | ---: | --- |');
      for (const leaf of sorted) {
        lines.push(
          `| ${formatSeconds(leaf.start)} | ${formatSeconds(leaf.end)} | ${formatSeconds(leaf.duration)} | ` +
            `${Number(leaf.speed.toFixed(6))}x | ${mdCell(formatPath(leaf))} |`,
        );
      }
      lines.push('');
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
}
