/**
 * 몬타컷 색상 범위·legal range 정합 검사기
 * 순수 함수만 사용한다. I/O, 네트워크, 시간, 난수 없음.
 */

const clean = (v) =>
  String(v ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s._-]+/g, "");

const RANGE_MAP = new Map([
  ["legal", "legal"], ["tv", "legal"], ["limited", "legal"], ["video", "legal"], ["mpeg", "legal"],
  ["full", "full"], ["pc", "full"], ["jpeg", "full"], ["fullrange", "full"],
  ["unknown", "unknown"], ["unspecified", "unknown"], ["auto", "unknown"], ["", "unknown"],
]);

const COLORSPACE_MAP = new Map([
  ["bt709", "bt709"], ["rec709", "bt709"], ["recbt709", "bt709"], ["itubt709", "bt709"], ["1", "bt709"],
  ["bt601", "bt601"], ["rec601", "bt601"], ["smpte170m", "bt601"], ["itubt601", "bt601"], ["6", "bt601"],
  ["bt2020", "bt2020"], ["rec2020", "bt2020"], ["itubt2020", "bt2020"], ["9", "bt2020"],
  ["srgb", "srgb"],
  ["unknown", "unknown"], ["unspecified", "unknown"], ["auto", "unknown"], ["", "unknown"],
]);

const CONVERSION_MAP = new Map([
  ["none", "none"], ["copy", "none"], ["passthrough", "none"], ["remux", "none"], ["streamcopy", "none"],
  ["transcode", "transcode"], ["encode", "transcode"], ["reencode", "transcode"], ["filter", "transcode"],
]);

const TAGWRITE_MAP = new Map([
  ["none", "none"], ["off", "none"], ["false", "none"],
  ["explicit", "explicit"], ["always", "explicit"], ["on", "explicit"], ["true", "explicit"],
  ["auto", "auto"], ["", "auto"], ["undefined", "auto"],
]);

/** 사유 코드 카탈로그: 기본 심각도와 설명 */
export const CODES = {
  INVALID_CLIP_RANGE: { severity: "error", desc: "클립 range 값이 알 수 없는 문자열" },
  RANGE_TAG_MISSING: { severity: "warning", desc: "클립에 range 태그가 없음/unknown" },
  RANGE_METADATA_CONFLICT: { severity: "error", desc: "클립 range 태그와 컨테이너 플래그가 서로 모순" },
  COLORSPACE_TAG_MISSING: { severity: "warning", desc: "클립에 색공간 태그가 없음/unknown" },
  COLORSPACE_UNSUPPORTED: { severity: "warning", desc: "클립 색공간 값이 지원 목록에 없음" },
  SRGB_LEGAL_RANGE_UNUSUAL: { severity: "warning", desc: "sRGB 클립인데 legal range로 표기됨(보통 full)" },
  PRESET_RANGE_UNSPECIFIED: { severity: "error", desc: "프리셋 목표 range가 지정되지 않음" },
  PRESET_CONVERSION_ASSUMED_NONE: { severity: "warning", desc: "프리셋 변환 방식 미지정 → 무변환으로 간주" },
  PRESET_CONVERSION_UNKNOWN: { severity: "warning", desc: "프리셋 변환 방식 값이 알 수 없음 → 무변환으로 간주" },
  PRESET_TAGWRITE_UNKNOWN: { severity: "warning", desc: "프리셋 태그 기록 방식 값이 알 수 없음 → auto로 간주" },
  FULL_TO_LEGAL_WITHOUT_CONVERSION: { severity: "error", desc: "full 소스를 legal 프리셋으로 무변환 내보내기" },
  LEGAL_TO_FULL_WITHOUT_CONVERSION: { severity: "error", desc: "legal 소스를 full 프리셋으로 무변환 내보내기" },
  COLORSPACE_MISMATCH_WITHOUT_CONVERSION: { severity: "error", desc: "색공간이 다른데 무변환 내보내기" },
  COLORSPACE_MISMATCH_TRANSCODE: { severity: "info", desc: "색공간이 다르며 트랜스코드 경로 → 변환 필터 확인 필요" },
  BIT_DEPTH_MISMATCH_WITHOUT_CONVERSION: { severity: "warning", desc: "비트심도가 다른데 무변환 내보내기" },
  RANGE_CONVERSION_ON_TRANSCODE: { severity: "info", desc: "range가 다르며 트랜스코드 경로 → 범위 변환 가정" },
  RANGE_MATCH: { severity: "info", desc: "소스와 출력 range가 일치" },
  RANGE_TAG_WRITE_DISABLED: { severity: "warning", desc: "프리셋이 출력 range 태그를 기록하지 않음" },
  FULL_RANGE_OUTPUT_UNTAGGED: { severity: "error", desc: "full range 출력인데 태그가 없어 플레이어가 legal로 오인" },
  LEGAL_RANGE_OUTPUT_UNTAGGED: { severity: "warning", desc: "legal range 출력에 태그가 없음(대부분 기본값이지만 명시 권장)" },
  OUTPUT_RANGE_UNKNOWN: { severity: "warning", desc: "출력 range를 확정할 수 없음" },
  INVALID_CLIP_BITDEPTH: { severity: "warning", desc: "클립 비트심도 값이 유효하지 않음" },
};

function canonicalize(map, raw) {
  if (raw === null || raw === undefined) return { value: map.get(""), recognized: true };
  const key = clean(raw);
  if (map.has(key)) return { value: map.get(key), recognized: true };
  return { value: map.get(""), recognized: false };
}

export function normalizeRange(raw) {
  return canonicalize(RANGE_MAP, raw).value;
}

export function normalizeColorSpace(raw) {
  return canonicalize(COLORSPACE_MAP, raw).value;
}

function normalizeConversion(raw) {
  if (raw === null || raw === undefined || clean(raw) === "") {
    return { value: "none", recognized: true, specified: false };
  }
  const c = canonicalize(CONVERSION_MAP, raw);
  return { value: c.recognized ? c.value : "none", recognized: c.recognized, specified: true };
}

function normalizeTagWrite(raw) {
  if (raw === null || raw === undefined) return { value: "auto", recognized: true };
  const c = canonicalize(TAGWRITE_MAP, raw);
  return { value: c.recognized ? c.value : "auto", recognized: c.recognized };
}

/**
 * 클립·프리셋 정합 검사.
 * @param {object} clip   { range, containerRangeFlag?, colorSpace?, bitDepth?, name? }
 * @param {object} preset { targetRange, targetColorSpace?, conversion?, tagWrite?, bitDepth?, name? }
 * @returns {object} 보고서 (입력 객체는 변경하지 않음)
 */
export function inspectExport(clip = {}, preset = {}) {
  clip = clip && typeof clip === "object" ? clip : {};
  preset = preset && typeof preset === "object" ? preset : {};

  const findings = [];
  const add = (code, field, message) => {
    findings.push({ code, severity: CODES[code].severity, field, message });
  };

  // --- 정규화 ---
  const clipRangeRaw = canonicalize(RANGE_MAP, clip.range);
  const clipRange = clipRangeRaw.value;
  const clipRangePresent = clip.range !== null && clip.range !== undefined && clean(clip.range) !== "";
  if (clipRangePresent && !clipRangeRaw.recognized) {
    add("INVALID_CLIP_RANGE", "clip.range", `알 수 없는 range 값: ${JSON.stringify(clip.range)}`);
  } else if (clipRange === "unknown") {
    add("RANGE_TAG_MISSING", "clip.range", "클립에 range 태그가 없거나 unknown");
  }

  if (clip.containerRangeFlag !== undefined && clip.containerRangeFlag !== null) {
    const flag = canonicalize(RANGE_MAP, clip.containerRangeFlag).value;
    if (flag !== "unknown" && clipRange !== "unknown" && flag !== clipRange) {
      add("RANGE_METADATA_CONFLICT", "clip.containerRangeFlag",
        `range 태그(${clipRange})와 컨테이너 플래그(${flag})가 모순`);
    }
  }

  const csRaw = canonicalize(COLORSPACE_MAP, clip.colorSpace);
  const clipCs = csRaw.value;
  const csPresent = clip.colorSpace !== null && clip.colorSpace !== undefined && clean(clip.colorSpace) !== "";
  if (csPresent && !csRaw.recognized) {
    add("COLORSPACE_UNSUPPORTED", "clip.colorSpace", `지원하지 않는 색공간 값: ${JSON.stringify(clip.colorSpace)}`);
  } else if (clipCs === "unknown") {
    add("COLORSPACE_TAG_MISSING", "clip.colorSpace", "클립에 색공간 태그가 없거나 unknown");
  }

  if (clipCs === "srgb" && clipRange === "legal") {
    add("SRGB_LEGAL_RANGE_UNUSUAL", "clip.range", "sRGB 클립이 legal range로 표기됨");
  }

  let clipBitDepth = null;
  if (clip.bitDepth !== undefined && clip.bitDepth !== null) {
    if (Number.isInteger(clip.bitDepth) && clip.bitDepth > 0 && clip.bitDepth <= 16) {
      clipBitDepth = clip.bitDepth;
    } else {
      add("INVALID_CLIP_BITDEPTH", "clip.bitDepth", `유효하지 않은 비트심도: ${JSON.stringify(clip.bitDepth)}`);
    }
  }

  const presetRangeRaw = canonicalize(RANGE_MAP, preset.targetRange);
  const presetRange = presetRangeRaw.value;
  const presetRangeSpecified =
    preset.targetRange !== null && preset.targetRange !== undefined && clean(preset.targetRange) !== "";
  if (!presetRangeSpecified || presetRange === "unknown") {
    add("PRESET_RANGE_UNSPECIFIED", "preset.targetRange",
      `프리셋 목표 range가 지정되지 않음: ${JSON.stringify(preset.targetRange ?? null)}`);
  }

  const conv = normalizeConversion(preset.conversion);
  if (!conv.specified) {
    add("PRESET_CONVERSION_ASSUMED_NONE", "preset.conversion", "변환 방식 미지정 → 무변환(passthrough)으로 간주");
  } else if (!conv.recognized) {
    add("PRESET_CONVERSION_UNKNOWN", "preset.conversion",
      `알 수 없는 변환 방식 ${JSON.stringify(preset.conversion)} → 무변환으로 간주`);
  }
  const conversion = conv.value; // "none" | "transcode"

  const tagWriteRaw = normalizeTagWrite(preset.tagWrite);
  if (!tagWriteRaw.recognized) {
    add("PRESET_TAGWRITE_UNKNOWN", "preset.tagWrite",
      `알 수 없는 태그 기록 방식 ${JSON.stringify(preset.tagWrite)} → auto로 간주`);
  }
  const tagWrite = tagWriteRaw.value;

  const presetCsRaw = canonicalize(COLORSPACE_MAP, preset.targetColorSpace);
  const presetCs = presetCsRaw.value;

  // --- range 정합 ---
  if (conversion === "none") {
    if (clipRange === "full" && presetRange === "legal") {
      add("FULL_TO_LEGAL_WITHOUT_CONVERSION", "preset.targetRange",
        "full range 소스를 legal 프리셋으로 무변환 내보내기 → 0-255 값이 legal로 오인됨");
    } else if (clipRange === "legal" && presetRange === "full") {
      add("LEGAL_TO_FULL_WITHOUT_CONVERSION", "preset.targetRange",
        "legal range 소스를 full 프리셋으로 무변환 내보내기 → 16-235 값이 그대로 full로 해석됨");
    }
  } else if (
    clipRange !== "unknown" && presetRange !== "unknown" && clipRange !== presetRange
  ) {
    add("RANGE_CONVERSION_ON_TRANSCODE", "preset.conversion",
      `${clipRange} → ${presetRange} 트랜스코드: 범위 변환 필터가 실제로 적용되는지 확인 필요`);
  }

  // --- 색공간 정합 ---
  if (clipCs !== "unknown" && presetCs !== "unknown" && clipCs !== presetCs) {
    if (conversion === "none") {
      add("COLORSPACE_MISMATCH_WITHOUT_CONVERSION", "preset.targetColorSpace",
        `색공간 불일치(${clipCs} → ${presetCs})인데 무변환 내보내기`);
    } else {
      add("COLORSPACE_MISMATCH_TRANSCODE", "preset.targetColorSpace",
        `색공간 불일치(${clipCs} → ${presetCs}): 트랜스코드 시 색변환 필터 적용 가정`);
    }
  }

  // --- 비트심도 정합 ---
  if (
    conversion === "none" &&
    clipBitDepth !== null &&
    Number.isInteger(preset.bitDepth) &&
    clipBitDepth !== preset.bitDepth
  ) {
    add("BIT_DEPTH_MISMATCH_WITHOUT_CONVERSION", "preset.bitDepth",
      `비트심도 불일치(${clipBitDepth}bit → ${preset.bitDepth}bit)인데 무변환 내보내기`);
  }

  // --- 출력 range·태그 추정 ---
  const outputRange = conversion === "none" ? clipRange : presetRange;
  let outputTagged;
  if (tagWrite === "none") {
    outputTagged = false;
  } else if (tagWrite === "explicit") {
    outputTagged = true;
  } else {
    // auto: 무변환은 소스 태그를 그대로 물려받고, 트랜스코드는 목표 range를 기록
    outputTagged = conversion === "none" ? clipRange !== "unknown" : presetRange !== "unknown";
  }

  if (tagWrite === "none") {
    add("RANGE_TAG_WRITE_DISABLED", "preset.tagWrite", "프리셋이 출력 range 태그를 기록하지 않음");
  }

  if (outputRange === "full" && !outputTagged) {
    add("FULL_RANGE_OUTPUT_UNTAGGED", "output",
      "full range 출력에 range 태그가 없어 플레이어가 legal로 오인할 수 있음");
  } else if (outputRange === "legal" && !outputTagged) {
    add("LEGAL_RANGE_OUTPUT_UNTAGGED", "output",
      "legal range 출력에 range 태그가 없음(기본값에 의존)");
  } else if (outputRange === "unknown") {
    add("OUTPUT_RANGE_UNKNOWN", "output", "출력 range를 확정할 수 없음");
  } else if (outputRange === clipRange) {
    add("RANGE_MATCH", "output", `소스와 출력 range 동일(${outputRange}), 태그 기록됨`);
  }

  const errors = findings.filter((f) => f.severity === "error");
  const warnings = findings.filter((f) => f.severity === "warning");
  const infos = findings.filter((f) => f.severity === "info");

  return {
    ok: errors.length === 0,
    clip: { name: clip.name ?? null, range: clipRange, colorSpace: clipCs, bitDepth: clipBitDepth },
    preset: { name: preset.name ?? null, targetRange: presetRange, conversion, tagWrite },
    output: {
      range: outputRange,
      tagged: outputTagged,
      rangeChanged: outputRange !== "unknown" && clipRange !== "unknown" && outputRange !== clipRange,
    },
    counts: { errors: errors.length, warnings: warnings.length, infos: infos.length },
    errors,
    warnings,
    infos,
    findings,
  };
}
