// 연산 시퀀스 실행 엔진과 JSON/마크다운 출력 포매터.

import { CODES, statusFromReasons, statusLabel } from "./codes.mjs";
import { applyOperation } from "./operations.mjs";
import {
  buildTimeline,
  computeGroupStates,
  orderSelection,
  validateInput,
} from "./timeline.mjs";

function emptySummary(extra = {}) {
  return {
    operationCount: 0,
    pass: 0,
    warning: 0,
    error: 0,
    inputErrorCount: 0,
    finalSelection: [],
    finalAnchor: null,
    finalGroups: {},
    ...extra,
  };
}

function formatGroupsCompact(groups) {
  const entries = Object.entries(groups);
  if (entries.length === 0) return "없음";
  return entries
    .map(([groupId, info]) => `${groupId}:${info.state}(${info.selected}/${info.total})`)
    .join(", ");
}

export function runSequence(input) {
  const validation = validateInput(input);

  if (validation.errors.length > 0) {
    return {
      ok: false,
      status: "error",
      lockedPolicy: validation.lockedPolicy,
      trackOrder: [],
      inputErrors: validation.errors,
      operations: [],
      snapshots: [],
      summary: emptySummary({ inputErrorCount: validation.errors.length }),
    };
  }

  const { clips, operations, lockedPolicy } = validation;
  const timeline = buildTimeline(clips);

  let selection = new Set();
  let anchor = null;

  const operationResults = [];
  const snapshots = [];
  let passCount = 0;
  let warningCount = 0;
  let errorCount = 0;

  for (let index = 0; index < operations.length; index += 1) {
    const op = operations[index];
    const previousSelection = selection;
    const result = applyOperation({ selection, anchor }, op, timeline, lockedPolicy);
    const status = statusFromReasons(result.reasons);

    const previousOrdered = orderSelection(timeline, previousSelection);
    const nextOrdered = orderSelection(timeline, result.nextSelection);
    const added = nextOrdered.filter((id) => !previousSelection.has(id));
    const removed = previousOrdered.filter((id) => !result.nextSelection.has(id));

    selection = result.nextSelection;
    anchor = result.nextAnchor;

    if (status === "pass") passCount += 1;
    else if (status === "warning") warningCount += 1;
    else errorCount += 1;

    const groupStates = computeGroupStates(timeline, selection);
    const codes = result.reasons.map((item) => item.code);
    const type =
      op !== null && typeof op === "object" && typeof op.type === "string" ? op.type : null;

    const snapshot = {
      index,
      type,
      status,
      codes,
      selection: nextOrdered,
      anchor,
      groups: groupStates,
    };

    const record = {
      index,
      type,
      op,
      status,
      reasons: result.reasons,
      codes,
      selection: nextOrdered,
      anchor,
      added,
      removed,
      lockedExcluded: result.meta.lockedExcluded ?? [],
      lockedIncluded: result.meta.lockedIncluded ?? [],
      groupStates,
      meta: result.meta,
      snapshot,
    };

    operationResults.push(record);
    snapshots.push(snapshot);
  }

  let status = "pass";
  if (errorCount > 0) status = "error";
  else if (warningCount > 0) status = "warning";

  const finalSelection = orderSelection(timeline, selection);
  const finalGroups = computeGroupStates(timeline, selection);

  return {
    ok: status !== "error",
    status,
    lockedPolicy,
    trackOrder: [...timeline.trackOrder],
    inputErrors: [],
    operations: operationResults,
    snapshots,
    summary: {
      operationCount: operations.length,
      pass: passCount,
      warning: warningCount,
      error: errorCount,
      inputErrorCount: 0,
      finalSelection,
      finalAnchor: anchor,
      finalGroups,
    },
  };
}

export function formatJson(result) {
  return `${JSON.stringify(result, null, 2)}\n`;
}

function escapeCell(value) {
  return String(value).replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function formatSelection(selection) {
  return selection.length === 0 ? "(없음)" : selection.join(", ");
}

function formatOpLabel(op) {
  if (!op || typeof op !== "object") return "(잘못된 연산)";
  const type = typeof op.type === "string" ? op.type : "(type 없음)";
  if (type === "single" || type === "toggle") return `${type}(${op.id ?? "?"})`;
  if (type === "range") return `range(→${op.targetId ?? "?"})`;
  if (type === "trackAll") return `trackAll(${op.track ?? "?"})`;
  if (type === "groupExpand") return `groupExpand(${op.groupId ?? "?"})`;
  return type;
}

export function formatMarkdown(result) {
  const lines = [];
  lines.push("# 몬타컷 타임라인 선택 집합 정합 검사 결과");
  lines.push("");
  lines.push(`- 전체 상태: **${statusLabel(result.status)}** (\`${result.status}\`)`);
  lines.push(`- 잠금 정책: \`${result.lockedPolicy}\``);
  lines.push(`- 트랙 순서: ${result.trackOrder.length > 0 ? result.trackOrder.join(" → ") : "(없음)"}`);
  lines.push(
    `- 연산 수: ${result.summary.operationCount} (통과 ${result.summary.pass}, 경고 ${result.summary.warning}, 오류 ${result.summary.error})`,
  );
  lines.push(
    `- 최종 선택: ${formatSelection(result.summary.finalSelection)} / 최종 앵커: ${result.summary.finalAnchor ?? "(없음)"}`,
  );
  lines.push(`- 최종 그룹 상태: ${formatGroupsCompact(result.summary.finalGroups)}`);
  lines.push("");

  if (result.inputErrors.length > 0) {
    lines.push("## 입력 오류");
    lines.push("");
    for (const err of result.inputErrors) {
      lines.push(`- [오류] \`${err.code}\` — ${err.message}`);
    }
    lines.push("");
    return `${lines.join("\n")}\n`;
  }

  lines.push("## 연산별 요약");
  lines.push("");
  lines.push("| # | 연산 | 상태 | 사유 코드 | 선택 집합 | 앵커 | 그룹 상태 |");
  lines.push("|---:|---|---|---|---|---|---|");
  for (const op of result.operations) {
    const codes = op.codes.map((code) => `\`${code}\``).join(", ");
    lines.push(
      `| ${op.index} | ${escapeCell(formatOpLabel(op.op))} | ${statusLabel(op.status)} | ${escapeCell(codes)} | ${escapeCell(formatSelection(op.selection))} | ${escapeCell(op.anchor ?? "(없음)")} | ${escapeCell(formatGroupsCompact(op.groupStates))} |`,
    );
  }
  lines.push("");

  lines.push("## 연산별 판정 상세");
  lines.push("");
  if (result.operations.length === 0) {
    lines.push("연산이 없습니다.");
    lines.push("");
  }
  for (const op of result.operations) {
    lines.push(`### ${op.index}. ${formatOpLabel(op.op)} — ${statusLabel(op.status)} (\`${op.status}\`)`);
    lines.push("");
    for (const item of op.reasons) {
      lines.push(`- [${statusLabel(item.severity)}] \`${item.code}\` — ${item.message}`);
    }
    lines.push(`- 선택 집합: ${formatSelection(op.selection)}`);
    lines.push(`- 앵커: ${op.anchor ?? "(없음)"}`);
    lines.push(`- 추가됨: ${formatSelection(op.added)}`);
    lines.push(`- 제거됨: ${formatSelection(op.removed)}`);
    lines.push(`- 그룹 상태: ${formatGroupsCompact(op.groupStates)}`);
    lines.push("");
    lines.push("```json");
    lines.push(JSON.stringify(op.snapshot, null, 2));
    lines.push("```");
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

export const OUTPUT_CODES = CODES;
