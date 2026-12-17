import { formatDurationHuman, formatMB, round } from './preset-util.mjs';

const STATUS_LABELS = Object.freeze({
  ok: '정상',
  warning: '주의',
  error: '오류',
});

const SEVERITY_LABELS = Object.freeze({
  error: '오류',
  warning: '경고',
});

function escapeCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function statusLabel(status) {
  return STATUS_LABELS[status] ?? status;
}

function formatSecondsRange(low, high) {
  const lowText = `${round(low, 1)}초`;
  const highText = `${round(high, 1)}초`;
  return `${lowText} ~ ${highText} (${formatDurationHuman(low)} ~ ${formatDurationHuman(high)})`;
}

function formatBytesMB(bytes) {
  return `${formatMB(bytes)}MB`;
}

function renderTimelineSection(timeline) {
  const lines = [];
  lines.push('## 타임라인 사양');
  lines.push('');
  lines.push('| 항목 | 값 |');
  lines.push('| --- | --- |');
  lines.push(`| 해상도 | ${timeline.width}x${timeline.height} |`);
  lines.push(`| FPS | ${timeline.fps} |`);
  lines.push(`| 길이 | ${timeline.durationSec}초 (${formatDurationHuman(timeline.durationSec)}) |`);
  lines.push(
    `| 오디오 | ${timeline.audioSampleRate}Hz · ${timeline.channels}ch |`,
  );
  lines.push(
    `| 색공간 | ${timeline.colorSpace}${timeline.isHdr ? ' · HDR' : ' · SDR'} |`,
  );
  return lines;
}

function renderPolicySection(policy) {
  const lines = [];
  lines.push('## 정책');
  lines.push('');
  lines.push(`- 업스케일 허용: ${policy.allowUpscale ? '예' : '아니오'}`);
  lines.push(`- 최소 비트레이트: ${policy.minBitrate}kbps`);
  lines.push(
    `- 최대 비트레이트: ${policy.maxBitrateKbps == null ? '제한 없음' : `${policy.maxBitrateKbps}kbps`}`,
  );
  lines.push(`- 용량 여유율: ${round(policy.sizeHeadroomRatio * 100, 2)}%`);
  return lines;
}

function renderComparisonTable(plan) {
  const lines = [];
  lines.push('## 프리셋 비교표');
  lines.push('');
  lines.push(
    '| 프리셋 | 컨테이너/코덱 | 출력 | FPS | 상태 | 오류 | 경고 | 예상 용량 | 인코딩 시간 |',
  );
  lines.push('| --- | --- | --- | --- | --- | ---: | ---: | ---: | --- |');
  for (const preset of plan.presets) {
    const output = `${preset.output.width}x${preset.output.height}`;
    const codecs = `${preset.container} / ${preset.videoCodec} + ${preset.audioCodec}`;
    const size = `${preset.estimate.headroomMB}MB (여유율 포함)`;
    const time = `${preset.estimate.encodingTimeSec.low}~${preset.estimate.encodingTimeSec.high}초`;
    lines.push(
      `| ${escapeCell(preset.name)} | ${escapeCell(codecs)} | ${escapeCell(output)} | ${preset.output.fps} | ${statusLabel(preset.status)} | ${preset.errorCount} | ${preset.warningCount} | ${escapeCell(size)} | ${escapeCell(time)} |`,
    );
  }
  return lines;
}

function renderPresetDetail(preset) {
  const lines = [];
  lines.push(`### ${escapeCell(preset.name)} — ${statusLabel(preset.status)}`);
  lines.push('');
  lines.push(
    `- 컨테이너/코덱: ${preset.container} / ${preset.videoCodec} + ${preset.audioCodec}`,
  );
  lines.push(
    `- 출력: ${preset.output.width}x${preset.output.height} @ ${preset.output.fps}fps · ${preset.output.colorSpace}${preset.output.hdr ? ' HDR' : ' SDR'} · ${preset.output.pixelFormat} (짝수 정렬: ${preset.output.evenAligned ? '예' : '아니오'})`,
  );
  if (preset.output.downscaled) {
    lines.push(
      `- 다운스케일: 예${preset.output.suggestedWidth ? ` (제안 ${preset.output.suggestedWidth}x${preset.output.suggestedHeight})` : ''}`,
    );
  }
  if (preset.output.upscaled) {
    lines.push('- 업스케일: 예');
  }
  lines.push(
    `- 비트레이트: 비디오 ${preset.bitrate.videoKbps}kbps(${preset.bitrate.videoSelection}) + 오디오 ${preset.bitrate.audioKbps}kbps(${preset.bitrate.audioSelection}) = ${preset.bitrate.totalKbps}kbps`,
  );
  lines.push(
    `- 예상 용량: ${formatBytesMB(preset.estimate.estimatedBytes)} (컨테이너 오버헤드 ${round(preset.estimate.containerOverheadRatio * 100, 2)}% 포함) · 여유율 ${round(preset.estimate.sizeHeadroomRatio * 100, 2)}% 적용 시 ${formatBytesMB(preset.estimate.headroomBytes)}`,
  );
  lines.push(
    `- 인코딩 시간 추정: ${formatSecondsRange(preset.estimate.encodingTimeSec.low, preset.estimate.encodingTimeSec.high)} · 작업량 계수 ${preset.estimate.encodingTimeWorkloadFactor}`,
  );
  if (preset.platform.maxSizeBytes != null) {
    lines.push(
      `- 플랫폼 용량: ${formatBytesMB(preset.estimate.headroomBytes)} / ${formatBytesMB(preset.platform.maxSizeBytes)} (${preset.platform.sizeUtilizationPct}%)`,
    );
  }
  if (preset.platform.maxDurationSec != null) {
    lines.push(
      `- 플랫폼 길이: ${preset.estimate.durationSec}초 / ${preset.platform.maxDurationSec}초 (${preset.platform.durationUtilizationPct}%)`,
    );
  }
  if (preset.issues.length === 0) {
    lines.push('- 검사 항목: 오류/경고 없음');
  } else {
    lines.push('- 검사 항목:');
    for (const issue of preset.issues) {
      lines.push(
        `  - [${SEVERITY_LABELS[issue.severity] ?? issue.severity}] \`${issue.code}\` ${issue.message}`,
      );
    }
  }
  lines.push('');
  return lines;
}

/**
 * 검사 계획 JSON을 마크다운 요약으로 렌더링한다.
 */
export function renderMarkdown(plan) {
  if (
    !plan ||
    !Array.isArray(plan.presets) ||
    !plan.timeline ||
    !plan.policy ||
    !plan.summary
  ) {
    throw new TypeError('renderMarkdown은 inspectTimeline 결과 객체를 필요로 합니다.');
  }
  const lines = [];
  lines.push('# 몬타컷 내보내기 검사 요약');
  lines.push('');
  lines.push(`> ${plan.disclaimer ?? '제안용 검사 결과입니다.'}`);
  lines.push('');
  lines.push(
    `전체 ${plan.summary.total}개 프리셋 · 정상 ${plan.summary.ok} · 주의 ${plan.summary.warning} · 오류 ${plan.summary.error} · 즉시 사용 가능 ${plan.summary.ready}/${plan.summary.total}`,
  );
  lines.push('');
  lines.push(...renderTimelineSection(plan.timeline));
  lines.push('');
  lines.push(...renderPolicySection(plan.policy));
  lines.push('');
  lines.push(...renderComparisonTable(plan));
  lines.push('');
  lines.push('## 프리셋별 상세');
  lines.push('');
  for (const preset of plan.presets) {
    lines.push(...renderPresetDetail(preset));
  }
  lines.push('## 공통 가정');
  lines.push('');
  for (const assumption of plan.assumptions ?? []) {
    lines.push(`- ${assumption}`);
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}
