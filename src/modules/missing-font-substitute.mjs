/**
 * 몬타컷 프로젝트 열기 — 누락 글꼴 감지·대체 제안·적용/복원 계획 모듈
 *
 * DOM/브라우저/Node 전용 API(fs, path 등)에 의존하지 않는 순수 ESM 모듈이다.
 * 모든 공개 함수는 입력을 변경하지 않고 JSON 직렬화 가능한 동결 객체를 반환한다.
 * 플랫폼 의존 글꼴 목록 수집(예: macOS 시스템 폰트 스캔)은 호스트/어댑터가 끝낸 뒤
 * 이름 목록만 installedFonts로 넘긴다.
 */

export const FONT_SUBSTITUTE_ERROR_CODE = 'E_FONT_SUBSTITUTE_INPUT';

export const FONT_STYLE = Object.freeze({
  NORMAL: 'normal',
  ITALIC: 'italic',
  OBLIQUE: 'oblique',
});

export const FONT_WEIGHT = Object.freeze({
  THIN: 100,
  EXTRA_LIGHT: 200,
  LIGHT: 300,
  REGULAR: 400,
  MEDIUM: 500,
  SEMI_BOLD: 600,
  BOLD: 700,
  EXTRA_BOLD: 800,
  BLACK: 900,
});

export const FONT_FAMILY_CLASS = Object.freeze({
  SANS: 'sans',
  SERIF: 'serif',
  MONO: 'mono',
  SCRIPT: 'script',
  DISPLAY: 'display',
  UNKNOWN: 'unknown',
});

export const FONT_SUBSTITUTE_SCOPE = Object.freeze({
  ALL: 'all',
  CLIPS: 'clips',
  NONE: 'none',
});

export const FONT_SUBSTITUTE_STATUS = Object.freeze({
  OK: 'ok',
  NEEDS_REVIEW: 'needs-review',
  NOTHING_MISSING: 'nothing-missing',
});

export const FONT_SUBSTITUTE_RECIPE_OPS = Object.freeze([
  'detect',
  'suggest',
  'plan',
  'apply',
  'restore',
  'match',
]);

export const FONT_SUBSTITUTE_OPERATION = deepFreeze({
  id: 'montacut.font.missing-substitute',
  version: 1,
  title: 'Missing font detection and substitute plan',
  ops: FONT_SUBSTITUTE_RECIPE_OPS,
  inputSchema: {
    type: 'object',
    properties: {
      op: { enum: [...FONT_SUBSTITUTE_RECIPE_OPS] },
      projectFonts: { type: 'array' },
      installedFonts: { type: 'array' },
      clips: { type: 'array' },
      choices: { type: ['array', 'object'] },
      limit: { type: 'integer', minimum: 1, default: 3 },
    },
  },
  outputSchema: {
    type: 'object',
    properties: {
      status: { enum: Object.values(FONT_SUBSTITUTE_STATUS) },
      missingCount: { type: 'number' },
      missing: { type: 'array' },
      assignments: { type: 'array' },
      clipAssignments: { type: 'array' },
      unresolved: { type: 'array' },
      ui: { type: 'object' },
    },
  },
});

const SINGLE_WEIGHT_WORDS = Object.freeze({
  thin: 100,
  hairline: 100,
  extralight: 200,
  ultralight: 200,
  light: 300,
  regular: 400,
  normal: 400,
  book: 400,
  roman: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900,
});

const PAIR_WEIGHT_WORDS = Object.freeze({
  'extra light': 200,
  'ultra light': 200,
  'semi bold': 600,
  'demi bold': 600,
  'extra bold': 800,
  'ultra bold': 800,
});

const FAMILY_CLASS_RULES = Object.freeze([
  [FONT_FAMILY_CLASS.MONO, [
    /mono/i, /\bcode\b/i, /courier/i, /consolas/i, /menlo/i, /monaco/i,
    /typewriter/i, /fixed/i,
  ]],
  [FONT_FAMILY_CLASS.SCRIPT, [
    /script/i, /hand/i, /\bpen\b/i, /brush/i, /callig/i, /cursive/i,
    /gaegu/i, /nanum\s*pen/i,
  ]],
  [FONT_FAMILY_CLASS.DISPLAY, [
    /display/i, /impact/i, /poster/i, /decorative/i, /stencil/i,
  ]],
  [FONT_FAMILY_CLASS.SERIF, [
    /\bserif\b/i, /myeongjo/i, /myungjo/i, /batang/i, /times/i,
    /georgia/i, /garamond/i, /mincho/i, /songti/i, /baskerville/i,
    /cambria/i,
  ]],
  [FONT_FAMILY_CLASS.SANS, [
    /\bsans\b/i, /gothic/i, /dotum/i, /gulim/i, /arial/i, /helvetica/i,
    /pretendard/i, /\binter\b/i, /roboto/i, /malgun/i, /verdana/i,
    /tahoma/i,
  ]],
]);

function deepFreeze(value, seen = new WeakSet()) {
  if (value !== null && typeof value === 'object' && !seen.has(value)) {
    seen.add(value);
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(value[key], seen);
    }
  }
  return value;
}

function fail(message) {
  const err = new Error(`missing-font-substitute input: ${message}`);
  err.code = FONT_SUBSTITUTE_ERROR_CODE;
  throw err;
}

const isPlainObject = (value) => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
);
const nonEmptyStr = (value) => typeof value === 'string' && value.trim().length > 0;

function normalizeDisplayText(value) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

export function normalizeFontFamilyKey(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function parseWeightValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value < 1 || value > 1000) fail(`font weight out of range: ${value}`);
    return Math.round(value);
  }
  if (typeof value === 'string') {
    const normalized = value.normalize('NFKC').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
    if (Object.hasOwn(PAIR_WEIGHT_WORDS, normalized)) return PAIR_WEIGHT_WORDS[normalized];
    const compact = normalized.replace(/\s+/g, '');
    if (Object.hasOwn(SINGLE_WEIGHT_WORDS, compact)) return SINGLE_WEIGHT_WORDS[compact];
    if (/^[1-9]00$/.test(compact)) return Number(compact);
    if (/^\d+(?:\.\d+)?$/.test(compact)) {
      const numeric = Number(compact);
      if (numeric >= 1 && numeric <= 1000) return Math.round(numeric);
    }
  }
  fail(`invalid font weight: ${String(value)}`);
}

function parseStyleValue(value) {
  if (typeof value !== 'string') fail(`invalid font style: ${String(value)}`);
  const normalized = value.normalize('NFKC').trim().toLowerCase();
  if (normalized === 'normal' || normalized === 'roman') return FONT_STYLE.NORMAL;
  if (normalized === FONT_STYLE.ITALIC) return FONT_STYLE.ITALIC;
  if (normalized === FONT_STYLE.OBLIQUE) return FONT_STYLE.OBLIQUE;
  fail(`invalid font style: ${value}`);
}

function parseVariantToken(token) {
  const lower = token.toLowerCase();
  if (/^[1-9]00$/.test(lower)) return { weight: Number(lower) };

  let style;
  let base = lower;
  if (base.endsWith('italic')) {
    style = FONT_STYLE.ITALIC;
    base = base.slice(0, -'italic'.length);
  } else if (base.endsWith('oblique')) {
    style = FONT_STYLE.OBLIQUE;
    base = base.slice(0, -'oblique'.length);
  }

  if (base === '') return style ? { style } : null;
  if (Object.hasOwn(SINGLE_WEIGHT_WORDS, base)) {
    return { weight: SINGLE_WEIGHT_WORDS[base], style };
  }
  return null;
}

function familyClassOf(family) {
  for (const [category, patterns] of FAMILY_CLASS_RULES) {
    if (patterns.some((pattern) => pattern.test(family))) return category;
  }
  return FONT_FAMILY_CLASS.UNKNOWN;
}

function parseFontDescriptorInternal(raw) {
  let name;
  let weightOverride;
  let styleOverride;

  if (typeof raw === 'string') {
    name = raw;
  } else if (isPlainObject(raw)) {
    const candidate = raw.name ?? raw.fontFamily ?? raw.family ?? raw.postscriptName;
    if (!nonEmptyStr(candidate)) fail('font name must be a non-empty string');
    name = candidate;
    weightOverride = raw.weight ?? raw.fontWeight;
    styleOverride = raw.style ?? raw.fontStyle;
  } else {
    fail('font must be a string or plain object');
  }

  if (!nonEmptyStr(name)) fail('font name must be a non-empty string');
  const displayName = normalizeDisplayText(name);
  const tokens = displayName.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (tokens.length === 0) fail('font name has no letters or digits');

  let weight = FONT_WEIGHT.REGULAR;
  let weightSpecified = false;
  let style = FONT_STYLE.NORMAL;
  let styleSpecified = false;

  let index = tokens.length - 1;
  while (index >= 0) {
    const token = tokens[index].toLowerCase();
    const previous = index > 0 ? tokens[index - 1].toLowerCase() : null;
    const pair = previous ? PAIR_WEIGHT_WORDS[`${previous} ${token}`] : undefined;
    if (pair !== undefined) {
      if (!weightSpecified) {
        weight = pair;
        weightSpecified = true;
      }
      index -= 2;
      continue;
    }
    const parsed = parseVariantToken(token);
    if (!parsed) break;
    if (parsed.weight !== undefined && !weightSpecified) {
      weight = parsed.weight;
      weightSpecified = true;
    }
    if (parsed.style !== undefined && !styleSpecified) {
      style = parsed.style;
      styleSpecified = true;
    }
    index -= 1;
  }

  const familyTokens = tokens.slice(0, index + 1);
  const family = familyTokens.length > 0 ? familyTokens.join(' ') : displayName;

  if (weightOverride !== undefined && weightOverride !== null) {
    weight = parseWeightValue(weightOverride);
    weightSpecified = true;
  }
  if (styleOverride !== undefined && styleOverride !== null) {
    style = parseStyleValue(styleOverride);
    styleSpecified = true;
  }

  const familyKey = normalizeFontFamilyKey(family);
  if (!familyKey) fail('font name has no family');

  return {
    key: `${familyKey}|${weight}|${style}`,
    name: displayName,
    family,
    familyKey,
    weight,
    style,
    weightSpecified,
    styleSpecified,
    category: familyClassOf(family),
  };
}

export function parseFontDescriptor(raw) {
  return deepFreeze(parseFontDescriptorInternal(raw));
}

export function fontIdentityKey(font) {
  return parseFontDescriptorInternal(font).key;
}

const fontInfo = (descriptor) => ({
  key: descriptor.key,
  name: descriptor.name,
  family: descriptor.family,
  familyKey: descriptor.familyKey,
  weight: descriptor.weight,
  style: descriptor.style,
  category: descriptor.category,
  weightSpecified: descriptor.weightSpecified,
  styleSpecified: descriptor.styleSpecified,
});

function normalizeFontList(value, field, warnings) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail(`${field} must be an array`);
  const out = [];
  value.forEach((raw, index) => {
    if (raw === null || raw === undefined) {
      warnings.push({ code: 'NULL_ENTRY', field, index });
      return;
    }
    try {
      out.push(parseFontDescriptorInternal(raw));
    } catch (err) {
      warnings.push({
        code: 'INVALID_FONT_ENTRY',
        field,
        index,
        message: err.message,
      });
    }
  });
  return out;
}

function buildInstalledIndex(descriptors, warnings) {
  const byKey = new Map();
  const byFamily = new Map();
  const unique = [];
  for (const descriptor of descriptors) {
    const existing = byKey.get(descriptor.key);
    if (existing) {
      if (warnings) {
        warnings.push({
          code: 'DUPLICATE_FONT',
          field: 'installedFonts',
          key: descriptor.key,
          name: descriptor.name,
        });
      }
      const weightSpecified = existing.weightSpecified && descriptor.weightSpecified;
      const styleSpecified = existing.styleSpecified && descriptor.styleSpecified;
      if (
        weightSpecified !== existing.weightSpecified
        || styleSpecified !== existing.styleSpecified
      ) {
        const merged = { ...existing, weightSpecified, styleSpecified };
        byKey.set(merged.key, merged);
        const uniqueIndex = unique.indexOf(existing);
        if (uniqueIndex >= 0) unique[uniqueIndex] = merged;
        const family = byFamily.get(merged.familyKey) ?? [];
        const familyIndex = family.indexOf(existing);
        if (familyIndex >= 0) family[familyIndex] = merged;
      }
      continue;
    }
    byKey.set(descriptor.key, descriptor);
    unique.push(descriptor);
    if (!byFamily.has(descriptor.familyKey)) byFamily.set(descriptor.familyKey, []);
    byFamily.get(descriptor.familyKey).push(descriptor);
  }
  return { byKey, byFamily, unique };
}

function findInstalledMatch(descriptor, installedIndex) {
  const exact = installedIndex.byKey.get(descriptor.key);
  if (exact) return { match: exact, matchType: 'exact' };
  const family = installedIndex.byFamily.get(descriptor.familyKey) ?? [];
  const familyOnly = family.find((entry) => (
    !entry.weightSpecified && !entry.styleSpecified
  ));
  if (familyOnly) return { match: familyOnly, matchType: 'family' };
  return { match: null, matchType: null };
}

function normalizeClipIdValue(value) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function clipIdOf(raw, index) {
  const provided = normalizeClipIdValue(raw?.clipId ?? raw?.id);
  return provided ?? `clip-${index + 1}`;
}

function collectProjectFonts(projectFonts, warnings) {
  const map = new Map();
  if (projectFonts === undefined || projectFonts === null) return map;
  if (!Array.isArray(projectFonts)) fail('projectFonts must be an array');

  projectFonts.forEach((raw, index) => {
    if (raw === null || raw === undefined) {
      warnings.push({ code: 'NULL_ENTRY', field: 'projectFonts', index });
      return;
    }
    let descriptor;
    try {
      descriptor = parseFontDescriptorInternal(raw);
    } catch (err) {
      warnings.push({
        code: 'INVALID_FONT_ENTRY',
        field: 'projectFonts',
        index,
        message: err.message,
      });
      return;
    }

    let record = map.get(descriptor.key);
    if (record) {
      warnings.push({
        code: 'DUPLICATE_FONT',
        field: 'projectFonts',
        index,
        key: descriptor.key,
        name: descriptor.name,
      });
    } else {
      record = {
        descriptor,
        clipIds: new Set(),
        order: map.size,
      };
      map.set(descriptor.key, record);
    }

    if (isPlainObject(raw) && Array.isArray(raw.clipIds)) {
      for (const rawClipId of raw.clipIds) {
        const clipId = normalizeClipIdValue(rawClipId);
        if (!clipId) {
          warnings.push({
            code: 'INVALID_CLIP_ID',
            field: 'projectFonts',
            index,
            key: descriptor.key,
          });
          continue;
        }
        record.clipIds.add(clipId);
      }
    }
  });

  return map;
}

function collectClipFonts(clips, projectMap, warnings) {
  if (clips === undefined || clips === null) return;
  if (!Array.isArray(clips)) fail('clips must be an array');

  clips.forEach((raw, index) => {
    if (raw === null || raw === undefined) {
      warnings.push({ code: 'NULL_ENTRY', field: 'clips', index });
      return;
    }
    if (!isPlainObject(raw)) {
      warnings.push({ code: 'INVALID_CLIP_ENTRY', field: 'clips', index });
      return;
    }

    const fontSource = raw.font ?? raw.fontFamily ?? raw.fontName ?? raw.name;
    let descriptor;
    try {
      if (isPlainObject(fontSource)) {
        descriptor = parseFontDescriptorInternal({
          ...fontSource,
          weight: fontSource.weight ?? fontSource.fontWeight ?? raw.fontWeight ?? raw.weight,
          style: fontSource.style ?? fontSource.fontStyle ?? raw.fontStyle ?? raw.style,
        });
      } else {
        if (!nonEmptyStr(fontSource)) {
          warnings.push({ code: 'CLIP_FONT_MISSING', field: 'clips', index });
          return;
        }
        descriptor = parseFontDescriptorInternal({
          name: fontSource,
          weight: raw.fontWeight ?? raw.weight,
          style: raw.fontStyle ?? raw.style,
        });
      }
    } catch (err) {
      warnings.push({
        code: 'INVALID_CLIP_ENTRY',
        field: 'clips',
        index,
        message: err.message,
      });
      return;
    }

    const clipId = clipIdOf(raw, index);
    const existing = projectMap.get(descriptor.key);
    if (existing) {
      existing.clipIds.add(clipId);
    } else {
      projectMap.set(descriptor.key, {
        descriptor,
        clipIds: new Set([clipId]),
        order: projectMap.size,
      });
    }
  });
}

function analyzeFontInput(input) {
  if (!isPlainObject(input)) fail('input must be a plain object');
  const warnings = [];
  const projectMap = collectProjectFonts(input.projectFonts, warnings);
  collectClipFonts(input.clips, projectMap, warnings);
  const installedDescriptors = normalizeFontList(input.installedFonts, 'installedFonts', warnings);
  const installedIndex = buildInstalledIndex(installedDescriptors, warnings);

  const missing = [];
  const available = [];
  for (const record of projectMap.values()) {
    const descriptor = record.descriptor;
    const clipIds = Array.from(record.clipIds);
    const { match, matchType } = findInstalledMatch(descriptor, installedIndex);
    const entry = {
      ...fontInfo(descriptor),
      clipCount: clipIds.length,
      clipIds,
    };
    if (match) {
      available.push({
        ...entry,
        matchedBy: matchType,
        matchedFont: fontInfo(match),
      });
    } else {
      missing.push({ ...entry, matchedBy: null });
    }
  }

  const missingCount = missing.length;
  const availableCount = available.length;
  const ui = missingCount > 0
    ? {
      icon: 'warning',
      tone: 'warning',
      label: '누락 글꼴 감지',
      hint: `${missingCount}개 글꼴이 설치되어 있지 않습니다.`,
    }
    : {
      icon: 'check',
      tone: 'neutral',
      label: '모든 글꼴 설치됨',
      hint: '대체할 글꼴이 없습니다.',
    };

  return {
    analysis: {
      checkedFontCount: projectMap.size,
      installedFontCount: installedIndex.unique.length,
      missingCount,
      availableCount,
      missing,
      available,
      warnings,
      ui,
    },
    installedIndex,
  };
}

export function detectMissingFonts(input) {
  return deepFreeze(analyzeFontInput(input).analysis);
}

function resolveLimit(value) {
  if (value === undefined || value === null) return 3;
  if (!Number.isInteger(value) || value < 1) fail('limit must be a positive integer');
  return Math.min(value, 50);
}

function familyTokensOf(family) {
  return family.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function jaccardSimilarity(aTokens, bTokens) {
  const a = new Set(aTokens);
  const b = new Set(bTokens);
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function scoreCandidate(target, candidate) {
  const sameFamily = target.familyKey === candidate.familyKey;
  const sameCategory = (
    target.category === candidate.category
    && target.category !== FONT_FAMILY_CLASS.UNKNOWN
  );
  let categoryScore = 0;
  if (sameCategory) categoryScore = 400;
  else if (
    target.category === FONT_FAMILY_CLASS.UNKNOWN
    || candidate.category === FONT_FAMILY_CLASS.UNKNOWN
  ) {
    categoryScore = 120;
  }

  const similarity = jaccardSimilarity(
    familyTokensOf(target.family),
    familyTokensOf(candidate.family),
  );
  const familyNameScore = Math.round(200 * similarity);
  const weightDelta = Math.abs(target.weight - candidate.weight);
  const weightScore = Math.round(100 - Math.min(100, weightDelta / 9));
  const sameStyle = target.style === candidate.style;
  const styleScore = sameStyle ? 80 : 0;

  const score = (sameFamily ? 1000 : 0)
    + categoryScore
    + familyNameScore
    + weightScore
    + styleScore;

  const reasons = [];
  if (sameFamily) reasons.push('same-family');
  if (sameCategory) reasons.push('same-category');
  if (similarity >= 0.5) reasons.push('family-name-similar');
  if (weightDelta === 0) reasons.push('weight-exact');
  else if (weightDelta <= 100) reasons.push('weight-close');
  else if (weightDelta <= 300) reasons.push('weight-near');
  if (sameStyle) reasons.push('same-style');
  else reasons.push('style-different');

  return {
    ...fontInfo(candidate),
    score,
    weightDelta,
    sameFamily,
    sameStyle,
    sameCategory,
    familySimilarity: Number(similarity.toFixed(3)),
    reasons,
  };
}

function rankFromIndex(targetDescriptor, installedIndex, limit) {
  const candidates = installedIndex.unique.map((candidate) => (
    scoreCandidate(targetDescriptor, candidate)
  ));
  candidates.sort((a, b) => (
    b.score - a.score
    || a.weightDelta - b.weightDelta
    || Number(b.sameStyle) - Number(a.sameStyle)
    || b.weight - a.weight
    || a.key.localeCompare(b.key)
  ));
  return candidates.slice(0, limit);
}

export function rankSubstituteCandidates(missingFont, installedFonts, options = {}) {
  if (!isPlainObject(options)) fail('options must be a plain object');
  const limit = resolveLimit(options.limit);
  const targetDescriptor = parseFontDescriptorInternal(missingFont);
  const warnings = [];
  const installedDescriptors = normalizeFontList(installedFonts, 'installedFonts', warnings);
  const installedIndex = buildInstalledIndex(installedDescriptors, null);
  return deepFreeze(rankFromIndex(targetDescriptor, installedIndex, limit));
}

function buildSuggestionData(input) {
  const { analysis, installedIndex } = analyzeFontInput(input);
  const limit = resolveLimit(input.limit);
  const missing = analysis.missing.map((entry) => {
    const suggestions = rankFromIndex(entry, installedIndex, limit);
    return {
      ...entry,
      suggestions,
      recommended: suggestions[0] ?? null,
    };
  });
  return {
    analysis: { ...analysis, limit, missing },
    installedIndex,
  };
}

export function suggestFontSubstitutes(input) {
  return deepFreeze(buildSuggestionData(input).analysis);
}

export function matchInstalledFont(font, installedFonts) {
  const descriptor = parseFontDescriptorInternal(font);
  const warnings = [];
  const installedDescriptors = normalizeFontList(installedFonts, 'installedFonts', warnings);
  const installedIndex = buildInstalledIndex(installedDescriptors, null);
  const { match, matchType } = findInstalledMatch(descriptor, installedIndex);
  return deepFreeze({
    installed: Boolean(match),
    matchType,
    requested: fontInfo(descriptor),
    match: match ? fontInfo(match) : null,
    warnings,
  });
}

export function isFontAvailable(font, installedFonts) {
  return matchInstalledFont(font, installedFonts).installed;
}

function resolveChoiceTarget(value, missingList) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const byKey = missingList.find((entry) => entry.key === trimmed);
    if (byKey) return byKey;

    try {
      const descriptor = parseFontDescriptorInternal(trimmed);
      const exact = missingList.find((entry) => entry.key === descriptor.key);
      if (exact) return exact;
      const sameFamily = missingList.filter((entry) => (
        entry.familyKey === descriptor.familyKey
      ));
      if (sameFamily.length === 1) return sameFamily[0];
    } catch {
      // key/name lookup below still applies
    }

    const normalized = normalizeDisplayText(trimmed).toLowerCase();
    const byName = missingList.find((entry) => (
      normalizeDisplayText(entry.name).toLowerCase() === normalized
    ));
    if (byName) return byName;
    const byFamilyName = missingList.find((entry) => (
      normalizeDisplayText(entry.family).toLowerCase() === normalized
    ));
    if (byFamilyName) return byFamilyName;
    return null;
  }

  if (isPlainObject(value)) {
    if (typeof value.key === 'string') {
      const byKey = missingList.find((entry) => entry.key === value.key);
      if (byKey) return byKey;
    }
    try {
      const descriptor = parseFontDescriptorInternal(value);
      const exact = missingList.find((entry) => entry.key === descriptor.key);
      if (exact) return exact;
      const sameFamily = missingList.filter((entry) => (
        entry.familyKey === descriptor.familyKey
      ));
      if (sameFamily.length === 1) return sameFamily[0];
    } catch {
      // wrapper object fallback below
    }
    for (const field of ['fontKey', 'font', 'name', 'fontName', 'family']) {
      const nested = value[field];
      if (nested !== undefined && nested !== value) {
        const resolved = resolveChoiceTarget(nested, missingList);
        if (resolved) return resolved;
      }
    }
  }

  return null;
}

function resolveSubstituteValue(raw, installedIndex, warnings, context) {
  let descriptor;
  try {
    descriptor = parseFontDescriptorInternal(raw);
  } catch (err) {
    warnings.push({
      code: 'INVALID_SUBSTITUTE',
      ...context,
      message: err.message,
    });
    return null;
  }
  const { match, matchType } = findInstalledMatch(descriptor, installedIndex);
  if (match) {
    return { descriptor: match, matchType, installed: true };
  }
  warnings.push({
    code: 'SUBSTITUTE_NOT_INSTALLED',
    ...context,
    key: descriptor.key,
    name: descriptor.name,
  });
  return { descriptor, matchType: null, installed: false };
}

function normalizeChoices(choices, missingList, installedIndex, warnings) {
  const map = new Map();
  if (choices === undefined || choices === null) return map;

  let entries;
  if (Array.isArray(choices)) {
    entries = choices.map((raw, index) => ({ raw, index }));
  } else if (isPlainObject(choices)) {
    entries = Object.entries(choices).map(([key, value]) => {
      if (
        isPlainObject(value)
        && (
          value.substitute !== undefined
          || value.replacement !== undefined
          || value.to !== undefined
          || value.scope !== undefined
          || value.clipIds !== undefined
        )
      ) {
        return { raw: { font: key, ...value }, index: key };
      }
      return { raw: { font: key, substitute: value }, index: key };
    });
  } else {
    fail('choices must be an array or plain object when present');
  }

  for (const { raw, index } of entries) {
    if (!isPlainObject(raw)) {
      warnings.push({ code: 'INVALID_CHOICE_ENTRY', index });
      continue;
    }
    const targetValue = raw.fontKey ?? raw.font ?? raw.key ?? raw.name ?? raw.fontName;
    const target = resolveChoiceTarget(targetValue, missingList);
    if (!target) {
      warnings.push({
        code: 'UNKNOWN_CHOICE_FONT',
        index,
        font: typeof targetValue === 'string' ? targetValue : null,
      });
      continue;
    }

    const substituteRaw = raw.substitute ?? raw.replacement ?? raw.to ?? raw.with;
    if (substituteRaw === undefined || substituteRaw === null) {
      warnings.push({
        code: 'CHOICE_SUBSTITUTE_MISSING',
        index,
        font: target.name,
      });
      continue;
    }

    const resolved = resolveSubstituteValue(
      substituteRaw,
      installedIndex,
      warnings,
      { index, font: target.name },
    );
    if (!resolved) continue;

    let scope;
    if (raw.scope === undefined || raw.scope === null) {
      scope = Array.isArray(raw.clipIds) && raw.clipIds.length > 0 ? 'clips' : 'all';
    } else if (raw.scope === FONT_SUBSTITUTE_SCOPE.ALL || raw.scope === FONT_SUBSTITUTE_SCOPE.CLIPS) {
      scope = raw.scope;
    } else {
      warnings.push({
        code: 'INVALID_CHOICE_SCOPE',
        index,
        font: target.name,
        scope: raw.scope,
      });
      continue;
    }

    let state = map.get(target.key);
    if (!state) {
      state = {
        global: null,
        globalSource: null,
        byClip: new Map(),
        clipSources: new Map(),
      };
      map.set(target.key, state);
    }

    if (scope === FONT_SUBSTITUTE_SCOPE.ALL) {
      state.global = resolved;
      state.globalSource = 'user';
    } else {
      if (!Array.isArray(raw.clipIds) || raw.clipIds.length === 0) {
        warnings.push({
          code: 'CHOICE_CLIP_IDS_EMPTY',
          index,
          font: target.name,
        });
        continue;
      }
      for (const rawClipId of raw.clipIds) {
        const clipId = normalizeClipIdValue(rawClipId);
        if (!clipId) {
          warnings.push({
            code: 'INVALID_CHOICE_CLIP_ID',
            index,
            font: target.name,
          });
          continue;
        }
        if (!target.clipIds.includes(clipId)) {
          warnings.push({
            code: 'UNKNOWN_CLIP_ID',
            index,
            font: target.name,
            clipId,
          });
        }
        state.byClip.set(clipId, resolved);
        state.clipSources.set(clipId, 'user');
      }
    }
  }

  return map;
}

export function buildSubstitutionPlan(input) {
  const { analysis, installedIndex } = buildSuggestionData(input);
  const warnings = [...analysis.warnings];
  const choiceMap = normalizeChoices(input.choices, analysis.missing, installedIndex, warnings);

  const assignments = [];
  const clipAssignments = [];
  const unresolved = [];

  for (const missingEntry of analysis.missing) {
    const originalFont = fontInfo(missingEntry);
    const choiceState = choiceMap.get(missingEntry.key) ?? null;
    let globalResolved = choiceState?.global ?? null;
    let defaultSource = globalResolved ? 'user' : 'none';

    if (!globalResolved && missingEntry.recommended) {
      const recommendedDescriptor = installedIndex.byKey.get(missingEntry.recommended.key);
      if (recommendedDescriptor) {
        globalResolved = {
          descriptor: recommendedDescriptor,
          matchType: missingEntry.recommended.sameFamily ? 'family-variant' : 'similar',
          installed: true,
        };
        defaultSource = 'recommended';
      }
    }

    const overrides = [];
    const resolvedClipIds = [];
    const unresolvedClipIds = [];

    for (const clipId of missingEntry.clipIds) {
      const clipOverride = choiceState?.byClip.get(clipId) ?? null;
      const chosen = clipOverride ?? globalResolved;
      const source = clipOverride
        ? (choiceState?.clipSources.get(clipId) ?? 'user')
        : (chosen ? defaultSource : 'none');

      if (clipOverride) {
        overrides.push({
          clipId,
          substitute: fontInfo(clipOverride.descriptor),
          source,
        });
      }

      const assignment = {
        clipId,
        fontKey: missingEntry.key,
        originalFont,
        originalFontName: missingEntry.name,
        substitute: chosen ? fontInfo(chosen.descriptor) : null,
        substituteName: chosen ? chosen.descriptor.name : null,
        source,
      };
      clipAssignments.push(assignment);

      if (chosen) resolvedClipIds.push(clipId);
      else unresolvedClipIds.push(clipId);
    }

    const scope = overrides.length > 0
      ? FONT_SUBSTITUTE_SCOPE.CLIPS
      : (globalResolved ? FONT_SUBSTITUTE_SCOPE.ALL : FONT_SUBSTITUTE_SCOPE.NONE);

    assignments.push({
      fontKey: missingEntry.key,
      originalFont,
      defaultSubstitute: globalResolved ? fontInfo(globalResolved.descriptor) : null,
      defaultSource,
      scope,
      clipIds: [...missingEntry.clipIds],
      resolvedClipIds,
      unresolvedClipIds,
      overrides,
    });

    if (missingEntry.clipIds.length > 0) {
      if (unresolvedClipIds.length > 0) {
        unresolved.push({
          fontKey: missingEntry.key,
          name: missingEntry.name,
          reason: 'no-substitute',
          clipIds: unresolvedClipIds,
        });
      }
    } else if (!globalResolved) {
      unresolved.push({
        fontKey: missingEntry.key,
        name: missingEntry.name,
        reason: 'no-substitute',
        clipIds: [],
      });
    }
  }

  let status;
  if (analysis.missingCount === 0) status = FONT_SUBSTITUTE_STATUS.NOTHING_MISSING;
  else if (unresolved.length === 0) status = FONT_SUBSTITUTE_STATUS.OK;
  else status = FONT_SUBSTITUTE_STATUS.NEEDS_REVIEW;

  const substitutedClipCount = clipAssignments.filter((entry) => entry.substitute).length;
  const unresolvedClipCount = clipAssignments.filter((entry) => !entry.substitute).length;

  const ui = status === FONT_SUBSTITUTE_STATUS.NOTHING_MISSING
    ? {
      icon: 'check',
      tone: 'neutral',
      label: '모든 글꼴 설치됨',
      hint: '대체할 글꼴이 없습니다.',
    }
    : status === FONT_SUBSTITUTE_STATUS.OK
      ? {
        icon: 'swap',
        tone: 'info',
        label: '대체 글꼴 적용 준비됨',
        hint: `${substitutedClipCount}개 클립에 대체 글꼴을 적용할 수 있습니다.`,
      }
      : {
        icon: 'warning',
        tone: 'warning',
        label: '대체 글꼴 선택 필요',
        hint: `${unresolved.length}개 글꼴의 대체 글꼴을 선택해 주세요.`,
      };

  return deepFreeze({
    ...analysis,
    warnings,
    missing: analysis.missing,
    assignments,
    clipAssignments,
    unresolved,
    status,
    preservedOriginals: analysis.missing.map((entry) => fontInfo(entry)),
    summary: {
      missingFontCount: analysis.missingCount,
      availableFontCount: analysis.availableCount,
      assignmentCount: assignments.length,
      clipAssignmentCount: clipAssignments.length,
      substitutedClipCount,
      unresolvedFontCount: unresolved.length,
      unresolvedClipCount,
    },
    ui,
  });
}

function originalFontFromRaw(raw) {
  if (raw === undefined || raw === null) return null;
  try {
    return fontInfo(parseFontDescriptorInternal(raw));
  } catch {
    return null;
  }
}

export function applyFontSubstitution(clips, plan) {
  if (!Array.isArray(clips)) fail('clips must be an array');
  if (!isPlainObject(plan)) fail('plan must be a plain object');

  const clipAssignments = Array.isArray(plan.clipAssignments) ? plan.clipAssignments : [];
  const assignments = Array.isArray(plan.assignments) ? plan.assignments : [];

  const byClip = new Map();
  for (const assignment of clipAssignments) {
    if (isPlainObject(assignment) && typeof assignment.clipId === 'string') {
      byClip.set(assignment.clipId, assignment);
    }
  }
  const byFont = new Map();
  for (const assignment of assignments) {
    if (
      isPlainObject(assignment)
      && assignment.originalFont?.key
      && assignment.defaultSubstitute
    ) {
      byFont.set(assignment.originalFont.key, assignment);
    }
  }

  const applied = clips.map((raw, index) => {
    if (!isPlainObject(raw)) return raw;
    const clipId = clipIdOf(raw, index);
    let assignment = byClip.get(clipId) ?? null;
    let substitute = assignment?.substitute ?? null;
    let originalFont = assignment?.originalFont ?? null;
    let source = assignment?.source ?? null;

    if (!substitute) {
      const fontSource = raw.font ?? raw.fontFamily ?? raw.fontName ?? raw.name;
      let currentKey = null;
      try {
        if (isPlainObject(fontSource)) {
          currentKey = parseFontDescriptorInternal({
            ...fontSource,
            weight: fontSource.weight ?? fontSource.fontWeight ?? raw.fontWeight ?? raw.weight,
            style: fontSource.style ?? fontSource.fontStyle ?? raw.fontStyle ?? raw.style,
          }).key;
        } else if (nonEmptyStr(fontSource)) {
          currentKey = parseFontDescriptorInternal({
            name: fontSource,
            weight: raw.fontWeight ?? raw.weight,
            style: raw.fontStyle ?? raw.style,
          }).key;
        }
      } catch {
        currentKey = null;
      }
      if (currentKey) {
        const fontAssignment = byFont.get(currentKey);
        if (fontAssignment?.defaultSubstitute) {
          assignment = fontAssignment;
          substitute = fontAssignment.defaultSubstitute;
          originalFont = fontAssignment.originalFont;
          source = fontAssignment.defaultSource ?? 'plan';
        }
      }
    }

    if (!substitute) return { ...raw };

    const preservedOriginal = originalFontFromRaw(raw.originalFont) ?? originalFont;
    return {
      ...raw,
      font: substitute.name,
      fontFamily: substitute.family,
      fontWeight: substitute.weight,
      fontStyle: substitute.style,
      originalFont: { ...preservedOriginal },
      fontSubstitution: {
        applied: true,
        originalFont: { ...preservedOriginal },
        substitute: fontInfo(substitute),
        source,
      },
    };
  });

  return deepFreeze(applied);
}

export function restoreOriginalFonts(clips, installedFonts) {
  if (!Array.isArray(clips)) fail('clips must be an array');
  const warnings = [];
  const installedDescriptors = normalizeFontList(installedFonts, 'installedFonts', warnings);
  const installedIndex = buildInstalledIndex(installedDescriptors, null);

  const restored = [];
  const pending = [];
  const out = clips.map((raw, index) => {
    if (!isPlainObject(raw)) return raw;
    if (raw.originalFont === undefined || raw.originalFont === null) return { ...raw };

    const clipId = clipIdOf(raw, index);
    const originalDescriptor = originalFontFromRaw(raw.originalFont);
    if (!originalDescriptor) {
      pending.push({
        clipId,
        reason: 'invalid-original',
        originalFont: raw.originalFont,
      });
      return { ...raw };
    }

    const { match, matchType } = findInstalledMatch(originalDescriptor, installedIndex);
    if (!match) {
      pending.push({
        clipId,
        originalFont: originalDescriptor,
        substitute: raw.font ?? raw.fontFamily ?? null,
      });
      return { ...raw };
    }

    const { originalFont, fontSubstitution, ...rest } = raw;
    restored.push({
      clipId,
      from: raw.font ?? raw.fontFamily ?? null,
      to: originalDescriptor.name,
      matchType,
    });
    return {
      ...rest,
      font: originalDescriptor.name,
      fontFamily: originalDescriptor.family,
      fontWeight: originalDescriptor.weight,
      fontStyle: originalDescriptor.style,
      fontRestored: true,
    };
  });

  return deepFreeze({
    clips: out,
    restored,
    pending,
    restoredCount: restored.length,
    pendingCount: pending.length,
    warnings,
  });
}

export function runFontSubstituteRecipe(recipe) {
  if (!isPlainObject(recipe)) fail('recipe must be a plain object');

  if (recipe.operation !== undefined) {
    if (recipe.operation !== FONT_SUBSTITUTE_OPERATION.id) {
      throw new RangeError(`unknown operation: ${recipe.operation}`);
    }
    if (!isPlainObject(recipe.input)) fail('operation input must be a plain object');
    const innerOp = recipe.input.op ?? 'plan';
    return runFontSubstituteRecipe({ ...recipe.input, op: innerOp });
  }

  switch (recipe.op) {
    case 'detect':
      return detectMissingFonts({
        projectFonts: recipe.projectFonts,
        installedFonts: recipe.installedFonts,
        clips: recipe.clips,
      });
    case 'suggest':
      return suggestFontSubstitutes({
        projectFonts: recipe.projectFonts,
        installedFonts: recipe.installedFonts,
        clips: recipe.clips,
        limit: recipe.limit,
      });
    case 'plan':
      return buildSubstitutionPlan({
        projectFonts: recipe.projectFonts,
        installedFonts: recipe.installedFonts,
        clips: recipe.clips,
        choices: recipe.choices,
        limit: recipe.limit,
      });
    case 'apply':
      return applyFontSubstitution(recipe.clips, recipe.plan);
    case 'restore':
      return restoreOriginalFonts(recipe.clips, recipe.installedFonts);
    case 'match':
      return matchInstalledFont(recipe.font, recipe.installedFonts);
    default:
      throw new RangeError(`unknown recipe op: ${recipe.op}`);
  }
}
