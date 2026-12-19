# multicam-angle-switch 통합 메모

순수 ESM 모듈(`src/modules/multicam-angle-switch.mjs`). DOM·프레임워크·플랫폼 의존 없음. 모든 전이는 입력을 변경하지 않고 동결된 새 상태를 반환하며, UI와 AI/API가 같은 함수를 공유한다. 시간·오프셋 단위는 초.

## 본체 연결 지점
- **그룹 생성/복원**: 프로젝트 로드 시 `createMulticamAngleGroup(raw)` (사전 검증은 `validateMulticamAngleGroup(raw)`). 앵글 추가/제거/활성 변경은 `addMulticamAngle` / `removeMulticamAngle` / `setMulticamAngleActive` / `setMulticamActiveAngle` 결과로 교체. 제거 시 활성 앵글은 자동 보정됨.
- **상태 보관**: 멀티캠 패널이 `createMulticamAngleState(group, { duration, playhead, playing })`로 초기 상태를 만들고 각 결과의 `result.state`로 교체.
- **앵글 썸네일 클릭**: `switchMulticamAngle(state, angleId, { at, playing })` 호출. `result.status === 'noop'`이면 같은 앵글 재선택(상태 참조 그대로, 분할·이력 없음). `result.cut`이 있으면 `multicam-cut` 이벤트로 타임라인에 전달.
- **타임라인 분할 반영**: `result.plan` 또는 `buildMulticamClipPlan(state)`의 구간 목록(`start/end/angleId/sourceStart/sourceEnd/audioAngleId/audioSourceStart/audioSourceEnd`)을 사용해 클립 분할·소스 인/아웃을 계산. 전환 지점은 `at`, 실제 소스 시각은 `baseOffset + angle.offset`이 반영된 `sourceStart/End`.
- **숫자 키 입력**: `src/components/editor/EditorShell.svelte`의 `handleWindowKeydown`에서 `'1'..'9'`를 그룹 `angles` 순서의 id로 매핑해 `switchMulticamAngle` 호출(키 매핑·단축키는 호스트 어댑터 책임).
- **오디오 소스 분리**: 기본은 영상 추종(`audioFollowsVideo: true`). 독립 선택은 `switchMulticamAudioAngle(state, angleId, { at, playing })` 또는 `setMulticamAudioFollow(state, false)` 후 전환. 실제 오디오 앵글은 `getEffectiveAudioAngleId(state)`로 조회하고 믹서/미터는 `audioSourceStart/End`를 사용.
- **되돌리기/다시하기**: 타임라인 Undo/Redo 스택에서 `canUndoMulticamSwitch` / `undoMulticamSwitch` / `redoMulticamSwitch` (또는 `{ type: 'undo' | 'redo' }` 명령) 사용. 새 전환 시 redo 스택은 비워짐.
- **프로젝트 저장/복원**: `serializeMulticamAngleState(state)` / `deserializeMulticamAngleState(jsonOrObject)` (그룹·세그먼트·컷·이력 포함, `version: 1`, 손상 입력은 `null`). 그룹 단독은 `serializeMulticamAngleGroup` / `deserializeMulticamAngleGroup`.
- **AI/API·레시피**: `executeMulticamAngleCommand(state, command)` 또는 `runMulticamAngleRecipe(state, steps)`를 호출해 UI와 동일한 순수 전이를 실행. 차단 시 `result.reason`과 `result.state`(직전 상태)를 그대로 사용자에게 보고.

## API 요약
- 상수: `MULTICAM_ANGLE_SWITCH_VERSION`, `MULTICAM_MIN_ANGLES`(2), `MULTICAM_MAX_ANGLES`(9), `MULTICAM_SWITCH_TARGETS`(`video`/`audio`/`both`), `MULTICAM_SWITCH_REASONS`
- 그룹: `validateMulticamAngleGroup`, `createMulticamAngleGroup`, `getMulticamAngle`, `getEffectiveAngleOffset`, `addMulticamAngle`, `removeMulticamAngle`, `setMulticamAngleActive`, `setMulticamActiveAngle`
- 상태: `createMulticamAngleState`, `getEffectiveAudioAngleId`, `getMulticamSegments`, `buildMulticamClipPlan`
- 전환: `switchMulticamAngle(state, angleId, { at?, playing?, target? })`, `switchMulticamVideoAngle`, `switchMulticamAudioAngle`, `setMulticamAudioFollow`
- 이력: `canUndoMulticamSwitch`, `canRedoMulticamSwitch`, `getMulticamSwitchHistory`, `undoMulticamSwitch`, `redoMulticamSwitch`
- AI/API: `executeMulticamAngleCommand` (`switchAngle` / `switchVideoAngle` / `switchAudioAngle` / `setAudioFollow` / `addAngle` / `removeAngle` / `undo` / `redo`), `runMulticamAngleRecipe`
- 직렬화: `serializeMulticamAngleState`, `deserializeMulticamAngleState`, `serializeMulticamAngleGroup`, `deserializeMulticamAngleGroup`

### 결과 형태
```js
{
  ok: boolean,
  status: 'applied' | 'noop' | 'blocked' | 'undone' | 'redone',
  reason: string | null,          // SAME_ANGLE, UNKNOWN_ANGLE, NEGATIVE_TIME, NOTHING_TO_UNDO ...
  state,                          // noop/blocked이면 기존 상태 참조 그대로
  cut: null | { id, at, kind, playing, fromAngleId, toAngleId,
                fromAudioAngleId, toAudioAngleId, sourceTime, audioSourceTime },
  plan: null | [{ index, start, end, duration, angleId, sourceStart, sourceEnd,
                  audioAngleId, audioSourceStart, audioSourceEnd }],
}
```

## 주의점
- 그룹은 2..9개 앵글, id 중복 불가, 활성 앵글 최소 1개. `offset`/`baseOffset`은 유한 수(음수 동기 오프셋 허용, NaN·Infinity 거부). 빈 그룹·1개 앵글·없는 앵글·음수/NaN 시간은 예외 또는 `blocked`로 방어.
- 재생 중(`playing: true`) 전환만 세그먼트를 분할하고 `cut`을 남긴다. 일시정지 전환은 앵글·이력만 갱신.
- `switchMulticamAngle`의 기본 target은 `video`. 오디오를 영상과 독립으로 바꾸려면 `audio` target 사용(자동으로 `audioFollowsVideo: false`).
- `deserializeMulticamAngleState`는 `version: 1` 불일치·손상 JSON·잘못된 세그먼트/앵글에서 `null` 반환.
- 플랫폼 의존 코드 없음(경로·인코더·단축키·OS 분기 없음). 맥 전용 부분 없음.

## export 이름 충돌 확인
- 본체(`montacut-publish`) `src/`, `engine/`, `desktop/`, `scripts/` 전체에서 위 export 식별자와 겹치는 선언 없음(0건). `src/modules/` 디렉터리도 현재 없음.
- 기존 형제 모듈 `monta-multicam-switch-ui-prep/multicam-switch-ui.mjs` export와도 겹침 0건(`Multicam`/`Angle` 접두사로 구분).

## 테스트 증거
- 실행: `node --test` (작업 루트)
- 결과: `tests 27`, `pass 27`, `fail 0`
- 범위: 그룹 생성·검증·기본값, 빈/과소/과다 그룹, 중복 id, offset NaN/Infinity, 활성 앵글 보정(추가/제거/토글), 상태 초기화, 오프셋 반영 클립 분할 계획, 재생 중 분할·컷 기록, 같은 앵글 noop, 경계 병합, 일시정지 전환, 시간 경계(0/duration) 및 음수/NaN/범위 밖 차단, 없는/비활성 앵글 차단, 오디오 독립 선택·추종, undo/redo·redo 초기화, add/removeAngle 상태 보정, 명령/축약/레시피 차단, 직렬화 왕복·손상 입력 null, 입력 불변성.
