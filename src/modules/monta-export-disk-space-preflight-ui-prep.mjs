/**
 * MontaCut export disk-space preflight (pure, DOM-free, deterministic).
 * Platform-dependent concerns (paths, encoders, units) stay at the caller boundary.
 */
export const MODULE_ID = 'monta-export-disk-space-preflight';
export const SCHEMA_VERSION = 1;
export const DEFAULTS = Object.freeze({ safetyMarginRatio: 0.1, includeTempSpace: true });
export const LIMITS = Object.freeze({
  minSafetyMarginRatio: 0,
  maxSafetyMarginRatio: 1,
  minBitrateKbps: 1,
  maxBitrateKbps: 1_000_000,
  minDurationSec: 0.001,
  maxDurationSec: 60 * 60 * 24,
});

export class PreflightInputError extends Error {
  constructor(message, field) {
    super(message);
    this.name = 'PreflightInputError';
    this.code = 'INVALID_INPUT';
    this.field = field;
  }
}

function requireNumber(value, field, { min = 0, max = Infinity, exclusiveMin = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new PreflightInputError(`${field} must be a finite number`, field);
  }
  if (exclusiveMin ? value <= min : value < min) {
    throw new PreflightInputError(`${field} must be ${exclusiveMin ? '>' : '>='} ${min}`, field);
  }
  if (value > max) throw new PreflightInputError(`${field} must be <= ${max}`, field);
  return value;
}

export function normalizeInput(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new PreflightInputError('input must be an object', 'input');
  }
  const bitrateKbps = requireNumber(raw.bitrateKbps, 'bitrateKbps', {
    min: LIMITS.minBitrateKbps,
    max: LIMITS.maxBitrateKbps,
  });
  const durationSec = requireNumber(raw.durationSec, 'durationSec', {
    min: LIMITS.minDurationSec,
    max: LIMITS.maxDurationSec,
  });
  const freeBytes = requireNumber(raw.freeBytes, 'freeBytes', { min: 0 });
  const audioBitrateKbps =
    raw.audioBitrateKbps === undefined
      ? 0
      : requireNumber(raw.audioBitrateKbps, 'audioBitrateKbps', { min: 0, max: LIMITS.maxBitrateKbps });
  const safetyMarginRatio =
    raw.safetyMarginRatio === undefined
      ? DEFAULTS.safetyMarginRatio
      : requireNumber(raw.safetyMarginRatio, 'safetyMarginRatio', {
          min: LIMITS.minSafetyMarginRatio,
          max: LIMITS.maxSafetyMarginRatio,
        });
  const includeTempSpace =
    raw.includeTempSpace === undefined ? DEFAULTS.includeTempSpace : raw.includeTempSpace;
  if (typeof includeTempSpace !== 'boolean') {
    throw new PreflightInputError('includeTempSpace must be a boolean', 'includeTempSpace');
  }
  return { bitrateKbps, audioBitrateKbps, durationSec, freeBytes, safetyMarginRatio, includeTempSpace };
}

export function estimateOutputBytes({ bitrateKbps, audioBitrateKbps = 0, durationSec }) {
  const totalKbps = bitrateKbps + audioBitrateKbps;
  return Math.ceil((totalKbps * 1000 * durationSec) / 8);
}

export function assessExportDiskSpace(rawInput) {
  const input = normalizeInput(rawInput);
  const outputBytes = estimateOutputBytes(input);
  const tempBytes = input.includeTempSpace ? outputBytes : 0;
  const writeBytes = outputBytes + tempBytes;
  const requiredBytes = Math.ceil(writeBytes * (1 + input.safetyMarginRatio));
  const shortfallBytes = Math.max(0, requiredBytes - input.freeBytes);

  let status = 'proceed';
  if (shortfallBytes > 0) status = input.freeBytes >= writeBytes ? 'warn' : 'block';

  const recommendations = [];
  if (shortfallBytes > 0) {
    const totalKbps = input.bitrateKbps + input.audioBitrateKbps;
    const suggestedTotalKbps = Math.floor((totalKbps * input.freeBytes) / requiredBytes);
    recommendations.push({
      type: 'lower_quality',
      suggestedBitrateKbps: Math.max(0, suggestedTotalKbps - input.audioBitrateKbps),
    });
    recommendations.push({ type: 'change_location', requiredFreeBytes: requiredBytes });
  }

  return {
    moduleId: MODULE_ID,
    schemaVersion: SCHEMA_VERSION,
    input,
    estimate: { outputBytes, tempBytes, writeBytes, requiredBytes },
    disk: { freeBytes: input.freeBytes, shortfallBytes },
    status,
    recommendations,
  };
}

export function serializeAssessment(assessment) {
  const valid = assessExportDiskSpace(assessment?.input ?? assessment);
  return JSON.stringify(valid);
}

export function deserializeAssessment(serialized) {
  if (typeof serialized !== 'string') {
    throw new PreflightInputError('serialized assessment must be a string', 'serialized');
  }
  let parsed;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new PreflightInputError('serialized assessment is not valid JSON', 'serialized');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.moduleId !== MODULE_ID || parsed.schemaVersion !== SCHEMA_VERSION) {
    throw new PreflightInputError('unexpected assessment envelope', 'serialized');
  }
  const recomputed = assessExportDiskSpace(parsed.input);
  if (
    parsed.status !== recomputed.status ||
    parsed.estimate?.requiredBytes !== recomputed.estimate.requiredBytes ||
    parsed.disk?.shortfallBytes !== recomputed.disk.shortfallBytes
  ) {
    throw new PreflightInputError('serialized assessment does not match recomputation', 'serialized');
  }
  return recomputed;
}

/** Same operation described as a recipe for AI API / automation callers. */
export function getOperationRecipe() {
  return {
    id: MODULE_ID,
    version: SCHEMA_VERSION,
    kind: 'pure-operation',
    pure: true,
    deterministic: true,
    platformIndependent: true,
    input: {
      bitrateKbps: 'number > 0 (video bitrate)',
      audioBitrateKbps: 'number >= 0 (default 0)',
      durationSec: 'number > 0',
      freeBytes: 'number >= 0 (target disk free space)',
      safetyMarginRatio: 'number in [0,1] (default 0.1)',
      includeTempSpace: 'boolean (default true)',
    },
    output: ['status: proceed|warn|block', 'estimate', 'disk.shortfallBytes', 'recommendations'],
    example: {
      bitrateKbps: 8000,
      audioBitrateKbps: 192,
      durationSec: 60,
      freeBytes: 100_000_000,
      safetyMarginRatio: 0.1,
      includeTempSpace: true,
    },
  };
}

export function runOperation(input) {
  return assessExportDiskSpace(input);
}
