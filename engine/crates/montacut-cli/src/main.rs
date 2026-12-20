//! Headless CLI entry point for Montacut (`montacut-cli`).

mod cli_diff;
mod cli_media;
mod cli_solver;
mod cli_store;

use std::env;
use std::process;

fn banner() -> String {
    format!(
        "montacut-cli {} (ir {})",
        env!("CARGO_PKG_VERSION"),
        montacut_core::ir_version()
    )
}

fn print_help() {
    eprintln!(
        "Usage: montacut-cli <subcommand> [options]
Subcommands:
  diff          --before <p> --after <p> [--allowed s:e,...] [--scope <p>] [--directly-edited-lock id] [--expected <p>] [--out <p>] [--pretty]
  validate      --project <p> [--allow-migrate] [--pretty]
  inspect       (--project <p> | --store <dir>) [--pretty]
  store         init|apply|manual|undo|redo|save|relink|status ...
  ingest        --media-root <dir> --manifest <m.json> --out-project <p.json> [--cache-dir <dir>] [--proxies] [--waveforms] [--no-waveforms] [--pretty]
  relink        --store <dir> --media-root <dir> --asset-id <id> --file <rel> [--no-snapshot] [--pretty]
  render        (--project <p.json> | --store <dir>) --media-root <dir> --out-mp4 <mp4> --out-wav <wav> [--out-recipe <r.json>] [--replay-recipe <r.json>] [--mode sw-bitexact|hw-decode-exact] [--preset medium|veryfast] [--pretty]
  verify-render --run-a-mp4 <a> --run-a-wav <a> --run-b-mp4 <b> --run-b-wav <b> --project <p.json> --recipe <r.json> --media-root <dir> [--mode ...] [--master-wav <w>] [--forbidden-tone <hz>] [--check-synthetic-cuts] [--out <r.json>] [--pretty]
  solve         (--project <p.json> | --store <dir>) --intent <i.json> --ruleset <r.json> [--overrides <o.json>] [--master-wav <w>] [--out <res.json>] [--out-branch-a <a>] [--out-branch-b <b>] [--out-request-a <ra>] [--out-request-b <rb>] [--pretty]
  solve-compare (--project <p.json> | --store <dir>) --intent <i.json> --ruleset <r.json> [--overrides <o.json>] [--master-wav <w>] [--out <cmp.json>] [--pretty]
  solve-bench   [--pool 500] [--repeat 50] [--seed 42] [--machine-id <id>] [--out <bench.json>] [--pretty]
  solve-verify  (--project <p.json> | --store <dir>) --intent <i.json> --branch <b.json> [--ruleset <r.json>] [--out <ver.json>] [--pretty]"
    );
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() {
        println!("{}", banner());
        return;
    }

    let code = match args[0].as_str() {
        "diff" => cli_diff::run_diff(&args[1..]),
        "validate" => cli_diff::run_validate(&args[1..]),
        "inspect" => cli_diff::run_inspect(&args[1..]),
        "store" => cli_store::run_store(&args[1..]),
        "ingest" => cli_media::run_ingest(&args[1..]),
        "relink" => cli_media::run_relink(&args[1..]),
        "render" => cli_media::run_render(&args[1..]),
        "verify-render" => cli_media::run_verify_render(&args[1..]),
        "solve" => cli_solver::run_solve(&args[1..]),
        "solve-compare" => cli_solver::run_solve_compare(&args[1..]),
        "solve-bench" => cli_solver::run_solve_bench(&args[1..]),
        "solve-verify" => cli_solver::run_solve_verify(&args[1..]),
        "--help" | "-h" | "help" => {
            print_help();
            Ok(0)
        }
        other => Err(format!("unknown subcommand: {other}")),
    };

    match code {
        Ok(c) => process::exit(c),
        Err(msg) => {
            eprintln!("error: {msg}");
            process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_test() {
        assert_eq!(banner(), "montacut-cli 0.1.0 (ir 0.1.0)");
        assert_eq!(montacut_ir::crate_version(), "0.1.0");
    }
}
