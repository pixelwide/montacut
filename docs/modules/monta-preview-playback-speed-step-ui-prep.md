# 미리보기 재생 속도 단계 UI 통합 메모

순수 모듈 `monta-preview-playback-speed-step-ui-prep.mjs` (DOM/타이머/플랫폼 의존 없음).

## 연결 지점
- 속도 버튼/단축키: `stepSpeed(state, 'up'|'down'|'reset')` → 새 상태. 0.25/0.5/1/2/4배 사다리, 경계에서 클램프, `reset`은 현재 방향 유지 1배.
- 역재생: `setDirection(state, 1|-1|'forward'|'reverse')` → 부호만 바꾸고 크기 유지. 역방향 사다리는 `REVERSE_SPEED_STEPS`(-0.25~-4)로 분리.
- 피치 유지: `state.pitchPreserved` 불리언, `setPitchPreserved(state, bool)`. 플레이어에서는 오디오 엔진의 피치 보정 옵션(예: `preservesPitch`)에 그대로 전달.
- 재생 틱: `advancePlayhead(state, elapsedSeconds)` → `{state, wrapped, hitBoundary, boundary, deltaFrames}`. UI는 `state.position`을 시크 위치로 사용.
- 속도 변경(재생 중): `changeSpeed(state, action, elapsedSeconds)` → `{state, correction}`.
  `elapsedSeconds`는 직전 틱 이후 경과 벽시계 초이며, 이전 속도로 플레이헤드를 먼저 진행한 뒤 속도를 바꾼다.
  `correction = {fromRate, toRate, elapsedSeconds, positionBefore, positionAfter, deltaFrames, wrapped, hitBoundary}`로 UI/오디오 동기 보정에 사용.
- 구간 반복: `setLoopRange(state, inFrame, outFrame)` (반열린 `[inFrame, outFrame)` 정수), `clearLoopRange(state)`.
  루프 활성 중 진행은 구간 안에서 순환(`wrapped: true`)하며 경계 정지하지 않는다. 루프 밖 현재 위치는 구간 안으로 감아 넣는다.
- 시크: `seek(state, frame)` → `[0, timelineFrames]` 클램프.
- 저장/복원: `toJSON(state)`(버전 1 JSON 문자열) / `fromJSON(jsonOrObject)`.
- AI 지시: `runRecipe(state, steps)` → 스텝별 상태 스냅샷 배열(API 호출과 동일 결과).
  스텝 타입: `speed{action}`, `changeSpeed{action,deltaSeconds}`, `setDirection{direction}`, `setPitchPreserved{value}`, `setLoopRange{inFrame,outFrame}`, `clearLoopRange`, `advance{deltaSeconds}`, `seek{frame}`.

## 상태 형태
`{timelineFrames:int>=1, fps:number>0, position:number(0..timelineFrames), rate:±0.25|±0.5|±1|±2|±4, pitchPreserved:boolean, loopRange:null|{inFrame,outFrame}}`

## 오류 규약
잘못된 타입은 `TypeError`, 범위/버전/알 수 없는 동작·레시피 스텝은 `RangeError`. 모든 함수는 입력 상태를 변경하지 않고 새 상태를 반환한다.
