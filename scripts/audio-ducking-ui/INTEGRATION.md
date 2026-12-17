# 오디오 덕킹 UI 모듈 통합 가이드

순수 ES 모듈(DOM·WebAudio·파일 I/O 없음). 시간 단위: 구간/구간 목록/클립 길이는 **초**, 어택/릴리스 페이드 설정은 **밀리초**.

## 파일

- `audio-ducking-ui.mjs` — 설정 모델, 구간/게인 연산, 프리셋, 상태 전이, 레시피
- `audio-ducking-ui.test.mjs` — `node --test audio-ducking-ui.test.mjs` (32개)
- `INTEGRATION.md` — 본 문서

## 본체 연결 지점

| 본체 영역 | 연결할 API | 비고 |
| --- | --- | --- |
| 덕킹 설정 패널(대상/음성 트랙, dB, 페이드, 임계값) | `normalizeSettings`, `LIMITS`, `DEFAULTS` | 입력값은 항상 `normalizeSettings` 통과 후 상태에 반영 |
| 설정 편집 → 미리보기 → 저장/취소 | `createDuckingState`, `changeSettings`, `commitPreview`, `cancelPreview`, `activeSettings` | `preview`가 있으면 미리보기, `commit` 시 확정, `cancel` 시 이전 `committed` 참조 복원 |
| 타임라인 음성 구간 → 감쇠 구간 표시 | `computeDuckRegions`, `normalizeVoiceIntervals`, `computeActiveRegions` | `{ duration }`(클립 길이, 초) 전달 시 경계 클램프. 겹침/인접 구간은 자동 병합 |
| 미리보기 파형/게인 커브 | `sampleGainDb`, `sampleGainCurve` | 구간 밖 0 dB, 페이드 선형 보간. 결과는 dB |
| 실제 오디오 적용(WebAudio GainNode 등) | `computeActiveRegions` + `sampleGainCurve` 또는 `sampleGainDb` | dB → 선형 게인: `10 ** (db / 20)`. 확정된 `activeSettings` 기준으로만 렌더 |
| 프리셋 저장/불러오기/삭제 | `BUILTIN_PRESETS`, `PresetStore`, `serializePresets`, `deserializePresets` | 저장 시 `store.toJSON()` 문자열을 본체 저장소에 보관, 복원 시 `PresetStore.fromJSON()` |
| AI/API 레시피 | `applyDuckingRecipe`, `applyRecipe` | 문자열 프리셋 id 또는 `{ presetId, duckDb, attackMs, ... }`. 상태에는 `applyRecipe`로 미리보기 반영 후 확정 |
| 임계값 | `settings.thresholdDb` | 모델·프리셋에 저장만 하며, 음성 구간 검출/게이트는 오디오 엔진에서 사용 |

## API 요약

```js
// 설정
normalizeSettings(input, base?) -> Settings
defaultSettings() -> Settings
settingsEqual(a, b) -> boolean
LIMITS, DEFAULTS

// 구간/게인 (초 단위)
normalizeVoiceIntervals(intervals, { duration }?) -> [{ start, end }]
computeDuckRegions(voiceIntervals, settings, { duration }?) -> [{ start, end, fadeInEnd, fadeOutStart, duckDb }]
sampleGainDb(time, regions) -> dB
sampleGainCurve(regions, times) -> dB[]

// 프리셋
BUILTIN_PRESETS // podcast, vlog, shorts
new PresetStore(presets?)
store.list() / get(id) / save(preset) / delete(id) / apply(id, currentSettings) / toJSON()
PresetStore.fromJSON(input)
serializePresets(presets) / deserializePresets(input)

// 상태
createDuckingState(settings?) -> { committed, preview }
activeSettings(state) -> Settings
changeSettings(state, patch) -> state // 변경 없으면 동일 객체
commitPreview(state) / cancelPreview(state) -> state // 대상 없으면 동일 객체
applyPreset(state, preset) / applyPresetById(state, store, id) / applyRecipe(state, recipe, presets?)
computeActiveRegions(state, voiceIntervals, { duration }?) -> regions

// 레시피(상태 없이 설정만 계산)
applyDuckingRecipe(baseSettings, recipe, presets?) -> Settings
```

## 통합 시 주의점

1. **단위 혼동 금지**: 구간·클립 길이는 초, `attackMs`/`releaseMs`는 ms.
2. **상태 불변성**: `changeSettings`는 새 상태 객체를 반환하며, 변화가 없으면 같은 객체를 반환하므로 React/Svelte 등에서 참조 비교로 리렌더를 생략할 수 있다.
3. **미리보기 중 렌더**: `activeSettings(state)` 또는 `computeActiveRegions(state, ...)`를 사용해야 미리보기 값이 반영된다. 확정/취소 후에는 `commitPreview`/`cancelPreview` 결과 상태로 다시 렌더.
4. **프리셋 트랙 ID**: 프리셋에 `targetTrackId`/`voiceTrackId`가 없으면 적용 시 현재 트랙 지정을 유지한다. 트랙까지 저장하려면 프리셋 `settings`에 포함.
5. **잘못된 입력**: `normalizeSettings`는 NaN/범위 밖/타입 오류를 기본값·경계값으로 보정하고, `deserializePresets`는 잘못된 JSON/배열에 `[]`를 반환한다. `PresetStore.fromJSON`은 잘못된 입력이면 기본 프리셋으로 폴백하지만, 유효한 빈 목록(`{presets:[]}`)은 빈 상태를 유지한다.
6. **짧은 구간 페이드**: 어택+릴리스 합이 구간 길이보다 길면 비율을 유지한 채 구간 안으로 축소되며, 클립 경계(`duration`) 밖으로 페이드가 나가지 않는다.
7. **적용 시점**: 실제 오디오 처리/파형 렌더는 `commitPreview` 이후 `committed` 기준으로 수행하고, 미리보기 중에는 가벼운 커브 샘플링만 사용한다.
