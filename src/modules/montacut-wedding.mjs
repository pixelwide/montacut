// @ts-nocheck
// Montacut W2 wedding M1 recipe — mood lookbook, 141s/26-slot skeleton, 3-color beat markers,
// ±4f magnetic cut-point snap, manifest placement, fallback pool and API/MCP/recipe contract.
// Pure module: no DOM/server imports; every operation returns a new state.
import {
  WEDDING_W3_VERSION,
  applyW3Action,
  createDefaultGrading,
  createDefaultTypography,
  moodFontPair,
  normalizeGrading,
  normalizeTypography,
  w3Summary,
  w3ForbiddenAudit,
} from './montacut-wedding-w3.mjs';
import {
  WEDDING_W4_VERSION,
  W4_ACTIONS,
  applyW4Action,
  createDefaultW4State,
  normalizeW4State,
  w4Summary,
} from './montacut-wedding-w4.mjs';

export { WEDDING_SUBTITLE_STYLE, clampSubtitleBoxY, previewSubtitle } from './montacut-wedding-w3.mjs';

export * from './montacut-wedding-w3.mjs';
export * from './montacut-wedding-w4.mjs';

export const WEDDING_KIND = 'montacut.wedding';
export const WEDDING_VERSION = 1;

export const WEDDING_ERROR_CODES = Object.freeze({
  MOOD_INVALID: 'WEDDING_MOOD_INVALID',
  SPEC_LOCKED: 'WEDDING_SPEC_LOCKED',
  FINE_TUNE_INVALID: 'WEDDING_FINE_TUNE_INVALID',
  MANIFEST_INVALID: 'WEDDING_MANIFEST_INVALID',
  SLOT_INVALID: 'WEDDING_SLOT_INVALID',
  SLOT_TYPE_INVALID: 'WEDDING_SLOT_TYPE_INVALID',
  SNAP_TARGET_INVALID: 'WEDDING_SNAP_TARGET_INVALID',
  BEAT_OPTIONS_INVALID: 'WEDDING_BEAT_OPTIONS_INVALID',
  ACTION_INVALID: 'WEDDING_ACTION_INVALID',
  TRANSPORT_UNSUPPORTED: 'WEDDING_TRANSPORT_UNSUPPORTED',
  TRANSPORT_CALL_FAILED: 'WEDDING_TRANSPORT_CALL_FAILED',
  RESULT_INVALID: 'WEDDING_RESULT_INVALID',
});

export const WEDDING_OUTPUT = Object.freeze({
  width: 1920,
  height: 1080,
  fps: 24,
  mainSeconds: 135,
  blackLeaderSecondsBefore: 3,
  blackLeaderSecondsAfter: 3,
  totalSeconds: 141,
  mainFrames: 3240,
  leaderBeforeFrames: 72,
  leaderAfterFrames: 72,
  totalFrames: 3384,
});

export const ACT_DEFS = Object.freeze([
  Object.freeze({ id: 'opening', label: '오프닝', slotCount: 4, firstSlot: 1 }),
  Object.freeze({ id: 'narrative', label: '서사', slotCount: 10, firstSlot: 5 }),
  Object.freeze({ id: 'climax', label: '클라이맥스', slotCount: 8, firstSlot: 15 }),
  Object.freeze({ id: 'ending', label: '엔딩', slotCount: 4, firstSlot: 23 }),
]);

export const STRUCTURAL_TRANSITION_SLOTS = Object.freeze(['S05', 'S11', 'S15', 'S20', 'S24']);
export const CARD_SLOT_IDS = Object.freeze(['S01', 'S26']);
export const SNAP_TOLERANCE_FRAMES = 4;

export const MARKER_LEGEND = Object.freeze([
  Object.freeze({ type: 'downbeat', label: '다운비트', color: '#f2a33c' }),
  Object.freeze({ type: 'structural', label: '구조 전환', color: '#a78bfa' }),
  Object.freeze({ type: 'subtitle', label: '자막 인아웃', color: '#7dd3fc' }),
]);
export const MARKER_COLORS = Object.freeze(
  Object.fromEntries(MARKER_LEGEND.map((m) => [m.type, m.color]))
);

const M1_SLOT_DURATIONS = Object.freeze([
  // opening (4) = 516f
  120, 132, 126, 138,
  // narrative (10) = 1272f
  132, 126, 120, 132, 126, 132, 120, 126, 132, 126,
  // climax (8) = 906f
  114, 108, 120, 114, 108, 120, 114, 108,
  // ending (4) = 546f
  126, 132, 132, 156,
]);
const VIDEO_SLOT_NUMBERS = new Set([2, 5, 8, 11, 14, 17, 20, 23]);

const DEFAULT_FINE_TUNE_RANGES = Object.freeze({
  warmth: Object.freeze([0, 1]),
  contrast: Object.freeze([0, 1]),
  grain: Object.freeze([0, 1]),
  transitionSoftness: Object.freeze([0, 1]),
});

export const MOODS = Object.freeze([
  Object.freeze({
    id: 'M1',
    name: '에디토리얼 클래식',
    nameEn: 'Editorial Classic',
    avgCutSeconds: 5.2,
    implemented: true,
    statusLabel: 'M1 풀 구현',
    description: '135초 26슬롯 · 다운비트 컷 · 여유 있는 에디토리얼 호흡',
    palette: Object.freeze(['#f7f1e8', '#c9a27e', '#2b2a28', '#7d8f7b']),
    spec: Object.freeze({
      fps: 24,
      width: 1920,
      height: 1080,
      mainSeconds: 135,
      blackLeaderSeconds: 3,
      totalSeconds: 141,
      avgCutSeconds: 5.2,
      slotCount: 26,
      mediaSlotCount: 24,
      cardSlotCount: 2,
      acts: Object.freeze({ opening: 4, narrative: 10, climax: 8, ending: 4 }),
      transitionStyle: 'soft-cut',
      beatSync: 'downbeat',
      colorProfile: 'editorial-classic',
      typography: Object.freeze({ heading: 'Editorial Serif', body: 'Humanist Sans', tracking: 0.08 }),
      snapToleranceFrames: 4,
    }),
    fineTuneDefaults: Object.freeze({ warmth: 0.5, contrast: 0.5, grain: 0.3, transitionSoftness: 0.5 }),
    fineTuneRanges: DEFAULT_FINE_TUNE_RANGES,
  }),
  Object.freeze({
    id: 'M2',
    name: '필름 시네마틱',
    nameEn: 'Film Cinematic',
    avgCutSeconds: 4.8,
    implemented: false,
    statusLabel: '규격 데이터',
    description: '필름 그레인 · 시네마틱 컬러 · 4.8초 평균 컷',
    palette: Object.freeze(['#1d2228', '#3f4b56', '#d6b98c', '#8b6f55']),
    spec: Object.freeze({
      fps: 24,
      width: 1920,
      height: 1080,
      mainSeconds: 135,
      blackLeaderSeconds: 3,
      totalSeconds: 141,
      avgCutSeconds: 4.8,
      slotCount: 26,
      mediaSlotCount: 24,
      cardSlotCount: 2,
      acts: Object.freeze({ opening: 4, narrative: 10, climax: 8, ending: 4 }),
      transitionStyle: 'film-dissolve',
      beatSync: 'downbeat',
      colorProfile: 'film-cinematic',
      typography: Object.freeze({ heading: 'Cinematic Serif', body: 'Neo Grotesk', tracking: 0.04 }),
      snapToleranceFrames: 4,
    }),
    fineTuneDefaults: Object.freeze({ warmth: 0.55, contrast: 0.6, grain: 0.55, transitionSoftness: 0.45 }),
    fineTuneRanges: DEFAULT_FINE_TUNE_RANGES,
  }),
  Object.freeze({
    id: 'M3',
    name: '미니멀 모던',
    nameEn: 'Minimal Modern',
    avgCutSeconds: 4.3,
    implemented: false,
    statusLabel: '규격 데이터',
    description: '여백 중심 · 절제된 컷 · 4.3초 평균 컷',
    palette: Object.freeze(['#ffffff', '#e8e8e8', '#1a1a1a', '#b9b9b9']),
    spec: Object.freeze({
      fps: 24,
      width: 1920,
      height: 1080,
      mainSeconds: 135,
      blackLeaderSeconds: 3,
      totalSeconds: 141,
      avgCutSeconds: 4.3,
      slotCount: 26,
      mediaSlotCount: 24,
      cardSlotCount: 2,
      acts: Object.freeze({ opening: 4, narrative: 10, climax: 8, ending: 4 }),
      transitionStyle: 'hard-cut',
      beatSync: 'downbeat',
      colorProfile: 'minimal-modern',
      typography: Object.freeze({ heading: 'Modern Sans', body: 'Modern Sans', tracking: 0.02 }),
      snapToleranceFrames: 4,
    }),
    fineTuneDefaults: Object.freeze({ warmth: 0.4, contrast: 0.45, grain: 0.15, transitionSoftness: 0.3 }),
    fineTuneRanges: DEFAULT_FINE_TUNE_RANGES,
  }),
  Object.freeze({
    id: 'M4',
    name: '웜 보태니컬',
    nameEn: 'Warm Botanical',
    avgCutSeconds: 4.0,
    implemented: false,
    statusLabel: '규격 데이터',
    description: '웜 톤 · 보태니컬 텍스처 · 4.0초 평균 컷',
    palette: Object.freeze(['#f5ead9', '#c68b59', '#5f6f52', '#a3b18a']),
    spec: Object.freeze({
      fps: 24,
      width: 1920,
      height: 1080,
      mainSeconds: 135,
      blackLeaderSeconds: 3,
      totalSeconds: 141,
      avgCutSeconds: 4.0,
      slotCount: 26,
      mediaSlotCount: 24,
      cardSlotCount: 2,
      acts: Object.freeze({ opening: 4, narrative: 10, climax: 8, ending: 4 }),
      transitionStyle: 'soft-cut',
      beatSync: 'downbeat',
      colorProfile: 'warm-botanical',
      typography: Object.freeze({ heading: 'Botanical Serif', body: 'Warm Sans', tracking: 0.06 }),
      snapToleranceFrames: 4,
    }),
    fineTuneDefaults: Object.freeze({ warmth: 0.65, contrast: 0.45, grain: 0.35, transitionSoftness: 0.55 }),
    fineTuneRanges: DEFAULT_FINE_TUNE_RANGES,
  }),
]);

const MOOD_BY_ID = Object.freeze(Object.fromEntries(MOODS.map((m) => [m.id, m])));

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const fail = (code, message, path = '$') => {
  const e = new RangeError(`${code}: ${message} (${path})`);
  e.code = code;
  e.path = path;
  return e;
};
const pad2 = (n) => String(n).padStart(2, '0');
const round3 = (v) => Math.round(v * 1000) / 1000;

export function getMood(moodId) {
  const mood = MOOD_BY_ID[moodId];
  if (!mood) throw fail(WEDDING_ERROR_CODES.MOOD_INVALID, `unknown mood: ${String(moodId)}`, '$.moodId');
  return mood;
}

export function moodSpecLock(moodId) {
  const mood = getMood(moodId);
  return {
    moodId: mood.id,
    lockedRatio: 0.8,
    adjustableRatio: 0.2,
    locked: true,
    lockedSpec: clone(mood.spec),
    adjustableKeys: Object.keys(mood.fineTuneRanges),
    badge: '규격 80% 잠금 · 미세조정 20%',
  };
}

export function defaultCardPlaceholders() {
  return {
    S01: {
      slotId: 'S01',
      role: 'opening_title',
      label: '오프닝 타이틀',
      title: '신랑 · 신부',
      subtitle: '우리, 결혼합니다',
      placeholder: true,
      typography: { font: 'Editorial Serif', sizePx: 96, weight: 600, align: 'center', tracking: 0.08, color: '#f7f1e8' },
    },
    S26: {
      slotId: 'S26',
      role: 'ending_thanks',
      label: '엔딩 감사',
      title: '감사합니다',
      subtitle: '함께해 주셔서 감사합니다',
      placeholder: true,
      typography: { font: 'Editorial Serif', sizePx: 84, weight: 500, align: 'center', tracking: 0.08, color: '#f7f1e8' },
    },
  };
}

function actForSlotNumber(n) {
  for (const act of ACT_DEFS) {
    if (n >= act.firstSlot && n < act.firstSlot + act.slotCount) return act;
  }
  throw fail(WEDDING_ERROR_CODES.SLOT_INVALID, `slot out of range: ${n}`, '$.slots');
}

function makeSlotThumb(slotId, kind, index) {
  const hue = (index * 37 + 20) % 360;
  const label = kind === 'video' ? 'VIDEO' : kind === 'card' ? 'CARD' : 'PHOTO';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="hsl(${hue} 34% 26%)"/><rect x="6" y="6" width="148" height="78" fill="none" stroke="rgba(255,255,255,.5)" stroke-width="2"/><text x="12" y="26" font-family="sans-serif" font-size="13" fill="#fff">${slotId}</text><text x="12" y="78" font-family="sans-serif" font-size="11" fill="rgba(255,255,255,.8)">${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function buildWeddingSkeleton() {
  const cards = defaultCardPlaceholders();
  let cursor = WEDDING_OUTPUT.leaderBeforeFrames;
  const slots = [];
  for (let i = 0; i < M1_SLOT_DURATIONS.length; i += 1) {
    const n = i + 1;
    const slotId = `S${pad2(n)}`;
    const act = actForSlotNumber(n);
    const durationFrames = M1_SLOT_DURATIONS[i];
    const isCard = CARD_SLOT_IDS.includes(slotId);
    const kind = isCard ? 'card' : VIDEO_SLOT_NUMBERS.has(n) ? 'video' : 'photo';
    const startFrame = cursor;
    const endFrame = cursor + durationFrames;
    cursor = endFrame;
    const structural = STRUCTURAL_TRANSITION_SLOTS.includes(slotId);
    slots.push({
      slotId,
      index: i,
      act: act.id,
      actLabel: act.label,
      kind,
      role: isCard ? (slotId === 'S01' ? 'opening_title' : 'ending_thanks') : 'media',
      structuralTransition: structural,
      startFrame,
      endFrame,
      localStartFrame: startFrame - WEDDING_OUTPUT.leaderBeforeFrames,
      localEndFrame: endFrame - WEDDING_OUTPUT.leaderBeforeFrames,
      durationFrames,
      durationSeconds: round3(durationFrames / WEDDING_OUTPUT.fps),
      assigned: null,
      fallbackStill: null,
      card: isCard ? clone(cards[slotId]) : null,
      snap: null,
    });
  }
  return {
    moodId: 'M1',
    output: clone(WEDDING_OUTPUT),
    avgCutSeconds: 5.2,
    slotCount: slots.length,
    mediaSlotCount: slots.filter((s) => s.kind !== 'card').length,
    cardSlotCount: slots.filter((s) => s.kind === 'card').length,
    acts: ACT_DEFS.map((act) => ({
      ...act,
      slotIds: slots.filter((s) => s.act === act.id).map((s) => s.slotId),
      startFrame: slots.find((s) => s.act === act.id)?.startFrame ?? 0,
      endFrame: [...slots].reverse().find((s) => s.act === act.id)?.endFrame ?? 0,
    })),
    structuralTransitionSlots: [...STRUCTURAL_TRANSITION_SLOTS],
    slots,
  };
}

export function createWeddingState(seed = {}) {
  const src = isObj(seed) ? seed : {};
  const moodId = src.moodId && MOOD_BY_ID[src.moodId] ? src.moodId : 'M1';
  const mood = getMood(moodId);
  const fineTune = { ...clone(mood.fineTuneDefaults), ...(isObj(src.fineTune) ? clone(src.fineTune) : {}) };
  const skeleton = buildWeddingSkeleton();
  return {
    version: WEDDING_VERSION,
    kind: WEDDING_KIND,
    projectId: typeof src.projectId === 'string' ? src.projectId : null,
    moodId,
    mood: {
      id: mood.id,
      name: mood.name,
      nameEn: mood.nameEn,
      avgCutSeconds: mood.avgCutSeconds,
      implemented: mood.implemented,
      statusLabel: mood.statusLabel,
    },
    specLock: moodSpecLock(moodId),
    fineTune,
    output: clone(WEDDING_OUTPUT),
    skeleton,
    slots: clone(skeleton.slots),
    manifest: isObj(src.manifest) ? clone(src.manifest) : null,
    audio: isObj(src.audio) ? clone(src.audio) : null,
    fallbackPool: Array.isArray(src.fallbackPool) ? clone(src.fallbackPool) : [],
    cards: isObj(src.cards) ? clone(src.cards) : defaultCardPlaceholders(),
    beatMarkers: Array.isArray(src.beatMarkers) ? clone(src.beatMarkers) : [],
    markerLegend: clone(MARKER_LEGEND),
    lastSnap: isObj(src.lastSnap) ? clone(src.lastSnap) : null,
    w3Version: WEDDING_W3_VERSION,
    grading: normalizeGrading(src.grading ?? createDefaultGrading()),
    typography: normalizeTypography(
      src.typography ?? { ...createDefaultTypography(moodId), pair: moodFontPair(moodId) },
      moodId,
    ),
    gradeAppliedClipId: typeof src.gradeAppliedClipId === 'string' ? src.gradeAppliedClipId : null,
    w4Version: WEDDING_W4_VERSION,
    w4: normalizeW4State(src.w4 ?? createDefaultW4State()),
  };
}

export function normalizeWeddingState(raw) {
  if (!isObj(raw) || raw.kind !== WEDDING_KIND) return createWeddingState();
  const moodId = raw.moodId && MOOD_BY_ID[raw.moodId] ? raw.moodId : 'M1';
  const base = createWeddingState(raw);
  const merged = {
    ...base,
    ...clone(raw),
    version: WEDDING_VERSION,
    kind: WEDDING_KIND,
    specLock: moodSpecLock(moodId),
  };
  merged.w3Version = WEDDING_W3_VERSION;
  merged.grading = normalizeGrading(merged.grading);
  merged.typography = normalizeTypography(merged.typography, moodId);
  merged.w4Version = WEDDING_W4_VERSION;
  merged.w4 = normalizeW4State(merged.w4);
  return merged;
}

export function selectMood(state, moodId) {
  const mood = getMood(moodId);
  const out = clone(state);
  out.moodId = mood.id;
  out.mood = {
    id: mood.id,
    name: mood.name,
    nameEn: mood.nameEn,
    avgCutSeconds: mood.avgCutSeconds,
    implemented: mood.implemented,
    statusLabel: mood.statusLabel,
  };
  out.specLock = moodSpecLock(mood.id);
  out.fineTune = clone(mood.fineTuneDefaults);
  const typography = normalizeTypography(out.typography, mood.id);
  typography.pair = moodFontPair(mood.id);
  out.typography = typography;
  return out;
}

export function adjustFineTune(state, patch) {
  if (!isObj(patch) || Object.keys(patch).length === 0) {
    throw fail(WEDDING_ERROR_CODES.FINE_TUNE_INVALID, 'fine-tune patch object required', '$.patch');
  }
  const mood = getMood(state.moodId);
  const ranges = mood.fineTuneRanges;
  const lockedKeys = Object.keys(mood.spec);
  const out = clone(state);
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in ranges)) {
      if (lockedKeys.includes(key)) {
        throw fail(WEDDING_ERROR_CODES.SPEC_LOCKED, `spec field locked (80%): ${key}`, `$.patch.${key}`);
      }
      throw fail(WEDDING_ERROR_CODES.FINE_TUNE_INVALID, `unknown fine-tune key: ${key}`, `$.patch.${key}`);
    }
    const [min, max] = ranges[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      throw fail(WEDDING_ERROR_CODES.FINE_TUNE_INVALID, `${key} must be within [${min}, ${max}]`, `$.patch.${key}`);
    }
    out.fineTune[key] = value;
  }
  return out;
}

function defaultFallbackPool() {
  return Array.from({ length: 6 }, (_, i) => {
    const n = i + 1;
    const id = `FB${pad2(n)}`;
    return {
      id,
      file: `stills/fallback_${pad2(n)}.jpg`,
      thumbnail: makeSlotThumb(id, 'photo', 40 + i),
      label: `예비 스틸 ${n}`,
    };
  });
}

function normalizeFallbackPool(raw) {
  const pool = Array.isArray(raw) && raw.length >= 5 && raw.length <= 6 ? raw : defaultFallbackPool();
  return pool.map((item, i) => ({
    id: typeof item?.id === 'string' && item.id.trim() ? item.id.trim() : `FB${pad2(i + 1)}`,
    file: typeof item?.file === 'string' && item.file.trim() ? item.file.trim() : `stills/fallback_${pad2(i + 1)}.jpg`,
    thumbnail: typeof item?.thumbnail === 'string' && item.thumbnail.trim() ? item.thumbnail.trim() : makeSlotThumb(`FB${pad2(i + 1)}`, 'photo', 40 + i),
    label: typeof item?.label === 'string' && item.label.trim() ? item.label.trim() : `예비 스틸 ${i + 1}`,
  }));
}

export function syntheticWeddingManifest() {
  const skeleton = buildWeddingSkeleton();
  const media = skeleton.slots
    .filter((slot) => slot.kind !== 'card')
    .map((slot, i) => {
      const ext = slot.kind === 'video' ? 'mp4' : 'jpg';
      return {
        assetId: `wed_${slot.kind}_${pad2(i + 1)}`,
        slotId: slot.slotId,
        kind: slot.kind,
        file: `media/wedding_${slot.kind}_${pad2(i + 1)}.${ext}`,
        durationFrames: slot.durationFrames,
        thumbnail: makeSlotThumb(slot.slotId, slot.kind, i),
      };
    });
  return {
    projectId: 'wedding-synthetic-w2',
    title: '우리, 결혼합니다',
    couple: { groom: '신랑', bride: '신부' },
    media,
    fallbackPool: defaultFallbackPool(),
    cards: defaultCardPlaceholders(),
    audio: {
      assetId: 'wed_audio_master',
      file: 'audio/wedding_master.wav',
      bpm: 96,
      offsetFrames: WEDDING_OUTPUT.leaderBeforeFrames,
    },
  };
}

function normalizeManifest(raw) {
  const src = isObj(raw) ? raw : syntheticWeddingManifest();
  if (!Array.isArray(src.media)) {
    throw fail(WEDDING_ERROR_CODES.MANIFEST_INVALID, 'manifest.media array required', '$.manifest.media');
  }
  const fallbackPool = normalizeFallbackPool(src.fallbackPool);
  const cards = { ...defaultCardPlaceholders(), ...(isObj(src.cards) ? clone(src.cards) : {}) };
  const media = src.media.map((item, i) => {
    if (!isObj(item)) throw fail(WEDDING_ERROR_CODES.MANIFEST_INVALID, 'media item object required', `$.manifest.media[${i}]`);
    const file = typeof item.file === 'string' && item.file.trim() ? item.file.trim() : '';
    if (!file) throw fail(WEDDING_ERROR_CODES.MANIFEST_INVALID, 'media.file required', `$.manifest.media[${i}].file`);
    const kind = item.kind === 'video' ? 'video' : item.kind === 'photo' ? 'photo' : null;
    if (!kind) throw fail(WEDDING_ERROR_CODES.MANIFEST_INVALID, `media.kind must be photo|video: ${String(item.kind)}`, `$.manifest.media[${i}].kind`);
    return {
      assetId: typeof item.assetId === 'string' && item.assetId.trim() ? item.assetId.trim() : `wed_${kind}_${pad2(i + 1)}`,
      slotId: typeof item.slotId === 'string' && item.slotId.trim() ? item.slotId.trim() : null,
      kind,
      file,
      durationFrames: Number.isInteger(item.durationFrames) && item.durationFrames > 0 ? item.durationFrames : null,
      thumbnail: typeof item.thumbnail === 'string' && item.thumbnail.trim() ? item.thumbnail.trim() : makeSlotThumb(`M${pad2(i + 1)}`, kind, i),
    };
  });
  const audio = isObj(src.audio) ? clone(src.audio) : {};
  return {
    projectId: typeof src.projectId === 'string' && src.projectId.trim() ? src.projectId.trim() : 'wedding-project',
    title: typeof src.title === 'string' ? src.title : '우리, 결혼합니다',
    couple: isObj(src.couple) ? clone(src.couple) : { groom: '신랑', bride: '신부' },
    media,
    fallbackPool,
    cards,
    audio: {
      assetId: typeof audio.assetId === 'string' ? audio.assetId : null,
      file: typeof audio.file === 'string' && audio.file.trim() ? audio.file.trim() : 'audio/wedding_master.wav',
      bpm: Number.isFinite(audio.bpm) && audio.bpm > 0 ? audio.bpm : 96,
      offsetFrames: Number.isInteger(audio.offsetFrames) && audio.offsetFrames >= 0 ? audio.offsetFrames : WEDDING_OUTPUT.leaderBeforeFrames,
    },
  };
}

export function placeManifestSlots(state, rawManifest) {
  const manifest = normalizeManifest(rawManifest ?? state.manifest ?? syntheticWeddingManifest());
  const skeleton = buildWeddingSkeleton();
  const slots = clone(skeleton.slots);
  const mediaSlots = slots.filter((s) => s.kind !== 'card');
  const cardSlots = slots.filter((s) => s.kind === 'card');
  const seen = new Set();

  for (const item of manifest.media) {
    let target = null;
    if (item.slotId) {
      target = slots.find((s) => s.slotId === item.slotId);
      if (!target) throw fail(WEDDING_ERROR_CODES.SLOT_INVALID, `unknown slotId: ${item.slotId}`, '$.manifest.media');
      if (target.kind === 'card') {
        throw fail(WEDDING_ERROR_CODES.SLOT_TYPE_INVALID, `card slot cannot take media: ${item.slotId}`, '$.manifest.media');
      }
      if (seen.has(target.slotId)) {
        throw fail(WEDDING_ERROR_CODES.SLOT_INVALID, `duplicate slot assignment: ${target.slotId}`, '$.manifest.media');
      }
    } else {
      target = mediaSlots.find((s) => !seen.has(s.slotId));
      if (!target) throw fail(WEDDING_ERROR_CODES.SLOT_INVALID, 'no empty media slot left', '$.manifest.media');
    }
    seen.add(target.slotId);
    target.assigned = {
      assetId: item.assetId,
      kind: item.kind,
      file: item.file,
      durationFrames: item.durationFrames ?? target.durationFrames,
      thumbnail: item.thumbnail,
    };
  }

  const pool = manifest.fallbackPool;
  let poolCursor = 0;
  for (const slot of slots) {
    if (slot.kind === 'card') {
      slot.card = clone(manifest.cards[slot.slotId] ?? defaultCardPlaceholders()[slot.slotId]);
    }
    slot.fallbackStill = pool[poolCursor % pool.length].file;
    poolCursor += 1;
  }

  const out = clone(state);
  out.skeleton = skeleton;
  out.slots = slots;
  out.manifest = clone(manifest);
  out.projectId = manifest.projectId;
  out.fallbackPool = clone(pool);
  out.cards = clone(manifest.cards);
  out.audio = clone(manifest.audio);
  return out;
}

export function createWeddingProject(state, rawManifest, options = {}) {
  let out = clone(state);
  if (options.moodId) out = selectMood(out, options.moodId);
  const manifest = normalizeManifest(rawManifest ?? syntheticWeddingManifest());
  out = placeManifestSlots(out, manifest);
  out.beatMarkers = [];
  out.lastSnap = null;
  return out;
}

export function analyzeWeddingBeats(state, options = {}) {
  const src = isObj(options) ? options : {};
  const manifestAudio = state.audio ?? {};
  const bpm = Number.isFinite(src.bpm) && src.bpm > 0 ? src.bpm : Number.isFinite(manifestAudio.bpm) && manifestAudio.bpm > 0 ? manifestAudio.bpm : 96;
  const offsetFrames =
    Number.isInteger(src.offsetFrames) && src.offsetFrames >= 0
      ? src.offsetFrames
      : Number.isInteger(manifestAudio.offsetFrames) && manifestAudio.offsetFrames >= 0
        ? manifestAudio.offsetFrames
        : WEDDING_OUTPUT.leaderBeforeFrames;
  const fps = WEDDING_OUTPUT.fps;
  const beatStepFrames = Math.max(1, Math.round((60 / bpm) * fps));
  const markers = [];

  const explicitBeats = Array.isArray(src.beats)
    ? src.beats
        .map((v) => (Number.isFinite(v) ? Math.round(v) : null))
        .filter((v) => v !== null && v >= 0 && v <= WEDDING_OUTPUT.totalFrames)
    : null;
  if (src.beats !== undefined && explicitBeats === null) {
    throw fail(WEDDING_ERROR_CODES.BEAT_OPTIONS_INVALID, 'beats must be an array of frame numbers', '$.beats');
  }
  const beatFrames = explicitBeats ?? [];
  if (!explicitBeats) {
    for (let f = offsetFrames, i = 0; f <= WEDDING_OUTPUT.totalFrames; f += beatStepFrames, i += 1) {
      beatFrames.push(f);
    }
  }
  let beatOrdinal = 0;
  for (const frame of beatFrames) {
    if (beatOrdinal % 4 === 0) {
      markers.push({
        id: `bd-${beatOrdinal / 4}`,
        type: 'downbeat',
        color: MARKER_COLORS.downbeat,
        frame,
        seconds: round3(frame / fps),
        beatIndex: beatOrdinal / 4,
        label: `다운비트 ${beatOrdinal / 4 + 1}`,
      });
    }
    beatOrdinal += 1;
  }

  const skeleton = buildWeddingSkeleton();
  for (const slotId of STRUCTURAL_TRANSITION_SLOTS) {
    const slot = skeleton.slots.find((s) => s.slotId === slotId);
    markers.push({
      id: `st-${slotId}`,
      type: 'structural',
      color: MARKER_COLORS.structural,
      frame: slot.startFrame,
      seconds: round3(slot.startFrame / fps),
      slotId,
      label: `구조 전환 ${slotId}`,
    });
  }

  for (const slot of skeleton.slots) {
    if (slot.kind === 'card') continue;
    const pad = Math.min(12, Math.max(2, Math.floor(slot.durationFrames * 0.12)));
    const inFrame = slot.startFrame + pad;
    const outFrame = slot.endFrame - pad;
    markers.push({
      id: `sub-${slot.slotId}-in`,
      type: 'subtitle',
      color: MARKER_COLORS.subtitle,
      edge: 'in',
      frame: inFrame,
      seconds: round3(inFrame / fps),
      slotId: slot.slotId,
      label: `자막 IN ${slot.slotId}`,
    });
    markers.push({
      id: `sub-${slot.slotId}-out`,
      type: 'subtitle',
      color: MARKER_COLORS.subtitle,
      edge: 'out',
      frame: outFrame,
      seconds: round3(outFrame / fps),
      slotId: slot.slotId,
      label: `자막 OUT ${slot.slotId}`,
    });
  }

  const order = { downbeat: 0, structural: 1, subtitle: 2 };
  markers.sort((a, b) => a.frame - b.frame || order[a.type] - order[b.type] || String(a.id).localeCompare(String(b.id)));

  const out = clone(state);
  out.audio = {
    assetId: typeof src.audioAssetId === 'string' ? src.audioAssetId : manifestAudio.assetId ?? null,
    file: typeof src.audioFile === 'string' && src.audioFile.trim() ? src.audioFile.trim() : manifestAudio.file ?? 'audio/wedding_master.wav',
    bpm,
    offsetFrames,
    beatStepFrames,
  };
  out.beatMarkers = markers;
  out.markerLegend = clone(MARKER_LEGEND);
  return out;
}

export function markerCounts(state) {
  const counts = { downbeat: 0, structural: 0, subtitle: 0 };
  for (const m of state.beatMarkers ?? []) {
    if (m.type in counts) counts[m.type] += 1;
  }
  return counts;
}

export function snapCutPointToBeat(state, slotId, targetFrame, tolerance = SNAP_TOLERANCE_FRAMES) {
  const slot = state.slots?.find((s) => s.slotId === slotId);
  if (!slot) throw fail(WEDDING_ERROR_CODES.SLOT_INVALID, `unknown slotId: ${String(slotId)}`, '$.slotId');
  if (!Number.isFinite(targetFrame)) {
    throw fail(WEDDING_ERROR_CODES.SNAP_TARGET_INVALID, 'targetFrame must be finite', '$.targetFrame');
  }
  if (!Number.isInteger(tolerance) || tolerance < 0) {
    throw fail(WEDDING_ERROR_CODES.SNAP_TARGET_INVALID, 'tolerance must be integer >= 0', '$.tolerance');
  }
  const target = Math.round(targetFrame);
  const downbeats = (state.beatMarkers ?? []).filter((m) => m.type === 'downbeat').map((m) => m.frame);
  if (downbeats.length === 0) {
    return {
      slotId,
      targetFrame: target,
      nearestBeatFrame: null,
      snappedFrame: target,
      deltaFrames: 0,
      errorFrames: null,
      tolerance,
      snapped: false,
      overTolerance: false,
      display: '비트 마커 없음',
    };
  }
  let nearest = downbeats[0];
  for (const f of downbeats) {
    const d = Math.abs(target - f);
    const nd = Math.abs(target - nearest);
    if (d < nd || (d === nd && f < nearest)) nearest = f;
  }
  const delta = target - nearest;
  const abs = Math.abs(delta);
  const snapped = abs <= tolerance;
  return {
    slotId,
    targetFrame: target,
    nearestBeatFrame: nearest,
    snappedFrame: snapped ? nearest : target,
    deltaFrames: delta,
    errorFrames: abs,
    tolerance,
    snapped,
    overTolerance: !snapped,
    display: snapped ? `스냅 ${nearest}f (Δ${delta >= 0 ? '+' : ''}${delta}f)` : `오차 ${abs}f (±${tolerance}f 초과)`,
  };
}

export function snapCutPoint(state, slotId, targetFrame, tolerance = SNAP_TOLERANCE_FRAMES) {
  const result = snapCutPointToBeat(state, slotId, targetFrame, tolerance);
  const out = clone(state);
  const slot = out.slots.find((s) => s.slotId === slotId);
  slot.snap = clone(result);
  out.lastSnap = clone(result);
  return out;
}

export function buildWeddingWorkflowCuts(state) {
  const downbeats = (state.beatMarkers ?? []).filter((m) => m.type === 'downbeat').map((m) => m.frame);
  return (state.slots ?? []).map((slot, i) => {
    let beatIndex = i;
    if (downbeats.length > 0) {
      let best = 0;
      let bestD = Infinity;
      for (let bi = 0; bi < downbeats.length; bi += 1) {
        const d = Math.abs(slot.startFrame - downbeats[bi]);
        if (d < bestD) {
          bestD = d;
          best = bi;
        }
      }
      beatIndex = best;
    }
    const title = slot.kind === 'card' ? `${slot.card?.label ?? '카드'} · ${slot.card?.title ?? slot.slotId}` : `${slot.actLabel} ${slot.slotId}`;
    return {
      slotId: slot.slotId,
      title,
      beatIndex,
      durationFrames: slot.durationFrames,
      file: slot.assigned?.file ?? null,
      thumbnail: slot.assigned?.thumbnail ?? (slot.kind === 'card' ? null : null),
      fallbackStill: slot.fallbackStill ?? null,
      kind: slot.kind,
      act: slot.act,
    };
  });
}

export function weddingSummary(state, workflow = null) {
  const slots = state.slots ?? [];
  const media = slots.filter((s) => s.kind !== 'card');
  const cards = slots.filter((s) => s.kind === 'card');
  const assigned = media.filter((s) => Boolean(s.assigned)).length;
  const markers = markerCounts(state);
  return {
    moodId: state.moodId,
    projectId: state.projectId,
    totalSeconds: WEDDING_OUTPUT.totalSeconds,
    mainSeconds: WEDDING_OUTPUT.mainSeconds,
    fps: WEDDING_OUTPUT.fps,
    resolution: `${WEDDING_OUTPUT.width}x${WEDDING_OUTPUT.height}`,
    slotCount: slots.length,
    mediaSlotCount: media.length,
    cardSlotCount: cards.length,
    assignedMedia: assigned,
    unassignedMedia: media.length - assigned,
    fallbackPoolSize: (state.fallbackPool ?? []).length,
    cardPlaceholders: cards.filter((s) => s.card?.placeholder).length,
    structuralTransitions: [...STRUCTURAL_TRANSITION_SLOTS],
    markers,
    markerTotal: (state.beatMarkers ?? []).length,
    specLock: state.specLock,
    fineTune: clone(state.fineTune),
    lastSnap: state.lastSnap ? clone(state.lastSnap) : null,
    w3: w3Summary(state),
    w4: w4Summary(state, workflow),
    forbiddenAudit: w3ForbiddenAudit(state),
  };
}

export function normalizeWeddingAction(action) {
  if (!isObj(action)) throw fail(WEDDING_ERROR_CODES.ACTION_INVALID, 'action object required', '$');
  const rawName = action.action;
  if (typeof rawName !== 'string' || !rawName.trim()) {
    throw fail(WEDDING_ERROR_CODES.ACTION_INVALID, 'action required', '$.action');
  }
  const out = clone(action);
  out.action = rawName.trim();
  return out;
}

export function applyWeddingAction(state, rawAction) {
  const action = normalizeWeddingAction(rawAction);
  switch (action.action) {
    case 'select_mood':
    case 'set_mood':
      return selectMood(state, action.moodId ?? action.mood_id);
    case 'fine_tune':
    case 'adjust_fine_tune':
      return adjustFineTune(state, action.patch ?? action.fineTune ?? action);
    case 'create_project':
    case 'create':
      return createWeddingProject(state, action.manifest, { moodId: action.moodId ?? action.mood_id });
    case 'place_slots':
    case 'place_manifest':
      return placeManifestSlots(state, action.manifest ?? state.manifest);
    case 'analyze_beats':
    case 'set_beat_markers':
      return analyzeWeddingBeats(state, action);
    case 'snap_cut':
    case 'snap_cut_point':
      return snapCutPoint(state, action.slotId ?? action.slot_id, action.targetFrame ?? action.target_frame, action.tolerance ?? SNAP_TOLERANCE_FRAMES);
    case 'set_look_lut':
    case 'set_lut_mix':
    case 'set_skin_guard':
    case 'set_film_texture':
    case 'apply_grade':
    case 'set_subtitle_editing':
    case 'add_subtitle':
    case 'remove_subtitle':
    case 'clear_subtitles':
    case 'set_font_accordion':
    case 'set_font_pair':
      return applyW3Action(state, action);
    case 'lock_output_preset':
    case 'set_output_preset':
    case 'set_loudness_report':
    case 'clear_loudness_report':
    case 'clear_output_report':
      return applyW4Action(state, action);
    case 'reset': {
      const next = createWeddingState({ moodId: action.moodId ?? state.moodId });
      // Keep the report generation monotonic across reset (ABA guard).
      next.w4.reportGeneration = Math.min(
        Number.MAX_SAFE_INTEGER,
        normalizeW4State(state.w4).reportGeneration + 1,
      );
      return next;
    }
    default:
      throw fail(WEDDING_ERROR_CODES.ACTION_INVALID, `unknown action: ${action.action}`, '$.action');
  }
}

export const WEDDING_TRANSPORTS = Object.freeze(['api', 'mcp', 'recipe']);

export function buildWeddingCall(transport, action) {
  if (!WEDDING_TRANSPORTS.includes(transport)) {
    throw fail(WEDDING_ERROR_CODES.TRANSPORT_UNSUPPORTED, `unsupported transport: ${String(transport)}`, '$.transport');
  }
  const payload = normalizeWeddingAction(action);
  if (transport === 'api') {
    return Object.freeze({ transport, method: 'POST', path: '/api/wedding/action', payload });
  }
  if (transport === 'mcp') {
    return Object.freeze({ transport, method: 'tools/call', tool: 'montacut.wedding', payload });
  }
  return Object.freeze({ transport, method: 'apply', kind: WEDDING_KIND, payload });
}

export function validateWeddingResult(result) {
  if (!isObj(result)) throw fail(WEDDING_ERROR_CODES.RESULT_INVALID, 'result object required', '$');
  if (result.ok !== true) {
    throw fail(result.code ?? WEDDING_ERROR_CODES.RESULT_INVALID, result.message ?? 'wedding action failed', result.path ?? '$');
  }
  if (!isObj(result.state) || result.state.kind !== WEDDING_KIND) {
    throw fail(WEDDING_ERROR_CODES.RESULT_INVALID, 'wedding state object required', '$.state');
  }
  if (!Array.isArray(result.state.slots)) {
    throw fail(WEDDING_ERROR_CODES.RESULT_INVALID, 'state.slots array required', '$.state.slots');
  }
  return result;
}

export async function invokeWeddingCall(transport, action, adapter) {
  const call = buildWeddingCall(transport, action);
  if (typeof adapter !== 'function') {
    throw fail(WEDDING_ERROR_CODES.TRANSPORT_CALL_FAILED, 'adapter function required', '$.adapter');
  }
  let response;
  try {
    response = await adapter(call);
  } catch (e) {
    if (e && typeof e.code === 'string' && e.code.startsWith('WEDDING_')) throw e;
    const err = new Error(`${WEDDING_ERROR_CODES.TRANSPORT_CALL_FAILED}: ${e instanceof Error ? e.message : String(e)}`);
    err.code = WEDDING_ERROR_CODES.TRANSPORT_CALL_FAILED;
    err.transport = transport;
    throw err;
  }
  const validated = validateWeddingResult(response);
  return Object.freeze({ transport, call, response: validated });
}

export function runWeddingRecipe(action, adapter) {
  return invokeWeddingCall('recipe', action, adapter);
}

export function applyWeddingRecipe(state, action) {
  const next = applyWeddingAction(state, action);
  return { state: next, summary: weddingSummary(next), workflowCuts: buildWeddingWorkflowCuts(next) };
}
