// 몬타컷 자막 폰트 폴백·글리프 누락 검사기 (순수 함수, 외부 의존성 없음)
// 합성 데이터 전용. 네트워크/파일 IO 없음.
// 원본: ~/cb-work/montacut-subtitle-font-glyph-20261217/glyphcheck.mjs
// 판정 로직·임계값은 원본과 동일하게 유지. 변경점은 INTEGRATION.md 참고.

export const CODES = Object.freeze({
  EMPTY_CHAIN: "EMPTY_CHAIN",
  UNKNOWN_FONT: "UNKNOWN_FONT",
  DUPLICATE_FONT: "DUPLICATE_FONT",
  UNREACHABLE_FONT: "UNREACHABLE_FONT",
  FALLBACK_ORDER: "FALLBACK_ORDER",
  UNKNOWN_SCRIPT: "UNKNOWN_SCRIPT",
  MISSING_GLYPH: "MISSING_GLYPH",
  FONT_SWITCH_EXCESSIVE: "FONT_SWITCH_EXCESSIVE",
  SCRIPT_FONT_INCONSISTENT: "SCRIPT_FONT_INCONSISTENT",
});

const MAX_CODEPOINT = 0x10ffff;
const LETTER_SCRIPTS = new Set(["hangul", "kana", "han", "latin"]);

// 분류 순서 중요: 겹치지 않게 좁은 범위를 먼저 검사
const SCRIPT_RANGES = [
  ["hangul", [[0x1100, 0x11ff], [0x3130, 0x318f], [0xa960, 0xa97f], [0xac00, 0xd7a3], [0xd7b0, 0xd7ff]]],
  ["kana", [[0x3040, 0x309f], [0x30a0, 0x30ff], [0x31f0, 0x31ff], [0xff66, 0xff9f]]],
  ["han", [[0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff]]],
  ["latin", [[0x0041, 0x005a], [0x0061, 0x007a], [0x00c0, 0x024f]]],
  ["digit", [[0x0030, 0x0039]]],
  ["punct", [[0x0020, 0x002f], [0x003a, 0x0040], [0x005b, 0x0060], [0x007b, 0x007e], [0x2000, 0x206f], [0x3000, 0x303f], [0xff00, 0xff65]]],
];

const SCRIPT_RANGE_MAP = new Map(SCRIPT_RANGES);

function scriptRanges(script) {
  return SCRIPT_RANGE_MAP.get(script) || null;
}

export function classifyScript(cp) {
  for (const [name, ranges] of SCRIPT_RANGES) {
    for (const [a, b] of ranges) {
      if (cp >= a && cp <= b) return name;
    }
  }
  return "other";
}

function hex(cp) {
  return "U+" + cp.toString(16).toUpperCase().padStart(4, "0");
}

function parseHexToken(token) {
  const t = String(token).trim();
  if (!/^[0-9a-fA-F]+$/.test(t)) throw new Error(`invalid hex codepoint: ${token}`);
  const cp = parseInt(t, 16);
  if (cp > MAX_CODEPOINT) throw new Error(`invalid codepoint: ${token}`);
  return cp;
}

function parseRange(item) {
  if (typeof item === "number") {
    if (!Number.isInteger(item) || item < 0 || item > MAX_CODEPOINT) throw new Error(`invalid codepoint: ${item}`);
    return [item, item];
  }
  if (Array.isArray(item)) {
    if (item.length !== 2) throw new Error(`invalid coverage entry: ${JSON.stringify(item)}`);
    const a = typeof item[0] === "number" ? item[0] : parseHexToken(item[0]);
    const b = typeof item[1] === "number" ? item[1] : parseHexToken(item[1]);
    if (!Number.isInteger(a) || a < 0 || a > MAX_CODEPOINT) throw new Error(`invalid codepoint: ${item[0]}`);
    if (!Number.isInteger(b) || b < 0 || b > MAX_CODEPOINT) throw new Error(`invalid codepoint: ${item[1]}`);
    if (a > b) throw new Error(`invalid range: ${item[0]}-${item[1]}`);
    return [a, b];
  }
  if (typeof item === "string") {
    const t = item.trim();
    if (t.includes("-")) {
      const parts = t.split("-");
      if (parts.length !== 2) throw new Error(`invalid range: ${item}`);
      const lo = parseHexToken(parts[0]);
      const hi = parseHexToken(parts[1]);
      if (lo > hi) throw new Error(`invalid range: ${item}`);
      return [lo, hi];
    }
    const cp = parseHexToken(t);
    return [cp, cp];
  }
  throw new Error(`invalid coverage entry: ${JSON.stringify(item)}`);
}

function mergeRanges(ranges) {
  const sorted = ranges.map(([a, b]) => [a, b]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1) {
      if (b > last[1]) last[1] = b;
    } else {
      out.push([a, b]);
    }
  }
  return out;
}

// fonts: { name: { coverage: ["AC00-D7A3", [0x41,0x5a], 0x21], chars?: "★", preferredFor?: ["hangul"] } }
export function normalizeFontTable(fonts = {}) {
  const table = new Map();
  if (fonts === null) return table;
  if (typeof fonts !== "object" || Array.isArray(fonts)) {
    throw new Error("fonts must be an object map");
  }
  for (const [name, def] of Object.entries(fonts)) {
    if (def === null || typeof def !== "object" || Array.isArray(def)) {
      throw new Error(`invalid font definition: ${name}`);
    }
    if (def.coverage !== undefined && def.coverage !== null && !Array.isArray(def.coverage)) {
      throw new Error(`coverage must be an array: ${name}`);
    }
    if (def.chars !== undefined && def.chars !== null && typeof def.chars !== "string") {
      throw new Error(`chars must be a string: ${name}`);
    }
    if (def.preferredFor !== undefined && def.preferredFor !== null && !Array.isArray(def.preferredFor)) {
      throw new Error(`preferredFor must be an array: ${name}`);
    }
    const ranges = [];
    for (const item of def.coverage || []) ranges.push(parseRange(item));
    for (const ch of Array.from(def.chars || "")) {
      const cp = ch.codePointAt(0);
      ranges.push([cp, cp]);
    }
    table.set(name, {
      name,
      ranges: mergeRanges(ranges),
      preferredFor: [...(def.preferredFor || [])],
    });
  }
  return table;
}

export function coversRanges(ranges, cp) {
  for (const [a, b] of ranges) {
    if (cp < a) return false;
    if (cp >= a && cp <= b) return true;
  }
  return false;
}

function intersects(aRanges, bRanges) {
  let i = 0;
  let j = 0;
  while (i < aRanges.length && j < bRanges.length) {
    const [a1, a2] = aRanges[i];
    const [b1, b2] = bRanges[j];
    if (a2 < b1) i++;
    else if (b2 < a1) j++;
    else return true;
  }
  return false;
}

function hasUncoveredPoint(fontRanges, coveredRanges) {
  for (const [a, b] of fontRanges) {
    let cursor = a;
    for (const [c, d] of coveredRanges) {
      if (d < cursor) continue;
      if (c > b) break;
      if (c > cursor) return true;
      if (d + 1 > cursor) cursor = d + 1;
      if (cursor > b) break;
    }
    if (cursor <= b) return true;
  }
  return false;
}

export function checkChain(fontTable, chain) {
  const issues = [];
  const seen = new Set();
  const normalized = [];

  if (!Array.isArray(chain) || chain.length === 0) {
    issues.push({ severity: "error", code: CODES.EMPTY_CHAIN, message: "fallback chain is empty" });
    return { chain: [], issues };
  }

  for (const name of chain) {
    if (typeof name !== "string" || !fontTable.has(name)) {
      issues.push({
        severity: "error",
        code: CODES.UNKNOWN_FONT,
        font: name,
        message: `unknown font in chain: ${String(name)}`,
      });
      continue;
    }
    if (seen.has(name)) {
      issues.push({
        severity: "warning",
        code: CODES.DUPLICATE_FONT,
        font: name,
        message: `duplicate font in chain: ${name}`,
      });
      continue;
    }
    seen.add(name);
    normalized.push(name);
  }

  for (let i = 0; i < normalized.length; i++) {
    const name = normalized[i];
    const font = fontTable.get(name);
    const earlierNames = normalized.slice(0, i);

    for (const script of font.preferredFor) {
      const sr = scriptRanges(script);
      if (!sr) {
        issues.push({
          severity: "warning",
          code: CODES.UNKNOWN_SCRIPT,
          font: name,
          message: `font ${name} declares unknown preferred script: ${script}`,
          details: { script },
        });
        continue;
      }
      const shadowing = earlierNames.find((other) => intersects(fontTable.get(other).ranges, sr));
      if (shadowing !== undefined) {
        issues.push({
          severity: "warning",
          code: CODES.FALLBACK_ORDER,
          font: name,
          message: `preferred font ${name} for ${script} comes after ${shadowing}, which already covers part of ${script}`,
          details: { script, before: shadowing },
        });
      }
    }

    if (i > 0) {
      const covered = mergeRanges(earlierNames.flatMap((other) => fontTable.get(other).ranges));
      if (!hasUncoveredPoint(font.ranges, covered)) {
        issues.push({
          severity: "warning",
          code: CODES.UNREACHABLE_FONT,
          font: name,
          message: `font ${name} adds no new codepoints beyond earlier fonts`,
        });
      }
    }
  }

  return { chain: normalized, issues };
}

function resolveFont(table, chain, cp) {
  for (const name of chain) {
    const font = table.get(name);
    if (font && coversRanges(font.ranges, cp)) return name;
  }
  return null;
}

function analyzeCue(cue, table, chain, opts) {
  const chars = Array.from(cue.text);
  const entries = [];

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const cp = ch.codePointAt(0);
    if (/\s/u.test(ch)) {
      entries.push({ index: i, ch, cp, neutral: true });
      continue;
    }
    const script = classifyScript(cp);
    entries.push({
      index: i,
      ch,
      cp,
      neutral: false,
      script,
      font: resolveFont(table, chain, cp),
    });
  }

  const issues = [];

  // 글리프 누락 (오류) + 두부 위험 구간
  const tofuRanges = [];
  let openTofu = null;
  for (const e of entries) {
    const missing = !e.neutral && e.font === null;
    if (missing) {
      issues.push({
        severity: "error",
        code: CODES.MISSING_GLYPH,
        cueId: cue.id,
        index: e.index,
        message: `no font covers ${hex(e.cp)} (${e.ch}) in cue ${cue.id}`,
        details: { char: e.ch, codepoint: hex(e.cp), script: e.script },
      });
      if (openTofu && openTofu.end === e.index - 1) {
        openTofu.end = e.index;
        openTofu.text += e.ch;
        openTofu.codepoints.push(hex(e.cp));
      } else {
        openTofu = { start: e.index, end: e.index, text: e.ch, codepoints: [hex(e.cp)] };
        tofuRanges.push(openTofu);
      }
    } else {
      openTofu = null;
    }
  }

  // 같은 폰트 연속 구간(run)으로 묶기. 공백은 중립(전환 아님)이며 앞 구간에 붙는다.
  const runs = [];
  let prefix = "";
  for (const e of entries) {
    if (e.neutral) {
      if (runs.length > 0) runs[runs.length - 1].text += e.ch;
      else prefix += e.ch;
      continue;
    }
    const last = runs[runs.length - 1];
    if (last && last.font === e.font) {
      last.text += prefix + e.ch;
      prefix = "";
      last.end = e.index;
      if (!last.scripts.includes(e.script)) last.scripts.push(e.script);
    } else {
      runs.push({
        font: e.font,
        text: prefix + e.ch,
        start: e.index,
        end: e.index,
        scripts: [e.script],
      });
      prefix = "";
    }
  }

  // 폰트 전환 지점 (폰트 이름이 빈 문자열이어도 유효한 폰트로 취급: null 비교)
  const switches = [];
  for (let i = 1; i < runs.length; i++) {
    const prev = runs[i - 1];
    const curr = runs[i];
    if (prev.font !== null && curr.font !== null && prev.font !== curr.font) {
      const sameScript = prev.scripts.some((s) => curr.scripts.includes(s));
      switches.push({
        index: curr.start,
        from: prev.font,
        to: curr.font,
        kind: sameScript ? "font" : "script",
      });
    }
  }

  if (switches.length > opts.maxSwitchesPerCue) {
    issues.push({
      severity: "warning",
      code: CODES.FONT_SWITCH_EXCESSIVE,
      cueId: cue.id,
      message: `cue ${cue.id} has ${switches.length} font switches (max ${opts.maxSwitchesPerCue})`,
      details: { switches: switches.length, max: opts.maxSwitchesPerCue },
    });
  }

  // 같은 문자권(script)이 한 자막 안에서 여러 폰트로 렌더링되는 경우
  const fontsByScript = new Map();
  for (const e of entries) {
    if (e.neutral || e.font === null) continue;
    if (!fontsByScript.has(e.script)) fontsByScript.set(e.script, new Set());
    fontsByScript.get(e.script).add(e.font);
  }
  for (const [script, set] of fontsByScript) {
    if (set.size > 1) {
      const fonts = [...set];
      issues.push({
        severity: "warning",
        code: CODES.SCRIPT_FONT_INCONSISTENT,
        cueId: cue.id,
        message: `cue ${cue.id} renders script ${script} with multiple fonts: ${fonts.join(", ")}`,
        details: { script, fonts },
      });
    }
  }

  const scripts = [...new Set(entries.filter((e) => !e.neutral && LETTER_SCRIPTS.has(e.script)).map((e) => e.script))];
  const nonNeutral = entries.filter((e) => !e.neutral);

  return {
    report: {
      id: cue.id,
      text: cue.text,
      scripts,
      mixedScript: scripts.length > 1,
      runs,
      switches,
      tofuRanges,
      issues,
    },
    stats: {
      chars: nonNeutral.length,
      missingGlyphs: nonNeutral.filter((e) => e.font === null).length,
      switches: switches.length,
      tofuRanges: tofuRanges.length,
    },
  };
}

export function analyze(input, options = {}) {
  const { fonts = {}, chain = [], cues = [] } = input || {};
  const rawMax = options?.maxSwitchesPerCue;
  const maxSwitchesPerCue = rawMax === undefined ? 2 : rawMax;
  if (!Number.isInteger(maxSwitchesPerCue) || maxSwitchesPerCue < 0) {
    throw new Error(`maxSwitchesPerCue must be a non-negative integer: ${String(rawMax)}`);
  }
  const opts = { maxSwitchesPerCue };

  const table = normalizeFontTable(fonts);
  const chainResult = checkChain(table, chain);
  const validChain = chainResult.chain;
  const issues = [...chainResult.issues];
  const cueReports = [];
  const totals = { chars: 0, missingGlyphs: 0, switches: 0, tofuRanges: 0 };

  const list = Array.isArray(cues) ? cues : [];
  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    const cue =
      typeof raw === "string"
        ? { id: `cue-${i + 1}`, text: raw }
        : { id: raw?.id ?? `cue-${i + 1}`, text: raw?.text ?? "" };
    const { report, stats } = analyzeCue(cue, table, validChain, opts);
    cueReports.push(report);
    issues.push(...report.issues);
    totals.chars += stats.chars;
    totals.missingGlyphs += stats.missingGlyphs;
    totals.switches += stats.switches;
    totals.tofuRanges += stats.tofuRanges;
  }

  const errors = issues.filter((x) => x.severity === "error").length;
  const warnings = issues.filter((x) => x.severity === "warning").length;

  return {
    ok: errors === 0,
    summary: {
      errors,
      warnings,
      cues: cueReports.length,
      ...totals,
    },
    chain: { chain: validChain, issues: chainResult.issues },
    cues: cueReports,
    issues,
  };
}

export default analyze;
