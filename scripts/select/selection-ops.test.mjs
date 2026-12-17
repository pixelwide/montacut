import test from "node:test";
import assert from "node:assert/strict";
import { CODES } from "./codes.mjs";
import { clip, run } from "./helpers.mjs";

test("전체 선택은 모든 클립을 정규 타임라인 순서로 선택한다", () => {
  const clips = [
    clip("v1a", { track: "V1", start: 0 }),
    clip("v1b", { track: "V1", start: 4 }),
    clip("v2a", { track: "V2", start: 0 }),
  ];
  const result = run(clips, [{ type: "selectAll" }]);
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[0].selection, ["v1a", "v1b", "v2a"]);
  assert.equal(result.operations[0].anchor, null);
  assert.ok(result.operations[0].codes.includes(CODES.PASS_SELECT_ALL));
});

test("잠금 정책 block의 전체 선택은 잠긴 클립을 제외하고 경고한다", () => {
  const clips = [
    clip("c1", { start: 0 }),
    clip("c2", { start: 2, locked: true }),
    clip("c3", { start: 4 }),
  ];
  const result = run(clips, [{ type: "selectAll" }]);
  assert.equal(result.status, "warning");
  assert.deepEqual(result.operations[0].selection, ["c1", "c3"]);
  assert.ok(result.operations[0].codes.includes(CODES.WARN_LOCKED_EXCLUDED));
});

test("잠금 정책 warn의 전체 선택은 잠긴 클립을 포함하고 경고한다", () => {
  const clips = [
    clip("c1", { start: 0 }),
    clip("c2", { start: 2, locked: true }),
  ];
  const result = run(clips, [{ type: "selectAll" }], "warn");
  assert.equal(result.status, "warning");
  assert.deepEqual(result.operations[0].selection, ["c1", "c2"]);
  assert.ok(result.operations[0].codes.includes(CODES.WARN_LOCKED_INCLUDED));
});

test("전체 선택은 기존 앵커를 유지한다", () => {
  const result = run(
    [clip("c1"), clip("c2", { start: 2 })],
    [
      { type: "single", id: "c1" },
      { type: "selectAll" },
    ],
  );
  assert.equal(result.status, "pass");
  assert.equal(result.operations[1].anchor, "c1");
});

test("선택 해제는 선택 집합과 앵커를 모두 비운다", () => {
  const result = run(
    [clip("c1"), clip("c2", { start: 2 })],
    [
      { type: "single", id: "c1" },
      { type: "toggle", id: "c2" },
      { type: "clear" },
    ],
  );
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[2].selection, []);
  assert.equal(result.operations[2].anchor, null);
  assert.deepEqual(result.operations[2].removed, ["c1", "c2"]);
  assert.ok(result.operations[2].codes.includes(CODES.PASS_CLEAR));
});

test("이미 비어 있어도 선택 해제는 통과한다", () => {
  const result = run([clip("c1")], [{ type: "clear" }]);
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[0].selection, []);
  assert.equal(result.operations[0].anchor, null);
});

test("트랙 전체 선택은 해당 트랙만 선택하고 첫 선택 클립을 앵커로 둔다", () => {
  const clips = [
    clip("v1a", { track: "V1", start: 0 }),
    clip("v1b", { track: "V1", start: 4 }),
    clip("v2a", { track: "V2", start: 0 }),
    clip("v2b", { track: "V2", start: 3 }),
  ];
  const result = run(clips, [
    { type: "single", id: "v1a" },
    { type: "trackAll", track: "V2" },
  ]);
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[1].selection, ["v2a", "v2b"]);
  assert.equal(result.operations[1].anchor, "v2a");
  assert.ok(result.operations[1].codes.includes(CODES.PASS_TRACK_ALL));
});

test("존재하지 않는 트랙 전체 선택은 오류를 내고 상태를 유지한다", () => {
  const result = run(
    [clip("c1")],
    [
      { type: "single", id: "c1" },
      { type: "trackAll", track: "V9" },
    ],
  );
  assert.equal(result.status, "error");
  assert.ok(result.operations[1].codes.includes(CODES.ERR_UNKNOWN_TRACK));
  assert.deepEqual(result.operations[1].selection, ["c1"]);
  assert.equal(result.operations[1].anchor, "c1");
});

test("트랙 전체 선택에서 잠긴 클립은 block 정책으로 제외된다", () => {
  const clips = [
    clip("v1a", { track: "V1", start: 0 }),
    clip("v1b", { track: "V1", start: 2, locked: true }),
    clip("v1c", { track: "V1", start: 4 }),
  ];
  const result = run(clips, [{ type: "trackAll", track: "V1" }]);
  assert.equal(result.status, "warning");
  assert.deepEqual(result.operations[0].selection, ["v1a", "v1c"]);
  assert.equal(result.operations[0].anchor, "v1a");
  assert.ok(result.operations[0].codes.includes(CODES.WARN_LOCKED_EXCLUDED));
});

test("트랙 전체 선택에서 모든 클립이 잠겨 있으면 선택은 비고 앵커는 null이다", () => {
  const result = run([clip("c1", { locked: true })], [{ type: "trackAll", track: "V1" }]);
  assert.equal(result.status, "warning");
  assert.deepEqual(result.operations[0].selection, []);
  assert.equal(result.operations[0].anchor, null);
});

test("트랙 전체 선택에 track 값이 없으면 연산 형식 오류다", () => {
  const result = run([clip("c1")], [{ type: "trackAll" }]);
  assert.equal(result.status, "error");
  assert.equal(result.operations[0].codes[0], CODES.ERR_OP_FORMAT);
});

test("알 수 없는 연산 종류는 오류를 내고 상태를 유지한다", () => {
  const result = run(
    [clip("c1")],
    [
      { type: "single", id: "c1" },
      { type: "explode" },
    ],
  );
  assert.equal(result.status, "error");
  assert.ok(result.operations[1].codes.includes(CODES.ERR_UNKNOWN_OP));
  assert.deepEqual(result.operations[1].selection, ["c1"]);
  assert.equal(result.operations[1].anchor, "c1");
});

test("연산이 null이면 연산 형식 오류다", () => {
  const result = run([clip("c1")], [null]);
  assert.equal(result.status, "error");
  assert.equal(result.operations[0].codes[0], CODES.ERR_OP_FORMAT);
  assert.deepEqual(result.operations[0].selection, []);
});
