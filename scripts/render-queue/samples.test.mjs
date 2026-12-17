import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { planQueue, REASON_CODES as C } from "./index.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const SAMPLES = join(ROOT, "samples");
const NOW = "2026-01-01T00:00:00Z";

function loadSample(name) {
  return JSON.parse(readFileSync(join(SAMPLES, name), "utf8"));
}

const byId = (plan, id) => plan.jobs.find((j) => j.id === id);

test("samples: 합성 샘플 파일이 최소 8개이며 모두 작업 배열", () => {
  const files = readdirSync(SAMPLES).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 8, `샘플 수 부족: ${files.length}`);
  for (const file of files) {
    const data = loadSample(file);
    assert.ok(Array.isArray(data), `${file}은 배열이어야 함`);
  }
});

test("sample 01 정상 체인: 통과, 순차 75초", () => {
  const plan = planQueue(loadSample("01-normal-chain.json"), { now: NOW, slots: 2 });
  assert.equal(plan.verdict, "pass");
  assert.deepEqual(plan.executionOrder, [
    "preview-001",
    "proxy-001",
    "final-001",
    "export-001",
  ]);
  assert.equal(plan.makespanSeconds, 75);
  assert.equal(plan.issues.length, 0);
});

test("sample 02 순환: CYCLE_DETECTED 오류, 독립 작업만 실행", () => {
  const plan = planQueue(loadSample("02-cycle.json"), { now: NOW, slots: 2 });
  assert.equal(plan.verdict, "error");
  assert.ok(plan.issues.some((i) => i.code === C.CYCLE_DETECTED));
  assert.deepEqual(plan.executionOrder, ["independent-d"]);
  assert.equal(plan.summary.blocked, 3);
});

test("sample 03 실패 재시도: 백오프·상한·포기·차단 반영", () => {
  const plan = planQueue(loadSample("03-retry-backoff.json"), { now: NOW, slots: 2 });
  assert.equal(plan.verdict, "error");
  assert.equal(byId(plan, "retry-once").startSeconds, 5);
  assert.equal(byId(plan, "retry-twice").startSeconds, 10);
  assert.equal(byId(plan, "retry-capped").startSeconds, 15);
  assert.equal(byId(plan, "retry-capped").retry.capped, true);
  assert.equal(byId(plan, "retry-abandoned").status, "abandoned");
  assert.equal(byId(plan, "depends-on-abandoned").status, "blocked");
  assert.ok(plan.issues.some((i) => i.code === C.RETRY_ABANDONED));
  assert.equal(plan.issues.filter((i) => i.code === C.RETRY_SCHEDULED).length, 3);
});

test("sample 04 마감 승격: 슬롯 1개에서 긴급 작업이 먼저 실행", () => {
  const plan = planQueue(loadSample("04-deadline-promotion.json"), { now: NOW, slots: 1 });
  assert.equal(plan.verdict, "warning");
  assert.deepEqual(plan.executionOrder, ["preview-urgent", "final-high-priority"]);
  assert.equal(byId(plan, "preview-urgent").promoted, true);
  assert.equal(byId(plan, "final-high-priority").promoted, false);
  assert.ok(plan.issues.some((i) => i.code === C.DEADLINE_PROMOTED));
  assert.ok(!plan.issues.some((i) => i.code === C.DEADLINE_MISSED));
});

test("sample 05 슬롯 경합: 슬롯 2개에서 병렬 배정과 makespan 계산", () => {
  const plan = planQueue(loadSample("05-slot-contention.json"), { now: NOW, slots: 2 });
  assert.equal(plan.verdict, "pass");
  assert.equal(plan.summary.scheduled, 5);
  assert.equal(byId(plan, "job-a").startSeconds, 0);
  assert.equal(byId(plan, "job-b").startSeconds, 0);
  // a(30)와 b(20)가 t=0에 시작, b 종료 후 job-c(10)가 t=20에 시작해 t=30에 종료,
  // t=30에 a·c가 끝나며 job-d(25)와 job-e(15)가 동시에 시작해 가장 늦게 t=55에 종료.
  assert.equal(plan.makespanSeconds, 55);
  assert.equal(byId(plan, "job-d").startSeconds, 30);
  assert.equal(byId(plan, "job-e").startSeconds, 30);
});

test("sample 06 취소 전파: 하위 의존 작업 연쇄 취소, 무관 작업은 실행", () => {
  const plan = planQueue(loadSample("06-cancel-propagation.json"), { now: NOW, slots: 2 });
  assert.equal(plan.verdict, "warning");
  assert.equal(byId(plan, "source-job").status, "cancelled");
  assert.equal(byId(plan, "child-job").status, "cancelled");
  assert.equal(byId(plan, "grandchild-job").status, "cancelled");
  assert.equal(byId(plan, "unrelated-job").status, "scheduled");
  assert.equal(plan.summary.cancelled, 3);
  assert.deepEqual(plan.executionOrder, ["unrelated-job"]);
});

test("sample 07 빈 목록: EMPTY_JOB_LIST 경고와 0초 완료", () => {
  const plan = planQueue(loadSample("07-empty.json"), { now: NOW, slots: 2 });
  assert.equal(plan.verdict, "warning");
  assert.equal(plan.summary.total, 0);
  assert.equal(plan.makespanSeconds, 0);
  assert.ok(plan.issues.some((i) => i.code === C.EMPTY_JOB_LIST));
});

test("sample 08 의존 누락: MISSING_DEPENDENCY 오류와 하위 차단", () => {
  const plan = planQueue(loadSample("08-missing-dependency.json"), { now: NOW, slots: 2 });
  assert.equal(plan.verdict, "error");
  assert.equal(byId(plan, "needs-ghost").status, "blocked");
  assert.equal(byId(plan, "after-needs-ghost").status, "blocked");
  assert.equal(byId(plan, "standalone").status, "scheduled");
  assert.ok(plan.issues.some((i) => i.code === C.MISSING_DEPENDENCY));
  assert.ok(plan.issues.some((i) => i.code === C.DEPENDENCY_BLOCKED));
});
