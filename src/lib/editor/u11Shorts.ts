import type {
  JsonClip,
  JsonProject,
  JsonTransform,
  PendingHumanCheckItem,
} from './types';

export const SHORTS_WIDTH = 1080;
export const SHORTS_HEIGHT = 1920;
export const MAX_SHORTS_SUBTITLE_LINES = 3;
export const SHORTS_SAFE_AREA_PCT = {
  left: 6,
  right: 94,
  top: 12,
  bottom: 82,
} as const;

export type UiEncodePreset = 'medium' | 'veryfast' | 'shorts_1080x1920';

export function identityTransform(): JsonTransform {
  return {
    x_micro: 0,
    y_micro: 0,
    scale_x_micro: 1_000_000,
    scale_y_micro: 1_000_000,
    crop: {
      top_micro: 0,
      right_micro: 0,
      bottom_micro: 0,
      left_micro: 0,
    },
    opacity_micro: 1_000_000,
    keyframes: [],
  };
}

/**
 * Computes Fill 9:16 scale factor relative to the Fit-decrease base rect so
 * a 16:9 source (`1920x1080`) fills a 9:16 (`1080x1920`) canvas cleanly (~3.160494x).
 */
export function fill916TransformPreset(
  srcWidth = 1920,
  srcHeight = 1080,
  canvasWidth = SHORTS_WIDTH,
  canvasHeight = SHORTS_HEIGHT,
  xMicro = 0,
  yMicro = 0,
): JsonTransform {
  const fitW = srcWidth * canvasHeight > canvasWidth * srcHeight
    ? canvasWidth
    : Math.max(2, Math.round((canvasHeight * srcWidth) / Math.max(1, srcHeight)));
  const fitH = srcWidth * canvasHeight > canvasWidth * srcHeight
    ? Math.max(2, Math.round((canvasWidth * srcHeight) / Math.max(1, srcWidth)))
    : canvasHeight;
  const scaleRatio = Math.max(canvasWidth / fitW, canvasHeight / fitH);
  const scaleMicro = Math.max(1_000_000, Math.round(scaleRatio * 1_000_000));
  return {
    ...identityTransform(),
    x_micro: Math.round(xMicro),
    y_micro: Math.round(yMicro),
    scale_x_micro: scaleMicro,
    scale_y_micro: scaleMicro,
  };
}

/**
 * Maps UI preset `shorts_1080x1920` cleanly to `medium` accepted by `EncodePreset::parse`,
 * preserving full 1080x1920 sequence dimensions without inventing unsupported server enum strings.
 */
export function resolveExportPresetPayload(preset: UiEncodePreset): 'medium' | 'veryfast' {
  return preset === 'veryfast' ? 'veryfast' : 'medium';
}

export function validateClipAudioMixDraft(params: {
  gainMilliDb: number;
  fadeInFrames: number;
  fadeOutFrames: number;
  clipLengthFrames: number;
}): { ok: true } | { ok: false; reason: string } {
  if (params.gainMilliDb < -60_000 || params.gainMilliDb > 24_000) {
    return { ok: false, reason: '게인은 -60.0dB ~ +24.0dB 범위여야 합니다.' };
  }
  if (params.fadeInFrames < 0 || params.fadeOutFrames < 0) {
    return { ok: false, reason: '페이드 프레임은 0 이상이어야 합니다.' };
  }
  if (params.fadeInFrames + params.fadeOutFrames > params.clipLengthFrames) {
    return { ok: false, reason: '페이드 인+아웃 길이가 클립 길이를 초과합니다.' };
  }
  return { ok: true };
}

export function listEditableShortsAudioClips(project: JsonProject): Array<{
  clip: JsonClip;
  trackKind: string;
}> {
  const trackKindById = new Map<string, string>(
    project.timeline.tracks.map((t) => [t.track_id, t.kind]),
  );
  const allowedKinds = new Set(['audio_dialogue', 'audio_sfx', 'audio_bgm']);
  return project.timeline.clips
    .map((clip) => ({
      clip,
      trackKind: trackKindById.get(clip.track_id) ?? '',
    }))
    .filter((item) => allowedKinds.has(item.trackKind));
}

export interface ShortsWorkspaceSummary {
  isShorts: boolean;
  width: number;
  height: number;
  isVertical916: boolean;
  durationFrames: number;
  dialogueCount: number;
  sfxCount: number;
  bgmCount: number;
  subtitleCount: number;
  guideTrackCount: number;
  exportPreset: UiEncodePreset;
  warnings: string[];
}

/** One-glance state for the vertical Shorts workspace (Astra sequence 05). */
export function summarizeShortsWorkspace(project: JsonProject): ShortsWorkspaceSummary {
  const seq = project.timeline.sequence;
  const kindByTrack = new Map(project.timeline.tracks.map((t) => [t.track_id, t.kind]));
  const countKind = (kind: string) =>
    project.timeline.clips.filter((c) => kindByTrack.get(c.track_id) === kind).length;
  const dialogueCount = countKind('audio_dialogue');
  const sfxCount = countKind('audio_sfx');
  const bgmCount = countKind('audio_bgm');
  const subtitleCount = project.timeline.subtitles.length;
  const guideTrackCount = project.timeline.tracks.filter(
    (t) => t.kind === 'audio_vocal_guide' || t.kind === 'audio_mr_guide',
  ).length;
  const isVertical916 = seq.width > 0 && seq.height > 0 && seq.width * 16 === seq.height * 9;
  const warnings: string[] = [];
  if (seq.kind !== 'shorts') warnings.push('쇼츠 시퀀스가 아닙니다.');
  if (!isVertical916) warnings.push(`세로 9:16이 아닙니다 (${seq.width}×${seq.height}).`);
  if (dialogueCount === 0) warnings.push('대사 클립이 없습니다.');
  if (bgmCount === 0) warnings.push('배경음 클립이 없습니다.');
  if (subtitleCount === 0) warnings.push('자막이 없습니다.');
  return {
    isShorts: seq.kind === 'shorts',
    width: seq.width,
    height: seq.height,
    isVertical916,
    durationFrames: seq.target_duration.num,
    dialogueCount,
    sfxCount,
    bgmCount,
    subtitleCount,
    guideTrackCount,
    exportPreset: 'shorts_1080x1920',
    warnings,
  };
}

export function defaultShortsHumanChecks(): PendingHumanCheckItem[] {
  return [
    {
      id: 'S-01',
      title: '실제 낙원당구장 쇼츠 원본 1개 스튜디오 스테이징 및 9:16 리프레임 시각 구도 확인',
      status: 'PENDING_HUMAN_CHECK',
    },
    {
      id: 'S-02',
      title: '한글 자막 줄바꿈·Safe Area 여백·가독성·IME 입력 실감 확인',
      status: 'PENDING_HUMAN_CHECK',
    },
    {
      id: 'S-03',
      title: '대화/효과음/BGM 다중 트랙 믹싱 밸런스·페이드 청취 및 가이드 미노출 확인',
      status: 'PENDING_HUMAN_CHECK',
    },
    {
      id: 'S-04',
      title: '프리뷰 vs 실렌더 9:16 결과물(SwBitExact/HwDecodeExact) 컷 전환 0f 체감 동기 확인',
      status: 'PENDING_HUMAN_CHECK',
    },
    {
      id: 'S-05',
      title: 'LOCK-05 상대 타이밍 보호 규칙 체감 및 수동 Undo/Redo 복원 확인',
      status: 'PENDING_HUMAN_CHECK',
    },
  ];
}
