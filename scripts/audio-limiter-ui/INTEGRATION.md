# INTEGRATION

Pure module, no DOM dependency. Import from `./audio-limiter-ui.mjs`.

## 본체 연결 지점

1. **UI 초기화**: `applyPreset(name)` 또는 `deserializeSettings(saved)`로 초기 상태를 만든다. 반환값은 항상 새 객체이며 범위 클램프·폴백이 끝난 상태다.
2. **슬라이더/입력 변경**: 원시 값을 `normalizeSettings({ ceilingDb, releaseMs, inputGainDb })`에 넣어 상태에 저장한다. `validateSettings(raw)`로 범위 밖/비숫자 필드를 UI 경고에 쓸 수 있다.
3. **프리셋 버튼**: `listPresets()`로 목록을 만들고 `applyPreset(name)` 결과를 상태에 덮어쓴다. 잘못된 이름은 `broadcast`로 폴백된다.
4. **미터/미리보기**: 입력 피크(dBFS)마다 `estimateLimiter(inputPeakDb, settings)`를 호출해 `outputPeakDb`, `gainReductionDb`를 표시한다. `gainReductionDb`는 0 이상이며 실링 초과분만 반영한다.
5. **저장/복원**: `serializeSettings(settings)` → 문자열 저장, `deserializeSettings(json)` → 정규화된 설정. 손상된 JSON은 기본값으로 폴백된다.
6. **AI/레시피 지시**: `{ preset: 'youtube' }`는 `applyPreset('youtube')`, `{ ceilingDb: -2, inputGainDb: 3 }`는 `normalizeSettings(...)`로 그대로 적용 가능하다.

## API 요약

- 상수: `LIMITER_LIMITS`, `LIMITER_FIELDS`, `LIMITER_PRESETS`, `DEFAULT_LIMITER_PRESET`, `DEFAULT_LIMITER_SETTINGS`
- 설정: `normalizeSettings(input)`, `validateSettings(input)`, `listPresets()`, `isPresetName(name)`, `applyPreset(name)`, `getPreset(name)`
- 계산: `estimateLimiter(inputPeakDb, settings)` → `{ inputPeakDb, effectivePeakDb, ceilingDb, outputPeakDb, gainReductionDb }`
- 직렬화: `serializeSettings(settings)`, `deserializeSettings(json)`

## 주의점

- 범위: 실링 `-12..0 dB`, 릴리즈 `10..1000 ms`, 입력 게인 `-24..24 dB`.
- 비숫자 필드는 필드별 기본값(실링 `-1`, 릴리즈 `200`, 게인 `0`)으로 폴백된다. 숫자 문자열은 숫자로 변환된다.
- `estimateLimiter`의 비숫자 입력 피크는 `0 dBFS`로 간주하고, `-Infinity`(무음)는 그대로 유지한다.
- 게인 리덕션은 추정치이며 어택/룩어헤드·샘플레이트 의존 처리는 포함하지 않는다. 실제 오디오 노드 연결 시 이 모듈은 파라미터/표시 계산용으로만 쓴다.
- 모듈은 상태를 저장하지 않으므로 UI 쪽에서 정규화된 설정 객체를 단일 소스로 보관한다.
