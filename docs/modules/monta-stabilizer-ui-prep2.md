# 통합 지점 (stabilizer-ui.mjs)

DOM/프레임워크 의존 없는 순수 모듈. 본체는 상태 객체를 만들어 UI·워커·AI 레시피가 같은 API를 호출하고, 렌더러는 `computeApplication` 결과만 소비한다.

## 상태
`createStabilizer(input)` → `{ version:1, enabled, method, intensity, edge:{autoZoom,allowBlackBorders,maxZoom}, range:{mode,start,end,boundary,feather}, source:{duration,in,out,speed}, analysis:{status,progress,error,reason,sourceKey} }`
- `method`: `smooth`(부드럽게) | `locked`(고정 카메라) | `perspective`(원근 보정). 한글/별칭 허용.
- `intensity`: 0~100 클램프. `source`의 `in/out/speed/duration`으로 클립 길이 계산(`clipDuration`).

## API
- 설정: `setEnabled`, `setIntensity`, `setMethod`, `setEdgeOptions`, `setRange`, `setSource`.
  - `setMethod`는 강도·확대 옵션을 유지하고 `edge.maxZoom`만 새 방식 기본값으로 재설정.
  - `setSource`는 원본 구간/속도/길이 변경 시 완료·분석 중 상태를 `needs-reanalysis`로 전환하고 부분 구간을 새 클립 길이에 맞게 보정(초과 시 전체로 복귀).
- 분석 상태 기계: `beginAnalysis` → `updateAnalysisProgress`(단조 증가, 0~100) → `completeAnalysis` | `failAnalysis`, `cancelAnalysis`, `markNeedsReanalysis`.
  - 상태: `idle` → `analyzing` → `done` | `failed`, `needs-reanalysis`.
  - 잘못된 전이는 `Error` throw. UI는 `analysis.status/progress/error`만 표시.
- 가장자리: `computeEdgeHandling(state)` → `{requiredZoom, zoom, maxZoom, capped, blackBorders, status, warning}`.
  - `requiredZoom`은 방식·강도로 산출, `zoom`은 `maxZoom` 상한 적용값. 초과 시 `status:'warning'`, `warning:'zoom-cap-exceeded'`.
  - `autoZoom:false`면 `zoom:1`, `blackBorders:true`.
- 적용: `computeApplication(state)` → `{active, ready, needsReanalysis, status, clipDuration, range, edge, fadeIn, fadeOut}`.
  - `status`: `disabled` | `not-ready` | `needs-reanalysis` | `warning` | `ready`. 렌더러는 `active===true`일 때만 보정 적용.
  - 부분 구간 + `boundary:'ease'`면 `fadeIn/fadeOut` 구간(초 단위)을 가중치 전환에 사용, `hard`면 null.
- 레시피/AI: `applyStabilizerRecipe(state, recipe)` — `{enabled,method,intensity,edge,range,source,analysis}` 중 지정 필드만 순서대로 적용. `source` 변경 시 재분석 플래그 자동 처리.
- 저장/복원: `serializeStabilizer` / `deserializeStabilizer` (JSON, `version:1` 불일치 거부).
- 되돌리기: `createUndoInfo(before, after)` → `applyUndo(state, info)` / `applyRedo(state, info)`.
- 초기화: `resetStabilizer(input)` — 설정·분석 초기화, `input.source`(또는 `input`)의 원본 정보는 유지.

## 주의
- 분석 결과(`done`)는 `source`의 `in/out/speed/duration` 서명과 묶인다. 본체에서 원본 구간·속도를 바꾸면 반드시 `setSource`를 호출할 것(직접 상태 객체를 수정하지 말 것).
- `analysis`를 직렬화에 포함하므로 `done` 상태 레시피를 복원하면 재분석 없이 바로 `ready`가 된다. `analyzing`은 런타임 상태로만 쓰고 저장 시 `idle`로 두는 편을 권장.
- 크롭·변형/자동 리프레임과 겹치지 않도록 보정의 상태·강도·가장자리·적용 구간만 다룬다. 실제 프레임 변환은 본체 렌더러 책임.
