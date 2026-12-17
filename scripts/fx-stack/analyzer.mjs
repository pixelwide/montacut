import {
  DECISIONS,
  LEVELS,
  REASON_MESSAGES,
  createFinding,
} from "./codes.mjs";
import { buildStackSummary, normalizeEffects } from "./stack.mjs";
import { checkStackOrder } from "./order.mjs";
import { computeInvalidation } from "./invalidation.mjs";
import { validateTargetCache } from "./cache.mjs";

function validateEffectList(container, target) {
  const findings = [];
  if (!Array.isArray(container.effects)) {
    findings.push(
      createFinding(
        LEVELS.WARNING,
        "경고_효과목록_누락",
        REASON_MESSAGES["경고_효과목록_누락"],
        target,
      ),
    );
    return findings;
  }
  const seenIds = new Set();
  for (const effect of container.effects) {
    if (!effect || typeof effect !== "object") {
      findings.push(
        createFinding(
          LEVELS.ERROR,
          "오류_효과유형_누락",
          REASON_MESSAGES["오류_효과유형_누락"],
          target,
        ),
      );
      continue;
    }
    if (effect.id === undefined || effect.id === null || effect.id === "") {
      findings.push(
        createFinding(LEVELS.ERROR, "오류_효과ID_누락", REASON_MESSAGES["오류_효과ID_누락"], target),
      );
    } else if (seenIds.has(effect.id)) {
      findings.push(
        createFinding(
          LEVELS.ERROR,
          "오류_효과ID_중복",
          `${REASON_MESSAGES["오류_효과ID_중복"]} [${effect.id}]`,
          { ...target, effectId: effect.id },
        ),
      );
    } else {
      seenIds.add(effect.id);
    }
    if (effect.type === undefined || effect.type === null || effect.type === "") {
      findings.push(
        createFinding(
          LEVELS.ERROR,
          "오류_효과유형_누락",
          REASON_MESSAGES["오류_효과유형_누락"],
          { ...target, effectId: effect.id ?? null },
        ),
      );
    }
  }
  return findings;
}

function validatePlanShape(plan) {
  const findings = [];
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) {
    findings.push(
      createFinding(
        LEVELS.ERROR,
        "오류_계획형식_잘못됨",
        REASON_MESSAGES["오류_계획형식_잘못됨"],
        {},
      ),
    );
    return findings;
  }
  const clips = plan.clips;
  if (!Array.isArray(clips)) {
    findings.push(
      createFinding(LEVELS.ERROR, "오류_클립목록_누락", REASON_MESSAGES["오류_클립목록_누락"], {}),
    );
  } else {
    const seenClipIds = new Set();
    for (const clip of clips) {
      if (!clip || typeof clip !== "object") continue;
      const ref = { clipId: clip.id ?? null };
      if (clip.id === undefined || clip.id === null || clip.id === "") {
        findings.push(
          createFinding(LEVELS.ERROR, "오류_클립ID_누락", REASON_MESSAGES["오류_클립ID_누락"], ref),
        );
      } else if (seenClipIds.has(clip.id)) {
        findings.push(
          createFinding(
            LEVELS.ERROR,
            "오류_클립ID_중복",
            `${REASON_MESSAGES["오류_클립ID_중복"]} [${clip.id}]`,
            ref,
          ),
        );
      } else {
        seenClipIds.add(clip.id);
      }
      if (
        typeof clip.start !== "number" ||
        typeof clip.end !== "number" ||
        !Number.isFinite(clip.start) ||
        !Number.isFinite(clip.end) ||
        clip.end <= clip.start
      ) {
        findings.push(
          createFinding(
            LEVELS.ERROR,
            "오류_클립구간_잘못됨",
            REASON_MESSAGES["오류_클립구간_잘못됨"],
            ref,
          ),
        );
      }
      findings.push(...validateEffectList(clip, ref));
    }
  }

  if (Array.isArray(plan.adjustmentLayers)) {
    const seenLayerIds = new Set();
    for (const layer of plan.adjustmentLayers) {
      if (!layer || typeof layer !== "object") continue;
      const ref = { adjustmentLayerId: layer.id ?? null };
      if (layer.id === undefined || layer.id === null || layer.id === "") {
        findings.push(
          createFinding(
            LEVELS.ERROR,
            "오류_조정레이어ID_누락",
            REASON_MESSAGES["오류_조정레이어ID_누락"],
            ref,
          ),
        );
      } else if (seenLayerIds.has(layer.id)) {
        findings.push(
          createFinding(
            LEVELS.ERROR,
            "오류_조정레이어ID_중복",
            `${REASON_MESSAGES["오류_조정레이어ID_중복"]} [${layer.id}]`,
            ref,
          ),
        );
      } else {
        seenLayerIds.add(layer.id);
      }
      if (
        typeof layer.start !== "number" ||
        typeof layer.end !== "number" ||
        !Number.isFinite(layer.start) ||
        !Number.isFinite(layer.end) ||
        layer.end <= layer.start
      ) {
        findings.push(
          createFinding(
            LEVELS.ERROR,
            "오류_조정레이어구간_잘못됨",
            REASON_MESSAGES["오류_조정레이어구간_잘못됨"],
            ref,
          ),
        );
      }
      findings.push(...validateEffectList(layer, ref));
    }
  }
  return findings;
}

function summarizeFindings(findings) {
  const counts = { [LEVELS.ERROR]: 0, [LEVELS.WARNING]: 0, [LEVELS.PASS]: 0 };
  for (const finding of findings) {
    if (counts[finding.level] === undefined) counts[finding.level] = 0;
    counts[finding.level] += 1;
  }
  const status =
    counts[LEVELS.ERROR] > 0
      ? LEVELS.ERROR
      : counts[LEVELS.WARNING] > 0
        ? LEVELS.WARNING
        : LEVELS.PASS;
  return { status, counts };
}

export function analyzePlan(plan) {
  const findings = [];
  const safePlan = plan && typeof plan === "object" && !Array.isArray(plan) ? plan : {};
  findings.push(...validatePlanShape(plan));

  const clips = Array.isArray(safePlan.clips) ? safePlan.clips.filter(Boolean) : [];
  const layers = Array.isArray(safePlan.adjustmentLayers)
    ? safePlan.adjustmentLayers.filter(Boolean)
    : [];
  const project = safePlan.project && typeof safePlan.project === "object" ? safePlan.project : {};

  const clipStacks = [];
  for (const clip of clips) {
    clipStacks.push(buildStackSummary(clip, "clip"));
    findings.push(...checkStackOrder(clip, "clip"));
  }
  const layerStacks = [];
  for (const layer of layers) {
    layerStacks.push(buildStackSummary(layer, "adjustmentLayer"));
    findings.push(...checkStackOrder(layer, "adjustmentLayer"));
  }

  const invalidationFull = computeInvalidation(safePlan);
  findings.push(...invalidationFull.findings);
  const { findings: _invalidationFindings, ...invalidation } = invalidationFull;

  const cacheClipEntries = [];
  const cacheLayerEntries = [];
  for (const clip of clips) {
    const { entry, findings: cacheFindings } = validateTargetCache(
      clip,
      project,
      "clip",
      invalidation,
    );
    cacheClipEntries.push(entry);
    findings.push(...cacheFindings);
  }
  for (const layer of layers) {
    if (layer.cache === undefined) continue;
    const { entry, findings: cacheFindings } = validateTargetCache(
      layer,
      project,
      "adjustmentLayer",
      invalidation,
    );
    cacheLayerEntries.push(entry);
    findings.push(...cacheFindings);
  }

  const cacheEntries = [...cacheClipEntries, ...cacheLayerEntries];
  const cacheSummary = {
    total: cacheEntries.length,
    reusable: cacheEntries.filter((entry) => entry.decision === DECISIONS.REUSE).length,
    notReusable: cacheEntries.filter((entry) => entry.decision === DECISIONS.NO_REUSE).length,
    undecided: cacheEntries.filter((entry) => entry.decision === DECISIONS.UNKNOWN).length,
  };

  const summaryBase = summarizeFindings(findings);
  const status = summaryBase.status;
  const summary = {
    status,
    counts: summaryBase.counts,
    message:
      status === LEVELS.ERROR
        ? "오류가 발견되어 계획을 반영하기 전에 수정이 필요합니다."
        : status === LEVELS.WARNING
          ? "경고가 있습니다. 의도한 설정인지 검토하세요."
          : "모든 검사를 통과했습니다.",
  };

  return {
    schemaVersion: 1,
    generator: "cb-montafxstack",
    planId: safePlan.id ?? null,
    title: safePlan.title ?? "",
    status,
    summary,
    findings,
    stacks: {
      clips: clipStacks,
      adjustmentLayers: layerStacks,
    },
    invalidation,
    cache: {
      clips: cacheClipEntries,
      adjustmentLayers: cacheLayerEntries,
      summary: cacheSummary,
    },
  };
}
