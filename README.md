# Montacut

[![License: AGPL v3](https://img.shields.io/badge/license-AGPL%20v3-blue.svg)](LICENSE)
[![Commercial license](https://img.shields.io/badge/license-commercial%20available-green.svg)](LICENSING.md)
[![Status: in development](https://img.shields.io/badge/status-in%20development-orange.svg)](#project-status)
[![Platform: macOS](https://img.shields.io/badge/platform-macOS-lightgrey.svg)](#project-status)

**Montacut is an AI-assisted video editor built for montage editing** — the
cut-heavy, repetitive work behind music videos, shorts, and other edits where
hundreds of clips have to land on a beat, a lyric, or a gesture.

Instead of competing with general-purpose editors feature for feature, Montacut
focuses on one workflow: an AI proposes edit candidates, and a human editor
reviews, locks, and refines them fast — without the AI ever overwriting the
decisions the human already made.

> ⚠️ **Montacut is under active development.** There is no stable release yet,
> APIs and file formats may change, and the editor is currently developed and
> verified on macOS. Windows and Linux support is in preparation, not yet
> verified on real hardware.

## Languages

The core editor UI supports **한국어 · English · 日本語** (some secondary editing panels
are still being localized). On first run it detects the device language, shows a
language selection screen with the detected language marked, and lets you change the
language anytime from the top-right language button. Store listing copy and release
notes are prepared in `docs/store-listing.json`.

## Why Montacut?

General editors are excellent at manual editing, and AI auto-editors are good
at producing a first cut. The gap between them is re-editing: ask an AI to
revise a cut and it tends to redo everything, including the parts you already
fixed by hand. Montacut is designed around closing that gap.

- **Locked edits survive re-editing.** Cuts you lock are treated as intent,
  not suggestions. When the AI generates a new pass, locked manual edits are
  preserved and everything else is re-solved around them.
- **Candidates, not a single answer.** The solver produces multiple edit
  candidates you can branch, compare side by side, and partially adopt.
- **Keyboard-first review.** Approving, rejecting, and adjusting candidates
  is designed to be done from the keyboard, with keymap presets modeled on
  Final Cut Pro, Premiere Pro, DaVinci Resolve, and CapCut.
- **Deterministic render recipes.** The same project and recipe produce the
  same output, so renders are reproducible and diffable.
- **Agent-native and local-first.** A headless CLI (with an MCP
  interface planned) exposes the editing engine to scripts and AI agents. Projects
  and media stay on your machine.

## Project status

Montacut is being built in the open, in small verified increments. As of the
latest commits:

- **Editing core** — intermediate representation (IR) with rational time,
  command/lock/diff engine, undo history, atomic save, crash recovery, and
  media relinking.
- **Candidate solver** — a three-stage AI solver that generates and ranks
  edit candidates under lock constraints.
- **Media and rendering** — FFmpeg-based rendering with deterministic
  recipes, waveform peaks, and proxy/sync checks.
- **Timeline UI** — Svelte-based editor shell with keymaps, diff/lock
  overlays, candidate review, and a vertical (9:16) shorts path.
- **50+ editing-assist modules** integrated under `scripts/`, covering
  markers/chapters, ripple/roll/slip trim, snapping, silence cutting, scene
  detection, subtitle QC and safe areas, multicam sync offsets, loudness and
  true-peak checks, J/L-cut offsets, keyframe easing, export planning and
  recovery, and more — each with its own test suite.
- **7,000+ automated tests** (180 UI tests + 7,002 Node tests), plus Rust workspace tests,
  run as a single gate (`scripts/test-all.sh`) on every integration.

What is **not** done yet: a public release, real-hardware verification on
Windows/Linux, and one-way interchange export (OTIO/FCPXML), which is planned
after the core editing loop is validated with real footage.

## Features

### Editing engine
- Rational-time IR with canonical hashing and validation
- Command-based editing with locks, diffs, and full undo/redo history
- Atomic snapshots, crash recovery, autosave integrity checks
- Headless CLI for verification, diffing, and benchmarking (100–1,000 clip
  workloads)

### AI-assisted editing
- Multi-candidate generation with ranking under lock constraints
- Silence-based auto-cutting, scene-boundary detection, beat/anchor-aware
  candidate placement
- Subtitle tooling: SRT parsing, QC rules, safe-area checks, glyph coverage,
  translation-length expansion checks, script-to-subtitle alignment

### Timeline and review
- Zoom virtualization and waveform level-of-detail for large timelines
- Snapping, overlap detection, gap/black/freeze detection
- Markers with YouTube chapter and CSV export
- Review comments anchored to timeline positions
- Accessibility work: focus traps, keyboard navigation, narrow-screen layout

### Audio
- Loudness / true-peak measurement, ducking plans, crossfade curves
- Sample-rate conversion checks, pitch-preserving speed changes
- A/V sync drift detection, proxy audio sync verification

### Color and export
- Color-space/gamma consistency and legal-range checks
- Export filename collision handling, batch export graph validation,
  export recovery inspection
- CMX3600 EDL exchange, timecode/drop-frame handling

## Tech stack

| Layer | Technology |
| --- | --- |
| UI | Svelte 5 + Vite + TypeScript |
| Desktop host | Rust native host (`tao` + `wry`), macOS-first |
| Editing engine | Rust workspace (edition 2024): `montacut-ir`, `montacut-core`, `montacut-media`, `montacut-solver`, `montacut-cli`, `montacut-bench` |
| Media | FFmpeg / ffprobe |
| Speech | whisper.cpp (planned subtitle pipeline) |
| Assist modules | Dependency-light Node.js (`.mjs`) with `node --test` suites |

## Getting started

### Prerequisites

- Node.js 22+ and npm
- Rust toolchain (stable, edition 2024 support)
- FFmpeg and ffprobe on your `PATH`

### Build and test

```bash
git clone https://github.com/pixelwide/montacut.git
cd montacut
npm ci

# Type-check the UI
npm run check

# UI tests
npm test

# Editing-assist module tests (7,000+ Node tests)
npm run test:scripts

# Build the web UI
npm run build:web

# Rust engine tests
(cd engine && cargo test --workspace)
```

Or run the full gate exactly as CI-style verification does locally:

```bash
./scripts/test-all.sh
```

### Run the UI in development

```bash
npm run dev
```

This starts the Vite dev server for the editor UI. The native desktop host
lives in `desktop/` and is built with Cargo:

```bash
cd desktop && cargo build
```

> Note: some test fixtures and cache paths assume a macOS development
> environment. If a path-related test fails on another platform, please open
> an issue with the log — portability fixes are part of the roadmap.

## Architecture

```
┌────────────────────────────────────────────────────────────┐
│  src/            Svelte 5 editor UI (timeline, keymaps,    │
│                  candidate review, diff/lock overlays)     │
├────────────────────────────────────────────────────────────┤
│  desktop/        Rust native host (tao + wry)              │
├────────────────────────────────────────────────────────────┤
│  engine/crates/                                            │
│    montacut-ir       Rational-time IR, validation, hashing │
│    montacut-core     Locks, commands, diff, history, save  │
│    montacut-media    Media probing, rendering, recipes    │
│    montacut-solver   Candidate generation and ranking      │
│    montacut-cli      Headless verification and diffing     │
│    montacut-bench    Large-timeline benchmarks             │
├────────────────────────────────────────────────────────────┤
│  scripts/        50+ editing-assist modules (Node, tested) │
│  fixtures/       Synthetic, deterministic test fixtures    │
└────────────────────────────────────────────────────────────┘
```

The core idea is a strict split between **intent** and **execution**: the IR
records what the editor decided (including locks), the solver proposes how to
fill the rest, and the renderer executes a deterministic recipe. Because every
stage is a pure, testable transformation, the whole pipeline can be verified
headlessly — which is how most of this repository is developed.

## Roadmap

1. **Real-footage validation** — human verification passes on music-video and
   shorts projects; fix what automated tests cannot see.
2. **Interchange** — one-way OTIO/FCPXML export so Montacut edits can move
   into other tools.
3. **Cross-platform** — Windows and Linux builds verified on real hardware;
   multi-CPU/GPU render paths.
4. **Agent interface** — stabilize the CLI and add an MCP server so external
   agents can drive edits through the same lock/candidate model.
5. **Public release** — packaged builds once the editing loop is proven.

## Contributing

Montacut is developed in small, test-backed increments, and contributions in
the same spirit are welcome:

- **Bug reports** with a minimal reproduction (synthetic fixtures preferred —
  please don't attach copyrighted footage) are very helpful.
- **Assist modules** under `scripts/` are the easiest entry point: each is a
  self-contained Node module with a `node --test` suite. New modules should
  ship with tests and avoid new runtime dependencies.
- **Engine changes** should include Rust tests and keep the IR deterministic:
  same input, same hash, same render.
- Run `./scripts/test-all.sh` before opening a pull request.

Please note the project is pre-1.0: internal APIs may change without notice,
and larger design changes are best discussed in an issue first.

## License

[AGPL-3.0-only](LICENSE) © pixelwide. Commercial license: see [LICENSING.md](LICENSING.md). Contributors: see [CLA.md](CLA.md). Names and marks: see [TRADEMARK.md](TRADEMARK.md). Previously published versions remain MIT; see [LICENSING.md](LICENSING.md).
