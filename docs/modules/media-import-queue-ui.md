# media-import-queue-ui 통합 메모

DOM·파일시스템 의존 없는 순수 ESM 모듈. 모든 연산은 큐를 변경하지 않고 새 큐를 반환하며,
변경이 없으면 **같은 큐 객체를 반환**한다(UI 메모·구독 비교에 그대로 사용 가능).

## 연결 지점

1. **가져오기 화면 상태 저장소**
   - `createQueue()`로 초기 상태 생성, `serializeQueue(q)`로 저장/복원, `deserializeQueue(json)`로 로드.
   - 항목 추가 시 `addItem(q, { id?, name, path, size, kind, maxAttempts? }, { existingNames })`.
     `path` 중복은 `DUPLICATE_PATH`로 거부. `existingNames`에 대상 폴더의 기존 파일명을 넘기면
     같은 이름 항목이 자동으로 `conflict` 상태가 된다.
2. **진행 이벤트 수신부**
   - `startItem(q, id)` → `updateProgress(q, id, 0..1)` → `failItem(q, id, reason)`.
   - 진행률은 단조 증가(낮은 값은 무시), 1 도달 시 자동 `completed`. 범위 밖 숫자는 0~1로 클램프,
     NaN/Infinity/비숫자는 `INVALID_PROGRESS`.
3. **일시정지/재개/취소/재시도 버튼**
   - `pauseItem`, `resumeItem`, `cancelItem`, `retryItem`.
   - 실패 항목은 `failItem` 시 `attempts` 증가, `retryItem`은 `attempts < maxAttempts`일 때만 허용
     (초과 시 `RETRY_LIMIT`). `completed`/`failed`/`cancelled`는 종료 상태로 직접 조작 시
     `TERMINAL_ITEM` (단 `failed`는 `retryItem`만 허용).
4. **충돌 다이얼로그**
   - `resolveConflict(q, id, 'overwrite' | 'skip' | 'rename')`,
     `resolveAllConflicts(q, decision)`.
   - `conflict` 항목은 결정 전까지 `startItem`/`updateProgress`가 `CONFLICT_PENDING`으로 차단된다.
   - `rename`은 다른 항목의 `resolvedName ?? name`과 자기 원본/충돌 이름을 피해 `base (n).ext` 생성.
     최종 대상 이름은 항상 `item.resolvedName ?? item.name`을 사용할 것.
   - `skip`은 항목을 `cancelled`로 전이.
5. **목록/요약 표시**
   - `getItem(q, id)`, `getSummary(q)` → `{ total, remaining, progress, counts }`.
   - `remaining`은 `completed`/`cancelled`를 제외한 수(재시도 대기 중인 `failed` 포함).
   - 전체 `progress`는 모든 항목 `progress`의 평균(0~1).
6. **AI/API 레시피**
   - `applyQueueAction(q, { type, payload })` 또는 평탄한 `{ type, ...fields }`.
   - type: `add | move | start | progress | pause | resume | fail | retry | cancel |
     markConflict | resolveConflict | resolveAllConflicts`.
   - `moveItem(q, id, toIndex)`로 대기 순서 변경(0-based, 범위 밖 `INVALID_INDEX`).
   - 조회는 `getItem`/`getSummary`/`serializeQueue`를 그대로 노출하면 된다.

## 주의점

- 오류는 모두 `QueueError`이며 `error.code`로 분기: `INVALID_INPUT`, `DUPLICATE_PATH`,
  `DUPLICATE_ID`, `ITEM_NOT_FOUND`, `INVALID_INDEX`, `TERMINAL_ITEM`, `INVALID_TRANSITION`,
  `CONFLICT_PENDING`, `INVALID_PROGRESS`, `RETRY_LIMIT`, `INVALID_DECISION`,
  `INVALID_STATE`, `INVALID_SERIALIZATION`, `INVALID_ACTION`.
- 이름 충돌 비교는 정확한 문자열 일치(대소문자 정규화 없음). 대소문자 무시 파일시스템이면
  호출부에서 정규화된 이름을 `existingNames`/`name`에 넘길 것.
- `deserializeQueue`는 `version: 1`과 상태·진행률·중복 경로/ID를 검증하며 알 수 없는 상태는
  `INVALID_STATE`로 거부한다. 스키마 변경 시 `version`을 올릴 것.
- 이 모듈은 큐 상태 전이와 충돌 결정만 담당한다. 실제 파일 복사/이동, 미디어 풀 표시,
  재연결(relink)은 호출부 책임이며, 완료 시 `resolvedName` 기준으로 대상 경로를 계산하면 된다.
- 본체 main은 수정하지 않았고, `node --test media-import-queue-ui.test.mjs`로 46개 테스트 통과.
