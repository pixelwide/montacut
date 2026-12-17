/**
 * 자막 번역 확장률·표시 시간 정합 검사 로직.
 * 원본 subtitle_checker.py 의 판정 규칙·임계값·심각도를 동일하게 유지한다.
 */

import { EPS, Rules, target_lang } from "./trans-rules.mjs";
import { Finding, Report } from "./trans-report.mjs";

// 조사/접속사가 줄 첫머리에 홀로(공백 또는 줄끝과 함께) 나타나는 경우를 분리로 간주.
const KO_PARTICLE_RE =
  /^(은|는|이|가|을|를|에|에게|에서|으로|로|와|과|도|만|의|나)(?=\s|$)/u;
const KO_CONJUNCTION_RE =
  /^(그리고|하지만|그러나|그래서|또는|및|그런데)(?=\s|$)/u;
const EN_CONJUNCTION_RE =
  /^(and|but|or|so|because|that|which)(?=\s|$)/iu;

const NUMBER_RE = /\p{Nd}+(?:[.,]\p{Nd}+)*/gu;
const UNIT_RE =
  /\p{Nd}+(?:[.,]\p{Nd}+)*\s*(%|℃|°C|km\/h|km|kg|mg|cm|mm|ml|mL|L|g|m|s|min|h|원|개|명|회|초|분|시간|년|월|일|세|층|호|편)(?![A-Za-z])/gu;
const LATIN_TOKEN_RE = /[A-Za-z][A-Za-z0-9]*(?:[&.-][A-Za-z0-9]+)*/g;

// Python \d 와 동등하게 유니코드 십진 숫자(Nd)를 처리하기 위한 0~9 블록 시작 코드포인트.
const DIGIT_ZEROS = [
  0x30, 0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6,
  0xc66, 0xce6, 0xd66, 0xde6, 0xe50, 0xed0, 0xf20, 0x1040, 0x1090, 0x17e0,
  0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50,
  0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0xff10, 0x104a0,
  0x10d30, 0x11066, 0x110f0, 0x11136, 0x111d0, 0x112f0, 0x11450, 0x114d0,
  0x11650, 0x116c0, 0x11730, 0x118e0, 0x11950, 0x11c50, 0x11d50, 0x11da0,
  0x16a60, 0x16ac0, 0x16b50, 0x1d7ce, 0x1d7d8, 0x1d7e2, 0x1d7ec, 0x1d7f6,
  0x1e140, 0x1e2f0, 0x1e4f0, 0x1e950, 0x1fbf0,
];

function digitValue(codePoint) {
  for (const zero of DIGIT_ZEROS) {
    if (codePoint >= zero && codePoint <= zero + 9) return codePoint - zero;
  }
  return -1;
}

function toAsciiDigits(text) {
  let out = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    const value = digitValue(cp);
    out += value >= 0 ? String(value) : ch;
  }
  return out;
}

/** Python len(str) 처럼 코드 포인트 수를 센다. */
function charLen(text) {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

function round4(value) {
  return Math.round(value * 1e4) / 1e4;
}

/** Python str.splitlines() 대응 (유니코드 줄 경계, 끝 줄바꿈 뒤 빈 줄 없음). */
function splitLines(text) {
  if (text === "") return [];
  const parts = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (/[\r\n\v\f\x1c-\x1e\x85\u2028\u2029]$/.test(text)) parts.pop();
  return parts;
}

/** Python sorted() 와 같은 코드 포인트 순 비교. */
function compareCodePoints(a, b) {
  const aa = Array.from(a);
  const bb = Array.from(b);
  const len = Math.min(aa.length, bb.length);
  for (let i = 0; i < len; i++) {
    const ca = aa[i].codePointAt(0);
    const cb = bb[i].codePointAt(0);
    if (ca !== cb) return ca - cb;
  }
  return aa.length - bb.length;
}

/** 글자 수 계산. 기본은 공백/줄바꿈 제외. */
export function count_chars(text, include_spaces = false) {
  const s = String(text ?? "");
  if (include_spaces) {
    return charLen(s.replace(/\s+/g, " ").trim());
  }
  return charLen(s.replace(/\s+/g, ""));
}

/** '1,200' -> '1200', '01' -> '1' 처럼 숫자 표기를 정규화. */
export function normalize_number(token) {
  const cleaned = String(token).replaceAll(",", "");
  if (/^\p{Nd}+$/u.test(cleaned)) {
    const ascii = toAsciiDigits(cleaned);
    const stripped = ascii.replace(/^0+(?=\d)/, "");
    return stripped === "" ? "0" : stripped;
  }
  return cleaned;
}

export function extract_numbers(text) {
  const found = new Set();
  for (const m of String(text ?? "").matchAll(NUMBER_RE)) {
    found.add(normalize_number(m[0]));
  }
  return found;
}

export function extract_units(text) {
  const found = new Set();
  for (const m of String(text ?? "").matchAll(UNIT_RE)) {
    found.add(m[1].toLowerCase());
  }
  return found;
}

/**
 * 고유명사 후보 추출.
 * - 명시된 proper_nouns 중 원문에 등장하는 것
 * - 내부 대문자/약어(예: MontaCut, NASA)
 * - 문장 첫머리가 아닌 대문자 시작 라틴 토큰(예: Seoul)
 */
export function extract_proper_nouns(text, extra_terms = []) {
  const source = String(text ?? "");
  const found = new Set();
  for (const term of extra_terms) {
    if (term && source.includes(term)) found.add(term);
  }
  for (const m of source.matchAll(LATIN_TOKEN_RE)) {
    const token = m[0];
    if (charLen(token) < 2) continue;
    const hasInnerUpper = /[A-Z]/.test(token.slice(1));
    const isAcronym = !/[a-z]/.test(token);
    if (!(hasInnerUpper || isAcronym)) {
      if (!/^[A-Z]/.test(token)) continue;
      const before = source.slice(0, m.index).trimEnd();
      if (before === "" || ".!?\"'".includes(before.slice(-1))) continue;
    }
    found.add(token);
  }
  return found;
}

function containsToken(target, token) {
  const isAscii = /^[\x00-\x7F]*$/.test(token);
  if (isAscii && /^[A-Za-z0-9&.-]+$/.test(token)) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(
      `(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`,
    );
    return pattern.test(target);
  }
  return target.includes(token);
}

export function check_expansion(cue, rules) {
  const findings = [];
  const srcChars = count_chars(cue.source, rules.include_spaces);
  const tgtChars = count_chars(cue.target, rules.include_spaces);
  if (srcChars === 0) {
    findings.push(
      new Finding({
        code: "EXPANSION_EMPTY_SOURCE",
        severity: "warning",
        cue_id: cue.id,
        message: "원문이 비어 있어 확장률을 계산할 수 없습니다.",
        details: { lang_pair: cue.lang_pair },
      }),
    );
    return findings;
  }
  const range = Object.hasOwn(rules.expansion_ranges, cue.lang_pair)
    ? rules.expansion_ranges[cue.lang_pair]
    : rules.default_expansion_range;
  const [lo, hi] = range;
  const ratio = tgtChars / srcChars;
  const details = {
    ratio: round4(ratio),
    min: lo,
    max: hi,
    source_chars: srcChars,
    target_chars: tgtChars,
    lang_pair: cue.lang_pair,
  };
  if (ratio < lo - EPS) {
    findings.push(
      new Finding({
        code: "EXPANSION_TOO_LOW",
        severity: "warning",
        cue_id: cue.id,
        message: `확장률 ${ratio.toFixed(2)} 이 허용 하한 ${lo} 미만입니다.`,
        details,
      }),
    );
  } else if (ratio > hi + EPS) {
    findings.push(
      new Finding({
        code: "EXPANSION_TOO_HIGH",
        severity: "warning",
        cue_id: cue.id,
        message: `확장률 ${ratio.toFixed(2)} 이 허용 상한 ${hi} 초과입니다.`,
        details,
      }),
    );
  }
  return findings;
}

export function check_timing(cue, rules) {
  const findings = [];
  const duration = cue.end - cue.start;
  if (duration <= 0) {
    findings.push(
      new Finding({
        code: "TIMING_INVALID",
        severity: "error",
        cue_id: cue.id,
        message: `표시 시간이 유효하지 않습니다 (start=${cue.start}, end=${cue.end}).`,
        details: { start: cue.start, end: cue.end, duration },
      }),
    );
    return findings;
  }
  const tgtChars = count_chars(cue.target, rules.include_spaces);
  const cps = tgtChars / duration;
  if (cps > rules.cps_limit + EPS) {
    findings.push(
      new Finding({
        code: "CPS_EXCEEDED",
        severity: "error",
        cue_id: cue.id,
        message: `CPS ${cps.toFixed(2)} 가 상한 ${rules.cps_limit} 를 초과했습니다.`,
        details: {
          cps: round4(cps),
          limit: rules.cps_limit,
          duration,
          target_chars: tgtChars,
        },
      }),
    );
  }
  if (duration < rules.min_duration - EPS) {
    findings.push(
      new Finding({
        code: "DURATION_TOO_SHORT",
        severity: "warning",
        cue_id: cue.id,
        message: `표시 시간 ${duration.toFixed(3)}s 가 최소 ${rules.min_duration}s 미만입니다.`,
        details: { duration, min_duration: rules.min_duration },
      }),
    );
  }
  return findings;
}

function lineBreakToken(line, cue, rules) {
  const stripped = line.trimStart();
  if (stripped === "") return null;
  for (const token of rules.forbidden_line_starts) {
    if (
      stripped.startsWith(token) &&
      ["", " ", "\t"].includes(stripped.slice(token.length, token.length + 1))
    ) {
      // 단일 글자 조사는 공백/줄끝 동반 시에만 경고 (예: '이것' 오탐 방지)
      return token;
    }
  }
  const lang = target_lang(cue.lang_pair);
  if (lang.startsWith("ko")) {
    const m = stripped.match(KO_PARTICLE_RE) ?? stripped.match(KO_CONJUNCTION_RE);
    if (m) return m[1];
  } else if (lang.startsWith("en")) {
    const m = stripped.match(EN_CONJUNCTION_RE);
    if (m) return m[1];
  }
  return null;
}

export function check_lines(cue, rules) {
  const findings = [];
  const rawLines = splitLines(String(cue.target ?? ""));
  const lines = rawLines.length > 0 ? rawLines : [""];
  if (lines.length > rules.max_lines) {
    findings.push(
      new Finding({
        code: "LINE_COUNT_EXCEEDED",
        severity: "warning",
        cue_id: cue.id,
        message: `줄 수 ${lines.length} 가 상한 ${rules.max_lines} 를 초과했습니다.`,
        details: { lines: lines.length, max_lines: rules.max_lines },
      }),
    );
  }
  for (let i = 0; i < lines.length; i++) {
    const idx = i + 1;
    const line = lines[i];
    const n = count_chars(line, rules.include_spaces);
    if (n > rules.max_chars_per_line) {
      findings.push(
        new Finding({
          code: "LINE_TOO_LONG",
          severity: "warning",
          cue_id: cue.id,
          message: `${idx}번째 줄 글자 수 ${n} 이 상한 ${rules.max_chars_per_line} 초과입니다.`,
          details: {
            line: idx,
            chars: n,
            max_chars_per_line: rules.max_chars_per_line,
          },
        }),
      );
    }
    // 첫 줄은 "줄바꿈 뒤 분리"가 아니므로 2번째 줄부터만 검사한다(원본 오탐 수정).
    if (idx === 1) continue;
    const token = lineBreakToken(line, cue, rules);
    if (token !== null) {
      findings.push(
        new Finding({
          code: "LINE_BREAK_BEFORE_FUNCTION_WORD",
          severity: "warning",
          cue_id: cue.id,
          message: `${idx}번째 줄이 '${token}' 앞에서 분리되었습니다.`,
          details: { line: idx, token },
        }),
      );
    }
  }
  return findings;
}

function numberSortKey(value) {
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) {
    const n = Number(value);
    if (!Number.isNaN(n)) return [0, n, value];
  }
  return [1, 0, value];
}

function compareNumberKeys(a, b) {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return compareCodePoints(a[2], b[2]);
}

export function check_entities(cue, rules) {
  const findings = [];

  const srcNumbers = extract_numbers(cue.source);
  const tgtNumbers = extract_numbers(cue.target);
  const missingNumbers = [...srcNumbers]
    .filter((n) => !tgtNumbers.has(n))
    .sort((a, b) => compareNumberKeys(numberSortKey(a), numberSortKey(b)));
  for (const num of missingNumbers) {
    findings.push(
      new Finding({
        code: "NUMBER_MISSING",
        severity: "error",
        cue_id: cue.id,
        message: `원문 숫자 '${num}' 이 번역문에 없습니다.`,
        details: { number: num },
      }),
    );
  }

  const srcUnits = extract_units(cue.source);
  const tgtUnits = extract_units(cue.target);
  const missingUnits = [...srcUnits]
    .filter((u) => !tgtUnits.has(u))
    .sort(compareCodePoints);
  for (const unit of missingUnits) {
    findings.push(
      new Finding({
        code: "UNIT_MISSING",
        severity: "warning",
        cue_id: cue.id,
        message: `원문 단위 '${unit}' 가 번역문에 없습니다.`,
        details: { unit },
      }),
    );
  }

  const srcNouns = extract_proper_nouns(cue.source, rules.proper_nouns);
  const missingNouns = [...srcNouns]
    .filter((noun) => !containsToken(String(cue.target), noun))
    .sort(compareCodePoints);
  for (const noun of missingNouns) {
    findings.push(
      new Finding({
        code: "PROPER_NOUN_MISSING",
        severity: "error",
        cue_id: cue.id,
        message: `고유명사 '${noun}' 이 번역문에 없습니다.`,
        details: { term: noun },
      }),
    );
  }
  return findings;
}

export function check_timeline(cues, rules) {
  const findings = [];
  const ordered = [...cues].sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.end !== b.end) return a.end - b.end;
    return compareCodePoints(a.id, b.id);
  });
  let prev = null;
  let active = null; // 지금까지 end 가 가장 큰 큐
  const reported = new Set();

  for (const cur of ordered) {
    if (active !== null && cur.start < active.end - EPS) {
      const overlap = active.end - cur.start;
      const key = JSON.stringify([active.id, cur.id]);
      if (!reported.has(key)) {
        reported.add(key);
        findings.push(
          new Finding({
            code: "TIMELINE_OVERLAP",
            severity: "error",
            cue_id: cur.id,
            message: `'${active.id}' 구간과 ${overlap.toFixed(3)}s 겹칩니다.`,
            details: {
              previous_id: active.id,
              current_id: cur.id,
              overlap: round4(overlap),
            },
          }),
        );
      }
    }
    if (prev !== null && cur.start >= prev.end - EPS) {
      const gap = cur.start - prev.end;
      if (gap < rules.min_gap - EPS) {
        findings.push(
          new Finding({
            code: "TIMELINE_GAP_TOO_SHORT",
            severity: "warning",
            cue_id: cur.id,
            message: `'${prev.id}' 와의 간격 ${gap.toFixed(3)}s 가 최소 ${rules.min_gap}s 미만입니다.`,
            details: {
              previous_id: prev.id,
              current_id: cur.id,
              gap: round4(gap),
              min_gap: rules.min_gap,
            },
          }),
        );
      }
    }
    if (active === null || cur.end > active.end) {
      active = cur;
    }
    prev = cur;
  }
  return findings;
}

/** 모든 큐에 대해 전체 검사를 수행하고 Report 를 반환. */
export function check_cues(cues, rules = null) {
  const activeRules = rules ?? new Rules();
  activeRules.validate();
  const findings = [];
  for (const cue of cues) {
    findings.push(...check_expansion(cue, activeRules));
    findings.push(...check_timing(cue, activeRules));
    findings.push(...check_lines(cue, activeRules));
    findings.push(...check_entities(cue, activeRules));
  }
  findings.push(...check_timeline(cues, activeRules));
  return new Report(findings);
}
