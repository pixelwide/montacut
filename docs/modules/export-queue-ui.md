# export-queue-ui 통합 메모

DOM 의존 없는 순수 모듈입니다. UI 렌더러와 API/레시피 핸들러가 같은 함수를 호출하면 같은 상태·버튼 활성 조건을 얻습니다.
모든 연산은 입력 큐를 변경하지 않고 새 `{ items }` 객체를 반환합니다.

## 본체 연결 지점

- **내보내기 시작/추가**: `createQueue`, `addItem`, `createQueueItem`
- **작업 워커 진행 콜백**: `startItem` → `setItemProgress` → `pauseItem` / `resumeItem` / `cancelItem` / `completeItem` / `failItem`
- **우선순위 드래그·위아래 이동**: `moveItem`, `moveItemUp`, `moveItemDown` (배열 순서가 우선순위)
- **큐 화면 렌더링**: `deriveQueueView(queue)` → `{ summary, overall, items }`
  - 항목 행: `getItemView(item)`의 `statusLabel`, `progressPercent`, `buttons`
  - 상단 요약: `summarizeQueue(queue)`의 `counts`, `notifications`, `emptyState`
  - 전체 진행 바: `getOverallProgress(queue)`의 `progress` / `percent`
- **남은 시간 표시**: `estimateRemainingTime({ processedUnits, totalUnits, elapsedMs })`
- **실패 처리·재시도 UI**: `classifyFailure`, `canRetryItem`, `getRetryPlan`, `prepareRetry`, `markCleanupComplete`
- **API/레시피 응답**: `deriveQueueView` 결과를 그대로 직렬화하거나, 개별 함수 결과를 액션별로 반환

## 핵심 API

```js
import {
  createQueue, addItem, getItem, startItem, setItemProgress,
  pauseItem, resumeItem, cancelItem, completeItem, failItem,
  moveItem, moveItemUp, moveItemDown,
  getOverallProgress, estimateRemainingTime,
  getItemView, deriveQueueView, summarizeQueue,
  classifyFailure, canRetryItem, getRetryPlan, prepareRetry, markCleanupComplete,
} from './export-queue-ui.mjs';
```

### 항목 상태
`pending` → `running` → `paused` → `running` → `completed`
`running` → `failed` → (prepareRetry) `pending`
`pending | running | paused | failed | canceled` → `canceled`, `canceled` → `pending`
허용되지 않은 전이는 `ExportQueueError`(`code: 'INVALID_TRANSITION'`)를 던집니다.

### 실패·재시도
- 실패 코드는 `classifyFailure`로 정규화하며, 알 수 없는 코드는 원문을 보존하고 `known: false`로 표시합니다.
- `prepareRetry`는 `status`, `progress`, `failure`, `startedAt`, `finishedAt`만 초기화하고
  `lastFailureCode`, `attempts`, `needsCleanup` 등은 보존합니다.
- `needsCleanup`은 실패 사유가 정리를 요구하거나 진행률이 0보다 크면 `true`가 되며,
  `prepareRetry(queue, id, { cleanupDone: true })` 또는 `markCleanupComplete`로 해제합니다.

### 검증 오류
잘못된 입력/상태는 모두 `ExportQueueError`로 던지며 `error.code`로 분기할 수 있습니다.
주요 코드: `DUPLICATE_ITEM_ID`, `ITEM_NOT_FOUND`, `INVALID_TRANSITION`, `INVALID_PROGRESS`,
`PROGRESS_REGRESSION`, `INVALID_INDEX`, `INVALID_ETA_INPUT`, `RETRY_NOT_ALLOWED`.

## 통합 시 주의점

- 큐는 불변 객체이므로 각 연산의 반환값을 다음 상태로 저장해야 합니다. 원본 큐를 직접 수정하지 마세요.
- 항목 id는 큐 전체에서 유일해야 하며, 중복 추가 시 `DUPLICATE_ITEM_ID`가 발생합니다.
- `setItemProgress`는 `running` 상태에서만 호출하고 진행률 감소는 `PROGRESS_REGRESSION`으로 거부됩니다.
- `now` 옵션을 넘기면 테스트/재현에 유리합니다. 생략 시 `Date.now()`를 사용합니다.
- 전체 진행률은 `canceled` 항목을 제외한 가중 평균이며, 완료 항목은 진행률 1로 계산합니다.
- 알림 플래그(`notifications.completion/failure`)는 큐에 해당 상태가 존재하는지 나타내므로,
  실제 1회 알림 여부는 본체에서 별도로 중복 억제(ack) 처리하세요.
