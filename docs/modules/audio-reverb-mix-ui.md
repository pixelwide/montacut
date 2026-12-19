# INTEGRATION — audio-reverb-mix-ui.mjs

DOM 의존 없는 순수 ES 모듈. 본체에서는 UI 상태 ↔ 파라미터 변환과 오디오 노드 계수 계산에만 사용한다.

## 연결 지점

- **UI 상태 초기값**: `DEFAULT_PARAMS` 또는 `applyPreset(DEFAULT_PRESET)`
- **프리셋 버튼(룸/홀/플레이트)**: `applyPreset(name)` → 결과를 UI 상태에 반영 (미지 이름은 `room` 폴백)
- **슬라이더/입력 변경**: `normalizeParams(partial)`로 클램프 후 상태 저장, `validateParams(input)`로 필드별 오류 표시
- **오디오 엔진 반영**: `computeReverb(params, { sampleRate })` 결과 사용
  - `decayCoefficient` (샘플당 지수 감쇠, RT60 = decayTime)
  - `preDelaySamples`, `roomDelaySamples`
  - `dryGain`, `wetGain` (equal-power, dry² + wet² = 1)
- **저장/복원**: `serializeParams(params)` / `deserializeParams(raw)` (버전 `SERIALIZATION_VERSION = 1`, 깨진 JSON은 기본값)

## API 요약

| 함수 | 반환 |
| --- | --- |
| `normalizeParams(input)` | 4개 파라미터 정규화 객체 (범위 클램프, 기본값 채움) |
| `validateParams(input)` | `{ valid, errors, value }` |
| `getPreset(name)` / `applyPreset(name, overrides)` | 프리셋 복사본 / `{ preset, ...params }` |
| `isValidPreset(name)` | boolean |
| `computeReverb(params, options)` | `{ params, sampleRate, preDelaySamples, roomDelaySamples, decaySamples, decayCoefficient, decayDbPerSecond, dryGain, wetGain }` |
| `serializeParams` / `deserializeParams` | JSON 문자열 / 정규화 객체 |

## 통합 시 주의점

- 파라미터 단위: `decayTime`은 초(0.1~10), `preDelayMs`는 ms(0~200), `roomSize`·`mix`는 0~1 정규화 값.
- `computeReverb`의 `sampleRate`는 8000~192000으로 클램프되며 기본값 48000. 실제 AudioContext `sampleRate`를 넘길 것.
- 믹스는 선형(1-mix/mix)이 아니라 equal-power 법칙이므로 UI 퍼센트 표시와 게인 값이 1:1 선형이 아님.
- 모든 함수는 입력을 변경하지 않음. `PRESETS`/`PARAM_RANGES`/`DEFAULT_PARAMS`는 동결(frozen).
- `deserializeParams`는 예외를 던지지 않고 기본값으로 복구하므로 저장 데이터 로드 경로에서 별도 try/catch 불필요.
