# MontaCut 연결 지점

모듈: `monta-text-counter-roll-ui.mjs` (DOM·타이머·I/O 없음, 순수 계산)

## 연결 위치

- **에디터 프리뷰 / 렌더러**: 재생 시간으로 진행률 `p = clamp((t - startMs) / durationMs, 0, 1)`을 만든 뒤 `counterText(config, p)` 결과를 텍스트 레이어에 표시.
- **속성 패널**: `normalizeConfig(recipe)`로 입력 검증, `serializeConfig`/`deserializeConfig`로 프로젝트 JSON 저장·복원.
- **AI/레시피 입력**: `createCounter({ from, to, digits, separator, decimals, prefix, suffix, easing })`에 객체를 그대로 전달.
- **미리보기 프레임**: `sampleFrames(config, steps)`로 키프레임/썸네일 값 배열 생성.

## 공개 API

| API | 반환 | 용도 |
| --- | --- | --- |
| `normalizeConfig(input?)` | 정규화 config | 검증·기본값 적용 (미지원 키 거부) |
| `evaluateCounter(config, progress)` | `{ progress, eased, value, text }` | 진행률→표시값/문자열 |
| `counterText(config, progress)` | string | 표시 문자열만 필요할 때 |
| `formatNumber(value, { digits, separator, decimals })` | string | 단독 숫자 포맷 |
| `serializeConfig(config)` / `deserializeConfig(json)` | string / config | JSON 왕복 (커스텀 easing 함수는 직렬화 불가) |
| `createCounter(recipe?)` | `{ config, at, text, serialize }` | 레시피 기반 핸들 |
| `sampleFrames(config, steps)` | frame[] | 균등 진행률 프레임 |
| `EASINGS`, `DEFAULT_CONFIG`, `CounterError` | 상수/에러 | easing 이름 목록, 기본값, `error.code` 분기 |

## 주의점

- `progress`는 유한수만 허용하며 범위 밖은 `[0,1]`로 클램프됨. `NaN`/`Infinity`는 `INVALID_PROGRESS` throw.
- 모든 오류는 `CounterError`이며 `code`(예: `UNKNOWN_KEY`, `INVALID_DIGITS`, `UNSERIALIZABLE_EASING`)로 분기.
- `digits`는 정수부 최소 자릿수(0 채움), `decimals`는 소수 자릿수(반올림). `separator`는 `true`/`false`/문자열(최대 3자, 숫자 불가).
- easing은 `EASINGS`의 이름 또는 함수. 함수 easing은 직렬화 시 `UNSERIALIZABLE_EASING`이므로 저장 전 이름으로 변환할 것.
- config는 `from`/`to`/`digits`/`separator`/`decimals`/`prefix`/`suffix`/`easing`만 허용(추가 키는 거부).
