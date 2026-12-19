# timeline-find-clip-ui 통합 메모

DOM·프레임워크 의존 없는 순수 모듈. 모든 함수는 상태를 변경하지 않고 새 상태를 반환한다.

## 본체 연결 지점

| 본체 위치 | 호출 |
| --- | --- |
| 타임라인 스토어 초기화 / 클립 목록 동기화 | `createFindState({ clips, filter, playheadMs, currentClipId })` |
| 찾기 바 검색어·태그·종류·트랙 입력 변경 | `setFilter(state, { query, tags, kind, trackId })` |
| 다음/이전 버튼·단축키·AI 명령 | `navigate(state, 'next' | 'prev', playheadMs)` |
| 결과 목록 클릭 | `selectResult(state, index)` |
| 클립 삭제 처리 | `removeClips(state, deletedIds)` |
| 결과 개수/순번 표시 | `getStatus(state)` → `{ total, position, index, currentClipId, hasResults, hasSelection }` |
| 타임라인 스크롤·확대 | `computeTargetViewport(state, { viewportWidthPx, minPixelsPerMs, maxPixelsPerMs, paddingRatio })` → `{ clipId, startMs, pixelsPerMs, visibleMs }` 또는 `null` |
| 결과 클립 렌더링 | `getResultClips(state)` (시간순, 복사본) |
| AI API·레시피 저장/복원 | `serializeFindState(state)` / `deserializeFindState(json)` |

## API 요약

- 클립: `{ id, trackId, startMs, durationMs, name, tags[], kind }` (id 중복 금지, `durationMs > 0`, `startMs >= 0`).
- 필터: `query`(이름·태그·종류 부분일치, 대소문자 무시), `tags`(모두 포함 AND), `kind`(일치), `trackId`(일치). 빈 검색어·빈 필터는 전체 클립 반환.
- 결과는 `startMs` 오름차순, 동시각은 `trackId` → `id` 순.
- `navigate`: 현재 선택이 있으면 결과 순번 기준 순환 이동. 선택이 없으면 재생헤드보다 `startMs`가 큰 다음 결과(없으면 첫 결과), 작은 이전 결과(없으면 마지막 결과)로 이동. 결과 없음이면 `currentClipId = null`.
- `setFilter`: 결과 재계산 후 선택 클립이 결과에 남으면 유지, 아니면 `null`.
- `removeClips`: 삭제된 클립이 선택이었으면 같은 순번(범위 초과 시 마지막)으로 보정, 결과가 비면 `null`.
- 뷰포트: 선택 클립이 화면 패딩 안에 들어오도록 `pixelsPerMs` 계산·클램프, 클립 중앙 기준 `startMs`(0 미만은 0).

## 주의점

- `setFilter` 패치는 허용 키(`query`, `tags`, `kind`, `trackId`) 외에는 `TypeError`. `kind`/`trackId` 해제는 `null`.
- `deserializeFindState`는 `version: 1`만 허용하며 잘못된 JSON·버전·클립 입력 시 `TypeError`.
- 뷰포트는 클립 `durationMs` 기준이며, 실제 렌더러에서 `pixelsPerMs`를 타임라인 배율로 그대로 매핑하면 된다.
- 상태는 직렬화 가능한 플레인 객체이므로 스토어에 그대로 저장하거나 `serializeFindState` 결과를 레시피에 넣는다.
