# cb-montazoom

몬타컷 타임라인 줌·스크롤 가상화 범위 계산 검사기 프로토타입입니다.
의존성 없는 Node ESM 순수 모듈로, 합성 시퀀스/뷰포트/클립/정책 입력을 받아 가상화 범위와 클립 선별 결과를 계산하고 통과·경고·오류로 분류합니다.

- 실제 미디어 파일에 접근하지 않으며 합성 데이터만 사용합니다.
- 결과는 제안이며 검수 후 반영됩니다.

## 요구사항 및 실행

- Node.js 18 이상 (개발·검증 환경: Node v26.8.1)
- 외부 의존성 없음 (`package.json`에 dependencies 없음)

```bash
# 전체 단위 테스트
npm test
# 또는
node --test

# 합성 샘플 11건 일괄 검사
npm run samples
# 또는
node scripts/run-samples.js

# CLI로 단일 입력 검사 (JSON 출력)
node src/cli.js samples/01-basic-range.json

# 마크다운 요약 출력
node src/cli.js samples/07-collapsed-clip.json --format markdown

# 표준 입력 사용
cat samples/01-basic-range.json | node src/cli.js - --format md

# 결과 파일 저장
node src/cli.js samples/05-scroll-end-clamp.json --out result.json
```

CLI는 원시 입력 JSON뿐 아니라 샘플 파일처럼 `{ "id": ..., "input": { ... } }`로 감싼 래퍼 JSON도 받아들입니다.
종료 코드는 `0`(통과/경고), `2`(오류 판정), `1`(사용법/입력 파싱 실패)입니다.

## 입력 구조

```json
{
  "sequence": { "duration": 120, "fps": 30 },
  "viewport": { "width": 1200, "zoom": 60, "scrollOffset": 1200 },
  "policy": {
    "overscanPx": 120,
    "minClipWidthPx": 12,
    "minZoom": 8,
    "maxZoom": 240
  },
  "playhead": { "time": 30, "targetZoom": 80 },
  "clips": [
    { "id": "c1", "start": 5, "duration": 10, "track": 1 }
  ]
}
```

| 필드 | 설명 |
| --- | --- |
| `sequence.duration` | 전체 길이(초). 0보다 큰 유한한 수 |
| `sequence.fps` | 초당 프레임 수. 0보다 큰 유한한 수 |
| `viewport.width` | 뷰포트 너비(px). 0보다 큰 유한한 수 |
| `viewport.zoom` | 줌(px/초). 0보다 큰 유한한 수 |
| `viewport.scrollOffset` | 가로 스크롤 오프셋(px). 유한한 수 |
| `policy.overscanPx` | 렌더 구간 확장용 오버스캔(px). 0 이상 |
| `policy.minClipWidthPx` | 클립 축약 표시 판정 기준 최소 표시 너비(px). 0 이상 |
| `policy.minZoom` / `policy.maxZoom` | 허용 줌 범위(px/초). `0 < minZoom <= maxZoom` |
| `playhead` | 선택. `{ time, targetZoom }` (`zoom` 키도 목표 줌으로 허용) |
| `clips[]` | 클립 목록. 각 항목은 `id`, `start`(초), `duration`(초), `track` |

`policy`를 생략하면 기본값 `{ overscanPx: 0, minClipWidthPx: 0, minZoom: 1, maxZoom: 1000 }`을 사용합니다.
`clips`를 생략하면 빈 목록으로 계산합니다.

## 출력 구조 (JSON)

`inspectTimeline(input)`과 CLI JSON 출력은 다음 구조를 가집니다.

```json
{
  "schemaVersion": 1,
  "input": {
    "sequence": { "duration": 120, "fps": 30 },
    "viewport": { "width": 1200, "zoom": 60, "scrollOffset": 1200 },
    "policy": { "overscanPx": 120, "minClipWidthPx": 12, "minZoom": 8, "maxZoom": 240 },
    "playhead": null,
    "clipCount": 4
  },
  "viewport": {
    "width": 1200,
    "requestedZoom": 60,
    "effectiveZoom": 60,
    "zoomClamp": "none",
    "requestedScrollOffset": 1200,
    "effectiveScrollOffset": 1200,
    "maxScrollOffset": 6000,
    "scrollClamp": "none",
    "visibleStart": 20,
    "visibleEnd": 40,
    "overscanPx": 120,
    "overscanSec": 2,
    "renderStart": 18,
    "renderEnd": 42,
    "renderClampedStart": false,
    "renderClampedEnd": false
  },
  "frames": {
    "fps": 30,
    "totalFrames": 3600,
    "visible": {
      "fps": 30,
      "totalFrames": 3600,
      "startFrame": 600,
      "endFrame": 1200,
      "snappedStart": 20,
      "snappedEnd": 40,
      "startAdjusted": false,
      "endAdjusted": false
    },
    "render": { "...": "동일 구조" }
  },
  "anchor": null,
  "clips": {
    "selected": [
      {
        "id": "c2",
        "track": 1,
        "start": 18,
        "end": 30,
        "duration": 12,
        "displayWidthPx": 720,
        "collapsed": false,
        "overlapSec": 12,
        "overlapStart": 18,
        "overlapEnd": 30
      }
    ],
    "skipped": [],
    "collapsedIds": []
  },
  "summary": {
    "status": "pass",
    "counts": { "pass": 7, "warning": 0, "error": 0 },
    "checks": [
      { "code": "ZOOM_IN_RANGE", "severity": "pass", "message": "줌이 정책 범위 내에 있습니다.", "details": {} }
    ]
  }
}
```

- `viewport.scrollClamp`: `none` | `negative` | `end`
- `viewport.zoomClamp`: `none` | `min` | `max`
- `anchor`: 플레이헤드가 입력된 경우에만 객체로 채워지며 `anchorScreenX`, `desiredOffset`, `effectiveOffset`, `offsetClampKind`, `newScreenX`, `driftPx`, `driftSec`, `preserved` 등을 포함합니다.
- `clips.selected`: 렌더 구간과 겹치는 클립(트랙 오름차순 → 시작 시각 오름차순 → id 순).
- `clips.skipped`: 렌더 구간과 겹치지 않는 유효 클립.
- `summary.status`: `error`가 하나라도 있으면 `error`, 아니면 `warning`이 하나라도 있으면 `warning`, 모두 통과면 `pass`.

마크다운 요약은 `formatMarkdown(result)`로 생성하며 입력 요약, 뷰포트·가시 구간, 프레임 스냅, 앵커 줌, 선별/제외 클립, 검사 결과 표를 포함합니다.

## 판정 규칙

상수: 시간 비교 오차 `EPS = 1e-9`, 프레임 비교 오차 `FRAME_EPS = 1e-7`, 앵커 허용 오차 `ANCHOR_TOLERANCE_PX = 1e-6`.

### 1. 줌 보정

- `zoom <= 0` 또는 숫자가 아니면 오류 `ZOOM_INVALID`를 내고 기본값 `minZoom`으로 계산합니다.
- `zoom < minZoom`이면 `minZoom`으로, `zoom > maxZoom`이면 `maxZoom`으로 보정하고 각각 경고 `ZOOM_CLAMPED_MIN`, `ZOOM_CLAMPED_MAX`를 냅니다.

### 2. 스크롤 오프셋 클램프

- `maxScrollOffset = max(0, duration * zoom - width)`
- `offset < 0`이면 `0`으로 보정하고 경고 `SCROLL_CLAMPED_NEGATIVE`.
- `offset > maxScrollOffset`이면 `maxScrollOffset`으로 보정하고 경고 `SCROLL_CLAMPED_END`.
- 오프셋이 유한한 숫자가 아니면 오류 `SCROLL_OFFSET_INVALID`를 내고 `0`으로 계산합니다.

### 3. 보이는 시간 구간

- `rawStart = scrollOffset / zoom`, `rawEnd = (scrollOffset + width) / zoom`
- 결과 구간은 `[0, duration]`으로 자릅니다.

### 4. 오버스캔 렌더 구간

- `overscanSec = overscanPx / zoom`
- `renderStart = clamp(visibleStart - overscanSec, 0, duration)`
- `renderEnd = clamp(visibleEnd + overscanSec, 0, duration)`

### 5. 클립 선별

- 클립 구간 `[start, start + duration]`과 렌더 구간 `[renderStart, renderEnd]`의 겹침 길이가 `EPS`보다 크면 선별합니다.
- 부분 겹침은 포함하고, 경계에 정확히 닿기만 해 겹침 길이가 0인 클립은 제외합니다.
- 선별은 프레임 스냅 전 렌더 구간을 기준으로 합니다.
- 잘못된 클립 항목은 경고를 남기고 건너뜁니다.
  - `CLIP_INVALID`, `CLIP_TIME_INVALID`, `CLIP_DURATION_INVALID`, `CLIP_TRACK_INVALID`
  - 시퀀스 범위를 벗어난 클립은 `CLIP_OUT_OF_SEQUENCE` 경고를 내지만 선별 대상에는 포함합니다.
  - 중복 `id`는 `CLIP_ID_DUPLICATE` 경고를 냅니다.

### 6. 축약 표시 판정

- `displayWidthPx = clip.duration * zoom` (뷰포트에 잘린 너비가 아니라 전체 클립의 타임라인 표시 너비)
- `displayWidthPx < minClipWidthPx - EPS`이면 `collapsed = true`.
- 축약 표시 클립이 선별된 클립 중 하나라도 있으면 경고 `CLIPS_COLLAPSED`와 `clips.collapsedIds`를 기록합니다.

### 7. 프레임 경계 스냅

- `totalFrames = floor(duration * fps + FRAME_EPS)`
- `startFrame = floor(startSec * fps + FRAME_EPS)` (시작은 내림)
- `endFrame = clamp(ceil(endSec * fps - FRAME_EPS), startFrame, totalFrames)` (끝은 올림)
- `snappedStart = startFrame / fps`, `snappedEnd = endFrame / fps`
- 보이는 구간과 렌더 구간 모두에 대해 스냅 결과를 `frames.visible`, `frames.render`에 기록합니다.
- 스냅된 시작/끝이 원래 값과 다르면 `startAdjusted` / `endAdjusted`가 `true`입니다.

### 8. 플레이헤드 기준 앵커 줌

- 기존 화면 x: `anchorScreenX = playheadSec * oldZoom - oldScrollOffset`
- 앵커 유지 목표 오프셋: `desiredOffset = playheadSec * newZoom - anchorScreenX`
- 목표 오프셋을 새 줌 기준 스크롤 범위로 클램프한 뒤 `newScreenX = playheadSec * newZoom - effectiveOffset`
- 이탈량: `driftPx = newScreenX - anchorScreenX`, `driftSec = driftPx / newZoom`
- `|driftPx| <= 1e-6 + 1e-9 * |anchorScreenX|`이면 `ANCHOR_ZOOM_OK`, 아니면 `ANCHOR_ZOOM_CLAMPED` 경고.
- 플레이헤드 시각이 시퀀스 밖이면 `PLAYHEAD_OUT_OF_RANGE` 경고 후 `[0, duration]`으로 보정합니다.
- 목표 줌이 정책 밖이면 보정 후 `PLAYHEAD_ZOOM_CLAMPED` 경고를 냅니다.

### 9. 입력 검증 코드

| 코드 | 분류 | 사유 |
| --- | --- | --- |
| `SEQUENCE_DURATION_INVALID` | 오류 | 시퀀스 전체 길이가 0보다 큰 유한한 숫자가 아님 |
| `SEQUENCE_FPS_INVALID` | 오류 | fps가 0보다 큰 유한한 숫자가 아님 |
| `VIEWPORT_WIDTH_INVALID` | 오류 | 뷰포트 너비가 0보다 큰 유한한 숫자가 아님 |
| `ZOOM_INVALID` | 오류 | 줌이 0보다 큰 유한한 숫자가 아님 |
| `SCROLL_OFFSET_INVALID` | 오류 | 스크롤 오프셋이 유한한 숫자가 아님 |
| `POLICY_OVERSCAN_INVALID` | 오류 | 오버스캔이 0 이상의 유한한 숫자가 아님 |
| `POLICY_MIN_CLIP_WIDTH_INVALID` | 오류 | 최소 클립 표시 너비가 0 이상의 유한한 숫자가 아님 |
| `POLICY_ZOOM_RANGE_INVALID` | 오류 | 줌 정책 범위가 `0 < minZoom <= maxZoom`을 만족하지 않음 |
| `CLIPS_NOT_ARRAY` | 오류 | 클립 목록이 배열이 아님 |
| `PLAYHEAD_INVALID` | 오류 | 플레이헤드 정보가 객체가 아님 |
| `PLAYHEAD_TIME_INVALID` | 오류 | 플레이헤드 시각이 유한한 숫자가 아님 |
| `PLAYHEAD_ZOOM_INVALID` | 오류 | 플레이헤드 목표 줌이 0보다 큰 유한한 숫자가 아님 |

### 10. 판정·경고 코드

| 코드 | 분류 | 사유 |
| --- | --- | --- |
| `ZOOM_IN_RANGE` | 통과 | 줌이 정책 범위 내 |
| `ZOOM_CLAMPED_MIN` | 경고 | 줌을 정책 하한으로 보정 |
| `ZOOM_CLAMPED_MAX` | 경고 | 줌을 정책 상한으로 보정 |
| `SCROLL_IN_RANGE` | 통과 | 스크롤 오프셋이 유효 범위 내 |
| `SCROLL_CLAMPED_NEGATIVE` | 경고 | 음수 스크롤 오프셋을 0으로 보정 |
| `SCROLL_CLAMPED_END` | 경고 | 끝을 초과한 스크롤 오프셋을 최대값으로 보정 |
| `VISIBLE_RANGE_OK` | 통과 | 보이는 시간 구간 계산 완료 |
| `OVERSCAN_RENDER_RANGE_OK` | 통과 | 오버스캔 포함 렌더 구간 계산 완료 |
| `FRAME_SNAP_OK` | 통과 | 보이는 구간·렌더 구간 프레임 스냅 완료 |
| `FRAME_RANGE_EMPTY` | 경고 | 프레임 스냅 결과 표시 구간이 비어 있음 |
| `CLIP_SELECTION_OK` | 통과 | 렌더 구간과 겹치는 클립 선별 완료 |
| `CLIPS_COLLAPSED` | 경고 | 최소 표시 너비 미만이라 축약 표시되는 선별 클립 존재 |
| `CLIPS_DISPLAY_OK` | 통과 | 모든 선별 클립이 최소 표시 너비 이상 |
| `CLIP_INVALID` | 경고 | 클립 항목이 객체가 아님 |
| `CLIP_TIME_INVALID` | 경고 | 클립 시작 시각이 유효하지 않음 |
| `CLIP_DURATION_INVALID` | 경고 | 클립 길이가 0보다 크지 않음 |
| `CLIP_TRACK_INVALID` | 경고 | 클립 트랙이 유효하지 않음 |
| `CLIP_ID_DUPLICATE` | 경고 | 클립 id 중복 |
| `CLIP_OUT_OF_SEQUENCE` | 경고 | 클립이 시퀀스 범위를 벗어남 |
| `PLAYHEAD_OUT_OF_RANGE` | 경고 | 플레이헤드 시각이 시퀀스 범위를 벗어나 보정됨 |
| `PLAYHEAD_ZOOM_CLAMPED` | 경고 | 플레이헤드 목표 줌이 정책 범위를 벗어나 보정됨 |
| `ANCHOR_ZOOM_OK` | 통과 | 플레이헤드 앵커 시간 유지 |
| `ANCHOR_ZOOM_CLAMPED` | 경고 | 스크롤 클램프로 플레이헤드 앵커가 일부 어긋남 |

## 합성 샘플 (11건)

`samples/` 디렉터리에 있으며 `samples/index.js`의 `loadSamples()`로 읽습니다.

| 파일 | 이름 | 기대 판정 |
| --- | --- | --- |
| `01-basic-range.json` | 기본 구간 | 통과 |
| `02-partial-overlap.json` | 부분 겹침 | 통과 |
| `03-overscan-boundary.json` | 오버스캔 경계 | 통과 |
| `04-playhead-anchor-zoom.json` | 플레이헤드 앵커 줌 | 통과 |
| `05-scroll-end-clamp.json` | 끝 클램프 | 경고 |
| `06-scroll-negative-clamp.json` | 음수 클램프 | 경고 |
| `07-collapsed-clip.json` | 축약 표시 | 경고 |
| `08-frame-snap.json` | 프레임 스냅 | 통과 |
| `09-zoom-clamped.json` | 줌 하한 클램프 | 경고 |
| `10-invalid-zoom-error.json` | 줌 오류 | 오류 |
| `11-anchor-clamped.json` | 앵커 클램프 | 경고 |

## 테스트

- `test/range.test.js`: 클램프, 가시/렌더 구간, 프레임 스냅, 앵커 줌 순수 함수
- `test/clips.test.js`: 부분 겹침, 경계 제외, 오버스캔, 정렬, 축약 표시
- `test/inspect.test.js`: 전체 판정, 입력 검증, 앵커, 클립 오류, 마크다운
- `test/samples.test.js`: 합성 샘플 기대값 및 세부 결과
- `test/cli.test.js`: CLI 파일/표준입력/마크다운/파일 저장/종료 코드

```bash
node --test
```

## 한계

- 합성 데이터만 다루며 실제 미디어 디코딩·렌더링·인코딩은 하지 않습니다.
- 세로 방향(트랙 높이, 세로 스크롤) 가상화와 클립 라벨/썸네일 배치는 다루지 않습니다.
- 클립 축약 판정은 뷰포트에 잘린 너비가 아니라 전체 클립의 표시 너비(`duration * zoom`)를 기준으로 합니다.
- 프레임 스냅은 0초 기준 프레임 격자를 가정하며, 스냅 결과를 클립 선별에는 반영하지 않습니다.
- 앵커 줌은 한 번의 `oldZoom → newZoom` 변환만 계산하며 연속 줌 시퀀스나 관성 스크롤은 다루지 않습니다.
- 소수점 픽셀, devicePixelRatio, 서브픽셀 렌더링, RTL/세로 타임라인은 고려하지 않습니다.
- `duration * fps`가 정수가 아닌 경우 마지막 프레임은 내림(`floor`) 기준으로 계산합니다.
- 입력 검증은 유한한 숫자와 기본 범위만 확인하며, 정책 값이 매우 큰 경우의 성능/오버플로는 별도로 다루지 않습니다.
