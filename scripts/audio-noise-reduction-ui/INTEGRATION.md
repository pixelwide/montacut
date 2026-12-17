# INTEGRATION — audio-noise-reduction-ui

DOM·런타임 의존 없는 순수 ESM 모듈. UI 상태, API 핸들러, AI 레시피 어디서든 동일하게 사용한다.

## 연결 지점

- **UI 패널 상태**: `normalizeSettings(uiState)`로 슬라이더/입력값을 정규화하고, 슬라이더 범위는 `LIMITS`에서 그대로 가져온다.
- **프리셋 버튼(약/중/강)**: `applyPreset(name, overrides)` → 결과를 상태에 저장.
- **예상 감쇠 미리보기**: `estimateAttenuation({ inputLevelDb, frequencyHz, settings })`의 `effectiveAttenuationDb`, `outputLevelDb`, `band`를 표시.
- **저장/불러오기**: `serializeSettings` / `deserializeSettings` (JSON 문자열).
- **AI/API 레시피**: `resolveRecipe({ preset, ...overrides })` 또는 `resolveRecipe({ strength, voicePreservation, attackMs, releaseMs, bands, edges })`.
- **대역 경계 설정 화면**: `validateBandEdges(edges)`의 `{ valid, errors }`로 오류 표시, `bandForFrequency(hz, edges)`로 주파수→대역 표시.

## API 요약

| 함수 | 반환 |
| --- | --- |
| `normalizeSettings(input, base?)` | 정규화된 설정 객체 (범위 밖 클램프, 비숫자 폴백) |
| `applyPreset(name, overrides?)` | 프리셋 적용 설정 (잘못된 이름 → `medium`) |
| `resolveRecipe(recipe)` | `{ preset?, ...overrides }` 해석 |
| `validateBandEdges(edges)` | `{ valid, errors, edges }` |
| `bandForFrequency(hz, edges?)` | `'low' \| 'mid' \| 'high'` |
| `estimateAttenuation({ inputLevelDb, frequencyHz, settings })` | `{ band, bandAttenuationDb, effectiveAttenuationDb, outputLevelDb, levelFactor, voiceScale, ... }` |
| `serializeSettings(settings)` / `deserializeSettings(raw)` | JSON 문자열 / 설정 객체 |
| 상수 | `LIMITS`, `BAND_IDS`, `DEFAULT_EDGES`, `PRESETS`, `DEFAULT_SETTINGS` |

## 주의점

- 설정 형태: `{ strength, voicePreservation, attackMs, releaseMs, bands: { low, mid, high }, edges: { minHz, lowMaxHz, midMaxHz, maxHz } }`.
- 대역 경계는 반열린 구간: `[minHz, lowMaxHz)` low, `[lowMaxHz, midMaxHz)` mid, `[midMaxHz, maxHz]` high.
- `bands` 값은 **감쇠량(dB, 0~24, 양수)**. 음수는 0으로 클램프된다.
- `edges`가 유효하지 않으면 기본 경계(`DEFAULT_EDGES`)로 폴백하며, `normalizeSettings`는 호출자가 준 `base`의 유효 경계를 우선 사용한다.
- `deserializeSettings`는 잘못된 JSON·비객체 입력 시 기본(medium) 설정을 반환한다.
- 모든 반환값은 새 객체이며 `PRESETS`/`DEFAULT_SETTINGS`는 동결되어 있다. 원본 설정을 직접 변형하지 않는다.
- 이 모듈은 **설정 모델과 예상치 계산만** 담당한다. 실제 오디오 DSP(노이즈 게이트/필터) 적용과 재생 엔진 연결은 본체 쪽에서 `effectiveAttenuationDb`, `attackMs`, `releaseMs`, `edges`를 소비해 처리한다.
- `estimateAttenuation`의 `inputLevelDb`는 `LIMITS.inputLevelDb`(-60~0)로 클램프되고, 비숫자면 -30 dB로 간주한다. `frequencyHz`가 비숫자면 `'mid'`로 간주한다.
