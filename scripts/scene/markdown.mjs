function fmtSec(value) {
  return `${Number(value).toFixed(2)}s`;
}

function escapeCell(text) {
  return String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

const STATUS_KO = Object.freeze({
  accepted: '수용',
  merged: '병합',
  rejected: '제외',
});

const KIND_KO = Object.freeze({
  hard_cut: '하드 컷',
  transition: '전환',
  forced_split: '강제 분할',
});

/**
 * 분석 결과를 검수용 마크다운 요약으로 렌더링한다.
 */
export function renderMarkdown(result) {
  if (!result || typeof result !== 'object') {
    throw new TypeError('result 객체가 필요합니다.');
  }
  const lines = [];
  lines.push(`# 몬타컷 장면 분할 계획: ${result.title ?? result.id ?? '무제'}`);
  lines.push('');
  if (result.id) lines.push(`- 샘플 ID: \`${result.id}\``);
  if (result.description) lines.push(`- 설명: ${result.description}`);
  lines.push(`- 전체 길이: ${fmtSec(result.duration)}`);
  lines.push(`- 프레임 수: ${result.stats.frameCount}개`);
  lines.push(
    `- 설정: 최소 장면 ${result.settings.minSceneSec}s / 최대 장면 ${result.settings.maxSceneSec}s / 민감도 ${result.settings.sensitivity}`,
  );
  lines.push(
    `- 임계값: 컷 ${result.thresholds.cut} / 약한 피크 ${result.thresholds.weak}`,
  );
  lines.push(
    `- 요약: 장면 ${result.stats.sceneCount}개, 최종 컷 ${result.stats.finalCutCount}개, 전환 ${result.stats.transitionCount}개, 무음 구간 ${result.stats.silenceRegionCount}개`,
  );
  lines.push('');

  lines.push('## 장면 목록');
  lines.push('');
  lines.push('| # | 시작 | 끝 | 길이 | 대표 프레임 | 신뢰도 | 사유 코드 |');
  lines.push('|---:|---:|---:|---:|---|---:|---|');
  for (const scene of result.scenes) {
    const rep = scene.representativeFrame;
    const repText = `#${rep.index} @ ${fmtSec(rep.t)} (얼굴 ${rep.face ? 'O' : 'X'}, 객체 ${rep.object ? 'O' : 'X'})`;
    const reasonText =
      scene.reasons.length > 0
        ? scene.reasons
            .map((r) => `${r.code}(${r.label})`)
            .join('; ')
        : '-';
    lines.push(
      `| ${scene.index + 1} | ${fmtSec(scene.start)} | ${fmtSec(scene.end)} | ${fmtSec(scene.duration)} | ${escapeCell(repText)} | ${scene.confidence.toFixed(3)} | ${escapeCell(reasonText)} |`,
    );
  }
  lines.push('');

  lines.push('## 컷 후보');
  lines.push('');
  if (result.candidates.length === 0) {
    lines.push('- 컷 후보가 없습니다.');
  } else {
    lines.push('| 시각 | 프레임 | 점수 | 신뢰도 | 상태 | 유형 | 사유 코드 |');
    lines.push('|---:|---:|---:|---:|---|---|---|');
    for (const cand of result.candidates) {
      const reasonText = cand.reasons
        .map((r) => `${r.code}(${r.label})`)
        .join('; ');
      lines.push(
        `| ${fmtSec(cand.t)} | #${cand.frameIndex} | ${cand.score.toFixed(3)} | ${cand.confidence.toFixed(3)} | ${STATUS_KO[cand.status] ?? cand.status} | ${KIND_KO[cand.kind] ?? cand.kind} | ${escapeCell(reasonText)} |`,
      );
    }
  }
  lines.push('');

  const uniqueReasons = new Map();
  for (const cand of result.candidates) {
    for (const r of cand.reasons) {
      if (!uniqueReasons.has(r.code)) uniqueReasons.set(r.code, r);
    }
  }
  for (const scene of result.scenes) {
    for (const r of scene.reasons) {
      if (!uniqueReasons.has(r.code)) uniqueReasons.set(r.code, r);
    }
  }
  lines.push('## 사유 코드 설명');
  lines.push('');
  if (uniqueReasons.size === 0) {
    lines.push('- 해당 사유 코드가 없습니다.');
  } else {
    for (const [code, r] of uniqueReasons) {
      lines.push(`- \`${code}\` (${r.label}): ${r.detail}`);
    }
  }
  lines.push('');

  lines.push('## 경고');
  lines.push('');
  if (result.warnings.length === 0) {
    lines.push('- 경고 없음');
  } else {
    for (const w of result.warnings) {
      lines.push(`- **${w.label}** (\`${w.code}\`, ${w.severity}): ${w.detail}`);
    }
  }
  lines.push('');

  lines.push('## 통계');
  lines.push('');
  lines.push(`- 초기 수용 컷 후보: ${result.stats.initialAcceptedCount}개`);
  lines.push(`- 근접 컷 병합: ${result.stats.closeMergedCount}건`);
  lines.push(`- 최소 길이 미만 장면 병합: ${result.stats.shortMergedCount}건`);
  lines.push(`- 최대 길이 초과 강제 분할: ${result.stats.forcedSplitCount}건`);
  lines.push(`- 과분할 여부: ${result.stats.oversegmented ? '예' : '아니오'}`);
  lines.push('');

  return lines.join('\n');
}
