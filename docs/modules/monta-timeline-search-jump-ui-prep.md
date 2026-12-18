# 연동 지점

`monta-timeline-search-jump-ui-prep.mjs`는 DOM·Node·플랫폼 API가 없는 순수 모듈이다.

## 입력 모델
- 타임라인 항목: `{ id, type: 'clip'|'subtitle'|'marker', label, startMs, endMs? }`
  - 클립 이름·자막 텍스트·마커 라벨은 모두 `label`에 넣는다. `endMs` 생략 시 `startMs`로 채워진다.
  - `id`는 중복 불가. 잘못된 입력은 모두 `TypeError`.
- 검색어 정규화: `normalizeQuery(text)` — NFKC + 연속 공백 1칸 축소 + trim + 소문자.

## 검색
- `searchItems(items, { query?, types? })` → `{ query, types, total, results }`
  - 부분 일치, 대소문자·공백 무시. `types` 생략 시 `ITEM_TYPES` 전체, `[]`면 결과 없음.
  - `results`는 `startMs` 오름차순, 같은 시간은 입력 순서 유지(안정 정렬). 빈/공백 검색어는 `results: []`.
  - 원본 `items` 배열은 변이하지 않는다.

## 점프 명령
- `findNext(items, { query?, types?, currentMs? })` / `findPrevious(...)`
  - `startMs > currentMs`(다음) / `startMs < currentMs`(이전)인 첫 결과로 이동. 없으면 각각 첫/마지막 결과로 순환하며 `wrapped: true`.
  - 결과 없음·빈 검색어면 `null`. `currentMs` 기본 0.
- `jumpToItem(items, { itemId, currentMs? })` → 특정 항목으로 직접 점프(`direction: 'direct'`).
- `toJumpCommand(item, { fromMs?, direction? })` → 단일 항목 명령 생성.
- 명령 형태(JSON 직렬화 가능한 plain object):
  `{ action: 'timeline.jump', targetId, targetType, targetLabel, startMs, endMs, fromMs, direction: 'next'|'previous'|'direct', wrapped }`

## 저장/복원
- `serializeItems(items)` / `deserializeItems(json)` — JSON 문자열 왕복, 잘못된 입력은 `TypeError`.

## AI API·레시피
- `runSearchOperation(items, { type, ... })` — `OPERATION_TYPES`(`search`|`next`|`previous`|`jump`|`serialize`|`deserialize`)별로 직접 호출과 동일 결과 반환.
  - 예: `{ type: 'next', query: 'hook', types: ['marker'], currentMs: 12000 }`, `{ type: 'jump', itemId: 'c1' }`

## UI 연결
- 검색창 입력 → `searchItems` 결과로 결과 목록/카운트 렌더링(빈 검색어면 목록 숨김).
- 다음/이전 버튼·단축키 → `findNext`/`findPrevious` 결과 명령을 플레이헤드 어댑터에 전달하고, 반환된 `startMs`로 `currentMs`를 갱신. `null`이면 "결과 없음" 표시, `wrapped: true`면 순환 안내 배지.
- 항목 종류 필터 칩은 `types` 배열에 매핑한다.
- 플랫폼 차이(단축키·경로 등)는 이 모듈 밖 어댑터 경계에 둔다.
