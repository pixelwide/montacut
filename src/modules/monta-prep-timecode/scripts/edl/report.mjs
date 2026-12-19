/**
 * 분석 결과를 마크다운 검사 요약으로 렌더링한다.
 */

const STATUS_KO = {
  pass: '통과',
  warning: '경고',
  error: '오류',
};

export function statusLabel(status) {
  return Object.prototype.hasOwnProperty.call(STATUS_KO, status)
    ? STATUS_KO[status]
    : String(status);
}

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

function fmt(value, digits = 4) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(digits).replace(/\.?0+$/, '');
}

function fmtMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
  return value.toFixed(4);
}

function formatPositionList(positions, kind, limit = 10) {
  if (!positions || positions.length === 0) return '-';
  const items = positions.slice(0, limit).map((p) =>
    kind === 'duplicate'
      ? `t=${p.timelineFrame}(src=${p.sourceFrame})`
      : `src=${p.sourceFrame}(t=${p.timelineFrame})`,
  );
  const suffix = positions.length > limit ? ` … 외 ${positions.length - limit}개` : '';
  return `${items.join(', ')}${suffix}`;
}

function fpsLabel(fps, dropFrame) {
  return `${fps.label} fps ${dropFrame ? 'DF' : 'NDF'}`;
}

function renderClipDetail(clip, index) {
  const lines = [];
  const src = clip.source;
  const place = clip.timelinePlacement;
  const map = clip.mapping;
  const audio = clip.audio;
  const plan = clip.recommendedPlan;

  lines.push(`### ${index + 1}. [${clip.id}] ${clip.label} — ${statusLabel(clip.status)}`);
  lines.push('');
  lines.push(
    `- 소스: ${fpsLabel(src.fps, src.dropFrame)}, 시작 TC \`${src.startTimecode ?? '-'}\`${
      src.startTimecodeCanonical ? ` (정규 \`${src.startTimecodeCanonical}\`, 프레임 ${src.startFrame})` : ''
    }, 길이 ${src.lengthFrames}프레임 (${fmtMs(src.durationMs)}ms)`,
  );
  lines.push(
    `- 타임라인 배치: 프레임 ${place.startFrame}–${place.endFrame} (\`${place.startTimecode}\`–\`${place.endTimecode}\`), ${place.durationFrames}프레임`,
  );
  lines.push(
    `- 매핑: 모드 \`${map.mode}\`, 전략 \`${map.strategy}\`, 관계 \`${map.rateRelation}\` — 중복 ${map.duplicates.count}개, 누락 ${map.drops.count}개`,
  );
  lines.push(
    `- 누적 오차: 끝 드리프트 ${fmtMs(map.endDriftMs)}ms (${fmt(map.endDriftFrames)}프레임), 최대 정렬 오차 ${fmtMs(map.maxAbsAlignmentErrorMs)}ms (${fmt(map.maxAbsAlignmentErrorFrames)}프레임)`,
  );
  lines.push(
    `- 오디오: ${audio.sampleRate}Hz, 소스 ${audio.sourceSamples}샘플 → 타임라인 ${audio.timelineSamples}샘플, 끝 어긋남 ${audio.endSampleMismatch}샘플(허용 ${audio.toleranceSamples}), 최대 경계 오차 ${fmt(audio.maxBoundaryMisalignmentSamples)}샘플`,
  );
  lines.push(
    `- 권장 계획: \`${plan.action}\` (${plan.mappingMode}/${plan.strategy}), 예상 중복 ${plan.expectedDuplicateFrames}개, 예상 누락 ${plan.expectedDroppedFrames}개, 누적 오차 ${fmtMs(plan.accumulatedErrorMs)}ms`,
  );
  lines.push(
    `- 중복 위치: ${formatPositionList(map.duplicates.positions, 'duplicate')}`,
  );
  lines.push(`- 누락 위치: ${formatPositionList(map.drops.positions, 'drop')}`);
  lines.push('');
  lines.push('검사 항목:');
  for (const check of clip.checks) {
    lines.push(`- [${statusLabel(check.status)}] \`${check.id}\`: ${check.message}`);
  }
  if (clip.timecode.errors.length > 0) {
    lines.push('');
    lines.push('타임코드 오류:');
    for (const error of clip.timecode.errors) {
      lines.push(`- \`${error.code}\`: ${error.message}`);
    }
  }
  if (plan.notes.length > 0) {
    lines.push('');
    lines.push('메모:');
    for (const note of plan.notes) {
      lines.push(`- ${note}`);
    }
  }
  lines.push('');
  return lines;
}

/**
 * @param {object} report analyzeTimeline() 결과
 * @returns {string} 마크다운 문자열
 */
export function renderMarkdown(report) {
  if (!report || typeof report !== 'object' || !Array.isArray(report.clips)) {
    throw new TypeError('renderMarkdown()에는 analyzeTimeline() 결과 객체가 필요합니다.');
  }
  const lines = [];
  const { timeline, policy, summary } = report;

  lines.push(`# 몬타컷 타임코드 정합 검사 요약 — ${report.name}`);
  lines.push('');
  if (report.description) {
    lines.push(`> ${report.description}`);
    lines.push('');
  }
  lines.push(`- **종합 판정**: ${statusLabel(summary.overallStatus)} (\`${summary.overallStatus}\`)`);
  lines.push(
    `- **타임라인**: ${fpsLabel(timeline.fps, timeline.dropFrame)}, 시작 TC \`${timeline.startTimecode}\``,
  );
  lines.push(
    `- **정책**: 허용 오차 ${policy.toleranceFrames}프레임, 중복 ${policy.allowDuplicates ? '허용' : '불허'}, 누락 ${policy.allowDrops ? '허용' : '불허'}, 오디오 ${policy.audioSampleRate}Hz${
      policy.audioToleranceSamples === null
        ? ' (샘플 허용 오차는 프레임 허용 오차에서 환산)'
        : ` (샘플 허용 오차 ${policy.audioToleranceSamples})`
    }`,
  );
  lines.push(
    `- **클립 집계**: 전체 ${summary.totalClips}개 — 통과 ${summary.pass}, 경고 ${summary.warning}, 오류 ${summary.error}`,
  );
  lines.push(
    `- **프레임 집계**: 소스 ${summary.totalSourceFrames}프레임 → 타임라인 ${summary.totalTimelineFrames}프레임, 중복 ${summary.totalDuplicates}개, 누락 ${summary.totalDrops}개`,
  );
  lines.push(
    `- **검사 집계**: 오류 검사 ${summary.totalErrorChecks}건, 경고 검사 ${summary.totalWarningChecks}건`,
  );
  lines.push('');
  lines.push('## 클립 비교표');
  lines.push('');
  lines.push(
    '| 클립 | 소스 fps | DF | 시작 TC | 길이(프레임) | 타임라인 배치 | 매핑 | 중복 | 누락 | 누적 오차(ms) | 최대 정렬 오차(ms) | 오디오 어긋남(샘플) | 판정 |',
  );
  lines.push(
    '| --- | --- | --- | --- | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
  );
  for (const clip of report.clips) {
    const src = clip.source;
    const place = clip.timelinePlacement;
    const map = clip.mapping;
    const audio = clip.audio;
    const startTc = clip.timecode.valid
      ? clip.timecode.canonical
      : `${src.startTimecode ?? '-'} (오류)`;
    lines.push(
      `| ${escapeCell(clip.id)} | ${escapeCell(src.fps.label)} | ${src.dropFrame ? 'DF' : 'NDF'} | ${escapeCell(startTc)} | ${src.lengthFrames} | ${escapeCell(`${place.startTimecode}–${place.endTimecode}`)} (${place.durationFrames}f) | ${map.mode}/${map.strategy} | ${map.duplicates.count} | ${map.drops.count} | ${fmtMs(map.endDriftMs)} | ${fmtMs(map.maxAbsAlignmentErrorMs)} | ${audio.endSampleMismatch} | ${statusLabel(clip.status)} |`,
    );
  }
  lines.push('');
  lines.push('## 클립별 상세');
  lines.push('');
  report.clips.forEach((clip, index) => {
    lines.push(...renderClipDetail(clip, index));
  });

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
