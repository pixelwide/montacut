# 연동 메모 (clip-bookmark-marker-ui)

## 본체 연결 지점
- 클립 데이터 모델: 클립 객체에 `markers` 배열 추가(직렬화 시 `serializeMarkers` / `deserializeMarkers` 사용, 스키마 `version: 1`).
- 타임라인 UI: 마커 렌더링·드래그·클릭 탐색은 본 모듈의 순수 함수만 호출하고 DOM/캔버스는 호스트에서 처리.
- 단축키/탐색: `findNextMarker` / `findPreviousMarker`로 재생 위치 이동.
- AI 레시피: `addMarker`·`moveMarker`·`resizeRange`·`updateMarker`·`removeMarker`를 명령 단위로 호출.

## API 요약
- 상수: `MARKER_COLOR_PRESETS`, `MARKER_COLORS`, `DEFAULT_MARKER_COLOR`, `MAX_NOTE_LENGTH(200)`, `SCHEMA_VERSION(1)`
- 정규화: `clampPosition`, `normalizeColor`, `normalizeNote`, `getColorPreset`, `validateRange`
- 생성/편집: `createMarker`, `addMarker(list, input, {allowOverlap})`, `moveMarker(list, id, at)`, `resizeRange(list, id, end)`, `updateMarker(list, id, {color,note})`, `removeMarker(list, id)`
- 정렬/겹침: `sortMarkers`, `markersOverlap`, `findOverlaps`, `canPlaceMarker`
- 탐색/직렬화: `findNextMarker`, `findPreviousMarker`, `serializeMarkers`, `deserializeMarkers`

## 주의점
- 위치 단위는 숫자 하나로 통일(권장: ms). 음수·비유한 값은 0으로 클램프.
- `addMarker`는 `{ markers, marker }`를 반환(불변 갱신). `removeMarker`만 배열을 반환.
- 겹침 판정은 반열린 구간 `[at, end)` 기준이며 인접 구간(`end === next.at`)은 겹치지 않음. 기본 `allowOverlap: true`, 막으려면 `false`.
- 잘못된 색상은 `yellow`로 폴백, 메모는 trim 후 200자 절단.
- 구간 마커는 `end > at` 필수(생성/이동/리사이즈 시 위반하면 `RangeError`). `moveMarker`는 구간 길이를 유지한 채 이동.
- 자동 ID(`mk_N`)는 모듈 카운터 기반이므로 세션 간 안정 ID가 필요하면 호스트가 `id`를 주입하거나 역직렬화된 ID를 유지할 것.
- `deserializeMarkers`는 관대한 복구 모드: 잘못된 항목은 건너뛰고, 깨진 구간(`end <= at`)은 점 마커로, 중복 ID는 재발급.
- 순수 함수라 DOM/저장소 의존 없음. 상태 저장·실행취소 스택은 호스트 책임.
