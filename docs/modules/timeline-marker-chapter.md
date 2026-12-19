# timeline-marker-chapter 통합 메모

순수 모듈: `src/modules/timeline-marker-chapter.mjs` (DOM/브라우저 API/파일시스템 의존 없음, Node·번들 모두 사용 가능).
시간 단위는 초, 모든 반환값은 동결(frozen) 객체이며 입력을 변경하지 않는다.

## 본체 연결 지점
- **프로젝트/타임라인 상태**: 프로젝트에 `markers: [{ id, time, name, color }]`와 `timelineDuration`을 저장. 저장/불러오기는 `serializeMarkerState` / `deserializeMarkerState` 사용(JSON 문자열, `version: 1`).
- **타임라인 위 작은 마커 아이콘**: `buildTimelineMarkerState({ markers, currentTime, timelineDuration })` 결과의 `markers`를 시간 비율 위치에 배치하고, `activeMarker.id`만 강조 표시. 아이콘 클릭 시 해당 마커로 재생 헤드 이동(`marker.time`).
- **마커 추가 버튼/단축키**: 현재 재생 헤드 시간으로 `addMarker(markers, { time: currentTime }, { timelineDuration })`. 반환의 `marker`(병합 시 기존 마커)로 선택 상태 갱신, `merged`로 "기존 마커에 병합됨" 토스트 처리.
- **마커 목록 패널(이동·이름 변경·삭제)**: 목록은 `markers` 순서 그대로, 이전/다음 이동 버튼은 `findPreviousMarker` / `findNextMarker`(없으면 `null` → 버튼 비활성), 이름 변경은 `renameMarker`, 색상 선택은 `setMarkerColor`, 삭제는 `removeMarker`.
- **챕터 구간 목록**: `buildChapters(markers, timelineDuration)` 또는 종합 상태의 `chapters`를 그대로 렌더링(각 항목 `{ index, start, end, duration, markerId, name, color }`). 마지막 챕터는 타임라인 끝까지 자동 연장.
- **AI/API·레시피**: `applyMarkerRecipe(markers, steps, options)`로 일괄 적용(`add`/`remove`/`rename`/`color`), 판정 조회는 `buildTimelineMarkerState` 한 번으로 통일. `options.timelineDuration`·`options.mergeThreshold`로 경계·흡수 기준 주입.

## API 요약
- 상수: `TIMELINE_MARKER_SCHEMA_VERSION`, `MARKER_COLORS`, `DEFAULT_MARKER_COLOR`, `DEFAULT_MERGE_THRESHOLD`, `TIME_EPSILON`, `MAX_MARKER_NAME_LENGTH`
- 검증/정규화: `normalizeColor`, `normalizeMarkerName`, `normalizeMarkers`, `sortMarkers`, `nextDefaultMarkerName`
- 편집: `addMarker`, `removeMarker`, `renameMarker`, `setMarkerColor`
- 이동/판정: `findPreviousMarker`, `findNextMarker`, `getActiveMarker`, `clampTimeToTimeline`
- 챕터/종합: `buildChapters`, `buildTimelineMarkerState`
- 레시피/직렬화: `applyMarkerRecipe`, `serializeMarkerState`, `deserializeMarkerState`

## 판정 규칙
- 근접 병합: 새 마커와 기존 마커 거리 `<= mergeThreshold`(기본 0.35초)이면 새 마커를 흡수하고 기존 마커를 유지(가장 가까운 마커 우선).
- 기본 이름: 기존 `마커 N`과 겹치지 않는 다음 번호. 이름은 trim 후 1~60자, 제어문자 금지.
- 색상: `MARKER_COLORS` 외 값은 `E_MARKER_COLOR`.
- 활성 마커: 현재 위치 이하(오차 `TIME_EPSILON`) 마커 중 마지막 것. 첫 마커 이전이면 `null`.
- 이전/다음 마커: 현재 위치와 오차 이상 떨어진 마커만 대상(정확히 마커 위에서는 자기 자신을 건너뜀). 없으면 `null`.
- 경계: 마커 시간은 `[0, timelineDuration]`만 허용, `buildTimelineMarkerState`의 `currentTime`은 클램프.
- 챕터: 빈 목록 → `[]`, 단일 마커 → `[마커.time, timelineDuration]` 1구간, 타임라인 끝 마커는 길이 0 구간 허용.
- 잘못된 입력은 `error.code`(`E_TIME_RANGE`, `E_MARKER_NAME`, `E_MARKER_COLOR`, `E_DUPLICATE_ID`, `E_MARKER_NOT_FOUND`, `E_RECIPE_ACTION` 등)로 방어.

## 플랫폼 원칙
- 맥 기준 순수 JS 모듈이며 OS·경로·인코더·단축키 의존 없음. 단축키/경로 차이는 본체 UI 경계에서 이 모듈 호출로만 연결한다.
