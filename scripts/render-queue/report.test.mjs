import test from "node:test";
import assert from "node:assert/strict";
import { planQueue, renderMarkdown, renderJson } from "./index.mjs";

const NOW = "2026-01-01T00:00:00Z";

test("report: 마크다운에 제목·판정·요약·표 포함", () => {
  const plan = planQueue(
    [
      {
        id: "a",
        kind: "preview",
        priority: 5,
        estimatedSeconds: 10,
        dependencies: [],
        deadline: null,
        failures: 0,
        status: "pending",
      },
    ],
    { now: NOW, slots: 1 },
  );
  const md = renderMarkdown(plan);
  assert.ok(md.includes("# 몬타컷 렌더 큐 실행 계획"));
  assert.ok(md.includes("통과 (pass)"));
  assert.ok(md.includes("## 이슈"));
  assert.ok(md.includes("이슈 없음."));
  assert.ok(md.includes("## 실행 순서"));
  assert.ok(md.includes("| 1 | a | preview | 0 | 0 | 10 |"));
  assert.ok(md.includes("## 의존성 위상 순서"));
  assert.ok(md.includes("a"));
});

test("report: 경고/오류 판정 라벨과 이슈 표 렌더링", () => {
  const plan = planQueue(
    [
      {
        id: "a",
        kind: "preview",
        priority: 1,
        estimatedSeconds: 10,
        dependencies: ["ghost"],
        deadline: null,
        failures: 0,
        status: "pending",
      },
    ],
    { now: NOW, slots: 1 },
  );
  const md = renderMarkdown(plan);
  assert.ok(md.includes("오류 (error)"));
  assert.ok(md.includes("MISSING_DEPENDENCY"));
  assert.ok(md.includes("| error | MISSING_DEPENDENCY | a |"));
  assert.ok(md.includes("차단"));
});

test("report: 마크다운 셀의 파이프 문자를 이스케이프", () => {
  const plan = planQueue(
    [
      {
        id: "pipe|job",
        kind: "preview",
        priority: 1,
        estimatedSeconds: 1,
        dependencies: [],
        deadline: null,
        failures: 0,
        status: "pending",
      },
    ],
    { now: NOW, slots: 1 },
  );
  const md = renderMarkdown(plan);
  assert.ok(md.includes("pipe\\|job"));
});

test("report: renderJson은 유효한 JSON 문자열을 반환", () => {
  const plan = planQueue([], { now: NOW });
  const json = renderJson(plan);
  const parsed = JSON.parse(json);
  assert.equal(parsed.verdict, plan.verdict);
  assert.deepEqual(parsed.issues, plan.issues);
  assert.equal(parsed.summary.total, 0);
});

test("report: 예약 작업이 없으면 안내 문구 출력", () => {
  const plan = planQueue(
    [
      {
        id: "c",
        kind: "preview",
        priority: 1,
        estimatedSeconds: 1,
        dependencies: [],
        deadline: null,
        failures: 0,
        status: "cancelled",
      },
    ],
    { now: NOW, slots: 1 },
  );
  const md = renderMarkdown(plan);
  assert.ok(md.includes("예약된 작업 없음."));
  assert.ok(md.includes("취소"));
});
