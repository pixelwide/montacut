// @ts-nocheck
// Montacut W3 — wedding mood LUT / 3-stage fixed grading block, typography guardrails,
// 15% subtitle safe zone (1344x756) and restrained subtitle counter (7~9, amber >=10).
// Pure module: no DOM / I/O. Every helper returns a fresh value.

export const WEDDING_W3_VERSION = 1;

export const GRADE_FIXED_ORDER = Object.freeze(['lookLut', 'skinGuard', 'filmTexture']);
export const GRADE_LAYER_IDS = Object.freeze({
  lookLut: 'wedding-look-lut',
  skinGuard: 'wedding-skin-guard',
  grain: 'wedding-film-grain',
  vignette: 'wedding-film-vignette',
});

export const LUT_FILE = 'luts/montacut_m1_editorial_classic_33.cube';
export const LUT_CUBE_SIZE = 33;
export const LUT_MIX_TICKS = Object.freeze([0.7, 1.0]);
export const LUT_MIX_MAGNET_TOLERANCE = 0.035;
export const LUT_MODES = Object.freeze({
  color: Object.freeze({ id: 'color', label: '컬러 컷', tick: 0.7, defaultMix: 0.7 }),
  bw: Object.freeze({ id: 'bw', label: '흑백 컷', tick: 1.0, defaultMix: 1.0 }),
});

export const SKIN_GUARD_LEVELS = Object.freeze([
  Object.freeze({ id: 'standard', label: '표준', strength: 0.35 }),
  Object.freeze({ id: 'strong', label: '강함', strength: 0.65 }),
]);

export const FILM_TEXTURE_PRESETS = Object.freeze([
  Object.freeze({ id: 'off', label: 'Off', grain: 0, vignette: 0 }),
  Object.freeze({ id: 'subtle', label: 'Subtle', grain: 0.18, vignette: 0.16 }),
  Object.freeze({ id: 'editorial', label: 'Editorial', grain: 0.34, vignette: 0.28 }),
]);

export const SUBTITLE_SAFE_ZONE = Object.freeze({
  percent: 15,
  canvasWidth: 1920,
  canvasHeight: 1080,
  width: 1344,
  height: 756,
  autoOnSubtitleEdit: true,
});

export const WEDDING_SUBTITLE_STYLE = Object.freeze({
  backgroundAlpha: 0,
  fontFamily: 'Noto Serif KR',
  latinFontFamily: 'Cormorant Garamond',
  textColor: '#FFFFFF',
  shadow: Object.freeze({ color: 'rgba(0,0,0,0.45)', blurPx: 8, offsetX: 0, offsetY: 2 }),
  stroke: Object.freeze({ widthPx: 0.8, color: 'rgba(0,0,0,0.22)' }),
  safeBottomRatio: 0.85,
});

export function clampSubtitleBoxY(boxY, boxH, canvasHeight = 1080) {
  const maxY = Math.max(0, canvasHeight * WEDDING_SUBTITLE_STYLE.safeBottomRatio - Math.max(0, boxH));
  return clamp(Number.isFinite(boxY) ? boxY : 0, 0, maxY);
}

export function previewSubtitle(subtitles, selectedId) {
  const list = Array.isArray(subtitles) ? subtitles : [];
  const selected = list.find((item) => item?.id === selectedId);
  return selected ?? list.at(-1) ?? null;
}

export const SUBTITLE_COUNT_TARGET = Object.freeze({
  min: 7,
  max: 9,
  warnAt: 10,
  targetLabel: '7~9',
  warnLabel: '10회 이상 앰버 경고',
});

export const FONT_PAIRS = Object.freeze({
  M1: Object.freeze(['Noto Serif KR', 'Cormorant']),
  M2: Object.freeze(['Noto Serif KR', 'Cormorant']),
  M3: Object.freeze(['Noto Sans KR', 'Inter']),
  M4: Object.freeze(['Gowun Dodum', 'Cormorant']),
});

export const OTHER_FONTS = Object.freeze([
  'Noto Sans KR', 'Noto Sans', 'Nanum Gothic', 'Nanum Myeongjo', 'Nanum BarunGothic',
  'Gmarket Sans', 'Pretendard', 'IBM Plex Sans KR', 'Source Han Sans', 'Spoqa Han Sans Neo',
  'Do Hyeon', 'Jua', 'Black Han Sans', 'Gowun Dodum', 'Song Myung', 'Inter', 'Rubik',
  'JetBrains Mono', 'Nanum Pen Script', 'Gowun Batang',
]);

export const CALLIGRAPHY_FONTS = Object.freeze(['Nanum Pen Script']);

export const FORBIDDEN_DEFAULTS = Object.freeze({
  pinkGoldGradient: false,
  heartIcon: false,
  calligraphyDefault: false,
  oneClickAutoEdit: false,
});

export const W3_ERROR_CODES = Object.freeze({
  LUT_MIX_INVALID: 'WEDDING_LUT_MIX_INVALID',
  LUT_MODE_INVALID: 'WEDDING_LUT_MODE_INVALID',
  LUT_CUBE_INVALID: 'WEDDING_LUT_CUBE_INVALID',
  SKIN_GUARD_INVALID: 'WEDDING_SKIN_GUARD_INVALID',
  FILM_TEXTURE_INVALID: 'WEDDING_FILM_TEXTURE_INVALID',
  TEXTURE_BAKING_FORBIDDEN: 'WEDDING_TEXTURE_BAKING_FORBIDDEN',
  SUBTITLE_INVALID: 'WEDDING_SUBTITLE_INVALID',
  FONT_PAIR_INVALID: 'WEDDING_FONT_PAIR_INVALID',
  ACTION_INVALID: 'WEDDING_W3_ACTION_INVALID',
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const round3 = (v) => Math.round(v * 1000) / 1000;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fail = (code, message, path = '$') => {
  const e = RangeError(`${code}: ${message} (${path})`);
  e.code = code;
  e.path = path;
  return e;
};

function fnv1a(text) {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

export function texturePreset(id) {
  const found = FILM_TEXTURE_PRESETS.find((p) => p.id === id);
  if (!found) throw fail(W3_ERROR_CODES.FILM_TEXTURE_INVALID, `unknown film texture preset: ${String(id)}`, '$.preset');
  return found;
}

export function skinGuardLevel(id) {
  const found = SKIN_GUARD_LEVELS.find((p) => p.id === id);
  if (!found) throw fail(W3_ERROR_CODES.SKIN_GUARD_INVALID, `unknown skin guard level: ${String(id)}`, '$.level');
  return found;
}

export function lutMode(id) {
  const found = LUT_MODES[id];
  if (!found) throw fail(W3_ERROR_CODES.LUT_MODE_INVALID, `unknown LUT mode: ${String(id)}`, '$.mode');
  return found;
}

export function snapLutMix(raw, tolerance = LUT_MIX_MAGNET_TOLERANCE) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw fail(W3_ERROR_CODES.LUT_MIX_INVALID, 'LUT mix must be a finite number', '$.mix');
  }
  const value = clamp(raw, 0, 1);
  let best = value;
  let bestDist = Infinity;
  for (const tick of LUT_MIX_TICKS) {
    const d = Math.abs(value - tick);
    if (d < bestDist) {
      bestDist = d;
      best = tick;
    }
  }
  return bestDist <= tolerance + 1e-9 ? round3(best) : round3(value);
}

export function createDefaultGrading() {
  return {
    fixedOrder: [...GRADE_FIXED_ORDER],
    lookLut: {
      file: LUT_FILE,
      cubeSize: LUT_CUBE_SIZE,
      mode: 'color',
      mix: 0.7,
      ticks: [...LUT_MIX_TICKS],
      applied: false,
    },
    skinGuard: { enabled: true, level: 'standard' },
    filmTexture: {
      grain: 'off',
      vignette: 'off',
      separateLayers: true,
      baked: false,
    },
  };
}

export function normalizeGrading(raw) {
  const base = createDefaultGrading();
  const src = isObj(raw) ? raw : {};
  const lut = isObj(src.lookLut) ? src.lookLut : {};
  const skin = isObj(src.skinGuard) ? src.skinGuard : {};
  const tex = isObj(src.filmTexture) ? src.filmTexture : {};
  const mode = lut.mode === 'bw' || lut.mode === 'color' ? lut.mode : base.lookLut.mode;
  let mix = typeof lut.mix === 'number' && Number.isFinite(lut.mix)
    ? snapLutMix(lut.mix)
    : (mode === 'bw' ? 1.0 : 0.7);
  if (typeof lut.mix !== 'number' || !Number.isFinite(lut.mix)) mix = mode === 'bw' ? 1.0 : 0.7;
  const level = SKIN_GUARD_LEVELS.some((l) => l.id === skin.level) ? skin.level : 'standard';
  const grain = FILM_TEXTURE_PRESETS.some((p) => p.id === tex.grain) ? tex.grain : 'off';
  const vignette = FILM_TEXTURE_PRESETS.some((p) => p.id === tex.vignette) ? tex.vignette : 'off';
  return {
    fixedOrder: [...GRADE_FIXED_ORDER],
    lookLut: {
      file: typeof lut.file === 'string' && lut.file.trim() ? lut.file.trim() : LUT_FILE,
      cubeSize: LUT_CUBE_SIZE,
      mode,
      mix: snapLutMix(mix),
      ticks: [...LUT_MIX_TICKS],
      applied: lut.applied === true,
    },
    skinGuard: {
      enabled: skin.enabled !== false,
      level,
    },
    filmTexture: {
      grain,
      vignette,
      separateLayers: true,
      baked: false,
    },
  };
}

export function setLookLut(grading, patch = {}) {
  const current = normalizeGrading(grading);
  const src = isObj(patch) ? patch : {};
  const nextMode = src.mode !== undefined ? lutMode(src.mode).id : current.lookLut.mode;
  let nextMix;
  if (src.mix !== undefined) {
    nextMix = snapLutMix(Number(src.mix));
  } else if (src.mode !== undefined) {
    nextMix = lutMode(nextMode).defaultMix;
  } else {
    nextMix = current.lookLut.mix;
  }
  if (src.file !== undefined) {
    const file = String(src.file).trim();
    if (!/\.cube$/i.test(file)) throw fail(W3_ERROR_CODES.LUT_CUBE_INVALID, 'Look LUT must be a .cube file', '$.file');
    if (src.cubeSize !== undefined && Number(src.cubeSize) !== LUT_CUBE_SIZE) {
      throw fail(W3_ERROR_CODES.LUT_CUBE_INVALID, `Look LUT must be ${LUT_CUBE_SIZE}^3`, '$.cubeSize');
    }
  }
  const next = clone(current);
  next.lookLut.mode = nextMode;
  next.lookLut.mix = nextMix;
  if (src.file !== undefined) next.lookLut.file = String(src.file).trim();
  if (src.applied !== undefined) next.lookLut.applied = src.applied === true;
  return next;
}

export function setSkinGuard(grading, patch = {}) {
  const current = normalizeGrading(grading);
  const src = isObj(patch) ? patch : {};
  const next = clone(current);
  if (src.enabled !== undefined) next.skinGuard.enabled = src.enabled !== false;
  if (src.level !== undefined) next.skinGuard.level = skinGuardLevel(src.level).id;
  return next;
}

export function setFilmTexture(grading, patch = {}) {
  const current = normalizeGrading(grading);
  const src = isObj(patch) ? patch : {};
  if (src.baked === true) {
    throw fail(W3_ERROR_CODES.TEXTURE_BAKING_FORBIDDEN, 'film texture must stay non-destructive (baking forbidden)', '$.baked');
  }
  const next = clone(current);
  if (src.grain !== undefined) next.filmTexture.grain = texturePreset(src.grain).id;
  if (src.vignette !== undefined) next.filmTexture.vignette = texturePreset(src.vignette).id;
  next.filmTexture.separateLayers = true;
  next.filmTexture.baked = false;
  return next;
}

export function buildWeddingGradeLayers(grading) {
  const g = normalizeGrading(grading);
  const grain = texturePreset(g.filmTexture.grain);
  const vignette = texturePreset(g.filmTexture.vignette);
  const skin = skinGuardLevel(g.skinGuard.level);
  return [
    {
      id: GRADE_LAYER_IDS.lookLut,
      kind: 'video',
      type: 'lut',
      enabled: true,
      bypass: false,
      params: {
        file: g.lookLut.file,
        cubeSize: LUT_CUBE_SIZE,
        mode: g.lookLut.mode,
        mix: g.lookLut.mix,
        magnetTicks: [...LUT_MIX_TICKS],
      },
    },
    {
      id: GRADE_LAYER_IDS.skinGuard,
      kind: 'video',
      type: 'skinGuard',
      enabled: g.skinGuard.enabled,
      bypass: false,
      params: { level: g.skinGuard.level, strength: skin.strength },
    },
    {
      id: GRADE_LAYER_IDS.grain,
      kind: 'video',
      type: 'grain',
      enabled: grain.id !== 'off',
      bypass: false,
      params: { preset: grain.id, strength: grain.grain, baked: false },
    },
    {
      id: GRADE_LAYER_IDS.vignette,
      kind: 'video',
      type: 'vignette',
      enabled: vignette.id !== 'off',
      bypass: false,
      params: { preset: vignette.id, strength: vignette.vignette, angle: round3(vignette.vignette * 1.2), baked: false },
    },
  ];
}

export function ensureGradeBlockAtTop(stack, grading) {
  const fixed = buildWeddingGradeLayers(grading);
  const fixedIds = new Set(fixed.map((l) => l.id));
  const rest = Array.isArray(stack) ? stack.filter((l) => l && !fixedIds.has(l.id)) : [];
  return [...fixed, ...clone(rest)];
}

/** True when the clip's applied wedding grade block equals the current grading plan. */
export function weddingGradeAppliedMatches(effects, grading) {
  const expected = buildWeddingGradeLayers(grading);
  const stack = Array.isArray(effects) ? effects : [];
  const canon = (value) => {
    if (Array.isArray(value)) return value.map(canon);
    if (value && typeof value === 'object') {
      const out = {};
      for (const key of Object.keys(value).sort()) out[key] = canon(value[key]);
      return out;
    }
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
    return value;
  };
  return expected.every((layer) => {
    const applied = stack.find((item) => item && item.id === layer.id);
    if (!applied) return false;
    return applied.type === layer.type
      && applied.enabled === layer.enabled
      && applied.bypass === layer.bypass
      && JSON.stringify(canon(applied.params ?? {})) === JSON.stringify(canon(layer.params ?? {}));
  });
}

export function buildWeddingGradePlan(grading) {
  const g = normalizeGrading(grading);
  const grain = texturePreset(g.filmTexture.grain);
  const vignette = texturePreset(g.filmTexture.vignette);
  const skin = skinGuardLevel(g.skinGuard.level);
  const mix = g.lookLut.mix;
  const bw = g.lookLut.mode === 'bw';

  // Effective parameters shared by preview CSS and output filter plan.
  const contrast = round3(1 + (bw ? 0.06 : 0.08) * mix);
  const saturation = round3(bw ? Math.max(0, 1 - mix) : Math.max(0, 1 - 0.06 * mix));
  const brightness = round3(1 + 0.01 * mix);
  const sepia = round3(bw ? 0 : 0.07 * mix);
  const skinTemp = g.skinGuard.enabled ? round3(skin.strength * (bw ? 0.04 : 0.10)) : 0;
  const grainStrength = grain.grain;
  const vignetteStrength = vignette.vignette;

  const effective = {
    look: { file: g.lookLut.file, cubeSize: LUT_CUBE_SIZE, mode: g.lookLut.mode, mix },
    skinGuard: { enabled: g.skinGuard.enabled, level: g.skinGuard.level, temp: skinTemp },
    grain: { preset: grain.id, strength: grainStrength },
    vignette: { preset: vignette.id, strength: vignetteStrength },
    layers: buildWeddingGradeLayers(g).map((l) => ({ id: l.id, type: l.type, enabled: l.enabled })),
  };
  const signature = fnv1a(JSON.stringify(effective));

  const cssParts = [];
  if (bw) {
    cssParts.push(`grayscale(${mix.toFixed(3)})`);
  }
  cssParts.push(`brightness(${brightness.toFixed(3)})`);
  cssParts.push(`contrast(${contrast.toFixed(3)})`);
  cssParts.push(`saturate(${saturation.toFixed(3)})`);
  if (sepia > 0) cssParts.push(`sepia(${sepia.toFixed(3)})`);
  if (skinTemp > 0) cssParts.push(`sepia(${round3(skinTemp * 0.5).toFixed(3)})`);
  const previewCssFilter = cssParts.join(' ');

  const outputFilters = [];
  if (bw) outputFilters.push(`hue=s=0`);
  outputFilters.push(`eq=brightness=${round3(brightness - 1).toFixed(3)}:contrast=${contrast.toFixed(3)}:saturation=${saturation.toFixed(3)}`);
  if (!bw && mix > 0) outputFilters.push(`lut3d=file=${g.lookLut.file.replace(/[\\':,;\[\]=%]/g, (ch) => `\\${ch}`)}`);
  if (g.skinGuard.enabled && skinTemp > 0) {
    outputFilters.push(`colortemperature=temperature=${Math.round(6500 - skinTemp * 2500)}`);
  }
  if (grainStrength > 0) outputFilters.push(`noise=alls=${Math.round(grainStrength * 60)}:allf=t:all_seed=0`);
  if (vignetteStrength > 0) outputFilters.push(`vignette=angle=${round3(vignetteStrength * 1.2).toFixed(3)}`);

  const previewPlan = {
    cssFilter: previewCssFilter,
    grainOpacity: grainStrength,
    vignetteStrength,
    signature,
  };
  const outputPlan = {
    filters: outputFilters,
    grainStrength,
    vignetteStrength,
    signature,
  };
  return {
    fixedOrder: [...GRADE_FIXED_ORDER],
    layers: buildWeddingGradeLayers(g),
    preview: previewPlan,
    output: outputPlan,
    previewCssFilter,
    outputFilters,
    signature,
    match: previewPlan.signature === outputPlan.signature,
    effective,
  };
}

export function moodFontPair(moodId) {
  return [...(FONT_PAIRS[moodId] ?? FONT_PAIRS.M1)];
}

export function accordionFonts(moodId) {
  const pair = moodFontPair(moodId);
  return OTHER_FONTS.filter((f) => !pair.includes(f));
}

export function createDefaultTypography(moodId = 'M1') {
  return {
    pinned: true,
    pair: moodFontPair(moodId),
    accordionOpen: false,
    safeZone: {
      percent: SUBTITLE_SAFE_ZONE.percent,
      width: SUBTITLE_SAFE_ZONE.width,
      height: SUBTITLE_SAFE_ZONE.height,
      autoOnSubtitleEdit: true,
      visible: false,
    },
    subtitleEditing: false,
    subtitleBar: {
      mode: 'none',
      blackBar: false,
      preset: null,
      toggleAllowed: false,
      blocked: true,
    },
    subtitleStyle: { ...WEDDING_SUBTITLE_STYLE },
    subtitles: [],
  };
}

export function subtitleCounter(subtitles) {
  const count = typeof subtitles === 'number' && Number.isFinite(subtitles)
    ? Math.max(0, Math.round(subtitles))
    : (Array.isArray(subtitles) ? subtitles.length : 0);
  let state = 'empty';
  if (count >= SUBTITLE_COUNT_TARGET.warnAt) state = 'warn';
  else if (count >= SUBTITLE_COUNT_TARGET.min && count <= SUBTITLE_COUNT_TARGET.max) state = 'target';
  else if (count > 0) state = 'below';
  const warn = count >= SUBTITLE_COUNT_TARGET.warnAt;
  return {
    count,
    min: SUBTITLE_COUNT_TARGET.min,
    max: SUBTITLE_COUNT_TARGET.max,
    warnAt: SUBTITLE_COUNT_TARGET.warnAt,
    state,
    warn,
    amber: warn,
    label: count >= SUBTITLE_COUNT_TARGET.warnAt
      ? `앰버 경고 · 자막 ${count}회 (권장 7~9)`
      : count >= SUBTITLE_COUNT_TARGET.min
        ? `절제 OK · 자막 ${count}회 (권장 7~9)`
        : `자막 ${count}회 (권장 7~9)`,
  };
}

export function normalizeTypography(raw, moodId = 'M1') {
  const base = createDefaultTypography(moodId);
  const src = isObj(raw) ? raw : {};
  const pair = Array.isArray(src.pair) && src.pair.length === 2 && src.pair.every((f) => typeof f === 'string' && f.trim())
    ? [src.pair[0], src.pair[1]]
    : base.pair;
  const sz = isObj(src.safeZone) ? src.safeZone : {};
  const bar = isObj(src.subtitleBar) ? src.subtitleBar : {};
  const rawSubs = Array.isArray(src.subtitles) ? src.subtitles : [];
  const subtitles = rawSubs.map((s, i) => {
    if (typeof s === 'string') return { id: `sub-${i + 1}`, text: s.slice(0, 200), slotId: null };
    if (!isObj(s)) return null;
    const text = typeof s.text === 'string' ? s.text.trim().slice(0, 200) : '';
    if (!text) return null;
    return {
      id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `sub-${i + 1}`,
      text,
      slotId: typeof s.slotId === 'string' && s.slotId.trim() ? s.slotId.trim() : null,
    };
  }).filter(Boolean);
  return {
    pinned: true,
    pair,
    accordionOpen: src.accordionOpen === true,
    safeZone: {
      percent: SUBTITLE_SAFE_ZONE.percent,
      width: SUBTITLE_SAFE_ZONE.width,
      height: SUBTITLE_SAFE_ZONE.height,
      autoOnSubtitleEdit: true,
      visible: src.subtitleEditing === true || sz.visible === true,
    },
    subtitleEditing: src.subtitleEditing === true || sz.visible === true,
    subtitleBar: {
      mode: 'none',
      blackBar: false,
      preset: null,
      toggleAllowed: false,
      blocked: true,
    },
    subtitleStyle: { ...WEDDING_SUBTITLE_STYLE, backgroundAlpha: 0 },
    subtitles,
  };
}

export function setSubtitleEditing(typography, editing) {
  const next = normalizeTypography(typography);
  const on = editing === true;
  next.subtitleEditing = on;
  next.safeZone.visible = on;
  return next;
}

export function addSubtitle(typography, input) {
  const next = normalizeTypography(typography);
  const src = typeof input === 'string' ? { text: input } : (isObj(input) ? input : {});
  const text = typeof src.text === 'string' ? src.text.trim().slice(0, 200) : '';
  if (!text) throw fail(W3_ERROR_CODES.SUBTITLE_INVALID, 'subtitle text required', '$.text');
  const id = typeof src.id === 'string' && src.id.trim() ? src.id.trim() : `sub-${next.subtitles.length + 1}`;
  const entry = {
    id,
    text,
    slotId: typeof src.slotId === 'string' && src.slotId.trim() ? src.slotId.trim() : null,
  };
  next.subtitles = [...next.subtitles.filter((s) => s.id !== id), entry];
  return next;
}

export function removeSubtitle(typography, id) {
  const next = normalizeTypography(typography);
  next.subtitles = next.subtitles.filter((s) => s.id !== id);
  return next;
}

export function setFontAccordion(typography, open) {
  const next = normalizeTypography(typography);
  next.accordionOpen = open === true;
  return next;
}

export function setTypographyPair(typography, pair) {
  if (!Array.isArray(pair) || pair.length !== 2 || !pair.every((f) => typeof f === 'string' && f.trim())) {
    throw fail(W3_ERROR_CODES.FONT_PAIR_INVALID, 'font pair must be two font family names', '$.pair');
  }
  const next = normalizeTypography(typography);
  next.pair = [pair[0].trim(), pair[1].trim()];
  next.pinned = true;
  return next;
}

export function applyW3Action(state, action) {
  if (!isObj(action)) throw fail(W3_ERROR_CODES.ACTION_INVALID, 'action object required', '$');
  const name = action.action;
  const out = clone(state);
  switch (name) {
    case 'set_look_lut':
    case 'set_lut_mix':
      out.grading = setLookLut(out.grading, action);
      return out;
    case 'set_skin_guard':
      out.grading = setSkinGuard(out.grading, action);
      return out;
    case 'set_film_texture':
      out.grading = setFilmTexture(out.grading, action);
      return out;
    case 'apply_grade':
      out.grading = normalizeGrading(out.grading);
      out.grading.lookLut.applied = true;
      if (typeof action.clipId === 'string' && action.clipId.trim()) out.gradeAppliedClipId = action.clipId.trim();
      return out;
    case 'set_subtitle_editing':
      out.typography = setSubtitleEditing(out.typography, action.editing === true);
      return out;
    case 'add_subtitle':
      out.typography = addSubtitle(out.typography, action);
      return out;
    case 'remove_subtitle':
      out.typography = removeSubtitle(out.typography, action.id);
      return out;
    case 'clear_subtitles':
      out.typography = normalizeTypography(out.typography);
      out.typography.subtitles = [];
      return out;
    case 'set_font_accordion':
      out.typography = setFontAccordion(out.typography, action.open === true);
      return out;
    case 'set_font_pair':
      out.typography = setTypographyPair(out.typography, action.pair);
      return out;
    default:
      throw fail(W3_ERROR_CODES.ACTION_INVALID, `unknown W3 action: ${String(name)}`, '$.action');
  }
}

export function w3Summary(state) {
  const grading = normalizeGrading(state?.grading);
  const typography = normalizeTypography(state?.typography, state?.moodId ?? 'M1');
  const plan = buildWeddingGradePlan(grading);
  const counter = subtitleCounter(typography.subtitles);
  return {
    version: WEDDING_W3_VERSION,
    gradeFixedOrder: grading.fixedOrder,
    grading,
    gradePlan: {
      fixedOrder: plan.fixedOrder,
      previewCssFilter: plan.previewCssFilter,
      outputFilters: plan.outputFilters,
      signature: plan.signature,
      match: plan.match,
      layers: plan.layers.map((l) => ({ id: l.id, type: l.type, enabled: l.enabled })),
    },
    typography: {
      pinned: typography.pinned,
      pair: typography.pair,
      accordionOpen: typography.accordionOpen,
      safeZone: typography.safeZone,
      subtitleEditing: typography.subtitleEditing,
      subtitleBar: typography.subtitleBar,
      subtitleCount: typography.subtitles.length,
      counter,
      forbiddenDefaults: { ...FORBIDDEN_DEFAULTS },
    },
  };
}

export function w3ForbiddenAudit(state) {
  const typography = normalizeTypography(state?.typography, state?.moodId ?? 'M1');
  const pinned = typography.pair;
  return {
    pinkGoldGradient: false,
    heartIcon: false,
    calligraphyDefault: CALLIGRAPHY_FONTS.some((f) => pinned.includes(f)),
    oneClickAutoEdit: false,
    blackSubtitleBar: typography.subtitleBar.blackBar !== false || typography.subtitleBar.toggleAllowed === true,
    accordionCollapsed: typography.accordionOpen === false,
  };
}
