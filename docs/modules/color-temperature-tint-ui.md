# color-temperature-tint-ui 통합 메모

`color-temperature-tint-ui.mjs`는 DOM·Canvas·ffmpeg 의존 없는 순수 ESM 모듈이다.
모든 함수는 입력을 변형하지 않고 새 객체/배열을 반환하며, 상태는 JSON 직렬화 가능하다.

## 본체 연결 지점

| 영역 | API | 용도 |
| --- | --- | --- |
| 상수 | `MIN_KELVIN`/`MAX_KELVIN`(2000~12000), `MIN_TINT`/`MAX_TINT`(-100~100), `DEFAULT_STATE` | UI 슬라이더 범위·기본값 |
| 프리셋 | `PRESETS`, `PRESET_NAMES`, `applyPreset(state, name)` | tungsten/fluorescent/daylight/shade. 잘못된 이름은 `RangeError` |
| 상태 생성 | `createState(input?)` | 부분 입력 정규화, 범위 밖은 클램프, 프리셋과 값이 다르면 `preset='custom'` |
| 수동 조정 | `setTemperature(state, k)`, `setTint(state, t)` | 값 클램프 후 `preset='custom'`으로 전환 |
| 정규화 | `normalizeKelvin(v)`, `normalizeTint(v)` | 유한수 검증(`TypeError`) + 범위 클램프 |
| 게인 산출 | `computeGains(state)` | `{r,g,b}`. 6500K·틴트0 = 정확히 `{1,1,1}` |
| 픽셀 적용 | `applyGainsToPixel([r,g,b], gains)`, `applyGainsToPixels(pixels, gains, {channels?})` | 곱셈 후 0~255 클램프·반올림. RGBA는 `{channels:4}`로 알파 보존 |
| 레시피 | `applyWhiteBalance(pixels, state, options?)` | 상태→게인→픽셀 적용 한 번에. AI/자동화 지시용 |
| 저장/복원 | `serializeState(state)` / `deserializeState(json)` | `{version:1, state}` JSON 문자열 왕복 |

## AI/레시피 지시 예시

- "텅스텐 프리셋 적용": `applyPreset(state, 'tungsten')`
- "5000K, 틴트 -15로 보정": `setTint(setTemperature(state, 5000), -15)`
- "현재 상태를 이미지 픽셀 배열에 적용": `applyWhiteBalance(pixels, state)`
- "저장 후 복원": `deserializeState(serializeState(state))`

## 주의점

- 게인은 6500K 기준 근사치(색온도 지수 0.35, 틴트 선형 보정)이며 색공간 변환·컬러매니지먼트가 아니다.
  프리셋 값은 `PRESETS`에 모여 있으므로 본체 색보정 정책에 맞게 조정 가능하다.
- 픽셀 입력은 0~255 스케일 RGB/RGBA 배열·타입배열을 가정한다. 출력은 반올림·클램프된 같은 길이의 새 배열이며,
  `Uint8ClampedArray` 입력은 같은 타입으로 반환된다. `channels`는 기본 3, 4만 허용한다.
- `createState`·`applyPreset`·`setTemperature`·`setTint`·`computeGains`는 알 수 없는 프리셋 이름에 `RangeError`,
  비유한 숫자에 `TypeError`를 던진다. `deserializeState`만 알 수 없는 프리셋을 `'custom'`으로 보정하고
  범위 밖 수치는 클램프한다(저장 데이터 복원 호환용).
- 본체에서는 클립/시퀀스 상태에 `colorTemperatureTint` 같은 별도 키로 보관하고, 렌더 파이프라인에서는
  `computeGains` 결과를 RGB 게인 단계에 전달하거나 `applyGainsToPixels`를 프리뷰 버퍼에 적용한다.
- 본체 `main`은 수정하지 않았으며, 복사 시 `.mjs`와 `.test.mjs`의 상대 위치를 유지해야 테스트가 돈다.
