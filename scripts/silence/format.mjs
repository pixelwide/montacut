export function trimNumber(value, digits = 3) {
  if (!Number.isFinite(value)) return String(value);
  const rounded = Number(value.toFixed(digits));
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

export function formatSeconds(value, digits = 3) {
  if (!Number.isFinite(value)) return '?';
  const fixed = value.toFixed(digits);
  return Object.is(Number(fixed), -0) ? (0).toFixed(digits) : fixed;
}

export function formatRatio(value, digits = 1) {
  if (!Number.isFinite(value)) return '?';
  return `${(value * 100).toFixed(digits)}%`;
}
