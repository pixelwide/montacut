# media-bin-sort-filter-ui 통합 노트

DOM·fs·네트워크 의존 없는 순수 ESM 모듈. 본체에서는 아래 지점에만 연결하면 된다.
미디어 풀 표시·가져오기 큐·재연결 로직은 포함하지 않으며, 항목 배열과 상태 객체만 다룬다.

## 1. 본체 연결 지점

| 본체 영역 | 호출 API | 비고 |
|---|---|---|
| 미디어 빈 툴바(정렬/필터/검색) | `applyAction(state, action, items)` | 반환 `state`를 보관, `inverse`를 undo 스택에 push |
| 미디어 빈 목록 렌더링 | `buildView(items, state)` | `items`(정렬·필터 완료), `resultCount`, `selectedCount`, `allSelected`, `partiallySelected` 사용 |
| 항목 클릭/Ctrl+A/반전/해제 | `applyAction`의 `toggle`·`selectAll`·`invert`·`clearSelection` | 선택은 필터 결과 안에서만 계산됨 |
| 프로젝트 저장/복원 | `serializeState` / `deserializeState` | JSON 문자열 왕복, 저장 시 선택 상태 포함 |
| 되돌리기(Undo) | `inverse` + `applyInverse` / `undoActions` | 역연산 정보는 직렬화 가능한 액션 객체 |
| AI/API 레시피 실행 | `runRecipe(recipe)` | `{ items, state?, actions?, undo? }` → `{ ok, state, view, inverses }` 또는 `{ ok:false, error }` |

## 2. 핵심 API

- `normalizeItem(input)` → `{ ...input, id, name, kind, durationMs, createdAt, used }`. `id` 필수. `kind` 미지정 시 확장자로 추론(`inferKind`).
- `createState(partial?)` / `normalizeState(state)` / `resetState()` → 검증·정규화된 상태.
- `sortItems(items, sortKey, sortDir)` → 새 배열. 키: `name | duration | createdAt | kind | used`, 방향: `asc | desc`.
- `filterItems(items, { kinds?, used?, query? })` / `matchesFilters(item, filters)` → 필터·검색만 적용(정렬 없음).
- `buildView(items, state)` → `{ state, items, totalCount, resultCount, selectedIds, selectedCount, allSelected, partiallySelected, filtersActive }`.
- `applyAction(state, action, items)` → `{ state, inverse }`. 액션: `sort | filter | query | toggle | selectAll | invert | clearSelection | setSelection | reset | restore`.
- `applyInverse(state, inverse, items)` / `undoActions(state, inverses, items)` → 이전 상태 복원. `inverses`는 적용 순서대로 전달.
- `serializeState` / `deserializeState` → 상태 JSON 왕복.

## 3. 옵션·규칙 요약

- 상태 형태: `{ sortKey, sortDir, kinds: [], used: 'all'|'used'|'unused', query: '', selectedIds: [] }`.
- `kinds: []`는 전체 허용. 종류 필터와 `used` 필터는 AND, `query`는 이름 부분 일치(대소문자 무시·앞뒤 공백 무시)로 AND 결합.
- 정렬은 안정 정렬: 키 값이 같은 항목은 입력 순서를 유지한다(desc에서도 동점은 입력 순서 유지). `kind`는 `video→audio→image→text` 순, 미지 종류는 마지막.
- 잘못된 키·방향·종류·필터·액션은 `MediaBinError`(`code`는 `ERROR_CODES`)로 거부. `runRecipe`는 예외 대신 `{ ok:false, error:{ code, message } }` 반환.
- 선택: `selectAll`은 현재 필터 결과 전체를 기존 선택에 합집합, `invert`는 필터 결과 안에서만 반전(결과 밖 선택 유지), `clearSelection`은 전체 해제. `buildView.selectedIds/selectedCount`는 필터 결과 기준.
- `normalizeState`는 `kinds`를 정규 순서로, `selectedIds`를 중복 제거·정렬해 직렬화 왕복을 결정적으로 만든다.
- 모든 함수는 입력 객체를 변경하지 않는다(순수).

## 4. 레시피 예시

```json
{
  "items": [
    { "id": "a", "name": "Beach.mp4", "durationMs": 3000, "used": true },
    { "id": "b", "name": "alpha.mp3", "durationMs": 1000, "used": false }
  ],
  "state": { "sortKey": "name", "sortDir": "asc" },
  "actions": [
    { "type": "filter", "kinds": ["video"], "used": "used" },
    { "type": "query", "query": "beach" },
    { "type": "selectAll" }
  ]
}
```

반환의 `inverses`를 그대로 `{ "items": ..., "state": ..., "undo": inverses }`에 넘기면 되돌리기 완료.
