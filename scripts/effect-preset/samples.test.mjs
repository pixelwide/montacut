import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { validateEffectPreset } from "./validator.mjs";
import { formatJson, formatMarkdown } from "./report.mjs";

const samplesDir = fileURLToPath(new URL("./samples/", import.meta.url));

function loadSample(name) {
  return JSON.parse(readFileSync(path.join(samplesDir, name), "utf8"));
}

function codes(result) {
  return result.findings.map((f) => f.code);
}

const sampleFiles = readdirSync(samplesDir).filter((f) => f.endsWith(".json")).sort();

test("샘플: 합성 샘플이 최소 8건 존재한다", () => {
  assert.ok(sampleFiles.length >= 8, `샘플 수가 부족함: ${sampleFiles.length}`);
});

test("샘플: 모든 샘플이 유효한 JSON이고 검사 결과를 JSON으로 직렬화할 수 있다", () => {
  for (const file of sampleFiles) {
    const input = loadSample(file);
    const result = validateEffectPreset(input);
    const parsed = JSON.parse(formatJson(result));
    assert.ok(["pass", "warning", "error"].includes(parsed.verdict), file);
    assert.ok(parsed.summary.total === parsed.findings.length, file);
    assert.ok(formatMarkdown(result).includes("# 이펙트 프리셋 정합 검사 결과"), file);
  }
});

test("샘플 01: 정상 추가 적용은 통과", () => {
  const result = validateEffectPreset(loadSample("01-normal-append.json"));
  assert.equal(result.verdict, "pass");
  assert.ok(codes(result).includes("적용_정상"));
  assert.equal(result.applied.params.radius, 24);
  assert.equal(result.applied.params.quality, "high");
  assert.equal(result.stackAfter.length, 1);
});

test("샘플 02: 범위 초과와 클램프 제안값", () => {
  const result = validateEffectPreset(loadSample("02-out-of-range-clamp-suggestion.json"));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("파라미터_범위_초과"));
  assert.equal(result.clampSuggestions.radius, 100);
  assert.equal(result.applied.params.radius, 150);
});

test("샘플 03: 타입 불일치 3건", () => {
  const result = validateEffectPreset(loadSample("03-type-mismatch.json"));
  assert.equal(result.verdict, "error");
  assert.equal(codes(result).filter((c) => c === "파라미터_타입_불일치").length, 2);
  assert.equal(codes(result).filter((c) => c === "열거값_불일치").length, 1);
});

test("샘플 04: 버전 매핑과 기존 값 보존", () => {
  const result = validateEffectPreset(loadSample("04-version-rename-mapping.json"));
  assert.equal(result.verdict, "warning");
  assert.ok(codes(result).includes("버전_마이그레이션_적용"));
  assert.equal(codes(result).filter((c) => c === "파라미터_이름_변경").length, 2);
  assert.equal(result.applied.params.radius, 20);
  assert.equal(result.applied.params.intensity, 0.8);
});

test("샘플 05: 병합 보존과 오버라이드 덮어쓰기", () => {
  const result = validateEffectPreset(loadSample("05-merge-conflict-preserve.json"));
  assert.equal(result.verdict, "warning");
  assert.ok(codes(result).includes("기존_값_보존"));
  const overrideWarnings = result.findings.filter(
    (f) => f.code === "기존_값_덮어쓰기" && f.detail?.source === "override"
  );
  assert.equal(overrideWarnings.length, 1);
  assert.equal(result.applied.params.radius, 20);
  assert.equal(result.applied.params.quality, "low");
});

test("샘플 06: 병합 덮어쓰기 정책", () => {
  const result = validateEffectPreset(loadSample("06-merge-conflict-overwrite.json"));
  assert.equal(result.verdict, "warning");
  assert.equal(codes(result).filter((c) => c === "기존_값_덮어쓰기").length, 2);
  assert.equal(result.applied.params.radius, 10);
  assert.equal(result.applied.params.intensity, 0.5);
});

test("샘플 07: 클립 종류 호환 불가", () => {
  const result = validateEffectPreset(loadSample("07-clip-incompatible.json"));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("클립_호환_불가"));
});

test("샘플 08: NaN과 알 수 없는 파라미터", () => {
  const result = validateEffectPreset(loadSample("08-nonfinite-and-unknown.json"));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("파라미터_비유한값"));
  assert.ok(codes(result).includes("알_수_없는_파라미터"));
});

test("샘플 09: 버전 매핑 없음", () => {
  const result = validateEffectPreset(loadSample("09-version-migration-missing.json"));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("버전_매핑_없음"));
});

test("샘플 10: 자동 클램프 경고와 클립 길이 상한", () => {
  const result = validateEffectPreset(loadSample("10-auto-clamp-warning.json"));
  assert.equal(result.verdict, "warning");
  assert.ok(codes(result).includes("파라미터_클램프_적용"));
  assert.equal(result.clampSuggestions.durationMs, 1200);
  assert.equal(result.applied.params.durationMs, 1200);
  assert.equal(result.applied.clamped.durationMs, 1200);
});

test("샘플 11: 교체 시 기존 값 폐기 경고", () => {
  const result = validateEffectPreset(loadSample("11-replace-discard-existing.json"));
  assert.equal(result.verdict, "warning");
  assert.equal(codes(result).filter((c) => c === "교체_기존값_폐기").length, 2);
  assert.equal(result.applied.params.radius, 24);
  assert.equal(Object.prototype.hasOwnProperty.call(result.applied.params, "glow"), false);
});

test("샘플 12: 중복 추가와 최대 개수 초과", () => {
  const result = validateEffectPreset(loadSample("12-append-duplicate-limit.json"));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("중복_이펙트"));
  assert.ok(codes(result).includes("이펙트_개수_초과"));
});
