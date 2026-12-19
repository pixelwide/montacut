# multicam-switch-ui 통합 가이드

`multicam-switch-ui.mjs`는 DOM/프레임워크 의존 없는 순수 모듈입니다. UI 핸들러와 AI/API 호출이 같은 함수를 공유합니다. 모든 반환 객체는 동결(frozen)되어 있고 입력은 변경되지 않습니다.

## 데이터 계약

```js
// group (createMulticamGroup 결과)
{
  id: 'grp' | null,
  angles: [{ id, label, offsetFrames, active, muted }], // 2..9개, id 중복 불가
  baseAngleId, // 기본: 첫 active 각도. 명시 시 존재+active 필수
}

// switch state
{ groupId, currentAngleId, history: [{ seq, fromAngleId, toAngleId, frame, sourceFrame, playing }], seq }

// audio config
{ mode: 'follow' | 'fixed', fixedAngleId }
```

- `offsetFrames`는 정수(음수 허용), 기본 0.
- 전환 `cut = { frame, sourceFrame, angleId, previousAngleId, playing }`, `sourceFrame = frame + angle.offsetFrames`.
- `playheadFrame`/`frame`은 유한 수(반올림, 음수는 0으로 보정).

## 연결 지점

1. **그룹 생성/복원**: 프로젝트 로드 시 `createMulticamGroup(raw)` 호출. 사전 검증이 필요하면 `validateMulticamGroup(raw)`로 `{ valid, errors }` 확인. 각도 활성/음소거/오프셋 변경은 `setAngleState(group, id, patch)`의 반환 그룹으로 교체(기준 각도가 비활성이 되면 첫 active 각도로 자동 재지정, 마지막 active 비활성화는 거부).
2. **상태 보관**: 멀티캠 컴포넌트가 `createSwitchState(group)`로 초기 state를 만들고, 각 명령의 `result.state`로 교체합니다. `result.state`를 쓰지 않는 거부/무시 결과는 기존 state 참조를 그대로 돌려줍니다.
3. **각도 클릭/전환**: `switchAngle(state, group, angleId, { playheadFrame, playing, audio })`
   - 같은 각도 재선택 → `ignored: true`, `reason: 'same-angle'`, state/이력/컷 없음
   - 비활성 각도 → `rejected: true`, `reason: 'inactive-angle'`, state 불변
   - 없는 각도 → `reason: 'unknown-angle'`
   - `playing: true`(기본)일 때만 `cut` 생성. `playing: false`는 각도/이력만 갱신하고 `cut: null`
   - `audio`를 넘기면 결과에 `audio` 적용 각도 해석이 함께 반환됨
4. **전환 이력/되돌리기**: `canUndoSwitch(state, group)`으로 버튼 활성화 판정, `getUndoEntry(state, group)`으로 되돌릴 대상 엔트리 조회, `undoSwitch(state, group)`로 이전 각도 복원 및 이력 트림. from-angle이 비활성화된 엔트리는 대상에서 건너뛰며, 대상이 없으면 `undone: false, reason: 'no-undo-target'`.
5. **오디오 모드**: `createAudioConfig({ mode, fixedAngleId })`로 설정을 보관하고, 모드 전환 시 `setAudioMode(group, audio, { mode, fixedAngleId, currentAngleId })` → `{ config, applied, changed }`. 표시/믹서에는 `applied.angleId`를 사용합니다. `applied.conflict: true`이면 음소거/비활성 각도 충돌로 폴백(기준 각도 → 첫 active·비활성 아님·음소거 아님)이 일어난 것이고, 모두 음소거면 `angleId: null`.
6. **각도 그리드 렌더링**: `buildAngleGrid(group, { currentAngleId, recordingAngleId, recording })` → `{ rows, cols, cells }`. 각 cell의 `selected`(선택 강조), `recording`(녹화 표시), `active`, `muted`, `hotkey`를 그대로 바인딩합니다. 레이아웃만 필요하면 `computeGridLayout(count)`.
7. **숫자키 입력**: 키다운 핸들러에서 `selectAngleByKey(state, group, event.key, { playheadFrame, playing, audio })` 호출. `'1'..'9'`, `'Digit1'..'Digit9'`, `'Numpad1'..'Numpad9'`, 숫자 0..9를 매핑하고 범위 밖은 `reason: 'out-of-range'`, 비숫자 키는 `'not-a-number-key'`로 state 불변 거부합니다. 매핑만 필요하면 `mapNumberKeyToAngle(group, key)`.

## AI/API 경로

DOM 이벤트 없이 동일 함수를 직접 호출합니다.

```js
import {
  createMulticamGroup, createSwitchState, switchAngle,
  setAudioMode, undoSwitch, buildAngleGrid, selectAngleByKey,
} from './multicam-switch-ui.mjs';

const group = createMulticamGroup({ id: 'g', angles });
let state = createSwitchState(group);

const r = switchAngle(state, group, 'cam2', { playheadFrame: 120, playing: true });
state = r.state;
if (r.cut) emit('multicam-cut', r.cut);

const audio = setAudioMode(group, { mode: 'follow' }, {
  mode: 'fixed', fixedAngleId: 'cam1', currentAngleId: state.currentAngleId,
});
const grid = buildAngleGrid(group, { currentAngleId: state.currentAngleId, recording: true });
const undo = undoSwitch(state, group); // { undone, restoredAngleId, state }
```

## API 요약

| 함수 | 용도 |
| --- | --- |
| `validateMulticamGroup(input)` | 그룹 검증 `{ valid, errors }` |
| `createMulticamGroup(input)` | 동결 그룹 생성(2..9 각도, 기준 각도 규칙) |
| `setAngleState(group, id, patch)` | active/muted/offsetFrames 변경(기준 각도 재지정 포함) |
| `setBaseAngle(group, id)` | 기준 각도 지정(active만 허용) |
| `getAngle / getAngleByIndex / getBaseAngle / getActiveAngles` | 조회 |
| `createSwitchState(group, options?)` | 초기 전환 상태 생성 |
| `switchAngle(state, group, id, options?)` | 각도 전환·컷 지점·이력 기록 |
| `getUndoEntry / canUndoSwitch / undoSwitch` | 되돌리기 대상 판정/실행 |
| `createAudioConfig / resolveAudioAngle` | 오디오 설정 생성/적용 각도 해석 |
| `setAudioMode(group, audio, next)` | 모드 전환 및 적용 각도 산출 |
| `computeGridLayout(count)` | 각도 수별 행·열 |
| `buildAngleGrid(group, options?)` | 셀 배치·선택 강조·녹화 표시 |
| `mapNumberKeyToAngle(group, key)` | 숫자키 → 각도 매핑/범위 밖 처리 |
| `selectAngleByKey(state, group, key, options?)` | 숫자키로 전환 실행 |

## 통합 시 주의점

- 상태는 불변이므로 `result.state`로 반드시 교체하세요. 거부/무시 결과의 `state`는 기존 참조입니다.
- `cut`은 `playing: true`일 때만 생성됩니다. 일시정지 중 전환은 각도/이력만 바뀝니다.
- 컷 지점은 반올림된 타임라인 프레임이며, 각도 `offsetFrames`는 `sourceFrame`에만 반영됩니다.
- `setAngleState`로 마지막 active 각도를 비활성화하면 `NO_ACTIVE_ANGLE` 예외가 납니다.
- 그리드/키 매핑의 hotkey는 각도 배열 순서 기준 1..9이며, 10개 이상은 모델에서 허용하지 않습니다.
