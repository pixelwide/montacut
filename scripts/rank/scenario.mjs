import { THRESHOLDS } from "./constants.mjs";
import { makeFinding } from "./reason-codes.mjs";
import { validateInput } from "./validate.mjs";
import { rankClips } from "./ranking.mjs";
import { computeFreeRegions, validateProposal, validateProposalFindings } from "./locks.mjs";
import { computePlanMetrics, comparePlans } from "./compare.mjs";
import { classifyFindings } from "./report.mjs";

function planFindings(metrics, name, target) {
  const out = [];
  for (const violation of metrics.lockViolations) {
    out.push(makeFinding(violation.code, `${name}: ${violation.lockId}`));
  }
  if (metrics.totalDurationMs > target.targetDurationMs) {
    out.push(
      makeFinding(
        "WARN_DURATION_OVER",
        `${name}: ${metrics.totalDurationMs}ms > ${target.targetDurationMs}ms`
      )
    );
  } else if (metrics.totalDurationMs < target.targetDurationMs) {
    out.push(
      makeFinding(
        "WARN_DURATION_UNDER",
        `${name}: ${metrics.totalDurationMs}ms < ${target.targetDurationMs}ms`
      )
    );
  }
  if (metrics.tagCoverage < THRESHOLDS.coverageWarnBelow) {
    out.push(
      makeFinding("WARN_LOW_COVERAGE", `${name}: ${Math.round(metrics.tagCoverage * 100)}%`)
    );
  }
  if (metrics.duplication.duplicationCount > THRESHOLDS.duplicationWarnAbove) {
    out.push(
      makeFinding("WARN_HIGH_DUPLICATION", `${name}: ${metrics.duplication.duplicationCount}건`)
    );
  }
  if (metrics.unresolvedClipIds.length > 0) {
    out.push(makeFinding("ERR_INPUT", `${name}: 알 수 없는 클립 ${metrics.unresolvedClipIds.join(", ")}`));
  }
  return out;
}

export function runScenario(sample) {
  const input = sample?.input ?? {};
  const validation = validateInput(input);
  const findings = [...validation.findings];

  let ranking = [];
  let locksResult = {
    totalDurationMs: input?.target?.targetDurationMs ?? null,
    lockedSegments: input?.locks ?? [],
    freeRegions: [],
    proposals: [],
  };
  let planMetrics = null;
  let comparison = null;

  if (validation.ok) {
    const clipsById = new Map(input.clips.map((clip) => [clip.id, clip]));
    const rankingContext = input.rankingContext ?? {};

    for (const segment of input.target.segments) {
      const ctx = rankingContext[segment.id] ?? {};
      const neighborIds = Array.isArray(ctx.neighborClipIds) ? ctx.neighborClipIds : [];
      const neighbors = neighborIds.map((id) => clipsById.get(id)).filter(Boolean);
      const ranked = rankClips(input.clips, segment, { neighbors });
      if (ranked.length === 0) {
        findings.push(makeFinding("ERR_NO_CANDIDATES", segment.id));
      }
      ranking.push({
        segmentId: segment.id,
        label: segment.label ?? null,
        requiredTags: segment.requiredTags,
        desiredDurationMs: segment.desiredDurationMs ?? null,
        ranked,
      });
    }
    if (ranking.some((group) => group.ranked.length > 0)) {
      findings.push(makeFinding("PASS_RANKING", `${ranking.length}개 구간 후보 랭킹 산출`));
    }

    const locks = input.locks ?? [];
    const totalDurationMs = input.target.targetDurationMs;
    const freeRegions = computeFreeRegions(totalDurationMs, locks);
    const proposals = Array.isArray(input.proposals) ? input.proposals : [];
    const proposalResults = proposals.map((proposal) =>
      validateProposal(proposal, locks, totalDurationMs)
    );
    locksResult = {
      totalDurationMs,
      lockedSegments: locks,
      freeRegions,
      proposals: proposalResults,
    };
    findings.push(
      makeFinding("LOCK_FREE_REGION", `자동 채움 대상 빈 구간 ${freeRegions.length}개`)
    );
    findings.push(...validateProposalFindings(proposalResults));

    const context = { clipsById, target: input.target, locks };
    const plans = input.plans ?? null;

    if (plans && plans.A && plans.B) {
      comparison = comparePlans(plans.A, plans.B, context);
      findings.push(...planFindings(comparison.metricsA, "A", input.target));
      findings.push(...planFindings(comparison.metricsB, "B", input.target));
      findings.push(makeFinding("PASS_COMPARISON", "A/B 비교표 산출"));
    } else if (plans && (plans.A || plans.B)) {
      const name = plans.A ? "A" : "B";
      planMetrics = computePlanMetrics(plans[name], context);
      findings.push(...planFindings(planMetrics, name, input.target));
    } else if (input.plan) {
      planMetrics = computePlanMetrics(input.plan, context);
      findings.push(...planFindings(planMetrics, "계획", input.target));
    }
  }

  const preliminary = classifyFindings(findings);
  if (preliminary.status === "pass") {
    findings.push(makeFinding("PASS_ALL"));
  }
  const { status, counts } = classifyFindings(findings);

  return {
    scenarioId: sample?.id ?? null,
    title: sample?.title ?? "",
    description: sample?.description ?? "",
    status,
    counts,
    findings,
    ranking,
    locks: locksResult,
    planMetrics,
    comparison,
  };
}
