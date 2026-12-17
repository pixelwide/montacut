# clip-align-distribute-ui 통합 메모

## 파일
- `clip-align-distribute-ui.mjs`: DOM 의존 없는 순수 모듈
- `clip-align-distribute-ui.test.mjs`: `node --test clip-align-distribute-ui.test.mjs`

## 클립 모델
`{ id: string, trackId: string, start: number, duration: number, ...extra }` (초 단위, `end = start + duration`).
`applyMoves`/`applyUndo`는 `id/start` 외 필드를 그대로 보존한다.

## API
- `computeAlign({ clips, mode, reference, playhead, range, overlap })`
  - `mode`: `'start' | 'end' | 'center'`
  - `reference`: `'first' | 'last' | 'playhead' | 'selection-start' | 'selection-end'`
  - `first`/`last` 기준은 모드에 맞는 해당 클립의 시작/끝/중심을 앵커로 잡아 기준 클립이 고정된다.
  - `range` 미지정 시 선택 클립 전체 bounds 사용. `overlap`: `'reject'`(기본) | `'warn'`.
  - 반환: `{ type, mode, reference, anchor, moves, overlaps, warnings, accepted, undo }`
- `computeDistribute({ clips, mode, gap, range, overlap })`
  - `mode`: `'equal'`(기본) | `'fixed'`(`gap` 필수)
  - 선택 범위 `range`(미지정 시 bounds) 시작에 첫 클립을 붙이고 순서대로 배치.
  - `equal` + 클립 2개 이하 → `noop: true`; `fixed`는 2개부터 적용.
  - 길이 합/고정 간격이 범위를 넘으면 `gap=0`(또는 지정 간격 유지) + `overflowBy`, `warnings`에 `overflow`.
- `applyMoves(clips, result)` / `applyUndo(clips, result.undo)`: 불변 배열 반환.
- `serializeState(state)` / `deserializeState(json)`: `{ clips, selectedIds, playhead, range }` 왕복(version 1 검증).
- `runRecipe(state, recipe)`: `{ action: 'align'|'distribute', ...옵션 }`을 선택 클립(`selectedIds`, 비어 있으면 전체)에 적용.
  반환 `{ state, result, applied }`; `accepted=false`(겹침 reject)면 원본 state 유지.

## 본체 연결 지점
- 타임라인 다중 선택 상태(`selectedIds`, `clips`, `playhead`)를 그대로 넘겨 `runRecipe` 또는 `compute*` 호출.
- UI는 `moves[].delta`로 미리보기, `accepted`로 적용/거부 표시, `undo`를 히스토리 스택에 push.
- `overlaps`/`warnings`의 `code`(`overlap`, `overflow`, `too-few-clips`, `negative-start`)로 토스트/경고 표시.
- 자석 스냅·슬립/슬라이드·갭 닫기와 독립: 이 모듈은 선택 클립의 `start`만 계산하며 스냅 보정은 호출부에서 별도 적용.
