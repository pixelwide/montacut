# U13-P4 DONE — Desktop platform backend abstraction

- Unit: `U13-P4` (Track P · Wave P2)
- Branch: `par/cb-u13p4`
- Base commit: `9b73adf`
- Scope files:
  - New: `desktop/src/platform_window.rs`, `desktop/src/preview_surface.rs`, `desktop/tests/platform_seam.rs`, `docs/U13-P4-DONE.md`
  - Modified: `desktop/Cargo.toml`, `desktop/src/{lib,audio_out,server}.rs`, `desktop/src/bin/montacut_desktop.rs`
  - `desktop/Cargo.lock` unchanged (0 new external crates; target-gated dependency move did not alter lock resolution)

## Implemented

1. **`desktop/Cargo.toml` target gate**
   - Moved `coreaudio-rs`, `block2`, `objc2`, `objc2-core-foundation`, `objc2-foundation`, `objc2-app-kit`, `objc2-metal`, `objc2-quartz-core`, `objc2-core-graphics` into `[target.'cfg(target_os = "macos")'.dependencies]`.
   - No new external crates; `desktop/Cargo.lock` SHA-256 unchanged.
2. **`desktop/src/platform_window.rs`**
   - Encapsulates App Nap prevention (`NSUserDefaults` / `NSProcessInfo`), app/window activation (`NSApplication` / `NSRunningApplication` / `orderFrontRegardless`), detached-window fronting, and occlusion detection (`occlusionState`).
   - macOS implementation is the previous binary code moved verbatim; non-macOS has safe tao-based fallbacks (`window_is_unoccluded = true`, focus via `set_focus`, fullscreen via portable tao APIs).
   - `montacut_desktop.rs` call sites replaced; no direct `objc2`/`tao::platform::macos` imports remain in the binary.
3. **`desktop/src/preview_surface.rs`**
   - `PreviewSurface` trait: `attach_to_window`, `device_name`, `backend_kind`, `present_rgba`, `last_rgba_handle`.
   - macOS `DetachedMetalSurface` implements the trait by direct delegation (CAMetalLayer path/performance unchanged; backend kind `detached_metal_cametal_layer`, capture label `detached_metal_last_rgba`).
   - `SoftwareFallbackSurface` retains the RGBA frame buffer and reports `unverified_software_fallback`; selected on non-macOS.
   - `metal_preview` module is gated to macOS; server surface storage uses `Box<dyn PreviewSurface>`.
4. **`desktop/src/audio_out.rs` & `desktop/src/server.rs`**
   - Unified `AudioPlayer` with backwards-compatible `pub type CoreAudioPlayer = AudioPlayer;`.
   - macOS keeps the existing `coreaudio-rs` render-callback path verbatim; non-macOS compiles the existing monotonic clock fallback (`using_hardware = false`, backend kind `monotonic_fallback_unverified`).
   - Added `backend_kind()` / `using_hardware()` diagnostics and `MONOTONIC_FALLBACK_BACKEND` label.

## New protected hashes (re-freeze in Wave P2 integration)

- `desktop/Cargo.toml`: `d0efa1a597e81291224651b1f52796a9c948a2e8c9fbc3d2699947178b6e54a7`
- `desktop/Cargo.lock`: `ed05b5df1b0aefe729dc7e9be9554865e20686a29c43da018ac0314ec31c0a0b` (unchanged)

## Verification (macOS host, load average ~7.8 <= 8)

- `git diff --check` → exit 0
- `shasum -a 256 desktop/Cargo.toml desktop/Cargo.lock` → values above
- `CARGO_NET_OFFLINE=true cargo test --manifest-path desktop/Cargo.toml --locked --offline --no-fail-fast`
  - `platform_seam`: 6 passed, 0 failed
  - `u12_integration`: 7 passed, 0 failed
  - `montacut_desktop` bin unit: 0 tests
  - lib unit: 25 passed, 1 failed — `u12_harness::tests::u12_protected_files_baseline_hashes_match_repo_root` fails only because `desktop/src/u12_harness.rs` still pins the old `desktop/Cargo.toml` hash `0203d507...`; modifying `u*_harness.rs` is outside U13-P4 ownership and protected-hash re-freezing is deferred to Wave P2 integration per spec. No test was weakened or deleted.
- `CARGO_NET_OFFLINE=true cargo build --manifest-path desktop/Cargo.toml --bin montacut_desktop --locked --offline` → exit 0

## Honesty / UNVERIFIED

- Windows/Linux `rust-std` targets are not installed on this host, so non-macOS compilation itself is **UNVERIFIED** (no target `cargo check` run; no network download).
- Real non-macOS GUI surface (Direct3D/DXGI/Vulkan/Wayland/X11), audio output (WASAPI/PipeWire/ALSA), resize/HiDPI/occlusion behavior, and `p95 <= 3ms` remain **UNVERIFIED** until U13-H1 physical-device verification.
- `SoftwareFallbackSurface` is verified only as a headless RGBA frame-buffer contract on macOS; it is a compile/headless seam fallback, not a GPU surface.
- macOS Level 2 behavior, IR 0.2.1, locks and render output were not changed by this unit; no render/lock tests were rerun beyond the desktop test suite above.
