import test from "node:test";
import assert from "node:assert/strict";
import { normalizeAndValidateJobs, REASON_CODES as C } from "./index.mjs";

const codes = (issues) => issues.map((i) => i.code);

test("validation: 배열이 아니면 INVALID_INPUT 오류", () => {
  const { jobs, issues } = normalizeAndValidateJobs({ nope: true });
  assert.equal(jobs.length, 0);
  assert.ok(codes(issues).includes(C.INVALID_INPUT));
  assert.equal(issues[0].severity, "error");
});

test("validation: 빈 목록은 EMPTY_JOB_LIST 경고", () => {
  const { jobs, issues } = normalizeAndValidateJobs([]);
  assert.equal(jobs.length, 0);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, C.EMPTY_JOB_LIST);
  assert.equal(issues[0].severity, "warning");
});

test("validation: 최소 필드만 있는 작업의 기본값 정규화", () => {
  const { jobs, issues } = normalizeAndValidateJobs([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 10 },
  ]);
  assert.equal(issues.length, 0);
  assert.deepEqual(jobs[0].dependencies, []);
  assert.equal(jobs[0].deadlineMs, null);
  assert.equal(jobs[0].deadline, null);
  assert.equal(jobs[0].failures, 0);
  assert.equal(jobs[0].status, "pending");
});

test("validation: id 누락은 INVALID_JOB", () => {
  const { jobs, issues } = normalizeAndValidateJobs([
    { kind: "preview", priority: 1, estimatedSeconds: 1 },
    { id: "   ", kind: "preview", priority: 1, estimatedSeconds: 1 },
  ]);
  assert.equal(jobs.length, 0);
  assert.equal(codes(issues).filter((c) => c === C.INVALID_JOB).length, 2);
});

test("validation: 중복 id는 DUPLICATE_ID 오류이고 첫 작업만 유지", () => {
  const { jobs, issues } = normalizeAndValidateJobs([
    { id: "dup", kind: "preview", priority: 1, estimatedSeconds: 1 },
    { id: "dup", kind: "proxy", priority: 2, estimatedSeconds: 2 },
  ]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].kind, "preview");
  assert.ok(codes(issues).includes(C.DUPLICATE_ID));
});

test("validation: 알 수 없는 종류는 UNKNOWN_KIND", () => {
  const { jobs, issues } = normalizeAndValidateJobs([
    { id: "a", kind: "thumbnail", priority: 1, estimatedSeconds: 1 },
  ]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].kind, "thumbnail");
  assert.ok(codes(issues).includes(C.UNKNOWN_KIND));
});

test("validation: 잘못된 우선순위는 INVALID_PRIORITY 후 0으로 보정", () => {
  const { jobs, issues } = normalizeAndValidateJobs([
    { id: "a", kind: "preview", priority: "high", estimatedSeconds: 1 },
  ]);
  assert.equal(jobs[0].priority, 0);
  assert.ok(codes(issues).includes(C.INVALID_PRIORITY));
});

test("validation: 음수/비숫자 예상 소요초는 INVALID_ESTIMATE_SECONDS 후 0", () => {
  const { jobs, issues } = normalizeAndValidateJobs([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: -3 },
    { id: "b", kind: "preview", priority: 1, estimatedSeconds: "5" },
  ]);
  assert.equal(jobs[0].estimatedSeconds, 0);
  assert.equal(jobs[1].estimatedSeconds, 0);
  assert.equal(codes(issues).filter((c) => c === C.INVALID_ESTIMATE_SECONDS).length, 2);
});

test("validation: 의존성 배열이 아니면 INVALID_DEPENDENCIES", () => {
  const { jobs, issues } = normalizeAndValidateJobs([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: "b" },
  ]);
  assert.deepEqual(jobs[0].dependencies, []);
  assert.ok(codes(issues).includes(C.INVALID_DEPENDENCIES));
});

test("validation: 비문자열 의존성 오류와 중복 의존성 경고 및 제거", () => {
  const { jobs, issues } = normalizeAndValidateJobs([
    {
      id: "a",
      kind: "preview",
      priority: 1,
      estimatedSeconds: 1,
      dependencies: ["b", "b", 42, "b"],
    },
    { id: "b", kind: "preview", priority: 1, estimatedSeconds: 1 },
  ]);
  assert.deepEqual(jobs[0].dependencies, ["b"]);
  assert.ok(codes(issues).includes(C.INVALID_DEPENDENCIES));
  assert.ok(codes(issues).includes(C.DUPLICATE_DEPENDENCY));
});

test("validation: 자기 의존은 SELF_DEPENDENCY 오류", () => {
  const { issues } = normalizeAndValidateJobs([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: ["a"] },
  ]);
  assert.ok(codes(issues).includes(C.SELF_DEPENDENCY));
});

test("validation: 잘못된 마감 시각은 INVALID_DEADLINE 후 null", () => {
  const { jobs, issues } = normalizeAndValidateJobs([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1, deadline: "not-a-date" },
  ]);
  assert.equal(jobs[0].deadlineMs, null);
  assert.ok(codes(issues).includes(C.INVALID_DEADLINE));
});

test("validation: 유효한 마감 시각은 ISO 문자열과 epoch ms로 정규화", () => {
  const iso = "2026-01-01T00:05:00.000Z";
  const ms = Date.parse(iso);
  const { jobs, issues } = normalizeAndValidateJobs([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1, deadline: iso },
    { id: "b", kind: "preview", priority: 1, estimatedSeconds: 1, deadline: ms },
  ]);
  assert.equal(issues.length, 0);
  assert.equal(jobs[0].deadlineMs, ms);
  assert.equal(jobs[0].deadline, iso);
  assert.equal(jobs[1].deadlineMs, ms);
});

test("validation: 잘못된 실패 횟수는 INVALID_FAILURES 후 0", () => {
  const { jobs, issues } = normalizeAndValidateJobs([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1, failures: -1 },
    { id: "b", kind: "preview", priority: 1, estimatedSeconds: 1, failures: 1.5 },
  ]);
  assert.equal(jobs[0].failures, 0);
  assert.equal(jobs[1].failures, 0);
  assert.equal(codes(issues).filter((c) => c === C.INVALID_FAILURES).length, 2);
});

test("validation: 잘못된 상태는 INVALID_STATUS 후 pending", () => {
  const { jobs, issues } = normalizeAndValidateJobs([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1, status: "paused" },
  ]);
  assert.equal(jobs[0].status, "pending");
  assert.ok(codes(issues).includes(C.INVALID_STATUS));
});

test("validation: 작업 항목이 객체가 아니면 INVALID_JOB로 건너뜀", () => {
  const { jobs, issues } = normalizeAndValidateJobs([
    null,
    "job",
    { id: "ok", kind: "export", priority: 1, estimatedSeconds: 1 },
  ]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, "ok");
  assert.equal(codes(issues).filter((c) => c === C.INVALID_JOB).length, 2);
});
