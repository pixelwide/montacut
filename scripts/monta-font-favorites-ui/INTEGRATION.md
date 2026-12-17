# monta-font-favorites-ui 통합 메모

DOM 의존 없는 순수 ESM 모듈. 텍스트 편집 폰트 선택기에서 상태/목록 계산만 담당한다.

## 본체 연결 지점
- **폰트 선택기 상태**: 즐겨찾기/최근 사용 상태는 `createState()`로 만들고 `toggleFavorite(state, name)`, `touchRecent(state, name)` 결과로 교체한다(불변).
- **목록 렌더링**: `visibleFonts(fonts, state, query)` 하나로 검색+즐겨찾기 우선 정렬된 배열을 받아 그대로 렌더링한다.
- **영속화**: `serializeState(state)` 문자열을 저장하고 시작 시 `deserializeState(json)`로 복원한다. 저장 키는 예: `monta.fontFavorites.v1` (버전 필드 포함).
- **AI/도구 제어**: `applyRecipe(state, { action, ... })` 또는 `runRecipe(state, steps)`로 토글·사용기록·초기화·목록조회를 지시한다.

## API 요약
- `normalizeFontName(name)`, `createState(initial?)`, `isFavorite(state, name)`
- `toggleFavorite(state, name)`, `touchRecent(state, name)`
- `searchFonts(fonts, query?)`, `sortFonts(fonts, state?)`, `visibleFonts(fonts, state?, query?)`
- `serializeState(state)`, `deserializeState(json)`
- `RECIPES`, `applyRecipe(state, recipe)`, `runRecipe(state, steps)`
- `MAX_RECENT_DEFAULT`(8), `STATE_VERSION`(1)

## 통합 시 주의점
- 폰트 항목은 `{ name: string, ... }` 형태를 가정한다. 이름 매칭은 trim 후 정확 일치(즐겨찾기/최근), 검색은 부분·대소문자 무시.
- 빈/공백 이름과 잘못된 `maxRecent`는 예외를 던진다. 저장 데이터 복원 시 `try/catch`로 감싸 손상 시 `createState()`로 폴백할 것.
- 상태는 불변이므로 반환값을 반드시 새 상태로 반영해야 한다.
- 저장 데이터는 사용자 로컬 설정이며 비밀·개인정보를 넣지 않는다. `recent`는 `maxRecent`로 자동 절단된다.
- 정렬은 안정 정렬(즐겨찾기 외 상대 순서 유지). UI의 실제 필터/가상 스크롤 로직은 본체에서 이 배열을 소비만 한다.
