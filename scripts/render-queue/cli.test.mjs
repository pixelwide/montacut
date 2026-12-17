import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = dirname(fileURLToPath(import.meta.url));
const CLI = join(ROOT, "cli.mjs");
const SAMPLE = join(ROOT, "samples", "01-normal-chain.json");
const NOW = "2026-01-01T00:00:00Z";

test("cli: --format json 은 실행 계획 JSON을 출력", () => {
  const out = execFileSync(
    process.execPath,
    [CLI, SAMPLE, "--now", NOW, "--slots", "2", "--format", "json"],
    { encoding: "utf8" },
  );
  const plan = JSON.parse(out);
  assert.equal(plan.verdict, "pass");
  assert.equal(plan.makespanSeconds, 75);
  assert.equal(plan.summary.slots, 2);
});

test("cli: 기본 형식은 마크다운 요약", () => {
  const out = execFileSync(process.execPath, [CLI, SAMPLE, "--now", NOW], {
    encoding: "utf8",
  });
  assert.ok(out.includes("# 몬타컷 렌더 큐 실행 계획"));
  assert.ok(out.includes("통과 (pass)"));
});

test("cli: 파일이 없으면 0이 아닌 종료 코드", () => {
  const res = spawnSync(process.execPath, [CLI, join(ROOT, "samples", "nope.json")], {
    encoding: "utf8",
  });
  assert.notEqual(res.status, 0);
  assert.ok(res.stderr.includes("입력 파일을 읽지 못했습니다"));
});

test("cli: --help 는 사용법 출력 후 정상 종료", () => {
  const out = execFileSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
  assert.ok(out.includes("사용법:"));
  assert.ok(out.includes("--slots"));
});
