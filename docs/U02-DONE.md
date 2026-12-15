# U02 DONE — M1 synthetic specimens and IR 0.2.1 schema

Scope: `design-collab/DEV-ROADMAP-JOINT.md` §4. Baseline IR is the product-test **0.2.1** (differences below).
Result: every §4.4 command exits 0 with non-zero test counts; nothing in this unit executes an edit command,
lock application, storage, renderer, solver or UI. U03 inputs are only handed over.

## 1. Base and environment

| Item | Value |
|---|---|
| Base commit (U01) | `75cbff7eddf3f512b3e59fb287e36677f9b9713d` (independent local repo, branch `main`, remotes 0) |
| U02 commit | recorded in `design-collab/DEV-U02-DONE.md` (a hash written into this file would need one more commit) |
| Tools | cargo/rustc 1.93.1, clippy 0.1.93, rustfmt 1.8.0, node 26.8.1, npm 11.19.0, vitest 5.0.5, tsc 6.0.3, svelte-check 4.7.7, git 2.50.1, python3 3.14.8 (only used to generate `src/lib/ir/types.ts` once) |
| Seed | `20261215`, 30 fps, 48 kHz, 1600 samples per frame |
| Cargo target | `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target` (`engine/target` does not exist) |
| Runtime cache | `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u02/` (generated media, round-trip dirs, command logs); tools refuse paths outside `/Volumes/` |
| U01 metadata | `project.yaml` sha256 `f2a88d62…8699` and `scaffold.lock.json` sha256 `2408e739…afad` unchanged; `scripts/test-all.sh`, package scripts and `.gitignore` unchanged |

## 2. Changed paths

* `engine/Cargo.lock` (+184 lines) and `engine/crates/montacut-ir/Cargo.toml`: three dependencies, `serde 1` (derive), `serde_json 1`, `sha2 0.10`. They resolved offline from the existing local registry cache; no download, no new tool. Impact: three crates plus their transitive crates in the lock file, no network at build time.
* `engine/crates/montacut-ir/src/`: `lib.rs` (modules, crate-level clippy allows for `collapsible_if`, `should_implement_trait`, `too_many_arguments`), `wire.rs`, `time.rs`, `model.rs`, `canon.rs`, `framemap.rs`, `validate.rs`, `lint.rs`, `synthetic.rs`, `exchange.rs`.
* `engine/crates/montacut-ir/examples/ir_tool.rs`: `export <dir>`, `verify <rust_dir> <ts_dir>`, `generate <dir> mv|shorts`.
* `engine/crates/montacut-ir/tests/`: `common/mod.rs`, `synthetic_fixture.rs`, `time_vectors.rs`, `counterexamples.rs`, `hashes.rs`, `lint_rules.rs`, `wire_and_diagnostics.rs`, `exchange.rs`.
* `src/lib/ir/`: `types.ts` (assigned file; generated from the Rust model, 38 enums + 76 structs as decoders/encoders and inferred types), plus sibling files `schema.ts` (wire rules, canonical JSON, SHA-256), `hashes.ts` (four hashes), `roundtrip.test.ts` (assigned round-trip test). The siblings were added because `types.ts` alone would hold rules and hashes; they are inside the same owned directory.
* `fixtures/synthetic/`: `spec/` (2), `expected/` (6 hand-written tables), `exchange/` (9 golden documents), `README.md` (reproduction guide).
* `docs/U02-DONE.md` (this file).

## 3. Commands and results (final run, all from the product root)

Exit codes and counts are from my own run; raw logs are in `…/u02/logs/*.log` and `exits.txt` (external cache).
A first run of the same sequence had `cargo clippy` exit 101 (`ptr_arg` in `tests/synthetic_fixture.rs`: `&PathBuf` parameter). It was fixed (`&Path`), the whole sequence was repeated and is the result below. Test code was touched once more afterwards (a `println!` of each counterexample case) and the whole sequence was run again; the table is that last run.

| Command | Exit | Result |
|---|---|---|
| `test "$(git rev-parse --show-toplevel)" = "$PWD"` | 0 | Git root = product root |
| `git status --short` (before) | 0 | only the U02 paths of §2 |
| `cargo fmt -p montacut-ir -- --check` | 0 | clean |
| `cargo test -p montacut-ir --test synthetic_fixture -- --nocapture` | 0 | 11 passed, 0 failed |
| `cargo test -p montacut-ir` | 0 | 51 passed (lib 1, time_vectors 10, synthetic_fixture 11, lint_rules 4, exchange 4, counterexamples 6, wire_and_diagnostics 7, hashes 8), 0 failed, 0 ignored |
| `cargo clippy -p montacut-ir --all-targets -- -D warnings` | 0 | no warnings |
| `cargo test --workspace` | 0 | 54 passed (51 above + 3 U01 smoke tests of the other crates) |
| `npm run check` | 0 | svelte-check 0 errors, 0 warnings; `tsc -p tsconfig.node.json` clean |
| `npm test` | 0 | 2 files, 13 passed (U01 `reference.test.ts` 4, `roundtrip.test.ts` 9) |
| `npm run build:web` | 0 | built |
| `./scripts/test-all.sh` | 0 | runs check, test, build and `cargo test --workspace`; same counts as above |
| `git diff --check` | 0 | no whitespace errors |

Independent counters printed by the tests (`--nocapture`, 0 mismatches, 0 failures):

| Counter | Value |
|---|---|
| `EXPECTED_TABLE` (hand-written table vs generated media, validator output, frame map) | mv_v0 81, shorts 40, mv_v2 9, mv_v1/v2 extra 12 comparisons; mv_v1 5 (generation test); 0 mismatches |
| `PCM_CHECK` max absolute difference | 0 for mv_v0/v1/v2 (1,440,000 samples each) and shorts (720,000) |
| `NORMAL_SPECIMENS_VALIDATED` | 4 (mv V0, V1, V2, shorts) |
| `GENERATION_HASH` mv, 16 files, run a = run b | `sha256:6bb0a1311c257bcc0cad89272258253b509978146a7ab20893ac48bfe65ac5db` |
| `GENERATION_HASH` shorts, 9 files, run a = run b | `sha256:07a29b816cfde53e3ba51cce8604c3954cfaaa59c8f93015580314f1a377f8ae` |
| `MUTATIONS_DETECTED` (generated media mutated, comparison must fail) | 10/10 (+3 for shorts) |
| `COUNTEREXAMPLES` | mv 39/39, shorts 8/8 (kind and path compared, table in §5) |
| `POSITIVE_CONTROLS` / `POOL_STATUS_REJECTIONS` | 8 accepted / 9 rejected (non-active pool status for edit, branch, output) |
| `CONFLICT_CODES` | 13/13 conflict codes produced by at least one counterexample |
| `LINT_INJECTIONS` (ruleset linter) | 10/10 |
| `GOLDEN_EXCHANGE` | 9 files |
| TS golden check | 8 documents, 18 hashes recomputed in TypeScript and equal to the tracked manifest |
| Rust → TS → Rust | `ir_tool export` → TS parse/re-serialize of 8 documents (bytes equal) and TS hashes → `ir_tool verify` exit 0 ("verified 8 documents (bytes, semantics and hashes equal)") |
| Tamper detection | a changed document value → `verify` exit 1; a changed hash in the TS manifest → exit 1 |

Two generation runs go to separate directories (`gen-a`, `gen-b`); the files and aggregate hashes above are identical.

## 4. Hashes (full values in `fixtures/synthetic/exchange/manifest.json`)

| Document | state_hash | frame_map_hash |
|---|---|---|
| mv V0 | `sha256:66ad61ed…4ee3` | `sha256:efe1c4d2…333b` |
| mv V1 | `sha256:41346063…df10` | `sha256:efc206f8…09ce` |
| mv V2 | `sha256:1c32c80b…6f86` | `sha256:a7799b80…9f61` |
| shorts | `sha256:f4dfd17e…a476` | `sha256:f8b82281…3a3e` |

`payload_hash` (mv history) `sha256:5c58aed9…811b`; `recipe_hash` (mv V2 recipe) `sha256:c62af89f…39de0`.
Rules, tested both sides: audit counters/revisions/assets/tags/logs do not change `state_hash`; lock table, protected set, active branch and timeline each do; key order and set order do not change any hash; a split that keeps every frame keeps `frame_map_hash`; any frame, source position or output property change does not.
Time facts checked: 24/25/30 fps give 2000/1920/1600 samples per frame; NTSC 1 frame = 8008/5 samples; origin frame 905 at 24 fps → source [905,1625), samples [1,810,000, 3,250,000); the legacy "37.71" start leaves a residual of −80 samples (−1/25 frame).

## 5. Error paths (one injection each; kind and path compared)

MV (39): `ZERO_LENGTH_RANGE` /timeline/clips/clp_expr_F/tl_range and /src_range, /timeline/subtitles/sub_01/tl_range (shorts); `REVERSED_RANGE` clips/clp_expr_F/tl_range; `SOURCE_OVERRUN` …/src_range/end and /start; `SOURCE_LENGTH_MISMATCH` …/src_range; `ZERO_DENOMINATOR` …/tl_range/start/timebase, …/tl_range/end/rate_den, …/speed/den, /timeline/sequence/target_duration/timebase; `TIME_OVERFLOW` /timeline/clips/clp_intro_I/tl_range and /assets/ast_expr_F/duration; `TRACK_OVERLAP` /timeline/clips/clp_dance_D/tl_range (unapproved overlap, unapproved transition, transition of another length); `CONFLICT_UNUSABLE_OR_ISOLATED` …/clp_dance_D/asset_id (quarantined, reserve_unselected, reference_isolated) and /clp_end_E/asset_id; `CONFLICT_GUIDE_AUDIO_LEAK` /timeline/tracks/trk_a_vocal_guide/export_enabled, /trk_a_mr_guide/export_enabled, /clp_intro_I/audio_link/muted, /clp_master_audio/asset_id; `CONFLICT_UNAPPROVED_SPEED` and `INVALID_SPEED` …/clp_expr_F/speed; `FREEZE_PAD_UNAPPROVED` …/freeze_pad_frames; `UNKNOWN_REFERENCE` …/asset_id, …/track_id, /lock_table/lck_expr_F/scope/clip_ids, /lock_table/lck_vocal_S/constraints/anchor_ids; `OFF_GRID` …/tl_range/start; `OUTSIDE_SEQUENCE` /timeline/clips/clp_end_G/tl_range/end; `CONFLICT_ASSET_OFFLINE` …/clp_expr_F/asset_id (offline, hash mismatch); `TRACK_KIND_MISMATCH` /clp_intro_I/asset_id; `LOCK_SHAPE` /lock_table/lck_vocal_S (pinned sync with tolerance); `PROTECTED_SET_MISMATCH` /cumulative_protected_set/protected_lock_id_set; `SCHEMA_VERSION` /schema_version; `DUPLICATE_ID` /timeline/clips/clp_intro_I.
Shorts (8): `AUDIO_SOURCE_NOT_ALLOWED` /timeline/clips/clp_sfx_hit/asset_id; `CONFLICT_GUIDE_AUDIO_LEAK` /timeline/tracks/trk_a_guide/export_enabled, /clp_dialogue/asset_id, /clp_speaker/audio_link/muted; `SOURCE_OVERRUN` /clp_dialogue/src_range/end; `LOCK_SHAPE` /lock_table/lck_pause; `UNKNOWN_REFERENCE` /timeline/subtitles/sub_01/track_id; `ZERO_LENGTH_RANGE` /timeline/subtitles/sub_01/tl_range.
The full list with case names is printed by `cargo test -p montacut-ir --test counterexamples -- --nocapture` (`CASE name | kind | path`; saved as `…/u02/logs/counterexamples.log`).
Wire-level refusals (Rust `wire_and_diagnostics`, TS `roundtrip.test.ts`): float or exponent number, i64 outside range or non-canonical text (`01`, `-0`, `+1`), unsafe JSON integer in TS, unknown member, missing member, bad enum value. Hash mismatches: stored `payload_hash` and `recipe_hash` must equal the recomputed value or the document is refused.

## 6. IR 0.2.1 differences from the earlier drafts

* Floats are replaced by fixed point integers: `*_micro`, `*_permille`, `*_ppm`, `*_ms`, `gain_milli_db`, `confidence_ppm`.
* `i64` on the wire is a JSON number when `|n| ≤ 2^53−1`, otherwise a decimal string. All members are written; an absent optional member reads as `null`; `rate_den` defaults to 1.
* `RationalTime` seconds = `num × rate_den / timebase` (NTSC 1 frame = `t(1,30000,1001)`).
* Added: `Sequence.kind` and `output_policy`, clip `freeze_pad_approved`, transition `approved`, asset roles `dialogue, sfx, bgm, reaction, speaker`.
* `ConflictDiagnostic` is fixed to three keys (`primary_code`, `secondary_codes`, `signed_drift_frames`); detail lives in a separate `DiagnosticDetail` envelope. The fixed-vocal form is exactly `{"primary_code":"CONFLICT_LOCK_VIOLATION","secondary_codes":["CONFLICT_SYNC_DRIFT"],"signed_drift_frames":-1}`.
* Sync policy values: `PINNED_FIXED_0F`, `SYNC_TEST_OR_NEW_PICK`.
* `frame_fingerprint` = hash of {scope timeline range, scoped clips}; `payload_hash` = hash of {branch id, intent id, parent revision, selected bundles (full, ordered by id), explicit flash-confirm ranges}; `state_hash` over {timeline state, lock table, cumulative protected set, active branch pointer}; `recipe_hash` excludes `recipe_hash` itself.

## 7. Remaining defects and limits (not hidden)

* TypeScript has the schema, canonical JSON and the four hashes, **not** the validator, linter or frame lookup; those exist only in Rust. TS checks a document only by decoding it and recomputing hashes.
* i64 asymmetry: the Rust reader also accepts a JSON number above 2^53−1; the TS reader refuses it (a number that large is already lossy in JavaScript). Writers of both sides never produce it.
* The TS round-trip test needs `cargo`, the external build cache and a writable external runtime cache. It fails (does not skip) when they are missing, so a missing toolchain cannot look like a pass.
* The expected tables are hand-written from the specification; if the specification is wrong, code and table could agree on a wrong value. They were never generated from code output.
* Generated media are frame-stamp files and PCM WAV, not encoded video; no ffmpeg run is part of U02. Renderer-level equivalence is U06 work.
* No edit command, lock application, storage, save/reopen or UI exists; no success of any of these is claimed.
* Crate-level clippy allows (`collapsible_if`, `should_implement_trait`, `too_many_arguments`) are accepted debt.
* `types.ts` is generated by a one-off script kept only in the external cache; later model edits are made by hand in both Rust and TS, and the round-trip test is the drift detector.

## 8. U03 inputs

* `fixtures/synthetic/expected/u03_inputs.json` (`INPUT_ONLY_NOT_EXECUTED`): fixed-vocal ±1f dual diagnostic, confirmed/trial anchor ±2f allowed and ±3f sync error, unconfirmed → review wait, 58f source for a 60f request (2f short), B +6f ripple first protected boundary at 600, 299 intrusion, 360 dependent split, 358 new 2f remainder, stale revision, shorts ripple, V0–V2 history.
* Specimens: `fixtures/synthetic/exchange/*.json` (V0, V1, V2, shorts, history, diagnostics, recipe, ruleset) and `spec/`; media regenerate with `ir_tool generate` (see `fixtures/synthetic/README.md`).
* API surface for U03: `montacut_ir::{model, time, canon, framemap, validate, lint, synthetic, exchange}` and `src/lib/ir/{types,schema,hashes}.ts`.
