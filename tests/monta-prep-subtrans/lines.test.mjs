import test from "node:test";
import assert from "node:assert/strict";

import { Rules, check_lines } from "../../src/modules/monta-prep-subtrans/scripts/subtitle/index.mjs";
import { makeCue, codes } from "./helpers.mjs";

test("test_line_count_and_length_limits", () => {
  const rules = new Rules({ max_lines: 2, max_chars_per_line: 5 });
  const cue = makeCue({
    source: "가나다라마바사아자차",
    target: "abcde\nfghij\nklmno",
  });
  const findings = check_lines(cue, rules);
  assert.ok(codes(findings).includes("LINE_COUNT_EXCEEDED"));
  assert.ok(!codes(findings).includes("LINE_TOO_LONG"));

  const longCue = makeCue({
    source: "가나다라마바사아자차",
    target: "abcdef",
  });
  assert.deepEqual(codes(check_lines(longCue, rules)), ["LINE_TOO_LONG"]);
});

test("test_korean_particle_line_break_warning", () => {
  const rules = new Rules({ max_chars_per_line: 100 });
  const cue = makeCue({
    source: "사과를 먹었다",
    target: "사과\n를 먹었다",
    lang_pair: "en->ko",
  });
  const findings = check_lines(cue, rules);
  assert.deepEqual(codes(findings), ["LINE_BREAK_BEFORE_FUNCTION_WORD"]);
  assert.equal(findings[0].details.token, "를");
});

test("test_korean_word_starting_with_particle_char_is_not_flagged", () => {
  const rules = new Rules({ max_chars_per_line: 100 });
  const cue = makeCue({
    source: "이것은 사과다",
    target: "이것은\n사과다",
    lang_pair: "en->ko",
  });
  assert.deepEqual(check_lines(cue, rules), []);
});

test("test_english_conjunction_line_break_warning", () => {
  const rules = new Rules({ max_chars_per_line: 100 });
  const cue = makeCue({
    source: "가나다라마바사아자차",
    target: "hello world\nand more",
    lang_pair: "ko->en",
  });
  const findings = check_lines(cue, rules);
  assert.deepEqual(codes(findings), ["LINE_BREAK_BEFORE_FUNCTION_WORD"]);
  assert.equal(findings[0].details.token.toLowerCase(), "and");
});

// --- 보강: 경계·오류 및 원본 오탐 수정 ---

test("first line starting with conjunction or particle is not flagged (bug fix)", () => {
  const rules = new Rules({ max_chars_per_line: 100 });
  // 원본은 줄바꿈이 없는 첫 줄도 '앞에서 분리'로 경고하는 오탐이 있었다.
  const cue = makeCue({
    source: "그리고 사과를 먹었다",
    target: "그리고 사과를 먹었다",
    lang_pair: "en->ko",
  });
  assert.deepEqual(check_lines(cue, rules), []);
  const single = makeCue({
    source: "를 먹었다",
    target: "를 먹었다",
    lang_pair: "en->ko",
  });
  assert.deepEqual(check_lines(single, rules), []);
});

test("korean conjunction at second line start is flagged", () => {
  const rules = new Rules({ max_chars_per_line: 100 });
  const cue = makeCue({
    source: "사과 그리고 배",
    target: "사과\n그리고 배",
    lang_pair: "en->ko",
  });
  const findings = check_lines(cue, rules);
  assert.deepEqual(codes(findings), ["LINE_BREAK_BEFORE_FUNCTION_WORD"]);
  assert.equal(findings[0].details.line, 2);
  assert.equal(findings[0].details.token, "그리고");
});

test("english conjunction is case-insensitive on second line", () => {
  const rules = new Rules({ max_chars_per_line: 100 });
  const cue = makeCue({
    source: "가나다",
    target: "hello\nBut more",
    lang_pair: "ko->en",
  });
  const findings = check_lines(cue, rules);
  assert.deepEqual(codes(findings), ["LINE_BREAK_BEFORE_FUNCTION_WORD"]);
  assert.equal(findings[0].details.token, "But");
});

test("particle without following space is not flagged (documented limitation)", () => {
  const rules = new Rules({ max_chars_per_line: 100 });
  const cue = makeCue({
    source: "사과를 먹었다",
    target: "사과\n를먹었다",
    lang_pair: "en->ko",
  });
  assert.deepEqual(check_lines(cue, rules), []);
});

test("word starting with particle on second line is not flagged", () => {
  const rules = new Rules({ max_chars_per_line: 100 });
  const cue = makeCue({
    source: "사과 이것은",
    target: "사과\n이것은",
    lang_pair: "en->ko",
  });
  assert.deepEqual(check_lines(cue, rules), []);
});

test("trailing newline does not create an extra line (Python splitlines parity)", () => {
  const rules = new Rules({ max_lines: 1, max_chars_per_line: 100 });
  const trailing = makeCue({ target: "abc\n" });
  assert.deepEqual(check_lines(trailing, rules), []);
  const two = makeCue({ target: "a\nb\n" });
  assert.deepEqual(codes(check_lines(two, rules)), ["LINE_COUNT_EXCEEDED"]);
  const blankTail = makeCue({ target: "a\n\n" });
  const findings = check_lines(blankTail, rules);
  assert.deepEqual(codes(findings), ["LINE_COUNT_EXCEEDED"]);
  assert.equal(findings[0].details.lines, 2);
});

test("CRLF and unicode line separators are split like Python splitlines", () => {
  const rules = new Rules({ max_lines: 1, max_chars_per_line: 100 });
  for (const target of ["a\r\nb", "a\rb", "a\u2028b", "a\u0085b"]) {
    const findings = check_lines(makeCue({ target }), rules);
    assert.deepEqual(codes(findings), ["LINE_COUNT_EXCEEDED"]);
  }
});

test("empty target has no line findings", () => {
  const rules = new Rules({ max_lines: 2, max_chars_per_line: 5 });
  assert.deepEqual(check_lines(makeCue({ target: "" }), rules), []);
});

test("long first line is still flagged for length", () => {
  const rules = new Rules({ max_chars_per_line: 3 });
  const findings = check_lines(makeCue({ target: "abcd" }), rules);
  assert.deepEqual(codes(findings), ["LINE_TOO_LONG"]);
  assert.equal(findings[0].details.line, 1);
  assert.equal(findings[0].details.chars, 4);
});

test("custom forbidden_line_starts applies regardless of target language", () => {
  const rules = new Rules({
    max_chars_per_line: 100,
    forbidden_line_starts: ["Also"],
  });
  const cue = makeCue({
    source: "x",
    target: "hello\nAlso more",
    lang_pair: "ko->en",
  });
  const findings = check_lines(cue, rules);
  assert.deepEqual(codes(findings), ["LINE_BREAK_BEFORE_FUNCTION_WORD"]);
  assert.equal(findings[0].details.token, "Also");
});

test("multiple lines accumulate length and break findings per line", () => {
  const rules = new Rules({ max_lines: 3, max_chars_per_line: 3 });
  const cue = makeCue({
    source: "x",
    target: "abcd\nand x\nabc",
    lang_pair: "ko->en",
  });
  const findings = check_lines(cue, rules);
  assert.deepEqual(codes(findings), [
    "LINE_TOO_LONG",
    "LINE_TOO_LONG",
    "LINE_BREAK_BEFORE_FUNCTION_WORD",
  ]);
  assert.equal(findings[0].details.line, 1);
  assert.equal(findings[1].details.line, 2);
  assert.equal(findings[2].details.line, 2);
});
