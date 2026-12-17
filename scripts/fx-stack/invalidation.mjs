import {
  CLASSIFICATIONS,
  LEVELS,
  REASON_MESSAGES,
  createFinding,
  levelForCode,
} from "./codes.mjs";
import { isEffectActive, isLayerActive, normalizeEffects } from "./stack.mjs";

function getClips(plan) {
  return Array.isArray(plan && plan.clips) ? plan.clips : [];
}

function getLayers(plan) {
  return Array.isArray(plan && plan.adjustmentLayers) ? plan.adjustmentLayers : [];
}

function numberOr(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function getTimelineBounds(plan) {
  const clips = getClips(plan);
  const layers = getLayers(plan);
  const starts = [0];
  const ends = [];
  if (plan && plan.project) {
    if (typeof plan.project.timelineStart === "number") starts.push(plan.project.timelineStart);
    if (typeof plan.project.timelineEnd === "number") ends.push(plan.project.timelineEnd);
  }
  for (const clip of clips) {
    if (clip && typeof clip.start === "number") starts.push(clip.start);
    if (clip && typeof clip.end === "number") ends.push(clip.end);
  }
  for (const layer of layers) {
    if (layer && typeof layer.start === "number") starts.push(layer.start);
    if (layer && typeof layer.end === "number") ends.push(layer.end);
  }
  return {
    start: Math.min(...starts),
    end: ends.length > 0 ? Math.max(...ends) : 0,
  };
}

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && aEnd > bStart;
}

function layerTargetsClip(layer, clip) {
  if (!layer || !clip) return false;
  if (!Array.isArray(layer.targetClipIds) || layer.targetClipIds.length === 0) return true;
  return layer.targetClipIds.includes(clip.id);
}

function layerCoversTimeline(layer, timeline) {
  return numberOr(layer.start, 0) <= timeline.start && numberOr(layer.end, 0) >= timeline.end;
}

function findClip(clips, id) {
  return clips.find((clip) => clip && clip.id === id) ?? null;
}

function findLayer(layers, id) {
  return layers.find((layer) => layer && layer.id === id) ?? null;
}

function findEffectInList(effects, effectId) {
  if (!Array.isArray(effects)) return { effect: null, index: -1 };
  const index = effects.findIndex((effect) => effect && effect.id === effectId);
  if (index < 0) return { effect: null, index: -1 };
  return { effect: effects[index], index };
}

function locateTarget(plan, change) {
  const clips = getClips(plan);
  const layers = getLayers(plan);

  if (change.clipId !== undefined) {
    const clip = findClip(clips, change.clipId);
    if (!clip) return null;
    const { effect, index } = findEffectInList(normalizeEffects(clip), change.effectId);
    return { ownerKind: "clip", owner: clip, effect, effectIndex: index };
  }
  if (change.adjustmentLayerId !== undefined) {
    const layer = findLayer(layers, change.adjustmentLayerId);
    if (!layer) return null;
    const { effect, index } = findEffectInList(normalizeEffects(layer), change.effectId);
    return { ownerKind: "adjustmentLayer", owner: layer, effect, effectIndex: index };
  }
  for (const clip of clips) {
    const { effect, index } = findEffectInList(normalizeEffects(clip), change.effectId);
    if (effect) return { ownerKind: "clip", owner: clip, effect, effectIndex: index };
  }
  for (const layer of layers) {
    const { effect, index } = findEffectInList(normalizeEffects(layer), change.effectId);
    if (effect) return { ownerKind: "adjustmentLayer", owner: layer, effect, effectIndex: index };
  }
  return null;
}

function collectDownstream(effects, targetIndex, includeInactiveTarget) {
  const withIndex = (Array.isArray(effects) ? effects : []).map((effect, index) => ({
    effect,
    index,
  }));
  const active = withIndex.filter(({ effect }) => isEffectActive(effect));
  const reusable = active.filter(({ index }) => index < targetIndex).map(({ effect }) => effect);
  const invalidated = active
    .filter(({ index }) => index >= targetIndex)
    .map(({ effect }) => ({ effect, role: "하위" }));
  const target = effects[targetIndex];
  if (includeInactiveTarget && target && !isEffectActive(target)) {
    invalidated.unshift({ effect: target, role: "변경" });
  } else if (invalidated.length > 0 && invalidated[0].effect === target) {
    invalidated[0] = { effect: target, role: "변경" };
  }
  return { invalidated, reusable };
}

function collectAll(effects) {
  return (Array.isArray(effects) ? effects : [])
    .filter((effect) => isEffectActive(effect))
    .map((effect) => ({ effect, role: "전체" }));
}

export function computeInvalidation(plan) {
  const clips = getClips(plan);
  const layers = getLayers(plan);
  const timeline = getTimelineBounds(plan);
  const change =
    plan && plan.change && typeof plan.change === "object" ? plan.change : { type: "none" };

  const result = {
    classification: CLASSIFICATIONS.NONE,
    wholeRerender: false,
    changeType: change.type ?? "none",
    reasonCodes: [],
    affectedClips: [],
    affectedRanges: [],
    affectedAdjustmentLayerIds: [],
    invalidatedEffects: [],
    reusableEffects: [],
    findings: [],
  };

  const addReason = (code) => {
    if (!result.reasonCodes.includes(code)) result.reasonCodes.push(code);
  };

  const addAffectedClip = (clipId, start, end, reasonCode) => {
    const existing = result.affectedClips.find((item) => item.clipId === clipId);
    if (existing) {
      existing.start = Math.min(existing.start, start);
      existing.end = Math.max(existing.end, end);
      if (!existing.reasonCodes.includes(reasonCode)) existing.reasonCodes.push(reasonCode);
      return;
    }
    result.affectedClips.push({ clipId, start, end, reasonCodes: [reasonCode] });
  };

  const addRange = (kind, id, start, end, reasonCode) => {
    const exists = result.affectedRanges.some(
      (item) => item.kind === kind && item.id === id && item.start === start && item.end === end,
    );
    if (exists) return;
    result.affectedRanges.push({ kind, id, start, end, reasonCode });
  };

  const markEffect = (ownerKind, ownerId, effect, role) => {
    const exists = result.invalidatedEffects.some(
      (item) =>
        item.ownerKind === ownerKind &&
        item.ownerId === ownerId &&
        item.effectId === (effect && effect.id),
    );
    if (exists) return;
    result.invalidatedEffects.push({
      ownerKind,
      ownerId,
      effectId: effect && effect.id !== undefined ? effect.id : null,
      type: effect && effect.type !== undefined ? effect.type : null,
      role,
    });
  };

  const markReusable = (ownerKind, ownerId, effect) => {
    result.reusableEffects.push({
      ownerKind,
      ownerId,
      effectId: effect && effect.id !== undefined ? effect.id : null,
      type: effect && effect.type !== undefined ? effect.type : null,
    });
  };

  const upgradeForLayer = (layer) => {
    const allClipsAffected = clips.every(
      (clip) =>
        !layerTargetsClip(layer, clip) ||
        !rangesOverlap(clip.start, clip.end, layer.start, layer.end) ||
        result.affectedClips.some((item) => item.clipId === clip.id),
    );
    const coversAll =
      layerCoversTimeline(layer, timeline) && allClipsAffected && clips.length > 0;
    if (coversAll) {
      result.wholeRerender = true;
      result.classification = CLASSIFICATIONS.WHOLE;
      addReason("무효화_전체재렌더_전역조정레이어");
    } else if (result.classification !== CLASSIFICATIONS.WHOLE) {
      result.classification = CLASSIFICATIONS.ADJUSTMENT;
    }
  };

  const expandAdjustmentLayers = (clip) => {
    const overlapping = layers.filter(
      (layer) =>
        layer &&
        isLayerActive(layer) &&
        layerTargetsClip(layer, clip) &&
        rangesOverlap(clip.start, clip.end, layer.start, layer.end),
    );
    for (const layer of overlapping) {
      if (!result.affectedAdjustmentLayerIds.includes(layer.id)) {
        result.affectedAdjustmentLayerIds.push(layer.id);
      }
      addRange("adjustmentLayer", layer.id, layer.start, layer.end, "조정레이어_영향");
      for (const effect of normalizeEffects(layer).filter(isEffectActive)) {
        markEffect("adjustmentLayer", layer.id, effect, "조정레이어");
      }
      for (const other of clips) {
        if (!layerTargetsClip(layer, other)) continue;
        if (!rangesOverlap(other.start, other.end, layer.start, layer.end)) continue;
        addAffectedClip(
          other.id,
          Math.max(other.start, layer.start),
          Math.min(other.end, layer.end),
          "조정레이어_영향",
        );
      }
      addReason("무효화_조정레이어_영향");
      upgradeForLayer(layer);
    }
  };

  const applyClipChange = (clip, targetIndex, options = {}) => {
    const { includeInactiveTarget = false, full = false, baseReason } = options;
    addReason(baseReason);
    result.classification = CLASSIFICATIONS.CLIP;
    addAffectedClip(clip.id, clip.start, clip.end, baseReason);
    addRange("clip", clip.id, clip.start, clip.end, baseReason);

    const effects = normalizeEffects(clip);
    if (full) {
      for (const { effect, role } of collectAll(effects)) {
        markEffect("clip", clip.id, effect, role);
      }
    } else {
      const { invalidated, reusable } = collectDownstream(
        effects,
        targetIndex,
        includeInactiveTarget,
      );
      for (const { effect, role } of invalidated) markEffect("clip", clip.id, effect, role);
      for (const effect of reusable) markReusable("clip", clip.id, effect);
      if (invalidated.length > 1) addReason("무효화_하위효과_포함");
    }

    expandAdjustmentLayers(clip);
  };

  const applyLayerChange = (layer, targetIndex, options = {}) => {
    const { includeInactiveTarget = false, baseReason } = options;
    addReason(baseReason);
    result.classification = CLASSIFICATIONS.ADJUSTMENT;
    if (!result.affectedAdjustmentLayerIds.includes(layer.id)) {
      result.affectedAdjustmentLayerIds.push(layer.id);
    }
    addRange("adjustmentLayer", layer.id, layer.start, layer.end, baseReason);

    const effects = normalizeEffects(layer);
    const { invalidated, reusable } = collectDownstream(
      effects,
      targetIndex,
      includeInactiveTarget,
    );
    for (const { effect, role } of invalidated) {
      markEffect("adjustmentLayer", layer.id, effect, role);
    }
    for (const effect of reusable) markReusable("adjustmentLayer", layer.id, effect);
    if (invalidated.length > 1) addReason("무효화_하위효과_포함");

    const affected = clips.filter(
      (clip) =>
        layerTargetsClip(layer, clip) &&
        rangesOverlap(clip.start, clip.end, layer.start, layer.end),
    );
    for (const clip of affected) {
      addAffectedClip(
        clip.id,
        Math.max(clip.start, layer.start),
        Math.min(clip.end, layer.end),
        "조정레이어_영향",
      );
    }
    if (affected.length === 0) addReason("경고_영향클립_없음");
    upgradeForLayer(layer);
  };

  const type = change.type ?? "none";

  if (type === "none") {
    addReason("무효화_없음");
  } else if (type === "proxy" || type === "resolution") {
    const code =
      type === "proxy"
        ? "무효화_전체재렌더_프록시전환"
        : "무효화_전체재렌더_해상도변경";
    result.wholeRerender = true;
    result.classification = CLASSIFICATIONS.WHOLE;
    addReason(code);
    addRange("timeline", "project", timeline.start, timeline.end, code);
    for (const clip of clips) {
      if (!clip) continue;
      addAffectedClip(clip.id, clip.start, clip.end, code);
      for (const { effect, role } of collectAll(normalizeEffects(clip))) {
        markEffect("clip", clip.id, effect, role);
      }
    }
    for (const layer of layers) {
      if (!layer) continue;
      for (const effect of normalizeEffects(layer).filter(isEffectActive)) {
        markEffect("adjustmentLayer", layer.id, effect, "전체");
      }
    }
  } else if (type === "source" || type === "effectOrder") {
    const clip = findClip(clips, change.clipId);
    if (!clip) {
      addReason("경고_변경대상_없음");
    } else {
      applyClipChange(clip, 0, {
        full: true,
        baseReason:
          type === "source" ? "무효화_클립구간_소스변경" : "무효화_클립구간_효과체인변경",
      });
    }
  } else if (type === "addEffect" || type === "removeEffect") {
    const clip = findClip(clips, change.clipId);
    if (!clip) {
      addReason("경고_변경대상_없음");
    } else {
      const effects = normalizeEffects(clip);
      let targetIndex = 0;
      if (typeof change.index === "number" && Number.isFinite(change.index)) {
        targetIndex = Math.max(0, Math.min(change.index, effects.length));
      } else if (change.effectId !== undefined) {
        const found = findEffectInList(effects, change.effectId);
        if (found.index >= 0) targetIndex = found.index;
      }
      applyClipChange(clip, targetIndex, {
        baseReason: "무효화_클립구간_효과체인변경",
      });
    }
  } else if (type === "parameter" || type === "effectToggle") {
    const located = locateTarget(plan, change);
    if (!located || !located.effect) {
      addReason("경고_변경대상_없음");
    } else if (located.ownerKind === "clip") {
      const { owner: clip, effect, effectIndex } = located;
      if (type === "parameter" && !isEffectActive(effect)) {
        addReason("무효화_영향없음_비활성효과");
      } else {
        applyClipChange(clip, effectIndex, {
          includeInactiveTarget: type === "effectToggle",
          baseReason:
            type === "parameter"
              ? "무효화_클립구간_파라미터변경"
              : "무효화_클립구간_효과체인변경",
        });
      }
    } else {
      const { owner: layer, effect, effectIndex } = located;
      if (type === "parameter" && !isEffectActive(effect)) {
        addReason("무효화_영향없음_비활성효과");
      } else if (!isLayerActive(layer) && type === "parameter") {
        addReason("무효화_영향없음_비활성효과");
      } else {
        applyLayerChange(layer, effectIndex, {
          includeInactiveTarget: type === "effectToggle",
          baseReason:
            type === "parameter"
              ? "무효화_조정레이어구간_파라미터변경"
              : "무효화_조정레이어구간_효과체인변경",
        });
      }
    }
  } else {
    addReason("경고_알수없는_변경유형");
  }

  for (const code of result.reasonCodes) {
    result.findings.push(
      createFinding(levelForCode(code), code, REASON_MESSAGES[code] ?? code, {
        changeType: result.changeType,
      }),
    );
  }

  return result;
}
