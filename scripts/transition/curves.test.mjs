import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeCurveShape,
  clamp01,
  crossfadeGains,
  curveValue,
  defaultCrossfadePair,
  evaluateCrossfadeSum,
  interpolatePoints,
  normalizePoints,
  smoothstep,
} from "./curves.mjs";

test("linear 페이드인은 0에서 1까지 선형 증가한다", () => {
  assert.equal(curveValue("linear", 0, "in"), 0);
  assert.equal(curveValue("linear", 0.25, "in"), 0.25);
  assert.equal(curveValue("linear", 0.5, "in"), 0.5);
  assert.equal(curveValue("linear", 1, "in"), 1);
});

test("linear 페이드아웃은 1에서 0까지 선형 감소한다", () => {
  assert.equal(curveValue("linear", 0, "out"), 1);
  assert.equal(curveValue("linear", 0.25, "out"), 0.75);
  assert.equal(curveValue("linear", 1, "out"), 0);
});

test("equal-power 페이드인/아웃은 sin/cos 곡선을 따른다", () => {
  assert.ok(Math.abs(curveValue("equal-power", 0, "in") - 0) < 1e-12);
  assert.ok(Math.abs(curveValue("equal-power", 0.5, "in") - Math.SQRT1_2) < 1e-12);
  assert.ok(Math.abs(curveValue("equal-power", 1, "in") - 1) < 1e-12);
  assert.ok(Math.abs(curveValue("equal-power", 0, "out") - 1) < 1e-12);
  assert.ok(Math.abs(curveValue("equal-power", 0.5, "out") - Math.SQRT1_2) < 1e-12);
  assert.ok(Math.abs(curveValue("equal-power", 1, "out") - 0) < 1e-12);
});

test("equal-gain 페이드인/아웃은 선형 램프와 같다", () => {
  for (const t of [0, 0.1, 0.5, 0.9, 1]) {
    assert.equal(curveValue("equal-gain", t, "in"), curveValue("linear", t, "in"));
    assert.equal(curveValue("equal-gain", t, "out"), curveValue("linear", t, "out"));
  }
});

test("s-curve는 중앙 대칭이며 단조 증가/감소한다", () => {
  assert.equal(smoothstep(0), 0);
  assert.equal(smoothstep(0.5), 0.5);
  assert.equal(smoothstep(1), 1);
  assert.equal(curveValue("s-curve", 0.5, "in"), 0.5);
  assert.equal(curveValue("s-curve", 0.5, "out"), 0.5);
  const shapeIn = analyzeCurveShape("s-curve", "in", null, 64);
  const shapeOut = analyzeCurveShape("s-curve", "out", null, 64);
  assert.equal(shapeIn.monotonic, true);
  assert.equal(shapeOut.monotonic, true);
  assert.equal(shapeIn.rangeOk, true);
  assert.equal(shapeOut.rangeOk, true);
});

test("equal-power 크로스페이드 쌍은 제곱합이 1이다", () => {
  for (let i = 0; i <= 20; i += 1) {
    const t = i / 20;
    const { out, in: incoming } = crossfadeGains("equal-power", t);
    assert.ok(Math.abs(out * out + incoming * incoming - 1) < 1e-12);
  }
});

test("equal-gain 크로스페이드 쌍은 합이 1이다", () => {
  for (let i = 0; i <= 20; i += 1) {
    const t = i / 20;
    const { out, in: incoming } = crossfadeGains("equal-gain", t);
    assert.ok(Math.abs(out + incoming - 1) < 1e-12);
  }
});

test("s-curve 크로스페이드 쌍은 합이 1이다", () => {
  for (let i = 0; i <= 20; i += 1) {
    const t = i / 20;
    const { out, in: incoming } = crossfadeGains("s-curve", t);
    assert.ok(Math.abs(out + incoming - 1) < 1e-12);
  }
});

test("curveValue는 t를 0~1로 클램프한다", () => {
  assert.equal(clamp01(-1), 0);
  assert.equal(clamp01(2), 1);
  assert.equal(curveValue("linear", -5, "in"), 0);
  assert.equal(curveValue("linear", 5, "in"), 1);
});

test("interpolatePoints는 점 사이를 선형 보간한다", () => {
  const points = [
    { t: 0, gain: 0 },
    { t: 0.5, gain: 0.25 },
    { t: 1, gain: 1 },
  ];
  assert.equal(interpolatePoints(points, 0.25), 0.125);
  assert.equal(interpolatePoints(points, 0.75), 0.625);
  assert.equal(interpolatePoints(points, 0), 0);
  assert.equal(interpolatePoints(points, 1), 1);
});

test("normalizePoints는 배열 쌍과 객체 점을 모두 지원한다", () => {
  const normalized = normalizePoints([[0, 0], { t: 1, gain: 1 }]);
  assert.deepEqual(normalized, [
    { t: 0, gain: 0 },
    { t: 1, gain: 1 },
  ]);
  assert.equal(normalizePoints(null), null);
});

test("analyzeCurveShape는 비단조 커스텀 곡선을 검출한다", () => {
  const points = [
    { t: 0, gain: 0 },
    { t: 0.25, gain: 0.6 },
    { t: 0.5, gain: 0.35 },
    { t: 1, gain: 1 },
  ];
  const shape = analyzeCurveShape("linear", "in", points, 64);
  assert.equal(shape.monotonic, false);
  assert.equal(shape.endpointsOk, true);
  assert.equal(shape.rangeOk, true);
});

test("evaluateCrossfadeSum은 equal-power 기본 곡선을 통과시킨다", () => {
  const result = evaluateCrossfadeSum("equal-power", null, null, 128, 0.01);
  assert.equal(result.ok, true);
  assert.equal(result.rule, "equal-power");
  assert.ok(result.maxDeviation < 1e-12);
});

test("evaluateCrossfadeSum은 선형 오버라이드에서 제곱합 오차를 검출한다", () => {
  const linearOut = [
    { t: 0, gain: 1 },
    { t: 1, gain: 0 },
  ];
  const linearIn = [
    { t: 0, gain: 0 },
    { t: 1, gain: 1 },
  ];
  const result = evaluateCrossfadeSum("equal-power", linearOut, linearIn, 129, 0.01);
  assert.equal(result.ok, false);
  assert.ok(Math.abs(result.maxDeviation - 0.5) < 1e-9);
  assert.ok(Math.abs(result.at - 0.5) < 1e-9);
});

test("알 수 없는 곡선 이름은 예외를 던진다", () => {
  assert.throws(() => curveValue("unknown", 0.5, "in"), /알 수 없는 페이드 곡선/);
  assert.throws(() => defaultCrossfadePair("unknown", 0.5), /알 수 없는 크로스페이드 곡선/);
});
