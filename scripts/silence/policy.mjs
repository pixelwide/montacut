export const DEFAULT_POLICY = Object.freeze({
  minSilence: 0.5,
  paddingBefore: 0.1,
  paddingAfter: 0.1,
  minRemaining: 0.5,
  maxCutRatio: 0.5,
});

const POLICY_KEYS = [
  'minSilence',
  'paddingBefore',
  'paddingAfter',
  'minRemaining',
  'maxCutRatio',
];

export function normalizePolicy(policy = {}) {
  if (policy === null || typeof policy !== 'object' || Array.isArray(policy)) {
    throw new TypeError('policy must be an object');
  }
  const merged = { ...DEFAULT_POLICY, ...policy };
  for (const key of POLICY_KEYS) {
    if (!Number.isFinite(merged[key])) {
      throw new TypeError(`policy.${key} must be a finite number`);
    }
  }
  for (const key of ['minSilence', 'paddingBefore', 'paddingAfter', 'minRemaining']) {
    if (merged[key] < 0) {
      throw new RangeError(`policy.${key} must be greater than or equal to 0`);
    }
  }
  if (merged.maxCutRatio < 0 || merged.maxCutRatio > 1) {
    throw new RangeError('policy.maxCutRatio must be between 0 and 1');
  }
  return merged;
}
