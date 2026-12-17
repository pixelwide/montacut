// 트랜지션 계획 JSON을 마크다운 검사 요약으로 렌더링

function sec(value) {
  if (value === null || value === undefined) return '-';
  if (!Number.isFinite(value)) return String(value);
  return `${Number(value.toFixed(3))}s`;
}

function cell(value) {
  return String(value ?? '-').replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function severityLabel(severity) {
  return severity === 'error' ? '오류' : '경고';
}

function transitionStatus(transition) {
  const hasError = transition.issues.some((item) => item.severity === 'error');
  const hasWarning = transition.issues.some((item) => item.severity === 'warning');
  if (hasError) return '오류';
  if (hasWarning) return '경고';
  return '정상';
}

function issueLocation(item) {
  const parts = [];
  if (item.boundary !== undefined && item.boundary !== null) parts.push(`경계 ${item.boundary}`);
  if (item.clipIndex !== undefined && item.clipIndex !== null) parts.push(`클립 ${item.clipIndex}`);
  if (item.transitionIndex !== undefined && item.transitionIndex !== null) {
    parts.push(`트랜지션 ${item.transitionIndex}`);
  }
  return parts.length > 0 ? parts.join(', ') : '-';
}

function issueExtra(item) {
  const extras = [];
  if (item.shortfall !== undefined) extras.push(`부족 ${sec(item.shortfall)}`);
  if (item.suggestedMaxDuration !== undefined && item.suggestedMaxDuration !== null) {
    extras.push(`제안 최대 ${sec(item.suggestedMaxDuration)}`);
  }
  if (item.overlapSeconds !== undefined) extras.push(`겹침 ${sec(item.overlapSeconds)}`);
  if (item.audioCrossfade !== undefined && item.duration !== undefined) {
    extras.push(`오디오 ${sec(item.audioCrossfade)} / 비디오 ${sec(item.duration)}`);
  }
  if (item.maxAbsOffset !== undefined) extras.push(`프레임 오차 ${item.maxAbsOffset}s`);
  return extras.join('; ');
}

export function renderMarkdown(plan) {
  const lines = [];
  const { summary, policy } = plan;

  lines.push('# 몬타컷 트랜지션 계획 검사 요약');
  lines.push('');
  lines.push(`- 상태: **${summary.ok ? '통과' : '오류 있음'}** (오류 ${summary.errorCount}, 경고 ${summary.warningCount})`);
  lines.push(`- 클립 ${summary.clipCount}개, 트랜지션 ${summary.transitionCount}개`);
  lines.push(`- 정책: fps ${policy.fps}, 최소 핸들 여유 ${sec(policy.minHandleMargin)}, 최대 트랜지션 길이 ${sec(policy.maxTransitionDuration)}`);
  lines.push('');

  lines.push('## 트랜지션 계획');
  lines.push('');
  if (plan.transitions.length === 0) {
    lines.push('트랜지션이 없습니다.');
  } else {
    lines.push('| # | 경계 | 종류 | 정렬 | 길이 | 오디오 | 구간 | 유효 컷 | 프레임 정렬 | 최대 제안 | 상태 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const t of plan.transitions) {
      const range = t.interval ? `${sec(t.interval.start)} ~ ${sec(t.interval.end)}` : '-';
      const frame = t.frameAlignment
        ? (t.frameAlignment.aligned ? '정렬됨' : `오차 ${t.frameAlignment.maxAbsOffset}s`)
        : '-';
      lines.push([
        t.index,
        t.boundary ?? '-',
        t.type,
        t.alignment,
        sec(t.duration),
        sec(t.audioCrossfade),
        range,
        sec(t.effectiveCut),
        frame,
        sec(t.suggestedMaxDuration),
        transitionStatus(t),
      ].map(cell).join(' | ').replace(/^/, '| ').replace(/$/, ' |'));
    }
  }
  lines.push('');

  lines.push('## 클립 핸들 사용량');
  lines.push('');
  if (plan.clipUsage.length === 0) {
    lines.push('클립이 없습니다.');
  } else {
    lines.push('| # | 클립 | 구간 | 앞 핸들 | 앞 소비 | 앞 잔여 | 뒤 핸들 | 뒤 소비 | 뒤 잔여 | 상태 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const c of plan.clipUsage) {
      const status = c.headMarginOk && c.tailMarginOk ? '정상' : '여유 부족';
      lines.push([
        c.index,
        c.id,
        `${sec(c.start)} ~ ${sec(c.end)}`,
        sec(c.handleBefore),
        sec(c.headConsumed),
        sec(c.headRemaining),
        sec(c.handleAfter),
        sec(c.tailConsumed),
        sec(c.tailRemaining),
        status,
      ].map(cell).join(' | ').replace(/^/, '| ').replace(/$/, ' |'));
    }
  }
  lines.push('');

  lines.push('## 이슈');
  lines.push('');
  if (plan.issues.length === 0) {
    lines.push('이슈가 없습니다.');
  } else {
    lines.push('| 심각도 | 코드 | 위치 | 메시지 | 상세 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const item of plan.issues) {
      lines.push([
        severityLabel(item.severity),
        item.code,
        issueLocation(item),
        item.message,
        issueExtra(item) || '-',
      ].map(cell).join(' | ').replace(/^/, '| ').replace(/$/, ' |'));
    }
  }
  lines.push('');

  const shortages = plan.issues.filter((item) => item.code === 'HANDLE_SHORTAGE');
  lines.push('## 제안');
  lines.push('');
  if (shortages.length === 0) {
    lines.push('- 핸들 부족 제안 없음.');
  } else {
    for (const item of shortages) {
      const suggestion = item.suggestedMaxDuration !== null && item.suggestedMaxDuration !== undefined
        ? `${sec(item.suggestedMaxDuration)} 이하`
        : '계산 불가';
      lines.push(`- 트랜지션 #${item.transitionIndex} (클립 #${item.clipIndex} ${item.side}): ${suggestion}로 줄이면 핸들 여유를 확보합니다.`);
    }
  }
  lines.push('');

  return `${lines.join('\n')}`;
}
