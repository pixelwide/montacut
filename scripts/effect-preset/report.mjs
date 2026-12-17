// 판정 결과 JSON·마크다운 요약 포매터

const SEVERITY_LABEL = Object.freeze({
  error: "오류",
  warning: "경고",
  pass: "통과"
});

const VERDICT_LABEL = Object.freeze({
  error: "오류",
  warning: "경고",
  pass: "통과"
});

function safeNumberReplacer(_key, value) {
  if (typeof value === "number" && !Number.isFinite(value)) {
    if (Number.isNaN(value)) return "NaN";
    return value > 0 ? "Infinity" : "-Infinity";
  }
  return value;
}

export function formatJson(result) {
  return `${JSON.stringify(result, safeNumberReplacer, 2)}\n`;
}

function displayValue(value) {
  if (value === undefined) return "";
  if (value === null) return "null";
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (value === Number.POSITIVE_INFINITY) return "Infinity";
    if (value === Number.NEGATIVE_INFINITY) return "-Infinity";
    return String(value);
  }
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value, safeNumberReplacer);
  } catch {
    return String(value);
  }
}

function escapeCell(value) {
  return displayValue(value)
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ");
}

function codeCell(value) {
  const text = escapeCell(value);
  return text === "" ? "" : `\`${text.replace(/`/g, "'")}\``;
}

function paramsCell(params) {
  const keys = Object.keys(params ?? {});
  if (keys.length === 0) return "(없음)";
  return keys.map((key) => `${key}=${escapeCell(params[key])}`).join(", ");
}

function changesDescription(change) {
  if (!change) return "";
  if (change.action === "rename") {
    return `\`${change.fromParam}\` → \`${change.param}\` (${change.source})`;
  }
  if (change.action === "preserve") {
    return `기존 값 ${displayValue(change.existing)} 보존 (프리셋 기본값 ${displayValue(change.presetDefault)})`;
  }
  if (change.action === "clamp") {
    return `${displayValue(change.from)} → ${displayValue(change.to)} (autoClamp)`;
  }
  if (change.action === "discard") {
    return `${displayValue(change.from)} → ${displayValue(change.to)} (교체)`;
  }
  return `${displayValue(change.from)} → ${displayValue(change.to)} (${change.source ?? change.action})`;
}

export function formatMarkdown(result) {
  const lines = [];
  const title = result.title ?? result.id ?? "(제목 없음)";
  lines.push(`# 이펙트 프리셋 정합 검사 결과 — ${title}`);
  lines.push("");
  lines.push(`- 판정: **${VERDICT_LABEL[result.verdict] ?? result.verdict}** (\`${result.verdict}\`)`);
  lines.push(
    `- 프리셋: ${codeCell(result.preset?.id ?? "(없음)")} @ ${codeCell(result.preset?.version ?? "(없음)")} (이펙트 ${codeCell(result.preset?.effect ?? "(없음)")})`
  );
  lines.push(
    `- 클립: ${codeCell(result.clip?.id ?? "(없음)")} (종류 ${codeCell(result.clip?.kind ?? "(없음)")}, 길이 ${displayValue(result.clip?.durationMs)}ms)`
  );
  lines.push(`- 적용 모드: ${codeCell(result.mode ?? "(없음)")}`);
  lines.push(
    `- 이펙트 스택: ${result.clip?.effectCountBefore ?? 0}개 → ${result.clip?.effectCountAfter ?? 0}개`
  );
  lines.push("");

  lines.push("## 요약");
  lines.push("");
  lines.push("| 구분 | 건수 |");
  lines.push("| --- | --- |");
  lines.push(`| 오류 | ${result.summary?.error ?? 0} |`);
  lines.push(`| 경고 | ${result.summary?.warning ?? 0} |`);
  lines.push(`| 통과 | ${result.summary?.pass ?? 0} |`);
  lines.push(`| 합계 | ${result.summary?.total ?? 0} |`);
  lines.push("");

  lines.push("## 판정 목록");
  lines.push("");
  const findings = Array.isArray(result.findings) ? result.findings : [];
  if (findings.length === 0) {
    lines.push("판정 항목이 없습니다.");
  } else {
    lines.push("| 심각도 | 사유 코드 | 파라미터 | 사유 |");
    lines.push("| --- | --- | --- | --- |");
    for (const item of findings) {
      const severity = `${SEVERITY_LABEL[item.severity] ?? item.severity} (\`${item.severity}\`)`;
      lines.push(
        `| ${escapeCell(severity)} | ${codeCell(item.code)} | ${item.param === undefined ? "" : codeCell(item.param)} | ${escapeCell(item.message)} |`
      );
    }
  }
  lines.push("");

  lines.push("## 클램프 제안");
  lines.push("");
  const suggestionKeys = Object.keys(result.clampSuggestions ?? {});
  if (suggestionKeys.length === 0) {
    lines.push("클램프 제안값이 없습니다.");
  } else {
    lines.push("| 파라미터 | 입력값 | 최소 | 최대 | 제안값 |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const key of suggestionKeys) {
      const findingItem = findings.find(
        (f) => f.param === key && f.detail && Object.prototype.hasOwnProperty.call(f.detail, "clampSuggestion")
      );
      const detail = findingItem?.detail ?? {};
      lines.push(
        `| ${codeCell(key)} | ${escapeCell(detail.value ?? "")} | ${escapeCell(detail.min ?? "")} | ${escapeCell(detail.max ?? "")} | ${escapeCell(result.clampSuggestions[key])} |`
      );
    }
  }
  lines.push("");

  lines.push("## 최종 파라미터");
  lines.push("");
  if (!result.applied) {
    lines.push("적용 결과가 없습니다.");
  } else {
    const paramKeys = Object.keys(result.applied.params ?? {});
    if (paramKeys.length === 0) {
      lines.push("파라미터가 없습니다.");
    } else {
      lines.push("| 파라미터 | 값 | 출처 | 변경 |");
      lines.push("| --- | --- | --- | --- |");
      for (const key of paramKeys) {
        const source = result.applied.provenance?.[key] ?? "";
        const isClamped = Object.prototype.hasOwnProperty.call(result.applied.clamped ?? {}, key);
        lines.push(
          `| ${codeCell(key)} | ${escapeCell(result.applied.params[key])} | ${escapeCell(source)} | ${isClamped ? "클램프 적용" : ""} |`
        );
      }
    }
    lines.push("");
    lines.push(`- 적용된 이펙트 ID: ${codeCell(result.applied.effectId ?? "(없음)")}`);
    lines.push(`- 이펙트 종류: ${codeCell(result.applied.effect ?? "(없음)")}`);
  }
  lines.push("");

  const changes = result.applied?.changes ?? [];
  lines.push("## 변경 기록");
  lines.push("");
  if (changes.length === 0) {
    lines.push("변경 기록이 없습니다.");
  } else {
    lines.push("| 파라미터 | 동작 | 내용 |");
    lines.push("| --- | --- | --- |");
    for (const change of changes) {
      lines.push(
        `| ${codeCell(change.param ?? "")} | ${escapeCell(change.action)} | ${escapeCell(changesDescription(change))} |`
      );
    }
  }
  lines.push("");

  lines.push("## 이펙트 스택");
  lines.push("");
  lines.push(`- 적용 전: ${formatStack(result.stackBefore)}`);
  lines.push(`- 적용 후: ${formatStack(result.stackAfter)}`);
  lines.push("");
  lines.push("---");
  lines.push("");
  lines.push("> 합성 데이터 기준 제안 결과이며 검수 후 반영됩니다.");
  lines.push("");

  return lines.join("\n");
}

function formatStack(stack) {
  if (!Array.isArray(stack) || stack.length === 0) return "(비어 있음)";
  return stack
    .map((effect) => {
      const id = effect.id ?? "(id 없음)";
      return `${id}:${effect.effect}[${paramsCell(effect.params)}]`;
    })
    .join(" / ");
}
