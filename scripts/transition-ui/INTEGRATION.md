# 통합 지점 (transition-ui.mjs)

DOM·프레임워크 의존 없는 순수 모듈. 상태는 `{ [cutId]: TransitionRecord }` 불변 객체이며
모든 변경 함수는 `{ ok, state, transition?, clamped?, inverse?, error? }`를 반환한다.

## 본체 연결 지점
- **타임라인 인접 클립 경계**: 클립 `A.end === B.start`인 컷마다 고유 `cutId` 부여.
  `createTransition(state, { cutId, prevClipId, nextClipId, cut, type, duration, alignment, prevOut, nextIn })`
  - `cut`: 컷 프레임, `prevOut`/`nextIn`: 각 클립의 사용 가능한 핸들 프레임 수.
- **클립 트림/분할/병합 후**: `setDuration`·`setAlignment`에 갱신된 `{ prevOut, nextIn }`을 전달해 재클램프.
  (분할·병합 자체는 이 모듈 밖. 병합으로 컷이 사라지면 `removeTransition`.)
- **프리뷰/렌더**: `transition.startFrame..endFrame`(겹침 구간, `endFrame` 미포함),
  `progressAt(transition, frame)` → `blendAt(type, t)` 또는 `blendAtFrame(transition, frame)`.
  - `crossDissolve`: `{from,to}` / `fade`: `{from,to,black}` / `wipe`: `{from,to,edge}` / `slide`: `{from,to,offset}`.
- **UI 패널**: 종류·길이·정렬 컨트롤은 각각 `setType`, `setDuration`/`adjustDuration`, `setAlignment` 호출.
  `clamped`가 true이면 클램프된 `transition.duration`을 UI에 반영.
- **되돌리기 스택**: 성공 결과의 `inverse`를 push, undo 시 `state = applyInverse(state, inverse)`.
- **저장/복원**: `serializeTransitions(state)` / `deserializeTransitions(json)` (`version: 1`).
- **초기화**: `clearTransitions()`.

## 규칙 요약
- 정렬: `center`(앞 클립 ceil(D/2), 뒤 클립 floor(D/2)), `prevEnd`(앞 클립 핸들만), `nextStart`(뒤 클립 핸들만).
- 최대 길이: `maxDuration(alignment, { prevOut, nextIn })`. 요청 길이가 크면 클램프, 핸들 부족(최대 0)이면 `ok:false`.
- 거부 사유: `invalid-id | duplicate | unknown-type | unknown-alignment | invalid-cut | invalid-duration | insufficient-handle | not-found | invalid-delta | duration-too-small`.
- 길이 0·비정수·음수 거부. `adjustDuration` 결과가 1 미만이면 거부.
- 오디오 페이드·클립 분할/병합 로직은 포함하지 않음.
