# 연동 지점 (monta-timeline-batch-trim-gap-ui-prep)

DOM·플랫폼 의존 없는 순수 ESM 모듈. 타임라인 UI(선택 클립 길이 조정 다이얼로그)와 AI API/레시피 실행기가 같은 `planBatchTrim`을 호출한다.

## API
- `planBatchTrim(request) -> plan` — 순수 함수, 입력 비변경.
  - `request`: `{ clips:[{id,start,duration,sourceDuration?}], selectedIds:[], mode:'target'|'ratio', targetDuration?|ratio?, keepGaps?=true, gap?=0, insufficient?:'warn'|'block'='warn' }`
  - `plan`: `{ ok, status:'ok'|'warning'|'blocked'|'invalid', operation, errors[], issues[], changes[], moves[], overlaps[] }`
    - `issues[]`: `INSUFFICIENT_SOURCE` + `severity:'warning'|'blocking'` (원본 길이 부족: warn은 원본 길이로 클램프, block은 `ok:false`)
    - `changes[]`: 선택 클립의 `oldStart/oldDuration/start/duration/delta`
    - `moves[]`: 간격 유지/재배치로 이동한 비선택 클립의 `oldStart/start/delta`
    - `overlaps[]`: 최종 배치 겹침 쌍 `{a,b,overlap}`
- `validateRequest(request) -> string[]`
- `serializePlan(plan)` / `deserializePlan(json|object)` — JSON 왕복, 형식 불량 시 throw
- `toRecipe(request)` / `fromRecipe(recipe)` — `{ schema:'monta.timeline.batchTrim/v1', operation:'timeline.batchTrim', params }`; 레시피로 같은 연산 지시·재생 가능

## 연결 지점
- 타임라인 선택 UI: 다이얼로그 확인 시 `planBatchTrim` 호출 → `status==='blocked'`면 차단 사유 표시, `'warning'`이면 클램프 경고 후 적용, `overlaps.length`면 겹침 경고 표시. `changes`/`moves`를 클립 상태에 반영.
- AI API/레시피 핸들러: `fromRecipe` → `planBatchTrim` → `serializePlan` 응답(또는 UI로 전달). `operation === 'timeline.batchTrim'`으로 라우팅.
- 실행 취소/저장: `serializePlan` 결과를 그대로 보관해 왕복 복원.
