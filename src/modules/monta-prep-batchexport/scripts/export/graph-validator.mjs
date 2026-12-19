/**
 * 몬타컷 배치 내보내기 작업 그래프·실패 격리 검사기 (순수 함수 프로토타입)
 *
 * - 외부 의존성 없음, 네트워크/파일/시간 호출 없음. 입력만으로 결정적 결과를 반환한다.
 * - 모든 검사 결과는 { code, severity, ... } 형태이며, 항목별 사유 코드를 포함한다.
 * - 심각도는 'error' | 'warning' 두 가지뿐이다.
 */

export const SEVERITY = Object.freeze({
  ERROR: 'error',
  WARNING: 'warning',
});

export const REASON = Object.freeze({
  // 그래프 구조
  DUPLICATE_JOB_ID: 'E_DUPLICATE_JOB_ID',
  INVALID_JOB: 'E_INVALID_JOB',
  UNKNOWN_DEPENDENCY: 'E_UNKNOWN_DEPENDENCY',
  DEPENDENCY_CYCLE: 'E_DEPENDENCY_CYCLE',
  // 배치/동시성 설정
  INVALID_BATCH: 'E_INVALID_BATCH',
  INVALID_CONCURRENCY_LIMIT: 'E_INVALID_CONCURRENCY_LIMIT',
  CONCURRENCY_LIMIT_EXCEEDED: 'E_CONCURRENCY_LIMIT_EXCEEDED',
  // 작업별 실행 계획 사유 코드
  ALREADY_COMPLETED_SKIP: 'ALREADY_COMPLETED_SKIP',
  RETRY_FAILED: 'RETRY_FAILED',
  READY: 'READY',
  ISOLATED_BY_FAILED_DEPENDENCY: 'ISOLATED_BY_FAILED_DEPENDENCY',
  ISOLATED_BY_CYCLE: 'ISOLATED_BY_CYCLE',
  ISOLATED_BY_UNKNOWN_DEPENDENCY: 'ISOLATED_BY_UNKNOWN_DEPENDENCY',
  // 경고
  UNKNOWN_COMPLETED_ID: 'W_UNKNOWN_COMPLETED_ID',
  UNKNOWN_FAILED_ID: 'W_UNKNOWN_FAILED_ID',
  COMPLETED_AND_FAILED: 'W_COMPLETED_AND_FAILED',
  UNKNOWN_TRACE_JOB: 'W_UNKNOWN_TRACE_JOB',
  UNKNOWN_TRACE_EVENT: 'W_UNKNOWN_TRACE_EVENT',
  DUPLICATE_START: 'W_DUPLICATE_START',
  FINISH_WITHOUT_START: 'W_FINISH_WITHOUT_START',
  UNFINISHED_ACTIVE_JOBS: 'W_UNFINISHED_ACTIVE_JOBS',
});

export const STATUS = Object.freeze({
  COMPLETED_SKIP: 'completed-skip',
  RETRY: 'retry',
  RUN: 'run',
  ISOLATED: 'isolated',
});

function finding(code, severity, message, extra = {}) {
  return { code, severity, message, ...extra };
}

function canonicalCycleKey(cycle) {
  if (cycle.length === 0) return '';
  let best = 0;
  for (let i = 1; i < cycle.length; i += 1) {
    if (cycle[i] < cycle[best]) best = i;
  }
  // 구분자 문자열 join은 id에 '->'가 포함되면 서로 다른 순환이 같은 키로 충돌할 수 있다.
  return JSON.stringify([...cycle.slice(best), ...cycle.slice(0, best)]);
}

function normalizeJobs(batch) {
  const rawJobs = Array.isArray(batch?.jobs) ? batch.jobs : [];
  const findings = [];
  const jobs = [];
  const seen = new Set();
  const duplicates = new Set();

  for (const raw of rawJobs) {
    if (!raw || typeof raw.id !== 'string' || raw.id.length === 0) {
      findings.push(
        finding(REASON.INVALID_JOB, SEVERITY.ERROR, '작업 id가 없는 항목이 있습니다.', {
          jobId: null,
        }),
      );
      continue;
    }
    if (seen.has(raw.id)) {
      if (!duplicates.has(raw.id)) {
        duplicates.add(raw.id);
        findings.push(
          finding(REASON.DUPLICATE_JOB_ID, SEVERITY.ERROR, `작업 id가 중복되었습니다: ${raw.id}`, {
            jobId: raw.id,
          }),
        );
      }
      continue;
    }
    seen.add(raw.id);
    const deps = Array.isArray(raw.deps) ? raw.deps.filter((d) => typeof d === 'string') : [];
    jobs.push({ id: raw.id, deps: [...new Set(deps)] });
  }

  return { jobs, findings };
}

/**
 * 의존성 그래프의 구조적 문제(중복 id, 알 수 없는 의존성, 순환)를 검사한다.
 * @param {Array<{id: string, deps?: string[]}>} jobs
 * @returns {{ findings: object[], cycles: string[][], cycleJobIds: Set<string> }}
 */
export function inspectGraph(jobs) {
  const findings = [];
  const rawList = Array.isArray(jobs) ? jobs : [];
  // 직접 호출 시에도 비배열·희소 배열·잘못된 항목에 예외가 나지 않도록 정규화한다.
  const normalizedJobs = [];
  const seenIds = new Set();
  for (let i = 0; i < rawList.length; i += 1) {
    const raw = rawList[i];
    if (!raw || typeof raw.id !== 'string' || raw.id.length === 0) continue;
    if (seenIds.has(raw.id)) continue;
    seenIds.add(raw.id);
    const deps = Array.isArray(raw.deps) ? raw.deps.filter((d) => typeof d === 'string') : [];
    normalizedJobs.push({ id: raw.id, deps: [...new Set(deps)] });
  }
  const ids = new Set(normalizedJobs.map((j) => j.id));

  for (const job of normalizedJobs) {
    for (const dep of job.deps) {
      if (!ids.has(dep)) {
        findings.push(
          finding(
            REASON.UNKNOWN_DEPENDENCY,
            SEVERITY.ERROR,
            `작업 ${job.id}이(가) 존재하지 않는 의존성 ${dep}을(를) 참조합니다.`,
            { jobId: job.id, dependencyId: dep },
          ),
        );
      }
    }
  }

  // DFS로 순환을 찾는다. (job -> dep 방향)
  const depMap = new Map(normalizedJobs.map((j) => [j.id, j.deps.filter((d) => ids.has(d))]));
  const state = new Map(); // 0/undefined=미방문, 1=방문중, 2=완료
  const stack = [];
  const cycles = [];
  const seenKeys = new Set();

  const visit = (id) => {
    state.set(id, 1);
    stack.push(id);
    for (const dep of depMap.get(id) ?? []) {
      const depState = state.get(dep) ?? 0;
      if (depState === 0) {
        visit(dep);
      } else if (depState === 1) {
        const start = stack.indexOf(dep);
        const cycle = stack.slice(start);
        const key = canonicalCycleKey(cycle);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          cycles.push(cycle);
        }
      }
    }
    stack.pop();
    state.set(id, 2);
  };

  for (const job of normalizedJobs) {
    if ((state.get(job.id) ?? 0) === 0) visit(job.id);
  }

  const cycleJobIds = new Set();
  for (const cycle of cycles) {
    for (const id of cycle) cycleJobIds.add(id);
    findings.push(
      finding(
        REASON.DEPENDENCY_CYCLE,
        SEVERITY.ERROR,
        `의존성 순환이 있습니다: ${cycle.join(' -> ')}`,
        { jobId: cycle[0], cycle: [...cycle], jobIds: [...cycle] },
      ),
    );
  }

  return { findings, cycles, cycleJobIds };
}

/**
 * 이전 시도 상태(완료/실패)와 그래프를 바탕으로 각 작업의 실행 계획을 세운다.
 * - 완료 작업은 재시도에서도 항상 건너뛴다.
 * - 실패 작업의 하위 의존 작업은 격리되고, 독립 작업은 계속 실행 대상이 된다.
 * - 순환에 속한 작업과 그 하위 작업도 격리한다.
 */
export function planBatch(batch) {
  const { jobs, findings: normalizeFindings } = normalizeJobs(batch);
  const { findings: graphFindings, cycleJobIds } = inspectGraph(jobs);
  const findings = [...normalizeFindings, ...graphFindings];

  const ids = new Set(jobs.map((j) => j.id));
  const completed = new Set();
  const failed = new Set();

  for (const id of Array.isArray(batch?.completedIds) ? batch.completedIds : []) {
    if (!ids.has(id)) {
      findings.push(
        finding(REASON.UNKNOWN_COMPLETED_ID, SEVERITY.WARNING, `완료 목록에 없는 작업 id가 있습니다: ${id}`, {
          jobId: id,
        }),
      );
      continue;
    }
    completed.add(id);
  }
  for (const id of Array.isArray(batch?.failedIds) ? batch.failedIds : []) {
    if (!ids.has(id)) {
      findings.push(
        finding(REASON.UNKNOWN_FAILED_ID, SEVERITY.WARNING, `실패 목록에 없는 작업 id가 있습니다: ${id}`, {
          jobId: id,
        }),
      );
      continue;
    }
    if (completed.has(id)) {
      findings.push(
        finding(
          REASON.COMPLETED_AND_FAILED,
          SEVERITY.WARNING,
          `작업 ${id}이(가) 완료·실패 목록에 모두 있습니다. 완료를 우선해 재실행하지 않습니다.`,
          { jobId: id },
        ),
      );
      // 완료가 우선이므로 실패 집합에는 넣지 않는다(하위 격리 전파 방지).
      continue;
    }
    failed.add(id);
  }

  const jobById = new Map(jobs.map((j) => [j.id, j]));
  const isolatedReason = new Map();

  for (const id of cycleJobIds) {
    if (!completed.has(id) && !failed.has(id)) {
      isolatedReason.set(id, REASON.ISOLATED_BY_CYCLE);
    }
  }

  // 격리 전파가 더 이상 늘지 않을 때까지 반복한다.
  let changed = true;
  while (changed) {
    changed = false;
    for (const job of jobs) {
      if (completed.has(job.id) || failed.has(job.id) || isolatedReason.has(job.id)) continue;
      let reason = null;
      for (const dep of job.deps) {
        if (!ids.has(dep)) {
          reason = REASON.ISOLATED_BY_UNKNOWN_DEPENDENCY;
          break;
        }
        if (failed.has(dep)) {
          reason = REASON.ISOLATED_BY_FAILED_DEPENDENCY;
          break;
        }
        if (isolatedReason.has(dep)) {
          reason = isolatedReason.get(dep);
          break;
        }
      }
      if (reason) {
        isolatedReason.set(job.id, reason);
        changed = true;
      }
    }
  }

  const decisions = jobs.map((job) => {
    if (completed.has(job.id)) {
      return { id: job.id, status: STATUS.COMPLETED_SKIP, reasonCode: REASON.ALREADY_COMPLETED_SKIP };
    }
    if (failed.has(job.id)) {
      return { id: job.id, status: STATUS.RETRY, reasonCode: REASON.RETRY_FAILED };
    }
    if (isolatedReason.has(job.id)) {
      return { id: job.id, status: STATUS.ISOLATED, reasonCode: isolatedReason.get(job.id) };
    }
    return { id: job.id, status: STATUS.RUN, reasonCode: REASON.READY };
  });

  // 방어적 검증: 완료 작업은 어떤 경우에도 실행 대상에 없어야 한다.
  const toRun = decisions
    .filter((d) => d.status === STATUS.RUN || d.status === STATUS.RETRY)
    .map((d) => d.id)
    .filter((id) => !completed.has(id));

  const counts = {
    [STATUS.COMPLETED_SKIP]: 0,
    [STATUS.RETRY]: 0,
    [STATUS.RUN]: 0,
    [STATUS.ISOLATED]: 0,
  };
  for (const d of decisions) counts[d.status] += 1;

  return { decisions, toRun, counts, findings, completed: [...completed], failed: [...failed] };
}

/**
 * 실행 추적(trace)에서 동시 실행 상한 위반을 검사한다.
 * trace 항목: { seq: number, type: 'start' | 'finish', jobId: string }
 */
export function checkConcurrency(trace, maxConcurrency, knownJobIds = null) {
  const findings = [];
  if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
    findings.push(
      finding(
        REASON.INVALID_CONCURRENCY_LIMIT,
        SEVERITY.ERROR,
        `동시 실행 상한이 1 이상의 정수가 아닙니다: ${String(maxConcurrency)}`,
        { limit: maxConcurrency },
      ),
    );
    return { findings, maxObserved: 0, violations: 0 };
  }
  if (!Array.isArray(trace)) {
    return { findings, maxObserved: 0, violations: 0 };
  }

  const known =
    knownJobIds instanceof Set
      ? knownJobIds
      : Array.isArray(knownJobIds)
        ? new Set(knownJobIds)
        : knownJobIds && typeof knownJobIds.has === 'function'
          ? knownJobIds
          : null;

  const active = new Set();
  const events = Array.from(trace, (event, index) => ({
    ...(event && typeof event === 'object' ? event : {}),
    __index: index,
  })).sort((a, b) => {
    const sa = Number.isFinite(a.seq) ? a.seq : a.__index;
    const sb = Number.isFinite(b.seq) ? b.seq : b.__index;
    return sa - sb || a.__index - b.__index;
  });

  let maxObserved = 0;
  let violations = 0;

  for (const event of events) {
    const { seq, type, jobId } = event;
    if (known && !known.has(jobId)) {
      findings.push(
        finding(REASON.UNKNOWN_TRACE_JOB, SEVERITY.WARNING, `추적에 알 수 없는 작업 id가 있습니다: ${String(jobId)}`, {
          jobId: jobId ?? null,
          seq: seq ?? null,
        }),
      );
    }
    if (type === 'start') {
      if (active.has(jobId)) {
        findings.push(
          finding(REASON.DUPLICATE_START, SEVERITY.WARNING, `작업 ${jobId}이(가) 이미 실행 중인데 다시 시작되었습니다.`, {
            jobId,
            seq: seq ?? null,
          }),
        );
      } else {
        active.add(jobId);
      }
      if (active.size > maxObserved) maxObserved = active.size;
      if (active.size > maxConcurrency) {
        violations += 1;
        findings.push(
          finding(
            REASON.CONCURRENCY_LIMIT_EXCEEDED,
            SEVERITY.ERROR,
            `동시 실행 상한(${maxConcurrency})을 초과했습니다: ${active.size}개 실행 중`,
            {
              seq: seq ?? null,
              jobId: jobId ?? null,
              limit: maxConcurrency,
              activeCount: active.size,
              activeJobIds: [...active].sort(),
            },
          ),
        );
      }
    } else if (type === 'finish') {
      if (!active.has(jobId)) {
        findings.push(
          finding(REASON.FINISH_WITHOUT_START, SEVERITY.WARNING, `시작 기록 없이 종료된 작업이 있습니다: ${jobId}`, {
            jobId,
            seq: seq ?? null,
          }),
        );
      } else {
        active.delete(jobId);
      }
    } else {
      findings.push(
        finding(REASON.UNKNOWN_TRACE_EVENT, SEVERITY.WARNING, `알 수 없는 추적 이벤트 유형입니다: ${String(type)}`, {
          jobId: jobId ?? null,
          seq: seq ?? null,
        }),
      );
    }
  }

  if (active.size > 0) {
    findings.push(
      finding(REASON.UNFINISHED_ACTIVE_JOBS, SEVERITY.WARNING, `종료되지 않은 실행 중 작업이 있습니다: ${[...active].sort().join(', ')}`, {
        activeJobIds: [...active].sort(),
      }),
    );
  }

  return { findings, maxObserved, violations };
}

/**
 * 배치 전체를 검사해 오류/경고 목록과 작업별 계획을 반환한다.
 * @param {{
 *   maxConcurrency?: number,
 *   jobs?: Array<{id: string, deps?: string[]}>,
 *   completedIds?: string[],
 *   failedIds?: string[],
 *   trace?: Array<{seq?: number, type: 'start'|'finish', jobId: string}>
 * }} batch
 */
export function validateBatch(batch) {
  const findings = [];
  const base = batch && typeof batch === 'object' ? batch : {};

  if (!Array.isArray(base.jobs)) {
    findings.push(
      finding(REASON.INVALID_BATCH, SEVERITY.ERROR, 'jobs가 배열이 아닙니다.', {}),
    );
  }
  const maxConcurrency = base.maxConcurrency;
  if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
    findings.push(
      finding(
        REASON.INVALID_CONCURRENCY_LIMIT,
        SEVERITY.ERROR,
        `동시 실행 상한이 1 이상의 정수가 아닙니다: ${String(maxConcurrency)}`,
        { limit: maxConcurrency },
      ),
    );
  }

  const plan = planBatch(base);
  findings.push(...plan.findings);

  const knownJobIds = new Set(plan.decisions.map((d) => d.id));
  const concurrency = checkConcurrency(base.trace, maxConcurrency, knownJobIds);
  if (Array.isArray(base.trace)) {
    // checkConcurrency가 이미 상한 오류를 넣었을 수 있으므로 중복만 제거한다.
    const hasLimitError = findings.some((f) => f.code === REASON.INVALID_CONCURRENCY_LIMIT);
    for (const f of concurrency.findings) {
      if (f.code === REASON.INVALID_CONCURRENCY_LIMIT && hasLimitError) continue;
      findings.push(f);
    }
  }

  const errors = findings.filter((f) => f.severity === SEVERITY.ERROR);
  const warnings = findings.filter((f) => f.severity === SEVERITY.WARNING);

  return {
    ok: errors.length === 0,
    decisions: plan.decisions,
    toRun: plan.toRun,
    counts: plan.counts,
    findings,
    errors,
    warnings,
    concurrency: {
      maxObserved: concurrency.maxObserved,
      violations: concurrency.violations,
    },
  };
}
