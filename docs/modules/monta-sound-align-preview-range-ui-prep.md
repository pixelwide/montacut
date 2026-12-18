# 연결 지점 (monta-sound-align-preview-range-ui-prep)

DOM·플랫폼 의존 없는 순수 ESM 모듈. 본체 수정 없이 import만으로 연결한다.

## 연결 지점
- **정렬 결과 진입**: 클립(`clipId`, `durationMs`)과 정렬 지점 목록(`{ pointId, atMs }[]`)을 `createPreviewState`에 전달. 지점은 `atMs` 오름차순으로 정규화·동결된다.
- **미리듣기 UI**: `getPreviewRange(state)`의 `startMs`/`endMs`/`lengthMs`/`clampedStart`/`clampedEnd`/`loop`로 재생 구간과 클램프 표시를 그린다. 재생기는 이 구간만 재생하고 `loop`이면 반복한다.
- **구간 길이**: 프리셋 버튼 → `applyLengthPreset(state, presetId)`, 직접 입력 → `setPreviewLength(state, { beforeMs, afterMs })`.
- **지점 이동**: 다음/이전 버튼 → `nextPoint(state)` / `previousPoint(state)`(시간순 순환), 목록 클릭 → `selectPoint(state, pointId)`.
- **반복 토글**: `setLoop(state, enabled)`.
- **저장/복원**: `serializePreviewState(state)` ↔ `parsePreviewState(json)`.
- **AI/API 지시**: `applyRecipe(state, recipe)` — JSON 문자열 또는 객체.

## 공개 API
- `PREVIEW_RANGE_SCHEMA_VERSION` — `1`, `RECIPE_VERSION` — `1`
- `PREVIEW_LENGTH_PRESETS` — `short(500/500)`, `medium(1000/1000)`, `long(2000/2000)`, `DEFAULT_PRESET_ID` — `"medium"`
- `computePreviewRange({ atMs, beforeMs, afterMs, durationMs })` — 클립 경계로 클램프된 구간 계산
- `createPreviewState({ clipId, durationMs, points, activePointId?, beforeMs?, afterMs?, preset?, loop? })`
- `getPreviewRange(state)` — `{ startMs, endMs, lengthMs, clampedStart, clampedEnd, atMs, loop }`
- `selectPoint`, `nextPoint`, `previousPoint`, `movePoint(state, delta)`
- `setPreviewLength`, `applyLengthPreset`, `setLoop`
- `serializePreviewState`, `parsePreviewState`, `applyRecipe`

## 레시피 예시
```json
{
  "version": 1,
  "steps": [
    { "type": "next" },
    { "type": "preset", "preset": "short" },
    { "type": "length", "beforeMs": 300, "afterMs": 600 },
    { "type": "loop", "enabled": false },
    { "type": "select", "pointId": "p3" }
  ]
}
```
지원 step: `select`, `next`, `prev`, `preset`, `length`, `loop`.

## 주의점
- 상태는 불변(동결)이다. 모든 변경 함수는 새 상태를 반환한다.
- 오류는 `TypeError`(타입·필수 필드), `RangeError`(범위·중복·버전·알 수 없는 지점/프리셋/step), `SyntaxError`(손상된 JSON)로 거부한다.
- `beforeMs`/`afterMs`는 유한 수 `> 0`, `durationMs > 0`, `atMs`는 `[0, durationMs]`, `points`는 최소 1개·`pointId` 중복 금지.
- 클램프는 구간을 이동시키지 않고 `[0, durationMs]`로 자른다.
- 플랫폼 의존 코드 없음(맥/윈도우/리눅스 동일).
