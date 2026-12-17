import test from "node:test";
import assert from "node:assert/strict";
import { runSequence } from "./engine.mjs";
import { CODES } from "./codes.mjs";
import { clip, run } from "./helpers.mjs";

test("유효한 입력은 입력 오류 없이 통과한다", () => {
  const result = run([clip("c1")], [{ type: "single", id: "c1" }]);
  assert.equal(result.status, "pass");
  assert.equal(result.ok, true);
  assert.deepEqual(result.inputErrors, []);
});

test("중복 클립 id는 입력 오류로 처리한다", () => {
  const result = run(
    [clip("c1", { start: 0 }), clip("c1", { start: 2 })],
    [{ type: "selectAll" }],
  );
  assert.equal(result.ok, false);
  assert.equal(result.status, "error");
  assert.equal(result.inputErrors.length, 1);
  assert.equal(result.inputErrors[0].code, CODES.ERR_DUPLICATE_ID);
  assert.deepEqual(result.inputErrors[0].duplicateIds, ["c1"]);
  assert.deepEqual(result.operations, []);
});

test("입력이 객체가 아니면 입력 형식 오류를 낸다", () => {
  const result = runSequence(null);
  assert.equal(result.status, "error");
  assert.equal(result.inputErrors[0].code, CODES.ERR_INPUT_FORMAT);
});

test("clips가 배열이 아니면 입력 형식 오류를 낸다", () => {
  const result = runSequence({ clips: "nope", operations: [] });
  assert.equal(result.status, "error");
  assert.ok(result.inputErrors.some((e) => e.code === CODES.ERR_INPUT_FORMAT));
});

test("operations가 배열이 아니면 입력 형식 오류를 낸다", () => {
  const result = runSequence({ clips: [clip("c1")], operations: {} });
  assert.equal(result.status, "error");
  assert.ok(result.inputErrors.some((e) => e.code === CODES.ERR_INPUT_FORMAT));
});

test("잘못된 잠금 정책은 입력 오류다", () => {
  const result = runSequence({
    clips: [clip("c1")],
    operations: [],
    lockedPolicy: "block-all",
  });
  assert.equal(result.status, "error");
  assert.equal(result.inputErrors[0].code, CODES.ERR_LOCKED_POLICY);
});

test("잘못된 클립 필드는 필드 목록과 함께 오류를 낸다", () => {
  const result = runSequence({
    clips: [
      {
        id: "bad",
        track: "",
        start: -1,
        duration: 0,
        locked: "yes",
        groupId: "",
      },
    ],
    operations: [],
  });
  assert.equal(result.status, "error");
  const err = result.inputErrors.find((e) => e.code === CODES.ERR_CLIP_FIELD);
  assert.ok(err);
  assert.deepEqual(err.fields, ["track", "start", "duration", "locked", "groupId"]);
});

test("locked와 groupId 생략 시 기본값 false/null로 정규화된다", () => {
  const result = runSequence({
    clips: [{ id: "c1", track: "V1", start: 0, duration: 2 }],
    operations: [{ type: "single", id: "c1" }],
  });
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[0].selection, ["c1"]);
});

test("연산이 비어 있으면 통과와 빈 요약을 반환한다", () => {
  const result = run([clip("c1", { groupId: "g1" })], []);
  assert.equal(result.status, "pass");
  assert.equal(result.summary.operationCount, 0);
  assert.deepEqual(result.summary.finalSelection, []);
  assert.equal(result.summary.finalAnchor, null);
  assert.deepEqual(result.summary.finalGroups, {
    g1: { state: "없음", selected: 0, total: 1 },
  });
});

test("같은 시작 시각의 클립은 id 사전순으로 정렬된다", () => {
  const result = run(
    [clip("b", { start: 1 }), clip("a", { start: 1 }), clip("c", { start: 0 })],
    [{ type: "selectAll" }],
  );
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[0].selection, ["c", "a", "b"]);
});
