# DEV-U07a Progress & Handoff Report (수동 실창 1단계: 셸·키맵·패널·단위검증)

- **Date**: 2026-12-15
- **Base Commit**: `964ffde` (U06) -> `7ecc4a2` (U07a initial) -> follow-up compile/static-API fix commit
- **Status**: Mac 1 compile fixes, `desktop/` static API audit, and lightweight TypeScript/Svelte verification complete; **Mac 2 full build/test verification (`./scripts/test-all.sh` & `desktop/` Cargo tests) is `PENDING_MAC2_REVERIFY`** (awaiting Muse re-run on Mac 2 after `7ecc4a2` failed with `TEST_EXIT:101` in `montacut-core` and `desktop/` `cargo fetch --locked` completed with `FETCH_EXIT:0`).
- **Human Checks (`H-01` ~ `H-04`)**: `PENDING_HUMAN_CHECK` (deferred to U07b human evaluation; never automated or claimed passed).

---

## 1. Implemented Scope (U07a)

### A. Core Engine Marker Commands (`engine/crates/montacut-core`)
- `engine/crates/montacut-ir`: **0 modifications** (IR schema unchanged per `OPEN-R12-4`).
- `engine/crates/montacut-core/src/command.rs`: Added `ManualCommand::UpsertBeatMarker { beat: Beat }` (insert or move by `beat_id`) and `ManualCommand::DeleteBeatMarker { beat_id: Id }`.
- `engine/crates/montacut-core/src/impact.rs`: Added `UpsertBeatMarker` / `DeleteBeatMarker` arms in `compute_manual_impact`.
- `engine/crates/montacut-core/src/manual.rs`: Implemented `UpsertBeatMarker` (validates non-empty `beat_id`, valid `RationalTime`, `0 <= frame <= sequence.target_duration`, sorted by `(frame, beat_id)`) and `DeleteBeatMarker`.
- `engine/crates/montacut-core/tests/beat_markers.rs`: Added unit tests covering insert, canonical sorting, move via `UpsertBeatMarker`, invalid rejects, delete/missing delete, `ProjectStore` persist+reopen, and Undo/Redo round-trip *(awaiting Mac 2 `cargo test` execution)*.

### B. Independent Desktop Shell (`desktop/`, promoted from `spike/u06-surface/host/`)
- `desktop/Cargo.toml`, `desktop/Cargo.lock`, `desktop/.cargo/config.toml`: Independent `montacut-desktop` workspace (`tao 0.37.2`, `wry 0.57.1`, `objc2-metal 0.3.2`, `coreaudio-rs 0.13.0`, `axum 0.8.9`, `tokio =1.45.1`, `png 0.17.16`). No `src-tauri/`. `spike/u06-surface/` and `engine/Cargo.lock` untouched.
- `desktop/src/lib.rs`: Replaced hardcoded `30.0fps` / `1344x768` assumptions with `CanvasSpec` + `project_canvas(&project)`, rational `fps_to_f64` / `frames_to_seconds`, `format_timecode`, and `compute_fit_rect`.
- `desktop/src/overlay.rs`: `composite_canvas_frame` with proportional 90% safe area, timecode, A/B branch badge, and subtitle overlay using dynamic canvas dimensions (supports `1344x768` landscape MV and `1080x1920` Shorts portrait).
- `desktop/src/metal_preview.rs`: `DetachedMetalSurface` reallocates backing textures cleanly whenever canvas dimensions change.
- `desktop/src/audio_out.rs`: `CoreAudioPlayer` uses rational `fps` start time, playback speed scaling, reverse mute (`J`), and `silent_default` fallback.
- `desktop/src/decoder.rs`: `ProxyDecoderPool` & `CompositorContext` with 256-frame LRU scrub cache (`DEFAULT_SCRUB_CACHE_CAPACITY = 256`), 15-frame adjacent forward GOP pipe reuse (`ADJACENT_GOP_WINDOW_FRAMES = 15`), `--no-scrub-cache` switch (`HostRuntimeConfig`), rational `fps`, and `register_project_assets`.
- `desktop/src/project_host.rs`: `ProjectHost` wrapping `ProjectStore` + `Session` with `commit_manual`, `commit_keyboard`, `commit_pointer`, `commit_undo`, `commit_redo`, `save_generation`, `is_dirty`, `preview_branch_slots`, `relink_asset`, and `pre_render_status`.
- `desktop/src/server.rs`: Axum HTTP/WS server serving `dist/web`, `/reference`, `/media/*` range requests, `/api/*` command/session/store/keymap/media routes, `/api/preview/frame.png` fallback, and `/ws/detached`.
- `desktop/src/bin/montacut_desktop.rs`: Dual-window macOS shell (`tao` + `wry` + Metal detached window). **Fixed detached-window close bug**: detached `CloseRequested` hides the detached window (`set_visible(false)`) without exiting the app; forwards detached keyboard input over WebSocket (`Escape` returns focus to main window).

### C. Svelte 5 Manual Editor Shell & 6-Panel UI (`src/`)
- `src/App.svelte`: `/` loads `<EditorShell>`; `/reference`, `/reference/settings`, `/reference/error` preserve the U01 reference implementation.
- `src/lib/editor/keymapPresets.ts`, `keymap.ts`, `imeGuard.ts`: Implemented P2 `KEYMAP-UX` (`30` core actions + `4` aux + `3` read-only A/B branch slots × `4` presets, `montacut.keymap.v1` JSON customizer, zero-conflict + OS-reserved validator, `DR-01` non-ripple `Backspace`, 3-layer WKWebView Korean IME guard). See `docs/KEYMAP-UX-SPEC.md`.
- `src/lib/editor/timelineMath.ts`, `types.ts`, `api.ts`: Rational frame math, waveform LOD (`256/1024/4096`), zoom-anchored scroll, deterministic `snapFrame`, typed host API client.
- `src/components/editor/{MediaBin,ViewerPanel,TimelineDom,InspectorPanel,KeymapSettingsModal,ConflictModal,HumanCheckDrawer,EditorShell}.svelte`:
  - 6-panel workspace: source media bin (relink + clip/in-out insertion), viewer panel (overlay controls, playback telemetry, read-only `Ctrl+1/2/3` A/B toggle, detached window toggle), multi-track timeline DOM (tracks, clips, audio waveform bars, beat/section/anchor/reversal markers, drag-to-trim/roll/move with snap guide, Razor tool), inspector panel (selected clip locks `HARD_LOCK` / `AI_GUARD`, trim/replace/relink, inline beat marker & subtitle edit, pre-render gate status), command/Undo-Redo/`ProjectStore` generation save & recovery drawer, and `H-01`~`H-04` pending human check drawer.

---

## 2. Verification Evidence

### Executed on Mac 1 (Lightweight Frontend Type & Pure-TS Unit Checks Only)
Reason: Executed only lightweight TypeScript/Svelte checks on Mac 1 without invoking Rust `cargo` or `./scripts/test-all.sh`.
- `test ! -d engine/target`: **Confirmed absent (`NO_ENGINE_TARGET`)**.
- `npm run check` (`svelte-check --tsconfig ./tsconfig.app.json && tsc -p tsconfig.node.json`): **Exit 0** (`svelte-check found 0 errors and 4 warnings in 1 file`).
- `npx vitest run src/lib/editor src/lib/reference.test.ts`: **Exit 0** — **4 test files passed, 17 tests passed**:
  - `src/lib/reference.test.ts` (4 tests)
  - `src/lib/editor/imeGuard.test.ts` (3 tests)
  - `src/lib/editor/timelineMath.test.ts` (5 tests)
  - `src/lib/editor/keymap.test.ts` (5 tests)

### Mac 2 Full Verification (`./scripts/test-all.sh` & `desktop/` Build/Tests)
- **Status**: `PENDING_MAC2_REVERIFY` (Muse re-run pending)
- **Prior Run on `7ecc4a2`**: `./scripts/test-all.sh` exited `101` (`montacut-core` `manual.rs` 5 compile errors); `desktop/` `cargo fetch --locked` completed on Mac 2 with `FETCH_EXIT:0`.
- **Fixes Applied After `7ecc4a2` (Mac 1, awaiting Mac 2 re-verification)**:
  - `engine/crates/montacut-core/src/manual.rs`: replaced non-existent `beat.time.check()` with `beat.time.seconds()`, and fixed `to_frame(&t, fps)` argument order/reference on lines 952, 970, 993, 994.
  - `engine/crates/montacut-core/tests/beat_markers.rs`: fixed tuple destructuring on `ProjectStore::init_handle` and `ProjectStore::open_store` (dropping writer lock before reopen), and fixed `diagnostics[0].diagnostic.primary_code`.
  - `desktop/src/metal_preview.rs`: fixed `objc2_metal::MTLDrawable` and `objc2_quartz_core::CAMetalDrawable` imports.
  - `desktop/src/lib.rs` & `desktop/src/decoder.rs`: replaced non-existent `Fps::new(...)` with `Fps { num, den }` struct literals, and accumulated `cache_hit |= hit` for V2 PIP decode.
  - `desktop/src/project_host.rs` & `desktop/src/server.rs`: fixed `UndoRedoOutcome`, `SessionViewState`, and `FourStateHashes` module import paths, removed unused `AtomicI64` and no-op lock block, and mapped `shorts_v0` specimen path to `fixtures/synthetic/exchange/shorts.project.json`.
- Per machine-split rules, `cargo test`, `cargo build`, `roundtrip.test.ts` (which invokes `cargo run --bin ir_tool`), `./scripts/test-all.sh`, and `desktop/` builds were NOT executed on Mac 1.

---

## 3. Human Verification Gate (`PENDING_HUMAN_CHECK`)
All human checks remain unverified and marked `PENDING_HUMAN_CHECK`:
- `H-01`: Playback smoothness & audio/video lip-sync perception (`PENDING_HUMAN_CHECK`)
- `H-02`: Interactive timeline scrub/trim feel in macOS WKWebView + Korean 2-set IME real typing (`PENDING_HUMAN_CHECK`)
- `H-03`: Detached Metal surface visual framing (`1344x768` landscape MV & `1080x1920` Shorts portrait) & safe-area readability (`PENDING_HUMAN_CHECK`)
- `H-04`: Overall NLE shortcut ergonomics across presets (`PENDING_HUMAN_CHECK`)

---

## 4. Handoff to Mac 2 Verification & DEV-U07b

1. **Next Action (Mac 2 Re-Verification by Muse)**:
   Run the standard Mac 2 `git archive` verification on the updated U07a fix commit SHA:
   - `./scripts/test-all.sh` (verifies `montacut-core` including `beat_markers.rs`, `npm run build`, Vitest `reference.test.ts` + `roundtrip.test.ts` + editor unit tests, and protected fixtures).
   - `(cd desktop && cargo test --offline --locked)` and `cargo build --release --offline --locked`.
2. **Remaining U07b Work (Not Started in U07a)**:
   - Live keyboard/mouse parity testing across both specimens (`KP-01`~`KP-10`).
   - 20-operation sequential manual stress run (`L-UX20`) + `ProjectStore` reopen parity check.
   - Mac 2 performance & scale tests (`U07-SC01`~`SC05`), including Mac 2 `-g 15` 256-frame LRU scrub cache vs `--no-scrub-cache` comparison (`OPEN-R12-5`).
   - Fixed A/B read-only switching 20-cycle test (`Ctrl+1/2/3`, non-revising).
   - `H-01` ~ `H-04` human evaluation support package.
