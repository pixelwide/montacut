/**
 * MontaCut 자막 스타일 · 상업 사용 가능 무료 폰트 20종 (순수 ESM, DOM/fs 의존 없음)
 *
 * 목록/라이선스 출처는 `docs/modules/subtitle-fonts.md` 가 정본이다.
 * 모든 폰트는 OFL-1.1 이며 상업용 영상 자막의 렌더 결과물에 쓸 수 있다.
 *
 * 필드 이름은 `subtitle-style-preset-ui.mjs` 의 style 과 동일하다:
 *   { fontFamily, fontSize, textColor, backgroundColor, outlineColor, outlineWidth, position }
 *
 * 공개 API 는 모두 새 값을 반환하며 인자를 변경하지 않는다. 잘못된 입력은
 *   { ok: false, errors: [{ field, code }] }  또는 `TypeError` 로 거부한다.
 */

export const SCHEMA_VERSION = 1;
export const FONT_LICENSE_ID = 'OFL-1.1';
export const FONT_LICENSE_NAME = 'SIL Open Font License 1.1';
export const FONT_LICENSE_URL = 'https://openfontlicense.org/open-font-license-official-text/';

export const POSITIONS = Object.freeze([
  'top-left', 'top-center', 'top-right',
  'middle-left', 'middle-center', 'middle-right',
  'bottom-left', 'bottom-center', 'bottom-right',
]);

export const STYLE_FIELDS = Object.freeze([
  'fontFamily', 'fontSize', 'textColor', 'backgroundColor', 'outlineColor', 'outlineWidth', 'position',
]);

export const FONT_SIZE_RANGE = Object.freeze({ min: 8, max: 200 });
export const OUTLINE_WIDTH_RANGE = Object.freeze({ min: 0, max: 20 });

export const FONT_SCRIPT = Object.freeze({
  KOREAN: 'korean',       // 한글 자막 본문에 바로 쓸 수 있음
  LATIN: 'latin',         // 라틴/숫자/기호 강조용
});

const HEX = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const norm = (v) => (typeof v === 'string' ? v.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase() : '');

function slugify(name) {
  if (typeof name !== 'string') return 'font-subtitle';
  const s = name.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s ? s.slice(0, 50) : 'font-subtitle';
}

/**
 * 상업 사용 가능 무료 폰트 20종. `docs/modules/subtitle-fonts.md` 표 1번~20번 순서.
 *
 * Gmarket Sans OFL-1.1 근거: 공식 배포 `GmarketSansTTF.zip` 폰트 name-table 라이선스 메타데이터
 *   "Copyright © <2019.>, <eBay Korea Co., Ltd.> (<www.gmarket.co.kr>),
 *    with Reserved Font Name <Gmarket Sans Font>.
 *    This Font Software is licensed under the SIL Open Font License, Version 1.1."
 * 공식 폰트 페이지: https://corp.gmarket.com/fonts/ (2026-12-24 확인)
 */
const RAW_FONTS = [
  { id: 'noto-sans-kr', family: 'Noto Sans KR', label: 'Noto Sans KR', script: 'korean', category: 'sans', license: 'OFL-1.1', source: 'https://github.com/notofonts/noto-cjk', note: '기본 자막 폰트' },
  { id: 'noto-serif-kr', family: 'Noto Serif KR', label: 'Noto Serif KR', script: 'korean', category: 'serif', license: 'OFL-1.1', source: 'https://github.com/notofonts/noto-cjk', note: '명조 계열' },
  { id: 'noto-sans', family: 'Noto Sans', label: 'Noto Sans', script: 'latin', category: 'sans', license: 'OFL-1.1', source: 'https://github.com/notofonts/noto-fonts', note: '다국어 라틴' },
  { id: 'nanum-gothic', family: 'Nanum Gothic', label: '나눔고딕', script: 'korean', category: 'sans', license: 'OFL-1.1', source: 'https://hangeul.naver.com/font', note: '네이버 나눔 고딕' },
  { id: 'nanum-myeongjo', family: 'Nanum Myeongjo', label: '나눔명조', script: 'korean', category: 'serif', license: 'OFL-1.1', source: 'https://hangeul.naver.com/font', note: '네이버 나눔 명조' },
  { id: 'nanum-barun-gothic', family: 'Nanum BarunGothic', label: '나눔바른고딕', script: 'korean', category: 'sans', license: 'OFL-1.1', source: 'https://hangeul.naver.com/font', note: '본고딕 변형' },
  { id: 'gmarket-sans', family: 'Gmarket Sans', label: '지마켓 산스', script: 'korean', category: 'sans', license: 'OFL-1.1', source: 'https://corp.gmarket.com/fonts/', note: '광고/자막용' },
  { id: 'pretendard', family: 'Pretendard', label: 'Pretendard', script: 'korean', category: 'sans', license: 'OFL-1.1', source: 'https://github.com/orioncactus/pretendard', note: '모던 다국어' },
  { id: 'ibm-plex-sans-kr', family: 'IBM Plex Sans KR', label: 'IBM Plex Sans KR', script: 'korean', category: 'sans', license: 'OFL-1.1', source: 'https://github.com/IBM/plex', note: '기업 산세리프' },
  { id: 'source-han-sans', family: 'Source Han Sans', label: 'Source Han Sans', script: 'korean', category: 'sans', license: 'OFL-1.1', source: 'https://github.com/adobe-fonts/source-han-sans', note: 'CJK 통합 산세리프' },
  { id: 'spoqa-han-sans-neo', family: 'Spoqa Han Sans Neo', label: 'Spoqa Han Sans Neo', script: 'korean', category: 'sans', license: 'OFL-1.1', source: 'https://github.com/spoqa/spoqa-han-sans', note: '모던 산세리프' },
  { id: 'do-hyeon', family: 'Do Hyeon', label: '도현', script: 'korean', category: 'display', license: 'OFL-1.1', source: 'https://fonts.google.com/specimen/Do+Hyeon', note: '디스플레이/제목' },
  { id: 'jua', family: 'Jua', label: '주아', script: 'korean', category: 'display', license: 'OFL-1.1', source: 'https://fonts.google.com/specimen/Jua', note: '라운드 디스플레이' },
  { id: 'black-han-sans', family: 'Black Han Sans', label: '검은고딕', script: 'korean', category: 'display', license: 'OFL-1.1', source: 'https://fonts.google.com/specimen/Black+Han+Sans', note: '굵은 제목용' },
  { id: 'gowun-dodum', family: 'Gowun Dodum', label: '고운돋움', script: 'korean', category: 'sans', license: 'OFL-1.1', source: 'https://fonts.google.com/specimen/Gowun+Dodum', note: '부드러운 본문' },
  { id: 'nanum-pen-script', family: 'Nanum Pen Script', label: '나눔손글씨 펜', script: 'korean', category: 'script', license: 'OFL-1.1', source: 'https://fonts.google.com/specimen/Nanum+Pen+Script', note: '손글씨 강조' },
  { id: 'song-myung', family: 'Song Myung', label: '송명', script: 'korean', category: 'serif', license: 'OFL-1.1', source: 'https://fonts.google.com/specimen/Song+Myung', note: '명조 제목용' },
  { id: 'inter', family: 'Inter', label: 'Inter', script: 'latin', category: 'sans', license: 'OFL-1.1', source: 'https://github.com/rsms/inter', note: 'UI/본문 라틴' },
  { id: 'rubik', family: 'Rubik', label: 'Rubik', script: 'latin', category: 'sans', license: 'OFL-1.1', source: 'https://github.com/googlefonts/rubik', note: '라운드 라틴' },
  { id: 'jetbrains-mono', family: 'JetBrains Mono', label: 'JetBrains Mono', script: 'latin', category: 'mono', license: 'OFL-1.1', source: 'https://github.com/JetBrains/JetBrainsMono', note: '고정폭 숫자 강조' },
];

function deepFreeze(value, seen = new WeakSet()) {
  if (value !== null && typeof value === 'object' && !seen.has(value)) {
    seen.add(value);
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key], seen);
  }
  return value;
}

/** 20종 폰트 메타(동결). 필드: id, family, label, script, category, license, source, note, commercial, korean */
export const SUBTITLE_FONTS = deepFreeze(RAW_FONTS.map((f) => ({
  ...f,
  commercial: true,
  korean: f.script === FONT_SCRIPT.KOREAN,
})));

export const FONT_COUNT = SUBTITLE_FONTS.length;

const BY_ID = new Map(SUBTITLE_FONTS.map((f) => [f.id, f]));
const BY_FAMILY = new Map(SUBTITLE_FONTS.map((f) => [norm(f.family), f]));
const BY_LABEL = new Map(SUBTITLE_FONTS.map((f) => [norm(f.label), f]));

/** 폰트 메타 복사본(공유 참조 방지) */
function copyFont(f) {
  return { ...f };
}

/**
 * 상업 사용 가능 폰트만 반환한다(현재 20종 전부 commercial).
 * @returns {Array<object>} 새 복사본 배열
 */
export function listCommercialFonts() {
  return SUBTITLE_FONTS.filter((f) => f.commercial).map(copyFont);
}

/** id·패밀리명·표시 라벨(대소문자/공백 무시) 중 하나로 폰트를 찾는다. 없으면 undefined. */
export function getFont(idOrFamily) {
  const raw = typeof idOrFamily === 'string' ? idOrFamily : '';
  if (!raw.trim()) return undefined;
  const found = BY_ID.get(raw.trim()) ?? BY_FAMILY.get(norm(raw)) ?? BY_LABEL.get(norm(raw));
  return found ? copyFont(found) : undefined;
}

/** 폰트 id/패밀리명이 상업 사용 가능 폰트 목록에 있는지. */
export function isCommercialFont(idOrFamily) {
  const font = getFont(idOrFamily);
  return font !== undefined && font.commercial === true;
}

/** 폰트의 자막 본문 한글 지원 여부. 찾지 못하면 false. */
export function isKoreanFont(idOrFamily) {
  const font = getFont(idOrFamily);
  return font !== undefined && font.korean === true;
}

/**
 * 폰트별 기본 자막 스타일. `subtitle-style-preset-ui.mjs` 의 style 과 같은 형태다.
 * 카테고리(serif/display/script/mono)에 따라 크기·외곽선·위치를 조금씩 다르게 준다.
 */
export function fontDefaultStyle(idOrFamily) {
  const font = getFont(idOrFamily);
  if (!font) return undefined;
  const base = {
    fontFamily: font.family,
    fontSize: 32,
    textColor: '#ffffff',
    backgroundColor: '#000000cc',
    outlineColor: '#000000',
    outlineWidth: 2,
    position: 'bottom-center',
  };
  if (font.category === 'display') return { ...base, fontSize: 44, outlineWidth: 4, backgroundColor: '#00000000' };
  if (font.category === 'script') return { ...base, fontSize: 38, outlineWidth: 2, backgroundColor: '#00000000' };
  if (font.category === 'serif') return { ...base, fontSize: 34, outlineWidth: 2 };
  if (font.category === 'mono') return { ...base, fontSize: 24, outlineWidth: 1, backgroundColor: '#000000b3' };
  if (font.script === FONT_SCRIPT.LATIN) return { ...base, fontSize: 26, outlineWidth: 1 };
  return base;
}

/** 20종 폰트 각각의 `{ fontId, family, label, style }` 기본 스타일 목록. */
export function listFontDefaultStyles() {
  return SUBTITLE_FONTS.map((f) => ({
    fontId: f.id,
    family: f.family,
    label: f.label,
    style: fontDefaultStyle(f.id),
  }));
}

/** 폰트 검색: 질의를 id·패밀리·라벨·분류·note 에서 부분 일치(대소문자/공백 무시). */
export function searchFonts(query, options = {}) {
  const { script, category, limit } = isObj(options) ? options : {};
  let list = SUBTITLE_FONTS.filter((f) => f.commercial);
  if (script) list = list.filter((f) => f.script === script);
  if (category) list = list.filter((f) => f.category === category);
  const q = norm(query);
  if (q) {
    const tokens = q.split(' ').filter(Boolean);
    list = list.filter((f) => {
      const haystack = norm([f.id, f.family, f.label, f.category, f.note].join(' '));
      return tokens.every((t) => haystack.includes(t));
    });
  }
  if (isNum(limit) && limit >= 0) list = list.slice(0, Math.floor(limit));
  return list.map(copyFont);
}

/* ---------------------------------------------------------------- 검증 */

export function validateStyle(style) {
  const errors = [];
  const bad = (field, code) => errors.push({ field, code });
  if (!isObj(style)) return [{ field: 'style', code: 'invalid_type' }];
  if (typeof style.fontFamily !== 'string' || !style.fontFamily.trim() || style.fontFamily.trim().length > 100) {
    bad('style.fontFamily', 'invalid_font_family');
  }
  if (!isNum(style.fontSize) || style.fontSize < FONT_SIZE_RANGE.min || style.fontSize > FONT_SIZE_RANGE.max) {
    bad('style.fontSize', 'out_of_range');
  }
  for (const f of ['textColor', 'backgroundColor', 'outlineColor']) {
    if (typeof style[f] !== 'string' || !HEX.test(style[f])) bad(`style.${f}`, 'invalid_color');
  }
  if (!isNum(style.outlineWidth) || style.outlineWidth < OUTLINE_WIDTH_RANGE.min || style.outlineWidth > OUTLINE_WIDTH_RANGE.max) {
    bad('style.outlineWidth', 'out_of_range');
  }
  if (!POSITIONS.includes(style.position)) bad('style.position', 'invalid_position');
  return errors;
}

export function validateStylePreset(preset) {
  const errors = [];
  if (!isObj(preset)) return [{ field: 'preset', code: 'invalid_type' }];
  if (typeof preset.id !== 'string' || !ID_RE.test(preset.id)) errors.push({ field: 'id', code: 'invalid_id' });
  if (typeof preset.name !== 'string' || !preset.name.trim() || preset.name.trim().length > 60) {
    errors.push({ field: 'name', code: 'invalid_name' });
  }
  const hasFontId = typeof preset.fontId === 'string' && preset.fontId !== '';
  const fontIdFont = hasFontId ? BY_ID.get(preset.fontId) : undefined;
  if (hasFontId && !fontIdFont) errors.push({ field: 'fontId', code: 'unknown_font' });
  errors.push(...validateStyle(preset.style));
  // 폰트는 허용 목록에 있고 fontId·fontFamily 가 서로 일치할 때만 통과한다.
  const familyFont = getFont(preset.style?.fontFamily);
  if (!errors.some((e) => e.code === 'invalid_font_family')) {
    if (!familyFont) {
      errors.push({ field: 'style.fontFamily', code: 'unknown_font' });
    } else if (!familyFont.commercial) {
      errors.push({ field: 'style.fontFamily', code: 'font_not_commercial' });
    } else if (fontIdFont && fontIdFont.id !== familyFont.id) {
      errors.push({ field: 'fontId', code: 'font_mismatch' });
    }
  }
  return errors;
}

/* ---------------------------------------------------------- 프리셋 생성 */

/** 스타일을 정규화한 새 객체를 만든다. 유효하지 않으면 `{ ok: false, errors }` (TypeError 금지). */
function normalizeStyle(style) {
  const errors = validateStyle(style);
  if (errors.length) return { ok: false, errors };
  return { ok: true, style: normalizeStyleValues(style) };
}

/** 검증을 통과한 스타일의 값만 정리한다(내부 전용). */
function normalizeStyleValues(style) {
  return {
    fontFamily: getFont(style.fontFamily)?.family ?? style.fontFamily.trim(),
    fontSize: style.fontSize,
    textColor: style.textColor.toLowerCase(),
    backgroundColor: style.backgroundColor.toLowerCase(),
    outlineColor: style.outlineColor.toLowerCase(),
    outlineWidth: style.outlineWidth,
    position: style.position,
  };
}

/**
 * 폰트 하나로 자막 스타일 프리셋을 만든다.
 * `style` 로 기본값을 일부 덮어쓸 수 있고, 결과 `fontFamily` 는 항상 폰트 패밀리다.
 * @returns {{ok:true, preset:object}|{ok:false, errors:Array}}
 */
export function createStylePreset({ fontId, name, id, style } = {}) {
  const font = getFont(fontId);
  if (!font) return { ok: false, errors: [{ field: 'fontId', code: 'unknown_font' }] };
  const base = fontDefaultStyle(font.id);
  const merged = { ...base, ...(isObj(style) ? style : {}), fontFamily: font.family };
  const candidate = {
    id: typeof id === 'string' && id ? id : `subtitle-${slugify(font.id)}`,
    name: typeof name === 'string' && name.trim() ? name.trim() : `${font.label} 자막`,
    fontId: font.id,
    style: merged,
  };
  const errors = validateStylePreset(candidate);
  if (errors.length) return { ok: false, errors };
  return { ok: true, preset: { ...candidate, name: candidate.name, style: normalizeStyleValues(candidate.style) } };
}

/** 20종 폰트 각각의 기본 프리셋(`createStylePreset({ fontId })`) 목록. */
export function listStylePresets() {
  return SUBTITLE_FONTS.map((f) => createStylePreset({ fontId: f.id }).preset);
}

/** id 로 기본 프리셋을 찾는다(없으면 undefined). */
export function getStylePreset(id) {
  if (typeof id !== 'string' || !id.trim()) return undefined;
  const fontId = id.trim().startsWith('subtitle-') ? id.trim().slice('subtitle-'.length) : id.trim();
  const created = createStylePreset({ fontId });
  return created.ok ? created.preset : undefined;
}

/* ---------------------------------------------------------- 적용 계획 */

/**
 * 현재 자막 스타일에 프리셋을 적용하는 계획을 만든다(원본 불변).
 * `preserveFields` 에 나열한 필드는 현재 값을 유지한다(기본값: 없음).
 * @returns {{ok:true, plan:object}|{ok:false, errors:Array}}
 */
export function planStylePresetApply(style, idOrPreset, options = {}) {
  if (!isObj(style)) return { ok: false, errors: [{ field: 'style', code: 'invalid_type' }] };
  const preset = isObj(idOrPreset) ? idOrPreset : getStylePreset(idOrPreset);
  if (!preset) return { ok: false, errors: [{ field: 'preset', code: 'preset_not_found' }] };
  const presetErrors = validateStylePreset(preset);
  if (presetErrors.length) return { ok: false, errors: presetErrors };

  const opts = isObj(options) ? options : {};
  const preserveFields = Array.isArray(opts.preserveFields)
    ? opts.preserveFields.filter((f) => STYLE_FIELDS.includes(f))
    : [];
  const unknownPreserve = Array.isArray(opts.preserveFields)
    ? opts.preserveFields.filter((f) => !STYLE_FIELDS.includes(f))
    : [];
  if (unknownPreserve.length) {
    return { ok: false, errors: unknownPreserve.map((f) => ({ field: 'options.preserveFields', code: 'unknown_field', value: f })) };
  }

  const before = {};
  for (const f of STYLE_FIELDS) before[f] = style[f];
  const after = {};
  for (const f of STYLE_FIELDS) {
    after[f] = preserveFields.includes(f) ? style[f] : preset.style[f];
  }
  const changedFields = STYLE_FIELDS.filter((f) => before[f] !== after[f]);
  return {
    ok: true,
    plan: {
      presetId: preset.id,
      fontId: preset.fontId ?? getFont(preset.style.fontFamily)?.id ?? null,
      preserveFields,
      before,
      after,
      changedFields,
      inverse: { style: clone(before) },
    },
  };
}

/** 계획을 적용해 새 스타일을 반환한다(원본 불변). */
export function applyStylePreset(style, idOrPreset, options = {}) {
  const planned = planStylePresetApply(style, idOrPreset, options);
  if (!planned.ok) return planned;
  const normalized = normalizeStyle(planned.plan.after);
  if (normalized.ok) {
    // preserveFields 로 유지된 fontFamily 도 허용 목록 검사를 통과해야 한다.
    const font = getFont(normalized.style.fontFamily);
    if (!font || !font.commercial) {
      return { ok: false, errors: [{ field: 'style.fontFamily', code: 'unknown_font' }] };
    }
  }
  if (!normalized.ok) {
    // preserveFields 로 유지된 필드가 없거나 잘못된 경우: 계약대로 { ok:false } 로 거부한다.
    return { ok: false, errors: normalized.errors.map((e) => ({ field: `style.${e.field.replace(/^style\./, '')}`, code: e.code })) };
  }
  return { ok: true, style: normalized.style, plan: planned.plan };
}

/** 계획의 `inverse` 로 스타일을 되돌린다. */
export function revertStylePresetApply(inverse) {
  if (!isObj(inverse) || !isObj(inverse.style)) {
    return { ok: false, errors: [{ field: 'inverse', code: 'invalid_inverse' }] };
  }
  const normalized = normalizeStyle(inverse.style);
  if (!normalized.ok) return { ok: false, errors: normalized.errors };
  return { ok: true, style: normalized.style };
}

/* ------------------------------------------------------- 라이선스 고지 */

/** 20종 폰트의 라이선스 목록. UI 라이선스 안내/저장에 그대로 쓸 수 있다. */
export function listFontLicenses() {
  return SUBTITLE_FONTS.map((f) => ({
    fontId: f.id,
    family: f.family,
    label: f.label,
    license: f.license,
    licenseName: FONT_LICENSE_NAME,
    licenseUrl: FONT_LICENSE_URL,
    source: f.source,
    commercial: f.commercial,
  }));
}

/** 자막 스타일에서 실제 사용 중인 폰트 패밀리만 골라 라이선스 고지를 만든다. */
export function buildFontAttribution(styles = []) {
  const list = Array.isArray(styles) ? styles : [styles];
  const used = new Set();
  for (const s of list) {
    const family = isObj(s) ? (s.fontFamily ?? s.family ?? null) : (typeof s === 'string' ? s : null);
    if (typeof family !== 'string' || !family.trim()) continue;
    used.add(family.trim());
  }
  const entries = [];
  const unknown = [];
  for (const family of used) {
    const font = getFont(family);
    if (!font) { unknown.push(family); continue; }
    entries.push({
      family: font.family,
      license: font.license,
      licenseName: FONT_LICENSE_NAME,
      licenseUrl: FONT_LICENSE_URL,
      source: font.source,
    });
  }
  return {
    licenseId: FONT_LICENSE_ID,
    licenseName: FONT_LICENSE_NAME,
    licenseUrl: FONT_LICENSE_URL,
    entries,
    unknown,
    text: entries.map((e) => `${e.family} — ${e.licenseName} (${e.licenseUrl}) — ${e.source}`).join('\n'),
  };
}

/* ---------------------------------------------------------- 직렬화 */

export function serializeStylePreset(preset) {
  return JSON.stringify({ version: SCHEMA_VERSION, preset: clone(preset) });
}

export function deserializeStylePreset(raw) {
  let data;
  try {
    data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return { ok: false, errors: [{ field: 'json', code: 'invalid_json' }] };
  }
  if (!isObj(data) || data.version !== SCHEMA_VERSION || !isObj(data.preset)) {
    return { ok: false, errors: [{ field: 'root', code: 'invalid_format' }] };
  }
  const errors = validateStylePreset(data.preset);
  if (errors.length) return { ok: false, errors };
  const normalized = normalizeStyle(data.preset.style);
  if (!normalized.ok) return { ok: false, errors: normalized.errors };
  return { ok: true, preset: { ...data.preset, style: normalized.style } };
}
