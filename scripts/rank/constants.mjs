export const WEIGHTS = Object.freeze({
  tagMatch: 0.5,
  quality: 0.2,
  lengthFit: 0.15,
  diversityPenalty: 0.15,
});

export const THRESHOLDS = Object.freeze({
  coverageWarnBelow: 0.8,
  duplicationWarnAbove: 2,
});

export const ROUND_FACTOR = 1e6;

export function round6(value) {
  const rounded = Math.round(value * ROUND_FACTOR) / ROUND_FACTOR;
  return rounded === 0 ? 0 : rounded;
}

export function compareId(a, b) {
  const left = String(a ?? "");
  const right = String(b ?? "");
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}
