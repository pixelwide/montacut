import test from "node:test";
import assert from "node:assert/strict";
import { buildExpectedCacheKey, validateTargetCache } from "./cache.mjs";
import { stableStringify, canonicalEqual } from "./canonical.mjs";

const fx = (id, type, params = {}, extra = {}) => ({
  id,
  type,
  enabled: true,
  bypass: false,
  params,
  ...extra,
});

const project = { width: 1920, height: 1080, proxy: false };

const emptyInvalidation = {
  affectedClips: [],
  affectedAdjustmentLayerIds: [],
  invalidatedEffects: [],
};

function clipWithCache(overrides = {}) {
  const clip = {
    id: "clip-1",
    sourceHash: "sha256:c1",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [
      fx("e1", "transform", { scale: 1.0 }),
      fx("e2", "colorCorrect", { exposure: 0.1 }),
    ],
    ...overrides,
  };
  return clip;
}

function attachValidCache(clip, invalidation = emptyInvalidation) {
  const key = buildExpectedCacheKey(clip, project, "clip");
  clip.cache = { key, previousKey: JSON.parse(JSON.stringify(key)) };
  return validateTargetCache(clip, project, "clip", invalidation);
}

test("기대 캐시 키는 5개 구성 요소를 모두 만든다", () => {
  const key = buildExpectedCacheKey(clipWithCache(), project, "clip");
  assert.deepEqual(Object.keys(key).sort(), [
    "effectChain",
    "parameters",
    "proxy",
    "resolution",
    "sourceHash",
  ]);
  assert.equal(key.sourceHash, "sha256:c1");
  assert.deepEqual(key.effectChain, ["transform:e1", "colorCorrect:e2"]);
  assert.deepEqual(key.parameters, { e1: { scale: 1.0 }, e2: { exposure: 0.1 } });
  assert.equal(key.resolution, "1920x1080");
  assert.equal(key.proxy, false);
});

test("기대 캐시 키는 비활성·우회 효과를 제외한다", () => {
  const clip = clipWithCache({
    effects: [
      fx("e1", "transform", { scale: 1.0 }),
      fx("e2", "colorCorrect", { exposure: 0.1 }, { enabled: false }),
      fx("e3", "lut", { intensity: 0.5 }, { bypass: true }),
    ],
  });
  const key = buildExpectedCacheKey(clip, project, "clip");
  assert.deepEqual(key.effectChain, ["transform:e1"]);
  assert.deepEqual(key.parameters, { e1: { scale: 1.0 } });
});

test("클립 해상도가 없으면 프로젝트 해상도를 사용한다", () => {
  const clip = clipWithCache({ resolution: undefined });
  const key = buildExpectedCacheKey(clip, project, "clip");
  assert.equal(key.resolution, "1920x1080");
});

test("조정 레이어 기대 키는 기본 소스 해시를 만든다", () => {
  const layer = {
    id: "adj-1",
    effects: [fx("a1", "colorCorrect", { exposure: 0.1 })],
  };
  const key = buildExpectedCacheKey(layer, project, "adjustmentLayer");
  assert.equal(key.sourceHash, "adjustment:adj-1");
  assert.equal(key.resolution, "1920x1080");
});

test("유효한 캐시 키는 재사용 가능으로 판정된다", () => {
  const { entry, findings } = attachValidCache(clipWithCache());
  assert.equal(entry.decision, "재사용가능");
  assert.equal(entry.decisionCode, "캐시_재사용가능");
  assert.equal(entry.missingComponents.length, 0);
  assert.ok(findings.some((f) => f.code === "캐시_재사용가능" && f.level === "통과"));
});

test("소스 해시가 누락되면 오류와 재사용 불가가 된다", () => {
  const clip = clipWithCache();
  const key = buildExpectedCacheKey(clip, project, "clip");
  delete key.sourceHash;
  clip.cache = { key, previousKey: key };
  const { entry, findings } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.ok(entry.missingComponents.includes("sourceHash"));
  assert.equal(entry.decision, "재사용불가");
  assert.equal(entry.decisionCode, "캐시_재사용불가_키누락");
  assert.ok(findings.some((f) => f.code === "캐시키_누락_소스해시" && f.level === "오류"));
});

test("효과 체인이 누락되면 오류가 난다", () => {
  const clip = clipWithCache();
  const key = buildExpectedCacheKey(clip, project, "clip");
  delete key.effectChain;
  clip.cache = { key, previousKey: key };
  const { entry, findings } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.ok(entry.missingComponents.includes("effectChain"));
  assert.ok(findings.some((f) => f.code === "캐시키_누락_효과체인" && f.level === "오류"));
});

test("파라미터가 누락되면 오류가 난다", () => {
  const clip = clipWithCache();
  const key = buildExpectedCacheKey(clip, project, "clip");
  delete key.parameters;
  clip.cache = { key, previousKey: key };
  const { entry, findings } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.ok(entry.missingComponents.includes("parameters"));
  assert.ok(findings.some((f) => f.code === "캐시키_누락_파라미터" && f.level === "오류"));
});

test("해상도가 누락되면 오류가 난다", () => {
  const clip = clipWithCache();
  const key = buildExpectedCacheKey(clip, project, "clip");
  delete key.resolution;
  clip.cache = { key, previousKey: key };
  const { entry, findings } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.ok(entry.missingComponents.includes("resolution"));
  assert.ok(findings.some((f) => f.code === "캐시키_누락_해상도" && f.level === "오류"));
});

test("프록시 여부가 누락되면 오류가 난다", () => {
  const clip = clipWithCache();
  const key = buildExpectedCacheKey(clip, project, "clip");
  delete key.proxy;
  clip.cache = { key, previousKey: key };
  const { entry, findings } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.ok(entry.missingComponents.includes("proxy"));
  assert.ok(findings.some((f) => f.code === "캐시키_누락_프록시여부" && f.level === "오류"));
});

test("여러 구성 요소가 동시에 누락되면 모두 보고한다", () => {
  const clip = clipWithCache();
  clip.cache = { key: { sourceHash: "sha256:c1" }, previousKey: { sourceHash: "sha256:c1" } };
  const { entry } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.deepEqual(entry.missingComponents.sort(), [
    "effectChain",
    "parameters",
    "proxy",
    "resolution",
  ]);
  assert.equal(entry.decision, "재사용불가");
});

test("프록시 값이 메타데이터와 다르면 불일치 경고가 난다", () => {
  const clip = clipWithCache({ proxy: false });
  const key = buildExpectedCacheKey(clip, project, "clip");
  key.proxy = true;
  clip.cache = { key, previousKey: key };
  const { entry, findings } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.deepEqual(entry.mismatchedComponents, ["proxy"]);
  assert.equal(entry.decision, "재사용불가");
  assert.equal(entry.decisionCode, "캐시_재사용불가_키불일치");
  assert.ok(findings.some((f) => f.code === "캐시키_불일치_프록시여부" && f.level === "경고"));
});

test("파라미터 값이 메타데이터와 다르면 불일치 경고가 난다", () => {
  const clip = clipWithCache();
  const key = buildExpectedCacheKey(clip, project, "clip");
  key.parameters.e2.exposure = 0.9;
  clip.cache = { key, previousKey: key };
  const { entry, findings } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.ok(entry.mismatchedComponents.includes("parameters"));
  assert.ok(findings.some((f) => f.code === "캐시키_불일치_파라미터" && f.level === "경고"));
});

test("변경 영향 구간의 클립은 재사용 불가로 판정된다", () => {
  const clip = clipWithCache();
  const key = buildExpectedCacheKey(clip, project, "clip");
  clip.cache = { key, previousKey: JSON.parse(JSON.stringify(key)) };
  const invalidation = {
    affectedClips: [{ clipId: "clip-1", start: 0, end: 5, reasonCodes: ["x"] }],
    affectedAdjustmentLayerIds: [],
    invalidatedEffects: [],
  };
  const { entry } = validateTargetCache(clip, project, "clip", invalidation);
  assert.equal(entry.decision, "재사용불가");
  assert.equal(entry.decisionCode, "캐시_재사용불가_변경영향");
});

test("이전 키와 달라지면 재사용 불가이며 변경된 구성 요소를 표시한다", () => {
  const clip = clipWithCache();
  const key = buildExpectedCacheKey(clip, project, "clip");
  const previousKey = JSON.parse(JSON.stringify(key));
  previousKey.parameters.e2.exposure = 0.0;
  clip.cache = { key, previousKey };
  const { entry, findings } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.equal(entry.decision, "재사용불가");
  assert.equal(entry.decisionCode, "캐시_재사용불가_키변경");
  assert.deepEqual(entry.differingFromPrevious, ["parameters"]);
  assert.ok(findings.some((f) => f.code === "캐시_재사용불가_키변경"));
});

test("이전 키가 없으면 판정불가 경고를 낸다", () => {
  const clip = clipWithCache();
  const key = buildExpectedCacheKey(clip, project, "clip");
  clip.cache = { key };
  const { entry, findings } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.equal(entry.decision, "판정불가");
  assert.equal(entry.decisionCode, "캐시_판정불가_이전키없음");
  assert.ok(findings.some((f) => f.code === "캐시_판정불가_이전키없음" && f.level === "경고"));
});

test("캐시 설정이 없으면 판정불가 경고를 낸다", () => {
  const clip = clipWithCache();
  const { entry, findings } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.equal(entry.decision, "판정불가");
  assert.equal(entry.decisionCode, "캐시_판정불가_미설정");
  assert.ok(findings.some((f) => f.code === "캐시_판정불가_미설정" && f.level === "경고"));
});

test("캐시 키 객체가 없으면 5개 구성 요소 누락 오류가 난다", () => {
  const clip = clipWithCache({ cache: {} });
  const { entry, findings } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.equal(entry.missingComponents.length, 5);
  assert.equal(findings.filter((f) => f.level === "오류").length, 5);
  assert.equal(entry.decision, "재사용불가");
});

test("객체 키 순서가 달라도 같은 파라미터로 인정된다", () => {
  const clip = clipWithCache({
    effects: [fx("e1", "colorCorrect", { exposure: 0.1, contrast: 1.2, tint: 0.3 })],
  });
  const key = buildExpectedCacheKey(clip, project, "clip");
  const reordered = {
    ...key,
    parameters: { e1: { tint: 0.3, contrast: 1.2, exposure: 0.1 } },
  };
  clip.cache = { key: reordered, previousKey: JSON.parse(JSON.stringify(key)) };
  const { entry } = validateTargetCache(clip, project, "clip", emptyInvalidation);
  assert.equal(entry.decision, "재사용가능");
});

test("빈 스택의 빈 체인과 빈 파라미터는 유효한 캐시 키다", () => {
  const clip = clipWithCache({ effects: [] });
  const { entry } = attachValidCache(clip);
  assert.deepEqual(entry.expectedKey.effectChain, []);
  assert.deepEqual(entry.expectedKey.parameters, {});
  assert.equal(entry.decision, "재사용가능");
});

test("조정 레이어 캐시도 동일하게 검증한다", () => {
  const layer = {
    id: "adj-1",
    effects: [fx("a1", "colorCorrect", { exposure: 0.1 })],
  };
  const key = buildExpectedCacheKey(layer, project, "adjustmentLayer");
  layer.cache = { key, previousKey: JSON.parse(JSON.stringify(key)) };
  const { entry } = validateTargetCache(layer, project, "adjustmentLayer", emptyInvalidation);
  assert.equal(entry.decision, "재사용가능");
  assert.equal(entry.targetKind, "adjustmentLayer");
});

test("조정 레이어 변경 영향은 클립 캐시 재사용을 막는다", () => {
  const clip = clipWithCache();
  const key = buildExpectedCacheKey(clip, project, "clip");
  clip.cache = { key, previousKey: JSON.parse(JSON.stringify(key)) };
  const invalidation = {
    affectedClips: [{ clipId: "clip-1", start: 0, end: 5, reasonCodes: ["조정레이어_영향"] }],
    affectedAdjustmentLayerIds: ["adj-1"],
    invalidatedEffects: [],
  };
  const { entry } = validateTargetCache(clip, project, "clip", invalidation);
  assert.equal(entry.decision, "재사용불가");
  assert.equal(entry.decisionCode, "캐시_재사용불가_변경영향");
});

test("canonical 비교는 키 순서를 무시한다", () => {
  assert.equal(canonicalEqual({ a: 1, b: 2 }, { b: 2, a: 1 }), true);
  assert.equal(canonicalEqual([1, 2], [2, 1]), false);
  assert.equal(stableStringify({ b: 1, a: 2 }), '{"a":2,"b":1}');
});
