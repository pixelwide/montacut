# Synthetic specimens (U02, IR 0.2.1)

Small, fully synthetic MV and Shorts specimens. Nothing here is real footage or a real person.
Seed `20261215`, 30 fps, 48 kHz (1600 samples per frame).

| Directory | Role | Written by |
|---|---|---|
| `spec/` | Input of the generator: `mv.spec.json`, `shorts.spec.json` | hand |
| `expected/` | **Independent** expected tables: `mv_v0/v1/v2.json`, `shorts.json`, `time_vectors.json`, `u03_inputs.json` | hand |
| `exchange/` | Golden canonical IR documents and `manifest.json` (hashes) used by the Rust/TS loop | `ir_tool export` |

Rules for `expected/`:

* The tables are written by hand from the specification and the spec files. **Never update them from
  validator, generator or hash output.** A test that fails means the code or the table is wrong; decide
  which by reading the specification, not by copying the output.
* `u03_inputs.json` is marked `INPUT_ONLY_NOT_EXECUTED`: it is input for U03 (commands, locks, reopen),
  nothing in U02 executes it.

## Generated media and build output (external disk only)

Media and build output never enter the repository or the internal disk.

* Cargo target: `CARGO_TARGET_DIR=/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target`
* Runtime cache: `MONTACUT_RUNTIME_CACHE` (default
  `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache`); the tools refuse a directory
  that is not below `/Volumes/`.

## Reproduce

```sh
export CARGO_TARGET_DIR=/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target
CACHE=/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u02
cd engine

# media (video, PCM, subtitles, manifest) -- run twice into two directories and compare the hashes
cargo run --quiet --locked --example ir_tool -p montacut-ir -- generate "$CACHE/gen-a/mv" mv
cargo run --quiet --locked --example ir_tool -p montacut-ir -- generate "$CACHE/gen-b/mv" mv
cargo run --quiet --locked --example ir_tool -p montacut-ir -- generate "$CACHE/gen-a/shorts" shorts

# exchange documents (writes manifest.json with the four hashes per document)
cargo run --quiet --locked --example ir_tool -p montacut-ir -- export "$CACHE/exchange/rust"
diff -r "$CACHE/exchange/rust" ../fixtures/synthetic/exchange   # must print nothing

# Rust tests (the expected tables are compared against the generated media)
cargo test -p montacut-ir -- --nocapture
```

The TypeScript side is `src/lib/ir/` (`npm test` runs `roundtrip.test.ts`, which calls `ir_tool export`,
re-serializes every document in TypeScript, writes its own manifest and lets `ir_tool verify` compare).

## IR 0.2.1 wire rules (shared by Rust and TypeScript)

* Integers only. Time and gains are fixed point (`*_micro`, `*_permille`, `*_ppm`, `gain_milli_db`, `*_ms`).
  A float or an exponent is an error, never rounded.
* An `i64` is a JSON number when `|n| <= 2^53-1`, otherwise a decimal string (`"-9223372036854775808"`).
  Text form is strict: no `+`, no leading zero, no `-0`.
* Every member is written. An absent optional member reads as `null`; `rate_den` is the only member with a
  default (`1`). An unknown member is an error.
* Canonical text: UTF-8, no whitespace, object keys sorted by code point, set-valued arrays sorted by their
  id (tables `SET_KEYS` / `STRING_SET_KEYS`, identical in `canon.rs` and `schema.ts`), ordered arrays kept.
* Hashes are `sha256:` + hex of the canonical text:
  * `state_hash`: timeline state, lock table, cumulative protected set, active branch pointer.
    Audit counters, revisions, assets, tags and rejection logs are outside it.
  * `frame_map_hash`: per exported track, merged runs of (timeline position, asset, exact source position,
    output-changing properties).
  * `payload_hash`: branch id, intent id, parent revision, the full selected bundles (ordered by id) and the
    confirmed flash ranges.
  * `recipe_hash`: the whole recipe without its own `recipe_hash`.
