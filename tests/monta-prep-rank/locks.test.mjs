import test from "node:test";
import assert from "node:assert/strict";
import {
  intervalsOverlap,
  computeFreeRegions,
  validateProposal,
  validateProposals,
  validateProposalFindings,
} from "../../src/modules/monta-prep-rank/scripts/rank/locks.mjs";
import { makeLock } from "./helpers.mjs";

test("반열린 구간 경계는 겹치지 않는다", () => {
  assert.equal(intervalsOverlap(0, 1000, 1000, 2000), false);
  assert.equal(intervalsOverlap(1000, 2000, 0, 1000), false);
  assert.equal(intervalsOverlap(0, 1001, 1000, 2000), true);
  assert.equal(intervalsOverlap(1000, 3000, 2000, 4000), true);
});

test("잠금 앞·사이·뒤 빈 구간을 순서대로 계산한다", () => {
  const locks = [
    makeLock({ id: "lock-2", startMs: 10000, endMs: 14000 }),
    makeLock({ id: "lock-1", startMs: 4000, endMs: 8000 }),
  ];
  const regions = computeFreeRegions(16000, locks);
  assert.equal(regions.length, 3);
  assert.deepEqual(
    regions.map((r) => [r.startMs, r.endMs, r.kind]),
    [
      [0, 4000, "before-first-lock"],
      [8000, 10000, "between-locks"],
      [14000, 16000, "after-last-lock"],
    ]
  );
  assert.ok(regions.every((r) => r.autoFillTarget === true));
  assert.ok(regions.every((r) => r.durationMs === r.endMs - r.startMs));
});

test("잠금이 없으면 전체 구간이 자동 채움 대상이다", () => {
  const regions = computeFreeRegions(12000, []);
  assert.equal(regions.length, 1);
  assert.equal(regions[0].kind, "whole-timeline");
  assert.equal(regions[0].startMs, 0);
  assert.equal(regions[0].endMs, 12000);
  assert.equal(regions[0].autoFillTarget, true);
});

test("0에서 시작하는 잠금은 앞쪽 빈 구간을 만들지 않는다", () => {
  const locks = [makeLock({ startMs: 0, endMs: 4000 })];
  const regions = computeFreeRegions(12000, locks);
  assert.equal(regions.length, 1);
  assert.equal(regions[0].kind, "after-last-lock");
  assert.equal(regions[0].startMs, 4000);
  assert.equal(regions[0].endMs, 12000);
});

test("맞닿은 잠금 사이에는 빈 구간이 없다", () => {
  const locks = [
    makeLock({ id: "lock-1", startMs: 0, endMs: 4000 }),
    makeLock({ id: "lock-2", startMs: 4000, endMs: 8000 }),
  ];
  const regions = computeFreeRegions(12000, locks);
  assert.equal(regions.length, 1);
  assert.equal(regions[0].startMs, 8000);
  assert.equal(regions[0].kind, "after-last-lock");
});

test("잠금 구간과 겹치는 제안은 차단된다", () => {
  const locks = [makeLock()];
  const result = validateProposal(
    { id: "p1", type: "place", startMs: 6000, endMs: 10000, clipId: "clip-x" },
    locks,
    12000
  );
  assert.equal(result.allowed, false);
  assert.equal(result.code, "LOCK_OVERLAP_BLOCKED");
  assert.equal(result.level, "error");
  assert.deepEqual(result.conflicts, ["lock-1"]);
});

test("빈 구간 안의 제안은 허용된다", () => {
  const locks = [makeLock()];
  const result = validateProposal(
    { id: "p1", type: "place", startMs: 0, endMs: 4000, clipId: "clip-x" },
    locks,
    12000
  );
  assert.equal(result.allowed, true);
  assert.equal(result.code, "PROPOSAL_ALLOWED");
  assert.equal(result.level, "info");
});

test("잠금 구간 이동 제안은 차단된다", () => {
  const locks = [makeLock()];
  const result = validateProposal(
    {
      id: "p-move",
      type: "move",
      lockId: "lock-1",
      newStartMs: 5000,
      newEndMs: 9000,
      clipId: "clip-lock",
    },
    locks,
    12000
  );
  assert.equal(result.allowed, false);
  assert.equal(result.code, "LOCK_MOVE_BLOCKED");
  assert.deepEqual(result.conflicts, ["lock-1"]);
});

test("잠금 구간을 같은 자리로 옮기는 제안은 보존으로 허용된다", () => {
  const locks = [makeLock()];
  const result = validateProposal(
    {
      id: "p-same",
      type: "move",
      lockId: "lock-1",
      newStartMs: 4000,
      newEndMs: 8000,
    },
    locks,
    12000
  );
  assert.equal(result.allowed, true);
  assert.equal(result.code, "LOCK_PRESERVED");
});

test("잠금 구간 삭제 제안은 차단된다", () => {
  const locks = [makeLock()];
  const result = validateProposal(
    { id: "p-del", type: "delete", lockId: "lock-1", clipId: "clip-lock" },
    locks,
    12000
  );
  assert.equal(result.allowed, false);
  assert.equal(result.code, "LOCK_DELETE_BLOCKED");
});

test("잠금 구간과 겹치는 구간 삭제 제안도 차단된다", () => {
  const locks = [makeLock()];
  const result = validateProposal(
    { id: "p-del2", type: "delete", startMs: 6000, endMs: 7000 },
    locks,
    12000
  );
  assert.equal(result.allowed, false);
  assert.equal(result.code, "LOCK_DELETE_BLOCKED");
});

test("잠금 경계에 맞닿은 제안은 허용된다", () => {
  const locks = [makeLock()];
  const before = validateProposal(
    { id: "p-before", type: "place", startMs: 0, endMs: 4000 },
    locks,
    12000
  );
  const after = validateProposal(
    { id: "p-after", type: "place", startMs: 8000, endMs: 12000 },
    locks,
    12000
  );
  assert.equal(before.allowed, true);
  assert.equal(after.allowed, true);
});

test("목표 범위를 벗어난 제안은 입력 오류로 차단된다", () => {
  const locks = [makeLock()];
  const result = validateProposal(
    { id: "p-bad", type: "place", startMs: -100, endMs: 1000 },
    locks,
    12000
  );
  assert.equal(result.allowed, false);
  assert.equal(result.code, "ERR_INPUT");
});

test("여러 제안을 검증하고 사유 코드를 findings로 변환한다", () => {
  const locks = [makeLock()];
  const results = validateProposals(
    [
      { id: "p-free", type: "place", startMs: 0, endMs: 4000 },
      { id: "p-overlap", type: "place", startMs: 6000, endMs: 10000 },
    ],
    locks,
    12000
  );
  assert.equal(results.length, 2);
  const findings = validateProposalFindings(results);
  assert.deepEqual(
    findings.map((f) => f.code),
    ["PROPOSAL_ALLOWED", "LOCK_OVERLAP_BLOCKED"]
  );
  assert.equal(findings[1].detail.includes("lock-1"), true);
});

test("존재하지 않는 잠금 ID로 이동 제안하면 입력 오류로 차단된다", () => {
  const locks = [makeLock()];
  const result = validateProposal(
    {
      id: "p-move-missing",
      type: "move",
      lockId: "lock-missing",
      newStartMs: 5000,
      newEndMs: 9000,
    },
    locks,
    12000
  );
  assert.equal(result.allowed, false);
  assert.equal(result.code, "ERR_INPUT");
  assert.deepEqual(result.conflicts, []);
});

test("이동 제안에서 좌표를 생략하면 잠금 위치 그대로 보존으로 허용된다", () => {
  const locks = [makeLock()];
  const result = validateProposal(
    { id: "p-same-default", type: "move", lockId: "lock-1" },
    locks,
    12000
  );
  assert.equal(result.allowed, true);
  assert.equal(result.code, "LOCK_PRESERVED");
});

test("제안이 객체가 아니거나 배열이면 입력 오류를 낸다", () => {
  const locks = [makeLock()];
  for (const proposal of [null, [], "place"]) {
    const result = validateProposal(proposal, locks, 12000);
    assert.equal(result.allowed, false);
    assert.equal(result.code, "ERR_INPUT");
  }
});

test("validateProposals는 배열이 아닌 입력을 빈 결과로 처리한다", () => {
  const locks = [makeLock()];
  assert.deepEqual(validateProposals(null, locks, 12000), []);
  assert.deepEqual(validateProposals({ id: "p" }, locks, 12000), []);
});

test("빈 구간 삭제 제안은 허용된다", () => {
  const locks = [makeLock()];
  const result = validateProposal(
    { id: "p-del-free", type: "delete", startMs: 0, endMs: 4000 },
    locks,
    12000
  );
  assert.equal(result.allowed, true);
  assert.equal(result.code, "PROPOSAL_ALLOWED");
});

test("목표 범위를 넘거나 길이가 0 이하인 제안은 입력 오류로 차단된다", () => {
  const locks = [makeLock()];
  const over = validateProposal(
    { id: "p-over-end", type: "place", startMs: 8000, endMs: 13000 },
    locks,
    12000
  );
  const zero = validateProposal(
    { id: "p-zero", type: "place", startMs: 1000, endMs: 1000 },
    locks,
    12000
  );
  assert.equal(over.allowed, false);
  assert.equal(over.code, "ERR_INPUT");
  assert.equal(zero.allowed, false);
  assert.equal(zero.code, "ERR_INPUT");
});

test("잠금이 타임라인 끝에 붙으면 앞쪽 빈 구간만 생긴다", () => {
  const regions = computeFreeRegions(12000, [makeLock({ startMs: 8000, endMs: 12000 })]);
  assert.equal(regions.length, 1);
  assert.equal(regions[0].kind, "before-first-lock");
  assert.equal(regions[0].startMs, 0);
  assert.equal(regions[0].endMs, 8000);
});

test("잠금이 없고 타임라인 길이가 0이면 빈 구간이 없다", () => {
  assert.deepEqual(computeFreeRegions(0, []), []);
});
