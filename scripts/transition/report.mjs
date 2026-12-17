const SEVERITY_LABEL = Object.freeze({
  error: "오류",
  warning: "경고",
  pass: "통과",
});

const STATUS_LABEL = Object.freeze({
  error: "오류",
  warning: "경고",
  pass: "통과",
});

function escapeCell(value) {
  return String(value ?? "")
    .replaceAll("\\", "\\\\")
    .replaceAll("|", "\\|")
    .replaceAll("\n", " ");
}

export function formatJson(result) {
  return JSON.stringify(result, null, 2);
}

export function formatMarkdown(result) {
  const lines = [];
  const summary = result.summary ?? {};
  const tolerance = result.options?.tolerance ?? {};

  lines.push("# 몬타컷 페이드·크로스페이드 정합 검사 요약");
  lines.push("");
  lines.push(`- 전체 상태: **${STATUS_LABEL[result.status] ?? result.status}** (\`${result.status}\`)`);
  lines.push(
    `- 판정 집계: 오류 ${summary.errors ?? 0} · 경고 ${summary.warnings ?? 0} · 통과 ${summary.passes ?? 0}`,
  );
  lines.push(
    `- 대상: 클립 ${summary.clipCount ?? 0}개 · 크로스페이드 ${summary.crossfadeCount ?? 0}개`,
  );
  lines.push(
    `- 허용오차: equal-power ${tolerance.equalPower ?? "-"} · equal-gain ${tolerance.equalGain ?? "-"}`,
  );
  lines.push("");

  lines.push("## 판정 목록");
  lines.push("");
  if (!Array.isArray(result.findings) || result.findings.length === 0) {
    lines.push("검사 결과가 없습니다.");
  } else {
    lines.push("| 심각도 | 사유 코드 | 대상 | 설명 |");
    lines.push("| --- | --- | --- | --- |");
    for (const finding of result.findings) {
      const severity = SEVERITY_LABEL[finding.severity] ?? finding.severity;
      const target = `${finding.targetType}:${finding.targetId}`;
      lines.push(
        `| ${escapeCell(severity)} | ${escapeCell(finding.code)} | ${escapeCell(target)} | ${escapeCell(finding.message)} |`,
      );
    }
  }
  lines.push("");

  lines.push("## 클립 상태");
  lines.push("");
  if (!Array.isArray(result.clips) || result.clips.length === 0) {
    lines.push("클립이 없습니다.");
  } else {
    lines.push("| 클립 ID | 트랙 | 상태 | 클립 길이(샘플) |");
    lines.push("| --- | --- | --- | --- |");
    for (const clip of result.clips) {
      lines.push(
        `| ${escapeCell(clip.id)} | ${escapeCell(clip.track ?? "-")} | ${escapeCell(STATUS_LABEL[clip.status] ?? clip.status)} | ${escapeCell(clip.clipLengthSamples ?? "-")} |`,
      );
    }
  }
  lines.push("");

  lines.push("## 크로스페이드 상태");
  lines.push("");
  if (!Array.isArray(result.crossfades) || result.crossfades.length === 0) {
    lines.push("크로스페이드가 없습니다.");
  } else {
    lines.push("| 크로스페이드 ID | 나가는 클립 | 들어오는 클립 | 곡선 | 상태 |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const xf of result.crossfades) {
      lines.push(
        `| ${escapeCell(xf.id)} | ${escapeCell(xf.fromClipId ?? "-")} | ${escapeCell(xf.toClipId ?? "-")} | ${escapeCell(xf.curve ?? "-")} | ${escapeCell(STATUS_LABEL[xf.status] ?? xf.status)} |`,
      );
    }
  }
  lines.push("");

  return lines.join("\n");
}
