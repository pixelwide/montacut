# 연동 메모 — preview-safe-area-guide

DOM·프레임워크·플랫폼 의존 없는 순수 ESM 모듈. 미리보기 전용 상태이며 렌더 출력 좌표에 영향을 주지 않는다(`affectsRenderOutput: false`).

## 파일
- `src/modules/preview-safe-area-guide.mjs` — 순수 모듈
- `src/modules/preview-safe-area-guide.test.mjs` — `node --test` 테스트 19개 전원 통과
- `package.json` — `npm test` = `node --test`

## 본체 연결 지점
1. **미리보기 패널** (`src/components/editor/ViewerPanel.svelte`의 `.stage-box` / `.embedded-stage`):
   - 캔버스는 `project.timeline.sequence.width/height`(또는 `createSafeAreaGuideState({ canvas: { width, height } })`)로 상태를 만든다.
   - 매 프레임/리사이즈마다 `resolveSafeAreaGuideRender({ state, viewport, zoom, panX, panY })` 또는 줌·팬 상태가 있으면 `transform: { scale, offsetX, offsetY }`를 넘긴다.
   - `draw.rects` / `draw.lines`를 오버레이 SVG/Canvas에 그리고 `draw.opacity`, `draw.lineWidth`를 스타일로 적용한다. `viewportSpace`는 뷰포트 px, `canvasSpace`는 줌·팬과 무관한 캔버스 px 기준이다.
   - `src/modules/preview-zoom-pan.mjs`의 `state.scale`, `state.offsetX`, `state.offsetY`를 그대로 `transform`으로 전달하면 가이드가 캔버스 기준을 유지한 채 확대·팬을 따라간다.
2. **아이콘 토글 UI** (`ViewerPanel.svelte`의 `.overlay-toggles`):
   - 기존 체크박스 라벨을 `getSafeAreaGuideToggleButtons(state)`의 작은 아이콘 버튼으로 교체한다. 각 항목은 `{ id, layer, icon, label, shortLabel, active, ariaPressed, group }`를 제공한다.
   - 클릭 시 `toggleSafeAreaGuideLayer(state, button.layer)` 결과를 상태에 저장한다. 중앙·삼분할·안전영역은 독립 토글되어 임의 조합이 가능하다.
3. **상태 저장/복원** (`EditorShell.svelte`의 세션 뷰 상태):
   - `serializeSafeAreaGuideState(state)` 문자열을 저장하고 열기 시 `deserializeSafeAreaGuideState(saved)`를 사용한다. 손상 입력은 `RangeError`/`TypeError`로 거부하므로 호스트에서 잡아 기본 상태로 폴백한다.
   - 프로젝트/렌더 데이터와 분리된 미리보기 전용 상태로 둔다.
4. **AI/API·레시피**:
   - `describeSafeAreaGuideCatalog()`로 레이어·아이콘·기본 비율·캔버스 프리셋·명령 목록을 노출한다.
   - `executeSafeAreaGuideCommand(state, command)` / `runSafeAreaGuideRecipe(state, stepsOr{steps})`로 `toggle`, `setVisible`, `show`, `hide`, `only`, `setCanvas`, `setSafeRatio`, `setOpacity`, `setLineWidth`, `reset`을 실행한다.
   - 차단 시 `{ ok:false, blocked:true, reason, message, state }`를 반환하고 `GUIDE_BLOCK_REASONS`로 사유를 구분한다.

## API 요약
- 상수: `SAFE_AREA_GUIDE_VERSION`, `SAFE_AREA_GUIDE_FORMAT`, `SAFE_AREA_GUIDE_SCOPE`, `SAFE_AREA_LAYERS`, `GUIDE_LAYERS`, `OVERLAY_LAYERS`, `DEFAULT_SAFE_RATIOS`, `DEFAULT_VISIBLE`, `SAFE_AREA_GUIDE_DEFAULT_OPACITY`, `DEFAULT_LINE_WIDTH`, `MAX_LINE_WIDTH`, `CANVAS_PRESETS`, `LAYER_META`, `GUIDE_BLOCK_REASONS`
- 캔버스/비율: `resolveCanvasSize`, `describeCanvasSize`, `normalizeSafeAreaRatios`, `normalizeSafeAreaGuideVisibility`
- 상태: `createSafeAreaGuideState`, `normalizeSafeAreaGuideState`, `toggleSafeAreaGuideLayer`, `setSafeAreaGuideLayerVisible`, `setSafeAreaGuideCanvas`, `setSafeAreaGuideRatio`, `setSafeAreaGuideOpacity`, `setSafeAreaGuideLineWidth`, `resetSafeAreaGuideState`, `getVisibleSafeAreaGuideLayers`, `getSafeAreaGuideCombinationKey`, `getSafeAreaGuideToggleButtons`, `getSafeAreaGuideSummary`
- 기하: `computeSafeAreaRects({ canvas, ratios? })`, `computeGuideLines({ canvas, kind })`, `computeCanvasGuideGeometry(state)`
- 변환/렌더: `normalizeViewTransform`, `computeContainTransform({ canvas, viewport })`, `composePreviewTransform({ canvas, viewport, zoom?, panX?, panY? })`, `transformPoint`, `inverseTransformPoint`, `transformGuideGeometry`, `resolveSafeAreaGuideRender`
- 직렬화: `serializeSafeAreaGuideState`, `deserializeSafeAreaGuideState`
- AI/API: `executeSafeAreaGuideCommand`, `runSafeAreaGuideRecipe`, `describeSafeAreaGuideCatalog`

## 데이터 계약
```js
// state (JSON 직렬화 가능, 동결)
{
  version: 1,
  canvas: { width: 1920, height: 1080 }, // 또는 '16:9' | '9:16' | '1:1' 등 프리셋 입력
  safeRatios: { actionSafe: 0.93, subtitleSafe: 0.90, titleSafe: 0.90 },
  visible: { actionSafe: true, subtitleSafe: true, titleSafe: false, center: false, thirds: false },
  opacity: 0.75,
  lineWidth: 1,
  exportExclude: true,
  affectsRenderOutput: false,
}

// transform (preview-zoom-pan 상태와 호환)
{ scale: 1.0, offsetX: 0, offsetY: 0 } // viewport = canvas * scale + offset
```

- 안전영역은 캔버스 폭·높이에 각 비율을 곱한 중앙 정렬 사각형이다. 세로(9:16)·정사각(1:1) 캔버스에서도 동일 규칙으로 계산된다.
- `computeCanvasGuideGeometry`의 `visibleRects`/`visibleLines`는 캔버스 좌표이며 줌·팬과 무관하게 불변이다. `resolveSafeAreaGuideRender`의 `viewportSpace`/`draw`가 변환된 뷰포트 좌표를 담는다.

## export 이름 충돌 확인
- 본체(`montacut-publish`)의 `src/`, `engine/`, `desktop/`, `scripts/` 전체에서 이 모듈의 export 식별자 46개와 겹치는 선언이 없음을 grep으로 확인했다.
- 기존 `DEFAULT_OPACITY` 충돌이 있어 `SAFE_AREA_GUIDE_DEFAULT_OPACITY`로 개명했다.

## 플랫폼 경계
- 경로·인코더·단축키·OS 분기 등 플랫폼 의존 코드 없음. 맥 전용 부분 없음.
- 캔버스/뷰포트 픽셀 크기 산출, 아이콘 세트 매핑, 단축키·파일 저장 경로는 호스트 계층에 둔다.

## 테스트 증거
- 실행: `node --test` (작업 루트)
- 결과: `tests 19`, `pass 19`, `fail 0`
- 범위: 상수/메타 동결, 캔버스 프리셋·가로/세로/정사각 판별, 자막 90%·액션 93%·커스텀 비율 안전영역 좌표, 중앙·삼분할 캔버스 좌표, 상태 생성/검증/불변성, 레이어 토글 조합, 아이콘 토글 버튼 모델, contain 핏(레터박스/필러박스/정확), 줌·팬 시 캔버스 좌표 불변·뷰포트 변환·역변환, 렌더 draw 필터링·미리보기 전용 표시, 직렬화 왕복·손상 입력 거부, AI 명령/레시피 차단, 카탈로그 메타.
