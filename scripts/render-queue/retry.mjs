import { mergeOptions } from "./constants.mjs";

/**
 * 실패 작업의 재시도 백오프와 포기 여부를 판정한다.
 * - failures >= maxRetries 이면 포기(abandoned).
 * - 그 외에는 delay = min(cap, base * multiplier^(failures-1)) (최소 base).
 */
export function evaluateRetry(job, options = {}) {
  const opts = mergeOptions(options);
  const failures = job.failures ?? 0;

  if (job.status !== "failed") {
    return {
      required: false,
      abandoned: false,
      delaySeconds: 0,
      capped: false,
      nextAttempt: null,
      failures,
    };
  }

  if (failures >= opts.maxRetries) {
    return {
      required: false,
      abandoned: true,
      delaySeconds: 0,
      capped: false,
      nextAttempt: null,
      failures,
    };
  }

  const exponent = Math.max(0, failures - 1);
  const rawDelay = opts.retryBaseSeconds * opts.retryMultiplier ** exponent;
  const delaySeconds = Math.min(opts.retryCapSeconds, rawDelay);

  return {
    required: true,
    abandoned: false,
    delaySeconds,
    capped: rawDelay > opts.retryCapSeconds,
    nextAttempt: failures + 1,
    failures,
  };
}
