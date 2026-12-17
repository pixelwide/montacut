import test from "node:test";
import assert from "node:assert/strict";
import { CODES } from "./codes.mjs";
import { clip, run } from "./helpers.mjs";

const groupClips = [
  clip("c1", { start: 0, groupId: "g1" }),
  clip("c2", { start: 2, groupId: "g1" }),
  clip("c3", { start: 4, groupId: "g2" }),
];

test("그룹 확장 선택은 그룹 전체를 선택하고 전부 상태로 통과한다", () => {
  const result = run(groupClips, [{ type: "groupExpand", groupId: "g1" }]);
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[0].selection, ["c1", "c2"]);
  assert.equal(result.operations[0].anchor, "c1");
  assert.equal(result.operations[0].groupStates.g1.state, "전부");
  assert.ok(result.operations[0].codes.includes(CODES.PASS_GROUP_EXPAND));
  assert.ok(result.operations[0].codes.includes(CODES.PASS_GROUP_ALL));
});

test("그룹 내 일부가 잠겨 block 정책이면 일부 상태와 경고를 낸다", () => {
  const clips = [
    clip("c1", { start: 0, groupId: "g1" }),
    clip("c2", { start: 2, locked: true, groupId: "g1" }),
  ];
  const result = run(clips, [{ type: "groupExpand", groupId: "g1" }]);
  assert.equal(result.status, "warning");
  assert.deepEqual(result.operations[0].selection, ["c1"]);
  assert.equal(result.operations[0].anchor, "c1");
  assert.deepEqual(result.operations[0].groupStates.g1, {
    state: "일부",
    selected: 1,
    total: 2,
  });
  assert.ok(result.operations[0].codes.includes(CODES.WARN_LOCKED_EXCLUDED));
  assert.ok(result.operations[0].codes.includes(CODES.WARN_GROUP_PARTIAL));
});

test("그룹 전체가 잠겨 block 정책이면 없음 상태와 경고를 낸다", () => {
  const clips = [
    clip("c1", { start: 0, locked: true, groupId: "g1" }),
    clip("c2", { start: 2, locked: true, groupId: "g1" }),
  ];
  const result = run(clips, [{ type: "groupExpand", groupId: "g1" }]);
  assert.equal(result.status, "warning");
  assert.deepEqual(result.operations[0].selection, []);
  assert.equal(result.operations[0].anchor, null);
  assert.equal(result.operations[0].groupStates.g1.state, "없음");
  assert.ok(result.operations[0].codes.includes(CODES.WARN_GROUP_NONE));
});

test("그룹 확장 선택은 기존 선택을 그룹 선택으로 교체한다", () => {
  const result = run(
    [...groupClips, clip("c4", { start: 6, groupId: null })],
    [
      { type: "single", id: "c4" },
      { type: "groupExpand", groupId: "g1" },
    ],
  );
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[1].selection, ["c1", "c2"]);
  assert.deepEqual(result.operations[1].removed, ["c4"]);
});

test("존재하지 않는 그룹 확장은 오류를 내고 상태를 유지한다", () => {
  const result = run(
    groupClips,
    [
      { type: "single", id: "c1" },
      { type: "groupExpand", groupId: "g9" },
    ],
  );
  assert.equal(result.status, "error");
  assert.ok(result.operations[1].codes.includes(CODES.ERR_UNKNOWN_GROUP));
  assert.deepEqual(result.operations[1].selection, ["c1"]);
  assert.equal(result.operations[1].anchor, "c1");
});

test("그룹 id가 없으면 연산 형식 오류다", () => {
  const result = run(groupClips, [{ type: "groupExpand" }]);
  assert.equal(result.status, "error");
  assert.equal(result.operations[0].codes[0], CODES.ERR_OP_FORMAT);
});

test("잠금 정책 include에서는 잠긴 클립이 있는 그룹도 전부 상태로 통과한다", () => {
  const clips = [
    clip("c1", { start: 0, groupId: "g1" }),
    clip("c2", { start: 2, locked: true, groupId: "g1" }),
  ];
  const result = run(clips, [{ type: "groupExpand", groupId: "g1" }], "include");
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[0].selection, ["c1", "c2"]);
  assert.equal(result.operations[0].groupStates.g1.state, "전부");
});

test("모든 연산 스냅샷은 관련 없는 그룹까지 전부/일부/없음 상태를 계산한다", () => {
  const clips = [
    clip("a1", { start: 0, groupId: "g1" }),
    clip("a2", { start: 2, groupId: "g1" }),
    clip("b1", { start: 4, groupId: "g2" }),
    clip("b2", { start: 6, groupId: "g2" }),
    clip("c1", { start: 8, groupId: "g3" }),
  ];
  const result = run(clips, [
    { type: "single", id: "a1" },
    { type: "groupExpand", groupId: "g2" },
  ]);
  assert.equal(result.status, "pass");
  assert.equal(result.operations[0].groupStates.g1.state, "일부");
  assert.equal(result.operations[0].groupStates.g2.state, "없음");
  assert.equal(result.operations[0].groupStates.g3.state, "없음");
  assert.equal(result.operations[1].groupStates.g1.state, "없음");
  assert.equal(result.operations[1].groupStates.g2.state, "전부");
  assert.equal(result.operations[1].groupStates.g3.state, "없음");
});

test("그룹 상태는 앵커 이동과 무관하게 선택 집합 기준으로만 계산된다", () => {
  const clips = [
    clip("c1", { start: 0, groupId: "g1" }),
    clip("c2", { start: 2, groupId: "g1" }),
  ];
  const result = run(clips, [
    { type: "single", id: "c1" },
    { type: "toggle", id: "c2" },
  ]);
  assert.equal(result.operations[1].anchor, "c2");
  assert.equal(result.operations[1].groupStates.g1.state, "전부");
});
