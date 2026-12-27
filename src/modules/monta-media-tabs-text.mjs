// @ts-nocheck
// Pure, DOM-free text clip preset/style/command helpers shared by the Media Bin
// text tab, the Inspector, AI API callers and the auto-edit recipe contract.

export const TEXT_CLIP_FONT_OPTIONS = Object.freeze([
  Object.freeze({ id: 'AppleSDGothicNeo', label: '고딕 (AppleSDGothicNeo)', labelEn: 'Gothic (AppleSDGothicNeo)', labelJa: 'ゴシック (AppleSDGothicNeo)' }),
  Object.freeze({ id: 'AppleMyungjo', label: '명조 (AppleMyungjo)', labelEn: 'Serif (AppleMyungjo)', labelJa: '明朝 (AppleMyungjo)' }),
  Object.freeze({ id: 'AppleGothic', label: '둥근 고딕 (AppleGothic)', labelEn: 'Rounded Gothic (AppleGothic)', labelJa: '丸ゴシック (AppleGothic)' }),
  Object.freeze({ id: 'HelveticaNeue', label: '산세리프 (HelveticaNeue)', labelEn: 'Sans-serif (HelveticaNeue)', labelJa: 'サンセリフ (HelveticaNeue)' }),
]);

export const TEXT_CLIP_POSITION_OPTIONS = Object.freeze([
  Object.freeze({ id: 'top_left', label: '좌측 상단', labelEn: 'Top left', labelJa: '左上' }),
  Object.freeze({ id: 'top_center', label: '상단 중앙', labelEn: 'Top center', labelJa: '上中央' }),
  Object.freeze({ id: 'top_right', label: '우측 상단', labelEn: 'Top right', labelJa: '右上' }),
  Object.freeze({ id: 'middle_left', label: '좌측 중앙', labelEn: 'Middle left', labelJa: '左中央' }),
  Object.freeze({ id: 'middle_center', label: '화면 중앙', labelEn: 'Center', labelJa: '画面中央' }),
  Object.freeze({ id: 'middle_right', label: '우측 중앙', labelEn: 'Middle right', labelJa: '右中央' }),
  Object.freeze({ id: 'bottom_left', label: '좌측 하단', labelEn: 'Bottom left', labelJa: '左下' }),
  Object.freeze({ id: 'bottom_center', label: '하단 중앙', labelEn: 'Bottom center', labelJa: '下中央' }),
  Object.freeze({ id: 'bottom_right', label: '우측 하단', labelEn: 'Bottom right', labelJa: '右下' }),
]);

const POSITIONS = new Set(TEXT_CLIP_POSITION_OPTIONS.map((p) => p.id));
const FONTS = new Set(TEXT_CLIP_FONT_OPTIONS.map((f) => f.id));
const HEX_COLOR = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export const TEXT_CLIP_DEFAULT_STYLE = Object.freeze({
  preset: 'subtitle',
  font_family: 'AppleSDGothicNeo',
  font_size_px: 48,
  color: '#ffffff',
  position: 'bottom_center',
  background_color: '#000000',
  background_alpha: 176,
  outline_color: '#000000',
  outline_width_px: 2,
});

const preset = (id, label, description, sampleText, defaultText, style) =>
  Object.freeze({
    id,
    label,
    description,
    sampleText,
    defaultText,
    style: Object.freeze({
      ...TEXT_CLIP_DEFAULT_STYLE,
      preset: id,
      ...style,
    }),
  });

export const TEXT_CLIP_PRESETS = Object.freeze([
  preset('big_title', '큰 타이틀', '화면 중앙 임팩트 타이틀', 'BIG TITLE', '우리의 순간', {
    font_family: 'AppleSDGothicNeo',
    font_size_px: 104,
    color: '#ffffff',
    position: 'middle_center',
    background_alpha: 0,
    outline_width_px: 5,
  }),
  preset('title', '제목', '상단 제목 바', '제목 텍스트', '오늘의 이야기', {
    font_family: 'AppleMyungjo',
    font_size_px: 64,
    color: '#fff7e6',
    position: 'top_center',
    background_color: '#111827',
    background_alpha: 170,
    outline_width_px: 3,
  }),
  preset('subtitle', '자막', '하단 기본 자막', '자막 텍스트', '자막을 입력하세요', {
    font_family: 'AppleSDGothicNeo',
    font_size_px: 48,
    color: '#ffffff',
    position: 'bottom_center',
    background_alpha: 176,
    outline_width_px: 2,
  }),
  preset('lyric', '가사', '노래 가사 라인', '♪ 가사 한 줄', '♪ 가사 한 줄', {
    font_family: 'AppleSDGothicNeo',
    font_size_px: 52,
    color: '#ffe4ef',
    position: 'bottom_center',
    background_color: '#1f0a14',
    background_alpha: 90,
    outline_color: '#1f0a14',
    outline_width_px: 3,
  }),
  preset('lower_third', '하단 이름표', '좌측 하단 인물·장소 이름표', '이름 · 역할', '이름 · 역할', {
    font_family: 'AppleSDGothicNeo',
    font_size_px: 40,
    color: '#ffffff',
    position: 'bottom_left',
    background_color: '#0f172a',
    background_alpha: 220,
    outline_width_px: 2,
  }),
  preset('caption', '캡션', '상단 좌측 정보 캡션', 'CAPTION / INFO', '정보 캡션', {
    font_family: 'HelveticaNeue',
    font_size_px: 36,
    color: '#dbeafe',
    position: 'top_left',
    background_color: '#1e3a5f',
    background_alpha: 200,
    outline_width_px: 1,
  }),
]);

export function getTextClipPreset(id) {
  return TEXT_CLIP_PRESETS.find((p) => p.id === id) ?? null;
}

const clampInt = (value, min, max, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

const normalizeColor = (value, fallback) => {
  if (typeof value !== 'string') return fallback;
  const s = value.trim();
  if (!HEX_COLOR.test(s)) return fallback;
  return `#${s.slice(1, 7).toLowerCase()}`;
};

/** Fills defaults, clamps ranges and normalizes a partial text clip style. */
export function normalizeTextClipStyle(input = {}) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const presetId =
    typeof src.preset === 'string' && src.preset.trim()
      ? src.preset.trim()
      : TEXT_CLIP_DEFAULT_STYLE.preset;
  const presetStyle = getTextClipPreset(presetId)?.style ?? {};
  const pick = (...keys) => keys.map((k) => src[k]).find((v) => v !== undefined);
  const merged = {
    ...TEXT_CLIP_DEFAULT_STYLE,
    ...presetStyle,
    ...src,
    preset: presetId,
    font_family: pick('font_family', 'fontFamily') ?? src.font_family ?? src.fontFamily,
    font_size_px: pick('font_size_px', 'fontSizePx') ?? src.font_size_px ?? src.fontSizePx,
    background_color:
      pick('background_color', 'backgroundColor') ?? src.background_color ?? src.backgroundColor,
    background_alpha:
      pick('background_alpha', 'backgroundAlpha') ?? src.background_alpha ?? src.backgroundAlpha,
    outline_color:
      pick('outline_color', 'outlineColor') ?? src.outline_color ?? src.outlineColor,
    outline_width_px:
      pick('outline_width_px', 'outlineWidthPx') ?? src.outline_width_px ?? src.outlineWidthPx,
  };
  return {
    preset: presetId,
    font_family:
      typeof merged.font_family === 'string' && FONTS.has(merged.font_family.trim())
        ? merged.font_family.trim()
        : TEXT_CLIP_DEFAULT_STYLE.font_family,
    font_size_px: clampInt(merged.font_size_px, 8, 400, TEXT_CLIP_DEFAULT_STYLE.font_size_px),
    color: normalizeColor(merged.color, TEXT_CLIP_DEFAULT_STYLE.color),
    position:
      typeof merged.position === 'string' && POSITIONS.has(merged.position)
        ? merged.position
        : TEXT_CLIP_DEFAULT_STYLE.position,
    background_color: normalizeColor(
      merged.background_color,
      TEXT_CLIP_DEFAULT_STYLE.background_color,
    ),
    background_alpha: clampInt(
      merged.background_alpha,
      0,
      255,
      TEXT_CLIP_DEFAULT_STYLE.background_alpha,
    ),
    outline_color: normalizeColor(merged.outline_color, TEXT_CLIP_DEFAULT_STYLE.outline_color),
    outline_width_px: clampInt(
      merged.outline_width_px,
      0,
      20,
      TEXT_CLIP_DEFAULT_STYLE.outline_width_px,
    ),
  };
}

/** Resolves the style of an existing project subtitle/text clip. */
export function resolveTextClipStyle(subtitle) {
  return normalizeTextClipStyle(subtitle?.style ?? {});
}

const timeOfFrame = (frame, fps) => ({
  num: Math.max(0, Math.round(Number(frame) || 0)),
  timebase: fps.num,
  rate_den: fps.den,
});

const rangeOfFrames = (start, end, fps) => ({
  start: timeOfFrame(start, fps),
  end: timeOfFrame(Math.max(start + 1, end), fps),
});

export function defaultTextClipEndFrame(startFrame, fps, targetDurationFrames = 0) {
  const start = Math.max(0, Math.round(Number(startFrame) || 0));
  const duration = Math.max(1, Math.round((fps?.num || 30) / Math.max(1, fps?.den || 1)) * 3);
  const maxEnd = Number.isFinite(targetDurationFrames) && targetDurationFrames > 0
    ? Math.max(start + 1, Math.floor(targetDurationFrames))
    : start + duration;
  return Math.min(maxEnd, start + duration);
}

export function makeTextClipId(now = Date.now(), random = Math.random()) {
  return `sub_txt_${Number(now).toString(36)}_${Math.floor(Number(random) * 999)}`;
}

export function buildAddTextClipCommand({
  presetId = 'subtitle',
  text = '',
  style = {},
  startFrame = 0,
  endFrame,
  fps,
  trackId = 'trk_sub',
  subtitleId = '',
  targetDurationFrames = 0,
  language = 'ko',
}) {
  if (!fps || !Number.isFinite(fps.num) || !Number.isFinite(fps.den)) {
    throw new TypeError('fps {num,den} is required');
  }
  const preset = getTextClipPreset(presetId);
  const mergedStyle = normalizeTextClipStyle({
    ...(preset?.style ?? {}),
    ...style,
    preset: presetId,
  });
  const start = Math.max(0, Math.round(Number(startFrame) || 0));
  const end = Number.isFinite(Number(endFrame))
    ? Math.max(start + 1, Math.round(Number(endFrame)))
    : defaultTextClipEndFrame(start, fps, targetDurationFrames);
  const finalText =
    typeof text === 'string' && text.length > 0
      ? text
      : (preset?.defaultText ?? '텍스트를 입력하세요');
  const id = subtitleId || makeTextClipId();
  return {
    AddSubtitle: {
      subtitle: {
        subtitle_id: id,
        track_id: trackId,
        tl_range: rangeOfFrames(start, end, fps),
        text: finalText,
        language,
        font_sha256: null,
        style: mergedStyle,
      },
    },
  };
}

export function buildUpdateTextClipCommand({
  subtitleId,
  text,
  startFrame,
  endFrame,
  fps,
  style,
}) {
  if (!subtitleId) throw new TypeError('subtitleId is required');
  if (!fps || !Number.isFinite(fps.num) || !Number.isFinite(fps.den)) {
    throw new TypeError('fps {num,den} is required');
  }
  const start = Math.max(0, Math.round(Number(startFrame) || 0));
  const end = Math.max(start + 1, Math.round(Number(endFrame) || start + 1));
  return {
    UpdateSubtitle: {
      subtitle_id: subtitleId,
      new_tl_range: rangeOfFrames(start, end, fps),
      new_text: String(text ?? ''),
      new_style: normalizeTextClipStyle(style ?? {}),
    },
  };
}

/** Normalized entry for the auto-edit/text-clip recipe contract. */
export function normalizeTextClipRecipeEntry(entry, index = 0) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new TypeError(`textClips[${index}] must be an object`);
  }
  const start = Number(entry.startFrame ?? entry.start_frame);
  const end = Number(entry.endFrame ?? entry.end_frame);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) {
    throw new TypeError(`textClips[${index}] has invalid frame range [${start},${end})`);
  }
  const rawId = entry.subtitleId ?? entry.subtitle_id ?? null;
  const subtitleId =
    rawId == null || String(rawId).trim() === '' ? null : String(rawId).trim();
  const text = typeof entry.text === 'string' ? entry.text : '';
  if (!text.trim()) throw new TypeError(`textClips[${index}].text must be non-empty`);
  const presetId =
    typeof entry.preset === 'string' && entry.preset.trim()
      ? entry.preset.trim()
      : typeof entry.style?.preset === 'string' && entry.style.preset.trim()
        ? entry.style.preset.trim()
        : 'subtitle';
  const style = normalizeTextClipStyle({
    ...(entry.style && typeof entry.style === 'object' ? entry.style : {}),
    preset: presetId,
  });
  return Object.freeze({
    subtitleId,
    text,
    startFrame: start,
    endFrame: end,
    style: Object.freeze(style),
  });
}

export function normalizeTextClipRecipe(textClips) {
  if (textClips == null) return Object.freeze([]);
  if (!Array.isArray(textClips)) throw new TypeError('textClips must be an array');
  const seen = new Set();
  return Object.freeze(
    textClips.map((entry, i) => {
      const norm = normalizeTextClipRecipeEntry(entry, i);
      if (norm.subtitleId) {
        if (seen.has(norm.subtitleId)) {
          throw new TypeError(`duplicate textClip subtitleId: ${norm.subtitleId}`);
        }
        seen.add(norm.subtitleId);
      }
      return norm;
    }),
  );
}

export function buildTextClipRecipeCall(textClips) {
  return Object.freeze({
    transport: 'api',
    method: 'POST',
    path: '/api/text-clips/recipe',
    payload: Object.freeze({ textClips: normalizeTextClipRecipe(textClips) }),
  });
}
