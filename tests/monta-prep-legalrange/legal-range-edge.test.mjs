import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inspectExport, normalizeRange, normalizeColorSpace, CODES } from "../../src/modules/monta-prep-legalrange/scripts/color/legal-range.mjs";

const codes = (r) => r.findings.map((f) => f.code);
const has = (r, code) => codes(r).includes(code);
const cliPath = fileURLToPath(new URL("../../src/modules/monta-prep-legalrange/scripts/color/legal-range-cli.mjs", import.meta.url));
const runCli = (input, args = []) =>
  spawnSync(process.execPath, [cliPath, ...args], { input, encoding: "utf8" });

test("경계: 인자 누락·null·비객체 입력도 예외 없이 기본값 처리", () => {
  const base = inspectExport();
  assert.equal(base.ok, false);
  assert.equal(has(base, "RANGE_TAG_MISSING"), true);
  assert.equal(has(base, "COLORSPACE_TAG_MISSING"), true);
  assert.equal(has(base, "PRESET_RANGE_UNSPECIFIED"), true);
  assert.equal(has(base, "PRESET_CONVERSION_ASSUMED_NONE"), true);
  assert.equal(has(base, "OUTPUT_RANGE_UNKNOWN"), true);

  assert.deepEqual(inspectExport(null, null), base);
  assert.deepEqual(inspectExport("clip", 42), base);
});

test("정규화: range·colorspace 별칭 전체와 비문자열 경계", () => {
  for (const raw of ["legal", "tv", "limited", "video", "mpeg", "TV", " limited "]) {
    assert.equal(normalizeRange(raw), "legal", String(raw));
  }
  for (const raw of ["full", "pc", "jpeg", "full-range", "full_range", "PC"]) {
    assert.equal(normalizeRange(raw), "full", String(raw));
  }
  for (const raw of ["unknown", "unspecified", "auto", "", "  ", null, undefined, false, 0]) {
    assert.equal(normalizeRange(raw), "unknown", String(raw));
  }

  for (const raw of ["bt709", "rec709", "rec.bt.709", "ITU BT.709", "1", 1]) {
    assert.equal(normalizeColorSpace(raw), "bt709", String(raw));
  }
  for (const raw of ["bt601", "rec601", "smpte170m", "ITU-BT.601", "6", 6]) {
    assert.equal(normalizeColorSpace(raw), "bt601", String(raw));
  }
  for (const raw of ["bt2020", "rec2020", "ITU BT.2020", "9", 9]) {
    assert.equal(normalizeColorSpace(raw), "bt2020", String(raw));
  }
  assert.equal(normalizeColorSpace("sRGB"), "srgb");
  assert.equal(normalizeColorSpace(false), "unknown");
});

test("경계: 비트심도 1·16 유효, 0·17·소수·문자열 무효 경고", () => {
  for (const bitDepth of [1, 16]) {
    const r = inspectExport(
      { range: "legal", colorSpace: "bt709", bitDepth },
      { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
    );
    assert.equal(r.clip.bitDepth, bitDepth);
    assert.equal(has(r, "INVALID_CLIP_BITDEPTH"), false);
  }
  for (const bitDepth of [0, 17, 8.5, "8", -8, NaN]) {
    const r = inspectExport(
      { range: "legal", colorSpace: "bt709", bitDepth },
      { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
    );
    assert.equal(has(r, "INVALID_CLIP_BITDEPTH"), true, String(bitDepth));
    assert.equal(r.clip.bitDepth, null);
    assert.equal(r.ok, true); // 경고만 있음
  }
});

test("비트심도 불일치: preset.bitDepth 정수일 때만 경고, 트랜스코드에서는 미경고", () => {
  const copy = inspectExport(
    { range: "legal", colorSpace: "bt709", bitDepth: 8 },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy", bitDepth: 10 },
  );
  assert.equal(has(copy, "BIT_DEPTH_MISMATCH_WITHOUT_CONVERSION"), true);

  const stringDepth = inspectExport(
    { range: "legal", colorSpace: "bt709", bitDepth: 8 },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy", bitDepth: "10" },
  );
  assert.equal(has(stringDepth, "BIT_DEPTH_MISMATCH_WITHOUT_CONVERSION"), false);

  const transcode = inspectExport(
    { range: "legal", colorSpace: "bt709", bitDepth: 8 },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "transcode", bitDepth: 10 },
  );
  assert.equal(has(transcode, "BIT_DEPTH_MISMATCH_WITHOUT_CONVERSION"), false);
});

test("트랜스코드로 범위가 바뀌면 RANGE_MATCH를 남기지 않는다(버그 수정)", () => {
  const fullToLegal = inspectExport(
    { range: "full", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "transcode", tagWrite: "auto" },
  );
  assert.equal(fullToLegal.ok, true);
  assert.equal(fullToLegal.output.range, "legal");
  assert.equal(fullToLegal.output.tagged, true);
  assert.equal(fullToLegal.output.rangeChanged, true);
  assert.equal(has(fullToLegal, "RANGE_CONVERSION_ON_TRANSCODE"), true);
  assert.equal(has(fullToLegal, "RANGE_MATCH"), false);

  const legalToFull = inspectExport(
    { range: "legal", colorSpace: "bt709" },
    { targetRange: "full", targetColorSpace: "bt709", conversion: "encode", tagWrite: "auto" },
  );
  assert.equal(has(legalToFull, "RANGE_CONVERSION_ON_TRANSCODE"), true);
  assert.equal(has(legalToFull, "RANGE_MATCH"), false);
});

test("소스 range unknown + 트랜스코드: 출력 range 확정돼도 RANGE_MATCH 없음(버그 수정)", () => {
  const r = inspectExport(
    { range: "unknown", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "transcode" },
  );
  assert.equal(r.ok, true);
  assert.equal(r.output.range, "legal");
  assert.equal(r.output.tagged, true);
  assert.equal(r.output.rangeChanged, false);
  assert.equal(has(r, "RANGE_TAG_MISSING"), true);
  assert.equal(has(r, "OUTPUT_RANGE_UNKNOWN"), false);
  assert.equal(has(r, "RANGE_MATCH"), false);
});

test("트랜스코드여도 소스와 출력 range가 같으면 RANGE_MATCH 유지", () => {
  const r = inspectExport(
    { range: "legal", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "transcode", tagWrite: "auto" },
  );
  assert.equal(has(r, "RANGE_MATCH"), true);
  assert.equal(has(r, "RANGE_CONVERSION_ON_TRANSCODE"), false);
  assert.equal(r.output.rangeChanged, false);
});

test("containerRangeFlag 별칭·불일치·unknown·무효 문자열 경계", () => {
  const conflict = inspectExport(
    { range: "legal", containerRangeFlag: "PC", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(has(conflict, "RANGE_METADATA_CONFLICT"), true);
  assert.equal(conflict.ok, false);

  const same = inspectExport(
    { range: "legal", containerRangeFlag: "tv", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(has(same, "RANGE_METADATA_CONFLICT"), false);

  const invalidFlag = inspectExport(
    { range: "legal", containerRangeFlag: "mystery", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(has(invalidFlag, "RANGE_METADATA_CONFLICT"), false);
  assert.equal(invalidFlag.ok, true);

  const unknownTag = inspectExport(
    { range: "unknown", containerRangeFlag: "full", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(has(unknownTag, "RANGE_TAG_MISSING"), true);
  assert.equal(has(unknownTag, "RANGE_METADATA_CONFLICT"), false);
});

test("conversion 별칭·공백·미지정·미인식 처리", () => {
  for (const conversion of ["none", "copy", "passthrough", "remux", "streamcopy", "COPY"]) {
    const r = inspectExport(
      { range: "legal", colorSpace: "bt709" },
      { targetRange: "legal", targetColorSpace: "bt709", conversion },
    );
    assert.equal(r.preset.conversion, "none", String(conversion));
    assert.equal(has(r, "PRESET_CONVERSION_ASSUMED_NONE"), false);
    assert.equal(has(r, "PRESET_CONVERSION_UNKNOWN"), false);
  }
  for (const conversion of ["transcode", "encode", "reencode", "filter", "ENCODE"]) {
    const r = inspectExport(
      { range: "legal", colorSpace: "bt709" },
      { targetRange: "legal", targetColorSpace: "bt709", conversion },
    );
    assert.equal(r.preset.conversion, "transcode", String(conversion));
    assert.equal(has(r, "PRESET_CONVERSION_ASSUMED_NONE"), false);
    assert.equal(has(r, "PRESET_CONVERSION_UNKNOWN"), false);
  }
  for (const conversion of [undefined, null, "", "   "]) {
    const r = inspectExport(
      { range: "legal", colorSpace: "bt709" },
      { targetRange: "legal", targetColorSpace: "bt709", conversion },
    );
    assert.equal(r.preset.conversion, "none");
    assert.equal(has(r, "PRESET_CONVERSION_ASSUMED_NONE"), true);
  }
  const unknown = inspectExport(
    { range: "legal", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "weird" },
  );
  assert.equal(unknown.preset.conversion, "none");
  assert.equal(has(unknown, "PRESET_CONVERSION_UNKNOWN"), true);
});

test("tagWrite 별칭·불리언·미지정·미인식 처리", () => {
  for (const tagWrite of ["none", "off", "false", false]) {
    const r = inspectExport(
      { range: "legal", colorSpace: "bt709" },
      { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy", tagWrite },
    );
    assert.equal(r.preset.tagWrite, "none", String(tagWrite));
    assert.equal(has(r, "RANGE_TAG_WRITE_DISABLED"), true);
  }
  for (const tagWrite of ["explicit", "always", "on", "true", true]) {
    const r = inspectExport(
      { range: "unknown", colorSpace: "bt709" },
      { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy", tagWrite },
    );
    assert.equal(r.preset.tagWrite, "explicit", String(tagWrite));
    assert.equal(r.output.tagged, true);
    assert.equal(has(r, "RANGE_TAG_WRITE_DISABLED"), false);
  }
  for (const tagWrite of ["auto", "", "undefined", undefined, null]) {
    const r = inspectExport(
      { range: "legal", colorSpace: "bt709" },
      { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy", tagWrite },
    );
    assert.equal(r.preset.tagWrite, "auto", String(tagWrite));
    assert.equal(has(r, "PRESET_TAGWRITE_UNKNOWN"), false);
  }
  const unknown = inspectExport(
    { range: "legal", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy", tagWrite: "sometimes" },
  );
  assert.equal(unknown.preset.tagWrite, "auto");
  assert.equal(has(unknown, "PRESET_TAGWRITE_UNKNOWN"), true);
});

test("프리셋 목표 range 미지정·unknown·auto·무효 값 경계", () => {
  for (const targetRange of [undefined, null, "", "   ", "auto", "unknown", "mystery"]) {
    const r = inspectExport(
      { range: "legal", colorSpace: "bt709" },
      { targetRange, targetColorSpace: "bt709", conversion: "copy" },
    );
    assert.equal(has(r, "PRESET_RANGE_UNSPECIFIED"), true, String(targetRange));
    assert.equal(r.ok, false);
  }
  const tv = inspectExport(
    { range: "legal", colorSpace: "bt709" },
    { targetRange: "TV", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(tv.preset.targetRange, "legal");
  assert.equal(has(tv, "PRESET_RANGE_UNSPECIFIED"), false);
});

test("출력 태그·범위 조합 경계: full 미태그 오류 / legal 미태그 경고", () => {
  const fullUntagged = inspectExport(
    { range: "full", colorSpace: "bt709" },
    { targetRange: "full", targetColorSpace: "bt709", conversion: "copy", tagWrite: "none" },
  );
  assert.equal(has(fullUntagged, "FULL_RANGE_OUTPUT_UNTAGGED"), true);
  assert.equal(has(fullUntagged, "RANGE_TAG_WRITE_DISABLED"), true);
  assert.equal(fullUntagged.output.tagged, false);
  assert.equal(fullUntagged.ok, false);

  const legalUntagged = inspectExport(
    { range: "legal", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy", tagWrite: "none" },
  );
  assert.equal(has(legalUntagged, "LEGAL_RANGE_OUTPUT_UNTAGGED"), true);
  assert.equal(has(legalUntagged, "FULL_RANGE_OUTPUT_UNTAGGED"), false);
  assert.equal(legalUntagged.ok, true);
});

test("색공간 경계: 미지원·공백 누락·숫자 코드·대소문자", () => {
  const unsupported = inspectExport(
    { range: "legal", colorSpace: "hdr10" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(has(unsupported, "COLORSPACE_UNSUPPORTED"), true);
  assert.equal(unsupported.clip.colorSpace, "unknown");
  assert.equal(unsupported.ok, true);

  const blank = inspectExport(
    { range: "legal", colorSpace: "   " },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(has(blank, "COLORSPACE_TAG_MISSING"), true);

  const numeric = inspectExport(
    { range: "legal", colorSpace: 1 },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(numeric.clip.colorSpace, "bt709");
  assert.equal(has(numeric, "COLORSPACE_UNSUPPORTED"), false);

  const mixed = inspectExport(
    { range: "legal", colorSpace: "ITU-BT.709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(mixed.clip.colorSpace, "bt709");

  const srgb = inspectExport(
    { range: "legal", colorSpace: "sRGB" },
    { targetRange: "legal", targetColorSpace: "srgb", conversion: "copy" },
  );
  assert.equal(has(srgb, "SRGB_LEGAL_RANGE_UNUSUAL"), true);
});

test("프리셋 targetColorSpace 미인식은 원본처럼 unknown으로 간주해 불일치 판정 안 함", () => {
  const r = inspectExport(
    { range: "legal", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "hdr10", conversion: "copy" },
  );
  assert.equal(has(r, "COLORSPACE_MISMATCH_WITHOUT_CONVERSION"), false);
  assert.equal(r.ok, true);
});

test("rangeChanged 계산: 무효/unknown 소스와 변환 경로 경계", () => {
  const invalid = inspectExport(
    { range: "mystery", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(invalid.output.range, "unknown");
  assert.equal(invalid.output.rangeChanged, false);

  const converted = inspectExport(
    { range: "full", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "transcode" },
  );
  assert.equal(converted.output.rangeChanged, true);

  const unknownToFull = inspectExport(
    { range: "unknown", colorSpace: "bt709" },
    { targetRange: "full", targetColorSpace: "bt709", conversion: "transcode" },
  );
  assert.equal(unknownToFull.output.range, "full");
  assert.equal(unknownToFull.output.rangeChanged, false);
});

test("CODES 카탈로그: 모든 코드의 severity와 desc 유효", () => {
  assert.ok(Object.keys(CODES).length > 0);
  for (const [code, meta] of Object.entries(CODES)) {
    assert.ok(["error", "warning", "info"].includes(meta.severity), code);
    assert.equal(typeof meta.desc, "string", code);
    assert.ok(meta.desc.length > 0, code);
  }
});

test("CLI: 정상 0 / 오류 1 / 잘못된 입력 2 종료 코드", () => {
  const ok = runCli(JSON.stringify({
    clip: { range: "legal", colorSpace: "bt709" },
    preset: { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  }));
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).ok, true);

  const fail = runCli(JSON.stringify({
    clip: { range: "full", colorSpace: "bt709" },
    preset: { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  }));
  assert.equal(fail.status, 1, fail.stderr);
  const failReport = JSON.parse(fail.stdout);
  assert.equal(failReport.ok, false);
  assert.equal(failReport.findings.some((f) => f.code === "FULL_TO_LEGAL_WITHOUT_CONVERSION"), true);

  const badJson = runCli("{oops");
  assert.equal(badJson.status, 2);
  assert.match(badJson.stderr, /입력 오류/);

  const notObject = runCli("[]");
  assert.equal(notObject.status, 2);
  assert.match(notObject.stderr, /입력 오류/);

  const missingFile = runCli("", ["/nonexistent/legal-range-input.json"]);
  assert.equal(missingFile.status, 2);
  assert.match(missingFile.stderr, /입력 오류/);
});
