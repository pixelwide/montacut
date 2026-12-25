# Montacut W2 — 웨딩 M1 레시피 (135초·26슬롯·비트 싱크)

W1 통합 워크플로우 코어 위에 웨딩 전용 구성 레이어를 얹는다. 프로젝트 생성·슬롯 배치·음원 비트 마커는 API/MCP/레시피로 자율 수행하고, 검수·최종 마감·납품은 W1 사람 게이트를 그대로 유지한다.

## 1. 무드 룩북 2×2 (드롭다운 없음)

| 무드 | 이름 | 평균 컷 | 상태 |
|---|---|---|---|
| M1 | 에디토리얼 클래식 | 5.2초 | 풀 구현 |
| M2 | 필름 시네마틱 | 4.8초 | 규격 데이터 + 카드 |
| M3 | 미니멀 모던 | 4.3초 | 규격 데이터 + 카드 |
| M4 | 웜 보태니컬 | 4.0초 | 규격 데이터 + 카드 |

- 카드 선택 시 `specLock.lockedRatio = 0.8`, `adjustableRatio = 0.2`, 배지 `규격 80% 잠금 · 미세조정 20%`.
- 80% 규격(`fps`, 해상도, 총 길이, 슬롯 수, 평균 컷, 컬러 프로파일 등)은 잠금이며 `fine_tune`으로 변경 시 `WEDDING_SPEC_LOCKED`.
- 20% 미세조정 키는 `warmth`, `contrast`, `grain`, `transitionSoftness`(0~1)만 허용.
- 사장님 시각 승인 대기 항목은 확정하지 않고 W1 handoff의 `pendingApproval` 설정값과 본 모듈의 `fineTune` 설정값으로 분리한다.

## 2. M1 타임라인 스켈레톤

- 출력: 1920×1080, 24fps, 본편 135초(3240f) + 블랙리더 앞 3초(72f)·뒤 3초(72f) = 141초(3384f).
- 4막 26슬롯: 오프닝 4 / 서사 10 / 클라이맥스 8 / 엔딩 4.
- 슬롯 구성: 사진·영상 24 + 카드 2(S01 오프닝 타이틀, S26 엔딩 감사). 카드 슬롯은 타이포 자리(`placeholder: true`)와 폰트·크기·정렬 스펙을 가진다.
- 구조 전환 슬롯: S05 · S11 · S15 · S20 · S24.
- 비트 마커 3색: 다운비트 `#f2a33c`, 구조 전환 `#a78bfa`, 자막 인아웃 `#7dd3fc`.
- 컷점 자석 스냅: 다운비트 기준 ±4프레임 이내 스냅, 초과 시 `overTolerance: true`와 `오차 Nf (±4f 초과)` 숫자 표시.

## 3. 클립 수집·폴백

- `manifest.media` 24개(사진/영상)를 슬롯에 배치한다. `slotId`가 없으면 빈 미디어 슬롯에 순서대로 채운다. 카드 슬롯에 미디어 배치는 `WEDDING_SLOT_TYPE_INVALID`.
- 예비 폴백 풀은 5~6장(합성 기본 6장)이며 각 슬롯 `fallbackStill`에 순환 배정한다.
- 카드 슬롯 타이포 자리: 오프닝 타이틀(`신랑 · 신부 / 우리, 결혼합니다`), 엔딩 감사(`감사합니다 / 함께해 주셔서 감사합니다`).

## 4. 코어·호스트·AI 표면

- 순수 코어: `src/modules/montacut-wedding.mjs`
- 서버 호스트: `desktop/src/wedding_host.rs` (사이드카 `store_dir/wedding_state.json` 원자적 저장)
- UI: `src/components/editor/WeddingBoard.svelte` (상단 리본 `웨딩 M1` 버튼으로 열기)
- 프로젝트 생성 시 W1 워크플로우에 26컷을 시드하고, 슬롯 배치 시 검수 상태를 보존한 채 슬롯 메타만 동기화한다.

| transport | 호출 |
|---|---|
| API | `GET /api/wedding/state`, `POST /api/wedding/action` |
| MCP | `POST /api/mcp/tools/call` `{ "name": "montacut.wedding", "arguments": { "action": "..." } }` |
| 레시피 | `buildWeddingCall('recipe', action)` / `runWeddingRecipe(action, adapter)` / `applyWeddingRecipe(state, action)` |

지원 action: `select_mood`, `fine_tune`, `create_project`, `place_slots`, `analyze_beats`, `snap_cut`, `reset`.
검수·마감·납품은 기존 W1 action(`request_generation`, `complete_generation`, `approve_cut`, `choose_fallback`, `finalize`, `deliver`)과 사람 게이트를 유지한다.

## 5. 검증

- JS 단위 테스트: `tests/montacut-wedding.test.mjs` (무드·잠금·스켈레톤·3색 마커·±4f 스냅·매니페스트/폴백·전송 계약·W1 게이트 연동)
- Rust 단위 테스트: `desktop/src/wedding_host.rs` (`cargo test --locked --lib wedding_host`)
- 실앱 증거: `evidence/wedding-w2/verify.json`, `C01-compose.png`, `C05-final-timeline.png`, `C06-resumed-after-restart.png`, `persisted/wedding_state.json`, `persisted/workflow_state.json`
