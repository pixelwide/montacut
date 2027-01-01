#!/bin/bash
# Build Montacut.app (macOS). Requires Rust and ffmpeg/ffprobe (Homebrew paths
# are bundled into the app by scripts/bundle-ffmpeg.sh).
set -euo pipefail
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target}"
cargo build --locked --release -p montacut -p montacut-engine-process --bins
app=Montacut.app
mkdir -p "$app/Contents/MacOS"
cp Info.plist "$app/Contents/"
cp "$CARGO_TARGET_DIR/release/montacut" "$app/Contents/MacOS/Montacut"
cp "$CARGO_TARGET_DIR/release/montacut-engine" "$app/Contents/MacOS/"
./scripts/bundle-ffmpeg.sh "$app"
cp LICENSE THIRD-PARTY-NOTICES.md "$app/Contents/Resources/"
codesign --force --sign - "$app/Contents/MacOS/montacut-engine"
codesign --force --sign - "$app"
codesign --verify --deep --strict --verbose=2 "$app"
echo "Ad hoc signature verified for local testing only: $app"
