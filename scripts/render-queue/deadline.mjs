import { mergeOptions } from "./constants.mjs";

export function resolveNow(now) {
  if (now instanceof Date) {
    const ms = now.getTime();
    if (Number.isFinite(ms)) return ms;
  }
  if (typeof now === "number" && Number.isFinite(now)) return now;
  if (typeof now === "string") {
    const ms = Date.parse(now);
    if (Number.isFinite(ms)) return ms;
  }
  return Date.now();
}

/**
 * 마감 임박(또는 이미 지난) 작업에 우선순위 승격을 적용한다.
 */
export function computePriority(job, nowMs, options = {}) {
  const opts = mergeOptions(options);
  let promoted = false;
  let overdue = false;
  let remainingSeconds = null;

  if (job.deadlineMs !== null && job.deadlineMs !== undefined) {
    remainingSeconds = (job.deadlineMs - nowMs) / 1000;
    overdue = remainingSeconds <= 0;
    if (remainingSeconds <= opts.promotionWindowSeconds) {
      promoted = true;
    }
  }

  const effectivePriority = promoted ? job.priority + opts.promotionBoost : job.priority;
  return {
    effectivePriority,
    promoted,
    overdue,
    remainingSeconds,
    promotionBoost: promoted ? opts.promotionBoost : 0,
  };
}

export function compareJobs(a, b, nowMs, options = {}) {
  const opts = mergeOptions(options);
  const pa = computePriority(a, nowMs, opts);
  const pb = computePriority(b, nowMs, opts);

  if (pa.effectivePriority !== pb.effectivePriority) {
    return pb.effectivePriority - pa.effectivePriority;
  }

  const da = a.deadlineMs ?? Infinity;
  const db = b.deadlineMs ?? Infinity;
  if (da !== db) return da - db;

  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}
