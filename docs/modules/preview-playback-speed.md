# preview-playback-speed UI 모듈 통합 메모

모듈 위치: `src/modules/preview-playback-speed/`
테스트: `tests/preview-playback-speed.test.mjs`
실행: `node --test` (또는 `npm test`)

DOM·타이머·플랫폼 API 의존 없는 순수 ESM 모듈이다. Node 20+ 및 브라우저 번들에서 그대로 import 한다.
본체 `main` 수정·병합·push는 하지 않았고, 모듈·테스트·이 문서만 산출했다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `errors.mjs` | `PreviewSpeedError`, `PREVIEW_SPEED_ERROR_CODES`, `isPreviewSpeedError` |
| `speeds.mjs` | 0.5/1/1.5/2배속 사다리, 라벨(`1.5×`), 순환(`cycleSpeed`), 재생 rate 변환 |
| `platform.mjs` | 맥 기준 플랫폼 경계(단축키 바인딩·맥 전용 목록·교체 가능한 프로필) |
| `render-boundary.mjs` | 미리보기 속도가 렌더 출력에 영향 없음을 명시하는 경계와 렌더 인계 객체 |
| `state.mjs` | 재생 속도 상태·속도 변경(위치 유지·피치 유지 표시)·단축키·UI 모델·직렬화 |
| `index.mjs` | 배럴 export (중복/충돌 없는 공개 이름 38개) |

## 본체 연결 지점

1. **재생 속도 상태 (`src/components/editor/EditorShell.svelte`)**
   - 현재 `let playbackRate = $state(1.0)`와 `handleTransport`의 `controlPlayback({ action: 'play', start_frame, rate })`가
     속도 변경의 중심이다. 이 상태를 아래처럼 모듈 상태로 대체/병행한다.
     ```js
     let previewSpeedState = createPreviewSpeedState({
       speed: 1,
       positionFrames: playheadFrame,
       timelineFrames: /* 프로젝트 타임라인 프레임 수 */,
       fps: /* 프로젝트 fps */,
       isPlaying,
       pitchPreserved: true,
     });
     ```
   - 속도 변경 시 `changePreviewSpeed(previewSpeedState, 'up'|'down'|'next'|'prev'|'reset'|0.5|1|1.5|2)`를 호출한다.
     반환 `{ state, change }`에서 `state.positionFrames`는 바뀌지 않으므로 `playheadFrame`/`seekTo`를 건드리지 않고,
     `controlPlayback({ action: 'play', start_frame: state.positionFrames, rate: speedToPlaybackRate(state.speed) })`로
     새 속도만 전달한다.
   - `change.positionPreserved`(항상 `true`), `change.positionFrames`, `change.pitchPreserved`, `change.pitchLabel`을
     상태 배너/토스트/뱃지 표시에 그대로 쓴다.
   - `k_stop`/`toggle_play`에서 1×로 되돌릴 때는 `changePreviewSpeed(state, 'reset')`을 사용하고
     `state.positionFrames`를 `playheadFrame`에 동기화한다.
   - `l_forward`의 현재 1×→2× 토글은 `changePreviewSpeed(state, 'up')`(또는 대상 속도 지정)로 대체할 수 있다.
     역재생(`j_reverse`, 음수 rate)은 기존 호스트 동작을 유지하고, 미리보기 속도 선택은 양수 0.5~2× 구간만 담당한다.

2. **속도 선택 UI와 피치 유지 표시 (`src/components/editor/ViewerPanel.svelte`)**
   - `getPreviewSpeedUiModel(state)`가 버튼/뱃지에 필요한 값을 모두 제공한다.
     - 속도 버튼 4개: `model.speedSteps`(0.5/1/1.5/2), 현재 활성 `model.speed`, 표시 `model.speedLabel`(예: `1.5×`).
     - 피치 표시: `model.pitchPreserved`(불리언), `model.pitchLabel`(`피치 유지`/`피치 변동`).
     - 재생 위치 표시: `model.positionFrames`, `model.positionSeconds`.
     - 렌더 경계 안내: `model.previewOnly`, `model.affectsRenderOutput`, `model.renderNote`.
     - 단축키 힌트: `model.shortcuts`(`-`, `=`, `0`).
   - 피치 유지 토글은 `setPreviewPitchPreserved(state, bool)`로 연결한다. 호스트 오디오 엔진의
     `preservesPitch` 옵션에는 `state.pitchPreserved`를 그대로 전달한다(미리보기 모니터 전용).
   - 현재 `ViewerPanel.svelte`의 `playbackRate` prop/전송 버튼(`reverse`/`forward`)은 그대로 두고,
     전송 바 옆에 속도 선택 그룹만 추가하면 된다.

3. **단축키 순환 (`EditorShell.svelte`, `src/lib/editor/keymapPresets.ts`)**
   - 맥 기본 바인딩은 `-`(Minus, 감속), `=`(Equal, 증속), `0`(Digit0, 1× 초기화)이며
     `handlePreviewSpeedShortcut(state, { code, key, shiftKey, metaKey, ctrlKey, altKey })`로 처리한다.
     매칭 시 `{ matched: true, action, state, change, binding }`, 비매칭 시 `{ matched: false, state }`(원본 유지)를 반환한다.
   - 기존 `ACT-24`/`ACT-25` 타임라인 줌은 `⌘=`/`⌘-`(`mod: true`)이다. 리졸버는 `metaKey`/`ctrlKey`/`altKey`가
     눌린 이벤트를 `matched: false`로 돌려 기존 호스트 단축키가 우선권을 유지한다.
   - 순환은 사다리 양끝에서 랩어라운드한다(`0.5 → 1 → 1.5 → 2 → 0.5`, 역방향 반대).
   - 다른 키맵을 쓰려면 `PLATFORM_PROFILES.<id>.bindings`만 교체하거나 `resolveSpeedShortcut(event, { platform })`을
     사용한다. 상태 모델은 수정하지 않는다.

4. **프로젝트 저장·복원 시 속도 유지 (`EditorShell.svelte`, `src/lib/editor/storageSettings.ts`)**
   - 저장 시 `serializePreviewSpeedState(state)`(스키마 `version: 1` JSON 문자열)를 프로젝트 `view_state` 또는
     저장 설정의 `preview_speed` 필드에 보관한다.
   - 복원/재개(`applyBootstrap`, 저장소 재개, 프로젝트 열기) 시 `deserializePreviewSpeedState(saved)`로 복원하고
     `speed`, `positionFrames`, `pitchPreserved`, `isPlaying`을 그대로 되살린다.
   - 저장 값이 없으면 `createPreviewSpeedState({ speed: 1, ... })` 기본값(1×, 피치 유지)을 쓴다.
   - 알 수 없는 버전은 `PreviewSpeedError.code === 'UNSUPPORTED_VERSION'`으로 구분해 1× 폴백 여부를 호스트가 결정한다.

5. **렌더/MP4 출력 무영향 경계 (`src/lib/editor/u08Export.ts`, 렌더 플랜 경로)**
   - `PREVIEW_SPEED_RENDER_BOUNDARY`가 `scope: 'preview'`, `affectsRenderOutput: false`,
     `renderSpeedSource: 'clip-speed-and-timeline'`를 명시한다.
   - 렌더 인계가 필요하면 `createRenderHandoff(state)`를 쓰고, 이 객체에는 미리보기 `speed`/`pitchPreserved`가
     포함되지 않는다. 따라서 미리보기 속도만 다른 두 상태는 동일한 렌더 인계를 만든다.
   - 클립 속도·타임라인 길이·오디오 믹스는 기존 렌더 플랜이 계속 소유하며, 미리보기 속도는 MP4 출력과
     프로젝트 타임라인 길이를 바꾸지 않는다.

## 공개 API 요약

- 상수/오류: `PREVIEW_SPEED_ERROR_CODES`, `PreviewSpeedError`, `isPreviewSpeedError`,
  `PREVIEW_SPEED_STEPS`, `PREVIEW_SPEED_DEFAULT`, `PREVIEW_SPEED_SCHEMA_VERSION`, `PREVIEW_SPEED_STATE_VERSION`
- 속도: `isPreviewSpeed`, `normalizeSpeed`, `formatSpeedLabel`, `isDefaultPreviewSpeed`,
  `speedToPlaybackRate`, `normalizeCycleDirection`, `speedIndex`, `cycleSpeed`
- 상태: `createPreviewSpeedState`, `validatePreviewSpeedState`, `setPreviewSpeed`, `cyclePreviewSpeed`,
  `changePreviewSpeed`, `setPreviewPitchPreserved`, `setPreviewPlaying`, `seekPreviewPosition`,
  `handlePreviewSpeedShortcut`, `getPreviewSpeedUiModel`, `serializePreviewSpeedState`, `deserializePreviewSpeedState`
- 렌더 경계: `PREVIEW_SPEED_RENDER_BOUNDARY`, `isPreviewSpeedRenderAffecting`, `createRenderHandoff`
- 플랫폼 경계: `PLATFORM_DEV_BASELINE`, `MAC_ONLY_FEATURES`, `PLATFORM_PROFILES`, `PLATFORM_BOUNDARY`,
  `getPlatformProfile`, `listMacOnlyFeatures`, `resolveSpeedShortcut`, `createSpeedKeyResolver`

## 상태 계약

```js
{
  version: 1,
  speed: 1,                 // 0.5 | 1 | 1.5 | 2
  positionFrames: 0,        // 0..timelineFrames
  timelineFrames: 300,      // 정수 >= 1
  fps: 30,                  // 유한수 > 0
  isPlaying: false,
  pitchPreserved: true,
}
```

모든 상태·중첩 객체는 동결(frozen)되어 있으며 전이는 새 상태를 반환한다. 원본 state는 변경되지 않는다.
잘못된 입력은 `PreviewSpeedError`(`code` 분기)를 던진다.

## 플랫폼 원칙

- 개발 기준은 macOS이며 `platform.mjs`에 플랫폼 의존 정보를 모아 두었다.
- `MAC_ONLY_FEATURES`/`listMacOnlyFeatures()`에 맥 전용 표시·기본값을 목록화했다
  (기본 단축키 `-`/`=`/`0`, `⌘` 수정자 우선순위, POSIX `/` 경로 구분자, 호스트 소유 인코더).
- 경로·인코더·단축키 차이는 `PLATFORM_BOUNDARY`와 교체 가능한 `PLATFORM_PROFILES`/`createSpeedKeyResolver` 뒤에 있다.
  다른 OS 지원 시 `platform.mjs`에 프로필만 추가하면 상태 모델은 수정하지 않는다.
- Windows·Linux 빌드/테스트는 이번 범위에서 수행하지 않았다.

## export 이름 충돌 확인

- `index.mjs` 공개 export 38개는 서로 중복이 없으며 테스트에서 유일성과 개수를 검증한다.
- 본체 `src` 전체의 `export function|const|class|type|interface|enum` 492개 이름과 대조해 38개 공개 이름 모두
  충돌이 없음을 확인했다. 특히 `SCHEMA_VERSION`, `SPEED_STEPS`, `formatSpeedLabel`, `speedLabel`,
  `createRenderHandoff`, `PLATFORM_*` 계열은 본체에 동일 이름이 없거나 `PREVIEW_SPEED_*` 접두사로 구분된다.

## 주의점

- 미리보기 속도는 모니터링 전용이며 렌더/MP4 출력·타임라인 길이·클립 속도에 영향을 주지 않는다.
- 속도 변경은 `positionFrames`를 유지한다. 재생 중 속도 변경 시 호스트는 현재 `positionFrames`를 `start_frame`으로
  넘겨 새 `rate`로 재생을 이어가면 된다.
- 피치 유지 여부는 표시/미리보기 모니터 옵션이다. 렌더 오디오 피치 정책은 기존 클립 속도·렌더 플랜이 소유한다.
- 비밀·인증·결제·개인정보·외부 네트워크·실제 미디어 파일을 사용하지 않는 합성 상태 모델이다.

## 테스트 결과

- 실행 명령: `node --test`
- 결과: **12 tests / 12 pass / 0 fail** (Node v26.8.1, 외부 의존성 없음)
- 커버 범위: 4단계 속도 사다리·정규화·라벨, 순환 랩어라운드, 상태 생성/검증/동결, 속도 변경 시 재생 위치·
  피치 유지 표시, 피치 토글 UI 모델, 시크 클램프·재생 상태, 단축키 순환/초기화/수정자 우선순위,
  플랫폼 경계·프로필 교체, 직렬화 왕복(속도 유지), 렌더 무영향 경계·인계 동일성, 배럴 export 유일성.
