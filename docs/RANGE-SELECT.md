# 타임라인 트랙 영역 선택 편집 (Range Select Edit)

## 개요

타임라인 트랙 영역에서 마우스로 시간 구간을 드래그해 선택하고, 선택 구간을
분할·삭제(갭/리플)·복사·붙여넣기·일괄 보정(속도·볼륨·효과·필름 후처리)·구간 출력할 수 있다.
구간 선택은 `SessionViewState.range_selection`과 `in_point`/`out_point`에 함께 반영되며
클립 선택(`selected_clip_ids`)과 독립적으로 공존한다.

## UI 조작

- 트랙 하단 구간 레일(`range-rail-<track_id>`)을 좌우로 드래그하거나, 눈금자(ruler)를 드래그하면 시간 구간이 선택된다.
- 클립 위에서 `Shift`+드래그해도 구간을 선택할 수 있고, 일반 클립 드래그는 기존처럼 클립 이동이다.
- 선택 구간은 눈금자·모든 트랙에 하이라이트 밴드로 표시되고 시작/끝 프레임(`F:start`, `F:end`)과 길이를 보여준다.
- 키보드: `I` 시작점(In), `O` 끝점(Out), `Esc` 해제, 화살표 미세 조정
  - `←/→`: 구간 전체 이동(1f, `Shift`=5f)
  - `Alt+←/→`: 시작 경계 이동
  - `Shift+←/→`: 끝 경계 이동
- 구간 툴바: 분할, 삭제(갭), 리플 삭제, 복사, 붙여넣기, 속도, 볼륨(dB), 스타일(필름/90년대/빈티지/흑백/네온), 구간 출력, 해제.

## AI / API 레시피

`POST /api/range/edit`는 프레임 기준 반열림 구간 `[start_frame, end_frame)`과
순서 있는 `operations` 배열을 받는다. 프로젝트 변경은 기존 `ManualCommand` 파이프라인을
거치므로 rev·Undo/Redo·잠금 검사가 일관된다.

```json
{
  "range": { "start_frame": 20, "end_frame": 60 },
  "operations": [
    { "op": "copy" },
    { "op": "paste", "at_frame": 100 },
    { "op": "batch", "speed": 0.5, "volume_milli_db": -600, "style": "필름", "style_strength": 0.8 },
    { "op": "export" }
  ]
}
```

지원 연산:

- `split`: 구간 경계에 걸친 모든 트랙 클립을 경계에서 분할
- `delete`: `{ "ripple": true|false }` — 구간 내 클립 삭제(리플/갭 유지)
- `copy`: 구간과 겹치는 클립을 구간 길이로 잘라 `clipboard`로 반환
- `paste`: `{ "at_frame": N, "track_id": "..." }` — 클립보드(요청 `clipboard` 또는 같은 요청의 `copy` 결과)를 덮어쓰기 붙여넣기
- `batch`: `speed`, `speed_ripple`, `volume_milli_db`, `muted`, `opacity_micro`, `style`, `style_strength`, `preset`, `preset_strength`
  - 효과/필름 레시피는 응답 `effect_recipes`로 반환되며 UI가 `montacut-effect-recipes`에 저장하고 렌더 요청에 포함한다.
- `export`: 응답 `export_range`를 채우고, `POST /api/render/local`에 `range_start_frame`/`range_end_frame`을 넘겨 해당 구간만 실제 출력한다.

응답은 `project`, `view_state`, `hashes`, `dirty`, `can_undo`, `can_redo`, `pre_render_gate`,
`applied`, `clipboard`, `effect_recipes`, `export_range`를 포함한다.

순수 오프라인 미리보기/검증용 모듈은 `src/modules/monta-range-select-edit.mjs`
(`executeRangeRecipe`, `normalizeRecipe`, `planRangeRecipe`)이며 UI 타입 헬퍼는
`src/lib/editor/rangeSelection.ts`에 있다.
