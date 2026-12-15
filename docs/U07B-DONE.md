# Montacut DEV-U07b Implementation & Verification Handoff

- Date: 2026-12-15
- Base commit: `5a8acb4` (`DEV-U07a` verified on Mac 2)
- Authoritative spec: `design-collab/DEV-U07-SPEC-NEON.md` (with `DEV-U07-SPEC-ASTRA.md` supplementary)
- Execution machine split: Code/commit on **Mac 1** only; Rust build, `test-all.sh`, and canonical benchmark execution on **Mac 2** (`machine_tag=mac2`).

## 1. Implemented Changes (U07b Scope)

### 1.1 Schema & Specimen Bug Fixes (Discovered for Shorts `450f`)
- Fixed `ReversalPoint` field mismatch (`tl_range`/`cue_label` -> IR `first_frame_time`):
  - `src/lib/editor/types.ts` (`JsonReversalPoint`)
  - `src/components/editor/EditorShell.svelte` (`jumpMarker`)
  - `src/components/editor/TimelineDom.svelte` (snap target & reversal pin rendering)
- Fixed audio target track fallback in `src/components/editor/MediaBin.svelte` (`targetTrack()`) so non-guide audio tracks (`trk_a_master`, `trk_a_dialogue`, etc.) resolve cleanly instead of hardcoding `trk_a1`.

### 1.2 Rust Desktop U07b Harness, Store Reopen & Endpoints
- Added `desktop/src/u07_harness.rs` (exported in `desktop/src/lib.rs`):
  - `run_core_parity_suite`: verifies `KP-01`~`KP-08` on `mv_v0.project.json` (`900f`, `1344x768`) and `KP-09`~`KP-10` on `shorts.project.json` (`450f`, `1080x1920`), including `IR-09` 6-state immutability, `DR-01` non-ripple delete across all 4 presets (`fcp`, `premiere`, `resolve`, `capcut`), and `MV-X4-PROD` (`ProjectStore` save -> drop handle -> `ProjectStore::open_store` -> 1x Undo + 1x Redo hash parity).
  - `L-UX20`: 20x split (`ACT-11`), 20x cut jump (`ACT-07`/`ACT-08`), 20x undo (`ACT-26`), 20x trim drag (`DragEdge`) + `CancelDraft`, and 20x fixed read-only A/B branch toggle (`SelectPreviewBranch`).
  - `percentile_ms` / `summarize_scrub_samples` (`ceil(p * N) - 1` for p50/p95/p99/max) and `build_human_check_template` (`PENDING_HUMAN_CHECK` enforced).
  - Offline Rust unit tests (`u07b_core_parity_ux20_and_ab_suite_passes_offline`, `u07b_percentile_ceil_math_matches_spec`, `u07b_human_check_template_never_claims_pass`) running under `cargo test --offline --locked`.
- Updated `desktop/src/project_host.rs`:
  - `register_default_readonly_ab` automatically seeds `ab_readonly_opt_a` and `ab_readonly_opt_b` when `candidate_store` is empty without mutating `current_rev` or `state_hash`.
  - Added `reopen_store_from_disk()` for real `ProjectStore::open_store` cross-handle reopen verification (`MV-X4-PROD`).
- Updated `desktop/src/server.rs` & `desktop/src/bin/montacut_desktop.rs`:
  - CLI flags: `--out-dir`, `--machine-tag`, `--cold-runs`, `--warm-runs`, `--measure-uncached-scrub` / `--skip-uncached-scrub` (alongside `--watchdog-secs`, `--stall-secs`).
  - Exposed autorun config fields in `/api/bootstrap`.
  - Added `duration_frames` support and `playback_done` WebSocket notification to `/api/detached/playback`.
  - Added U07b endpoints: `POST /api/project/reopen_store`, `POST /api/u07/run_core_parity`, `POST /api/u07/write_artifact`, `POST /api/u07/capture_detached_png`, `POST /api/u07/export_human_check`.

### 1.3 Frontend Autorun Harness, `H-01`~`H-04` Support Package & Unit Tests
- Added `src/lib/editor/u07Runner.ts` (wired via `?autorun=` / `boot.autorun` in `EditorShell.svelte` and API clients in `src/lib/editor/api.ts`, `src/lib/editor/types.ts`):
  - `runUiParityAndUx20`: drives core parity, 4x30 keymap conflict audit, live `IR-09` modal test, live `MV-X4-PROD` reopen Undo/Redo, fixed A/B 20x toggle, Shorts `LOCK-05` block check, 5 detached Metal/UI screenshots, and `PENDING_HUMAN_CHECK` export.
  - `runUiLoad400_500`: executes `tl400` and `tl500` Cold + Warm passes across `SC-01`~`SC-05` including `SC-04` `-g 15` 256f LRU `cached` vs `--no-scrub-cache`/`use_cache=false` `uncached` split (`OPEN-R12-5`), stale epoch rejection checks, 5-stage `engine_core_ms` vs `ui_overhead_ms <= 16.0ms`, RSS sampling, and clean watchdog heartbeat/termination.
- Enhanced `src/components/editor/HumanCheckDrawer.svelte` (`H-01`~`H-04` support package):
  - `H-01`: Interactive Korean IME 3-layer composition guard test box + leak counter.
  - `H-02`: Live resolution/scale probe (`/api/host_window` `monitor_info`), 90% Safe Area toggle, window restore.
  - `H-03`: 60s reference playback toggle (`duration_frames: 1800`) + live `av_drift_ms`, `decode_ms`, `present_ms`.
  - `H-04`: Specimen/aspect switcher (`MV 1344x768`, `Shorts 1080x1920`, `TL400`, `TL500`) + reviewer notes textarea + `[확인 지원 패키지 저장 (PENDING_HUMAN_CHECK)]` export (`json` + `md`). Never auto-passes `H-01`~`H-04`.
- Added pure-TS unit tests in `src/lib/editor/u07Harness.test.ts`.

### 1.4 Reproducible Mac 2 Orchestrator (`scripts/u07/run.mjs`)
- Added `scripts/u07/run.mjs` (`prepare`, `parity`, `ux`, `smoke`, `load`, `manual`, `summarize`, `all`) with external watchdog timeout (`1260s`), internal watchdog (`--watchdog-secs 1200 --stall-secs 90`), non-PII machine profile logging, and Mac 2 env configuration (`MONTACUT_U07_CACHE`, `MONTACUT_U05_CACHE`, `MONTACUT_U06_CACHE`, `CARGO_TARGET_DIR`, `MONTACUT_MACHINE_TAG`).

## 2. Checks Executed on Mac 1 (Minimal Frontend/Syntax Only)
Per the Machine Separation rule (`cargo` and `./scripts/test-all.sh` prohibited on Mac 1), only lightweight frontend/syntax checks were run on Mac 1:
- `npm run check`: **0 errors** (4 pre-existing a11y warnings in `TimelineDom.svelte`).
- `npx vitest run src/lib/editor src/lib/reference.test.ts`: **5/5 files passed, 21/21 tests passed** (includes `u07Harness.test.ts`, `imeGuard.test.ts`, `keymap.test.ts`, `timelineMath.test.ts`, `reference.test.ts`).
- `node --check scripts/u07/run.mjs`: **passed** (exit 0).
- Integrity checks: `engine/target` absent (`ABSENT`), protected files (`project.yaml`, `scaffold.lock.json`, `scripts/test-all.sh`, `package.json`, `package-lock.json`, `engine/`, `fixtures/`, `spike/`) unmodified, `git remote | wc -l == 0`.

## 3. Exact Mac 2 Verification & Harness Execution Commands
Muse should run the following commands on Mac 2 using an exported clean `git archive` working copy at `/Volumes/montacut-vol/work/montacut-u07b`:

```zsh
export PATH=/opt/homebrew/bin:/Users/pixelwide/.local/bin:/Users/pixelwide/.cargo/bin:/Users/pixelwide/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
export CARGO_TARGET_DIR=/Volumes/montacut-vol/work/target
export MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/work/cache
export MONTACUT_U05_CACHE=/Volumes/montacut-vol/work/cache/u05
export MONTACUT_U06_CACHE=/Volumes/montacut-vol/work/cache/u06
export MONTACUT_U07_CACHE=/Volumes/montacut-vol/work/cache/u07
export MONTACUT_MACHINE_TAG=mac2

cd /Volumes/montacut-vol/work/montacut-u07b
npm ci
./scripts/test-all.sh
(cd desktop && cargo test --offline --locked && cargo build --release --offline --locked)

# U07b automated desktop harnesses (with internal 1200s/90s + external 1260s watchdogs)
node scripts/u07/run.mjs prepare --machine-tag mac2
node scripts/u07/run.mjs parity --machine-tag mac2
node scripts/u07/run.mjs load --machine-tag mac2 --cold-runs 1 --warm-runs 3
node scripts/u07/run.mjs summarize --machine-tag mac2

# Optional interactive human verification session (H-01..H-04)
node scripts/u07/run.mjs manual --machine-tag mac2
```

## 4. `PENDING_MAC2_MEASURE`
- `desktop cargo test --offline --locked` (including `u07_harness` tests) and `cargo build --release --offline --locked` on Mac 2.
- `./scripts/test-all.sh` full regression on Mac 2.
- Live `montacut_desktop --autorun parity_and_ux20` output JSON (`parity_ux20_mac2.json`, `core_parity_ux20.json`) and 5 PNG captures under `$MONTACUT_U07_CACHE/screens/`.
- Live `montacut_desktop --autorun load_400_500` canonical Mac 2 metrics (`tl400` / `tl500` Cold 1 + Warm 3, `SC-01`~`SC-05`, `SC-04` `-g 15` `cached` vs `uncached` p50/p95/p99/max, `rss_mb`, `ui_overhead_ms <= 16.0ms`) tagged strictly `machine_tag=mac2`.

## 5. `PENDING_HUMAN_CHECK`
All four human checks remain explicitly `PENDING_HUMAN_CHECK`:
- `H-01`: 리타임·립싱크 보컬/안무 인지 정합성 + 한글 IME 실감 확인
- `H-02`: 다해상도 실창 가독성 및 90% Safe Area 여백 확인
- `H-03`: 실제 편집 작업 중 키보드/마우스 조작감 및 60초 A/V 체감 동기
- `H-04`: Shorts/MV 다화면 종횡비 크롭·레터박스 정책 확인

## 6. Next Unit Handoff (`U08`)
- After Muse records Mac 2 test/build/benchmark results (`u07_summary_mac2.json`) and an operator completes the exported `H-01`~`H-04` checklist, U08 can build on the stabilized `desktop/` manual editor host, fixed A/B preview slot interface (`SelectPreviewBranch`), and `Session` history/store integration to introduce live AI branch planning/application (`U10` multi-branch apply).
