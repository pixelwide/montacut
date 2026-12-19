/**
 * text-shadow-outline-ui.mjs
 * 텍스트/자막 그림자(offset/blur/opacity)와 외곽선(width/color) 스타일 전용 순수 모듈.
 * DOM/저장소/프레임워크 의존 없음. 텍스트 편집·자막 프리셋과 무관하게 그림자/외곽선만 다룬다.
 */
const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const SUPPORTED_KINDS = new Set(['text', 'subtitle']);
const lim = (min, max) => Object.freeze({ min, max });
export const STYLE_SCHEMA_VERSION = 1;
export const LIMITS = Object.freeze({
  offset: lim(-50, 50), blur: lim(0, 50), opacity: lim(0, 1),
  outlineWidth: lim(0, 20), fontSize: lim(8, 200), outlineRatio: lim(0, 0.25),
});
const ps = (label, offsetX, offsetY, blur, opacity) =>
  Object.freeze({ label, shadow: Object.freeze({ offsetX, offsetY, blur, opacity }) });
export const DEFAULT_STYLE = Object.freeze({
  shadow: Object.freeze({ offsetX: 2, offsetY: 2, blur: 4, opacity: 0.6, color: '#000000' }),
  outline: Object.freeze({ width: 2, color: '#000000' }),
});
export const SHADOW_PRESETS = Object.freeze({
  weak: ps('약하게', 1, 1, 2, 0.35), normal: ps('보통', 2, 2, 6, 0.55), strong: ps('강하게', 3, 4, 12, 0.8),
});
const NUM_FIELDS = [
  ['shadow', 'offsetX', LIMITS.offset], ['shadow', 'offsetY', LIMITS.offset],
  ['shadow', 'blur', LIMITS.blur], ['shadow', 'opacity', LIMITS.opacity],
  ['outline', 'width', LIMITS.outlineWidth],
];
const COLOR_FIELDS = [['shadow', 'color'], ['outline', 'color']];
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const round = (n, digits = 4) => Math.round((n + Number.EPSILON) * 10 ** digits) / 10 ** digits;
const objOr = (v) => (v && typeof v === 'object' ? v : {});
/** #RGB/#RRGGBB/#RRGGBBAA 를 소문자 #rrggbb 또는 #rrggbbaa 로 정규화. 실패 시 null. */
export function normalizeColor(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!HEX_RE.test(s)) return null;
  let hex = s.slice(1).toLowerCase();
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  return `#${hex}`;
}
/** 완전한 스타일 객체의 범위/색상 검증. errors가 빈 배열이면 정상. */
export function validateStyle(style) {
  if (!style || typeof style !== 'object') return [{ field: 'style', code: 'invalid_style' }];
  const errors = [];
  for (const group of ['shadow', 'outline']) {
    if (!style[group] || typeof style[group] !== 'object') errors.push({ field: group, code: 'invalid_style' });
  }
  for (const [group, key, l] of NUM_FIELDS) {
    const obj = style[group];
    if (!obj || typeof obj !== 'object') continue;
    const field = `${group}.${key}`;
    const v = obj[key];
    if (v === undefined) errors.push({ field, code: 'missing_field' });
    else if (!isNum(v)) errors.push({ field, code: 'invalid_number' });
    else if (v < l.min || v > l.max) errors.push({ field, code: 'out_of_range' });
  }
  for (const [group, key] of COLOR_FIELDS) {
    const obj = style[group];
    if (!obj || typeof obj !== 'object') continue;
    const field = `${group}.${key}`;
    if (obj[key] === undefined) errors.push({ field, code: 'missing_field' });
    else if (normalizeColor(obj[key]) === null) errors.push({ field, code: 'invalid_color' });
  }
  return errors;
}
/** 부분 입력을 기본값/클램프/색상 보정으로 항상 유효한 새 스타일로 만든다. */
export function normalizeStyle(input = {}) {
  const errors = [];
  const src = objOr(input);
  const out = { shadow: {}, outline: {} };
  for (const [group, key, l] of NUM_FIELDS) {
    const obj = objOr(src[group]);
    const field = `${group}.${key}`;
    const value = obj[key];
    if (!isNum(value)) {
      if (value !== undefined) errors.push({ field, code: 'invalid_number' });
      out[group][key] = clamp(DEFAULT_STYLE[group][key], l.min, l.max);
    } else {
      const c = clamp(value, l.min, l.max);
      if (c !== value) errors.push({ field, code: 'clamped' });
      out[group][key] = round(c);
    }
  }
  for (const [group, key] of COLOR_FIELDS) {
    const obj = objOr(src[group]);
    const field = `${group}.${key}`;
    const c = normalizeColor(obj[key]);
    if (c !== null) out[group][key] = c;
    else {
      if (obj[key] !== undefined) errors.push({ field, code: 'invalid_color' });
      out[group][key] = DEFAULT_STYLE[group][key];
    }
  }
  return { style: out, errors };
}
/** 스타일의 정규화된 깊은 복사본. */
export const cloneStyle = (style) => normalizeStyle(style).style;
/** 그림자 프리셋 목록(새 복사본). */
export function listShadowPresets() {
  return Object.keys(SHADOW_PRESETS).map((id) => ({
    id, label: SHADOW_PRESETS[id].label, shadow: { ...SHADOW_PRESETS[id].shadow },
  }));
}
/** 그림자 프리셋 적용. 외곽선과 그림자 색상은 유지한다. */
export function applyShadowPreset(style, presetId) {
  const preset = SHADOW_PRESETS[presetId];
  if (!preset) return { ok: false, errors: [{ field: 'presetId', code: 'unknown_preset' }] };
  const { style: base } = normalizeStyle(style);
  return {
    ok: true, presetId,
    style: { shadow: { ...preset.shadow, color: base.shadow.color }, outline: { ...base.outline } },
  };
}
const safeFontSize = (fs) => clamp(isNum(fs) ? fs : 48, LIMITS.fontSize.min, LIMITS.fontSize.max);
/** 외곽선 두께(px)를 글자 크기 대비 비율로 환산(0~0.25 클램프). */
export function outlineWidthToRatio(width, fontSize = 48) {
  const w = clamp(isNum(width) ? width : DEFAULT_STYLE.outline.width, LIMITS.outlineWidth.min, LIMITS.outlineWidth.max);
  return round(clamp(w / safeFontSize(fontSize), LIMITS.outlineRatio.min, LIMITS.outlineRatio.max), 4);
}
/** 글자 크기 대비 비율을 외곽선 두께(px)로 환산(0~20px 클램프). */
export function outlineRatioToWidth(ratio, fontSize = 48) {
  const r = clamp(isNum(ratio) ? ratio : 0, LIMITS.outlineRatio.min, LIMITS.outlineRatio.max);
  return round(clamp(r * safeFontSize(fontSize), LIMITS.outlineWidth.min, LIMITS.outlineWidth.max), 2);
}
/** WCAG 상대 휘도(0~1). 잘못된 색상은 null. */
export function relativeLuminance(color) {
  const c = normalizeColor(color);
  if (!c) return null;
  const hex = c.slice(1, 7);
  const lin = [0, 2, 4].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return round(0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2], 6);
}
/** 두 색의 명도 대비(1~21). 잘못된 색상은 null. */
export function contrastRatio(fg, bg) {
  const a = relativeLuminance(fg);
  const b = relativeLuminance(bg);
  if (a === null || b === null) return null;
  return round((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), 2);
}
/** 배경/글자 대비 기반 권장 외곽선 비율과 두께 제안. */
export function recommendOutline({ textColor = '#ffffff', backgroundColor = '#000000', fontSize = 48 } = {}) {
  const cr = contrastRatio(textColor, backgroundColor) ?? 1;
  const level = cr >= 7 ? 'weak' : cr >= 4.5 ? 'normal' : 'strong';
  const ratio = level === 'weak' ? 0.02 : level === 'normal' ? 0.045 : 0.08;
  return { contrastRatio: cr, level, ratio, width: outlineRatioToWidth(ratio, fontSize) };
}
/** 현재 스타일의 가독성 점수(0~100)와 권장 외곽선 두께. */
export function evaluateReadability(style, options = {}) {
  const { textColor = '#ffffff', backgroundColor = '#000000', fontSize = 48 } = options;
  const { style: s } = normalizeStyle(style);
  const rec = recommendOutline({ textColor, backgroundColor, fontSize });
  const ratio = outlineWidthToRatio(s.outline.width, fontSize);
  const contrastPart = Math.min(rec.contrastRatio / 7, 1) * 60;
  const outlinePart = Math.min(ratio / rec.ratio, 1) * 25;
  const hasShadow = s.shadow.opacity > 0 && (s.shadow.blur > 0 || s.shadow.offsetX !== 0 || s.shadow.offsetY !== 0);
  return {
    score: Math.round(clamp(contrastPart + outlinePart + (hasShadow ? 15 : 0), 0, 100)),
    contrastRatio: rec.contrastRatio, level: rec.level, outlineRatio: ratio,
    recommendedRatio: rec.ratio, recommendedOutlineWidth: rec.width, needsOutline: ratio < rec.ratio,
  };
}
/** 스코프(selected/kind/all)에 따라 일괄 적용 대상 id와 제외 사유를 판정한다. */
export function selectBulkTargets(items, scope) {
  const list = Array.isArray(items) ? items : [];
  const ids = [], skipped = [], errors = [];
  if (!scope || typeof scope !== 'object' || !['selected', 'kind', 'all'].includes(scope.type)) {
    return { ids, skipped, errors: [{ field: 'scope', code: 'invalid_scope' }] };
  }
  const byId = new Map(list.map((it) => [it?.id, it]));
  const accept = (item) => {
    const reason = !item || !SUPPORTED_KINDS.has(item.kind) ? 'unsupported_kind' : item.locked ? 'locked' : null;
    if (reason) skipped.push({ id: item?.id, reason });
    else if (!ids.includes(item.id)) ids.push(item.id);
  };
  if (scope.type === 'selected') {
    if (!Array.isArray(scope.ids)) errors.push({ field: 'scope.ids', code: 'invalid_ids' });
    for (const id of Array.isArray(scope.ids) ? scope.ids : []) {
      const item = byId.get(id);
      if (!item) skipped.push({ id, reason: 'not_found' });
      else accept(item);
    }
    return { ids, skipped, errors };
  }
  if (scope.type === 'kind') {
    const kinds = Array.isArray(scope.kinds) ? scope.kinds : scope.kind ? [scope.kind] : [];
    if (kinds.length === 0) errors.push({ field: 'scope.kinds', code: 'invalid_kinds' });
    const kindSet = new Set(kinds);
    for (const item of list) if (kindSet.has(item?.kind)) accept(item);
    return { ids, skipped, errors };
  }
  for (const item of list) accept(item);
  return { ids, skipped, errors };
}
/** 대상 항목들에 스타일을 일괄 적용한 새 items를 반환한다(원본 불변). */
export function applyBulkStyle(items, { style, scope } = {}) {
  const list = Array.isArray(items) ? items : [];
  const { ids, skipped, errors } = selectBulkTargets(list, scope);
  if (errors.length > 0) return { ok: false, errors, items: list, targetIds: [], changes: [], skipped };
  const { style: next, errors: styleErrors } = normalizeStyle(style);
  const idSet = new Set(ids), changes = [];
  const nextItems = list.map((item) => {
    if (!item || !idSet.has(item.id)) return item;
    const before = cloneStyle(item.style), after = cloneStyle(next);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changes.push({ id: item.id, before, after: cloneStyle(after) });
    }
    return { ...item, style: cloneStyle(next) };
  });
  return { ok: true, items: nextItems, targetIds: ids, changes, skipped, style: next, styleErrors };
}
/** 원본 항목의 스타일을 대상들에게 복사한다. 기본적으로 원본 자신은 제외. */
export function copyStyleToTargets(items, { sourceId, scope, includeSource = false } = {}) {
  const list = Array.isArray(items) ? items : [];
  const source = list.find((it) => it?.id === sourceId);
  const empty = { items: list, targetIds: [], changes: [], skipped: [] };
  if (!source) return { ok: false, errors: [{ field: 'sourceId', code: 'not_found' }], ...empty };
  const { ids, skipped, errors } = selectBulkTargets(list, scope);
  if (errors.length > 0) return { ok: false, errors, ...empty, skipped };
  const targetIds = includeSource ? ids : ids.filter((id) => id !== sourceId);
  const result = applyBulkStyle(list, { style: source.style, scope: { type: 'selected', ids: targetIds } });
  return { ok: true, sourceId, style: cloneStyle(source.style), items: result.items, targetIds, changes: result.changes, skipped };
}
/** 스타일을 버전 포함 JSON 문자열로 직렬화. */
export const serializeStyle = (style) =>
  JSON.stringify({ version: STYLE_SCHEMA_VERSION, style: normalizeStyle(style).style });
/** JSON 문자열을 검증해 스타일로 역직렬화. 잘못된 색상/범위/버전은 ok:false. */
export function deserializeStyle(raw) {
  const fail = (field, code) => ({ ok: false, errors: [{ field, code }] });
  if (typeof raw !== 'string') return fail('raw', 'invalid_json');
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return fail('raw', 'invalid_json'); }
  if (!parsed || typeof parsed !== 'object') return fail('raw', 'invalid_json');
  if (parsed.version !== STYLE_SCHEMA_VERSION) return fail('version', 'unsupported_version');
  const errors = validateStyle(parsed.style);
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, style: normalizeStyle(parsed.style).style };
}
export default {
  STYLE_SCHEMA_VERSION, LIMITS, DEFAULT_STYLE, SHADOW_PRESETS,
  normalizeColor, validateStyle, normalizeStyle, cloneStyle,
  listShadowPresets, applyShadowPreset, outlineWidthToRatio, outlineRatioToWidth,
  relativeLuminance, contrastRatio, recommendOutline, evaluateReadability,
  selectBulkTargets, applyBulkStyle, copyStyleToTargets, serializeStyle, deserializeStyle,
};
