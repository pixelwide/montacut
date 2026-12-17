import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeGraph,
  normalizeAndValidateJobs,
  planQueue,
  REASON_CODES as C,
} from "./index.mjs";

const NOW = Date.parse("2026-01-01T00:00:00Z");
const NOW_ISO = "2026-01-01T00:00:00Z";

function graphOf(rawJobs, options = {}) {
  const { jobs } = normalizeAndValidateJobs(rawJobs);
  return analyzeGraph(jobs, NOW, options);
}

test("graph: 누락 의존성을 MISSING_DEPENDENCY로 보고", () => {
  const g = graphOf([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: ["ghost"] },
  ]);
  assert.equal(g.missing.length, 1);
  assert.deepEqual(g.missing[0], { jobId: "a", dependencyId: "ghost" });
  assert.ok(g.missingJobIds.has("a"));
  assert.ok(g.issues.some((i) => i.code === C.MISSING_DEPENDENCY));
});

test("graph: 3개 노드 순환 그룹 검출", () => {
  const g = graphOf([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: ["c"] },
    { id: "b", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: ["a"] },
    { id: "c", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: ["b"] },
  ]);
  assert.equal(g.cycleGroups.length, 1);
  assert.deepEqual(g.cycleGroups[0], ["a", "b", "c"]);
  assert.deepEqual([...g.cycleNodes].sort(), ["a", "b", "c"]);
  assert.ok(g.issues.some((i) => i.code === C.CYCLE_DETECTED && i.severity === "error"));
});

test("graph: 자기 순환도 순환으로 검출", () => {
  const g = graphOf([
    { id: "self", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: ["self"] },
  ]);
  assert.deepEqual(g.cycleGroups, [["self"]]);
});

test("graph: 순환과 무관한 작업은 위상 순서에 포함", () => {
  const g = graphOf([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: ["b"] },
    { id: "b", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: ["a"] },
    { id: "free", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: [] },
  ]);
  assert.deepEqual(g.topologicalOrder, ["free"]);
});

test("graph: 위상 순서는 의존성을 항상 선행 배치", () => {
  const g = graphOf([
    { id: "c", kind: "final", priority: 100, estimatedSeconds: 1, dependencies: ["b"] },
    { id: "b", kind: "proxy", priority: 1, estimatedSeconds: 1, dependencies: ["a"] },
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: [] },
  ]);
  assert.deepEqual(g.topologicalOrder, ["a", "b", "c"]);
});

test("graph: 준비된 독립 작업은 우선순위 내림차순으로 정렬", () => {
  const g = graphOf([
    { id: "low", kind: "preview", priority: 1, estimatedSeconds: 1 },
    { id: "high", kind: "preview", priority: 9, estimatedSeconds: 1 },
    { id: "mid", kind: "preview", priority: 5, estimatedSeconds: 1 },
  ]);
  assert.deepEqual(g.topologicalOrder, ["high", "mid", "low"]);
});

test("graph: 같은 우선순위는 마감 시각 오름차순, 그다음 id", () => {
  const g = graphOf([
    { id: "b", kind: "preview", priority: 5, estimatedSeconds: 1 },
    { id: "a", kind: "preview", priority: 5, estimatedSeconds: 1 },
    {
      id: "z",
      kind: "preview",
      priority: 5,
      estimatedSeconds: 1,
      deadline: "2026-01-01T00:10:00Z",
    },
  ]);
  assert.deepEqual(g.topologicalOrder, ["z", "a", "b"]);
});

test("graph: 마감 임박 승격이 위상 정렬 우선순위에도 반영", () => {
  const g = graphOf(
    [
      { id: "high", kind: "preview", priority: 9, estimatedSeconds: 1 },
      {
        id: "urgent",
        kind: "preview",
        priority: 1,
        estimatedSeconds: 1,
        deadline: "2026-01-01T00:05:00Z",
      },
    ],
    { promotionWindowSeconds: 900, promotionBoost: 10 },
  );
  assert.deepEqual(g.topologicalOrder, ["urgent", "high"]);
});

test("graph: 누락 의존 작업과 그 하위는 위상 순서에서 제외", () => {
  const g = graphOf([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: ["ghost"] },
    { id: "b", kind: "final", priority: 1, estimatedSeconds: 1, dependencies: ["a"] },
    { id: "c", kind: "export", priority: 1, estimatedSeconds: 1 },
  ]);
  assert.deepEqual(g.topologicalOrder, ["c"]);
});

test("graph: dependents 맵이 역방향 의존을 기록", () => {
  const g = graphOf([
    { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1 },
    { id: "b", kind: "final", priority: 1, estimatedSeconds: 1, dependencies: ["a"] },
  ]);
  assert.deepEqual(g.dependents.get("a"), ["b"]);
});

test("graph: 순환 노드에 의존하는 하위 작업은 차단됨", () => {
  const plan = planQueue(
    [
      { id: "a", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: ["b"] },
      { id: "b", kind: "preview", priority: 1, estimatedSeconds: 1, dependencies: ["a"] },
      { id: "child", kind: "final", priority: 1, estimatedSeconds: 1, dependencies: ["a"] },
    ],
    { now: NOW_ISO },
  );
  const child = plan.jobs.find((j) => j.id === "child");
  assert.equal(child.status, "blocked");
  assert.ok(child.reasonCodes.includes(C.DEPENDENCY_BLOCKED));
  assert.equal(plan.verdict, "error");
});
