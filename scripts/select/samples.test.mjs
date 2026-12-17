import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runSequence } from "./engine.mjs";
import { CODES } from "./codes.mjs";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const samplesDir = path.join(rootDir, "samples");

function loadSample(name) {
  return JSON.parse(fs.readFileSync(path.join(samplesDir, name), "utf8"));
}

test("합성 샘플은 최소 8건 존재한다", () => {
  const files = fs
    .readdirSync(samplesDir)
    .filter((name) => name.endsWith(".json"))
    .sort();
  assert.ok(files.length >= 8, `샘플 수가 부족합니다: ${files.length}`);
});

test("샘플 01 단일 선택", () => {
  const result = runSequence(loadSample("01-single.json"));
  assert.equal(result.status, "pass");
  assert.deepEqual(result.summary.finalSelection, ["c2"]);
  assert.equal(result.summary.finalAnchor, "c2");
});

test("샘플 02 토글 선택", () => {
  const result = runSequence(loadSample("02-toggle.json"));
  assert.equal(result.status, "pass");
  assert.deepEqual(result.summary.finalSelection, ["c2"]);
  assert.equal(result.summary.finalAnchor, "c1");
});

test("샘플 03 범위 선택과 트랙 경계", () => {
  const result = runSequence(loadSample("03-range.json"));
  assert.equal(result.status, "pass");
  assert.deepEqual(result.operations[1].selection, ["c2", "c3", "c4"]);
  assert.deepEqual(result.operations[2].selection, ["c2", "c3", "c4", "c5", "c6"]);
  assert.equal(result.summary.finalAnchor, "c2");
  assert.ok(result.operations[1].codes.includes(CODES.PASS_RANGE_CROSS_TRACK));
});

test("샘플 04 전체 선택", () => {
  const result = runSequence(loadSample("04-select-all.json"));
  assert.equal(result.status, "pass");
  assert.deepEqual(result.summary.finalSelection, ["c1", "c2", "c3", "c4"]);
});

test("샘플 05 선택 해제", () => {
  const result = runSequence(loadSample("05-clear.json"));
  assert.equal(result.status, "pass");
  assert.deepEqual(result.summary.finalSelection, []);
  assert.equal(result.summary.finalAnchor, null);
});

test("샘플 06 트랙 전체 선택", () => {
  const result = runSequence(loadSample("06-track-all.json"));
  assert.equal(result.status, "pass");
  assert.deepEqual(result.summary.finalSelection, ["c3", "c4"]);
  assert.equal(result.summary.finalAnchor, "c3");
});

test("샘플 07 그룹 확장과 부분 선택", () => {
  const result = runSequence(loadSample("07-group-expand.json"));
  assert.equal(result.status, "warning");
  assert.equal(result.operations[1].groupStates.g1.state, "일부");
  assert.equal(result.operations[2].groupStates.g2.state, "전부");
  assert.ok(result.operations[1].codes.includes(CODES.WARN_GROUP_PARTIAL));
  assert.deepEqual(result.summary.finalSelection, ["c3", "c4"]);
});

test("샘플 08 잠긴 클립 차단", () => {
  const result = runSequence(loadSample("08-locked-block.json"));
  assert.equal(result.status, "warning");
  assert.deepEqual(result.operations[0].selection, []);
  assert.deepEqual(result.operations[2].selection, ["c1"]);
  assert.equal(result.summary.finalAnchor, "c2");
  assert.ok(result.operations[0].codes.includes(CODES.WARN_LOCKED_EXCLUDED));
});

test("샘플 09 존재하지 않는 id 오류", () => {
  const result = runSequence(loadSample("09-unknown-id.json"));
  assert.equal(result.status, "error");
  assert.deepEqual(result.operations[1].selection, ["c1"]);
  assert.ok(result.operations[1].codes.includes(CODES.ERR_UNKNOWN_CLIP));
  assert.ok(result.operations[2].codes.includes(CODES.ERR_UNKNOWN_CLIP));
});

test("샘플 10 중복 id 입력 오류", () => {
  const result = runSequence(loadSample("10-duplicate-id.json"));
  assert.equal(result.status, "error");
  assert.equal(result.inputErrors[0].code, CODES.ERR_DUPLICATE_ID);
});
