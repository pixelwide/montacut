# 연결 지점 (monta-playback-drop-resume-ui-prep)

DOM 의존 없는 순수 ES 모듈. 플레이어를 직접 제어하지 않고 복구 계획(`restorePlan`)만 반환한다.

## 연결 지점
- 타임라인 클립 드래그 시작: `applyCommand(s, { op: 'beginDrag', playing: player.playing, position: player.currentTime })` → 드래그 중 `s.playing === false`(일시정지), `s.originPosition` 보존
- 드래그 중 플레이헤드 이동(선택): `applyCommand(s, { op: 'seek', position })`
- 드롭 성공: `applyCommand(s, { op: 'completeDrop' })` → 현재 위치 유지, `restorePlan(s)`의 `action`이 `'resume'`이면 재생 재개, `'stay_paused'`면 정지 유지
- 드롭 취소(ESC/드롭 영역 이탈): `applyCommand(s, { op: 'cancelDrag' })` → `restorePlan(s)`의 `position`(원위치)으로 seek 후 `playing`이면 재생
- 저장/복원: `serialize(s)` / `deserialize(json)` (실패 시 `PlaybackDropError.code`)
- AI API·레시피: `describeOperations()`로 op 스키마 노출, `applyRecipe(s, [{ op, ... }])`로 동일 연산 순차 실행

## API 요약
- 상수: `STATES`, `ACTIONS`, `SCHEMA_VERSION`, `PLATFORM`, `OPERATIONS`
- 함수: `createSession({ dragId, playing?, position? })`, `assertSession(s)`, `applyCommand(s, cmd)`, `applyRecipe(s, cmds)`, `restorePlan(s)`, `serialize(s)`, `deserialize(json)`, `describeOperations()`, `normalizePosition(p)`
- 상태: `idle` → `dragging` → `dropped` | `cancelled` (드롭/취소 후 다시 `beginDrag` 가능, 드래그 중 중복 시작은 `ALREADY_DRAGGING`)
- `restorePlan(s)` 반환: `{ action: 'resume' | 'stay_paused', playing, position, restored }` (`restored`는 취소 복구 여부)
- 오류: `PlaybackDropError` (`INVALID_*`, `ALREADY_DRAGGING`, `UNKNOWN_OP`, `INVALID_TRANSITION`, `NOT_SETTLED`, `INVALID_SERIALIZED`)

## 플랫폼 경계
- 맥 기준. 초 단위·반올림(소수점 6자리)은 `normalizePosition` 한 곳에만 존재(`PLATFORM`에 표시). 프레임레이트 변환·실제 seek/play 호출은 소비자 몫.
