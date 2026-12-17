export const VALID_KINDS = Object.freeze(["preview", "proxy", "final", "export"]);
export const VALID_STATUSES = Object.freeze([
  "pending",
  "running",
  "succeeded",
  "failed",
  "cancelled",
]);

export const DEFAULT_OPTIONS = Object.freeze({
  slots: 2,
  retryBaseSeconds: 5,
  retryMultiplier: 2,
  retryCapSeconds: 15,
  maxRetries: 4,
  promotionWindowSeconds: 900,
  promotionBoost: 10,
});

export const REASON_CODES = Object.freeze({
  INVALID_INPUT: "INVALID_INPUT",
  EMPTY_JOB_LIST: "EMPTY_JOB_LIST",
  INVALID_JOB: "INVALID_JOB",
  DUPLICATE_ID: "DUPLICATE_ID",
  UNKNOWN_KIND: "UNKNOWN_KIND",
  INVALID_PRIORITY: "INVALID_PRIORITY",
  INVALID_ESTIMATE_SECONDS: "INVALID_ESTIMATE_SECONDS",
  INVALID_DEPENDENCIES: "INVALID_DEPENDENCIES",
  DUPLICATE_DEPENDENCY: "DUPLICATE_DEPENDENCY",
  SELF_DEPENDENCY: "SELF_DEPENDENCY",
  INVALID_DEADLINE: "INVALID_DEADLINE",
  INVALID_FAILURES: "INVALID_FAILURES",
  INVALID_STATUS: "INVALID_STATUS",
  MISSING_DEPENDENCY: "MISSING_DEPENDENCY",
  CYCLE_DETECTED: "CYCLE_DETECTED",
  CANCELLED_PROPAGATED: "CANCELLED_PROPAGATED",
  DEPENDENCY_BLOCKED: "DEPENDENCY_BLOCKED",
  RETRY_SCHEDULED: "RETRY_SCHEDULED",
  RETRY_ABANDONED: "RETRY_ABANDONED",
  DEADLINE_PROMOTED: "DEADLINE_PROMOTED",
  DEADLINE_MISSED: "DEADLINE_MISSED",
  SCHEDULER_STALLED: "SCHEDULER_STALLED",
});

export function mergeOptions(options = {}) {
  const merged = { ...DEFAULT_OPTIONS, ...(options || {}) };
  merged.slots = Number.isFinite(Number(merged.slots))
    ? Math.max(1, Math.floor(Number(merged.slots)))
    : DEFAULT_OPTIONS.slots;
  merged.retryBaseSeconds = toNonNegative(merged.retryBaseSeconds, DEFAULT_OPTIONS.retryBaseSeconds);
  merged.retryMultiplier = toPositive(merged.retryMultiplier, DEFAULT_OPTIONS.retryMultiplier);
  merged.retryCapSeconds = toNonNegative(merged.retryCapSeconds, DEFAULT_OPTIONS.retryCapSeconds);
  merged.maxRetries = Number.isFinite(Number(merged.maxRetries))
    ? Math.max(0, Math.floor(Number(merged.maxRetries)))
    : DEFAULT_OPTIONS.maxRetries;
  merged.promotionWindowSeconds = toNonNegative(
    merged.promotionWindowSeconds,
    DEFAULT_OPTIONS.promotionWindowSeconds,
  );
  merged.promotionBoost = Number.isFinite(Number(merged.promotionBoost))
    ? Number(merged.promotionBoost)
    : DEFAULT_OPTIONS.promotionBoost;
  return merged;
}

function toNonNegative(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function toPositive(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function makeIssue(severity, code, message, jobIds = [], details = undefined) {
  const issue = { severity, code, message, jobIds: [...jobIds] };
  if (details !== undefined) issue.details = details;
  return issue;
}

export function issueSortKey(issue) {
  const rank = issue.severity === "error" ? 0 : issue.severity === "warning" ? 1 : 2;
  return `${rank}|${issue.code}|${issue.jobIds.join(",")}|${issue.message}`;
}
