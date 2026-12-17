# AI 몽타주 후보 리뷰 UI 통합 지점

대상 모듈: `ai-candidate-review-ui.mjs` (DOM/IO 의존 없음, 순수 상태·연산)
테스트: `node --test ai-candidate-review-ui.test.mjs`

## 본체 연결 지점

- **후보 공급**: AI 랭킹/레시피 결과를 `createReviewSession({ candidates, locks })`에 전달.
  - `candidate`: `{ id, sourceStart, sourceEnd, placementStart, placementEnd, score, reasonTags, locked }`
  - `locks`: `[{ start, end }]` — 타임라인 프레임 구간 `[start, end)`, 수동 잠금 구간.
  - 프레임은 0 이상 정수, `start < end`. 중복 `id`, NaN/역전 구간은 `ReviewError`로 거부.
- **UI 렌더링**: `getSessionView(session)`의 `candidates[]`(`decision`, `conflicts`, `lockedForReplace`)와 `confirmed`를 그대로 바인딩. 뷰는 스냅샷이며 상태를 변경하지 않음.
- **사용자 조작 → 순수 함수 호출**:
  - 포커스: `focusNext` / `focusPrev` / `focusCandidate`
  - 결정: `approveCandidate` / `rejectCandidate` / `holdCandidate`
  - 교체: `replaceCandidate(session, targetId, alternativeCandidate)`
  - 일괄: `approveByScore(session, threshold)` / `rejectAll` / `resetAll`
  - 확정/취소: `confirmSession` / `cancelSession` / `reopenSession`
  - 확정 결과: `getConfirmedList(session)` — 승인분만 `placementStart`, `placementEnd`, `id` 순 정렬.
- **AI API·레시피 연동**: 동일 함수를 명령 페이로드로 매핑.
  - 예: `{ op: 'approve', id }`, `{ op: 'replace', id, candidate }`, `{ op: 'approveByScore', threshold }`.
  - 직렬화: `serializeSession` / `deserializeSession` (버전 1 JSON, 왕복 동등성 보장).
- **에러 처리**: 모든 거부는 `err instanceof ReviewError` 및 `err.code`로 분기.
  - `LOCK_CONFLICT`(잠금 구간과 겹치는 후보 승인), `LOCKED_TARGET`(잠긴/충돌 후보 교체),
  - `SESSION_NOT_REVIEWING`(확정/취소 후 편집), `INVALID_TRANSITION`(확정↔취소 잘못된 전이),
  - `NOT_FOUND`, `DUPLICATE_ID`, `INVALID_CANDIDATE`, `INVALID_LOCK`, `INVALID_JSON` 등.

## 주의점

- 모든 연산은 불변(깊은 freeze). 변경이 없으면 **동일 객체 참조**를 반환하므로 UI는 `next === prev`로 리렌더 생략 가능.
- 잠금 충돌 후보는 `approveCandidate`가 예외를 던지고, `getSessionView`에서 `conflicts`로 표시된다. 일괄 승인은 충돌 후보를 건너뛴다.
- `replaceCandidate`는 교체 대상이 `candidate.locked`이거나 잠금 구간과 겹치면 거부한다. 교체 시 해당 결정은 `pending`으로 초기화되고, 포커스가 대상이면 새 후보 id로 이동한다.
- `cancelSession`은 상태를 `cancelled`로 두고 후보·결정·포커스를 세션 시작 상태로 복원한다(교체 포함 원복). 계속 리뷰하려면 `reopenSession`.
- `confirmSession` 이후 편집/포커스/일괄 연산은 모두 거부된다. 확정된 결과는 `getConfirmedList`로만 산출.
- 본체 타임라인 선택·트림 UI나 후보 랭킹 계산과는 독립적이며, 프레임 단위와 잠금 구간 형식만 맞추면 된다.
