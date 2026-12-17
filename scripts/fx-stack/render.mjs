function escapeCell(value) {
  if (value === undefined || value === null) return "-";
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

function formatTarget(target) {
  if (!target || typeof target !== "object") return "-";
  const parts = [];
  if (target.clipId !== undefined) parts.push(`클립 ${target.clipId}`);
  if (target.adjustmentLayerId !== undefined) parts.push(`조정레이어 ${target.adjustmentLayerId}`);
  if (target.effectIds && target.effectIds.length > 0) {
    parts.push(`효과 ${target.effectIds.join(", ")}`);
  }
  return parts.length > 0 ? parts.join(" / ") : "-";
}

function formatChain(chain) {
  if (!Array.isArray(chain) || chain.length === 0) return "(없음)";
  return chain.map((item) => `${item.type}:${item.effectId}`).join(" → ");
}

function formatIgnored(ignored) {
  if (!Array.isArray(ignored) || ignored.length === 0) return "-";
  return ignored.map((item) => `${item.type}:${item.effectId}(${item.reason})`).join(", ");
}

export function renderJson(result) {
  return JSON.stringify(result, null, 2) + "\n";
}

export function renderMarkdown(result) {
  const lines = [];
  lines.push("# 몬타컷 효과 스택 검사 요약");
  lines.push("");
  lines.push(`- 계획 ID: ${result.planId ?? "(없음)"}`);
  lines.push(`- 제목: ${result.title || "(없음)"}`);
  lines.push(
    `- 종합 판정: **${result.status}** (오류 ${result.summary.counts["오류"] ?? 0} · 경고 ${
      result.summary.counts["경고"] ?? 0
    } · 통과 ${result.summary.counts["통과"] ?? 0})`,
  );
  lines.push(`- 요약: ${result.summary.message}`);
  lines.push("");

  lines.push("## 효과 스택");
  lines.push("");
  lines.push("| 대상 | 활성 효과 체인 | 제외된 효과 |");
  lines.push("| --- | --- | --- |");
  for (const stack of [...result.stacks.clips, ...result.stacks.adjustmentLayers]) {
    const label = `${stack.targetKind === "clip" ? "클립" : "조정레이어"} ${stack.targetId}`;
    lines.push(
      `| ${escapeCell(label)} | ${escapeCell(formatChain(stack.activeChain))} | ${escapeCell(
        formatIgnored(stack.ignoredEffects),
      )} |`,
    );
  }
  if (result.stacks.clips.length === 0 && result.stacks.adjustmentLayers.length === 0) {
    lines.push("| (스택 없음) | - | - |");
  }
  lines.push("");

  lines.push("## 무효화 범위");
  lines.push("");
  lines.push(`- 분류: **${result.invalidation.classification}**`);
  lines.push(`- 전체 재렌더 필요: ${result.invalidation.wholeRerender ? "예" : "아니오"}`);
  lines.push(
    `- 사유 코드: ${
      result.invalidation.reasonCodes.length > 0
        ? result.invalidation.reasonCodes.map((code) => `\`${code}\``).join(", ")
        : "-"
    }`,
  );
  if (result.invalidation.affectedClips.length > 0) {
    lines.push("- 영향 클립:");
    for (const clip of result.invalidation.affectedClips) {
      lines.push(`  - ${clip.clipId}: ${clip.start}–${clip.end} (${clip.reasonCodes.join(", ")})`);
    }
  } else {
    lines.push("- 영향 클립: 없음");
  }
  if (result.invalidation.invalidatedEffects.length > 0) {
    lines.push(
      `- 무효화 효과: ${result.invalidation.invalidatedEffects
        .map((item) => `${item.ownerId}/${item.effectId}(${item.role})`)
        .join(", ")}`,
    );
  } else {
    lines.push("- 무효화 효과: 없음");
  }
  if (result.invalidation.reusableEffects.length > 0) {
    lines.push(
      `- 재사용 가능 효과 접두부: ${result.invalidation.reusableEffects
        .map((item) => `${item.ownerId}/${item.effectId}`)
        .join(", ")}`,
    );
  }
  lines.push("");

  lines.push("## 캐시 재사용 판정");
  lines.push("");
  lines.push("| 대상 | 판정 | 누락 구성 요소 | 불일치 구성 요소 | 사유 코드 |");
  lines.push("| --- | --- | --- | --- | --- |");
  const cacheEntries = [...result.cache.clips, ...result.cache.adjustmentLayers];
  for (const entry of cacheEntries) {
    const label = `${entry.targetKind === "clip" ? "클립" : "조정레이어"} ${entry.targetId}`;
    lines.push(
      `| ${escapeCell(label)} | ${escapeCell(entry.decision)} | ${escapeCell(
        entry.missingComponents.join(", ") || "-",
      )} | ${escapeCell(entry.mismatchedComponents.join(", ") || "-")} | ${escapeCell(
        entry.reasonCodes.join(", ") || "-",
      )} |`,
    );
  }
  if (cacheEntries.length === 0) lines.push("| (캐시 대상 없음) | - | - | - | - |");
  lines.push("");

  lines.push("## 사유 코드 목록");
  lines.push("");
  lines.push("| 구분 | 코드 | 대상 | 메시지 |");
  lines.push("| --- | --- | --- | --- |");
  for (const finding of result.findings) {
    lines.push(
      `| ${escapeCell(finding.level)} | \`${escapeCell(finding.code)}\` | ${escapeCell(
        formatTarget(finding.target),
      )} | ${escapeCell(finding.message)} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}
