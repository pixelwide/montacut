# 통합 메모 — monta-sound-align-batch-progress-ui-prep

DOM·IO·플랫폼 의존 없는 순수 ESM 모듈(맥/윈도우 동일). 본체 수정 없이 import만으로 연결한다.

## 본체 연결 지점
- 일괄 사운드 위치 정렬 시작 시 대상 클립 ID 목록으로 `createProgress(clips, { batchId })` 생성.
- 작업 워커 진행에 따라 클립별로 `setStatus(state, clipId, next, error?)` 호출:
  `pending → analyzing → placing → done`, 분석 중 저신뢰는 `held`, 실패는 `failed`.
- 진행 패널(전체/완료/실패/보류 개수, 진행률, 취소 버튼 활성/사유, 재시도 버튼 활성)은
  `getProgressSummary(state)` 결과만 사용.
- 취소 버튼 → `cancelBatch(state)`의 `command`를 워커/API에 전달하고 반환된 `state`로 교체.
  `analyzing`/`placing` 항목은 `pending`으로 되돌아가고 `done`/`held`/`failed`는 유지.
- 실패 재시도 버튼 → `retryFailed(state)`의 `command`(실패 클립 ID만 포함)를 전달하고 `state` 교체.
- 세션 저장/복원·AI 응답에는 `serializeProgress(state)` JSON을 싣고 `parseProgress(json)`로 복원.

## 공개 API
- `PROGRESS_SCHEMA_VERSION` = `1`, `MAX_BATCH_CLIPS` = `100`, `STATUS` / `STATUS_VALUES`
  — `pending | analyzing | placing | done | held | failed`.
- `createProgress(clips, { batchId? })` — `clips`는 문자열 ID 또는 `{ id }` 배열(1~100, 중복 거부).
- `setStatus(state, clipId, status, error = null)` — 불변 전이. 허용 전이 외에는 거부.
- `cancelBatch(state)` → `{ state, command }`:
  `command = { type: 'cancel-batch', batchId, clipIds }` (미완료 클립 ID 전체).
- `retryFailed(state)` → `{ state, command }`:
  `command = { type: 'retry-failed', batchId, clipIds }` (실패 클립 ID만).
- `getProgressSummary(state)` — `{ version, batchId, total, done, failed, held, pending, analyzing, placing,
  finished, remaining, progress(0..1), percent, cancelled, canCancel, cancelReason, canRetry, retryReason }`.
  `finished = done + held + failed`, `progress = finished / total`.
- `serializeProgress(state)` / `parseProgress(json)` — 검증·정규화 후 직렬화/복원.

## 오류 코드 (`Error.code`)
`INVALID_INPUT`, `OUT_OF_RANGE`, `DUPLICATE_CLIP_ID`, `CLIP_NOT_FOUND`, `INVALID_STATUS`,
`INVALID_TRANSITION`, `NOTHING_TO_CANCEL`, `NOTHING_TO_RETRY`.

## AI API·레시피 연동
- 위 함수 시그니처를 그대로 도구 스키마로 노출한다.
- `command`는 순수 JSON 객체이므로 API 요청/응답·레시피 단계에 그대로 사용:
  - 취소: `cancelBatch(state)` → `command` 전송
  - 실패 재시도: `retryFailed(state)` → `command` 전송
- 상태·요약 모두 직렬화 가능한 plain JSON이며, 요청 간 저장·재생할 수 있다.
- 상태는 동결된 불변 객체이므로 전이 결과로 반환된 `state`로 교체해서 사용한다.
