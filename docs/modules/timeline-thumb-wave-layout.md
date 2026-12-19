# 타임라인 썸네일·파형 배치 모듈 통합 안내

파일: `timeline-thumb-wave-layout.mjs` (순수 ESM, 외부 의존성·DOM·캔버스 없음)
테스트: `node --test timeline-thumb-wave-layout.test.mjs` (32개)

## 본체 연결 지점

1. **클립 렌더러 (타임라인 트랙/클립 컴포넌트)**
   - 렌더 직전에 `planTimelineLayout({ clips, viewport, pxPerSec, options })` 호출.
   - `result.clips[]`의 각 항목으로 그리기:
     - `xPx`, `widthPx`: 클립 박스 위치·폭 (뷰포트 기준, `scrollLeftPx` 이미 반영)
     - `thumbnails[]`: `{ index, xPx, widthPx, sourceSec }` — `sourceSec`으로 썸네일 추출/캐시 조회 후 `xPx`에 배치
     - `waveColumns[]`: 클립 폭(정수 픽셀 열) 기준 최대값 보존 파형. `areas.wave.yPx`부터 세로로 그림
     - `areas`: `{ thumb: { yPx, heightPx }, wave: { yPx, heightPx } }` 세로 분할(정수 경계, 합=클립 높이)
   - `thumbnailsOmitted`/`thumbnailReason === 'too-narrow'`이면 썸네일 레이어 생략(파형은 유지).

2. **스크롤/줌 상태 훅**
   - `createLayoutCacheKey({ scrollLeftPx, viewportWidthPx, pxPerSec, heightPx, options })`로 키 생성.
   - `needsRecompute(prevKey, nextKey)`가 `true`일 때만 `planTimelineLayout` 재실행 (스크롤·줌·높이·옵션 변경 감지, `scrollLeftPx`/`viewportWidthPx`/`pxPerSec` 단위는 타임라인 px).
   - 가시 클립만 필요하면 `filterVisibleClips({ clips, scrollLeftPx, viewportWidthPx, pxPerSec, overscanPx })`만 단독 사용 가능.

3. **AI/API 소비자**
   - DOM 없이 동일 입력으로 `planTimelineLayout`을 호출해 `result.cacheKey`, `result.clips`, `result.issues`를 그대로 직렬화해 사용.
   - 개별 계산이 필요하면 `planClipThumbnails`, `mapPeaksToColumns`, `splitClipAreas`를 단독 호출.

## API 요약

- `planClipThumbnails({ clipWidthPx, pxPerSec, trimStartSec, trimEndSec, options })`
  → `{ thumbnails[{index,xPx,widthPx,sourceSec}], count, omitted, reason, slotWidthPx, issues }`
- `mapPeaksToColumns({ peaks, widthPx })`
  → `{ columns: number[], widthPx, peakCount, maxPeak, issues }`
- `splitClipAreas({ heightPx, thumbRatio })`
  → `{ totalHeightPx, thumbRatio, thumb: {yPx,heightPx}, wave: {yPx,heightPx}, issues }`
- `createLayoutCacheKey({ scrollLeftPx, viewportWidthPx, pxPerSec, heightPx, options })` → `string`
- `needsRecompute(prevKey, nextKey)` → `boolean`
- `filterVisibleClips({ clips, scrollLeftPx, viewportWidthPx, pxPerSec, overscanPx })`
  → `{ clips, indices, issues }`
- `planTimelineLayout({ clips, viewport: {scrollLeftPx,viewportWidthPx,heightPx?}, pxPerSec, options })`
  → `{ cacheKey, pxPerSec, viewport, clips[], clipCount, issues }`

`options`(기본값은 `DEFAULT_LAYOUT_OPTIONS`): `thumbWidthPx=80`, `minClipWidthPx=24`,
`maxThumbsPerClip=64`, `thumbGapPx=0`, `thumbRatio=0.65`, `overscanPx=0`, `clipHeightPx=64`.

## 통합 시 주의점

- **클립 입력 형태**: `{ id?, startSec, durationSec, sourceStartSec?, peaks? }`.
  `startSec`/`durationSec`은 타임라인 시간(초), `sourceStartSec`은 트림 인점(원본 초, 기본 0).
  썸네일 `sourceSec`은 `sourceStartSec + (i+0.5)/count * durationSec`으로 트림 구간 안에만 머문다.
- **피크 정규화**: `peaks`는 0 이상 진폭 배열로 가정. NaN/Infinity는 0으로 바꾸고 `WARN_NON_FINITE_PEAK`,
  음수는 0으로 클램프. 빈 배열/누락은 `ERR_EMPTY_PEAKS`와 함께 `waveColumns: []` (크래시 없음).
- **파형 열 수**: `widthPx`는 반올림해 정수 열로 만들고, `planTimelineLayout`은 클립 폭을 `Math.round`한 값 사용.
  축소 시 각 열은 담당 구간의 최대값을 보존하므로 피크 다운샘플링 시 최대값이 사라지지 않는다.
- **세로 분할**: `areas`는 클립 높이에 대해 정수 픽셀 경계를 보장하며 `thumb.heightPx + wave.heightPx === totalHeightPx`.
  `thumbRatio` 범위는 [0,1], 벗어나면 보정 후 `WARN_INVALID_RATIO`.
- **가시 판정**: `[scrollLeftPx, scrollLeftPx + viewportWidthPx]`와 클립 픽셀 구간이 **겹칠 때만** 포함(경계에 딱 닿는 클립은 제외).
  `overscanPx`로 좌우 여유를 둘 수 있다. `scrollLeftPx`는 음수 불가.
- **방어 처리**: 0 이하/NaN 폭·줌·높이, 잘못된 트림(`trimEnd <= trimStart`)은 예외 대신 `issues`에 코드를 남기고 안전한 빈 결과를 반환.
  호출부는 `issues`의 `severity === 'error'`만 별도 처리하면 된다.
- **불변성**: 입력 배열/객체를 변경하지 않는다. 반환된 `clips[].areas`는 클립 간 공유 참조이므로 렌더 중 변형하지 말 것.
