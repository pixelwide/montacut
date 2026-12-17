import { SEVERITY_LABELS, STATUS_LABELS } from './codes.mjs';

function escapeCell(value) {
  return String(value ?? '').replaceAll('|', '\\|');
}

export function formatPlanJson(plan) {
  return JSON.stringify(plan, null, 2);
}

export function formatPlanMarkdown(plan) {
  const lines = [];
  const statusLabel = STATUS_LABELS[plan.status] ?? plan.status;

  lines.push(`# 내보내기 정합 검사 요약: ${plan.id ?? '(이름 없음)'}`);
  lines.push('');
  lines.push(`- 상태: **${statusLabel}**`);
  lines.push(`- 모드: ${plan.mode ?? '(알 수 없음)'}`);
  lines.push(`- 타임라인 길이: ${plan.timeline.totalFrames ?? '알 수 없음'}프레임`);
  lines.push(`- 요청 인/아웃: ${plan.requested.inFrame ?? '-'} ~ ${plan.requested.outFrame ?? '-'} (시작 포함, 끝 제외)`);
  lines.push(`- 핸들 여유: ${plan.requested.handleFrames ?? '-'}프레임`);
  lines.push(
    `- 최종 구간: ${plan.range.final ? `${plan.range.final.start} ~ ${plan.range.final.end}` : '없음'} (시작 포함, 끝 제외)`,
  );
  lines.push(
    `- 예상 출력 길이: ${plan.output.frames}프레임${plan.output.seconds != null ? ` (${plan.output.seconds}초)` : ''}`,
  );
  lines.push(
    `- 포함 옵션: 오디오 ${plan.requested.includeAudio ? '포함' : '제외'}, 자막 ${plan.requested.includeSubtitles ? '포함' : '제외'}`,
  );
  lines.push(`- 문제 수: 오류 ${plan.summary.errors}, 경고 ${plan.summary.warnings}`);

  if (plan.selection) {
    lines.push('');
    lines.push('## 선택 정보');
    lines.push('');
    lines.push(`- 요청한 클립: ${plan.selection.requestedIds.join(', ') || '없음'}`);
    lines.push(`- 일치한 클립: ${plan.selection.matchedIds.join(', ') || '없음'}`);
    lines.push(
      `- 포함된 클립: ${
        plan.selection.included.length > 0
          ? plan.selection.included
              .map((c) => `${c.id} (${c.includedStart}~${c.includedEnd})`)
              .join(', ')
          : '없음'
      }`,
    );
  }

  lines.push('');
  lines.push('## 출력 클립');
  lines.push('');
  lines.push(
    `- 영상 ${plan.output.clips.video.length}개, 오디오 ${plan.output.clips.audio.length}개, 자막 ${plan.output.clips.subtitle.length}개`,
  );

  const allClips = [
    ...plan.output.clips.video.map((c) => ({ ...c, trackType: 'video' })),
    ...plan.output.clips.audio.map((c) => ({ ...c, trackType: 'audio' })),
    ...plan.output.clips.subtitle.map((c) => ({ ...c, trackType: 'subtitle' })),
  ];

  if (allClips.length > 0) {
    lines.push('');
    lines.push('| 유형 | 클립 ID | 시작 | 끝 | 길이 |');
    lines.push('| --- | --- | ---: | ---: | ---: |');
    for (const clip of allClips) {
      lines.push(
        `| ${escapeCell(clip.trackType)} | ${escapeCell(clip.id ?? '-')} | ${clip.start} | ${clip.end} | ${clip.end - clip.start} |`,
      );
    }
  }

  lines.push('');
  lines.push('## 판정 사유');
  lines.push('');
  if (plan.issues.length === 0) {
    lines.push('- 없음 (통과)');
  } else {
    for (const issue of plan.issues) {
      const severityLabel = SEVERITY_LABELS[issue.severity] ?? issue.severity;
      let line = `- [${severityLabel}] \`${issue.code}\` — ${issue.message}`;
      if (issue.details) {
        line += `\n  - 상세: \`${JSON.stringify(issue.details)}\``;
      }
      lines.push(line);
    }
  }

  return lines.join('\n');
}
