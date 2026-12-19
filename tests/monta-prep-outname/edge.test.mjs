import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import {
  analyze,
  buildForbiddenRegex,
  filenameLimitForDir,
  fitFilename,
  formatMarkdown,
  normalizeKey,
  resolvePolicy,
} from "../../src/modules/monta-prep-outname/scripts/export/index.mjs";

const execFileAsync = promisify(execFile);
const root = new URL("../../src/modules/monta-prep-outname/", import.meta.url);
const cliUrl = new URL("scripts/export/cli.mjs", root);
const sampleInputUrl = new URL("samples/sample-input.json", root);

function job(overrides = {}) {
  return {
    id: "job-1",
    preset: "youtube-1080p",
    outputDir: "renders/project",
    requestedFilename: "clip.mp4",
    ...overrides,
  };
}

function codes(jobResult) {
  return jobResult.issues.map((issue) => issue.code);
}

test("희소 jobs 배열의 빈 슬롯도 작업으로 분석한다", () => {
  const jobs = [job({ id: "a" }), , job({ id: "c", requestedFilename: "other.mp4" })];
  const result = analyze(jobs);
  assert.equal(result.summary.total, 3);
  assert.equal(result.jobs.length, 3);
  assert.equal(result.jobs[1].jobId, "job-2");
  assert.ok(codes(result.jobs[1]).includes("EMPTY_FILENAME"));
  assert.equal(result.jobs[2].proposedFilename, "other.mp4");
});

test("객체가 아닌 작업 항목과 빈 ID도 기본 ID로 안전하게 처리한다", () => {
  const result = analyze([null, "x", job({ id: "", requestedFilename: "ok.mp4" })]);
  assert.deepEqual(
    result.jobs.map((entry) => entry.jobId),
    ["job-1", "job-2", "job-3"],
  );
  assert.equal(result.jobs[2].proposedFilename, "ok.mp4");
});

test("경로가 비어 있거나 잘못된 기존 파일 항목은 건너뛴다", () => {
  const result = analyze(
    [job({ requestedFilename: "clip.mp4" })],
    [null, {}, { path: "" }, 123, "renders/project/clip.mp4"],
  );
  assert.ok(codes(result.jobs[0]).includes("EXISTING_FILE_OVERWRITE"));
  assert.equal(result.jobs[0].proposedFilename, "clip-2.mp4");
});

test("점만 있는 파일명은 작업 ID 기반 대체 이름으로 바꾼다", () => {
  const result = analyze([job({ id: "dots", requestedFilename: "." })]);
  const entry = result.jobs[0];
  assert.ok(codes(entry).includes("TRAILING_DOT_OR_SPACE"));
  assert.ok(codes(entry).includes("EMPTY_FILENAME"));
  assert.equal(entry.proposedFilename, "dots.mp4");
});

test("끝 점/공백 제거를 끄면 파일명 끝 점을 그대로 둔다", () => {
  const result = analyze(
    [job({ requestedFilename: "clip.mp4." })],
    [],
    { trimTrailingDotsAndSpaces: false },
  );
  const entry = result.jobs[0];
  assert.ok(!codes(entry).includes("TRAILING_DOT_OR_SPACE"));
  assert.equal(entry.proposedFilename, "clip.mp4.");
});

test("덮어쓰기 허용 정책에서도 기존 파일과 대소문자만 다르면 접미사를 붙인다", () => {
  const result = analyze(
    [job({ requestedFilename: "promo.mp4" })],
    ["renders/project/Promo.mp4"],
    { allowOverwrite: true },
  );
  const entry = result.jobs[0];
  assert.equal(entry.status, "error");
  assert.ok(codes(entry).includes("CASE_INSENSITIVE_COLLISION"));
  assert.ok(!codes(entry).includes("EXISTING_FILE_OVERWRITE_ALLOWED"));
  assert.equal(entry.proposedFilename, "promo-2.mp4");
});

test("caseInsensitive=false면 기존 파일과 대소문자만 다른 경로를 통과시킨다", () => {
  const result = analyze(
    [job({ requestedFilename: "promo.mp4" })],
    ["renders/project/Promo.mp4"],
    { caseInsensitive: false },
  );
  assert.equal(result.jobs[0].status, "pass");
  assert.equal(result.jobs[0].proposedFilename, "promo.mp4");
});

test("unicodeNormalization=NFD에서도 NFC/NFD 충돌을 감지하고 NFD로 제안한다", () => {
  const result = analyze(
    [job({ requestedFilename: "caf\u00e9.mp4" })],
    ["renders/project/cafe\u0301.mp4"],
    { unicodeNormalization: "NFD" },
  );
  const entry = result.jobs[0];
  assert.ok(codes(entry).includes("UNICODE_NORMALIZATION_COLLISION"));
  assert.equal(entry.proposedFilename, "cafe\u0301-2.mp4");
});

test("제어 문자도 금지 문자로 치환한다", () => {
  const result = analyze([job({ requestedFilename: "a\nb.mp4" })]);
  const entry = result.jobs[0];
  assert.ok(codes(entry).includes("FORBIDDEN_CHARACTER"));
  assert.equal(entry.proposedFilename, "a-b.mp4");
  const issue = entry.issues.find((i) => i.code === "FORBIDDEN_CHARACTER");
  assert.ok(issue.detail.characters.includes("\n"));
});

test("금지 문자 정규식은 문자 클래스 특수 문자를 이스케이프한다", () => {
  const regex = buildForbiddenRegex(["-", "]", "^", "["], false);
  assert.equal("a-b]c^d[e".replace(regex, () => "_"), "a_b_c_d_e");
});

test("알 수 없는 프리셋과 빈 파일명이 겹치면 확장자 없이 작업 ID로 대체한다", () => {
  const result = analyze([
    job({ id: "job-007", preset: "mystery-preset", requestedFilename: "" }),
  ]);
  const entry = result.jobs[0];
  assert.ok(codes(entry).includes("UNKNOWN_PRESET"));
  assert.ok(codes(entry).includes("EMPTY_FILENAME"));
  assert.equal(entry.proposedFilename, "job-007");
});

test("예약어 파일명은 끝 점 제거 뒤에도 예약어 검사를 받는다", () => {
  const result = analyze([job({ requestedFilename: "CON. " })]);
  const entry = result.jobs[0];
  assert.ok(codes(entry).includes("TRAILING_DOT_OR_SPACE"));
  assert.ok(codes(entry).includes("RESERVED_NAME"));
  assert.equal(entry.proposedFilename, "_CON");
});

test("resolvePolicy는 suffix.start가 양의 정수가 아니면 기본값 2로 대체한다", () => {
  assert.equal(resolvePolicy({ suffix: { start: 0 } }).suffix.start, 2);
  assert.equal(resolvePolicy({ suffix: { start: -3 } }).suffix.start, 2);
  assert.equal(resolvePolicy({ suffix: { start: "x" } }).suffix.start, 2);
  assert.equal(resolvePolicy({ suffix: { start: 1 } }).suffix.start, 1);
});

test("suffix.start=1이면 첫 접미사로 -1을 사용한다", () => {
  const result = analyze(
    [job({ id: "a" }), job({ id: "b" })],
    [],
    { suffix: { start: 1 } },
  );
  assert.equal(result.jobs[1].proposedFilename, "clip-1.mp4");
});

test("헬퍼는 policy가 null이어도 기본 정책으로 동작한다", () => {
  assert.equal(normalizeKey("out/Clip.MP4", null), "out/clip.mp4");
  assert.equal(filenameLimitForDir("out", null), 120);
  assert.equal(
    fitFilename({ stem: "clip", extension: ".mp4", outputDir: "out", policy: null })
      .filename,
    "clip.mp4",
  );
});

test("작업이 없어도 마크다운 요약을 생성한다", () => {
  const markdown = formatMarkdown(analyze([]));
  assert.ok(markdown.includes("전체 작업: 0건"));
  assert.ok(markdown.includes("| 작업 ID | 상태 | 요청 경로 | 제안 경로 | 사유 코드 |"));
});

test("CLI --help는 도움말을 출력하고 종료 코드 0으로 끝난다", async () => {
  const { stdout } = await execFileAsync(process.execPath, [cliUrl.pathname, "--help"]);
  assert.ok(stdout.includes("--input"));
  assert.ok(stdout.includes("--fail-on-error"));
});

test("CLI 옵션 값이 없으면 종료 코드 2와 한국어 오류를 반환한다", async () => {
  await assert.rejects(
    execFileAsync(process.execPath, [cliUrl.pathname, "--input"]),
    (error) =>
      error.code === 2 &&
      error.stderr.includes("옵션 --input에 값이 필요합니다."),
  );
});

test("CLI 알 수 없는 옵션·지원하지 않는 형식은 종료 코드 2를 반환한다", async () => {
  await assert.rejects(
    execFileAsync(process.execPath, [cliUrl.pathname, "--bogus"]),
    (error) => error.code === 2 && error.stderr.includes("알 수 없는 옵션"),
  );
  await assert.rejects(
    execFileAsync(process.execPath, [
      cliUrl.pathname,
      "--input",
      sampleInputUrl.pathname,
      "--format",
      "xml",
    ]),
    (error) => error.code === 2 && error.stderr.includes("지원하지 않는 형식"),
  );
});

test("CLI 입력 JSON 오류와 잘못된 구조는 종료 코드 2를 반환한다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "monta-prep-outname-"));
  const brokenPath = path.join(dir, "broken.json");
  const wrongShapePath = path.join(dir, "wrong-shape.json");
  await writeFile(brokenPath, "{ not json", "utf8");
  await writeFile(wrongShapePath, JSON.stringify({ jobs: "nope" }), "utf8");

  await assert.rejects(
    execFileAsync(process.execPath, [cliUrl.pathname, "--input", brokenPath]),
    (error) => error.code === 2 && error.stderr.includes("입력 JSON 파싱 실패"),
  );
  await assert.rejects(
    execFileAsync(process.execPath, [cliUrl.pathname, "--input", wrongShapePath]),
    (error) => error.code === 2 && error.stderr.includes("jobs는 배열이어야 합니다."),
  );
});

test("CLI --output은 결과를 파일에 쓰고 종료 코드 0으로 끝난다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "monta-prep-outname-"));
  const outPath = path.join(dir, "result.json");
  await execFileAsync(process.execPath, [
    cliUrl.pathname,
    "--input",
    sampleInputUrl.pathname,
    "--format",
    "json",
    "--output",
    outPath,
  ]);
  const written = JSON.parse(await readFile(outPath, "utf8"));
  assert.ok(written.summary.total >= 8);
  assert.ok(Array.isArray(written.jobs));
});
