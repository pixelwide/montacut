const VERDICT_LABEL = {
  pass: "통과 (pass)",
  warning: "경고 (warning)",
  error: "오류 (error)",
};

const STATUS_LABEL = {
  scheduled: "예약",
  done: "완료",
  cancelled: "취소",
  abandoned: "포기",
  blocked: "차단",
};

function esc(value) {
  return String(value ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ");
}

function fmtNum(value) {
  if (value === null || value === undefined) return "-";
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/**
 * 실행 계획을 사람이 읽는 마크다운 요약으로 변환한다.
 */
export function renderMarkdown(plan) {
  const lines = [];
  const s = plan.summary;

  lines.push("# 몬타컷 렌더 큐 실행 계획");
  lines.push("");
  lines.push(`- 판정: **${VERDICT_LABEL[plan.verdict] ?? plan.verdict}**`);
  lines.push(`- 기준 시각: ${s.now}`);
  lines.push(`- 동시 실행 슬롯: ${s.slots}`);
  lines.push(
    `- 작업: 전체 ${s.total} / 예약 ${s.scheduled} / 완료 ${s.done} / 취소 ${s.cancelled} / 포기 ${s.abandoned} / 차단 ${s.blocked}`,
  );
  lines.push(`- 예상 완료(경과): ${fmtNum(s.makespanSeconds)}초`);
  lines.push(`- 이슈: 오류 ${s.errors}건 / 경고 ${s.warnings}건`);
  lines.push("");

  lines.push("## 이슈");
  if (plan.issues.length === 0) {
    lines.push("");
    lines.push("이슈 없음.");
  } else {
    lines.push("");
    lines.push("| 심각도 | 코드 | 작업 | 사유 |");
    lines.push("| --- | --- | --- | --- |");
    for (const issue of plan.issues) {
      lines.push(
        `| ${esc(issue.severity)} | ${esc(issue.code)} | ${esc(issue.jobIds.join(", ") || "-")} | ${esc(issue.message)} |`,
      );
    }
  }
  lines.push("");

  lines.push("## 실행 순서");
  const scheduled = plan.jobs
    .filter((j) => j.status === "scheduled")
    .sort((a, b) => {
      if (a.startSeconds !== b.startSeconds) return a.startSeconds - b.startSeconds;
      if (a.slot !== b.slot) return a.slot - b.slot;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  if (scheduled.length === 0) {
    lines.push("");
    lines.push("예약된 작업 없음.");
  } else {
    lines.push("");
    lines.push("| 순서 | 작업 | 종류 | 슬롯 | 시작(초) | 종료(초) | 우선순위 | 승격 | 시도 |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    scheduled.forEach((job, index) => {
      lines.push(
        `| ${index + 1} | ${esc(job.id)} | ${esc(job.kind)} | ${job.slot} | ${fmtNum(job.startSeconds)} | ${fmtNum(job.endSeconds)} | ${fmtNum(job.priority)}→${fmtNum(job.effectivePriority)} | ${job.promoted ? "예" : "아니오"} | ${job.attempts} |`,
      );
    });
  }
  lines.push("");

  lines.push("## 작업 결과");
  lines.push("");
  lines.push("| 작업 | 상태 | 시작(초) | 종료(초) | 슬롯 | 사유 코드 |");
  lines.push("| --- | --- | --- | --- | --- | --- |");
  for (const job of plan.jobs) {
    lines.push(
      `| ${esc(job.id)} | ${STATUS_LABEL[job.status] ?? job.status} | ${fmtNum(job.startSeconds)} | ${fmtNum(job.endSeconds)} | ${job.slot === null ? "-" : job.slot} | ${esc(job.reasonCodes.join(", ") || "-")} |`,
    );
  }
  lines.push("");

  lines.push("## 의존성 위상 순서");
  lines.push("");
  lines.push(plan.dependencyOrder.length > 0 ? plan.dependencyOrder.join(" → ") : "순서 없음");
  lines.push("");

  lines.push("## 적용 옵션");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(plan.options, null, 2));
  lines.push("```");
  lines.push("");

  return lines.join("\n");
}

export function renderJson(plan) {
  return `${JSON.stringify(plan, null, 2)}\n`;
}
