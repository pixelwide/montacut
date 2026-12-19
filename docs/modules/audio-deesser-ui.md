# 통합 지점 (audio-deesser-ui.mjs)

DOM·오디오 노드에 의존하지 않는 ESM 순수 모듈. 본체에서는 UI 상태와 오디오 처리 루프 사이의 어댑터로만 연결한다.

## API

- `PARAM_LIMITS`, `PRESETS`, `PARAM_KEYS`, `SAMPLE_RATE_LIMITS`, `FULL_REDUCTION_OVER_DB`
- `normalizeParams(input, base?)` → 5개 파라미터 정규화(클램프/기본값)
- `validateParams(input)` → `{ ok, errors[] }` (원본 값 검증, 정규화 안 함)
- `listPresets()`, `applyPreset(name, base?)` → 정규화된 파라미터, 미지의 이름은 `RangeError`
- `serializeParams(params)` / `deserializeParams(json)` → JSON 왕복, 잘못된 입력은 `TypeError`
- `computeTargetReductionDb(levelDb, params)` → 목표 게인 리덕션(dB)
- `smoothingCoefficient(timeMs, sampleRate)` → 원폴 계수(0..1)
- `createDeesserState(params, sampleRate?)` → `{ params, sampleRate, reductionDb }`
- `processLevel(state, levelDb)` → `{ reductionDb, targetDb, state }` (상태 불변)
- `processBlock(state, levels)` → `{ reductionDb: Float64Array, state }`

## 본체 연결 지점

1. **UI/프리셋**: 슬라이더 입력은 `normalizeParams`, 저장·복원은 `serializeParams`/`deserializeParams`, 프리셋 버튼은 `applyPreset`에 매핑. `validateParams`는 저장 전 검증에 사용.
2. **오디오 루프**: 디에서 대역 레벨(dBFS)을 `processBlock` 또는 `processLevel`에 전달하고, 반환된 `reductionDb`(dB)를 해당 대역 게인에 적용. 상태 객체를 다음 블록으로 넘겨 스무딩 연속성 유지.
3. **샘플레이트**: 실제 컨텍스트 sampleRate를 `createDeesserState`에 전달(미전달 시 48000, 8000~192000 클램프).
4. **파라미터 변경**: 처리 중 파라미터가 바뀌면 `createDeesserState(newParams, sampleRate)`로 새 상태를 만들거나, 기존 상태의 `params`만 교체할 때는 현재 `reductionDb`를 0..새 reductionDb로 클램프해 전달.

## 주의점

- 목표 리덕션은 임계값 초과분 20 dB에서 최대 감쇠에 도달하는 선형 비례이며, 결과는 항상 `0..reductionDb`로 클램프된다.
- `levelDb`가 `NaN`이면 무감쇠(0)로 처리된다.
- `applyPreset`의 미지의 이름은 예외를 던지므로 UI에서 `listPresets()`로 사전 검증하거나 try/catch로 처리한다.
- 모든 처리 함수는 상태를 변경하지 않는다. 반환된 `state`를 반드시 이어서 사용해야 한다.
