/**
 * 파일명·경로 정규화/검사 순수 헬퍼.
 * 길이는 UTF-16 코드 단위가 아니라 유니코드 코드 포인트 수로 계산한다.
 */

import {
  DEFAULT_POLICY,
  DEFAULT_PRESET_EXTENSIONS,
  RESERVED_NAME_PATTERN,
} from "./constants.mjs";

export function codePointLength(value) {
  return Array.from(String(value)).length;
}

export function truncateCodePoints(value, maxLength) {
  const chars = Array.from(String(value));
  if (chars.length <= maxLength) return chars.join("");
  return chars.slice(0, Math.max(0, maxLength)).join("");
}

/**
 * Node path.extname과 유사하되, 숨김 파일(.env)은 확장자 없음으로 본다.
 * 마지막 점이 0번째이거나 문자열 끝이면 예외 처리한다.
 */
export function splitExtension(filename) {
  const value = String(filename);
  const dotIndex = value.lastIndexOf(".");
  if (dotIndex <= 0) {
    return { stem: value, extension: "" };
  }
  if (dotIndex === value.length - 1) {
    return { stem: value.slice(0, dotIndex), extension: "." };
  }
  return {
    stem: value.slice(0, dotIndex),
    extension: value.slice(dotIndex),
  };
}

export function normalizeDir(dir) {
  if (typeof dir !== "string") return "";
  let value = dir.trim().replace(/\\/g, "/").replace(/\/+/g, "/");
  if (value.length > 1) {
    value = value.replace(/\/+$/, "");
  }
  return value;
}

export function joinPath(dir, filename) {
  const normalizedDir = normalizeDir(dir);
  if (!normalizedDir || normalizedDir === ".") {
    return String(filename);
  }
  if (normalizedDir === "/") {
    return `/${filename}`;
  }
  return `${normalizedDir}/${filename}`;
}

export function normalizePathString(path) {
  if (typeof path !== "string") return "";
  let value = path.trim().replace(/\\/g, "/").replace(/\/+/g, "/");
  if (value.length > 1) {
    value = value.replace(/\/+$/, "");
  }
  return value;
}

/**
 * 충돌 비교용 키. 기본적으로 NFC 정규화 + 소문자화하여
 * macOS/Windows의 대소문자·정규화 비구분을 함께 처리한다.
 */
export function normalizeKey(path, policy = {}) {
  const source = policy && typeof policy === "object" ? policy : {};
  const caseInsensitive =
    typeof source.caseInsensitive === "boolean"
      ? source.caseInsensitive
      : DEFAULT_POLICY.caseInsensitive;
  const form = source.unicodeNormalization === "NFD" ? "NFD" : "NFC";
  let key = normalizePathString(path).normalize(form);
  if (caseInsensitive) {
    key = key.toLowerCase();
  }
  return key;
}

/**
 * 두 경로의 충돌 유형을 분류한다.
 * exact: 문자열 완전 일치
 * unicode: NFC 정규화 후 일치(원문은 다름)
 * case: 대소문자 무시 시 일치(원문은 다름)
 */
export function classifyCollision(left, right, caseInsensitive = true) {
  const a = String(left);
  const b = String(right);
  if (a === b) return "exact";
  const aNfc = a.normalize("NFC");
  const bNfc = b.normalize("NFC");
  if (aNfc === bNfc) return "unicode";
  if (caseInsensitive && aNfc.toLowerCase() === bNfc.toLowerCase()) {
    return "case";
  }
  return null;
}

export function isReservedName(filename) {
  const { stem } = splitExtension(filename);
  const base = stem.split(".")[0].trim();
  return RESERVED_NAME_PATTERN.test(base);
}

function escapeCharClass(char) {
  const special = new Set(["\\", "]", "^", "-", "["]);
  return special.has(char) ? `\\${char}` : char;
}

/**
 * 금지 문자 정규식 생성. 제어 문자(U+0000~U+001F, U+007F)는 항상 포함한다.
 */
export function buildForbiddenRegex(chars = DEFAULT_POLICY.forbiddenChars, collapse = true) {
  const list = Array.from(new Set(Array.from(chars ?? []).map(String)));
  const escaped = list.map(escapeCharClass).join("");
  const control = "\\u0000-\\u001f\\u007f";
  const body = `${escaped}${control}`;
  return new RegExp(`[${body}]${collapse ? "+" : ""}`, "gu");
}

export function filenameLimitForDir(outputDir, policy = {}) {
  const source = policy && typeof policy === "object" ? policy : {};
  const maxFilenameLength =
    Number.isInteger(source.maxFilenameLength) && source.maxFilenameLength > 0
      ? source.maxFilenameLength
      : DEFAULT_POLICY.maxFilenameLength;
  const maxPathLength =
    Number.isInteger(source.maxPathLength) && source.maxPathLength > 0
      ? source.maxPathLength
      : DEFAULT_POLICY.maxPathLength;

  const dir = normalizeDir(outputDir);
  let prefixLength = 0;
  if (dir && dir !== ".") {
    prefixLength = codePointLength(dir) + (dir === "/" ? 0 : 1);
  }
  const byPath = maxPathLength - prefixLength;
  return Math.max(0, Math.min(maxFilenameLength, byPath));
}

/**
 * 확장자와 접미사를 보존한 채 stem을 잘라 파일명/경로 길이 제한에 맞춘다.
 */
export function fitFilename({ stem, extension = "", suffix = "", outputDir = "", policy = {} }) {
  const maxLen = filenameLimitForDir(outputDir, policy);
  const suffixLength = codePointLength(suffix);
  const extensionLength = codePointLength(extension);
  const stemBudget = Math.max(0, maxLen - suffixLength - extensionLength);
  const fittedStem = truncateCodePoints(stem, stemBudget);
  return {
    filename: `${fittedStem}${suffix}${extension}`,
    stem: fittedStem,
    extension,
    suffix,
    maxLen,
  };
}

function positiveInteger(value, fallback) {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function booleanOr(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

/**
 * 사용자 정책을 기본값과 병합해 새 객체로 반환한다(입력 불변).
 */
export function resolvePolicy(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  const suffixSource =
    source.suffix && typeof source.suffix === "object" ? source.suffix : {};
  const presetSource =
    source.presetExtensions && typeof source.presetExtensions === "object"
      ? source.presetExtensions
      : {};

  const forbiddenChars = Array.isArray(source.forbiddenChars)
    ? source.forbiddenChars.map(String)
    : typeof source.forbiddenChars === "string"
      ? Array.from(source.forbiddenChars)
      : [...DEFAULT_POLICY.forbiddenChars];

  return {
    allowOverwrite: booleanOr(source.allowOverwrite, DEFAULT_POLICY.allowOverwrite),
    caseInsensitive: booleanOr(source.caseInsensitive, DEFAULT_POLICY.caseInsensitive),
    unicodeNormalization: source.unicodeNormalization === "NFD" ? "NFD" : "NFC",
    maxFilenameLength: positiveInteger(
      source.maxFilenameLength,
      DEFAULT_POLICY.maxFilenameLength,
    ),
    maxPathLength: positiveInteger(source.maxPathLength, DEFAULT_POLICY.maxPathLength),
    forbiddenChars,
    forbiddenCharReplacement:
      typeof source.forbiddenCharReplacement === "string"
        ? source.forbiddenCharReplacement
        : DEFAULT_POLICY.forbiddenCharReplacement,
    collapseReplacementRuns: booleanOr(
      source.collapseReplacementRuns,
      DEFAULT_POLICY.collapseReplacementRuns,
    ),
    trimTrailingDotsAndSpaces: booleanOr(
      source.trimTrailingDotsAndSpaces,
      DEFAULT_POLICY.trimTrailingDotsAndSpaces,
    ),
    suffix: {
      strategy: "increment",
      separator:
        typeof suffixSource.separator === "string"
          ? suffixSource.separator
          : DEFAULT_POLICY.suffix.separator,
      start: positiveInteger(suffixSource.start, DEFAULT_POLICY.suffix.start),
      maxAttempts: positiveInteger(
        suffixSource.maxAttempts,
        DEFAULT_POLICY.suffix.maxAttempts,
      ),
    },
    presetExtensions: {
      ...DEFAULT_PRESET_EXTENSIONS,
      ...presetSource,
    },
  };
}
