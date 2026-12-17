import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_OPTIONS,
  REASON_CODES,
  normalizeOptions,
  validateMontage,
} from "./validator.mjs";

function clip(overrides = {}) {
  return {
    id: "clip-a",
    track: "A",
    startSample: 0,
    endSample: 48000,
    fadeIn: { lengthSamples: 0, curve: "linear" },
    fadeOut: { lengthSamples: 0, curve: "linear" },
    ...overrides,
  };
}

function crossfade(overrides = {}) {
  return {
    id: "xf-1",
    fromClipId: "clip-a",
    toClipId: "clip-b",
    startSample: 43200,
    endSample: 48000,
    curve: "equal-power",
    ...overrides,
  };
}

function codes(result, severity) {
  return result.findings
    .filter((f) => (severity ? f.severity === severity : true))
    .map((f) => f.code);
}

test("정상 클립(페이드 없음)은 통과한다", () => {
  const result = validateMontage({ clips: [clip()], crossfades: [] });
  assert.equal(result.status, "pass");
  assert.equal(result.ok, true);
  assert.equal(result.summary.errors, 0);
  assert.equal(result.summary.warnings, 0);
  assert.ok(codes(result).includes(REASON_CODES.PASS));
});

test("정상 페이드 클립은 통과한다", () => {
  const result = validateMontage({
    clips: [
      clip({
        fadeIn: { lengthSamples: 4800, curve: "equal-power" },
        fadeOut: { lengthSamples: 4800, curve: "s-curve" },
      }),
    ],
  });
  assert.equal(result.status, "pass");
  assert.equal(result.clips[0].status, "pass");
});

test("페이드 길이가 클립 길이와 같으면 통과한다", () => {
  const result = validateMontage({
    clips: [
      clip({
        endSample: 1000,
        fadeIn: { lengthSamples: 1000, curve: "equal-power" },
        fadeOut: { lengthSamples: 0, curve: "linear" },
      }),
    ],
  });
  assert.equal(result.status, "pass");
});

test("페이드인 길이가 클립 길이를 넘으면 오류", () => {
  const result = validateMontage({
    clips: [
      clip({
        endSample: 1000,
        fadeIn: { lengthSamples: 1200, curve: "linear" },
        fadeOut: { lengthSamples: 100, curve: "linear" },
      }),
    ],
  });
  assert.equal(result.status, "error");
  assert.ok(codes(result, "error").includes(REASON_CODES.FADE_EXCEEDS_CLIP));
  assert.equal(result.findings.filter((f) => f.code === REASON_CODES.FADE_EXCEEDS_CLIP).length, 1);
});

test("페이드아웃 길이가 클립 길이를 넘으면 오류", () => {
  const result = validateMontage({
    clips: [
      clip({
        endSample: 1000,
        fadeIn: { lengthSamples: 0, curve: "linear" },
        fadeOut: { lengthSamples: 1001, curve: "linear" },
      }),
    ],
  });
  assert.equal(result.status, "error");
  assert.ok(codes(result, "error").includes(REASON_CODES.FADE_EXCEEDS_CLIP));
});

test("페이드인과 아웃이 모두 길이를 넘으면 오류가 두 건이다", () => {
  const result = validateMontage({
    clips: [
      clip({
        endSample: 1000,
        fadeIn: { lengthSamples: 1200, curve: "linear" },
        fadeOut: { lengthSamples: 1300, curve: "linear" },
      }),
    ],
  });
  const exceeds = result.findings.filter(
    (f) => f.code === REASON_CODES.FADE_EXCEEDS_CLIP,
  );
  assert.equal(exceeds.length, 2);
});

test("페이드인+아웃 합이 클립 길이를 넘으면 오류", () => {
  const result = validateMontage({
    clips: [
      clip({
        endSample: 1000,
        fadeIn: { lengthSamples: 600, curve: "linear" },
        fadeOut: { lengthSamples: 600, curve: "linear" },
      }),
    ],
  });
  assert.equal(result.status, "error");
  assert.ok(codes(result, "error").includes(REASON_CODES.FADE_SUM_EXCEEDS_CLIP));
  assert.equal(
    codes(result, "error").includes(REASON_CODES.FADE_EXCEEDS_CLIP),
    false,
  );
});

test("페이드인+아웃 합이 클립 길이와 같으면 통과한다", () => {
  const result = validateMontage({
    clips: [
      clip({
        endSample: 1000,
        fadeIn: { lengthSamples: 400, curve: "linear" },
        fadeOut: { lengthSamples: 600, curve: "linear" },
      }),
    ],
  });
  assert.equal(result.status, "pass");
});

test("음수 startSample은 경계_음수 오류", () => {
  const result = validateMontage({
    clips: [clip({ startSample: -1 })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.BOUNDARY_NEGATIVE));
});

test("비정수 endSample은 경계_비정수 오류", () => {
  const result = validateMontage({
    clips: [clip({ endSample: 48000.5 })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.BOUNDARY_NON_INTEGER));
});

test("길이 0 클립(start=end)은 경계_범위_오류", () => {
  const result = validateMontage({
    clips: [clip({ startSample: 100, endSample: 100 })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.BOUNDARY_RANGE));
});

test("endSample이 startSample보다 작으면 경계_범위_오류", () => {
  const result = validateMontage({
    clips: [clip({ startSample: 2000, endSample: 1000 })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.BOUNDARY_RANGE));
});

test("숫자가 아닌 샘플 경계는 경계_유형_오류", () => {
  const result = validateMontage({
    clips: [clip({ startSample: "0", endSample: Number.NaN })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.BOUNDARY_TYPE));
});

test("음수 페이드 길이는 경계_음수 오류", () => {
  const result = validateMontage({
    clips: [
      clip({
        fadeIn: { lengthSamples: -5, curve: "linear" },
      }),
    ],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.BOUNDARY_NEGATIVE));
});

test("비정수 페이드 길이는 경계_비정수 오류", () => {
  const result = validateMontage({
    clips: [
      clip({
        fadeOut: { lengthSamples: 10.5, curve: "linear" },
      }),
    ],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.BOUNDARY_NON_INTEGER));
});

test("클립 ID 누락은 식별자_누락 오류", () => {
  const result = validateMontage({
    clips: [clip({ id: "" })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.MISSING_ID));
});

test("중복 클립 ID는 식별자_중복 오류", () => {
  const result = validateMontage({
    clips: [clip({ id: "dup" }), clip({ id: "dup", startSample: 48000, endSample: 96000 })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.DUPLICATE_CLIP_ID));
  assert.equal(result.clips[0].status, "pass");
  assert.equal(result.clips[1].status, "error");
});

test("트랙 누락은 경고이며 전체 상태는 warning", () => {
  const result = validateMontage({
    clips: [clip({ track: "" })],
  });
  assert.equal(result.status, "warning");
  assert.equal(result.ok, true);
  assert.ok(codes(result, "warning").includes(REASON_CODES.MISSING_TRACK));
});

test("지원하지 않는 페이드 곡선은 페이드_정의_오류", () => {
  const result = validateMontage({
    clips: [
      clip({
        fadeIn: { lengthSamples: 100, curve: "bezier" },
      }),
    ],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.FADE_DEFINITION));
});

test("페이드 정의 누락(lengthSamples)은 페이드_정의_오류", () => {
  const result = validateMontage({
    clips: [clip({ fadeIn: { curve: "linear" } })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.FADE_DEFINITION));
});

test("비단조 커스텀 곡선은 곡선_비단조 오류", () => {
  const result = validateMontage({
    clips: [
      clip({
        fadeIn: {
          lengthSamples: 2400,
          curve: "custom",
          points: [
            { t: 0, gain: 0 },
            { t: 0.25, gain: 0.6 },
            { t: 0.5, gain: 0.35 },
            { t: 1, gain: 1 },
          ],
        },
      }),
    ],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.CURVE_NON_MONOTONIC));
  assert.equal(codes(result, "error").includes(REASON_CODES.CURVE_DEFINITION), false);
});

test("커스텀 곡선 끝점이 잘못되면 곡선_정의_오류", () => {
  const result = validateMontage({
    clips: [
      clip({
        fadeIn: {
          lengthSamples: 2400,
          curve: "custom",
          points: [
            { t: 0, gain: 0 },
            { t: 1, gain: 0.5 },
          ],
        },
      }),
    ],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.CURVE_DEFINITION));
});

test("커스텀 곡선 게인이 0~1을 벗어나면 곡선_정의_오류", () => {
  const result = validateMontage({
    clips: [
      clip({
        fadeIn: {
          lengthSamples: 2400,
          curve: "custom",
          points: [
            { t: 0, gain: 0 },
            { t: 0.5, gain: 1.5 },
            { t: 1, gain: 1 },
          ],
        },
      }),
    ],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.CURVE_DEFINITION));
});

test("커스텀 곡선 t가 오름차순이 아니면 곡선_정의_오류", () => {
  const result = validateMontage({
    clips: [
      clip({
        fadeIn: {
          lengthSamples: 2400,
          curve: "custom",
          points: [
            { t: 0, gain: 0 },
            { t: 0.6, gain: 0.5 },
            { t: 0.4, gain: 0.7 },
            { t: 1, gain: 1 },
          ],
        },
      }),
    ],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.CURVE_DEFINITION));
});

test("겹침 구간 안의 정상 equal-power 크로스페이드는 통과한다", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", endSample: 48000, fadeOut: { lengthSamples: 4800, curve: "equal-power" } }),
      clip({ id: "clip-b", startSample: 43200, endSample: 91200, fadeIn: { lengthSamples: 4800, curve: "equal-power" } }),
    ],
    crossfades: [crossfade()],
  });
  assert.equal(result.status, "pass");
  assert.equal(result.crossfades[0].status, "pass");
});

test("정상 equal-gain 크로스페이드는 통과한다", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", endSample: 24000, fadeOut: { lengthSamples: 2400, curve: "equal-gain" } }),
      clip({ id: "clip-b", startSample: 21600, endSample: 45600, fadeIn: { lengthSamples: 2400, curve: "equal-gain" } }),
    ],
    crossfades: [
      crossfade({
        startSample: 21600,
        endSample: 24000,
        curve: "equal-gain",
      }),
    ],
  });
  assert.equal(result.status, "pass");
});

test("크로스페이드가 겹침 구간 밖이면 겹침_범위_밖 오류", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", startSample: 0, endSample: 1000 }),
      clip({ id: "clip-b", startSample: 2000, endSample: 3000 }),
    ],
    crossfades: [
      crossfade({ startSample: 500, endSample: 1500 }),
    ],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.OVERLAP_OUT_OF_RANGE));
});

test("크로스페이드가 겹침 구간을 부분적으로 벗어나면 오류", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", startSample: 0, endSample: 1000 }),
      clip({ id: "clip-b", startSample: 800, endSample: 2000 }),
    ],
    crossfades: [
      crossfade({ startSample: 700, endSample: 1000 }),
    ],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.OVERLAP_OUT_OF_RANGE));
});

test("겹침 구간 경계와 정확히 일치하는 크로스페이드는 통과한다", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", startSample: 0, endSample: 1000 }),
      clip({ id: "clip-b", startSample: 800, endSample: 2000 }),
    ],
    crossfades: [
      crossfade({ startSample: 800, endSample: 1000 }),
    ],
  });
  assert.equal(result.status, "pass");
});

test("크로스페이드가 참조하는 클립이 없으면 참조_클립_없음 오류", () => {
  const result = validateMontage({
    clips: [clip({ id: "clip-a" })],
    crossfades: [crossfade({ toClipId: "missing" })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.UNKNOWN_CLIP));
});

test("크로스페이드 경계가 비정수이면 경계_비정수 오류", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", startSample: 0, endSample: 4800 }),
      clip({ id: "clip-b", startSample: 2400, endSample: 7200 }),
    ],
    crossfades: [crossfade({ startSample: 2400.5, endSample: 4800 })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.BOUNDARY_NON_INTEGER));
});

test("크로스페이드 경계가 음수이면 경계_음수 오류", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", startSample: 0, endSample: 4800 }),
      clip({ id: "clip-b", startSample: 0, endSample: 4800 }),
    ],
    crossfades: [crossfade({ startSample: -10, endSample: 1000 })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.BOUNDARY_NEGATIVE));
});

test("크로스페이드 길이가 0이면 경계_범위_오류", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", startSample: 0, endSample: 4800 }),
      clip({ id: "clip-b", startSample: 0, endSample: 4800 }),
    ],
    crossfades: [crossfade({ startSample: 2400, endSample: 2400 })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.BOUNDARY_RANGE));
});

test("equal-power 크로스페이드 합 제곱합 오차를 검출한다", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", startSample: 0, endSample: 4800 }),
      clip({ id: "clip-b", startSample: 2400, endSample: 7200 }),
    ],
    crossfades: [
      crossfade({
        startSample: 2400,
        endSample: 4800,
        curve: "equal-power",
        outPoints: [
          { t: 0, gain: 1 },
          { t: 1, gain: 0 },
        ],
        inPoints: [
          { t: 0, gain: 0 },
          { t: 1, gain: 1 },
        ],
      }),
    ],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.EQUAL_POWER_SUM_ERROR));
});

test("equal-gain 크로스페이드 합 오차를 검출한다", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", startSample: 0, endSample: 4800 }),
      clip({ id: "clip-b", startSample: 2400, endSample: 7200 }),
    ],
    crossfades: [
      crossfade({
        startSample: 2400,
        endSample: 4800,
        curve: "equal-gain",
        outPoints: [
          { t: 0, gain: 1 },
          { t: 0.5, gain: Math.SQRT1_2 },
          { t: 1, gain: 0 },
        ],
        inPoints: [
          { t: 0, gain: 0 },
          { t: 0.5, gain: Math.SQRT1_2 },
          { t: 1, gain: 1 },
        ],
      }),
    ],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.EQUAL_GAIN_SUM_ERROR));
});

test("허용오차를 조정하면 합 오차 판정이 바뀐다", () => {
  const input = {
    clips: [
      clip({ id: "clip-a", startSample: 0, endSample: 4800 }),
      clip({ id: "clip-b", startSample: 2400, endSample: 7200 }),
    ],
    crossfades: [
      crossfade({
        startSample: 2400,
        endSample: 4800,
        curve: "equal-power",
        outPoints: [
          { t: 0, gain: 1 },
          { t: 1, gain: 0 },
        ],
        inPoints: [
          { t: 0, gain: 0 },
          { t: 1, gain: 1 },
        ],
      }),
    ],
  };
  const strict = validateMontage(input, { tolerance: 0.01 });
  const loose = validateMontage(input, { tolerance: 0.6 });
  assert.equal(strict.status, "error");
  assert.equal(loose.status, "pass");
});

test("다른 트랙 크로스페이드는 트랙_불일치 경고", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", track: "A", endSample: 4800 }),
      clip({ id: "clip-b", track: "B", startSample: 2400, endSample: 7200 }),
    ],
    crossfades: [crossfade({ startSample: 2400, endSample: 4800 })],
  });
  assert.equal(result.status, "warning");
  assert.ok(codes(result, "warning").includes(REASON_CODES.TRACK_MISMATCH));
});

test("같은 클립을 두 번 참조하는 크로스페이드는 동일_클립_크로스페이드 경고", () => {
  const result = validateMontage({
    clips: [clip({ id: "clip-a", startSample: 0, endSample: 4800 })],
    crossfades: [
      crossfade({
        fromClipId: "clip-a",
        toClipId: "clip-a",
        startSample: 1000,
        endSample: 2000,
      }),
    ],
  });
  assert.equal(result.status, "warning");
  assert.ok(codes(result, "warning").includes(REASON_CODES.SAME_CLIP_CROSSFADE));
});

test("중복 크로스페이드 ID는 크로스페이드_중복 오류", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", startSample: 0, endSample: 4800 }),
      clip({ id: "clip-b", startSample: 2400, endSample: 7200 }),
    ],
    crossfades: [
      crossfade({ startSample: 2400, endSample: 4800 }),
      crossfade({ startSample: 2400, endSample: 4800 }),
    ],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.DUPLICATE_CROSSFADE_ID));
});

test("크로스페이드 ID 누락은 식별자_누락 오류", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "clip-a", startSample: 0, endSample: 4800 }),
      clip({ id: "clip-b", startSample: 2400, endSample: 7200 }),
    ],
    crossfades: [crossfade({ id: "", startSample: 2400, endSample: 4800 })],
  });
  assert.ok(codes(result, "error").includes(REASON_CODES.MISSING_ID));
});

test("클립이 비어 있으면 클립_없음 오류", () => {
  const result = validateMontage({ clips: [], crossfades: [] });
  assert.equal(result.status, "error");
  assert.ok(codes(result, "error").includes(REASON_CODES.NO_CLIPS));
});

test("입력이 객체가 아니면 입력_형식_오류", () => {
  const result = validateMontage(null);
  assert.equal(result.status, "error");
  assert.ok(codes(result, "error").includes(REASON_CODES.INPUT_SHAPE));
});

test("clips 필드가 배열이 아니면 입력_형식_오류", () => {
  const result = validateMontage({ clips: {} });
  assert.ok(codes(result, "error").includes(REASON_CODES.INPUT_SHAPE));
});

test("옵션 기본값과 허용오차 병합이 올바르다", () => {
  const defaults = normalizeOptions();
  assert.deepEqual(defaults.tolerance, DEFAULT_OPTIONS.tolerance);
  assert.equal(defaults.curveSamples, 256);

  const merged = normalizeOptions({ tolerance: { equalPower: 0.05 } });
  assert.equal(merged.tolerance.equalPower, 0.05);
  assert.equal(merged.tolerance.equalGain, 0.01);

  const scalar = normalizeOptions({ tolerance: 0.2 });
  assert.deepEqual(scalar.tolerance, { equalPower: 0.2, equalGain: 0.2 });

  const invalid = normalizeOptions({ tolerance: -1, curveSamples: 1 });
  assert.deepEqual(invalid.tolerance, DEFAULT_OPTIONS.tolerance);
  assert.equal(invalid.curveSamples, 256);
});

test("결과 요약 집계가 오류/경고/통과를 정확히 센다", () => {
  const result = validateMontage({
    clips: [
      clip({ id: "ok", track: "A", startSample: 0, endSample: 4800 }),
      clip({
        id: "bad",
        track: "A",
        startSample: 4800,
        endSample: 5800,
        fadeIn: { lengthSamples: 2000, curve: "linear" },
      }),
      clip({ id: "warn", track: "", startSample: 5800, endSample: 10600 }),
    ],
  });
  assert.equal(result.summary.errors, 1);
  assert.equal(result.summary.warnings, 1);
  assert.equal(result.summary.passes, 1);
  assert.equal(result.summary.clipCount, 3);
  assert.equal(result.status, "error");
});
