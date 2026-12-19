# media-pool-search-filter-sort 통합 메모

DOM·fs·네트워크 의존 없는 순수 ESM 모듈. 본체에서는 상태 보관과 렌더 호출만 연결하면 된다.
플랫폼 의존 코드 없음(맥/윈도우 공통 순수 JS)이므로 별도 경계 교체가 필요 없다.

## 본체 연결 지점

| 본체 영역 | 호출 API | 비고 |
|---|---|---|
| 미디어 풀 검색창 1개 | `setMediaPoolQuery(state, text)` 또는 `applyMediaPoolAction(state, { type: 'setQuery', query })` | 이름 부분 일치, 대소문자 무시, 앞뒤 공백 정리 |
| 검색어 초기화(X/ESC) | `clearMediaPoolQuery(state)` 또는 `{ type: 'clearQuery' }` | 결과 `inverse`로 이전 검색어 복원 가능 |
| 종류 아이콘 토글(영상·오디오·이미지·자막) | `toggleMediaPoolKind(state, kind)` 또는 `{ type: 'toggleKind', kind }` | 다중 선택, 전부 해제(`kinds: []`)는 전체 |
| 사용 중/미사용 필터 | `setMediaPoolUsage(state, 'all'\|'used'\|'unused')` | 종류 필터·검색어와 AND 결합 |
| 정렬 아이콘/메뉴 | `setMediaPoolSort(state, key, dir?)`, `toggleMediaPoolSortDirection(state)` | `key`: `name`\|`addedAt`\|`duration`\|`size` |
| 풀 목록 렌더 | `buildMediaPoolQueryView(items, state)` | `{ state, items, totalCount, visibleCount, isEmpty, filtersActive }` |
| 프로젝트 저장/복원 | `serializeMediaPoolState(state)` / `deserializeMediaPoolState(raw)` | JSON 문자열 왕복, 손상 입력은 기본 상태 |
| AI/API 레시피 | `runMediaPoolRecipe({ items, state?, actions? })` | `{ ok, state, items, view, inverses }` 또는 `{ ok:false, error }` |
| AI/API 직접 호출 | `queryMediaPoolItems(items, state)` | 레시피와 같은 필터·정렬 결과 |

## API 요약

- 상태: `MEDIA_POOL_DEFAULT_STATE`, `createMediaPoolState(partial?)`, `normalizeMediaPoolState(partial)`
- 상태 전이: `setMediaPoolQuery`, `clearMediaPoolQuery`, `toggleMediaPoolKind`, `setMediaPoolUsage`, `setMediaPoolSort`, `toggleMediaPoolSortDirection`
- 액션/되돌리기: `applyMediaPoolAction(state, action)` → `{ state, inverse, changed }`, `applyMediaPoolInverse(state, inverse)`
  - 액션: `setQuery`, `clearQuery`, `toggleKind`, `setKinds`, `clearKinds`, `setUsage`, `setSort`, `toggleSortDirection`, `reset`, `restore`
- 조회: `matchesMediaPoolFilters(item, state)`, `searchMediaPoolItems(items, query)`, `filterMediaPoolItems(items, state)`, `sortMediaPoolItems(items, keyOrState, dir?)`, `queryMediaPoolItems(items, state)`, `buildMediaPoolQueryView(items, state)`
- 직렬화: `serializeMediaPoolState(state)`, `deserializeMediaPoolState(raw)`
- 레시피: `runMediaPoolRecipe(recipe)`
- 상수: `MEDIA_POOL_KINDS`, `MEDIA_POOL_SORT_KEYS`, `MEDIA_POOL_SORT_DIRECTIONS`, `MEDIA_POOL_USAGE_FILTERS`

## 데이터·규칙

- 아이템 정규 필드: `{ id?, name, kind, durationMs?, sizeBytes?, addedAt?, used? }`
  - `kind`: `video` | `audio` | `image` | `subtitle` (`text`/`caption` 등은 `subtitle` 별칭)
  - 별칭 허용: 이름 `filename`/`rel_path`/`path`, 길이 `duration`/`durationSeconds`/`length`, 크기 `size`/`bytes`/`fileSize`, 가져온 순서 `added`/`importedAt`/`importedOrder` 등
- 상태 형태: `{ query, kinds, usage, sortKey, sortDirection }` (정규화 시 `kinds`는 `video→audio→image→subtitle` 순, 중복 제거)
- 잘못된 입력: 비배열 items는 `[]`, 널/비객체 항목은 제외, 없는 필드는 `''`/`0`, `NaN` 길이·크기는 `0`, 잘못된 상태 값은 기본값
- 정렬은 안정 정렬: 키 값이 같으면 `asc`/`desc` 모두 원본 입력 순서 유지, 원본 배열·항목 객체 비변형
- 검색은 `name`만 대상(대소문자 무시, 앞뒤 공백 제거). 빈 검색어는 전체 반환
- 종류 필터 `kinds: []`는 전체. `usage`는 `used === true`만 사용 중으로 간주
- 잘못된 액션/종류는 `err.code`(`INVALID_ACTION`/`INVALID_KIND`)로 구분, 레시피는 예외 대신 `{ ok:false, error }` 반환

## export 이름 충돌 확인

- 본 모듈 export 25개는 모두 `MEDIA_POOL_*` 또는 `*MediaPool*` 접두/포함 이름이다.
- 본체 `scripts/**/*.mjs`의 기존 export 목록과 비교해 충돌 0건.
- 기존 `media-pool-sort-filter-ui.mjs`의 `buildMediaPoolView`와 겹치지 않도록 `buildMediaPoolQueryView`로 명명했다.

## 검증

```sh
node --test media-pool-search-filter-sort.test.mjs
# tests 23 / pass 23 / fail 0
```
