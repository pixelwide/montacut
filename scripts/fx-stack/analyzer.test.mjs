import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { analyzePlan } from "./analyzer.mjs";
import { renderJson, renderMarkdown } from "./render.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = here;
const samplesDir = path.join(root, "samples");

async function loadSample(name) {
  return JSON.parse(await readFile(path.join(samplesDir, `${name}.json`), "utf8"));
}

const fx = (id, type, params = {}, extra = {}) => ({
  id,
  type,
  enabled: true,
  bypass: false,
  params,
  ...extra,
});

test("샘플 01 정상 스택은 통과한다", async () => {
  const result = analyzePlan(await loadSample("sample-01-normal"));
  assert.equal(result.status, "통과");
  assert.equal(result.summary.counts["오류"], 0);
  assert.equal(result.summary.counts["경고"], 0);
  assert.equal(result.invalidation.classification, "변경없음");
  assert.equal(result.cache.summary.reusable, 1);
});

test("샘플 02 순서 위반은 오류 3건을 낸다", async () => {
  const result = analyzePlan(await loadSample("sample-02-order-violation"));
  assert.equal(result.status, "오류");
  const errors = result.findings.filter((f) => f.level === "오류").map((f) => f.code);
  assert.equal(errors.length, 3);
  assert.ok(errors.includes("순서위반_LUT이_색보정보다_앞섬"));
  assert.ok(errors.includes("순서위반_크롭이_변형보다_앞섬"));
  assert.ok(errors.includes("순서위반_샤픈이_노이즈제거보다_앞섬"));
});

test("샘플 03 파라미터 변경은 클립 구간만 무효화한다", async () => {
  const result = analyzePlan(await loadSample("sample-03-param-change"));
  assert.equal(result.status, "통과");
  assert.equal(result.invalidation.classification, "클립구간");
  assert.deepEqual(result.invalidation.affectedClips.map((c) => c.clipId), ["clip-1"]);
  assert.deepEqual(
    result.invalidation.invalidatedEffects.map((e) => e.effectId),
    ["e2", "e3", "e4"],
  );
  assert.equal(result.cache.summary.reusable, 1);
  assert.equal(result.cache.summary.notReusable, 1);
  const clip1 = result.cache.clips.find((c) => c.targetId === "clip-1");
  const clip2 = result.cache.clips.find((c) => c.targetId === "clip-2");
  assert.equal(clip1.decision, "재사용불가");
  assert.equal(clip2.decision, "재사용가능");
});

test("샘플 04 조정 레이어 변경은 영향 클립만 무효화한다", async () => {
  const result = analyzePlan(await loadSample("sample-04-adjustment-layer"));
  assert.equal(result.status, "통과");
  assert.equal(result.invalidation.classification, "조정레이어구간");
  assert.equal(result.invalidation.wholeRerender, false);
  assert.deepEqual(
    result.invalidation.affectedClips.map((c) => c.clipId).sort(),
    ["clip-1", "clip-2"],
  );
  const clip3 = result.cache.clips.find((c) => c.targetId === "clip-3");
  assert.equal(clip3.decision, "재사용가능");
  const layer = result.cache.adjustmentLayers.find((c) => c.targetId === "adj-1");
  assert.equal(layer.decision, "재사용불가");
});

test("샘플 05 캐시 키 누락은 오류와 불일치 경고를 낸다", async () => {
  const result = analyzePlan(await loadSample("sample-05-cache-missing"));
  assert.equal(result.status, "오류");
  const codes = result.findings.map((f) => f.code);
  assert.ok(codes.includes("캐시키_누락_파라미터"));
  assert.ok(codes.includes("캐시키_누락_프록시여부"));
  assert.ok(codes.includes("캐시키_불일치_해상도"));
  assert.equal(result.cache.summary.notReusable, 2);
});

test("샘플 06 프록시 전환은 전체 재렌더와 캐시 재사용 불가를 낸다", async () => {
  const result = analyzePlan(await loadSample("sample-06-proxy-switch"));
  assert.equal(result.status, "통과");
  assert.equal(result.invalidation.classification, "전체재렌더");
  assert.equal(result.invalidation.wholeRerender, true);
  assert.deepEqual(result.invalidation.affectedClips.map((c) => c.clipId), ["clip-1", "clip-2"]);
  assert.equal(result.cache.summary.reusable, 0);
  assert.equal(result.cache.summary.notReusable, 2);
});

test("샘플 07 비활성·우회 효과는 제외되고 영향이 없다", async () => {
  const result = analyzePlan(await loadSample("sample-07-disabled-effect"));
  assert.equal(result.status, "통과");
  const stack = result.stacks.clips[0];
  assert.deepEqual(
    stack.activeChain.map((item) => item.type),
    ["lut", "transform"],
  );
  const reasons = Object.fromEntries(
    stack.ignoredEffects.map((item) => [item.effectId, item.reason]),
  );
  assert.equal(reasons.e2, "비활성");
  assert.equal(reasons.e3, "우회");
  assert.equal(result.invalidation.classification, "변경없음");
  assert.ok(result.invalidation.reasonCodes.includes("무효화_영향없음_비활성효과"));
  assert.equal(result.cache.clips[0].decision, "재사용가능");
});

test("샘플 08 빈 스택은 활성 효과 없음 통과를 낸다", async () => {
  const result = analyzePlan(await loadSample("sample-08-empty-stack"));
  assert.equal(result.status, "통과");
  assert.ok(result.findings.some((f) => f.code === "통과_활성효과_없음"));
  assert.equal(result.cache.clips[0].decision, "재사용가능");
});

test("샘플 09 전역 조정 레이어 변경은 전체 재렌더다", async () => {
  const result = analyzePlan(await loadSample("sample-09-full-adjustment"));
  assert.equal(result.status, "통과");
  assert.equal(result.invalidation.classification, "전체재렌더");
  assert.equal(result.invalidation.wholeRerender, true);
  assert.ok(result.invalidation.reasonCodes.includes("무효화_전체재렌더_전역조정레이어"));
});

test("샘플은 최소 8건이며 모두 합성 JSON이다", async () => {
  const files = (await readdir(samplesDir)).filter((name) => name.endsWith(".json"));
  assert.ok(files.length >= 8);
  for (const file of files) {
    const sample = JSON.parse(await readFile(path.join(samplesDir, file), "utf8"));
    assert.equal(sample.schemaVersion, 1);
    assert.ok(Array.isArray(sample.clips));
  }
});

test("모든 샘플은 결정적으로 동일한 결과를 낸다", async () => {
  const sample = await loadSample("sample-04-adjustment-layer");
  const first = renderJson(analyzePlan(sample));
  const second = renderJson(analyzePlan(sample));
  assert.equal(first, second);
});

test("계획이 객체가 아니면 오류 결과를 낸다", () => {
  const result = analyzePlan(null);
  assert.equal(result.status, "오류");
  assert.ok(result.findings.some((f) => f.code === "오류_계획형식_잘못됨"));
});

test("clips 배열이 없으면 오류를 낸다", () => {
  const result = analyzePlan({ id: "x", project: {} });
  assert.ok(result.findings.some((f) => f.code === "오류_클립목록_누락"));
});

test("중복 클립 ID는 오류를 낸다", () => {
  const result = analyzePlan({
    id: "dup",
    project: { width: 1920, height: 1080 },
    clips: [
      { id: "c1", start: 0, end: 1, effects: [] },
      { id: "c1", start: 1, end: 2, effects: [] },
    ],
    change: { type: "none" },
  });
  assert.ok(result.findings.some((f) => f.code === "오류_클립ID_중복"));
});

test("잘못된 클립 구간은 오류를 낸다", () => {
  const result = analyzePlan({
    id: "bad-range",
    project: { width: 1920, height: 1080 },
    clips: [{ id: "c1", start: 5, end: 5, effects: [] }],
    change: { type: "none" },
  });
  assert.ok(result.findings.some((f) => f.code === "오류_클립구간_잘못됨"));
});

test("효과 ID·유형 누락과 중복은 오류를 낸다", () => {
  const result = analyzePlan({
    id: "bad-effects",
    project: { width: 1920, height: 1080 },
    clips: [
      {
        id: "c1",
        start: 0,
        end: 5,
        effects: [
          { type: "transform" },
          { id: "e1" },
          fx("e1", "lut"),
        ],
      },
    ],
    change: { type: "none" },
  });
  const codes = result.findings.map((f) => f.code);
  assert.ok(codes.includes("오류_효과ID_누락"));
  assert.ok(codes.includes("오류_효과유형_누락"));
  assert.ok(codes.includes("오류_효과ID_중복"));
});

test("effects가 배열이 아니면 경고를 낸다", () => {
  const result = analyzePlan({
    id: "no-effects",
    project: { width: 1920, height: 1080 },
    clips: [{ id: "c1", start: 0, end: 5, effects: null }],
    change: { type: "none" },
  });
  assert.ok(result.findings.some((f) => f.code === "경고_효과목록_누락"));
});

test("요약 counts의 합은 findings 개수와 같다", async () => {
  for (const name of [
    "sample-01-normal",
    "sample-02-order-violation",
    "sample-05-cache-missing",
  ]) {
    const result = analyzePlan(await loadSample(name));
    const counts = result.summary.counts;
    assert.equal(counts["오류"] + counts["경고"] + counts["통과"], result.findings.length);
  }
});

test("마크다운 요약에는 필수 섹션과 판정이 포함된다", async () => {
  const result = analyzePlan(await loadSample("sample-02-order-violation"));
  const markdown = renderMarkdown(result);
  assert.match(markdown, /^# 몬타컷 효과 스택 검사 요약/);
  assert.match(markdown, /## 효과 스택/);
  assert.match(markdown, /## 무효화 범위/);
  assert.match(markdown, /## 캐시 재사용 판정/);
  assert.match(markdown, /## 사유 코드 목록/);
  assert.ok(markdown.includes("**오류**"));
  assert.ok(markdown.includes("순서위반_LUT이_색보정보다_앞섬"));
});

test("JSON 렌더는 파싱 가능하고 개행으로 끝난다", async () => {
  const result = analyzePlan(await loadSample("sample-04-adjustment-layer"));
  const json = renderJson(result);
  assert.ok(json.endsWith("\n"));
  const parsed = JSON.parse(json);
  assert.equal(parsed.schemaVersion, 1);
  assert.equal(parsed.invalidation.classification, "조정레이어구간");
});

test("CLI는 JSON 형식으로 분석 결과를 출력한다", () => {
  const samplePath = path.join(samplesDir, "sample-01-normal.json");
  const output = execFileSync(
    process.execPath,
    [path.join(root, "cli.mjs"), samplePath, "--format", "json"],
    { encoding: "utf8" },
  );
  const parsed = JSON.parse(output);
  assert.equal(parsed.planId, "sample-01-normal");
  assert.equal(parsed.status, "통과");
});

test("CLI --out은 계획 JSON과 마크다운 요약을 저장한다", async () => {
  const tempDir = await mkdtemp(path.join(root, ".tmp-cli-"));
  try {
    const samplePath = path.join(samplesDir, "sample-05-cache-missing.json");
    execFileSync(
      process.execPath,
      [path.join(root, "cli.mjs"), samplePath, "--out", tempDir],
      { encoding: "utf8" },
    );
    const jsonText = await readFile(
      path.join(tempDir, "sample-05-cache-missing.plan.json"),
      "utf8",
    );
    const mdText = await readFile(
      path.join(tempDir, "sample-05-cache-missing.summary.md"),
      "utf8",
    );
    assert.equal(JSON.parse(jsonText).status, "오류");
    assert.ok(mdText.includes("캐시 재사용 판정"));
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
