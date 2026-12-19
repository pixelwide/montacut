import test from "node:test";
import assert from "node:assert/strict";
import { computePlanMetrics, comparePlans, collectRequiredTags } from "../../src/modules/monta-prep-rank/scripts/rank/compare.mjs";
import { makeClip, makeTarget, makeSegment, makeLock } from "./helpers.mjs";

function context(overrides = {}) {
  const clips = [
    makeClip({ id: "clip-a", tags: ["바다"], place: "해변", people: ["민수"], quality: 0.9 }),
    makeClip({ id: "clip-b", tags: ["도시"], place: "도시", people: ["지영"], quality: 0.8 }),
    makeClip({ id: "clip-c", tags: ["바다"], place: "산", people: ["철수"], quality: 0.7 }),
    makeClip({ id: "clip-d", tags: ["도시"], place: "강", people: ["수진"], quality: 0.6 }),
  ];
  const target = makeTarget({
    targetDurationMs: 12000,
    segments: [
      makeSegment({ id: "seg-1", requiredTags: ["바다"] }),
      makeSegment({ id: "seg-2", requiredTags: ["도시"] }),
    ],
  });
  return {
    clipsById: new Map(clips.map((c) => [c.id, c])),
    target,
    locks: [],
    ...overrides,
  };
}

test("요구 태그 합집합을 중복 없이 모은다", () => {
  const ctx = context();
  assert.deepEqual(collectRequiredTags(ctx.target), ["바다", "도시"]);
});

test("몽타주 안의 커버리지와 총 길이 오차를 계산한다", () => {
  const ctx = context();
  const metrics = computePlanMetrics(
    {
      items: [
        { clipId: "clip-a", startMs: 0, endMs: 5000 },
        { clipId: "clip-b", startMs: 5000, endMs: 9000 },
      ],
    },
    ctx
  );
  assert.equal(metrics.totalDurationMs, 9000);
  assert.equal(metrics.durationErrorMs, -3000);
  assert.equal(metrics.absDurationErrorMs, 3000);
  assert.equal(metrics.tagCoverage, 1);
  assert.deepEqual(metrics.coveredTags, ["바다", "도시"]);
  assert.deepEqual(metrics.missingTags, []);
});

test("누락 태그와 낮은 커버리지를 계산한다", () => {
  const ctx = context();
  const metrics = computePlanMetrics(
    { items: [{ clipId: "clip-a", startMs: 0, endMs: 4000 }] },
    ctx
  );
  assert.equal(metrics.tagCoverage, 0.5);
  assert.deepEqual(metrics.missingTags, ["도시"]);
});

test("중복 클립·인접 장소·인접 인물 중복도를 계산한다", () => {
  const ctx = context();
  const metrics = computePlanMetrics(
    {
      items: [
        { clipId: "clip-a", startMs: 0, endMs: 4000 },
        { clipId: "clip-a", startMs: 4000, endMs: 8000 },
        { clipId: "clip-c", startMs: 8000, endMs: 12000 },
      ],
    },
    ctx
  );
  assert.equal(metrics.duplication.duplicateClipIdCount, 1);
  assert.equal(metrics.duplication.adjacentSamePlaceCount, 1);
  assert.equal(metrics.duplication.adjacentPersonOverlapCount, 1);
  assert.equal(metrics.duplication.duplicationCount, 3);
});

test("잠금 클립이 빠지면 누락 위반을 낸다", () => {
  const ctx = context({ locks: [makeLock({ id: "lock-1", clipId: "clip-b" })] });
  const metrics = computePlanMetrics(
    {
      items: [
        { clipId: "clip-a", startMs: 0, endMs: 4000 },
        { clipId: "clip-c", startMs: 8000, endMs: 12000 },
      ],
    },
    ctx
  );
  assert.equal(metrics.lockViolationCount, 1);
  assert.equal(metrics.lockViolations[0].code, "LOCK_VIOLATION_MISSING");
});

test("잠금 클립이 이동하면 이동 위반을 낸다", () => {
  const ctx = context({ locks: [makeLock({ id: "lock-1", clipId: "clip-b" })] });
  const metrics = computePlanMetrics(
    {
      items: [
        { clipId: "clip-a", startMs: 0, endMs: 4000 },
        { clipId: "clip-b", startMs: 8000, endMs: 12000 },
      ],
    },
    ctx
  );
  assert.equal(metrics.lockViolationCount, 1);
  assert.equal(metrics.lockViolations[0].code, "LOCK_VIOLATION_MOVED");
});

test("다른 클립이 잠금 구간과 겹치면 겹침 위반을 낸다", () => {
  const ctx = context({ locks: [makeLock({ id: "lock-1", clipId: "clip-b" })] });
  const metrics = computePlanMetrics(
    {
      items: [
        { clipId: "clip-a", startMs: 3000, endMs: 5000 },
        { clipId: "clip-b", startMs: 4000, endMs: 8000 },
      ],
    },
    ctx
  );
  const codes = metrics.lockViolations.map((v) => v.code);
  assert.ok(codes.includes("LOCK_VIOLATION_OVERLAP"));
  assert.ok(!codes.includes("LOCK_VIOLATION_MISSING"));
  assert.ok(!codes.includes("LOCK_VIOLATION_MOVED"));
});

test("잠금 구간이 그대로 보존되면 위반이 없다", () => {
  const ctx = context({ locks: [makeLock({ id: "lock-1", clipId: "clip-b" })] });
  const metrics = computePlanMetrics(
    {
      items: [
        { clipId: "clip-a", startMs: 0, endMs: 4000 },
        { clipId: "clip-b", startMs: 4000, endMs: 8000 },
        { clipId: "clip-d", startMs: 8000, endMs: 12000 },
      ],
    },
    ctx
  );
  assert.equal(metrics.lockViolationCount, 0);
});

test("알 수 없는 클립 ID는 미해결 목록에 남는다", () => {
  const ctx = context();
  const metrics = computePlanMetrics(
    { items: [{ clipId: "clip-missing", startMs: 0, endMs: 4000 }] },
    ctx
  );
  assert.deepEqual(metrics.unresolvedClipIds, ["clip-missing"]);
  assert.equal(metrics.itemCount, 0);
});

test("A/B 비교는 지표별 우세와 추천을 계산한다", () => {
  const ctx = context({
    locks: [makeLock({ id: "lock-1", clipId: "clip-a", startMs: 0, endMs: 4000 })],
  });
  const planA = {
    name: "A",
    items: [
      { clipId: "clip-a", startMs: 0, endMs: 4000 },
      { clipId: "clip-b", startMs: 4000, endMs: 8000 },
      { clipId: "clip-c", startMs: 8000, endMs: 12000 },
    ],
  };
  const planB = {
    name: "B",
    items: [
      { clipId: "clip-a", startMs: 0, endMs: 4000 },
      { clipId: "clip-a", startMs: 4000, endMs: 8000 },
      { clipId: "clip-a", startMs: 8000, endMs: 12000 },
    ],
  };
  const comparison = comparePlans(planA, planB, ctx);
  const byKey = Object.fromEntries(comparison.rows.map((row) => [row.key, row]));
  assert.equal(byKey.tagCoverage.better, "A");
  assert.equal(byKey.absDurationErrorMs.better, "동등");
  assert.equal(byKey.duplicationCount.better, "A");
  assert.equal(byKey.lockViolationCount.better, "동등");
  assert.equal(comparison.summary.recommended, "A");
  assert.equal(comparison.summary.aWins, 2);
  assert.equal(comparison.summary.ties, 2);
});

test("동일한 두 안은 모든 지표에서 동등으로 판정한다", () => {
  const ctx = context();
  const plan = {
    name: "A",
    items: [
      { clipId: "clip-a", startMs: 0, endMs: 4000 },
      { clipId: "clip-b", startMs: 4000, endMs: 8000 },
    ],
  };
  const comparison = comparePlans(plan, { ...plan, name: "B" }, ctx);
  assert.ok(comparison.rows.every((row) => row.better === "동등"));
  assert.equal(comparison.summary.recommended, "동등");
  assert.equal(comparison.summary.ties, 4);
});

test("plan.items가 배열이 아니면 빈 계획으로 계산한다", () => {
  const ctx = context();
  const metrics = computePlanMetrics({ name: "A", items: {} }, ctx);
  assert.equal(metrics.itemCount, 0);
  assert.equal(metrics.totalDurationMs, 0);
  assert.equal(metrics.durationErrorMs, -12000);
});

test("계획 아이템이 null이면 미해결 클립으로 남는다", () => {
  const ctx = context();
  const metrics = computePlanMetrics({ items: [null] }, ctx);
  assert.deepEqual(metrics.unresolvedClipIds, [null]);
  assert.equal(metrics.itemCount, 0);
});

test("요구 태그가 없는 목표는 커버리지를 1로 계산한다", () => {
  const ctx = context({
    target: makeTarget({
      targetDurationMs: 12000,
      segments: [makeSegment({ id: "seg-1", requiredTags: [] })],
    }),
  });
  const metrics = computePlanMetrics(
    { items: [{ clipId: "clip-a", startMs: 0, endMs: 12000 }] },
    ctx
  );
  assert.equal(metrics.tagCoverage, 1);
  assert.deepEqual(metrics.missingTags, []);
});

test("구간이 없는 계획은 잠금 누락 위반을 낸다", () => {
  const ctx = context({ locks: [makeLock({ id: "lock-1", clipId: "clip-b" })] });
  const metrics = computePlanMetrics({ items: [] }, ctx);
  assert.equal(metrics.lockViolationCount, 1);
  assert.equal(metrics.lockViolations[0].code, "LOCK_VIOLATION_MISSING");
});

test("시작·종료가 없는 계획 아이템은 길이 0으로 계산한다", () => {
  const ctx = context();
  const metrics = computePlanMetrics({ items: [{ clipId: "clip-a" }] }, ctx);
  assert.equal(metrics.itemCount, 1);
  assert.equal(metrics.totalDurationMs, 0);
});

test("잠금 클립이 겹치는 위치로 이동하면 이동과 겹침을 함께 낸다", () => {
  const ctx = context({ locks: [makeLock({ id: "lock-1", clipId: "clip-b" })] });
  const metrics = computePlanMetrics(
    { items: [{ clipId: "clip-b", startMs: 6000, endMs: 10000 }] },
    ctx
  );
  const codes = metrics.lockViolations.map((v) => v.code);
  assert.ok(codes.includes("LOCK_VIOLATION_MOVED"));
  assert.ok(codes.includes("LOCK_VIOLATION_OVERLAP"));
});
