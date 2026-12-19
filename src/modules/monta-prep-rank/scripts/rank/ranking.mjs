import { WEIGHTS, round6, compareId } from "./constants.mjs";

function clamp01(value) {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function jaccardSimilarity(a = [], b = []) {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size === 0 && setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection += 1;
  }
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

export function computeDiversityPenalty(clip, neighbors = []) {
  if (!Array.isArray(neighbors) || neighbors.length === 0) return 0;
  let maxPenalty = 0;
  for (const neighbor of neighbors) {
    if (!neighbor) continue;
    let penalty = 0;
    if (clip.place && neighbor.place && clip.place === neighbor.place) {
      penalty += 0.5;
    }
    penalty += 0.5 * jaccardSimilarity(clip.people ?? [], neighbor.people ?? []);
    if (penalty > maxPenalty) maxPenalty = penalty;
  }
  return round6(clamp01(maxPenalty));
}

export function scoreClip(clip, segment, options = {}) {
  const requiredTags = Array.isArray(segment?.requiredTags) ? segment.requiredTags : [];
  const clipTags = new Set(clip.tags ?? []);
  const matchedTags = requiredTags.filter((tag) => clipTags.has(tag));
  const missingTags = requiredTags.filter((tag) => !clipTags.has(tag));

  const tagMatchRaw = requiredTags.length === 0 ? 1 : matchedTags.length / requiredTags.length;
  const qualityRaw = clamp01(Number(clip.quality) || 0);
  const durationMs = clip.endMs - clip.startMs;
  const desiredDurationMs = segment?.desiredDurationMs;
  const lengthFitRaw =
    Number.isFinite(desiredDurationMs) && desiredDurationMs > 0
      ? Math.max(0, 1 - Math.abs(durationMs - desiredDurationMs) / desiredDurationMs)
      : 1;
  const diversityRaw = computeDiversityPenalty(clip, options.neighbors ?? []);

  const breakdown = {
    tagMatch: {
      raw: round6(tagMatchRaw),
      weight: WEIGHTS.tagMatch,
      contribution: round6(tagMatchRaw * WEIGHTS.tagMatch),
    },
    quality: {
      raw: round6(qualityRaw),
      weight: WEIGHTS.quality,
      contribution: round6(qualityRaw * WEIGHTS.quality),
    },
    lengthFit: {
      raw: round6(lengthFitRaw),
      weight: WEIGHTS.lengthFit,
      contribution: round6(lengthFitRaw * WEIGHTS.lengthFit),
    },
    diversityPenalty: {
      raw: round6(diversityRaw),
      weight: WEIGHTS.diversityPenalty,
      contribution: round6(-diversityRaw * WEIGHTS.diversityPenalty),
    },
  };

  const totalScore = round6(
    breakdown.tagMatch.contribution +
      breakdown.quality.contribution +
      breakdown.lengthFit.contribution +
      breakdown.diversityPenalty.contribution
  );

  return {
    clipId: clip.id,
    totalScore,
    breakdown,
    matchedTags,
    missingTags,
    durationMs,
  };
}

export function rankClips(clips, segment, options = {}) {
  const scored = (clips ?? []).map((clip) => scoreClip(clip, segment, options));
  scored.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    return compareId(a.clipId, b.clipId);
  });
  return scored.map((entry, index) => ({ rank: index + 1, ...entry }));
}
