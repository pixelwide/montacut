import test from "node:test";
import assert from "node:assert/strict";
import { CODES } from "./codes.mjs";
import { clip, run } from "./helpers.mjs";

const threeClips = [
  clip("c1", { start: 0 }),
  clip("c2", { start: 4 }),
  clip("c3", { start: 8 }),
];

test("같은 트랙 정방향 범위 선택은 양 끝을 포함한다", () => {
  const result = run(threeClips, [
    { type: "single", id: "c1" },
    { type: "range", targetId: "c3" },
  ]);
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[1].selection, ["c1", "c2", "c3"]);
  assert.equal(result.operations[1].anchor, "c1");
  assert.ok(result.operations[1].codes.includes(CODES.PASS_RANGE));
  assert.equal(result.operations[1].meta.range.crossTrack, false);
});

test("같은 트랙 역방향 범위 선택도 양 끝을 포함하고 앵커를 유지한다", () => {
  const result = run(threeClips, [
    { type: "single", id: "c3" },
    { type: "range", targetId: "c1" },
  ]);
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[1].selection, ["c1", "c2", "c3"]);
  assert.equal(result.operations[1].anchor, "c3");
});

test("트랙 경계를 넘는 범위 선택은 중간 트랙을 포함하고 바깥을 제외한다", () => {
  const clips = [
    clip("v1a", { track: "V1", start: 0 }),
    clip("v1b", { track: "V1", start: 4 }),
    clip("v1c", { track: "V1", start: 8 }),
    clip("v2a", { track: "V2", start: 0 }),
    clip("v2b", { track: "V2", start: 5 }),
    clip("v3a", { track: "V3", start: 0 }),
  ];
  const result = run(clips, [
    { type: "single", id: "v1b" },
    { type: "range", targetId: "v2a" },
  ]);
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[1].selection, ["v1b", "v1c", "v2a"]);
  assert.ok(result.operations[1].codes.includes(CODES.PASS_RANGE_CROSS_TRACK));
  assert.equal(result.operations[1].meta.range.crossTrack, true);
  assert.equal(result.operations[1].anchor, "v1b");
});

test("트랙 경계 범위는 대상 트랙의 경계 이후 클립을 포함하지 않는다", () => {
  const clips = [
    clip("v1a", { track: "V1", start: 0 }),
    clip("v2a", { track: "V2", start: 0 }),
    clip("v2b", { track: "V2", start: 5 }),
    clip("v3a", { track: "V3", start: 0 }),
    clip("v3b", { track: "V3", start: 6 }),
  ];
  const result = run(clips, [
    { type: "single", id: "v1a" },
    { type: "range", targetId: "v3a" },
  ]);
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[1].selection, ["v1a", "v2a", "v2b", "v3a"]);
  assert.ok(!result.operations[1].selection.includes("v3b"));
});

test("앵커와 대상이 같으면 해당 클립 하나만 범위 선택된다", () => {
  const result = run(threeClips, [
    { type: "single", id: "c2" },
    { type: "range", targetId: "c2" },
  ]);
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[1].selection, ["c2"]);
  assert.equal(result.operations[1].anchor, "c2");
});

test("앵커가 없으면 범위 선택은 앵커 없음 오류를 낸다", () => {
  const result = run(threeClips, [{ type: "range", targetId: "c2" }]);
  assert.equal(result.status, "error");
  assert.ok(result.operations[0].codes.includes(CODES.ERR_ANCHOR_MISSING));
  assert.deepEqual(result.operations[0].selection, []);
  assert.equal(result.operations[0].anchor, null);
});

test("존재하지 않는 범위 대상을 지정하면 오류를 내고 상태를 유지한다", () => {
  const result = run(threeClips, [
    { type: "single", id: "c1" },
    { type: "range", targetId: "missing" },
  ]);
  assert.equal(result.status, "error");
  assert.ok(result.operations[1].codes.includes(CODES.ERR_UNKNOWN_CLIP));
  assert.deepEqual(result.operations[1].selection, ["c1"]);
  assert.equal(result.operations[1].anchor, "c1");
});

test("잠금 정책 block에서 범위 선택은 잠긴 클립을 제외하고 경고한다", () => {
  const clips = [
    clip("c1", { start: 0 }),
    clip("c2", { start: 4, locked: true }),
    clip("c3", { start: 8 }),
  ];
  const result = run(clips, [
    { type: "single", id: "c1" },
    { type: "range", targetId: "c3" },
  ]);
  assert.equal(result.status, "warning");
  assert.deepEqual(result.operations[1].selection, ["c1", "c3"]);
  assert.equal(result.operations[1].anchor, "c1");
  assert.ok(result.operations[1].codes.includes(CODES.WARN_LOCKED_EXCLUDED));
  assert.deepEqual(result.operations[1].lockedExcluded, ["c2"]);
});

test("잠금 정책 include에서 범위 선택은 잠긴 클립을 포함해 통과한다", () => {
  const clips = [
    clip("c1", { start: 0 }),
    clip("c2", { start: 4, locked: true }),
    clip("c3", { start: 8 }),
  ];
  const result = run(
    clips,
    [
      { type: "single", id: "c1" },
      { type: "range", targetId: "c3" },
    ],
    "include",
  );
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[1].selection, ["c1", "c2", "c3"]);
});

test("선택 해제 후 범위 선택은 앵커 없음 오류를 낸다", () => {
  const result = run(threeClips, [
    { type: "single", id: "c1" },
    { type: "clear" },
    { type: "range", targetId: "c2" },
  ]);
  assert.equal(result.status, "error");
  assert.ok(result.operations[2].codes.includes(CODES.ERR_ANCHOR_MISSING));
});

test("범위 대상 id가 없으면 연산 형식 오류다", () => {
  const result = run(threeClips, [
    { type: "single", id: "c1" },
    { type: "range" },
  ]);
  assert.equal(result.status, "error");
  assert.equal(result.operations[1].codes[0], CODES.ERR_OP_FORMAT);
});
