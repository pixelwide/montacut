import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, checkChain, classifyScript, normalizeFontTable, CODES } from "../../src/modules/monta-prep-fontglyph/scripts/subtitle/glyphcheck.mjs";

const PUNCT = ["0020-002F", "003A-0040", "005B-0060", "007B-007E", "3000-303F"];
const DIGITS = ["0030-0039"];

// 합성 폰트 커버리지 표 (실제 폰트 파일 아님)
const FONTS = {
  KR: { coverage: ["AC00-D7A3", "1100-11FF", "3130-318F", ...DIGITS, ...PUNCT], preferredFor: ["hangul"] },
  JP: { coverage: ["3040-309F", "30A0-30FF", "4E00-9FFF", ...PUNCT], preferredFor: ["kana", "han"] },
  LAT: { coverage: ["0041-005A", "0061-007A", "00C0-024F", ...DIGITS, ...PUNCT], preferredFor: ["latin"] },
  SYM: { coverage: ["2190-21FF", "2600-26FF", "1F300-1FAFF", ...PUNCT], preferredFor: [] },
};
const CHAIN = ["KR", "JP", "LAT", "SYM"];

const codesOf = (report) => report.issues.map((i) => i.code);
const byCode = (report, code) => report.issues.filter((i) => i.code === code);

// ── 원본 16건 ────────────────────────────────────────────────

test("문자권 분류: 한글/영문/일본어/숫자/문장부호", () => {
  assert.equal(classifyScript(0xac00), "hangul");
  assert.equal(classifyScript(0x1100), "hangul");
  assert.equal(classifyScript(0x3042), "kana");
  assert.equal(classifyScript(0x30a2), "kana");
  assert.equal(classifyScript(0x4e00), "han");
  assert.equal(classifyScript(0x41), "latin");
  assert.equal(classifyScript(0x31), "digit");
  assert.equal(classifyScript(0x21), "punct");
  assert.equal(classifyScript(0x1f600), "other");
});

test("정상 체인: 경고·오류 없이 통과", () => {
  const report = analyze({ fonts: FONTS, chain: CHAIN, cues: [{ id: "c1", text: "안녕하세요" }] });
  assert.equal(report.ok, true);
  assert.deepEqual(report.issues, []);
  assert.deepEqual(report.summary, { errors: 0, warnings: 0, cues: 1, chars: 5, missingGlyphs: 0, switches: 0, tofuRanges: 0 });
  assert.equal(report.cues[0].runs.length, 1);
  assert.equal(report.cues[0].runs[0].font, "KR");
});

test("글리프 누락: 오류 + 두부 위험 구간, 서로게이트 쌍 인덱스 처리", () => {
  const report = analyze({ fonts: FONTS, chain: ["KR"], cues: [{ id: "c1", text: "가😀나" }] });
  assert.equal(report.ok, false);
  const missing = byCode(report, CODES.MISSING_GLYPH);
  assert.equal(missing.length, 1);
  assert.equal(missing[0].severity, "error");
  assert.equal(missing[0].index, 1);
  assert.equal(missing[0].details.codepoint, "U+1F600");
  const tofu = report.cues[0].tofuRanges;
  assert.equal(tofu.length, 1);
  assert.deepEqual(tofu[0], { start: 1, end: 1, text: "😀", codepoints: ["U+1F600"] });
  assert.equal(report.summary.missingGlyphs, 1);
  assert.equal(report.summary.tofuRanges, 1);
  assert.deepEqual(report.cues[0].runs.map((r) => r.font), ["KR", null, "KR"]);
});

test("연속 누락 문자는 하나의 두부 위험 구간으로 묶임", () => {
  const report = analyze({ fonts: FONTS, chain: ["KR"], cues: [{ id: "c1", text: "가😀🚀나" }] });
  const tofu = report.cues[0].tofuRanges;
  assert.equal(tofu.length, 1);
  assert.deepEqual(tofu[0], { start: 1, end: 2, text: "😀🚀", codepoints: ["U+1F600", "U+1F680"] });
  assert.equal(report.summary.errors, 2);
  assert.equal(report.summary.missingGlyphs, 2);
});

test("폴백 체인 순서 경고: 선호 폰트보다 넓은 폰트가 앞에 있음", () => {
  const fonts = {
    CJK: { coverage: ["AC00-D7A3", "3040-30FF", "4E00-9FFF", ...PUNCT], preferredFor: ["kana", "han"] },
    KR: { coverage: ["AC00-D7A3", "1100-11FF", "3130-318F", ...DIGITS, ...PUNCT], preferredFor: ["hangul"] },
    LAT: { coverage: ["0041-005A", "0061-007A", ...PUNCT], preferredFor: ["latin"] },
  };
  const report = analyze({ fonts, chain: ["CJK", "KR", "LAT"], cues: [{ id: "c1", text: "가" }] });
  assert.equal(report.ok, true);
  const order = byCode(report, CODES.FALLBACK_ORDER);
  assert.equal(order.length, 1);
  assert.equal(order[0].severity, "warning");
  assert.equal(order[0].font, "KR");
  assert.deepEqual(order[0].details, { script: "hangul", before: "CJK" });
  assert.equal(report.cues[0].runs[0].font, "CJK"); // 실제로는 앞 폰트가 렌더링
});

test("도달 불가 폰트 경고: 앞선 폰트들의 합집합에 완전히 가려짐", () => {
  const fonts = {
    ...FONTS,
    KR_SUB: { coverage: ["AC00-AC02"], preferredFor: [] },
  };
  const report = analyze({ fonts, chain: ["KR", "KR_SUB", "JP", "LAT"], cues: [{ id: "c1", text: "가" }] });
  const unreachable = byCode(report, CODES.UNREACHABLE_FONT);
  assert.equal(unreachable.length, 1);
  assert.equal(unreachable[0].severity, "warning");
  assert.equal(unreachable[0].font, "KR_SUB");
  assert.equal(report.cues[0].runs[0].font, "KR");
});

test("체인 오류: 알 수 없는 폰트(오류)와 중복 폰트(경고)", () => {
  const report = analyze({
    fonts: FONTS,
    chain: ["KR", "Ghost", "KR", "JP"],
    cues: [{ id: "c1", text: "가" }],
  });
  assert.equal(report.ok, false);
  const unknown = byCode(report, CODES.UNKNOWN_FONT);
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].severity, "error");
  assert.equal(unknown[0].font, "Ghost");
  const dup = byCode(report, CODES.DUPLICATE_FONT);
  assert.equal(dup.length, 1);
  assert.equal(dup[0].severity, "warning");
  assert.deepEqual(report.chain.chain, ["KR", "JP"]);
  assert.equal(report.cues[0].runs[0].font, "KR");
});

test("한·영·일 혼합 구간: 폰트 전환(run/switch)과 혼합 감지", () => {
  const report = analyze({
    fonts: FONTS,
    chain: CHAIN,
    cues: [{ id: "c1", text: "안녕 Hello こんにちは" }],
  });
  assert.equal(report.ok, true);
  assert.deepEqual(report.issues, []);
  const cue = report.cues[0];
  assert.equal(cue.mixedScript, true);
  assert.deepEqual(cue.scripts, ["hangul", "latin", "kana"]);
  assert.deepEqual(
    cue.runs.map((r) => [r.font, r.text]),
    [
      ["KR", "안녕 "],
      ["LAT", "Hello "],
      ["JP", "こんにちは"],
    ],
  );
  assert.equal(cue.switches.length, 2);
  assert.deepEqual(cue.switches.map((s) => [s.from, s.to, s.kind]), [
    ["KR", "LAT", "script"],
    ["LAT", "JP", "script"],
  ]);
  assert.equal(report.summary.switches, 2);
});

test("과도한 폰트 전환 경고 (기본 임계값 2 초과)", () => {
  const report = analyze({
    fonts: FONTS,
    chain: ["KR", "LAT"],
    cues: [{ id: "c1", text: "A가A가A" }],
  });
  assert.equal(report.ok, true);
  assert.equal(report.cues[0].switches.length, 4);
  const warn = byCode(report, CODES.FONT_SWITCH_EXCESSIVE);
  assert.equal(warn.length, 1);
  assert.equal(warn[0].severity, "warning");
  assert.deepEqual(warn[0].details, { switches: 4, max: 2 });
  // 옵션으로 임계값 조정 가능
  const relaxed = analyze({ fonts: FONTS, chain: ["KR", "LAT"], cues: [{ id: "c1", text: "A가A가A" }] }, { maxSwitchesPerCue: 5 });
  assert.equal(byCode(relaxed, CODES.FONT_SWITCH_EXCESSIVE).length, 0);
});

test("같은 문자권이 여러 폰트로 나뉘는 경우 경고", () => {
  const fonts = {
    KR1: { coverage: ["AC00", ...PUNCT], preferredFor: [] },
    KR2: { coverage: ["AC01", ...PUNCT], preferredFor: [] },
  };
  const report = analyze({ fonts, chain: ["KR1", "KR2"], cues: [{ id: "c1", text: "가각" }] });
  assert.equal(report.ok, true);
  const warn = byCode(report, CODES.SCRIPT_FONT_INCONSISTENT);
  assert.equal(warn.length, 1);
  assert.equal(warn[0].severity, "warning");
  assert.deepEqual(warn[0].details, { script: "hangul", fonts: ["KR1", "KR2"] });
  assert.equal(report.cues[0].switches[0].kind, "font");
});

test("공백·빈 문자열: 중립 처리, 전환/누락 아님", () => {
  const blank = analyze({ fonts: FONTS, chain: CHAIN, cues: [{ id: "c1", text: "   " }] });
  assert.equal(blank.ok, true);
  assert.deepEqual(blank.issues, []);
  assert.equal(blank.cues[0].runs.length, 0);
  assert.equal(blank.summary.chars, 0);

  const empty = analyze({ fonts: FONTS, chain: CHAIN, cues: [{ id: "c1", text: "" }] });
  assert.deepEqual(empty.issues, []);

  const padded = analyze({ fonts: FONTS, chain: CHAIN, cues: [{ id: "c1", text: "  가 나  " }] });
  assert.equal(padded.ok, true);
  assert.equal(padded.cues[0].runs.length, 1);
  assert.equal(padded.cues[0].runs[0].text, "  가 나  ");
});

test("빈 체인: 오류 코드 EMPTY_CHAIN + 모든 글자 누락", () => {
  const report = analyze({ fonts: FONTS, chain: [], cues: [{ id: "c1", text: "가" }] });
  assert.equal(report.ok, false);
  assert.equal(byCode(report, CODES.EMPTY_CHAIN).length, 1);
  assert.equal(byCode(report, CODES.EMPTY_CHAIN)[0].severity, "error");
  assert.equal(byCode(report, CODES.MISSING_GLYPH).length, 1);
});

test("문자열 큐 약식 입력과 chars 리터럴 커버리지", () => {
  const fonts = { STAR: { coverage: [], chars: "★☆" } };
  const report = analyze({ fonts, chain: ["STAR"], cues: ["★☆"] });
  assert.equal(report.ok, true);
  assert.equal(report.cues[0].id, "cue-1");
  assert.equal(report.cues[0].runs[0].font, "STAR");
  assert.equal(report.cues[0].scripts.length, 0);
});

test("알 수 없는 preferredFor 스크립트 경고", () => {
  const table = normalizeFontTable({ X: { coverage: ["0041"], preferredFor: ["klingon"] } });
  const { issues } = checkChain(table, ["X"]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, CODES.UNKNOWN_SCRIPT);
  assert.equal(issues[0].severity, "warning");
});

test("순수 함수: 입력 객체를 변경하지 않음", () => {
  const input = {
    fonts: FONTS,
    chain: CHAIN,
    cues: [{ id: "c1", text: "안녕 Hello こんにちは 😀" }],
  };
  const snapshot = JSON.stringify(input);
  const first = analyze(input);
  const second = analyze(input);
  assert.equal(JSON.stringify(input), snapshot);
  assert.deepEqual(first, second);
});

test("여러 큐 요약 집계", () => {
  const report = analyze({
    fonts: FONTS,
    chain: CHAIN,
    cues: [
      { id: "c1", text: "안녕" },
      { id: "c2", text: "Hello" },
      { id: "c3", text: "こんにちは𝄞" },
    ],
  });
  assert.equal(report.summary.cues, 3);
  assert.equal(report.summary.errors, 1);
  assert.equal(report.summary.missingGlyphs, 1);
  assert.equal(report.summary.tofuRanges, 1);
  assert.equal(report.summary.chars, 13);
  assert.equal(report.ok, false);
  assert.ok(codesOf(report).includes(CODES.MISSING_GLYPH));
});

// ── 보강: 경계·오류 케이스 ───────────────────────────────────

test("문자권 분류 경계값", () => {
  assert.equal(classifyScript(0x10ffff), "other");
  assert.equal(classifyScript(0xac00), "hangul");
  assert.equal(classifyScript(0xd7a3), "hangul");
  assert.equal(classifyScript(0xd7a4), "other");
  assert.equal(classifyScript(0xd7b0), "hangul");
  assert.equal(classifyScript(0x3040), "kana");
  assert.equal(classifyScript(0x30ff), "kana");
  assert.equal(classifyScript(0x4dbf), "han");
  assert.equal(classifyScript(0x4dc0), "other");
  assert.equal(classifyScript(0xff65), "punct");
  assert.equal(classifyScript(0xff66), "kana");
  assert.equal(classifyScript(0x00c0), "latin");
  assert.equal(classifyScript(0x0030), "digit");
  assert.equal(classifyScript(0x002f), "punct");
  assert.equal(classifyScript(0x007f), "other");
});

test("커버리지 파싱 오류: 잘못된 hex·역순·범위 초과·다중 하이픈", () => {
  const bad = (coverage) => () => normalizeFontTable({ X: { coverage } });
  assert.throws(bad(["ZZ"]), /invalid hex codepoint/);
  assert.throws(bad([""]), /invalid hex codepoint/);
  assert.throws(bad(["0041-"]), /invalid hex codepoint/);
  assert.throws(bad(["0041-0030"]), /invalid range/);
  assert.throws(bad(["0041-005A-0060"]), /invalid range/);
  assert.throws(bad([0x110000]), /invalid codepoint/);
  assert.throws(bad([-1]), /invalid codepoint/);
  assert.throws(bad([1.5]), /invalid codepoint/);
  assert.throws(bad(["110000"]), /invalid codepoint/);
  assert.throws(bad([[0x41, 0x110000]]), /invalid codepoint/);
  assert.throws(bad([[-1, 0x41]]), /invalid codepoint/);
  assert.throws(bad([[0x41, 66.5]]), /invalid codepoint/);
  assert.throws(bad([[0x5a, 0x41]]), /invalid range/);
  assert.throws(bad([[0x41, "ZZ"]]), /invalid hex codepoint/);
  assert.throws(bad([[0x41]]), /invalid coverage entry/);
  assert.throws(bad([[0x41, 0x42, 0x43]]), /invalid coverage entry/);
  assert.throws(bad([{}]), /invalid coverage entry/);
  // 정상 경계는 통과
  const table = normalizeFontTable({ X: { coverage: [0, "10FFFF", [0x41, "5A"], " 0041 - 005A "] } });
  assert.deepEqual(table.get("X").ranges, [[0, 0], [0x41, 0x5a], [0x10ffff, 0x10ffff]]);
});

test("폰트 정의 타입 오류와 null 폰트 표 호환", () => {
  assert.equal(normalizeFontTable(null).size, 0);
  assert.equal(normalizeFontTable(undefined).size, 0);
  assert.throws(() => normalizeFontTable([]), /fonts must be an object/);
  assert.throws(() => normalizeFontTable("KR"), /fonts must be an object/);
  assert.throws(() => normalizeFontTable({ X: null }), /invalid font definition/);
  assert.throws(() => normalizeFontTable({ X: [] }), /invalid font definition/);
  assert.throws(() => normalizeFontTable({ X: { coverage: "0041" } }), /coverage must be an array/);
  assert.throws(() => normalizeFontTable({ X: { chars: 123 } }), /chars must be a string/);
  assert.throws(() => normalizeFontTable({ X: { preferredFor: "hangul" } }), /preferredFor must be an array/);
  // analyze({ fonts: null }) 는 원본처럼 빈 표로 처리
  const report = analyze({ fonts: null, chain: [], cues: [] });
  assert.equal(byCode(report, CODES.EMPTY_CHAIN).length, 1);
});

test("빈 문자열 폰트 이름도 유효한 폰트로 처리 (버그 수정)", () => {
  const fonts = {
    "": { coverage: ["0041"] },
    B: { coverage: ["0042", "0041"], preferredFor: ["latin"] },
  };
  const report = analyze({ fonts, chain: ["", "B"], cues: [{ id: "c1", text: "AB" }] });
  const cue = report.cues[0];
  assert.equal(cue.runs.length, 2);
  assert.deepEqual(cue.switches.map((s) => [s.from, s.to, s.kind]), [["", "B", "font"]]);
  const inconsistent = byCode(report, CODES.SCRIPT_FONT_INCONSISTENT);
  assert.equal(inconsistent.length, 1);
  assert.deepEqual(inconsistent[0].details, { script: "latin", fonts: ["", "B"] });
  // 빈 이름이 앞선 폰트로서 FALLBACK_ORDER 를 가리는 경우
  const order = byCode(report, CODES.FALLBACK_ORDER);
  assert.equal(order.length, 1);
  assert.deepEqual(order[0].details, { script: "latin", before: "" });
});

test("maxSwitchesPerCue 검증과 경계값", () => {
  const base = { fonts: FONTS, chain: ["KR", "LAT"], cues: [{ id: "c1", text: "A가A" }] };
  for (const bad of [-1, 1.5, NaN, Infinity, "2"]) {
    assert.throws(() => analyze(base, { maxSwitchesPerCue: bad }), /maxSwitchesPerCue/);
  }
  // 전환 2회 == 임계값 2 → 경고 없음
  assert.equal(byCode(analyze(base, { maxSwitchesPerCue: 2 }), CODES.FONT_SWITCH_EXCESSIVE).length, 0);
  // 임계값 1 초과 → 경고
  assert.equal(byCode(analyze(base, { maxSwitchesPerCue: 1 }), CODES.FONT_SWITCH_EXCESSIVE).length, 1);
  // 임계값 0: 전환이 1회라도 있으면 경고
  assert.equal(byCode(analyze(base, { maxSwitchesPerCue: 0 }), CODES.FONT_SWITCH_EXCESSIVE).length, 1);
  // undefined 옵션은 기본값 2로 복귀
  assert.equal(byCode(analyze(base, { maxSwitchesPerCue: undefined }), CODES.FONT_SWITCH_EXCESSIVE).length, 0);
  assert.equal(byCode(analyze(base, null), CODES.FONT_SWITCH_EXCESSIVE).length, 0);
});

test("공백으로 분리된 누락 구간은 별도 두부 위험 구간", () => {
  const report = analyze({ fonts: FONTS, chain: ["KR"], cues: [{ id: "c1", text: "가😀 🚀나" }] });
  const cue = report.cues[0];
  assert.equal(cue.tofuRanges.length, 2);
  assert.deepEqual(cue.tofuRanges[0], { start: 1, end: 1, text: "😀", codepoints: ["U+1F600"] });
  assert.deepEqual(cue.tofuRanges[1], { start: 3, end: 3, text: "🚀", codepoints: ["U+1F680"] });
  assert.equal(report.summary.missingGlyphs, 2);
  assert.equal(report.summary.tofuRanges, 2);
  assert.deepEqual(cue.runs.map((r) => [r.font, r.text]), [
    ["KR", "가"],
    [null, "😀 🚀"],
    ["KR", "나"],
  ]);
});

test("도달 불가 판정: 앞선 폰트 합집합의 인접 구간 병합", () => {
  const fonts = {
    A: { coverage: ["0041-004A"] },
    B: { coverage: ["004B-005A"] },
    C: { coverage: ["0041-005A"] },
  };
  const report = analyze({ fonts, chain: ["A", "B", "C"], cues: [{ id: "c1", text: "A" }] });
  const unreachable = byCode(report, CODES.UNREACHABLE_FONT);
  assert.equal(unreachable.length, 1);
  assert.equal(unreachable[0].font, "C");
  assert.equal(report.cues[0].runs[0].font, "A");
});

test("부분 커버는 도달 불가 아님", () => {
  const fonts = {
    A: { coverage: ["0041-0045"] },
    C: { coverage: ["0041-005A"] },
  };
  const report = analyze({ fonts, chain: ["A", "C"], cues: [{ id: "c1", text: "Z" }] });
  assert.equal(report.ok, true);
  assert.deepEqual(report.issues, []);
  assert.equal(report.cues[0].runs[0].font, "C");
});

test("미지 폰트만 있는 체인: EMPTY_CHAIN 이 아니라 UNKNOWN_FONT", () => {
  const report = analyze({ fonts: FONTS, chain: ["Ghost"], cues: [{ id: "c1", text: "가" }] });
  assert.equal(report.ok, false);
  assert.equal(byCode(report, CODES.UNKNOWN_FONT).length, 1);
  assert.equal(byCode(report, CODES.EMPTY_CHAIN).length, 0);
  assert.equal(byCode(report, CODES.MISSING_GLYPH).length, 1);
  assert.deepEqual(report.chain.chain, []);
});

test("체인 비배열·analyze 기본 입력", () => {
  const nonArray = analyze({ fonts: FONTS, chain: "KR", cues: [] });
  assert.equal(byCode(nonArray, CODES.EMPTY_CHAIN).length, 1);
  assert.deepEqual(nonArray.chain.chain, []);

  const empty = analyze();
  assert.equal(empty.ok, false);
  assert.equal(byCode(empty, CODES.EMPTY_CHAIN).length, 1);
  assert.deepEqual(empty.summary, { errors: 1, warnings: 0, cues: 0, chars: 0, missingGlyphs: 0, switches: 0, tofuRanges: 0 });
  assert.deepEqual(empty.cues, []);
});

test("숫자·문장부호는 mixedScript/scripts 에서 제외", () => {
  const report = analyze({ fonts: FONTS, chain: ["KR", "LAT"], cues: [{ id: "c1", text: "12!?" }] });
  assert.equal(report.ok, true);
  assert.deepEqual(report.cues[0].scripts, []);
  assert.equal(report.cues[0].mixedScript, false);
  assert.equal(report.cues[0].runs[0].font, "KR");
});

test("같은 숫자권이 여러 폰트로 나뉘면 경고 (원본 동작 유지)", () => {
  const fonts = {
    KR1: { coverage: ["0030-0035"] },
    KR2: { coverage: ["0036-0039"] },
  };
  const report = analyze({ fonts, chain: ["KR1", "KR2"], cues: [{ id: "c1", text: "09" }] });
  assert.equal(report.ok, true);
  const warn = byCode(report, CODES.SCRIPT_FONT_INCONSISTENT);
  assert.equal(warn.length, 1);
  assert.deepEqual(warn[0].details, { script: "digit", fonts: ["KR1", "KR2"] });
});

test("큐 항목 누락·비객체 기본값 처리", () => {
  const report = analyze({ fonts: FONTS, chain: CHAIN, cues: [null, { text: "가" }, {}] });
  assert.equal(report.ok, true);
  assert.equal(report.summary.cues, 3);
  assert.equal(report.summary.chars, 1);
  assert.deepEqual(report.cues.map((c) => [c.id, c.text]), [
    ["cue-1", ""],
    ["cue-2", "가"],
    ["cue-3", ""],
  ]);
});

test("chars 리터럴 비BMP(서로게이트 쌍) 처리", () => {
  const fonts = { EMOJI: { coverage: [], chars: "😀" } };
  const report = analyze({ fonts, chain: ["EMOJI"], cues: [{ id: "c1", text: "😀" }] });
  assert.equal(report.ok, true);
  assert.equal(report.cues[0].runs[0].font, "EMOJI");
  assert.deepEqual(report.cues[0].scripts, []);
  assert.equal(report.summary.chars, 1);
});

test("이슈 순서: 체인 이슈가 큐 이슈보다 먼저, 큐는 입력 순서", () => {
  const report = analyze({
    fonts: FONTS,
    chain: ["KR", "Ghost", "KR"],
    cues: [
      { id: "c1", text: "😀" },
      { id: "c2", text: "🚀" },
    ],
  });
  assert.deepEqual(codesOf(report), [
    CODES.UNKNOWN_FONT,
    CODES.DUPLICATE_FONT,
    CODES.MISSING_GLYPH,
    CODES.MISSING_GLYPH,
  ]);
  assert.deepEqual(report.issues.slice(2).map((i) => i.cueId), ["c1", "c2"]);
});
