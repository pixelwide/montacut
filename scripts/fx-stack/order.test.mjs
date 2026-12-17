import test from "node:test";
import assert from "node:assert/strict";
import { checkStackOrder, ORDER_RULES } from "./order.mjs";

const fx = (id, type, extra = {}) => ({ id, type, enabled: true, bypass: false, params: {}, ...extra });

function codes(findings) {
  return findings.map((finding) => finding.code);
}

function stack(effects) {
  return { id: "clip-test", effects };
}

test("정상 순서 스택은 통과한다", () => {
  const findings = checkStackOrder(
    stack([
      fx("e1", "transform"),
      fx("e2", "crop"),
      fx("e3", "noiseReduce"),
      fx("e4", "chromaKey"),
      fx("e5", "colorCorrect"),
      fx("e6", "lut"),
      fx("e7", "sharpen"),
      fx("e8", "overlay"),
    ]),
  );
  assert.equal(findings.length, 1);
  assert.equal(findings[0].level, "통과");
  assert.equal(findings[0].code, "통과_효과순서_정상");
});

test("LUT이 색보정보다 앞서면 오류다", () => {
  const findings = checkStackOrder(stack([fx("e1", "lut"), fx("e2", "colorCorrect")]));
  assert.equal(findings[0].level, "오류");
  assert.equal(findings[0].code, "순서위반_LUT이_색보정보다_앞섬");
  assert.deepEqual(findings[0].target.effectIds, ["e1", "e2"]);
});

test("크롭이 변형보다 앞서면 오류다", () => {
  const findings = checkStackOrder(stack([fx("e1", "crop"), fx("e2", "transform")]));
  assert.ok(codes(findings).includes("순서위반_크롭이_변형보다_앞섬"));
  assert.equal(findings.find((f) => f.code.includes("크롭이_변형")).level, "오류");
});

test("크롭이 안정화보다 앞서면 오류다", () => {
  const findings = checkStackOrder(stack([fx("e1", "crop"), fx("e2", "stabilize")]));
  assert.ok(codes(findings).includes("순서위반_크롭이_안정화보다_앞섬"));
});

test("샤픈이 노이즈제거보다 앞서면 오류다", () => {
  const findings = checkStackOrder(stack([fx("e1", "sharpen"), fx("e2", "noiseReduce")]));
  assert.ok(codes(findings).includes("순서위반_샤픈이_노이즈제거보다_앞섬"));
});

test("색보정이 크로마키보다 앞서면 오류다", () => {
  const findings = checkStackOrder(stack([fx("e1", "colorCorrect"), fx("e2", "chromaKey")]));
  assert.ok(codes(findings).includes("순서위반_색보정이_크로마키보다_앞섬"));
});

test("LUT이 크로마키보다 앞서면 오류다", () => {
  const findings = checkStackOrder(stack([fx("e1", "lut"), fx("e2", "chromaKey")]));
  assert.ok(codes(findings).includes("순서위반_LUT이_크로마키보다_앞섬"));
});

test("샤픈이 색보정보다 앞서면 경고다", () => {
  const findings = checkStackOrder(stack([fx("e1", "sharpen"), fx("e2", "colorCorrect")]));
  const finding = findings.find((f) => f.code === "순서주의_샤픈이_색보정보다_앞섬");
  assert.equal(finding.level, "경고");
});

test("샤픈이 LUT보다 앞서면 경고다", () => {
  const findings = checkStackOrder(stack([fx("e1", "sharpen"), fx("e2", "lut")]));
  const finding = findings.find((f) => f.code === "순서주의_샤픈이_LUT보다_앞섬");
  assert.equal(finding.level, "경고");
});

test("오버레이가 색보정보다 앞서면 경고다", () => {
  const findings = checkStackOrder(stack([fx("e1", "overlay"), fx("e2", "colorCorrect")]));
  const finding = findings.find((f) => f.code === "순서주의_오버레이가_색보정보다_앞섬");
  assert.equal(finding.level, "경고");
});

test("오버레이가 LUT보다 앞서면 경고다", () => {
  const findings = checkStackOrder(stack([fx("e1", "overlay"), fx("e2", "lut")]));
  const finding = findings.find((f) => f.code === "순서주의_오버레이가_LUT보다_앞섬");
  assert.equal(finding.level, "경고");
});

test("비활성 효과는 순서 검사에서 제외된다", () => {
  const findings = checkStackOrder(
    stack([fx("e1", "lut"), fx("e2", "colorCorrect", { enabled: false })]),
  );
  assert.equal(findings.length, 1);
  assert.equal(findings[0].code, "통과_효과순서_정상");
});

test("우회(bypass) 효과는 순서 검사에서 제외된다", () => {
  const findings = checkStackOrder(
    stack([fx("e1", "crop", { bypass: true }), fx("e2", "transform")]),
  );
  assert.equal(findings.length, 1);
  assert.equal(findings[0].code, "통과_효과순서_정상");
});

test("활성 LUT이 2개 이상이면 중복 경고가 난다", () => {
  const findings = checkStackOrder(stack([fx("e1", "lut"), fx("e2", "lut")]));
  const finding = findings.find((f) => f.code === "경고_중복_LUT");
  assert.ok(finding);
  assert.equal(finding.level, "경고");
  assert.deepEqual(finding.target.effectIds, ["e1", "e2"]);
});

test("알 수 없는 효과 유형은 경고가 난다", () => {
  const findings = checkStackOrder(stack([fx("e1", "mysteryEffect")]));
  const finding = findings.find((f) => f.code === "경고_알수없는_효과유형");
  assert.ok(finding);
  assert.equal(finding.level, "경고");
});

test("빈 스택은 활성 효과 없음 통과를 낸다", () => {
  const findings = checkStackOrder(stack([]));
  assert.equal(findings.length, 1);
  assert.equal(findings[0].level, "통과");
  assert.equal(findings[0].code, "통과_활성효과_없음");
});

test("모든 효과가 비활성이면 빈 스택과 동일하게 통과한다", () => {
  const findings = checkStackOrder(
    stack([fx("e1", "lut", { enabled: false }), fx("e2", "crop", { bypass: true })]),
  );
  assert.equal(findings[0].code, "통과_활성효과_없음");
});

test("여러 순서 위반을 한 번에 보고한다", () => {
  const findings = checkStackOrder(
    stack([
      fx("e1", "lut"),
      fx("e2", "colorCorrect"),
      fx("e3", "crop"),
      fx("e4", "transform"),
      fx("e5", "sharpen"),
      fx("e6", "noiseReduce"),
    ]),
  );
  const errorCodes = findings.filter((f) => f.level === "오류").map((f) => f.code);
  assert.equal(errorCodes.length, 3);
  assert.ok(errorCodes.includes("순서위반_LUT이_색보정보다_앞섬"));
  assert.ok(errorCodes.includes("순서위반_크롭이_변형보다_앞섬"));
  assert.ok(errorCodes.includes("순서위반_샤픈이_노이즈제거보다_앞섬"));
});

test("조정 레이어 대상은 adjustmentLayerId로 보고된다", () => {
  const findings = checkStackOrder(
    { id: "adj-1", effects: [fx("a1", "lut"), fx("a2", "colorCorrect")] },
    "adjustmentLayer",
  );
  assert.equal(findings[0].target.adjustmentLayerId, "adj-1");
  assert.equal(findings[0].target.clipId, undefined);
});

test("규칙 표에는 최소 10개 규칙이 있다", () => {
  assert.ok(ORDER_RULES.length >= 10);
  for (const rule of ORDER_RULES) {
    assert.ok(rule.id && rule.before && rule.after && rule.level && rule.code);
  }
});
