# p65 공통 배치 명령 최소 계약 (2026-12-24)

- 모듈: `src/modules/p65-batch-command-contract.mjs` (`src/index.mjs`의 `p65BatchCommandContract`)
- 테스트: `tests/p65-batch-command-contract.test.mjs`
- 범위: 화면비율 실앱 연결 후속. p65는 API/MCP 실패 원인을 **transport 실패**와 **payload 계약 실패**로 분리하고, 공통 배치 명령의 최소 스키마·저장/복원·호출 테스트까지 확정한다.

## 스키마 (`version: 1`)

| 필드 | 규약 |
|---|---|
| `commandId` | 비어 있지 않은 명령 id |
| `batch.id` | 배치 id |
| `batch.area` | `{unit:'normalized'|'pixel', x,y,w,h}`. normalized는 `0..1` 안, w/h > 0 |
| `source` | `{assetId, srcRange:{start,end}}` 프레임 반열림 `[start,end)` |
| `timeRange` | `{startFrame,endFrame}` 타임라인 프레임 반열림 `[start,end)` |
| `crop` | `{top,right,bottom,left}` 0..1 비율, 가시 영역 남아야 함 |
| `layers` | `[{id,type,order,enabled,params}]`. order는 0부터 연속·중복 없음, 정규화 시 order 오름차순 정렬 |
| `save` | `{mode:'apply'|'dry_run', store:'project'|'session', restoreKey?}` |

## 실패 원인 분리 코드

- transport: `P65_TRANSPORT_UNSUPPORTED`, `P65_TRANSPORT_CALL_FAILED`
- payload 계약: `P65_PAYLOAD_INVALID`, `P65_AREA_INVALID`, `P65_SOURCE_INVALID`, `P65_RANGE_INVALID`, `P65_CROP_INVALID`, `P65_LAYER_INVALID`, `P65_SAVE_RESTORE_INVALID`

## 호출 규약

- API: `POST /api/session/edit`, payload `{ P65BatchEdit: <normalized command> }`
- MCP: `tools/call`, tool `montacut.batch_edit`, payload `<normalized command>`
- 저장/복원: `saveP65BatchSnapshot` / `restoreP65BatchSnapshot` — 정규화 명령과 `key`, `savedAt`을 결정적 JSON으로 왕복한다.

## 현재 한계

- 공통 레이아웃 정의(`normalizeP65Layout`, `area`/`crop`/`layers`)는 자동편집 레시피·AI API·MCP가 함께 재사용한다(`docs/P65-AUTOEDIT-CONTRACT.md`, `POST /api/autoedit/recipe`, MCP `montacut.auto_edit` 실제 연결·합성 실증 15/15 PASS).
- 서버 `/api/session/edit`의 `P65BatchEdit` 실행 어댑터와 MCP `montacut.batch_edit` 도구 등록은 후속 단위에서 이 계약을 소비해 연결한다.
- 화면 분할 백로그는 p65 P1 선행 후 병합한다: 2분할 `0ce52480` P2최상위 hold(첫 인수검사 124초 사례), PIP P2, 3분할 P3. split 부분산출물 직접 병합 금지.
