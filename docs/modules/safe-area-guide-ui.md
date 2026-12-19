# 통합 가이드 — safe-area-guide-ui.mjs

DOM·프레임워크 의존 없는 순수 ES 모듈. 본체의 프리뷰 컨테이너와 상태 저장소에 아래 API만 연결하면 된다.

## 1. 연결 지점

- **프리뷰 렌더러**: `computeOverlayGeometry({ canvas, preview, state })` 결과의 `overlays[kind]`를 SVG/Canvas 오버레이 레이어에 그림.
  - `rects[]`: `{ id, x, y, width, height, normalized }` (픽셀 좌표는 프리뷰 컨테이너 기준, `normalized`는 캔버스 프레임 기준 0..1)
  - `lines[]`: `{ id, x1, y1, x2, y2, normalized }`
  - `visible`, `color`, `opacity`, `meta`를 그대로 스타일·표시 조건에 사용.
  - `frame.x/y/width/height`가 레터박스/필러박스 오프셋을 포함하므로 별도 보정 불필요.
- **설정 UI**: `createOverlayState`로 초기 상태 생성 후 `setOverlayEnabled`, `toggleOverlay`, `setActiveOverlay`, `setDisplayMode`, `setOpacity`, `setColorToken`, `setMarginPercent`, `setPlatform`으로 갱신. 모두 불변 상태를 반환한다.
- **설정 저장/복원**: `serializeState(state)` → 문자열 저장, `restoreState(saved)` → 정규화된 상태(잘못된 JSON/필드는 기본값으로 안전 복원).
- **AI/API·레시피 호출**: `describeOverlayCatalog()`로 종류·색상 토큰·프리셋 메타를 노출하고, `applyOverlayRecipe(state, recipe)`로 `{ show, hide, toggle, enabled, mode, active, opacity, color, marginPercent, platform, reset }`를 한 번에 적용.
- **가림 판정 배지/경고**: `detectOcclusions({ state, canvas, elements, safeKinds, includePlatformUi, includeSafe, platformAspectPolicy })` 결과를 요소별로 매핑. `elements`는 기본 정규화 좌표(`0..1`), `space: 'canvas'`면 캔버스 픽셀 입력. 반환은 입력 요소 순서, 요소 내 충돌은 `platform-ui` → `safe-outside` → `zoneId` 사전순으로 결정적이다. `overlapRatio`(요소 면적 대비), `overlapArea`, `overlapRect(s)` 제공.

## 2. 주요 API

| API | 용도 |
| --- | --- |
| `createOverlayState(overrides?)` | 기본/지정 상태 생성 |
| `getVisibleKinds(state)` | 현재 모드 기준 표시 종류 목록 |
| `computePreviewFrame({ canvas, preview })` | contain 핏 프레임·오프셋 계산 |
| `computeOverlayGeometry({ canvas, preview, state, platformAspectPolicy? })` | 전체 오버레이 기하 계산 |
| `detectOcclusions(options)` | 플랫폼 가림/세이프 이탈 겹침 판정 |
| `serializeState` / `restoreState` | 직렬화/복원 |
| `applyOverlayRecipe` / `describeOverlayCatalog` | 레시피 실행·메타 조회 |

## 3. 통합 시 주의점

- **좌표 기준**: `computeOverlayGeometry`의 픽셀 값은 `preview.width/height` 컨테이너 기준이며, `frame` 오프셋이 이미 반영되어 있다. 프리뷰 크기가 바뀔 때마다 재계산할 것(캔버스 해상도는 `canvas.width/height`로 전달).
- **경계 규칙**: 여백은 `0..50%`로 클램프(50%는 0크기 사각형), 투명도는 `0..1`, 프리뷰 크기 0/음수는 `frame.empty=true`와 0 좌표로 반환, 잘못된 캔버스 크기는 1920×1080 폴백 + `warnings`에 `invalid-canvas-size`.
- **플랫폼 프리셋 비율**: 프리셋은 9:16 기준. 9:16이 아니면 기본 정책 `normalized`가 동일 정규화 영역을 투영하고 `meta.unsupportedAspect=true`, `meta.aspectSupport='fallback-normalized'`, `warnings`에 `platform-aspect-fallback`을 남긴다. 영역을 숨기려면 `platformAspectPolicy: 'hide'`.
- **배타 모드**: `mode: 'exclusive'`에서는 `enabled`가 true인 `activeKind` 하나만 표시된다. 활성 항목을 끄면 `activeKind=null`로 아무것도 표시되지 않는다.
- **가림 판정 기본 세이프**: `safeKinds` 기본값은 `['actionSafe']`. 타이틀/자막 세이프까지 검사하려면 `['actionSafe','titleSafe','subtitleSafe']`를 명시할 것.
- **직렬화 버전**: `version: 1`. `restoreState`는 알 수 없는 키를 버리고 누락/범위 밖 값을 정규화하므로 저장 데이터 마이그레이션에 관대하다.
