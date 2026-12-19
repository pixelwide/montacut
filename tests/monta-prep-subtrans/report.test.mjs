import test from "node:test";
import assert from "node:assert/strict";

import {
  Finding,
  Report,
  Rules,
  check_cues,
  cues_from_dicts,
  rules_from_dict,
  target_lang,
} from "../../src/modules/monta-prep-subtrans/scripts/subtitle/index.mjs";
import { makeCue } from "./helpers.mjs";

test("test_report_to_dict_and_json", () => {
  // 11자 / 0.5초 -> CPS 22 로 상한 초과(error)
  const cue = makeCue({
    source: "가나다라마바사아자차",
    target: "abcdefghijk",
    start: 0,
    end: 0.5,
  });
  const report = check_cues([cue]);
  const data = report.to_dict();
  assert.equal(data.ok, false);
  assert.ok(data.error_count >= 1);
  JSON.stringify(data); // 직렬화 가능
});

test("test_rules_and_cues_from_dicts", () => {
  const rules = rules_from_dict({
    cps_limit: 12.0,
    expansion_ranges: { "ko->en": [1.0, 2.0] },
    proper_nouns: ["MontaCut"],
  });
  assert.equal(rules.cps_limit, 12.0);
  assert.deepEqual(rules.expansion_ranges["ko->en"], [1.0, 2.0]);
  assert.deepEqual(rules.proper_nouns, ["MontaCut"]);
  const cues = cues_from_dicts([
    { id: 1, start: 0, end: 2, source: "안녕", target: "Hi" },
  ]);
  assert.equal(cues[0].id, "1");
  assert.equal(cues[0].lang_pair, "ko->en");
});

// --- 보강: 리포트·직렬화·파싱 ---

test("empty report to_dict has zero counts and ok true", () => {
  const report = new Report();
  assert.equal(report.ok, true);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.to_dict(), {
    ok: true,
    error_count: 0,
    warning_count: 0,
    findings: [],
  });
});

test("warning-only report is ok and counts warnings", () => {
  const report = new Report([
    new Finding({
      code: "W",
      severity: "warning",
      cue_id: "c1",
      message: "warn",
      details: { a: 1 },
    }),
  ]);
  assert.equal(report.ok, true);
  assert.equal(report.errors.length, 0);
  assert.equal(report.warnings.length, 1);
  const data = report.to_dict();
  assert.equal(data.ok, true);
  assert.equal(data.error_count, 0);
  assert.equal(data.warning_count, 1);
});

test("finding to_dict copies details without aliasing", () => {
  const details = { value: 1 };
  const finding = new Finding({
    code: "X",
    severity: "error",
    cue_id: null,
    message: "msg",
    details,
  });
  const dict = finding.to_dict();
  assert.deepEqual(dict, {
    code: "X",
    severity: "error",
    cue_id: null,
    message: "msg",
    details: { value: 1 },
  });
  dict.details.value = 99;
  assert.equal(finding.details.value, 1);
});

test("rules_from_dict ignores unknown keys and supports all documented keys", () => {
  const rules = rules_from_dict({
    cps_limit: 11,
    min_duration: 0.5,
    max_lines: 3,
    max_chars_per_line: 30,
    min_gap: 0.2,
    include_spaces: true,
    expansion_ranges: { "ko->en": [1, 2] },
    default_expansion_range: [0.4, 2.4],
    forbidden_line_starts: ["그리고"],
    proper_nouns: ["MontaCut"],
    unknown_key: "ignored",
  });
  assert.equal(rules.cps_limit, 11);
  assert.equal(rules.min_duration, 0.5);
  assert.equal(rules.max_lines, 3);
  assert.equal(rules.max_chars_per_line, 30);
  assert.equal(rules.min_gap, 0.2);
  assert.equal(rules.include_spaces, true);
  assert.deepEqual(rules.expansion_ranges, { "ko->en": [1, 2] });
  assert.deepEqual(rules.default_expansion_range, [0.4, 2.4]);
  assert.deepEqual(rules.forbidden_line_starts, ["그리고"]);
  assert.deepEqual(rules.proper_nouns, ["MontaCut"]);
  rules.validate();
});

test("cues_from_dicts coerces types and rejects malformed cues", () => {
  const cues = cues_from_dicts([
    {
      id: 2,
      start: "1.5",
      end: "3.25",
      source: 10,
      target: "Hi",
      lang_pair: "en->ko",
    },
  ]);
  assert.equal(cues[0].id, "2");
  assert.equal(cues[0].start, 1.5);
  assert.equal(cues[0].end, 3.25);
  assert.equal(cues[0].source, "10");
  assert.equal(cues[0].target, "Hi");
  assert.equal(cues[0].lang_pair, "en->ko");

  assert.throws(
    () => cues_from_dicts([{ id: "a", start: 0, end: 1, source: "s" }]),
    /missing field 'target'/,
  );
  assert.throws(
    () =>
      cues_from_dicts([
        { id: "a", start: "abc", end: 1, source: "s", target: "t" },
      ]),
    /invalid start/,
  );
  assert.throws(() => cues_from_dicts([null]), /cue must be an object/);
  assert.throws(() => cues_from_dicts(["x"]), /cue must be an object/);
});

test("target_lang handles arrows, whitespace and missing arrows", () => {
  assert.equal(target_lang("ko->en"), "en");
  assert.equal(target_lang("KO -> EN"), "en");
  assert.equal(target_lang("ko->en->x"), "en->x");
  assert.equal(target_lang("KO"), "ko");
  assert.equal(target_lang(""), "");
});

test("check_cues finding order groups per-cue checks then timeline", () => {
  const rules = new Rules();
  const cues = [
    makeCue({
      id: "a",
      start: 0.0,
      end: 0.5,
      source: "가나다",
      target: "abcdefghij\nand more",
      lang_pair: "ko->en",
    }),
    makeCue({ id: "b", start: 0.4, end: 1.0, source: "안녕", target: "Hi" }),
  ];
  const report = check_cues(cues, rules);
  const codes = report.findings.map((f) => f.code);
  // cue a: expansion -> timing -> lines -> entities, cue b: ... -> timeline
  assert.equal(codes[0], "EXPANSION_TOO_HIGH");
  assert.ok(codes.includes("CPS_EXCEEDED"));
  assert.ok(codes.includes("LINE_BREAK_BEFORE_FUNCTION_WORD"));
  assert.equal(codes.at(-1), "TIMELINE_OVERLAP");
  assert.ok(report.findings.every((f) => typeof f.cue_id === "string"));
});
