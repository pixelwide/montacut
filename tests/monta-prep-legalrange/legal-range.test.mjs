import test from "node:test";
import assert from "node:assert/strict";
import { inspectExport, normalizeRange, normalizeColorSpace, CODES } from "../../src/modules/monta-prep-legalrange/scripts/color/legal-range.mjs";

const codes = (r) => r.findings.map((f) => f.code);
const has = (r, code) => codes(r).includes(code);

test("normalizeRange: 별칭 정규화 및 미인식 값", () => {
  assert.equal(normalizeRange("TV"), "legal");
  assert.equal(normalizeRange("limited"), "legal");
  assert.equal(normalizeRange("full-range"), "full");
  assert.equal(normalizeRange("PC"), "full");
  assert.equal(normalizeRange(null), "unknown");
  assert.equal(normalizeRange("weird"), "unknown");
});

test("normalizeColorSpace: 별칭 정규화", () => {
  assert.equal(normalizeColorSpace("bt.709"), "bt709");
  assert.equal(normalizeColorSpace("rec601"), "bt601");
  assert.equal(normalizeColorSpace("BT2020"), "bt2020");
  assert.equal(normalizeColorSpace("sRGB"), "srgb");
  assert.equal(normalizeColorSpace(undefined), "unknown");
});

test("정상 케이스: bt709 legal 소스 → legal 프리셋 무변환, 태그 유지", () => {
  const r = inspectExport(
    { name: "a.mov", range: "legal", colorSpace: "bt709", bitDepth: 8 },
    { name: "legal-copy", targetRange: "legal", targetColorSpace: "bt709", conversion: "copy", tagWrite: "auto" },
  );
  assert.equal(r.ok, true);
  assert.equal(r.counts.errors, 0);
  assert.equal(r.counts.warnings, 0);
  assert.equal(r.output.range, "legal");
  assert.equal(r.output.tagged, true);
  assert.deepEqual(codes(r), ["RANGE_MATCH"]);
});

test("full 소스 → legal 프리셋 무변환: 오류 FULL_TO_LEGAL_WITHOUT_CONVERSION", () => {
  const r = inspectExport(
    { range: "full", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "none" },
  );
  assert.equal(r.ok, false);
  assert.equal(has(r, "FULL_TO_LEGAL_WITHOUT_CONVERSION"), true);
  assert.equal(r.errors[0].severity, "error");
});

test("legal 소스 → full 프리셋 무변환: 오류 LEGAL_TO_FULL_WITHOUT_CONVERSION", () => {
  const r = inspectExport(
    { range: "legal", colorSpace: "bt709" },
    { targetRange: "full", targetColorSpace: "bt709", conversion: "passthrough" },
  );
  assert.equal(has(r, "LEGAL_TO_FULL_WITHOUT_CONVERSION"), true);
  assert.equal(r.ok, false);
});

test("full 소스 → legal 프리셋 트랜스코드: 오류 없음, 안내 info", () => {
  const r = inspectExport(
    { range: "full", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "transcode" },
  );
  assert.equal(r.ok, true);
  assert.equal(has(r, "RANGE_CONVERSION_ON_TRANSCODE"), true);
  assert.equal(has(r, "FULL_TO_LEGAL_WITHOUT_CONVERSION"), false);
  assert.equal(r.output.range, "legal");
});

test("range 태그 누락: 경고 RANGE_TAG_MISSING + 출력 태그 없음 처리", () => {
  const r = inspectExport(
    { range: "unknown", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(has(r, "RANGE_TAG_MISSING"), true);
  assert.equal(has(r, "OUTPUT_RANGE_UNKNOWN"), true);
  assert.equal(r.output.tagged, false);
  assert.equal(r.ok, true); // 경고만 있으므로 ok
});

test("range 누락 + full 프리셋 트랜스코드 + tagWrite none: 오류 FULL_RANGE_OUTPUT_UNTAGGED", () => {
  const r = inspectExport(
    { range: null, colorSpace: "bt709" },
    { targetRange: "full", targetColorSpace: "bt709", conversion: "transcode", tagWrite: "none" },
  );
  assert.equal(has(r, "RANGE_TAG_MISSING"), true);
  assert.equal(has(r, "RANGE_TAG_WRITE_DISABLED"), true);
  assert.equal(has(r, "FULL_RANGE_OUTPUT_UNTAGGED"), true);
  assert.equal(r.ok, false);
});

test("legal 출력 + tagWrite none: 경고 2종, 오류 없음", () => {
  const r = inspectExport(
    { range: "legal", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "transcode", tagWrite: "none" },
  );
  assert.equal(has(r, "RANGE_TAG_WRITE_DISABLED"), true);
  assert.equal(has(r, "LEGAL_RANGE_OUTPUT_UNTAGGED"), true);
  assert.equal(r.ok, true);
});

test("태그와 컨테이너 플래그 모순: 오류 RANGE_METADATA_CONFLICT", () => {
  const r = inspectExport(
    { range: "legal", containerRangeFlag: "full", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(has(r, "RANGE_METADATA_CONFLICT"), true);
  assert.equal(r.ok, false);
});

test("색공간 태그 누락: 경고 COLORSPACE_TAG_MISSING", () => {
  const r = inspectExport(
    { range: "legal", colorSpace: null },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(has(r, "COLORSPACE_TAG_MISSING"), true);
  assert.equal(r.ok, true);
});

test("색공간 불일치 + 무변환: 오류 / 트랜스코드: info", () => {
  const copy = inspectExport(
    { range: "legal", colorSpace: "bt601" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(has(copy, "COLORSPACE_MISMATCH_WITHOUT_CONVERSION"), true);
  assert.equal(copy.ok, false);

  const tc = inspectExport(
    { range: "legal", colorSpace: "bt601" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "transcode" },
  );
  assert.equal(has(tc, "COLORSPACE_MISMATCH_TRANSCODE"), true);
  assert.equal(tc.ok, true);
});

test("비트심도 불일치 + 무변환: 경고", () => {
  const r = inspectExport(
    { range: "legal", colorSpace: "bt709", bitDepth: 8 },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy", bitDepth: 10 },
  );
  assert.equal(has(r, "BIT_DEPTH_MISMATCH_WITHOUT_CONVERSION"), true);
  assert.equal(r.ok, true);
});

test("sRGB + legal 표기: 경고 SRGB_LEGAL_RANGE_UNUSUAL", () => {
  const r = inspectExport(
    { range: "legal", colorSpace: "srgb" },
    { targetRange: "legal", targetColorSpace: "srgb", conversion: "copy" },
  );
  assert.equal(has(r, "SRGB_LEGAL_RANGE_UNUSUAL"), true);
});

test("프리셋 목표 range 미지정: 오류 PRESET_RANGE_UNSPECIFIED", () => {
  const r = inspectExport(
    { range: "legal", colorSpace: "bt709" },
    { targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(has(r, "PRESET_RANGE_UNSPECIFIED"), true);
  assert.equal(r.ok, false);
});

test("변환 방식 미지정/미인식: 무변환 간주 + 경고", () => {
  const r1 = inspectExport(
    { range: "full", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709" },
  );
  assert.equal(has(r1, "PRESET_CONVERSION_ASSUMED_NONE"), true);
  assert.equal(has(r1, "FULL_TO_LEGAL_WITHOUT_CONVERSION"), true);

  const r2 = inspectExport(
    { range: "legal", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "quantum-magic" },
  );
  assert.equal(has(r2, "PRESET_CONVERSION_UNKNOWN"), true);
  assert.equal(r2.preset.conversion, "none");
});

test("tagWrite explicit: 소스 태그 누락이어도 출력 태그 기록으로 간주", () => {
  const r = inspectExport(
    { range: "unknown", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy", tagWrite: "explicit" },
  );
  assert.equal(r.output.tagged, true);
  assert.equal(has(r, "FULL_RANGE_OUTPUT_UNTAGGED"), false);
  assert.equal(has(r, "OUTPUT_RANGE_UNKNOWN"), true); // 무변환이라 출력 range 자체는 미확정
  assert.equal(has(r, "RANGE_TAG_MISSING"), true);
});

test("알 수 없는 클립 range 문자열: 오류 INVALID_CLIP_RANGE", () => {
  const r = inspectExport(
    { range: "mystery", colorSpace: "bt709" },
    { targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" },
  );
  assert.equal(has(r, "INVALID_CLIP_RANGE"), true);
  assert.equal(r.ok, false);
});

test("모든 findings의 severity는 CODES 카탈로그와 일치", () => {
  const r = inspectExport(
    { range: "full", containerRangeFlag: "legal", colorSpace: "srgb", bitDepth: 99 },
    { targetRange: "legal", conversion: "weird", tagWrite: "none" },
  );
  assert.ok(r.findings.length > 0);
  for (const f of r.findings) {
    assert.equal(f.severity, CODES[f.code].severity, f.code);
    assert.equal(typeof f.message, "string");
  }
});

test("순수성: 입력 객체를 변경하지 않고 동일 입력에 동일 결과", () => {
  const clip = Object.freeze({ name: "c", range: "full", colorSpace: "bt709", bitDepth: 8 });
  const preset = Object.freeze({ name: "p", targetRange: "legal", targetColorSpace: "bt709", conversion: "copy" });
  const a = inspectExport(clip, preset);
  const b = inspectExport(clip, preset);
  assert.deepEqual(a, b);
});
