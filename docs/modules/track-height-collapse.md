# 연동 메모 (track-height-collapse.mjs)

DOM·프레임워크 의존 없는 순수 ESM 모듈. 모든 전이는 불변 상태를 반환하고, 변경이 없으면 원본 상태 참조를 그대로 돌려준다. UI와 AI/API가 같은 순수 전이 함수를 사용한다.

## API 요약
- `createTrackLayoutState(tracks, options?)` — `tracks: [{ id, kind?, height?, restoreHeight?, collapsed? }]`, `options: { minHeight?, maxHeight?, collapsedHeight?, defaultHeight?, timeline? }`
- `getTrackLayoutTrack(state, id)` — 트랙 상태 또는 `null`
- `clampTrackHeight(value, stateOrOptions?)` — 양수 유한값을 `[minHeight, maxHeight]`로 클램프, 비유한값은 `minHeight`
- `setTrackLayoutHeight(state, id, height)` — 높이 변경(클램프). `NaN·0·음수·Infinity·비숫자·없는 id`는 원본 유지
- `collapseTrackLayout(state, id)` / `expandTrackLayout(state, id)` / `toggleTrackLayoutCollapsed(state, id)` — 접힌 높이는 `collapsedHeight` 고정, 펼치면 `restoreHeight`(직전 높이) 복원, 중복 호출은 no-op
- `collapseAllTrackLayouts(state)` / `expandAllTrackLayouts(state)` — 전체 일괄 접기/펼치기, 트랙별 직전 높이 개별 복원, 중복 호출 no-op
- `soloExpandTrackLayout(state, id)` — 지정 트랙만 펼치고 나머지는 접음(솔로 보기), 중복 호출 no-op
- `getCollapsedTrackLayoutIds(state)` / `getExpandedTrackLayoutIds(state)` / `isSoloTrackLayoutView(state, id?)`
- `getTrackHeaderToggleModel(state, id)` — 트랙 헤더 아이콘 토글용 `{ collapsed, icon, iconOnly, pressed, ariaLabel, height, nextHeight }`
- `getTrackLayoutToolbarModel(state)` — 전체 접기/펼치기 아이콘 버튼용 `{ iconOnly, allCollapsed, anyCollapsed, collapseAll, expandAll, ... }`
- `serializeTrackHeightState(state)` / `deserializeTrackHeightState(jsonOrObject)` — 프로젝트 저장용 직렬화/복원(옵션·접힘·직전 높이·timeline 보존), 손상 입력은 `null`
- `executeTrackLayoutCommand(state, command)` / `runTrackLayoutRecipe(state, stepsOrRecipe)` — AI/API용 순수 명령 실행. 명령 타입은 `TRACK_LAYOUT_COMMAND_TYPES` 참고
- 상수: `STATE_VERSION`, `DEFAULT_MIN_HEIGHT`, `DEFAULT_MAX_HEIGHT`, `DEFAULT_TRACK_HEIGHT`, `DEFAULT_COLLAPSED_HEIGHT`

## 본체 연결 지점
1. **초기화**: 타임라인 트랙 목록을 `{ id, kind, height }`로 매핑해 `createTrackLayoutState(tracks, { timeline })` 호출. 저장된 레이아웃이 있으면 `deserializeTrackHeightState` 결과를 우선 사용. `timeline`에는 클립(`startMs`/`durationMs`)·`playheadMs`·`selection`을 넣어 두면 높이/접기 전이와 무관하게 그대로 보존된다.
2. **트랙 헤더 아이콘 토글**: `getTrackHeaderToggleModel(state, id)`의 `icon`/`ariaLabel`/`pressed`로 아이콘 버튼을 렌더하고 클릭 시 `toggleTrackLayoutCollapsed(state, id)` 호출. 툴바 일괄 버튼은 `getTrackLayoutToolbarModel(state)`의 `collapseAll`/`expandAll`을 사용해 `collapseAllTrackLayouts`/`expandAllTrackLayouts`에 연결. 솔로 보기는 `soloExpandTrackLayout(state, id)`.
3. **높이 드래그/입력**: 드래그 종료·높이 입력 시 `setTrackLayoutHeight(state, id, px)` 호출. 반환 상태의 `height`를 렌더링에 사용하고, 클립 시작/길이·플레이헤드·선택 상태는 `state.timeline`을 그대로 유지.
4. **AI/API·레시피**: `executeTrackLayoutCommand(state, { type, trackId, height?, collapsed? })` 또는 `runTrackLayoutRecipe(state, stepsOrVersionedRecipe)` 호출. 타입: `setHeight`·`collapse`·`expand`·`toggleCollapse`·`setCollapsed`·`collapseAll`·`expandAll`·`soloExpand`. 잘못된 단계·명령은 무시되고 원본 상태를 유지한다.
5. **저장/복원**: 프로젝트/세션 저장 시 `serializeTrackHeightState(state)`, 복원 시 `deserializeTrackHeightState(json)`.

## export 이름 충돌 확인
- 본체 `src/index.mjs`에 기존 네임스페이스 `trackHeightCollapse`(`track-height-collapse-ui.mjs`)가 있으므로 새 모듈은 `export * as trackHeightCollapseModel from './modules/track-height-collapse.mjs';`처럼 별도 네임스페이스로 추가한다.
- 현재 본체 모듈들에서 위 API export 이름(`createTrackLayoutState`, `setTrackLayoutHeight`, `collapseTrackLayout`, `expandTrackLayout`, `soloExpandTrackLayout`, `executeTrackLayoutCommand`, `runTrackLayoutRecipe`, `serializeTrackHeightState` 등)의 중복 export 0건 확인.

## 주의점
- 펼침 높이는 항상 `[minHeight, maxHeight]`로 클램프되고, 접힌 높이는 `collapsedHeight`로 고정된다.
- `setTrackLayoutHeight`는 접힌 트랙에 호출하면 펼치면서 해당 높이로 설정한다. `0` 이하는 잘못된 입력으로 보고 상태를 바꾸지 않는다.
- 플랫폼 의존 코드 없음(px·플레인 JSON). macOS 기준으로만 개발·검증하며 경로·단축키·아이콘 매핑은 호스트 어댑터 경계에 둔다.
