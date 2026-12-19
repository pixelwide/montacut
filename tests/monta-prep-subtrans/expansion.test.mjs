import test from "node:test";
import assert from "node:assert/strict";

import {
  Rules,
  check_cues,
  check_expansion,
  count_chars,
} from "../../src/modules/monta-prep-subtrans/scripts/subtitle/index.mjs";
import { makeCue, codes } from "./helpers.mjs";

test("test_clean_cue_has_no_findings", () => {
  const cue = makeCue({ source: "안녕하세요", target: "Hello", start: 0, end: 2.0 });
  const report = check_cues([cue]);
  assert.deepEqual(report.findings, []);
  assert.equal(report.ok, true);
});

test("test_expansion_boundaries_are_inclusive", () => {
  const rules = new Rules();
  // ko->en 하한 0.9: 10자 -> 9자
  const low = makeCue({ source: "가나다라마바사아자차", target: "abcdefghi" });
  assert.deepEqual(check_expansion(low, rules), []);
  // 상한 2.2: 10자 -> 22자
  const high = makeCue({
    source: "가나다라마바사아자차",
    target: "abcdefghijklmnopqrstuv",
  });
  assert.deepEqual(check_expansion(high, rules), []);
});

test("test_expansion_too_low_and_high", () => {
  const rules = new Rules();
  const low = makeCue({ source: "가나다라마바사아자차", target: "abcdefgh" });
  assert.deepEqual(codes(check_expansion(low, rules)), ["EXPANSION_TOO_LOW"]);
  const high = makeCue({
    source: "가나다라마바사아자차",
    target: "abcdefghijklmnopqrstuvw",
  });
  assert.deepEqual(codes(check_expansion(high, rules)), ["EXPANSION_TOO_HIGH"]);
});

test("test_empty_source_is_warning_not_error", () => {
  const cue = makeCue({ source: "", target: "Hello" });
  const findings = check_expansion(cue, new Rules());
  assert.deepEqual(codes(findings), ["EXPANSION_EMPTY_SOURCE"]);
  assert.equal(findings[0].severity, "warning");
});

test("test_language_pair_range_and_default_fallback", () => {
  const rules = new Rules({
    expansion_ranges: { "ko->ja": [0.7, 1.3] },
    default_expansion_range: [0.5, 2.5],
  });
  const src = "가나다라마바사아자차"; // 10자
  const tgt = "abcdefghijklmno"; // 15자 -> 1.5
  const ja = makeCue({ source: src, target: tgt, lang_pair: "ko->ja" });
  assert.deepEqual(codes(check_expansion(ja, rules)), ["EXPANSION_TOO_HIGH"]);
  const unknown = makeCue({ source: src, target: tgt, lang_pair: "ko->xx" });
  assert.deepEqual(check_expansion(unknown, rules), []);
});

test("test_count_chars_space_option", () => {
  assert.equal(count_chars("a b\nc"), 3);
  assert.equal(count_chars("a b\nc", true), 5);
});

// --- 보강: 경계·옵션 ---

test("expansion include_spaces option changes ratio", () => {
  const src = "가나다 라마바"; // 공백 제외 6자, 포함 7자
  const tgt = "abcdefg"; // 7자
  // 공백 제외: 7/6 = 1.1667 (ko->en 범위 내), 포함: 7/7 = 1.0 (범위 내)
  const excluded = makeCue({ source: src, target: tgt });
  assert.deepEqual(check_expansion(excluded, new Rules()), []);
  // ko->ja 범위(0.7~1.3) + 공백 제외 시 7/6=1.1667 통과, 공백 포함 시 7/7=1.0 통과
  const rules = new Rules({
    expansion_ranges: { "ko->ja": [0.7, 1.0] },
    include_spaces: true,
  });
  const ja = makeCue({ source: src, target: tgt, lang_pair: "ko->ja" });
  assert.deepEqual(check_expansion(ja, rules), []);
  // 공백 제외였다면 7/6 > 1.0 이라 상한 초과가 됐어야 함
  const rulesNoSpaces = new Rules({ expansion_ranges: { "ko->ja": [0.7, 1.0] } });
  assert.deepEqual(codes(check_expansion(ja, rulesNoSpaces)), ["EXPANSION_TOO_HIGH"]);
});

test("expansion details are rounded to 4 decimals", () => {
  const cue = makeCue({ source: "가나다", target: "abcdef" }); // 2.0
  const low = makeCue({ source: "가나다", target: "a" }); // 0.3333...
  const findings = check_expansion(low, new Rules());
  assert.deepEqual(codes(findings), ["EXPANSION_TOO_LOW"]);
  assert.equal(findings[0].details.ratio, 0.3333);
  assert.equal(findings[0].details.source_chars, 3);
  assert.equal(findings[0].details.target_chars, 1);
  assert.equal(findings[0].details.lang_pair, "ko->en");
  assert.equal(findings[0].details.min, 0.9);
  assert.equal(findings[0].details.max, 2.2);
  // 정확히 범위 안인 2.0 은 finding 없음
  assert.deepEqual(check_expansion(cue, new Rules()), []);
});

test("expansion empty target with non-empty source is too low", () => {
  const cue = makeCue({ source: "가나다", target: "" });
  assert.deepEqual(codes(check_expansion(cue, new Rules())), ["EXPANSION_TOO_LOW"]);
});

test("expansion lang_pair with whitespace around arrow falls back to default range", () => {
  // 원본 동작 유지: expansion_ranges 는 lang_pair 문자열을 그대로 조회한다.
  const cue = makeCue({
    source: "가나다라마바사아자차", // 10자
    target: "abcdefghijklmno", // 15자 -> 1.5 (ko->ja 였다면 상한 초과)
    lang_pair: "ko -> ja",
  });
  const rules = new Rules({
    expansion_ranges: { "ko->ja": [0.7, 1.3] },
    default_expansion_range: [0.5, 2.5],
  });
  assert.deepEqual(check_expansion(cue, rules), []);
});

test("count_chars counts code points and collapses whitespace", () => {
  assert.equal(count_chars("😀a"), 2); // Python len 과 동등
  assert.equal(count_chars("  a\t\nb  "), 2);
  assert.equal(count_chars("  a\t\nb  ", true), 3); // "a b"
  assert.equal(count_chars(""), 0);
});
