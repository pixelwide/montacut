import test from "node:test";
import assert from "node:assert/strict";
import {
  validateParamDefinitions,
  validateParamValue,
  clampNumber,
  valuesEqual,
  NON_FINITE_SENTINELS
} from "./params.mjs";

const numDef = { name: "radius", type: "number", min: 0, max: 100, default: 10, unit: "px" };
const intDef = { name: "count", type: "integer", min: 1, max: 10, default: 1 };
const boolDef = { name: "enabled", type: "boolean", default: true };
const strDef = { name: "label", type: "string", minLength: 2, maxLength: 5, default: "abc" };
const enumDef = { name: "quality", type: "enum", values: ["low", "medium", "high"], default: "medium" };

test("정의: 유효한 파라미터 정의는 통과 판정을 낸다", () => {
  const { findings, defs } = validateParamDefinitions([
    numDef,
    intDef,
    boolDef,
    strDef,
    enumDef
  ]);
  assert.equal(defs.length, 5);
  assert.equal(findings.filter((f) => f.severity === "error").length, 0);
  assert.ok(findings.some((f) => f.code === "프리셋_정의_정상" && f.severity === "pass"));
});

test("정의: 파라미터 이름 중복은 오류", () => {
  const { findings, defs } = validateParamDefinitions([numDef, { ...numDef, default: 20 }]);
  assert.equal(defs.length, 1);
  assert.ok(findings.some((f) => f.code === "프리셋_파라미터_중복" && f.severity === "error"));
});

test("정의: 지원하지 않는 타입은 오류", () => {
  const { findings } = validateParamDefinitions([{ name: "x", type: "color", default: "#fff" }]);
  assert.ok(findings.some((f) => f.code === "프리셋_정의_오류"));
});

test("정의: min이 max보다 크면 범위 정의 오류", () => {
  const { findings } = validateParamDefinitions([
    { name: "x", type: "number", min: 10, max: 5, default: 7 }
  ]);
  assert.ok(findings.some((f) => f.code === "프리셋_범위_정의_오류"));
});

test("정의: 숫자 기본값이 범위를 벗어나면 기본값 오류", () => {
  const { findings } = validateParamDefinitions([
    { name: "x", type: "number", min: 0, max: 10, default: 20 }
  ]);
  assert.ok(findings.some((f) => f.code === "프리셋_기본값_오류"));
});

test("정의: 정수 기본값이 정수가 아니면 기본값 오류", () => {
  const { findings } = validateParamDefinitions([
    { name: "x", type: "integer", min: 0, max: 10, default: 1.5 }
  ]);
  assert.ok(findings.some((f) => f.code === "프리셋_기본값_오류"));
});

test("정의: enum 기본값이 허용값에 없으면 기본값 오류", () => {
  const { findings } = validateParamDefinitions([
    { name: "x", type: "enum", values: ["a", "b"], default: "c" }
  ]);
  assert.ok(findings.some((f) => f.code === "프리셋_기본값_오류"));
});

test("정의: 문자열 기본값 길이가 범위를 벗어나면 기본값 오류", () => {
  const { findings } = validateParamDefinitions([
    { name: "x", type: "string", minLength: 1, maxLength: 3, default: "toolong" }
  ]);
  assert.ok(findings.some((f) => f.code === "프리셋_기본값_오류"));
});

test("정의: 불리언 기본값 타입이 다르면 기본값 오류", () => {
  const { findings } = validateParamDefinitions([
    { name: "x", type: "boolean", default: "true" }
  ]);
  assert.ok(findings.some((f) => f.code === "프리셋_기본값_오류"));
});

test("정의: parameters가 배열이 아니면 정의 오류", () => {
  const { findings, defs } = validateParamDefinitions({});
  assert.equal(defs.length, 0);
  assert.ok(findings.some((f) => f.code === "프리셋_정의_오류"));
});

test("정의: 빈 파라미터 목록은 경고", () => {
  const { findings, defs } = validateParamDefinitions([]);
  assert.equal(defs.length, 0);
  assert.ok(findings.some((f) => f.code === "프리셋_파라미터_없음" && f.severity === "warning"));
});

test("값: 유효한 숫자는 통과", () => {
  const r = validateParamValue(numDef, 42);
  assert.equal(r.findings[0].code, "파라미터_정상");
  assert.equal(r.appliedValue, 42);
  assert.equal(r.clampSuggestion, null);
});

test("값: 숫자 자리에 문자열이 오면 타입 불일치", () => {
  const r = validateParamValue(numDef, "12");
  assert.equal(r.findings[0].code, "파라미터_타입_불일치");
  assert.equal(r.findings[0].severity, "error");
  assert.equal(r.findings[0].detail.actual, "string");
});

test("값: 숫자 자리에 불리언이 오면 타입 불일치", () => {
  const r = validateParamValue(numDef, true);
  assert.equal(r.findings[0].code, "파라미터_타입_불일치");
});

test("값: 상한 초과는 오류와 클램프 제안값(max)을 낸다", () => {
  const r = validateParamValue(numDef, 150);
  assert.equal(r.findings[0].code, "파라미터_범위_초과");
  assert.equal(r.findings[0].severity, "error");
  assert.equal(r.clampSuggestion, 100);
  assert.equal(r.appliedValue, 150);
  assert.equal(r.clamped, false);
  assert.equal(r.findings[0].detail.clampSuggestion, 100);
});

test("값: 하한 미만은 오류와 클램프 제안값(min)을 낸다", () => {
  const r = validateParamValue(numDef, -5);
  assert.equal(r.findings[0].code, "파라미터_범위_초과");
  assert.equal(r.clampSuggestion, 0);
});

test("값: autoClamp이면 경고로 바꾸고 클램프 값을 적용한다", () => {
  const r = validateParamValue(numDef, 150, { autoClamp: true });
  assert.equal(r.findings[0].code, "파라미터_클램프_적용");
  assert.equal(r.findings[0].severity, "warning");
  assert.equal(r.appliedValue, 100);
  assert.equal(r.clamped, true);
  assert.equal(r.clampSuggestion, 100);
});

test("값: 실제 NaN은 비유한값 오류", () => {
  const r = validateParamValue(numDef, Number.NaN);
  assert.equal(r.findings[0].code, "파라미터_비유한값");
  assert.equal(r.findings[0].severity, "error");
  assert.equal(r.findings[0].detail.value, "NaN");
});

test("값: Infinity/문자열 센티널은 비유한값 오류", () => {
  const r1 = validateParamValue(numDef, Number.POSITIVE_INFINITY);
  assert.equal(r1.findings[0].code, "파라미터_비유한값");
  assert.equal(r1.findings[0].detail.value, "Infinity");

  const r2 = validateParamValue(numDef, "NaN");
  assert.equal(r2.findings[0].code, "파라미터_비유한값");
  assert.ok(Number.isNaN(r2.value));

  const r3 = validateParamValue(numDef, "-Infinity");
  assert.equal(r3.findings[0].code, "파라미터_비유한값");
  assert.equal(r3.findings[0].detail.value, "-Infinity");
  assert.equal(NON_FINITE_SENTINELS.Infinity, Number.POSITIVE_INFINITY);
});

test("값: 정수 타입에 소수가 오면 정수 아님 오류", () => {
  const r = validateParamValue(intDef, 2.5);
  assert.equal(r.findings[0].code, "파라미터_정수_아님");
});

test("값: 정수 타입 정수값은 통과", () => {
  const r = validateParamValue(intDef, 3);
  assert.equal(r.findings[0].code, "파라미터_정상");
});

test("값: 불리언 타입 불일치", () => {
  const r = validateParamValue(boolDef, "true");
  assert.equal(r.findings[0].code, "파라미터_타입_불일치");
});

test("값: 문자열 길이 위반", () => {
  const tooLong = validateParamValue(strDef, "abcdef");
  assert.equal(tooLong.findings[0].code, "문자열_길이_위반");
  const tooShort = validateParamValue(strDef, "a");
  assert.equal(tooShort.findings[0].code, "문자열_길이_위반");
});

test("값: 문자열 타입 불일치", () => {
  const r = validateParamValue(strDef, 123);
  assert.equal(r.findings[0].code, "파라미터_타입_불일치");
});

test("값: enum 허용값 불일치", () => {
  const r = validateParamValue(enumDef, "ultra");
  assert.equal(r.findings[0].code, "열거값_불일치");
  assert.deepEqual(r.findings[0].detail.allowed, ["low", "medium", "high"]);
});

test("값: enum 허용값 일치", () => {
  const r = validateParamValue(enumDef, "high");
  assert.equal(r.findings[0].code, "파라미터_정상");
});

test("값: maxFromClipDuration은 클립 길이를 실효 상한으로 쓴다", () => {
  const def = {
    name: "durationMs",
    type: "number",
    min: 100,
    max: 5000,
    default: 500,
    unit: "ms",
    maxFromClipDuration: true
  };
  const r = validateParamValue(def, 2000, { clipDurationMs: 1200 });
  assert.equal(r.findings[0].code, "파라미터_범위_초과");
  assert.equal(r.clampSuggestion, 1200);
  assert.equal(r.findings[0].detail.max, 1200);
  assert.equal(r.findings[0].detail.effectiveMax, 1200);

  const ok = validateParamValue(def, 1000, { clipDurationMs: 1200 });
  assert.equal(ok.findings[0].code, "파라미터_정상");
});

test("값: 클립 길이가 없으면 maxFromClipDuration은 정의 max만 사용한다", () => {
  const def = {
    name: "durationMs",
    type: "number",
    min: 100,
    max: 5000,
    default: 500,
    maxFromClipDuration: true
  };
  const r = validateParamValue(def, 2000, { clipDurationMs: null });
  assert.equal(r.findings[0].code, "파라미터_정상");
});

test("유틸: clampNumber와 valuesEqual", () => {
  assert.equal(clampNumber(150, 0, 100), 100);
  assert.equal(clampNumber(-3, 0, 100), 0);
  assert.equal(clampNumber(50, 0, 100), 50);
  assert.equal(valuesEqual(Number.NaN, Number.NaN), true);
  assert.equal(valuesEqual({ a: 1 }, { a: 1 }), true);
  assert.equal(valuesEqual({ a: 1 }, { a: 2 }), false);
});
