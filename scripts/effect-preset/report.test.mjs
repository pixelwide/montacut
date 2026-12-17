import test from "node:test";
import assert from "node:assert/strict";
import { validateEffectPreset } from "./validator.mjs";
import { formatJson, formatMarkdown } from "./report.mjs";
import { makeInput, makeClip } from "./fixtures.mjs";

test("JSON: 출력은 파싱 가능하고 개행으로 끝난다", () => {
  const result = validateEffectPreset(makeInput({ overrides: { radius: 150 } }));
  const text = formatJson(result);
  assert.ok(text.endsWith("\n"));
  const parsed = JSON.parse(text);
  assert.equal(parsed.verdict, "error");
  assert.equal(parsed.clampSuggestions.radius, 100);
  assert.ok(Array.isArray(parsed.findings));
});

test("JSON: NaN/Infinity는 문자열 센티널로 직렬화한다", () => {
  const result = validateEffectPreset(
    makeInput({ overrides: { radius: Number.NaN, intensity: Number.POSITIVE_INFINITY } })
  );
  const text = formatJson(result);
  const parsed = JSON.parse(text);
  assert.equal(parsed.applied.params.radius, "NaN");
  assert.equal(parsed.applied.params.intensity, "Infinity");
  assert.ok(!text.includes("null"));
});

test("마크다운: 제목·판정·주요 섹션을 포함한다", () => {
  const result = validateEffectPreset(makeInput({ overrides: { radius: 24 } }));
  const md = formatMarkdown(result);
  assert.ok(md.includes("# 이펙트 프리셋 정합 검사 결과 — 테스트 케이스"));
  assert.ok(md.includes("- 판정: **통과** (`pass`)"));
  assert.ok(md.includes("## 요약"));
  assert.ok(md.includes("## 판정 목록"));
  assert.ok(md.includes("## 클램프 제안"));
  assert.ok(md.includes("## 최종 파라미터"));
  assert.ok(md.includes("## 변경 기록"));
  assert.ok(md.includes("## 이펙트 스택"));
  assert.ok(md.includes("검수 후 반영"));
});

test("마크다운: 오류 판정과 사유 코드/메시지를 표로 보여준다", () => {
  const result = validateEffectPreset(
    makeInput({ overrides: { radius: "wide" }, clip: makeClip({ kind: "audio" }) })
  );
  const md = formatMarkdown(result);
  assert.ok(md.includes("**오류** (`error`)"));
  assert.ok(md.includes("`파라미터_타입_불일치`"));
  assert.ok(md.includes("`클립_호환_불가`"));
  assert.ok(md.includes("| 오류 (`error`) |"));
});

test("마크다운: 클램프 제안 표에 입력값·최소·최대·제안값을 보여준다", () => {
  const result = validateEffectPreset(makeInput({ overrides: { radius: 150 } }));
  const md = formatMarkdown(result);
  assert.ok(md.includes("| 파라미터 | 입력값 | 최소 | 최대 | 제안값 |"));
  assert.ok(md.includes("| `radius` | 150 | 0 | 100 | 100 |"));
});

test("마크다운: 자동 클램프 결과와 출처·변경 표시", () => {
  const result = validateEffectPreset(
    makeInput({ overrides: { radius: 150 }, policy: { autoClamp: true } })
  );
  const md = formatMarkdown(result);
  assert.ok(md.includes("**경고** (`warning`)"));
  assert.ok(md.includes("| `radius` | 100 | override | 클램프 적용 |"));
  assert.ok(md.includes("| `radius` | clamp |"));
});

test("마크다운: 셀의 파이프와 줄바꿈을 이스케이프한다", () => {
  const result = {
    id: "x",
    title: "제목",
    verdict: "error",
    mode: "append",
    preset: { id: "p", version: "1.0.0", effect: "blur" },
    clip: { id: "c", kind: "video", durationMs: 1000, effectCountBefore: 0, effectCountAfter: 1 },
    summary: { error: 1, warning: 0, pass: 0, total: 1 },
    findings: [
      {
        severity: "error",
        code: "파라미터_범위_초과",
        param: "a|b",
        message: "첫 줄\n둘째 | 줄"
      }
    ],
    clampSuggestions: {},
    applied: null,
    stackBefore: [],
    stackAfter: []
  };
  const md = formatMarkdown(result);
  const row = md.split("\n").find((line) => line.includes("파라미터_범위_초과"));
  assert.ok(row.includes("`a\\|b`"));
  assert.ok(row.includes("첫 줄 둘째 \\| 줄"));
});

test("마크다운: applied가 null이면 적용 결과 없음으로 표시", () => {
  const input = makeInput();
  delete input.preset;
  const result = validateEffectPreset(input);
  const md = formatMarkdown(result);
  assert.ok(md.includes("적용 결과가 없습니다."));
  assert.ok(md.includes("변경 기록이 없습니다."));
});

test("마크다운: findings/changes가 비어 있어도 안전하게 출력한다", () => {
  const result = {
    id: null,
    title: null,
    verdict: "pass",
    mode: "append",
    preset: { id: "p", version: "1.0.0", effect: "blur" },
    clip: { id: "c", kind: "video", durationMs: 1000, effectCountBefore: 0, effectCountAfter: 0 },
    summary: { error: 0, warning: 0, pass: 0, total: 0 },
    findings: [],
    clampSuggestions: {},
    applied: { effectId: null, effect: "blur", params: {}, provenance: {}, clamped: {}, changes: [] },
    stackBefore: [],
    stackAfter: []
  };
  const md = formatMarkdown(result);
  assert.ok(md.includes("판정 항목이 없습니다."));
  assert.ok(md.includes("클램프 제안값이 없습니다."));
  assert.ok(md.includes("파라미터가 없습니다."));
  assert.ok(md.includes("변경 기록이 없습니다."));
  assert.ok(md.includes("(제목 없음)"));
});

test("마크다운: 스택 적용 전/후를 표시한다", () => {
  const clip = makeClip({
    effects: [{ id: "fx-old", effect: "blur", params: { radius: 12 } }]
  });
  const result = validateEffectPreset(
    makeInput({ clip, mode: "replace", overrides: { radius: 24 } })
  );
  const md = formatMarkdown(result);
  assert.ok(md.includes("- 적용 전: fx-old:blur[radius=12]"));
  assert.ok(md.includes("fx-old:blur[radius=24"));
});
