# 통합 메모 — monta-sound-align-low-confidence-review-ui-prep

DOM·플랫폼 의존 없는 순수 ESM 모듈. 본체 수정 없이 import만으로 연결한다.
맥/윈도우/리눅스 차이 없음(경로·인코더·단축키 의존 없음).

## 본체 연결 지점
- 사운드 위치 정렬 일괄 실행 직후 클립별 결과로 `createReviewQueue(clips, { threshold })` 호출.
  - `confidence >= threshold` 클립은 즉시 `auto`로 최고 score 후보 offset 확정(동점 시 작은 offset).
  - `confidence < threshold` 클립만 `pending`으로 검토 큐에 모인다.
- 검토 화면은 `reviewQueue(state)`로 낮은 신뢰도 클립을 신뢰도 오름차순으로 표시하고,
  각 항목의 `candidates`(후보 위치 목록)와 `suggestedOffset`을 버튼/드롭다운에 연결한다.
  - 수락: `acceptClip(state, clipId)` — 추천 후보 offset 적용.
  - 후보 위치 전환: `chooseCandidate(state, clipId, offset)` — 후보 목록에 있는 offset만 허용.
  - 원위치 유지: `keepOriginal(state, clipId)` — `originalOffset` 적용.
  - 일괄 수락: `acceptAll(state)` — 모든 pending을 수락.
  - 개별 되돌리기: `revertClip(state, clipId)` — 수동 결정 항목을 pending으로 복원(auto는 불변).
- 검토 완료 판정·버튼 활성화는 `getReviewSummary(state)`의 `complete`/`remaining`/`decided`를 사용.
- API·레시피 응답에는 `serializeReviewQueue(state)` JSON을 싣고, 재요청·복원 시
  `deserializeReviewQueue(json)`로 검증·정규화 후 사용한다.

## 공개 API
- `SCHEMA_VERSION` — `1`. `DEFAULT_THRESHOLD` — `0.7`.
  `STATUSES` — `auto | pending | accepted | candidate | original`.
- `createReviewQueue(clips, { threshold? })` — `clips`: `{ id, confidence, originalOffset, candidates: [{ offset, score }] }[]`.
  상태는 동결되며 반환값으로 교체하는 불변 모델.
- `reviewQueue(state)` — pending 항목만 `{ id, confidence, originalOffset, suggestedOffset, candidates }[]`로 반환.
- `acceptClip(state, clipId)` / `chooseCandidate(state, clipId, offset)` / `keepOriginal(state, clipId)`
  — pending 항목에만 허용.
- `acceptAll(state)` — pending 전체 일괄 수락.
- `revertClip(state, clipId)` — `accepted | candidate | original` 항목만 pending으로 되돌림.
- `getReviewSummary(state)` — `{ total, auto, pending, accepted, candidate, original, decided, complete, remaining }`.
- `serializeReviewQueue(state)` / `deserializeReviewQueue(json)` — 검증 후 직렬화/복원.

## AI API·레시피 연동
- 아래 연산을 그대로 도구 스키마/레시피 스텝으로 노출한다. 상태는 JSON 직렬화 가능.
  - `createReviewQueue(clips, { threshold })`
  - `reviewQueue()` / `getReviewSummary()`
  - `acceptClip(clipId)` / `chooseCandidate(clipId, offset)` / `keepOriginal(clipId)`
  - `acceptAll()` / `revertClip(clipId)`
  - `serializeReviewQueue()` / `deserializeReviewQueue(json)`
- 각 호출은 새 상태를 반환하므로 요청 간 상태 저장·복원은 직렬화 함수를 사용한다.

## 주의점
- 오류는 `Error.code`로 구분: `INVALID_INPUT`, `OUT_OF_RANGE`, `CLIP_NOT_FOUND`, `INVALID_STATE`.
- `confidence`/`threshold`/`score`는 0~1 유한 수, `offset`/`originalOffset`은 유한 수(음수 허용).
- clip id는 비어 있지 않은 문자열이며 중복 불가, 후보 offset도 클립 내 중복 불가.
- 이미 결정된 항목을 다시 바꾸려면 먼저 `revertClip`으로 pending으로 되돌린다. `auto`는 되돌릴 수 없다.
- 직렬화 상태 검증은 상태 불변식을 확인한다(임계값 대비 auto/pending 일치, offset이 후보/원위치/null인지).
