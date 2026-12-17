import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(ROOT, "cli.mjs");

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: "utf8",
  });
}

test("CLI는 정상 샘플을 JSON으로 출력하고 종료 코드 0을 반환한다", () => {
  const run = runCli([path.join("samples", "01-normal-fade.json")]);
  assert.equal(run.status, 0);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.status, "pass");
  assert.equal(parsed.ok, true);
});

test("CLI는 오류 샘플에서 종료 코드 1을 반환한다", () => {
  const run = runCli([path.join("samples", "04-fade-length-exceeds.json")]);
  assert.equal(run.status, 1);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.status, "error");
  assert.equal(parsed.ok, false);
});

test("CLI는 --format markdown으로 마크다운 요약을 출력한다", () => {
  const run = runCli([
    path.join("samples", "05-fade-sum-exceeds.json"),
    "--format",
    "markdown",
  ]);
  assert.equal(run.status, 1);
  assert.ok(run.stdout.includes("# 몬타컷 페이드·크로스페이드 정합 검사 요약"));
  assert.ok(run.stdout.includes("페이드_합_초과"));
});

test("CLI는 경고 샘플에서 종료 코드 0을 반환한다", () => {
  const run = runCli([path.join("samples", "10-warning-track-mismatch.json")]);
  assert.equal(run.status, 0);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.status, "warning");
  assert.equal(parsed.ok, true);
});

test("CLI는 파일이 없으면 종료 코드 2를 반환한다", () => {
  const run = runCli(["samples/does-not-exist.json"]);
  assert.equal(run.status, 2);
  assert.ok(run.stderr.includes("입력 파일"));
});

test("CLI는 잘못된 옵션이나 인자에 종료 코드 2를 반환한다", () => {
  const noFile = runCli([]);
  assert.equal(noFile.status, 2);
  const badFormat = runCli([
    path.join("samples", "01-normal-fade.json"),
    "--format",
    "xml",
  ]);
  assert.equal(badFormat.status, 2);
});

test("CLI는 --help를 출력하고 종료 코드 0을 반환한다", () => {
  const run = runCli(["--help"]);
  assert.equal(run.status, 0);
  assert.ok(run.stdout.includes("사용법"));
});
