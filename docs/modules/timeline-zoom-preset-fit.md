# 연동 메모 — timeline-zoom-preset-fit

## 파일
- `src/modules/timeline-zoom-preset-fit.mjs` — DOM·프레임워크·플랫폼 의존 없는 순수 ESM 모듈 (시간=초, 크기=px)
- `src/modules/timeline-zoom-preset-fit.test.mjs` — `node --test` 테스트 16개 전원 통과

모든 함수는 입력을 변경하지 않으며, 상태 전이는 새 JSON 직렬화 가능 객체를 반환한다. UI와 AI/API가 같은 순수 함수와 `executeZoomCommand`/`runZoomRecipe`를 공유한다.

## API
- 상수: `TIMELINE_ZOOM_VERSION`, `DEFAULT_ZOOM_VIEWPORT_WIDTH_PX`(1000), `DEFAULT_ZOOM_STEP_FACTOR`(1.25), `CUSTOM_ZOOM_PRESET_ID`, `ZOOM_PRESETS`(`all` 전체 · `1m` 1분 · `30s` 30초 · `10s` 10초 · `1s` 1초), `ZOOM_PRESET_IDS`, `ZOOM_BLOCK_REASONS`
- 프리셋: `getZoomPreset(id)`, `getPresetSpanSec(id, projectDurationSec)`, `findNearestZoomPreset(visibleSpanSec, projectDurationSec)` — 현재 구간 길이에서 가장 가까운 프리셋 id 판정(절대초 차이, 동률은 프리셋 순서)
- 계산(순수):
  - `computeFitAllZoom({ projectDurationSec, viewportWidthPx })` → `{ pxPerSec, scrollPx: 0, visibleSpanSec, presetId: 'all' }`
  - `computeFitRangeZoom({ startSec, endSec }, { projectDurationSec, viewportWidthPx, paddingPx? })` → 선택 구간이 뷰포트에 들어오는 `pxPerSec`, `scrollPx`
  - `computeBoundingClipRange(clips)`, `fitClipsToViewport(clips, options)` — 선택 클립들의 합집합 구간 맞춤. 널 항목·0 이하 길이·음수 시작 거부
  - `computePlayheadAnchoredZoom({ pxPerSec, newPxPerSec, scrollPx, playheadSec, viewportWidthPx, projectDurationSec })` → 재생헤드 화면 x 위치를 유지하는 스크롤 오프셋 보정(`clamped`로 경계 보정 여부 반환)
  - `computeMaxScrollPx(...)`, `clampZoomScrollPx(...)`
- 상태: `createZoomState(initial?)`, `normalizeZoomState(state)`
  - `state = { version, projectDurationSec, viewportWidthPx, pxPerSec, scrollPx, presetId }` (`presetId`는 프리셋 id 또는 `custom`)
  - 전이: `applyZoomPreset(state, presetId, playheadSec?)`, `zoomStateByFactor(state, factor, playheadSec?)`, `zoomStateTo(state, pxPerSec, playheadSec?)`, `fitZoomStateAll(state)`, `fitZoomStateRange(state, range, { paddingPx? })`, `fitZoomStateClips(state, clips, { paddingPx? })`
  - 조회: `getZoomVisibleRange(state)` → `{ startSec, endSec, spanSec }`, `findNearestZoomPresetForState(state)`
- AI/API:
  - `executeZoomCommand(state, command)` → `{ ok, status, state, blocked, result }` (차단 시 원본 state 참조 유지)
  - `runZoomRecipe(state, stepsOr{steps})` → `{ ok, status, state, blocked, results, failedStepIndex }` (첫 차단 단계에서 중단)
  - command: `{ type: 'setPreset', presetId, playheadSec? }`, `{ type: 'zoomIn'|'zoomOut', factor?, playheadSec? }`, `{ type: 'zoomTo', pxPerSec, playheadSec? }`, `{ type: 'fitAll' }`, `{ type: 'fitRange', range, paddingPx? }`, `{ type: 'fitClips', clips, paddingPx? }`
- 직렬화: `serializeZoomState(state)` → JSON 문자열, `deserializeZoomState(jsonOrObject)` → 정규화 상태 또는 손상 입력 시 `null`

## 본체 연결 지점
1. **초기화/복원**: 프로젝트 열기 시 `projectDurationSec`(초)과 타임라인 뷰포트 폭을 넘겨 `createZoomState` 호출. 저장된 값이 있으면 `deserializeZoomState` 결과를 우선 사용.
2. **아이콘 툴바**: 확대/축소 아이콘은 `executeZoomCommand(state, { type: 'zoomIn'|'zoomOut', playheadSec })`, 전체맞춤 아이콘은 `{ type: 'fitAll' }`. 프리셋 메뉴는 `{ type: 'setPreset', presetId, playheadSec }`.
3. **클립 선택 맞춤**: 선택 클립 목록을 `{ startSec, endSec }`로 매핑해 `{ type: 'fitClips', clips, paddingPx }` 호출. `start`/`end` 키도 허용된다.
4. **렌더러/스크롤**: 결과 `state.pxPerSec`와 `state.scrollPx`를 그대로 적용. 현재 구간 표시·프리셋 하이라이트는 `getZoomVisibleRange`, `findNearestZoomPresetForState` 사용.
5. **프레임 기반 본체 어댑터**: 본체 `timelineMath`는 프레임/fps 기반이므로 호스트에서 `sec = frame / fps`로 변환해 전달하고, 결과 `pxPerSec`/`scrollPx`는 그대로 사용한다.
6. **저장**: 프로젝트·세션 저장 시 `serializeZoomState(state)`를 기록하고 복원 시 `deserializeZoomState` 사용.

## export 이름 충돌 확인
- 본체(`montacut-publish`)에는 현재 `src/modules/` 디렉터리가 없고, `src/`, `engine/`, `desktop/` 전체에서 이 모듈의 export 식별자와 겹치는 기존 선언이 없음을 확인했다. (`computeZoomAnchorScroll` 등 기존 `timelineMath` 함수와도 이름이 겹치지 않는다.)

## 플랫폼 경계
- 경로·인코더·단축키·OS 분기 등 플랫폼 의존 코드 없음. 맥 전용 부분 없음.
- 시간 단위는 초, 크기는 px이므로 macOS/Windows/Linux 어댑터에서 동일하게 동작한다. 프레임 변환·아이콘 매핑·파일 경로는 호스트 계층에 둔다.

## 테스트 증거
- 실행: `node --test` (작업 루트)
- 결과: `tests 16`, `pass 16`, `fail 0`
- 범위: 프리셋 정의/검증, 최근접 프리셋 판정, 전체 맞춤, 구간·클립 맞춤(패딩/경계 클램프), 재생헤드 중심 줌, 잘못된 입력(0 이하 길이·널 항목·뷰포트 0) 방어, 상태 생성/정규화/전이/불변성, AI 명령·레시피, 직렬화 왕복 및 손상 입력 복원.
