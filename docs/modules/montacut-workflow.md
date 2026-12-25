# Montacut W1 — 생성→검수→편집 통합 워크플로우

웨딩·MV·드라마 공용 워크플로우 코어. 별도 위저드/전용 스킨 없이 기존 편집 화면의 3열 작업 영역과 하단 타임라인 앵커를 유지하고, 상단 40px 4단계 리본만 추가한다.

## 1. 구성

- 상단 40px 리본: `Brief · 구성 → Slate · 생성·검수 → Edit · 마감 → Deliver · 출력`
- 컷 보드 ↔ 슬롯 도크: 슬롯 ID를 `slotId === cutId`로 1:1 표기. 호버 시 양방향 동기화, 클릭 시 기존 타임라인 플레이헤드 이동.
- 컷 상태 6종: `unborn(미생성)`, `generating(생성중)`, `review_pending(검수대기)`, `approved(통과)`, `regenerating(재생성)`, `fallback(폴백)`.
- 통과(`approved`)와 승인 폴백(`fallback`)만 타임라인 자동 배치. 미통과 컷은 해치 플레이스홀더이며 썸네일을 렌더하지 않는다.
- 재생성 상한 3회. 소진 시 재생성 비활성 + 폴백 선택 바 표시.
- 수정 요청 결함 칩 5종: 얼굴 이탈(`face_off`), 표정 경직(`stiff_expression`), 손·의상 오류(`hand_costume_error`), 구도·여백(`framing_margin`), 움직임 과다(`motion_excess`) + 메모. 생성 큐에 재투입되고 새 버전이 같은 슬롯에 연결된다.

## 2. 코어·호스트

- 순수 코어: `src/modules/montacut-workflow.mjs`
- 서버 호스트: `desktop/src/workflow_host.rs`
- UI: `src/components/editor/WorkflowRibbon.svelte`, `src/components/editor/WorkflowBoard.svelte` (EditorShell에 연결)
- 저장: 프로젝트 저장소 `store_dir/workflow_state.json` 원자적 사이드카. 프로젝트 저장/재개/서버 재시작 후 유지.
- FCP 호환 handoff: `schema: "fcp.handoff.json"`, 컷별 `cutId`, `file`, `beatIndex`, `length`, `reviewStatus`, `fallbackStill`, `safeZone`, `loudness`, `blackLeader` 포함.
- 사장님 시각 승인 대기 항목(`safeZone`, `loudness`, `blackLeader`, `moodLut`)은 `pendingApproval: true` 설정값으로 분리한다.

## 3. AI 표면 (API · MCP · 레시피)

세 경로 모두 동일한 정규화 action payload를 사용한다.

| transport | 호출 |
|---|---|
| API | `GET /api/workflow/state`, `POST /api/workflow/action`, `GET /api/workflow/handoff` |
| MCP | `POST /api/mcp/tools/call` `{ "name": "montacut.workflow", "arguments": { "action": "..." } }` |
| 레시피 | `buildWorkflowCall('recipe', action)` / `runWorkflowRecipe(action, adapter)` / `applyWorkflowRecipe(state, action)` |

지원 action: `set_stage`, `add_cut`, `seed_synthetic`, `request_generation`, `complete_generation`, `request_revision`, `approve_cut`, `choose_fallback`, `place`, `finalize`, `deliver`.

## 4. 사람 게이트

- 검수 통과(`approve_cut`)와 폴백 승인(`choose_fallback`)은 `actor: "human"`만 허용.
- 최종 마감(`finalize`)과 납품(`deliver`)은 `actor: "human"`만 허용.
- 미검수 컷 삽입(`place`/`insertCutToTimeline`)은 `WORKFLOW_CUT_NOT_APPROVED`로 차단.
- AI 자동 납품은 `WORKFLOW_HUMAN_DELIVERY_REQUIRED`, 미검수 상태 납품은 `WORKFLOW_UNVERIFIED_CUTS`로 차단.

## 5. 검증

- 단위 테스트: `tests/montacut-workflow.test.mjs` (상태 전이 전수, 수정 루프·상한 3회, 해치/썸네일, handoff, 사람 게이트, API/MCP/레시피 동일 payload)
- Rust 테스트: `desktop/src/workflow_host.rs` (`cargo test workflow_host`)
- 실앱 증거: `evidence/wedding-w1/verify.json`, `01-ribbon.png` ~ `06-persisted-after-restart.png` (합성 6컷 상태 공존 + 해치 슬롯 + 재시작 영속)
