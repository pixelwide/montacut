# 연동 메모 — preview-zoom-pan

DOM·프레임워크·플랫폼 의존 없는 순수 ESM 모듈. 크기/오프셋은 CSS px, 입력 불변, 상태 전이는 새 JSON 직렬화 가능 객체 반환. 줌·팬 상태는 **미리보기 전용**이며 렌더 출력 좌표에 영향을 주지 않는다.

## 파일
- `src/modules/preview-zoom-pan.mjs` — 순수 모듈
- `src/modules/preview-zoom-pan.test.mjs` — `node --test` 테스트 22개 전원 통과

## 데이터 계약
```js
// 뷰포트/소스 (호스트가 실제 픽셀 크기 전달)
{ sourceWidth, sourceHeight, viewportWidth, viewportHeight }

// state (JSON 직렬화 가능)
{
  version: 1,
  scope: 'preview-only',
  affectsRenderOutput: false,   // 항상 false로 정규화
  sourceWidth, sourceHeight, viewportWidth, viewportHeight,
  scale,        // 소스 px 대비 절대 배율 (fit ~ 400%)
  offsetX, offsetY, // 콘텐츠 좌상단의 뷰포트 상대 위치(CSS px)
  presetId,     // 'fit' | '50' | '100' | '200' | '400' | 'custom' (파생값)
}

// anchor (커서 기준 확대)
{ cursorX, cursorY } // 또는 { anchorX, anchorY }, 뷰포트 px
```

## API
- 상수: `PREVIEW_ZOOM_PAN_VERSION`(1), `PREVIEW_ZOOM_PAN_SCOPE`('preview-only'), `PREVIEW_ZOOM_FIT_PRESET_ID`('fit'), `MAX_ZOOM_SCALE`(4), `PREVIEW_ZOOM_PRESETS`(맞춤/50/100/200/400%), `PREVIEW_ZOOM_PRESET_IDS`, `PREVIEW_ZOOM_BLOCK_REASONS`
- 계산(순수):
  - `computeFitScale(vp)` — contain 맞춤 배율
  - `getZoomBounds(vp)` — `{ minScale: fitScale, maxScale: max(4, fitScale) }`
  - `clampZoomScale(scale, vp)`, `resolveZoomPreset(presetId, vp)`, `findNearestZoomPresetId(scale, vp)`
  - `computePanLimits(scale, vp)` — `{ minX, maxX, minY, maxY, canPanX, canPanY }` (맞춤/여유 축은 중앙 고정)
  - `clampPanOffset(offsetX, offsetY, scale, vp)`, `computeFitTransform(vp)`, `computeContentRect(state)`
  - `computeAnchoredZoom(state, { anchorX, anchorY, scale? | presetId? })` — 앵커 지점의 소스 픽셀을 고정하고 팬 한계로 클램프(`clamped` 반환)
  - `computeCursorAnchoredZoom(state, { cursorX, cursorY, ... })`, `computeCenterAnchoredZoom(state, { scale? | presetId? })`
- 상태: `createPreviewZoomPanState({ ...vp, initial? })`(기본 맞춤), `normalizePreviewZoomPanState(state)`
  - 전이: `applyPreviewZoomPreset(state, presetId, anchor?)`, `stepPreviewZoom(state, 'in'|'out', anchor?)`(맞춤→50→100→200→400 순회·양끝 클램프), `setPreviewZoomScale(state, scale, anchor?)`, `panPreviewBy(state, { dx, dy })`, `panPreviewTo(state, { offsetX, offsetY })`, `resetPreviewZoomFit(state)`
  - 판정/표시: `isFitPreviewZoom(state)`, `getPreviewZoomDisplay(state)` → `{ icon: 'fit'|'zoom', label, presetId, scale, percentOfSource, percentOfFit, isFit }` (작은 아이콘·배율 표시용)
  - 렌더 분리: `getPreviewZoomRenderSeparation(state)` → `{ scope: 'preview-only', affectsRenderOutput: false, renderTransform: { scale: 1, offsetX: 0, offsetY: 0 }, previewTransform }`
- AI/API:
  - `executePreviewZoomPanCommand(state, command)` → `{ ok, status, blocked, message, state, result }` (차단 시 원본 state 참조 유지)
  - `runPreviewZoomPanRecipe(state, stepsOr{steps})` → `{ ok, status, blocked, state, results, failedStepIndex }` (첫 차단 단계에서 중단)
  - command: `{ type: 'setPreset', presetId, anchor? }`, `{ type: 'zoomIn'|'zoomOut', anchor? }`, `{ type: 'zoomTo', scale?|percent?, anchor? }`, `{ type: 'panBy', dx, dy }`, `{ type: 'panTo', offsetX?, offsetY? }`, `{ type: 'fit'|'resetFit' }`
- 직렬화: `serializePreviewZoomPanState(state)` → JSON 문자열, `deserializePreviewZoomPanState(jsonOrObject)` → 정규화 상태 또는 손상 입력 시 `null`

## 본체 연결 지점
1. **미리보기 패널** (`src/components/editor/ViewerPanel.svelte`의 `.stage-box` / `.embedded-img`): 소스·뷰포트 크기로 `createPreviewZoomPanState` 초기화. `.embedded-img`에 `previewTransform`을 CSS transform(`translate` + `scale`)으로 적용하고, 맞춤 모드에서는 기존 `object-fit: contain` 표시를 그대로 둔다.
2. **휠/핀치 확대**: 포인터 좌표를 `cursorX/cursorY`로 넘겨 `executePreviewZoomPanCommand(state, { type: 'zoomIn'|'zoomOut'|'zoomTo', anchor: { cursorX, cursorY }, ... })` 호출.
3. **드래그 팬**: `pointerdown`에서 시작 오프셋 저장, `pointermove` 델타로 `{ type: 'panBy', dx, dy }` 호출(모듈이 화면 밖 이탈 방지 클램프 수행). 더블클릭/맞춤 아이콘은 `{ type: 'fit' }`.
4. **아이콘 UI**: `getPreviewZoomDisplay(state)`의 `icon`/`label`로 작은 배율 표시·아이콘만 노출. 프리셋 메뉴는 `{ type: 'setPreset', presetId }`.
5. **상태 저장/복원**: `EditorShell.svelte`의 세션 뷰 상태에 `serializePreviewZoomPanState(state)` 결과를 저장하고 열기 시 `deserializePreviewZoomPanState` 사용(실패 시 `null` → 맞춤으로 시작). 프로젝트 저장 데이터·렌더 명령과 분리한다.
6. **렌더/출력 무영향 보장**: 내보내기·프레임 표시 좌표는 기존 경로를 그대로 사용하고, 미리보기 변환만 `getPreviewZoomRenderSeparation(state).previewTransform`으로 적용한다. `state.affectsRenderOutput`은 항상 `false`.
7. **AI/API**: `src/lib/editor/api.ts` 계층에서 명령/레시피 JSON을 `executePreviewZoomPanCommand` / `runPreviewZoomPanRecipe`로 전달. 차단 사유는 `PREVIEW_ZOOM_BLOCK_REASONS`로 구분한다.

## export 이름 충돌 확인
- 본체(`montacut-publish`)의 `src/`, `engine/`, `desktop/` 전체에서 이 모듈의 export 식별자와 겹치는 기존 선언이 없음을 grep으로 확인했다. (`src/modules/` 디렉터리는 현재 없음. 기존 `timelineMath`의 `computeZoomAnchorScroll`과도 이름이 겹치지 않는다.)

## 플랫폼 경계
- 경로·인코더·단축키·OS 분기 등 플랫폼 의존 코드 없음. 맥 전용 부분 없음.
- 크기 단위는 CSS px이므로 macOS/Windows/Linux 어댑터에서 동일하게 동작한다. 실제 소스/뷰포트 픽셀 크기 산출, 아이콘 매핑, 단축키·파일 경로는 호스트 계층에 둔다.

## 테스트 증거
- 실행: `node --test` (작업 루트)
- 결과: `tests 22`, `pass 22`, `fail 0`
- 범위: 프리셋 정의/검증, contain 맞춤·배율 상하한 클램프, 최근접 프리셋, 팬 한계/중앙 고정, 커서·화면중심 앵커 확대, 맞춤 복귀 판정, 드래그 팬 클램프(가로/세로/세로형 소스), 아이콘·배율 표시 모델, 렌더 출력 분리, 상태 생성/정규화/불변성, AI 명령·레시피 차단, 직렬화 왕복 및 손상 입력 복원.
