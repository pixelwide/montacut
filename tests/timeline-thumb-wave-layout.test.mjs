import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LAYOUT_OPTIONS,
  planClipThumbnails,
  mapPeaksToColumns,
  splitClipAreas,
  createLayoutCacheKey,
  needsRecompute,
  filterVisibleClips,
  planTimelineLayout,
} from '../src/modules/timeline-thumb-wave-layout.mjs';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !~= ${b}`);

test('planClipThumbnails: 넓은 클립은 결정적으로 균등 분할된다', () => {
  const input = { clipWidthPx: 400, pxPerSec: 100, trimStartSec: 2, trimEndSec: 10 };
  const a = planClipThumbnails(input);
  const b = planClipThumbnails(input);
  assert.deepEqual(a, b);
  assert.equal(a.omitted, false);
  assert.equal(a.count, 5); // floor(400 / 80)
  assert.equal(a.thumbnails.length, 5);
  assert.equal(a.slotWidthPx, 80);
  a.thumbnails.forEach((t, i) => {
    assert.equal(t.index, i);
    near(t.xPx, i * 80);
    near(t.widthPx, 80);
    near(t.sourceSec, 2 + ((i + 0.5) / 5) * 8);
  });
});

test('planClipThumbnails: 썸네일 원본 시각은 트림 구간 안에 머문다', () => {
  const r = planClipThumbnails({ clipWidthPx: 250, pxPerSec: 50, trimStartSec: 3.5, trimEndSec: 9.5 });
  assert.ok(r.count >= 1);
  for (const t of r.thumbnails) {
    assert.ok(t.sourceSec > 3.5 && t.sourceSec < 9.5);
  }
});

test('planClipThumbnails: 최소 폭 미만이면 생략된다', () => {
  const r = planClipThumbnails({
    clipWidthPx: 23.9, pxPerSec: 10, trimStartSec: 0, trimEndSec: 5,
    options: { minClipWidthPx: 24 },
  });
  assert.equal(r.omitted, true);
  assert.equal(r.reason, 'too-narrow');
  assert.equal(r.count, 0);
  assert.deepEqual(r.thumbnails, []);
  assert.ok(r.issues.some((x) => x.code === 'INFO_TOO_NARROW'));
});

test('planClipThumbnails: 최소 폭 경계값은 썸네일 1장을 만든다', () => {
  const r = planClipThumbnails({
    clipWidthPx: 24, pxPerSec: 10, trimStartSec: 0, trimEndSec: 5,
    options: { minClipWidthPx: 24 },
  });
  assert.equal(r.omitted, false);
  assert.equal(r.count, 1);
  near(r.thumbnails[0].sourceSec, 2.5);
});

test('planClipThumbnails: maxThumbsPerClip 상한이 적용된다', () => {
  const r = planClipThumbnails({
    clipWidthPx: 10000, pxPerSec: 100, trimStartSec: 0, trimEndSec: 100,
    options: { maxThumbsPerClip: 4 },
  });
  assert.equal(r.count, 4);
  assert.equal(r.thumbnails.length, 4);
  near(r.thumbnails[3].xPx, 7500);
});

test('planClipThumbnails: gap이 있으면 썸네일 폭에서 간격이 빠진다', () => {
  const r = planClipThumbnails({
    clipWidthPx: 300, pxPerSec: 100, trimStartSec: 0, trimEndSec: 3,
    options: { thumbWidthPx: 90, thumbGapPx: 10, maxThumbsPerClip: 10 },
  });
  assert.equal(r.count, 3);
  near(r.slotWidthPx, 100);
  near(r.thumbnails[0].widthPx, 90);
  near(r.thumbnails[1].xPx, 100);
});

test('planClipThumbnails: 0 이하/NaN 폭 방어', () => {
  for (const clipWidthPx of [0, -10, NaN, Infinity, '100', undefined]) {
    const r = planClipThumbnails({ clipWidthPx, pxPerSec: 10, trimStartSec: 0, trimEndSec: 2 });
    assert.equal(r.omitted, true);
    assert.equal(r.reason, 'invalid-width');
    assert.equal(r.count, 0);
    assert.ok(r.issues.some((x) => x.code === 'ERR_INVALID_WIDTH'));
  }
});

test('planClipThumbnails: NaN/0 이하 줌 방어', () => {
  for (const pxPerSec of [0, -1, NaN, Infinity]) {
    const r = planClipThumbnails({ clipWidthPx: 100, pxPerSec, trimStartSec: 0, trimEndSec: 2 });
    assert.equal(r.reason, 'invalid-zoom');
    assert.ok(r.issues.some((x) => x.code === 'ERR_INVALID_ZOOM'));
  }
});

test('planClipThumbnails: 잘못된 트림 구간 방어', () => {
  const bad = [
    { trimStartSec: 5, trimEndSec: 5 },
    { trimStartSec: 5, trimEndSec: 4 },
    { trimStartSec: -1, trimEndSec: 4 },
    { trimStartSec: 0, trimEndSec: NaN },
    { trimStartSec: NaN, trimEndSec: 4 },
  ];
  for (const t of bad) {
    const r = planClipThumbnails({ clipWidthPx: 100, pxPerSec: 10, ...t });
    assert.equal(r.reason, 'invalid-trim');
    assert.ok(r.issues.some((x) => x.code === 'ERR_INVALID_TRIM'));
  }
});

test('planClipThumbnails: 잘못된 옵션 방어', () => {
  const r = planClipThumbnails({
    clipWidthPx: 100, pxPerSec: 10, trimStartSec: 0, trimEndSec: 2,
    options: { thumbWidthPx: 0, thumbRatio: 2 },
  });
  assert.equal(r.reason, 'invalid-option');
  assert.equal(r.issues.filter((x) => x.code === 'ERR_INVALID_OPTION').length, 2);
});

test('mapPeaksToColumns: 축소 시 각 열이 구간 최대값을 보존한다', () => {
  const peaks = [0.1, 0.9, 0.2, 0.3, 0.4, 0.8, 0.05];
  const r = mapPeaksToColumns({ peaks, widthPx: 3 });
  assert.deepEqual(r.columns, [0.9, 0.3, 0.8]);
  assert.equal(r.maxPeak, 0.9);
  assert.equal(r.issues.length, 0);
  assert.equal(r.peakCount, 7);
});

test('mapPeaksToColumns: 나누어떨어지지 않는 축소도 전체 최대값을 잃지 않는다', () => {
  const peaks = [0.2, 0.2, 0.2, 0.95, 0.1, 0.1, 0.1];
  const r = mapPeaksToColumns({ peaks, widthPx: 4 });
  assert.equal(r.columns.length, 4);
  assert.equal(Math.max(...r.columns), 0.95);
  assert.equal(r.columns.reduce((a, b) => Math.max(a, b), 0), 0.95);
});

test('mapPeaksToColumns: 확대 시 피크를 반복 배치하고 최대값을 보존한다', () => {
  const peaks = [0.2, 0.7];
  const r = mapPeaksToColumns({ peaks, widthPx: 6 });
  assert.deepEqual(r.columns, [0.2, 0.2, 0.2, 0.7, 0.7, 0.7]);
  assert.equal(r.maxPeak, 0.7);
});

test('mapPeaksToColumns: 1개 피크를 여러 열로 확대', () => {
  const r = mapPeaksToColumns({ peaks: [0.5], widthPx: 4 });
  assert.deepEqual(r.columns, [0.5, 0.5, 0.5, 0.5]);
});

test('mapPeaksToColumns: 빈 피크 배열 방어', () => {
  const r = mapPeaksToColumns({ peaks: [], widthPx: 10 });
  assert.deepEqual(r.columns, []);
  assert.equal(r.widthPx, 10);
  assert.ok(r.issues.some((x) => x.code === 'ERR_EMPTY_PEAKS'));
  const r2 = mapPeaksToColumns({ peaks: null, widthPx: 10 });
  assert.ok(r2.issues.some((x) => x.code === 'ERR_EMPTY_PEAKS'));
});

test('mapPeaksToColumns: 0 이하/NaN 폭 방어', () => {
  for (const widthPx of [0, -5, NaN, Infinity]) {
    const r = mapPeaksToColumns({ peaks: [0.5], widthPx });
    assert.deepEqual(r.columns, []);
    assert.ok(r.issues.some((x) => x.code === 'ERR_INVALID_WIDTH'));
  }
});

test('mapPeaksToColumns: NaN/음수 피크는 0으로 정규화하고 경고한다', () => {
  const r = mapPeaksToColumns({ peaks: [NaN, -0.5, 0.8], widthPx: 3 });
  assert.deepEqual(r.columns, [0, 0, 0.8]);
  assert.ok(r.issues.some((x) => x.code === 'WARN_NON_FINITE_PEAK'));
});

test('mapPeaksToColumns: 소수 폭은 반올림한 열 수로 계산한다', () => {
  const r = mapPeaksToColumns({ peaks: [0.1, 0.2, 0.3, 0.4], widthPx: 2.6 });
  assert.equal(r.widthPx, 3);
  assert.equal(r.columns.length, 3);
});

test('splitClipAreas: 세로 분할은 정수 경계이고 합이 전체 높이와 같다', () => {
  const r = splitClipAreas({ heightPx: 101, thumbRatio: 0.65 });
  assert.equal(r.totalHeightPx, 101);
  assert.equal(r.thumb.yPx, 0);
  assert.equal(r.wave.yPx, r.thumb.heightPx);
  assert.equal(r.thumb.heightPx + r.wave.heightPx, 101);
  assert.ok(Number.isInteger(r.thumb.heightPx));
  assert.equal(r.thumb.heightPx, Math.round(101 * 0.65));
  assert.equal(r.issues.length, 0);
});

test('splitClipAreas: 비율 0과 1 경계', () => {
  const zero = splitClipAreas({ heightPx: 80, thumbRatio: 0 });
  assert.deepEqual(zero.thumb, { yPx: 0, heightPx: 0 });
  assert.deepEqual(zero.wave, { yPx: 0, heightPx: 80 });
  const one = splitClipAreas({ heightPx: 80, thumbRatio: 1 });
  assert.deepEqual(one.thumb, { yPx: 0, heightPx: 80 });
  assert.deepEqual(one.wave, { yPx: 80, heightPx: 0 });
});

test('splitClipAreas: 잘못된 비율은 보정하고 경고한다', () => {
  const r = splitClipAreas({ heightPx: 100, thumbRatio: 1.5 });
  assert.equal(r.thumbRatio, 1);
  assert.equal(r.wave.heightPx, 0);
  assert.ok(r.issues.some((x) => x.code === 'WARN_INVALID_RATIO'));
  const r2 = splitClipAreas({ heightPx: 100, thumbRatio: NaN });
  assert.equal(r2.thumbRatio, DEFAULT_LAYOUT_OPTIONS.thumbRatio);
  assert.ok(r2.issues.some((x) => x.code === 'WARN_INVALID_RATIO'));
});

test('splitClipAreas: 0 이하/NaN 높이 방어', () => {
  for (const heightPx of [0, -20, NaN, Infinity]) {
    const r = splitClipAreas({ heightPx });
    assert.equal(r.totalHeightPx, 0);
    assert.deepEqual(r.thumb, { yPx: 0, heightPx: 0 });
    assert.deepEqual(r.wave, { yPx: 0, heightPx: 0 });
    assert.ok(r.issues.some((x) => x.code === 'ERR_INVALID_HEIGHT'));
  }
});

test('createLayoutCacheKey: 동일 입력은 동일 키, 스크롤/줌/옵션 변경 시 키 변경', () => {
  const base = {
    scrollLeftPx: 120, viewportWidthPx: 800, pxPerSec: 50, heightPx: 64,
    options: { thumbWidthPx: 80, thumbRatio: 0.65 },
  };
  const k1 = createLayoutCacheKey(base);
  const k2 = createLayoutCacheKey({ ...base, options: { ...base.options } });
  assert.equal(k1, k2);
  assert.notEqual(k1, createLayoutCacheKey({ ...base, scrollLeftPx: 121 }));
  assert.notEqual(k1, createLayoutCacheKey({ ...base, pxPerSec: 51 }));
  assert.notEqual(k1, createLayoutCacheKey({ ...base, viewportWidthPx: 801 }));
  assert.notEqual(k1, createLayoutCacheKey({ ...base, heightPx: 65 }));
  assert.notEqual(k1, createLayoutCacheKey({ ...base, options: { ...base.options, thumbRatio: 0.5 } }));
});

test('createLayoutCacheKey: 부동소수점 잡음은 반올림해 같은 키로 만든다', () => {
  const a = createLayoutCacheKey({ scrollLeftPx: 10.0000000001, viewportWidthPx: 800, pxPerSec: 50 });
  const b = createLayoutCacheKey({ scrollLeftPx: 10, viewportWidthPx: 800, pxPerSec: 50 });
  assert.equal(a, b);
});

test('needsRecompute: 이전 키 없음/변경/동일 판정', () => {
  assert.equal(needsRecompute(null, 'k1'), true);
  assert.equal(needsRecompute(undefined, 'k1'), true);
  assert.equal(needsRecompute('k1', 'k1'), false);
  assert.equal(needsRecompute('k1', 'k2'), true);
});

test('filterVisibleClips: 가시 구간 밖 클립을 제외하고 경계 접촉은 제외한다', () => {
  const clips = [
    { id: 'a', startSec: 0, durationSec: 2 },   // 0..200px
    { id: 'b', startSec: 2, durationSec: 2 },   // 200..400px
    { id: 'c', startSec: 4, durationSec: 2 },   // 400..600px
    { id: 'd', startSec: 6, durationSec: 2 },   // 600..800px
  ];
  const r = filterVisibleClips({
    clips, scrollLeftPx: 200, viewportWidthPx: 400, pxPerSec: 100,
  });
  assert.deepEqual(r.clips.map((c) => c.id), ['b', 'c']);
  assert.deepEqual(r.indices, [1, 2]);
  assert.equal(r.issues.length, 0);
});

test('filterVisibleClips: overscan으로 화면 밖 인접 클립을 포함한다', () => {
  const clips = [
    { id: 'a', startSec: 0, durationSec: 2 },   // 0..200px
    { id: 'b', startSec: 5, durationSec: 1 },   // 500..600px
    { id: 'c', startSec: 12, durationSec: 1 },  // 1200..1300px
  ];
  const r = filterVisibleClips({
    clips, scrollLeftPx: 200, viewportWidthPx: 400, pxPerSec: 100, overscanPx: 100,
  });
  assert.deepEqual(r.clips.map((c) => c.id), ['a', 'b']);
});

test('filterVisibleClips: 잘못된 뷰포트/줌 방어와 잘못된 클립 스킵', () => {
  const clips = [{ id: 'bad', startSec: NaN, durationSec: 2 }, { id: 'ok', startSec: 0, durationSec: 1 }];
  const r = filterVisibleClips({ clips, scrollLeftPx: 0, viewportWidthPx: 100, pxPerSec: 100 });
  assert.deepEqual(r.clips.map((c) => c.id), ['ok']);
  assert.ok(r.issues.some((x) => x.code === 'WARN_INVALID_CLIP' && x.index === 0));

  const bad = filterVisibleClips({ clips, scrollLeftPx: -1, viewportWidthPx: 100, pxPerSec: 100 });
  assert.deepEqual(bad.clips, []);
  assert.ok(bad.issues.some((x) => x.code === 'ERR_INVALID_VIEWPORT'));
  const bad2 = filterVisibleClips({ clips, scrollLeftPx: 0, viewportWidthPx: 100, pxPerSec: 0 });
  assert.ok(bad2.issues.some((x) => x.code === 'ERR_INVALID_ZOOM'));
});

test('planTimelineLayout: 가시 클립만 배치하고 썸네일·파형·분할을 채운다', () => {
  const clips = [
    {
      id: 'c1', startSec: 0, durationSec: 4, sourceStartSec: 10,
      peaks: [0.1, 0.9, 0.2, 0.4],
    },
    {
      id: 'c2', startSec: 100, durationSec: 4, sourceStartSec: 0,
      peaks: [0.5, 0.5],
    },
  ];
  const input = {
    clips,
    viewport: { scrollLeftPx: 0, viewportWidthPx: 800, heightPx: 100 },
    pxPerSec: 100,
    options: { thumbWidthPx: 100, thumbRatio: 0.7, maxThumbsPerClip: 10 },
  };
  const frozen = JSON.stringify(input);
  const r = planTimelineLayout(input);
  assert.equal(JSON.stringify(input), frozen); // 입력 불변

  assert.equal(r.clipCount, 1);
  const clip = r.clips[0];
  assert.equal(clip.id, 'c1');
  assert.equal(clip.xPx, 0);
  assert.equal(clip.widthPx, 400);
  assert.equal(clip.thumbnailCount, 4); // floor(400/100)
  near(clip.thumbnails[0].sourceSec, 10 + 0.5);
  near(clip.thumbnails[3].sourceSec, 10 + 3.5);
  assert.equal(clip.waveColumns.length, 400);
  assert.equal(Math.max(...clip.waveColumns), 0.9);
  assert.equal(clip.areas.thumb.heightPx, 70);
  assert.equal(clip.areas.wave.heightPx, 30);
  assert.equal(clip.areas.wave.yPx, 70);
  assert.ok(r.issues.every((x) => x.severity !== 'error'));
});

test('planTimelineLayout: 스크롤/줌 변경 시 캐시 키가 달라진다', () => {
  const clips = [{ id: 'c1', startSec: 0, durationSec: 10, peaks: [0.2, 0.8] }];
  const a = planTimelineLayout({
    clips, viewport: { scrollLeftPx: 0, viewportWidthPx: 500 }, pxPerSec: 50,
  });
  const b = planTimelineLayout({
    clips, viewport: { scrollLeftPx: 0, viewportWidthPx: 500 }, pxPerSec: 50,
  });
  const c = planTimelineLayout({
    clips, viewport: { scrollLeftPx: 100, viewportWidthPx: 500 }, pxPerSec: 50,
  });
  const d = planTimelineLayout({
    clips, viewport: { scrollLeftPx: 0, viewportWidthPx: 500 }, pxPerSec: 100,
  });
  assert.equal(a.cacheKey, b.cacheKey);
  assert.equal(needsRecompute(a.cacheKey, b.cacheKey), false);
  assert.equal(needsRecompute(a.cacheKey, c.cacheKey), true);
  assert.equal(needsRecompute(a.cacheKey, d.cacheKey), true);
});

test('planTimelineLayout: 좁은 클립은 썸네일 생략하고 파형 열은 유지된다', () => {
  const r = planTimelineLayout({
    clips: [{ id: 'tiny', startSec: 0, durationSec: 0.1, peaks: [0.5] }],
    viewport: { scrollLeftPx: 0, viewportWidthPx: 500, heightPx: 80 },
    pxPerSec: 100, // 10px < 24px
  });
  assert.equal(r.clipCount, 1);
  assert.equal(r.clips[0].thumbnailsOmitted, true);
  assert.equal(r.clips[0].thumbnailReason, 'too-narrow');
  assert.equal(r.clips[0].waveColumns.length, 10);
  assert.ok(r.clips[0].thumbnailReason === 'too-narrow');
});

test('planTimelineLayout: 잘못된 뷰포트도 크래시 없이 결과를 반환한다', () => {
  const r = planTimelineLayout({
    clips: [{ id: 'c1', startSec: 0, durationSec: 2, peaks: [0.1] }],
    viewport: { scrollLeftPx: NaN, viewportWidthPx: 500 },
    pxPerSec: 100,
  });
  assert.equal(r.clipCount, 0);
  assert.ok(r.issues.some((x) => x.code === 'ERR_INVALID_VIEWPORT'));
});
