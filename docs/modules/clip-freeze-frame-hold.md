# clip-freeze-frame-hold 통합 메모

## 파일
- `src/modules/clip-freeze-frame-hold.mjs` — DOM·I/O·프레임워크·플랫폼 의존 없는 순수 ESM 모듈
- `src/modules/clip-freeze-frame-hold.test.mjs` — `node --test` 테스트 (26개 통과)
- `package.json` — `"type": "module"`, `npm test` = `node --test`

모든 시간 좌표는 **정수 프레임(0-based)** 이며 구간은 반열림 `[start, end)`이다.
모든 전이 함수는 입력을 변경하지 않고 새 상태를 반환한다. 차단 시에는 원본 상태 참조를 그대로 돌려주고 `blocked.code`에 사유를 담는다.

## 모델
```js
state = { version: 1, fps: 30, mode: 'ripple' | 'keep-gap', tracks: [...] }
track = { id, locked, clips: [...] }
clip  = { id, start, duration, sourceIn, hasAudio, locked, holds: [...] }
hold  = { id, at, durationFrames, sourceFrame }
```
- `clip.duration`은 **원본 클립 길이**로 고정한다. 정지 구간은 `holds` 오버레이로만 존재한다.
- 클립의 타임라인 길이 = `duration + sum(holds.durationFrames)`.
- `hold.at`은 원본 클립 기준 0..`duration` **경계 포함**이다.
  - `at = 0` → `position: 'start'` (앞부분 없음)
  - `at = duration` → `position: 'end'` (뒷부분 없음, 마지막 프레임 고정: `sourceFrame = sourceIn + duration - 1`)
  - 그 외 → `position: 'inside'`
- 같은 클립에 여러 정지 구간을 둘 수 있다(`at` 중복은 `HOLD_AT_CONFLICT`로 차단). 해제 시 `holds`에서 제거되며, 마지막 정지 구간을 해제하면 클립 길이가 원본 `duration`으로 완전 복원된다.

## API 요약
- 상수: `FREEZE_HOLD_VERSION`, `DEFAULT_FREEZE_HOLD_FPS`(30), `MIN_FREEZE_HOLD_FRAMES`(1), `MAX_FREEZE_HOLD_FRAMES`(1800), `FREEZE_HOLD_MODES`(`ripple`|`keep-gap`), `FREEZE_HOLD_AUDIO_POLICIES`(`mute`|`keep`), `FREEZE_HOLD_POSITIONS`(`start`|`inside`|`end`), `FREEZE_HOLD_BLOCK_REASONS`
- 상태: `createFreezeHoldState(initial?)`, `normalizeFreezeHoldState(state)`
- 조회: `getFreezeHoldTrack(state, trackId)`, `getFreezeHoldClip(state, clipId)`, `getFreezeHoldTimelineDuration(clip)`
- 분할/배지: `computeFreezeHoldSegments(clip)`, `getFreezeHoldBadge(clip)`
- 삽입 판정: `validateFreezeHoldInsert(state, command)` — 상태 변경 없이 위치·경계·길이 제한·오디오 동반 여부·락·중복 판정
- 삽입 계획/실행: `planFreezeHoldInsert(state, command)`, `canInsertFreezeHold(state, command)`, `insertFreezeHold(state, command)`
- 길이 변경: `planFreezeHoldDurationChange(state, command)`, `setFreezeHoldDuration(state, command)`
- 해제/복원: `planFreezeHoldRelease(state, command)`, `releaseFreezeHold(state, command)`
- 모드: `setFreezeHoldMode(state, mode)`
- AI/API: `executeFreezeHoldCommand(state, command)`, `runFreezeHoldRecipe(state, steps)`
- 직렬화: `serializeFreezeHoldState(state)`, `deserializeFreezeHoldState(jsonOrObject)` — 손상 입력은 `null`

### command
```js
{ type: 'insertHold', clipId, at, durationFrames, mode?, audioPolicy?, holdId? }
{ type: 'setHoldDuration', clipId, holdId?, durationFrames, mode? }
{ type: 'releaseHold', clipId, holdId?, mode? }
{ type: 'setMode', mode: 'ripple' | 'keep-gap' }
{ type: 'toggleMode' }
```
- `holdId` 생략 시 삽입은 결정적 ID(`${clipId}:hold:${n}`)를 생성한다. 변경/해제는 정지 구간이 1개면 생략 가능하고, 2개 이상이면 `HOLD_ID_REQUIRED`로 차단한다.
- `mode` 생략 시 `state.mode`를 사용한다. 명령에 `mode`를 주면 이번 변경에만 적용되고 `state.mode`는 유지된다.
- `audioPolicy` 기본값은 `'mute'`. 판정 결과 `audio = { present, policy, action }`이며, 클립에 오디오가 없으면 `present: false`, `action: 'none'`으로 표시한다(차단하지 않음).

### 결과 형태
```js
{
  ok: boolean,
  status: 'applied' | 'noop' | 'blocked',
  blocked: null | { code, message, ... },
  state,   // 전이 함수 결과 (blocked/noop이면 원본 참조 그대로)
  change: null | {
    type, clipId, trackId, mode, holdId,
    // insertHold
    at, position, isBoundary, sourceFrame, audio,
    split: {
      beforeFrames, holdFrames, afterFrames,        // 원본 클립 기준 분할 길이
      timelineBeforeFrames, timelineAfterFrames,    // 기존 hold 포함 타임라인 기준
      previousTimelineDuration, newTimelineDuration
    },
    // setHoldDuration / releaseHold
    previousDurationFrames, durationFrames, delta,
    previousTimelineDuration, newTimelineDuration,
    // 공통
    pushed: [{ clipId, trackId, fromStart, toStart, delta }],
    skipped: [{ clipId, trackId, reason: 'locked-clip' }],
    segments: [{ kind: 'source'|'hold', timelineStart, timelineEnd, durationFrames, ... }],
    restored?: { clipId, originalDurationFrames, holdsRemaining, fullyRestored, restoredTimelineDuration }
  }
}
```
`plan*`/`canInsert*`는 `nextState`를, 전이 함수는 `state`를 돌려준다. `blocked.code` 주요 값:
`INVALID_STATE`, `INVALID_COMMAND`, `UNKNOWN_COMMAND`, `INVALID_CLIP_ID`, `CLIP_NOT_FOUND`, `LOCKED_CLIP`, `LOCKED_TRACK`, `INVALID_AT`, `OUT_OF_RANGE`, `INVALID_HOLD_DURATION`, `INVALID_MODE`, `INVALID_AUDIO_POLICY`, `INVALID_HOLD_ID`, `HOLD_ID_CONFLICT`, `HOLD_AT_CONFLICT`, `HOLD_NOT_FOUND`, `HOLD_ID_REQUIRED`, `OVERLAP`, `NEGATIVE_START`, `INVALID_RECIPE`.
`OVERLAP` 차단 시 `blocked.overlaps = [{ trackId, clipIds: [앞, 뒤], overlapStart, overlapEnd }]`가 포함된다.

## 동작 규칙
- **삽입 분할**: `beforeFrames = at`, `holdFrames = durationFrames`, `afterFrames = duration - at`. `segments`는 기존 hold까지 포함해 타임라인 절대 좌표로 계산한다.
- **리플(ripple)**: 대상 클립 시작점은 고정, 같은 트랙의 후속 클립을 `delta`만큼 일괄 이동한다. 잠긴 후속 클립은 이동하지 않고 `skipped`에 남기며, 그로 인해 겹치면 `OVERLAP`으로 차단한다.
- **간격 유지(keep-gap)**: 후속 클립을 이동하지 않는다. 늘어난 길이가 다음 클립과 겹치면 `OVERLAP`으로 차단하고 원본 상태를 유지한다. 인접(끝 == 다음 시작)은 허용.
- **길이 변경**: `delta = durationFrames - previousDurationFrames`. 증가 시 후속 클립을 `+delta`, 감소 시 `-delta`만큼 이동(ripple). keep-gap 증가로 겹치면 차단.
- **해제/복원**: hold를 제거하고 `delta = -releasedDurationFrames`. ripple이면 후속 클립을 되돌리고, 마지막 hold 해제 시 `restored.fullyRestored === true`이며 클립 타임라인 길이가 원본 `duration`과 정확히 같아진다.
- **겹침 검사**: 모든 트랙을 전이 후 상태로 검사한다. 겹치면 차단·원본 상태 반환.
- **길이 제한**: `1..1800` 프레임(정수). 범위 밖·비정수는 `INVALID_HOLD_DURATION`.
- **오디오 동반 판정**: `hasAudio === true`일 때만 `audio.action`이 `mute`/`keep`으로 적용된다. 오디오가 없으면 `present: false`, `action: 'none'`.

## 본체 연결 지점 (montacut-publish)
1. **모듈 배치**: 본체 `src/modules/`에 `clip-freeze-frame-hold.mjs`를 추가한다(현재 본체 `src/modules/` 없음). TS에서는 `// @ts-check` 또는 `.d.ts` 없이 JS 모듈을 import하거나, 필요 시 얇은 타입 선언을 둔다.
2. **클립 매핑**: `JsonClip`의 `clip_id` → `id`, `tl_range.start` → `start`, 원본 구간 길이 → `duration`, `src_range.start` → `sourceIn`, `audio_link`/역할 → `hasAudio`, `freeze_pad_frames > 0` 등 기존 정지 패드가 있으면 `holds`로 이관. 프레임 환산은 본체 `src/lib/editor/timelineMath.ts`(`fpsToFloat`, `makeRationalTime`, `makeTimeRange`)를 호스트 경계로 사용한다.
3. **삽입 UI**: 타임라인에서 클립 선택 후 플레이헤드 위치를 클립 상대 프레임 `at`으로 변환해 `executeFreezeHoldCommand(state, { type: 'insertHold', clipId, at, durationFrames, audioPolicy })` 호출. `result.ok`이면 `result.state`를 스토어에 커밋하고, 실패하면 `result.blocked.code`로 사유 표시(원본 상태 유지).
4. **구간 분할/렌더러**: `result.change.segments`의 `timelineStart/timelineEnd/sourceFrame`을 그대로 미리보기·렌더러에 전달한다. 정지 구간(`kind: 'hold'`)은 `sourceFrame` 고정, 원본 구간(`kind: 'source'`)은 `sourceIn..sourceOut`.
5. **클립 위 아이콘 배지(텍스트 UI 금지)**: `getFreezeHoldBadge(clip)` 결과의 `visible`/`count`/`holdFrames`/`icon: 'freeze-hold'`만 사용해 클립 위 아이콘 배지로 표시한다. `visible === false`이면 배지를 숨긴다.
6. **길이 조절/해제**: 배지 선택 후 드래그·± 프레임 조작은 `setFreezeHoldDuration`, 해제는 `releaseFreezeHold`(또는 `executeFreezeHoldCommand`)를 호출한다. `result.change.pushed`의 `clipId/fromStart/toStart/delta`로 후속 클립 이동을 반영하고, `result.change.restored.fullyRestored`로 원본 클립 복원 완료를 확인한다.
7. **리플/간격 유지 모드**: 본체 삭제·트림 명령의 `ripple` 플래그와 동일하게 `mode: 'ripple' | 'keep-gap'`을 전달하거나 `setFreezeHoldMode`/`toggleMode`로 저장 모드를 바꾼다.
8. **저장/복원**: 프로젝트·세션에 `serializeFreezeHoldState(state)` 결과를 저장하고 복원 시 `deserializeFreezeHoldState`를 사용한다(`null`이면 초기 상태로 폴백). `JsonClip.tl_range`에는 전이 결과의 클립 타임라인 길이를 반영한다.
9. **되돌리기**: 본체 Undo 스택에는 커밋 직전 `state` 스냅샷을 저장하거나, 해제 전이를 역으로 적용한다. 모든 전이가 순수 함수라 스냅샷 복원이 안전하다.
10. **AI/API·레시피**: `executeFreezeHoldCommand` 또는 `runFreezeHoldRecipe(state, steps)`로 UI와 동일한 판정을 호출한다. 각 단계 결과의 `ok`/`blocked`/`change`를 그대로 보고한다.

## export 이름 충돌 확인
- 본체(`montacut-publish`)의 `src/`, `engine/`, `desktop/` 전체에서 이 모듈의 export 식별자 28개와 겹치는 기존 선언 없음.
- `cb-work`의 다른 준비 모듈(`*/src/modules/*.mjs`, 루트 `*.mjs`)과도 겹침 없음. 단, `DEFAULT_FPS`가 `clip-speed-ripple-push`와 겹쳐 `DEFAULT_FREEZE_HOLD_FPS`로 모듈 한정 이름을 사용했다.
- 파일 경로 `src/modules/clip-freeze-frame-hold.mjs` 자체도 기존 파일과 충돌하지 않는다.

## 플랫폼 경계 (2026-12-18 원칙)
- 이 모듈에는 경로·인코더·단축키·OS 분기 등 플랫폼 의존 코드가 없다. 맥 전용 부분은 **없음**.
- 모든 좌표는 정수 프레임이고 `fps`는 상태 메타데이터로만 보관한다. `JsonRationalTime` ↔ 프레임 변환, 파일 경로, 단축키, 렌더러 인코더 설정은 호스트 어댑터 계층에 둔다.
- 개발 기준은 맥이며 Windows/Linux 빌드·테스트는 수행하지 않았다.

## 테스트 증거
- 실행: 작업 루트에서 `node --test`
- 결과: `tests 26`, `pass 26`, `fail 0`
- 범위: 상태 정규화/검증, 삽입 위치·경계 프레임·범위 밖 방어, 최소/최대 길이 제한, 오디오 동반 판정, 분할 계산(`before/hold/after`, `segments`), 리플 밀기·간격 유지·겹침 차단·원본 상태 유지, 잠긴 클립 스킵, 다중 hold, 길이 변경(증가/감소/noop), 해제·원본 클립 완전 복원, 아이콘 배지, 직렬화 왕복, AI 명령·레시피, 입력 불변성(동결 입력).
