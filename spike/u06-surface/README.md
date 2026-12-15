# Montacut DEV-U06 Surface Selection Spike (`spike/u06-surface/`)

Isolated M2 Performance & Render Spike measuring 4 surface/renderer combinations (`S1-EC`, `S2-EM`, `S3-DC`, `S4-DM`) against identical synthetic/U05 loads (`L-POOL500`, `L-TL400`, `L-TL500`) across `SC-00` through `SC-07`.

- **Zero-touch root repo**: Root `package.json`, `vite.config.ts`, `engine/`, `src/`, `fixtures/`, and `scripts/test-all.sh` remain unmodified.
- **External cache**: `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u06/` (raw JSONL logs, PNG parity evidence, `summary/matrix_comparison.json`, `repro/*.json`, `dist-spike/`).
- **Detached surface crate adjustment (`OPEN-R11-5` offline fallback)**: `wgpu 30.0.1` omitted `wgpu-hal` from `~/.cargo/registry/cache`, so offline verification uses `tao 0.37.2` + `wry 0.57.1` + `coreaudio-rs 0.13.0` + `objc2-metal 0.3.2` + `objc2-quartz-core 0.3.2` (`CAMetalLayer`).

## Commands

```bash
# 1. Build isolated Svelte UI
npx tsc --noEmit -p spike/u06-surface/tsconfig.spike.json
npx vite build --config spike/u06-surface/vite.spike.config.ts

# 2. Build offline Rust binaries
cd spike/u06-surface/host
cargo test --offline
cargo build --offline --release

# 3. Prepare inputs & run combinations
/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target/release/u06_prepare --seed 20261215
/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target/release/u06_host --combo S1-EC --surface embedded --timeline canvas --autorun all
/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target/release/u06_analyze
```
