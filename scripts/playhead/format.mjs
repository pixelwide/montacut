// 판정 결과를 마크다운 요약으로 변환한다.

const STATUS_KO = {
  pass: "통과",
  warning: "경고",
  error: "오류"
};

const SEVERITY_KO = {
  pass: "통과",
  warning: "경고",
  error: "오류"
};

function escapeCell(value) {
  if (value === null || value === undefined) return "-";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function formatNumber(value, digits = 3) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "-";
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(digits)));
}

function formatDetail(detail) {
  if (detail === undefined) return "-";
  if (typeof detail === "object" && detail !== null) {
    return Object.entries(detail)
      .map(([key, value]) => `${key}=${typeof value === "object" ? JSON.stringify(value) : String(value)}`)
      .join(", ");
  }
  return String(detail);
}

export function toMarkdown(result) {
  const lines = [];
  const title = result.title || result.id || "판정 결과";
  const statusKo = STATUS_KO[result.status] || result.status;

  lines.push(`# ${title} — 판정 요약`);
  lines.push("");
  lines.push(`- 판정: **${statusKo}** (\`${result.status}\`)`);
  if (result.id) lines.push(`- ID: \`${result.id}\``);
  lines.push(
    `- 집계: 오류 ${result.summary.error} · 경고 ${result.summary.warning} · 통과 ${result.summary.pass} (총 ${result.summary.total})`
  );
  lines.push("");

  if (result.timeline) {
    lines.push("## 타임라인");
    lines.push("");
    lines.push(
      `- 총 길이: ${result.timeline.totalFrames ?? "-"}프레임, fps: ${result.timeline.fps ?? "-"}, 클립: ${result.timeline.clips ? result.timeline.clips.length : 0}개`
    );
    lines.push(
      `- 인/아웃: ${result.range?.in ?? "-"} ~ ${result.range?.out ?? "-"} (유효: ${result.range?.valid ? "예" : "아니오"})`
    );
    lines.push(
      `- 루프: ${result.loop?.enabled ? "켜짐" : "꺼짐"}${result.loop?.enabled ? ` (${result.loop?.in ?? "-"} ~ ${result.loop?.out ?? "-"})` : ""}`
    );
    lines.push(
      `- 플레이헤드: ${result.playhead?.frame ?? "-"}, 속도: ${result.speed?.value ?? "-"} (${result.speed?.direction ?? "-"})`
    );
    lines.push("");
  }

  lines.push("## 판정 항목");
  lines.push("");
  lines.push("| 심각도 | 코드 | 사유 | 상세 |");
  lines.push("| --- | --- | --- | --- |");
  for (const f of result.findings) {
    lines.push(
      `| ${SEVERITY_KO[f.severity] || f.severity} | \`${f.code}\` | ${escapeCell(f.message)} | ${escapeCell(formatDetail(f.detail))} |`
    );
  }
  lines.push("");

  const next = result.computed?.nextFrame;
  if (next) {
    lines.push("## 다음 프레임");
    lines.push("");
    lines.push("| 항목 | 값 |");
    lines.push("| --- | --- |");
    lines.push(`| 시작 프레임 | ${formatNumber(next.startFrame)} |`);
    lines.push(`| 원시 프레임 | ${formatNumber(next.rawFrame)} |`);
    lines.push(`| 스냅 프레임 | ${formatNumber(next.snappedFrame)} |`);
    lines.push(`| 최종 프레임 | ${formatNumber(next.finalFrame)} |`);
    lines.push(`| 방향 | ${next.direction ?? "-"} |`);
    lines.push(
      `| 랩어라운드 | ${next.loopWrapped ? `예 (${next.wrapDirection})` : "아니오"} |`
    );
    lines.push(`| 경계 클램프 | ${next.clamped ? "예" : "아니오"} |`);
    lines.push(
      `| 스냅 오차 | ${formatNumber(next.snapErrorFrames)}프레임 / ${formatNumber(next.snapErrorMs)}ms (허용 ${formatNumber(next.snapToleranceFrames)}프레임) |`
    );
    lines.push("");
  }

  const step = result.computed?.step;
  if (step && !step.skipped) {
    lines.push("## 프레임 스텝");
    lines.push("");
    if (step.invalid) {
      lines.push(`- 요청값 \`${step.requestFrames}\`이(가) 정수가 아닙니다.`);
    } else {
      lines.push("| 항목 | 값 |");
      lines.push("| --- | --- |");
      lines.push(`| 요청 프레임 | ${formatNumber(step.requestFrames)} |`);
      lines.push(`| 시작 프레임 | ${formatNumber(step.startFrame)} |`);
      lines.push(`| 최종 프레임 | ${formatNumber(step.finalFrame)} |`);
      lines.push(`| 랩어라운드 | ${step.loopWrapped ? `예 (${step.wrapDirection})` : "아니오"} |`);
      lines.push(`| 경계 클램프 | ${step.clamped ? "예" : "아니오"} |`);
      lines.push(`| 스냅 오차 | ${formatNumber(step.snapErrorFrames)}프레임 |`);
      lines.push("");
    }
  }

  if (result.computed?.state) {
    const st = result.computed.state;
    lines.push("## 상태 전이");
    lines.push("");
    lines.push(
      `- 현재: \`${st.current ?? "-"}\` → 요청: \`${st.requested ?? "-"}\` → 다음: \`${st.next ?? "-"}\` (변경: ${st.changed ? "예" : "아니오"})`
    );
    lines.push("");
  }

  const clipEvents = (result.events || []).filter((e) => e.type === "clip-boundary");
  lines.push("## 클립 경계 통과 이벤트");
  lines.push("");
  if (clipEvents.length === 0) {
    lines.push("- 없음");
  } else {
    lines.push("| 출처 | 프레임 | 클립 | 경계 | 방향 |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const e of clipEvents) {
      lines.push(
        `| ${e.source} | ${formatNumber(e.frame)} | \`${e.clipId}\` | ${e.edge === "start" ? "시작" : "종료"} | ${e.direction === "forward" ? "정방향" : "역방향"} |`
      );
    }
  }
  lines.push("");

  const otherEvents = (result.events || []).filter((e) => e.type !== "clip-boundary");
  if (otherEvents.length > 0) {
    lines.push("## 기타 이벤트");
    lines.push("");
    for (const e of otherEvents) {
      lines.push(`- \`${e.type}\` (${e.source}): ${formatNumber(e.from)} → ${formatNumber(e.to)}${e.direction ? `, ${e.direction}` : ""}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}
