import test from "node:test";
import assert from "node:assert/strict";
import { runScenario } from "../../src/modules/monta-prep-rank/scripts/rank/scenario.mjs";
import { renderResultMarkdown } from "../../src/modules/monta-prep-rank/scripts/rank/report.mjs";
import { listSampleFiles, loadSample } from "./helpers.mjs";

function findingCodes(result) {
  return result.findings.map((f) => f.code);
}

test("합성 샘플이 최소 8건 존재하고 모두 실행된다", () => {
  const files = listSampleFiles();
  assert.ok(files.length >= 8, `샘플 수 ${files.length}`);
  for (const file of files) {
    const sample = loadSample(file.split("/").pop());
    const result = runScenario(sample);
    assert.ok(["pass", "warning", "error"].includes(result.status));
    assert.ok(Array.isArray(result.findings));
  }
});

test("s01 정상 랭킹: 최상위 후보와 통과 판정", () => {
  const result = runScenario(loadSample("s01-normal-ranking"));
  assert.equal(result.status, "pass");
  const ranked = result.ranking[0].ranked;
  assert.equal(ranked[0].clipId, "clip-a");
  assert.equal(ranked[1].clipId, "clip-c");
  assert.equal(ranked[2].clipId, "clip-b");
  assert.ok(ranked[0].totalScore > ranked[1].totalScore);
  assert.ok(findingCodes(result).includes("PASS_ALL"));
});

test("s02 동점 결정성: 클립 ID 사전순으로 고정된다", () => {
  const result = runScenario(loadSample("s02-tie-determinism"));
  const ranked = result.ranking[0].ranked;
  assert.deepEqual(
    ranked.map((entry) => entry.clipId),
    ["clip-a", "clip-b"]
  );
  assert.equal(ranked[0].totalScore, ranked[1].totalScore);
});

test("s03 중복 페널티로 순위가 역전된다", () => {
  const sample = loadSample("s03-duplicate-penalty-reversal");
  const result = runScenario(sample);
  const ranked = result.ranking[0].ranked;
  assert.deepEqual(
    ranked.map((entry) => entry.clipId),
    ["clip-alt", "clip-high", "clip-prev"]
  );
  assert.ok(ranked[0].totalScore > ranked[1].totalScore);
  assert.ok(ranked[1].breakdown.diversityPenalty.contribution < 0);
});

test("s04 잠금 겹침 차단: 겹치는 제안만 차단된다", () => {
  const result = runScenario(loadSample("s04-lock-overlap-block"));
  assert.equal(result.status, "error");
  const byId = Object.fromEntries(
    result.locks.proposals.map((p) => [p.proposalId, p])
  );
  assert.equal(byId["p-free"].allowed, true);
  assert.equal(byId["p-overlap"].allowed, false);
  assert.equal(byId["p-overlap"].code, "LOCK_OVERLAP_BLOCKED");
  assert.ok(findingCodes(result).includes("LOCK_OVERLAP_BLOCKED"));
});

test("s05 잠금 이동 시도 차단: 이동 제안이 차단된다", () => {
  const result = runScenario(loadSample("s05-lock-move-block"));
  assert.equal(result.status, "error");
  const proposal = result.locks.proposals[0];
  assert.equal(proposal.allowed, false);
  assert.equal(proposal.code, "LOCK_MOVE_BLOCKED");
  assert.ok(findingCodes(result).includes("LOCK_MOVE_BLOCKED"));
});

test("s06 빈 구간만 채움: 앞·사이·뒤 세 구간만 자동 채움 대상이다", () => {
  const result = runScenario(loadSample("s06-fill-free-regions"));
  assert.equal(result.status, "pass");
  const regions = result.locks.freeRegions;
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
  for (const region of regions) {
    for (const lock of result.locks.lockedSegments) {
      assert.equal(region.endMs <= lock.startMs || region.startMs >= lock.endMs, true);
    }
  }
  assert.ok(result.locks.proposals.every((p) => p.allowed === true));
});

test("s07 A/B 비교: A가 커버리지와 중복도에서 우세하고 경고로 분류된다", () => {
  const result = runScenario(loadSample("s07-ab-compare"));
  assert.equal(result.status, "warning");
  assert.ok(result.comparison);
  const rows = Object.fromEntries(result.comparison.rows.map((row) => [row.key, row]));
  assert.equal(rows.tagCoverage.a, "100%");
  assert.equal(rows.tagCoverage.b, "67%");
  assert.equal(rows.tagCoverage.better, "A");
  assert.equal(rows.duplicationCount.a, "0건");
  assert.equal(rows.duplicationCount.b, "3건");
  assert.equal(rows.duplicationCount.better, "A");
  assert.equal(rows.lockViolationCount.a, "0건");
  assert.equal(rows.lockViolationCount.b, "0건");
  assert.equal(result.comparison.summary.recommended, "A");
  assert.ok(findingCodes(result).includes("WARN_LOW_COVERAGE"));
  assert.ok(findingCodes(result).includes("WARN_HIGH_DUPLICATION"));
});

test("s08 목표 길이 초과 경고: 초과 안은 경고로 분류된다", () => {
  const result = runScenario(loadSample("s08-duration-over-warning"));
  assert.equal(result.status, "warning");
  assert.ok(findingCodes(result).includes("WARN_DURATION_OVER"));
  assert.equal(result.planMetrics.totalDurationMs, 16000);
  assert.equal(result.planMetrics.durationErrorMs, 4000);
});

test("s09 잠금 위반 감지: 누락과 겹침을 오류로 감지한다", () => {
  const result = runScenario(loadSample("s09-lock-violation"));
  assert.equal(result.status, "error");
  const codes = findingCodes(result);
  assert.ok(codes.includes("LOCK_VIOLATION_MISSING"));
  assert.ok(codes.includes("LOCK_VIOLATION_OVERLAP"));
});

test("모든 샘플은 두 번 실행해도 동일한 결과를 낸다", () => {
  for (const file of listSampleFiles()) {
    const sample = loadSample(file.split("/").pop());
    const first = runScenario(sample);
    const second = runScenario(sample);
    assert.deepEqual(first, second, sample.id);
  }
});

test("모든 샘플의 마크다운 요약이 생성된다", () => {
  for (const file of listSampleFiles()) {
    const sample = loadSample(file.split("/").pop());
    const result = runScenario(sample);
    const markdown = renderResultMarkdown(result);
    assert.ok(markdown.includes(`\`${sample.id}\``), sample.id);
    assert.ok(markdown.includes("## 사유 코드"), sample.id);
    assert.ok(markdown.includes("## 후보 랭킹"), sample.id);
  }
});

test("잘못된 입력은 계산 없이 오류 상태로 반환된다", () => {
  const result = runScenario({
    id: "bad",
    title: "잘못된 입력",
    input: {
      clips: [],
      target: { targetDurationMs: 12000, segments: [] },
      locks: [],
    },
  });
  assert.equal(result.status, "error");
  assert.equal(result.ranking.length, 0);
  assert.equal(result.comparison, null);
});

test("proposals가 배열이 아니면 계산 없이 오류로 반환된다", () => {
  const result = runScenario({
    id: "bad-proposals",
    input: {
      clips: [
        {
          id: "clip-a",
          startMs: 0,
          endMs: 4000,
          tags: ["바다"],
          quality: 0.8,
          people: ["민수"],
          place: "해변",
        },
      ],
      target: {
        targetDurationMs: 12000,
        segments: [{ id: "seg-1", requiredTags: ["바다"], desiredDurationMs: 4000 }],
      },
      proposals: { id: "not-array" },
    },
  });
  assert.equal(result.status, "error");
  assert.ok(findingCodes(result).includes("ERR_INPUT"));
  assert.equal(result.ranking.length, 0);
});

test("proposals 항목이 null이면 ERR_INPUT 사유를 낸다", () => {
  const result = runScenario({
    id: "null-proposal",
    input: {
      clips: [
        {
          id: "clip-a",
          startMs: 0,
          endMs: 4000,
          tags: ["바다"],
          quality: 0.8,
          people: ["민수"],
          place: "해변",
        },
      ],
      target: {
        targetDurationMs: 12000,
        segments: [{ id: "seg-1", requiredTags: ["바다"], desiredDurationMs: 4000 }],
      },
      proposals: [null],
    },
  });
  assert.equal(result.status, "error");
  assert.equal(result.locks.proposals[0].code, "ERR_INPUT");
  assert.ok(findingCodes(result).includes("ERR_INPUT"));
});

test("목표 길이 미달은 WARN_DURATION_UNDER 경고를 낸다", () => {
  const result = runScenario({
    id: "under",
    input: {
      clips: [
        {
          id: "clip-a",
          startMs: 0,
          endMs: 4000,
          tags: ["바다"],
          quality: 0.8,
          people: ["민수"],
          place: "해변",
        },
      ],
      target: {
        targetDurationMs: 12000,
        segments: [{ id: "seg-1", requiredTags: ["바다"], desiredDurationMs: 4000 }],
      },
      plan: {
        name: "계획",
        items: [
          { clipId: "clip-a", startMs: 0, endMs: 4000 },
          { clipId: "clip-a", startMs: 4000, endMs: 8000 },
        ],
      },
    },
  });
  assert.equal(result.status, "warning");
  assert.ok(findingCodes(result).includes("WARN_DURATION_UNDER"));
  assert.equal(result.planMetrics.totalDurationMs, 8000);
});

test("plans에 B만 있으면 B 지표를 계산한다", () => {
  const result = runScenario({
    id: "only-b",
    input: {
      clips: [
        {
          id: "clip-a",
          startMs: 0,
          endMs: 4000,
          tags: ["바다"],
          quality: 0.8,
          people: ["민수"],
          place: "해변",
        },
      ],
      target: {
        targetDurationMs: 4000,
        segments: [{ id: "seg-1", requiredTags: ["바다"], desiredDurationMs: 4000 }],
      },
      plans: {
        B: { name: "B", items: [{ clipId: "clip-a", startMs: 0, endMs: 4000 }] },
      },
    },
  });
  assert.equal(result.status, "pass");
  assert.equal(result.comparison, null);
  assert.equal(result.planMetrics.planName, "B");
  assert.equal(result.planMetrics.totalDurationMs, 4000);
});

test("계획에 알 수 없는 클립이 있으면 ERR_INPUT 사유를 낸다", () => {
  const result = runScenario({
    id: "unknown-plan-clip",
    input: {
      clips: [
        {
          id: "clip-a",
          startMs: 0,
          endMs: 4000,
          tags: ["바다"],
          quality: 0.8,
          people: ["민수"],
          place: "해변",
        },
      ],
      target: {
        targetDurationMs: 4000,
        segments: [{ id: "seg-1", requiredTags: ["바다"], desiredDurationMs: 4000 }],
      },
      plan: {
        name: "계획",
        items: [{ clipId: "clip-missing", startMs: 0, endMs: 4000 }],
      },
    },
  });
  assert.equal(result.status, "error");
  assert.deepEqual(result.planMetrics.unresolvedClipIds, ["clip-missing"]);
  assert.ok(findingCodes(result).includes("ERR_INPUT"));
});
