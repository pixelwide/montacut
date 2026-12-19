import test from "node:test";
import assert from "node:assert/strict";
import * as oa from "../../src/modules/monta-prep-textoverlay/scripts/text-overlay/overlay-anim.mjs";
import * as api from "../../src/modules/monta-prep-textoverlay/scripts/text-overlay/index.mjs";

const { Rational, ValueError } = oa;

function anim(kind = "none", durationMs = 0) {
  return { kind, durationMs };
}

function ov({
  id = "ov-1",
  startMs = 0,
  endMs = 1000,
  zIndex = 0,
  entrance = anim(),
  exit = anim(),
  minDisplayMs = null,
  text = "synthetic",
} = {}) {
  return {
    id,
    startMs,
    endMs,
    zIndex,
    entrance,
    exit,
    minDisplayMs,
    text,
  };
}

function makeClip(id = "clip-1", startMs = 0, endMs = 2000) {
  return { id, startMs, endMs };
}

const CLIP = makeClip();

function frac(num, den = 1n) {
  return new Rational(BigInt(num), BigInt(den));
}

function assertRational(actual, num, den = 1n, message) {
  assert.ok(actual instanceof Rational, message ?? "expected Rational");
  assert.ok(
    actual.equals(frac(num, den)),
    message ?? `expected ${num}/${den}, got ${actual.toString()}`,
  );
}

// --- 원본 TestValidAndBoundary 대응 ---

test("valid aligned overlays pass", () => {
  const overlays = [
    ov({
      id: "a",
      startMs: 0,
      endMs: 1000,
      zIndex: 0,
      entrance: anim("fade", 300),
      exit: anim("slide", 300),
    }),
    ov({
      id: "b",
      startMs: 1000,
      endMs: 2000,
      zIndex: 0,
      entrance: anim("typing", 300),
    }),
  ];
  const report = oa.checkOverlays(overlays, CLIP);
  assert.equal(report.ok, true);
  assert.deepEqual(report.issues, []);
  assert.deepEqual(report.codes(), []);
});

test("clip boundary exact fill and exact animation fit", () => {
  const overlay = ov({
    id: "a",
    startMs: 0,
    endMs: 1000,
    entrance: anim("slide", 500),
    exit: anim("fade", 500),
  });
  const clip = makeClip("c", 0, 1000);
  const report = oa.checkOverlays([overlay], clip);
  assert.equal(report.ok, true, JSON.stringify(report.toDict()));
});

test("touching intervals same z are not conflict", () => {
  const overlays = [
    ov({ id: "a", startMs: 0, endMs: 1000, zIndex: 1 }),
    ov({ id: "b", startMs: 1000, endMs: 2000, zIndex: 1 }),
  ];
  const report = oa.checkOverlays(overlays, CLIP);
  assert.equal(report.ok, true);
  assert.ok(!report.codes().includes(oa.Z_ORDER_CONFLICT));
});

test("different z overlap allowed", () => {
  const overlays = [
    ov({ id: "a", startMs: 0, endMs: 1000, zIndex: 1 }),
    ov({ id: "b", startMs: 500, endMs: 1500, zIndex: 2 }),
  ];
  const report = oa.checkOverlays(overlays, CLIP);
  assert.equal(report.ok, true);
  assert.ok(!report.codes().includes(oa.Z_ORDER_CONFLICT));
});

// --- 원본 TestDomainRules 대응 ---

test("overlay outside clip", () => {
  const clip = makeClip("c", 500, 1500);
  const report = oa.checkOverlays(
    [
      ov({ id: "a", startMs: 0, endMs: 1000 }),
      ov({ id: "b", startMs: 1000, endMs: 1600 }),
    ],
    clip,
  );
  const outside = report.issues.filter((i) => i.code === oa.OUTSIDE_CLIP);
  assert.deepEqual(
    new Set(outside.map((i) => i.overlayId)),
    new Set(["a", "b"]),
  );
  assert.equal(report.ok, false);
});

test("invalid overlay range", () => {
  const report = oa.checkOverlays(
    [
      ov({ id: "zero", startMs: 1000, endMs: 1000 }),
      ov({ id: "neg", startMs: -100, endMs: 500 }),
    ],
    CLIP,
  );
  const codes = report.codes(oa.ERROR);
  assert.equal(codes.filter((c) => c === oa.INVALID_RANGE).length, 2);
  assert.equal(report.ok, false);
});

test("invalid clip reports range error only", () => {
  const clip = makeClip("bad", 1000, 500);
  const report = oa.checkOverlays([ov({ id: "a", startMs: 0, endMs: 1000 })], clip);
  const rangeIssues = report.issues.filter((i) => i.code === oa.INVALID_RANGE);
  assert.equal(rangeIssues.length, 1);
  assert.equal(rangeIssues[0].overlayId, null);
  assert.equal(rangeIssues[0].relatedId, "bad");
  assert.ok(!report.codes().includes(oa.OUTSIDE_CLIP));
});

test("animation overflow", () => {
  const overlay = ov({
    id: "a",
    startMs: 0,
    endMs: 1000,
    entrance: anim("slide", 600),
    exit: anim("fade", 500),
  });
  const report = oa.checkOverlays([overlay], CLIP);
  assert.ok(report.codes(oa.ERROR).includes(oa.ANIM_OVERFLOW));
});

test("min display default and override", () => {
  const report = oa.checkOverlays([ov({ id: "short", startMs: 0, endMs: 400 })], CLIP);
  assert.ok(report.codes(oa.ERROR).includes(oa.MIN_DISPLAY));

  const reportOk = oa.checkOverlays(
    [ov({ id: "short", startMs: 0, endMs: 400, minDisplayMs: 400 })],
    CLIP,
  );
  assert.equal(reportOk.ok, true, JSON.stringify(reportOk.toDict()));

  const reportFail = oa.checkOverlays(
    [ov({ id: "short", startMs: 0, endMs: 400, minDisplayMs: 450 })],
    CLIP,
  );
  assert.ok(reportFail.codes(oa.ERROR).includes(oa.MIN_DISPLAY));
});

test("z order conflict", () => {
  const overlays = [
    ov({ id: "a", startMs: 0, endMs: 1000, zIndex: 1 }),
    ov({ id: "b", startMs: 500, endMs: 1500, zIndex: 1 }),
  ];
  const report = oa.checkOverlays(overlays, CLIP);
  const conflicts = report.issues.filter((i) => i.code === oa.Z_ORDER_CONFLICT);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].overlayId, "a");
  assert.equal(conflicts[0].relatedId, "b");
  assert.equal(report.ok, false);
});

test("invalid animations", () => {
  const report = oa.checkOverlays(
    [
      ov({ id: "typing-exit", startMs: 0, endMs: 1000, exit: anim("typing", 200) }),
      ov({
        id: "unknown-kind",
        startMs: 0,
        endMs: 1000,
        entrance: anim("bounce", 200),
      }),
      ov({ id: "zero-fade", startMs: 0, endMs: 1000, entrance: anim("fade", 0) }),
      ov({
        id: "none-with-duration",
        startMs: 0,
        endMs: 1000,
        entrance: anim("none", 100),
      }),
    ],
    CLIP,
  );
  const codes = report.codes(oa.ERROR);
  assert.ok(codes.includes(oa.TYPING_EXIT));
  assert.ok(codes.filter((c) => c === oa.INVALID_ANIMATION).length >= 3);
  assert.equal(report.ok, false);
});

test("duplicate id", () => {
  const overlays = [
    ov({ id: "dup", startMs: 0, endMs: 1000 }),
    ov({ id: "dup", startMs: 1000, endMs: 2000 }),
  ];
  const report = oa.checkOverlays(overlays, CLIP);
  assert.ok(report.codes(oa.ERROR).includes(oa.DUPLICATE_ID));
  assert.ok(!report.codes().includes(oa.Z_ORDER_CONFLICT));
});

// --- 원본 TestFrameAlignment 대응 ---

test("misaligned times warn only", () => {
  const report = oa.checkOverlays([ov({ id: "a", startMs: 10, endMs: 1010 })], CLIP);
  assert.equal(report.ok, true, JSON.stringify(report.toDict()));
  assert.deepEqual(report.codes(oa.ERROR), []);
  assert.ok(report.codes(oa.WARNING).includes(oa.FRAME_MISALIGNED));
});

test("frame rounding collapse", () => {
  const report = oa.checkOverlays(
    [ov({ id: "a", startMs: 100, endMs: 110, minDisplayMs: 0 })],
    CLIP,
  );
  assert.ok(report.codes(oa.ERROR).includes(oa.FRAME_COLLAPSE));
});

test("frame rounding animation overflow", () => {
  // 24fps(프레임 125/3 ms)에서 각 애니메이션이 12.5프레임이면
  // 반올림 시 13+13=26프레임 > 표시 구간 25프레임이 된다.
  const cfg = { fps: 24 };
  const overlay = ov({
    id: "a",
    startMs: 0,
    endMs: frac(3175, 3), // 25.4프레임
    entrance: anim("fade", frac(3125, 6)), // 12.5프레임
    exit: anim("fade", frac(3125, 6)),
  });
  const report = oa.checkOverlays([overlay], CLIP, cfg);
  assert.ok(report.codes(oa.ERROR).includes(oa.FRAME_ANIM_OVERFLOW));
  assert.ok(report.codes(oa.WARNING).includes(oa.FRAME_MISALIGNED));
});

test("frame rounding min display breach", () => {
  const cfg = { fps: 30 };
  const overlay = ov({ id: "a", startMs: 0, endMs: 515, minDisplayMs: 510 });
  const report = oa.checkOverlays([overlay], CLIP, cfg);
  assert.ok(report.codes(oa.ERROR).includes(oa.FRAME_MIN_DISPLAY_BREACH));
  assert.ok(report.codes(oa.WARNING).includes(oa.FRAME_MISALIGNED));
});

test("ntsc fractional fps aligned", () => {
  const fps = frac(30000, 1001);
  const clip = makeClip("c", 0, 3003); // 90프레임
  const overlay = ov({
    id: "a",
    startMs: 0,
    endMs: 1001, // 30프레임
    entrance: anim("typing", frac(1001, 3)), // 10프레임
    exit: anim("fade", frac(1001, 3)),
  });
  const report = oa.checkOverlays([overlay], clip, { fps });
  assert.equal(report.ok, true, JSON.stringify(report.toDict()));
  assert.deepEqual(report.issues, []);
  assertRational(oa.frameMs(fps), 1001, 30);
  assert.equal(oa.roundFrameIndex(1001, fps), 30);
  assertRational(oa.snapMs(1001, fps), 1001, 1);
  assertRational(oa.toFrames(1001, fps), 30, 1);

  const misaligned = oa.checkOverlays(
    [ov({ id: "b", startMs: 0, endMs: 1000 })],
    clip,
    { fps },
  );
  assert.ok(misaligned.codes(oa.WARNING).includes(oa.FRAME_MISALIGNED));
});

// --- 원본 TestHelpersAndErrors 대응 ---

test("snap helpers", () => {
  assertRational(oa.frameMs(30), 100, 3);
  assertRational(oa.toFrames(1000, 30), 30, 1);
  // 0.5프레임은 half-up으로 1프레임
  assert.equal(oa.roundFrameIndex(frac(50, 3), 30), 1);
  assertRational(oa.snapMs(1, 30), 0, 1);
  assertRational(oa.snapMs(20, 30, "floor"), 0, 1);
  assertRational(oa.snapMs(20, 30, "ceil"), 100, 3);
  assert.throws(() => oa.snapMs(20, 30, "bogus"), ValueError);
});

test("invalid inputs raise ValueError", () => {
  assert.throws(
    () => oa.checkOverlays([ov()], CLIP, { fps: 0 }),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov()], CLIP, { fps: "30" }),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov()], CLIP, { fps: Number.NaN }),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov({ startMs: "abc" })], CLIP),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov({ zIndex: true })], CLIP),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov({ zIndex: "1" })], CLIP),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov({ id: "" })], CLIP),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov({ minDisplayMs: -1 })], CLIP),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov()], makeClip("", 0, 1000)),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov({ entrance: "fade" })], CLIP),
    ValueError,
  );
});

test("report dict and severity split", () => {
  const report = oa.checkOverlays(
    [ov({ id: "breach", startMs: 0, endMs: 515, minDisplayMs: 510 })],
    CLIP,
  );
  assert.equal(report.ok, false);
  assert.equal(report.errors.length, 1);
  assert.equal(report.warnings.length, 1);
  const data = report.toDict();
  assert.equal(data.ok, false);
  assert.equal(data.issueCount, 2);
  assert.equal(data.errorCount, 1);
  assert.equal(data.warningCount, 1);
  assert.equal(data.issues.length, 2);
  assert.deepEqual(
    Object.keys(data.issues[0]).sort(),
    ["code", "message", "overlayId", "relatedId", "severity"].sort(),
  );
  assert.equal(data.fps, "30");
  assert.equal(data.frameMs, 100 / 3);
});

// --- 경계·오류 보강 ---

test("exact rational parsing from JS numbers and bigints", () => {
  assertRational(Rational.from(0.1), 1, 10);
  assertRational(Rational.from(0.3), 3, 10);
  assertRational(Rational.from(1e-7), 1, 10_000_000);
  assertRational(Rational.from(1e21), 10n ** 21n, 1n);
  assertRational(Rational.from(123n), 123, 1);
  assertRational(oa.toFrames(0.1, 30), 3, 1000);
  // 0.1 + 0.2 를 float 로 계산한 0.30000000000000004 와 구분된다.
  assert.ok(!Rational.from(0.1).add(Rational.from(0.2)).equals(Rational.from(0.30000000000000004)));
  assert.ok(Rational.from(0.1).add(Rational.from(0.2)).equals(frac(3, 10)));
  assertRational(Rational.from(-0), 0, 1);
});

test("helper fps validation and negative snapping boundaries", () => {
  assert.throws(() => oa.frameMs(0), ValueError);
  assert.throws(() => oa.frameMs(-30), ValueError);
  assert.throws(() => oa.frameMs(true), ValueError);
  assert.throws(() => oa.frameMs(Number.POSITIVE_INFINITY), ValueError);
  assert.throws(() => oa.toFrames(1000, 0), ValueError);
  assert.throws(() => oa.toFrames(1000, -30), ValueError);
  assert.throws(() => oa.roundFrameIndex(1000, 0), ValueError);
  assert.throws(() => oa.toFrames(1000, "30"), ValueError);

  assert.equal(oa.roundFrameIndex(frac(-50, 3), 30), 0); // -0.5 -> 0 (half-up)
  assertRational(oa.snapMs(-20, 30, "floor"), -100, 3);
  assertRational(oa.snapMs(-20, 30, "ceil"), 0, 1);
  assertRational(oa.snapMs(-20, 30), -100, 3);
});

test("type and non-finite validation for config, clip, overlays, animation", () => {
  assert.throws(() => oa.checkOverlays([ov()], CLIP, []), ValueError);
  assert.throws(() => oa.checkOverlays([ov()], CLIP, "cfg"), ValueError);
  assert.throws(() => oa.checkOverlays([ov()], null), ValueError);
  assert.throws(() => oa.checkOverlays([ov()], []), ValueError);
  assert.throws(() => oa.checkOverlays("not-array", CLIP), ValueError);
  assert.throws(() => oa.checkOverlays([null], CLIP), ValueError);
  assert.throws(() => oa.checkOverlays([ov({ entrance: null })], CLIP), ValueError);
  assert.throws(
    () => oa.checkOverlays([ov({ entrance: { kind: 1 } })], CLIP),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov()], CLIP, { frameToleranceMs: -0.001 }),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov()], CLIP, { defaultMinDisplayMs: -1 }),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov()], CLIP, { fps: Number.POSITIVE_INFINITY }),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov({ startMs: Number.NaN })], CLIP),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov({ endMs: Number.NEGATIVE_INFINITY })], CLIP),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov({ zIndex: 1.5 })], CLIP),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov({ zIndex: null })], CLIP),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov({ id: 123 })], CLIP),
    ValueError,
  );
  assert.throws(
    () => oa.checkOverlays([ov()], makeClip("c", Number.NaN, 1000)),
    ValueError,
  );
});

test("missing config fields use defaults; null config also defaults", () => {
  const a = oa.checkOverlays([ov()], CLIP);
  const b = oa.checkOverlays([ov()], CLIP, {});
  const c = oa.checkOverlays([ov()], CLIP, null);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(c.ok, true);
  assertRational(a.frameMs, 100, 3);
});

test("frame tolerance boundary is strict greater-than", () => {
  const atTolerance = oa.checkOverlays(
    [ov({ id: "a", startMs: 0.001, endMs: 1000 })],
    CLIP,
  );
  assert.equal(atTolerance.ok, true);
  assert.ok(!atTolerance.codes(oa.WARNING).includes(oa.FRAME_MISALIGNED));

  const overTolerance = oa.checkOverlays(
    [ov({ id: "a", startMs: 0.0011, endMs: 1000 })],
    CLIP,
  );
  assert.ok(overTolerance.codes(oa.WARNING).includes(oa.FRAME_MISALIGNED));

  const zeroToleranceAligned = oa.checkOverlays(
    [ov({ id: "a", startMs: 0, endMs: 1000 })],
    CLIP,
    { frameToleranceMs: 0 },
  );
  assert.equal(zeroToleranceAligned.ok, true);
  assert.deepEqual(zeroToleranceAligned.issues, []);

  const zeroToleranceMisaligned = oa.checkOverlays(
    [ov({ id: "a", startMs: 1, endMs: 1000 })],
    CLIP,
    { frameToleranceMs: 0 },
  );
  assert.ok(zeroToleranceMisaligned.codes(oa.WARNING).includes(oa.FRAME_MISALIGNED));
});

test("frame boundary escape at both clip edges", () => {
  // clip start 20ms -> 0.6프레임 -> 1프레임(33.333ms)으로 스냅
  const clip = makeClip("c", 20, 1000);
  const startEscape = oa.checkOverlays(
    [ov({ id: "a", startMs: 0, endMs: 1000 })],
    clip,
  );
  assert.ok(startEscape.codes(oa.ERROR).includes(oa.OUTSIDE_CLIP));
  assert.ok(startEscape.codes(oa.ERROR).includes(oa.FRAME_BOUNDARY_ESCAPE));

  // clip end 980ms -> 29프레임(966.667ms)으로 스냅
  const clipEnd = makeClip("c", 0, 980);
  const endEscape = oa.checkOverlays(
    [ov({ id: "a", startMs: 0, endMs: 1000 })],
    clipEnd,
  );
  assert.ok(endEscape.codes(oa.ERROR).includes(oa.OUTSIDE_CLIP));
  assert.ok(endEscape.codes(oa.ERROR).includes(oa.FRAME_BOUNDARY_ESCAPE));
});

test("empty overlays pass and invalid clip still reports once", () => {
  const ok = oa.checkOverlays([], CLIP);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.issues, []);

  const badClip = oa.checkOverlays([], makeClip("bad", 100, 100));
  assert.equal(badClip.ok, false);
  assert.equal(badClip.issues.length, 1);
  assert.equal(badClip.issues[0].code, oa.INVALID_RANGE);
  assert.equal(badClip.issues[0].overlayId, null);
  assert.equal(badClip.issues[0].relatedId, "bad");
});

test("z-order: invalid ranges excluded, duplicate overlapping reports both", () => {
  const invalidExcluded = oa.checkOverlays(
    [
      ov({ id: "a", startMs: 500, endMs: 500, zIndex: 1 }),
      ov({ id: "b", startMs: 0, endMs: 1000, zIndex: 1 }),
    ],
    CLIP,
  );
  assert.ok(!invalidExcluded.codes().includes(oa.Z_ORDER_CONFLICT));
  assert.ok(invalidExcluded.codes().includes(oa.INVALID_RANGE));

  const dupOverlap = oa.checkOverlays(
    [
      ov({ id: "dup", startMs: 0, endMs: 1000, zIndex: 1 }),
      ov({ id: "dup", startMs: 500, endMs: 1500, zIndex: 1 }),
    ],
    CLIP,
  );
  assert.ok(dupOverlap.codes().includes(oa.DUPLICATE_ID));
  assert.ok(dupOverlap.codes().includes(oa.Z_ORDER_CONFLICT));

  const triple = oa.checkOverlays(
    [
      ov({ id: "a", startMs: 0, endMs: 1000, zIndex: 3 }),
      ov({ id: "b", startMs: 0, endMs: 1000, zIndex: 3 }),
      ov({ id: "c", startMs: 0, endMs: 1000, zIndex: 3 }),
    ],
    CLIP,
  );
  assert.equal(
    triple.codes().filter((c) => c === oa.Z_ORDER_CONFLICT).length,
    3,
  );
});

test("animation defaults, missing durations, and invalid duration edges", () => {
  const defaultsPass = oa.checkOverlays(
    [
      {
        id: "a",
        startMs: 0,
        endMs: 1000,
        zIndex: 0,
        minDisplayMs: null,
      },
    ],
    CLIP,
  );
  assert.equal(defaultsPass.ok, true);
  assert.deepEqual(defaultsPass.issues, []);

  const missingDuration = oa.checkOverlays(
    [ov({ id: "a", entrance: { kind: "fade" } })],
    CLIP,
  );
  assert.ok(missingDuration.codes().includes(oa.INVALID_ANIMATION));

  const undefinedKindWithDuration = oa.checkOverlays(
    [ov({ id: "a", entrance: { durationMs: 100 } })],
    CLIP,
  );
  assert.ok(undefinedKindWithDuration.codes().includes(oa.INVALID_ANIMATION));

  const negativeDuration = oa.checkOverlays(
    [ov({ id: "a", entrance: anim("slide", -100) })],
    CLIP,
  );
  assert.ok(negativeDuration.codes().includes(oa.INVALID_ANIMATION));
  // 원본과 동일하게 음수 duration 은 0으로 클램프되어 프레임 정렬 검사에 쓰인다.
  assert.deepEqual(negativeDuration.codes(oa.WARNING), []);

  const typingExitZero = oa.checkOverlays(
    [ov({ id: "a", exit: anim("typing", 0) })],
    CLIP,
  );
  assert.ok(typingExitZero.codes().includes(oa.TYPING_EXIT));
  assert.ok(typingExitZero.codes().includes(oa.INVALID_ANIMATION));
});

test("invalid range still checks duplicate id and animations, skips frame checks", () => {
  const report = oa.checkOverlays(
    [
      ov({ id: "dup", startMs: 100, endMs: 100, entrance: anim("bounce", 100) }),
      ov({ id: "dup", startMs: 0, endMs: 1000 }),
    ],
    CLIP,
  );
  const codes = report.codes();
  assert.ok(codes.includes(oa.INVALID_RANGE));
  assert.ok(codes.includes(oa.DUPLICATE_ID));
  assert.ok(codes.includes(oa.INVALID_ANIMATION));
  assert.equal(codes.filter((c) => c === oa.INVALID_RANGE).length, 1);
});

test("minDisplayMs null falls back, config default applies, 0 allowed", () => {
  const report = oa.checkOverlays(
    [
      ov({ id: "a", startMs: 0, endMs: 400, minDisplayMs: null }),
      ov({ id: "b", startMs: 400, endMs: 800, minDisplayMs: 0 }),
    ],
    CLIP,
  );
  const minIssues = report.issues.filter((i) => i.code === oa.MIN_DISPLAY);
  assert.deepEqual(minIssues.map((i) => i.overlayId), ["a"]);

  const configured = oa.checkOverlays(
    [ov({ id: "a", startMs: 0, endMs: 900 })],
    CLIP,
    { defaultMinDisplayMs: 1000 },
  );
  assert.ok(configured.codes().includes(oa.MIN_DISPLAY));

  const configuredZero = oa.checkOverlays(
    [ov({ id: "a", startMs: 0, endMs: 300 })],
    CLIP,
    { defaultMinDisplayMs: 0 },
  );
  assert.equal(configuredZero.ok, true);
});

test("negative and bigint zIndex are accepted and compared consistently", () => {
  const negative = oa.checkOverlays(
    [
      ov({ id: "a", startMs: 0, endMs: 1000, zIndex: -1 }),
      ov({ id: "b", startMs: 500, endMs: 1500, zIndex: -1 }),
    ],
    CLIP,
  );
  assert.ok(negative.codes().includes(oa.Z_ORDER_CONFLICT));

  const bigint = oa.checkOverlays(
    [
      ov({ id: "a", startMs: 0, endMs: 1000, zIndex: 2n }),
      ov({ id: "b", startMs: 500, endMs: 1500, zIndex: 2 }),
    ],
    CLIP,
  );
  assert.ok(bigint.codes().includes(oa.Z_ORDER_CONFLICT));
});

test("issues are deterministically sorted and report dict exposes ntsc fps", () => {
  const report = oa.checkOverlays(
    [
      ov({ id: "b", startMs: 0, endMs: 300 }),
      ov({ id: "a", startMs: 0, endMs: 515, minDisplayMs: 510 }),
    ],
    CLIP,
  );
  const keys = report.issues.map((i) => [i.overlayId, i.code]);
  const sorted = [...keys].sort((x, y) => {
    if (x[0] < y[0]) return -1;
    if (x[0] > y[0]) return 1;
    if (x[1] < y[1]) return -1;
    if (x[1] > y[1]) return 1;
    return 0;
  });
  assert.deepEqual(keys, sorted);
  assert.equal(report.issues[0].overlayId, "a");

  const ntsc = oa.checkOverlays(
    [ov({ id: "a", startMs: 0, endMs: 1001 })],
    makeClip("c", 0, 3003),
    { fps: frac(30000, 1001) },
  );
  assert.equal(ntsc.toDict().fps, "30000/1001");
});

test("index.mjs re-exports public API", () => {
  for (const name of [
    "ANIMATION_KINDS",
    "ERROR",
    "WARNING",
    "INVALID_RANGE",
    "INVALID_ANIMATION",
    "TYPING_EXIT",
    "OUTSIDE_CLIP",
    "ANIM_OVERFLOW",
    "MIN_DISPLAY",
    "DUPLICATE_ID",
    "Z_ORDER_CONFLICT",
    "FRAME_MISALIGNED",
    "FRAME_BOUNDARY_ESCAPE",
    "FRAME_COLLAPSE",
    "FRAME_ANIM_OVERFLOW",
    "FRAME_MIN_DISPLAY_BREACH",
    "DEFAULT_CONFIG",
    "frameMs",
    "toFrames",
    "roundFrameIndex",
    "snapMs",
    "checkOverlays",
    "Issue",
    "Report",
    "Rational",
    "ValueError",
  ]) {
    assert.ok(name in api, `missing export: ${name}`);
  }
  assert.equal(api.checkOverlays, oa.checkOverlays);
  assert.equal(api.Rational, oa.Rational);
});
