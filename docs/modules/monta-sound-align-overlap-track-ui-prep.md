# 연결 지점 (monta-sound-align-overlap-track-ui-prep)

DOM·플랫폼 의존 없는 순수 ESM 모듈. 본체 수정 없이 import만으로 연결한다.

## 연결 지점
- **정렬 결과 진입**: 사운드 위치 정렬 후 클립 목록(`{ clipId, trackId, start, duration, fixed? }[]`, `tracks?`)을 `createOverlapLayout(input)`에 전달. `fixed: true`인 기존 트랙 클립은 위치·트랙을 고정하고 점유 구간으로 존중한다.
- **미리보기 UI**: 반환 상태의 `placements`(클립별 최종 `trackId`, `moved`)와 `tracks`(신규 트랙 포함)로 타임라인 미리보기를 그린다. 겹침은 반개구간(`[start, start+duration)`) 기준이라 맞닿은 클립은 겹치지 않는다.
- **배치 변경 적용**: `state.changes`의 `{ clipId, from, to }` 목록을 타임라인 이동 연산에 그대로 전달한다. `getOverlapSummary(state)`로 이동 수·신규 트랙 수를 표시한다.
- **저장/복원**: `serializeLayout(state)` ↔ `deserializeLayout(json)`.
- **AI/API 지시**: `applyRecipe(state, recipe)` — JSON 문자열 또는 객체. `{ version, clips, tracks? }` 직접 배치 또는 `steps`(`layout`, `setFixed`)로 같은 배치를 지시한다.

## 공개 API
- `OVERLAP_SCHEMA_VERSION` — `1`, `NEW_TRACK_PREFIX` — `"new-track-"`
- `rangesOverlap(aStart, aDuration, bStart, bDuration)` — 겹침 판정
- `createOverlapLayout({ clips, tracks? })` — 최소 트랙 수 그리디 배치(동결 상태 반환)
- `getOverlapSummary(state)` — `{ clipCount, fixedCount, movedCount, newTrackCount, newTrackIds }`
- `serializeLayout(state)` / `deserializeLayout(json)`
- `applyRecipe(state, recipe)`

## 상태 형태
- `placements`: `{ clipId, trackId, originalTrackId, start, duration, fixed, moved }[]`
- `changes`: `{ clipId, from: { trackId, start, duration }, to: { trackId, start, duration } }[]`
- `tracks`: 트랙 ID 순서(기존 트랙 뒤에 신규 트랙 추가), `newTrackIds`: 이번 배치에서 생성한 트랙 ID

## 레시피 예시
```json
{
  "version": 1,
  "steps": [
    { "type": "layout", "tracks": ["v1"], "clips": [
      { "clipId": "a", "trackId": "v1", "start": 0, "duration": 100 },
      { "clipId": "b", "trackId": "v1", "start": 40, "duration": 100 }
    ] },
    { "type": "setFixed", "clipId": "a", "fixed": true }
  ]
}
```

## 오류 계약
잘못된 입력은 `TypeError`(타입·필수 필드) 또는 `RangeError`(범위·중복·버전·미지원 step·알 수 없는 clipId)로 거부한다.
