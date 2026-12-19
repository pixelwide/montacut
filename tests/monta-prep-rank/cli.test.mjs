import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { rootDir } from "./helpers.mjs";

const cliPath = path.join(rootDir, "scripts", "rank", "cli.mjs");

function runCli(args) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: rootDir,
    encoding: "utf8",
  });
}

test("CLI는 단일 샘플을 JSON으로 출력한다", () => {
  const result = runCli(["samples/s01-normal-ranking.json", "--json"]);
  assert.equal(result.status, 0);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.scenarioId, "s01-normal-ranking");
  assert.equal(parsed.status, "pass");
});

test("CLI는 --all로 모든 샘플 요약을 출력한다", () => {
  const result = runCli(["--all"]);
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes("s01-normal-ranking: pass"));
  assert.ok(result.stdout.includes("s09-lock-violation: error"));
});

test("CLI는 --out 값이 없으면 종료 코드 2를 낸다", () => {
  const result = runCli(["samples/s01-normal-ranking.json", "--out"]);
  assert.equal(result.status, 2);
  assert.ok(result.stderr.includes("--out"));
});

test("CLI는 --out 다음에 옵션이 오면 값 누락으로 처리한다", () => {
  const result = runCli(["samples/s01-normal-ranking.json", "--out", "--json"]);
  assert.equal(result.status, 2);
  assert.ok(result.stderr.includes("--out"));
});

test("CLI는 없는 샘플 파일이면 종료 코드 2를 낸다", () => {
  const result = runCli(["samples/does-not-exist.json"]);
  assert.equal(result.status, 2);
  assert.ok(result.stderr.includes("읽을 수 없습니다"));
});
