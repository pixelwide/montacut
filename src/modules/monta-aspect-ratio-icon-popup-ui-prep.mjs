// @ts-nocheck
// monta-aspect-ratio-icon-popup-ui-prep.mjs — 화면 비율 아이콘 메뉴 팝업 순수 모듈(DOM 없음, 불변 상태)
//
// 요구(사장님 2026-12-24 07:49 KST): "화면 비율을 쉽게 아이콘 메뉴 팝업으로 바꿀 수 있게 하자.
// 쇼츠 형태, 가로 형태 시네마틱 비율 등등"
//
// - 비율 목록: 16:9 가로 / 9:16 쇼츠 / 1:1 / 4:5 / 21:9 시네마틱 / 2.39:1 등 (아이콘 글리프 포함)
// - 비율 변경 시 미리보기 프레임(ratio) + 프로젝트 해상도(width/height)가 함께 바뀐다.
// - 클립별로 채우기(fill)/맞추기(fit)/비율유지(keep-ratio) 선택 가능.
// - 비율·모드·클립 선택은 직렬화되어 프로젝트 저장·재개에 유지되고, export settings(MP4)로 그대로 흐른다.
// - AI/API 레시피(runAspectRecipe)로 같은 일을 호출할 수 있다.
export const SCHEMA_VERSION = 1;

export const FIT_MODES = Object.freeze(['fill', 'fit', 'keep-ratio']);
const FIT_MODE_ALIASES = Object.freeze({
  'fill': 'fill', cover: 'fill', 'fill-screen': 'fill',
  'fit': 'fit', contain: 'fit', 'fit-to-frame': 'fit',
  'keep-ratio': 'keep-ratio', 'keep-ratio': 'keep-ratio', proportional: 'keep-ratio', letterbox: 'keep-ratio',
});
const MIN_SIDE = 16, MAX_SIDE = 16384, MIN_TEXT = 2, EPS = 1e-12;
const clean = (n) => (Math.abs(n) < EPS ? 0 : n);
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const evenCeil = (n) => Math.ceil(n / 2) * 2;
const evenRound = (n) => Math.round(n / 2) * 2;

/** 아이콘 메뉴 팝업 목록(UI 순서 고정). ratio = width / height (픽셀 기준). */
export const ASPECT_PRESETS = Object.freeze([
  Object.freeze({ id: '16:9', ratio: 16 / 9, base: 1920, glyph: '▭', kind: 'landscape', labelKo: '16:9 가로', labelEn: '16:9 Landscape', labelJa: '16:9 横', shortKo: '가로', shortEn: 'Wide', shortJa: '横' }),
  Object.freeze({ id: '9:16', ratio: 9 / 16, base: 1920, glyph: '▯', kind: 'shorts', labelKo: '9:16 쇼츠', labelEn: '9:16 Shorts', labelJa: '9:16 ショート', shortKo: '쇼츠', shortEn: 'Shorts', shortJa: 'ショート' }),
  Object.freeze({ id: '1:1', ratio: 1, base: 1080, glyph: '□', kind: 'square', labelKo: '1:1 정사각', labelEn: '1:1 Square', labelJa: '1:1 正方形', shortKo: '정사각', shortEn: 'Square', shortJa: '正方形' }),
  Object.freeze({ id: '4:5', ratio: 4 / 5, base: 1920, glyph: '▯', kind: 'portrait', labelKo: '4:5 세로 피드', labelEn: '4:5 Portrait Feed', labelJa: '4:5 縦フィード', shortKo: '피드', shortEn: 'Feed', shortJa: 'フィード' }),
  Object.freeze({ id: '21:9', ratio: 21 / 9, base: 2520, glyph: '▬', kind: 'cinema', labelKo: '21:9 시네마틱', labelEn: '21:9 Cinematic', labelJa: '21:9 シネマ', shortKo: '시네마', shortEn: 'Cinema', shortJa: 'シネマ' }),
  Object.freeze({ id: '2.39:1', ratio: 2.39, base: 2390, glyph: '▬', kind: 'cinema', labelKo: '2.39:1 아나모픽', labelEn: '2.39:1 Anamorphic', labelJa: '2.39:1 アナモルフィック', shortKo: '아나모픽', shortEn: 'Anamorphic', shortJa: 'アナモルフィック' }),
]);
const BY_ID = new Map(ASPECT_PRESETS.map((p) => [p.id, p]));
/** 별칭: 21:9 == 2.33:1, 2.39:1 == 239:100 등 자주 쓰는 표기. */
const ID_ALIASES = Object.freeze({
  '239:100': '2.39:1', '2.39:1': '2.39:1', '240:100': '21:9', '2.33:1': '21:9', '7:3': '21:9',
});

export function listAspectPresets() {
  return ASPECT_PRESETS;
}
export function resolveAspectPreset(id) {
  if (typeof id !== 'string' || !id.trim()) throw new RangeError(`Unknown aspect preset: ${String(id)}`);
  const raw = id.trim();
  const key = Object.hasOwn(ID_ALIASES, raw) ? ID_ALIASES[raw] : raw;
  const p = BY_ID.get(key);
  if (!p) throw new RangeError(`Unknown aspect preset: ${String(id)}`);
  return p;
}
/** 비율 문자열('16:9' | '2.39:1' | '4:5') → 픽셀 비율 숫자. */
export function ratioOf(id) {
  return resolveAspectPreset(id).ratio;
}

/**
 * 짝수 픽셀 프로젝트 해상도. base = 긴 쪽 길이 후보(프리셋 기본값 또는 현재 해상도).
 * width/height 모두 짝수(인코더 4:2:0 안전), 16..16384 범위로 클램프.
 */
export function resolutionFor(aspectId, base) {
  const p = resolveAspectPreset(aspectId);
  const requested = isNum(base) && base > 0 ? base : p.base;
  const clamp = (n) => Math.max(MIN_SIDE, Math.min(MAX_SIDE, evenCeil(Math.max(MIN_SIDE, n))));
  if (Math.abs(p.ratio - 1) < 1e-9) {
    const side = clamp(requested);
    return Object.freeze({ aspect: p.id, width: side, height: side, ratio: 1 });
  }
  const long = clamp(requested);
  if (p.ratio < 1) {
    const short = clamp(Math.max(MIN_SIDE, Math.round(long * p.ratio)));
    return Object.freeze({ aspect: p.id, width: short, height: long, ratio: p.ratio });
  }
  const short = clamp(Math.max(MIN_SIDE, Math.round(long / p.ratio)));
  return Object.freeze({ aspect: p.id, width: long, height: short, ratio: p.ratio });
}
/** '2.39:1' 처럼 정수가 아닌 비율은 마지막 픽셀을 짝수로 반올림해 정확한 프레임 비율을 맞춘다. */
export function normalizeProjectResolution(input) {
  if (!isObj(input)) throw new TypeError('resolution must be {width,height}');
  const w = input.width, h = input.height;
  if (!Number.isInteger(w) || !Number.isInteger(h)) throw new TypeError(`resolution width/height must be integers: ${w}x${h}`);
  if (w < MIN_SIDE || h < MIN_SIDE || w > MAX_SIDE || h > MAX_SIDE) {
    throw new RangeError(`resolution out of range (${MIN_SIDE}..${MAX_SIDE}): ${w}x${h}`);
  }
  return Object.freeze({ width: evenRound(w), height: evenRound(h), ratio: clean(w / h) });
}

/** 미리보기 프레임: css aspect-ratio + 픽셀 상자(가변 뷰포트 안에 contain). */
export function previewFrameFor(aspectId, resolution, { viewportW = 0, viewportH = 0 } = {}) {
  const p = resolveAspectPreset(aspectId);
  const res = resolution ? normalizeProjectResolution(resolution) : resolutionFor(aspectId, isNum(viewportW) && viewportW > 0 ? viewportW : undefined);
  const box = resolveAspectPreset(aspectId).ratio === res.ratio ? null : clean(res.ratio);
  let px = Object.freeze({ width: res.width, height: res.height });
  if (isNum(viewportW) && viewportW > 0 && isNum(viewportH) && viewportH > 0) {
    const k = Math.min(viewportW / res.width, viewportH / res.height);
    px = Object.freeze({
      width: Math.max(1, Math.round(res.width * k)),
      height: Math.max(1, Math.round(res.height * k)),
    });
  }
  return Object.freeze({
    aspect: p.id, glyph: p.glyph, kind: p.kind, ratio: p.ratio,
    cssAspectRatio: `${res.width} / ${res.height}`,
    width: res.width, height: res.height, px, boxAspect: box,
  });
}

export function normalizeFitMode(mode) {
  if (mode == null) return 'fit';
  if (typeof mode !== 'string' || !Object.hasOwn(FIT_MODE_ALIASES, mode)) {
    throw new RangeError(`Unknown fit mode: ${String(mode)}`);
  }
  return FIT_MODE_ALIASES[mode];
}

function normalizeClipSelections(selections, clipIds) {
  if (selections == null) return Object.freeze({});
  if (!isObj(selections)) throw new TypeError('clipSelections must be an object');
  const known = clipIds ? new Set(clipIds) : null;
  const out = {};
  for (const [id, raw] of Object.entries(selections)) {
    if (typeof id !== 'string' || !id.trim()) throw new TypeError(`clipSelections key invalid: ${String(id)}`);
    if (known && !known.has(id)) throw new RangeError(`clipSelections references unknown clip: ${id}`);
    out[id] = normalizeFitMode(raw);
  }
  return Object.freeze(out);
}

/** 현재 상태(불변). aspect 클릭 한 번 → 해상도·미리보기 프레임·클립 모드가 함께 바뀐다. */
export function createAspectState({ aspect = '16:9', base, mode = 'fit', clipSelections = {}, focusClipId = null } = {}) {
  const p = resolveAspectPreset(aspect);
  const fitMode = normalizeFitMode(mode);
  const res = resolutionFor(p.id, base);
  return Object.freeze({
    version: SCHEMA_VERSION,
    aspect: p.id,
    width: res.width,
    height: res.height,
    ratio: p.ratio,
    mode: fitMode,
    clipSelections: normalizeClipSelections(clipSelections),
    focusClipId: typeof focusClipId === 'string' && focusClipId.trim() ? focusClipId : null,
  });
}
export function normalizeAspectState(state) {
  if (!isObj(state)) throw new TypeError('state must be an object');
  if (state.version != null && state.version !== SCHEMA_VERSION) {
    throw new RangeError(`Unsupported aspect state version: ${String(state.version)}`);
  }
  const p = resolveAspectPreset(state.aspect ?? '16:9');
  const base = isNum(state.width) && state.width > 0 ? state.width : isNum(state.height) && state.height > 0 ? state.height : undefined;
  const res = resolutionFor(p.id, base);
  // 명시 해상도가 있으면 검증만 하고 그대로 유지한다(커스텀 해상도 보존).
  const explicit = Number.isInteger(state.width) && Number.isInteger(state.height)
    ? normalizeProjectResolution({ width: state.width, height: state.height })
    : res;
  return Object.freeze({
    version: SCHEMA_VERSION,
    aspect: p.id,
    width: explicit.width,
    height: explicit.height,
    ratio: clean(explicit.width / explicit.height),
    mode: normalizeFitMode(state.mode),
    clipSelections: normalizeClipSelections(state.clipSelections),
    focusClipId: typeof state.focusClipId === 'string' && state.focusClipId.trim() ? state.focusClipId : null,
  });
}
/** 아이콘 클릭: 비율 + 해상도 + 미리보기 프레임을 한 번에 교체한다. */
export function selectAspect(state, aspectId, { base, keepMode = true, mode } = {}) {
  const cur = normalizeAspectState(state);
  const p = resolveAspectPreset(aspectId);
  const res = resolutionFor(p.id, isNum(base) && base > 0 ? base : Math.max(cur.width, cur.height));
  return Object.freeze({
    ...cur,
    aspect: p.id,
    width: res.width,
    height: res.height,
    ratio: p.ratio,
    mode: mode == null ? (keepMode ? cur.mode : 'fit') : normalizeFitMode(mode),
  });
}
/** 전역 채우기/맞추기 모드. */
export function setFitMode(state, mode) {
  const cur = normalizeAspectState(state);
  return Object.freeze({ ...cur, mode: normalizeFitMode(mode) });
}
/** 클립별 채우기/맞추기 선택(null|'fit' 이면 전역 모드로 되돌림). */
export function setClipFitMode(state, clipId, mode) {
  const cur = normalizeAspectState(state);
  if (typeof clipId !== 'string' || !clipId.trim()) throw new TypeError(`clipId must be a non-empty string: ${String(clipId)}`);
  const next = { ...cur.clipSelections };
  if (mode == null || mode === '') delete next[clipId];
  else next[clipId] = normalizeFitMode(mode);
  return Object.freeze({ ...cur, clipSelections: normalizeClipSelections(next) });
}
export function setFocusClip(state, clipId) {
  const cur = normalizeAspectState(state);
  if (clipId == null) return Object.freeze({ ...cur, focusClipId: null });
  if (typeof clipId !== 'string' || !clipId.trim()) throw new TypeError(`clipId must be a non-empty string: ${String(clipId)}`);
  return Object.freeze({ ...cur, focusClipId: clipId });
}
/** 클립이 실제로 쓸 모드(클립별 선택 > 전역). */
export function effectiveFitMode(state, clipId) {
  const cur = normalizeAspectState(state);
  return cur.clipSelections[clipId] ?? cur.mode;
}

/**
 * 팝업 렌더 모델: 아이콘 목록 + 현재 선택 + 미리보기 프레임.
 * UI는 이 모델만 그린다.
 */
export function buildAspectPopupModel(state, { language = 'ko',
  viewportW = 0, viewportH = 0, clipIds = null } = {}) {
  const cur = normalizeAspectState(state);
  const en = language === 'en';
  const ja = language === 'ja';
  const frame = previewFrameFor(cur.aspect, { width: cur.width, height: cur.height }, { viewportW, viewportH });
  const items = ASPECT_PRESETS.map((p) => Object.freeze({
    id: p.id, glyph: p.glyph, kind: p.kind, ratio: p.ratio,
    label: ja ? p.labelJa : en ? p.labelEn : p.labelKo,
    short: ja ? p.shortJa : en ? p.shortEn : p.shortKo,
    selected: p.id === cur.aspect,
    ariaPressed: p.id === cur.aspect,
    testId: `aspect-popup-item-${p.id.replace(/[^0-9a-z]/gi, '-')}`,
  }));
  const clips = clipIds == null ? null : clipIds.map((id) => Object.freeze({
    clipId: id, mode: effectiveFitMode(cur, id), selected: cur.focusClipId === id,
  }));
  return Object.freeze({
    open: true,
    title: ja ? '画面比率' : en ? 'Aspect ratio' : '화면 비율',
    subtitle: ja ? `プレビュー ${cur.width}×${cur.height}` : en ? `Preview ${cur.width}×${cur.height}` : `미리보기 ${cur.width}×${cur.height}`,
    items: Object.freeze(items),
    selectedId: cur.aspect,
    mode: cur.mode,
    focusClipId: cur.focusClipId,
    clips: clips ? Object.freeze(clips) : null,
    frame,
    triggerIcon: items.find((i) => i.selected)?.glyph ?? ASPECT_PRESETS[0].glyph,
    triggerTestId: 'aspect-popup-trigger',
    popupTestId: 'aspect-popup',
  });
}

/** AI/API로 넘기는 export settings(MP4 출력 반영). */
export function exportSettingsFor(state, overrides = {}) {
  const cur = normalizeAspectState(state);
  if (!isObj(overrides)) throw new TypeError('overrides must be an object');
  const format = ['mp4', 'mov', 'gif'].includes(overrides.format) ? overrides.format : 'mp4';
  const fps = isNum(overrides.fps) ? Math.max(1, Math.min(120, Math.round(overrides.fps))) : 30;
  const bitrateMbps = isNum(overrides.bitrateMbps) ? Math.max(0.1, Math.min(200, overrides.bitrateMbps)) : 16;
  return Object.freeze({
    format, aspect: cur.aspect, width: cur.width, height: cur.height, fps, bitrateMbps,
    fitMode: cur.mode, clipSelections: cur.clipSelections,
  });
}

export function serializeAspectState(state) {
  return JSON.stringify(normalizeAspectState(state));
}
export function deserializeAspectState(json) {
  if (typeof json !== 'string') throw new TypeError('json must be a string');
  let data;
  try { data = JSON.parse(json); } catch (e) { throw new TypeError(`Invalid aspect state JSON: ${e.message}`); }
  return normalizeAspectState(data);
}
/** 프로젝트 저장·재개용 스냅샷(이전 상태를 함께 보관해 되돌리기 가능). */
export function serializeAspectSnapshot(state, previous = null) {
  const cur = normalizeAspectState(state);
  const prev = previous == null ? null : normalizeAspectState(previous);
  return JSON.stringify({ version: SCHEMA_VERSION, state: cur, previous: prev });
}
export function deserializeAspectSnapshot(json) {
  if (typeof json !== 'string') throw new TypeError('json must be a string');
  let data;
  try { data = JSON.parse(json); } catch (e) { throw new TypeError(`Invalid aspect snapshot JSON: ${e.message}`); }
  if (!isObj(data)) throw new TypeError('snapshot must be an object');
  if (data.version !== SCHEMA_VERSION) throw new RangeError(`Unsupported aspect snapshot version: ${String(data.version)}`);
  return Object.freeze({
    state: normalizeAspectState(data.state),
    previous: data.previous == null ? null : normalizeAspectState(data.previous),
  });
}
export function revertAspectSnapshot(snapshot) {
  const snap = isObj(snapshot) && Object.hasOwn(snapshot, 'state') ? snapshot
    : isObj(snapshot) ? deserializeAspectSnapshot(JSON.stringify(snapshot)) : null;
  if (!snap) throw new TypeError('snapshot must be an object');
  if (snap.previous == null) return normalizeAspectState(snap.state);
  return normalizeAspectState(snap.previous);
}
/** 현재 프로젝트 캔버스 해상도를 되돌리기 스냅샷으로. */
export function aspectStateFromProject(project) {
  if (!isObj(project)) throw new TypeError('project must be an object');
  const seq = isObj(project.timeline) && isObj(project.timeline.sequence) ? project.timeline.sequence : null;
  if (!seq) throw new TypeError('project.timeline.sequence is required');
  const aspect = typeof seq.aspect_ratio === 'string' && seq.aspect_ratio.trim()
    ? seq.aspect_ratio.trim()
    : ratioIdFor(seq.width, seq.height);
  return normalizeAspectState({ aspect, width: seq.width, height: seq.height, mode: project.aspect_fit_mode ?? 'fit' });
}
/** 픽셀 해상도 → 가장 가까운 프리셋 id. */
export function ratioIdFor(width, height) {
  if (!isNum(width) || !isNum(height) || width <= 0 || height <= 0) throw new TypeError('width/height must be positive');
  const r = width / height;
  let best = ASPECT_PRESETS[0], bestDelta = Infinity;
  for (const p of ASPECT_PRESETS) {
    const d = Math.abs(Math.log(r) - Math.log(p.ratio));
    if (d < bestDelta) { best = p; bestDelta = d; }
  }
  return best.id;
}

/** 팝업 트리거 아이콘(현재 비율 아이콘). */
export function triggerIconFor(state) {
  const cur = normalizeAspectState(state);
  const p = resolveAspectPreset(cur.aspect);
  return Object.freeze({ id: p.id, glyph: p.glyph, kind: p.kind, testId: 'aspect-popup-trigger' });
}

/**
 * AI API·레시피용 단일 진입점.
 * { type:'setAspect', aspect:'9:16', base?, mode?, clipSelections?, previous? , op?:'apply'|'state' }
 */
export function runAspectRecipe(state, recipe) {
  if (!isObj(recipe)) throw new TypeError('recipe must be an object');
  if (recipe.type !== 'setAspect') throw new TypeError(`Unknown recipe type: ${String(recipe.type)}`);
  const cur = normalizeAspectState(state);
  if (recipe.op != null && recipe.op !== 'apply' && recipe.op !== 'state') {
    throw new RangeError(`Unknown recipe op: ${String(recipe.op)}`);
  }
  let next = cur;
  if (recipe.aspect != null) next = selectAspect(next, recipe.aspect, { base: recipe.base });
  if (recipe.mode != null) next = setFitMode(next, recipe.mode);
  if (recipe.clipSelections != null) {
    for (const [id, m] of Object.entries(normalizeClipSelections(recipe.clipSelections))) {
      next = setClipFitMode(next, id, m);
    }
  }
  if (recipe.focusClipId != null) next = setFocusClip(next, recipe.focusClipId);
  const snapshot = recipe.previous === true ? serializeAspectSnapshot(next, cur) : null;
  if (recipe.op === 'state') {
    return Object.freeze({
      state: next, previous: cur,
      resolution: Object.freeze({ width: next.width, height: next.height }),
      frame: previewFrameFor(next.aspect, { width: next.width, height: next.height }),
      exportSettings: exportSettingsFor(next, recipe),
    });
  }
  return Object.freeze({
    state: next,
    previous: cur,
    snapshot,
    resolution: Object.freeze({ width: next.width, height: next.height }),
    frame: previewFrameFor(next.aspect, { width: next.width, height: next.height }),
    exportSettings: exportSettingsFor(next, recipe),
    popup: buildAspectPopupModel(next, { language: recipe.language === 'en' ? 'en' : 'ko' }),
  });
}
/** 클립 목록에 클립별 선택을 검증 적용(알 수 없는 id 거부). */
export function validateClipSelections(state, clipIds) {
  const cur = normalizeAspectState(state);
  if (!Array.isArray(clipIds)) throw new TypeError('clipIds must be an array');
  return Object.freeze(normalizeClipSelections(cur.clipSelections, clipIds));
}
