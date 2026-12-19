# 연동 메모 — clip-speed-ripple-push

## 파일
- `src/modules/clip-speed-ripple-push.mjs` — DOM·프레임워크·플랫폼 의존 없는 순수 ESM 상태 모듈
- `src/modules/clip-speed-ripple-push.test.mjs` — `node --test` 테스트 (21개 통과)

모든 변경 함수는 입력을 변경하지 않고 새 상태를 반환한다. 차단(겹침 등) 시에는 원본 상태 참조를 그대로 돌려주고 `blocked`에 사유를 담는다. UI와 AI/API가 같은 `changeClipSpeed` / `executeSpeedCommand` / `runSpeedRecipe`를 사용한다.

## API
- 상수: `SPEED_RIPPLE_VERSION`, `DEFAULT_FPS`(30), `MIN_CLIP_SPEED`(0.1), `MAX_CLIP_SPEED`(8), `SPEED_MODES`(`ripple` | `keep-gap`), `SPEED_BLOCK_REASONS`
- 상태 생성/정규화: `createSpeedRippleState(initial?)`, `normalizeSpeedRippleState(state)`
  - `state = { version, fps, mode, tracks: [{ id, locked, clips: [{ id, start, duration, sourceDuration, speed, groupId, locked }] }], history }`
  - 시간 단위는 초이며 `fps` 프레임 그리드로 스냅된다. 클립은 `start` 순 정렬.
- 조회: `getTrack(state, trackId)`, `getClip(state, clipId)`, `getClipSourceDuration(clip)`
- 길이 계산: `computeNewDuration(sourceDuration, newSpeed, fps?)` — `sourceDuration / speed`를 프레임 스냅(최소 1프레임)
- 미리보기/가능 판정: `planClipSpeedChange(state, command)`, `canChangeClipSpeed(state, command)` — 상태·히스토리 변경 없이 `nextState`, `pushed`, `skipped`, `blocked` 반환
- 상태 전이: `changeClipSpeed(state, command)`, `applySpeedTransition(state, command)` (동일 전이의 API용 별칭)
- 모드: `setSpeedMode(state, 'ripple' | 'keep-gap')`
- 되돌리기: `canUndoClipSpeedChange(state)`, `getUndoHistory(state)`, `undoClipSpeedChange(state)`
  - 성공한 속도/모드 변경마다 `history`에 `{ type, clipId?, mode, before, after, change }` 스냅샷 기록. `undo`는 마지막 항목의 `before`를 복원하고 히스토리를 pop.
- AI/API: `executeSpeedCommand(state, command)`, `runSpeedRecipe(state, steps)`
- 직렬화: `serializeSpeedRippleState(state)`, `deserializeSpeedRippleState(jsonOrObject)` — 손상 입력은 `null`

### command
```js
// 속도 변경
{ type: 'setSpeed', clipId, speed, mode? } // mode를 주면 이번 변경에만 적용(저장된 state.mode는 유지)
// 모드 변경
{ type: 'setMode', mode: 'ripple' | 'keep-gap' }
{ type: 'toggleMode' }
// 되돌리기
{ type: 'undo' }
```
`changeClipSpeed`에는 `type` 없이 `{ clipId, speed, mode? }`만 넘겨도 된다.

### 결과 형태
```js
{
  ok: boolean,
  status: 'applied' | 'noop' | 'blocked' | 'undone',
  state,                    // blocked/noop이면 원본 참조 그대로
  blocked: null | { code, message, ... },
  change: null | {
    clipId, trackId, mode,
    previousSpeed, speed, previousDuration, newDuration, delta,
    pushed: [{ clipId, trackId, fromStart, toStart, delta, grouped }],
    skipped: [{ clipId, trackId, reason }],
  },
  restored?: { type, clipId, mode, change } // undo 결과에만
}
```
`blocked.code` 주요 값: `CLIP_NOT_FOUND`, `INVALID_SPEED`, `INVALID_MODE`, `LOCKED_CLIP`, `LOCKED_TRACK`, `OVERLAP`, `NEGATIVE_START`, `NOTHING_TO_UNDO`, `INVALID_COMMAND`, `UNKNOWN_COMMAND`, `INVALID_RECIPE`.
겹침 차단 시 `blocked.overlaps = [{ trackId, clipIds: [앞, 뒤], overlapStart, overlapEnd }]`가 들어온다.

## 동작 규칙
- **ripple**: 대상 클립의 시작점은 고정하고, 같은 트랙의 후속 클립을 `delta = newDuration - previousDuration`만큼 일괄 이동해 클립 사이 간격을 유지한다.
- **keep-gap**: 후속 클립을 이동하지 않는다. 길이가 늘어나 다음 클립과 겹치면 `OVERLAP`으로 차단하고 원래 상태를 복원한다.
- **겹침 검사**: 변경 후 모든 트랙을 검사한다. 인접(끝==다음 시작)은 허용, 겹치면 차단·원본 상태 복원·`blocked` 표시.
- **잠긴 트랙/클립**: 대상 클립이 잠겼으면 `LOCKED_CLIP`, 대상 트랙이 잠겼으면 `LOCKED_TRACK`으로 차단. 후속 클립이 잠겨 있으면 이동하지 않고 `skipped`에 남기며, 그로 인해 겹치면 `OVERLAP`으로 차단.
- **그룹 클립**: `groupId`가 같은 클립은 한 단위로 이동한다. 후속 클립이 그룹이면 다른 트랙의 그룹원도 같은 `delta`만큼 이동한다. 그룹원 중 잠긴 클립/잠긴 트랙이 있으면 그룹 전체를 이동하지 않고 `skipped`(`group-locked`)에 남긴다. 그룹 이동이 0보다 앞으로 가면 `NEGATIVE_START`로 차단.
- **길이 기준**: `sourceDuration`이 있으면 `sourceDuration / newSpeed`, 없으면 `duration * speed / newSpeed`. 이미 속도가 바뀐 클립도 원본 길이 기준으로 정확히 재계산된다.

## 본체 연결 지점
1. **초기화**: 타임라인 트랙/클립을 `{ id, locked, clips: [{ id, start, duration, sourceDuration, speed, groupId, locked }] }`로 매핑해 `createSpeedRippleState({ fps, mode, tracks })` 호출. 저장된 세션이 있으면 `deserializeSpeedRippleState` 결과를 우선 사용.
2. **클립 속도 인스펙터**: 속도 입력 확정 시 `changeClipSpeed(state, { clipId, speed })` 결과를 스토어에 커밋. `result.ok === false`이면 `result.blocked.code === 'OVERLAP'` 등을 "조정 불가" 배지/툴팁으로 표시하고 `result.state`(원본)를 유지.
3. **리플/간격 유지 선택 UI**: 토글은 `setSpeedMode(state, SPEED_MODES.RIPPLE | SPEED_MODES.KEEP_GAP)`, 또는 일회성 오버라이드는 명령의 `mode` 필드로 전달. 드래그 미리보기는 `planClipSpeedChange`의 `nextState`/`pushed`/`blocked` 사용.
4. **타임라인 렌더러**: `result.change.pushed`의 `clipId`, `fromStart`, `toStart`, `delta`로 이동 애니메이션/고스트 표시. `result.change.skipped`로 잠긴 클립·그룹 고정 표시.
5. **되돌리기**: 타임라인 Undo 스택은 `result.state.history`를 함께 보관하거나 `undoClipSpeedChange(state)`를 호출. `canUndoClipSpeedChange`로 버튼 활성화, `getUndoHistory`로 이전 상태 스냅샷 확인.
6. **저장/복원**: 프로젝트·세션에 `serializeSpeedRippleState(state)` 결과를 저장하고 복원 시 `deserializeSpeedRippleState`. 히스토리도 함께 왕복한다.
7. **AI/API·레시피**: `executeSpeedCommand(state, { type: 'setSpeed', clipId, speed, mode? })` 또는 `runSpeedRecipe(state, steps)`를 호출해 UI와 동일한 순수 전이를 실행. 각 단계 결과의 `ok`/`blocked`를 그대로 사용자에게 보고.

## export 이름 충돌 확인
- 본체(`montacut-publish`)에는 현재 `src/modules/` 디렉터리가 없고, `src/`, `engine/`, `desktop/` 전체에서 이 모듈의 export 식별자(`createSpeedRippleState`, `changeClipSpeed`, `planClipSpeedChange`, `SPEED_MODES`, `SPEED_BLOCK_REASONS` 등)와 겹치는 기존 선언이 없음을 확인했다.
- `src/modules/clip-speed-ripple-push.mjs`로 추가할 때 `clip-speed-ripple-push` 경로 자체도 기존 파일과 충돌하지 않는다.

## 플랫폼 경계
- 이 모듈에는 경로·인코더·단축키·OS 분기 등 플랫폼 의존 코드가 없다. 맥 전용 부분은 **없음**.
- 시간 단위는 초, 프레임 계산은 주입된 `fps`만 사용하므로 macOS/Windows/Linux 어댑터에서 동일하게 동작한다.
- UI 표시 포맷(예: `0.5x` 표기), 키보드 단축키, 파일 저장 경로는 호스트 어댑터 계층에 두고 이 모듈은 상태/수치만 다룬다.

## 테스트 증거
- 실행: `node --test` (작업 루트)
- 결과: `tests 21`, `pass 21`, `fail 0`
- 범위: 상태 정규화/검증, 속도 배율·프레임 스냅 길이 계산, ripple 밀기·간격 유지, keep-gap 겹침 차단·원본 복원, 모드 전환, 잠긴 트랙/클립, 그룹 이동·그룹 고정, 음수 시작 차단, LIFO 되돌리기, 직렬화 왕복, AI 명령·레시피, 입력 불변성.
