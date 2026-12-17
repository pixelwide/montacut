import test from "node:test";
import assert from "node:assert/strict";
import {
  checkQueue, queueBox, rectsOverlap, wrapKorean,
  relativeLuminance, contrastRatio, hexToRgb,
} from "./subsafe.mjs";

const profile = {
  margin: { top: 80, bottom: 120, left: 96, right: 96 },
  uiRects: [{ x: 0, y: 960, w: 400, h: 120, label: "로고" }],
  minFontScale: 0.5,
};
const policy = {
  maxLines: 2, maxCharsPerLine: 12, maxCps: 15,
  minDuration: 1, minContrast: 4.5,
};
const good = {
  id: "q1", start: 0, end: 3, text: "안녕하세요",
  x: 500, y: 900, fontScale: 1, color: "#ffffff",
  bgLuminance: 0.05, outline: true, bgBox: false,
};

test("hexToRgb: 6자리 hex", () => {
  assert.deepEqual(hexToRgb("#ff0080"), [255, 0, 128]);
});

test("hexToRgb: 3자리 hex 확장", () => {
  assert.deepEqual(hexToRgb("#0f8"), [0, 255, 136]);
});

test("hexToRgb: 배열 입력", () => {
  assert.deepEqual(hexToRgb([1, 2, 3]), [1, 2, 3]);
});

test("hexToRgb: 잘못된 값은 TypeError", () => {
  assert.throws(() => hexToRgb("#zzzzzz"), TypeError);
  assert.throws(() => hexToRgb(123), TypeError);
});

test("relativeLuminance: 흰색=1, 검정=0", () => {
  assert.ok(Math.abs(relativeLuminance("#ffffff") - 1) < 1e-9);
  assert.equal(relativeLuminance("#000000"), 0);
});

test("contrastRatio: 흰색/검정 = 21", () => {
  assert.ok(Math.abs(contrastRatio("#ffffff", 0) - 21) < 1e-9);
});

test("contrastRatio: 같은 휘도 = 1", () => {
  assert.ok(Math.abs(contrastRatio("#000000", 0) - 1) < 1e-9);
});

test("contrastRatio: 대칭성", () => {
  const a = contrastRatio("#777777", 0.2);
  const b = contrastRatio("#777777", 0.2);
  assert.equal(a, b);
});

test("wrapKorean: 어절 단위 줄바꿈", () => {
  assert.deepEqual(wrapKorean("가나다 라마바 사아자", 8), ["가나다 라마바", "사아자"]);
});

test("wrapKorean: 긴 어절 강제 분할", () => {
  assert.deepEqual(wrapKorean("가나다라마바", 4), ["가나다라", "마바"]);
});

test("wrapKorean: 빈 문자열", () => {
  assert.deepEqual(wrapKorean("", 10), [""]);
});

test("wrapKorean: 잘못된 maxChars는 RangeError", () => {
  assert.throws(() => wrapKorean("abc", 0), RangeError);
});

test("queueBox: 너비/높이 공식", () => {
  const b = queueBox({ text: "가나다라\n마바사", fontScale: 2, x: 10, y: 20 });
  assert.equal(b.w, 7 * 2 * 0.6);
  assert.equal(b.h, 2 * 2 * 1.2);
  assert.equal(b.lineCount, 2);
  assert.equal(b.maxLineChars, 4);
});

test("rectsOverlap: 교차/비교차", () => {
  const a = { x: 0, y: 0, w: 10, h: 10 };
  assert.equal(rectsOverlap(a, { x: 5, y: 5, w: 10, h: 10 }), true);
  assert.equal(rectsOverlap(a, { x: 10, y: 0, w: 10, h: 10 }), false);
});

test("정상 큐: 오류·경고 없음", () => {
  const { queues, summary } = checkQueue([good], profile, policy);
  assert.deepEqual(queues[0].errors, []);
  assert.deepEqual(queues[0].warnings, []);
  assert.equal(summary.ok, 1);
  assert.equal(summary.errorCount, 0);
});

test("안전영역 이탈 감지", () => {
  const { queues } = checkQueue([{ ...good, x: 10 }], profile, policy);
  assert.ok(queues[0].errors.some((e) => e.code === "SAFE_AREA"));
});

test("UI 사각형 겹침 감지", () => {
  const { queues } = checkQueue([{ ...good, x: 50, y: 970 }], profile, policy);
  assert.ok(queues[0].errors.some((e) => e.code === "UI_OVERLAP" && /로고/.test(e.message)));
});

test("줄 수 초과 감지", () => {
  const { queues } = checkQueue([{ ...good, text: "a\nb\nc" }], profile, policy);
  assert.ok(queues[0].errors.some((e) => e.code === "TOO_MANY_LINES"));
});

test("줄 길이 초과 + 줄바꿈 제안", () => {
  const { queues } = checkQueue([{ ...good, text: "가나다 라마바 사아자 차카타" }], profile, policy);
  assert.ok(queues[0].errors.some((e) => e.code === "LINE_TOO_LONG"));
  assert.ok(queues[0].suggestions.some((s) => s.code === "WRAP_SUGGESTION"));
});

test("CPS 초과 감지", () => {
  const { queues } = checkQueue([{ ...good, text: "가나다라마바사아자차카타파하", end: 0.9 }], profile, policy);
  assert.ok(queues[0].errors.some((e) => e.code === "CPS"));
});

test("최소 표시시간 미달 감지", () => {
  const { queues } = checkQueue([{ ...good, end: 0.5 }], profile, policy);
  assert.ok(queues[0].errors.some((e) => e.code === "MIN_DURATION"));
});

test("표시시간 0 이하는 INVALID_DURATION", () => {
  const { queues } = checkQueue([{ ...good, end: 0 }], profile, policy);
  assert.ok(queues[0].errors.some((e) => e.code === "INVALID_DURATION"));
});

test("큐 겹침 감지: 양쪽 모두 기록", () => {
  const { queues } = checkQueue([
    { ...good, id: "a", start: 0, end: 3 },
    { ...good, id: "b", start: 2, end: 5 },
  ], profile, policy);
  assert.ok(queues[0].errors.some((e) => e.code === "QUEUE_OVERLAP" && e.with === "b"));
  assert.ok(queues[1].errors.some((e) => e.code === "QUEUE_OVERLAP" && e.with === "a"));
});

test("인접 큐(겹치지 않음)는 오류 없음", () => {
  const { queues } = checkQueue([
    { ...good, id: "a", start: 0, end: 3 },
    { ...good, id: "b", start: 3, end: 6 },
  ], profile, policy);
  assert.equal(queues[0].errors.length, 0);
  assert.equal(queues[1].errors.length, 0);
});

test("글자 크기 하한 미달", () => {
  const { queues } = checkQueue([{ ...good, fontScale: 0.4 }], profile, policy);
  assert.ok(queues[0].errors.some((e) => e.code === "FONT_SCALE"));
});

test("대비 부족: 보완 없으면 error", () => {
  const { queues } = checkQueue([{ ...good, color: "#222222", bgLuminance: 0.02, outline: false, bgBox: false }], profile, policy);
  assert.ok(queues[0].errors.some((e) => e.code === "CONTRAST"));
});

test("대비 부족: outline/bgBox 있으면 warning 완화", () => {
  const { queues } = checkQueue([{ ...good, color: "#222222", bgLuminance: 0.02, outline: true }], profile, policy);
  assert.ok(queues[0].warnings.some((e) => e.code === "CONTRAST"));
  assert.ok(!queues[0].errors.some((e) => e.code === "CONTRAST"));
});

test("bgBox 보완도 warning 완화", () => {
  const { queues } = checkQueue([{ ...good, color: "#333333", bgLuminance: 0.02, outline: false, bgBox: true }], profile, policy);
  assert.ok(queues[0].warnings.some((e) => e.code === "CONTRAST"));
  assert.ok(!queues[0].errors.some((e) => e.code === "CONTRAST"));
});

test("대비 충분하면 아무것도 없음", () => {
  const { queues } = checkQueue([{ ...good, color: "#ffffff", bgLuminance: 0.1 }], profile, policy);
  assert.equal(queues[0].errors.length, 0);
  assert.equal(queues[0].warnings.length, 0);
});

test("요약: byType 및 카운트 집계", () => {
  const { summary } = checkQueue([
    good,
    { ...good, id: "bad", start: 10, end: 13, x: 10, fontScale: 0.2, color: "#222222", outline: false },
  ], profile, policy);
  assert.equal(summary.total, 2);
  assert.equal(summary.ok, 1);
  assert.equal(summary.withErrors, 1);
  assert.ok(summary.byType.SAFE_AREA >= 1);
  assert.ok(summary.byType.FONT_SCALE >= 1);
  assert.ok(summary.byType.CONTRAST >= 1);
  assert.equal(summary.errorCount, Object.values(summary.byType).reduce((a, b) => a + b, 0));
});

test("출력 형태: 큐별 id/errors/warnings/suggestions", () => {
  const { queues } = checkQueue([good], profile, policy);
  assert.deepEqual(Object.keys(queues[0]).sort(), ["errors", "id", "suggestions", "warnings"]);
});

test("빈 큐 입력: 요약 0", () => {
  const { queues, summary } = checkQueue([], profile, policy);
  assert.deepEqual(queues, []);
  assert.equal(summary.total, 0);
  assert.equal(summary.errorCount, 0);
});

test("기본 프로필/정책으로도 동작", () => {
  const { summary } = checkQueue([{ ...good, x: 500, y: 900 }]);
  assert.equal(summary.total, 1);
  assert.equal(summary.errorCount, 0);
});
