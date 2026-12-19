// timeline-thumb-wave-layout.mjs
// Pure, deterministic layout math for timeline clip thumbnail strips and
// waveform overlays. No DOM, canvas, or Node-specific dependencies.
//
// Coordinate conventions:
// - Clip-local x/y pixels start at the clip's top-left (0, 0).
// - trimStartSec/trimEndSec describe the source media range shown by the clip.
// - Waveform peaks are non-negative amplitudes; negative/NaN values are treated as 0.

export const DEFAULT_LAYOUT_OPTIONS = Object.freeze({
  minClipWidthPx: 24,
  minThumbWidthPx: 48,
  thumbGapPx: 2,
  maxThumbnails: 100,
  thumbAreaRatio: 0.68,
  minThumbHeightPx: 16,
  minWaveHeightPx: 12,
  defaultClipHeightPx: 64,
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function formatNumber(value) {
  if (!isFiniteNumber(value)) return 'null';
  return String(Object.is(value, -0) ? 0 : value);
}

function sanitizePeak(value) {
  return isFiniteNumber(value) && value > 0 ? value : 0;
}

/**
 * Normalize partial options into a complete, sanitized option set.
 */
export function normalizeLayoutOptions(options = {}) {
  const source = options && typeof options === 'object' ? options : {};
  const pick = (key, predicate, transform = (v) => v) => {
    const value = source[key];
    return predicate(value) ? transform(value) : DEFAULT_LAYOUT_OPTIONS[key];
  };
  return Object.freeze({
    minClipWidthPx: pick('minClipWidthPx', (v) => isFiniteNumber(v) && v >= 0),
    minThumbWidthPx: pick('minThumbWidthPx', (v) => isFiniteNumber(v) && v > 0),
    thumbGapPx: pick('thumbGapPx', (v) => isFiniteNumber(v) && v >= 0),
    maxThumbnails: pick('maxThumbnails', (v) => isFiniteNumber(v) && v >= 1, (v) => Math.floor(v)),
    thumbAreaRatio: pick('thumbAreaRatio', isFiniteNumber, (v) => clamp(v, 0, 1)),
    minThumbHeightPx: pick('minThumbHeightPx', (v) => isFiniteNumber(v) && v >= 0),
    minWaveHeightPx: pick('minWaveHeightPx', (v) => isFiniteNumber(v) && v >= 0),
    defaultClipHeightPx: pick('defaultClipHeightPx', (v) => isFiniteNumber(v) && v > 0),
  });
}

/**
 * Compute thumbnail slot layout inside a clip.
 *
 * @param {object} input
 * @param {number} input.clipWidthPx Rendered clip width on the timeline.
 * @param {number} input.pxPerSec Timeline zoom in pixels per second.
 * @param {number} [input.trimStartSec=0] Source trim start.
 * @param {number} [input.trimEndSec] Source trim end. Falls back to
 *   trimStartSec + clipWidthPx / pxPerSec when missing/invalid.
 * @param {object} [input.options] Option overrides (flat option keys also accepted).
 */
export function computeThumbnailLayout({
  clipWidthPx,
  pxPerSec,
  trimStartSec = 0,
  trimEndSec,
  ...optionOverrides
} = {}) {
  const options = normalizeLayoutOptions(optionOverrides);
  const base = {
    thumbnails: [],
    count: 0,
    slotWidthPx: 0,
    gapPx: options.thumbGapPx,
    clipWidthPx: 0,
    trimStartSec: 0,
    trimEndSec: 0,
    omitted: true,
    reason: null,
    derivedTrim: false,
  };

  if (!isFiniteNumber(clipWidthPx) || clipWidthPx <= 0) {
    return { ...base, reason: 'invalid-width' };
  }
  const width = clipWidthPx;

  if (!isFiniteNumber(pxPerSec) || pxPerSec <= 0) {
    return { ...base, clipWidthPx: width, reason: 'invalid-zoom' };
  }

  const start = isFiniteNumber(trimStartSec) ? Math.max(0, trimStartSec) : 0;
  let derivedTrim = false;
  let end;
  if (isFiniteNumber(trimEndSec) && trimEndSec > start) {
    end = trimEndSec;
  } else {
    end = start + width / pxPerSec;
    derivedTrim = true;
  }
  const trimDurationSec = end - start;
  if (!(trimDurationSec > 0) || !Number.isFinite(trimDurationSec)) {
    return {
      ...base,
      clipWidthPx: width,
      trimStartSec: start,
      trimEndSec: end,
      derivedTrim,
      reason: 'invalid-trim',
    };
  }

  if (width < options.minClipWidthPx) {
    return {
      ...base,
      clipWidthPx: width,
      trimStartSec: start,
      trimEndSec: end,
      derivedTrim,
      reason: 'too-narrow',
    };
  }

  const gap = options.thumbGapPx;
  let count = Math.floor((width + gap) / (options.minThumbWidthPx + gap));
  if (!Number.isFinite(count) || count < 1) count = 1;
  if (count > options.maxThumbnails) count = options.maxThumbnails;

  const totalGap = gap * (count - 1);
  const slotWidth = (width - totalGap) / count;

  const thumbnails = [];
  for (let i = 0; i < count; i += 1) {
    const x = i * (slotWidth + gap);
    const sourceStartSec = clamp(start + (x / width) * trimDurationSec, start, end);
    const sourceEndSec = clamp(start + ((x + slotWidth) / width) * trimDurationSec, start, end);
    const sourceTimeSec = clamp(
      start + ((x + slotWidth / 2) / width) * trimDurationSec,
      start,
      end,
    );
    thumbnails.push({
      index: i,
      x,
      width: slotWidth,
      sourceTimeSec,
      sourceStartSec,
      sourceEndSec,
    });
  }

  return {
    thumbnails,
    count,
    slotWidthPx: slotWidth,
    gapPx: gap,
    clipWidthPx: width,
    trimStartSec: start,
    trimEndSec: end,
    omitted: false,
    reason: null,
    derivedTrim,
  };
}

/**
 * Map waveform peaks to pixel columns.
 * - Downsampling (more peaks than columns) keeps the maximum per column bucket.
 * - Upsampling (fewer peaks than columns) repeats each source peak across its
 *   assigned columns (nearest/floor mapping, no interpolation/averaging).
 * - Empty/invalid peaks produce zeros. Non-finite/negative peaks count as 0.
 *
 * @param {ArrayLike<number>} peaks
 * @param {number} widthPx
 * @returns {number[]}
 */
export function mapPeaksToColumns(peaks, widthPx) {
  const width = isFiniteNumber(widthPx) && widthPx > 0 ? Math.floor(widthPx) : 0;
  if (width <= 0) return [];

  const length =
    peaks && typeof peaks.length === 'number' && Number.isFinite(peaks.length)
      ? Math.max(0, Math.floor(peaks.length))
      : 0;
  if (length === 0) return new Array(width).fill(0);

  const columns = new Array(width);

  if (length >= width) {
    for (let col = 0; col < width; col += 1) {
      const startIdx = Math.floor((col * length) / width);
      let endIdx = Math.floor(((col + 1) * length) / width);
      if (endIdx <= startIdx) endIdx = startIdx + 1;
      if (endIdx > length) endIdx = length;
      let max = 0;
      for (let i = startIdx; i < endIdx; i += 1) {
        const value = sanitizePeak(peaks[i]);
        if (value > max) max = value;
      }
      columns[col] = max;
    }
  } else {
    for (let col = 0; col < width; col += 1) {
      const sourceIndex = Math.min(length - 1, Math.floor((col * length) / width));
      columns[col] = sanitizePeak(peaks[sourceIndex]);
    }
  }

  return columns;
}

/**
 * Split a clip's height into a top thumbnail area and a bottom waveform area.
 * Pixel heights are integers and always sum to the sanitized clip height.
 *
 * @param {object} input
 * @param {number} input.heightPx
 * @param {number} [input.thumbAreaRatio]
 * @param {number} [input.minThumbHeightPx]
 * @param {number} [input.minWaveHeightPx]
 */
export function computeVerticalSplit({
  heightPx,
  thumbAreaRatio,
  minThumbHeightPx,
  minWaveHeightPx,
  ...optionOverrides
} = {}) {
  const options = normalizeLayoutOptions({
    thumbAreaRatio,
    minThumbHeightPx,
    minWaveHeightPx,
    ...optionOverrides,
  });
  const ratio = options.thumbAreaRatio;
  const height = isFiniteNumber(heightPx) && heightPx > 0 ? Math.floor(heightPx) : 0;

  if (height <= 0) {
    return {
      heightPx: 0,
      thumbHeightPx: 0,
      waveHeightPx: 0,
      thumbY: 0,
      waveY: 0,
      thumbAreaRatio: ratio,
      waveAreaRatio: 1 - ratio,
    };
  }

  let thumbHeight = Math.round(height * ratio);
  if (height < options.minThumbHeightPx + options.minWaveHeightPx) {
    // Not enough room for both minimums: keep the ratio split without going negative.
    thumbHeight = clamp(thumbHeight, 0, height);
  } else {
    thumbHeight = clamp(
      thumbHeight,
      options.minThumbHeightPx,
      height - options.minWaveHeightPx,
    );
  }
  const waveHeight = height - thumbHeight;

  return {
    heightPx: height,
    thumbHeightPx: thumbHeight,
    waveHeightPx: waveHeight,
    thumbY: 0,
    waveY: thumbHeight,
    thumbAreaRatio: ratio,
    waveAreaRatio: 1 - ratio,
  };
}

/**
 * Compute everything needed to render a single clip's thumbnail strip and
 * waveform overlay in clip-local coordinates.
 */
export function computeClipOverlayLayout({
  clipWidthPx,
  clipHeightPx,
  pxPerSec,
  trimStartSec = 0,
  trimEndSec,
  peaks,
  ...optionOverrides
} = {}) {
  const options = normalizeLayoutOptions(optionOverrides);
  const safeWidth = isFiniteNumber(clipWidthPx) && clipWidthPx > 0 ? clipWidthPx : 0;
  const safeHeight =
    isFiniteNumber(clipHeightPx) && clipHeightPx > 0 ? Math.floor(clipHeightPx) : 0;

  const thumbnailLayout = computeThumbnailLayout({
    clipWidthPx,
    pxPerSec,
    trimStartSec,
    trimEndSec,
    ...options,
  });
  const verticalSplit = computeVerticalSplit({ heightPx: safeHeight, ...options });

  const waveformWidth = safeWidth > 0 ? Math.floor(safeWidth) : 0;
  const columns = mapPeaksToColumns(peaks, waveformWidth);
  let maxPeak = 0;
  for (const value of columns) {
    if (value > maxPeak) maxPeak = value;
  }
  const peakCount =
    peaks && typeof peaks.length === 'number' && Number.isFinite(peaks.length)
      ? Math.max(0, Math.floor(peaks.length))
      : 0;

  return {
    clipWidthPx: safeWidth,
    clipHeightPx: safeHeight,
    thumbnails: thumbnailLayout.thumbnails,
    thumbnailCount: thumbnailLayout.count,
    thumbnailLayout,
    verticalSplit,
    waveform: {
      y: verticalSplit.waveY,
      heightPx: verticalSplit.waveHeightPx,
      widthPx: columns.length,
      columns,
      maxPeak,
      peakCount,
    },
  };
}

function optionsKey(options) {
  return Object.keys(options)
    .sort()
    .map((key) => `${key}:${formatNumber(options[key])}`)
    .join(',');
}

function encodeId(value) {
  return value === null || value === undefined ? 'null' : encodeURIComponent(String(value));
}

/**
 * Build a stable cache key for a clip-local layout.
 * Scroll/viewport position is intentionally excluded: scrolling does not change
 * clip-local thumbnail/waveform geometry. Include `peaksVersion` and bump it
 * whenever peak data changes.
 */
export function createLayoutCacheKey({
  clipId = null,
  clipWidthPx,
  clipHeightPx,
  pxPerSec,
  trimStartSec = 0,
  trimEndSec,
  peaksVersion = null,
  options = {},
} = {}) {
  const normalized = normalizeLayoutOptions(options);
  return [
    'twl-v1',
    `clip=${encodeId(clipId)}`,
    `w=${formatNumber(clipWidthPx)}`,
    `h=${formatNumber(clipHeightPx)}`,
    `z=${formatNumber(pxPerSec)}`,
    `t0=${formatNumber(trimStartSec)}`,
    `t1=${formatNumber(trimEndSec)}`,
    `pv=${encodeId(peaksVersion)}`,
    `opt=${optionsKey(normalized)}`,
  ].join('|');
}

/**
 * Build a cache key for the visible viewport state (scroll/zoom changes).
 */
export function createViewportCacheKey({
  scrollLeftPx = 0,
  viewportWidthPx,
  widthPx,
  pxPerSec,
  overscanPx = 0,
} = {}) {
  const vw = viewportWidthPx ?? widthPx;
  return [
    'twv-v1',
    `scroll=${formatNumber(scrollLeftPx)}`,
    `vw=${formatNumber(vw)}`,
    `z=${formatNumber(pxPerSec)}`,
    `ov=${formatNumber(overscanPx)}`,
  ].join('|');
}

/**
 * True when a previously computed key differs from the next key.
 */
export function shouldRecomputeLayout(previousKey, nextKey) {
  return previousKey !== nextKey;
}

/**
 * Half-open overlap test between a clip and the viewport.
 * Clips merely touching a viewport edge are considered outside.
 */
export function isClipVisibleInViewport({
  startSec,
  durationSec,
  scrollLeftPx = 0,
  viewportWidthPx,
  widthPx,
  pxPerSec,
  overscanPx = 0,
} = {}) {
  const vw = viewportWidthPx ?? widthPx;
  if (!isFiniteNumber(startSec) || !isFiniteNumber(durationSec) || durationSec <= 0) {
    return false;
  }
  if (!isFiniteNumber(pxPerSec) || pxPerSec <= 0) return false;
  if (!isFiniteNumber(scrollLeftPx)) return false;
  if (!isFiniteNumber(vw) || vw <= 0) return false;

  const over = isFiniteNumber(overscanPx) && overscanPx > 0 ? overscanPx : 0;
  const clipLeft = startSec * pxPerSec - scrollLeftPx;
  const clipRight = (startSec + durationSec) * pxPerSec - scrollLeftPx;
  const viewLeft = -over;
  const viewRight = vw + over;

  return clipRight > viewLeft && clipLeft < viewRight;
}

/**
 * Filter clips to those overlapping the viewport, preserving input order.
 * Clips are expected to have `{ startSec, durationSec }`.
 */
export function filterVisibleClips(clips, viewport = {}) {
  if (!Array.isArray(clips)) return [];
  const vp = viewport && typeof viewport === 'object' ? viewport : {};
  const scrollLeftPx = vp.scrollLeftPx ?? 0;
  const viewportWidthPx = vp.viewportWidthPx ?? vp.widthPx;
  const overscanPx = vp.overscanPx ?? 0;
  return clips.filter(
    (clip) =>
      clip &&
      isClipVisibleInViewport({
        startSec: clip.startSec,
        durationSec: clip.durationSec,
        scrollLeftPx,
        viewportWidthPx,
        pxPerSec: vp.pxPerSec,
        overscanPx,
      }),
  );
}

/**
 * Compute layouts for all visible clips in a timeline viewport.
 * Non-visible/invalid clips are excluded and reported via `skippedClipIds`.
 */
export function computeTimelineLayout({
  pxPerSec,
  viewport = {},
  clips = [],
  options = {},
} = {}) {
  const normalizedOptions = normalizeLayoutOptions(options);
  const vp = viewport && typeof viewport === 'object' ? viewport : {};
  const scrollLeftPx = vp.scrollLeftPx ?? 0;
  const viewportWidthPx = vp.viewportWidthPx ?? vp.widthPx;
  const overscanPx = vp.overscanPx ?? 0;
  const viewportKey = createViewportCacheKey({
    scrollLeftPx,
    viewportWidthPx,
    pxPerSec,
    overscanPx,
  });

  const visibleClips = [];
  const skippedClipIds = [];
  if (!Array.isArray(clips)) {
    return { viewportKey, clips: visibleClips, skippedClipIds };
  }

  const defaultHeightPx = vp.heightPx ?? normalizedOptions.defaultClipHeightPx;

  for (const clip of clips) {
    if (!clip || typeof clip !== 'object') {
      skippedClipIds.push(null);
      continue;
    }
    const visible = isClipVisibleInViewport({
      startSec: clip.startSec,
      durationSec: clip.durationSec,
      scrollLeftPx,
      viewportWidthPx,
      pxPerSec,
      overscanPx,
    });
    if (!visible) {
      skippedClipIds.push(clip.id ?? null);
      continue;
    }

    const clipWidthPx = clip.durationSec * pxPerSec;
    const clipHeightPx = clip.heightPx ?? defaultHeightPx;
    const trimStartSec = clip.trimStartSec ?? 0;
    const trimEndSec = clip.trimEndSec ?? clip.durationSec;

    const layout = computeClipOverlayLayout({
      clipWidthPx,
      clipHeightPx,
      pxPerSec,
      trimStartSec,
      trimEndSec,
      peaks: clip.peaks,
      ...normalizedOptions,
    });
    const cacheKey = createLayoutCacheKey({
      clipId: clip.id ?? null,
      clipWidthPx,
      clipHeightPx,
      pxPerSec,
      trimStartSec,
      trimEndSec,
      peaksVersion: clip.peaksVersion ?? null,
      options: normalizedOptions,
    });

    visibleClips.push({
      id: clip.id ?? null,
      cacheKey,
      screenX: clip.startSec * pxPerSec - scrollLeftPx,
      widthPx: clipWidthPx,
      layout,
    });
  }

  return { viewportKey, clips: visibleClips, skippedClipIds };
}
