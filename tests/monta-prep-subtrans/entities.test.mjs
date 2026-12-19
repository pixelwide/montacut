import test from "node:test";
import assert from "node:assert/strict";

import {
  Rules,
  check_entities,
  extract_numbers,
  extract_proper_nouns,
  extract_units,
  normalize_number,
} from "../../src/modules/monta-prep-subtrans/scripts/subtitle/index.mjs";
import { makeCue, codes } from "./helpers.mjs";

test("test_numbers_units_proper_nouns_preserved", () => {
  const rules = new Rules({ max_chars_per_line: 200 });
  const cue = makeCue({
    source: "MontaCut 과 Seoul 에서 1,200 상품을 15% 할인하고 10 km 이동합니다.",
    target: "At MontaCut and Seoul, 1,200 products are 15% off and move 10 km.",
    start: 0,
    end: 10.0,
  });
  assert.deepEqual(check_entities(cue, rules), []);
});

test("test_missing_number_proper_noun_unit", () => {
  const rules = new Rules({ max_chars_per_line: 200 });
  const cue = makeCue({
    source: "NASA 는 3.5 kg 을 20% 늘렸다.",
    target: "It increased by 20 percent.",
    start: 0,
    end: 10.0,
  });
  const findings = check_entities(cue, rules);
  const byCode = {};
  for (const f of findings) {
    (byCode[f.code] ??= []).push(f);
  }
  assert.ok(byCode.NUMBER_MISSING);
  assert.equal(byCode.NUMBER_MISSING[0].details.number, "3.5");
  assert.equal(byCode.NUMBER_MISSING[0].severity, "error");
  assert.ok(byCode.PROPER_NOUN_MISSING);
  assert.equal(byCode.PROPER_NOUN_MISSING[0].details.term, "NASA");
  assert.ok(byCode.UNIT_MISSING);
  const missingUnits = new Set(byCode.UNIT_MISSING.map((f) => f.details.unit));
  assert.deepEqual(missingUnits, new Set(["kg", "%"]));
});

test("test_explicit_proper_noun_from_rules", () => {
  const rules = new Rules({
    proper_nouns: ["몬타컷"],
    max_chars_per_line: 200,
  });
  const cue = makeCue({
    source: "몬타컷 은 좋다",
    target: "It is good",
    lang_pair: "ko->en",
  });
  const findings = check_entities(cue, rules);
  assert.ok(codes(findings).includes("PROPER_NOUN_MISSING"));
});

test("test_number_normalization", () => {
  assert.deepEqual(
    extract_numbers("1,200 and 01 and 3.50"),
    new Set(["1200", "1", "3.50"]),
  );
});

// --- 보강: 경계·오류 ---

test("number normalization handles leading zeros and fullwidth digits", () => {
  assert.equal(normalize_number("01"), "1");
  assert.equal(normalize_number("000"), "0");
  assert.equal(normalize_number("1,200"), "1200");
  assert.equal(normalize_number("3.50"), "3.50");
  assert.equal(normalize_number("１，２００"), "１，２００"); // 전각 쉼표는 구분자가 아님
  assert.deepEqual(
    extract_numbers("１,２００ 개와 ０１"),
    new Set(["1200", "1"]),
  );
  assert.equal(normalize_number("０１"), "1");
});

test("comma and leading-zero number variants match across source and target", () => {
  const rules = new Rules({ max_chars_per_line: 200 });
  const cue = makeCue({
    source: "01 개와 1,200 원",
    target: "1200 and 1",
    start: 0,
    end: 10.0,
  });
  const findings = check_entities(cue, rules);
  // 단위(개, 원)는 누락 경고, 숫자 누락 오류는 없어야 한다.
  assert.ok(!codes(findings).includes("NUMBER_MISSING"));
  const units = findings
    .filter((f) => f.code === "UNIT_MISSING")
    .map((f) => f.details.unit)
    .sort();
  assert.deepEqual(units, ["개", "원"]);
});

test("units are normalized to lowercase after matching", () => {
  // UNIT_RE 자체는 대소문자를 구분하고, 매칭된 단위만 소문자로 비교한다(원본 동작).
  assert.deepEqual(
    extract_units("10 KM 15% 3.5 KG 20 mL 5 L"),
    new Set(["%", "ml", "l"]),
  );
  const rules = new Rules({ max_chars_per_line: 200 });
  const cue = makeCue({
    source: "10 km 와 20 mL",
    target: "10 km and 20 ml",
    start: 0,
    end: 10.0,
  });
  const findings = check_entities(cue, rules);
  assert.ok(!codes(findings).includes("UNIT_MISSING"));
});

test("uppercase units outside UNIT_RE are not recognized (original limitation)", () => {
  assert.deepEqual(extract_units("10 KM"), new Set());
  assert.deepEqual(extract_units("20 ML"), new Set());
  const rules = new Rules({ max_chars_per_line: 200 });
  const cue = makeCue({
    source: "10 km 이동",
    target: "move 10 KM",
    start: 0,
    end: 10.0,
  });
  const findings = check_entities(cue, rules);
  assert.deepEqual(codes(findings), ["UNIT_MISSING"]);
  assert.equal(findings[0].details.unit, "km");
});

test("unit extraction covers suffix units and units before non-letters", () => {
  assert.deepEqual(extract_units("2024년 3층 5호 2편"), new Set(["년", "층", "호", "편"]));
  // 단위 뒤에 영문자가 오면 다른 토큰으로 간주 (예: 10 min vs 10 minx)
  assert.deepEqual(extract_units("10 min"), new Set(["min"]));
  assert.deepEqual(extract_units("10 minx"), new Set());
});

test("proper noun token matching respects ASCII word boundaries", () => {
  const rules = new Rules({ max_chars_per_line: 200 });
  const cue = makeCue({
    source: "NASA 발표",
    target: "NASAL report",
    lang_pair: "ko->en",
    start: 0,
    end: 10.0,
  });
  const findings = check_entities(cue, rules);
  assert.deepEqual(codes(findings), ["PROPER_NOUN_MISSING"]);
  assert.equal(findings[0].details.term, "NASA");
});

test("proper noun extraction rules match original heuristics", () => {
  // 문장 첫머리(문자열 시작) 대문자 단어는 고유명사 아님
  assert.deepEqual(extract_proper_nouns("Hello world"), new Set());
  // 마침표/느낌표/물음표/따옴표 뒤 문장 첫머리도 제외
  assert.deepEqual(extract_proper_nouns("Hi. Seoul is nice."), new Set());
  // 쉼표 뒤 등 문장 첫머리가 아닌 대문자 단어는 포함
  assert.deepEqual(extract_proper_nouns("Hello, Seoul is nice"), new Set(["Seoul"]));
  // 내부 대문자/약어는 문장 첫머리여도 포함
  assert.deepEqual(
    extract_proper_nouns("MontaCut and NASA work."),
    new Set(["MontaCut", "NASA"]),
  );
  // 명시 용어는 원문에 등장할 때만 포함
  assert.deepEqual(
    extract_proper_nouns("몬타컷 은 좋다", ["몬타컷", "없는말"]),
    new Set(["몬타컷"]),
  );
});

test("explicit proper noun substring match for non-ASCII terms", () => {
  const rules = new Rules({
    proper_nouns: ["몬타컷"],
    max_chars_per_line: 200,
  });
  const cue = makeCue({
    source: "몬타컷 은 좋다",
    target: "몬타컷입니다",
    lang_pair: "ko->en",
  });
  const findings = check_entities(cue, rules);
  assert.ok(!codes(findings).includes("PROPER_NOUN_MISSING"));
});

test("missing numbers are reported in numeric order", () => {
  const rules = new Rules({ max_chars_per_line: 200 });
  const cue = makeCue({
    source: "10 과 2 와 3.5",
    target: "nothing",
    lang_pair: "ko->en",
  });
  const numbers = check_entities(cue, rules)
    .filter((f) => f.code === "NUMBER_MISSING")
    .map((f) => f.details.number);
  assert.deepEqual(numbers, ["2", "3.5", "10"]);
});

test("empty source produces no entity findings", () => {
  const rules = new Rules({ max_chars_per_line: 200 });
  const cue = makeCue({ source: "", target: "Hello" });
  assert.deepEqual(check_entities(cue, rules), []);
});
