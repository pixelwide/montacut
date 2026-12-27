import { makeRationalTime, makeTimeRange } from './timelineMath';
import { pathBasename } from './mediaPreview';
import type {
  JsonClip,
  JsonFps,
  JsonMediaAsset,
  JsonRationalTime,
  JsonTimeRange,
} from './types';

export type SourceEditActionId = 'ACT-14' | 'ACT-15' | 'ACT-16';

export interface SourceEditContext {
  actionId: SourceEditActionId;
  fps: JsonFps;
  assets: JsonMediaAsset[];
  selectedAssetId: string | null;
  inPoint: JsonRationalTime | null;
  outPoint: JsonRationalTime | null;
  playheadFrame: number;
  selectedTrackId: string | null;
  selectedClipIds: string[];
  clips: JsonClip[];
  /** Explicit source In/Out frames from the media bin; null = session/whole-asset fallback. */
  sourceRangeFrames?: { start: number; end: number } | null;
  newClipIdSuffix: string;
}

export interface InsertRangeIntent {
  InsertRange: {
    track_id: string;
    at_time: JsonRationalTime;
    asset_id: string;
    src_range: JsonTimeRange;
    new_clip_id: string;
    role_hint: string | null;
    ripple_override: null;
  };
}

export interface OverwriteRangeIntent {
  OverwriteRange: {
    track_id: string;
    tl_range: JsonTimeRange;
    asset_id: string;
    src_range: JsonTimeRange;
    new_clip_id: string;
    role_hint: string | null;
  };
}

export interface ReplaceSelectedSameLengthIntent {
  ReplaceSelectedSameLength: {
    target_clip_id: string;
    new_clip_id: string;
    new_asset_id: string;
    new_src_range: JsonTimeRange;
    new_speed: null;
    speed_approved: false;
    new_audio_muted: null;
  };
}

export type SourceEditIntent =
  | InsertRangeIntent
  | OverwriteRangeIntent
  | ReplaceSelectedSameLengthIntent;

export type SourceEditFailureReason =
  | 'no_source_asset'
  | 'no_target_clip'
  | 'unknown_source_length'
  | 'unknown_target_length'
  | 'invalid_source_range'
  | 'source_range_too_short';

export type SourceEditBuildResult =
  | {
      ok: true;
      intent: SourceEditIntent;
      sourceRangeFrames: { start: number; end: number };
    }
  | {
      ok: false;
      reason: SourceEditFailureReason;
      message: string;
    };

const DEFAULT_TRACK_ID = 'trk_v1';

/**
 * Converts a project/asset rational time to whole frames at the sequence fps.
 * RationalTime is `num * rate_den / timebase` seconds, so audio assets with a
 * 48kHz timebase and video assets with a 30fps timebase both resolve correctly.
 */
export function rationalTimeToFrame(t: JsonRationalTime, fps: JsonFps): number | null {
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

function clipDurationFrames(clip: JsonClip, fps: JsonFps): number | null {
  const start = rationalTimeToFrame(clip.tl_range.start, fps);
  const end = rationalTimeToFrame(clip.tl_range.end, fps);
  if (start === null || end === null || end <= start) return null;
  return end - start;
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    [x, y] = [y, x % y];
  }
  return Math.max(1, x);
}

/**
 * Smallest positive whole sequence-frame step whose duration is also an exact
 * integer on the asset's native timebase. A 24fps source in a 30fps sequence
 * shares a 1/6s grid (5 sequence frames = 4 source frames); using any other
 * split/insert length produces an OFF_GRID src_range that the IR rejects.
 */
export function assetSourceFrameStep(asset: JsonMediaAsset, fps: JsonFps): number {
  const tb = asset.duration.timebase;
  const rateDen = asset.duration.rate_den;
  if (!Number.isFinite(tb) || !Number.isFinite(rateDen) || tb <= 0 || rateDen <= 0) return 1;
  const seqNumerator = fps.num * rateDen;
  const seqDenominator = fps.den * tb;
  if (!Number.isFinite(seqNumerator) || !Number.isFinite(seqDenominator) || seqDenominator <= 0) {
    return 1;
  }
  return Math.max(1, Math.round(seqNumerator / gcdInt(seqNumerator, seqDenominator)));
}

function rationalTimeToFrameFloor(t: JsonRationalTime, fps: JsonFps): number | null {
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

/** Largest whole sequence-frame duration that fits the asset and its source grid. */
export function assetDurationFrames(asset: JsonMediaAsset, fps: JsonFps): number | null {
  const raw = rationalTimeToFrameFloor(asset.duration, fps);
  if (raw === null || raw <= 0) return null;
  const step = assetSourceFrameStep(asset, fps);
  const snapped = Math.floor(raw / step) * step;
  return snapped > 0 ? snapped : raw;
}

/** Clamps/snaps a media-bin source range to the asset's exact source/timeline grid. */
export function normalizeSourceRangeToAssetGrid(
  startFrame: number,
  endFrame: number,
  asset: JsonMediaAsset,
  fps: JsonFps
): { start: number; end: number } | null {
  const assetFrames = assetDurationFrames(asset, fps);
  if (assetFrames === null) return null;
  const step = assetSourceFrameStep(asset, fps);
  const clamp = (v: number) => Math.max(0, Math.min(assetFrames, Number.isFinite(v) ? Math.trunc(v) : 0));
  let start = Math.floor(clamp(startFrame) / step) * step;
  let end = Math.floor(clamp(endFrame) / step) * step;
  if (end <= start) {
    const next = Math.min(assetFrames, start + step);
    if (next <= start) {
      start = Math.max(0, assetFrames - step);
      end = assetFrames;
    } else {
      end = next;
    }
  }
  if (end <= start) return null;
  return { start, end };
}

function resolveRoleHint(asset: JsonMediaAsset): string | null {
  const role = asset.role?.trim();
  return role ? role : null;
}

function resolveSourceRangeFrames(params: {
  asset: JsonMediaAsset;
  fps: JsonFps;
  inPoint: JsonRationalTime | null;
  outPoint: JsonRationalTime | null;
  clips: JsonClip[];
  selectedClipIds: string[];
}): { start: number; end: number; bounded: boolean } | null {
  const assetFrames = assetDurationFrames(params.asset, params.fps);

  if (params.inPoint && params.outPoint) {
    const start = rationalTimeToFrame(params.inPoint, params.fps);
    const end = rationalTimeToFrame(params.outPoint, params.fps);
    const withinAsset = assetFrames === null || (end !== null && end <= assetFrames);
    if (start !== null && end !== null && start >= 0 && end > start && withinAsset) {
      return { start, end, bounded: false };
    }
  }

  if (assetFrames !== null) {
    return { start: 0, end: assetFrames, bounded: false };
  }

  // Asset duration is unknown: fall back to the selected clip length.
  for (const clipId of params.selectedClipIds) {
    const clip = params.clips.find((c) => c.clip_id === clipId);
    if (!clip) continue;
    const duration = clipDurationFrames(clip, params.fps);
    if (duration !== null && duration > 0) {
      return { start: 0, end: duration, bounded: false };
    }
  }
  return null;
}

/**
 * Pure builder for ACT-14/15/16 KeyboardIntent payloads.
 *
 * Source range rule: use session in_point/out_point when both are present and
 * valid (non-empty and within the asset duration), otherwise use the whole
 * asset. If the asset duration cannot be determined, use the selected clip
 * length; if that is also unavailable, return a user-facing failure.
 */
export function buildSourceEditIntent(ctx: SourceEditContext): SourceEditBuildResult {
  const asset = ctx.assets.find((a) => a.asset_id === ctx.selectedAssetId) ?? null;
  if (!asset) {
    return {
      ok: false,
      reason: 'no_source_asset',
      message: '소스 에셋을 먼저 선택하세요 (상단 툴바 소스 선택)',
    };
  }

  let targetClip: JsonClip | null = null;
  let targetDurationFrames: number | null = null;
  if (ctx.actionId === 'ACT-16') {
    const targetId = ctx.selectedClipIds[0];
    targetClip = targetId ? ctx.clips.find((c) => c.clip_id === targetId) ?? null : null;
    if (!targetClip) {
      return {
        ok: false,
        reason: 'no_target_clip',
        message: '동일길이 교체: 대상 클립을 먼저 선택하세요',
      };
    }
    targetDurationFrames = clipDurationFrames(targetClip, ctx.fps);
    if (targetDurationFrames === null || targetDurationFrames <= 0) {
      return {
        ok: false,
        reason: 'unknown_target_length',
        message: '동일길이 교체: 대상 클립 길이를 알 수 없습니다',
      };
    }
  }

  let sourceRange: { start: number; end: number; bounded: boolean } | null;
  if (ctx.sourceRangeFrames) {
    const { start, end } = ctx.sourceRangeFrames;
    const assetFrames = assetDurationFrames(asset, ctx.fps);
    const valid =
      Number.isInteger(start) &&
      Number.isInteger(end) &&
      start >= 0 &&
      end > start &&
      (assetFrames === null || end <= assetFrames);
    if (!valid) {
      return {
        ok: false,
        reason: 'invalid_source_range',
        message: `소스 범위가 올바르지 않습니다 (In ${start}f · Out ${end}f${assetFrames !== null ? ` · 소재 길이 ${assetFrames}f` : ''}). In < Out 이고 소재 길이 안에 있어야 합니다`,
      };
    }
    const normalized = normalizeSourceRangeToAssetGrid(start, end, asset, ctx.fps);
    if (!normalized) {
      return {
        ok: false,
        reason: 'invalid_source_range',
        message: `소스 범위를 소재 프레임 격자에 맞출 수 없습니다 (In ${start}f · Out ${end}f)`,
      };
    }
    sourceRange = { ...normalized, bounded: true };
  } else {
    sourceRange = resolveSourceRangeFrames({
      asset,
      fps: ctx.fps,
      inPoint: ctx.inPoint,
      outPoint: ctx.outPoint,
      clips: ctx.clips,
      selectedClipIds: ctx.selectedClipIds,
    });
  }
  if (!sourceRange) {
    return {
      ok: false,
      reason: 'unknown_source_length',
      message: `소스 에셋 ${pathBasename(asset.rel_path) || '선택한 소스'}의 길이를 알 수 없습니다 (In/Out 구간을 지정하거나 클립을 선택하세요)`,
    };
  }

  const trackId = ctx.selectedTrackId ?? DEFAULT_TRACK_ID;
  const roleHint = resolveRoleHint(asset);
  const suffix = ctx.newClipIdSuffix;

  if (ctx.actionId === 'ACT-14') {
    const intent: InsertRangeIntent = {
      InsertRange: {
        track_id: trackId,
        at_time: makeRationalTime(ctx.playheadFrame, ctx.fps),
        asset_id: asset.asset_id,
        src_range: makeTimeRange(sourceRange.start, sourceRange.end, ctx.fps),
        new_clip_id: `clp_ins_${suffix}`,
        role_hint: roleHint,
        ripple_override: null,
      },
    };
    return { ok: true, intent, sourceRangeFrames: sourceRange };
  }

  if (ctx.actionId === 'ACT-15') {
    const durationFrames = sourceRange.end - sourceRange.start;
    const intent: OverwriteRangeIntent = {
      OverwriteRange: {
        track_id: trackId,
        tl_range: makeTimeRange(
          ctx.playheadFrame,
          ctx.playheadFrame + durationFrames,
          ctx.fps
        ),
        asset_id: asset.asset_id,
        src_range: makeTimeRange(sourceRange.start, sourceRange.end, ctx.fps),
        new_clip_id: `clp_ovw_${suffix}`,
        role_hint: roleHint,
      },
    };
    return { ok: true, intent, sourceRangeFrames: sourceRange };
  }

  // A media-bin designated range is a hard boundary for replace: never read
  // past Out. Session In/Out keeps its start-point semantics for replace.
  if (
    ctx.actionId === 'ACT-16' &&
    sourceRange.bounded &&
    sourceRange.end - sourceRange.start < (targetDurationFrames as number)
  ) {
    return {
      ok: false,
      reason: 'source_range_too_short',
      message: `동일길이 교체: 지정한 소스 범위 ${sourceRange.end - sourceRange.start}f가 대상 클립 ${targetDurationFrames}f보다 짧습니다. Out을 늘리거나 범위를 다시 지정하세요`,
    };
  }

  // ACT-16: replace the selected clip with the same timeline length from the
  // source range start, without speed change or audio-mute override.
  const newSrcStart = sourceRange.start;
  const newSrcEnd = newSrcStart + (targetDurationFrames as number);
  const intent: ReplaceSelectedSameLengthIntent = {
    ReplaceSelectedSameLength: {
      target_clip_id: (targetClip as JsonClip).clip_id,
      new_clip_id: `clp_rep_${suffix}`,
      new_asset_id: asset.asset_id,
      new_src_range: makeTimeRange(newSrcStart, newSrcEnd, ctx.fps),
      new_speed: null,
      speed_approved: false,
      new_audio_muted: null,
    },
  };
  return {
    ok: true,
    intent,
    sourceRangeFrames: { start: newSrcStart, end: newSrcEnd },
  };
}
