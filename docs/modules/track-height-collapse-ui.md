# 연동 메모 (track-height-collapse-ui.mjs)

DOM/프레임워크 의존 없는 순수 ESM 모듈. 모든 상태 변경 함수는 새 상태 객체를 반환(불변)하며, 변경이 없으면 같은 참조를 돌려준다.

## API 요약
- `createTrackHeightState(tracks, options?)` — `tracks: [{ id, kind?, defaultHeight?, height?, stage?, pinned? }]`, `options: { stageHeights?, minHeight?, maxHeight?, snapThreshold? }`
- `getTrack(state, id)` — 트랙 상태 또는 `null`
- `setStage(state, id, stage)` — `stage`: `collapsed|small|normal|large`
- `setTrackHeight(state, id, height)` — 드래그 높이. 음수/NaN/Infinity 거부(상태 유지), min/max 클램프 후 `snapThreshold` 이내면 단계 높이로 스냅
- `setPinned(state, id, pinned)` / `togglePinned(state, id)`
- `collapseAll(state)` / `expandAll(state)` / `unifyHeights(state, stage='normal')` — 고정 여부는 유지
- `computeLayout(state, viewportHeight?)` — `{ pinnedHeight, scrollHeight, totalHeight, visibleScrollHeight, scrollable, tracks }`
- `suggestAutoShrink(state, viewportHeight)` — 상태를 변경하지 않는 제안. `{ fits, beforeHeight, totalHeight, viewportHeight, changes, state }`
- `serializeState(state)` / `deserializeState(jsonOrObject)` — 왕복 지원, 잘못된 입력은 `null`
- `nearestStage(state, height)`, `STAGE_ORDER`, `DEFAULT_STAGE_HEIGHTS`, `STATE_VERSION`

## 본체 연결 지점
1. **초기화**: 타임라인 트랙 목록을 `{ id, kind, defaultHeight, pinned }`로 매핑해 `createTrackHeightState` 호출. 저장된 레이아웃이 있으면 `deserializeState` 결과를 우선 사용.
2. **트랙 헤더 컨트롤**: 높이 단계 버튼 → `setStage`, 접기/펼치기 토글 → `setStage('collapsed'|'normal')` 또는 `collapseAll`/`expandAll`, 핀 버튼 → `togglePinned`, 드래그 종료 시 → `setTrackHeight`.
3. **세로 레이아웃**: 렌더 직전 `computeLayout(state, viewportHeight)` 호출.
   - 고정 트랙 `y`는 타임라인 상단 기준 절대 오프셋, 스크롤 트랙 `y`는 스크롤 영역 내부 기준 오프셋.
   - 스크롤 컨테이너 높이는 `visibleScrollHeight`, 콘텐츠 높이는 `scrollHeight` 사용.
   - 미니맵/확대 스케일은 `totalHeight`와 `tracks[].height`만 참조하고 이 모듈은 관여하지 않음.
4. **자동 축소 제안**: 뷰포트 리사이즈 시 `suggestAutoShrink(state, vh)` 호출. `changes`가 비어 있지 않고 `fits`이면 사용자 확인 후 `result.state`를 채택하거나, 제안만 토스트로 노출. 스크롤 트랙을 먼저 단계 하향하고, 그래도 부족할 때만 고정 트랙을 하향한다.
5. **직렬화**: `serializeState` 결과를 프로젝트/세션에 저장, 복원 시 `deserializeState`. 옵션(`stageHeights`, `minHeight`, `maxHeight`, `snapThreshold`)도 함께 보존된다.

## 주의점
- 없는 트랙 id·잘못된 stage·음수/NaN 높이는 예외 대신 원본 상태를 그대로 반환하므로 UI에서 별도 에러 처리 불필요.
- `setTrackHeight`는 클램프 후 스냅이 적용된다(예: 기본 설정에서 5px → 20으로 클램프 → collapsed 24로 스냅). 정밀 클램프만 필요하면 `snapThreshold: 0`.
- 초기 상태는 `height` > `stage` > `defaultHeight` > normal 순으로 해석하며, `stage`는 항상 현재 높이에서 가장 가까운 단계로 계산된다.
- `deserializeState`는 중복 id와 잘못된 항목을 건너뛰고, 음수/비유한 높이는 기본값(normal)으로 대체한다.
- 빈 트랙 목록·고정 트랙만 있는 경우 `scrollHeight`/`visibleScrollHeight`는 0, `scrollable`은 `false`.
