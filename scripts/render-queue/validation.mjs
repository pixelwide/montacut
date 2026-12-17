import {
  VALID_KINDS,
  VALID_STATUSES,
  REASON_CODES as C,
  makeIssue,
} from "./constants.mjs";

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseDeadline(raw) {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, deadlineMs: null, deadline: null };
  }
  let ms;
  if (typeof raw === "number") {
    ms = raw;
  } else if (typeof raw === "string") {
    ms = Date.parse(raw);
  } else {
    return { ok: false, deadlineMs: null, deadline: null };
  }
  if (!Number.isFinite(ms)) {
    return { ok: false, deadlineMs: null, deadline: null };
  }
  return { ok: true, deadlineMs: ms, deadline: new Date(ms).toISOString() };
}

/**
 * 합성 작업 목록을 검증하고 내부 표현으로 정규화한다.
 * 의존성 누락·순환은 graph 단계에서 판정한다.
 */
export function normalizeAndValidateJobs(rawJobs, options = {}) {
  const issues = [];
  if (!Array.isArray(rawJobs)) {
    issues.push(
      makeIssue(
        "error",
        C.INVALID_INPUT,
        "작업 목록은 배열이어야 합니다.",
        [],
        { receivedType: typeof rawJobs },
      ),
    );
    return { jobs: [], issues };
  }

  if (rawJobs.length === 0) {
    issues.push(makeIssue("warning", C.EMPTY_JOB_LIST, "작업 목록이 비어 있습니다.", []));
    return { jobs: [], issues };
  }

  const jobs = [];
  const seenIds = new Set();

  rawJobs.forEach((raw, index) => {
    if (!isPlainObject(raw)) {
      issues.push(
        makeIssue("error", C.INVALID_JOB, `${index + 1}번째 작업이 객체가 아닙니다.`, [], {
          index,
        }),
      );
      return;
    }

    const idOk = typeof raw.id === "string" && raw.id.trim() !== "";
    if (!idOk) {
      issues.push(
        makeIssue("error", C.INVALID_JOB, `${index + 1}번째 작업에 유효한 id가 없습니다.`, [], {
          index,
        }),
      );
      return;
    }
    const id = raw.id.trim();

    if (seenIds.has(id)) {
      issues.push(
        makeIssue("error", C.DUPLICATE_ID, `작업 id "${id}"가 중복되었습니다.`, [id], { index }),
      );
      return;
    }
    seenIds.add(id);

    let kind = raw.kind;
    if (!VALID_KINDS.includes(kind)) {
      issues.push(
        makeIssue(
          "error",
          C.UNKNOWN_KIND,
          `작업 "${id}"의 종류 "${String(raw.kind)}"가 지원되지 않습니다. (${VALID_KINDS.join("/")})`,
          [id],
        ),
      );
      kind = String(raw.kind ?? "unknown");
    }

    let priority = raw.priority;
    if (typeof priority !== "number" || !Number.isFinite(priority)) {
      issues.push(
        makeIssue("error", C.INVALID_PRIORITY, `작업 "${id}"의 우선순위가 숫자가 아닙니다.`, [id]),
      );
      priority = 0;
    }

    let estimatedSeconds = raw.estimatedSeconds;
    if (
      typeof estimatedSeconds !== "number" ||
      !Number.isFinite(estimatedSeconds) ||
      estimatedSeconds < 0
    ) {
      issues.push(
        makeIssue(
          "error",
          C.INVALID_ESTIMATE_SECONDS,
          `작업 "${id}"의 예상 소요초는 0 이상의 숫자여야 합니다.`,
          [id],
        ),
      );
      estimatedSeconds =
        typeof estimatedSeconds === "number" && Number.isFinite(estimatedSeconds) && estimatedSeconds >= 0
          ? estimatedSeconds
          : 0;
    }

    let dependencies = [];
    if (raw.dependencies !== undefined && raw.dependencies !== null) {
      if (!Array.isArray(raw.dependencies)) {
        issues.push(
          makeIssue(
            "error",
            C.INVALID_DEPENDENCIES,
            `작업 "${id}"의 의존 작업 목록은 배열이어야 합니다.`,
            [id],
          ),
        );
      } else {
        const cleaned = [];
        const seenDeps = new Set();
        for (const dep of raw.dependencies) {
          if (typeof dep !== "string" || dep.trim() === "") {
            issues.push(
              makeIssue(
                "error",
                C.INVALID_DEPENDENCIES,
                `작업 "${id}"의 의존 작업 id는 비어 있지 않은 문자열이어야 합니다.`,
                [id],
              ),
            );
            continue;
          }
          const depId = dep.trim();
          if (seenDeps.has(depId)) {
            issues.push(
              makeIssue(
                "warning",
                C.DUPLICATE_DEPENDENCY,
                `작업 "${id}"의 의존 작업 "${depId}"가 중복되어 한 번만 반영합니다.`,
                [id, depId],
              ),
            );
            continue;
          }
          seenDeps.add(depId);
          if (depId === id) {
            issues.push(
              makeIssue("error", C.SELF_DEPENDENCY, `작업 "${id}"이 스스로를 의존합니다.`, [id]),
            );
          }
          cleaned.push(depId);
        }
        dependencies = cleaned;
      }
    }

    const deadlineInfo = parseDeadline(raw.deadline);
    if (!deadlineInfo.ok) {
      issues.push(
        makeIssue(
          "error",
          C.INVALID_DEADLINE,
          `작업 "${id}"의 마감 시각 형식이 올바르지 않습니다.`,
          [id],
        ),
      );
    }

    let failures = raw.failures === undefined || raw.failures === null ? 0 : raw.failures;
    if (
      typeof failures !== "number" ||
      !Number.isInteger(failures) ||
      failures < 0
    ) {
      issues.push(
        makeIssue(
          "error",
          C.INVALID_FAILURES,
          `작업 "${id}"의 실패 횟수는 0 이상의 정수여야 합니다.`,
          [id],
        ),
      );
      failures = 0;
    }

    let status = raw.status === undefined || raw.status === null ? "pending" : raw.status;
    if (!VALID_STATUSES.includes(status)) {
      issues.push(
        makeIssue(
          "error",
          C.INVALID_STATUS,
          `작업 "${id}"의 상태 "${String(raw.status)}"가 지원되지 않습니다. (${VALID_STATUSES.join("/")})`,
          [id],
        ),
      );
      status = "pending";
    }

    jobs.push({
      id,
      kind,
      priority,
      estimatedSeconds,
      dependencies,
      deadlineMs: deadlineInfo.deadlineMs,
      deadline: deadlineInfo.deadline,
      failures,
      status,
      sourceIndex: index,
    });
  });

  return { jobs, issues };
}
