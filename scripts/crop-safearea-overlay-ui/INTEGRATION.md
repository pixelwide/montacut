# 통합 메모 (crop-safearea-overlay-ui)

DOM/프레임워크 의존 없는 순수 ESM 모듈. 본체 수정 없음.

## 연결 지점
- **클립 크롭 편집기**: 드래그 이동은 `moveCrop`, 핸들 드래그는 `resizeCrop`, 초기값·리셋·비율 변경은 `normalizeCrop`.
- **오버레이 캔버스/레이어**: `SAFE_AREA_PRESETS[state.safeArea].occluded`를 가림 영역으로 그리고, 자막·텍스트 요소는 `findSafeAreaCollisions`로 겹침 경고 표시.
- **저장/불러오기·AI 레시피**: 오버레이 상태 객체는 `createOverlayState`, 저장은 `serializeOverlayState`, 복원은 `deserializeOverlayState`.

## API 요약
- `normalizeCrop(rect, { minSize, aspect, sourceAspect, anchor })` → 0~1 정규화 크롭
- `moveCrop(crop, dx, dy)` / `resizeCrop(crop, handle, dx, dy, { aspect, sourceAspect, minSize })`
- `resolveAspect(aspect, sourceAspect)` / `ASPECT_PRESETS` (`free`, `16:9`, `9:16`, `1:1`)
- `getSafeAreaPreset(name)` / `normalizeSafeAreaName(name, fallback)` / `SAFE_AREA_PRESETS`
- `findSafeAreaCollisions(preset, elements)` → `{ elementId, occludedId, overlap, overlapArea, coverage }[]`
- `rectsOverlap(a, b)` / `intersectionRect(a, b)`
- `createOverlayState(recipe)` / `serializeOverlayState(state)` / `deserializeOverlayState(json)`

## 주의점
- 모든 사각형은 프레임 기준 `{ x, y, w, h }` 정규화 좌표. 렌더링 시 캔버스 크기를 곱한다.
- `aspect`는 **픽셀** 비율. 세로 영상(9:16)에 `9:16`을 잠그려면 `sourceAspect: 9/16`을 함께 넘겨야 한다(기본 1). 상태에 `sourceAspect`가 저장되어 왕복 시 유지된다.
- `safeArea: null`은 프리셋 없음, 잘못된 이름은 기본 `youtube-shorts`로 폴백. `findSafeAreaCollisions`는 잘못된 프리셋에 `RangeError`를 던진다.
- 겹침은 교차 면적이 0인 변 접촉을 포함하지 않는다. `coverage`는 요소 면적 대비 가림 비율.
- `deserializeOverlayState`는 깨진 JSON/비객체 입력 시 기본 상태를 반환하고, 0 크기 크롭은 `MIN_CROP_SIZE`로 보정한다.
