import test from "node:test";
import assert from "node:assert/strict";

import {
  BLOCK_RANGES,
  DEFAULT_THRESHOLDS,
  MAX_CODEPOINT,
  SAMPLE_SETS,
  buildSampleCodepoints,
  coverageReport,
  formatCoverageReport,
  fromCmapDump,
  hexCodepoint,
  sampleSetCodepoints,
  sampleSetIds,
  toCodepointSet,
} from "./glyph-coverage.mjs";

const cpOf = (ch) => ch.codePointAt(0);

test("샘플셋 기본 정의: 여섯 카테고리와 한글 완성형/자모/라틴/숫자/문장부호/통화", () => {
  assert.deepEqual(sampleSetIds(), [
    "hangulSyllables",
    "hangulJamo",
    "latin",
    "digits",
    "punctuation",
    "currency",
  ]);
  assert.deepEqual(Object.keys(DEFAULT_THRESHOLDS), sampleSetIds());

  const syllables = sampleSetCodepoints("hangulSyllables");
  assert.ok(syllables.length > 0);
  for (const cp of syllables) {
    assert.ok(cp >= 0xac00 && cp <= 0xd7a3, `${hexCodepoint(cp)} 완성형 범위 밖`);
  }
  assert.ok(syllables.includes(0xac00)); // 가
  assert.ok(syllables.includes(0xd7a3)); // 힣

  const jamo = sampleSetCodepoints("hangulJamo");
  assert.ok(jamo.some((cp) => cp >= 0x3130 && cp <= 0x318f));
  assert.ok(jamo.some((cp) => cp >= 0x1100 && cp <= 0x11ff));

  for (const cp of sampleSetCodepoints("digits")) assert.ok(cp >= 0x30 && cp <= 0x39);
  for (const cp of sampleSetCodepoints("latin")) {
    assert.ok((cp >= 0x41 && cp <= 0x7a) || (cp >= 0xc0 && cp <= 0x24f));
  }
  const currency = sampleSetCodepoints("currency").map(hexCodepoint);
  for (const want of ["U+20A9", "U+0024", "U+20AC", "U+00A5", "U+00A3"]) {
    assert.ok(currency.includes(want), `${want} 통화 샘플 누락`);
  }
  const punct = sampleSetCodepoints("punctuation").map(hexCodepoint);
  for (const want of ["U+002E", "U+003F", "U+2018", "U+3002"]) {
    assert.ok(punct.includes(want), `${want} 문장부호 샘플 누락`);
  }

  assert.equal(SAMPLE_SETS.hangulSyllables, Array.from(SAMPLE_SETS.hangulSyllables).join(""));
});

test("샘플셋 미지 id·빈 목록은 오류", () => {
  assert.throws(() => sampleSetCodepoints("nope"), /unknown sample set: nope/);
  assert.throws(() => buildSampleCodepoints([]), /must not be empty/);
  assert.throws(() => coverageReport([], { sets: "nope" }), /unknown sample set: nope/);
  assert.throws(() => coverageReport([], { sets: [] }), /must not be empty/);
});

test("buildSampleCodepoints: 선택 합집합, 중복 제거, 정렬, 비변형", () => {
  const only = buildSampleCodepoints(["digits", "digits"]);
  assert.deepEqual(only, [0x30, 0x31, 0x35, 0x39]);
  const ordered = [...only].sort((a, b) => a - b);
  assert.deepEqual(only, ordered);

  const all = buildSampleCodepoints();
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(buildSampleCodepoints(), all); // 결정적
  // 합집합은 개별 샘플셋 코드포인트를 모두 포함한다
  for (const id of sampleSetIds()) {
    for (const cp of sampleSetCodepoints(id)) assert.ok(all.includes(cp));
  }
});

test("toCodepointSet: 문자·hex 토큰·범위·숫자·Set 입력 정규화", () => {
  const text = toCodepointSet("가나");
  assert.deepEqual([...text].sort(), [cpOf("가"), cpOf("나")]);

  const tokens = toCodepointSet("AC00-D7A3 30 U+0021");
  assert.ok(tokens.has(0xac00));
  assert.ok(tokens.has(0xd7a3));
  assert.equal(tokens.size, 0xd7a3 - 0xac00 + 3); // 범위 + 0x30 + 0x21

  const arr = toCodepointSet(["0041-0043", 0x30, [0x61, 0x62], { start: 0x21, end: 0x22 }]);
  assert.deepEqual([...arr].sort((a, b) => a - b), [0x21, 0x22, 0x30, 0x41, 0x42, 0x43, 0x61, 0x62]);

  const set = toCodepointSet(new Set([0x30]));
  assert.deepEqual([...set], [0x30]);

  assert.equal(toCodepointSet(undefined).size, 0);
  assert.equal(toCodepointSet(null).size, 0);
  assert.equal(toCodepointSet("").size, 0);
  assert.equal(toCodepointSet([]).size, 0);
});

test("toCodepointSet: 잘못된 입력은 오류", () => {
  assert.throws(() => toCodepointSet(5), /invalid codepoint set/);
  assert.throws(() => toCodepointSet([1.5]), /invalid codepoint/);
  assert.throws(() => toCodepointSet([-1]), /invalid codepoint/);
  assert.throws(() => toCodepointSet([MAX_CODEPOINT + 1]), /invalid codepoint/);
  assert.throws(() => toCodepointSet(["0041-005A-0060"]), /invalid range/);
  assert.throws(() => toCodepointSet(["005A-0041"]), /invalid range/);
  assert.throws(() => toCodepointSet([[0x41]]), /invalid range entry/);
  assert.throws(() => toCodepointSet([{ start: 0x41 }]), /invalid codepoint/);
  assert.throws(() => toCodepointSet([null]), /invalid range entry/);
  assert.throws(() => toCodepointSet(new Set(["0x41"])), /invalid codepoint/);
});

test("fromCmapDump: 배열·codepoints·ranges·glyphs·format4·중첩 cmap 지원", () => {
  const fromArray = fromCmapDump([0x30, "0041-0042"]);
  assert.deepEqual([...fromArray].sort((a, b) => a - b), [0x30, 0x41, 0x42]);

  const fromObject = fromCmapDump({
    codepoints: [0x30],
    ranges: ["0041-0042"],
    glyphs: [{ glyphId: 7, codepoint: 0x61 }],
  });
  assert.deepEqual([...fromObject].sort((a, b) => a - b), [0x30, 0x41, 0x42, 0x61]);

  const fromNested = fromCmapDump({ cmap: { chars: "가나" } });
  assert.deepEqual([...fromNested].sort(), [cpOf("가"), cpOf("나")]);

  const fromFormat4 = fromCmapDump({
    format4: {
      segments: [
        { start: 0xac00, end: 0xac05, glyphId: 3 },
        { start: 0x30, end: 0x39, glyphId: 0 },
      ],
    },
  });
  assert.equal(fromFormat4.size, 6);
  assert.ok(fromFormat4.has(0xac00) && fromFormat4.has(0xac05));
  assert.ok(!fromFormat4.has(0x30)); // .notdef 세그먼트는 제외
});

test("fromCmapDump: glyphId/gid/cid 0 은 항상 미커버로 제외", () => {
  const dump = {
    glyphs: [
      { glyphId: 0, codepoint: 0x30 },
      { gid: 0, cp: 0x31 },
      { cid: 0, code: 0x32 },
      { glyphId: 1, cp: 0x33 },
    ],
    ranges: [{ range: "0041-0042", glyphId: 0 }, { range: "0043-0044", glyphId: 5 }],
  };
  const set = fromCmapDump(dump);
  assert.deepEqual([...set].sort((a, b) => a - b), [0x33, 0x43, 0x44]);
});

test("fromCmapDump: 형식 오류는 오류", () => {
  assert.throws(() => fromCmapDump(5), /invalid cmap dump/);
  assert.throws(() => fromCmapDump({ ranges: "nope" }), /ranges must be an array/);
  assert.throws(() => fromCmapDump({ glyphs: {} }), /glyphs must be an array/);
  assert.throws(() => fromCmapDump({ glyphs: [null] }), /invalid glyph entry/);
  assert.throws(() => fromCmapDump({ glyphs: ["가"] }), /invalid glyph entry/);
  assert.throws(() => fromCmapDump({ glyphs: [{ glyphId: 1, codepoint: -1 }] }), /invalid codepoint/);
  assert.throws(() => fromCmapDump({ format4: { segments: [{ start: 0x2, end: 0x1 }] } }), /invalid segment/);
  assert.throws(() => fromCmapDump({ cmap: 5 }), /invalid cmap dump/);
});

test("coverageReport: 빈 입력은 모든 카테고리 미달, 0% 이지만 코드포인트 0", () => {
  const report = coverageReport([]);
  assert.equal(report.ok, false);
  assert.equal(report.codepointCount, 0);
  assert.equal(report.coveredSamples, 0);
  assert.ok(report.totalSamples > 0);
  assert.equal(report.ratio, 0);
  for (const c of report.categories) {
    assert.equal(c.covered, 0);
    assert.equal(c.percentage, 0);
    assert.equal(c.ok, false);
  }
});

test("coverageReport: 전체 샘플셋을 가지면 통과", () => {
  const report = coverageReport(buildSampleCodepoints());
  assert.equal(report.ok, true);
  assert.equal(report.coveredSamples, report.totalSamples);
  assert.equal(report.ratio, 1);
  for (const c of report.categories) {
    assert.equal(c.ok, true);
    assert.equal(c.percentage, 100);
    assert.equal(c.total, sampleSetCodepoints(c.id).length);
  }
});

test("coverageReport: 부분 커버리지와 임계값 판정", () => {
  const input = [0x30, 0x31, 0x35]; // 숫자 4종 중 3종 = 75%
  const report = coverageReport(input, { sets: ["digits"] });
  assert.equal(report.categories.length, 1);
  const digits = report.categories[0];
  assert.equal(digits.id, "digits");
  assert.equal(digits.covered, 3);
  assert.equal(digits.total, 4);
  assert.equal(digits.percentage, 75);
  assert.equal(digits.threshold, 1);
  assert.equal(digits.ok, false);
  assert.equal(report.ok, false);

  const relaxed = coverageReport(input, { sets: ["digits"], thresholds: { digits: 0.75 } });
  assert.equal(relaxed.categories[0].ok, true); // 경계값은 포함
  assert.equal(relaxed.ok, true);

  assert.throws(() => coverageReport(input, { thresholds: { digits: 1.5 } }), /invalid threshold/);
  assert.throws(() => coverageReport(input, { thresholds: { digits: -0.1 } }), /invalid threshold/);
  assert.throws(() => coverageReport(input, { thresholds: { digits: NaN } }), /invalid threshold/);
  assert.throws(() => coverageReport(input, { thresholds: { digits: "1" } }), /invalid threshold/);
});

test("coverageReport: sets 를 문자열 하나로도 넘길 수 있고 순서를 유지한다", () => {
  const report = coverageReport(buildSampleCodepoints(["latin", "currency"]), { sets: ["currency", "latin"] });
  assert.deepEqual(report.categories.map((c) => c.id), ["currency", "latin"]);
  assert.equal(report.ok, true);

  const single = coverageReport([], { sets: "digits" });
  assert.deepEqual(single.categories.map((c) => c.id), ["digits"]);
});

test("coverageReport: includeMissing 은 누락 샘플 문자만 담는다", () => {
  const report = coverageReport([0x30], { sets: ["digits"], includeMissing: true });
  const digits = report.categories[0];
  assert.deepEqual(
    digits.missing.map((m) => m.codepoint),
    ["U+0031", "U+0035", "U+0039"],
  );
  assert.deepEqual(digits.missing[0], { codepoint: "U+0031", cp: 0x31 });

  const full = coverageReport(buildSampleCodepoints(), { sets: ["digits"], includeMissing: true });
  assert.deepEqual(full.categories[0].missing, []);

  const hidden = coverageReport([0x30], { sets: ["digits"] });
  assert.equal("missing" in hidden.categories[0], false);
});

test("coverageReport: cmap 옵션으로 cmap 덤프 JSON을 직접 검사한다", () => {
  const dump = {
    format4: { segments: [{ start: 0xac00, end: 0xd7a3, glyphId: 1 }] },
    glyphs: buildSampleCodepoints().map((cp, i) => ({ glyphId: i + 1, codepoint: cp })),
  };
  const report = coverageReport(dump, { cmap: true });
  assert.equal(report.ok, true);
  // 샘플 65개 중 완성형 10개는 세그먼트와 겹치므로 합집합은 완성형 블록 + 나머지 55개
  assert.equal(report.codepointCount, 11172 + (65 - 10));
});

test("coverageReport: 완성형 블록 비율은 정보용이며 ok 판정에 영향을 주지 않는다", () => {
  assert.equal(BLOCK_RANGES.length, 1);
  const block = BLOCK_RANGES[0];
  assert.equal(block.start, 0xac00);
  assert.equal(block.end, 0xd7a3);

  const report = coverageReport(buildSampleCodepoints());
  assert.equal(report.ok, true); // 샘플만으로 통과
  const stats = report.blocks[0];
  assert.equal(stats.total, 11172);
  assert.equal(stats.covered, sampleSetCodepoints("hangulSyllables").length);
  assert.equal(stats.percentage, 0.1);
  assert.equal("ok" in stats, false);
});

test("coverageReport: 입력을 변경하지 않고 결정적이다", () => {
  const input = [0x30, { start: 0xac00, end: 0xac02 }, "0041-0042"];
  const snapshot = JSON.stringify(input);
  const first = coverageReport(input);
  assert.equal(JSON.stringify(input), snapshot);
  assert.deepEqual(coverageReport(input), first);
});

test("formatCoverageReport: 요약·표·판정 문구 포함", () => {
  const pass = formatCoverageReport(coverageReport(buildSampleCodepoints()));
  assert.match(pass, /^# 몬타컷 폰트 글리프 커버리지 리포트/);
  assert.match(pass, /판정: \*\*통과\*\*/);
  assert.match(pass, /100%/);
  assert.match(pass, /\| 한글 완성형\(hangulSyllables\) \| 10 \| 10 \| 100% \| 100% \| 통과 \|/);
  assert.match(pass, /\| 한글 완성형\(AC00-D7A3\) \| 10\/11172 \| 0\.1% \|/);

  const fail = formatCoverageReport(coverageReport([]));
  assert.match(fail, /판정: \*\*미달\*\*/);
  assert.match(fail, /\| 숫자\(digits\) \| 4 \| 0 \| 0% \| 100% \| 미달 \|/);
  assert.ok(pass.endsWith("\n"));
});

test("hexCodepoint 는 최소 4자리 대문자 hex", () => {
  assert.equal(hexCodepoint(0x30), "U+0030");
  assert.equal(hexCodepoint(0xac00), "U+AC00");
  assert.equal(hexCodepoint(0x10ffff), "U+10FFFF");
});
