# INTEGRATION

DOM/프레임워크 의존 없음. 순수 ESM 모듈(`monta-timeline-drag-edge-autoscroll-ui-prep.mjs`)과 Node 테스트로 구성.

## 연결 지점

- **드래그 시작**: `createState({ config, viewport, scroll, drag })`
  - `scroll`: `{ x, y, maxX, maxY }` (현재 스크롤과 한계)
  - `drag`: `{ time, track }` (드래그 대상의 시작 시간/트랙, `origin`은 내부 저장)
- **포인터 이동/프레임 루프**: `step(state, { pointerX, pointerY, dtMs })`
  - 반환: `{ state, command, stopped }`
  - `command.type === 'drag-adjust'`: `{ time, track, deltaTime, deltaTrack, scrollX, scrollY, directions }` → 타임라인 스크롤과 클립 시간/트랙에 적용
  - `stopped.x/y`: 한계(0/끝) 도달로 해당 축 정지
- **드래그 취소(Esc 등)**: `cancelDrag(state)` → `{ state, command: { type:'drag-restore', time, track, scrollX, scrollY } }`
- **AI API/레시피**: `run(state, instruction)` / `runRecipe(state, instructions)`
  - instruction은 JSON 직렬화 가능: `{ op:'step', pointerX, pointerY, dtMs }`, `{ op:'edge', ... }`, `{ op:'cancel' }`, `{ op:'serialize' }`
- **상태 저장/복원**: `serializeState(state)` / `deserializeState(json)` (검증 실패 시 `RangeError`)

## 경계/설정

`config`: `{ edgeWidth, maxSpeed, pixelsPerSecond, trackHeight }` (기본값 `DEFAULT_CONFIG`).
가장자리 폭·최대 속도·시간/트랙 환산은 모두 설정값이며 DOM 좌표/이벤트는 호출부에서 주입한다. 플랫폼 의존 코드 없음(맥 기준).
