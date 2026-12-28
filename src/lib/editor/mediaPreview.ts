import type { AssetPreviewInfo, JsonClip, JsonFps, JsonMediaAsset, JsonTrack } from './types';

/** Builds the browser-playable URL for a media-pool asset relative path. */
export function buildAssetPreviewUrl(relPath: string): string {
  const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  return '/media/' + clean.split('/').map(encodeURIComponent).join('/');
}

/** Stable thumbnail endpoint URL for an asset id, with optional content version cache-buster. */
export function buildAssetThumbnailUrl(assetId: string, version?: string): string {
  const base = `/api/media/thumbnail?asset_id=${encodeURIComponent(assetId)}`;
  return version ? `${base}&v=${encodeURIComponent(version)}` : base;
}

/** Identity key for asset preview caches; changes when content or path changes. */
export function assetPreviewKey(asset: Pick<JsonMediaAsset, 'asset_id' | 'content_sha256' | 'rel_path'>): string {
  return `${asset.asset_id}:${asset.content_sha256}:${asset.rel_path}`;
}

/** mm:ss (or h:mm:ss for long clips); fractional seconds are truncated. */
export function formatPreviewDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds + 1e-6);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  return `${m}:${ss}`;
}

/** Resolution label for video/image, audio format label for audio. */
export function formatPreviewResolution(info: AssetPreviewInfo): string {
  if (info.media_kind === 'audio') {
    const rate = info.audio_sample_rate ? `${(info.audio_sample_rate / 1000).toFixed(1)}kHz` : '';
    const ch = info.audio_channels
      ? info.audio_channels === 1
        ? '모노'
        : info.audio_channels === 2
          ? '스테레오'
          : `${info.audio_channels}ch`
      : '';
    return [rate, ch].filter(Boolean).join(' ') || '오디오';
  }
  if (info.width && info.height) return `${info.width}×${info.height}`;
  return '해상도 정보 없음';
}

export function formatPreviewAudioLabel(info: AssetPreviewInfo): string {
  return info.has_audio ? '오디오 있음' : '오디오 없음';
}

export function formatPreviewFps(info: AssetPreviewInfo): string {
  if (!info.fps_num || !info.fps_den) return '';
  const fps = info.fps_num / info.fps_den;
  return `${Number.isInteger(fps) ? fps : fps.toFixed(2)}fps`;
}

export interface AssetPreviewMetaLabels {
  duration: string;
  resolution: string;
  audio: string;
  fps: string;
}

/** Single formatting entry point used by media cards, source monitor and inspector. */
export function buildAssetPreviewMeta(info: AssetPreviewInfo): AssetPreviewMetaLabels {
  return {
    duration: formatPreviewDuration(info.duration_seconds),
    resolution: formatPreviewResolution(info),
    audio: formatPreviewAudioLabel(info),
    fps: info.media_kind === 'video' ? formatPreviewFps(info) : '',
  };
}

/** Fallback labels from project asset metadata before the preview info API resolves. */
export function fallbackAssetDurationLabel(asset: JsonMediaAsset, seqFps: JsonFps): string {
  const { num, timebase, rate_den } = asset.duration;
  if (timebase > 0 && rate_den > 0) {
    return formatPreviewDuration((num * rate_den) / timebase);
  }
  return formatPreviewDuration(seqFps.num > 0 ? num / (seqFps.num / Math.max(1, seqFps.den)) : 0);
}

/** True when a media-pool hover preview can autoplay without fighting timeline playback. */
export function canHoverPreview(
  asset: JsonMediaAsset,
  info: AssetPreviewInfo | undefined,
  isTimelinePlaying: boolean
): boolean {
  return !isTimelinePlaying && asset.media_kind === 'video' && Boolean(info?.preview_url);
}

/** Pauses every other media-pool preview element so only one clip plays at a time. */
export function pauseOtherMediaPreviews(
  current: HTMLMediaElement | null,
  root: ParentNode | null = typeof document !== 'undefined' ? document : null
): void {
  if (!root) return;
  root.querySelectorAll<HTMLMediaElement>('video[data-media-preview], audio[data-media-preview]').forEach((el) => {
    if (el !== current && !el.paused) el.pause();
  });
}

export interface MediaCardSummary {
  /** File name (basename of rel_path) — the only persistent label on a media card. */
  filename: string;
  /** Duration label, already formatted (mm:ss / h:mm:ss). */
  duration: string;
  /** Full detail string (resolution, codec-ish meta, fps, audio, path) shown only on hover tooltip. */
  detailTitle: string;
}

/** Basename of an asset relative path; falls back to the asset id when no path is known. */
export function mediaFilenameLabel(asset: Pick<JsonMediaAsset, 'asset_id' | 'rel_path'>): string {
  const clean = (asset.rel_path ?? '').replace(/\\/g, '/');
  const base = clean.split('/').filter(Boolean).pop()?.trim() ?? '';
  return base || '이름 없는 미디어';
}

/**
 * Compact media-card labels: filename + duration stay visible, everything else
 * (resolution/fps/audio/path) is demoted to a single hover tooltip string so the
 * left-top media area shows thumbnails and video only.
 */
export function buildMediaCardSummary(
  asset: Pick<JsonMediaAsset, 'asset_id' | 'rel_path'>,
  info: AssetPreviewInfo | undefined,
  durationLabel: string
): MediaCardSummary {
  const filename = mediaFilenameLabel(asset);
  const duration = info ? formatPreviewDuration(info.duration_seconds) : durationLabel;
  const detail = info
    ? [
        formatPreviewDuration(info.duration_seconds),
        formatPreviewResolution(info),
        formatPreviewFps(info),
        formatPreviewAudioLabel(info),
        (asset.rel_path ?? '').trim(),
      ]
    : [];
  const detailTitle = detail.filter(Boolean).join(' · ');
  return { filename, duration, detailTitle };
}


type AssetNameLike = Pick<JsonMediaAsset, 'asset_id' | 'rel_path'>;
type ClipNameLike = Pick<JsonClip, 'clip_id' | 'asset_id'>;
type TrackNameLike = Pick<JsonTrack, 'track_id' | 'kind'>;

export function pathBasename(relPath: string | null | undefined): string {
  const clean = (relPath ?? '').replace(/\\/g, '/');
  return clean.split('/').filter(Boolean).pop()?.trim() ?? '';
}

function uniqueDisplayLabels(entries: Array<{ key: string; base: string }>): Map<string, string> {
  const used = new Set<string>();
  const result = new Map<string, string>();
  for (const { key, base } of entries) {
    let candidate = base;
    let n = 2;
    while (used.has(candidate)) candidate = `${base} (${n++})`;
    used.add(candidate);
    result.set(key, candidate);
  }
  return result;
}

export function buildAssetDisplayNames(assets: readonly AssetNameLike[]): Map<string, string> {
  return uniqueDisplayLabels(
    assets.map((asset, index) => ({
      key: asset.asset_id,
      base: pathBasename(asset.rel_path) || `미디어 ${index + 1}`,
    })),
  );
}

export function buildClipDisplayNames(
  clips: readonly ClipNameLike[],
  assets: readonly AssetNameLike[],
): Map<string, string> {
  const assetNames = buildAssetDisplayNames(assets);
  return uniqueDisplayLabels(
    clips.map((clip, index) => ({
      key: clip.clip_id,
      base: assetNames.get(clip.asset_id) ?? `클립 ${index + 1}`,
    })),
  );
}

export type LabelLanguage = 'ko' | 'en' | 'ja';

const ASSET_ROLE_LABELS: Record<string, Record<LabelLanguage, string>> = {
  master_audio: { ko: '마스터 음원', en: 'Master audio', ja: 'マスター音源' },
  vocal_guide: { ko: '보컬 가이드', en: 'Vocal guide', ja: 'ボーカルガイド' },
  mr_guide: { ko: '반주 가이드', en: 'Instrumental guide', ja: '伴奏ガイド' },
  singer1: { ko: '가수 1', en: 'Singer 1', ja: '歌手1' },
  singer2: { ko: '가수 2', en: 'Singer 2', ja: '歌手2' },
  dance: { ko: '댄스', en: 'Dance', ja: 'ダンス' },
  drama: { ko: '드라마', en: 'Drama', ja: 'ドラマ' },
  dialogue: { ko: '대사', en: 'Dialogue', ja: 'セリフ' },
  sfx: { ko: '효과음', en: 'Sound effect', ja: '効果音' },
  bgm: { ko: '배경음악', en: 'Background music', ja: '背景音楽' },
  reaction: { ko: '리액션', en: 'Reaction', ja: 'リアクション' },
  speaker: { ko: '화자', en: 'Speaker', ja: '話者' },
  other: { ko: '기타', en: 'Other', ja: 'その他' },
};

/** User-facing label for an asset role; never leaks the raw enum value. */
export function assetRoleLabel(role: string | null | undefined, language: LabelLanguage = 'ko'): string {
  const entry = role ? ASSET_ROLE_LABELS[role] : undefined;
  if (entry) return entry[language] ?? entry.ko;
  return language === 'en' ? 'Media' : language === 'ja' ? 'メディア' : '미디어';
}

const MEDIA_KIND_LABELS: Record<string, Record<LabelLanguage, string>> = {
  video: { ko: '영상', en: 'Video', ja: '映像' },
  audio: { ko: '음원', en: 'Audio', ja: '音源' },
  image: { ko: '사진', en: 'Image', ja: '画像' },
  subtitle: { ko: '자막', en: 'Subtitle', ja: '字幕' },
};

/** User-facing label for a media kind; never leaks the raw enum value. */
export function mediaKindLabel(kind: string | null | undefined, language: LabelLanguage = 'ko'): string {
  const entry = kind ? MEDIA_KIND_LABELS[kind] : undefined;
  if (entry) return entry[language] ?? entry.ko;
  return language === 'en' ? 'Media' : language === 'ja' ? 'メディア' : '미디어';
}

const POOL_STATUS_LABELS: Record<string, Record<LabelLanguage, string>> = {
  active_valid: { ko: '사용 가능', en: 'Ready', ja: '使用可能' },
  unusable_quarantined: { ko: '사용 불가', en: 'Unavailable', ja: '使用不可' },
  reserve_unselected: { ko: '예비', en: 'Reserve', ja: '予備' },
  reference_isolated: { ko: '참고용', en: 'Reference only', ja: '参考用' },
};

/** User-facing label for a media-pool status; never leaks the raw enum value. */
export function assetPoolStatusLabel(status: string | null | undefined, language: LabelLanguage = 'ko'): string {
  const entry = status ? POOL_STATUS_LABELS[status] : undefined;
  if (entry) return entry[language] ?? entry.ko;
  return language === 'en' ? 'Media' : language === 'ja' ? 'メディア' : '미디어';
}

export function trackKindDisplayName(kind: string): string {
  switch (kind) {
    case 'video_primary':
      return '비디오';
    case 'video_overlay':
      return '오버레이';
    case 'video':
      return '비디오';
    case 'audio_master':
      return '마스터 오디오';
    case 'audio_vocal_guide':
      return '보컬 가이드';
    case 'audio_mr_guide':
      return 'MR 가이드';
    case 'audio_sfx':
      return '효과음';
    case 'audio_dialogue':
      return '대사';
    case 'audio_bgm':
      return '배경음';
    case 'audio':
      return '오디오';
    case 'subtitle':
      return '자막';
    default:
      return '트랙';
  }
}

export function buildTrackDisplayNames(tracks: readonly TrackNameLike[]): Map<string, string> {
  return uniqueDisplayLabels(
    tracks.map((track, index) => ({
      key: track.track_id,
      base: trackKindDisplayName(track.kind) || `트랙 ${index + 1}`,
    })),
  );
}
