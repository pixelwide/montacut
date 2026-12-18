import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../src/modules/monta-sound-align-overlap-track-ui-prep.mjs";

const clip = (clipId, start, duration, extra = {}) => ({ clipId, trackId: "v1", start, duration, ...extra });
const byId = (s) => Object.fromEntries(s.placements.map((p) => [p.clipId, p]));
const throwsCode = (fn, code) => assert.throws(fn, (e) => e instanceof code);

test("구간 겹침 판정: 반개구간, 맞닿음 비겹침, 잘못된 입력", () => {
  assert.equal(M.rangesOverlap(0, 100, 50, 100), true);
  assert.equal(M.rangesOverlap(0, 100, 100, 50), false);
  assert.equal(M.rangesOverlap(0, 100, 101, 10), false);
  assert.equal(M.rangesOverlap(50, 10, 0, 100), true);
  throwsCode(() => M.rangesOverlap(0, 0, 0, 10), RangeError);
  throwsCode(() => M.rangesOverlap(0, -1, 0, 10), RangeError);
  throwsCode(() => M.rangesOverlap(0, NaN, 0, 10), TypeError);
});

test("겹치는 클립을 최소 트랙 수로 그리디 배치", () => {
  const s = M.createOverlapLayout({
    tracks: ["v1"],
    clips: [clip("a", 0, 100), clip("b", 50, 100), clip("c", 75, 100), clip("d", 200, 50), clip("e", 150, 50)],
  });
  assert.deepEqual(s.tracks, ["v1", "new-track-1", "new-track-2"]);
  const p = byId(s);
  assert.deepEqual(
    ["a", "b", "c", "d", "e"].map((id) => p[id].trackId),
    ["v1", "new-track-1", "new-track-2", "v1", "v1"],
  );
  assert.equal(p.a.moved, false);
  assert.equal(p.b.moved, true);
  assert.deepEqual(s.changes.map((c) => c.clipId).sort(), ["b", "c"]);
  for (const t of s.tracks) {
    const ranges = s.placements.filter((x) => x.trackId === t).map((x) => [x.start, x.duration]);
    for (let i = 0; i < ranges.length; i++) for (let j = i + 1; j < ranges.length; j++) {
      assert.equal(M.rangesOverlap(ranges[i][0], ranges[i][1], ranges[j][0], ranges[j][1]), false);
    }
  }
});

test("기존 트랙 고정 클립 존중과 배치 변경 목록", () => {
  const s = M.createOverlapLayout({
    tracks: ["v1", "v2"],
    clips: [clip("lock", 0, 100, { fixed: true }), clip("x", 20, 100), clip("y", 30, 100, { trackId: "v2" })],
  });
  const p = byId(s);
  assert.equal(p.lock.trackId, "v1");
  assert.equal(p.lock.moved, false);
  assert.equal(p.x.trackId, "v2");
  assert.equal(p.y.trackId, "new-track-1");
  assert.equal(p.y.moved, true);
  assert.deepEqual(s.changes, [
    { clipId: "x", from: { trackId: "v1", start: 20, duration: 100 }, to: { trackId: "v2", start: 20, duration: 100 } },
    { clipId: "y", from: { trackId: "v2", start: 30, duration: 100 }, to: { trackId: "new-track-1", start: 30, duration: 100 } },
  ]);
  assert.deepEqual(M.getOverlapSummary(s), {
    clipCount: 3, fixedCount: 1, movedCount: 2, newTrackCount: 1, newTrackIds: ["new-track-1"],
  });
});

test("새 트랙 ID는 기존 트랙과 충돌하지 않음", () => {
  const s = M.createOverlapLayout({
    tracks: ["new-track-1"],
    clips: [clip("a", 0, 10, { trackId: "new-track-1" }), clip("b", 5, 10, { trackId: "new-track-1" })],
  });
  assert.deepEqual(s.tracks, ["new-track-1", "new-track-2"]);
  assert.deepEqual(s.newTrackIds, ["new-track-2"]);
});

test("설정 직렬화 왕복과 잘못된 설정 거부", () => {
  const s = M.createOverlapLayout({
    tracks: ["v1"],
    clips: [clip("a", 0, 100), clip("b", 10, 50, { fixed: true }), clip("c", 20, 30)],
  });
  const json = M.serializeLayout(s);
  const back = M.deserializeLayout(json);
  assert.equal(M.serializeLayout(back), json);
  assert.deepEqual(back.placements, s.placements);
  assert.deepEqual(back.changes, s.changes);
  assert.deepEqual(back.tracks, s.tracks);
  assert.deepEqual(back.newTrackIds, s.newTrackIds);
  throwsCode(() => M.deserializeLayout("{bad"), RangeError);
  throwsCode(() => M.deserializeLayout('{"version":2}'), RangeError);
  throwsCode(() => M.deserializeLayout('{"version":1,"clips":[{"clipId":"a"}]}'), TypeError);
});

test("잘못된 입력 거부", () => {
  const ok = clip("a", 0, 10);
  const bad = (input, code) => throwsCode(() => M.createOverlapLayout(input), code);
  bad(null, TypeError);
  bad({ clips: "x" }, TypeError);
  bad({ clips: [null] }, TypeError);
  bad({ clips: [{ ...ok, clipId: "" }] }, TypeError);
  bad({ clips: [ok, { ...ok }] }, RangeError);
  bad({ clips: [{ ...ok, trackId: "" }] }, TypeError);
  bad({ clips: [{ ...ok, start: -1 }] }, RangeError);
  bad({ clips: [{ ...ok, start: Infinity }] }, RangeError);
  bad({ clips: [{ ...ok, duration: 0 }] }, RangeError);
  bad({ clips: [{ ...ok, fixed: "yes" }] }, TypeError);
  bad({ clips: [ok], tracks: ["v1", "v1"] }, RangeError);
  bad({ clips: [ok], tracks: [1] }, TypeError);
  throwsCode(() => M.getOverlapSummary(null), TypeError);
});

test("AI/API 레시피로 같은 배치 지시", () => {
  const clips = [clip("a", 0, 100), clip("b", 40, 100)];
  const direct = M.applyRecipe(null, { version: 1, clips, tracks: ["v1"] });
  const expected = M.createOverlapLayout({ clips, tracks: ["v1"] });
  assert.deepEqual(direct.placements, expected.placements);
  const jsonOut = M.applyRecipe(null, JSON.stringify({ version: 1, clips, tracks: ["v1"] }));
  assert.deepEqual(jsonOut.changes, expected.changes);
  const withSteps = M.applyRecipe(null, {
    version: 1,
    steps: [
      { type: "layout", clips, tracks: ["v1"] },
      { type: "setFixed", clipId: "a", fixed: true },
      { type: "setFixed", clipId: "b", fixed: true },
    ],
  });
  const p = byId(withSteps);
  assert.equal(p.a.fixed, true);
  assert.equal(p.b.fixed, true);
  assert.equal(p.b.trackId, "v1");
  assert.equal(p.b.moved, false);
  assert.equal(withSteps.changes.length, 0);
  throwsCode(() => M.applyRecipe(null, "{bad"), RangeError);
  throwsCode(() => M.applyRecipe(null, { version: 9, clips }), RangeError);
  throwsCode(() => M.applyRecipe(null, { steps: "x" }), TypeError);
  throwsCode(() => M.applyRecipe(null, { steps: [{ type: "bogus" }] }), RangeError);
  throwsCode(() => M.applyRecipe(null, { steps: [{ type: "setFixed", clipId: "a", fixed: true }] }), RangeError);
  throwsCode(() => M.applyRecipe(direct, { steps: [{ type: "setFixed", clipId: "zz", fixed: true }] }), RangeError);
  throwsCode(() => M.applyRecipe(direct, { steps: [{ type: "setFixed", clipId: "a", fixed: 1 }] }), TypeError);
});
