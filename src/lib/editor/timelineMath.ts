import type { JsonClip, JsonFps, JsonRationalTime, JsonTimeRange, SnapTarget } from './types';

export function fpsToFloat(fps: JsonFps): number {
  return Math.max(1, fps.num / Math.max(1, fps.den));
}

/** Pointer travel within this threshold counts as a simple timeline click, not a drag. */
export const TIMELINE_CLICK_DRAG_THRESHOLD_PX = 3;

export function isTimelineClick(
  startX: number,
  currentX: number,
  thresholdPx: number = TIMELINE_CLICK_DRAG_THRESHOLD_PX,
): boolean {
  return Math.abs(currentX - startX) <= Math.max(0, thresholdPx);
}


/**
 * Resolves the clip that a keyboard split (ACT-11) should target at the playhead.
 * Prefers a selected clip containing the playhead, then a clip on the selected
 * track, then any clip containing the playhead (e.g. after a drag-drop left the
 * selection on a different/default track).
 */
export function resolveSplitClipIdAtPlayhead(
  clips: Pick<JsonClip, 'clip_id' | 'track_id' | 'tl_range'>[],
  selectedClipIds: string[],
  selectedTrackId: string | null,
  playheadFrame: number,
): string | null {
  const contains = (clip: Pick<JsonClip, 'clip_id' | 'track_id' | 'tl_range'>) =>
    clip.tl_range.start.num < playheadFrame && playheadFrame < clip.tl_range.end.num;
  for (const id of selectedClipIds) {
    const selected = clips.find((c) => c.clip_id === id);
    if (selected && contains(selected)) return selected.clip_id;
  }
  if (selectedTrackId) {
    const onTrack = clips.find((c) => c.track_id === selectedTrackId && contains(c));
    if (onTrack) return onTrack.clip_id;
  }
  return clips.find(contains)?.clip_id ?? null;
}

/** Excludes the clicked clip's own boundaries from razor snap targets. */
export function filterRazorSnapTargets(clipId: string, targets: SnapTarget[]): SnapTarget[] {
  const ownStart = `${clipId}:start`;
  const ownEnd = `${clipId}:end`;
  return targets.filter((t) => t.target_id !== ownStart && t.target_id !== ownEnd);
}

/**
 * Resolves a razor click to a frame strictly inside the target clip. The
 * clicked clip's own start/end snap targets are excluded so snapping near an
 * edge cannot collapse the split onto an invalid clip boundary.
 */
export function resolveRazorSplitFrame(params: {
  clip: Pick<JsonClip, 'clip_id' | 'tl_range'>;
  clientX: number;
  timelineLeftPx: number;
  headerWidthPx?: number;
  pxPerSec: number;
  fps: JsonFps;
  scrollPx: number;
  snapTargets: SnapTarget[];
  snapToleranceFrames: number;
  snapEnabled: boolean;
}): number {
  const { clip } = params;
  const header = params.headerWidthPx ?? 190;
  const relX = params.clientX - params.timelineLeftPx - header;
  const raw = Math.max(
    clip.tl_range.start.num + 1,
    Math.min(
      clip.tl_range.end.num - 1,
      xToFrame(relX, params.pxPerSec, params.fps, params.scrollPx),
    ),
  );
  const targets = filterRazorSnapTargets(clip.clip_id, params.snapTargets);
  const snapped = snapFrame(
    raw,
    targets,
    params.snapToleranceFrames,
    params.snapEnabled,
  ).frame;
  return Math.max(
    clip.tl_range.start.num + 1,
    Math.min(clip.tl_range.end.num - 1, snapped),
  );
}

export function makeRationalTime(frame: number, fps: JsonFps): JsonRationalTime {
  return {
    num: Math.round(frame),
    timebase: fps.num,
    rate_den: fps.den,
  };
}

export function makeTimeRange(startFrame: number, endFrame: number, fps: JsonFps): JsonTimeRange {
  return {
    start: makeRationalTime(startFrame, fps),
    end: makeRationalTime(endFrame, fps),
  };
}

export function formatTimecode(frame: number, fps: JsonFps): string {
  const f = Math.max(0, Math.round(frame));
  const roundedFps = Math.max(1, Math.round(fpsToFloat(fps)));
  const ff = f % roundedFps;
  const totalSec = Math.floor(f / roundedFps);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

export function selectWaveformLod(pxPerSec: number): 256 | 1024 | 4096 {
  if (pxPerSec < 20) return 4096;
  if (pxPerSec < 100) return 1024;
  return 256;
}

export function computeZoomAnchorScroll(params: {
  oldPxPerSec: number;
  newPxPerSec: number;
  oldScrollPx: number;
  anchorFrame: number;
  fps: JsonFps;
  viewportWidthPx: number;
  maxDurationFrames: number;
}): { pxPerSec: number; scrollPx: number } {
  const fpsVal = fpsToFloat(params.fps);
  const newPps = Math.min(320, Math.max(8, params.newPxPerSec));
  const anchorSec = params.anchorFrame / fpsVal;
  const anchorViewportOffset = anchorSec * params.oldPxPerSec - params.oldScrollPx;
  const maxContentPx = (params.maxDurationFrames / fpsVal) * newPps;
  const maxScroll = Math.max(0, maxContentPx - params.viewportWidthPx * 0.5);
  const nextScroll = Math.min(maxScroll, Math.max(0, anchorSec * newPps - anchorViewportOffset));
  return { pxPerSec: newPps, scrollPx: Math.round(nextScroll) };
}

export function frameToX(frame: number, pxPerSec: number, fps: JsonFps, scrollPx: number): number {
  return (frame / fpsToFloat(fps)) * pxPerSec - scrollPx;
}

export function xToFrame(xPx: number, pxPerSec: number, fps: JsonFps, scrollPx: number): number {
  return Math.round(((xPx + scrollPx) / Math.max(1e-3, pxPerSec)) * fpsToFloat(fps));
}

export interface SnapResolution {
  frame: number;
  snapped: boolean;
  targetId: string | null;
}

/**
 * Deterministic pointer snap matching Rust `snap_pointer_time`:
 * tie-break by (1) minimum abs distance, (2) earlier frame, (3) lexicographic `target_id`.
 */
export function snapFrame(
  rawFrame: number,
  targets: SnapTarget[],
  toleranceFrames: number,
  enabled: boolean
): SnapResolution {
  if (!enabled || targets.length === 0 || toleranceFrames <= 0) {
    return { frame: rawFrame, snapped: false, targetId: null };
  }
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
  if (!best) {
    return { frame: rawFrame, snapped: false, targetId: null };
  }
  return { frame: best.frame, snapped: true, targetId: best.targetId };
}

/**
 * Magnetic snap with hysteresis for clip-body drags: once attached to a
 * target, it stays attached until the pointer leaves the wider release
 * tolerance (1.75x, mirroring scripts/magnetic-snap 8px/14px). Alt bypasses.
 */
export function snapFrameMagnetic(
  rawFrame: number,
  targets: SnapTarget[],
  toleranceFrames: number,
  enabled: boolean,
  activeTargetId: string | null,
  altKey = false
): SnapResolution {
  if (!enabled || altKey) return { frame: rawFrame, snapped: false, targetId: null };
  if (activeTargetId) {
    const active = targets.find((t) => t.target_id === activeTargetId);
    if (active && Math.abs(active.time.num - rawFrame) <= toleranceFrames * 1.75) {
      return { frame: active.time.num, snapped: true, targetId: active.target_id };
    }
  }
  return snapFrame(rawFrame, targets, toleranceFrames, enabled);
}

/**
 * Computes source waveform bin slice `[startBin, count]` matching clip `src_range`
 * after any trim operation so audio peaks remain locked 1:1 to trimmed clip frames.
 */
export function sliceAudioWaveformBins(params: {
  srcStartFrame: number;
  srcEndFrame: number;
  fps: JsonFps;
  sampleRate: number;
  lodSamplesPerBin: 256 | 1024 | 4096;
}): { startBin: number; count: number } {
  const fpsVal = fpsToFloat(params.fps);
  const startSec = Math.max(0, params.srcStartFrame) / fpsVal;
  const endSec = Math.max(startSec, params.srcEndFrame / fpsVal);
  const startBin = Math.floor((startSec * params.sampleRate) / params.lodSamplesPerBin);
  const endBin = Math.ceil((endSec * params.sampleRate) / params.lodSamplesPerBin);
  return {
    startBin: Math.max(0, startBin),
    count: Math.max(1, endBin - startBin),
  };
}

/**
 * Filters a selection list to clip IDs that still exist after an edit commit,
 * preserving order and removing duplicates.
 */
export function reconcileClipSelection(
  selectedIds: string[],
  clips: Pick<JsonClip, 'clip_id'>[],
): string[] {
  const existing = new Set(clips.map((clip) => clip.clip_id));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of selectedIds) {
    if (!existing.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Clamps a shared multi-clip move delta by the earliest selected clip start so
 * the group never changes relative spacing when it hits frame 0.
 */
export function clampGroupMoveDelta(
  clips: Pick<JsonClip, 'clip_id' | 'tl_range'>[],
  clipIds: string[],
  requestedDelta: number,
): number {
  const delta = Number.isFinite(requestedDelta) ? Math.round(requestedDelta) : 0;
  const byId = new Map(clips.map((clip) => [clip.clip_id, clip]));
  let minStart: number | null = null;
  for (const id of clipIds) {
    const clip = byId.get(id);
    if (!clip) continue;
    const start = clip.tl_range.start.num;
    if (!Number.isFinite(start)) continue;
    minStart = minStart === null ? start : Math.min(minStart, start);
  }
  if (minStart === null) return delta;
  return Math.max(-minStart, delta);
}

/**
 * Live preview geometry for an edge trim drag. Keeps at least one frame in the
 * clip while the pointer moves so the timeline can render the new width before
 * the pointer-up commit reaches the engine.
 */
export function resolveEdgeDragRange(
  origStart: number,
  origEnd: number,
  edge: 'Start' | 'End',
  targetFrame: number
): { start: number; end: number } {
  const safeStart = Math.round(origStart);
  const safeEnd = Math.round(origEnd);
  if (edge === 'Start') {
    const start = Math.max(0, Math.min(safeEnd - 1, Math.round(targetFrame)));
    return { start, end: safeEnd };
  }
  const end = Math.max(safeStart + 1, Math.round(targetFrame));
  return { start: safeStart, end };
}

/** Live preview geometry for a roll edit between two adjacent clips. */
export function resolveRollDragRange(
  leftStart: number,
  leftEnd: number,
  rightEnd: number,
  targetFrame: number
): { leftEnd: number; rightStart: number } {
  const safeLeftStart = Math.round(leftStart);
  const safeRightEnd = Math.round(rightEnd);
  const frame = Math.max(safeLeftStart + 1, Math.min(safeRightEnd - 1, Math.round(targetFrame)));
  return { leftEnd: frame, rightStart: frame };
}
