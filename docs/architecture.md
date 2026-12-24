# Montacut Architecture

## Overview
Montacut is a standalone offline-first video editor scaffolded via the AI Software Factory (`svelte-vite`, `web` target, `app` kind, `none` backend).

## UI vs. Core Engine Separation
- **`src/` (Svelte 5 + Vite Web UI)**: Presentation layer, timeline viewport, keymaps, preview controls, and local state bindings. Platform bootstrap imports remain isolated under `src/platform/`. Never imports Factory runtime modules.
- **`engine/` (Rust Core Workspace, Edition 2024, Resolver 2)**: Deterministic timeline/editing engine organized into four initial crates:
  - `crates/montacut-ir`: Intermediate Representation (`RationalTime`, origin bindings, validation, canonical hashing — `U02`).
  - `crates/montacut-core`: Lock engine, manual edit pipeline, apply/diff engine, history, and atomic snapshot persistence (`U03`–`U04`).
  - `crates/montacut-cli`: Headless CLI for verification and diffing (`U04`).
  - `crates/montacut-bench`: Headless benchmark harness for 100–1,000 clip workloads (`U04`).
- **`fixtures/`**: Synthetic deterministic test fixtures (`U02` onward). Strictly independent from any existing MV production source files.

## External Disk Cache Policy
To avoid writing build artifacts or large media caches onto the internal system SSD:
- **Cargo `target-dir`**: Pinned in `engine/.cargo/config.toml` to `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target`.
- **Runtime / Media / Proxy Cache (reserved)**: `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache` (for `U05`+ media/proxy/waveform caches).
- `engine/target/` and `.montacut-cache/` are excluded in `.gitignore`.

## Local-Only & Pre-Approval Boundary (`D10`)
- All workspace crates carry `license = "UNLICENSED"` and `publish = false`.
- This repository is local-only and private (`git remote` count = 0). No external publication, distribution, paid tooling, or remote push is authorized without explicit boss approval (`D10`).
- Existing MV production files, `design-collab/` design documents, and `factory/` manager sources remain strictly unmodified.

## Patch-Split Structure (2026-12-24)
- Feature decision logic lives in pure ESM modules under `src/modules/` (unit test in `tests/`, contract doc in `docs/modules/`).
- Core files (`engine/`, `desktop/`, `src/lib/editor/`, `src/components/editor/*.svelte`) keep only a 1-line import plus 1–3 lines of calls; see `docs/PATCH-SPLIT-STRUCTURE.md`.
- Release re-basing only replays the small core call-site diff; modules, tests and docs carry over unchanged.
