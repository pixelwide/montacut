//! Headless CLI entry point for Montacut (`montacut-cli`).

mod cli_diff;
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
  diff     --before <p> --after <p> [--allowed s:e,...] [--scope <p>] [--directly-edited-lock id] [--expected <p>] [--out <p>] [--pretty]
  validate --project <p> [--allow-migrate] [--pretty]
  inspect  (--project <p> | --store <dir>) [--pretty]
  store    init|apply|manual|undo|redo|save|relink|status ..."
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
