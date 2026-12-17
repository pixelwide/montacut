import test from "node:test";
import assert from "node:assert/strict";
import { computePriority, compareJobs, resolveNow } from "./index.mjs";

const NOW = Date.parse("2026-01-01T00:00:00Z");

function job(id, overrides = {}) {
  return {
    id,
    kind: "preview",
    priority: 3,
    estimatedSeconds: 10,
    dependencies: [],
    deadlineMs: null,
    failures: 0,
    status: "pending",
    ...overrides,
  };
}

test("deadline: 마감 없으면 승격 없음", () => {
  const p = computePriority(job("a"), NOW);
  assert.equal(p.promoted, false);
  assert.equal(p.effectivePriority, 3);
  assert.equal(p.remainingSeconds, null);
});

test("deadline: 마감이 창 밖이면 승격 없음", () => {
  const p = computePriority(job("a", { deadlineMs: NOW + 901 * 1000 }), NOW);
  assert.equal(p.promoted, false);
  assert.equal(p.effectivePriority, 3);
  assert.equal(p.overdue, false);
});

test("deadline: 마감이 승격 창 안이면 우선순위 가산", () => {
  const p = computePriority(job("a", { deadlineMs: NOW + 300 * 1000 }), NOW);
  assert.equal(p.promoted, true);
  assert.equal(p.effectivePriority, 13);
  assert.equal(p.overdue, false);
  assert.equal(p.remainingSeconds, 300);
});

test("deadline: 이미 지난 마감도 승격되며 overdue 표시", () => {
  const p = computePriority(job("a", { deadlineMs: NOW - 10 * 1000 }), NOW);
  assert.equal(p.promoted, true);
  assert.equal(p.overdue, true);
  assert.equal(p.effectivePriority, 13);
});

test("deadline: 커스텀 승격 창과 가산값 적용", () => {
  const p = computePriority(
    job("a", { deadlineMs: NOW + 500 * 1000 }),
    NOW,
    { promotionWindowSeconds: 100, promotionBoost: 50 },
  );
  assert.equal(p.promoted, false);
  const q = computePriority(
    job("a", { deadlineMs: NOW + 50 * 1000 }),
    NOW,
    { promotionWindowSeconds: 100, promotionBoost: 50 },
  );
  assert.equal(q.promoted, true);
  assert.equal(q.effectivePriority, 53);
});

test("deadline: compareJobs는 우선순위 내림차순", () => {
  const a = job("a", { priority: 2 });
  const b = job("b", { priority: 8 });
  assert.ok(compareJobs(b, a, NOW) < 0);
});

test("deadline: compareJobs는 동순위에서 마감 빠른 순, 없으면 뒤", () => {
  const none = job("a", { priority: 5 });
  const late = job("b", { priority: 5, deadlineMs: NOW + 5000 * 1000 });
  const soon = job("c", { priority: 5, deadlineMs: NOW + 100 * 1000 });
  assert.deepEqual([none, late, soon].sort((x, y) => compareJobs(x, y, NOW)), [soon, late, none]);
});

test("deadline: 완전 동률이면 id 오름차순", () => {
  const a = job("b", { priority: 5 });
  const b = job("a", { priority: 5 });
  assert.ok(compareJobs(b, a, NOW) < 0);
});

test("deadline: resolveNow는 ISO/숫자/Date를 해석", () => {
  assert.equal(resolveNow("2026-01-01T00:00:00Z"), NOW);
  assert.equal(resolveNow(NOW), NOW);
  assert.equal(resolveNow(new Date(NOW)), NOW);
  assert.ok(Number.isFinite(resolveNow("invalid-date")));
});
