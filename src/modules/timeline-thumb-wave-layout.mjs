// 몬타컷 타임라인 클립 내부 썸네일 스트립 + 파형 오버레이 화면 배치 계산기
// 순수 함수, DOM/캔버스 의존 없음, 외부 의존성 없음, 입력을 변경하지 않는다.
// AI/API 소비자도 동일한 입력으로 동일한 배치를 계산할 수 있다.

export const DEFAULT_LAYOUT_OPTIONS = Object.freeze({
  thumbWidthPx: 80,       // 목표 썸네일 1장 폭(px)
  minClipWidthPx: 24,     // 이보다 좁은 클립은 썸네일 생략
  maxThumbsPerClip: 64,   // 클립당 최대 썸네일 수
  thumbGapPx: 0,          // 썸네일 간 간격(px)
  thumbRatio: 0.65,       // 클립 높이 중 썸네일 영역 비율(나머지는 파형)
  overscanPx: 0,          // 가시 판정 시 좌우 여유(px)
  clipHeightPx: 64,       // 세로 분할 기본 높이(px)
});

const EPS = 1e-6;

function issue(severity, code, message, extra = {}) {
  return { severity, code, message, ...extra };
}

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function round6(v) {
  return Math.round(v * 1e6) / 1e6;
}

function formatNum(v) {
  if (!isFiniteNum(v)) return 'NaN';
  const r = round6(v);
  return Object.is(r, -0) ? '0' : String(r);
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function normalizeOptions(raw) {
  const opts = { ...DEFAULT_LAYOUT_OPTIONS, ...(raw || {}) };
  const errors = [];
  if (!isFiniteNum(opts.thumbWidthPx) || opts.thumbWidthPx <= 0) {
    errors.push('thumbWidthPx must be a positive number');
  }
  if (!isFiniteNum(opts.minClipWidthPx) || opts.minClipWidthPx < 0) {
    errors.push('minClipWidthPx must be a non-negative number');
  }
  if (!Number.isInteger(opts.maxThumbsPerClip) || opts.maxThumbsPerClip <= 0) {
    errors.push('maxThumbsPerClip must be a positive integer');
  }
  if (!isFiniteNum(opts.thumbGapPx) || opts.thumbGapPx < 0) {
    errors.push('thumbGapPx must be a non-negative number');
  }
  if (!isFiniteNum(opts.thumbRatio) || opts.thumbRatio < 0 || opts.thumbRatio > 1) {
    errors.push('thumbRatio must be a number between 0 and 1');
  }
  if (!isFiniteNum(opts.overscanPx) || opts.overscanPx < 0) {
    errors.push('overscanPx must be a non-negative number');
  }
  if (!isFiniteNum(opts.clipHeightPx) || opts.clipHeightPx <= 0) {
    errors.push('clipHeightPx must be a positive number');
  }
  return { opts, errors };
}

/**
 * 클립 내부 썸네일 스트립 배치를 계산한다.
 * 썸네일은 클립 폭을 균등 분할한 슬롯에 배치되고, 원본 시각은 트림 구간의 각 슬롯 중앙이다.
 *
 * @param {object} input
 * @param {number} input.clipWidthPx 클립의 화면 픽셀 폭
 * @param {number} input.pxPerSec 줌(px/sec)
 * @param {number} input.trimStartSec 트림 시작(원본 초)
 * @param {number} input.trimEndSec 트림 끝(원본 초)
 * @param {object} [input.options]
 * @returns {{
 *   thumbnails: Array<{index:number,xPx:number,widthPx:number,sourceSec:number}>,
 *   count:number, omitted:boolean, reason:string|null,
 *   slotWidthPx:number, clipWidthPx:number, trimStartSec:number, trimEndSec:number,
 *   issues:Array<object>
 * }}
 */
export function planClipThumbnails(input = {}) {
  const { opts, errors: optionErrors } = normalizeOptions(input.options);
  const issues = [];
  for (const msg of optionErrors) {
    issues.push(issue('error', 'ERR_INVALID_OPTION', msg));
  }

  const clipWidthPx = input.clipWidthPx;
  const pxPerSec = input.pxPerSec;
  const trimStartSec = input.trimStartSec;
  const trimEndSec = input.trimEndSec;

  const base = {
    thumbnails: [],
    count: 0,
    omitted: true,
    reason: null,
    slotWidthPx: 0,
    clipWidthPx: isFiniteNum(clipWidthPx) ? clipWidthPx : 0,
    trimStartSec: isFiniteNum(trimStartSec) ? trimStartSec : 0,
    trimEndSec: isFiniteNum(trimEndSec) ? trimEndSec : 0,
    issues,
  };

  if (!isFiniteNum(clipWidthPx) || clipWidthPx <= 0) {
    issues.push(issue('error', 'ERR_INVALID_WIDTH', 'clipWidthPx must be a positive finite number'));
    return { ...base, reason: 'invalid-width' };
  }
  if (!isFiniteNum(pxPerSec) || pxPerSec <= 0) {
    issues.push(issue('error', 'ERR_INVALID_ZOOM', 'pxPerSec must be a positive finite number'));
    return { ...base, reason: 'invalid-zoom' };
  }
  if (!isFiniteNum(trimStartSec) || trimStartSec < 0) {
    issues.push(issue('error', 'ERR_INVALID_TRIM', 'trimStartSec must be a non-negative finite number'));
    return { ...base, reason: 'invalid-trim' };
  }
  if (!isFiniteNum(trimEndSec) || trimEndSec <= trimStartSec) {
    issues.push(issue('error', 'ERR_INVALID_TRIM', 'trimEndSec must be greater than trimStartSec'));
    return { ...base, reason: 'invalid-trim' };
  }
  if (optionErrors.length > 0) {
    return { ...base, reason: 'invalid-option' };
  }

  const durationSec = trimEndSec - trimStartSec;

  if (clipWidthPx < opts.minClipWidthPx) {
    issues.push(issue('info', 'INFO_TOO_NARROW', 'clip is narrower than minClipWidthPx; thumbnails omitted'));
    return { ...base, omitted: true, reason: 'too-narrow', trimEndSec };
  }

  const step = opts.thumbWidthPx + opts.thumbGapPx;
  let count = Math.floor(clipWidthPx / step);
  if (count < 1) count = 1;
  if (count > opts.maxThumbsPerClip) count = opts.maxThumbsPerClip;

  const slotWidthPx = clipWidthPx / count;
  const thumbWidthPx = Math.max(1, slotWidthPx - opts.thumbGapPx);

  const thumbnails = [];
  for (let i = 0; i < count; i += 1) {
    const sourceSec = round6(trimStartSec + ((i + 0.5) / count) * durationSec);
    thumbnails.push({
      index: i,
      xPx: round6(i * slotWidthPx),
      widthPx: round6(thumbWidthPx),
      sourceSec,
    });
  }

  return {
    thumbnails,
    count,
    omitted: false,
    reason: null,
    slotWidthPx: round6(slotWidthPx),
    clipWidthPx,
    trimStartSec,
    trimEndSec,
    issues,
  };
}

/**
 * 파형 피크 배열을 픽셀 열 단위로 매핑한다.
 * 축소 시 각 열은 담당 구간의 최대 진폭을 보존하고, 확대 시 피크를 반복 배치한다.
 *
 * @param {object} input
 * @param {number[]} input.peaks 0..1(또는 0 이상) 진폭 배열
 * @param {number} input.widthPx 대상 열 수(픽셀 폭)
 * @returns {{columns:number[], widthPx:number, peakCount:number, maxPeak:number, issues:Array<object>}}
 */
export function mapPeaksToColumns(input = {}) {
  const issues = [];
  const peaks = input.peaks;
  const widthPx = input.widthPx;

  if (!isFiniteNum(widthPx) || widthPx <= 0) {
    issues.push(issue('error', 'ERR_INVALID_WIDTH', 'widthPx must be a positive finite number'));
    return { columns: [], widthPx: 0, peakCount: Array.isArray(peaks) ? peaks.length : 0, maxPeak: 0, issues };
  }

  const columns = Math.max(1, Math.round(widthPx));

  if (!Array.isArray(peaks) || peaks.length === 0) {
    issues.push(issue('error', 'ERR_EMPTY_PEAKS', 'peaks must be a non-empty array'));
    return { columns: [], widthPx: columns, peakCount: 0, maxPeak: 0, issues };
  }

  const clean = new Array(peaks.length);
  let badCount = 0;
  for (let i = 0; i < peaks.length; i += 1) {
    const v = peaks[i];
    if (!isFiniteNum(v)) {
      badCount += 1;
      clean[i] = 0;
    } else {
      clean[i] = v < 0 ? 0 : v;
    }
  }
  if (badCount > 0) {
    issues.push(issue('warning', 'WARN_NON_FINITE_PEAK', `${badCount} non-finite peak(s) treated as 0`, { count: badCount }));
  }

  const out = new Array(columns);
  const n = clean.length;
  if (n >= columns) {
    for (let c = 0; c < columns; c += 1) {
      const start = Math.floor((c * n) / columns);
      let end = Math.floor(((c + 1) * n) / columns);
      if (end <= start) end = start + 1;
      let m = 0;
      for (let i = start; i < end && i < n; i += 1) {
        if (clean[i] > m) m = clean[i];
      }
      out[c] = m;
    }
  } else {
    for (let c = 0; c < columns; c += 1) {
      const src = Math.floor((c * n) / columns);
      out[c] = clean[Math.min(n - 1, src)];
    }
  }

  let maxPeak = 0;
  for (const v of out) if (v > maxPeak) maxPeak = v;

  return { columns: out, widthPx: columns, peakCount: n, maxPeak, issues };
}

/**
 * 클립 높이를 썸네일 영역과 파형 영역으로 세로 분할한다.
 * 정수 픽셀 경계를 보장하고 두 영역 높이의 합은 totalHeightPx와 같다.
 *
 * @param {object} input
 * @param {number} input.heightPx 클립 전체 높이(px)
 * @param {number} [input.thumbRatio] 썸네일 영역 비율(0..1)
 * @returns {{
 *   totalHeightPx:number, thumbRatio:number,
 *   thumb:{yPx:number,heightPx:number},
 *   wave:{yPx:number,heightPx:number},
 *   issues:Array<object>
 * }}
 */
export function splitClipAreas(input = {}) {
  const issues = [];
  const heightPx = input.heightPx;
  let ratio = input.thumbRatio === undefined ? DEFAULT_LAYOUT_OPTIONS.thumbRatio : input.thumbRatio;

  if (!isFiniteNum(heightPx) || heightPx <= 0) {
    issues.push(issue('error', 'ERR_INVALID_HEIGHT', 'heightPx must be a positive finite number'));
    return {
      totalHeightPx: 0,
      thumbRatio: ratio,
      thumb: { yPx: 0, heightPx: 0 },
      wave: { yPx: 0, heightPx: 0 },
      issues,
    };
  }
  if (!isFiniteNum(ratio) || ratio < 0 || ratio > 1) {
    issues.push(issue('warning', 'WARN_INVALID_RATIO', 'thumbRatio out of [0,1]; clamped'));
    ratio = isFiniteNum(ratio) ? clamp(ratio, 0, 1) : DEFAULT_LAYOUT_OPTIONS.thumbRatio;
  }

  const total = Math.max(1, Math.round(heightPx));
  const thumbHeight = clamp(Math.round(total * ratio), 0, total);
  const waveHeight = total - thumbHeight;

  return {
    totalHeightPx: total,
    thumbRatio: ratio,
    thumb: { yPx: 0, heightPx: thumbHeight },
    wave: { yPx: thumbHeight, heightPx: waveHeight },
    issues,
  };
}

/**
 * 스크롤·줌·옵션 변경 시 재계산 필요 여부를 판정할 캐시 키를 만든다.
 * 같은 배치 입력이면 항상 같은 문자열을 반환한다.
 */
export function createLayoutCacheKey(input = {}) {
  const { opts, errors } = normalizeOptions(input.options);
  const parts = [
    'v1',
    `scroll=${formatNum(input.scrollLeftPx)}`,
    `vw=${formatNum(input.viewportWidthPx)}`,
    `pps=${formatNum(input.pxPerSec)}`,
    `h=${formatNum(input.heightPx === undefined ? opts.clipHeightPx : input.heightPx)}`,
    `tw=${formatNum(opts.thumbWidthPx)}`,
    `min=${formatNum(opts.minClipWidthPx)}`,
    `max=${opts.maxThumbsPerClip}`,
    `gap=${formatNum(opts.thumbGapPx)}`,
    `ratio=${formatNum(opts.thumbRatio)}`,
    `ov=${formatNum(opts.overscanPx)}`,
  ];
  if (errors.length > 0) parts.push('optErr=1');
  return parts.join('|');
}

/** 이전/다음 캐시 키 비교. 이전 키가 없으면 항상 재계산. */
export function needsRecompute(prevKey, nextKey) {
  if (prevKey === null || prevKey === undefined) return true;
  return prevKey !== nextKey;
}

/**
 * 가시 구간(뷰포트 ± overscan)과 겹치는 클립만 걸러낸다.
 * 클립은 { id?, startSec, durationSec } 형태이며 원본 배열/객체를 변경하지 않는다.
 */
export function filterVisibleClips(input = {}) {
  const issues = [];
  const clipsIn = Array.isArray(input.clips) ? input.clips : [];
  const scrollLeftPx = input.scrollLeftPx;
  const viewportWidthPx = input.viewportWidthPx;
  const pxPerSec = input.pxPerSec;
  const overscanPx = input.overscanPx === undefined ? 0 : input.overscanPx;

  if (!isFiniteNum(scrollLeftPx) || scrollLeftPx < 0) {
    issues.push(issue('error', 'ERR_INVALID_VIEWPORT', 'scrollLeftPx must be a non-negative finite number'));
    return { clips: [], indices: [], issues };
  }
  if (!isFiniteNum(viewportWidthPx) || viewportWidthPx <= 0) {
    issues.push(issue('error', 'ERR_INVALID_VIEWPORT', 'viewportWidthPx must be a positive finite number'));
    return { clips: [], indices: [], issues };
  }
  if (!isFiniteNum(pxPerSec) || pxPerSec <= 0) {
    issues.push(issue('error', 'ERR_INVALID_ZOOM', 'pxPerSec must be a positive finite number'));
    return { clips: [], indices: [], issues };
  }
  if (!isFiniteNum(overscanPx) || overscanPx < 0) {
    issues.push(issue('error', 'ERR_INVALID_OPTION', 'overscanPx must be a non-negative finite number'));
    return { clips: [], indices: [], issues };
  }

  const viewLeft = scrollLeftPx - overscanPx;
  const viewRight = scrollLeftPx + viewportWidthPx + overscanPx;
  const visible = [];
  const indices = [];

  for (let i = 0; i < clipsIn.length; i += 1) {
    const clip = clipsIn[i];
    if (!clip || !isFiniteNum(clip.startSec) || !isFiniteNum(clip.durationSec) || clip.durationSec <= 0) {
      issues.push(issue('warning', 'WARN_INVALID_CLIP', `clip at index ${i} is invalid and skipped`, { index: i }));
      continue;
    }
    const left = clip.startSec * pxPerSec;
    const right = (clip.startSec + clip.durationSec) * pxPerSec;
    if (right > viewLeft && left < viewRight) {
      visible.push(clip);
      indices.push(i);
    }
  }

  return { clips: visible, indices, issues };
}

/**
 * 타임라인 뷰포트 기준으로 가시 클립들의 썸네일·파형·세로 분할 배치를 한 번에 계산한다.
 *
 * @param {object} input
 * @param {Array<{id?:string,startSec:number,durationSec:number,sourceStartSec?:number,peaks?:number[]}>} input.clips
 * @param {{scrollLeftPx:number,viewportWidthPx:number,heightPx?:number}} input.viewport
 * @param {number} input.pxPerSec
 * @param {object} [input.options]
 */
export function planTimelineLayout(input = {}) {
  const issues = [];
  const viewport = input.viewport || {};
  const { opts, errors: optionErrors } = normalizeOptions(input.options);
  for (const msg of optionErrors) {
    issues.push(issue('error', 'ERR_INVALID_OPTION', msg));
  }

  const heightPx = viewport.heightPx === undefined ? opts.clipHeightPx : viewport.heightPx;
  const cacheKey = createLayoutCacheKey({
    scrollLeftPx: viewport.scrollLeftPx,
    viewportWidthPx: viewport.viewportWidthPx,
    pxPerSec: input.pxPerSec,
    heightPx,
    options: opts,
  });

  const filtered = filterVisibleClips({
    clips: input.clips,
    scrollLeftPx: viewport.scrollLeftPx,
    viewportWidthPx: viewport.viewportWidthPx,
    pxPerSec: input.pxPerSec,
    overscanPx: opts.overscanPx,
  });
  issues.push(...filtered.issues);

  const areas = splitClipAreas({ heightPx, thumbRatio: opts.thumbRatio });
  issues.push(...areas.issues);

  const laidOut = [];
  for (const clip of filtered.clips) {
    const sourceStartSec = isFiniteNum(clip.sourceStartSec) ? clip.sourceStartSec : 0;
    const clipWidthPx = clip.durationSec * input.pxPerSec;
    const xPx = round6(clip.startSec * input.pxPerSec - viewport.scrollLeftPx);

    const thumbs = planClipThumbnails({
      clipWidthPx,
      pxPerSec: input.pxPerSec,
      trimStartSec: sourceStartSec,
      trimEndSec: sourceStartSec + clip.durationSec,
      options: opts,
    });

    const waveWidthPx = Math.max(1, Math.round(clipWidthPx));
    const wave = mapPeaksToColumns({ peaks: clip.peaks, widthPx: waveWidthPx });

    laidOut.push({
      id: clip.id ?? null,
      xPx,
      widthPx: round6(clipWidthPx),
      startSec: clip.startSec,
      durationSec: clip.durationSec,
      sourceStartSec,
      thumbnails: thumbs.thumbnails,
      thumbnailCount: thumbs.count,
      thumbnailsOmitted: thumbs.omitted,
      thumbnailReason: thumbs.reason,
      waveColumns: wave.columns,
      areas,
    });
  }

  return {
    cacheKey,
    pxPerSec: input.pxPerSec,
    viewport: {
      scrollLeftPx: viewport.scrollLeftPx,
      viewportWidthPx: viewport.viewportWidthPx,
      heightPx: areas.totalHeightPx,
    },
    clips: laidOut,
    clipCount: laidOut.length,
    issues,
  };
}

export default {
  DEFAULT_LAYOUT_OPTIONS,
  planClipThumbnails,
  mapPeaksToColumns,
  splitClipAreas,
  createLayoutCacheKey,
  needsRecompute,
  filterVisibleClips,
  planTimelineLayout,
};
