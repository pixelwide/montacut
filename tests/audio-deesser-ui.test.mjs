import test from "node:test";
import assert from "node:assert/strict";
import {
  PARAM_LIMITS,
  PRESETS,
  applyPreset,
  computeTargetReductionDb,
  createDeesserState,
  deserializeParams,
  listPresets,
  normalizeParams,
  processBlock,
  processLevel,
  serializeParams,
  smoothingCoefficient,
  validateParams,
} from '../src/modules/audio-deesser-ui.mjs';

test("normalizeParams: 기본값 채움 및 범위 밖 클램프", () => {
  const defaults = normalizeParams();
  assert.deepEqual(defaults, {
    centerFrequencyHz: 6500,
    thresholdDb: -22,
    reductionDb: 6,
    attackMs: 5,
    releaseMs: 80,
  });
  const clamped = normalizeParams({
    centerFrequencyHz: 100,
    thresholdDb: 10,
    reductionDb: 99,
    attackMs: 0,
    releaseMs: 5000,
  });
  assert.equal(clamped.centerFrequencyHz, PARAM_LIMITS.centerFrequencyHz.min);
  assert.equal(clamped.thresholdDb, PARAM_LIMITS.thresholdDb.max);
  assert.equal(clamped.reductionDb, PARAM_LIMITS.reductionDb.max);
  assert.equal(clamped.attackMs, PARAM_LIMITS.attackMs.min);
  assert.equal(clamped.releaseMs, PARAM_LIMITS.releaseMs.max);
});

test("normalizeParams: NaN/문자열은 기본값 또는 base 값 사용", () => {
  const base = normalizeParams({ thresholdDb: -30, releaseMs: 200 });
  const out = normalizeParams({ thresholdDb: "bad", releaseMs: NaN, reductionDb: 10 }, base);
  assert.equal(out.thresholdDb, -30);
  assert.equal(out.releaseMs, 200);
  assert.equal(out.reductionDb, 10);
});

test("validateParams: 정상/범위 밖/비객체", () => {
  assert.equal(validateParams(normalizeParams()).ok, true);
  const bad = validateParams({ ...normalizeParams(), reductionDb: 25, attackMs: -1 });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 2);
  assert.equal(validateParams(null).ok, false);
});

test("프리셋 적용 및 잘못된 이름 처리", () => {
  assert.deepEqual(listPresets(), Object.keys(PRESETS));
  assert.deepEqual(applyPreset("vocal"), { ...PRESETS.vocal });
  assert.equal(applyPreset("hard").reductionDb, 12);
  assert.throws(() => applyPreset("nope"), RangeError);
  assert.throws(() => applyPreset("__proto__"), RangeError);
});

test("직렬화 왕복 및 잘못된 입력", () => {
  const params = applyPreset("podcast");
  assert.deepEqual(deserializeParams(serializeParams(params)), params);
  assert.equal(deserializeParams(JSON.stringify({ reductionDb: 999 })).reductionDb, 20);
  assert.throws(() => deserializeParams("{oops"), TypeError);
  assert.throws(() => deserializeParams("[]"), TypeError);
});

test("computeTargetReductionDb: 임계값 이하 0, 초과 시 비례 후 상한", () => {
  const p = normalizeParams({ thresholdDb: -20, reductionDb: 10 });
  assert.equal(computeTargetReductionDb(-25, p), 0);
  assert.equal(computeTargetReductionDb(-20, p), 0);
  assert.equal(computeTargetReductionDb(-10, p), 5);
  assert.equal(computeTargetReductionDb(0, p), 10);
  assert.equal(computeTargetReductionDb(40, p), 10);
  assert.equal(computeTargetReductionDb(NaN, p), 0);
});

test("smoothingCoefficient: 어택이 릴리스보다 빠르고 0ms는 즉시", () => {
  const attack = smoothingCoefficient(5, 48000);
  const release = smoothingCoefficient(80, 48000);
  assert.ok(attack > 0 && attack < 1);
  assert.ok(attack < release && release < 1);
  assert.equal(smoothingCoefficient(0, 48000), 0);
  assert.equal(smoothingCoefficient(-5, 48000), 0);
});

test("processLevel: 어택/릴리스 스무딩과 상한 클램프", () => {
  const state = createDeesserState({ thresholdDb: -30, reductionDb: 10, attackMs: 5, releaseMs: 80 }, 48000);
  const first = processLevel(state, 0);
  assert.equal(first.targetDb, 10);
  assert.ok(first.reductionDb > 0 && first.reductionDb < 10);
  const second = processLevel(first.state, 0);
  assert.ok(second.reductionDb > first.reductionDb);
  const release = processLevel(second.state, -60);
  assert.equal(release.targetDb, 0);
  assert.ok(release.reductionDb < second.reductionDb && release.reductionDb > 0);
  assert.equal(state.reductionDb, 0, "원본 상태 불변");
});

test("processBlock: 배열 처리와 상태 이어받기", () => {
  const state = createDeesserState({ thresholdDb: -30, reductionDb: 10, attackMs: 5, releaseMs: 80 });
  const block = processBlock(state, [-60, -60, 0, 0]);
  assert.equal(block.reductionDb.length, 4);
  assert.equal(block.reductionDb[0], 0);
  assert.ok(block.reductionDb[2] > 0);
  const continued = processBlock(block.state, [0]);
  assert.ok(continued.reductionDb[0] > block.reductionDb[3]);
  assert.equal(processBlock(state, null).reductionDb.length, 0);
});
