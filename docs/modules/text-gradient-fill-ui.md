# text-gradient-fill-ui 연결 지점

DOM/런타임 의존 없는 순수 ES 모듈(`text-gradient-fill-ui.mjs`). 본체에서는 아래 지점만 연결한다.

## 연결 지점
- **텍스트 채우기 옵션 모델**: 텍스트 레이어의 `fill.gradient` 값을 이 모듈의 직렬화 JSON(`{version:1, angle, stops}`)으로 저장.
- **캔버스/렌더러**: `createGradientFill(config).sample(t)`로 위치별 RGBA를 얻어 픽셀/스톱 렌더링. `toCSS()`는 미리보기·CSS 폴백용.
- **UI 편집기**: 스톱 추가/삭제/드래그 시 `normalizeStops`로 검증·정렬, 각도 슬라이더는 `normalizeAngle`.
- **AI 레시피 실행**: `applyRecipe({ preset?, angle?, stops? })` 또는 `deserializeGradientFill(json)`.
- **프리셋 목록**: `listPresets()`, `PRESETS`.

## 공개 API
- `normalizeAngle(angle)` → 0..360
- `normalizeStops(stops)` → 정렬·중복 병합된 스톱 배열(2~5개, offset 0..1)
- `sampleAt(stops, t)` → `{r,g,b,a}` (t는 0..1로 클램프)
- `createGradientFill({ preset?, angle?, stops? })` → `{version, angle, stops, sample(t), toCSS(), toJSON()}`
- `applyRecipe(recipe)` → 위와 동일 (허용 키: preset/angle/stops)
- `serializeGradientFill(config)` / `deserializeGradientFill(json)`
- `parseColor` / `formatColor`, `GradientFillError {code}`

## 주의점
- 색상 입력: hex(`#rgb/#rgba/#rrggbb/#rrggbbaa`), `transparent`, `{r,g,b,a}`. CSS `rgb()` 문자열은 미지원.
- 잘못된 입력은 `GradientFillError`의 `code`로 구분 (`INVALID_COLOR`, `INVALID_OFFSET`, `INVALID_STOP_COUNT`, `UNKNOWN_PRESET` 등).
- 중복 offset은 정렬 후 **마지막 값이 승리**한다.
- 첫/마지막 스톱이 0/1이 아니어도 범위 밖 t는 가장 가까운 스톱 색으로 클램프된다.
- 보간은 sRGB 채널별 선형, RGB는 정수 반올림, alpha는 소수 3자리 반올림.
- 직렬화는 `version: 1` 고정. 버전 불일치는 `UNSUPPORTED_VERSION`으로 거부.
