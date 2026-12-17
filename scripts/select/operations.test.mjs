import test from "node:test";
import assert from "node:assert/strict";
import { CODES } from "./codes.mjs";
import { clip, run } from "./helpers.mjs";

test("단일 선택은 기존 선택을 교체하고 앵커를 이동한다", () => {
  const result = run(
    [clip("c1"), clip("c2", { start: 2 })],
    [
      { type: "single", id: "c1" },
      { type: "single", id: "c2" },
    ],
  );
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[0].selection, ["c1"]);
  assert.equal(result.operations[0].anchor, "c1");
  assert.deepEqual(result.operations[1].selection, ["c2"]);
  assert.equal(result.operations[1].anchor, "c2");
  assert.ok(result.operations[1].codes.includes(CODES.PASS_SINGLE));
});

test("단일 선택 대상이 없으면 오류를 내고 상태를 유지한다", () => {
  const result = run(
    [clip("c1")],
    [
      { type: "single", id: "c1" },
      { type: "single", id: "missing" },
    ],
  );
  assert.equal(result.status, "error");
  assert.equal(result.operations[1].status, "error");
  assert.ok(result.operations[1].codes.includes(CODES.ERR_UNKNOWN_CLIP));
  assert.deepEqual(result.operations[1].selection, ["c1"]);
  assert.equal(result.operations[1].anchor, "c1");
});

test("단일 선택 id가 없으면 연산 형식 오류다", () => {
  const result = run([clip("c1")], [{ type: "single" }]);
  assert.equal(result.status, "error");
  assert.equal(result.operations[0].codes[0], CODES.ERR_OP_FORMAT);
});

test("잠금 정책 block에서 잠긴 클립 단일 선택은 차단 경고한다", () => {
  const result = run([clip("c1", { locked: true })], [{ type: "single", id: "c1" }]);
  assert.equal(result.status, "warning");
  assert.deepEqual(result.operations[0].selection, []);
  assert.equal(result.operations[0].anchor, "c1");
  assert.ok(result.operations[0].codes.includes(CODES.WARN_LOCKED_EXCLUDED));
  assert.deepEqual(result.operations[0].lockedExcluded, ["c1"]);
});

test("잠금 정책 include에서 잠긴 클립 단일 선택은 경고 없이 통과한다", () => {
  const result = run(
    [clip("c1", { locked: true })],
    [{ type: "single", id: "c1" }],
    "include",
  );
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[0].selection, ["c1"]);
  assert.ok(result.operations[0].codes.includes(CODES.PASS_SINGLE));
});

test("잠금 정책 warn에서 잠긴 클립 단일 선택은 포함 경고를 낸다", () => {
  const result = run(
    [clip("c1", { locked: true })],
    [{ type: "single", id: "c1" }],
    "warn",
  );
  assert.equal(result.status, "warning");
  assert.deepEqual(result.operations[0].selection, ["c1"]);
  assert.ok(result.operations[0].codes.includes(CODES.WARN_LOCKED_INCLUDED));
});

test("토글 선택은 선택 추가 후 앵커를 대상으로 이동한다", () => {
  const result = run(
    [clip("c1"), clip("c2", { start: 2 })],
    [
      { type: "single", id: "c1" },
      { type: "toggle", id: "c2" },
    ],
  );
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[1].selection, ["c1", "c2"]);
  assert.equal(result.operations[1].anchor, "c2");
  assert.ok(result.operations[1].codes.includes(CODES.PASS_TOGGLE_ADD));
});

test("토글 선택은 이미 선택된 클립을 제거하고 앵커를 이동한다", () => {
  const result = run(
    [clip("c1"), clip("c2", { start: 2 })],
    [
      { type: "single", id: "c1" },
      { type: "toggle", id: "c2" },
      { type: "toggle", id: "c1" },
    ],
  );
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[2].selection, ["c2"]);
  assert.equal(result.operations[2].anchor, "c1");
  assert.ok(result.operations[2].codes.includes(CODES.PASS_TOGGLE_REMOVE));
});

test("토글 대상이 없으면 오류를 내고 상태를 유지한다", () => {
  const result = run(
    [clip("c1")],
    [
      { type: "single", id: "c1" },
      { type: "toggle", id: "missing" },
    ],
  );
  assert.equal(result.status, "error");
  assert.ok(result.operations[1].codes.includes(CODES.ERR_UNKNOWN_CLIP));
  assert.deepEqual(result.operations[1].selection, ["c1"]);
  assert.equal(result.operations[1].anchor, "c1");
});

test("잠금 정책 block에서 잠긴 클립 토글 추가는 차단 경고한다", () => {
  const result = run([clip("c1", { locked: true })], [{ type: "toggle", id: "c1" }]);
  assert.equal(result.status, "warning");
  assert.deepEqual(result.operations[0].selection, []);
  assert.equal(result.operations[0].anchor, "c1");
  assert.ok(result.operations[0].codes.includes(CODES.WARN_LOCKED_EXCLUDED));
});

test("잠금 정책 warn에서 잠긴 클립 토글 추가는 포함 경고를 낸다", () => {
  const result = run(
    [clip("c1", { locked: true })],
    [{ type: "toggle", id: "c1" }],
    "warn",
  );
  assert.equal(result.status, "warning");
  assert.deepEqual(result.operations[0].selection, ["c1"]);
  assert.ok(result.operations[0].codes.includes(CODES.WARN_LOCKED_INCLUDED));
});

test("토글 id가 없으면 연산 형식 오류다", () => {
  const result = run([clip("c1")], [{ type: "toggle" }]);
  assert.equal(result.status, "error");
  assert.equal(result.operations[0].codes[0], CODES.ERR_OP_FORMAT);
});
