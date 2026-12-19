# 통합 가이드 — slip-slide-ui

DOM/프레임워크 의존 없는 순수 모듈. 모든 값은 정수 프레임이며 상태는 불변(immutable)으로 반환된다.

## 연결 지점

- 타임라인 클립 배열을 `clips`로 전달하고, 각 클립은
  `{ id, start, duration, sourceIn, sourceOut, sourceDuration }` 형태로 매핑한다.
  불변식: `sourceOut - sourceIn === duration`, `duration >= minDuration`.
- 편집 UI 핸들 드래그: `slip(state, clipIndex, delta)` / `slide(state, clipIndex, delta)`.
- 넛지 버튼/단축키: `nudge(state, clipIndex, amount, mode?)` — `amount`는 `±1/±5/±10`만 허용.
- 실행 취소: 결과의 `inverse`를 `undo(state, record)`로 적용하거나 `applyAction`에 그대로 전달.
- AI/스크립트 지시: `applyAction(state, action)` 또는 `runRecipe(state, actions)`.
  action 예: `{ type:'slip', clipIndex, delta }`, `{ type:'slide', clipIndex, delta }`,
  `{ type:'nudge', clipIndex, amount, mode:'slide'|'slip' }`, `{ type:'reset' }`.
- 저장/복원: `serialize(state)` → 문자열, `deserialize(text)` → `{ ok, state, reason }`.
  `initial` 스냅샷이 함께 보존되어 `resetState(state)`로 초기 상태 복원 가능.

## 반환 계약

모든 편집 함수는 `{ ok, state, applied, inverse, reason }` 반환.
- `ok:false`면 `state`는 입력 그대로, `applied:0`, `inverse:null`, `reason`에 사유 코드.
- `applied`는 클램프 후 실제 적용된 프레임(부분 적용 가능). `inverse`는 역방향 액션.
- 슬립은 타임라인 `start/duration` 고정, 소스 `sourceIn/sourceOut` 동시 이동.
- 슬라이드는 앞 클립 `out`/뒤 클립 `in`을 연동 증감하며 양쪽 `minDuration`과 소스 핸들을 보장.
  인접 클립이 없는 경계 클립(`no-neighbor`)과 비연속 타임라인(`not-contiguous`)은 거부.

## 주의점

- `delta === 0`, 소스 핸들 0(`sourceDuration <= 0` 또는 `duration <= 0`)은 거부된다.
- 클램프로 적용량이 0이 되면 `ok:false`, `reason:'clamped-to-zero'` (상태 변경 없음).
- 슬라이드는 양쪽 이웃이 모두 필요하므로 첫/마지막 클립에는 적용되지 않는다.
- 트림·리플·J/L 컷·분할/병합 로직과는 독립적이며, 호출부에서 클립 배열 변환만 맞추면 된다.
