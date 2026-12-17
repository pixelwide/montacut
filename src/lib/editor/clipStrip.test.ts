import { describe, expect, it } from 'vitest';
import { clipStripCacheKey, clipStripNeedsRecompute, filmstripFrames, planClipStrip, resamplePeaks } from './clipStrip';

describe('clip strip planning (Final Cut style)', () => {
  it('zoomed out uses representative thumbnails, zoomed in packs dense', () => {
    const out = planClipStrip({ clipWidthPx: 600, clipHeightPx: 56, pxPerSec: 12 });
    const inn = planClipStrip({ clipWidthPx: 600, clipHeightPx: 56, pxPerSec: 160 });
    expect(out.mode).toBe('representative');
    expect(out.thumbCount).toBeLessThanOrEqual(3);
    expect(inn.mode).toBe('dense');
    expect(inn.thumbCount).toBeGreaterThan(out.thumbCount);
    expect(inn.waveformBarCount).toBeGreaterThan(out.waveformBarCount);
  });

  it('taller clips give thumbnails more height share', () => {
    const short = planClipStrip({ clipWidthPx: 400, clipHeightPx: 40, pxPerSec: 60 });
    const tall = planClipStrip({ clipWidthPx: 400, clipHeightPx: 96, pxPerSec: 60 });
    expect(tall.thumbHeightPx).toBeGreaterThan(short.thumbHeightPx);
    expect(tall.thumbHeightPx / 96).toBeGreaterThan(short.thumbHeightPx / 40);
    expect(tall.waveformHeightPx).toBeGreaterThan(0);
  });

  it('samples filmstrip frames inside the clip and resamples peaks', () => {
    expect(filmstripFrames(100, 220, 4)).toEqual([115, 145, 175, 205]);
    const peaks: Array<[number, number]> = [[-10, 10], [-100, 50], [-5, 5], [-20, 90]];
    expect(resamplePeaks(peaks, 2)).toEqual([[-100, 50], [-20, 90]]);
    expect(resamplePeaks([], 8)).toEqual([]);
  });
  it('omits thumbnails on too-narrow clips and keys layout cache', () => {
    const narrow = planClipStrip({ clipWidthPx: 16, clipHeightPx: 56, pxPerSec: 60 });
    expect(narrow.thumbnailsOmitted).toBe(true);
    expect(narrow.thumbnailReason).toBe('too-narrow');
    expect(narrow.waveformBarCount).toBeGreaterThan(0);
    const wide = planClipStrip({ clipWidthPx: 320, clipHeightPx: 56, pxPerSec: 60 });
    expect(wide.thumbnailsOmitted).toBe(false);
    const key = clipStripCacheKey({ scrollPx: 10, viewportWidthPx: 960, pxPerSec: 60, clipHeightPx: 56 });
    expect(clipStripNeedsRecompute(key, key)).toBe(false);
    expect(clipStripNeedsRecompute(key, clipStripCacheKey({ scrollPx: 11, viewportWidthPx: 960, pxPerSec: 60, clipHeightPx: 56 }))).toBe(true);
  });
});
