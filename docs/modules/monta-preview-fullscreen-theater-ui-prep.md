# 프리뷰 전체화면·시어터 모드 UI 통합 메모

모듈: `preview-fullscreen-theater.mjs` (DOM 의존 없음, 순수 ESM, Node 20+)
테스트: `preview-fullscreen-theater.test.mjs` (`node --test`)

## 연결 지점

- **아이콘 토글 (일반 ↔ 시어터)**: 텍스트 버튼 없이 `getPreviewFullscreenToggleModel(state)`의
  `theater` / `fullscreen` 토글을 아이콘 버튼으로 렌더한다. 클릭 시 각각
  `togglePreviewFullscreenTheater(state)`, `togglePreviewFullscreen(state)`를 호출한다.
  모델은 `icon`, `active`, `pressed`, `iconOnly: true`, `ariaLabel`만 제공한다.
- **전체화면 진입/종료**: `enterPreviewFullscreen` / `exitPreviewFullscreen` /
  `setPreviewFullscreenMode(state, 'normal' | 'theater' | 'fullscreen')`.
  전체화면 종료 시 `restoreMode`(직전 일반/시어터 모드)로 자동 복원되며, 중복 진입·종료는
  같은 상태 객체를 반환하는 no-op이다. 실제 창 전체화면 API는 본체가 소유한다.
- **Esc 처리**: `applyPreviewFullscreenKey(state, event)` 또는
  `handlePreviewFullscreenEscape(state)`. 전체화면일 때만 직전 모드로 복원하고,
  일반/시어터에서는 no-op이다. 키 판정은 `isPreviewFullscreenEscapeEvent(event, platform)`.
- **재생 상태 유지**: 모드 전환은 `state.playback`(playing·playhead·speed)과
  `state.display`(safeArea·subtitles·overlayInfo)을 그대로 복사한다. 전환이 재생을 끊지 않으므로
  플레이어는 전환 전후로 `setPreviewFullscreenPlaying` / `seekPreviewFullscreenPlayhead` /
  `setPreviewFullscreenSpeed`만 호출하면 된다. 모드 전환 시 별도 pause/seek 호출 금지.
- **컨트롤 자동 숨김 (전체화면 전용)**: 본체는 `getPreviewFullscreenAutoHideDelayMs(state)`가
  숫자면 `setTimeout`을 걸고, 만료 시 `tickPreviewFullscreenControls(state, elapsedMs)`를 호출한다.
  마우스 움직임마다 `notePreviewFullscreenPointerActivity(state)`로 재표시·타이머 리셋.
  `null`이면 타이머를 걸지 않는다(일반/시어터 또는 이미 숨김). DOM 타이머는 본체 소유.
- **레터박스 계산**: `computePreviewFullscreenLetterbox(projectResolution, screenResolution)`이
  `width·height·x·y·scale·fit·bars`를 반환한다. `fit`은 `exact | letterbox | pillarbox`.
  NaN·0·음수·비유한·누락 입력은 `valid: false`, `issues: ['project'|'screen']`와 함께
  기본 해상도(1920x1080) 기반의 유한한 폴백 렉트를 반환한다(throw 없음). 엄격 검증이 필요하면
  `assertPreviewFullscreenResolution(input)` 사용. 모드·컨트롤 판정·레터박스를 한 번에 얻으려면
  `getPreviewFullscreenStageLayout(state, { project, screen })`.
- **저장/재개**: `serializePreviewFullscreenState(state)` 문자열을 프로젝트 저장 데이터에 넣고,
  복원 시 `deserializePreviewFullscreenState(json)`. 손상 JSON/잘못된 필드는 기본값으로 폴백한다.
- **AI/레시피**: 순수 전이 함수를 직접 호출하거나 `applyPreviewFullscreenAction(state, action)`,
  `applyPreviewFullscreenActions(state, actions)`에 JSON 액션 배열을 전달한다.
  액션 타입 목록은 `PREVIEW_FULLSCREEN_ACTION_TYPES` 참조
  (`setMode`, `enterFullscreen`, `exitFullscreen`, `toggleFullscreen`, `enterTheater`,
  `exitTheater`, `toggleTheater`, `escape`, `pointerActivity`, `tickControls`, `setAutoHideMs`,
  `setDisplay`, `setDisplayOption`, `toggleDisplayOption`, `setPlayback`, `setPlaying`, `seek`,
  `setSpeed`, `reset`). 별칭(`fullscreen.enter`, `theater.toggle`, `pointer.move` 등) 허용.

## 상태 구조 (plain JSON)

```js
{
  version: 1,
  mode: 'normal' | 'theater' | 'fullscreen',
  restoreMode: 'normal' | 'theater', // 전체화면 종료 시 복원할 모드
  playback: { playing, playhead, speed },
  display: { safeArea, subtitles, overlayInfo },
  controls: { visible, idleMs, autoHideMs } // 전체화면에서만 자동 숨김 판정
}
```

모든 전이 함수는 입력을 변경하지 않고 깊게 동결된 새 상태를 반환한다. 중복 no-op은 입력 상태를
그대로 반환한다. 모든 export는 `PREVIEW_FULLSCREEN_*` / `previewFullscreen*` / `PreviewFullscreen*`
접두를 사용해 기존 `src/modules` export와 충돌하지 않는다.

## 플랫폼 경계 (macOS 기준)

- `PREVIEW_FULLSCREEN_PLATFORM_BASELINE = 'macos'`, `PREVIEW_FULLSCREEN_PLATFORM_BOUNDARY`
- 맥 전용/호스트 소유 항목은 `PREVIEW_FULLSCREEN_MAC_ONLY_FEATURES`에 목록화:
  Esc 종료 키, 네이티브 전체화면 API, 자동 숨김 타이머, 시어터 패널 레이아웃 폭, 인코더 소유권.
- `getPreviewFullscreenPlatformProfile(platform)`으로 `macos` / `generic` 프로필을 조회한다.
  Windows/Linux 빌드·테스트는 아직 수행하지 않는다.

## 검증

```
node --test
ℹ tests 20
ℹ pass 20
ℹ fail 0
```
