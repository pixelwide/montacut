import test from "node:test";
import assert from "node:assert/strict";
import { computeInvalidation, getTimelineBounds } from "./invalidation.mjs";

const fx = (id, type, extra = {}) => ({ id, type, enabled: true, bypass: false, params: {}, ...extra });

function basePlan(overrides = {}) {
  return {
    project: { width: 1920, height: 1080, proxy: false, timelineEnd: 10 },
    clips: [
      {
        id: "clip-1",
        start: 0,
        end: 5,
        effects: [
          fx("e1", "transform"),
          fx("e2", "colorCorrect"),
          fx("e3", "lut"),
          fx("e4", "sharpen"),
        ],
      },
      {
        id: "clip-2",
        start: 5,
        end: 10,
        effects: [fx("e1", "transform"), fx("e2", "lut")],
      },
    ],
    adjustmentLayers: [],
    change: { type: "none" },
    ...overrides,
  };
}

const hasReason = (result, code) => result.reasonCodes.includes(code);

test("타임라인 경계는 프로젝트와 클립/레이어에서 계산된다", () => {
  const bounds = getTimelineBounds({
    project: { timelineStart: 0, timelineEnd: 12 },
    clips: [{ start: 1, end: 6 }],
    adjustmentLayers: [{ start: -1, end: 15 }],
  });
  assert.deepEqual(bounds, { start: -1, end: 15 });
});

test("변경 없음은 변경없음으로 분류된다", () => {
  const result = computeInvalidation(basePlan());
  assert.equal(result.classification, "변경없음");
  assert.equal(result.wholeRerender, false);
  assert.ok(hasReason(result, "무효화_없음"));
  assert.equal(result.affectedClips.length, 0);
});

test("클립 파라미터 변경은 해당 클립 구간과 하위 효과를 무효화한다", () => {
  const result = computeInvalidation(
    basePlan({
      change: { type: "parameter", clipId: "clip-1", effectId: "e2", param: "exposure" },
    }),
  );
  assert.equal(result.classification, "클립구간");
  assert.equal(result.wholeRerender, false);
  assert.ok(hasReason(result, "무효화_클립구간_파라미터변경"));
  assert.ok(hasReason(result, "무효화_하위효과_포함"));
  assert.deepEqual(result.affectedClips.map((c) => c.clipId), ["clip-1"]);
  assert.equal(result.affectedClips[0].start, 0);
  assert.equal(result.affectedClips[0].end, 5);
  assert.deepEqual(
    result.invalidatedEffects.map((e) => e.effectId),
    ["e2", "e3", "e4"],
  );
  assert.equal(result.invalidatedEffects[0].role, "변경");
  assert.equal(result.invalidatedEffects[1].role, "하위");
  assert.deepEqual(result.reusableEffects.map((e) => e.effectId), ["e1"]);
});

test("첫 효과 파라미터 변경은 클립 활성 효과 전체를 무효화한다", () => {
  const result = computeInvalidation(
    basePlan({
      change: { type: "parameter", clipId: "clip-1", effectId: "e1" },
    }),
  );
  assert.equal(result.invalidatedEffects.length, 4);
  assert.equal(result.reusableEffects.length, 0);
});

test("마지막 효과 파라미터 변경은 해당 효과만 무효화한다", () => {
  const result = computeInvalidation(
    basePlan({
      change: { type: "parameter", clipId: "clip-1", effectId: "e4" },
    }),
  );
  assert.deepEqual(result.invalidatedEffects.map((e) => e.effectId), ["e4"]);
  assert.deepEqual(result.reusableEffects.map((e) => e.effectId), ["e1", "e2", "e3"]);
  assert.equal(hasReason(result, "무효화_하위효과_포함"), false);
});

test("비활성 효과 파라미터 변경은 무효화하지 않는다", () => {
  const plan = basePlan();
  plan.clips[0].effects[2].enabled = false;
  plan.change = { type: "parameter", clipId: "clip-1", effectId: "e3" };
  const result = computeInvalidation(plan);
  assert.equal(result.classification, "변경없음");
  assert.ok(hasReason(result, "무효화_영향없음_비활성효과"));
  assert.equal(result.affectedClips.length, 0);
});

test("우회 효과 파라미터 변경은 무효화하지 않는다", () => {
  const plan = basePlan();
  plan.clips[0].effects[1].bypass = true;
  plan.change = { type: "parameter", clipId: "clip-1", effectId: "e2" };
  const result = computeInvalidation(plan);
  assert.equal(result.classification, "변경없음");
  assert.ok(hasReason(result, "무효화_영향없음_비활성효과"));
});

test("비활성 효과 토글은 해당 위치부터 출력 변경으로 간주한다", () => {
  const plan = basePlan();
  plan.clips[0].effects[2].enabled = false;
  plan.change = { type: "effectToggle", clipId: "clip-1", effectId: "e3" };
  const result = computeInvalidation(plan);
  assert.equal(result.classification, "클립구간");
  assert.ok(hasReason(result, "무효화_클립구간_효과체인변경"));
  assert.deepEqual(
    result.invalidatedEffects.map((e) => e.effectId),
    ["e3", "e4"],
  );
  assert.equal(result.invalidatedEffects[0].role, "변경");
  assert.deepEqual(result.reusableEffects.map((e) => e.effectId), ["e1", "e2"]);
});

test("활성 효과 토글은 하위 효과까지 무효화한다", () => {
  const result = computeInvalidation(
    basePlan({
      change: { type: "effectToggle", clipId: "clip-1", effectId: "e2" },
    }),
  );
  assert.deepEqual(
    result.invalidatedEffects.map((e) => e.effectId),
    ["e2", "e3", "e4"],
  );
  assert.ok(hasReason(result, "무효화_하위효과_포함"));
});

test("소스 변경은 클립 활성 효과 전체를 무효화한다", () => {
  const result = computeInvalidation(
    basePlan({ change: { type: "source", clipId: "clip-1" } }),
  );
  assert.equal(result.classification, "클립구간");
  assert.ok(hasReason(result, "무효화_클립구간_소스변경"));
  assert.equal(result.invalidatedEffects.length, 4);
  assert.equal(result.reusableEffects.length, 0);
});

test("효과 순서 변경은 클립 활성 효과 전체를 무효화한다", () => {
  const result = computeInvalidation(
    basePlan({ change: { type: "effectOrder", clipId: "clip-1" } }),
  );
  assert.ok(hasReason(result, "무효화_클립구간_효과체인변경"));
  assert.equal(result.invalidatedEffects.length, 4);
});

test("효과 추가는 지정 위치 이후 효과를 무효화한다", () => {
  const result = computeInvalidation(
    basePlan({
      change: { type: "addEffect", clipId: "clip-1", index: 2 },
    }),
  );
  assert.deepEqual(result.invalidatedEffects.map((e) => e.effectId), ["e3", "e4"]);
  assert.deepEqual(result.reusableEffects.map((e) => e.effectId), ["e1", "e2"]);
});

test("효과 제거는 effectId 위치 이후 효과를 무효화한다", () => {
  const result = computeInvalidation(
    basePlan({
      change: { type: "removeEffect", clipId: "clip-1", effectId: "e3" },
    }),
  );
  assert.deepEqual(result.invalidatedEffects.map((e) => e.effectId), ["e3", "e4"]);
});

test("조정 레이어 파라미터 변경은 영향 구간과 겹치는 클립만 무효화한다", () => {
  const plan = basePlan({
    clips: [
      { id: "clip-1", start: 0, end: 4, effects: [fx("e1", "transform")] },
      { id: "clip-2", start: 4, end: 8, effects: [fx("e1", "transform")] },
      { id: "clip-3", start: 8, end: 12, effects: [fx("e1", "transform")] },
    ],
    adjustmentLayers: [
      {
        id: "adj-1",
        start: 2,
        end: 6,
        effects: [fx("a1", "colorCorrect"), fx("a2", "lut")],
      },
    ],
    change: { type: "parameter", adjustmentLayerId: "adj-1", effectId: "a1" },
  });
  const result = computeInvalidation(plan);
  assert.equal(result.classification, "조정레이어구간");
  assert.equal(result.wholeRerender, false);
  assert.ok(hasReason(result, "무효화_조정레이어구간_파라미터변경"));
  assert.deepEqual(result.affectedAdjustmentLayerIds, ["adj-1"]);
  assert.deepEqual(
    result.affectedClips.map((c) => c.clipId),
    ["clip-1", "clip-2"],
  );
  const clip1 = result.affectedClips.find((c) => c.clipId === "clip-1");
  assert.equal(clip1.start, 2);
  assert.equal(clip1.end, 4);
  assert.deepEqual(
    result.invalidatedEffects.map((e) => e.effectId),
    ["a1", "a2"],
  );
});

test("조정 레이어 targetClipIds는 영향 클립을 제한한다", () => {
  const plan = basePlan({
    clips: [
      { id: "clip-1", start: 0, end: 5, effects: [fx("e1", "transform")] },
      { id: "clip-2", start: 5, end: 10, effects: [fx("e1", "transform")] },
    ],
    adjustmentLayers: [
      {
        id: "adj-1",
        start: 0,
        end: 10,
        targetClipIds: ["clip-2"],
        effects: [fx("a1", "colorCorrect")],
      },
    ],
    change: { type: "parameter", adjustmentLayerId: "adj-1", effectId: "a1" },
  });
  const result = computeInvalidation(plan);
  assert.deepEqual(result.affectedClips.map((c) => c.clipId), ["clip-2"]);
});

test("조정 레이어와 겹치는 대상 클립이 없으면 경고한다", () => {
  const plan = basePlan({
    clips: [{ id: "clip-1", start: 0, end: 2, effects: [fx("e1", "transform")] }],
    adjustmentLayers: [
      { id: "adj-1", start: 5, end: 8, effects: [fx("a1", "colorCorrect")] },
    ],
    change: { type: "parameter", adjustmentLayerId: "adj-1", effectId: "a1" },
  });
  const result = computeInvalidation(plan);
  assert.ok(hasReason(result, "경고_영향클립_없음"));
  assert.ok(result.findings.some((f) => f.code === "경고_영향클립_없음" && f.level === "경고"));
});

test("전체 타임라인 조정 레이어 변경은 전체 재렌더로 분류된다", () => {
  const plan = basePlan({
    clips: [{ id: "clip-1", start: 0, end: 10, effects: [fx("e1", "transform")] }],
    adjustmentLayers: [
      { id: "adj-1", start: 0, end: 10, effects: [fx("a1", "colorCorrect")] },
    ],
    change: { type: "parameter", adjustmentLayerId: "adj-1", effectId: "a1" },
  });
  const result = computeInvalidation(plan);
  assert.equal(result.classification, "전체재렌더");
  assert.equal(result.wholeRerender, true);
  assert.ok(hasReason(result, "무효화_전체재렌더_전역조정레이어"));
});

test("프록시 전환은 전체 재렌더로 분류된다", () => {
  const result = computeInvalidation(basePlan({ change: { type: "proxy" } }));
  assert.equal(result.classification, "전체재렌더");
  assert.equal(result.wholeRerender, true);
  assert.ok(hasReason(result, "무효화_전체재렌더_프록시전환"));
  assert.deepEqual(result.affectedClips.map((c) => c.clipId), ["clip-1", "clip-2"]);
});

test("해상도 변경은 전체 재렌더로 분류된다", () => {
  const result = computeInvalidation(basePlan({ change: { type: "resolution" } }));
  assert.equal(result.classification, "전체재렌더");
  assert.ok(hasReason(result, "무효화_전체재렌더_해상도변경"));
});

test("클립 변경이 조정 레이어와 겹치면 조정 레이어 구간까지 확장된다", () => {
  const plan = basePlan({
    clips: [
      { id: "clip-1", start: 0, end: 4, effects: [fx("e1", "transform"), fx("e2", "lut")] },
      { id: "clip-2", start: 4, end: 8, effects: [fx("e1", "transform")] },
    ],
    adjustmentLayers: [
      { id: "adj-1", start: 2, end: 6, effects: [fx("a1", "colorCorrect")] },
    ],
    change: { type: "parameter", clipId: "clip-1", effectId: "e2" },
  });
  const result = computeInvalidation(plan);
  assert.equal(result.classification, "조정레이어구간");
  assert.deepEqual(result.affectedAdjustmentLayerIds, ["adj-1"]);
  assert.deepEqual(
    result.affectedClips.map((c) => c.clipId).sort(),
    ["clip-1", "clip-2"],
  );
  assert.ok(hasReason(result, "무효화_조정레이어_영향"));
});

test("클립 변경이 전체 타임라인 조정 레이어와 겹치면 전체 재렌더가 된다", () => {
  const plan = basePlan({
    clips: [{ id: "clip-1", start: 0, end: 10, effects: [fx("e1", "transform"), fx("e2", "lut")] }],
    adjustmentLayers: [
      { id: "adj-1", start: 0, end: 10, effects: [fx("a1", "colorCorrect")] },
    ],
    change: { type: "parameter", clipId: "clip-1", effectId: "e2" },
  });
  const result = computeInvalidation(plan);
  assert.equal(result.classification, "전체재렌더");
  assert.equal(result.wholeRerender, true);
});

test("비활성 조정 레이어 파라미터 변경은 무효화하지 않는다", () => {
  const plan = basePlan({
    adjustmentLayers: [
      { id: "adj-1", start: 0, end: 10, enabled: false, effects: [fx("a1", "colorCorrect")] },
    ],
    change: { type: "parameter", adjustmentLayerId: "adj-1", effectId: "a1" },
  });
  const result = computeInvalidation(plan);
  assert.equal(result.classification, "변경없음");
  assert.ok(hasReason(result, "무효화_영향없음_비활성효과"));
});

test("조정 레이어 하위 효과도 함께 무효화된다", () => {
  const plan = basePlan({
    adjustmentLayers: [
      {
        id: "adj-1",
        start: 1,
        end: 4,
        effects: [fx("a1", "colorCorrect"), fx("a2", "lut"), fx("a3", "sharpen")],
      },
    ],
    change: { type: "parameter", adjustmentLayerId: "adj-1", effectId: "a2" },
  });
  const result = computeInvalidation(plan);
  assert.deepEqual(
    result.invalidatedEffects.map((e) => e.effectId),
    ["a2", "a3"],
  );
  assert.deepEqual(result.reusableEffects.map((e) => e.effectId), ["a1"]);
  assert.ok(hasReason(result, "무효화_하위효과_포함"));
});

test("알 수 없는 변경 유형은 경고를 낸다", () => {
  const result = computeInvalidation(basePlan({ change: { type: "teleport" } }));
  assert.ok(hasReason(result, "경고_알수없는_변경유형"));
  assert.equal(result.findings.find((f) => f.code === "경고_알수없는_변경유형").level, "경고");
});

test("변경 대상이 없으면 경고를 낸다", () => {
  const result = computeInvalidation(
    basePlan({ change: { type: "parameter", clipId: "missing", effectId: "e1" } }),
  );
  assert.ok(hasReason(result, "경고_변경대상_없음"));
  assert.equal(result.findings.find((f) => f.code === "경고_변경대상_없음").level, "경고");
});
