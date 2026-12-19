function cell(value) {
  if (value === null || value === undefined || value === '') return '-';
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function codeCell(codes) {
  if (!codes || codes.length === 0) return '-';
  return codes.map(cell).join(', ');
}

function messageCell(messages) {
  if (!messages || messages.length === 0) return '-';
  return messages.map(cell).join(' ');
}

function table(headers, rows) {
  const lines = [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
  ];
  for (const row of rows) {
    lines.push(`| ${row.join(' | ')} |`);
  }
  return lines.join('\n');
}

export function renderMarkdown(plan) {
  const lines = [];
  lines.push('# 몬타컷 자동저장 복구 계획 요약');
  lines.push('');
  lines.push(`- 전체 상태: **${plan.status}**`);
  if (plan.projectId) lines.push(`- 프로젝트: ${cell(plan.projectId)}`);
  lines.push(
    `- 스냅샷: 총 ${plan.summary.total}개 (정상 ${plan.summary.healthyCount}개, 제외 ${plan.summary.excludedCount}개)`,
  );
  lines.push(
    `- 복구 추천: ${
      plan.recommended
        ? `\`${cell(plan.recommended.id)}\` (리비전 ${plan.recommended.projectRevision}, ${plan.recommended.createdAt})`
        : '없음'
    }`,
  );
  lines.push('');

  if (plan.notices.length > 0) {
    lines.push('## 알림');
    lines.push('');
    for (const notice of plan.notices) {
      lines.push(`- ${cell(notice.code)}: ${cell(notice.message)}`);
    }
    lines.push('');
  }

  lines.push('## 복구 후보 순위');
  lines.push('');
  if (plan.candidates.length === 0) {
    lines.push('복구 가능한 정상 후보가 없습니다.');
  } else {
    lines.push(
      table(
        ['순위', 'ID', '생성 시각', '리비전', '스키마', '크기(바이트)', '사유 코드', '사유'],
        plan.candidates.map((c) => [
          cell(c.rank),
          cell(c.id),
          cell(c.createdAt),
          cell(c.projectRevision),
          cell(c.schemaVersion),
          cell(c.sizeBytes),
          codeCell(c.reasonCodes),
          messageCell(c.reasonMessages),
        ]),
      ),
    );
  }
  lines.push('');

  lines.push('## 제외된 스냅샷');
  lines.push('');
  if (plan.excluded.length === 0) {
    lines.push('제외된 스냅샷이 없습니다.');
  } else {
    lines.push(
      table(
        ['ID', '사유 코드', '사유'],
        plan.excluded.map((e) => [
          cell(e.id),
          codeCell(e.codes),
          messageCell(e.messages),
        ]),
      ),
    );
  }
  lines.push('');

  lines.push('## 경고 및 이상 징후');
  lines.push('');
  if (plan.warnings.length === 0) {
    lines.push('경고가 없습니다.');
  } else {
    lines.push(
      table(
        ['ID', '사유 코드', '사유'],
        plan.warnings.map((w) => [
          cell(w.id),
          cell(w.code),
          cell(w.message),
        ]),
      ),
    );
  }
  lines.push('');

  lines.push('## 수동 저장 비교');
  lines.push('');
  const manual = plan.summary.manualSave;
  lines.push(
    `- 마지막 수동 저장 리비전: ${
      manual.lastManualSaveRevision === null
        ? '미지정'
        : manual.lastManualSaveRevision
    }`,
  );
  lines.push(
    `- 수동 저장이 추천 후보보다 최신: ${manual.manualSaveIsNewerThanRecommended ? '예' : '아니오'}`,
  );
  lines.push(
    `- 수동 저장보다 오래된 후보 수: ${manual.olderCandidateCount}`,
  );
  lines.push('');

  lines.push('## 보관 정책');
  lines.push('');
  lines.push(
    `- 정책: 최근 ${plan.retention.policy.keepRecent}개 유지, 최소 간격 ${plan.retention.policy.minIntervalMinutes}분`,
  );
  lines.push('');
  lines.push('### 유지');
  lines.push('');
  if (plan.retention.keep.length === 0) {
    lines.push('유지할 스냅샷이 없습니다.');
  } else {
    lines.push(
      table(
        ['ID', '생성 시각', '리비전', '사유 코드', '사유'],
        plan.retention.keep.map((k) => [
          cell(k.id),
          cell(k.createdAt),
          cell(k.projectRevision),
          codeCell(k.reasonCodes),
          messageCell(k.reasonMessages),
        ]),
      ),
    );
  }
  lines.push('');
  lines.push('### 삭제 후보');
  lines.push('');
  if (plan.retention.delete.length === 0) {
    lines.push('삭제 후보가 없습니다.');
  } else {
    lines.push(
      table(
        ['ID', '생성 시각', '리비전', '사유 코드', '사유'],
        plan.retention.delete.map((d) => [
          cell(d.id),
          cell(d.createdAt),
          cell(d.projectRevision),
          codeCell(d.reasonCodes),
          messageCell(d.reasonMessages),
        ]),
      ),
    );
  }
  lines.push('');

  lines.push('## 스냅샷별 분류');
  lines.push('');
  if (plan.classifications.length === 0) {
    lines.push('분류할 스냅샷이 없습니다.');
  } else {
    lines.push(
      table(
        ['ID', '상태', '사유 코드', '사유'],
        plan.classifications.map((c) => [
          cell(c.id),
          cell(c.status),
          codeCell(c.codes),
          messageCell(c.messages),
        ]),
      ),
    );
  }
  lines.push('');

  return lines.join('\n');
}
