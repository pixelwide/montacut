# command-palette-ui 통합 지점

순수 ES 모듈(`command-palette-ui.mjs`) — DOM/단축키/클립 연산 없음. 본체에서는 상태를 보관하고 렌더링·키맵·실행만 연결한다.

## 본체 연결 지점

| 본체 영역 | 연결 |
|---|---|
| 키맵(팔레트 열기) | `openPalette(state, catalog)` → 반환 상태 저장 후 렌더 |
| 검색 입력 | `setQuery(state, catalog, text)`, `setCategory(state, catalog, category \| null)` |
| 목록 렌더 | `getPaletteView(state, catalog)`의 `items/selectedId/selectedIndex/hasPrev/hasNext` 사용 |
| 위/아래·페이지 | `moveSelection(state, catalog, ±1)`, `setPage(state, catalog, page)` |
| 마우스 호버 | `setHovered(state, catalog, id)` (현재 필터 결과에 없는 id는 거부) |
| 즐겨찾기/최근 | `toggleFavorite`, `recordRecent` — 결과를 `paletteStateToJSON`으로 저장 |
| 확정(Enter) | `confirmSelection(state, catalog, contextFlags)` → `plan.executable`이면 본체가 명령 실행 |
| 취소(Esc) | `cancelPalette(state)` — 열기 직전 스냅샷 복원 |
| 위험 명령 확인 | `plan.requiresConfirmation`/`plan.nextStep === 'confirm'`일 때 본체가 확인 UI 표시 후 실행 |
| AI/API 조회 | `queryCommands(catalog, {query, category, recent, favorites, page, pageSize})`, `buildExecutionPlan(command, flags)` |
| 영속화 | `catalogToJSON/catalogFromJSON`, `paletteStateToJSON/paletteStateFromJSON(json, catalog)` |

## 핵심 API

- 모델: `createCatalog(commands)` — `{id, title, category, keywords[], shortcut, requires[], risk}` (`risk`: `low|medium|high`), 중복 id 거부.
- 탐색: `queryCommands(catalog, options)` → `{items, total, page, pageSize, totalPages, hasNext, hasPrev}`. 제목·키워드 대소문자 무시 부분 검색, 카테고리 필터, 최근→제목일치→즐겨찾기→카탈로그 순 정렬, 빈 검색어에서도 최근·즐겨찾기 우선, 페이지 범위 보정.
- 상태: `createPaletteState({pageSize, recentLimit, favorites, recent})`. 모든 상태/카탈로그는 불변(frozen), 변경 없는 연산은 동일 객체 반환.
- 실행 계획: `buildExecutionPlan(command, contextFlags)` → `{commandId, title, risk, executable, missing[], reason, requiresConfirmation, nextStep}`. `requires` 키가 `true`가 아니면 `missing`/`reason: "missing:<keys>"`. `risk === 'high'`면 `requiresConfirmation: true`.
- 확정: `confirmSelection` → `{state, plan}`. 실행 불가 시 상태 그대로(동일 객체) 반환, 실행 가능 시 팔레트 닫기·검색 초기화·최근 갱신(중복 제거, `recentLimit` 상한).
- 뷰: `getPaletteView(state, catalog)` → 렌더용 스냅샷(`selectedCommand`, `canConfirm` 포함).

## 주의점

- `setQuery/setCategory/setPage/moveSelection/setHovered/confirmSelection`은 열린 상태에서만 동작(닫힘이면 예외). `toggleFavorite/recordRecent`는 닫힌 상태에서도 가능.
- 선택은 항상 현재 필터·페이지 결과 안에서 유지된다. 페이지를 넘기면 선택이 해당 페이지 첫 항목으로 이동하고, 선택 이동이 페이지 경계를 넘으면 `page`도 따라 갱신된다.
- `cancelPalette`는 **열기 직전** 스냅샷(`query/category/page/selectedId`)을 복원한다. 확정 후에는 검색 상태를 초기화하므로 다음 열기는 빈 검색으로 시작한다.
- `paletteStateFromJSON(json, catalog)`에 `catalog`을 넘기면 `selectedId/favorites/recent/previous.selectedId`의 없는 명령 참조를 거부한다. 카탈로그가 바뀔 수 있으면 반드시 catalog를 함께 전달할 것.
- `confirmSelection`은 실행 자체를 하지 않는다. `plan.executable && !plan.requiresConfirmation`이면 즉시 실행, `requiresConfirmation`이면 본체 확인 단계 후 실행.
- 위험 등급은 `high`만 확인 단계를 요구한다(`medium`은 표시용).
