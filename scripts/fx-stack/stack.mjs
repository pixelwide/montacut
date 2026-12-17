export function isEffectActive(effect) {
  if (!effect || typeof effect !== "object") return false;
  return effect.enabled !== false && effect.bypass !== true;
}

export function isLayerActive(layer) {
  if (!layer || typeof layer !== "object") return false;
  return layer.enabled !== false && layer.bypass !== true;
}

export function inactiveReason(effect) {
  if (!effect || typeof effect !== "object") return null;
  if (effect.enabled === false) return "비활성";
  if (effect.bypass === true) return "우회";
  return null;
}

export function normalizeEffects(container) {
  return Array.isArray(container && container.effects) ? container.effects : [];
}

export function buildStackSummary(stack, kind) {
  const effects = normalizeEffects(stack);
  const activeChain = [];
  const ignoredEffects = [];
  for (const effect of effects) {
    if (isEffectActive(effect)) {
      activeChain.push({ effectId: effect.id ?? null, type: effect.type ?? null });
    } else {
      ignoredEffects.push({
        effectId: effect && effect.id !== undefined ? effect.id : null,
        type: effect && effect.type !== undefined ? effect.type : null,
        reason: inactiveReason(effect) ?? "비활성",
      });
    }
  }
  return {
    targetKind: kind,
    targetId: stack && stack.id !== undefined ? stack.id : null,
    activeChain,
    ignoredEffects,
  };
}
