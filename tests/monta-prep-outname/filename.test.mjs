import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_POLICY,
  buildForbiddenRegex,
  classifyCollision,
  codePointLength,
  filenameLimitForDir,
  fitFilename,
  isReservedName,
  joinPath,
  normalizeDir,
  normalizeKey,
  normalizePathString,
  resolvePolicy,
  splitExtension,
  truncateCodePoints,
} from "../../src/modules/monta-prep-outname/scripts/export/index.mjs";

test("splitExtension: 일반 파일명", () => {
  assert.deepEqual(splitExtension("clip.mp4"), { stem: "clip", extension: ".mp4" });
});

test("splitExtension: 여러 점과 숨김 파일", () => {
  assert.deepEqual(splitExtension("archive.tar.gz"), {
    stem: "archive.tar",
    extension: ".gz",
  });
  assert.deepEqual(splitExtension(".env"), { stem: ".env", extension: "" });
  assert.deepEqual(splitExtension("file."), { stem: "file", extension: "." });
});

test("truncateCodePoints: 코드 포인트 단위로 자른다", () => {
  assert.equal(truncateCodePoints("가나다라", 2), "가나");
  assert.equal(truncateCodePoints("ab😀cd", 4), "ab😀c");
  assert.equal(truncateCodePoints("abc", 10), "abc");
  assert.equal(codePointLength("ab😀c"), 4);
});

test("normalizeDir / joinPath: 중복 슬래시와 끝 슬래시를 정리한다", () => {
  assert.equal(normalizeDir("renders//project-a/"), "renders/project-a");
  assert.equal(normalizeDir("C:\\renders\\a"), "C:/renders/a");
  assert.equal(joinPath("renders//a/", "clip.mp4"), "renders/a/clip.mp4");
  assert.equal(joinPath("", "clip.mp4"), "clip.mp4");
  assert.equal(joinPath("/", "clip.mp4"), "/clip.mp4");
});

test("normalizePathString: 경로 표기를 정규화한다", () => {
  assert.equal(normalizePathString(" renders\\\\a//b/ "), "renders/a/b");
});

test("normalizeKey: 기본은 대소문자 무시 + NFC 정규화", () => {
  const nfc = "caf\u00e9.mp4";
  const nfd = "cafe\u0301.mp4";
  assert.equal(
    normalizeKey(`out/${nfc}`, DEFAULT_POLICY),
    normalizeKey(`out/${nfd}`, DEFAULT_POLICY),
  );
  assert.equal(
    normalizeKey("out/Intro.MP4", DEFAULT_POLICY),
    normalizeKey("out/intro.mp4", DEFAULT_POLICY),
  );
});

test("normalizeKey: caseInsensitive=false면 대소문자를 구분한다", () => {
  const policy = { ...DEFAULT_POLICY, caseInsensitive: false };
  assert.notEqual(normalizeKey("out/Intro.mp4", policy), normalizeKey("out/intro.mp4", policy));
  assert.equal(
    normalizeKey("out/caf\u00e9.mp4", policy),
    normalizeKey("out/cafe\u0301.mp4", policy),
  );
});

test("classifyCollision: exact / unicode / case / null", () => {
  assert.equal(classifyCollision("a.mp4", "a.mp4"), "exact");
  assert.equal(classifyCollision("caf\u00e9.mp4", "cafe\u0301.mp4"), "unicode");
  assert.equal(classifyCollision("Intro.mp4", "intro.mp4"), "case");
  assert.equal(classifyCollision("Intro.mp4", "intro.mp4", false), null);
  assert.equal(classifyCollision("a.mp4", "b.mp4"), null);
});

test("isReservedName: Windows 예약어 판정", () => {
  assert.equal(isReservedName("CON"), true);
  assert.equal(isReservedName("con.mp4"), true);
  assert.equal(isReservedName("CON.foo.mp4"), true);
  assert.equal(isReservedName("aux.txt"), true);
  assert.equal(isReservedName("COM1.mp4"), true);
  assert.equal(isReservedName("lpt9.mov"), true);
  assert.equal(isReservedName("CONSOLE.mp4"), false);
  assert.equal(isReservedName("COM10.mp4"), false);
});

test("buildForbiddenRegex: 기본 금지 문자와 제어 문자를 찾는다", () => {
  const regex = buildForbiddenRegex(DEFAULT_POLICY.forbiddenChars, false);
  for (const char of ["/", "\\", ":", "*", "?", '"', "<", ">", "|", "\n", "\u0000"]) {
    regex.lastIndex = 0;
    assert.equal(regex.test(`a${char}b`), true, `문자 ${JSON.stringify(char)}`);
  }
  regex.lastIndex = 0;
  assert.equal(regex.test("안전한-파일명.mp4"), false);
});

test("buildForbiddenRegex: 연속 금지 문자를 하나로 합칠 수 있다", () => {
  const collapsed = buildForbiddenRegex(DEFAULT_POLICY.forbiddenChars, true);
  assert.equal("a::b??c.mp4".replace(collapsed, () => "-"), "a-b-c.mp4");
  const separate = buildForbiddenRegex(DEFAULT_POLICY.forbiddenChars, false);
  assert.equal("a::b??c.mp4".replace(separate, () => "-"), "a--b--c.mp4");
});

test("filenameLimitForDir: 파일명/경로 제한 중 더 엄격한 값을 쓴다", () => {
  const policy = { maxFilenameLength: 80, maxPathLength: 30 };
  assert.equal(filenameLimitForDir("renders/abcdefghij", policy), 11);
  assert.equal(filenameLimitForDir("", policy), 30);
  assert.equal(filenameLimitForDir("renders", { maxFilenameLength: 10, maxPathLength: 240 }), 10);
});

test("fitFilename: 확장자를 보존하고 길이 제한에 맞춘다", () => {
  const policy = { maxFilenameLength: 12, maxPathLength: 240 };
  const fit = fitFilename({
    stem: "abcdefghijklmnop",
    extension: ".mp4",
    outputDir: "out",
    policy,
  });
  assert.equal(fit.filename, "abcdefgh.mp4");
  assert.equal(codePointLength(fit.filename), 12);
});

test("fitFilename: 접미사를 붙일 공간을 확보한다", () => {
  const policy = { maxFilenameLength: 12, maxPathLength: 240 };
  const fit = fitFilename({
    stem: "abcdefghijklmnop",
    extension: ".mp4",
    suffix: "-2",
    outputDir: "out",
    policy,
  });
  assert.equal(fit.filename, "abcdef-2.mp4");
  assert.equal(codePointLength(fit.filename), 12);
});

test("resolvePolicy: 기본값과 병합하고 입력을 변경하지 않는다", () => {
  const input = { maxFilenameLength: 50, suffix: { separator: "_" } };
  const snapshot = structuredClone(input);
  const policy = resolvePolicy(input);
  assert.deepEqual(input, snapshot);
  assert.equal(policy.maxFilenameLength, 50);
  assert.equal(policy.maxPathLength, DEFAULT_POLICY.maxPathLength);
  assert.equal(policy.suffix.separator, "_");
  assert.equal(policy.suffix.start, 2);
  assert.equal(policy.suffix.maxAttempts, 1000);
  assert.equal(policy.presetExtensions["youtube-1080p"], ".mp4");
});

test("resolvePolicy: 잘못된 값은 안전한 기본값으로 대체한다", () => {
  const policy = resolvePolicy({
    maxFilenameLength: 0,
    maxPathLength: -5,
    allowOverwrite: "yes",
    unicodeNormalization: "XYZ",
    suffix: { maxAttempts: 0, start: "x" },
  });
  assert.equal(policy.maxFilenameLength, DEFAULT_POLICY.maxFilenameLength);
  assert.equal(policy.maxPathLength, DEFAULT_POLICY.maxPathLength);
  assert.equal(policy.allowOverwrite, false);
  assert.equal(policy.unicodeNormalization, "NFC");
  assert.equal(policy.suffix.maxAttempts, 1000);
  assert.equal(policy.suffix.start, 2);
});
