import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateMontage, REASON_CODES } from "./validator.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SAMPLES_DIR = path.join(ROOT, "samples");

const SAMPLE_CASES = [
  {
    file: "01-normal-fade.json",
    status: "pass",
    includes: [REASON_CODES.PASS],
    excludes: [REASON_CODES.FADE_EXCEEDS_CLIP, REASON_CODES.CURVE_NON_MONOTONIC],
  },
  {
    file: "02-normal-crossfade-equal-power.json",
    status: "pass",
    includes: [REASON_CODES.PASS],
    excludes: [REASON_CODES.OVERLAP_OUT_OF_RANGE, REASON_CODES.EQUAL_POWER_SUM_ERROR],
  },
  {
    file: "03-normal-crossfade-equal-gain.json",
    status: "pass",
    includes: [REASON_CODES.PASS],
    excludes: [REASON_CODES.EQUAL_GAIN_SUM_ERROR],
  },
  {
    file: "04-fade-length-exceeds.json",
    status: "error",
    includes: [REASON_CODES.FADE_EXCEEDS_CLIP],
    excludes: [REASON_CODES.FADE_SUM_EXCEEDS_CLIP],
  },
  {
    file: "05-fade-sum-exceeds.json",
    status: "error",
    includes: [REASON_CODES.FADE_SUM_EXCEEDS_CLIP],
    excludes: [REASON_CODES.FADE_EXCEEDS_CLIP],
  },
  {
    file: "06-crossfade-outside-overlap.json",
    status: "error",
    includes: [REASON_CODES.OVERLAP_OUT_OF_RANGE],
    excludes: [],
  },
  {
    file: "07-non-monotonic-curve.json",
    status: "error",
    includes: [REASON_CODES.CURVE_NON_MONOTONIC],
    excludes: [REASON_CODES.CURVE_DEFINITION],
  },
  {
    file: "08-boundary-errors.json",
    status: "error",
    includes: [
      REASON_CODES.BOUNDARY_NEGATIVE,
      REASON_CODES.BOUNDARY_NON_INTEGER,
      REASON_CODES.BOUNDARY_RANGE,
    ],
    excludes: [REASON_CODES.FADE_EXCEEDS_CLIP],
  },
  {
    file: "09-crossfade-sum-error.json",
    status: "error",
    includes: [REASON_CODES.EQUAL_POWER_SUM_ERROR],
    excludes: [REASON_CODES.OVERLAP_OUT_OF_RANGE],
  },
  {
    file: "10-warning-track-mismatch.json",
    status: "warning",
    includes: [REASON_CODES.TRACK_MISMATCH],
    excludes: [REASON_CODES.EQUAL_POWER_SUM_ERROR],
  },
];

function loadSample(file) {
  return JSON.parse(fs.readFileSync(path.join(SAMPLES_DIR, file), "utf8"));
}

test("합성 샘플 파일이 8건 이상 존재한다", () => {
  const files = fs.readdirSync(SAMPLES_DIR).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 8, `샘플이 ${files.length}건뿐입니다.`);
  assert.equal(files.length, SAMPLE_CASES.length);
});

for (const sampleCase of SAMPLE_CASES) {
  test(`샘플 ${sampleCase.file} 판정이 기대와 일치한다`, () => {
    const input = loadSample(sampleCase.file);
    const result = validateMontage(input);
    const allCodes = result.findings.map((f) => f.code);
    assert.equal(result.status, sampleCase.status);
    for (const code of sampleCase.includes) {
      assert.ok(
        allCodes.includes(code),
        `${sampleCase.file}: 기대 코드 ${code}가 없습니다. 실제=${allCodes.join(",")}`,
      );
    }
    for (const code of sampleCase.excludes) {
      assert.ok(
        !allCodes.includes(code),
        `${sampleCase.file}: 제외 코드 ${code}가 있습니다. 실제=${allCodes.join(",")}`,
      );
    }
  });
}

test("모든 샘플이 클립 1건 이상과 유효한 JSON 구조를 가진다", () => {
  for (const sampleCase of SAMPLE_CASES) {
    const input = loadSample(sampleCase.file);
    assert.ok(Array.isArray(input.clips));
    assert.ok(input.clips.length >= 1);
    assert.ok(Array.isArray(input.crossfades));
  }
});
