/**
 * External file drag-and-drop planning (DOM-free, deterministic).
 *
 * The same functions back the editor drop handler and the AI/API recipe path.
 * Asset registration itself reuses the existing ingest command path, and clip
 * placement emits the existing `DropAssetOverwrite` pointer intent.
 */

export type ExternalMediaKind = 'video' | 'audio' | 'image';

export interface ExternalDropTarget {
  kind: 'media-bin' | 'timeline' | 'other';
  trackId?: string | null;
  trackKind?: string | null;
}

export interface ExternalDropTargetHit {
  mediaBin?: boolean;
  trackId?: string | null;
  trackKind?: string | null;
  inTimeline?: boolean;
}

/**
 * Maps a DOM hit-test result to a drop target. Any point inside the timeline
 * panel (including empty space below the last track row or the ruler) is a
 * timeline drop; a missing track id falls back to the first compatible track.
 */
export function resolveExternalDropTarget(hit: ExternalDropTargetHit): ExternalDropTarget {
  if (hit.mediaBin) return { kind: 'media-bin' };
  if (hit.trackId) {
    return {
      kind: 'timeline',
      trackId: hit.trackId,
      trackKind: hit.trackKind ?? null,
    };
  }
  if (hit.inTimeline) return { kind: 'timeline', trackId: null, trackKind: null };
  return { kind: 'other' };
}

export interface ExternalFileAccepted {
  path: string;
  name: string;
  extension: string;
  mediaKind: ExternalMediaKind;
}

export interface ExternalFileRejected {
  path: string;
  name: string;
  extension: string | null;
  reason: string;
}

export interface ExternalDropClassification {
  accepted: ExternalFileAccepted[];
  rejected: ExternalFileRejected[];
}

export interface RationalLike {
  num: number;
  timebase: number;
  rate_den: number;
}

export interface FpsLike {
  num: number;
  den: number;
}

export interface TimeRangeLike {
  start: RationalLike;
  end: RationalLike;
}

export interface ExternalDropTrackLike {
  track_id: string;
  kind: string;
  order: number;
}

export interface ExternalDropClipLike {
  clip_id: string;
  track_id: string;
  tl_range: TimeRangeLike;
}

export interface ExternalDropProjectLike {
  timeline: {
    sequence: { fps: FpsLike };
    tracks: ExternalDropTrackLike[];
    clips?: ExternalDropClipLike[];
    markers?: {
      beats?: Array<{ beat_id: string; time: RationalLike }>;
      vocal_sync_anchors?: Array<{ anchor_id: string; song_time: RationalLike }>;
      reversal_points?: Array<{ point_id: string; first_frame_time: RationalLike }>;
    };
  };
}

export interface ExternalDropAssetLike {
  asset_id: string;
  media_kind: string;
  role: string;
  duration: RationalLike;
}

export interface SnapTargetLike {
  target_id: string;
  time: RationalLike;
}

export interface DropAssetOverwriteIntent {
  DropAssetOverwrite: {
    track_id: string;
    target_time: RationalLike;
    duration: RationalLike;
    asset_id: string;
    src_range: TimeRangeLike;
    new_clip_id: string;
    role_hint: string | null;
    snap_targets: SnapTargetLike[];
  };
}

export interface ExternalDropPlacementPlan {
  placements: DropAssetOverwriteIntent[];
  skipped: ExternalFileRejected[];
}

export interface ExternalDropPlacementParams {
  assets: ExternalDropAssetLike[];
  target: ExternalDropTarget;
  project: ExternalDropProjectLike;
  fps?: FpsLike;
  playheadFrame?: number;
  pxPerSec: number;
  scrollPx: number;
  timelineLeftPx: number;
  dropClientX: number;
  trackHeaderWidthPx?: number;
  snapTargets?: SnapTargetLike[];
  snapEnabled?: boolean;
  snapToleranceFrames?: number;
  newClipIdSuffix?: string;
}

export interface ExternalDropNoticeInput {
  importedCount: number;
  placedCount: number;
  rejected: Array<{ name?: string; path?: string; reason: string }>;
  skipped?: Array<{ name?: string; path?: string; reason: string }>;
}

export const SUPPORTED_MEDIA_EXTENSIONS: Readonly<Record<string, ExternalMediaKind>> = Object.freeze({
  mp4: 'video',
  mov: 'video',
  mkv: 'video',
  webm: 'video',
  avi: 'video',
  m4v: 'video',
  mpg: 'video',
  mpeg: 'video',
  ts: 'video',
  mp3: 'audio',
  wav: 'audio',
  m4a: 'audio',
  aac: 'audio',
  flac: 'audio',
  ogg: 'audio',
  opus: 'audio',
  wma: 'audio',
  aiff: 'audio',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  gif: 'image',
  bmp: 'image',
  tiff: 'image',
  tif: 'image',
  heic: 'image',
  svg: 'image',
  avif: 'image',
});

export const EXTERNAL_DROP_SUPPORTED_LABEL = '영상·오디오·이미지';

function baseNameOfPath(path: string): string {
  const normalized = String(path ?? '').replace(/\\/g, '/').replace(/\/+$/g, '');
  const idx = normalized.lastIndexOf('/');
  const name = idx >= 0 ? normalized.slice(idx + 1) : normalized;
  return name || String(path ?? '');
}

/** Lower-cased extension without the dot, or null when absent. */
export function extensionOfPath(path: string): string | null {
  const name = baseNameOfPath(path);
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  return ext || null;
}

export function mediaKindForExtension(extension: string | null): ExternalMediaKind | null {
  if (!extension) return null;
  return SUPPORTED_MEDIA_EXTENSIONS[extension.toLowerCase()] ?? null;
}

export function mediaKindForPath(path: string): ExternalMediaKind | null {
  return mediaKindForExtension(extensionOfPath(path));
}

export function unsupportedReason(extension: string | null): string {
  const suffix = extension ? `.${extension}` : '확장자 없음';
  return `지원하지 않는 파일 형식(${suffix}) — ${EXTERNAL_DROP_SUPPORTED_LABEL} 파일만 가져올 수 있습니다`;
}

/**
 * Splits dropped paths into supported media files and rejected files with a
 * user-visible reason. Unsupported files are never silently discarded.
 */
export function classifyExternalDropFiles(paths: string[]): ExternalDropClassification {
  const accepted: ExternalFileAccepted[] = [];
  const rejected: ExternalFileRejected[] = [];
  for (const raw of paths ?? []) {
    const path = String(raw ?? '').trim();
    const name = baseNameOfPath(path);
    const extension = extensionOfPath(path);
    const mediaKind = mediaKindForExtension(extension);
    if (!path || !extension || !mediaKind) {
      rejected.push({
        path,
        name: name || path,
        extension,
        reason: unsupportedReason(extension),
      });
      continue;
    }
    accepted.push({ path, name, extension, mediaKind });
  }
  return { accepted, rejected };
}

export function fpsToFloat(fps: FpsLike): number {
  return Math.max(1, fps.num / Math.max(1, fps.den));
}

export function rationalTimeToFrames(t: RationalLike, fps: FpsLike): number | null {
  if (
    !Number.isFinite(t.num) ||
    !Number.isFinite(t.timebase) ||
    !Number.isFinite(t.rate_den) ||
    t.timebase <= 0 ||
    t.rate_den <= 0 ||
    fps.num <= 0 ||
    fps.den <= 0
  ) {
    return null;
  }
  const frames = (t.num * t.rate_den * fps.num) / (t.timebase * fps.den);
  if (!Number.isFinite(frames)) return null;
  return Math.round(frames);
}

/**
 * Converts a duration to whole frames using floor, matching the engine's
 * `floor_to_frame(asset.duration)`. Rounding up would request one frame past
 * the asset's available length (e.g. 3.6f -> 4f when only 3f exist) and the
 * engine rejects the drop with CONFLICT_SOURCE_SHORTAGE.
 */
export function rationalTimeToFramesFloor(t: RationalLike, fps: FpsLike): number | null {
  if (
    !Number.isFinite(t.num) ||
    !Number.isFinite(t.timebase) ||
    !Number.isFinite(t.rate_den) ||
    t.timebase <= 0 ||
    t.rate_den <= 0 ||
    fps.num <= 0 ||
    fps.den <= 0
  ) {
    return null;
  }
  const frames = (t.num * t.rate_den * fps.num) / (t.timebase * fps.den);
  if (!Number.isFinite(frames)) return null;
  return Math.max(0, Math.floor(frames + 1e-9));
}


function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    [x, y] = [y, x % y];
  }
  return Math.max(1, x);
}

/** Largest whole sequence-frame duration that fits the asset on the shared source grid. */
function externalAssetDurationFrames(asset: ExternalDropAssetLike, fps: FpsLike): number | null {
  const raw = rationalTimeToFramesFloor(asset.duration, fps);
  if (raw === null || raw <= 0) return null;
  const tb = asset.duration.timebase;
  const rateDen = asset.duration.rate_den;
  if (!Number.isFinite(tb) || !Number.isFinite(rateDen) || tb <= 0 || rateDen <= 0) return raw;
  const seqNum = fps.num * rateDen;
  const seqDen = fps.den * tb;
  if (!Number.isFinite(seqNum) || !Number.isFinite(seqDen) || seqDen <= 0) return raw;
  const step = Math.max(1, Math.round(seqNum / gcdInt(seqNum, seqDen)));
  const snapped = Math.floor(raw / step) * step;
  return snapped > 0 ? snapped : raw;
}

export function framesToRationalTime(frame: number, fps: FpsLike): RationalLike {
  return {
    num: Math.round(frame),
    timebase: fps.num,
    rate_den: fps.den,
  };
}

export function framesToTimeRange(startFrame: number, endFrame: number, fps: FpsLike): TimeRangeLike {
  return {
    start: framesToRationalTime(startFrame, fps),
    end: framesToRationalTime(endFrame, fps),
  };
}

/** Same coordinate rule as TimelineDom `xToFrame` with the 190px track header offset. */
export function computeTimelineDropFrame(params: {
  dropClientX: number;
  timelineLeftPx: number;
  trackHeaderWidthPx?: number;
  pxPerSec: number;
  fps: FpsLike;
  scrollPx: number;
}): number {
  const header = params.trackHeaderWidthPx ?? 190;
  const relX = params.dropClientX - params.timelineLeftPx - header;
  const frames = ((relX + params.scrollPx) / Math.max(1e-3, params.pxPerSec)) * fpsToFloat(params.fps);
  return Math.max(0, Math.round(frames));
}

export function collectDropSnapTargets(
  project: ExternalDropProjectLike,
  playheadFrame: number,
  fps: FpsLike
): SnapTargetLike[] {
  const targets: SnapTargetLike[] = [
    { target_id: 'playhead', time: framesToRationalTime(playheadFrame, fps) },
  ];
  for (const clip of project.timeline.clips ?? []) {
    targets.push({ target_id: `${clip.clip_id}:start`, time: clip.tl_range.start });
    targets.push({ target_id: `${clip.clip_id}:end`, time: clip.tl_range.end });
  }
  const markers = project.timeline.markers;
  for (const b of markers?.beats ?? []) {
    targets.push({ target_id: `beat:${b.beat_id}`, time: b.time });
  }
  for (const a of markers?.vocal_sync_anchors ?? []) {
    targets.push({ target_id: `anchor:${a.anchor_id}`, time: a.song_time });
  }
  for (const r of markers?.reversal_points ?? []) {
    targets.push({ target_id: `rev:${r.point_id}`, time: r.first_frame_time });
  }
  return targets;
}

/** Deterministic snap matching Rust `snap_pointer_time` tie-break rules. */
export function snapDropFrame(
  rawFrame: number,
  targets: SnapTargetLike[],
  toleranceFrames: number,
  enabled: boolean
): number {
  if (!enabled || targets.length === 0 || toleranceFrames <= 0) return rawFrame;
  let best: { dist: number; frame: number; targetId: string } | null = null;
  for (const t of targets) {
    const tf = t.time.num;
    const dist = Math.abs(tf - rawFrame);
    if (dist > toleranceFrames) continue;
    if (
      !best ||
      dist < best.dist ||
      (dist === best.dist &&
        (tf < best.frame || (tf === best.frame && t.target_id < best.targetId)))
    ) {
      best = { dist, frame: tf, targetId: t.target_id };
    }
  }
  return best ? best.frame : rawFrame;
}

/** Every non-subtitle track is a combined video+audio track. */
export function trackKindSupportsMedia(trackKind: string, _mediaKind: ExternalMediaKind): boolean {
  return trackKind !== 'subtitle';
}

export function isGuideAudioRole(role: string | null | undefined): boolean {
  return role === 'vocal_guide' || role === 'mr_guide';
}

/**
 * Prefers the track under the pointer when compatible. Otherwise falls back to
 * the matching guide track for guide-role assets, then the first compatible
 * non-guide track in timeline order.
 */
export function resolveCompatibleTrackId(
  project: ExternalDropProjectLike,
  targetTrackId: string | null | undefined,
  mediaKind: ExternalMediaKind,
  role?: string | null
): string | null {
  const tracks = [...project.timeline.tracks].sort((a, b) => a.order - b.order);
  if (targetTrackId) {
    const target = tracks.find((t) => t.track_id === targetTrackId);
    if (target && trackKindSupportsMedia(target.kind, mediaKind)) {
      // Guide-role audio keeps its dedicated guide track preference.
      if (mediaKind === 'audio' && isGuideAudioRole(role) && !target.kind.includes('guide')) {
        const exactKind = role === 'mr_guide' ? 'audio_mr_guide' : 'audio_vocal_guide';
        const exact = tracks.find((t) => t.kind === exactKind);
        if (exact) return exact.track_id;
      }
      return target.track_id;
    }
  }
  const compatible = tracks.filter((t) => trackKindSupportsMedia(t.kind, mediaKind));
  if (compatible.length === 0) return null;
  if (mediaKind === 'audio') {
    if (isGuideAudioRole(role)) {
      const exactKind = role === 'mr_guide' ? 'audio_mr_guide' : 'audio_vocal_guide';
      const exact = compatible.find((t) => t.kind === exactKind);
      if (exact) return exact.track_id;
      const anyGuide = compatible.find((t) => t.kind.includes('guide'));
      if (anyGuide) return anyGuide.track_id;
    }
    const nonGuideAudio = compatible.find(
      (t) => t.kind.startsWith('audio') && !t.kind.includes('guide')
    );
    if (nonGuideAudio) return nonGuideAudio.track_id;
  }
  if (mediaKind === 'video' || mediaKind === 'image') {
    const visual = compatible.find((t) => t.kind.startsWith('video'));
    if (visual) return visual.track_id;
  }
  return compatible[0].track_id;
}

/**
 * Builds existing `DropAssetOverwrite` pointer intents for imported assets when
 * the drop landed on a timeline track. Multiple files on one track are placed
 * sequentially from the drop frame. Drops outside the timeline only register
 * assets in the media pool.
 */
export function buildExternalDropPlacements(
  params: ExternalDropPlacementParams
): ExternalDropPlacementPlan {
  const placements: DropAssetOverwriteIntent[] = [];
  const skipped: ExternalFileRejected[] = [];
  if (params.target.kind !== 'timeline') return { placements, skipped };

  const fps = params.fps ?? params.project.timeline.sequence.fps;
  const rawFrame = computeTimelineDropFrame({
    dropClientX: params.dropClientX,
    timelineLeftPx: params.timelineLeftPx,
    trackHeaderWidthPx: params.trackHeaderWidthPx,
    pxPerSec: params.pxPerSec,
    fps,
    scrollPx: params.scrollPx,
  });
  const snapTargets =
    params.snapTargets ??
    collectDropSnapTargets(params.project, params.playheadFrame ?? 0, fps);
  const startFrame = snapDropFrame(
    rawFrame,
    snapTargets,
    params.snapToleranceFrames ?? 0,
    params.snapEnabled ?? false
  );
  const suffix = params.newClipIdSuffix ?? 'external';
  const cursorByTrack = new Map<string, number>();

  params.assets.forEach((asset, index) => {
    const mediaKind = asset.media_kind as ExternalMediaKind;
    if (mediaKind !== 'video' && mediaKind !== 'audio' && mediaKind !== 'image') {
      skipped.push({
        path: asset.asset_id,
        name: asset.asset_id,
        extension: null,
        reason: `지원하지 않는 미디어 종류(${asset.media_kind})`,
      });
      return;
    }
    const trackId = resolveCompatibleTrackId(
      params.project,
      params.target.trackId,
      mediaKind,
      asset.role
    );
    if (!trackId) {
      skipped.push({
        path: asset.asset_id,
        name: asset.asset_id,
        extension: null,
        reason: `배치할 ${mediaKind} 트랙이 없습니다`,
      });
      return;
    }
    // Snap cross-fps asset durations to the shared source/sequence frame grid
    // (24fps 159f in a 30fps sequence -> 195f, not 198f) so the persisted
    // src_range stays exactly representable and save/reopen does not reject OFF_GRID.
    const durFrames = Math.max(
      1,
      externalAssetDurationFrames(asset, fps) ?? rationalTimeToFramesFloor(asset.duration, fps) ?? 1
    );
    const start = cursorByTrack.get(trackId) ?? startFrame;
    cursorByTrack.set(trackId, start + durFrames);
    placements.push({
      DropAssetOverwrite: {
        track_id: trackId,
        target_time: framesToRationalTime(start, fps),
        duration: framesToRationalTime(durFrames, fps),
        asset_id: asset.asset_id,
        src_range: framesToTimeRange(0, durFrames, fps),
        new_clip_id: `clp_drop_${suffix}_${index}`,
        role_hint: asset.role || null,
        snap_targets: snapTargets,
      },
    });
  });

  return { placements, skipped };
}

/** User-facing status line; always includes rejected/skipped reasons. */
export function buildExternalDropNotice(input: ExternalDropNoticeInput): string {
  const parts: string[] = [];
  if (input.importedCount > 0) {
    parts.push(`외부 파일 ${input.importedCount}개를 미디어 풀에 등록`);
  }
  if (input.placedCount > 0) {
    parts.push(`타임라인에 ${input.placedCount}개 배치`);
  }
  const rejected = input.rejected ?? [];
  if (rejected.length > 0) {
    const details = rejected
      .map((r) => `${r.name ?? r.path ?? '파일'}: ${r.reason}`)
      .join(' / ');
    parts.push(`제외 ${rejected.length}개 — ${details}`);
  }
  const skipped = input.skipped ?? [];
  if (skipped.length > 0) {
    const details = skipped
      .map((r) => `${r.name ?? r.path ?? '파일'}: ${r.reason}`)
      .join(' / ');
    parts.push(`배치 제외 ${skipped.length}개 — ${details}`);
  }
  if (parts.length === 0) return '가져올 외부 파일이 없습니다.';
  return parts.join(' · ');
}

export interface ExternalDropRecipeInput {
  paths: string[];
  target?: ExternalDropTarget;
  assets?: ExternalDropAssetLike[];
  project?: ExternalDropProjectLike;
  fps?: FpsLike;
  playheadFrame?: number;
  pxPerSec?: number;
  scrollPx?: number;
  timelineLeftPx?: number;
  dropClientX?: number;
  trackHeaderWidthPx?: number;
  snapTargets?: SnapTargetLike[];
  snapEnabled?: boolean;
  snapToleranceFrames?: number;
  newClipIdSuffix?: string;
}

export interface ExternalDropRecipe {
  kind: 'external-drop';
  version: 1;
  import: { paths: string[] };
  accepted: ExternalFileAccepted[];
  rejected: ExternalFileRejected[];
  placements: DropAssetOverwriteIntent[];
  skipped: ExternalFileRejected[];
}

/**
 * AI/API recipe: deterministic JSON description of the same drop import and
 * existing `DropAssetOverwrite` placement path used by the UI.
 */
export function buildExternalDropRecipe(input: ExternalDropRecipeInput): ExternalDropRecipe {
  const classification = classifyExternalDropFiles(input.paths ?? []);
  let placements: DropAssetOverwriteIntent[] = [];
  let skipped: ExternalFileRejected[] = [];
  if (
    input.target &&
    input.target.kind === 'timeline' &&
    input.project &&
    input.assets &&
    input.assets.length > 0 &&
    Number.isFinite(input.pxPerSec) &&
    Number.isFinite(input.scrollPx) &&
    Number.isFinite(input.timelineLeftPx) &&
    Number.isFinite(input.dropClientX)
  ) {
    const plan = buildExternalDropPlacements({
      assets: input.assets,
      target: input.target,
      project: input.project,
      fps: input.fps,
      playheadFrame: input.playheadFrame,
      pxPerSec: input.pxPerSec as number,
      scrollPx: input.scrollPx as number,
      timelineLeftPx: input.timelineLeftPx as number,
      dropClientX: input.dropClientX as number,
      trackHeaderWidthPx: input.trackHeaderWidthPx,
      snapTargets: input.snapTargets,
      snapEnabled: input.snapEnabled,
      snapToleranceFrames: input.snapToleranceFrames,
      newClipIdSuffix: input.newClipIdSuffix ?? 'recipe',
    });
    placements = plan.placements;
    skipped = plan.skipped;
  }
  return {
    kind: 'external-drop',
    version: 1,
    import: { paths: classification.accepted.map((f) => f.path) },
    accepted: classification.accepted,
    rejected: classification.rejected,
    placements,
    skipped,
  };
}
