# Montacut DEV-U09 완료 보고 (후보 생성: 3단 AI 솔버)

- 작성일: 2026-12-16 KST
- 작업 머신: 맥 1호기 (코드 작성 및 정적 확인만 수행; 테스트·빌드·렌더는 맥 2호기 `PENDING_MAC2_REVERIFY`)
- 기준 커밋(작업 전): `986e6a1d4037c18a489dcf95cd9f29b807cc3c20` -> `6c590ab` (`feat(u09)`) -> `DEV-U09-FIX` 후속 로컬 수정 커밋
- 실행 정본: `design-collab/DEV-U09U11-SPEC-NEON.md` (§1, OPEN-R14-4/5/6), 보완: `DEV-U09U11-SPEC-ASTRA.md` (§1·2·4·5), `BOSS-DECISIONS.md`

---

## 1. 구현 요약 (`montacut-solver` + `montacut-cli solve*`)

1. **`montacut-solver` 신규 크레이트 (`engine/crates/montacut-solver/`)**:
   - `Cargo.toml`: `montacut-ir`, `montacut-core`, `serde`, `serde_json`, `sha2`만 사용 (신규 외부 크레이트 0건).
   - `src/stage1.rs`:
     - `Stage1Overrides` (`beat_offset_frames`, `manual_beats`, `delete_beat_ids`, `vocal_anchor_overrides`, `segment_tag_overrides`, `require_explicit_tags`).
     - 순수 Rust 16-bit PCM WAV 에너지 플럭스 온셋 추출기 (`BeatGridStatus::Missing` -> `PartialCuesOnly` + `beat_grid_unverified = true`).
     - 격리(`UnusableQuarantined`)·오프라인(`status != Online`)·비선택(`ReserveUnselected`/`ReferenceIsolated`)·`Usability::Unusable` 태그 차단 게이트 + 명시적 태그가 없는 `ActiveValid+Online` 자산 암묵 세그먼트 폴백(단 `Unusable` 명시 시 차단 유지).
   - `src/stage2.rs`:
     - `validate_ruleset_gate` (`montacut_ir::lint::lint_ruleset` + 비어있지 않음/양수 분수 검증). 실패 시 Stage 3 미진입(`stage3_entered=false`).
     - 타임스탬프·프레임 필드가 타입 구조상 0개인 `Stage1Summary`, `AbstractHypothesisPlan`, `PlannedSlotIntent`, `IntentPlannerPlugin` 트레잇 및 오프라인 A/B 규칙 플래너 `OfflineRulePlanner` + 플러그인 장애 시 자동 폴백(`planner_fallback_used=true`).
   - `src/stage3.rs`:
     - `BTreeMap`/`BTreeSet` 전용 결정적 제약 검증 및 유한 DFS(`DEFAULT_SEARCH_NODE_BUDGET = 100_000`), 분할 슬롯 연속 동일 에셋 금지.
     - 전 후보 `apply_bundles_on_clone` + `DiffEngine::diff_with_confirmations`(15 불변식) + 개별 번들 단독 적용 검증 + A/B `frame_map_hash` 상이 보장 + 제2안 불능 시 `SingleSolution` + 불능 `NoSolutionReport`(20건 `IMP-01`~`IMP-20`).
   - `src/baseline.rs`: `D_beat_role_only` 탐욕 기준선 및 AI vs 기준선 비교 지표(`BranchQualityMetrics`, `BaselineComparisonReport`, 정수/퍼밀 표현으로 `canonical_sha256` 무결성 유지).
   - `src/bench.rs`: 500개 에셋·1,500개 태그·8개 트랙·20개 잠금 합성 프로젝트 생성기 및 `ruleset_only` / `full_search` `p50/p95/p99/max` 측정기.
   - `src/lib.rs`: `run_solver_pipeline`, `run_solver_with_budget`, `SolverResult`, `SolverOutcomeKind`.
   - `tests/`: `solver_determinism.rs`, `solver_impossible_20.rs`, `solver_bench_500.rs`.
2. **`montacut-cli` 확장 (`engine/crates/montacut-cli/`)** (`OPEN-R14-5` U09 단독 소유):
   - `src/cli_solver.rs`, `src/main.rs`: `solve`, `solve-compare`, `solve-bench`, `solve-verify` 서브커맨드 추가 (`ManualCommand` 소진 `match` 없음 -> U11 호환).
   - `tests/cli_solver_e2e.rs`: `solve` -> `store init` + `store apply`(U10 호환) -> `solve-verify` -> `solve-compare` -> `solve-bench --pool 500 --repeat 5` E2E 테스트.
3. **문서 & 하네스**:
   - `docs/AI-SOLVER-PIPELINE.md` (P2 3단 계약 정본 생성)
   - `scripts/u09/run_u09_evidence.mjs` (맥 2호기 워치독 포함 `U09-A01`~`U09-A07` 수집 하네스)

---

## 2. 맥 1호기 정적 확인 완료 내역

- `git diff --check` / `git diff --cached --check`: 공백/충돌 오류 0.
- Python 정적 교차 검증 (`montacut-ir`/`montacut-core` 대비 열거형 variant 36종·구조체 리터럴 69종·공개 API 시그니처): 불일치 0.
- 참고: 현재 맥 1호기 PATH에는 `node` 미설치(`run_u09_evidence.mjs`는 `6c590ab` 이후 무수정).
- 보호 5개 파일 SHA-256 해시 변조 0 확인:
  - `project.yaml`: `f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699`
  - `scaffold.lock.json`: `2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad`
  - `scripts/test-all.sh`: `73ac477883c34bb4d57653f265917f0334bdfcb54e8ed9307a8609821d686488`
  - `package.json`: `6ab88c87852ba1424d896b5779dec60e42ff413e5b016fb9f3e19a2bce28b648`
  - `package-lock.json`: `0542e735d5a189589568244d853178ba0335450757c02c1140307b0936beca8e`

### 2-1. `DEV-U09-FIX` 컴파일 오류 수정 내역 (대상: `HEAD 6c590ab` 맥 2호기 실패 건)

맥 2호기 독립 검수(`test-u09-6c590ab.log`)에서 보고된 `montacut-solver` 및 테스트/CLI 컴파일 오류를 `montacut-ir`·`montacut-core` 실제 정의에 맞춰 솔버·테스트 쪽에서만 수정하였다(IR/core/desktop/fixtures 무수정, 테스트 단언/스펙 완화 없음, 상세 커밋 해시 및 표는 `design-collab/DEV-U09-FIX-DONE.md` 참조):
- `engine/crates/montacut-solver/src/lib.rs`: `SolverError::Serialization(String)` variant 및 `Display` 분기 추가.
- `engine/crates/montacut-solver/src/stage1.rs`: `video_f >= target_duration_frames as i128` 비교 타입 일치 (`i128` vs `i64`).
- `engine/crates/montacut-solver/src/stage3.rs`: `materialize_branch`의 `next_clip_id`/`next_lock_id` 클로저 `id_seq` 중복 가변 대여(`E0499`/`E0503`)를 순수 헬퍼 `next_unique_id`로 분리해 해소(ID 포맷 불변).
- `engine/crates/montacut-solver/src/baseline.rs`: 존재하지 않는 `InvariantsCheck.hard_lock_violations` 제거 -> `inv.cumulative_lock_violations.max(0) as usize`, `TrackKind::Video|Overlay` -> `montacut_ir::framemap::is_video_kind(t.kind)`, 미사용 `TrackKind` import 정리.
- `engine/crates/montacut-solver/src/bench.rs`, `tests/solver_determinism.rs`, `tests/solver_impossible_20.rs`, `engine/crates/montacut-cli/tests/cli_solver_e2e.rs`: `TrackKind::Video`/`Overlay` -> `TrackKind::VideoPrimary`/`VideoOverlay`, `quarantine_reason`/`unusable_reason` 문자열 `.into()` -> `QuarantineReason::{Artifact,Blur,Other}`, `beat_in_bar` `u32` -> `i64`, `MarkerSource::Human` -> `MarkerSource::Manual`.

(`PENDING_MAC2_REVERIFY`: 맥 2호기 재검증 전까지 빌드/테스트 통과 선언 금지)

### 2-2. DEV-U09-FIX2 (솔버 IMP-20 / 디버그 solve-bench 지연·진단 수정)

맥 2호기 검수(`test-u09fix-33ffdcc.log`)에서 확인된 테스트 실패 2건을 각각 근본 원인 추적 후 스펙/테스트 단언 완화 없이 수정하였다(상세 분석 및 커밋 해시는 `design-collab/DEV-U09-FIX2-DONE.md` 참조):
- **실패 1 (`imp_20_single_feasible_solution_reports_blockers_without_fake_second_branch`)**:
  - 원인: `engine/crates/montacut-solver/src/stage3.rs`의 `solve_single_hypothesis`가 가설 A(`forbidden_fm_hash == None`)에서 유일한 유효 후보가 기존 타임라인과 동일한 `frame_map_hash`(`ver.frame_map_hash == before_fm_hash`)를 생성하면 fallback 없이 폐기하고 `Err`를 반환해 `NoSolution`으로 빠졌다.
  - 수정: 가설 A에서 비동일(`ver.frame_map_hash != before_fm_hash`) 분기를 우선 선택하되, 모든 유효 조합이 `before_fm_hash`와 일치하는 단일 해법 경우 첫 번째 검증된 유효 분기를 `fallback_identity_branch`로 유지·반환하도록 수정. 가설 B(`forbidden_fm_hash == Some(...)`)는 대조 해시 충돌(`blocked_by_contrast_hash`)을 명확히 보고해 `Stage3Outcome::SingleSolution` + `NO_CONTRASTING_VALID_CANDIDATE` blocker를 방출한다.
- **실패 2 (`cli_solve_store_apply_verify_compare_and_bench_e2e` 내 `solve-bench` exit 2 + 빈 오류 메시지)**:
  - 원인 (실패 1과 별개 원인): (a) `engine/crates/montacut-solver/src/stage1.rs`의 `stage1_sha256` 계산이 `to_value(&prepared)` + `canonical_normalized`로 ~53,000개 `serde_json::Value` 노드를 할당·복제·정규화했고 `stage3.rs`의 `build_slot_candidates`·`verify_branch_on_clone`가 다수의 `BTreeSet`/`String` 할당 및 단일 번들 중복 적용 검증을 수행하여, `cargo test --workspace` 디버그(`opt-level = 0`) 바이너리에서 `ruleset_only` p95(`<= 100ms`) 및/또는 `full_search` p95(`<= 500ms`) 목표를 초과함(`overall_pass == false`). (b) `montacut-cli`의 `run_solve_bench`가 `!report.overall_pass`일 때 `stderr` 없이 `Ok(2)`를 반환해 E2E 테스트 실패 메시지가 비어 나옴.
  - 수정: `stage1.rs`에 스트리밍 `Sha256Writer`를 도입해 `state_hash(&prepared)` + ID 정렬된 `assets`/`segment_tags` + `eligible_segments`/`excluded_sources`를 `serde_json::to_writer`로 직접 해시하고, `stage3.rs` `build_slot_candidates`에서 재사용 오프셋 버퍼·상위 12개 선별 후 `asset_id` 지연 복제·`&str` 기반 `avoid_choices` 조회·단일 번들 중복 적용 생략을 적용. `engine/crates/montacut-cli/src/cli_solver.rs`는 `!report.overall_pass` 시 실패 수치 요약을 `stderr`로 출력하며 `engine/crates/montacut-cli/tests/cli_solver_e2e.rs`는 `status`/`stderr`/`stdout`을 모두 실패 메시지에 포함한다.

(`PENDING_MAC2_REVERIFY`: 맥 2호기 재검증 전까지 빌드/테스트 통과 선언 금지)

### 2-3. DEV-U09-FIX3 (IMP-20 잔여 `NoSolution` 확정 수정 + 디버그 `solve-bench` p95 근본 단축)

맥 2호기 검수(`test-u09fix2-8236594.log`, HEAD `8236594`)에서 동일 2건이 재실패함에 따라 추측을 배제하고 픽스처→`prepare_stage1`→`solve_stage3`→`verify_branch_on_clone`→`DiffEngine`/`validate_project` 전 경로를 코드로 추적해 확정 수정하였다(상세 경로 추적·수정 커밋 해시는 `design-collab/DEV-U09-FIX3-DONE.md` 참조):
- **실패 1 (`imp_20_single_feasible_solution_reports_blockers_without_fake_second_branch`)**:
  - 확정 원인: `engine/crates/montacut-solver/tests/solver_impossible_20.rs`의 `base_fixture()`가 `intent.allowed_ranges`(`[96, 192)`) 바깥 클립 `clp_v1_02`(`192..288`)에 `asset_id: "ast_dance_2"`를 바인딩해 두는데, `imp_20` 픽스처가 `project.assets.retain(|a| a.asset_id != "ast_dance_2")`만 수행해 입력 프로젝트 자체가 IR 무효(`validate_project` → `UnknownReference` on `/timeline/clips/clp_v1_02/asset_id`)가 되었다. `solve_stage3`의 가설 A에서 `apply_bundles_on_clone`은 미변경 클립을 건너뛰어 `Ready`를 반환했지만, `DiffEngine::diff_with_confirmations`가 `after_assets.get("ast_dance_2") == None`으로 `unusable_take_selected = 1`을 계수해 `all_15_invariants_clean == false`가 되면서 `fallback_identity_branch` 도달 전에 유일 유효 후보가 조용히 폐기되어 `NoSolution`이 반환되었다.
  - 수정: (1) `solver_impossible_20.rs`의 `imp_20` 픽스처에서 `ast_dance_2` 제거 시 범위 외 `clp_v1_02`의 `asset_id`를 유효 에셋 `"ast_dance_1"`로 재바인딩하고 `rebuild_cps(&mut project)` + `assert!(validate_project(&project).is_empty())`로 입력 IR 정합성을 보장(테스트 단언·스펙 기대값 일체 무변경). (2) `stage3.rs`에 비테스트 전용 진단 헬퍼 `invariant_failure_diagnostic`을 추가해 `!ver.all_15_invariants_clean`으로 후보가 탈락할 때 실패 불변식명(`INVARIANT:unusable_take_selected=1` 등)과 대응 `ConflictCode`를 결과 blocker 사유로 남기도록 개선.
- **실패 2 (`cli_solve_store_apply_verify_compare_and_bench_e2e` 내 `solve-bench` 디버그 p95 초과: `ruleset_only` 135.115ms vs 100ms, `full_search` 595.036ms vs 500ms)**:
  - 확정 원인: (a) `stage1.rs`의 `stage1_sha256`가 여전히 `state_hash(&prepared)` + 무버퍼 `serde_json::to_writer(&mut Sha256Writer, &view)`를 호출해 ~1.1MB JSON에 대해 약 25만 회 소규모 `Sha256::update`와 중복 `BTreeMap`·태그 복제(500회)를 수행했고, `stage2.rs`가 `available_sub_roles` 집계에서 ~1,446회 `String` 클론을 유발함. (b) `stage3.rs`의 `verify_branch_on_clone`이 분기당 최대 3회 × A/B 2분기 = 6회 `apply_bundles_on_clone`을 호출할 때마다 500개 에셋·1,500개 `segment_tags` 전체를 복제해 `validate_project(after)`(`to_value(after)` ~53,000 `Value` 노드 × 6 ≈ 318,000 노드)를 반복했고, `solve_single_hypothesis`가 모든 스팬 분할을 선평가하며 `build_slot_candidates`가 슬롯당 ~1,740 후보를 전수 수집·정렬함.
  - 수정 (목표값·단언·측정 구간·크로스런 캐시 우회 일체 없음):
    - `stage1.rs`: 8KiB 버퍼드 길이접두 정규 바이너리 `CanonHasher` + `compute_stage1_sha256`(도메인 태그 `montacut-stage1-canon-v2`, 집합 필드 정렬 유지) 도입, `sorted_assets` 1회 정렬 + `partition_point` 기반 태그 인덱싱·불필요 `BTreeMap`/클론 제거·`std::fmt::Write` 키 생성.
    - `stage2.rs`: `Stage1Summary::from_stage1`의 `available_sub_roles` 집계에서 `get_mut(sr.as_str())` 우선 조회로 중복 `String` 클론 제거.
    - `stage3.rs`: `compact_verification_project`로 검증에 미참조되는 비사용 풀 에셋·`segment_tags`를 제외한 동치 검증 프로젝트(`timeline`/`lock_table`/`cumulative_protected_set`/참조·중복·비정상 에셋 100% 보존, `SourceShortage` 시 원본 재검증 폴백)를 구성해 `validate_project` 노드 수를 ~17배 절감; `solve_single_hypothesis` 스팬 분할 지연 평가(`eval_partition_for_span` + 독립 `evaluate_combo_candidate`); `build_slot_candidates` 인라인 top-12 선별 및 루프 불변 조건·보컬 앵커 슬라이스 호이스팅; `distinct_assets_by_role` 선형 사전계산 및 `orig_state_hash` 지연 계산(`NoSolution` 시에만).

(`PENDING_MAC2_REVERIFY`: 맥 2호기 재검증 전까지 빌드/테스트 통과 선언 금지)

### 2-4. DEV-U09-FIX4 (증거 하네스 보호 해시 65자 오타 정정)

맥 2호기 독립 검수(`test-u09fix3-a6c55b9.log`, `HEAD a6c55b9`, 2026-12-16 01:52~02:01 KST)에서 `npm ci`(0), `test-all.sh`(0), `montacut-solver`(0), `cli_solver_e2e`(0), `montacut-cli --release`(0) 및 `U09-A01`~`U09-A06`(HTP 포함), `solve-bench`(`ruleset_only p95=2.811ms`, `full_search p95=43.618ms`, `feasible 50/50`), `imp_20` 포함 IMP 20건이 전부 통과했으나, `U09-A07`의 `protected_files` 검사 중 `scripts/test-all.sh` 항목만 `match=false`(`U09_EVIDENCE_EXIT:2`·`U09_HTP_EXIT:2`)로 실패했다(상세 보고: `design-collab/DEV-U09-FIX4-DONE.md`).
- **원인**: `scripts/u09/run_u09_evidence.mjs` 25행 및 `docs/U09-DONE.md` 45행의 `scripts/test-all.sh` 기대 해시가 `53f23659`로 `3`이 1자 추가된 65자 오타(`73ac477883c34bb4d57653f2365917f0334bdfcb54e8ed9307a8609821d686488`)였다.
- **정정**: 맥 1·2호기 실측 및 `docs/U04-DONE.md`·`U05-DONE.md`·`U06-DONE.md` 정본과 동일한 64자 SHA-256(`73ac477883c34bb4d57653f265917f0334bdfcb54e8ed9307a8609821d686488`)으로 정정했다. 나머지 보호 4개 파일(`project.yaml`, `scaffold.lock.json`, `package.json`, `package-lock.json`) 기대 해시는 실측 64자와 100% 일치함을 확인해 무수정 유지했으며, `scripts/test-all.sh` 자체는 무수정이다.

(`PENDING_MAC2_REVERIFY`: 맥 2호기 재검증 전까지 하네스 최종 통과 선언 금지)

---

## 3. 소유 경계 증명 (`U09 ∩ U11 = ∅`)

수정/생성된 제품 파일은 전부 U09 소유 목록 내부에만 존재한다:
- `engine/Cargo.toml`
- `engine/Cargo.lock`
- `engine/crates/montacut-solver/**`
- `engine/crates/montacut-cli/Cargo.toml`, `src/cli_solver.rs`, `src/main.rs`, `tests/cli_solver_e2e.rs`
- `scripts/u09/run_u09_evidence.mjs`
- `docs/AI-SOLVER-PIPELINE.md`, `docs/U09-DONE.md`
(`montacut-ir`, `montacut-core`, `montacut-media`, `desktop/`, `fixtures/`, 보호 5개 파일: 무수정)

---

## 4. 맥 2호기(`mac2-muse`) 독립 검증 명령 및 기대 증거 (`PENDING_MAC2_REVERIFY`)

맥 2호기에서 커밋 동기화 후 아래 순서대로 실행한다(각 명령 타임아웃 워치독 설정):

```bash
# 1) 워크스페이스 전체 테스트 및 CLI 릴리스 빌드
./scripts/test-all.sh
cargo test --manifest-path engine/Cargo.toml -p montacut-solver -- --nocapture
cargo test --manifest-path engine/Cargo.toml -p montacut-cli --test cli_solver_e2e -- --nocapture
cargo build --manifest-path engine/Cargo.toml -p montacut-cli --release

# 2) U09 증거 일괄 수집 하네스 (기본 mv_v0 + 20 불능 + 대조안 + 500-에셋 p95 벤치 + U10 store apply)
node scripts/u09/run_u09_evidence.mjs \
  --cli engine/target/release/montacut-cli \
  --out-dir /tmp/montacut-u09-evidence \
  --watchdog-secs 60 \
  --repeat-det 100 \
  --repeat-bench 50

# 3) (선택, HTP 스테이징 JSON 존재 시 격리 사본에서 U09-A06 실측)
# 주의: 원본 HTP 제작 파일은 절대 수정하지 않고, 실행 전후 SHA-256 동일성을 하네스가 자동 검증함
node scripts/u09/run_u09_evidence.mjs \
  --cli engine/target/release/montacut-cli \
  --out-dir /tmp/montacut-u09-evidence-htp \
  --htp-project /path/to/staging/htp_chorus_init.project.json \
  --watchdog-secs 60
```

### 기대 증거 매트릭스 (`U09-A01` ~ `U09-A07`)
- `U09-A01`: `mv_v0` 독립 100회 프로세스 실행 `unique_canonical_hashes == 1`, `outcome == "feasible"` (또는 조건부 `single_solution`), `A`/`B` 상이 `frame_map_hash`, 15개 불변식 전부 PASS, `project_mutated == false`.
- `U09-A02`: `solver_impossible_20` 20개 전수 PASS + `IMP-17` CLI `ruleset_lint_failed` & `stage3_entered == false`.
- `U09-A03`: `solve-compare`에서 AI 분기안 vs `D_beat_role_only` 정량 비교 (`ai_beats_baseline == true`).
- `U09-A04`: `solver_determinism` 내 WAV 온셋 추출(`BeatGridStatus::Missing -> PartialCuesOnly`) 및 `Stage1Summary` 무타임스탬프·플러그인 폴백(`planner_fallback_used == true`) PASS.
- `U09-A05`: `solve-bench --pool 500 --repeat 50`에서 `asset_count=500`, `tag_count=1500`, `track_count=8`, `lock_count=20`, `ruleset_only.p95 <= 100ms`, `full_search.p95 <= 500ms`, `overall_pass == true`.
- `U09-A06`: `--htp-project` 제공 시 격리 사본 실행 성공 + 원본 HTP SHA-256 전/후 동일(차이 0). 미제공 시 `NOT_RUN` 명시(허위 PASS 금지). HTP 46컷 `segment_tags` 부족으로 `ExcludedSource`/`SourceShortage`가 증거로 확인될 경우에만 `OPEN-R14-4`에 따라 `U09b` 후속 분리를 제안할 것.
- `U09-A07`: `store init` + `store apply --branch branch_a.json --request req_a.json` EXIT 0, `solve-verify` `verified == true`, 보호 5개 파일 SHA-256 일치.

---

## 5. `PENDING_HUMAN_CHECK` (자동 통과 금지, `OPEN-R14-6`)

- **U09 신규 사람 확인**:
  - `C-01`: `PENDING_HUMAN_CHECK` (A/B 후보 visual 대비 효용성 — 자동화 대체 금지)
  - `C-02`: `PENDING_HUMAN_CHECK` (불능 사례 `manual_alternatives` 문구 UX 적절성 — 자동화 대체 금지)
- **U08b 이월 사람 확인 (비차단 유지)**:
  - `H-01`, `H-02`, `H-03`, `H-04`, `M-01`, `M-02`, `M-03`, `M-04`, `M-05`: 전부 `PENDING_HUMAN_CHECK`.

---

## 6. U10 / U11a 인계 메모

- **U10(적용/검토)**: `montacut-cli solve --out-branch-a ... --out-request-a ...` 출력물을 그대로 `store apply` 또는 `Session::apply_bundles`에 연결 가능하다. `SolverResult`의 `outcome` 분기(`feasible`, `single_solution`, `no_solution`, `ruleset_lint_failed`)와 `no_solution.manual_alternatives`를 검토 UI/적용 흐름에 바인딩하면 된다.
- **U11a(수동 편집)**: 본 커밋으로 `U09`의 `montacut-cli` 소유권 구현이 완료되었다(`montacut-core`·`montacut-ir` 무수정, `ManualCommand` 소진 `match` 미사용). U11a는 본 커밋 이후 투입하며, `U11`은 `montacut-cli`를 건드리지 않는다(`OPEN-R14-5`).
