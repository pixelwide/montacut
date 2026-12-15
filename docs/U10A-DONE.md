# U10a 완료 보고 (후보 검토·부분 채택·충돌 복귀 코어/UI/백엔드 기반)

- **기준 커밋(before)**: `e45143aa994febbcdcfe4a1de5fc0435a3d17d77` (U10a 1차 커밋 `df732d37c9b561fea23830565dec969b6194744e` 후 `DEV-U10a-FIX` 반영)
- **완료 커밋(after)**: `(본 문서와 함께 로컬 커밋; git log -1 HEAD 참조)`
- **작업 기계**: `mac1-worker` (코드 작성·경량 정적 점검·로컬 커밋 전용; `cargo`/`scripts/test-all.sh`/`npm build`/`ffmpeg` 미실행)
- **검증 기계**: `MUSE_PENDING_ON_MAC2` (`PENDING_MAC2_REVERIFY` — 맥 2호기 Muse 독립 재검수 대기)

### DEV-U10a-FIX (`df732d3` -> HEAD) 수정 내역
맥 2호기 Muse 검수(`/Volumes/montacut-vol/work/test-u10a-df732d3.log`)에서 `NPM_EXIT:0`, `NPM_CHECK_EXIT:0`, `NPM_TEST_EXIT:0`, `NPM_BUILD_EXIT:0`, `test-all TEST_EXIT:0`이나 `DESKTOP_TEST_EXIT:101`, `DESKTOP_BUILD_EXIT:101`, `U10_EVIDENCE_EXIT:1`을 유발한 `desktop/src/u10_harness.rs` 컴파일 오류 2건을 정적 API 대조로 수정함(엔진 `montacut-ir` 무수정 유지):
1. `desktop/src/u10_harness.rs:30-31` (`E0432`): `montacut_ir::canon::frame_map_hash` -> 실제 정의 위치인 `montacut_ir::framemap::frame_map_hash`로 import 경로 교체(`engine/crates/montacut-ir/src/framemap.rs:194`).
2. `desktop/src/u10_harness.rs:371` (`E0505`): `pool.register_project_assets_with_roots(v0, Some(&proxy_dir), &[proxy_dir])` -> `&[proxy_dir.clone()]`로 소유권 이동 충돌 해소.

---

## 1. 변경 파일 요약 (U10a 소유 범위 준수)

### 신규 파일
- `desktop/src/review_host.rs`: U10a 검토·솔버·재비교 호스트 로직(`ReviewSidecarFile` 원자적 임시파일+교체 저장, 8개 항목 LRU `PreviewProjectCache`, `resolve_preview_project` 읽기 전용 `apply_bundles_on_clone` 시뮬레이션 + `<=3f` 플래시 프리뷰 경고 + `Rejected` 원안 폴백, `execute_load_pack` 초기 정상화, `execute_solve_review`, `execute_preview_diff`, `execute_bundle_decision`, `execute_reject_branch`, `ApprovalSource::GuiHuman` 강제 `execute_apply_review`, `execute_recompare`).
- `desktop/src/u10_harness.rs`: 자동 검증 하네스 (`U10-A01`~`U10-A07` + `U10-A08` `NOT_RUN`/`MISSING_APPROVED_HTP_COPY`, 별도 프로세스 `verify_reopen_u10_sequence`, `build_u10_human_check_template`).
- `src/lib/editor/u10Review.ts`: U10 검토 순수 헬퍼 (`SingleSolution` Slot B 비활성 판별, 번들 선택/교차 경계 동반 그룹 선택, `<=3f` 플래시 수집, 잠금 겹침 판별, `?sel=` 쿼리 조립, `ConflictModal` 액션 분류).
- `src/lib/editor/u10Review.test.ts`: Vitest 단위 테스트.
- `src/components/editor/CandidateReviewPanel.svelte`: U10a 최소 검토 패널 (Orig/A/B 전환, 번들 체크박스/Accept/Reject/함께 선택/<=3f 플래시 확인/AI_GUARD 잠금 칩, `outside_allowed_range_frame_diffs` 배지, Solve/MV-R1 팩 로드/Recompare/Apply/Reject).
- `scripts/u10/run_u10_evidence.mjs`: 맥 2호기 Muse용 U10a 자동 증거 수집 오케스트레이터 (`u10_evidence_summary.json` 생성, 보호 파일 SHA-256 대조, 사람 확인 `PENDING_HUMAN_CHECK` 고정).
- `docs/U10A-DONE.md`: 본 완료 보고서.

### 수정 파일
- `desktop/Cargo.toml`: `montacut-solver = { path = "../engine/crates/montacut-solver" }` 로컬 workspace path 의존성 1건 추가 (외부 크레이트 추가 0건).
- `desktop/Cargo.lock`: `montacut-solver` 로컬 패키지 엔트리 및 `montacut-desktop` 의존성 반영 (기존 `Cargo.lock` 내 `serde`/`serde_json`/`sha2` 단일 버전 재사용).
- `desktop/src/lib.rs`: `review_host`, `u10_harness` 모듈 노출.
- `desktop/src/project_host.rs`: `ReviewSidecarFile`/`PreviewProjectCache` 통합, `open_initial`/`reopen_store_from_disk` 사이드카 복구 및 `commit_manual`/`commit_undo`/`commit_redo` 시 프리뷰 캐시 무효화, `preview_branch_slots()`에서 `intent_id != "u07_fixed_ab"` 실후보 우선 및 `SingleSolution` Slot B 비활성(`ab_readonly_opt_a/b` 섀도잉 제거).
- `desktop/src/server.rs`: `/api/review/{state,load_pack,solve,preview_diff,decision,reject_branch,apply,recompare}` 및 `/api/u10/{run_e2e,export_human_check}` 라우트 추가, `api_detached_present_frame`/`api_preview_frame_png(?branch=&sel=)`/`api_detached_playback`/`api_u07_capture_detached_png`에 `resolve_preview_project` 시뮬레이션 배선.
- `desktop/src/bin/montacut_desktop.rs`: `--verify-reopen-u10 <store_dir> <report_json>`, `--headless-u10`, `--u10-htp-copy <dir>` CLI 지원.
- `src/lib/editor/types.ts`, `src/lib/editor/api.ts`: U10 검토·솔버·차이·적용 DTO 및 HTTP API 함수.
- `src/components/editor/ViewerPanel.svelte`: `SingleSolution` Slot B 비활성 UI, `&sel=` URL 파라미터, 프리뷰 경고/오류 배지.
- `src/components/editor/ConflictModal.svelte`: `ReviewPending` `<=3f` 플래시 허용 후 적용 CTA 및 `StaleRevision` 재비교 CTA (IR-09 6종 상태 불변 및 닫기/Esc 복구 유지).
- `src/components/editor/EditorShell.svelte`: 상단 `후보 검토 (U10a)` 토글, `CandidateReviewPanel` 배선, Undo/Redo/Edit 시 `reviewState` 동기화, `ConflictModal` 복귀 CTA 연결.

### 보호 파일 7종 SHA-256 대조 (맥 1호기 `shasum -a 256` 실측, `e45143a`와 100% 일치)
| 파일 | U10 변경 | SHA-256 |
|---|---|---|
| `project.yaml` | 0 (무변경) | `f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699` |
| `scaffold.lock.json` | 0 (무변경) | `2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad` |
| `scripts/test-all.sh` | 0 (무변경) | `73ac477883c34bb4d57653f265917f0334bdfcb54e8ed9307a8609821d686488` |
| `package.json` | 0 (무변경) | `6ab88c87852ba1424d896b5779dec60e42ff413e5b016fb9f3e19a2bce28b648` |
| `package-lock.json` | 0 (무변경) | `0542e735d5a189589568244d853178ba0335450757c02c1140307b0936beca8e` |
| `engine/Cargo.toml` | 0 (무변경) | `a599690b2d0193505286c99c745da5b04d1a59efd5d64fa8f5f0410d897e9cec` |
| `engine/Cargo.lock` | 0 (무변경) | `123d7796c2815bbb99ce0dbc8dda7245b2e8ec2abf7c23aa4994c123f0ce80ac` |

- `engine/crates/**` 수정: **0건**.
- 외부 크레이트 추가: **0건**.

---

## 2. 구현 계약 체크리스트 (U10a 범위)
- [x] 동일 헤드 원안/A/B 반복 비교 (`resolve_preview_project` 8-LRU 캐시 + `apply_bundles_on_clone`, `ab_readonly_opt_a/b` 미섀도잉, `SingleSolution` B 비활성)
- [x] 차이·종속·플래시(`<=3f`)·자동잠금(`AI_GUARD`) API 및 패널 표시 (`/api/review/preview_diff`, `CandidateReviewPanel.svelte`)
- [x] 부분 채택·명시 거절·재비교(`StaleRevision` 자동재배치 금지)·멱등성·단일 Undo/Redo (`/api/review/{apply,reject_branch,recompare}`, `review_intents.json` 원자적 사이드카)
- [x] IR-09 충돌 복귀 (`ConflictModal.svelte` `<=3f` 플래시 CTA / `재비교` CTA + 6종 상태 불변 + 닫기/Esc 선택·플레이헤드·포커스 복원)
- [x] §4 900f 기대표 자동 하네스 및 별도 프로세스 재열기 (`desktop/src/u10_harness.rs`, `--verify-reopen-u10`, `--headless-u10`)
- [ ] 실곡 HTP 후렴 2차 수정 E2E (`U10-A08`: 승인 사본 미제공 시 `NOT_RUN` / `MISSING_APPROVED_HTP_COPY`, 고급 타임라인 오버레이·`HumanCheckDrawer` U10 탭·정밀 UX 마감은 **U10b** 인계 범위)

---

## 3. 자동 증거 및 정적 점검 결과

### 3.1 맥 1호기(`mac1-worker`) 정적 점검 실측 (`DEV-U10a-FIX2`, 맥 2호기 `a9f0d35` 재검수 실패 수정)
- `desktop/src/u10_harness.rs` 근본 원인 수정 (엔진·단언 완화 없음):
  - `U10-A03` / `U10-A07`: `apply.rs:717`이 생성하는 정규 `AutoLock.reason` (`auto_lock:MV-R1:bnd_r1_front`, `auto_lock:MV-R2:bnd_r2_end`)과 수작업 픽스처 한글 사유 문자열 불일치 해소 (`canonicalize_fixture_autolocks`, `mv_normal_flow.rs:219` 규칙 일치) + `AutoLock.reason` 및 `frame_map_hash`·`v0` 대조 유지.
  - `U10-A04`: `VideoPrimary` 비리플 `TrimEdge`(갭 금지 `GapOrDuration` 거부) 대신 Neon §2.3에 맞는 유효 수동 스플릿(`ManualCommand::SplitClip` on `clp_conn_B` @ `510f`)으로 개정 `0→1` 진행 후 `StaleRevision`·`recompare` 검증.
  - `U10-A06`: `VideoPrimary` 비리플 트림 불가(`lock.rs:1053-1102`)·리플 차단(`lck_vocal_S`) 해소 — `u07_harness::with_overlay_track` 패턴의 `trk_v2`(`VideoOverlay`) `clp_ovl_B`를 추가해 `LockViolation` 충돌 거부 + 모달·뷰 토글 전후 6종 불변 확인 직후 `KeyboardIntent::NudgeTrimEdge` (`-3f`, 비리플) + `Undo` 왕복 검증.
- `scripts/u10/run_u10_evidence.mjs` & `docs/U10A-DONE.md`: `scripts/test-all.sh` / `engine/Cargo.lock` 기대 SHA-256 오기 정정 (보호 파일 7종 자체 무수정).
- `shasum -a 256` (보호 파일 7종) & `node -e` `PROTECTED_FILES_EXPECTED` 대조: **일치 (7/7)**.
- `git diff --check`: **공백/충돌 오류 0건**.
- `/opt/homebrew/bin/node --check scripts/u10/run_u10_evidence.mjs`: **구문 통과 (exit 0)**.
- `engine/crates/**` 수정: **0건**.
- `git remote | wc -l`: **0** (push 미실행).

### 3.2 맥 2호기(`mac2-muse`) 검증 상태 — `PENDING_MAC2_REVERIFY` (`MUSE_PENDING_ON_MAC2`)
아래 명령 순서(Neon §4.2)로 맥 2호기 Muse 독립 재검수 실행 필요:
```bash
npm run check && npm test && npm run build
bash scripts/test-all.sh
cargo test --manifest-path desktop/Cargo.toml --locked --offline
cargo build --manifest-path desktop/Cargo.toml --release --bin montacut_desktop --locked --offline
node scripts/u10/run_u10_evidence.mjs \
  --machine-tag mac2-muse \
  --out-dir /Volumes/montacut-vol/cache/montacut-runtime-cache/u10
```

| 게이트 | 상태 (맥 1호기 커밋 시점) |
|---|---|
| `U10-A01` ~ `U10-A07` | `MUSE_PENDING_ON_MAC2` |
| `U10-A08` (실곡 HTP 후렴 2차 수정) | `NOT_RUN` (`MISSING_APPROVED_HTP_COPY` / U10b 이관) |

---

## 4. 사람 확인 상태 (자동 PASS 금지)
- `C-01`, `C-02`, `R-01`, `R-02`, `R-03`: **`PENDING_HUMAN_CHECK`**
- 이월 (`H-01`~`H-04`, `M-01`~`M-05`, `S-01`~`S-05`): **`PENDING_HUMAN_CHECK`**
