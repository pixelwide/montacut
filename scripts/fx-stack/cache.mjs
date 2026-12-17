import { canonicalEqual } from "./canonical.mjs";
import {
  CACHE_COMPONENTS,
  DECISIONS,
  LEVELS,
  REASON_MESSAGES,
  createFinding,
  levelForCode,
} from "./codes.mjs";
import { isEffectActive, normalizeEffects } from "./stack.mjs";

function formatResolution(resolution) {
  if (typeof resolution === "string" && resolution.trim().length > 0) return resolution;
  if (
    resolution &&
    typeof resolution === "object" &&
    typeof resolution.width === "number" &&
    typeof resolution.height === "number"
  ) {
    return `${resolution.width}x${resolution.height}`;
  }
  return null;
}

export function buildExpectedCacheKey(target, project, kind = "clip") {
  const effects = normalizeEffects(target).filter(isEffectActive);
  const effectChain = effects.map((effect) => `${effect.type ?? "unknown"}:${effect.id ?? "?"}`);
  const parameters = {};
  for (const effect of effects) {
    const id = effect.id ?? "?";
    parameters[id] =
      effect.params && typeof effect.params === "object" ? structuredClone(effect.params) : {};
  }
  let resolutionSource = project && project.resolution;
  if (target && target.resolution !== undefined) {
    resolutionSource = target.resolution;
  } else if (project && typeof project.width === "number" && typeof project.height === "number") {
    resolutionSource = { width: project.width, height: project.height };
  }
  const resolution = formatResolution(resolutionSource);
  let sourceHash = target ? target.sourceHash : undefined;
  if (kind === "adjustmentLayer" && (sourceHash === undefined || sourceHash === null)) {
    sourceHash = `adjustment:${target && target.id !== undefined ? target.id : "?"}`;
  }
  const proxy =
    target && typeof target.proxy === "boolean"
      ? target.proxy
      : Boolean(project && project.proxy);
  return {
    sourceHash: sourceHash ?? null,
    effectChain,
    parameters,
    resolution,
    proxy,
  };
}

function isMissing(value) {
  if (value === undefined || value === null) return true;
  if (typeof value === "string" && value.trim().length === 0) return true;
  return false;
}

function targetRef(kind, id) {
  return kind === "adjustmentLayer" ? { adjustmentLayerId: id } : { clipId: id };
}

export function validateTargetCache(target, project, kind, invalidation) {
  const id = target && target.id !== undefined ? target.id : null;
  const expectedKey = buildExpectedCacheKey(target, project, kind);
  const findings = [];
  const ref = targetRef(kind, id);
  const entry = {
    targetKind: kind,
    targetId: id,
    decision: DECISIONS.UNKNOWN,
    decisionCode: null,
    providedKey: null,
    previousKey: null,
    expectedKey,
    missingComponents: [],
    mismatchedComponents: [],
    differingFromPrevious: [],
    reasonCodes: [],
  };

  if (!target || target.cache === undefined || target.cache === null) {
    entry.decision = DECISIONS.UNKNOWN;
    entry.decisionCode = "캐시_판정불가_미설정";
    entry.reasonCodes.push("캐시_판정불가_미설정");
    findings.push(
      createFinding(
        LEVELS.WARNING,
        "캐시_판정불가_미설정",
        REASON_MESSAGES["캐시_판정불가_미설정"],
        ref,
      ),
    );
    return { entry, findings };
  }

  const rawKey =
    target.cache.key && typeof target.cache.key === "object" && !Array.isArray(target.cache.key)
      ? target.cache.key
      : {};
  const previousKey =
    target.cache.previousKey &&
    typeof target.cache.previousKey === "object" &&
    !Array.isArray(target.cache.previousKey)
      ? target.cache.previousKey
      : null;
  entry.providedKey = rawKey;
  entry.previousKey = previousKey;

  for (const component of CACHE_COMPONENTS) {
    if (isMissing(rawKey[component.key])) {
      entry.missingComponents.push(component.key);
      entry.reasonCodes.push(component.missingCode);
      findings.push(
        createFinding(
          LEVELS.ERROR,
          component.missingCode,
          `캐시 키에 ${component.label} 구성 요소가 누락되었습니다.`,
          { ...ref, component: component.key },
        ),
      );
    } else if (!canonicalEqual(rawKey[component.key], expectedKey[component.key])) {
      entry.mismatchedComponents.push(component.key);
      entry.reasonCodes.push(component.mismatchCode);
      findings.push(
        createFinding(
          LEVELS.WARNING,
          component.mismatchCode,
          `캐시 키의 ${component.label} 값이 현재 메타데이터와 일치하지 않습니다.`,
          { ...ref, component: component.key },
        ),
      );
    }
  }

  const affected =
    kind === "clip"
      ? invalidation.affectedClips.some((item) => item.clipId === id)
      : invalidation.affectedAdjustmentLayerIds.includes(id) ||
        invalidation.invalidatedEffects.some(
          (item) => item.ownerKind === "adjustmentLayer" && item.ownerId === id,
        );

  if (entry.missingComponents.length > 0) {
    entry.decision = DECISIONS.NO_REUSE;
    entry.decisionCode = "캐시_재사용불가_키누락";
  } else if (entry.mismatchedComponents.length > 0) {
    entry.decision = DECISIONS.NO_REUSE;
    entry.decisionCode = "캐시_재사용불가_키불일치";
  } else if (affected) {
    entry.decision = DECISIONS.NO_REUSE;
    entry.decisionCode = "캐시_재사용불가_변경영향";
  } else if (!previousKey) {
    entry.decision = DECISIONS.UNKNOWN;
    entry.decisionCode = "캐시_판정불가_이전키없음";
  } else {
    for (const component of CACHE_COMPONENTS) {
      if (!canonicalEqual(rawKey[component.key], previousKey[component.key])) {
        entry.differingFromPrevious.push(component.key);
      }
    }
    if (entry.differingFromPrevious.length === 0) {
      entry.decision = DECISIONS.REUSE;
      entry.decisionCode = "캐시_재사용가능";
    } else {
      entry.decision = DECISIONS.NO_REUSE;
      entry.decisionCode = "캐시_재사용불가_키변경";
    }
  }

  if (entry.decisionCode) {
    entry.reasonCodes.push(entry.decisionCode);
    const level = levelForCode(entry.decisionCode);
    const labels = entry.differingFromPrevious
      .map((key) => CACHE_COMPONENTS.find((item) => item.key === key)?.label ?? key)
      .join(", ");
    const suffix = labels ? ` [변경: ${labels}]` : "";
    findings.push(
      createFinding(
        level,
        entry.decisionCode,
        `${REASON_MESSAGES[entry.decisionCode] ?? entry.decisionCode}${suffix}`,
        ref,
      ),
    );
  }

  return { entry, findings };
}
