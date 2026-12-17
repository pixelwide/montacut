import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("./", import.meta.url));
const cli = path.join(root, "cli.mjs");

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: "utf8",
    ...options
  });
}

test("CLI: --help는 사용법을 출력하고 종료 코드 0", () => {
  const r = runCli(["--help"]);
  assert.equal(r.status, 0);
  assert.ok(r.stdout.includes("사용법: node cli.mjs"));
  assert.ok(r.stdout.includes("--format markdown"));
});

test("CLI: 인자가 없으면 종료 코드 2", () => {
  const r = runCli([]);
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes("사용법"));
});

test("CLI: 알 수 없는 옵션은 종료 코드 2", () => {
  const r = runCli(["--unknown", "samples/01-normal-append.json"]);
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes("알 수 없는 옵션"));
});

test("CLI: 없는 파일은 종료 코드 2", () => {
  const r = runCli(["samples/does-not-exist.json"]);
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes("파일을 읽을 수 없습니다"));
});

test("CLI: 잘못된 JSON은 종료 코드 2", () => {
  const r = runCli(["-"], { input: "{ bad json" });
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes("JSON 파싱 오류"));
});

test("CLI: 잘못된 --format 값은 종료 코드 2", () => {
  const r = runCli(["--format", "xml", "samples/01-normal-append.json"]);
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes("지원하지 않는 형식"));
});

test("CLI: --format 값 누락은 종료 코드 2", () => {
  const r = runCli(["samples/01-normal-append.json", "--format"]);
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes("--format 값이 필요합니다"));
});

test("CLI: 정상 샘플은 JSON 출력과 종료 코드 0", () => {
  const r = runCli(["samples/01-normal-append.json"]);
  assert.equal(r.status, 0);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.verdict, "pass");
});

test("CLI: 경고 샘플은 종료 코드 0과 마크다운 출력", () => {
  const r = runCli(["samples/04-version-rename-mapping.json", "--format", "markdown"]);
  assert.equal(r.status, 0);
  assert.ok(r.stdout.includes("# 이펙트 프리셋 정합 검사 결과"));
  assert.ok(r.stdout.includes("**경고** (`warning`)"));
});

test("CLI: --format=markdown 형식도 지원한다", () => {
  const r = runCli(["samples/10-auto-clamp-warning.json", "--format=markdown"]);
  assert.equal(r.status, 0);
  assert.ok(r.stdout.includes("`파라미터_클램프_적용`"));
});

test("CLI: 오류 샘플은 종료 코드 1", () => {
  const r = runCli(["samples/02-out-of-range-clamp-suggestion.json"]);
  assert.equal(r.status, 1);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.verdict, "error");
});

test("CLI: 표준 입력(-)으로도 검사할 수 있다", () => {
  const r = runCli(["-", "--format", "json"], {
    input: JSON.stringify({
      id: "stdin-case",
      preset: {
        id: "p",
        version: "1.0.0",
        effect: "blur",
        compatibleClips: ["video"],
        parameters: [{ name: "radius", type: "number", min: 0, max: 10, default: 5 }]
      },
      clip: { id: "c", kind: "video", durationMs: 1000, effects: [] },
      mode: "append",
      overrides: {}
    })
  });
  assert.equal(r.status, 0);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.id, "stdin-case");
  assert.equal(parsed.verdict, "pass");
});
