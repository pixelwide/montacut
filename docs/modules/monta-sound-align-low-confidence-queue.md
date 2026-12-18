# 연결 지점

순수 모듈(플랫폼·IO 의존 없음). 맥/윈도우 차이 없음. Node ESM.

## import
```js
import {
  createQueue, pendingQueue, confirmPending, skipPending, undoAll,
  placementInstructions, serializeQueue, deserializeQueue,
} from './monta-sound-align-low-confidence-queue.mjs';
```

## 흐름
1. 사운드 위치 정렬 결과 클립 배열을 `createQueue(clips, { threshold })`에 전달.
   - 각 클립: `{ id, confidence(0..1), start, duration, track, candidates: [{ offset, score }] }`
   - `confidence >= threshold`는 `auto`로 즉시 오프셋 확정(최고 score, 동점 시 작은 offset), 나머지는 `pending`.
2. 수동 확정 큐 UI는 `pendingQueue(state)`를 신뢰도 오름차순으로 표시.
   - 선택 확정: `confirmPending(state, clipId, offset)` (후보 오프셋만 허용)
   - 건너뛰기: `skipPending(state, clipId)`
3. 확정 결과로 타임라인 배치 지시가 필요하면 `placementInstructions(state, occupied)` 호출.
   - 기존 클립과 겹치면 `movedToNewTrack: true`와 새 트랙 번호 반환.
4. 일괄 되돌리기: `undoAll(state)` — 수동 confirm/skip을 모두 pending으로 복원(auto는 유지).
5. 세션 저장/복원: `serializeQueue(state)` / `deserializeQueue(json)`. 잘못된 입력은 `Error('invalid: ...')`.

## AI API·레시피 연동
- 위 함수 시그니처를 그대로 도구 스키마로 노출:
  - `createQueue(clips, { threshold })`
  - `confirmPending(clipId, offset)` / `skipPending(clipId)` / `undoAll()`
  - `placementInstructions(occupied)` / `serializeQueue()` / `deserializeQueue(json)`
- 상태는 직렬화 가능한 JSON 객체이므로 요청 간 저장·재생 가능.
