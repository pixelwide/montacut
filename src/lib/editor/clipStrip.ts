/**
 * Final Cut-style clip strip planning: thumbnail filmstrip + waveform density
 * follow clip height and timeline zoom. Zoomed out shows representative
 * thumbnails only; zoomed in packs denser thumbnails and finer waveform bars.
 * Taller clips give thumbnails more share, shorter clips favour waveform.
 */
export interface ClipStripPlan {
  mode: 'representative' | 'balanced' | 'dense';
  thumbCount: number;
  thumbWidthPx: number;
  thumbHeightPx: number;
  waveformHeightPx: number;
  waveformBarCount: number;
  /** True when the clip is too narrow for thumbnails (waveform still shows). */
  thumbnailsOmitted: boolean;
  thumbnailReason: 'too-narrow' | null;
}

export function planClipStrip(params: {
  clipWidthPx: number;
  clipHeightPx: number;
  pxPerSec: number;
  aspectRatio?: number; // width / height of source, default 16:9
}): ClipStripPlan {
  const width = Math.max(8, params.clipWidthPx);
  const height = Math.max(28, Math.min(120, params.clipHeightPx));
  const aspect = params.aspectRatio && params.aspectRatio > 0 ? params.aspectRatio : 16 / 9;
  const mode: ClipStripPlan['mode'] =
    params.pxPerSec < 24 ? 'representative' : params.pxPerSec < 90 ? 'balanced' : 'dense';
  // Height share: short clips keep a label + thin waveform, tall clips grow thumbs.
  const thumbShare = height <= 44 ? 0.42 : height <= 64 ? 0.58 : 0.68;
  const thumbHeightPx = Math.max(12, Math.round((height - 16) * thumbShare));
  const waveformHeightPx = Math.max(6, height - 16 - thumbHeightPx);
  const naturalThumbW = Math.max(18, Math.round(thumbHeightPx * aspect));
  const maxByWidth = Math.max(1, Math.floor(width / Math.max(14, naturalThumbW * 0.55)));
  const cap = mode === 'representative' ? 3 : mode === 'balanced' ? 12 : 32;
  const thumbCount = Math.max(1, Math.min(cap, maxByWidth));
  const thumbWidthPx = Math.max(12, Math.floor(width / thumbCount));
  const barPitch = mode === 'representative' ? 5 : mode === 'balanced' ? 3.5 : 2.5;
  const waveformBarCount = Math.max(4, Math.min(240, Math.floor(width / barPitch)));
  const thumbnailsOmitted = params.clipWidthPx < 24;
  return {
    mode, thumbCount, thumbWidthPx, thumbHeightPx, waveformHeightPx, waveformBarCount,
    thumbnailsOmitted, thumbnailReason: thumbnailsOmitted ? 'too-narrow' : null,
  };
}

/** Sample timeline frames evenly across a clip for its filmstrip. */
export function filmstripFrames(startFrame: number, endFrame: number, count: number): number[] {
  const span = Math.max(1, endFrame - startFrame);
  const n = Math.max(1, count);
  return Array.from({ length: n }, (_, i) =>
    Math.min(endFrame - 1, startFrame + Math.floor(((i + 0.5) / n) * span)),
  );
}

/** Resample min/max peaks to exactly `count` bars (max-abs preserving). */
export function resamplePeaks(
  peaks: Array<[number, number]>,
  count: number,
): Array<[number, number]> {
  if (peaks.length === 0 || count <= 0) return [];
  if (peaks.length === count) return peaks;
  const out: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    const from = Math.floor((i / count) * peaks.length);
    const to = Math.max(from + 1, Math.floor(((i + 1) / count) * peaks.length));
    let mn = Infinity;
    let mx = -Infinity;
    for (let j = from; j < Math.min(to, peaks.length); j++) {
      mn = Math.min(mn, peaks[j][0]);
      mx = Math.max(mx, peaks[j][1]);
    }
    out.push([mn, mx]);
  }
  return out;
}

/** Layout cache key: recompute strip plans only when scroll/zoom/height change. */
export function clipStripCacheKey(params: {
  scrollPx: number; viewportWidthPx: number; pxPerSec: number; clipHeightPx: number;
}): string {
  return [params.scrollPx, params.viewportWidthPx, params.pxPerSec, params.clipHeightPx]
    .map((v) => Math.round(v * 100) / 100).join('|');
}
export function clipStripNeedsRecompute(prevKey: string | null, nextKey: string): boolean {
  return prevKey !== nextKey;
}
