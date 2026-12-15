# Montacut DEV-U04 완료 보고 (`U04-DONE`)

- 기준 설계 정본: `design-collab/DEV-U04-SPEC-NEON.md` (§0 P1 복원 계약 `P1-R1~R6`, §7 `OPEN-R9-1~6` Neon 기본안 채택)
- 보완 설계 정본: `design-collab/DEV-U04-SPEC-ASTRA.md` (Neon 침묵 지점 보완)
- 작업 범위: `montacut-core` (`store`/`migrate`/`relink` + `history`/`session`/`apply`/`diff` 비파괴 보완), `montacut-cli`, `montacut-bench` (단일 U04 완주, 신규 외부 크레이트 0)

---

## 1. 기준 커밋과 환경

| 항목 | 실측 값 |
|---|---|
| U03 기준 커밋 (`HEAD`) | `f21b5a5ae774e0102c4782a7119be1c1bb547fab` (`f21b5a5`) |
| U04 로컬 커밋 | 이 문서(`docs/U04-DONE.md`)가 함께 포함되는 `main` 단일 로컬 커밋 (원격 추가·push 없음; 정확한 U04 커밋 해시는 커밋 직후 `design-collab/DEV-U04-DONE.md`에 병기) |
| Git 원격 수 (`git remote -v`) | `0` |
| OS / 커널 / 아키텍처 | macOS `26.4.1` (`BuildVersion 25E253`), `Darwin 25.4.0 arm64` (`aarch64`) |
| CPU / 코어 / 메모리 | `Apple M4 Max`, `16` cores, `68,719,476,736` bytes (`64 GiB`) |
| Rust 도구 | `rustc 1.93.1 (01f6ddf75 2026-02-11)`, `cargo 1.93.1 (083ac5135 2025-12-15)` |
| Node / npm | Node `v26.8.1`, npm `11.19.0` |
| `CARGO_TARGET_DIR` | `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target` (`engine/.cargo/config.toml`) |
| U04 런타임/로그/벤치 캐시 | `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u04/` |
| 무변경 보호 파일 SHA-256 (`shasum -a 256`) | `project.yaml`: `f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699`<br>`scaffold.lock.json`: `2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad`<br>`scripts/test-all.sh`: `73ac477883c34bb4d57653f265917f0334bdfcb54e8ed9307a8609821d686488` |
| 보호 경로 `git diff --name-only` | `engine/crates/montacut-ir/`, `src/`, `fixtures/synthetic/`, `scripts/test-all.sh`, `project.yaml`, `scaffold.lock.json` 전부 `0`줄 변경 |

---

## 2. 변경 경로와 의존성

### 2.1 수정 파일 (제품 기존 경로)
- `engine/crates/montacut-core/src/lib.rs` (70줄): `migrate`, `relink`, `store` 모듈 및 공개 API 재내보내기 추가
- `engine/crates/montacut-core/src/history.rs` (273줄): `PersistedEntryKind::{RegisterBranch, RelinkAsset}`, `FourStateHashes`, `four_state_hashes()`, `session_snapshot_hash()` 추가
- `engine/crates/montacut-core/src/apply.rs` (810줄): `ConflictCode::AssetOffline` 진단 시 영향 구간(`affected_ranges`) 및 재연결 권장 해상도(`suggested_resolutions`) 보강
- `engine/crates/montacut-core/src/diff.rs` (1626줄): `collect_mismatches_outside_allowed`, `compute_diff_ops`, `count_unapproved_overlap_frames`를 프레임 정렬 가능한 구간에서 $O(N \log N)$ 투포인터 스위프로 비파괴 최적화(비정수 프레임 레이트/오프셋은 기존 폴백 유지) + 등가성 단위 테스트 `sweep_diff_matches_naive_frame_scan_exactly`
- `engine/crates/montacut-core/src/session.rs` (1026줄): `four_state_hashes()`, `sync_virtual_media_status()`, `relink_asset()`, `propagate_asset_runtime_binding()`, `replay_log_entry()`, `replay_log_entry_verified()`(재열기 시 `ViolationKind::AssetOffline`을 구조적 손상에서 분리해 재연결 경로 허용)
- `engine/crates/montacut-cli/Cargo.toml`, `engine/crates/montacut-cli/src/main.rs` (65줄): 워크스페이스 기존 의존성(`serde`, `serde_json`, `sha2`) 연결 및 통합 CLI 엔트리포인트
- `engine/crates/montacut-bench/Cargo.toml`, `engine/crates/montacut-bench/src/main.rs` (155줄): 8트랙 벤치 CLI 엔트리포인트 (`run --scales --seed --iterations --out-dir`)
- `engine/Cargo.lock`: `montacut-cli`와 `montacut-bench`의 기존 워크스페이스 잠금 패키지(`serde`, `serde_json`, `sha2`) 링크 6줄만 추가(**신규 외부 크레이트 0건**, `--offline` 전 명령 통과)

### 2.2 신규 추가 파일
- `engine/crates/montacut-core/src/store.rs` (1405줄): 다세대 `CURRENT` + `generations/gen-NNNNNN/snapshot.json` + `op_log.jsonl`(SHA-256 해시 체인 + `log_end_bytes` + `oplog_session_summary_hash`) + `quarantine/` + `backups/` + `writer.lock`(`File::try_lock()`) + `CrashPoint` 훅 + `sync_all()` + 원자 이름바꾸기 5단계 커밋
- `engine/crates/montacut-core/src/migrate.rs` (473줄): `SchemaVersion`, `MigrateError`, `check_ir_schema_version`, `parse_project_bytes_with_version_gate`, `migrate_0_2_0_to_0_2_1`, `migrate_session_snapshot_fields_0_2_0`
- `engine/crates/montacut-core/src/relink.rs` (304줄): `VirtualMediaCatalog`, `VirtualMediaFile`, `MediaScanEntry`, `RelinkCandidate`, `RelinkRejectReason`(4종 거부), `RelinkReport`, `scan_virtual_media_status`, `relink_asset`
- `engine/crates/montacut-core/tests/store_persistence_and_migration.rs` (254줄) + `engine/crates/montacut-core/tests/fixtures/mv_v0_schema_0_2_0.json`
- `engine/crates/montacut-core/tests/crash_recovery_100.rs` (318줄)
- `engine/crates/montacut-core/tests/virtual_relink.rs` (372줄)
- `engine/crates/montacut-core/tests/property_10k.rs` (555줄)
- `engine/crates/montacut-cli/src/cli_diff.rs` (468줄), `engine/crates/montacut-cli/src/cli_store.rs` (487줄)
- `engine/crates/montacut-cli/tests/cli_diff_golden.rs` (310줄), `engine/crates/montacut-cli/tests/x4_prod_process.rs` (447줄)
- `engine/crates/montacut-bench/src/generator.rs` (669줄), `engine/crates/montacut-bench/src/runner.rs` (412줄)
- `engine/crates/montacut-bench/tests/bench_smoke.rs` (68줄)
- `docs/U04-DONE.md` (본 문서)

---

## 3. 명령별 종료 코드와 테스트 건수 표

원시 로그는 `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u04/logs/`에 보존했다.

| 순서 | 실행 명령 | Exit Code | 통과 / 실패 / 스킵 | 원시 로그 / 출력 |
|---|---|---|---|---|
| 1 | `(cd engine && cargo fmt --all -- --check)` | `0` | 포맷 검사 통과 | `01_fmt.log` |
| 2 | `(cd engine && cargo clippy --offline --workspace --all-targets -- -D warnings)` | `0` | 경고 0건 (`montacut-ir/core/cli/bench` 전 타겟) | `02_clippy.log` |
| 3 | `(cd engine && cargo test --offline -p montacut-ir)` | `0` | `51 passed / 0 failed / 0 ignored` (unit 1 + 7 통합) | `03_test_ir.log` |
| 4 | `(cd engine && cargo test --offline -p montacut-core -- --nocapture)` | `0` | `15 passed / 0 failed / 0 ignored` (unit 2 + 11 통합) | `04_test_core.log` |
| 5 | `(cd engine && cargo test --offline -p montacut-cli -- --nocapture)` | `0` | `3 passed / 0 failed / 0 ignored` (unit 1 + 2 통합) | `05_test_cli.log` |
| 6 | `(cd engine && cargo test --offline -p montacut-bench -- --nocapture)` | `0` | `2 passed / 0 failed / 0 ignored` (unit 1 + 1 통합) | `06_test_bench.log` |
| 7 | `(cd engine && cargo test --offline --workspace)` | `0` | `71 passed / 0 failed / 0 ignored` (`bench 2 + cli 3 + core 15 + ir 51`) | `07_test_workspace.log` |
| 8 | `(cd engine && cargo build --offline --release -p montacut-cli -p montacut-bench)` | `0` | release 바이너리 2종 빌드 (`22.20s`) | `08_release_build.log` |
| 9 | `(cd engine && cargo run --offline --release -p montacut-bench -- run --scales 100,400,500,1000 --seed 20261215 --iterations 25 --out-dir .../bench)` | `0` | 4규모 × 8연산 × 25반복 완료 | `09_bench_run.log`, `bench/m1-bench-*.json` |
| 10 | `(cd engine && cargo run --offline --release -p montacut-cli -- diff --before ../fixtures/synthetic/exchange/mv_v0.project.json --after ../fixtures/synthetic/exchange/mv_v1.project.json --allowed 300:420 --expected ../fixtures/synthetic/expected/mv_v1.json)` | `0` | `all_15_invariants_clean: true`, `expected_match: true` | `10_cli_diff_v0_v1.log` |
| 11 | `(cd engine && cargo run --offline --release -p montacut-cli -- diff --before ../fixtures/synthetic/exchange/mv_v1.project.json --after ../fixtures/synthetic/exchange/mv_v2.project.json --allowed 840:900 --expected ../fixtures/synthetic/expected/mv_v2.json)` | `0` | `all_15_invariants_clean: true`, `expected_match: true` | `11_cli_diff_v1_v2.log` |
| 12 | `./scripts/test-all.sh` (`npm run check` + `npm test` + `npm run build:web` + `cargo test --workspace`) | `0` | svelte-check `0 err/0 warn` + Vitest `13 passed` (`2 files`) + Vite `114 modules` + Cargo `71 passed` | `12_test_all.log` |
| 13 | `git diff --check` | `0` | 공백/충돌 마커 0건 | 표준출력 비어 있음 |

---

## 4. 별도 프로세스 `MV-X4-PROD` 대조표

실제 OS 자식 프로세스 `montacut-cli`를 순차 기동해(`engine/crates/montacut-cli/tests/x4_prod_process.rs`) 생성·적용·Undo/Redo 꼬리 재생·거부 보존·CLI 재연결을 검증했다 (`X4_PROD_MULTIPROCESS: MV-X4-PROD-A/B/C + CLI relink reject/accept PASS`).

| 단계 (별도 프로세스) | CLI 호출 / 플래그 | `rev` / `audit_seq` / `active_branch_id` | 해시 / 상태 대조 | `CandidateStore` / `RejectionLog` / 비고 |
|---|---|---|---|---|
| Proc 1 (`init`) | `store init --dir store_a --project mv_v0.project.json` | `rev=0` | `state_hash == mv_v0` (`sha256:66ad61edc4104d96ceb6e1fe321d4269a88a74ce222319dc4b084617fecb4ee3`) | gen-000001 스냅샷 생성 |
| Proc 2 (`MV-R1`) | `store apply` (`--intent/--branch/--request`, 스냅샷 저장) | `rev=1`, `audit_seq=1` | `frame_map_hash == mv_v1` (`sha256:efc206f878158ac7aa3e77f500d59b268c2ddca79d442b38340de2fd66f309ce`) | `status=COMMITTED`, Undo/Redo 스택 저장 |
| Proc 3 (`MV-X4-PROD-A`) | `store undo --no-snapshot` | `rev=0`, `audit_seq=2` | `state_hash == mv_v0` 복원 | `op_log.jsonl` 꼬리에만 기록 |
| Proc 4 (`MV-X4-PROD-A`) | `store redo --no-snapshot` | `rev=1`, `audit_seq=3` | `state_hash == r1_state`, `frame_map_hash == mv_v1` 복원 | `op_log.jsonl` 꼬리 재생으로 동일 복원 |
| Proc 5 (`MV-X4-PROD-C`) | `store apply` (`MV-R2`, `--no-snapshot`) | `rev=2`, `audit_seq=4`, `br_r2_L` | `frame_map_hash == mv_v2` (`sha256:a7799b808f4b32c46a875bef9dee73a52f33b643d30f97eb6f8b825381589f61`) | 스냅샷 생략 + 로그 꼬리 기록 |
| Proc 6 (`inspect --store`) | `inspect --store store_a` | `rev=2`, `audit_seq=4`, `br_r2_L` | 4종 개별 해시·`state_hash`·`frame_map_hash`·`session_hash` Proc 5와 100% 일치 | `replayed_tail_entries >= 3`, `candidate_store_count == 2` |
| Proc 7 (`MV-X4-PROD-B`) | `store apply` (잠긴 `clp_expr_F` `[240,300)` 타겟) | `rev=2`, `audit_seq=4` 불변 | `status=REJECTED`, 6종 불변(4종 해시·스냅샷 해시 동일) | `rejection_log` 기록 후 후속 재열기 보존 |
| Proc 8 (`CLI Relink Reject`) | `store relink --asset-id ast_end_L --sha256 bad...` | 변경 없음 | `exit code 2` 반환, 자산/타임라인 무변경 | 오재연결 Fail-Closed 확인 |
| Proc 9~10 (`CLI Relink Accept` + `status`) | `store relink --new-rel-path relink/cli_relinked_L.frames --no-snapshot` 후 `store status` | `rev=2`, `audit_seq=4` 유지 | `status=RELINKED`, `new_status=online`, 4종 해시(`r2_four`) 동일, 새 `rel_path` 영속화 | `op_log` 꼬리 재생으로 경로/온라인 복원 |

`V0→V1`, `V1→V2` 기준 해시 원시값(`10_cli_diff_v0_v1.log`, `11_cli_diff_v1_v2.log`):
- `mv_v0`: `timeline_state_hash=sha256:0fd7a3110fad1280f42f12aff0fbb9e38e81784d9d37ec7be4462518512ceabe`, `lock_table_hash=sha256:6cf79165b475db3790522bce7bd0c125b89fa9e8179e70ff57630eda39c7575e`, `cumulative_protected_set_hash=sha256:ab6b7ce8fd0faca42a2d4c8105243d4f45220e0a431824546ba2190d21940e44`, `active_branch_pointer_hash=sha256:c74e111ce2a85da7aa2bf8f0e0290d37b79c3a66b22ae31702bfdd7a2d486d0c`, `state_hash=sha256:66ad61edc4104d96ceb6e1fe321d4269a88a74ce222319dc4b084617fecb4ee3`, `frame_map_hash=sha256:efe1c4d2690c376cd2a08082ac3fd8ad0f36587b2cb9e38f85d3a98caf2c333b`
- `mv_v1`: `timeline_state_hash=sha256:61881919bef105e4dfb03889811bad0059241b5a1c6325b62b0f7c57aa254a0a`, `lock_table_hash=sha256:b5358219d5b8d508c9cf4c5d6a1910dbdd6ccf9f2ea78f66756e0628070e7396`, `cumulative_protected_set_hash=sha256:92a283b3d2d928b0b46628699d81dd82c76417516769ccde2e6abb76aae212f2`, `active_branch_pointer_hash=sha256:6193dacc8787cc516902f285bc7815bdf2ac26b1fa9ee2b2fc0969c874381534`, `state_hash=sha256:4134606304f9b014e51671da9d4d7c7848af26cf06be40b0aada46b97728df10`, `frame_map_hash=sha256:efc206f878158ac7aa3e77f500d59b268c2ddca79d442b38340de2fd66f309ce`
- `mv_v2`: `timeline_state_hash=sha256:27ac444a1e2f065a47516f99efc72085a93b2ff9934186589d53f818e9aa8145`, `lock_table_hash=sha256:10385c181024d3dbca4ece6d7f58e98a14d22914087c28e23b1e5d6ead0c7a7b`, `cumulative_protected_set_hash=sha256:e1a5da66cc05cbfee1ea4281cb346e353a94af69b953228482eb4eddd7ddd89b`, `active_branch_pointer_hash=sha256:3245789c40200e993c8aff2a7d1e2386485b2c2abfa56a03130bdcdab87cca33`, `state_hash=sha256:1c32c80b9515e50dd1ed26c6ff8fe05d9c9ca4ed166fc095f459278ab6246f86`, `frame_map_hash=sha256:a7799b808f4b32c46a875bef9dee73a52f33b643d30f97eb6f8b825381589f61`

---

## 5. 크래시·중단 100회 & 스키마 호환 결과표

### 5.1 `CRASH_RECOVERY_100` (`crash_recovery_100.rs`, `seed=20261215`)
출력: `CRASH_RECOVERY_100: 100/100 PASS (seed=20261215, quarantine_verified=73, negative_control=UnrecoverableCorruption)`

| 장애 유형 | 반복 횟수 | 검증 내용 | 복구 결과 |
|---|---|---|---|
| Mode 0: `TruncateOpLogMidLine` | `20` | `op_log.jsonl` 중간 절단/꼬리 손상 시 마지막 유효 접두사까지 재생·해시 체인 검증 | `20/20` PASS |
| Mode 1: `TruncateSnapshotTmp` | `15` | `snapshot.json.tmp` 반만 쓴 고아 `.tmp` 격리 및 유효 세대 유지 | `15/15` PASS (격리 SHA 확인) |
| Mode 2: `StopBeforeCurrentRename` | `20` | `CrashPoint::BeforeCurrentRename`에서 중단 후 직전 확정 세대+꼬리로 복원 | `20/20` PASS |
| Mode 3: `CURRENT` 누락/손상 | `15` | `CURRENT` 파일 손상/유실 시 유효 세대 내림차순 스캔 폴백(+손상 바이트 격리) | `15/15` PASS |
| Mode 4: 최신 세대 `snapshot.json` 손상 | `20` | 최신 세대 `quarantine/` 이관 후 이전 확정 세대 폴백 + `op_log` 꼬리 재생 | `20/20` PASS (격리 SHA 확인) |
| Mode 5: `AfterOpLogSyncBeforeSnapshot` + 꼬리 손상 바이트 | `10` | 스냅샷 쓰기 전 중단 + 오염 바이트 주입 후 격리·재열기·Split/Undo/Redo/재저장 | `10/10` PASS (격리 SHA 확인) |
| **합계 및 음성 대조군** | **`100` (+대조 `1`)** | 손상 바이트 `quarantine/` SHA-256 일치 `73`건 직접 확인; 모든 세대 파괴 시 `StoreError::UnrecoverableCorruption` Fail-Closed | **`100/100` PASS + 음성 대조 PASS** |

### 5.2 `SCHEMA_COMPAT` (`store_persistence_and_migration.rs`)
출력: `SCHEMA_COMPAT: 0.2.0->0.2.1 PASS, unsupported=[0.1.0,0.3.0,1.0.0,unknown] REJECT`

- `montacut-ir/0.2.0` 시편 (`tests/fixtures/mv_v0_schema_0_2_0.json`): `0.2.1` 스키마로 자동 변환 후 `mv_v0.project.json`과 `state_hash` / `frame_map_hash` 동일 일치, `validate_project` 오류 0건, 변환 전 원본 바이트는 `backups/`에 SHA-256 동일 보존.
- 미지원 스키마 4종 (`montacut-ir/0.1.0`, `montacut-ir/0.3.0`, `montacut-ir/1.0.0`, `unknown`): 조용한 무시·추측 변환 없이 `StoreError::UnsupportedSchema` / `MigrateError::UnsupportedVersion`으로 Fail-Closed 거부.
- 다세대 저장 및 동시성 (`store_multigen_oplog_tail_idempotence_and_lock_contention`): `gen-000001`→`gen-000002` + `op_log` 꼬리 재생 멱등성 + `writer.lock` 점유 중 `StoreError::LockContention` 차단 PASS.

---

## 6. 가상 누락·재연결 & 무작위 프로퍼티 10,000회 결과표

### 6.1 `VIRTUAL_RELINK` (`virtual_relink.rs`)
출력: `VIRTUAL_RELINK: MV-R1b + Offline/HashMismatch(AssetOffline) + 4-Reject + ValidRelink + Undo/Redo/Reopen PASS`

| 단계 | 시나리오 | 기대/실측 결과 |
|---|---|---|
| 누락/변조 감지 | `ast_end_L`, `ast_dance_D` 누락(`Offline`) + `ast_conn_B` 해시 변조(`HashMismatch`), 4종 해시는 불변 유지 | 상태 전환 감지 + 해시 불변 PASS |
| 오프라인 작업 차단 | `MV-R2` `ApplyBundles` 및 오프라인 클립 `SplitClip` 시도 | `ConflictCode::AssetOffline` 거부 + 6종 불변 PASS |
| 오재연결 거부 4종 | (1) `HashMismatch`, (2) `MediaKindMismatch`(Audio→Video), (3) `DurationInsufficient`, (4) `TimebaseMismatch`(24fps→30fps) | `4/4` `RelinkError::Rejected` Fail-Closed PASS |
| 정재연결·편집·재열기 | 유효 후보로 3자산 `commit_relink_asset` → `lock_table`/`CPS`/`frame_map_hash` 보존 → `MV-R2` 커밋 → Undo/Redo → 스토어 재열기 | `Online` + 새 `rel_path` 보존 + `MV-R2` 해시 복원 PASS |

### 6.2 `PROPERTY_10K` (`property_10k.rs`, `seed=20261215`)
출력: `PROPERTY_10K: ops_executed >= 10000 (actual=10000, committed=4917), violations == 0, seed == 20261215`

- 구성: `MV` 트랙 `8,000`회(`seed=20261215`) + `SHORTS` 트랙 `2,000`회(`seed=20261215 ^ 0x5555_AAAA`) = 총 `10,000`회(`committed=4,917`, 나머지 규칙 거부/`Rejected` 시 6종 불변 검증).
- 매 스텝 검증: 수동 편집(Split/Trim/Roll/Slide/Ripple)·AI 분기 적용·잠금 추가/해제·Undo/Redo·가상 누락/재연결·주기적 다세대 스냅샷 저장 및 재열기(`epoch` 저장 후 `open` 시 `four_state_hashes` 및 `session_snapshot_hash` 동치) 전 과정에서 `audit_seq` 단조 증가, 구조 불변 위반 `0`건, 마스터 오디오 무결성/가이드 export 비활성/`UnusableQuarantined` 배치 금지 전수 통과.

---

## 7. `montacut-cli diff` `V0→V1`·`V1→V2` 15불변 & 최초 차이 대조표

(`cli_diff_golden.rs` + 릴리스 바이너리 실측 `10_cli_diff_v0_v1.log`, `11_cli_diff_v1_v2.log`)

### 7.1 정상 전이 (`exit code 0`, `expected_match == true`)

| 불변 지표 (15종) | `V0 → V1` (`--allowed 300:420`) | `V1 → V2` (`--allowed 840:900`) |
|---|---|---|
| `outside_allowed_range_frame_diffs` | `0` | `0` |
| `cumulative_lock_violations` | `0` | `0` |
| `locked_clip_id_changes` | `0` | `0` |
| `gap_frames_introduced` | `0` | `0` |
| `overlap_frames_introduced` | `0` | `0` |
| `freeze_pad_frames_introduced` | `0` | `0` |
| `reverse_ripple_events` | `0` | `0` |
| `duration_delta_frames` | `0` | `0` |
| `unapproved_speed_changes` | `0` | `0` |
| `unconfirmed_new_flash_frames_detected` | `0` | `0` |
| `unusable_take_selected` | `0` | `0` |
| `embedded_video_audio_unmuted` | `0` | `0` |
| `guide_audio_export_leaks` | `0` | `0` |
| `master_audio_integrity_equal` | `true` | `true` |
| `all_tracks_outside_allowed_hash_equal` | `true` | `true` |
| `first_mismatch` / `all_15_invariants_clean` | `null` / `true` | `null` / `true` |

### 7.2 결함 주입 6종 (`cli_diff_golden.rs`, 전원 `exit code 2`)
1. **Fault 1 (`outside_allowed_range_frame_diffs`)**: 잠긴 `clp_vocal_S [600,840)` `src_range` 1f 이동 → `exit 2`, `first_mismatch.track_id == "trk_v1"`, `at_time.num == 600`
2. **Fault 2 (`locked_clip_id_changes`)**: `clp_expr_F` ID 개명 → `exit 2`, `locked_clip_id_changes > 0`
3. **Fault 3 (`guide_audio_export_leaks`)**: `trk_a_vocal_guide.export_enabled = true` → `exit 2`, `guide_audio_export_leaks > 0`
4. **Fault 4 (`embedded_video_audio_unmuted`)**: `clp_conn_B.audio_link.muted = false` → `exit 2`, `embedded_video_audio_unmuted > 0`
5. **Fault 5 (`cumulative_lock_violations`)**: 승인 없이 CPS `lck_expr_F` 제거 → `exit 2`, `cumulative_lock_violations > 0`
6. **Fault 6 (`unapproved_speed_changes`)**: `clp_dance_A_front` 2배속/`speed_approved=false` → `exit 2`, `unapproved_speed_changes > 0`

---

## 8. `montacut-bench` 100/400/500/1,000컷 원시 수치 요약 및 파일 경로

실행 환경: `--release`, Apple M4 Max (16 cores), macOS `aarch64`, `rustc 1.93.1`, `seed=20261215`, `warmup=3`, `iterations=25`, 8트랙 (`tracks=8`).

원시 JSON 출력:
- `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u04/bench/m1-bench-100.json`
- `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u04/bench/m1-bench-400.json`
- `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u04/bench/m1-bench-500.json`
- `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u04/bench/m1-bench-1000.json`
- `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u04/bench/m1-bench-all.json`

규모 메타데이터:
- **100 cuts**: `5,847 frames` (`194.9s`), `clips=136`, `locks=21`, `snapshot_bytes=534,991 B`, `oplog_1op=847 B`
- **400 cuts**: `24,032 frames` (`801.1s`), `clips=533`, `locks=81`, `snapshot_bytes=1,989,098 B`, `oplog_1op=847 B`
- **500 cuts**: `30,020 frames` (`1000.7s`), `clips=666`, `locks=101`, `snapshot_bytes=2,476,381 B`, `oplog_1op=847 B`
- **1,000 cuts**: `59,470 frames` (`1982.3s`), `clips=1328`, `locks=201`, `snapshot_bytes=4,902,250 B`, `oplog_1op=847 B`

### 연산별 지연 실측 (`ms`, `p50 / p95 / p99 / max`)

| 연산 (`operation`) | 100 cuts | 400 cuts | 500 cuts | 1,000 cuts |
|---|---|---|---|---|
| `validate_project` | 1.902 / 2.067 / 2.091 / 2.091 | 12.727 / 13.392 / 13.753 / 13.753 | 17.530 / 18.859 / 19.763 / 19.763 | 54.281 / 56.802 / 58.620 / 58.620 |
| `canonical_state_hash` | 2.722 / 2.991 / 3.221 / 3.221 | 11.235 / 11.833 / 13.463 / 13.463 | 13.741 / 15.016 / 15.252 / 15.252 | 28.328 / 30.705 / 34.689 / 34.689 |
| `frame_map_hash` | 1.483 / 1.567 / 1.620 / 1.620 | 5.802 / 6.148 / 6.272 / 6.272 | 7.160 / 7.688 / 7.699 / 7.699 | 14.396 / 15.344 / 17.510 / 17.510 |
| `diff_engine` (`diff.rs` 최적화 후) | 0.255 / 0.273 / 0.275 / 0.275 | 0.959 / 1.059 / 1.181 / 1.181 | 1.161 / 1.295 / 1.380 / 1.380 | 2.290 / 2.862 / 2.979 / 2.979 |
| `manual_edit_and_lock_eval` | 12.182 / 12.756 / 12.813 / 12.813 | 54.257 / 57.445 / 58.341 / 58.341 | 68.449 / 70.692 / 73.091 / 73.091 | 160.496 / 173.204 / 176.795 / 176.795 |
| `apply_bundles` | 14.909 / 15.594 / 15.722 / 15.722 | 64.879 / 68.525 / 71.045 / 71.045 | 82.348 / 87.432 / 87.896 / 87.896 | 189.963 / 198.848 / 200.541 / 200.541 |
| `undo_redo` | 8.513 / 8.928 / 9.057 / 9.057 | 34.455 / 36.868 / 37.061 / 37.061 | 42.092 / 45.485 / 45.709 / 45.709 | 86.793 / 90.276 / 92.027 / 92.027 |
| `store_init_commit_save_open` | 148.157 / 156.110 / 162.047 / 162.047 | 459.835 / 514.211 / 1050.763 / 1050.763 | 552.021 / 567.731 / 587.858 / 587.858 | 1136.535 / 1169.648 / 1172.143 / 1172.143 |

참고: macOS `File::sync_all()`은 `F_FULLFSYNC`를 호출한다(벤치 스크래치 임시 저장소는 내장 NVMe `std::env::temp_dir()`에서 측정하고 최종 JSON은 외장 `--out-dir`에 기록; `diff_engine`은 1,000컷/59,470프레임 기준 p50 `2.290ms`로 서브-3ms 달성).

---

## 9. Astra vs Neon 충돌·보완 해소 및 U05 인계

### 9.1 Astra vs Neon 6개 경계 채택 결과 (Muse 채택 기준)

| ID | 채택(Neon 정본 우선) | Astra 보완/차이 지점 해소 |
|---|---|---|
| `OPEN-R9-1` | `CURRENT` + `generations/gen-NNNNNN/snapshot.json` + `op_log.jsonl` + `quarantine/` + `backups/` 다세대 구조 채택 | Astra의 `writer.lock` 배타 권고 잠금(`File::try_lock()`)을 보완 채택해 동시 쓰기 `StoreError::LockContention` 차단 |
| `OPEN-R9-2` | `PersistedLogEntry` 기반 명령 재생형 + 라인 SHA-256 해시 체인 + `expected_state_hash`/`expected_frame_map_hash` | Astra의 `log_end_bytes`·요약 해시(`oplog_session_summary_hash`) 보완으로 긴 Undo/Redo 스택에서도 `O(1)` 꼬리 기록 유지 |
| `OPEN-R9-3` | `montacut-ir/0.2.0 -> 0.2.1` IR 전수 마이그레이션 + `backups/` 원본 보존 채택 | Astra의 store 포맷 버전 단독 분기 대신 IR 스키마 게이트와 함께 일관 검사 |
| `OPEN-R9-4` | 통합 `montacut-cli` (`diff`/`validate`/`inspect`/`store`) + `diff` 종료 코드 `0/2/1` 채택 | Astra의 `--scope` 필터 옵션을 `diff` JSON 리포트 보조 필터로 수용 |
| `OPEN-R9-5` | 8트랙 100/400/500/1,000컷 `--release` 벤치 + `diff.rs` $O(N \log N)$ 투포인터 스위프 최적화 포함 | Astra의 nearest-rank 백분위수(`ceil(p * n)`) 산출식 보완 적용 |
| `OPEN-R9-6` | 단일 U04 완주(분할 없음) 채택 | — |

### 9.2 남은 제약 및 U05 (`montacut-media`) 인계 목록
- **의도적 보류(U05+)**: 실미디어 `ffprobe` 메타 추출, 실제 파일 스트리밍 SHA-256 검증, VFR PTS 맵, 프록시/파형 생성, FFmpeg 로컬 결정적 렌더, UI(Svelte) 직접 연동.
- **U05 즉시 접속 계약**:
  - `montacut_core::relink::{VirtualMediaFile, RelinkCandidate, RelinkReport, relink_asset, scan_virtual_media_status}` 순수 값 타입에 `ffprobe` + 스트리밍 SHA-256 결과를 채워 그대로 주입 가능.
  - `ProjectStore::open`으로 복원된 `GenerationMeta`(`rev`, `state_hash`, `frame_map_hash`)와 `validate_project` 결과를 `RenderRecipe` 착수 게이트로 재사용 가능.
  - `montacut-cli`는 기존 `diff`/`validate`/`inspect`/`store` 아래 `ingest`/`render`/`verify-render` 서브커맨드를 충돌 없이 확장 가능.
