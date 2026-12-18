# frame-step-timecode-jump UI 모듈 통합 메모

모듈 위치: `src/modules/frame-step-timecode-jump/`
테스트: `tests/frame-step-timecode-jump.test.mjs`
실행: `node --test` (또는 `npm test`)

DOM·타이머·플랫폼 API 의존 없는 순수 ESM 모듈이다. Node 20+ 및 브라우저 번들에서 그대로 import 한다.
본체 `main` 수정·병합·push는 하지 않았고, 모듈·테스트·이 문서만 산출했다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `errors.mjs` | `FrameStepTimecodeError`, `FRAME_STEP_ERROR_CODES`, `isFrameStepTimecodeError` |
| `fps.mjs` | 프로젝트 fps 유리수 정규화, 프레임 경계 스냅(`snapFrameBoundary`, `snapSecondsToFrame`), 범위 클램프 |
| `timecode.mjs` | NDF `HH:MM:SS:FF` 포맷/파싱(`formatFrameTimecode`, `parseFrameTimecode`, `tryParseFrameTimecode`) |
| `platform.mjs` | 맥 기준 플랫폼 경계(단축키 바인딩·맥 전용 목록·교체 가능한 프로필) |
| `state.mjs` | 재생/일시정지·프레임 이동·타임코드 점프·오류/복원·직렬화 상태 모델 |
| `index.mjs` | 배럴 export (중복/충돌 없는 공개 이름) |

## 본체 연결 지점

1. **재생 상태·플레이헤드 (`src/components/editor/EditorShell.svelte`)**
   - 프로젝트 로드/재개 시 `createPlayheadState`로 상태를 만든다.
     ```js
     const state = createPlayheadState({
       fps: boot.project.timeline.sequence.fps,            // JsonFps { num, den }
       durationFrames: Math.max(1, boot.project.timeline.sequence.target_duration.num),
       frame: boot.view_state?.playhead?.num ?? 0,
       isPlaying,
     });
     ```
   - 현재 `playheadFrame`·`isPlaying`·`seekTo(frame)`·`controlPlayback({ action })`과 같은 위치에서
     상태 전이 결과를 그대로 반영한다.
   - `handleTransport`의 `step_prev`/`step_next`는 현재 `controlPlayback({action:'stop'})` 후 ±1 이동을 한다.
     `stepPlayheadFrames(state, 'left'|'right', 1)`로 교체하면 재생 중에도 상태가 먼저 `isPlaying: false`가 되고
     경계 클램프·타임코드 표시 갱신이 함께 처리된다.

2. **좌우 화살표 / 1·10프레임 단축키 (`EditorShell.svelte`, `src/lib/editor/keymapPresets.ts`)**
   - 키맵의 `ACT-05`(ArrowLeft), `ACT-06`(ArrowRight)는 `handleArrowKey(state, ev.key, { shiftKey: ev.shiftKey })`로 연결한다.
     기본 프로필에서 Arrow = ±1프레임, Shift+Arrow = ±10프레임이다.
   - `resolveArrowAction(key, modifiers)`는 `metaKey`/`ctrlKey`/`altKey`가 눌린 이벤트를 `null`로 돌려
     기존 호스트 단축키(`⌘Z` 등)가 우선권을 유지하게 한다.
   - 현재 `AUX-STEP5L/R`은 Shift+Arrow ±5프레임이다. 요구사항의 1/10프레임으로 가려면 Shift+Arrow를 10으로
     재매핑하거나, 기존 ±5를 유지하려면 `stepPlayheadFrames(state, direction, 5)`를 그대로 호출하면 된다
     (`step`은 양의 정수 허용, UI 프리셋 상수는 `FRAME_STEP_SIZES = [1, 10]`).
   - 화면의 이전/다음 1프레임 버튼(`ViewerPanel.svelte`의 `step-prev`/`step-next`)도 같은 함수로 연결한다.

3. **타임코드 직접 입력 점프 (`src/components/editor/ViewerPanel.svelte`, `TimelineDom.svelte`)**
   - 현재 `ViewerPanel.svelte`의 타임코드 배지는 `formatTimecode(playheadFrame, fps)` 표시만 한다.
     입력 필드를 추가할 때 `state.timecodeInput.value`를 값으로 두고 `input` 이벤트에서
     `setTimecodeInput(state, el.value)`를 호출한다.
   - Enter 제출은 `submitTimecodeInput(state)` (또는 문자열을 바로 넘기는 `jumpPlayheadToTimecode(state, text)`).
   - 유효 입력: 프로젝트 fps 기준 정수 프레임으로 점프, `durationFrames` 밖이면 클램프, 입력값을
     클램프된 프레임의 타임코드로 정규화, 재생 중이면 일시정지.
   - 잘못된 입력: 프레임·재생 상태는 그대로, `state.timecodeInput.value`가 원래(현재 프레임) 타임코드로
     복원되고 `state.timecodeInput.error = { code, message, input }`가 채워진다.
     `error.message`를 입력 필드 아래 `role="alert"`로 표시하면 된다. 다시 입력을 시작하면
     `setTimecodeInput`이 오류를 지운다.
   - 표시 포맷은 본체 `timelineMath.formatTimecode`와 같은 NDF `HH:MM:SS:FF` 규칙이다.

4. **재생 중 입력 시 일시정지 후 이동 (효과 분리)**
   - 상태 전이는 `isPlaying: false`를 먼저 반영한다. 호스트 부수효과는 `deriveTransportEffects(prev, next)`로 얻는다.
     ```js
     const next = stepPlayheadFrames(state, 'right', 1);
     for (const effect of deriveTransportEffects(state, next)) {
       if (effect.type === 'pause') await controlPlayback({ action: 'pause' });
       if (effect.type === 'seek') await seekTo(effect.frame);
       if (effect.type === 'timecode-error') showTimecodeError(effect.error.message);
       if (effect.type === 'timecode-error-clear') clearTimecodeError();
     }
     state = next;
     ```
   - 효과 배열은 `pause` → `seek` 순서를 보장한다.
   - 현재 `step_prev/step_next`처럼 `stop`을 호출해야 하는 호스트라면 `pause` 효과를 `stop`으로 매핑해도 된다.

5. **타임라인 눈금/스크럽 (`src/components/editor/TimelineDom.svelte`)**
   - `handleRulerKeydown`의 ArrowLeft/ArrowRight ±1 처리와 `onSeek(clamp(...))`는
     `handleArrowKey` 또는 `seekPlayheadFrame(state, nextFrame)`로 대체할 수 있다.
   - 드래그 스크럽·초 단위 입력은 `seekPlayheadSeconds(state, seconds)` 또는
     `snapSecondsToFrame(seconds, fps, { durationFrames })`를 사용하면 프로젝트 fps 유리수 기준
     프레임 경계로 스냅한 뒤 `[0, durationFrames]`로 클램프된다.

6. **저장/재개 (선택)**
   - 재생 상태·입력 오류까지 왕복해야 하면 `serializePlayheadState(state)` /
     `deserializePlayheadState(json)`을 사용한다(스키마 `version: 1`).
   - 프로젝트 저장 스냅샷이 `view_state.playhead`를 이미 관리한다면 상태의 `frame`만 동기화하면 된다.

## 공개 API 요약

- 상수: `FRAME_STEP_VERSION`, `FRAME_STEP_SIZES`, `FRAME_STEP_ERROR_CODES`, `FrameStepTimecodeError`
- fps/스냅: `normalizeProjectFps`, `projectFpsToFloat`, `projectNominalFps`, `frameToSeconds`,
  `snapFrameBoundary`, `snapSecondsToFrame`, `clampFrameToRange`
- 타임코드: `formatFrameTimecode`, `parseFrameTimecode`, `tryParseFrameTimecode`
- 상태: `createPlayheadState`, `validatePlayheadState`, `setPlayback`, `togglePlayback`,
  `stepPlayheadFrames`, `seekPlayheadFrame`, `seekPlayheadSeconds`,
  `jumpPlayheadToTimecode`, `setTimecodeInput`, `submitTimecodeInput`,
  `handleArrowKey`, `deriveTransportEffects`, `serializePlayheadState`, `deserializePlayheadState`
- 플랫폼 경계: `PLATFORM_DEV_BASELINE`, `PLATFORM_PROFILES`, `PLATFORM_BOUNDARY`,
  `MAC_ONLY_FEATURES`, `getPlatformProfile`, `listMacOnlyFeatures`,
  `resolveArrowAction`, `createKeyBindingResolver`

## 상태 계약

```js
{
  version: 1,
  fps: { num: 30000, den: 1001 },        // 정규화된 유리수
  durationFrames: 500,                   // 정수 >= 0
  frame: 43,                             // 정수, 0..durationFrames
  isPlaying: false,
  timecodeInput: {
    value: '00:00:01:13',                // 현재 표시/편집 문자열
    error: null,                         // 또는 { code, message, input }
  },
}
```

모든 상태·중첩 객체는 동결(frozen)되어 있으며 전이는 새 상태를 반환한다. 원본 state는 변경되지 않는다.

## 플랫폼 원칙

- 개발 기준은 macOS이며 `platform.mjs`에 플랫폼 의존 정보를 모아 두었다.
- `MAC_ONLY_FEATURES`/`listMacOnlyFeatures()`에 맥 전용 표시·기본값을 목록화했다
  (`⌘` 단축키 표기, POSIX `/` 구분자, macOS 기본 Arrow=±1 / Shift+Arrow=±10, 인코더 선택은 호스트 소유).
- 경로·인코더·단축키 차이는 `PLATFORM_BOUNDARY`와 교체 가능한 `PLATFORM_PROFILES`/`createKeyBindingResolver` 뒤에 있다.
  다른 OS 지원 시 `platform.mjs`에 프로필만 추가하면 상태 모델은 수정하지 않는다.
- Windows·Linux 빌드/테스트는 이번 범위에서 수행하지 않았다.

## export 이름 충돌 확인

- `index.mjs` 공개 export 37개는 서로 중복이 없으며 테스트에서 목록·유일성을 검증한다.
- 본체 `src/lib/editor/timelineMath.ts`가 이미 `formatTimecode`, `fpsToFloat`, `snapFrame`을 export하므로
  이 모듈은 각각 `formatFrameTimecode`, `projectFpsToFloat`, `snapFrameBoundary`로 구분되는 이름을 사용한다.
- 본체 `src` 전체의 `export function|const|class|type|interface` 이름과 대조해 37개 공개 이름 모두 충돌이 없음을 확인했다.

## 주의점

- 타임코드는 NDF(논드롭프레임) `HH:MM:SS:FF`이며 본체 `timelineMath.formatTimecode`와 같은
  명목 fps(`Math.round(real fps)`)를 사용한다. 드롭프레임 표기(`;`)는 이 모듈에서 다루지 않는다.
- fps는 숫자(`30`, `29.97`) 또는 `{ num, den }` 유리수를 모두 받으며 내부에서는 유리수로 유지한다.
  `29.97`은 `2997/100`, `{ num: 30000, den: 1001 }`은 그대로 유지된다.
- 유효하지만 타임라인 범위를 넘는 타임코드는 오류가 아니라 `[0, durationFrames]`로 클램프된다.
  형식/필드 오류(빈 값, `HH:MM:SS:FF` 아님, 분·초 60 이상, 프레임 필드 ≥ 명목 fps)만 오류로 표시된다.
- 잘못된 타임코드 제출은 프레임과 재생 상태를 바꾸지 않고 입력값만 원래 타임코드로 복원한다.
- `frame`은 항상 정수 프레임 경계이며, 초 단위 입력은 프로젝트 fps 유리수로 변환 후
  `nearest`(기본)/`floor`/`ceil` 스냅을 적용한다.
- 모든 잘못된 프로그래밍 입력은 `FrameStepTimecodeError`(`code` 분기)를 던진다.
  UI에서는 타임코드 제출처럼 상태로 오류를 받는 경로(`submitTimecodeInput`)를 우선 사용하면 된다.
- 비밀·인증·결제·개인정보·외부 네트워크·실제 미디어 파일을 사용하지 않는 합성 상태 모델이다.

## 테스트 결과

- 실행 명령: `node --test`
- 결과: **15 tests / 15 pass / 0 fail** (Node v26.8.1, 외부 의존성 없음)
- 커버 범위: fps 정규화·경계 스냅, 타임코드 포맷/파싱/오류 코드, 1/10프레임 이동과 경계 클램프,
  화살표/Shift 화살표/수정자 우선순위, 재생 중 일시정지+이동 효과 순서, 타임코드 점프·범위 클램프,
  잘못된 입력 오류 표시+원래 값 복원, 불변 동결 상태, 직렬화 왕복, 플랫폼 경계/프로필 교체,
  배럴 export 유일성 및 본체 이름 비충돌.
