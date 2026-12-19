# 통합 메모 — monta-sound-align-batch-undo-ui-prep

DOM·Node API 의존 없는 순수 ESM 모듈. 본체 수정 없이 import만으로 연결한다.

## 본체 연결 지점
- 사운드 위치 정렬 일괄 적용 직후(정렬 전 `before`, 정렬 후 `after` 위치·트랙 확보 시점)에 `recordBatchAlign`으로 스냅샷 생성.
- 타임라인에 `before`를 적용할 때는 `undoBatch(state, { clipIds?, now })`의 `changes`를 그대로 사용.
- 되돌리기 후 재적용은 `redoBatch(state, { clipIds?, now })`의 `changes`를 사용.
- 버튼 활성/비활성 및 사유 표시는 `getUndoUiState(state, now)` 결과를 사용.
- API·레시피 응답에는 `serializeUndoState(state)` JSON을 싣고, 클라이언트/재요청 시 `parseUndoState(json)`로 복원한다.

## 공개 API
- `UNDO_SCHEMA_VERSION` — `1`.
- `MAX_BATCH_ITEMS` — `100`. `DEFAULT_TTL_MS` — 10분.
- `recordBatchAlign({ batchId?, before, after, now?, ttlMs? })` — `before`/`after`는 `{ clipId, trackId, start, duration? }[]` (1~100개, clipId 집합 일치 필수). 동결된 스냅샷 반환.
- `undoBatch(state, { clipIds?, now? })` / `redoBatch(state, { clipIds?, now? })` — `{ state, changes }` 반환. `changes` 항목은 `{ clipId, from, to }` (`from`/`to`는 `{ trackId, start, duration }`).
- `getUndoUiState(state, now?)` — `{ batchId, expired, canUndo, canRedo, undoReason, redoReason, undoneCount, appliedCount }`.
- `serializeUndoState(state)` / `parseUndoState(json)` — 검증·정규화 후 직렬화/복원.

## 주의점
- 상태는 불변(동결)이며 원본 스냅샷을 변경하지 않는다. `changes`를 타임라인에 적용한 뒤 반환된 `state`로 교체할 것.
- `clipIds` 생략/null은 전체 대상, 배열은 선택 대상. 이미 되돌린/재적용한 항목은 건너뛰고, 바뀔 항목이 없으면 `NOTHING_TO_UNDO`/`NOTHING_TO_REDO`.
- 거부는 `Error.code`로 구분: `INVALID_INPUT`, `OUT_OF_RANGE`, `CLIP_OUT_OF_RANGE`, `SNAPSHOT_EXPIRED`, `NOTHING_TO_UNDO`, `NOTHING_TO_REDO`.
- `now >= expiresAt`이면 만료. `now`를 생략하면 `Date.now()` 사용(테스트·재현 시 명시 전달 권장).
- `start`/`duration`은 0 이상 유한 수만 허용. 음수·NaN은 `OUT_OF_RANGE`.
- 플랫폼 의존 코드 없음(맥/윈도우/리눅스 동일). 파일 경로·인코더·단축키 의존 없음.
