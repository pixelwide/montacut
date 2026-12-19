import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PRESET_ID, PREVIEW_LENGTH_PRESETS, PREVIEW_RANGE_SCHEMA_VERSION, RECIPE_VERSION,
  applyLengthPreset, applyRecipe, computePreviewRange, createPreviewState, getPreviewRange,
  movePoint, nextPoint, parsePreviewState, previousPoint, selectPoint, serializePreviewState,
  setLoop, setPreviewLength,
} from "../src/modules/monta-sound-align-preview-range-ui-prep.mjs";
const points = [{ pointId: "p2", atMs: 6000 }, { pointId: "p1", atMs: 2000 }, { pointId: "p3", atMs: 9500 }];
const fresh = (extra = {}) => createPreviewState({ clipId: "clip-a", durationMs: 10000, points, ...extra });
const range = (extra = {}) => getPreviewRange(fresh(extra));
test("초기 상태: 기본 프리셋·정렬된 지점·미리듣기 구간·동결", () => {
  const s = fresh();
  assert.equal(s.version, PREVIEW_RANGE_SCHEMA_VERSION);
  assert.equal(DEFAULT_PRESET_ID, "medium");
  assert.deepEqual(s.points.map((p) => p.pointId), ["p1", "p2", "p3"]);
  assert.deepEqual([s.activePointId, s.beforeMs, s.afterMs, s.loop], ["p1", 1000, 1000, true]);
  assert.deepEqual(getPreviewRange(s), {
    startMs: 1000, endMs: 3000, lengthMs: 2000, clampedStart: false, clampedEnd: false, atMs: 2000, loop: true,
  });
  assert.ok(Object.isFrozen(s) && Object.isFrozen(s.points) && Object.isFrozen(s.points[0]));
  assert.ok(Object.isFrozen(s.range) && Object.isFrozen(getPreviewRange(s)));
  assert.deepEqual(PREVIEW_LENGTH_PRESETS.map((p) => p.id), ["short", "medium", "long"]);
  const ex = fresh({ preset: undefined, beforeMs: 300, afterMs: 700, activePointId: "p2" });
  assert.deepEqual([ex.beforeMs, ex.afterMs, ex.activePointId], [300, 700, "p2"]);
});
test("클립 경계 클램프: 시작·끝 경계에서 구간을 자르고 플래그를 남긴다", () => {
  assert.deepEqual(computePreviewRange({ atMs: 200, beforeMs: 500, afterMs: 500, durationMs: 1000 }), {
    startMs: 0, endMs: 700, lengthMs: 700, clampedStart: true, clampedEnd: false,
  });
  assert.deepEqual(computePreviewRange({ atMs: 900, beforeMs: 500, afterMs: 500, durationMs: 1000 }), {
    startMs: 400, endMs: 1000, lengthMs: 600, clampedStart: false, clampedEnd: true,
  });
  const both = range({ durationMs: 500, points: [{ pointId: "only", atMs: 250 }], beforeMs: 400, afterMs: 400 });
  assert.deepEqual(both, {
    startMs: 0, endMs: 500, lengthMs: 500, clampedStart: true, clampedEnd: true, atMs: 250, loop: true,
  });
  assert.equal(range({ activePointId: "p3" }).clampedEnd, true);
  const edge = range({ durationMs: 100, points: [{ pointId: "e", atMs: 100 }], beforeMs: 50, afterMs: 50 });
  assert.deepEqual([edge.startMs, edge.endMs], [50, 100]);
});
test("구간 길이 프리셋과 사용자 지정 길이", () => {
  let s = applyLengthPreset(fresh(), "short");
  assert.deepEqual([s.beforeMs, s.afterMs, getPreviewRange(s).lengthMs], [500, 500, 1000]);
  s = applyLengthPreset(s, "long");
  assert.deepEqual([s.beforeMs, s.afterMs], [2000, 2000]);
  assert.deepEqual(getPreviewRange(s), {
    startMs: 0, endMs: 4000, lengthMs: 4000, clampedStart: false, clampedEnd: false, atMs: 2000, loop: true,
  });
  s = setPreviewLength(s, { beforeMs: 250.1234, afterMs: 750.9876 });
  assert.deepEqual([s.beforeMs, s.afterMs], [250.123, 750.988]);
  assert.throws(() => applyLengthPreset(s, "huge"), RangeError);
  assert.throws(() => applyLengthPreset(s, 3), TypeError);
  assert.throws(() => setPreviewLength(s, { beforeMs: 0, afterMs: 100 }), RangeError);
  assert.throws(() => setPreviewLength(s, { beforeMs: 100 }), TypeError);
  assert.throws(() => setPreviewLength(s, { beforeMs: NaN, afterMs: 100 }), TypeError);
});
test("다음/이전 정렬 지점 이동은 시간순 순환하고 선택 API와 일치한다", () => {
  let s = fresh();
  assert.equal(nextPoint(s).activePointId, "p2");
  s = nextPoint(nextPoint(s));
  assert.deepEqual([s.activePointId, getPreviewRange(s).clampedEnd], ["p3", true]);
  assert.equal(nextPoint(s).activePointId, "p1");
  assert.equal(previousPoint(s).activePointId, "p2");
  assert.equal(previousPoint(fresh()).activePointId, "p3");
  assert.equal(movePoint(fresh(), 3).activePointId, "p1");
  assert.equal(movePoint(fresh(), -4).activePointId, "p3");
  assert.equal(selectPoint(fresh(), "p2").activePointId, "p2");
  const single = fresh({ points: [{ pointId: "solo", atMs: 100 }] });
  assert.deepEqual([nextPoint(single).activePointId, previousPoint(single).activePointId], ["solo", "solo"]);
  assert.throws(() => selectPoint(fresh(), "nope"), RangeError);
  assert.throws(() => movePoint(fresh(), 1.5), TypeError);
});
test("반복 재생 토글", () => {
  const s = setLoop(fresh(), false);
  assert.deepEqual([s.loop, getPreviewRange(s).loop, setLoop(s, true).loop], [false, false, true]);
  assert.throws(() => setLoop(s, "yes"), TypeError);
});
test("입력·경계 오류를 타입/범위 오류로 거부한다", () => {
  const bad = [
    [() => createPreviewState(), TypeError], [() => fresh({ clipId: "" }), TypeError], [() => fresh({ durationMs: 0 }), RangeError],
    [() => fresh({ durationMs: Infinity }), RangeError], [() => fresh({ points: [] }), TypeError], [() => fresh({ points: "x" }), TypeError],
    [() => fresh({ points: [{ pointId: "a", atMs: 1 }, { pointId: "a", atMs: 2 }] }), RangeError], [() => fresh({ points: [{ pointId: "a", atMs: -1 }] }), RangeError],
    [() => fresh({ points: [{ pointId: "a", atMs: 10001 }] }), RangeError], [() => fresh({ points: [{ pointId: "a", atMs: NaN }] }), TypeError], [() => fresh({ points: [null] }), TypeError],
    [() => fresh({ activePointId: "missing" }), RangeError], [() => fresh({ loop: "true" }), TypeError], [() => fresh({ preset: "unknown" }), RangeError],
    [() => computePreviewRange({ atMs: -1, beforeMs: 1, afterMs: 1, durationMs: 10 }), RangeError], [() => computePreviewRange({ atMs: 5, beforeMs: 0, afterMs: 1, durationMs: 10 }), RangeError],
    [() => computePreviewRange({ atMs: 5, beforeMs: 1, afterMs: 1, durationMs: 0 }), RangeError], [() => computePreviewRange({ atMs: 5, beforeMs: 1, afterMs: 1 }), TypeError],
  ];
  for (const [fn, Err] of bad) assert.throws(fn, Err);
});
test("원본 불변성: 모든 연산이 새 동결 상태를 반환한다", () => {
  const s = fresh();
  const snapshot = structuredClone(s);
  nextPoint(s); previousPoint(s); selectPoint(s, "p2"); applyLengthPreset(s, "long");
  setPreviewLength(s, { beforeMs: 10, afterMs: 20 }); setLoop(s, false);
  applyRecipe(s, { version: RECIPE_VERSION, steps: [{ type: "next" }] });
  assert.deepEqual(s, snapshot);
  assert.ok(Object.isFrozen(nextPoint(s)));
});
test("직렬화 왕복과 손상된 상태 거부", () => {
  let s = setLoop(applyLengthPreset(nextPoint(fresh()), "short"), false);
  const json = serializePreviewState(s);
  const restored = parsePreviewState(json);
  assert.deepEqual(restored, s);
  assert.equal(serializePreviewState(restored), json);
  assert.ok(Object.isFrozen(restored) && Object.isFrozen(restored.points) && Object.isFrozen(restored.range));
  const valid = JSON.parse(json);
  const cases = [
    { ...valid, version: 99 }, { ...valid, clipId: " " }, { ...valid, durationMs: -5 },
    { ...valid, points: [] }, { ...valid, points: [{ pointId: "x", atMs: 99999 }] },
    { ...valid, points: [{ pointId: "x", atMs: 1 }, { pointId: "x", atMs: 2 }] },
    { ...valid, activePointId: "ghost" }, { ...valid, beforeMs: 0 }, { ...valid, beforeMs: "1000" },
    { ...valid, loop: "no" }, { ...valid, points: [{ pointId: "", atMs: 1 }] },
  ];
  for (const x of cases) assert.throws(() => parsePreviewState(JSON.stringify(x)));
  assert.deepEqual(parsePreviewState(JSON.stringify({ ...valid, range: { startMs: 0, endMs: 1 } })).range, s.range);
  assert.throws(() => parsePreviewState("{bad"), SyntaxError);
  assert.throws(() => parsePreviewState(123), TypeError);
  assert.throws(() => parsePreviewState("null"), TypeError);
});
test("레시피로 같은 연산을 지시한다", () => {
  const recipe = {
    version: RECIPE_VERSION,
    steps: [
      { type: "next" }, { type: "preset", preset: "short" },
      { type: "length", beforeMs: 300, afterMs: 600 }, { type: "loop", enabled: false },
      { type: "prev" }, { type: "select", pointId: "p3" },
    ],
  };
  let direct = setPreviewLength(applyLengthPreset(nextPoint(fresh()), "short"), { beforeMs: 300, afterMs: 600 });
  direct = selectPoint(previousPoint(setLoop(direct, false)), "p3");
  assert.deepEqual(applyRecipe(fresh(), recipe), direct);
  assert.deepEqual(applyRecipe(fresh(), JSON.stringify(recipe)), direct);
  assert.deepEqual(applyRecipe(fresh(), { version: RECIPE_VERSION, steps: [] }), fresh());
  assert.throws(() => applyRecipe(fresh(), { version: 2, steps: [] }), RangeError);
  assert.throws(() => applyRecipe(fresh(), { version: RECIPE_VERSION, steps: "x" }), TypeError);
  assert.throws(() => applyRecipe(fresh(), { version: RECIPE_VERSION, steps: [null] }), TypeError);
  assert.throws(() => applyRecipe(fresh(), { version: RECIPE_VERSION, steps: [{ type: "jump" }] }), RangeError);
  assert.throws(() => applyRecipe(fresh(), "{bad"), SyntaxError);
});
