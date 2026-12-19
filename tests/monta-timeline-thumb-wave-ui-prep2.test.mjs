import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_LAYOUT_OPTIONS,
  normalizeLayoutOptions,
  computeThumbnailLayout,
  mapPeaksToColumns,
  computeVerticalSplit,
  computeClipOverlayLayout,
  createLayoutCacheKey,
  createViewportCacheKey,
  shouldRecomputeLayout,
  isClipVisibleInViewport,
  filterVisibleClips,
  computeTimelineLayout,
} from '../src/modules/monta-timeline-thumb-wave-ui-prep2.mjs';

function approx(actual, expected, epsilon = 1e-9, message) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    message ?? `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

// ---------------------------------------------------------------------------
// Thumbnail layout
// ---------------------------------------------------------------------------

test('thumbnail layout: tiles clip width with deterministic slots and source times', () => {
  const result = computeThumbnailLayout({
    clipWidthPx: 480,
    pxPerSec: 100,
    trimStartSec: 0,
    trimEndSec: 4.8,
  });

  // floor((480 + 2) / (48 + 2)) = 9 slots
  assert.equal(result.omitted, false);
  assert.equal(result.reason, null);
  assert.equal(result.count, 9);
  assert.equal(result.thumbnails.length, 9);
  assert.equal(result.gapPx, 2);
  approx(result.slotWidthPx, (480 - 2 * 8) / 9);
  approx(result.clipWidthPx, 480);
  assert.equal(result.trimStartSec, 0);
  assert.equal(result.trimEndSec, 4.8);
  assert.equal(result.derivedTrim, false);

  const first = result.thumbnails[0];
  const last = result.thumbnails[8];
  assert.equal(first.index, 0);
  assert.equal(first.x, 0);
  approx(first.width, result.slotWidthPx);
  approx(first.sourceStartSec, 0);
  approx(first.sourceTimeSec, (result.slotWidthPx / 2 / 480) * 4.8);
  approx(last.x + last.width, 480);
  approx(last.sourceEndSec, 4.8);

  for (let i = 0; i < result.thumbnails.length; i += 1) {
    const thumb = result.thumbnails[i];
    assert.equal(thumb.index, i);
    approx(thumb.width, result.slotWidthPx);
    assert.ok(thumb.sourceTimeSec >= 0 && thumb.sourceTimeSec <= 4.8);
    if (i > 0) {
      const prev = result.thumbnails[i - 1];
      approx(thumb.x - (prev.x + prev.width), 2);
      assert.ok(thumb.sourceTimeSec > prev.sourceTimeSec);
      assert.ok(thumb.sourceStartSec >= prev.sourceEndSec - 1e-9);
    }
  }
});

test('thumbnail layout: narrow but renderable clip gets a single thumbnail', () => {
  const result = computeThumbnailLayout({
    clipWidthPx: 40,
    pxPerSec: 100,
    trimStartSec: 10,
    trimEndSec: 20,
  });

  assert.equal(result.omitted, false);
  assert.equal(result.count, 1);
  assert.equal(result.thumbnails.length, 1);
  assert.equal(result.thumbnails[0].x, 0);
  assert.equal(result.thumbnails[0].width, 40);
  assert.equal(result.thumbnails[0].sourceTimeSec, 15);
  assert.equal(result.thumbnails[0].sourceStartSec, 10);
  assert.equal(result.thumbnails[0].sourceEndSec, 20);
});

test('thumbnail layout: clip at minClipWidthPx boundary is kept', () => {
  const result = computeThumbnailLayout({
    clipWidthPx: DEFAULT_LAYOUT_OPTIONS.minClipWidthPx,
    pxPerSec: 100,
    trimStartSec: 0,
    trimEndSec: 1,
  });
  assert.equal(result.omitted, false);
  assert.equal(result.count, 1);
  assert.equal(result.thumbnails[0].width, DEFAULT_LAYOUT_OPTIONS.minClipWidthPx);
});

test('thumbnail layout: clip narrower than minClipWidthPx is omitted', () => {
  const result = computeThumbnailLayout({
    clipWidthPx: DEFAULT_LAYOUT_OPTIONS.minClipWidthPx - 0.1,
    pxPerSec: 100,
    trimStartSec: 0,
    trimEndSec: 1,
  });
  assert.equal(result.omitted, true);
  assert.equal(result.reason, 'too-narrow');
  assert.equal(result.count, 0);
  assert.deepEqual(result.thumbnails, []);
  assert.equal(result.slotWidthPx, 0);
});

test('thumbnail layout: invalid width is defended', () => {
  for (const clipWidthPx of [0, -1, NaN, Infinity, -Infinity, undefined, '100']) {
    const result = computeThumbnailLayout({
      clipWidthPx,
      pxPerSec: 100,
      trimStartSec: 0,
      trimEndSec: 1,
    });
    assert.equal(result.omitted, true);
    assert.equal(result.reason, 'invalid-width');
    assert.equal(result.count, 0);
    assert.deepEqual(result.thumbnails, []);
  }
});

test('thumbnail layout: invalid zoom is defended', () => {
  for (const pxPerSec of [0, -5, NaN, Infinity, undefined]) {
    const result = computeThumbnailLayout({
      clipWidthPx: 200,
      pxPerSec,
      trimStartSec: 0,
      trimEndSec: 2,
    });
    assert.equal(result.omitted, true);
    assert.equal(result.reason, 'invalid-zoom');
    assert.equal(result.count, 0);
  }
});

test('thumbnail layout: missing or invalid trim falls back to width / zoom', () => {
  const missing = computeThumbnailLayout({
    clipWidthPx: 200,
    pxPerSec: 100,
    trimStartSec: 5,
  });
  assert.equal(missing.omitted, false);
  assert.equal(missing.derivedTrim, true);
  assert.equal(missing.trimStartSec, 5);
  assert.equal(missing.trimEndSec, 7);
  for (const thumb of missing.thumbnails) {
    assert.ok(thumb.sourceTimeSec >= 5 && thumb.sourceTimeSec <= 7);
  }

  const reversed = computeThumbnailLayout({
    clipWidthPx: 200,
    pxPerSec: 50,
    trimStartSec: 3,
    trimEndSec: 3,
  });
  assert.equal(reversed.derivedTrim, true);
  assert.equal(reversed.trimEndSec, 7);

  const nanTrim = computeThumbnailLayout({
    clipWidthPx: 100,
    pxPerSec: 50,
    trimStartSec: NaN,
    trimEndSec: NaN,
  });
  assert.equal(nanTrim.derivedTrim, true);
  assert.equal(nanTrim.trimStartSec, 0);
  assert.equal(nanTrim.trimEndSec, 2);
});

test('thumbnail layout: negative trim start is clamped to zero', () => {
  const result = computeThumbnailLayout({
    clipWidthPx: 200,
    pxPerSec: 100,
    trimStartSec: -3,
    trimEndSec: 10,
  });
  assert.equal(result.trimStartSec, 0);
  assert.equal(result.trimEndSec, 10);
  assert.equal(result.derivedTrim, false);
});

test('thumbnail layout: maxThumbnails caps count while still filling the clip', () => {
  const result = computeThumbnailLayout({
    clipWidthPx: 10000,
    pxPerSec: 100,
    trimStartSec: 0,
    trimEndSec: 100,
    maxThumbnails: 3,
  });
  assert.equal(result.count, 3);
  approx(result.slotWidthPx, (10000 - 2 * 2) / 3);
  approx(result.thumbnails[2].x + result.thumbnails[2].width, 10000);
});

test('thumbnail layout: zero gap option is honored', () => {
  const result = computeThumbnailLayout({
    clipWidthPx: 480,
    pxPerSec: 100,
    trimStartSec: 0,
    trimEndSec: 4.8,
    thumbGapPx: 0,
  });
  assert.equal(result.count, 10);
  assert.equal(result.gapPx, 0);
  assert.equal(result.slotWidthPx, 48);
  assert.equal(result.thumbnails[9].x, 432);
});

test('thumbnail layout: same input always yields identical output', () => {
  const input = {
    clipWidthPx: 317,
    pxPerSec: 80,
    trimStartSec: 1.25,
    trimEndSec: 7.5,
  };
  assert.deepEqual(computeThumbnailLayout(input), computeThumbnailLayout(input));
});

// ---------------------------------------------------------------------------
// Waveform peak -> pixel column mapping
// ---------------------------------------------------------------------------

test('mapPeaksToColumns: downsampling preserves max per column bucket', () => {
  const columns = mapPeaksToColumns([0.1, 0.9, 0.2, 0.3, 0.8, 0.1], 3);
  assert.deepEqual(columns, [0.9, 0.3, 0.8]);
});

test('mapPeaksToColumns: non-divisible downsampling keeps global max', () => {
  const peaks = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const columns = mapPeaksToColumns(peaks, 3);
  assert.deepEqual(columns, [2, 5, 9]);
  assert.equal(Math.max(...columns), Math.max(...peaks));
});

test('mapPeaksToColumns: upsampling repeats source peaks without averaging', () => {
  const columns = mapPeaksToColumns([0.2, 0.8], 5);
  assert.deepEqual(columns, [0.2, 0.2, 0.2, 0.8, 0.8]);
  assert.equal(Math.max(...columns), 0.8);
});

test('mapPeaksToColumns: single peak expands across all columns', () => {
  assert.deepEqual(mapPeaksToColumns([0.6], 4), [0.6, 0.6, 0.6, 0.6]);
});

test('mapPeaksToColumns: equal length is an identity mapping', () => {
  const peaks = [0.1, 0.5, 0.3];
  assert.deepEqual(mapPeaksToColumns(peaks, 3), peaks);
});

test('mapPeaksToColumns: empty or missing peaks produce zeros', () => {
  for (const peaks of [[], undefined, null, {}]) {
    assert.deepEqual(mapPeaksToColumns(peaks, 4), [0, 0, 0, 0]);
  }
});

test('mapPeaksToColumns: invalid width returns empty columns', () => {
  for (const width of [0, -1, NaN, Infinity, undefined]) {
    assert.deepEqual(mapPeaksToColumns([0.5, 0.7], width), []);
  }
});

test('mapPeaksToColumns: fractional width is floored', () => {
  const columns = mapPeaksToColumns([0.1, 0.2, 0.3], 3.9);
  assert.equal(columns.length, 3);
});

test('mapPeaksToColumns: NaN, negative, and non-number peaks count as zero', () => {
  const columns = mapPeaksToColumns([NaN, -1, 'x', 0.7], 4);
  assert.deepEqual(columns, [0, 0, 0, 0.7]);
});

test('mapPeaksToColumns: accepts typed arrays', () => {
  const columns = mapPeaksToColumns(new Float32Array([0.1, 0.9]), 2);
  assert.equal(columns.length, 2);
  assert.ok(Math.abs(columns[1] - 0.9) < 1e-6);
});

// ---------------------------------------------------------------------------
// Vertical split
// ---------------------------------------------------------------------------

test('computeVerticalSplit: default ratio splits height with integer pixels', () => {
  const split = computeVerticalSplit({ heightPx: 100 });
  assert.equal(split.thumbHeightPx, 68);
  assert.equal(split.waveHeightPx, 32);
  assert.equal(split.thumbY, 0);
  assert.equal(split.waveY, 68);
  assert.equal(split.thumbHeightPx + split.waveHeightPx, 100);
  assert.equal(split.thumbAreaRatio, 0.68);
  approx(split.waveAreaRatio, 0.32);
});

test('computeVerticalSplit: ratio is clamped and minimum heights are respected', () => {
  const low = computeVerticalSplit({ heightPx: 100, thumbAreaRatio: 0 });
  assert.equal(low.thumbHeightPx, DEFAULT_LAYOUT_OPTIONS.minThumbHeightPx);
  assert.equal(low.waveHeightPx, 100 - DEFAULT_LAYOUT_OPTIONS.minThumbHeightPx);

  const high = computeVerticalSplit({ heightPx: 100, thumbAreaRatio: 1 });
  assert.equal(high.thumbHeightPx, 100 - DEFAULT_LAYOUT_OPTIONS.minWaveHeightPx);
  assert.equal(high.waveHeightPx, DEFAULT_LAYOUT_OPTIONS.minWaveHeightPx);

  const nanRatio = computeVerticalSplit({ heightPx: 100, thumbAreaRatio: NaN });
  assert.equal(nanRatio.thumbHeightPx, 68);
  assert.equal(nanRatio.waveHeightPx, 32);
});

test('computeVerticalSplit: height below minimum sum keeps ratio split without negatives', () => {
  const split = computeVerticalSplit({ heightPx: 20 });
  assert.equal(split.thumbHeightPx, 14);
  assert.equal(split.waveHeightPx, 6);
  assert.equal(split.thumbHeightPx + split.waveHeightPx, 20);
  assert.ok(split.thumbHeightPx >= 0 && split.waveHeightPx >= 0);
});

test('computeVerticalSplit: exact minimum-sum boundary yields both minimums', () => {
  const minSum =
    DEFAULT_LAYOUT_OPTIONS.minThumbHeightPx + DEFAULT_LAYOUT_OPTIONS.minWaveHeightPx;
  const split = computeVerticalSplit({ heightPx: minSum });
  assert.equal(split.thumbHeightPx, DEFAULT_LAYOUT_OPTIONS.minThumbHeightPx);
  assert.equal(split.waveHeightPx, DEFAULT_LAYOUT_OPTIONS.minWaveHeightPx);
});

test('computeVerticalSplit: invalid height returns zeros', () => {
  for (const heightPx of [0, -10, NaN, Infinity, undefined]) {
    const split = computeVerticalSplit({ heightPx });
    assert.equal(split.heightPx, 0);
    assert.equal(split.thumbHeightPx, 0);
    assert.equal(split.waveHeightPx, 0);
    assert.equal(split.waveY, 0);
  }
});

test('computeVerticalSplit: fractional height floors and custom minimums apply', () => {
  const floored = computeVerticalSplit({ heightPx: 100.9 });
  assert.equal(floored.heightPx, 100);
  assert.equal(floored.thumbHeightPx, 68);

  const custom = computeVerticalSplit({
    heightPx: 100,
    thumbAreaRatio: 0.1,
    minThumbHeightPx: 30,
    minWaveHeightPx: 20,
  });
  assert.equal(custom.thumbHeightPx, 30);
  assert.equal(custom.waveHeightPx, 70);
});

test('normalizeLayoutOptions: invalid values fall back to defaults', () => {
  const normalized = normalizeLayoutOptions({
    minClipWidthPx: -1,
    minThumbWidthPx: 0,
    thumbGapPx: NaN,
    maxThumbnails: 0,
    thumbAreaRatio: 5,
    minThumbHeightPx: -2,
    minWaveHeightPx: Infinity,
    defaultClipHeightPx: 0,
  });
  assert.equal(normalized.minClipWidthPx, DEFAULT_LAYOUT_OPTIONS.minClipWidthPx);
  assert.equal(normalized.minThumbWidthPx, DEFAULT_LAYOUT_OPTIONS.minThumbWidthPx);
  assert.equal(normalized.thumbGapPx, DEFAULT_LAYOUT_OPTIONS.thumbGapPx);
  assert.equal(normalized.maxThumbnails, DEFAULT_LAYOUT_OPTIONS.maxThumbnails);
  assert.equal(normalized.thumbAreaRatio, 1);
  assert.equal(normalized.minThumbHeightPx, DEFAULT_LAYOUT_OPTIONS.minThumbHeightPx);
  assert.equal(normalized.minWaveHeightPx, DEFAULT_LAYOUT_OPTIONS.minWaveHeightPx);
  assert.equal(normalized.defaultClipHeightPx, DEFAULT_LAYOUT_OPTIONS.defaultClipHeightPx);
});

// ---------------------------------------------------------------------------
// Combined clip overlay layout
// ---------------------------------------------------------------------------

test('computeClipOverlayLayout: combines thumbnails, split, and waveform', () => {
  const peaks = [0.1, 0.9, 0.5];
  const layout = computeClipOverlayLayout({
    clipWidthPx: 480,
    clipHeightPx: 100,
    pxPerSec: 100,
    trimStartSec: 0,
    trimEndSec: 4.8,
    peaks,
  });

  assert.equal(layout.clipWidthPx, 480);
  assert.equal(layout.clipHeightPx, 100);
  assert.equal(layout.thumbnailCount, 9);
  assert.equal(layout.thumbnails.length, 9);
  assert.equal(layout.thumbnailLayout.count, 9);
  assert.equal(layout.verticalSplit.thumbHeightPx, 68);
  assert.equal(layout.verticalSplit.waveHeightPx, 32);
  assert.equal(layout.waveform.y, 68);
  assert.equal(layout.waveform.heightPx, 32);
  assert.equal(layout.waveform.widthPx, 480);
  assert.equal(layout.waveform.columns.length, 480);
  assert.equal(layout.waveform.maxPeak, 0.9);
  assert.equal(layout.waveform.peakCount, 3);
});

test('computeClipOverlayLayout: invalid dimensions and empty peaks are defended', () => {
  const invalid = computeClipOverlayLayout({
    clipWidthPx: NaN,
    clipHeightPx: NaN,
    pxPerSec: 100,
    peaks: [],
  });
  assert.equal(invalid.clipWidthPx, 0);
  assert.equal(invalid.clipHeightPx, 0);
  assert.equal(invalid.thumbnailCount, 0);
  assert.deepEqual(invalid.thumbnails, []);
  assert.equal(invalid.verticalSplit.waveHeightPx, 0);
  assert.deepEqual(invalid.waveform.columns, []);
  assert.equal(invalid.waveform.maxPeak, 0);

  const emptyPeaks = computeClipOverlayLayout({
    clipWidthPx: 120,
    clipHeightPx: 80,
    pxPerSec: 60,
    trimStartSec: 0,
    trimEndSec: 2,
    peaks: [],
  });
  assert.equal(emptyPeaks.waveform.widthPx, 120);
  assert.equal(emptyPeaks.waveform.columns.length, 120);
  assert.ok(emptyPeaks.waveform.columns.every((v) => v === 0));
  assert.equal(emptyPeaks.waveform.maxPeak, 0);
  assert.equal(emptyPeaks.waveform.peakCount, 0);
});

test('computeClipOverlayLayout: fractional width floors waveform columns', () => {
  const layout = computeClipOverlayLayout({
    clipWidthPx: 100.9,
    clipHeightPx: 64,
    pxPerSec: 100,
    trimStartSec: 0,
    trimEndSec: 1,
    peaks: [0.5],
  });
  assert.equal(layout.clipWidthPx, 100.9);
  assert.equal(layout.waveform.columns.length, 100);
  assert.equal(layout.waveform.widthPx, 100);
});

// ---------------------------------------------------------------------------
// Cache keys
// ---------------------------------------------------------------------------

test('createLayoutCacheKey: stable for identical input and option key order', () => {
  const base = {
    clipId: 'clip-a',
    clipWidthPx: 320,
    clipHeightPx: 72,
    pxPerSec: 80,
    trimStartSec: 1,
    trimEndSec: 5,
    peaksVersion: 2,
    options: { minThumbWidthPx: 50, thumbGapPx: 4 },
  };
  const reordered = {
    ...base,
    options: { thumbGapPx: 4, minThumbWidthPx: 50 },
  };
  const key = createLayoutCacheKey(base);
  assert.equal(key, createLayoutCacheKey(base));
  assert.equal(key, createLayoutCacheKey(reordered));
  assert.equal(typeof key, 'string');
});

test('createLayoutCacheKey: changes when layout inputs change', () => {
  const base = {
    clipId: 'clip-a',
    clipWidthPx: 320,
    clipHeightPx: 72,
    pxPerSec: 80,
    trimStartSec: 1,
    trimEndSec: 5,
    peaksVersion: 2,
    options: { thumbGapPx: 2 },
  };
  const baseKey = createLayoutCacheKey(base);
  const variants = [
    { ...base, clipId: 'clip-b' },
    { ...base, clipWidthPx: 321 },
    { ...base, clipHeightPx: 73 },
    { ...base, pxPerSec: 81 },
    { ...base, trimStartSec: 1.5 },
    { ...base, trimEndSec: 5.5 },
    { ...base, peaksVersion: 3 },
    { ...base, options: { thumbGapPx: 3 } },
  ];
  for (const variant of variants) {
    assert.notEqual(createLayoutCacheKey(variant), baseKey);
  }
});

test('createLayoutCacheKey: scroll is not part of the clip-local key', () => {
  const base = {
    clipId: 'clip-a',
    clipWidthPx: 320,
    clipHeightPx: 72,
    pxPerSec: 80,
    trimStartSec: 0,
    trimEndSec: 4,
    peaksVersion: 1,
  };
  assert.equal(
    createLayoutCacheKey({ ...base, scrollLeftPx: 0 }),
    createLayoutCacheKey({ ...base, scrollLeftPx: 500 }),
  );
});

test('createLayoutCacheKey: non-finite values normalize deterministically', () => {
  const base = {
    clipId: null,
    clipWidthPx: NaN,
    clipHeightPx: NaN,
    pxPerSec: NaN,
    trimStartSec: NaN,
    trimEndSec: NaN,
    peaksVersion: null,
  };
  assert.equal(createLayoutCacheKey(base), createLayoutCacheKey({ ...base }));
  assert.notEqual(createLayoutCacheKey(base), createLayoutCacheKey({ ...base, clipWidthPx: 0 }));
});

test('createViewportCacheKey: changes on scroll, zoom, viewport width, and overscan', () => {
  const base = {
    scrollLeftPx: 100,
    viewportWidthPx: 800,
    pxPerSec: 60,
    overscanPx: 0,
  };
  const key = createViewportCacheKey(base);
  assert.equal(key, createViewportCacheKey(base));
  assert.equal(key, createViewportCacheKey({ ...base, widthPx: 800 }));
  assert.notEqual(key, createViewportCacheKey({ ...base, scrollLeftPx: 101 }));
  assert.notEqual(key, createViewportCacheKey({ ...base, viewportWidthPx: 801 }));
  assert.notEqual(key, createViewportCacheKey({ ...base, pxPerSec: 61 }));
  assert.notEqual(key, createViewportCacheKey({ ...base, overscanPx: 10 }));
});

test('shouldRecomputeLayout: compares keys', () => {
  assert.equal(shouldRecomputeLayout('a', 'a'), false);
  assert.equal(shouldRecomputeLayout(null, null), false);
  assert.equal(shouldRecomputeLayout('a', 'b'), true);
  assert.equal(shouldRecomputeLayout(null, 'b'), true);
});

// ---------------------------------------------------------------------------
// Viewport visibility
// ---------------------------------------------------------------------------

test('isClipVisibleInViewport: overlapping clips are visible', () => {
  assert.equal(
    isClipVisibleInViewport({
      startSec: 0,
      durationSec: 10,
      scrollLeftPx: 0,
      viewportWidthPx: 100,
      pxPerSec: 10,
    }),
    true,
  );
  assert.equal(
    isClipVisibleInViewport({
      startSec: 0,
      durationSec: 10,
      scrollLeftPx: 50,
      viewportWidthPx: 100,
      pxPerSec: 10,
    }),
    true,
  );
  // viewport width alias
  assert.equal(
    isClipVisibleInViewport({
      startSec: 5,
      durationSec: 10,
      scrollLeftPx: 50,
      widthPx: 100,
      pxPerSec: 10,
    }),
    true,
  );
});

test('isClipVisibleInViewport: edge-touching clips are excluded (half-open)', () => {
  assert.equal(
    isClipVisibleInViewport({
      startSec: 0,
      durationSec: 10,
      scrollLeftPx: 100,
      viewportWidthPx: 100,
      pxPerSec: 10,
    }),
    false,
  );
  assert.equal(
    isClipVisibleInViewport({
      startSec: 10,
      durationSec: 10,
      scrollLeftPx: 0,
      viewportWidthPx: 100,
      pxPerSec: 10,
    }),
    false,
  );
  assert.equal(
    isClipVisibleInViewport({
      startSec: 5,
      durationSec: 1,
      scrollLeftPx: 0,
      viewportWidthPx: 50,
      pxPerSec: 10,
    }),
    false,
  );
});

test('isClipVisibleInViewport: overscan includes near clips', () => {
  assert.equal(
    isClipVisibleInViewport({
      startSec: 10,
      durationSec: 10,
      scrollLeftPx: 0,
      viewportWidthPx: 100,
      pxPerSec: 10,
      overscanPx: 1,
    }),
    true,
  );
  assert.equal(
    isClipVisibleInViewport({
      startSec: 10,
      durationSec: 10,
      scrollLeftPx: 0,
      viewportWidthPx: 100,
      pxPerSec: 10,
      overscanPx: 0,
    }),
    false,
  );
});

test('isClipVisibleInViewport: invalid inputs return false', () => {
  const valid = {
    startSec: 0,
    durationSec: 10,
    scrollLeftPx: 0,
    viewportWidthPx: 100,
    pxPerSec: 10,
  };
  const cases = [
    { ...valid, startSec: NaN },
    { ...valid, durationSec: 0 },
    { ...valid, durationSec: -1 },
    { ...valid, scrollLeftPx: NaN },
    { ...valid, viewportWidthPx: 0 },
    { ...valid, viewportWidthPx: NaN },
    { ...valid, pxPerSec: 0 },
    { ...valid, pxPerSec: -10 },
    { ...valid, pxPerSec: NaN },
  ];
  for (const input of cases) {
    assert.equal(isClipVisibleInViewport(input), false);
  }
});

test('filterVisibleClips: preserves order and drops non-overlapping or invalid clips', () => {
  const clips = [
    { id: 'a', startSec: 0, durationSec: 10 },
    { id: 'b', startSec: 10, durationSec: 10 },
    { id: 'c', startSec: 20, durationSec: 10 },
    null,
    { id: 'bad' },
  ];
  const viewport = {
    scrollLeftPx: 0,
    viewportWidthPx: 200,
    pxPerSec: 10,
  };
  const visible = filterVisibleClips(clips, viewport);
  assert.deepEqual(
    visible.map((clip) => clip.id),
    ['a', 'b'],
  );

  const withOverscan = filterVisibleClips(clips, { ...viewport, overscanPx: 10 });
  assert.deepEqual(
    withOverscan.map((clip) => clip.id),
    ['a', 'b', 'c'],
  );

  assert.deepEqual(filterVisibleClips(null, viewport), []);
  assert.deepEqual(filterVisibleClips(clips, {}), []);
});

// ---------------------------------------------------------------------------
// Timeline batch layout
// ---------------------------------------------------------------------------

test('computeTimelineLayout: computes visible clips and reports skipped ids', () => {
  const pxPerSec = 10;
  const viewport = { scrollLeftPx: 0, viewportWidthPx: 200 };
  const clips = [
    {
      id: 'a',
      startSec: 0,
      durationSec: 10,
      trimStartSec: 1,
      trimEndSec: 9,
      heightPx: 80,
      peaks: [0.2, 0.8],
      peaksVersion: 1,
    },
    {
      id: 'b',
      startSec: 10,
      durationSec: 10,
      trimStartSec: 0,
      trimEndSec: 10,
      peaks: [0.5],
      peaksVersion: 1,
    },
    {
      id: 'c',
      startSec: 25,
      durationSec: 10,
      peaks: [0.4],
      peaksVersion: 1,
    },
  ];

  const result = computeTimelineLayout({ pxPerSec, viewport, clips });
  assert.equal(typeof result.viewportKey, 'string');
  assert.deepEqual(
    result.clips.map((clip) => clip.id),
    ['a', 'b'],
  );
  assert.deepEqual(result.skippedClipIds, ['c']);

  const [a, b] = result.clips;
  assert.equal(a.screenX, 0);
  assert.equal(b.screenX, 100);
  assert.equal(a.widthPx, 100);
  assert.equal(a.layout.clipWidthPx, 100);
  assert.equal(a.layout.clipHeightPx, 80);
  assert.equal(a.layout.thumbnailCount, 2);
  assert.equal(a.layout.verticalSplit.thumbHeightPx, 54);
  assert.equal(a.layout.verticalSplit.waveHeightPx, 26);
  assert.equal(a.layout.waveform.maxPeak, 0.8);
  assert.equal(a.layout.waveform.columns.length, 100);
  assert.equal(a.layout.thumbnailLayout.trimStartSec, 1);
  assert.equal(a.layout.thumbnailLayout.trimEndSec, 9);

  assert.equal(b.layout.clipHeightPx, DEFAULT_LAYOUT_OPTIONS.defaultClipHeightPx);
  assert.equal(b.layout.verticalSplit.thumbHeightPx, 44);
  assert.equal(b.layout.verticalSplit.waveHeightPx, 20);

  const expectedAKey = createLayoutCacheKey({
    clipId: 'a',
    clipWidthPx: 100,
    clipHeightPx: 80,
    pxPerSec: 10,
    trimStartSec: 1,
    trimEndSec: 9,
    peaksVersion: 1,
    options: DEFAULT_LAYOUT_OPTIONS,
  });
  assert.equal(a.cacheKey, expectedAKey);
});

test('computeTimelineLayout: scroll changes viewport key and screenX but not clip keys', () => {
  const pxPerSec = 10;
  const clips = [
    { id: 'a', startSec: 0, durationSec: 10, peaks: [0.2, 0.8], peaksVersion: 1 },
    { id: 'b', startSec: 10, durationSec: 10, peaks: [0.5], peaksVersion: 1 },
  ];
  const first = computeTimelineLayout({
    pxPerSec,
    viewport: { scrollLeftPx: 0, viewportWidthPx: 200 },
    clips,
  });
  const second = computeTimelineLayout({
    pxPerSec,
    viewport: { scrollLeftPx: 50, viewportWidthPx: 200 },
    clips,
  });

  assert.notEqual(first.viewportKey, second.viewportKey);
  assert.equal(second.clips[0].screenX, -50);
  assert.equal(second.clips[1].screenX, 50);
  assert.equal(second.clips[0].cacheKey, first.clips[0].cacheKey);
  assert.equal(second.clips[1].cacheKey, first.clips[1].cacheKey);
});

test('computeTimelineLayout: zoom change invalidates clip keys and width', () => {
  const clips = [
    { id: 'a', startSec: 0, durationSec: 10, peaks: [0.2, 0.8], peaksVersion: 1 },
  ];
  const atTen = computeTimelineLayout({
    pxPerSec: 10,
    viewport: { scrollLeftPx: 0, viewportWidthPx: 400 },
    clips,
  });
  const atTwenty = computeTimelineLayout({
    pxPerSec: 20,
    viewport: { scrollLeftPx: 0, viewportWidthPx: 400 },
    clips,
  });

  assert.notEqual(atTen.viewportKey, atTwenty.viewportKey);
  assert.notEqual(atTen.clips[0].cacheKey, atTwenty.clips[0].cacheKey);
  assert.equal(atTen.clips[0].widthPx, 100);
  assert.equal(atTwenty.clips[0].widthPx, 200);
  assert.equal(atTwenty.clips[0].layout.waveform.columns.length, 200);
});

test('computeTimelineLayout: default height options and viewport height apply', () => {
  const clips = [
    { id: 'a', startSec: 0, durationSec: 5, peaks: [0.5], peaksVersion: 1 },
    { id: 'b', startSec: 0, durationSec: 5, peaks: [0.5], peaksVersion: 1, heightPx: 120 },
  ];
  const viaOptions = computeTimelineLayout({
    pxPerSec: 20,
    viewport: { scrollLeftPx: 0, viewportWidthPx: 200 },
    clips,
    options: { defaultClipHeightPx: 90 },
  });
  assert.equal(viaOptions.clips[0].layout.clipHeightPx, 90);
  assert.equal(viaOptions.clips[1].layout.clipHeightPx, 120);

  const viaViewport = computeTimelineLayout({
    pxPerSec: 20,
    viewport: { scrollLeftPx: 0, viewportWidthPx: 200, heightPx: 70 },
    clips,
  });
  assert.equal(viaViewport.clips[0].layout.clipHeightPx, 70);
  assert.equal(viaViewport.clips[1].layout.clipHeightPx, 120);
});

test('computeTimelineLayout: handles non-array clips and invalid clips', () => {
  const empty = computeTimelineLayout({
    pxPerSec: 10,
    viewport: { scrollLeftPx: 0, viewportWidthPx: 100 },
    clips: null,
  });
  assert.deepEqual(empty.clips, []);
  assert.deepEqual(empty.skippedClipIds, []);

  const invalid = computeTimelineLayout({
    pxPerSec: 10,
    viewport: { scrollLeftPx: 0, viewportWidthPx: 100 },
    clips: [null, { id: 'bad', startSec: NaN, durationSec: 5 }],
  });
  assert.deepEqual(invalid.clips, []);
  assert.deepEqual(invalid.skippedClipIds, [null, 'bad']);
});
