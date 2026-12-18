# INTEGRATION

## 연결 지점
- 가져오기 큐 시작 시 `createState({ files: [{ id, bytesTotal }], policy })`로 상태 생성.
- 파일 I/O 진행/완료/실패 시 `applyOperation(state, op)` 호출(또는 배치 `applyOperations`).
- 진행률 UI 렌더는 `progressOf(state)`의 `percent`/`bytesDone`/`status`만 구독.
- 취소 시 `{ type: 'cancel' }` 적용 후 `summary(state)`의 `kept`/`removed`로 실제 부분 파일 정리.
- 일부 실패 정책은 `policy.onFileFailure` (`'continue' | 'halt'`), 취소 정책은 `policy.onCancel` (`'keep-completed' | 'keep-all' | 'remove-all'`).
- 영속화·복원은 `serialize(state)` / `deserialize(json)`.
- AI API·레시피 연동: 동일 연산 JSON 배열을 `runRecipe(state, ops)`로 실행(허용 타입 `OP_TYPES`).

## API 요약
- `createState(input)` → 상태
- `applyOperation(state, op)` / `applyOperations(state, ops)` / `runRecipe(state, ops)` → 새 상태(불변)
- `progressOf(state)` → `{ status, totalFiles, doneFiles, failedFiles, canceledFiles, pendingFiles, processingFiles, bytesTotal, bytesDone, ratio, percent }`
- `statusOf(state)` → `'idle' | 'running' | 'halted' | 'completed' | 'canceled' | 'partial-failed' | 'failed'`
- `summary(state)` → `{ status, kept[], removed[] }`
- `serialize(state)` / `deserialize(json)` / `validateState(state)` / `validatePolicy(policy)`

## 연산
`enqueue`, `start`, `advance`, `complete`, `fail`, `cancel`, `resume`, `setPolicy` — 모두 순수 JSON 객체이며 잘못된 전이·입력은 예외로 거부.

## 플랫폼 경계
- 이 모듈은 DOM·fs·path·OS API를 쓰지 않는 순수 JS(맥 기준 개발, 플랫폼 차이 없음).
- 실제 파일 선택/쓰기/부분 삭제와 DOM 렌더링은 호스트 어댑터 계층에 둔다.
