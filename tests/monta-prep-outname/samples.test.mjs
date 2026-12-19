import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

import {
  analyze,
  codePointLength,
  formatMarkdown,
  isReservedName,
  joinPath,
  normalizeKey,
  resolvePolicy,
} from "../../src/modules/monta-prep-outname/scripts/export/index.mjs";

const execFileAsync = promisify(execFile);
const root = new URL("../../src/modules/monta-prep-outname/", import.meta.url);
const sampleInputUrl = new URL("samples/sample-input.json", root);
const sampleOutputUrl = new URL("samples/sample-output.json", root);
const sampleSummaryUrl = new URL("samples/sample-summary.md", root);
const cliUrl = new URL("scripts/export/cli.mjs", root);

async function loadSample() {
  const raw = await readFile(sampleInputUrl, "utf8");
  const parsed = JSON.parse(raw);
  const result = analyze(parsed.jobs, parsed.existingFiles, parsed.policy);
  return { parsed, result };
}

test("합성 샘플은 최소 8건 이상이며 필수 시나리오를 모두 포함한다", async () => {
  const { parsed, result } = await loadSample();
  assert.ok(parsed.jobs.length >= 8);
  assert.equal(result.summary.total, parsed.jobs.length);

  const allCodes = new Set(
    result.jobs.flatMap((job) => job.issues.map((issue) => issue.code)),
  );
  for (const required of [
    "DUPLICATE_OUTPUT_PATH",
    "EXISTING_FILE_OVERWRITE",
    "CASE_INSENSITIVE_COLLISION",
    "UNICODE_NORMALIZATION_COLLISION",
    "FORBIDDEN_CHARACTER",
    "FILENAME_TOO_LONG",
    "PATH_TOO_LONG",
    "EXTENSION_PRESET_MISMATCH",
    "RESERVED_NAME",
  ]) {
    assert.ok(allCodes.has(required), `필수 사유 코드 누락: ${required}`);
  }
  assert.ok(result.jobs.some((job) => job.status === "pass"));
  assert.ok(result.jobs.some((job) => job.status === "warning"));
  assert.ok(result.jobs.some((job) => job.status === "error"));
});

test("샘플의 모든 제안 경로는 대소문자·정규화 기준으로 서로 겹치지 않는다", async () => {
  const { parsed, result } = await loadSample();
  const policy = resolvePolicy(parsed.policy);
  const keys = result.jobs.map((job) => normalizeKey(job.proposedPath, policy));
  assert.equal(new Set(keys).size, keys.length);
});

test("샘플의 제안 경로는 기존 파일을 덮어쓰지 않는다", async () => {
  const { parsed, result } = await loadSample();
  const policy = resolvePolicy(parsed.policy);
  const existingKeys = new Set(
    parsed.existingFiles.map((file) => normalizeKey(file.path, policy)),
  );
  for (const job of result.jobs) {
    assert.equal(
      existingKeys.has(normalizeKey(job.proposedPath, policy)),
      false,
      `${job.jobId} 제안 경로가 기존 파일과 충돌`,
    );
  }
});

test("샘플의 제안 파일명은 금지 문자·예약어·길이 제한을 지킨다", async () => {
  const { parsed, result } = await loadSample();
  const policy = resolvePolicy(parsed.policy);
  const forbidden = new RegExp(
    `[${policy.forbiddenChars.map((c) => `\\${c}`).join("")}]`,
  );
  for (const job of result.jobs) {
    assert.equal(forbidden.test(job.proposedFilename), false, job.proposedFilename);
    assert.equal(isReservedName(job.proposedFilename), false, job.proposedFilename);
    assert.ok(codePointLength(job.proposedFilename) <= policy.maxFilenameLength);
    assert.ok(codePointLength(job.proposedPath) <= policy.maxPathLength);
  }
});

test("저장된 샘플 JSON·마크다운 출력이 현재 코드 결과와 일치한다", async () => {
  const { result } = await loadSample();
  const storedJson = JSON.parse(await readFile(sampleOutputUrl, "utf8"));
  const storedMarkdown = await readFile(sampleSummaryUrl, "utf8");
  assert.deepEqual(storedJson, result);
  assert.equal(storedMarkdown, formatMarkdown(result));
});

test("CLI는 샘플 입력으로 JSON을 출력하고 종료 코드 0으로 끝난다", async () => {
  const { stdout } = await execFileAsync(process.execPath, [
    cliUrl.pathname,
    "--input",
    sampleInputUrl.pathname,
    "--format",
    "json",
  ]);
  const parsed = JSON.parse(stdout);
  const { result } = await loadSample();
  assert.deepEqual(parsed, result);
});

test("CLI --fail-on-error는 오류 작업이 있으면 종료 코드 1을 반환한다", async () => {
  await assert.rejects(
    execFileAsync(process.execPath, [
      cliUrl.pathname,
      "--input",
      sampleInputUrl.pathname,
      "--format",
      "json",
      "--fail-on-error",
    ]),
    (error) => error.code === 1,
  );
});

test("샘플의 제안 경로는 모두 출력 폴더 아래에 있다", async () => {
  const { parsed, result } = await loadSample();
  result.jobs.forEach((job, index) => {
    const dir = parsed.jobs[index].outputDir;
    assert.equal(job.proposedPath, joinPath(dir, job.proposedFilename));
  });
});
