import {
  DEFAULT_OPTIONS,
  REASON_CODES as C,
  issueSortKey,
  makeIssue,
  mergeOptions,
} from "./constants.mjs";
import { normalizeAndValidateJobs } from "./validation.mjs";
import { analyzeGraph } from "./graph.mjs";
import { computePriority, resolveNow } from "./deadline.mjs";
import { evaluateRetry } from "./retry.mjs";

function simulateSchedule({
  runnableJobs,
  doneIds,
  nowMs,
  options,
  retryMap,
}) {
  const byId = new Map(runnableJobs.map((j) => [j.id, j]));
  const remaining = new Set(runnableJobs.map((j) => j.id));
  const completed = new Set(doneIds);
  const running = [];
  const results = new Map();
  const executionOrder = [];
  const slotCount = options.slots;
  let t = 0;
  let guard = 0;

  const depsSatisfied = (job) => job.dependencies.every((dep) => completed.has(dep));

  while ((remaining.size > 0 || running.length > 0) && guard < 100000) {
    guard += 1;

    for (let i = running.length - 1; i >= 0; i -= 1) {
      if (running[i].endTime <= t) {
        completed.add(running[i].id);
        running.splice(i, 1);
      }
    }

    const busySlots = new Set(running.map((r) => r.slot));
    const freeSlots = [];
    for (let s = 0; s < slotCount; s += 1) {
      if (!busySlots.has(s)) freeSlots.push(s);
    }

    const ready = [];
    for (const id of remaining) {
      const job = byId.get(id);
      if (!depsSatisfied(job)) continue;
      const retry = retryMap.get(id);
      const readyAt = retry && retry.required ? retry.delaySeconds : 0;
      if (readyAt <= t) ready.push(job);
    }

    ready.sort((a, b) => {
      const pa = computePriority(a, nowMs, options);
      const pb = computePriority(b, nowMs, options);
      if (pa.effectivePriority !== pb.effectivePriority) {
        return pb.effectivePriority - pa.effectivePriority;
      }
      const da = a.deadlineMs ?? Infinity;
      const db = b.deadlineMs ?? Infinity;
      if (da !== db) return da - db;
      if (a.id < b.id) return -1;
      if (a.id > b.id) return 1;
      return 0;
    });

    if (freeSlots.length > 0 && ready.length > 0) {
      while (freeSlots.length > 0 && ready.length > 0) {
        const job = ready.shift();
        const slot = freeSlots.shift();
        const startSeconds = t;
        const endSeconds = t + job.estimatedSeconds;
        results.set(job.id, { startSeconds, endSeconds, slot });
        executionOrder.push(job.id);
        remaining.delete(job.id);

        if (endSeconds <= t) {
          completed.add(job.id);
          freeSlots.push(slot);
          freeSlots.sort((a, b) => a - b);
        } else {
          running.push({ id: job.id, slot, endTime: endSeconds });
        }
      }
      continue;
    }

    if (remaining.size > 0) {
      let nextReady = Infinity;
      for (const id of remaining) {
        const job = byId.get(id);
        if (!depsSatisfied(job)) continue;
        const retry = retryMap.get(id);
        const readyAt = retry && retry.required ? retry.delaySeconds : 0;
        if (readyAt > t && readyAt < nextReady) nextReady = readyAt;
      }
      const nextEnd = running.length > 0
        ? Math.min(...running.map((r) => r.endTime))
        : Infinity;
      const nextEvent = Math.min(nextReady, nextEnd);
      if (nextEvent !== Infinity) {
        t = nextEvent;
        continue;
      }
      break;
    }

    if (running.length > 0) {
      t = Math.min(...running.map((r) => r.endTime));
      continue;
    }
    break;
  }

  const makespanSeconds = results.size > 0
    ? Math.max(...[...results.values()].map((r) => r.endSeconds))
    : 0;

  return {
    results,
    executionOrder,
    makespanSeconds,
    stalledIds: [...remaining].sort(),
  };
}

/**
 * 렌더 큐 전체 판정: 검증 → 그래프 → 취소 전파 → 재시도/마감 → 슬롯 시뮬레이션 → 분류.
 *
 * @param {Array<object>} rawJobs 합성 작업 목록
 * @param {object} rawOptions 옵션 (slots, now, retry*, promotion*)
 */
export function planQueue(rawJobs, rawOptions = {}) {
  const options = mergeOptions(rawOptions);
  const nowMs = resolveNow(rawOptions.now);
  const issues = [];

  const { jobs, issues: validationIssues } = normalizeAndValidateJobs(rawJobs, options);
  issues.push(...validationIssues);

  const graph = analyzeGraph(jobs, nowMs, options);
  issues.push(...graph.issues);

  const jobById = graph.byId;
  const dependents = graph.dependents;

  // 1) 취소 전파
  const initialCancelled = new Set(
    jobs.filter((j) => j.status === "cancelled").map((j) => j.id),
  );
  if (Array.isArray(rawOptions.cancelledIds)) {
    for (const id of rawOptions.cancelledIds) {
      if (jobById.has(id)) initialCancelled.add(id);
    }
  }
  const cancelledSet = new Set(initialCancelled);
  const propagatedCancelled = new Set();
  const cancelQueue = [...initialCancelled];
  while (cancelQueue.length > 0) {
    const current = cancelQueue.shift();
    for (const dependentId of dependents.get(current) ?? []) {
      const dependent = jobById.get(dependentId);
      if (!dependent) continue;
      if (dependent.status === "succeeded") continue;
      if (cancelledSet.has(dependentId)) continue;
      cancelledSet.add(dependentId);
      propagatedCancelled.add(dependentId);
      cancelQueue.push(dependentId);
    }
  }

  // 2) 완료 작업
  const doneIds = new Set(
    jobs.filter((j) => j.status === "succeeded").map((j) => j.id),
  );

  // 3) 재시도 판정
  const retryMap = new Map();
  const abandonedSet = new Set();
  for (const job of jobs) {
    if (doneIds.has(job.id) || cancelledSet.has(job.id)) continue;
    const retry = evaluateRetry(job, options);
    retryMap.set(job.id, retry);
    if (retry.abandoned) {
      abandonedSet.add(job.id);
      issues.push(
        makeIssue(
          "error",
          C.RETRY_ABANDONED,
          `작업 "${job.id}"은(는) 실패 ${job.failures}회로 재시도 한도(${options.maxRetries}회)에 도달해 포기되었습니다.`,
          [job.id],
          { failures: job.failures, maxRetries: options.maxRetries },
        ),
      );
    }
  }

  // 4) 차단 전파 (순환/누락/포기 작업의 하위 의존 작업)
  const blockedSet = new Set();
  const blockedReasons = new Map();
  const blockQueue = [];
  for (const id of graph.cycleNodes) {
    if (doneIds.has(id) || cancelledSet.has(id)) continue;
    blockedSet.add(id);
    blockedReasons.set(id, [C.CYCLE_DETECTED]);
    blockQueue.push(id);
  }
  for (const id of graph.missingJobIds) {
    if (doneIds.has(id) || cancelledSet.has(id)) continue;
    if (!blockedSet.has(id)) {
      blockedSet.add(id);
      blockedReasons.set(id, [C.MISSING_DEPENDENCY]);
      blockQueue.push(id);
    }
  }
  for (const id of abandonedSet) {
    if (!blockedSet.has(id)) {
      blockedSet.add(id);
      blockedReasons.set(id, [C.RETRY_ABANDONED]);
      blockQueue.push(id);
    }
  }

  while (blockQueue.length > 0) {
    const current = blockQueue.shift();
    for (const dependentId of dependents.get(current) ?? []) {
      const dependent = jobById.get(dependentId);
      if (!dependent) continue;
      if (doneIds.has(dependentId) || cancelledSet.has(dependentId)) continue;
      if (blockedSet.has(dependentId)) continue;
      blockedSet.add(dependentId);
      blockedReasons.set(dependentId, [C.DEPENDENCY_BLOCKED]);
      issues.push(
        makeIssue(
          "warning",
          C.DEPENDENCY_BLOCKED,
          `작업 "${dependentId}"은(는) 선행 작업 "${current}"이(가) 실행되지 않아 차단되었습니다.`,
          [dependentId, current],
          { blockedBy: current },
        ),
      );
      blockQueue.push(dependentId);
    }
  }

  // 5) 취소 전파 이슈
  for (const id of [...propagatedCancelled].sort()) {
    const job = jobById.get(id);
    const cancelledDeps = job.dependencies.filter((dep) => cancelledSet.has(dep));
    issues.push(
      makeIssue(
        "warning",
        C.CANCELLED_PROPAGATED,
        `선행 작업 취소로 인해 작업 "${id}"이(가) 취소되었습니다.`,
        [id, ...cancelledDeps],
        { cancelledDependencies: cancelledDeps },
      ),
    );
  }

  // 6) 실행 가능 작업과 재시도 경고
  const runnableJobs = [];
  for (const job of jobs) {
    if (doneIds.has(job.id)) continue;
    if (cancelledSet.has(job.id)) continue;
    if (blockedSet.has(job.id)) continue;
    runnableJobs.push(job);
    const retry = retryMap.get(job.id);
    if (retry && retry.required) {
      issues.push(
        makeIssue(
          "warning",
          C.RETRY_SCHEDULED,
          `작업 "${job.id}"은(는) 실패 ${job.failures}회 후 ${retry.delaySeconds}초 백오프로 재시도됩니다.${retry.capped ? " (상한 적용)" : ""}`,
          [job.id],
          {
            failures: job.failures,
            delaySeconds: retry.delaySeconds,
            capped: retry.capped,
            nextAttempt: retry.nextAttempt,
          },
        ),
      );
    }
  }

  // 7) 슬롯 시뮬레이션
  const sim = simulateSchedule({
    runnableJobs,
    doneIds,
    nowMs,
    options,
    retryMap,
  });

  if (sim.stalledIds.length > 0) {
    for (const id of sim.stalledIds) {
      blockedSet.add(id);
      blockedReasons.set(id, [C.SCHEDULER_STALLED]);
      issues.push(
        makeIssue(
          "error",
          C.SCHEDULER_STALLED,
          `작업 "${id}"을(를) 실행 순서에 배치하지 못했습니다.`,
          [id],
        ),
      );
    }
  }

  // 8) 마감 승격/초과 판정
  const deadlinePromoted = new Set();
  const deadlineMissed = new Set();
  for (const job of runnableJobs) {
    if (sim.results.has(job.id)) {
      const priorityInfo = computePriority(job, nowMs, options);
      if (priorityInfo.promoted) {
        deadlinePromoted.add(job.id);
        issues.push(
          makeIssue(
            "warning",
            C.DEADLINE_PROMOTED,
            priorityInfo.overdue
              ? `작업 "${job.id}"은(는) 마감 시각이 이미 지나 우선순위가 ${priorityInfo.promotionBoost}만큼 승격되었습니다.`
              : `작업 "${job.id}"은(는) 마감 임박으로 우선순위가 ${priorityInfo.promotionBoost}만큼 승격되었습니다.`,
            [job.id],
            {
              deadline: job.deadline,
              remainingSeconds: priorityInfo.remainingSeconds,
              promotionBoost: priorityInfo.promotionBoost,
            },
          ),
        );
      }
      if (job.deadlineMs !== null) {
        const endMs = nowMs + sim.results.get(job.id).endSeconds * 1000;
        if (endMs > job.deadlineMs) {
          deadlineMissed.add(job.id);
          issues.push(
            makeIssue(
              "warning",
              C.DEADLINE_MISSED,
              `작업 "${job.id}"의 예상 완료 시각이 마감 시각을 ${Math.ceil((endMs - job.deadlineMs) / 1000)}초 초과합니다.`,
              [job.id],
              {
                deadline: job.deadline,
                estimatedEnd: new Date(endMs).toISOString(),
                overrunSeconds: Math.ceil((endMs - job.deadlineMs) / 1000),
              },
            ),
          );
        }
      }
    }
  }

  // 9) 결과 조립
  const outcomeJobs = jobs.map((job) => {
    const priorityInfo = computePriority(job, nowMs, options);
    const retry = retryMap.get(job.id) ?? null;
    const reasonCodes = [];
    let status;
    let startSeconds = null;
    let endSeconds = null;
    let slot = null;
    let attempts = 0;

    if (doneIds.has(job.id)) {
      status = "done";
      startSeconds = 0;
      endSeconds = 0;
      attempts = 1;
    } else if (cancelledSet.has(job.id)) {
      status = "cancelled";
      attempts = job.failures;
      reasonCodes.push(C.CANCELLED_PROPAGATED);
      if (!propagatedCancelled.has(job.id)) reasonCodes.push("CANCELLED_INPUT");
    } else if (blockedSet.has(job.id)) {
      if (abandonedSet.has(job.id)) {
        status = "abandoned";
        reasonCodes.push(C.RETRY_ABANDONED);
        attempts = job.failures;
      } else {
        status = "blocked";
        reasonCodes.push(...(blockedReasons.get(job.id) ?? []));
        attempts = job.failures;
      }
    } else if (sim.results.has(job.id)) {
      const result = sim.results.get(job.id);
      status = "scheduled";
      startSeconds = result.startSeconds;
      endSeconds = result.endSeconds;
      slot = result.slot;
      attempts = job.status === "failed" ? job.failures + 1 : 1;
      if (retry && retry.required) reasonCodes.push(C.RETRY_SCHEDULED);
      if (deadlinePromoted.has(job.id)) reasonCodes.push(C.DEADLINE_PROMOTED);
      if (deadlineMissed.has(job.id)) reasonCodes.push(C.DEADLINE_MISSED);
    } else {
      status = "blocked";
      reasonCodes.push(C.SCHEDULER_STALLED);
      attempts = job.failures;
    }

    const startAt = startSeconds === null ? null : new Date(nowMs + startSeconds * 1000).toISOString();
    const endAt = endSeconds === null ? null : new Date(nowMs + endSeconds * 1000).toISOString();

    return {
      id: job.id,
      kind: job.kind,
      inputStatus: job.status,
      status,
      priority: job.priority,
      effectivePriority: priorityInfo.effectivePriority,
      promoted: priorityInfo.promoted,
      overdue: priorityInfo.overdue,
      deadline: job.deadline,
      remainingSecondsAtStart:
        priorityInfo.remainingSeconds === null ? null : Math.round(priorityInfo.remainingSeconds),
      estimatedSeconds: job.estimatedSeconds,
      dependencies: [...job.dependencies],
      failures: job.failures,
      attempts,
      retry: retry
        ? {
            required: retry.required,
            abandoned: retry.abandoned,
            delaySeconds: retry.delaySeconds,
            capped: retry.capped,
            nextAttempt: retry.nextAttempt,
          }
        : null,
      startSeconds,
      endSeconds,
      startAt,
      endAt,
      slot,
      reasonCodes: [...new Set(reasonCodes)],
    };
  });

  issues.sort((a, b) => {
    const ka = issueSortKey(a);
    const kb = issueSortKey(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.filter((i) => i.severity === "warning").length;
  const verdict = errors > 0 ? "error" : warnings > 0 ? "warning" : "pass";

  const countStatus = (status) => outcomeJobs.filter((j) => j.status === status).length;

  const summary = {
    total: outcomeJobs.length,
    scheduled: countStatus("scheduled"),
    done: countStatus("done"),
    cancelled: countStatus("cancelled"),
    abandoned: countStatus("abandoned"),
    blocked: countStatus("blocked"),
    errors,
    warnings,
    verdict,
    slots: options.slots,
    makespanSeconds: sim.makespanSeconds,
    now: new Date(nowMs).toISOString(),
  };

  return {
    verdict,
    summary,
    options: {
      slots: options.slots,
      retryBaseSeconds: options.retryBaseSeconds,
      retryMultiplier: options.retryMultiplier,
      retryCapSeconds: options.retryCapSeconds,
      maxRetries: options.maxRetries,
      promotionWindowSeconds: options.promotionWindowSeconds,
      promotionBoost: options.promotionBoost,
    },
    issues,
    executionOrder: sim.executionOrder,
    dependencyOrder: graph.topologicalOrder,
    jobs: outcomeJobs,
    makespanSeconds: sim.makespanSeconds,
  };
}

export { DEFAULT_OPTIONS };
