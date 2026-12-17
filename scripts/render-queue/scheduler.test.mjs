import test from "node:test";
import assert from "node:assert/strict";
import { planQueue, REASON_CODES as C } from "./index.mjs";

const NOW = "2026-01-01T00:00:00Z";
const NOW_MS = Date.parse(NOW);

function j(id, overrides = {}) {
  return {
    id,
    kind: "preview",
    priority: 1,
    estimatedSeconds: 10,
    dependencies: [],
    deadline: null,
    failures: 0,
    status: "pending",
    ...overrides,
  };
}

function byId(plan, id) {
  return plan.jobs.find((job) => job.id === id);
}

test("scheduler: 정상 체인은 의존 순서대로 직렬 실행", () => {
  const plan = planQueue(
    [
      j("a", { estimatedSeconds: 10 }),
      j("b", { estimatedSeconds: 5, dependencies: ["a"] }),
      j("c", { estimatedSeconds: 7, dependencies: ["b"] }),
    ],
    { now: NOW, slots: 2 },
  );
  assert.equal(plan.verdict, "pass");
  assert.deepEqual(plan.executionOrder, ["a", "b", "c"]);
  assert.equal(byId(plan, "a").startSeconds, 0);
  assert.equal(byId(plan, "a").endSeconds, 10);
  assert.equal(byId(plan, "b").startSeconds, 10);
  assert.equal(byId(plan, "c").endSeconds, 22);
  assert.equal(plan.makespanSeconds, 22);
});

test("scheduler: 슬롯 2개면 독립 작업 2개가 병렬 실행", () => {
  const jobs = [j("a", { estimatedSeconds: 10 }), j("b", { estimatedSeconds: 10 })];
  const plan = planQueue(jobs, { now: NOW, slots: 2 });
  assert.equal(byId(plan, "a").startSeconds, 0);
  assert.equal(byId(plan, "b").startSeconds, 0);
  assert.notEqual(byId(plan, "a").slot, byId(plan, "b").slot);
  assert.equal(plan.makespanSeconds, 10);
  assert.equal(plan.summary.scheduled, 2);
});

test("scheduler: 슬롯 1개면 독립 작업 2개가 직렬 실행", () => {
  const jobs = [j("a", { estimatedSeconds: 10 }), j("b", { estimatedSeconds: 10 })];
  const plan = planQueue(jobs, { now: NOW, slots: 1 });
  assert.equal(byId(plan, "a").endSeconds, 10);
  assert.equal(byId(plan, "b").startSeconds, 10);
  assert.equal(plan.makespanSeconds, 20);
});

test("scheduler: 슬롯이 부족하면 우선순위 높은 작업이 먼저 배정", () => {
  const plan = planQueue(
    [
      j("low", { priority: 1, estimatedSeconds: 10 }),
      j("high", { priority: 9, estimatedSeconds: 10 }),
    ],
    { now: NOW, slots: 1 },
  );
  assert.deepEqual(plan.executionOrder, ["high", "low"]);
  assert.equal(byId(plan, "high").startSeconds, 0);
  assert.equal(byId(plan, "low").startSeconds, 10);
});

test("scheduler: 마감 임박 작업이 승격되어 더 높은 우선순위 작업보다 먼저 실행", () => {
  const plan = planQueue(
    [
      j("high", { priority: 9, estimatedSeconds: 120 }),
      j("urgent", {
        priority: 1,
        estimatedSeconds: 60,
        deadline: "2026-01-01T00:05:00Z",
      }),
    ],
    { now: NOW, slots: 1 },
  );
  assert.deepEqual(plan.executionOrder, ["urgent", "high"]);
  const urgent = byId(plan, "urgent");
  assert.equal(urgent.promoted, true);
  assert.equal(urgent.effectivePriority, 11);
  assert.equal(urgent.startSeconds, 0);
  assert.equal(plan.verdict, "warning");
  assert.ok(plan.issues.some((i) => i.code === C.DEADLINE_PROMOTED));
  assert.ok(!plan.issues.some((i) => i.code === C.DEADLINE_MISSED));
});

test("scheduler: 예상 완료가 마감을 넘으면 DEADLINE_MISSED 경고", () => {
  const plan = planQueue(
    [j("late", { estimatedSeconds: 100, deadline: "2026-01-01T00:00:50Z" })],
    { now: NOW, slots: 1 },
  );
  const late = byId(plan, "late");
  assert.equal(late.status, "scheduled");
  assert.equal(late.endSeconds, 100);
  assert.ok(late.reasonCodes.includes(C.DEADLINE_MISSED));
  const issue = plan.issues.find((i) => i.code === C.DEADLINE_MISSED);
  assert.equal(issue.severity, "warning");
  assert.equal(issue.details.overrunSeconds, 50);
  assert.equal(plan.verdict, "warning");
});

test("scheduler: 실패 작업은 백오프 지연 후 재시도로 배정", () => {
  const plan = planQueue(
    [j("retry", { status: "failed", failures: 1, estimatedSeconds: 10 })],
    { now: NOW, slots: 1 },
  );
  const retry = byId(plan, "retry");
  assert.equal(retry.status, "scheduled");
  assert.equal(retry.startSeconds, 5);
  assert.equal(retry.endSeconds, 15);
  assert.equal(retry.attempts, 2);
  assert.equal(retry.retry.delaySeconds, 5);
  assert.ok(plan.issues.some((i) => i.code === C.RETRY_SCHEDULED));
  assert.equal(plan.verdict, "warning");
});

test("scheduler: 백오프 상한이 적용되면 capped와 지연 15초", () => {
  const plan = planQueue(
    [j("retry", { status: "failed", failures: 3, estimatedSeconds: 5 })],
    { now: NOW, slots: 1 },
  );
  const retry = byId(plan, "retry");
  assert.equal(retry.startSeconds, 15);
  assert.equal(retry.retry.capped, true);
  const issue = plan.issues.find((i) => i.code === C.RETRY_SCHEDULED);
  assert.equal(issue.details.capped, true);
});

test("scheduler: 백오프 대기 중에도 다른 슬롯의 작업은 제때 시작", () => {
  const plan = planQueue(
    [
      j("r1", { status: "failed", failures: 1, estimatedSeconds: 10 }),
      j("r2", { status: "failed", failures: 2, estimatedSeconds: 5 }),
    ],
    { now: NOW, slots: 2 },
  );
  assert.equal(byId(plan, "r1").startSeconds, 5);
  assert.equal(byId(plan, "r2").startSeconds, 10);
  assert.equal(plan.makespanSeconds, 15);
});

test("scheduler: 재시도 한도 초과 작업은 포기되고 하위 작업이 차단됨", () => {
  const plan = planQueue(
    [
      j("dead", { status: "failed", failures: 4, estimatedSeconds: 5 }),
      j("child", { estimatedSeconds: 5, dependencies: ["dead"] }),
    ],
    { now: NOW, slots: 1 },
  );
  const dead = byId(plan, "dead");
  const child = byId(plan, "child");
  assert.equal(dead.status, "abandoned");
  assert.ok(dead.reasonCodes.includes(C.RETRY_ABANDONED));
  assert.equal(child.status, "blocked");
  assert.ok(child.reasonCodes.includes(C.DEPENDENCY_BLOCKED));
  assert.equal(plan.verdict, "error");
  assert.equal(plan.summary.abandoned, 1);
  assert.equal(plan.summary.blocked, 1);
});

test("scheduler: 의존 작업 누락은 오류이고 해당 작업·하위 작업 차단", () => {
  const plan = planQueue(
    [
      j("a", { dependencies: ["ghost"], estimatedSeconds: 5 }),
      j("b", { dependencies: ["a"], estimatedSeconds: 5 }),
      j("c", { estimatedSeconds: 5 }),
    ],
    { now: NOW, slots: 1 },
  );
  assert.equal(plan.verdict, "error");
  assert.equal(byId(plan, "a").status, "blocked");
  assert.ok(byId(plan, "a").reasonCodes.includes(C.MISSING_DEPENDENCY));
  assert.equal(byId(plan, "b").status, "blocked");
  assert.ok(byId(plan, "b").reasonCodes.includes(C.DEPENDENCY_BLOCKED));
  assert.equal(byId(plan, "c").status, "scheduled");
  assert.deepEqual(plan.executionOrder, ["c"]);
  assert.ok(plan.issues.some((i) => i.code === C.MISSING_DEPENDENCY && i.severity === "error"));
});

test("scheduler: 순환 의존은 오류이며 독립 작업은 계속 실행", () => {
  const plan = planQueue(
    [
      j("a", { dependencies: ["b"] }),
      j("b", { dependencies: ["a"] }),
      j("c", { estimatedSeconds: 5 }),
    ],
    { now: NOW, slots: 1 },
  );
  assert.equal(plan.verdict, "error");
  assert.equal(byId(plan, "a").status, "blocked");
  assert.equal(byId(plan, "b").status, "blocked");
  assert.ok(byId(plan, "a").reasonCodes.includes(C.CYCLE_DETECTED));
  assert.equal(byId(plan, "c").status, "scheduled");
  assert.equal(plan.makespanSeconds, 5);
  assert.ok(plan.issues.some((i) => i.code === C.CYCLE_DETECTED));
});

test("scheduler: 취소 작업의 하위 의존 작업까지 연쇄 취소", () => {
  const plan = planQueue(
    [
      j("root", { status: "cancelled" }),
      j("child", { dependencies: ["root"] }),
      j("grand", { dependencies: ["child"] }),
      j("other", { estimatedSeconds: 5 }),
    ],
    { now: NOW, slots: 1 },
  );
  assert.equal(byId(plan, "root").status, "cancelled");
  assert.equal(byId(plan, "child").status, "cancelled");
  assert.equal(byId(plan, "grand").status, "cancelled");
  assert.ok(byId(plan, "child").reasonCodes.includes(C.CANCELLED_PROPAGATED));
  assert.ok(byId(plan, "grand").reasonCodes.includes(C.CANCELLED_PROPAGATED));
  assert.equal(byId(plan, "other").status, "scheduled");
  assert.equal(plan.summary.cancelled, 3);
  assert.equal(plan.verdict, "warning");
  assert.equal(plan.issues.filter((i) => i.code === C.CANCELLED_PROPAGATED).length, 2);
});

test("scheduler: cancelledIds 옵션으로도 취소 전파", () => {
  const plan = planQueue(
    [j("a"), j("b", { dependencies: ["a"] })],
    { now: NOW, slots: 1, cancelledIds: ["a"] },
  );
  assert.equal(byId(plan, "a").status, "cancelled");
  assert.equal(byId(plan, "b").status, "cancelled");
  assert.equal(plan.summary.scheduled, 0);
});

test("scheduler: 이미 완료된 작업은 의존성을 만족시키고 재실행하지 않음", () => {
  const plan = planQueue(
    [
      j("done", { status: "succeeded", estimatedSeconds: 10 }),
      j("next", { dependencies: ["done"], estimatedSeconds: 5 }),
    ],
    { now: NOW, slots: 1 },
  );
  const done = byId(plan, "done");
  assert.equal(done.status, "done");
  assert.equal(done.startSeconds, 0);
  assert.equal(done.endSeconds, 0);
  assert.deepEqual(plan.executionOrder, ["next"]);
  assert.equal(byId(plan, "next").startSeconds, 0);
  assert.equal(plan.makespanSeconds, 5);
  assert.equal(plan.verdict, "pass");
});

test("scheduler: 0초 작업은 같은 시각에 완료되고 의존 작업을 즉시 해제", () => {
  const plan = planQueue(
    [
      j("zero", { estimatedSeconds: 0 }),
      j("mid", { estimatedSeconds: 5, dependencies: ["zero"] }),
      j("tail", { estimatedSeconds: 0, dependencies: ["mid"] }),
    ],
    { now: NOW, slots: 1 },
  );
  assert.deepEqual(plan.executionOrder, ["zero", "mid", "tail"]);
  assert.equal(byId(plan, "zero").endSeconds, 0);
  assert.equal(byId(plan, "mid").startSeconds, 0);
  assert.equal(byId(plan, "mid").endSeconds, 5);
  assert.equal(byId(plan, "tail").startSeconds, 5);
  assert.equal(plan.makespanSeconds, 5);
});

test("scheduler: 빈 목록은 경고 판정과 0초 완료", () => {
  const plan = planQueue([], { now: NOW });
  assert.equal(plan.verdict, "warning");
  assert.equal(plan.makespanSeconds, 0);
  assert.equal(plan.summary.total, 0);
  assert.ok(plan.issues.some((i) => i.code === C.EMPTY_JOB_LIST));
});

test("scheduler: 잘못된 작업이 있으면 오류 판정", () => {
  const plan = planQueue(
    [j("bad", { kind: "unknown-kind" })],
    { now: NOW, slots: 1 },
  );
  assert.equal(plan.verdict, "error");
  assert.ok(plan.issues.some((i) => i.code === C.UNKNOWN_KIND));
});

test("scheduler: 동일 입력은 결정적이며 타임스탬프 포함 결과가 동일", () => {
  const jobs = [
    j("b", { priority: 2, estimatedSeconds: 5 }),
    j("a", { priority: 2, estimatedSeconds: 5 }),
    j("c", { priority: 1, estimatedSeconds: 5, dependencies: ["a"] }),
  ];
  const p1 = planQueue(jobs, { now: NOW, slots: 2 });
  const p2 = planQueue(jobs, { now: NOW, slots: 2 });
  assert.equal(JSON.stringify(p1), JSON.stringify(p2));
  assert.deepEqual(p1.executionOrder, ["a", "b", "c"]);
});

test("scheduler: 종류별 작업과 완료 시각 ISO 변환", () => {
  const plan = planQueue(
    [
      j("p", { kind: "preview", estimatedSeconds: 30 }),
      j("f", { kind: "final", estimatedSeconds: 60, dependencies: ["p"] }),
    ],
    { now: NOW, slots: 1 },
  );
  const f = byId(plan, "f");
  assert.equal(f.endAt, new Date(NOW_MS + 90 * 1000).toISOString());
  assert.equal(f.kind, "final");
  assert.equal(plan.summary.total, 2);
});

test("scheduler: dependencyOrder는 위상 순서를 제공", () => {
  const plan = planQueue(
    [
      j("c", { dependencies: ["b"] }),
      j("b", { dependencies: ["a"] }),
      j("a"),
    ],
    { now: NOW, slots: 1 },
  );
  assert.deepEqual(plan.dependencyOrder, ["a", "b", "c"]);
});
