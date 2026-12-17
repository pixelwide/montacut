const STATUS_KO = {
  pass: '통과',
  warning: '경고',
  error: '오류',
};

const CLAMP_KO = {
  none: '없음',
  min: '하한 보정',
  max: '상한 보정',
  negative: '음수 → 0 보정',
  end: '끝 초과 → 최대값 보정',
};

function fmt(value, digits = 3) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
  const rounded = Number(value.toFixed(digits));
  return String(rounded);
}

function boolKo(value) {
  return value ? '예' : '아니오';
}

function statusKo(status) {
  return STATUS_KO[status] ?? status;
}

function clampKo(kind) {
  return CLAMP_KO[kind] ?? kind;
}

function clipTable(clips, includeOverlap) {
  if (clips.length === 0) return '없음\n';
  const lines = [];
  if (includeOverlap) {
    lines.push('| 클립 | 트랙 | 시작(초) | 끝(초) | 표시 너비(px) | 겹침(초) | 축약 표시 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const clip of clips) {
      lines.push(
        `| ${clip.id} | ${clip.track} | ${fmt(clip.start)} | ${fmt(clip.end)} | ${fmt(clip.displayWidthPx, 2)} | ${fmt(clip.overlapSec)} | ${boolKo(clip.collapsed)} |`,
      );
    }
  } else {
    lines.push('| 클립 | 트랙 | 시작(초) | 끝(초) | 표시 너비(px) | 축약 표시 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const clip of clips) {
      lines.push(
        `| ${clip.id} | ${clip.track} | ${fmt(clip.start)} | ${fmt(clip.end)} | ${fmt(clip.displayWidthPx, 2)} | ${boolKo(clip.collapsed)} |`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

function frameRow(label, frames) {
  return `| ${label} | ${frames.startFrame} | ${frames.endFrame} | ${fmt(frames.snappedStart)} | ${fmt(frames.snappedEnd)} | ${boolKo(frames.startAdjusted)} | ${boolKo(frames.endAdjusted)} |`;
}

/**
 * 검사 결과 JSON을 마크다운 요약으로 변환한다.
 */
export function formatMarkdown(result) {
  const { input, viewport, frames, anchor, clips, summary } = result;
  const lines = [];

  lines.push('# 몬타컷 타임라인 가상화 범위 검사 결과');
  lines.push('');
  lines.push(`- 판정: **${statusKo(summary.status)}** (\`${summary.status}\`)`);
  lines.push(
    `- 검사 항목: 통과 ${summary.counts.pass} · 경고 ${summary.counts.warning} · 오류 ${summary.counts.error}`,
  );
  lines.push('');

  lines.push('## 입력 요약');
  lines.push('');
  lines.push('| 항목 | 값 |');
  lines.push('| --- | --- |');
  lines.push(`| 시퀀스 길이 | ${fmt(input.sequence.duration)}초 |`);
  lines.push(`| fps | ${fmt(input.sequence.fps)} |`);
  lines.push(`| 뷰포트 너비 | ${fmt(input.viewport.width, 2)}px |`);
  lines.push(`| 요청 줌 | ${fmt(input.viewport.zoom, 3)} px/초 |`);
  lines.push(`| 요청 스크롤 오프셋 | ${fmt(input.viewport.scrollOffset, 2)}px |`);
  lines.push(`| 오버스캔 | ${fmt(input.policy.overscanPx, 2)}px |`);
  lines.push(`| 최소 클립 표시 너비 | ${fmt(input.policy.minClipWidthPx, 2)}px |`);
  lines.push(`| 줌 정책 범위 | ${fmt(input.policy.minZoom, 3)} ~ ${fmt(input.policy.maxZoom, 3)} px/초 |`);
  lines.push(`| 클립 수 | ${input.clipCount} |`);
  lines.push('');

  lines.push('## 뷰포트·가시 구간');
  lines.push('');
  lines.push('| 항목 | 값 |');
  lines.push('| --- | --- |');
  lines.push(`| 적용 줌 | ${fmt(viewport.effectiveZoom, 3)} px/초 (${clampKo(viewport.zoomClamp)}) |`);
  lines.push(
    `| 적용 스크롤 오프셋 | ${fmt(viewport.effectiveScrollOffset, 2)}px (${clampKo(viewport.scrollClamp)}) |`,
  );
  lines.push(`| 최대 스크롤 오프셋 | ${fmt(viewport.maxScrollOffset, 2)}px |`);
  lines.push(`| 보이는 시간 구간 | ${fmt(viewport.visibleStart)}초 ~ ${fmt(viewport.visibleEnd)}초 |`);
  lines.push(
    `| 오버스캔 | ${fmt(viewport.overscanPx, 2)}px (${fmt(viewport.overscanSec)}초) |`,
  );
  lines.push(`| 렌더 구간 | ${fmt(viewport.renderStart)}초 ~ ${fmt(viewport.renderEnd)}초 |`);
  lines.push('');

  lines.push('## 프레임 경계 스냅');
  lines.push('');
  lines.push(`- fps: ${fmt(frames.fps)} · 전체 프레임: ${frames.totalFrames}`);
  lines.push('');
  lines.push('| 구분 | 시작 프레임 | 끝 프레임 | 스냅 시작(초) | 스냅 끝(초) | 시작 보정 | 끝 보정 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  lines.push(frameRow('보이는 구간', frames.visible));
  lines.push(frameRow('렌더 구간', frames.render));
  lines.push('');

  lines.push('## 플레이헤드 앵커 줌');
  lines.push('');
  if (!anchor) {
    lines.push('플레이헤드 정보가 입력되지 않았습니다.');
  } else {
    lines.push('| 항목 | 값 |');
    lines.push('| --- | --- |');
    lines.push(`| 플레이헤드 시각 | ${fmt(anchor.playheadSec)}초 |`);
    lines.push(`| 기존 줌 | ${fmt(anchor.oldZoom, 3)} px/초 |`);
    lines.push(
      `| 목표 줌 | ${fmt(anchor.requestedTargetZoom, 3)} px/초 → ${fmt(anchor.effectiveTargetZoom, 3)} px/초 (${clampKo(anchor.targetZoomClamp)}) |`,
    );
    lines.push(`| 앵커 화면 x | ${fmt(anchor.anchorScreenX, 2)}px |`);
    lines.push(
      `| 새 스크롤 오프셋 | ${fmt(anchor.effectiveOffset, 2)}px (${clampKo(anchor.offsetClampKind)}) |`,
    );
    lines.push(`| 새 화면 x | ${fmt(anchor.newScreenX, 2)}px |`);
    lines.push(
      `| 앵커 유지 | ${boolKo(anchor.preserved)} (이동 ${fmt(anchor.driftPx, 3)}px / ${fmt(anchor.driftSec)}초) |`,
    );
  }
  lines.push('');

  lines.push('## 렌더 대상 클립');
  lines.push('');
  lines.push(
    `- 선별 ${clips.selected.length}개 · 제외 ${clips.skipped.length}개 · 축약 표시 ${clips.collapsedIds.length}개`,
  );
  if (clips.collapsedIds.length > 0) {
    lines.push(`- 축약 표시 클립: ${clips.collapsedIds.join(', ')}`);
  }
  lines.push('');
  lines.push('### 선별된 클립');
  lines.push('');
  lines.push(clipTable(clips.selected, true).trimEnd());
  lines.push('');
  lines.push('### 제외된 클립');
  lines.push('');
  lines.push(clipTable(clips.skipped, false).trimEnd());
  lines.push('');

  lines.push('## 검사 결과');
  lines.push('');
  lines.push('| 분류 | 코드 | 사유 |');
  lines.push('| --- | --- | --- |');
  for (const item of summary.checks) {
    lines.push(`| ${statusKo(item.severity)} | \`${item.code}\` | ${item.message} |`);
  }
  lines.push('');
  lines.push('> 이 결과는 제안이며 검수 후 반영됩니다.');
  lines.push('');

  return lines.join('\n');
}
