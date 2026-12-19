import test from "node:test";
import assert from "node:assert/strict";

import { Rules, check_cues, check_timing } from "../../src/modules/monta-prep-subtrans/scripts/subtitle/index.mjs";
import { makeCue, codes } from "./helpers.mjs";

test("test_cps_and_min_duration_boundaries", () => {
  const rules = new Rules({ cps_limit: 10.0, min_duration: 1.0 });
  const src = "가나다라마바사아자차"; // 10자
  const cue = makeCue({ source: src, target: "abcdefghij", start: 0, end: 1.0 });
  assert.deepEqual(check_timing(cue, rules), []);
});

test("test_cps_exceeded_error", () => {
  const rules = new Rules({ cps_limit: 10.0, min_duration: 1.0 });
  const cue = makeCue({
    source: "가나다라마바사아자차",
    target: "abcdefghijk", // 11자 / 1초
    start: 0,
    end: 1.0,
  });
  const findings = check_timing(cue, rules);
  assert.deepEqual(codes(findings), ["CPS_EXCEEDED"]);
  assert.equal(findings[0].severity, "error");
});

test("test_duration_too_short_warning", () => {
  const rules = new Rules({ cps_limit: 10.0, min_duration: 1.0 });
  const cue = makeCue({
    source: "가나다라마바사아자차",
    target: "abcde", // 5자 / 0.5초 -> CPS 10 (경계 통과)
    start: 0,
    end: 0.5,
  });
  const findings = check_timing(cue, rules);
  assert.deepEqual(codes(findings), ["DURATION_TOO_SHORT"]);
});

test("test_invalid_timing_is_error", () => {
  const cue = makeCue({ start: 2.0, end: 2.0 });
  const findings = check_timing(cue, new Rules());
  assert.deepEqual(codes(findings), ["TIMING_INVALID"]);
  assert.equal(findings[0].severity, "error");
  const report = check_cues([cue]);
  assert.equal(report.ok, false);
});

test("test_rules_validation_errors", () => {
  assert.throws(() => check_cues([], new Rules({ cps_limit: 0 })), Error);
  assert.throws(
    () => new Rules({ expansion_ranges: { "ko->en": [2.0, 1.0] } }).validate(),
    Error,
  );
  assert.throws(() => new Rules({ max_lines: 0 }).validate(), Error);
});

// --- 보강: 경계·오류 ---

test("invalid timing skips CPS and min duration checks", () => {
  const rules = new Rules({ cps_limit: 1.0, min_duration: 10.0 });
  const cue = makeCue({ start: 2.0, end: 1.0, target: "abcdefghij" });
  const findings = check_timing(cue, rules);
  assert.deepEqual(codes(findings), ["TIMING_INVALID"]);
  assert.equal(findings[0].details.duration, -1);
});

test("zero and negative duration are TIMING_INVALID", () => {
  for (const [start, end] of [[1.0, 1.0], [3.0, 2.0], [0.0, -0.5]]) {
    const findings = check_timing(makeCue({ start, end }), new Rules());
    assert.deepEqual(codes(findings), ["TIMING_INVALID"]);
  }
});

test("min_duration 0 allows any positive duration", () => {
  const rules = new Rules({ cps_limit: 1000.0, min_duration: 0.0 });
  const cue = makeCue({ start: 0, end: 0.001, target: "a" });
  assert.deepEqual(check_timing(cue, rules), []);
});

test("rules validation covers all fields and non-finite values", () => {
  assert.throws(
    () => new Rules({ default_expansion_range: [3.0, 1.0] }).validate(),
    /invalid expansion range/,
  );
  assert.throws(
    () => new Rules({ expansion_ranges: { "ko->en": [-1.0, 2.0] } }).validate(),
    /invalid expansion range/,
  );
  assert.throws(
    () => new Rules({ expansion_ranges: { "ko->en": [1.0] } }).validate(),
    /invalid expansion range/,
  );
  assert.throws(
    () => new Rules({ cps_limit: -1.0 }).validate(),
    /cps_limit must be > 0/,
  );
  assert.throws(
    () => new Rules({ cps_limit: Number.NaN }).validate(),
    /cps_limit must be > 0/,
  );
  assert.throws(
    () => new Rules({ min_duration: -0.1 }).validate(),
    /min_duration must be >= 0/,
  );
  assert.throws(
    () => new Rules({ min_gap: -0.1 }).validate(),
    /min_gap must be >= 0/,
  );
  assert.throws(
    () => new Rules({ max_chars_per_line: 0 }).validate(),
    /max_chars_per_line must be >= 1/,
  );
  // 정상 경계값은 통과
  new Rules({
    cps_limit: 0.001,
    min_duration: 0,
    min_gap: 0,
    max_lines: 1,
    max_chars_per_line: 1,
  }).validate();
});

test("check_cues uses default rules when rules omitted or null", () => {
  const cue = makeCue({ source: "안녕하세요", target: "Hello", start: 0, end: 2.0 });
  assert.equal(check_cues([cue]).ok, true);
  assert.equal(check_cues([cue], null).ok, true);
});

test("rules constructor does not share mutable defaults", () => {
  const a = new Rules();
  a.expansion_ranges["ko->en"][0] = 99;
  a.forbidden_line_starts.push("X");
  const b = new Rules();
  assert.deepEqual(b.expansion_ranges["ko->en"], [0.9, 2.2]);
  assert.equal(b.forbidden_line_starts.includes("X"), false);
});
