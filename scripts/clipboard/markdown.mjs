// 평가 결과를 마크다운 요약으로 변환한다.

const STATUS_LABEL = {
  pass: '통과',
  warning: '경고',
  error: '오류',
};

function cell(value) {
  const text = value == null || value === '' ? '-' : String(value);
  return text.replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function issueLines(issues) {
  if (!issues || issues.length === 0) return ['- 없음'];
  return issues.map((item) => `- \`${item.code}\` — ${item.message}`);
}

export function formatMarkdown(result) {
  const statusLabel = STATUS_LABEL[result.status] ?? result.status;
  const lines = [];
  lines.push('# 몬타컷 타임라인 복사·붙여넣기 정합 검사 결과');
  lines.push('');
  lines.push(`- 상태: **${statusLabel}** (\`${result.status}\`)`);
  lines.push(`- 판정 코드: \`${result.reasonCode}\` — ${result.message}`);
  lines.push(`- 적용 여부: ${result.applied ? '예' : '아니오'}`);
  lines.push(`- 모드: \`${result.operation?.mode ?? '없음'}\``);
  lines.push(`- 대상 프레임: ${cell(result.operation?.targetFrame)}`);
  lines.push(`- 트랙 오프셋: ${cell(result.operation?.trackOffset)}`);
  lines.push(`- 앵커 이동량(delta): ${cell(result.operation?.delta)}`);
  lines.push('');

  lines.push(`## 오류 (${result.errors.length})`);
  lines.push(...issueLines(result.errors));
  lines.push('');
  lines.push(`## 경고 (${result.warnings.length})`);
  lines.push(...issueLines(result.warnings));
  lines.push('');

  lines.push('## 검사 요약');
  lines.push('');
  const checks = result.checks;
  lines.push(
    `- 클립보드: 빈 페이로드=${checks.clipboard.empty ? '예' : '아니오'}, 만료=${checks.clipboard.expired ? '예' : '아니오'}, 클립 ${checks.clipboard.clipsCount}개`,
  );
  lines.push(
    `- 겹침: ${checks.overlap.ok ? '없음' : `${checks.overlap.pairs.length}건`}`,
  );
  lines.push(
    `- 잠긴 트랙 침범: ${checks.lockedTracks.hits.length}건 / 잠긴 클립 변경: ${checks.lockedClips.hits.length}건`,
  );
  lines.push(
    `- 음수 프레임: ${checks.negativeFrames.hits.length}건 / 소스 구간 역전: ${checks.sourceRange.hits.length}건`,
  );
  lines.push(
    `- 그룹: 보존 ${checks.groups.preserved.length}개, 깨짐 ${checks.groups.broken.length}개, 합쳐짐 ${checks.groups.merged.length}개`,
  );
  lines.push(
    `- ID 충돌: ${checks.ids.collisions.length}건 / 생성 ID: ${checks.ids.generated.length}개`,
  );
  if (checks.overlap.pairs.length > 0) {
    for (const pair of checks.overlap.pairs) {
      lines.push(
        `  - 겹침 \`${pair.trackId}\`: \`${pair.a}\` ↔ \`${pair.b}\` [${pair.overlapStart},${pair.overlapEnd})`,
      );
    }
  }
  if (checks.groups.broken.length > 0) {
    for (const broken of checks.groups.broken) {
      lines.push(
        `  - 그룹 깨짐 \`${broken.groupId}\`: ${broken.reason} (${broken.details.join('; ')})`,
      );
    }
  }
  lines.push('');

  lines.push(`## 덮어쓰기 영향 (${checks.overwrite.affected.length})`);
  lines.push('');
  if (checks.overwrite.affected.length === 0) {
    lines.push('- 없음');
  } else {
    lines.push('| 클립 | 트랙 | 동작 | 분할 필요 | 남은 구간 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const entry of checks.overwrite.affected) {
      const segments = entry.remainingSegments
        .map((seg) => `${seg.clipId}:[${seg.start},${seg.end})`)
        .join(', ');
      lines.push(
        `| ${cell(entry.clipId)} | ${cell(entry.trackId)} | ${cell(entry.action)} | ${entry.splitNeeded ? '예' : '아니오'} | ${cell(segments)} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 삽입 리플 이동');
  lines.push('');
  if (checks.ripple.span == null) {
    lines.push('- 해당 없음');
  } else {
    lines.push(`- 삽입 구간: [${checks.ripple.insertionStart},${checks.ripple.insertionEnd})`);
    lines.push(`- 이동량(span): ${checks.ripple.span}`);
    lines.push(`- 이동량 정합: ${checks.ripple.shiftConsistent ? '예' : '아니오'}`);
    if (checks.ripple.shifted.length === 0) {
      lines.push('- 이동된 클립 없음');
    } else {
      lines.push('');
      lines.push('| 클립 | 트랙 | 이동 전 | 이동 후 | 이동량 |');
      lines.push('| --- | --- | --- | --- | ---: |');
      for (const entry of checks.ripple.shifted) {
        lines.push(
          `| ${cell(entry.clipId)} | ${cell(entry.trackId)} | [${entry.fromStart},${entry.fromEnd}) | [${entry.toStart},${entry.toEnd}) | ${entry.delta} |`,
        );
      }
    }
  }
  lines.push('');

  lines.push(`## 붙여넣은 클립 (${result.pasted.length})`);
  lines.push('');
  if (result.pasted.length === 0) {
    lines.push('- 없음');
  } else {
    lines.push('| ID | 원본 ID | 트랙 | 시작 | 종료 | 소스 in | 소스 out | 그룹 | 잠금 |');
    lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |');
    for (const clip of result.pasted) {
      lines.push(
        `| ${cell(clip.id)} | ${cell(clip.sourceId)} | ${cell(clip.trackId)} | ${cell(clip.start)} | ${cell(clip.end)} | ${cell(clip.sourceIn)} | ${cell(clip.sourceOut)} | ${cell(clip.groupId)} | ${clip.locked ? '예' : '아니오'} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 타임라인 요약');
  lines.push('');
  lines.push('| 구분 | 클립 수 | 트랙 수 | 그룹 수 |');
  lines.push('| --- | ---: | ---: | ---: |');
  lines.push(
    `| 적용 전 | ${result.before.clipCount} | ${result.before.trackCount} | ${result.before.groupCount} |`,
  );
  lines.push(
    `| 적용 후 | ${result.after.clipCount} | ${result.after.trackCount} | ${result.after.groupCount} |`,
  );
  lines.push('');

  lines.push('## 적용 후 클립');
  lines.push('');
  if (result.after.clips.length === 0) {
    lines.push('- 없음');
  } else {
    lines.push('| ID | 트랙 | 시작 | 종료 | 길이 | 소스 in | 소스 out | 그룹 | 잠금 |');
    lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |');
    for (const clip of result.after.clips) {
      lines.push(
        `| ${cell(clip.id)} | ${cell(clip.trackId)} | ${cell(clip.start)} | ${cell(clip.end)} | ${cell(clip.duration)} | ${cell(clip.sourceIn)} | ${cell(clip.sourceOut)} | ${cell(clip.groupId)} | ${clip.locked ? '예' : '아니오'} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 그룹');
  lines.push('');
  if (result.after.groups.length === 0) {
    lines.push('- 없음');
  } else {
    lines.push('| 그룹 | 구성원 |');
    lines.push('| --- | --- |');
    for (const group of result.after.groups) {
      lines.push(`| ${cell(group.id)} | ${cell(group.clipIds.join(', ') || '없음')} |`);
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
