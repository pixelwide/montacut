# 자막 줄바꿈 모듈 통합 메모

파일: `subtitle-linebreak-ui.mjs` (순수 모듈, DOM/타이밍/스타일 의존 없음)

## API 요약

- `wrapSubtitle(text, options)` → 결과 상태
  - `options`: `maxCharsPerLine`(표시 폭, 기본 32), `maxLines`(기본 2), `respectManualBreaks`(기본 true), `charsPerSecond`(기본 14), `durationSec`(선택)
  - 반환: `lines`, `text`, `widths`, `balanceScore`, `warnings`, `ok`, `readingSpeed`, `options`
  - 경고 코드: `EMPTY_TEXT`, `WORD_TOO_LONG`, `LINE_TOO_LONG`, `MAX_LINES_EXCEEDED`(→ `suggestedSplit`), `READING_SPEED_EXCEEDED`
- `suggestSplit(text, options)` → `{ offset, before, after, balanceScore, fitsLineLimit } | null`
- `displayWidth(text)`, `balanceScore(a, b)`
- `serializeState(state)` / `deserializeState(json)` (schemaVersion 1 검증)

## 본체 연결 지점

1. 자막 편집기 텍스트 필드: 저장 전 `wrapSubtitle(text, { maxCharsPerLine, maxLines, durationSec })` 호출해 `lines`를 줄바꿈 미리보기/적용 값으로 사용. 적용 시 `state.text`를 편집 값에 반영.
2. 타이밍: `durationSec = endSec - startSec`만 전달. 타이밍 이동/보정은 이 모듈 밖에서 처리.
3. 스타일 프리셋: 줄 수/글자수 한도만 옵션으로 전달하고 폰트·크기 계산은 프리셋에서 담당.
4. AI/레시피 액션: `{ action: 'wrapSubtitle', text, options }` 형태로 직렬화 가능한 인자만 노출. 결과 상태는 `serializeState`로 저장/전달하고 `deserializeState`로 복원.
5. 경고 UI: `warnings[].code` 기준으로 배지 표시, `MAX_LINES_EXCEEDED`는 `suggestedSplit.offset`으로 자막 분할 제안.

## 주의점

- 글자수는 코드포인트가 아니라 표시 폭 기준(한글/전각/이모지 2, 결합문자 0). UI 한도 문구도 "표시 폭" 기준으로 안내.
- `respectManualBreaks: true`면 수동 `\n`을 유지하고 초과 시 경고만 낸다. 강제 재배치는 `false`.
- 최대 글자수 초과 어절은 `WORD_TOO_LONG` 경고 후 강제 분할되므로, 분할을 막으려면 호출부에서 경고를 먼저 노출.
- `durationSec` 미전달 시 읽기 속도 점검은 생략(`readingSpeed: null`).
- 직렬화 스키마 변경 시 `SCHEMA_VERSION`을 올리고 `deserializeState` 마이그레이션 추가.
