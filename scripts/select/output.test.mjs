import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { formatJson, formatMarkdown, runSequence } from "./engine.mjs";
import { CODES } from "./codes.mjs";
import { clip, run } from "./helpers.mjs";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

test("연산별 스냅샷은 인덱스·종류·상태·사유·선택·앵커·그룹을 포함한다", () => {
  const result = run(
    [clip("c1", { groupId: "g1" })],
    [{ type: "single", id: "c1" }],
  );
  assert.equal(result.snapshots.length, 1);
  const snap = result.snapshots[0];
  assert.equal(snap.index, 0);
  assert.equal(snap.type, "single");
  assert.equal(snap.status, "pass");
  assert.ok(snap.codes.includes(CODES.PASS_SINGLE));
  assert.deepEqual(snap.selection, ["c1"]);
  assert.equal(snap.anchor, "c1");
  assert.deepEqual(snap.groups.g1, { state: "전부", selected: 1, total: 1 });
});

test("formatJson 결과는 유효한 JSON이며 주요 필드를 보존한다", () => {
  const result = run([clip("c1")], [{ type: "single", id: "c1" }]);
  const text = formatJson(result);
  const parsed = JSON.parse(text);
  assert.equal(parsed.status, "pass");
  assert.equal(parsed.operations.length, 1);
  assert.deepEqual(parsed.snapshots[0].selection, ["c1"]);
  assert.deepEqual(parsed.summary.finalSelection, ["c1"]);
});

test("formatMarkdown은 요약 표와 사유 코드와 스냅샷 JSON을 출력한다", () => {
  const result = run(
    [clip("c1"), clip("c2", { start: 2, locked: true })],
    [
      { type: "single", id: "c1" },
      { type: "selectAll" },
    ],
  );
  const md = formatMarkdown(result);
  assert.match(md, /# 몬타컷 타임라인 선택 집합 정합 검사 결과/);
  assert.match(md, /전체 상태: \*\*경고\*\* \(`warning`\)/);
  assert.match(md, /연산별 요약/);
  assert.match(md, /경고_잠긴클립제외/);
  assert.match(md, /```json/);
  assert.match(md, /"selection": \[/);
});

test("전체 상태는 오류 > 경고 > 통과 우선순위로 집계된다", () => {
  const warningThenPass = run(
    [clip("c1"), clip("c2", { start: 2, locked: true })],
    [
      { type: "single", id: "c2" },
      { type: "single", id: "c1" },
    ],
  );
  assert.equal(warningThenPass.status, "warning");
  assert.equal(warningThenPass.summary.warning, 1);
  assert.equal(warningThenPass.summary.pass, 1);

  const errorThenWarning = run(
    [clip("c1"), clip("c2", { start: 2, locked: true })],
    [
      { type: "single", id: "missing" },
      { type: "single", id: "c2" },
    ],
  );
  assert.equal(errorThenWarning.status, "error");
  assert.equal(errorThenWarning.ok, false);
  assert.equal(errorThenWarning.summary.error, 1);
  assert.equal(errorThenWarning.summary.warning, 1);
});

test("added와 removed는 이전 선택과 다음 선택의 차이를 타임라인 순서로 담는다", () => {
  const result = run(
    [clip("c1", { start: 0 }), clip("c2", { start: 2 }), clip("c3", { start: 4 })],
    [
      { type: "single", id: "c1" },
      { type: "toggle", id: "c3" },
      { type: "single", id: "c2" },
    ],
  );
  assert.deepEqual(result.operations[1].added, ["c3"]);
  assert.deepEqual(result.operations[1].removed, []);
  assert.deepEqual(result.operations[2].added, ["c2"]);
  assert.deepEqual(result.operations[2].removed, ["c1", "c3"]);
});

test("입력 오류 결과의 마크다운은 입력 오류 목록을 출력한다", () => {
  const result = runSequence({
    clips: [clip("c1"), clip("c1", { start: 2 })],
    operations: [],
  });
  const md = formatMarkdown(result);
  assert.match(md, /## 입력 오류/);
  assert.match(md, /오류_중복클립ID/);
  assert.match(md, /최종 선택: \(없음\)/);
});

test("CLI는 샘플 파일을 JSON으로 출력하고 정상 종료한다", () => {
  const inputPath = path.join(rootDir, "samples", "01-single.json");
  const proc = spawnSync(
    process.execPath,
    [path.join(rootDir, "cli.mjs"), inputPath, "--format", "json"],
    { encoding: "utf8" },
  );
  assert.equal(proc.status, 0);
  const parsed = JSON.parse(proc.stdout);
  assert.equal(parsed.status, "pass");
  assert.deepEqual(parsed.summary.finalSelection, ["c2"]);
});

test("CLI는 전체 상태가 오류이면 종료 코드 2를 반환한다", () => {
  const inputPath = path.join(rootDir, "samples", "09-unknown-id.json");
  const proc = spawnSync(
    process.execPath,
    [path.join(rootDir, "cli.mjs"), inputPath, "--format", "json"],
    { encoding: "utf8" },
  );
  assert.equal(proc.status, 2);
  const parsed = JSON.parse(proc.stdout);
  assert.equal(parsed.status, "error");
});

test("CLI는 --out 파일에 결과를 쓰고 마크다운을 지원한다", () => {
  const inputPath = path.join(rootDir, "samples", "07-group-expand.json");
  const outPath = path.join(rootDir, ".tmp-cli-output.md");
  const proc = spawnSync(
    process.execPath,
    [
      path.join(rootDir, "cli.mjs"),
      inputPath,
      "--format",
      "markdown",
      "--out",
      outPath,
    ],
    { encoding: "utf8" },
  );
  assert.equal(proc.status, 0);
  assert.equal(proc.stdout, "");
  const written = fs.readFileSync(outPath, "utf8");
  assert.match(written, /경고_그룹일부선택/);
  fs.unlinkSync(outPath);
});
