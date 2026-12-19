import { RecentRecoveryError } from './errors.mjs';

export function parseTimestampMs(value, label = 'timestamp') {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.getTime();
  if (typeof value === 'string' && value.trim().length > 0) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  throw new RecentRecoveryError(
    'INVALID_INPUT',
    `${label} must be a valid Date, ISO string, or epoch milliseconds`,
  );
}

export function toIsoString(ms) {
  return new Date(ms).toISOString();
}
