import test from "node:test";
import assert from "node:assert/strict";

import { Rules, check_timeline } from "../../src/modules/monta-prep-subtrans/scripts/subtitle/index.mjs";
import { makeCue, codes } from "./helpers.mjs";

test("test_overlap_detected", () => {
  const a = makeCue({ id: "a", start: 0.0, end: 2.0 });
  const b = makeCue({ id: "b", start: 1.5, end: 3.5 });
  const findings = check_timeline([b, a], new Rules()); // 정렬되지 않은 입력
  assert.deepEqual(codes(findings), ["TIMELINE_OVERLAP"]);
  assert.equal(findings[0].severity, "error");
  assert.ok(Math.abs(findings[0].details.overlap - 0.5) < 1e-3);
});

test("test_non_adjacent_overlap_detected", () => {
  const a = makeCue({ id: "a", start: 0.0, end: 10.0 });
  const b = makeCue({ id: "b", start: 1.0, end: 2.0 });
  const c = makeCue({ id: "c", start: 3.0, end: 4.0 });
  const findings = check_timeline([a, b, c], new Rules());
  const overlaps = findings.filter((f) => f.code === "TIMELINE_OVERLAP");
  assert.equal(overlaps.length, 2);
});

test("test_gap_boundary_and_short_gap", () => {
  const rules = new Rules({ min_gap: 0.083 });
  const a = makeCue({ id: "a", start: 0.0, end: 2.0 });
  const okB = makeCue({ id: "b", start: 2.083, end: 4.0 });
  assert.deepEqual(check_timeline([a, okB], rules), []);
  const shortB = makeCue({ id: "b", start: 2.05, end: 4.0 });
  const findings = check_timeline([a, shortB], rules);
  assert.deepEqual(codes(findings), ["TIMELINE_GAP_TOO_SHORT"]);
  assert.equal(findings[0].severity, "warning");
});

// --- 보강: 경계·오류 ---

test("touching cues with min_gap 0 are clean", () => {
  const rules = new Rules({ min_gap: 0 });
  const a = makeCue({ id: "a", start: 0.0, end: 2.0 });
  const b = makeCue({ id: "b", start: 2.0, end: 4.0 });
  assert.deepEqual(check_timeline([a, b], rules), []);
});

test("exact boundary touch is not an overlap", () => {
  const rules = new Rules({ min_gap: 0 });
  const a = makeCue({ id: "a", start: 0.0, end: 2.0 });
  const b = makeCue({ id: "b", start: 2.0, end: 4.0 });
  assert.deepEqual(
    check_timeline([a, b], rules).filter((f) => f.code === "TIMELINE_OVERLAP"),
    [],
  );
});

test("zero-length and inverted cues do not crash timeline check", () => {
  const a = makeCue({ id: "a", start: 2.0, end: 2.0 });
  const b = makeCue({ id: "b", start: 3.0, end: 4.0 });
  // duration 검사는 check_timing 담당, timeline 은 겹침/간격만 본다.
  assert.deepEqual(check_timeline([a, b], new Rules({ min_gap: 0 })), []);
});

test("empty cue list returns no findings", () => {
  assert.deepEqual(check_timeline([], new Rules()), []);
});

test("overlap reported once per active/current pair with correct details", () => {
  const a = makeCue({ id: "a", start: 0.0, end: 5.0 });
  const b = makeCue({ id: "b", start: 1.0, end: 2.0 });
  const findings = check_timeline([b, a], new Rules());
  assert.deepEqual(codes(findings), ["TIMELINE_OVERLAP"]);
  assert.equal(findings[0].cue_id, "b");
  assert.equal(findings[0].details.previous_id, "a");
  assert.equal(findings[0].details.current_id, "b");
  assert.equal(findings[0].details.overlap, 4);
});

test("same start/end cues are sorted by id and overlap is detected", () => {
  const b = makeCue({ id: "b", start: 0.0, end: 1.0 });
  const a = makeCue({ id: "a", start: 0.0, end: 1.0 });
  const findings = check_timeline([b, a], new Rules({ min_gap: 0 }));
  assert.deepEqual(codes(findings), ["TIMELINE_OVERLAP"]);
  assert.equal(findings[0].cue_id, "b");
  assert.equal(findings[0].details.previous_id, "a");
});

test("gap smaller than min_gap across multiple cues reports each short gap", () => {
  const rules = new Rules({ min_gap: 0.1 });
  const cues = [
    makeCue({ id: "a", start: 0.0, end: 1.0 }),
    makeCue({ id: "b", start: 1.05, end: 2.0 }),
    makeCue({ id: "c", start: 2.05, end: 3.0 }),
  ];
  const findings = check_timeline(cues, rules);
  assert.deepEqual(codes(findings), [
    "TIMELINE_GAP_TOO_SHORT",
    "TIMELINE_GAP_TOO_SHORT",
  ]);
  assert.deepEqual(
    findings.map((f) => f.details.previous_id),
    ["a", "b"],
  );
});

test("overlap suppresses gap warning for that pair", () => {
  const rules = new Rules({ min_gap: 0.5 });
  const a = makeCue({ id: "a", start: 0.0, end: 2.0 });
  const b = makeCue({ id: "b", start: 1.9, end: 3.0 });
  const findings = check_timeline([a, b], rules);
  assert.deepEqual(codes(findings), ["TIMELINE_OVERLAP"]);
});
