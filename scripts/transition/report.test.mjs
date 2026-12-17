import test from "node:test";
import assert from "node:assert/strict";
import { validateMontage, REASON_CODES } from "./validator.mjs";
import { formatJson, formatMarkdown } from "./report.mjs";

function sampleInput() {
  return {
    clips: [
      {
        id: "clip-a",
        track: "A",
        startSample: 0,
        endSample: 1000,
        fadeIn: { lengthSamples: 1200, curve: "linear" },
        fadeOut: { lengthSamples: 0, curve: "linear" },
      },
      {
        id: "clip-b",
        track: "A",
        startSample: 1000,
        endSample: 2000,
        fadeIn: { lengthSamples: 0, curve: "linear" },
        fadeOut: { lengthSamples: 0, curve: "linear" },
      },
    ],
    crossfades: [],
  };
}

test("formatJson은 파싱 가능한 JSON 문자열을 반환한다", () => {
  const result = validateMontage(sampleInput());
  const json = formatJson(result);
  const parsed = JSON.parse(json);
  assert.equal(parsed.status, "error");
  assert.equal(parsed.summary.errors, result.summary.errors);
  assert.ok(json.includes("\n"));
});

test("formatJson은 findings와 clips를 포함한다", () => {
  const result = validateMontage(sampleInput());
  const parsed = JSON.parse(formatJson(result));
  assert.ok(Array.isArray(parsed.findings));
  assert.ok(Array.isArray(parsed.clips));
  assert.ok(parsed.findings.some((f) => f.code === REASON_CODES.FADE_EXCEEDS_CLIP));
});

test("formatMarkdown은 상태와 집계를 출력한다", () => {
  const result = validateMontage(sampleInput());
  const md = formatMarkdown(result);
  assert.ok(md.includes("# 몬타컷 페이드·크로스페이드 정합 검사 요약"));
  assert.ok(md.includes("전체 상태"));
  assert.ok(md.includes("오류 1"));
  assert.ok(md.includes("경고 0"));
  assert.ok(md.includes("통과 1"));
  assert.ok(md.includes("클립 2개"));
});

test("formatMarkdown은 사유 코드와 대상을 표로 출력한다", () => {
  const result = validateMontage(sampleInput());
  const md = formatMarkdown(result);
  assert.ok(md.includes(REASON_CODES.FADE_EXCEEDS_CLIP));
  assert.ok(md.includes("clip:clip-a"));
  assert.ok(md.includes("## 판정 목록"));
  assert.ok(md.includes("## 클립 상태"));
  assert.ok(md.includes("## 크로스페이드 상태"));
});

test("formatMarkdown은 통과 결과와 크로스페이드 상태를 출력한다", () => {
  const result = validateMontage({
    clips: [
      {
        id: "clip-a",
        track: "A",
        startSample: 0,
        endSample: 4800,
        fadeIn: { lengthSamples: 0, curve: "linear" },
        fadeOut: { lengthSamples: 2400, curve: "equal-power" },
      },
      {
        id: "clip-b",
        track: "A",
        startSample: 2400,
        endSample: 7200,
        fadeIn: { lengthSamples: 2400, curve: "equal-power" },
        fadeOut: { lengthSamples: 0, curve: "linear" },
      },
    ],
    crossfades: [
      {
        id: "xf-1",
        fromClipId: "clip-a",
        toClipId: "clip-b",
        startSample: 2400,
        endSample: 4800,
        curve: "equal-power",
      },
    ],
  });
  const md = formatMarkdown(result);
  assert.ok(md.includes("전체 상태: **통과**"));
  assert.ok(md.includes("xf-1"));
  assert.ok(md.includes("equal-power"));
  assert.ok(md.includes("| 통과 |"));
});

test("formatMarkdown은 빈 findings를 안전하게 처리한다", () => {
  const md = formatMarkdown({
    status: "pass",
    summary: {},
    options: {},
    findings: [],
    clips: [],
    crossfades: [],
  });
  assert.ok(md.includes("검사 결과가 없습니다."));
  assert.ok(md.includes("클립이 없습니다."));
  assert.ok(md.includes("크로스페이드가 없습니다."));
});
