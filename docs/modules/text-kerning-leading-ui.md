# 통합 메모 (본체 연결 지점·API)

순수 ESM 모듈(`text-kerning-leading-ui.mjs`)로 DOM/프레임워크 의존이 없다. 브라우저 UI, 워커, Node 테스트, AI 레시피 실행기에서 동일하게 import한다.

## API 요약

- `RANGES`, `PRESETS`, `PRESET_ALIASES`, `METRICS`: 자간 `-0.1~0.5em`, 행간 `0.8~2.5`, 단락 간격 `0~2em`, 프리셋 `caption/title/body`(+한글 별칭 `자막/제목/본문`).
- `normalizeTypography(input)`: 누락/비숫자 값은 기본값, 범위 밖은 clamp.
- `validateTypography(input)`: `{ valid, errors: [{ field, code, message }], value }`. 에러 코드 `NOT_OBJECT`, `INVALID_NUMBER`, `OUT_OF_RANGE`.
- `resolvePresetName(name)` / `applyPreset(name, overrides)`: 잘못된 이름은 `err.code === 'UNKNOWN_PRESET'`인 `RangeError`.
- `serializeTypography(input)` / `deserializeTypography(json)`: 버전 1 JSON 왕복. 잘못된 JSON은 `INVALID_JSON`, 비객체는 `INVALID_SERIALIZED`. `{ preset, ... }` 입력도 허용.
- `measureTextLayout({ text?, charCount?, fontSize, lineCount?, paragraphCount?, typography?, maxWidth? })`: `estimatedWidth`, `totalHeight`, `baselines[]`, `lines[{ index, paragraphIndex, top, baseline, bottom }]` 반환. 빈 텍스트는 모두 0/빈 배열. `fontSize <= 0` 또는 비유한 값은 `INVALID_FONT_SIZE`.

## 본체 연결 지점

1. **속성 패널/프리셋 선택**: 슬라이더 입력을 `normalizeTypography` 또는 `applyPreset`으로 통과시켜 상태에 저장. 저장 전 `validateTypography`로 범위 오류 표시.
2. **캔버스/렌더러**: `measureTextLayout` 결과의 `lineHeightPx`·`paragraphSpacingPx`를 CSS(`line-height`, `margin-bottom`)나 캔버스 레이아웃에 매핑. `baselines`/`lines`는 텍스트 하이라이트·커서·자막 세이프 영역 계산에 사용.
3. **프로젝트 저장/복원 및 AI 레시피**: `serializeTypography`/`deserializeTypography`로 직렬화. 레시피에서는 `{ preset: 'title', typography: {...} }` 형태로 지시하고 `applyPreset`으로 병합.
4. **DOM 측정 보정**: 현재 너비는 평균 글자폭(`METRICS.avgCharWidthEm`) 기반 추정치다. 실제 폰트 메트릭이 필요하면 `maxWidth`/`lineCount`를 넘기고, 렌더러에서 실측값으로 덮어쓴다.

## 주의점

- 이 모듈은 텍스트를 줄바꿈하지 않는다. `lineCount`/`paragraphCount`는 호출자(또는 `text`의 개행)가 결정한다.
- `paragraphCount > lineCount`이면 `lineCount`로 clamp되고, 줄은 문단에 최대 1줄 차이로 분배된다.
- 반환 객체와 `typography`는 매 호출 새 객체이므로 안전하게 직렬화/수정할 수 있다. `RANGES`/`PRESETS`/`METRICS`는 frozen.
