export const STATUS_LABELS = Object.freeze({
  pass: "통과",
  warning: "경고",
  error: "오류",
});

const LEVEL_LABELS = Object.freeze({
  error: "오류",
  warning: "경고",
  info: "정보",
});

export function classifyFindings(findings = []) {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const finding of findings) {
    if (counts[finding.level] === undefined) counts[finding.level] = 0;
    counts[finding.level] += 1;
  }
  const status =
    counts.error > 0 ? "error" : counts.warning > 0 ? "warning" : "pass";
  return { status, counts };
}

function fmt(value, digits = 3) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "-";
  return value.toFixed(digits);
}

function mdEscape(value) {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
}

export function renderFindingsMarkdown(findings = []) {
  const lines = [];
  if (findings.length === 0) {
    lines.push("- (사유 없음)");
    return lines.join("\n");
  }
  for (const finding of findings) {
    const level = LEVEL_LABELS[finding.level] ?? finding.level;
    const detail = finding.detail ? ` — ${mdEscape(finding.detail)}` : "";
    lines.push(`- [${level}] \`${finding.code}\` ${finding.message}${detail}`);
  }
  return lines.join("\n");
}

export function renderComparisonMarkdown(comparison) {
  if (!comparison) return "";
  const lines = [];
  lines.push("| 지표 | A | B | 우세 |");
  lines.push("| --- | --- | --- | --- |");
  for (const row of comparison.rows) {
    lines.push(
      `| ${mdEscape(row.label)} | ${mdEscape(row.a)} | ${mdEscape(row.b)} | ${row.better} |`
    );
  }
  lines.push("");
  lines.push(
    `- 우세 집계: A ${comparison.summary.aWins} / B ${comparison.summary.bWins} / 동등 ${comparison.summary.ties}`
  );
  lines.push(`- 추천: ${comparison.summary.recommended}`);
  return lines.join("\n");
}

function renderRankingMarkdown(ranking = []) {
  if (ranking.length === 0) return "- (랭킹 결과 없음)";
  const blocks = [];
  for (const group of ranking) {
    const lines = [];
    const label = group.label ? ` (${group.label})` : "";
    lines.push(`### 구간 \`${group.segmentId}\`${label}`);
    lines.push(`- 요구 태그: ${group.requiredTags.length > 0 ? group.requiredTags.join(", ") : "(없음)"}`);
    lines.push("");
    lines.push("| 순위 | 클립 ID | 총점 | 태그 기여 | 품질 기여 | 길이 기여 | 중복 페널티 기여 | 일치 태그 |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const entry of group.ranked) {
      const b = entry.breakdown;
      const matched = entry.matchedTags.length > 0 ? entry.matchedTags.join(", ") : "-";
      lines.push(
        `| ${entry.rank} | ${mdEscape(entry.clipId)} | ${fmt(entry.totalScore)} | ${fmt(b.tagMatch.contribution)} | ${fmt(b.quality.contribution)} | ${fmt(b.lengthFit.contribution)} | ${fmt(b.diversityPenalty.contribution)} | ${mdEscape(matched)} |`
      );
    }
    blocks.push(lines.join("\n"));
  }
  return blocks.join("\n\n");
}

function renderLocksMarkdown(locks) {
  if (!locks) return "- (잠금 정보 없음)";
  const lines = [];
  lines.push("### 잠금 구간");
  if (!locks.lockedSegments || locks.lockedSegments.length === 0) {
    lines.push("- (잠금 구간 없음)");
  } else {
    lines.push("| 잠금 ID | 클립 ID | 시작(ms) | 끝(ms) | 사유 |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const lock of locks.lockedSegments) {
      lines.push(
        `| ${mdEscape(lock.id)} | ${mdEscape(lock.clipId)} | ${lock.startMs} | ${lock.endMs} | ${mdEscape(lock.reason)} |`
      );
    }
  }
  lines.push("");
  lines.push("### 자동 채움 대상 빈 구간");
  if (!locks.freeRegions || locks.freeRegions.length === 0) {
    lines.push("- (빈 구간 없음)");
  } else {
    lines.push("| 구분 | 시작(ms) | 끝(ms) | 길이(ms) | 자동 채움 대상 |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const region of locks.freeRegions) {
      lines.push(
        `| ${mdEscape(region.label)} | ${region.startMs} | ${region.endMs} | ${region.durationMs} | ${region.autoFillTarget ? "예" : "아니오"} |`
      );
    }
  }
  if (locks.proposals && locks.proposals.length > 0) {
    lines.push("");
    lines.push("### 제안 검증");
    lines.push("| 제안 ID | 유형 | 허용 | 코드 | 사유 | 충돌 잠금 |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const p of locks.proposals) {
      lines.push(
        `| ${mdEscape(p.proposalId ?? "-")} | ${mdEscape(p.type ?? "-")} | ${p.allowed ? "예" : "아니오"} | \`${p.code}\` | ${mdEscape(p.message)} | ${mdEscape((p.conflicts ?? []).join(", ") || "-")} |`
      );
    }
  }
  return lines.join("\n");
}

function renderPlanMetricsMarkdown(metrics) {
  if (!metrics) return "";
  const lines = [];
  lines.push(`- 아이템 수: ${metrics.itemCount}`);
  lines.push(`- 총 길이: ${metrics.totalDurationMs}ms (오차 ${metrics.durationErrorMs}ms)`);
  lines.push(
    `- 태그 커버리지: ${Math.round(metrics.tagCoverage * 100)}% (누락: ${metrics.missingTags.join(", ") || "없음"})`
  );
  lines.push(
    `- 중복도: ${metrics.duplication.duplicationCount}건 (중복 클립 ${metrics.duplication.duplicateClipIdCount}, 인접 장소 ${metrics.duplication.adjacentSamePlaceCount}, 인접 인물 ${metrics.duplication.adjacentPersonOverlapCount})`
  );
  lines.push(`- 잠금 위반 수: ${metrics.lockViolationCount}건`);
  for (const violation of metrics.lockViolations) {
    lines.push(`  - \`${violation.code}\` ${violation.lockId}: ${violation.message}`);
  }
  return lines.join("\n");
}

export function renderResultMarkdown(result) {
  const lines = [];
  const status = STATUS_LABELS[result.status] ?? result.status;
  lines.push(`# ${result.title || result.scenarioId || "몬타컷 랭킹 결과"}`);
  lines.push("");
  if (result.description) {
    lines.push(`> ${result.description}`);
    lines.push("");
  }
  lines.push(`- 시나리오 ID: \`${result.scenarioId ?? "-"}\``);
  lines.push(
    `- 판정: **${status}** (오류 ${result.counts?.error ?? 0}, 경고 ${result.counts?.warning ?? 0}, 정보 ${result.counts?.info ?? 0})`
  );
  lines.push("");
  lines.push("## 사유 코드");
  lines.push(renderFindingsMarkdown(result.findings ?? []));
  lines.push("");
  lines.push("## 후보 랭킹");
  lines.push(renderRankingMarkdown(result.ranking ?? []));
  lines.push("");
  lines.push("## 잠금 구간 보존");
  lines.push(renderLocksMarkdown(result.locks));
  if (result.planMetrics) {
    lines.push("");
    lines.push("## 몽타주 안 지표");
    lines.push(renderPlanMetricsMarkdown(result.planMetrics));
  }
  if (result.comparison) {
    lines.push("");
    lines.push("## A/B 후보 비교");
    lines.push(renderComparisonMarkdown(result.comparison));
    lines.push("");
    lines.push("### A 지표");
    lines.push(renderPlanMetricsMarkdown(result.comparison.metricsA));
    lines.push("");
    lines.push("### B 지표");
    lines.push(renderPlanMetricsMarkdown(result.comparison.metricsB));
  }
  lines.push("");
  return lines.join("\n");
}

export function renderResultJson(result) {
  return JSON.stringify(result, null, 2);
}
