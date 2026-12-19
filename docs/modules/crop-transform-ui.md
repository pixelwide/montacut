# 통합 가이드 — crop-transform-ui

`crop-transform-ui.mjs`는 DOM 의존 없는 순수 모듈이다. 프리뷰 캔버스/핸들 렌더링과
포인터 이벤트만 본체에서 연결하면 된다. 상태는 항상 불변(새 객체 반환)이다.

## 좌표 규약
- `canvas = { width, height }` : 원본(소스) 픽셀 크기.
- `transform.cx/cy` : 프레임 **중심**의 캔버스 정규화 좌표(0~1).
- `transform.width/height` : 캔버스 가로/세로 기준 정규화 크기(1 = 전체).
- `transform.rotation` : 픽셀 공간 기준 시계방향 도(degree), `[-180, 180)`.
- `transform.anchor` : 프레임 로컬 정규화 피벗(0.5,0.5 = 중심). 드래그 시 고정점으로 갱신됨.
- `aspect` : **픽셀** 비율(w/h). 프리셋(`16:9`, `9:16`, `1:1`, `4:5`)은 `ASPECT_PRESETS` 참고.
- 회전·리사이즈 계산은 모두 픽셀 공간에서 수행하므로 캔버스가 정사각형이 아니어도 왜곡되지 않는다.

## 본체 연결 지점
1. **초기화**: `createInitialState({ canvas, transform, aspectLocked, aspect })`
   - 원본 이미지 크기를 `canvas`에 전달.
2. **핸들 드래그 (pointerdown/move/up)**
   - `planHandleDrag(state, { handle, pointer, modifiers }, { pointerSpace, preview })`
   - `handle`: `'nw'|'n'|'ne'|'e'|'se'|'s'|'sw'|'w'|'rotate'`
   - `pointerSpace`: `'normalized'`(기본) | `'pixel'` | `'preview'`(`preview` 크기 필요)
   - `modifiers.shiftKey` = 비율 고정/자유 토글, `modifiers.altKey` = 중심 기준 확대
   - 결과의 `state`를 채택하고, `anchor`는 필요 시 가이드/디버그 표시에 사용.
3. **회전 핸들**
   - `planRotationDrag(state, { pointer }, { snapDeg })` — 기본 15도 스냅, `snapDeg:false`로 자유 회전.
   - `planHandleDrag`에 `handle:'rotate'`로 위임해도 동일.
4. **비율 프리셋**
   - `applyAspectPreset(state, '16:9' | '9:16' | '1:1' | '4:5', { fitTo: 'canvas'|'frame' })`
   - 프리셋 선택 시 `aspectLocked=true`, `cropAspect`에 프리셋명 기록.
5. **크롭 결과**
   - `computeCropRect(state)` → `source`(원본 픽셀 사각형), `sourceRounded`, `polygon`(회전 반영 4모서리), `bounds`(AABB), `clippedBounds`.
   - 실제 크롭/내보내기는 `sourceRounded` 또는 `polygon`을 사용.
6. **안전 영역 경고**
   - `evaluateSafeArea(state, { safeMargin })` → `safe`, `insideCanvas`, `warnings[]`(`OUT_OF_SAFE_AREA`, `OUT_OF_CANVAS`), `overflow`, `canvasOverflow`.
   - UI 배지/경고 표시에 `warnings` 사용. `safeMargin` 기본 0.05(정규화, 0~0.45).
7. **프리뷰 렌더링**
   - `computePreviewState(state, { preview:{width,height}, showGuides, showThirds, showCenter, showSafeArea, showRotationHandle, rotateHandleOffset })`
   - 반환: `frame`, `handles[]`(id/kind/x/y/cursor/visible), `guides`(3분할·중심선·안전영역 선/사각형 + 표시 여부), `numeric`, `cropRect`, `safeArea`.
   - `preview`는 **캔버스와 같은 비율**을 권장. 비율이 다르면 회전 좌표가 시각적으로 왜곡된다.
   - `handles[].cursor`를 CSS cursor로 그대로 사용 가능.
8. **수치 입력 동기화**
   - 표시값: `getNumericValues(state)` (centerX/Y·width/height는 %, rotation은 도, aspect는 픽셀 비율).
   - 입력 반영: `applyNumericInput(state, { centerX, centerY, width, height, rotation }, { unit: 'percent'|'normalized' })` → 내부에서 `clampTransform` 수행.
9. **액션/레시피 API (AI·자동화용)**
   - 단일: `applyAction(state, action)` 또는 결과까지 필요하면 `evaluateAction(state, action)`.
   - 일괄: `runRecipe({ canvas, transform, aspectLocked, aspect, actions })` → `{ state, steps, results }`.
   - 액션: `dragHandle`, `rotate`, `setAspectPreset`, `setAspectLock`, `setNumeric`, `setRotation`, `setTransform`, `clamp`, `query`(`cropRect`|`safeArea`|`preview`|`numeric`).
   - 예시:
     ```js
     const { state, results } = runRecipe({
       canvas: { width: 1920, height: 1080 },
       actions: [
         { type: 'setAspectPreset', preset: '16:9' },
         { type: 'rotate', pointer: { x: 960 + 141.4, y: 540 - 141.4 }, options: { pointerSpace: 'pixel' } },
         { type: 'query', query: 'cropRect' },
       ],
     });
     ```

## 주의점
- 모든 상태 변경은 `clampTransform`을 거쳐 크기(`minSize=0.05`, `maxSize=1`)와 캔버스 포함(`contain=true`)이 보장된다. 다른 범위가 필요하면 `options.limits`로 조정.
- 비율 고정 상태에서 프리셋 변경/수치 입력은 현재 비율을 유지하도록 크기를 재계산한다.
- 회전 상태에서는 프레임 AABB가 캔버스를 벗어날 수 있으므로, 저장 전 `evaluateSafeArea(state).insideCanvas`를 확인할 것.
- `node --test crop-transform-ui.test.mjs`로 회귀 검증(현재 25개 통과).
