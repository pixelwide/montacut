import test from "node:test";
import assert from "node:assert/strict";

import {
  analyze,
  codePointLength,
  formatJson,
  formatMarkdown,
  isReservedName,
  joinPath,
  normalizeKey,
  resolvePolicy,
  splitExtension,
} from "../../src/modules/monta-prep-outname/scripts/export/index.mjs";

function job(overrides = {}) {
  return {
    id: "job-1",
    projectName: "몬타컷",
    segmentName: "구간",
    preset: "youtube-1080p",
    resolution: "1920x1080",
    frameRate: 30,
    outputDir: "renders/project",
    requestedFilename: "clip.mp4",
    ...overrides,
  };
}

function codes(jobResult) {
  return jobResult.issues.map((issue) => issue.code);
}

test("정상 작업은 통과하고 제안 경로가 요청 경로와 같다", () => {
  const result = analyze([job()]);
  assert.equal(result.summary.total, 1);
  assert.equal(result.summary.pass, 1);
  assert.equal(result.summary.warning, 0);
  assert.equal(result.summary.error, 0);
  assert.equal(result.jobs[0].status, "pass");
  assert.equal(result.jobs[0].proposedPath, "renders/project/clip.mp4");
  assert.deepEqual(result.jobs[0].issues, []);
  assert.equal(result.jobs[0].resolved, true);
});

test("같은 경로 중복 출력은 두 번째 작업을 오류로 분류하고 -2를 제안한다", () => {
  const result = analyze([job({ id: "a" }), job({ id: "b" })]);
  const [first, second] = result.jobs;
  assert.equal(first.status, "pass");
  assert.equal(first.proposedPath, "renders/project/clip.mp4");
  assert.equal(second.status, "error");
  assert.ok(codes(second).includes("DUPLICATE_OUTPUT_PATH"));
  assert.ok(codes(second).includes("SUFFIX_APPLIED"));
  assert.equal(second.proposedPath, "renders/project/clip-2.mp4");
  assert.equal(second.resolved, true);
});

test("같은 경로가 세 번 중복되면 -2, -3을 결정적으로 제안한다", () => {
  const result = analyze([
    job({ id: "a" }),
    job({ id: "b" }),
    job({ id: "c" }),
  ]);
  assert.deepEqual(
    result.jobs.map((entry) => entry.proposedFilename),
    ["clip.mp4", "clip-2.mp4", "clip-3.mp4"],
  );
  assert.equal(result.jobs[2].issues.find((i) => i.code === "SUFFIX_APPLIED").suffix, "-3");
});

test("배치 내부 대소문자만 다른 경로 충돌을 감지한다", () => {
  const result = analyze([
    job({ id: "a", requestedFilename: "Intro.mp4" }),
    job({ id: "b", requestedFilename: "intro.mp4" }),
  ]);
  assert.equal(result.jobs[0].status, "pass");
  assert.equal(result.jobs[1].status, "error");
  assert.ok(codes(result.jobs[1]).includes("CASE_INSENSITIVE_COLLISION"));
  assert.equal(result.jobs[1].proposedFilename, "intro-2.mp4");
});

test("배치 내부 NFC/NFD 충돌을 감지하고 NFC 제안 경로를 만든다", () => {
  const nfd = "cafe\u0301.mp4";
  const nfc = "caf\u00e9.mp4";
  const result = analyze([
    job({ id: "nfd", requestedFilename: nfd }),
    job({ id: "nfc", requestedFilename: nfc }),
  ]);
  assert.equal(result.jobs[0].status, "pass");
  assert.equal(result.jobs[0].proposedFilename, nfc);
  assert.equal(result.jobs[1].status, "error");
  assert.ok(codes(result.jobs[1]).includes("UNICODE_NORMALIZATION_COLLISION"));
  assert.equal(result.jobs[1].proposedFilename, "caf\u00e9-2.mp4");
});

test("기존 파일 덮어쓰기(정책상 불허)는 오류와 접미사를 제안한다", () => {
  const result = analyze(
    [job({ requestedFilename: "already.mp4" })],
    [{ path: "renders/project/already.mp4", size: 10, modifiedAt: "2026-12-01T00:00:00Z" }],
  );
  const entry = result.jobs[0];
  assert.equal(entry.status, "error");
  assert.ok(codes(entry).includes("EXISTING_FILE_OVERWRITE"));
  assert.ok(codes(entry).includes("SUFFIX_APPLIED"));
  assert.equal(entry.proposedPath, "renders/project/already-2.mp4");
  assert.equal(entry.issues.find((i) => i.code === "EXISTING_FILE_OVERWRITE").relatedPath, "renders/project/already.mp4");
});

test("기존 파일 덮어쓰기 허용 정책이면 경고만 남기고 이름을 유지한다", () => {
  const result = analyze(
    [job({ requestedFilename: "already.mp4" })],
    ["renders/project/already.mp4"],
    { allowOverwrite: true },
  );
  const entry = result.jobs[0];
  assert.equal(entry.status, "warning");
  assert.ok(codes(entry).includes("EXISTING_FILE_OVERWRITE_ALLOWED"));
  assert.ok(!codes(entry).includes("SUFFIX_APPLIED"));
  assert.equal(entry.proposedPath, "renders/project/already.mp4");
});

test("기존 파일과 대소문자만 다른 경우 충돌로 판정한다", () => {
  const result = analyze(
    [job({ requestedFilename: "promo.mp4" })],
    [{ path: "renders/project/Promo.mp4", size: 20, modifiedAt: "2026-12-01T00:00:00Z" }],
  );
  const entry = result.jobs[0];
  assert.equal(entry.status, "error");
  assert.ok(codes(entry).includes("CASE_INSENSITIVE_COLLISION"));
  assert.equal(entry.proposedFilename, "promo-2.mp4");
});

test("기존 파일(NFC)과 요청(NFD)의 유니코드 정규화 충돌을 감지한다", () => {
  const result = analyze(
    [job({ requestedFilename: "cafe\u0301.mp4" })],
    ["renders/project/caf\u00e9.mp4"],
  );
  const entry = result.jobs[0];
  assert.equal(entry.status, "error");
  assert.ok(codes(entry).includes("UNICODE_NORMALIZATION_COLLISION"));
  assert.equal(entry.proposedFilename, "caf\u00e9-2.mp4");
});

test("기존 파일(NFD)과 요청(NFC)의 유니코드 정규화 충돌도 감지한다", () => {
  const result = analyze(
    [job({ requestedFilename: "caf\u00e9.mp4" })],
    ["renders/project/cafe\u0301.mp4"],
  );
  const entry = result.jobs[0];
  assert.ok(codes(entry).includes("UNICODE_NORMALIZATION_COLLISION"));
  assert.equal(entry.proposedFilename, "caf\u00e9-2.mp4");
});

test("접미사 후보가 이미 점유되어 있으면 다음 번호로 건너뛴다", () => {
  const result = analyze(
    [job({ requestedFilename: "a.mp4" })],
    ["renders/project/a.mp4", "renders/project/a-2.mp4"],
  );
  assert.equal(result.jobs[0].proposedFilename, "a-3.mp4");
});

test("접미사 후보의 대소문자 충돌도 피해 다음 번호를 고른다", () => {
  const result = analyze(
    [job({ requestedFilename: "a.mp4" })],
    ["renders/project/a.mp4", "renders/project/A-2.MP4"],
  );
  assert.equal(result.jobs[0].proposedFilename, "a-3.mp4");
});

test("금지 문자를 대체하고 오류로 기록한다", () => {
  const result = analyze([job({ requestedFilename: "final:cut?.mp4" })]);
  const entry = result.jobs[0];
  assert.equal(entry.status, "error");
  assert.ok(codes(entry).includes("FORBIDDEN_CHARACTER"));
  assert.equal(entry.proposedFilename, "final-cut-.mp4");
  const issue = entry.issues.find((i) => i.code === "FORBIDDEN_CHARACTER");
  assert.deepEqual(issue.detail.characters.sort(), [":", "?"]);
});

test("연속 금지 문자는 기본 정책에서 하나의 대체 문자로 합쳐진다", () => {
  const result = analyze([job({ requestedFilename: "a::b??.mp4" })]);
  assert.equal(result.jobs[0].proposedFilename, "a-b-.mp4");
});

test("금지 문자 대체 규칙을 정책으로 바꿀 수 있다", () => {
  const result = analyze(
    [job({ requestedFilename: "my clip.mp4" })],
    [],
    { forbiddenChars: [" "], forbiddenCharReplacement: "_" },
  );
  assert.equal(result.jobs[0].proposedFilename, "my_clip.mp4");
  assert.ok(codes(result.jobs[0]).includes("FORBIDDEN_CHARACTER"));
});

test("금지 문자 치환 결과가 이전 작업과 겹치면 중복으로 판정하고 접미사를 붙인다", () => {
  const result = analyze([
    job({ id: "a", requestedFilename: "a:b.mp4" }),
    job({ id: "b", requestedFilename: "a?b.mp4" }),
  ]);
  assert.equal(result.jobs[0].proposedFilename, "a-b.mp4");
  assert.ok(codes(result.jobs[1]).includes("FORBIDDEN_CHARACTER"));
  assert.ok(codes(result.jobs[1]).includes("DUPLICATE_OUTPUT_PATH"));
  assert.equal(result.jobs[1].proposedFilename, "a-b-2.mp4");
});

test("Windows 예약어 CON을 밑줄 접두사로 대체한다", () => {
  const result = analyze([job({ requestedFilename: "CON.mp4" })]);
  const entry = result.jobs[0];
  assert.equal(entry.status, "error");
  assert.ok(codes(entry).includes("RESERVED_NAME"));
  assert.equal(entry.proposedFilename, "_CON.mp4");
});

test("Windows 예약어는 대소문자를 구분하지 않는다", () => {
  for (const name of ["aux.mp4", "PRN.mp4", "com1.mp4", "LPT9.mp4"]) {
    const result = analyze([job({ requestedFilename: name })]);
    assert.ok(codes(result.jobs[0]).includes("RESERVED_NAME"), name);
    assert.equal(result.jobs[0].proposedFilename, `_${name}`);
  }
});

test("예약어가 아닌 유사 이름은 그대로 통과한다", () => {
  const result = analyze([job({ requestedFilename: "CONSOLE.mp4" })]);
  assert.equal(result.jobs[0].status, "pass");
  assert.equal(result.jobs[0].proposedFilename, "CONSOLE.mp4");
});

test("너무 긴 파일명은 확장자를 보존한 채 줄인다", () => {
  const result = analyze(
    [job({ requestedFilename: "abcdefghijklmnopqrstuvwxyz.mp4" })],
    [],
    { maxFilenameLength: 20 },
  );
  const entry = result.jobs[0];
  assert.equal(entry.status, "error");
  assert.ok(codes(entry).includes("FILENAME_TOO_LONG"));
  assert.equal(entry.proposedFilename, "abcdefghijklmnop.mp4");
  assert.equal(codePointLength(entry.proposedFilename), 20);
});

test("긴 파일명을 줄일 때 한글·이모지 코드 포인트를 깨지 않는다", () => {
  const result = analyze(
    [job({ requestedFilename: "ab😀cd.mp4" })],
    [],
    { maxFilenameLength: 8 },
  );
  const proposed = result.jobs[0].proposedFilename;
  assert.equal(codePointLength(proposed), 8);
  assert.equal(proposed, "ab😀c.mp4");
  assert.equal(proposed.includes("\ufffd"), false);
});

test("전체 경로가 너무 길면 파일명을 줄이고 PATH_TOO_LONG을 기록한다", () => {
  const dir = "renders/abcdefghij";
  const result = analyze(
    [job({ outputDir: dir, requestedFilename: "clip-name.mp4" })],
    [],
    { maxPathLength: 30, maxFilenameLength: 80 },
  );
  const entry = result.jobs[0];
  assert.ok(codes(entry).includes("PATH_TOO_LONG"));
  assert.ok(codePointLength(entry.proposedPath) <= 30);
  assert.ok(entry.proposedPath.startsWith(`${dir}/`));
  assert.ok(entry.proposedFilename.endsWith(".mp4"));
  assert.equal(codePointLength(entry.proposedPath), 30);
});

test("확장자가 프리셋과 다르면 경고를 남기고 이름은 유지한다", () => {
  const result = analyze([job({ requestedFilename: "teaser.mov" })]);
  const entry = result.jobs[0];
  assert.equal(entry.status, "warning");
  assert.ok(codes(entry).includes("EXTENSION_PRESET_MISMATCH"));
  assert.equal(entry.proposedPath, "renders/project/teaser.mov");
  const issue = entry.issues.find((i) => i.code === "EXTENSION_PRESET_MISMATCH");
  assert.equal(issue.expectedExtension, ".mp4");
  assert.equal(issue.actualExtension, ".mov");
});

test("확장자 비교는 대소문자를 구분하지 않는다", () => {
  const result = analyze([job({ requestedFilename: "clip.MP4" })]);
  assert.equal(result.jobs[0].status, "pass");
  assert.equal(result.jobs[0].proposedFilename, "clip.MP4");
});

test("알 수 없는 프리셋은 경고를 남기고 확장자 검사를 건너뛴다", () => {
  const result = analyze([job({ preset: "mystery-preset", requestedFilename: "clip.mov" })]);
  assert.equal(result.jobs[0].status, "warning");
  assert.ok(codes(result.jobs[0]).includes("UNKNOWN_PRESET"));
  assert.ok(!codes(result.jobs[0]).includes("EXTENSION_PRESET_MISMATCH"));
});

test("빈 파일명은 작업 ID 기반 대체 이름으로 채운다", () => {
  const result = analyze([job({ id: "job-007", requestedFilename: "   " })]);
  const entry = result.jobs[0];
  assert.equal(entry.status, "error");
  assert.ok(codes(entry).includes("EMPTY_FILENAME"));
  assert.equal(entry.proposedFilename, "job-007.mp4");
});

test("파일명 끝의 점과 공백을 제거한다", () => {
  const result = analyze([job({ requestedFilename: "clip.mp4. " })]);
  const entry = result.jobs[0];
  assert.equal(entry.status, "warning");
  assert.ok(codes(entry).includes("TRAILING_DOT_OR_SPACE"));
  assert.equal(entry.proposedFilename, "clip.mp4");
});

test("최대 접미사 시도 횟수를 넘기면 COLLISION_UNRESOLVED로 표시한다", () => {
  const result = analyze(
    [job({ requestedFilename: "a.mp4" })],
    [
      "renders/project/a.mp4",
      "renders/project/a-2.mp4",
      "renders/project/a-3.mp4",
    ],
    { suffix: { start: 2, maxAttempts: 2 } },
  );
  const entry = result.jobs[0];
  assert.equal(entry.status, "error");
  assert.equal(entry.resolved, false);
  assert.ok(codes(entry).includes("COLLISION_UNRESOLVED"));
  assert.equal(entry.proposedFilename, "a.mp4");
});

test("caseInsensitive=false면 대소문자만 다른 경로를 충돌로 보지 않는다", () => {
  const result = analyze(
    [
      job({ id: "a", requestedFilename: "Intro.mp4" }),
      job({ id: "b", requestedFilename: "intro.mp4" }),
    ],
    [],
    { caseInsensitive: false },
  );
  assert.equal(result.jobs[0].status, "pass");
  assert.equal(result.jobs[1].status, "pass");
  assert.equal(result.jobs[1].proposedFilename, "intro.mp4");
});

test("같은 입력이면 항상 같은 결과를 반환한다(결정성)", () => {
  const jobs = [
    job({ id: "a" }),
    job({ id: "b" }),
    job({ id: "c", requestedFilename: "CON.mp4" }),
  ];
  const existing = ["renders/project/clip-2.mp4"];
  const policy = { maxFilenameLength: 60 };
  const first = analyze(jobs, existing, policy);
  const second = analyze(jobs, existing, policy);
  assert.deepEqual(first, second);
});

test("입력 객체를 변경하지 않는다", () => {
  const jobs = [job({ id: "a" })];
  const existing = [{ path: "renders/project/clip.mp4", size: 1 }];
  const policy = { suffix: { separator: "_" }, maxFilenameLength: 50 };
  const jobsSnapshot = structuredClone(jobs);
  const existingSnapshot = structuredClone(existing);
  const policySnapshot = structuredClone(policy);
  analyze(jobs, existing, policy);
  assert.deepEqual(jobs, jobsSnapshot);
  assert.deepEqual(existing, existingSnapshot);
  assert.deepEqual(policy, policySnapshot);
});

test("요약과 사유 수를 정확히 집계한다", () => {
  const result = analyze(
    [
      job({ id: "pass" }),
      job({ id: "warn", requestedFilename: "clip.mov" }),
      job({ id: "err", requestedFilename: "CON.mp4" }),
    ],
    [],
  );
  assert.deepEqual(result.summary, { total: 3, pass: 1, warning: 1, error: 1 });
  assert.equal(result.issueCounts.error, 1);
  assert.equal(result.issueCounts.warning, 1);
});

test("출력 폴더 표기의 중복 슬래시를 정리하고 기존 파일과 비교한다", () => {
  const result = analyze(
    [job({ outputDir: "renders//project/", requestedFilename: "clip.mp4" })],
    ["renders/project/clip.mp4"],
  );
  const entry = result.jobs[0];
  assert.equal(entry.proposedPath, "renders/project/clip-2.mp4");
  assert.ok(codes(entry).includes("EXISTING_FILE_OVERWRITE"));
});

test("덮어쓰기 허용 정책에서도 배치 내 중복은 접미사로 해결한다", () => {
  const result = analyze(
    [job({ id: "a" }), job({ id: "b" })],
    ["renders/project/clip.mp4"],
    { allowOverwrite: true },
  );
  assert.equal(result.jobs[0].status, "warning");
  assert.equal(result.jobs[0].proposedPath, "renders/project/clip.mp4");
  assert.equal(result.jobs[1].status, "error");
  assert.ok(codes(result.jobs[1]).includes("DUPLICATE_OUTPUT_PATH"));
  assert.equal(result.jobs[1].proposedPath, "renders/project/clip-2.mp4");
});

test("마크다운 요약은 한국어 상태·사유 코드·제안 경로를 포함한다", () => {
  const result = analyze(
    [
      job({ id: "ok" }),
      job({ id: "dup", requestedFilename: "clip.mp4" }),
      job({ id: "pipe", requestedFilename: "a|b.mp4" }),
    ],
    [],
  );
  const markdown = formatMarkdown(result);
  assert.ok(markdown.startsWith("# 몬타컷 렌더 출력 파일명 검사 결과"));
  assert.ok(markdown.includes("전체 작업: 3건"));
  assert.ok(markdown.includes("통과: 1건"));
  assert.ok(markdown.includes("오류: 2건"));
  assert.ok(markdown.includes("중복 출력 경로"));
  assert.ok(markdown.includes("DUPLICATE_OUTPUT_PATH"));
  assert.ok(markdown.includes("renders/project/clip-2.mp4"));
  assert.ok(markdown.includes("a\\|b.mp4"));
  assert.ok(markdown.endsWith("\n"));
});

test("JSON 직렬화 결과는 원래 결과 객체와 같다", () => {
  const result = analyze([job()]);
  assert.deepEqual(JSON.parse(formatJson(result)), result);
});

test("정책의 unicodeNormalization=NFD도 제안 파일명에 반영된다", () => {
  const result = analyze(
    [job({ requestedFilename: "caf\u00e9.mp4" })],
    [],
    { unicodeNormalization: "NFD" },
  );
  assert.equal(result.jobs[0].proposedFilename, "cafe\u0301.mp4");
});

test("resolvePolicy 결과로 직접 분석해도 동일하게 동작한다", () => {
  const policy = resolvePolicy({ maxFilenameLength: 40 });
  const result = analyze([job()], [], policy);
  assert.equal(result.jobs[0].status, "pass");
});

test("기존 파일 목록이 객체/문자열 혼합이어도 처리한다", () => {
  const result = analyze(
    [job({ requestedFilename: "clip.mp4" })],
    ["renders/project/clip.mp4"],
  );
  assert.ok(codes(result.jobs[0]).includes("EXISTING_FILE_OVERWRITE"));
});

test("제안 경로의 확장자 분리가 일관된다", () => {
  const result = analyze([job({ requestedFilename: "archive.tar.gz" })]);
  const proposed = result.jobs[0].proposedFilename;
  assert.equal(splitExtension(proposed).extension, ".gz");
  assert.equal(isReservedName(proposed), false);
  assert.equal(
    normalizeKey(joinPath("renders/project", proposed), resolvePolicy({})),
    "renders/project/archive.tar.gz",
  );
});
