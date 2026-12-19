# INTEGRATION — 몬타컷 색보정 패널 UI 순수 모듈

본체(`~/montacut-publish`)는 읽기만 했고 수정·커밋하지 않았다.
이 폴더(`~/cb-work/monta-color-panel-ui-prep`)의 순수 모듈과 테스트만 준비했다.

## 산출물

- `color-panel-ui.mjs` — DOM 의존 없는 순수 ESM 모듈 (외부 의존성 없음, Node >= 20)
- `color-panel-ui.test.mjs` — `node --test color-panel-ui.test.mjs` 단위 테스트 **67건 전수 통과**
- `INTEGRATION.md` — 이 문서

## 본체 연결 지점

1. **파일 배치**
   - `color-panel-ui.mjs` → 본체 모듈 디렉터리(예: `scripts/color/` 또는 UI 상태 모듈 옆)
   - `color-panel-ui.test.mjs` → 같은 상대 경로(`./color-panel-ui.mjs`)를 유지해 배치
2. **패널 상태 소스**
   - `createPanelState({ scope, clipId, global, clips, presets, activePresetId })` 로 초기화하고
     반환된 `state` 를 호스트 스토어에 보관(JSON 직렬화 가능, 모든 함수 불변).
   - `state = { scope, clipId, global, clips, presets, activePresetId }`
     - `scope: 'clip' | 'global'` — 편집 대상 구분. `selectClip(state, clipId)` / `selectScope(state, 'global')`
     - `clips[clipId]` — 클립별 파라미터, `global` — 전체 파라미터
     - `resolveEffectiveParams(state, clipId)` — 클립 값 우선, 없으면 `global` 사용
   - UI 반영 시 반환된 `state` 로 교체. `ok=false` 면 `reason` 코드(`no-clip-selected`, `invalid-value`,
     `out-of-range`, `unknown-param` 등)를 그대로 표시/무시하면 된다.
3. **슬라이더 ↔ 수치 입력**
   - 슬라이더 렌더: `valueToSlider(key, value).position` (0~1, 값은 클램프)
   - 드래그/슬라이더 변경: `applySliderPosition(state, key, position, { fine })` → `{ state, value, position }`
   - 수치 입력: `applyNumericInput(state, key, text)` → `{ state, value, position, clamped }`
   - 표시 문자열: `formatParamValue(key, value)` (예: `+0.15`, `-100`, `0`)
   - 미세 조정: `getStep(key, { fine, coarse })` / `nudgeValue(key, value, { direction, steps, fine, coarse })`
   - 더블클릭: `planDoubleClickReset(key)` → `target:'param'` 이면 `resetParam`, `target:'all'` 이면 `resetAll`
   - 키보드: `planKeyboardParam(key, value, event)` — Arrow ±기본, Shift+Arrow ±10배, Alt+Arrow 미세,
     PageUp/Down ±10배, Home/End 최소/최대, Alt+0 기본값 리셋. `handled=false` 면 브라우저 기본 동작에 맡김.
4. **프리셋**
   - 목록: `state.presets` (`BUILTIN_PRESETS` 7종 + 사용자 프리셋). 표시는 `preset.name`.
   - 적용: `applyPreset(state, idOrName)` (id 또는 이름, 대소문자 무시)
   - 저장: `validatePresetName(name)` / `isPresetNameAvailable(state, name)` / `savePreset(state, name, { overwrite })`
     - 이름: 앞뒤 공백 제거 후 1~24자, 제어문자와 `/ \ : * ? " < > |` 금지
     - 중복(대소문자 무시)은 `overwrite:false` 에서 `duplicate-name` 거부, `overwrite:true` 면 기존 항목 갱신
     - 사용자 프리셋 id 는 `custom-N` (비어 있는 최소 번호)
   - 초기화: `resetAll(state)`, `resetParam(state, key)`, `resetParams(state, keys, { to: 'default' | 'preset' })`,
     `resetToActivePreset(state)`
   - 수정됨 표시: `isModified(state)` 또는 `diffStateFromActivePreset(state)`
     - 활성 프리셋이 있으면 그 프리셋과, 없으면 기본값과 비교해 `modified`, `changedKeys`, `diffs[]` 반환
     - 특정 프리셋과의 차이는 `diffFromPreset(params, presetOrParams)`
5. **전/후 비교·바이패스**
   - 상태: `createCompareState({ mode, splitPosition, bypassed })` — `mode: 'off' | 'split' | 'before'`
   - 모드 토글: `toggleCompareMode(state)` (off → split → before → off), 직접 지정은 `setCompareMode`
   - 분할 위치: `setSplitPosition(state, 0~1)` — 범위 밖/비숫자는 `ok:false` 로 거부하고 상태 유지.
     검증만 필요하면 `validateSplitPosition`, 클램프는 `clampSplitPosition`.
   - 바이패스: `toggleBypass(state)` / `setBypass(state, bool)`
   - 표시/렌더 판정: `resolveCompareView(state)` → `{ label, showOriginal, showGraded, showSplit, showDivider,
     originalRatio, gradedRatio, applyRender, effectiveMode }`
     - 바이패스가 최우선: 라벨 `바이패스(원본)`, 원본만 표시, `applyRender:false`
     - `before`: 라벨 `보정 전`, 원본만 표시(렌더는 적용)
     - `split`: 라벨 `전/후 비교`, `originalRatio = splitPosition`, `gradedRatio = 1 - splitPosition`
     - `off`: 라벨 `보정 후`, 보정본만 표시
6. **렌더/AI·API**
   - `resolveRenderPlan(panelState, compareState, clipId)` → `{ applyGrading, isNeutral, source, params, compare, label }`
     - 바이패스 또는 중립 파라미터면 `applyGrading:false` 이고 `params` 는 기본값(중립)
   - AI/API 는 동일 함수에 JSON state/plan 을 그대로 전달하고 반환 `state` 를 저장하면 UI 와 같은 동작을 한다.

## 공개 API 요약

| 영역 | 함수/상수 |
| --- | --- |
| 파라미터 | `PARAM_KEYS`, `PARAM_LABELS`, `PARAM_SPECS`, `PARAM_RANGES`, `PARAM_DEFAULTS`, `defaultParams`, `isParamKey`, `validateParam`, `clampParam`, `normalizeParams`, `isNeutralParams`, `REASONS` |
| 패널/범위 | `SCOPES`, `createPanelState`, `getCurrentParams`, `selectScope`, `selectClip`, `setParam`, `setParams`, `applyCurrentToGlobal`, `applyCurrentToAllClips`, `resolveEffectiveParams` |
| 프리셋 | `BUILTIN_PRESETS`, `MAX_PRESET_NAME_LENGTH`, `validatePresetName`, `getPreset`, `isPresetNameAvailable`, `applyPreset`, `savePreset`, `resetAll`, `resetParam`, `resetParams`, `resetToActivePreset`, `diffParams`, `diffFromPreset`, `diffStateFromActivePreset`, `isModified` |
| 슬라이더/입력 | `valueToSlider`, `getStep`, `sliderToValue`, `nudgeValue`, `formatParamValue`, `parseNumericInput`, `applyNumericInput`, `applySliderPosition`, `planDoubleClickReset`, `planKeyboardParam` |
| 비교/바이패스 | `COMPARE_MODES`, `COMPARE_LABELS`, `validateSplitPosition`, `clampSplitPosition`, `createCompareState`, `setCompareMode`, `toggleCompareMode`, `setSplitPosition`, `setBypass`, `toggleBypass`, `resolveCompareView`, `resolveRenderPlan` |

## 통합 시 주의점

- 모든 함수는 불변이다. 반환된 `state` 를 반드시 스토어에 반영해야 하며, 원본 `state` 는 바뀌지 않는다.
- 허용 범위는 양 끝 포함이다. 기본 `mode:'clamp'` 는 범위 밖을 경계로 클램프(`clamped:true`),
  `{ mode:'reject' }` 는 `ok:false, reason:'out-of-range'` 로 거부한다. 비숫자/비유한 값은 항상 거부.
- 값은 소수 둘째 자리, 슬라이더 위치/분할 위치는 소수 넷째 자리로 반올림된다.
- `scope:'clip'` 인데 `clipId` 가 없으면 편집 함수는 `no-clip-selected` 를 반환한다. 먼저 `selectClip` 할 것.
- 사용자 프리셋은 `state.presets` 에 들어가므로 프로젝트 저장/복원 시 `presets` 배열도 함께 보존해야 한다.
- `savePreset(..., { overwrite:true })` 는 내장 프리셋과 같은 이름도 덮어쓸 수 있고 `builtin` 플래그와 id 는 유지된다.
- `resolveRenderPlan` 의 `applyGrading` 은 "바이패스 아님 && 중립 아님" 일 때만 `true` 다.
  중립 여부만 따로 보려면 `isNeutral` 을 사용할 것.
- `resolveCompareView` 의 `applyRender` 는 바이패스 여부만 반영한다(`before` 모드에서도 렌더는 적용).
- 키보드 처리에서 Alt 가 Shift 보다 우선한다(둘 다 눌리면 미세 조정).
- 테스트 실행: `node --test color-panel-ui.test.mjs` (Node v26.8.1 기준, 외부 의존성 없음).
