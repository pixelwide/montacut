# 통합 메모 (media-pool-sort-filter-ui)

DOM/저장소 의존 없는 순수 모듈. 본체에서는 UI 상태 → 모듈 호출 → 렌더 순서로만 연결한다.

## 연결 지점
- 미디어 풀 목록 렌더러: `buildMediaPoolView(items, state)` 결과의 `items`/`isEmpty`만 그린다.
- 검색어·종류·사용여부·정렬 컨트롤 변경 시: 상태를 `normalizeFilterState`로 정규화해 보관.
- 새로고침/URL 쿼리/AI 레시피 복원: `deserializeFilterState(raw)` → `serializeFilterState(state)`.
- AI/API 핸들러: `{ query, type, usage, sortKey, sortDirection }` 페이로드를 `filterAndSortItems`에 그대로 전달.

## API
- `normalizeSort(sortKey, sortDirection)` → `{ sortKey, sortDirection }` (잘못된 값은 `name`/`asc`)
- `normalizeFilterState(partial)` → 정규화된 상태 (비객체는 기본값)
- `filterAndSortItems(items, state?)` → 새 배열 (원본 비변경, 비배열은 `[]`)
- `serializeFilterState(state)` / `deserializeFilterState(raw)` → JSON 문자열 왕복, 손상 입력은 기본값
- `buildMediaPoolView(items, state?)` → `{ state, items, total, visibleCount, isEmpty }`
- 상수: `SORT_KEYS`, `SORT_DIRECTIONS`, `MEDIA_TYPES`, `USAGE_FILTERS`, `DEFAULT_FILTER_STATE`

## 주의점
- 정렬 키: `name` | `duration` | `addedAt` | `used`; 방향: `asc` | `desc`.
- 종류: `video` | `audio` | `image` | `text`, 전체는 `all`. 사용여부: `all` | `used` | `unused`.
- 동률 시 항상 이름 오름차순(한국어 로케일, 숫자 인식), 그래도 같으면 `id` 오름차순.
- `duration`은 숫자, `addedAt`은 숫자 타임스탬프 또는 ISO 문자열만 인정하며 누락/손상 값은 `0`.
- `used`는 `=== true`만 사용 중으로 간주. 검색은 `name`만 부분 일치(대소문자 무시, 앞뒤 공백 제거).
- 항목 객체 자체는 변형하지 않지만 반환 배열은 원본과 다른 배열이므로 UI에서 재정렬해도 안전.
- 본체 파일 수정/커밋은 하지 않았고, 이 모듈은 `.mjs` ESM 그대로 import 한다.
