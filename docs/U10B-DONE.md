# U10b 완료 보고 (타임라인 Diff/잠금 오버레이 · NoSolution/BaselineComparison UX · HumanCheckDrawer u10 탭 · U10-A08 준비 경로)

- **기준 커밋(before)**: `f007079` (U10a-fix2)
- **완료 커밋(after)**: `(본 문서와 함께 로컬 커밋; git log -1 HEAD 참조)`
- **작업 기계**: `mac1-worker` (코드 작성·경량 정적 점검·로컬 커밋 전용; `scripts/test-all.sh`/`cargo test`/`cargo build`/`npm build`/`ffmpeg` 미실행)
- **검증 상태**: `PENDING_MAC2_REVERIFY` (`MUSE_PENDING_ON_MAC2` — 맥 2호기 Muse 독립 검수 대기)

---

## 1. 변경 파일 요약 (요청 소유 범위 준수)

모두 U10a 소유 18파일 범위 내 기존 파일 + `TimelineDom.svelte` + `HumanCheckDrawer.svelte` + `docs/U10B-DONE.md`로 한정됨. 신규 외부 크레이트/패키지 추가 없음, `engine/crates/**` 무수정.

| 파일 | 역할 |
|---|---|
| `src/lib/editor/types.ts` | `SolverSummaryDto`의 `diagnostics`, `no_solution`, `baseline_comparison`, `branch_verifications` 세부 DTO 타입 보강 (`review_host.rs` 직렬화 구조와 1:1 일치, 엔진/Rust DTO 무수정) |
| `src/lib/editor/u10Review.ts` | `defaultU10HumanChecks`, `sanitizeHumanChecksPending`, `summarizeNoSolution`, `summarizeBaselineComparison`, `buildTimelineCandidateOverlayModel` 순수 로직 추가 |
| `src/lib/editor/u10Review.test.ts` | U10b 순수 로직 Vitest 단위 테스트 4종 추가 (기존 테스트 단언 무완화) |
| `src/components/editor/TimelineDom.svelte` | Orig/Opt A/Opt B 선택 시 읽기 전용 후보 오버레이 추가 (허용 범위, 번들 범위, diff/컷 경계, `HARD_LOCK`/`AI_GUARD` 잠금 + 예측 `AI_GUARD` + `<=3f` 플래시 + 교차 경계 종속 마커, `pointer-events: none` 읽기 전용, 편집 명령 미발행, IR-09 불변) |
| `src/components/editor/CandidateReviewPanel.svelte` | `NoSolution`/`RulesetLintFailed` 사유·제외 소스·완화 제안·수동 대안 패널(`u10-no-solution-panel`), `SingleSolution` 단일 대안 차단 근거(`u10-single-solution-blockers`), `BaselineComparison` 기준안 대비 비교 지표 테이블(`u10-baseline-comparison`) 구현 |
| `src/components/editor/HumanCheckDrawer.svelte` | `u10` 탭(`u10-human-tab`) 신설 (`C-01`~`C-02`, `R-01`~`R-03` 배치, `PENDING_HUMAN_CHECK` 강제 고정, `exportU10HumanCheckPackage` 연결); 기존 `H`(`u07`)/`M`(`u08`)/`S`(`u11`) 탭 동작 무변경 |
| `src/components/editor/EditorShell.svelte` | `TimelineDom` 검토 오버레이 props 전달, `HumanCheckDrawer` `u10Checks={boot.u10_human_checks ?? []}` 연결, 슬롯/부트/해결/재비교 시 `refreshPreviewDiffSilently` 비파괴 diff 동기화, `no_solution`/`ruleset_lint_failed` 시 패널 자동 열림 |
| `desktop/src/u10_harness.rs` | `U10-A08` 승인 사본 미제공 시 `NOT_RUN` (`MISSING_APPROVED_HTP_COPY`) 유지 + 사본 경로 전달 시 실행되는 `run_u10_a08_htp_chorus_2nd_edit` 읽기 전용 경로 및 `u10_a08_executes_when_isolated_htp_copy_manifest_is_supplied` Rust 단위 테스트 구현 |
| `scripts/u10/run_u10_evidence.mjs` | `resolveDefaultDesktopBin` 추가 — `--desktop-bin` 및 `MONTACUT_DESKTOP_BIN` 미지정 시 `CARGO_TARGET_DIR`이 있으면 `$CARGO_TARGET_DIR/release/montacut_desktop`을 기본값으로 사용 (미설정 시 `desktop/target/release/montacut_desktop` 폴백) |
| `docs/U10B-DONE.md` | 본 완료 보고서 |

### 보호 파일 7종 SHA-256 대조 (맥 1호기 `shasum -a 256` 실측, `f007079`와 100% 일치)
| 파일 | U10b 변경 | SHA-256 |
|---|---|---|
| `project.yaml` | 0 (무변경) | `f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699` |
| `scaffold.lock.json` | 0 (무변경) | `2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad` |
| `scripts/test-all.sh` | 0 (무변경) | `73ac477883c34bb4d57653f265917f0334bdfcb54e8ed9307a8609821d686488` |
| `package.json` | 0 (무변경) | `6ab88c87852ba1424d896b5779dec60e42ff413e5b016fb9f3e19a2bce28b648` |
| `package-lock.json` | 0 (무변경) | `0542e735d5a189589568244d853178ba0335450757c02c1140307b0936beca8e` |
| `engine/Cargo.toml` | 0 (무변경) | `a599690b2d0193505286c99c745da5b04d1a59efd5d64fa8f5f0410d897e9cec` |
| `engine/Cargo.lock` | 0 (무변경) | `123d7796c2815bbb99ce0dbc8dda7245b2e8ec2abf7c23aa4994c123f0ce80ac` |

- `engine/crates/**` 수정: **0건**.
- 실제 MV 제작 파일·낙원당구장 원본 수정: **0건**.

---

## 2. U10b 구현 항목별 근거 (Neon §7.2)

1. **`TimelineDom.svelte` 후보 오버레이 (`src/lib/editor/u10Review.ts`, `src/components/editor/TimelineDom.svelte`, `src/components/editor/EditorShell.svelte`)**
   - `buildTimelineCandidateOverlayModel`이 `reviewState`, `previewBranchId`, `selectedReviewBundleIds`, `reviewDiffResult`, `project`를 받아 허용 범위(`allowedRanges`), 번들 범위(`bundleRanges` — 선택/대기/거부 상태 구분), diff 변경 구간·컷 경계(`diffRegions`, `diffCutBoundaries`), 잠금 구간(`lockRanges` — `HARD_LOCK`, `AI_GUARD`, 적용 시 예측 `AI_GUARD` `predictedLocks`), `<=3f` 플래시 구간(`flashRanges`), 종속 마커(`dependencyMarkers`)를 순수 계산함.
   - `TimelineDom.svelte`에서는 `.tl-overlay-legend` 상태 바와 `.track-lane` 내부 `.tl-review-overlay` (`pointer-events: none`)만 렌더링하며, `ManualCommand`나 `KeyboardIntent`를 전혀 발행하지 않음. 기존 클릭/드래그/플레이헤드/포커스/IME 키보드 처리와 분리되어 IR-09 6종 상태를 유지함.

2. **`NoSolution` / `BaselineComparison` UX (`src/lib/editor/types.ts`, `src/lib/editor/u10Review.ts`, `src/components/editor/CandidateReviewPanel.svelte`, `src/components/editor/EditorShell.svelte`)**
   - `desktop/src/review_host.rs` `SolverSummaryDto`에 이미 직렬화되어 있던 `no_solution`, `baseline_comparison`, `diagnostics`, `branch_verifications`를 프론트 DTO로 정확히 타이핑함(백엔드/엔진 무수정).
   - `NoSolution` / `RulesetLintFailed`일 때도 후보 패널에서 실패 사유·제외 소스·거부 추적·규칙 진단·완화 제안·수동 대안이 즉시 노출되도록 분기 조건을 확장했고, `SingleSolution` 시 단일 대안 근거(`single_solution_blockers`) 및 `BaselineComparison` 테이블(후보 점수 vs 순차/교대 기준안 비교)을 표시함.

3. **`HumanCheckDrawer.svelte` `u10` 탭 (`src/components/editor/HumanCheckDrawer.svelte`, `src/components/editor/EditorShell.svelte`, `src/lib/editor/u10Review.ts`)**
   - 상단 탭 바에 `U10 (5)` (`data-testid="u10-human-tab"`) 추가, `sanitizeHumanChecksPending`으로 `C-01`, `C-02`, `R-01`, `R-02`, `R-03` 전 항목 `PENDING_HUMAN_CHECK` 유지(자동 PASS 금지).
   - `/api/u10/export_human_check` 호출 버튼(`U10 사람 확인 패키지 내보내기`)으로 체크리스트 내보내기 지원. 기존 `H`/`M`/`S` 탭 및 안전구역/음량/메트릭/스냅샷 동작 미변경.

4. **`U10-A08` 실제 HTP 후렴 2차 수정 E2E 준비 (`desktop/src/u10_harness.rs`)**
   - `--u10-htp-copy` / `MONTACUT_U10_HTP_COPY` 미지정 시 기존대로 `status: "NOT_RUN"`, `reason: Some("MISSING_APPROVED_HTP_COPY")` 유지(`u10_a08_remains_not_run_without_approved_htp_copy` 통과 조건 유지).
   - 사본 디렉터리/프로젝트 경로가 주어지면 `run_u10_a08_htp_chorus_2nd_edit`가 사본 파일을 읽기 전용으로만 로드하고(`load_approved_htp_copy_readonly`), 실행 전후 SHA-256 비교(`copy_sha_diff_count == 0`), 24회 원안/A/B 토글 zero mutation, 부분 채택+동반 번들 선택(`select_partial_bundles_with_companions`), `outside_allowed_range_frame_diffs == 0`, `all_tracks_outside_allowed_hash_equal == true`, `master_audio_integrity_equal == true`, `out_dir/u10_a08_store` 별도 reopen Undo/Redo 왕복까지 검증함.
   - 격리 합성 사본으로 경로를 검증하는 Rust 단위 테스트 `u10_a08_executes_when_isolated_htp_copy_manifest_is_supplied` 추가.

5. **`scripts/u10/run_u10_evidence.mjs` `CARGO_TARGET_DIR` 기본 경로 존중**
   - `resolveDefaultDesktopBin`으로 `--desktop-bin` 및 `MONTACUT_DESKTOP_BIN` 미지정 시 `$CARGO_TARGET_DIR/release/montacut_desktop`을 기본값으로 선택하고, `CARGO_TARGET_DIR`도 없을 때만 `desktop/target/release/montacut_desktop` 사용.

---

## 3. 맥 1호기(`mac1-worker`) 정적 점검 실측

- `git diff --check`: 공백/충돌 오류 **0건** (exit 0)
- `/opt/homebrew/bin/node --check scripts/u10/run_u10_evidence.mjs`: 구문 통과 (exit 0)
- `resolveDefaultDesktopBin` Node 검증 (`CARGO_TARGET_DIR` 지정, `desktopBin` 우선, 기본 폴백 3케이스): `resolveDefaultDesktopBin OK` (exit 0)
- 보호 파일 7종 `shasum -a 256`: **7/7 일치**
- `git diff --name-only engine/`: **0건** (엔진 무수정)

---

## 4. 맥 2호기(`mac2-muse`) 재검수 대기 — `PENDING_MAC2_REVERIFY`

맥 1호기에서는 실행 금지 규칙에 따라 테스트·빌드·렌더를 실행하지 않았으므로 아래 명령을 맥 2호기 Muse에서 순서대로 실행해 독립 검증해야 함:

```bash
npm run check && npm test && npm run build
bash scripts/test-all.sh
cargo test --manifest-path desktop/Cargo.toml --locked --offline
cargo build --manifest-path desktop/Cargo.toml --release --bin montacut_desktop --locked --offline
node scripts/u10/run_u10_evidence.mjs \
  --machine-tag mac2-muse \
  --out-dir /Volumes/montacut-vol/cache/montacut-runtime-cache/u10
# (선택: 승인 HTP 사본 경로 확보 시)
# node scripts/u10/run_u10_evidence.mjs \
#   --machine-tag mac2-muse \
#   --out-dir /Volumes/montacut-vol/cache/montacut-runtime-cache/u10 \
#   --u10-htp-copy /path/to/isolated-approved-htp-copy
```

---

## 5. 사람 확인 패키지 (`PENDING_HUMAN_CHECK` 고정, 자동 PASS 금지)

| 항목 ID | 분류 | 내용 | 상태 |
|---|---|---|---|
| `C-01` | 비교/채택 | 원안 vs A vs B 전환만으로 후보 비교 가능 여부 확인 | `PENDING_HUMAN_CHECK` |
| `C-02` | 비교/채택 | 원안 대비 A/B 리듬·호흡·서사 개선 체감 확인 | `PENDING_HUMAN_CHECK` |
| `R-01` | 안전/부분채택 | 원치 않는 변경을 제외한 부분 채택 직관성 확인 | `PENDING_HUMAN_CHECK` |
| `R-02` | 안전/잠금 | 자동 잠금·경고·충돌 모달의 이해 가능성 확인 | `PENDING_HUMAN_CHECK` |
| `R-03` | 안전/복귀 | 2차 수정 후 전체 맥락·감정 흐름 비파괴 확인 | `PENDING_HUMAN_CHECK` |
| 이월(`H-01`~`H-04`, `M-01`~`M-05`, `S-01`~`S-05`) | 이월 | HTP/마주보며/쇼츠 사람 확인 항목 | `PENDING_HUMAN_CHECK` |
