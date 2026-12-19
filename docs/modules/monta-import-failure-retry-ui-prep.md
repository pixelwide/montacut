# 연결 지점 (monta-import-failure-retry-ui-prep)

DOM 의존 없는 순수 ES 모듈. 브라우저/Node 어디서든 import 해서 UI 상태 저장소로 사용한다.

## import

```js
import {
  createQueue, addFailure, retry, finishRetry, abandon, retryAll,
  applyAction, runRecipe, serialize, deserialize,
  classifyFailure, REASON_LABELS, STATES, countByState,
} from './monta-import-failure-retry-ui-prep.mjs';
```

## UI 연결 지점

- 가져오기 실패 이벤트 → `addFailure(queue, { fileName, size, error })`
  - `error`는 문자열 또는 `{ code, name, message }`. 사유는 `classifyFailure`가 자동 분류.
  - 중복(정규화 파일명 소문자 + size)이면 `{ ok:false, error:'duplicate_file' }`.
  - 표시 라벨은 `REASON_LABELS[item.reason]`.
- 목록 렌더링 → `queue.items` (각 항목: `id`, `fileName`, `size`, `reason`, `state`, `attempts`, `lastError`).
- 개별 재시도 버튼 → `retry(queue, id)` → 성공 시 `{ ok:true, queue, retried }`.
- 재시도 결과 반영 → `finishRetry(queue, id, { ok:true })` 또는 `{ ok:false, error }`
  (실패 시 `pending`으로 돌아가고 사유/횟수 갱신).
- 건너뛰기 버튼 → `abandon(queue, id)`.
- 일괄 재시도 버튼 → `retryAll(queue, selectedIds | null)`.
  선택 순서와 무관하게 큐 삽입 순서로 `retrying` 전환, `retried`에 실제 대상 id 목록 반환.
- 저장/복원 → `serialize(queue)` 문자열을 저장, `deserialize(text)`로 복원. 실패 시 `{ ok:false, error }`.
- 요약 배지 → `countByState(queue)`.

## AI API / 레시피 연결

동일 연산을 액션 객체 배열로 지시할 수 있다.

```js
runRecipe(queue, [
  { type: 'add_failure', item: { fileName: 'a.mp4', size: 10, error: 'timeout' } },
  { type: 'retry_all' },
  { type: 'finish_retry', id: 'item-1', ok: true },
  { type: 'abandon', id: 'item-2' },
]);
```

액션 타입: `add_failure`, `retry`, `finish_retry`, `abandon`, `retry_all`.
단일 실행은 `applyAction(queue, action)`. 실패 시 `{ ok:false, error, step }` (step은 0-based).

## 규칙

- 모든 함수는 원본을 변경하지 않고 새 큐를 반환한다.
- 상태: `pending`(대기) / `retrying`(재시도중) / `succeeded`(성공) / `abandoned`(포기).
- 잘못된 전이·미지의 id·손상된 직렬화 입력은 `{ ok:false, error }`로 거부한다.
- 경로 구분자/유니코드 정규화는 `normalizeFileName` 한 곳에만 있다. 플랫폼별 차이가 더 필요하면 이 함수를 교체 경계로 삼는다.
