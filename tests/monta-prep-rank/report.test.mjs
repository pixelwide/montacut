import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyFindings,
  renderResultMarkdown,
  renderResultJson,
  renderComparisonMarkdown,
} from "../../src/modules/monta-prep-rank/scripts/rank/report.mjs";
import { makeFinding } from "../../src/modules/monta-prep-rank/scripts/rank/reason-codes.mjs";
import { runScenario } from "../../src/modules/monta-prep-rank/scripts/rank/scenario.mjs";
import { loadSample } from "./helpers.mjs";

test("findings 분류는 오류 > 경고 > 통과 우선순위를 따른다", () => {
  assert.equal(
    classifyFindings([makeFinding("PASS_ALL")]).status,
    "pass"
  );
  assert.equal(
    classifyFindings([makeFinding("PASS_ALL"), makeFinding("WARN_DURATION_OVER")]).status,
    "warning"
  );
  assert.equal(
    classifyFindings([
      makeFinding("WARN_DURATION_OVER"),
      makeFinding("LOCK_OVERLAP_BLOCKED"),
    ]).status,
    "error"
  );
});

test("분류 결과에 레벨별 개수가 포함된다", () => {
  const result = classifyFindings([
    makeFinding("PASS_RANKING"),
    makeFinding("WARN_LOW_COVERAGE"),
    makeFinding("LOCK_MOVE_BLOCKED"),
    makeFinding("PASS_ALL"),
  ]);
  assert.equal(result.status, "error");
  assert.deepEqual(result.counts, { error: 1, warning: 1, info: 2 });
});

test("마크다운 요약은 판정·사유 코드·랭킹 표·A/B 표를 포함한다", () => {
  const result = runScenario(loadSample("s07-ab-compare"));
  const markdown = renderResultMarkdown(result);
  assert.ok(markdown.includes("**경고**"));
  assert.ok(markdown.includes("`WARN_LOW_COVERAGE`"));
  assert.ok(markdown.includes("## 후보 랭킹"));
  assert.ok(markdown.includes("## 잠금 구간 보존"));
  assert.ok(markdown.includes("## A/B 후보 비교"));
  assert.ok(markdown.includes("| 지표 | A | B | 우세 |"));
  assert.ok(markdown.includes("| 태그 커버리지 | 100% | 67% | A |"));
});

test("비교 마크다운은 우세 집계와 추천을 출력한다", () => {
  const result = runScenario(loadSample("s07-ab-compare"));
  const markdown = renderComparisonMarkdown(result.comparison);
  assert.ok(markdown.includes("- 우세 집계: A 2 / B 0 / 동등 2"));
  assert.ok(markdown.includes("- 추천: A"));
});

test("JSON 출력은 원본 결과와 동일하게 왕복한다", () => {
  const result = runScenario(loadSample("s01-normal-ranking"));
  const parsed = JSON.parse(renderResultJson(result));
  assert.deepEqual(parsed, result);
  assert.equal(parsed.status, "pass");
  assert.equal(parsed.ranking[0].ranked[0].clipId, "clip-a");
});

test("잠금 차단 결과 마크다운에 사유와 제안 검증 표가 표시된다", () => {
  const result = runScenario(loadSample("s04-lock-overlap-block"));
  const markdown = renderResultMarkdown(result);
  assert.ok(markdown.includes("`LOCK_OVERLAP_BLOCKED`"));
  assert.ok(markdown.includes("### 제안 검증"));
  assert.ok(markdown.includes("p-overlap"));
  assert.ok(markdown.includes("아니오"));
});

test("사유가 없으면 (사유 없음)을 출력한다", () => {
  assert.ok(renderResultMarkdown({
    scenarioId: "empty",
    status: "pass",
    counts: { error: 0, warning: 0, info: 0 },
    findings: [],
    ranking: [],
    locks: { lockedSegments: [], freeRegions: [], proposals: [] },
  }).includes("- (사유 없음)"));
});

test("비교 결과가 없으면 비교 마크다운은 빈 문자열이다", () => {
  assert.equal(renderComparisonMarkdown(null), "");
});

test("마크다운 표 셀의 파이프와 줄바꿈을 이스케이프한다", () => {
  const markdown = renderResultMarkdown({
    scenarioId: "escape",
    status: "pass",
    counts: { error: 0, warning: 0, info: 1 },
    findings: [
      {
        level: "info",
        code: "PASS_ALL",
        message: "통과",
        detail: "a|b\nc",
      },
    ],
    ranking: [],
    locks: { lockedSegments: [], freeRegions: [], proposals: [] },
  });
  assert.ok(markdown.includes("a\\|b c"));
});

test("제안 검증 표에서 conflicts가 없어도 렌더링된다", () => {
  const markdown = renderResultMarkdown({
    scenarioId: "no-conflicts",
    status: "pass",
    counts: { error: 0, warning: 0, info: 0 },
    findings: [],
    ranking: [],
    locks: {
      lockedSegments: [],
      freeRegions: [],
      proposals: [
        {
          proposalId: "p1",
          type: "place",
          allowed: true,
          code: "PROPOSAL_ALLOWED",
          message: "허용",
        },
      ],
    },
  });
  assert.ok(markdown.includes("| p1 | place | 예 |"));
});
