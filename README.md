# Montacut (몬타컷)

[![License: AGPL v3](https://img.shields.io/badge/license-AGPL%20v3-blue.svg)](LICENSE)
[![Platform: macOS](https://img.shields.io/badge/platform-macOS-lightgrey.svg)](#status)

**Montacut is a native macOS video editor built with Rust and
[Slint](https://slint.dev), designed so that AI agents can drive every
editing function through the same command API the UI uses.**

The previous web/desktop implementation is retired; this repository now
contains only the native Slint version.

> ⚠️ **Under active development.** There is no stable release yet, and
> project files and APIs may change. Verified on macOS; other platforms
> are not yet verified on real hardware.

## What works today

- Import multiple video clips and audio, play and seek in the preview
- Split, trim, and reorder clips on the timeline
- Place audio on the timeline (frame-accurate placement)
- Save, quit, relaunch, and resume a project, then keep editing
- Export MP4 (H.264 + AAC) with the bundled FFmpeg
- UI in 한국어 · English · 日本語
- Engine process with a command protocol, HTTP adapter, MCP adapter, and
  recipe adapter (`crates/montacut-engine-process`,
  `crates/montacut-protocol`), so scripts and AI agents can execute the
  same edit commands as the GUI

## Build

Requirements: Rust (stable), and `ffmpeg`/`ffprobe` for media handling
and export. On macOS with Homebrew: `brew install ffmpeg`.

```sh
cargo build --release
cargo run --release
```

Build a local macOS test bundle with FFmpeg, FFprobe and their libraries.
Read the [redistribution checklist](THIRD-PARTY-NOTICES.md#ffmpeg) before sharing a build.

```sh
./build-app.sh   # produces Montacut.app
```

## Tests

```sh
cargo test --release
```

## Layout

- `src/` — Slint application (preview, rendering, speaker output)
- `ui/` — Slint UI (`main.slint`, `controls.slint`, `tokens.slint`)
- `crates/montacut-engine-process/` — editing engine process and adapters
- `crates/montacut-protocol/` — wire protocol shared by UI, CLI, and agents
- `i18n/` — UI strings (ko/en/ja)

## Status

Montacut is being built in the open, in small verified increments. The
core edit loop above is verified end to end on macOS; polish, effects,
and broader platform support are in progress.

## License

AGPL v3 — see `LICENSE` and `LICENSING.md`. A commercial license is
available from pixelwide. The Montacut name and marks are covered by
`TRADEMARK.md`. Third-party components (including Slint and FFmpeg)
keep their own licenses; see `THIRD-PARTY-NOTICES.md`.
