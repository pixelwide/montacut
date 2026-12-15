# Montacut DEV-U08a Implementation & Verification Handoff

- Date: 2026-12-15
- Base commit: `073536c` (`DEV-U07b` verified on Mac 2)
- Authoritative spec: `design-collab/DEV-U08-SPEC-NEON.md` (with `DEV-U08-SPEC-ASTRA.md` supplementary, per Muse R13 adoption decisions)
- Execution machine split: Code edits and local Git commit on **Mac 1** only; Rust build/tests, `./scripts/test-all.sh`, and HTP Chorus E2E render/verification harness execution on **Mac 2**.

## 1. Scope Boundaries (U08a vs U08b / Level 1 vs Level 2)
- **U08a (This Unit)**: Product desktop local-export/proxy/master-audio gap closure + UI (`ExportModal.svelte`, `HumanCheckDrawer.svelte` `M-01`~`M-05`) + isolated HTP 30s chorus automated E2E harness (`desktop/src/u08_harness.rs`, `scripts/u08/stage_htp.mjs`, `scripts/u08/run.mjs`) + Level 2 full-song annex template (`docs/U08-FULL-SONG-LOG.md`).
- **Level 1 Minimum Bar**: Hold That Pose 30s chorus (`[905, 1625)` @ 24fps = `720f`, 46 active clips + 3 WAVs + 2 quarantined/blind-reference = 51 files, `magnetic_mode: false`, origin `905/24`).
- **Level 2 (`docs/U08-FULL-SONG-LOG.md`)**: `DEFERRED_TO_L2 / NOT_RUN` (full-song MV + Shorts multi-axis convergence gate; never rolled into U08a/U08b pass).
- **U08b (Next Human Unit)**: Operator live-window completion, listening/viewing of `SwBitExact`/`HwDecodeExact` outputs, and sign-off on `M-01`~`M-05` and `H-01`~`H-04` (`PENDING_HUMAN_CHECK`).

## 2. Implemented Changes (U08a Scope)

### 2.1 Stage A — Desktop Local Export, Proxy Sidecar & Master Audio Gaps
- **`desktop/src/render_host.rs`** (exported in `desktop/src/lib.rs`):
  - `resolve_master_audio_wav(project, media_root)`: explicitly resolves the master audio WAV only from enabled, unmuted `TrackKind::AudioMaster` tracks and `AssetRole::MasterAudio` (`original_30s.wav`), blocking fallback to `guide` / `vocal` / `mr` assets.
  - `resolve_safe_out_dir(out_dir, fallback)`: rejects empty or `..` traversal paths before writing render artifacts.
  - `check_project_pre_render_diagnostics(project, media_root)`: wraps `build_render_recipe(project)` and `check_pre_render_gate(project, &recipe, media_root)`.
  - `compare_preview_vs_output_cuts(project, decoders, mp4_path, cut_frames)`: extracts output frames via `ffmpeg` (`-f rawvideo -pix_fmt rgb24`) at every timeline cut start and compares RGB24 against `CompositorContext::render_timeline_frame` with overlays/markers disabled to check `0f` boundary alignment.
  - `execute_local_render` & `execute_verify_pair`: runs `render_project_local` (`SwBitExact` / `HwDecodeExact`), optional `verify_rendered_pair` (`mp4_bytes_equal`, `decoded_video_framemd5_equal`, `decoded_audio_pcm_equal`, `master_pcm_max_abs_diff`), optional `replay_recipe_local`, and cut-boundary preview parity; computes `sha256_of_file` and updates `RenderJobState`.
- **`desktop/src/decoder.rs`**:
  - Added `ProxyMapSidecar` (`.proxy_map.json`) parsing and `register_project_assets_with_roots(project, roots)` so registered decoders prefer proxy video paths (`proxy_width` / `proxy_height`) with fallback to `probe_media_file` / image-sequence dimensions.
  - Added `CompositorContext::from_decoders` and `DecoderRegistry::spec_for`.
- **`desktop/src/audio_out.rs`**:
  - Replaced static global PCM buffers with `Mutex<Arc<Vec<f32>>>` + `AtomicU64` + non-blocking `try_lock()` in the CoreAudio render callback, adding `CoreAudioPlayer::replace_pcm`, `pcm_frame_count`, and `src_sample_rate` for instant project/audio swap.
- **`desktop/src/server.rs` & `desktop/src/bin/montacut_desktop.rs`**:
  - Added HTTP APIs: `POST /api/render/local`, `POST /api/render/verify`, `GET /api/render/status`, `POST /api/u08/run_chorus_e2e`, `POST /api/u08/export_human_check`.
  - Extended `BootstrapResp` with `u08_human_checks` (`M-01`~`M-05`) and `render_status` while preserving `pending_human_checks` (`H-01`~`H-04`).
  - Wired `swap_audio_player_for_project` on build/open/reopen/specimen load.
  - Added `--verify-reopen-store <store_dir> <report_json>` subprocess mode (for `MV-X4-PROD` cross-process store reopen), `--u08-htp-copy <path>`, `--headless-u08`, and `--autorun u08_chorus_e2e`.
- **Frontend (`src/lib/editor/`, `src/components/editor/`)**:
  - `src/lib/editor/types.ts` & `src/lib/editor/api.ts`: typed interfaces and fetch helpers for local render, render verify/status, U08 chorus E2E, and `M-01`~`M-05` human-check package export.
  - `src/components/editor/ExportModal.svelte`: `[로컬 출력]` modal with pre-render gate diagnostics, mode (`SwBitExact` / `HwDecodeExact`), preset (`htp_master_1344x768` / `shorts_1080x1920`), dual verification toggle, `0f` preview comparison toggle, recipe replay toggle, and result evidence display (MP4/WAV SHA-256, `master_pcm_max_abs_diff`, `0f` offset, replay match).
  - `src/components/editor/HumanCheckDrawer.svelte`: added U08 `M-01`~`M-05` tab + `[U08 확인 지원 패키지 저장 (PENDING_HUMAN_CHECK)]` export (`auto_pass_prohibited: true`).
  - `src/components/editor/EditorShell.svelte`: wired `[로컬 출력]` button, `ExportModal`, `M-01`~`M-05` state, and `autorun === 'u08_chorus_e2e'`.
  - `src/lib/editor/u08Export.ts` & `src/lib/editor/u08Export.test.ts`: frontend guard helpers and 4 unit tests (`pre-render gate`, safe `out_dir`, `PENDING_HUMAN_CHECK` enforcement, summary formatting).

### 2.2 Stage B & Stage C — Staging Audit, Chorus Harness & Full-Song Annex
- **`scripts/u08/stage_htp.mjs`**:
  - Defines the 51-file HTP asset registry (`42` raw/clip MP4 + `4` YAW proxy/variant + `3` WAV + `1` quarantined `S1-C10_H3_INT8_원본_v001.mp4` + `1` quarantined `baseline_finished_30s_1344x768_BLIND_ONLY.mp4`).
  - Subcommands: `audit-mac1` (read-only SHA-256 against `htp_originals_before.sha256`), `stage-copy` (builds isolated `chmod 444` staging copy), `audit-copy`, `verify-diff`, `init-project` (writes `htp_ingest_manifest.json` + `htp_chorus_init.project.json` with `magnetic_mode: false`, `origin_once_rational` `905/24`, `LOCK-01`, `B01`~`B12`, `A01`~`A10`).
- **`desktop/src/u08_harness.rs`**:
  - `assemble_htp_chorus_v0_project`: deterministic 51-asset ingest & V0 9-cut `[0, 720)` assembly (`clp_v0_01`..`clp_v0_09`, including `htp_s1_c11` 89f + `htp_d1_c11` 20f across `[64, 173)`).
  - `run_chorus_edit_and_negatives`: V0 -> V1 (3 edits) -> Undo/Redo -> V2 (2 edits + `B03` snap trim) -> Undo/Redo -> `save_generation` -> fresh-process `--verify-reopen-store` Undo/Redo (`MV-X4-PROD`) + 6 negative counterexamples (`NEG-01` quarantined raw clip, `NEG-02` quarantined blind reference, `NEG-03` unauthorized `LOCK-01` move/delete, `NEG-04` silent fallback block / invalid edit rejected cleanly, `NEG-05` out-of-range source/tail clamp, `NEG-06` `AudioMaster` guide-track rejection).
  - `run_u08_chorus_e2e`: runs edits + negatives, `SwBitExact` + `HwDecodeExact` dual renders, `verify_rendered_pair`, `replay_recipe_local`, `0f` cut-boundary preview comparison, and copy before/after SHA-256 diff.
- **`scripts/u08/run.mjs`**: Mac 2 orchestrator (`prepare | e2e | render | verify | manual | summarize | all`, plus `--run <subcmd>`) with watchdogs (`--watchdog-secs`, default 1500s) and non-PII machine profile output (`u08_summary.json` / `.md`, `u08_human_check_package.json` / `.md`).
- **`docs/U08-FULL-SONG-LOG.md`**: Level 2 full-song annex (`DEFERRED_TO_L2 / NOT_RUN`).

## 2.3 Post-4713ba4 Compile Fix (`PENDING_MAC2_REVERIFY`)
- Triggered by Mac 2 validation log on `4713ba4` (`/Volumes/montacut-vol/work/test-u08a-4713ba4.log`):
  - `npm ci` (`NPM_EXIT:0`), `./scripts/test-all.sh` (`TEST_EXIT:0`, `ALL CHECKS PASSED`), and `stage-copy` (`STAGE_EXIT:0`, 51 files) passed on Mac 2.
  - `cargo test --manifest-path desktop/Cargo.toml --offline --locked` (`DESKTOP_TEST_EXIT:101`) and `cargo build --release` (`DESKTOP_BUILD_EXIT:101`) failed with 15 `montacut-desktop` lib compile errors + warnings, causing `node scripts/u08/run.mjs all` to stop at `U08_EXIT:1` without collecting `A-01`~`A-08`.
- Fixes applied against actual `montacut-core` / `montacut-ir` / `montacut-media` APIs (zero changes to `engine/`, `desktop/Cargo.*`, or protected files):
  - `desktop/src/decoder.rs`: `VideoStreamMeta::nb_frames` is `i64` (not `Option<i64>`); replaced `.unwrap_or(fallback_frames)` with `if video.nb_frames > 0 { video.nb_frames } else { fallback_frames }.max(1)`.
  - `desktop/src/u08_harness.rs`:
    - Destructured `(mut store, _init_meta) = ProjectStore::init_handle(store_dir, &session)` instead of binding the `(ProjectStore, GenerationMeta)` tuple directly.
    - Matched `CommandOutcome::Committed { .. }` (which has no `hashes_after` field) and computed `FourStateHashes` via `session.four_state_hashes()`, and read `session.four_state_hashes()` after `commit_undo`/`commit_redo` while cross-checking `UndoRedoOutcome::{state_hash, frame_map_hash}` against `FourStateHashes`.
    - Fixed `execute_local_render(..., &[store_dir.to_path_buf()], ...)` (`&[PathBuf]` instead of `&[&Path]`).
    - Moved `AssetStatus` and `QuarantineReason` imports into `#[cfg(test)] mod tests` and removed unused `PathBuf`.
  - `desktop/src/render_host.rs`: removed unused `CumulativeProtectedSet` and `Markers` imports from `#[cfg(test)] mod tests` (referenced explicitly via `montacut_ir::model::...`).
  - `desktop/src/bin/montacut_desktop.rs`: fixed hidden binary crate path E0433 (`montacut_desktop::u08_harness::` -> `montacut_desktop_lib::u08_harness::` in `--verify-reopen-store` and `--headless-u08` paths matching `[lib] name = "montacut_desktop_lib"`).

## 2.4 Post-`a5d5688` Desktop Test Failures & Parallel Race Fix (2차 수정, `PENDING_MAC2_REVERIFY`)
- Triggered by Mac 2 validation log on `a5d5688` (`/Volumes/montacut-vol/work/test-u08afix-a5d5688.log`):
  - `npm ci` (`NPM_EXIT:0`), `./scripts/test-all.sh` (`TEST_EXIT:0`, `ALL CHECKS PASSED`), `desktop` `cargo build --release` (`DESKTOP_BUILD_EXIT:0`), and `stage-copy` (`STAGE_EXIT:0`) passed on Mac 2.
  - `cargo test --manifest-path desktop/Cargo.toml --offline --locked` (`DESKTOP_TEST_EXIT:101`) had **12 passed, 4 failed**, and `node scripts/u08/run.mjs all` aborted at `U08_EXIT:1` before collecting `A-01`~`A-08`.
- Fixes applied on Mac 1 (zero changes to `engine/`, `desktop/Cargo.*`, `fixtures/synthetic/`, or protected files):
  1. **`desktop/src/render_host.rs` — `canonicalize_or_lexical` multi-level non-existent path normalization**:
     - Root cause: `canonicalize_or_lexical` checked only `path` and `path.parent()`. On macOS (`std::env::temp_dir()` = `/var/folders/...` symlinked to `/private/var/folders/...`), an existing `cache` root resolved to `/private/var/.../cache`, whereas a 2-level uncreated child `cache/renders/custom` fell back lexically to `/var/.../cache/renders/custom`, causing `starts_with_normalized(candidate, cache)` to return `false` (`resolve_safe_out_dir_blocks_traversal_and_media_root` failure) and risking a similar bypass on nested uncreated paths inside `media_root`.
     - Fix: Walk ancestors upward until the deepest existing ancestor is canonicalized via `std::fs::canonicalize`, then re-append the non-existent trailing components without weakening `..` traversal rejection or `media_root` blocking (also added nested `media.join("nested/custom")` block assertion in `resolve_safe_out_dir_blocks_traversal_and_media_root`).
  2. **`desktop/src/render_host.rs`, `desktop/src/u08_harness.rs`, `desktop/src/u07_harness.rs`, `desktop/src/decoder.rs` — Parallel test temp-dir isolation**:
     - Root cause: `render_host::tests::test_project_for_audio_and_cuts` shared `std::env::temp_dir().join(format!("montacut_render_host_test_{}", std::process::id()))` across parallel test threads (`collect_exported_cut_boundaries_extracts_internal_cuts` and `resolve_master_audio_ignores_guides_and_picks_master_track`), racing on `remove_dir_all`/`create_dir_all`/`write` and causing alternating `NotFound` errors. Full `desktop/src/` audit found the same `pid`-only pattern in `render_host::tests::resolve_safe_out_dir_blocks_traversal_and_media_root`, `u08_harness::tests::u08_chorus_edit_undo_redo_reopen_and_6_negatives_pass_offline`, `decoder::tests::register_project_assets_uses_proxy_map_sidecar_dimensions`, and nanosecond-only uniqueness in `u07_harness::unique_temp_dir` (zero `env::set_var`/`remove_var` calls or static mutable test globals exist in `desktop/src/`).
     - Fix: Added `AtomicU64` monotonic sequence counters to per-test temporary directories across all 4 files (`unique_test_dir` / `AtomicU64` sequence + `pid`).
  3. **`desktop/src/u08_harness.rs` — `NEG-5-UNAPPROVED-SPEED` source budget ordering**:
     - Root cause: `clp_v1_04` is `126f` and `htp_dr1_c12` has `126f` duration. Using `2x` speed (`Speed { num: 2, den: 1 }`) required `126 * 2 = 252f` of source (`manual.rs`), so `LockEngine::evaluate` (`lock.rs`) hit `check_source_shortage` before `check_speed_and_output_and_gaps` and returned `CONFLICT_SOURCE_SHORTAGE` instead of `CONFLICT_UNAPPROVED_SPEED`.
     - Fix: Updated `NEG-5-UNAPPROVED-SPEED` (`u08_harness.rs`) to test an unapproved `0.5x` speed change (`Speed { num: 1, den: 2 }`, `new_src_range: fr24(0, 63)`, `speed_approved: false`) where required source `126 * 1/2 = 63f <= 126f` satisfies `check_source_shortage` and isolates `CONFLICT_UNAPPROVED_SPEED` (`DEV-U08-SPEC-NEON.md`).
  4. **`desktop/src/u07_harness.rs` — `VideoPrimary` gapless invariant vs `VideoOverlay` & roll handle in U07 parity / UX20**:
     - Root cause: `LockEngine::check_speed_and_output_and_gaps` (`lock.rs`) enforces continuous gapless `[0, target_duration)` coverage on every `TrackKind::VideoPrimary` track while exempting `TrackKind::VideoOverlay`. `UX20 trim_drag_edge` alternated non-ripple `DragEdge` (`599 <-> 600`) on `clp_conn_B` (`trk_v1`, `VideoPrimary`), so every even iteration created a `[599, 600)` gap and was rejected (`missed_inputs = 10`). Inspection of `mv_v0.project.json` and `lock.rs` also confirmed the same `VideoPrimary` gapless rejection for `KP-02` (non-ripple `TrimEnd -3f`) and `KP-07` (`DeleteSelected ripple:false`), plus a `0`-frame source-start underrun (`0 - 2 = -2`) in `KP-03` (`RollEdit 420 -> 418` on `clp_conn_B` `src_range [0, 180)`).
     - Fix (per `DEV-U07-SPEC-ASTRA.md` overlay specimen guidance, without touching `fixtures/synthetic/` or `engine/`): added local helpers `with_overlay_track(&mv_v0)` (adds `TrackKind::VideoOverlay` `trk_v2` with `[60, 120)` `clp_ovl_trim` and `[150, 210)` `clp_ovl_keep`) and `with_roll_handle(&mv_v0)` (`clp_conn_B` `src_range [6, 186)` inside `186f` asset), moving non-ripple `KP-02`, `KP-07`, and `UX20 trim_drag_edge` (`119 <-> 120` x20) onto `clp_ovl_trim` and running `KP-03` on `with_roll_handle(&mv_v0)`.

## 3. Checks Executed on Mac 1 (Lightweight Frontend, Syntax & Read-Only Audit Only)
Per the Mac 1 / Mac 2 execution split (`cargo`, `./scripts/test-all.sh`, builds, and renders were NOT executed on Mac 1):
- `npm run check` (`svelte-check --tsconfig ./tsconfig.app.json && tsc -p tsconfig.node.json`): **0 errors** (4 pre-existing a11y warnings in `src/components/editor/TimelineDom.svelte`).
- `npx vitest run src/lib/editor src/lib/reference.test.ts`: **6/6 files passed, 25/25 tests passed** (`timelineMath.test.ts` 5, `reference.test.ts` 4, `imeGuard.test.ts` 3, `keymap.test.ts` 5, `u08Export.test.ts` 4, `u07Harness.test.ts` 4).
- `node --check scripts/u08/stage_htp.mjs && node --check scripts/u08/run.mjs`: **passed** (exit 0).
- `git diff --check`: clean (exit 0).
- Static Rust API cross-check across `desktop/src/` (`decoder.rs`, `u08_harness.rs`, `render_host.rs`, `audio_out.rs`, `project_host.rs`, `server.rs`, `u07_harness.rs`, `bin/montacut_desktop.rs`): verified against `montacut-core`, `montacut-ir`, and `montacut-media`.

## 4. Exact Mac 2 Verification & Harness Execution Commands (`PENDING_MAC2_REVERIFY`)
Muse should export a clean `git archive` copy to Mac 2 (e.g., `/Volumes/montacut-vol/work/montacut-u08a`) and run:

```zsh
export PATH=/opt/homebrew/bin:$HOME/.local/bin:$HOME/.cargo/bin:$PATH
export CARGO_TARGET_DIR=/Volumes/montacut-vol/work/target
export MONTACUT_RUNTIME_CACHE=/Volumes/montacut-vol/work/cache
export MONTACUT_U05_CACHE=/Volumes/montacut-vol/work/cache/u05
export MONTACUT_U08_COPY=/Volumes/montacut-vol/work/cache/u05/htp_copy
export MONTACUT_U08_OUT=/Volumes/montacut-vol/work/cache/u08
export MONTACUT_MACHINE_TAG=mac2

cd /Volumes/montacut-vol/work/montacut-u08a
npm ci
./scripts/test-all.sh

# Desktop unit tests (including audio_out, decoder, render_host, u08_harness offline tests)
cargo test --manifest-path desktop/Cargo.toml --offline --locked

# U08 Level 1 Chorus Automated E2E + Dual Render + Verify + Summary (uses 1500s watchdog)
node scripts/u08/run.mjs all \
  --copy-root "$MONTACUT_U08_COPY" \
  --cache-dir "$MONTACUT_RUNTIME_CACHE" \
  --u05-cache "$MONTACUT_U05_CACHE" \
  --out-dir "$MONTACUT_U08_OUT" \
  --watchdog-secs 1500
```

> Note: If `$MONTACUT_U08_COPY` on Mac 2 does not yet contain `htp_copy`, ensure staged HTP media is placed under `$MONTACUT_U08_COPY` (read-only `0444`) or run `node scripts/u08/stage_htp.mjs stage-copy --copy-root "$MONTACUT_U08_COPY"` on the host holding the originals before running `run.mjs all`.

## 5. Expected Automated Evidence (`A-01` ~ `A-08`) on Mac 2
- **`A-01` Originals / Copy SHA-256 Diff**: `a01_diff_count == 0` across all 51 files (`htp_copy_before.sha256` == `htp_copy_after.sha256`, matching `htp_originals_before.sha256`).
- **`A-02` Proxy Register & `.proxy_map.json` Parsing**: `a02_proxy_count >= 46` and sampled `a02_sample_proxy_dims` within `<= 640px` width/height from `.proxy_map.json` sidecars.
- **`A-03` Master Audio Resolution**: `a03_master_wav` resolves explicitly to `original_30s.wav` (`AudioMaster`, enabled & unmuted), never `vocal_30s.wav` or `mr_30s.wav`.
- **`A-04` Chorus Init Integrity**: `magnetic_mode == false`, `origin_audio_sample == 1810000` (`905/24` @ 48kHz), `LOCK-01`, `B01`~`B12`, `A01`~`A10` present, 2 quarantined assets excluded from tracks.
- **`A-05` 2-Round Manual Edits (`V0->V1->V2`) + Fresh-Process Reopen**: `undo_redo_roundtrip_ok == true` and `--verify-reopen-store` subprocess `reopen_check.ok == true` with matching `FourStateHashes`.
- **`A-06` 6 Negative Counterexamples**: all 6 cases in `negative_cases` report `ok == true` (`NEG-01`..`NEG-06` cleanly rejected without partial mutation or state-hash drift).
- **`A-07` Dual Render (`SwBitExact` / `HwDecodeExact`) + Replay + `0f` Parity**: `sw_render.ok == true`, `hw_render.ok == true`, `mp4_bytes_equal == true` (SW deterministic), `decoded_video_framemd5_equal == true` (HW), `master_pcm_max_abs_diff == 0` on both, `replay` matches `output` SHA-256, and `preview_vs_output.all_zero_frame_aligned == true` (`max_offset_frames == 0`).
- **`A-08` Human-Check Package Enforcement**: `u08_human_check_package.{json,md}` generated with `overall_status: "PENDING_HUMAN_CHECK"` and `auto_pass_prohibited: true`.

## 6. Pending Items (`PENDING_MAC2_REVERIFY` & `PENDING_HUMAN_CHECK`)
- **`PENDING_MAC2_REVERIFY`** (`A-01` ~ `A-08` still **uncollected**: `a5d5688` passed `desktop` `cargo build --release`, `./scripts/test-all.sh`, and `stage-copy`, but failed 4 `desktop` `cargo test` cases with `DESKTOP_TEST_EXIT:101` and stopped `node scripts/u08/run.mjs all` at `U08_EXIT:1`):
  - `U08a` re-run on Mac 2 after 2nd fix commit: `./scripts/test-all.sh`, `cargo test --manifest-path desktop/Cargo.toml --offline --locked`, `cargo build --release --manifest-path desktop/Cargo.toml --offline --locked`, `node scripts/u08/run.mjs all` (collecting `A-01`~`A-08`, `u08_chorus_e2e_report.json`, and `summary/u08_summary.{json,md}`).
  - `U07b` carry-forward (Muse will collect together on Mac 2): U07b `parity_ux20_mac2.json`, `load_400_500` canonical Mac 2 metrics, and desktop screenshots.
- **`PENDING_HUMAN_CHECK`**:
  - `M-01` ~ `M-05` (U08 manual MV chorus checks, in `ExportModal`/`HumanCheckDrawer` & `u08_human_check_package.{json,md}`)
  - `H-01` ~ `H-04` (U07b live desktop checks)
  - Neither set is auto-passed by U08a scripts or Rust/TS tests.

## 7. Next Unit Handoff (`U08b` / `U09` / `U11`)
- **`U08b`**: After Muse verifies `U08a` (`A-01`~`A-08`) on Mac 2, an operator completes live GUI review of the V2 timeline and exported `SwBitExact`/`HwDecodeExact` artifacts, then signs `M-01`~`M-05` & `H-01`~`H-04` for Level 1 closure.
- **`U09`**: Shorts 15s (`450f`, `1080x1920`) manual edit/export track using the same `render_host.rs` / `ExportModal.svelte` pipeline (`shorts_1080x1920` preset) — required alongside `U08` before any Level 2 convergence claim.
- **`U11`**: Automated AI MV/Shorts orchestration building atop verified `U08` + `U09` manual/export foundations.
