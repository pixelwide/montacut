# timeline-thumb-wave-layout 통합 메모

순수 모듈(`timeline-thumb-wave-layout.mjs`)로 DOM·캔버스·Node API에 의존하지 않는다. 브라우저/캔버스 렌더러와 AI API 계산 경로 모두 같은 함수로 동일한 배치를 얻는다.

## 본체 연결 지점

1. **타임라인 클립 렌더러** — 클립 박스의 썸네일 스트립과 파형 오버레이를 그리기 직전에 `computeClipOverlayLayout()` 호출.
   - `thumbnails[]`의 `{ x, width, sourceTimeSec, sourceStartSec, sourceEndSec }`로 클립 로컬 좌표에 썸네일을 배치하고, 원본 시각으로 프레임을 요청한다.
   - `verticalSplit`의 `thumbY/thumbHeightPx`, `waveY/waveHeightPx`로 세로 분할.
   - `waveform.columns[]`(클립 로컬 x열별 최대 피크)와 `waveform.y/heightPx`로 파형을 그린다.
2. **스크롤·줌 상태 관리** — 스크롤/줌 변경 시 `createViewportCacheKey()`로 뷰포트 키를 갱신하고 `shouldRecomputeLayout(prev, next)`로 재계산 여부 판정. 클립별 레이아웃 캐시는 `createLayoutCacheKey()` 키로 관리한다(스크롤과 무관, 줌·트림·크기·피크 버전·옵션 변경 시 갱신).
3. **가시 클립 필터** — 렌더 목록에서 `filterVisibleClips(clips, viewport)` 또는 일괄 계산이 필요하면 `computeTimelineLayout({ pxPerSec, viewport, clips, options })` 사용. 반환의 `skippedClipIds`로 화면 밖/무효 클립을 구분한다.
4. **피크 데이터 갱신** — 피크 배열이 바뀌면 클립의 `peaksVersion`을 올려 캐시 키가 바뀌게 한다(키에 피크 배열 원본을 넣지 않음).

## 주요 API

```js
import {
  DEFAULT_LAYOUT_OPTIONS,
  normalizeLayoutOptions,
  computeThumbnailLayout,   // { clipWidthPx, pxPerSec, trimStartSec, trimEndSec, ...options }
  mapPeaksToColumns,        // (peaks, widthPx) => number[]
  computeVerticalSplit,     // { heightPx, thumbAreaRatio, minThumbHeightPx, minWaveHeightPx }
  computeClipOverlayLayout, // 클립 1개 통합 레이아웃
  createLayoutCacheKey,     // 클립 로컬 캐시 키
  createViewportCacheKey,   // 스크롤/줌 뷰포트 캐시 키
  shouldRecomputeLayout,    // (prevKey, nextKey) => boolean
  isClipVisibleInViewport,  // { startSec, durationSec, scrollLeftPx, viewportWidthPx|widthPx, pxPerSec, overscanPx }
  filterVisibleClips,       // (clips, viewport) => clip[]
  computeTimelineLayout,    // { pxPerSec, viewport, clips, options } => { viewportKey, clips, skippedClipIds }
} from './timeline-thumb-wave-layout.mjs';
```

- 좌표계: 클립 로컬 `x/y`(px), `trimStartSec/trimEndSec`는 원본 미디어 구간(초).
- 썸네일: 클립 폭 기준 균등 슬롯, `clipWidthPx < minClipWidthPx`면 생략(`omitted: true`, `reason: 'too-narrow'`). 트림이 없거나 무효면 `trimStart + clipWidthPx / pxPerSec`로 파생(`derivedTrim: true`).
- 파형: 피크가 열보다 많으면 열 구간별 최대값 보존, 적으면 반복 확대(보간/평균 없음). 빈/무효 피크는 0.
- 세로 분할: 정수 픽셀, 합이 클립 높이와 일치. 최소 높이 합보다 작으면 비율 분할만 적용하고 음수 방지.

## 주의점

- 기본값은 `DEFAULT_LAYOUT_OPTIONS`(썸네일 영역 비율 0.68, 최소 클립 폭 24px, 최소 썸네일 폭 48px, 간격 2px, 최대 100장 등). 본체 CSS/디자인 값과 다르면 옵션으로 주입하고 **캐시 키 옵션에도 동일 값**을 넘긴다.
- `createLayoutCacheKey()`의 `options`는 `normalizeLayoutOptions`로 정규화되므로, `computeClipOverlayLayout()`에 넘긴 옵션과 같은 객체를 넘겨야 키가 실제 레이아웃과 일치한다.
- `computeTimelineLayout()`은 클립 폭을 `durationSec * pxPerSec`로 계산한다. 클립 렌더 폭이 별도라면 `computeClipOverlayLayout()`을 직접 호출한다.
- 파형 `columns`는 `Math.floor(clipWidthPx)` 길이다. 캔버스 백킹 스토어 DPR 확대는 렌더러에서 처리하고, 레이아웃은 CSS px 기준으로 유지한다.
- 가시성 판정은 half-open(경계에 정확히 닿은 클립 제외)이며 `overscanPx`로 여유를 줄 수 있다.
- 잘못된 입력(0 이하/NaN/Infinity 폭·높이·줌, 빈 피크, 무효 트림)은 예외 없이 0/빈 배열/생략 결과로 방어한다.
