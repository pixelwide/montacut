import assert from "node:assert/strict";
import test from "node:test";
import {
  applyClipRenames,
  planClipRenames,
  sanitizeClipName,
  summarizePlan,
} from "../src/modules/clip-rename.mjs";

const clips = () => [
  { id: "a", name: "인트로", track: "V1", start: 10 },
  { id: "b", name: "댄스", track: "V1", start: 0 },
  { id: "c", name: "댄스", track: "V2", start: 20 },
];

test("pattern with padded index, input order", () => {
  const plan = planClipRenames(clips(), { pattern: "Scene {index:03} - {name}" });
  assert.deepEqual(plan.map((p) => p.to), [
    "Scene 001 - 인트로",
    "Scene 002 - 댄스",
    "Scene 003 - 댄스",
  ]);
  assert.ok(plan.every((p) => p.changed));
});

test("orderBy start numbers by timeline position, returns input order", () => {
  const plan = planClipRenames(clips(), {
    pattern: "{index:02} {name}",
    orderBy: "start",
  });
  assert.deepEqual(plan.map((p) => p.to), ["02 인트로", "01 댄스", "03 댄스"]);
});

test("prefix/suffix and find/replace without pattern", () => {
  const plan = planClipRenames(clips(), {
    find: "댄스",
    replace: "Dance",
    prefix: "[MV] ",
    suffix: " v2",
  });
  assert.deepEqual(plan.map((p) => p.to), [
    "[MV] 인트로 v2",
    "[MV] Dance v2",
    "[MV] Dance v2 (2)",
  ]);
});

test("track token and startIndex/step", () => {
  const plan = planClipRenames(clips(), {
    pattern: "{track}-{index}",
    startIndex: 10,
    step: 5,
  });
  assert.deepEqual(plan.map((p) => p.to), ["V1-10", "V1-15", "V2-20"]);
});

test("selectedIds renames only selected and reserves other names", () => {
  const plan = planClipRenames(clips(), {
    pattern: "댄스",
    selectedIds: ["a"],
  });
  assert.deepEqual(plan.map((p) => p.to), ["댄스 (2)", "댄스", "댄스"]);
  assert.deepEqual(plan.map((p) => p.changed), [true, false, false]);
});

test("dedupe is case-insensitive and can be turned off", () => {
  const input = [
    { id: 1, name: "Cut" },
    { id: 2, name: "cut" },
    { id: 3, name: "CUT" },
  ];
  assert.deepEqual(planClipRenames(input).map((p) => p.to), [
    "Cut",
    "cut (2)",
    "CUT (3)",
  ]);
  assert.deepEqual(
    planClipRenames(input, { dedupe: false }).map((p) => p.to),
    ["Cut", "cut", "CUT"],
  );
});

test("sanitize: forbidden chars, spaces, empty fallback, Korean kept", () => {
  assert.equal(sanitizeClipName('a/b:c*d?e"f<g>h|i\\j'), "a_b_c_d_e_f_g_h_i_j");
  assert.equal(sanitizeClipName("  댄스   씬  "), "댄스 씬");
  assert.equal(sanitizeClipName("   "), "untitled");
  assert.equal(sanitizeClipName("..."), "untitled");
  const plan = planClipRenames([{ id: "x", name: "a/b" }], { pattern: "{name}" });
  assert.equal(plan[0].to, "a_b");
});

test("applyClipRenames returns new objects and does not mutate input", () => {
  const input = clips();
  const plan = planClipRenames(input, { pattern: "{index}. {name}" });
  const out = applyClipRenames(input, plan);
  assert.deepEqual(out.map((c) => c.name), ["1. 인트로", "2. 댄스", "3. 댄스"]);
  assert.equal(input[0].name, "인트로");
  assert.notEqual(out[0], input[0]);
  assert.equal(out[0].track, "V1");
});

test("summarizePlan counts changed entries", () => {
  const plan = planClipRenames(clips(), { selectedIds: ["b"], suffix: "!" });
  assert.deepEqual(summarizePlan(plan), { total: 3, changed: 1, unchanged: 2 });
});

test("unchanged when pattern reproduces the same name", () => {
  const plan = planClipRenames([{ id: "a", name: "인트로" }], { pattern: "{name}" });
  assert.deepEqual(plan, [{ id: "a", from: "인트로", to: "인트로", changed: false }]);
});

test("empty clip list plans to empty array", () => {
  assert.deepEqual(planClipRenames([], { pattern: "{index}" }), []);
});

test("validation errors", () => {
  assert.throws(() => planClipRenames("nope"), TypeError);
  assert.throws(() => planClipRenames([{ id: "a" }]), TypeError);
  assert.throws(
    () => planClipRenames([{ id: "a", name: "x" }, { id: "a", name: "y" }]),
    /duplicate clip id/,
  );
  assert.throws(() => planClipRenames(clips(), { pattern: "{bogus}" }), /unknown pattern token/);
  assert.throws(() => planClipRenames(clips(), { startIndex: -1 }), TypeError);
  assert.throws(() => planClipRenames(clips(), { step: 0 }), TypeError);
  assert.throws(() => planClipRenames(clips(), { selectedIds: ["zzz"] }), /unknown id/);
  assert.throws(
    () => planClipRenames([{ id: "a", name: "x" }], { orderBy: "start" }),
    /numeric start/,
  );
  assert.throws(() => applyClipRenames(clips(), []), TypeError);
  assert.throws(() => sanitizeClipName(42), TypeError);
});
