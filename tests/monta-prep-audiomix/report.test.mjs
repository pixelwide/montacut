import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { analyzeMix, toJSON, toMarkdown } from "../../src/modules/monta-prep-audiomix/scripts/audio/mix-plan.mjs";
import { makeClip, makeInput } from "./helpers.mjs";

const cliPath = fileURLToPath(new URL("../../src/modules/monta-prep-audiomix/scripts/audio/mix-plan.mjs", import.meta.url));
const samplePath = (name) => fileURLToPath(new URL(`../../src/modules/monta-prep-audiomix/samples/${name}`, import.meta.url));
const loadSample = (name) => JSON.parse(readFileSync(samplePath(name), "utf8"));

test("toJSON은 파싱 가능한 JSON 문자열을 반환한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [makeClip({ id: "dlg-1", track: "dialogue", peakDbfs: -12, rmsDbfs: -16 })],
    }),
  );
  const text = toJSON(result);
  const parsed = JSON.parse(text);
  assert.deepEqual(parsed, result);
  assert.equal(parsed.schemaVersion, 1);
  for (const key of ["verdict", "status", "summary", "findings", "segments", "duckingApplied"]) {
    assert.ok(key in parsed);
  }
});

test("toMarkdown은 제목, 프로젝트, 판정, 요약, 섹션을 포함한다", () => {
  const result = analyzeMix(
    makeInput({
      targetLufs: -16,
      rules: { lufsToleranceLu: 1 },
      clips: [makeClip({ id: "dlg-1", track: "dialogue", peakDbfs: -12, rmsDbfs: -16 })],
    }),
  );
  const md = toMarkdown(result);
  assert.match(md, /^# 몬타컷 오디오 믹스 검사 리포트/m);
  assert.match(md, /테스트 프로젝트/);
  assert.match(md, /판정: \*\*정상\*\*/);
  assert.match(md, /## 규칙 판정/);
  assert.match(md, /## 구간별 피크·추정 라우드니스/);
  assert.match(md, /## 덕킹 적용 목록/);
  assert.match(md, /추정 라우드니스/);
  assert.match(md, /트루피크 상한/);
});

test("toMarkdown은 차단/경고 finding의 코드, ID, 메시지를 표시한다", () => {
  const result = analyzeMix(
    makeInput({
      clips: [
        makeClip({ id: "fx-1", start: 0, duration: 2, peakDbfs: -3, rmsDbfs: -16 }),
        makeClip({ id: "fx-2", start: 0, duration: 2, peakDbfs: -3, rmsDbfs: -16 }),
      ],
    }),
  );
  const md = toMarkdown(result);
  assert.match(md, /OVERLAP_PEAK_EXCEEDED/);
  assert.match(md, /fx-1, fx-2/);
  assert.match(md, /\| 차단 \|/);
});

test("finding이 없으면 규칙 판정에 없음 문구를 출력한다", () => {
  const result = analyzeMix(
    makeInput({
      targetLufs: -16,
      rules: { lufsToleranceLu: 1 },
      clips: [makeClip({ id: "dlg-1", track: "dialogue", peakDbfs: -12, rmsDbfs: -16 })],
    }),
  );
  const md = toMarkdown(result);
  assert.match(md, /판정된 규칙이 없습니다\./);
});

test("덕킹 적용 목록과 미적용 문구를 마크다운에 출력한다", () => {
  const clips = [
    makeClip({ id: "music-1", track: "music", start: 0, duration: 3, peakDbfs: -12, rmsDbfs: -18 }),
    makeClip({ id: "dlg-1", track: "dialogue", start: 1, duration: 1, peakDbfs: -10, rmsDbfs: -16 }),
  ];
  const applied = analyzeMix(
    makeInput({
      clips,
      ducking: [
        { id: "duck-1", musicClipId: "music-1", dialogueClipId: "dlg-1", amountDb: -6 },
      ],
    }),
  );
  const mdApplied = toMarkdown(applied);
  assert.match(mdApplied, /\| duck-1 \| music-1 \| dlg-1 \| -6\.00 \| 1\.000 \| 2\.000 \| 1\.000 \|/);

  const missing = analyzeMix(makeInput({ clips, ducking: [] }));
  const mdMissing = toMarkdown(missing);
  assert.match(mdMissing, /적용된 덕킹이 없습니다\./);
});

test("리포트 생성은 결정적이다", () => {
  const result = analyzeMix(loadSample("normal-ducking.json"));
  assert.equal(toMarkdown(result), toMarkdown(result));
  assert.equal(toJSON(result), toJSON(result));
});

test("샘플: 정상 덕킹은 정상 판정과 덕킹 2건을 반환한다", () => {
  const result = analyzeMix(loadSample("normal-ducking.json"));
  assert.equal(result.verdict, "정상");
  assert.equal(result.status, "ok");
  assert.equal(result.findings.length, 0);
  assert.equal(result.duckingApplied.length, 2);
  assert.equal(result.summary.duckingAppliedCount, 2);
  assert.ok(result.summary.integratedLufs >= -17 && result.summary.integratedLufs <= -15);
  assert.ok(result.summary.maxPeakDbfs <= -1);
});

test("샘플: 피크 초과는 겹침 피크/트루피크 차단을 반환한다", () => {
  const result = analyzeMix(loadSample("peak-exceeded.json"));
  assert.equal(result.verdict, "차단");
  const codes = result.findings.map((f) => f.code);
  assert.ok(codes.includes("OVERLAP_PEAK_EXCEEDED"));
  assert.ok(codes.includes("TRUE_PEAK_EXCEEDED"));
  assert.ok(result.summary.maxPeakDbfs > -1);
});

test("샘플: 대사 묻힘은 덕킹 미적용 경고로 주의 판정을 반환한다", () => {
  const result = analyzeMix(loadSample("dialogue-buried.json"));
  assert.equal(result.verdict, "주의");
  assert.equal(result.status, "caution");
  assert.deepEqual(result.findings.map((f) => f.code), ["DUCKING_MISSING"]);
  assert.deepEqual(result.findings[0].ids, ["music-1", "dlg-1"]);
  assert.equal(result.duckingApplied.length, 0);
  assert.ok(result.summary.maxPeakDbfs <= -1);
});

test("샘플 JSON 파일은 모두 스키마 검증을 통과한다", () => {
  for (const name of ["normal-ducking.json", "peak-exceeded.json", "dialogue-buried.json"]) {
    assert.doesNotThrow(() => analyzeMix(loadSample(name)));
  }
});

test("CLI는 마크다운 리포트를 출력하고 종료 코드 0으로 끝난다", () => {
  const run = spawnSync(
    process.execPath,
    [cliPath, samplePath("normal-ducking.json")],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^# 몬타컷 오디오 믹스 검사 리포트/m);
  assert.match(run.stdout, /판정: \*\*정상\*\*/);
});

test("CLI는 --format json으로 JSON 리포트를 출력한다", () => {
  const run = spawnSync(
    process.execPath,
    [cliPath, samplePath("peak-exceeded.json"), "--format", "json"],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.verdict, "차단");
  assert.equal(parsed.summary.clipCount, 2);
});

test("CLI는 잘못된 스키마 입력에 한국어 오류를 출력하고 종료 코드 1로 끝난다", () => {
  const badFile = fileURLToPath(new URL("./fixtures/invalid-input.json", import.meta.url));
  const run = spawnSync(process.execPath, [cliPath, badFile], { encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /입력 검증 오류/);
  assert.match(run.stderr, /targetLufs/);
});

test("CLI는 인자가 없으면 사용법을 출력하고 종료 코드 2로 끝난다", () => {
  const run = spawnSync(process.execPath, [cliPath], { encoding: "utf8" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /사용법/);
});
