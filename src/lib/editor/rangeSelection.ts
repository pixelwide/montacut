import type { JsonClip, JsonFps, JsonRationalTime, JsonTimeRange, SessionViewState } from './types';
import { fpsToFloat, makeRationalTime, makeTimeRange } from './timelineMath';

/** Half-open timeline range in integer frames: [startFrame, endFrame). */
export interface RangeFrames {
  startFrame: number;
  endFrame: number;
}

export interface RangeNudgeOptions {
  totalFrames: number;
  shiftKey?: boolean;
  altKey?: boolean;
}

export interface RangeClipboardItem {
  asset_id: string;
  track_id: string;
  role_hint: string | null;
  src_range: JsonTimeRange;
  tl_duration: JsonRationalTime;
  relative_offset: JsonRationalTime;
  speed: { num: number; den: number };
  audio_gain_milli_db: number;
  audio_muted: boolean;
  opacity_micro: number;
}

export interface RangeEditOperation {
  op: 'split' | 'delete' | 'copy' | 'paste' | 'batch' | 'export';
  [key: string]: unknown;
}

export interface RangeEditRecipe {
  range: { start_frame: number; end_frame: number };
  operations: RangeEditOperation[];
  clipboard?: RangeClipboardItem[];
  paste_at_frame?: number;
  target_track_id?: string;
}

export function clampFrame(frame: number, totalFrames: number): number {
  const total = Math.max(1, Math.round(totalFrames));
  if (!Number.isFinite(frame)) return 0;
  return Math.max(0, Math.min(total, Math.round(frame)));
}

export function normalizeRange(
  startFrame: number,
  endFrame: number,
  totalFrames: number
): RangeFrames | null {
  const a = clampFrame(Math.min(startFrame, endFrame), totalFrames);
  const b = clampFrame(Math.max(startFrame, endFrame), totalFrames);
  if (b <= a) return null;
  return { startFrame: a, endFrame: b };
}

/** Resolves a pointer drag on the track area into a normalized frame range. */
export function resolveRangeDrag(params: {
  anchorFrame: number;
  currentFrame: number;
  totalFrames: number;
  minFrames?: number;
}): RangeFrames | null {
  const total = Math.max(1, Math.round(params.totalFrames));
  const minFrames = Math.max(1, Math.round(params.minFrames ?? 1));
  const a = clampFrame(params.anchorFrame, total);
  const b = clampFrame(params.currentFrame, total);
  let s = Math.min(a, b);
  let e = Math.max(a, b);
  if (e - s < minFrames) {
    e = Math.min(total, s + minFrames);
    if (e - s < minFrames) s = Math.max(0, e - minFrames);
  }
  return e > s ? { startFrame: s, endFrame: e } : null;
}

/** Reads the active range from session view state (explicit range wins, then I/O). */
export function rangeFromViewState(view: Partial<SessionViewState> | null | undefined): RangeFrames | null {
  if (!view) return null;
  if (view.range_selection && view.range_selection.start && view.range_selection.end) {
    const s = Math.round(view.range_selection.start.num);
    const e = Math.round(view.range_selection.end.num);
    if (e > s) return { startFrame: s, endFrame: e };
  }
  if (view.in_point && view.out_point) {
    const s = Math.round(view.in_point.num);
    const e = Math.round(view.out_point.num);
    if (e > s) return { startFrame: s, endFrame: e };
  }
  return null;
}

export function rangeDuration(range: RangeFrames | null): number {
  return range ? Math.max(0, range.endFrame - range.startFrame) : 0;
}

export function rangeIntersectsClip(range: RangeFrames, clip: Pick<JsonClip, 'tl_range'>): boolean {
  return clip.tl_range.start.num < range.endFrame && clip.tl_range.end.num > range.startFrame;
}

export function clipsIntersectingRange<T extends Pick<JsonClip, 'clip_id' | 'track_id' | 'tl_range'>>(
  clips: readonly T[],
  range: RangeFrames
): T[] {
  return clips
    .filter((c) => rangeIntersectsClip(range, c))
    .sort(
      (a, b) =>
        a.tl_range.start.num - b.tl_range.start.num ||
        a.track_id.localeCompare(b.track_id) ||
        a.clip_id.localeCompare(b.clip_id)
    );
}

/** Clip boundary split frames required to isolate a range on every track. */
export function splitBoundariesForRange(
  clips: readonly Pick<JsonClip, 'tl_range'>[],
  range: RangeFrames
): number[] {
  const out = new Set<number>();
  for (const c of clips) {
    const s = c.tl_range.start.num;
    const e = c.tl_range.end.num;
    for (const b of [range.startFrame, range.endFrame]) {
      if (s < b && b < e) out.add(b);
    }
  }
  return [...out].sort((a, b) => b - a);
}

/**
 * Fine adjustment with arrow keys while a range is selected:
 * - plain ArrowLeft/Right moves the whole range (-1/+1; Shift = ±5)
 * - Alt+Arrow moves the start boundary
 * - Shift+Arrow adjusts the end boundary
 */
export function nudgeRange(
  range: RangeFrames,
  key: 'ArrowLeft' | 'ArrowRight',
  opts: RangeNudgeOptions
): RangeFrames {
  const total = Math.max(1, Math.round(opts.totalFrames));
  const step = (opts.shiftKey ? 5 : 1) * (key === 'ArrowLeft' ? -1 : 1);
  let { startFrame: s, endFrame: e } = range;
  if (opts.altKey) {
    s = Math.max(0, Math.min(e - 1, s + step));
  } else if (opts.shiftKey) {
    e = Math.max(s + 1, Math.min(total, e + step));
  } else {
    const len = e - s;
    s = Math.max(0, Math.min(total - len, s + step));
    e = s + len;
  }
  return { startFrame: s, endFrame: e };
}

export function formatRangeLabel(range: RangeFrames, fps: JsonFps): string {
  const fpsVal = Math.max(1, fpsToFloat(fps));
  const dur = rangeDuration(range);
  const sec = dur / fpsVal;
  return `F:${range.startFrame} → F:${range.endFrame} (${dur}f · ${sec.toFixed(2)}s)`;
}

export function rangeToJson(range: RangeFrames, fps: JsonFps): JsonTimeRange {
  return makeTimeRange(range.startFrame, range.endFrame, fps);
}

export function makeRangeEditRecipe(params: {
  range: RangeFrames;
  operations: RangeEditOperation[];
  clipboard?: RangeClipboardItem[];
  pasteAtFrame?: number;
  targetTrackId?: string;
}): RangeEditRecipe {
  const recipe: RangeEditRecipe = {
    range: { start_frame: params.range.startFrame, end_frame: params.range.endFrame },
    operations: params.operations,
  };
  if (params.clipboard) recipe.clipboard = params.clipboard;
  if (params.pasteAtFrame !== undefined) recipe.paste_at_frame = params.pasteAtFrame;
  if (params.targetTrackId) recipe.target_track_id = params.targetTrackId;
  return recipe;
}

export function frameToRational(frame: number, fps: JsonFps): JsonRationalTime {
  return makeRationalTime(frame, fps);
}
