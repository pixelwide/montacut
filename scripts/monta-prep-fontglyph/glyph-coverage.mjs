// 몬타컷 폰트 글리프 커버리지 검사기 (의존성 없는 Node ESM 순수 함수)
// 실제 폰트 바이너리(OTF/TTF)를 읽지 않는다. 호출자가 넘긴 코드포인트 집합이나
// cmap 덤프 JSON만 검사하므로 파일 IO·네트워크·시계 없이 동작한다.
// (자막 큐 단위 폰트 폴백 검사는 scripts/subtitle/glyphcheck.mjs 담당)

export const MAX_CODEPOINT = 0x10ffff;

// 샘플셋: 실제 폰트 커버리지 판정에 자주 쓰는 대표 문자.
// 문자열은 굽은 따옴표 없이 ASCII 따옴표/이스케이프로만 작성한다.
export const SAMPLE_SETS = Object.freeze({
  hangulSyllables: ["가", "각", "간", "힣", "뷁", "쀍", "똠", "쒫", "쫈", "힇"].join(""),
  hangulJamo: [
    "\u3131", "\u3134", "\u3142", "\u3147", "\u314F", "\u3163", // 호환 자모
    "\u1100", "\u1161", "\u11A8", "\u1102", "\u1165", "\u11B8", // 자모(초·중·종성)
  ].join(""),
  latin: ["A", "B", "C", "Z", "a", "b", "c", "z", "é", "ü", "ñ"].join(""),
  digits: ["0", "1", "5", "9"].join(""),
  punctuation: [
    ".", ",", "!", "?", "'", '"', "(", ")", "-", "/", ":", ";",
    "\u00B7", "\u2018", "\u2019", "\u201C", "\u201D", "\u2026", "\u2014",
    "\u3001", "\u3002", "\uFF0C",
  ].join(""),
  currency: ["₩", "$", "€", "¥", "£", "＄"].join(""),
});

// 카테고리별 기본 기대 기준선 (미달이면 미달로 집계)
export const DEFAULT_THRESHOLDS = Object.freeze({
  hangulSyllables: 1,
  hangulJamo: 0.5,
  latin: 1,
  digits: 1,
  punctuation: 0.8,
  currency: 0.5,
});

// 샘플셋을 전부 채워도 넓은 범위 자체가 비는 경우를 별도로 감시하는 참고 구간.
// (한국어 폰트 기준선은 완성형 11,172자 중 일부라 최소 기준선을 두지 않는다.
//  범위 비율은 정보용이며 ok 판정에는 categories 만 반영한다.)
export const BLOCK_RANGES = Object.freeze([
  Object.freeze({ id: "hangulA", label: "한글 완성형(AC00-D7A3)", start: 0xac00, end: 0xd7a3, minCoverage: 0 }),
]);

export function hexCodepoint(cp) {
  return "U+" + cp.toString(16).toUpperCase().padStart(4, "0");
}

function assertCodepoint(cp, label) {
  if (!Number.isInteger(cp) || cp < 0 || cp > MAX_CODEPOINT) {
    throw new Error(`invalid codepoint (${label}): ${String(cp)}`);
  }
  return cp;
}

function charSampleCodepoints(text) {
  return Array.from(text, (ch) => ch.codePointAt(0));
}

// 샘플셋 id 목록(정의 순서 고정)
export function sampleSetIds() {
  return Object.keys(SAMPLE_SETS);
}

// 샘플셋 문자열 -> 코드포인트 배열
export function sampleSetCodepoints(id) {
  if (!Object.prototype.hasOwnProperty.call(SAMPLE_SETS, id)) {
    throw new Error(`unknown sample set: ${String(id)}`);
  }
  return charSampleCodepoints(SAMPLE_SETS[id]);
}

// 선택한 샘플셋의 모든 코드포인트를 중복 제거해 하나의 집합으로 합친다.
export function buildSampleCodepoints(ids = sampleSetIds()) {
  const list = Array.isArray(ids) ? ids : [ids];
  if (list.length === 0) throw new Error("sample set list must not be empty");
  const seen = new Set();
  for (const id of list) {
    for (const cp of sampleSetCodepoints(id)) seen.add(cp);
  }
  return [...seen].sort((a, b) => a - b);
}

// --------------------------- 코드포인트 입력 ---------------------------

function normalizeRangePart(value, label) {
  if (typeof value === "number") return assertCodepoint(value, label);
  if (typeof value === "string") {
    const t = value.trim();
    if (/^u\+/i.test(t)) return assertCodepoint(parseInt(t.slice(2), 16), label);
    if (/^0x/i.test(t)) return assertCodepoint(parseInt(t.slice(2), 16), label);
    if (/^[0-9a-f]+$/i.test(t)) return assertCodepoint(parseInt(t, 16), label);
  }
  throw new Error(`invalid codepoint (${label}): ${String(value)}`);
}

function parseRangeToken(token) {
  const t = String(token).trim();
  if (t.includes("-")) {
    const parts = t.split("-");
    if (parts.length !== 2) throw new Error(`invalid range: ${token}`);
    const lo = normalizeRangePart(parts[0], "range start");
    const hi = normalizeRangePart(parts[1], "range end");
    if (lo > hi) throw new Error(`invalid range: ${token}`);
    return [lo, hi];
  }
  const cp = normalizeRangePart(t, "codepoint");
  return [cp, cp];
}

const HEX_TOKEN_RE = /^(?:[uU]\+|0[xX])?[0-9a-fA-F]+$/;
const HEX_RANGE_RE = /^(?:[uU]\+|0[xX])?[0-9a-fA-F]+-(?:[uU]\+|0[xX])?[0-9a-fA-F]+$/;

function addRangeEntry(out, entry) {
  if (typeof entry === "number") {
    out.add(assertCodepoint(entry, "codepoint"));
    return;
  }
  if (typeof entry === "string") {
    const t = entry.trim();
    const isExplicitHex = /^(?:[uU]\+|0[xX])/.test(t) || t.includes("-");
    const isHexToken = HEX_TOKEN_RE.test(t) && (t.length >= 2 || /[0-9]/.test(t));
    if (isExplicitHex || isHexToken) {
      const [lo, hi] = parseRangeToken(t);
      for (let cp = lo; cp <= hi; cp++) out.add(cp);
      return;
    }
    for (const ch of entry) out.add(ch.codePointAt(0));
    return;
  }
  if (Array.isArray(entry)) {
    if (entry.length !== 2) throw new Error(`invalid range entry: ${JSON.stringify(entry)}`);
    const lo = normalizeRangePart(entry[0], "range start");
    const hi = normalizeRangePart(entry[1], "range end");
    if (lo > hi) throw new Error(`invalid range entry: ${JSON.stringify(entry)}`);
    for (let cp = lo; cp <= hi; cp++) out.add(cp);
    return;
  }
  if (entry && typeof entry === "object") {
    const lo = normalizeRangePart(entry.start ?? entry.lo ?? entry.from, "range start");
    const hi = normalizeRangePart(entry.end ?? entry.hi ?? entry.to, "range end");
    if (lo > hi) throw new Error(`invalid range entry: ${JSON.stringify(entry)}`);
    for (let cp = lo; cp <= hi; cp++) out.add(cp);
    return;
  }
  throw new Error(`invalid range entry: ${JSON.stringify(entry)}`);
}

/**
 * 여러 형태의 커버리지 입력을 코드포인트 집합으로 정규화한다.
 * 지원: 배열(문자열 "가나다" / "AC00-D7A3" / "U+AC00" / 숫자 / [lo, hi] / {start, end}),
 *       문자열(전체가 문자 또는 hex 범위), Set.
 */
export function toCodepointSet(input) {
  const out = new Set();
  if (input === undefined || input === null) return out;
  if (input instanceof Set) {
    for (const cp of input) out.add(assertCodepoint(cp, "set item"));
    return out;
  }
  if (typeof input === "string") {
    const t = input.trim();
    if (t === "") return out;
    // 명시적 hex 표기(U+/0x), 범위(-), 또는 2자 이상 hex 토큰 목록만 hex로 해석한다.
    // "A", "face", "123" 같은 일반 텍스트는 문자 그대로 코드포인트로 취급한다.
    const tokens = t.split(/[\s,]+/).filter(Boolean);
    const allHexTokens = tokens.length > 0
      && tokens.every((token) => HEX_TOKEN_RE.test(token) || HEX_RANGE_RE.test(token));
    const hasExplicitHex = /[-,]/.test(t)
      || tokens.some((token) => /^(?:[uU]\+|0[xX])/.test(token));
    const multiHexTokens = tokens.length > 1
      && allHexTokens
      && tokens.every((token) => token.length >= 2);
    if (hasExplicitHex || multiHexTokens) {
      for (const token of tokens) addRangeEntry(out, token);
      return out;
    }
    for (const cp of charSampleCodepoints(input)) out.add(cp);
    return out;
  }
  if (Array.isArray(input)) {
    for (const entry of input) addRangeEntry(out, entry);
    return out;
  }
  throw new Error(`invalid codepoint set: ${JSON.stringify(input)}`);
}

// --------------------------- cmap 덤프 입력 ---------------------------

/**
 * cmap 덤프 JSON을 코드포인트 집합으로 정규화한다.
 * 지원 형태: 코드포인트 배열 / { codepoints } / { chars } / { ranges } /
 *   { glyphs: [{glyphId|cid|gid, codepoint|cp|code}] } / { format4: { segments } } /
 *   { cmap: <위 형태> }. glyphId 0(.notdef)과 금지된 글리프는 미커버로 본다.
 */
export function fromCmapDump(dump) {
  if (dump === undefined || dump === null) return new Set();
  if (dump instanceof Set) return toCodepointSet(dump);
  if (typeof dump === "string" || Array.isArray(dump)) return toCodepointSet(dump);
  if (typeof dump !== "object") throw new Error(`invalid cmap dump: ${JSON.stringify(dump)}`);

  if (dump.cmap !== undefined) return fromCmapDump(dump.cmap);

  const out = new Set();
  if (dump.codepoints !== undefined) {
    for (const cp of toCodepointSet(dump.codepoints)) out.add(cp);
  }
  if (dump.chars !== undefined) {
    for (const cp of toCodepointSet(dump.chars)) out.add(cp);
  }
  if (dump.ranges !== undefined) {
    if (!Array.isArray(dump.ranges)) throw new Error("ranges must be an array");
    for (const range of dump.ranges) {
      if (range && typeof range === "object" && typeof range.range === "string") {
        if (range.glyphId === 0) continue; // .notdef 는 커버리지 아님
        addRangeEntry(out, range.range);
        continue;
      }
      addRangeEntry(out, range);
    }
  }
  if (dump.glyphs !== undefined) {
    if (!Array.isArray(dump.glyphs)) throw new Error("glyphs must be an array");
    for (const glyph of dump.glyphs) {
      if (glyph === null || typeof glyph !== "object") {
        throw new Error(`invalid glyph entry: ${JSON.stringify(glyph)}`);
      }
      if (glyph.glyphId === 0 || glyph.gid === 0 || glyph.cid === 0) continue; // 금지된 글리프는 미커버
      if (glyph.codepoint !== undefined) out.add(assertCodepoint(glyph.codepoint, "glyph codepoint"));
      else if (glyph.cp !== undefined) out.add(assertCodepoint(glyph.cp, "glyph cp"));
      else if (glyph.code !== undefined) out.add(assertCodepoint(glyph.code, "glyph code"));
      // glyphId 0 이 아니면 코드포인트 없는 항목(예: 렌더 전용 글리프)은 조용히 건너뛴다.
    }
  }
  if (dump.format4 && Array.isArray(dump.format4.segments)) {
    for (const seg of dump.format4.segments) {
      if (seg === null || typeof seg !== "object") continue;
      if (seg.glyphId === 0) continue;
      const lo = normalizeRangePart(seg.start ?? seg.startCode, "segment start");
      const hi = normalizeRangePart(seg.end ?? seg.endCode, "segment end");
      if (lo > hi) throw new Error(`invalid segment: ${JSON.stringify(seg)}`);
      for (let cp = lo; cp <= hi; cp++) out.add(cp);
    }
  }
  return out;
}

// --------------------------- 커버리지 리포트 ---------------------------

function pct(covered, total) {
  if (total === 0) return 1;
  return covered / total;
}

function countRange(set, start, end) {
  let total = 0;
  let covered = 0;
  for (let cp = start; cp <= end; cp++) {
    total++;
    if (set.has(cp)) covered++;
  }
  return { total, covered };
}

function sampleSummary(set, ids) {
  const seen = new Set();
  let total = 0;
  let covered = 0;
  for (const id of ids) {
    for (const cp of sampleSetCodepoints(id)) {
      if (seen.has(cp)) continue;
      seen.add(cp);
      total++;
      if (set.has(cp)) covered++;
    }
  }
  return { total, covered, ratio: pct(covered, total) };
}

/**
 * 코드포인트 집합에 대한 커버리지 리포트를 만든다.
 * @param {Set<number>|Iterable<number>|object|string} input 코드포인트 집합 또는 cmap 덤프 JSON
 * @param {object} [options]
 * @param {boolean} [options.cmap] input을 cmap 덤프로 해석
 * @param {string[]} [options.sets] 검사할 샘플셋 id(기본 전체)
 * @param {Record<string, number>} [options.thresholds] 카테고리별 기대 커버율(0~1) 덮어쓰기
 * @param {boolean} [options.includeMissing] 샘플셋별 누락 코드포인트 목록 포함
 */
export function coverageReport(input, options = {}) {
  const opts = normalizeOptions(options);
  const set = opts.cmap ? fromCmapDump(input) : toCodepointSet(input);
  const ids = opts.sets === undefined ? sampleSetIds() : (Array.isArray(opts.sets) ? opts.sets : [opts.sets]);
  if (ids.length === 0) throw new Error("sets must not be empty");
  for (const id of ids) sampleSetCodepoints(id); // 미지 id 조기 검출

  const thresholds = { ...DEFAULT_THRESHOLDS };
  if (opts.thresholds && typeof opts.thresholds === "object") {
    for (const [k, v] of Object.entries(opts.thresholds)) {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) {
        throw new Error(`invalid threshold for ${k}: ${String(v)}`);
      }
      thresholds[k] = v;
    }
  }

  const categories = ids.map((id) => {
    const sample = sampleSummary(set, [id]);
    const threshold = thresholds[id] ?? 0;
    const missing = [];
    if (opts.includeMissing) {
      for (const cp of sampleSetCodepoints(id)) {
        if (!set.has(cp)) missing.push({ codepoint: hexCodepoint(cp), cp });
      }
    }
    return {
      id,
      total: sample.total,
      covered: sample.covered,
      ratio: sample.ratio,
      percentage: Math.round(sample.ratio * 1000) / 10,
      threshold,
      ok: sample.ratio >= threshold,
      ...(opts.includeMissing ? { missing } : {}),
    };
  });

  const blocks = BLOCK_RANGES.map((range) => {
    const { total, covered } = countRange(set, range.start, range.end);
    const ratio = pct(covered, total);
    return {
      id: range.id,
      label: range.label,
      start: range.start,
      end: range.end,
      total,
      covered,
      ratio,
      percentage: Math.round(ratio * 1000) / 10,
      threshold: range.minCoverage,
    };
  });

  const totalSamples = categories.reduce((n, c) => n + c.total, 0);
  const coveredSamples = categories.reduce((n, c) => n + c.covered, 0);

  return {
    ok: categories.every((c) => c.ok),
    codepointCount: set.size,
    totalSamples,
    coveredSamples,
    ratio: pct(coveredSamples, totalSamples),
    categories,
    blocks,
  };
}

// undefined/null/비객체 옵션은 모두 기본값으로 처리한다.
function normalizeOptions(options) {
  if (options === undefined || options === null || typeof options !== "object" || Array.isArray(options)) {
    return {};
  }
  return options;
}

const CATEGORY_LABEL = {
  hangulSyllables: "한글 완성형",
  hangulJamo: "한글 자모",
  latin: "라틴",
  digits: "숫자",
  punctuation: "문장부호",
  currency: "통화 기호",
};

export function formatCoverageReport(report) {
  const lines = [];
  lines.push("# 몬타컷 폰트 글리프 커버리지 리포트");
  lines.push("");
  lines.push(`- 판정: **${report.ok ? "통과" : "미달"}**`);
  lines.push(`- 코드포인트 수: ${report.codepointCount}`);
  lines.push(
    `- 샘플 커버리지: ${report.coveredSamples}/${report.totalSamples} (${Math.round(report.ratio * 1000) / 10}%)`,
  );
  lines.push("");
  lines.push("## 샘플셋별 커버리지");
  lines.push("");
  lines.push("| 샘플셋 | 항목 | 커버 | 비율 | 기준 | 판정 |");
  lines.push("| --- | --- | --- | --- | --- | --- |");
  for (const c of report.categories) {
    const label = CATEGORY_LABEL[c.id] ? `${CATEGORY_LABEL[c.id]}(${c.id})` : c.id;
    lines.push(
      `| ${label} | ${c.total} | ${c.covered} | ${c.percentage}% | ${Math.round(c.threshold * 1000) / 10}% | ${c.ok ? "통과" : "미달"} |`,
    );
  }
  lines.push("");
  lines.push("## 범위 커버리지");
  lines.push("");
  lines.push("| 범위 | 커버 | 비율 |");
  lines.push("| --- | --- | --- |");
  for (const b of report.blocks) {
    lines.push(`| ${b.label} | ${b.covered}/${b.total} | ${b.percentage}% |`);
  }
  lines.push("");
  return lines.join("\n");
}
