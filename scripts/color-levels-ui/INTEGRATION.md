# color-levels-ui 통합 메모

DOM 의존 없는 순수 ESM 모듈(`color-levels-ui.mjs`). UI 슬라이더, API 요청, 레시피 실행기가 동일한 설정 객체를 공유한다.

## 설정 객체

```js
{ black: 0..255, white: 0..255, gamma: 0.1..3, saturation: -100..100, contrast: -100..100 }
```

- `black < white` 순서는 `normalizeSettings`가 자동 보정한다.
- 기본값은 `DEFAULTS` (`black:0, white:255, gamma:1, saturation:0, contrast:0`).

## 공개 API

| 함수 | 용도 |
| --- | --- |
| `normalizeSettings(input)` | 범위 클램프 + 순서 보정된 설정 반환 |
| `validateSettings(input)` | `{ ok, errors }` 검증 결과 (엄격 모드) |
| `listPresets()` / `applyPreset(name, overrides?)` | 프리셋 목록/적용, 잘못된 이름은 `RangeError` |
| `isIdentity(settings)` | 항등 설정 여부 |
| `transformPixel(r, g, b, settings)` | 픽셀 1개 변환 → `[r, g, b]` |
| `transformPixels(flatRgb, settings)` | RGB 평면 배열 변환 (항등이면 입력 그대로 반환) |
| `serializeSettings` / `deserializeSettings` | `{ version: 1, ... }` JSON 왕복 |

## 파이프라인 순서

`levels(black/white) → gamma → contrast → saturation → clamp(0..255, round)`

- 감마는 `pow(v/255, 1/gamma)` (gamma > 1 밝아짐).
- 대비는 128 중심, `factor = 1 + contrast/100`.
- 채도는 Rec.709 luma 기준, `factor = 1 + saturation/100` (-100이면 흑백).
- 항등 설정이면 원본 픽셀 값을 그대로 유지한다.

## 본체 연결 지점

1. **UI 패널**: 슬라이더/프리셋 버튼 값을 설정 객체로 만들어 `normalizeSettings`/`applyPreset`에 전달, 미리보기는 `transformPixels` 결과를 캔버스에 반영.
2. **API/레시피 계층**: JSON으로 받은 설정을 `deserializeSettings`로 복원하고 `validateSettings`로 거부 여부 결정.
3. **저장/전달**: `serializeSettings` 결과를 프로젝트 설정이나 작업 큐에 저장.

## 주의점

- `validateSettings`는 5개 키가 모두 있고 `black`/`white`가 정수여야 통과한다. 부분 설정은 `normalizeSettings`로 먼저 보완할 것.
- `deserializeSettings`는 알 수 없는 키를 무시하고 범위 밖 값은 클램프한다.
- `transformPixels`는 입력 길이가 3의 배수라고 가정한다.
- 알파 채널은 다루지 않으므로 RGBA 버퍼는 RGB 부분만 넘기거나 별도로 알파를 보존해야 한다.
