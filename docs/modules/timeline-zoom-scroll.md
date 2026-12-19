# 통합 가이드 (timeline-zoom-scroll)

DOM·이벤트 리스너·타이머에 의존하지 않는 순수 상태 모듈. 호스트가 뷰포트 크기/입력 이벤트를 공급하고, 반환된 스냅샷으로 렌더링한다. UI와 AI/API가 동일한 메서드/`execute(command)`를 호출한다.

## 연결 지점

1. **컨트롤러 생성**: 타임라인 duration/fps/뷰포트 폭이 확정되는 시점에 `createTimelineZoomScroll({ duration, fps, viewportWidth, pxPerSec, scrollLeft, playhead, selection, minPxPerSec, maxPxPerSec, minTickSpacingPx })`.
2. **줌 UI**: 휠·핀치·키보드 이벤트를 그대로 `controller.handleInput(eventLike)`에 넘기거나, `normalizeZoomInput()`으로 정규화한 뒤 `zoomAt`/`zoomAtPlayhead`/`zoomBy`를 호출. 앵커 고정 스크롤 보정은 모듈이 수행한다.
3. **스크롤 UI**: 스크롤바/드래그 델타를 `setScrollLeft`/`scrollBy`/`scrollToTime`으로 전달. 모든 값은 `[0, maxScrollLeft]`로 클램프된다.
4. **맞춤 버튼**: 전체 맞춤 `fitAll()`, 선택 구간 맞춤 `fitSelection()`(또는 `fitRange(start, end)`).
5. **눈금자 렌더링**: 매 렌더마다 `getRulerTicks({ paddingPx, maxTicks })` 또는 `execute({ type: 'ruler' })`로 `{ time, frame, x, label }` 목록을 받아 그린다. 간격 선택과 `시:분:초.프레임` 라벨은 모듈이 담당.
6. **타임라인 갱신**: duration 변경 시 `setDuration()`, 플레이헤드 이동 시 `setPlayhead()`, 리사이즈 시 `setViewportWidth()` 호출. 내부에서 줌·스크롤·선택을 자동 보정한다.
7. **AI/API 연동**: `controller.execute({ type, ... })` 또는 `executeCommand(controller, command)`로 UI와 동일한 동작을 호출. 알 수 없는 명령/잘못된 인자는 예외 없이 현재 스냅샷을 반환한다.

## 공개 API

```js
import {
  createTimelineZoomScroll, executeCommand,
  clampZoom, clampScrollLeft, computeVisibleRange, zoomAtAnchor,
  computeFitAll, computeFitRange,
  chooseTickInterval, formatRulerLabel, generateRulerTicks,
  normalizeWheelZoom, normalizePinchZoom, normalizeKeyboardZoom, normalizeZoomInput,
  MIN_PX_PER_SEC, MAX_PX_PER_SEC, ZOOM_STEP_FACTOR,
} from './timeline-zoom-scroll.mjs';
```

### 컨트롤러 메서드 (모두 최신 `snapshot()` 반환)

| 메서드 | 동작 |
| --- | --- |
| `setZoom(pxPerSec)` | 줌 설정(플레이헤드 앵커), min/max 클램프. 0 이하/비유한 값 무시 |
| `zoomIn()` / `zoomOut()` | `ZOOM_STEP_FACTOR`(1.25) 배율 단계, 클램프 |
| `zoomBy(factor, anchorX?)` | 배율 적용. `anchorX` 생략 시 플레이헤드 화면 위치 기준 |
| `zoomAt(anchorX, factor)` | 뷰포트 픽셀 앵커 아래 시간 고정 |
| `zoomAtPlayhead(factor)` | 플레이헤드 시간 고정(화면 밖이면 가장자리 앵커) |
| `setScrollLeft(x)` / `scrollBy(dx)` / `scrollToTime(time, anchorX=0)` | 스크롤 클램프 이동 |
| `fitAll()` / `fitRange(start,end)` / `fitSelection(range?)` | 전체/구간 맞춤 |
| `setViewportWidth(w)` / `setDuration(d)` / `setPlayhead(t)` | 상태 갱신 및 자동 보정 |
| `setSelection(range)` / `clearSelection()` | 선택 구간 설정/해제 |
| `visibleRange()` | `{ start, end, duration }` 가시 시간 구간 |
| `getRulerTicks(options?)` | 가시 눈금 배열 `[{ index, time, frame, x, label }]` |
| `handleInput(input)` | 휠/핀치/키보드 입력 정규화 후 적용 |
| `execute(command)` | 명령 디스패처 |

### `execute` 명령 타입

`setZoom {pxPerSec|value}`, `zoomIn`, `zoomOut`, `zoomBy {factor, anchorX?}`, `zoomAt {anchorX, factor}`, `zoomAtPlayhead {factor}`, `setScrollLeft {scrollLeft|x|value}`, `scrollBy {dx|delta|value}`, `scrollToTime {time, anchorX?}`, `fitAll`, `fitRange {start,end}`, `fitSelection {selection|range}`, `setViewportWidth {viewportWidth|width}`, `setDuration {duration}`, `setPlayhead {time|playhead}`, `setSelection {selection|range|start,end}`, `clearSelection`, `handleInput {input}`/`input`, `wheel {deltaY, ...}`, `pinch {scale, previousScale, ...}`, `keyboard {key|code}`, `ruler`/`getRulerTicks`, `visibleRange`, `snapshot`/`getState`.

### 스냅샷 필드

`duration`, `fps`, `viewportWidth`, `pxPerSec`, `minPxPerSec`, `maxPxPerSec`, `scrollLeft`, `maxScrollLeft`, `contentWidth`, `visibleStart`, `visibleEnd`, `visibleDuration`, `playhead`, `selection`(복사본 또는 null), `minTickSpacingPx`.

### 입력 정규화

- `normalizeWheelZoom({ deltaY, deltaMode, ctrlKey, anchorX })` → `{ type:'zoom', source:'wheel', factor, anchorX }`. `deltaY<0` 확대, 이벤트당 배율 0.25~4 클램프. `deltaMode` 1(라인=16px)/2(페이지=viewport 폭) 환산.
- `normalizePinchZoom({ scale, previousScale } | { deltaScale } | number)` → 배율 0.125~8 클램프.
- `normalizeKeyboardZoom(key|{key,code})` → `=,+` 확대 / `-,_` 축소 / `0` 리셋(`fitAll`), 그 외 `null`.
- `normalizeZoomInput(input)` → 위 셋을 자동 판별, 불가/잘못된 입력은 `null`.

## 통합 시 주의점

- 상태 변경은 항상 컨트롤러 메서드/`execute`로만 한다. `snapshot()`은 복사본이며 반환값을 변형해도 내부 상태는 불변.
- 잘못된 입력(NaN·Infinity·0 이하·역전 구간)은 상태를 바꾸지 않고 현재 스냅샷을 반환한다. `executeCommand`는 컨트롤러가 아닌 값에만 `TypeError`.
- `duration=0`이거나 `viewportWidth<=0`이면 맞춤은 `applied=false`로 현재 줌을 유지하고 눈금은 빈 배열.
- 눈금 라벨은 논드롭프레임(`HH:MM:SS.FF`)이며 fps는 반올림 정수 프레임 수로 계산한다. 29.97/59.94 드롭프레임 표기가 필요하면 라벨 포맷만 호스트에서 교체.
- `handleInput`의 키보드 확대/축소는 플레이헤드 앵커, 휠/핀치는 `anchorX`(없으면 플레이헤드 화면 위치) 기준이다. 리셋(`0`)은 `fitAll()`과 동일.
- `fitAll`/`fitRange`는 `minPxPerSec`/`maxPxPerSec`로 클램프되므로, 맞춤 후에도 내용이 뷰포트를 넘치면 스크롤 가능 상태가 된다.
- 모듈은 `duration`을 넘겨받아야 하며 미디어/타임라인 데이터는 호스트가 소유한다.
