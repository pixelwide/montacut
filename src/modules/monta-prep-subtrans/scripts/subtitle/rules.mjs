/**
 * 자막 큐·검사 규칙 정의와 검증.
 * 원본 subtitle_checker.py 의 Cue, Rules, rules_from_dict, cues_from_dicts, target_lang 대응.
 */

export const EPS = 1e-9;

export const DEFAULT_EXPANSION_RANGES = Object.freeze({
  "ko->en": Object.freeze([0.9, 2.2]),
  "ko->ja": Object.freeze([0.7, 1.3]),
  "ko->zh": Object.freeze([0.6, 1.2]),
  "en->ko": Object.freeze([0.6, 1.6]),
});

export const DEFAULT_EXPANSION_RANGE = Object.freeze([0.5, 2.5]);

export const DEFAULT_FORBIDDEN_KO = Object.freeze([
  "은", "는", "이", "가", "을", "를", "에", "에게", "에서", "으로", "로",
  "와", "과", "도", "만", "의", "나", "그리고", "하지만", "그러나",
  "그래서", "또는", "및", "그런데",
]);

function cloneRange(range) {
  return Array.isArray(range) ? range.slice() : range;
}

function cloneRanges(ranges) {
  const out = {};
  for (const [pair, range] of Object.entries(ranges)) {
    out[pair] = cloneRange(range);
  }
  return out;
}

function isNumeric(value) {
  return typeof value === "number" && !Number.isNaN(value);
}

function assertRange(range, label) {
  if (!Array.isArray(range) || range.length !== 2) {
    throw new Error(`invalid expansion range for ${label}: (${String(range)})`);
  }
  const [lo, hi] = range;
  if (!isNumeric(lo) || !isNumeric(hi)) {
    throw new Error(`invalid expansion range for ${label}: (${String(lo)}, ${String(hi)})`);
  }
  if (lo < 0 || hi < 0 || lo > hi) {
    throw new Error(`invalid expansion range for ${label}: (${lo}, ${hi})`);
  }
}

/** 자막 큐 1개. start/end 는 초 단위. */
export class Cue {
  /**
   * @param {object} init
   * @param {string} init.id
   * @param {number} init.start
   * @param {number} init.end
   * @param {string} init.source
   * @param {string} init.target
   * @param {string} [init.lang_pair]
   */
  constructor({ id, start, end, source, target, lang_pair = "ko->en" }) {
    this.id = id;
    this.start = start;
    this.end = end;
    this.source = source;
    this.target = target;
    this.lang_pair = lang_pair;
  }
}

/** 검사 규칙 설정. 원본 Rules 와 동일한 기본값·필드명을 사용한다. */
export class Rules {
  /** @param {Partial<Rules>} [options] */
  constructor(options = {}) {
    const o = options ?? {};
    this.expansion_ranges = cloneRanges(
      o.expansion_ranges ?? DEFAULT_EXPANSION_RANGES,
    );
    this.default_expansion_range = cloneRange(
      o.default_expansion_range ?? DEFAULT_EXPANSION_RANGE,
    );
    this.cps_limit = o.cps_limit ?? 17.0;
    this.min_duration = o.min_duration ?? 0.833;
    this.max_lines = o.max_lines ?? 2;
    this.max_chars_per_line = o.max_chars_per_line ?? 42;
    this.min_gap = o.min_gap ?? 0.083;
    this.forbidden_line_starts = Array.from(
      o.forbidden_line_starts ?? DEFAULT_FORBIDDEN_KO,
    );
    this.proper_nouns = Array.from(o.proper_nouns ?? []);
    this.include_spaces = o.include_spaces ?? false;
  }

  /** 잘못된 규칙이면 Error 를 던진다(원본 ValueError 대응). */
  validate() {
    for (const [pair, range] of Object.entries(this.expansion_ranges)) {
      assertRange(range, pair);
    }
    assertRange(this.default_expansion_range, "default");
    if (!isNumeric(this.cps_limit) || this.cps_limit <= 0) {
      throw new Error("cps_limit must be > 0");
    }
    if (!isNumeric(this.min_duration) || this.min_duration < 0) {
      throw new Error("min_duration must be >= 0");
    }
    if (!isNumeric(this.min_gap) || this.min_gap < 0) {
      throw new Error("min_gap must be >= 0");
    }
    if (!isNumeric(this.max_lines) || this.max_lines < 1) {
      throw new Error("max_lines must be >= 1");
    }
    if (!isNumeric(this.max_chars_per_line) || this.max_chars_per_line < 1) {
      throw new Error("max_chars_per_line must be >= 1");
    }
  }
}

/** 대상 언어 코드 추출. 'ko->en->x' 는 원본처럼 첫 화살표 뒤 전체를 취한다. */
export function target_lang(lang_pair) {
  const s = String(lang_pair ?? "");
  const idx = s.indexOf("->");
  if (idx >= 0) return s.slice(idx + 2).trim().toLowerCase();
  return s.trim().toLowerCase();
}

/** JSON 딕셔너리에서 Rules 생성 (허용된 키만). */
export function rules_from_dict(data = {}) {
  const src = data ?? {};
  const kwargs = {};
  for (const key of [
    "cps_limit",
    "min_duration",
    "max_lines",
    "max_chars_per_line",
    "min_gap",
    "include_spaces",
  ]) {
    if (Object.hasOwn(src, key)) kwargs[key] = src[key];
  }
  if (Object.hasOwn(src, "expansion_ranges")) {
    const ranges = {};
    for (const [k, v] of Object.entries(src.expansion_ranges ?? {})) {
      ranges[k] = Array.from(v);
    }
    kwargs.expansion_ranges = ranges;
  }
  if (Object.hasOwn(src, "default_expansion_range")) {
    kwargs.default_expansion_range = Array.from(src.default_expansion_range);
  }
  if (Object.hasOwn(src, "forbidden_line_starts")) {
    kwargs.forbidden_line_starts = Array.from(src.forbidden_line_starts);
  }
  if (Object.hasOwn(src, "proper_nouns")) {
    kwargs.proper_nouns = Array.from(src.proper_nouns);
  }
  return new Rules(kwargs);
}

function toFloat(value, field) {
  if (typeof value === "number") {
    if (Number.isNaN(value)) throw new Error(`invalid ${field}: ${String(value)}`);
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (!Number.isNaN(n)) return n;
  }
  throw new Error(`invalid ${field}: ${String(value)}`);
}

/** 큐 딕셔너리 목록을 Cue 배열로 변환. */
export function cues_from_dicts(items = []) {
  const out = [];
  for (const item of items) {
    if (item === null || typeof item !== "object") {
      throw new Error("cue must be an object");
    }
    for (const key of ["id", "start", "end", "source", "target"]) {
      if (!Object.hasOwn(item, key)) {
        throw new Error(`missing field '${key}' in cue`);
      }
    }
    out.push(
      new Cue({
        id: String(item.id),
        start: toFloat(item.start, "start"),
        end: toFloat(item.end, "end"),
        source: String(item.source),
        target: String(item.target),
        lang_pair: Object.hasOwn(item, "lang_pair")
          ? String(item.lang_pair)
          : "ko->en",
      }),
    );
  }
  return out;
}
