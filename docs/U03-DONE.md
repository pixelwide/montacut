# Montacut DEV-U03 완료 보고 (`docs/U03-DONE.md`)

- 작업 일시: 2026-12-15
- 기준 정본: `design-collab/DEV-U03-SPEC-NEON.md` (§0 사전 판정 및 §7 OPEN-R8-1~6 기본안 전량 채택)
- 보완 정본: `design-collab/DEV-U03-SPEC-ASTRA.md` (§8 기본값 7건 적용)
- 기준 베이스 커밋: `08a2384692b77391781afd2f82fd8ae153bf2a8e` (U02 완료 상태, 원격 0, clean tree에서 착수)

---

## 1. 인계 전제 및 기준선 무결성

- 시작 시점 `git rev-parse HEAD`: `08a2384692b77391781afd2f82fd8ae153bf2a8e`
- 시작 시점 `git status --short`: clean (빈 출력)
- 시작 시점 및 완료 시점 `git remote -v`: 0 (원격 없음)
- 읽기 전용 메타데이터 SHA-256 (U02 기준과 바이트 단위 일치):
  - `project.yaml`: `f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699`
  - `scaffold.lock.json`: `2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad`

---

## 2. 채택 결정 및 Astra vs Neon 충돌 해소 내역

Muse 채택 결정에 따라 `DEV-U03-SPEC-NEON.md`를 실행 정본으로 우선하고, Neon이 침묵한 7개 지점은 `DEV-U03-SPEC-ASTRA.md` §8 기본값으로 보완했다. 두 지시서가 충돌한 지점은 다음과 같이 Neon 기준으로 확정했다.

### 2.1 Neon 정본 채택 (§0 · §7 OPEN-R8-1~6)
1. **IR 0.2.1 스키마 무변경 (`DiagnosticEnvelope` 3키 유지)**: `ConflictDiagnostic`은 `{primary_code, secondary_codes, signed_drift_frames}`를 유지하고, 메모리 정렬 보조 함수 `ordered_codes(&ConflictDiagnostic) -> Vec<ConflictCode>`를 `montacut-core`에 구현. `montacut-ir`·`src/lib/ir` 무수정.
2. **`ReviewPending` 분리**: `CommandOutcome::ReviewPending { reason: PendingReason, impact_plan, diagnostics, pending_anchors, pending_flash_ranges }`로 사람 확인 대기를 표현(`PendingReason::UnconfirmedSyncAnchor | UnconfirmedFlashFragment`). 제14 `ConflictCode` 추가 없음.
3. **`AutoLock.reason` 정규 포맷 (`OPEN-R8-3`)**: `auto_lock:{case_id}:{bundle_id}` 생성. 골든 V1/V2의 한국어 설명문은 하드코딩하지 않으며, V1/V2는 `frame_map_hash`·클립·잠금(속성/범위)·`CPS`·지표 바이트 일치 및 `Undo(V1 -> V0)` `state_hash`의 V0 골든 일치를 검증.
4. **단일 U03 유지 (`OPEN-R8-4`)**: 추가 단위 분할 없이 `montacut-core` 단일 산출물로 완결.
5. **인메모리 이력 복원 (`OPEN-R8-5`)**: `HistoryFrame`이 `before`/`after` 4종 상태(`timeline`, `lock_table`, `cumulative_protected_set`, `active_branch_id`)를 원자적으로 복원하면서 U04 감사/직렬화용 `RevisionRecord.undo_payload`도 채움.

### 2.2 Astra §8 보완 기본값 적용
1. **복합 오류 우선순위**: StaleRevision/해시 -> 에셋 자격 -> 의존 분할 -> Ripple 차단 -> 직접 잠금/경계 침범/고정 싱크/LOCK-05 -> 신규/시험 싱크 -> 소스 부족/속도/갭/출력 -> 플래시 잔여 조각 확인.
2. **동일 키 재전송 (`idempotency_key`)**: `(idempotency_key, payload_hash)` 일치는 `Committed` 결과 캐시 반환(`rev`/`audit_seq` 재증가 없음), 동일 키 + 상이 `payload_hash`는 `CONFLICT_STALE_REVISION` 거부.
3. **복원 rev 발급 규칙**: `max_issued_rev` 고수위선 추적(Undo/Redo는 `restored_target_rev` 기록 + `audit_seq += 1`, Undo 후 새 분기 편집은 `max_issued_rev + 1`).
4. **보호 대상 전체 삭제**: `AI_GUARD` 포함 모든 잠금 대상의 전체 제거는 명시 해제(`UnlockHard`) 없이 거부(`CONFLICT_LOCK_VIOLATION`).
5. **MV-R2 묶음 해석**: `DeleteClip("clp_end_G")` + `ReplaceClip("clp_end_E" -> "clp_end_L", L[5,65))`를 번들 완료 시점 `[840,900)` 단위로 평가.
6. **쇼츠 `LOCK-05` 코드 분리**: `180` ripple -> `CONFLICT_RIPPLE_BLOCKED`(`first_displaced_lock_boundary = 180`), 휴지 `<30f` / 대사 끝 `150` / 화자 AI 침입 -> `CONFLICT_LOCK_VIOLATION`, 가이드 트랙 export -> `CONFLICT_GUIDE_AUDIO_LEAK`.
7. **코어 어댑터 (`normalize_keyboard`, `normalize_pointer`, `SessionViewIntent`)**: 단일 프레임 그리드 투영(`project_pointer_to_frame`)·결정적 스냅 타이브레이커(`snap_pointer_time`) 포함, UI 상태는 `state_hash`/Undo 스택 밖으로 격리.

### 2.3 Neon vs Astra 충돌 해소 목록
| 항목 | Astra 표기 | Neon 채택 결정(실행 정본) |
|---|---|---|
| 파일 레이아웃 | `locks.rs`, 통합 테스트 3종 | `lock.rs`, `manual.rs`, `session.rs`, 통합 테스트 6종 |
| 대기/무변경 결과 | `ConfirmRequired`, `NoChange` 별도 분기 | `CommandOutcome::ReviewPending(PendingReason)`, 무변경/빈 스택은 `Ok(None)` 등 분리 |
| V1/V2 `AutoLock.reason` | 골든 V1/V2 `state_hash`와 문자열 일치 가정 | `auto_lock:{case_id}:{bundle_id}` 정규 생성 + `frame_map_hash`·`Undo(V1->V0)` `state_hash` 검증 |
| `DiffEngine` 시그니처 | `diff_projects` 단독 명세 | `DiffEngine::diff` / `DiffEngine::diff_with_confirmations` 및 래퍼 `diff_projects` 병행 제공 |

---

## 3. 소유권 및 변경 범위

- 신규 외부 크레이트 추가: **0개**
- 기존 `engine/Cargo.lock`에 이미 고정된 workspace 의존성(`serde`, `serde_json`, `sha2`)만 `engine/crates/montacut-core/Cargo.toml`에 연결함. (`git diff engine/Cargo.lock`은 `montacut-core` dependencies 3줄 추가만 존재, 외부 패키지·버전 추가/변경 0).
- 무수정 준수: `engine/crates/montacut-ir/`, `engine/crates/montacut-cli/`, `engine/crates/montacut-bench/`, `src/`, `fixtures/synthetic/*`, `project.yaml`, `scaffold.lock.json`, `scripts/test-all.sh` 일체 무수정.

### 구현 파일 목록 (`engine/crates/montacut-core/`)
- [Cargo.toml](file:///Volumes/HDD1/AI-Software-Factory/projects/montacut/engine/crates/montacut-core/Cargo.toml)
- [src/lib.rs](file:///Volumes/HDD1/AI-Software-Factory/projects/montacut/engine/crates/montacut-core/src/lib.rs)
- [src/command.rs](file:///Volumes/HDD1/AI-Software-Factory/projects/montacut/engine/crates/montacut-core/src/command.rs) — `CoreError`, `ManualCommand`, `KeyboardIntent`, `PointerIntent`, `SessionViewIntent`, `CommandOutcome`, `PendingReason`, `project_pointer_to_frame`, `snap_pointer_time`, `normalize_keyboard`, `normalize_pointer`
- [src/impact.rs](file:///Volumes/HDD1/AI-Software-Factory/projects/montacut/engine/crates/montacut-core/src/impact.rs) — `ImpactPlan`, 5종 cross-boundary 의존성 탐지, 미분할 경계 탐지, `<=3f` 플래시 단편 탐지, Ripple shift 계산
- [src/lock.rs](file:///Volumes/HDD1/AI-Software-Factory/projects/montacut/engine/crates/montacut-core/src/lock.rs) — `ordered_codes`, `LockEngine::evaluate`, `LOCK-01~05`, `compute_signed_drift`, `find_sync_target_clip`, `RE_SELECT_RANGE_ONLY` vs `CMD_UNLOCK_HARD`, 쇼츠 상대 타이밍
- [src/manual.rs](file:///Volumes/HDD1/AI-Software-Factory/projects/montacut/engine/crates/montacut-core/src/manual.rs) — 16종 `ManualCommand` 시뮬레이션, `AI_GUARD` 직접 편집 지문 갱신 및 CPS 불변 검증
- [src/apply.rs](file:///Volumes/HDD1/AI-Software-Factory/projects/montacut/engine/crates/montacut-core/src/apply.rs) — 4-way rev/ID + `payload_hash`, 에셋 자격, 의존 분할, 원자적 `ReviewBundle.ops` 적용, `<=3f` Soft-Block, `AutoLock` 실체화(정규 정렬·CPS 유지)
- [src/diff.rs](file:///Volumes/HDD1/AI-Software-Factory/projects/montacut/engine/crates/montacut-core/src/diff.rs) — `DiffEngine::diff` / `diff_projects`, `PRESERVED_BY_SPLIT` 8조건+`preserve_clip_id`, `InvariantsCheck` 15개 지표, 결정적 `FirstMismatch`, `find_first_mismatch_against_expected`
- [src/history.rs](file:///Volumes/HDD1/AI-Software-Factory/projects/montacut/engine/crates/montacut-core/src/history.rs) — `CoreFourStates`, `HistoryFrame`, `IdempotentReceipt`, `PersistedLogEntry`, `PersistedEntryKind`, `SessionStateSnapshot`, `build_undo_payload`
- [src/session.rs](file:///Volumes/HDD1/AI-Software-Factory/projects/montacut/engine/crates/montacut-core/src/session.rs) — `Session` 상태 머신, `apply_view_intent`, `execute_manual/keyboard/pointer`, `apply_bundles`, `undo/redo`, U04 스냅샷/로그 리플레이 훅
- 통합 테스트 6종 (`tests/common/mod.rs`, `tests/mv_normal_flow.rs`, `tests/u03_counterexamples.rs`, `tests/shorts_cases.rs`, `tests/key_pointer_equiv.rs`, `tests/diff_and_invariants.rs`, `tests/history_undo_redo.rs`)

---

## 4. 반례·정상 흐름 및 불변식 증명 요약

- `MV_NORMAL_FLOW`: `MV-R0`, `MV-R1`, `MV-R1b`, `MV-R2` 전 구간 통과
  - V0 `state_hash`: `sha256:66ad61edc4104d96ceb6e1fe321d4269a88a74ce222319dc4b084617fecb4ee3`
  - V1 `frame_map_hash`: `sha256:efc206f878158ac7aa3e77f500d59b268c2ddca79d442b38340de2fd66f309ce` (`lock_table`·`CPS`·스팟·`PRESERVED_BY_SPLIT` 일치)
  - V2 `frame_map_hash`: `sha256:a7799b808f4b32c46a875bef9dee73a52f33b643d30f97eb6f8b825381589f61`
  - `Undo(V1 -> V0)` `state_hash`: V0 골든과 바이트 단위 일치
- `U03_INPUTS_CASES`: **12/12** (`u03_inputs.json` 전 항목 누락/중복 없이 검증)
- `CONFLICT_CODES_EMITTED`: **13/13** (IR §5.3 13개 진단 코드 전원 실측 방출 확인)
- `REJECTION_6STATE_IMMUTABLE`: **19 cases passed** (거부·ReviewPending 시 timeline/lock_table/CPS/active_branch_id/undo_stack/redo_stack 및 rev/audit_seq 불변)
- `SHORTS_CASES`: **6/6 passed** (`450f / 720,000 samples`, `LOCK-05` 4종 차단 + 가이드 트랙 export 누출 차단 + `[210,270)` 교체 + Undo 복원)
- `KEY_POINTER_EQUIV`: **9/9 ops identical** (Split/TrimStart/TrimEnd/RollEdit/RippleTrim/Overwrite/Insert/ReplaceSameLength/Delete 동일 `ManualCommand`·`CommandOutcome`·`ImpactPlan`·`DiffReport`·해시·스택) + `SessionViewIntent` 비-해시 격리
- `PRESERVED_BY_SPLIT_8`: **8/8 + `preserve_clip_id`**, **15/15 invariants**, `FirstMismatch` 시간→트랙 결정론 검증 완료

---

## 5. §5.1 검증 명령 실행 결과 (전부 exit 0)

원본 로그 저장 위치: `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u03/logs/`

| 순서 | 명령 | 결과 | 핵심 출력/카운트 | 로그 |
|---|---|---|---|---|
| 1 | `cargo fmt --all -- --check` | exit 0 | 포매팅 위반 0건 | `01_cargo_fmt.log` |
| 2 | `cargo test --offline -p montacut-core -- --nocapture` | exit 0 | 8 passed (unit 1 + integration 7), 0 failed | `02_core_test.log` |
| 3 | `cargo clippy --offline -p montacut-core --all-targets -- -D warnings` | exit 0 | 경고/오류 0건 | `03_core_clippy.log` |
| 4 | `cargo test --offline -p montacut-ir` | exit 0 | 51 passed, 0 failed | `04_ir_test.log` |
| 5 | `cargo test --offline --workspace` | exit 0 | 61 passed (bench 1 + cli 1 + core 8 + ir 51), 0 failed | `05_workspace_test.log` |
| 6 | `npm run check` | exit 0 | svelte-check 0 errors, 0 warnings | `06_npm_check.log` |
| 7 | `npm test` | exit 0 | 2 test files, 13 passed | `07_npm_test.log` |
| 8 | `npm run build:web` | exit 0 | `dist/web/` 빌드 완료 (`✓ built in 6.05s`) | `08_build_web.log` |
| 9 | `./scripts/test-all.sh` | exit 0 | npm 13 passed + Cargo workspace 전량 통과 | `09_test_all.log` |
| 10 | `git diff --check` | exit 0 | 공백/CRLF 오류 0건 | `10_git_diff_check.log` |

---

## 6. U04 인계 계약

`montacut-core`가 U04(저장/로드/`op_log.jsonl`/`snapshot.json`/`MV-X4-PROD`)에 노출하는 영속화 훅:
- `Session::export_snapshot_meta(&self) -> Result<SnapshotMeta, CoreError>`
- `Session::export_snapshot(&self) -> SessionStateSnapshot`
- `Session::from_snapshot(snap: SessionStateSnapshot) -> Result<Self, CoreError>`
- `Session::from_persisted(project, candidate_store, undo_stack, redo_stack, revision_log) -> Result<Self, CoreError>`
- `Session::replay_log_entry(&mut self, entry: &PersistedLogEntry) -> Result<Option<CommandOutcome>, CoreError>`
- `Session::undo_stack() / redo_stack() / revision_log() / attempt_log() / candidate_store() / max_issued_rev()`
